import { chooseDestination } from "./workspace-ui.js";
import { componentDescription, missingComponent } from "./component-ui.js";
import { t } from "./i18n.js";
import { isOffice } from "./shared/pdf-layout.js";
import {
  movePdfPages,
  normalizePdfRotation,
  pdfDisplayViewport,
  pdfSelection,
} from "./shared/pdf-editor-model.js";

const dragType = "application/x-convertorxp-pdf-pages";
const a4 = [595.28, 841.89];
const fresh = () => crypto.randomUUID();
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const pdfEntries = (collection) =>
  collection instanceof Map ? [...collection] : Object.entries(collection || {});

function element(tag, parent, properties = {}) {
  const item = Object.assign(document.createElement(tag), properties);
  parent.append(item);
  return item;
}

function button(parent, text, action, fn, className = "xp-pdf-btn") {
  const item = element("button", parent, {
    textContent: text,
    type: "button",
    className,
  });
  if (action) item.dataset.act = action;
  item.onclick = fn;
  return item;
}

function selectionField(parent, label, values, initial) {
  const wrapper = element("label", parent, { textContent: label });
  const field = element("select", wrapper);
  for (const [value, textContent] of values)
    element("option", field, { value, textContent });
  if (initial != null) field.value = initial;
  return field;
}

function inputField(parent, label, options) {
  return element(
    "input",
    element("label", parent, { textContent: label }),
    options,
  );
}

function pdfSizeTarget(parent) {
  const fields = element("div", parent, { className: "pdf-dialog-fields" });
  const value = inputField(fields, "Hedef boyut (isteğe bağlı)", {
    type: "number", step: "any", min: 1, max: 2_000_000,
  });
  const unit = selectionField(fields, "Boyut birimi", [["1000", "KB"], ["1000000", "MB"]]);
  unit.onchange = () => {
    value.min = 1000 / Number(unit.value);
    value.max = 2_000_000_000 / Number(unit.value);
  };
  return {
    fields,
    read: () => Math.round(Number(value.value) * Number(unit.value)),
  };
}

