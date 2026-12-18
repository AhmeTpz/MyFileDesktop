import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { Packages } from "../native/packages.mjs";
import { run } from "../native/util.mjs";
import { quickMediaJob } from "../native/quick-media.mjs";
import { estimateJob } from "../native/output-estimate.mjs";
import { probeMedia } from "../native/media-info.mjs";
import {
  quickDefaults,
  quickDuration,
  validateQuickOptions,
  availableQuickTools,
} from "../shared/media-quick.js";
import { mediaProfile, imageEncodingArgs } from "../shared/media-profiles.js";
import {
  parseSubtitles,
  createSettingsHistory,
  fadeGain,
} from "../shared/media-effects.js";
import { imageJob } from "../native/core-engines.mjs";
import { execute } from "../native/engine-worker.mjs";
import { inspectQuickAsset } from "../native/quick-assets.mjs";

test("Quality profiles have no conflicting rate controls and lossless formats have no fake quality", () => {
  for (const format of ["mp4", "mkv", "webm"]) {
    const small = mediaProfile(format, "small"),
      high = mediaProfile(format, "high");
    assert.ok(high.audioKbps > small.audioKbps);
    assert.ok(
      +high.args[high.args.indexOf("-crf") + 1] <
        +small.args[small.args.indexOf("-crf") + 1],
    );
    const manual = mediaProfile(format, "high", 1500);
    assert.ok(!manual.args.includes("-crf"));
    assert.equal(manual.videoKbps, 1500);
  }
  for (const format of ["wav", "flac"])
    assert.deepEqual(
      mediaProfile(format, "small").args,
      mediaProfile(format, "high").args,
    );
  for (const format of ["png", "bmp", "ico", "tiff", "gif"])
    assert.ok(!imageEncodingArgs(format, 50).includes("-quality"));
  assert.deepEqual(imageEncodingArgs("tiff"), ["-compress", "Zip"]);
});
test("Effect defaults, validation, subtitles and coalesced parameter history", () => {
  const info = {
    duration: 4,
    hasVideo: true,
    hasAudio: true,
    width: 320,
    height: 240,
  };
  const o = quickDefaults(info, "mp4", "speed");
  assert.equal(quickDuration(info, { ...o, speed: 2 }), 2);
  for (const patch of [
    { speed: 0 },
    { speed: 5 },
    { audioOffset: 6 },
    { opacity: -1 },
    { color: "white;movie=evil" },
    { assetId: 2 },
    { subtitleEncoding: "binary" },
  ])
    assert.throws(() => validateQuickOptions({ ...o, ...patch }));
  assert.ok(
    !availableQuickTools({ hasAudio: false, hasVideo: true }).some(
      (t) => t[0] === "sync",
    ),
  );
  const cues = parseSubtitles(
    "WEBVTT\n\n00:00.100 --> 00:01.200\nTürkçe <b>İğüşöç</b>\n\n00:02.000 --> 00:03.000\nİkinci satır",
  );
  assert.equal(cues.length, 2);
  assert.equal(cues[0].text, "Türkçe İğüşöç");
  assert.throws(() =>
    parseSubtitles("1\n00:00:03,000 --> 00:00:02,000\nBozuk"),
  );
  const h = createSettingsHistory();
  h.reset(o);
  h.push({ ...o, speed: 2 });
  h.push({ ...o, speed: 2 });
  assert.equal(h.undo().speed, 1);
  assert.equal(h.redo().speed, 2);
  assert.equal(fadeGain(0.5, 4, { fadeIn: 1, fadeOut: 1 }), 0.5);
  assert.equal(fadeGain(3.5, 4, { fadeIn: 1, fadeOut: 1 }), 0.5);
});

const resources = path.resolve("resources"),
  packs = new Packages({ root: path.resolve(".cxp-test/packages"), resources });
await packs.init();
const media = await packs.executable("media"),
  ffprobe = await packs.executable("media", "ffprobe.exe"),
  image = await packs.executable("image");
await fs.mkdir(".cxp-test", { recursive: true });
const root = await fs.mkdtemp(path.resolve(".cxp-test/effects-"));
const hash = async (f) =>
  createHash("sha256")
    .update(await fs.readFile(f))
    .digest("hex");
