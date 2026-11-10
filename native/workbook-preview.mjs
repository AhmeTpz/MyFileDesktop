import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import {
  isMainThread,
  parentPort,
  Worker,
  workerData,
} from "node:worker_threads";
import yauzl from "yauzl";
import { isWorkbook } from "../shared/pdf-layout.js";

const rowCount = 50;
const columnCount = 16;
const maxBytes = 32 * 1024 ** 2;

function checkArchive(file) {
  return new Promise((resolve, reject) => {
    yauzl.open(
      file,
      { lazyEntries: true, validateEntrySizes: true },
      (error, zip) => {
        if (error)
          return reject(
            Error("XLSX okunamadı. Dosya bozuk veya parola korumalı olabilir."),
          );
        let total = 0;
        zip.once("error", reject);
        zip.once("end", resolve);
        zip.on("entry", (entry) => {
          total += entry.uncompressedSize;
          if (
            zip.entryCount > 10000 ||
            total > 96 * 1024 ** 2 ||
            entry.uncompressedSize > maxBytes
          ) {
            zip.close();
            reject(Error("Çalışma kitabı önizleme boyutu sınırını aşıyor."));
            return;
          }
          zip.readEntry();
        });
        zip.readEntry();
      },
    );
  });
}

async function loadWorkbook({ file, ext, office, scratch }, signal) {
  const { Workbook } = (await import("exceljs")).default;
  let directory;
  try {
    if (ext !== "xlsx") {
      directory = await fs.mkdtemp(path.join(scratch, "sheet-"));
      const { officeJob } = await import("./extra-engines.mjs");
      [file] = await officeJob({
        dir: directory,
        inputs: [file],
        engines: { office },
        options: { format: "xlsx", filter: "Calc MS Excel 2007 XML" },
        signal,
      });
    }
    if ((await fs.stat(file)).size > maxBytes)
      throw Error("Çalışma kitabı önizleme boyutu sınırını aşıyor.");
    await checkArchive(file);
    const book = new Workbook();
    try {
      await book.xlsx.readFile(file);
    } catch {
      throw Error(
        "Çalışma kitabının hücreleri okunamadı. Dosya bozuk veya parola korumalı olabilir.",
      );
    }
    return book.worksheets.filter((sheet) => sheet.state === "visible");
  } finally {
    if (directory) await fs.rm(directory, { recursive: true, force: true });
  }
}

const dateLabel = new Intl.DateTimeFormat("tr-TR", { timeZone: "UTC" });
const color = (value) =>
  /^[0-9a-f]{8}$/i.test(value?.argb || "")
    ? "#" + value.argb.slice(2)
    : undefined;

function displayCell(cell) {
  if (!cell || (cell.isMerged && cell.master !== cell)) return null;
  const value = cell.value;
  if (value === null || value === undefined) return null;
  const formula =
    typeof value === "object" &&
    ("formula" in value || "sharedFormula" in value);
  const display = formula ? value.result : value;
  const format = cell.numFmt || "";
  const percentage = /^0(?:\.(0+))?%$/.exec(format);
  let text = cell.text;
  if (display instanceof Date) text = dateLabel.format(display);
  else if (
    typeof display === "number" &&
    /^0{2,20}$/.test(format) &&
    Number.isSafeInteger(display)
  )
    text =
      (display < 0 ? "−" : "") +
      String(Math.abs(display)).padStart(format.length, "0");
  else if (typeof display === "number" && percentage)
    text =
      (display * 100).toFixed(Math.min(10, percentage[1]?.length || 0)) + "%";
  else if (formula && display === undefined) text = "—";
  return {
    text: String(text).slice(0, 2000),
    ...(formula && display === undefined
      ? { note: "Kaydedilmiş formül sonucu yok." }
      : {}),
    ...(cell.font?.bold ? { bold: true } : {}),
    foreground: color(cell.font?.color),
    background:
      cell.fill?.pattern === "solid" ? color(cell.fill.fgColor) : undefined,
    align: ["left", "center", "right"].includes(cell.alignment?.horizontal)
      ? cell.alignment.horizontal
      : typeof display === "number"
        ? "right"
        : undefined,
  };
}

function getRegion(sheet, firstRow, firstColumn) {
  const lastColumn = Math.min(
    firstColumn + columnCount - 1,
    Math.max(1, sheet.columnCount),
  );
  const lastRow = Math.min(
    firstRow + rowCount - 1,
    Math.max(1, sheet.rowCount),
  );
  const columns = [];
  for (let i = firstColumn; i <= lastColumn; i++) {
    const column = sheet.getColumn(i);
    if (!column.hidden)
      columns.push({
        index: i,
        width: Math.min(
          240,
          Math.max(72, Math.round((column.width || 12) * 8)),
        ),
      });
  }
  const rows = [];
  for (let i = firstRow; i <= lastRow; i++) {
    const row = sheet.findRow(i);
    if (!row?.hidden)
      rows.push({
        index: i,
        cells: columns.map(({ index }) => displayCell(row?.findCell(index))),
      });
  }
  return { columns, rows };
}

