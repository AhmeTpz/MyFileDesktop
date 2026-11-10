import test from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { createCanvas, Image, loadImage } from "@napi-rs/canvas";
import { mountPaintWorkspace } from "../paint-workspace.js";
import { createWindowManager } from "../windows.js";

test("Paint editor keeps high-resolution text focused and includes uncommitted text in direct save", async () => {
  const dom = new JSDOM('<div id="tasks"></div>', {
      pretendToBeVisual: true,
      url: "https://paint.test",
    }),
    saved = new Map();
  for (const [key, value] of Object.entries({
    window: dom.window,
    document: dom.window.document,
    innerWidth: 1400,
    innerHeight: 900,
    Image,
    requestAnimationFrame: dom.window.requestAnimationFrame.bind(dom.window),
  })) {
    saved.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, {
      configurable: true,
      writable: true,
      value,
    });
  }
  const proto = dom.window.HTMLCanvasElement.prototype;
  proto.getBoundingClientRect = function () {
    return {
      left: 0,
      top: 0,
      right: this.width / 10,
      bottom: this.height / 10,
      width: this.width / 10,
      height: this.height / 10,
    };
  };
  for (const name of ["width", "height"]) {
    const original = Object.getOwnPropertyDescriptor(proto, name);
    Object.defineProperty(proto, name, {
      configurable: true,
      get() {
        return original.get.call(this);
      },
      set(v) {
        original.set.call(this, v);
        if (this._canvas) this._canvas[name] = v;
      },
    });
  }
  proto.getContext = function () {
    if (!this._canvas)
      this._canvas = createCanvas(this.width || 1, this.height || 1);
    if (!this._context) {
      const ctx = this._canvas.getContext("2d");
      this._context = new Proxy(ctx, {
        get(target, key) {
          if (key === "drawImage")
            return (image, ...args) =>
              target.drawImage(image._canvas || image, ...args);
          const value = target[key];
          return typeof value === "function" ? value.bind(target) : value;
        },
        set(target, key, value) {
          target[key] = value;
          return true;
        },
      });
    }
    return this._context;
  };
  proto.toBlob = function (callback, type = "image/png") {
    this.getContext();
    callback(new Blob([this._canvas.toBuffer(type)], { type }));
  };
  dom.window.HTMLElement.prototype.scrollIntoView = () => {};
  let dispose;
  try {
    const source = createCanvas(6000, 3000),
      ctx = source.getContext("2d");
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, 6000, 1500);
    const wm = createWindowManager(document.querySelector("#tasks")),
      r = wm.open({ id: "paint-test", name: "Paint" }).record,
      host = r.content,
      notifications = [];
    let output, copy;
    dispose = await mountPaintWorkspace(
      host,
      { id: "original", name: "Büyük.png", url: source.toDataURL() },
      {
        notify: (m) => notifications.push(m),
        save: async (blob) => {
          copy = Buffer.from(await blob.arrayBuffer());
        },
        overwrite: async (id, blob) => {
          assert.equal(id, "original");
          output = Buffer.from(await blob.arrayBuffer());
          return {};
        },
      },
    );
    await new Promise((resolve) => setTimeout(resolve, 40));
    assert.equal(host.querySelector("#paintCanvas").width, 6000);
    assert.equal(host.querySelector("#paintCanvas").height, 3000);
    host.querySelector('[data-tool="text"]').click();
    host.querySelector("#paintCanvas").dispatchEvent(
      new window.MouseEvent("mousedown", {
        bubbles: true,
        button: 0,
        clientX: 30,
        clientY: 25,
      }),
    );
    await new Promise((resolve) => setTimeout(resolve, 30));
    const input = host.querySelector("#textInput");
    assert.equal(document.activeElement, input);
    input.value = "Türkçe ŞĞİ 123";
    input.dispatchEvent(
      new window.KeyboardEvent("keydown", { bubbles: true, key: "a" }),
    );
    assert.equal(document.activeElement, input);
    assert.equal(host.querySelector("#textOverlay").hidden, false);
    // Save while the input is still open: this previously flattened the old selection first and omitted new text.
    await host.querySelector("#btnDirectSave").onclick();
    assert.ok(output, "Save service must receive an image");
    const image = await loadImage(output);
    assert.equal(image.width, 6000);
    assert.equal(image.height, 3000);
    const rendered = createCanvas(image.width, image.height),
      out = rendered.getContext("2d");
    out.drawImage(image, 0, 0);
    assert.ok(
      out
        .getImageData(0, 0, 3000, 1500)
        .data.some((v, i) => i % 4 === 0 && v < 100),
      "Saved image must contain the added dark text",
    );
    assert.equal(
      out.getImageData(5999, 2999, 1, 1).data[3],
      0,
      "Opening and saving must preserve transparent source pixels",
    );
    assert.equal(
      notifications.some((m) => /hatası|eklenemedi/i.test(m)),
      false,
    );
    host.querySelector("#paintCanvas").dispatchEvent(
      new window.MouseEvent("mousedown", {
        bubbles: true,
        button: 0,
        clientX: 30,
        clientY: 25,
      }),
    );
    input.value = "W".repeat(10000);
    const size = host.querySelector("#textFontSize");
    size.add(new window.Option("512", "512"));
    size.value = "512";
    size.onchange({ stopPropagation() {} });
    const previous = output;
    await host.querySelector("#btnDirectSave").onclick();
    assert.equal(output, previous, "A failed text commit must abort saving");
    assert.equal(
      host.querySelector("#textOverlay").hidden,
      false,
      "Text must remain editable after a rendering limit error",
    );
    assert.equal(input.value.length, 10000);
    host.querySelector("#btnTextCancel").onclick({ stopPropagation() {} });
    host.querySelector("#btnQuickSave").onclick();
    const format = host.querySelector("#saveFormat");
    format.value = "jpeg";
    format.onchange();
    await host.querySelector("#btnConfirmSave").onclick();
    const jpeg = await loadImage(copy),
      jpegCanvas = createCanvas(jpeg.width, jpeg.height),
      jpegContext = jpegCanvas.getContext("2d");
    jpegContext.drawImage(jpeg, 0, 0);
    assert.deepEqual(
      [...jpegContext.getImageData(5999, 2999, 1, 1).data],
      [255, 255, 255, 255],
      "JPEG transparency must be flattened to white",
    );
  } finally {
    dispose?.();
    await new Promise((resolve) => setTimeout(resolve, 320));
    dom.window.close();
    for (const [key, descriptor] of saved)
      descriptor
        ? Object.defineProperty(globalThis, key, descriptor)
        : delete globalThis[key];
  }
});
