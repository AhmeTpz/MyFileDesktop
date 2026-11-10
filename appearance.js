import { applyStatic, lang, setLanguage } from "./i18n.js";

const key = "cxp.appearance.v1";
const themes = ["classic", "modern", "xp"];
const modes = ["light", "dark"];

export function readAppearance(storage) {
  let initial = "classic";
  try {
    if (
      [
        "cxp.desktopColumns.v3",
        "cxp.desktopColumns.v2",
        "cxp.desktopColumns",
        "cxp-lang",
      ].some((key) => storage.getItem(key) !== null)
    )
      initial = "xp";
    const saved = JSON.parse(storage.getItem(key));
    if (saved && themes.includes(saved.theme) && modes.includes(saved.mode))
      return saved;
  } catch {
    // A blocked or unreadable preference store uses the local defaults.
  }
  return { theme: initial, mode: "light" };
}

const appearance = readAppearance(globalThis.localStorage);
function applyAppearance() {
  document.documentElement.dataset.theme = appearance.theme;
  document.documentElement.dataset.colorMode = appearance.mode;
  try {
    localStorage.setItem(key, JSON.stringify(appearance));
  } catch {}
}
if (typeof document !== "undefined") applyAppearance();

export function openAppearance() {
  const existing = document.querySelector("#appearance-dialog");
  if (existing) {
    existing.focus();
    return;
  }
  const dialog = document.createElement("dialog");
  dialog.id = "appearance-dialog";
  dialog.className = "appearance-dialog";
  dialog.setAttribute("aria-labelledby", "appearance-heading");
  dialog.innerHTML = `
    <header><h2 id="appearance-heading" data-i18n="appearance_title"></h2><button type="button" data-close data-i18n-aria="window_close">×</button></header>
    <div class="appearance-settings">
      <fieldset><legend data-i18n="appearance_theme"></legend><div class="appearance-cards">${themes
        .map(
          (theme) => `
        <label><input type="radio" name="theme" value="${theme}"><span class="appearance-sample" data-sample="${theme}" aria-hidden="true"></span><strong>${{ classic: "Classic", modern: "Modern", xp: "XP" }[theme]}</strong><small data-i18n="appearance_${theme}"></small></label>`,
        )
        .join("")}</div></fieldset>
      <fieldset class="appearance-options"><legend data-i18n="appearance_mode"></legend>${modes.map((mode) => `<label><input type="radio" name="mode" value="${mode}"><span data-i18n="appearance_${mode}"></span></label>`).join("")}</fieldset>
      <fieldset class="appearance-options"><legend data-i18n="appearance_language"></legend><label><input type="radio" name="language" value="en">English</label><label><input type="radio" name="language" value="tr">Türkçe</label></fieldset>
    </div>
    <footer><p data-i18n="appearance_hint"></p><button type="button" data-close data-i18n="appearance_done"></button></footer>`;
  const before = document.activeElement;
  const sync = () => {
    for (const input of dialog.querySelectorAll("input"))
      input.checked =
        input.value ===
        (input.name === "language" ? lang : appearance[input.name]);
  };
  dialog.addEventListener("change", ({ target }) => {
    if (!target.checked) return;
    if (target.name === "language") setLanguage(target.value);
    else {
      appearance[target.name] = target.value;
      applyAppearance();
    }
  });
  dialog.querySelectorAll("[data-close]").forEach((button) => {
    button.onclick = () => dialog.close();
  });
  dialog.addEventListener(
    "close",
    () => {
      document.removeEventListener("cxp:language", sync);
      dialog.remove();
      (before?.getClientRects().length
        ? before
        : document.querySelector("#start")
      )?.focus();
    },
    { once: true },
  );
  document.addEventListener("cxp:language", sync);
  sync();
  document.body.append(dialog);
  applyStatic(dialog);
  dialog.showModal();
}
