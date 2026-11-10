import test from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { mountQuickMedia } from "../quick-media.js";

test("Closing with cancel while submission is pending cancels the eventual job ID", async () => {
  const dom = new JSDOM(
    '<section class="xp-window active"><div id="host"></div></section>',
    { url: "http://localhost/" },
  );
  const names = [
      "window",
      "document",
      "CustomEvent",
      "requestAnimationFrame",
      "cancelAnimationFrame",
    ],
    previous = new Map(
      names.map((key) => [
        key,
        Object.getOwnPropertyDescriptor(globalThis, key),
      ]),
    );
  Object.assign(globalThis, {
    window: dom.window,
    document: dom.window.document,
    CustomEvent: dom.window.CustomEvent,
    requestAnimationFrame: () => 1,
    cancelAnimationFrame: () => {},
  });
  dom.window.HTMLCanvasElement.prototype.getContext = () => ({
    fillRect() {},
    fillText() {},
  });
  dom.window.HTMLMediaElement.prototype.pause = function () {};
  dom.window.HTMLMediaElement.prototype.load = function () {};
  let complete, dispose;
  const cancelled = [];
  const api = {
    inspectMedia: async () => ({
      duration: 2,
      hasVideo: false,
      hasAudio: true,
      revision: "r1",
    }),
    submit: () => new Promise((resolve) => (complete = resolve)),
    cancel: async (id) => cancelled.push(id),
    state: async () => ({ jobs: [], entries: [], packages: [] }),
  };
  try {
    const host = document.querySelector("#host");
    dispose = await mountQuickMedia(
      host,
      {
        id: "source",
        ext: "mp3",
        name: "source.mp3",
        revision: "r1",
        url: "http://localhost/source.mp3",
      },
      { native: api },
    );
    host.querySelector('[data-do="copy"]').click();
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(typeof complete, "function");
    const closing = dispose.beforeClose();
    [...host.querySelectorAll(".qm-dialog button")]
      .find((b) => b.textContent === "İşlemi iptal et")
      .click();
    assert.equal(await closing, true);
    dispose();
    complete(["eventual-job"]);
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(cancelled, ["eventual-job"]);
  } finally {
    dispose?.();
    dom.window.close();
    for (const [key, descriptor] of previous)
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
  }
});
