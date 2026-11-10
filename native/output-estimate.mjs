import fs from "node:fs/promises";
import path from "node:path";
import { imageJob } from "./core-engines.mjs";
import { quickMediaJob } from "./quick-media.mjs";

export async function estimateJob(ctx) {
  // Use the same full encode and validation as Save. The queue deletes these temporary files.
  const outputs = ctx.op.startsWith("image.")
    ? await imageJob(ctx)
    : await quickMediaJob({ ...ctx, preview: false });
  const sizes = await Promise.all(
    outputs.map(async (file) => (await fs.stat(file)).size),
  );
  const size = sizes.reduce((sum, bytes) => sum + bytes, 0);
  const result = { minBytes: size, maxBytes: size, method: "encoded" };
  const file = path.join(ctx.dir, "estimate.json");
  await fs.writeFile(file, JSON.stringify(result));
  return [file];
}
