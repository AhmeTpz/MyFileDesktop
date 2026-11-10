export const isFolder = (e) => e?.kind === "folder";
export const isProject = (e) =>
  e?.kind === "studio-project" || /\.cxp-proj$/i.test(e?.name || "");
export const parentOf = (e) => e?.parentId || null;
export function childrenOf(entries, id = null) {
  return entries.filter((e) => parentOf(e) === id);
}
export function descendants(entries, ids) {
  const result = new Set(ids);
  let added = true;
  while (added) {
    added = false;
    for (const e of entries)
      if (e.parentId && result.has(e.parentId) && !result.has(e.id)) {
        result.add(e.id);
        added = true;
      }
  }
  return result;
}
export function folderPath(entries, id) {
  const result = [],
    seen = new Set();
  while (id && !seen.has(id)) {
    seen.add(id);
    const e = entries.find((e) => e.id === id);
    if (!isFolder(e)) break;
    result.unshift(e);
    id = e.parentId;
  }
  return result;
}
export function validEntryName(name) {
  name = String(name || "")
    .trim()
    .normalize("NFC");
  if (
    !name ||
    name.length > 180 ||
    /[<>:"/\\|?*\x00-\x1f]/.test(name) ||
    /[. ]$/.test(name) ||
    /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name)
  )
    throw Error("Geçerli bir dosya/klasör adı yaz.");
  return name;
}
export const workspaceNameKey = (name) =>
  String(name).normalize("NFC").toLocaleLowerCase("tr");
export function availableWorkspaceName(name, names, folder = false) {
  const ext = folder ? "" : name.match(/\.[^.]+$/)?.[0] || "",
    stem = ext ? name.slice(0, -ext.length) : name;
  let candidate = name,
    n = 1;
  while (names.has(workspaceNameKey(candidate))) {
    const suffix = ` (${n++})`;
    candidate =
      stem.slice(0, Math.max(1, 180 - ext.length - suffix.length)) +
      suffix +
      ext;
  }
  return candidate;
}
export function normalizeFolderView(value = {}) {
  return {
    view: ["tiles", "thumbnails", "icons", "details"].includes(value.view)
      ? value.view
      : "tiles",
    sort: ["name", "type", "size", "modified", "added"].includes(value.sort)
      ? value.sort
      : "name",
    direction: value.direction === "desc" ? "desc" : "asc",
  };
}
export function entryType(entry) {
  if (isFolder(entry)) return "Dosya klasörü";
  if (isProject(entry)) return "MyFileDesktop projesi";
  const ext = (
    entry.ext ||
    entry.name?.split(".").pop() ||
    ""
  ).toUpperCase();
  return ext ? `${ext} dosyası` : "Dosya";
}
export function sortWorkspaceEntries(
  entries,
  sort = "name",
  direction = "asc",
) {
  const compare = (a, b) =>
    String(a || "").localeCompare(String(b || ""), "tr", {
      numeric: true,
      sensitivity: "base",
    });
  return entries
    .map((entry, index) => ({ entry, index }))
    .sort((a, b) => {
      if (isFolder(a.entry) !== isFolder(b.entry))
        return isFolder(a.entry) ? -1 : 1;
      let delta =
        sort === "type"
          ? compare(entryType(a.entry), entryType(b.entry))
          : sort === "size"
            ? (a.entry.size || 0) - (b.entry.size || 0)
            : sort === "modified"
              ? (a.entry.modifiedAt || 0) - (b.entry.modifiedAt || 0)
              : sort === "added"
                ? a.index - b.index
                : compare(a.entry.name, b.entry.name);
      if (!delta) delta = compare(a.entry.name, b.entry.name);
      return (direction === "desc" ? -1 : 1) * delta;
    })
    .map((item) => item.entry);
}
