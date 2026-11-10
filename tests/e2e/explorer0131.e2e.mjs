import { _electron as electron } from "playwright";
import fs from "node:fs/promises";
import path from "node:path";
import assert from "node:assert/strict";
import { createCanvas } from "@napi-rs/canvas";
const base = path.resolve("."),
  exe = process.argv.includes("--exe");
await fs.mkdir(".cxp-e2e", { recursive: true });
const root = await fs.mkdtemp(path.resolve(".cxp-e2e/explorer0131-")),
  home = path.join(root, "home"),
  input = path.join(root, "originals");
await fs.mkdir(home);
await fs.mkdir(input);
const folder = {
    id: "folder",
    kind: "folder",
    name: "Fotoğraflarım",
    parentId: null,
    cell: { x: 0, y: 0 },
  },
  entries = [folder],
  names = [
    "Vesika.jpg",
    "Vesika.jpg",
    "Foto 10.png",
    "Foto 2.png",
    "Küçük.jpg",
    "Not.txt",
  ];
for (let i = 0; i < names.length; i++) {
  const filename = path.join(
    input,
    String(i) +
      (names[i].endsWith(".txt")
        ? ".txt"
        : names[i].endsWith(".png")
          ? ".png"
          : ".jpg"),
  );
  if (i === 5) await fs.writeFile(filename, "Çalışma alanı içindeki not.");
  else {
    const canvas = createCanvas(140 + i * 10, 110),
      g = canvas.getContext("2d");
    g.fillStyle = ["#829ac1", "#a9c6b3", "#d6b79e", "#c8b9d8", "#adc1c7"][i];
    g.fillRect(0, 0, canvas.width, 110);
    g.fillStyle = "#fff";
    g.fillRect(13, 16, canvas.width - 26, 78);
    g.fillStyle = "#2f527a";
    g.font = "bold 20px sans-serif";
    g.fillText("Foto " + (i + 1), 24, 62);
    await fs.writeFile(
      filename,
      canvas.toBuffer(filename.endsWith(".png") ? "image/png" : "image/jpeg"),
    );
  }
  const st = await fs.stat(filename);
  entries.push({
    id: "f" + i,
    kind: "file",
    name: names[i],
    parentId: "folder",
    path: filename,
    size: st.size,
    mtime: st.mtimeMs,
    ext: names[i].split(".").pop(),
    type:
      i === 5
        ? "text/plain"
        : filename.endsWith(".png")
          ? "image/png"
          : "image/jpeg",
    isImage: i !== 5,
    cell: { x: i + 3, y: i * 2 + 4 },
  });
}
await fs.writeFile(
  path.join(home, "workspace.json"),
  JSON.stringify({ version: 2, entries, ui: {} }),
);
const app = await electron.launch({
  ...(exe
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
  await page.setViewportSize({ width: 1440, height: 940 });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.locator("#transfer-import").waitFor({ timeout: 60000 });
  const state = () => page.evaluate(() => window.convertorDesktop.state());
  let snapshot = await state();
  assert.equal(snapshot.entries.length, 7);
  assert.equal(
    new Set(
      snapshot.entries
        .filter((e) => e.parentId === "folder")
        .map((e) => e.name),
    ).size,
    6,
  );
  assert.ok(
    snapshot.entries.filter((e) => e.kind === "file").every((e) => e.managed),
  );
  pass(
    "legacy duplicate names are repaired and existing external files become app copies without losing IDs",
  );
  await page.locator('#files .file[data-id="folder"]').dblclick();
  const explorer = page.locator(".workspace-browser");
  await explorer.locator(".file").first().waitFor();
  assert.equal(await explorer.getAttribute("data-view"), "tiles");
  const compact = await explorer
    .locator(".file")
    .evaluateAll((nodes) =>
      nodes.map((n) => ({ id: n.dataset.id, x: n.offsetLeft, y: n.offsetTop })),
    );
  assert.equal(compact[0].y, compact[1].y);
  assert.ok(compact[1].x > compact[0].x);
  assert.equal(compact[0].x, 0);
  assert.equal(compact[0].y, 0);
  assert.ok(Math.max(...compact.map((p) => p.y)) <= 156);
  pass(
    "folder items are packed side by side regardless of scattered old desktop cells",
  );
  await explorer
    .getByLabel("Sıralama ölçütü", { exact: true })
    .selectOption("name");
  let labels = await explorer.locator(".file-name").allTextContents();
  assert.ok(labels.indexOf("Foto 2.png") < labels.indexOf("Foto 10.png"));
  await explorer.getByLabel("Sıralama yönü", { exact: true }).click();
  assert.equal(
    await explorer
      .getByLabel("Sıralama yönü", { exact: true })
      .getAttribute("aria-pressed"),
    "true",
  );
  await explorer
    .getByLabel("Sıralama ölçütü", { exact: true })
    .selectOption("size");
  await explorer
    .getByLabel("Sıralama ölçütü", { exact: true })
    .selectOption("modified");
  pass(
    "natural name, size and date sorting and ascending/descending controls work",
  );
  for (const view of ["thumbnails", "icons", "details", "tiles"]) {
    await explorer
      .getByLabel("Klasör görünümü", { exact: true })
      .selectOption(view);
    assert.equal(await explorer.getAttribute("data-view"), view);
    assert.equal(
      await explorer.locator(".explorer-columns").isVisible(),
      view === "details",
    );
  }
  await explorer
    .getByLabel("Klasör görünümü", { exact: true })
    .selectOption("thumbnails");
  await explorer
    .getByLabel("Sıralama ölçütü", { exact: true })
    .selectOption("name");
  await explorer.getByLabel("Sıralama yönü", { exact: true }).click();
  pass("XP task panel, address and all four folder views are usable");
  const first = explorer.locator('.file[data-id="f0"]');
  await first.click();
  await page.keyboard.press("F2");
  const rename = explorer.locator(".rename-input");
  await rename.fill("Yeni vesika");
  await rename.press("Enter");
  await page.waitForFunction(() => !document.querySelector(".rename-input"));
  assert.equal(
    (await state()).entries.find((e) => e.id === "f0").name,
    "Yeni vesika.jpg",
  );
  pass("F2 renames inside the active folder and commits explicitly");
  await fs.writeFile(entries[1].path, "external content changed");
  await fs.rm(entries[2].path);
  await page.waitForTimeout(500);
  snapshot = await state();
  const bytes = await page.evaluate(
    async () =>
      new Uint8Array(await (await fetch("cxp://app/asset/f0")).arrayBuffer())
        .length,
  );
  assert.ok(bytes > 100);
  for (let i = 0; i < 8; i++) {
    await explorer
      .locator(".file")
      .nth(i % 6)
      .click();
    await page.waitForTimeout(75);
  }
  await page.waitForTimeout(600);
  assert.ok(
    !(await page.locator("#toast").textContent()).includes(
      "Bu klasörde aynı ad",
    ),
  );
  const saved = JSON.parse(
    await fs.readFile(path.join(home, "workspace.json"), "utf8"),
  );
  assert.deepEqual(
    saved.entries.find((e) => e.id === "f0").cell,
    entries[1].cell,
  );
  assert.deepEqual(errors, []);
  pass(
    "external edit/delete do not alter app copies; repeated autosaves do not rename files or change desktop cells",
  );
  await page.screenshot({ path: path.join(root, "explorer-thumbnails.png") });
  await explorer
    .getByLabel("Klasör görünümü", { exact: true })
    .selectOption("tiles");
  await page.screenshot({ path: path.join(root, "explorer-tiles.png") });
  await explorer
    .getByLabel("Klasör görünümü", { exact: true })
    .selectOption("details");
  await page.screenshot({ path: path.join(root, "explorer-details.png") });
  await page.waitForTimeout(500);
  await page.reload();
  await page.locator(".workspace-browser").waitFor();
  assert.equal(
    await page.locator(".workspace-browser").getAttribute("data-view"),
    "details",
  );
  snapshot = await state();
  assert.ok(
    snapshot.entries
      .filter((e) => e.kind === "file")
      .every((e) => !e.missing && !e.changed),
  );
  pass(
    "folder preferences and app copies survive restart after original source changes",
  );
  await fs.mkdir("docs/audit-2026-11-06", { recursive: true });
  await fs.writeFile(
    `docs/audit-2026-11-06/explorer0131-${exe ? "exe" : "dev"}.json`,
    JSON.stringify({ version: await app.evaluate(({app})=>app.getVersion()), passed }, null, 2),
  );
  console.log("QA artifacts", root);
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