test("Estimates keep SVG external access blocked and oversized logos are rejected before decoding", async () => {
  const svg = path.join(root, "external.svg"),
    dir = await fs.mkdtemp(path.join(root, "blocked-"));
  await fs.writeFile(
    svg,
    '<svg xmlns="http://www.w3.org/2000/svg"><image href="file:///private.png"/></svg>',
  );
  await assert.rejects(
    execute({
      estimate: true,
      op: "image.convert",
      inputs: [svg],
      options: { format: "png" },
      dir,
      engines: { image },
      resources,
    }),
    /dış kaynak/,
  );
  const png = Buffer.alloc(24);
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).copy(png);
  png.writeUInt32BE(100000, 16);
  png.writeUInt32BE(100000, 20);
  const file = path.join(root, "oversized.png");
  await fs.writeFile(file, png);
  await assert.rejects(inspectQuickAsset(file, { action: "overlay" }), /24 MP/);
});
test(
  "Real effects preserve sources, timing, pitch, geometry, captions and output streams",
  { skip: !media || !ffprobe },
  async () => {
    const source = path.join(root, "Türkçe kaynak.mp4");
    await run(media, [
      "-y",
      "-f",
      "lavfi",
      "-i",
      "color=c=0x4678a0:size=320x240:rate=25:duration=4",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=440:sample_rate=48000:duration=4",
      "-c:v",
      "libx264",
      "-pix_fmt",
      "yuv420p",
      "-c:a",
      "aac",
      source,
    ]);
    const before = await hash(source),
      info = await probeMedia(source, ffprobe),
      engines = { media, ffprobe, image };
    const subtitle = path.join(root, "Türkçe.srt");
    await fs.writeFile(
      subtitle,
      "1\n00:00:00,500 --> 00:00:02,500\nTürkçe: İğüşöç\n",
    );
    const logo = path.join(root, "logo.png"),
      lc = createCanvas(60, 40);
    lc.getContext("2d").fillStyle = "#ff0000";
    lc.getContext("2d").fillRect(0, 0, 60, 40);
    await fs.writeFile(logo, await lc.encode("png"));
    const job = async (action, extra = {}, asset) => {
      const dir = await fs.mkdtemp(path.join(root, "job-")),
        settings = { ...quickDefaults(info, "mp4", action), ...extra };
      const [out] = await quickMediaJob({
        inputs: [source],
        options: { settings },
        dir,
        engines,
        resources,
        asset,
      });
      return { out, info: await probeMedia(out, ffprobe), settings };
    };
    const decode = async (file, args = []) => {
      const raw = path.join(root, "raw-" + Math.random() + ".s16");
      await run(media, [
        "-y",
        "-i",
        file,
        ...args,
        "-vn",
        "-ac",
        "1",
        "-ar",
        "48000",
        "-f",
        "s16le",
        raw,
      ]);
      return fs.readFile(raw);
    };
    const rms = (raw, a, b) => {
      let sum = 0,
        count = 0;
      for (
        let i = Math.round(a * 48000) * 2;
        i < Math.min(raw.length, Math.round(b * 48000) * 2);
        i += 2
      ) {
        sum += raw.readInt16LE(i) ** 2;
        count++;
      }
      return Math.sqrt(sum / Math.max(1, count));
    };
    const frame = async (file, t) => {
      const f = path.join(root, "frame-" + Math.random() + ".png");
      await run(media, [
        "-y",
        "-ss",
        String(t),
        "-i",
        file,
        "-frames:v",
        "1",
        f,
      ]);
      const img = await loadImage(f),
        c = createCanvas(img.width, img.height);
      c.getContext("2d").drawImage(img, 0, 0);
      return c.getContext("2d").getImageData(0, 0, img.width, img.height);
    };
    const fast = await job("speed", { speed: 2, format: "mkv" });
    assert.ok(Math.abs(fast.info.duration - 2) < 0.12);
    const slow = await job("speed", { speed: 0.25 });
    assert.ok(Math.abs(slow.info.duration - 16) < 0.12);
    const raw = await decode(fast.out);
    let crossings = 0;
    for (let i = 4800 * 2; i < Math.min(raw.length, 48000 * 2); i += 2)
      if (raw.readInt16LE(i - 2) < 0 && raw.readInt16LE(i) >= 0) crossings++;
    assert.ok(Math.abs(crossings / 0.9 - 440) < 8, "atempo preserves pitch");
    const fade = await job("fade", { fadeIn: 1, fadeOut: 1 }),
      fr = await decode(fade.out);
    assert.ok(rms(fr, 0.02, 0.1) < rms(fr, 1.5, 1.8) * 0.2);
    assert.ok(rms(fr, 3.9, 3.98) < rms(fr, 1.5, 1.8) * 0.2);
    const dark = await frame(fade.out, 0);
    assert.ok(dark.data[0] < 8 && dark.data[1] < 8);
    const delayed = await job("sync", { audioOffset: 0.5 }),
      dr = await decode(delayed.out);
    assert.ok(rms(dr, 0.05, 0.35) < 10);
    assert.ok(rms(dr, 0.7, 1) > 1000);
    assert.ok(Math.abs(delayed.info.duration - 4) < 0.12);
    const advanced = await job("sync", { audioOffset: -0.5 }),
      ar = await decode(advanced.out);
    assert.ok(rms(ar, 3.65, 3.9) < 15);
    const color = await job("color", { saturation: -100 }),
      gray = await frame(color.out, 1);
    assert.ok(
      Math.abs(gray.data[0] - gray.data[1]) < 4 &&
        Math.abs(gray.data[1] - gray.data[2]) < 4,
    );
    const text = await job("overlay", {
      text: "Türkçe İğüşöç",
      fontSize: 0.12,
    });
    assert.equal(text.info.width, 320);
    const marked = await job(
        "overlay",
        {
          overlayKind: "logo",
          assetId: "logo",
          assetRevision: "r",
          overlayX: 0.1,
          overlayY: 0.1,
        },
        logo,
      ),
      mf = await frame(marked.out, 1);
    const mi = (30 * 320 + 40) * 4;
    assert.ok(
      mf.data[mi] > 200 && mf.data[mi + 1] < 40,
      "logo is present in encoded pixels",
    );
    const captions = await job(
        "subtitle",
        { assetId: "sub", assetRevision: "r" },
        subtitle,
      ),
      cf = await frame(captions.out, 1),
      plain = await frame(source, 1);
    let changed = 0;
    for (let i = 0; i < cf.data.length; i += 4)
      if (Math.abs(cf.data[i] - plain.data[i]) > 40) changed++;
    assert.ok(changed > 100, "captions are burned in");
    for (const background of ["color", "blur"]) {
      const fitted = await job("fit", {
        fitRatio: "9:16",
        fitBackground: background,
      });
      assert.equal(fitted.info.width, 180);
      assert.equal(fitted.info.height, 320);
    }
    for (const format of ["mp3", "wav", "flac", "m4a", "ogg"]) {
      const audio = await job("audio", { format });
      assert.equal(audio.info.hasVideo, false);
      assert.equal(audio.info.hasAudio, true);
    }
    const webm = await job("convert", { format: "webm", quality: "small" });
    assert.equal(webm.info.hasAudio, true);
    const settings = quickDefaults(info, "mp4", "convert"),
      dir = await fs.mkdtemp(path.join(root, "estimate-"));
    const [result] = await estimateJob({
      op: "media.quick",
      inputs: [source],
      options: { settings },
      dir,
      engines,
      resources,
    });
    const estimate = JSON.parse(await fs.readFile(result, "utf8"));
    assert.ok(estimate.minBytes > 1000);
    assert.equal(estimate.minBytes, estimate.maxBytes);
    await assert.rejects(job("fade", { fadeIn: 3, fadeOut: 3 }), /süre/);
    await assert.rejects(job("sync", { audioOffset: 4 }), /süre/);
    assert.equal(await hash(source), before);
  },
);
test(
  "PNG and default TIFF encoding preserve transparent pixels at every supplied quality",
  { skip: !image },
  async () => {
    const source = path.join(root, "transparent.png"),
      c = createCanvas(48, 32),
      g = c.getContext("2d");
    g.fillStyle = "#ff000080";
    g.fillRect(3, 3, 35, 20);
    await fs.writeFile(source, await c.encode("png"));
    for (const format of ["png", "tiff"]) {
      const dir = await fs.mkdtemp(path.join(root, "image-"));
      const [output] = await imageJob({
        op: "image.convert",
        options: { format, quality: 10 },
        inputs: [source],
        dir,
        engines: { image },
        resources,
      });
      const comparison = await run(
        image,
        ["compare", "-metric", "AE", source, output, "null:"],
        { env: { MAGICK_CONFIGURE_PATH: path.join(resources, "policy") } },
      );
      assert.equal(parseFloat(comparison.stderr.trim()), 0);
    }
  },
);
test(
  "Lossy image quality is effective and EXIF orientation is applied on conversion",
  { skip: !image },
  async () => {
    const c = createCanvas(96, 64),
      g = c.getContext("2d"),
      pixels = g.createImageData(96, 64);
    let seed = 123;
    for (let i = 0; i < pixels.data.length; i += 4) {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      pixels.data[i] = seed & 255;
      pixels.data[i + 1] = (seed >>> 8) & 255;
      pixels.data[i + 2] = (seed >>> 16) & 255;
      pixels.data[i + 3] = 255;
    }
    g.putImageData(pixels, 0, 0);
    const source = path.join(root, "quality.png");
    await fs.writeFile(source, await c.encode("png"));
    const supported = (await packs.capabilities()).imageWrite;
    for (const format of ["jpg", "webp", "avif"].filter((f) =>
      supported.includes(f === "jpg" ? "JPEG" : f.toUpperCase()),
    )) {
      const sizes = [];
      for (const quality of [30, 95]) {
        const dir = await fs.mkdtemp(path.join(root, "quality-")),
          [out] = await imageJob({
            op: "image.convert",
            options: { format, quality },
            inputs: [source],
            dir,
            engines: { image },
            resources,
          });
        sizes.push((await fs.stat(out)).size);
      }
      assert.ok(
        sizes[1] > sizes[0],
        format + " high quality must affect real encoded output",
      );
    }
    const raw = await c.encode("jpeg"),
      exif = Buffer.alloc(32);
    exif.write("Exif\0\0II", 0, "binary");
    exif.writeUInt16LE(42, 8);
    exif.writeUInt32LE(8, 10);
    exif.writeUInt16LE(1, 14);
    exif.writeUInt16LE(0x112, 16);
    exif.writeUInt16LE(3, 18);
    exif.writeUInt32LE(1, 20);
    exif.writeUInt16LE(6, 24);
    const oriented = path.join(root, "orientation.jpg");
    await fs.writeFile(
      oriented,
      Buffer.concat([
        raw.subarray(0, 2),
        Buffer.from([255, 225, 0, 34]),
        exif,
        raw.subarray(2),
      ]),
    );
    const dir = await fs.mkdtemp(path.join(root, "oriented-")),
      [out] = await imageJob({
        op: "image.convert",
        options: { format: "png", quality: 90 },
        inputs: [oriented],
        dir,
        engines: { image },
        resources,
      });
    const img = await loadImage(out);
    assert.equal(img.width, 64);
    assert.equal(img.height, 96);
  },
);
test(
  "Measured sizes match saved bytes for variable video, FLAC, PCM and a single frame",
  { skip: !media || !ffprobe },
  async () => {
    const source = path.join(root, "long.mp4");
    await run(media, [
      "-y",
      "-f",
      "lavfi",
      "-i",
      "color=c=0x34475a:size=480x270:rate=24:duration=42",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=660:sample_rate=48000:duration=42",
      "-vf",
      "noise=alls=50:allf=t:enable='lt(t,3)+between(t,19.5,22.5)+gte(t,39)'",
      "-c:v",
      "libx264",
      "-preset",
      "veryfast",
      "-c:a",
      "aac",
      source,
    ]);
    const info = await probeMedia(source, ffprobe),
      engines = { media, ffprobe };
    for (const format of ["mp4", "flac", "wav", "png"]) {
      const settings = {
          ...quickDefaults(
            info,
            "mp4",
            format === "mp4" ? "convert" : format === "png" ? "frame" : "audio",
          ),
          format,
        },
        dir = await fs.mkdtemp(path.join(root, "long-estimate-"));
      const [json] = await estimateJob({
        op: "media.quick",
        inputs: [source],
        options: { settings },
        dir,
        engines,
        resources,
      });
      const estimate = JSON.parse(await fs.readFile(json, "utf8"));
      const outDir = await fs.mkdtemp(path.join(root, "long-actual-")),
        [out] = await quickMediaJob({
          inputs: [source],
          options: { settings },
          dir: outDir,
          engines,
          resources,
        }),
        bytes = (await fs.stat(out)).size;
      assert.deepEqual(estimate, { method: "encoded", minBytes: bytes, maxBytes: bytes }, format);
    }
  },
);
test(
  "24-bit PCM survives WAV and FLAC conversion sample-for-sample",
  { skip: !media || !ffprobe },
  async () => {
    const source = path.join(root, "24bit.wav");
    await run(media, [
      "-y",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=443:sample_rate=48000:duration=1.3",
      "-c:a",
      "pcm_s24le",
      source,
    ]);
    const info = await probeMedia(source, ffprobe);
    assert.equal(info.audioBits, 24);
    const raw = async (file) => {
        const f = path.join(root, "samples-" + Math.random() + ".s32");
        await run(media, [
          "-y",
          "-i",
          file,
          "-c:a",
          "pcm_s32le",
          "-f",
          "s32le",
          f,
        ]);
        return fs.readFile(f);
      },
      original = await raw(source);
    for (const format of ["wav", "flac"]) {
      const dir = await fs.mkdtemp(path.join(root, "pcm24-")),
        settings = { ...quickDefaults(info, "wav", "convert"), format };
      const [out] = await quickMediaJob({
        inputs: [source],
        options: { settings },
        dir,
        engines: { media, ffprobe },
        resources,
      });
      assert.equal((await probeMedia(out, ffprobe)).audioBits, 24);
      assert.deepEqual(await raw(out), original);
    }
  },
);
test(
  "Audio channel conversions support stereo-to-mono, mono-to-stereo and left/right extraction",
  { skip: !media || !ffprobe },
  async () => {
    const dir = await fs.mkdtemp(path.join(root, "channels-"));
    const stereoLeftOnly = path.join(dir, "left-only.wav");
    // Left channel has 440 Hz tone, right channel is silent
    await run(media, [
      "-y",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=440:duration=1",
      "-f",
      "lavfi",
      "-i",
      "anullsrc=r=44100:cl=mono:d=1",
      "-filter_complex",
      "[0:a][1:a]amerge=inputs=2[aout]",
      "-map",
      "[aout]",
      "-c:a",
      "pcm_s16le",
      stereoLeftOnly,
    ]);
    const stereoInfo = await probeMedia(stereoLeftOnly, ffprobe);
    assert.equal(stereoInfo.audioChannels, 2);
    assert.equal(
      availableQuickTools({ hasVideo: true, hasAudio: false }).some(
        (t) => t[0] === "channels",
      ),
      false,
    );
    assert.equal(
      availableQuickTools({ hasVideo: false, hasAudio: true }).some(
        (t) => t[0] === "channels",
      ),
      true,
    );
    assert.throws(() =>
      validateQuickOptions({
        ...quickDefaults(stereoInfo, "wav", "channels"),
        channelMode: "quad",
      }),
    );

    const runChan = async (input, inf, ext, channelMode) => {
      const jobDir = await fs.mkdtemp(path.join(dir, channelMode + "-"));
      const [out] = await quickMediaJob({
        inputs: [input],
        options: {
          settings: {
            ...quickDefaults(inf, ext, "channels"),
            channelMode,
            format: ext,
          },
        },
        dir: jobDir,
        engines: { media, ffprobe },
        resources,
      });
      return { out, info: await probeMedia(out, ffprobe) };
    };

    const peakDb = async (file) => {
      const res = await run(media, [
        "-i",
        file,
        "-af",
        "volumedetect",
        "-f",
        "null",
        "-",
      ]);
      const text = (res.stderr || "") + "\n" + (res.stdout || "");
      const m = text.match(/max_volume:\s*([-\d.]+)\s*dB/);
      return m ? Number(m[1]) : -100;
    };

    const mono = await runChan(stereoLeftOnly, stereoInfo, "wav", "mono");
    assert.equal(mono.info.audioChannels, 1);

    const backToStereo = await runChan(mono.out, mono.info, "wav", "stereo");
    assert.equal(backToStereo.info.audioChannels, 2);

    const leftMono = await runChan(stereoLeftOnly, stereoInfo, "wav", "left");
    assert.equal(leftMono.info.audioChannels, 1);
    assert.ok((await peakDb(leftMono.out)) > -20, "Left channel has audio");

    const rightMono = await runChan(stereoLeftOnly, stereoInfo, "wav", "right");
    assert.equal(rightMono.info.audioChannels, 1);
    assert.ok(
      (await peakDb(rightMono.out)) < -60,
      "Right channel should be silent",
    );

    const leftStereo = await runChan(
      stereoLeftOnly,
      stereoInfo,
      "wav",
      "left-stereo",
    );
    assert.equal(leftStereo.info.audioChannels, 2);
  },
);
