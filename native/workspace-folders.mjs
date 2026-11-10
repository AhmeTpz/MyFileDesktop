import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { uniqueCopy, inside, safeName } from "./util.mjs";
import {
  descendants,
  isFolder,
  parentOf,
  validEntryName,
  workspaceNameKey,
  availableWorkspaceName,
} from "../shared/workspace-model.js";

export function migrateFolders(entries) {
  for (const e of entries.values()) {
    e.kind ||= "file";
    e.parentId ||= null;
  }
  for (const e of entries.values()) {
    const seen = new Set([e.id]);
    let id = e.parentId;
    while (id) {
      const parent = entries.get(id);
      if (!isFolder(parent) || seen.has(id)) {
        e.parentId = null;
        break;
      }
      seen.add(id);
      id = parent.parentId;
    }
  }
}
export function repairWorkspaceNames(entries) {
  const folders = new Map();
  let repaired = 0;
  for (const entry of entries.values()) {
    const parent = parentOf(entry);
    if (!folders.has(parent)) folders.set(parent, new Set());
    const names = folders.get(parent);
    const name = availableWorkspaceName(
      safeName(entry.name),
      names,
      isFolder(entry),
    );
    if (name !== entry.name) {
      entry.name = name;
      repaired++;
    }
    names.add(workspaceNameKey(name));
  }
  return repaired;
}
export const folderMethods = {
  folderId(id, fallback = false) {
    if (id == null || id === "") return null;
    if (typeof id !== "string" || !isFolder(this.entries.get(id))) {
      if (fallback) return null;
      throw Error("Hedef klasör bulunamadı.");
    }
    return id;
  },
  uniqueName(name, parentId = null, excludeId = null, folder = false) {
    name = validEntryName(safeName(name));
    const names = new Set(
      [...this.entries.values()]
        .filter((e) => parentOf(e) === parentId && e.id !== excludeId)
        .map((e) => workspaceNameKey(e.name)),
    );
    return availableWorkspaceName(name, names, folder);
  },
  async createFolder(name = "Yeni Klasör", parentId = null) {
    name = validEntryName(name);
    parentId = this.folderId(parentId);
    if (this.entries.size >= 2000)
      throw Error("Çalışma alanı sınırı 2000 kayıt.");
    const e = {
      id: randomUUID(),
      kind: "folder",
      name: this.uniqueName(name, parentId, null, true),
      parentId,
    };
    this.entries.set(e.id, e);
    await this.persist();
    return this.public(e);
  },
  async moveEntries(ids, parentId = null) {
    parentId = this.folderId(parentId);
    if (!Array.isArray(ids) || !ids.length || ids.length > 2000)
      throw Error("Geçersiz seçim.");
    if (ids.some((id) => typeof id !== "string" || !this.entries.has(id)))
      throw Error("Kayıt bulunamadı.");
    const all = [...this.entries.values()],
      selected = descendants(all, ids);
    if (parentId && selected.has(parentId))
      throw Error("Klasör kendi içine veya altına taşınamaz.");
    const roots = ids.filter(
      (id) => !selected.has(this.entries.get(id)?.parentId),
    );
    for (const id of roots) {
      const e = this.entries.get(id);
      if (!e) throw Error("Kayıt bulunamadı.");
      e.name = this.uniqueName(e.name, parentId, e.id, isFolder(e));
      e.parentId = parentId;
      delete e.cell;
    }
    await this.persist();
    return roots.map((id) => this.public(this.entries.get(id)));
  },
  async removeEntries(ids) {
    if (
      !Array.isArray(ids) ||
      ids.length > 2000 ||
      ids.some((id) => typeof id !== "string")
    )
      throw Error("Geçersiz seçim.");
    const all = descendants([...this.entries.values()], ids);
    for (const id of all) {
      const e = this.entries.get(id);
      if (!e) continue;
      if (e.kind === "studio-project" && e.projectId)
        this.ui.removedProjectIds = [
          ...new Set([...(this.ui.removedProjectIds || []), e.projectId]),
        ];
      this.entries.delete(id);
      if (e.preview && inside(path.join(this.root, "previews"), e.preview))
        await fs.rm(e.preview, { force: true });
    }
    await this.persist();
    return [...all];
  },
  async duplicateEntries(ids) {
    const all = [...this.entries.values()],
      tree = descendants(all, ids),
      result = [];
    const copy = async (id, parent) => {
      const e = this.entries.get(id);
      if (!e) return;
      if (isFolder(e)) {
        const folder = await this.createFolder(e.name + " - Kopya", parent);
        result.push(folder);
        for (const child of all.filter((c) => parentOf(c) === id))
          await copy(child.id, folder.id);
      } else {
        const ext = path.extname(e.name),
          name = path.parse(e.name).name + " - Kopya" + ext;
        result.push(
          await this.publishFile(e.path, {
            name,
            folderId: parent,
            kind: e.kind,
          }),
        );
      }
    };
    for (const id of ids.filter(
      (id) => !tree.has(this.entries.get(id)?.parentId),
    ))
      await copy(id, parentOf(this.entries.get(id)));
    return result;
  },
  async importTree(paths, parentId = null) {
    parentId = this.folderId(parentId);
    const result = [];
    const visit = async (p, parent, depth = 0) => {
      if (depth > 20) throw Error("Klasör derinliği sınırı.");
      const st = await fs.lstat(p);
      if (st.isSymbolicLink()) return;
      if (st.isDirectory()) {
        const folder = await this.createFolder(path.basename(p), parent);
        result.push(folder);
        for (const name of await fs.readdir(p))
          await visit(path.join(p, name), folder.id, depth + 1);
      } else if (st.isFile())
        result.push(await this.add(p, { parentId: parent }));
    };
    for (const p of paths) await visit(p, parentId);
    return result;
  },
  async publishFile(
    file,
    {
      name = path.basename(file),
      folderId = null,
      replaceId = null,
      revision = null,
      kind = "file",
      projectId,
    } = {},
  ) {
    const existing = replaceId
      ? await this.assertRevision(replaceId, revision)
      : null;
    const target = existing
        ? parentOf(existing)
        : this.folderId(folderId, true),
      fallback = !existing && !!folderId && target === null;
    name = existing ? existing.name : this.uniqueName(name, target);
    const dest = await uniqueCopy(
      file,
      path.join(this.root, "outputs"),
      randomUUID() + "-" + name,
    );
    try {
      if (existing) await this.assertRevision(existing.id, revision);
      const item = await this.add(dest, {
        name,
        output: true,
        parentId: target,
        id: existing?.id,
        kind,
        projectId,
      });
      return { ...item, destinationFallback: fallback };
    } catch (error) {
      if (existing) this.entries.set(existing.id, existing);
      else
        for (const [id, e] of this.entries)
          if (e.path === dest) this.entries.delete(id);
      await fs.rm(dest, { force: true });
      throw error;
    }
  },
  async exportEntries(ids, destination, signal, progress = () => {}) {
    if (
      !Array.isArray(ids) ||
      !ids.length ||
      ids.length > 2000 ||
      typeof destination !== "string" ||
      !path.isAbsolute(destination)
    )
      throw Error("Geçersiz dışa aktarım.");
    const all = [...this.entries.values()],
      tree = descendants(all, ids),
      roots = ids.filter((id) => !tree.has(this.entries.get(id)?.parentId));
    const exported = [];
    const visit = async (id, folder) => {
      signal?.throwIfAborted();
      const e = this.entries.get(id);
      if (!e) throw Error("Kayıt bulunamadı.");
      if (isFolder(e)) {
        let dir,
          n = 0;
        while (true) {
          dir = path.join(folder, e.name + (n ? ` (${n})` : ""));
          if (!inside(destination, dir)) throw Error("Geçersiz klasör yolu.");
          try {
            await fs.mkdir(dir);
            break;
          } catch (error) {
            if (error.code !== "EEXIST") throw error;
            n++;
          }
        }
        exported.push(dir);
        progress(exported.length, tree.size);
        for (const child of all.filter((x) => parentOf(x) === id))
          await visit(child.id, dir);
      } else {
        await this.assertRevision(e.id, this.revision(e));
        const out = await uniqueCopy(e.path, folder, e.name);
        signal?.throwIfAborted();
        exported.push(out);
        progress(exported.length, tree.size);
      }
    };
    for (const id of roots) await visit(id, destination);
    return exported;
  },
};
