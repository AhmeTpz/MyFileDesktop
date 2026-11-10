import { fileURLToPath } from "node:url";
import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { utilityProcess } from "electron";
import { operations, validateOptions, eligible } from "../shared/catalog.js";
import { atomicJSON, safeName, uniqueCopy, inside } from "./util.mjs";
import { isOffice } from "../shared/pdf-layout.js";
import { assertQuickAsset } from "./quick-assets.mjs";
export class Queue {
  constructor(store, packs, resources, notify) {
    this.store = store;
    this.packs = packs;
    this.resources = resources;
    this.notify = notify;
    this.jobs = [];
    this.pendingJobs = new Set();
    this.persistTail = Promise.resolve();
    this.current = null;
    this.previews = new Map();
  }
  async init() {
    try {
      this.jobs = JSON.parse(
        await fs.readFile(path.join(this.store.root, "jobs.json"), "utf8"),
      ).map((j) =>
        ["running", "queued", "validating"].includes(j.status)
          ? {
              ...j,
              status: "interrupted",
              message: "Uygulama kapandı. Yeniden denemeyi seç.",
            }
          : j,
      );
    } catch {}
    await fs.mkdir(path.join(this.store.root, "jobs"), { recursive: true });
    this.jobs = this.jobs.filter((j) => !j.preview);
    this.previewRoot = path.join(this.store.root, "document-previews");
    if (!inside(this.store.root, this.previewRoot))
      throw Error("Geçersiz önizleme klasörü.");
    await fs.rm(this.previewRoot, { recursive: true, force: true });
    await fs.mkdir(this.previewRoot, { recursive: true });
  }
  async emit() {
    const oldEstimates = this.jobs
      .filter(
        (j) =>
          j.estimate &&
          !this.estimateRefs?.get(j.id) &&
          ["completed", "failed", "cancelled"].includes(j.status),
      )
      .slice(0, -120);
    if (oldEstimates.length) {
      const remove = new Set(oldEstimates.map((j) => j.id));
      this.jobs = this.jobs.filter((j) => !remove.has(j.id));
    }
    this.persistTail = this.persistTail.catch(() => {}).then(() => atomicJSON(
      path.join(this.store.root, "jobs.json"),
      this.jobs
        .filter((j) => !j.preview)
        .map((j) => ({
          ...j,
          options: Object.fromEntries(
            Object.entries(j.options || {})
              .filter(([key]) => key !== "password")
              .map(([key, value]) => [key, key === "pdf" ? { ...value, password: undefined } : value]),
          ),
        })),
    ));
    try { await this.persistTail; }
    finally { this.notify(); }
  }
  async preview(id) {
    const e = this.store.entries.get(id);
    if (!e || !isOffice(e)) throw Error("Bu dosya için belge önizlemesi yok.");
    const st = await fs.stat(e.path);
    if (st.size !== e.size || st.mtimeMs !== e.mtime)
      throw Error("Kaynak değişmiş. Yeniden ekle.");
    const existing = this.jobs.find(
      (j) =>
        j.preview &&
        j.operation === "office.pdf" &&
        j.inputIds[0] === id &&
        (j.status !== "completed" || this.previews.get(j.id)?.revision === this.store.revision(e)) &&
        ["queued", "running", "validating", "completed"].includes(j.status),
    );
    if (existing) return [existing.id];
    return this.submit(
      { operation: "office.pdf", ids: [id], options: { format: "pdf" } },
      { preview: true },
    );
  }
  async pdfSource(id, password, scan) {
    const entry = this.store.entries.get(id);
    if (!entry) throw Error("Kaynak dosya bulunamadı.");
    if (password !== undefined) {
      if (entry.ext !== "pdf" || typeof password !== "string" || !password ||
          password.length > 128 || /[\r\n\u0000]/.test(password))
        throw Error("Belge parolası geçersiz.");
      return this.submit({ operation: "pdf.unlock", ids: [id], options: { password } }, { preview: true });
    }
    if (isOffice(entry)) return this.preview(id);
    if (!entry.isImage) throw Error("PDF, görsel veya Office belgesi seç.");
    if (scan) return this.submit({
      operation: "pdf.scan", ids: [id], options: { scan },
    }, { preview: true });
    return this.submit({
      operation: "pdf.create", ids: [id],
      options: { paper: "A4", orientation: "auto", margin: 10, output: "combined" },
    }, { preview: true });
  }

