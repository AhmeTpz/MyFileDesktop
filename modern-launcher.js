import { applyStatic, t } from "./i18n.js";
import { shellIcon } from "./tray.js";

const commands = [
  [
    "pinned",
    [
      ["paint", "start_paint", "#tray-paint"],
      ["documents", "tray_documents", "#tray-documents"],
      ["player", "tray_player", "#tray-player"],
      ["studio", "tray_studio", "#tray-studio"],
    ],
  ],
  [
    "files",
    [
      ["add", "start_upload", '[data-start="upload"]'],
      ["folder", "start_desktop", '[data-start="desktop"]'],
      ["select", "start_select_all", '[data-start="select"]'],
      ["import", "tray_import", "#transfer-import"],
      ["export", "tray_export", "#transfer-export"],
    ],
  ],
  [
    "more",
    [
      ["convert", "start_convert", '[data-start="convert"]'],
      ["resize", "start_resize", '[data-start="resize"]'],
      ["rotate", "start_rotate", '[data-start="rotate"]'],
      ["merge", "start_merge", '[data-start="merge"]'],
      ["info", "start_info", '[data-start="info"]'],
      ["history", "job_history", "#tray-history"],
      ["components", "components", '[data-start-native="components"]'],
      ["help", "start_help", '[data-start="help"]'],
    ],
  ],
];

const searchKey = (value) =>
  value
    .toLocaleLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replaceAll("ı", "i");

export function mountModernLauncher({ closeStart }) {
  const host = document.querySelector("#startMenu");
  const start = document.querySelector("#start");
  const panel = document.createElement("div");
  panel.className = "modern-launcher";
  panel.innerHTML = `
    <header class="launcher-header">
      <svg class="launcher-emblem brand-vector" viewBox="0 0 1231 1200" aria-hidden="true">
        <use href="#brand-cards"/>
        <g transform="translate(615 600) scale(1.28) translate(-615 -600)">
          <use href="#brand-center-card"/><use href="#brand-center-mark"/>
        </g>
      </svg>
      <div class="launcher-brand"><span data-i18n="launcher_eyebrow"></span><strong>MyFileDesktop</strong></div>
      <button type="button" class="launcher-settings" data-i18n-aria="appearance_title" data-i18n-title="appearance_title">${shellIcon("settings")}</button>
      <button type="button" class="launcher-close" data-i18n-aria="start_close" data-i18n-title="start_close">×</button>
    </header>
    <label class="launcher-search">${shellIcon("search")}<input type="search" data-i18n-aria="launcher_search" data-i18n-placeholder="launcher_search" autocomplete="off" spellcheck="false"></label>
    <div class="launcher-body"></div>
    <p class="launcher-empty" data-i18n="launcher_empty" role="status" hidden></p>
    <footer class="launcher-footer"><span><i></i><span data-i18n="launcher_local"></span></span><span class="launcher-version"></span></footer>`;
  panel.querySelector(".launcher-version").textContent = document
    .querySelector("#startBottomVersion")
    .textContent.trim();
  const search = panel.querySelector("input");
  const empty = panel.querySelector(".launcher-empty");
  const body = panel.querySelector(".launcher-body");
  const buttons = [];
  const sections = [];
  let expanded = false;
  const more = document.createElement("button");
  more.type = "button";
  more.className = "launcher-more-toggle";
  more.setAttribute("aria-controls", "launcherMoreTools");
  more.innerHTML = `<span data-i18n="launcher_more"></span><svg viewBox="0 0 16 16" aria-hidden="true"><path d="m4 6 4 4 4-4"/></svg>`;
  more.onclick = () => {
    expanded = !expanded;
    filter();
    if (expanded) more.scrollIntoView({ block: "nearest" });
  };
  function finish() {
    closeStart();
    start.focus();
  }
  panel.querySelector(".launcher-close").onclick = finish;
  panel.querySelector(".launcher-settings").onclick = () => {
    finish();
    host.querySelector('[data-start="appearance"]').click();
  };
  for (const [group, definitions] of commands) {
    const section = document.createElement("section");
    section.className = "launcher-group";
    section.dataset.launcherGroup = group;
    const heading = document.createElement("h3");
    heading.dataset.i18n = `launcher_${group}`;
    const grid = document.createElement("div");
    if (group === "more") {
      body.append(more);
      section.id = "launcherMoreTools";
      section.setAttribute("aria-label", t("launcher_more"));
      section.dataset.i18nAria = "launcher_more";
    } else {
      section.append(heading);
    }
    section.append(grid);
    sections.push({ group, section, grid });
    body.append(section);
    for (const [id, key, selector] of definitions) {
      const command = document.querySelector(selector);
      if (!command) continue;
      const button = document.createElement("button");
      button.type = "button";
      button.dataset.launcherCommand = id;
      button.innerHTML = `<span class="launcher-command-icon">${shellIcon(id)}</span><span data-i18n="${key}"></span>`;
      button.onclick = () => {
        finish();
        command.click();
      };
      grid.append(button);
      buttons.push({ button, command, key });
    }
  }
  function filter() {
    const query = searchKey(search.value.trim());
    let matches = 0;
    for (const { button, command, key } of buttons) {
      button.disabled = command.disabled;
      button.hidden = !searchKey(t(key)).includes(query);
      if (!button.hidden) matches++;
    }
    for (const { group, section, grid } of sections) {
      section.hidden =
        !grid.querySelector("button:not([hidden])") ||
        (group === "more" && !expanded && !query);
    }
    more.hidden = !!query;
    more.setAttribute("aria-expanded", String(expanded));
    empty.hidden = matches > 0;
  }
  search.addEventListener("input", filter);
  document.addEventListener("cxp:language", filter);
  const exportButton = document.querySelector("#transfer-export");
  if (exportButton)
    new MutationObserver(filter).observe(exportButton, {
      attributes: true,
      attributeFilter: ["disabled"],
    });
  panel.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      if (search.value) {
        search.value = "";
        filter();
        search.focus();
      } else finish();
    }
    if (event.target !== search || !["Enter", "ArrowDown"].includes(event.key))
      return;
    const first = body.querySelector(
      ".launcher-group:not([hidden]) button:not([hidden]):not(:disabled)",
    );
    event.preventDefault();
    if (event.key === "Enter") first?.click();
    else first?.focus();
  });
  host.append(panel);
  applyStatic(panel);
  return {
    open() {
      if (document.documentElement.dataset.theme !== "modern") return;
      expanded = false;
      search.value = "";
      filter();
      body.scrollTop = 0;
      search.focus({ preventScroll: true });
    },
  };
}
