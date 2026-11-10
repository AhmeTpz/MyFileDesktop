import { _electron as electron } from "playwright";
import fs from "node:fs/promises";
import path from "node:path";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { Packages } from "../../native/packages.mjs";
import { run } from "../../native/util.mjs";
const base = path.resolve("."),
  useExe = process.argv.includes("--exe");
await fs.mkdir(path.join(base, ".cxp-e2e"), { recursive: true });
const root = await fs.mkdtemp(path.join(base, ".cxp-e2e", "quick-")),
  home = path.join(root, "home");
await fs.mkdir(path.join(home, "packages"), { recursive: true });
await fs.cp(
  path.join(base, ".cxp-test/packages/media"),
  path.join(home, "packages/media"),
  { recursive: true },
);
const packs = new Packages({
  root: path.join(base, ".cxp-test/packages"),
  resources: path.join(base, "resources"),
});
await packs.init();
const source = path.join(root, "Türkçe video.mp4"),
  exe = await packs.executable("media");
await run(exe, [
  "-y",
  "-f",
  "lavfi",
  "-i",
  "testsrc2=size=320x240:rate=25:duration=4",
  "-f",
  "lavfi",
  "-i",
  "sine=frequency=440:duration=4",
  "-c:v",
  "libx264",
  "-pix_fmt",
  "yuv420p",
  "-c:a",
  "aac",
  source,
]);
const sha = async () =>
    createHash("sha256")
      .update(await fs.readFile(source))
      .digest("hex"),
  before = await sha();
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
const report = { version: JSON.parse(await fs.readFile('package.json','utf8')).version, mode: useExe ? "exe" : "dev", passed: [] };
const pass = (name) => {
  report.passed.push(name);
  console.log("PASS", name);
};
let page;
try {
  page = await app.firstWindow();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.waitForSelector("#upload");
  await page.locator("#startMenu .start-places button").filter({hasText:/^(Components|Bileşenler)$/}).waitFor({state:"attached",timeout:60000});
  await app.evaluate(({ dialog }, file) => {
    dialog.showOpenDialog = async () => ({
      canceled: false,
      filePaths: [file],
    });
  }, source);
  await page.click("#upload");
  await page.locator("#files .file").waitFor();
  const initial = await page.evaluate(() => window.convertorDesktop.state());
  const id = initial.entries[0].id;
  await page.locator("#files .file").click({ button: "right" });
  await page.click('#contextMenu [data-action="media-quick"]');
  const panel = page.locator(".quick-media");
  await panel.locator('[name="start"]').waitFor();
  await page.waitForFunction(
    () => document.querySelector(".qm-source")?.readyState >= 2,
  );
  assert.ok(
    await panel.locator("canvas").evaluate((c) => {
      const p = c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
      let sum = 0;
      for (let i = 0; i < p.length; i += 16) sum += p[i];
      return sum > 0;
    }),
  );
  pass("right-click opens quick editor with decoded video preview");
  await panel.locator('[name="start"]').fill("1");
  await panel.locator('[name="end"]').fill("3");
  await panel.locator('[data-action="crop"]').click();
  assert.equal(await panel.locator(".qm-dialog").isVisible(), true);
  await panel
    .locator(".qm-dialog")
    .getByRole("button", { name: "Düzenlemeye dön" })
    .click();
  assert.equal(await panel.locator('[name="start"]').inputValue(), "1");
  pass("switching tools protects unsaved settings");
  await panel.locator("h3").click();
  await page.keyboard.press("Control+s");
  await page.waitForFunction(
    () =>
      document
        .querySelector(".qm-feedback")
        ?.textContent.startsWith("Kaydedildi."),
    null,
    { timeout: 60000 },
  );
  let state = await page.evaluate(() => window.convertorDesktop.state());
  assert.equal(state.entries.length, 1);
  assert.equal(state.entries[0].id, id);
  assert.equal(state.entries[0].name, "Türkçe video.mp4");
  let info = await page.evaluate(
    (id) => window.convertorDesktop.inspectMedia(id),
    id,
  );
  assert.ok(Math.abs(info.duration - 2) < 0.15);
  pass("Ctrl+S replaces same workspace entry and preserves source");
  await page.waitForFunction(
    () => document.querySelector(".qm-source")?.readyState >= 2,
  );
  assert.equal(
    (await panel.locator(".qm-time").textContent()).trim(),
    "00:00:00.00",
  );
  assert.equal(await panel.locator(".qm-seek").inputValue(), "0");
  await panel.locator('[data-action="crop"]').click();
  await panel.getByText("Hassas ölçü", { exact: true }).click();
  await panel.locator('[name="width"]').fill("160");
  await panel.locator('[name="outputName"]').fill("Kadraj kopyası");
  await page.screenshot({ path: path.join(root, "quick-crop.png") });
  await panel.locator('[data-do="copy"]').click();
  await page.waitForFunction(
    () =>
      document
        .querySelector(".qm-feedback")
        ?.textContent.startsWith("Yeni kopya oluşturuldu."),
    null,
    { timeout: 60000 },
  );
  state = await page.evaluate(() => window.convertorDesktop.state());
  assert.equal(state.entries.length, 2);
  const cropped = state.entries.find((e) => e.id !== id);
  assert.equal(cropped.name, "Kadraj kopyası.mp4");
  info = await page.evaluate(
    (id) => window.convertorDesktop.inspectMedia(id),
    cropped.id,
  );
  assert.equal(info.width, 160);
  assert.equal(info.height, 240);
  pass("Save As creates one app copy with previewed crop dimensions");
  await panel.locator('[data-action="audio"]').click();
  assert.equal(await panel.locator('[data-do="save"]').isDisabled(), true);
  await panel.locator('[name="outputName"]').fill("Ses kopyası");
  await panel.locator('[data-do="copy"]').click();
  await page.waitForFunction(
    () =>
      document
        .querySelector(".qm-feedback")
        ?.textContent.startsWith("Yeni kopya oluşturuldu."),
    null,
    { timeout: 60000 },
  );
  state = await page.evaluate(() => window.convertorDesktop.state());
  assert.equal(state.entries.length, 3);
  assert.equal(await panel.locator('[data-action="crop"]').count(), 0);
  pass("extension change requires copy and audio hides video-only tools");
  await panel.locator('[data-do="sample"]').click();
  await page.waitForFunction(
    () => document.querySelector(".qm-sample")?.hidden === false,
    null,
    { timeout: 60000 },
  );
  state = await page.evaluate(() => window.convertorDesktop.state());
  assert.equal(state.entries.length, 3);
  await panel.locator('[data-do="close-sample"]').click();
  pass("processed sample stays temporary and creates no desktop icon");
  await panel.locator('[data-do="proxy"]').evaluate((b) => b.click());
  await page.waitForFunction(
    () =>
      document
        .querySelector(".qm-feedback")
        ?.textContent.startsWith("Uyumlu önizleme hazır"),
    null,
    { timeout: 60000 },
  );
  state = await page.evaluate(() => window.convertorDesktop.state());
  assert.equal(state.entries.length, 3);
  pass("native compatible preview is temporary");
  const exportPath = path.join(root, "export.mp3");
  await app.evaluate(({ dialog }, filePath) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath });
  }, exportPath);
  await panel.locator('[data-do="export"]').click();
  await page.waitForTimeout(500);
  assert.ok((await fs.stat(exportPath)).size > 100);
  pass("Export writes a separate file only on request");
  await panel.locator(".qm-name").click();
  await page.keyboard.press("Control+s");
  await page.waitForFunction(
    () =>
      document
        .querySelector(".qm-feedback")
        ?.textContent.startsWith("Kaydedildi."),
    null,
    { timeout: 60000 },
  );
  const latest = await page.evaluate(() => window.convertorDesktop.state());
  assert.equal(latest.entries.length, 3);
  await panel
    .locator("xpath=ancestor::section[contains(@class,'xp-window')]")
    .locator(".window-close")
    .click();
  await page.locator("#files .file").first().dblclick();
  await page.locator("#btnOpenQuick").click();
  await panel.locator('[name="start"]').waitFor();
  pass("media player opens quick editor for its current file");
  await panel.locator('[data-action="crop"]').click();
  await page.waitForFunction(
    () => document.querySelector(".qm-source")?.readyState >= 2,
  );
  const handle = await panel.locator('.qm-crop [data-edge="se"]').boundingBox();
  const area = await panel.locator(".qm-crop").boundingBox();
  await page.mouse.move(
    handle.x + handle.width / 2,
    handle.y + handle.height / 2,
  );
  await page.mouse.down();
  await page.mouse.move(handle.x - area.width / 4, handle.y - area.height / 4, {
    steps: 8,
  });
  await page.mouse.up();
  assert.ok(Number(await panel.locator('[name="width"]').inputValue()) < 300);
  pass("crop frame resizes with pointer dragging");
  await panel.locator('[data-do="reset"]').click();
  await panel.locator('[data-action="trim"]').click();
  await panel.locator('[name="cutMode"]').selectOption("remove");
  await panel.locator('[name="start"]').fill("0.4");
  await panel.locator('[name="end"]').fill("1.2");
  await panel.locator('[data-do="save"]').click();
  await page.waitForFunction(
    () =>
      document
        .querySelector(".qm-feedback")
        ?.textContent.startsWith("Kaydedildi."),
    null,
    { timeout: 60000 },
  );
  const remaining = await page.evaluate(
    (id) => window.convertorDesktop.inspectMedia(id),
    id,
  );
  assert.ok(Math.abs(remaining.duration - 1.2) < 0.15);
  const sourceUrl = await page.locator("#mpVideo").getAttribute("src");
  assert.ok(sourceUrl.includes(encodeURIComponent(remaining.revision)));
  pass("remove-selection saves correct duration and refreshes an open player");
  await panel.locator('[data-action="compress"]').click();
  await panel.locator('[name="outputWidth"]').fill("1920");
  await panel.locator("summary").filter({ hasText: "Gelişmiş" }).click();
  await panel.locator('[name="fps"]').fill("120");
  const beforeCancel = await page.evaluate(() =>
    window.convertorDesktop.state(),
  );
  await panel.locator('[data-do="copy"]').click();
  await panel.locator('[data-do="cancel"]').click();
  await page.waitForFunction(
    () => {
      const e = document.querySelector('[data-do="cancel"]');
      return e?.hidden === true;
    },
    null,
    { timeout: 60000 },
  );
  const cancelledState = await page.evaluate(() =>
    window.convertorDesktop.state(),
  );
  assert.equal(cancelledState.entries.length, beforeCancel.entries.length);
  assert.equal(cancelledState.jobs.at(-1).status, "cancelled");
  pass("cancelled quick operation preserves existing files and settings");
  // Controlled startup delay allows both close choices on fast machines.
  // The real worker, encoder and output verification still run afterwards.
  await app.evaluate(({ utilityProcess }) => {
    globalThis.quickOriginalFork = utilityProcess.fork;
    utilityProcess.fork = function (...args) {
      const child = globalThis.quickOriginalFork.apply(this, args),
        post = child.postMessage.bind(child);
      child.postMessage = (message) =>
        message.op === "media.quick"
          ? setTimeout(() => post(message), 5000)
          : post(message);
      return child;
    };
  });
  await panel.locator('[name="outputWidth"]').fill("1920");
  await panel.locator('[name="fps"]').fill("60");
  await panel.locator('[data-do="copy"]').click();
  await panel.locator('[data-do="cancel"]').waitFor({ state: "visible" });
  const backgroundId = await page.evaluate(
    async (previous) => {
      const s = await window.convertorDesktop.state();
      return s.jobs.find((j) => !previous.includes(j.id) && !j.preview)?.id;
    },
    cancelledState.jobs.map((j) => j.id),
  );
  assert.ok(backgroundId, "A new background job must have been submitted");
  await panel
    .locator("xpath=ancestor::section[contains(@class,'xp-window')]")
    .locator(".window-close")
    .click();
  await panel
    .locator(".qm-dialog")
    .getByRole("button", { name: "Pencereye dön" })
    .click();
  await panel
    .locator("xpath=ancestor::section[contains(@class,'xp-window')]")
    .locator(".window-close")
    .click();
  await panel
    .locator(".qm-dialog")
    .getByRole("button", { name: "Arka planda sürdür" })
    .click();
  // waitForFunction's predicate is synchronous in the installed Playwright.
  // Poll IPC from Node; a Promise must never be mistaken for a successful predicate.
  let backgroundDone = false;
  for (let i = 0; i < 600; i++) {
    const s = await page.evaluate(() => window.convertorDesktop.state()),
      job = s.jobs.find((j) => j.id === backgroundId);
    if (
      job?.status === "completed" &&
      job.outputs.length === 1 &&
      s.entries.some((e) => e.id === job.outputs[0])
    ) {
      backgroundDone = true;
      break;
    }
    if (["failed", "cancelled"].includes(job?.status))
      throw Error(job.message || "Background job failed");
    await new Promise((r) => setTimeout(r, 100));
  }
  assert.equal(
    backgroundDone,
    true,
    "Background output must really finish before the next scenario",
  );
  await app.evaluate(({ utilityProcess }) => {
    utilityProcess.fork = globalThis.quickOriginalFork;
    delete globalThis.quickOriginalFork;
  });
  pass(
    "running close offers return/background choices and background output completes",
  );
  await page
    .locator("#mpVideo")
    .locator("xpath=ancestor::section[contains(@class,'xp-window')]")
    .locator(".window-close")
    .click();
  const legacy = path.join(root, "Legacy video.avi");
  await run(exe, [
    "-y",
    "-i",
    source,
    "-c:v",
    "mpeg4",
    "-c:a",
    "libmp3lame",
    legacy,
  ]);
  await app.evaluate(({ dialog }, file) => {
    dialog.showOpenDialog = async () => ({
      canceled: false,
      filePaths: [file],
    });
  }, legacy);
  await page.click("#upload");
  const legacyIcon = page.locator('#files .file[title="Legacy video.avi"]');
  await legacyIcon.waitFor();
  await legacyIcon.click({ button: "right" });
  await page.click('#contextMenu [data-action="media-quick"]');
  await panel
    .locator(".qm-fallback")
    .waitFor({ state: "visible", timeout: 15000 });
  const countBeforeProxy = (
    await page.evaluate(() => window.convertorDesktop.state())
  ).entries.length;
  await panel.locator('[data-do="proxy"]').click();
  await page.waitForFunction(
    () => document.querySelector(".qm-source")?.readyState >= 2,
    null,
    { timeout: 60000 },
  );
  assert.equal(
    (await page.evaluate(() => window.convertorDesktop.state())).entries.length,
    countBeforeProxy,
  );
  assert.equal(await panel.locator('[data-do="save"]').isDisabled(), true);
  pass(
    "unsupported AVI decoder shows fallback and a playable local proxy without creating a file",
  );
  await panel.locator('[data-action="frame"]').click();
  await panel.locator('[name="start"]').fill("0.5");
  await panel.locator('[data-do="copy"]').click();
  await page.waitForFunction(
    () => {
      const img = document.querySelector(".qm-sample img");
      return img && !img.hidden && img.complete && img.naturalWidth === 320;
    },
    null,
    { timeout: 60000 },
  );
  pass("saved PNG frame opens as the actual image output");
  await panel.locator('[data-do="close-sample"]').click();
  await panel.locator('[data-action="gif"]').click();
  await panel.locator('[name="end"]').fill("1");
  await panel.locator('[name="outputWidth"]').fill("160");
  await panel.locator('[data-do="copy"]').click();
  await page.waitForFunction(
    () => {
      const img = document.querySelector(".qm-sample img");
      return img && !img.hidden && img.complete && img.naturalWidth === 160;
    },
    null,
    { timeout: 60000 },
  );
  pass("saved GIF opens the actual animated asset in the result preview");
  assert.equal(await sha(), before);
  assert.deepEqual(errors, []);
  pass(
    "subsequent edits keep identity, source hash unchanged, no renderer errors",
  );
  console.log("ARTIFACT", path.join(root, "quick-crop.png"));
} catch (error) {
  report.error = error.message;
  if (page)
    await page
      .screenshot({ path: path.join(root, "failure.png") })
      .catch(() => {});
  console.error("FAIL", error);
  process.exitCode = 1;
} finally {
  await fs.writeFile(
    path.join(root, "report.json"),
    JSON.stringify(report, null, 2),
  );
  await fs.mkdir(path.join(base, "docs/audit-2026-11-06"), { recursive: true });
  await fs.writeFile(
    path.join(
      base,
      "docs/audit-2026-11-06",
      `quick-media-${useExe ? "package" : "ui"}.json`,
    ),
    JSON.stringify(report, null, 2) + "\n",
  );
  await app.close();
}
