export const audioExtensions = [
  "mp3",
  "wav",
  "flac",
  "aac",
  "m4a",
  "ogg",
  "opus",
  "wma",
  "aif",
  "aiff",
  "amr",
  "oga",
];
export const videoExtensions = [
  "mp4",
  "mkv",
  "mov",
  "webm",
  "avi",
  "m4v",
  "ogv",
  "wmv",
  "mpg",
  "mpeg",
  "ts",
  "mts",
  "m2ts",
  "flv",
  "3gp",
  "3g2",
];
export const mediaExtensions = [...videoExtensions, ...audioExtensions];
export function mediaKind(file = {}) {
  if (file.kind === "folder" || file.kind === "studio-project") return null;
  if (file.hasVideo === true) return "video";
  if (file.hasVideo === false && file.hasAudio === true) return "audio";
  const ext = (file.ext || file.name?.split(".").pop() || "").toLowerCase();
  if (audioExtensions.includes(ext) || file.type?.startsWith("audio/"))
    return "audio";
  if (videoExtensions.includes(ext) || file.type?.startsWith("video/"))
    return "video";
  return null;
}
export const mediaMimes = {
  wmv: "video/x-ms-wmv",
  wma: "audio/x-ms-wma",
  mpg: "video/mpeg",
  mpeg: "video/mpeg",
  ts: "video/mp2t",
  mts: "video/mp2t",
  m2ts: "video/mp2t",
  flv: "video/x-flv",
  "3gp": "video/3gpp",
  "3g2": "video/3gpp2",
  aif: "audio/aiff",
  aiff: "audio/aiff",
  amr: "audio/amr",
  oga: "audio/ogg",
  opus: "audio/ogg",
};
