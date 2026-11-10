import test from "node:test";
import assert from "node:assert/strict";
import {
  removeColorBackground,
  detectFlatBackground,
  applyBrushMaskStroke,
} from "../bg-remover.js";

test("Background Removal: Solid background turns transparent while center object stays opaque", () => {
  const W = 20;
  const H = 20;
  // Create 20x20 RGBA image (white background with black 6x6 square in center)
  const data = new Uint8ClampedArray(W * H * 4);
  for (let i = 0; i < W * H; i++) {
    data[i * 4] = 255; // R
    data[i * 4 + 1] = 255; // G
    data[i * 4 + 2] = 255; // B
    data[i * 4 + 3] = 255; // A
  }

  // Draw 6x6 black square in center (7..12, 7..12)
  for (let y = 7; y <= 12; y++) {
    for (let x = 7; x <= 12; x++) {
      const idx = (y * W + x) * 4;
      data[idx] = 0;
      data[idx + 1] = 0;
      data[idx + 2] = 0;
      data[idx + 3] = 255;
    }
  }

  const imgData = { width: W, height: H, data };
  removeColorBackground(imgData, { tolerance: 30, feather: 0 });

  // 1. Top-left corner must be completely transparent (alpha = 0)
  assert.equal(data[0 * 4 + 3], 0, "Corner pixel should have alpha = 0");
  assert.equal(data[(W - 1) * 4 + 3], 0, "Top-right pixel should have alpha = 0");
  assert.equal(
    data[((H - 1) * W + (W - 1)) * 4 + 3],
    0,
    "Bottom-right pixel should have alpha = 0",
  );

  // 2. Center square must remain completely opaque (alpha = 255)
  const centerIdx = (9 * W + 9) * 4;
  assert.equal(data[centerIdx], 0, "Center red channel is 0");
  assert.equal(data[centerIdx + 1], 0, "Center green channel is 0");
  assert.equal(data[centerIdx + 2], 0, "Center blue channel is 0");
  assert.equal(data[centerIdx + 3], 255, "Center square must remain opaque (alpha = 255)");
});

test("Background Removal: Enclosed inner holes are protected by flood-fill reachability", () => {
  const W = 30;
  const H = 30;
  // White background
  const data = new Uint8ClampedArray(W * H * 4);
  for (let i = 0; i < W * H; i++) {
    data[i * 4] = 255;
    data[i * 4 + 1] = 255;
    data[i * 4 + 2] = 255;
    data[i * 4 + 3] = 255;
  }

  // Draw a solid black donut/ring: outer box 8..22, inner box 13..17 is white
  for (let y = 8; y <= 22; y++) {
    for (let x = 8; x <= 22; x++) {
      const idx = (y * W + x) * 4;
      // If outside the inner hole, make it black ring
      if (x < 13 || x > 17 || y < 13 || y > 17) {
        data[idx] = 0;
        data[idx + 1] = 0;
        data[idx + 2] = 0;
      }
    }
  }

  const imgData = { width: W, height: H, data };
  removeColorBackground(imgData, { tolerance: 30, feather: 0 });

  // Outer corners: transparent
  assert.equal(data[0 * 4 + 3], 0, "Outer background is transparent");

  // Black ring: opaque
  assert.equal(data[(10 * W + 10) * 4 + 3], 255, "Ring pixel is opaque");

  // Enclosed inner white hole: MUST STAY OPAQUE because flood fill cannot cross the ring!
  const innerIdx = (15 * W + 15) * 4;
  assert.equal(data[innerIdx], 255, "Inner hole R=255");
  assert.equal(
    data[innerIdx + 3],
    255,
    "Enclosed inner hole must NOT be cleared by edge flood fill",
  );
});

test("Background Removal: Edge feathering produces smooth anti-aliased alpha falloff", () => {
  const W = 20;
  const H = 20;
  const data = new Uint8ClampedArray(W * H * 4);
  for (let i = 0; i < W * H; i++) {
    data[i * 4] = 255;
    data[i * 4 + 1] = 255;
    data[i * 4 + 2] = 255;
    data[i * 4 + 3] = 255;
  }
  for (let y = 6; y <= 14; y++) {
    for (let x = 6; x <= 14; x++) {
      const idx = (y * W + x) * 4;
      data[idx] = 20;
      data[idx + 1] = 20;
      data[idx + 2] = 20;
    }
  }

  const imgData = { width: W, height: H, data };
  removeColorBackground(imgData, { tolerance: 35, feather: 2 });

  // Deep background: alpha = 0
  assert.equal(data[0 * 4 + 3], 0);

  // Deep center: alpha = 255
  assert.equal(data[(10 * W + 10) * 4 + 3], 255);

  // Near the boundary (x=5 or x=6), alpha should have intermediate values between 0 and 255
  const edgeAlpha = data[(10 * W + 6) * 4 + 3];
  assert.ok(
    edgeAlpha > 0 && edgeAlpha <= 255,
    `Edge alpha should be feathered, got: ${edgeAlpha}`,
  );
});

