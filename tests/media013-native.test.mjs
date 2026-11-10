import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { Packages } from "../native/packages.mjs";
import { Workspace } from "../native/workspace.mjs";
import { run } from "../native/util.mjs";
import { probeMedia } from "../native/media-info.mjs";
import { quickMediaJob } from "../native/quick-media.mjs";
import { quickDefaults } from "../shared/media-quick.js";
import { mediaJob } from "../native/extra-engines.mjs";
import { mediaWaveform } from "../native/waveform.mjs";
import {
  createTimelineProject,
  addStudioClip,
} from "../shared/media-timeline.js";
const resources = path.resolve("resources"),
  packs = new Packages({ resources, root: path.resolve(".cxp-test/packages") });
await packs.init();
const media = await packs.executable("media"),
  ffprobe = await packs.executable("media", "ffprobe.exe");
await fs.mkdir(".cxp-test", { recursive: true });
const root = await fs.mkdtemp(path.resolve(".cxp-test/media013-native-"));
const formats = [
  ["wmv", true, ["-c:v", "wmv2", "-c:a", "wmav2"]],
  ["wma", false, ["-c:a", "wmav2"]],
  ["mpg", true, ["-c:v", "mpeg2video", "-c:a", "mp2"]],
  ["mpeg", true, ["-c:v", "mpeg2video", "-c:a", "mp2"]],
  ...["ts", "mts", "m2ts"].map((ext) => [
    ext,
    true,
    ["-c:v", "libx264", "-c:a", "aac", "-f", "mpegts"],
  ]),
  ["flv", true, ["-c:v", "flv", "-c:a", "libmp3lame"]],
  ["3gp", true, ["-c:v", "mpeg4", "-c:a", "aac"]],
  ["3g2", true, ["-c:v", "mpeg4", "-c:a", "aac"]],
  ...["aif", "aiff"].map((ext) => [ext, false, ["-c:a", "pcm_s16be"]]),
  [
    "amr",
    false,
    ["-ar", "8000", "-ac", "1", "-c:a", "libopencore_amrnb", "-b:a", "12.2k"],
  ],
  ["oga", false, ["-c:a", "libvorbis"]],
];
for (const [ext, video, codecs] of formats)
  test(
    `Verified ${ext} input → probe → ${video ? "MP4" : "MP3"} output`,
    { skip: !media || !ffprobe, timeout: 60000 },
    async () => {
      const file = path.join(root, "Türkçe." + ext),
        args = ["-y"];
      if (video)
        args.push(
          "-f",
          "lavfi",
          "-i",
          "testsrc2=size=176x144:rate=25:duration=1",
        );
      args.push(
        "-f",
        "lavfi",
        "-i",
        "sine=frequency=440:duration=1",
        ...codecs,
      );
      if (video) args.push("-shortest");
      await run(media, [...args, file]);
      const info = await probeMedia(file, ffprobe);
      assert.equal(info.hasVideo, video);
      assert.ok(info.hasAudio);
      const dir = path.join(root, ext);
      await fs.mkdir(dir);
      const [out] = await quickMediaJob({
        inputs: [file],
        dir,
        engines: { media, ffprobe },
        options: {
          settings: {
            ...quickDefaults(info, video ? "mp4" : "mp3", "convert"),
            revision: "test",
          },
        },
      });
      const result = await probeMedia(out, ffprobe);
      assert.equal(result.hasVideo, video);
      assert.ok(result.hasAudio);
      assert.ok(Math.abs(result.duration - info.duration) < 0.3);
      if(ext === "flv") {
        const cutDir=path.join(dir,"cut");await fs.mkdir(cutDir);
        const [cut]=await quickMediaJob({inputs:[file],dir:cutDir,engines:{media,ffprobe},options:{settings:{...quickDefaults(info,"mp4","trim"),start:.2,end:.8}}});
        const cutInfo=await probeMedia(cut,ffprobe);assert.equal(cutInfo.hasVideo,true);assert.equal(cutInfo.hasAudio,true);assert.ok(Math.abs(cutInfo.duration-.6)<.15);
      }
    },
  );
