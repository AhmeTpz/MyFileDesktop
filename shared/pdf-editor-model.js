export const pdfActions = [
  "save",
  "split",
  "png",
  "jpg",
  "txt",
  "compress",
  "ocr",
  "images",
  "privacy",
  "protect",
  "redact",
];

export function pdfSelection(pages, id, current, anchor, mode) {
  if (mode === "range") {
    const first = pages.findIndex((page) => page.id === anchor);
    const last = pages.findIndex((page) => page.id === id);
    if (first >= 0 && last >= 0)
      return new Set(
        pages
          .slice(Math.min(first, last), Math.max(first, last) + 1)
          .map((p) => p.id),
      );
  }
  if (mode !== "toggle") return new Set([id]);
  const selected = new Set(current);
  if (selected.has(id)) selected.delete(id);
  else selected.add(id);
  return selected;
}

export function movePdfPages(pages, ids, insertion) {
  const selected = new Set(ids);
  const before = pages
    .slice(0, insertion)
    .filter((p) => !selected.has(p.id)).length;
  const retained = pages.filter((p) => !selected.has(p.id));
  retained.splice(before, 0, ...pages.filter((p) => selected.has(p.id)));
  return retained;
}

export function normalizePdfRotation(angle) {
  return ((angle % 360) + 360) % 360;
}

export function pdfDisplayViewport(viewport, crop) {
  if (!crop) return viewport;
  const [x1, y1] = viewport.convertToViewportPoint(crop[0], crop[1]);
  const [x2, y2] = viewport.convertToViewportPoint(crop[2], crop[3]);
  const x = Math.min(x1, x2),
    y = Math.min(y1, y2);
  const adjusted = Object.create(Object.getPrototypeOf(viewport));
  Object.assign(adjusted, viewport, {
    width: Math.abs(x2 - x1),
    height: Math.abs(y2 - y1),
    transform: [...viewport.transform],
  });
  adjusted.transform[4] -= x;
  adjusted.transform[5] -= y;
  return adjusted;
}

const bounded = (v, low, high) => Number.isFinite(v) && v >= low && v <= high;
const coordinate = (v) => bounded(v, -100000, 100000);
const points = (arr, length) =>
  Array.isArray(arr) && arr.length === length && arr.every(coordinate);
const key = (v) => typeof v === "string" && /^[\w.:-]{1,160}$/.test(v);
const rotation = (v) => [0, 90, 180, 270].includes(v);
const validBox = (v) => points(v, 4) && v[2] - v[0] >= 1 && v[3] - v[1] >= 1;

export function validatePdfScan(value) {
  if (
    !value ||
    !Array.isArray(value.corners) ||
    value.corners.length !== 4 ||
    value.corners.some(
      (p) =>
        !Array.isArray(p) || p.length !== 2 || p.some((n) => !bounded(n, 0, 1)),
    ) ||
    !["color", "gray", "clean"].includes(value.mode)
  )
    throw Error("Tarama ayarları geçersiz.");
  const corners = value.corners;
  const turns = corners.map(([ax, ay], i) => {
    const [bx, by] = corners[(i + 1) % 4],
      [cx, cy] = corners[(i + 2) % 4];
    return (bx - ax) * (cy - by) - (by - ay) * (cx - bx);
  });
  if (turns.some((v) => v < 0.004))
    throw Error(
      "Tarama köşelerini saat yönünde ve birbirinden ayrı yerleştir.",
    );
  return {
    corners: structuredClone(corners),
    mode: value.mode,
    deskew: value.deskew === true,
    split: value.split === true,
  };
}

