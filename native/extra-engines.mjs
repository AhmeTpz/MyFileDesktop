import fs from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { PDFDocument } from "pdf-lib";
import { createWorker } from "tesseract.js";
import { run, inside } from "./util.mjs";
import { rasterPDF } from "./core-engines.mjs";
import { quickMediaJob } from "./quick-media.mjs";
import {
  readDocxLayoutParts,
  inspectDocxLayout,
  inspectDocxPdfArtifacts,
  prepareCompatibleDocx,
  prepareFittedWorkbook,
  preservesOfficeText,
  preservesOfficeLinks,
  preservesOfficeGraphics,
} from "./office-layout.mjs";
export async function mediaJob(ctx) {
  if (ctx.op === "media.quick") return quickMediaJob(ctx);
  const { op, options: o, inputs, dir, engines, signal } = ctx;
  const probe = async (file) =>
    JSON.parse(
      (
        await run(
          engines.ffprobe,
          [
            "-v",
            "error",
            "-protocol_whitelist",
            "file,pipe,crypto",
            "-show_streams",
            "-show_format",
            "-of",
            "json",
            file,
          ],
          { signal },
        )
      ).stdout,
    );
  const sources = await Promise.all(
    inputs
      .filter((f) => ![".srt", ".vtt"].includes(path.extname(f).toLowerCase()))
      .map(probe),
  );
  if (!sources.length) throw Error("Medya dosyası bulunamadı.");
  let format = o.format || "mp4",
    args = [
      "-hide_banner",
      "-nostdin",
      "-y",
      "-protocol_whitelist",
      "file,pipe,crypto",
    ];
  if (op === "media.timeline") {
    const { generateFFmpegArgs, getProjectDuration } =
      await import("../shared/media-timeline.js");
    format = o.format || "mp4";
    const project = o.timeline;
    // Resolve each approved file ID to this job's private input copy.
    const allClips = [
      ...(project.tracks?.video?.[0]?.clips || []),
      ...(project.tracks?.audio || []).flatMap((t) => t.clips),
    ];
    for (const c of allClips) {
      const index = ctx.inputIds
        ? ctx.inputIds.indexOf(c.fileId)
        : inputs.length === 1
          ? 0
          : -1;
      if (index < 0 || !inputs[index])
        throw Error("Klip kaynağı çalışma alanında bulunamadı: " + c.name);
      c.filePath = inputs[index];
      const info = sources[index];
      const duration = Number(info.format.duration);
      if (
        !Number.isFinite(duration) ||
        c.srcStart + c.srcDuration > duration + 0.12
      )
        throw Error(
          "Kaynak süresi değişmiş veya klip sınır dışında: " + c.name,
        );
      c.hasAudio = info.streams.some((s) => s.codec_type === "audio");
      c.audioIndex = (
        info.streams.find(
          (s) => s.codec_type === "audio" && s.disposition?.default,
        ) || info.streams.find((s) => s.codec_type === "audio")
      )?.index;
      c.videoIndex = (
        info.streams.find(
          (s) =>
            s.codec_type === "video" &&
            !s.disposition?.attached_pic &&
            s.disposition?.default,
        ) ||
        info.streams.find(
          (s) => s.codec_type === "video" && !s.disposition?.attached_pic,
        )
      )?.index;
      if (
        c.mediaType === "video" &&
        !info.streams.some((s) => s.codec_type === "video")
      )
        throw Error("Bu kaynak video içermiyor: " + c.name);
    }
    if (
      ![o.width, o.height, o.fps].every(Number.isInteger) ||
      o.width % 2 ||
      o.height % 2
    )
      throw Error("Çıktı ölçüleri çift tamsayı olmalı.");
    const { args: genArgs } = generateFFmpegArgs(project, o);
    args = ["-nostdin", "-protocol_whitelist", "file,pipe,crypto", ...genArgs];
    const outBase = (o.outputName || "montaj-sonuc").replace(
      /[^a-zA-Z0-9_\-\u00C0-\u017F]/g,
      "_",
    );
    const output = path.join(dir, outBase + "." + format);
    args.push("-progress", "pipe:1", output);
    const projDuration = getProjectDuration(project);

    await run(engines.media, args, {
      cwd: dir,
      signal,
      timeout: 6 * 3600000,
      onProgress: (text) => {
        const match = text.match(/out_time_us=(\d+)/);
        if (match && projDuration > 0) {
          ctx.progress?.(
            Math.min(99, (Number(match[1]) / 1e6 / projDuration) * 100),
          );
        }
      },
    });

    const result = await probe(output);
    if (!result.streams.length) throw Error("Çıktıda medya akışı yok.");
    const expected =
      (o.rangeEnd > 0 ? Math.min(projDuration, o.rangeEnd) : projDuration) -
      (o.rangeStart || 0);
    const tolerance = Math.max(0.2, 2 / (o.fps || 30));
    if (Math.abs(Number(result.format.duration) - expected) > tolerance)
      throw Error("Montaj çıktı süresi doğrulanamadı.");
    const video = result.streams.find((s) => s.codec_type === "video");
    if (
      ["mp4", "mkv", "webm"].includes(format) &&
      (!video || video.width !== o.width || video.height !== o.height)
    )
      throw Error("Video çıktı boyutu doğrulanamadı.");
    const audioStream = result.streams.find((s) => s.codec_type === "audio");
    if (audioStream && o.audioChannels) {
      const expectedCh = o.audioChannels === "mono" ? 1 : 2;
      if (audioStream.channels !== expectedCh)
        throw Error("Çıktı ses kanal sayısı doğrulanamadı.");
    }
    return [output];
  }

  if (op === "media.subtitle-add") {
    if (inputs.length !== 2) throw Error("Bir video ve bir altyazı seç.");
    const sub = inputs.find((f) =>
      [".srt", ".vtt"].includes(path.extname(f).toLowerCase()),
    );
    const video = inputs.find((f) => f !== sub);
    if (!sub) throw Error("Altyazı seçilmedi.");
    if (
      !sources[0].streams.some(
        (s) => s.codec_type === "video" && !s.disposition?.attached_pic,
      )
    )
      throw Error("Altyazı eklemek için gerçek video akışı gerekli.");
    format = "mkv";
    args.push(
      "-i",
      video,
      "-i",
      sub,
      "-map",
      "0:v?",
      "-map",
      "0:a?",
      "-map",
      "1:0",
      "-c",
      "copy",
      "-c:s",
      "srt",
    );
  } else if (op === "media.merge") {
    if (inputs.length < 2) throw Error("En az iki dosya seç.");
    const { mediaInfo } = await import("./media-info.mjs"),
      infos = sources.map(mediaInfo),
      video = infos[0].hasVideo;
    if (infos.some((i) => i.hasVideo !== video))
      throw Error("Ses ve video dosyalarını ayrı birleştir.");
    if (
      (video && !["mp4", "mkv", "webm"].includes(format)) ||
      (!video && !["mp3", "wav", "flac", "m4a", "ogg"].includes(format))
    )
      throw Error("Dosya türüne uygun çıktı biçimi seç.");
    const audio = infos.some((i) => i.hasAudio),
      filters = [],
      tags = [];
    const width = Math.max(2, Math.round(infos[0].displayWidth / 2) * 2),
      height = Math.max(2, Math.round(infos[0].displayHeight / 2) * 2),
      fps = Math.min(60, infos[0].fps);
    for (const [i, info] of infos.entries()) {
      args.push("-i", inputs[i]);
      if (video)
        filters.push(
          `[${i}:${info.videoIndex}]setpts=PTS-STARTPTS,scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=${fps},format=yuv420p[v${i}]`,
        );
      if (audio)
        filters.push(
          info.hasAudio
            ? `[${i}:${info.audioIndex}]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,apad,atrim=duration=${info.duration},asetpts=PTS-STARTPTS[a${i}]`
            : `anullsrc=r=48000:cl=stereo,atrim=duration=${info.duration},asetpts=PTS-STARTPTS[a${i}]`,
        );
      tags.push((video ? `[v${i}]` : "") + (audio ? `[a${i}]` : ""));
    }
    filters.push(
      `${tags.join("")}concat=n=${infos.length}:v=${+video}:a=${+audio}${video ? "[vout]" : ""}${audio ? "[aout]" : ""}`,
    );
    args.push("-filter_complex", filters.join(";"));
    if (video) args.push("-map", "[vout]");
    if (audio) args.push("-map", "[aout]");
  } else {
    if (o.start) args.push("-ss", o.start);
    args.push("-i", inputs[0]);
    if (o.duration) args.push("-t", o.duration);
  }
  if (op === "media.frame") {
    format = "png";
    args.push("-frames:v", "1");
  } else if (op === "media.gif") {
    format = "gif";
    args.push("-vf", `fps=12,scale=${Math.round(o.width)}:-1:flags=lanczos`);
  } else if (op === "media.subtitle-extract") {
    const subtitle = sources[0].streams.find(
      (s) => s.codec_type === "subtitle",
    );
    if (!subtitle) throw Error("Dosyada altyazı akışı yok.");
    if (
      !["subrip", "ass", "ssa", "webvtt", "mov_text", "text"].includes(
        subtitle.codec_name,
      )
    )
      throw Error("Görüntü tabanlı altyazı metne çevrilemiyor. OCR gerekir.");
    args.push("-map", "0:s:0");
  } else if (op !== "media.subtitle-add") {
    if (op === "media.resize")
      args.push(
        "-vf",
        `scale=${Math.round(o.width / 2) * 2}:-2`,
        "-r",
        o.fps,
        "-b:v",
        `${Math.round(o.bitrate)}k`,
      );
    if (op === "media.mute") args.push("-an");
    if (op === "media.normalize")
      args.push("-af", "loudnorm=I=-16:TP=-1.5:LRA=11");
    if (["mp3", "wav", "flac", "m4a", "ogg"].includes(format)) args.push("-vn");
    const codecs = {
      mp4: ["-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac"],
      mkv: ["-c:v", "libx264", "-c:a", "aac"],
      webm: ["-c:v", "libvpx-vp9", "-c:a", "libopus"],
      mp3: ["-c:a", "libmp3lame"],
      wav: ["-c:a", "pcm_s16le"],
      flac: ["-c:a", "flac"],
      m4a: ["-c:a", "aac"],
      ogg: ["-c:a", "libvorbis"],
    };
    args.push(...(codecs[format] || []));
  }
  const output = path.join(dir, "sonuc." + format);
  args.push("-progress", "pipe:1", output);
  await run(engines.media, args, {
    cwd: dir,
    signal,
    timeout: 6 * 3600000,
    onProgress: (text) => {
      const match = text.match(/out_time_us=(\d+)/);
      if (match) {
        const duration = o.duration || Number(sources[0].format.duration);
        if (duration)
          ctx.progress?.(
            Math.min(99, (Number(match[1]) / 1e6 / duration) * 100),
          );
      }
    },
  });
  if (["srt", "vtt"].includes(format)) {
    if (!(await fs.readFile(output, "utf8")).includes("-->"))
      throw Error("Altyazı doğrulanamadı.");
  } else {
    const result = await probe(output);
    if (!result.streams.length) throw Error("Çıktıda medya akışı yok.");
    if (!["gif", "png"].includes(format)) {
      const expected =
        o.duration ||
        sources.reduce((n, s) => n + Number(s.format.duration || 0), 0);
      const duration = Number(result.format.duration);
      if (
        expected &&
        Math.abs(duration - expected) > Math.max(0.25, expected * 0.02)
      )
        throw Error("Çıktı süresi beklenenden farklı.");
      if (
        op === "media.mute" &&
        result.streams.some((s) => s.codec_type === "audio")
      )
        throw Error("Ses kaldırılamadı.");
    }
  }
  return [output];
}
export async function officeJob(ctx) {
  const { inputs, options: o, dir, engines, signal } = ctx;
  const extension = path.extname(inputs[0]).slice(1).toLowerCase();
  const head = Buffer.alloc(8),
    handle = await fs.open(inputs[0], "r");
  try {
    await handle.read(head, 0, 8, 0);
  } finally {
    await handle.close();
  }
  const ole = head.toString("hex") === "d0cf11e0a1b11ae1";
  if (
    ["docx", "pptx", "xlsx", "odt", "odp", "ods"].includes(extension) &&
    head.subarray(0, 2).toString() !== "PK"
  )
    throw Error(
      ole
        ? "Belge parola korumalı. Önce belgeyi parolasını kullanarak korumasız bir kopya olarak kaydet."
        : "Belge bozuk veya uzantısıyla içeriği uyuşmuyor.",
    );
  if (["doc", "ppt", "xls"].includes(extension) && !ole)
    throw Error("Belge bozuk veya eski Office biçimiyle içeriği uyuşmuyor.");
  const profile = path.join(dir, "office-profile");
  await fs.mkdir(path.join(profile, "user"), { recursive: true });
  await fs.writeFile(
    path.join(profile, "user", "registrymodifications.xcu"),
    '<?xml version="1.0"?><oor:items xmlns:oor="http://openoffice.org/2001/registry"><item oor:path="/org.openoffice.Office.Common/Security/Scripting"><prop oor:name="MacroSecurityLevel" oor:op="fuse"><value>3</value></prop></item><item oor:path="/org.openoffice.Office.Common/Security/Scripting"><prop oor:name="DisableMacrosExecution" oor:op="fuse"><value>true</value></prop></item><item oor:path="/org.openoffice.Office.Common/Filter/PDF/Export"><prop oor:name="ExportNotes" oor:op="fuse"><value>false</value></prop><prop oor:name="ExportNotesInMargin" oor:op="fuse"><value>false</value></prop></item></oor:items>',
  );
  async function convert(input, outdir) {
    await fs.mkdir(outdir, { recursive: true });
    const args = [
      `-env:UserInstallation=${pathToFileURL(profile).href}`,
      "--headless",
      "--nologo",
      "--nodefault",
      "--norestore",
      "--language=en-US",
      ...(o.inputFilter === "impress_pdf_import" ? ["--infilter=impress_pdf_import"] : []),
      "--convert-to",
      o.filter ? o.format + ":" + o.filter : o.format,
      "--outdir",
      outdir,
      input,
    ];
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        await run(engines.office, args, {
          signal,
          timeout: 120000,
          cwd: path.dirname(engines.office),
        });
        break;
      } catch (error) {
        if (attempt === 2 || !error.message.includes("hata kodu: 81"))
          throw error;
      }
    }
    const outputs = (await fs.readdir(outdir))
      .filter((n) => n.toLowerCase().endsWith("." + o.format))
      .map((n) => path.join(outdir, n));
    if (outputs.length !== 1 || (await fs.stat(outputs[0])).size === 0)
      throw Error(
        "Office dönüşümü başarısız; dosya/parola/biçim desteklenmiyor olabilir.",
      );
    if (o.format === "pdf")
      await PDFDocument.load(await fs.readFile(outputs[0]));
    else if (["docx", "xlsx", "pptx", "odt", "ods", "odp"].includes(o.format)) {
      const header = await fs.readFile(outputs[0]);
      if (header[0] !== 80 || header[1] !== 75)
        throw Error("Office çıktı paketi doğrulanamadı.");
    }
    return outputs;
  }
  let input =
    extension === "xlsx" &&
    o.format === "pdf" &&
    ["fit", "wide"].includes(o.sheetWidth)
      ? await prepareFittedWorkbook(
          inputs[0],
          path.join(dir, "sheet-layout"),
          o.sheetWidth,
          signal,
        )
      : inputs[0];
  let docxParts = null;
  if (extension === "docx" && o.format === "pdf" && o.layout !== "standard") {
    try {
      docxParts = await readDocxLayoutParts(inputs[0]);
      const sanitized = inspectDocxPdfArtifacts(docxParts);
      if (sanitized) {
        input = await prepareCompatibleDocx(
          inputs[0],
          path.join(dir, "office-sanitized"),
          sanitized,
          signal,
        );
        docxParts = await readDocxLayoutParts(input);
      }
    } catch (error) {
      if (signal?.aborted) throw error;
    }
  }
  const outputs = await convert(input, path.join(dir, "office-output"));
  if (extension !== "docx" || o.format !== "pdf" || o.layout === "standard")
    return outputs;
  const standard = await PDFDocument.load(await fs.readFile(outputs[0]));
  if (standard.getPageCount() < 2) return outputs;
  try {
    const layout = inspectDocxLayout(
      docxParts || (await readDocxLayoutParts(input)),
    );
    if (!layout) return outputs;
    const copy = await prepareCompatibleDocx(
      input,
      path.join(dir, "office-layout"),
      layout,
      signal,
    );
    const compatible = await convert(
      copy,
      path.join(dir, "office-compatible-output"),
    );
    const candidate = await PDFDocument.load(await fs.readFile(compatible[0]));
    if (
      candidate.getPageCount() === 1 &&
      (await preservesOfficeText(outputs[0], compatible[0])) &&
      (await preservesOfficeLinks(outputs[0], compatible[0])) &&
      (await preservesOfficeGraphics(outputs[0], compatible[0]))
    ) {
      ctx.notice?.("office_layout_applied");
      return compatible;
    }
    ctx.notice?.("office_layout_unresolved");
  } catch (error) {
    if (signal?.aborted) throw error;
    ctx.notice?.("office_layout_unresolved");
  }
  return outputs;
}
export function archiveEntries(list, root) {
  const parts = list.split(/\r?\n\r?\n/).filter((s) => /^Path = /m.test(s));
  let total = 0;
  const names = [];
  for (const part of parts) {
    const name = part.match(/^Path = (.+)$/m)?.[1];
    if (!name) continue;
    if (
      path.isAbsolute(name) ||
      name.includes(":") ||
      !inside(root, path.join(root, name)) ||
      /^(?:Symbolic Link|Hard Link) = .+/m.test(part) ||
      /^Attributes = .*\bl\b/m.test(part)
    )
      throw Error("Arşiv güvensiz yol veya bağlantı içeriyor.");
    const size = Number(part.match(/^Size = (\d+)$/m)?.[1] || 0);
    total += size;
    if (total > 4 * 1024 ** 3 || names.length >= 10000)
      throw Error("Arşiv açılım sınırı: 4 GB / 10000 dosya.");
    names.push(name);
  }
  return names;
}
export async function archiveJob(ctx) {
  const { inputs, dir, op, options: o, engines, signal } = ctx;
  const exe = engines.archive;
  const password = o.password ? ["-p" + o.password] : [];
  if (op === "archive.create") {
    if (o.format === "gz" && inputs.length !== 1)
      throw Error("GZ tek dosya içindir; birden çok dosya için TAR/ZIP seç.");
    if (password.length && !["zip", "7z"].includes(o.format))
      throw Error("Bu arşiv biçimi parola desteklemiyor.");
    const out = path.join(dir, "sonuc." + o.format);
    await run(exe, ["a", "-t" + o.format, out, ...inputs, ...password], {
      signal,
    });
    await run(exe, ["t", out, ...password], { signal });
    return [out];
  }
  const listing = (
    await run(exe, ["l", "-slt", "-ba", inputs[0], ...password], { signal })
  ).stdout;
  const outdir = path.join(dir, "acilan");
  const names = archiveEntries(listing, outdir);
  if (op === "archive.list") {
    const out = path.join(dir, "icerik.txt");
    await fs.writeFile(out, listing);
    return [out];
  }
  await fs.mkdir(outdir);
  await run(exe, ["t", inputs[0], ...password], { signal });
  await run(exe, ["x", inputs[0], "-o" + outdir, "-y", ...password], {
    signal,
    timeout: 300000,
  });
  const files = [];
  async function walk(root) {
    for (const entry of await fs.readdir(root, { withFileTypes: true })) {
      const full = path.join(root, entry.name);
      const st = await fs.lstat(full);
      if (st.isSymbolicLink()) throw Error("Arşiv bağlantı içeriyor.");
      if (st.isDirectory()) await walk(full);
      else files.push(full);
    }
  }
  await walk(outdir);
  if (files.length > names.length) throw Error("Arşiv içeriği doğrulanamadı.");
  return files;
}
export async function ocrJob(ctx) {
  const { inputs, dir, options: o, engines, signal } = ctx;
  const pages =
    path.extname(inputs[0]) === ".pdf"
      ? await rasterPDF(inputs[0], dir, o.pages, 150)
      : inputs;
  const worker = await createWorker(o.language, 1, {
    langPath: path.dirname(engines.ocr),
    cacheMethod: "none",
    gzip: true,
    logger: (m) => ctx.progress?.(Math.round((m.progress || 0) * 100)),
  });
  const cancel = () => worker.terminate();
  signal?.addEventListener("abort", cancel, { once: true });
  let text = "";
  const pdf = await PDFDocument.create();
  try {
    for (const file of pages) {
      if (signal?.aborted) throw Error("İptal edildi.");
      const result = await worker.recognize(
        file,
        { rotateAuto: o.rotate === "auto", pdfTextOnly: false },
        { text: true, pdf: o.format === "pdf" },
      );
      text += result.data.text + "\n";
      if (o.format === "pdf") {
        const source = await PDFDocument.load(result.data.pdf);
        for (const p of await pdf.copyPages(source, source.getPageIndices()))
          pdf.addPage(p);
      }
    }
  } finally {
    signal?.removeEventListener("abort", cancel);
    await worker.terminate();
  }
  const out = path.join(dir, "ocr." + o.format);
  await fs.writeFile(out, o.format === "pdf" ? await pdf.save() : text);
  return [out];
}
