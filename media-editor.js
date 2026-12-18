// MyFileDesktop — bounded timeline editing, local export and reversible project edits.
import {
  createTimelineProject,
  addAudioTrack,
  removeAudioTrack,
  addClip,
  addStudioClip,
  separateProjectAudio,
  splitClip,
  trimClipStart,
  trimClipEnd,
  moveClip,
  deleteClip,
  detachAudioFromVideo,
  setClipVolume,
  setClipSpeed,
  getClip,
  getClipTimelineDuration,
  getProjectDuration,
  getContentDuration,
  getTimelineCanvasDuration,
  findSnapTime,
  findSnapDetails,
  timeToPixel,
  pixelToTime,
  getTrack,
} from "./media-timeline-engine.js";

// Clean, razor-sharp SVG vector icon dictionary (Zero emojis)
const SVG_ICONS = {
  arrowLeft: `<svg viewBox="0 0 24 24" width="8" height="8" fill="currentColor"><polygon points="16,4 6,12 16,20"/></svg>`,
  arrowRight: `<svg viewBox="0 0 24 24" width="8" height="8" fill="currentColor"><polygon points="8,4 18,12 8,20"/></svg>`,
  split: `<svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor"><path d="M19 3H5c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h14c1.1 0 2-.9 2-2V5c0-1.1-.9-2-2-2zm-7 15l-3-3h6l-3 3zm3-7H9V7l3 3 3-3v4z"/></svg>`,
  setIn: `<svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor"><path d="M5 4h3v16H5V4zm6 8l8-6v12l-8-6z"/></svg>`,
  setOut: `<svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor"><path d="M16 4h3v16h-3V4zm-3 8L5 6v12l8-6z"/></svg>`,
  delete: `<svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor"><path d="M6 19c0 1.1.9 2 2 2h8c1.1 0 2-.9 2-2V7H6v12zM19 4h-3.5l-1-1h-5l-1 1H5v2h14V4z"/></svg>`,
  detach: `<svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor"><path d="M3 9v6h4l5 5V4L7 9H3zm13.5 3c0-1.77-1.02-3.29-2.5-4.03v8.05c1.48-.73 2.5-2.25 2.5-4.02zM14 3.23v2.06c2.89.86 5 3.54 5 6.71s-2.11 5.85-5 6.71v2.06c4.01-.91 7-4.49 7-8.77s-2.99-7.86-7-8.77z"/></svg>`,
  addTrack: `<svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor"><path d="M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6v2z"/></svg>`,
  snap: `<svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor"><path d="M8 3v6a4 4 0 0 0 8 0V3h3v6a7 7 0 0 1-14 0V3h3zm-1 0h2v3H7V3zm10 0h-2v3h2V3z"/></svg>`,
  zoomIn: `<svg viewBox="0 0 24 24" width="13" height="13" fill="currentColor"><path d="M15.5 14h-.79l-.28-.27A6.471 6.471 0 0 0 16 9.5 6.5 6.5 0 1 0 9.5 16c1.61 0 3.09-.59 4.23-1.57l.27.28v.79l5 4.99L20.49 19l-4.99-5zm-6 0C7.01 14 5 11.99 5 9.5S7.01 5 9.5 5 14 7.01 14 9.5 11.99 14 9.5 14zm.5-7h-1v2h-2v1h2v2h1v-2h2V9h-2V7z"/></svg>`,
  zoomOut: `<svg viewBox="0 0 24 24" width="13" height="13" fill="currentColor"><path d="M15.5 14h-.79l-.28-.27A6.471 6.471 0 0 0 16 9.5 6.5 6.5 0 1 0 9.5 16c1.61 0 3.09-.59 4.23-1.57l.27.28v.79l5 4.99L20.49 19l-4.99-5zm-6 0C7.01 14 5 11.99 5 9.5S7.01 5 9.5 5 14 7.01 14 9.5 11.99 14 9.5 14zM7 9h5v1H7V9z"/></svg>`,
  export: `<svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor"><path d="M19 12v7H5v-7H3v7c0 1.1.9 2 2 2h14c1.1 0 2-.9 2-2v-7h-2zm-6 .67l2.59-2.58L17 11.5l-5 5-5-5 1.41-1.41L11 12.67V3h2v9.67z"/></svg>`,
  play: `<svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor"><polygon points="6,4 20,12 6,20"/></svg>`,
  pause: `<svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor"><rect x="5" y="4" width="4" height="16" rx="1"/><rect x="15" y="4" width="4" height="16" rx="1"/></svg>`,
  stepBack: `<svg viewBox="0 0 24 24" width="12" height="12" fill="currentColor"><polygon points="18,5 18,19 7,12"/><rect x="4" y="5" width="2.5" height="14"/></svg>`,
  stepFwd: `<svg viewBox="0 0 24 24" width="12" height="12" fill="currentColor"><polygon points="6,5 6,19 17,12"/><rect x="17.5" y="5" width="2.5" height="14"/></svg>`,
  jumpStart: `<svg viewBox="0 0 24 24" width="13" height="13" fill="currentColor"><polygon points="12,5 12,19 3,12"/><polygon points="21,5 21,19 12,12"/><rect x="2" y="5" width="2" height="14"/></svg>`,
  jumpEnd: `<svg viewBox="0 0 24 24" width="13" height="13" fill="currentColor"><polygon points="3,5 3,19 12,12"/><polygon points="12,5 12,19 21,12"/><rect x="20" y="5" width="2" height="14"/></svg>`,
  binVideo: `<svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor"><path d="M18 4l2 4h-3l-2-4h-2l2 4h-3l-2-4H8l2 4H7L5 4H4c-1.1 0-1.99.9-1.99 2L2 18c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V4h-4z"/></svg>`,
  binAudio: `<svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor"><path d="M12 3v10.55c-.59-.34-1.27-.55-2-.55-2.21 0-4 1.79-4 4s1.79 4 4 4 4-1.79 4-4V7h4V3h-6z"/></svg>`,
  plus: `<svg viewBox="0 0 24 24" width="11" height="11" fill="currentColor"><path d="M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6v2z"/></svg>`,
  speaker: `<svg viewBox="0 0 24 24" width="12" height="12" fill="currentColor"><path d="M3 9v6h4l5 5V4L7 9H3z"/></svg>`,
  speakerMute: `<svg viewBox="0 0 24 24" width="12" height="12" fill="currentColor"><path d="M16.5 12c0-1.77-1.02-3.29-2.5-4.03v2.21l2.45 2.45c.03-.2.05-.41.05-.63zm2.5 0c0 .94-.2 1.82-.54 2.64l1.51 1.51C20.63 14.91 21 13.5 21 12c0-4.28-2.99-7.86-7-8.77v2.06c2.89.86 5 3.54 5 6.71zM4.27 3L3 4.27l4.73 4.73H3v6h4l5 5v-6.73l4.25 4.25c-.67.52-1.42.93-2.25 1.18v2.06c1.38-.31 2.63-.95 3.69-1.81L19.73 21 21 19.73l-9-9L4.27 3zM12 4L9.91 6.09 12 8.18V4z"/></svg>`,
  cut: `<svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor"><path d="M9.64 7.64c.23-.5.36-1.05.36-1.64 0-2.21-1.79-4-4-4S2 3.79 2 6s1.79 4 4 4c.59 0 1.14-.13 1.64-.36L10 12l-2.36 2.36C7.14 14.13 6.59 14 6 14c-2.21 0-4 1.79-4 4s1.79 4 4 4 4-1.79 4-4c0-.59-.13-1.14-.36-1.64L12 14l7 7h3v-1L9.64 7.64zM6 8c-1.1 0-2-.9-2-2s.9-2 2-2 2 .9 2 2-.9 2-2 2zm0 12c-1.1 0-2-.9-2-2s.9-2 2-2 2 .9 2 2-.9 2-2 2zm6-7.5c-.28 0-.5-.22-.5-.5s.22-.5.5-.5.5.22.5.5-.22.5-.5.5zM19 3l-6 6 2 2 7-7V3h-3z"/></svg>`,
  copy: `<svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor"><path d="M16 1H4c-1.1 0-2 .9-2 2v14h2V3h12V1zm3 4H8c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h11c1.1 0 2-.9 2-2V7c0-1.1-.9-2-2-2zm0 16H8V7h11v14z"/></svg>`,
  paste: `<svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor"><path d="M19 2h-4.18C14.4 0.84 13.3 0 12 0c-1.3 0-2.4.84-2.82 2H5c-1.1 0-2 .9-2 2v16c0 1.1.9 2 2 2h14c1.1 0 2-.9 2-2V4c0-1.1-.9-2-2-2zm-7 0c.55 0 1 .45 1 1s-.45 1-1 1-1-.45-1-1 .45-1 1-1zm7 18H5V4h2v3h10V4h2v16z"/></svg>`,
  duplicate: `<svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor"><path d="M15 1H3c-1.1 0-2 .9-2 2v13h2V3h12V1zm4 4H7c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h12c1.1 0 2-.9 2-2V7c0-1.1-.9-2-2-2zm0 16H7V7h12v14z"/></svg>`,
  mic: `<svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor"><path d="M12 14c1.66 0 3-1.34 3-3V5c0-1.66-1.34-3-3-3S9 3.34 9 5v6c0 1.66 1.34 3 3 3zm5-3c0 2.76-2.24 5-5 5s-5-2.24-5-5H5c0 3.53 2.61 6.43 6 6.92V21h2v-3.08c3.39-.49 6-3.39 6-6.92h-2z"/></svg>`,
  save: `<svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor"><path d="M17 3H5c-1.11 0-2 .9-2 2v14c0 1.1.89 2 2 2h14c1.1 0 2-.9 2-2V7l-4-4zm-5 16c-1.66 0-3-1.34-3-3s1.34-3 3-3 3 1.34 3 3-1.34 3-3 3zm3-10H5V5h10v4z"/></svg>`,
};

