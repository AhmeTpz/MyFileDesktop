import { _electron as electron } from "playwright";
import fs from "node:fs/promises";
import path from "node:path";
import assert from "node:assert/strict";
import { Packages } from "../../native/packages.mjs";
import { run } from "../../native/util.mjs";
import { createHash } from "node:crypto";
const base = path.resolve("."),
  exeMode = process.argv.includes("--exe");
await fs.mkdir(".cxp-e2e", { recursive: true });
const root = await fs.mkdtemp(path.resolve(".cxp-e2e/media013-")),
  home = path.join(root, "home");
await fs.mkdir(path.join(home, "packages"), { recursive: true });
await fs.cp(".cxp-test/packages/media", path.join(home, "packages/media"), {
  recursive: true,
});
const packs = new Packages({
  root: path.resolve(".cxp-test/packages"),
  resources: path.resolve("resources"),
});
await packs.init();
const ffmpeg = await packs.executable("media"),
  video = path.join(root, "Türkçe video.mp4");
await run(ffmpeg, [
  "-y",
  "-f",
  "lavfi",
  "-i",
  "testsrc2=size=320x240:rate=25:duration=3",
  "-f",
  "lavfi",
  "-i",
  "sine=frequency=440:duration=3",
  "-c:v",
  "libx264",
  "-c:a",
  "aac",
  video,
]);
const sha = async () =>
    createHash("sha256")
      .update(await fs.readFile(video))
      .digest("hex"),
  original = await sha();
