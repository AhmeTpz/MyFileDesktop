import { _electron as electron } from "playwright";
import fs from "node:fs/promises";
import path from "node:path";
import assert from "node:assert/strict";

const base = path.resolve(".");
await fs.mkdir(".cxp-e2e", { recursive: true });
const root = await fs.mkdtemp(path.join(base, ".cxp-e2e/player-viz-"));
const sampleRate = 44100,
  samples = sampleRate * 40;
const wav = Buffer.alloc(44 + samples * 2);
wav.write("RIFF");
wav.writeUInt32LE(wav.length - 8, 4);
wav.write("WAVEfmt ", 8);
wav.writeUInt32LE(16, 16);
wav.writeUInt16LE(1, 20);
wav.writeUInt16LE(1, 22);
wav.writeUInt32LE(sampleRate, 24);
wav.writeUInt32LE(sampleRate * 2, 28);
wav.writeUInt16LE(2, 32);
wav.writeUInt16LE(16, 34);
wav.write("data", 36);
wav.writeUInt32LE(samples * 2, 40);
for (let i = 0; i < samples; i++) {
  const t = i / sampleRate;
  const kick = t >= 4 && t < 8 ? ((t - 4) % 0.7 < 0.16 ? 0.72 : 0.025) : 0.35;
  const tone =
    kick * Math.sin(2 * Math.PI * 80 * t) +
    0.16 * Math.sin(2 * Math.PI * 440 * t);
  const signal =
    t < 20
      ? tone * (t < 8 ? 1 : t < 13 ? 0.015 : 1.8)
      : t < 30
        ? 0.35 * Math.sin(2 * Math.PI * 7400 * t)
        : 0;
  wav.writeInt16LE(Math.round(signal * 32767), 44 + 2 * i);
}
const audioFile = path.join(root, "Ölçümlü ses.wav");
await fs.writeFile(audioFile, wav);
const [exeFlag, exePath = "release/win-unpacked/MyFileDesktop.exe"] =
  process.argv.slice(2);
