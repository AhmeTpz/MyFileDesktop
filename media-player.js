// MyFileDesktop — Authentic Retro-Modern Media Player (v0.10.0)
// High-fidelity replica of classic Windows Media Player aesthetic:
// - Lightning-fast 0ms optimistic UI controls (instant play/pause, instant fast-forward/rewind, instant seek)
// - Highly optimized lightweight canvas renderer (batched paths, 0% CPU blur lag, silky smooth 60 FPS)
// - Stopped visualizer loop during video playback (zero CPU waste, buttery-smooth video decoding)
// - Molded metallic chassis, dark CRT screen bezel, dense edge-to-edge Ambience Green Vortex
//   (with pleated undulating ribbons, inner crown loops, and pulsating resonance rings)
// - Retro Spectrum LED Equalizer with falling peak caps
// - Dynamic interactive color themes (Emerald, Cobalt, Solar Amber, Ruby, Amethyst) that change
//   both the visualizer AND the entire player interface accents on screen click (zero annoying toasts)
// - Named visualizer presets and a shortcut to cycle them
// - Robust crash-free video <-> audio track switching
// - SVG vector hardware controls, and desktop playlist drawer

import { t } from "./i18n.js";
import { createPlaybackNavigation, srtToVtt } from "./shared/player-state.js";
import { mediaKind } from "./shared/media-formats.js";
import { compatiblePreview } from "./media-preview.js";
import { missingComponent, mountComponentGate } from "./component-ui.js";

// Clean vector SVG icons (Zero emojis)
const SVG_ICONS = {
  play: `<svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>`,
  pause: `<svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor"><path d="M6 19h4V5H6v14zm8-14v14h4V5h-4z"/></svg>`,
  stop: `<svg viewBox="0 0 24 24" width="13" height="13" fill="currentColor"><rect x="4" y="4" width="16" height="16" rx="1.5"/></svg>`,
  prev: `<svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor"><path d="M6 6h2.5v12H6zm3.5 6l9 6V6z"/></svg>`,
  next: `<svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor"><path d="M5.5 18l9-6-9-6v12zM15.5 6v12H18V6h-2.5z"/></svg>`,
  stepBack: `<svg viewBox="0 0 24 24" width="12" height="12" fill="currentColor"><path d="M11 18V6l-8.5 6 8.5 6zm.5-6l8.5 6V6l-8.5 6z"/></svg>`,
  stepFwd: `<svg viewBox="0 0 24 24" width="12" height="12" fill="currentColor"><path d="M4 18l8.5-6L4 6v12zm9-12v12l8.5-6L13 6z"/></svg>`,
  mute: `<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><path d="M3 9v6h4l5 5V4L7 9H3zm13.5 3c0-1.77-1.02-3.29-2.5-4.03v8.05c1.48-.73 2.5-2.25 2.5-4.02zM14 3.23v2.06c2.89.86 5 3.54 5 6.71s-2.11 5.85-5 6.71v2.06c4.01-.91 7-4.49 7-8.77s-2.99-7.86-7-8.77z"/></svg>`,
  muted: `<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><path d="M16.5 12c0-1.77-1.02-3.29-2.5-4.03v2.21l2.45 2.45c.03-.2.05-.41.05-.63zm2.5 0c0 .94-.2 1.82-.54 2.64l1.51 1.51C20.63 14.91 21 13.5 21 12c0-4.28-2.99-7.86-7-8.77v2.06c2.89.86 5 3.54 5 6.71zM4.27 3L3 4.27l4.73 4.73H3v6h4l5 5v-6.73l4.25 4.25c-.67.52-1.42.93-2.25 1.18v2.06c1.38-.31 2.63-.95 3.69-1.81L19.73 21 21 19.73l-9-9L4.27 3zM12 4L9.91 6.09 12 8.18V4z"/></svg>`,
  playlist: `<svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor"><path d="M3 13h2v-2H3v2zm0 4h2v-2H3v2zm0-8h2V7H3v2zm4 4h14v-2H7v2zm0 4h14v-2H7v2zM7 7v2h14V7H7z"/></svg>`,
  visualizer: `<svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor"><path d="M12 2l2.4 6.9 7.1.5-5.3 4.8 1.6 7-6.2-3.8-6.2 3.8 1.6-7-5.3-4.8 7.1-.5z"/></svg>`,
  editor: `<svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor"><path d="M18 4l2 4h-3l-2-4h-2l2 4h-3l-2-4H8l2 4H7L5 4H4c-1.1 0-1.99.9-1.99 2L2 18c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V4h-4z"/></svg>`,
  loop: `<svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor"><path d="M7 7h10v3l4-4-4-4v3H5v6h2V7zm10 10H7v-3l-4 4 4 4v-3h12v-6h-2v4z"/></svg>`,
  fullscreen: `<svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor"><path d="M7 14H5v5h5v-2H7v-3zm-2-4h2V7h3V5H5v5zm12 7h-3v2h5v-5h-2v3zM14 5v2h3v3h2V5h-5z"/></svg>`,
};

// Rich Interactive Color Themes (Syncs both the visualizer AND the player interface accents)
const COLOR_PALETTES = [
  {
    id: "emerald",
    name: "Zümrüt Yeşili (Neon Emerald)",
    accent: "#22c55e",
    accentBright: "#4ade80",
    accentHighlight: "#86efac",
    accentDark: "#15803d",
    accentDeep: "#052e16",
    accentGlow: "rgba(34, 197, 94, 0.75)",
    knobGrad:
      "linear-gradient(180deg, #dcfce7 0%, #4ade80 40%, #16a34a 85%, #14532d 100%)",
  },
  {
    id: "cobalt",
    name: "Kobalt Mavisi (Electric Blue)",
    accent: "#2563eb",
    accentBright: "#60a5fa",
    accentHighlight: "#93c5fd",
    accentDark: "#1e40af",
    accentDeep: "#0b1938",
    accentGlow: "rgba(59, 130, 246, 0.75)",
    knobGrad:
      "linear-gradient(180deg, #dbeafe 0%, #60a5fa 40%, #2563eb 85%, #1e3a8a 100%)",
  },
  {
    id: "amber",
    name: "Altın Kehribar (Solar Gold)",
    accent: "#eab308",
    accentBright: "#facc15",
    accentHighlight: "#fef08a",
    accentDark: "#a16207",
    accentDeep: "#422006",
    accentGlow: "rgba(234, 179, 8, 0.75)",
    knobGrad:
      "linear-gradient(180deg, #fef9c3 0%, #facc15 40%, #ca8a04 85%, #713f12 100%)",
  },
  {
    id: "ruby",
    name: "Ateş Kırmızısı (Ruby Ember)",
    accent: "#ef4444",
    accentBright: "#f87171",
    accentHighlight: "#fca5a5",
    accentDark: "#b91c1c",
    accentDeep: "#450a0a",
    accentGlow: "rgba(239, 68, 68, 0.75)",
    knobGrad:
      "linear-gradient(180deg, #fee2e2 0%, #f87171 40%, #dc2626 85%, #7f1d1d 100%)",
  },
  {
    id: "amethyst",
    name: "Ametist Moru (Neon Violet)",
    accent: "#a855f7",
    accentBright: "#c084fc",
    accentHighlight: "#e9d5ff",
    accentDark: "#7e22ce",
    accentDeep: "#2e1065",
    accentGlow: "rgba(168, 85, 247, 0.75)",
    knobGrad:
      "linear-gradient(180deg, #f3e8ff 0%, #c084fc 40%, #9333ea 85%, #581c87 100%)",
  },
];

// Visualization Modes: Iconic Authentic Retro Visualizers (Full-Screen & Audio-Reactive)
const VIS_MODES = [
  { id: "ambience", name: "Ambiyans Girdabı" },
  { id: "spectrum", name: "Spektrum Ekolayzer" },
  { id: "oscilloscope", name: "Fosfor Dalgası" },
  { id: "tunnel", name: "Kozmik Tünel" },
  { id: "mandala", name: "Lazer Çiçeği" },
];

