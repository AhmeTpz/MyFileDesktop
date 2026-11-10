import { updateFileIcon } from "./file-icons.js";
import { entryType } from "./shared/workspace-model.js";
export const GRID_W = 72,
  GRID_H = 76;
const MAX_DESKTOP_COLUMNS = 16;
const DESKTOP_COLUMN_TARGET = 65;
const DESKTOP_COLUMNS_KEY = "cxp.desktopColumns.v3";
const MAX_DESKTOP_ZOOM = 1.25;
const DESKTOP_ZOOM_HEIGHT = 720;

export function cellsFrom(start, count, occupied = new Set(), cols = 1) {
  const result = [];
  let { x, y } = start;
  x = Math.max(0, Math.min(x, cols - 1));
  y = Math.max(0, y);
  while (result.length < count) {
    const key = `${x},${y}`;
    if (!occupied.has(key)) {
      result.push({ x, y });
      occupied.add(key);
    }
    x++;
    if (x >= cols) {
      x = 0;
      y++;
    }
  }
  return result;
}

export function createDesktop({
  root,
  desktop,
  entries,
  selected,
  onOpen,
  onRename,
  onMenu,
  onChange,
  onHideMenus,
  onDragOut,
  notify,
  onMoveTo,
  onActivate,
  onRemove,
  getGrid = () => ({ width: GRID_W, height: GRID_H }),
}) {
  let gesture = null,
    lastTap = null;
  const listeners = new AbortController();
  const listen = (target, type, fn) =>
    target.addEventListener(type, fn, { signal: listeners.signal });
  const fixedDesktop = root.id === "files";
  let desktopColumns, zoom = 1, cellWidth = getGrid().width;
  const desktopWidth = () => {
    const style = getComputedStyle(desktop);
    return Math.max(
      1,
      desktop.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight),
    );
  };
  const cols = () => {
    if (!fixedDesktop)
      return Math.max(1, Math.floor(root.clientWidth / getGrid().width));
    if (desktopColumns) return desktopColumns;
    desktopColumns = Math.max(
      1,
      Math.min(MAX_DESKTOP_COLUMNS, Math.floor(desktopWidth() / DESKTOP_COLUMN_TARGET)),
    );
    try {
      const saved = Number(localStorage.getItem(DESKTOP_COLUMNS_KEY));
      // Add columns to existing wide desktops without rewriting saved cells.
      const previous = Number(localStorage.getItem("cxp.desktopColumns.v2"));
      const legacy = Number(localStorage.getItem("cxp.desktopColumns"));
      const migrated = previous === 12 || (!previous && legacy === 10)
        ? MAX_DESKTOP_COLUMNS : Math.max(previous || legacy, desktopColumns);
      const preferred = saved || migrated;
      if (Number.isInteger(preferred) && preferred >= 1 && preferred <= MAX_DESKTOP_COLUMNS)
        desktopColumns = preferred;
      if (saved !== desktopColumns)
        localStorage.setItem(DESKTOP_COLUMNS_KEY, String(desktopColumns));
    } catch {
      // Keep the column count for this session if storage is unavailable.
    }
    return desktopColumns;
  };
  function layout() {
    const grid = getGrid(),
      height = grid.height;
    const used = new Set();
    const count = cols();
    cellWidth = grid.width;
    if (fixedDesktop) {
      const available = desktopWidth();
      zoom = Math.min(
        available / (count * grid.width),
        Math.max(1, window.innerHeight) / DESKTOP_ZOOM_HEIGHT,
        MAX_DESKTOP_ZOOM,
      );
      // Keep columns spread across the desktop when icon zoom is limited by height.
      cellWidth = available / (count * zoom);
      root.style.width = count * cellWidth + "px";
      root.style.zoom = String(zoom);
    }
    if (grid.autoArrange)
      entries.forEach((e, i) => {
        e.cell = { x: i % count, y: Math.floor(i / count) };
      });
    for (const e of entries) {
      if (e.cell && e.cell.x < count && !used.has(`${e.cell.x},${e.cell.y}`))
        used.add(`${e.cell.x},${e.cell.y}`);
      else e.cell = null;
    }
    for (const e of entries) {
      if (!e.cell) {
        let i = 0;
        while (used.has(`${i % count},${Math.floor(i / count)}`)) i++;
        e.cell = { x: i % count, y: Math.floor(i / count) };
        used.add(`${e.cell.x},${e.cell.y}`);
      }
      const el = root.querySelector(`[data-id="${e.id}"]`);
      if (el) {
        el.style.left = e.cell.x * cellWidth + "px";
        el.style.top = e.cell.y * height + "px";
      }
    }
    root.style.minHeight =
      Math.max(
        grid.autoArrange ? 1 : 420,
        ...entries.map((e) => (e.cell.y + 1) * height),
      ) + "px";
    root.style.setProperty("--file-cell-width", cellWidth + "px");
    root.style.setProperty("--file-cell-height", height + "px");
  }
  function sync() {
    for (const el of root.children) {
      const active = selected.has(el.dataset.id);
      el.classList.toggle("selected", active);
      el.setAttribute("aria-selected", String(active));
    }
    onChange();
  }
  function draw() {
    const ids = new Set(entries.map((e) => e.id));
    for (const el of [...root.children])
      if (!ids.has(el.dataset.id)) el.remove();
    for (const e of entries) {
      const existing = root.querySelector(`[data-id="${e.id}"]`);
      if (existing) {
        existing.dataset.kind = e.kind || "file";
        existing.title = e.name;
        existing.setAttribute("aria-label", e.name);
        const nameEl = existing.querySelector(".file-name");
        if (nameEl) nameEl.textContent = e.name;
        updateMetadata(existing, e);
        updateFileIcon(existing, e);
        continue;
      }
      const el = document.createElement("div");
      el.className = "file";
      el.dataset.id = e.id;
      el.dataset.kind = e.kind || "file";
      el.tabIndex = 0;
      el.setAttribute("role", "option");
      el.setAttribute("aria-label", e.name);
      el.title = e.name;
      const name = document.createElement("span");
      name.className = "file-name";
      name.textContent = e.name;
      el.append(name);
      updateFileIcon(el, e);
      updateMetadata(el, e);
      if (e.output) {
        const badge = document.createElement("span");
        badge.className = "output-badge";
        badge.textContent = "Yeni";
        el.append(badge);
      }
      root.append(el);
    }
    entries.forEach((e, index) => {
      const node = root.querySelector(`[data-id="${e.id}"]`);
      if (node && root.children[index] !== node)
        root.insertBefore(node, root.children[index] || null);
    });
    layout();
    sync();
  }
  root.setAttribute("role", "listbox");
  function updateMetadata(el, e) {
    if (!getGrid().autoArrange) return;
    const size =
      e.size == null
        ? ""
        : e.size < 1024
          ? `${e.size} B`
          : e.size < 1024 ** 2
            ? `${(e.size / 1024).toLocaleString("tr", { maximumFractionDigits: 1 })} KB`
            : `${(e.size / 1024 ** 2).toLocaleString("tr", { maximumFractionDigits: 1 })} MB`;
    for (const [className, text] of [
      ["file-type", entryType(e)],
      ["file-bytes", e.kind === "folder" ? "" : size],
      [
        "file-modified",
        e.modifiedAt ? new Date(e.modifiedAt).toLocaleDateString("tr") : "—",
      ],
    ]) {
      let node = el.querySelector("." + className);
      if (!node) {
        node = document.createElement("span");
        node.className = className;
        el.append(node);
      }
      node.textContent = text;
    }
  }
  root.setAttribute("aria-multiselectable", "true");
  function pdfDropTarget(hits) {
    const top = hits.map((el) => el.closest(".xp-window")).find(Boolean);
    return hits.map((el) => el.closest(".xp-pdf-workspace"))
      .find((pdf) => pdf && pdf.closest(".xp-window") === top);
  }
  listen(desktop, "pointerdown", (ev) => {
    if (
      ev.button !== 0 ||
      ev.target.closest(
        "button,input,dialog,.desktop-guide,.welcome,.desktop-header",
      )
    )
      return;
    const file = ev.target.closest(".file");
    if (!file && ev.pointerType === "touch") return;
    onHideMenus();
    onActivate?.();
    if (file) {
      const id = file.dataset.id,
        wasSelected = selected.has(id);
      if (ev.ctrlKey || ev.metaKey) {
        wasSelected ? selected.delete(id) : selected.add(id);
      } else if (!wasSelected) {
        selected.clear();
        selected.add(id);
      }
      sync();
      file.focus({ preventScroll: true });
      gesture = {
        kind: "move",
        id,
        wasSelected,
        onLabel: !!ev.target.closest(".file-name"),
        startX: ev.clientX,
        startY: ev.clientY,
        ids: new Set(selected),
        positions: entries
          .filter((e) => selected.has(e.id))
          .map((e) => ({ id: e.id, ...e.cell })),
        moved: false,
        modifier: ev.ctrlKey || ev.metaKey,
      };
    } else {
      gesture = {
        kind: "select",
        startX: ev.clientX,
        startY: ev.clientY,
        base: ev.ctrlKey || ev.metaKey ? new Set(selected) : new Set(),
        moved: false,
      };
      selected.clear();
      gesture.base.forEach((id) => selected.add(id));
      sync();
    }
    desktop.setPointerCapture(ev.pointerId);
    ev.preventDefault();
  });
  listen(desktop, "pointermove", (ev) => {
    if (!gesture) return;
    const g = gesture,
      dx = ev.clientX - g.startX,
      dy = ev.clientY - g.startY;
    if (!g.moved && Math.hypot(dx, dy) < 5) return;
    g.moved = true;
    lastTap = null;
    if (g.kind === "move") {
      const pdf = pdfDropTarget(document.elementsFromPoint(ev.clientX, ev.clientY));
      if (g.pdfTarget && g.pdfTarget !== pdf)
        g.pdfTarget.dispatchEvent(new CustomEvent("cxp:pdf-drag"));
      g.pdfTarget = pdf;
      pdf?.dispatchEvent(new CustomEvent("cxp:pdf-drag", {
        detail: { x: ev.clientX, y: ev.clientY },
      }));
      const margin = 2;
      const isOutOfWindow =
        ev.clientX < margin ||
        ev.clientX > window.innerWidth - margin ||
        ev.clientY < margin ||
        ev.clientY > window.innerHeight - margin;

      if (isOutOfWindow && onDragOut && g.positions.length) {
        for (const el of root.children) {
          el.style.transform = "";
          el.classList.remove("moving");
        }
        const ids = g.positions.map((p) => p.id);
        gesture = null;
        try {
          desktop.releasePointerCapture(ev.pointerId);
        } catch {}
        onDragOut(ids);
        return;
      }

      for (const p of g.positions) {
        const el = root.querySelector(`[data-id="${p.id}"]`);
        el.style.transform = `translate(${dx / zoom}px,${dy / zoom}px)`;
        el.classList.add("moving");
      }
    } else {
      const left = Math.min(ev.clientX, g.startX),
        top = Math.min(ev.clientY, g.startY),
        right = Math.max(ev.clientX, g.startX),
        bottom = Math.max(ev.clientY, g.startY);
      selected.clear();
      g.base.forEach((id) => selected.add(id));
      for (const el of root.children) {
        const r = el.getBoundingClientRect();
        if (
          r.right > left &&
          r.left < right &&
          r.bottom > top &&
          r.top < bottom
        )
          selected.add(el.dataset.id);
      }
      sync();
      let box = desktop.querySelector(".selection-box");
      if (!box) {
        box = document.createElement("div");
        box.className = "selection-box";
        desktop.append(box);
      }
      const r = desktop.getBoundingClientRect();
      Object.assign(box.style, {
        left: left - r.left + desktop.scrollLeft + "px",
        top: top - r.top + desktop.scrollTop + "px",
        width: right - left + "px",
        height: bottom - top + "px",
      });
    }
  });
  function finish(ev, cancel = false) {
    if (!gesture) return;
    const g = gesture;
    gesture = null;
    desktop.querySelector(".selection-box")?.remove();
    g.pdfTarget?.dispatchEvent(new CustomEvent("cxp:pdf-drag"));
    if (g.kind === "move" && g.moved && !cancel && g.positions.length) {
      const hit = document.elementsFromPoint?.(ev.clientX, ev.clientY) || [];
      const pdf = pdfDropTarget(hit);
      if (pdf) {
        for (const el of root.children) {
          el.style.transform = "";
          el.classList.remove("moving");
        }
        pdf.dispatchEvent(new CustomEvent("cxp:pdf-drop", {
          detail: { x: ev.clientX, y: ev.clientY, ids: g.positions.map((p) => p.id) },
        }));
        sync();
        return;
      }
      const folder = hit
        .map((el) => el.closest?.('[data-kind="folder"]'))
        .find((el) => el && !g.ids.has(el.dataset.id));
      const area = hit
        .map((el) => el.closest?.(".workspace-files"))
        .find(Boolean);
      const target = folder?.dataset.id;
      const toDesktop =
        root.id !== "files" && hit.some((el) => el.id === "desktop");
      if (onMoveTo && (target || (area && area !== root) || toDesktop)) {
        for (const el of root.children) {
          el.style.transform = "";
          el.classList.remove("moving");
        }
        onMoveTo([...g.ids], target || area?.dataset.folderId || null);
        sync();
        return;
      }
      const grabbed = fixedDesktop && g.positions.find((p) => p.id === g.id);
      let dx = grabbed
          ? cellAt(ev.clientX, ev.clientY).x - grabbed.x
          : Math.round((ev.clientX - g.startX) / (cellWidth * zoom)),
        dy = Math.round((ev.clientY - g.startY) / (getGrid().height * zoom));
      dx = Math.max(
        -Math.min(...g.positions.map((p) => p.x)),
        Math.min(dx, cols() - 1 - Math.max(...g.positions.map((p) => p.x))),
      );
      dy = Math.max(
        -Math.min(...g.positions.map((p) => p.y)),
        Math.min(dy, 100),
      );
      const occupied = new Set(
        entries
          .filter((e) => !g.ids.has(e.id))
          .map((e) => `${e.cell.x},${e.cell.y}`),
      );
      if (getGrid().autoArrange) {
        /* Sorted folder views stay compact after an internal drag. */
      } else if (
        g.positions.some((p) => occupied.has(`${p.x + dx},${p.y + dy}`))
      )
        notify("Bu konum dolu. Dosyaları boş bir alana bırak.");
      else
        for (const p of g.positions)
          entries.find((e) => e.id === p.id).cell = {
            x: p.x + dx,
            y: p.y + dy,
          };
    }
    for (const el of root.children) {
      el.style.transform = "";
      el.classList.remove("moving");
    }
    layout();
    sync();
    if (!cancel && g.kind === "move" && !g.moved && !g.modifier) {
      if (ev.pointerType === "touch") {
        onMenu(ev.clientX, ev.clientY);
        return;
      }
      const now = performance.now();
      if (lastTap?.id === g.id && now - lastTap.time < 450) {
        lastTap = null;
        onOpen([g.id]);
      } else if (
        lastTap?.id === g.id &&
        g.wasSelected &&
        g.onLabel &&
        now - lastTap.time >= 500 &&
        now - lastTap.time <= 2000
      ) {
        lastTap = null;
        onRename(g.id);
      } else {
        lastTap = { id: g.id, time: now };
      }
    }
  }
  listen(desktop, "pointerup", (ev) => finish(ev));
  listen(desktop, "pointercancel", (ev) => finish(ev, true));
  listen(desktop, "lostpointercapture", (ev) => {
    if (gesture) finish(ev, true);
  });
  listen(desktop, "contextmenu", (ev) => {
    onActivate?.();
    ev.preventDefault();
    const file = ev.target.closest(".file");
    if (file) {
      if (!selected.has(file.dataset.id)) {
        selected.clear();
        selected.add(file.dataset.id);
      }
    } else selected.clear();
    sync();
    onMenu(ev.clientX, ev.clientY);
  });
  listen(root, "keydown", (ev) => {
    const file = ev.target.closest(".file");
    if (!file) return;
    if (ev.key === "Delete" && onRemove) {
      ev.preventDefault();
      onRemove();
    } else if (ev.key === "F2") {
      ev.preventDefault();
      if (selected.size <= 1) onRename(file.dataset.id);
    } else if (ev.key === "Enter") {
      ev.preventDefault();
      onOpen(selected.has(file.dataset.id) ? [...selected] : [file.dataset.id]);
    } else if (ev.key === " ") {
      ev.preventDefault();
      selected.has(file.dataset.id)
        ? selected.delete(file.dataset.id)
        : selected.add(file.dataset.id);
      sync();
    } else if (ev.key === "ContextMenu" || (ev.shiftKey && ev.key === "F10")) {
      ev.preventDefault();
      selected.add(file.dataset.id);
      sync();
      const r = file.getBoundingClientRect();
      onMenu(r.left, r.bottom);
    } else if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === "a") {
      ev.preventDefault();
      entries.forEach((e) => selected.add(e.id));
      sync();
    }
  });
  function cellAt(clientX, clientY) {
    const r = root.getBoundingClientRect();
    const count = cols();
    const column = Math.floor((clientX - r.left) / (cellWidth * zoom));
    const x = Math.max(
      0,
      Math.min(column, count - 1),
    );
    const y = Math.max(0, Math.floor((clientY - r.top) / (getGrid().height * zoom)));
    return { x, y };
  }
  listen(window, "resize", layout);
  const resize = fixedDesktop ? new ResizeObserver(() => {
    if (Math.abs(desktopWidth() - root.getBoundingClientRect().width) > 1)
      layout();
  }) : null;
  resize?.observe(desktop);
  return {
    render: draw,
    sync,
    layout,
    cellAt,
    cols,
    dispose: () => {
      resize?.disconnect();
      listeners.abort();
    },
  };
}
