import test from "node:test";
import assert from "node:assert/strict";
import { createCanvas } from "@napi-rs/canvas";
import {
  paintCanvasSize,
  paintTextLayer,
  rememberPaintSnapshot,
} from "../shared/paint-model.js";

test("Paint preserves large, panoramic and small source dimensions; refuses unsupported sizes explicitly", () => {
  for (const [width, height] of [
    [6000, 3000],
    [12000, 1000],
    [48, 32],
  ])
    assert.deepEqual(paintCanvasSize(width, height), { width, height });
  for (const [w, h] of [
    [6000, 5000],
    [17000, 10],
    [0, 10],
    [NaN, 20],
  ])
    assert.throws(() => paintCanvasSize(w, h));
});

test("Turkish multiline text renders into transparent pixels and can be composited at source resolution", () => {
  const layer = paintTextLayer(createCanvas, "Türkçe ŞĞİ 123\nİkinci satır", {
    fontSize: 144,
    primaryColor: "#ff0000",
  });
  const pixels = layer
    .getContext("2d")
    .getImageData(0, 0, layer.width, layer.height).data;
  assert.ok(
    pixels.some((v, i) => i % 4 === 3 && v > 0),
    "Visible text must be generated",
  );
  assert.equal(pixels[3], 0, "Padding must remain transparent");
  const canvas = createCanvas(6000, 3000),
    ctx = canvas.getContext("2d");
  ctx.drawImage(layer, 300, 200);
  assert.equal(canvas.width, 6000);
  assert.equal(canvas.height, 3000);
  assert.ok(
    ctx
      .getImageData(300, 200, layer.width, layer.height)
      .data.some((v, i) => i % 4 === 3 && v > 0),
  );
  assert.throws(
    () => paintTextLayer(createCanvas, "W".repeat(10000), { fontSize: 512 }),
    /ölçü|megapiksel/,
  );
});

test("Paint undo budget includes redo and floating selections without discarding newest state", () => {
  const snapshot = (n) => ({
    n,
    canvasData: { data: new Uint8Array(40) },
    floating: { canvasData: { data: new Uint8Array(20) } },
  });
  const undo = [],
    redo = [];
  for (let n = 1; n <= 8; n++)
    rememberPaintSnapshot(undo, redo, undo, snapshot(n), false, 130);
  assert.deepEqual(
    undo.map((s) => s.n),
    [7, 8],
  );
  const last = undo.pop();
  rememberPaintSnapshot(undo, redo, redo, snapshot(9), false, 130);
  assert.equal(last.n, 8);
  assert.equal(redo.at(-1).n, 9);
  rememberPaintSnapshot(undo, redo, undo, snapshot(10), true, 130);
  assert.equal(redo.length, 0);
  assert.equal(undo.at(-1).n, 10);
});
