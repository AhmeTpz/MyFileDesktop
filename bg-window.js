import {canHandleWorkspaceShortcut} from "./shared/ui-input.js";
// MyFileDesktop — Dedicated AI Background Removal Studio Window (v0.10.0)
// Dual-Engine: 100% Free On-Device Neural Network (imgly) for natural scenes + Edge Chroma Matting for studio/whiteboards.
// Side-by-side Before/After preview, live progress bar, tolerance/feather fine-tuning, direct Save & Save As, and Paint export.

import { t } from "./i18n.js";
import {
  removeColorBackground,
  detectFlatBackground,
  applyBrushMaskStroke,
} from "./bg-remover.js";

export async function mountBgRemovalWindow(
  host,
  entry,
  services = {},
) {
  const { save, overwrite, notify, openPaint } = services;
  let disposed = false;

  let activeEngine = "ai"; // 'ai' | 'color' | 'brush'
  let tolerance = 35;
  let feather = 2;
  let targetColor = null; // null = auto perimeter clusters, or [r, g, b] picked from original image
  let isProcessing = false;
  let processedBlob = null;
  let processedUrl = null;
  let ownedSourceBlobUrl = null;

  // Brush / Fine-Tuning State (Manual Drawing & Scroll Zoom)
  let brushMode = "remove"; // 'keep' (Green) | 'remove' (Red)
  let brushRadius = 12;
  let brushSoftness = 30; // 0..100
  let showMaskOverlay = true;
  let viewZoom = 1; // 1 = fit to stage, up to 8 (800%)
  let isSpaceDown = false;
  let isPanningStage = false;
  let panStartX = 0;
  let panStartY = 0;
  let panScrollLeft = 0;
  let panScrollTop = 0;

  // Resilient Full-Resolution Source Image Loader (prevents 'broken' HTMLImageElement state)
  const nativeAssetId =
    entry?.nativeId ||
    (entry?.id && !String(entry.id).startsWith("rembg-") && !String(entry.id).startsWith("paint-")
      ? entry.id
      : null);

  if (entry?.blob instanceof Blob) {
    ownedSourceBlobUrl = URL.createObjectURL(entry.blob);
  } else if (entry?.file instanceof Blob && entry.file.size > 0) {
    ownedSourceBlobUrl = URL.createObjectURL(entry.file);
  }

  const candidateUrls = [
    entry?.url,
    entry?.previewURL,
    nativeAssetId ? `cxp://app/asset/${nativeAssetId}?t=${Date.now()}` : null,
    nativeAssetId ? `cxp://app/preview/${nativeAssetId}?t=${Date.now()}` : null,
    ownedSourceBlobUrl,
  ].filter(Boolean);

  let originalImg = new Image();
  let sourceUrl = candidateUrls[0] || "";
  let loadedOk = false;

  for (const url of candidateUrls) {
    const testImg = new Image();
    testImg.crossOrigin = "anonymous";
    const ok = await new Promise((res) => {
      testImg.onload = () => res(true);
      testImg.onerror = () => res(false);
      testImg.src = url;
    });
    if (ok && testImg.naturalWidth > 0 && testImg.naturalHeight > 0) {
      originalImg = testImg;
      sourceUrl = url;
      loadedOk = true;
      break;
    }
  }

  const srcW = loadedOk ? originalImg.naturalWidth || originalImg.width || 800 : 800;
  const srcH = loadedOk ? originalImg.naturalHeight || originalImg.height || 600 : 600;

  // Offscreen source canvas for pixel sampling and clean Blob generation (transparent, no background added)
  const sourceCanvas = document.createElement("canvas");
  sourceCanvas.width = srcW;
  sourceCanvas.height = srcH;
  const sourceCtx = sourceCanvas.getContext("2d", { willReadFrequently: true });
  sourceCtx.clearRect(0, 0, srcW, srcH);
  if (loadedOk) {
    sourceCtx.drawImage(originalImg, 0, 0, srcW, srcH);
  }
  const sourceImageData = sourceCtx.getImageData(0, 0, srcW, srcH);

  // Per-pixel user brush mask: 0 = untouched, 1 = keep (green), 2 = remove (red)
  const userMask = new Uint8Array(srcW * srcH);
  let baseAutoImageData = null; // Stores last AI or Chroma result for one-click reset
  const brushUndoStack = [];

  // Smart auto-detection: use Chroma/Color matting for flat/solid/Paint backgrounds, AI neural net for complex photos
  const bgAnalysis = loadedOk
    ? detectFlatBackground(sourceImageData)
    : { isFlat: false };
  if (bgAnalysis.isFlat) {
    activeEngine = "color";
  }

  // Build DOM Structure
  host.innerHTML = `
    <div class="xp-bg-studio">
      <div class="bg-studio-body">
        <!-- Left Sidebar Controls -->
        <aside class="bg-studio-sidebar">
          <div class="sidebar-group">
            <label class="group-label">Arka Plan Kaldırma Motoru:</label>
            <div class="engine-toggle-box">
              <label class="engine-opt">
                <input type="radio" name="bgEngine" value="ai" ${activeEngine === "ai" ? "checked" : ""}>
                <div class="engine-label">
                  <strong>🧠 1. AI Sinir Ağı (Derin Öğrenme)</strong>
                  <span>At, insan, araba, hayvan ve karmaşık doğal manzaralar için önerilir (100% Ücretsiz & Yerel).</span>
                </div>
              </label>
              <label class="engine-opt">
                <input type="radio" name="bgEngine" value="color" ${activeEngine === "color" ? "checked" : ""}>
                <div class="engine-label">
                  <strong>🎨 2. Kroma / Stüdyo & Düz Renk</strong>
                  <span>Düz renk fon, Paint arka planı, stüdyo portresi, logo ve imzalar için anında işlem.</span>
                </div>
              </label>
              <label class="engine-opt">
                <input type="radio" name="bgEngine" value="brush" ${activeEngine === "brush" ? "checked" : ""}>
                <div class="engine-label">
                  <strong>🖌️ 3. Fırça ile Maskeleme & İnce Ayar</strong>
                  <span>Kalacak (🟢 Yeşil) ve silinecek (🔴 Kırmızı) yerleri çizerek belirleyin veya AI sonucuna rötuş yapın.</span>
                </div>
              </label>
            </div>
          </div>

          <!-- Color Mode Controls (Conditional) -->
          <div id="colorControls" ${activeEngine === "color" ? "" : "hidden"}>
            <div class="sidebar-group">
              <div class="slider-row">
                <label for="bgTolerance">Hassasiyet / Tolerans:</label>
                <output id="valTolerance">${tolerance}</output>
              </div>
              <input type="range" id="bgTolerance" min="5" max="150" value="${tolerance}">
            </div>

            <div class="sidebar-group">
              <div class="slider-row">
                <label for="bgFeather">Kenar Yumuşatma:</label>
                <output id="valFeather">${feather} px</output>
              </div>
              <input type="range" id="bgFeather" min="0" max="10" value="${feather}">
            </div>

            <div class="sidebar-group">
              <div class="slider-row" style="align-items:center; gap:6px;">
                <label>Hedef Renk:</label>
                <span id="pickedColorSwatch" style="display:inline-block; width:18px; height:18px; border:1px solid #555; background:transparent; vertical-align:middle;" title="Otomatik kenar tespiti"></span>
                <span id="pickedColorLabel" style="font-size:11px;">Otomatik (Kenarlar)</span>
                <button type="button" class="xp-button" id="btnResetColor" style="margin-left:auto; padding:1px 6px; font-size:10px;" hidden>Sıfırla</button>
              </div>
              <div style="font-size:10px; margin-top:4px; line-height:1.3;">
                💡 Sol taraftaki <b>Orijinal Görsel</b> üzerinde silmek istediğiniz arka plan rengine doğrudan tıklayabilirsiniz.
              </div>
            </div>
          </div>

          <!-- Brush / Fine-Tuning Mode Controls (3rd Mode) -->
          <div id="brushControls" class="bg-brush-panel" ${activeEngine === "brush" ? "" : "hidden"}>
            <div class="sidebar-group">
              <label class="group-label">Çizim Fırçası Türü:</label>
              <div class="brush-mode-btns">
                <button type="button" class="brush-mode-btn keep-btn ${brushMode === "keep" ? "active" : ""}" id="btnBrushKeep">
                  🟢 Kalacak Yer (Koru)
                </button>
                <button type="button" class="brush-mode-btn remove-btn ${brushMode === "remove" ? "active" : ""}" id="btnBrushRemove">
                  🔴 Silinecek Yer (Sil)
                </button>
              </div>
              <div class="brush-hint-box">
                💡 <b>Sol Tık:</b> Seçili fırça ile çizer.<br>
                💡 <b>Sağ Tık:</b> Ters fırça ile anında düzeltme yapar (Sil ↔ Koru). Hem sol hem sağ önizleme üzerinde çizebilirsiniz.
              </div>
            </div>

            <div class="sidebar-group">
              <div class="slider-row">
                <label for="bgBrushSize">Fırça Boyutu (1–120 px):</label>
                <output id="valBrushSize">${brushRadius} px</output>
              </div>
              <input type="range" id="bgBrushSize" min="1" max="120" value="${brushRadius}">
            </div>

            <div class="sidebar-group">
              <div class="slider-row">
                <label for="bgBrushSoftness">Kenar Yumuşaklığı:</label>
                <output id="valBrushSoftness">%${brushSoftness}</output>
              </div>
              <input type="range" id="bgBrushSoftness" min="0" max="90" value="${brushSoftness}">
            </div>

            <div class="sidebar-group">
              <label class="brush-chk-row">
                <input type="checkbox" id="chkShowMaskOverlay" checked>
                <span>👁️ Sol önizlemede <b>Yeşil (Koru)</b> / <b>Kırmızı (Sil)</b> maskeyi göster</span>
              </label>
            </div>

            <div class="sidebar-group">
              <div class="brush-action-grid">
                <button type="button" class="xp-button" id="btnBrushUndo" disabled title="Son fırça darbesini geri al (Ctrl+Z)">↩ Geri Al</button>
                <button type="button" class="xp-button" id="btnBrushResetBase" title="AI / Kroma otomatik sonucuna geri dön">🔄 Otomatik Sonuca Dön</button>
                <button type="button" class="xp-button" id="btnBrushRestoreAll" title="Tüm görseli geri getir (Baştan kendin sil)">🟢 Tümünü Koru</button>
                <button type="button" class="xp-button" id="btnBrushClearAll" title="Tüm görseli temizle (Sadece çizdiğin yerleri koru)">🔴 Tümünü Sil</button>
              </div>
            </div>
          </div>

          <!-- Progress Box -->
          <div class="bg-progress-card" id="progressCard" hidden>
            <span class="progress-status-text" id="progressText">Hazırlanıyor…</span>
            <div class="xp-progress-bar-wrap">
              <div class="xp-progress-bar-fill" id="progressFill"></div>
            </div>
          </div>

          <div class="sidebar-group" style="margin-top:auto; gap:6px;">
            <button type="button" class="xp-button" id="btnSwitchToBrush" ${activeEngine === "brush" ? "hidden" : ""} style="height:28px; font-size:11px; font-weight:bold;">
              🖌️ Sonuca Fırçayla İnce Ayar Yap
            </button>
            <button type="button" class="xp-button primary" id="btnRunAi" style="height:32px; font-size:12px; font-weight:bold;">
              🪄 Arka Planı Kaldır
            </button>
          </div>
        </aside>

        <!-- Right Viewport: Side-by-Side Preview -->
        <main class="bg-studio-viewport">
          <!-- Before / Mask Guide Card -->
          <div class="bg-preview-card">
            <div class="preview-card-header">
              <span id="leftHeaderTitle">📷 Orijinal Görsel & Maske Önizlemesi</span>
              <span>${srcW} × ${srcH} px</span>
            </div>
            <div class="preview-card-stage" id="leftPreviewStage">
              <img src="${sourceUrl}" alt="Orijinal" id="imgOriginal" hidden>
              <canvas id="origPreviewCanvas" style="cursor:crosshair;"></canvas>
            </div>
          </div>

          <!-- After Card (Checkerboard Transparent) -->
          <div class="bg-preview-card">
            <div class="preview-card-header">
              <span>✨ Arka Planı Kaldırılmış (Saydam PNG — Üzerinde Çizilebilir)</span>
              <span id="afterSizeTag">—</span>
            </div>
            <div class="preview-card-stage checkerboard" id="rightPreviewStage">
              <canvas id="afterCanvas" style="cursor:crosshair;"></canvas>
            </div>
          </div>
        </main>
      </div>

      <!-- Footer Bar -->
      <footer class="collage-footer">
        <div class="footer-left" style="align-items:center; flex-wrap:nowrap; overflow:hidden;">
          <div class="bg-zoom-bar">
            <button type="button" class="xp-button bg-zoom-btn" id="btnBgZoomOut" title="Uzaklaştır (Fare Tekerleği Aşağı)">🔍−</button>
            <span class="bg-zoom-label" id="bgZoomLabel">100%</span>
            <button type="button" class="xp-button bg-zoom-btn" id="btnBgZoomIn" title="Yakınlaştır (Fare Tekerleği Yukarı)">🔍+</button>
            <button type="button" class="xp-button bg-zoom-btn" id="btnBgZoomFit" title="Ekrana Sığdır">Sığdır</button>
          </div>
          <span class="info-tag" id="statusInfo" style="white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">Görsel hazır. Fare tekerleği (Scroll) ile yakınlaşıp ince rötuş yapabilirsiniz.</span>
        </div>
        <div class="footer-right">
          <button type="button" class="xp-button" id="btnCopyPng" disabled title="Saydam görseli panoya kopyala">📋 Kopyala</button>
          <button type="button" class="xp-button" id="btnOpenPaint" disabled>🎨 Paint'te Aç</button>
          <button type="button" class="xp-button" id="btnSaveDirect" disabled title="Mevcut görselin üzerine saydam PNG olarak doğrudan kaydet">💾 Kaydet (PNG)</button>
          <button type="button" class="xp-button primary" id="btnSavePng" disabled title="Yeni saydam PNG dosyası olarak masaüstüne kaydet">💾 Farklı Kaydet (PNG)</button>
        </div>
      </footer>
    </div>
  `;

  // Element References
  const q = (sel) => host.querySelector(sel);
  const colorControls = q("#colorControls");
  const brushControls = q("#brushControls");
  const bgTolerance = q("#bgTolerance");
  const valTolerance = q("#valTolerance");
  const bgFeather = q("#bgFeather");
  const valFeather = q("#valFeather");
  const pickedColorSwatch = q("#pickedColorSwatch");
  const pickedColorLabel = q("#pickedColorLabel");
  const btnResetColor = q("#btnResetColor");
  const btnBrushKeep = q("#btnBrushKeep");
  const btnBrushRemove = q("#btnBrushRemove");
  const bgBrushSize = q("#bgBrushSize");
  const valBrushSize = q("#valBrushSize");
  const bgBrushSoftness = q("#bgBrushSoftness");
  const valBrushSoftness = q("#valBrushSoftness");
  const chkShowMaskOverlay = q("#chkShowMaskOverlay");
  const btnBrushUndo = q("#btnBrushUndo");
  const btnBrushResetBase = q("#btnBrushResetBase");
  const btnBrushRestoreAll = q("#btnBrushRestoreAll");
  const btnBrushClearAll = q("#btnBrushClearAll");
  const btnSwitchToBrush = q("#btnSwitchToBrush");
  const leftHeaderTitle = q("#leftHeaderTitle");
  const leftPreviewStage = q("#leftPreviewStage");
  const rightPreviewStage = q("#rightPreviewStage");
  const btnBgZoomOut = q("#btnBgZoomOut");
  const btnBgZoomIn = q("#btnBgZoomIn");
  const btnBgZoomFit = q("#btnBgZoomFit");
  const bgZoomLabel = q("#bgZoomLabel");
  const progressCard = q("#progressCard");
  const progressText = q("#progressText");
  const progressFill = q("#progressFill");
  const btnRunAi = q("#btnRunAi");
  const origPreviewCanvas = q("#origPreviewCanvas");
  const origPreviewCtx = origPreviewCanvas.getContext("2d");
  const afterCanvas = q("#afterCanvas");
  const afterCtx = afterCanvas.getContext("2d", { willReadFrequently: true });
  const afterSizeTag = q("#afterSizeTag");
  const statusInfo = q("#statusInfo");
  const btnSaveDirect = q("#btnSaveDirect");
  const btnSavePng = q("#btnSavePng");
  const btnOpenPaint = q("#btnOpenPaint");
  const btnCopyPng = q("#btnCopyPng");

  // Offscreen GPU-composited mask overlay canvas (Green = keep strokes, Red = removed areas)
  // Avoids expensive full-image getImageData/putImageData loops on mousemove and wheel!
  const maskOverlayCanvas = document.createElement("canvas");
  maskOverlayCanvas.width = srcW;
  maskOverlayCanvas.height = srcH;
  const maskOverlayCtx = maskOverlayCanvas.getContext("2d");

  // Initialize original preview canvas
  origPreviewCanvas.width = srcW;
  origPreviewCanvas.height = srcH;
  origPreviewCtx.drawImage(sourceCanvas, 0, 0);

  afterCanvas.width = srcW;
  afterCanvas.height = srcH;
  afterCtx.drawImage(sourceCanvas, 0, 0);

  /**
   * Rebuilds `maskOverlayCanvas` once when switching modes, undoing, or after AI/Chroma finishes.
   */
  function rebuildMaskOverlay() {
    maskOverlayCtx.clearRect(0, 0, srcW, srcH);
    const overlayImg = maskOverlayCtx.createImageData(srcW, srcH);
    const od = overlayImg.data;
    const ad = afterCtx.getImageData(0, 0, srcW, srcH).data;
    const total = srcW * srcH;

    for (let i = 0; i < total; i++) {
      const pIdx = i * 4;
      const m = userMask[i];
      const alpha = ad[pIdx + 3];

      if (m === 1) {
        od[pIdx] = 34;
        od[pIdx + 1] = 197;
        od[pIdx + 2] = 94;
        od[pIdx + 3] = 135;
      } else if (m === 2) {
        od[pIdx] = 239;
        od[pIdx + 1] = 68;
        od[pIdx + 2] = 68;
        od[pIdx + 3] = 145;
      } else if (alpha < 128) {
        od[pIdx] = 220;
        od[pIdx + 1] = 55;
        od[pIdx + 2] = 55;
        od[pIdx + 3] = 95;
      }
    }
    maskOverlayCtx.putImageData(overlayImg, 0, 0);
  }

  /**
   * Fast GPU-accelerated render of `#origPreviewCanvas` (0ms per mousemove/zoom).
   */
  let hoverPos = null; // { x, y } in canvas coordinates
  function renderOrigMaskPreview() {
    origPreviewCtx.clearRect(0, 0, srcW, srcH);
    origPreviewCtx.drawImage(sourceCanvas, 0, 0);

    if (activeEngine === "brush" && showMaskOverlay) {
      origPreviewCtx.drawImage(maskOverlayCanvas, 0, 0);
    }

    if (activeEngine === "brush" && hoverPos) {
      origPreviewCtx.save();
      origPreviewCtx.beginPath();
      origPreviewCtx.arc(hoverPos.x, hoverPos.y, brushRadius, 0, Math.PI * 2);
      origPreviewCtx.lineWidth = Math.max(1, srcW / (450 * Math.max(1, viewZoom)));
      origPreviewCtx.strokeStyle =
        brushMode === "keep" ? "#16a34a" : "#dc2626";
      origPreviewCtx.fillStyle =
        brushMode === "keep"
          ? "rgba(34, 197, 94, 0.18)"
          : "rgba(239, 68, 68, 0.18)";
      origPreviewCtx.fill();
      origPreviewCtx.stroke();
      origPreviewCtx.restore();
    }
  }

  // --- Synchronized Scroll-Wheel Zoom & Pan for Both Preview Cards ---
  function getBaseFitDimensions(stageEl) {
    const cardEl = stageEl?.closest(".bg-preview-card");
    const cw = (cardEl?.clientWidth || stageEl?.clientWidth || 380) - 20;
    const ch = (cardEl ? cardEl.clientHeight - 28 : stageEl?.clientHeight || 340) - 20;
    const sw = Math.max(120, Math.min(cw, 1200));
    const sh = Math.max(120, Math.min(ch, 900));
    const scale = Math.min(sw / srcW, sh / srcH, 1);
    return {
      fitW: Math.max(40, Math.round(srcW * scale)),
      fitH: Math.max(40, Math.round(srcH * scale)),
    };
  }

  function applyViewZoom(nextZoom, focusClientX = null, focusClientY = null, activeStage = leftPreviewStage) {
    const prevZoom = viewZoom;
    viewZoom = Math.min(8, Math.max(0.5, Math.round(nextZoom * 100) / 100));
    if (bgZoomLabel) {
      bgZoomLabel.textContent = `${Math.round(viewZoom * 100)}%`;
    }

    let relX = 0.5;
    let relY = 0.5;
    let cursorOffsetX = 0;
    let cursorOffsetY = 0;

    if (activeStage && focusClientX !== null && focusClientY !== null) {
      const stageRect = activeStage.getBoundingClientRect();
      cursorOffsetX = focusClientX - stageRect.left;
      cursorOffsetY = focusClientY - stageRect.top;
      const canvasRect = origPreviewCanvas.getBoundingClientRect();
      if (canvasRect.width > 0 && canvasRect.height > 0) {
        relX = Math.min(1, Math.max(0, (focusClientX - canvasRect.left) / canvasRect.width));
        relY = Math.min(1, Math.max(0, (focusClientY - canvasRect.top) / canvasRect.height));
      }
    }

    const { fitW, fitH } = getBaseFitDimensions(activeStage || leftPreviewStage);
    if (Math.abs(viewZoom - 1) < 0.03) {
      viewZoom = 1;
      if (bgZoomLabel) bgZoomLabel.textContent = "100%";
      for (const c of [origPreviewCanvas, afterCanvas]) {
        c.style.maxWidth = "100%";
        c.style.maxHeight = "100%";
        c.style.width = "";
        c.style.height = "";
      }
      for (const st of [leftPreviewStage, rightPreviewStage]) {
        if (st) {
          st.classList.remove("is-zoomed");
          st.scrollLeft = 0;
          st.scrollTop = 0;
        }
      }
    } else {
      const targetW = Math.round(fitW * viewZoom);
      const targetH = Math.round(fitH * viewZoom);
      for (const c of [origPreviewCanvas, afterCanvas]) {
        c.style.maxWidth = "none";
        c.style.maxHeight = "none";
        c.style.width = `${targetW}px`;
        c.style.height = `${targetH}px`;
      }
      for (const st of [leftPreviewStage, rightPreviewStage]) {
        if (st) {
          st.classList.add("is-zoomed");
          if (focusClientX !== null && focusClientY !== null) {
            st.scrollLeft = Math.max(0, Math.round(relX * targetW - cursorOffsetX));
            st.scrollTop = Math.max(0, Math.round(relY * targetH - cursorOffsetY));
          } else if (prevZoom !== viewZoom) {
            st.scrollLeft = Math.max(0, Math.round((targetW - st.clientWidth) / 2));
            st.scrollTop = Math.max(0, Math.round((targetH - st.clientHeight) / 2));
          }
        }
      }
    }

    renderOrigMaskPreview();
  }

  let syncingScroll = false;
  function setupStageZoomAndScroll(stageEl, partnerEl) {
    if (!stageEl) return;

    stageEl.addEventListener(
      "wheel",
      (e) => {
        e.preventDefault();
        // Alt + Scroll adjusts brush size on the fly
        if (e.altKey) {
          const delta = e.deltaY < 0 ? 2 : -2;
          brushRadius = Math.min(120, Math.max(1, brushRadius + delta));
          bgBrushSize.value = String(brushRadius);
          valBrushSize.textContent = `${brushRadius} px`;
          renderOrigMaskPreview();
          return;
        }
        const factor = e.deltaY < 0 ? 1.22 : 1 / 1.22;
        applyViewZoom(viewZoom * factor, e.clientX, e.clientY, stageEl);
      },
      { passive: false },
    );

    stageEl.addEventListener("scroll", () => {
      if (syncingScroll || !partnerEl) return;
      syncingScroll = true;
      partnerEl.scrollLeft = stageEl.scrollLeft;
      partnerEl.scrollTop = stageEl.scrollTop;
      requestAnimationFrame(() => {
        syncingScroll = false;
      });
    });
  }

  setupStageZoomAndScroll(leftPreviewStage, rightPreviewStage);
  setupStageZoomAndScroll(rightPreviewStage, leftPreviewStage);

  if (btnBgZoomIn) {
    btnBgZoomIn.onclick = () => applyViewZoom(viewZoom * 1.35);
  }
  if (btnBgZoomOut) {
    btnBgZoomOut.onclick = () => applyViewZoom(viewZoom / 1.35);
  }
  if (btnBgZoomFit) {
    btnBgZoomFit.onclick = () => applyViewZoom(1);
  }

  function syncEngineUI() {
    colorControls.hidden = activeEngine !== "color";
    brushControls.hidden = activeEngine !== "brush";
    if (btnSwitchToBrush) {
      btnSwitchToBrush.hidden = activeEngine === "brush";
    }
    if (leftHeaderTitle) {
      leftHeaderTitle.textContent =
        activeEngine === "brush"
          ? "🖌️ Maske Önizlemesi (🟢 Yeşil: Kalacak | 🔴 Kırmızı: Silinecek)"
          : "📷 Orijinal Görsel (Renk seçmek için tıklayın)";
    }
    renderOrigMaskPreview();
  }

  function switchToBrushEngine() {
    activeEngine = "brush";
    const brushRadio = host.querySelector("input[name='bgEngine'][value='brush']");
    if (brushRadio) brushRadio.checked = true;
    syncEngineUI();
    statusInfo.textContent =
      "🖌️ Fırça modu aktif: Sol tık ile çizin, Sağ tık ile ters fırçayı (Sil ↔ Koru) uygulayın.";
  }

  if (btnSwitchToBrush) {
    btnSwitchToBrush.onclick = () => switchToBrushEngine();
  }

  // Mode Switch
  host.querySelectorAll("input[name='bgEngine']").forEach((radio) => {
    radio.onchange = (e) => {
      activeEngine = e.target.value;
      syncEngineUI();
      if (activeEngine === "color") {
        runColorMatting();
      } else if (activeEngine === "ai") {
        runAiSegmentation();
      } else if (activeEngine === "brush") {
        statusInfo.textContent =
          "🖌️ Fırça modu aktif: Kalmasını istediğiniz yerleri Yeşil, silinmesini istediğiniz yerleri Kırmızı ile çizin.";
      }
    };
  });

  // Brush Controls Event Listeners
  function setBrushMode(mode) {
    brushMode = mode;
    btnBrushKeep.classList.toggle("active", mode === "keep");
    btnBrushRemove.classList.toggle("active", mode === "remove");
    renderOrigMaskPreview();
  }
  btnBrushKeep.onclick = () => setBrushMode("keep");
  btnBrushRemove.onclick = () => setBrushMode("remove");

  bgBrushSize.oninput = () => {
    brushRadius = Number(bgBrushSize.value);
    valBrushSize.textContent = `${brushRadius} px`;
    renderOrigMaskPreview();
  };

  bgBrushSoftness.oninput = () => {
    brushSoftness = Number(bgBrushSoftness.value);
    valBrushSoftness.textContent = `%${brushSoftness}`;
  };

  chkShowMaskOverlay.onchange = () => {
    showMaskOverlay = chkShowMaskOverlay.checked;
    renderOrigMaskPreview();
  };

  function pushBrushUndo() {
    if (brushUndoStack.length >= 10) brushUndoStack.shift();
    const snapCanvas = document.createElement("canvas");
    snapCanvas.width = srcW;
    snapCanvas.height = srcH;
    snapCanvas.getContext("2d").drawImage(afterCanvas, 0, 0);
    brushUndoStack.push({
      snapCanvas,
      mask: new Uint8Array(userMask),
    });
    btnBrushUndo.disabled = false;
  }

  async function finalizeBrushChanges() {
    rebuildMaskOverlay();
    renderOrigMaskPreview();
    const blob = await new Promise((res) =>
      afterCanvas.toBlob(res, "image/png"),
    );
    if (!blob || disposed) return;
    processedBlob = blob;
    if (processedUrl) URL.revokeObjectURL(processedUrl);
    processedUrl = URL.createObjectURL(blob);
    const kb = `${(blob.size / 1024).toFixed(1)} KB`;
    afterSizeTag.textContent = `${afterCanvas.width} × ${afterCanvas.height} px (${kb})`;
    btnSaveDirect.disabled = false;
    btnSavePng.disabled = false;
    btnOpenPaint.disabled = false;
    if (btnCopyPng) btnCopyPng.disabled = false;
  }

  btnBrushUndo.onclick = async () => {
    const snap = brushUndoStack.pop();
    if (!snap) return;
    btnBrushUndo.disabled = brushUndoStack.length === 0;
    afterCtx.clearRect(0, 0, srcW, srcH);
    afterCtx.drawImage(snap.snapCanvas, 0, 0);
    userMask.set(snap.mask);
    await finalizeBrushChanges();
    statusInfo.textContent = "↩ Son fırça darbesi geri alındı.";
  };

  btnBrushResetBase.onclick = async () => {
    pushBrushUndo();
    userMask.fill(0);
    if (baseAutoImageData) {
      const imgData = afterCtx.createImageData(srcW, srcH);
      imgData.data.set(baseAutoImageData);
      afterCtx.putImageData(imgData, 0, 0);
    } else {
      afterCtx.clearRect(0, 0, srcW, srcH);
      afterCtx.drawImage(sourceCanvas, 0, 0);
    }
    await finalizeBrushChanges();
    statusInfo.textContent = "🔄 Fırça darbeleri temizlendi, otomatik sonuca dönüldü.";
  };

  btnBrushRestoreAll.onclick = async () => {
    pushBrushUndo();
    userMask.fill(1);
    afterCtx.clearRect(0, 0, srcW, srcH);
    afterCtx.drawImage(sourceCanvas, 0, 0);
    await finalizeBrushChanges();
    setBrushMode("remove");
    statusInfo.textContent =
      "🟢 Tüm görsel korundu. Silmek istediğiniz yerleri Kırmızı fırça ile çizebilirsiniz.";
  };

  btnBrushClearAll.onclick = async () => {
    pushBrushUndo();
    userMask.fill(2);
    afterCtx.clearRect(0, 0, srcW, srcH);
    await finalizeBrushChanges();
    setBrushMode("keep");
    statusInfo.textContent =
      "🔴 Tüm görsel silindi. Kalmasını istediğiniz yerleri Yeşil fırça ile çizebilirsiniz.";
  };

  // Interactive Brush Painting on BOTH #origPreviewCanvas and #afterCanvas
  let isBrushDrawing = false;
  let activeStrokeMode = "remove";
  let lastBrushPt = null;
  let workingAfterData = null;

  function getCanvasCoords(canvasEl, e) {
    const rect = canvasEl.getBoundingClientRect();
    if (!rect.width || !rect.height) return { x: 0, y: 0 };
    const x = Math.min(
      srcW - 1,
      Math.max(0, Math.round(((e.clientX - rect.left) / rect.width) * srcW)),
    );
    const y = Math.min(
      srcH - 1,
      Math.max(0, Math.round(((e.clientY - rect.top) / rect.height) * srcH)),
    );
    return { x, y };
  }

  function applyStrokeStep(pt0, pt1) {
    if (!workingAfterData) return;
    const dirty = applyBrushMaskStroke(workingAfterData, sourceImageData, userMask, {
      x0: pt0.x,
      y0: pt0.y,
      x1: pt1.x,
      y1: pt1.y,
      radius: brushRadius,
      softness: brushSoftness / 100,
      mode: activeStrokeMode,
    });
    // Only push the small dirty rectangle around the brush stroke (instant, 0 lag)
    afterCtx.putImageData(
      workingAfterData,
      0,
      0,
      dirty.minX,
      dirty.minY,
      dirty.width,
      dirty.height,
    );

    // Draw stroke segment directly onto GPU maskOverlayCanvas
    maskOverlayCtx.save();
    maskOverlayCtx.lineCap = "round";
    maskOverlayCtx.lineJoin = "round";
    maskOverlayCtx.lineWidth = brushRadius * 2;
    maskOverlayCtx.globalCompositeOperation = "source-over";
    maskOverlayCtx.strokeStyle =
      activeStrokeMode === "keep"
        ? "rgba(34, 197, 94, 0.52)"
        : "rgba(239, 68, 68, 0.55)";
    maskOverlayCtx.beginPath();
    maskOverlayCtx.moveTo(pt0.x, pt0.y);
    maskOverlayCtx.lineTo(pt1.x, pt1.y);
    maskOverlayCtx.stroke();
    maskOverlayCtx.restore();

    renderOrigMaskPreview();
  }

  function bindBrushSurface(canvasEl, isOriginalCard) {
    canvasEl.addEventListener("contextmenu", (e) => e.preventDefault());

    canvasEl.addEventListener("mousedown", (e) => {
      // Middle-click or Space + Left-click pans the zoomed preview stages
      if (e.button === 1 || (isSpaceDown && e.button === 0)) {
        e.preventDefault();
        isPanningStage = true;
        panStartX = e.clientX;
        panStartY = e.clientY;
        panScrollLeft = leftPreviewStage?.scrollLeft || 0;
        panScrollTop = leftPreviewStage?.scrollTop || 0;
        return;
      }

      const pt = getCanvasCoords(canvasEl, e);

      // In Color or AI mode, clicking on the Original card picks the background color (unless right-clicking or on afterCanvas)
      if (activeEngine !== "brush") {
        if (isOriginalCard && e.button === 0) {
          const pixel = sourceCtx.getImageData(pt.x, pt.y, 1, 1).data;
          targetColor = [pixel[0], pixel[1], pixel[2]];
          activeEngine = "color";
          const colorRadio = host.querySelector(
            "input[name='bgEngine'][value='color']",
          );
          if (colorRadio) colorRadio.checked = true;
          syncEngineUI();
          pickedColorSwatch.style.background = `rgb(${pixel[0]}, ${pixel[1]}, ${pixel[2]})`;
          pickedColorLabel.textContent = `RGB(${pixel[0]}, ${pixel[1]}, ${pixel[2]})`;
          btnResetColor.hidden = false;
          runColorMatting();
          return;
        }
        // Drawing on afterCanvas (or right-clicking) automatically activates Brush Fine-Tuning mode!
        switchToBrushEngine();
      }

      e.preventDefault();
      pushBrushUndo();
      isBrushDrawing = true;
      // Right mouse button inverts the selected brush mode (Keep <-> Remove) for fast editing
      if (e.button === 2) {
        activeStrokeMode = brushMode === "keep" ? "remove" : "keep";
      } else {
        activeStrokeMode = brushMode;
      }
      lastBrushPt = pt;
      hoverPos = pt;
      workingAfterData = afterCtx.getImageData(0, 0, srcW, srcH);
      applyStrokeStep(pt, pt);
    });

    canvasEl.addEventListener("mousemove", (e) => {
      if (isPanningStage) {
        const dx = e.clientX - panStartX;
        const dy = e.clientY - panStartY;
        for (const st of [leftPreviewStage, rightPreviewStage]) {
          if (st) {
            st.scrollLeft = panScrollLeft - dx;
            st.scrollTop = panScrollTop - dy;
          }
        }
        return;
      }
      const pt = getCanvasCoords(canvasEl, e);
      hoverPos = pt;
      if (isBrushDrawing) {
        applyStrokeStep(lastBrushPt || pt, pt);
        lastBrushPt = pt;
      } else if (activeEngine === "brush") {
        renderOrigMaskPreview();
      }
    });

    canvasEl.addEventListener("mouseleave", () => {
      hoverPos = null;
      if (!isBrushDrawing && activeEngine === "brush") {
        renderOrigMaskPreview();
      }
    });
  }

  bindBrushSurface(origPreviewCanvas, true);
  bindBrushSurface(afterCanvas, false);

  const onWinMouseUp = async () => {
    if (isPanningStage) {
      isPanningStage = false;
      return;
    }
    if (!isBrushDrawing || disposed) return;
    isBrushDrawing = false;
    lastBrushPt = null;
    workingAfterData = null;
    await finalizeBrushChanges();
    statusInfo.textContent =
      activeStrokeMode === "keep"
        ? "🟢 Çizilen bölge korundu (Nesneye dahil edildi)."
        : "🔴 Çizilen bölge arka plandan silindi.";
  };
  window.addEventListener("mouseup", onWinMouseUp);

  const onWinKeyDown = (e) => {
    if (disposed) return;
    if(!canHandleWorkspaceShortcut(host,e))return;
    const win = host.closest(".xp-window");
    if (win && (win.hidden || !win.classList.contains("active"))) return;
    if (e.code === "Space" && e.target.tagName !== "INPUT") {
      isSpaceDown = true;
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
      if (!btnBrushUndo.disabled) {
        e.preventDefault();
        btnBrushUndo.click();
      }
    }
  };
  const onWinKeyUp = (e) => {
    if (e.code === "Space") {
      isSpaceDown = false;
      isPanningStage = false;
    }
  };
  window.addEventListener("keydown", onWinKeyDown);
  window.addEventListener("keyup", onWinKeyUp);

  bgTolerance.oninput = () => {
    tolerance = Number(bgTolerance.value);
    valTolerance.textContent = tolerance;
    runColorMatting();
  };

  bgFeather.oninput = () => {
    feather = Number(bgFeather.value);
    valFeather.textContent = `${feather} px`;
    runColorMatting();
  };

  btnResetColor.onclick = () => {
    targetColor = null;
    pickedColorSwatch.style.background = "transparent";
    pickedColorLabel.textContent = "Otomatik (Kenarlar)";
    btnResetColor.hidden = true;
    runColorMatting();
  };

  function updateProgress(percent, msg) {
    if (disposed) return;
    progressCard.hidden = false;
    progressFill.style.width = `${Math.min(100, Math.max(0, percent))}%`;
    progressText.textContent = msg;
    statusInfo.textContent = msg;
  }

  // --- Run AI Background Removal (@imgly/background-removal via ./vendor/imgly-rembg.mjs) ---
  async function runAiSegmentation() {
    if (isProcessing) return;
    isProcessing = true;
    btnRunAi.disabled = true;
    updateProgress(10, "AI modeli hazırlanıyor…");

    try {
      let imglyModule = null;
      try {
        imglyModule = await import("./vendor/imgly-rembg.mjs");
      } catch {
        try {
          imglyModule = await import("@imgly/background-removal");
        } catch (err2) {
          console.warn("imgly import failed, falling back to smart matting:", err2);
        }
      }

      if (imglyModule && typeof imglyModule.removeBackground === "function") {
        updateProgress(20, "Görsel yapay zeka için hazırlanıyor…");
        const inputBlob = await new Promise((res) =>
          sourceCanvas.toBlob(res, "image/png"),
        );

        const blob = await imglyModule.removeBackground(inputBlob, {
          model: "small",
          progress: (key, current, total) => {
            if (key.startsWith("fetch:")) {
              const pct = Math.round(20 + (current / Math.max(1, total)) * 45);
              const mb = (current / (1024 * 1024)).toFixed(1);
              const totMb = (total / (1024 * 1024)).toFixed(1);
              updateProgress(
                pct,
                `AI sinir ağı yükleniyor… (${mb} / ${totMb} MB)`,
              );
              return;
            }
            const pct = Math.round(65 + (current / Math.max(1, total)) * 30);
            const stageLabels = {
              "compute:decode": "Görsel çözümleniyor…",
              "compute:inference": "Sinir ağı nesneyi tespit ediyor…",
              "compute:mask": "Kenar maskesi oluşturuluyor…",
              "compute:encode": "Saydam PNG işleniyor…",
            };
            updateProgress(pct, stageLabels[key] || "İşleniyor…");
          },
        });

        await displayBlobResult(blob);
        updateProgress(100, "✓ Arka plan yapay zeka ile kaldırıldı!");
      } else {
        updateProgress(50, "Akıllı kenar matlaştırma uygulanıyor…");
        await runColorMatting();
        updateProgress(100, "✓ Arka plan kaldırıldı.");
      }
    } catch (err) {
      console.warn("AI rembg fallback to color matting:", err);
      await runColorMatting();
      updateProgress(100, "✓ Arka plan kaldırıldı (Kroma hassasiyetini sol panelden ayarlayabilirsiniz).");
    } finally {
      isProcessing = false;
      btnRunAi.disabled = false;
      setTimeout(() => {
        if (!disposed) progressCard.hidden = true;
      }, 2500);
    }
  }

  // --- Run Color / Studio Matting ---
  async function runColorMatting() {
    afterCanvas.width = srcW;
    afterCanvas.height = srcH;
    afterCtx.clearRect(0, 0, srcW, srcH);
    afterCtx.drawImage(sourceCanvas, 0, 0, srcW, srcH);

    const imgData = afterCtx.getImageData(0, 0, srcW, srcH);
    removeColorBackground(imgData, {
      tolerance,
      feather,
      targetColor,
    });
    afterCtx.putImageData(imgData, 0, 0);

    const blob = await new Promise((res) =>
      afterCanvas.toBlob(res, "image/png"),
    );
    await displayBlobResult(blob);
    statusInfo.textContent = targetColor
      ? `✓ Seçilen arka plan rengi kaldırıldı (Tolerans: ${tolerance}).`
      : `✓ Düz/stüdyo arka plan algılandı ve kaldırıldı (Tolerans: ${tolerance}).`;
  }

  async function displayBlobResult(blob) {
    if (!blob || disposed) return;
    processedBlob = blob;
    if (processedUrl) URL.revokeObjectURL(processedUrl);
    processedUrl = URL.createObjectURL(blob);

    const img = new Image();
    await new Promise((res) => {
      img.onload = res;
      img.onerror = res;
      img.src = processedUrl;
    });

    afterCanvas.width = img.naturalWidth || img.width || srcW;
    afterCanvas.height = img.naturalHeight || img.height || srcH;
    afterCtx.clearRect(0, 0, afterCanvas.width, afterCanvas.height);
    afterCtx.drawImage(img, 0, 0);

    // Save automatic result as baseline for Brush Fine-Tuning reset
    baseAutoImageData = new Uint8ClampedArray(
      afterCtx.getImageData(0, 0, afterCanvas.width, afterCanvas.height).data,
    );
    userMask.fill(0);
    rebuildMaskOverlay();
    renderOrigMaskPreview();

    const kb = `${(blob.size / 1024).toFixed(1)} KB`;
    afterSizeTag.textContent = `${afterCanvas.width} × ${afterCanvas.height} px (${kb})`;
    btnSaveDirect.disabled = false;
    btnSavePng.disabled = false;
    btnOpenPaint.disabled = false;
    if (btnCopyPng) btnCopyPng.disabled = false;
  }

  if (btnCopyPng) {
    btnCopyPng.onclick = async () => {
      if (!processedBlob) return;
      try {
        const dataUrl = afterCanvas.toDataURL("image/png");
        window.__cxpClipboard = {
          dataUrl,
          width: afterCanvas.width,
          height: afterCanvas.height,
          timestamp: Date.now(),
        };
        if (window.convertorDesktop?.writeClipboard) {
          await window.convertorDesktop.writeClipboard({
            type: "image",
            dataUrl,
            ext: "png",
          });
        }
        notify("✓ Arka planı kaldırılmış saydam görsel panoya kopyalandı.");
      } catch {
        notify("Kopyalama başarısız oldu.");
      }
    };
  }

  btnRunAi.onclick = () => {
    if (activeEngine === "ai") {
      runAiSegmentation();
    } else {
      runColorMatting();
    }
  };

  // Direct Save (Overwrite existing desktop entry in-place as PNG)
  btnSaveDirect.onclick = async () => {
    if (!processedBlob) return;
    try {
      const kb = `${(processedBlob.size / 1024).toFixed(1)} KB`;
      const base = (entry.name || "resim").replace(/\.[^.]+$/, "");
      const pngName = `${base}.png`;
      if (overwrite && entry?.id) {
        const updated = await overwrite(entry.id, processedBlob);
        const finalName = updated?.name || pngName;
        entry.name = finalName;
        entry.ext = "png";
        entry.type = "image/png";
        const winEl = host.closest(".xp-window");
        if (winEl) {
          const titleSpan = winEl.querySelector(".xp-window-title > span");
          if (titleSpan) {
            titleSpan.textContent = `🪄 ${t("rembg_title") || "Arka Planı Kaldır"} - ${finalName}`;
          }
        }
        if (services.showBalloon) {
          services.showBalloon({
            title: "Görsel Güncellendi (PNG)",
            message: `✓ ${finalName} (${kb}) saydam PNG olarak kaydedildi.`,
          });
        }
        notify(`✓ ${finalName} (${kb}) saydam PNG olarak kaydedildi.`);
      } else if (save) {
        await save(processedBlob, pngName, afterCanvas.width, afterCanvas.height);
        notify(`✓ ${pngName} (${kb}) masaüstüne kaydedildi.`);
      }
    } catch (e) {
      notify(e.message || "Kaydetme hatası");
    }
  };

  // Save As New PNG on Desktop
  btnSavePng.onclick = async () => {
    if (!processedBlob) return;
    try {
      const base = (entry.name || "resim").replace(/\.[^.]+$/, "");
      const outName = `${base}-arka-plansiz.png`;
      const kb = `${(processedBlob.size / 1024).toFixed(1)} KB`;

      if (save) {
        await save(processedBlob, outName, afterCanvas.width, afterCanvas.height);
      } else if (window.convertorDesktop?.saveBlob) {
        const bytes = new Uint8Array(await processedBlob.arrayBuffer());
        await window.convertorDesktop.saveBlob(bytes, outName);
      }

      if (services.showBalloon) {
        services.showBalloon({
          title: "Arka Plan Kaldırıldı",
          message: `✓ ${outName} (${kb}) masaüstüne kaydedildi.`,
        });
      }
      notify(`✓ ${outName} (${kb}) masaüstüne kaydedildi.`);
    } catch (e) {
      notify(e.message || "Kaydetme hatası");
    }
  };

  // Open in Paint
  btnOpenPaint.onclick = () => {
    if (!processedBlob || !openPaint) return;
    const base = (entry.name || "resim").replace(/\.[^.]+$/, "");
    const paintUrl = URL.createObjectURL(processedBlob);
    openPaint({
      id: "rembg-" + Date.now(),
      name: `${base}-arka-plansiz.png`,
      url: paintUrl,
      previewURL: paintUrl,
      blob: processedBlob,
      file: processedBlob,
    });
  };

  // Auto-start segmentation on window open using the smart-selected engine
  setTimeout(() => {
    if (disposed) return;
    if (activeEngine === "color") {
      runColorMatting();
    } else {
      runAiSegmentation();
    }
  }, 150);

  return () => {
    disposed = true;
    window.removeEventListener("mouseup", onWinMouseUp);
    window.removeEventListener("keydown", onWinKeyDown);
    window.removeEventListener("keyup", onWinKeyUp);
    if (processedUrl) URL.revokeObjectURL(processedUrl);
    if (ownedSourceBlobUrl) URL.revokeObjectURL(ownedSourceBlobUrl);
  };
}
