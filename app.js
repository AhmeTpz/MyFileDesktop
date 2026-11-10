import { prepareWebImage } from "./web-image-output.js";
import { formatBytes } from "./shared/media-profiles.js";
import { isOffice } from "./shared/pdf-layout.js";
import { native, hydrate, createNativeUI } from "./native-ui.js";
import {
  inspectImage,
  splitName,
  renamedName,
  copyName,
} from "./file-utils.js";
import { createDesktop, cellsFrom } from "./desktop.js";
import { createWindowManager } from "./windows.js";
import { mountViewer, viewerType } from "./viewers.js";
import { mountPaintWorkspace } from "./paint-workspace.js";
import { mountCollageWindow } from "./collage-window.js";
import { mountBgRemovalWindow } from "./bg-window.js";
import { mountQuickMedia } from "./quick-media.js";
import {
  chooseDestination,
  saveCopyBlob,
  mountFolderBrowser,
  exportWorkspace,
  promptWorkspaceName,
} from "./workspace-ui.js";
import {
  isFolder,
  isProject,
  parentOf,
  childrenOf,
  descendants,
  validEntryName,
  sortWorkspaceEntries,
} from "./shared/workspace-model.js";
import { mediaKind } from "./shared/media-formats.js";
import { mountMediaEditor } from "./media-editor.js";
import { mountNotepad } from "./notepad.js";
import { removeColorBackground } from "./bg-remover.js";
import { t, lang, setLanguage, applyStatic, observeUiLanguage, localizedText } from "./i18n.js";
import { openAppearance } from "./appearance.js";
import { mountTray, setStartCommandLabel, showChoices } from "./tray.js";
import { mountModernLauncher } from "./modern-launcher.js";
import { missingComponent, mountComponentGate } from "./component-ui.js";
const $ = (s) => document.querySelector(s);
applyStatic();
observeUiLanguage();
window.addEventListener("cxp:notice", (e) => notify(e.detail));
let nativeReady = false,
  saveTimer,
  refreshing = false,
  refreshPending = false,
  refreshMetadata = false;
const entries = [];
function upsertEntry(item) {
  const existing = entries.find((e) => e.id === item.id);
  if (existing) Object.assign(existing, item);
  else entries.push(item);
  return existing || item;
}
const rootEntries = [];
const folderViews = {};
let activeFolderId = null;
const selected = new Set();
let syncTray = () => {};
let modernLauncher;
function syncSelection() {
  for (const el of document.querySelectorAll(".workspace-files .file")) {
    const active = selected.has(el.dataset.id);
    el.classList.toggle("selected", active);
    el.setAttribute("aria-selected", String(active));
  }
  $("#selection").textContent = selected.size
    ? t("selection_count", { selected: selected.size, total: entries.length })
    : t("selection_zero");
  syncTray();
}
let operation = "",
  targets = [],
  busy = false;
const windowManager = createWindowManager(
  document.querySelector("#windowTasks"),
);
const desktopController = createDesktop({
  root: document.querySelector("#files"),
  desktop: document.querySelector("#desktop"),
  entries: rootEntries,
  selected,
  onOpen: openFiles,
  onRename: renameFile,
  onMenu: menu,
  onChange: () => {
    $("#selection").textContent = selected.size
      ? t("selection_count", { selected: selected.size, total: entries.length })
      : t("selection_zero");
    syncTray();
  },
  onHideMenus: () => {
    $("#contextMenu").hidden = true;
    closeStart();
  },
  onDragOut: (ids) => {
    if (native?.startDrag) native.startDrag(ids);
  },
  notify,
  onActivate: () => activateFolder(null),
  onMoveTo: moveToFolder,
  onRemove: () =>
    removeEntries(entries.filter((e) => selected.has(e.id))).catch((e) =>
      notify(e.message),
    ),
});
$("#files").classList.add("workspace-files");
$("#files").dataset.folderId = "";
function activateFolder(id) {
  if (activeFolderId !== id) {
    selected.clear();
    activeFolderId = id;
    syncSelection();
  }
}
function saveFor(entry) {
  return (blob, name, width, height) =>
    saveEdited(blob, name, width, height, parentOf(entry));
}
async function moveToFolder(ids, parentId) {
  try {
    await native.moveEntries(ids, parentId);
    selected.clear();
    await refreshNative({ metadata: true });
  } catch (e) {
    notify(e.message);
  }
}
function openFolder(entry) {
  const { record, created } = windowManager.open(entry, {
    width: 920,
    height: 620,
  });
  if (created)
    record.dispose = mountFolderBrowser(record, entry.id, {
      getEntries: () => entries,
      selected,
      onOpen: openFiles,
      onMenu: menu,
      onRename: renameFile,
      onRemove: () => removeEntries(entries.filter((e) => selected.has(e.id))),
      onActivate: activateFolder,
      onMove: moveToFolder,
      onChange: syncSelection,
      notify,
      getPreferences: (id) => folderViews[id || "desktop"],
      setPreferences: (id, value) => {
        folderViews[id || "desktop"] = value;
        scheduleNativeSave();
      },
      onHideMenus: () => {
        $("#contextMenu").hidden = true;
        closeStart();
      },
      onCreateFolder: async (id) => {
        const name = await promptWorkspaceName("Klasör adı");
        if (name) {
          await native.createFolder(name, id);
          await refreshNative();
        }
      },
      onImport: (id, folder) => {
        activateFolder(id);
        return pickNative(folder);
      },
      onExport: (ids) => exportWorkspace(native, ids, notify),
    });
}
async function removeEntries(list) {
  const ids = [
    ...descendants(
      entries,
      list.map((e) => e.id),
    ),
  ];
  if (
    list.some(isFolder) &&
    !confirm(localizedText(
      `${ids.length} öğe uygulamadan kaldırılacak. Diskteki asıl dosyalar korunur. Devam edilsin mi?`,
    ))
  )
    return;
  if (native) await native.remove(ids);
  for (const record of windowManager.records.values())
    if (ids.includes(record.dispose?.projectEntryId?.()))
      windowManager.close(record.id, true);
  for (const id of ids) {
    windowManager.close(id);
    const index = entries.findIndex((e) => e.id === id);
    if (index >= 0) entries.splice(index, 1);
  }
  selected.clear();
  render();
}
function openFiles(ids = [...selected], pdfCommand) {
  const submission = native && pdfCommand?.action === "startSubmission";
  for (const id of ids) {
    const e = entries.find((e) => e.id === id);
    if (!e) continue;
    if (isFolder(e)) {
      openFolder(e);
      continue;
    }
    if (isProject(e)) {
      createMediaEditorWindow(e);
      continue;
    }
    const ext = (e.ext || e.name?.split(".").pop() || "").toLowerCase();
    const isAudio =
      e.viewer === "audio" ||
      ["mp3", "wav", "flac", "m4a", "ogg", "aac"].includes(ext);
    const isVideo =
      e.viewer === "video" ||
      ["mp4", "webm", "mov", "m4v", "mkv", "avi"].includes(ext);

    const initial = submission ? { width: 920, height: 640 } : e.image
      ? {
          width: Math.min(900, Math.max(500, e.width + 64)),
          height: Math.min(650, Math.max(420, e.height + 170)),
        }
      : e.ext === "pdf"
        ? { width: 920, height: 640 }
        : isAudio
          ? { width: 620, height: 490 }
          : isVideo
            ? { width: 720, height: 560 }
            : {};
    const windowEntry = submission
      ? { ...e, id: "pdf-submission-" + crypto.randomUUID(), name: "Gönderime hazırla" }
      : e;
    const { record, created } = windowManager.open(windowEntry, initial);
    if (created)
      mountViewer(record, e, {
        save: saveFor(e),
        overwrite: overwriteExisting,
        notify,
        showBalloon,
        documentPreview: nativeUI?.documentPreview,
        pdfCommand,
        openPdfFiles: async (files) => {
          for (const file of files) upsertEntry(await hydrate(file));
          render();
          openFiles(files.map((file) => file.id));
        },
        openPaint: (targetEntry) => createPaintWorkspace(targetEntry),
        getPlaylist: (current = e) =>
          entries.filter(
            (x) =>
              parentOf(x) === parentOf(current) &&
              !x.missing &&
              ["audio", "video"].includes(x.viewer || viewerType(x.file || x)),
          ),
        openEditor: (targetEntry) => {
          createMediaEditorWindow(targetEntry);
        },
        openQuick: (targetEntry) => createMediaTrimmerWindow(targetEntry),
      }).catch((err) => {
        notify(err.message);
        record.content.replaceChildren();
        const p = document.createElement("p");
        p.className = "notice";
        p.textContent =
          err.message + " · Dosyayı Yerel araçlar ile inceleyebilirsin.";
        record.content.append(p);
      });
    else if (e.ext === "pdf" && pdfCommand)
      record.content.dispatchEvent(new CustomEvent("cxp:pdf-command", { detail: pdfCommand }));
  }
}
async function overwriteExisting(id, blob) {
  if (native && native.overwriteEntry) {
    const source = entries.find((e) => e.id === id);
    if (blob.type === "image/png" && source?.ext !== "png")
      return saveEdited(
        blob,
        source.name.replace(/\.[^.]+$/, "") + ".png",
        null,
        null,
        parentOf(source),
      );
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const item = await native.overwriteEntry(id, bytes);
    const existingIdx = entries.findIndex((x) => x.id === id);
    if (existingIdx !== -1) {
      const hydrated = await hydrate(item);
      const bust = `?t=${Date.now()}`;
      const baseAssetUrl = (item.url || `cxp://app/asset/${id}`).split("?")[0];
      const basePreviewUrl = (item.previewURL || baseAssetUrl).split("?")[0];
      hydrated.url = `${baseAssetUrl}${bust}`;
      hydrated.previewURL = `${basePreviewUrl}${bust}`;
      hydrated.blob = blob;
      if (blob.type.startsWith("image/")) {
        hydrated.image = true;
        hydrated.viewer = "image";
      }
      entries[existingIdx] = hydrated;
      windowManager.rename(id, hydrated.name);
      render();
      window.dispatchEvent(
        new CustomEvent("cxp:entry-updated", { detail: hydrated }),
      );
      return hydrated;
    }
  }
  return null;
}

