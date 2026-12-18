// MyFileDesktop — Multi-Track Audio & Linear Video Timeline Engine
// Pure mathematical model, clip manipulation, snapping, virtual time mapping,
// and FFmpeg filter_complex syntax generation.

export function createTimelineProject(name = "Yeni Proje", fps = 30) {
  return {
    id: "proj-" + Date.now() + "-" + Math.random().toString(36).slice(2, 6),
    name: String(name).slice(0, 120),
    fps,
    playhead: 0,
    zoom: 60, // pixels per second
    inPoint: null,
    outPoint: null,
    selectedClipId: null,
    tracks: {
      video: [
        {
          id: "V1",
          type: "video",
          name: "Video 1",
          muted: false,
          solo: false,
          volume: 1.0,
          clips: [],
        },
      ],
      audio: [
        {
          id: "A1",
          type: "audio",
          name: "Ses 1",
          muted: false,
          solo: false,
          volume: 1.0,
          clips: [],
        },
      ],
    },
  };
}

export function getTrack(project, trackId) {
  const vTrack = project.tracks.video.find((t) => t.id === trackId);
  if (vTrack) return vTrack;
  return project.tracks.audio.find((t) => t.id === trackId) || null;
}

export function getAllTracks(project) {
  return [...project.tracks.video, ...project.tracks.audio];
}

export function addAudioTrack(project, name = null) {
  const next =
    Math.max(
      0,
      ...project.tracks.audio.map((t) => Number(t.id.slice(1)) || 0),
    ) + 1;
  const trackId = `A${next}`;
  const trackName = name || `Ses ${next}`;
  const newTrack = {
    id: trackId,
    type: "audio",
    name: trackName,
    muted: false,
    solo: false,
    volume: 1.0,
    clips: [],
  };
  project.tracks.audio.push(newTrack);
  return newTrack;
}

export function removeAudioTrack(project, trackId) {
  if (project.tracks.audio.length <= 1) return false; // Keep at least A1
  const idx = project.tracks.audio.findIndex((t) => t.id === trackId);
  if (idx !== -1) {
    project.tracks.audio.splice(idx, 1);
    return true;
  }
  return false;
}

export function getClip(project, clipId) {
  for (const t of getAllTracks(project)) {
    const clip = t.clips.find((c) => c.id === clipId);
    if (clip) return { clip, track: t };
  }
  return null;
}

export function getClipTimelineDuration(clip) {
  const speed = clip.speed && clip.speed > 0 ? clip.speed : 1.0;
  return clip.srcDuration / speed;
}

export function getTrackEnd(track) {
  if (!track.clips.length) return 0;
  let maxEnd = 0;
  for (const c of track.clips) {
    const end = c.timelineStart + getClipTimelineDuration(c);
    if (end > maxEnd) maxEnd = end;
  }
  return maxEnd;
}

export function getContentDuration(project) {
  let maxEnd = 0;
  for (const t of getAllTracks(project)) {
    const end = getTrackEnd(t);
    if (end > maxEnd) maxEnd = end;
  }
  return maxEnd;
}

export function getProjectDuration(project) {
  return getContentDuration(project);
}

export function getTimelineCanvasDuration(project) {
  const content = getContentDuration(project);
  return Math.max(content + 20.0, 60.0);
}

