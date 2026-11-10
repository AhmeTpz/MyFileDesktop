import { formatBytes } from "./shared/media-profiles.js";
import { renderHistory, exportCanvas } from "./image-engine.js";
export async function mountEditor(host, entry, { save, notify }) {
  host.innerHTML = `<div class="editor"><div class="editor-toolbar"><button data-action="undo" disabled>↶ Geri al</button><button data-action="redo" disabled>↷ Yinele</button><button data-action="reset">Sıfırla</button><span class="toolbar-divider"></span><button data-action="fit">Sığdır</button><button data-action="actual">1:1</button><button data-action="minus" aria-label="Uzaklaştır">−</button><button data-action="plus" aria-label="Yakınlaştır">+</button><span class="zoom-readout"></span></div><div class="editor-tool-select"><label>Araç <select name="tool"><option value="view">Görüntüle</option><option value="crop">Kırp</option><option value="resize">Boyutlandır</option><option value="transform">Döndür / çevir</option><option value="color">Renk ayarları</option><option value="text">Yazı / filigran</option></select></label><span class="image-dimensions"></span><button data-action="export" class="save-copy" disabled>💾 Kopya olarak kaydet</button></div><div class="export-panel" hidden></div><div class="tool-options"></div><div class="image-viewport"><div class="image-stage"><canvas class="edit-canvas"></canvas><div class="crop-overlay" hidden></div><div class="text-overlay" hidden></div></div></div><div class="editor-status" role="status">Görsel yükleniyor…</div></div>`;
  const q = (s) => host.querySelector(s),
    options = q(".tool-options"),
    viewport = q(".image-viewport"),
    stage = q(".image-stage"),
    cropOverlay = q(".crop-overlay"),
    textOverlay = q(".text-overlay");
  let disposed = false,
    bitmap = null,
    current = null,
    history = structuredClone(entry.editHistory || []),
    future = [],
    zoom = "fit",
    scale = 1,
    crop = null,
    saving = false,
    textPosition = { x: 20, y: 20 };
  const status = (t) => (q(".editor-status").textContent = t);
  const value = (n) => options.querySelector(`[name="${n}"]`)?.value;
  const number = (n) => Number(value(n));
  const button = (action, fn) => (q(`[data-action="${action}"]`).onclick = fn);
  function showError(err) {
    status(err.message || "İşlem başarısız.");
    notify(err.message || "İşlem başarısız.");
  }
  function fit() {
    if (!current || disposed) return;
    scale =
      zoom === "fit"
        ? Math.max(
            0.01,
            Math.min(
              (viewport.clientWidth - 24) / current.width,
              (viewport.clientHeight - 24) / current.height,
              1,
            ),
          )
        : zoom;
    stage.style.width = current.width * scale + "px";
    stage.style.height = current.height * scale + "px";
    q(".edit-canvas").style.width = current.width * scale + "px";
    q(".edit-canvas").style.height = current.height * scale + "px";
    q(".zoom-readout").textContent = Math.round(scale * 100) + "%";
    updateCropOverlay();
    updateTextOverlay();
  }
  function updateCropOverlay() {
    if (!crop) return;
    Object.assign(cropOverlay.style, {
      left: crop.x * scale + "px",
      top: crop.y * scale + "px",
      width: crop.w * scale + "px",
      height: crop.h * scale + "px",
    });
  }
  function updateTextOverlay() {
    if (q('[name="tool"]').value !== "text") return;
    textOverlay.textContent = value("text") || "";
    Object.assign(textOverlay.style, {
      left: textPosition.x * scale + "px",
      top: textPosition.y * scale + "px",
      fontSize: number("fontSize") * scale + "px",
      color: value("textColor"),
      opacity: number("opacity") / 100,
    });
  }
  async function redraw() {
    if (!bitmap || disposed) return;
    const next = await renderHistory(bitmap, history);
    entry.editHistory = structuredClone(history);
    window.dispatchEvent(new Event("cxp-edit"));
    if (disposed) {
      next.width = next.height = 1;
      return;
    }
    current?.remove();
    if (current) current.width = current.height = 1;
    current = next;
    scheduleExportEstimate();
    current.className = "edit-canvas";
    stage.querySelector("canvas")?.remove();
    stage.prepend(current);
    q(".image-dimensions").textContent =
      `${current.width} × ${current.height} px`;
    q('[data-action="undo"]').disabled = !history.length;
    q('[data-action="redo"]').disabled = !future.length;
    fit();
    status(
      history.length
        ? `${history.length} düzenleme · Orijinal korunuyor`
        : "Orijinal görsel · Değişiklikler kopya olarak kaydedilir",
    );
  }
  async function commit(op) {
    if (!current || saving) return;
    history.push(op);
    try {
      await redraw();
      future = [];
      q('[data-action="redo"]').disabled = true;
      showTool();
    } catch (err) {
      history.pop();
      showError(err);
    }
  }
  function controls(html) {
    options.innerHTML = html;
  }
  function updateCropInputs() {
    for (const [name, key] of [
      ["cropX", "x"],
      ["cropY", "y"],
      ["cropW", "w"],
      ["cropH", "h"],
    ])
      options.querySelector(`[name="${name}"]`).value = crop[key];
    updateCropOverlay();
  }
  function showTool() {
    if (!current || disposed) return;
    const tool = q('[name="tool"]').value;
    cropOverlay.hidden = tool !== "crop";
    textOverlay.hidden = tool !== "text";
    stage.dataset.tool = tool;
    if (tool === "view") {
      controls(
        "<span>Yakınlaştırdıktan sonra görseli sürükleyerek gezinebilirsin.</span>",
      );
    }
    if (tool === "transform") {
      controls(
        '<button data-edit="left">↶ Sola döndür</button><button data-edit="right">↷ Sağa döndür</button><button data-edit="horizontal">↔ Yatay çevir</button><button data-edit="vertical">↕ Dikey çevir</button>',
      );
      for (const b of options.querySelectorAll("button"))
        b.onclick = () =>
          commit(
            ["left", "right"].includes(b.dataset.edit)
              ? { kind: "rotate", direction: b.dataset.edit }
              : { kind: "flip", axis: b.dataset.edit },
          );
    }
    if (tool === "resize") {
      controls(
        `<label>Genişlik <input name="width" type="number" min="1" max="16000" value="${current.width}"></label><label>Yükseklik <input name="height" type="number" min="1" max="16000" value="${current.height}"></label><label class="check-label"><input name="lock" type="checkbox" checked> Oranı koru</label><button data-apply>Uygula</button>`,
      );
      const ratio = current.width / current.height;
      options.querySelector('[name="width"]').oninput = () => {
        if (options.querySelector('[name="lock"]').checked)
          options.querySelector('[name="height"]').value = Math.max(
            1,
            Math.round(number("width") / ratio),
          );
      };
      options.querySelector('[name="height"]').oninput = () => {
        if (options.querySelector('[name="lock"]').checked)
          options.querySelector('[name="width"]').value = Math.max(
            1,
            Math.round(number("height") * ratio),
          );
      };
      options.querySelector("[data-apply]").onclick = () =>
        commit({ kind: "resize", w: number("width"), h: number("height") });
    }
    if (tool === "crop") {
      crop = { x: 0, y: 0, w: current.width, h: current.height };
      controls(
        `<label>Oran <select name="ratio"><option value="free">Serbest</option><option value="1">1:1</option><option value="1.3333333333333333">4:3</option><option value="1.7777777777777777">16:9</option></select></label><label>X <input name="cropX" type="number" min="0" value="0"></label><label>Y <input name="cropY" type="number" min="0" value="0"></label><label>Genişlik <input name="cropW" type="number" min="1" value="${crop.w}"></label><label>Yükseklik <input name="cropH" type="number" min="1" value="${crop.h}"></label><button data-apply>Kırpmayı uygula</button><small>Görsel üzerinde sürükleyerek alan seç.</small>`,
      );
      const read = () => {
        crop = {
          x: number("cropX"),
          y: number("cropY"),
          w: number("cropW"),
          h: number("cropH"),
        };
      };
      for (const input of options.querySelectorAll("input"))
        input.onchange = () => {
          read();
          const ratio = Number(value("ratio"));
          if (Number.isFinite(ratio)) {
            if (input.name === "cropH") crop.w = Math.round(crop.h * ratio);
            else crop.h = Math.round(crop.w / ratio);
          }
          updateCropInputs();
        };
      options.querySelector('[name="ratio"]').onchange = () => {
        const ratio = Number(value("ratio"));
        if (Number.isFinite(ratio)) {
          crop.w = Math.min(
            current.width - crop.x,
            Math.round((current.height - crop.y) * ratio),
          );
          crop.h = Math.round(crop.w / ratio);
          updateCropInputs();
        }
      };
      options.querySelector("[data-apply]").onclick = () => {
        read();
        commit({ kind: "crop", ...crop });
      };
      updateCropOverlay();
    }
    if (tool === "color") {
      controls(
        '<label>Parlaklık <input name="brightness" type="range" min="0" max="200" value="100"><output>100%</output></label><label>Kontrast <input name="contrast" type="range" min="0" max="200" value="100"><output>100%</output></label><label>Doygunluk <input name="saturation" type="range" min="0" max="200" value="100"><output>100%</output></label><label class="check-label"><input name="gray" type="checkbox"> Gri tonlama</label><button data-apply>Renkleri uygula</button>',
      );
      const preview = () => {
        for (const input of options.querySelectorAll('[type="range"]'))
          input.nextElementSibling.textContent = input.value + "%";
        current.style.filter = `brightness(${number("brightness")}%) contrast(${number("contrast")}%) saturate(${number("saturation")}%) grayscale(${options.querySelector('[name="gray"]').checked ? 100 : 0}%)`;
      };
      for (const input of options.querySelectorAll("input"))
        input.oninput = preview;
      options.querySelector("[data-apply]").onclick = () =>
        commit({
          kind: "color",
          brightness: number("brightness"),
          contrast: number("contrast"),
          saturation: number("saturation"),
          gray: options.querySelector('[name="gray"]').checked,
        });
    }
    if (tool === "text") {
      textPosition = {
        x: Math.min(20, current.width - 1),
        y: Math.min(20, current.height - 1),
      };
      controls(
        '<label>Metin <input name="text" type="text" maxlength="300" value="MyFileDesktop"></label><label>Boyut (px) <input name="fontSize" type="number" min="1" max="2000" value="48"></label><label>Renk <input name="textColor" type="color" value="#ffffff"></label><label>Saydamlık (%) <input name="opacity" type="range" min="0" max="100" value="100"></label><button data-apply>Yazıyı ekle</button><small>Yazıyı görselin üzerinde sürükle.</small>',
      );
      for (const input of options.querySelectorAll("input"))
        input.oninput = updateTextOverlay;
      options.querySelector("[data-apply]").onclick = () => {
        if (!value("text")?.trim())
          return showError(new Error("Bir metin yaz."));
        if (
          !Number.isFinite(number("fontSize")) ||
          number("fontSize") < 1 ||
          number("fontSize") > 2000
        )
          return showError(new Error("Yazı boyutu 1–2000 px arasında olmalı."));
        commit({
          kind: "text",
          text: value("text"),
          size: number("fontSize"),
          color: value("textColor"),
          opacity: number("opacity") / 100,
          ...textPosition,
        });
      };
      updateTextOverlay();
    }

    if (tool !== "color") current.style.filter = "";
    fit();
  }

  let exportEstimateGeneration=0,exportEstimateTimer,exportBlob=null;
  function scheduleExportEstimate(){
    const generation=++exportEstimateGeneration;exportBlob=null;clearTimeout(exportEstimateTimer);
    if(!current || q(".export-panel").hidden)return;
    exportEstimateTimer=setTimeout(async()=>{
      const c=current,format=exportValue("format"),quality=Number(exportValue("quality"))/100,bg=exportValue("background");
      try{
        const blob=await exportCanvas(c,format,quality,bg);
        if(disposed||generation!==exportEstimateGeneration||c!==current)return;
        exportBlob={blob,canvas:c,format,quality,bg};
        q(".export-size").textContent="Yaklaşık "+formatBytes(blob.size);
      }catch(e){if(!disposed&&generation===exportEstimateGeneration)q(".export-size").textContent="Boyut hesaplanamadı · "+e.message;}
    },500);
  }
  const exportPanel = q(".export-panel");
  exportPanel.innerHTML =
    '<div class="export-heading"><b>Kopya olarak kaydet</b><button data-close-export aria-label="Kaydetme ayarlarını kapat">×</button></div><div class="export-fields"><label>Format <select name="format"><option value="png">PNG</option><option value="jpg">JPG</option><option value="webp">WebP</option></select></label><label>Kalite (%) <input name="quality" type="number" min="10" max="100" value="92" disabled></label><label>JPG arka planı <input name="background" type="color" value="#ffffff"></label><button data-save>Masaüstüne kaydet</button></div><p class="export-note">PNG şeffaflığı korur. JPG şeffaf alanları seçilen renkle doldurur. JPG/WebP kayıplıdır. Metadata korunmaz; renk profili değişebilir. Yalnızca uyguladığın düzenlemeler kaydedilir.</p>';
  const exportSize=document.createElement("p");exportSize.className="export-size";exportPanel.append(exportSize);
  exportPanel.addEventListener("input",scheduleExportEstimate);
  const exportValue = (n) => exportPanel.querySelector(`[name="${n}"]`).value;
  exportPanel.querySelector('[name="format"]').onchange = () =>
    (exportPanel.querySelector('[name="quality"]').closest("label").hidden =
      exportValue("format") === "png");
  exportPanel.addEventListener("change",()=>{
    const quality=exportPanel.querySelector('[name="quality"]');
    quality.disabled=exportValue("format")==="png";
    quality.closest("label").hidden=quality.disabled;
    scheduleExportEstimate();
  });
  exportPanel.querySelector('[name="quality"]').closest("label").hidden=true;
  button("export", () => {
    exportPanel.hidden = !exportPanel.hidden;
    scheduleExportEstimate();
  });
  exportPanel.querySelector("[data-close-export]").onclick = () =>
    (exportPanel.hidden = true);
  exportPanel.querySelector("[data-save]").onclick = async () => {
    if (saving || !current) return;
    const quality = Number(exportValue("quality"));
    if (!Number.isFinite(quality) || quality < 10 || quality > 100)
      return showError(new Error("Kalite 10–100 arasında olmalı."));
    saving = true;
    const b = exportPanel.querySelector("[data-save]");
    b.disabled = true;
    status("Çıktı oluşturuluyor ve doğrulanıyor…");
    try {
      const format = exportValue("format"),
        blob = exportBlob?.canvas===current && exportBlob.format===format && exportBlob.quality===quality/100 && exportBlob.bg===exportValue("background") ? exportBlob.blob : await exportCanvas(
          current,
          format,
          quality / 100,
          exportValue("background"),
        );
      if (disposed) return;
      await save(
        blob,
        `${entry.name.replace(/\.[^.]+$/, "")}-duzenlendi.${format}`,
        current.width,
        current.height,
      );
      exportPanel.hidden = true;
      status(
        "Kopya masaüstüne eklendi. Yeniden açılabilirlik ve boyut doğrulandı.",
      );
    } catch (err) {
      showError(err);
    } finally {
      saving = false;
      if (!disposed) b.disabled = false;
    }
  };
  q('[name="tool"]').onchange = showTool;
  button("undo", async () => {
    if (saving || !history.length) return;
    future.push(history.pop());
    await redraw();
    showTool();
  });
  button("redo", async () => {
    if (saving || !future.length) return;
    history.push(future.pop());
    await redraw();
    showTool();
  });
  button("reset", () => {
    if (!saving && history.length) commit({ kind: "reset" });
  });
  button("fit", () => {
    zoom = "fit";
    fit();
  });
  button("actual", () => {
    zoom = 1;
    fit();
  });
  button("minus", () => {
    zoom = Math.max(0.05, scale / 1.25);
    fit();
  });
  button("plus", () => {
    zoom = Math.min(8, scale * 1.25);
    fit();
  });
  let pointer = null;
  const point = (ev) => {
    const r = stage.getBoundingClientRect();
    return {
      x: Math.max(
        0,
        Math.min(current.width, Math.round((ev.clientX - r.left) / scale)),
      ),
      y: Math.max(
        0,
        Math.min(current.height, Math.round((ev.clientY - r.top) / scale)),
      ),
    };
  };
  viewport.onpointerdown = (ev) => {
    if (ev.button !== 0 || !current) return;
    const tool = q('[name="tool"]').value;
    if (ev.target === textOverlay) {
      pointer = {
        kind: "text",
        x: ev.clientX,
        y: ev.clientY,
        old: { ...textPosition },
      };
    } else if (tool === "crop" && ev.target.closest(".image-stage")) {
      pointer = { kind: "crop", start: point(ev) };
    } else
      pointer = {
        kind: "pan",
        x: ev.clientX,
        y: ev.clientY,
        left: viewport.scrollLeft,
        top: viewport.scrollTop,
      };
    viewport.setPointerCapture(ev.pointerId);
    ev.preventDefault();
  };
  viewport.onpointermove = (ev) => {
    if (!pointer || !current) return;
    if (pointer.kind === "pan") {
      viewport.scrollLeft = pointer.left - ev.clientX + pointer.x;
      viewport.scrollTop = pointer.top - ev.clientY + pointer.y;
    } else if (pointer.kind === "text") {
      textPosition = {
        x: Math.max(
          0,
          Math.min(
            current.width - 1,
            Math.round(pointer.old.x + (ev.clientX - pointer.x) / scale),
          ),
        ),
        y: Math.max(
          0,
          Math.min(
            current.height - 1,
            Math.round(pointer.old.y + (ev.clientY - pointer.y) / scale),
          ),
        ),
      };
      updateTextOverlay();
    } else {
      const p = point(ev),
        s = pointer.start;
      let w = Math.abs(p.x - s.x),
        h = Math.abs(p.y - s.y);
      const ratio = Number(value("ratio"));
      if (Number.isFinite(ratio)) {
        w = Math.min(w, h * ratio);
        h = w / ratio;
      }
      crop = {
        x: Math.round(p.x < s.x ? s.x - w : s.x),
        y: Math.round(p.y < s.y ? s.y - h : s.y),
        w: Math.max(1, Math.floor(w)),
        h: Math.max(1, Math.floor(h)),
      };
      crop.x = Math.min(crop.x, current.width - crop.w);
      crop.y = Math.min(crop.y, current.height - crop.h);
      updateCropInputs();
    }
  };
  viewport.onpointerup = viewport.onpointercancel = () => (pointer = null);
  const observer = new ResizeObserver(fit);
  observer.observe(viewport);
  try {
    bitmap = await createImageBitmap(entry.file);
    if (disposed) {
      bitmap.close();
      return () => {};
    }
    await redraw();
    showTool();
    q('[data-action="export"]').disabled = false;
  } catch (err) {
    showError(err);
  }
  return () => {
    disposed = true;
    exportEstimateGeneration++;clearTimeout(exportEstimateTimer);exportBlob=null;
    observer.disconnect();
    bitmap?.close();
    if (current) current.width = current.height = 1;
    history = [];
    future = [];
  };
}
