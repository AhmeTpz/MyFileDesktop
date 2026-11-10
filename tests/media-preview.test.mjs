import test from "node:test";
import assert from "node:assert/strict";
import { compatiblePreview } from "../media-preview.js";
test("Shared preview does not lose completion event arriving during an in-flight state read", async () => {
  let listener,
    complete,
    calls = 0,
    released = [];
  const api = {
    inspectMedia: async () => ({ duration: 2, hasVideo: true, revision: "r" }),
    prepareMediaPreview: async () => ["job"],
    onChange: (fn) => {
      listener = fn;
      return () => {
        listener = null;
      };
    },
    state: async () => {
      calls++;
      if (calls === 1) return new Promise((r) => (complete = r));
      return {
        jobs: [{ id: "job", status: "completed", previewURL: "cxp://preview" }],
      };
    },
    releaseMediaPreview: async (id) => released.push(id),
  };
  const pending = compatiblePreview(api, "source");
  await new Promise((r) => setImmediate(r));
  listener();
  complete({ jobs: [{ id: "job", status: "running" }] });
  const result = await pending;
  assert.equal(result.url, "cxp://preview");
  assert.equal(calls, 2);
  await result.release();
  assert.deepEqual(released, ["job"]);
  assert.equal(listener, null);
});
test("Failed preview unsubscribes and releases temporary reference", async () => {
  let released = false,
    unsubscribed = false;
  const api = {
    inspectMedia: async () => ({ duration: 2, hasVideo: true, revision: "r" }),
    prepareMediaPreview: async () => ["job"],
    onChange: () => () => {
      unsubscribed = true;
    },
    state: async () => ({
      jobs: [{ id: "job", status: "failed", message: "Bozuk kaynak" }],
    }),
    releaseMediaPreview: async () => {
      released = true;
    },
  };
  await assert.rejects(compatiblePreview(api, "source"), /Bozuk kaynak/);
  assert.ok(released && unsubscribed);
});
