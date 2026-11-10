import { createDesktop } from "./desktop.js";
import { t } from "./i18n.js";
import { shellIcon } from "./tray.js";
import {
  childrenOf,
  folderPath,
  isFolder,
  parentOf,
  normalizeFolderView,
  sortWorkspaceEntries,
  entryType,
} from "./shared/workspace-model.js";

const icons = {
  back: '<circle cx="12" cy="12" r="10" fill="#62a73c" stroke="#3f7c20"/><path d="m12 6-6 6 6 6v-4h6v-4h-6z" fill="white"/>',
  forward:
    '<circle cx="12" cy="12" r="10" fill="#62a73c" stroke="#3f7c20"/><path d="m12 6 6 6-6 6v-4H6v-4h6z" fill="white"/>',
  up: '<path d="M2 7h8l3 3h9v11H2z" fill="#ffda68" stroke="#b78b2a"/><path d="m12 2-6 6h4v8h4V8h4z" fill="#55933d" stroke="#3b7226"/>',
  folder:
    '<path d="M2 5h8l3 4h9v12H2z" fill="#f9d15b" stroke="#b18b29"/><path d="M3 10h19l-3 11H2z" fill="#ffe591" stroke="#b18b29"/>',
  view: '<rect x="3" y="3" width="18" height="18" fill="white" stroke="#527ba7"/><path d="M3 8h18M9 8v13M15 8v13M3 14h18" stroke="#527ba7"/><path d="M4 4h16v3H4z" fill="#82afe2"/>',
};
const svg = (name) =>
  `<svg viewBox="0 0 24 24" aria-hidden="true">${icons[name] || icons.folder}</svg>`;
const linePaths = {
  back: "m13 5-7 7 7 7M6 12h13",
  forward: "m11 5 7 7-7 7m7-7H5",
  up: "m5 11 7-7 7 7m-7-7v16",
  view: "M4 5h16v14H4zM4 10h16m-10 0v9",
  desktop: "M3 4h18v13H3zm9 13v3m-5 0h10",
};
const line = (name) =>
  linePaths[name]
    ? `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${linePaths[name]}"/></svg>`
    : shellIcon(name);
const toolIcon = (name, outline = name) =>
  `<span class="explorer-luna-icon">${svg(name)}</span><span class="explorer-line-icon">${line(outline)}</span>`;
const sizes = (n) =>
  n < 1024
    ? `${n} B`
    : n < 1024 ** 2
      ? `${(n / 1024).toLocaleString("tr", { maximumFractionDigits: 1 })} KB`
      : `${(n / 1024 ** 2).toLocaleString("tr", { maximumFractionDigits: 1 })} MB`;
const views = [
    ["tiles", "Döşemeler"],
    ["thumbnails", "Küçük resimler"],
    ["icons", "Simgeler"],
    ["details", "Ayrıntılar"],
  ],
  sorts = [
    ["name", "Ad"],
    ["type", "Tür"],
    ["size", "Boyut"],
    ["modified", "Değiştirilme tarihi"],
    ["added", "Eklenme sırası"],
  ];

