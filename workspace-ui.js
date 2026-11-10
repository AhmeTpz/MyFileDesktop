import {
  childrenOf,
  folderPath,
  isFolder,
  parentOf,
  validEntryName,
} from "./shared/workspace-model.js";

export function promptWorkspaceName(title, initial = "Yeni Klasör") {
  return new Promise((resolve) => {
    const modal = document.createElement("div");
    modal.className = "workspace-modal workspace-name-prompt";
    const box = document.createElement("section");
    box.className = "workspace-dialog";
    const h = document.createElement("h3");
    h.textContent = title;
    const input = document.createElement("input");
    input.value = initial;
    input.maxLength = 180;
    input.setAttribute("aria-label", title);
    const error = document.createElement("p");
    const done = (value) => {
      modal.remove();
      resolve(value);
    };
    const save = () => {
      try {
        done(validEntryName(input.value));
      } catch (e) {
        error.textContent = e.message;
      }
    };
    box.append(h, input, error);
    for (const [caption, fn] of [
      ["İptal", () => done(null)],
      ["Oluştur", save],
    ]) {
      const b = document.createElement("button");
      b.className = "xp-button";
      b.textContent = caption;
      b.onclick = fn;
      box.append(b);
    }
    modal.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (e.key === "Escape") done(null);
      if (e.key === "Enter") save();
    });
    modal.append(box);
    document.body.append(modal);
    input.focus();
    input.select();
  });
}
export async function exportWorkspace(api, ids, notify = () => {}) {
  const modal = document.createElement("div");
  modal.className = "workspace-modal";
  const box = document.createElement("section");
  box.className = "workspace-dialog";
  const heading = document.createElement("h3");
  heading.textContent = "Uygulama dışına aktar";
  const status = document.createElement("p");
  status.textContent = "Hedef klasörü seç…";
  const cancel = document.createElement("button");
  cancel.className = "xp-button";
  cancel.textContent = "İptal";
  cancel.onclick = () => api.cancelTransfer();
  box.append(heading, status, cancel);
  modal.append(box);
  document.body.append(modal);
  const unsubscribe = api.onChange(async () => {
    const state = await api.state();
    if (state.transfer)
      status.textContent = `${state.transfer.completed} / ${state.transfer.total} öğe kopyalandı…`;
  });
  try {
    const count = await api.exportEntries(ids);
    if (count != null) notify(`${count} öğe uygulama dışına aktarıldı.`);
    return count;
  } finally {
    unsubscribe();
    modal.remove();
  }
}
export async function saveCopyBlob(api, bytes, name, context = {}) {
  const destination =
    context.destination ||
    (await chooseDestination(api, {
      name,
      folderId: context.parentId || null,
    }));
  if (!destination) throw Error("Kayıt iptal edildi.");
  const item = await api.saveBlob(bytes, destination.name || name, destination);
  if (item.destinationFallback)
    window.dispatchEvent(
      new CustomEvent("cxp:notice", {
        detail: "Hedef klasör kaldırıldı; çıktı masaüstüne kaydedildi.",
      }),
    );
  return item;
}

export async function chooseDestination(
  api,
  { name = "", folderId = null, move = false } = {},
) {
  const state = await api.state(),
    folders = state.entries.filter(isFolder);
  if (!folders.length && !move) return { folderId: null, name };
  return new Promise((resolve) => {
    const modal = document.createElement("div");
    modal.className = "workspace-modal";
    const box = document.createElement("section");
    box.className = "workspace-dialog";
    box.setAttribute("role", "dialog");
    box.setAttribute("aria-label", move ? "Klasöre taşı" : "Farklı Kaydet");
    const heading = document.createElement("h3");
    heading.textContent = move ? "Klasöre taşı" : "Uygulamada farklı kaydet";
    box.append(heading);
    const label = document.createElement("label");
    label.textContent = "Ad";
    const input = document.createElement("input");
    input.value = name;
    input.maxLength = 180;
    label.append(input);
    if (!move) box.append(label);
    const select = document.createElement("select");
    select.setAttribute("aria-label", "Hedef klasör");
    const root = document.createElement("option");
    root.value = "";
    root.textContent = "Masaüstü";
    select.append(root);
    for (const folder of folders) {
      const option = document.createElement("option");
      option.value = folder.id;
      option.dataset.userContent = "";
      option.textContent = folderPath(state.entries, folder.id)
        .map((e) => e.name)
        .join(" / ");
      select.append(option);
    }
    select.value = folders.some((f) => f.id === folderId) ? folderId : "";
    box.append(select);
    const error = document.createElement("p");
    error.setAttribute("role", "status");
    box.append(error);
    const buttons = document.createElement("footer");
    box.append(buttons);
    const button = (text, fn) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "xp-button";
      b.textContent = text;
      b.onclick = fn;
      buttons.append(b);
    };
    const finish = (value) => {
      modal.remove();
      resolve(value);
    };
    button("Yeni klasör", async () => {
      const folderName = await promptWorkspaceName("Yeni klasör adı");
      if (!folderName) return;
      try {
        const e = await api.createFolder(folderName, select.value || null);
        const o = document.createElement("option");
        o.value = e.id;
        o.dataset.userContent = "";
        o.textContent =
          (!select.value
            ? ""
            : select.selectedOptions[0].textContent + " / ") + e.name;
        select.append(o);
        select.value = e.id;
      } catch (e) {
        error.textContent = e.message;
      }
    });
    button("İptal", () => finish(null));
    button(move ? "Taşı" : "Kaydet", () => {
      if (!move && !input.value.trim()) {
        error.textContent = "Bir ad yaz.";
        return;
      }
      let chosen = input.value.trim();
      if (!move) {
        try {
          chosen = validEntryName(chosen);
          const ext = name.match(/\.[^.]+$/)?.[0];
          if (ext && !chosen.toLowerCase().endsWith(ext.toLowerCase()))
            chosen += ext;
        } catch (e) {
          error.textContent = e.message;
          return;
        }
      }
      finish({ folderId: select.value || null, name: chosen });
    });
    box.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (e.key === "Escape") finish(null);
    });
    modal.append(box);
    document.body.append(modal);
    (move ? select : input).focus();
    input.select();
  });
}
export { mountFolderBrowser } from "./folder-explorer.js";