import {
  createTimelineHistory,
  pasteTimelineClip,
  serializeTimelineProject,
  validateTimelineProject,
  getAllTracks,
} from "./shared/media-timeline.js";
import { studioShortcut } from "./shared/media-shortcuts.js";
import { createStudioPreview } from "./studio-preview.js";
import { createStudioStorage } from "./studio-storage.js";
import { localizedText } from "./i18n.js";
import { missingComponent, mountComponentGate } from "./component-ui.js";
import { chooseDestination } from "./workspace-ui.js";
import { mediaKind } from "./shared/media-formats.js";

const escapeHTML = (value) =>
  String(value ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
let sharedClipboard = null;

export function formatTimecode(seconds) {
  const v = Math.max(0, Number(seconds) || 0),
    h = Math.floor(v / 3600),
    m = Math.floor(v / 60) % 60,
    s = Math.floor(v) % 60,
    cs = Math.floor(v * 100 + 0.001) % 100;
  return (
    (h ? String(h).padStart(2, "0") + ":" : "") +
    String(m).padStart(2, "0") +
    ":" +
    String(s).padStart(2, "0") +
    "." +
    String(cs).padStart(2, "0")
  );
}
export function resolveMediaUrl(e) {
  return (
    e.url || e.previewURL || (e.nativeId ? `cxp://app/asset/${e.nativeId}` : "")
  );
}
export async function probeMediaDuration(e) {
  if (e.duration > 0 && Number.isFinite(e.duration)) return e.duration;
  const native = globalThis.window?.convertorDesktop;
  if (native?.inspectMedia) {
    try {
      Object.assign(e, await native.inspectMedia(e.nativeId || e.id));
      return e.duration;
    } catch (error) {
      e.probeError = error.message;
      throw error;
    }
  }
  return new Promise((resolve, reject) => {
    const media = document.createElement("video");
    let settled = false;
    const finish = (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const d = media.duration;
      media.onloadedmetadata = media.onerror = null;
      media.removeAttribute("src");
      media.load();
      if (!err && Number.isFinite(d) && d > 0) {
        e.duration = d;
        resolve(d);
      } else
        reject(
          Error(
            e.probeError ||
              "Medya süresi okunamadı. Dosya bozuk veya biçim önizlemede desteklenmiyor.",
          ),
        );
    };
    const timer = setTimeout(() => finish(true), 8000);
    media.onloadedmetadata = () => finish(false);
    media.onerror = () => finish(true);
    media.preload = "metadata";
    media.src = resolveMediaUrl(e);
  });
}

export async function mountMediaEditor(
  host,
  initialEntry = null,
  services = {},
) {
  const native = globalThis.window?.convertorDesktop,
    notify = services.notify || (() => {});
  const project = createTimelineProject(
    initialEntry
      ? initialEntry.name.replace(/\.[^.]+$/, "") + " Projesi"
      : "Yeni Medya Projesi",
  );
  const history = createTimelineHistory();
  project.originId = initialEntry?.id || null;
  const projectStorage = createStudioStorage(
    native,
    () => services.getMediaFiles?.() || [],
  );
  let restoring = true,
    savePromise = null,
    queuedSave = null;
  let disposed = false,
    playing = false,
    raf = 0,
    lastTime = 0,
    selectedTrack = "V1",
    snap = true,
    dragCleanup = null,
    pendingIds = [],
    jobBusy = false,
    saving = false,
    opening = false;
  const waves = new Map(),
    ownedUrls = new Set();
  const signature = () => {
    const p = serializeTimelineProject(project);
    delete p.playhead;
    delete p.zoom;
    delete p.selectedClipId;
    return JSON.stringify(p);
  };
  let savedSignature = signature();
  const tool = (id, label, icon = "", title = label) =>
    `<button type="button" class="me-btn" id="${id}" title="${title}">${icon}<span>${label}</span></button>`;
  host.innerHTML = `<section class="xp-media-editor studio-v2" tabindex="0" aria-label="Medya Stüdyosu">
    <header class="studio-header"><div><strong class="me-studio-badge">MEDYA STÜDYOSU</strong><input id="studioName" class="studio-name" aria-label="Proje adı" value="${escapeHTML(project.name)}" maxlength="120"><span id="studioDirty" aria-live="polite"></span></div><div class="studio-file-tools">
      ${tool("btnAddMedia", "Dosya ekle", SVG_ICONS.plus)}${tool("btnOpenProj", "Projelerim", "", "Uygulamadaki projeler (Ctrl+O)")}${tool("btnSaveProj", "Kaydet", SVG_ICONS.save, "Uygulamaya kaydet (Ctrl+S)")}<button type="button" class="me-btn primary me-btn-export" id="btnExport" title="Dışa aktar (Ctrl+E)">${SVG_ICONS.export} Dışa aktar</button></div></header>
    <nav class="studio-edit-tools" aria-label="Klip araçları">
      ${tool("btnUndo", "Geri al", "↶", "Geri al (Ctrl+Z)")}${tool("btnRedo", "Yinele", "↷", "Yinele (Ctrl+Y / Ctrl+Shift+Z)")}
      ${tool("btnCutClip", "Kes", SVG_ICONS.cut, "Kes (Ctrl+X)")}${tool("btnCopyClip", "Kopyala", SVG_ICONS.copy, "Kopyala (Ctrl+C)")}${tool("btnPasteClip", "Yapıştır", SVG_ICONS.paste, "Oynatma kafasına yapıştır (Ctrl+V)")}
      ${tool("btnDuplicate", "Çoğalt", SVG_ICONS.duplicate, "Çoğalt (Ctrl+D)")}${tool("btnSplit", "Böl", SVG_ICONS.split, "Oynatma kafasından böl (S)")}${tool("btnDeleteClip", "Sil", SVG_ICONS.delete, "Sil (Delete)")}
      ${tool("btnDetachAudio", "Sesi ayır", SVG_ICONS.detach)}${tool("btnAddAudioTrack", "Ses kanalı", SVG_ICONS.addTrack)}${tool("btnInspector", "Klip ayarları")}
    </nav>
    <div class="me-stage-upper"><aside class="me-panel me-bin-panel"><div class="me-panel-header">Medya kutusu <span id="binCount"></span></div><div class="me-bin-list" id="binList"></div></aside>
      <div class="me-panel me-monitor-panel"><div class="me-monitor-screen-wrap"><video id="meMonitorVideo" class="me-monitor-video" preload="metadata" playsinline muted></video><div id="monitorEmpty" class="me-monitor-empty">Görüntü olmayan bölümler siyah olarak kaydedilir.</div></div>
        <div class="me-monitor-controls">${tool("btnJumpStart", "|◀", "", "Başa git (Home)")}${tool("btnStepBack", "◀", "", "Bir kare geri (Sol ok)")}${tool("btnPlayPause", "Oynat", SVG_ICONS.play, "Oynat / Duraklat (Space)")}${tool("btnStepFwd", "▶", "", "Bir kare ileri (Sağ ok)")}${tool("btnJumpEnd", "▶|", "", "Sona git (End)")}<span class="me-timecode-box"><span id="tcCurrent">00:00.00</span> / <span id="tcTotal">00:00.00</span></span></div>
      </div><aside class="me-panel me-inspector-panel"><div class="me-panel-header">Klip ayarları</div><div class="me-inspector-body" id="inspectorBody"></div></aside></div>
    <div class="studio-timeline-tools">${tool("btnToggleSnap", "Mıknatıs", SVG_ICONS.snap)}${tool("btnSetIn", "Giriş (I)")}${tool("btnSetOut", "Çıkış (O)")}${tool("btnClearRange", "Aralığı temizle")}<span id="studioRange"></span><div class="studio-zoom">${tool("btnZoomOut", "−")}<input id="zoomSlider" type="range" min="20" max="250" value="60" aria-label="Zaman çizelgesi yakınlaştırma">${tool("btnZoomIn", "+")}${tool("btnZoomFit", "Sığdır")}</div></div>
    <div class="me-stage-lower"><div class="me-timeline-wrapper"><div class="me-track-headers"><div class="me-ruler-header">KANALLAR</div><div id="headerStack"></div></div><div class="me-timeline-scroll" id="timelineScroll"><div class="me-ruler-bar" id="timeRuler"><div id="rulerMarks"></div></div><div class="me-lanes-body" id="lanesBody"></div><div class="me-playhead-line" id="playheadLine"><div class="me-playhead-head">▼</div></div></div></div></div>
    <section id="studioOutput" class="studio-output" hidden aria-live="polite"></section><footer class="studio-status"><span id="studioStatus" role="status">Klip seç → düzenle → dışa aktar</span><details><summary>Kısayollar</summary><p>Ctrl+X/C/V: kes/kopyala/yapıştır · Ctrl+D: çoğalt · Ctrl+Z/Y: geri al/yinele · S: böl · Delete: sil · Shift+Delete: kanaldaki boşluğu kapatarak sil · Space: oynat · I/O: aralık · Ctrl+S/O: proje kaydet/aç · Ctrl+E: dışa aktar. Metin alanlarında normal yazım kısayolları kullanılır.</p></details></footer>
    <div class="me-context-menu" id="clipContextMenu" hidden>${[
      "cut|Kes|Ctrl+X",
      "copy|Kopyala|Ctrl+C",
      "paste|Yapıştır|Ctrl+V",
      "duplicate|Çoğalt|Ctrl+D",
      "split|Böl|S",
      "delete|Sil|Delete",
      "ripple-delete|Boşluğu kapatarak sil|Shift+Delete",
    ]
      .map((x) => {
        const [a, b, c] = x.split("|");
        return `<button class="me-menu-item" data-command="${a}">${b}<span>${c}</span></button>`;
      })
      .join("")}</div>
    <div class="me-modal-backdrop" id="projectModal" hidden><section class="me-modal-window"><div class="me-modal-titlebar"><span>Projelerim · bu uygulamada</span><button type="button" id="btnCloseProjects">×</button></div><div class="me-modal-body"><p>Düzenlemeler otomatik saklanır. Kaldığın projeden devam edebilirsin.</p><div id="projectList" class="studio-project-list"></div></div><div class="me-modal-actions"><button type="button" class="xp-button" id="btnNewProject">Yeni proje</button><button type="button" class="xp-button" id="btnImportProject">Dosyadan içe aktar</button><button type="button" class="xp-button" id="btnExportProject">Proje dosyasını dışa aktar</button></div></section></div>
    <div class="me-modal-backdrop" id="exportModal" hidden><form class="me-modal-window" id="exportForm"><div class="me-modal-titlebar"><span>Medyayı dışa aktar</span><button type="button" id="btnCloseExport">×</button></div><div class="me-modal-body">
      <label class="me-form-row">Dosya adı<input id="expFileName" class="xp-input" value="Montaj" maxlength="120" required></label>
      <label class="me-form-row">Biçim<select id="expFormat" class="xp-input"><option value="mp4">MP4 video</option><option value="webm">WebM video</option><option value="mp3">MP3 ses</option><option value="m4a">M4A ses</option><option value="wav">WAV ses</option><option value="gif">GIF (en fazla 120 sn)</option></select></label>
      <label class="me-form-row">Kalite<select id="expQuality" class="xp-input"><option value="balanced">Dengeli</option><option value="high">Yüksek kalite</option><option value="small">Küçük dosya</option></select></label>
      <label class="me-form-row" id="audioChannelRow">Ses kanalı<select id="expAudioChannels" class="xp-input"><option value="stereo" selected>Stereo (2 kanal)</option><option value="mono">Mono (1 kanal)</option></select></label>
      <div id="videoExportOptions"><label class="me-form-row">Çözünürlük<select id="expResolution" class="xp-input"><option value="1920x1080">1080p · 1920 × 1080</option><option value="1280x720" selected>720p · 1280 × 720</option><option value="854x480">480p · 854 × 480</option></select></label><label class="me-form-row">Kare hızı<select id="expFps" class="xp-input"><option>24</option><option selected>30</option><option>60</option></select></label></div>
      <p id="gifHint" hidden>GIF çıktısı 480 piksel genişlikte, 15 FPS olarak hazırlanır; ses içermez.</p><label><input id="expUseRange" type="checkbox"> Yalnızca giriş/çıkış aralığını kaydet</label><p id="expSummary"></p><p>Kaynak dosyalar korunur. Kayıplı biçimler yeniden kodlanır.</p><div id="componentGate"></div>
    </div><div class="me-modal-actions"><button type="button" class="xp-button" id="btnCancelExport">Vazgeç</button><button type="submit" class="xp-button primary" id="btnStartExport">Dışa aktar</button></div></form></div>
  </section>`;
  const q = (s) => host.querySelector(s),
    root = q(".studio-v2"),
    status = q("#studioStatus"),
    output = q("#studioOutput"),
    modal = q("#exportModal"),
    timeline = q("#timelineScroll"),
    lanes = q("#lanesBody"),
    headers = q("#headerStack"),
    contextMenu = q("#clipContextMenu");
  q("#btnDetachAudio").hidden = true;
  for (const [value, label] of [
    ["mkv", "MKV video"],
    ["flac", "FLAC ses"],
    ["ogg", "OGG ses"],
  ]) {
    const o = document.createElement("option");
    o.value = value;
    o.textContent = label;
    q("#expFormat").append(o);
  }
  const projectCopy = document.createElement("button");
  projectCopy.className = "me-btn";
  projectCopy.textContent = "Projeyi Farklı Kaydet";
  q("#btnSaveProj").after(projectCopy);
  projectCopy.onclick = async () => {
    try {
      await savePromise?.catch(() => {});
      const state = await native.state(),
        entry = state.entries.find((e) => e.id === project.workspaceEntryId);
      const destination = await chooseDestination(native, {
        name: project.name + ".cxp-proj",
        folderId: entry?.parentId,
      });
      if (destination)
        await activateProject(
          await native.copyStudioProject(
            serializeTimelineProject(project),
            destination,
          ),
        );
    } catch (e) {
      error(e);
    }
  };
  q("#btnSaveProj").title = "Projeyi Kaydet (Ctrl+S)";
  q("#btnExport").lastChild.textContent = " Video/ses oluştur";
  const message = (text) => {
    if (!disposed) status.textContent = text;
  };
  const preview = createStudioPreview(q("#meMonitorVideo"), project, message);
  const levelMeter = document.createElement("meter");
  levelMeter.className = "studio-level";
  levelMeter.min = 0;
  levelMeter.max = 1;
  levelMeter.setAttribute("aria-label", "Gerçek ses düzeyi");
  q("#tcTotal").after(levelMeter);
  const dirty = () => signature() !== savedSignature;
  const error = (e) => {
    message(e.message || String(e));
    notify(e.message || String(e));
  };
  function edit(fn) {
    pause();
    const before = structuredClone(project);
    let changed = false;
    try {
      fn();
      if (getProjectDuration(project) > 0) validateTimelineProject(project);
      if (JSON.stringify(before) !== JSON.stringify(project)) {
        history.checkpoint(before);
        changed = true;
      }
    } catch (e) {
      Object.assign(project, before);
      error(e);
    }
    render();
    if (changed) {
      message("Düzenleme uygulandı.");
      autoSave();
    }
    return changed;
  }
  function updateTools() {
    const selected = !!getClip(project, project.selectedClipId);
    for (const id of [
      "btnCutClip",
      "btnCopyClip",
      "btnDuplicate",
      "btnDeleteClip",
      "btnDetachAudio",
    ])
      q("#" + id).disabled = !selected;
    q("#btnPasteClip").disabled = !sharedClipboard;
    q("#btnUndo").disabled = !history.canUndo;
    q("#btnRedo").disabled = !history.canRedo;
    q("#studioDirty").textContent = saving
      ? "Kaydediliyor…"
      : dirty()
        ? "● Kaydedilemedi"
        : "✓ Uygulamada kayıtlı";
    q("#btnToggleSnap").classList.toggle("active", snap);
    q("#btnExport").disabled = getProjectDuration(project) <= 0 || jobBusy;
  }
  function refresh() {
    renderTimeline();
    renderInspector();
    updateTools();
    seek(project.playhead);
  }
  function render() {
    refresh();
  }
  function pause() {
    playing = false;
    cancelAnimationFrame(raf);
    q("#btnPlayPause").innerHTML = SVG_ICONS.play + " Oynat";
    preview.sync(project.playhead, false);
  }
  function seek(value) {
    project.playhead = Math.max(
      0,
      Math.min(getProjectDuration(project), value),
    );
    q("#playheadLine").style.left =
      timeToPixel(project.playhead, project.zoom) + "px";
    q("#tcCurrent").textContent = formatTimecode(project.playhead);
    q("#tcTotal").textContent = formatTimecode(getProjectDuration(project));
    preview.sync(project.playhead, playing);
    levelMeter.value = playing ? preview.level() : 0;
    q("#monitorEmpty").hidden = !q("#meMonitorVideo").hidden;
  }
  async function play() {
    if (playing) {
      pause();
      return;
    }
    if (!getProjectDuration(project)) return;
    if (project.playhead >= getProjectDuration(project) - 0.001) seek(0);
    try {
      await preview.resume();
    } catch (e) {
      error(e);
    }
    if (disposed) return;
    playing = true;
    lastTime = performance.now();
    q("#btnPlayPause").innerHTML = SVG_ICONS.pause + " Duraklat";
    const frame = (now) => {
      if (!playing || disposed) return;
      const next = project.playhead + (now - lastTime) / 1000;
      lastTime = now;
      const end = project.outPoint ?? getProjectDuration(project);
      if (next >= end) {
        pause();
        seek(project.inPoint ?? 0);
        return;
      }
      seek(next);
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
  }
  function sourceEntries() {
    return services.getMediaFiles?.() || [];
  }
  async function refreshMediaBin() {
    const files = sourceEntries();
    q("#binCount").textContent = files.length;
    q("#binList").replaceChildren();
    for (const file of files) {
      const el = document.createElement("button");
      el.type = "button";
      el.className = "me-bin-item";
      el.innerHTML = `<span class="bin-icon">${file.viewer === "audio" || /\.(wav|mp3|m4a|ogg|flac|aac|opus)$/i.test(file.name) ? SVG_ICONS.binAudio : SVG_ICONS.binVideo}</span><span class="bin-info"><strong>${escapeHTML(file.name)}</strong><small>${file.duration ? formatTimecode(file.duration) : "Süre okunuyor…"}</small></span><span>＋</span>`;
      el.title = "Kanalın sonuna ekle: " + file.name;
      q("#binList").append(el);
      el.onclick = async () => {
        el.disabled = true;
        try {
          await probeMediaDuration(file);
          if (disposed) return;
          edit(() => {
            const audio =
              file.hasVideo === false ||
              file.viewer === "audio" ||
              /^audio\//.test(file.type) ||
              /\.(wav|mp3|m4a|ogg|flac|aac|opus)$/i.test(file.name);
            const track = audio
              ? getTrack(project, selectedTrack)?.type === "audio"
                ? selectedTrack
                : project.tracks.audio[0].id
              : "V1";
            const clip = addStudioClip(
              project,
              track,
              { ...file, url: resolveMediaUrl(file) },
              { fileDuration: file.duration },
            );
            clip.hasAudio = file.hasAudio;
            project.selectedClipId = clip.id;
            selectedTrack = track;
          });
        } catch (e) {
          error(e);
        } finally {
          el.disabled = false;
        }
      };
      probeMediaDuration(file)
        .then(() => {
          if (!disposed)
            el.querySelector("small").textContent = formatTimecode(
              file.duration,
            );
        })
        .catch(() => {
          if (!disposed)
            el.querySelector("small").textContent = "Süre okunamadı";
        });
    }
    if (!files.length)
      q("#binList").textContent = "Dosya ekle düğmesiyle video veya ses seçin.";
  }
  function renderTimeline() {
    const width = Math.max(
        timeline.clientWidth,
        getTimelineCanvasDuration(project) * project.zoom,
      ),
      ruler = q("#timeRuler");
    ruler.style.width = width + "px";
    lanes.style.width = width + "px";
    q("#rulerMarks").replaceChildren();
    const step = project.zoom >= 100 ? 1 : project.zoom >= 40 ? 2 : 5;
    for (let t = 0; t < width / project.zoom; t += step) {
      const mark = document.createElement("span");
      mark.style.cssText = `position:absolute;left:${timeToPixel(t, project.zoom)}px;top:8px;font-size:10px;color:#aab9cd`;
      mark.textContent = formatTimecode(t);
      q("#rulerMarks").append(mark);
    }
    headers.replaceChildren();
    lanes.replaceChildren();
    for (const track of getAllTracks(project)) {
      const header = document.createElement("div");
      header.className =
        "me-track-header " +
        track.type +
        (selectedTrack === track.id ? " selected-track" : "");
      header.innerHTML = `<div class="th-title-row"><span class="th-badge">${track.id}</span><span class="th-name">${escapeHTML(track.name)}</span>${track.type === "audio" && project.tracks.audio.length > 1 ? '<button data-track-action="remove" title="Kanalı sil">×</button>' : ""}</div><div class="th-controls-row"><button class="th-tool-btn ${track.muted ? "active" : ""}" data-track-action="mute" title="Sesi kapat">M</button><button class="th-tool-btn ${track.solo ? "active" : ""}" data-track-action="solo" title="Yalnız bu kanalı dinle">S</button><input class="th-vol-slider" aria-label="${track.id} ses seviyesi" type="range" min="0" max="100" value="${track.volume * 100}"></div>`;
      header.onpointerdown = () => {
        selectedTrack = track.id;
      };
      header.onclick = (e) => {
        const a = e.target.closest("[data-track-action]")?.dataset.trackAction;
        if (!a) return;
        edit(() => {
          if (a === "remove") {
            if (
              track.clips.length &&
              !confirm(localizedText("Bu kanal ve klipleri kaldırılsın mı?"))
            )
              return;
            removeAudioTrack(project, track.id);
            selectedTrack = project.tracks.audio[0].id;
          } else
            track[a === "mute" ? "muted" : "solo"] =
              !track[a === "mute" ? "muted" : "solo"];
        });
      };
      const slider = header.querySelector("input");
      slider.onchange = () =>
        edit(() => {
          track.volume = Number(slider.value) / 100;
        });
      headers.append(header);
      const lane = document.createElement("div");
      lane.className = "me-track-lane " + track.type;
      lane.dataset.trackId = track.id;
      lanes.append(lane);
      lane.onpointerdown = (e) => {
        if (e.target === lane) {
          selectedTrack = track.id;
          project.selectedClipId = null;
          seek((e.clientX - lane.getBoundingClientRect().left) / project.zoom);
          renderInspector();
          updateTools();
        }
      };
      for (const clip of [...track.clips].sort(
        (a, b) => a.timelineStart - b.timelineStart,
      )) {
        const el = document.createElement("div");
        el.className =
          "me-clip " +
          track.type +
          (project.selectedClipId === clip.id ? " selected" : "");
        el.dataset.clipId = clip.id;
        el.style.left = timeToPixel(clip.timelineStart, project.zoom) + "px";
        el.style.width =
          Math.max(
            20,
            timeToPixel(getClipTimelineDuration(clip), project.zoom),
          ) + "px";
        el.innerHTML = `<div class="me-clip-bracket left" data-handle="left" title="Başlangıcı kırp"><span class="me-bracket-arrow">${SVG_ICONS.arrowLeft}</span></div><div class="me-clip-body"><canvas class="me-clip-waveform" width="256" height="44"></canvas><div class="me-clip-content-row"><span class="me-clip-title">${escapeHTML(clip.name)}</span><span class="me-clip-dur">${formatTimecode(getClipTimelineDuration(clip))}</span></div></div><div class="me-clip-bracket right" data-handle="right" title="Bitişi kırp"><span class="me-bracket-arrow">${SVG_ICONS.arrowRight}</span></div>`;
        lane.append(el);
        el.onpointerdown = (e) => startDrag(e, clip, track, el);
        el.oncontextmenu = (e) => {
          e.preventDefault();
          e.stopPropagation();
          selectClip(clip, track);
          contextMenu.hidden = false;
          contextMenu.style.position = "fixed";
          contextMenu.style.left = Math.min(innerWidth - 230, e.clientX) + "px";
          contextMenu.style.top = Math.min(innerHeight - 260, e.clientY) + "px";
        };
        if (track.type === "audio") drawWaveform(el, clip);
      }
    }
    q("#zoomSlider").value = project.zoom;
    q("#studioRange").textContent =
      project.inPoint !== null || project.outPoint !== null
        ? `${formatTimecode(project.inPoint || 0)} → ${formatTimecode(project.outPoint ?? getProjectDuration(project))}`
        : "Tüm proje";
  }
  async function drawWaveform(el, clip) {
    if (!waves.has(clip.fileId)) {
      const source = sourceEntries().find((e) => e.id === clip.fileId);
      if (!source) return;
      waves.set(
        clip.fileId,
        preview.waveform({ ...source, url: clip.fileUrl }),
      );
    }
    const values = await waves.get(clip.fileId);
    if (disposed || !el.isConnected || !values) return;
    const canvas = el.querySelector("canvas"),
      g = canvas.getContext("2d");
    g.clearRect(0, 0, 256, 44);
    g.strokeStyle = "#62c7aa";
    g.beginPath();
    for (let x = 0; x < 256; x++) {
      const index = Math.min(
          255,
          Math.floor(
            ((clip.srcStart + (clip.srcDuration * x) / 256) /
              clip.fileDuration) *
              256,
          ),
        ),
        h = values[index] * 19;
      g.moveTo(x, 22 - h);
      g.lineTo(x, 22 + h);
    }
    g.stroke();
  }
  function selectClip(clip, track) {
    project.selectedClipId = clip.id;
    selectedTrack = track.id;
    for (const e of lanes.querySelectorAll(".me-clip"))
      e.classList.toggle("selected", e.dataset.clipId === clip.id);
    renderInspector();
    updateTools();
    root.focus({ preventScroll: true });
  }
  function startDrag(e, clip, track, el) {
    if (e.button !== 0) return;
    e.preventDefault();
    selectClip(clip, track);
    pause();
    dragCleanup?.();
    const mode = e.target.closest("[data-handle]")?.dataset.handle || "move",
      x = e.clientX,
      original = { ...clip };
    let delta = 0,
      targetTrackId = track.id;
    el.setPointerCapture(e.pointerId);
    const move = (ev) => {
      delta = (ev.clientX - x) / project.zoom;
      if (mode === "move")
        for (const lane of lanes.querySelectorAll(".me-track-lane")) {
          const bounds = lane.getBoundingClientRect(),
            destination = getTrack(project, lane.dataset.trackId);
          if (
            ev.clientY >= bounds.top &&
            ev.clientY <= bounds.bottom &&
            destination?.type === track.type
          ) {
            targetTrackId = destination.id;
            if (el.parentElement !== lane) {
              lane.append(el);
              el.setPointerCapture(e.pointerId);
            }
            break;
          }
        }
      const at = Math.max(0, original.timelineStart + delta);
      if (mode === "move")
        el.style.left =
          timeToPixel(
            snap
              ? findSnapTime(
                  project,
                  at,
                  10 / project.zoom,
                  clip.id,
                  getClipTimelineDuration(clip),
                )
              : at,
            project.zoom,
          ) + "px";
      else if (mode === "right")
        el.style.width =
          Math.max(
            20,
            timeToPixel(
              Math.max(0.1, getClipTimelineDuration(original) + delta),
              project.zoom,
            ),
          ) + "px";
    };
    const cleanup = () => {
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
      el.removeEventListener("pointercancel", cancel);
      try {
        el.releasePointerCapture(e.pointerId);
      } catch {}
      dragCleanup = null;
    };
    const cancel = () => {
      cleanup();
      render();
    };
    const up = () => {
      cleanup();
      if (Math.abs(delta) < 0.02 && targetTrackId === track.id) return;
      edit(() => {
        if (mode === "move") {
          let at = Math.max(0, original.timelineStart + delta);
          if (snap)
            at = findSnapTime(
              project,
              at,
              10 / project.zoom,
              clip.id,
              getClipTimelineDuration(clip),
            );
          moveClip(project, clip.id, at, targetTrackId);
          selectedTrack = targetTrackId;
        } else if (mode === "left")
          trimClipStart(
            project,
            clip.id,
            original.srcStart + delta * original.speed,
          );
        else
          trimClipEnd(
            project,
            clip.id,
            original.srcDuration + delta * original.speed,
          );
      });
    };
    dragCleanup = cleanup;
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", cancel);
  }
  function renderInspector() {
    const item = getClip(project, project.selectedClipId),
      pane = q("#inspectorBody");
    if (!item) {
      pane.innerHTML =
        '<p class="me-no-sel">Klip seçin. Kenarlardan kırpın; gövdesinden taşıyın.</p>';
      return;
    }
    const { clip: c } = item;
    pane.innerHTML = `<strong>${escapeHTML(c.name)}</strong><label>Konum (sn)<input data-prop="position" type="number" min="0" step="0.01" value="${c.timelineStart.toFixed(3)}"></label><label>Kaynak başlangıcı (sn)<input data-prop="start" type="number" min="0" step="0.01" value="${c.srcStart.toFixed(3)}"></label><label>Kaynak bitişi (sn)<input data-prop="end" type="number" min="0" step="0.01" value="${(c.srcStart + c.srcDuration).toFixed(3)}"></label><label>Hız<select data-prop="speed">${[0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 4].map((v) => `<option ${v === c.speed ? "selected" : ""}>${v}</option>`).join("")}</select></label><label>Ses (%)<input data-prop="volume" type="number" min="0" max="200" value="${Math.round(c.volume * 100)}"></label><label>Kanal modu<select data-prop="channelMode">${[["original", "Orijinal"], ["mono", "Mono (birleştir)"], ["left", "Yalnız sol kanal"], ["right", "Yalnız sağ kanal"]].map(([v, l]) => `<option value="${v}" ${v === (c.channelMode || "original") ? "selected" : ""}>${l}</option>`).join("")}</select></label><label>Ses açılışı (sn)<input data-prop="fadeIn" type="number" min="0" step="0.1" value="${c.fadeIn}"></label><label>Ses kapanışı (sn)<input data-prop="fadeOut" type="number" min="0" step="0.1" value="${c.fadeOut}"></label><label><input data-prop="audioMuted" type="checkbox" ${c.audioMuted ? "checked" : ""}> Klibin sesini kapat</label><p>${formatTimecode(getClipTimelineDuration(c))} · Orijinal ${formatTimecode(c.fileDuration)}</p>`;
    if (c.mediaType === "video")
      for (const key of ["volume", "channelMode", "fadeIn", "fadeOut", "audioMuted"])
        pane.querySelector(`[data-prop="${key}"]`)?.closest("label")?.remove();
    pane.onchange = (e) => {
      const key = e.target.dataset.prop;
      if (!key) return;
      edit(() => {
        if (key === "channelMode") {
          c.channelMode = e.target.value;
          return;
        }
        if (key === "audioMuted") {
          c.audioMuted = e.target.checked;
          return;
        }
        const value = Number(e.target.value);
        if (key === "position") moveClip(project, c.id, value);
        else if (key === "start") trimClipStart(project, c.id, value);
        else if (key === "end") trimClipEnd(project, c.id, value - c.srcStart);
        else if (key === "speed") setClipSpeed(project, c.id, value);
        else if (key === "volume")
          setClipVolume(project, c.id, value / 100, c.fadeIn, c.fadeOut);
        else c[key] = value;
      });
    };
  }
  const commands = {
    play,
    copy() {
      const item = getClip(project, project.selectedClipId);
      if (!item) return message("Önce zaman çizelgesinden bir klip seçin.");
      sharedClipboard = structuredClone(item.clip);
      message("Klip kopyalandı. Oynatma kafasını konumlandırıp yapıştırın.");
      updateTools();
    },
    cut() {
      const item = getClip(project, project.selectedClipId);
      if (!item) return;
      sharedClipboard = structuredClone(item.clip);
      edit(() => deleteClip(project, item.clip.id));
      message("Klip kesildi. Ctrl+V ile yapıştırın.");
    },
    paste() {
      if (!sharedClipboard) return message("Önce bir klip kopyalayın.");
      edit(() => {
        const t = getTrack(project, selectedTrack);
        pasteTimelineClip(
          project,
          sharedClipboard,
          project.playhead,
          t?.type === "video" && sharedClipboard.mediaType === "audio"
            ? project.tracks.audio[0].id
            : selectedTrack,
        );
      });
    },
    duplicate() {
      const item = getClip(project, project.selectedClipId);
      if (item)
        edit(() =>
          pasteTimelineClip(
            project,
            { ...item.clip },
            item.clip.timelineStart + getClipTimelineDuration(item.clip),
            item.track.id,
          ),
        );
    },
    split() {
      const item =
        getClip(project, project.selectedClipId) ||
        getAllTracks(project)
          .flatMap((t) => t.clips)
          .filter((c) => c.trackId === selectedTrack)
          .map((c) => ({ clip: c }))
          .find(
            ({ clip: c }) =>
              project.playhead > c.timelineStart &&
              project.playhead < c.timelineStart + getClipTimelineDuration(c),
          );
      if (!item)
        return message("Bölmek için oynatma kafasını klibin içine taşıyın.");
      edit(() => {
        const result = splitClip(project, item.clip.id, project.playhead);
        if (!result) throw Error("Klibin kenarı bölünemez.");
        project.selectedClipId = result.rightClip.id;
      });
    },
    delete() {
      if (project.selectedClipId)
        edit(() => deleteClip(project, project.selectedClipId));
    },
    "ripple-delete"() {
      if (project.selectedClipId)
        edit(() => deleteClip(project, project.selectedClipId, true));
    },
    undo() {
      pause();
      if (history.undo(project)) {
        render();
        autoSave();
      }
    },
    redo() {
      pause();
      if (history.redo(project)) {
        render();
        autoSave();
      }
    },
    in() {
      edit(() => {
        project.inPoint = project.playhead;
        if (project.outPoint !== null && project.outPoint <= project.inPoint)
          project.outPoint = null;
      });
    },
    out() {
      edit(() => {
        if (project.playhead <= (project.inPoint || 0))
          throw Error("Çıkış, girişten sonra olmalı.");
        project.outPoint = project.playhead;
      });
    },
    start() {
      seek(0);
    },
    end() {
      seek(getProjectDuration(project));
    },
    "frame-back"() {
      pause();
      seek(project.playhead - 1 / project.fps);
    },
    "frame-next"() {
      pause();
      seek(project.playhead + 1 / project.fps);
    },
    "zoom-in"() {
      project.zoom = Math.min(250, project.zoom * 1.25);
      render();
    },
    "zoom-out"() {
      project.zoom = Math.max(20, project.zoom / 1.25);
      render();
    },
    escape() {
      contextMenu.hidden = true;
      modal.hidden = true;
      q("#projectModal").hidden = true;
      pause();
    },
    "save-project": saveProject,
    "open-project": openProject,
    export: showExport,
  };
  const bindings = {
    btnCutClip: "cut",
    btnCopyClip: "copy",
    btnPasteClip: "paste",
    btnDuplicate: "duplicate",
    btnSplit: "split",
    btnDeleteClip: "delete",
    btnUndo: "undo",
    btnRedo: "redo",
    btnPlayPause: "play",
    btnJumpStart: "start",
    btnJumpEnd: "end",
    btnStepBack: "frame-back",
    btnStepFwd: "frame-next",
    btnSetIn: "in",
    btnSetOut: "out",
    btnZoomIn: "zoom-in",
    btnZoomOut: "zoom-out",
    btnSaveProj: "save-project",
    btnOpenProj: "open-project",
    btnExport: "export",
  };
  function run(command) {
    contextMenu.hidden = true;
    try {
      Promise.resolve(commands[command]?.()).catch(error);
    } catch (e) {
      error(e);
    }
  }
  for (const [id, command] of Object.entries(bindings))
    q("#" + id).onclick = () => run(command);
  contextMenu.onclick = (e) => {
    const command = e.target.closest("[data-command]")?.dataset.command;
    if (command) run(command);
  };
  q("#btnAddAudioTrack").onclick = () =>
    edit(() => {
      if (project.tracks.audio.length >= 16)
        throw Error("En fazla 16 ses kanalı.");
      selectedTrack = addAudioTrack(project).id;
    });
  q("#btnDetachAudio").onclick = () =>
    edit(() => {
      const item = getClip(project, project.selectedClipId);
      if (
        !item ||
        item.clip.mediaType !== "video" ||
        item.clip.hasAudio === false
      )
        throw Error("Ses içeren bir video seçin.");
      if (item.clip.audioMuted)
        throw Error("Bu klibin sesi zaten ayrılmış veya kapalı.");
      project.selectedClipId = detachAudioFromVideo(project, item.clip.id).id;
      selectedTrack = project.tracks.audio[0].id;
    });
  q("#btnClearRange").onclick = () =>
    edit(() => {
      project.inPoint = project.outPoint = null;
    });
  q("#btnToggleSnap").onclick = () => {
    snap = !snap;
    updateTools();
  };
  q("#btnInspector").onclick = () => root.classList.toggle("show-inspector");
  q("#zoomSlider").oninput = (e) => {
    project.zoom = Number(e.target.value);
    render();
  };
  q("#btnZoomFit").onclick = () => {
    project.zoom = Math.max(
      20,
      Math.min(
        250,
        (timeline.clientWidth - 30) / Math.max(1, getProjectDuration(project)),
      ),
    );
    render();
  };
  q("#timeRuler").onpointerdown = (e) => {
    pause();
    seek(
      (e.clientX - q("#timeRuler").getBoundingClientRect().left) / project.zoom,
    );
  };
  timeline.onscroll = () => {
    headers.style.transform = `translateY(${-timeline.scrollTop}px)`;
  };
  q("#studioName").onchange = (e) =>
    edit(() => {
      project.name = e.target.value.trim() || "Yeni Proje";
    });
  q("#btnAddMedia").onclick = async () => {
    try {
      await services.addMedia?.();
      if (!disposed) refreshMediaBin();
    } catch (e) {
      error(e);
    }
  };
  const onKeyDown = (e) => {
    const win = host.closest(".xp-window");
    if (
      disposed ||
      e.defaultPrevented ||
      (win && (win.hidden || !win.classList.contains("active")))
    )
      return;
    const command = studioShortcut(e);
    if (!command) return;
    if (e.target.closest('input,textarea,select,[contenteditable="true"]')) {
      if (!["save-project", "open-project", "export"].includes(command)) return;
      e.target.blur();
    }
    if ((!modal.hidden || !q("#projectModal").hidden) && command !== "escape")
      return;
    if (
      e.repeat &&
      [
        "cut",
        "paste",
        "split",
        "delete",
        "ripple-delete",
        "duplicate",
        "play",
      ].includes(command)
    )
      return;
    e.preventDefault();
    e.stopImmediatePropagation();
    run(command);
  };
  window.addEventListener("keydown", onKeyDown, true);
  const outside = (e) => {
    if (!contextMenu.contains(e.target)) contextMenu.hidden = true;
  };
  document.addEventListener("pointerdown", outside, true);
  const snapshotSignature = (p) => {
    const copy = structuredClone(p);
    delete copy.playhead;
    delete copy.zoom;
    delete copy.selectedClipId;
    return JSON.stringify(copy);
  };
  function autoSave() {
    if (!restoring && !disposed) void saveProject().catch(error);
  }
  async function saveProject() {
    if (restoring || disposed) return;
    queuedSave = serializeTimelineProject(project);
    if (savePromise) return savePromise;
    saving = true;
    updateTools();
    savePromise = (async () => {
      while (queuedSave) {
        const snapshot = queuedSave;
        queuedSave = null;
        const saved = await projectStorage.save(snapshot);
        if (saved?.entryId && snapshot.id === project.id) {
          project.workspaceEntryId = saved.entryId;
          snapshot.workspaceEntryId = saved.entryId;
        }
        if (snapshot.id === project.id)
          savedSignature = snapshotSignature(snapshot);
      }
    })();
    try {
      await savePromise;
      message("Otomatik kaydedildi · uygulamada");
    } finally {
      savePromise = null;
      saving = false;
      updateTools();
    }
  }
  async function activateProject(data) {
    data = await prepareProject(data);
    pause();
    Object.assign(project, data);
    history.clear();
    waves.clear();
    savedSignature = signature();
    q("#studioName").value = project.name;
    selectedTrack = project.tracks.video[0].id;
    await services.refresh?.();
    if (disposed) return;
    refreshMediaBin();
    render();
    autoSave();
  }
  async function prepareProject(data) {
    const infos = new Map();
    for (const id of new Set(data.tracks.video[0].clips.map((c) => c.fileId)))
      if (native) {
        infos.set(id, await native.inspectMedia(id));
      }
    return separateProjectAudio(data, infos);
  }
  async function openProjectEntry(entry, replacements = {}) {
    if (
      entry.id === project.workspaceEntryId &&
      !Object.keys(replacements).length
    )
      return true;
    if (!native?.openStudioProjectEntry)
      throw Error("Proje açma Windows uygulamasında kullanılabilir.");
    if (!restoring) await saveProject();
    const result = await native.openStudioProjectEntry(entry.id, replacements);
    if (!result.issues?.length) {
      await activateProject(result.project);
      host.querySelector(".studio-relink")?.remove();
      return true;
    }
    let dialog = host.querySelector(".studio-relink");
    if (dialog) dialog.remove();
    dialog = document.createElement("section");
    dialog.className = "studio-relink workspace-modal";
    const box = document.createElement("div");
    box.className = "workspace-dialog";
    dialog.append(box);
    const title = document.createElement("h3");
    title.textContent = "Proje kaynaklarını bul";
    box.append(title);
    const feedback = document.createElement("p");
    box.append(feedback);
    for (const issue of result.issues) {
      const row = document.createElement("p"),
        button = document.createElement("button");
      row.textContent = issue.name + " · " + issue.message + " ";
      button.className = "xp-button";
      button.textContent = "Dosyayı bul";
      button.onclick = async () => {
        try {
          const files = await native.selectFiles();
          if (files[0]) {
            replacements[issue.id] = files[0].id;
            button.textContent = files[0].name;
          }
        } catch (e) {
          feedback.textContent = e.message;
        }
      };
      row.append(button);
      box.append(row);
    }
    for (const [label, fn] of [
      ["İptal", () => dialog.remove()],
      [
        "Yeniden bağla",
        async () => {
          try {
            await openProjectEntry(entry, replacements);
          } catch (e) {
            feedback.textContent = e.message;
          }
        },
      ],
    ]) {
      const b = document.createElement("button");
      b.className = "xp-button";
      b.textContent = label;
      b.onclick = fn;
      box.append(b);
    }
    host.append(dialog);
    return false;
  }
  async function openProject() {
    if (opening) return;
    opening = true;
    try {
      await saveProject();
      const records = await projectStorage.list();
      if (disposed) return;
      const list = q("#projectList");
      list.replaceChildren();
      for (const record of records) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "studio-project-row";
        const name = document.createElement("span");
        name.dataset.userContent = "";
        name.textContent = record.name;
        button.append(name);
        if (record.id === project.id) button.append(" · açık");
        button.onclick = async () => {
          try {
            await saveProject();
            if (record.entryId && native) {
              const state = await native.state();
              const entry = state.entries.find((e) => e.id === record.entryId);
              if (!entry) throw Error("Proje kaydı kaldırılmış.");
              await openProjectEntry(entry);
            } else {
              const data = await projectStorage.load(record.id);
              await activateProject(data);
            }
            q("#projectModal").hidden = true;
          } catch (e) {
            error(e);
          }
        };
        list.append(button);
      }
      if (!records.length) list.textContent = "Henüz kayıtlı proje yok.";
      q("#projectModal").hidden = false;
    } finally {
      opening = false;
    }
  }
  q("#btnCloseProjects").onclick = () => {
    q("#projectModal").hidden = true;
  };
  q("#btnNewProject").onclick = async () => {
    try {
      await saveProject();
      const data = createTimelineProject("Yeni Medya Projesi");
      data.originId = null;
      await activateProject(data);
      q("#projectModal").hidden = true;
    } catch (e) {
      error(e);
    }
  };
  q("#btnImportProject").onclick = async () => {
    try {
      if (!native?.openStudioProject)
        throw Error(
          "Proje dosyası içe aktarma Windows uygulamasında kullanılabilir.",
        );
      await saveProject();
      const data = await native.openStudioProject();
      if (data) {
        await openProjectEntry(data);
        q("#projectModal").hidden = true;
      }
    } catch (e) {
      error(e);
    }
  };
  q("#btnExportProject").onclick = async () => {
    try {
      await saveProject();
      if (!native?.saveStudioProject)
        throw Error(
          "Proje dosyası dışa aktarma Windows uygulamasında kullanılabilir.",
        );
      const destination = await native.saveStudioProject(
        serializeTimelineProject(project),
      );
      if (destination) message("Proje dosyası dışa aktarıldı: " + destination);
    } catch (e) {
      error(e);
    }
  };
  function showExport() {
    if (!getProjectDuration(project))
      throw Error("Dışa aktarmak için klip ekleyin.");
    pause();
    if (!project.tracks.video[0].clips.length) q("#expFormat").value = "mp3";
    q("#expUseRange").checked =
      project.inPoint !== null || project.outPoint !== null;
    q("#expSummary").textContent =
      "Toplam: " +
      formatTimecode(getProjectDuration(project)) +
      " · Aralık: " +
      formatTimecode(project.inPoint || 0) +
      " → " +
      formatTimecode(project.outPoint ?? getProjectDuration(project));
    q("#expFormat").onchange();
    modal.hidden = false;
    q("#componentGate").replaceChildren();
  }
  q("#expFormat").onchange = () => {
    const format = q("#expFormat").value;
    q("#gifHint").hidden = format !== "gif";
    q("#expQuality").disabled = ["wav", "flac", "gif"].includes(format);
    q("#expQuality").parentElement.hidden = ["wav", "flac"].includes(format);
    q("#audioChannelRow").hidden = format === "gif";
    q("#expResolution").disabled = format === "gif";
    q("#expFps").disabled = format === "gif";
    q("#videoExportOptions").hidden = [
      "mp3",
      "m4a",
      "wav",
      "flac",
      "ogg",
    ].includes(format);
  };
  q("#btnCloseExport").onclick = q("#btnCancelExport").onclick = () => {
    modal.hidden = true;
  };
  async function startExport() {
    if (jobBusy) return;
    if (!native?.submit)
      throw Error("Medya dışa aktarma Windows uygulamasında kullanılabilir.");
    const component = await missingComponent(native, "media");
    if (component) {
      const gate = q("#componentGate");
      if (!gate.firstElementChild)
        mountComponentGate(gate, native, component, () => {
          if (!disposed && !modal.hidden) return startExport();
        });
      return;
    }
    const [width, height] = q("#expResolution").value.split("x").map(Number),
      range = q("#expUseRange").checked;
    const options = {
      timeline: serializeTimelineProject(project),
      format: q("#expFormat").value,
      quality: q("#expQuality").value,
      audioChannels: q("#expAudioChannels").value,
      width,
      height,
      fps: Number(q("#expFps").value),
      rangeStart: range ? project.inPoint || 0 : 0,
      rangeEnd: range ? (project.outPoint ?? getProjectDuration(project)) : 0,
      outputName:
        q("#expFileName")
          .value.trim()
          .replace(/\.(mp4|webm|gif|mp3|m4a|wav)$/i, "") || "Montaj",
    };
    validateTimelineProject(options.timeline);
    if (range && options.rangeEnd <= options.rangeStart)
      throw Error("Dışa aktarma aralığı boş.");
    q("#btnStartExport").disabled = true;
    try {
      const state = await native.state(),
        current = state.entries.find((e) => e.id === project.workspaceEntryId);
      const destination = await chooseDestination(native, {
        name: options.outputName + "." + options.format,
        folderId: current?.parentId,
      });
      if (!destination) return;
      pendingIds = await native.submit({
        operation: "media.timeline",
        ids: [
          ...new Set(
            getAllTracks(project).flatMap((t) => t.clips.map((c) => c.fileId)),
          ),
        ],
        options,
        destination,
      });
      modal.hidden = true;
      jobBusy = true;
      updateTools();
      await updateJob();
    } finally {
      q("#btnStartExport").disabled = false;
    }
  }
  q("#exportForm").onsubmit = (e) => {
    e.preventDefault();
    startExport().catch(error);
  };
  let updating = false,
    again = false,
    lastJobSignature = "";
  async function updateJob() {
    if (disposed || !pendingIds.length) return;
    if (updating) {
      again = true;
      return;
    }
    updating = true;
    try {
      const state = await native.state();
      if (disposed) return;
      const job = state.jobs.find((j) => pendingIds.includes(j.id));
      if (!job) return;
      const sig = JSON.stringify([
        job.status,
        job.progress,
        job.message,
        job.outputs,
      ]);
      if (sig === lastJobSignature) return;
      lastJobSignature = sig;
      output.hidden = false;
      output.replaceChildren();
      jobBusy = ["queued", "running", "validating"].includes(job.status);
      updateTools();
      const label = document.createElement("strong");
      label.textContent =
        {
          queued: "Önceki işlem tamamlanınca başlayacak",
          running: "Medya hazırlanıyor…",
          validating: "Çıktı kontrol ediliyor…",
          completed: "Çıktı hazır",
          failed: "Dışa aktarma başarısız",
          cancelled: "İşlem iptal edildi",
          interrupted: "İşlem yarıda kaldı",
        }[job.status] || job.status;
      output.append(label);
      const detail = document.createElement("span");
      detail.textContent = " " + (job.message || "");
      output.append(detail);
      const action = (text, fn) => {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "xp-button";
        b.textContent = text;
        b.onclick = () => Promise.resolve().then(fn).catch(error);
        output.append(b);
      };
      if (jobBusy) {
        const p = document.createElement("progress");
        p.max = 100;
        if (job.progress > 0) p.value = job.progress;
        output.append(p);
        action("İptal", () => native.cancel(job.id));
      }
      if (["failed", "cancelled", "interrupted"].includes(job.status))
        action("Yeniden dene", async () => {
          pendingIds = await native.retry(job.id);
          lastJobSignature = "";
          await updateJob();
        });
      for (const id of job.outputs) {
        const e = state.entries.find((e) => e.id === id);
        if (!e) continue;
        action("Oynat", () => services.openOutput?.(id));
        action("Uygulama dışına aktar", async () => {
          const dest = await native.saveAs(id);
          if (dest) message("Çıktı kaydedildi: " + dest);
        });
        action("Klasörde göster", () => native.reveal(id));
      }
    } catch (e) {
      error(e);
    } finally {
      updating = false;
      if (again) {
        again = false;
        void updateJob();
      }
    }
  }
  const unsubscribe = native?.onChange(() => {
    void updateJob();
  });
  const beforeUnload = (e) => {
    if (dirty()) {
      e.preventDefault();
      e.returnValue = "";
    }
  };
  window.addEventListener("beforeunload", beforeUnload);
  const observer = new ResizeObserver(() => {
    if (!disposed) renderTimeline();
  });
  observer.observe(timeline);
  render();
  void refreshMediaBin();
  root.inert = true;
  message("Kayıtlı proje kontrol ediliyor…");
  let restored = false;
  try {
    const records = await projectStorage.list();
    const last =
      initialEntry?.kind === "studio-project"
        ? null
        : initialEntry
          ? records.find((p) => p.originId === initialEntry.id)
          : records.find((p) => p.last) || records[0];
    if (last) {
      const data = await projectStorage.load(last.id);
      Object.assign(project, await prepareProject(data));
      q("#studioName").value = project.name;
      savedSignature = signature();
      render();
      restored = true;
    }
  } catch (e) {
    error(e);
  }
  if (initialEntry?.kind === "studio-project")
    restored = await openProjectEntry(initialEntry);
  if (!restored && initialEntry && initialEntry.kind !== "studio-project") {
    try {
      await probeMediaDuration(initialEntry);
      if (!disposed) {
        const audio =
          initialEntry.hasVideo === false ||
          initialEntry.viewer === "audio" ||
          /\.(wav|mp3|m4a|ogg|flac|aac|opus)$/i.test(initialEntry.name);
        const c = addStudioClip(project, audio ? "A1" : "V1", {
          ...initialEntry,
          url: resolveMediaUrl(initialEntry),
        });
        c.hasAudio = initialEntry.hasAudio;
        project.selectedClipId = c.id;
        selectedTrack = c.trackId;
        savedSignature = signature();
        render();
      }
    } catch (e) {
      error(e);
    }
  }
  restoring = false;
  root.inert = false;
  autoSave();
  const dispose = () => {
    disposed = true;
    pause();
    dragCleanup?.();
    observer.disconnect();
    unsubscribe?.();
    preview.dispose();
    waves.clear();
    for (const u of ownedUrls) URL.revokeObjectURL(u);
    window.removeEventListener("keydown", onKeyDown, true);
    document.removeEventListener("pointerdown", outside, true);
    window.removeEventListener("beforeunload", beforeUnload);
  };
  dispose.beforeClose = async () => {
    pause();
    try {
      await saveProject();
      return true;
    } catch (e) {
      error(e);
      return false;
    }
  };
  dispose.openMedia = async (file) => {
    const old = getAllTracks(project)
      .flatMap((t) => t.clips)
      .find((c) => c.fileId === file.id);
    if (old) {
      selectClip(old, getTrack(project, old.trackId));
      seek(old.timelineStart);
      return;
    }
    await probeMediaDuration(file);
    if (disposed) return;
    edit(() => {
      const audio =
        file.hasVideo === false ||
        file.viewer === "audio" ||
        /\.(wav|mp3|m4a|ogg|flac|aac|opus)$/i.test(file.name);
      const clip = addStudioClip(
        project,
        audio ? project.tracks.audio[0].id : "V1",
        {
          ...file,
          url: resolveMediaUrl(file),
        },
      );
      clip.hasAudio = file.hasAudio;
      project.selectedClipId = clip.id;
      selectedTrack = clip.trackId;
    });
  };
  dispose.openProject = openProjectEntry;
  dispose.projectEntryId = () => project.workspaceEntryId;
  return dispose;
}
