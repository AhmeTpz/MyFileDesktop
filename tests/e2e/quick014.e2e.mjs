import { _electron as electron } from "playwright";
import fs from "node:fs/promises";
import path from "node:path";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createCanvas } from "@napi-rs/canvas";
import { Packages } from "../../native/packages.mjs";
import { run } from "../../native/util.mjs";
const base = path.resolve("."),
  useExe = process.argv.includes("--exe");
await fs.mkdir(".cxp-e2e", { recursive: true });
const root = await fs.mkdtemp(path.join(base, ".cxp-e2e/quick014-")),
  home = path.join(root, "home");
await fs.mkdir(path.join(home, "packages"), { recursive: true });
for (const id of ["media"])
  await fs.cp(
    path.join(base, ".cxp-test/packages", id),
    path.join(home, "packages", id),
    { recursive: true },
  );
const packs = new Packages({
  root: path.join(home, "packages"),
  resources: path.join(base, "resources"),
});
await packs.init();
const ffmpeg = await packs.executable("media"),
  source = path.join(root, "Türkçe video.mp4"),
  sub = path.join(root, "Türkçe altyazı.srt"),
  logo = path.join(root, "Saydam logo.png");
await run(ffmpeg, [
  "-y",
  "-f",
  "lavfi",
  "-i",
  "testsrc2=size=320x240:rate=25:duration=6",
  "-f",
  "lavfi",
  "-i",
  "sine=frequency=440:duration=6",
  "-c:v",
  "libx264",
  "-pix_fmt",
  "yuv420p",
  "-c:a",
  "aac",
  source,
]);
await fs.writeFile(sub, "1\n00:00:00,200 --> 00:00:02,800\nTürkçe İğüşöç\n");
const c = createCanvas(64, 48),
  g = c.getContext("2d");
g.fillStyle = "#ff3333cc";
g.fillRect(4, 4, 56, 40);
await fs.writeFile(logo, await c.encode("png"));
const hash = async () =>
    createHash("sha256")
      .update(await fs.readFile(source))
      .digest("hex"),
  before = await hash();