export function addClip(project, trackId, fileEntry, options = {}) {
  const track = getTrack(project, trackId);
  if (!track) throw new Error(`Kanal bulunamadı: ${trackId}`);

  const isAudioFile =
    fileEntry.hasVideo === false ||
    fileEntry.viewer === "audio" ||
    fileEntry.type?.startsWith("audio/") ||
    ["mp3", "wav", "flac", "m4a", "ogg", "aac", "opus"].includes(
      (fileEntry.name || "").split(".").pop().toLowerCase(),
    );
  if (track.type === "video" && isAudioFile) {
    throw new Error(
      "Ses dosyası Video kanalına eklenemez. Lütfen bir Ses kanalına (A1, A2...) ekleyin.",
    );
  }

  const fileDuration =
    Number(options.fileDuration) || Number(fileEntry.duration);
  if (!Number.isFinite(fileDuration) || fileDuration <= 0)
    throw Error("Dosya süresi okunamadı. Dosyayı yeniden ekleyin.");
  const srcStart = Math.max(0, Number(options.srcStart) || 0);
  const srcDuration =
    options.srcDuration !== undefined
      ? Math.min(fileDuration - srcStart, Number(options.srcDuration))
      : fileDuration - srcStart;
  if (!Number.isFinite(srcDuration) || srcDuration <= 0)
    throw Error("Klip süresi geçersiz.");

  let timelineStart = options.timelineStart;
  if (timelineStart === null || timelineStart === undefined) {
    timelineStart = getTrackEnd(track);
  } else {
    timelineStart = Math.max(0, Number(timelineStart));
  }

  const clip = {
    id: "clip-" + Date.now() + "-" + Math.random().toString(36).slice(2, 6),
    trackId: track.id,
    name: options.name || fileEntry.name || "Klip",
    fileId: fileEntry.id,
    filePath: fileEntry.path || fileEntry.name,
    fileUrl: fileEntry.url || fileEntry.previewURL || "",
    mediaType: isAudioFile ? "audio" : "video",
    fileDuration,
    srcStart,
    srcDuration,
    timelineStart,
    speed: Number(options.speed) || 1.0,
    volume: options.volume !== undefined ? Number(options.volume) : 1.0,
    channelMode: options.channelMode || "original",
    fadeIn: Number(options.fadeIn) || 0,
    fadeOut: Number(options.fadeOut) || 0,
    audioMuted: !!options.audioMuted,
    sourceRevision: fileEntry.revision,
  };

  track.clips.push(clip);
  track.clips.sort((a, b) => a.timelineStart - b.timelineStart);
  return clip;
}

export function splitClip(project, clipId, splitTime) {
  const item = getClip(project, clipId);
  if (!item) return null;
  const { clip, track } = item;

  const clipDuration = getClipTimelineDuration(clip);
  const clipEnd = clip.timelineStart + clipDuration;

  const minMargin = 0.05; // 50ms min segment
  if (
    splitTime <= clip.timelineStart + minMargin ||
    splitTime >= clipEnd - minMargin
  ) {
    return null; // split point outside or too close to edges
  }

  const timelineDelta = splitTime - clip.timelineStart;
  const srcDelta = timelineDelta * clip.speed;

  // Clip 1 is left side
  const originalSrcDuration = clip.srcDuration;
  clip.srcDuration = srcDelta;

  // Clip 2 is right side
  const clip2 = {
    id: "clip-" + Date.now() + "-" + Math.random().toString(36).slice(2, 6),
    trackId: track.id,
    name: clip.name,
    fileId: clip.fileId,
    filePath: clip.filePath,
    fileUrl: clip.fileUrl,
    mediaType: clip.mediaType,
    fileDuration: clip.fileDuration,
    srcStart: clip.srcStart + srcDelta,
    srcDuration: originalSrcDuration - srcDelta,
    timelineStart: splitTime,
    speed: clip.speed,
    volume: clip.volume,
    channelMode: clip.channelMode || "original",
    fadeIn: 0,
    fadeOut: clip.fadeOut,
  };

  clip.fadeOut = 0;

  track.clips.push(clip2);
  track.clips.sort((a, b) => a.timelineStart - b.timelineStart);
  return { leftClip: clip, rightClip: clip2 };
}

export function trimClipStart(project, clipId, newSrcStart) {
  const item = getClip(project, clipId);
  if (!item) return false;
  const { clip } = item;

  const minSrcDuration = 0.1; // at least 100ms
  const maxSrcStart = clip.srcStart + clip.srcDuration - minSrcDuration;
  const clampedStart = Math.max(0, Math.min(maxSrcStart, newSrcStart));

  const deltaSrc = clampedStart - clip.srcStart;
  const deltaTimeline = deltaSrc / clip.speed;

  clip.srcStart = clampedStart;
  clip.srcDuration -= deltaSrc;
  clip.timelineStart = Math.max(0, clip.timelineStart + deltaTimeline);
  return true;
}

export function trimClipEnd(project, clipId, newSrcDuration) {
  const item = getClip(project, clipId);
  if (!item) return false;
  const { clip } = item;

  const minSrcDuration = 0.1;
  const maxSrcDuration = clip.fileDuration - clip.srcStart;
  const clampedDuration = Math.max(
    minSrcDuration,
    Math.min(maxSrcDuration, newSrcDuration),
  );

  clip.srcDuration = clampedDuration;
  return true;
}

