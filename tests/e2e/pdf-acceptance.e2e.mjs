import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { createCanvas } from "@napi-rs/canvas";
import { PDFDocument } from "pdf-lib";
import { _electron } from "playwright";

await fs.mkdir(".cxp-e2e", { recursive: true });
const dir = await fs.mkdtemp(path.resolve(".cxp-e2e/pdf-acceptance-"));
const fixture = path.join(dir, "Tablo.pdf");
const original = await PDFDocument.create();
const first = original.addPage([360, 420]);
for (const [index, [left, right]] of [["Kod", "Tutar"], ["001", "21,5"], ["002", "30,5"]].entries()) {
  const y = 350 - index * 36;
  first.drawText(left, { x: 38, y, size: 16 });
  first.drawText(right, { x: 205, y, size: 16 });
}
first.drawText("NOT PART OF THE TABLE", { x: 35, y: 170 });
const originalBytes = Buffer.from(await original.save());
await fs.writeFile(fixture, originalBytes);

const photoCanvas = createCanvas(850, 460), paint = photoCanvas.getContext("2d");
paint.fillStyle = "#1d2d47";
paint.fillRect(0, 0, 850, 460);
paint.fillStyle = "#e5e5f2";
paint.beginPath();
paint.moveTo(24, 17);
paint.lineTo(823, 43);
paint.lineTo(828, 438);
paint.lineTo(22, 424);
paint.closePath();
paint.fill();
paint.font = "38px sans-serif";
paint.fillStyle = "#202020";
paint.fillText("LEFT SCAN", 140, 200);
paint.fillText("RIGHT SCAN", 490, 200);
const scan = path.join(dir, "Çift tarama.png");
await fs.writeFile(scan, photoCanvas.toBuffer("image/png"));

const executablePath = process.argv[2] && path.resolve(process.argv[2]);
const app = await _electron.launch({
  ...(executablePath ? { executablePath, args: [] } : { args: [path.resolve(".")] }),
  env: { ...process.env, CXP_TEST_HOME: path.join(dir, "home") },
  timeout: 60000,
});
try {
  const page = await app.firstWindow();
  await page.locator("#startMenu .start-places button")
    .filter({ hasText: /^(Components|Bileşenler)$/ })
    .waitFor({ state: "attached" });
  const editor = page.locator(".xp-window.active .pdf-pro");
  const cards = editor.locator(".pdf-page-card");
  const choose = (file) => app.evaluate(({ dialog }, selected) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [selected] });
  }, file);
  const menu = async (group, item) => {
    await editor.getByRole("menuitem", { name: group, exact: true }).click();
    await editor.getByRole("menuitem", { name: item, exact: true }).click();
  };
  const open = (name) => page.locator("#files .file").filter({ hasText: name }).dblclick();
  const minimize = () => page.locator('.xp-window.active .xp-window-controls [aria-label="Küçült"]').click();
  const read = (name) => page.evaluate(async (filename) => {
    const entry = (await window.convertorDesktop.state()).entries.find((item) => item.name === filename);
    if (!entry) throw Error("Output missing: " + filename);
    return [...new Uint8Array(await (await fetch(entry.url)).arrayBuffer())];
  }, name).then((data) => Buffer.from(data));
  await choose(fixture);
  await page.click("#upload");
  await open("Tablo.pdf");
  await cards.first().waitFor();
  await choose(scan);
  await menu("Sayfalar", "Fotoğrafı düzelt ve ekle");
  const scanning = editor.getByRole("dialog", { name: "Taramayı düzelt" });
  await scanning.getByRole("button", { name: "Tarama köşesi 1" }).press("ArrowRight");
  await scanning.getByLabel("Yan yana iki sayfayı ayır").check();
  await scanning.getByRole("button", { name: "Taramayı önizle" }).click();
  await editor.getByText(/Çift tarama\.png · 2 sayfa/).waitFor();
  await editor.getByRole("button", { name: "Seçili sayfaları ekle" }).click();
  assert.equal(await cards.count(), 3);
  await editor.locator(".xp-pdf-toolbar [data-act=overwrite]").click();
  await editor.getByText("PDF kaydedildi.", { exact: true }).waitFor();
  assert.equal((await PDFDocument.load(await read("Tablo.pdf"))).getPageCount(), 3);
  console.log("PASS scan corner correction and two-page import produce the expected document");

  await menu("Dosya", "Parolalı kopya");
  const protection = editor.getByRole("dialog", { name: "Parolalı PDF kopyası" });
  await protection.getByLabel(/^Sayfalar/).selectOption("all");
  await protection.getByLabel("Açma parolası").fill("YerelTest-15");
  await protection.getByRole("button", { name: "Çıktı oluştur" }).click();
  await editor.getByText(/1 çıktı hazır/).waitFor();
  await assert.rejects(() => read("Tablo-protect.pdf").then((bytes) => PDFDocument.load(bytes)), /encrypted/i);
  assert.doesNotMatch(await fs.readFile(path.join(dir, "home", "jobs.json"), "utf8"), /YerelTest-15/);
  await minimize();
  await open("Tablo-protect.pdf");
  const unlock = editor.getByRole("dialog", { name: "Belge parolası" });
  await unlock.getByLabel("Parola").fill("YerelTest-15");
  await unlock.getByRole("button", { name: "Aç", exact: true }).click();
  await cards.first().waitFor();
  assert.equal(await cards.count(), 3);
  assert.deepEqual(await fs.readFile(fixture), originalBytes);
  console.log("PASS password-protected copy reopens with its password and source remains identical");

  const largePath = path.join(dir, "120 sayfalı tarama.pdf");
  const large = await PDFDocument.create();
  const image = await large.embedPng(photoCanvas.toBuffer("image/png"));
  for (let i = 0; i < 120; i++) large.addPage([450, 380]).drawImage(image, { x: 10, y: 20, width: 430, height: 330 });
  await fs.writeFile(largePath, await large.save());
  await choose(largePath);
  await minimize();
  await page.click("#upload");
  await open("120 sayfalı tarama.pdf");
  await cards.first().waitFor();
  assert.equal(await cards.count(), 120);
  const jump = editor.getByLabel("Sayfaya git");
  await jump.fill("120");
  await jump.press("Tab");
  await editor.getByText(/Sayfa 120 \/ 120/).waitFor();
  await page.waitForFunction(() => {
    const canvas = document.querySelector(".xp-window.active #pdfMainCanvas");
    return canvas?.style.width && canvas.getContext("2d").getImageData(30, 40, 1, 1).data[3] > 0;
  });
  console.log("PASS 120 scanned-page workspace opens and renders the final page on demand");
} finally {
  console.log("ARTIFACTS", dir);
  await app.close();
}
