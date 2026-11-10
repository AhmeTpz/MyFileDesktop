import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { Document, Packer, Paragraph } from "docx";
import Excel from "exceljs";
import { PDFDocument } from "pdf-lib";
import { _electron } from "playwright";
import { officeJob } from "../../native/extra-engines.mjs";

await fs.mkdir(".cxp-e2e", { recursive: true });
const dir = await fs.mkdtemp(path.resolve(".cxp-e2e/office-viewers-"));
const home = path.join(dir, "home");
const packs = process.env.CXP_PDF_ENGINE_FIXTURES;
const readyFixtures = process.env.CXP_OFFICE_VIEWER_FIXTURES;
if (packs) {
  await fs.mkdir(path.join(home, "packages"), { recursive: true });
  await fs.symlink(
    path.resolve(packs, "office"),
    path.join(home, "packages", "office"),
    process.platform === "win32" ? "junction" : "dir",
  );
}
const input = path.join(dir, "Çalışma kitabı.xlsx");
const workbook = new Excel.Workbook();
const sheet = workbook.addWorksheet("İlk sayfa");
sheet.getCell("A1").value = "001";
sheet.getCell("B1").value = 7;
sheet.getCell("B1").numFmt = "0000";
sheet.getCell("C1").value = { formula: "2+3", result: 5 };
sheet.getCell("D1").value = { formula: "1+2" };
sheet.getCell("E1").value = "HIDDEN COLUMN";
sheet.getColumn("E").hidden = true;
sheet.getCell("A3").value = "HIDDEN ROW";
sheet.getRow(3).hidden = true;
sheet.getCell("A51").value = "AFTER PAGE ONE";
sheet.getCell("R1").value = "AFTER FIRST COLUMNS";
sheet.pageSetup.printArea = "A$1:B$1";
workbook.addWorksheet("Özet").getCell("A1").value = "SECOND WORKSHEET";
const hidden = workbook.addWorksheet("Gizli");
hidden.state = "hidden";
hidden.getCell("A1").value = "HIDDEN WORKSHEET";
await workbook.xlsx.writeFile(input);
const originalBytes = await fs.readFile(input);

const malformed = path.join(dir, "Bozuk.xlsx");
await fs.writeFile(malformed, "not an Office file");
const docx = path.join(dir, "Belge.docx");
await fs.writeFile(
  docx,
  await Packer.toBuffer(
    new Document({
      sections: [
        { children: [new Paragraph("FIRST DOCUMENT PAGE")] },
        { children: [new Paragraph("SECOND DOCUMENT PAGE")] },
      ],
    }),
  ),
);