export function moveClip(
  project,
  clipId,
  newTimelineStart,
  targetTrackId = null,
) {
  const item = getClip(project, clipId);
  if (!item) return false;
  const { clip, track: currentTrack } = item;

  let targetTrack = currentTrack;
  if (targetTrackId && targetTrackId !== currentTrack.id) {
    const t = getTrack(project, targetTrackId);
    if (t && t.type === currentTrack.type) {
      targetTrack = t;
    }
  }

  // Remove from old track if changed
  if (targetTrack.id !== currentTrack.id) {
    const idx = currentTrack.clips.indexOf(clip);
    if (idx !== -1) currentTrack.clips.splice(idx, 1);
    clip.trackId = targetTrack.id;
    targetTrack.clips.push(clip);
  }

  clip.timelineStart = Math.max(0, newTimelineStart);
  targetTrack.clips.sort((a, b) => a.timelineStart - b.timelineStart);
  return true;
}

export function deleteClip(project, clipId, ripple = false) {
  const item = getClip(project, clipId);
  if (!item) return false;
  const { clip, track } = item;

  const idx = track.clips.indexOf(clip);
  if (idx === -1) return false;

  const clipDuration = getClipTimelineDuration(clip);
  track.clips.splice(idx, 1);

  if (ripple) {
    for (let i = idx; i < track.clips.length; i++) {
      track.clips[i].timelineStart = Math.max(
        0,
        track.clips[i].timelineStart - clipDuration,
      );
    }
  }

  if (project.selectedClipId === clipId) {
    project.selectedClipId = null;
  }
  return true;
}

export function detachAudioFromVideo(project, clipId, preferredTrackId = null) {
  const item = getClip(project, clipId);
  if (!item) return null;
  const { clip } = item;
  if (clip.mediaType !== "video") return null;

  // Find or create audio track
  const end = clip.timelineStart + getClipTimelineDuration(clip);
  let aTrack =
    project.tracks.audio.find((t) => t.id === preferredTrackId) ||
    project.tracks.audio.find(
      (t) =>
        !t.clips.some(
          (c) =>
            c.timelineStart < end &&
            c.timelineStart + getClipTimelineDuration(c) > clip.timelineStart,
        ),
    );
  if (!aTrack) {
    aTrack = addAudioTrack(project, "Ses 1");
  }

  const audioClip = {
    id: "clip-" + Date.now() + "-" + Math.random().toString(36).slice(2, 6),
    trackId: aTrack.id,
    name: `${clip.name} (Ses)`,
    fileId: clip.fileId,
    filePath: clip.filePath,
    fileUrl: clip.fileUrl,
    mediaType: "audio",
    sourceRevision: clip.sourceRevision,
    hasAudio: true,
    fileDuration: clip.fileDuration,
    srcStart: clip.srcStart,
    srcDuration: clip.srcDuration,
    timelineStart: clip.timelineStart,
    speed: clip.speed,
    volume: clip.volume,
    channelMode: clip.channelMode || "original",
    fadeIn: clip.fadeIn,
    fadeOut: clip.fadeOut,
  };

  aTrack.clips.push(audioClip);
  aTrack.clips.sort((a, b) => a.timelineStart - b.timelineStart);
  clip.audioMuted = true;
  clip.audioSeparated = true;
  return audioClip;
}
export function addStudioClip(project, trackId, file, options = {}) {
  const clip = addClip(project, trackId, file, options);
  clip.hasAudio = file.hasAudio;
  if (clip.mediaType === "video" && file.hasAudio === true)
    detachAudioFromVideo(project, clip.id);
  project.schemaVersion = 2;
  return clip;
}
export function separateProjectAudio(project, infos = new Map()) {
  let migrationTrack = null;
  const legacy = (project.schemaVersion || 1) < 2,
    videoTrack = project.tracks.video[0];
  for (const clip of project.tracks.video[0].clips) {
    const info = infos.get(clip.fileId);
    clip.hasAudio = info?.hasAudio ?? clip.hasAudio;
    if (clip.hasAudio === true && !clip.audioMuted) {
      if (legacy && !migrationTrack) {
        migrationTrack =
          project.tracks.audio.find(
            (t) => !t.clips.length && !t.muted && !t.solo && t.volume === 1,
          ) || addAudioTrack(project, "Videodan ses");
        Object.assign(migrationTrack, {
          muted: videoTrack.muted,
          solo: videoTrack.solo,
          volume: videoTrack.volume,
        });
      }
      detachAudioFromVideo(project, clip.id, migrationTrack?.id);
    }
    if (clip.hasAudio === false) clip.audioMuted = true;
  }
  project.schemaVersion = 2;
  return project;
}

