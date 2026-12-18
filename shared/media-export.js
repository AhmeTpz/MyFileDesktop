import { mediaProfile } from "./media-profiles.js";
import {
  getAllTracks,
  getContentDuration,
  getClipTimelineDuration,
  validateTimelineProject,
  isTrackAudible,
} from "./media-timeline.js";

// Builds a complete graph before serializing it. File paths are supplied by the
// native engine after resolving the approved workspace IDs, never by the UI.
export function generateFFmpegArgs(project, o = {}) {
  validateTimelineProject(project);
  const format = o.format || "mp4";
  if (
    o.audioChannels !== undefined &&
    !["stereo", "mono"].includes(o.audioChannels)
  )
    throw Error("Geçersiz ses kanalı.");
  const outputChannels = o.audioChannels === "mono" ? 1 : 2;
  const audioOnly = ["mp3", "wav", "flac", "m4a", "ogg"].includes(format);
  const gif = format === "gif";
  const width = o.width || 1280,
    height = o.height || 720,
    fps = o.fps || 30;
  const duration = getContentDuration(project);
  const start = Number(o.rangeStart) || 0;
  const end =
    Number(o.rangeEnd) > 0 ? Math.min(duration, Number(o.rangeEnd)) : duration;
  if (end <= start) throw Error("Dışa aktarılacak aralık boş.");
  if (gif && end - start > 120)
    throw Error("GIF en fazla 120 saniye olabilir. Giriş/çıkış aralığı seçin.");
  const inputFiles = [],
    fileMap = new Map();
  for (const t of getAllTracks(project))
    for (const c of t.clips) {
      if (!c.filePath) throw Error("Klip kaynağı bulunamadı: " + c.name);
      if (!fileMap.has(c.filePath)) {
        fileMap.set(c.filePath, inputFiles.length);
        inputFiles.push(c.filePath);
      }
    }
  const args = ["-y", "-hide_banner"];
  for (const f of inputFiles) args.push("-i", f);
  const chains = [],
    videos = [],
    audios = [];
  const canvas = `s=${width}x${height}:r=${fps}`;
  if (!audioOnly) {
    let cursor = 0;
    const gap = (length) => {
      if (length < 0.0001) return;
      const tag = "gap" + videos.length;
      chains.push(
        `color=c=black:${canvas}:d=${length.toFixed(6)},format=yuv420p,setsar=1,settb=AVTB[${tag}]`,
      );
      videos.push(`[${tag}]`);
    };
    for (const [i, c] of [...project.tracks.video[0].clips]
      .sort((a, b) => a.timelineStart - b.timelineStart)
      .entries()) {
      gap(c.timelineStart - cursor);
      const tag = "v_clip_" + i;
      chains.push(
        `[${fileMap.get(c.filePath)}:${c.videoIndex ?? "v"}]trim=start=${c.srcStart.toFixed(3)}:end=${(c.srcStart + c.srcDuration).toFixed(3)},setpts=(PTS-STARTPTS)/${c.speed},scale=iw*sar:ih,setsar=1,scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=${fps},format=yuv420p,settb=AVTB[${tag}]`,
      );
      videos.push(`[${tag}]`);
      cursor = c.timelineStart + getClipTimelineDuration(c);
    }
    gap(duration - cursor);
    if (!videos.length) gap(duration);
    chains.push(`${videos.join("")}concat=n=${videos.length}:v=1:a=0[vconcat]`);
    if (gif)
      chains.push(
        "[vconcat]fps=15,scale=480:-2:flags=lanczos,split[s0][s1];[s0]palettegen[p];[s1][p]paletteuse[vout]",
      );
  }
  if (!gif)
    for (const track of getAllTracks(project)) {
      if (!isTrackAudible(project, track)) continue;
      for (const c of track.clips) {
        if (c.audioMuted || c.hasAudio === false) continue;
        const tag = "a_clip_" + audios.length;
        let chain = `[${fileMap.get(c.filePath)}:${c.audioIndex ?? "a"}]atrim=start=${c.srcStart.toFixed(3)}:end=${(c.srcStart + c.srcDuration).toFixed(3)},asetpts=PTS-STARTPTS,aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo`;
        if (c.channelMode === "mono")
          chain += ",pan=stereo|c0=0.5*c0+0.5*c1|c1=0.5*c0+0.5*c1";
        else if (c.channelMode === "left") chain += ",pan=stereo|c0=c0|c1=c0";
        else if (c.channelMode === "right") chain += ",pan=stereo|c0=c1|c1=c1";
        let speed = c.speed;
        while (speed > 2) {
          chain += ",atempo=2";
          speed /= 2;
        }
        while (speed < 0.5) {
          chain += ",atempo=0.5";
          speed *= 2;
        }
        if (Math.abs(speed - 1) > 0.0001) chain += `,atempo=${speed}`;
        chain += `,volume=${(c.volume * track.volume).toFixed(2)}`;
        const len = getClipTimelineDuration(c);
        if (c.fadeIn > 0)
          chain += `,afade=t=in:st=0:d=${Math.min(len, c.fadeIn).toFixed(2)}`;
        if (c.fadeOut > 0)
          chain += `,afade=t=out:st=${Math.max(0, len - c.fadeOut).toFixed(3)}:d=${Math.min(len, c.fadeOut).toFixed(2)}`;
        chain += `,adelay=${Math.round(c.timelineStart * 1000)}:all=1[${tag}]`;
        chains.push(chain);
        audios.push(`[${tag}]`);
      }
    }
  if (audioOnly && !audios.length)
    throw Error("Seçili kanallarda dışa aktarılacak ses yok.");
  if (audios.length)
    chains.push(
      `${audios.join("")}amix=inputs=${audios.length}:normalize=0:dropout_transition=0,alimiter=limit=0.98:level=0:latency=1,apad,atrim=duration=${duration.toFixed(6)}${outputChannels === 1 ? ",aformat=channel_layouts=mono" : ""}[aout]`,
    );
  args.push("-filter_complex", chains.join(";"));
  if (!audioOnly) args.push("-map", gif ? "[vout]" : "[vconcat]");
  if (audios.length) args.push("-map", "[aout]");
  args.push("-ss", String(start), "-t", String(end - start));
  if (!gif) {
    args.push(...mediaProfile(format, o.quality || "balanced").args);
    if (audios.length) args.push("-ac", String(outputChannels));
  }
  return { args, inputFiles };
}
