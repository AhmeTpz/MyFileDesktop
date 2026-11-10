import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { uniqueCopy, inside, safeName } from "./util.mjs";

export async function copyIntoWorkspace(
  store,
  source,
  name = path.basename(source),
) {
  const before = await fs.stat(source);
  if (!before.isFile()) throw Error("Dosya seçilmeli.");
  const prefix = randomUUID() + "-",
    ext = path.extname(source),
    stem = safeName(path.parse(name).name);
  const filename =
    prefix + stem.slice(0, Math.max(1, 180 - prefix.length - ext.length)) + ext;
  const target = await uniqueCopy(
    source,
    path.join(store.root, "sources"),
    filename,
  );
  try {
    const after = await fs.stat(source),
      copy = await fs.stat(target);
    if (
      after.size !== before.size ||
      after.mtimeMs !== before.mtimeMs ||
      copy.size !== before.size
    )
      throw Error("Dosya kopyalanırken değişti. Yeniden içe aktar.");
    return {
      path: target,
      originalSource: {
        path: path.resolve(source),
        size: before.size,
        mtime: before.mtimeMs,
        copyPath: target,
        copySize: copy.size,
        copyMtime: copy.mtimeMs,
      },
    };
  } catch (e) {
    await fs.rm(target, { force: true });
    throw e;
  }
}

// Old projects may still reference the pre-import physical path. Resolve that
// exact snapshot to the preserved app copy, never to a same-named newer file.
export function resolveProjectSource(store, source) {
  if (typeof source.path !== "string") return source;
  const key = (p) => path.resolve(p).toLocaleLowerCase("en");
  for (const entry of store.entries.values()) {
    const original = entry.originalSource;
    if (
      original &&
      key(original.path) === key(source.path) &&
      original.size === source.size &&
      original.mtime === source.mtime &&
      inside(path.join(store.root, "sources"), original.copyPath)
    )
      return {
        ...source,
        path: original.copyPath,
        size: original.copySize,
        mtime: original.copyMtime,
      };
  }
  return source;
}
