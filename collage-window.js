import {canHandleWorkspaceShortcut} from "./shared/ui-input.js";
// MyFileDesktop — Dedicated Collage Studio Window (v0.10.0)
// Supports UNLIMITED photos (2 to 20+), dynamic layout templates (Grid, Freeform Drag/Resize,
// Hero Left/Top, Masonry, Polaroid Scatter, Photobooth Strips), frame borders, tilt angles,
// full canvas viewport zoom & pan (Ctrl+Wheel on empty space, zoom buttons, empty drag),
// 8-handle Luna selection box (width, height, and corner scaling), numeric width/height inputs,
// isolated Ctrl+Wheel photo rotation without triggering canvas zoom,
// transparent background & transparent/semi-transparent frame borders, and authentic Luna desktop integration.

import { t } from "./i18n.js";
import {
  COLLAGE_LAYOUTS,
  getCollageLayout,
  renderCollageToCanvas,
  drawFreeformPhoto,
  pointInRotatedRect,
  getHitHandle,
} from "./collage-engine.js";

export async function mountCollageWindow(
  host,
  initialImages = [],
  services = {},
) {
  const { save, notify, openPaint } = services;
  let disposed = false;

  // Working list of images
  const imageEntries = [...initialImages];
  const loadedImageElements = [];

  // Configuration State
  let template = "auto-grid";
  let aspectRatio = "1:1";
  let gap = 14;
  let radius = 6;
  let borderWidth = 0;
  let borderColor = "#ffffff";
  let borderOpacity = 100; // 0 to 100
  let tilt = 0;
  let backgroundColor = "#ffffff";
  let bgOpacity = 100; // 0 to 100

  // Canvas Viewport Zoom State
  let zoom = 1.0;

  // Freeform Mode State (Persistent array indexed 1:1 with loadedImageElements)
  let freeformPhotos = [];
  let freeformInitialized = false;
  let selectedPhotoIndex = -1;
  let isExporting = false;

  // Drag & Resize State
  let isPointerDown = false;
  let dragMode = null; // "move" | "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w"
  let dragStartX = 0;
  let dragStartY = 0;
  let dragStartPhotoX = 0;
  let dragStartPhotoY = 0;
  let dragStartPhotoW = 0;
  let dragStartPhotoH = 0;
  let dragStartCenterX = 0;
  let dragStartCenterY = 0;

  // Viewport Panning State
  let isPanning = false;
  let panStartX = 0;
  let panStartY = 0;
  let panScrollLeft = 0;
  let panScrollTop = 0;
  let spacePressed = false;

  // Dimensions
  let canvasW = 1200;
  let canvasH = 1200;

  function updateDimensions() {
    if (aspectRatio === "1:1") {
      canvasW = 1200;
      canvasH = 1200;
    } else if (aspectRatio === "4:3") {
      canvasW = 1200;
      canvasH = 900;
    } else if (aspectRatio === "3:2") {
      canvasW = 1200;
      canvasH = 800;
    } else if (aspectRatio === "16:9") {
      canvasW = 1280;
      canvasH = 720;
    } else if (aspectRatio === "9:16") {
      canvasW = 720;
      canvasH = 1280;
    }
  }
  updateDimensions();

  function hexToRgba(hex, opacityPercent) {
    if (hex === "transparent" || opacityPercent <= 0) return "transparent";
    const alpha = Math.max(0, Math.min(1, opacityPercent / 100));
    if (alpha >= 1) return hex;
    let c = hex.replace("#", "");
    if (c.length === 3) {
      c = c[0] + c[0] + c[1] + c[1] + c[2] + c[2];
    }
    const num = parseInt(c, 16);
    if (isNaN(num)) return hex;
    const r = (num >> 16) & 255;
    const g = (num >> 8) & 255;
    const b = num & 255;
    return `rgba(${r}, ${g}, ${b}, ${alpha.toFixed(2)})`;
  }

  // Load DOM images
  async function reloadImages() {
    loadedImageElements.length = 0;
    for (const entry of imageEntries) {
      const img = new Image();
      const src =
        entry.previewURL ||
        entry.url ||
        (entry.file instanceof Blob || entry.file instanceof File
          ? URL.createObjectURL(entry.file)
          : null);
      if (src) {
        if (!src.startsWith("blob:") && !src.startsWith("data:")) {
          img.crossOrigin = "anonymous";
        }
        await new Promise((res) => {
          img.onload = () => res();
          img.onerror = () => res();
          img.src = src;
        });
      }
      loadedImageElements.push(img);
    }
  }
  await reloadImages();

  // 1. Build DOM Structure
  host.innerHTML = `
    <div class="xp-collage-studio">
      <!-- Top Thumbnail Reordering Tray -->
      <div class="collage-tray-header">
        <div class="tray-title">
          <span>🖼 Fotoğraflar (${imageEntries.length})</span>
          <span class="tray-hint">Seçmek için görsele, sıralamak için oklara tıklayın:</span>
        </div>
        <div class="collage-thumbnails-strip" id="thumbnailsStrip">
          <!-- Rendered dynamically -->
        </div>
        <div class="tray-actions">
          <button type="button" class="xp-button" id="btnAddPhoto">➕ Fotoğraf Ekle</button>
          <input type="file" id="photoFileInput" accept="image/*" multiple hidden>
        </div>
      </div>

      <div class="collage-main-body">
        <!-- Left Options Sidebar -->
        <aside class="collage-sidebar">
          <!-- Layout Templates -->
          <div class="sidebar-group">
            <label class="group-label">Şablon Düzeni:</label>
            <div class="layout-grid">
              ${COLLAGE_LAYOUTS.map(
                (l) => `
                <button type="button" class="layout-btn ${l.id === template ? "active" : ""}" data-layout="${l.id}" title="${l.name}">
                  <span class="l-icon">${l.icon}</span>
                  <span class="l-name">${l.name.split(" ")[0]}</span>
                </button>
              `,
              ).join("")}
            </div>
          </div>

          <!-- Freeform Tools Section (Shown only in Freeform Mode) -->
          <div class="sidebar-group freeform-tools" id="freeformControls" style="display: ${template === "freeform" ? "flex" : "none"};">
            <label class="group-label">🖐 Serbest Mod Araçları:</label>
            <div class="freeform-focus-row">
              <label for="selPhotoFocus" class="ff-sublabel">Odaklanan Fotoğraf:</label>
              <select id="selPhotoFocus" class="xp-select ff-select">
                <!-- Populated dynamically -->
              </select>
            </div>
            
            <!-- Width and Height Manual Adjusters -->
            <div class="freeform-dim-row">
              <div class="dim-col">
                <label for="numPhotoW" class="ff-sublabel">Genişlik (px):</label>
                <input type="number" id="numPhotoW" class="xp-input dim-input" min="40" max="3000">
              </div>
              <div class="dim-col">
                <label for="numPhotoH" class="ff-sublabel">Yükseklik (px):</label>
                <input type="number" id="numPhotoH" class="xp-input dim-input" min="40" max="3000">
              </div>
            </div>

            <div class="freeform-selected-status" id="ffStatus">Fotoğraf seçin (tıklayın)</div>
            <div class="freeform-btn-grid">
              <button type="button" class="xp-button ff-btn" id="btnScaleUp" title="Seçili Fotoğrafı Büyüt">➕ Büyüt</button>
              <button type="button" class="xp-button ff-btn" id="btnScaleDown" title="Seçili Fotoğrafı Küçült">➖ Küçült</button>
              <button type="button" class="xp-button ff-btn" id="btnRotateLeft" title="Sola Döndür">↺ 5° Sola</button>
              <button type="button" class="xp-button ff-btn" id="btnRotateRight" title="Sağa Döndür">↻ 5° Sağa</button>
              <button type="button" class="xp-button ff-btn" id="btnBringFront" title="En Öne Getir">⬆ En Öne</button>
              <button type="button" class="xp-button ff-btn" id="btnSendBack" title="En Arkaya Gönder">⬇ En Arkaya</button>
              <button type="button" class="xp-button ff-btn" id="btnResetScatter" title="Yeniden Dağıt (Sıfırla)">⟲ Yeniden Dağıt</button>
            </div>
            <div class="freeform-hint">
              💡 <b>İpuçları:</b><br>
              • Fotoğraf üzerindeyken <b>Ctrl + Tekerlek</b> ile fotoğrafı sağa/sola döndürün.<br>
              • Mavi kutunun <b>sağ/sol</b> noktalarıyla genişliği, <b>üst/alt</b> noktalarıyla yüksekliği ayarlayın.<br>
              • Boş alanda <b>Ctrl + Tekerlek</b> ile tüm kolajı zoomlayın.<br>
              • Boş alana basıp sürükleyerek tuvali rahatça kaydırın.
            </div>
          </div>

          <!-- Canvas Aspect Ratio -->
          <div class="sidebar-group">
            <label class="group-label" for="selRatio">Tuval Oranı:</label>
            <select id="selRatio" class="xp-select">
              <option value="1:1" selected>1:1 Kare (Instagram / Profil)</option>
              <option value="4:3">4:3 Standart Fotoğraf</option>
              <option value="3:2">3:2 Klasik Baskı (10×15 cm)</option>
              <option value="16:9">16:9 Geniş Ekran (YouTube / TV)</option>
              <option value="9:16">9:16 Dikey Hikaye (Story / Reels)</option>
            </select>
          </div>

          <!-- Spacing & Corner Radius -->
          <div class="sidebar-group">
            <div class="slider-row">
              <label for="rangeGap">Fotoğraf Aralığı:</label>
              <output id="valGap">${gap} px</output>
            </div>
            <input type="range" id="rangeGap" min="0" max="40" value="${gap}">
          </div>

          <div class="sidebar-group">
            <div class="slider-row">
              <label for="rangeRadius">Köşe Yuvarlaklığı:</label>
              <output id="valRadius">${radius} px</output>
            </div>
            <input type="range" id="rangeRadius" min="0" max="50" value="${radius}">
          </div>

          <!-- Frames & Borders -->
          <div class="sidebar-group">
            <div class="slider-row">
              <label for="rangeBorder">Çerçeve Kalınlığı:</label>
              <output id="valBorder">${borderWidth} px</output>
            </div>
            <input type="range" id="rangeBorder" min="0" max="30" value="${borderWidth}">
          </div>

          <div class="sidebar-group">
            <div class="color-picker-row">
              <label for="colorBorder">Çerçeve Rengi:</label>
              <input type="color" id="colorBorder" value="${borderColor}">
            </div>
            <div class="slider-row">
              <label for="rangeBorderOpacity">Çerçeve Opaklığı:</label>
              <output id="valBorderOpacity">${borderOpacity}%</output>
            </div>
            <input type="range" id="rangeBorderOpacity" min="0" max="100" value="${borderOpacity}">
            <div class="color-preset-pills" id="borderPills">
              <span class="color-pill pill-transparent" data-col="transparent" title="Şeffaf Çerçeve"></span>
              <span class="color-pill" data-col="#ffffff" style="background:#ffffff;" title="Beyaz"></span>
              <span class="color-pill" data-col="#000000" style="background:#000000;" title="Siyah"></span>
              <span class="color-pill" data-col="#f5f0eb" style="background:#f5f0eb;" title="Krem"></span>
              <span class="color-pill" data-col="#d4af37" style="background:#d4af37;" title="Altın"></span>
              <span class="color-pill" data-col="#316ac5" style="background:#316ac5;" title="XP Mavisi"></span>
            </div>
          </div>

          <!-- Tilt Angle -->
          <div class="sidebar-group">
            <div class="slider-row">
              <label for="rangeTilt">Fotoğraf Eğimi (Tilt):</label>
              <output id="valTilt">${tilt}°</output>
            </div>
            <input type="range" id="rangeTilt" min="-5" max="5" value="${tilt}" step="0.5">
          </div>

          <!-- Background Color & Transparency -->
          <div class="sidebar-group">
            <div class="color-picker-row">
              <label for="colorBg">Zemin Rengi:</label>
              <input type="color" id="colorBg" value="${backgroundColor}">
            </div>
            <div class="slider-row">
              <label for="rangeBgOpacity">Zemin Opaklığı:</label>
              <output id="valBgOpacity">${bgOpacity}%</output>
            </div>
            <input type="range" id="rangeBgOpacity" min="0" max="100" value="${bgOpacity}">
            <div class="color-preset-pills" id="bgPills">
              <span class="color-pill pill-transparent" data-col="transparent" title="Şeffaf Zemin"></span>
              <span class="color-pill" data-col="#ffffff" style="background:#ffffff;" title="Beyaz"></span>
              <span class="color-pill" data-col="#f0f0f0" style="background:#f0f0f0;" title="Açık Gri"></span>
              <span class="color-pill" data-col="#222222" style="background:#222222;" title="Koyu Gri"></span>
              <span class="color-pill" data-col="#000000" style="background:#000000;" title="Siyah"></span>
              <span class="color-pill" data-col="#ece9d8" style="background:#ece9d8;" title="XP Beji"></span>
            </div>
          </div>
        </aside>

        <!-- Main Preview Canvas -->
        <main class="collage-viewport" id="collageViewport">
          <div class="collage-canvas-stage" id="canvasStage" style="width:${canvasW}px; height:${canvasH}px;">
            <canvas id="collageCanvas" width="${canvasW}" height="${canvasH}"></canvas>
          </div>
        </main>
      </div>

      <!-- Footer Bar with Actions & Zoom Controls -->
      <footer class="collage-footer">
        <div class="footer-left">
          <span class="info-tag" id="statusDim">${canvasW} × ${canvasH} px</span>
          <span class="info-tag" id="statusCount">${imageEntries.length} Fotoğraf</span>
          <!-- Zoom Controls -->
          <div class="zoom-controls">
            <button type="button" class="xp-button zoom-btn" id="btnZoomOut" title="Uzaklaştır (Ctrl -)">➖</button>
            <span class="zoom-level-text" id="zoomText">100%</span>
            <button type="button" class="xp-button zoom-btn" id="btnZoomIn" title="Yakınlaştır (Ctrl +)">➕</button>
            <button type="button" class="xp-button zoom-btn" id="btnZoomFit" title="Görünümü Ekrana Sığdır">🔍 Sığdır</button>
            <button type="button" class="xp-button zoom-btn" id="btnZoom100" title="Gerçek Boyut (%100)">1:1</button>
          </div>
        </div>
        <div class="footer-right">
          <button type="button" class="xp-button" id="btnEditInPaint">🎨 Paint ile Düzenle</button>
          <button type="button" class="xp-button primary" id="btnSaveCollage">💾 Masaüstüne Kaydet</button>
        </div>
      </footer>
    </div>
  `;

  // 2. Element References
  const q = (sel) => host.querySelector(sel);
  const viewport = q("#collageViewport");
  const canvas = q("#collageCanvas");
  const ctx = canvas.getContext("2d");
  const stage = q("#canvasStage");
  const thumbnailsStrip = q("#thumbnailsStrip");
  const btnAddPhoto = q("#btnAddPhoto");
  const photoFileInput = q("#photoFileInput");
  const selRatio = q("#selRatio");
  const rangeGap = q("#rangeGap");
  const valGap = q("#valGap");
  const rangeRadius = q("#rangeRadius");
  const valRadius = q("#valRadius");
  const rangeBorder = q("#rangeBorder");
  const valBorder = q("#valBorder");
  const colorBorder = q("#colorBorder");
  const rangeBorderOpacity = q("#rangeBorderOpacity");
  const valBorderOpacity = q("#valBorderOpacity");
  const rangeTilt = q("#rangeTilt");
  const valTilt = q("#valTilt");
  const colorBg = q("#colorBg");
  const rangeBgOpacity = q("#rangeBgOpacity");
  const valBgOpacity = q("#valBgOpacity");
  const statusDim = q("#statusDim");
  const statusCount = q("#statusCount");
  const btnSaveCollage = q("#btnSaveCollage");
  btnSaveCollage.textContent="💾 Farklı Kaydet";
  const btnEditInPaint = q("#btnEditInPaint");
  const freeformControls = q("#freeformControls");
  const selPhotoFocus = q("#selPhotoFocus");
  const numPhotoW = q("#numPhotoW");
  const numPhotoH = q("#numPhotoH");
  const ffStatus = q("#ffStatus");
  const btnScaleUp = q("#btnScaleUp");
  const btnScaleDown = q("#btnScaleDown");
  const btnRotateLeft = q("#btnRotateLeft");
  const btnRotateRight = q("#btnRotateRight");
  const btnBringFront = q("#btnBringFront");
  const btnSendBack = q("#btnSendBack");
  const btnResetScatter = q("#btnResetScatter");
  const btnZoomOut = q("#btnZoomOut");
  const btnZoomIn = q("#btnZoomIn");
  const btnZoomFit = q("#btnZoomFit");
  const btnZoom100 = q("#btnZoom100");
  const zoomText = q("#zoomText");

  // Viewport Zoom Logic
  function setZoom(newZoom) {
    zoom = Math.max(0.15, Math.min(3.0, newZoom));
    zoomText.textContent = `${Math.round(zoom * 100)}%`;
    stage.style.width = Math.round(canvasW * zoom) + "px";
    stage.style.height = Math.round(canvasH * zoom) + "px";
    drawCollage();
  }

  function fitToViewport() {
    if (!viewport) return;
    const vpW = viewport.clientWidth - 48;
    const vpH = viewport.clientHeight - 48;
    if (vpW <= 50 || vpH <= 50) return;
    const scale = Math.min(vpW / canvasW, vpH / canvasH, 1.0);
    setZoom(scale);
    setTimeout(() => {
      if (viewport) {
        viewport.scrollLeft = (viewport.scrollWidth - viewport.clientWidth) / 2;
        viewport.scrollTop = (viewport.scrollHeight - viewport.clientHeight) / 2;
      }
    }, 20);
  }

  btnZoomIn.onclick = () => setZoom(zoom * 1.2);
  btnZoomOut.onclick = () => setZoom(zoom / 1.2);
  btnZoomFit.onclick = () => fitToViewport();
  btnZoom100.onclick = () => setZoom(1.0);

  // Freeform Photos Initializer (Fixed: only resets when forced or count changed)
  function initFreeformPhotos(force = false) {
    if (
      !force &&
      freeformInitialized &&
      freeformPhotos.length === loadedImageElements.length
    ) {
      return;
    }

    const cells = getCollageLayout({
      template: "freeform",
      imageCount: loadedImageElements.length,
      width: canvasW,
      height: canvasH,
      gap,
      radius,
      borderWidth: borderWidth > 0 ? borderWidth : 6,
      borderColor: hexToRgba(borderColor, borderOpacity),
      tilt,
    });

    freeformPhotos = loadedImageElements.map((img, idx) => {
      const cell = cells[idx] || cells[0];
      const nw = img.naturalWidth || img.width || 400;
      const nh = img.naturalHeight || img.height || 300;
      const imgRatio = nw / nh;

      let w = cell.width;
      let h = Math.round(w / imgRatio);
      if (h > cell.height) {
        h = cell.height;
        w = Math.round(h * imgRatio);
      }
      const offsetX = cell.width > w ? Math.round((cell.width - w) / 2) : 0;
      const offsetY = cell.height > h ? Math.round((cell.height - h) / 2) : 0;

      return {
        id: "ff-" + idx + "-" + Date.now(),
        entry: imageEntries[idx],
        img,
        x: Math.round(cell.x + offsetX),
        y: Math.round(cell.y + offsetY),
        width: Math.max(80, Math.round(w)),
        height: Math.max(80, Math.round(h)),
        aspectRatio: imgRatio,
        angle: cell.angle || 0,
        radius: radius,
        borderWidth: borderWidth > 0 ? borderWidth : 6,
        borderColor: hexToRgba(borderColor, borderOpacity),
        shadow: true,
        zIndex: idx,
      };
    });

    freeformInitialized = true;
    if (selectedPhotoIndex === -1 && freeformPhotos.length > 0) {
      selectedPhotoIndex = 0;
    } else if (selectedPhotoIndex >= freeformPhotos.length) {
      selectedPhotoIndex = freeformPhotos.length - 1;
    }
    if (typeof window !== "undefined") {
      window.__freeformPhotos = freeformPhotos;
    }
    updateFreeformControlsUI();
  }

  function bringToFront(idx) {
    if (idx >= 0 && idx < freeformPhotos.length) {
      const p = freeformPhotos[idx];
      const maxZ = Math.max(...freeformPhotos.map((x) => x.zIndex || 0), 0);
      p.zIndex = maxZ + 1;
    }
  }

  function sendToBack(idx) {
    if (idx >= 0 && idx < freeformPhotos.length) {
      const p = freeformPhotos[idx];
      const minZ = Math.min(...freeformPhotos.map((x) => x.zIndex || 0), 0);
      p.zIndex = minZ - 1;
    }
  }

  function getActiveFreeformPhoto() {
    if (
      selectedPhotoIndex >= 0 &&
      selectedPhotoIndex < freeformPhotos.length
    ) {
      return freeformPhotos[selectedPhotoIndex];
    }
    if (freeformPhotos.length > 0) {
      selectedPhotoIndex = freeformPhotos.length - 1;
      return freeformPhotos[selectedPhotoIndex];
    }
    return null;
  }

  function updateFreeformControlsUI() {
    if (template !== "freeform") {
      freeformControls.style.display = "none";
      return;
    }
    freeformControls.style.display = "flex";

    // Populate selPhotoFocus options
    selPhotoFocus.innerHTML = freeformPhotos
      .map((p, idx) => {
        const name = p.entry?.name || `Fotoğraf #${idx + 1}`;
        const isSel = idx === selectedPhotoIndex ? "selected" : "";
        return `<option value="${idx}" ${isSel}>#${idx + 1}: ${name}</option>`;
      })
      .join("");

    if (
      selectedPhotoIndex >= 0 &&
      selectedPhotoIndex < freeformPhotos.length
    ) {
      const p = freeformPhotos[selectedPhotoIndex];
      const name = p.entry?.name || `Fotoğraf #${selectedPhotoIndex + 1}`;
      ffStatus.textContent = `${name} (${p.width}×${p.height} px, ${Math.round(p.angle)}°)`;
      numPhotoW.value = p.width;
      numPhotoH.value = p.height;
      numPhotoW.disabled = false;
      numPhotoH.disabled = false;
      btnScaleUp.disabled = false;
      btnScaleDown.disabled = false;
      btnRotateLeft.disabled = false;
      btnRotateRight.disabled = false;
      btnBringFront.disabled = false;
      btnSendBack.disabled = false;
    } else {
      ffStatus.textContent = "Fotoğraf seçin (tıklayın veya listeden seçin)";
      numPhotoW.value = "";
      numPhotoH.value = "";
      numPhotoW.disabled = true;
      numPhotoH.disabled = true;
      btnScaleUp.disabled = true;
      btnScaleDown.disabled = true;
      btnRotateLeft.disabled = true;
      btnRotateRight.disabled = true;
      btnBringFront.disabled = true;
      btnSendBack.disabled = true;
    }

    // Highlight active card in top strip
    thumbnailsStrip.querySelectorAll(".thumb-card").forEach((card, idx) => {
      const p = freeformPhotos[selectedPhotoIndex];
      if (p && imageEntries[idx] === p.entry) {
        card.classList.add("active-card");
      } else {
        card.classList.remove("active-card");
      }
    });
  }

  selPhotoFocus.onchange = () => {
    const idx = Number(selPhotoFocus.value);
    if (idx >= 0 && idx < freeformPhotos.length) {
      selectedPhotoIndex = idx;
      bringToFront(idx);
      updateFreeformControlsUI();
      drawCollage();
    }
  };

  numPhotoW.oninput = () => {
    const p = getActiveFreeformPhoto();
    if (!p) return;
    const val = Number(numPhotoW.value);
    if (val >= 40 && val <= 3000) {
      const cx = p.x + p.width / 2;
      p.width = Math.round(val);
      p.x = Math.round(cx - p.width / 2);
      p.aspectRatio = p.width / p.height;
      drawCollage();
    }
  };

  numPhotoH.oninput = () => {
    const p = getActiveFreeformPhoto();
    if (!p) return;
    const val = Number(numPhotoH.value);
    if (val >= 40 && val <= 3000) {
      const cy = p.y + p.height / 2;
      p.height = Math.round(val);
      p.y = Math.round(cy - p.height / 2);
      p.aspectRatio = p.width / p.height;
      drawCollage();
    }
  };

  // 3. Render Canvas
  function drawCollage(isExport = false) {
    updateDimensions();
    canvas.width = canvasW;
    canvas.height = canvasH;
    stage.style.width = Math.round(canvasW * zoom) + "px";
    stage.style.height = Math.round(canvasH * zoom) + "px";
    statusDim.textContent = `${canvasW} × ${canvasH} px`;
    statusCount.textContent = `${imageEntries.length} Fotoğraf`;

    const effectiveBg = hexToRgba(backgroundColor, bgOpacity);
    const effectiveBorder = hexToRgba(borderColor, borderOpacity);

    if (template === "freeform") {
      initFreeformPhotos();
      ctx.save();
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      if (effectiveBg !== "transparent") {
        ctx.fillStyle = effectiveBg;
        ctx.fillRect(0, 0, canvas.width, canvas.height);
      }

      // Draw in ascending zIndex order
      const sorted = [...freeformPhotos].sort(
        (a, b) => (a.zIndex || 0) - (b.zIndex || 0),
      );
      for (const photo of sorted) {
        photo.radius = radius;
        if (borderWidth > 0) {
          photo.borderWidth = borderWidth;
          photo.borderColor = effectiveBorder;
        } else {
          photo.borderWidth = 0;
        }
        const isSel = freeformPhotos.indexOf(photo) === selectedPhotoIndex;
        drawFreeformPhoto(ctx, photo, isSel, isExport, zoom);
      }
      ctx.restore();
    } else {
      const cells = getCollageLayout({
        template,
        imageCount: loadedImageElements.length,
        width: canvas.width,
        height: canvas.height,
        gap,
        radius,
        borderWidth,
        borderColor: effectiveBorder,
        tilt,
      });

      renderCollageToCanvas({
        canvas,
        cells,
        images: loadedImageElements,
        background: effectiveBg,
      });
    }
  }

  // Coordinate Conversion Helper (Accounts for Zoom)
  function getCanvasCoords(e) {
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / rect.width;
    const scaleY = canvas.height / rect.height;
    return {
      x: (e.clientX - rect.left) * scaleX,
      y: (e.clientY - rect.top) * scaleY,
    };
  }

  // Hit test helper
  function hitTest(x, y) {
    if (template !== "freeform" || !freeformPhotos.length) return null;

    // Zoom-adaptive hit radius so clicking handles is always easy
    const hitRadius = Math.max(22, Math.round(16 / Math.max(0.2, zoom)));

    // 1. Check resize handles of the currently selected photo first
    if (
      selectedPhotoIndex >= 0 &&
      selectedPhotoIndex < freeformPhotos.length
    ) {
      const selPhoto = freeformPhotos[selectedPhotoIndex];
      const handle = getHitHandle(x, y, selPhoto, hitRadius);
      if (handle) {
        return { index: selectedPhotoIndex, photo: selPhoto, hit: handle };
      }
    }

    // 2. Check photos from highest zIndex to lowest zIndex
    const sortedDesc = [...freeformPhotos]
      .map((photo, index) => ({ photo, index }))
      .sort((a, b) => (b.photo.zIndex || 0) - (a.photo.zIndex || 0));

    for (const { photo, index } of sortedDesc) {
      if (pointInRotatedRect(x, y, photo)) {
        return { index, photo, hit: "body" };
      }
    }
    return null;
  }

  // Viewport Panning with Middle Click or Click on Empty Space outside canvas
  viewport.addEventListener(
    "wheel",
    (e) => {
      if (e.ctrlKey) {
        e.preventDefault();
        const factor = e.deltaY < 0 ? 1.15 : 0.87;
        setZoom(zoom * factor);
      }
    },
    { passive: false },
  );

  viewport.addEventListener("mousedown", (e) => {
    // If middle click or spacebar or clicked background outside stage
    if (e.button === 1 || spacePressed || e.target === viewport) {
      e.preventDefault();
      isPanning = true;
      panStartX = e.clientX;
      panStartY = e.clientY;
      panScrollLeft = viewport.scrollLeft;
      panScrollTop = viewport.scrollTop;
      viewport.style.cursor = "grabbing";
    }
  });

  // Canvas Mouse Interactions (Drag, Resize, Selection, Panning)
  canvas.addEventListener("mousedown", (e) => {
    // Middle click or spacebar held: pan viewport
    if (e.button === 1 || spacePressed) {
      e.preventDefault();
      isPanning = true;
      panStartX = e.clientX;
      panStartY = e.clientY;
      panScrollLeft = viewport.scrollLeft;
      panScrollTop = viewport.scrollTop;
      viewport.style.cursor = "grabbing";
      return;
    }

    if (e.button !== 0) return;

    if (template === "freeform") {
      const { x, y } = getCanvasCoords(e);
      const hitRes = hitTest(x, y);

      if (hitRes) {
        isPointerDown = true;
        selectedPhotoIndex = hitRes.index;
        const photo = hitRes.photo;

        if (hitRes.hit === "body") {
          dragMode = "move";
          bringToFront(selectedPhotoIndex);
        } else {
          dragMode = hitRes.hit; // "nw", "n", "ne", "e", "se", "s", "sw", "w"
        }

        dragStartX = x;
        dragStartY = y;
        dragStartPhotoX = photo.x;
        dragStartPhotoY = photo.y;
        dragStartPhotoW = photo.width;
        dragStartPhotoH = photo.height;
        dragStartCenterX = photo.x + photo.width / 2;
        dragStartCenterY = photo.y + photo.height / 2;

        updateFreeformControlsUI();
        drawCollage();
      } else {
        // Clicked on empty canvas background: deselect and start pan
        selectedPhotoIndex = -1;
        updateFreeformControlsUI();
        drawCollage();

        isPanning = true;
        panStartX = e.clientX;
        panStartY = e.clientY;
        panScrollLeft = viewport.scrollLeft;
        panScrollTop = viewport.scrollTop;
        viewport.style.cursor = "grabbing";
      }
    }
  });

  const onMouseMove = (e) => {
    if (disposed) return;

    // Viewport panning
    if (isPanning) {
      const dx = e.clientX - panStartX;
      const dy = e.clientY - panStartY;
      viewport.scrollLeft = panScrollLeft - dx;
      viewport.scrollTop = panScrollTop - dy;
      return;
    }

    if (template !== "freeform") return;
    const { x, y } = getCanvasCoords(e);

    if (!isPointerDown) {
      // Hover cursor
      if (spacePressed) {
        canvas.style.cursor = "grab";
        return;
      }
      const hitRes = hitTest(x, y);
      if (hitRes) {
        if (hitRes.hit === "e" || hitRes.hit === "w") {
          canvas.style.cursor = "ew-resize";
        } else if (hitRes.hit === "n" || hitRes.hit === "s") {
          canvas.style.cursor = "ns-resize";
        } else if (hitRes.hit === "nw" || hitRes.hit === "se") {
          canvas.style.cursor = "nwse-resize";
        } else if (hitRes.hit === "ne" || hitRes.hit === "sw") {
          canvas.style.cursor = "nesw-resize";
        } else {
          canvas.style.cursor = "grab";
        }
      } else {
        canvas.style.cursor = "default";
      }
      return;
    }

    if (
      selectedPhotoIndex < 0 ||
      selectedPhotoIndex >= freeformPhotos.length
    ) {
      return;
    }

    const photo = freeformPhotos[selectedPhotoIndex];

    if (dragMode === "move") {
      canvas.style.cursor = "grabbing";
      const dx = x - dragStartX;
      const dy = y - dragStartY;
      photo.x = Math.round(dragStartPhotoX + dx);
      photo.y = Math.round(dragStartPhotoY + dy);
      updateFreeformControlsUI();
      drawCollage();
    } else if (dragMode === "e" || dragMode === "w") {
      // Independent Width Adjustment (Genişlik)
      canvas.style.cursor = "ew-resize";
      const rad = (-(photo.angle || 0) * Math.PI) / 180;
      const cos = Math.cos(rad);
      const sin = Math.sin(rad);
      const dx = x - dragStartCenterX;
      const dy = y - dragStartCenterY;
      const lx = cos * dx - sin * dy;

      const newW = Math.max(40, Math.min(canvas.width * 2, Math.round(Math.abs(lx) * 2)));
      photo.width = newW;
      photo.x = Math.round(dragStartCenterX - newW / 2);
      photo.aspectRatio = photo.width / photo.height;

      updateFreeformControlsUI();
      drawCollage();
    } else if (dragMode === "n" || dragMode === "s") {
      // Independent Height Adjustment (Uzunluk / Yükseklik)
      canvas.style.cursor = "ns-resize";
      const rad = (-(photo.angle || 0) * Math.PI) / 180;
      const cos = Math.cos(rad);
      const sin = Math.sin(rad);
      const dx = x - dragStartCenterX;
      const dy = y - dragStartCenterY;
      const ly = sin * dx + cos * dy;

      const newH = Math.max(40, Math.min(canvas.height * 2, Math.round(Math.abs(ly) * 2)));
      photo.height = newH;
      photo.y = Math.round(dragStartCenterY - newH / 2);
      photo.aspectRatio = photo.width / photo.height;

      updateFreeformControlsUI();
      drawCollage();
    } else if (
      dragMode === "se" ||
      dragMode === "sw" ||
      dragMode === "ne" ||
      dragMode === "nw"
    ) {
      // Corner proportional resize
      const rad = (-(photo.angle || 0) * Math.PI) / 180;
      const cos = Math.cos(rad);
      const sin = Math.sin(rad);
      const dx = x - dragStartCenterX;
      const dy = y - dragStartCenterY;
      const lx = cos * dx - sin * dy;

      const targetHalfW = Math.max(25, Math.abs(lx));
      const newW = Math.max(
        40,
        Math.min(canvas.width * 2, Math.round(targetHalfW * 2)),
      );
      const newH = Math.max(40, Math.round(newW / (photo.aspectRatio || 1)));

      photo.width = newW;
      photo.height = newH;
      photo.x = Math.round(dragStartCenterX - newW / 2);
      photo.y = Math.round(dragStartCenterY - newH / 2);

      updateFreeformControlsUI();
      drawCollage();
    }
  };

  const onMouseUp = () => {
    if (isPanning) {
      isPanning = false;
      viewport.style.cursor = spacePressed ? "grab" : "";
    }
    if (isPointerDown) {
      isPointerDown = false;
      dragMode = null;
      if (canvas) canvas.style.cursor = "default";
      updateFreeformControlsUI();
      drawCollage();
    }
  };

  const onKeyDown = (e) => {
    if (disposed) return;
    if(!canHandleWorkspaceShortcut(host,e))return;
    if (e.ctrlKey) {
      if (e.key === "+" || e.key === "=") {
        e.preventDefault();
        setZoom(zoom * 1.2);
      } else if (e.key === "-") {
        e.preventDefault();
        setZoom(zoom / 1.2);
      } else if (e.key === "0") {
        e.preventDefault();
        fitToViewport();
      }
    }
    if (
      e.code === "Space" &&
      !e.repeat &&
      document.activeElement?.tagName !== "INPUT" &&
      document.activeElement?.tagName !== "SELECT"
    ) {
      spacePressed = true;
      if (viewport) viewport.style.cursor = "grab";
    }
  };

  const onKeyUp = (e) => {
    if (e.code === "Space") {
      spacePressed = false;
      if (viewport && !isPanning) viewport.style.cursor = "";
    }
  };

  window.addEventListener("mousemove", onMouseMove);
  window.addEventListener("mouseup", onMouseUp);
  window.addEventListener("keydown", onKeyDown);
  window.addEventListener("keyup", onKeyUp);

  // Canvas Wheel Handler (Isolated: Ctrl+Wheel on photo ROTATES ONLY that photo; Ctrl+Wheel on empty space ZOOMS view)
  canvas.addEventListener(
    "wheel",
    (e) => {
      e.preventDefault();
      e.stopPropagation(); // Crucial: prevents wheel event from bubbling to viewport zoom!

      const { x, y } = getCanvasCoords(e);
      let targetPhoto = null;
      let targetIdx = -1;

      if (template === "freeform") {
        // Find topmost photo directly under cursor
        const sortedDesc = [...freeformPhotos]
          .map((photo, index) => ({ photo, index }))
          .sort((a, b) => (b.photo.zIndex || 0) - (a.photo.zIndex || 0));

        for (const { photo, index } of sortedDesc) {
          if (pointInRotatedRect(x, y, photo)) {
            targetPhoto = photo;
            targetIdx = index;
            break;
          }
        }
      }

      // If mouse is interacting with a photo:
      if (targetPhoto) {
        selectedPhotoIndex = targetIdx;

        if (e.ctrlKey || e.shiftKey) {
          // Ctrl + Wheel OR Shift + Wheel: ROTATES ONLY the photo left/right!
          const delta = e.deltaY < 0 ? 3 : -3;
          targetPhoto.angle = Math.round(targetPhoto.angle + delta);
        } else {
          // Normal Wheel over photo: SCALES ONLY the photo up/down!
          const factor = e.deltaY < 0 ? 1.08 : 0.92;
          const cx = targetPhoto.x + targetPhoto.width / 2;
          const cy = targetPhoto.y + targetPhoto.height / 2;
          const newW = Math.max(
            40,
            Math.min(canvas.width * 2, Math.round(targetPhoto.width * factor)),
          );
          const newH = Math.max(40, Math.round(newW / (targetPhoto.aspectRatio || 1)));

          targetPhoto.width = newW;
          targetPhoto.height = newH;
          targetPhoto.x = Math.round(cx - newW / 2);
          targetPhoto.y = Math.round(cy - newH / 2);
        }

        updateFreeformControlsUI();
        drawCollage();
        return;
      }

      // If mouse is over EMPTY canvas space:
      if (e.ctrlKey) {
        // Ctrl + Wheel over empty space: ZOOMS THE WHOLE COLLAGE VIEW!
        const factor = e.deltaY < 0 ? 1.15 : 0.87;
        setZoom(zoom * factor);
      } else {
        // Normal Wheel over empty space: scroll viewport
        viewport.scrollTop += e.deltaY;
      }
    },
    { passive: false },
  );

  // Freeform Sidebar Action Buttons
  btnScaleUp.onclick = () => {
    const p = getActiveFreeformPhoto();
    if (!p) return;
    const cx = p.x + p.width / 2;
    const cy = p.y + p.height / 2;
    p.width = Math.min(canvas.width * 2, Math.round(p.width * 1.15));
    p.height = Math.round(p.width / p.aspectRatio);
    p.x = Math.round(cx - p.width / 2);
    p.y = Math.round(cy - p.height / 2);
    updateFreeformControlsUI();
    drawCollage();
  };

  btnScaleDown.onclick = () => {
    const p = getActiveFreeformPhoto();
    if (!p) return;
    const cx = p.x + p.width / 2;
    const cy = p.y + p.height / 2;
    p.width = Math.max(40, Math.round(p.width * 0.85));
    p.height = Math.round(p.width / p.aspectRatio);
    p.x = Math.round(cx - p.width / 2);
    p.y = Math.round(cy - p.height / 2);
    updateFreeformControlsUI();
    drawCollage();
  };

  btnRotateLeft.onclick = () => {
    const p = getActiveFreeformPhoto();
    if (!p) return;
    p.angle = Math.round(p.angle - 5);
    updateFreeformControlsUI();
    drawCollage();
  };

  btnRotateRight.onclick = () => {
    const p = getActiveFreeformPhoto();
    if (!p) return;
    p.angle = Math.round(p.angle + 5);
    updateFreeformControlsUI();
    drawCollage();
  };

  btnBringFront.onclick = () => {
    if (selectedPhotoIndex >= 0) {
      bringToFront(selectedPhotoIndex);
      updateFreeformControlsUI();
      drawCollage();
    }
  };

  btnSendBack.onclick = () => {
    if (selectedPhotoIndex >= 0) {
      sendToBack(selectedPhotoIndex);
      updateFreeformControlsUI();
      drawCollage();
    }
  };

  btnResetScatter.onclick = () => {
    initFreeformPhotos(true);
    drawCollage();
  };

  // 4. Render Thumbnail Tray
  function renderThumbnails() {
    thumbnailsStrip.innerHTML = imageEntries
      .map((entry, idx) => {
        const isHero =
          (template === "hero-left" || template === "hero-top") && idx === 0;
        const src =
          entry.previewURL ||
          entry.url ||
          (entry.file ? URL.createObjectURL(entry.file) : "");
        const isSelected =
          template === "freeform" &&
          freeformPhotos[selectedPhotoIndex]?.entry === entry;
        return `
          <div class="thumb-card ${isHero ? "hero-card" : ""} ${isSelected ? "active-card" : ""}" data-idx="${idx}" title="Seçmek için tıklayın">
            <div class="thumb-badge">${isHero ? "⭐ Ana Fotoğraf" : `#${idx + 1}`}</div>
            <img src="${src}" alt="Foto ${idx + 1}" class="thumb-img">
            <div class="thumb-controls">
              <button type="button" class="thumb-btn btn-swap-left" data-swap="${idx - 1}" ${idx === 0 ? "disabled" : ""} title="Sola Taşı">◀</button>
              <button type="button" class="thumb-btn btn-remove" data-remove="${idx}" title="Kaldır">×</button>
              <button type="button" class="thumb-btn btn-swap-right" data-swap="${idx + 1}" ${idx === imageEntries.length - 1 ? "disabled" : ""} title="Sağa Taşı">▶</button>
            </div>
          </div>
        `;
      })
      .join("");
  }

  // Handle Thumbnail Clicking & Reordering & Removal
  thumbnailsStrip.addEventListener("click", async (e) => {
    const swapBtn = e.target.closest("[data-swap]");
    const removeBtn = e.target.closest("[data-remove]");
    const card = e.target.closest(".thumb-card");

    if (swapBtn && !swapBtn.disabled) {
      const targetIdx = Number(swapBtn.dataset.swap);
      const currentIdx = Number(card.dataset.idx);
      if (
        targetIdx >= 0 &&
        targetIdx < imageEntries.length &&
        currentIdx !== targetIdx
      ) {
        const tempE = imageEntries[currentIdx];
        imageEntries[currentIdx] = imageEntries[targetIdx];
        imageEntries[targetIdx] = tempE;

        const tempImg = loadedImageElements[currentIdx];
        loadedImageElements[currentIdx] = loadedImageElements[targetIdx];
        loadedImageElements[targetIdx] = tempImg;

        if (freeformPhotos.length) {
          initFreeformPhotos(true);
        }

        renderThumbnails();
        drawCollage();
      }
      return;
    }

    if (removeBtn) {
      const idx = Number(removeBtn.dataset.remove);
      if (imageEntries.length <= 2) {
        notify("Kolaj oluşturmak için en az 2 fotoğraf gereklidir.");
        return;
      }
      imageEntries.splice(idx, 1);
      loadedImageElements.splice(idx, 1);
      if (freeformPhotos.length) {
        initFreeformPhotos(true);
      }
      renderThumbnails();
      drawCollage();
      return;
    }

    // Clicking card selects that photo on canvas
    if (card && !swapBtn && !removeBtn) {
      const idx = Number(card.dataset.idx);
      if (template === "freeform") {
        if (idx >= 0 && idx < freeformPhotos.length) {
          selectedPhotoIndex = idx;
          bringToFront(idx);
          updateFreeformControlsUI();
          drawCollage();
        }
      }
    }
  });

  // Add Photos Button
  btnAddPhoto.onclick = () => photoFileInput.click();
  photoFileInput.onchange = async (e) => {
    const files = Array.from(e.target.files || []);
    if (!files.length) return;
    for (const f of files) {
      imageEntries.push({
        id: "img-" + Math.random().toString(36).slice(2),
        name: f.name,
        file: f,
        url: URL.createObjectURL(f),
      });
    }
    await reloadImages();
    if (template === "freeform") {
      initFreeformPhotos(true);
    }
    renderThumbnails();
    drawCollage();
    photoFileInput.value = "";
  };

  // 5. Sidebar Controls Listeners
  q(".layout-grid").addEventListener("click", (e) => {
    const btn = e.target.closest(".layout-btn");
    if (!btn) return;
    template = btn.dataset.layout;
    q(".layout-grid")
      .querySelectorAll(".layout-btn")
      .forEach((b) => b.classList.remove("active"));
    btn.classList.add("active");

    if (template === "freeform") {
      initFreeformPhotos();
    }
    updateFreeformControlsUI();
    renderThumbnails();
    drawCollage();
  });

  selRatio.onchange = () => {
    aspectRatio = selRatio.value;
    if (template === "freeform") {
      initFreeformPhotos(true);
    }
    drawCollage();
    fitToViewport();
  };

  rangeGap.oninput = () => {
    gap = Number(rangeGap.value);
    valGap.textContent = `${gap} px`;
    if (template === "freeform") {
      initFreeformPhotos(true);
    }
    drawCollage();
  };

  rangeRadius.oninput = () => {
    radius = Number(rangeRadius.value);
    valRadius.textContent = `${radius} px`;
    drawCollage();
  };

  rangeBorder.oninput = () => {
    borderWidth = Number(rangeBorder.value);
    valBorder.textContent = `${borderWidth} px`;
    drawCollage();
  };

  colorBorder.oninput = () => {
    borderColor = colorBorder.value;
    if (borderOpacity === 0) {
      borderOpacity = 100;
      rangeBorderOpacity.value = 100;
      valBorderOpacity.textContent = "100%";
    }
    drawCollage();
  };

  rangeBorderOpacity.oninput = () => {
    borderOpacity = Number(rangeBorderOpacity.value);
    valBorderOpacity.textContent = `${borderOpacity}%`;
    drawCollage();
  };

  q("#borderPills").addEventListener("click", (e) => {
    const pill = e.target.closest(".color-pill");
    if (!pill) return;
    if (pill.dataset.col === "transparent") {
      borderOpacity = 0;
      rangeBorderOpacity.value = 0;
      valBorderOpacity.textContent = "0%";
    } else {
      borderColor = pill.dataset.col;
      colorBorder.value = borderColor;
      if (borderOpacity === 0) {
        borderOpacity = 100;
        rangeBorderOpacity.value = 100;
        valBorderOpacity.textContent = "100%";
      }
    }
    drawCollage();
  });

  rangeTilt.oninput = () => {
    tilt = Number(rangeTilt.value);
    valTilt.textContent = `${tilt}°`;
    if (template === "freeform") {
      initFreeformPhotos(true);
    }
    drawCollage();
  };

  colorBg.oninput = () => {
    backgroundColor = colorBg.value;
    if (bgOpacity === 0) {
      bgOpacity = 100;
      rangeBgOpacity.value = 100;
      valBgOpacity.textContent = "100%";
    }
    drawCollage();
  };

  rangeBgOpacity.oninput = () => {
    bgOpacity = Number(rangeBgOpacity.value);
    valBgOpacity.textContent = `${bgOpacity}%`;
    drawCollage();
  };

  q("#bgPills").addEventListener("click", (e) => {
    const pill = e.target.closest(".color-pill");
    if (!pill) return;
    if (pill.dataset.col === "transparent") {
      bgOpacity = 0;
      rangeBgOpacity.value = 0;
      valBgOpacity.textContent = "0%";
    } else {
      backgroundColor = pill.dataset.col;
      colorBg.value = backgroundColor;
      if (bgOpacity === 0) {
        bgOpacity = 100;
        rangeBgOpacity.value = 100;
        valBgOpacity.textContent = "100%";
      }
    }
    drawCollage();
  });

  // 6. Save Collage Action (Fixed: handles transparency with PNG export, saves to disk and desktop)
  btnSaveCollage.onclick = async () => {
    try {
      const prevSelected = selectedPhotoIndex;
      selectedPhotoIndex = -1;
      drawCollage(true);

      const isTransparent = bgOpacity < 100 || backgroundColor === "transparent";
      const mimeType = isTransparent ? "image/png" : "image/jpeg";
      const ext = isTransparent ? "png" : "jpg";
      const outName = `kolaj-${Date.now()}.${ext}`;

      let blob = null;
      try {
        blob = await new Promise((resolve, reject) => {
          canvas.toBlob(
            (b) => {
              if (b) resolve(b);
              else reject(new Error("canvas.toBlob null"));
            },
            mimeType,
            0.95,
          );
        });
      } catch {
        const dataUrl = canvas.toDataURL(mimeType, 0.95);
        const binStr = atob(dataUrl.split(",")[1]);
        const len = binStr.length;
        const arr = new Uint8Array(len);
        for (let i = 0; i < len; i++) {
          arr[i] = binStr.charCodeAt(i);
        }
        blob = new Blob([arr], { type: mimeType });
      }

      selectedPhotoIndex = prevSelected;
      drawCollage(false);

      if (!blob) throw new Error("Kolaj oluşturulamadı.");

      const kb = `${(blob.size / 1024).toFixed(1)} KB`;

      if (save) {
        await save(blob, outName, canvas.width, canvas.height);
      } else if (window.convertorDesktop?.saveBlob) {
        const bytes = new Uint8Array(await blob.arrayBuffer());
        await window.convertorDesktop.saveBlob(bytes, outName);
      }

      if (services.showBalloon) {
        services.showBalloon({
          title: "Kolaj Kaydedildi",
          message: `✓ ${outName} (${kb}) masaüstüne kaydedildi.`,
        });
      }
      notify(`✓ ${outName} (${kb}) masaüstüne kaydedildi.`);
    } catch (err) {
      console.error("Collage save error:", err);
      notify(err.message || "Kaydetme hatası");
    }
  };

  // 7. Edit in Paint Action (Clean export without selection handles)
  btnEditInPaint.onclick = async () => {
    try {
      const prevSelected = selectedPhotoIndex;
      selectedPhotoIndex = -1;
      drawCollage(true);

      const blob = await new Promise((res) =>
        canvas.toBlob(res, "image/png"),
      );

      selectedPhotoIndex = prevSelected;
      drawCollage(false);

      if (!blob) return;
      const url = URL.createObjectURL(blob);
      if (openPaint) {
        openPaint({
          id: "collage-" + Date.now(),
          name: "kolaj-duzenle.png",
          url,
          file: blob,
        });
      } else {
        notify("Paint Studio açılamadı.");
      }
    } catch (e) {
      notify(e.message || "Hata");
    }
  };

  // Initial draw & auto-fit
  renderThumbnails();
  drawCollage();
  setTimeout(() => fitToViewport(), 50);

  return () => {
    disposed = true;
    window.removeEventListener("mousemove", onMouseMove);
    window.removeEventListener("mouseup", onMouseUp);
    window.removeEventListener("keydown", onKeyDown);
    window.removeEventListener("keyup", onKeyUp);
  };
}