export function setClipVolume(
  project,
  clipId,
  volume,
  fadeIn = 0,
  fadeOut = 0,
) {
  const item = getClip(project, clipId);
  if (!item) return false;
  const { clip } = item;
  clip.volume = Math.max(0, Math.min(2.0, Number(volume)));
  clip.fadeIn = Math.max(0, Number(fadeIn));
  clip.fadeOut = Math.max(0, Number(fadeOut));
  return true;
}

export function setClipSpeed(project, clipId, speed) {
  const item = getClip(project, clipId);
  if (!item) return false;
  const { clip } = item;
  clip.speed = Math.max(0.25, Math.min(4.0, Number(speed)));
  return true;
}

// Virtual time & pixel calculations
export function timeToPixel(time, zoom) {
  return Math.round(time * zoom);
}

export function pixelToTime(pixels, zoom) {
  return pixels / zoom;
}

export function findSnapDetails(
  project,
  targetTime,
  thresholdSeconds = 0.18,
  excludeClipId = null,
  clipDuration = 0,
) {
  const points = [0, project.playhead];
  if (project.inPoint !== null) points.push(project.inPoint);
  if (project.outPoint !== null) points.push(project.outPoint);

  for (const t of getAllTracks(project)) {
    for (const c of t.clips) {
      if (c.id === excludeClipId) continue;
      points.push(c.timelineStart);
      points.push(c.timelineStart + getClipTimelineDuration(c));
    }
  }

  let bestPoint = targetTime;
  let guidePoint = targetTime;
  let minDiff = thresholdSeconds;

  // 1. Snap start of clip to alignment points
  for (const pt of points) {
    const diff = Math.abs(pt - targetTime);
    if (diff < minDiff) {
      minDiff = diff;
      bestPoint = pt;
      guidePoint = pt;
    }
  }

  // 2. Snap end of clip to alignment points across tracks
  if (clipDuration > 0) {
    const currentEnd = targetTime + clipDuration;
    for (const pt of points) {
      const diff = Math.abs(pt - currentEnd);
      if (diff < minDiff) {
        minDiff = diff;
        bestPoint = Math.max(0, pt - clipDuration);
        guidePoint = pt;
      }
    }
  }

  return { snappedTime: bestPoint, guidePoint };
}

export function findSnapTime(
  project,
  targetTime,
  thresholdSeconds = 0.15,
  excludeClipId = null,
  clipDuration = 0,
) {
  return findSnapDetails(
    project,
    targetTime,
    thresholdSeconds,
    excludeClipId,
    clipDuration,
  ).snappedTime;
}

// ============================================================================
// FFmpeg filter_complex Syntax Generator
// ============================================================================
export { generateFFmpegArgs } from "./media-export.js";

export function isTrackAudible(project, track) {
  const anySolo = getAllTracks(project).some((t) => t.solo);
  return !track.muted && (!anySolo || track.solo);
}

