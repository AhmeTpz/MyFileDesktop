import {
  app,
  BrowserWindow,
  ipcMain,
  protocol,
  dialog,
  shell,
  session,
  clipboard,
  nativeImage,
} from "electron";
import path from "node:path";
import fs from "node:fs/promises";
import { createReadStream } from "node:fs";
import { Readable } from "node:stream";
import { fileURLToPath } from "node:url";
import { Workspace } from "./workspace.mjs";
import { Packages } from "./packages.mjs";
import { Queue } from "./queue.mjs";
import { WorkbookPreviews } from "./workbook-preview.mjs";
import {
  inspectMedia,
  saveStudioProject,
  loadStudioProject,
  saveLocalStudioProject,
  listLocalStudioProjects,
  loadLocalStudioProject,
  openStudioProjectEntry,
  copyStudioProject,
} from "./studio.mjs";
import { atomicJSON, inside, uniqueCopy, run } from "./util.mjs";
import { operations } from "../shared/catalog.js";
import { validatePdfEdit } from "../shared/pdf-editor-model.js";
import { mediaMimes } from "../shared/media-formats.js";
import { translateMessage } from "../shared/ui-messages.js";
import { mediaWaveform } from "./waveform.mjs";
import iconv from "iconv-lite";
import { inspectQuickAsset } from "./quick-assets.mjs";
import {
  readWindowsClipboardImage,
  writeWindowsClipboardImage,
} from "./windows-clipboard.mjs";
const base = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const resources = app.isPackaged
  ? path.join(process.resourcesPath, "resources")
  : path.join(base, "resources");
protocol.registerSchemesAsPrivileged([
  {
    scheme: "cxp",
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      stream: true,
      corsEnabled: true,
    },
  },
]);
app.setName("MyFileDesktop");
if (process.platform === "win32") app.setAppUserModelId("org.convertorxp.desktop");
app.commandLine.appendSwitch("force-renderer-accessibility");
// Keep projects, managed files and installed engines at their existing location.
app.setPath("userData", process.env.CXP_TEST_HOME || path.join(app.getPath("appData"), "ConvertorXP"));
const single = process.env.CXP_TEST_HOME
  ? true
  : app.requestSingleInstanceLock();
if (!single) app.quit();
let win, store, packs, queue;
let locale = "en";
const label = (message) => translateMessage(message, locale);
let transfer = null;
const pendingProjects = [];
async function acceptProjectFiles(args) {
  for (const file of args.filter(
    (v) =>
      typeof v === "string" && path.isAbsolute(v) && /\.cxp-proj$/i.test(v),
  )) {
    try {
      const entry = await store.add(file);
      if (entry.kind === "studio-project") {
        pendingProjects.push(entry.id);
        win?.webContents.send("cxp:openProjects");
        notify();
      }
    } catch (error) {
      console.warn("Proje açılamadı:", error.message);
    }
  }
}
const notify = () => win?.webContents.send("cxp:change");
const csp =
  "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' cxp://asset cxp://preview blob: data: https:; media-src 'self' cxp://asset blob:; connect-src 'self' cxp://asset cxp://preview blob: data: https:; worker-src 'self' blob:; object-src 'none'; frame-src 'none'; base-uri 'none'";
