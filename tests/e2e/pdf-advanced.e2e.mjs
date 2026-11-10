import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { _electron } from "playwright";
import { PDFDocument } from "pdf-lib";
import Excel from "exceljs";
import { readPDF } from "../../native/core-engines.mjs";
import { renderPdfPage } from "../../native/pdf-editor.mjs";

await fs.mkdir(".cxp-e2e", { recursive: true });
const dir = await fs.mkdtemp(path.resolve(".cxp-e2e/pdf-advanced-"));
const home = path.join(dir, "home");
const packs = process.env.CXP_PDF_ENGINE_FIXTURES;
if (packs) {
  await fs.mkdir(path.join(home, "packages"), { recursive: true });
  await fs.symlink(path.resolve(packs, "office"), path.join(home, "packages", "office"), process.platform === "win32" ? "junction" : "dir");
}
const input = path.join(dir, "Kontrol.pdf");
const damaged = path.join(dir, "Bozuk çapraz tablo.pdf");
const source = await PDFDocument.create();
const first = source.addPage([420, 540]);
first.drawText("PRIVATE MARKER", { x: 54, y: 422, size: 19 });
first.drawText("OLD SINGLE LINE", { x: 54, y: 318, size: 17 });
first.drawText("PUBLIC CONTROL", { x: 54, y: 204, size: 17 });
source.addPage([420, 540]).drawText("PUBLIC CONTROL PAGE TWO", { x: 55, y: 400 });
source.setTitle("PRIVATE METADATA");
await source.attach(Buffer.from("PRIVATE DATA"), "private.txt");
const bytes = Buffer.from(await source.save({ useObjectStreams: false }));
await fs.writeFile(input, bytes);
const broken = Buffer.from(bytes.toString("latin1").replace(/startxref\s+\d+/, "startxref\n0"), "latin1");
await fs.writeFile(damaged, broken);