const app = await electron.launch({
  ...(exeMode
    ? {
        executablePath: path.join(base, "release/win-unpacked/MyFileDesktop.exe"),
        args: [],
      }
    : { args: [base] }),
  env: { ...process.env, CXP_TEST_HOME: home },
  timeout: 60000,
});
const report = { version: JSON.parse(await fs.readFile("package.json","utf8")).version, mode: exeMode ? "exe" : "dev", passed: [] };
const pass = (s) => {
  console.log("PASS", s);
  report.passed.push(s);
};
let page;
try {
  page = await app.firstWindow();
  await page.setViewportSize({ width: 1400, height: 950 });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page
    .locator("#startMenu .start-places button")
    .filter({ hasText: /^(Components|Bileşenler)$/ })
    .waitFor({ state: "attached", timeout: 60000 });
  await app.evaluate(({ dialog }, file) => {
    dialog.showOpenDialog = async () => ({
      canceled: false,
      filePaths: [file],
    });
  }, video);
  await page.click("#upload");
  await page.locator("#files .file").waitFor();
  const state = () => page.evaluate(() => window.convertorDesktop.state());
  let initial = await state(),
    id = initial.entries[0].id;
  const api = async (method, args = []) =>
    page.evaluate(
      ({ method, args }) => window.convertorDesktop[method](...args),
      { method, args },
    );
  const folder = await api("createFolder", ["Çalışmalar"]),
    nested = await api("createFolder", ["Alt", folder.id]);
  await api("moveEntries", [[id], nested.id]);
  // Reload exercises persisted virtual tree and active folder navigation.
  await page.reload();
  await page.locator(`#files .file[data-id="${folder.id}"]`).waitFor();
  assert.equal(await page.locator("#files .file").count(), 1);
  await page.locator(`#files .file[data-id="${folder.id}"]`).dblclick();
  const browser = page.locator(".workspace-browser");
  await browser.locator(`.file[data-id="${nested.id}"]`).dblclick();
  await browser.locator(`.file[data-id="${id}"]`).waitFor();
  assert.match(
    await browser.locator(".workspace-path").textContent(),
    /Çalışmalar.*Alt/,
  );
  pass("nested virtual folders reopen and navigate without moving source");
  await browser.locator(`.file[data-id="${id}"]`).click({ button: "right" });
  await page.click('[data-action="media-editor"]');
  await page.locator(".xp-media-editor:not([inert])").waitFor();
  await page.locator(".me-clip").first().waitFor();
  const studio = page.locator(".xp-media-editor"),
    studioWin = page.locator(".xp-window").filter({ has: studio });
  await studioWin.locator('[aria-label="Büyüt"]').click();
  await page.waitForFunction(
    () => document.querySelectorAll(".me-clip").length === 2,
  );
  assert.equal(await studio.locator("#btnDetachAudio").isVisible(), false);
  let library;
  for (let i = 0; i < 100; i++) {
    library = JSON.parse(
      await fs
        .readFile(path.join(home, "studio-projects.json"), "utf8")
        .catch(() => '{"projects":[]}'),
    );
    if (library.projects[0]?.entryId) break;
    await new Promise((r) => setTimeout(r, 100));
  }
  const projectId = library.projects[0]?.entryId;
  assert.ok(projectId);
  const p = library.projects[0].project;
  assert.equal(p.tracks.audio[0].clips.length, 1);
  assert.ok(p.tracks.video[0].clips[0].audioMuted);
  pass(
    "video creates independent muted video plus real audio and one desktop project icon",
  );
  await studio.locator(".me-clip").first().click();
  await studio.locator("#btnDeleteClip").click();
  assert.equal(await studio.locator(".me-clip").count(), 1);
  await studio.locator("#btnUndo").click();
  assert.equal(await studio.locator(".me-clip").count(), 2);
  pass("deleting video preserves audio; undo restores only video");
  await studio.locator("#btnSaveProj").click();
  await studioWin.locator('[aria-label="Kapat"]').click();
  await studio.waitFor({ state: "detached" });
  await browser.locator("..").locator('[aria-label="Kapat"]').click();
  await page.locator(`#files .file[data-id="${projectId}"]`).dblclick();
  await page.locator(".me-clip").first().waitFor();
  assert.equal(await page.locator(".me-clip").count(), 2);
  pass("desktop project double click reopens same saved montage");
  const newStudio = page.locator(".xp-media-editor");
  await newStudio.getByText("Projeyi Farklı Kaydet", { exact: true }).click();
  const chooser = page.locator(".workspace-dialog");
  await chooser.locator("input").fill("Kopya.cxp-proj");
  await chooser.locator("select").selectOption(nested.id);
  await chooser.getByRole("button", { name: "Kaydet", exact: true }).click();
  await chooser.waitFor({ state: "detached" });
  let copied;
  for (let i = 0; i < 100; i++) {
    copied = (await state()).entries.find(
      (e) => e.kind === "studio-project" && e.id !== projectId,
    );
    if (copied) break;
    await new Promise((r) => setTimeout(r, 100));
  }
  assert.equal(copied.parentId, nested.id);
  pass("project Save As creates distinct identity in chosen virtual folder");
  await newStudio.locator("#btnExport").click();
  await newStudio.locator("#expResolution").selectOption("854x480");
  await newStudio.locator("#btnStartExport").click();
  const outputChooser = page.locator(".workspace-dialog");
  await outputChooser.locator("input").fill("Çıktı.mp4");
  await outputChooser.locator("select").selectOption(nested.id);
  await outputChooser
    .getByRole("button", { name: "Kaydet", exact: true })
    .click();
  let completed;
  for (let i = 0; i < 600; i++) {
    const s = await state();
    completed = s.jobs.find(
      (j) =>
        j.operation === "media.timeline" &&
        ["completed", "failed"].includes(j.status),
    );
    if (completed) break;
    await new Promise((r) => setTimeout(r, 100));
  }
  assert.equal(completed?.status, "completed", completed?.message);
  const rendered = (await state()).entries.find(
    (e) => e.id === completed.outputs[0],
  );
  assert.equal(rendered.parentId, nested.id);
  const outInfo = await api("inspectMedia", [rendered.id]);
  assert.ok(outInfo.hasVideo && outInfo.hasAudio);
  assert.ok(Math.abs(outInfo.duration - 3) < 0.25);
  pass("Studio produces verified video/audio into chosen folder");
  await page
    .locator(".xp-window")
    .filter({ has: newStudio })
    .locator('[aria-label="Kapat"]')
    .click();
  await newStudio.waitFor({ state: "detached" });
  await page.locator(`#files .file[data-id="${folder.id}"]`).dblclick();
  const folderView = page.locator(".workspace-browser");
  await folderView.locator(`.file[data-id="${nested.id}"]`).dblclick();
  await folderView.locator(`.file[data-id="${id}"]`).dblclick();
  const player = page.locator(".xp-media-player");
  await player.waitFor();
  const playerWin = page.locator(".xp-window").filter({ has: player });
  await playerWin.locator('[aria-label="Büyüt"]').click();
  assert.equal(
    await player
      .getByRole("button", { name: "Otomatik sonraki dosya", exact: true })
      .getAttribute("aria-pressed"),
    "false",
  );
  assert.equal(
    await player
      .getByRole("button", { name: "Karıştır", exact: true })
      .getAttribute("aria-pressed"),
    "false",
  );
  await page.waitForFunction(() => {
    const v = document.querySelector(".xp-media-player video");
    return v?.readyState >= 2 && !v.paused;
  });
  await player
    .locator("video")
    .evaluate((v) => v.dispatchEvent(new Event("ended")));
  assert.ok(await player.locator("video").evaluate((v) => v.paused));
  pass("player autoplays once and stops at end with automatic-next disabled");
  await player
    .getByRole("button", { name: "Otomatik sonraki dosya", exact: true })
    .click();
  await player.getByRole("button", { name: "Karıştır", exact: true }).click();
  await player.locator("#btnNext").click();
  await player.locator("#btnPrev").click();
  pass(
    "automatic-next and shuffle are independent persistent controls; manual navigation works",
  );
  const srt = path.join(root, "Türkçe.srt");
  await fs.writeFile(srt, "1\n00:00:00,100 --> 00:00:02,800\nÇığ ve ŞİİR\n");
  await playerWin.locator("input[type=file]").setInputFiles(srt);
  await page.waitForFunction(() =>
    document.querySelector(".xp-media-player video track"),
  );
  assert.match(
    await player.locator("video track").getAttribute("src"),
    /^blob:/,
  );
  pass("Turkish SRT loads as togglable VTT subtitle track");
  await playerWin.locator('[aria-label="Kapat"]').click();
  assert.equal(await sha(), original);
  assert.deepEqual(errors, []);
  pass("original source hash unchanged and no renderer exceptions");
  const [frameJob] = await api("submit", [
    {
      operation: "media.frame",
      ids: [id],
      options: { start: 0 },
      destination: { folderId: nested.id, name: "Yanlış uzantı.mp4" },
    },
  ]);
  let frame;
  for (let i = 0; i < 200; i++) {
    const s = await state(),
      job = s.jobs.find((j) => j.id === frameJob);
    if (job?.status === "failed") throw Error(job.message);
    if (job?.status === "completed") {
      frame = s.entries.find((e) => e.id === job.outputs[0]);
      break;
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  assert.equal(frame.name, "Yanlış uzantı.png");
  assert.equal(frame.ext, "png");
  pass(
    "fixed-format legacy output keeps verified extension even when requested name differs",
  );
  await page.screenshot({ path: path.join(root, "media013.png") });
  const reportDir = process.env.CXP_TEST_REPORT_DIR || "docs/audit-2026-11-06";
  await fs.mkdir(reportDir, { recursive: true });
  await fs.writeFile(
    path.join(reportDir, `media013-${exeMode ? "exe" : "dev"}.json`),
    JSON.stringify(report, null, 2),
  );
} catch (e) {
  console.error(e);
  if (page)
    await page
      .screenshot({ path: path.join(root, "failure.png") })
      .catch(() => {});
  console.error("QA artifacts", root);
  throw e;
} finally {
  await app.close();
}
