import { _electron as electron } from "playwright";
import fs from "node:fs/promises";
import path from "node:path";
import assert from "node:assert/strict";
import { Packages } from "../../native/packages.mjs";
import { run } from "../../native/util.mjs";
const base = path.resolve("."),
  exeMode = process.argv.includes("--exe");
await fs.mkdir(".cxp-e2e", { recursive: true });
const root = await fs.mkdtemp(path.resolve(".cxp-e2e/recovery013-")),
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
const media = await packs.executable("media"),
  file = path.join(root, "Eski video.wmv"),
  short = path.join(root, "Kısa.wma");
await run(media, [
  "-y",
  "-f",
  "lavfi",
  "-i",
  "testsrc2=size=176x144:rate=25:duration=2",
  "-f",
  "lavfi",
  "-i",
  "sine=frequency=440:duration=2",
  "-c:v",
  "wmv2",
  "-c:a",
  "wmav2",
  "-shortest",
  file,
]);
await run(media, [
  "-y",
  "-f",
  "lavfi",
  "-i",
  "sine=frequency=440:duration=0.2",
  "-c:a",
  "wmav2",
  short,
]);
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
let page;
const passed = [];
const pass = (s) => {
  console.log("PASS", s);
  passed.push(s);
};
try {
  page = await app.firstWindow();
  await page.setViewportSize({ width: 1400, height: 950 });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.locator("#transfer-import").waitFor({ timeout: 60000 });
  const api = (method, args = []) =>
    page.evaluate(
      ({ method, args }) => window.convertorDesktop[method](...args),
      { method, args },
    );
  const entry = await api("saveBlob", [
    Array.from(await fs.readFile(file)),
    "Eski video.wmv",
  ]);
  await page.locator(`#files .file[data-id="${entry.id}"]`).dblclick();
  const player = page.locator(".xp-media-player"),
    playerWin = page.locator(".xp-window").filter({ has: player });
  await playerWin
    .getByRole("button", { name: "Uyumlu önizleme hazırla", exact: true })
    .waitFor();
  await playerWin
    .getByRole("button", { name: "Uyumlu önizleme hazırla", exact: true })
    .click();
  await page.waitForFunction(
    () => document.querySelector(".xp-media-player video")?.readyState >= 2,
  );
  let state = await api("state");
  const proxy = state.jobs.find((j) => j.previewURL);
  assert.ok(proxy);
  assert.equal(state.entries.length, 1);
  pass("unsupported WMV player prepares a real temporary playable proxy");
  await player.locator("#btnOpenEditor").click();
  const studio = page.locator(".xp-media-editor"),
    studioWin = page.locator(".xp-window").filter({ has: studio });
  await studio.locator(".me-clip").first().waitFor();
  await studio.locator(".studio-proxy").waitFor({ timeout: 30000 });
  await studio.locator(".studio-proxy").click();
  await studio.locator(".studio-proxy").waitFor({ state: "hidden" });
  await page.waitForFunction(
    () => document.querySelector("#meMonitorVideo")?.readyState >= 2,
  );
  state = await api("state");
  assert.equal(state.jobs.filter((j) => j.mediaPreview).length, 1);
  pass(
    "Studio reuses revision-matched player proxy and keeps original sources for output",
  );
  let project;
  for (let i = 0; i < 100; i++) {
    project = (await api("state")).entries.find(
      (e) => e.kind === "studio-project",
    );
    if (project) break;
    await new Promise((r) => setTimeout(r, 100));
  }
  const data = await page.evaluate(
    async (id) =>
      JSON.parse(await (await fetch(`cxp://app/asset/${id}`)).text()),
    project.id,
  );
  data.project.id = "proj-recovery";
  delete data.project.workspaceEntryId;
  data.project.name = "Eksik proje";
  data.sources[0].path = path.join(root, "bulunamayan.wmv");
  const broken = await api("saveBlob", [
    Array.from(Buffer.from(JSON.stringify(data))),
    "Eksik proje.cxp-proj",
  ]);
  const currentName = await studio.locator("#studioName").inputValue();
  const opened = await api("openStudioProjectEntry", [broken.id]);
  assert.equal(opened.issues.length, 1);
  assert.equal(await studio.locator("#studioName").inputValue(), currentName);
  const tooShort = await api("saveBlob", [
    Array.from(await fs.readFile(short)),
    "Kısa.wma",
  ]);
  await assert.rejects(
    api("openStudioProjectEntry", [
      broken.id,
      { [data.sources[0].id]: tooShort.id },
    ]),
    /uygun değil/,
  );
  assert.equal(await studio.locator("#studioName").inputValue(), currentName);
  pass(
    "missing and too-short/wrong-kind relinks leave current project unchanged",
  );
  await studioWin.locator('.xp-window-controls [aria-label="Küçült"]').click();
  await playerWin.locator('.xp-window-controls [aria-label="Küçült"]').click();
  await page.locator(`#files .file[data-id="${broken.id}"]`).dblclick();
  const relink = page.locator(".studio-relink");
  await relink.waitFor();
  await app.evaluate(({ dialog }, source) => {
    dialog.showOpenDialog = async () => ({
      canceled: false,
      filePaths: [source],
    });
  }, file);
  await relink
    .getByRole("button", { name: "Dosyayı bul", exact: true })
    .click();
  await relink
    .getByRole("button", { name: "Yeniden bağla", exact: true })
    .click();
  await relink.waitFor({ state: "detached" });
  assert.equal(await studio.locator("#studioName").inputValue(), "Eksik proje");
  assert.equal(await studio.locator(".me-clip").count(), 2);
  pass(
    "explicit relink validates media and opens recovered project without duplicate audio",
  );
  await studioWin.locator('.xp-window-controls [aria-label="Kapat"]').click();
  await studio.waitFor({ state: "detached" });
  await page.locator('#windowTasks button[title="Eski video.wmv"]').click();
  await playerWin.locator('.xp-window-controls [aria-label="Kapat"]').click();
  assert.deepEqual(errors, []);
  await fs.mkdir("docs/audit-2026-11-06", { recursive: true });
  await fs.writeFile(
    `docs/audit-2026-11-06/recovery013-${exeMode ? "exe" : "dev"}.json`,
    JSON.stringify({ version: JSON.parse(await fs.readFile("package.json","utf8")).version, passed }, null, 2),
  );
} catch (e) {
  console.error("QA artifacts", root);
  if (page)
    await page
      .screenshot({ path: path.join(root, "failure.png") })
      .catch(() => {});
  throw e;
} finally {
  await app.close();
}
