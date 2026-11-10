import fs from "node:fs/promises";
import path from "node:path";
import { readPDF } from "./core-engines.mjs";
import { renderPdfPage } from "./pdf-editor.mjs";
import { run } from "./util.mjs";

const xrefWarnings = [
  "file is damaged",
  "can't find startxref",
  "attempting to reconstruct cross-reference table",
];

export async function repairPdf(ctx) {
  const [input] = ctx.inputs;
  if (!ctx.engines.qpdf) throw Error("PDF onarım bileşeni gerekli.");
  if ((await fs.stat(input)).size > 64 * 1024 ** 2)
    throw Error("Çapraz başvuru onarımı en fazla 64 MB belgeyi doğrular.");
  const output = path.join(ctx.dir, "onarilmis.pdf");
  const opts = { signal: ctx.signal, env: { LC_ALL: "C" } };
  let rewritten;
  try {
    rewritten = await run(
      ctx.engines.qpdf,
      ["--warning-exit-0", input, output],
      opts,
    );
  } catch (error) {
    if (ctx.signal?.aborted) throw error;
    throw Error(
      "PDF güvenli biçimde onarılamadı. Dosya parola korumalı veya içeriği eksik olabilir.",
    );
  }
  const warnings = rewritten.stderr
    .split(/\r?\n/)
    .filter((line) => /^WARNING:/i.test(line))
    .map((line) => line.toLowerCase());
  if (!warnings.length)
    throw Error("Bu PDF’de onarılacak çapraz başvuru hatası bulunmadı.");
  if (
    warnings.some(
      (line) => !xrefWarnings.some((warning) => line.endsWith(": " + warning)),
    ) ||
    !warnings.some((line) => line.endsWith(": " + xrefWarnings.at(-1)))
  )
    throw Error(
      "PDF’de çapraz başvuru dışında hasar var. İçeriği eksik olabilecek bir kopya üretilmedi.",
    );
  await run(ctx.engines.qpdf, ["--suppress-recovery", "--check", output], opts);
  const before = await readPDF(input);
  try {
    const after = await readPDF(output);
    try {
      if (
        !before.numPages ||
        before.numPages !== after.numPages ||
        before.numPages > 200
      )
        throw Error("PDF sayfalarının tamamı güvenli biçimde doğrulanamadı.");
      let pixelCount = 0;
      for (let i = 1; i <= before.numPages; i++) {
        if (ctx.signal?.aborted) throw Error("PDF onarımı iptal edildi.");
        const a = await before.getPage(i),
          b = await after.getPage(i);
        const area = a.getViewport({ scale: 1 });
        pixelCount += area.width * area.height;
        if (pixelCount > 120_000_000)
          throw Error("PDF görsel doğrulama sınırını aşıyor.");
        const text = async (page) =>
          (await page.getTextContent()).items
            .map((item) => item.str)
            .join("\n");
        const [left, right] = await Promise.all([
          renderPdfPage(a, 72),
          renderPdfPage(b, 72),
        ]);
        if (
          (await text(a)) !== (await text(b)) ||
          left.canvas.width !== right.canvas.width ||
          left.canvas.height !== right.canvas.height ||
          !left.canvas
            .toBuffer("image/png")
            .equals(right.canvas.toBuffer("image/png"))
        )
          throw Error(`Sayfa ${i} değişti. Onarılmış kopya doğrulanamadı.`);
        a.cleanup();
        b.cleanup();
        ctx.progress?.(45 + Math.round((50 * i) / before.numPages));
      }
    } finally {
      await after.destroy();
    }
  } finally {
    await before.destroy();
  }
  ctx.notice?.(
    "Çapraz başvuru tablosu onarıldı. Sayfa sayısı, metin ve görünüm eşleşti.",
  );
  return [output];
}