async function serve(request) {
  try {
    const url = new URL(request.url);
    let file;
    if (url.host === "app" && url.pathname.startsWith("/document-preview/")) {
      const cached = queue.previews.get(url.pathname.split("/")[2]);
      const source = cached && store.entries.get(cached.sourceId);
      if (!source) return new Response("", { status: 404 });
      if (cached.revision && cached.revision !== store.revision(source))
        return new Response("Kaynak değişmiş", { status: 409 });
      const st = await fs.stat(source.path);
      if (st.size !== source.size || st.mtimeMs !== source.mtime)
        return new Response("Kaynak değişmiş", { status: 409 });
      file = cached.path;
    } else if (
      url.host === "app" &&
      !/^\/(asset|preview)\//.test(url.pathname)
    ) {
      const name =
        decodeURIComponent(url.pathname).replace(/^\//, "") || "index.html";
      const root = path.join(base, "dist");
      file = path.join(root, name);
      if (!inside(root, file)) return new Response("", { status: 403 });
    } else if (
      url.host === "app" &&
      /^\/(asset|preview)\//.test(url.pathname)
    ) {
      const entry = store.entries.get(url.pathname.split("/")[2]);
      if (!entry || entry.missing)
        return new Response("Dosya yok", { status: 404 });
      let candidate = url.pathname.startsWith("/preview/")
        ? entry.preview
        : entry.path;
      if (!candidate) candidate = entry.path;
      try {
        await fs.access(candidate);
        file = candidate;
      } catch {
        file = entry.path;
      }
      if (!file) return new Response("", { status: 404 });
    } else return new Response("", { status: 403 });
    const stat = await fs.stat(file);
    let ext = path.extname(file).toLowerCase();
    try {
      const fd = await fs.open(file, "r");
      const hbuf = Buffer.alloc(12);
      await fd.read(hbuf, 0, 12, 0);
      await fd.close();
      if (hbuf[0] === 0xff && hbuf[1] === 0xd8 && hbuf[2] === 0xff)
        ext = ".jpg";
      else if (
        hbuf[0] === 0x89 &&
        hbuf[1] === 0x50 &&
        hbuf[2] === 0x4e &&
        hbuf[3] === 0x47
      )
        ext = ".png";
      else if (
        hbuf.toString("ascii", 0, 4) === "RIFF" &&
        hbuf.toString("ascii", 8, 12) === "WEBP"
      )
        ext = ".webp";
      else if (hbuf.toString("ascii", 0, 4) === "GIF8") ext = ".gif";
    } catch {}
    const mime = {
      ...Object.fromEntries(
        Object.entries(mediaMimes).map(([key, value]) => ["." + key, value]),
      ),
      ".html": "text/html; charset=utf-8",
      ".js": "text/javascript",
      ".mjs": "text/javascript",
      ".css": "text/css",
      ".png": "image/png",
      ".svg": "image/svg+xml",
      ".jpg": "image/jpeg",
      ".jpeg": "image/jpeg",
      ".webp": "image/webp",
      ".gif": "image/gif",
      ".avif": "image/avif",
      ".bmp": "image/bmp",
      ".ico": "image/x-icon",
      ".pdf": "application/pdf",
      ".mp4": "video/mp4",
      ".webm": "video/webm",
      ".mp3": "audio/mpeg",
      ".wav": "audio/wav",
      ".flac": "audio/flac",
      ".ogg": "audio/ogg",
      ".opus": "audio/ogg",
      ".m4a": "audio/mp4",
      ".aac": "audio/aac",
      ".mov": "video/quicktime",
      ".m4v": "video/mp4",
      ".ogv": "video/ogg",
      ".mkv": "video/x-matroska",
      ".avi": "video/x-msvideo",
      ".wasm": "application/wasm",
    };
    const headers = {
      "Content-Type": mime[ext] || "application/octet-stream",
      "Content-Security-Policy": csp,
      "X-Content-Type-Options": "nosniff",
      "Accept-Ranges": "bytes",
      "Cache-Control": "no-cache, no-store, must-revalidate",
      "Access-Control-Allow-Origin": "*",
    };
    let start = 0,
      end = stat.size - 1,
      status = 200;
    const range = request.headers.get("range");
    if (range) {
      const m = range.match(/^bytes=(\d+)-(\d*)$/);
      if (!m) return new Response("", { status: 416 });
      start = Number(m[1]);
      end = m[2] ? Math.min(Number(m[2]), end) : end;
      if (start > end) return new Response("", { status: 416 });
      status = 206;
      headers["Content-Range"] = `bytes ${start}-${end}/${stat.size}`;
    }
    headers["Content-Length"] = String(Math.max(0, end - start + 1));
    if (stat.size === 0) return new Response("", { headers });
    return new Response(
      Readable.toWeb(createReadStream(file, { start, end })),
      { status, headers },
    );
  } catch {
    return new Response("Dosya okunamadı", { status: 404 });
  }
}
function trusted(event) {
  return (
    event.sender === win.webContents &&
    event.senderFrame === win.webContents.mainFrame &&
    event.senderFrame.url === "cxp://app/index.html"
  );
}
function handler(name, fn) {
  ipcMain.handle("cxp:" + name, async (event, ...args) => {
    if (!trusted(event)) throw Error("Yetkisiz çağrı.");
    return fn(...args);
  });
}
app
  .whenReady()
  .then(async () => {
    if (single) {
      const appIcon = nativeImage.createFromPath(path.join(base, "dist", "ICON.png"))
        .resize({ width: 256, height: 256, quality: "best" });
      packs = new Packages({
        root: path.join(app.getPath("userData"), "packages"),
        resources,
      });
      await packs.init();
      store = new Workspace(app.getPath("userData"), resources, packs);
      await store.init();
      queue = new Queue(store, packs, resources, notify);
      await queue.init();
      const workbookPreviews = new WorkbookPreviews(store, packs);
      protocol.handle("cxp", serve);
      session.defaultSession.setPermissionRequestHandler(
        (_web, permission, callback) => {
          if (
            permission === "clipboard-read" ||
            permission === "clipboard-sanitized-write"
          ) {
            return callback(true);
          }
          callback(false);
        },
      );
      session.defaultSession.setPermissionCheckHandler((_web, permission) => {
        return (
          permission === "clipboard-read" ||
          permission === "clipboard-sanitized-write"
        );
      });
      handler("state", async () => ({
        entries: [...store.entries.values()].map((e) => store.public(e)),
        transfer: transfer
          ? { completed: transfer.completed, total: transfer.total }
          : null,
        ui: store.ui,
        jobs: queue.jobs.map((j) => ({ ...j, options: undefined })),
        packages: await packs.list(),
        capabilities: await packs.capabilities(),
        warning: store.warning,
      }));
      handler("takeOpenProjects", () => pendingProjects.splice(0));
      handler("locale", (value) => { if (value === "en" || value === "tr") locale = value; });
      handler("select", async (folder, destination = {}) => {
        const result = await dialog.showOpenDialog(win, {
          properties: folder
            ? ["openDirectory"]
            : ["openFile", "multiSelections"],
        });
        if (result.canceled) return [];
        try {
          return await store.importPaths(result.filePaths, destination);
        } finally {
          notify();
        }
      });
      handler("drop", async (paths, destination = {}) => {
        if (
          !Array.isArray(paths) ||
          paths.length > 2000 ||
          paths.some((p) => typeof p !== "string" || !path.isAbsolute(p))
        )
          throw Error("Geçersiz dosya listesi.");
        try {
          return await store.importPaths(paths, destination);
        } finally {
          notify();
        }
      });
      handler("workspace", async (entries, ui) => {
        if (
          !Array.isArray(entries) ||
          JSON.stringify({ entries, ui }).length > 5 * 1024 ** 2
        )
          throw Error("Çalışma alanı çok büyük.");
        await store.update(entries, ui);
      });
      handler("remove", async (ids) => {
        return store.removeEntries(ids);
      });
      handler("renameEntry", async (id, name, revision) => {
        if (!store.entries.has(id)) throw Error("Kayıt bulunamadı.");
        if (revision && revision !== store.revision(store.entries.get(id)))
          throw Error("Dosya değişmiş. Yenileyip tekrar adlandır.");
        await store.update([{ id, name, revision }], {});
        notify();
        return store.public(store.entries.get(id));
      });
      handler("createFolder", async (name, parentId) => {
        const result = await store.createFolder(name, parentId);
        notify();
        return result;
      });
      handler("moveEntries", async (ids, parentId) => {
        const result = await store.moveEntries(ids, parentId);
        notify();
        return result;
      });
      handler("copyEntry", async (id, destination) => {
        const e = store.entries.get(id);
        if (!e || e.kind === "folder") throw Error("Dosya bulunamadı.");
        const item = await store.publishFile(e.path, {
          folderId: destination?.folderId || null,
          name: destination?.name || e.name,
          kind: e.kind,
        });
        notify();
        return item;
      });
      handler("exportEntries", async (ids) => {
        if (transfer) throw Error("Başka bir dışa aktarım sürüyor.");
        const result = await dialog.showOpenDialog(win, {
          title: label("Uygulama dışına aktarılacak hedef klasör"),
          properties: ["openDirectory", "createDirectory"],
        });
        if (result.canceled) return null;
        const active = {
          controller: new AbortController(),
          completed: 0,
          total: 0,
        };
        transfer = active;
        notify();
        try {
          const out = await store.exportEntries(
            ids,
            result.filePaths[0],
            active.controller.signal,
            (completed, total) => {
              active.completed = completed;
              active.total = total;
              notify();
            },
          );
          return out.length;
        } catch (e) {
          throw Error(
            active.controller.signal.aborted
              ? "Aktarım iptal edildi. Tamamlanan kopyalar hedefte korunur."
              : e.message,
          );
        } finally {
          transfer = null;
          notify();
        }
      });
      handler("cancelTransfer", () => transfer?.controller.abort());
      handler("duplicate", async (ids) => {
        return store.duplicateEntries(ids);
      });
      handler("blob", async (bytes, name, destination) => {
        const item = await store.importBlob(bytes, name, destination);
        notify();
        return item;
      });
      handler("overwriteEntry", async (id, bytes) => {
        const updated = await store.overwriteEntry(id, bytes);
        notify();
        return updated;
      });
      handler("saveAs", async (id) => {
        const e = store.entries.get(id);
        if (!e || e.kind === "folder")
          throw Error("Dosya yok. Klasör için toplu dışa aktar kullan.");
        const result = await dialog.showSaveDialog(win, {
          defaultPath: e.name,
        });
        if (!result.canceled) {
          const dest = result.filePath;
          if (
            path.resolve(dest).toLowerCase() ===
            path.resolve(e.path).toLowerCase()
          )
            throw Error("Kaynak dosyanın üzerine yazılamaz.");
          return uniqueCopy(e.path, path.dirname(dest), path.basename(dest));
        }
      });
      handler("reveal", (id) => {
        const e = store.entries.get(id);
        if (e?.path) shell.showItemInFolder(e.path);
      });
      handler("submit", (request) => queue.submit(request));
      handler("inspectMedia", (id) => inspectMedia(store, packs, id));
      handler("estimateOutput", (request) => queue.estimateOutput(request));
      handler("releaseOutputEstimate", (ids) =>
        queue.releaseOutputEstimate(ids),
      );
      handler("selectQuickAsset", async (kind, folderId) => {
        if (!["logo", "subtitle"].includes(kind))
          throw Error("Geçersiz yardımcı dosya türü.");
        const result = await dialog.showOpenDialog(win, {
          properties: ["openFile"],
          filters: [
            {
              name: label(kind === "logo" ? "Statik logo" : "Altyazı"),
              extensions:
                kind === "logo"
                  ? ["png", "jpg", "jpeg", "webp"]
                  : ["srt", "vtt"],
            },
          ],
        });
        if (result.canceled) return null;
        const entry = await store.add(result.filePaths[0], {
          parentId: store.folderId(folderId, true),
        });
        notify();
        return { ...store.public(entry), revision: store.revision(entry) };
      });
      handler(
        "quickAssetInfo",
        async (id, revision, kind, encoding = "utf8") => {
          if (
            !["logo", "subtitle"].includes(kind) ||
            !["utf8", "windows1254"].includes(encoding)
          )
            throw Error("Geçersiz yardımcı dosya.");
          await store.assertRevision(id, revision);
          return inspectQuickAsset(store.entries.get(id).path, {
            action: kind === "subtitle" ? "subtitle" : "overlay",
            subtitleEncoding: encoding,
          });
        },
      );
      handler("mediaWaveform", (id) => mediaWaveform(store, packs, id));
      handler("prepareMediaPreview", (id, settings) =>
        queue.previewMedia(id, settings),
      );
      handler("releaseMediaPreview", (id) => queue.releaseMediaPreview(id));
      handler("saveStudioProject", async (project) => {
        const result = await dialog.showSaveDialog(win, {
          defaultPath: "Montaj.cxp-proj",
          filters: [{ name: label("MyFileDesktop Stüdyo"), extensions: ["cxp-proj"] }],
        });
        if (result.canceled) return null;
        return saveStudioProject(store, project, result.filePath);
      });
      handler("saveLocalStudioProject", async (project) => {
        const result = await saveLocalStudioProject(store, project);
        notify();
        return result;
      });
      handler("listStudioProjects", () => listLocalStudioProjects(store));
      handler("loadStudioProject", (id) => loadLocalStudioProject(store, id));
      handler("openStudioProjectEntry", async (id, replacements) => {
        const result = await openStudioProjectEntry(store, id, replacements);
        notify();
        return result;
      });
      handler("copyStudioProject", async (project, destination) => {
        const result = await copyStudioProject(store, project, destination);
        notify();
        return result;
      });
      handler("openStudioProject", async () => {
        const result = await dialog.showOpenDialog(win, {
          properties: ["openFile"],
          filters: [{ name: label("MyFileDesktop Stüdyo"), extensions: ["cxp-proj"] }],
        });
        if (result.canceled) return null;
        const entry = await store.add(result.filePaths[0]);
        if (entry.kind !== "studio-project")
          throw Error("Geçerli MyFileDesktop projesi değil.");
        notify();
        return entry;
      });
      handler("previewDocument", (id) => queue.preview(id));
      handler("openWorkbook", (id) => workbookPreviews.open(id));
      handler("readWorkbook", (token, sheet, row, column) => workbookPreviews.read(token, sheet, row, column));
      handler("closeWorkbook", (token) => workbookPreviews.close(token));
      handler("pdfSources", (ids) => store.pdfSources(ids));
      function pdfDraftPath(id) {
        if (typeof id !== "string" || !/^[\w-]{1,120}$/.test(id) || store.entries.get(id)?.ext !== "pdf")
          throw Error("PDF taslağı bulunamadı.");
        return path.join(store.root, "pdf-drafts", id + ".json");
      }
      handler("readPdfDraft", async (id) => {
        try { return JSON.parse(await fs.readFile(pdfDraftPath(id), "utf8")); }
        catch (error) { if (error.code === "ENOENT") return null; throw error; }
      });
      handler("writePdfDraft", async (id, revision, draft) => {
        const target = pdfDraftPath(id);
        await store.assertRevision(id, revision);
        if (draft === null) return fs.rm(target, { force: true });
        const snapshot = validatePdfEdit({ ...draft, action: draft.redactions?.length ? "redact" : "save" });
        if (snapshot.sources[0].id !== id || snapshot.sources[0].revision !== revision)
          throw Error("PDF taslağının kaynağı değişmiş.");
        await queue.assertPdfSources(snapshot, snapshot.sources.map((source) => source.id));
        if (draft.baseToken) await fs.access(queue.pdfBasePath(id, draft.baseToken));
        await atomicJSON(target, {
          revision,
          baseToken: draft.baseToken || null,
          dirty: draft.dirty === true,
          sources: snapshot.sources.map(({ id, revision, previewId }) => ({
            id, revision, prepared: !!previewId,
            scan: queue.jobs.find((job) => job.id === previewId && job.operation === "pdf.scan")?.options.scan,
          })),
          pages: snapshot.pages, forms: snapshot.forms, redactions: snapshot.redactions,
        });
      });
      handler("preparePdfSource", (id, password, scan) => queue.pdfSource(id, password, scan));
      handler("pinPdfBase", (id, revision) => queue.pinPdfBase(id, revision));
      handler("bindPdfBase", (id, revision, token) => queue.bindPdfBase(id, revision, token));
      handler("releasePdfCandidate", (id) => queue.releasePdfCandidate(id));
      handler("previewPdfEdit", (request) => {
        if (request?.operation !== "pdf.edit") throw Error("Geçersiz PDF önizlemesi.");
        return queue.submit(request, { preview: true });
      });
      let pdfPrinting = false;
      handler("printPdfCandidate", async (id) => {
        await queue.pdfCandidate(id);
        if (pdfPrinting) throw Error("Bir PDF zaten yazdırılıyor.");
        pdfPrinting = true;
        try {
          return await new Promise((resolve, reject) => {
            win.webContents.print(
              { silent: false, printBackground: true, usePrinterDefaultPageSize: true },
              (success, reason) => {
                if (success) resolve(true);
                else if (reason === "Print job canceled") resolve(false);
                else reject(Error("PDF yazdırılamadı. Windows yazıcı ayarlarını kontrol et."));
              },
            );
          });
        } finally {
          pdfPrinting = false;
        }
      });
      handler("savePdfCandidate", async (id, destination, external = false) => {
        const source = await queue.pdfCandidate(id);
        const name = String(destination?.name || "Belge.pdf").replace(/\.[^.]+$/, "") + ".pdf";
        if (external) {
          const result = await dialog.showSaveDialog(win, { defaultPath: name, filters: [{ name: "PDF", extensions: ["pdf"] }] });
          if (result.canceled) return null;
          return uniqueCopy(await queue.pdfCandidate(id), path.dirname(result.filePath), path.basename(result.filePath));
        }
        const item = await store.publishFile(source, { name, folderId: destination?.folderId });
        notify();
        return item;
      });
      handler("cancel", (id) => queue.cancel(id));
      handler("retry", (id) => queue.retry(id));
      handler("install", async (id, local) => {
        if (await packs.executable(id)) return;
        let file;
        if (local) {
          const result = await dialog.showOpenDialog(win, {
            title: label("Doğrulanacak motor paketini seç"),
            properties: ["openFile"],
          });
          if (result.canceled) return;
          file = result.filePaths[0];
          if (await packs.executable(id)) return;
        }
        const pending = packs.install(id, file, () => notify());
        notify();
        try {
          await pending;
        } finally {
          notify();
        }
      });
      handler("readText", async (id, encoding = "utf8") => {
        const e = store.entries.get(id);
        if (!e || e.size > 20 * 1024 ** 2)
          throw Error("Metin önizlemesi en fazla 20 MB olabilir.");
        if (!["utf8", "utf16le", "windows1254"].includes(encoding))
          throw Error("Kodlama geçersiz.");
        return iconv.decode(await fs.readFile(e.path), encoding);
      });
      let lastInternalClipboardImage = null;
      handler("readClipboard", async () => {
        try {
          // 1. Try Electron native clipboard.readImage() (0ms instant C++ Win32 clipboard)
          if (typeof clipboard.readImage === "function") {
            const img = clipboard.readImage();
            if (!img.isEmpty()) {
              return {
                type: "image",
                dataUrl: img.toDataURL(),
                ext: "png",
              };
            }
          }
          // 2. Fallback to in-memory last copied image if OS clipboard was locked
          if (lastInternalClipboardImage) {
            return {
              type: "image",
              dataUrl: lastInternalClipboardImage,
              ext: "png",
            };
          }
          // 3. Try Windows native clipboard bridge (supports external FileDrop copies in Explorer, etc.)
          const winDataUrl = await readWindowsClipboardImage();
          if (winDataUrl) {
            return {
              type: "image",
              dataUrl: winDataUrl,
              ext: "png",
            };
          }
          // 4. Fallback to text
          if (typeof clipboard.readText === "function") {
            const text = await clipboard.readText();
            if (text) {
              return { type: "text", text };
            }
          }
        } catch (err) {
          console.warn("readClipboard error:", err);
        }
        return null;
      });
      handler("writeClipboard", async (payload) => {
        try {
          if (payload?.type === "image") {
            const data = payload.dataUrl || payload.buffer;
            if (data) {
              if (typeof data === "string" && data.startsWith("data:image/")) {
                lastInternalClipboardImage = data;
              }
              // Write to Electron C++ Win32 clipboard immediately (0ms, writes CF_DIBV5, CF_DIB, CF_BITMAP, PNG)
              const nImg =
                typeof data === "string"
                  ? nativeImage.createFromDataURL(data)
                  : nativeImage.createFromBuffer(Buffer.from(data));
              if (!nImg.isEmpty()) {
                clipboard.writeImage(nImg);
                if (!lastInternalClipboardImage) {
                  lastInternalClipboardImage = nImg.toDataURL();
                }
                return true;
              }
            }
          }
          if (payload?.type === "text" && payload.text) {
            if (typeof clipboard.writeText === "function") {
              await clipboard.writeText(payload.text);
              return true;
            }
          }
        } catch (err) {
          console.warn("writeClipboard error:", err);
        }
        return false;
      });
      ipcMain.on("cxp:startDrag", async (event, ids) => {
        if (
          !trusted(event) ||
          !Array.isArray(ids) ||
          !ids.length ||
          ids.length > 200
        )
          return;
        const targetEntries = ids
          .map((id) => store.entries.get(id))
          .filter((e) => e?.path && !e.missing);
        if (!targetEntries.length) return;
        const dragDir = path.join(app.getPath("userData"), "drag-staging");
        await fs.mkdir(dragDir, { recursive: true });
        const dragFiles = [];
        for (const e of targetEntries) {
          const staged = path.join(dragDir, e.name);
          await fs.rm(staged, { force: true });
          try {
            await fs.link(e.path, staged);
          } catch {
            await fs.copyFile(e.path, staged);
          }
          dragFiles.push(staged);
        }
        let icon;
        try {
          icon = await app.getFileIcon(dragFiles[0]);
        } catch {
          icon = appIcon.resize({ width: 32, height: 32, quality: "best" });
        }
        event.sender.startDrag({
          file: dragFiles[0],
          files: dragFiles,
          icon,
        });
      });
      win = new BrowserWindow({
        width: 1280,
        height: 850,
        minWidth: 700,
        minHeight: 500,
        title: "MyFileDesktop",
        icon: appIcon,
        backgroundColor: "#245edb",
        autoHideMenuBar: true,
        webPreferences: {
          preload: path.join(base, "native/preload.cjs"),
          nodeIntegration: false,
          contextIsolation: true,
          sandbox: true,
          webSecurity: true,
        },
      });
      win.webContents.on("console-message", (event) =>
        console.log("renderer", event.message),
      );
      win.webContents.on("render-process-gone", (_event, details) =>
        { workbookPreviews.dispose(); console.error("renderer gone", details); },
      );
      win.webContents.on("did-fail-load", (_e, code, description) =>
        console.error("load failed", code, description),
      );
      win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
      win.webContents.on("will-prevent-unload", (event) => {
        const choice = dialog.showMessageBoxSync(win, {
          type: "question",
          message: label("Stüdyoda kaydedilmemiş proje değişiklikleri var. Kaydetmeden çıkılsın mı?"),
          buttons: [label("Uygulamada kal"), label("Kaydetmeden çık")],
          defaultId: 0,
          cancelId: 0,
        });
        if (choice === 1) event.preventDefault();
      });
      win.webContents.on("will-navigate", (event, url) => {
        if (url !== "cxp://app/index.html") event.preventDefault();
      });
      win.webContents.on("will-attach-webview", (event) =>
        event.preventDefault(),
      );
      win.on("close", (event) => {
        if (queue.current) {
          event.preventDefault();
          dialog
            .showMessageBox(win, {
              type: "question",
              message: label("Devam eden işlem var. İptal edip kapatılsın mı?"),
              buttons: [label("Çalışmaya devam et"), label("İptal et ve kapat")],
              defaultId: 0,
              cancelId: 0,
            })
            .then(async (result) => {
              if (result.response === 1) {
                await queue.cancel(queue.current.id);
                const interval = setInterval(() => {
                  if (!queue.current) {
                    clearInterval(interval);
                    win.destroy();
                    app.quit();
                  }
                }, 100);
              }
            });
        }
      });
      win.once("closed", () => workbookPreviews.dispose());
      await acceptProjectFiles(process.argv);
      await win.loadURL("cxp://app/index.html");
      app.on("second-instance", (_event, args) => {
        win.restore();
        win.focus();
        void acceptProjectFiles(args);
      });
    }
  })
  .catch((error) => {
    console.error(error);
    dialog.showErrorBox("MyFileDesktop", error.message);
    app.quit();
  });
app.on("window-all-closed", () => app.quit());