async function saveEdited(
  blob,
  name,
  width,
  height,
  parentId = activeFolderId,
) {
  if (native) {
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const item = await saveCopyBlob(native, bytes, name, { parentId });
    const hydrated = await hydrate(item);
    const bust = `?t=${Date.now()}`;
    const baseAssetUrl = (item.url || `cxp://app/asset/${item.id}`).split(
      "?",
    )[0];
    const basePreviewUrl = (item.previewURL || baseAssetUrl).split("?")[0];
    hydrated.url = `${baseAssetUrl}${bust}`;
    hydrated.previewURL = `${basePreviewUrl}${bust}`;
    hydrated.blob = blob;
    if (blob.type?.startsWith("image/")) {
      hydrated.image = true;
      hydrated.viewer = "image";
    }
    if (width) hydrated.width = width;
    if (height) hydrated.height = height;
    const index = entries.findIndex((e) => e.id === hydrated.id);
    if (index < 0) entries.push(hydrated);
    else entries[index] = hydrated;
    selected.clear();
    selected.add(item.id);
    render();
    return hydrated;
  }
  if (entries.length >= 60)
    throw new Error(
      "Masaüstünde 60 dosya sınırına ulaşıldı. Önce birkaç dosyayı kaldır.",
    );
  if (blob.size > 30 * 1024 * 1024)
    throw new Error("Çıktı 30 MB sınırını aşıyor. Boyutu veya kaliteyi azalt.");
  const file = new File([blob], name, { type: blob.type }),
    e = {
      id: crypto.randomUUID(),
      file,
      name,
      url: URL.createObjectURL(blob),
      image: true,
      viewer: "image",
      width,
      height,
      type: blob.type,
      output: true,
    };
  entries.push(e);
  selected.clear();
  selected.add(e.id);
  render();
}
function createPaintWorkspace(entry = null) {
  const paintEntry = entry
    ? {
        id: "paint-" + entry.id,
        name: "Paint - " + entry.name,
        ext: "png",
        image: true,
        file: entry.file,
        url: entry.url,
        previewURL: entry.previewURL,
      }
    : {
        id: "paint-" + Date.now(),
        name: "Paint - " + (lang === "tr" ? "Adsız" : "Untitled"),
        ext: "png",
        image: true,
        file: new File([], "paint.png", { type: "image/png" }),
      };
  const { record, created } = windowManager.open(paintEntry, {
    width: 960,
    height: 700,
    localizedTitle: () => "Paint - " + (entry?.name || localizedText("Adsız")),
  });
  if (created) {
    mountPaintWorkspace(record.content, entry || paintEntry, {
      save: saveFor(entry),
      overwrite: overwriteExisting,
      notify,
      showBalloon,
    })
      .then((dispose) => {
        if (record.closed) dispose();
        else record.dispose = dispose;
      })
      .catch((err) => {
        console.error("[mountPaintWorkspace ERROR]", err);
        if (!record.closed) {
          const message = document.createElement("p");
          message.className = "notice";
          message.textContent = err.message;
          record.content.replaceChildren(message);
          notify(err.message);
        }
      });
  }
}

function createPaintWindow() {
  createPaintWorkspace(null);
}
if (typeof window !== "undefined") {
  window.createPaintWindow = createPaintWindow;
  window.createPaintWorkspace = createPaintWorkspace;
}

function createCollageWindow(items) {
  const collageEntry = {
    id: "collage-" + Date.now(),
    name: (t("collage_title") || "Kolaj Stüdyosu") + " (" + items.length + ")",
    ext: "png",
    image: true,
  };
  const { record, created } = windowManager.open(collageEntry, {
    width: 980,
    height: 720,
    localizedTitle: () => t("collage_title") + " (" + items.length + ")",
  });
  if (created) {
    mountCollageWindow(record.content, items, {
      save: saveFor(items[0]),
      notify,
      showBalloon,
      openPaint: (targetEntry) => createPaintWorkspace(targetEntry),
    }).catch((err) => notify(err.message));
  }
}

function createBgRemovalWindow(entry) {
  const bgEntry = {
    id: "rembg-" + entry.id,
    name:
      "🪄 " + (t("rembg_title") || "Arka Planı Kaldır") + " - " + entry.name,
    ext: "png",
    image: true,
  };
  const { record, created } = windowManager.open(bgEntry, {
    width: 920,
    height: 640,
    localizedTitle: () => "🪄 " + t("rembg_title") + " - " + entry.name,
  });
  if (created) {
    mountBgRemovalWindow(record.content, entry, {
      save: saveFor(entry),
      overwrite: overwriteExisting,
      notify,
      showBalloon,
      openPaint: (targetEntry) => createPaintWorkspace(targetEntry),
    }).catch((err) => notify(err.message));
  }
}

function createMediaTrimmerWindow(entry) {
  const trimEntry = {
    id: "trim-" + entry.id,
    name: "Hızlı Düzenle — " + entry.name,
    ext: entry.ext || "mp4",
  };
  const { record, created } = windowManager.open(trimEntry, {
    width: 1040,
    height: 700,
    localizedTitle: () => localizedText("Hızlı Düzenle") + " — " + entry.name,
  });
  if (created) {
    mountQuickMedia(record.content, entry, {
      native,
      notify,
      refresh: () => refreshNative(),
      onEntry: (next) =>
        windowManager.title(record.id, () => localizedText("Hızlı Düzenle") + " — " + next.name),
    })
      .then((dispose) => {
        if (record.closed) dispose();
        else record.dispose = dispose;
      })
      .catch((err) => notify(err.message));
  } else {
    void record.dispose?.openEntry?.(entry).catch((err) => notify(err.message));
  }
}

function createMediaEditorWindow(entry = null) {
  const initialName = entry ? entry.name : "Yeni Proje";
  const editorEntry = {
    id: "media-studio",
    name: "🎬 Medya Stüdyosu - " + initialName,
    ext: "studio",
  };
  const { record, created } = windowManager.open(editorEntry, {
    width: 980,
    height: 640,
    localizedTitle: () => "🎬 " + t("tray_studio") + " - " + (entry?.name || localizedText("Yeni Proje")),
  });
  if (created) {
    mountMediaEditor(record.content, entry, {
      notify,
      showBalloon,
      getMediaFiles: () =>
        entries.filter(
          (x) =>
            !x.missing &&
            ["audio", "video"].includes(x.viewer || viewerType(x.file || x)),
        ),
      addMedia: () => pickNative(),
      refresh: () => refreshNative(),
      openOutput: async (id) => {
        await refreshNative();
        openFiles([id]);
      },
      submitJob: async (jobRequest) => {
        if (nativeUI?.submit) {
          await nativeUI.submit(jobRequest);
        } else if (window.convertorDesktop?.submit) {
          await window.convertorDesktop.submit(jobRequest);
        }
      },
    })
      .then((dispose) => {
        if (record.closed) dispose?.();
        else {
          record.dispose = dispose;
          for (const file of record.studioPending || [])
            void (
              isProject(file)
                ? dispose?.openProject?.(file)
                : dispose?.openMedia?.(file)
            ).catch((e) => notify(e.message));
          record.studioPending = [];
        }
      })
      .catch((err) => notify(err.message));
  } else if (entry) {
    if (record.dispose?.openMedia)
      void (
        isProject(entry)
          ? record.dispose.openProject(entry)
          : record.dispose.openMedia(entry)
      ).catch((e) => notify(e.message));
    else (record.studioPending ??= []).push(entry);
  }
}
if (typeof window !== "undefined") {
  window.createMediaEditorWindow = createMediaEditorWindow;
}