const exe = process.argv[2];
const app = await _electron.launch({
  ...(exe
    ? { executablePath: path.resolve(exe), args: [] }
    : { args: [path.resolve(".")] }),
  env: { ...process.env, CXP_TEST_HOME: home },
  timeout: 60000,
});
try {
  const page = await app.firstWindow();
  await page
    .locator("#startMenu .start-places button")
    .filter({ hasText: /^(Components|Bileşenler)$/ })
    .waitFor({ state: "attached" });
  await page.locator("#trayLang").click();
  await page.locator('#langMenu [data-lang="tr"]').click();
  const current = page.locator(".xp-window.active");
  const open = async (file) => {
    await app.evaluate(({ dialog }, selected) => {
      dialog.showOpenDialog = async () => ({
        canceled: false,
        filePaths: [selected],
      });
    }, file);
    await page.click("#upload");
    await page
      .locator("#files .file")
      .filter({ hasText: path.basename(file) })
      .dblclick();
  };
  const close = () =>
    current.locator('.xp-window-controls [aria-label="Kapat"]').click();
  await open(input);
  const grid = current.locator(".workbook-grid-view");
  await grid.getByText("0007", { exact: true }).waitFor({ timeout: 50000 });
  await current.screenshot({ path: path.join(dir, "workbook.png") });
  await grid.getByText("001", { exact: true }).click();
  const cell = current.getByRole("textbox", { name: "Hücre içeriği" });
  assert.equal(await cell.inputValue(), "001");
  assert.equal(await cell.getAttribute("readonly"), "");
  assert.equal(await grid.locator("td").filter({ hasText: /^5$/ }).count(), 1);
  assert.equal(
    await grid.getByTitle("Kaydedilmiş formül sonucu yok.").count(),
    1,
  );
  assert.equal(await grid.getByText(/HIDDEN/).count(), 0);
  assert.equal(await current.getByRole("tab", { name: "Gizli" }).count(), 0);
  await current.getByRole("button", { name: "↓ Satırlar" }).click();
  await grid.getByText("AFTER PAGE ONE").waitFor();
  await current.getByRole("spinbutton", { name: "Satıra git" }).fill("1");
  await current.getByRole("spinbutton", { name: "Satıra git" }).press("Tab");
  await current.getByRole("button", { name: "Sütunlar →" }).click();
  await grid.getByText("AFTER FIRST COLUMNS").waitFor();
  await current.getByRole("tab", { name: "Özet" }).click();
  await grid.getByText("SECOND WORKSHEET").waitFor();
  await close();
  assert.deepEqual(await fs.readFile(input), originalBytes);
  console.log(
    "PASS XLSX opens read-only, shows saved results, omits hidden data and navigates beyond print area",
  );

  await open(malformed);
  await current
    .getByText(/XLSX okunamadı|Çalışma kitabının hücreleri okunamadı/)
    .waitFor();
  await close();
  console.log(
    "PASS damaged XLSX shows an error without affecting other windows",
  );

  if (packs) {
    await open(docx);
    const preview = current.locator(".office-page-sheet .textLayer");
    await preview.getByText("FIRST DOCUMENT PAGE").waitFor({ timeout: 180000 });
    await current
      .getByRole("combobox", { name: "Yakınlaştırma" })
      .selectOption("width");
    await current.getByRole("button", { name: "Sonraki →" }).click();
    await preview.getByText("SECOND DOCUMENT PAGE").waitFor();
    await close();
    console.log("PASS DOCX has selectable text, zoom and page navigation");

    const versions = await fs.readdir(path.resolve(packs, "office"));
    const office = path.resolve(
      packs,
      "office",
      versions[0],
      "program",
      process.platform === "win32" ? "soffice.exe" : "soffice",
    );
    const slideSource = path.join(dir, "Sunum.pdf");
    const slides = await PDFDocument.create();
    for (const title of ["FIRST SLIDE", "SECOND SLIDE"])
      slides.addPage([720, 405]).drawText(title, { x: 45, y: 305, size: 27 });
    await fs.writeFile(slideSource, await slides.save());
    const fixtureOptions = { engines: { office } };
    const pptx = readyFixtures
      ? path.join(readyFixtures, "pptx", "office-output", "Sunum.pptx")
      : (await officeJob({
          ...fixtureOptions,
          dir: path.join(dir, "pptx"),
          inputs: [slideSource],
          options: {
            format: "pptx",
            filter: "Impress MS PowerPoint 2007 XML",
            inputFilter: "impress_pdf_import",
          },
        }))[0];
    await open(pptx);
    await preview.getByText("FIRST SLIDE").waitFor({ timeout: 180000 });
    await current.getByRole("spinbutton", { name: "Sayfaya git" }).fill("2");
    await current.getByRole("spinbutton", { name: "Sayfaya git" }).press("Tab");
    await preview.getByText("SECOND SLIDE").waitFor();
    assert.ok(await current.locator(".office-document-view").evaluate((view) => {
      const area = view.querySelector(".pdf-preview").getBoundingClientRect();
      return Math.abs(view.getBoundingClientRect().bottom - area.bottom) < 4;
    }), "The slide preview fills the available window height");
    await current.screenshot({ path: path.join(dir, "slide.png") });
    await close();
    console.log("PASS PPTX opens both slides in the read-only page viewer");

    for (const [format, filter] of [
      ["ods", "calc8"],
      ["xls", "MS Excel 97"],
    ]) {
      const legacy = readyFixtures
        ? path.join(readyFixtures, format, "office-output", "Çalışma kitabı." + format)
        : (await officeJob({
            ...fixtureOptions,
            dir: path.join(dir, format),
            inputs: [input],
            options: { format, filter },
          }))[0];
      await open(legacy);
      await grid.getByText("001", { exact: true }).waitFor({ timeout: 180000 });
      await current.getByRole("tab", { name: "Özet" }).click();
      await grid.getByText("SECOND WORKSHEET").waitFor();
      await close();
      console.log(
        "PASS " +
          format.toUpperCase() +
          " opens visible sheets in the read-only grid",
      );
    }
  }
  assert.equal(
    (await page.evaluate(() => window.convertorDesktop.state())).entries.filter(
      (e) => e.output,
    ).length,
    0,
  );
} finally {
  console.log("ARTIFACTS", dir);
  await app.close();
}