if (!isMainThread) {
  const abort = new AbortController();
  const loaded = loadWorkbook(workerData, abort.signal).then(
    (sheets) => ({ sheets }),
    (error) => ({ error: error.message }),
  );
  parentPort.on("message", async ({ id, action, sheet, row, column }) => {
    if (action === "close") {
      abort.abort();
      await loaded;
      parentPort.close();
      return;
    }
    try {
      const ready = await loaded;
      if (ready.error) throw Error(ready.error);
      if (!ready.sheets.length)
        throw Error("Görüntülenebilir çalışma sayfası bulunamadı.");
      const result =
        action === "info"
          ? ready.sheets.map((s) => ({
              name: s.name,
              rows: Math.max(s.rowCount, 1),
              columns: Math.max(s.columnCount, 1),
            }))
          : getRegion(ready.sheets[sheet], row, column);
      parentPort.postMessage({ id, result });
    } catch (error) {
      parentPort.postMessage({ id, error: error.message });
    }
  });
}

export class WorkbookPreviews {
  constructor(store, packs) {
    this.store = store;
    this.packs = packs;
    this.sessions = new Map();
  }

  async open(id) {
    const entry = this.store.entries.get(id);
    if (!entry || !isWorkbook(entry)) throw Error("Çalışma kitabı bulunamadı.");
    const revision = this.store.revision(entry);
    await this.store.assertRevision(id, revision);
    if (entry.size > maxBytes)
      throw Error("Çalışma kitabı önizleme boyutu sınırını aşıyor.");
    const office =
      entry.ext === "xlsx"
        ? null
        : await this.packs.executable("office", "soffice.bin");
    if (entry.ext !== "xlsx" && !office)
      throw Error(
        "Bu çalışma kitabını açmak için LibreOffice bileşeni gerekli.",
      );
    const scratch = path.join(this.store.root, "workbook-previews");
    await fs.mkdir(scratch, { recursive: true });
    if (this.sessions.size >= 4)
      throw Error(
        "Yeni çalışma kitabı açmak için açık olanlardan birini kapat.",
      );
    const token = randomUUID();
    const worker = new Worker(new URL(import.meta.url), {
      workerData: { file: entry.path, ext: entry.ext, office, scratch },
      resourceLimits: { maxOldGenerationSizeMb: 256 },
    });
    const pending = new Map();
    const session = { worker, id, revision, pending, next: 0 };
    this.sessions.set(token, session);
    worker.on("message", ({ id, result, error }) => {
      const call = pending.get(id);
      pending.delete(id);
      if (error) call?.reject(Error(error));
      else call?.resolve(result);
    });
    worker.once("error", () =>
      this.close(token, "Çalışma kitabı okunamadı veya bellek sınırını aştı."),
    );
    worker.once("exit", () =>
      this.close(token, "Çalışma kitabı önizlemesi kapandı."),
    );
    try {
      const sheets = await this.request(session, { action: "info" });
      await this.store.assertRevision(id, revision);
      session.sheetCount = sheets.length;
      return { token, sheets, rowCount, columnCount };
    } catch (error) {
      this.close(token);
      throw error;
    }
  }

  request(session, args) {
    return new Promise((resolve, reject) => {
      const id = ++session.next;
      const timer = setTimeout(
        () => {
          session.pending.delete(id);
          reject(Error("Çalışma kitabı önizlemesi zaman aşımına uğradı."));
        },
        args.action === "info" ? 150000 : 10000,
      );
      timer.unref();
      session.pending.set(id, {
        resolve: (value) => {
          clearTimeout(timer);
          resolve(value);
        },
        reject: (error) => {
          clearTimeout(timer);
          reject(error);
        },
      });
      session.worker.postMessage({ id, ...args });
    });
  }

  async read(token, sheet, row, column) {
    const session = this.sessions.get(token);
    if (
      !session ||
      !Number.isInteger(sheet) ||
      sheet < 0 ||
      sheet >= session.sheetCount ||
      !Number.isInteger(row) ||
      row < 1 ||
      row > 1048576 ||
      !Number.isInteger(column) ||
      column < 1 ||
      column > 16384
    )
      throw Error("Çalışma sayfası aralığı geçersiz.");
    await this.store.assertRevision(session.id, session.revision);
    if (this.sessions.get(token) !== session)
      throw Error("Çalışma kitabı kapatıldı.");
    if (session.pending.size >= 8) throw Error("Önizleme hazırlanıyor.");
    return this.request(session, { action: "read", sheet, row, column });
  }

  close(token, reason = "Çalışma kitabı kapatıldı.") {
    const session = this.sessions.get(token);
    if (!session) return;
    this.sessions.delete(token);
    for (const call of session.pending.values()) call.reject(Error(reason));
    session.pending.clear();
    session.worker.postMessage({ action: "close" });
    const timer = setTimeout(() => void session.worker.terminate(), 2500);
    timer.unref();
    session.worker.once("exit", () => clearTimeout(timer));
  }

  dispose() {
    for (const token of this.sessions.keys()) this.close(token);
  }
}