function createNotepadWindow(name, initialText = "") {
  const notepadEntry = {
    id: "notepad-" + Date.now(),
    name: name || "Adsız.txt",
    ext: "txt",
    file: new File([initialText], name || "Adsız.txt", { type: "text/plain" }),
  };
  const { record, created } = windowManager.open(notepadEntry, {
    width: 620,
    height: 480,
  });
  if (created) {
    mountNotepad(
      record.content,
      notepadEntry,
      {
        save: saveEdited,
        overwrite: overwriteExisting,
        notify,
        showBalloon,
      },
      initialText,
    ).catch((err) => notify(err.message));
  }
}

async function openOcrDialog(entry) {
  if (!native) return notify(t("ocr_desktop_only"));
  const modal = $("#ocrModal");
  const gate = $("#ocrComponentGate");
  const startButton = $("#btnStartOcr");
  gate.replaceChildren();
  startButton.disabled = false;
  $("#ocrTargetName").textContent = entry.name;
  modal.hidden = false;

  $("#ocrClose").onclick = () => {
    modal.hidden = true;
  };
  $("#btnCancelOcr").onclick = () => {
    modal.hidden = true;
  };

  const start = async () => {
    startButton.disabled = true;
    try {
      const pack = await missingComponent(native, "ocr");
      if (modal.hidden || startButton.onclick !== start) return;
      if (pack) {
        gate.replaceChildren();
        mountComponentGate(gate, native, pack, () => {
          if (!modal.hidden && startButton.onclick === start) return start();
        });
        return;
      }
      const ocrLang = $("#ocrLanguage").value;
      const format =
        document.querySelector("input[name='ocrFormat']:checked")?.value ||
        "notepad";
      await native.submit({
        operation: "ocr.read",
        ids: [entry.id],
        options: { language: ocrLang, format: format === "pdf" ? "pdf" : "txt" },
      });
      if (startButton.onclick === start) modal.hidden = true;
      notify(t("ocr_queued"));
    } catch (err) {
      notify(err.message || "OCR hatası");
    } finally {
      if (startButton.onclick === start) startButton.disabled = false;
    }
  };
  startButton.onclick = start;
}
const nativeUI = native
  ? createNativeUI({
      manager: windowManager,
      getSelection: () => entries.filter((e) => selected.has(e.id)),
      notify,
      refresh: refreshNative,
      openQuick: createMediaTrimmerWindow,
    })
  : null;
const formats = { png: "image/png", jpg: "image/jpeg", webp: "image/webp" };
const labels = {
  convert: "Görselleri dönüştür",
  resize: "Boyutlandır",
  rotate: "90° sağa döndür",
  merge: "Görselleri birleştir",
  info: "Dosya özellikleri",
};
const size = (n) =>
  n < 1048576
    ? `${(n / 1024).toFixed(1)} KB`
    : `${(n / 1048576).toFixed(1)} MB`;