function validAnnotation(item, count) {
  if (!item || !key(item.id) || !/^#[\da-f]{6}$/i.test(item.color || ""))
    return false;
  if (item.type === "ink")
    return (
      Array.isArray(item.points) &&
      item.points.length >= 2 &&
      item.points.length <= 4000 &&
      item.points.every((p) => points(p, 2))
    );
  if (item.type === "highlight") return validBox(item.box);
  if (!points([item.x, item.y], 2) || !rotation(item.angle)) return false;
  if (item.type === "image")
    return (
      Number.isInteger(item.source) &&
      bounded(item.source, 0, count - 1) &&
      bounded(item.width, 1, 10000) &&
      bounded(item.height, 1, 10000)
    );
  return (
    ["text", "note"].includes(item.type) &&
    typeof item.text === "string" &&
    item.text.length > 0 &&
    item.text.length <= 20000 &&
    bounded(item.size, 5, 300) &&
    ["left", "center", "right"].includes(item.align)
  );
}

export function validatePdfEdit(settings) {
  if (["word", "tables", "pptx"].includes(settings?.action))
    throw Error("PDF’den Office biçimine dönüştürme kullanıma kapalı.");
  if (
    !settings ||
    typeof settings !== "object" ||
    JSON.stringify(settings).length > 3_000_000 ||
    !pdfActions.includes(settings.action)
  )
    throw Error("Geçersiz PDF işlemi.");
  const { sources, pages } = settings;
  if (
    !Array.isArray(sources) ||
    !sources.length ||
    sources.length > 200 ||
    sources.some(
      (s) =>
        !s ||
        !key(s.id) ||
        !key(s.revision) ||
        (s.previewId != null && !key(s.previewId)),
    )
  )
    throw Error("PDF kaynak listesi geçersiz.");
  if (
    !Array.isArray(pages) ||
    !pages.length ||
    pages.length > 4000 ||
    new Set(pages.map((p) => p?.id)).size !== pages.length
  )
    throw Error("PDF sayfa listesi geçersiz.");
  for (const page of pages) {
    if (
      !page ||
      !key(page.id) ||
      (page.source !== null &&
        (!Number.isInteger(page.source) ||
          !bounded(page.source, 0, sources.length - 1))) ||
      !Number.isInteger(page.index) ||
      !bounded(page.index, 0, 100000) ||
      !rotation(page.rotation) ||
      (page.crop != null && !validBox(page.crop)) ||
      ((page.source === null || page.paper) &&
        (!bounded(page.width, 20, 10000) ||
          !bounded(page.height, 20, 10000))) ||
      !Array.isArray(page.annotations) ||
      page.annotations.length > 500 ||
      page.annotations.some((a) => !validAnnotation(a, sources.length))
    )
      throw Error("PDF sayfa düzenlemesi geçersiz.");
  }
  const {
    dpi = 150,
    language = "tur+eng",
    format = "pdf",
    targetBytes = 0,
    quality = "lossless",
    force = false,
    replace = false,
    stripMetadata = false,
    stripAttachments = false,
    flatten = false,
    password = "",
    forms = {},
    redactions,
  } = settings;
  if (
    !bounded(dpi, 36, 300) ||
    !["tur+eng", "tur", "eng"].includes(language) ||
    !["pdf", "txt"].includes(format) ||
    !["lossless", "balanced", "small"].includes(quality) ||
    !Number.isSafeInteger(targetBytes) ||
    !bounded(targetBytes, 0, 2_000_000_000) ||
    typeof password !== "string" ||
    password.length > 128 ||
    /[\r\n\u0000]/.test(password) ||
    !forms ||
    Array.isArray(forms) ||
    typeof forms !== "object" ||
    Object.entries(forms).some(
      ([name, value]) =>
        name.length > 500 ||
        !["boolean", "string"].includes(typeof value) ||
        String(value).length > 20000,
    )
  )
    throw Error("Geçersiz PDF çıktı ayarları.");
  if (replace && settings.action !== "save")
    throw Error("Yalnız PDF kaydı güncellenebilir.");
  if (settings.action === "redact") {
    const supported = new Set(pages.filter((page) => !page.paper).map((page) => page.id));
    if (!Array.isArray(redactions) || !redactions.length || redactions.length > 300 ||
      redactions.some((mark) => !mark || !supported.has(mark.pageId) || !validBox(mark.box) ||
        (mark.replacement != null && (typeof mark.replacement !== "string" || !mark.replacement.trim() ||
          mark.replacement.length > 160 || /[\r\n\u0000]/.test(mark.replacement)))))
      throw Error("Sansür alanları geçersiz. Boyutu eşitlenmiş sayfalara bu işlem uygulanamaz.");
  }
  return structuredClone({
    action: settings.action,
    sources,
    pages,
    dpi,
    language,
    format,
    targetBytes,
    quality,
    force: force === true,
    replace: replace === true,
    flatten: flatten === true,
    stripMetadata: stripMetadata === true,
    stripAttachments: stripAttachments === true,
    password,
    forms,
    redactions: settings.action === "redact" ? redactions : undefined,
  });
}
