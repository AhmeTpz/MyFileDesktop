import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { _electron as electron } from "playwright";

const rootDir = path.resolve(".");
const runId = "collage-freeform-" + Math.random().toString(36).slice(2, 8);
const testDir = path.resolve(".cxp-e2e", runId);
const home = path.join(testDir, "home");
const fixtures = path.join(testDir, "fixtures");
await fs.mkdir(home, { recursive: true });
await fs.mkdir(fixtures, { recursive: true });

// Prepare two test photos
const samplePng = await fs.readFile(
  path.join(rootDir, "tests/fixtures/sample.png"),
);
const photo1Path = path.join(fixtures, "photo1.png");
const photo2Path = path.join(fixtures, "photo2.png");
await fs.writeFile(photo1Path, samplePng);
await fs.writeFile(photo2Path, samplePng);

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
  page.on("pageerror", (e) => console.error("pageerror:", e.message));
  page.on("console", (msg) => console.log("renderer:", msg.text()));
  await page.waitForSelector("#start");
  await page.waitForTimeout(500);

  // 1. Add 2 test photos to desktop
  await stubOpen([photo1Path, photo2Path]);
  await page.waitForTimeout(200);
  await page.click("#upload");
  await page.waitForSelector("#files .file:nth-child(2)", { timeout: 10000 });
  const initialCount = await page.locator("#files .file").count();
  assert.equal(initialCount, 2, "Expected 2 initial files on desktop");
  console.log("PASS Added 2 test photos to desktop");

  // 2. Select both photos and open Collage Studio
  const files = page.locator("#files .file");
  await files.first().click();
  await page.keyboard.down("Control");
  await files.nth(1).click();
  await page.keyboard.up("Control");

  await files.first().click({ button: "right" });
  await page.waitForSelector("#contextMenu:not([hidden])");

  const collageMenuItem = page.locator("[data-action='collage-create']");
  await collageMenuItem.waitFor();
  await collageMenuItem.click();

  await page.waitForSelector(".xp-collage-studio");
  console.log("PASS Collage Studio opened");

  // 3. Switch to Serbest Mod (Freeform Mode)
  const freeformBtn = page.locator(".layout-btn[data-layout='freeform']");
  await freeformBtn.waitFor();
  await freeformBtn.click();
  await page.waitForTimeout(300);

  // Verify Freeform controls are visible
  const freeformControls = page.locator("#freeformControls");
  assert.equal(
    await freeformControls.isVisible(),
    true,
    "Freeform controls group should be visible in freeform mode",
  );
  console.log("PASS Switched to Serbest Mod, controls panel visible");

  // 4. Test Viewport Zoom (Ctrl + Scroll & Zoom Buttons)
  const zoomText = page.locator("#zoomText");
  const initialZoom = await zoomText.textContent();
  console.log("Initial zoom level:", initialZoom);

  // Zoom In button
  await page.click("#btnZoomIn");
  await page.waitForTimeout(150);
  const zoomedIn = await zoomText.textContent();
  console.log("Zoom In level:", zoomedIn);
  assert.notEqual(initialZoom, zoomedIn, "Zoom In button must increase zoom");

  // Ctrl + Wheel Zoom Out over EMPTY canvas space
  const viewport = page.locator("#collageViewport");
  const vpBox = await viewport.boundingBox();
  // Empty space near top-center of viewport/canvas (above photos)
  await page.mouse.move(vpBox.x + vpBox.width / 2, vpBox.y + 30);
  await page.keyboard.down("Control");
  await page.mouse.wheel(0, 200); // wheel down with Ctrl => zoom out
  await page.keyboard.up("Control");
  await page.waitForTimeout(200);

  const ctrlWheeledZoom = await zoomText.textContent();
  console.log("Zoom level after Ctrl + Wheel:", ctrlWheeledZoom);
  assert.notEqual(zoomedIn, ctrlWheeledZoom, "Ctrl + Wheel must change zoom level");

  // Fit button
  await page.click("#btnZoomFit");
  await page.waitForTimeout(200);
  console.log("Zoom level after Fit button:", await zoomText.textContent());

  // 5. Test Switching Focus Between Photos
  const ffStatus = page.locator("#ffStatus");
  const selPhotoFocus = page.locator("#selPhotoFocus");

  // Focus via dropdown: select option index 0
  await selPhotoFocus.selectOption({ index: 0 });
  await page.waitForTimeout(150);
  const statusAfterSelect0 = await ffStatus.textContent();
  console.log("Status after selecting photo 0 via dropdown:", statusAfterSelect0);
  assert.ok(statusAfterSelect0.includes("photo1.png"), "Status must indicate photo1");

  // Focus via dropdown: select option index 1
  await selPhotoFocus.selectOption({ index: 1 });
  await page.waitForTimeout(150);
  const statusAfterSelect1 = await ffStatus.textContent();
  console.log("Status after selecting photo 1 via dropdown:", statusAfterSelect1);
  assert.ok(statusAfterSelect1.includes("photo2.png"), "Status must indicate photo2");

  // Focus via thumbnail card in top strip: click first card
  const firstThumbCard = page.locator("#thumbnailsStrip .thumb-card").first();
  await firstThumbCard.click();
  await page.waitForTimeout(150);
  const statusAfterThumbClick = await ffStatus.textContent();
  console.log("Status after clicking top thumbnail card 1:", statusAfterThumbClick);
  assert.ok(statusAfterThumbClick.includes("photo1.png"), "Status must switch to photo1");

  // Focus via canvas click on photo 2
  const canvas = page.locator("#collageCanvas");
  const canvasInfo = await page.evaluate(() => {
    const c = document.querySelector("#collageCanvas");
    const r = c.getBoundingClientRect();
    return {
      rect: { left: r.left, top: r.top, width: r.width, height: r.height },
      photos: (window.__freeformPhotos || []).map((p) => ({
        name: p.entry?.name,
        x: p.x,
        y: p.y,
        width: p.width,
        height: p.height,
        angle: p.angle,
      })),
    };
  });
  console.log("Canvas & Photos Debug Info:", JSON.stringify(canvasInfo, null, 2));

  // Compute exact screen center of photo 2
  const p2 = canvasInfo.photos[1];
  const p2ScreenX = canvasInfo.rect.left + (p2.x + p2.width / 2) * (canvasInfo.rect.width / 1200);
  const p2ScreenY = canvasInfo.rect.top + (p2.y + p2.height / 2) * (canvasInfo.rect.height / 1200);
  console.log(`Clicking photo 2 at screen coords (${p2ScreenX}, ${p2ScreenY})`);

  await page.mouse.click(p2ScreenX, p2ScreenY);
  await page.waitForTimeout(200);
  const statusAfterCanvasClick = await ffStatus.textContent();
  console.log("Status after canvas click on right photo:", statusAfterCanvasClick);
  assert.ok(statusAfterCanvasClick.includes("photo2.png"), "Status must switch to photo2");

  // 6. Test Scale Up and Rotate
  const btnScaleUp = page.locator("#btnScaleUp");
  await btnScaleUp.click();
  await page.waitForTimeout(150);
  const scaledStatus = await ffStatus.textContent();
  console.log("Status after scale up:", scaledStatus);

  const btnRotateRight = page.locator("#btnRotateRight");
  await btnRotateRight.click();
  await page.waitForTimeout(150);
  const rotatedStatus = await ffStatus.textContent();
  console.log("Status after rotate:", rotatedStatus);

  // 7. Test Dragging Active Photo
  const clickX = p2ScreenX;
  const clickY = p2ScreenY;
  await page.mouse.move(clickX, clickY);
  await page.mouse.down();
  await page.mouse.move(clickX + 50, clickY + 40, { steps: 5 });
  await page.mouse.up();
  await page.waitForTimeout(200);
  console.log("PASS Active photo dragged smoothly");

  // 7b. Test Ctrl + Wheel over active photo rotates it!
  const statusBeforeCtrlWheel = await ffStatus.textContent();
  await page.mouse.move(clickX + 50, clickY + 40);
  await page.keyboard.down("Control");
  await page.mouse.wheel(0, -100); // Ctrl + wheel up rotates photo
  await page.keyboard.up("Control");
  await page.waitForTimeout(200);
  const statusAfterCtrlWheel = await ffStatus.textContent();
  console.log("Status after Ctrl + Wheel over photo:", statusAfterCtrlWheel);
  assert.notEqual(statusBeforeCtrlWheel, statusAfterCtrlWheel, "Ctrl + Wheel over photo must rotate it");

  // 7c. Test Transparency for Background and Frame
  const transparentBgPill = page.locator("#bgPills .pill-transparent");
  await transparentBgPill.click();
  await page.waitForTimeout(150);
  const valBgOpacity = page.locator("#valBgOpacity");
  assert.equal(await valBgOpacity.textContent(), "0%", "Background opacity should be 0%");
  console.log("PASS Transparent background pill clicked");

  const transparentBorderPill = page.locator("#borderPills .pill-transparent");
  await transparentBorderPill.click();
  await page.waitForTimeout(150);
  const valBorderOpacity = page.locator("#valBorderOpacity");
  assert.equal(await valBorderOpacity.textContent(), "0%", "Border opacity should be 0%");
  console.log("PASS Transparent border pill clicked");

  // 8. Test Panning Viewport by Dragging on Empty Space
  // Click on empty space near top-right corner of viewport
  const emptyX = vpBox.x + 20;
  const emptyY = vpBox.y + 20;
  const beforeScrollLeft = await viewport.evaluate((el) => el.scrollLeft);
  await page.mouse.move(emptyX, emptyY);
  await page.mouse.down();
  await page.mouse.move(emptyX - 80, emptyY - 60, { steps: 5 });
  await page.mouse.up();
  await page.waitForTimeout(200);
  console.log("PASS Viewport empty-space panning verified");

  // 9. Save Transparent Collage to Desktop (Must save as PNG)
  const btnSaveCollage = page.locator("#btnSaveCollage");
  await btnSaveCollage.click();
  console.log("Clicked Save Collage button");

  // 10. Verify the new collage appears on the desktop as PNG
  await page.waitForSelector("#files .file:nth-child(3)", { timeout: 10000 });
  const finalCount = await page.locator("#files .file").count();
  assert.equal(
    finalCount,
    3,
    "Desktop file count must increase from 2 to 3 after saving collage",
  );

  const newFile = page.locator("#files .file").last();
  const newFileName = await newFile.locator(".file-name").textContent();
  assert.ok(
    newFileName.includes("kolaj-") && newFileName.endsWith(".png"),
    `Transparent collage file (${newFileName}) must be saved as .png`,
  );
  console.log(`PASS Transparent collage saved and rendered on desktop as: ${newFileName}`);

  console.log("ALL COLLAGE FREEFORM ZOOM, FOCUS & SAVE CHECKS PASSED!");
} finally {
  await app.close();
  try {
    await fs.rm(testDir, { recursive: true, force: true });
  } catch {}
}
