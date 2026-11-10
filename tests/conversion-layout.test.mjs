import test from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { createConversions } from "../conversion-ui.js";
import { operations, validateOptions } from "../shared/catalog.js";
import { t } from "../i18n.js";

test("Office PDF layout defaults remain compatible with old requests and reject invalid choices", () => {
  const op = operations.find((o) => o.id === "office.pdf");
  assert.equal(validateOptions(op, { format: "pdf" }).layout, "auto");
  assert.equal(validateOptions(op, { layout: "standard" }).layout, "standard");
  assert.throws(() => validateOptions(op, { layout: "other" }));
});

test("Conversion window submits the chosen layout and shows native compatibility notices", async () => {
  const dom = new JSDOM("<main></main>"),
    before = new Map();
  for (const [key, value] of Object.entries({
    document: dom.window.document,
    window: dom.window,
  })) {
    before.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, {
      configurable: true,
      writable: true,
      value,
    });
  }
  const entry = { id: "test-document", name: "Public.docx", ext: "docx" },
    host = document.querySelector("main"),
    record = { content: host, closed: false };
  let request, changed;
  const state = {
    packages: [{ id: "office", installed: true }],
    entries: [entry],
    jobs: [],
  };
  const native = {
    state: async () => state,
    onChange: (fn) => {
      changed = fn;
      return () => {};
    },
    submit: async (value) => {
      request = value;
      state.jobs = [
        {
          id: "job1",
          inputIds: [entry.id],
          status: "completed",
          outputs: [],
          warnings: ["office_layout_applied"],
        },
      ];
      return ["job1"];
    },
  };
  try {
    const panel = createConversions({
      native,
      manager: { open: () => ({ record }) },
      notify: (message) => assert.fail(message),
      getSelection: () => [entry],
      mountPDF: async () => () => {},
    });
    await panel.open([entry]);
    const select = host.querySelector('select[name="layout"]');
    assert.equal(select.value, "auto");
    select.value = "standard";
    select.onchange();
    host.querySelector("form").onsubmit({ preventDefault() {} });
    for (let i = 0; i < 20 && !host.querySelector(".conversion-result"); i++)
      await new Promise((resolve) => setTimeout(resolve, 5));
    assert.equal(request.operation, "office.pdf");
    assert.equal(request.options.layout, "standard");
    assert.ok(host.textContent.includes(t("office_layout_applied")));
    state.jobs[0].warnings = ["office_layout_unresolved"];
    await changed();
    assert.ok(host.textContent.includes(t("office_layout_unresolved")));
  } finally {
    record.dispose?.();
    dom.window.close();
    for (const [key, descriptor] of before)
      descriptor
        ? Object.defineProperty(globalThis, key, descriptor)
        : delete globalThis[key];
  }
});