export async function mountPdfWorkspace(host, entry, services) {
  const api = window.convertorDesktop;
  const submission = services.pdfCommand?.action === "startSubmission";
  const pdfjs = await import("./vendor/pdf.mjs");
  pdfjs.GlobalWorkerOptions.workerSrc = new URL(
    "./vendor/pdf.worker.mjs",
    import.meta.url,
  ).href;
  const lifetime = new AbortController();
  const sources = [];
  const past = [],
    future = [];
  const documents = new Map();
  const drawing = new Map();
  const pageSizes = new WeakMap();
  const sessionId = fresh();
  let pages = [],
    forms = {},
    activeId,
    anchor,
    selected = new Set();
  let editing,
    placement,
    draftRevision = entry.revision,
    savedVersion = 0,
    version = 0,
    serial = 0;
  let zoom = "page",
    zoomScale = 1,
    displayMode = "single",
    currentViewport,
    zoomAnchor;
  let busy = false,
    disposed = false,
    menuIndex = -1,
    jobs = [],
    cancelled = false;
  let observer,
    thumbObserver,
    pendingDialog,
    textLayers = new Map(),
    searchHits = [],
    searchIndex = -1;
  const signatureConsent = new Set();
  let redactionMarks = [];
  let activeDrop,
    renderToken = 0,
    scrollToken;
  let draftTimer,
    draftWrite = Promise.resolve();
  let baseToken,
    basePin,
    recoverAsCopy = false;
  const q = (selector) => host.querySelector(selector);
  const base = submission ? "Başvuru" : entry.name.replace(/\.pdf$/i, "");

  host.innerHTML = `
    <section class="xp-pdf-workspace pdf-pro" tabindex="-1" aria-label="PDF çalışma alanı">
      <div class="pdf-menubar" role="menubar" aria-label="PDF menüsü"></div>
      <div class="xp-pdf-toolbar" role="toolbar" aria-label="PDF hızlı işlemler">
        <button type="button" class="xp-pdf-btn" data-act="overwrite">💾 Kaydet</button>
        <button type="button" class="xp-pdf-btn" data-act="undo" title="Geri al (Ctrl+Z)">↶</button>
        <button type="button" class="xp-pdf-btn" data-act="redo" title="Yinele (Ctrl+Y)">↷</button>
        <span class="toolbar-sep"></span>
        <button type="button" class="xp-pdf-btn" data-act="insert">＋ Sayfa ekle</button>
        <button type="button" class="xp-pdf-btn" data-act="rotate" title="Seçili sayfaları döndür">↻</button>
        <button type="button" class="xp-pdf-btn" data-act="edit-item" hidden>Seçili öğeyi düzenle</button>
        <button type="button" class="xp-pdf-btn" data-act="finish-submission" hidden>Boyutu seç ve önizle</button>
        <button type="button" class="xp-pdf-btn" data-act="redaction-preview" hidden>Güvenli kopyayı önizle</button>
        <label class="pdf-page-jump">Sayfa <input type="number" id="pdfPageNumber" min="1" aria-label="Sayfaya git"></label>
        <div class="pdf-zoom-controls">
          <button type="button" class="xp-pdf-btn zoom-btn" data-act="zoom-out" title="Uzaklaştır">−</button>
          <button type="button" class="xp-pdf-btn zoom-btn" data-act="zoom-fit">Sığdır</button>
          <button type="button" class="xp-pdf-btn zoom-btn" data-act="zoom-in" title="Yakınlaştır">＋</button>
          <span class="zoom-level" id="pdfZoomLevel">100%</span>
        </div>
      </div>
      <div class="pdf-findbar" hidden>
        <label>Bul <input type="search" aria-label="Belgede bul"></label>
        <button type="button" class="xp-pdf-btn" data-act="find-prev" aria-label="Önceki eşleşme">‹</button>
        <button type="button" class="xp-pdf-btn" data-act="find-next" aria-label="Sonraki eşleşme">›</button>
        <span role="status"></span>
      </div>
      <div class="xp-pdf-body">
        <aside class="pdf-sidebar">
          <div class="pdf-sidebar-header"><span class="sidebar-title">Sayfalar</span><span class="page-count-badge" id="pdfPageBadge"></span></div>
          <div class="pdf-thumbnails" id="pdfThumbnails" role="listbox" tabindex="0" aria-label="Belge sayfaları" aria-multiselectable="true"></div>
        </aside>
        <main class="pdf-main-area"><div class="pdf-viewport" id="pdfViewport"></div></main>
      </div>
      <footer class="pdf-statusbar">
        <span class="status-sec" id="pdfStatusPage"></span><span class="status-sec" id="pdfStatusDim"></span>
        <span class="status-sec status-dirty" id="pdfStatusDirty">Açılıyor…</span>
        <button type="button" class="xp-pdf-btn" data-act="cancel-job" hidden>İptal</button>
      </footer>
      <div class="pdf-dialog-shade" hidden></div>
    </section>`;
  const root = q(".pdf-pro"),
    thumbs = q("#pdfThumbnails"),
    viewport = q("#pdfViewport");
  const shade = q(".pdf-dialog-shade"),
    menubar = q(".pdf-menubar"),
    status = q("#pdfStatusDirty");
  const findbar = q(".pdf-findbar"),
    find = findbar.querySelector("input");
  const pageNumber = q("#pdfPageNumber"),
    cancelButton = q("[data-act=cancel-job]");
  const on = (target, type, fn, options = {}) =>
    target.addEventListener(type, fn, {
      ...options,
      signal: options.signal || lifetime.signal,
    });
  const pageIndex = () =>
    Math.max(
      0,
      pages.findIndex((p) => p.id === activeId),
    );
  const active = () => pages[pageIndex()];
  const picked = () => pages.filter((p) => selected.has(p.id));
  const targets = () => (picked().length ? picked() : [active()]);
  const report = (error) => {
    if (!disposed)
      status.textContent = pdfError(error);
  };
  function pdfError(error) {
    const message = String(error?.message || error);
    return /ENOSPC|no space left on device/i.test(message)
      ? "Diskte yeterli boş alan yok. Yer açıp yeniden dene."
      : message.replace(
        /^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/,
        "",
      );
  }
  function writeDraft() {
    clearTimeout(draftTimer);
    draftTimer = null;
    const revision = draftRevision;
    const used = new Set([0]);
    for (const page of pages) {
      if (page.source !== null) used.add(page.source);
      for (const item of page.annotations)
        if (item.type === "image") used.add(item.source);
    }
    const indices = [...used];
    const redactions = activeRedactions();
    const dirty = version !== savedVersion || redactions.length > 0;
    const draft =
      !dirty && !baseToken
        ? null
        : {
            sources: indices.map((index) => {
              const { id, revision, previewId } = sources[index];
              return { id, revision, previewId };
            }),
            pages: pages.map((page) => ({
              ...page,
              source:
                page.source === null ? null : indices.indexOf(page.source),
              annotations: page.annotations.map((item) =>
                item.type === "image"
                  ? { ...item, source: indices.indexOf(item.source) }
                  : item,
              ),
            })),
            forms,
            redactions,
            dirty,
          };
    draftWrite = draftWrite
      .then(async () => {
        if (revision !== draftRevision) return;
        if (draft) draft.baseToken = await pinBase();
        await api.writePdfDraft(entry.id, revision, draft);
      })
      .catch((error) => {
        if (!disposed)
          services.notify?.("PDF taslağı kaydedilemedi. " + error.message);
      });
    return draftWrite;
  }
  function scheduleDraft() {
    if (submission) return;
    clearTimeout(draftTimer);
    draftTimer = setTimeout(writeDraft, 300);
  }
  async function pinBase() {
    if (baseToken || sources[0]?.protected) return baseToken;
    basePin ??= api
      .pinPdfBase(entry.id, draftRevision)
      .then((token) => {
        baseToken = token;
        return token;
      })
      .finally(() => {
        basePin = null;
      });
    return basePin;
  }

  function dialog(title, make, submitText = "Uygula") {
    pendingDialog?.(null);
    shade.hidden = false;
    shade.replaceChildren();
    const box = element("form", shade, {
      className: "pdf-dialog",
      tabIndex: -1,
    });
    box.setAttribute("role", "dialog");
    box.setAttribute("aria-modal", "true");
    box.setAttribute("aria-label", title);
    element("h3", box, { textContent: title });
    const content = element("div", box, { className: "pdf-dialog-content" });
    const read = make(content);
    const footer = element("div", box, { className: "pdf-dialog-buttons" });
    const apply = element("button", footer, {
      type: "submit",
      className: "xp-button primary",
      textContent: submitText,
    });
    const previous = document.activeElement;
    return new Promise((resolve) => {
      function finish(value) {
        pendingDialog = null;
        shade.hidden = true;
        shade.replaceChildren();
        if (root.contains(previous)) previous.focus();
        resolve(value);
      }
      pendingDialog = finish;
      button(footer, "İptal", "", () => finish(null), "xp-button");
      box.onsubmit = (event) => {
        event.preventDefault();
        try {
          finish(read());
        } catch (error) {
          report(error);
        }
      };
      box.onkeydown = (event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          finish(null);
        }
      };
      (content.querySelector("input,textarea,select") || apply).focus();
    });
  }

  async function work(task) {
    if (busy || disposed) return;
    busy = true;
    cancelled = false;
    root.setAttribute("aria-busy", "true");
    cancelButton.hidden = false;
    try {
      await task();
    } catch (error) {
      report(error);
    } finally {
      busy = false;
      jobs = [];
      root.removeAttribute("aria-busy");
      cancelButton.hidden = true;
    }
  }
  cancelButton.onclick = () => {
    cancelled = true;
    pendingDialog?.(null);
    void Promise.allSettled(jobs.map((id) => api.cancel(id)));
  };

  async function waitJobs(ids, label) {
    jobs = ids;
    if (cancelled || disposed)
      void Promise.allSettled(ids.map((id) => api.cancel(id)));
    const deadline = Date.now() + 16 * 60 * 1000;
    while (!disposed && Date.now() < deadline) {
      const state = await api.state();
      const matching = ids.map((id) => state.jobs.find((job) => job.id === id));
      const failed = matching.find((job) =>
        ["failed", "cancelled", "interrupted"].includes(job?.status),
      );
      if (failed) {
        const count = failed.outputs?.length || 0;
        const message = failed.message || "PDF işlemi tamamlanamadı.";
        const error = Error(count ? `${message} ${count} çıktı kaydedildi. Kalan sayfaları seçip yeniden çalıştır.` : message);
        error.partialOutput = count > 0;
        throw error;
      }
      if (matching.every((job) => job?.status === "completed")) {
        jobs = [];
        return matching;
      }
      const progress =
        matching.reduce((n, job) => n + (job?.progress || 0), 0) / ids.length;
      status.textContent = label + " · %" + Math.round(progress);
      await delay(160);
    }
    await Promise.allSettled(ids.map((id) => api.cancel(id)));
    throw Error("PDF işlemi durduruldu.");
  }

  async function requirePackage(id) {
    const pack = await missingComponent(api, id);
    if (!pack) return;
    const yes = await dialog(
      "Yerel bileşen gerekli",
      (body) => {
        element("p", body, {
          textContent: componentDescription(pack),
        });
        return () => true;
      },
      t("component_continue"),
    );
    if (!yes) throw Error("Bileşen kurulumu iptal edildi.");
    status.textContent = t("component_downloading");
    await api.installPackage(id);
  }

  async function openSource(file, unlock = false, scan) {
    let source = {
      id: file.id,
      revision: file.revision,
      url: file.url,
      name: file.name,
    };
    if (file.ext !== "pdf" || unlock) {
      let password;
      if (unlock) {
        await requirePackage("qpdf");
        password = await dialog(
          "Belge parolası",
          (body) => {
            const input = inputField(body, "Parola", {
              type: "password",
              required: true,
            });
            return () => input.value;
          },
          "Aç",
        );
        if (password === null) throw Error("Parolalı belge açılmadı.");
      } else await requirePackage(isOffice(file) ? "office" : "image");
      const [job] = await waitJobs(
        await api.preparePdfSource(file.id, password, scan),
        "Belge hazırlanıyor",
      );
      source = {
        ...source,
        previewId: job.id,
        url: job.previewURL,
        protected: unlock,
      };
    }
    const existing = sources.findIndex(
      (s) =>
        s.id === source.id &&
        s.revision === source.revision &&
        s.url === source.url,
    );
    if (existing >= 0 && documents.has(existing)) return existing;
    const task = pdfjs.getDocument({
      url: source.url,
      isEvalSupported: false,
      useSystemFonts: true,
      enableXfa: false,
    });
    try {
      const doc = await task.promise;
      if (disposed) {
        await task.destroy();
        throw Error("PDF penceresi kapatıldı.");
      }
      const index = sources.push(source) - 1;
      documents.set(index, { doc, task });
      return index;
    } catch (error) {
      await task.destroy().catch(() => {});
      if (!unlock && file.ext === "pdf" && error.name === "PasswordException")
        return openSource(file, true);
      throw error;
    }
  }

  function newPage(source, index) {
    return { id: fresh(), source, index, rotation: 0, annotations: [] };
  }
  const copyState = () => ({
    pages,
    forms,
    redactionMarks,
    activeId,
    selected: [...selected],
    anchor,
    version,
  });
  function applyState(state) {
    ({ pages, forms, redactionMarks, activeId, anchor, version } = state);
    selected = new Set(state.selected);
    editing = placement = null;
    refresh();
    scheduleDraft();
  }
  function changeRedactions(next) {
    past.push(copyState());
    if (past.length > 80) past.shift();
    future.length = 0;
    redactionMarks = next;
    renderView();
    updateStatus();
    scheduleDraft();
  }
  function change(
    next,
    focus = activeId,
    nextSelected = selected,
    nextForms = forms,
  ) {
    if (!next.length) throw Error("Belgede en az bir sayfa kalmalı.");
    if (next.length > 4000) throw Error("En çok 4.000 sayfa düzenlenebilir.");
    past.push(copyState());
    if (past.length > 80) past.shift();
    future.length = 0;
    const valid = new Set(next.map((p) => p.id));
    activeId = valid.has(focus)
      ? focus
      : next[Math.min(pageIndex(), next.length - 1)].id;
    selected = new Set([...nextSelected].filter((id) => valid.has(id)));
    if (!valid.has(anchor)) anchor = activeId;
    pages = next;
    forms = nextForms;
    version = ++serial;
    searchHits = [];
    refresh();
    scheduleDraft();
  }
  function undo() {
    if (!past.length || busy) return;
    future.push(copyState());
    applyState(past.pop());
  }
  function redo() {
    if (!future.length || busy) return;
    past.push(copyState());
    applyState(future.pop());
  }
  function changePages(transform, list = targets()) {
    const ids = new Set(list.map((p) => p.id));
    change(pages.map((p) => (ids.has(p.id) ? transform(p) : p)));
  }
  function updateStatus() {
    const count = activeRedactions().length;
    const redact = q(".xp-pdf-toolbar [data-act=redaction-preview]");
    redact.hidden = count === 0;
    redact.textContent = `Güvenli kopyayı kaydet (${count})`;
    const edit = q(".xp-pdf-toolbar [data-act=edit-item]");
    edit.hidden = !editing || !["text", "note", "image"].includes(editing.type);
    pageNumber.value = pageIndex() + 1;
    pageNumber.max = pages.length;
    q("#pdfPageBadge").textContent = pages.length;
    q("#pdfStatusPage").textContent =
      `Sayfa ${pageIndex() + 1} / ${pages.length}` +
      (selected.size ? ` · ${selected.size} seçili` : "");
    if (!busy)
      status.textContent =
        version === savedVersion ? "Kaydedildi" : "Kaydedilmemiş değişiklikler";
    status.classList.toggle("dirty", version !== savedVersion);
    q("[data-act=undo]").disabled = !past.length;
    q("[data-act=redo]").disabled = !future.length;
  }
  function syncCards() {
    for (const card of thumbs.children) {
      card.classList.toggle("active", card.dataset.pageId === activeId);
      card.classList.toggle("selected", selected.has(card.dataset.pageId));
      card.setAttribute(
        "aria-selected",
        String(selected.has(card.dataset.pageId)),
      );
    }
    updateStatus();
  }
  function activate(id, { toggle = false, range = false, scroll = true } = {}) {
    if (!pages.some((p) => p.id === id)) return;
    activeId = id;
    menuTextBox = null;
    selected = pdfSelection(
      pages,
      id,
      selected,
      anchor,
      range ? "range" : toggle ? "toggle" : "one",
    );
    if (!range) anchor = id;
    placement = editing = null;
    syncCards();
    if (displayMode === "single") renderView();
    else {
      const sheet = viewport.querySelector(`[data-page-id="${id}"]`);
      syncActiveSheet(sheet);
      if (scroll) sheet?.scrollIntoView({ block: "center", inline: "nearest" });
    }
    if (scroll)
      thumbs
        .querySelector(`[data-page-id="${id}"]`)
        ?.scrollIntoView({ block: "nearest" });
  }

  async function pageInfo(model, scale = 1) {
    if (model.source === null) {
      const swapped = model.rotation % 180 !== 0;
      const width = swapped ? model.height : model.width;
      const height = swapped ? model.width : model.height;
      const point = (x, y) => {
        if (model.rotation === 90) return [y * scale, x * scale];
        if (model.rotation === 180)
          return [(model.width - x) * scale, y * scale];
        if (model.rotation === 270)
          return [(model.height - y) * scale, (model.width - x) * scale];
        return [x * scale, (model.height - y) * scale];
      };
      const inverse = (x, y) => {
        x /= scale;
        y /= scale;
        if (model.rotation === 90) return [y, x];
        if (model.rotation === 180) return [model.width - x, y];
        if (model.rotation === 270) return [model.width - y, model.height - x];
        return [x, model.height - y];
      };
      const vp = {
        width: width * scale,
        height: height * scale,
        scale,
        rotation: model.rotation,
        convertToViewportPoint: point,
        convertToPdfPoint: inverse,
      };
      if (model.crop) {
        const a = point(...model.crop.slice(0, 2)),
          b = point(...model.crop.slice(2));
        const x = Math.min(a[0], b[0]),
          y = Math.min(a[1], b[1]);
        vp.width = Math.abs(a[0] - b[0]);
        vp.height = Math.abs(a[1] - b[1]);
        vp.convertToViewportPoint = (...coords) => {
          const [px, py] = point(...coords);
          return [px - x, py - y];
        };
        vp.convertToPdfPoint = (px, py) => inverse(px + x, py + y);
      }
      return { page: null, vp };
    }
    const page = await documents.get(model.source).doc.getPage(model.index + 1);
    const vp = pdfDisplayViewport(
      page.getViewport({
        scale,
        rotation: normalizePdfRotation(page.rotate + model.rotation),
      }),
      model.crop,
    );
    return { page, vp };
  }

  function renderAnnotations(layer, model, vp) {
    layer.replaceChildren();
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", `0 0 ${vp.width} ${vp.height}`);
    svg.classList.add("pdf-vector-overlay");
    layer.append(svg);
    for (const mark of redactionMarks.filter((item) => item.pageId === model.id)) {
      const a = vp.convertToViewportPoint(...mark.box.slice(0, 2));
      const b = vp.convertToViewportPoint(...mark.box.slice(2));
      const box = element("div", layer, { className: "pdf-redaction-mark" });
      Object.assign(box.style, {
        left: Math.min(a[0], b[0]) + "px", top: Math.min(a[1], b[1]) + "px",
        width: Math.abs(a[0] - b[0]) + "px", height: Math.abs(a[1] - b[1]) + "px",
      });
    }
    for (const item of model.annotations) {
      if (item.type === "ink" || item.type === "highlight") {
        const shape = document.createElementNS(
          svg.namespaceURI,
          item.type === "ink" ? "polyline" : "rect",
        );
        if (item.type === "ink") {
          shape.setAttribute(
            "points",
            item.points
              .map((p) => vp.convertToViewportPoint(...p).join(","))
              .join(" "),
          );
          shape.setAttribute("fill", "none");
          shape.setAttribute("stroke", item.color);
          shape.setAttribute("stroke-width", 2 * vp.scale);
        } else {
          const a = vp.convertToViewportPoint(...item.box.slice(0, 2));
          const b = vp.convertToViewportPoint(...item.box.slice(2));
          shape.setAttribute("x", Math.min(a[0], b[0]));
          shape.setAttribute("y", Math.min(a[1], b[1]));
          shape.setAttribute("width", Math.abs(a[0] - b[0]));
          shape.setAttribute("height", Math.abs(a[1] - b[1]));
          shape.setAttribute("fill", item.color);
          shape.setAttribute("fill-opacity", "0.28");
        }
        shape.classList.add("pdf-drawn-item");
        shape.dataset.annotation = item.id;
        svg.append(shape);
        continue;
      }
      const [x, y] = vp.convertToViewportPoint(item.x, item.y);
      const image = item.type === "image";
      const el = image
        ? element("img", layer, {
            src: sources[item.source].url,
            alt: "PDF görseli",
            draggable: false,
          })
        : element("span", layer, { textContent: item.text });
      el.className = "pdf-added-item";
      el.dataset.annotation = item.id;
      el.classList.toggle("editing", editing?.id === item.id);
      const align =
        item.align === "right" ? 100 : item.align === "center" ? 50 : 0;
      const rotation = vp.rotation - item.angle;
      Object.assign(el.style, {
        left: x + "px",
        top: y + "px",
        color: item.color,
        transform: `rotate(${rotation}deg) translate(${-align}%, ${image ? "-100%" : "-" + item.size * vp.scale + "px"})`,
        ...(image
          ? {
              width: item.width * vp.scale + "px",
              height: item.height * vp.scale + "px",
            }
          : { fontSize: item.size * vp.scale + "px", textAlign: item.align }),
      });
    }
  }

  async function drawFormFields(surface, page, model, vp, current) {
    if (model.source !== 0) return;
    const widgets = await page.getAnnotations({ intent: "display" });
    if (!current()) return;
    for (const field of widgets) {
      if (
        field.subtype !== "Widget" ||
        field.readOnly ||
        field.hidden ||
        field.password ||
        field.multiSelect ||
        !field.fieldName ||
        !(
          field.fieldType === "Tx" ||
          field.fieldType === "Ch" ||
          field.checkBox
        )
      )
        continue;
      const a = vp.convertToViewportPoint(field.rect[0], field.rect[1]);
      const b = vp.convertToViewportPoint(field.rect[2], field.rect[3]);
      const value = Object.hasOwn(forms, field.fieldName) ? forms[field.fieldName] : field.fieldValue;
      let control;
      if (field.checkBox) {
        control = element("input", surface, {
          type: "checkbox",
          checked: !!value && value !== "Off",
        });
      } else if (field.fieldType === "Ch" && field.options?.length) {
        control = element("select", surface);
        for (const option of field.options)
          element("option", control, {
            value: option.exportValue,
            textContent: option.displayValue,
          });
        control.value = Array.isArray(value) ? value[0] : value || "";
      } else {
        control = element(field.multiLine ? "textarea" : "input", surface, {
          value: value || "",
        });
        if (field.maxLen > 0) control.maxLength = field.maxLen;
      }
      control.className = "pdf-inline-field";
      control.setAttribute("aria-label", field.fieldName);
      Object.assign(control.style, {
        left: Math.min(a[0], b[0]) + "px",
        top: Math.min(a[1], b[1]) + "px",
        width: Math.abs(a[0] - b[0]) + "px",
        height: Math.abs(a[1] - b[1]) + "px",
      });
      control.onchange = () => {
        if (busy) return;
        const changed =
          control.type === "checkbox" ? control.checked : control.value;
        change(pages, activeId, selected, {
          ...forms,
          [field.fieldName]: changed,
        });
      };
    }
  }

  function stopRendering() {
    observer?.disconnect();
    for (const task of drawing.values()) task.cancel();
    drawing.clear();
    for (const layer of textLayers.values()) layer.cancel();
    textLayers.clear();
    for (const sheet of viewport.querySelectorAll(".pdf-stage"))
      discardSheet(sheet);
  }

  function sizeSheet(sheet, { width, height }) {
    const fitWidth = Math.max(100, viewport.clientWidth - 52) / width;
    const fitHeight = Math.max(100, viewport.clientHeight - 52) / height;
    const scale =
      typeof zoom === "number"
        ? zoom
        : Math.min(4, fitWidth, zoom === "page" ? fitHeight : 4);
    sheet.style.width = width * scale + "px";
    sheet.style.height = height * scale + "px";
    sheet.pdfSize = { width, height, scale };
    return scale;
  }

  function syncActiveSheet(sheet) {
    viewport.querySelector("#pdfMainCanvas")?.removeAttribute("id");
    if (!sheet) return;
    sheet.querySelector("canvas").id = "pdfMainCanvas";
    currentViewport = sheet.pdfViewport || null;
    const { width, height, scale } = sheet.pdfSize;
    zoomScale = scale;
    q("#pdfZoomLevel").textContent = Math.round(scale * 100) + "%";
    q("#pdfStatusDim").textContent =
      `${Math.round(width)} × ${Math.round(height)} pt`;
  }

  async function drawSheet(sheet, model, token) {
    if (sheet.pdfDrawing) return;
    const drawingId = Symbol();
    sheet.pdfDrawing = drawingId;
    const current = () =>
      token === renderToken &&
      sheet.isConnected &&
      sheet.pdfDrawing === drawingId;
    let page;
    try {
      const info = await pageInfo(model);
      if (!current()) return;
      page = info.page;
      const unscaled = info.vp;
      const paperScale = model.paper
        ? Math.min(model.width / unscaled.width, model.height / unscaled.height)
        : 1;
      const naturalWidth = model.paper ? model.width : unscaled.width;
      const naturalHeight = model.paper ? model.height : unscaled.height;
      const size = { width: naturalWidth, height: naturalHeight };
      pageSizes.set(model, size);
      const scale = sizeSheet(sheet, size);
      const { vp } = await pageInfo(model, scale * paperScale);
      if (!current()) return;
      sheet.pdfViewport = vp;
      const surface = sheet.firstElementChild;
      surface.style.width = vp.width + "px";
      surface.style.height = vp.height + "px";
      surface.style.left = (naturalWidth * scale - vp.width) / 2 + "px";
      surface.style.top = (naturalHeight * scale - vp.height) / 2 + "px";
      const canvas = surface.querySelector("canvas");
      const pixels = Math.min(
        Math.max(1.5, devicePixelRatio || 1),
        2.5,
        Math.sqrt(12000000 / (vp.width * vp.height)),
        8192 / Math.max(vp.width, vp.height),
      );
      canvas.width = Math.max(1, Math.ceil(vp.width * pixels));
      canvas.height = Math.max(1, Math.ceil(vp.height * pixels));
      canvas.style.width = vp.width + "px";
      canvas.style.height = vp.height + "px";
      if (model.id === activeId) syncActiveSheet(sheet);
      renderAnnotations(
        surface.querySelector(".pdf-annotation-layer"),
        model,
        vp,
      );
      if (zoomAnchor?.id === model.id) {
        const [x, y] = vp.convertToViewportPoint(...zoomAnchor.point);
        const rect = surface.getBoundingClientRect();
        viewport.scrollLeft += rect.left + x - zoomAnchor.x;
        viewport.scrollTop += rect.top + y - zoomAnchor.y;
        zoomAnchor = null;
      }
      if (!page) return;
      const task = page.render({
        canvasContext: canvas.getContext("2d"),
        viewport: vp,
        transform: [pixels, 0, 0, pixels, 0, 0],
      });
      drawing.set(sheet, task);
      await task.promise;
      if (drawing.get(sheet) === task) drawing.delete(sheet);
      if (!current()) return;
      await drawFormFields(surface, page, model, vp, current).catch(report);
      if (!current()) return;
      if (model.crop) return;
      const text = surface.querySelector(".textLayer");
      text.style.setProperty("--total-scale-factor", vp.scale);
      const layer = new pdfjs.TextLayer({
        textContentSource: page.streamTextContent(),
        container: text,
        viewport: vp,
      });
      textLayers.set(sheet, layer);
      await layer.render();
      if (textLayers.get(sheet) === layer) textLayers.delete(sheet);
      if (!current()) return;
      const query = find.value.trim().toLocaleLowerCase("tr");
      if (!findbar.hidden && query) {
        for (const span of text.querySelectorAll("span:not(.markedContent)")) {
          if (span.textContent.toLocaleLowerCase("tr").includes(query))
            span.classList.add("pdf-found");
        }
      }
    } catch (error) {
      if (
        current() &&
        !["RenderingCancelledException", "AbortException"].includes(error.name)
      )
        report(error);
    } finally {
      // Retain the displayed canvas, not the decoded page images and operators.
      page?.cleanup();
    }
  }

  function discardSheet(sheet) {
    if (!sheet.pdfDrawing) return;
    sheet.pdfDrawing = sheet.pdfViewport = null;
    drawing.get(sheet)?.cancel();
    drawing.delete(sheet);
    textLayers.get(sheet)?.cancel();
    textLayers.delete(sheet);
    const canvas = sheet.querySelector("canvas");
    canvas.width = canvas.height = 1;
    sheet.querySelector(".textLayer").replaceChildren();
    sheet.querySelector(".pdf-annotation-layer").replaceChildren();
    for (const field of sheet.querySelectorAll(".pdf-inline-field"))
      field.remove();
  }

  function renderView() {
    stopRendering();
    const token = ++renderToken;
    currentViewport = null;
    const scroll = { left: viewport.scrollLeft, top: viewport.scrollTop };
    viewport.replaceChildren();
    const list = displayMode === "single" ? [active()] : pages;
    if (!list[0]) return;
    const stack = element("div", viewport, { className: "pdf-page-stack" });
    observer = new IntersectionObserver(
      (records) => {
        for (const record of records) {
          const sheet = record.target;
          if (record.isIntersecting) {
            const model = pages.find((p) => p.id === sheet.dataset.pageId);
            if (model) void drawSheet(sheet, model, token);
          } else if (sheet.dataset.pageId !== activeId) discardSheet(sheet);
        }
      },
      { root: viewport, rootMargin: "400px 0px" },
    );
    for (const model of list) {
      const sheet = element("div", stack, { className: "pdf-stage" });
      sheet.dataset.pageId = model.id;
      sizeSheet(sheet, pageSizes.get(model) || { width: 612, height: 792 });
      const surface = element("div", sheet, { className: "pdf-surface" });
      const canvas = element("canvas", surface, {
        className: "pdf-main-canvas",
        width: 1,
        height: 1,
      });
      if (model.id === activeId) canvas.id = "pdfMainCanvas";
      element("div", surface, { className: "textLayer" });
      element("div", surface, { className: "pdf-annotation-layer" });
      if (model.id === activeId || model.id === zoomAnchor?.id)
        void drawSheet(sheet, model, token);
      if (displayMode === "continuous") observer.observe(sheet);
    }
    viewport.scrollTo(scroll.left, scroll.top);
    root.classList.toggle("pdf-placement", !!placement);
  }
  function renderThumbnails() {
    thumbObserver?.disconnect();
    thumbs.replaceChildren();
    thumbObserver = new IntersectionObserver(
      (records) => {
        for (const { isIntersecting, target } of records)
          if (isIntersecting) {
            thumbObserver.unobserve(target);
            const model = pages.find((p) => p.id === target.dataset.pageId);
            if (!model) continue;
            const canvas = target.querySelector("canvas");
            void (async () => {
              const { page, vp } = await pageInfo(model);
              if (!target.isConnected) return;
              const css = Math.min(102 / vp.width, 138 / vp.height);
              const scale = css * Math.min(2.5, Math.max(2, devicePixelRatio || 1));
              canvas.style.width = `${vp.width * css}px`;
              canvas.style.height = `${vp.height * css}px`;
              canvas.width = Math.max(1, Math.round(vp.width * scale));
              canvas.height = Math.max(1, Math.round(vp.height * scale));
              if (page) {
                const task = page.render({
                  canvasContext: canvas.getContext("2d"),
                  viewport: vp,
                  transform: [scale, 0, 0, scale, 0, 0],
                });
                try {
                  await task.promise;
                } finally {
                  page.cleanup();
                }
              }
            })().catch(() => {});
          }
      },
      { root: thumbs, rootMargin: "160px 0px" },
    );
    for (const [index, model] of pages.entries()) {
      const card = element("div", thumbs, {
        className: "pdf-page-card",
        draggable: true,
      });
      card.dataset.pageId = model.id;
      card.setAttribute("role", "option");
      const header = element("div", card, { className: "card-header" });
      element("span", header, { textContent: String(index + 1) });
      const actions = element("div", header, { className: "card-actions" });
      button(
        actions,
        "↻",
        "",
        (event) => {
          event.stopPropagation();
          if (!busy)
            changePages(
              (p) => ({ ...p, rotation: (p.rotation + 90) % 360 }),
              [model],
            );
        },
        "card-btn btn-rot",
      ).title = "Bu sayfayı döndür";
      button(
        actions,
        "×",
        "",
        (event) => {
          event.stopPropagation();
          if (!busy)
            try {
              removePages([model]);
            } catch (error) {
              report(error);
            }
        },
        "card-btn btn-del",
      ).title = "Bu sayfayı sil";
      const preview = element("div", card, { className: "card-preview" });
      element("canvas", preview, {
        className: "card-thumb",
        width: 85,
        height: 110,
      });
      thumbObserver.observe(card);
    }
    syncCards();
  }
  function refresh() {
    renderThumbnails();
    renderView();
  }

  function removePages(list = targets()) {
    const ids = new Set(list.map((p) => p.id));
    change(pages.filter((p) => !ids.has(p.id)));
  }

  function dropLocation(x, y) {
    const target = document
      .elementsFromPoint(x, y)
      .find((el) => root.contains(el) && el.closest(".pdf-page-card"));
    const card = target?.closest(".pdf-page-card");
    if (card) {
      const bounds = card.getBoundingClientRect();
      const index = pages.findIndex((p) => p.id === card.dataset.pageId);
      const after = y >= bounds.top + bounds.height / 2;
      return { index: index + Number(after), card, after };
    }
    return { index: pageIndex() + 1 };
  }
  function showDrop(x, y) {
    clearDrop();
    activeDrop = dropLocation(x, y);
    if (activeDrop.card)
      activeDrop.card.classList.add(
        activeDrop.after ? "drop-after" : "drop-before",
      );
    else viewport.classList.add("pdf-drop-target");
    return activeDrop.index;
  }
  function clearDrop() {
    activeDrop?.card?.classList.remove("drop-before", "drop-after");
    viewport.classList.remove("pdf-drop-target");
    activeDrop = null;
  }
  on(thumbs, "click", (event) => {
    const card = event.target.closest(".pdf-page-card");
    if (card && !event.target.closest("button")) {
      thumbs.focus({ preventScroll: true });
      activate(card.dataset.pageId, {
        toggle: event.ctrlKey || event.metaKey,
        range: event.shiftKey,
      });
    }
  });
  on(thumbs, "dragstart", (event) => {
    const card = event.target.closest(".pdf-page-card");
    if (!card || busy) return event.preventDefault();
    const id = card.dataset.pageId;
    const ids = selected.has(id) ? [...selected] : [id];
    event.dataTransfer.setData(dragType, JSON.stringify({ sessionId, ids }));
    event.dataTransfer.effectAllowed = "move";
  });
  on(root, "dragover", (event) => {
    if (
      busy ||
      !event.dataTransfer.types.some((type) =>
        [dragType, "Files"].includes(type),
      )
    )
      return;
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = event.dataTransfer.types.includes(dragType)
      ? "move"
      : "copy";
    showDrop(event.clientX, event.clientY);
  });
  on(root, "dragleave", (event) => {
    if (!root.contains(event.relatedTarget)) clearDrop();
  });
  on(root, "dragend", clearDrop);
  on(root, "drop", (event) => {
    if (
      !event.dataTransfer.types.some((type) =>
        [dragType, "Files"].includes(type),
      )
    )
      return;
    event.preventDefault();
    event.stopPropagation();
    const index = dropLocation(event.clientX, event.clientY).index;
    clearDrop();
    if (busy) return;
    const payload = event.dataTransfer.getData(dragType);
    if (payload) {
      try {
        const { sessionId: session, ids } = JSON.parse(payload);
        if (session !== sessionId || !Array.isArray(ids)) return;
        const reordered = movePdfPages(pages, ids, index);
        if (reordered.some((p, i) => p !== pages[i]))
          change(reordered, ids[0], new Set(ids));
      } catch (error) {
        report(error);
      }
    } else {
      const files = [...event.dataTransfer.files];
      void work(async () =>
        importPages(
          await api.dropFiles(files, { folderId: entry.parentId }),
          index,
        ),
      );
    }
  });
  on(root, "cxp:pdf-drag", ({ detail }) => {
    if (detail && !busy) showDrop(detail.x, detail.y);
    else clearDrop();
  });
  on(root, "cxp:pdf-drop", ({ detail }) => {
    const index = dropLocation(detail.x, detail.y).index;
    clearDrop();
    void work(async () => {
      const state = await api.state();
      await importPages(
        detail.ids
          .map((id) => state.entries.find((e) => e.id === id))
          .filter(Boolean),
        index,
      );
    });
  });

  async function importPages(files, insertion, scan = false) {
    const groups = [],
      errors = [];
    for (const file of files) {
      if (cancelled) return;
      try {
        const settings =
          scan && file.isImage ? await scanOptions(file) : undefined;
        if (settings === null) continue;
        const source = await openSource(file, false, settings);
        const { doc } = documents.get(source);
        groups.push({ file, source, doc });
      } catch (error) {
        errors.push(file.name + " · " + error.message);
      }
    }
    if (!groups.length) {
      if (errors.length) throw Error(errors.join("\n"));
      return;
    }
    let thumbnails;
    const imported = await dialog(
      "Sayfaları içe al",
      (body) => {
        element("p", body, {
          textContent: `Ekleme konumu · ${insertion} sayfadan sonra`,
        });
        if (errors.length)
          element("p", body, {
            className: "pdf-warning",
            textContent: errors.join("\n"),
          });
        const list = element("div", body, { className: "pdf-import-sources" });
        const pending = new Map();
        thumbnails = new IntersectionObserver(
          (items) => {
            for (const item of items)
              if (item.isIntersecting) {
                thumbnails.unobserve(item.target);
                const render = pending.get(item.target);
                pending.delete(item.target);
                void render?.().catch(() => {});
              }
          },
          { root: body, rootMargin: "80px" },
        );
        for (const group of groups) {
          const section = element("section", list, {
            className: "pdf-import-group",
          });
          section.dataset.source = group.source;
          const title = element("header", section, {
            textContent:
              group.file.name + " · " + group.doc.numPages + " sayfa",
          });
          button(title, "↑", "", () => {
            if (section.previousElementSibling)
              list.insertBefore(section, section.previousElementSibling);
          }).title = "Kaynağı yukarı taşı";
          button(title, "↓", "", () => {
            if (section.nextElementSibling)
              list.insertBefore(section.nextElementSibling, section);
          }).title = "Kaynağı aşağı taşı";
          const cards = element("div", section, {
            className: "pdf-import-pages",
          });
          for (let i = 0; i < group.doc.numPages; i++) {
            const label = element("label", cards, {
              textContent: String(i + 1),
            });
            element("input", label, {
              type: "checkbox",
              checked: true,
              value: String(i),
            });
            const canvas = element("canvas", label, {
              width: 65,
              height: 80,
            });
            pending.set(canvas, async () => {
              const page = await group.doc.getPage(i + 1);
              if (!canvas.isConnected) return;
              const original = page.getViewport({ scale: 1 });
              const vp = page.getViewport({
                scale: 75 / Math.max(original.width, original.height),
              });
              canvas.width = Math.ceil(vp.width);
              canvas.height = Math.ceil(vp.height);
              await page.render({
                canvasContext: canvas.getContext("2d"),
                viewport: vp,
              }).promise;
            });
            thumbnails.observe(canvas);
          }
        }
        return () =>
          [...list.children].flatMap((section) =>
            [...section.querySelectorAll("input:checked")].map((box) =>
              newPage(Number(section.dataset.source), Number(box.value)),
            ),
          );
      },
      "Seçili sayfaları ekle",
    );
    thumbnails?.disconnect();
    if (!imported?.length || cancelled) return;
    const next = [...pages];
    next.splice(insertion, 0, ...imported);
    change(next, imported[0].id, new Set(imported.map((p) => p.id)));
    status.textContent = imported.length + " sayfa eklendi.";
  }

  async function scanOptions(file) {
    const image = new Image();
    image.src = file.previewURL || file.url;
    await image.decode();
    return dialog(
      "Taramayı düzelt",
      (body) => {
        element("p", body, {
          textContent:
            "Belge köşelerini saat yönünde yerleştir. Düzeltilen sayfaları içe alma önizlemesinde görebilirsin.",
        });
        const imageBox = element("div", body, { className: "pdf-scan-photo" });
        imageBox.style.aspectRatio = image.width + "/" + image.height;
        imageBox.append(image);
        const outline = document.createElementNS(
          "http://www.w3.org/2000/svg",
          "svg",
        );
        outline.setAttribute("viewBox", "0 0 100 100");
        outline.setAttribute("preserveAspectRatio", "none");
        const polygon = document.createElementNS(
          outline.namespaceURI,
          "polygon",
        );
        outline.append(polygon);
        imageBox.append(outline);
        const corners = [
          [0.02, 0.02],
          [0.98, 0.02],
          [0.98, 0.98],
          [0.02, 0.98],
        ];
        const handles = corners.map((_, i) => {
          const handle = button(
            imageBox,
            String(i + 1),
            "",
            () => {},
            "pdf-scan-corner",
          );
          handle.setAttribute("aria-label", "Tarama köşesi " + (i + 1));
          handle.onpointerdown = (event) => {
            event.preventDefault();
            handle.setPointerCapture(event.pointerId);
            handle.onpointermove = (e) => {
              const box = imageBox.getBoundingClientRect();
              corners[i] = [
                Math.max(0, Math.min(1, (e.clientX - box.left) / box.width)),
                Math.max(0, Math.min(1, (e.clientY - box.top) / box.height)),
              ];
              update();
            };
            handle.onlostpointercapture = () => {
              handle.onpointermove = null;
            };
          };
          handle.onkeydown = (event) => {
            const delta = {
              ArrowLeft: [-0.01, 0],
              ArrowRight: [0.01, 0],
              ArrowUp: [0, -0.01],
              ArrowDown: [0, 0.01],
            }[event.key];
            if (!delta) return;
            event.preventDefault();
            corners[i] = corners[i].map((value, index) =>
              Math.max(0, Math.min(1, value + delta[index])),
            );
            update();
          };
          return handle;
        });
        function update() {
          polygon.setAttribute(
            "points",
            corners.map(([x, y]) => `${x * 100},${y * 100}`).join(" "),
          );
          corners.forEach(([x, y], i) =>
            Object.assign(handles[i].style, {
              left: x * 100 + "%",
              top: y * 100 + "%",
            }),
          );
        }
        update();
        const mode = selectionField(body, "Görünüm", [
          ["color", "Renkli"],
          ["gray", "Gri ton"],
          ["clean", "Gölgeyi azalt · siyah beyaz"],
        ]);
        const deskew = inputField(body, "Eğikliği düzelt", {
          type: "checkbox",
          checked: true,
        });
        const split = inputField(body, "Yan yana iki sayfayı ayır", {
          type: "checkbox",
        });
        return () => ({
          corners,
          mode: mode.value,
          deskew: deskew.checked,
          split: split.checked,
        });
      },
      "Taramayı önizle",
    );
  }

  async function splitScan() {
    const model = active();
    if (model.source === null) throw Error("Önce bir tarama sayfası seç.");
    const { vp } = await pageInfo(model);
    const raw = ([x, y, right, bottom]) => {
      const a = vp.convertToPdfPoint(x, y),
        b = vp.convertToPdfPoint(right, bottom);
      return [
        Math.min(a[0], b[0]),
        Math.min(a[1], b[1]),
        Math.max(a[0], b[0]),
        Math.max(a[1], b[1]),
      ];
    };
    const left = { ...model, crop: raw([0, 0, vp.width / 2, vp.height]) };
    const right = {
      ...structuredClone(model),
      id: fresh(),
      crop: raw([vp.width / 2, 0, vp.width, vp.height]),
    };
    const next = [...pages];
    next.splice(pageIndex(), 1, left, right);
    change(next, left.id, new Set([left.id, right.id]));
  }

  async function prepare(
    action,
    options,
    list,
    destination,
    preview = false,
    origin = 0,
    retry = true,
  ) {
    if (cancelled) throw Error("PDF işlemi iptal edildi.");
    if (action !== "redact" && activeRedactions().length)
      throw Error("Bekleyen sansür alanları var. Güvenli kopyayı oluştur veya işaretleri temizle.");
    if (["compress", "protect", "privacy"].includes(action)) await requirePackage("qpdf");
    if (submission) origin = list.find((page) => page.source !== null)?.source ?? 0;
    const needed = new Set([origin]);
    for (const p of list) {
      if (p.source !== null) needed.add(p.source);
      for (const item of p.annotations)
        if (item.type === "image") needed.add(item.source);
    }
    const indices = [...needed];
    if (
      ["save", "split", "compress", "protect", "privacy"].includes(action) ||
      (action === "ocr" && options.format === "pdf")
    ) {
      for (const index of indices) {
        if (signatureConsent.has(index) || !documents.has(index)) continue;
        const fields = await documents.get(index).doc.getFieldObjects();
        const signed = pdfEntries(fields).some(([, items]) =>
          items.some((item) => item.type === "signature"),
        );
        if (!signed) continue;
        const confirmed = await dialog(
          "Dijital imzalı PDF",
          (body) => {
            element("p", body, {
              textContent:
                sources[index].name +
                " dijital imza alanı içeriyor. Yeni PDF’de imza doğrulaması etkilenebilir.",
            });
            return () => true;
          },
          "Devam et",
        );
        if (!confirmed) throw Error("PDF işlemi iptal edildi.");
        signatureConsent.add(index);
      }
    }
    const idx = (source) => (source === null ? null : indices.indexOf(source));
    const request = {
      operation: "pdf.edit",
      ids: indices.map((i) => sources[i].id),
      destination,
      options: {
        pdf: {
          action,
          sources: indices.map((i) => {
            const { id, revision, previewId } = sources[i];
            return { id, revision, previewId };
          }),
          pages: list.map((p) => ({
            ...p,
            source: idx(p.source),
            annotations: p.annotations.map((a) =>
              a.type === "image" ? { ...a, source: idx(a.source) } : a,
            ),
          })),
          forms: origin === 0 ? forms : {},
          ...options,
        },
      },
    };
    const submit = preview ? api.previewPdfEdit : api.submit;
    while (!disposed) {
      try {
        const [result] = await waitJobs(await submit(request), "PDF işleniyor");
        return result;
      } catch (error) {
        if (cancelled || disposed) throw error;
        const params = request.options.pdf;
        const structure = !params.flatten &&
          /form alanlarını etkiler|Yapısal öğeleri kaldırma/.test(error.message);
        if (!structure && (!retry || error.partialOutput || /kaynak.*(?:değiş|kaldır)|önizlemesinin süresi doldu/i.test(error.message)))
          throw error;
        const agreed = await dialog(
          structure ? "Belge yapısı değişecek" : "PDF işlemi tamamlanamadı",
          (body) => {
            element("p", body, { textContent: pdfError(error) });
            return () => true;
          },
          structure ? "Kopya olarak devam et" : "Yeniden dene",
        );
        if (!agreed) throw error;
        if (structure) Object.assign(params, { flatten: true, replace: false });
      }
    }
    throw Error("PDF penceresi kapatıldı.");
  }

  async function destinationFor(name) {
    const dest = await chooseDestination(api, {
      name,
      folderId: entry.parentId,
    });
    if (!dest) throw Error("Kayıt iptal edildi.");
    return dest;
  }

  async function rebase(result) {
    const current = (await api.state()).entries.find((e) => e.id === entry.id);
    if (!current || !result.outputs.includes(entry.id)) return false;
    await attachBase(current, baseToken);
    draftRevision = current.revision;
    savedVersion = version;
    refresh();
    await writeDraft();
    return true;
  }

  async function attachBase(current, token) {
    const snapshot = await api.bindPdfBase(current.id, current.revision, token);
    const task = pdfjs.getDocument({
      url: snapshot.url,
      isEvalSupported: false,
      useSystemFonts: true,
    });
    try {
      const doc = await task.promise;
      if (disposed) throw Error("PDF penceresi kapatıldı.");
      const previous = documents.get(0);
      stopRendering();
      sources[0] = { ...sources[0], ...snapshot, revision: current.revision };
      documents.set(0, { doc, task });
      void previous.task.destroy().catch(() => {});
    } catch (error) {
      await task.destroy().catch(() => {});
      throw error;
    }
  }

  async function save(copy = false) {
    if (activeRedactions().length) return previewRedactions();
    if (recoverAsCopy || submission) copy = true;
    if (!copy && sources[0].protected) {
      const agreed = await dialog(
        "Korumalı PDF",
        (body) => {
          element("p", body, {
            textContent:
              "Düzenlenmiş PDF yeni ve parolasız bir kopya olarak kaydedilecek. Parolalı çıktı için Dosya menüsünü kullanabilirsin.",
          });
          return () => true;
        },
        "Kopya kaydet",
      );
      if (!agreed) return;
      copy = true;
    }
    const options = { replace: !copy };
    if (!copy) {
      await writeDraft();
      await pinBase();
    }
    const destination = copy
      ? await destinationFor(base + "-duzenlendi.pdf")
      : { name: base + "-duzenlendi.pdf", folderId: entry.parentId };
    const result = await prepare("save", options, pages, destination);
    const replaced = !copy && (await rebase(result));
    status.textContent =
      result.warnings?.join(" · ") ||
      (copy || !replaced ? "PDF kopyası kaydedildi." : "PDF kaydedildi.");
  }

  async function confirmCandidate(result, name) {
    try {
      const choice = await dialog(
        "PDF çıktısını önizle",
        (body) => {
          element("p", body, {
            textContent:
              "Gerçek boyut · " +
              Number(result.previewSize).toLocaleString("tr") +
              " bayt",
          });
          if (result.warnings?.length)
            element("p", body, {
              textContent: result.warnings.join(" · "),
              className: "pdf-warning",
            });
          const preview = element("div", body, { className: "pdf-compare" });
          void previewPair(preview, result.previewURL).catch(report);
          const format = selectionField(body, "Kayıt yeri", [
            ["workspace", "Uygulamada yeni kopya"],
            ["disk", "Diske aktar"],
          ]);
          return () => format.value;
        },
        "Önizlenen dosyayı kaydet",
      );
      if (choice) {
        const destination =
          choice === "disk" ? { name } : await destinationFor(name);
        const saved = await api.savePdfCandidate(
          result.id,
          destination,
          choice === "disk",
        );
        if (saved) {
          status.textContent = "Önizlenen PDF kaydedildi.";
          return true;
        }
      }
      return false;
    } finally {
      await api.releasePdfCandidate(result.id);
    }
  }

  async function previewPair(host, resultUrl, originalUrl = sources[0].url) {
    const cols = [element("div", host), element("div", host)];
    const tasks = [originalUrl, resultUrl].map((url) =>
      pdfjs.getDocument({ url, isEvalSupported: false }),
    );
    try {
      const docs = await Promise.all(tasks.map((t) => t.promise));
      if (!host.isConnected) return;
      const draw = async (index) => {
        await Promise.all(
          docs.map(async (doc, side) => {
            const col = cols[side];
            col.replaceChildren();
            if (index > doc.numPages) {
              col.textContent = "Bu belgede bu sayfa yok.";
              return;
            }
            const page = await doc.getPage(index);
            const atOne = page.getViewport({ scale: 1 });
            element("div", col, {
              textContent: `${side ? "Çıktı" : "Kaynak"} · ${doc.numPages} sayfa · ${Math.round(atOne.width)} × ${Math.round(atOne.height)} pt`,
            });
            const vp = page.getViewport({ scale: 260 / atOne.width });
            const canvas = element("canvas", col, {
              width: Math.ceil(vp.width),
              height: Math.ceil(vp.height),
            });
            await page.render({
              canvasContext: canvas.getContext("2d"),
              viewport: vp,
            }).promise;
          }),
        );
      };
      const page = inputField(host, "Karşılaştırılan sayfa", {
        type: "number",
        min: 1,
        max: Math.max(...docs.map((d) => d.numPages)),
        value: 1,
      });
      page.onchange = () => {
        if (page.validity.valid) void draw(Number(page.value)).catch(report);
      };
      await draw(1);
      while (host.isConnected && !disposed) await delay(250);
    } finally {
      await Promise.allSettled(tasks.map((t) => t.destroy()));
    }
  }

  function scopeField(body) {
    return selectionField(
      body,
      "Sayfalar",
      [
        ["active", "Açık sayfa"],
        ["selection", "Seçili sayfalar"],
        ["all", "Tüm belge"],
      ],
      selected.size > 1 ? "selection" : "all",
    );
  }
  function fromScope(scope) {
    if (scope === "active") return [active()];
    if (scope === "selection") {
      if (!selected.size) throw Error("Önce en az bir sayfa seç.");
      return picked();
    }
    return pages;
  }
  async function output(action, wholeDocument = false) {
    const labels = {
      split: "Sayfaları ayrı PDF olarak böl",
      png: "Sayfaları PNG yap",
      jpg: "Sayfaları JPG yap",
      txt: "Metni TXT olarak çıkar",
      ocr: "Metni tanı (OCR)",
      images: "Gömülü görselleri çıkar",
      compress: "PDF sıkıştır",
      protect: "Parolalı PDF kopyası",
      privacy: "Belge bilgilerini temizle",
    };
    const choices = await dialog(
      labels[action],
      (body) => {
        const scope = scopeField(body);
        if (wholeDocument) scope.value = "all";
        const dpi = ["jpg", "png"].includes(action)
          ? inputField(body, "DPI", {
              type: "number",
              min: 36,
              max: 300,
              value: 150,
              required: true,
            })
          : null;
        const language = action === "ocr"
          ? selectionField(body, "Taramalarda dil", [
              ["tur+eng", "Türkçe + İngilizce"],
              ["tur", "Türkçe"],
              ["eng", "İngilizce"],
            ])
          : null;
        const format =
          action === "ocr"
            ? selectionField(body, "Çıktı", [
                ["pdf", "Aranabilir PDF"],
                ["txt", "TXT"],
              ])
            : null;
        const force =
          action === "ocr"
            ? inputField(body, "Seçili sayfalarda OCR’yi zorla", {
                type: "checkbox",
              })
            : null;
        const quality =
          action === "compress"
            ? selectionField(
                body,
                "Sıkıştırma",
                [
                  ["lossless", "Kayıpsız iyileştir"],
                  ["balanced", "Dengeli"],
                  ["small", "Daha küçük"],
                ],
                "balanced",
              )
            : null;
        const size = action === "compress" ? pdfSizeTarget(body) : null;
        const password =
          action === "protect"
            ? inputField(body, "Açma parolası", {
                type: "password",
                required: true,
                maxLength: 128,
              })
            : null;
        const meta =
          action === "privacy"
            ? inputField(body, "Belge bilgilerini kaldır", {
                type: "checkbox",
                checked: true,
              })
            : null;
        const attach =
          action === "privacy"
            ? inputField(body, "Gömülü ekleri kaldır", {
                type: "checkbox",
                checked: true,
              })
            : null;
        return () => ({
          scope: scope.value,
          dpi: dpi ? Number(dpi.value) : undefined,
          language: language?.value,
          format: format?.value,
          force: force?.checked,
          quality: quality?.value,
          targetBytes: size?.read() || 0,
          password: password?.value,
          stripMetadata: meta?.checked,
          stripAttachments: attach?.checked,
        });
      },
      action === "compress" ? "Boyutu ölç ve önizle" : "Çıktı oluştur",
    );
    if (!choices) return;
    const { scope, ...options } = choices;
    const list = fromScope(scope);
    if (action === "ocr") {
      let needsOcr = options.force;
      for (const model of list) {
        if (needsOcr) break;
        const { page } = await pageInfo(model);
        if (!page) continue;
        const text = (await page.getTextContent()).items
          .map((i) => i.str || "")
          .join("");
        needsOcr =
          !/[\p{L}\p{N}]/u.test(text) ||
          (text.match(/\ufffd/g)?.length || 0) > text.length * 0.1;
      }
      if (needsOcr) await requirePackage("ocr");
    }
    if (action === "compress") {
      const result = await prepare(action, options, list, null, true);
      const suffix = wholeDocument ? "-gonderim.pdf" : "-sikistirilmis.pdf";
      await confirmCandidate(result, base + suffix);
      return;
    }
    const ext =
      action === "ocr"
          ? options.format
          : ["png", "jpg", "txt"].includes(action)
            ? action
            : action === "images"
              ? "png"
              : "pdf";
    const dest = await destinationFor(base + "-" + action + "." + ext);
    const result = await prepare(action, options, list, dest);
    status.textContent =
      `${result.outputs.length} çıktı hazır` +
      (result.warnings?.length ? " · " + result.warnings.join(" · ") : "");
  }

  let batchRetry;
  async function beginSubmission(files) {
    let scan = false;
    if (files.some((f) => f.isImage)) {
      scan = await dialog(
        "Gönderim için fotoğraflar",
        (body) => {
          const field = inputField(
            body,
            "Fotoğraf köşelerini ve gölgeleri düzenle",
            { type: "checkbox" },
          );
          return () => field.checked;
        },
        "Devam et",
      );
      if (scan === null) return;
    }
    if (files.length) await importPages(files, pages.length, scan);
    if (cancelled || !pages.length) return;
    q("[data-act=finish-submission]").hidden = false;
    status.textContent =
      "Sayfaları düzenle, sonra Boyutu seç ve önizle düğmesine bas.";
  }

  async function batchPdf(ids, output, repeated) {
    if (!ids?.length) {
      const files = await api.selectFiles({ folderId: entry.parentId });
      ids = files.filter((f) => f.ext === "pdf").map((f) => f.id);
    }
    if (!ids.length) return;
    const settings =
      repeated ||
      (await dialog(
        "PDF’leri toplu işle",
        (body) => {
          element("p", body, {
            textContent: ids.length + " dosya ayrı ayrı işlenecek.",
          });
          const action = selectionField(
            body,
            "İşlem",
            [
              ["compress", "Sıkıştır"],
              ["ocr", "Aranabilir PDF (OCR)"],
              ["png", "PNG"],
              ["jpg", "JPG"],
              ["txt", "TXT"],
            ],
            output || "compress",
          );
          const lang = selectionField(body, "OCR dili", [
            ["tur+eng", "Türkçe + İngilizce"],
            ["tur", "Türkçe"],
            ["eng", "İngilizce"],
          ]);
          const quality = selectionField(body, "Sıkıştırma", [
            ["balanced", "Dengeli"],
            ["lossless", "Kayıpsız"],
            ["small", "Daha küçük"],
          ]);
          const size = pdfSizeTarget(body);
          const update = () => {
            const compress = action.value === "compress";
            quality.disabled = !compress;
            quality.parentElement.hidden = !compress;
            size.fields.hidden = !compress;
            for (const input of size.fields.querySelectorAll("input, select"))
              input.disabled = !compress;
          };
          action.onchange = update;
          update();
          return () => ({
            action: action.value,
            language: lang.value,
            quality: quality.value,
            targetBytes: action.value === "compress" ? size.read() : 0,
          });
        },
        "Başlat",
      ));
    if (!settings) return;
    const ext =
      ["compress", "ocr"].includes(settings.action)
          ? "pdf"
          : settings.action;
    const destination = await destinationFor("Toplu." + ext);
    const state = await api.state(),
      failed = [],
      reportRows = [];
    for (const [index, id] of ids.entries()) {
      const file = state.entries.find((e) => e.id === id);
      if (cancelled) {
        failed.push(id);
        reportRows.push((file?.name || "PDF") + " · İptal edildi");
        continue;
      }
      try {
        if (file?.ext !== "pdf") throw Error("Kaynak PDF bulunamadı.");
        status.textContent = `${index + 1}/${ids.length} · ${file.name}`;
        const source = await openSource(file);
        const doc = documents.get(source).doc;
        const list = Array.from({ length: doc.numPages }, (_, i) =>
          newPage(source, i),
        );
        const options = {
          language: settings.language,
          quality: settings.quality,
          targetBytes: settings.targetBytes,
        };
        const dest = {
          folderId: destination.folderId,
          name:
            file.name.replace(/\.pdf$/i, "") +
            "-" +
            settings.action +
            "." +
            ext,
        };
        let result;
        try {
          result = await prepare(settings.action, options, list, dest, false, source, false);
        } catch (error) {
          if (!error.message.includes("OCR bileşenini kur") || cancelled)
            throw error;
          await requirePackage("ocr");
          result = await prepare(settings.action, options, list, dest, false, source, false);
        }
        reportRows.push([file.name, "Kaydedildi", ...(result.warnings || [])].join(" · "));
      } catch (error) {
        failed.push(id);
        reportRows.push((file?.name || "PDF") + " · " + error.message);
      }
    }
    batchRetry = failed.length ? { ids: failed, settings } : null;
    await dialog(
      "Toplu PDF sonuçları",
      (body) => {
        for (const row of reportRows) element("p", body, { textContent: row });
        if (batchRetry)
          element("p", body, {
            textContent:
              "Dönüştür menüsünden başarısızları yeniden deneyebilirsin.",
          });
        return () => true;
      },
      "Kapat",
    );
  }

  async function stamp() {
    const [file] = await api.selectFiles({ folderId: entry.parentId });
    if (!file) return;
    if (!["png", "jpg", "jpeg"].includes(file.ext))
      throw Error("Görsel veya imza için PNG/JPG seç.");
    const src =
      sources.push({
        id: file.id,
        revision: file.revision,
        url: file.url,
        name: file.name,
      }) - 1;
    const image = new Image();
    image.src = file.url;
    await image.decode();
    const width = Math.min(150, image.width);
    setPlacement({
      type: "image",
      source: src,
      width,
      height: (width * image.height) / image.width,
      color: "#000000",
    });
  }
  async function textDialog(item) {
    return dialog(
      item?.type === "note" ? "Not" : item ? "Yazıyı düzenle" : "Belgeye yazı ekle",
      (body) => {
        const text = element(
          "textarea",
          element("label", body, { textContent: "Yazı" }),
          { value: item?.text || "", required: true, maxLength: 20000 },
        );
        const size = inputField(body, "Boyut (pt)", {
          type: "number",
          value: item?.size || 16,
          min: 5,
          max: 300,
          required: true,
        });
        const color = inputField(body, "Renk", {
          type: "color",
          value: item?.color || "#17366a",
        });
        const align = selectionField(
          body,
          "Hizalama",
          [
            ["left", "Sol"],
            ["center", "Orta"],
            ["right", "Sağ"],
          ],
          item?.align || "left",
        );
        return () => ({
          text: text.value,
          size: Number(size.value),
          color: color.value,
          align: align.value,
        });
      },
      item ? "Güncelle" : "Yerleştir",
    );
  }
  function setPlacement(value) {
    if (displayMode !== "single") {
      displayMode = "single";
      renderView();
    }
    placement = value;
    root.classList.add("pdf-placement");
    status.textContent =
      value.type === "crop"
        ? "Kırpılacak alanı sürükleyerek seç."
        : value.type === "redact"
            ? value.replacement
              ? "Değişecek yazının tamamını çevreleyen bir kutu çiz."
              : "Kaldırılacak alanın tamamını çevreleyen bir kutu çiz."
            : "Sayfaya yerleştir · Esc iptal";
  }
  function clearPlacement() {
    placement = null;
    root.classList.remove("pdf-placement");
    viewport.querySelector(".pdf-gesture")?.remove();
  }
  const updateItem = (model, item, replacement) =>
    changePages(
      (p) => ({
        ...p,
        annotations: replacement
          ? p.annotations.map((a) => (a.id === item.id ? replacement : a))
          : p.annotations.filter((a) => a.id !== item.id),
      }),
      [model],
    );

  function activeRedactions() {
    const ids = new Set(pages.map((page) => page.id));
    return redactionMarks.filter((mark) => ids.has(mark.pageId));
  }

  function markRedaction(model, box, replacement) {
    if (model.paper) throw Error("Boyutu eşitlenmiş sayfayı önce yeni PDF olarak kaydet ve aç.");
    if (redactionMarks.length >= 300) throw Error("Belge başına en fazla 300 alan işaretlenebilir.");
    changeRedactions([...redactionMarks, { pageId: model.id, box, replacement }]);
    status.textContent = "Alan işaretlendi. Kaydet ile güvenli bir PDF kopyası oluşturabilirsin.";
  }

  function selectedTextBox() {
    const selection = window.getSelection();
    const model = active();
    const sheet = viewport.querySelector(`.pdf-stage[data-page-id="${model?.id}"]`);
    const surface = sheet?.firstElementChild;
    const layer = surface?.querySelector(".textLayer");
    if (!sheet?.pdfViewport || !selection?.rangeCount || !selection.toString().trim() ||
      !layer?.contains(selection.anchorNode) || !layer.contains(selection.focusNode)) return null;
    const rects = [...selection.getRangeAt(0).getClientRects()].filter((rect) => rect.width > 0);
    if (!rects.length || rects.some((rect) =>
      Math.abs((rect.top + rect.bottom) / 2 - (rects[0].top + rects[0].bottom) / 2) >
      Math.min(rect.height, rects[0].height) * 0.4)) return null;
    const edge = surface.getBoundingClientRect();
    const a = sheet.pdfViewport.convertToPdfPoint(
      Math.min(...rects.map((rect) => rect.left)) - edge.left,
      Math.min(...rects.map((rect) => rect.top)) - edge.top,
    );
    const b = sheet.pdfViewport.convertToPdfPoint(
      Math.max(...rects.map((rect) => rect.right)) - edge.left,
      Math.max(...rects.map((rect) => rect.bottom)) - edge.top,
    );
    return { model, box: [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1])] };
  }

  let menuTextBox;
  function replaceSelectedText() {
    const target = selectedTextBox() || menuTextBox;
    menuTextBox = null;
    window.getSelection()?.removeAllRanges();
    void work(async () => {
      const replacement = await dialog("Yazıyı değiştir", (body) => {
        element("p", body, { textContent: "Seçili bölge beyaz zeminle yeniden çizilir. Çıktı, sayfa görüntülerinden oluşan ayrı bir PDF olur." });
        if (!target) element("p", body, { textContent: "Yeni yazıyı girdikten sonra, eski yazının tamamını çevreleyecek bir kutu çiz." });
        const field = inputField(body, "Yeni yazı", { type: "text", required: true, maxLength: 160 });
        return () => field.value.trim();
      }, target ? "Alanı işaretle" : "Alanı çiz");
      if (!replacement) return;
      if (target) markRedaction(target.model, target.box, replacement);
      else setPlacement({ type: "redact", replacement });
    });
  }

  async function previewRedactions() {
    const marks = activeRedactions();
    if (!marks.length) throw Error("Önce kaldırılacak bir alan seç.");
    const agreed = await dialog("Sansürlü PDF kopyası", (body) => {
      element("p", body, { textContent: "Belgenin tamamı sayfa görüntülerinden yeniden oluşturulur. İşaretli pikseller silinir. Metin seçimi, formlar, bağlantılar, ekler ve imzalar kopyaya aktarılmaz. Kaynak belge korunur." });
      element("p", body, { textContent: `${marks.length} işaret işlenecek. Önizleme açılınca kaydedebilirsin.` });
      return () => true;
    }, "Güvenli kopya oluştur");
    if (!agreed) return;
    const candidate = await prepare("redact", { redactions: marks }, pages, null, true);
    if (await confirmCandidate(candidate, base + "-guvenli-kopya.pdf")) {
      changeRedactions([]);
      status.textContent = "Önizlenen PDF kaydedildi.";
    }
  }

  async function placeBox(model, box, tool) {
    if (tool.type === "crop") {
      changePages((p) => ({ ...p, crop: box }), [model]);
    } else if (tool.type === "redact") {
      markRedaction(model, box, tool.replacement);
    } else
      changePages(
        (p) => ({
          ...p,
          annotations: [
            ...p.annotations,
            { id: fresh(), type: "highlight", box, color: "#ffe355" },
          ],
        }),
        [model],
      );
  }

  on(viewport, "pointerdown", (event) => {
    menuTextBox = null;
    if (busy || event.button !== 0 || !currentViewport) return;
    const surface = event.target.closest(".pdf-surface");
    if (!surface || surface.closest(".pdf-stage").dataset.pageId !== activeId)
      return;
    const model = active(),
      vp = currentViewport,
      rect = surface.getBoundingClientRect();
    const point = (e) => [
      Math.max(0, Math.min(vp.width, e.clientX - rect.left)),
      Math.max(0, Math.min(vp.height, e.clientY - rect.top)),
    ];
    const initial = point(event);
    const asPdf = (p) => vp.convertToPdfPoint(...p);
    const item = model.annotations.find(
      (a) =>
        a.id === event.target.closest("[data-annotation]")?.dataset.annotation,
    );
    const tool = placement;
    if (!tool && !item) return;
    event.preventDefault();
    if (item && !tool) {
      editing = item;
      surface.querySelector(".pdf-added-item.editing")?.classList.remove("editing");
      const node = event.target.closest("[data-annotation]");
      node.classList.add("editing");
      updateStatus();
      status.textContent = "Sürükle · çift tık veya F2 düzenle · Delete kaldır";
      const start = asPdf(initial);
      const abort = new AbortController();
      let moved = false;
      on(
        window,
        "pointermove",
        (e) => {
          if (e.pointerId !== event.pointerId) return;
          const p = point(e);
          if (!moved && Math.hypot(p[0] - initial[0], p[1] - initial[1]) > 3) {
            moved = true;
            surface.setPointerCapture(e.pointerId);
          }
          if (moved)
            node.style.translate =
              p[0] - initial[0] + "px " + (p[1] - initial[1]) + "px";
        },
        { signal: abort.signal },
      );
      window.addEventListener(
        "pointerup",
        (e) => {
          abort.abort();
          if (!moved) return;
          const end = asPdf(point(e)),
            dx = end[0] - start[0],
            dy = end[1] - start[1];
          const replacement =
            item.type === "ink"
              ? {
                  ...item,
                  points: item.points.map(([x, y]) => [x + dx, y + dy]),
                }
              : item.type === "highlight"
                ? {
                    ...item,
                    box: item.box.map((v, i) => v + (i % 2 ? dy : dx)),
                  }
                : { ...item, x: item.x + dx, y: item.y + dy };
          updateItem(model, item, replacement);
        },
        { once: true, signal: abort.signal },
      );
      window.addEventListener(
        "pointercancel",
        () => {
          node.style.translate = "";
          abort.abort();
        },
        { once: true, signal: abort.signal },
      );
      return;
    }
    if (["text", "note", "image"].includes(tool.type)) {
      const [x, y] = asPdf(initial);
      clearPlacement();
      changePages(
        (p) => ({
          ...p,
          annotations: [
            ...p.annotations,
            { ...tool, id: fresh(), x, y, angle: vp.rotation },
          ],
        }),
        [model],
      );
      return;
    }
    const marker = element("div", surface, { className: "pdf-gesture" });
    const drawn = [asPdf(initial)];
    surface.setPointerCapture(event.pointerId);
    const controller = new AbortController();
    const clear = () => {
      marker.remove();
      clearPlacement();
      controller.abort();
    };
    surface.addEventListener(
      "pointermove",
      (e) => {
        const p = point(e);
        if (tool.type === "ink" && drawn.length < 4000) {
          drawn.push(asPdf(p));
          const dot = element("i", marker);
          dot.style.left = p[0] + "px";
          dot.style.top = p[1] + "px";
        } else if (tool.type !== "ink")
          Object.assign(marker.style, {
            left: Math.min(initial[0], p[0]) + "px",
            top: Math.min(initial[1], p[1]) + "px",
            width: Math.abs(initial[0] - p[0]) + "px",
            height: Math.abs(initial[1] - p[1]) + "px",
            border: "1px dashed #275caa",
            background: "#6291da55",
          });
      },
      { signal: controller.signal },
    );
    surface.addEventListener("pointercancel", clear, {
      once: true,
      signal: controller.signal,
    });
    surface.addEventListener(
      "pointerup",
      (e) => {
        const p = point(e);
        clear();
        if (tool.type === "ink") {
          if (drawn.length < 2) return;
          changePages(
            (page) => ({
              ...page,
              annotations: [
                ...page.annotations,
                { id: fresh(), type: "ink", points: drawn, color: "#17366a" },
              ],
            }),
            [model],
          );
        } else if (
          Math.abs(p[0] - initial[0]) >= 4 &&
          Math.abs(p[1] - initial[1]) >= 4
        ) {
          const a = asPdf(initial),
            b = asPdf(p);
          const box = [
            Math.min(a[0], b[0]),
            Math.min(a[1], b[1]),
            Math.max(a[0], b[0]),
            Math.max(a[1], b[1]),
          ];
          void placeBox(model, box, tool).catch(report);
        }
      },
      { once: true, signal: controller.signal },
    );
  });
  function editItem(model, item) {
    if (!item || busy) return;
    void work(async () => {
      if (item.type === "image") {
        const dimensions = await dialog("Görsel boyutu", (body) => {
          const width = inputField(body, "Genişlik (pt)", {
            type: "number",
            min: 1,
            max: 10000,
            step: "any",
            value: item.width,
          });
          const height = inputField(body, "Yükseklik (pt)", {
            type: "number",
            min: 1,
            max: 10000,
            step: "any",
            value: item.height,
          });
          return () => ({
            width: Number(width.value),
            height: Number(height.value),
          });
        });
        if (dimensions) updateItem(model, item, { ...item, ...dimensions });
      } else if (item.text) {
        const text = await textDialog(item);
        if (text) updateItem(model, item, { ...item, ...text });
      }
    });
  }
  on(viewport, "dblclick", (event) => {
    const model = active();
    const id = event.target.closest("[data-annotation]")?.dataset.annotation;
    if (model && id) editItem(model, model.annotations.find((item) => item.id === id));
  });
  async function fillForms() {
    const fields = await documents.get(0).doc.getFieldObjects();
    const supported = [];
    for (const [key, items] of pdfEntries(fields)) {
      const widget = items.find((field) =>
        field.editable !== false && !field.hidden && !field.password &&
        !field.multipleSelection &&
        ["text", "checkbox", "radiobutton", "combobox", "listbox"].includes(field.type),
      );
      if (widget) supported.push([key, widget, items]);
    }
    if (!supported.length)
      throw Error("Bu belgede desteklenen doldurulabilir alan bulunamadı.");
    const values = await dialog("PDF formunu doldur", (body) => {
      const controls = supported.map(([key, field, items]) => {
        const existing = Object.hasOwn(forms, key) ? forms[key] : field.value ?? "";
        const options = field.items || field.options || items.flatMap(
          (item) => item.exportValues || item.exportValue || [],
        );
        let control;
        if (field.type === "checkbox")
          control = inputField(body, key, {
            type: "checkbox",
            checked: !!existing && existing !== "Off",
          });
        else if (Array.isArray(options) && options.length)
          control = selectionField(
            body,
            key,
            options.map((v) =>
              typeof v === "string" ? [v, v] : [v.exportValue, v.displayValue],
            ),
            String(existing),
          );
        else {
          const label = element("label", body, { textContent: key });
          control = element(field.multiline ? "textarea" : "input", label, {
            value: String(existing),
          });
          if (field.charLimit > 0) control.maxLength = field.charLimit;
        }
        return [key, control, control.type === "checkbox" ? control.checked : control.value];
      });
      return () => {
        const updated = [];
        for (const [key, control, original] of controls) {
          const value = control.type === "checkbox" ? control.checked : control.value;
          if (value !== original) updated.push([key, value]);
        }
        return { ...forms, ...Object.fromEntries(updated) };
      };
    });
    if (values) change(pages, activeId, selected, values);
  }

  function zoomTo(value, event) {
    const outer = viewport.getBoundingClientRect();
    const x = event?.clientX ?? outer.left + outer.width / 2;
    const y = event?.clientY ?? outer.top + outer.height / 2;
    const underCursor = document.elementFromPoint(x, y)?.closest(".pdf-stage");
    const sheet = viewport.contains(underCursor)
      ? underCursor
      : viewport.querySelector(`[data-page-id="${activeId}"]`);
    if (sheet?.pdfViewport) {
      const rect = sheet.firstElementChild.getBoundingClientRect();
      zoomAnchor = {
        id: sheet.dataset.pageId,
        x,
        y,
        point: sheet.pdfViewport.convertToPdfPoint(x - rect.left, y - rect.top),
      };
    }
    zoom =
      typeof value === "number" ? Math.max(0.2, Math.min(5, value)) : value;
    renderView();
  }
  on(
    viewport,
    "wheel",
    (event) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      zoomTo(
        (typeof zoom === "number" ? zoom : zoomScale) *
          (event.deltaY < 0 ? 1.15 : 1 / 1.15),
        event,
      );
    },
    { passive: false },
  );
  on(viewport, "scroll", () => {
    if (displayMode !== "continuous" || scrollToken) return;
    scrollToken = requestAnimationFrame(() => {
      scrollToken = null;
      const r = viewport.getBoundingClientRect();
      const hit = document
        .elementsFromPoint(r.left + r.width / 2, r.top + r.height / 2)
        .map((e) => e.closest(".pdf-stage"))
        .find((el) => el && viewport.contains(el));
      if (hit && hit.dataset.pageId !== activeId) {
        activeId = hit.dataset.pageId;
        syncActiveSheet(hit);
        syncCards();
      }
    });
  });
  pageNumber.onchange = () => {
    const page = pages[Number(pageNumber.value) - 1];
    if (page) activate(page.id);
    else updateStatus();
  };
  async function runFind(step = 1) {
    const query = find.value.trim().toLocaleLowerCase("tr");
    if (!query) return;
    if (find.dataset.query !== query || !searchHits.length) {
      searchHits = [];
      searchIndex = -1;
      for (const model of pages) {
        if (disposed || find.value.trim().toLocaleLowerCase("tr") !== query)
          return;
        const { page } = await pageInfo(model);
        const text = page
          ? (await page.getTextContent()).items
              .map((i) => i.str || "")
              .join(" ")
          : "";
        if (
          (text + " " + model.annotations.map((a) => a.text || "").join(" "))
            .toLocaleLowerCase("tr")
            .includes(query)
        )
          searchHits.push(model.id);
      }
      find.dataset.query = query;
    }
    if (searchHits.length) {
      searchIndex = searchIndex < 0
        ? (step < 0 ? searchHits.length - 1 : 0)
        : (searchIndex + step + searchHits.length) % searchHits.length;
      activate(searchHits[searchIndex]);
    }
    findbar.querySelector("[role=status]").textContent = searchHits.length
      ? `${searchIndex + 1} / ${searchHits.length} eşleşen sayfa`
      : "Eşleşme bulunamadı.";
  }
  let pendingFind = Promise.resolve();
  function navigateFind(step) {
    pendingFind = pendingFind.then(() => runFind(step)).catch(report);
  }
  on(findbar, "keydown", (event) => {
    if (["ArrowUp", "ArrowDown"].includes(event.key) || (event.key === "Enter" && event.target === find)) {
      event.preventDefault();
      navigateFind(event.key === "ArrowUp" || (event.key === "Enter" && event.shiftKey) ? -1 : 1);
    }
    if (event.key === "Escape") {
      event.preventDefault();
      findbar.hidden = true;
      root.focus();
    }
  });
  find.oninput = () => {
    searchHits = [];
  };
  function showFind() {
    findbar.hidden = false;
    find.focus();
    find.select();
  }

  const commands = {
    repair: () => work(async () => {
      if (activeRedactions().length) throw Error("Önce güvenli kopyayı oluştur veya işaretleri temizle.");
      const approved = await dialog("Çapraz başvuru onarımı", (body) => {
        element("p", body, { textContent: "Kaynak PDF’nin çapraz başvuru tablosu onarılır. Sayfa sayısı, metin ve görünüm eşleşirse ayrı bir kopya kaydedilir." });
        return () => true;
      }, "Onarılmış kopya oluştur");
      if (!approved) return;
      await requirePackage("qpdf");
      const destination = await destinationFor(base + "-onarilmis.pdf");
      const [result] = await waitJobs(await api.submit({
        operation: "pdf.repair", ids: [entry.id], options: { revision: draftRevision }, destination,
      }), "PDF doğrulanıyor");
      status.textContent = result.warnings?.[0] || "Onarılmış PDF kaydedildi.";
    }),
    open: () =>
      work(async () => {
        const files = await api.selectFiles({ folderId: entry.parentId });
        await services.openPdfFiles?.(files.filter((f) => f.ext === "pdf"));
      }),
    overwrite: () => work(() => save()),
    save: () => work(() => save(true)),
    export: () =>
      work(async () => {
        const result = await prepare("save", {}, pages, null, true);
        try {
          if (
            await api.savePdfCandidate(result.id, { name: base + ".pdf" }, true)
          )
            status.textContent = "PDF diske aktarıldı.";
        } finally {
          await api.releasePdfCandidate(result.id);
        }
      }),
    print: () =>
      work(async () => {
        const scope = await dialog("PDF’yi yazdır", (body) => {
          const field = scopeField(body);
          return () => field.value;
        }, "Yazdırmaya hazırla");
        if (!scope) return;
        const result = await prepare("save", { flatten: true }, fromScope(scope), null, true);
        let task, print;
        try {
          if (document.querySelector(".pdf-print-stack"))
            throw Error("Bir PDF zaten yazdırılıyor.");
          task = pdfjs.getDocument({
            url: result.previewURL,
            isEvalSupported: false,
          });
          print = element("div", document.body, {
            className: "pdf-print-stack",
          });
          const doc = await task.promise;
          const pixelsPerPage = 48_000_000 / doc.numPages;
          for (let i = 1; i <= doc.numPages && !cancelled; i++) {
            const page = await doc.getPage(i);
            const original = page.getViewport({ scale: 1 });
            const scale = Math.min(2, 1800 / Math.max(original.width, original.height),
              Math.sqrt(pixelsPerPage / (original.width * original.height)));
            if (scale < 0.75) throw Error("Yazdırmak için daha az sayfa seç veya belgeyi diske aktar.");
            const vp = page.getViewport({ scale });
            const canvas = element("canvas", print, {
              width: Math.ceil(vp.width),
              height: Math.ceil(vp.height),
            });
            await page.render({
              canvasContext: canvas.getContext("2d"),
              viewport: vp,
            }).promise;
            page.cleanup();
            status.textContent = `Yazdırma hazırlanıyor · ${i}/${doc.numPages}`;
          }
          if (!cancelled) {
            const sent = await api.printPdfCandidate(result.id);
            status.textContent = sent
              ? "PDF yazıcıya gönderildi."
              : "Yazdırma iptal edildi.";
          }
        } finally {
          print?.remove();
          await task?.destroy().catch(() => {});
          await api.releasePdfCandidate(result.id);
        }
      }),
    undo,
    redo,
    "edit-item": () => editItem(active(), editing),
    find: showFind,
    "redaction-mark": () => setPlacement({ type: "redact" }),
    "redaction-replace": replaceSelectedText,
    "redaction-preview": () => work(previewRedactions),
    "redaction-clear": () => {
      if (redactionMarks.length) changeRedactions([]);
      status.textContent = "Sansür işaretleri temizlendi.";
    },
    "find-prev": () => navigateFind(-1),
    "find-next": () => navigateFind(1),
    insert: () =>
      work(async () =>
        importPages(
          await api.selectFiles({ folderId: entry.parentId }),
          pageIndex() + 1,
        ),
      ),
    scan: () =>
      work(async () => {
        const files = (
          await api.selectFiles({ folderId: entry.parentId })
        ).filter((f) => f.isImage);
        if (files.length) await importPages(files, pageIndex() + 1, true);
      }),
    "split-scan": () => work(splitScan),
    merge: () =>
      work(async () =>
        importPages(
          await api.selectFiles({ folderId: entry.parentId }),
          pages.length,
        ),
      ),
    rotate: () =>
      changePages((p) => ({ ...p, rotation: (p.rotation + 90) % 360 })),
    "rotate-left": () =>
      changePages((p) => ({ ...p, rotation: (p.rotation + 270) % 360 })),
    delete: () => removePages(),
    duplicate: () => {
      const ids = new Set(targets().map((p) => p.id));
      change(
        pages.flatMap((p) =>
          ids.has(p.id) ? [p, { ...structuredClone(p), id: fresh() }] : [p],
        ),
      );
    },
    blank: () => {
      const p = { ...newPage(null, 0), width: a4[0], height: a4[1] };
      const next = [...pages];
      next.splice(pageIndex() + 1, 0, p);
      change(next, p.id, new Set([p.id]));
    },
    crop: () => setPlacement({ type: "crop" }),
    "reset-crop": () => changePages((p) => ({ ...p, crop: undefined })),
    paper: () =>
      work(async () => {
        const size = await dialog("Sayfa boyutunu eşitle", (body) => {
          const field = selectionField(body, "Ölçü", [
            ["a4", "A4"],
            ["a5", "A5"],
            ["letter", "Letter"],
          ]);
          const orientation = selectionField(body, "Yön", [
            ["portrait", "Dikey"],
            ["landscape", "Yatay"],
          ]);
          return () => {
            const dimensions = { a4, a5: [419.53, 595.28], letter: [612, 792] }[
              field.value
            ];
            return orientation.value === "landscape"
              ? [...dimensions].reverse()
              : dimensions;
          };
        });
        if (size)
          changePages((p) => ({
            ...p,
            paper: true,
            width: size[0],
            height: size[1],
          }));
      }),
    extract: () =>
      work(async () => {
        const list = targets();
        await prepare(
          "save",
          {},
          list,
          await destinationFor(base + "-secili.pdf"),
        );
        status.textContent = list.length + " sayfa yeni PDF’ye çıkarıldı.";
      }),
    split: () => work(() => output("split")),
    "add-text": () =>
      work(async () => {
        const value = await textDialog();
        if (value) setPlacement({ type: "text", ...value });
      }),
    note: () =>
      work(async () => {
        const value = await textDialog({ type: "note", size: 13 });
        if (value) setPlacement({ type: "note", ...value });
      }),
    "add-stamp": () => work(stamp),
    ink: () => setPlacement({ type: "ink" }),
    highlight: () => {
      const text = window.getSelection();
      const surface = viewport.querySelector(
        '.pdf-stage[data-page-id="' + activeId + '"] .pdf-surface',
      );
      if (
        !currentViewport ||
        !surface ||
        !text?.rangeCount ||
        text.isCollapsed ||
        !surface.contains(text.anchorNode) ||
        !surface.contains(text.focusNode)
      ) {
        setPlacement({ type: "highlight" });
        return;
      }
      const edge = surface.getBoundingClientRect();
      const annotations = [...text.getRangeAt(0).getClientRects()]
        .filter((rect) => rect.width > 1 && rect.height > 1)
        .slice(0, 500)
        .map((rect) => {
          const a = currentViewport.convertToPdfPoint(
            rect.left - edge.left,
            rect.top - edge.top,
          );
          const b = currentViewport.convertToPdfPoint(
            rect.right - edge.left,
            rect.bottom - edge.top,
          );
          return {
            id: fresh(),
            type: "highlight",
            color: "#ffe355",
            box: [
              Math.min(a[0], b[0]),
              Math.min(a[1], b[1]),
              Math.max(a[0], b[0]),
              Math.max(a[1], b[1]),
            ],
          };
        });
      text.removeAllRanges();
      changePages(
        (p) => ({ ...p, annotations: [...p.annotations, ...annotations] }),
        [active()],
      );
    },
    watermark: () =>
      work(async () => {
        const value = await textDialog({
          size: 32,
          color: "#7890aa",
          align: "center",
        });
        if (!value) return;
        const ids = new Set(targets().map((p) => p.id));
        change(
          await Promise.all(
            pages.map(async (p) => {
              if (!ids.has(p.id)) return p;
              const { vp } = await pageInfo(p);
              const [x, y] = vp.convertToPdfPoint(vp.width / 2, vp.height / 2);
              return {
                ...p,
                annotations: [
                  ...p.annotations,
                  {
                    ...value,
                    id: fresh(),
                    type: "text",
                    x,
                    y,
                    angle: vp.rotation,
                  },
                ],
              };
            }),
          ),
        );
      }),
    numbering: () =>
      work(async () => {
        const ids = new Set(targets().map((p) => p.id));
        change(
          await Promise.all(
            pages.map(async (p, index) => {
              if (!ids.has(p.id)) return p;
              const { vp } = await pageInfo(p);
              const [x, y] = vp.convertToPdfPoint(vp.width / 2, vp.height - 20);
              return {
                ...p,
                annotations: [
                  ...p.annotations,
                  {
                    id: fresh(),
                    type: "text",
                    x,
                    y,
                    angle: vp.rotation,
                    text: String(index + 1),
                    color: "#222222",
                    size: 10,
                    align: "center",
                  },
                ],
              };
            }),
          ),
        );
      }),
    form: () => work(fillForms),
    flatten: () =>
      work(async () => {
        await prepare(
          "save",
          { flatten: true },
          pages,
          await destinationFor(base + "-gonderim.pdf"),
        );
        status.textContent = "Gönderim kopyası kaydedildi.";
      }),
    ocr: () => work(() => output("ocr")),
    "export-png": () => work(() => output("png")),
    "export-jpg": () => work(() => output("jpg")),
    "extract-text": () => work(() => output("txt")),
    images: () => work(() => output("images")),
    compress: () => work(() => output("compress")),
    privacy: () => work(() => output("privacy")),
    "document-info": () =>
      work(async () => {
        const doc = documents.get(0).doc;
        const { info, metadata } = await doc.getMetadata();
        const attachments = pdfEntries(await doc.getAttachments());
        await dialog(
          "PDF belge bilgileri",
          (body) => {
            for (const [key, value] of Object.entries(info || {}))
              if (["string", "number", "boolean"].includes(typeof value))
                element("div", body, { textContent: key + " · " + value });
            element("p", body, {
              textContent: "Ekler · " + attachments.length,
            });
            for (const [, item] of attachments)
              element("div", body, { textContent: item.filename });
            if (metadata)
              element("p", body, { textContent: "XMP belge bilgisi mevcut." });
            return () => true;
          },
          "Kapat",
        );
      }),
    protect: () => work(() => output("protect")),
    submitReady: () =>
      work(async () =>
        beginSubmission(await api.selectFiles({ folderId: entry.parentId })),
      ),
    "finish-submission": () => work(() => output("compress", true)),
    batch: () => work(() => batchPdf()),
    "batch-retry": () =>
      work(async () => {
        if (batchRetry)
          await batchPdf(
            batchRetry.ids,
            batchRetry.settings.action,
            batchRetry.settings,
          );
        else status.textContent = "Yeniden denenecek dosya yok.";
      }),
    compare: () =>
      work(async () => {
        const [other] = await api.selectFiles({ folderId: entry.parentId });
        if (!other) return;
        if (other.ext !== "pdf") throw Error("Karşılaştırmak için PDF seç.");
        const result = await prepare("save", {}, pages, null, true);
        try {
          await dialog(
            "PDF belgelerini karşılaştır",
            (body) => {
              const panel = element("div", body, { className: "pdf-compare" });
              void previewPair(panel, result.previewURL, other.url).catch(
                report,
              );
              return () => true;
            },
            "Kapat",
          );
        } finally {
          await api.releasePdfCandidate(result.id);
        }
      }),
    "zoom-in": () => zoomTo(zoomScale * 1.2),
    "zoom-out": () => zoomTo(zoomScale / 1.2),
    "zoom-fit": () => zoomTo("page"),
    "zoom-width": () => zoomTo("width"),
    "zoom-100": () => zoomTo(1),
    continuous: () => {
      displayMode = displayMode === "single" ? "continuous" : "single";
      renderView();
    },
  };
  const menus = [
    [
      "Dosya",
      [
        ["open", "PDF aç"],
        ["overwrite", "Kaydet"],
        ["save", "Farklı kaydet"],
        ["export", "Diske aktar"],
        ["print", "Yazdır"],
        ["protect", "Parolalı kopya"],
        ["privacy", "Belge bilgilerini temizle"],
        ["document-info", "Belge bilgileri ve ekler"],
        ["repair", "PDF’yi onar"],
      ],
    ],
    [
      "Düzen",
      [
        ["undo", "Geri al"],
        ["redo", "Yinele"],
        ["find", "Belgede bul"],
        ["edit-item", "Seçili öğeyi düzenle"],
        ["redaction-mark", "Kalıcı sansür alanı seç"],
        ["redaction-replace", "Yazıyı değiştir"],
        ["redaction-preview", "Sansürlü kopyayı kaydet"],
        ["redaction-clear", "Sansür işaretlerini temizle"],
      ],
    ],
    [
      "Sayfalar",
      [
        ["insert", "Belgeden sayfa ekle"],
        ["merge", "Sona belge ekle"],
        ["scan", "Fotoğrafı düzelt ve ekle"],
        ["split-scan", "Çift taramayı ikiye böl"],
        ["blank", "Boş sayfa"],
        ["duplicate", "Seçilenleri çoğalt"],
        ["rotate", "Sağa döndür"],
        ["rotate-left", "Sola döndür"],
        ["delete", "Seçilenleri sil"],
        ["crop", "Sayfayı kırp"],
        ["reset-crop", "Kırpmayı sıfırla"],
        ["paper", "Sayfa boyutunu eşitle"],
        ["extract", "Seçilenlerden PDF oluştur"],
        ["split", "Ayrı PDF’lere böl"],
      ],
    ],
    [
      "Ekle",
      [
        ["add-text", "Yazı ekle"],
        ["add-stamp", "Görsel / imza ekle"],
        ["ink", "Çiz / imzala"],
        ["highlight", "Alanı vurgula"],
        ["note", "Not ekle"],
        ["watermark", "Filigran"],
        ["numbering", "Sayfa numarası"],
        ["form", "Formu doldur"],
        ["flatten", "Formu sabitleyerek kaydet"],
      ],
    ],
    [
      "Dönüştür",
      [
        ["export-png", "Sayfaları PNG olarak kaydet"],
        ["export-jpg", "Sayfaları JPG olarak kaydet"],
        ["extract-text", "Metni TXT olarak çıkar"],
        ["ocr", "Metni tanı (OCR)"],
        ["images", "Gömülü görselleri çıkar"],
        ["compress", "PDF sıkıştır"],
        ["submitReady", "Gönderime hazırla"],
        ["batch", "PDF’leri toplu işle"],
        ["batch-retry", "Başarısızları yeniden dene"],
      ],
    ],
    [
      "Görünüm",
      [
        ["zoom-fit", "Sayfaya sığdır"],
        ["zoom-width", "Genişliğe sığdır"],
        ["zoom-100", "Gerçek boyut (%100)"],
        ["continuous", "Tek sayfa / sürekli kaydırma"],
        ["compare", "İki PDF’yi karşılaştır"],
      ],
    ],
  ];
  function execute(id) {
    closeMenu();
    if (busy || (!pages.length && !["insert", "submitReady", "repair"].includes(id))) return;
    try {
      void commands[id]?.();
    } catch (error) {
      report(error);
    }
  }
  const menuButtons = [],
    menuPanels = [];
  const menuIcons = {
    open: "📁", overwrite: "💾", save: "▣", export: "↗", print: "▤",
    protect: "🔒", repair: "⚒", undo: "↶", redo: "↷", find: "⌕",
    "edit-item": "✎", "redaction-mark": "■", "redaction-replace": "✎",
    "redaction-preview": "▣", insert: "＋", blank: "□", delete: "×",
    rotate: "↻", "rotate-left": "↺", crop: "◩", "add-text": "A",
    "add-stamp": "▧", ink: "✎",
    compress: "⇥", ocr: "⌕", "zoom-fit": "▣", "zoom-width": "↔",
  };
  const menuKeys = {
    overwrite: "Ctrl+S", save: "Ctrl+Shift+S", find: "Ctrl+F",
    undo: "Ctrl+Z", redo: "Ctrl+Y", "edit-item": "F2",
  };
  const menuBreaks = new Set([
    "protect", "repair", "redaction-mark", "duplicate", "extract",
    "watermark", "ocr", "compress", "compare",
  ]);
  on(menubar, "pointerdown", () => {
    menuTextBox = selectedTextBox() || menuTextBox;
  });
  function closeMenu(restore = false) {
    const current = menuIndex;
    menuIndex = -1;
    for (const b of menuButtons) b.setAttribute("aria-expanded", "false");
    for (const panel of menuPanels) panel.hidden = true;
    if (restore && current >= 0) menuButtons[current].focus();
  }
  function openMenu(index, keyboard = false) {
    closeMenu();
    menuIndex = index;
    menuButtons[index].setAttribute("aria-expanded", "true");
    const panel = menuPanels[index];
    for (const item of panel.querySelectorAll("button")) {
      const action = item.dataset.act;
      item.disabled = action === "undo" ? !past.length
        : action === "redo" ? !future.length
          : action === "edit-item" ? !editing || !["text", "note", "image"].includes(editing.type)
            : ["redaction-preview", "redaction-clear"].includes(action) && !activeRedactions().length;
    }
    panel.hidden = false;
    const bounds = root.getBoundingClientRect();
    const anchor = panel.parentElement.getBoundingClientRect();
    panel.style.maxWidth = Math.max(1, bounds.width - 8) + "px";
    panel.style.left = Math.max(bounds.left + 4 - anchor.left,
      Math.min(0, bounds.right - 4 - anchor.left - panel.offsetWidth)) + "px";
    if (keyboard) panel.querySelector("button:not(:disabled)")?.focus();
  }
  for (const [index, [name, items]] of menus.entries()) {
    const menu = element("div", menubar, { className: "pdf-menu-wrap" });
    const title = button(menu, name, "", () =>
      menuIndex === index ? closeMenu() : openMenu(index),
    );
    title.setAttribute("role", "menuitem");
    title.setAttribute("aria-haspopup", "menu");
    title.setAttribute("aria-expanded", "false");
    title.onpointerenter = () => {
      if (menuIndex >= 0 && menuIndex !== index) openMenu(index);
    };
    menuButtons.push(title);
    const panel = element("div", menu, {
      className: "pdf-menu-panel",
      hidden: true,
    });
    panel.setAttribute("role", "menu");
    menuPanels.push(panel);
    for (const [id, label] of items) {
      if (menuBreaks.has(id)) element("hr", panel);
      const item = button(panel, "", id, () => execute(id));
      item.setAttribute("role", "menuitem");
      const icon = element("span", item, { className: "menu-icon", textContent: menuIcons[id] || "" });
      icon.setAttribute("aria-hidden", "true");
      element("span", item, { textContent: label });
      if (menuKeys[id]) {
        const key = element("span", item, { className: "menu-shortcut", textContent: menuKeys[id] });
        key.setAttribute("aria-hidden", "true");
      }
    }
  }
  on(menubar, "keydown", (event) => {
    if (event.key === "Escape") {
      event.stopPropagation();
      event.preventDefault();
      closeMenu(true);
      return;
    }
    if (["ArrowLeft", "ArrowRight"].includes(event.key)) {
      const index =
        menuIndex < 0 ? menuButtons.indexOf(document.activeElement) : menuIndex;
      const next =
        (index + (event.key === "ArrowLeft" ? -1 : 1) + menus.length) %
        menus.length;
      event.preventDefault();
      if (menuIndex < 0) menuButtons[next].focus();
      else openMenu(next, true);
    } else if (["ArrowDown", "ArrowUp"].includes(event.key)) {
      event.preventDefault();
      if (menuIndex < 0)
        openMenu(
          Math.max(0, menuButtons.indexOf(document.activeElement)),
          true,
        );
      else {
        const items = [...menuPanels[menuIndex].querySelectorAll("button:not(:disabled)")];
        if (!items.length) return;
        const index = items.indexOf(document.activeElement);
        const up = event.key === "ArrowUp";
        const next = index < 0 ? (up ? items.length - 1 : 0) :
          (index + (up ? -1 : 1) + items.length) % items.length;
        items[next].focus();
      }
    }
  });
  on(document, "pointerdown", (event) => {
    if (!menubar.contains(event.target)) closeMenu();
  });
  for (const el of root.querySelectorAll(
    ".xp-pdf-toolbar [data-act],.pdf-findbar [data-act]",
  ))
    el.onclick = () => execute(el.dataset.act);
  on(
    window,
    "keydown",
    (event) => {
      const win = host.closest(".xp-window");
      if (
        win?.hidden ||
        (win && !win.classList.contains("active")) ||
        pendingDialog ||
        event.defaultPrevented
      )
        return;
      if (
        event.target.closest?.("input,textarea,select,[contenteditable=true]")
      )
        return;
      const mod = event.ctrlKey || event.metaKey,
        key = event.key.toLowerCase();
      const command = mod
        ? {
            s: event.shiftKey ? "save" : "overwrite",
            z: event.shiftKey ? "redo" : "undo",
            y: "redo",
            f: "find",
            "+": "zoom-in",
            "=": "zoom-in",
            "-": "zoom-out",
            0: "zoom-fit",
          }[key]
        : null;
      if (command) {
        event.preventDefault();
        event.stopImmediatePropagation();
        execute(command);
      } else if (event.key === "Escape") {
        clearPlacement();
        closeMenu();
        findbar.hidden = true;
      } else if (event.key === "F2" && editing && !busy) {
        event.preventDefault();
        event.stopImmediatePropagation();
        execute("edit-item");
      } else if (event.key === "Delete" && editing && !busy) {
        event.preventDefault();
        event.stopImmediatePropagation();
        updateItem(active(), editing, null);
        editing = null;
      } else if (thumbs.contains(document.activeElement) && !busy) {
        if (mod && key === "a") {
          event.preventDefault();
          event.stopImmediatePropagation();
          selected = new Set(pages.map((p) => p.id));
          syncCards();
        } else if (event.key === "Delete") {
          event.preventDefault();
          event.stopImmediatePropagation();
          execute("delete");
        } else if (
          ["ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)
        ) {
          event.preventDefault();
          const next =
            event.key === "Home"
              ? 0
              : event.key === "End"
                ? pages.length - 1
                : Math.max(
                    0,
                    Math.min(
                      pages.length - 1,
                      pageIndex() + (event.key === "ArrowDown" ? 1 : -1),
                    ),
                  );
          activate(pages[next].id, { range: event.shiftKey });
        }
      }
    },
    { capture: true },
  );
  on(host, "cxp:pdf-command", ({ detail }) => {
    if (detail?.action === "batch")
      void work(() => batchPdf(detail.ids, detail.output));
    else if (["submitReady", "startSubmission"].includes(detail?.action) && detail.ids?.length)
      void work(async () => {
        const state = await api.state();
        await beginSubmission(
          detail.ids
            .map((id) => state.entries.find((e) => e.id === id))
            .filter(Boolean),
        );
      });
    else if (detail?.ids?.length)
      void work(async () => {
        const state = await api.state();
        await importPages(
          detail.ids
            .map((id) => state.entries.find((e) => e.id === id))
            .filter(Boolean),
          pages.length,
        );
      });
    else execute(detail?.action);
  });

  async function loadEditor() {
    const index = await openSource(entry);
    pages = Array.from({ length: documents.get(index).doc.numPages }, (_, i) =>
      newPage(index, i),
    );
    activeId = anchor = pages[0].id;
    selected.add(activeId);
    const recovered = await api.readPdfDraft(entry.id).catch(() => null);
    if (recovered?.baseToken && recovered.revision !== entry.revision) {
      recoverAsCopy = !!(await dialog(
        "Önceki PDF taslağı",
        (body) => {
          element("p", body, {
            textContent:
              "PDF değişmiş. Önceki taslağı yeni bir kopya olarak kurtarabilirsin.",
          });
          return () => true;
        },
        "Taslağı kopya olarak aç",
      ));
    }
    if (recovered && (recovered.revision === entry.revision || recoverAsCopy)) {
      try {
        const available = (await api.state()).entries;
        const indexMap = [0];
        for (const source of recovered.sources.slice(1)) {
          const file = available.find(
            (item) =>
              item.id === source.id && item.revision === source.revision,
          );
          if (!file)
            throw Error("Bir taslak kaynağı değişmiş veya kaldırılmış.");
          if (source.prepared || file.ext === "pdf")
            indexMap.push(await openSource(file, false, source.scan));
          else
            indexMap.push(
              sources.push({
                id: file.id,
                revision: file.revision,
                url: file.url,
                name: file.name,
              }) - 1,
            );
        }
        if (recovered.baseToken) {
          await attachBase(entry, recovered.baseToken);
          baseToken = recovered.baseToken;
        }
        pages = recovered.pages.map((page) => ({
          ...page,
          source: page.source === null ? null : indexMap[page.source],
          annotations: page.annotations.map((item) =>
            item.type === "image"
              ? { ...item, source: indexMap[item.source] }
              : item,
          ),
        }));
        forms = recovered.forms;
        redactionMarks = Array.isArray(recovered.redactions) ? recovered.redactions : [];
        activeId = anchor = pages[0].id;
        selected = new Set([activeId]);
        version = ++serial;
        if (!recovered.dirty && !recoverAsCopy) savedVersion = version;
      } catch (error) {
        recoverAsCopy = false;
        services.notify?.("PDF taslağı geri açılamadı. " + error.message);
      }
    } else if (recovered)
      services.notify?.("PDF kaynağı değiştiği için önceki taslak ayrıldı.");
    refresh();
  }

  const resize = new ResizeObserver(() => {
    if (typeof zoom !== "number" && active()) renderView();
  });
  resize.observe(viewport);
  try {
    if (submission) {
      status.textContent = "Başvuruya eklenecek dosyaları seç.";
      q("[data-act=overwrite]").textContent = "💾 PDF kopyası kaydet";
    } else if (services.pdfCommand?.action === "repair") {
      status.textContent = "Kaynak PDF yerinde korunur. Onarımı Dosya menüsünden de başlatabilirsin.";
    } else await loadEditor();
    if (services.pdfCommand)
      queueMicrotask(() =>
        host.dispatchEvent(
          new CustomEvent("cxp:pdf-command", { detail: services.pdfCommand }),
        ),
      );
  } catch (error) {
    lifetime.abort();
    resize.disconnect();
    throw error;
  }
  return () => {
    if (draftTimer) void writeDraft();
    disposed = true;
    pendingDialog?.(null);
    lifetime.abort();
    resize.disconnect();
    thumbObserver?.disconnect();
    stopRendering();
    if (scrollToken) cancelAnimationFrame(scrollToken);
    void Promise.allSettled(jobs.map((id) => api.cancel(id)));
    void Promise.allSettled(
      [...documents.values()].map(({ task }) => task.destroy()),
    );
  };
}