test(
  "Legacy merge normalizes different video sizes/FPS and missing audio without losing duration",
  { skip: !media || !ffprobe, timeout: 60000 },
  async () => {
    const a = path.join(root, "A.mp4"),
      b = path.join(root, "B.mp4"),
      dir = path.join(root, "merge");
    await fs.mkdir(dir);
    await run(media, [
      "-y",
      "-f",
      "lavfi",
      "-i",
      "color=red:s=160x120:r=25:d=1",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=440:duration=1",
      "-c:v",
      "libx264",
      "-c:a",
      "aac",
      "-shortest",
      a,
    ]);
    await run(media, [
      "-y",
      "-f",
      "lavfi",
      "-i",
      "color=blue:s=320x240:r=30:d=1",
      "-c:v",
      "libx264",
      b,
    ]);
    const [out] = await mediaJob({
      op: "media.merge",
      options: { format: "mp4" },
      inputs: [a, b],
      dir,
      engines: { media, ffprobe },
    });
    const info = await probeMedia(out, ffprobe);
    assert.equal(info.width, 160);
    assert.equal(info.height, 120);
    assert.ok(info.hasAudio);
    assert.ok(Math.abs(info.duration - 2) < 0.25);
  },
);
test(
  "Long audio waveform uses streaming peaks and contains actual signal",
  { skip: !media || !ffprobe, timeout: 60000 },
  async () => {
    const audio = path.join(root, "Uzun.flac");
    await run(media, [
      "-y",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=440:duration=310",
      "-c:a",
      "flac",
      audio,
    ]);
    const store = new Workspace(path.join(root, "workspace"), resources, packs);
    await store.init();
    const e = await store.add(audio),
      values = await mediaWaveform(store, packs, e.id);
    assert.equal(values.length, 256);
    assert.ok(values.every((v) => v > 0 && v <= 1));
    assert.deepEqual(await mediaWaveform(store, packs, e.id), values);
  },
);

test(
  "HEVC 10-bit / variable timing / two audio streams use the default audio and transcode to MP4",
  { skip: !media || !ffprobe, timeout: 60000 },
  async () => {
    const file = path.join(root, "HEVC.mp4");
    await run(media, [
      "-y",
      "-f",
      "lavfi",
      "-i",
      "testsrc2=size=176x144:rate=25:duration=2",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=440:duration=2",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=880:duration=2",
      "-map",
      "0:v",
      "-map",
      "1:a",
      "-map",
      "2:a",
      "-vf",
      "setpts='if(lt(N,25),N/(25*TB),1+(N-25)/(20*TB))',format=yuv420p10le",
      "-fps_mode",
      "vfr",
      "-c:v",
      "libx265",
      "-preset",
      "ultrafast",
      "-x265-params",
      "log-level=error",
      "-c:a",
      "aac",
      "-disposition:a:0",
      "0",
      "-disposition:a:1",
      "default",
      file,
    ]);
    const info = await probeMedia(file, ffprobe);
    assert.equal(info.videoCodec, "hevc");
    assert.equal(info.audioStreams, 2);
    assert.equal(info.audioIndex, 2);
    const dir = path.join(root, "hevc");
    await fs.mkdir(dir);
    const [out] = await quickMediaJob({
      inputs: [file],
      dir,
      engines: { media, ffprobe },
      options: {
        settings: {
          ...quickDefaults(info, "mp4", "convert"),
          revision: "test",
        },
      },
    });
    const result = await probeMedia(out, ffprobe);
    assert.equal(result.videoCodec, "h264");
    assert.equal(result.audioStreams, 1);
    assert.ok(Math.abs(result.duration - info.duration) < 0.25);
  },
);
