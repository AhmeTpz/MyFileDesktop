import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { Workspace } from "../native/workspace.mjs";
import {
  availableWorkspaceName,
  workspaceNameKey,
  sortWorkspaceEntries,
} from "../shared/workspace-model.js";
import { createTimelineProject, addClip } from "../shared/media-timeline.js";
import { openStudioProjectEntry } from "../native/studio.mjs";
const resources = path.resolve("resources"),
  packs = { executable: async () => null };
async function store() {
  await fs.mkdir(".cxp-test", { recursive: true });
  const root = await fs.mkdtemp(path.resolve(".cxp-test/explorer-"));
  const workspace = new Workspace(root, resources, packs);
  await workspace.init();
  return workspace;
}
test("Layout autosave cannot revert collision-renamed files; batch rename validates the whole result atomically", async () => {
  const s = await store(),
    f = await s.createFolder("Klasör"),
    a = await s.importBlob(Buffer.from("a"), "foto.txt"),
    b = await s.importBlob(Buffer.from("b"), "foto.txt", { folderId: f.id });
  await s.moveEntries([a.id], f.id);
  assert.equal(s.entries.get(a.id).name, "foto (1).txt");
  for (let i = 0; i < 3; i++)
    await s.update(
      [
        { id: a.id, cell: { x: 8, y: 4 } },
        { id: b.id, cell: { x: 0, y: 0 } },
      ],
      {},
    );
  assert.equal(s.entries.get(a.id).name, "foto (1).txt");
  await s.update(
    [
      { id: a.id, name: "foto.txt" },
      { id: b.id, name: "foto (1).txt" },
    ],
    {},
  );
  assert.equal(s.entries.get(a.id).name, "foto.txt");
  await assert.rejects(
    s.update(
      [
        { id: a.id, name: "aynı.txt" },
        { id: b.id, name: "aynı.txt" },
      ],
      {},
    ),
    /aynı ad/,
  );
  assert.equal(s.entries.get(a.id).name, "foto.txt");
  assert.equal(s.entries.get(b.id).name, "foto (1).txt");
});
test("Old duplicate names are repaired without losing IDs and long names remain bounded and unique", async () => {
  const s = await store(),
    a = await s.importBlob(Buffer.from("a"), "dosya.txt"),
    b = await s.importBlob(Buffer.from("b"), "dosya.txt");
  s.entries.get(b.id).name = "dosya.txt";
  await s.persist();
  const fresh = new Workspace(s.root, resources, packs);
  await fresh.init();
  assert.equal(fresh.entries.size, 2);
  assert.equal(fresh.entries.get(a.id).name, "dosya.txt");
  assert.equal(fresh.entries.get(b.id).name, "dosya (1).txt");
  await fresh.update(
    [...fresh.entries.keys()].map((id) => ({ id, cell: { x: 0, y: 0 } })),
    {},
  );
  const name = "a".repeat(176) + ".png",
    unique = availableWorkspaceName(name, new Set([workspaceNameKey(name)]));
  assert.ok(unique.length <= 180);
  assert.match(unique, / \(1\)\.png$/);
  assert.notEqual(unique, name);
  const longFile = path.join(s.root, "u".repeat(165) + ".wav");
  await fs.copyFile("tests/fixtures/tone.wav", longFile);
  const imported = await s.add(longFile);
  assert.equal(path.extname(s.entries.get(imported.id).path), ".wav");
  assert.equal(imported.ext, "wav");
});
test("Imported files are independent app copies after external edits, deletion and restart", async () => {
  const s = await store(),
    original = path.join(s.root, "outside.txt");
  await fs.writeFile(original, "ilk içerik");
  const item = await s.add(original),
    e = s.entries.get(item.id);
  assert.notEqual(e.path, original);
  assert.ok(e.managed);
  assert.equal(s.public(e).originalSource, undefined);
  await fs.writeFile(original, "değişen dış dosya");
  await fs.rm(original);
  await s.assertRevision(e.id, item.revision);
  assert.equal(await fs.readFile(e.path, "utf8"), "ilk içerik");
  const fresh = new Workspace(s.root, resources, packs);
  await fresh.init();
  assert.ok(!fresh.entries.get(e.id).missing);
  assert.ok(!fresh.entries.get(e.id).changed);
});
test("Legacy external references migrate to managed copies and old project references survive deleted originals", async () => {
  const s = await store(),
    original = path.join(s.root, "outside.wav");
  await fs.copyFile("tests/fixtures/tone.wav", original);
  const stat = await fs.stat(original),
    id = "old-source";
  s.entries.set(id, {
    id,
    kind: "file",
    name: "outside.wav",
    ext: "wav",
    type: "audio/wav",
    path: original,
    size: stat.size,
    mtime: stat.mtimeMs,
    cell: { x: 3, y: 4 },
    parentId: null,
  });
  await s.persist();
  const fresh = new Workspace(s.root, resources, packs);
  await fresh.init();
  assert.notEqual(fresh.entries.get(id).path, original);
  assert.deepEqual(fresh.entries.get(id).cell, { x: 3, y: 4 });
  await fs.rm(original);
  const p = createTimelineProject("Eski proje");
  addClip(p, "A1", { id, name: "outside.wav", duration: 1 });
  const file = await fresh.importBlob(
    Buffer.from(
      JSON.stringify({
        type: "ConvertorXPStudio",
        version: 1,
        project: p,
        sources: [{ id, path: original, size: stat.size, mtime: stat.mtimeMs }],
      }),
    ),
    "Eski.cxp-proj",
  );
  const opened = await openStudioProjectEntry(fresh, file.id);
  assert.equal(opened.issues.length, 0);
  assert.equal(opened.project.tracks.audio[0].clips[0].fileId, id);
});
test("Sorting is natural, folders first and never mutates desktop positions", () => {
  const input = [
    {
      id: "10",
      name: "Foto 10.png",
      ext: "png",
      size: 3,
      cell: { x: 7, y: 5 },
    },
    { id: "2", name: "Foto 2.jpg", ext: "jpg", size: 8, cell: { x: 0, y: 9 } },
    { id: "f", name: "Klasör", kind: "folder" },
  ];
  assert.deepEqual(
    sortWorkspaceEntries(input).map((e) => e.id),
    ["f", "2", "10"],
  );
  assert.deepEqual(
    sortWorkspaceEntries(input, "size", "desc").map((e) => e.id),
    ["f", "2", "10"],
  );
  assert.deepEqual(input[0].cell, { x: 7, y: 5 });
});
