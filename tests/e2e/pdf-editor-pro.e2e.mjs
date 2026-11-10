import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import { _electron } from "playwright";
import { PDFDocument } from "pdf-lib";
import { Document, Packer, Paragraph } from "docx";
import { createCanvas, GlobalFonts } from "@napi-rs/canvas";
import { readPDF } from "../../native/core-engines.mjs";
import { renderPdfPage } from "../../native/pdf-editor.mjs";

await fs.mkdir(".cxp-e2e", { recursive: true });
const dir = await fs.mkdtemp(path.resolve(".cxp-e2e/pdf-pro-"));
const root = path.resolve(".");
const source = path.join(dir, "Kaynak.pdf");
const extra = path.join(dir, "Eklenecek.pdf");
for (const [file, labels] of [
  [source, ["ORIGINAL ONE", "ORIGINAL TWO", "ORIGINAL THREE"]],
  [extra, ["IMPORTED ONE", "IMPORTED TWO"]],
]) {
  const doc = await PDFDocument.create();
  for (const label of labels)
    doc.addPage([420, 540]).drawText(label, { x: 35, y: 470 });
  await fs.writeFile(file, await doc.save());
}
const digest = async (file) =>
  createHash("sha256")
    .update(await fs.readFile(file))
    .digest("hex");
