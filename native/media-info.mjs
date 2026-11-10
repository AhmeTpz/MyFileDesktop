import { run } from "./util.mjs";
export function mediaInfo(data) {
  const videos = data.streams.filter(
    (s) => s.codec_type === "video" && !s.disposition?.attached_pic,
  );
  const audios = data.streams.filter((s) => s.codec_type === "audio");
  const pick = (list) => list.find((s) => s.disposition?.default) || list[0];
  const video = pick(videos),
    audio = pick(audios);
  const duration = Number(
    data.format?.duration || video?.duration || audio?.duration,
  );
  if (!Number.isFinite(duration) || duration <= 0 || (!video && !audio))
    throw Error("Medya süresi/akışları okunamadı.");
  const ratio = (text, fallback) => {
    const [a, b] = String(text || "")
      .split(/[:/]/)
      .map(Number);
    return a > 0 && b > 0 ? a / b : fallback;
  };
  const rotation =
    (((Math.round(
      Number(
        video?.side_data_list?.find((s) => s.rotation !== undefined)
          ?.rotation ??
          video?.tags?.rotate ??
          0,
      ) / 90,
    ) *
      90) %
      360) +
      360) %
    360;
  let displayWidth = video
      ? Math.round(video.width * ratio(video.sample_aspect_ratio, 1))
      : 0,
    displayHeight = video?.height || 0;
  if (rotation % 180)
    [displayWidth, displayHeight] = [displayHeight, displayWidth];
  return {
    duration,
    container: data.format?.format_name || "",
    hasVideo: !!video,
    hasAudio: !!audio,
    width: video?.width,
    height: video?.height,
    displayWidth,
    displayHeight,
    rotation,
    fps: ratio(video?.avg_frame_rate, 30),
    videoIndex: video?.index,
    audioIndex: audio?.index,
    audioStreams: audios.length,
    subtitleStreams: data.streams.filter((s) => s.codec_type === "subtitle")
      .length,
    subtitles: data.streams
      .filter((s) => s.codec_type === "subtitle")
      .map((s) => ({
        index: s.index,
        codec: s.codec_name,
        text: ["subrip", "ass", "ssa", "webvtt", "mov_text", "text"].includes(
          s.codec_name,
        ),
      })),
    hasCover: data.streams.some((s) => s.disposition?.attached_pic),
    videoCodec: video?.codec_name,
    audioCodec: audio?.codec_name,
    audioChannels: audio?.channels || 0,
    audioSampleRate: Number(audio?.sample_rate) || 0,
    audioBitrate: Number(audio?.bit_rate) || 0,
    audioBits:
      Number(audio?.bits_per_raw_sample || audio?.bits_per_sample) || 16,
    audioSampleFormat: audio?.sample_fmt || "",
    videoBitrate: Number(video?.bit_rate) || 0,
    sampleAspectRatio: video?.sample_aspect_ratio || "1:1",
  };
}
export async function probeMedia(file, executable, signal) {
  if (!executable) throw Error("Video/ses bileşeni gerekli.");
  const data = await run(
    executable,
    [
      "-v",
      "error",
      "-protocol_whitelist",
      "file,pipe,crypto",
      "-show_streams",
      "-show_format",
      "-of",
      "json",
      file,
    ],
    { signal, timeout: 30000 },
  );
  return mediaInfo(JSON.parse(data.stdout));
}