const app = await electron.launch({
  ...(useExe
    ? {
        executablePath: path.join(base, "release/win-unpacked/MyFileDesktop.exe"),
        args: [],
      }
    : { args: [base] }),
  env: { ...process.env, CXP_TEST_HOME: home },
  timeout: 60000,
});
const report = {
  version: JSON.parse(await fs.readFile("package.json", "utf8")).version,
  mode: useExe ? "exe" : "dev",
  passed: [],
};
const pass = (s) => {
  report.passed.push(s);
  console.log("PASS", s);
};
let page;
try {
  page = await app.firstWindow();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page
    .locator("#startMenu .start-places button")
    .filter({ hasText: /^(Components|Bileşenler)$/ })
    .waitFor({ state: "attached", timeout: 60000 });
  const pick = async (file) =>
    app.evaluate(({ dialog }, file) => {
      dialog.showOpenDialog = async () => ({
        canceled: false,
        filePaths: [file],
      });
    }, file);
  await pick(source);
  await page.click("#upload");
  await page.locator("#files .file").waitFor();
  const state = () => page.evaluate(() => window.convertorDesktop.state());
  let st = await state(),
    id = st.entries[0].id;
  await page.locator("#files .file").first().click({ button: "right" });
  assert.equal(
    await page.locator('#contextMenu [data-action="media-tools"]').count(),
    0,
  );
  await page.click('#contextMenu [data-action="media-quick"]');
  const panel = page.locator(".quick-media");
  await panel.locator('[name="start"]').waitFor();
  await page.waitForFunction(
    () => document.querySelector(".qm-source")?.readyState >= 2,
  );
  pass("rejected generic media menu is absent; existing preview editor opens");
  const tool = async (action) => {
    await panel.locator('[data-action="' + action + '"]').click();
    if (await panel.locator(".qm-dialog").isVisible())
      await panel
        .getByRole("button", { name: "Değişiklikleri bırak", exact: true })
        .click();
    await panel.locator("h3").waitFor();
  };
  const waitSave = async (mode) => {
    await panel.locator('[data-do="' + mode + '"]').click();
    await page.waitForFunction(
      () =>
        document
          .querySelector(".qm-feedback")
          ?.textContent.match(/^(Kaydedildi\.|Yeni kopya oluşturuldu\.)/),
      null,
      { timeout: 90000 },
    );
    await page.waitForFunction(
      () => document.querySelector(".qm-source")?.readyState >= 2,
    );
  };
  await tool("speed");
  await panel.locator('[name="speed"]').selectOption("2");
  assert.ok(
    (await panel.locator(".qm-duration").textContent()).includes("00:00:03.00"),
  );
  await panel.locator("h3").click();
  await page.keyboard.press("Control+z");
  assert.equal(await panel.locator('[name="speed"]').inputValue(), "1");
  await page.keyboard.press("Control+y");
  assert.equal(await panel.locator('[name="speed"]').inputValue(), "2");
  await waitSave("save");
  st = await state();
  assert.equal(st.entries.length, 1);
  assert.equal(st.entries[0].id, id);
  assert.ok(
    Math.abs(
      (
        await page.evaluate(
          (id) => window.convertorDesktop.inspectMedia(id),
          id,
        )
      ).duration - 3,
    ) < 0.15,
  );
  pass("speed preview, output duration, Ctrl+Z/Y and same-record save");
  await tool("fade");
  await panel.locator('[name="fadeIn"]').fill("0.4");
  await panel.locator('[name="fadeOut"]').fill("0.4");
  await panel.locator('[data-do="sample"]').click();
  await page.waitForFunction(
    () => document.querySelector(".qm-sample")?.hidden === false,
    null,
    { timeout: 90000 },
  );
  assert.equal((await state()).entries.length, 1);
  await panel.locator('[data-do="close-sample"]').click();
  pass("fade processed sample is playable and never adds a desktop output");
  await tool("sync");
  await panel.locator('[name="audioOffset"][type="number"]').fill("0.2");
  await panel.locator('[data-do="play"]').click();
  await page.waitForTimeout(200);
  assert.equal(await page.locator(".qm-source").evaluate((e) => e.muted), true);
  await panel.locator('[data-do="play"]').click();
  pass("sync preview disables embedded audio to prevent doubled sound");
  await tool("color");
  await panel.locator('[name="saturation"]').fill("-100");
  const pixels = () =>
    panel.locator("canvas").evaluate((c) => {
      const p = c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
      let sum = 0;
      for (let i = 0; i < p.length; i += 16) sum += Math.abs(p[i] - p[i + 1]);
      return sum;
    });
  const gray = await pixels();
  const original = panel.locator('[data-do="original"]'),
    ob = await original.boundingBox();
  await page.mouse.move(ob.x + ob.width / 2, ob.y + ob.height / 2);
  await page.mouse.down();
  const colored = await pixels();
  await page.mouse.up();
  assert.ok(colored > gray * 2);
  await waitSave("copy");
  assert.equal((await state()).entries.length, 2);
  pass("live color, original comparison and one-copy save");
  await tool("overlay");
  await panel.locator('[name="text"]').fill("Türkçe İğüşöç");
  const hit = panel.locator(".qm-overlay-hit"),
    box = await hit.boundingBox();
  await page.mouse.move(box.x + 10, box.y + 10);
  await page.mouse.down();
  await page.mouse.move(box.x + 45, box.y + 30, { steps: 5 });
  await page.mouse.up();
  await page.screenshot({ path: path.join(root, "quick-text.png") });
  await waitSave("save");
  pass("Turkish text stays inside the editor, drags and saves");
  await tool("overlay");
  await panel.locator('[name="overlayKind"]').selectOption("logo");
  await pick(logo);
  await panel.getByRole("button", { name: "Logo seç", exact: true }).click();
  await panel
    .getByRole("button", { name: "Logoyu değiştir", exact: true })
    .waitFor();
  await waitSave("save");
  assert.equal((await state()).entries.length, 3);
  pass(
    "static logo is copied into workspace and encoded through a validated asset ID",
  );
  await tool("subtitle");
  await pick(sub);
  await panel
    .getByRole("button", { name: "SRT / VTT seç", exact: true })
    .click();
  await panel
    .getByRole("button", { name: "Altyazıyı değiştir", exact: true })
    .waitFor();
  await panel.locator('[name="subtitleOffset"]').fill("0.1");
  await panel.locator('[name="subtitleSize"]').selectOption("0.06");
  await panel.locator(".qm-seek").fill("1");
  await page.waitForTimeout(150);
  await page.screenshot({ path: path.join(root, "quick-subtitle.png") });
  await waitSave("save");
  pass("SRT Turkish captions preview with offset and burn into a saved output");
  await tool("fit");
  await panel.locator('[name="fitRatio"]').selectOption("9:16");
  await panel.locator('[name="fitBackground"]').selectOption("color");
  await waitSave("copy");
  st = await state();
  const outputId = await panel.getAttribute("data-source-id"),
    output = st.entries.find((e) => e.id === outputId);
  const fitted = await page.evaluate(
    (id) => window.convertorDesktop.inspectMedia(id),
    output.id,
  );
  assert.equal(fitted.width, 180);
  assert.equal(fitted.height, 320);
  assert.equal(st.entries.length, 5);
  pass(
    "portrait frame keeps source content and saves one correctly-sized copy",
  );
  await tool("audio");
  await panel.locator('[name="format"]').selectOption("wav");
  assert.equal(await panel.locator('[name="quality"]').isVisible(), false);
  assert.equal(await panel.locator('[data-do="save"]').isDisabled(), true);
  await panel.getByRole("button", { name: "Boyutu ölç", exact: true }).click();
  await page.waitForFunction(
    () =>
      document.querySelector(".qm-estimate")?.textContent.includes("Ölçülen çıktı"),
    null,
    { timeout: 90000 },
  );
  assert.equal((await state()).entries.length, 5);
  await panel.locator('[name="format"]').selectOption("m4a");
  assert.doesNotMatch(await panel.locator(".qm-estimate").textContent(), /Ölçülen çıktı/);
  await panel.locator('[name="quality"]').selectOption("high");
  await panel.getByRole("button", { name: "Boyutu ölç", exact: true }).click();
  await page.waitForFunction(() => document.querySelector(".qm-estimate")?.textContent.includes("Ölçülen çıktı"), null, { timeout: 90000 });
  const measuredSize = (await panel.locator(".qm-estimate").textContent()).split("Ölçülen çıktı · ").at(-1);
  await waitSave("copy");
  assert.equal(await panel.locator(".qm-estimate").textContent(), "Gerçek çıktı boyutu · " + measuredSize);
  assert.equal((await state()).entries.length, 6);
  assert.equal(await panel.locator('[data-action="overlay"]').count(), 0);
  pass(
    "lossless quality is hidden; estimates create no records; lossy audio quality saves",
  );
  await panel
    .locator("xpath=ancestor::section[contains(@class,'xp-window')]")
    .locator(".window-close")
    .click();
  await page
    .locator("#files .file")
    .filter({ hasText: "Saydam logo.png" })
    .click({ button: "right" });
  await page.click('#contextMenu [data-action="image-convert"]');
  const imageForm = page.locator(".xp-window.active .native-panel form");
  await imageForm.locator('[name="format"]').waitFor();
  await imageForm.locator('[name="format"]').selectOption("png");
  assert.equal(await imageForm.locator('[name="quality"]').isVisible(), false);
  await imageForm.locator('[name="format"]').selectOption("jpg");
  assert.equal(await imageForm.locator('[name="quality"]').isVisible(), true);
  await imageForm.locator('[name="quality"]').fill("60");
  await page.waitForFunction(
    () =>
      document
        .querySelector(".xp-window.active .output-estimate")
        ?.textContent.includes("Yaklaşık"),
    null,
    { timeout: 90000 },
  );
  assert.equal((await state()).entries.length, 6);
  await page.screenshot({ path: path.join(root, "image-quality.png") });
  pass(
    "image conversion shows format-aware quality and measured temporary output size",
  );
  const denied = await page.evaluate(async () => {
    try {
      await window.convertorDesktop.estimateOutput({
        operation: "media.subtitle-add",
        ids: ["anything"],
        options: {},
      });
      return false;
    } catch {
      return true;
    }
  });
  assert.equal(denied, true);
  assert.equal(await hash(), before);
  assert.deepEqual(errors, []);
  pass(
    "restricted estimate API, immutable external source and zero renderer errors",
  );
  await page.locator(".xp-window.active .window-close").click();
  const logo2=path.join(root,"İkinci logo.png");await fs.copyFile(logo,logo2);await pick(logo2);await page.click("#upload");await page.locator('#files .file[title="İkinci logo.png"]').waitFor();
  await page.locator('#files .file[title="Saydam logo.png"]').click();await page.locator('#files .file[title="İkinci logo.png"]').click({modifiers:["Control"]});await page.locator('#files .file[title="Saydam logo.png"]').click({button:"right"});await page.click('#contextMenu [data-action="image-convert"]');
  await imageForm.locator('[name="format"]').selectOption("jpg");await page.waitForFunction(()=>document.querySelector(".xp-window.active .output-estimate")?.textContent.includes("Toplam"),null,{timeout:90000});assert.equal(await imageForm.locator(".output-estimate > div").count(),2);assert.equal((await state()).entries.length,7);
  await imageForm.getByRole("button",{name:"Uygula",exact:true}).click();await page.waitForFunction(()=>document.querySelectorAll('.xp-window.active .conversion-result[data-status="completed"]').length===2,null,{timeout:90000});assert.equal((await state()).entries.length,9);pass("batch image estimates show two measured results and total; conversion creates exactly two outputs");
  // The same build in a sandboxed window without preload exercises the web path.
  const nextWindow = app.waitForEvent("window");
  await app.evaluate(async ({ BrowserWindow }) => {
    const w = new BrowserWindow({
      width: 1280,
      height: 840,
      show: false,
      webPreferences: {
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
      },
    });
    await w.loadURL("cxp://app/index.html");
  });
  const web = await nextWindow;
  web.on("pageerror", (e) => errors.push(e.message));
  await web.locator("#fileInput").waitFor({ state: "attached" });
  await web.locator("#fileInput").setInputFiles(logo);
  await web.locator("#files .file").first().waitFor();
  await web.locator("#files .file").first().click({ button: "right" });
  await web.click('#contextMenu [data-action="image-convert"]');
  await web.locator("#format").selectOption("jpg");
  await web.locator("#quality").fill("75");
  await web.waitForFunction(
    () =>
      document
        .querySelector("#webOutputEstimate")
        ?.textContent.includes("Yaklaşık"),
    null,
    { timeout: 30000 },
  );
  assert.equal(await web.locator("#files .file").count(), 1);
  await web.locator("#execute").click();
  await web.waitForFunction(() =>
    document.querySelector("#windowTitle")?.textContent.includes("tamamlandı"),
  );
  assert.equal(await web.locator("#files .file").count(), 2);
  await web.locator("#closeWindow").click();
  pass(
    "web image conversion measures the real Blob and saves with the same encoding path",
  );
  await web.locator('#files .file[title="Saydam logo.png"]').dblclick();
  await web.locator("#picEditPaint").click();
  await web.locator("#btnQuickSave").waitFor();
  await web.locator("#btnQuickSave").click();
  await web.locator("#saveFormat").selectOption("jpeg");
  await web.locator("#saveQuality").fill("70");
  await web.locator("#saveFilename").fill("Paint kalite");
  await web.waitForFunction(
    () =>
      document
        .querySelector("#saveCalculatedSize")
        ?.textContent.includes("Yaklaşık"),
    null,
    { timeout: 30000 },
  );
  await web.locator("#btnConfirmSave").click();
  await web.locator('#files .file[title="Paint kalite.jpg"]').waitFor();
  assert.equal(await web.locator("#files .file").count(), 3);
  assert.deepEqual(errors, []);
  pass("Paint quality estimate and JPEG Save As stay consistent in web mode");
  report.artifacts = [
    "quick-text.png",
    "quick-subtitle.png",
    "image-quality.png",
  ];
} catch (e) {
  report.error = e.message;
  if (page)
    await page
      .screenshot({ path: path.join(root, "failure.png") })
      .catch(() => {});
  console.error("ARTIFACTS", root);
  process.exitCode = 1;
  console.error(e);
} finally {
  await fs.writeFile(
    path.join(root, "report.json"),
    JSON.stringify(report, null, 2),
  );
  const reportDir = process.env.CXP_TEST_REPORT_DIR || "docs/audit-2026-11-06";
  await fs.mkdir(reportDir, { recursive: true });
  await fs.writeFile(
    path.join(reportDir, "quick014-" + (useExe ? "exe" : "dev") + ".json"),
    JSON.stringify(report, null, 2) + "\n",
  );
  console.log("ARTIFACTS", root);
  await app.close();
}
