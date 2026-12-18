import {
  availableQuickTools,
  quickDefaults,
  quickGeometry,
  quickDuration,
  videoFormats,
  audioFormats,
} from "./shared/media-quick.js";
import { canHandleWorkspaceShortcut } from "./shared/ui-input.js";
import { chooseDestination } from "./workspace-ui.js";
import { createQuickExtras } from "./quick-media-extras.js";
import {
  createSettingsHistory,
  fadeGain,
  createChannelRouter,
} from "./shared/media-effects.js";
import { mountOutputEstimate } from "./output-estimate-ui.js";
import { missingComponent, mountComponentGate } from "./component-ui.js";

const time = (value) => {
  const n = Math.max(0, Number(value) || 0);
  return `${String(Math.floor(n / 3600)).padStart(2, "0")}:${String(Math.floor(n / 60) % 60).padStart(2, "0")}:${(n % 60).toFixed(2).padStart(5, "0")}`;
};
export async function mountQuickMedia(host, initialEntry, services = {}) {
  const api = services.native || globalThis.convertorDesktop;
  let entry = initialEntry,
    info,
    settings,
    clean,
    disposed = false,
    pending = null,
    processing = false,
    resultId = null,
    media,
    context,
    gainNode,
    audioNode,
    channelRouter,
    frame,
    sampleUrl = null,
    checking = false;
  let cancelOnSubmit = false,
    compare = false,
    estimate,
    overlayDrag;
  const history = createSettingsHistory();
  let preferences = {};
  try {
    preferences = JSON.parse(
      window.localStorage.getItem("cxp-quick-output") || "{}",
    );
  } catch {}
  function defaults(action = "trim") {
    const value = quickDefaults(info, entry.ext, action);
    if (["small", "balanced", "high"].includes(preferences.quality))
      value.quality = preferences.quality;
    if (
      action === "convert" &&
      (info.hasVideo ? videoFormats : audioFormats).includes(preferences.format)
    )
      value.format = preferences.format;
    return value;
  }
  const previewJobs = new Set();
  host.classList.add("quick-media-host");
  host.innerHTML = `<section class="quick-media"><header class="qm-header"><div><strong>Hızlı Düzenle</strong><span class="qm-name"></span></div><span class="qm-meta"></span></header>
    <div class="qm-workspace"><nav class="qm-tools" aria-label="Medya işlemleri"></nav><main class="qm-main">
    <div class="qm-stage"><canvas aria-label="Medya önizlemesi"></canvas><div class="qm-empty">Dosya hazırlanıyor…</div><div class="qm-overlay-hit" hidden title="Öğeyi sürükle"></div><div class="qm-crop" hidden><i data-edge="move"></i><b data-edge="nw"></b><b data-edge="ne"></b><b data-edge="sw"></b><b data-edge="se"></b></div></div>
    <div class="qm-transport"><button type="button" data-do="play">▶ Oynat</button><button type="button" data-do="back" title="Bir kare geri">◀</button><button type="button" data-do="forward" title="Bir kare ileri">▶</button><span class="qm-time">00:00:00.00</span><span class="qm-duration"></span></div>
    <div class="qm-timeline"><input type="range" class="qm-seek" aria-label="Oynatma konumu" min="0" max="1" step="0.001" value="0"><div class="qm-selection"></div><div class="qm-handles"><input aria-label="Başlangıç tutamacı" data-mark="start" type="range" min="0" max="1" step="0.001" value="0"><input aria-label="Bitiş tutamacı" data-mark="end" type="range" min="0" max="1" step="0.001" value="1"></div></div>
    <div class="qm-range-buttons"><button type="button" data-do="in">I · Başlangıç yap</button><button type="button" data-do="out">O · Bitiş yap</button><button type="button" data-do="range">Seçimi önizle</button></div>
    <div class="qm-fallback" hidden><span>Bu kaynak doğrudan oynatılamıyor.</span><button type="button" data-do="proxy">Uyumlu önizleme hazırla</button></div>
    <section class="qm-sample" hidden><strong>İşlenmiş örnek · en fazla 10 saniye</strong><button type="button" data-do="close-sample">Kapat</button><video controls></video><img hidden alt="Kaydedilen çıktı"></section>
    </main><aside class="qm-settings"><h3></h3><form></form></aside></div>
    <div class="qm-size"><div class="qm-estimate"></div><button type="button" class="qm-measure" title="Ölçüm için çıktı geçici olarak kodlanır">Boyutu ölç</button></div><div class="qm-feedback" role="status" aria-live="polite">Dosya inceleniyor…</div><progress hidden max="100"></progress>
    <footer class="qm-footer"><div><button type="button" data-do="undo" title="Ctrl+Z">↶ Geri al</button><button type="button" data-do="redo" title="Ctrl+Y">↷ Yinele</button><button type="button" data-do="original">Orijinali göster</button><button type="button" data-do="reset">Sıfırla</button><button type="button" data-do="sample">İşlenmiş örnek</button><button type="button" data-do="cancel" hidden>İptal</button><button type="button" data-do="result" hidden>Sonucu aç</button><button type="button" data-do="export" hidden>Diske aktar</button></div><div><button type="button" data-do="save">Kaydet</button><button type="button" data-do="copy" class="primary">Farklı Kaydet</button></div></footer><div class="qm-dialog" hidden></div></section>`;
  const q = (selector) => host.querySelector(selector),
    all = (selector) => [...host.querySelectorAll(selector)];
  const status = (text) => {
    if (!disposed) q(".qm-feedback").textContent = text;
  };
  const el = (tag, text, parent) => {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    parent?.append(node);
    return node;
  };
  const button = (label, fn, parent) => {
    const node = el("button", label, parent);
    node.type = "button";
    node.onclick = () => Promise.resolve(fn()).catch((e) => status(e.message));
    return node;
  };
  const dialog = (message, choices) =>
    new Promise((resolve) => {
      const pane = q(".qm-dialog");
      pane.replaceChildren();
      pane.hidden = false;
      const box = el("div", null, pane);
      el("p", message, box);
      for (const [label, value] of choices)
        button(
          label,
          () => {
            pane.hidden = true;
            resolve(value);
          },
          box,
        );
    });
  const extras = createQuickExtras({
    host,
    api,
    getState: () => ({
      settings,
      info,
      entry,
      geometry: info && settings ? quickGeometry(info, settings) : {},
    }),
    field,
    el,
    button,
    changed,
    status,
    rerender: renderSettings,
  });
  estimate = mountOutputEstimate(
    q(".qm-estimate"),
    api,
    () => {
      if (!settings || !info || processing || pending) return null;
      return {
        operation: "media.quick",
        ids: [entry.id],
        options: {
          settings: { ...settings, target: "copy", revision: info.revision },
        },
      };
    },
    () => entry.size || entry.file?.size || 0,
    q(".qm-measure"),
  );
  const dirty = () => settings && JSON.stringify(settings) !== clean;
  const capture = () => {
    clean = JSON.stringify(settings);
  };
  const busy = () => processing || !!pending;
  function stateControls() {
    for (const b of all(
      ".qm-tools button,.qm-settings input,.qm-settings select,.qm-settings textarea,.qm-settings button",
    ))
      b.disabled = busy();
    q('[data-do="save"]').disabled =
      busy() ||
      !settings ||
      settings.format !== entry.ext ||
      ["audio", "gif", "frame"].includes(settings?.action);
    q('[data-do="copy"]').disabled = busy() || !settings;
    q(".qm-measure").disabled = busy() || !settings || !api?.estimateOutput;
    q('[data-do="sample"]').disabled =
      busy() || !settings || ["frame", "gif"].includes(settings?.action);
    q('[data-do="reset"]').disabled = busy() || !settings;
    q('[data-do="undo"]').disabled =
      busy() || !settings || (!history.canUndo && !dirty());
    q('[data-do="redo"]').disabled = busy() || !history.canRedo;
    q('[data-do="original"]').disabled =
      busy() ||
      !settings ||
      !info?.hasVideo ||
      ![
        "crop",
        "rotate",
        "color",
        "overlay",
        "subtitle",
        "fit",
        "fade",
      ].includes(settings.action);
    q('[data-do="cancel"]').hidden = !pending;
    q("progress").hidden = !pending;
    q('[data-do="export"]').hidden = !resultId;
    q('[data-do="result"]').hidden = !resultId;
    const changed = settings && settings.format !== entry.ext;
    q('[data-do="save"]').title = changed
      ? "Format değiştiği için Farklı Kaydet kullan."
      : "Uygulamadaki aynı dosyayı güncelle";
  }
  function changed() {
    if (settings.action === "gif")
      settings.end = Math.min(settings.end, settings.start + 60);
    stateControls();
    updateRange();
    draw();
    for (const node of all(".qm-settings [data-value]"))
      node.textContent = String(settings[node.dataset.value]);
    for (const node of all('.qm-settings [name="audioOffset"]'))
      if (node !== document.activeElement) node.value = settings.audioOffset;
    try {
      q(".qm-duration").textContent =
        "/ " +
        time(info.duration) +
        " · Çıktı " +
        time(quickDuration(info, settings));
    } catch {}
    estimate?.schedule();
    if (["format", "quality"].some((k) => settings[k] !== preferences[k])) {
      preferences.quality = settings.quality;
      if (settings.action === "convert") preferences.format = settings.format;
      try {
        window.localStorage.setItem(
          "cxp-quick-output",
          JSON.stringify(preferences),
        );
      } catch {}
    }
    if (settings.format !== entry.ext)
      status("Format değiştiği için Farklı Kaydet kullan.");
    else status("Önizlemede düzenle, ardından Kaydet veya Farklı Kaydet.");
  }
  function field(label, key, type = "number", values = null, extra = {}) {
    const wrap = el("label", label, q("form"));
    const node = el(values ? "select" : "input", null, wrap);
    node.name = key;
    if (values)
      for (const [value, text] of values.map((v) =>
        Array.isArray(v) ? v : [v, v],
      )) {
        const opt = el("option", text, node);
        opt.value = value;
      }
    else {
      node.type = type;
      if (type === "number") {
        node.step = "any";
        node.min = "0";
      }
    }
    Object.assign(node, extra);
    node.value = settings[key];
    if (type === "checkbox") node.checked = settings[key];
    node.oninput = () => {
      settings[key] =
        type === "checkbox"
          ? node.checked
          : type === "number" || type === "range"
            ? Number(node.value)
            : node.value;
      if (key === "format") {
        const quality = q('[name="quality"]');
        if (quality)
          quality.parentElement.hidden = ["wav", "flac"].includes(
            settings.format,
          );
      }
      changed();
      if (
        ["start", "end"].includes(key) &&
        ["trim", "gif", "frame"].includes(settings.action)
      )
        seek(settings[key]);
    };
    if (type === "range") {
      const out = el("output", String(settings[key]), wrap);
      out.dataset.value = key;
    }
    return node;
  }
  function renderSettings() {
    q("form").replaceChildren();
    q(".qm-settings h3").textContent =
      availableQuickTools(info).find((t) => t[0] === settings.action)?.[1] ||
      "İşlem";
    const action = settings.action;
    if (["trim", "gif"].includes(action)) {
      if (action === "trim")
        field("Seçili bölüm", "cutMode", "text", [
          ["keep", "Seçili bölümü tut"],
          ["remove", "Seçili bölümü çıkar"],
        ]);
      field("Başlangıç (saniye)", "start", "number", null, {
        max: info.duration,
      });
      field("Bitiş (saniye)", "end", "number", null, { max: info.duration });
    }
    if (action === "crop") {
      const wrap = el("label", "Kadraj oranı", q("form")),
        select = el("select", null, wrap);
      for (const [value, label] of [
        ["free", "Serbest"],
        ["source", "Kaynak oranı"],
        ["16/9", "16:9"],
        ["9/16", "9:16"],
        ["1/1", "1:1"],
      ]) {
        const option = el("option", label, select);
        option.value = value;
      }
      select.onchange = () => {
        cropRatio =
          select.value === "free"
            ? 0
            : select.value === "source"
              ? info.displayWidth / info.displayHeight
              : select.value.split("/").reduce((a, b) => a / Number(b));
        fitCrop(cropRatio);
        changed();
      };
      el("p", "Çerçeveyi taşı veya köşelerinden sürükle.", q("form"));
      el("strong", null, q("form")).className = "qm-crop-size";
      const precision = el("details", null, q("form"));
      el("summary", "Hassas ölçü", precision);
      for (const [key, label, dimension] of [
        ["x", "X", "displayWidth"],
        ["y", "Y", "displayHeight"],
        ["width", "Genişlik", "displayWidth"],
        ["height", "Yükseklik", "displayHeight"],
      ]) {
        const wrap = el("label", label + " (piksel)", precision),
          input = el("input", null, wrap);
        input.type = "number";
        input.name = key;
        input.min = key === "x" || key === "y" ? 0 : 2;
        input.max = info[dimension];
        input.step = 2;
        input.oninput = () => {
          settings[key] = Number(input.value) / info[dimension];
          changed();
        };
      }
      const preview = el("label", "Kırpılmış görünüm", q("form")),
        box = el("input", null, preview);
      box.type = "checkbox";
      box.onchange = () => {
        cropResult = box.checked;
        draw();
      };
    }
    if (action === "rotate") {
      const angle = field("Döndürme", "angle", "text", [
        [0, "Döndürme yok"],
        [90, "Sağa 90°"],
        [180, "180°"],
        [270, "Sola 90°"],
      ]);
      angle.oninput = () => {
        settings.angle = Number(angle.value);
        changed();
      };
      field("Çevirme", "flip", "text", [
        ["none", "Çevirme yok"],
        ["horizontal", "Yatay"],
        ["vertical", "Dikey"],
      ]);
    }
    if (action === "volume") {
      const select = el("select", null, el("label", "Yöntem", q("form")));
      for (const [value, text] of [
        ["manual", "Ses seviyesini değiştir"],
        ["auto", "Otomatik dengele"],
      ]) {
        const option = el("option", text, select);
        option.value = value;
      }
      select.onchange = () => {
        settings.normalize = select.value === "auto";
        gain.disabled = settings.normalize;
        changed();
      };
      const gain = field("Ses seviyesi (%)", "gain", "range", null, {
        min: 0,
        max: 200,
        step: 1,
      });
      el(
        "small",
        "Otomatik dengeleme kayıtta uygulanır. İşlenmiş örneği dinleyebilirsin.",
        q("form"),
      );
    }
    if (action === "frame")
      field("Kare zamanı (saniye)", "start", "number", null, {
        max: info.duration,
      });
    if (action === "gif") {
      field("Genişlik (piksel)", "outputWidth", "number", null, {
        min: 16,
        max: 1920,
        step: 2,
      });
      field("FPS", "fps", "number", null, { min: 1, max: 60, step: 1 });
      el("small", "En fazla 60 saniye. GIF ses içermez.", q("form"));
    }
    extras.render();
    if (!["gif", "frame"].includes(action)) {
      const formats =
        action === "audio"
          ? audioFormats
          : info.hasVideo
            ? videoFormats
            : audioFormats;
      field(
        "Çıktı biçimi",
        "format",
        "text",
        formats.map((f) => [
          f,
          f.toUpperCase() + (["wav", "flac"].includes(f) ? " · Kayıpsız" : ""),
        ]),
      );
      const quality = field("Kalite", "quality", "text", [
        ["small", "Küçük dosya"],
        ["balanced", "Dengeli"],
        ["high", "Yüksek kalite"],
      ]);
      quality.parentElement.hidden = ["wav", "flac"].includes(settings.format);
    }
    if (action === "compress" && info.hasVideo) {
      field("Genişlik (0: kaynak ölçüsü)", "outputWidth", "number", null, {
        min: 0,
        max: 7680,
        step: 2,
      });
      const details = el("details", null, q("form"));
      el("summary", "Gelişmiş", details);
      const fps = field("FPS (0: kaynağı koru)", "fps", "number", null, {
        max: 120,
      });
      details.append(fps.parentNode);
      const bitrate = field(
        "Video kbps (0: otomatik)",
        "bitrate",
        "number",
        null,
        { max: 100000 },
      );
      details.append(bitrate.parentNode);
      el(
        "small",
        "Oran korunur. Sıkıştırılmış boyut içeriğe bağlıdır; kesin boyut garantisi verilmez.",
        q("form"),
      );
    }
    field("Yeni kopya adı", "outputName", "text");
    q("form").onsubmit = (e) => e.preventDefault();
    q("form").onchange = () => {
      history.push(settings);
      stateControls();
    };
    q("form").onfocusout = () => {
      history.push(settings);
      stateControls();
    };
    el(
      "p",
      info.audioStreams > 1
        ? "Birden fazla ses akışı var; varsayılan ses akışı kullanılacak."
        : "Kaynak korunur. Kayıplı biçimlerde yeniden kodlama kaliteyi değiştirebilir.",
      q("form"),
    );
    if (info.subtitleStreams || info.hasCover)
      el(
        "p",
        "Hızlı Düzenle çıktısına gömülü altyazılar ve kapak görselleri taşınmaz. Kaynak dosya korunur.",
        q("form"),
      );
    el(
      "small",
      "Bu akış yalnız varsayılan video/ses akışını kaydeder; diğer metadata çıktıda temizlenir.",
      q("form"),
    );
    stateControls();
    updateRange();
    draw();
    estimate?.schedule();
  }
  function syncFields() {
    for (const key of ["start", "end", "x", "y", "width", "height"]) {
      const input = q(`[name="${key}"]`);
      if (input)
        input.value = ["x", "y", "width", "height"].includes(key)
          ? Math.round(
              settings[key] *
                info[
                  ["x", "width"].includes(key)
                    ? "displayWidth"
                    : "displayHeight"
                ],
            )
          : Number(settings[key].toFixed(4));
    }
    const size = q(".qm-crop-size");
    if (size) {
      const geo = quickGeometry(info, settings);
      size.textContent = `${geo.width} × ${geo.height} piksel`;
    }
  }
  function updateRange() {
    if (!info || !settings) return;
    const enabled = ["trim", "gif"].includes(settings.action);
    q(".qm-handles").hidden = !enabled;
    q(".qm-range-buttons").hidden = !enabled;
    q(".qm-selection").hidden = !enabled;
    for (const input of all("[data-mark]")) {
      input.max = info.duration;
      input.value = settings[input.dataset.mark];
      input.disabled = busy();
    }
    q(".qm-selection").style.left =
      `${(settings.start / info.duration) * 100}%`;
    q(".qm-selection").style.width =
      `${(Math.max(0, settings.end - settings.start) / info.duration) * 100}%`;
    q(".qm-selection").classList.toggle(
      "remove",
      settings.cutMode === "remove" && settings.action === "trim",
    );
    syncFields();
  }
  let cropRatio = 0,
    cropResult = false,
    videoRect = { x: 0, y: 0, w: 1, h: 1 },
    drag = null,
    rangePlaying = false;
  function fitCrop(ratio) {
    settings.x = settings.y = 0;
    settings.width = settings.height = 1;
    if (!ratio) return;
    const aspect = info.displayWidth / info.displayHeight;
    if (aspect > ratio) settings.width = ratio / aspect;
    else settings.height = aspect / ratio;
    settings.x = (1 - settings.width) / 2;
    settings.y = (1 - settings.height) / 2;
  }
  function draw() {
    if (!info || !media || disposed) return;
    const active = compare ? { ...settings, action: "original" } : settings;
    const canvas = q("canvas"),
      stage = q(".qm-stage"),
      c = canvas.getContext("2d");
    if (!c) return;
    const w = Math.max(1, stage.clientWidth),
      h = Math.max(1, stage.clientHeight);
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    c.fillStyle = "#182431";
    c.fillRect(0, 0, w, h);
    if (!info.hasVideo) {
      c.fillStyle = "#bad4e9";
      c.textAlign = "center";
      c.font = "48px Tahoma";
      c.fillText("♫", w / 2, h / 2 - 10);
      c.font = "13px Tahoma";
      c.fillText("Ses önizlemesi", w / 2, h / 2 + 25);
    } else if (media.readyState >= 2) {
      let dw = info.displayWidth,
        dh = info.displayHeight;
      const rotate = active.action === "rotate" ? active.angle : 0;
      if (rotate % 180) [dw, dh] = [dh, dw];
      const resultCrop = active.action === "crop" && cropResult;
      const geo = quickGeometry(info, active);
      if (active.action === "fit") {
        dw = geo.width;
        dh = geo.height;
      }
      if (resultCrop) {
        dw = geo.width;
        dh = geo.height;
      }
      const scale = Math.min(w / dw, h / dh),
        rw = dw * scale,
        rh = dh * scale;
      videoRect = { x: (w - rw) / 2, y: (h - rh) / 2, w: rw, h: rh };
      c.save();
      c.translate(w / 2, h / 2);
      if (active.action === "rotate") {
        if (active.flip === "horizontal") c.scale(-1, 1);
        if (active.flip === "vertical") c.scale(1, -1);
        c.rotate((rotate * Math.PI) / 180);
      }
      try {
        if (active.action === "color")
          c.filter =
            "brightness(" +
            (1 + active.brightness / 100) +
            ") contrast(" +
            (1 + active.contrast / 100) +
            ") saturate(" +
            (1 + active.saturation / 100) +
            ")";
        if (active.action === "fit")
          extras.drawFit(c, media, { x: -rw / 2, y: -rh / 2, w: rw, h: rh });
        else if (resultCrop)
          c.drawImage(
            media,
            (geo.x / info.displayWidth) * media.videoWidth,
            (geo.y / info.displayHeight) * media.videoHeight,
            (geo.width / info.displayWidth) * media.videoWidth,
            (geo.height / info.displayHeight) * media.videoHeight,
            -rw / 2,
            -rh / 2,
            rw,
            rh,
          );
        else {
          const vw = info.displayWidth * scale,
            vh = info.displayHeight * scale;
          c.drawImage(media, -vw / 2, -vh / 2, vw, vh);
        }
      } catch {}
      c.restore();
    }
    if (!compare && info.hasVideo && media.readyState >= 2)
      extras.paint(c, videoRect, media);
    const hit = q(".qm-overlay-hit");
    hit.hidden = compare || active.action !== "overlay" || !info.hasVideo;
    if (!hit.hidden)
      Object.assign(hit.style, {
        left: videoRect.x + active.overlayX * videoRect.w + "px",
        top: videoRect.y + active.overlayY * videoRect.h + "px",
        width:
          Math.min(
            videoRect.w *
              (active.overlayKind === "text" ? 0.5 : active.overlayWidth),
            videoRect.w * (1 - active.overlayX),
          ) + "px",
        height:
          Math.min(videoRect.h * 0.22, videoRect.h * (1 - active.overlayY)) +
          "px",
      });
    const crop = q(".qm-crop");
    crop.hidden = active.action !== "crop" || cropResult || !info.hasVideo;
    if (!crop.hidden)
      Object.assign(crop.style, {
        left: `${videoRect.x + active.x * videoRect.w}px`,
        top: `${videoRect.y + active.y * videoRect.h}px`,
        width: `${active.width * videoRect.w}px`,
        height: `${active.height * videoRect.h}px`,
      });
    if (media) {
      extras.updatePlayback(media, compare);
      media.muted = active.action === "mute" || active.action === "sync";
      const fade =
        active.action === "fade" && active.fadeTarget !== "video"
          ? fadeGain(media.currentTime, info.duration, active)
          : 1;
      if (gainNode)
        gainNode.gain.value =
          active.action === "volume" && !active.normalize
            ? (active.gain / 100) * fade
            : fade;
      else
        media.volume =
          active.action === "volume" && !active.normalize
            ? Math.min(1, (active.gain / 100) * fade)
            : fade;
      channelRouter?.setMode(
        active.action === "channels" ? active.channelMode : "original",
      );
    }
  }
  async function play() {
    if (!media) return;
    if (!media.paused) {
      media.pause();
      return;
    }
    if (api && !context && (window.AudioContext || window.webkitAudioContext)) {
      try {
        context = new (window.AudioContext || window.webkitAudioContext)();
        audioNode = context.createMediaElementSource(media);
        gainNode = context.createGain();
        channelRouter = createChannelRouter(context, gainNode);
        audioNode.connect(channelRouter.input);
        gainNode.connect(context.destination);
      } catch {}
    }
    if (context?.state === "suspended") await context.resume();
    draw();
    await media.play();
  }
  const seek = (value) => {
    if (media && info) {
      media.currentTime = Math.max(0, Math.min(info.duration - 0.001, value));
      draw();
    }
  };
  const tick = () => {
    if (disposed || media?.paused) return;
    draw();
    frame = requestAnimationFrame(tick);
  };
  function loadSource(url) {
    if (!media) {
      media = document.createElement(info.hasVideo ? "video" : "audio");
      media.className = "qm-source";
      media.preload = "auto";
      host.append(media);
      media.onloadeddata = () => {
        q(".qm-empty").hidden = true;
        q(".qm-fallback").hidden = true;
        q(".qm-time").textContent = time(media.currentTime);
        q(".qm-seek").value = media.currentTime;
        draw();
      };
      media.onerror = () => {
        q(".qm-empty").hidden = false;
        q(".qm-empty").textContent = "Kaynak doğrudan önizlenemiyor";
        q(".qm-fallback").hidden = false;
      };
      media.ontimeupdate = () => {
        if (rangePlaying) {
          if (settings.action === "trim" && settings.cutMode === "remove") {
            if (
              media.currentTime >= settings.start &&
              media.currentTime < settings.end
            )
              seek(settings.end);
          } else if (media.currentTime >= settings.end) {
            media.pause();
            rangePlaying = false;
          }
        }
        q(".qm-time").textContent = time(media.currentTime);
        q(".qm-seek").value = media.currentTime;
        draw();
      };
      media.onplay = () => {
        q('[data-do="play"]').textContent = "Ⅱ Duraklat";
        cancelAnimationFrame(frame);
        frame = requestAnimationFrame(tick);
      };
      media.onpause = () => {
        extras.pause();
        q('[data-do="play"]').textContent = "▶ Oynat";
        cancelAnimationFrame(frame);
        draw();
      };
      media.onseeked = draw;
    }
    media.pause();
    extras.pause();
    media.src = url;
    media.load();
    q(".qm-time").textContent = time(0);
    q(".qm-seek").value = 0;
  }
  async function loadEntry(next) {
    entry = next;
    info = await api.inspectMedia(entry.id);
    if (disposed) return;
    q(".quick-media").dataset.sourceId = entry.id;
    services.onEntry?.(entry);
    settings = defaults();
    settings.revision = info.revision;
    capture();
    history.reset(settings);
    q(".qm-name").textContent = entry.name;
    q(".qm-meta").textContent =
      `${time(info.duration)}${info.hasVideo ? ` · ${info.displayWidth} × ${info.displayHeight}` : ""}`;
    q(".qm-duration").textContent = "/ " + time(info.duration);
    q(".qm-seek").max = info.duration;
    const nav = q(".qm-tools");
    nav.replaceChildren();
    let group;
    for (const [action, label, category] of availableQuickTools(info)) {
      if (category !== group) {
        el("h4", category, nav);
        group = category;
      }
      const b = button(
        label,
        async () => {
          if (busy() || settings.action === action) return;
          if (
            dirty() &&
            !(await dialog(
              "Kaydedilmemiş ayarları bırakıp işlem değiştirilsin mi?",
              [
                ["Değişiklikleri bırak", true],
                ["Düzenlemeye dön", false],
              ],
            ))
          )
            return;
          media.pause();
          rangePlaying = false;
          cropResult = false;
          cropRatio = 0;
          settings = defaults(action);
          settings.revision = info.revision;
          capture();
          history.reset(settings);
          for (const node of nav.querySelectorAll("button"))
            node.classList.toggle("selected", node === b);
          renderSettings();
          changed();
        },
        nav,
      );
      b.dataset.action = action;
      b.classList.toggle("selected", action === settings.action);
    }
    loadSource(
      entry.url ||
        `cxp://app/asset/${entry.id}?v=${encodeURIComponent(info.revision)}`,
    );
    renderSettings();
    status("İşlem seç, önizlemede düzenle ve kaydet.");
  }
  async function start(kind) {
    if (busy() || !settings) return;
    if (kind === "replace" && q('[data-do="save"]').disabled) return;
    const opts = {
      ...settings,
      target: kind === "replace" ? "replace" : "copy",
      revision: info.revision,
    };
    const destination =
      kind === "copy"
        ? await chooseDestination(api, {
            name:
              (settings.outputName ||
                entry.name.replace(/\.[^.]+$/, "") + "-" + settings.action) +
              "." +
              settings.format,
            folderId: entry.parentId,
          })
        : null;
    if (kind === "copy" && !destination) return;
    if (destination) opts.outputName = destination.name;
    if (kind === "proxy") {
      opts.action = "proxy";
      opts.format = info.hasVideo ? "mp4" : "m4a";
    }
    media.pause();
    extras.pause();
    estimate.schedule();
    processing = true;
    stateControls();
    try {
      const ids =
        kind === "proxy" || kind === "sample"
          ? await api.prepareMediaPreview(entry.id, opts)
          : await api.submit({
              operation: "media.quick",
              ids: [entry.id],
              options: { settings: opts },
              destination,
            });
      if (disposed && ["proxy", "sample"].includes(kind)) {
        await api.releaseMediaPreview?.(ids[0]);
        return;
      }
      pending = { id: ids[0], kind };
      if (cancelOnSubmit) {
        await api.cancel(ids[0]);
        cancelOnSubmit = false;
      }
      q(".quick-media").dataset.jobs =
        (q(".quick-media").dataset.jobs || "") + "|" + ids[0] + "|";
      status("İşlem hazırlanıyor…");
    } finally {
      processing = false;
      stateControls();
    }
    await checkJob();
  }
  async function checkJob() {
    if (!pending || checking || disposed) return;
    checking = true;
    try {
      const state = await api.state();
      if (disposed || !pending) return;
      const job = state.jobs.find((j) => j.id === pending.id);
      if (!job) return;
      status(
        job.status === "queued"
          ? "Önceki işlem tamamlanınca başlayacak."
          : job.status === "running"
            ? "Medya işleniyor…"
            : job.status === "validating"
              ? "Çıktı doğrulanıyor…"
              : job.message || job.status,
      );
      if (job.progress > 0) q("progress").value = job.progress;
      else q("progress").removeAttribute("value");
      if (
        !["completed", "failed", "cancelled", "interrupted"].includes(
          job.status,
        )
      )
        return;
      const done = pending;
      pending = null;
      stateControls();
      if (job.status !== "completed") {
        status(
          job.message ||
            "İşlem tamamlanamadı. Ayarlarını koruduk; tekrar kaydedebilirsin.",
        );
        return;
      }
      if (["proxy", "sample"].includes(done.kind)) previewJobs.add(job.id);
      if (done.kind === "proxy") {
        loadSource(job.previewURL);
        status(
          "Uyumlu önizleme hazır; çıktı orijinal kaynaktan oluşturulacak.",
        );
      } else if (done.kind === "sample") {
        sampleUrl = job.previewURL;
        q(".qm-sample strong").textContent =
          "İşlenmiş örnek · en fazla 10 saniye";
        q(".qm-sample img").hidden = true;
        q(".qm-sample video").hidden = false;
        q(".qm-sample").hidden = false;
        q(".qm-sample video").src = sampleUrl;
        status("İşlenmiş kısa örnek hazır. Tam çıktı ayrıca kaydedilir.");
      } else {
        resultId = job.outputs[0];
        await services.refresh?.();
        const output = state.entries.find((e) => e.id === resultId);
        if (output) {
          window.dispatchEvent(
            new CustomEvent("cxp:entry-updated", { detail: output }),
          );
          if (["png", "gif"].includes(output.ext)) {
            showImage(output);
            status("Çıktı uygulama masaüstüne kaydedildi.");
          } else {
            await loadEntry(output);
            status(
              done.kind === "replace"
                ? "Kaydedildi. Aynı dosyada yeni işlem yapabilirsin."
                : "Yeni kopya oluşturuldu. Şimdi bu kopyayı düzenliyorsun.",
            );
          }
        }
        if (output) estimate.actual(output.size || output.file?.size || 0);
        capture();
        history.reset(settings);
        stateControls();
      }
    } catch (e) {
      status(e.message);
    } finally {
      checking = false;
    }
  }
  function showImage(output) {
    q(".qm-sample video").pause();
    q(".qm-sample video").hidden = true;
    q(".qm-sample strong").textContent = "Kaydedilen çıktı · " + output.name;
    q(".qm-sample img").src = output.url;
    q(".qm-sample img").hidden = false;
    q(".qm-sample").hidden = false;
  }
  function restore(value) {
    if (!value) return;
    settings = value;
    renderSettings();
    changed();
    stateControls();
  }
  const actions = {
    undo: () => {
      history.push(settings);
      restore(history.undo());
    },
    redo: () => restore(history.redo()),
    play,
    back: () => seek(media.currentTime - 1 / (info.fps || 30)),
    forward: () => seek(media.currentTime + 1 / (info.fps || 30)),
    in: () => {
      settings.start = Math.min(media.currentTime, settings.end - 0.01);
      changed();
    },
    out: () => {
      settings.end = Math.max(media.currentTime, settings.start + 0.01);
      changed();
    },
    range: async () => {
      rangePlaying = true;
      seek(
        settings.action === "trim" && settings.cutMode === "remove"
          ? 0
          : settings.start,
      );
      if (media.paused) await play();
    },
    save: () => start("replace"),
    copy: () => start("copy"),
    sample: () => start("sample"),
    proxy: () => start("proxy"),
    cancel: () => pending && api.cancel(pending.id),
    export: () => resultId && api.saveAs(resultId),
    result: async () => {
      const s = await api.state(),
        out = s.entries.find((e) => e.id === resultId);
      if (out) {
        if (["png", "gif"].includes(out.ext)) showImage(out);
        else await dispose.openEntry(out);
      }
    },
    reset: () => {
      const action = settings.action;
      history.push(settings);
      settings = defaults(action);
      settings.revision = info.revision;
      cropResult = false;
      cropRatio = 0;
      history.push(settings);
      renderSettings();
      changed();
      status("Ayarlar sıfırlandı.");
    },
    "close-sample": () => {
      q(".qm-sample video").pause();
      q(".qm-sample video").removeAttribute("src");
      q(".qm-sample").hidden = true;
    },
  };
  for (const node of all("[data-do]"))
    node.onclick = () =>
      Promise.resolve(actions[node.dataset.do]?.()).catch((e) =>
        status(e.message),
      );
  q(".qm-seek").oninput = (e) => {
    rangePlaying = false;
    seek(Number(e.target.value));
    if (settings.action === "frame" && !busy()) {
      settings.start = Number(e.target.value);
      changed();
    }
  };
  for (const node of all("[data-mark]"))
    node.oninput = () => {
      if (busy()) return;
      const key = node.dataset.mark,
        value = Number(node.value);
      settings[key] =
        key === "start"
          ? Math.min(value, settings.end - 0.01)
          : Math.max(value, settings.start + 0.01);
      changed();
      seek(settings[key]);
    };
  const crop = q(".qm-crop");
  crop.onpointerdown = (e) => {
    if (e.button !== 0 || busy()) return;
    drag = {
      ...settings,
      cx: e.clientX,
      cy: e.clientY,
      edge: e.target.dataset.edge || "move",
    };
    crop.setPointerCapture(e.pointerId);
    e.preventDefault();
  };
  crop.onpointermove = (e) => {
    if (!drag) return;
    const dx = (e.clientX - drag.cx) / videoRect.w,
      dy = (e.clientY - drag.cy) / videoRect.h;
    if (drag.edge === "move") {
      settings.x = Math.max(0, Math.min(1 - drag.width, drag.x + dx));
      settings.y = Math.max(0, Math.min(1 - drag.height, drag.y + dy));
    } else {
      let x = drag.x,
        y = drag.y,
        w = drag.width,
        h = drag.height;
      if (drag.edge.includes("w")) {
        x = Math.max(0, Math.min(drag.x + drag.width - 0.02, drag.x + dx));
        w = drag.width + drag.x - x;
      } else w = Math.max(0.02, Math.min(1 - x, drag.width + dx));
      if (drag.edge.includes("n")) {
        y = Math.max(0, Math.min(drag.y + drag.height - 0.02, drag.y + dy));
        h = drag.height + drag.y - y;
      } else h = Math.max(0.02, Math.min(1 - y, drag.height + dy));
      if (cropRatio) {
        h = (w * info.displayWidth) / (cropRatio * info.displayHeight);
        if (h > 1 - y) {
          h = 1 - y;
          w = (h * cropRatio * info.displayHeight) / info.displayWidth;
        }
      }
      Object.assign(settings, {
        x,
        y,
        width: Math.min(w, 1 - x),
        height: Math.min(h, 1 - y),
      });
    }
    changed();
  };
  crop.onpointerup = crop.onpointercancel = () => {
    drag = null;
    history.push(settings);
    stateControls();
  };
  const hit = q(".qm-overlay-hit");
  hit.onpointerdown = (e) => {
    if (e.button !== 0 || busy()) return;
    history.push(settings);
    overlayDrag = {
      cx: e.clientX,
      cy: e.clientY,
      x: settings.overlayX,
      y: settings.overlayY,
    };
    hit.setPointerCapture(e.pointerId);
    e.preventDefault();
  };
  hit.onpointermove = (e) => {
    if (!overlayDrag) return;
    settings.overlayX = Math.max(
      0,
      Math.min(
        0.95,
        overlayDrag.x + (e.clientX - overlayDrag.cx) / videoRect.w,
      ),
    );
    settings.overlayY = Math.max(
      0,
      Math.min(
        0.95,
        overlayDrag.y + (e.clientY - overlayDrag.cy) / videoRect.h,
      ),
    );
    changed();
  };
  hit.onpointerup = hit.onpointercancel = () => {
    overlayDrag = null;
    history.push(settings);
    stateControls();
  };
  const original = q('[data-do="original"]'),
    endCompare = () => {
      compare = false;
      original.setAttribute("aria-pressed", "false");
      draw();
    };
  original.onpointerdown = (e) => {
    if (original.disabled) return;
    compare = true;
    original.setPointerCapture(e.pointerId);
    original.setAttribute("aria-pressed", "true");
    draw();
  };
  original.onpointerup = original.onpointercancel = endCompare;
  original.onkeydown = (e) => {
    if (["Space", "Enter"].includes(e.code)) {
      e.preventDefault();
      compare = true;
      draw();
    }
  };
  original.onkeyup = endCompare;
  original.onblur = endCompare;
  const shortcut = (e) => {
    if (!canHandleWorkspaceShortcut(host, e) || !info || busy()) return;
    let action;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z")
      action = e.shiftKey ? actions.redo : actions.undo;
    else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y")
      action = actions.redo;
    else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s")
      action = e.shiftKey ? actions.copy : actions.save;
    else if (!e.ctrlKey && !e.altKey && !e.metaKey) {
      if (e.code === "Space") action = actions.play;
      else if (
        ["trim", "gif"].includes(settings.action) &&
        e.key.toLowerCase() === "i"
      )
        action = actions.in;
      else if (
        ["trim", "gif"].includes(settings.action) &&
        e.key.toLowerCase() === "o"
      )
        action = actions.out;
    }
    if (action) {
      e.preventDefault();
      e.stopPropagation();
      Promise.resolve(action()).catch((err) => status(err.message));
    }
  };
  window.addEventListener("keydown", shortcut, true);
  const resize =
    typeof ResizeObserver !== "undefined" ? new ResizeObserver(draw) : null;
  resize?.observe(q(".qm-stage"));
  const unsubscribe = api?.onChange?.(() => void checkJob());
  const interval = setInterval(() => void checkJob(), 750);
  const dispose = () => {
    disposed = true;
    extras.dispose();
    estimate.dispose();
    if (pending && ["proxy", "sample"].includes(pending.kind))
      void api?.releaseMediaPreview?.(pending.id).catch(() => {});
    clearInterval(interval);
    unsubscribe?.();
    resize?.disconnect();
    window.removeEventListener("keydown", shortcut, true);
    cancelAnimationFrame(frame);
    media?.pause();
    media?.removeAttribute("src");
    media?.load();
    q(".qm-sample video").pause();
    channelRouter?.dispose();
    context?.close().catch(() => {});
    for (const id of previewJobs)
      void api?.releaseMediaPreview?.(id).catch(() => {});
  };
  dispose.beforeClose = async () => {
    if (busy()) {
      const choice = await dialog("İşlem devam ediyor.", [
        ["Arka planda sürdür", "background"],
        ["İşlemi iptal et", "cancel"],
        ["Pencereye dön", "return"],
      ]);
      if (choice === "cancel") {
        if (pending) await api.cancel(pending.id);
        else cancelOnSubmit = true;
      }
      return choice !== "return";
    }
    return (
      !dirty() ||
      (await dialog("Kaydedilmemiş ayarlar var.", [
        ["Değişiklikleri bırak", true],
        ["Düzenlemeye dön", false],
      ]))
    );
  };
  dispose.openEntry = async (next) => {
    if (busy()) return;
    if (
      dirty() &&
      !(await dialog("Kaydedilmemiş ayarlar var.", [
        ["Değişiklikleri bırak", true],
        ["Düzenlemeye dön", false],
      ]))
    )
      return;
    await loadEntry(next);
  };
  if (!api) {
    status("Hızlı Düzenle ile kayıt Windows uygulamasında kullanılabilir.");
    stateControls();
    return dispose;
  }
  try {
    await document.fonts?.load('16px "CXP Noto"');
    await loadEntry(entry);
    frame = requestAnimationFrame(tick);
  } catch (error) {
    status(error.message);
    stateControls();
    const pack = await missingComponent(api, "media");
    if (pack && !disposed) {
      const fallback = q(".qm-fallback");
      fallback.hidden = false;
      const fallbackControls = fallback.querySelectorAll(":scope > span, [data-do=proxy]");
      fallbackControls.forEach((control) => (control.hidden = true));
      mountComponentGate(fallback, api, pack, async () => {
        await loadEntry(entry);
        fallbackControls.forEach((control) => (control.hidden = false));
        if (!disposed && !frame) frame = requestAnimationFrame(tick);
      });
    }
  }
  return dispose;
}
