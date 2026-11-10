import { localizedText, t } from "./i18n.js";
import { formatBytes } from "./shared/media-profiles.js";

export function componentDescription(pack) {
  return t("component_required", {
    name: localizedText(pack.label),
    size: formatBytes(pack.size),
  });
}

export async function missingComponent(api, id) {
  const pack = (await api.state()).packages.find((entry) => entry.id === id);
  return pack?.installed ? null : pack;
}

export function mountComponentGate(host, api, pack, resume) {
  const panel = document.createElement("section");
  panel.className = "component-gate";
  panel.dataset.component = pack.id;
  const description = document.createElement("p");
  description.textContent = componentDescription(pack);
  const status = document.createElement("p");
  status.setAttribute("role", "status");
  const button = document.createElement("button");
  button.type = "button";
  button.className = "xp-button";
  button.dataset.i18n = "component_continue";
  button.textContent = t("component_continue");
  let installed = false;
  if (pack.busy) status.textContent = t("component_busy");
  button.onclick = async () => {
    button.disabled = true;
    try {
      if (!installed) {
        status.textContent = t("component_downloading");
        await api.installPackage(pack.id);
        installed = true;
      }
    } catch (error) {
      status.textContent = localizedText(error.message);
      button.disabled = false;
      return;
    }
    if (!panel.isConnected) return;
    try {
      await resume();
      panel.remove();
    } catch (error) {
      status.textContent = localizedText(error.message);
      button.dataset.i18n = "component_resume";
      button.textContent = t("component_resume");
      button.disabled = false;
    }
  };
  panel.append(description, button, status);
  host.append(panel);
  return panel;
}
