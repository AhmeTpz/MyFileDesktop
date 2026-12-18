import { fadeGain, activeSubtitle, wrapText } from "./shared/media-effects.js";
export function createQuickExtras({
  host,
  api,
  getState,
  field,
  el,
  button,
  changed,
  status,
  rerender,
}) {
  let syncAudio,
    logo,
    cues = [],
    assetKey = "",
    loading = 0,
    disposed = false;
  const q = (s) => host.querySelector(s),
    cache = new Map();
  async function loadAsset() {
    const { settings: o } = getState();
    if (!o?.assetId) {
      loading++;
      logo = null;
      cues = [];
      assetKey = "";
      return;
    }
    const key = [o.assetId, o.assetRevision, o.subtitleEncoding].join(":"),
      kind = o.action === "subtitle" ? "subtitle" : "logo";
    if (key === assetKey) return;
    const generation = ++loading;
    try {
      let item = cache.get(key);
      if (!item) {
        const data = await api.quickAssetInfo(
          o.assetId,
          o.assetRevision,
          kind,
          o.subtitleEncoding,
        );
        if (kind === "logo") {
          const img = new Image();
          img.src = `cxp://app/asset/${encodeURIComponent(o.assetId)}?v=${encodeURIComponent(o.assetRevision)}`;
          await img.decode();
          item = { logo: img };
        } else item = { cues: data.cues };
        cache.set(key, item);
        while (cache.size > 2) cache.delete(cache.keys().next().value);
      }
      if (disposed || generation !== loading) return;
      logo = item.logo || null;
      cues = item.cues || [];
      assetKey = key;
      changed();
    } catch (e) {
      if (!disposed && generation === loading) {
        logo = null;
        cues = [];
        status(e.message);
      }
    }
  }
  async function chooseAsset(kind) {
    const { settings: o, entry } = getState(),
      picked = await api.selectQuickAsset(kind, entry.parentId);
    if (!picked || disposed || getState().settings !== o) return;
    await api.quickAssetInfo(
      picked.id,
      picked.revision,
      kind,
      o.subtitleEncoding,
    );
    o.assetId = picked.id;
    o.assetRevision = picked.revision;
    await loadAsset();
    changed();
    rerender();
  }
  function render() {
    const { settings: o, info } = getState(),
      form = q(".qm-settings form");
    if (o.action === "speed") {
      field(
        "Oynatma hızı · ses tonu korunur",
        "speed",
        "number",
        [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 4].map((v) => [v, v + "×"]),
      );
      el("p", "Süre hızla birlikte değişir. Kaynak korunur.", form);
    }
    if (o.action === "fade") {
      if (info.hasVideo && info.hasAudio)
        field("Uygula", "fadeTarget", "text", [
          ["both", "Görüntü ve ses"],
          ["video", "Yalnız görüntü"],
          ["audio", "Yalnız ses"],
        ]);
      field("Açılış (sn · 0: kapalı)", "fadeIn", "number", null, {
        max: Math.min(60, info.duration),
        step: 0.1,
      });
      field("Kapanış (sn · 0: kapalı)", "fadeOut", "number", null, {
        max: Math.min(60, info.duration),
        step: 0.1,
      });
      el(
        "p",
        "Görüntü siyahtan, ses sessizlikten açılır; kapanışta azalır.",
        form,
      );
    }
    if (o.action === "sync") {
      field("← Sesi erkene al / geciktir →", "audioOffset", "range", null, {
        min: -5,
        max: 5,
        step: 0.01,
      });
      field("Ses kayması (sn)", "audioOffset", "number", null, {
        min: -5,
        max: 5,
        step: 0.01,
      });
      el(
        "p",
        "Eksi: ses erkene gelir. Artı: ses gecikir. Video süresi değişmez.",
        form,
      );
    }
    if (o.action === "channels") {
      const ch = info.audioChannels;
      el(
        "p",
        `Kaynak ses: ${ch === 1 ? "Mono (1 kanal)" : ch === 2 ? "Stereo (2 kanal)" : (ch || 0) + " kanal"}`,
        form,
      );
      field("Ses kanal modu", "channelMode", "text", [
        ["mono", "Mono yap (Stereo → Mono)"],
        ["stereo", "Stereo yap (Mono → Stereo)"],
        ["left", "Yalnız sol kanal → Mono"],
        ["right", "Yalnız sağ kanal → Mono"],
        ["left-stereo", "Yalnız sol kanal → Stereo (L+R)"],
        ["right-stereo", "Yalnız sağ kanal → Stereo (L+R)"],
      ]);
      el(
        "p",
        "Stereo sesi tek kanala (mono) birleştirebilir, mono sesi iki kanala çoğaltabilir veya tek taraflı kayıtta sol/sağ kanalı ortalayabilirsin.",
        form,
      );
    }
    if (o.action === "color")
      for (const [key, label] of [
        ["brightness", "Parlaklık"],
        ["contrast", "Kontrast"],
        ["saturation", "Doygunluk"],
      ])
        field(label, key, "range", null, { min: -100, max: 100, step: 1 });
    if (o.action === "overlay") {
      const kind = field("Eklenecek öğe", "overlayKind", "text", [
        ["text", "Yazı"],
        ["logo", "Logo"],
      ]);
      kind.addEventListener("change", rerender);
      if (o.overlayKind === "text") {
        const label = el("label", "Yazı", form),
          input = el("textarea", null, label);
        input.name = "text";
        input.rows = 3;
        input.maxLength = 2000;
        input.value = o.text;
        input.oninput = () => {
          o.text = input.value;
          changed();
        };
        field("Yazı boyutu", "fontSize", "number", [
          [0.03, "Küçük"],
          [0.045, "Orta"],
          [0.06, "Büyük"],
          [0.08, "Çok büyük"],
          [0.12, "Başlık"],
        ]);
        field("Yazı rengi", "color", "color");
      } else {
        button(
          o.assetId ? "Logoyu değiştir" : "Logo seç",
          () => chooseAsset("logo"),
          form,
        );
        field("Logo genişliği", "overlayWidth", "range", null, {
          min: 0.02,
          max: 1,
          step: 0.01,
        });
      }
      field("Saydamlık · 1: opak", "opacity", "range", null, {
        min: 0,
        max: 1,
        step: 0.01,
      });
      el("p", "Öğeyi önizlemede sürükle. Dosyanın tamamında görünür.", form);
    }
    if (o.action === "subtitle") {
      button(
        o.assetId ? "Altyazıyı değiştir" : "SRT / VTT seç",
        () => chooseAsset("subtitle"),
        form,
      );
      const encoding = field("Karakter kodlaması", "subtitleEncoding", "text", [
        ["utf8", "UTF-8"],
        ["windows1254", "Türkçe · Windows-1254"],
      ]);
      encoding.addEventListener("change", () => {
        assetKey = "";
        void loadAsset();
      });
      field("Zaman kayması (sn)", "subtitleOffset", "number", null, {
        min: -86400,
        max: 86400,
        step: 0.1,
      });
      field("Yazı boyutu", "subtitleSize", "number", [
        [0.03, "Küçük"],
        [0.045, "Normal"],
        [0.06, "Büyük"],
        [0.08, "Çok büyük"],
      ]);
      field("Yazı rengi", "color", "color");
      field("Konum", "subtitlePosition", "text", [
        ["bottom", "Alt"],
        ["top", "Üst"],
      ]);
      el(
        "p",
        "Altyazı görüntüye kalıcı işlenir. Satır düzenleme Stüdyo'nun sonraki paketidir.",
        form,
      );
    }
    if (o.action === "fit") {
      field("Çerçeve oranı", "fitRatio", "text", [
        ["9:16", "9:16 · dikey"],
        ["1:1", "1:1 · kare"],
        ["16:9", "16:9 · yatay"],
      ]);
      field("Boş alan", "fitBackground", "text", [
        ["blur", "Bulanık görüntü"],
        ["color", "Düz renk"],
      ]);
      field("Zemin rengi", "background", "color");
      el("p", "Kaynağın tamamı korunur; görüntü kırpılmaz.", form);
    }
    if (["overlay", "subtitle"].includes(o.action)) void loadAsset();
  }
  function drawFit(c, media, r) {
    const { settings: o, info } = getState(),
      sw = info.displayWidth,
      sh = info.displayHeight;
    c.save();
    c.beginPath();
    c.rect(r.x, r.y, r.w, r.h);
    c.clip();
    if (o.fitBackground === "color") {
      c.fillStyle = o.background;
      c.fillRect(r.x, r.y, r.w, r.h);
    } else {
      const scale = Math.max(r.w / sw, r.h / sh);
      c.filter = `blur(${Math.max(1, (12 * r.w) / getState().geometry.width)}px)`;
      c.drawImage(
        media,
        r.x + (r.w - sw * scale) / 2 - 2,
        r.y + (r.h - sh * scale) / 2 - 2,
        sw * scale + 4,
        sh * scale + 4,
      );
      c.filter = "none";
    }
    const s = Math.min(r.w / sw, r.h / sh);
    c.drawImage(
      media,
      r.x + (r.w - sw * s) / 2,
      r.y + (r.h - sh * s) / 2,
      sw * s,
      sh * s,
    );
    c.restore();
  }
  function paint(c, r, media) {
    const { settings: o, info, geometry: geo } = getState();
    c.save();
    c.beginPath();
    c.rect(r.x, r.y, r.w, r.h);
    c.clip();
    const scale = r.h / geo.height;
    if (o.action === "overlay") {
      const x = r.x + o.overlayX * r.w,
        y = r.y + o.overlayY * r.h;
      c.globalAlpha = o.opacity;
      if (o.overlayKind === "logo" && logo) {
        const w = Math.min(r.w - (x - r.x), r.w * o.overlayWidth),
          h = Math.min(r.h - (y - r.y), (w * logo.height) / logo.width),
          s = Math.min(w / logo.width, h / logo.height);
        c.drawImage(logo, x, y, logo.width * s, logo.height * s);
      }
      if (o.overlayKind === "text") {
        const size = Math.max(8, geo.height * o.fontSize) * scale;
        c.font = `${size}px "CXP Noto"`;
        c.fillStyle = o.color;
        c.textBaseline = "top";
        for (const [i, line] of wrapText(
          c,
          o.text,
          r.w - (x - r.x) - 8 * scale,
        ).entries())
          c.fillText(line, x, y + i * size * 1.25);
      }
    }
    if (o.action === "subtitle") {
      const text = activeSubtitle(cues, media.currentTime, o.subtitleOffset),
        size = Math.max(8, geo.height * o.subtitleSize) * scale;
      c.font = `${size}px "CXP Noto"`;
      c.textAlign = "center";
      c.textBaseline = "top";
      c.fillStyle = o.color;
      c.strokeStyle = "#000";
      c.lineWidth = Math.max(1, size * 0.12);
      c.lineJoin = "round";
      const lines = wrapText(c, text, r.w * 0.9),
        y =
          o.subtitlePosition === "top"
            ? r.y + r.h * 0.05
            : r.y + r.h * 0.95 - lines.length * size * 1.25;
      lines.forEach((line, i) => {
        c.strokeText(line, r.x + r.w / 2, y + i * size * 1.25);
        c.fillText(line, r.x + r.w / 2, y + i * size * 1.25);
      });
    }
    if (o.action === "fade" && o.fadeTarget !== "audio") {
      c.globalAlpha = 1 - fadeGain(media.currentTime, info.duration, o);
      c.fillStyle = "#000";
      c.fillRect(r.x, r.y, r.w, r.h);
    }
    c.restore();
  }
  function updatePlayback(media, compare) {
    const { settings: o, info } = getState();
    media.playbackRate = o.action === "speed" ? o.speed : 1;
    media.preservesPitch = true;
    if (o.action !== "sync" || compare) {
      syncAudio?.pause();
      return;
    }
    if (!syncAudio) {
      syncAudio = document.createElement("audio");
      syncAudio.preload = "auto";
    }
    if (syncAudio.src !== media.src) {
      syncAudio.src = media.src;
      syncAudio.load();
    }
    const target = media.currentTime - o.audioOffset;
    if (media.paused || target < 0 || target >= info.duration) {
      syncAudio.pause();
      if (
        target >= 0 &&
        target < info.duration &&
        Number.isFinite(syncAudio.duration)
      )
        syncAudio.currentTime = target;
    } else {
      if (Math.abs(syncAudio.currentTime - target) > 0.08)
        syncAudio.currentTime = target;
      if (syncAudio.paused) void syncAudio.play().catch(() => {});
    }
  }
  return {
    render,
    paint,
    drawFit,
    updatePlayback,
    pause() {
      syncAudio?.pause();
    },
    dispose() {
      disposed = true;
      loading++;
      syncAudio?.pause();
      syncAudio?.removeAttribute("src");
      syncAudio?.load();
      cache.clear();
      logo = null;
      cues = [];
    },
  };
}
