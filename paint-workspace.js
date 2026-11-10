// MyFileDesktop — Windows XP Paint Studio (v0.10.2)
// Authentic 16-tool XP toolbox, dynamic sub-tool options pane, 28-color dual-palette,
// canvas margin sizing handles, Bezier curves, polygons, inline text, floating selection paste,
// 8 resize handles on selections, mouse-centered zoom, clipboard & file import, direct Save vs Save As,
// robust selection move/undo history and color undo.

import { t } from "./i18n.js";
import {
  paintCanvasSize,
  paintTextLayer,
  rememberPaintSnapshot,
} from "./shared/paint-model.js";
import {
  canHandleWorkspaceShortcut,
  isEditableTarget,
} from "./shared/ui-input.js";

const XP_PALETTE = [
  // Row 1 (darker / standard)
  "#000000",
  "#808080",
  "#800000",
  "#808000",
  "#008000",
  "#008080",
  "#000080",
  "#800080",
  "#808040",
  "#004040",
  "#0080ff",
  "#004080",
  "#8000ff",
  "#804000",
  // Row 2 (lighter / pastels)
  "#ffffff",
  "#c0c0c0",
  "#ff0000",
  "#ffff00",
  "#00ff00",
  "#00ffff",
  "#0000ff",
  "#ff00ff",
  "#ffff80",
  "#00ff80",
  "#80ffff",
  "#7f9db9",
  "#ff80ff",
  "#ff8040",
];

// Module-level shared clipboard across all open Paint workspace instances
let sharedPaintClipboard = null;

