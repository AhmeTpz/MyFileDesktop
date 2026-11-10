import { applyStatic } from "./i18n.js";

const svg = {
  import: '<path d="M3 8V6h7l2 2h9v12H3v-5m1-4h12m-3-3 3 3-3 3"/>',
  export: '<path d="M3 8V6h7l2 2h4m5 7v5H3V8m7 4h12m-3-3 3 3-3 3"/>',
  player:
    '<rect x="3" y="4" width="18" height="15" rx="2"/><path d="m10 8 6 3.5-6 3.5zM8 22h8"/>',
  studio:
    '<path d="M3 11h18v10H3zm0-1L19 4l2 4-17 6zm5-2 3 3m3-5 3 3m-10 7h5m-5 2h9"/>',
  paint:
    '<path d="M12 3a9 9 0 1 0 0 18h1a1.7 1.7 0 0 0 1.2-2.9 1.7 1.7 0 0 1 1.2-2.9H18a3 3 0 0 0 3-3 9 9 0 0 0-9-9Z"/><path d="M7.5 12h.1m2-4h.1m4.1-.8h.1m3.1 2.8h.1" stroke-width="2.5"/>',
  documents:
    '<path d="M6 3h8l5 5v13H6zM14 3v5h5M9 12h7m-7 4h7"/><path d="M3 7v12"/>',
  history: '<path d="M3 8h4V4M4 8a8.7 8.7 0 1 1-.3 8M12 7v5l4 2"/>',
  settings:
    '<path d="M4 5h16M4 12h16M4 19h16"/><path d="M9 3v4m6 3v4m-7 3v4" stroke-width="2.6"/>',
  folder: '<path d="M3 7h7l2 2h9v10H3zM3 10h18"/>',
  add: '<path d="M3 6h7l2 2h9v12H3zM12 11v6m-3-3h6"/>',
  select: '<path d="M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Z"/><path d="m8 12 3 3 5-6"/>',
  convert: '<path d="M4 8h15m-4-4 4 4-4 4M20 16H5m4-4-4 4 4 4"/>',
  resize: '<path d="M4 10V4h6m4 0h6v6m0 4v6h-6m-4 0H4v-6m4 2 8-8"/>',
  rotate: '<path d="M4 12a8 8 0 1 1 4 7m-4-7V6m0 6h6"/>',
  merge: '<path d="M3 5h8v7H3zM7 14h8v6H7zM14 5h7v10h-4"/>',
  components: '<path d="m12 3 9 5v8l-9 5-9-5V8zm0 9 9-4m-9 4L3 8m9 4v9m-4-15 9 5"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5m0-8h.1"/>',
  help: '<circle cx="12" cy="12" r="9"/><path d="M9 9a3 3 0 1 1 4 3c-1 1-1 1-1 2m0 3h.1"/>',
  search: '<circle cx="10" cy="10" r="6"/><path d="m15 15 5 5"/>',
  more: '<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>',
};
export const shellIcon = (id) =>
  `<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linejoin="round" stroke-linecap="round">${svg[id]}</svg>`;

export function setStartCommandLabel(button, id, key) {
  const symbol = document.createElement("span");
  symbol.className = "start-addon-icon";
  symbol.innerHTML = shellIcon(id);
  const caption = document.createElement("span");
  caption.dataset.i18n = key;
  button.append(symbol, caption);
}

