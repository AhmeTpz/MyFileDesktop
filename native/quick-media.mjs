import path from "node:path";
import fs from "node:fs/promises";
import { createCanvas, loadImage, GlobalFonts } from "@napi-rs/canvas";
import { run } from "./util.mjs";
import { probeMedia } from "./media-info.mjs";
import { inspectQuickAsset } from "./quick-assets.mjs";
import { mediaProfile } from "../shared/media-profiles.js";
import { atempoFilters, wrapText } from "../shared/media-effects.js";
import {
  validateQuickOptions,
  availableQuickTools,
  audioFormats,
  videoFormats,
  quickGeometry,
  quickIntervals,
  quickDuration,
} from "../shared/media-quick.js";

function sliceIntervals(intervals, start, length) {
  const result = [];
  let cursor = 0;
  for (const [a, b] of intervals) {
    const l = Math.max(0, start - cursor),
      r = Math.min(b - a, start + length - cursor);
    if (r > l) result.push([a + l, a + r]);
    cursor += b - a;
  }
  return result;
}
function assTime(t) {
  const n = Math.max(0, Math.round(t * 100));
  return (
    Math.floor(n / 360000) +
    ":" +
    String(Math.floor(n / 6000) % 60).padStart(2, "0") +
    ":" +
    String(Math.floor(n / 100) % 60).padStart(2, "0") +
    "." +
    String(n % 100).padStart(2, "0")
  );
}
async function prepareOverlay(ctx, o, geo) {
  const c = createCanvas(geo.width, geo.height),
    g = c.getContext("2d");
  const font =
    ctx.font ||
    path.join(ctx.resources || "resources", "fonts/NotoSans-Regular.ttf");
  if (!GlobalFonts.has("CXP Noto"))
    GlobalFonts.registerFromPath(font, "CXP Noto");
  g.globalAlpha = o.opacity;
  const x = Math.round(o.overlayX * geo.width),
    y = Math.round(o.overlayY * geo.height);
  if (o.overlayKind === "logo") {
    await inspectQuickAsset(ctx.asset, o);
    const img = await loadImage(ctx.asset),
      w = Math.min(geo.width - x, geo.width * o.overlayWidth),
      h = Math.min(geo.height - y, (w * img.height) / img.width);
    const scale = Math.min(w / img.width, h / img.height);
    g.drawImage(img, x, y, img.width * scale, img.height * scale);
  } else {
    if (!o.text.trim()) throw Error("Önce eklenecek yazıyı gir.");
    const size = Math.max(8, geo.height * o.fontSize);
    g.font = size + 'px "CXP Noto"';
    g.fillStyle = o.color;
    g.textBaseline = "top";
    for (const [i, line] of wrapText(g, o.text, geo.width - x - 8).entries())
      g.fillText(line, x, y + i * size * 1.25);
  }
  await fs.writeFile(path.join(ctx.dir, "overlay.png"), await c.encode("png"));
}
async function prepareSubtitles(ctx, o, geo, fullDuration, offset) {
  const { cues } = await inspectQuickAsset(ctx.asset, o);
  const relevant = cues.filter(
    (c) =>
      c.end + o.subtitleOffset > 0 && c.start + o.subtitleOffset < fullDuration,
  );
  if (!relevant.length)
    throw Error("Bu zaman kaymasıyla videoda görünen altyazı kalmıyor.");
  const font =
    ctx.font ||
    path.join(ctx.resources || "resources", "fonts/NotoSans-Regular.ttf");
  await fs.copyFile(font, path.join(ctx.dir, "NotoSans-Regular.ttf"));
  const color =
      "&H00" + o.color.slice(5, 7) + o.color.slice(3, 5) + o.color.slice(1, 3),
    size = Math.max(8, geo.height * o.subtitleSize);
  const rows = relevant
    .filter((c) => c.end + o.subtitleOffset > offset)
    .map((c) => {
      const text = c.text
        .replace(/\\/g, "\\\\")
        .replace(/{/g, "\\{")
        .replace(/}/g, "\\}")
        .replace(/\n/g, "\\N");
      return (
        "Dialogue: 0," +
        assTime(c.start + o.subtitleOffset - offset) +
        "," +
        assTime(c.end + o.subtitleOffset - offset) +
        ",Default,,0,0,0,," +
        text
      );
    });
  await fs.writeFile(
    path.join(ctx.dir, "captions.ass"),
    "[Script Info]\nScriptType: v4.00+\nPlayResX: " +
      geo.width +
      "\nPlayResY: " +
      geo.height +
      "\nWrapStyle: 0\n[V4+ Styles]\nFormat: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\nStyle: Default,Noto Sans," +
      size +
      "," +
      color +
      "," +
      color +
      ",&H00000000,&H80000000,0,0,0,0,100,100,0,0,1," +
      Math.max(1, size * 0.06) +
      ",0," +
      (o.subtitlePosition === "top" ? 8 : 2) +
      "," +
      Math.round(geo.width * 0.05) +
      "," +
      Math.round(geo.width * 0.05) +
      "," +
      Math.round(geo.height * 0.05) +
      ",1\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n" +
      rows.join("\n") +
      "\n",
    "utf8",
  );
}
export async function quickMediaJob(ctx) {
  const o = validateQuickOptions(ctx.options.settings),
    info =
      ctx.mediaInfo ||
      (await probeMedia(ctx.inputs[0], ctx.engines.ffprobe, ctx.signal));
  if (
    o.action !== "proxy" &&
    !availableQuickTools(info).some((t) => t[0] === o.action)
  )
    throw Error("Bu dosya seçilen işlem için uygun değil.");
  const format =
    o.action === "proxy" ? (info.hasVideo ? "mp4" : "m4a") : o.format;
  const videoOut = !audioFormats.includes(format) && info.hasVideo;
  if (
    [
      "crop",
      "rotate",
      "mute",
      "color",
      "overlay",
      "subtitle",
      "fit",
      "sync",
    ].includes(o.action) &&
    !videoOut
  )
    throw Error("Bu işlem video çıktısı gerektirir.");
  if (!info.hasVideo && !audioFormats.includes(format))
    throw Error("Ses dosyası için ses formatı seç.");
  if (
    o.action === "gif"
      ? format !== "gif"
      : o.action === "frame"
        ? format !== "png"
        : o.action === "audio"
          ? !audioFormats.includes(format)
          : ![...videoFormats, ...audioFormats].includes(format)
  )
    if (o.action !== "proxy") throw Error("İşlem/çıktı biçimi eşleşmiyor.");
  const audioOut =
    info.hasAudio && !["mute", "gif", "frame"].includes(o.action);
  if (!videoOut && !audioOut) throw Error("Çıktı için uygun akış bulunamadı.");
  const fullDuration = quickDuration(info, o),
    speed = o.action === "speed" ? o.speed : 1;
  if (o.action === "fade" && o.fadeIn + o.fadeOut > fullDuration + 0.001)
    throw Error("Açılış ve kapanış süreleri toplamı dosya süresini aşamaz.");
  if (o.action === "sync" && Math.abs(o.audioOffset) >= fullDuration)
    throw Error("Ses kayması dosya süresinden kısa olmalı.");
  let intervals = quickIntervals(info, o);
  const window =
    ctx.preview && o.action !== "proxy"
      ? { start: 0, duration: Math.min(10, fullDuration) }
      : null;
  if (window)
    intervals = sliceIntervals(
      intervals,
      window.start * speed,
      window.duration * speed,
    );
  if (!intervals.length) throw Error("Önizleme aralığı boş.");
  const duration = intervals.reduce((n, [a, b]) => n + b - a, 0) / speed;
  const args = [
      "-hide_banner",
      "-nostdin",
      "-y",
      "-filter_complex_threads",
      "1",
    ],
    filters = [],
    vs = [],
    as = [];
  for (const [i, [a, b]] of intervals.entries()) {
    // FLV without a usable seek index can return success with no decoded video.
    // Never seek to zero; for that demuxer trim after decoding instead.
    const fastSeek =
        a > 0 &&
        !String(info.container).split(",").includes("flv") &&
        path.extname(ctx.inputs[0]).toLowerCase() !== ".flv",
      start = fastSeek ? 0 : a,
      end = fastSeek ? b - a : b;
    args.push(
      "-protocol_whitelist",
      "file,pipe,crypto",
      ...(fastSeek ? ["-ss", String(a)] : []),
      "-t",
      String(end),
      "-i",
      ctx.inputs[0],
    );
    if (videoOut) {
      filters.push(
        "[" +
          i +
          ":" +
          info.videoIndex +
          "]trim=start=" +
          start +
          ":end=" +
          end +
          ",setpts=(PTS-STARTPTS)/" +
          speed +
          ",scale=" +
          info.displayWidth +
          ":" +
          info.displayHeight +
          ",setsar=1[v" +
          i +
          "]",
      );
      vs.push("[v" + i + "]");
    }
    if (audioOut) {
      filters.push(
        "[" +
          i +
          ":" +
          info.audioIndex +
          "]atrim=start=" +
          start +
          ":end=" +
          end +
          ",asetpts=PTS-STARTPTS" +
          (speed !== 1 ? "," + atempoFilters(speed).join(",") : "") +
          "[a" +
          i +
          "]",
      );
      as.push("[a" + i + "]");
    }
  }
  if (intervals.length > 1)
    filters.push(
      intervals
        .map((_, i) => (videoOut ? vs[i] : "") + (audioOut ? as[i] : ""))
        .join("") +
        "concat=n=" +
        intervals.length +
        ":v=" +
        +videoOut +
        ":a=" +
        +audioOut +
        (videoOut ? "[vc]" : "") +
        (audioOut ? "[ac]" : ""),
    );
  const vsource = intervals.length > 1 ? "vc" : "v0",
    asource = intervals.length > 1 ? "ac" : "a0",
    geo = quickGeometry(info, o);
  if (videoOut) {
    const vf = [];
    if (o.action === "crop")
      vf.push(
        "crop=" + geo.width + ":" + geo.height + ":" + geo.x + ":" + geo.y,
      );
    if (o.action === "rotate") {
      if (o.angle === 90) vf.push("transpose=1");
      if (o.angle === 270) vf.push("transpose=2");
      if (o.angle === 180) vf.push("hflip", "vflip");
      if (o.flip !== "none")
        vf.push(o.flip === "horizontal" ? "hflip" : "vflip");
    }
    if (o.action === "fit") {
      if (o.fitBackground === "blur")
        filters.push(
          "[" +
            vsource +
            "]split[bg0][fg0];[bg0]scale=" +
            geo.width +
            ":" +
            geo.height +
            ":force_original_aspect_ratio=increase,crop=" +
            geo.width +
            ":" +
            geo.height +
            ",boxblur=12:2[bg];[fg0]scale=" +
            geo.width +
            ":" +
            geo.height +
            ":force_original_aspect_ratio=decrease[fg];[bg][fg]overlay=(W-w)/2:(H-h)/2[vfit]",
        );
      else
        filters.push(
          "[" +
            vsource +
            "]scale=" +
            geo.width +
            ":" +
            geo.height +
            ":force_original_aspect_ratio=decrease,pad=" +
            geo.width +
            ":" +
            geo.height +
            ":(ow-iw)/2:(oh-ih)/2:color=" +
            o.background +
            "[vfit]",
        );
    }
    vf.push("scale=" + geo.width + ":" + geo.height, "setsar=1");
    if (o.action === "color") {
      const b = 1 + o.brightness / 100,
        c = 1 + o.contrast / 100,
        s = 1 + o.saturation / 100;
      const expr =
          "clip((clip(val*" + b + ",0,255)-127.5)*" + c + "+127.5,0,255)",
        k = [0.2126, 0.7152, 0.0722];
      vf.push(
        "format=rgb24",
        "lutrgb=r='" + expr + "':g='" + expr + "':b='" + expr + "'",
        "colorchannelmixer=" +
          [0, 1, 2]
            .flatMap((i) =>
              [0, 1, 2].map((j) =>
                ((1 - s) * k[j] + (i === j ? s : 0)).toFixed(6),
              ),
            )
            .map(
              (v, i) =>
                ["rr", "rg", "rb", "gr", "gg", "gb", "br", "bg", "bb"][i] +
                "=" +
                v,
            )
            .join(":"),
      );
    }
    if (o.action === "fade" && o.fadeTarget !== "audio") {
      const offset = window?.start || 0,
        fin = Math.max(0, o.fadeIn - offset);
      if (fin) vf.push("fade=t=in:st=0:d=" + fin);
      if (o.fadeOut)
        vf.push(
          "fade=t=out:st=" +
            Math.max(0, fullDuration - o.fadeOut - offset) +
            ":d=" +
            o.fadeOut,
        );
    }
    const source = o.action === "fit" ? "vfit" : vsource;
    if (o.action === "overlay") {
      await prepareOverlay(ctx, o, geo);
      args.push("-i", path.join(ctx.dir, "overlay.png"));
      filters.push(
        "[" +
          source +
          "]" +
          vf.join(",") +
          "[vbase];[vbase][" +
          intervals.length +
          ":v]overlay=0:0:eof_action=repeat[vout]",
      );
    } else {
      if (o.action === "subtitle") {
        await prepareSubtitles(ctx, o, geo, fullDuration, window?.start || 0);
        vf.push("subtitles=captions.ass:fontsdir=.");
      }
      if (o.action === "gif") {
        vf.push("fps=" + o.fps);
        filters.push(
          "[" +
            source +
            "]" +
            vf.join(",") +
            ",split[g0][g1];[g0]palettegen[p];[g1][p]paletteuse[vout]",
        );
      } else {
        if (o.action === "compress" && o.fps) vf.push("fps=" + o.fps);
        filters.push("[" + source + "]" + vf.join(",") + "[vout]");
      }
    }
  }
  if (audioOut) {
    const af = [];
    let expectedChannels = null;
    if (o.action === "volume")
      af.push(
        o.normalize
          ? "loudnorm=I=-16:TP=-1.5:LRA=11"
          : "volume=" + o.gain / 100,
      );
    if (o.action === "channels") {
      if (o.channelMode === "mono") {
        af.push("aformat=channel_layouts=mono");
        expectedChannels = 1;
      } else if (o.channelMode === "stereo") {
        af.push("aformat=channel_layouts=stereo");
        expectedChannels = 2;
      } else if (o.channelMode === "left") {
        af.push("pan=mono|c0=c0");
        expectedChannels = 1;
      } else if (o.channelMode === "right") {
        af.push("aformat=channel_layouts=stereo", "pan=mono|c0=c1");
        expectedChannels = 1;
      } else if (o.channelMode === "left-stereo") {
        af.push("aformat=channel_layouts=stereo", "pan=stereo|c0=c0|c1=c0");
        expectedChannels = 2;
      } else if (o.channelMode === "right-stereo") {
        af.push("aformat=channel_layouts=stereo", "pan=stereo|c0=c1|c1=c1");
        expectedChannels = 2;
      }
    }
    if (o.action === "sync") {
      if (o.audioOffset > 0)
        af.push("adelay=" + Math.round(o.audioOffset * 1000) + ":all=1");
      else if (o.audioOffset < 0)
        af.push("atrim=start=" + -o.audioOffset, "asetpts=PTS-STARTPTS");
    }
    if (o.action === "fade" && o.fadeTarget !== "video") {
      const offset = window?.start || 0,
        fin = Math.max(0, o.fadeIn - offset);
      if (fin) af.push("afade=t=in:st=0:d=" + fin);
      if (o.fadeOut)
        af.push(
          "afade=t=out:st=" +
            Math.max(0, fullDuration - o.fadeOut - offset) +
            ":d=" +
            o.fadeOut,
        );
    }
    af.push("apad", "atrim=duration=" + duration);
    filters.push("[" + asource + "]" + af.join(",") + "[aout]");
    if (expectedChannels) o._expectedChannels = expectedChannels;
  }
  args.push("-filter_complex", filters.join(";"));
  if (videoOut) args.push("-map", "[vout]");
  if (audioOut) args.push("-map", "[aout]");
  if (!["gif", "png"].includes(format)) {
    args.push(
      ...mediaProfile(
        format,
        o.quality,
        o.action === "compress" ? o.bitrate : 0,
        info,
      ).args,
    );
    if (o.action === "channels" && audioOut && o._expectedChannels)
      args.push("-ac", String(o._expectedChannels));
  }
  if (format === "png") args.push("-frames:v", "1");
  else args.push("-t", String(duration));
  const output = path.join(ctx.dir, "sonuc." + format);
  args.push(
    "-map_metadata",
    "-1",
    "-metadata:s:v:0",
    "rotate=0",
    "-progress",
    "pipe:1",
    output,
  );
  await run(ctx.engines.media, args, {
    cwd: ctx.dir,
    signal: ctx.signal,
    timeout: 6 * 3600000,
    onProgress(text) {
      const match = text.match(/out_time_us=(\d+)/);
      if (match)
        ctx.progress?.(Math.min(99, (+match[1] / 1e6 / duration) * 100));
    },
  });
  if (format === "png") {
    const raw = await fs.readFile(output);
    if (
      raw.length < 24 ||
      raw.readUInt32BE(16) !== geo.width ||
      raw.readUInt32BE(20) !== geo.height
    )
      throw Error("Kare boyutları doğrulanamadı.");
  } else {
    const result = await probeMedia(output, ctx.engines.ffprobe, ctx.signal);
    if (
      videoOut &&
      (!result.hasVideo ||
        result.width !== geo.width ||
        result.height !== geo.height)
    )
      throw Error("Çıktı boyutları doğrulanamadı.");
    if (
      Math.abs(result.duration - duration) >
      Math.max(0.25, 2 / (o.fps || info.fps || 30))
    )
      throw Error("Çıktı süresi doğrulanamadı.");
    if (result.hasAudio !== audioOut)
      throw Error("Çıktı ses akışları doğrulanamadı.");
    if (
      o.action === "channels" &&
      audioOut &&
      o._expectedChannels &&
      result.audioChannels !== o._expectedChannels
    )
      throw Error("Çıktı ses kanal sayısı doğrulanamadı.");
  }
  return [output];
}
