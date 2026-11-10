import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import {
  serializeTimelineProject,
  validateTimelineProject,
  getAllTracks,
} from "../shared/media-timeline.js";
import { run, uniqueCopy, atomicJSON } from "./util.mjs";
import { probeMedia } from "./media-info.mjs";
import { mediaExtensions } from "../shared/media-formats.js";
import { resolveProjectSource } from "./managed-files.mjs";
import { inside } from "./util.mjs";

export async function inspectMedia(store, packs, id) {
  const e = store.entries.get(id);
  if (!e || e.missing) throw Error("Medya kaynağı bulunamadı.");
  const st = await fs.stat(e.path);
  if (st.size !== e.size || st.mtimeMs !== e.mtime)
    throw Error("Kaynak değişmiş. Dosyayı yeniden ekleyin.");
  const exe = await packs.executable("media", "ffprobe.exe");
  if (!exe)
    throw Error(
      "Video/ses bileşeni gerekli. Dışa aktarma penceresinden kurabilirsiniz.",
    );
  return { ...(await probeMedia(e.path, exe)), revision: store.revision(e) };
}

export async function saveStudioProject(store, project, destination) {
  if (JSON.stringify(project).length > 1_000_000)
    throw Error("Proje çok büyük.");
  validateTimelineProject(project);
  const data = serializeTimelineProject(project),
    sources = [];
  for (const id of new Set(
    getAllTracks(data).flatMap((t) => t.clips.map((c) => c.fileId)),
  )) {
    const e = store.entries.get(id);
    if (!e) throw Error("Proje kaynağı bulunamadı.");
    sources.push({ id, path: e.path, size: e.size, mtime: e.mtime });
  }
  const temp = path.join(store.root, randomUUID() + ".cxp-proj");
  try {
    await fs.writeFile(
      temp,
      JSON.stringify(
        { type: "ConvertorXPStudio", version: 2, project: data, sources },
        null,
        2,
      ),
    );
    return await uniqueCopy(
      temp,
      path.dirname(destination),
      path.basename(destination),
    );
  } finally {
    await fs.rm(temp, { force: true });
  }
}

export async function loadStudioProject(store, file) {
  const st = await fs.stat(file);
  if (st.size > 2_000_000) throw Error("Proje dosyası çok büyük.");
  const data = JSON.parse(await fs.readFile(file, "utf8"));
  if (
    data.type !== "ConvertorXPStudio" ||
    ![1, 2].includes(data.version) ||
    !Array.isArray(data.sources) ||
    data.sources.length > 200
  )
    throw Error("Desteklenmeyen stüdyo projesi.");
  return bindProjectSources(store, data);
}

async function bindProjectSources(store, data) {
  const project = validateTimelineProject(data.project, { allowEmpty: true });
  const mapping = new Map();
  for (const raw of data.sources) {
    const source = resolveProjectSource(store, raw);
    if (
      typeof source.path !== "string" ||
      !mediaExtensions.includes(
        path.extname(source.path).slice(1).toLowerCase(),
      )
    )
      throw Error("Proje medya kaynağı geçersiz.");
    let stat;
    try {
      stat = await fs.stat(source.path);
    } catch {
      throw Error(
        "Proje kaynağı taşınmış veya silinmiş: " + path.basename(source.path),
      );
    }
    if (stat.size !== source.size || stat.mtimeMs !== source.mtime)
      throw Error("Proje kaynağı değişmiş: " + path.basename(source.path));
    let entry = [...store.entries.values()].find(
      (e) => e.path === source.path && !e.missing,
    );
    if (!entry)
      entry = await store.add(source.path, {
        managed: !!store.root && inside(store.root, source.path),
      });
    mapping.set(source.id, store.public(entry));
  }
  for (const track of getAllTracks(project))
    for (const clip of track.clips) {
      const e = mapping.get(clip.fileId);
      if (!e) throw Error("Proje kaynak listesi eksik.");
      clip.fileId = e.id;
      clip.fileUrl = e.url;
      const bound = store.entries.get(e.id);
      clip.sourceRevision = bound ? store.revision?.(bound) : undefined;
      delete clip.filePath;
    }
  return project;
}

async function library(store) {
  if (!store.studioLibraryPromise)
    store.studioLibraryPromise = (async () => {
      try {
        const data = JSON.parse(
          await fs.readFile(
            path.join(store.root, "studio-projects.json"),
            "utf8",
          ),
        );
        if (data.version !== 1 || !Array.isArray(data.projects))
          throw Error("Stüdyo proje kaydı okunamadı.");
        return data;
      } catch (e) {
        if (e.code !== "ENOENT") throw e;
        return { version: 1, projects: [], lastProjectId: null };
      }
    })();
  return store.studioLibraryPromise;
}

