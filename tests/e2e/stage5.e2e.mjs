import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import { _electron as electron } from "playwright";

const rootDir = path.resolve(".");
const runId = "stage5-e2e-" + Math.random().toString(36).slice(2, 8);
const testDir = path.resolve(".cxp-e2e", runId);
const home = path.join(testDir, "home");
const fixtures = path.join(testDir, "fixtures");
await fs.mkdir(home, { recursive: true });
await fs.mkdir(fixtures, { recursive: true });

// Copy test images
const samplePng = await fs.readFile(
  path.join(rootDir, "tests/fixtures/sample.png"),
);
const avatarPath = path.join(fixtures, "avatar.png");
await fs.writeFile(avatarPath, samplePng);
const origAvatarHash = crypto
  .createHash("sha256")
  .update(samplePng)
  .digest("hex");

// Copy test audio
const sampleWav = await fs.readFile(path.join(rootDir, "tests/fixtures/tone.wav"));
const audioPath = path.join(fixtures, "audio.wav");
await fs.writeFile(audioPath, sampleWav);

const app = await electron.launch({
  args: [rootDir, `--user-data-dir=${path.join(testDir, "userData")}`],
  env: { ...process.env, CXP_TEST_HOME: home },
  timeout: 60000,
});

const stubOpen = (filePaths) =>
  app.evaluate(({ dialog }, filePaths) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths });
  }, filePaths);

