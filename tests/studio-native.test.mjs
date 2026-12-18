import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import { Packages } from "../native/packages.mjs";
import { Workspace } from "../native/workspace.mjs";
import { saveStudioProject, loadStudioProject } from "../native/studio.mjs";
import { execute } from "../native/engine-worker.mjs";
import { run } from "../native/util.mjs";
import {
  createTimelineProject,
  addClip,
  getAllTracks,
} from "../shared/media-timeline.js";
import { operations, validateOptions } from "../shared/catalog.js";
const resources = path.resolve("resources"),
  packs = new Packages({ resources, root: path.resolve(".cxp-test/packages") });
await packs.init();
const ffmpeg = await packs.executable("media"),
  ffprobe = await packs.executable("media", "ffprobe.exe");
test(
  "Studio renders actual gaps, mixed sources, silent video, audio-only video and selected range",
  { skip: !ffmpeg || !ffprobe, timeout: 120000 },
  async () => {
    await fs.mkdir(".cxp-studio-work", { recursive: true });
    const root = await fs.mkdtemp(path.resolve(".cxp-studio-work/native-"));
    const av = path.join(root, "renkli.mp4"),
      silent = path.join(root, "sessiz.mp4"),
      audio = path.join(root, "ses.wav");
    await run(ffmpeg, [
      "-y",
      "-f",
      "lavfi",
      "-i",
      "color=red:s=160x120:r=10:d=2",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=440:duration=2",
      "-c:v",
      "libx264",
      "-c:a",
      "aac",
      "-shortest",
      av,
    ]);
    await run(ffmpeg, ["-y", "-i", av, "-an", "-c:v", "copy", silent]);
    await run(ffmpeg, [
      "-y",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=660:duration=2",
      audio,
    ]);
    let seq = 0;
    const render = async (p, inputs, ids, opts = {}) => {
      const dir = path.join(root, String(++seq));
      await fs.mkdir(dir);
      const options = validateOptions(
        operations.find((o) => o.id === "media.timeline"),
        { timeline: p, width: 160, height: 120, fps: 10, ...opts },
      );
      const [out] = await execute({
        op: "media.timeline",
        options,
        inputs,
        inputIds: ids,
        dir,
        engines: { media: ffmpeg, ffprobe },
      });
      const info = JSON.parse(
        (
          await run(ffprobe, [
            "-v",
            "error",
            "-show_streams",
            "-show_format",
            "-of",
            "json",
            out,
          ])
        ).stdout,
      );
      return { out, info };
    };
    const p = createTimelineProject();
    addClip(
      p,
      "V1",
      { id: "v", name: "renkli.mp4", duration: 2 },
      { srcDuration: 1 },
    );
    addClip(
      p,
      "V1",
      { id: "v", name: "renkli.mp4", duration: 2 },
      { srcStart: 1, srcDuration: 1, timelineStart: 5 },
    );
    addClip(
      p,
      "A1",
      { id: "a", name: "ses.wav", duration: 2 },
      { timelineStart: 2 },
    );
    const result = await render(p, [av, audio], ["v", "a"]);
    assert.ok(Math.abs(Number(result.info.format.duration) - 6) < 0.2);
    assert.ok(
      Math.abs(
        Number(
          result.info.streams.find((s) => s.codec_type === "video").duration,
        ) - 6,
      ) < 0.2,
    );
    for (const [time, red] of [
      [0.5, true],
      [3, false],
      [5.5, true],
    ]) {
      const frame = path.join(root, "frame-" + time + ".rgb");
      await run(ffmpeg, [
        "-y",
        "-ss",
        String(time),
        "-i",
        result.out,
        "-frames:v",
        "1",
        "-vf",
        "scale=1:1",
        "-pix_fmt",
        "rgb24",
        "-f",
        "rawvideo",
        frame,
      ]);
      const bytes = await fs.readFile(frame);
      assert.equal(bytes[0] > 120, red, "frame at " + time);
    }
    const s = createTimelineProject();
    addClip(s, "V1", { id: "s", name: "sessiz.mp4", duration: 2 });
    const sr = await render(s, [silent], ["s"]);
    assert.equal(
      sr.info.streams.some((s) => s.codec_type === "audio"),
      false,
    );
    const a = createTimelineProject();
    addClip(a, "A1", { id: "a", name: "ses.wav", duration: 2 });
    const ar = await render(a, [audio], ["a"]);
    assert.ok(ar.info.streams.some((s) => s.codec_type === "video"));
    const aMono = createTimelineProject();
    addClip(
      aMono,
      "A1",
      { id: "a", name: "ses.wav", duration: 2 },
      { channelMode: "mono" },
    );
    const monoRender = await render(aMono, [audio], ["a"], {
      format: "wav",
      audioChannels: "mono",
    });
    assert.equal(
      monoRender.info.streams.find((s) => s.codec_type === "audio").channels,
      1,
    );
    const range = await render(p, [av, audio], ["v", "a"], {
      rangeStart: 2,
      rangeEnd: 4,
      format: "mp3",
    });
    assert.ok(Math.abs(Number(range.info.format.duration) - 2) < 0.2);
    for (const format of ["webm", "m4a", "wav", "gif"]) {
      const extra = await render(p, [av, audio], ["v", "a"], {
        format,
        rangeStart: 0,
        rangeEnd: 2,
      });
      assert.ok(
        Math.abs(Number(extra.info.format.duration) - 2) < 0.2,
        format + " duration",
      );
      assert.ok(
        extra.info.streams.some(
          (s) =>
            s.codec_type ===
            (["wav", "m4a"].includes(format) ? "audio" : "video"),
        ),
      );
    }
    const hash = async (f) =>
        createHash("sha256")
          .update(await fs.readFile(f))
          .digest("hex"),
      before = await hash(av);
    const store = new Workspace(path.join(root, "home"), resources, packs);
    await store.init();
    const entry = await store.add(av);
    const saved = createTimelineProject();
    addClip(saved, "V1", { ...entry, duration: 2 });
    const destination = await saveStudioProject(
      store,
      saved,
      path.join(root, "proje.cxp-proj"),
    );
    const loaded = await loadStudioProject(store, destination);
    assert.equal(getAllTracks(loaded)[0].clips[0].fileId, entry.id);
    assert.equal(await hash(av), before);
    const again = await saveStudioProject(
      store,
      saved,
      path.join(root, "proje.cxp-proj"),
    );
    assert.notEqual(again, destination);
    await fs.writeFile(
      path.join(root, "report.json"),
      JSON.stringify(
        {
          passed: true,
          outputs: seq,
          tests: [
            "gap frames",
            "multi-source audio",
            "silent video",
            "audio to MP4",
            "range MP3",
            "project round trip",
            "source integrity",
            "no overwrite",
          ],
        },
        null,
        2,
      ),
    );
  },
);