function notify(message) {
  $("#toast").textContent = String(message).replace(
    /^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/,
    "",
  );
  $("#toast").hidden = false;
  clearTimeout(notify.timer);
  notify.timer = setTimeout(() => ($("#toast").hidden = true), 5500);
}
function render() {
  rootEntries.splice(0, rootEntries.length, ...childrenOf(entries, null));
  desktopController.render();
  for (const r of windowManager.records.values()) r.dispose?.refresh?.();
  if (nativeReady) scheduleNativeSave();
  $("#welcome").hidden = entries.length > 0;
}
function toggle(id) {
  selected.has(id) ? selected.delete(id) : selected.add(id);
  render();
}
const inspect = inspectImage;
async function addFiles(files, targetCell = null) {
  if (native) {
    try {
      const added = await native.dropFiles(files, { folderId: activeFolderId });
      const occupied = new Set(
        entries.filter((e) => e.cell).map((e) => `${e.cell.x},${e.cell.y}`),
      );
      const start = targetCell || { x: 0, y: 0 };
      const cells = targetCell
        ? cellsFrom(start, added.length, occupied, desktopController.cols())
        : [];
      for (const [i, e] of added.entries()) {
        const item = await hydrate(e);
        if (cells[i]) item.cell = cells[i];
        upsertEntry(item);
      }
      render();
    } catch (err) {
      notify(err.message);
    }
    return;
  }
  if (busy)
    return notify("Devam eden işlem bittikten sonra dosya ekleyebilirsin.");
  busy = true;
  let skipped = 0;
  try {
    const occupied = new Set(
      entries.filter((e) => e.cell).map((e) => `${e.cell.x},${e.cell.y}`),
    );
    const start = targetCell || { x: 0, y: 0 };
    const cells = targetCell
      ? cellsFrom(start, files.length, occupied, desktopController.cols())
      : [];
    for (const [i, file] of files.entries()) {
      if (entries.length >= 60 || file.size > 30 * 1024 * 1024) {
        skipped++;
        continue;
      }
      const info = await inspect(file);
      const item = {
        id: crypto.randomUUID(),
        file,
        name: file.name,
        url: URL.createObjectURL(file),
        viewer: info.image ? "image" : viewerType(file),
        ...info,
      };
      if (cells[i]) item.cell = cells[i];
      entries.push(item);
    }
    render();
    if (skipped)
      notify(
        `${skipped} dosya eklenmedi. Sınır: dosya başına 30 MB, masaüstünde 60 dosya.`,
      );
  } finally {
    busy = false;
  }
}
function menu(x, y, folderView = null) {
  const m = $("#contextMenu");
  closeStart();
  m.replaceChildren();
  const list = entries.filter((e) => selected.has(e.id));
  const allImages = list.length > 0 && list.every((e) => e.image);
  const icons = {
    "new-folder": "📁", "image-copy": "▣", "move-folder": "📁",
    "export-selection": "↗", "pdf-submit-ready": "▤",
    "pdf-compress": "⇥", "pdf-repair": "⚒",
    "pdf-merge": "⊞", "pdf-batch": "▥", "media-merge": "⊞",
    "media-quick": "✂", "media-play": "▶", "media-editor": "🎬",
  };
  const add = (text, fn, disabled = false, action = "") => {
    const b = document.createElement("button");
    if (action) b.dataset.action = action;
    const leading = text.match(/^([\p{S}\uFE0F\u200D]+)\s+/u);
    const name = leading ? text.slice(leading[0].length) : text;
    const shortcut = name.match(/\s{2,}(F\d+|Ctrl\+[^\s]+)$/);
    const glyph = document.createElement("span");
    glyph.className = "menu-icon";
    glyph.setAttribute("aria-hidden", "true");
    glyph.textContent = icons[action] || (action.startsWith("sort-") ? "↕" : leading?.[1] || "");
    const label = document.createElement("span");
    label.textContent = shortcut ? name.slice(0, shortcut.index) : name;
    b.append(glyph, label);
    if (shortcut) {
      const key = document.createElement("span");
      key.className = "menu-shortcut";
      key.textContent = shortcut[1];
      b.append(key);
    }
    b.disabled = disabled;
    b.onclick = () => {
      m.hidden = true;
      fn();
    };
    m.append(b);
  };
  const caption = document.createElement("div");
  caption.className = "menu-caption";
  caption.textContent = list.length
    ? t("menu_selected", { count: list.length })
    : "MyFileDesktop";
  m.append(caption);
  if (!list.length) {
    if (native) {
      add(
        "Yeni klasör",
        async () => {
          const name = await promptWorkspaceName("Klasör adı");
          if (name) {
            try {
              await native.createFolder(name, activeFolderId);
              await refreshNative();
            } catch (e) {
              notify(e.message);
            }
          }
        },
        false,
        "new-folder",
      );
      add(t("menu_add_folder"), () => pickNative(true));
    }
    add(t("menu_add_files"), () =>
      native ? pickNative() : $("#fileInput").click(),
    );
    add(
      t("menu_select_all"),
      () => {
        childrenOf(entries, activeFolderId).forEach((e) => selected.add(e.id));
        render();
      },
      !entries.length,
    );
    for (const [key, label] of [
      ["name", "Ada göre sırala"],
      ["type", "Türe göre sırala"],
      ["size", "Boyuta göre sırala"],
      ["modified", "Tarihe göre sırala"],
    ])
      add(
        label,
        () => {
          if (folderView) {
            folderView.sort(key, "asc");
            return;
          }
          const count = desktopController.cols();
          sortWorkspaceEntries(childrenOf(entries, null), key).forEach(
            (e, i) => (e.cell = { x: i % count, y: Math.floor(i / count) }),
          );
          render();
        },
        false,
        "sort-" + key,
      );
    positionMenu(m, x, y);
    return;
  }
  if (list.length >= 2 && list.every((e) => e.image || e.isImage)) {
    add(
      t("menu_collage") || "🖼 Kolaj Oluştur",
      () => createCollageWindow(list),
      false,
      "collage-create",
    );
  }
  add(t("menu_open"), () => openFiles(list.map((e) => e.id)));
  if (
    list.length === 1 &&
    (list[0].image || list[0].isImage || list[0].previewImage)
  ) {
    add(
      t("menu_copy_image"),
      () => copyEntryToClipboard(list[0]),
      false,
      "image-copy",
    );
  }
  if (!native && list.every(isOffice))
    add(t("menu_pdf_convert_web"), () =>
      notify("Office conversions are available in the desktop application."),
    );
  const allMedia = list.length > 0 && list.every((e) => !!mediaKind(e));
  if (native) {
    if (list.every(isOffice))
      add(
        t("menu_pdf_convert"),
        () => nativeUI.convertPDF(),
        false,
        "pdf-convert",
      );
    if (list.every((e) => e.isImage || e.image || e.previewImage))
      add(
        t("menu_pdf_create"),
        () => nativeUI.convertPDF(),
        false,
        "pdf-create",
      );
    if (list.every((e) => e.image || e.isImage))
      add(
        t("menu_edit"),
        () => {
          if (list.length === 1) {
            createPaintWorkspace(list[0]);
          } else {
            openFiles(list.map((e) => e.id));
          }
        },
        false,
        "image-paint",
      );
    if (!allMedia && !list.some(isFolder)) {
      add(t("menu_tools"), () => nativeUI.tools());
    }
    if (list.length > 1)
      add(t("menu_batch_rename"), () => nativeUI.batchRename());
    if (!list.some(isFolder))
      add(t("menu_reveal"), () => native.reveal(list[0].id), list.length !== 1);
    add(
      "Klasöre taşı",
      async () => {
        const dest = await chooseDestination(native, {
          folderId: activeFolderId,
          move: true,
        });
        if (dest)
          await moveToFolder(
            list.map((e) => e.id),
            dest.folderId,
          );
      },
      false,
      "move-folder",
    );
    add(
      "Uygulama dışına aktar",
      () =>
        exportWorkspace(
          native,
          list.map((e) => e.id),
          notify,
        ).catch((e) => notify(e.message)),
      false,
      "export-selection",
    );
  }
  add(t("menu_rename"), () => renameFile(list[0].id), list.length !== 1);
  add(t("menu_duplicate"), () => duplicateFiles(list));
  m.append(document.createElement("hr"));
  if (allImages) {
    if (list.length === 1) {
      add(
        t("menu_rembg") || "🪄 Arka Planı Kaldır (AI)",
        () => createBgRemovalWindow(list[0]),
        false,
        "image-rembg",
      );
    }
  }
  if (
    list.length === 1 &&
    (list[0].image ||
      list[0].isImage ||
      list[0].previewImage ||
      (list[0].name && list[0].name.toLowerCase().endsWith(".pdf")))
  ) {
    add(
      t("menu_ocr") || "🔍 Metni Tanı (OCR)",
      () => native && list[0].ext === "pdf"
        ? openFiles([list[0].id], { action: "ocr" })
        : openOcrDialog(list[0]),
      false,
      "ocr-read",
    );
  }
  if (allImages) {
    add(
      t("menu_convert_quality"),
      () => openOperation("convert"),
      false,
      "image-convert",
    );
    if (native) {
      add(
        t("menu_compress"),
        () => nativeUI.tools("image.compress"),
        false,
        "image-compress",
      );
      add(
        t("menu_strip"),
        () => nativeUI.tools("image.strip"),
        false,
        "image-strip",
      );
    }
    add(t("menu_resize"), () => openOperation("resize"), false, "image-resize");
    add(t("menu_rotate"), () => openOperation("rotate"), false, "image-rotate");
    add(
      t("menu_merge"),
      () => openOperation("merge"),
      list.length < 2,
      "image-merge",
    );
  }
  const allPDFs =
    list.length > 0 &&
    list.every((e) => e.name.toLowerCase().endsWith(".pdf") || e.ext === "pdf");
  if (native && list.every((e) => e.ext === "pdf" || e.isImage || isOffice(e))) {
    add("Gönderime hazırla", () => openFiles([list[0].id], {
      action: "startSubmission", ids: list.map((e) => e.id),
    }), false, "pdf-submit-ready");
  }
  if (allPDFs && native) {
    add(
      t("menu_pdf_workspace"),
      () => openFiles(list.map((e) => e.id)),
      false,
      "pdf-workspace",
    );
    add(
      t("menu_pdf_images"),
      () => openFiles([list[0].id], list.length > 1
        ? { action: "batch", ids: list.map((e) => e.id), output: "png" }
        : { action: "export-png" }),
      false,
      "pdf-images",
    );
    add("PDF sıkıştır", () => openFiles([list[0].id], list.length > 1
      ? { action: "batch", ids: list.map((e) => e.id), output: "compress" }
      : { action: "compress" }), false, "pdf-compress");
    if (list.length === 1) {
      add("PDF’yi onar", () => openFiles([list[0].id], { action: "repair" }), false, "pdf-repair");
    }
    if (list.length > 1) {
      add("PDF’leri birleştir", () => openFiles([list[0].id], { action: "merge", ids: list.slice(1).map((e) => e.id) }), false, "pdf-merge");
      add("PDF’leri toplu işle", () => openFiles([list[0].id], { action: "batch", ids: list.map((e) => e.id) }), false, "pdf-batch");
    }
  }
  if (allMedia && native) {
    if (list.length > 1)
      add(
        "Dosyaları birleştir · sıralama ve önizleme",
        () => nativeUI.tools("media.merge"),
        false,
        "media-merge",
      );
    if (list.length === 1)
      add(
        "Hızlı Düzenle",
        () => createMediaTrimmerWindow(list[0]),
        false,
        "media-quick",
      );
    add(
      t("menu_open_player"),
      () => openFiles([list[0].id]),
      false,
      "media-play",
    );
    add(
      t("menu_edit_studio"),
      () => createMediaEditorWindow(list[0]),
      false,
      "media-editor",
    );
  }
  m.append(document.createElement("hr"));
  if (!native)
    add(t("menu_download"), () => download(list[0]), list.length !== 1);
  add(
    t("menu_select_all"),
    () => {
      childrenOf(entries, activeFolderId).forEach((e) => selected.add(e.id));
      render();
    },
    !entries.length,
  );
  add(
    t("menu_clear_selection"),
    () => {
      selected.clear();
      render();
    },
    !list.length,
  );
  add(t("menu_properties"), () => openOperation("info"), !list.length);
  add(
    t("menu_remove"),
    () => removeEntries(list).catch((e) => notify(e.message)),
    !list.length,
  );
  positionMenu(m, x, y);
}
function positionMenu(m, x, y) {
  m.hidden = false;
  const r = m.getBoundingClientRect();
  m.style.left = Math.max(4, Math.min(x, innerWidth - r.width - 5)) + "px";
  m.style.top = Math.max(4, Math.min(y, $(".taskbar").getBoundingClientRect().top - r.height - 4)) + "px";
}
function download(e) {
  if (native) return native.saveAs(e.id).catch((err) => notify(err.message));
  const a = document.createElement("a");
  a.href = e.url;
  a.download = e.name;
  a.click();
}
let webEstimateTimer,webEstimateGeneration=0;
const webImageCache=new Map();
function webOutputOptions(){return {operation,format:$("#format").value,quality:Number($("#quality").value)/100,background:$("#background").value,width:operation==="resize"?Number($("#width").value):0,direction:$("#direction")?.value||"vertical"};}
async function webOutput(group,options){
 const key=JSON.stringify([group.map(e=>[e.id,e.file.size,e.file.lastModified]),options]);
 if(webImageCache.has(key))return webImageCache.get(key);
 const result=await prepareWebImage(group,options);
 if(result.blob.size<32*1024**2){while(webImageCache.size>=3)webImageCache.delete(webImageCache.keys().next().value);webImageCache.set(key,result);}
 return result;
}
function scheduleWebEstimate(){
 const generation=++webEstimateGeneration;clearTimeout(webEstimateTimer);
 const row=$("#webOutputEstimate");if(!row)return;row.textContent="Boyut hesaplanıyor…";
 webEstimateTimer=setTimeout(async()=>{
  try{
   const options=webOutputOptions(),groups=operation==="merge"?[targets]:targets.map(e=>[e]);
   let total=0;const texts=[];
   for(const group of groups){
    if(generation!==webEstimateGeneration||!$("#window").open||busy)return;
    const result=await webOutput(group,options);total+=result.blob.size;
    texts.push((group.length===1?group[0].name:"Birleştirilmiş")+" · "+formatBytes(group.reduce((n,e)=>n+e.file.size,0))+" → Yaklaşık "+formatBytes(result.blob.size));
   }
   if(generation===webEstimateGeneration&&$("#window").open){row.textContent=texts.join("\n")+(groups.length>1?"\nToplam · "+formatBytes(total):"");row.style.whiteSpace="pre-line";}
  }catch(e){if(generation===webEstimateGeneration)row.textContent="Boyut hesaplanamadı · "+e.message;}
 },700);
}
$("#window").addEventListener("close",()=>{webEstimateGeneration++;clearTimeout(webEstimateTimer);webImageCache.clear();});
function openOperation(op) {
  if (native && op !== "info")
    return nativeUI.tools("image." + op).catch((err) => notify(err.message));
  if (busy) return notify("Dosyalar işleniyor, lütfen bekle.");
  operation = op;
  targets = entries.filter((e) => selected.has(e.id));
  $("#windowTitle").textContent = labels[op];
  $("#execute").hidden = op === "info";
  $("#execute").disabled = false;
  $("#execute").textContent = "Uygula";
  const body = $("#windowBody");
  body.replaceChildren();
  const p = document.createElement("p");
  p.textContent = `${targets.length} dosya seçili. Orijinal dosyalar korunur; çıktılar masaüstüne eklenir.`;
  body.append(p);
  if (op === "info") {
    for (const e of targets) {
      const p = document.createElement("p");
      p.textContent = `${e.name} — ${size(e.file.size)}${e.image ? ` · ${e.width} × ${e.height} px` : ` · ${e.reason}`}`;
      body.append(p);
    }
  } else {
    if (op === "merge") {
      body.insertAdjacentHTML(
        "beforeend",
        '<label for="direction">Yerleşim</label><select id="direction"><option value="vertical">Alt alta</option><option value="horizontal">Yan yana</option></select><p>Görseller ölçeklenmez. Boş alanlar arka plan rengiyle doldurulur.</p><div id="order"></div>',
      );
      renderOrder();
    }
    if (op === "resize") {
      body.insertAdjacentHTML(
        "beforeend",
        '<label for="width">Hedef genişlik (px)</label><input id="width" type="number" min="1" max="16000" value="1200" required><p>En-boy oranı korunur. Yükseklik her dosya için hesaplanır.</p>',
      );
    }
    body.insertAdjacentHTML(
      "beforeend",
      '<label for="format">Çıktı formatı</label><select id="format"><option value="png">PNG — kayıpsız kodlama</option><option value="jpg">JPG — daha küçük dosya</option><option value="webp">WebP — verimli sıkıştırma</option></select><div id="qualityRow" hidden><label for="quality">Kalite: <span id="qualityValue">92</span>%</label><input id="quality" type="range" min="10" max="100" value="92"></div><label for="background">Arka plan rengi (JPG ve birleştirmedeki boşluklar)</label><input id="background" type="color" value="#ffffff"><p class="notice">JPG şeffaflığı kaldırır. JPG / WebP kayıplı kodlanır; dosya boyutunun küçülmesi garanti edilmez. EXIF ve diğer metadata korunmaz; renk profilleri değişebilir. Animasyonlu dosyalar dönüştürülmez.</p>',
    );
    $("#format").onchange = () =>
      ($("#qualityRow").hidden = $("#format").value === "png");
    $("#quality").oninput = () =>
      ($("#qualityValue").textContent = $("#quality").value);
  }
  if(op!=="info"){
    const row=document.createElement("p");row.id="webOutputEstimate";row.className="notice";body.append(row);
    body.oninput=body.onchange=()=>scheduleWebEstimate();
  }
  $("#window").showModal();
  if(op!=="info")scheduleWebEstimate();
}
function renderOrder() {
  const root = $("#order");
  root.replaceChildren();
  targets.forEach((e, i) => {
    const row = document.createElement("div");
    row.className = "order-row";
    const text = document.createElement("span");
    text.textContent = `${i + 1}. ${e.name}`;
    row.append(text);
    for (const [delta, symbol] of [
      [-1, "↑"],
      [1, "↓"],
    ]) {
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = symbol;
      b.setAttribute(
        "aria-label",
        e.name + (delta < 0 ? " yukarı taşı" : " aşağı taşı"),
      );
      b.disabled = i + delta < 0 || i + delta >= targets.length;
      b.onclick = () => {
        [targets[i], targets[i + delta]] = [targets[i + delta], targets[i]];
        renderOrder();
      };
      row.append(b);
    }
    root.append(row);
  });
}
function canvas(w, h) {
  if (
    !Number.isInteger(w) ||
    !Number.isInteger(h) ||
    w < 1 ||
    h < 1 ||
    w * h > 24000000 ||
    w > 16000 ||
    h > 16000
  )
    throw new Error(
      "Çıktı sınırı aşıldı: en fazla 24 MP ve kenar başına 16000 px. Daha küçük boyut veya daha az görsel seç.",
    );
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  return c;
}
async function encode(c, format, quality) {
  const blob = await new Promise((resolve) =>
    c.toBlob(resolve, formats[format], quality),
  );
  if (!blob || blob.type !== formats[format])
    throw new Error(
      "Tarayıcın bu çıktı formatını desteklemiyor. PNG seçerek tekrar dene.",
    );
  const check = await createImageBitmap(blob);
  try {
    if (check.width !== c.width || check.height !== c.height)
      throw new Error("Çıktı boyut doğrulaması başarısız.");
  } finally {
    check.close();
  }
  return blob;
}
$("#operationForm").onsubmit = async (ev) => {
  ev.preventDefault();
  if (busy) return;
  busy = true;
  $("#execute").disabled = true;
  $("#execute").textContent = "İşleniyor…";
  $("#cancel").disabled = true;
  $("#closeWindow").disabled = true;
  const generated = [];
  try {
    const format = $("#format").value,
      quality = Number($("#quality").value) / 100,
      bg = $("#background").value;
    const width = operation === "resize" ? Number($("#width").value) : 0;
    const groups = operation === "merge" ? [targets] : targets.map((e) => [e]);
    if (entries.length + groups.length > 60)
      throw new Error(
        "Masaüstünde en fazla 60 dosya tutulabilir. Önce birkaç dosyayı kaldır.",
      );
    for (const group of groups) {
      const {blob,width:w,height:h}=await webOutput(group,{operation,format,quality,background:bg,width,direction:$("#direction")?.value||"vertical"});
      const base =
        operation === "merge"
          ? "birlestirilmis"
          : group[0].name.replace(/\.[^.]+$/, "");
      const name = `${base}-${operation}.${format}`;
      if (blob.size > 30 * 1024 * 1024)
        throw new Error(
          "Çıktı 30 MB sınırını aşıyor. Daha küçük boyut veya kalite seç.",
        );
      const file = new File([blob], name, { type: blob.type });
      generated.push({
        id: crypto.randomUUID(),
        file,
        name,
        image: true,
        width: w,
        height: h,
        type: blob.type,
        output: true,
      });
      await new Promise((r) => setTimeout(r, 0));
    }
    for (const e of generated) e.url = URL.createObjectURL(e.file);
    entries.push(...generated);
    selected.clear();
    generated.forEach((e) => selected.add(e.id));
    render();
    $("#windowTitle").textContent = "✓ İşlem tamamlandı";
    const body = $("#windowBody");
    body.replaceChildren();
    const p = document.createElement("p");
    p.textContent = `${generated.length} çıktı oluşturuldu. Dosyalar yeniden açılarak boyutları doğrulandı. İndirmeden önce görünümünü kontrol edebilirsin.`;
    body.append(p);
    const results = document.createElement("div");
    results.className = "results";
    for (const e of generated) {
      const a = document.createElement("a");
      a.href = e.url;
      a.download = e.name;
      a.textContent = `↓ ${e.name} (${size(e.file.size)})`;
      results.append(a);
    }
    body.append(results);
    $("#execute").hidden = true;
    $("#cancel").textContent = "Kapat";
  } catch (err) {
    notify(err.message || "İşlem başarısız. Orijinal dosyaların korundu.");
  } finally {
    busy = false;
    $("#execute").disabled = false;
    $("#execute").textContent = "Uygula";
    $("#cancel").disabled = false;
    $("#closeWindow").disabled = false;
  }
};
function closeWindow() {
  if (!busy) {
    $("#window").close();
    $("#cancel").textContent = "Vazgeç";
  }
}
$("#cancel").onclick = closeWindow;
$("#closeWindow").onclick = closeWindow;
$("#window").addEventListener("cancel", (e) => {
  if (busy) e.preventDefault();
});
for (const id of ["upload", "uploadHero"])
  $("#" + id).onclick = () => (native ? pickNative() : $("#fileInput").click());
