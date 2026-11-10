import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { createCanvas } from "@napi-rs/canvas";
import { Workspace } from "../native/workspace.mjs";

test("Paint direct save protects imported sources in sibling-prefix folders and inside the output folder", async () => {
  await fs.mkdir(".cxp-paint-work", { recursive: true });
  const base = await fs.mkdtemp(path.resolve(".cxp-paint-work/save-")),
    root = path.join(base, "store"),
    packs = { executable: async () => null },
    store = new Workspace(root, path.resolve("resources"), packs);
  await store.init();
  const original = createCanvas(24, 16).toBuffer("image/png"),
    canvas = createCanvas(24, 16);
  canvas.getContext("2d").fillRect(0, 0, 10, 10);
  const edited = canvas.toBuffer("image/png");
  for (const dir of [root + "-originals", path.join(root, "outputs")]) {
    await fs.mkdir(dir, { recursive: true });
    const source = path.join(dir, "Türkçe.png");
    await fs.writeFile(source, original);
    const entry = await store.add(source),
      result = await store.overwriteEntry(entry.id, edited),
      internal = store.entries.get(entry.id);
    assert.deepEqual(
      await fs.readFile(source),
      original,
      "Imported source must remain byte-identical",
    );
    assert.notEqual(internal.path, source);
    assert.equal(result.output, true);
    assert.deepEqual(await fs.readFile(internal.path), edited);
    const previous = internal.path;
    await store.overwriteEntry(entry.id, edited);
    assert.equal(internal.path, previous, "Later edits update the app copy");
    assert.equal(
      (await fs.readdir(path.join(root, "outputs"))).some((n) =>
        n.endsWith(".tmp"),
      ),
      false,
    );
  }
});
