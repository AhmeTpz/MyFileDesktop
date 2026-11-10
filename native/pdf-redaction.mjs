import fs from "node:fs/promises";
import path from "node:path";
import { GlobalFonts } from "@napi-rs/canvas";
import { PDFDict, PDFDocument, PDFName } from "pdf-lib";
import { renderPdfPage } from "./pdf-editor.mjs";

const dpi = 160;
const pixelBudget = 120_000_000;
const name = PDFName.of;

function paintMark(paint, viewport, { box, replacement }) {
  const [ax, ay] = viewport.convertToViewportPoint(box[0], box[1]);
  const [bx, by] = viewport.convertToViewportPoint(box[2], box[3]);
  const bounds = [
    Math.min(ax, bx),
    Math.min(ay, by),
    Math.max(ax, bx),
    Math.max(ay, by),
  ];
  const [left, top, right, bottom] = bounds;
  if (
    left < -1 ||
    top < -1 ||
    right > viewport.width + 1 ||
    bottom > viewport.height + 1
  )
    throw Error("Sansür alanı görünür sayfanın dışında. Alanı yeniden seç.");

  const margin = Math.ceil(viewport.scale * (replacement ? 0.75 : 1.25));
  const x = Math.floor(left) - margin,
    y = Math.floor(top) - margin;
  paint.fillStyle = replacement ? "#fff" : "#000";
  paint.fillRect(
    x,
    y,
    Math.ceil(right) + margin - x,
    Math.ceil(bottom) + margin - y,
  );
  if (!replacement) return;

  const preferred = (bottom - top) * 0.82;
  paint.font = `${preferred}px CxpPdfRedaction`;
  const measured = paint.measureText(replacement).width;
  const size = preferred * Math.min(1, (right - left) / Math.max(measured, 1));
  if (size < 5 * viewport.scale)
    throw Error("Yeni yazı seçili alana sığmıyor. Daha kısa bir yazı kullan.");
  paint.font = `${size}px CxpPdfRedaction`;
  paint.textBaseline = "middle";
  paint.fillStyle = "#111";
  paint.fillText(replacement, left, (top + bottom) / 2);
}

export async function redactPdf(ctx, settings, opened) {
  let pixels = 0;
  for (let i = 1; i <= opened.numPages; i++) {
    const page = await opened.getPage(i);
    const viewport = page.getViewport({ scale: dpi / 72 });
    pixels += Math.ceil(viewport.width) * Math.ceil(viewport.height);
    if (pixels > pixelBudget)
      throw Error(
        "Güvenli görsel kopya sınırı aşıldı. Belgeyi daha küçük parçalara böl.",
      );
  }
  if (
    settings.redactions.some((mark) => mark.replacement) &&
    !GlobalFonts.registerFromPath(ctx.font, "CxpPdfRedaction")
  )
    throw Error("Yeni yazı için yerel yazı tipi yüklenemedi.");
  // Rebuild from newly rendered pixels. No PDF object from any input is copied.
  const output = await PDFDocument.create({ updateMetadata: false });
  for (let i = 1; i <= opened.numPages; i++) {
    if (ctx.signal?.aborted) throw Error("PDF işlemi iptal edildi.");
    const page = await opened.getPage(i);
    const { canvas, viewport } = await renderPdfPage(page, dpi);
    const paint = canvas.getContext("2d");
    for (const mark of settings.redactions)
      if (mark.pageId === settings.pages[i - 1].id)
        paintMark(paint, viewport, mark);
    const { width, height } = page.getViewport({ scale: 1 });
    const image = await output.embedPng(canvas.toBuffer("image/png"));
    output
      .addPage([width, height])
      .drawImage(image, { x: 0, y: 0, width, height });
    page.cleanup();
    ctx.progress?.(40 + Math.round((55 * i) / opened.numPages));
  }
  const file = path.join(ctx.dir, "sansurlu-kopya.pdf");
  await fs.writeFile(file, await output.save());
  const verified = await PDFDocument.load(await fs.readFile(file), {
    updateMetadata: false,
  });
  if (
    verified.getPageCount() !== opened.numPages ||
    [
      "Names",
      "Metadata",
      "AcroForm",
      "Outlines",
      "OpenAction",
      "StructTreeRoot",
    ].some((key) => verified.catalog.has(name(key)))
  )
    throw Error("Sansürlü kopya doğrulanamadı.");
  for (const page of verified.getPages()) {
    const resources = page.node.Resources();
    const images = resources?.lookupMaybe(name("XObject"), PDFDict);
    const fonts = resources?.lookupMaybe(name("Font"), PDFDict);
    const image = images?.keys().length === 1 ? images.lookup(images.keys()[0]) : null;
    if (
      image?.dict?.get(name("Subtype")) !== name("Image") ||
      fonts?.keys().length ||
      page.node.Annots()?.size()
    )
      throw Error("Sansürlü sayfanın yalnız görüntü içerdiği doğrulanamadı.");
  }
  ctx.notice?.(
    "Bu kopya sayfa görüntülerinden oluşur. Metin seçimi, formlar, bağlantılar ve ekler aktarılmaz.",
  );
  return [file];
}
