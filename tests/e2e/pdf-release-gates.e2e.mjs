import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { createCanvas } from "@napi-rs/canvas";
import { PDFDocument } from "pdf-lib";
import { _electron } from "playwright";

await fs.mkdir(".cxp-e2e", { recursive: true });
const dir = await fs.mkdtemp(path.resolve(".cxp-e2e/pdf-release-gates-"));
const scansPath = path.join(dir, "300 benzersiz tarama.pdf");
const digest = async (file) =>
  createHash("sha256")
    .update(await fs.readFile(file))
    .digest("hex");

const scans = await PDFDocument.create();
const count = 300;
const tile = createCanvas(1320, 1830);
const paint = tile.getContext("2d");
const scanColor = (index) => [
  48 + (index % 5) * 40,
  64 + (index % 3) * 49,
  135,
];
for (let i = 1; i <= count; i++) {
  paint.fillStyle = "#f7f4ee";
  paint.fillRect(0, 0, tile.width, tile.height);
  paint.fillStyle = `rgb(${scanColor(i).join(",")})`;
  paint.fillRect(0, 0, tile.width, 180);
  paint.fillStyle = "#222";
  paint.font = "52px sans-serif";
  paint.fillText(`SYNTHETIC SCAN / ${i} OF ${count}`, 100, 270);
  paint.font = "27px sans-serif";
  for (let line = 0; line < 42; line++) {
    const id = ((i + 17) * (line + 11) * 7919) % 1_000_000;
    paint.fillText(
      `Local archive fixture ${i}-${line}: Item ${id}, page and content control.`,
      105,
      340 + line * 31,
    );
  }
  const image = await scans.embedJpg(tile.toBuffer("image/jpeg", 82));
  scans
    .addPage([595, 825])
    .drawImage(image, { x: 0, y: 0, width: 595, height: 825 });
}
await fs.writeFile(scansPath, await scans.save());
const scansHash = await digest(scansPath);
console.log(
  "SCAN FIXTURE",
  count,
  "distinct raster pages,",
  (await fs.stat(scansPath)).size,
  "bytes",
);

