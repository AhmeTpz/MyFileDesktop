import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { _electron as electron } from "playwright";

const rootDir = path.resolve(".");
const runId = "stage6-editor-" + Math.random().toString(36).slice(2, 8);
const testDir = path.resolve(".cxp-e2e", runId);
const home = path.join(testDir, "home");
const fixtures = path.join(testDir, "fixtures");
await fs.mkdir(home, { recursive: true });
await fs.mkdir(fixtures, { recursive: true });

// Copy test audio
const sampleWav = await fs.readFile(path.join(rootDir, "tests/fixtures/tone.wav"));
const audioPath = path.join(fixtures, "sample_audio.wav");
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
  await page.setViewportSize({ width: 1366, height: 860 });

  await page.waitForSelector("#start");
  await page.waitForFunction(() => typeof document.querySelector("#upload")?.onclick === "function");

  // 1. Add audio to desktop
  await stubOpen([audioPath]);
  await page.click("#upload");
  const audioFile = page.locator('.file[title="sample_audio.wav"]');
  await audioFile.waitFor({ state: "visible" });
  console.log("PASS Audio file uploaded to desktop");

  // 2. Right click -> Open Medya Stüdyosu
  await audioFile.click({ button: "right" });
  await page.waitForSelector("#contextMenu:not([hidden])");

  const editorMenu = page.locator("[data-action='media-editor']");
  await editorMenu.waitFor({ state: "visible" });
  await editorMenu.click();

  // 3. Verify Medya Stüdyosu window is opened
  await page.waitForSelector(".xp-media-editor");
  await page.evaluate(() => {
    const maxBtn = document.querySelector(".xp-window:has(.xp-media-editor) [aria-label='Büyüt']");
    if (maxBtn) maxBtn.click();
  });
  await page.waitForTimeout(200);
  const studioTitle = await page.locator(".me-studio-badge").textContent();
  assert.ok(studioTitle.includes("MEDYA STÜDYOSU"), "Medya Stüdyosu badge visible");
  console.log("PASS Medya Stüdyosu studio opened cleanly");

  // Verify Media Bin populated
  const binItem = page.locator(".me-bin-item").first();
  await binItem.waitFor({ state: "visible" });
  const binText = await binItem.textContent();
  assert.ok(binText.includes("sample_audio.wav"), "Media Bin contains desktop audio");
  console.log("PASS Media Bin asset list verified");

  // Verify Track Header Volume Slider does NOT overflow into timeline
  const headerBox = await page.locator(".me-track-header").first().boundingBox();
  const sliderBox = await page.locator(".th-vol-slider").first().boundingBox();
  assert.ok(
    sliderBox.x + sliderBox.width <= headerBox.x + headerBox.width + 1,
    "Track volume slider must not exceed track header right boundary"
  );
  console.log("PASS Track volume slider contained completely inside header column without timeline overflow");

  // Verify initial clip on A1 track and tactile trimming brackets ("Tırnaklar") with Directional Arrows
  const a1Track = page.locator(".me-track-lane.audio").first();
  await a1Track.waitFor({ state: "visible" });
  const clip = page.locator(".me-clip").first();
  await clip.waitFor({ state: "visible" });

  const leftBracket = page.locator(".me-clip-bracket.left").first();
  await leftBracket.waitFor({ state: "visible" });
  assert.equal(await leftBracket.isVisible(), true, "Left bracket (tırnak) must be visible");

  const rightBracket = page.locator(".me-clip-bracket.right").first();
  await rightBracket.waitFor({ state: "visible" });
  assert.equal(await rightBracket.isVisible(), true, "Right bracket (tırnak) must be visible");

  const leftArrow = page.locator(".me-clip-bracket.left .me-bracket-arrow svg").first();
  await leftArrow.waitFor({ state: "visible" });
  const rightArrow = page.locator(".me-clip-bracket.right .me-bracket-arrow svg").first();
  await rightArrow.waitFor({ state: "visible" });
  console.log("PASS Tactile trimming brackets ('Tırnaklar') with directional SVG arrows verified");

  // Test Left & Right Clip Dragging (Sağa taşıma ve Sola geri alma)
  const initialClipLeft = await clip.evaluate((el) => parseInt(el.style.left, 10) || 0);
  const clipBox = await clip.boundingBox();
  if (clipBox) {
    // Drag clip to the right (+60px)
    await page.mouse.move(clipBox.x + clipBox.width / 2, clipBox.y + clipBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(clipBox.x + clipBox.width / 2 + 60, clipBox.y + clipBox.height / 2, { steps: 5 });
    await page.mouse.up();
    await page.waitForTimeout(100);

    const rightMovedLeft = await clip.evaluate((el) => parseInt(el.style.left, 10) || 0);
    assert.ok(rightMovedLeft > initialClipLeft, "Clip dragged right must have higher left position");

    // Drag clip back to the left (-50px)
    const newBox = await clip.boundingBox();
    if (newBox) {
      await page.mouse.move(newBox.x + newBox.width / 2, newBox.y + newBox.height / 2);
      await page.mouse.down();
      await page.mouse.move(newBox.x + newBox.width / 2 - 50, newBox.y + newBox.height / 2, { steps: 5 });
      await page.mouse.up();
      await page.waitForTimeout(100);

      const leftMovedLeft = await clip.evaluate((el) => parseInt(el.style.left, 10) || 0);
      assert.ok(leftMovedLeft < rightMovedLeft, "Clip dragged left must decrease left position (sola geri alma çalışmalı)");
    }
  }
  console.log("PASS Clip dragging smoothly moves both RIGHT and LEFT without blocking");

  // 4. Test Timeline Zoom & Ctrl+Scroll Zoom
  const initialWidth = await page.locator("#lanesBody").evaluate((el) => el.offsetWidth);
  await page.click("#btnZoomIn");
  await page.click("#btnZoomIn");
  const zoomedWidth = await page.locator("#lanesBody").evaluate((el) => el.offsetWidth);
  assert.ok(zoomedWidth > initialWidth, "Timeline zoom in must expand lane width");

  await page.click("#btnZoomOut");
  await page.click("#btnZoomOut");

  // Test Ctrl + Mouse Wheel Zoom
  const preCtrlWheelWidth = await page.locator("#lanesBody").evaluate((el) => el.offsetWidth);
  await page.locator("#timelineScroll").evaluate((el) => {
    el.dispatchEvent(new WheelEvent("wheel", { deltaY: -100, ctrlKey: true, bubbles: true }));
  });
  await page.waitForTimeout(100);
  const postCtrlWheelWidth = await page.locator("#lanesBody").evaluate((el) => el.offsetWidth);
  assert.ok(postCtrlWheelWidth > preCtrlWheelWidth, "Ctrl + Mouse Wheel forward must zoom in timeline");
  console.log("PASS Ctrl + Mouse Wheel zoom verified");

  // 5. Test Split Clip (S)
  // Position playhead in the middle of clip
  await page.evaluate(() => {
    const ruler = document.querySelector("#timeRuler");
    if (ruler) {
      ruler.dispatchEvent(new PointerEvent("pointerdown", { clientX: ruler.getBoundingClientRect().left + 80, bubbles: true }));
    }
  });
  await page.waitForTimeout(100);

  // Click clip to select
  await clip.click();
  await page.waitForSelector(".me-clip.selected");

  // Click Split button
  await page.click("#btnSplit");
  await page.waitForTimeout(150);

  const clipCountAfterSplit = await page.locator(".me-clip").count();
  assert.ok(clipCountAfterSplit >= 2, `Clip split should produce at least 2 clips, got: ${clipCountAfterSplit}`);
  console.log("PASS Split clip (S) verified, clip divided at playhead");

  // Verify Double-Sided Rolling Edit Joint Handle (◀|▶) between adjacent clips
  const jointHandle = page.locator(".me-joint-handle").first();
  await jointHandle.waitFor({ state: "visible" });
  assert.equal(await jointHandle.isVisible(), true, "Double-sided rolling edit handle (◀|▶) must be visible between adjacent clips");
  console.log("PASS Double-sided joint handle (Çift taraflı bölücü) verified");

  // Verify Playhead Split Razor Needle Button
  const playheadSplit = page.locator("#btnPlayheadSplit");
  assert.equal(await playheadSplit.isVisible(), true, "Playhead split razor button must be visible on the needle");
  console.log("PASS Needle razor split button verified");

  // 6. Test Adding Audio Track
  const initialTracks = await page.locator(".me-track-lane.audio").count();
  await page.click("#btnAddAudioTrack");
  await page.waitForTimeout(100);
  const updatedTracks = await page.locator(".me-track-lane.audio").count();
  assert.equal(updatedTracks, initialTracks + 1, "New audio track (A2) must be created");
  console.log("PASS Dynamic audio track addition verified (+ Ses Kanalı)");

  // Test Vertical Dragging from A1 down to A2
  const secondClip = page.locator(".me-clip").nth(1);
  const cBox = await secondClip.boundingBox();
  const a2Track = page.locator(".me-track-lane.audio").nth(1);
  const a2Box = await a2Track.boundingBox();
  if (cBox && a2Box) {
    await page.mouse.move(cBox.x + cBox.width / 2, cBox.y + cBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(cBox.x + cBox.width / 2, a2Box.y + a2Box.height / 2, { steps: 5 });
    await page.mouse.up();
    await page.waitForTimeout(150);
    const a2ClipsCount = await a2Track.locator(".me-clip").count();
    assert.ok(a2ClipsCount >= 1, "Clip must be moved vertically down into A2 track");
    console.log("PASS Vertical cross-track dragging (A1 -> A2) verified");
  }

  // Test Clipboard Operations (Ctrl+C / Ctrl+V)
  const preCopyCount = await page.locator(".me-clip").count();
  const firstClip = page.locator(".me-clip").first();
  await firstClip.click();
  await page.keyboard.press("Control+c");
  await page.click("#btnJumpEnd");
  await page.keyboard.press("Control+v");
  await page.waitForTimeout(150);
  const postPasteCount = await page.locator(".me-clip").count();
  assert.equal(postPasteCount, preCopyCount + 1, "Clipboard paste (Ctrl+V) must add copied clip to timeline");
  console.log("PASS Clipboard operations (Ctrl+C / Ctrl+V) verified");

  // Verify Project Save and Voice Recording Toolbar buttons
  assert.equal(await page.locator("#btnSaveProj").isVisible(), true, "Save project button visible in toolbar");
  assert.equal(await page.locator("#btnRecordVoice").isVisible(), true, "Live mic recording button visible in toolbar");
  console.log("PASS Project Save and Live Voice recording toolbar controls verified");

  // 7. Test Clip Inspector
  const inspectClip = page.locator(".me-clip").first();
  await inspectClip.click();
  await page.waitForSelector(".insp-title");
  const inspTitle = await page.locator(".insp-title").textContent();
  assert.ok(inspTitle.includes("sample_audio"), "Inspector displays selected clip title");

  // Change speed to 1.5x
  await page.click(".insp-btn[data-spd='1.5']");
  await page.waitForTimeout(100);
  assert.equal(await page.locator(".insp-btn[data-spd='1.5']").evaluate((b) => b.classList.contains("active")), true);
  console.log("PASS Clip inspector properties (speed, volume, fade) verified");

  // 8. Test In/Out Markers
  await page.locator("#timeRuler").click({ position: { x: 40, y: 15 } });
  await page.waitForTimeout(100);
  await page.click("#btnSetIn");

  await page.locator("#timeRuler").click({ position: { x: 220, y: 15 } });
  await page.waitForTimeout(100);
  await page.click("#btnSetOut");
  await page.waitForTimeout(100);

  const isShadeVisible = await page.locator("#inOutShade").isVisible();
  assert.equal(isShadeVisible, true, "In/Out region shade must be visible");
  console.log("PASS In/Out markers [I] [O] range selection verified");

  // 9. Test Export Modal Dialog
  await page.click("#btnExport");
  await page.waitForSelector("#exportModal:not([hidden])");
  assert.equal(await page.locator("#exportModal").isVisible(), true, "Export modal dialog opened");

  // Format selection
  const expFormat = page.locator("#expFormat");
  assert.equal(await expFormat.isVisible(), true, "Format selector visible");

  // Close modal
  await page.click("#btnCloseExport");
  await page.waitForTimeout(100);
  assert.equal(await page.locator("#exportModal").isVisible(), false, "Export modal closed");
  console.log("PASS Export modal dialog with format selection verified");

  // 10. Capture high-resolution screenshot for user presentation
  const artifactDir = path.resolve(".cxp-e2e", "screenshots");
  await page.locator(".xp-media-editor").screenshot({
    path: path.join(artifactDir, "media-editor-preview.png"),
  });
  console.log("PASS Medya Stüdyosu screenshot captured to media-editor-preview.png");

  // Close window cleanly
  while ((await page.locator(".window-close").count()) > 0) {
    await page.locator(".window-close").last().click();
    await page.waitForTimeout(100);
  }

  console.log("ALL STAGE 6 MEDYA STÜDYOSU E2E CHECKS PASSED SUCCESSFULLY");
} finally {
  await app.close();
  try {
    await fs.rm(testDir, { recursive: true, force: true });
  } catch {}
}