$("#fileInput").onchange = async (ev) => {
  await addFiles([...ev.target.files]);
  ev.target.value = "";
};
$("#selection").onclick = (ev) => menu(ev.clientX, innerHeight - 400);
function positionStartMenu() {
  const panel = $("#startMenu");
  if (panel.hidden) return;
  const button = $("#start").getBoundingClientRect();
  panel.style.setProperty("--start-menu-left", `${button.left}px`);
  panel.style.setProperty("--start-menu-bottom", `${innerHeight - button.top + 4}px`);
}
window.addEventListener("resize", positionStartMenu);
$("#start").onclick = () => {
  const hidden = !$("#startMenu").hidden;
  $("#contextMenu").hidden = true;
  $("#startMenu").hidden = hidden;
  $("#start").setAttribute("aria-expanded", String(!hidden));
  if (!hidden) {
    positionStartMenu();
    modernLauncher?.open();
  }
};
document.addEventListener("pointerdown", (ev) => {
  if (!ev.target.closest("#contextMenu")) $("#contextMenu").hidden = true;
  if (!ev.target.closest("#startMenu") && !ev.target.closest("#start"))
    closeStart();
});
async function copyEntryToClipboard(entry) {
  if (!entry) return;
  try {
    const src =
      entry.url ||
      entry.previewURL ||
      (entry.nativeId || entry.id
        ? `cxp://app/asset/${entry.nativeId || entry.id}?t=${Date.now()}`
        : null);
    if (!src) return;
    const img = new Image();
    img.crossOrigin = "anonymous";
    const ok = await new Promise((res) => {
      img.onload = () => res(true);
      img.onerror = () => res(false);
      img.src = src;
    });
    if (!ok || !img.naturalWidth) {
      notify("Görsel panoya kopyalanamadı.");
      return;
    }
    const c = document.createElement("canvas");
    c.width = img.naturalWidth;
    c.height = img.naturalHeight;
    c.getContext("2d").drawImage(img, 0, 0);
    const dataUrl = c.toDataURL("image/png");
    window.__cxpClipboard = {
      dataUrl,
      width: c.width,
      height: c.height,
      timestamp: Date.now(),
    };
    if (native?.writeClipboard) {
      await native.writeClipboard({
        type: "image",
        dataUrl,
        ext: "png",
      });
    } else if (navigator.clipboard && window.ClipboardItem) {
      const blob = await new Promise((res) => c.toBlob(res, "image/png"));
      if (blob) {
        await navigator.clipboard.write([
          new ClipboardItem({ "image/png": blob }),
        ]);
      }
    }
    notify(`✓ ${entry.name} panoya kopyalandı.`);
  } catch (err) {
    notify(err.message || "Görsel kopyalanamadı.");
  }
}