  async assertPdfSources(settings, ids) {
    if (settings.sources.length !== ids.length ||
        settings.sources.some((source, index) => source.id !== ids[index]))
      throw Error("PDF kaynakları eşleşmiyor.");
    let total = 0;
    for (const source of settings.sources) {
      const entry = await this.store.assertRevision(source.id, source.revision);
      total += entry.size;
      if (source.previewId) {
        const preview = this.previews.get(source.previewId);
        if (!preview || preview.sourceId !== source.id || preview.revision !== source.revision ||
            path.extname(preview.path) !== ".pdf")
          throw Error("Belge önizlemesinin süresi doldu. Dosyayı tekrar ekle.");
      } else if (entry.ext !== "pdf" && !entry.isImage) {
        throw Error("PDF kaynağı geçersiz.");
      }
    }
    if (total > 512 * 1024 ** 2) throw Error("PDF kaynakları 512 MB çalışma sınırını aşıyor.");
  }

  async pdfCandidate(id) {
    const job = this.jobs.find((item) => item.id === id && item.operation === "pdf.edit");
    const preview = this.previews.get(id);
    if (!job || !preview || job.status !== "completed" || !job.preview)
      throw Error("PDF önizlemesi bulunamadı.");
    await this.assertPdfSources(job.options.pdf, job.inputIds);
    return preview.path;
  }

  pdfBasePath(id, token) {
    if (!/^[\w-]{1,120}$/.test(id || "") || !/^[\da-f-]{36}$/i.test(token || "") ||
        this.store.entries.get(id)?.ext !== "pdf")
      throw Error("PDF taslak kaynağı bulunamadı.");
    return path.join(this.store.root, "pdf-draft-bases", id, token + ".pdf");
  }

  async pinPdfBase(id, revision) {
    const entry = await this.store.assertRevision(id, revision);
    if (entry.ext !== "pdf") throw Error("PDF taslak kaynağı geçersiz.");
    const token = randomUUID();
    const file = this.pdfBasePath(id, token);
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.copyFile(entry.path, file, 1);
    try { await this.store.assertRevision(id, revision); }
    catch (error) { await fs.rm(file, { force: true }); throw error; }
    return token;
  }

  async bindPdfBase(id, revision, token) {
    await this.store.assertRevision(id, revision);
    const file = this.pdfBasePath(id, token);
    await fs.access(file);
    const previewId = randomUUID();
    this.previews.set(previewId, { path: file, sourceId: id, revision });
    return { previewId, url: "cxp://app/document-preview/" + previewId };
  }