const app = await electron.launch({
  ...(exeFlag === "--exe"
    ? {
        executablePath: path.resolve(base, exePath),
        args: [],
      }
    : { args: [base] }),
  env: { ...process.env, CXP_TEST_HOME: path.join(root, "home") },
  timeout: 60000,
});
try {
  const page = await app.firstWindow();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page
    .locator("#startMenu .start-places button")
    .filter({ hasText: /^(Components|Bileşenler)$/ })
    .waitFor({ state: "attached", timeout: 60000 });
  await page.evaluate(() => {
    const create = AudioContext.prototype.createAnalyser;
    AudioContext.prototype.createAnalyser = function () {
      window.testAnalyser = create.call(this);
      return window.testAnalyser;
    };
  });
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await app.evaluate(({ dialog }, file) => {
    dialog.showOpenDialog = async () => ({
      canceled: false,
      filePaths: [file],
    });
  }, audioFile);
  await page.click("#upload");
  await page.locator("#files .file").first().dblclick();
  const player = page.locator("#xpMediaPlayer");
  const canvas = player.locator("#mpVisualizer");
  const visButton = player.locator("#btnToggleVis");
  await page.waitForFunction(
    () => document.querySelector("#mpAudio")?.currentTime > 0.1,
  );
  const initial = await page.evaluate(() => ({
    analyser: !!window.testAnalyser,
    playerTime: document.querySelector("#mpAudio").currentTime,
  }));
  assert.ok(
    initial.analyser,
    `First autoplay has no analyser at ${initial.playerTime}s. Renderer errors: ${errors.join(", ")}`,
  );
  await page.waitForFunction(() => {
    const analyser = window.testAnalyser;
    const pcm = new Float32Array(analyser.fftSize);
    analyser.getFloatTimeDomainData(pcm);
    return Math.max(...pcm) > 0.2;
  });
  console.log("PASS first autoplay feeds real audio samples to the analyser");

  const snapshot = () =>
    canvas.evaluate((c) => {
      const pixels = c
        .getContext("2d")
        .getImageData(0, 0, c.width, c.height).data;
      let lit = 0,
        hash = 2166136261;
      for (let i = 0; i < pixels.length; i += 4) {
        if (Math.max(pixels[i], pixels[i + 1], pixels[i + 2]) > 65) lit++;
        hash = Math.imul(
          hash ^ (pixels[i] | (pixels[i + 1] << 8) | (pixels[i + 2] << 16)),
          16777619,
        );
      }
      return { lit, hash };
    });
  const modes = [
    ["ambience", "Ambiyans Girdabı"],
    ["spectrum", "Spektrum Ekolayzer"],
    ["oscilloscope", "Fosfor Dalgası"],
    ["tunnel", "Kozmik Tünel"],
    ["mandala", "Lazer Çiçeği"],
  ];
  assert.equal(await player.locator("#mpVisSelect").count(), 0);
  async function selectMode(mode) {
    for (const _ of modes) {
      if ((await player.getAttribute("data-vis-mode")) === mode) return;
      await visButton.click();
    }
    assert.equal(await player.getAttribute("data-vis-mode"), mode);
  }
  async function assertMoving(mode, state) {
    assert.equal(await player.getAttribute("data-vis-mode"), mode);
    await page.waitForTimeout(130);
    const first = await snapshot();
    let next = first;
    for (let attempt = 0; attempt < 6 && next.hash === first.hash; attempt++) {
      await page.waitForTimeout(100);
      next = await snapshot();
    }
    assert.ok(
      first.lit > 100 && next.lit > 100,
      `${mode} has a visible drawing ${state}`,
    );
    assert.notEqual(
      first.hash,
      next.hash,
      `${mode} moves ${state}. Renderer errors: ${errors.join(", ")}`,
    );
  }
  for (const [i, [mode, name]] of modes.entries()) {
    if (i === 1) await visButton.press("v");
    else if (i) await visButton.click();
    assert.equal(
      await visButton.getAttribute("title"),
      name + " · sonraki efekt (V)",
    );
    await assertMoving(mode, "with real audio");
    await canvas.screenshot({ path: path.join(root, mode + ".png") });
    console.log("PASS " + mode + " draws and animates on autoplay");
  }
  // High-frequency-only input must show bars beyond the bass half of the spectrum.
  await player.locator("#mpAudio").evaluate((audio) => {
    audio.currentTime = 22;
  });
  await selectMode("spectrum");
  await page.waitForTimeout(500);
  const highBars = await canvas.evaluate((c) => {
    const x = Math.floor(c.width * 0.68),
      w = c.width - x,
      h = Math.floor(c.height * 0.8);
    const p = c.getContext("2d").getImageData(x, 0, w, h).data;
    let count = 0;
    for (let i = 0; i < p.length; i += 4) if (p[i + 1] > 100) count++;
    return count;
  });
  assert.ok(highBars > 100, "high frequencies produce visible bars");
  console.log("PASS isolated high frequencies reach the spectrum");

  await selectMode("tunnel");
  await page.evaluate(() => {
    const points = new WeakMap();
    for (const method of ["moveTo", "lineTo"]) {
      const original = Path2D.prototype[method];
      Path2D.prototype[method] = function (x, y) {
        if (!points.has(this)) points.set(this, []);
        points.get(this).push([x, y, method === "lineTo"]);
        return original.call(this, x, y);
      };
    }
    const stroke = CanvasRenderingContext2D.prototype.stroke;
    const arc = CanvasRenderingContext2D.prototype.arc;
    const ellipse = CanvasRenderingContext2D.prototype.ellipse;
    const curve = CanvasRenderingContext2D.prototype.quadraticCurveTo;
    window.pulseFrames = [];
    window.scopeArcs = 0;
    let trail = 0;
    let meshGlow = 0;
    let crownReach = 0;
    let crownCount = 0;
    CanvasRenderingContext2D.prototype.quadraticCurveTo = function (
      cx,
      cy,
      x,
      y,
    ) {
      if (this.canvas.id === "mpVisualizer") {
        // At the midpoint, half of a quadratic curve comes from its control point.
        crownReach += (Math.hypot(cx, cy) + Math.hypot(x, y)) / 2;
        crownCount++;
      }
      return curve.call(this, cx, cy, x, y);
    };
    CanvasRenderingContext2D.prototype.ellipse = function (
      x,
      y,
      rx,
      ry,
      ...rest
    ) {
      if (
        this.canvas.id === "mpVisualizer" &&
        this.canvas.closest("#xpMediaPlayer").dataset.visMode === "tunnel"
      ) {
        const dx = x - this.canvas.width / 2;
        const dy = y - this.canvas.height / 2;
        // The weighted axes cancel the steady flattening of the ring.
        window.pulseFrames.push({
          time: document.querySelector("#mpAudio").currentTime,
          tremor: Math.hypot(dx, dy),
          dx,
          trail,
          ratio: rx / ry,
          radius: (37 * rx + 12 * ry) / 49,
          clock: performance.now() / 1000,
        });
      }
      return ellipse.call(this, x, y, rx, ry, ...rest);
    };
    CanvasRenderingContext2D.prototype.stroke = function (path) {
      if (this.canvas.id === "mpVisualizer") {
        const mode = this.canvas.closest("#xpMediaPlayer").dataset.visMode;
        const vertices = points.get(path);
        const time = document.querySelector("#mpAudio").currentTime;
        if (mode === "tunnel" && vertices?.length) {
          let length = 0;
          for (let i = 1; i < vertices.length; i += 2) {
            length += Math.hypot(
              vertices[i][0] - vertices[i - 1][0],
              vertices[i][1] - vertices[i - 1][1],
            );
          }
          trail = (2 * length) / vertices.length;
        } else if (mode === "ambience" && !path) {
          if (crownCount) {
            window.pulseFrames.push({
              time,
              meshGlow,
              crown: crownReach / crownCount,
            });
            crownCount = 0;
            crownReach = 0;
          } else if (this.lineWidth >= 3.5) {
            meshGlow = this.lineWidth;
          }
        } else if (
          mode === "oscilloscope" &&
          this.lineWidth === 9 &&
          vertices?.[0][0] === 0
        ) {
          const ys = vertices.map(([, y]) => y);
          window.pulseFrames.push({
            time,
            waveHeight: Math.max(...ys) - Math.min(...ys),
          });
        } else if (
          mode === "mandala" &&
          vertices?.length &&
          this.lineWidth === 8
        ) {
          const tips = vertices.filter(
            (point, i) => !point[2] && vertices[i + 1]?.[2],
          );
          const petal =
            tips.reduce((total, [x, y]) => total + Math.hypot(x, y), 0) /
            tips.length;
          window.pulseFrames.push({ time, petal });
        }
      }
      return path ? stroke.call(this, path) : stroke.call(this);
    };
    CanvasRenderingContext2D.prototype.arc = function (x, y, r, ...rest) {
      if (this.canvas.id === "mpVisualizer") {
        const mode = this.canvas.closest("#xpMediaPlayer").dataset.visMode;
        if (mode === "oscilloscope") window.scopeArcs++;
      }
      return arc.call(this, x, y, r, ...rest);
    };
  });
  async function measureTunnel(time) {
    await player.locator("#mpAudio").evaluate((audio, t) => {
      audio.currentTime = t;
    }, time);
    await page.waitForFunction(
      (t) => document.querySelector("#mpAudio").currentTime > t + 1.65,
      time,
    );
    return page.evaluate((start) => {
      const frames = window.pulseFrames.filter(
        (frame) => frame.time > start + 0.9 && frame.time < start + 1.65,
      );
      let distance = 0;
      let seconds = 0;
      for (let i = 1; i < frames.length; i++) {
        const advance = frames[i].radius - frames[i - 1].radius;
        if (advance < 0) continue; // End of a ring cycle.
        distance += advance;
        seconds += frames[i].clock - frames[i - 1].clock;
      }
      return {
        ratio:
          frames.reduce((total, frame) => total + frame.ratio, 0) /
          frames.length,
        growth: distance / seconds,
      };
    }, time);
  }
  const quiet = await measureTunnel(9);
  const loud = await measureTunnel(14);
  const silent = await measureTunnel(32);
  assert.ok(
    quiet.ratio > silent.ratio + 0.09 &&
      loud.ratio > quiet.ratio + 0.04 &&
      loud.ratio - quiet.ratio < 0.19,
    `tunnel reacts to quiet and loud tones (${JSON.stringify({ quiet, loud, silent })})`,
  );
  assert.ok(
    quiet.growth > silent.growth + 5 && loud.growth > quiet.growth + 3,
    `the ring expands faster when sound increases (${JSON.stringify({ quiet, loud, silent })})`,
  );
  console.log(
    "PASS ring shape and outward speed follow quiet and loud sounds",
    { silent, quiet, loud },
  );

  for (const [mode, checks] of [
    ["tunnel", { tremor: 1.8, trail: 4 }],
    ["oscilloscope", { waveHeight: 32 }],
    ["ambience", { meshGlow: 0.8, crown: 20 }],
    ["mandala", { petal: 65 }],
  ]) {
    await selectMode(mode);
    await player.locator("#mpAudio").evaluate((audio) => {
      audio.currentTime = 4.25;
    });
    await page.waitForFunction(
      () => document.querySelector("#mpAudio").currentTime > 4.4,
    );
    await page.evaluate(() => {
      window.pulseFrames.length = 0;
    });
    await page.waitForFunction(
      () => document.querySelector("#mpAudio").currentTime > 7.15,
    );
    const frames = await page.evaluate(() => window.pulseFrames.slice());
    const phase = (frame) => (frame.time - 4) % 0.7;
    const hits = frames.filter(
      (frame) => phase(frame) > 0.04 && phase(frame) < 0.26,
    );
    const gaps = frames.filter(
      (frame) => phase(frame) > 0.46 && phase(frame) < 0.67,
    );
    assert.ok(
      hits.length >= 4 && gaps.length >= 4,
      `${mode} captures both parts of the beat`,
    );
    if (mode === "tunnel") {
      assert.ok(
        hits.some(({ dx }) => dx > 1) && hits.some(({ dx }) => dx < -1),
        "the intact ring moves to both sides of its center on bass attacks",
      );
    }
    const average = (rows, key) =>
      rows.reduce((sum, row) => sum + row[key], 0) / rows.length;
    for (const [feature, difference] of Object.entries(checks)) {
      const hit = average(hits, feature);
      const gap = average(gaps, feature);
      assert.ok(
        hit > gap + difference,
        `${mode} ${feature} responds to bass attacks (${hit} vs ${gap})`,
      );
      console.log("PASS beat response", { mode, feature, hit, gap });
    }
  }
  await selectMode("oscilloscope");
  await assertMoving("oscilloscope", "without the reticle");
  assert.equal(await page.evaluate(() => window.scopeArcs), 0);

  await player.locator("#btnPlayPause").click();
  for (const [mode] of modes) {
    await selectMode(mode);
    await assertMoving(mode, "while paused");
    await canvas.screenshot({ path: path.join(root, mode + "-paused.png") });
  }
  assert.ok(await player.locator("#mpAudio").evaluate((audio) => audio.paused));
  console.log("PASS all five presets animate while paused");

  await selectMode("spectrum");
  await player.locator("#mpAudio").evaluate((audio) => {
    audio.currentTime = 32;
  });
  await player.locator("#btnPlayPause").click();
  await page.waitForFunction(() => {
    const audio = document.querySelector("#mpAudio");
    const analyser = window.testAnalyser;
    const pcm = new Float32Array(analyser.fftSize);
    analyser.getFloatTimeDomainData(pcm);
    return (
      !audio.paused && audio.currentTime > 32.2 && pcm.every((v) => v === 0)
    );
  });
  await assertMoving("spectrum", "during silent PCM");
  console.log("PASS silent playback uses the idle animation");

  await page.emulateMedia({ reducedMotion: "reduce" });
  await player.locator("#btnMute").click();
  await page.waitForTimeout(100);
  const muted = await snapshot();
  await page.waitForTimeout(150);
  assert.deepEqual(await snapshot(), muted);
  assert.ok(muted.lit > 100);
  await player.locator("#btnPlayPause").click();
  await player.locator("#btnToggleVis").click();
  assert.ok(
    (await snapshot()).lit > 100,
    "paused preset switch draws a still frame",
  );
  console.log("PASS reduced-motion mode keeps a visible still frame");
  assert.deepEqual(errors, []);
} finally {
  console.log("ARTIFACTS", root);
  await app.close();
}
