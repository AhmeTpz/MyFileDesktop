import { t } from "./i18n.js";

export function createWindowManager(taskHost) {
  const records = new Map();
  let z = 100,
    active = null;
  const mobile = () => innerWidth <= 600;
  const taskbar = taskHost.closest(".taskbar");
  const availableHeight = () => innerHeight - (taskbar?.offsetHeight || 34);
  function updateTitle(r, name) {
    r.el.setAttribute("aria-label", name);
    r.el.querySelector(".xp-window-title > span").textContent = name;
    r.task.textContent = name;
    r.task.title = name;
  }
  function constrain(r) {
    r.width = Math.min(Math.max(340, r.width), innerWidth - 12);
    r.height = Math.min(Math.max(240, r.height), availableHeight() - 12);
    r.x = Math.max(0, Math.min(r.x, innerWidth - r.width));
    r.y = Math.max(0, Math.min(r.y, availableHeight() - r.height));
  }
  function place(r, preserveBounds = false) {
    const bounds = preserveBounds ? { ...r } : r;
    if (!mobile()) constrain(bounds);
    const full = r.maximized || mobile();
    Object.assign(r.el.style, {
      left: (full ? 0 : bounds.x) + "px",
      top: (full ? 0 : bounds.y) + "px",
      width: (full ? innerWidth : bounds.width) + "px",
      height: (full ? availableHeight() : bounds.height) + "px",
    });
    r.el.classList.toggle("maximized", full);
    r.maxButton.textContent = r.maximized ? "❐" : "□";
    r.maxButton.dataset.i18nAria = r.maximized ? "window_restore" : "window_maximize";
    r.maxButton.setAttribute("aria-label", t(r.maxButton.dataset.i18nAria));
  }
  function focus(r, moveFocus = true) {
    active = r.id;
    r.minimized = false;
    r.el.hidden = false;
    r.el.style.zIndex = ++z;
    for (const other of records.values()) {
      other.el.classList.toggle("active", other === r);
      other.task.classList.toggle("active", other === r);
      other.task.setAttribute("aria-pressed", String(other === r));
    }
    r.task.scrollIntoView({ block: "nearest", inline: "nearest" });
    if (moveFocus)
      try {
        r.el.focus({ preventScroll: true });
      } catch {}
  }
  function close(id, approved = false) {
    const r = records.get(id);
    if (!r) return;
    if (r.closing) return;
    if (!approved && r.dispose?.beforeClose) {
      const result = r.dispose.beforeClose();
      if (result && typeof result.then === "function") {
        r.closing = true;
        result
          .then((ok) => {
            r.closing = false;
            if (ok && records.get(id) === r) close(id, true);
          })
          .catch((e) => {
            r.closing = false;
            console.error("Pencere kapanamadı:", e);
          });
        return;
      }
      if (!result) return;
    }
    r.closed = true;
    r.dispose?.();
    r.el.remove();
    r.task.remove();
    records.delete(id);
    if (active === id) {
      active = null;
      const remaining = [...records.values()].filter((r) => !r.minimized);
      if (remaining.length) focus(remaining.at(-1));
    }
  }
  function open(entry, initial = {}) {
    if (records.has(entry.id)) {
      const r = records.get(entry.id);
      focus(r);
      return { record: r, created: false };
    }
    const offset = (records.size % 7) * 25;
    const r = {
      id: entry.id,
      entry,
      x: 55 + offset,
      y: 65 + offset,
      width: initial.width || 670,
      height: initial.height || 490,
      maximized: false,
      minimized: false,
      dispose: null,
      localizedTitle: initial.localizedTitle,
    };
    const el = document.createElement("section");
    r.el = el;
    el.className = "xp-window";
    el.setAttribute("role", "dialog");
    el.setAttribute("aria-label", entry.name);
    el.tabIndex = -1;
    const bar = document.createElement("div");
    bar.className = "xp-window-title";
    const title = document.createElement("span");
    title.textContent = entry.name;
    bar.append(title);
    const controls = document.createElement("div");
    controls.className = "xp-window-controls";
    const button = (text, label, action) => {
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = text;
      b.dataset.i18nAria = label;
      b.setAttribute("aria-label", t(label));
      b.onclick = action;
      controls.append(b);
      return b;
    };
    button("—", "window_minimize", () => {
      r.minimized = true;
      el.hidden = true;
      r.task.classList.remove("active");
      r.task.setAttribute("aria-pressed", "false");
      if (active === r.id) active = null;
    });
    r.maxButton = button("□", "window_maximize", () => {
      r.maximized = !r.maximized;
      place(r);
    });
    button("×", "window_close", () => close(r.id)).className = "window-close";
    bar.append(controls);
    const content = document.createElement("div");
    content.className = "xp-window-content";
    el.append(bar, content);
    r.content = content;
    const task = document.createElement("button");
    task.className = "window-task";
    task.textContent = entry.name;
    task.title = entry.name;
    task.onclick = () => focus(r);
    r.task = task;
    taskHost.append(task);
    document.body.append(el);
    records.set(r.id, r);
    if (r.localizedTitle) updateTitle(r, r.localizedTitle());
    const activateFromPointer = (ev) => {
      const control = ev.target.closest(
        "input,textarea,select,button,a,[contenteditable],[tabindex],[data-preserve-input-focus]",
      );
      focus(r, !control || control === el);
    };
    el.addEventListener("pointerdown", activateFromPointer, { capture: true });
    el.addEventListener("mousedown", activateFromPointer, { capture: true });
    el.addEventListener("focusin", () => focus(r, false));
    el.addEventListener("contextmenu", (ev) => ev.stopPropagation());
    let drag = null;
    bar.addEventListener("pointerdown", (ev) => {
      if (
        ev.button !== 0 ||
        ev.target.closest("button") ||
        r.maximized ||
        mobile()
      )
        return;
      constrain(r);
      drag = { x: ev.clientX, y: ev.clientY, left: r.x, top: r.y };
      bar.setPointerCapture(ev.pointerId);
      ev.preventDefault();
    });
    bar.addEventListener("pointermove", (ev) => {
      if (!drag) return;
      r.x = drag.left + ev.clientX - drag.x;
      r.y = drag.top + ev.clientY - drag.y;
      place(r);
    });
    const stop = () => (drag = null);
    bar.addEventListener("pointerup", stop);
    bar.addEventListener("pointercancel", stop);
    bar.ondblclick = (ev) => {
      if (!ev.target.closest("button")) {
        r.maximized = !r.maximized;
        place(r);
      }
    };
    for (const edge of ["n", "s", "e", "w", "ne", "nw", "se", "sw"]) {
      const handle = document.createElement("div");
      handle.className = "resize-handle " + edge;
      el.append(handle);
      let resize = null;
      handle.onpointerdown = (ev) => {
        if (ev.button !== 0 || mobile() || r.maximized) return;
        constrain(r);
        resize = {
          x: ev.clientX,
          y: ev.clientY,
          left: r.x,
          top: r.y,
          width: r.width,
          height: r.height,
        };
        handle.setPointerCapture(ev.pointerId);
        ev.preventDefault();
      };
      handle.onpointermove = (ev) => {
        if (!resize) return;
        const dx = ev.clientX - resize.x,
          dy = ev.clientY - resize.y;
        if (edge.includes("e")) r.width = Math.max(340, resize.width + dx);
        if (edge.includes("s")) r.height = Math.max(240, resize.height + dy);
        if (edge.includes("w")) {
          r.width = Math.max(340, resize.width - dx);
          r.x = resize.left + resize.width - r.width;
        }
        if (edge.includes("n")) {
          r.height = Math.max(240, resize.height - dy);
          r.y = resize.top + resize.height - r.height;
        }
        place(r);
      };
      handle.onpointerup = handle.onpointercancel = () => (resize = null);
    }
    place(r);
    focus(r);
    return { record: r, created: true };
  }
  window.addEventListener("resize", () => records.forEach((r) => place(r)));
  if (taskbar) new ResizeObserver(() => records.forEach((r) => place(r, true))).observe(taskbar);
  document.addEventListener("cxp:language", () => {
    for (const r of records.values()) if (r.localizedTitle) updateTitle(r, r.localizedTitle());
  });
  function title(id, render) {
    const r = records.get(id);
    if (!r) return;
    r.localizedTitle = render;
    updateTitle(r, render());
  }
  function rename(id, name) {
    const r = records.get(id);
    if (!r) return;
    updateTitle(r, name);
    const heading = r.content.querySelector("h3");
    if (heading) heading.textContent = name;
    for (const a of r.content.querySelectorAll("a[download]"))
      a.download = name;
  }
  return { open, close, rename, title, records, layout: place };
}
