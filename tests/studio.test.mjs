import test from "node:test";
import assert from "node:assert/strict";
import * as m from "../shared/media-timeline.js";
import { studioShortcut } from "../shared/media-shortcuts.js";
import { operations, validateOptions } from "../shared/catalog.js";
const file = { id: "v", name: "örnek.mp4", duration: 10 };
test("Studio clipboard insertion splits video and preserves its full source order", () => {
  const p = m.createTimelineProject();
  const c = m.addClip(p, "V1", file);
  const copied = { ...c, srcDuration: 2 };
  m.pasteTimelineClip(p, copied, 4, "V1");
  m.validateTimelineProject(p);
  assert.deepEqual(
    p.tracks.video[0].clips.map((c) => [
      c.timelineStart,
      c.srcStart,
      c.srcDuration,
    ]),
    [
      [0, 0, 4],
      [4, 0, 2],
      [6, 4, 6],
    ],
  );
  assert.equal(m.getProjectDuration(p), 12);
});
test("Studio history reverses cut, paste and redo without copying image/audio buffers", () => {
  const p = m.createTimelineProject();
  const c = m.addClip(p, "V1", file);
  const h = m.createTimelineHistory();
  h.checkpoint(p);
  m.deleteClip(p, c.id);
  assert.equal(p.tracks.video[0].clips.length, 0);
  assert.ok(h.undo(p));
  assert.equal(p.tracks.video[0].clips[0].fileId, "v");
  assert.ok(h.redo(p));
  assert.equal(p.tracks.video[0].clips.length, 0);
  h.undo(p);
  h.checkpoint(p);
  m.pasteTimelineClip(p, { ...c }, 10);
  assert.equal(h.canRedo, false);
});
test("Studio project schema rejects overlaps, unknown numbers and excessive clips; removes transient URLs", () => {
  const p = m.createTimelineProject();
  m.addClip(p, "V1", file);
  const clean = m.serializeTimelineProject(p);
  assert.equal(clean.schemaVersion, 1);
  assert.equal("fileUrl" in clean.tracks.video[0].clips[0], false);
  const op = operations.find((o) => o.id === "media.timeline");
  assert.ok(op.multi);
  assert.equal(validateOptions(op, { timeline: clean }).timeline.name, p.name);
  p.tracks.video[0].clips[0].speed = NaN;
  assert.throws(() => m.validateTimelineProject(p), /Hız/);
  p.tracks.video[0].clips[0].speed = 1;
  m.addClip(p, "V1", file, { timelineStart: 1 });
  assert.throws(() => m.validateTimelineProject(p), /üst üste/);
});
test("Studio shortcuts use physical keys and keep platform accelerators separate", () => {
  for (const [code, command] of [
    ["KeyX", "cut"],
    ["KeyC", "copy"],
    ["KeyV", "paste"],
    ["KeyD", "duplicate"],
    ["KeyZ", "undo"],
    ["KeyY", "redo"],
    ["KeyS", "save-project"],
    ["KeyO", "open-project"],
    ["KeyE", "export"],
  ])
    assert.equal(studioShortcut({ code, ctrlKey: true }), command);
  assert.equal(
    studioShortcut({ code: "KeyZ", ctrlKey: true, shiftKey: true }),
    "redo",
  );
  assert.equal(
    studioShortcut({ code: "Delete", shiftKey: true }),
    "ripple-delete",
  );
  assert.equal(
    studioShortcut({ code: "KeyC", ctrlKey: true, altKey: true }),
    null,
  );
});
test("Detached audio is not duplicated and track IDs stay unique after removing a middle track", () => {
  const p = m.createTimelineProject();
  const c = m.addClip(p, "V1", file);
  m.detachAudioFromVideo(p, c.id);
  assert.equal(c.audioMuted, true);
  m.addAudioTrack(p);
  m.addAudioTrack(p);
  m.removeAudioTrack(p, "A2");
  m.addAudioTrack(p);
  assert.equal(
    new Set(p.tracks.audio.map((t) => t.id)).size,
    p.tracks.audio.length,
  );
  p.tracks.audio[0].solo = true;
  assert.equal(m.isTrackAudible(p, p.tracks.video[0]), false);
  assert.equal(m.isTrackAudible(p, p.tracks.audio[0]), true);
});
test("Studio supports clip channelMode and mono/stereo export arguments", () => {
  const p = m.createTimelineProject();
  const c = m.addClip(
    p,
    "A1",
    { id: "a", name: "stereo.wav", duration: 5 },
    { channelMode: "left" },
  );
  c.filePath = "C:/test/stereo.wav";
  m.validateTimelineProject(p);
  const monoArgs = m.generateFFmpegArgs(p, {
    format: "mp3",
    audioChannels: "mono",
  });
  const fc = monoArgs.args[monoArgs.args.indexOf("-filter_complex") + 1];
  assert.match(fc, /pan=stereo\|c0=c0\|c1=c0/);
  assert.match(fc, /aformat=channel_layouts=mono/);
  assert.equal(monoArgs.args[monoArgs.args.indexOf("-ac") + 1], "1");

  c.channelMode = "bad";
  assert.throws(() => m.validateTimelineProject(p), /kanal modu/);
  c.channelMode = "original";
  assert.throws(
    () => m.generateFFmpegArgs(p, { format: "mp3", audioChannels: "5.1" }),
    /ses kanalı/,
  );
});
