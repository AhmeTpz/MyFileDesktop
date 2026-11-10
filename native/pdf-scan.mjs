import fs from "node:fs/promises";
import path from "node:path";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { PDFDocument, rgb } from "pdf-lib";
import { pdfLayout } from "../shared/pdf-layout.js";
import { run } from "./util.mjs";

export async function scanPdfJob(ctx) {
  const { corners, mode, deskew, split } = ctx.options.scan;
  const raw = ctx.inputs[0],
    source = path.join(ctx.dir, "oriented.png");
  const corrected = path.join(ctx.dir, "corrected.png");
  const env = {
    MAGICK_CONFIGURE_PATH: path.join(ctx.resources, "policy"),
    MAGICK_TEMPORARY_PATH: ctx.dir,
  };
  const opts = { signal: ctx.signal, env, timeout: 60000 };
  if (!ctx.engines.image)
    throw Error("Tarama düzeltme için görsel bileşeni gerekli.");
  const count = (
    await run(
      ctx.engines.image,
      ["identify", "-ping", "-format", "%n\n", raw],
      opts,
    )
  ).stdout.trim();
  if (count !== "1")
    throw Error("Tarama düzeltme tek karelik görsellerde çalışır.");
  await run(
    ctx.engines.image,
    [raw, "-auto-orient", "-resize", "4200x4200>", "+repage", source],
    opts,
  );
  const pixels = await loadImage(source);
  const points = corners.map(([x, y]) => [
    x * (pixels.width - 1),
    y * (pixels.height - 1),
  ]);
  const length = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  const width = Math.round(
    (length(points[0], points[1]) + length(points[2], points[3])) / 2,
  );
  const height = Math.round(
    (length(points[0], points[3]) + length(points[1], points[2])) / 2,
  );
  if (width < 8 || height < 8) throw Error("Tarama alanı çok küçük.");
  const destinations = [
    [0, 0],
    [width - 1, 0],
    [width - 1, height - 1],
    [0, height - 1],
  ];
  const pairs = points
    .map((point, i) => [...point, ...destinations[i]].join(","))
    .join(" ");
  await run(
    ctx.engines.image,
    [
      source,
      "-background",
      "white",
      "-alpha",
      "remove",
      "-virtual-pixel",
      "white",
      "-define",
      "distort:viewport=" + width + "x" + height + "+0+0",
      "-distort",
      "Perspective",
      pairs,
      "+repage",
      ...(deskew ? ["-deskew", "40%", "+repage"] : []),
      ...(mode !== "color" ? ["-colorspace", "Gray"] : []),
      ...(mode === "clean" ? ["-lat", "45x45+8%"] : []),
      corrected,
    ],
    opts,
  );
  const image = await loadImage(corrected);
  const pdf = await PDFDocument.create();
  const half = Math.floor(image.width / 2);
  const regions = split
    ? [
        [0, half],
        [half, image.width - half],
      ]
    : [[0, image.width]];
  for (const [x, w] of regions) {
    const canvas = createCanvas(w, image.height);
    canvas
      .getContext("2d")
      .drawImage(image, x, 0, w, image.height, 0, 0, w, image.height);
    const content = await pdf.embedPng(canvas.toBuffer("image/png"));
    const layout = pdfLayout(w, image.height);
    const page = pdf.addPage([layout.pageWidth, layout.pageHeight]);
    page.drawRectangle({
      width: layout.pageWidth,
      height: layout.pageHeight,
      color: rgb(1, 1, 1),
    });
    page.drawImage(content, layout);
  }
  const out = path.join(ctx.dir, "tarama.pdf");
  await fs.writeFile(out, await pdf.save());
  const reopened = await PDFDocument.load(await fs.readFile(out));
  if (reopened.getPageCount() !== regions.length)
    throw Error("Tarama çıktısı doğrulanamadı.");
  return [out];
}