  async releasePdfCandidate(id) {
    const job = this.jobs.find((item) => item.id === id && item.operation === "pdf.edit" && item.preview);
    const preview = this.previews.get(id);
    if (!job || !preview || !inside(this.previewRoot, preview.path)) return;
    this.previews.delete(id);
    this.jobs = this.jobs.filter((item) => item !== job);
    await fs.rm(preview.path, { force: true });
  }
  async previewMedia(id, settings) {
    this.mediaCache ||= new Map();
    const key =
      settings.action === "proxy" ? id + ":" + settings.revision : null;
    const cached = key && this.mediaCache.get(key);
    if (
      cached &&
      (cached.pending ||
        this.jobs.some(
          (j) =>
            j.id === cached.id &&
            ["queued", "running", "validating", "completed"].includes(j.status),
        ))
    ) {
      cached.refs++;
      return cached.pending || [cached.id];
    }
    const pending = this.submit(
      { operation: "media.quick", ids: [id], options: { settings } },
      { preview: true, mediaPreview: true },
    );
    const record = { pending, refs: 1 };
    if (key) this.mediaCache.set(key, record);
    try {
      const ids = await pending;
      record.id = ids[0];
      delete record.pending;
      return ids;
    } catch (e) {
      if (key) this.mediaCache.delete(key);
      throw e;
    }
  }
  async releaseMediaPreview(id) {
    for (const [key, c] of this.mediaCache || [])
      if (c.id === id) {
        c.refs--;
        if (c.refs > 0) return;
        this.mediaCache.delete(key);
      }
    const job = this.jobs.find((j) => j.id === id && j.mediaPreview);
    const cached = this.previews.get(id);
    if (!job) return;
    if (!cached) {
      if (["queued", "running", "validating"].includes(job.status))
        await this.cancel(id);
      return;
    }
    this.previews.delete(id);
    if (inside(this.previewRoot, cached.path))
      await fs.rm(cached.path, { force: true });
  }
  async estimateOutput(request) {
    if (
      !["media.quick", "image.convert", "image.resize"].includes(
        request?.operation,
      )
    )
      throw Error("Bu işlem için boyut hesabı yok.");
    const ids = request.ids;
    if (!Array.isArray(ids) || !ids.length || ids.length > 2000)
      throw Error("Geçersiz tahmin girdisi.");
    const op = operations.find((o) => o.id === request.operation),
      options = validateOptions(op, request.options);
    const revisions = [];
    for (const id of ids) {
      const e = this.store.entries.get(id);
      if (!e || e.kind === "folder") throw Error("Kaynak bulunamadı.");
      await this.store.assertRevision(id, this.store.revision(e));
      revisions.push(this.store.revision(e));
    }
    if (request.operation === "media.quick")
      await assertQuickAsset(this.store, options.settings);
    const key = JSON.stringify([request.operation, ids, revisions, options]);
    this.estimateCache ||= new Map();
    const old = this.estimateCache.get(key);
    if (
      old &&
      (old.pending ||
        old.ids.every((id) =>
          this.jobs.some(
            (j) =>
              j.id === id &&
              ["queued", "running", "completed"].includes(j.status),
          ),
        ))
    )
      return old.pending
        ? old.pending.then((ids) => this.retainEstimate(ids))
        : this.retainEstimate(old.ids);
    const record = {
      pending: this.submit(
        { ...request, options },
        { preview: true, estimate: true },
      ),
    };
    this.estimateCache.set(key, record);
    if (this.estimateCache.size > 30)
      this.estimateCache.delete(this.estimateCache.keys().next().value);
    try {
      record.ids = await record.pending;
      delete record.pending;
      return this.retainEstimate(record.ids);
    } catch (e) {
      this.estimateCache.delete(key);
      throw e;
    }
  }
  retainEstimate(ids) {
    this.estimateRefs ||= new Map();
    for (const id of ids)
      this.estimateRefs.set(id, (this.estimateRefs.get(id) || 0) + 1);
    return ids;
  }
  async releaseOutputEstimate(ids) {
    if (
      !Array.isArray(ids) ||
      ids.length > 2000 ||
      ids.some((id) => typeof id !== "string")
    )
      throw Error("Geçersiz tahmin listesi.");
    const jobs = new Map(this.jobs.map((j) => [j.id, j]));
    for (const id of ids) {
      const job = jobs.get(id);
      if (!job?.estimate) continue;
      const refs = (this.estimateRefs?.get(id) || 1) - 1;
      if (refs > 0) {
        this.estimateRefs.set(id, refs);
        continue;
      }
      this.estimateRefs?.delete(id);
      if (["queued", "running", "validating"].includes(job.status))
        await this.cancel(id);
    }
    await this.emit();
  }
  async submit(
    request,
    { preview = false, mediaPreview = false, estimate = false } = {},
  ) {
    const op = operations.find((o) => o.id === request.operation);
    const reqIds = request.ids || request.inputs || [];
    const files = reqIds.map((id) => this.store.entries.get(id));
    if (!op || !files.length || files.some((f) => !f) || !eligible(op, files))
      throw Error("Dosya/işlem eşleşmesi geçersiz.");
    if (
      !["core", "pdf"].includes(op.engine) &&
      !(await this.packs.executable(op.engine))
    )
      throw Error("Önce " + op.engine + " paketini kur.");
    const options = validateOptions(op, request.options);
    if (op.id === "pdf.repair")
      await this.store.assertRevision(reqIds[0], options.revision);
    if (op.id === "pdf.edit") {
      await this.assertPdfSources(options.pdf, reqIds);
      if (options.pdf.replace && files[0].ext !== "pdf")
        throw Error("Yalnız PDF kaydı güncellenebilir.");
      if (options.pdf.action === "redact" && !preview)
        throw Error("Sansürlü kopyayı önce önizle.");
      if (preview && !["save", "compress", "redact"].includes(options.pdf.action))
        throw Error("Bu PDF işlemi için önizleme desteklenmiyor.");
    }
    if (op.id === "media.quick") {
      if (reqIds.length !== 1)
        throw Error("Hızlı Düzenle tek dosyayla çalışır.");
      await this.store.assertRevision(reqIds[0], options.settings.revision);
      await assertQuickAsset(this.store, options.settings);
      if (
        options.settings.target === "replace" &&
        options.settings.format !== files[0].ext &&
        !preview
      )
        throw Error("Format değiştiği için Farklı Kaydet kullan.");
    }
    const groups = op.multi ? [reqIds] : reqIds.map((id) => [id]);
    const ids = [];
    for (const inputIds of groups) {
      const job = {
        id: randomUUID(),
        operation: op.id,
        label: op.label,
        inputIds,
        options,
        status: "queued",
        progress: 0,
        created: Date.now(),
        outputs: [],
        preview,
        mediaPreview,
        estimate,
        destination: request.destination || null,
      };
      this.jobs.push(job);
      ids.push(job.id);
      this.pendingJobs.add(job.id);
    }
    try { await this.emit(); }
    catch (error) {
      this.jobs = this.jobs.filter((job) => !ids.includes(job.id));
      this.notify();
      throw error;
    } finally {
      for (const id of ids) this.pendingJobs.delete(id);
    }
    if (
      !estimate &&
      this.jobs.some((j) => j.id === this.current?.id && j.estimate)
    )
      await this.cancel(this.current.id);
    void this.pump();
    return ids;
  }
  async cancel(id) {
    const job = this.jobs.find((j) => j.id === id);
    if (!job) return;
    if (job.status === "queued") {
      job.status = "cancelled";
      await this.emit();
    }
    if (this.current?.id === id) {
      if (this.current.committing) return;
      this.current.cancelled = true;
      this.current.worker?.postMessage({ cancel: true });
    }
  }
  async retry(id) {
    const job = this.jobs.find((j) => j.id === id);
    if (!job || !["failed", "cancelled", "interrupted"].includes(job.status))
      throw Error("Bu işlem yeniden denenemez.");
    if (
      operations
        .find((o) => o.id === job.operation)
        ?.fields.some((f) => f.key === "password")
    )
      throw Error("Parolalı işlemi araç panelinden tekrar başlat.");
    return this.submit({
      operation: job.operation,
      ids: job.inputIds,
      options: job.options,
      destination: job.destination,
    });
  }
  async pump() {
    if (this.current) return;
    const ready = (j) => j.status === "queued" && !this.pendingJobs.has(j.id);
    const job = this.jobs.find((j) => ready(j) && !j.estimate) || this.jobs.find(ready);
    if (!job) return;
    const current = { id: job.id, cancelled: false };
    this.current = current;
    const dir = path.join(this.store.root, "jobs", job.id);
    try {
      job.status = "running";
      await this.emit();
      await fs.mkdir(dir, { recursive: true });
      const inputs = [];
      if (job.operation === "pdf.edit")
        await this.assertPdfSources(job.options.pdf, job.inputIds);
      if (job.operation === "pdf.repair")
        await this.store.assertRevision(job.inputIds[0], job.options.revision);
      for (let i = 0; i < job.inputIds.length; i++) {
        const e = this.store.entries.get(job.inputIds[i]);
        if (!e || e.missing) throw Error("Kaynak dosya bulunamıyor.");
        if (job.operation === "media.quick")
          await this.store.assertRevision(e.id, job.options.settings.revision);
        if (job.operation === "media.timeline")
          for (const c of [
            ...job.options.timeline.tracks.video[0].clips,
            ...job.options.timeline.tracks.audio.flatMap((t) => t.clips),
          ].filter((c) => c.fileId === e.id))
            if (c.sourceRevision)
              await this.store.assertRevision(e.id, c.sourceRevision);
        const st = await fs.stat(e.path);
        if (st.size !== e.size || st.mtimeMs !== e.mtime)
          throw Error("Kaynak dosya değişmiş. Yeniden ekle.");
        const previewId = job.options.pdf?.sources[i]?.previewId;
        const input = previewId ? this.previews.get(previewId).path : e.path;
        const actualName = job.operation === "pdf.edit" && e.ext &&
          path.extname(e.name).toLowerCase() !== "." + e.ext
          ? safeName(path.parse(e.name).name) + "." + e.ext : safeName(e.name);
        const target = path.join(dir, previewId ? `${i}-preview.pdf` : `${i}-${actualName}`);
        if (job.estimate) inputs.push(e.path);
        else {
          await fs.copyFile(input, target);
          inputs.push(target);
        }
      }
      const engines = {};
      let asset;
      if (job.operation === "media.quick") {
        const e = await assertQuickAsset(this.store, job.options.settings);
        if (e) {
          asset = path.join(dir, "asset" + path.extname(e.path));
          await fs.copyFile(e.path, asset);
        }
      }
      for (const id of ["image", "qpdf", "media", "office", "archive", "ocr"])
        engines[id] = await this.packs.executable(id);
      engines.office = await this.packs.executable("office", "soffice.bin");
      engines.ffprobe = await this.packs.executable("media", "ffprobe.exe");
      if (current.cancelled) throw Error("İptal edildi.");
      const outputs = await new Promise((resolve, reject) => {
        const worker = utilityProcess.fork(
          fileURLToPath(new URL("./engine-worker.mjs", import.meta.url)),
          [],
          { stdio: "pipe" },
        );
        current.worker = worker;
        let settled = false;
        worker.on("message", (msg) => {
          if (typeof msg.notice === "string" && msg.notice.length < 160) {
            job.warnings ??= [];
            if (!job.warnings.includes(msg.notice))
              job.warnings.push(msg.notice);
            this.notify();
          }
          if (msg.progress !== undefined) {
            job.progress = msg.progress;
            this.notify();
          }
          if (msg.results || msg.error) {
            settled = true;
            worker.kill();
            msg.error ? reject(Error(msg.error)) : resolve(msg.results);
          }
        });
        worker.on("exit", (code) => {
          if (!settled) reject(Error("İşlem motoru kapandı (" + code + ")."));
        });
        worker.stderr?.on("data", () => {});
        worker.postMessage({
          op: job.operation,
          options: job.options,
          inputs,
          inputIds: job.inputIds,
          dir,
          engines,
          resources: this.resources,
          font: path.join(this.resources, "fonts", "NotoSans-Regular.ttf"),
          preview: !!job.mediaPreview,
          estimate: !!job.estimate,
          asset,
        });
      });
      if (current.cancelled) throw Error("İptal edildi.");
      job.status = "validating";
      await this.emit();
      if (job.operation === "pdf.edit")
        await this.assertPdfSources(job.options.pdf, job.inputIds);
      if (job.operation === "pdf.repair")
        await this.store.assertRevision(job.inputIds[0], job.options.revision);
      for (const output of outputs) {
        if (current.cancelled) throw Error("İptal edildi.");
        if (!inside(dir, output)) throw Error("Geçersiz çıktı yolu.");
        if (job.operation === "media.quick") {
          await assertQuickAsset(this.store, job.options.settings);
          await this.store.assertRevision(
            job.inputIds[0],
            job.options.settings.revision,
          );
        }
        if (job.estimate) {
          for (const id of job.inputIds) {
            const e = this.store.entries.get(id);
            if (!e) throw Error("Kaynak kaldırıldı.");
            const st = await fs.stat(e.path);
            if (st.size !== e.size || st.mtimeMs !== e.mtime)
              throw Error("Kaynak değişmiş.");
          }
          job.estimateResult = JSON.parse(await fs.readFile(output, "utf8"));
          continue;
        }
        const source = this.store.entries.get(job.inputIds[0]);
        const base = path.parse(source?.name || "sonuc").name;
        const name =
          job.operation === "media.timeline"
            ? safeName(job.options.outputName || "Montaj") +
              path.extname(output)
            : outputs.length === 1
              ? base +
                "-" +
                job.operation.split(".").at(-1) +
                path.extname(output)
              : path.basename(output);
        let folder = path.join(this.store.root, "outputs");
        if (job.operation === "archive.extract") {
          const relative = path.relative(path.join(dir, "acilan"), output);
          if (!inside(path.join(dir, "acilan"), output))
            throw Error("Geçersiz arşiv çıktısı.");
          folder = path.join(
            folder,
            base + "-acilan-" + job.id.slice(0, 8),
            path.dirname(relative),
          );
        }
        if (job.preview) {
          const dest = await uniqueCopy(
            output,
            this.previewRoot,
            job.id + path.extname(output),
          );
          this.previews.set(job.id, {
            path: dest,
            sourceId: job.inputIds[0],
            revision: this.store.revision(source),
          });
          job.previewURL = "cxp://app/document-preview/" + job.id;
          job.previewSize = (await fs.stat(dest)).size;
        } else if (job.operation === "pdf.edit" && job.options.pdf.replace) {
          const item = await this.store.commitMedia(output, job.inputIds[0], {
            revision: job.options.pdf.sources[0].revision,
            target: "replace",
          }, (phase) => {
            if (current.cancelled) throw Error("İptal edildi.");
            if (phase === "commit") current.committing = true;
          });
          job.outputs.push(item.id);
        } else if (job.operation === "media.quick") {
          job.options.settings.folderId = job.destination?.folderId || null;
          if (
            job.destination?.folderId &&
            !this.store.folderId(job.destination.folderId, true)
          )
            job.warnings = [
              ...(job.warnings || []),
              "Hedef klasör kaldırıldı; çıktı masaüstüne kaydedildi.",
            ];
          const item = await this.store.commitMedia(
            output,
            job.inputIds[0],
            job.options.settings,
            (phase) => {
              if (current.cancelled) throw Error("İptal edildi.");
              if (phase === "commit") current.committing = true;
            },
          );
          job.outputs.push(item.id);
        } else if (["pdf.edit", "pdf.repair"].includes(job.operation)) {
          const item = await this.store.publishFile(output, {
            name: job.destination?.name && outputs.length === 1
              ? path.parse(job.destination.name).name + path.extname(output) : name,
            folderId: job.destination?.folderId,
          });
          job.outputs.push(item.id);
          if (item.destinationFallback)
            job.warnings = [...new Set([...(job.warnings || []), "Hedef klasör kaldırıldı; çıktı masaüstüne kaydedildi."])];
        } else {
          const dest = await uniqueCopy(output, folder, name);
          const parentId = this.store.folderId(job.destination?.folderId, true);
          if (job.destination?.folderId && !parentId)
            job.warnings = [
              ...(job.warnings || []),
              "Hedef klasör kaldırıldı; çıktı masaüstüne kaydedildi.",
            ];
          job.outputs.push(
            (
              await this.store.add(dest, {
                output: true,
                parentId,
                name: this.store.uniqueName(
                  job.destination?.name
                    ? path.parse(job.destination.name).name +
                        path.extname(output)
                    : name,
                  parentId,
                ),
              })
            ).id,
          );
        }
      }
      job.status = "completed";
      job.progress = 100;
      job.message = job.preview
        ? "Önizleme hazır."
        : job.outputs.length + " çıktı doğrulandı.";
    } catch (error) {
      job.status = current.cancelled ? "cancelled" : "failed";
      job.message = error.code === "ENOSPC" || /no space left on device/i.test(error.message)
        ? "Diskte yeterli boş alan yok. Yer açıp yeniden dene."
        : error.message;
    } finally {
      await fs.rm(dir, { recursive: true, force: true }).catch(console.warn);
      await this.emit().catch(console.warn);
      this.current = null;
      void this.pump();
    }
  }
}