document.addEventListener("keydown", (ev) => {
  if (ev.key === "Escape") {
    $("#contextMenu").hidden = true;
    closeStart();
    return;
  }
  const active = document.activeElement;
  if (
    active &&
    (active.tagName === "INPUT" ||
      active.tagName === "TEXTAREA" ||
      active.isContentEditable ||
      active.closest(".renaming"))
  ) {
    return;
  }
  if (document.querySelector(".xp-window.active:not([hidden])")) {
    return;
  }
  if (
    (ev.ctrlKey || ev.metaKey) &&
    (ev.key.toLowerCase() === "c" || ev.code === "KeyC")
  ) {
    const chosen = entries.filter((e) => selected.has(e.id));
    if (
      chosen.length === 1 &&
      (chosen[0].image || chosen[0].isImage || chosen[0].previewImage)
    ) {
      ev.preventDefault();
      copyEntryToClipboard(chosen[0]);
    }
  }
});
// Only external file drags (e.g. from Explorer/Finder) show the drop overlay.
// In-app drags such as reordering PDF page cards must not be intercepted.
const hasFiles = (ev) => [...(ev.dataTransfer?.types || [])].includes("Files");
let dragDepth = 0;
document.addEventListener("dragenter", (ev) => {
  if (!hasFiles(ev)) return;
  ev.preventDefault();
  dragDepth++;
  document.body.classList.add("dragging");
});
document.addEventListener("dragover", (ev) => {
  if (hasFiles(ev)) ev.preventDefault();
});
document.addEventListener("dragleave", (ev) => {
  if (!hasFiles(ev)) return;
  if (--dragDepth <= 0) {
    dragDepth = 0;
    document.body.classList.remove("dragging");
  }
});
document.addEventListener("drop", (ev) => {
  if (!hasFiles(ev)) return;
  ev.preventDefault();
  dragDepth = 0;
  document.body.classList.remove("dragging");
  const cell = desktopController?.cellAt
    ? desktopController.cellAt(ev.clientX, ev.clientY)
    : null;
  addFiles([...ev.dataTransfer.files], cell);
});
window.addEventListener("paste", async (ev) => {
  const active = document.activeElement;
  if (
    active &&
    (active.tagName === "INPUT" ||
      active.tagName === "TEXTAREA" ||
      active.isContentEditable ||
      active.closest(".renaming"))
  ) {
    return;
  }
  if (document.querySelector(".xp-window.active:not([hidden])")) {
    return;
  }
  const filesToAdd = [];
  const items = ev.clipboardData?.items || [];
  for (const item of items) {
    if (item.type && item.type.startsWith("image/")) {
      const blob = item.getAsFile();
      if (blob) {
        const ext = blob.type.split("/")[1] || "png";
        const now = new Date();
        const stamp = now
          .toISOString()
          .slice(0, 19)
          .replace(/T/, " ")
          .replace(/:/g, ".");
        const prefix = t("pasted_prefix");
        const name = `${prefix} ${stamp}.${ext === "jpeg" ? "jpg" : ext}`;
        const file = new File([blob], name, { type: blob.type });
        filesToAdd.push(file);
      }
    } else if (item.kind === "file") {
      const file = item.getAsFile();
      if (file) filesToAdd.push(file);
    }
  }
  if (
    !filesToAdd.length &&
    (native?.readClipboard || window.__cxpClipboard?.dataUrl)
  ) {
    try {
      const clip = native?.readClipboard
        ? await native.readClipboard()
        : { type: "image", dataUrl: window.__cxpClipboard.dataUrl, ext: "png" };
      if (clip && clip.type === "image" && (clip.buffer || clip.dataUrl)) {
        let rawBuffer = clip.buffer;
        if (!rawBuffer && clip.dataUrl) {
          const b64 = clip.dataUrl.split(",")[1];
          const bin = atob(b64);
          const u8 = new Uint8Array(bin.length);
          for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
          rawBuffer = u8;
        }
        const now = new Date();
        const stamp = now
          .toISOString()
          .slice(0, 19)
          .replace(/T/, " ")
          .replace(/:/g, ".");
        const name = `${t("pasted_prefix")} ${stamp}.${clip.ext || "png"}`;
        const item = await native.saveBlob(rawBuffer, name);
        const hydrated = await hydrate(item);
        const centerCell = desktopController?.cellAt
          ? desktopController.cellAt(
              window.innerWidth / 2,
              window.innerHeight / 2,
            )
          : null;
        if (centerCell) hydrated.cell = centerCell;
        entries.push(hydrated);
        selected.clear();
        selected.add(hydrated.id);
        render();
        showBalloon({
          title: t("balloon_pasted_title"),
          message: t("balloon_pasted_msg", { name }),
          actions: [],
        });
        return;
      }
    } catch {}
  }
  if (filesToAdd.length) {
    ev.preventDefault();
    const centerCell = desktopController?.cellAt
      ? desktopController.cellAt(window.innerWidth / 2, window.innerHeight / 2)
      : null;
    await addFiles(filesToAdd, centerCell);
    selected.clear();
    const last = entries[entries.length - 1];
    if (last) selected.add(last.id);
    render();
    showBalloon({
      title: t("balloon_pasted_title"),
      message: t("balloon_pasted_msg", { name: filesToAdd[0].name }),
      actions: [],
    });
  }
});
function tick() {
  const locale = lang === "tr" ? "tr-TR" : "en-US";
  $("#clock").textContent = new Date().toLocaleTimeString(locale, {
    hour: "2-digit",
    minute: "2-digit",
  });
}
tick();
setInterval(tick, 30000);
render();

