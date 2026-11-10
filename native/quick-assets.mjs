import fs from "node:fs/promises";
import path from "node:path";
import iconv from "iconv-lite";
import { loadImage } from "@napi-rs/canvas";
import { headerAnimation } from "./util.mjs";
import { parseSubtitles } from "../shared/media-effects.js";
export function needsQuickAsset(o) {
  return (
    o.action === "subtitle" ||
    (o.action === "overlay" && o.overlayKind === "logo")
  );
}
function rasterDimensions(b) {
  if (
    b.length >= 24 &&
    b.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
  )
    return [b.readUInt32BE(16), b.readUInt32BE(20)];
  if (b.length >= 30 && b.subarray(8, 12).toString() === "WEBP") {
    const kind = b.subarray(12, 16).toString();
    if (kind === "VP8X") {
      if (b[20] & 2) throw Error("Logo statik olmalı.");
      return [1 + b.readUIntLE(24, 3), 1 + b.readUIntLE(27, 3)];
    }
    if (kind === "VP8 ")
      return [b.readUInt16LE(26) & 16383, b.readUInt16LE(28) & 16383];
    if (kind === "VP8L")
      return [
        1 + ((b[21] | (b[22] << 8)) & 16383),
        1 + (((b[22] >> 6) | (b[23] << 2) | (b[24] << 10)) & 16383),
      ];
  }
  if (b[0] === 255 && b[1] === 216)
    for (let p = 2; p + 9 < b.length;) {
      if (b[p] !== 255) break;
      const marker = b[p + 1],
        length = b.readUInt16BE(p + 2);
      if (
        [
          192, 193, 194, 195, 197, 198, 199, 201, 202, 203, 205, 206, 207,
        ].includes(marker)
      )
        return [b.readUInt16BE(p + 7), b.readUInt16BE(p + 5)];
      if (length < 2) break;
      p += length + 2;
    }
  return null;
}
export async function inspectQuickAsset(file, o) {
  const stat = await fs.stat(file);
  if (o.action === "subtitle") {
    if (
      ![".srt", ".vtt"].includes(path.extname(file).toLowerCase()) ||
      stat.size > 2_000_000
    )
      throw Error("En fazla 2 MB SRT/VTT dosyası seç.");
    const raw = await fs.readFile(file),
      text = iconv.decode(
        raw,
        o.subtitleEncoding === "windows1254" ? "windows-1254" : "utf8",
      );
    if (text.includes("\uFFFD"))
      throw Error(
        "Altyazı karakterleri okunamadı. Kodlamayı Windows-1254 olarak deneyin.",
      );
    return { cues: parseSubtitles(text) };
  }
  if (
    ![".png", ".jpg", ".jpeg", ".webp"].includes(
      path.extname(file).toLowerCase(),
    ) ||
    stat.size > 30 * 1024 ** 2
  )
    throw Error("Logo için en fazla 30 MB statik PNG/JPG/WebP seç.");
  const h = await fs.open(file, "r"),
    head = Buffer.alloc(65536);
  try {
    await h.read(head, 0, head.length, 0);
  } finally {
    await h.close();
  }
  if (headerAnimation(head))
    throw Error("Logo statik olmalı; animasyonlu görsel kullanılamaz.");
  const dimensions =
    rasterDimensions(head) || rasterDimensions(await fs.readFile(file));
  if (!dimensions) throw Error("Logo için geçerli statik PNG/JPEG/WebP seç.");
  if (
    !dimensions[0] ||
    !dimensions[1] ||
    dimensions[0] * dimensions[1] > 24_000_000
  )
    throw Error("Logo en fazla 24 MP olabilir.");
  const img = await loadImage(file);
  if (!img.width || !img.height || img.width * img.height > 24_000_000)
    throw Error("Logo en fazla 24 MP olabilir.");
  return { width: img.width, height: img.height };
}
export async function assertQuickAsset(store, o) {
  if (!needsQuickAsset(o)) return null;
  const entry = store.entries.get(o.assetId);
  if (!entry || entry.kind === "folder" || !o.assetRevision)
    throw Error("Önce logo veya altyazı dosyası seç.");
  await store.assertRevision(entry.id, o.assetRevision);
  return entry;
}
