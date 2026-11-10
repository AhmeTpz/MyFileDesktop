import test from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { createWindowManager } from "../windows.js";
import {
  canHandleWorkspaceShortcut,
  isEditableTarget,
} from "../shared/ui-input.js";

test("Activating an XP window preserves text input focus and isolates shortcuts to the active editor", () => {
  const dom = new JSDOM('<div id="tasks"></div>', { pretendToBeVisual: true });
  const saved = new Map();
  for (const [key, value] of Object.entries({
    window: dom.window,
    document: dom.window.document,
    innerWidth: 1400,
    innerHeight: 900,
  })) {
    saved.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, {
      configurable: true,
      writable: true,
      value,
    });
  }
  dom.window.HTMLElement.prototype.scrollIntoView = () => {};
  try {
    const wm = createWindowManager(document.querySelector("#tasks")),
      a = wm.open({ id: "paint", name: "Paint" }).record,
      b = wm.open({ id: "collage", name: "Kolaj" }).record;
    const input = document.createElement("textarea");
    a.content.append(input);
    input.focus();
    assert.equal(
      document.activeElement,
      input,
      "Window focusin must not take focus away from textarea",
    );
    assert.equal(a.el.classList.contains("active"), true);
    assert.equal(b.el.classList.contains("active"), false);
    input.dispatchEvent(new window.MouseEvent("mousedown", { bubbles: true }));
    assert.equal(document.activeElement, input);
    const textEvent = { target: input, key: "a" };
    assert.equal(canHandleWorkspaceShortcut(a.content, textEvent), false);
    assert.equal(
      canHandleWorkspaceShortcut(b.content, { target: a.content }),
      false,
    );
    assert.equal(
      canHandleWorkspaceShortcut(a.content, { target: a.content }),
      true,
    );
    assert.equal(
      canHandleWorkspaceShortcut(a.content, {
        target: a.content,
        isComposing: true,
      }),
      false,
    );
    assert.equal(
      canHandleWorkspaceShortcut(a.content, {
        target: a.content,
        defaultPrevented: true,
      }),
      false,
    );
    const editable = document.createElement("div");
    editable.contentEditable = "true";
    editable.setAttribute("contenteditable", "true");
    assert.equal(isEditableTarget(editable), true);
    wm.close("paint");
    assert.equal(
      canHandleWorkspaceShortcut(a.content, { target: a.content }),
      false,
    );
  } finally {
    dom.window.close();
    for (const [key, descriptor] of saved)
      descriptor
        ? Object.defineProperty(globalThis, key, descriptor)
        : delete globalThis[key];
  }
});
