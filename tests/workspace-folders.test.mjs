import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import { Workspace } from "../native/workspace.mjs";
import { migrateFolders } from "../native/workspace-folders.mjs";
import { eligible, operations } from "../shared/catalog.js";
import { createPlaybackNavigation, srtToVtt } from "../shared/player-state.js";
const packs = { executable: async () => null };
async function workspace() {
  await fs.mkdir(".cxp-test", { recursive: true });
  const root = await fs.mkdtemp(path.resolve(".cxp-test/folders-"));
  const store = new Workspace(root, path.resolve("resources"), packs);
  await store.init();
  return store;
}
const hash = async (f) =>
  createHash("sha256")
    .update(await fs.readFile(f))
    .digest("hex");
test("Old entries migrate to desktop, malformed folder cycles are repaired, folder inputs cannot reach engines", () => {
  const entries = new Map([
    ["a", { id: "a", name: "old.txt" }],
    ["b", { id: "b", kind: "folder", parentId: "c" }],
    ["c", { id: "c", kind: "folder", parentId: "b" }],
  ]);
  migrateFolders(entries);
  assert.equal(entries.get("a").parentId, null);
  assert.equal(entries.get("b").parentId, null);
  for (const op of operations)
    assert.equal(eligible(op, [entries.get("b")]), false);
});
test("Nested move, per-folder collisions, restart and recursive removal preserve physical originals", async () => {
  const s = await workspace(),
    source = path.join(s.root, "Türkçe.txt");
  await fs.writeFile(source, "çığ öş");
  const before = await hash(source);
  const a = await s.createFolder("Belgeler"),
    b = await s.createFolder("Alt", a.id),
    e = await s.add(source),
    second = await s.add(source);
  assert.equal(second.name, "Türkçe (1).txt");
  await s.moveEntries([e.id], b.id);
  assert.equal(s.entries.get(e.id).parentId, b.id);
  await assert.rejects(s.moveEntries([a.id], b.id), /kendi içine/);
  await assert.rejects(s.createFolder("../kaçış"), /Geçerli/);
  const restarted = new Workspace(s.root, s.resources, packs);
  await restarted.init();
  assert.equal(restarted.entries.get(e.id).parentId, b.id);
  const removed = await restarted.removeEntries([a.id]);
  assert.ok(removed.includes(e.id));
  assert.ok(!restarted.entries.has(e.id));
  assert.equal(await hash(source), before);
});
test("Folder import/export preserves tree, collision numbering, Turkish names and supports cancellation", async () => {
  const s = await workspace(),
    src = path.join(s.root, "Girdi"),
    dest = path.join(s.root, "Dışarı");
  await fs.mkdir(path.join(src, "İç"), { recursive: true });
  await fs.mkdir(dest);
  await fs.writeFile(path.join(src, "İç", "Şarkı.txt"), "özgün");
  const before = await hash(path.join(src, "İç", "Şarkı.txt"));
  const imported = await s.importPaths([src]);
  assert.equal(imported.length, 3);
  assert.equal(imported[2].parentId, imported[1].id);
  await s.exportEntries([imported[0].id], dest);
  await s.exportEntries([imported[0].id], dest);
  assert.equal(
    await fs.readFile(path.join(dest, "Girdi (1)", "İç", "Şarkı.txt"), "utf8"),
    "özgün",
  );
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(
    s.exportEntries([imported[0].id], dest, controller.signal),
  );
  assert.equal(await hash(path.join(src, "İç", "Şarkı.txt")), before);
});
test("Publish retains identity and folder for Save; copy/fallback never overwrite another entry", async () => {
  const s = await workspace(),
    f = await s.createFolder("Çıktılar"),
    e = await s.importBlob(Buffer.from("ilk"), "not.txt", { folderId: f.id });
  const temp = path.join(s.root, "temp.txt");
  await fs.writeFile(temp, "son");
  const result = await s.publishFile(temp, {
    replaceId: e.id,
    revision: e.revision,
  });
  assert.equal(result.id, e.id);
  assert.equal(result.parentId, f.id);
  await assert.rejects(
    s.publishFile(temp, { replaceId: e.id, revision: e.revision }),
    /değişmiş/,
  );
  const copy = await s.publishFile(temp, { name: "not.txt", folderId: f.id });
  assert.notEqual(copy.id, e.id);
  assert.equal(copy.name, "not (1).txt");
  await s.removeEntries([f.id]);
  const fallback = await s.publishFile(temp, {
    name: "not.txt",
    folderId: f.id,
  });
  assert.equal(fallback.parentId, null);
  assert.equal(fallback.destinationFallback, true);
});
test("Playback navigation stops automatically, shuffles without immediate repetition and previous follows played history", () => {
  const nav = createPlaybackNavigation(() => 0);
  nav.record("a");
  assert.equal(nav.next(["a", "b", "c"], "a", true, true), "b");
  assert.equal(nav.next(["a", "b", "c"], "b", true, true), "c");
  assert.equal(nav.next(["a", "b", "c"], "c", true, true), null);
  assert.equal(nav.previous(["a", "b", "c"], "c"), "b");
  assert.equal(nav.previous(["a", "b", "c"], "b"), "a");
  assert.equal(nav.next(["a"], "a", true, true), null);
  assert.equal(nav.next(["a", "b"], "b", false, true), null);
  assert.equal(nav.next(["a", "b"], "b", false, false), "a");
});
test("Turkish SRT and VTT subtitles retain text and timing; malformed input rejected", () => {
  const vtt = srtToVtt(
    "1\r\n00:00:01,230 --> 00:00:03,000\r\nÇığ, öğle ve ŞİİR\r\n",
  );
  assert.match(vtt, /00:00:01\.230 --> 00:00:03\.000/);
  assert.match(vtt, /Çığ, öğle ve ŞİİR/);
  assert.equal(srtToVtt(vtt), vtt);
  assert.throws(() => srtToVtt("bozuk"));
});
