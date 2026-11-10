import fs from "node:fs/promises";
import path from "node:path";
import { createCanvas } from "@napi-rs/canvas";
import { createWorker } from "tesseract.js";
import {
  PDFDocument,
  beginText,
  endText,
  popGraphicsState,
  pushGraphicsState,
  setFontAndSize,
  setTextMatrix,
  setTextRenderingMode,
  showText,
  TextRenderingMode,
} from "pdf-lib";
import fontkit from "@pdf-lib/fontkit";
import { extractPdfRows } from "../shared/pdf-text-layout.js";
import { renderPdfPage } from "./pdf-editor.mjs";
function usableText(content) {
  const text = content.items
    .map((item) => item.str || "")
    .join("")
    .trim();
  return (
    /[\p{L}\p{N}]/u.test(text) &&
    (text.match(/\ufffd/g)?.length || 0) <= text.length * 0.1
  );
}

function resolvePdfImage(objects, id, signal) {
  if (objects.has(id)) return objects.get(id);
  if (signal?.aborted) return null;
  return new Promise((resolve) => {
    function finish(image = null) {
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
      resolve(image);
    }
    const abort = () => finish();
    const timer = setTimeout(finish, 4000);
    signal?.addEventListener("abort", abort, { once: true });
    objects.get(id, finish);
  });
}

async function pageImages(page, signal) {
  const { OPS, ImageKind } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const { fnArray, argsArray } = await page.getOperatorList();
  const found = [],
    seen = new Set();
  for (const [i, operator] of fnArray.entries()) {
    if (signal?.aborted) throw Error("İptal edildi.");
    const args = argsArray[i];
    const data = args?.[0];
    let image;
    if (operator === OPS.paintInlineImageXObject) image = data;
    else if (
      operator === OPS.paintImageXObject ||
      operator === OPS.paintImageXObjectRepeat
    ) {
      if (seen.has(data)) continue;
      seen.add(data);
      const objects = data?.startsWith("g_") ? page.commonObjs : page.objs;
      image = await resolvePdfImage(objects, data, signal);
    }
    if (
      !image?.data ||
      !image.width ||
      !image.height ||
      image.width * image.height > 24000000 ||
      Math.max(image.width, image.height) > 16384
    )
      continue;
    const { width, height } = image;
    const canvas = createCanvas(width, height),
      ctx = canvas.getContext("2d");
    const pixels = ctx.createImageData(width, height);
    if (image.kind === ImageKind.RGBA_32BPP) pixels.data.set(image.data);
    else if (image.kind === ImageKind.RGB_24BPP) {
      for (let n = 0; n < width * height; n++) {
        pixels.data[n * 4] = image.data[n * 3];
        pixels.data[n * 4 + 1] = image.data[n * 3 + 1];
        pixels.data[n * 4 + 2] = image.data[n * 3 + 2];
        pixels.data[n * 4 + 3] = 255;
      }
    } else if (image.kind === ImageKind.GRAYSCALE_1BPP) {
      const stride = Math.ceil(width / 8);
      for (let y = 0; y < height; y++)
        for (let x = 0; x < width; x++) {
          const value =
            image.data[y * stride + (x >> 3)] & (128 >> (x & 7)) ? 255 : 0;
          const offset = (y * width + x) * 4;
          pixels.data.set([value, value, value, 255], offset);
        }
    } else continue;
    ctx.putImageData(pixels, 0, 0);
    found.push(canvas.toBuffer("image/png"));
  }
  return found;
}

function addSearchLayer(page, font, words, viewport) {
  const fontKey = page.node.newFontDictionary(font.name, font.ref);
  for (const word of words) {
    const { x0, y0, x1, y1 } = word.bbox;
    if (!word.text.trim() || x1 <= x0 || y1 <= y0) continue;
    const [x, y] = viewport.convertToPdfPoint(x0, y1 - (y1 - y0) * 0.13);
    const [rightX, rightY] = viewport.convertToPdfPoint(
      x1,
      y1 - (y1 - y0) * 0.13,
    );
    const distance = Math.hypot(rightX - x, rightY - y);
    if (!distance) continue;
    const angle = Math.atan2(rightY - y, rightX - x);
    const size = (y1 - y0) / viewport.scale;
    const width = font.widthOfTextAtSize(word.text, size);
    const stretch = width ? distance / width : 1;
    page.pushOperators(
      pushGraphicsState(),
      beginText(),
      setFontAndSize(fontKey, size),
      setTextRenderingMode(TextRenderingMode.Invisible),
      setTextMatrix(
        Math.cos(angle) * stretch,
        Math.sin(angle) * stretch,
        -Math.sin(angle),
        Math.cos(angle),
        x,
        y,
      ),
      showText(font.encodeText(word.text)),
      endText(),
      popGraphicsState(),
    );
  }
}

