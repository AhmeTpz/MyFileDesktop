import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { Packages } from "../native/packages.mjs";
import { Workspace } from "../native/workspace.mjs";
import { mediaJob } from "../native/extra-engines.mjs";
import { probeMedia } from "../native/media-info.mjs";
import {
  createTimelineProject,
  addStudioClip,
} from "../shared/media-timeline.js";
import {
  saveLocalStudioProject,
  openStudioProjectEntry,
} from "../native/studio.mjs";
const resources = path.resolve("resources"),
  packs = new Packages({ resources, root: path.resolve(".cxp-test/packages") });
await packs.init();
const media = await packs.executable("media"),
  ffprobe = await packs.executable("media", "ffprobe.exe");
await fs.mkdir(".cxp-test", { recursive: true });
const root = await fs.mkdtemp(path.resolve(".cxp-test/media013-edges-"));
test("Legacy project entries migrate on restart and colliding external project IDs become independent copies", async () => {
  const store = new Workspace(path.join(root, "projects"), resources, packs);
  await store.init();
  const e = await store.add(path.resolve("tests/fixtures/tone.wav")),
    p = createTimelineProject("Montaj");
  addStudioClip(p, "A1", { ...e, duration: 1, hasAudio: true });
  const saved = await saveLocalStudioProject(store, p),
    source = store.entries.get(saved.entryId),
    external = await store.publishFile(source.path, {
      name: "Dış proje.cxp-proj",
    });
  const opened = await openStudioProjectEntry(store, external.id);
  assert.notEqual(opened.project.id, p.id);
  const next = await saveLocalStudioProject(store, opened.project);
  assert.equal(next.entryId, external.id);
  assert.equal(store.entries.get(saved.entryId).projectId, p.id);
  const json = JSON.parse(
    await fs.readFile(path.join(store.root, "workspace.json"), "utf8"),
  );
  for (const entry of json.entries) {
    delete entry.kind;
    delete entry.parentId;
  }
  await fs.writeFile(
    path.join(store.root, "workspace.json"),
    JSON.stringify(json),
  );
  const restarted = new Workspace(store.root, resources, packs);
  await restarted.init();
  assert.equal(restarted.entries.get(saved.entryId).kind, "studio-project");
  assert.equal(restarted.entries.get(saved.entryId).parentId, null);
});
test("Failed publish restores existing record and removes incomplete app output", async () => {
  const store = new Workspace(path.join(root, "failure"), resources, packs);
  await store.init();
  const source = await store.importBlob(Buffer.from("before"), "before.txt"),
    entry = store.entries.get(source.id),
    snapshot = structuredClone(entry),
    temp = path.join(root, "new.txt");
  await fs.writeFile(temp, "after");
  const outputsBefore = await fs.readdir(path.join(store.root, "outputs"));
  store.persist = async () => {
    throw Error("Disk dolu");
  };
  await assert.rejects(
    store.publishFile(temp, {
      replaceId: source.id,
      revision: source.revision,
    }),
    /Disk dolu/,
  );
  assert.deepEqual(store.entries.get(source.id), snapshot);
  assert.deepEqual(
    await fs.readdir(path.join(store.root, "outputs")),
    outputsBefore,
  );
});
for (const format of ["mkv", "flac", "ogg"])
  test(
    `Studio ${format.toUpperCase()} output opens with verified streams`,
    { skip: !media || !ffprobe, timeout: 60000 },
    async () => {
      const p = createTimelineProject();
      addStudioClip(p, "A1", {
        id: "audio",
        name: "tone.wav",
        duration: 1,
        hasAudio: true,
      });
      const dir = path.join(root, format);
      await fs.mkdir(dir);
      const [out] = await mediaJob({
        op: "media.timeline",
        options: {
          timeline: p,
          format,
          width: 160,
          height: 120,
          fps: 25,
          quality: "balanced",
        },
        inputs: [path.resolve("tests/fixtures/tone.wav")],
        inputIds: ["audio"],
        dir,
        engines: { media, ffprobe },
      });
      const info = await probeMedia(out, ffprobe);
      assert.ok(info.hasAudio);
      assert.equal(info.hasVideo, format === "mkv");
      assert.ok(Math.abs(info.duration - 1) < 0.2);
    },
  );