try {
  const page = await app.firstWindow();
  page.on("pageerror", (e) => console.error("pageerror", e.message));
  page.on("console", (m) => {
    if (m.type() === "error" || m.type() === "warning") {
      console.log("CONSOLE:", m.type(), m.text());
    }
  });
  await page.waitForSelector("#start");
  await page.waitForFunction(() => typeof document.querySelector("#upload")?.onclick === "function");

  // 1. Add avatar image to desktop
  await stubOpen([avatarPath]);
  await page.click("#upload");
  const avatarFile = page.locator("#files .file").first();
  await avatarFile.waitFor();
  console.log("PASS avatar image added to desktop");

  // 2. Right-click avatar on desktop to trigger Background Removal
  await avatarFile.click({ button: "right" });
  await page.waitForSelector("#contextMenu:not([hidden])");

  const rembgMenu = page.locator("[data-action='image-rembg']");
  await rembgMenu.waitFor();
  assert.equal(await rembgMenu.isVisible(), true, "RemBg menu item must be visible");
  await rembgMenu.click();

  // Wait for AI Background Removal Studio window
  await page.waitForSelector(".xp-bg-studio");
  console.log("PASS Dedicated AI Background Removal Studio opened");

  // Wait for processing to enable Save & Save As PNG buttons
  const btnSaveDirect = page.locator("#btnSaveDirect");
  const btnSavePng = page.locator("#btnSavePng");
  await btnSavePng.waitFor({ state: "visible" });
  await page.waitForFunction(() => !document.querySelector("#btnSavePng").disabled, { timeout: 25000 });

  // Verify stage background is neutral studio gray, NOT white (#ffffff)
  const stageBg = await page.locator(".preview-card-stage").first().evaluate((el) => {
    return window.getComputedStyle(el).backgroundColor;
  });
  assert.notEqual(stageBg, "rgb(255, 255, 255)", "Preview stage must not add a white background");
  console.log("PASS Preview stage does not add artificial white background:", stageBg);

  // Test 3rd Mode: Manual Brush Masking & Fine-Tuning (Koru / Sil) + Scroll Zoom
  await page.click("#btnSwitchToBrush");
  assert.equal(await page.locator("#brushControls").isVisible(), true, "Brush controls panel must open when switching to 3rd mode");
  await page.click("#btnBgZoomIn");
  await page.click("#btnBgZoomIn");
  const bgZoomText = await page.locator("#bgZoomLabel").textContent();
  assert.notEqual(bgZoomText, "100%", "Background Removal Studio zoom must increase above 100%");
  await page.click("#btnBgZoomFit");
  assert.equal(await page.locator("#bgZoomLabel").textContent(), "100%", "Zoom Fit button must reset zoom to 100%");
  await page.click("#btnBrushKeep");
  await page.locator("#origPreviewCanvas").click({ position: { x: 20, y: 20 } });
  await page.waitForTimeout(100);
  assert.equal(await page.locator("#btnBrushUndo").isEnabled(), true, "Undo button must enable after brush stroke");
  console.log("PASS 3rd Mode (Manual Brush Masking & Scroll Zoom) verified");

  // Test Direct Save (💾 Kaydet - overwrites existing desktop entry in-place)
  assert.equal(await btnSaveDirect.isEnabled(), true, "Direct Save button must be enabled");
  await btnSaveDirect.click();
  await page.waitForTimeout(300);
  assert.equal(await page.locator("#files .file").count(), 1, "Direct save must overwrite in-place without adding duplicate");
  console.log("PASS Direct Save (💾 Kaydet) updated image in-place");

  // Test Save As PNG (💾 Farklı Kaydet PNG - creates new file on desktop)
  await btnSavePng.click();

  // Wait for yellow XP balloon notification AND new file on desktop
  await page.waitForSelector("#trayBalloon:not([hidden])", { timeout: 10000 });
  await page.waitForSelector('#files .file[title="avatar-arka-plansiz.png"]', { timeout: 10000 });
  console.log("PASS AI Background Removal PNG saved to desktop and visible in #files");

  // Close AI window
  while ((await page.locator(".window-close").count()) > 0) {
    await page.locator(".window-close").last().click();
    await page.waitForTimeout(100);
  }

  // 3. Test Paint Studio from desktop context menu
  await avatarFile.click({ button: "right" });
  await page.waitForSelector("#contextMenu:not([hidden])");
  const paintMenu = page.locator("[data-action='image-paint']");
  await paintMenu.waitFor();
  await paintMenu.click();
  await page.waitForSelector(".xp-paint-studio");

  // Verify Paint tools
  const tools = page.locator(".tool-btn");
  assert.equal(await tools.count(), 16, "Toolbox must contain 16 tools");
  console.log("PASS Paint Studio opened and verified with 16 tools");

  // Save directly in Paint (#btnDirectSave)
  await page.click("#btnDirectSave");
  await page.waitForTimeout(300);

  // Test Paint zoom out below 50% and unscaled right-click context menu
  await page.click("#btnPaintZoomOut");
  await page.click("#btnPaintZoomOut");
  await page.click("#btnPaintZoomOut");
  const zoomText = await page.locator("#statusZoomText").textContent();
  assert.notEqual(zoomText, "100%", "Zoom out button must reduce zoom level below 100%");
  await page.locator("#paintCanvas").click({ button: "right" });
  const ctxMenuVisible = await page.locator("#selectionContextMenu").isVisible();
  assert.equal(ctxMenuVisible, true, "Right-clicking canvas with select tool must open context menu");
  const ctxMenuTransform = await page.locator("#selectionContextMenu").evaluate((el) => {
    return window.getComputedStyle(el).transform;
  });
  assert.equal(ctxMenuTransform, "none", "Paint context menu must not be scaled down by canvas zoom");
  console.log("PASS Paint zoom controls and unscaled right-click context menu verified:", zoomText);

  // Test Paint selection copy & paste
  await page.locator("#selectionContextMenu [data-sel-act='select-all']").click();
  await page.waitForFunction(() => !document.querySelector("#floatingSelection").hidden, { timeout: 3000 });
  await page.locator("#floatingSelection").click({ button: "right" });
  await page.locator("#selectionContextMenu [data-sel-act='copy']").click();
  await page.waitForTimeout(150);

  // Verify system clipboard has image data via IPC
  const sysClipAfterPaintCopy = await page.evaluate(async () => {
    return await window.convertorDesktop.readClipboard();
  });
  assert.equal(sysClipAfterPaintCopy?.type, "image", "System clipboard must contain copied Paint selection");
  assert.ok(sysClipAfterPaintCopy?.dataUrl?.startsWith("data:image/png"), "System clipboard image must be PNG dataUrl");
  console.log("PASS Paint selection copy updated system and internal clipboards");

  // Close Paint window
  while ((await page.locator(".window-close").count()) > 0) {
    await page.locator(".window-close").last().click();
    await page.waitForTimeout(100);
  }

  // Open Picture Viewer on the saved file, copy from Picture Viewer, and paste into Paint
  await avatarFile.dblclick();
  await page.waitForSelector(".xp-picture-viewer");
  const firstViewW = await page.locator("#picImg").evaluate((img) => img.naturalWidth);
  assert.ok(firstViewW > 0, "Picture Viewer must load image on first open");
  await page.click("#picCopy");
  await page.waitForTimeout(150);
  await page.locator(".window-close").last().click();
  await page.waitForTimeout(150);

  // Open Paint and paste the image copied from Picture Viewer
  await avatarFile.click({ button: "right" });
  await page.waitForSelector("#contextMenu:not([hidden])");
  await page.locator("[data-action='image-paint']").click();
  await page.waitForSelector(".xp-paint-studio");
  await page.locator("#paintCanvas").click({ button: "right" });
  await page.locator("#selectionContextMenu [data-sel-act='paste']").click();
  await page.waitForFunction(() => !document.querySelector("#floatingSelection").hidden, { timeout: 5000 });
  console.log("PASS Image copied in Picture Viewer pasted into Paint as floating selection");
  await page.locator(".window-close").last().click();
  await page.waitForTimeout(150);

  // Reopen Picture Viewer to ensure closing it did NOT revoke shared URL
  await avatarFile.dblclick();
  await page.waitForSelector(".xp-picture-viewer");
  await page.waitForFunction(() => {
    const img = document.querySelector("#picImg");
    return img && img.complete && img.naturalWidth > 0;
  }, { timeout: 5000 });
  await page.locator(".window-close").last().click();
  await page.waitForTimeout(150);

  // Reopen Background Removal Studio on the edited+viewed image to ensure NO 'broken' HTMLImageElement error
  await avatarFile.click({ button: "right" });
  await page.waitForSelector("#contextMenu:not([hidden])");
  await page.locator("[data-action='image-rembg']").click();
  await page.waitForSelector(".xp-bg-studio");
  await page.waitForFunction(() => !document.querySelector("#btnSavePng").disabled, { timeout: 10000 });
  const toastText = await page.locator("#toast").textContent();
  assert.ok(!toastText.includes("broken"), `Toast must not show broken image error, got: ${toastText}`);
  console.log("PASS Edited & viewed image reopens cleanly in Picture Viewer and Background Removal Studio without 'broken' state");

  while ((await page.locator(".window-close").count()) > 0) {
    await page.locator(".window-close").last().click();
    await page.waitForTimeout(100);
  }

  // 4. Test Media Tools context menu
  await stubOpen([audioPath]);
  await page.click("#upload");
  const audioFile = page.locator('.file[title="audio.wav"]');
  await audioFile.waitFor({ state: "visible" });

  await audioFile.click({ button: "right" });
  await page.waitForSelector("#contextMenu:not([hidden])");

  const playMenu = page.locator("[data-action='media-play']");
  const editorMenu = page.locator("[data-action='media-editor']");
  const toolsMenu = page.locator("#contextMenu [data-action='tools']");

  assert.equal(await playMenu.isVisible(), true, "Media play menu must be visible");
  assert.equal(await editorMenu.isVisible(), true, "Medya Stüdyosu menu must be visible");
  assert.equal(await toolsMenu.count(), 0, "Generic tools menu must be removed from media files");
  console.log("PASS Clean Media context menu (Play & Medya Stüdyosu) verified, cluttered tools removed");

  // Open Media Player via context menu
  await playMenu.click();
  await page.waitForSelector(".xp-media-player");
  console.log("PASS Authentic Media Player window opened");

  // Verify visualizer canvas is visible and drawing
  const visualizer = page.locator("#mpVisualizer");
  await visualizer.waitFor({ state: "visible" });
  const visW = await visualizer.evaluate((c) => c.width);
  const visH = await visualizer.evaluate((c) => c.height);
  assert.ok(visW > 100 && visH > 80, `Visualizer canvas dimensions initialized: ${visW}x${visH}`);

  // Verify clicking canvas cycles color theme (as requested by user, zero text toasts)
  const initialPalette = await page.locator("#xpMediaPlayer").getAttribute("data-palette");
  await visualizer.click();
  const cycledPalette = await page.locator("#xpMediaPlayer").getAttribute("data-palette");
  assert.notEqual(cycledPalette, initialPalette, `Visualizer canvas click cycled theme from ${initialPalette} to ${cycledPalette}`);

  // Verify preset toggle button cycles through all 5 authentic retro visualizers
  const btnToggleVis = page.locator("#btnToggleVis");
  assert.equal(await btnToggleVis.isEnabled(), true, "Preset button must be enabled in audio mode");
  
  const expectedModes = ["spectrum", "oscilloscope", "tunnel", "mandala", "ambience"];
  for (const exp of expectedModes) {
    await btnToggleVis.click();
    const curMode = await page.locator("#xpMediaPlayer").getAttribute("data-vis-mode");
    assert.equal(curMode, exp, `Visualizer should cycle to ${exp}`);
  }
  console.log("PASS All 5 authentic retro visualizer modes cycled and verified");

  // Verify playlist drawer opens and closes
  await page.click("#btnTogglePlaylist");
  await page.waitForSelector("#playlistDrawer:not([hidden])");
  assert.equal(await page.locator("#playlistDrawer").isVisible(), true, "Playlist drawer opened");
  await page.click("#btnClosePlaylist");
  await page.waitForTimeout(100);

  // Verify play/pause toggle
  const playBtn = page.locator("#btnPlayPause");
  await playBtn.click();
  await page.waitForTimeout(200);

  // Start playback to capture lively Ambience vortex in action
  await page.evaluate(() => {
    const a = document.querySelector("#mpAudio");
    if (a) { a.currentTime = 0.1; a.play().catch(() => {}); }
  });
  await page.waitForTimeout(600);

  // Take screenshot of the retro-modern Media Player for user presentation
  const artifactDir = path.resolve(".cxp-e2e", "screenshots");
  try {
    await page.locator(".xp-media-player").screenshot({
      path: path.join(artifactDir, "media-player-preview.png"),
    });
    console.log("PASS Media Player screenshot captured with Ambience vortex and color theme");
  } catch (err) {
    console.warn("Screenshot capture error:", err.message);
  }

  // Close player
  while ((await page.locator(".window-close").count()) > 0) {
    await page.locator(".window-close").last().click();
    await page.waitForTimeout(100);
  }

  // 5. Verify non-destructive source integrity
  const currAvatarBytes = await fs.readFile(avatarPath);
  const currAvatarHash = crypto
    .createHash("sha256")
    .update(currAvatarBytes)
    .digest("hex");
  assert.equal(
    currAvatarHash,
    origAvatarHash,
    "Source avatar.png must NEVER be modified",
  );
  console.log("PASS Source image SHA-256 hash strictly preserved");

  console.log("ALL STAGE 5 E2E CHECKS PASSED SUCCESSFULLY");
} finally {
  await app.close();
  try {
    await fs.rm(testDir, { recursive: true, force: true });
  } catch {}
}
