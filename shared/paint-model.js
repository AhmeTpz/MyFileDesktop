export const PAINT_MAX_PIXELS = 24_000_000;
export const PAINT_MAX_EDGE = 16_384;

export function paintCanvasSize(width, height) {
  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width < 1 ||
    height < 1
  )
    throw Error("Görsel ölçüleri geçersiz.");
  if (
    width > PAINT_MAX_EDGE ||
    height > PAINT_MAX_EDGE ||
    width * height > PAINT_MAX_PIXELS
  )
    throw Error(
      `Görsel ${width} × ${height} piksel. Paint en fazla 24 megapiksel ve kenar başına 16384 piksel destekliyor. Önce boyutlandırın; kaynak görsel değiştirilmedi.`,
    );
  return { width, height };
}

export function rememberPaintSnapshot(
  undo,
  redo,
  target,
  snapshot,
  clearRedo = false,
  budget = 128 * 1024 ** 2,
) {
  if (clearRedo) redo.length = 0;
  target.push(snapshot);
  if (target.length > 35) target.shift();
  const bytes = (s) =>
    (s.canvasData?.data?.byteLength || 0) +
    (s.floating?.canvasData?.data?.byteLength || 0);
  const total = () => [...undo, ...redo].reduce((n, s) => n + bytes(s), 0);
  while (undo.length + redo.length > 1 && total() > budget) {
    if (undo.length && (undo !== target || undo.length > 1)) undo.shift();
    else if (redo.length) redo.shift();
    else break;
  }
}

export function paintTextLayer(createCanvas, text, options) {
  if (!text.trim()) return null;
  if (text.length > 10000)
    throw Error("Metin çok uzun. En fazla 10000 karakter ekleyebilirsiniz.");
  const size = Math.max(8, Math.min(512, Number(options.fontSize) || 16));
  const font = `${options.isItalic ? "italic " : ""}${options.isBold ? "bold " : ""}${size}px "${options.fontFamily || "Tahoma"}", sans-serif`;
  const canvas = createCanvas(1, 1),
    measure = canvas.getContext("2d");
  if (!measure) throw Error("Metin çizim alanı oluşturulamadı.");
  measure.font = font;
  const lines = text.replace(/\r\n?/g, "\n").split("\n"),
    lineHeight = Math.ceil(size * 1.3),
    pad = 4;
  const width = Math.max(
      20,
      Math.ceil(
        Math.max(...lines.map((line) => measure.measureText(line).width)),
      ) +
        pad * 2,
    ),
    height = Math.max(20, lines.length * lineHeight + pad * 2);
  paintCanvasSize(width, height);
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw Error("Metin çizim alanı oluşturulamadı.");
  ctx.font = font;
  ctx.textBaseline = "top";
  ctx.fillStyle = options.secondaryColor || "#ffffff";
  if (options.isOpaque) ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = options.primaryColor || "#000000";
  lines.forEach((line, i) => {
    const y = pad + i * lineHeight;
    ctx.fillText(line, pad, y);
    if (options.isUnderline) {
      ctx.strokeStyle = ctx.fillStyle;
      ctx.lineWidth = Math.max(1, size / 14);
      ctx.beginPath();
      ctx.moveTo(pad, y + size);
      ctx.lineTo(pad + ctx.measureText(line).width, y + size);
      ctx.stroke();
    }
  });
  return canvas;
}
