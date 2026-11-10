import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import { Packages } from "../native/packages.mjs";
import { Workspace } from "../native/workspace.mjs";
import { quickMediaJob } from "../native/quick-media.mjs";
import { probeMedia, mediaInfo } from "../native/media-info.mjs";
import {
  availableQuickTools,
  quickDefaults,
  quickGeometry,
  quickIntervals,
  validateQuickOptions,
} from "../shared/media-quick.js";
import { operations, validateOptions } from "../shared/catalog.js";
import { run } from "../native/util.mjs";
import { createCanvas, loadImage } from "@napi-rs/canvas";
const resources = path.resolve("resources"),
  packs = new Packages({ root: path.resolve(".cxp-test/packages"), resources });
await packs.init();
const media = await packs.executable("media"),
  ffprobe = await packs.executable("media", "ffprobe.exe");
const root = await fs.mkdtemp(path.resolve(".cxp-test/quick-"));
const hash = async (file) =>
  createHash("sha256")
    .update(await fs.readFile(file))
    .digest("hex");
test("Quick media catalog validates one declared action and rejects unsafe or invalid settings", () => {
  assert.equal(operations.filter((o) => o.id === "media.trim").length, 1);
  const op = operations.find((o) => o.id === "media.quick");
  assert.throws(() => validateOptions(op, {}));
  for (const value of [
    { action: "shell" },
    { action: "crop", x: 0.8, width: 0.9 },
    { action: "rotate", angle: 12 },
    { action: "volume", gain: Infinity },
    { action: "trim", target: "disk" },
  ])
    assert.throws(() => validateQuickOptions(value));
  const o = validateQuickOptions({
    ...quickDefaults({ hasVideo: true, duration: 4 }),
    command: "evil",
  });
  assert.equal(o.command, undefined);
  assert.deepEqual(
    quickIntervals(
      { duration: 4 },
      { ...o, start: 1, end: 3, cutMode: "remove" },
    ),
    [
      [0, 1],
      [3, 4],
    ],
  );
  assert.throws(() =>
    quickIntervals(
      { duration: 4 },
      { ...o, start: 0, end: 4, cutMode: "remove" },
    ),
  );
  assert.throws(() =>
    quickIntervals({ duration: 4 }, { ...o, start: 2, end: 1 }),
  );
  assert.equal(
    availableQuickTools({ hasAudio: true, hasVideo: false }).some(
      (t) => t[0] === "crop",
    ),
    false,
  );
  assert.equal(
    availableQuickTools({ hasAudio: false, hasVideo: true }).some(
      (t) => t[0] === "audio",
    ),
    false,
  );
  const info = mediaInfo({
    format: { duration: "4" },
    streams: [
      {
        index: 0,
        codec_type: "video",
        width: 320,
        height: 240,
        sample_aspect_ratio: "2:1",
        side_data_list: [{ rotation: 90 }],
      },
    ],
  });
  assert.equal(info.displayWidth, 240);
  assert.equal(info.displayHeight, 640);
  assert.deepEqual(
    quickGeometry(
      { width: 320, height: 240 },
      { action: "crop", x: 0.25, y: 0.25, width: 0.5, height: 0.5 },
    ),
    { x: 80, y: 60, width: 160, height: 120 },
  );
});
test(
  "Real quick media operations reopen with expected duration, geometry and streams",
  { skip: !media || !ffprobe },
  async () => {
    const source = path.join(root, "Türkçe deneme.mp4");
    await run(media, [
      "-y",
      "-f",
      "lavfi",
      "-i",
      "testsrc2=size=320x240:rate=25:duration=4",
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
      info = await probeMedia(source, ffprobe);
    const job = async (action, extra = {}, input = source) => {
      const data = await probeMedia(input, ffprobe),
        dir = await fs.mkdtemp(path.join(root, "job-"));
      const settings = {
        ...quickDefaults(data, path.extname(input).slice(1), action),
        ...extra,
      };
      const [out] = await quickMediaJob({
        inputs: [input],
        dir,
        options: { settings },
        engines: { media, ffprobe },
      });
      return {
        out,
        info:
          settings.action === "frame" ? null : await probeMedia(out, ffprobe),
      };
    };
    const kept = await job("trim", { start: 0.8, end: 2.4 });
    assert.ok(Math.abs(kept.info.duration - 1.6) < 0.15);
    const removed = await job("trim", { start: 1, end: 3, cutMode: "remove" });
    assert.ok(Math.abs(removed.info.duration - 2) < 0.15);
    const compareFrame = async (actual, at, expected, et, filter = "null") => {
      const paths = [];
      for (const [file, t, vf] of [
        [actual, at, "null"],
        [expected, et, filter],
      ]) {
        const png = path.join(
          root,
          `frame-${paths.length}-${Math.random()}.png`,
        );
        await run(media, [
          "-y",
          "-ss",
          String(t),
          "-i",
          file,
          "-vf",
          vf,
          "-frames:v",
          "1",
          png,
        ]);
        paths.push(png);
      }
      const images = await Promise.all(paths.map((p) => loadImage(p)));
      assert.equal(images[0].width, images[1].width);
      assert.equal(images[0].height, images[1].height);
      const pixels = images.map((image) => {
        const c = createCanvas(image.width, image.height),
          ctx = c.getContext("2d");
        ctx.drawImage(image, 0, 0);
        return ctx.getImageData(0, 0, c.width, c.height).data;
      });
      let error = 0;
      for (let i = 0; i < pixels[0].length; i++)
        if (i % 4 !== 3) error += Math.abs(pixels[0][i] - pixels[1][i]);
      assert.ok(
        error / (pixels[0].length * 0.75) < 15,
        "Encoded frame must match the selected original content",
      );
    };
    await compareFrame(kept.out, 0, source, 0.8);
    await compareFrame(removed.out, 1.2, source, 3.2);
    for (const bounds of [
      [0, 2],
      [2, 4],
    ]) {
      const out = await job("trim", {
        start: bounds[0],
        end: bounds[1],
        cutMode: "remove",
      });
      assert.ok(Math.abs(out.info.duration - 2) < 0.15);
    }
    const cropped = await job("crop", {
      x: 0.25,
      y: 0.25,
      width: 0.5,
      height: 0.5,
    });
    assert.equal(cropped.info.width, 160);
    assert.equal(cropped.info.height, 120);
    await compareFrame(cropped.out, 0, source, 0, "crop=160:120:80:60");
    const rotated = await job("rotate", { angle: 90, flip: "horizontal" });
    assert.equal(rotated.info.width, 240);
    assert.equal(rotated.info.height, 320);
    await compareFrame(rotated.out, 0, source, 0, "transpose=1,hflip");
    const portrait = path.join(root, "portrait.mp4");
    await run(media, [
      "-y",
      "-display_rotation:v:0",
      "90",
      "-i",
      source,
      "-c",
      "copy",
      portrait,
    ]);
    const portraitCrop = await job("crop", {}, portrait);
    assert.equal(portraitCrop.info.width, 240);
    assert.equal(portraitCrop.info.height, 320);
    const nonsquare = path.join(root, "sar.mp4");
    await run(media, [
      "-y",
      "-i",
      source,
      "-vf",
      "setsar=2",
      "-c:v",
      "libx264",
      "-c:a",
      "copy",
      nonsquare,
    ]);
    const sarCrop = await job("crop", { width: 0.5 }, nonsquare);
    assert.equal(sarCrop.info.width, 320);
    assert.equal(sarCrop.info.height, 240);
    const resized = await job("compress", { outputWidth: 160, fps: 15 });
    assert.equal(resized.info.width, 160);
    assert.equal(resized.info.height, 120);
    assert.equal(resized.info.fps,15);
    assert.equal((await job("mute")).info.hasAudio, false);
    const quiet = await job("volume", { gain: 50 });
    assert.equal(quiet.info.hasAudio, true);
    const loudness = async (file) =>
      Number(
        (
          await run(media, [
            "-i",
            file,
            "-vn",
            "-af",
            "volumedetect",
            "-f",
            "null",
            "-",
          ])
        ).stderr.match(/mean_volume: ([-\d.]+) dB/)[1],
      );
    assert.ok(
      Math.abs((await loudness(source)) - (await loudness(quiet.out)) - 6) < 1,
    );
    assert.equal(
      (await job("volume", { normalize: true })).info.hasAudio,
      true,
    );
    const gif = await job("gif", { start: 0, end: 1, outputWidth: 160 });
    assert.equal(gif.info.width, 160);
    assert.equal(gif.info.hasAudio, false);
    assert.ok(
      (await fs.stat((await job("frame", { start: 1 })).out)).size > 1000,
    );
    for (const format of ["mp3", "wav", "flac", "m4a", "ogg"]) {
      const audio = await job("audio", { format });
      assert.equal(audio.info.hasVideo, false);
      assert.equal(audio.info.hasAudio, true);
      if (format === "wav")
        assert.equal(
          (
            await job(
              "trim",
              { start: 0.5, end: 1.5, format: "wav" },
              audio.out,
            )
          ).info.hasVideo,
          false,
        );
    }
    for (const format of ["mkv", "webm"])
      assert.equal((await job("convert", { format })).info.hasVideo, true);
    const multi=path.join(root,"multi-audio.mp4");
    await run(media,["-y","-i",source,"-f","lavfi","-i","sine=frequency=880:duration=4","-map","0:v","-map","0:a","-map","1:a","-c:v","copy","-c:a","aac","-disposition:a:0","0","-disposition:a:1","default",multi]);
    const multiInfo=await probeMedia(multi,ffprobe);assert.equal(multiInfo.audioStreams,2);assert.equal(multiInfo.audioIndex,2);
    const selectedAudio=await job("audio",{format:"wav"},multi);
    const pcm=path.join(root,"selected.f32");await run(media,["-y","-i",selectedAudio.out,"-t","0.2","-ac","1","-ar","8000","-f","f32le",pcm]);
    const samples=await fs.readFile(pcm);let crossings=0;for(let i=4;i<samples.length;i+=4)if(samples.readFloatLE(i-4)<=0&&samples.readFloatLE(i)>0)crossings++;
    assert.ok(Math.abs(crossings/0.2-880)<30,"Selected audio must be the default 880 Hz stream");
    const silent = path.join(root, "silent.mp4");
    await run(media, ["-y", "-i", source, "-an", "-c:v", "copy", silent]);
    await job("trim", { start: 0, end: 1 }, silent);
    await assert.rejects(job("audio", {}, silent));
    const bad = path.join(root, "broken.mp4");
    await fs.writeFile(bad, "broken");
    await assert.rejects(job("convert", {}, bad));
    const cancelled = new AbortController();
    cancelled.abort();
    await assert.rejects(
      quickMediaJob({
        inputs: [source],
        dir: root,
        options: { settings: quickDefaults(info) },
        engines: { media, ffprobe },
        signal: cancelled.signal,
      }),
    );
    assert.equal(await hash(source), before);
    // File-based replacement never changes the imported path or creates another entry.
    const store = new Workspace(path.join(root, "workspace"), resources, packs);
    await store.init();
    const entry = await store.add(source);
    store.entries.get(entry.id).cell = { x: 2, y: 3 };
    const first = await store.commitMedia(kept.out, entry.id, {
      target: "replace",
      revision: entry.revision,
    });
    assert.equal(first.id, entry.id);
    assert.equal(first.name, entry.name);
    assert.deepEqual(first.cell, { x: 2, y: 3 });
    assert.equal(store.entries.size, 1);
    await assert.rejects(
      store.commitMedia(kept.out, entry.id, {
        target: "replace",
        revision: entry.revision,
      }),
    );
    const copy = await store.commitMedia(kept.out, entry.id, {
      target: "copy",
      revision: first.revision,
      outputName: "Yeni kopya",
      action: "trim",
    });
    assert.notEqual(copy.id, entry.id);
    assert.equal(store.entries.size, 2);
    assert.equal(copy.name, "Yeni kopya.mp4");
    await assert.rejects(
      store.commitMedia(gif.out, entry.id, {
        target: "replace",
        revision: first.revision,
      }),
    );
    const second = await store.commitMedia(removed.out, entry.id, {
      target: "replace",
      revision: first.revision,
    });
    assert.notEqual(second.revision, first.revision);
    const managedBefore=(await fs.readdir(path.join(store.root,"outputs"))).length;
    await assert.rejects(store.commitMedia(kept.out,entry.id,{target:"replace",revision:second.revision},phase=>{if(phase==="commit")throw Error("cancel");}));
    assert.equal(store.public(store.entries.get(entry.id)).revision,second.revision);
    assert.equal((await fs.readdir(path.join(store.root,"outputs"))).length,managedBefore);
    assert.equal(await hash(source), before);
  },
);
