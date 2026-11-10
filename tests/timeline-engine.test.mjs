import test from "node:test";
import assert from "node:assert/strict";
import {
  createTimelineProject,
  addAudioTrack,
  removeAudioTrack,
  addClip,
  splitClip,
  trimClipStart,
  trimClipEnd,
  moveClip,
  deleteClip,
  detachAudioFromVideo,
  setClipVolume,
  setClipSpeed,
  getClipTimelineDuration,
  getProjectDuration,
  findSnapTime,
  timeToPixel,
  pixelToTime,
  generateFFmpegArgs,
} from "../media-timeline-engine.js";

test("Timeline Engine: Project Creation & Track Management", () => {
  const proj = createTimelineProject("Klip Projesi");
  assert.equal(proj.name, "Klip Projesi");
  assert.equal(proj.tracks.video.length, 1);
  assert.equal(proj.tracks.video[0].id, "V1");
  assert.equal(proj.tracks.audio.length, 1);
  assert.equal(proj.tracks.audio[0].id, "A1");

  const a2 = addAudioTrack(proj, "Müzik");
  assert.equal(a2.id, "A2");
  assert.equal(a2.name, "Müzik");
  assert.equal(proj.tracks.audio.length, 2);

  const removed = removeAudioTrack(proj, "A2");
  assert.equal(removed, true);
  assert.equal(proj.tracks.audio.length, 1);

  // Should not remove last audio track
  const removedLast = removeAudioTrack(proj, "A1");
  assert.equal(removedLast, false);
});

test("Timeline Engine: Adding Clips & Duration Calculation", () => {
  const proj = createTimelineProject();
  const v1 = addClip(proj, "V1", { id: "vid1", name: "klip1.mp4", duration: 15.0 });
  assert.equal(v1.timelineStart, 0);
  assert.equal(v1.srcDuration, 15.0);
  assert.equal(getClipTimelineDuration(v1), 15.0);

  // Appending second clip
  const v2 = addClip(proj, "V1", { id: "vid2", name: "klip2.mp4", duration: 10.0 });
  assert.equal(v2.timelineStart, 15.0);
  assert.equal(v2.srcDuration, 10.0);

  assert.equal(getProjectDuration(proj), 25.0);

  // Audio file rejected on video track
  assert.throws(() => {
    addClip(proj, "V1", { id: "aud1", name: "sarki.mp3", duration: 60.0 });
  });

  // Audio file on A1
  const a1 = addClip(proj, "A1", { id: "aud1", name: "sarki.mp3", duration: 30.0 }, { timelineStart: 0 });
  assert.equal(a1.trackId, "A1");
  assert.equal(getProjectDuration(proj), 30.0);
});

test("Timeline Engine: Split Clip at Playhead", () => {
  const proj = createTimelineProject();
  const c = addClip(proj, "V1", { id: "vid1", name: "video.mp4", duration: 20.0 });
  
  const result = splitClip(proj, c.id, 8.0);
  assert.ok(result);
  const { leftClip, rightClip } = result;

  assert.equal(leftClip.timelineStart, 0);
  assert.equal(leftClip.srcDuration, 8.0);

  assert.equal(rightClip.timelineStart, 8.0);
  assert.equal(rightClip.srcStart, 8.0);
  assert.equal(rightClip.srcDuration, 12.0);

  // Total clips on V1 is now 2
  assert.equal(proj.tracks.video[0].clips.length, 2);
});

test("Timeline Engine: Trim Start & Trim End Handles", () => {
  const proj = createTimelineProject();
  const c = addClip(proj, "V1", { id: "vid1", name: "video.mp4", duration: 20.0 });

  // Trim start by 3 seconds
  const trimmedStart = trimClipStart(proj, c.id, 3.0);
  assert.equal(trimmedStart, true);
  assert.equal(c.srcStart, 3.0);
  assert.equal(c.srcDuration, 17.0);
  assert.equal(c.timelineStart, 3.0);

  // Trim end to 10 seconds duration
  const trimmedEnd = trimClipEnd(proj, c.id, 10.0);
  assert.equal(trimmedEnd, true);
  assert.equal(c.srcDuration, 10.0);
  assert.equal(getClipTimelineDuration(c), 10.0);
});