export async function mountPaintWorkspace(
  host,
  entry,
  services,
  initialOptions = {},
) {
  const { save, overwrite, notify, showBalloon } = services;
  let disposed = false;
  const windowListeners = [];
  function listenWindow(type, handler) {
    window.addEventListener(type, handler);
    windowListeners.push([type, handler]);
  }

  // Active Color Selection Target: 'primary' or 'secondary'
  let activeColorTarget = "primary";
  let primaryColor = "#000000";
  let secondaryColor = "#ffffff";

  // Active Tool & Tool Options
  let activeTool = "pencil";
  let strokeWidth = 2;
  let fillMode = "outline"; // 'outline' | 'filled' | 'fill-only'
  let brushShape = "circle"; // 'circle' | 'square'
  let brushSize = 4;
  let eraserSize = 12;
  let sprayRadius = 14;
  let transparentSelection = true;
  let zoomLevel = 1;
  let textSizeChosen = false;

  // Drawing Engine States
  let isDrawing = false;
  let startX = 0;
  let startY = 0;
  let snapshotBeforeDrag = null;
  let sprayInterval = null;

  // Curve (Bezier) State (0 = baseline, 1 = curve1, 2 = curve2)
  let curveState = { step: 0, p0: null, p1: null, c1: null, c2: null };

  // Polygon State
  let polyState = { active: false, vertices: [] };

  // Freeform Lasso State
  let freeformPoints = [];

  // Floating Selection State
  let floatingState = {
    active: false,
    x: 0,
    y: 0,
    width: 0,
    height: 0,
    isDragging: false,
    dragStartX: 0,
    dragStartY: 0,
    dragOffsetX: 0,
    dragOffsetY: 0,
    isResizing: false,
    resizeHandle: null,
    origX: 0,
    origY: 0,
    origW: 0,
    origH: 0,
    startMouseX: 0,
    startMouseY: 0,
    sourceCanvas: null, // Original snapshot before resizing
  };

  // Text Tool State
  let textState = {
    active: false,
    x: 0,
    y: 0,
    isBold: false,
    isItalic: false,
    isUnderline: false,
    isOpaque: false,
    fontSize: 16,
    fontFamily: "Tahoma",
  };
  let isTextDragging = false;
  let textDragStartX = 0;
  let textDragStartY = 0;
  let textInitialX = 0;
  let textInitialY = 0;

  // Canvas Dimensions
  let canvasW = 800;
  let canvasH = 600;

  // Loaded DOM Image if opening an existing file
  let loadedImage = null;
  if (entry) {
    if (entry.missing || entry.changed)
      throw Error("Kaynak dosya taşınmış veya değişmiş. Yeniden ekleyin.");
    if (entry.width && entry.height) paintCanvasSize(entry.width, entry.height);
    const nativeAssetId =
      entry.nativeId ||
      (entry.id &&
      !String(entry.id).startsWith("paint-") &&
      !String(entry.id).startsWith("rembg-")
        ? entry.id
        : null);
    let tempBlobUrl = null;
    if (entry.blob instanceof Blob) {
      tempBlobUrl = URL.createObjectURL(entry.blob);
    } else if (entry.file instanceof Blob && entry.file.size > 0) {
      tempBlobUrl = URL.createObjectURL(entry.file);
    }
    const candidates = [
      entry.url,
      nativeAssetId ? `cxp://app/asset/${nativeAssetId}?t=${Date.now()}` : null,
      tempBlobUrl,
      entry.previewURL,
    ].filter(Boolean);

    try {
      for (const src of candidates) {
        const img = new Image();
        img.crossOrigin = "anonymous";
        const ok = await new Promise((res) => {
          img.onload = () => res(true);
          img.onerror = () => res(false);
          img.src = src;
        });
        if (ok && img.naturalWidth > 0 && img.naturalHeight > 0) {
          loadedImage = img;
          const size = paintCanvasSize(img.naturalWidth, img.naturalHeight);
          if (
            src === entry.previewURL &&
            nativeAssetId &&
            entry.width * entry.height > size.width * size.height * 1.05
          )
            throw Error(
              "Bu biçimin yalnızca küçük resmi açılabiliyor. Paint için önce PNG veya JPG biçimine dönüştürün.",
            );
          canvasW = size.width;
          canvasH = size.height;
          break;
        }
      }
    } finally {
      if (tempBlobUrl) URL.revokeObjectURL(tempBlobUrl);
    }
    if (candidates.length && !loadedImage)
      throw Error(
        "Kaynak görsel açılamadı. Dosyayı yeniden ekleyin veya önce PNG/JPG biçimine dönüştürün.",
      );
  }

  // 1. Build XP Paint DOM Structure
  host.innerHTML = `
    <div class="xp-paint-studio">
      <!-- Hidden File & Color Pickers -->
      <input type="file" id="paintFileInput" accept="image/*" style="display:none;">
      <input type="file" id="paintPasteFileInput" accept="image/*" style="display:none;">
      <input type="color" id="paintCustomColorInput" style="display:none;" value="#000000">

      <!-- XP Menu Bar -->
      <nav class="xp-paint-menubar" role="menubar">
        <div class="paint-menu-item" data-menu-root="file"><span>Dosya</span>
          <div class="paint-dropdown">
            <button type="button" data-menu="direct-save">💾 Kaydet   Ctrl+S</button>
            <button type="button" data-menu="save-as">💾 Farklı / Kopya Kaydet...   Ctrl+Shift+S</button>
            <hr class="paint-menu-sep">
            <button type="button" data-menu="open-file">📂 Görsel Aç / Yükle...   Ctrl+O</button>
            <hr class="paint-menu-sep">
            <button type="button" data-menu="clear">Tuvali Temizle</button>
          </div>
        </div>
        <div class="paint-menu-item" data-menu-root="edit"><span>Düzen</span>
          <div class="paint-dropdown">
            <button type="button" data-menu="undo">↶ Geri Al   Ctrl+Z</button>
            <button type="button" data-menu="redo">↷ Yinele   Ctrl+Y</button>
            <hr class="paint-menu-sep">
            <button type="button" data-menu="cut">✂ Kes   Ctrl+X</button>
            <button type="button" data-menu="copy">📄 Kopyala   Ctrl+C</button>
            <button type="button" data-menu="paste">📋 Yapıştır   Ctrl+V</button>
            <button type="button" data-menu="paste-from">🖼 Dosyadan Yapıştır...</button>
            <button type="button" data-menu="select-all">Tümünü Seç   Ctrl+A</button>
          </div>
        </div>
        <div class="paint-menu-item" data-menu-root="image"><span>Görsel</span>
          <div class="paint-dropdown">
            <button type="button" data-menu="rotate-cw">↷ 90° Sağa Döndür</button>
            <button type="button" data-menu="flip-h">↔ Yatay Çevir</button>
            <button type="button" data-menu="flip-v">↕ Dikey Çevir</button>
            <button type="button" data-menu="invert">Tersine Çevir (Invert)</button>
          </div>
        </div>
        <div class="paint-menubar-right">
          <button type="button" class="xp-button primary" id="btnDirectSave" title="Mevcut dosyaya kaydet (Ctrl+S)">
            💾 Kaydet
          </button>
          <button type="button" class="xp-button" id="btnQuickSave" title="Farklı isim veya formatta kaydet (Ctrl+Shift+S)">
            💾 Farklı Kaydet...
          </button>
        </div>
      </nav>

      <div class="xp-paint-body">
        <!-- Left Toolbox (2 columns) -->
        <aside class="xp-paint-toolbox">
          <div class="tools-grid">
            <button type="button" class="tool-btn" data-tool="select-free" title="Serbest Seçim (Kement)">
              <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.2" stroke-dasharray="2 2"><path d="M4 2 C 10 0, 15 5, 12 11 C 9 15, 3 14, 2 9 C 1 5, 2 3, 4 2 Z"/></svg>
            </button>
            <button type="button" class="tool-btn" data-tool="select-rect" title="Dikdörtgen Seçim">
              <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.2" stroke-dasharray="2 2"><rect x="2" y="2" width="12" height="12"/></svg>
            </button>
            <button type="button" class="tool-btn" data-tool="eraser" title="Silgi">🧹</button>
            <button type="button" class="tool-btn" data-tool="fill" title="Boya Kovası">🪣</button>
            <button type="button" class="tool-btn" data-tool="picker" title="Renk Damlalığı">
              <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor"><path d="M13.5 1.5 C 14.5 2.5, 14.5 3.5, 13 5 L 10.5 7.5 L 9 6 L 11.5 3.5 C 12 2, 12.5 1, 13.5 1.5 Z M 9.5 7 L 4.5 12 L 2 14 L 4 11.5 L 9 6.5 Z"/></svg>
            </button>
            <button type="button" class="tool-btn" data-tool="magnifier" title="Büyüteç (Sol Tık: Yakınlaştır, Sağ Tık: Uzaklaştır)">🔎</button>
            <button type="button" class="tool-btn active" data-tool="pencil" title="Kalem">✏</button>
            <button type="button" class="tool-btn" data-tool="brush" title="Fırça">🖌</button>
            <button type="button" class="tool-btn" data-tool="airbrush" title="Püskürtme (Sprey)">💨</button>
            <button type="button" class="tool-btn" data-tool="text" title="Yazı">🅰</button>
            <button type="button" class="tool-btn" data-tool="line" title="Çizgi">📏</button>
            <button type="button" class="tool-btn" data-tool="curve" title="Eğri Çizgi (Bezier)">〰</button>
            <button type="button" class="tool-btn" data-tool="rect" title="Dikdörtgen">▭</button>
            <button type="button" class="tool-btn" data-tool="polygon" title="Çokgen">⬡</button>
            <button type="button" class="tool-btn" data-tool="ellipse" title="Elips">⬭</button>
            <button type="button" class="tool-btn" data-tool="round-rect" title="Yuvarlak Köşeli Dikdörtgen">▢</button>
          </div>

          <!-- Dynamic Sub-tool Options Pane below Toolbox -->
          <div class="tool-options-pane" id="toolOptionsPane">
            <!-- Rendered dynamically by renderToolOptionsPane() -->
          </div>
        </aside>

        <!-- Main Viewport -->
        <main class="xp-paint-viewport" id="paintViewport">
          <div class="xp-paint-stage-wrapper" id="paintStageWrapper">
            <div class="xp-paint-stage" id="paintStage" style="width:${canvasW}px; height:${canvasH}px;">
              <canvas id="paintCanvas" width="${canvasW}" height="${canvasH}"></canvas>

              <!-- Floating selection layer with 8 resize handles -->
              <div class="paint-floating-selection" id="floatingSelection" hidden>
                <canvas id="floatingCanvas"></canvas>
                <div class="f-handle f-nw" data-handle="nw"></div>
                <div class="f-handle f-n" data-handle="n"></div>
                <div class="f-handle f-ne" data-handle="ne"></div>
                <div class="f-handle f-w" data-handle="w"></div>
                <div class="f-handle f-e" data-handle="e"></div>
                <div class="f-handle f-sw" data-handle="sw"></div>
                <div class="f-handle f-s" data-handle="s"></div>
                <div class="f-handle f-se" data-handle="se"></div>
              </div>

              <!-- Authentic XP Floating Text Toolbar & Overlay -->
              <div class="paint-text-overlay" id="textOverlay" hidden>
                <div class="paint-text-toolbar" id="textToolbar">
                  <span class="paint-text-drag-grip" title="Metin kutusunu taşımak için sürükleyin">⋮⋮</span>
                  <select id="textFontFamily" class="xp-select-sm" title="Yazı Tipi">
                    <option value="Tahoma" selected>Tahoma</option>
                    <option value="Arial">Arial</option>
                    <option value="Times New Roman">Times New Roman</option>
                    <option value="Courier New">Courier New</option>
                    <option value="Verdana">Verdana</option>
                    <option value="Comic Sans MS">Comic Sans MS</option>
                    <option value="Impact">Impact</option>
                  </select>
                  <select id="textFontSize" class="xp-select-sm" title="Boyut">
                    <option value="9">9</option>
                    <option value="10">10</option>
                    <option value="11">11</option>
                    <option value="12">12</option>
                    <option value="14">14</option>
                    <option value="16" selected>16</option>
                    <option value="18">18</option>
                    <option value="20">20</option>
                    <option value="24">24</option>
                    <option value="28">28</option>
                    <option value="36">36</option>
                    <option value="48">48</option>
                    <option value="72">72</option>
                  </select>
                  <button type="button" class="xp-btn-toggle" id="btnTextBold" title="Kalın"><b>B</b></button>
                  <button type="button" class="xp-btn-toggle" id="btnTextItalic" title="İtalik"><i>I</i></button>
                  <button type="button" class="xp-btn-toggle" id="btnTextUnderline" title="Altı Çizili"><u>U</u></button>
                  <button type="button" class="xp-btn-toggle" id="btnTextOpaque" title="Arka Plan Dolgusu (Saydam / Opak)">▨</button>
                  <button type="button" class="xp-btn-sm primary" id="btnTextDone" title="Tamamla (Ctrl+Enter)">✓ Tamamla</button>
                  <button type="button" class="xp-btn-sm" id="btnTextCancel" title="İptal (Esc)">✕</button>
                </div>
                <textarea id="textInput" placeholder="Metin yazın..." rows="2" maxlength="10000" aria-label="Görsele eklenecek metin"></textarea>
              </div>

              <!-- Canvas Resize Handles (Classic XP: Right, Bottom, Bottom-Right) -->
              <div class="canvas-handle handle-e" data-handle="e" title="Genişliği Değiştir"></div>
              <div class="canvas-handle handle-s" data-handle="s" title="Yüksekliği Değiştir"></div>
              <div class="canvas-handle handle-se" data-handle="se" title="Boyutu Değiştir"></div>
            </div>
          </div>
        </main>
      </div>

      <!-- Bottom Palette & Status Bar -->
      <footer class="xp-paint-footer">
        <div class="xp-palette">
          <div class="active-swatches">
            <div class="swatch-secondary" id="swatchSecondary" style="background:${secondaryColor};" title="İkincil Renk (Sağ Tık veya Seçmek İçin Tıkla)"></div>
            <div class="swatch-primary active-target" id="swatchPrimary" style="background:${primaryColor};" title="Birincil Renk (Sol Tık veya Seçmek İçin Tıkla)"></div>
          </div>
          <div class="color-grid">
            ${XP_PALETTE.map(
              (col) => `
              <div class="color-box" style="background:${col};" data-color="${col}" title="${col}"></div>
            `,
            ).join("")}
          </div>
          <button type="button" class="xp-palette-btn" id="btnEditColors" title="Gelişmiş Renk Seçiciyi Aç">
            🎨 Renkler...
          </button>
        </div>
        <div class="xp-paint-statusbar">
          <span class="status-cell status-help" id="statusHelp">Çizim yapmak veya şekil yerleştirmek için fareyi sürükleyin.</span>
          <span class="status-cell status-zoom-controls">
            <button type="button" class="paint-zoom-btn" id="btnPaintZoomOut" title="Uzaklaştır (Ctrl + Tekerlek)">−</button>
            <span id="statusZoomText" class="paint-zoom-label" title="Yakınlaştırma Oranı">100%</span>
            <button type="button" class="paint-zoom-btn" id="btnPaintZoomIn" title="Yakınlaştır (Ctrl + Tekerlek)">+</button>
            <button type="button" class="paint-zoom-btn" id="btnPaintZoomFit" title="Ekrana Sığdır">↔ Sığdır</button>
            <button type="button" class="paint-zoom-btn" id="btnPaintZoom100" title="Gerçek Boyut (100%)">1:1</button>
          </span>
          <span class="status-cell status-coords" id="statusCoords">0, 0 px</span>
          <span class="status-cell status-size" id="statusSize">${canvasW} × ${canvasH} px</span>
          <span class="status-cell status-filesize" id="statusFileSize" title="Tahmini Dosya Boyutu">...</span>
        </div>
      </footer>

      <!-- Root-Level Paint Context Menu (Unscaled by canvas zoom!) -->
      <div class="xp-paint-context-menu" id="selectionContextMenu" hidden style="display:none; z-index:5000;">
        <button type="button" data-sel-act="copy">📋 Kopyala (Ctrl+C)</button>
        <button type="button" data-sel-act="cut">✂ Kes (Ctrl+X)</button>
        <button type="button" data-sel-act="paste">📋 Yapıştır (Ctrl+V)</button>
        <button type="button" data-sel-act="select-all">▣ Tümünü Seç (Ctrl+A)</button>
        <hr class="paint-menu-sep">
        <button type="button" data-sel-act="delete">🗑 Seçimi Sil</button>
        <button type="button" data-sel-act="flip-h">↔ Yatay Çevir</button>
        <button type="button" data-sel-act="flip-v">↕ Dikey Çevir</button>
        <hr class="paint-menu-sep">
        <button type="button" data-sel-act="commit">✓ Seçimi Sabitle</button>
      </div>

      <!-- XP Save As Modal Dialog -->
      <div class="xp-paint-modal-backdrop" id="saveModal" hidden>
        <div class="xp-paint-modal">
          <div class="modal-titlebar">
            <span>💾 ${t("paint_save_copy") || "Kopya Olarak Kaydet"}</span>
            <button type="button" class="modal-close" id="modalClose" aria-label="Kapat">×</button>
          </div>
          <div class="modal-body">
            <div class="modal-field">
              <label for="saveFilename">Dosya Adı:</label>
              <input type="text" id="saveFilename" class="xp-input" value="resim-duzenlendi">
            </div>
            <div class="modal-field">
              <label for="saveFormat">Kayıt Türü:</label>
              <select id="saveFormat" class="xp-select">
                <option value="png" selected>PNG (*.png) — Kayıpsız netlik & şeffaflık</option>
                <option value="jpeg">JPEG (*.jpg) — Optimize dosya boyutu</option>
                <option value="webp">WebP (*.webp) — Modern web formatı</option>
              </select>
            </div>
            <small>PNG/WebP şeffaflığı korur. JPG şeffaf alanları beyaz yapar; JPG ve WebP kaliteye bağlı kayıplı sıkıştırılır.</small>
            <div class="modal-field" id="qualityRow" hidden>
              <label for="saveQuality">Kalite:</label>
              <div class="quality-wrap">
                <input type="range" id="saveQuality" min="40" max="100" value="92">
                <output id="saveQualityVal">92%</output>
              </div>
            </div>
            <div class="modal-size-box" id="saveSizeBox">
              <span class="size-icon">📁</span>
              <div>
                <strong>Tahmini Dosya Boyutu:</strong>
                <span id="saveCalculatedSize">Hesaplanıyor…</span>
              </div>
            </div>
          </div>
          <div class="modal-footer">
            <button type="button" class="xp-button primary" id="btnConfirmSave">💾 Kaydet</button>
            <button type="button" class="xp-button" id="btnCancelSave">Vazgeç</button>
          </div>
        </div>
      </div>
    </div>
  `;

  // 2. Select Elements
  const q = (sel) => host.querySelector(sel);
  const canvas = q("#paintCanvas");
  const stage = q("#paintStage");
  const stageWrapper = q("#paintStageWrapper");
  const paintViewport = q("#paintViewport");
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  const statusCoords = q("#statusCoords");
  const statusSize = q("#statusSize");
  const statusHelp = q("#statusHelp");
  const swatchPrimary = q("#swatchPrimary");
  const swatchSecondary = q("#swatchSecondary");
  const toolOptionsPane = q("#toolOptionsPane");
  const floatingSelection = q("#floatingSelection");
  const floatingCanvas = q("#floatingCanvas");
  const floatingCtx = floatingCanvas.getContext("2d", {
    willReadFrequently: true,
  });
  const selectionContextMenu = q("#selectionContextMenu");
  const textOverlay = q("#textOverlay");
  const textToolbar = q("#textToolbar");
  const textInput = q("#textInput");
  const textFontFamily = q("#textFontFamily");
  const textFontSize = q("#textFontSize");
  const btnTextBold = q("#btnTextBold");
  const btnTextItalic = q("#btnTextItalic");
  const btnTextUnderline = q("#btnTextUnderline");
  const btnTextOpaque = q("#btnTextOpaque");
  const btnTextDone = q("#btnTextDone");
  const btnTextCancel = q("#btnTextCancel");
  const paintFileInput = q("#paintFileInput");
  const paintPasteFileInput = q("#paintPasteFileInput");
  const paintCustomColorInput = q("#paintCustomColorInput");
  const btnEditColors = q("#btnEditColors");

  // Undo / Redo History Stack
  const undoStack = [];
  const redoStack = [];

  function resetInteractions() {
    curveState = { step: 0, p0: null, p1: null, c1: null, c2: null };
    polyState = { active: false, vertices: [] };
    freeformPoints = [];
    isDrawing = false;
    snapshotBeforeDrag = null;
    if (sprayInterval) {
      clearInterval(sprayInterval);
      sprayInterval = null;
    }
  }

  function captureSnapshot() {
    let floating = null;
    if (
      floatingState.active &&
      floatingCanvas.width > 0 &&
      floatingCanvas.height > 0
    ) {
      floating = {
        active: true,
        x: floatingState.x,
        y: floatingState.y,
        width: floatingState.width,
        height: floatingState.height,
        canvasData: floatingCtx.getImageData(
          0,
          0,
          floatingCanvas.width,
          floatingCanvas.height,
        ),
        fw: floatingCanvas.width,
        fh: floatingCanvas.height,
      };
    }
    return {
      width: canvas.width,
      height: canvas.height,
      canvasData: ctx.getImageData(0, 0, canvas.width, canvas.height),
      floating,
      primaryColor,
      secondaryColor,
    };
  }

  function restoreSnapshot(snap) {
    if (!snap || !snap.canvasData) return;

    if (canvas.width !== snap.width || canvas.height !== snap.height) {
      canvas.width = snap.width;
      canvas.height = snap.height;
      stage.style.width = canvas.width + "px";
      stage.style.height = canvas.height + "px";
      statusSize.textContent = `${canvas.width} × ${canvas.height} px`;
      applyZoom();
    }

    ctx.putImageData(snap.canvasData, 0, 0);

    if (snap.floating && snap.floating.active && snap.floating.canvasData) {
      floatingState.active = true;
      floatingState.x = snap.floating.x;
      floatingState.y = snap.floating.y;
      floatingState.width = snap.floating.width;
      floatingState.height = snap.floating.height;
      floatingCanvas.width = snap.floating.fw;
      floatingCanvas.height = snap.floating.fh;
      floatingCtx.putImageData(snap.floating.canvasData, 0, 0);
      floatingSelection.style.left = floatingState.x + "px";
      floatingSelection.style.top = floatingState.y + "px";
      floatingSelection.style.width = floatingState.width + "px";
      floatingSelection.style.height = floatingState.height + "px";
      floatingSelection.hidden = false;
      floatingSelection.style.display = "block";
    } else {
      floatingState.active = false;
      floatingSelection.hidden = true;
      floatingSelection.style.display = "none";
      floatingState.sourceCanvas = null;
    }

    if (snap.textEdit && snap.textEdit.active) {
      floatingState.active = false;
      floatingSelection.hidden = true;
      floatingSelection.style.display = "none";
      floatingState.sourceCanvas = null;

      textState = {
        active: true,
        x: snap.textEdit.x,
        y: snap.textEdit.y,
        isBold: snap.textEdit.isBold,
        isItalic: snap.textEdit.isItalic,
        isUnderline: snap.textEdit.isUnderline,
        isOpaque: snap.textEdit.isOpaque,
        fontSize: snap.textEdit.fontSize,
        fontFamily: snap.textEdit.fontFamily,
      };
      positionTextOverlay();
      textOverlay.hidden = false;
      textOverlay.style.display = "flex";
      textInput.value = snap.textEdit.text;
      textFontFamily.value = textState.fontFamily;
      textFontSize.value = String(textState.fontSize);
      btnTextBold.classList.toggle("active", textState.isBold);
      btnTextItalic.classList.toggle("active", textState.isItalic);
      btnTextUnderline.classList.toggle("active", textState.isUnderline);
      btnTextOpaque.classList.toggle("active", textState.isOpaque);
      updateTextInputStyles();
      setTimeout(() => textInput.focus(), 20);
    } else {
      textState.active = false;
      textOverlay.hidden = true;
      textOverlay.style.display = "none";
    }

    if (snap.primaryColor) primaryColor = snap.primaryColor;
    if (snap.secondaryColor) secondaryColor = snap.secondaryColor;
    updateSwatchStates();
    updateCalculatedSize();
  }

  function pushUndo() {
    rememberPaintSnapshot(
      undoStack,
      redoStack,
      undoStack,
      captureSnapshot(),
      true,
    );
  }

  function saveCanvasSnapshot() {
    pushUndo();
  }

  function performUndo() {
    closeAllMenus();
    if (textState.active) {
      cancelText();
    }
    resetInteractions();

    if (!undoStack.length) return;
    const prevSnap = undoStack.pop();
    rememberPaintSnapshot(undoStack, redoStack, redoStack, captureSnapshot());
    restoreSnapshot(prevSnap);
  }

  function performRedo() {
    closeAllMenus();
    if (textState.active) {
      cancelText();
    }
    resetInteractions();

    if (!redoStack.length) return;
    const nextSnap = redoStack.pop();
    rememberPaintSnapshot(undoStack, redoStack, undoStack, captureSnapshot());
    restoreSnapshot(nextSnap);
  }

  // Draw Initial Content
  if (loadedImage) {
    ctx.drawImage(loadedImage, 0, 0);
  } else {
    ctx.fillStyle = secondaryColor;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }
  saveCanvasSnapshot();

  // 3. Dropdown Menu Behaviors
  function closeAllMenus() {
    host
      .querySelectorAll(".paint-menu-item")
      .forEach((m) => m.classList.remove("open"));
    if (selectionContextMenu) {
      selectionContextMenu.hidden = true;
      selectionContextMenu.style.display = "none";
    }
  }

  function openPaintContextMenu(clientX, clientY) {
    host
      .querySelectorAll(".paint-menu-item")
      .forEach((m) => m.classList.remove("open"));
    if (!selectionContextMenu) return;
    const studioEl = host.querySelector(".xp-paint-studio") || host;
    const rect = studioEl.getBoundingClientRect();
    const x = Math.max(4, Math.min(clientX - rect.left, rect.width - 175));
    const y = Math.max(4, Math.min(clientY - rect.top, rect.height - 230));
    selectionContextMenu.style.left = `${x}px`;
    selectionContextMenu.style.top = `${y}px`;
    selectionContextMenu.hidden = false;
    selectionContextMenu.style.display = "block";
  }

  host.querySelectorAll(".paint-menu-item").forEach((item) => {
    item.addEventListener("click", (e) => {
      e.stopPropagation();
      const wasOpen = item.classList.contains("open");
      closeAllMenus();
      if (!wasOpen) {
        item.classList.add("open");
      }
    });
  });

  host.querySelectorAll(".paint-dropdown button").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      closeAllMenus();
    });
  });

  const onDocClick = (e) => {
    if (
      !e.target.closest(".paint-menu-item") &&
      !e.target.closest("#selectionContextMenu")
    ) {
      closeAllMenus();
    }
  };
  document.addEventListener("click", onDocClick);

  // 4. Dynamic Sub-Tool Options Pane Rendering
  function renderToolOptionsPane() {
    let html = "";
    if (activeTool === "pencil") {
      html = `
        <div class="stroke-width-picker">
          ${[1, 2, 3, 4]
            .map(
              (w) => `
            <div class="stroke-opt ${strokeWidth === w ? "active" : ""}" data-w="${w}">
              <span style="height:${w}px; width:28px;"></span>
            </div>
          `,
            )
            .join("")}
        </div>
      `;
    } else if (activeTool === "brush") {
      html = `
        <div class="brush-clean-grid">
          <div class="brush-opt ${brushShape === "circle" && brushSize === 3 ? "active" : ""}" data-shape="circle" data-size="3" title="Yuvarlak 3px">
            <span class="brush-circle" style="width:3px; height:3px;"></span>
          </div>
          <div class="brush-opt ${brushShape === "square" && brushSize === 4 ? "active" : ""}" data-shape="square" data-size="4" title="Kare 4px">
            <span class="brush-square" style="width:4px; height:4px;"></span>
          </div>
          <div class="brush-opt ${brushShape === "circle" && brushSize === 7 ? "active" : ""}" data-shape="circle" data-size="7" title="Yuvarlak 7px">
            <span class="brush-circle" style="width:7px; height:7px;"></span>
          </div>
          <div class="brush-opt ${brushShape === "square" && brushSize === 8 ? "active" : ""}" data-shape="square" data-size="8" title="Kare 8px">
            <span class="brush-square" style="width:8px; height:8px;"></span>
          </div>
          <div class="brush-opt ${brushShape === "circle" && brushSize === 12 ? "active" : ""}" data-shape="circle" data-size="12" title="Yuvarlak 12px">
            <span class="brush-circle" style="width:12px; height:12px;"></span>
          </div>
          <div class="brush-opt ${brushShape === "square" && brushSize === 14 ? "active" : ""}" data-shape="square" data-size="14" title="Kare 14px">
            <span class="brush-square" style="width:14px; height:14px;"></span>
          </div>
        </div>
      `;
    } else if (activeTool === "eraser") {
      html = `
        <div class="eraser-clean-picker">
          ${[4, 8, 14, 22]
            .map(
              (sz) => `
            <div class="eraser-opt ${eraserSize === sz ? "active" : ""}" data-sz="${sz}" title="Silgi ${sz}px">
              <span style="width:${sz}px; height:${sz}px;"></span>
            </div>
          `,
            )
            .join("")}
        </div>
      `;
    } else if (activeTool === "airbrush") {
      html = `
        <div class="airbrush-clean-grid">
          ${[8, 14, 22, 36]
            .map(
              (r) => `
            <div class="airbrush-opt ${sprayRadius === r ? "active" : ""}" data-r="${r}" title="Püskürtme ${r}px">
              <span class="spray-dot" style="width:${Math.round(r / 2.5) + 3}px; height:${Math.round(r / 2.5) + 3}px;"></span>
            </div>
          `,
            )
            .join("")}
        </div>
      `;
    } else if (["line", "curve"].includes(activeTool)) {
      html = `
        <div class="stroke-width-picker">
          ${[1, 2, 3, 5, 8]
            .map(
              (w) => `
            <div class="stroke-opt ${strokeWidth === w ? "active" : ""}" data-w="${w}">
              <span style="height:${w}px; width:28px;"></span>
            </div>
          `,
            )
            .join("")}
        </div>
      `;
    } else if (
      ["rect", "ellipse", "round-rect", "polygon"].includes(activeTool)
    ) {
      html = `
        <div class="shape-fill-picker">
          <div class="fill-opt ${fillMode === "outline" ? "active" : ""}" data-fill="outline" title="Yalnızca Çerçeve (Birincil Renk)">
            <div class="shape-preview outline-only"></div>
          </div>
          <div class="fill-opt ${fillMode === "filled" ? "active" : ""}" data-fill="filled" title="Çerçeve ve Dolgu (Birincil + İkincil Renk)">
            <div class="shape-preview filled-both"></div>
          </div>
          <div class="fill-opt ${fillMode === "fill-only" ? "active" : ""}" data-fill="fill-only" title="Yalnızca Dolgu (İkincil Renk)">
            <div class="shape-preview fill-only"></div>
          </div>
        </div>
        <div class="stroke-width-picker" style="margin-top:6px;">
          ${[1, 2, 3, 5]
            .map(
              (w) => `
            <div class="stroke-opt ${strokeWidth === w ? "active" : ""}" data-w="${w}">
              <span style="height:${w}px; width:28px;"></span>
            </div>
          `,
            )
            .join("")}
        </div>
      `;
    } else if (["select-rect", "select-free"].includes(activeTool)) {
      html = `
        <div class="selection-mode-picker">
          <div class="select-opt ${!transparentSelection ? "active" : ""}" data-trans="false" title="Opak Seçim (Arka plan dahil)">
            <div class="sel-box-opaque"></div>
          </div>
          <div class="select-opt ${transparentSelection ? "active" : ""}" data-trans="true" title="Saydam Seçim (İkincil renk saydam)">
            <div class="sel-box-trans"></div>
          </div>
        </div>
      `;
    } else if (activeTool === "magnifier") {
      html = `
        <div class="zoom-picker">
          <div class="zoom-opt" data-zoom="fit" style="grid-column: span 2;">↔ Sığdır</div>
          ${[0.25, 0.5, 1, 2, 4, 8]
            .map(
              (z) => `
            <div class="zoom-opt ${Math.abs(zoomLevel - z) < 0.03 ? "active" : ""}" data-zoom="${z}">${z}×</div>
          `,
            )
            .join("")}
        </div>
      `;
    } else {
      html = `<div class="opts-empty">—</div>`;
    }

    toolOptionsPane.innerHTML = html;
  }

  // Handle clicks inside Tool Options Pane
  toolOptionsPane.addEventListener("click", (e) => {
    const strokeOpt = e.target.closest(".stroke-opt");
    if (strokeOpt) {
      strokeWidth = Number(strokeOpt.dataset.w) || 2;
      toolOptionsPane
        .querySelectorAll(".stroke-opt")
        .forEach((el) => el.classList.remove("active"));
      strokeOpt.classList.add("active");
      return;
    }
    const fillOpt = e.target.closest(".fill-opt");
    if (fillOpt) {
      fillMode = fillOpt.dataset.fill;
      toolOptionsPane
        .querySelectorAll(".fill-opt")
        .forEach((el) => el.classList.remove("active"));
      fillOpt.classList.add("active");
      return;
    }
    const brushOpt = e.target.closest(".brush-opt");
    if (brushOpt) {
      brushShape = brushOpt.dataset.shape;
      brushSize = Number(brushOpt.dataset.size);
      toolOptionsPane
        .querySelectorAll(".brush-opt")
        .forEach((el) => el.classList.remove("active"));
      brushOpt.classList.add("active");
      return;
    }
    const eraserOpt = e.target.closest(".eraser-opt");
    if (eraserOpt) {
      eraserSize = Number(eraserOpt.dataset.sz);
      toolOptionsPane
        .querySelectorAll(".eraser-opt")
        .forEach((el) => el.classList.remove("active"));
      eraserOpt.classList.add("active");
      return;
    }
    const airOpt = e.target.closest(".airbrush-opt");
    if (airOpt) {
      sprayRadius = Number(airOpt.dataset.r);
      toolOptionsPane
        .querySelectorAll(".airbrush-opt")
        .forEach((el) => el.classList.remove("active"));
      airOpt.classList.add("active");
      return;
    }
    const selOpt = e.target.closest(".select-opt");
    if (selOpt) {
      transparentSelection = selOpt.dataset.trans === "true";
      toolOptionsPane
        .querySelectorAll(".select-opt")
        .forEach((el) => el.classList.remove("active"));
      selOpt.classList.add("active");
      if (floatingState.active && floatingState.sourceCanvas) {
        applySelectionTransparency(
          floatingCanvas,
          floatingCtx,
          floatingState.sourceCanvas,
        );
      }
      return;
    }
    const zoomOpt = e.target.closest(".zoom-opt");
    if (zoomOpt) {
      if (zoomOpt.dataset.zoom === "fit") {
        zoomLevel = computeFitZoom();
      } else {
        zoomLevel = Number(zoomOpt.dataset.zoom) || 1;
      }
      applyZoom();
      renderToolOptionsPane();
      return;
    }
  });

  // 5. Robust Zoom & Scroll Boundaries Logic (Supports 10% to 800% for high-res images)
  const ZOOM_STEPS = [
    0.1, 0.15, 0.2, 0.25, 0.33, 0.5, 0.67, 0.75, 1, 1.25, 1.5, 2, 3, 4, 6, 8,
  ];
  const statusZoomText = q("#statusZoomText");

  function computeFitZoom() {
    const vw = Math.max(280, (paintViewport.clientWidth || 780) - 44);
    const vh = Math.max(200, (paintViewport.clientHeight || 480) - 44);
    const ratio = Math.min(vw / canvas.width, vh / canvas.height, 1);
    return Math.max(0.1, Math.round(ratio * 100) / 100);
  }

  function stepZoom(direction, focusX = null, focusY = null) {
    let nextZoom = zoomLevel;
    if (direction > 0) {
      const higher = ZOOM_STEPS.find((z) => z > zoomLevel + 0.02);
      nextZoom = higher !== undefined ? higher : 8;
    } else {
      const lower = [...ZOOM_STEPS].reverse().find((z) => z < zoomLevel - 0.02);
      nextZoom = lower !== undefined ? lower : 0.1;
    }
    if (nextZoom !== zoomLevel) {
      zoomLevel = nextZoom;
      applyZoom(focusX, focusY);
      renderToolOptionsPane();
    }
  }

  function applyZoom(focusClientX = null, focusClientY = null) {
    const prevZoom = Number(stage.dataset.zoomLevel) || 1;
    stage.dataset.zoomLevel = zoomLevel;
    stage.style.setProperty("--inv-zoom", String(1 / zoomLevel));

    if (statusZoomText) {
      statusZoomText.textContent = `${Math.round(zoomLevel * 100)}%`;
    }

    let targetCanvasX = 0;
    let targetCanvasY = 0;
    let cursorVx = 0;
    let cursorVy = 0;

    if (focusClientX !== null && focusClientY !== null) {
      const vpRect = paintViewport.getBoundingClientRect();
      cursorVx = focusClientX - vpRect.left;
      cursorVy = focusClientY - vpRect.top;
      targetCanvasX = (paintViewport.scrollLeft + cursorVx - 16) / prevZoom;
      targetCanvasY = (paintViewport.scrollTop + cursorVy - 16) / prevZoom;
    }

    stage.style.transform = `scale(${zoomLevel})`;
    stage.style.transformOrigin = "0 0";

    const scaledW = Math.round(canvas.width * zoomLevel);
    const scaledH = Math.round(canvas.height * zoomLevel);

    if (stageWrapper) {
      stageWrapper.style.width = `${scaledW + 28}px`;
      stageWrapper.style.height = `${scaledH + 28}px`;
      stageWrapper.style.minWidth = `${scaledW + 28}px`;
      stageWrapper.style.minHeight = `${scaledH + 28}px`;
    }

    if (focusClientX !== null && focusClientY !== null) {
      paintViewport.scrollLeft = Math.max(
        0,
        Math.round(targetCanvasX * zoomLevel + 16 - cursorVx),
      );
      paintViewport.scrollTop = Math.max(
        0,
        Math.round(targetCanvasY * zoomLevel + 16 - cursorVy),
      );
    }
    if (textState.active) {
      updateTextInputStyles();
      positionTextOverlay();
    }
  }

  paintViewport.addEventListener("scroll", () => {
    if (textState.active) positionTextOverlay();
  });

  const btnPaintZoomOut = q("#btnPaintZoomOut");
  const btnPaintZoomIn = q("#btnPaintZoomIn");
  const btnPaintZoomFit = q("#btnPaintZoomFit");
  const btnPaintZoom100 = q("#btnPaintZoom100");
  if (btnPaintZoomOut) btnPaintZoomOut.onclick = () => stepZoom(-1);
  if (btnPaintZoomIn) btnPaintZoomIn.onclick = () => stepZoom(1);
  if (btnPaintZoomFit) {
    btnPaintZoomFit.onclick = () => {
      zoomLevel = computeFitZoom();
      applyZoom();
      paintViewport.scrollLeft = 0;
      paintViewport.scrollTop = 0;
      renderToolOptionsPane();
    };
  }
  if (btnPaintZoom100) {
    btnPaintZoom100.onclick = () => {
      zoomLevel = 1;
      applyZoom();
      renderToolOptionsPane();
    };
  }

  // Ctrl + Mouse Wheel Zoom (or plain wheel when Magnifier tool is active)
  paintViewport.addEventListener(
    "wheel",
    (e) => {
      if (e.ctrlKey || activeTool === "magnifier") {
        e.preventDefault();
        stepZoom(e.deltaY < 0 ? 1 : -1, e.clientX, e.clientY);
      }
    },
    { passive: false },
  );

  // 6. Tool Switching
  q(".tools-grid").addEventListener("click", (ev) => {
    const btn = ev.target.closest(".tool-btn");
    if (!btn) return;
    if (!commitText()) return;
    commitFloatingSelection();
    resetInteractions();
    activeTool = btn.dataset.tool;
    q(".tools-grid")
      .querySelectorAll(".tool-btn")
      .forEach((el) => el.classList.remove("active"));
    btn.classList.add("active");
    renderToolOptionsPane();

    const helpMap = {
      pencil: "Serbest el ile ince çizim yapın.",
      brush: "Farklı kalınlık ve fırça uçlarıyla çizim yapın.",
      eraser: "İkincil renk ile silme yapın.",
      fill: "Tıklanan renk alanını birincil renkle doldurun.",
      picker: "Görselden renk seçin (Sol tık: Birincil, Sağ tık: İkincil).",
      magnifier:
        "Yakınlaştırıp uzaklaştırın (Sol tık: Yakınlaştır, Sağ tık: Uzaklaştır).",
      line: "Düz çizgi çekin.",
      curve:
        "3 aşamalı eğri çizgi: Başlangıç-bitiş çekin, ardından eğimi verin.",
      rect: "Dikdörtgen çizin (Shift: Kare).",
      polygon: "Çokgen çizin: Kenarları tıklayın, çift tıklayarak kapatın.",
      ellipse: "Elips veya daire çizin (Shift: Tam daire).",
      "round-rect": "Yuvarlak köşeli dikdörtgen çizin.",
      text: "Tuvale yazı yazmak için bir alana tıklayın.",
      "select-rect": "Dikdörtgen alan seçin, taşıyın ve boyutlandırın.",
      "select-free": "Serbest alan seçin (kement), taşıyın ve boyutlandırın.",
    };
    statusHelp.textContent = helpMap[activeTool] || "Çizim yapın.";
  });

  // 7. Color Swatches & Custom Palette Interactions
  function updateSwatchStates() {
    swatchPrimary.style.background = primaryColor;
    swatchSecondary.style.background = secondaryColor;
    if (activeColorTarget === "primary") {
      swatchPrimary.classList.add("active-target");
      swatchSecondary.classList.remove("active-target");
    } else {
      swatchSecondary.classList.add("active-target");
      swatchPrimary.classList.remove("active-target");
    }
  }

  swatchPrimary.onclick = (e) => {
    e.stopPropagation();
    activeColorTarget = "primary";
    updateSwatchStates();
  };

  swatchSecondary.onclick = (e) => {
    e.stopPropagation();
    activeColorTarget = "secondary";
    updateSwatchStates();
  };

  q(".color-grid").onclick = (ev) => {
    const box = ev.target.closest(".color-box");
    if (!box) return;
    pushUndo();
    const col = box.dataset.color;
    if (activeColorTarget === "secondary") {
      secondaryColor = col;
    } else {
      primaryColor = col;
    }
    updateSwatchStates();
  };

  q(".color-grid").oncontextmenu = (ev) => {
    ev.preventDefault();
    const box = ev.target.closest(".color-box");
    if (!box) return;
    pushUndo();
    secondaryColor = box.dataset.color;
    updateSwatchStates();
  };

  // Custom Color Picker Button
  btnEditColors.onclick = () => {
    paintCustomColorInput.value =
      activeColorTarget === "secondary" ? secondaryColor : primaryColor;
    paintCustomColorInput.click();
  };

  paintCustomColorInput.oninput = (e) => {
    const val = e.target.value;
    pushUndo();
    if (activeColorTarget === "secondary") {
      secondaryColor = val;
    } else {
      primaryColor = val;
    }
    updateSwatchStates();
  };

  function getMousePos(ev) {
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / rect.width;
    const scaleY = canvas.height / rect.height;
    return {
      x: Math.round((ev.clientX - rect.left) * scaleX),
      y: Math.round((ev.clientY - rect.top) * scaleY),
    };
  }

  // --- FLOATING SELECTION (Move, 8-Handle Resize, Freeze/Stamp, Undo) ---
  function applySelectionTransparency(targetCanvas, targetCtx, srcCanvas) {
    targetCtx.clearRect(0, 0, targetCanvas.width, targetCanvas.height);
    targetCtx.drawImage(
      srcCanvas,
      0,
      0,
      targetCanvas.width,
      targetCanvas.height,
    );

    if (!transparentSelection) return;

    try {
      const imgData = targetCtx.getImageData(
        0,
        0,
        targetCanvas.width,
        targetCanvas.height,
      );
      const d = imgData.data;

      // Parse secondaryColor
      const hex = secondaryColor.replace("#", "");
      const secR = parseInt(hex.slice(0, 2), 16) || 255;
      const secG = parseInt(hex.slice(2, 4), 16) || 255;
      const secB = parseInt(hex.slice(4, 6), 16) || 255;

      for (let i = 0; i < d.length; i += 4) {
        if (d[i + 3] === 0) continue; // Already fully transparent
        if (
          Math.abs(d[i] - secR) <= 16 &&
          Math.abs(d[i + 1] - secG) <= 16 &&
          Math.abs(d[i + 2] - secB) <= 16
        ) {
          d[i + 3] = 0;
        }
      }
      targetCtx.putImageData(imgData, 0, 0);
    } catch {}
  }

  function startFloatingSelection(imgSource, x, y, width, height) {
    if (!commitText()) return;
    commitFloatingSelection();

    const w = Math.max(10, Math.round(width));
    const h = Math.max(10, Math.round(height));

    const backup = document.createElement("canvas");
    backup.width = w;
    backup.height = h;
    const bctx = backup.getContext("2d");
    bctx.clearRect(0, 0, w, h);
    bctx.drawImage(imgSource, 0, 0, w, h);

    floatingCanvas.width = w;
    floatingCanvas.height = h;
    floatingCtx.clearRect(0, 0, w, h);
    floatingCtx.drawImage(backup, 0, 0, w, h);

    floatingState = {
      active: true,
      x: Math.max(0, Math.round(x)),
      y: Math.max(0, Math.round(y)),
      width: w,
      height: h,
      isDragging: false,
      dragStartX: Math.max(0, Math.round(x)),
      dragStartY: Math.max(0, Math.round(y)),
      dragOffsetX: 0,
      dragOffsetY: 0,
      isResizing: false,
      resizeHandle: null,
      origX: 0,
      origY: 0,
      origW: w,
      origH: h,
      startMouseX: 0,
      startMouseY: 0,
      sourceCanvas: backup,
    };

    floatingSelection.style.left = floatingState.x + "px";
    floatingSelection.style.top = floatingState.y + "px";
    floatingSelection.style.width = w + "px";
    floatingSelection.style.height = h + "px";
    floatingSelection.hidden = false;
    floatingSelection.style.display = "block";
    if (selectionContextMenu) selectionContextMenu.hidden = true;
  }

  function commitFloatingSelection() {
    if (!floatingState.active) return;
    pushUndo();
    ctx.drawImage(
      floatingCanvas,
      floatingState.x,
      floatingState.y,
      floatingState.width,
      floatingState.height,
    );
    floatingSelection.hidden = true;
    floatingSelection.style.display = "none";
    floatingState.active = false;
    floatingState.sourceCanvas = null;
    if (selectionContextMenu) selectionContextMenu.hidden = true;
    updateCalculatedSize();
  }

  // Floating Selection Dragging & Handle Sizing
  let snapshotBeforeFloatingAction = null;
  floatingSelection.addEventListener("mousedown", (e) => {
    e.stopPropagation();
    if (selectionContextMenu) selectionContextMenu.hidden = true;

    const handle = e.target.closest(".f-handle");
    if (handle) {
      snapshotBeforeFloatingAction = captureSnapshot();
      floatingState.isResizing = true;
      floatingState.resizeHandle = handle.dataset.handle;
      floatingState.origX = floatingState.x;
      floatingState.origY = floatingState.y;
      floatingState.origW = floatingState.width;
      floatingState.origH = floatingState.height;
      floatingState.startMouseX = e.clientX;
      floatingState.startMouseY = e.clientY;
      return;
    }

    if (e.button === 2) {
      e.preventDefault();
      openPaintContextMenu(e.clientX, e.clientY);
      return;
    }

    snapshotBeforeFloatingAction = captureSnapshot();
    floatingState.isDragging = true;
    floatingState.dragStartX = floatingState.x;
    floatingState.dragStartY = floatingState.y;
    floatingState.startMouseX = e.clientX;
    floatingState.startMouseY = e.clientY;
  });

  floatingSelection.addEventListener("contextmenu", (e) => {
    e.preventDefault();
    e.stopPropagation();
    openPaintContextMenu(e.clientX, e.clientY);
  });

  listenWindow("mousemove", (e) => {
    if (disposed) return;
    if (isTextDragging) {
      const dx = (e.clientX - textDragStartX) / zoomLevel;
      const dy = (e.clientY - textDragStartY) / zoomLevel;
      textState.x = Math.round(textInitialX + dx);
      textState.y = Math.round(textInitialY + dy);
      positionTextOverlay();
    } else if (floatingState.isDragging) {
      const dx = (e.clientX - floatingState.startMouseX) / zoomLevel;
      const dy = (e.clientY - floatingState.startMouseY) / zoomLevel;
      floatingState.x = Math.round(floatingState.dragStartX + dx);
      floatingState.y = Math.round(floatingState.dragStartY + dy);
      floatingSelection.style.left = floatingState.x + "px";
      floatingSelection.style.top = floatingState.y + "px";
    } else if (floatingState.isResizing && floatingState.sourceCanvas) {
      const dx = (e.clientX - floatingState.startMouseX) / zoomLevel;
      const dy = (e.clientY - floatingState.startMouseY) / zoomLevel;
      const h = floatingState.resizeHandle;

      let newX = floatingState.origX;
      let newY = floatingState.origY;
      let newW = floatingState.origW;
      let newH = floatingState.origH;

      if (h.includes("e")) newW = Math.max(10, floatingState.origW + dx);
      if (h.includes("s")) newH = Math.max(10, floatingState.origH + dy);
      if (h.includes("w")) {
        const potentialW = floatingState.origW - dx;
        if (potentialW >= 10) {
          newW = potentialW;
          newX = floatingState.origX + dx;
        }
      }
      if (h.includes("n")) {
        const potentialH = floatingState.origH - dy;
        if (potentialH >= 10) {
          newH = potentialH;
          newY = floatingState.origY + dy;
        }
      }

      floatingState.x = Math.round(newX);
      floatingState.y = Math.round(newY);
      floatingState.width = Math.round(newW);
      floatingState.height = Math.round(newH);

      floatingSelection.style.left = floatingState.x + "px";
      floatingSelection.style.top = floatingState.y + "px";
      floatingSelection.style.width = floatingState.width + "px";
      floatingSelection.style.height = floatingState.height + "px";

      floatingCanvas.width = floatingState.width;
      floatingCanvas.height = floatingState.height;
      applySelectionTransparency(
        floatingCanvas,
        floatingCtx,
        floatingState.sourceCanvas,
      );
    }
  });

  listenWindow("mouseup", () => {
    if (disposed) return;
    if (isTextDragging) {
      isTextDragging = false;
    }
    if (floatingState.isDragging) {
      floatingState.isDragging = false;
      if (
        floatingState.x !== floatingState.dragStartX ||
        floatingState.y !== floatingState.dragStartY
      ) {
        if (snapshotBeforeFloatingAction) {
          if (undoStack.length >= 35) undoStack.shift();
          rememberPaintSnapshot(
            undoStack,
            redoStack,
            undoStack,
            snapshotBeforeFloatingAction,
            true,
          );
          redoStack.length = 0;
        }
        floatingState.dragStartX = floatingState.x;
        floatingState.dragStartY = floatingState.y;
      }
      snapshotBeforeFloatingAction = null;
    }
    if (floatingState.isResizing) {
      floatingState.isResizing = false;
      floatingState.resizeHandle = null;
      if (
        floatingState.width !== floatingState.origW ||
        floatingState.height !== floatingState.origH
      ) {
        if (snapshotBeforeFloatingAction) {
          if (undoStack.length >= 35) undoStack.shift();
          rememberPaintSnapshot(
            undoStack,
            redoStack,
            undoStack,
            snapshotBeforeFloatingAction,
            true,
          );
          redoStack.length = 0;
        }
      }
      snapshotBeforeFloatingAction = null;
    }
  });

  // Floating Selection & Canvas Context Menu Actions
  selectionContextMenu.addEventListener("click", async (e) => {
    const btn = e.target.closest("button");
    if (!btn) return;
    const act = btn.dataset.selAct;
    selectionContextMenu.hidden = true;
    selectionContextMenu.style.display = "none";

    if (act === "paste") {
      await performPaste();
      return;
    }
    if (act === "select-all") {
      q("[data-menu='select-all']")?.click();
      return;
    }
    if (act === "copy") {
      await copySelectionOrCanvas();
      return;
    }

    if (!floatingState.active) return;

    if (act === "cut") {
      await copySelectionOrCanvas();
      pushUndo();
      floatingSelection.hidden = true;
      floatingSelection.style.display = "none";
      floatingState.active = false;
      notify("✓ Seçim kesildi.");
    } else if (act === "delete") {
      pushUndo();
      floatingSelection.hidden = true;
      floatingSelection.style.display = "none";
      floatingState.active = false;
    } else if (act === "flip-h") {
      pushUndo();
      const temp = document.createElement("canvas");
      temp.width = floatingCanvas.width;
      temp.height = floatingCanvas.height;
      const tctx = temp.getContext("2d");
      tctx.translate(temp.width, 0);
      tctx.scale(-1, 1);
      tctx.drawImage(floatingCanvas, 0, 0);
      floatingCtx.clearRect(0, 0, floatingCanvas.width, floatingCanvas.height);
      floatingCtx.drawImage(temp, 0, 0);
    } else if (act === "flip-v") {
      pushUndo();
      const temp = document.createElement("canvas");
      temp.width = floatingCanvas.width;
      temp.height = floatingCanvas.height;
      const tctx = temp.getContext("2d");
      tctx.translate(0, temp.height);
      tctx.scale(1, -1);
      tctx.drawImage(floatingCanvas, 0, 0);
      floatingCtx.clearRect(0, 0, floatingCanvas.width, floatingCanvas.height);
      floatingCtx.drawImage(temp, 0, 0);
    } else if (act === "commit") {
      commitFloatingSelection();
    }
  });

  // --- INTERNAL CLIPBOARD & COPY LOGIC ---
  let internalClipboard = null;

  async function copySelectionOrCanvas() {
    try {
      let src = null;
      let w = 0,
        h = 0;
      if (
        floatingState.active &&
        floatingCanvas.width > 0 &&
        floatingCanvas.height > 0
      ) {
        src = floatingCanvas;
        w = floatingCanvas.width;
        h = floatingCanvas.height;
      } else {
        src = canvas;
        w = canvas.width;
        h = canvas.height;
      }

      const copyCanvas = document.createElement("canvas");
      copyCanvas.width = w;
      copyCanvas.height = h;
      copyCanvas.getContext("2d").drawImage(src, 0, 0);

      const blob = await new Promise((res) =>
        copyCanvas.toBlob(res, "image/png"),
      );
      const dataUrl = copyCanvas.toDataURL("image/png");
      const now = Date.now();
      const clipObj = {
        type: "image",
        canvas: copyCanvas,
        width: w,
        height: h,
        blob,
        dataUrl,
        ext: "png",
        timestamp: now,
      };
      internalClipboard = clipObj;
      sharedPaintClipboard = clipObj;
      window.__cxpClipboard = clipObj;

      if (selectionContextMenu) {
        selectionContextMenu.hidden = true;
        selectionContextMenu.style.display = "none";
      }
      notify("✓ Kopyalandı (Pano güncellendi).");

      if (window.convertorDesktop?.writeClipboard) {
        await window.convertorDesktop.writeClipboard({
          type: "image",
          dataUrl,
          ext: "png",
        });
      } else if (navigator.clipboard && window.ClipboardItem && blob) {
        try {
          await navigator.clipboard.write([
            new ClipboardItem({ "image/png": blob }),
          ]);
        } catch {}
      }
    } catch (err) {
      console.warn("copy error:", err);
      notify("Kopyalama başarısız oldu.");
    }
  }

  // --- AUTHENTIC XP INLINE TEXT OVERLAY ---
  function openTextOverlay(x, y) {
    if (!commitText()) return;
    if (!textSizeChosen) {
      const size = Math.max(9, Math.min(512, Math.round(16 / zoomLevel)));
      if (![...textFontSize.options].some((o) => Number(o.value) === size)) {
        const option = document.createElement("option");
        option.value = String(size);
        option.textContent = String(size);
        textFontSize.append(option);
      }
      textFontSize.value = String(size);
    }
    textState = {
      active: true,
      x: Math.max(0, Math.min(x, canvas.width - 60)),
      y: Math.max(0, Math.min(y, canvas.height - 30)),
      isBold: false,
      isItalic: false,
      isUnderline: false,
      isOpaque: false,
      fontSize: Number(textFontSize.value) || 16,
      fontFamily: textFontFamily.value || "Tahoma",
    };
    positionTextOverlay();
    textOverlay.hidden = false;
    textOverlay.style.display = "flex";
    textInput.value = "";
    btnTextBold.classList.remove("active");
    btnTextItalic.classList.remove("active");
    btnTextUnderline.classList.remove("active");
    btnTextOpaque.classList.remove("active");
    updateTextInputStyles();
    setTimeout(() => textInput.focus(), 20);
  }

  function positionTextOverlay() {
    const rect = canvas.getBoundingClientRect(),
      view = paintViewport.getBoundingClientRect();
    const width = Math.max(240, Math.min(520, paintViewport.clientWidth - 32));
    const minX = Math.max(0, (view.left + 12 - rect.left) / zoomLevel);
    const minY = Math.max(0, (view.top + 12 - rect.top) / zoomLevel);
    const maxX = Math.max(0, (view.right - width - 12 - rect.left) / zoomLevel),
      maxY = Math.max(0, (view.bottom - 140 - rect.top) / zoomLevel);
    textOverlay.style.left = Math.max(minX, Math.min(textState.x, maxX)) + "px";
    textOverlay.style.top = Math.max(minY, Math.min(textState.y, maxY)) + "px";
    textOverlay.style.maxWidth = width + "px";
  }

  function updateTextInputStyles() {
    textInput.style.color = primaryColor;
    textInput.style.fontFamily = `"${textState.fontFamily}", sans-serif`;
    textInput.style.fontSize = `${Math.max(14, Math.min(32, textState.fontSize * zoomLevel))}px`;
    textInput.style.fontWeight = textState.isBold ? "bold" : "normal";
    textInput.style.fontStyle = textState.isItalic ? "italic" : "normal";
    textInput.style.textDecoration = textState.isUnderline
      ? "underline"
      : "none";
    textInput.style.background = textState.isOpaque
      ? secondaryColor
      : "transparent";
  }

  function commitText() {
    if (!textState.active) return true;
    if (!textInput.value.trim()) {
      cancelText();
      return true;
    }
    let layer, snapshot;
    try {
      layer = paintTextLayer(
        () => document.createElement("canvas"),
        textInput.value,
        { ...textState, primaryColor, secondaryColor },
      );
      snapshot = captureSnapshot();
      snapshot.textEdit = { ...textState, text: textInput.value };
    } catch (error) {
      notify(error.message || "Metin eklenemedi.");
      textInput.focus();
      return false;
    }
    textState.active = false;
    textOverlay.hidden = true;
    textOverlay.style.display = "none";
    try {
      startFloatingSelection(
        layer,
        textState.x,
        textState.y,
        layer.width,
        layer.height,
      );
      rememberPaintSnapshot(undoStack, redoStack, undoStack, snapshot, true);
      notify(
        "Metin eklendi. Taşıyabilir, boyutlandırabilir veya tuvale sabitleyebilirsiniz.",
      );
      updateCalculatedSize();
      return true;
    } catch (error) {
      restoreSnapshot(snapshot);
      notify(error.message || "Metin eklenemedi.");
      return false;
    }
  }

  function cancelText() {
    textState.active = false;
    textOverlay.hidden = true;
    textOverlay.style.display = "none";
    textInput.value = "";
  }

  // Prevent clicks on text overlay or toolbar from bubbling to canvas
  textOverlay.addEventListener("mousedown", (e) => {
    e.stopPropagation();
  });
  textOverlay.addEventListener("click", (e) => {
    e.stopPropagation();
  });

  // Drag text toolbar to reposition text overlay
  textToolbar.setAttribute("data-preserve-input-focus", "");
  textToolbar.addEventListener("mousedown", (e) => {
    if (e.target.closest("button, select, input, textarea")) return;
    e.stopPropagation();
    e.preventDefault();
    isTextDragging = true;
    textDragStartX = e.clientX;
    textDragStartY = e.clientY;
    textInitialX = textState.x;
    textInitialY = textState.y;
  });

  btnTextBold.onclick = (e) => {
    e.stopPropagation();
    textState.isBold = !textState.isBold;
    btnTextBold.classList.toggle("active", textState.isBold);
    updateTextInputStyles();
  };

  btnTextItalic.onclick = (e) => {
    e.stopPropagation();
    textState.isItalic = !textState.isItalic;
    btnTextItalic.classList.toggle("active", textState.isItalic);
    updateTextInputStyles();
  };

  btnTextUnderline.onclick = (e) => {
    e.stopPropagation();
    textState.isUnderline = !textState.isUnderline;
    btnTextUnderline.classList.toggle("active", textState.isUnderline);
    updateTextInputStyles();
  };

  btnTextOpaque.onclick = (e) => {
    e.stopPropagation();
    textState.isOpaque = !textState.isOpaque;
    btnTextOpaque.classList.toggle("active", textState.isOpaque);
    updateTextInputStyles();
  };

  textFontFamily.onchange = (e) => {
    e.stopPropagation();
    textState.fontFamily = textFontFamily.value;
    updateTextInputStyles();
  };

  textFontSize.onchange = (e) => {
    e.stopPropagation();
    textSizeChosen = true;
    textState.fontSize = Number(textFontSize.value) || 16;
    updateTextInputStyles();
  };

  btnTextDone.onclick = (e) => {
    e.stopPropagation();
    commitText();
  };
  btnTextCancel.onclick = (e) => {
    e.stopPropagation();
    cancelText();
  };

  textInput.onkeydown = (e) => {
    e.stopPropagation();
    if (e.isComposing) return;
    if (e.key === "Enter" && e.ctrlKey) {
      e.preventDefault();
      commitText();
    } else if (e.key === "Escape") {
      e.preventDefault();
      cancelText();
    }
  };

  // --- CONTINUOUS SPRAY ENGINE ---
  function sprayAt(x, y) {
    const density = Math.max(15, Math.round(sprayRadius * 1.5));
    ctx.fillStyle = primaryColor;
    for (let i = 0; i < density; i++) {
      const offsetAngle = Math.random() * Math.PI * 2;
      const offsetRadius = Math.random() * sprayRadius;
      ctx.fillRect(
        Math.round(x + Math.cos(offsetAngle) * offsetRadius),
        Math.round(y + Math.sin(offsetAngle) * offsetRadius),
        1,
        1,
      );
    }
  }

  // --- CANVAS MOUSE & DRAWING EVENTS ---
  canvas.addEventListener("mousemove", (ev) => {
    const pos = getMousePos(ev);
    statusCoords.textContent = `${pos.x}, ${pos.y} px`;

    if (polyState.active && polyState.vertices.length > 0) {
      if (snapshotBeforeDrag) ctx.putImageData(snapshotBeforeDrag, 0, 0);
      const last = polyState.vertices[polyState.vertices.length - 1];
      ctx.strokeStyle = primaryColor;
      ctx.lineWidth = strokeWidth;
      ctx.beginPath();
      ctx.moveTo(last.x, last.y);
      ctx.lineTo(pos.x, pos.y);
      ctx.stroke();
      return;
    }

    if (!isDrawing) return;

    if (activeTool === "pencil") {
      ctx.strokeStyle = primaryColor;
      ctx.lineWidth = strokeWidth;
      ctx.lineCap = "square";
      ctx.lineTo(pos.x, pos.y);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(pos.x, pos.y);
    } else if (activeTool === "brush") {
      ctx.strokeStyle = primaryColor;
      ctx.fillStyle = primaryColor;
      ctx.lineWidth = brushSize;
      ctx.lineCap = brushShape === "circle" ? "round" : "square";
      ctx.lineJoin = brushShape === "circle" ? "round" : "miter";
      ctx.lineTo(pos.x, pos.y);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(pos.x, pos.y);
    } else if (activeTool === "eraser") {
      ctx.fillStyle = secondaryColor;
      ctx.fillRect(
        pos.x - eraserSize / 2,
        pos.y - eraserSize / 2,
        eraserSize,
        eraserSize,
      );
    } else if (activeTool === "airbrush") {
      sprayAt(pos.x, pos.y);
    } else if (activeTool === "select-free") {
      freeformPoints.push(pos);
      if (snapshotBeforeDrag) ctx.putImageData(snapshotBeforeDrag, 0, 0);
      ctx.setLineDash([3, 3]);
      ctx.strokeStyle = "#000000";
      ctx.beginPath();
      ctx.moveTo(freeformPoints[0].x, freeformPoints[0].y);
      for (let i = 1; i < freeformPoints.length; i++) {
        ctx.lineTo(freeformPoints[i].x, freeformPoints[i].y);
      }
      ctx.stroke();
      ctx.setLineDash([]);
    } else if (activeTool === "curve") {
      if (snapshotBeforeDrag) ctx.putImageData(snapshotBeforeDrag, 0, 0);
      ctx.strokeStyle = primaryColor;
      ctx.lineWidth = strokeWidth;
      ctx.lineCap = "round";

      if (curveState.step === 0) {
        ctx.beginPath();
        ctx.moveTo(startX, startY);
        ctx.lineTo(pos.x, pos.y);
        ctx.stroke();
      } else if (curveState.step === 1 && curveState.p0 && curveState.p1) {
        ctx.beginPath();
        ctx.moveTo(curveState.p0.x, curveState.p0.y);
        ctx.quadraticCurveTo(pos.x, pos.y, curveState.p1.x, curveState.p1.y);
        ctx.stroke();
      } else if (
        curveState.step === 2 &&
        curveState.p0 &&
        curveState.p1 &&
        curveState.c1
      ) {
        ctx.beginPath();
        ctx.moveTo(curveState.p0.x, curveState.p0.y);
        const c2x = curveState.c2 ? curveState.c2.x : pos.x;
        const c2y = curveState.c2 ? curveState.c2.y : pos.y;
        ctx.bezierCurveTo(
          curveState.c1.x,
          curveState.c1.y,
          c2x,
          c2y,
          curveState.p1.x,
          curveState.p1.y,
        );
        ctx.stroke();
      }
    } else if (
      ["line", "rect", "ellipse", "round-rect", "select-rect"].includes(
        activeTool,
      )
    ) {
      if (snapshotBeforeDrag) ctx.putImageData(snapshotBeforeDrag, 0, 0);

      ctx.strokeStyle = primaryColor;
      ctx.fillStyle = secondaryColor;
      ctx.lineWidth = strokeWidth;

      let w = pos.x - startX;
      let h = pos.y - startY;
      if (
        ev.shiftKey &&
        ["rect", "ellipse", "round-rect"].includes(activeTool)
      ) {
        const size = Math.max(Math.abs(w), Math.abs(h));
        w = w < 0 ? -size : size;
        h = h < 0 ? -size : size;
      }

      if (activeTool === "line") {
        ctx.beginPath();
        ctx.moveTo(startX, startY);
        ctx.lineTo(pos.x, pos.y);
        ctx.stroke();
      } else if (activeTool === "rect") {
        if (fillMode === "filled" || fillMode === "fill-only")
          ctx.fillRect(startX, startY, w, h);
        if (fillMode === "outline" || fillMode === "filled")
          ctx.strokeRect(startX, startY, w, h);
      } else if (activeTool === "ellipse") {
        ctx.beginPath();
        ctx.ellipse(
          startX + w / 2,
          startY + h / 2,
          Math.abs(w / 2),
          Math.abs(h / 2),
          0,
          0,
          Math.PI * 2,
        );
        if (fillMode === "filled" || fillMode === "fill-only") ctx.fill();
        if (fillMode === "outline" || fillMode === "filled") ctx.stroke();
      } else if (activeTool === "round-rect") {
        ctx.beginPath();
        const rx = Math.min(20, Math.abs(w) / 4, Math.abs(h) / 4);
        ctx.roundRect(startX, startY, w, h, rx);
        if (fillMode === "filled" || fillMode === "fill-only") ctx.fill();
        if (fillMode === "outline" || fillMode === "filled") ctx.stroke();
      } else if (activeTool === "select-rect") {
        ctx.setLineDash([4, 4]);
        ctx.strokeStyle = "#000000";
        ctx.strokeRect(startX, startY, w, h);
        ctx.strokeStyle = "#ffffff";
        ctx.lineDashOffset = 4;
        ctx.strokeRect(startX, startY, w, h);
        ctx.setLineDash([]);
      }
    }
  });

  canvas.addEventListener("contextmenu", (ev) => {
    ev.preventDefault();
    if (
      activeTool !== "magnifier" &&
      activeTool !== "picker" &&
      activeTool !== "fill"
    ) {
      ev.stopPropagation();
      openPaintContextMenu(ev.clientX, ev.clientY);
    }
  });

  canvas.addEventListener("mousedown", (ev) => {
    if (selectionContextMenu && !selectionContextMenu.hidden) {
      selectionContextMenu.hidden = true;
      selectionContextMenu.style.display = "none";
    }

    // Right-click opens context menu (unless using magnifier, picker, or fill when no selection is active)
    if (ev.button === 2) {
      if (
        floatingState.active ||
        (activeTool !== "magnifier" &&
          activeTool !== "picker" &&
          activeTool !== "fill")
      ) {
        ev.preventDefault();
        openPaintContextMenu(ev.clientX, ev.clientY);
        return;
      }
    }

    // If a selection is active and user left-clicks outside, freeze / stamp it!
    if (floatingState.active) {
      commitFloatingSelection();
      // Deselect immediately without starting another selection on this click
      return;
    }

    // If text box is active and user clicks on canvas, commit the text
    if (textState.active) {
      commitText();
      return;
    }

    const pos = getMousePos(ev);

    if (activeTool === "magnifier") {
      stepZoom(ev.button === 2 ? -1 : 1, ev.clientX, ev.clientY);
      return;
    }

    if (activeTool === "picker") {
      const p = ctx.getImageData(pos.x, pos.y, 1, 1).data;
      const hex =
        "#" +
        [p[0], p[1], p[2]].map((x) => x.toString(16).padStart(2, "0")).join("");
      pushUndo();
      if (ev.button === 2) {
        secondaryColor = hex;
      } else {
        primaryColor = hex;
      }
      updateSwatchStates();
      return;
    }

    if (activeTool === "fill") {
      saveCanvasSnapshot();
      floodFill(pos.x, pos.y, ev.button === 2 ? secondaryColor : primaryColor);
      updateCalculatedSize();
      return;
    }

    if (activeTool === "text") {
      openTextOverlay(pos.x, pos.y);
      return;
    }

    if (activeTool === "polygon") {
      if (!polyState.active) {
        saveCanvasSnapshot();
        polyState.active = true;
        polyState.vertices = [pos];
        snapshotBeforeDrag = ctx.getImageData(
          0,
          0,
          canvas.width,
          canvas.height,
        );
      } else {
        const start = polyState.vertices[0];
        const dist = Math.hypot(pos.x - start.x, pos.y - start.y);
        if (polyState.vertices.length >= 3 && dist < 14) {
          finishPolygon();
          return;
        }
        polyState.vertices.push(pos);
        const prev = polyState.vertices[polyState.vertices.length - 2];
        ctx.strokeStyle = primaryColor;
        ctx.lineWidth = strokeWidth;
        ctx.beginPath();
        ctx.moveTo(prev.x, prev.y);
        ctx.lineTo(pos.x, pos.y);
        ctx.stroke();
        snapshotBeforeDrag = ctx.getImageData(
          0,
          0,
          canvas.width,
          canvas.height,
        );
      }
      return;
    }

    if (activeTool === "curve") {
      if (curveState.step === 0) {
        saveCanvasSnapshot();
        startX = pos.x;
        startY = pos.y;
        isDrawing = true;
        snapshotBeforeDrag = ctx.getImageData(
          0,
          0,
          canvas.width,
          canvas.height,
        );
      } else if (curveState.step === 1 || curveState.step === 2) {
        isDrawing = true;
      }
      return;
    }

    if (activeTool === "select-free") {
      startX = pos.x;
      startY = pos.y;
      freeformPoints = [pos];
      isDrawing = true;
      snapshotBeforeDrag = ctx.getImageData(0, 0, canvas.width, canvas.height);
      return;
    }

    if (activeTool === "select-rect") {
      startX = pos.x;
      startY = pos.y;
      isDrawing = true;
      snapshotBeforeDrag = ctx.getImageData(0, 0, canvas.width, canvas.height);
      return;
    }

    // Default shapes / lines / pencil / brush / eraser / airbrush
    startX = pos.x;
    startY = pos.y;
    isDrawing = true;
    saveCanvasSnapshot();
    snapshotBeforeDrag = ctx.getImageData(0, 0, canvas.width, canvas.height);

    if (activeTool === "pencil" || activeTool === "brush") {
      ctx.beginPath();
      ctx.moveTo(pos.x, pos.y);
    } else if (activeTool === "airbrush") {
      sprayAt(pos.x, pos.y);
      if (sprayInterval) clearInterval(sprayInterval);
      sprayInterval = setInterval(() => {
        sprayAt(startX, startY);
      }, 30);
    }
  });

  // Clicking on viewport outside canvas commits selection / text on left-click, opens menu on right-click
  paintViewport.addEventListener("mousedown", (ev) => {
    if (ev.target === paintViewport || ev.target === stageWrapper) {
      if (ev.button === 2) {
        ev.preventDefault();
        openPaintContextMenu(ev.clientX, ev.clientY);
        return;
      }
      if (!commitText()) return;
      commitFloatingSelection();
    }
  });
  paintViewport.addEventListener("contextmenu", (ev) => {
    if (ev.target === paintViewport || ev.target === stageWrapper) {
      ev.preventDefault();
      ev.stopPropagation();
      openPaintContextMenu(ev.clientX, ev.clientY);
    }
  });

  canvas.addEventListener("dblclick", () => {
    if (activeTool === "polygon" && polyState.active) {
      finishPolygon();
    }
  });

  function finishPolygon() {
    if (polyState.vertices.length < 3) {
      polyState.active = false;
      polyState.vertices = [];
      return;
    }
    if (snapshotBeforeDrag) ctx.putImageData(snapshotBeforeDrag, 0, 0);

    ctx.beginPath();
    ctx.moveTo(polyState.vertices[0].x, polyState.vertices[0].y);
    for (let i = 1; i < polyState.vertices.length; i++) {
      ctx.lineTo(polyState.vertices[i].x, polyState.vertices[i].y);
    }
    ctx.closePath();

    ctx.strokeStyle = primaryColor;
    ctx.fillStyle = secondaryColor;
    ctx.lineWidth = strokeWidth;

    if (fillMode === "filled" || fillMode === "fill-only") ctx.fill();
    if (fillMode === "outline" || fillMode === "filled") ctx.stroke();

    polyState.active = false;
    polyState.vertices = [];
    snapshotBeforeDrag = null;
    updateCalculatedSize();
  }

  listenWindow("mouseup", (ev) => {
    if (sprayInterval) {
      clearInterval(sprayInterval);
      sprayInterval = null;
    }

    if (!isDrawing) return;
    const pos = getMousePos(ev);

    if (activeTool === "curve") {
      if (curveState.step === 0) {
        curveState.p0 = { x: startX, y: startY };
        curveState.p1 = { x: pos.x, y: pos.y };
        curveState.step = 1;
        isDrawing = false;
      } else if (curveState.step === 1) {
        curveState.c1 = { x: pos.x, y: pos.y };
        curveState.step = 2;
        isDrawing = false;
      } else if (curveState.step === 2) {
        curveState.c2 = { x: pos.x, y: pos.y };
        if (snapshotBeforeDrag) ctx.putImageData(snapshotBeforeDrag, 0, 0);
        if (curveState.p0 && curveState.p1 && curveState.c1) {
          ctx.strokeStyle = primaryColor;
          ctx.lineWidth = strokeWidth;
          ctx.beginPath();
          ctx.moveTo(curveState.p0.x, curveState.p0.y);
          ctx.bezierCurveTo(
            curveState.c1.x,
            curveState.c1.y,
            curveState.c2.x,
            curveState.c2.y,
            curveState.p1.x,
            curveState.p1.y,
          );
          ctx.stroke();
        }
        curveState = { step: 0, p0: null, p1: null, c1: null, c2: null };
        isDrawing = false;
        snapshotBeforeDrag = null;
        updateCalculatedSize();
      }
      return;
    }

    if (activeTool === "select-rect") {
      isDrawing = false;
      const w = Math.abs(pos.x - startX);
      const h = Math.abs(pos.y - startY);
      const rx = Math.min(startX, pos.x);
      const ry = Math.min(startY, pos.y);
      if (w > 4 && h > 4) {
        if (snapshotBeforeDrag) ctx.putImageData(snapshotBeforeDrag, 0, 0);
        pushUndo();
        const selData = ctx.getImageData(rx, ry, w, h);
        const offCanvas = document.createElement("canvas");
        offCanvas.width = w;
        offCanvas.height = h;
        offCanvas.getContext("2d").putImageData(selData, 0, 0);

        // Fill cut hole with secondary color
        ctx.fillStyle = secondaryColor;
        ctx.fillRect(rx, ry, w, h);

        startFloatingSelection(offCanvas, rx, ry, w, h);
      } else {
        if (snapshotBeforeDrag) ctx.putImageData(snapshotBeforeDrag, 0, 0);
      }
      snapshotBeforeDrag = null;
      return;
    }

    if (activeTool === "select-free") {
      isDrawing = false;
      if (freeformPoints.length >= 3) {
        const fullBeforeCut = snapshotBeforeDrag;
        if (snapshotBeforeDrag) ctx.putImageData(snapshotBeforeDrag, 0, 0);
        let minX = Infinity,
          minY = Infinity,
          maxX = -Infinity,
          maxY = -Infinity;
        freeformPoints.forEach((p) => {
          if (p.x < minX) minX = p.x;
          if (p.x > maxX) maxX = p.x;
          if (p.y < minY) minY = p.y;
          if (p.y > maxY) maxY = p.y;
        });

        const w = maxX - minX;
        const h = maxY - minY;
        if (w > 4 && h > 4) {
          if (snapshotBeforeDrag) ctx.putImageData(snapshotBeforeDrag, 0, 0);
          pushUndo();
          const off = document.createElement("canvas");
          off.width = w;
          off.height = h;
          const octx = off.getContext("2d");
          octx.clearRect(0, 0, w, h);
          octx.beginPath();
          octx.moveTo(freeformPoints[0].x - minX, freeformPoints[0].y - minY);
          for (let i = 1; i < freeformPoints.length; i++) {
            octx.lineTo(freeformPoints[i].x - minX, freeformPoints[i].y - minY);
          }
          octx.closePath();
          octx.clip();
          octx.drawImage(canvas, -minX, -minY);

          // Fill hole on main canvas
          ctx.save();
          ctx.beginPath();
          ctx.moveTo(freeformPoints[0].x, freeformPoints[0].y);
          for (let i = 1; i < freeformPoints.length; i++) {
            ctx.lineTo(freeformPoints[i].x, freeformPoints[i].y);
          }
          ctx.closePath();
          ctx.fillStyle = secondaryColor;
          ctx.fill();
          ctx.restore();

          if (!transparentSelection) {
            const offOpaque = document.createElement("canvas");
            offOpaque.width = w;
            offOpaque.height = h;
            const opCtx = offOpaque.getContext("2d");
            opCtx.fillStyle = secondaryColor;
            opCtx.fillRect(0, 0, w, h);
            opCtx.drawImage(off, 0, 0);
            startFloatingSelection(offOpaque, minX, minY, w, h);
          } else {
            startFloatingSelection(off, minX, minY, w, h);
          }
        }
      } else {
        if (snapshotBeforeDrag) ctx.putImageData(snapshotBeforeDrag, 0, 0);
      }
      freeformPoints = [];
      snapshotBeforeDrag = null;
      return;
    }

    isDrawing = false;
    snapshotBeforeDrag = null;
    updateCalculatedSize();
  });

  // 8. Flood Fill BFS Implementation
  function floodFill(sX, sY, fillHex) {
    const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const data = imgData.data;
    const w = canvas.width;
    const h = canvas.height;

    const startIndex = (sY * w + sX) * 4;
    const targetR = data[startIndex];
    const targetG = data[startIndex + 1];
    const targetB = data[startIndex + 2];
    const targetA = data[startIndex + 3];

    const fillR = parseInt(fillHex.slice(1, 3), 16);
    const fillG = parseInt(fillHex.slice(3, 5), 16);
    const fillB = parseInt(fillHex.slice(5, 7), 16);

    if (
      targetR === fillR &&
      targetG === fillG &&
      targetB === fillB &&
      targetA === 255
    )
      return;

    const queue = [sX, sY];
    const visited = new Uint8Array(w * h);

    while (queue.length > 0) {
      const cy = queue.pop();
      const cx = queue.pop();
      if (cx < 0 || cx >= w || cy < 0 || cy >= h) continue;

      const idx = cy * w + cx;
      if (visited[idx]) continue;
      visited[idx] = 1;

      const pIdx = idx * 4;
      if (
        Math.abs(data[pIdx] - targetR) < 18 &&
        Math.abs(data[pIdx + 1] - targetG) < 18 &&
        Math.abs(data[pIdx + 2] - targetB) < 18 &&
        Math.abs(data[pIdx + 3] - targetA) < 18
      ) {
        data[pIdx] = fillR;
        data[pIdx + 1] = fillG;
        data[pIdx + 2] = fillB;
        data[pIdx + 3] = 255;

        queue.push(cx + 1, cy, cx - 1, cy, cx, cy + 1, cx, cy - 1);
      }
    }
    ctx.putImageData(imgData, 0, 0);
  }

  // 9. Canvas Margin Sizing Handles (Right, Bottom, Bottom-Right)
  let resizing = null;

  stage.querySelectorAll(".canvas-handle").forEach((handle) => {
    handle.addEventListener("mousedown", (e) => {
      e.stopPropagation();
      e.preventDefault();
      if (!commitText()) return;
      commitFloatingSelection();
      saveCanvasSnapshot();
      resizing = {
        type: handle.dataset.handle,
        startX: e.clientX,
        startY: e.clientY,
        origW: canvas.width,
        origH: canvas.height,
        savedData: ctx.getImageData(0, 0, canvas.width, canvas.height),
      };
    });
  });

  listenWindow("mousemove", (e) => {
    if (!resizing) return;
    const dx = (e.clientX - resizing.startX) / zoomLevel;
    const dy = (e.clientY - resizing.startY) / zoomLevel;

    let newW = resizing.origW;
    let newH = resizing.origH;

    if (resizing.type === "e" || resizing.type === "se") {
      newW = Math.max(1, Math.round(resizing.origW + dx));
    }
    if (resizing.type === "s" || resizing.type === "se") {
      newH = Math.max(1, Math.round(resizing.origH + dy));
    }

    try {
      paintCanvasSize(newW, newH);
    } catch {
      return;
    }
    canvas.width = newW;
    canvas.height = newH;
    stage.style.width = newW + "px";
    stage.style.height = newH + "px";

    ctx.fillStyle = secondaryColor;
    ctx.fillRect(0, 0, newW, newH);
    ctx.putImageData(resizing.savedData, 0, 0);

    statusSize.textContent = `${newW} × ${newH} px`;
    applyZoom();
  });

  listenWindow("mouseup", () => {
    if (resizing) {
      resizing = null;
      updateCalculatedSize();
    }
  });

  // 10. Robust Clipboard Paste & File Import
  let lastPasteTime = 0;
  async function performPaste() {
    const now = Date.now();
    if (now - lastPasteTime < 150) return;
    lastPasteTime = now;

    closeAllMenus();
    if (!commitText()) return;
    commitFloatingSelection();

    // 1. If an in-app copy happened very recently (< 1.5s), use it immediately with zero latency
    const recentInApp =
      window.__cxpClipboard?.dataUrl &&
      now - (window.__cxpClipboard.timestamp || 0) < 1500
        ? window.__cxpClipboard
        : sharedPaintClipboard?.dataUrl &&
            now - (sharedPaintClipboard.timestamp || 0) < 1500
          ? sharedPaintClipboard
          : null;
    if (recentInApp?.dataUrl) {
      pasteDataUrl(recentInApp.dataUrl);
      return;
    }

    // 2. Desktop native IPC read (reads Windows OS clipboard + internal fallback)
    if (window.convertorDesktop?.readClipboard) {
      try {
        const clip = await window.convertorDesktop.readClipboard();
        if (clip && clip.type === "image") {
          if (clip.dataUrl) {
            pasteDataUrl(clip.dataUrl);
            return;
          } else if (clip.buffer) {
            const blob = new Blob([clip.buffer], {
              type: clip.ext === "png" ? "image/png" : "image/jpeg",
            });
            const url = URL.createObjectURL(blob);
            pasteDataUrl(url);
            return;
          }
        }
      } catch (ipcErr) {
        console.warn(
          "Desktop readClipboard failed, trying in-memory clipboards:",
          ipcErr,
        );
      }
    }

    // 3. In-app shared clipboards (Picture Viewer, Desktop, Background Studio, or other Paint window)
    if (window.__cxpClipboard?.dataUrl) {
      pasteDataUrl(window.__cxpClipboard.dataUrl);
      return;
    }
    if (sharedPaintClipboard?.dataUrl) {
      pasteDataUrl(sharedPaintClipboard.dataUrl);
      return;
    }
    if (internalClipboard?.dataUrl) {
      pasteDataUrl(internalClipboard.dataUrl);
      return;
    }
    if (internalClipboard?.blob) {
      const url = URL.createObjectURL(internalClipboard.blob);
      pasteDataUrl(url);
      return;
    }

    // 4. Browser navigator.clipboard read
    if (navigator.clipboard?.read) {
      try {
        const items = await navigator.clipboard.read();
        for (const item of items) {
          for (const type of item.types) {
            if (type.startsWith("image/")) {
              const blob = await item.getType(type);
              const url = URL.createObjectURL(blob);
              pasteDataUrl(url);
              return;
            }
          }
        }
      } catch (navErr) {
        console.warn("navigator.clipboard.read failed:", navErr);
      }
    }

    notify("Panoda yapıştırılacak görsel bulunamadı.");
  }

  function pasteDataUrl(src) {
    const img = new Image();
    img.onload = () => {
      saveCanvasSnapshot();
      activeTool = "select-rect";
      host.querySelectorAll(".tools-grid .tool-btn").forEach((b) => {
        b.classList.toggle("active", b.dataset.tool === "select-rect");
      });
      renderToolOptionsPane();

      let pw = img.width || 100;
      let ph = img.height || 100;
      if (pw > canvas.width || ph > canvas.height) {
        const ratio = Math.min(canvas.width / pw, canvas.height / ph);
        pw = Math.max(10, Math.round(pw * ratio));
        ph = Math.max(10, Math.round(ph * ratio));
      }
      const startX = Math.max(
        0,
        Math.min(
          canvas.width - pw,
          Math.round((paintViewport.scrollLeft + 16) / zoomLevel),
        ),
      );
      const startY = Math.max(
        0,
        Math.min(
          canvas.height - ph,
          Math.round((paintViewport.scrollTop + 16) / zoomLevel),
        ),
      );
      startFloatingSelection(img, startX, startY, pw, ph);
      notify(
        "✓ Görsel tuvale yapıştırıldı. Taşımak veya boyutlandırmak için seçim kutusunu kullanın.",
      );
    };
    img.src = src;
  }

  function isThisWorkspaceActive() {
    if (disposed) return false;
    const win = host.closest(".xp-window");
    if (!win) return true;
    if (win.hidden) return false;
    return win.classList.contains("active");
  }

  // System window paste listener (for external browser/OS paste events)
  const onWindowPaste = (ev) => {
    if (disposed) return;
    if (!isThisWorkspaceActive(ev)) return;
    if (isEditableTarget(ev.target)) return;
    if (Date.now() - lastPasteTime < 150) return;
    const items = ev.clipboardData?.items;
    if (!items) return;
    for (const item of items) {
      if (item.type.startsWith("image/")) {
        const blob = item.getAsFile();
        if (blob) {
          ev.preventDefault();
          lastPasteTime = Date.now();
          const url = URL.createObjectURL(blob);
          pasteDataUrl(url);
          return;
        }
      }
    }
  };
  listenWindow("paste", onWindowPaste);

  // File Open & Paste From Handlers
  paintFileInput.onchange = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const img = new Image();
    img.onload = () => {
      try {
        paintCanvasSize(img.naturalWidth, img.naturalHeight);
      } catch (error) {
        notify(error.message);
        return;
      }
      saveCanvasSnapshot();
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
      stage.style.width = canvas.width + "px";
      stage.style.height = canvas.height + "px";
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0);
      statusSize.textContent = `${canvas.width} × ${canvas.height} px`;
      zoomLevel = computeFitZoom();
      applyZoom();
      renderToolOptionsPane();
      entry = { name: file.name };
      notify(`✓ ${file.name} yüklendi.`);
      updateCalculatedSize();
    };
    img.src = URL.createObjectURL(file);
    paintFileInput.value = "";
  };

  paintPasteFileInput.onchange = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const img = new Image();
    img.onload = () => {
      saveCanvasSnapshot();
      const pw = Math.min(img.width, canvas.width);
      const ph = Math.min(img.height, canvas.height);
      startFloatingSelection(img, 20, 20, pw, ph);
      notify(`✓ ${file.name} tuvale eklendi.`);
    };
    img.src = URL.createObjectURL(file);
    paintPasteFileInput.value = "";
  };

  // Drag and drop onto paint viewport
  paintViewport.addEventListener("dragover", (e) => {
    e.preventDefault();
  });
  paintViewport.addEventListener("drop", (e) => {
    e.preventDefault();
    const files = e.dataTransfer?.files;
    if (files && files.length > 0) {
      const file = files[0];
      if (file.type.startsWith("image/")) {
        const img = new Image();
        img.onload = () => {
          saveCanvasSnapshot();
          const pw = Math.min(img.width, canvas.width);
          const ph = Math.min(img.height, canvas.height);
          startFloatingSelection(img, 20, 20, pw, ph);
          notify(`✓ ${file.name} tuvale aktarıldı.`);
        };
        img.src = URL.createObjectURL(file);
      }
    }
  });

  // 11. Menu Actions Handlers
  q("[data-menu='undo']").onclick = performUndo;
  q("[data-menu='redo']").onclick = performRedo;
  q("[data-menu='cut']").onclick = () => {
    closeAllMenus();
    copySelectionOrCanvas();
    if (floatingState.active) {
      pushUndo();
      floatingSelection.hidden = true;
      floatingSelection.style.display = "none";
      floatingState.active = false;
      notify("✓ Seçim kesildi.");
    }
  };
  q("[data-menu='copy']").onclick = () => {
    closeAllMenus();
    copySelectionOrCanvas();
  };
  q("[data-menu='paste']").onclick = performPaste;
  q("[data-menu='paste-from']").onclick = () => {
    closeAllMenus();
    paintPasteFileInput.click();
  };
  q("[data-menu='open-file']").onclick = () => {
    closeAllMenus();
    paintFileInput.click();
  };

  q("[data-menu='select-all']").onclick = () => {
    closeAllMenus();
    if (!commitText()) return;
    commitFloatingSelection();
    activeTool = "select-rect";
    renderToolOptionsPane();
    pushUndo();
    const fullBeforeCut = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const offCanvas = document.createElement("canvas");
    offCanvas.width = canvas.width;
    offCanvas.height = canvas.height;
    offCanvas.getContext("2d").putImageData(fullBeforeCut, 0, 0);
    ctx.fillStyle = secondaryColor;
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    startFloatingSelection(offCanvas, 0, 0, canvas.width, canvas.height);
  };

  q("[data-menu='clear']").onclick = () => {
    closeAllMenus();
    saveCanvasSnapshot();
    ctx.fillStyle = secondaryColor;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    scheduleCalculatedSize();
  };

  q("[data-menu='rotate-cw']").onclick = () => {
    closeAllMenus();
    saveCanvasSnapshot();
    const temp = document.createElement("canvas");
    temp.width = canvas.height;
    temp.height = canvas.width;
    const tCtx = temp.getContext("2d");
    tCtx.translate(temp.width / 2, temp.height / 2);
    tCtx.rotate(Math.PI / 2);
    tCtx.drawImage(canvas, -canvas.width / 2, -canvas.height / 2);

    canvas.width = temp.width;
    canvas.height = temp.height;
    stage.style.width = canvas.width + "px";
    stage.style.height = canvas.height + "px";
    ctx.drawImage(temp, 0, 0);
    statusSize.textContent = `${canvas.width} × ${canvas.height} px`;
    applyZoom();
    scheduleCalculatedSize();
  };

  q("[data-menu='flip-h']").onclick = () => {
    closeAllMenus();
    saveCanvasSnapshot();
    const temp = document.createElement("canvas");
    temp.width = canvas.width;
    temp.height = canvas.height;
    const tCtx = temp.getContext("2d");
    tCtx.translate(temp.width, 0);
    tCtx.scale(-1, 1);
    tCtx.drawImage(canvas, 0, 0);
    ctx.drawImage(temp, 0, 0);
    scheduleCalculatedSize();
  };

  q("[data-menu='flip-v']").onclick = () => {
    closeAllMenus();
    saveCanvasSnapshot();
    const temp = document.createElement("canvas");
    temp.width = canvas.width;
    temp.height = canvas.height;
    const tCtx = temp.getContext("2d");
    tCtx.translate(0, temp.height);
    tCtx.scale(1, -1);
    tCtx.drawImage(canvas, 0, 0);
    ctx.drawImage(temp, 0, 0);
    scheduleCalculatedSize();
  };

  q("[data-menu='invert']").onclick = () => {
    closeAllMenus();
    saveCanvasSnapshot();
    const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const d = imgData.data;
    for (let i = 0; i < d.length; i += 4) {
      d[i] = 255 - d[i];
      d[i + 1] = 255 - d[i + 1];
      d[i + 2] = 255 - d[i + 2];
    }
    ctx.putImageData(imgData, 0, 0);
    scheduleCalculatedSize();
  };

  // 12. Direct Save vs Save As Dialog & File Writing
  const saveModal = q("#saveModal");
  const saveFilename = q("#saveFilename");
  const saveFormat = q("#saveFormat");
  const saveQuality = q("#saveQuality");
  const saveQualityVal = q("#saveQualityVal");
  const qualityRow = q("#qualityRow");
  const saveCalculatedSize = q("#saveCalculatedSize");
  const statusFileSize = q("#statusFileSize");

  function encodeCanvas(mime, quality) {
    let target = canvas;
    if (mime === "image/jpeg") {
      target = document.createElement("canvas");
      target.width = canvas.width;
      target.height = canvas.height;
      const output = target.getContext("2d");
      output.fillStyle = "#ffffff";
      output.fillRect(0, 0, target.width, target.height);
      output.drawImage(canvas, 0, 0);
    }
    return new Promise((resolve) =>
      target.toBlob(
        (blob) => {
          if (target !== canvas) target.width = target.height = 1;
          resolve(blob);
        },
        mime,
        quality,
      ),
    );
  }

  let sizeGeneration=0,sizeTimer,sizeBlob=null;
  const outputKey=(mime,quality)=>JSON.stringify([mime,quality,canvas.width,canvas.height]);
  function scheduleCalculatedSize(){
    const generation=++sizeGeneration;clearTimeout(sizeTimer);sizeBlob=null;
    if(saveCalculatedSize)saveCalculatedSize.textContent="Hesaplanıyor…";
    sizeTimer=setTimeout(()=>void updateCalculatedSize(generation),500);
  }
  async function updateCalculatedSize(generation=++sizeGeneration) {
    if(disposed || generation!==sizeGeneration)return;
    try {
      const format = saveFormat.value;
      const mime =
        format === "png"
          ? "image/png"
          : format === "jpeg"
            ? "image/jpeg"
            : "image/webp";
      const quality = Number(saveQuality.value) / 100;
      const blob = await encodeCanvas(mime, quality);
      if (!blob || disposed || generation!==sizeGeneration) return;
      if(blob.type!==mime)throw Error("Tarayıcı seçilen biçimi kodlayamıyor.");
      sizeBlob={key:outputKey(mime,quality),blob};
      const kb =
        blob.size < 1048576
          ? `${(blob.size / 1024).toFixed(1)} KB`
          : `${(blob.size / 1048576).toFixed(2)} MB`;
      if (saveCalculatedSize) saveCalculatedSize.textContent = "Yaklaşık " + kb;
      if (statusFileSize) statusFileSize.textContent = `💾 ~ ${kb}`;
      return { blob, kb };
    } catch {
      if (!disposed && generation===sizeGeneration && saveCalculatedSize) saveCalculatedSize.textContent = "Boyut hesaplanamadı";
    }
  }

  function openSaveDialog() {
    closeAllMenus();
    if (!commitText()) return;
    commitFloatingSelection();
    const baseName = (entry?.name || "resim")
      .replace(/^Paint\s*-\s*/, "")
      .replace(/\.[^.]+$/, "");
    saveFilename.value = `${baseName}-duzenlendi`;
    qualityRow.hidden = saveFormat.value === "png";
    saveModal.hidden = false;
    sizeBlob=null;
    updateCalculatedSize();
    saveFilename.focus();
    saveFilename.select();
  }

  // Direct Save updates the workspace copy. Imported source files remain untouched.
  async function performDirectSave() {
    closeAllMenus();
    if (!commitText()) return;
    commitFloatingSelection();

    const rawName = (entry?.name || "").replace(/^Paint\s*-\s*/, "");
    const ext = (rawName.split(".").pop() || "png").toLowerCase();
    const mime =
      ext === "jpg" || ext === "jpeg"
        ? "image/jpeg"
        : ext === "webp"
          ? "image/webp"
          : "image/png";

    const blob = await encodeCanvas(mime, Number(saveQuality.value)/100);
    if (!blob) {
      notify("Görsel oluşturulamadı.");
      return;
    }
    const kb =
      blob.size < 1048576
        ? `${(blob.size / 1024).toFixed(1)} KB`
        : `${(blob.size / 1048576).toFixed(2)} MB`;

    // Overwrite in-place if existing file
    const targetId =
      entry?.nativeId ||
      entry?.sourceId ||
      (entry?.id && !String(entry.id).startsWith("paint-") ? entry.id : null);
    if (targetId && overwrite) {
      try {
        const updated = await overwrite(targetId, blob);
        if (!updated) {
          openSaveDialog();
          return;
        }
        if (updated.url) entry.url = updated.url;
        if (updated.previewURL) entry.previewURL = updated.previewURL;
        if(updated.id){entry.nativeId=updated.id;entry.sourceId=updated.id;entry.name=updated.name;}
        if (showBalloon) {
          showBalloon({
            title: t("balloon_done_title") || "İşlem tamamlandı",
            message: `✓ ${rawName} (${kb}) kaydedildi.`,
          });
        }
        notify(`✓ ${rawName} (${kb}) kaydedildi.`);
        return;
      } catch (err) {
        notify(err.message || "Kaydetme hatası");
      }
    }

    // If new blank canvas, open Save As modal
    openSaveDialog();
  }

  saveFormat.onchange = () => {
    qualityRow.hidden = saveFormat.value === "png";
    scheduleCalculatedSize();
  };

  saveQuality.oninput = () => {
    saveQualityVal.textContent = `${saveQuality.value}%`;
    scheduleCalculatedSize();
  };

  q("#modalClose").onclick = () => {
    saveModal.hidden = true;
    sizeGeneration++;clearTimeout(sizeTimer);sizeBlob=null;
  };
  q("#btnCancelSave").onclick = () => {
    saveModal.hidden = true;
    sizeGeneration++;clearTimeout(sizeTimer);sizeBlob=null;
  };

  async function performSaveAs() {
    try {
      const format = saveFormat.value;
      const ext = format === "jpeg" ? "jpg" : format;
      const mime =
        format === "png"
          ? "image/png"
          : format === "jpeg"
            ? "image/jpeg"
            : "image/webp";
      const quality = Number(saveQuality.value) / 100;
      const blob = sizeBlob?.key===outputKey(mime,quality)?sizeBlob.blob:await encodeCanvas(mime, quality);
      if (!blob) throw new Error("Görsel oluşturulamadı");

      let stem = saveFilename.value
        .trim()
        .replace(/^Paint\s*-\s*/, "")
        .replace(/\.[^.]+$/, "");
      if (!stem) stem = "resim-duzenlendi";
      const outName = `${stem}.${ext}`;
      const kb =
        blob.size < 1048576
          ? `${(blob.size / 1024).toFixed(1)} KB`
          : `${(blob.size / 1048576).toFixed(2)} MB`;

      saveModal.hidden = true;

      if (save) {
        await save(blob, outName, canvas.width, canvas.height);
      } else if (window.convertorDesktop?.saveBlob) {
        const bytes = new Uint8Array(await blob.arrayBuffer());
        await window.convertorDesktop.saveBlob(bytes, outName);
      }

      if (showBalloon) {
        showBalloon({
          title: t("balloon_done_title") || "İşlem tamamlandı",
          message: `✓ ${outName} (${kb}) masaüstüne kaydedildi.`,
        });
      }
      notify(`✓ ${outName} (${kb}) masaüstüne kaydedildi.`);
    } catch (e) {
      notify(e.message || "Kaydetme hatası");
    }
  }

  q("#btnConfirmSave").onclick = performSaveAs;
  q("#btnDirectSave").onclick = performDirectSave;
  q("#btnQuickSave").onclick = openSaveDialog;
  q("[data-menu='direct-save']").onclick = performDirectSave;
  q("[data-menu='save-as']").onclick = openSaveDialog;

  // 13. Direct Keyboard Shortcuts
  const onKeyDown = (ev) => {
    if (disposed) return;
    if (!isThisWorkspaceActive()) return;
    if (!canHandleWorkspaceShortcut(host, ev)) return;

    if (ev.ctrlKey && ev.key.toLowerCase() === "z") {
      ev.preventDefault();
      performUndo();
    } else if (ev.ctrlKey && ev.key.toLowerCase() === "y") {
      ev.preventDefault();
      performRedo();
    } else if (ev.ctrlKey && ev.key.toLowerCase() === "x") {
      ev.preventDefault();
      q("[data-menu='cut']").click();
    } else if (ev.ctrlKey && ev.key.toLowerCase() === "c") {
      ev.preventDefault();
      copySelectionOrCanvas();
    } else if (ev.ctrlKey && ev.shiftKey && ev.key.toLowerCase() === "s") {
      ev.preventDefault();
      openSaveDialog();
    } else if (ev.ctrlKey && ev.key.toLowerCase() === "s") {
      ev.preventDefault();
      performDirectSave();
    } else if (ev.ctrlKey && ev.key.toLowerCase() === "o") {
      ev.preventDefault();
      paintFileInput.click();
    } else if (ev.ctrlKey && ev.key.toLowerCase() === "v") {
      ev.preventDefault();
      performPaste();
    } else if (ev.ctrlKey && ev.key.toLowerCase() === "a") {
      ev.preventDefault();
      q("[data-menu='select-all']").click();
    } else if (ev.key === "Enter" || ev.key === "Escape") {
      if (!commitText()) return;
      commitFloatingSelection();
      resetInteractions();
    }
  };
  listenWindow("keydown", onKeyDown);

  // Initialize
  textOverlay.hidden = true;
  textOverlay.style.display = "none";
  textState.active = false;
  floatingSelection.hidden = true;
  floatingSelection.style.display = "none";
  renderToolOptionsPane();
  updateSwatchStates();
  applyZoom();
  if (canvas.width > 760 || canvas.height > 480) {
    requestAnimationFrame(() => {
      if (disposed) return;
      const fit = computeFitZoom();
      if (fit < 1) {
        zoomLevel = fit;
        applyZoom();
        renderToolOptionsPane();
      }
    });
  }
  setTimeout(updateCalculatedSize, 300);

  return () => {
    disposed = true;
    sizeGeneration++;clearTimeout(sizeTimer);sizeBlob=null;
    document.removeEventListener("click", onDocClick);
    for (const [type, handler] of windowListeners)
      window.removeEventListener(type, handler);
    windowListeners.length = 0;
    undoStack.length = 0;
    redoStack.length = 0;
    resizing = null;
    snapshotBeforeDrag = null;
    snapshotBeforeFloatingAction = null;
    floatingState.sourceCanvas = null;
    canvas.width =
      canvas.height =
      floatingCanvas.width =
      floatingCanvas.height =
        1;
    loadedImage = null;
    if (sprayInterval) clearInterval(sprayInterval);
  };
}
