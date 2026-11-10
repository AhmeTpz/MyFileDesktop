// A single encoding policy for final output, processed samples and estimates.
export const lossyImages = ["jpg", "jpeg", "webp", "avif"];
export const losslessAudio = ["wav", "flac"];
export function mediaProfile(
  format,
  quality = "balanced",
  bitrate = 0,
  audio = {},
) {
  if (!["small", "balanced", "high"].includes(quality))
    throw Error("Geçersiz kalite.");
  if (!Number.isFinite(bitrate) || bitrate < 0 || bitrate > 100000)
    throw Error("Geçersiz bitrate.");
  const audioKbps = { small: 96, balanced: 192, high: 256 }[quality];
  const crf = { small: 28, balanced: 23, high: 18 }[quality];
  if (["mp4", "mkv", "webm"].includes(format)) {
    const video =
      format === "webm"
        ? [
            "-c:v",
            "libvpx-vp9",
            ...(bitrate
              ? ["-b:v", `${bitrate}k`]
              : ["-b:v", "0", "-crf", String(crf + 8)]),
          ]
        : [
            "-c:v",
            "libx264",
            "-preset",
            "fast",
            ...(bitrate ? ["-b:v", `${bitrate}k`] : ["-crf", String(crf)]),
            "-pix_fmt",
            "yuv420p",
          ];
    return {
      audioKbps,
      videoKbps: bitrate,
      args: [
        ...video,
        "-c:a",
        format === "webm" ? "libopus" : "aac",
        "-b:a",
        `${audioKbps}k`,
        ...(format === "mp4" ? ["-movflags", "+faststart"] : []),
      ],
    };
  }
  const depth = audio.audioBits > 24 ? 32 : audio.audioBits > 16 ? 24 : 16;
  const pcm = /pcm_f64/.test(audio.audioCodec || "")
    ? "pcm_f64le"
    : /pcm_f32/.test(audio.audioCodec || "")
      ? "pcm_f32le"
      : `pcm_s${depth}le`;
  const codec = {
    mp3: "libmp3lame",
    wav: pcm,
    flac: "flac",
    m4a: "aac",
    ogg: "libvorbis",
  }[format];
  if (!codec) throw Error("Geçersiz çıktı biçimi.");
  return {
    audioKbps,
    videoKbps: 0,
    audioBytesPerSample: /f64/.test(pcm) ? 8 : /f32/.test(pcm) ? 4 : depth / 8,
    args: [
      "-c:a",
      codec,
      ...(format === "flac" && depth > 16
        ? ["-sample_fmt", "s32", "-bits_per_raw_sample", String(depth)]
        : []),
      ...(!losslessAudio.includes(format) ? ["-b:a", `${audioKbps}k`] : []),
    ],
  };
}
export function imageEncodingArgs(format, quality = 90) {
  if (lossyImages.includes(format)) return ["-quality", String(quality)];
  if (format === "tiff") return ["-compress", "Zip"];
  if (format === "png") return ["-define", "png:compression-level=6"];
  return [];
}
export function formatBytes(n) {
  if (!Number.isFinite(n) || n < 0) return "—";
  return n < 1024 ** 2
    ? `${(n / 1024).toFixed(1)} KB`
    : `${(n / 1024 ** 2).toFixed(2)} MB`;
}
export function estimateLabel(e) {
  if (!e || !Number.isFinite(e.minBytes)) return "Boyut hesaplanamadı";
  return e.minBytes === e.maxBytes
    ? formatBytes(e.minBytes)
    : `${formatBytes(e.minBytes)} – ${formatBytes(e.maxBytes)}`;
}
