import { _electron as electron } from "playwright";
import fs from "node:fs/promises";
import path from "node:path";
import assert from "node:assert/strict";
import { Packages } from "../../native/packages.mjs";
import { run } from "../../native/util.mjs";

const base = path.resolve("."),
  useExe = process.argv.includes("--exe");
await fs.mkdir(path.join(base, ".cxp-e2e"), { recursive: true });
const root = await fs.mkdtemp(path.join(base, ".cxp-e2e", "channels-")),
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
const ffmpeg = await packs.executable("media");
const stereoWav = path.join(root, "stereo-test.wav");
await run(ffmpeg, [
  "-y",
  "-f",
  "lavfi",
  "-i",
  "sine=frequency=440:duration=2",
  "-f",
  "lavfi",
  "-i",
  "anullsrc=r=44100:cl=mono:d=2",
  "-filter_complex",
  "[0:a][1:a]amerge=inputs=2[aout]",
  "-map",
  "[aout]",
  "-c:a",
  "pcm_s16le",
  stereoWav,
]);

const app = await electron.launch({
  ...(useExe
    ? {
        executablePath: path.join(
          base,
          "release/win-unpacked/MyFileDesktop.exe",
        ),
        args: [],
      }
    : { args: [base] }),
  env: { ...process.env, CXP_TEST_HOME: home },
  timeout: 60000,
});

try {
  const page = await app.firstWindow();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.waitForSelector("#upload");
  await page
    .locator("#startMenu .start-places button")
    .filter({ hasText: /^(Components|Bileşenler)$/ })
    .waitFor({ state: "attached", timeout: 60000 });

  await app.evaluate(({ dialog }, file) => {
    dialog.showOpenDialog = async () => ({
      canceled: false,
      filePaths: [file],
    });
  }, stereoWav);
  await page.click("#upload");
  await page.locator("#files .file").waitFor();

  const initial = await page.evaluate(() => window.convertorDesktop.state());
  const srcId = initial.entries[0].id;

  // 1. Quick Edit -> Audio channels (Stereo -> Mono)
  await page.locator("#files .file").click({ button: "right" });
  await page.click('#contextMenu [data-action="media-quick"]');
  const qm = page.locator(".quick-media");
  await qm.locator('[data-action="channels"]').click();
  await qm.locator('select[name="channelMode"]').waitFor();
  assert.equal(
    await qm.locator('select[name="channelMode"]').inputValue(),
    "mono",
  );
  await qm.locator('[name="outputName"]').fill("mono-quick");
  await qm.locator('[data-do="copy"]').click();
  await qm.locator('[data-do="export"]').waitFor({ state: "visible", timeout: 60000 });

  const afterQuick = await page.evaluate(() => window.convertorDesktop.state());
  const quickCopy = afterQuick.entries.find((e) =>
    e.name.startsWith("mono-quick"),
  );
  assert.ok(quickCopy, "Quick Edit mono copy created");
  const quickInfo = await page.evaluate(
    (id) => window.convertorDesktop.inspectMedia(id),
    quickCopy.id,
  );
  assert.equal(quickInfo.audioChannels, 1);
  console.log("PASS Quick Edit Stereo -> Mono E2E");

  // Close Quick Edit window
  await page
    .locator(".xp-window")
    .filter({ has: qm })
    .locator(".window-close")
    .click();

  // 2. Media Studio -> Clip channelMode ("left") + Export Mono
  await page.locator(`#files .file[data-id="${srcId}"]`).click({ button: "right" });
  await page.click('#contextMenu [data-action="media-editor"]');
  const studio = page.locator(".xp-media-editor");
  await studio.locator(".me-clip").first().waitFor();
  await studio.locator(".me-clip").first().click();
  await studio.locator('[data-prop="channelMode"]').waitFor();
  await studio.locator('[data-prop="channelMode"]').selectOption("left");

  await studio.locator("#btnExport").click();
  await studio.locator("#exportModal").waitFor({ state: "visible" });
  await studio.locator("#expFormat").selectOption("wav");
  await studio.locator("#expAudioChannels").selectOption("mono");
  await studio.locator("#expFileName").fill("studio-mono");
  await studio.locator("#btnStartExport").click();

  await studio
    .locator("#studioOutput strong")
    .filter({ hasText: /^(Çıktı hazır|Output ready)$/ })
    .waitFor({ timeout: 60000 });

  const afterStudio = await page.evaluate(() => window.convertorDesktop.state());
  const studioOut = afterStudio.entries.find((e) =>
    e.name.startsWith("studio-mono"),
  );
  assert.ok(studioOut, "Media Studio mono output created");
  const studioInfo = await page.evaluate(
    (id) => window.convertorDesktop.inspectMedia(id),
    studioOut.id,
  );
  assert.equal(studioInfo.audioChannels, 1);
  assert.deepEqual(errors, []);
  console.log("PASS Media Studio channelMode + Mono Export E2E");
} finally {
  await app.close();
  await fs.rm(root, { recursive: true, force: true });
}
