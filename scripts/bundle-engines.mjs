import fs from "node:fs/promises";
import path from "node:path";
import { Packages } from "../native/packages.mjs";
import { findFile } from "../native/util.mjs";
const resources = path.resolve("resources");
const packs = new Packages({
  root: path.join(resources, "build-packs"),
  resources,
});
await packs.init();
for (const p of packs.manifest.packages.filter((p) => p.bundled)) {
  const target = path.join(resources, "engines", p.id);
  if (await findFile(target, p.entry).catch(() => null)) {
    console.log("Already bundled", p.id);
    continue;
  }
  const archive = path.join(
    resources,
    "downloads",
    decodeURIComponent(new URL(p.url).pathname.split("/").pop()),
  );
  const source = path.join(packs.root, p.id, p.version);
  if (!(await findFile(source, p.entry).catch(() => null)))
    await packs.install(p.id, archive);
  await fs.cp(source, target, {
    recursive: true,
  });
  console.log("Bundled", p.id, await findFile(target, p.entry));
}