export function mountFolderBrowser(record, initialId, services) {
  const {
    getEntries,
    selected,
    onOpen,
    onMenu,
    onRename,
    onRemove,
    onActivate,
    onMove,
    onChange,
  } = services;
  let current = initialId,
    history = [initialId],
    index = 0,
    prefs = normalizeFolderView(services.getPreferences?.(initialId)),
    disposed = false;
  const host = record.content;
  host.classList.add("workspace-browser");
  host.innerHTML = `<div class="explorer-menubar" role="menubar"><details data-explorer-menu><summary>Dosya</summary><div class="explorer-menu"><button data-action="new">Yeni klasör</button><button data-action="import">Dosya ekle…</button><button data-action="import-folder">Klasör içe aktar…</button><hr><button data-action="export" data-needs-selection>Uygulama dışına aktar…</button></div></details><details data-explorer-menu><summary>Düzen</summary><div class="explorer-menu"><button data-action="select-all">Tümünü seç <kbd>Ctrl+A</kbd></button><button data-action="clear">Seçimi temizle</button><hr><button data-action="rename" data-needs-one>Yeniden adlandır <kbd>F2</kbd></button><button data-action="remove" data-needs-selection>Kaldır <kbd>Delete</kbd></button></div></details><details data-explorer-menu><summary>Görünüm</summary><div class="explorer-menu" data-view-menu></div></details><span class="explorer-brand">MyFile<span>Desktop</span></span></div>
  <nav class="explorer-toolbar" aria-label="Klasör araçları">
    <div class="explorer-navigation">
      <button data-nav="back" title="Geri (Alt+Sol)">${toolIcon("back")}<span class="explorer-command-label">Geri</span></button>
      <button data-nav="forward" title="İleri (Alt+Sağ)">${toolIcon("forward")}</button>
      <button data-nav="up" title="Üst klasör (Alt+Yukarı)">${toolIcon("up")}<span class="explorer-command-label">Üst</span></button>
    </div>
    <div class="explorer-breadcrumb" role="group" data-i18n-aria="explorer_location"></div>
    <i></i>
    <div class="explorer-commands">
      <button data-action="new" title="Yeni klasör">${toolIcon("folder", "add")}<span class="explorer-command-label">Yeni klasör</span></button>
      <button class="explorer-modern-only" data-action="import" title="Dosya ekle">${line("import")}<span class="explorer-command-label">Dosya ekle</span></button>
      <details class="explorer-more explorer-modern-only" data-explorer-menu>
        <summary data-i18n-aria="tray_more" data-i18n-title="tray_more">${line("more")}</summary>
        <div class="explorer-menu">
          <button data-action="import-folder">Klasör içe aktar…</button>
          <button data-action="export" data-needs-selection>Uygulama dışına aktar…</button><hr>
          <button data-action="select-all">Tümünü seç <kbd>Ctrl+A</kbd></button>
          <button data-action="clear">Seçimi temizle</button>
          <button data-action="rename" data-needs-one>Yeniden adlandır <kbd>F2</kbd></button>
          <button data-action="remove" data-needs-selection>Kaldır <kbd>Delete</kbd></button>
        </div>
      </details>
    </div>
    <i></i>
    <div class="explorer-presentation">
      <label class="explorer-view-label">${toolIcon("view")}<select data-folder-view aria-label="Klasör görünümü"></select></label>
      <label class="explorer-sort-label"><span>Sırala:</span><select data-folder-sort aria-label="Sıralama ölçütü"></select></label>
      <button class="explorer-direction" title="Sıralama yönünü değiştir" aria-label="Sıralama yönü">↑</button>
    </div>
  </nav>
  <div class="explorer-address"><label>Adres</label>${svg("folder")}<span class="workspace-path"></span></div>
  <div class="explorer-body"><aside class="explorer-sidebar"><details class="explorer-xp-only" open><summary>Dosya ve Klasör Görevleri</summary><div><button data-action="new"><span>▣</span>Yeni klasör oluştur</button><button data-action="import"><span>⊕</span>Dosya ekle</button><button data-action="rename" data-needs-one><span>✎</span>Yeniden adlandır</button><button data-action="export" data-needs-selection><span>↗</span>Seçilenleri dışarı aktar</button><button data-action="remove" data-needs-selection><span>×</span>Seçilenleri kaldır</button></div></details><details class="explorer-xp-only" open><summary>Diğer Yerler</summary><div class="explorer-places"></div></details>
    <nav class="explorer-locations" data-i18n-aria="explorer_locations">
      <h3><span class="explorer-modern-only" data-i18n="explorer_locations"></span><span class="explorer-classic-only" data-i18n="explorer_tree"></span></h3>
      <div class="explorer-location-list"></div>
    </nav>
    <details class="explorer-details" open><summary>Ayrıntılar</summary><div class="explorer-information" aria-live="polite"></div></details></aside>
    <section class="explorer-pane"><header class="explorer-pane-heading"><span class="explorer-classic-only" data-i18n="explorer_contents"></span><strong class="explorer-pane-name"></strong></header><div class="explorer-columns" hidden><button data-sort="name">Ad</button><button data-sort="type">Tür</button><button data-sort="size">Boyut</button><button data-sort="modified">Değiştirilme</button></div><div class="workspace-view"><div class="workspace-files"></div><p class="explorer-empty" hidden>Bu klasör boş.<br><span>Dosyaları buraya taşıyabilir veya Dosya ekle'yi kullanabilirsin.</span></p></div></section></div><footer class="workspace-count"><span></span><span>Dosyalar bu cihazda kalır</span></footer>`;
  const q = (s) => host.querySelector(s),
    root = q(".workspace-files"),
    view = q(".workspace-view"),
    items = [];
  let renderedLocations = "";
  const activate = () => onActivate(current);
  const selection = () =>
    getEntries().filter((e) => parentOf(e) === current && selected.has(e.id));
  const closeFolderMenus = () => {
    host
      .querySelectorAll("[data-explorer-menu][open]")
      .forEach((d) => (d.open = false));
  };
  const closeMenus = () => {
    closeFolderMenus();
    services.onHideMenus?.();
  };
  const run = (fn) =>
    Promise.resolve()
      .then(fn)
      .catch((e) => services.notify?.(e.message));
  const action = async (name) => {
    activate();
    closeMenus();
    const chosen = selection();
    if (name === "new") await services.onCreateFolder?.(current);
    if (name === "import" || name === "import-folder")
      await services.onImport?.(current, name === "import-folder");
    if (name === "export" && chosen.length)
      await services.onExport?.(chosen.map((e) => e.id));
    if (name === "rename" && chosen.length === 1) onRename(chosen[0].id);
    if (name === "remove" && chosen.length) await onRemove();
    if (name === "select-all") {
      selected.clear();
      items.forEach((e) => selected.add(e.id));
      controller.sync();
    }
    if (name === "clear") {
      selected.clear();
      controller.sync();
    }
  };
  const open = (ids) =>
    ids.length === 1 && isFolder(getEntries().find((e) => e.id === ids[0]))
      ? navigate(ids[0])
      : onOpen(ids);
  const controller = createDesktop({
    root,
    desktop: view,
    entries: items,
    selected,
    onOpen: open,
    onRename,
    onMenu: (x, y) => {
      activate();
      onMenu(x, y, {
        sort: (key, dir) => change({ sort: key, direction: dir }),
        prefs,
      });
    },
    onChange: () => {
      onChange?.();
      updateSelection();
    },
    onHideMenus: closeMenus,
    notify: services.notify,
    onMoveTo: onMove,
    onActivate: activate,
    getGrid: () => ({
      width:
        prefs.view === "details"
          ? Math.max(1, root.clientWidth)
          : prefs.view === "tiles"
            ? Math.max(1, Math.min(188, root.clientWidth))
            : prefs.view === "thumbnails"
              ? 98
              : 84,
      height:
        prefs.view === "details"
          ? 32
          : prefs.view === "tiles"
            ? 70
            : prefs.view === "thumbnails"
              ? 106
              : 86,
      autoArrange: true,
    }),
  });
  function updateSelection() {
    const chosen = selection();
    host
      .querySelectorAll("[data-needs-selection]")
      .forEach((b) => (b.disabled = !chosen.length));
    host
      .querySelectorAll("[data-needs-one]")
      .forEach((b) => (b.disabled = chosen.length !== 1));
    q(".workspace-count span").textContent =
      `${items.length} öğe${chosen.length ? ` · ${chosen.length} seçili` : ""}`;
    const info = q(".explorer-information");
    info.replaceChildren();
    const title = document.createElement("strong");
    if (chosen.length === 1 || (!chosen.length && current))
      title.dataset.userContent = "";
    title.textContent =
      chosen.length === 1
        ? chosen[0].name
        : chosen.length
          ? `${chosen.length} öğe seçildi`
          : getEntries().find((e) => e.id === current)?.name || "Masaüstü";
    info.append(title);
    const detail = document.createElement("p");
    detail.textContent =
      chosen.length === 1
        ? entryType(chosen[0])
        : chosen.length
          ? "Birlikte taşımak veya işlem uygulamak için sağ tıklayın."
          : "Dosyalarınızı burada düzenleyebilirsiniz.";
    info.append(detail);
    const bytes = chosen.reduce((n, e) => n + (e.size || 0), 0);
    if (bytes) {
      const size = document.createElement("p");
      size.textContent = "Boyut: " + sizes(bytes);
      info.append(size);
    }
  }
  function renderLocations() {
    const entries = getEntries();
    const path = folderPath(entries, current);
    const desktopName = t("explorer_desktop");
    const trail = [{ id: null, name: desktopName }, ...path];
    const rows = [{ ...trail[0], depth: 0 }];
    for (const [depth, folder] of trail.entries()) {
      const subfolders = childrenOf(entries, folder.id).filter(isFolder);
      const visible = sortWorkspaceEntries(subfolders, "name", "asc").slice(
        0,
        8,
      );
      const branch = trail[depth + 1];
      if (branch && !visible.some((entry) => entry.id === branch.id))
        visible.push(branch);
      const insertAt = rows.findIndex((entry) => entry.id === folder.id) + 1;
      rows.splice(
        insertAt,
        0,
        ...visible.map(({ id, name }) => ({ id, name, depth: depth + 1 })),
      );
    }
    const key = JSON.stringify([
      current,
      trail.map(({ id, name }) => [id, name]),
      rows,
    ]);
    if (key === renderedLocations) return;
    renderedLocations = key;
    const makeButton = ({ id, name }, icon) => {
      const button = document.createElement("button");
      button.type = "button";
      button.title = name;
      button.toggleAttribute("data-user-content", !!id);
      if (id === current) button.setAttribute("aria-current", "location");
      if (icon) button.innerHTML = line(id ? "folder" : "desktop");
      const label = document.createElement("span");
      label.textContent = name;
      button.append(label);
      button.onclick = () => navigate(id);
      return button;
    };
    const breadcrumb = q(".explorer-breadcrumb");
    breadcrumb.replaceChildren(
      ...trail.map((entry, index) => makeButton(entry, index === 0)),
    );
    breadcrumb.scrollLeft = breadcrumb.scrollWidth;
    q(".explorer-location-list").replaceChildren(
      ...rows.map((row) => {
        const button = makeButton(row, true);
        button.style.setProperty(
          "--tree-depth",
          String(Math.min(row.depth, 5)),
        );
        return button;
      }),
    );
    const heading = q(".explorer-pane-name");
    heading.toggleAttribute("data-user-content", !!current);
    heading.textContent = trail.at(-1).name;
  }
  function render() {
    if (disposed) return;
    // Folder layout is a separate view: never mutate desktop cells or canonical records.
    items.splice(
      0,
      items.length,
      ...sortWorkspaceEntries(
        childrenOf(getEntries(), current),
        prefs.sort,
        prefs.direction,
      ).map((e) => ({ ...e, cell: null })),
    );
    root.dataset.folderId = current || "";
    host.dataset.view = prefs.view;
    q(".explorer-columns").hidden = prefs.view !== "details";
    controller.render();
    renderLocations();
    q(".workspace-path").textContent = [
      "Masaüstü",
      ...folderPath(getEntries(), current).map((e) => e.name),
    ].join(" / ");
    q('[data-nav="back"]').disabled = index === 0;
    q('[data-nav="forward"]').disabled = index === history.length - 1;
    q('[data-nav="up"]').disabled = !current;
    q("[data-folder-view]").value = prefs.view;
    q("[data-folder-sort]").value = prefs.sort;
    q(".explorer-direction").textContent =
      prefs.direction === "asc" ? "↑" : "↓";
    q(".explorer-direction").setAttribute(
      "aria-pressed",
      String(prefs.direction === "desc"),
    );
    q(".explorer-empty").hidden = !!items.length;
    const places = q(".explorer-places");
    places.replaceChildren();
    for (const [id, name] of [
      [null, "Masaüstü"],
      ...(current
        ? [[parentOf(getEntries().find((e) => e.id === current)), "Üst klasör"]]
        : []),
      ...childrenOf(getEntries(), null)
        .filter(isFolder)
        .filter((e) => e.id !== current)
        .slice(0, 5)
        .map((e) => [e.id, e.name]),
    ]) {
      const b = document.createElement("button");
      b.innerHTML = svg("folder");
      const label = document.createElement("span");
      label.textContent = name;
      b.append(label);
      b.onclick = () => navigate(id);
      places.append(b);
    }
    host
      .querySelectorAll("[data-view]")
      .forEach((b) =>
        b.setAttribute("aria-checked", String(b.dataset.view === prefs.view)),
      );
  }
  function change(value) {
    prefs = normalizeFolderView({ ...prefs, ...value });
    services.setPreferences?.(current, prefs);
    render();
    closeMenus();
  }
  function navigate(id, remember = true) {
    if (remember && id === current) return;
    current = id;
    prefs = normalizeFolderView(services.getPreferences?.(id));
    if (remember) {
      history = history.slice(0, index + 1);
      history.push(id);
      index++;
    }
    activate();
    view.scrollTop = 0;
    render();
  }
  for (const [value, label] of views) {
    const option = document.createElement("option");
    option.value = value;
    option.textContent = label;
    q("[data-folder-view]").append(option);
    const b = document.createElement("button");
    b.type = "button";
    b.dataset.view = value;
    b.textContent = label;
    b.setAttribute("role", "menuitemradio");
    b.onclick = () => change({ view: value });
    q("[data-view-menu]").append(b);
  }
  for (const [value, label] of sorts) {
    const o = document.createElement("option");
    o.value = value;
    o.textContent = label;
    q("[data-folder-sort]").append(o);
  }
  q("[data-folder-view]").onchange = (e) => change({ view: e.target.value });
  q("[data-folder-sort]").onchange = (e) => change({ sort: e.target.value });
  q(".explorer-direction").onclick = () =>
    change({ direction: prefs.direction === "asc" ? "desc" : "asc" });
  host.querySelectorAll("[data-sort]").forEach(
    (b) =>
      (b.onclick = () =>
        change({
          sort: b.dataset.sort,
          direction:
            prefs.sort === b.dataset.sort && prefs.direction === "asc"
              ? "desc"
              : "asc",
        })),
  );
  host
    .querySelectorAll("[data-action]")
    .forEach((b) => (b.onclick = () => run(() => action(b.dataset.action))));
  q('[data-nav="back"]').onclick = () => {
    if (index > 0) navigate(history[--index], false);
  };
  q('[data-nav="forward"]').onclick = () => {
    if (index < history.length - 1) navigate(history[++index], false);
  };
  q('[data-nav="up"]').onclick = () =>
    navigate(parentOf(getEntries().find((e) => e.id === current)));
  const focus = () => activate();
  record.el.addEventListener("focusin", focus);
  host.addEventListener("pointerdown", focus, true);
  const outside = (e) => {
    for (const menu of host.querySelectorAll("[data-explorer-menu][open]"))
      if (!menu.contains(e.target)) menu.open = false;
  };
  document.addEventListener("pointerdown", outside);
  document.addEventListener("cxp:language", renderLocations);
  host.addEventListener("keydown", (e) => {
    if (e.target.closest("input,select,textarea")) return;
    if (e.key === "Escape") closeMenus();
    if (e.altKey && ["ArrowLeft", "ArrowRight", "ArrowUp"].includes(e.key)) {
      e.preventDefault();
      e.stopPropagation();
      q(
        `[data-nav="${e.key === "ArrowLeft" ? "back" : e.key === "ArrowRight" ? "forward" : "up"}"]`,
      ).click();
    } else if (e.key === "Delete") {
      e.preventDefault();
      e.stopPropagation();
      run(() => action("remove"));
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "a") {
      e.preventDefault();
      e.stopPropagation();
      run(() => action("select-all"));
    }
  });
  const observer = new ResizeObserver(() => {
    if (!disposed) controller.layout();
  });
  observer.observe(view);
  render();
  const dispose = () => {
    disposed = true;
    observer.disconnect();
    controller.dispose();
    record.el.removeEventListener("focusin", focus);
    document.removeEventListener("pointerdown", outside);
    document.removeEventListener("cxp:language", renderLocations);
    if (record.el.classList.contains("active")) onActivate(null);
  };
  dispose.refresh = () => {
    if (current && !getEntries().some((e) => e.id === current)) navigate(null);
    else render();
  };
  return dispose;
}
