import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { Workspace } from "../native/workspace.mjs";
import {
  saveLocalStudioProject,
  listLocalStudioProjects,
  loadLocalStudioProject,
} from "../native/studio.mjs";
import { createStudioStorage } from "../studio-storage.js";
import {
  createTimelineProject,
  addClip,
  deleteClip,
} from "../shared/media-timeline.js";

test("Local Studio autosave survives restart, serializes writes, keeps empty edits and never exports by default", async () => {
  await fs.mkdir(".cxp-studio-work", { recursive: true });
  const root = await fs.mkdtemp(path.resolve(".cxp-studio-work/local-"));
  const packs = { executable: async () => null },
    store = new Workspace(root, path.resolve("resources"), packs);
  await store.init();
  const entry = await store.add(path.resolve("tests/fixtures/tone.wav")),
    p = createTimelineProject("İlk proje");
  p.originId = entry.id;
  const c = addClip(p, "A1", { ...entry, duration: 2 });
  await saveLocalStudioProject(store, p);
  const a = structuredClone(p),
    b = structuredClone(p);
  a.name = "Önce";
  b.name = "En son";
  b.tracks.audio[0].clips[0].volume = 0.4;
  await Promise.all([
    saveLocalStudioProject(store, a),
    saveLocalStudioProject(store, b),
  ]);
  const restarted = new Workspace(root, path.resolve("resources"), packs);
  await restarted.init();
  const list = await listLocalStudioProjects(restarted);
  assert.equal(list.length, 1);
  assert.equal(list[0].name, "En son");
  assert.equal(list[0].last, true);
  const loaded = await loadLocalStudioProject(restarted, p.id);
  assert.equal(loaded.tracks.audio[0].clips[0].volume, 0.4);
  assert.match(loaded.tracks.audio[0].clips[0].fileUrl, /cxp:\/\/app\/asset/);
  deleteClip(loaded, c.id);
  await saveLocalStudioProject(restarted, loaded);
  assert.equal(
    (await loadLocalStudioProject(restarted, p.id)).tracks.audio[0].clips
      .length,
    0,
  );
  assert.equal(
    (await fs.readdir(root)).some((f) => f.endsWith(".cxp-proj")),
    false,
  );
});

test("Browser Studio stores edit parameters locally and reloads them without a download", async () => {
  const values = new Map(),
    storage = {
      getItem: (k) => values.get(k) || null,
      setItem: (k, v) => values.set(k, v),
    };
  const files = [
    { id: "audio", name: "ses.wav", url: "blob:session", size: 100 },
  ];
  const repo = createStudioStorage(null, () => files, storage);
  const p = createTimelineProject("Tarayıcı projesi");
  addClip(p, "A1", { ...files[0], duration: 3 });
  await repo.save(p);
  assert.equal(values.size, 1);
  assert.ok(![...values.values()][0].includes("blob:session"));
  const reopened = createStudioStorage(null, () => files, storage);
  assert.equal((await reopened.list())[0].name, p.name);
  const loaded = await reopened.load(p.id);
  assert.equal(loaded.tracks.audio[0].clips[0].fileUrl, "blob:session");
});

test("Browser autosave failure is surfaced rather than marked successful", async () => {
  const repo = createStudioStorage(null, () => [], {
    getItem: () => null,
    setItem: () => {
      throw Error("Quota exceeded");
    },
  });
  await assert.rejects(repo.save(createTimelineProject()), /Quota exceeded/);
});
