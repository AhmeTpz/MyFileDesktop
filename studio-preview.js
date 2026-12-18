import {
  getAllTracks,
  getClipTimelineDuration,
  isTrackAudible,
} from "./shared/media-timeline.js";
import { compatiblePreview } from "./media-preview.js";
import { createChannelRouter } from "./shared/media-effects.js";

// Each audible clip gets its own element/gain. This keeps overlapping channels,
// playback speed and fades consistent with the exported mix without decoding
// whole long videos into renderer memory.
export function createStudioPreview(video, project, status) {
  const nodes = new Map(),
    peaks = new Map(),
    controller = new AbortController();
  let context,
    compressor,
    analyser,
    disposed = false,
    videoId = null;
  const audioContext = () => {
    if (!context) {
      context = new AudioContext();
      compressor = context.createDynamicsCompressor();
      compressor.threshold.value = -0.2;
      compressor.knee.value = 0;
      compressor.ratio.value = 20;
      analyser = context.createAnalyser();
      analyser.fftSize = 256;
      compressor.connect(analyser);
      analyser.connect(context.destination);
    }
    return context;
  };
  const proxies = new Map(),
    pendingProxies = new Set();
  const previewUrl = (c) => proxies.get(c.fileId)?.url || c.fileUrl;
  function offerProxy(clip) {
    if (
      !globalThis.window?.convertorDesktop ||
      !clip ||
      pendingProxies.has(clip.fileId)
    )
      return;
    let button = video.parentElement.querySelector(".studio-proxy");
    if (!button) {
      button = document.createElement("button");
      button.className = "xp-button studio-proxy";
      video.parentElement.append(button);
    }
    button.textContent = "Uyumlu önizleme hazırla";
    button.hidden = false;
    button.onclick = async () => {
      pendingProxies.add(clip.fileId);
      button.disabled = true;
      try {
        const proxy = await compatiblePreview(
          window.convertorDesktop,
          clip.fileId,
          status,
        );
        if (disposed) {
          proxy.release();
          return;
        }
        if (clip.sourceRevision && clip.sourceRevision !== proxy.revision) {
          proxy.release();
          throw Error("Kaynak değişmiş. Projeyi yeniden bağla.");
        }
        proxies.get(clip.fileId)?.release();
        proxies.set(clip.fileId, proxy);
        videoId = null;
        for (const [id, node] of nodes) {
          release(node);
          nodes.delete(id);
        }
        button.hidden = true;
        status("Uyumlu önizleme hazır · çıktı asıl kaynaklardan oluşturulur");
        sync(project.playhead, false);
      } catch (e) {
        status(e.message);
      } finally {
        pendingProxies.delete(clip.fileId);
        button.disabled = false;
      }
    };
  }
  function release(node) {
    node.media.pause();
    node.media.removeAttribute("src");
    node.media.load();
    node.source?.disconnect();
    node.router?.dispose();
    node.gain?.disconnect();
  }
  function sync(time, playing) {
    if (disposed) return;
    const clip = project.tracks.video[0].clips.find(
      (c) =>
        time >= c.timelineStart &&
        time < c.timelineStart + getClipTimelineDuration(c),
    );
    video.hidden = !clip;
    if (clip) {
      if (videoId !== clip.id) {
        video.pause();
        video.src = previewUrl(clip);
        videoId = clip.id;
        video.muted = true;
      }
      video.playbackRate = clip.speed;
      const target = clip.srcStart + (time - clip.timelineStart) * clip.speed;
      if (
        Number.isFinite(target) &&
        Math.abs(video.currentTime - target) > 0.12
      ) {
        try {
          video.currentTime = target;
        } catch {}
      }
      if (playing && video.paused) video.play().catch(() => {});
      else if (!playing) video.pause();
    } else {
      video.pause();
      videoId = null;
    }
    const active = new Set();
    for (const track of getAllTracks(project))
      for (const c of track.clips) {
        if (
          !playing ||
          !isTrackAudible(project, track) ||
          c.audioMuted ||
          c.hasAudio === false ||
          time < c.timelineStart ||
          time >= c.timelineStart + getClipTimelineDuration(c)
        )
          continue;
        active.add(c.id);
        let n = nodes.get(c.id);
        if (!n) {
          try {
            const ctx = audioContext(),
              media = new Audio(previewUrl(c)),
              source = ctx.createMediaElementSource(media),
              gain = ctx.createGain(),
              router = createChannelRouter(ctx, gain);
            source.connect(router.input);
            gain.connect(compressor);
            n = { media, source, gain, router };
            media.onerror = () => offerProxy(c);
            nodes.set(c.id, n);
          } catch (e) {
            status("Ses önizlemesi açılamadı: " + e.message);
            continue;
          }
        }
        const elapsed = time - c.timelineStart,
          len = getClipTimelineDuration(c);
        const fade = Math.min(
          1,
          c.fadeIn > 0 ? elapsed / c.fadeIn : 1,
          c.fadeOut > 0 ? (len - elapsed) / c.fadeOut : 1,
        );
        n.gain.gain.value = c.volume * track.volume * Math.max(0, fade);
        n.router?.setMode(c.channelMode || "original");
        n.media.playbackRate = c.speed;
        const target = c.srcStart + elapsed * c.speed;
        if (Math.abs(n.media.currentTime - target) > 0.15) {
          try {
            n.media.currentTime = target;
          } catch {}
        }
        if (n.media.paused) n.media.play().catch(() => {});
      }
    for (const [id, n] of nodes)
      if (!active.has(id)) {
        release(n);
        nodes.delete(id);
      }
  }
  video.onerror = () => {
    status(
      "Tarayıcı bu videoyu önizleyemiyor. Dosya yerel motorla dönüştürülebilir.",
    );
    offerProxy(project.tracks.video[0].clips.find((c) => c.id === videoId));
  };
  return {
    sync,
    level() {
      if (!analyser || !nodes.size) return 0;
      const data = new Float32Array(analyser.fftSize);
      analyser.getFloatTimeDomainData(data);
      return Math.min(
        1,
        Math.sqrt(data.reduce((n, v) => n + v * v, 0) / data.length) * 2,
      );
    },
    async resume() {
      const ctx = audioContext();
      if (ctx.state === "suspended") await ctx.resume();
    },
    async waveform(entry) {
      if (globalThis.window?.convertorDesktop?.mediaWaveform)
        return window.convertorDesktop
          .mediaWaveform(entry.id)
          .catch(() => null);
      if (disposed || entry.duration > 300 || entry.size > 20 * 1024 ** 2)
        return null;
      if (peaks.has(entry.id)) return peaks.get(entry.id);
      const pending = (async () => {
        try {
          const buffer = await (
            await fetch(entry.url, { signal: controller.signal })
          ).arrayBuffer();
          const audio = await audioContext().decodeAudioData(buffer);
          const channel = audio.getChannelData(0),
            values = [];
          for (let i = 0; i < 256; i++) {
            let peak = 0;
            for (
              let j = Math.floor((i * channel.length) / 256);
              j < Math.floor(((i + 1) * channel.length) / 256);
              j++
            )
              peak = Math.max(peak, Math.abs(channel[j]));
            values.push(peak);
          }
          return values;
        } catch {
          return null;
        }
      })();
      peaks.set(entry.id, pending);
      return pending;
    },
    dispose() {
      disposed = true;
      controller.abort();
      for (const proxy of proxies.values()) proxy.release();
      proxies.clear();
      video.parentElement.querySelector(".studio-proxy")?.remove();
      video.pause();
      video.removeAttribute("src");
      video.load();
      video.onerror = null;
      for (const n of nodes.values()) release(n);
      nodes.clear();
      peaks.clear();
      context?.close().catch(() => {});
    },
  };
}