const before = await digest(source);
const exe = process.argv[2];
const home = path.join(dir, "home");
const packs = process.env.CXP_PDF_ENGINE_FIXTURES;
const officeArchive = process.env.CXP_PDF_OFFICE_ARCHIVE;
if (packs && !officeArchive) {
  await fs.mkdir(path.join(home, "packages"), { recursive: true });
  await fs.symlink(path.resolve(packs, "office"), path.join(home, "packages", "office"), process.platform === "win32" ? "junction" : "dir");
}
const app = await _electron.launch({
  ...(exe ? { executablePath: path.resolve(exe), args: [] } : { args: [root] }),
  env: { ...process.env, CXP_TEST_HOME: home },
  timeout: 60000,
});
try {
  await app.evaluate(({ session }) => {
    session.defaultSession.webRequest.onBeforeRequest(
      { urls: ["http://*/*", "https://*/*"] },
      (_details, callback) => callback({ cancel: true }),
    );
  });
  const page = await app.firstWindow();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page
    .locator("#startMenu .start-places button")
    .filter({ hasText: /^(Components|Bileşenler)$/ })
    .waitFor({ state: "attached" });
  if (officeArchive) {
    const officeStatus = () => page.evaluate(async () =>
      (await window.convertorDesktop.state()).packages.find((item) => item.id === "office").installed,
    );
    assert.equal(await officeStatus(), false);
    await app.evaluate(({ dialog }, file) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] });
    }, officeArchive);
    await page.evaluate(() => window.convertorDesktop.importPackage("office"));
    assert.equal(await officeStatus(), true);
    console.log("PASS first Office package installation verifies the local MSI in a fresh profile");
  }
  await app.evaluate(({ dialog }, file) => {
    dialog.showOpenDialog = async () => ({
      canceled: false,
      filePaths: [file],
    });
  }, source);
  await page.click("#upload");
  await page.locator("#files .file").first().dblclick();
  const editor = page.locator(".pdf-pro");
  const cards = editor.locator(".pdf-page-card");
  const viewport = editor.locator("#pdfViewport");
  await cards.first().waitFor();
  assert.equal(await cards.count(), 3);
  await page.waitForFunction(
    () => document.querySelector(".pdf-main-canvas")?.style.width,
  );
  const beforeZoom = await editor.locator("#pdfZoomLevel").textContent();
  await viewport.hover();
  await page.keyboard.down("Control");
  await page.mouse.wheel(0, -170);
  await page.keyboard.up("Control");
  await page.waitForFunction(
    (level) => document.querySelector("#pdfZoomLevel").textContent !== level,
    beforeZoom,
  );
  await cards.first().click();
  await cards.last().click({ modifiers: ["Shift"] });
  assert.equal(await editor.locator(".pdf-page-card.selected").count(), 3);
  await cards.nth(1).click({ modifiers: ["Control"] });
  assert.equal(await editor.locator(".pdf-page-card.selected").count(), 2);

  await page.evaluate(() => {
    const input = document.createElement("input");
    input.type = "file";
    input.id = "pdf-e2e-import";
    input.hidden = true;
    document.body.append(input);
  });
  await page.locator("#pdf-e2e-import").setInputFiles(extra);
  await cards.nth(2).evaluate((card) => {
    const transfer = new DataTransfer();
    transfer.items.add(document.querySelector("#pdf-e2e-import").files[0]);
    const rect = card.getBoundingClientRect();
    const options = {
      bubbles: true,
      cancelable: true,
      dataTransfer: transfer,
      clientX: rect.left + 10,
      clientY: rect.top + 4,
    };
    card.dispatchEvent(new DragEvent("dragover", options));
    if (!card.classList.contains("drop-before"))
      throw Error("Sayfa bırakma işareti görünmedi.");
    card.dispatchEvent(new DragEvent("drop", options));
  });
  await editor.getByRole("button", { name: "Seçili sayfaları ekle" }).click();
  await page.waitForFunction(
    () => document.querySelectorAll(".pdf-pro .pdf-page-card").length === 5,
  );
  const order = () =>
    cards.evaluateAll((items) => items.map((item) => item.dataset.pageId));
  const originalOrder = await order();
  await cards.nth(2).dragTo(cards.first(), { targetPosition: { x: 10, y: 4 } });
  assert.deepEqual(await order(), [
    ...originalOrder.slice(2, 4),
    ...originalOrder.slice(0, 2),
    originalOrder[4],
  ]);
  await page.keyboard.press("Control+z");
  assert.deepEqual(await order(), originalOrder);
  await page.keyboard.press("Control+y");
  await page.keyboard.press("Control+z");
  await cards.nth(2).click();
  await editor.locator(".xp-pdf-toolbar [data-act=rotate]").click();
  await editor.getByRole("menuitem", { name: "Ekle", exact: true }).click();
  await editor
    .getByRole("menuitem", { name: "Yazı ekle", exact: true })
    .click();
  await editor.locator(".pdf-dialog textarea").fill("Türkçe İğüş");
  await editor.getByRole("button", { name: "Yerleştir" }).click();
  await editor.locator(".pdf-surface").click({ position: { x: 65, y: 72 } });
  await editor.locator(".pdf-added-item").waitFor();
  await page.keyboard.press("Control+s");
  const state = () => page.evaluate(() => window.convertorDesktop.state());
  let stored;
  for (let i = 0; i < 90; i++) {
    stored = (await state()).entries.find(
      (item) => item.name === "Kaynak.pdf" && item.output,
    );
    if (stored) break;
    await page.waitForTimeout(150);
  }
  assert.ok(stored, await editor.locator("#pdfStatusDirty").textContent());
  const saved = path.join(dir, "saved.pdf");
  const bytes = await page.evaluate(
    async (url) => [...new Uint8Array(await (await fetch(url)).arrayBuffer())],
    stored.url,
  );
  await fs.writeFile(saved, Buffer.from(bytes));
  const reopened = await readPDF(saved);
  try {
    assert.equal(reopened.numPages, 5);
    const output = [];
    for (let i = 1; i <= reopened.numPages; i++) {
      const pdfPage = await reopened.getPage(i);
      output.push(
        (await pdfPage.getTextContent()).items
          .map((item) => item.str)
          .join(" "),
      );
    }
    assert.match(output[0], /ORIGINAL ONE/);
    assert.match(output[1], /ORIGINAL TWO/);
    assert.match(output[2], /IMPORTED ONE/);
    assert.match(output[2], /Türkçe İğüş/);
    assert.match(output[3], /IMPORTED TWO/);
    assert.match(output[4], /ORIGINAL THREE/);
    assert.equal((await reopened.getPage(3)).rotate, 90);
  } finally {
    await reopened.destroy();
  }
  assert.equal(await digest(source), before);
  await editor.getByText("PDF kaydedildi.", { exact: true }).waitFor();
  await page
    .locator(".xp-window")
    .filter({ has: editor })
    .getByRole("button", { name: "Kapat" })
    .click();
  await page
    .locator("#files .file")
    .filter({ hasText: "Kaynak.pdf" })
    .dblclick();
  await cards.nth(2).click();
  await editor
    .locator(".pdf-added-item")
    .filter({ hasText: "Türkçe İğüş" })
    .waitFor();
  await editor.getByRole("menuitem", { name: "Dönüştür", exact: true }).click();
  await editor
    .getByRole("menuitem", { name: "PDF sıkıştır", exact: true })
    .click();
  await editor.getByLabel("Hedef boyut (isteğe bağlı)").fill("1");
  await editor.getByRole("button", { name: "Boyutu ölç ve önizle" }).click();
  const comparison = editor.getByRole("dialog", {
    name: "PDF çıktısını önizle",
  });
  await comparison.getByText(/Gerçek boyut/).waitFor();
  await comparison.locator(".pdf-compare canvas").last().waitFor();
  const candidate = (await state()).jobs
    .filter((job) => job.preview && job.operation === "pdf.edit")
    .at(-1);
  assert.ok(candidate?.previewSize > 0);
  const readBytes = (url) =>
    page.evaluate(
      async (target) => [
        ...new Uint8Array(await (await fetch(target)).arrayBuffer()),
      ],
      url,
    );
  const measured = await readBytes(candidate.previewURL);
  assert.equal(measured.length, candidate.previewSize);
  await comparison
    .getByRole("button", { name: "Önizlenen dosyayı kaydet" })
    .click();
  let compressed;
  for (let i = 0; i < 90; i++) {
    compressed = (await state()).entries.find((item) =>
      item.name.endsWith("-sikistirilmis.pdf"),
    );
    if (compressed) break;
    await page.waitForTimeout(150);
  }
  assert.ok(compressed, await editor.locator("#pdfStatusDirty").textContent());
  assert.deepEqual(await readBytes(compressed.url), measured);
  if (packs) {
    await editor.getByText("Önizlenen PDF kaydedildi.", { exact: true }).waitFor();
    const ocrPackage = (await state()).packages.find((item) => item.id === "ocr");
    assert.equal(ocrPackage.installed, false);
    const ocrFixture = path.resolve(packs, "ocr", ocrPackage.version, ocrPackage.entry);
    await app.evaluate(({ dialog }, file) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] });
    }, ocrFixture);
    let online = process.env.CXP_PDF_OCR_ONLINE === "1";
    if (online) {
      try {
        await page.evaluate(() => window.convertorDesktop.installPackage("ocr"));
      } catch (error) {
        online = false;
        console.log("ONLINE OCR download unavailable; continuing with the verified local package:", error.message);
      }
    }
    if (!online) await page.evaluate(() => window.convertorDesktop.importPackage("ocr"));
    assert.equal((await state()).packages.find((item) => item.id === "ocr").installed, true);
    console.log(`PASS first OCR package installation verifies ${online ? "downloaded" : "local"} language files in a fresh profile`);
    await app.evaluate(() => {
      globalThis.fetch = async () => { throw Error("Native network disabled for the PDF acceptance run."); };
    });

    const scan = path.join(dir, "Tarama.pdf");
    const mixed = await PDFDocument.create();
    mixed.addPage([425, 210]).drawText("EXISTING CONTENT");
    GlobalFonts.registerFromPath(path.resolve("resources/fonts/NotoSans-Regular.ttf"), "Fixture Noto");
    const canvas = createCanvas(850, 420), ctx = canvas.getContext("2d");
    ctx.fillStyle = "white";
    ctx.fillRect(0, 0, 850, 420);
    ctx.fillStyle = "black";
    ctx.font = "48px Fixture Noto";
    ctx.fillText("İSTANBUL BELGESİ", 50, 100);
    ctx.fillText("Türkçe çalışma örneği 12345", 50, 205);
    const raster = await mixed.embedPng(canvas.toBuffer("image/png"));
    mixed.addPage([425, 210]).drawImage(raster, { x: 0, y: 0, width: 425, height: 210 });
    await fs.writeFile(scan, await mixed.save());
    await app.evaluate(({ dialog }, file) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] });
    }, scan);
    await page.locator('.xp-window:has(.pdf-pro) .xp-window-controls [aria-label="Küçült"]').click();
    await page.click("#upload");
    await page.locator("#files .file").filter({ hasText: "Tarama.pdf" }).click({ button: "right" });
    await page.locator("[data-action=ocr-read]").click();
    const ocrEditor = page.locator(".xp-window.active .pdf-pro");
    await ocrEditor.getByRole("dialog", { name: "Metni tanı (OCR)" }).getByRole("button", { name: "Çıktı oluştur" }).click();
    let searchable;
    for (let i = 0; i < 520; i++) {
      searchable = (await state()).entries.find((item) => item.name === "Tarama-ocr.pdf");
      if (searchable) break;
      await page.waitForTimeout(180);
    }
    assert.ok(searchable, await ocrEditor.locator("#pdfStatusDirty").textContent());
    const result = path.join(dir, "searchable.pdf");
    await fs.writeFile(result, Buffer.from(await readBytes(searchable.url)));
    const opened = await readPDF(result);
    try {
      const text = async (i) => (await (await opened.getPage(i)).getTextContent()).items.map((item) => item.str).join(" ");
      assert.match(await text(1), /EXISTING CONTENT/);
      assert.match(await text(2), /İSTANBUL.*12345/);
    } finally { await opened.destroy(); }
    console.log("PASS installed local components produce searchable Turkish PDF in the editor");

    const image = path.join(dir, "Fotoğraf.png");
    const office = path.join(dir, "Dilekçe.docx");
    await fs.writeFile(image, canvas.toBuffer("image/png"));
    await fs.writeFile(office, await Packer.toBuffer(new Document({ sections: [{
      children: [new Paragraph("OFFICE INSERTION CONTROL")],
    }] })));
    const scanBefore = await digest(scan);
    const importInput = page.locator("#pdf-e2e-import");
    await importInput.evaluate((input) => { input.multiple = true; });
    await importInput.setInputFiles([image, office]);
    const scanCards = ocrEditor.locator(".pdf-page-card");
    await scanCards.nth(1).evaluate((card) => {
      const transfer = new DataTransfer();
      for (const file of document.querySelector("#pdf-e2e-import").files) transfer.items.add(file);
      const rect = card.getBoundingClientRect();
      card.dispatchEvent(new DragEvent("drop", {
        bubbles: true,
        cancelable: true,
        dataTransfer: transfer,
        clientX: rect.left + 10,
        clientY: rect.top + 4,
      }));
    });
    const insert = ocrEditor.getByRole("dialog", { name: "Sayfaları içe al" });
    await insert.getByText(/Dilekçe\.docx · 1 sayfa/).waitFor({ timeout: 95000 });
    await insert.getByText(/Fotoğraf\.png · 1 sayfa/).waitFor();
    await insert.getByRole("button", { name: "Seçili sayfaları ekle" }).click();
    assert.equal(await scanCards.count(), 4);
    await ocrEditor.locator(".xp-pdf-toolbar [data-act=overwrite]").click();
    const structure = ocrEditor.getByRole("dialog", { name: "Belge yapısı değişecek" });
    await structure.getByText(/erişilebilirlik etiketlerini/).waitFor();
    await structure.getByRole("button", { name: "Kopya olarak devam et" }).click();
    await ocrEditor.getByText("PDF kopyası kaydedildi.", { exact: true }).waitFor();
    const combined = (await state()).entries.find((item) => item.name === "Tarama-duzenlendi.pdf" && item.output);
    assert.ok(combined);
    const combinedPath = path.join(dir, "combined.pdf");
    await fs.writeFile(combinedPath, Buffer.from(await readBytes(combined.url)));
    const combinedPdf = await readPDF(combinedPath);
    try {
      assert.equal(combinedPdf.numPages, 4);
      const text = async (i) => (await (await combinedPdf.getPage(i)).getTextContent()).items.map((item) => item.str).join(" ");
      assert.match(await text(1), /EXISTING CONTENT/);
      assert.equal(await text(2), "");
      assert.match(await text(3), /OFFICE INSERTION CONTROL/);
      assert.equal(await text(4), "");
    } finally { await combinedPdf.destroy(); }
    assert.equal(await digest(scan), scanBefore);
    console.log("PASS mixed image and Office insertion preserves page order and source PDF");
  }

  const workflow = page.locator(".xp-window.active .pdf-pro");
  const convertMenu = workflow.getByRole("menuitem", { name: "Dönüştür", exact: true });
  const startCommand = async (name) => {
    await convertMenu.click();
    await workflow.getByRole("menuitem", { name, exact: true }).click();
  };
  const chooseFiles = (filePaths) => app.evaluate(({ dialog }, paths) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: paths });
  }, filePaths);
  const submission = path.join(dir, "Gönderim eki.pdf");
  await fs.copyFile(extra, submission);
  await chooseFiles([submission]);
  await startCommand("Gönderime hazırla");
  const previousCount = await workflow.locator(".pdf-page-card").count();
  await workflow.getByRole("button", { name: "Seçili sayfaları ekle" }).click();
  assert.equal(await workflow.locator(".pdf-page-card").count(), previousCount + 2);
  await workflow.getByRole("button", { name: "Boyutu seç ve önizle" }).click();
  await workflow.getByLabel("Boyut birimi").selectOption("1000000");
  await workflow.getByLabel("Hedef boyut (isteğe bağlı)").fill("0.5");
  await workflow.getByRole("button", { name: "Boyutu ölç ve önizle" }).click();
  if (packs) await workflow.getByRole("button", { name: "Kopya olarak devam et" }).click();
  const submissionPreview = workflow.getByRole("dialog", { name: "PDF çıktısını önizle" });
  await submissionPreview.getByText(/Gerçek boyut/).waitFor();
  const pendingSubmission = (await state()).jobs.find((job) => job.operation === "pdf.edit" && job.preview && job.previewSize);
  assert.ok(pendingSubmission.previewSize > 500 && pendingSubmission.previewSize <= 500000);
  assert.ok(!pendingSubmission.warnings?.some((warning) => /hedef/i.test(warning)));
  await submissionPreview.getByRole("button", { name: "Önizlenen dosyayı kaydet" }).click();
  await workflow.getByText("Önizlenen PDF kaydedildi.", { exact: true }).waitFor();
  const submitted = (await state()).entries.find((item) => item.name.endsWith("-gonderim.pdf"));
  assert.ok(submitted);
  const verifiedSubmission = await PDFDocument.load(Buffer.from(await readBytes(submitted.url)));
  assert.equal(verifiedSubmission.getPageCount(), previousCount + 2);
  console.log("PASS submission adds pages and saves the verified candidate with MB input");

  const goodBatchFile = path.join(dir, "Toplu Sağlam.pdf");
  const badBatchFile = path.join(dir, "Toplu Bozuk.pdf");
  await fs.copyFile(extra, goodBatchFile);
  await fs.writeFile(badBatchFile, "%PDF-1.7\n%%EOF\n");
  await chooseFiles([goodBatchFile, badBatchFile]);
  await startCommand("PDF’leri toplu işle");
  const batchSettings = workflow.getByRole("dialog", { name: "PDF’leri toplu işle" });
  await batchSettings.getByLabel(/^İşlem/).selectOption("txt");
  await batchSettings.getByRole("button", { name: "Başlat" }).click();
  const batchResult = workflow.getByRole("dialog", { name: "Toplu PDF sonuçları" });
  await batchResult.getByText("Toplu Sağlam.pdf · Kaydedildi", { exact: true }).waitFor();
  assert.match(await batchResult.getByText(/Toplu Bozuk\.pdf · /).textContent(), /PDF|Invalid/);
  const batchSaved = (await state()).entries.filter((item) => item.name === "Toplu Sağlam-txt.txt");
  assert.equal(batchSaved.length, 1);
  assert.match(Buffer.from(await readBytes(batchSaved[0].url)).toString("utf8"), /IMPORTED ONE/);
  await batchResult.getByRole("button", { name: "Kapat", exact: true }).click();
  await startCommand("Başarısızları yeniden dene");
  await batchResult.getByText(/Toplu Bozuk\.pdf · /).waitFor();
  assert.equal(await batchResult.getByText(/Toplu Sağlam/).count(), 0);
  console.log("PASS batch reports a corrupt PDF and retries only the failed file");
  await batchResult.getByRole("button", { name: "Kapat", exact: true }).click();

  const formPath = path.join(dir, "Başvuru formu.pdf");
  const formDoc = await PDFDocument.create();
  const formPage = formDoc.addPage([350, 420]);
  formDoc.getForm().createTextField("Ad soyad").addToPage(formPage, { x: 24, y: 340, height: 30 });
  const dropdown = formDoc.getForm().createDropdown("İl");
  dropdown.addOptions(["Ankara", "Izmir"]);
  dropdown.addToPage(formPage, { x: 24, y: 295, height: 30 });
  const radio = formDoc.getForm().createRadioGroup("Onay");
  radio.addOptionToPage("Evet", formPage, { x: 24, y: 250, width: 18, height: 18 });
  radio.addOptionToPage("Hayir", formPage, { x: 60, y: 250, width: 18, height: 18 });
  await formDoc.attach(Buffer.from("Test eki"), "bilgi.txt", { mimeType: "text/plain" });
  await fs.writeFile(formPath, await formDoc.save());
  await chooseFiles([formPath]);
  await page.locator('.xp-window.active .xp-window-controls [aria-label="Küçült"]').click();
  await page.click("#upload");
  await page.locator("#files .file").filter({ hasText: "Başvuru formu.pdf" }).dblclick();
  await workflow.locator(".pdf-page-card").first().waitFor();
  await workflow.getByRole("menuitem", { name: "Dosya", exact: true }).click();
  await workflow.getByRole("menuitem", { name: "Belge bilgileri ve ekler" }).click();
  const info = workflow.getByRole("dialog", { name: "PDF belge bilgileri" });
  await info.waitFor({ timeout: 6000 }).catch(async () => {
    throw Error(await workflow.locator("#pdfStatusDirty").textContent());
  });
  await info.getByText("Ekler · 1", { exact: true }).waitFor();
  await info.getByText("bilgi.txt", { exact: true }).waitFor();
  await info.getByRole("button", { name: "Kapat", exact: true }).click();
  await workflow.getByRole("menuitem", { name: "Ekle", exact: true }).click();
  await workflow.getByRole("menuitem", { name: "Formu doldur", exact: true }).click();
  const form = workflow.getByRole("dialog", { name: "PDF formunu doldur" });
  await form.getByLabel("Ad soyad").fill("İlknur Şığ");
  await form.getByLabel(/^İl/).selectOption("Ankara");
  await form.getByLabel(/^Onay/).selectOption("Evet");
  await form.getByRole("button", { name: "Uygula", exact: true }).click();
  await app.evaluate(({ ipcMain }) => {
    const channel = "cxp:submit";
    const original = ipcMain._invokeHandlers.get(channel);
    ipcMain.removeHandler(channel);
    ipcMain.handle(channel, (event, request) => {
      ipcMain.removeHandler(channel);
      ipcMain.handle(channel, original);
      if (request.operation === "pdf.edit" && request.options.pdf.replace)
        throw Error("ENOSPC: no space left on device");
      return original(event, request);
    });
  });
  await workflow.locator(".xp-pdf-toolbar [data-act=overwrite]").click();
  const retry = workflow.getByRole("dialog", { name: "PDF işlemi tamamlanamadı" });
  await retry.getByText(/Diskte yeterli boş alan yok/).waitFor();
  assert.ok(!(await state()).entries.some((item) => item.name === "Başvuru formu.pdf" && item.output));
  await retry.getByRole("button", { name: "Yeniden dene", exact: true }).click();
  await workflow.getByText("PDF kaydedildi.", { exact: true }).waitFor();
  const storedForm = (await state()).entries.find((item) => item.name === "Başvuru formu.pdf" && item.output);
  assert.ok(storedForm);
  const reopenedForm = await PDFDocument.load(Buffer.from(await readBytes(storedForm.url)));
  assert.equal(reopenedForm.getForm().getTextField("Ad soyad").getText(), "İlknur Şığ");
  assert.deepEqual(reopenedForm.getForm().getDropdown("İl").getSelected(), ["Ankara"]);
  assert.equal(reopenedForm.getForm().getRadioGroup("Onay").getSelected(), "Evet");
  console.log("PASS document attachment inspection and editable Turkish form through the editor");

  await app.evaluate(({ BrowserWindow }) => {
    const contents = BrowserWindow.getAllWindows()[0].webContents;
    const original = contents.print;
    contents.print = (options, complete) => {
      globalThis.acceptancePrint = {
        options,
        finish() {
          contents.print = original;
          delete globalThis.acceptancePrint;
          complete(false, "Print job canceled");
        },
      };
    };
  });
  await workflow.getByRole("menuitem", { name: "Dosya", exact: true }).click();
  await workflow.getByRole("menuitem", { name: "Yazdır", exact: true }).click();
  await workflow.getByRole("button", { name: "Yazdırmaya hazırla" }).click();
  const printStack = page.locator(".pdf-print-stack canvas");
  await printStack.first().waitFor({ state: "attached" });
  assert.equal(await printStack.count(), 1);
  try {
    let options;
    for (let i = 0; i < 100 && !options; i++) {
      options = await app.evaluate(() => globalThis.acceptancePrint?.options);
      if (!options) await new Promise((resolve) => setTimeout(resolve, 50));
    }
    assert.deepEqual(options, {
      silent: false,
      printBackground: true,
      usePrinterDefaultPageSize: true,
    });
    const printed = await app.evaluate(async ({ BrowserWindow }) => {
      const pdf = await BrowserWindow.getAllWindows()[0].webContents.printToPDF({ printBackground: true });
      return pdf.toString("base64");
    });
    const printFile = path.join(dir, "printed-form.pdf");
    await fs.writeFile(printFile, Buffer.from(printed, "base64"));
    const printDocument = await readPDF(printFile);
    try {
      assert.equal(printDocument.numPages, 1);
      const { canvas } = await renderPdfPage(await printDocument.getPage(1), 72);
      const ctx = canvas.getContext("2d");
      const margin = ctx.getImageData(1, 1, 1, 1).data;
      assert.ok(margin[0] > 245 && margin[1] > 245 && margin[2] > 245, "Print margin must be white");
      const center = ctx.getImageData(32, 32, Math.floor(canvas.width / 2), Math.floor(canvas.height / 2)).data;
      assert.ok(center.some((value, index) => index % 4 !== 3 && value < 64), "Print must contain the document");
    } finally {
      await printDocument.destroy();
    }
  } finally {
    await app.evaluate(() => globalThis.acceptancePrint?.finish());
  }
  await page.locator(".pdf-print-stack").waitFor({ state: "detached" });
  await workflow.getByText("Yazdırma iptal edildi.", { exact: true }).waitFor();
  console.log("PASS print candidate stays until Windows callback, renders one page, and clears on cancel");

  const replacement = await PDFDocument.create();
  replacement.addPage().drawText("NEW REVISION MUST STAY");
  const replacementBytes = [...await replacement.save()];
  await page.evaluate(({ id, bytes }) =>
    window.convertorDesktop.overwriteEntry(id, new Uint8Array(bytes)),
    { id: storedForm.id, bytes: replacementBytes },
  );
  await workflow.locator(".xp-pdf-toolbar [data-act=overwrite]").click();
  await workflow.getByText(/Kaynak değişmiş/).waitFor();
  await page.locator('.xp-window.active .xp-window-controls [aria-label="Kapat"]').click();
  await page.locator("#files .file").filter({ hasText: "Başvuru formu.pdf" }).dblclick();
  await workflow.getByRole("button", { name: "Taslağı kopya olarak aç" }).click();
  await workflow.locator(".pdf-page-card").first().waitFor();
  await workflow.locator(".xp-pdf-toolbar [data-act=overwrite]").click();
  await workflow.getByText("PDF kopyası kaydedildi.", { exact: true }).waitFor();
  const versioned = await state();
  const currentForm = versioned.entries.find((item) => item.id === storedForm.id);
  const rescued = versioned.entries.find((item) => item.name === "Başvuru formu-duzenlendi.pdf");
  assert.deepEqual(await readBytes(currentForm.url), replacementBytes);
  const rescuedForm = await PDFDocument.load(Buffer.from(await readBytes(rescued.url)));
  assert.equal(rescuedForm.getForm().getTextField("Ad soyad").getText(), "İlknur Şığ");
  console.log("PASS source revision conflict keeps new bytes and recovers the old PDF draft as a copy");

  const applicationFiles = [];
  for (let i = 1; i <= 5; i++) {
    const file = path.join(dir, `Başvuru eki ${i}.${packs && i === 3 ? "docx" : "png"}`);
    if (packs && i === 3) {
      await fs.writeFile(file, await Packer.toBuffer(new Document({
        sections: [{ children: [new Paragraph("APPLICATION ATTACHMENT THREE")] }],
      })));
    } else {
      const canvas = createCanvas(320, 160), ctx = canvas.getContext("2d");
      ctx.fillStyle = `hsl(${i * 45} 50% 50%)`;
      ctx.fillRect(0, 0, 320, 160);
      await fs.writeFile(file, canvas.toBuffer("image/png"));
    }
    applicationFiles.push(file);
  }
  await chooseFiles(applicationFiles);
  await page.locator('.xp-window.active .xp-window-controls [aria-label="Küçült"]').click();
  await page.click("#upload");
  const attachments = page.locator("#files .file").filter({ hasText: /Başvuru eki \d/ });
  await attachments.last().waitFor();
  await attachments.first().click();
  for (let i = 1; i < 5; i++) await attachments.nth(i).click({ modifiers: ["Control"] });
  await attachments.first().click({ button: "right" });
  await page.locator("[data-action=pdf-submit-ready]").click();
  const application = page.getByRole("dialog", { name: "Gönderime hazırla", exact: true }).locator(".pdf-pro");
  await application.getByRole("dialog", { name: "Gönderim için fotoğraflar" }).getByRole("button", { name: "Devam et" }).click();
  await application.getByRole("button", { name: "Seçili sayfaları ekle" }).click({ timeout: 120000 });
  assert.equal(await application.locator(".pdf-page-card").count(), 5);
  await application.getByRole("button", { name: "Boyutu seç ve önizle" }).click();
  await application.getByRole("button", { name: "Boyutu ölç ve önizle" }).click();
  if (packs) await application.getByRole("button", { name: "Kopya olarak devam et" }).click();
  await application.getByRole("button", { name: "Önizlenen dosyayı kaydet" }).click();
  await application.getByText("Önizlenen PDF kaydedildi.", { exact: true }).waitFor();
  const handoff = (await state()).entries.find((item) => item.name === "Başvuru-gonderim.pdf");
  assert.ok(handoff?.output);
  const assembled = await PDFDocument.load(Buffer.from(await readBytes(handoff.url)));
  assert.equal(assembled.getPageCount(), 5);
  if (packs) {
    const output = path.join(dir, "application.pdf");
    await fs.writeFile(output, Buffer.from(await readBytes(handoff.url)));
    const doc = await readPDF(output);
    try {
      const text = (await (await doc.getPage(3)).getTextContent()).items.map((item) => item.str).join(" ");
      assert.match(text, /APPLICATION ATTACHMENT THREE/);
    } finally { await doc.destroy(); }
  }
  console.log("PASS five files start a submission without an initial PDF; original format records retained");

  assert.deepEqual(errors, []);
  console.log(
    "PASS PDF zoom, selection, external insertion, group history, same-ID save, and editable reopening",
  );
} finally {
  console.log("ARTIFACTS", dir);
  await app.close();
}
