import { headerAnimation } from "./util.mjs";
import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { atomicJSON, inside, run, safeName, uniqueCopy } from "./util.mjs";
import { Resvg } from "@resvg/resvg-js";
import {
  folderMethods,
  migrateFolders,
  repairWorkspaceNames,
} from "./workspace-folders.mjs";
import { workspaceNameKey, validEntryName } from "../shared/workspace-model.js";
import { mediaMimes } from "../shared/media-formats.js";
import { copyIntoWorkspace } from "./managed-files.mjs";
export class Workspace {
  constructor(root, resources, packs) {
    this.root = root;
    this.resources = resources;
    this.packs = packs;
    this.entries = new Map();
    this.ui = {};
  }
  async init() {
    await fs.mkdir(this.root, { recursive: true });
    await fs.mkdir(path.join(this.root, "previews"), { recursive: true });
    try {
      const data = JSON.parse(
        await fs.readFile(path.join(this.root, "workspace.json"), "utf8"),
      );
      this.ui = data.ui || {};
      for (const e of data.entries || []) this.entries.set(e.id, e);
    } catch (e) {
      if (e.code !== "ENOENT") this.warning = "Çalışma alanı kaydı okunamadı.";
    }
    migrateFolders(this.entries);
    if (repairWorkspaceNames(this.entries)) {
      this.warning =
        "Çalışma alanındaki aynı adlı kayıtlar numaralandırıldı. Dosyalar korundu.";
      await this.persist();
    }
    for (const e of this.entries.values()) {
      if (e.kind === "folder") continue;
      try {
        const st = await fs.stat(e.path);
        e.missing = false;
        e.changed = st.size !== e.size || st.mtimeMs !== e.mtime;
        if (!e.changed && !e.managed && !e.output) {
          try {
            const copied = await copyIntoWorkspace(this, e.path, e.name),
              copy = await fs.stat(copied.path);
            Object.assign(e, copied, {
              managed: true,
              size: copy.size,
              mtime: copy.mtimeMs,
              revision: randomUUID(),
            });
            this.migratedSources = true;
          } catch (error) {
            this.warning =
              "Bazı dosyalar uygulamaya kopyalanamadı. " + error.message;
          }
        }
        if (
          e.kind === "file" &&
          /\.(cxp-proj|proj)$/i.test(e.name) &&
          st.size <= 2_000_000
        ) {
          try {
            const data = JSON.parse(await fs.readFile(e.path, "utf8"));
            if (
              data.type === "ConvertorXPStudio" &&
              [1, 2].includes(data.version) &&
              typeof data.project?.id === "string"
            ) {
              e.kind = "studio-project";
              e.projectId = data.project.id;
            }
          } catch {}
        }
      } catch {
        e.missing = true;
      }
    }
    if (this.migratedSources) await this.persist();
  }
  async persist() {
    this.persistTail = (this.persistTail || Promise.resolve())
      .catch(() => {})
      .then(() =>
        atomicJSON(path.join(this.root, "workspace.json"), {
          version: 2,
          ui: this.ui,
          entries: [...this.entries.values()],
        }),
      );
    await this.persistTail;
  }
  public(e) {
    if (e.kind === "folder")
      return {
        id: e.id,
        kind: e.kind,
        parentId: e.parentId || null,
        name: e.name,
        cell: e.cell,
      };
    const { path: p, preview, mtime, originalSource, ...rest } = e;
    return {
      ...rest,
      modifiedAt: !e.output && originalSource ? originalSource.mtime : mtime,
      revision: this.revision(e),
      url: `cxp://app/asset/${e.id}?v=${encodeURIComponent(this.revision(e))}`,
      previewURL: preview ? `cxp://app/preview/${e.id}` : null,
    };
  }
  revision(e) {
    return e.revision || `${e.size}:${e.mtime}`;
  }
  async assertRevision(id, revision) {
    const e = this.entries.get(id);
    if (!e || e.missing) throw Error("Kaynak kaldırılmış veya bulunamıyor.");
    const st = await fs.stat(e.path);
    if (
      this.revision(e) !== revision ||
      st.size !== e.size ||
      st.mtimeMs !== e.mtime
    )
      throw Error("Kaynak değişmiş. Dosyayı yeniden aç.");
    return e;
  }
  async commitMedia(file, id, settings, guard = () => {}) {
    guard();
    const e = await this.assertRevision(id, settings.revision);
    const ext = path.extname(file).slice(1).toLowerCase();
    if (settings.target === "replace" && ext !== e.ext)
      throw Error("Format değiştiği için Farklı Kaydet kullan.");
    const name =
      settings.target === "replace"
        ? e.name
        : safeName(
            (
              settings.outputName ||
              path.parse(e.name).name + "-" + settings.action
            ).replace(/\.[^.]+$/, ""),
          ) +
          "." +
          ext;
    const dest = await uniqueCopy(
      file,
      path.join(this.root, "outputs"),
      `${randomUUID()}-${safeName(name)}`,
    );
    let added;
    const previousIds = new Set(this.entries.keys());
    const before = { ...e };
    try {
      const st = await fs.stat(dest);
      await this.assertRevision(id, settings.revision);
      guard("commit");
      if (settings.target === "copy") {
        let chosen = name,
          n = 1;
        const names = new Set(
          [...this.entries.values()].map((x) => x.name.toLowerCase()),
        );
        while (names.has(chosen.toLowerCase()))
          chosen = `${path.parse(name).name} (${n++}).${ext}`;
        const parentId = this.folderId(settings.folderId, true);
        chosen = this.uniqueName(name, parentId);
        added = await this.add(dest, { name: chosen, output: true, parentId });
        return added;
      }
      Object.assign(e, {
        path: dest,
        size: st.size,
        mtime: st.mtimeMs,
        output: true,
        missing: false,
        changed: false,
        revision: randomUUID(),
      });
      delete e.preview;
      await this.persist();
      return this.public(e);
    } catch (error) {
      if (settings.target === "replace") {
        for (const key of Object.keys(e)) delete e[key];
        Object.assign(e, before);
      }
      if (added) this.entries.delete(added.id);
      for (const [key, item] of this.entries)
        if (!previousIds.has(key) && item.path === dest)
          this.entries.delete(key);
      await fs.rm(dest, { force: true });
      throw error;
    }
  }
  async pdfSources(ids) {
    if (!Array.isArray(ids) || !ids.length || ids.length > 2000)
      throw Error("Görsel seçimi geçersiz.");
    const exe = await this.packs.executable("image");
    if (!exe) throw Error("Görsel bileşeni gerekli.");
    const results = [];
    for (const id of ids) {
      const e = this.entries.get(id);
      if (!e?.isImage) throw Error("Bu dosya görsel olarak açılamıyor.");
      const st = await fs.stat(e.path);
      if (st.size !== e.size || st.mtimeMs !== e.mtime)
        throw Error("Kaynak değişmiş. Yeniden ekle.");
      // SVG has already been rendered with external resource access disabled.
      if (e.ext === "svg") {
        const source = await fs.readFile(e.path, "utf8");
        if (
          /<!DOCTYPE|<!ENTITY|<script|<foreignObject|(?:href\s*=\s*["'](?!#))|url\(\s*(?!#)/i.test(
            source,
          )
        )
          throw Error("SVG dış kaynak veya aktif içerik içeriyor.");
        const svg = new Resvg(source);
        e.pdfWidth = svg.width;
        e.pdfHeight = svg.height;
        results.push(this.public(e));
        continue;
      }
      const env = {
        MAGICK_CONFIGURE_PATH: path.join(this.resources, "policy"),
        MAGICK_TEMPORARY_PATH: path.join(this.root, "previews"),
      };
      const raw = (
        await run(
          exe,
          ["identify", "-ping", "-format", "%w|%h|%n|%[orientation]\n", e.path],
          { env, timeout: 30000 },
        )
      ).stdout
        .trim()
        .split(/\r?\n/);
      const [w, h, count, orientation] = raw[0].split("|");
      if (Number(count) > 1 || raw.length > 1)
        throw Error(
          e.name +
            ": animasyon veya çok sayfalı görsel. Önce kareleri/sayfaları ayrı dosyalar olarak çıkar.",
        );
      const handle = await fs.open(e.path, "r");
      const header = Buffer.alloc(65536);
      try {
        await handle.read(header, 0, header.length, 0);
      } finally {
        await handle.close();
      }
      if (headerAnimation(header))
        throw Error(
          e.name + ": animasyonlu görsel bu PDF akışında desteklenmiyor.",
        );
      const swap = [
        "LeftTop",
        "RightTop",
        "RightBottom",
        "LeftBottom",
      ].includes(orientation);
      e.pdfWidth = Number(swap ? h : w);
      e.pdfHeight = Number(swap ? w : h);
      if (e.preview)
        await run(
          exe,
          [
            e.path + "[0]",
            "-auto-orient",
            "-thumbnail",
            "512x512>",
            "-strip",
            e.preview,
          ],
          { env, timeout: 30000 },
        );
      results.push(this.public(e));
    }
    await this.persist();
    return results;
  }
  async add(
    p,
    {
      name,
      output = false,
      parentId = null,
      id,
      kind = "file",
      projectId,
      managed = false,
    } = {},
  ) {
    let st = await fs.stat(p);
    if (!st.isFile()) throw Error("Dosya seçilmeli.");
    if (!id && this.entries.size >= 2000)
      throw Error("Çalışma alanı sınırı 2000 dosya.");
    name ||= path.basename(p);
    let originalSource;
    if (!output && !managed) {
      const copied = await copyIntoWorkspace(this, p, name);
      p = copied.path;
      originalSource = copied.originalSource;
      st = await fs.stat(p);
    }
    const e = {
      id: id || randomUUID(),
      kind,
      parentId: this.folderId(parentId, true),
      ...(id
        ? { cell: this.entries.get(id)?.cell, revision: randomUUID() }
        : {}),
      ...(projectId ? { projectId } : {}),
      path: path.resolve(p),
      name: this.uniqueName(
        name || path.basename(p),
        this.folderId(parentId, true),
        id,
      ),
      size: st.size,
      mtime: st.mtimeMs,
      output,
      managed: true,
      ...(originalSource ? { originalSource } : {}),
    };
    let ext = path.extname(p).slice(1).toLowerCase();
    const handle = await fs.open(p, "r");
    const header = Buffer.alloc(Math.min(st.size, 65536));
    try {
      await handle.read(header, 0, header.length, 0);
    } finally {
      await handle.close();
    }
    if (header.subarray(0, 4).equals(Buffer.from([137, 80, 78, 71])))
      ext = "png";
    else if (header[0] === 255 && header[1] === 216) ext = "jpg";
    else if (header.subarray(0, 5).toString() === "%PDF-") ext = "pdf";
    else if (header.subarray(0, 3).toString() === "GIF") ext = "gif";
    else if (header.subarray(0, 2).toString() === "BM") ext = "bmp";
    else if (header.subarray(8, 12).toString() === "WEBP") ext = "webp";
    else if (
      ["II*\x00", "MM\x00*"].includes(header.subarray(0, 4).toString("latin1"))
    )
      ext = "tiff";
    e.ext = ext;
    if (["cxp-proj", "proj"].includes(ext) && st.size <= 2_000_000) {
      try {
        const data = JSON.parse(await fs.readFile(p, "utf8"));
        if (
          data.type === "ConvertorXPStudio" &&
          [1, 2].includes(data.version)
        ) {
          e.kind = "studio-project";
          e.projectId = data.project.id;
        }
      } catch {}
    }
    const mime = {
      ...mediaMimes,
      png: "image/png",
      jpg: "image/jpeg",
      jpeg: "image/jpeg",
      webp: "image/webp",
      gif: "image/gif",
      bmp: "image/bmp",
      avif: "image/avif",
      ico: "image/x-icon",
      pdf: "application/pdf",
      mp3: "audio/mpeg",
      wav: "audio/wav",
      mp4: "video/mp4",
      webm: "video/webm",
    };
    e.type = mime[ext] || "application/octet-stream";
    if (
      [
        "png",
        "jpg",
        "jpeg",
        "webp",
        "bmp",
        "tif",
        "tiff",
        "gif",
        "ico",
        "avif",
        "heic",
        "heif",
        "svg",
      ].includes(ext)
    ) {
      try {
        const exe = await this.packs.executable("image");
        const preview = path.join(this.root, "previews", e.id + ".png");
        if (ext === "svg") {
          if (st.size > 10 * 1024 * 1024)
            throw Error("SVG 10 MB sınırını aşıyor.");
          const source = await fs.readFile(p, "utf8");
          if (
            /<!DOCTYPE|<!ENTITY|<script|<foreignObject|(?:href\s*=\s*["'](?!#))|url\(\s*(?!#)/i.test(
              source,
            )
          )
            throw Error("SVG dış kaynak veya aktif içerik içeriyor.");
          const rendered = new Resvg(source, {
            fitTo: { mode: "width", value: 512 },
          }).render();
          await fs.writeFile(preview, rendered.asPng());
          e.width = rendered.width;
          e.height = rendered.height;
          e.nativeOnly = true;
        } else {
          const env = {
            MAGICK_CONFIGURE_PATH: path.join(this.resources, "policy"),
            MAGICK_TEMPORARY_PATH: path.join(this.root, "previews"),
          };
          const literal = p.replace(/\\/g, "/");
          const info = (
            await run(
              exe,
              ["identify", "-ping", "-format", "%w|%h|%n\n", literal],
              { env, timeout: 30000 },
            )
          ).stdout;
          const [w, h, frames] = info.split(/\r?\n/)[0].split("|").map(Number);
          e.width = w;
          e.height = h;
          e.frames = frames;
          e.nativeOnly =
            headerAnimation(header) ||
            !["png", "jpg", "jpeg", "webp", "bmp", "avif"].includes(ext) ||
            frames > 1 ||
            w * h > 24000000 ||
            st.size > 30 * 1024 ** 2;
          await run(
            exe,
            [literal + "[0]", "-thumbnail", "512x512>", "-strip", preview],
            { env, timeout: 30000 },
          );
        }
        e.preview = preview;
        e.isImage = true;
      } catch (error) {
        e.reason = error.message;
      }
    }
    this.entries.set(e.id, e);
    await this.persist();
    return this.public(e);
  }
  async importPaths(paths, destination = {}) {
    return this.importTree(paths, destination?.folderId || null);
  }
  async update(items, ui) {
    const updates = new Map();
    for (const item of items) {
      const e = this.entries.get(item.id);
      if (!e) continue;
      if (item.revision && item.revision !== this.revision(e)) continue;
      updates.set(e.id, {
        item,
        name: item.name === undefined ? e.name : validEntryName(item.name),
      });
    }
    const names = new Map();
    for (const e of this.entries.values()) {
      const parent = e.parentId || null,
        name = updates.get(e.id)?.name || e.name;
      if (!names.has(parent)) names.set(parent, new Set());
      const group = names.get(parent),
        key = workspaceNameKey(name);
      if (group.has(key)) throw Error("Bu klasörde aynı ad zaten var.");
      group.add(key);
    }
    for (const [id, { item, name }] of updates) {
      const e = this.entries.get(id);
      e.name = name;
      if (
        item.cell &&
        Number.isInteger(item.cell.x) &&
        Number.isInteger(item.cell.y)
      )
        e.cell = {
          x: Math.max(0, Math.min(100, item.cell.x)),
          y: Math.max(0, Math.min(10000, item.cell.y)),
        };
    }
    const removedProjectIds = [
      ...new Set([
        ...(this.ui.removedProjectIds || []),
        ...(ui?.removedProjectIds || []),
      ]),
    ];
    this.ui = { ...this.ui, ...(ui || {}), removedProjectIds };
    await this.persist();
  }
  async importBlob(bytes, name, destination = {}) {
    const raw = Buffer.isBuffer(bytes)
      ? bytes
      : bytes?.data
        ? Buffer.from(bytes.data)
        : bytes instanceof Uint8Array
          ? Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
          : Buffer.from(bytes);
    if (raw.length > 100 * 1024 ** 2)
      throw Error("Çıktı 100 MB sınırını aşıyor.");
    const temp = path.join(this.root, randomUUID() + ".tmp");
    await fs.writeFile(temp, raw);
    try {
      return await this.publishFile(temp, {
        name: destination?.name || name,
        folderId: destination?.folderId || null,
      });
    } finally {
      await fs.rm(temp, { force: true });
    }
  }
  async overwriteEntry(id, bytes) {
    const e = this.entries.get(id);
    if (!e) throw Error("Dosya bulunamadı.");
    const raw = Buffer.isBuffer(bytes)
      ? bytes
      : bytes?.data
        ? Buffer.from(bytes.data)
        : bytes instanceof Uint8Array
          ? Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
          : Buffer.from(bytes);
    if (raw.length > 100 * 1024 ** 2)
      throw Error("Çıktı 100 MB sınırını aşıyor.");
    const outDir = path.join(this.root, "outputs");
    await fs.mkdir(outDir, { recursive: true });
    const isPngBytes =
      raw.length >= 4 &&
      raw[0] === 0x89 &&
      raw[1] === 0x50 &&
      raw[2] === 0x4e &&
      raw[3] === 0x47;
    const name =
      isPngBytes && !/\.png$/i.test(e.name)
        ? safeName(e.name.replace(/\.[^.]+$/, "") + ".png")
        : e.name;
    // Imported sources remain untouched, even if stored inside the app directory.
    const target =
      e.output &&
      inside(outDir, e.path) &&
      (!isPngBytes || /\.png$/i.test(e.path))
        ? e.path
        : path.join(outDir, `${randomUUID()}-${safeName(name)}`);
    const temp = path.join(outDir, randomUUID() + ".tmp");
    try {
      await fs.writeFile(temp, raw, { flag: "wx" });
      await fs.rename(temp, target);
    } finally {
      await fs.rm(temp, { force: true });
    }
    e.path = target;
    e.name = name;
    e.output = true;
    e.revision = randomUUID();
    if (isPngBytes) {
      e.ext = "png";
      e.type = "image/png";
    }
    const st = await fs.stat(e.path);
    e.size = st.size;
    e.mtime = st.mtimeMs;
    e.missing = false;
    e.changed = false;
    delete e.reason;
    if (
      e.isImage ||
      e.image ||
      ["png", "jpg", "jpeg", "webp", "bmp", "gif"].includes(e.ext)
    ) {
      e.isImage = true;
      try {
        const preview = path.join(this.root, "previews", e.id + ".png");
        // Always write raw to preview immediately so the preview on disk is never stale
        await fs.writeFile(preview, raw);
        e.preview = preview;
        const exe = await this.packs.executable("image");
        if (exe) {
          const env = {
            MAGICK_CONFIGURE_PATH: path.join(this.resources, "policy"),
            MAGICK_TEMPORARY_PATH: path.join(this.root, "previews"),
          };
          const literal = e.path.replace(/\\/g, "/");
          const info = (
            await run(
              exe,
              ["identify", "-ping", "-format", "%w|%h|%n\n", literal],
              { env, timeout: 30000 },
            )
          ).stdout;
          const [w, h, frames] = info.split(/\r?\n/)[0].split("|").map(Number);
          if (w && h) {
            e.width = w;
            e.height = h;
          }
          await run(
            exe,
            [
              literal + "[0]",
              "-auto-orient",
              "-thumbnail",
              "512x512>",
              "-strip",
              preview,
            ],
            { env, timeout: 30000 },
          );
        }
      } catch {
        // ignore preview thumbnailing failures, preview already has raw bytes
      }
    }
    await this.persist();
    return this.public(e);
  }
}
Object.assign(Workspace.prototype, folderMethods);
