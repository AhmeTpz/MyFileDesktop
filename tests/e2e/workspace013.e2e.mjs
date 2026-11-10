import { _electron as electron } from "playwright";
import fs from "node:fs/promises";
import path from "node:path";
import assert from "node:assert/strict";
import { PDFDocument } from "pdf-lib";
const base = path.resolve("."),
  exeMode = process.argv.includes("--exe");
await fs.mkdir(".cxp-e2e", { recursive: true });
const root = await fs.mkdtemp(path.resolve(".cxp-e2e/workspace013-")),
  home = path.join(root, "home");
await fs.mkdir(home);
const app = await electron.launch({
  ...(exeMode
    ? {
        executablePath: path.join(base, "release/win-unpacked/MyFileDesktop.exe"),
        args: [],
      }
    : { args: [base] }),
  env: { ...process.env, CXP_TEST_HOME: home },
  timeout: 60000,
});
const passed = [];
const pass = (s) => {
  console.log("PASS", s);
  passed.push(s);
};
let page;
try {
  page = await app.firstWindow();
  await page.setViewportSize({ width: 1400, height: 950 });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("dialog", (d) => d.accept());
  await page
    .locator("#startMenu .start-places button")
    .filter({ hasText: /^(Components|Bileşenler)$/ })
    .waitFor({ state: "attached", timeout: 60000 });
  const api = (method, args = []) =>
    page.evaluate(
      ({ method, args }) => window.convertorDesktop[method](...args),
      { method, args },
    );
  const state = () => api("state");
  await page
    .locator("#desktop")
    .click({ button: "right", position: { x: 600, y: 200 } });
  await page.locator('[data-action="new-folder"]').click();
  const newFolder = page.locator(".workspace-name-prompt");
  await newFolder.locator("input").fill("Belgeler");
  await newFolder.getByRole("button", { name: "Oluştur" }).click();
  await page.locator('#files .file[title="Belgeler"]').waitFor();
  let s = await state();
  const folder = s.entries.find((e) => e.kind === "folder");
  assert.ok(folder);
  pass("XP New Folder works in Electron without unsupported browser prompt");
  const sourceFiles = ["sample.png", "note.txt", "document.pdf"].map((f) =>
    path.join(base, "tests/fixtures", f),
  );
  const fixture = await PDFDocument.create();
  fixture.addPage([300, 200]).drawText("Page 1");
  fixture.addPage([300, 200]).drawText("Page 2");
  sourceFiles[2] = path.join(root, "document.pdf");
  await fs.writeFile(sourceFiles[2], await fixture.save());
  await app.evaluate(({ dialog }, files) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: files });
  }, sourceFiles);
  await page.click("#upload");
  for (let i = 0; i < 100; i++) {
    s = await state();
    if (s.entries.length === 4) break;
    await new Promise((r) => setTimeout(r, 100));
  }
  const image = s.entries.find((e) => e.name === "sample.png"),
    txt = s.entries.find((e) => e.name === "note.txt"),
    pdf = s.entries.find((e) => e.name === "document.pdf");
  const choose = async (name) => {
    const d = page.locator(
      ".workspace-modal:not(.workspace-name-prompt) .workspace-dialog",
    );
    await d.waitFor();
    assert.equal(await d.locator("select").inputValue(), "");
    await d.locator("input").fill(name);
    await d.locator("select").selectOption(folder.id);
    await d.getByRole("button", { name: "Kaydet", exact: true }).click();
    await d.waitFor({ state: "detached" });
  };
  const waitEntry = async (name) => {
    for (let i = 0; i < 120; i++) {
      const e = (await state()).entries.find((e) => e.name === name);
      if (e) return e;
      await new Promise((r) => setTimeout(r, 100));
    }
    throw Error("Çıktı bulunamadı: " + name);
  };
  const close = async (selector) => {
    const w = page
      .locator(".xp-window")
      .filter({ has: page.locator(selector) });
    await w.locator('.xp-window-controls [aria-label="Kapat"]').click();
    await page.locator(selector).waitFor({ state: "detached" });
  };
  await page.locator(`#files .file[data-id="${txt.id}"]`).dblclick();
  const notepad = page.locator(".xp-notepad");
  await notepad.waitFor();
  const area = notepad.locator("textarea");
  await area.fill("Yeni Türkçe metin: çığ, ŞİİR.");
  await area.press("Control+s");
  for (let i = 0; i < 100; i++) {
    if (
      (await state()).entries.find((e) => e.id === txt.id).revision !==
      txt.revision
    )
      break;
    await new Promise((r) => setTimeout(r, 50));
  }
  assert.equal((await state()).entries.length, 4);
  assert.equal(
    await api("readText", [txt.id]),
    "Yeni Türkçe metin: çığ, ŞİİR.",
  );
  await area.press("Control+Shift+s");
  await choose("Metin kopyası.txt");
  assert.equal((await waitEntry("Metin kopyası.txt")).parentId, folder.id);
  await close(".xp-notepad");
  pass("Notepad Save keeps identity; Save As targets chosen folder");
  await page
    .locator(`#files .file[data-id="${image.id}"]`)
    .click({ button: "right" });
  await page.locator('[data-action="image-paint"]').click();
  await page.locator("#btnQuickSave").waitFor();
  await page.locator("#btnQuickSave").click();
  await page.locator("#saveFilename").fill("Paint kopyası");
  await page.locator("#saveFormat").selectOption("png");
  await page.locator("#btnConfirmSave").click();
  await choose("Paint kopyası.png");
  assert.equal((await waitEntry("Paint kopyası.png")).parentId, folder.id);
  await close(".xp-paint-studio");
  pass("Paint copy uses common folder selector");
  await app.evaluate(({ dialog }, file) => {
    dialog.showOpenDialog = async () => ({
      canceled: false,
      filePaths: [file],
    });
  }, sourceFiles[0]);
  await page.click("#upload");
  await page.locator('#files .file[title="sample (1).png"]').waitFor();
  await page.locator('#files .file[title="sample.png"]').click();
  await page
    .locator('#files .file[title="sample (1).png"]')
    .click({ modifiers: ["Control"] });
  await page
    .locator('#files .file[title="sample.png"]')
    .click({ button: "right" });
  await page.locator('[data-action="collage-create"]').click();
  await page.locator("#btnSaveCollage").click();
  const d = page.locator(".workspace-dialog");
  await d.waitFor();
  const ext = (await d.locator("input").inputValue()).split(".").pop();
  await choose("Kolaj kopyası." + ext);
  assert.equal((await waitEntry("Kolaj kopyası." + ext)).parentId, folder.id);
  await close(".xp-collage-studio");
  pass("Collage output uses common folder selector");
  await page.locator(`#files .file[data-id="${pdf.id}"]`).dblclick();
  await page.locator('.pdf-pro').waitFor();
  const pdfWindow = page
    .locator(".xp-window")
    .filter({ has: page.locator('.pdf-pro') });
  await pdfWindow.getByRole("button", { name: "Kaydet", exact: true }).click();
  for (let i = 0; i < 120; i++) {
    if (
      (await state()).entries.find((e) => e.id === pdf.id).revision !==
      pdf.revision
    )
      break;
    await new Promise((r) => setTimeout(r, 50));
  }
  const updated = (await state()).entries.find((e) => e.id === pdf.id);
  assert.notEqual(updated.revision, pdf.revision);
  await pdfWindow.getByText("PDF kaydedildi.", { exact: true }).waitFor();
  await pdfWindow.getByRole("menuitem", { name: "Dosya", exact: true }).click();
  await pdfWindow.locator('[data-act="save"]').click();
  await choose("PDF kopyası.pdf");
  const savedPdf = await waitEntry("PDF kopyası.pdf");
  assert.equal(savedPdf.parentId, folder.id);
  const bytes = await page.evaluate(
    async (id) =>
      Array.from(
        new Uint8Array(
          await (await fetch(`cxp://app/asset/${id}`)).arrayBuffer(),
        ),
      ),
    savedPdf.id,
  );
  const original = await PDFDocument.load(await fs.readFile(sourceFiles[2])),
    copy = await PDFDocument.load(Uint8Array.from(bytes));
  assert.equal(copy.getPageCount(), original.getPageCount());
  await pdfWindow.locator('.xp-window-controls [aria-label="Kapat"]').click();
  pass("PDF same-record Save and folder Save As preserve page count");
  await page
    .locator(`#files .file[data-id="${image.id}"]`)
    .click({ button: "right" });
  await page.locator('[data-action="pdf-create"]').click();
  await page.locator(".conversion-panel form button[type=submit]").click();
  await choose("Görsel PDF.pdf");
  assert.equal((await waitEntry("Görsel PDF.pdf")).parentId, folder.id);
  await close(".conversion-panel");
  pass("Image to PDF output uses common folder selector");
  const destination = path.join(root, "Dışarı");
  await fs.mkdir(destination);
  await app.evaluate(({ dialog }, dest) => {
    dialog.showOpenDialog = async () => ({
      canceled: false,
      filePaths: [dest],
    });
  }, destination);
  await page.locator(`#files .file[data-id="${folder.id}"]`).click();
  await page.locator("#transfer-export").click();
  await page.locator(".workspace-modal").waitFor({ state: "detached" });
  for (let i = 0; i < 100; i++) {
    try {
      await fs.access(path.join(destination, "Belgeler", "PDF kopyası.pdf"));
      break;
    } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  assert.equal(
    (await fs.readdir(path.join(destination, "Belgeler"))).length,
    5,
  );
  pass("tray exports selected virtual folder with internal hierarchy");
  await page.locator(`#files .file[data-id="${folder.id}"]`).dblclick();
  await page.locator(".workspace-browser .file").first().waitFor();
  await page.locator(".workspace-browser .file").first().click();
  await page.keyboard.press("Control+a");
  assert.equal(
    await page.locator(".workspace-browser .file.selected").count(),
    5,
  );
  assert.equal(await page.locator("#files .file.selected").count(), 0);
  pass("Ctrl+A is scoped to active folder view");
  await page
    .locator(
      '.xp-window:has(.workspace-browser) .xp-window-controls [aria-label="Küçült"]',
    )
    .click();
  const from = await page
      .locator(`#files .file[data-id="${pdf.id}"]`)
      .boundingBox(),
    to = await page
      .locator(`#files .file[data-id="${folder.id}"]`)
      .boundingBox();
  await page.mouse.move(from.x + from.width / 2, from.y + 20);
  await page.mouse.down();
  await page.mouse.move(to.x + to.width / 2, to.y + 20, { steps: 15 });
  await page.mouse.up();
  for (let i = 0; i < 100; i++) {
    if (
      (await state()).entries.find((e) => e.id === pdf.id).parentId ===
      folder.id
    )
      break;
    await new Promise((r) => setTimeout(r, 50));
  }
  assert.equal(
    (await state()).entries.find((e) => e.id === pdf.id).parentId,
    folder.id,
  );
  pass("pointer drag moves file into folder without changing identity");
  assert.deepEqual(errors, []);
  await page.screenshot({ path: path.join(root, "workspace013.png") });
  await fs.mkdir("docs/audit-2026-11-06", { recursive: true });
  await fs.writeFile(
    `docs/audit-2026-11-06/workspace013-${exeMode ? "exe" : "dev"}.json`,
    JSON.stringify({ version: JSON.parse(await fs.readFile("package.json","utf8")).version, passed }, null, 2),
  );
} catch (e) {
  console.error("QA artifacts", root);
  if (page)
    await page
      .screenshot({ path: path.join(root, "failure.png") })
      .catch(() => {});
  throw e;
} finally {
  await app.close();
}