const executablePath = process.argv[2] && path.resolve(process.argv[2]);
const app = await _electron.launch({
  ...(executablePath
    ? { executablePath, args: [] }
    : { args: [path.resolve(".")] }),
  env: { ...process.env, CXP_TEST_HOME: path.join(dir, "home") },
  timeout: 60000,
});
try {
  const page = await app.firstWindow();
  await page
    .locator("#startMenu .start-places button")
    .filter({ hasText: /^(Components|Bileşenler)$/ })
    .waitFor({ state: "attached" });
  const editor = page.locator(".xp-window.active .pdf-pro");
  const choose = (file) =>
    app.evaluate(({ dialog }, selected) => {
      dialog.showOpenDialog = async () => ({
        canceled: false,
        filePaths: [selected],
      });
    }, file);
  const menu = async (group, item) => {
    await editor.getByRole("menuitem", { name: group, exact: true }).click();
    await editor.getByRole("menuitem", { name: item, exact: true }).click();
  };
  const upload = async (file) => {
    await choose(file);
    await page.click("#upload");
    await page
      .locator("#files .file")
      .filter({ hasText: path.basename(file) })
      .dblclick();
    await editor.locator(".pdf-page-card").first().waitFor({ timeout: 90000 });
  };
  const rendererMemory = () =>
    app.evaluate(({ app }) =>
      app
        .getAppMetrics()
        .filter((process) => process.type === "Tab")
        .reduce(
          (sum, process) =>
            sum +
            (process.memory?.privateBytes ??
              process.memory?.workingSetSize ??
              0),
          0,
        ),
    );
  await upload(scansPath);
  const jump = editor.getByLabel("Sayfaya git");
  async function go(index) {
    await jump.fill(String(index));
    await jump.press("Tab");
    await editor.getByText(new RegExp(`Sayfa ${index} / ${count}`)).waitFor();
    await page.waitForFunction(
      (color) => {
        const canvas = document.querySelector(
          ".xp-window.active #pdfMainCanvas",
        );
        if (!canvas || canvas.width < 100) return false;
        const pixel = canvas
          .getContext("2d")
          .getImageData(canvas.width * 0.1, canvas.height * 0.05, 1, 1).data;
        return color.every((value, i) => Math.abs(pixel[i] - value) < 12);
      },
      scanColor(index),
      { timeout: 15000 },
    );
  }
  await go(2);
  const initial = await rendererMemory();
  assert.ok(initial > 0, "renderer memory metric unavailable");
  let peak = initial;
  for (let index = 3; index <= count; index += 5) {
    await go(index);
    if (index % 25 === 3) peak = Math.max(peak, await rendererMemory());
  }
  await go(count);
  peak = Math.max(peak, await rendererMemory());
  const memoryGrowthMiB = Math.round((peak - initial) / 1024);
  console.log("SCAN RENDERER MEMORY", {
    baselineMiB: Math.round(initial / 1024),
    peakMiB: Math.round(peak / 1024),
    memoryGrowthMiB,
  });
  assert.ok(
    memoryGrowthMiB < 480,
    `Renderer retained ${memoryGrowthMiB} MiB while navigating scans`,
  );
  console.log(
    "PASS 300-page independent scan file renders late pages without accumulating every raster",
  );

  await menu("Görünüm", "Tek sayfa / sürekli kaydırma");
  await go(150);
  await menu("Görünüm", "Gerçek boyut (%100)");
  await go(151);
  const surface = editor.locator("#pdfMainCanvas");
  const rect = await surface.boundingBox();
  const viewport = await editor.locator("#pdfViewport").boundingBox();
  const x = viewport.x + viewport.width / 2;
  const y = viewport.y + viewport.height / 2;
  const width = await surface.evaluate((canvas) =>
    parseFloat(canvas.style.width),
  );
  await page.mouse.move(x, y);
  await page.keyboard.down("Control");
  await page.mouse.wheel(0, -120);
  await page.keyboard.up("Control");
  await page.waitForFunction((w) => {
    const canvas = document.querySelector(".xp-window.active #pdfMainCanvas");
    return parseFloat(canvas?.style.width) > w;
  }, width);
  const after = await surface.boundingBox();
  const scale = after.width / rect.width;
  assert.ok(
    Math.abs(after.y + (y - rect.y) * scale - y) < 6,
    "continuous zoom lost the PDF point under the pointer",
  );
  const mainCanvases = await editor
    .locator(".pdf-main-canvas")
    .evaluateAll(
      (canvases) => canvases.filter((canvas) => canvas.width > 100).length,
    );
  assert.ok(
    mainCanvases <= 6,
    `Continuous view kept ${mainCanvases} full-size page buffers`,
  );
  console.log(
    "PASS continuous zoom anchors the same document point and draws only nearby scan pages",
  );

  const dbPath = path.join(dir, "home", "workspace.json");
  const scanRecord = async () =>
    JSON.parse(await fs.readFile(dbPath, "utf8")).entries.find(
      (entry) => entry.name === path.basename(scansPath),
    );
  const initialRecord = await scanRecord();
  await menu("Görünüm", "Tek sayfa / sürekli kaydırma");
  await go(count);
  await menu("Sayfalar", "Sağa döndür");
  await editor.locator(".xp-pdf-toolbar [data-act=overwrite]").click();
  await editor
    .getByText("PDF kaydedildi.", { exact: true })
    .waitFor({ timeout: 180000 });
  const saved = await scanRecord();
  assert.equal(saved.id, initialRecord.id);
  const reopened = await PDFDocument.load(await fs.readFile(saved.path));
  assert.equal(reopened.getPageCount(), count);
  assert.equal(reopened.getPage(0).getRotation().angle, 0);
  assert.equal(reopened.getPage(count - 1).getRotation().angle, 90);
  assert.equal(await digest(scansPath), scansHash);
  console.log(
    "PASS edited 115 MB PDF saves with all 300 pages and unchanged original",
  );
} finally {
  console.log("ARTIFACTS", dir);
  await app.close();
}