export function mountTray({
  native,
  importFiles,
  exportFiles,
  canExport,
  play,
  studio,
  paint,
  documents,
  history,
  components,
  settings,
  closeStart,
  notify,
}) {
  const tray = document.querySelector(".tray");
  const bar = document.createElement("div");
  bar.className = "tray-shortcuts";
  const menu = document.createElement("div");
  menu.id = "tray-shortcuts-menu";
  menu.className = "tray-shortcuts-menu";
  menu.hidden = true;
  menu.dataset.i18nAria = "tray_more";
  menu.setAttribute("role", "group");
  const more = document.createElement("button");
  more.type = "button";
  more.className = "tray-item tray-overflow";
  more.dataset.i18nAria = more.dataset.i18nTitle = "tray_more";
  more.setAttribute("aria-expanded", "false");
  more.setAttribute("aria-controls", menu.id);
  more.innerHTML = shellIcon("more") + '<span class="tray-tools-caption" data-i18n="tray_tools"></span>';
  const exports = [];
  function close(restore = false) {
    if (menu.hidden) return;
    menu.hidden = true;
    more.setAttribute("aria-expanded", "false");
    if (restore) more.focus();
  }
  const groups = [
    [
      "files",
      native
        ? [
            ["import", importFiles],
            ["export", exportFiles],
          ]
        : [],
    ],
    [
      "media",
      [
        ["player", play],
        ["studio", studio],
      ],
    ],
    [
      "tools",
      [
        ["paint", paint],
        ...(native
          ? [
              ["documents", documents],
              ["history", history],
              ["components", components],
            ]
          : []),
        ["settings", settings],
      ],
    ],
  ];
  for (const [group, shortcuts] of groups) {
    if (!shortcuts.length) continue;
    const section = document.createElement("div");
    section.className = "tray-menu-group";
    const heading = document.createElement("strong");
    heading.dataset.i18n = "tray_group_" + group;
    section.append(heading);
    menu.append(section);
    for (const [id, action] of shortcuts) {
      const key = "tray_" + id;
      const run = () =>
        Promise.resolve()
          .then(action)
          .catch((error) => notify(error.message));
      const primary = document.createElement("button");
      primary.type = "button";
      primary.id =
        (id === "import" || id === "export" ? "transfer-" : "tray-") + id;
      primary.className = "tray-item";
      primary.dataset.trayGroup = id === "components" ? id : group;
      primary.dataset.trayIcon = id;
      primary.dataset.i18nTitle = primary.dataset.i18nAria = key;
      primary.innerHTML = shellIcon(id);
      primary.onclick = run;
      bar.append(primary);
      const shortcut = document.createElement("button");
      shortcut.type = "button";
      shortcut.dataset.trayIcon = id;
      shortcut.innerHTML = shellIcon(id);
      const caption = document.createElement("span");
      caption.dataset.i18n = key;
      shortcut.append(caption);
      shortcut.onclick = () => {
        close(true);
        run();
      };
      section.append(shortcut);
      if (id === "import" || id === "export") {
        const start = document.createElement("button");
        start.dataset.startTransfer = id;
        setStartCommandLabel(start, id, key);
        start.onclick = () => {
          closeStart();
          run();
        };
        document.querySelector("#startMenu .start-places").append(start);
        if (id === "export") exports.push(primary, shortcut, start);
      }
    }
  }
  more.onclick = () => {
    if (!menu.hidden) return close();
    closeStart();
    menu.hidden = false;
    more.setAttribute("aria-expanded", "true");
    menu.querySelector("button:not(:disabled)")?.focus();
  };
  document.addEventListener("pointerdown", (event) => {
    if (!more.contains(event.target) && !menu.contains(event.target)) close();
  });
  menu.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      event.stopPropagation();
      close(true);
    }
    if (!["ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)) return;
    const buttons = [...menu.querySelectorAll("button:not(:disabled)")];
    const at = buttons.indexOf(document.activeElement);
    const next =
      event.key === "Home"
        ? 0
        : event.key === "End"
          ? buttons.length - 1
          : (at + (event.key === "ArrowDown" ? 1 : -1) + buttons.length) %
            buttons.length;
    event.preventDefault();
    buttons[next]?.focus();
  });
  window
    .matchMedia("(max-width: 960px)")
    .addEventListener("change", () => close());
  tray.prepend(bar, more);
  document.body.append(menu);
  applyStatic();
  const sync = () => {
    for (const button of exports) button.disabled = !canExport();
  };
  sync();
  return sync;
}

export function showChoices(title, choices, notify) {
  const dialog = document.createElement("dialog");
  dialog.className = "appearance-dialog tray-picker";
  const before = document.activeElement;
  const heading = document.createElement("h2");
  heading.dataset.i18n = title;
  const header = document.createElement("header");
  header.append(heading);
  const body = document.createElement("div");
  body.className = "appearance-settings";
  for (const { key, label, action } of [
    ...choices,
    { key: "ocr_btn_cancel" },
  ]) {
    const button = document.createElement("button");
    button.type = "button";
    if (key) button.dataset.i18n = key;
    else {
      button.textContent = label;
      button.dataset.userContent = "";
    }
    button.onclick = () => {
      dialog.close();
      if (action)
        Promise.resolve()
          .then(action)
          .catch((error) => notify(error.message));
    };
    body.append(button);
  }
  dialog.append(header, body);
  dialog.dataset.i18nAria = title;
  dialog.addEventListener(
    "close",
    () => {
      dialog.remove();
      before?.focus();
    },
    { once: true },
  );
  document.body.append(dialog);
  applyStatic(dialog);
  dialog.showModal();
}