export async function listLocalStudioProjects(store) {
  const data = await library(store);
  return data.projects
    .filter((p) => !store.ui?.removedProjectIds?.includes(p.project.id))
    .map((p) => ({
      id: p.project.id,
      entryId: p.entryId,
      name: store.entries.get(p.entryId)?.name
        ? path.parse(store.entries.get(p.entryId).name).name
        : p.project.name,
      originId: p.project.originId || null,
      updatedAt: p.updatedAt,
      last: p.project.id === data.lastProjectId,
    }))
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function saveLocalStudioProject(store, project) {
  const snapshot = structuredClone(project);
  const pending = (store.projectSaveTail || Promise.resolve())
    .catch(() => {})
    .then(() => saveProjectRecord(store, snapshot));
  store.projectSaveTail = pending;
  return pending;
}
async function saveProjectRecord(store, project) {
  if (JSON.stringify(project).length > 1_000_000)
    throw Error("Proje çok büyük.");
  validateTimelineProject(project, { allowEmpty: true });
  if (store.ui.removedProjectIds?.includes(project.id))
    throw Error(
      "Proje kaldırılmış. Yeni bir kopya için Projeyi Farklı Kaydet kullan.",
    );
  const snapshot = serializeTimelineProject(project),
    sources = [];
  for (const id of new Set(
    getAllTracks(snapshot).flatMap((t) => t.clips.map((c) => c.fileId)),
  )) {
    const e = store.entries.get(id);
    if (!e) throw Error("Proje kaynağı bulunamadı: " + id);
    const clips = getAllTracks(snapshot)
      .flatMap((t) => t.clips)
      .filter((c) => c.fileId === id);
    for (const c of clips) {
      if (c.sourceRevision) await store.assertRevision(id, c.sourceRevision);
      else c.sourceRevision = store.revision(e);
    }
    sources.push({ id, path: e.path, size: e.size, mtime: e.mtime });
  }
  const data = await library(store),
    existing = data.projects.findIndex((p) => p.project.id === snapshot.id);
  if (existing < 0 && data.projects.length >= 100)
    throw Error("Stüdyoda 100 proje sınırına ulaşıldı.");
  const entryId = project.workspaceEntryId || data.projects[existing]?.entryId;
  let entry = entryId ? store.entries.get(entryId) : null;
  if (entryId && !entry)
    throw Error(
      "Proje dosyası kaldırılmış. Farklı Kaydet ile yeni kopya oluştur.",
    );
  if (
    entry &&
    (entry.kind !== "studio-project" ||
      (entry.projectId !== snapshot.id &&
        store.openedStudioProjects?.get(entry.id) !== snapshot.id))
  )
    throw Error("Proje kayıt kimliği eşleşmiyor.");
  if (!entry && !getAllTracks(snapshot).some((t) => t.clips.length))
    return { id: snapshot.id, entryId: undefined, updatedAt: Date.now() };
  if (getAllTracks(snapshot).some((t) => t.clips.length) || entry) {
    const temp = path.join(store.root, randomUUID() + ".cxp-proj");
    try {
      const oldName = entry?.name;
      if (entry && snapshot.name !== data.projects[existing]?.project.name)
        entry.name = store.uniqueName(
          (snapshot.name || "Montaj") + ".cxp-proj",
          entry.parentId,
          entry.id,
        );
      else if (entry) snapshot.name = path.parse(entry.name).name;
      await fs.writeFile(
        temp,
        JSON.stringify({
          type: "ConvertorXPStudio",
          version: 2,
          project: snapshot,
          sources,
        }),
      );
      let published;
      try {
        published = await store.publishFile(temp, {
          name: (snapshot.name || "Montaj") + ".cxp-proj",
          folderId: project.destinationFolderId || null,
          replaceId: entry?.id,
          revision: entry ? store.revision(entry) : null,
          kind: "studio-project",
          projectId: snapshot.id,
        });
      } catch (e) {
        if (entry) entry.name = oldName;
        throw e;
      }
      snapshot.workspaceEntryId = published.id;
      entry = store.entries.get(published.id);
    } finally {
      await fs.rm(temp, { force: true });
    }
  }
  const record = {
    project: snapshot,
    sources,
    entryId: entry?.id,
    updatedAt: Date.now(),
  };
  if (existing < 0) data.projects.push(record);
  else data.projects[existing] = record;
  data.lastProjectId = snapshot.id;
  const write = JSON.stringify(data);
  store.studioWriteTail = (store.studioWriteTail || Promise.resolve())
    .catch(() => {})
    .then(() =>
      atomicJSON(
        path.join(store.root, "studio-projects.json"),
        JSON.parse(write),
      ),
    );
  await store.studioWriteTail;
  return { id: snapshot.id, entryId: entry?.id, updatedAt: record.updatedAt };
}

export async function loadLocalStudioProject(store, id) {
  const data = await library(store),
    record = data.projects.find((p) => p.project.id === id);
  if (!record) throw Error("Stüdyo projesi bulunamadı.");
  if (store.ui.removedProjectIds?.includes(id))
    throw Error("Proje kaldırılmış.");
  const restored = await bindProjectSources(store, structuredClone(record));
  restored.workspaceEntryId = record.entryId;
  if (store.entries.get(record.entryId)?.name)
    restored.name = path.parse(store.entries.get(record.entryId).name).name;
  return restored;
}

export async function openStudioProjectEntry(store, id, replacements = {}) {
  const entry = store.entries.get(id);
  if (!entry || entry.kind !== "studio-project")
    throw Error("Stüdyo proje dosyası bulunamadı.");
  const st = await fs.stat(entry.path);
  if (st.size > 2_000_000) throw Error("Proje çok büyük.");
  const data = JSON.parse(await fs.readFile(entry.path, "utf8"));
  if (
    data.type !== "ConvertorXPStudio" ||
    ![1, 2].includes(data.version) ||
    !Array.isArray(data.sources) ||
    data.sources.length > 200
  )
    throw Error("Desteklenmeyen proje.");
  validateTimelineProject(data.project, { allowEmpty: true });
  for (const source of data.sources) {
    const replacement = store.entries.get(replacements[source.id]);
    if (!replacement) continue;
    const info = await inspectMedia(store, store.packs, replacement.id);
    for (const c of getAllTracks(data.project)
      .flatMap((t) => t.clips)
      .filter((c) => c.fileId === source.id)) {
      if (
        c.srcStart + c.srcDuration > info.duration + 0.01 ||
        (c.mediaType === "video" && !info.hasVideo) ||
        (c.mediaType === "audio" && !info.hasAudio)
      )
        throw Error("Seçilen kaynak klip türüne veya süresine uygun değil.");
      c.fileDuration = info.duration;
    }
    Object.assign(source, {
      path: replacement.path,
      size: replacement.size,
      mtime: replacement.mtime,
    });
  }
  data.sources = data.sources.map((s) => resolveProjectSource(store, s));
  const issues = [];
  for (const s of data.sources) {
    try {
      if (
        typeof s.path !== "string" ||
        !mediaExtensions.includes(path.extname(s.path).slice(1).toLowerCase())
      )
        throw Error("Kaynak türü uygun değil");
      const stat = await fs.stat(s.path);
      if (stat.size !== s.size || stat.mtimeMs !== s.mtime)
        throw Error("Kaynak değişmiş");
    } catch (error) {
      issues.push({
        id: s.id,
        name: path.basename(s.path || "Kaynak"),
        message: error.code === "ENOENT" ? "Kaynak bulunamadı" : error.message,
      });
    }
  }
  if (issues.length) return { entryId: id, issues };
  const project = await bindProjectSources(store, data),
    lib = await library(store);
  const registered = lib.projects.find((p) => p.project.id === project.id);
  if (
    (registered && registered.entryId !== id) ||
    store.ui.removedProjectIds?.includes(project.id)
  )
    project.id = "proj-" + randomUUID();
  project.workspaceEntryId = id;
  project.name = path.parse(entry.name).name;
  store.openedStudioProjects ||= new Map();
  store.openedStudioProjects.set(id, project.id);
  return { project, entryId: id, issues: [] };
}
export async function copyStudioProject(store, project, destination = {}) {
  const copy = structuredClone(project);
  copy.id = "proj-" + randomUUID();
  delete copy.workspaceEntryId;
  copy.originId = null;
  copy.name = path.parse(destination.name || project.name).name;
  copy.destinationFolderId = destination.folderId || null;
  const result = await saveLocalStudioProject(store, copy);
  copy.workspaceEntryId = result.entryId;
  return copy;
}