const exe = process.argv[2];
const app = await _electron.launch({
  ...(exe ? { executablePath: path.resolve(exe), args: [] } : { args: [path.resolve(".")] }),
  env: { ...process.env, CXP_TEST_HOME: home }, timeout: 60000,
});
try {
  const page = await app.firstWindow();
  await page.locator("#startMenu .start-places button").filter({ hasText: /^(Components|Bileşenler)$/ }).waitFor({ state: "attached" });
  await page.locator("#trayLang").click();
  await page.locator('#langMenu [data-lang="tr"]').click();
  const editor = page.locator(".xp-window.active .pdf-pro");
  const choose = (file) => app.evaluate(({ dialog }, filename) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [filename] });
  }, file);
  const menu = async (group, name) => {
    await editor.getByRole("menuitem", { name: group, exact: true }).click();
    await editor.getByRole("menuitem", { name, exact: true }).click();
  };
  const read = (name) => page.evaluate(async (filename) => {
    const entries = (await window.convertorDesktop.state()).entries;
    const record = entries.find((entry) => entry.name === filename);
    if (!record) throw Error("Output missing: " + filename);
    return [...new Uint8Array(await (await fetch(record.url)).arrayBuffer())];
  }, name).then((data) => Buffer.from(data));
  await choose(input);
  await page.click("#upload");
  const file = page.locator("#files .file").filter({ hasText: "Kontrol.pdf" });
  await file.waitFor();
  const initialSize = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getContentSize());
  const resize = async (width, height = initialSize[1]) => {
    await app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0].setContentSize(w, h), [width, height]);
    await page.waitForFunction(([w, h]) => innerWidth === w && innerHeight === h, [width, height]);
  };
  const logicalCell = (target = file) => target.evaluate((icon) => {
    const files = icon.parentElement;
    const cellWidth = parseFloat(files.style.getPropertyValue("--file-cell-width"));
    const cellHeight = parseFloat(files.style.getPropertyValue("--file-cell-height"));
    return {
      column: Math.round(parseFloat(icon.style.left) / cellWidth),
      row: Math.round(parseFloat(icon.style.top) / cellHeight),
      columns: Number(localStorage.getItem("cxp.desktopColumns.v3")),
    };
  });
  const initialCell = await logicalCell();
  await page.evaluate(() => {
    localStorage.removeItem("cxp.desktopColumns.v3");
    localStorage.setItem("cxp.desktopColumns.v2", "12");
  });
  await page.reload();
  await file.waitFor();
  const startingGrid = await logicalCell();
  assert.deepEqual(startingGrid, { ...initialCell, columns: 16 });
  await resize(1440, 800);
  const icon = await file.boundingBox();
  const workspace = await page.locator("#files").boundingBox();
  assert.ok(icon.width < (84 * workspace.width) / (10 * 90) * 0.9);
  const desktopEdge = await page.locator("#desktop").boundingBox();
  await page.mouse.move(icon.x + icon.width / 2, icon.y + 20);
  await page.mouse.down();
  await page.mouse.move(desktopEdge.x + desktopEdge.width - 6, icon.y + 20, { steps: 14 });
  await page.mouse.up();
  const moved = await logicalCell();
  assert.equal(moved.columns, startingGrid.columns);
  assert.equal(moved.column, moved.columns - 1);
  const right = await file.boundingBox();
  assert.ok(right.x + right.width / 2 > workspace.x + workspace.width * 0.9);
  await file.press("F2");
  const rename = page.getByRole("textbox", { name: "Yeni dosya adı" });
  await rename.waitFor();
  const field = await rename.boundingBox();
  assert.ok(field.x + field.width <= desktopEdge.x + desktopEdge.width);
  await rename.press("Escape");
  await resize(1440, 600);
  const shorter = await file.boundingBox();
  assert.deepEqual(await logicalCell(), moved);
  assert.ok(shorter.height < right.height * 0.8);
  assert.ok(Math.abs(shorter.x + shorter.width / 2 - right.x - right.width / 2) < 2);
  await resize(780, 800);
  assert.deepEqual(await logicalCell(), moved);
  const small = await file.boundingBox();
  assert.ok(small.width < right.width * 0.68 && small.height < right.height * 0.68);
  await resize(1440, 600);
  console.log("PASS the fixed grid preserves file positions and limits icon growth in wide, short windows");

  const dropSource = path.join(dir, "Sağ kenar.txt");
  await fs.writeFile(dropSource, "desktop drop test");
  await page.evaluate(() => {
    const input = document.createElement("input");
    input.type = "file";
    input.id = "desktop-drop-fixture";
    input.hidden = true;
    document.body.append(input);
  });
  await page.locator("#desktop-drop-fixture").setInputFiles(dropSource);
  await page.evaluate(() => {
    const files = document.querySelector("#files");
    const desktop = document.querySelector("#desktop");
    const transfer = new DataTransfer();
    const rowHeight = parseFloat(files.style.getPropertyValue("--file-cell-height"));
    transfer.items.add(document.querySelector("#desktop-drop-fixture").files[0]);
    desktop.dispatchEvent(new DragEvent("drop", {
      bubbles: true,
      cancelable: true,
      dataTransfer: transfer,
      clientX: desktop.getBoundingClientRect().right - 4,
      clientY: files.getBoundingClientRect().top + 1.5 * parseFloat(files.style.zoom) * rowHeight,
    }));
  });
  const added = page.locator("#files .file").filter({ hasText: "Sağ kenar.txt" });
  await added.waitFor();
  assert.deepEqual(await logicalCell(added), { column: startingGrid.columns - 1, row: 1, columns: startingGrid.columns });
  await resize(...initialSize);
  console.log("PASS newly dropped files also land at the right edge below the first row");

  await file.click({ button: "right" });
  assert.equal(await page.locator('#contextMenu [data-action="pdf-word"], #contextMenu [data-action="pdf-pptx"]').count(), 0);
  const menuAlignment = await page.locator("#contextMenu button").evaluateAll((items) =>
    items.map((item) => Math.round(item.children[1].getBoundingClientRect().left)),
  );
  assert.equal(new Set(menuAlignment).size, 1);
  assert.equal(await page.locator("[data-action=pdf-repair] .menu-icon").textContent(), "⚒");
  await page.mouse.click(30, 140);
  await file.dblclick();
  await editor.locator(".textLayer").getByText("PRIVATE MARKER", { exact: true }).waitFor();
  await editor.getByRole("menuitem", { name: "Dönüştür", exact: true }).click();
  assert.equal(await editor.locator(".pdf-menu-panel:not([hidden])").getByText(/Word|PowerPoint|Excel/).count(), 0);
  await page.keyboard.press("Escape");
  for (const action of ["word", "tables", "pptx"]) await assert.rejects(
    () => page.evaluate(async (action) => {
      const api = window.convertorDesktop;
      const [entry] = (await api.state()).entries;
      return api.submit({ operation: "pdf.edit", ids: [entry.id], options: { pdf: {
        action, sources: [{ id: entry.id, revision: entry.revision }],
        pages: [{ id: "old", source: 0, index: 0, rotation: 0, annotations: [] }],
      } } });
    }, action), /Office biçimine dönüştürme kullanıma kapalı/,
  );
  assert.deepEqual(await fs.readFile(input), bytes);
  console.log("PASS retired Office exports are absent and a legacy request cannot write output");
  const cards = editor.locator(".pdf-page-card");
  await page.waitForFunction(() =>
    [...document.querySelectorAll(".xp-window.active .card-thumb")].every((canvas) => canvas.style.height && canvas.height >= parseFloat(canvas.style.height) * 1.9),
  );
  const [one, two] = await Promise.all([cards.first().boundingBox(), cards.last().boundingBox()]);
  assert.ok(one.height > 140 && two.y >= one.y + one.height);
  assert.ok(await editor.locator("#pdfMainCanvas").evaluate((canvas) => canvas.width > canvas.getBoundingClientRect().width * 1.4));
  await editor.screenshot({ path: path.join(dir, "viewer.png") });
  await page.keyboard.press("Control+f");
  const search = editor.getByRole("searchbox", { name: "Belgede bul" });
  await search.fill("PUBLIC CONTROL");
  await search.press("ArrowDown");
  await editor.getByText("1 / 2 eşleşen sayfa").waitFor();
  await search.press("ArrowDown");
  await editor.getByText("2 / 2 eşleşen sayfa").waitFor();
  await search.press("ArrowUp");
  await editor.getByText("1 / 2 eşleşen sayfa").waitFor();
  await search.press("Escape");
  console.log("PASS PDF cards retain space and resolution, search navigates in both directions, and context labels align");

  await menu("Ekle", "Yazı ekle");
  await editor.getByLabel("Yazı", { exact: true }).fill("Önceki not");
  await editor.getByRole("dialog").getByRole("button", { name: "Yerleştir" }).click();
  await editor.locator(".pdf-surface").click({ position: { x: 75, y: 55 } });
  await editor.locator(".pdf-added-item").filter({ hasText: "Önceki not" }).dblclick();
  await editor.getByLabel("Yazı", { exact: true }).fill("Yeni not");
  await editor.getByRole("dialog").getByRole("button", { name: "Güncelle" }).click();
  await editor.locator(".pdf-added-item").filter({ hasText: "Yeni not" }).waitFor();
  await page.keyboard.press("Control+z");
  await page.keyboard.press("Control+z");
  console.log("PASS annotation double-click opens editable text options");

  await menu("Düzen", "Kalıcı sansür alanı seç");
  const sheet = await editor.locator(".pdf-surface").boundingBox();
  await page.mouse.move(sheet.x + sheet.width * 0.09, sheet.y + sheet.height * 0.16);
  await page.mouse.down();
  await page.mouse.move(sheet.x + sheet.width * 0.55, sheet.y + sheet.height * 0.25, { steps: 6 });
  await page.mouse.up();
  const oneMark = editor.getByRole("button", { name: "Güvenli kopyayı kaydet (1)" });
  await oneMark.waitFor();
  await page.keyboard.press("Control+z");
  await oneMark.waitFor({ state: "hidden" });
  await page.keyboard.press("Control+y");
  await oneMark.waitFor();
  await page.keyboard.press("Control+s");
  await editor.getByRole("dialog", { name: "Sansürlü PDF kopyası" }).getByRole("button", { name: "İptal" }).click();
  await oneMark.waitFor();
  const entryId = await file.getAttribute("data-id");
  await editor.evaluate(async (_root, id) => {
    for (let attempt = 0; attempt < 50; attempt++) {
      const draft = await window.convertorDesktop.readPdfDraft(id);
      if (draft?.redactions?.length === 1) return;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw Error("The pending mark was not stored in the draft.");
  }, entryId);
  await page.locator('.xp-window.active .xp-window-controls [aria-label="Kapat"]').click();
  await file.dblclick();
  await oneMark.waitFor();

  await editor.locator(".textLayer").getByText("OLD SINGLE LINE", { exact: true }).evaluate((element) => {
    const range = document.createRange();
    range.selectNodeContents(element);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
  });
  await menu("Düzen", "Yazıyı değiştir");
  const replacement = editor.getByRole("dialog", { name: "Yazıyı değiştir" });
  await replacement.getByLabel("Yeni yazı").fill("İlk örnek");
  await replacement.getByRole("button", { name: "Alanı işaretle" }).click();
  await editor.getByRole("button", { name: "Güvenli kopyayı kaydet (2)" }).click();
  await editor.getByRole("button", { name: "Güvenli kopya oluştur" }).click();
  const preview = editor.getByRole("dialog", { name: "PDF çıktısını önizle" });
  await preview.locator(".pdf-compare canvas").last().waitFor({ timeout: 90000 });
  await preview.getByRole("button", { name: "Önizlenen dosyayı kaydet" }).click();
  await editor.getByText("Önizlenen PDF kaydedildi.", { exact: true }).waitFor();
  const secure = path.join(dir, "secure-output.pdf");
  await fs.writeFile(secure, await read("Kontrol-guvenli-kopya.pdf"));
  const verified = await readPDF(secure);
  try {
    assert.equal(verified.numPages, 2);
    assert.equal(await verified.getAttachments(), null);
    assert.equal((await verified.getMetadata()).info.Title, undefined);
    const firstPage = await verified.getPage(1);
    assert.deepEqual((await firstPage.getTextContent()).items, []);
    assert.deepEqual((await (await verified.getPage(2)).getTextContent()).items, []);
    const { canvas } = await renderPdfPage(firstPage, 72);
    assert.deepEqual([...canvas.getContext("2d").getImageData(100, 105, 1, 1).data], [0, 0, 0, 255]);
  } finally { await verified.destroy(); }
  assert.deepEqual(await fs.readFile(input), bytes);
  console.log("PASS safe-copy UI masks pixels, replaces a selected line, strips source PDF objects and keeps original");

  await menu("Düzen", "Yazıyı değiştir");
  const chooseArea = editor.getByRole("dialog", { name: "Yazıyı değiştir" });
  await chooseArea.getByLabel("Yeni yazı").fill("Görselde düzelt");
  await chooseArea.getByRole("button", { name: "Alanı çiz" }).click();
  const area = await editor.locator(".pdf-surface").boundingBox();
  await page.mouse.move(area.x + area.width * 0.11, area.y + area.height * 0.28);
  await page.mouse.down();
  await page.mouse.move(area.x + area.width * 0.60, area.y + area.height * 0.34, { steps: 5 });
  await page.mouse.up();
  await oneMark.waitFor();
  await page.keyboard.press("Control+z");
  await oneMark.waitFor({ state: "hidden" });
  console.log("PASS text replacement can draw a region without a PDF text selection");

  const oldDimensions = await editor.locator("#pdfStatusDim").textContent();
  await menu("Sayfalar", "Sayfayı kırp");
  const crop = await editor.locator(".pdf-surface").boundingBox();
  await page.mouse.move(crop.x + crop.width * 0.1, crop.y + crop.height * 0.1);
  await page.mouse.down();
  await page.mouse.move(crop.x + crop.width * 0.85, crop.y + crop.height * 0.85, { steps: 5 });
  await page.mouse.up();
  await page.waitForFunction((old) => document.querySelector(".xp-window.active #pdfStatusDim").textContent !== old, oldDimensions);
  await page.keyboard.press("Control+z");
  await page.waitForFunction((old) => document.querySelector(".xp-window.active #pdfStatusDim").textContent === old, oldDimensions);
  console.log("PASS cropped viewport redraws and undo restores its dimensions");

  await page.locator('.xp-window.active .xp-window-controls [aria-label="Küçült"]').click();
  await choose(damaged);
  await page.click("#upload");
  await page.locator("#files .file").filter({ hasText: "Bozuk çapraz tablo.pdf" }).click({ button: "right" });
  await page.locator("[data-action=pdf-repair]").click();
  await editor.getByRole("button", { name: "Onarılmış kopya oluştur" }).click();
  await editor.getByText(/Çapraz başvuru tablosu onarıldı/).waitFor({ timeout: 90000 });
  const restored = await PDFDocument.load(await read("Bozuk çapraz tablo-onarilmis.pdf"));
  assert.equal(restored.getPageCount(), 2);
  assert.deepEqual(await fs.readFile(damaged), broken);
  console.log("PASS desktop repair verifies an xref-only damaged PDF and saves a separate copy");

  if (packs) {
    const workbook = new Excel.Workbook();
    for (const [name, label, code] of [["Birinci", "ONE", "001"], ["İkinci", "TWO", "002"]]) {
      const sheet = workbook.addWorksheet(name);
      sheet.getColumn(1).width = 22;
      sheet.addRow([`EXCEL PAGE ${label}`, code, "OUTSIDE PRINT AREA"]);
      // ExcelJS adds the column anchors when it serializes print areas.
      sheet.pageSetup.printArea = "A$1:B$1";
    }
    const excel = path.join(dir, "Çalışma kitabı.xlsx");
    await workbook.xlsx.writeFile(excel);
    await page.locator('.xp-window.active .xp-window-controls [aria-label="Küçült"]').click();
    await choose(excel);
    await page.click("#upload");
    await page.locator("#files .file").filter({ hasText: "Çalışma kitabı.xlsx" }).click({ button: "right" });
    await page.locator("[data-action=pdf-convert]").click();
    await page.locator('.xp-window.active form button[type="submit"]').click();
    await page.locator(".xp-window.active").getByText("Çalışma kitabı.pdf", { exact: true }).waitFor({ timeout: 160000 });
    const excelPdf = path.join(dir, "excel-output.pdf");
    await fs.writeFile(excelPdf, await read("Çalışma kitabı.pdf"));
    const opened = await readPDF(excelPdf);
    try {
      assert.equal(opened.numPages, 2);
      const text = async (i) => (await (await opened.getPage(i)).getTextContent()).items.map((item) => item.str).join(" ");
      const [firstPage, secondPage] = await Promise.all([text(1), text(2)]);
      assert.match(firstPage, /EXCEL PAGE ONE.*001/);
      assert.match(secondPage, /EXCEL PAGE TWO.*002/);
      assert.doesNotMatch(firstPage + secondPage, /OUTSIDE PRINT AREA/);
    } finally { await opened.destroy(); }
    console.log("PASS desktop XLSX to PDF preserves both worksheets, print areas and text values");

    const wideBook = new Excel.Workbook();
    const wideSheet = wideBook.addWorksheet("Geniş");
    for (let i = 1; i <= 12; i++) wideSheet.getColumn(i).width = 14;
    wideSheet.addRow([...Array.from({ length: 12 }, (_, i) => "COLUMN " + (i + 1)), "OUTSIDE PRINT AREA"]);
    wideSheet.pageSetup.printArea = "A$1:L$1";
    const hidden = wideBook.addWorksheet("Gizli");
    hidden.state = "hidden";
    hidden.addRow(["HIDDEN SHEET"]);
    const wideSource = path.join(dir, "Geniş tablo.xlsx");
    await wideBook.xlsx.writeFile(wideSource);
    const wideBytes = await fs.readFile(wideSource);
    await page.locator('.xp-window.active .xp-window-controls [aria-label="Küçült"]').click();
    await choose(wideSource);
    await page.click("#upload");
    await page.locator("#files .file").filter({ hasText: "Geniş tablo.xlsx" }).click({ button: "right" });
    await page.locator("[data-action=pdf-convert]").click();
    const conversion = page.locator(".xp-window.active");
    await conversion.getByLabel(/Excel (sayfa genişliği|page width)/).selectOption("wide");
    await conversion.locator('form button[type="submit"]').click();
    await conversion.getByText("Geniş tablo.pdf", { exact: true }).waitFor({ timeout: 160000 });
    const widePdf = path.join(dir, "wide-output.pdf");
    await fs.writeFile(widePdf, await read("Geniş tablo.pdf"));
    const wideResult = await readPDF(widePdf);
    try {
      assert.ok(wideResult.numPages <= 2);
      const texts = [];
      for (let i = 1; i <= wideResult.numPages; i++) {
        const page = await wideResult.getPage(i);
        const { width, height } = page.getViewport({ scale: 1 });
        assert.ok(width > height && width > 1180);
        texts.push((await page.getTextContent()).items.map((item) => item.str).join(" "));
      }
      assert.match(texts.join(" "), /COLUMN 1\b.*COLUMN 12\b/);
      assert.doesNotMatch(texts.join(" "), /OUTSIDE PRINT AREA|HIDDEN SHEET/);
    } finally { await wideResult.destroy(); }
    assert.deepEqual(await fs.readFile(wideSource), wideBytes);
    console.log("PASS XLSX wide mode preserves visible print area on landscape A3 and keeps workbook bytes");
  }
} finally {
  console.log("ARTIFACTS", dir);
  await app.close();
}
