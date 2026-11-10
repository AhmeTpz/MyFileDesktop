import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { Workspace } from "../native/workspace.mjs";
import {
  createTimelineProject,
  addStudioClip,
  addClip,
  separateProjectAudio,
  deleteClip,
  getAllTracks,
} from "../shared/media-timeline.js";
import {
  saveLocalStudioProject,
  openStudioProjectEntry,
  copyStudioProject,
  listLocalStudioProjects,
} from "../native/studio.mjs";
test("Video audio splits once, stays independent and preserves legacy gain/speed/fades", () => {
  const p = createTimelineProject();
  const c = addStudioClip(p, "V1", {
    id: "v",
    name: "v.mp4",
    duration: 5,
    hasAudio: true,
  });
  const a = p.tracks.audio[0].clips[0];
  assert.ok(c.audioMuted);
  assert.ok(a);
  deleteClip(p, c.id);
  assert.equal(p.tracks.audio[0].clips.length, 1);
  const old = createTimelineProject(),
    v = addClip(old, "V1", { id: "v", name: "v.mp4", duration: 5 });
  Object.assign(v, { volume: 0.4, speed: 2, fadeIn: 0.3, fadeOut: 0.2 });
  separateProjectAudio(old, new Map([["v", { hasAudio: true }]]));
  assert.equal(old.tracks.audio[0].clips[0].volume, 0.4);
  assert.equal(old.tracks.audio[0].clips[0].speed, 2);
  separateProjectAudio(old, new Map([["v", { hasAudio: true }]]));
  assert.equal(old.tracks.audio[0].clips.length, 1);
  const silent = createTimelineProject();
  addStudioClip(silent, "V1", {
    id: "s",
    name: "s.mp4",
    duration: 5,
    hasAudio: false,
  });
  assert.equal(silent.tracks.audio[0].clips.length, 0);
  const muted = createTimelineProject();
  Object.assign(muted.tracks.video[0], {
    muted: true,
    volume: 0.5,
    solo: true,
  });
  addClip(muted, "V1", { id: "m", name: "m.mp4", duration: 2 });
  separateProjectAudio(muted, new Map([["m", { hasAudio: true }]]));
  assert.equal(muted.tracks.audio[0].muted, true);
  assert.equal(muted.tracks.audio[0].volume, 0.5);
  assert.equal(muted.tracks.audio[0].solo, true);
});
test("Project icon is stable, reopen/copy preserve work and deleted project cannot be resurrected", async () => {
  await fs.mkdir(".cxp-test", { recursive: true });
  const root = await fs.mkdtemp(path.resolve(".cxp-test/lifecycle-")),
    store = new Workspace(root, path.resolve("resources"), {
      executable: async () => null,
    });
  await store.init();
  const source = await store.add(path.resolve("tests/fixtures/tone.wav")),
    p = createTimelineProject("Montaj");
  const empty = await saveLocalStudioProject(store, p);
  assert.equal(empty.entryId, undefined);
  addStudioClip(p, "A1", { ...source, duration: 2, hasAudio: true });
  const first = await saveLocalStudioProject(store, p);
  assert.ok(first.entryId);
  const second = await saveLocalStudioProject(store, p);
  assert.equal(second.entryId, first.entryId);
  assert.equal(
    [...store.entries.values()].filter((e) => e.kind === "studio-project")
      .length,
    1,
  );
  const opened = await openStudioProjectEntry(store, first.entryId);
  assert.equal(opened.project.id, p.id);
  const folder = await store.createFolder("Projeler");
  await store.moveEntries([first.entryId], folder.id);
  await saveLocalStudioProject(store, opened.project);
  assert.equal(store.entries.get(first.entryId).parentId, folder.id);
  const copy = await copyStudioProject(store, opened.project, {
    name: "Yeni.cxp-proj",
    folderId: folder.id,
  });
  assert.notEqual(copy.id, p.id);
  assert.notEqual(copy.workspaceEntryId, first.entryId);
  await store.removeEntries([first.entryId]);
  await assert.rejects(
    saveLocalStudioProject(store, opened.project),
    /kaldırılmış/,
  );
  assert.equal((await listLocalStudioProjects(store)).length, 1);
  const data = JSON.parse(
    await fs.readFile(store.entries.get(copy.workspaceEntryId).path, "utf8"),
  );
  data.sources[0].path = path.join(root, "eksik.wav");
  const broken = await store.importBlob(
    Buffer.from(JSON.stringify(data)),
    "Eksik.cxp-proj",
  );
  const issues = await openStudioProjectEntry(store, broken.id);
  assert.equal(issues.issues.length, 1);
  assert.equal(getAllTracks(copy).flatMap((t) => t.clips).length, 1);
});
