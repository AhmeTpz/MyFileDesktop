export const videoFormats = ["mp4", "mkv", "webm"];
export const audioFormats = ["mp3", "wav", "flac", "m4a", "ogg"];
export const quickTools = [
  ["trim", "Bölüm kes", "Zaman", "any"],
  ["speed", "Hız değiştir", "Zaman", "any"],
  ["fade", "Başlangıç / bitiş", "Zaman", "any"],
  ["crop", "Kadrajı kırp", "Görüntü", "video"],
  ["rotate", "Döndür / çevir", "Görüntü", "video"],
  ["color", "Renk ayarları", "Görüntü", "video"],
  ["overlay", "Yazı / logo", "Görüntü", "video"],
  ["subtitle", "Altyazı ekle", "Görüntü", "video"],
  ["fit", "Çerçeveye sığdır", "Görüntü", "video"],
  ["sync", "Ses senkronu", "Ses", "both"],
  ["volume", "Ses düzeyi", "Ses", "audio"],
  ["channels", "Ses kanalları", "Ses", "audio"],
  ["audio", "Sesi çıkar", "Ses", "both"],
  ["mute", "Sesi kaldır", "Ses", "both"],
  ["convert", "Dönüştür", "Çıktı", "any"],
  ["compress", "Sıkıştır / boyutlandır", "Çıktı", "any"],
  ["gif", "GIF oluştur", "Çıktı", "video"],
  ["frame", "Kareyi kaydet", "Çıktı", "video"],
];
export function availableQuickTools(info) {
  return quickTools.filter(
    ([, , , kind]) =>
      kind === "any" ||
      (kind === "video" && info.hasVideo) ||
      (kind === "audio" && info.hasAudio) ||
      (kind === "both" && info.hasVideo && info.hasAudio),
  );
}
export function quickDefaults(info, ext = "mp4", action = "trim") {
  const formats = info.hasVideo ? videoFormats : audioFormats;
  return {
    action,
    format:
      action === "gif"
        ? "gif"
        : action === "frame"
          ? "png"
          : action === "audio"
            ? "mp3"
            : formats.includes(ext)
              ? ext
              : formats[0],
    start: 0,
    end: action === "gif" ? Math.min(5, info.duration) : info.duration,
    cutMode: "keep",
    x: 0,
    y: 0,
    width: 1,
    height: 1,
    angle: 0,
    flip: "none",
    gain: 100,
    normalize: false,
    channelMode: info.audioChannels === 1 ? "stereo" : "mono",
    quality: "balanced",
    outputWidth: action === "gif" ? 480 : 0,
    fps: action === "gif" ? 12 : 0,
    bitrate: 0,
    target: "copy",
    outputName: "",
    revision: "",
    speed: 1,
    fadeIn: 0,
    fadeOut: 0,
    fadeTarget: "both",
    audioOffset: 0,
    brightness: 0,
    contrast: 0,
    saturation: 0,
    overlayKind: "text",
    text: "",
    fontSize: 0.06,
    color: "#ffffff",
    opacity: 1,
    overlayX: 0.05,
    overlayY: 0.05,
    overlayWidth: 0.28,
    assetId: "",
    assetRevision: "",
    subtitleOffset: 0,
    subtitleSize: 0.045,
    subtitlePosition: "bottom",
    subtitleEncoding: "utf8",
    fitRatio: "9:16",
    fitBackground: "blur",
    background: "#000000",
  };
}
const number = (v, min, max, label) => {
  const n = Number(v);
  if (!Number.isFinite(n) || n < min || n > max)
    throw Error(label + ": sınır dışında.");
  return n;
};
export function validateQuickOptions(value = {}) {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw Error("Geçersiz işlem.");
  const actions = [...quickTools.map((t) => t[0]), "proxy"];
  if (!actions.includes(value.action)) throw Error("Geçersiz medya işlemi.");
  const base = quickDefaults(
    { hasVideo: true, duration: 1 },
    "mp4",
    value.action,
  );
  const o = { ...base, ...value };
  for (const [key, values] of Object.entries({
    format: [...videoFormats, ...audioFormats, "gif", "png"],
    cutMode: ["keep", "remove"],
    flip: ["none", "horizontal", "vertical"],
    quality: ["small", "balanced", "high"],
    target: ["copy", "replace"],
    fadeTarget: ["both", "audio", "video"],
    channelMode: ["mono", "stereo", "left", "right", "left-stereo", "right-stereo"],
    overlayKind: ["text", "logo"],
    subtitlePosition: ["bottom", "top"],
    subtitleEncoding: ["utf8", "windows1254"],
    fitRatio: ["9:16", "1:1", "16:9"],
    fitBackground: ["blur", "color"],
  }))
    if (!values.includes(o[key])) throw Error("Geçersiz seçenek: " + key);
  for (const [key, min, max] of [
    ["start", 0, 864000],
    ["end", 0, 864000],
    ["x", 0, 1],
    ["y", 0, 1],
    ["width", 0.0001, 1],
    ["height", 0.0001, 1],
    ["gain", 0, 200],
    ["outputWidth", 0, 7680],
    ["fps", 0, 120],
    ["bitrate", 0, 100000],
    ["speed", 0.25, 4],
    ["fadeIn", 0, 60],
    ["fadeOut", 0, 60],
    ["audioOffset", -5, 5],
    ["brightness", -100, 100],
    ["contrast", -100, 100],
    ["saturation", -100, 100],
    ["fontSize", 0.01, 0.3],
    ["opacity", 0, 1],
    ["overlayX", 0, 1],
    ["overlayY", 0, 1],
    ["overlayWidth", 0.02, 1],
    ["subtitleOffset", -86400, 86400],
    ["subtitleSize", 0.015, 0.1],
  ])
    o[key] = number(o[key], min, max, key);
  o.angle = number(o.angle, 0, 270, "Döndürme");
  for (const key of ["outputWidth", "fps", "bitrate"])
    if (!Number.isInteger(o[key])) throw Error("Tamsayı gerekli: " + key);
  if (
    o.action === "gif" &&
    (o.fps < 1 || o.fps > 60 || o.outputWidth < 16 || o.outputWidth > 1920)
  )
    throw Error("GIF genişliği/FPS sınır dışında.");
  if (![0, 90, 180, 270].includes(o.angle)) throw Error("Geçersiz döndürme.");
  if (o.x + o.width > 1.000001 || o.y + o.height > 1.000001)
    throw Error("Kadraj görüntü dışında.");
  if (typeof o.normalize !== "boolean") throw Error("Geçersiz ses ayarı.");
  for (const key of ["revision", "outputName"]) {
    if (typeof o[key] !== "string" || o[key].length > 180)
      throw Error("Geçersiz " + key);
  }
  for (const key of ["assetId", "assetRevision"])
    if (typeof o[key] !== "string" || o[key].length > 180)
      throw Error("Geçersiz yardımcı dosya.");
  if (
    typeof o.text !== "string" ||
    o.text.length > 2000 ||
    /[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(o.text)
  )
    throw Error("Geçersiz yazı.");
  for (const key of ["color", "background"])
    if (!/^#[0-9a-f]{6}$/i.test(o[key])) throw Error("Geçersiz renk.");
  // Only declared fields cross the engine boundary.
  return Object.fromEntries(Object.keys(base).map((key) => [key, o[key]]));
}
export function quickGeometry(info, o) {
  let w = info.displayWidth || info.width,
    h = info.displayHeight || info.height;
  if (o.action === "crop") {
    const x = Math.floor((w * o.x) / 2) * 2,
      y = Math.floor((h * o.y) / 2) * 2;
    const width = Math.max(
      2,
      Math.min(Math.floor((w - x) / 2) * 2, Math.floor((w * o.width) / 2) * 2),
    );
    const height = Math.max(
      2,
      Math.min(Math.floor((h - y) / 2) * 2, Math.floor((h * o.height) / 2) * 2),
    );
    return { x, y, width, height };
  }
  if (o.action === "rotate" && o.angle % 180) [w, h] = [h, w];
  if (o.action === "fit") {
    const [a, b] = o.fitRatio.split(":").map(Number),
      longest = Math.max(w, h);
    w = a >= b ? longest : (longest * a) / b;
    h = a >= b ? (longest * b) / a : longest;
  }
  if (o.action === "proxy") {
    const scale = Math.min(1, 1280 / w, 720 / h);
    w *= scale;
    h *= scale;
  }
  if (["compress", "gif"].includes(o.action) && o.outputWidth) {
    h *= o.outputWidth / w;
    w = o.outputWidth;
  }
  return {
    width: Math.max(2, Math.round(w / 2) * 2),
    height: Math.max(2, Math.round(h / 2) * 2),
  };
}
export function quickDuration(info, o) {
  const duration = quickIntervals(info, o).reduce((n, [a, b]) => n + b - a, 0);
  return o.action === "speed" ? duration / o.speed : duration;
}
export function quickIntervals(info, o) {
  if (!["trim", "gif", "frame"].includes(o.action)) return [[0, info.duration]];
  if (o.action === "frame") {
    if (o.start >= info.duration) throw Error("Kare zamanı dosya dışında.");
    return [[o.start, info.duration]];
  }
  if (o.end <= o.start || o.end > info.duration + 0.001)
    throw Error("Geçerli bir zaman aralığı seç.");
  if (o.action === "gif" && o.end - o.start > 60)
    throw Error("GIF en fazla 60 saniye olabilir.");
  const result =
    o.action === "trim" && o.cutMode === "remove"
      ? [
          [0, o.start],
          [o.end, info.duration],
        ].filter(([a, b]) => b - a > 0.00001)
      : [[o.start, o.end]];
  if (!result.length) throw Error("Seçim dosyanın tamamını kaldırıyor.");
  return result;
}
