import { operations, eligible } from "./shared/catalog.js";
import { createConversions } from "./conversion-ui.js";
import { chooseDestination } from "./workspace-ui.js";
import { mediaKind } from "./shared/media-formats.js";
import { formatBytes, lossyImages } from "./shared/media-profiles.js";
import { mountOutputEstimate } from "./output-estimate-ui.js";
import { localizedText, t } from "./i18n.js";
import { mountComponentGate } from "./component-ui.js";
import { translateMessage } from "./shared/ui-messages.js";
export const native = globalThis.window?.convertorDesktop || null;
export async function hydrate(record) {
  const e = {
    ...record,
    native: true,
    nativeId: record.id,
    previewImage: record.isImage,
    viewer: record.isImage ? "image-preview" : undefined,
  };
  if (record.kind === "folder")
    return {
      ...e,
      viewer: "folder",
      file: { name: e.name, size: 0, type: "inode/directory" },
    };
  if (record.kind === "studio-project") e.viewer = "studio-project";
  e.file = {
    name: e.name,
    size: e.size,
    type: e.type,
    text: () => native.readText(e.id, "utf8"),
  };
  if (
    record.isImage &&
    !record.nativeOnly &&
    !record.missing &&
    !record.changed &&
    record.size <= 30 * 1024 ** 2
  ) {
    e.image = true;
    e.viewer = "image";
  }
  if (record.nativeOnly)
    e.reason =
      "Önizleme · Tam çözünürlükte işlemler için Yerel araçlar menüsünü kullan.";
  if (record.missing)
    e.reason = "Kaynak taşınmış veya silinmiş. Dosyayı yeniden ekle.";
  if (record.changed)
    e.reason = "Kaynak değişmiş. Güvenli işlem için dosyayı yeniden ekle.";
  return e;
}
export function createNativeUI({
  manager,
  getSelection,
  notify,
  refresh,
  openQuick,
}) {
  const conversions = createConversions({
    native,
    manager,
    getSelection,
    notify,
    mountPDF: mountNativePDF,
  });
  function windowFor(id, title) {
    const { record, created } = manager.open(
      { id: "system-" + id, name: title },
      { width: 760, height: 590, localizedTitle: () => localizedText(title) },
    );
    if (created) record.content.classList.add("native-panel");
    return record;
  }
  function button(label, fn, parent) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "xp-button";
    b.textContent = label;
    b.onclick = () => Promise.resolve(fn()).catch((e) => notify(e.message));
    parent.append(b);
    return b;
  }
  function text(parent, tag, value) {
    const e = document.createElement(tag);
    e.textContent = value;
    parent.append(e);
    return e;
  }
  async function renderPackages(r) {
    const { packages: installed } = await native.state();
    if (!r.content.isConnected) return;
    r.content.replaceChildren();
    const caption = (host, tag, key) => {
      const node = text(host, tag, t(key));
      node.dataset.i18n = key;
      return node;
    };
    caption(r.content, "h2", "components");
    caption(r.content, "p", "components_intro");
    for (const included of [true, false]) {
      const group = installed.filter((pack) => !!pack.included === included);
      if (!group.length) continue;
      const list = document.createElement("section");
      list.className = "component-list";
      list.dataset.components = included ? "included" : "optional";
      caption(list, "h3", included ? "components_included" : "components_optional");
      for (const pack of group) {
        const row = document.createElement("section");
        row.className = "package-card";
        row.dataset.packageId = pack.id;
        const header = document.createElement("header");
        text(header, "h4", pack.label);
        const badge = caption(header, "small",
          pack.installed ? "component_installed" : pack.busy ? "component_installing" : "component_available",
        );
        badge.className = "component-badge";
        row.append(header);
        caption(row, "p", `component_use_${pack.id}`);
        const meta = text(row, "small", `${pack.version} · ${pack.license}`);
        if (!included) {
          for (const [key, bytes] of [
            ["component_download_size", pack.installed ? null : pack.size],
            ["component_disk_size", pack.installedSize],
          ]) {
            if (!Number.isFinite(bytes)) continue;
            meta.append(" · ");
            caption(meta, "span", key);
            meta.append(" " + formatBytes(bytes));
          }
        }
        if (!pack.installed) {
          const actions = document.createElement("div");
          const status = text(row, "p", pack.busy ? t("component_downloading") : "");
          status.setAttribute("role", "status");
          for (const [key, action] of [
            ["component_install", () => native.installPackage(pack.id)],
            ["component_local_install", () => native.importPackage(pack.id)],
          ]) {
            const b = button(t(key), async () => {
              const buttons = [...actions.querySelectorAll("button")];
              buttons.forEach((item) => (item.disabled = true));
              status.textContent = t("component_installing");
              try {
                await action();
                await renderPackages(r);
              } catch (error) {
                status.textContent = localizedText(error.message);
                buttons.forEach((item) => (item.disabled = false));
              }
            }, actions);
            b.dataset.i18n = key;
            b.disabled = pack.busy;
          }
          row.insertBefore(actions, status);
        }
        list.append(row);
      }
      r.content.append(list);
    }
  }
  async function packages() {
    return renderPackages(windowFor("packages", "Bileşenler"));
  }
  async function jobs(reveal = true) {
    const r =
      (!reveal && manager.records.get("system-jobs")) ||
      windowFor("jobs", "İşlem merkezi");
    const state = await native.state();
    r.content.replaceChildren();
    text(r.content, "h2", "İşlem kuyruğu");
    if (!state.jobs.some(j=>!j.estimate))
      text(
        r.content,
        "p",
        "Henüz işlem yok. Dosyaları seçip Yerel araçlar menüsünü aç.",
      );
    for (const job of state.jobs.filter(j => !j.estimate).reverse()) {
      const row = document.createElement("section");
      row.className = "package-card";
      text(row, "h3", job.label);
      const statuses = {
        queued: "Sırada",
        running: "Çalışıyor",
        validating: "Doğrulanıyor",
        completed: "Tamamlandı",
        failed: "Başarısız",
        cancelled: "İptal edildi",
        interrupted: "Yarım kaldı",
      };
      text(row, "p", `${statuses[job.status]} · ${Math.round(job.progress)}%`);
      if (job.message) {
        if (job.status === "failed" && translateMessage(job.message, "en") === job.message) {
          const details = document.createElement("details");
          text(details, "summary", "Teknik ayrıntılar");
          text(details, "pre", job.message);
          row.append(details);
        } else text(row, "p", job.message);
      }
      if (["running", "queued"].includes(job.status))
        button("İptal", () => native.cancel(job.id), row);
      if (["failed", "cancelled", "interrupted"].includes(job.status))
        button("Yeniden dene", () => native.retry(job.id), row);
      for (const id of job.outputs) {
        const e = state.entries.find((e) => e.id === id);
        if (e) {
          button(
            "Uygulama dışına aktar: " + e.name,
            () => native.saveAs(id),
            row,
          );
          button("Klasörde göster", () => native.reveal(id), row);
        }
      }
      r.content.append(row);
    }
  }
  async function tools(initialOperation) {
    if (["pdf.create", "office.pdf"].includes(initialOperation))
      return conversions.open();
    const files = getSelection();
    if (!files.length) return notify("Önce dosya seç.");
    if (
      files.length === 1 &&
      /^media\.(convert|trim|resize|audio|mute|normalize|frame|gif)$/.test(
        initialOperation || "",
      ) &&
      openQuick
    )
      return openQuick(files[0]);
    const r = windowFor("tools", "Yerel dosya araçları");
    r.content.replaceChildren();
    text(r.content, "h2", `${files.length} dosya için araçlar`);
    let state = await native.state();
    const info =
      files.length === 1 && mediaKind(files[0])
        ? await native.inspectMedia(files[0].id).catch(() => null)
        : null;
    const available = operations
      .filter((op) => !op.hidden && eligible(op, files))
      .filter(
        (op) => op.id !== "media.subtitle-extract" || info?.subtitleStreams > 0,
      )
      .filter(
        (op) =>
          !info ||
          ((![
            "media.resize",
            "media.gif",
            "media.frame",
            "media.mute",
            "media.audio",
          ].includes(op.id) ||
            info.hasVideo) &&
            (!["media.audio", "media.normalize", "media.mute"].includes(
              op.id,
            ) ||
              info.hasAudio)),
      );
    const choose = document.createElement("select");
    choose.setAttribute("aria-label", "İşlem");
    for (const group of [...new Set(available.map((op) => op.group))]) {
      const g = document.createElement("optgroup");
      g.label = group;
      for (const op of available.filter((o) => o.group === group)) {
        const option = document.createElement("option");
        option.value = op.id;
        option.textContent = op.label;
        g.append(option);
      }
      choose.append(g);
    }
    r.content.append(choose);
    if (initialOperation && available.some((o) => o.id === initialOperation))
      choose.value = initialOperation;
    choose.onchange = render;
    const form = document.createElement("form");
    r.content.append(form);
    let estimateDisplay;
    const previousDispose=r.dispose;
    r.dispose=()=>{estimateDisplay?.dispose();previousDispose?.();};
    async function render() {
      estimateDisplay?.dispose();
      const op = available.find((o) => o.id === choose.value);
      form.replaceChildren();
      if (!op) return;
      if (op.id === "media.subtitle-extract" && !info?.subtitles?.[0]?.text) {
        text(
          form,
          "p",
          "Bu dosyanın ilk altyazısı görüntü tabanlı. SRT/VTT metnine çevirmek için OCR gerekir; bu araç bu dönüşümü yapmaz.",
        );
        return;
      }
      text(
        form,
        "p",
        op.note ||
          "Orijinal dosyalar korunur; sonuçlar yeni dosyalar olarak eklenir.",
      );
      text(
        form,
        "small",
        "Dosya sırası: " + files.map((e) => e.name).join(" → "),
      );
      if (op.multi && files.length > 1) {
        const order = document.createElement("div");
        order.className = "native-order";
        for (let index = 0; index < files.length; index++) {
          const row = document.createElement("div");
          text(row, "span", `${index + 1}. ${files[index].name}`);
          for (const [offset, label] of [
            [-1, "↑"],
            [1, "↓"],
          ]) {
            const b = button(
              label,
              async () => {
                const values = Object.fromEntries(new FormData(form));
                [files[index], files[index + offset]] = [
                  files[index + offset],
                  files[index],
                ];
                await render();
                for (const [key, value] of Object.entries(values))
                  if (form.elements[key]) form.elements[key].value = value;
              },
              row,
            );
            b.disabled = index + offset < 0 || index + offset >= files.length;
            b.setAttribute(
              "aria-label",
              files[index].name + (offset < 0 ? " yukarı taşı" : " aşağı taşı"),
            );
          }
          order.append(row);
          if (op.id === "media.merge") {
            const preview = document.createElement(
              mediaKind(files[index]) === "video" ? "video" : "audio",
            );
            preview.controls = true;
            preview.preload = "metadata";
            preview.src = files[index].url;
            preview.style.maxWidth = "240px";
            row.append(preview);
          }
        }
        form.append(order);
      }
      const pack = state.packages.find((p) => p.id === op.engine);
      if (pack && !pack.installed) {
        mountComponentGate(form, native, pack, async () => {
          state = await native.state();
          await render();
        });
        return;
      }
      for (const field of op.fields) {
        const label = document.createElement("label");
        label.textContent = field.label;
        const input = document.createElement(
          field.type === "select"
            ? "select"
            : field.type === "textarea"
              ? "textarea"
              : "input",
        );
        input.name = field.key;
        if (field.type === "select") {
          for (const value of field.values.filter(
            (value) =>
              op.group !== "Görsel" ||
              op.engine !== "image" ||
              field.key !== "format" ||
              !state.capabilities?.imageWrite ||
              state.capabilities.imageWrite.includes(
                { jpg: "JPEG", tiff: "TIFF" }[value] || value.toUpperCase(),
              ),
          )) {
            const option = document.createElement("option");
            option.value = value;
            option.textContent = value;
            input.append(option);
          }
        } else if (field.type !== "textarea") {
          input.type = field.type;
          if (field.type === "number") {
            input.min = field.min;
            input.max = field.max;
            input.step = "any";
          }
        }
        input.value = field.value;
        label.append(input);
        if (op.id === "image.compress" && field.key === "targetKB") {
          const presets = document.createElement("div");
          presets.className = "compress-presets";
          for (const [presetKB, plabel] of [
            [200, "200 KB (e-Devlet)"],
            [500, "500 KB"],
            [1000, "1 MB"],
            [2000, "2 MB"],
          ]) {
            const pb = document.createElement("button");
            pb.type = "button";
            pb.className = "xp-button preset-btn";
            pb.textContent = plabel;
            pb.onclick = () => {
              input.value = presetKB;
            };
            presets.append(pb);
          }
          label.append(presets);
        }
        form.append(label);
      }
      if (
        op.id === "media.merge" &&
        mediaKind(files[0]) === "audio" &&
        form.elements.format
      )
        form.elements.format.value = "mp3";
      if (["image.convert","image.resize"].includes(op.id)) {
        const estimate=document.createElement("div");estimate.className="notice";form.append(estimate);
        estimateDisplay=mountOutputEstimate(estimate,native,()=>({operation:op.id,ids:files.map(e=>e.id),options:Object.fromEntries(new FormData(form))}),()=>files.reduce((n,e)=>n+(e.size||e.file?.size||0),0));
        const update=()=>{if(form.elements.quality)form.elements.quality.closest("label").hidden=!lossyImages.includes(form.elements.format?.value);estimateDisplay.schedule();};
        form.oninput=update;form.onchange=update;update();
      } else form.oninput=form.onchange=null;
      if (op.id === "text.edit") {
        try {
          form.elements.content.value = await native.readText(
            files[0].id,
            form.elements.inputEncoding.value,
          );
          form.elements.inputEncoding.onchange = async () => {
            try {
              form.elements.content.value = await native.readText(
                files[0].id,
                form.elements.inputEncoding.value,
              );
            } catch (e) {
              notify(e.message);
            }
          };
        } catch (e) {
          notify(e.message);
        }
      }
      const presets = JSON.parse(localStorage.getItem("cxp-presets") || "{}");
      button(
        "Ayarları önayar olarak sakla",
        () => {
          presets[op.id] = Object.fromEntries(
            [...new FormData(form)].filter(([k]) => k !== "password"),
          );
          localStorage.setItem("cxp-presets", JSON.stringify(presets));
          notify("Önayar kaydedildi.");
        },
        form,
      ).type = "button";
      if (presets[op.id])
        button(
          "Önayarı yükle",
          () => {
            for (const [key, value] of Object.entries(presets[op.id]))
              if (form.elements[key]) form.elements[key].value = value;
          },
          form,
        ).type = "button";
      const submit = document.createElement("button");
      submit.className = "xp-button primary";
      submit.textContent = "Uygula";
      form.append(submit);
      form.onsubmit = async (event) => {
        event.preventDefault();
        try {
          submit.disabled = true;
          const destination = await chooseDestination(native, {
            name:
              files[0].name.replace(/\.[^.]+$/, "") +
              "-sonuc." +
              ({
                "media.subtitle-add": "mkv",
                "media.frame": "png",
                "media.gif": "gif",
              }[op.id] ||
                form.elements.format?.value ||
                files[0].ext ||
                "bin"),
            folderId: files[0].parentId,
          });
          if (!destination) return;
          if (!op.multi && files.length > 1) delete destination.name;
          const ids = await native.submit({
            operation: op.id,
            ids: files.map((e) => e.id),
            options: Object.fromEntries(new FormData(form)),
            destination,
          });
          const results = document.createElement("div");
          r.content.append(results);
          conversions.watch(r, results, ids);
        } catch (e) {
          notify(e.message);
        } finally {
          submit.disabled = false;
        }
      };
    }
    if (available.some((o) => o.id === initialOperation))
      choose.value = initialOperation;
    choose.onchange = render;
    await render();
  }
  async function batchRename() {
    const files = getSelection();
    if (!files.length) return notify("Önce dosya seç.");
    const r = windowFor("rename", "Toplu yeniden adlandır");
    r.content.replaceChildren();
    text(
      r.content,
      "p",
      "Kaynak dosyalar değişmez; çalışma alanındaki adlar değişir. Uzantılar korunur.",
    );
    const label = text(r.content, "label", "Yeni ad öneki");
    const input = document.createElement("input");
    input.value = "Dosya";
    label.append(input);
    button(
      "Önizle",
      () => {
        r.content.querySelector(".rename-preview")?.remove();
        const list = text(
          r.content,
          "pre",
          files
            .map(
              (e, i) =>
                `${e.name} → ${input.value}-${i + 1}.${e.name.split(".").pop()}`,
            )
            .join("\n"),
        );
        list.className = "rename-preview";
      },
      r.content,
    );
    button(
      "Adları uygula",
      async () => {
        const { renamedName } = await import("./file-utils.js");
        const state = await native.state();
        const changes = files.map((e, i) => ({
          id: e.id,
          name: renamedName(
            e.name,
            input.value + "-" + (i + 1),
            state.entries
              .filter((x) => !files.some((f) => f.id === x.id))
              .map((x) => x.name),
          ),
          cell: e.cell,
        }));
        await native.saveWorkspace(changes, state.ui);
        await refresh({ metadata: true });
        notify("Çalışma alanındaki adlar güncellendi.");
      },
      r.content,
    );
  }
  let eventTimer;
  const unsubscribe = native.onChange(() => {
    if (eventTimer) return;
    eventTimer = setTimeout(() => {
      eventTimer = null;
      refresh().catch((e) => notify(e.message));
      if (manager.records.has("system-jobs"))
        jobs(false).catch((e) => notify(e.message));
    }, 150);
  });
  return {
    tools,
    packages,
    jobs,
    batchRename,
    unsubscribe,
    convertPDF: conversions.open,
    documentPreview: conversions.documentPreview,
  };
}
export async function mountNativePDF(host, entry, notify) {
  const pdfjs = await import("./vendor/pdf.mjs");
  pdfjs.GlobalWorkerOptions.workerSrc = new URL(
    "./vendor/pdf.worker.mjs", import.meta.url,
  ).href;
  const loading = pdfjs.getDocument({ url: entry.url, isEvalSupported: false, useSystemFonts: true });
  let doc;
  try {
    doc = await loading.promise;
  } catch (error) {
    await loading.destroy();
    throw error;
  }
  const create = (tag, parent, attributes = {}) => {
    const item = Object.assign(document.createElement(tag), attributes);
    parent.append(item);
    return item;
  };
  const bar = create("div", host, { className: "editor-toolbar office-page-controls" });
  const button = (title, fn) => create("button", bar, {
    type: "button", textContent: title, onclick: fn,
  });
  const prev = button("← Önceki", () => go(number - 1));
  const field = create("input", bar, { type: "number", value: "1", min: "1", max: String(doc.numPages) });
  field.setAttribute("aria-label", "Sayfaya git");
  create("span", bar, { textContent: "/ " + doc.numPages });
  const next = button("Sonraki →", () => go(number + 1));
  const zoom = create("select", bar);
  zoom.setAttribute("aria-label", "Yakınlaştırma");
  for (const [value, textContent] of [
    ["page", "Sayfaya sığdır"], ["width", "Genişliğe sığdır"],
    ["1", "Gerçek boyut (%100)"], ["1.25", "%125"], ["1.5", "%150"], ["2", "%200"],
  ])
    create("option", zoom, { value, textContent });
  const area = create("div", host, { className: "pdf-preview", tabIndex: 0 });
  area.setAttribute("aria-label", "Belge sayfası");
  let number = 1, disposed = false, serial = 0, renderTask, textLayer, frame;
  function syncPageControls() {
    field.value = String(number);
    prev.disabled = number === 1;
    next.disabled = number === doc.numPages;
  }
  function go(value) {
    number = Math.max(1, Math.min(doc.numPages, Math.trunc(value) || 1));
    syncPageControls();
    queueDraw(true);
  }
  function queueDraw(reset = false) {
    if (disposed) return;
    if (reset) area.scrollTo(0, 0);
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => { void draw(); });
  }
  async function draw() {
    const turn = ++serial;
    const current = () => !disposed && turn === serial;
    renderTask?.cancel();
    textLayer?.cancel();
    let page;
    try {
      page = await doc.getPage(number);
      if (!current()) return;
      const base = page.getViewport({ scale: 1 });
      const fitWidth = Math.max(100, (area.clientWidth || host.clientWidth) - 30) / base.width;
      const fitHeight = Math.max(100, (area.clientHeight || 460) - 30) / base.height;
      const scale = zoom.value === "page" ? Math.min(fitWidth, fitHeight)
        : zoom.value === "width" ? fitWidth : Number(zoom.value);
      const vp = page.getViewport({ scale: Math.min(4, scale) });
      const backing = Math.min(2.5, Math.max(1.5, devicePixelRatio || 1), Math.sqrt(12000000 / (vp.width * vp.height)));
      const sheet = document.createElement("div");
      sheet.className = "office-page-sheet";
      sheet.style.width = vp.width + "px";
      sheet.style.height = vp.height + "px";
      const canvas = create("canvas", sheet, {
        width: Math.ceil(vp.width * backing), height: Math.ceil(vp.height * backing),
      });
      const task = page.render({
        canvasContext: canvas.getContext("2d"), viewport: vp,
        transform: [backing, 0, 0, backing, 0, 0],
      });
      renderTask = task;
      await task.promise;
      if (!current()) return;
      area.replaceChildren(sheet);
      const text = create("div", sheet, { className: "textLayer" });
      text.style.setProperty("--total-scale-factor", vp.scale);
      const layer = new pdfjs.TextLayer({ container: text, viewport: vp, textContentSource: page.streamTextContent() });
      textLayer = layer;
      await layer.render();
    } catch (error) {
      if (current() && !["RenderingCancelledException", "AbortException"].includes(error.name))
        notify(error.message);
    } finally {
      page?.cleanup();
    }
  }
  field.onchange = () => go(Number(field.value));
  field.onkeydown = (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      go(Number(field.value));
    }
  };
  zoom.onchange = () => queueDraw(true);
  area.onkeydown = (event) => {
    const delta = { ArrowLeft: -1, PageUp: -1, ArrowRight: 1, PageDown: 1 }[event.key];
    if (delta) { event.preventDefault(); go(number + delta); }
  };
  const resize = new ResizeObserver(() => {
    if (zoom.value === "page" || zoom.value === "width") queueDraw();
  });
  resize.observe(area);
  syncPageControls();
  await draw();
  return () => {
    disposed = true;
    resize.disconnect();
    cancelAnimationFrame(frame);
    renderTask?.cancel();
    textLayer?.cancel();
    void loading.destroy().catch(() => {});
  };
}