function closeStart() {
  $("#startMenu").hidden = true;
  $("#start").setAttribute("aria-expanded", "false");
}
for (const button of document.querySelectorAll("[data-start]"))
  button.onclick = () => {
    const action = button.dataset.start;
    closeStart();
    if (action === "upload")
      return native ? pickNative() : $("#fileInput").click();
    if (action === "paint") {
      createPaintWindow();
      return;
    }
    if (action === "studio") {
      createMediaEditorWindow();
      return;
    }
    if (action === "appearance") return openAppearance();
    if (action === "close") return $("#start").focus();
    if (action === "desktop") {
      document.querySelector(".file")?.focus();
      return;
    }
    if (action === "select") {
      entries.forEach((e) => selected.add(e.id));
      render();
      return;
    }
    if (action === "help")
      return notify(
        "Dosyalarını sürükle veya yükle. Boş alanda sürükleyerek birkaçını seç; çift tıkla aç veya sağ tıkla işlem menüsünü aç. Çıktıları sayfayı yenilemeden indir.",
      );
    const chosen = entries.filter((e) => selected.has(e.id));
    if (!chosen.length) return notify("Önce masaüstünden bir dosya seç.");
    if (action !== "info" && !chosen.every((e) => e.image))
      return notify("Bu işlem için yalnızca desteklenen görselleri seç.");
    if (action === "merge" && chosen.length < 2)
      return notify("Birleştirmek için en az iki görsel seç.");
    openOperation(action);
  };

function renameFile(id) {
  if (busy) return notify("İşlem bitince yeniden adlandırabilirsin.");
  const e = entries.find((e) => e.id === id),
    el =
      document.querySelector(`.xp-window.active .file[data-id="${id}"]`) ||
      document.querySelector(`.file[data-id="${id}"]`);
  if (!e || !el) return;
  if (el.querySelector("input")) return el.querySelector("input").focus();
  selected.clear();
  selected.add(id);
  desktopController.sync();
  const input = document.createElement("input");
  input.className = "rename-input";
  input.setAttribute("aria-label", "Yeni dosya adı");
  input.value = isFolder(e) ? e.name : splitName(e.name).stem;
  input.maxLength = 200;
  input.title = "Enter: kaydet · Esc: vazgeç · Uzantı korunur";
  el.classList.add("renaming");
  el.append(input);
  const r = el.getBoundingClientRect();
  const scale = r.width / el.offsetWidth || 1;
  const space = document.documentElement.clientWidth - r.left - 4;
  input.style.left = Math.min(0, (space - input.getBoundingClientRect().width) / scale) + "px";
  let done = false,
    pending = false;
  const cancel = () => {
    if (done) return;
    done = true;
    input.remove();
    el.classList.remove("renaming");
    el.focus({ preventScroll: true });
  };
  const commit = async () => {
    if (done || pending) return;
    pending = true;
    try {
      let name = isFolder(e)
        ? validEntryName(input.value)
        : renamedName(
            e.name,
            input.value,
            entries
              .filter(
                (other) => other.id !== id && parentOf(other) === parentOf(e),
              )
              .map((other) => other.name),
          );
      if (
        entries.some(
          (other) =>
            other.id !== id &&
            parentOf(other) === parentOf(e) &&
            other.name.toLocaleLowerCase("tr") === name.toLocaleLowerCase("tr"),
        )
      )
        throw Error("Bu klasörde aynı ad zaten var.");
      if (native) name = (await native.renameEntry(id, name, e.revision)).name;
      e.name = name;
      if (e.file instanceof File)
        e.file = new File([e.file], name, {
          type: e.file.type,
          lastModified: e.file.lastModified,
        });
      else e.file.name = name;
      windowManager.rename(id, name);
      cancel();
      render();
    } catch (err) {
      notify(err.message);
      input.setAttribute("aria-invalid", "true");
      input.focus();
    } finally {
      pending = false;
    }
  };
  input.onkeydown = (ev) => {
    ev.stopPropagation();
    if (ev.key === "Enter") {
      ev.preventDefault();
      commit();
    } else if (ev.key === "Escape") {
      ev.preventDefault();
      cancel();
    }
  };
  input.onblur = commit;
  input.focus();
  input.select();
}
function duplicateFiles(list) {
  if (native) {
    native
      .duplicate(list.map((e) => e.id))
      .then(async (added) => {
        for (const e of added) upsertEntry(await hydrate(e));
        render();
      })
      .catch((err) => notify(err.message));
    return;
  }
  if (busy) return notify("İşlem bitince kopyalayabilirsin.");
  if (entries.length + list.length > 60)
    return notify("Masaüstünde en fazla 60 dosya tutulabilir.");
  selected.clear();
  for (const source of list) {
    const name = copyName(
      source.name,
      entries.map((e) => e.name),
    );
    const file = new File([source.file], name, { type: source.file.type });
    const e = {
      ...source,
      id: crypto.randomUUID(),
      name,
      file,
      url: URL.createObjectURL(file),
      cell: null,
      output: true,
    };
    entries.push(e);
    selected.add(e.id);
  }
  render();
}

async function pickNative(folder = false) {
  try {
    const added = await native[folder ? "selectFolder" : "selectFiles"]({
      folderId: activeFolderId,
    });
    for (const e of added) upsertEntry(await hydrate(e));
    render();
    return added;
  } catch (err) {
    notify(err.message);
  }
}
async function refreshNative({ metadata = false } = {}) {
  if (refreshing) {
    refreshPending = true;
    refreshMetadata ||= metadata;
    return;
  }
  refreshing = true;
  try {
    const state = await native.state();
    const remaining = new Set(state.entries.map((e) => e.id));
    for (let i = entries.length - 1; i >= 0; i--)
      if (!remaining.has(entries[i].id)) {
        windowManager.close(entries[i].id);
        entries.splice(i, 1);
      }
    for (const e of state.entries) {
      const existing = entries.find((x) => x.id === e.id);
      if (existing) {
        if (existing.revision !== e.revision) {
          const updated = await hydrate(e);
          Object.assign(existing, updated);
          window.dispatchEvent(
            new CustomEvent("cxp:entry-updated", { detail: existing }),
          );
        }
        existing.parentId = e.parentId || null;
        if (
          existing.name !== e.name &&
          !document.querySelector(`.file[data-id="${e.id}"] .rename-input`)
        ) {
          existing.name = e.name;
          if (existing.file instanceof File)
            existing.file = new File([existing.file], e.name, {
              type: existing.file.type,
              lastModified: existing.file.lastModified,
            });
          else if (existing.file) existing.file.name = e.name;
          windowManager.rename(e.id, e.name);
        }
        if (metadata) {
          existing.name = e.name;
          windowManager.rename(e.id, e.name);
        }
      } else upsertEntry(await hydrate(e));
    }
    rootEntries.splice(0, rootEntries.length, ...childrenOf(entries, null));
    desktopController.render();
    for (const r of windowManager.records.values()) r.dispose?.refresh?.();
    $("#welcome").hidden = entries.length > 0;
  } finally {
    refreshing = false;
    if (refreshPending) {
      refreshPending = false;
      const metadata = refreshMetadata;
      refreshMetadata = false;
      void refreshNative({ metadata }).catch((err) => notify(err.message));
    }
  }
}
function scheduleNativeSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    const ui = {
      folderViews,
      windows: [...windowManager.records.values()]
        .filter((r) => !r.id.startsWith("system-"))
        .map((r) => ({
          id: r.id,
          x: r.x,
          y: r.y,
          width: r.width,
          height: r.height,
          minimized: r.minimized,
          maximized: r.maximized,
        })),
      edits: Object.fromEntries(
        entries.filter((e) => e.editHistory).map((e) => [e.id, e.editHistory]),
      ),
    };
    native
      .saveWorkspace(
        entries.map((e) => ({
          id: e.id,
          cell: e.cell,
          revision: e.revision,
        })),
        ui,
      )
      .catch((err) => notify(err.message));
  }, 350);
}
// Tray Language indicator & dropdown
const trayLang = $("#trayLang");
const trayLangCode = $("#trayLangCode");
const langMenu = $("#langMenu");
const checkEn = $("#checkEn");
const checkTr = $("#checkTr");
if (trayLang && langMenu) {
  const syncLanguage = () => {
    trayLangCode.textContent = lang.toUpperCase();
    if (checkEn) checkEn.textContent = lang === "en" ? "\u2713" : "";
    if (checkTr) checkTr.textContent = lang === "tr" ? "\u2713" : "";
    for (const button of langMenu.querySelectorAll("[data-lang]"))
      button.setAttribute("aria-pressed", String(button.dataset.lang === lang));
    tick();
    syncSelection();
    native?.setLocale?.(lang).catch(() => {});
  };
  document.addEventListener("cxp:language", syncLanguage);
  syncLanguage();
  trayLang.onclick = (ev) => {
    ev.stopPropagation();
    const hidden = !langMenu.hidden;
    langMenu.hidden = hidden;
    trayLang.setAttribute("aria-expanded", String(!hidden));
    if (!hidden) {
      const rect = trayLang.getBoundingClientRect();
      langMenu.style.bottom = `${window.innerHeight - rect.top + 2}px`;
      langMenu.style.right = `${Math.max(4, window.innerWidth - rect.right - 2)}px`;
      langMenu.style.left = "auto";
    }
  };
  langMenu.querySelectorAll("[data-lang]").forEach((b) => {
    b.onclick = () => {
      setLanguage(b.dataset.lang);
      langMenu.hidden = true;
      trayLang.setAttribute("aria-expanded", "false");
      trayLang.focus();
    };
  });
  langMenu.addEventListener("keydown", (ev) => {
    if (ev.key !== "Escape") return;
    langMenu.hidden = true;
    trayLang.setAttribute("aria-expanded", "false");
    trayLang.focus();
  });
  document.addEventListener("pointerdown", (ev) => {
    if (!ev.target.closest("#langMenu") && !ev.target.closest("#trayLang")) {
      langMenu.hidden = true;
      trayLang.setAttribute("aria-expanded", "false");
    }
  });
}

