import {canHandleWorkspaceShortcut} from "./shared/ui-input.js";
// MyFileDesktop - Windows Picture and Fax Viewer (v0.10.1)
// Authentic Windows XP image viewing experience with zoom, mouse-centered Ctrl+Wheel zoom,
// rotation, and seamless "Edit with Paint" handoff without scroll clipping.

import { t } from "./i18n.js";

/**
 * Mounts the Windows XP Picture and Fax Viewer
 *
 * @param {HTMLElement} host
 * @param {Object} entry
 * @param {Object} services - { openPaint, notify, save }
 */
export async function mountPictureViewer(host, entry, services = {}) {
  let zoom = 1.0;
  let fitMode = true;
  let rotation = 0;

  let ownedBlobUrl = null;
  let imgUrl = entry.url || entry.previewURL;
  if (!imgUrl && entry.blob instanceof Blob) {
    ownedBlobUrl = URL.createObjectURL(entry.blob);
    imgUrl = ownedBlobUrl;
  } else if (!imgUrl && entry.file instanceof Blob) {
    ownedBlobUrl = URL.createObjectURL(entry.file);
    imgUrl = ownedBlobUrl;
  }
  const nativeAssetId = entry.nativeId || entry.id;
  if (!imgUrl && nativeAssetId) {
    imgUrl = `cxp://app/asset/${nativeAssetId}?t=${Date.now()}`;
  }

  host.innerHTML = `
    <div class="xp-picture-viewer" style="position:relative;">
      <div class="pic-viewport" id="picViewport">
        <div class="pic-stage-wrapper" id="picStageWrapper">
          <img src="${imgUrl}" class="pic-img fit" id="picImg" alt="${entry.name}" draggable="false" crossOrigin="anonymous" />
        </div>
      </div>
      <div class="xp-paint-context-menu" id="picContextMenu" hidden style="display:none; z-index:5000;">
        <button type="button" data-pic-act="copy">📋 Görseli Kopyala (Ctrl+C)</button>
        <button type="button" data-pic-act="paint">🎨 Paint ile Düzenle</button>
        <hr class="paint-menu-sep">
        <button type="button" data-pic-act="rotate-cw">🔄 Saat Yönünde Döndür</button>
        <button type="button" data-pic-act="fit">↔ Ekrana Sığdır / 1:1</button>
      </div>
      <footer class="pic-toolbar">
        <div class="pic-tools-group">
          <button type="button" class="xp-button pic-btn" id="picZoomIn" title="Yakınlaştır (Ctrl + Tekerlek)">🔍+</button>
          <button type="button" class="xp-button pic-btn" id="picZoomOut" title="Uzaklaştır">🔍−</button>
          <button type="button" class="xp-button pic-btn active" id="picFit" title="En Uygun Boyut (Ekrana Sığdır)">↔</button>
          <button type="button" class="xp-button pic-btn" id="picActual" title="Gerçek Boyut (100%)">1:1</button>
          <span class="pic-sep"></span>
          <button type="button" class="xp-button pic-btn" id="picRotateCCW" title="Saat Yönünün Tersine 90° Döndür">↺</button>
          <button type="button" class="xp-button pic-btn" id="picRotateCW" title="Saat Yönünde 90° Döndür">🔄</button>
          <span class="pic-sep"></span>
          <button type="button" class="xp-button pic-btn" id="picCopy" title="Görseli Panoya Kopyala (Ctrl+C)">
            <span class="pic-btn-icon">📋</span>
            <span class="paint-btn-text">Kopyala</span>
          </button>
          <button type="button" class="xp-button pic-btn primary" id="picEditPaint" title="Paint ile Düzenle">
            <span class="pic-btn-icon">🎨</span>
            <span class="paint-btn-text">Paint</span>
          </button>
        </div>
        <div class="pic-info" id="picInfo">Yükleniyor…</div>
      </footer>
    </div>
  `;

  const q = (sel) => host.querySelector(sel);
  const viewport = q("#picViewport");
  const stageWrapper = q("#picStageWrapper");
  const img = q("#picImg");
  const info = q("#picInfo");

  let fallbackTried = false;
  img.onload = () => {
    const nw = img.naturalWidth || 0;
    const nh = img.naturalHeight || 0;
    const sz = entry.size ? (entry.size / 1024).toFixed(1) + " KB" : "";
    info.textContent = `${nw} × ${nh} px ${sz ? "· " + sz : ""}`;
    updateTransform();
  };

  img.onerror = () => {
    if (!fallbackTried && nativeAssetId) {
      fallbackTried = true;
      img.src = `cxp://app/asset/${nativeAssetId}?t=${Date.now()}`;
      return;
    }
    if (entry.blob instanceof Blob && !ownedBlobUrl) {
      ownedBlobUrl = URL.createObjectURL(entry.blob);
      img.src = ownedBlobUrl;
      return;
    }
    info.textContent = "Görsel yüklenemedi";
  };

  function updateTransform() {
    const nw = img.naturalWidth || 800;
    const nh = img.naturalHeight || 600;

    if (fitMode) {
      img.className = "pic-img fit";
      img.style.width = "";
      img.style.height = "";
      img.style.maxWidth = "100%";
      img.style.maxHeight = "100%";
      stageWrapper.style.width = "100%";
      stageWrapper.style.height = "100%";
      stageWrapper.style.alignItems = "center";
      stageWrapper.style.justifyContent = "center";
      img.style.transform = `rotate(${rotation}deg)`;
      q("#picFit")?.classList.add("active");
      q("#picActual")?.classList.remove("active");
    } else {
      img.className = "pic-img actual";
      const isQuarterTurn = rotation === 90 || rotation === 270;
      const targetW = Math.round((isQuarterTurn ? nh : nw) * zoom);
      const targetH = Math.round((isQuarterTurn ? nw : nh) * zoom);

      img.style.maxWidth = "none";
      img.style.maxHeight = "none";
      img.style.width = `${Math.round(nw * zoom)}px`;
      img.style.height = `${Math.round(nh * zoom)}px`;
      img.style.transform = `rotate(${rotation}deg)`;

      // Align to top-left with padding so zoomed image top/left is never pushed into inaccessible negative scroll space
      stageWrapper.style.alignItems = "flex-start";
      stageWrapper.style.justifyContent = "flex-start";
      stageWrapper.style.width = `${Math.max(viewport.clientWidth, targetW + 40)}px`;
      stageWrapper.style.height = `${Math.max(viewport.clientHeight, targetH + 40)}px`;

      q("#picFit")?.classList.remove("active");
      if (Math.abs(zoom - 1.0) < 0.05) {
        q("#picActual")?.classList.add("active");
      } else {
        q("#picActual")?.classList.remove("active");
      }
    }
  }

  q("#picZoomIn").onclick = () => {
    const nw = img.naturalWidth || 800;
    if (fitMode) {
      zoom = Math.max(1.0, (img.clientWidth / nw) * 1.25);
    } else {
      zoom = Math.min(8.0, zoom * 1.25);
    }
    fitMode = false;
    updateTransform();
  };

  q("#picZoomOut").onclick = () => {
    const nw = img.naturalWidth || 800;
    if (fitMode) {
      zoom = Math.max(0.15, (img.clientWidth / nw) * 0.8);
    } else {
      zoom = Math.max(0.15, zoom * 0.8);
    }
    fitMode = false;
    updateTransform();
  };

  q("#picFit").onclick = () => {
    fitMode = true;
    zoom = 1.0;
    updateTransform();
  };

  q("#picActual").onclick = () => {
    fitMode = false;
    zoom = 1.0;
    updateTransform();
  };

  q("#picRotateCW").onclick = () => {
    rotation = (rotation + 90) % 360;
    updateTransform();
  };

  q("#picRotateCCW").onclick = () => {
    rotation = (rotation - 90 + 360) % 360;
    updateTransform();
  };

  q("#picEditPaint").onclick = () => {
    if (services.openPaint) {
      services.openPaint(entry);
    }
  };

  const picContextMenu = q("#picContextMenu");
  function hidePicContextMenu() {
    if (picContextMenu) {
      picContextMenu.hidden = true;
      picContextMenu.style.display = "none";
    }
  }

  async function copyViewerImage() {
    hidePicContextMenu();
    if (!img || !img.complete || !img.naturalWidth) {
      services.notify?.("Görsel henüz yüklenmedi.");
      return;
    }
    try {
      const nw = img.naturalWidth;
      const nh = img.naturalHeight;
      const isQuarter = rotation === 90 || rotation === 270;
      const cw = isQuarter ? nh : nw;
      const ch = isQuarter ? nw : nh;
      const c = document.createElement("canvas");
      c.width = cw;
      c.height = ch;
      const cctx = c.getContext("2d");
      if (rotation) {
        cctx.translate(cw / 2, ch / 2);
        cctx.rotate((rotation * Math.PI) / 180);
        cctx.drawImage(img, -nw / 2, -nh / 2);
      } else {
        cctx.drawImage(img, 0, 0);
      }
      const dataUrl = c.toDataURL("image/png");
      window.__cxpClipboard = {
        dataUrl,
        width: cw,
        height: ch,
        timestamp: Date.now(),
      };
      if (window.convertorDesktop?.writeClipboard) {
        await window.convertorDesktop.writeClipboard({
          type: "image",
          dataUrl,
          ext: "png",
        });
      } else if (navigator.clipboard && window.ClipboardItem) {
        const blob = await new Promise((res) => c.toBlob(res, "image/png"));
        if (blob) {
          await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
        }
      }
      services.notify?.(`✓ ${entry.name} panoya kopyalandı.`);
    } catch (err) {
      console.warn("Picture viewer copy error:", err);
      services.notify?.("Görsel kopyalanamadı.");
    }
  }

  q("#picCopy").onclick = copyViewerImage;

  viewport.addEventListener("contextmenu", (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    const viewerRect = host.getBoundingClientRect();
    const x = Math.max(4, Math.min(ev.clientX - viewerRect.left, viewerRect.width - 180));
    const y = Math.max(4, Math.min(ev.clientY - viewerRect.top, viewerRect.height - 130));
    picContextMenu.style.left = `${x}px`;
    picContextMenu.style.top = `${y}px`;
    picContextMenu.hidden = false;
    picContextMenu.style.display = "block";
  });

  picContextMenu.addEventListener("click", (ev) => {
    const btn = ev.target.closest("button");
    if (!btn) return;
    const act = btn.dataset.picAct;
    hidePicContextMenu();
    if (act === "copy") copyViewerImage();
    else if (act === "paint") services.openPaint?.(entry);
    else if (act === "rotate-cw") q("#picRotateCW").click();
    else if (act === "fit") {
      if (fitMode) q("#picActual").click();
      else q("#picFit").click();
    }
  });

  const onDocMouseDown = (ev) => {
    if (picContextMenu && !picContextMenu.hidden && !ev.target.closest("#picContextMenu")) {
      hidePicContextMenu();
    }
  };
  document.addEventListener("mousedown", onDocMouseDown);

  const onViewerKeyDown = (ev) => {
    if(!canHandleWorkspaceShortcut(host,ev))return;
    const win = host.closest(".xp-window");
    if (!win || win.hidden || !win.classList.contains("active")) return;
    if (ev.target.tagName === "INPUT" || ev.target.tagName === "TEXTAREA") return;
    if ((ev.ctrlKey || ev.metaKey) && (ev.key.toLowerCase() === "c" || ev.code === "KeyC")) {
      ev.preventDefault();
      copyViewerImage();
    }
  };
  window.addEventListener("keydown", onViewerKeyDown);

  // Ctrl + Mouse Wheel (or standard wheel when not fitting) to zoom focused at mouse position
  viewport.addEventListener(
    "wheel",
    (ev) => {
      ev.preventDefault();
      const rect = viewport.getBoundingClientRect();
      const mouseX = ev.clientX - rect.left;
      const mouseY = ev.clientY - rect.top;

      const nw = img.naturalWidth || 800;
      const currentVisualZoom = fitMode ? img.clientWidth / nw : zoom;
      const factor = ev.deltaY < 0 ? 1.2 : 0.833;
      const newZoom = Math.max(0.15, Math.min(10.0, currentVisualZoom * factor));

      const scrollOriginX = viewport.scrollLeft + mouseX;
      const scrollOriginY = viewport.scrollTop + mouseY;
      const ratio = newZoom / currentVisualZoom;

      fitMode = false;
      zoom = newZoom;
      updateTransform();

      viewport.scrollLeft = scrollOriginX * ratio - mouseX;
      viewport.scrollTop = scrollOriginY * ratio - mouseY;
    },
    { passive: false },
  );

  // Responsive toolbar: hide text when window/toolbar is narrow to prevent overflow collisions
  const toolbar = q(".pic-toolbar");
  const paintBtnText = q(".paint-btn-text");
  const picInfo = q("#picInfo");
  function applyToolbarResponsive() {
    if (!toolbar) return;
    const w = toolbar.clientWidth;
    if (paintBtnText) {
      paintBtnText.style.display = w < 420 ? "none" : "inline";
    }
    if (picInfo) {
      picInfo.style.display = w < 320 ? "none" : "inline-block";
    }
  }
  applyToolbarResponsive();
  const ro = new ResizeObserver(applyToolbarResponsive);
  if (toolbar) ro.observe(toolbar);

  const onEntryUpdated = (ev) => {
    const updated = ev.detail;
    if (
      updated &&
      (updated.id === entry.id || updated.nativeId === entry.nativeId)
    ) {
      const newUrl = updated.previewURL || updated.url;
      if (newUrl && img) {
        img.src = newUrl;
      }
    }
  };
  window.addEventListener("cxp:entry-updated", onEntryUpdated);

  return () => {
    ro.disconnect();
    document.removeEventListener("mousedown", onDocMouseDown);
    window.removeEventListener("keydown", onViewerKeyDown);
    window.removeEventListener("cxp:entry-updated", onEntryUpdated);
    if (ownedBlobUrl) URL.revokeObjectURL(ownedBlobUrl);
  };
}