test("Timeline Engine: Speed & Volume Adjustment", () => {
  const proj = createTimelineProject();
  const c = addClip(proj, "A1", { id: "aud1", name: "ses.wav", duration: 10.0 });

  // 2.0x speed doubles playback speed, halving timeline duration to 5s
  setClipSpeed(proj, c.id, 2.0);
  assert.equal(c.speed, 2.0);
  assert.equal(getClipTimelineDuration(c), 5.0);

  // Volume & Fade
  setClipVolume(proj, c.id, 1.5, 1.0, 1.5);
  assert.equal(c.volume, 1.5);
  assert.equal(c.fadeIn, 1.0);
  assert.equal(c.fadeOut, 1.5);
});

test("Timeline Engine: Detach Audio from Video", () => {
  const proj = createTimelineProject();
  const v = addClip(proj, "V1", { id: "vid1", name: "vlog.mp4", duration: 12.0 }, { timelineStart: 2.0 });

  const a = detachAudioFromVideo(proj, v.id);
  assert.ok(a);
  assert.equal(a.mediaType, "audio");
  assert.equal(a.timelineStart, 2.0);
  assert.equal(a.srcDuration, 12.0);
  assert.equal(a.trackId, "A1");
  assert.equal(proj.tracks.audio[0].clips.length, 1);
});

test("Timeline Engine: Move & Ripple Delete", () => {
  const proj = createTimelineProject();
  const c1 = addClip(proj, "V1", { id: "c1", name: "c1.mp4", duration: 5.0 });
  const c2 = addClip(proj, "V1", { id: "c2", name: "c2.mp4", duration: 5.0 });
  const c3 = addClip(proj, "V1", { id: "c3", name: "c3.mp4", duration: 5.0 });

  assert.equal(c2.timelineStart, 5.0);
  assert.equal(c3.timelineStart, 10.0);

  // Ripple delete c2 -> c3 should shift left by 5s to 5.0
  deleteClip(proj, c2.id, true);
  assert.equal(proj.tracks.video[0].clips.length, 2);
  assert.equal(c3.timelineStart, 5.0);
});

test("Timeline Engine: Zoom & Snapping Calculation", () => {
  const proj = createTimelineProject();
  const c1 = addClip(proj, "V1", { id: "c1", name: "c1.mp4", duration: 10.0 }, { timelineStart: 0 });
  // c1 starts at 0, ends at 10.0
  proj.playhead = 5.0;

  // Snap to playhead (5.0) within 0.15s
  const snap1 = findSnapTime(proj, 5.08, 0.15);
  assert.equal(snap1, 5.0);

  // Snap to c1 end (10.0)
  const snap2 = findSnapTime(proj, 9.92, 0.15);
  assert.equal(snap2, 10.0);

  // Pixel conversions with zoom=100 px/sec
  assert.equal(timeToPixel(2.5, 100), 250);
  assert.equal(pixelToTime(250, 100), 2.5);
});

test("Timeline Engine: FFmpeg filter_complex Syntax Generation", () => {
  const proj = createTimelineProject();
  addClip(proj, "V1", { id: "v1", name: "video1.mp4", path: "C:/test/v1.mp4", duration: 10.0 }, { srcStart: 1.0, srcDuration: 8.0, speed: 1.0 });
  addClip(proj, "A1", { id: "a1", name: "music.mp3", path: "C:/test/m.mp3", duration: 20.0 }, { srcStart: 0, srcDuration: 8.0, volume: 0.8, fadeIn: 1.0 });

  const { args, inputFiles } = generateFFmpegArgs(proj, { format: "mp4", width: 1280, height: 720 });
  assert.ok(args.includes("-filter_complex"));
  assert.ok(inputFiles.includes("C:/test/v1.mp4"));
  assert.ok(inputFiles.includes("C:/test/m.mp3"));

  const filterIdx = args.indexOf("-filter_complex");
  const filterString = args[filterIdx + 1];

  assert.ok(filterString.includes("trim=start=1.000:end=9.000"));
  assert.ok(filterString.includes("scale=1280:720"));
  assert.ok(filterString.includes("volume=0.80"));
  assert.ok(filterString.includes("afade=t=in:st=0:d=1.00"));
  assert.ok(args.includes("-c:v"));
  assert.ok(args.includes("libx264"));
});