export async function pdfContentJob(ctx, settings, input, opened) {
  const action = settings.action;
  const wantsPdf = action === "ocr" && settings.format === "pdf";
  const rowsByPage = [],
    extracted = [];
  let worker, searchable, font;
  const abort = () => {
    void worker?.terminate().catch(() => {});
  };
  ctx.signal?.addEventListener("abort", abort, { once: true });
  try {
    for (let index = 1; index <= opened.numPages; index++) {
      if (ctx.signal?.aborted) throw Error("İptal edildi.");
      const page = await opened.getPage(index);
      const viewport = page.getViewport({ scale: 1 });
      if (action === "images") {
        const images = await pageImages(page, ctx.signal);
        for (const [imageIndex, image] of images.entries()) {
          const out = path.join(
            ctx.dir,
            "sayfa-" + index + "-gorsel-" + (imageIndex + 1) + ".png",
          );
          await fs.writeFile(out, image);
          extracted.push(out);
        }
        page.cleanup();
        ctx.progress?.(40 + Math.round((54 * index) / opened.numPages));
        continue;
      }
      const content = await page.getTextContent();
      const hasText = usableText(content);
      let rows = extractPdfRows(content, viewport);
      const useOcr =
        action === "ocr" &&
        settings.pages[index - 1]?.source !== null &&
        (settings.force || !hasText);
      if (useOcr) {
        if (!ctx.engines.ocr)
          throw Error("Taranmış sayfalar için OCR bileşenini kur.");
        worker ??= await createWorker(settings.language, 1, {
          langPath: path.dirname(ctx.engines.ocr),
          cacheMethod: "none",
          gzip: true,
        });
        const { canvas, viewport: raster } = await renderPdfPage(page, 240);
        const { data } = await worker.recognize(
          canvas.toBuffer("image/png"),
          {},
          { text: true, blocks: true },
        );
        if (!data.text.trim())
          ctx.notice?.(
            "Sayfa " + index + " için okunabilir OCR metni bulunamadı.",
          );
        const lines = (data.blocks || []).flatMap((b) =>
          b.paragraphs.flatMap((p) => p.lines),
        );
        rows = lines.length
          ? lines.map((line) => ({
              text: line.text.trim(),
              cells: [{ x: 0, text: line.text.trim() }],
            }))
          : data.text
              .trim()
              .split(/\r?\n/)
              .filter(Boolean)
              .map((text) => ({ text, cells: [{ x: 0, text }] }));
        if (wantsPdf) {
          if (!searchable) {
            searchable = await PDFDocument.load(await fs.readFile(input));
            searchable.registerFontkit(fontkit);
            font = await searchable.embedFont(await fs.readFile(ctx.font));
          }
          addSearchLayer(
            searchable.getPage(index - 1),
            font,
            lines.flatMap((line) => line.words),
            raster,
          );
          if (settings.force && hasText)
            ctx.notice?.(
              "Zorlanan OCR, mevcut metinle örtüşebilir. Sonucu metin aramasıyla kontrol et.",
            );
        }
      }
      rowsByPage.push(rows);
      page.cleanup();
      ctx.progress?.(40 + Math.round((54 * index) / opened.numPages));
    }
  } finally {
    ctx.signal?.removeEventListener("abort", abort);
    await worker?.terminate().catch(() => {});
  }
  if (action === "images") {
    if (!extracted.length)
      throw Error("Seçili sayfalarda çıkarılabilir gömülü görsel bulunamadı.");
    return extracted;
  }
  if (wantsPdf) {
    if (!searchable) return [input];
    const out = path.join(ctx.dir, "aranabilir.pdf");
    await fs.writeFile(
      out,
      await searchable.save({ updateFieldAppearances: false }),
    );
    return [out];
  }
  const out = path.join(ctx.dir, "metin.txt");
  const text = rowsByPage
    .map(
      (rows, i) =>
        "— Sayfa " + (i + 1) + " —\n" + rows.map((row) => row.text).join("\n"),
    )
    .join("\n\n");
  await fs.writeFile(out, text, "utf8");
  return [out];
}