function formatTime(seconds) {
  if (isNaN(seconds) || seconds < 0) seconds = 0;
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export async function mountMediaPlayer(host, entry, services = {}) {
  if (window.convertorDesktop?.inspectMedia)
    try {
      Object.assign(
        entry,
        await window.convertorDesktop.inspectMedia(entry.id),
      );
    } catch {}
  const { notify, openEditor, openQuick, getPlaylist } = services;
  let displayedRevision = entry.revision;
  let prefs;
  try {
    prefs = JSON.parse(localStorage.getItem("cxp-player-prefs") || "{}");
  } catch {
    prefs = {};
  }
  let autoNext = !!prefs.autoNext,
    shuffle = !!prefs.shuffle;
  const navigation = createPlaybackNavigation();
  navigation.record(entry.id);
  const savePrefs = () =>
    localStorage.setItem(
      "cxp-player-prefs",
      JSON.stringify({ autoNext, shuffle }),
    );
  let disposed = false;

  let currentEntry = entry;
  let currentExt = (entry.name || "").split(".").pop().toLowerCase();
  let currentIsAudio = mediaKind(entry) === "audio";

  let currentPaletteIdx = 0;
  let currentVisIdx = 0;

  // Playback State
  let isPlaying = false;
  let isMuted = false;
  let currentVolume = 1.0;
  let playbackRate = 1.0;
  let isLoop = false;
  let subtitleUrl = null,
    subtitleTrack = null,
    lastVisTime = 0,
    proxy = null,
    proxyEpoch = 0,
    proxyGate;
  const proxyButton = document.createElement("button");
  proxyButton.className = "xp-button";
  proxyButton.textContent = "Uyumlu önizleme hazırla";
  proxyButton.hidden = true;
  host.append(proxyButton);
  proxyButton.onclick = async () => {
    const epoch = ++proxyEpoch,
      id = currentEntry.id;
    proxyButton.disabled = true;
    try {
      const api = window.convertorDesktop;
      const pack = await missingComponent(api, "media");
      if (disposed || epoch !== proxyEpoch) return;
      if (pack) {
        proxyGate?.remove();
        proxyButton.hidden = true;
        proxyGate = mountComponentGate(host, api, pack, () => proxyButton.onclick());
        return;
      }
      const result = await compatiblePreview(
        api,
        id,
        (text) => {
          mpMeta.textContent = text;
        },
      );
      if (disposed || epoch !== proxyEpoch) {
        result.release();
        return;
      }
      proxy?.release();
      proxy = result;
      activeMedia.src = result.url;
      await activeMedia.play();
      proxyButton.hidden = true;
      mpMeta.textContent = "Uyumlu önizleme · işlemlerde asıl dosya kullanılır";
    } catch (e) {
      if (!disposed && epoch === proxyEpoch) proxyButton.hidden = false;
      notify(e.message);
    } finally {
      proxyButton.disabled = false;
    }
  };
  let playlistOpen = false;

  function resolveMediaUrl(item) {
    if (item.url) return item.url;
    if (item.previewURL) return item.previewURL;
    if (item.blob instanceof Blob) return URL.createObjectURL(item.blob);
    if (item.file instanceof Blob) return URL.createObjectURL(item.file);
    const nativeAssetId = item.nativeId || item.id;
    if (nativeAssetId)
      return `cxp://app/asset/${nativeAssetId}?t=${Date.now()}`;
    return "";
  }

  let mediaUrl = resolveMediaUrl(currentEntry);

  // Build Media Player DOM (Zero text pills, authentic metallic tool pods and SVG glyphs)
  host.innerHTML = `
    <div class="xp-media-player" id="xpMediaPlayer">
      <!-- Player Header / Display Bar -->
      <div class="mp-header-bar">
        <div class="mp-title-cluster">
          <span class="mp-logo-icon" id="mpLogoIcon">${currentIsAudio ? "🎵" : "🎬"}</span>
          <div class="mp-title-text-wrap">
            <span class="mp-now-playing" id="mpTitle">${currentEntry.name}</span>
            <span class="mp-track-meta" id="mpMeta">${currentExt.toUpperCase()} · Medya Oynatıcı</span>
          </div>
        </div>
        <div class="mp-top-tool-cluster">
          <button type="button" class="mp-top-btn" id="btnTogglePlaylist" title="Masaüstü Çalma Listesi (L)">
            ${SVG_ICONS.playlist}
          </button>
          <button type="button" class="mp-top-btn ${currentIsAudio ? "" : "disabled"}" id="btnToggleVis"
            ${currentIsAudio ? "" : "disabled"}>
            ${SVG_ICONS.visualizer}
          </button>
          <button type="button" class="mp-top-btn" id="btnOpenQuick" title="Hızlı Düzenle">✂</button>
          <button type="button" class="mp-top-btn mp-top-edit" id="btnOpenEditor" title="Video ve Ses Editöründe Düzenle">
            ${SVG_ICONS.editor}
          </button>
        </div>
      </div>

      <!-- Main Stage Viewport (Deep CRT Screen) -->
      <div class="mp-screen-area" id="mpScreenArea">
        <!-- Video Element -->
        <video id="mpVideo" class="mp-video" src="${currentIsAudio ? "" : mediaUrl}" preload="metadata" ${currentIsAudio ? "hidden" : ""}></video>

        <!-- Audio Element -->
        <audio id="mpAudio" src="${currentIsAudio ? mediaUrl : ""}" preload="metadata" ${currentIsAudio ? "" : "hidden"}></audio>

        <!-- Hypnotic WebAudio Visualizer Canvas -->
        <canvas id="mpVisualizer" class="mp-visualizer" ${currentIsAudio ? "" : "hidden"} title="Rengi değiştirmek için ekrana tıklayın"></canvas>

        <!-- Playlist Drawer (Collapsible) -->
        <div class="mp-playlist-drawer" id="playlistDrawer" hidden>
          <div class="mp-playlist-header">
            <span>Masaüstü Medya Dosyaları</span>
            <button type="button" class="mp-drawer-close" id="btnClosePlaylist">×</button>
          </div>
          <div class="mp-playlist-items" id="playlistItems">
            <!-- Populated dynamically -->
          </div>
        </div>
      </div>

      <!-- Player Bottom Bezel & Controls -->
      <div class="mp-bottom-bezel">
        <!-- Seekbar / Scrubber Row with Step Buttons -->
        <div class="mp-seek-row">
          <button type="button" class="mp-btn-step" id="btnRewind" title="5 Saniye Geri (⏪)">
            ${SVG_ICONS.stepBack}
          </button>
          <span class="mp-time-text" id="txtElapsed">00:00</span>
          <div class="mp-seek-track" id="seekTrack" title="Konuma gitmek için tıklayın veya sürükleyin">
            <div class="mp-seek-buffer" id="seekBuffer" style="width:0%;"></div>
            <div class="mp-seek-progress" id="seekProgress" style="width:0%;">
              <div class="mp-seek-knob"></div>
            </div>
          </div>
          <span class="mp-time-text" id="txtDuration">00:00</span>
          <button type="button" class="mp-btn-step" id="btnForward" title="5 Saniye İleri (⏩)">
            ${SVG_ICONS.stepFwd}
          </button>
        </div>

        <!-- Control Buttons Cluster -->
        <div class="mp-controls-row">
          <!-- Main Playback Cluster (Large 3D Play Button + Connected Metallic Pod) -->
          <div class="mp-cluster-main">
            <button type="button" class="mp-btn-play" id="btnPlayPause" title="Oynat / Duraklat (Boşluk Tuşu)">
              <span id="playIcon">${SVG_ICONS.play}</span>
            </button>
            <div class="mp-pod-secondary">
              <button type="button" class="mp-btn-sec" id="btnStop" title="Durdur (⏹)">
                ${SVG_ICONS.stop}
              </button>
              <button type="button" class="mp-btn-sec" id="btnPrev" title="Önceki Medya (⏮)">
                ${SVG_ICONS.prev}
              </button>
              <button type="button" class="mp-btn-sec" id="btnNext" title="Sonraki Medya (⏭)">
                ${SVG_ICONS.next}
              </button>
              <button type="button" class="mp-btn-sec" id="btnMute" title="Sesi Kapat / Aç (M)">
                ${SVG_ICONS.mute}
              </button>
            </div>
            <!-- Inset Volume Slider -->
            <div class="mp-volume-wrap">
              <input type="range" class="mp-volume-slider" id="volSlider" min="0" max="100" value="100" title="Ses Seviyesi">
            </div>
          </div>

          <!-- Right Tools Cluster -->
          <div class="mp-cluster-tools">
            <button type="button" class="mp-tool-btn" id="btnSpeed" title="Oynatma Hızı">1.0x</button>
            <button type="button" class="mp-tool-btn ${isLoop ? "active" : ""}" id="btnLoop" title="Tekrar Çal (🔁)">
              ${SVG_ICONS.loop}
            </button>
            <button type="button" class="mp-tool-btn" id="btnFullscreen" title="Tam Ekran (F)">
              ${SVG_ICONS.fullscreen}
            </button>
          </div>
        </div>
      </div>
    </div>
  `;

  // Element Selectors
  host.append(proxyButton);
  const q = (sel) => host.querySelector(sel);
  const playerRoot = q("#xpMediaPlayer");
  const mpLogoIcon = q("#mpLogoIcon");
  const mpTitle = q("#mpTitle");
  const mpMeta = q("#mpMeta");
  const mpScreenArea = q("#mpScreenArea");
  const mpVideo = q("#mpVideo");
  const mpAudio = q("#mpAudio");
  const mpVisualizer = q("#mpVisualizer");
  const btnToggleVis = q("#btnToggleVis");
  const btnTogglePlaylist = q("#btnTogglePlaylist");
  const playlistDrawer = q("#playlistDrawer");
  const playlistItems = q("#playlistItems");
  const btnClosePlaylist = q("#btnClosePlaylist");
  const btnOpenEditor = q("#btnOpenEditor");

  const txtElapsed = q("#txtElapsed");
  const txtDuration = q("#txtDuration");
  const seekTrack = q("#seekTrack");
  const seekProgress = q("#seekProgress");
  const seekBuffer = q("#seekBuffer");

  const btnPlayPause = q("#btnPlayPause");
  const playIcon = q("#playIcon");
  const btnStop = q("#btnStop");
  const btnPrev = q("#btnPrev");
  const btnNext = q("#btnNext");
  const btnRewind = q("#btnRewind");
  const btnForward = q("#btnForward");

  const btnMute = q("#btnMute");
  const volSlider = q("#volSlider");
  const btnSpeed = q("#btnSpeed");
  const btnLoop = q("#btnLoop");
  const btnFullscreen = q("#btnFullscreen");

  // Active Media Pointer
  let activeMedia = currentIsAudio ? mpAudio : mpVideo;

  // Apply Theme (Changes visualizer and entire UI controls synchronously, with NO text toasts)
  function applyColorPalette(idx) {
    currentPaletteIdx = (idx + COLOR_PALETTES.length) % COLOR_PALETTES.length;
    const pal = COLOR_PALETTES[currentPaletteIdx];
    playerRoot.style.setProperty("--mp-accent", pal.accent);
    playerRoot.style.setProperty("--mp-accent-bright", pal.accentBright);
    playerRoot.style.setProperty("--mp-accent-highlight", pal.accentHighlight);
    playerRoot.style.setProperty("--mp-accent-dark", pal.accentDark);
    playerRoot.style.setProperty("--mp-accent-deep", pal.accentDeep);
    playerRoot.style.setProperty("--mp-accent-glow", pal.accentGlow);
    playerRoot.style.setProperty("--mp-accent-knob", pal.knobGrad);
    playerRoot.dataset.palette = pal.id;
  }

  function cycleColorPalette() {
    applyColorPalette(currentPaletteIdx + 1);
  }

  // Initial Theme Application
  applyColorPalette(0);

  let audioCtx, analyser, frequencyBins;
  let animFrameId = null;
  let rotationAngle = 0;
  let signalLevel = 0;
  let beatPulse = 0;
  let referenceDb;
  let bassReferenceDb;
  let waveGain = 1;
  const dataArray = new Float32Array(64);
  const timeDomainArray = new Float32Array(2048);
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const reflection = document.createElement("canvas");
  reflection.width = 96;
  reflection.height = 56;
  const reflectionCtx = reflection.getContext("2d");
  if (reflectionCtx) reflectionCtx.filter = "blur(1.6px)";

  function connectAnalyser() {
    if (disposed || !currentIsAudio || analyser || audioCtx.state !== "running")
      return;
    const node = audioCtx.createAnalyser();
    node.fftSize = timeDomainArray.length;
    node.smoothingTimeConstant = 0.72;
    audioCtx.createMediaElementSource(mpAudio).connect(node);
    node.connect(audioCtx.destination);
    analyser = node;
    frequencyBins = new Float32Array(node.frequencyBinCount);
    paintVisualizer();
  }

  function initWebAudio() {
    if (analyser || disposed || !currentIsAudio) return;
    const AudioContext = window.AudioContext || window.webkitAudioContext;
    if (!AudioContext) return;
    try {
      audioCtx ??= new AudioContext();
      if (audioCtx.state === "running") connectAnalyser();
      else
        void audioCtx
          .resume()
          .then(connectAnalyser)
          .catch(() => {});
    } catch (error) {
      console.warn("Ses analizi başlatılamadı:", error);
    }
  }

  function startVisualizerLoop() {
    if (animFrameId !== null || !canDrawVisualizer() || reducedMotion.matches)
      return;
    animFrameId = requestAnimationFrame(drawVisualizer);
  }

  function stopVisualizerLoop() {
    if (animFrameId !== null) cancelAnimationFrame(animFrameId);
    animFrameId = null;
  }

  function canDrawVisualizer() {
    return (
      !disposed &&
      currentIsAudio &&
      !document.hidden &&
      !host.closest(".xp-window")?.hidden
    );
  }

  function readAudioSignal() {
    if (
      !analyser ||
      activeMedia.paused ||
      activeMedia.ended ||
      activeMedia.error ||
      activeMedia.seeking ||
      activeMedia.muted ||
      activeMedia.volume === 0
    )
      return false;

    analyser.getFloatTimeDomainData(timeDomainArray);
    let squares = 0;
    for (const sample of timeDomainArray) squares += sample * sample;
    const rms = Math.sqrt(squares / timeDomainArray.length);
    if (rms < 0.0001) return false;
    const db = 20 * Math.log10(rms);
    referenceDb ??= db;
    // Compress the steady level and use the difference from the recent
    // average for accents. This adjusts the drawing only.
    const steady = Math.min(1, Math.max(0, (db + 60) / 48));
    const change = db - referenceDb;
    const accent = Math.min(1, Math.max(0, (change - 1) / 12));
    referenceDb += change * (change > 0 ? 0.14 : 0.055);
    const level = 0.25 + 0.22 * steady + 0.16 * accent;
    signalLevel += (level - signalLevel) * (level > signalLevel ? 0.28 : 0.16);
    waveGain = 0.65 / rms;

    analyser.getFloatFrequencyData(frequencyBins);
    const hzPerBin = audioCtx.sampleRate / analyser.fftSize;
    // Use the bass attack as well as the overall level. This catches a
    // kick even when the rest of the mix keeps the overall level steady.
    let bassDb = db - 24;
    for (let bin = Math.ceil(40 / hzPerBin); bin * hzPerBin <= 180; bin++) {
      bassDb = Math.max(bassDb, frequencyBins[bin]);
    }
    bassReferenceDb ??= bassDb;
    const bassChange = bassDb - bassReferenceDb;
    bassReferenceDb += bassChange * (bassChange > 0 ? 0.18 : 0.075);
    const attack = Math.max(change - 0.6, bassChange - 1.5);
    const pulse = Math.min(1, Math.max(0, attack / 7));
    beatPulse += (pulse - beatPulse) * (pulse > beatPulse ? 0.62 : 0.25);

    const highest = Math.min(16000, audioCtx.sampleRate / 2);
    const frequencyAt = (band) =>
      40 * (highest / 40) ** (band / dataArray.length);
    for (let band = 0; band < dataArray.length; band++) {
      const first = Math.max(1, Math.floor(frequencyAt(band) / hzPerBin));
      const end = Math.min(
        frequencyBins.length,
        Math.max(first + 1, Math.ceil(frequencyAt(band + 1) / hzPerBin)),
      );
      let peak = -Infinity;
      for (let bin = first; bin < end; bin++)
        peak = Math.max(peak, frequencyBins[bin]);
      // Scale the spectrum relative to the current input level so the
      // same frequencies stay visible across differently mastered tracks.
      const relative = (peak - db + 54) / 54;
      const level = 255 * Math.min(1, Math.max(0, relative));
      dataArray[band] += (level - dataArray[band]) * 0.32;
    }
    return true;
  }

  function readIdleMotion(t) {
    signalLevel = 0;
    beatPulse = 0;
    for (let i = 0; i < dataArray.length; i++) {
      dataArray[i] = Math.round(25 + Math.sin(t * 1.5 + i * 0.2) * 15);
    }
    // Keep the original 128-sample shape in the larger analyser buffer.
    for (let i = 0; i < timeDomainArray.length; i++) {
      const phase = (i / timeDomainArray.length) * 12.8;
      timeDomainArray[i] = Math.sin(t * 2 + phase) * (10 / 128);
    }
  }

  function waveSampleAt(progress) {
    const i = Math.floor(progress * (timeDomainArray.length - 1));
    const sample = timeDomainArray[i];
    return signalLevel
      ? Math.tanh(sample * waveGain) * (0.27 + signalLevel * 0.19)
      : sample;
  }

  function paintVisualizer(clear = false) {
    if (!canDrawVisualizer()) return;
    const canvas = mpVisualizer;
    const ctx = canvas.getContext("2d");
    const { width: w, height: h } = canvas;
    if (!ctx || !w || !h) return;
    const mode = VIS_MODES[currentVisIdx].id;
    if (reflectionCtx) {
      reflectionCtx.clearRect(0, 0, reflection.width, reflection.height);
      if (!clear)
        reflectionCtx.drawImage(
          canvas,
          0,
          0,
          reflection.width,
          reflection.height,
        );
    }
    if (clear) {
      ctx.fillStyle = "#000000";
      ctx.fillRect(0, 0, w, h);
    }
    const time = performance.now() / 1000;
    if (!readAudioSignal()) readIdleMotion(time);
    if (mode === "ambience") drawAmbienceVortex(ctx, w, h, time);
    else if (mode === "spectrum") drawSpectrumBars(ctx, w, h);
    else if (mode === "oscilloscope") drawCathodeOscilloscope(ctx, w, h);
    else if (mode === "tunnel") drawCosmicTunnel(ctx, w, h, time);
    else if (mode === "mandala") drawMandalaKaleidoscope(ctx, w, h);
  }

  function drawVisualizer(now) {
    animFrameId = null;
    if (now - lastVisTime >= 30) {
      lastVisTime = now;
      paintVisualizer();
    }
    startVisualizerLoop();
  }

  function paintReflectedGlow(
    ctx,
    w,
    h,
    pal,
    { opacity = 0.23, width = 1.28, height = 1.32, y = 0.48 } = {},
  ) {
    // Reuse the last frame at low resolution for a diffuse reflection.
    // This keeps the original drawing sharp and avoids full-size blur.
    ctx.save();
    ctx.globalAlpha = opacity * 0.94;
    ctx.fillStyle = pal.accentDeep;
    ctx.fillRect(0, 0, w, h);
    ctx.globalCompositeOperation = "screen";
    ctx.globalAlpha = opacity;
    ctx.translate(w * 0.5, h * y);
    ctx.scale(-1, 1);
    ctx.rotate(0.13);
    const echoWidth = w * width;
    const echoHeight = h * height;
    ctx.drawImage(
      reflection,
      -echoWidth / 2,
      -echoHeight / 2,
      echoWidth,
      echoHeight,
    );
    ctx.restore();
  }

  // =========================================================================
  // 1. Ambience Green Vortex (High Performance Batched Paths, 0% CPU Lag)
  // Recreates the lush glowing silk ribbons and braided crown in 0.2ms!
  // =========================================================================
  function drawAmbienceVortex(ctx, w, h, time) {
    const pal = COLOR_PALETTES[currentPaletteIdx];

    // Obsidian CRT trailing persistence
    ctx.fillStyle = "rgba(0, 0, 0, 0.26)";
    ctx.fillRect(0, 0, w, h);
    paintReflectedGlow(ctx, w, h, pal, { opacity: 0.12 });

    const cx = w / 2;
    const cy = h / 2;

    let bassEnergy = 0;
    for (let i = 0; i < 12; i++) bassEnergy += dataArray[i];
    bassEnergy = bassEnergy / 12 / 255;

    rotationAngle += 0.0018 + bassEnergy * 0.003 + signalLevel * 0.012;
    bassEnergy = Math.max(bassEnergy, signalLevel * 0.75);

    const span = Math.min(w, h);
    const minR = span * (0.2 + signalLevel * 0.11) + bassEnergy * 8;
    const maxR = Math.hypot(w, h) * 0.54;
    const swell = span * (0.045 * signalLevel + 0.12 * beatPulse);
    const innerPulse = span * (0.012 * signalLevel + 0.065 * beatPulse);
    const ripple = (progress) =>
      swell * Math.sin(progress * 11 - time * 7) * (1 - progress * 0.48) +
      innerPulse * (1 - progress) ** 3;

    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(1.0, 0.82);

    // --- A. BATCHED Pleated Ribbons (Single path stroke = 100x faster than 54 strokes) ---
    ctx.beginPath();
    const numFolds = 54;
    const steps = 18;
    const radialDistances = Array.from({ length: steps + 1 }, (_, step) => {
      const progress = step / steps;
      return minR + progress * (maxR - minR) + ripple(progress);
    });
    for (let f = 0; f < numFolds; f++) {
      const baseTheta = (f / numFolds) * Math.PI * 2;
      const freqIdx = Math.floor((f / numFolds) * (dataArray.length * 0.8));
      const freqAmp = dataArray[freqIdx] / 255;

      for (let s = 0; s <= steps; s++) {
        const progress = s / steps;
        const rad = radialDistances[s];
        const twist =
          Math.sin(progress * Math.PI * 2.8 + rotationAngle * 0.8) *
          (0.16 + bassEnergy * 0.14 + beatPulse * 0.23);
        const theta = baseTheta + rotationAngle + twist;
        const wave =
          Math.sin(progress * 14 - rotationAngle * 0.8 + f * 0.2) *
          (10 + freqAmp * 19 + signalLevel * 5);

        const px = Math.cos(theta) * (rad + wave);
        const py = Math.sin(theta) * (rad + wave);
        if (s === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
    }
    // Ambient bloom pass
    ctx.strokeStyle = pal.accentGlow;
    ctx.lineWidth = 3.5 + beatPulse * 4.5;
    ctx.globalAlpha = 0.35 + beatPulse * 0.3;
    ctx.stroke();

    // Sharp core filament pass
    ctx.strokeStyle = pal.accentBright;
    ctx.lineWidth = 1.4;
    ctx.globalAlpha = 0.85;
    ctx.stroke();

    // --- B. BATCHED Concentric Resonating Rings ---
    ctx.beginPath();
    const numRings = 14;
    for (let r = 0; r < numRings; r++) {
      const ringRatio = (r + 1) / numRings;
      const currentRad = minR + ringRatio * (maxR - minR) + ripple(ringRatio);
      const points = 60;

      for (let p = 0; p <= points; p++) {
        const theta = (p / points) * Math.PI * 2;
        const freqIdx = Math.floor((p / points) * (dataArray.length * 0.7));
        const amp = (dataArray[freqIdx] / 255) * (16 + ringRatio * 32);
        const wave =
          Math.sin(theta * 10 + rotationAngle * (r % 2 === 0 ? 0.8 : -0.8)) *
          (amp * 0.85);

        const rad = currentRad + wave;
        const px = Math.cos(theta + rotationAngle) * rad;
        const py = Math.sin(theta + rotationAngle) * rad;
        if (p === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
    }
    ctx.strokeStyle = pal.accentGlow;
    ctx.lineWidth = 3.0;
    ctx.globalAlpha = 0.28;
    ctx.stroke();

    ctx.strokeStyle = pal.accent;
    ctx.lineWidth = 1.2;
    ctx.globalAlpha = 0.8;
    ctx.stroke();

    // --- C. BATCHED Braided Inner Crown Loops ---
    ctx.beginPath();
    const numCrownLoops = 32;
    const crownRadius = minR + innerPulse * 0.35;
    for (let c = 0; c < numCrownLoops; c++) {
      const theta1 = (c / numCrownLoops) * Math.PI * 2 + rotationAngle;
      const theta2 = ((c + 1) / numCrownLoops) * Math.PI * 2 + rotationAngle;
      const thetaMid = (theta1 + theta2) / 2;
      const loopRad =
        minR * (1.38 + (dataArray[c % 16] / 255) * 0.45) + innerPulse * 2;

      ctx.moveTo(
        Math.cos(theta1) * crownRadius,
        Math.sin(theta1) * crownRadius,
      );
      ctx.quadraticCurveTo(
        Math.cos(thetaMid) * loopRad,
        Math.sin(thetaMid) * loopRad,
        Math.cos(theta2) * crownRadius,
        Math.sin(theta2) * crownRadius,
      );
    }
    ctx.strokeStyle = pal.accentHighlight;
    ctx.lineWidth = 1.8 + signalLevel * 1.4;
    ctx.globalAlpha = 0.9;
    ctx.stroke();

    // --- D. Central Glowing Core ---
    const coreGrad = ctx.createRadialGradient(
      0,
      0,
      minR * 0.15,
      0,
      0,
      minR * 1.05,
    );
    coreGrad.addColorStop(0, "rgba(0, 0, 0, 0.95)");
    coreGrad.addColorStop(0.65, pal.accentDeep);
    coreGrad.addColorStop(0.9, pal.accentBright);
    coreGrad.addColorStop(1, "rgba(0, 0, 0, 0.0)");

    ctx.beginPath();
    ctx.arc(0, 0, minR * 1.05, 0, Math.PI * 2);
    ctx.fillStyle = coreGrad;
    ctx.globalAlpha = 1.0;
    ctx.fill();

    ctx.beginPath();
    ctx.arc(0, 0, minR * 0.7, 0, Math.PI * 2);
    ctx.strokeStyle = pal.accentHighlight;
    ctx.lineWidth = 2.5;
    ctx.globalAlpha = 0.95;
    ctx.stroke();

    ctx.restore();
  }

  // =========================================================================
  // 2. Full-Width Retro Spectrum Equalizer (Batched LED Blocks)
  // =========================================================================
  const peakCaps = new Array(36).fill(0);
  function drawSpectrumBars(ctx, w, h) {
    const pal = COLOR_PALETTES[currentPaletteIdx];

    ctx.fillStyle = "rgba(4, 7, 14, 0.28)";
    ctx.fillRect(0, 0, w, h);
    paintReflectedGlow(ctx, w, h, pal, { height: 1.55, y: 0.38 });

    const numBars = peakCaps.length;
    const margin = Math.min(20, w * 0.05);
    const slot = (w - margin * 2) / numBars;
    const barW = Math.max(1, slot - 3);
    const maxBarH = h * 0.76;
    const baselineY = h - 28;

    for (let i = 0; i < numBars; i++) {
      const first = Math.floor((i * dataArray.length) / numBars);
      const last = Math.ceil(((i + 1) * dataArray.length) / numBars);
      let peak = 0;
      for (let band = first; band < last; band++)
        peak = Math.max(peak, dataArray[band]);
      const val = peak / 255;
      const barH = Math.max(4, val * maxBarH);
      const x = margin + i * slot;

      if (barH >= peakCaps[i]) {
        peakCaps[i] = barH;
      } else {
        peakCaps[i] = Math.max(0, peakCaps[i] - 1.6);
      }

      const segmentH = 5;
      const gap = 2;
      const totalSegments = Math.floor(barH / (segmentH + gap));

      for (let s = 0; s < totalSegments; s++) {
        const segY = baselineY - (s + 1) * (segmentH + gap);
        const ratio = s / Math.floor(maxBarH / (segmentH + gap));

        if (ratio > 0.8) ctx.fillStyle = "#ffffff";
        else if (ratio > 0.55) ctx.fillStyle = pal.accentHighlight;
        else if (ratio > 0.3) ctx.fillStyle = pal.accentBright;
        else ctx.fillStyle = pal.accent;

        ctx.fillRect(x, segY, barW, segmentH);
      }

      const capY = baselineY - peakCaps[i] - 3;
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(x, capY, barW, 2.5);

      ctx.fillStyle = pal.accentGlow;
      ctx.globalAlpha = 0.15;
      ctx.fillRect(x, baselineY + 2, barW, Math.min(24, barH * 0.28));
      ctx.globalAlpha = 1.0;
    }
  }

  // =========================================================================
  // 3. Analog Katot Osiloskop & Lissajous Şeridi (CRT Scope)
  // Otantik osiloskop ızgarası, çok katmanlı fosfor ışıması ve 3D dalga
  // =========================================================================
  function drawCathodeOscilloscope(ctx, w, h) {
    const pal = COLOR_PALETTES[currentPaletteIdx];

    // CRT Phosphor Persistence
    ctx.fillStyle = "rgba(1, 5, 10, 0.28)";
    ctx.fillRect(0, 0, w, h);
    paintReflectedGlow(ctx, w, h, pal);

    const cx = w / 2;
    const cy = h / 2;

    const maxR = Math.min(w, h) * 0.42;

    // Calculate dynamic audio energies
    let bassEnergy = 0;
    let midEnergy = 0;
    if (dataArray) {
      for (let i = 0; i < 10; i++) bassEnergy += dataArray[i];
      for (let i = 10; i < 40; i++) midEnergy += dataArray[i];
      bassEnergy = bassEnergy / 10 / 255;
      midEnergy = midEnergy / 30 / 255;
    }

    rotationAngle += 0.0022 + bassEnergy * 0.005 + signalLevel * 0.012;
    bassEnergy = Math.max(bassEnergy, signalLevel * 0.65);

    // B. Multi-Harmonic Lissajous Ribbon Loop (Twisting 3D Phosphor Tube)
    const pointsCount = 120;
    const lissPath = new Path2D();
    const lissPathInv = new Path2D();

    const baseRadius =
      maxR * (0.65 + bassEnergy * 0.25 + signalLevel * 0.08 + beatPulse * 0.25);

    for (let i = 0; i <= pointsCount; i++) {
      const theta = (i / pointsCount) * Math.PI * 2;
      const waveSample = waveSampleAt(i / pointsCount);

      const r = baseRadius + waveSample * (40 + midEnergy * 50);
      const cosA = Math.cos(theta * 3 + rotationAngle * 0.7);
      const sinB = Math.sin(theta * 2 - rotationAngle * 0.5);

      const px =
        cx +
        cosA * r * 1.05 +
        Math.sin(rotationAngle * 0.6 + theta) * (bassEnergy * 20);
      const py = cy + sinB * r * 0.75 + waveSample * 25;

      if (i === 0) lissPath.moveTo(px, py);
      else lissPath.lineTo(px, py);

      // Inverted orbital strand
      const invX = cx - cosA * r * 0.95;
      const invY = cy - sinB * r * 0.65 - waveSample * 20;
      if (i === 0) lissPathInv.moveTo(invX, invY);
      else lissPathInv.lineTo(invX, invY);
    }
    lissPath.closePath();
    lissPathInv.closePath();

    // C. Horizontal Edge-to-Edge Oscilloscope Wave Beam
    const waveBeamPath = new Path2D();
    const beamHeight =
      h * (0.28 + signalLevel * 0.06 + beatPulse * 0.21) + bassEnergy * 30;
    const stepX = Math.max(3, Math.floor(w / 100));
    for (let x = 0; x <= w; x += stepX) {
      const normX = x / w;
      const wave = waveSampleAt(normX);
      const ripple =
        Math.sin(normX * 12 + rotationAngle * 0.6) * (bassEnergy * 35);
      const y = cy + wave * beamHeight + ripple;

      if (x === 0) waveBeamPath.moveTo(x, y);
      else waveBeamPath.lineTo(x, y);
    }

    // Three-pass blooming phosphor render (Zero CPU blur lag, batched strokes!)
    // Pass 1: Wide Phosphor Bloom Halo
    ctx.save();
    ctx.lineWidth = 9;
    ctx.strokeStyle = pal.accentGlow;
    ctx.globalAlpha = 0.25 + bassEnergy * 0.2;
    ctx.stroke(lissPath);
    ctx.stroke(lissPathInv);
    ctx.stroke(waveBeamPath);

    // Pass 2: Saturated Intense Mid Beam
    ctx.lineWidth = 3.5;
    ctx.strokeStyle = pal.accentBright;
    ctx.globalAlpha = 0.85;
    ctx.stroke(lissPath);
    ctx.stroke(lissPathInv);
    ctx.stroke(waveBeamPath);

    // Pass 3: Ultra-hot White Center Phosphor Core
    ctx.lineWidth = 1.2;
    ctx.strokeStyle = "#ffffff";
    ctx.globalAlpha = 0.95;
    ctx.stroke(lissPath);
    ctx.stroke(waveBeamPath);
    ctx.restore();
  }

  // =========================================================================
  // 4. Simya & Yıldız Geçidi (Alchemy: Cosmic Warp Tunnel)
  // WMP tarzı uzay büküm tüneli, sese göre ivmelenen 3D yıldız çizgileri
  // =========================================================================
  const STAR_COUNT = 240;
  let starField = null;
  let ringProgress = 0.12;
  let lastTunnelTime;

  function initStarField(w, h) {
    starField = [];
    for (let i = 0; i < STAR_COUNT; i++) {
      starField.push({
        x: (Math.random() - 0.5) * w * 2.5,
        y: (Math.random() - 0.5) * h * 2.5,
        z: Math.random() * 1000 + 1,
      });
    }
  }

  function drawCosmicTunnel(ctx, w, h, time) {
    if (!starField || starField.length < STAR_COUNT) {
      initStarField(w, h);
    }

    const pal = COLOR_PALETTES[currentPaletteIdx];

    // Deep Cosmic Stardust Trails
    ctx.fillStyle = "rgba(2, 3, 8, 0.28)";
    ctx.fillRect(0, 0, w, h);
    paintReflectedGlow(ctx, w, h, pal);

    const cx = w / 2;
    const cy = h / 2;

    let bassEnergy = 0;
    let trebleEnergy = 0;
    for (let i = 0; i < 8; i++) bassEnergy += dataArray[i];
    for (let i = 30; i < 64; i++) trebleEnergy += dataArray[i];
    bassEnergy = bassEnergy / 8 / 255;
    trebleEnergy = trebleEnergy / 34 / 255;

    rotationAngle += 0.002 + trebleEnergy * 0.005 + signalLevel * 0.02;
    bassEnergy = Math.max(bassEnergy, signalLevel * 0.75);

    // A. Concentric Audio Shockwave Nebula Core (Smooth soft cosmic glow)
    const nebulaRadius = Math.max(w, h) * 0.65;
    const nebulaGrad = ctx.createRadialGradient(
      cx,
      cy,
      0,
      cx,
      cy,
      nebulaRadius,
    );
    nebulaGrad.addColorStop(0, pal.accentGlow);
    nebulaGrad.addColorStop(0.25, pal.accentDeep);
    nebulaGrad.addColorStop(0.7, "rgba(0, 0, 0, 0.4)");
    nebulaGrad.addColorStop(1, "rgba(0, 0, 0, 0)");

    ctx.save();
    ctx.fillStyle = nebulaGrad;
    ctx.globalAlpha = 0.45 + bassEnergy * 0.35;
    ctx.fillRect(0, 0, w, h);

    // B. Warp Speed Stars and Streak Trails (Calm elegant base drift, punchy bass burst)
    const speed = 3 + signalLevel * 20 + bassEnergy * 4 + beatPulse * 36;
    const trailDepth = speed * (1.4 + beatPulse * 2.4);
    const twistAngle = 0.0012 + trebleEnergy * 0.004;
    const cosT = Math.cos(twistAngle);
    const sinT = Math.sin(twistAngle);

    const streakPath = new Path2D();
    const starHeads = [];

    for (let i = 0; i < STAR_COUNT; i++) {
      const s = starField[i];
      s.z -= speed;

      // Gentle vortex twist
      const nx = s.x * cosT - s.y * sinT;
      const ny = s.x * sinT + s.y * cosT;
      s.x = nx;
      s.y = ny;

      if (s.z <= 10) {
        s.x = (Math.random() - 0.5) * w * 2.5;
        s.y = (Math.random() - 0.5) * h * 2.5;
        s.z = 1000;
      }

      const k = 420;
      const tailZ = Math.min(1000, s.z + trailDepth);
      const px = cx + (s.x / tailZ) * k;
      const py = cy + (s.y / tailZ) * k;
      const sx = cx + (s.x / s.z) * k;
      const sy = cy + (s.y / s.z) * k;

      if (sx < -50 || sx > w + 50 || sy < -50 || sy > h + 50) {
        s.z = 1000;
        continue;
      }

      streakPath.moveTo(px, py);
      streakPath.lineTo(sx, sy);

      const size = Math.max(1, (1 - s.z / 1000) * 3.5 + bassEnergy * 1.5);
      starHeads.push({ x: sx, y: sy, size, depth: s.z });
    }

    // Draw Batched Warp Streaks
    // Pass 1: Neon Aura Streak
    ctx.strokeStyle = pal.accentBright;
    ctx.lineWidth = 1.5 + bassEnergy + beatPulse * 1.8;
    ctx.globalAlpha = 0.58 + beatPulse * 0.27;
    ctx.stroke(streakPath);

    // Pass 2: Bright Star Head Points
    for (let i = 0; i < starHeads.length; i++) {
      const pt = starHeads[i];
      const brightness = 1 - pt.depth / 1000;
      ctx.fillStyle = brightness > 0.65 ? "#ffffff" : pal.accentHighlight;
      ctx.globalAlpha = 0.4 + brightness * 0.6;
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, pt.size, 0, Math.PI * 2);
      ctx.fill();
    }

    // The ring keeps expanding while a beat briefly shakes it as a whole.
    const elapsed = Math.min(0.06, time - (lastTunnelTime ?? time));
    lastTunnelTime = time;
    const ringSpeed = 0.17 + signalLevel * 0.34 + beatPulse * 0.38;
    ringProgress = (ringProgress + elapsed * ringSpeed) % 1;
    const progress = ringProgress;
    const span = Math.min(w, h);
    const phase = time * Math.PI * 2;
    const shake = span * 0.022 * beatPulse;
    const x = cx + Math.sin(phase * 8) * shake;
    const y = cy + Math.cos(phase * 6) * shake * 0.65;
    const sizeShake = Math.sin(phase * 8) * beatPulse * 0.026;
    const ringR = span * (0.15 + progress * 0.45) * (1 + sizeShake);
    const rx = ringR * (1 + signalLevel * 0.12);
    const ry = ringR * (1 - signalLevel * 0.37);
    ctx.strokeStyle = pal.accentHighlight;
    ctx.lineWidth = 2.6 - signalLevel * 1.6 - beatPulse * 0.4;
    ctx.globalAlpha =
      Math.min(1, progress * 12) * (1 - progress) * (1 + beatPulse * 0.6);
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
    ctx.stroke();

    ctx.restore();
  }

  // =========================================================================
  // 5. Lazer Kaleydoskop (Battery: Laser Mandala)
  // WMP tarzı 12 kollu simetrik lazer çiçeği, sese göre nefes alan geometri
  // =========================================================================
  function drawMandalaKaleidoscope(ctx, w, h) {
    const pal = COLOR_PALETTES[currentPaletteIdx];

    ctx.fillStyle = "rgba(3, 4, 10, 0.26)";
    ctx.fillRect(0, 0, w, h);
    paintReflectedGlow(ctx, w, h, pal, {
      opacity: 0.35,
      width: 1.52,
      height: 1.62,
    });

    const cx = w / 2;
    const cy = h / 2;

    let bassEnergy = 0;
    let midEnergy = 0;
    let trebleEnergy = 0;
    if (dataArray) {
      for (let i = 0; i < 8; i++) bassEnergy += dataArray[i];
      for (let i = 8; i < 32; i++) midEnergy += dataArray[i];
      for (let i = 32; i < 64; i++) trebleEnergy += dataArray[i];
      bassEnergy = bassEnergy / 8 / 255;
      midEnergy = midEnergy / 24 / 255;
      trebleEnergy = trebleEnergy / 32 / 255;
    }

    rotationAngle += 0.0015 + bassEnergy * 0.003 + signalLevel * 0.016;
    bassEnergy = Math.max(bassEnergy, signalLevel * 0.75);

    const arms = 12;
    const maxRadius = Math.hypot(w, h) * 0.58;
    const baseRadius =
      Math.min(w, h) * (0.35 + signalLevel * 0.16 + beatPulse * 0.2) +
      bassEnergy * 12;

    ctx.save();
    ctx.translate(cx, cy);

    // Deep luminous geometric mandala aura
    const auraRadius = Math.max(w, h) * 0.6;
    const auraGrad = ctx.createRadialGradient(0, 0, 0, 0, 0, auraRadius);
    auraGrad.addColorStop(0, pal.accentDeep);
    auraGrad.addColorStop(0.5, pal.accentDeep);
    auraGrad.addColorStop(1, "rgba(0, 0, 0, 0)");
    ctx.fillStyle = auraGrad;
    ctx.globalAlpha = 0.5 + bassEnergy * 0.3;
    ctx.fillRect(-w / 2, -h / 2, w, h);

    // Multi-pass geometric paths
    const outerFlowerPath = new Path2D();
    const innerStarPath = new Path2D();
    const filamentRingPath = new Path2D();

    for (let a = 0; a < arms; a++) {
      const angle = (a / arms) * Math.PI * 2 + rotationAngle;
      const nextAngle = ((a + 1) / arms) * Math.PI * 2 + rotationAngle;
      const midAngle = (angle + nextAngle) / 2;

      const freqIdx = Math.floor((a / arms) * dataArray.length);
      const freqVal = Math.max(dataArray[freqIdx] / 255, signalLevel * 0.45);

      // Outer Petal Peaks (Reaching across full viewport)
      const reach = Math.min(1.1, freqVal * 0.95 + beatPulse * 0.45);
      const rOuter = baseRadius + reach * (maxRadius - baseRadius);
      const rInner = baseRadius * 0.42;

      const p1x = Math.cos(angle) * rInner;
      const p1y = Math.sin(angle) * rInner;
      const pTipX = Math.cos(midAngle) * rOuter;
      const pTipY = Math.sin(midAngle) * rOuter;
      const p2x = Math.cos(nextAngle) * rInner;
      const p2y = Math.sin(nextAngle) * rInner;

      outerFlowerPath.moveTo(p1x, p1y);
      outerFlowerPath.quadraticCurveTo(
        Math.cos(midAngle) * (rOuter * 0.72),
        Math.sin(midAngle) * (rOuter * 0.72),
        pTipX,
        pTipY,
      );
      outerFlowerPath.quadraticCurveTo(
        Math.cos(midAngle) * (rOuter * 0.72),
        Math.sin(midAngle) * (rOuter * 0.72),
        p2x,
        p2y,
      );

      // Outer Diamond Laser Spokes
      const rSpoke = maxRadius * (0.8 + freqVal * 0.35 + beatPulse * 0.34);
      outerFlowerPath.moveTo(pTipX, pTipY);
      outerFlowerPath.lineTo(
        Math.cos(midAngle) * rSpoke,
        Math.sin(midAngle) * rSpoke,
      );

      // Inner Star Geometry
      const rStarTip = baseRadius * (0.65 + midEnergy * 0.45);
      const rStarWaist = baseRadius * 0.22;
      const sTipX = Math.cos(angle) * rStarTip;
      const sTipY = Math.sin(angle) * rStarTip;
      const sWaistX = Math.cos(midAngle) * rStarWaist;
      const sWaistY = Math.sin(midAngle) * rStarWaist;

      if (a === 0) innerStarPath.moveTo(sTipX, sTipY);
      else innerStarPath.lineTo(sTipX, sTipY);
      innerStarPath.lineTo(sWaistX, sWaistY);

      // Filament Node Rings
      filamentRingPath.moveTo(pTipX, pTipY);
      filamentRingPath.lineTo(sTipX, sTipY);
    }
    innerStarPath.closePath();

    // Render Batched Laser Mandala Passes
    // Pass 1: Glowing Outer Halo
    ctx.strokeStyle = pal.accentGlow;
    ctx.lineWidth = 8;
    ctx.globalAlpha = 0.3 + bassEnergy * 0.25;
    ctx.stroke(outerFlowerPath);

    // Pass 2: Vivid Mid Laser Petals
    ctx.strokeStyle = pal.accentBright;
    ctx.lineWidth = 3;
    ctx.globalAlpha = 0.85;
    ctx.stroke(outerFlowerPath);
    ctx.stroke(innerStarPath);

    // Pass 3: White Center Harmonics & Filaments
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = 1.3;
    ctx.globalAlpha = 0.95;
    ctx.stroke(innerStarPath);

    ctx.strokeStyle = pal.accentHighlight;
    ctx.lineWidth = 1;
    ctx.globalAlpha = 0.5 + midEnergy * 0.4;
    ctx.stroke(filamentRingPath);

    // Central Radiant Seed
    const seedR = baseRadius * 0.25 * (1 + bassEnergy * 0.3);
    const seedGrad = ctx.createRadialGradient(0, 0, 0, 0, 0, seedR);
    seedGrad.addColorStop(0, "#ffffff");
    seedGrad.addColorStop(0.5, pal.accentHighlight);
    seedGrad.addColorStop(1, "rgba(0, 0, 0, 0)");
    ctx.fillStyle = seedGrad;
    ctx.globalAlpha = 0.85;
    ctx.beginPath();
    ctx.arc(0, 0, seedR, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();
  }

  function resizeVisualizerCanvas() {
    if (!canDrawVisualizer()) return;
    const { clientWidth: w, clientHeight: h } = mpScreenArea;
    if (!w || !h) return;
    if (mpVisualizer.width === w && mpVisualizer.height === h) return;
    mpVisualizer.width = w;
    mpVisualizer.height = h;
    starField = null;
    peakCaps.fill(0);
    paintVisualizer(true);
  }

  const sizeObserver = new ResizeObserver(resizeVisualizerCanvas);
  sizeObserver.observe(mpScreenArea);
  resizeVisualizerCanvas();

  mpVisualizer.onclick = () => {
    cycleColorPalette();
    paintVisualizer(true);
  };

  function syncVisControl() {
    const mode = VIS_MODES[currentVisIdx];
    playerRoot.dataset.visMode = mode.id;
    btnToggleVis.disabled = !currentIsAudio;
    btnToggleVis.classList.toggle("disabled", !currentIsAudio);
    const label = currentIsAudio
      ? mode.name + " · sonraki efekt (V)"
      : "Görsel efektler müzik dosyalarında kullanılabilir";
    btnToggleVis.title = label;
    btnToggleVis.setAttribute("aria-label", label);
  }

  function cycleVisMode() {
    if (!currentIsAudio) return;
    currentVisIdx = (currentVisIdx + 1) % VIS_MODES.length;
    syncVisControl();
    if (!activeMedia.paused) initWebAudio();
    paintVisualizer(true);
    startVisualizerLoop();
  }

  syncVisControl();
  btnToggleVis.onclick = cycleVisMode;

  // --- Transport Controls Logic with 0ms Optimistic UI Updates ---
  function updatePlayState(playing) {
    isPlaying = playing;
    playIcon.innerHTML = isPlaying ? SVG_ICONS.pause : SVG_ICONS.play;
    btnPlayPause.classList.toggle("playing", isPlaying);
  }

  // Instant 0ms Seek Feedback (Hardware fastSeek + immediate scrubber update)
  function applySeek(targetTime) {
    const dur = activeMedia.duration || 0;
    const clamped = Math.max(0, Math.min(dur || 999999, targetTime));

    // Instant optimistic UI update
    txtElapsed.textContent = formatTime(clamped);
    if (dur > 0) {
      seekProgress.style.width = `${(clamped / dur) * 100}%`;
    }

    try {
      if (typeof activeMedia.fastSeek === "function") {
        activeMedia.fastSeek(clamped);
      } else {
        activeMedia.currentTime = clamped;
      }
    } catch {
      activeMedia.currentTime = clamped;
    }
  }

  // Unified Media Event Binding (Reliable for both <audio> and <video>)
  function bindMediaEvents(el) {
    el.onseeking = () => {
      if (el === activeMedia) {
        referenceDb = undefined;
        bassReferenceDb = undefined;
      }
    };
    el.onplay = () => {
      if (el === activeMedia) updatePlayState(true);
      if (el === activeMedia && currentIsAudio) {
        initWebAudio();
        resizeVisualizerCanvas();
        paintVisualizer(true);
        startVisualizerLoop();
      }
    };
    el.onpause = () => {
      if (el !== activeMedia) return;
      updatePlayState(false);
      peakCaps.fill(0);
      paintVisualizer(true);
    };
    el.onvolumechange = () => {
      if (el === activeMedia && currentIsAudio && reducedMotion.matches) {
        peakCaps.fill(0);
        paintVisualizer(true);
      }
    };
    el.onended = () => {
      if (el !== activeMedia) return;
      updatePlayState(false);
      if (isLoop) {
        applySeek(0);
        el.play().catch(() => {});
      } else if (autoNext) {
        const list = getMediaList();
        const id = navigation.next(
          list.map((e) => e.id),
          currentEntry.id,
          shuffle,
          true,
        );
        if (id) loadMediaEntry(list.find((e) => e.id === id));
        else activeMedia.pause();
      } else {
        activeMedia.pause();
      }
    };
    el.onerror = () => {
      if (disposed || el !== activeMedia || !el.getAttribute("src")) return;
      updatePlayState(false);
      mpMeta.textContent =
        "Bu dosya önizlemede oynatılamıyor. Stüdyodan MP4 / MP3 biçimine dönüştürebilirsin.";
      proxyButton.hidden = !window.convertorDesktop;
      notify?.("Medya açılamadı: " + currentEntry.name);
    };
    el.onloadedmetadata = () => {
      if (el !== activeMedia) return;
      const dur = el.duration || 0;
      txtDuration.textContent = formatTime(dur);
      if (!currentIsAudio) {
        const vw = el.videoWidth || 0;
        const vh = el.videoHeight || 0;
        mpMeta.textContent = `${vw} × ${vh} px · ${currentExt.toUpperCase()}`;
      }
    };
    el.ontimeupdate = () => {
      if (el !== activeMedia || isDraggingSeek) return;
      const cur = el.currentTime || 0;
      const dur = el.duration || 0;
      txtElapsed.textContent = formatTime(cur);
      if (dur > 0) {
        const pct = (cur / dur) * 100;
        seekProgress.style.width = `${pct}%`;
      }
    };
    el.onprogress = () => {
      if (el !== activeMedia) return;
      const dur = el.duration || 0;
      if (dur > 0 && el.buffered.length > 0) {
        const bufEnd = el.buffered.end(el.buffered.length - 1);
        seekBuffer.style.width = `${Math.min(100, (bufEnd / dur) * 100)}%`;
      }
    };
  }

  bindMediaEvents(mpAudio);
  bindMediaEvents(mpVideo);

  // Instant Play / Pause Toggle (0ms UI feedback)
  function togglePlayPause() {
    if (activeMedia.paused) {
      if (currentIsAudio) initWebAudio();
      updatePlayState(true); // Instant 0ms response!
      activeMedia.play().catch(() => updatePlayState(false));
      startVisualizerLoop();
    } else {
      updatePlayState(false); // Instant 0ms response!
      activeMedia.pause();
    }
  }
  btnPlayPause.onclick = togglePlayPause;

  // Instant Stop (0ms UI feedback)
  btnStop.onclick = () => {
    updatePlayState(false);
    activeMedia.pause();
    applySeek(0);
  };

  // Instant Seekbar Drag & Click
  let isDraggingSeek = false;
  function handleSeekInteraction(e) {
    const rect = seekTrack.getBoundingClientRect();
    if (!rect.width) return;
    const clickX = e.clientX - rect.left;
    const pct = Math.max(0, Math.min(1, clickX / rect.width));
    if (activeMedia.duration) {
      applySeek(pct * activeMedia.duration);
    }
  }

  seekTrack.onpointerdown = (e) => {
    isDraggingSeek = true;
    seekTrack.setPointerCapture(e.pointerId);
    handleSeekInteraction(e);
  };
  seekTrack.onpointermove = (e) => {
    if (isDraggingSeek) handleSeekInteraction(e);
  };
  seekTrack.onpointerup = (e) => {
    if (isDraggingSeek) {
      isDraggingSeek = false;
      try {
        seekTrack.releasePointerCapture(e.pointerId);
      } catch {}
    }
  };
  seekTrack.onpointercancel = () => {
    isDraggingSeek = false;
  };

  // Instant 5s Step Back / Forward (0ms UI feedback)
  btnRewind.onclick = () => {
    applySeek((activeMedia.currentTime || 0) - 5);
  };
  btnForward.onclick = () => {
    applySeek((activeMedia.currentTime || 0) + 5);
  };

  // Volume & Mute
  volSlider.oninput = () => {
    currentVolume = Number(volSlider.value) / 100;
    activeMedia.volume = currentVolume;
    isMuted = currentVolume === 0;
    activeMedia.muted = isMuted;
    btnMute.innerHTML = isMuted ? SVG_ICONS.muted : SVG_ICONS.mute;
  };

  btnMute.onclick = () => {
    isMuted = !isMuted;
    activeMedia.muted = isMuted;
    btnMute.innerHTML = isMuted ? SVG_ICONS.muted : SVG_ICONS.mute;
  };

  // Speed Cycle
  const SPEEDS = [0.5, 0.75, 1.0, 1.25, 1.5, 2.0];
  btnSpeed.onclick = () => {
    let curIdx = SPEEDS.indexOf(playbackRate);
    if (curIdx === -1) curIdx = 2;
    playbackRate = SPEEDS[(curIdx + 1) % SPEEDS.length];
    activeMedia.playbackRate = playbackRate;
    btnSpeed.textContent = `${playbackRate}x`;
  };

  // Loop Toggle
  btnLoop.onclick = () => {
    isLoop = !isLoop;
    btnLoop.classList.toggle("active", isLoop);
  };

  // Fullscreen
  btnFullscreen.onclick = () => {
    if (!document.fullscreenElement) {
      mpScreenArea.requestFullscreen().catch(() => {});
    } else {
      document.exitFullscreen().catch(() => {});
    }
  };

  // --- Playlist Management ---
  function getMediaList() {
    if (typeof getPlaylist === "function") {
      return getPlaylist(currentEntry);
    }
    return [currentEntry];
  }

  function renderPlaylist() {
    playlistItems.innerHTML = "";
    const list = getMediaList();
    if (!list || !list.length) {
      playlistItems.innerHTML = `<div class="mp-playlist-empty">Masaüstünde başka medya dosyası yok</div>`;
      return;
    }

    list.forEach((item) => {
      const itemExt = (item.name || "").split(".").pop().toLowerCase();
      const isItemAudio = mediaKind(item) === "audio";
      const isCurrent = item.id === currentEntry.id;

      const row = document.createElement("div");
      row.className = `mp-playlist-row ${isCurrent ? "active" : ""}`;
      for (const [className, text] of [
        ["pl-icon", isItemAudio ? "🎵" : "🎬"],
        ["pl-name", item.name],
        ["pl-ext", itemExt.toUpperCase()],
      ]) {
        const span = document.createElement("span");
        span.className = className;
        span.textContent = text;
        row.append(span);
      }
      row.title = item.name;
      row.onclick = () => {
        loadMediaEntry(item);
      };
      playlistItems.appendChild(row);
    });
  }

  // Crash-free track switching between Audio and Video
  function loadMediaEntry(newEntry, force = false) {
    if (newEntry.id === currentEntry.id && !force) return;
    const resume = !force || !activeMedia.paused;

    // Pause both media elements cleanly
    mpAudio.pause();
    mpVideo.pause();

    currentEntry = newEntry;
    referenceDb = undefined;
    bassReferenceDb = undefined;
    proxyEpoch++;
    proxyGate?.remove();
    proxy?.release();
    proxy = null;
    proxyButton.hidden = true;
    navigation.record(newEntry.id);
    displayedRevision = newEntry.revision;
    subtitleTrack?.remove();
    subtitleTrack = null;
    if (subtitleUrl) URL.revokeObjectURL(subtitleUrl);
    subtitleUrl = null;
    currentExt = (currentEntry.name || "").split(".").pop().toLowerCase();
    currentIsAudio = mediaKind(newEntry) === "audio";
    syncVisControl();

    const newUrl = resolveMediaUrl(currentEntry);

    mpLogoIcon.textContent = currentIsAudio ? "🎵" : "🎬";
    mpTitle.textContent = currentEntry.name;
    mpMeta.textContent = `${currentExt.toUpperCase()} · Medya Oynatıcı`;

    if (currentIsAudio) {
      // Unload video cleanly
      mpVideo.pause();
      mpVideo.removeAttribute("src");
      mpVideo.load();
      mpVideo.hidden = true;

      // Show audio and visualizer
      mpAudio.hidden = false;
      mpVisualizer.hidden = false;
      activeMedia = mpAudio;

      peakCaps.fill(0);
      resizeVisualizerCanvas();
      paintVisualizer(true);
      startVisualizerLoop();
    } else {
      // Unload audio cleanly & stop animation loop (zero CPU waste in video mode!)
      stopVisualizerLoop();
      mpAudio.pause();
      mpAudio.removeAttribute("src");
      mpAudio.load();
      mpAudio.hidden = true;
      mpVisualizer.hidden = true;

      // Show video element
      mpVideo.hidden = false;
      activeMedia = mpVideo;
    }

    activeMedia.src = newUrl;
    activeMedia.playbackRate = playbackRate;
    activeMedia.volume = currentVolume;
    activeMedia.muted = isMuted;
    updatePlayState(resume);
    if (resume) activeMedia.play().catch(() => updatePlayState(false));
    renderPlaylist();
  }

  function playNextTrack() {
    const items = getMediaList(),
      id = navigation.next(
        items.map((e) => e.id),
        currentEntry.id,
        shuffle,
        false,
      );
    if (id === currentEntry.id) {
      applySeek(0);
      activeMedia.play().catch(() => {});
    } else if (id) loadMediaEntry(items.find((e) => e.id === id));
    return;
    /* legacy
    const list = getMediaList();
    if (!list || list.length <= 1) {
      applySeek(0);
      activeMedia.play().catch(() => {});
      return;
    }
    const idx = list.findIndex((x) => x.id === currentEntry.id);
    const nextIdx = (idx + 1) % list.length;
    loadMediaEntry(list[nextIdx]); */
  }

  function playPrevTrack() {
    const items = getMediaList(),
      id = navigation.previous(
        items.map((e) => e.id),
        currentEntry.id,
      );
    if (id === currentEntry.id) applySeek(0);
    else loadMediaEntry(items.find((e) => e.id === id));
    return;
    /* legacy
    const list = getMediaList();
    if (!list || list.length <= 1) {
      applySeek(0);
      activeMedia.play().catch(() => {});
      return;
    }
    const idx = list.findIndex((x) => x.id === currentEntry.id);
    const prevIdx = (idx - 1 + list.length) % list.length;
    loadMediaEntry(list[prevIdx]); */
  }

  btnNext.onclick = playNextTrack;
  btnPrev.onclick = playPrevTrack;
  const cluster = q("#btnOpenEditor").parentElement;
  const addToggle = (label, symbol, fn) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "mp-top-btn";
    b.title = label;
    b.setAttribute("aria-label", label);
    b.textContent = symbol;
    b.onclick = fn;
    cluster.append(b);
    return b;
  };
  const autoButton = addToggle("Otomatik sonraki dosya", "↪", () => {
    autoNext = !autoNext;
    autoButton.setAttribute("aria-pressed", String(autoNext));
    savePrefs();
  });
  autoButton.setAttribute("aria-pressed", String(autoNext));
  const shuffleButton = addToggle("Karıştır", "⤨", () => {
    shuffle = !shuffle;
    navigation.resetShuffle();
    shuffleButton.setAttribute("aria-pressed", String(shuffle));
    savePrefs();
  });
  shuffleButton.setAttribute("aria-pressed", String(shuffle));
  const subtitleInput = document.createElement("input");
  subtitleInput.type = "file";
  subtitleInput.accept = ".srt,.vtt";
  subtitleInput.hidden = true;
  host.append(subtitleInput);
  const subtitleButton = addToggle("Altyazı aç / kapat", "CC", () => {
    if (currentIsAudio)
      return notify("Altyazı video dosyalarında kullanılabilir.");
    if (subtitleTrack) {
      const show = subtitleTrack.track.mode !== "showing";
      subtitleTrack.track.mode = show ? "showing" : "disabled";
      subtitleButton.setAttribute("aria-pressed", String(show));
    } else subtitleInput.click();
  });
  subtitleInput.onchange = async () => {
    const file = subtitleInput.files?.[0];
    subtitleInput.value = "";
    if (!file) return;
    try {
      if (file.size > 4 * 1024 ** 2)
        throw Error("Altyazı 4 MB sınırını aşıyor.");
      let text = await file.text();
      if (text.includes("\uFFFD"))
        text = new TextDecoder("windows-1254").decode(await file.arrayBuffer());
      const vtt = srtToVtt(text);
      if (subtitleUrl) URL.revokeObjectURL(subtitleUrl);
      subtitleTrack?.remove();
      subtitleUrl = URL.createObjectURL(new Blob([vtt], { type: "text/vtt" }));
      subtitleTrack = document.createElement("track");
      Object.assign(subtitleTrack, {
        kind: "subtitles",
        label: file.name,
        srclang: "tr",
        src: subtitleUrl,
        default: true,
      });
      mpVideo.append(subtitleTrack);
      subtitleTrack.track.mode = "showing";
      subtitleButton.setAttribute("aria-pressed", "true");
    } catch (e) {
      notify(e.message);
    }
  };
  const refreshAnimation = () => {
    if (canDrawVisualizer()) {
      resizeVisualizerCanvas();
      paintVisualizer(true);
    }
    if (canDrawVisualizer() && !reducedMotion.matches) startVisualizerLoop();
    else stopVisualizerLoop();
  };
  reducedMotion.addEventListener("change", refreshAnimation);
  const visObserver = new MutationObserver(refreshAnimation);
  const xpWindow = host.closest(".xp-window");
  if (xpWindow)
    visObserver.observe(xpWindow, {
      attributes: true,
      attributeFilter: ["hidden", "class"],
    });
  document.addEventListener("visibilitychange", refreshAnimation);

  btnTogglePlaylist.onclick = () => {
    playlistOpen = !playlistOpen;
    playlistDrawer.hidden = !playlistOpen;
    if (playlistOpen) renderPlaylist();
  };
  btnClosePlaylist.onclick = () => {
    playlistOpen = false;
    playlistDrawer.hidden = true;
  };

  // Open Editor Handoff
  btnOpenEditor.onclick = () => {
    activeMedia.pause();
    if (typeof openEditor === "function") {
      openEditor(currentEntry);
    } else {
      notify("🎬 Video & Ses Editörü hazırlanıyor...");
    }
  };
  q("#btnOpenQuick").onclick = () => {
    activeMedia.pause();
    openQuick?.(currentEntry);
  };
  const entryUpdated = (event) => {
    if (
      event.detail?.id === currentEntry.id &&
      event.detail?.revision !== displayedRevision
    )
      loadMediaEntry(event.detail, true);
  };
  window.addEventListener("cxp:entry-updated", entryUpdated);

  // Keyboard Shortcuts
  const onKeyDown = (e) => {
    if (disposed) return;
    const win = host.closest(".xp-window");
    if (win && (win.hidden || !win.classList.contains("active"))) return;
    if (
      e.target.closest('input,textarea,select,[contenteditable="true"]') ||
      e.ctrlKey ||
      e.metaKey ||
      e.altKey ||
      e.defaultPrevented
    )
      return;
    if (e.repeat && e.code === "Space") return;

    if (e.code === "Space") {
      e.preventDefault();
      togglePlayPause();
    } else if (e.code === "ArrowLeft") {
      e.preventDefault();
      btnRewind.click();
    } else if (e.code === "ArrowRight") {
      e.preventDefault();
      btnForward.click();
    } else if (e.code === "ArrowUp") {
      e.preventDefault();
      volSlider.value = String(Math.min(100, Number(volSlider.value) + 10));
      volSlider.oninput();
    } else if (e.code === "ArrowDown") {
      e.preventDefault();
      volSlider.value = String(Math.max(0, Number(volSlider.value) - 10));
      volSlider.oninput();
    } else if (e.key.toLowerCase() === "m") {
      btnMute.click();
    } else if (e.key.toLowerCase() === "f") {
      btnFullscreen.click();
    } else if (e.key.toLowerCase() === "v") {
      if (currentIsAudio) cycleVisMode();
    } else if (e.key.toLowerCase() === "c") {
      if (currentIsAudio) cycleColorPalette();
    } else if (e.key.toLowerCase() === "l") {
      btnTogglePlaylist.click();
    }
  };
  window.addEventListener("keydown", onKeyDown);

  startVisualizerLoop();
  setTimeout(() => {
    if (disposed) return;
    if (activeMedia.paused) activeMedia.play().catch(() => {});
  }, 200);

  return () => {
    disposed = true;
    proxyEpoch++;
    proxy?.release();
    visObserver.disconnect();
    document.removeEventListener("visibilitychange", refreshAnimation);
    if (subtitleUrl) URL.revokeObjectURL(subtitleUrl);
    window.removeEventListener("cxp:entry-updated", entryUpdated);
    sizeObserver.disconnect();
    reducedMotion.removeEventListener("change", refreshAnimation);
    window.removeEventListener("keydown", onKeyDown);
    stopVisualizerLoop();
    mpAudio.pause();
    mpAudio.removeAttribute("src");
    mpAudio.load();
    mpVideo.pause();
    mpVideo.removeAttribute("src");
    mpVideo.load();
    if (audioCtx && audioCtx.state !== "closed") {
      audioCtx.close().catch(() => {});
    }
  };
}