export function validateTimelineProject(project, { allowEmpty = false } = {}) {
  if (
    !project ||
    project.schemaVersion > 2 ||
    !Array.isArray(project.tracks?.video) ||
    project.tracks.video.length !== 1 ||
    !Array.isArray(project.tracks.audio) ||
    project.tracks.audio.length < 1 ||
    project.tracks.audio.length > 16
  )
    throw Error("Geçersiz stüdyo projesi.");
  const ids = new Set(),
    clipIds = new Set();
  let count = 0;
  const num = (v, min, max, label) => {
    if (!Number.isFinite(v) || v < min || v > max)
      throw Error(label + " sınır dışında.");
  };
  num(project.fps, 1, 120, "Proje FPS");
  num(project.zoom, 20, 250, "Yakınlaştırma");
  num(project.playhead, 0, 86400, "Oynatma konumu");
  if (
    typeof project.id !== "string" ||
    !project.id.length ||
    project.id.length > 128 ||
    typeof project.name !== "string" ||
    project.name.length > 120 ||
    project.tracks.video[0].type !== "video" ||
    project.tracks.audio.some((t) => t.type !== "audio")
  )
    throw Error("Proje veya kanal türü geçersiz.");
  for (const t of getAllTracks(project)) {
    if (
      !t ||
      typeof t.id !== "string" ||
      ids.has(t.id) ||
      !["video", "audio"].includes(t.type) ||
      !Array.isArray(t.clips)
    )
      throw Error("Geçersiz kanal.");
    ids.add(t.id);
    num(t.volume, 0, 1, "Kanal sesi");
    for (const c of t.clips) {
      if (++count > 200) throw Error("Bir proje en fazla 200 klip içerebilir.");
      if (
        !c ||
        typeof c.id !== "string" ||
        clipIds.has(c.id) ||
        typeof c.fileId !== "string" ||
        c.trackId !== t.id
      )
        throw Error("Geçersiz klip.");
      clipIds.add(c.id);
      num(c.fileDuration, 0.001, 86400, "Kaynak süresi");
      num(c.srcStart, 0, c.fileDuration, "Başlangıç");
      num(
        c.srcDuration,
        0.001,
        c.fileDuration - c.srcStart + 0.001,
        "Klip süresi",
      );
      num(c.timelineStart, 0, 86400, "Zaman");
      num(c.speed, 0.25, 4, "Hız");
      num(c.volume, 0, 2, "Ses");
      if (
        c.channelMode !== undefined &&
        !["original", "mono", "left", "right"].includes(c.channelMode)
      )
        throw Error("Geçersiz ses kanal modu.");
      num(c.fadeIn, 0, 86400, "Geçiş");
      num(c.fadeOut, 0, 86400, "Geçiş");
      if (
        !["audio", "video"].includes(c.mediaType) ||
        (t.type === "video" && c.mediaType !== "video")
      )
        throw Error("Klip/kanal türü uyuşmuyor.");
    }
    if (t.type === "video") {
      const sorted = [...t.clips].sort(
        (a, b) => a.timelineStart - b.timelineStart,
      );
      for (let i = 1; i < sorted.length; i++)
        if (
          sorted[i].timelineStart <
          sorted[i - 1].timelineStart +
            getClipTimelineDuration(sorted[i - 1]) -
            0.001
        )
          throw Error(
            "Video klipleri üst üste binemez. Klipleri yan yana taşıyın.",
          );
    }
  }
  const duration = getContentDuration(project);
  num(duration, allowEmpty ? 0 : 0.001, 86400, "Proje süresi");
  return project;
}

export function pasteTimelineClip(
  project,
  source,
  time = project.playhead,
  trackId = source.trackId,
) {
  const track = getTrack(project, trackId);
  if (!track || (track.type === "video" && source.mediaType !== "video"))
    throw Error("Uyumlu bir kanal seçin.");
  const at = Math.max(0, time),
    duration = getClipTimelineDuration(source);
  if (track.type === "video") {
    const covering = track.clips.find(
      (c) =>
        c.timelineStart < at - 0.001 &&
        c.timelineStart + getClipTimelineDuration(c) > at + 0.001,
    );
    if (covering) splitClip(project, covering.id, at);
    for (const c of track.clips)
      if (c.timelineStart >= at - 0.001) c.timelineStart += duration;
  }
  const clip = {
    ...source,
    id: "clip-" + Date.now() + "-" + Math.random().toString(36).slice(2),
    trackId: track.id,
    timelineStart: at,
  };
  track.clips.push(clip);
  track.clips.sort((a, b) => a.timelineStart - b.timelineStart);
  project.selectedClipId = clip.id;
  return clip;
}

export function serializeTimelineProject(project) {
  const data = structuredClone(project);
  data.schemaVersion = project.schemaVersion || 1;
  for (const t of getAllTracks(data))
    for (const c of t.clips) {
      delete c.fileUrl;
      delete c.filePath;
      delete c.hasAudio;
    }
  return data;
}

export function createTimelineHistory(limit = 60) {
  const past = [],
    future = [];
  const snapshot = (p) => JSON.stringify(p);
  return {
    checkpoint(p) {
      const s = snapshot(p);
      if (past.at(-1) !== s) past.push(s);
      if (past.length > limit) past.shift();
      future.length = 0;
    },
    undo(p) {
      if (!past.length) return false;
      future.push(snapshot(p));
      Object.assign(p, JSON.parse(past.pop()));
      return true;
    },
    redo(p) {
      if (!future.length) return false;
      past.push(snapshot(p));
      Object.assign(p, JSON.parse(future.pop()));
      return true;
    },
    get canUndo() {
      return !!past.length;
    },
    get canRedo() {
      return !!future.length;
    },
    clear() {
      past.length = 0;
      future.length = 0;
    },
  };
}