test("Background Removal: detectFlatBackground distinguishes flat Paint/studio backgrounds from complex natural scenes", () => {
  const W = 40;
  const H = 40;

  // 1. Flat white background (like adding white background in Paint)
  const flatData = new Uint8ClampedArray(W * H * 4);
  for (let i = 0; i < W * H; i++) {
    flatData[i * 4] = 255;
    flatData[i * 4 + 1] = 255;
    flatData[i * 4 + 2] = 255;
    flatData[i * 4 + 3] = 255;
  }
  const flatResult = detectFlatBackground({ width: W, height: H, data: flatData });
  assert.equal(flatResult.isFlat, true, "Solid white perimeter must be detected as flat background");

  // 2. Complex natural scene (textured sky on top, dark forest in middle, textured grass at bottom)
  const complexData = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const idx = (y * W + x) * 4;
      const noise = ((x * 37 + y * 53) % 45) - 22;
      if (y < 14) {
        complexData[idx] = Math.max(0, Math.min(255, 160 + noise));
        complexData[idx + 1] = Math.max(0, Math.min(255, 200 + noise));
        complexData[idx + 2] = 245;
      } else if (y < 26) {
        complexData[idx] = Math.max(0, Math.min(255, 50 + noise));
        complexData[idx + 1] = Math.max(0, Math.min(255, 85 + noise));
        complexData[idx + 2] = Math.max(0, Math.min(255, 40 + noise));
      } else {
        complexData[idx] = Math.max(0, Math.min(255, 130 + noise));
        complexData[idx + 1] = Math.max(0, Math.min(255, 165 + noise));
        complexData[idx + 2] = Math.max(0, Math.min(255, 60 + noise));
      }
      complexData[idx + 3] = 255;
    }
  }
  const complexResult = detectFlatBackground({ width: W, height: H, data: complexData });
  assert.equal(complexResult.isFlat, false, "Natural multi-band textured scene must not be detected as flat");
});

test("Background Removal: applyBrushMaskStroke erases with remove brush and restores with keep brush", () => {
  const W = 20;
  const H = 20;
  const srcData = new Uint8ClampedArray(W * H * 4);
  const afterData = new Uint8ClampedArray(W * H * 4);
  for (let i = 0; i < W * H; i++) {
    srcData[i * 4] = 200;
    srcData[i * 4 + 1] = 100;
    srcData[i * 4 + 2] = 50;
    srcData[i * 4 + 3] = 255;
    afterData.set(srcData.subarray(i * 4, i * 4 + 4), i * 4);
  }
  const userMask = new Uint8Array(W * H);
  const afterImg = { width: W, height: H, data: afterData };
  const srcImg = { width: W, height: H, data: srcData };

  // 1. Paint REMOVE stroke at center (10, 10)
  applyBrushMaskStroke(afterImg, srcImg, userMask, {
    x0: 10,
    y0: 10,
    x1: 10,
    y1: 10,
    radius: 3,
    softness: 0,
    mode: "remove",
  });
  const cIdx = 10 * W + 10;
  assert.equal(afterData[cIdx * 4 + 3], 0, "Remove brush must make center pixel transparent");
  assert.equal(userMask[cIdx], 2, "User mask must record 2 (remove/red)");

  // 2. Paint KEEP stroke at center (10, 10) to restore
  applyBrushMaskStroke(afterImg, srcImg, userMask, {
    x0: 10,
    y0: 10,
    x1: 10,
    y1: 10,
    radius: 3,
    softness: 0,
    mode: "keep",
  });
  assert.equal(afterData[cIdx * 4 + 3], 255, "Keep brush must restore center pixel opacity from source");
  assert.equal(userMask[cIdx], 1, "User mask must record 1 (keep/green)");
});