// XP Balloon Tooltip
const trayBalloon = $("#trayBalloon");
const balloonClose = $("#balloonClose");
const balloonTitle = $("#balloonTitle");
const balloonMessage = $("#balloonMessage");
const balloonActions = $("#balloonActions");
let balloonTimer = null;
function showBalloon({ title, message, actions = [] }) {
  if (!trayBalloon) return;
  clearTimeout(balloonTimer);
  balloonTitle.textContent = title;
  balloonMessage.textContent = message;
  balloonActions.replaceChildren();
  for (const a of actions) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.textContent = a.label;
    btn.onclick = () => {
      trayBalloon.hidden = true;
      a.action();
    };
    balloonActions.append(btn);
  }
  trayBalloon.hidden = false;
  balloonTimer = setTimeout(() => {
    trayBalloon.hidden = true;
  }, 7000);
}
if (balloonClose) {
  balloonClose.onclick = () => {
    trayBalloon.hidden = true;
    clearTimeout(balloonTimer);
  };
}

if (native) {
  const state = await native.state();
  Object.assign(folderViews, state.ui.folderViews || {});
  for (const e of state.entries) {
    const entry = await hydrate(e);
    entry.editHistory = state.ui.edits?.[e.id];
    entries.push(entry);
  }
  nativeReady = true;
  render();
  for (const saved of state.ui.windows || []) {
    const e = entries.find((e) => e.id === saved.id);
    if (e && !e.missing) {
      openFiles([e.id]);
      const r = windowManager.records.get(e.id);
      Object.assign(r, saved);
      windowManager.layout?.(r);
      if (saved.minimized) {
        r.el.hidden = true;
        r.task.classList.remove("active");
      }
    }
  }
  for (const [id, key, fn] of [
    ["history", "job_history", () => nativeUI.jobs()],
    ["components", "components", () => nativeUI.packages()],
  ]) {
    const b = document.createElement("button");
    b.dataset.startNative = id;
    setStartCommandLabel(b, id, key);
    b.onclick = () => {
      closeStart();
      fn().catch((err) => notify(err.message));
    };
    $("#startMenu .start-places").append(b);
  }
  const trayJobs = $("#trayJobs");
  const trayJobsCount = $("#trayJobsCount");
  if (trayJobs) {
    trayJobs.onclick = () => nativeUI.jobs();
  }
  const knownJobs = new Map();
  const updateStatus = async () => {
    const state = await native.state();
    const active = state.jobs.filter((j) =>
      ["running", "queued", "validating"].includes(j.status),
    );
    if (trayJobs) {
      trayJobs.hidden = !active.length;
      trayJobsCount.textContent = String(active.length);
      trayJobs.title = t("tray_jobs_tooltip", { count: active.length });
      trayJobs.setAttribute(
        "aria-label",
        t("tray_jobs_tooltip", { count: active.length }),
      );
    }
    for (const j of state.jobs) {
      const prev = knownJobs.get(j.id);
      if (
        j.operation === "media.quick" &&
        [...document.querySelectorAll(".quick-media")].some((p) =>
          p.dataset.jobs?.includes("|" + j.id + "|"),
        )
      ) {
        knownJobs.set(j.id, { status: j.status });
        continue;
      }
      if (prev && ["running", "queued", "validating"].includes(prev.status)) {
        if (j.status === "completed" && j.outputs?.length) {
          const out = state.entries.find((e) => e.id === j.outputs[0]);
          const outName = out ? out.name : "output.pdf";
          showBalloon({
            title: t("balloon_done_title"),
            message: `✓ ${outName}`,
            actions: [
              {
                label: t("balloon_open"),
                action: () => openFiles([j.outputs[0]]),
              },
              {
                label: t("balloon_reveal"),
                action: () => native.reveal(j.outputs[0]),
              },
            ],
          });
        } else if (["failed", "interrupted"].includes(j.status)) {
          showBalloon({
            title: t("balloon_failed_title"),
            message: j.message || t("status_failed"),
            actions: [],
          });
        }
      }
      knownJobs.set(j.id, { status: j.status });
    }
  };
  native.onChange(() => updateStatus().catch(() => {}));
  updateStatus();
  $(".local-note").removeAttribute("data-i18n-html");
  $(".local-note").dataset.i18n = "local_note_native";
  $(".welcome-note").dataset.i18n = "welcome_note_native";
  window.addEventListener("pointerup", scheduleNativeSave);
  window.addEventListener("cxp-edit", scheduleNativeSave);
  if (state.warning) notify(state.warning);
  if (state.entries.some((e) => e.missing || e.changed))
    notify(
      "Bazı kaynaklar taşınmış veya değişmiş. İlgili dosyaları yeniden ekle.",
    );
  const openPending = async () => {
    const ids = await native.takeOpenProjects();
    if (ids.length) {
      await refreshNative();
      openFiles(ids);
    }
  };
  native.onOpenProjects(openPending);
  await openPending();
}

syncTray = mountTray({
  native,
  importFiles: () => showChoices("tray_import", [
    { key: "tray_choose_files", action: () => pickNative(false) },
    { key: "tray_choose_folder", action: () => pickNative(true) },
  ], notify),
  exportFiles: () => exportWorkspace(native, entries.filter((e) => selected.has(e.id)).map((e) => e.id), notify),
  canExport: () => entries.some((e) => selected.has(e.id)),
  play: () => {
    const active = [...windowManager.records.values()]
      .filter((record) => record.content.querySelector(".mp-header-bar"))
      .sort((a, b) => Number(b.el.style.zIndex) - Number(a.el.style.zIndex))[0];
    if (active) { windowManager.open(active.entry); return; }
    const media = entries.filter((e) => !e.missing && !e.changed && mediaKind(e));
    const chosen = media.filter((e) => selected.has(e.id));
    if (chosen.length === 1) return openFiles([chosen[0].id]);
    if (!media.length) return notify(t("tray_no_media"));
    showChoices("tray_pick_media", (chosen.length ? chosen : media).map((e) => ({
      label: e.name, action: () => openFiles([e.id]),
    })), notify);
  },
  studio: () => createMediaEditorWindow(),
  paint: () => {
    const image = selected.size === 1 && entries.find((entry) => selected.has(entry.id) && entry.image);
    return createPaintWorkspace(image || null);
  },
  documents: async () => {
    const pdfs = entries.filter((entry) => entry.ext === "pdf" && !entry.missing && !entry.changed);
    const chosen = pdfs.filter((entry) => selected.has(entry.id));
    if (chosen.length === 1) return openFiles([chosen[0].id]);
    const open = [...windowManager.records.values()].find((record) => record.content.querySelector(".pdf-pro"));
    if (!chosen.length && open) return windowManager.open(open.entry);
    if (!pdfs.length) {
      const added = await pickNative(false);
      const pdf = added?.find((entry) => entry.ext === "pdf");
      if (pdf) openFiles([pdf.id]);
      else if (added?.length) notify(t("tray_no_pdf"));
      return;
    }
    showChoices("tray_documents", (chosen.length ? chosen : pdfs).map((entry) => ({
      label: entry.name, action: () => openFiles([entry.id]),
    })), notify);
  },
  history: () => nativeUI.jobs(),
  components: () => nativeUI.packages(),
  settings: openAppearance,
  closeStart,
  notify,
});
modernLauncher = mountModernLauncher({ closeStart });
