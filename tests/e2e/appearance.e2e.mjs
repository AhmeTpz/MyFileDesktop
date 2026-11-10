import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { _electron } from "playwright";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { PDFDocument } from "pdf-lib";
import { operations } from "../../shared/catalog.js";
import { fileFamily } from "../../file-icons.js";

for (const ext of new Set(operations.flatMap(({ extensions }) => extensions))) {
  if (ext !== "*")
    assert.notEqual(fileFamily({ name: `sample.${ext}` }), "generic", ext);
}
await fs.mkdir(".cxp-e2e", { recursive: true });
const folder = await fs.mkdtemp(path.resolve(".cxp-e2e/appearance-"));
const samples = {
  "Document.DOCX": "icon test",
  "Slides.odp": "icon test",
  "Sheet.xls": "icon test",
  "Text.srt": "00:00:01,000 --> 00:00:03,000\nCaption",
  "Archive.7z": "icon test",
  "Unknown.custom": "icon test",
  "Broken.png": "invalid image",
  "Broken.mp4": "invalid video",
  "Sound.ogg": "audio icon fixture",
  "Sound.m4a": "audio icon fixture",
  "Kaydet.txt": "Kaydet",
};
for (const [name, width, height] of [
  ["Landscape.png", 160, 95],
  ["Portrait.png", 95, 160],
]) {
  const image = createCanvas(width, height);
  const brush = image.getContext("2d");
  brush.fillStyle = name.startsWith("L") ? "#41769d" : "#c4754e";
  brush.fillRect(0, 0, width, height);
  samples[name] = image.toBuffer("image/png");
}
const pdf = await PDFDocument.create();
pdf.addPage().drawText("Kaydet", { x: 100, y: 400 });
pdf.addPage().drawText("Page two", { x: 100, y: 400 });
samples["Proof.pdf"] = await pdf.save();
const wav = Buffer.alloc(44 + 32000);
wav.write("RIFF");
wav.writeUInt32LE(wav.length - 8, 4);
wav.write("WAVEfmt ", 8);
wav.writeUInt32LE(16, 16);
wav.writeUInt16LE(1, 20);
wav.writeUInt16LE(1, 22);
wav.writeUInt32LE(8000, 24);
wav.writeUInt32LE(16000, 28);
wav.writeUInt16LE(2, 32);
wav.writeUInt16LE(16, 34);
wav.write("data", 36);
wav.writeUInt32LE(32000, 40);
samples["Sound.wav"] = wav;
const videos = {
  "Clip.webm": process.env.CXP_APPEARANCE_VIDEO,
  "Clip.mp4": process.env.CXP_APPEARANCE_MP4,
};
for (const [name, source] of Object.entries(videos)) {
  if (source) samples[name] = await fs.readFile(source);
}
const paths = [];
for (const [name, bytes] of Object.entries(samples)) {
  const file = path.join(folder, name);
  await fs.writeFile(file, bytes);
  paths.push(file);
}

const exe = process.argv[2];
const app = await _electron.launch({
  ...(exe
    ? { executablePath: path.resolve(exe), args: [] }
    : { args: [path.resolve(".")] }),
  env: { ...process.env, CXP_TEST_HOME: path.join(folder, "profile") },
  timeout: 60000,
});
try {
  const page = await app.firstWindow();
  await app.evaluate(({ dialog }) => {
    dialog.showMessageBoxSync = () => 1;
  });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const tile = (name) => page.locator(`#files .file[title="${name}"]`);
  const settings = page.locator("#appearance-dialog");
  async function checkBrandVector(selector, inspectPalette = false) {
    const vector = page.locator(selector);
    await vector.waitFor();
    assert.equal(
      await vector.evaluate((el) => el.namespaceURI),
      "http://www.w3.org/2000/svg",
    );
    for (const layer of [
      "brand-cards",
      "brand-center-card",
      "brand-center-mark",
    ]) {
      assert.ok(
        await vector
          .locator(`use[href="#${layer}"]`)
          .evaluate(
            (use) =>
              getComputedStyle(use).display !== "none" &&
              use.getBBox().width > 0,
          ),
        `visible layer ${layer} in ${selector}`,
      );
    }
    if (!inspectPalette) return;
    const tone = await vector.evaluate((el) =>
      getComputedStyle(el).getPropertyValue("--brand-audio").trim(),
    );
    const [r, g, b] = tone
      .slice(1)
      .match(/../g)
      .map((hex) => parseInt(hex, 16));
    const image = await loadImage(await vector.screenshot());
    const context = createCanvas(image.width, image.height).getContext("2d");
    context.drawImage(image, 0, 0);
    const pixels = context.getImageData(0, 0, image.width, image.height).data;
    let matching = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      if (pixels[i] === r && pixels[i + 1] === g && pixels[i + 2] === b)
        matching++;
    }
    assert.ok(matching >= 8, `visible SVG uses palette tone ${tone}`);
  }
  async function contrast(locator, description) {
    const ratio = await locator.evaluate((el) => {
      const channels = (s) => s.match(/[\d.]+/g)?.map(Number) || [];
      const lum = (rgb) =>
        rgb
          .slice(0, 3)
          .map((n) => n / 255)
          .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
          .reduce(
            (value, item, i) => value + item * [0.2126, 0.7152, 0.0722][i],
            0,
          );
      const foreground = channels(getComputedStyle(el).color);
      for (let node = el; node; node = node.parentElement) {
        const style = getComputedStyle(node);
        const background = channels(style.backgroundColor);
        if (background.length === 3 || background[3] === 1) {
          const a = lum(foreground),
            b = lum(background);
          return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
        }
      }
      return 0;
    });
    assert.ok(ratio >= 4.5, `${description} contrast ${ratio.toFixed(2)}:1`);
  }
  const appearance = async () => {
    await page.locator("#start").click();
    const theme = await page.locator("html").getAttribute("data-theme");
    const mark =
      theme === "modern"
        ? ".launcher-emblem.brand-vector"
        : "#startMenu .start-profile .brand-vector";
    await checkBrandVector(mark);
    assert.equal(
      await page.locator(`${mark} [href="#brand-corner-marks"]`).count(),
      0,
    );
    await page
      .locator(
        theme === "modern" ? ".launcher-settings" : '[data-start="appearance"]',
      )
      .click();
    await settings.waitFor();
  };
  const tray = async (id) => {
    const direct = page.locator(`#tray-${id}`);
    if (await direct.isVisible()) return direct.click();
    await page.locator(".tray-overflow").click();
    await page.locator(`#tray-shortcuts-menu [data-tray-icon="${id}"]`).click();
  };
  const context = page.locator("#contextMenu");
  async function checkMediaMenu(theme, lang, mode) {
    const selected = await page
      .locator("#files .file.selected")
      .evaluateAll((items) => items.map((item) => item.dataset.id));
    for (const id of selected)
      await page.locator(`#files .file[data-id="${id}"]`).press("Space");
    await tile("Sound.wav").press("Shift+F10");
    await context
      .getByRole("button", {
        name: lang === "tr" ? "Medya Oynatıcı ile aç" : "Open in Media Player",
      })
      .waitFor();
    await context
      .getByRole("button", {
        name:
          lang === "tr" ? "Medya Stüdyosu’nda düzenle" : "Edit in Media Studio",
      })
      .waitFor();
    if (mode === "dark") {
      await page.mouse.move(0, 0);
      for (const row of await context.locator("button:not(:disabled)").all()) {
        await contrast(row, `${theme} ${lang} ${await row.textContent()}`);
      }
    }
    if (theme === "modern" && mode === "dark" && lang === "en") {
      await page.screenshot({
        path: path.join(folder, "modern-dark-context.png"),
      });
    }
    await page.keyboard.press("Escape");
  }
  await page.locator("#tray-player").waitFor({ state: "attached" });
  assert.equal(page.url(), "cxp://app/index.html");
  if (exe && process.platform === "win32") {
    const hwnd = await app.evaluate(({ BrowserWindow }) => {
      const handle = BrowserWindow.getAllWindows()[0].getNativeWindowHandle();
      return String(
        handle.length === 8 ? handle.readBigUInt64LE() : handle.readUInt32LE(),
      );
    });
    const iconPath = path.join(folder, "window-icon.png");
    execFileSync(
      "powershell.exe",
      [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        `
      Add-Type -AssemblyName System.Drawing
      Add-Type @'
      using System;
      using System.Runtime.InteropServices;
      public static class WindowBrandIcon {
        [DllImport("user32.dll")]
        public static extern IntPtr SendMessage(IntPtr window, uint message, IntPtr wParam, IntPtr lParam);
      }
'@
      $handle = [WindowBrandIcon]::SendMessage([IntPtr]::new([long]$env:CXP_TEST_HWND), 0x7F, [IntPtr]::new(1), [IntPtr]::Zero)
      if ($handle -eq [IntPtr]::Zero) { throw "Window icon missing" }
      $image = [Drawing.Icon]::FromHandle($handle).ToBitmap()
      $image.Save($env:CXP_TEST_ICON_OUT, [Drawing.Imaging.ImageFormat]::Png)
      $image.Dispose()
    `,
      ],
      {
        env: {
          ...process.env,
          CXP_TEST_HWND: hwnd,
          CXP_TEST_ICON_OUT: iconPath,
        },
        timeout: 15000,
      },
    );
    const source = await loadImage("ICON.png");
    const native = await loadImage(iconPath);
    const rgb = (icon) => {
      const context = createCanvas(32, 32).getContext("2d");
      context.drawImage(icon, 0, 0, 32, 32);
      return context.getImageData(0, 0, 32, 32).data;
    };
    const expected = rgb(source);
    const difference =
      rgb(native).reduce(
        (total, value, i) => total + Math.abs(value - expected[i]),
        0,
      ) / expected.length;
    assert.ok(
      difference < 30,
      `Windows running window icon matches source PNG (${difference.toFixed(2)})`,
    );
  }
  assert.equal(
    await page.locator('link[rel="icon"]').getAttribute("href"),
    "ICON.png",
  );
  const { version } = JSON.parse(await fs.readFile("package.json", "utf8"));
  assert.equal(
    (await page.locator("#startBottomVersion").textContent()).trim(),
    `MyFileDesktop v${version}`,
  );
  assert.equal(
    await page.locator("html").getAttribute("data-theme"),
    "classic",
  );
  assert.equal(
    await page.locator("html").getAttribute("data-color-mode"),
    "light",
  );
  await app.evaluate(({ dialog }, files) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: files });
  }, paths);
  assert.ok(await page.locator("#transfer-export").isDisabled());
  await page.locator("#transfer-import").click();
  await page.getByRole("button", { name: "Choose files", exact: true }).click();
  await tile("Landscape.png").locator(".has-preview").waitFor();
  await tile("Portrait.png").locator(".has-preview").waitFor();
  for (const [name, source] of Object.entries(videos)) {
    if (!source) continue;
    const frame = tile(name).locator(".has-preview .file-thumbnail");
    await frame.waitFor();
    assert.deepEqual(
      await frame.evaluate((img) => [img.naturalWidth, img.naturalHeight]),
      [144, 81],
    );
    assert.match(await frame.getAttribute("src"), /^data:image\/jpeg/);
  }
  for (const [name, family] of Object.entries({
    "Document.DOCX": "document",
    "Slides.odp": "slides",
    "Sheet.xls": "sheet",
    "Text.srt": "subtitle",
    "Archive.7z": "archive",
    "Unknown.custom": "generic",
    "Broken.png": "image",
    "Broken.mp4": "video",
    "Sound.wav": "audio",
    "Proof.pdf": "pdf",
  }))
    assert.equal(
      await tile(name).locator(".file-symbol").getAttribute("data-family"),
      family,
    );
  assert.ok(await tile("Broken.mp4").locator(".file-symbol > svg").isVisible());
  for (const ext of ["wav", "ogg", "m4a"]) {
    assert.equal(
      await tile(`Sound.${ext}`).locator(".file-extension").innerText(),
      ext.toUpperCase(),
    );
  }
  const slots = await page
    .locator("#files .file-symbol")
    .evaluateAll((icons) =>
      icons.map((el) => [el.offsetWidth, el.offsetHeight]),
    );
  assert.ok(slots.every(([w, h]) => w === 42 && h === 42));
  for (const name of ["Portrait.png", "Landscape.png"]) {
    const fits = await tile(name)
      .locator(".file-thumbnail")
      .evaluate((image) => {
        const frame = image.parentElement.getBoundingClientRect();
        const preview = image.getBoundingClientRect();
        return (
          preview.width <= frame.width + 1 &&
          preview.height <= frame.height + 1 &&
          getComputedStyle(image).objectFit === "contain"
        );
      });
    assert.ok(fits, `${name} must fit the shared icon box`);
  }
  assert.equal(
    await page
      .locator("#files")
      .evaluate((el) => el.style.getPropertyValue("--file-cell-height")),
    "76px",
  );
  await page.screenshot({ path: path.join(folder, "classic-light.png") });
  await tile("Sound.wav").click();
  assert.ok(await page.locator("#transfer-export").isEnabled());
  const exportDir = path.join(folder, "exported");
  await fs.mkdir(exportDir);
  await app.evaluate(({ dialog }, destination) => {
    dialog.showOpenDialog = async () => ({
      canceled: false,
      filePaths: [destination],
    });
  }, exportDir);
  await page.locator("#transfer-export").click();
  await page.getByText("1 item exported.", { exact: true }).waitFor();
  assert.deepEqual(await fs.readFile(path.join(exportDir, "Sound.wav")), wav);
  await page.locator("#tray-player").click();
  await page.locator(".mp-header-bar").waitFor();
  await page.locator("#tray-player").click();
  assert.equal(await page.locator(".mp-header-bar").count(), 1);
  await page.waitForFunction(
    () => document.querySelector("#mpAudio")?.readyState >= 1,
  );
  await page.locator("#mpAudio").evaluate((audio) => {
    audio.pause();
    audio.currentTime = 0.75;
  });

  const walls = new Set();
  let xpLightBar;
  for (const theme of ["classic", "modern", "xp"]) {
    for (const mode of ["light", "dark"]) {
      await appearance();
      await settings.locator(`[value="${theme}"]`).check();
      await settings.locator(`[value="${mode}"]`).check();
      for (const lang of ["tr", "en"]) {
        await settings.locator(`[value="${lang}"]`).check();
        assert.equal(await page.locator("html").getAttribute("lang"), lang);
        await settings
          .getByRole("heading", {
            name: lang === "tr" ? "Görünüm ve Dil" : "Appearance and Language",
          })
          .waitFor();
      }
      if (mode === "dark") {
        await contrast(settings.locator("h2"), `${theme} appearance title`);
        await contrast(
          settings.locator("footer p"),
          `${theme} appearance help`,
        );
      }
      await page.keyboard.press("Escape");
      await settings.waitFor({ state: "hidden" });
      await checkBrandVector(".brand-mark.brand-vector", true);
      assert.ok(
        await page
          .locator('.brand-mark use[href="#brand-corner-marks"]')
          .evaluate(
            (layer) =>
              getComputedStyle(layer).display !== "none" &&
              layer.getBBox().width > 0,
          ),
      );
      await checkBrandVector("#start .brand-vector", theme === "xp");
      assert.equal(
        await page.locator('#start use[href="#brand-corner-marks"]').count(),
        0,
        `${theme} ${mode} Start button omits the small file-type icons`,
      );
      assert.equal(await page.locator("#start img").count(), 0);
      if (mode === "dark") {
        await contrast(
          page.locator(".desktop-guide b"),
          `${theme} desktop tip`,
        );
        await contrast(
          page.locator(".desktop-guide span"),
          `${theme} desktop hint`,
        );
      }
      await checkMediaMenu(theme, "en", mode);
      if (theme === "modern" && mode === "dark") {
        await appearance();
        await settings.locator('[value="tr"]').check();
        await page.keyboard.press("Escape");
        await checkMediaMenu(theme, "tr", mode);
        await appearance();
        await settings.locator('[value="en"]').check();
        await page.keyboard.press("Escape");
      }
      const wallpaper = await page
        .locator("#desktop")
        .evaluate((el) => getComputedStyle(el).backgroundImage);
      walls.add(wallpaper);
      if (theme === "xp") assert.match(wallpaper, /background\.jpeg/);
      const barGeometry = await page.evaluate(() =>
        [
          "#start",
          "#upload",
          "#selection",
          "#windowTasks",
          ".window-task",
          "#trayLang",
          ".tray",
        ].map((selector) => {
          const rect = document.querySelector(selector).getBoundingClientRect();
          return [rect.x, rect.y, rect.width, rect.height];
        }),
      );
      if (theme === "classic") {
        const [start, upload] = barGeometry;
        assert.equal(
          start[1],
          upload[1],
          "Classic start and add-file buttons share a top edge",
        );
        assert.equal(
          start[3],
          upload[3],
          "Classic start and add-file buttons share a height",
        );
        const strokes = await page
          .locator(
            "#brand-cards .brand-outline-dark, #brand-cards .brand-outline-light",
          )
          .evaluateAll((paths) =>
            paths.map((path) => getComputedStyle(path).stroke),
          );
        assert.deepEqual(strokes, [
          "rgb(23, 28, 25)",
          "rgb(23, 28, 25)",
          "rgb(255, 255, 255)",
          "rgb(255, 255, 255)",
        ]);
      }
      if (theme === "xp" && mode === "light") xpLightBar = barGeometry;
      if (theme === "xp" && mode === "dark") {
        assert.deepEqual(
          barGeometry,
          xpLightBar,
          "XP taskbar geometry is mode independent",
        );
      }
      if (theme === "xp" && mode === "dark") {
        await page.locator("#start").click();
        await checkBrandVector("#startMenu .start-profile .brand-vector", true);
        const parts = await page
          .locator(
            ".brand-mark.brand-vector, #start .brand-vector, #startMenu .start-profile .brand-vector",
          )
          .evaluateAll((icons) =>
            icons.map((icon) =>
              Array.from(icon.querySelectorAll("use"), (layer) =>
                layer.getAttribute("href"),
              ),
            ),
          );
        assert.deepEqual(
          parts[1],
          parts[0].filter((part) => part !== "#brand-corner-marks"),
          "XP Start button uses the desktop SVG without small file-type icons",
        );
        assert.deepEqual(
          parts[2],
          parts[1],
          "XP Start menu uses the same cards and center layers",
        );
        await page.screenshot({
          path: path.join(folder, "xp-dark-launcher.png"),
        });
        await page.locator("#start").click();
        await contrast(page.locator("#trayLang"), "XP dark language switch");
        await page.locator("#trayLang").click();
        const languages = page.locator("#langMenu");
        await languages.waitFor();
        await page.mouse.move(0, 0);
        await contrast(
          languages.locator("[data-lang=en]"),
          "XP dark English option",
        );
        await contrast(
          languages.locator("#checkEn"),
          "XP dark selected language mark",
        );
        await contrast(
          languages.locator("[data-lang=tr]"),
          "XP dark Turkish option",
        );
        await page.screenshot({
          path: path.join(folder, "xp-dark-language.png"),
        });
        await languages.locator("[data-lang=tr]").click();
        assert.equal(await page.locator("#trayLangCode").textContent(), "TR");
        await page.locator("#trayLang").click();
        await languages.locator("[data-lang=en]").click();
      }
      if (theme !== "xp") {
        const expected = theme === "modern" ? "solid" : "dotted";
        await settings.waitFor({ state: "hidden" });
        const start = await page.evaluate(() => ({
          x: Math.floor(innerWidth * 0.85),
          y: Math.floor(innerHeight * 0.49),
        }));
        assert.ok(
          await page.evaluate(({ x, y }) => {
            const hit = document.elementFromPoint(x, y);
            return (
              hit?.closest("#desktop") &&
              !hit.closest(".file, .desktop-guide, .desktop-header, .welcome")
            );
          }, start),
          "selection starts on open desktop",
        );
        await page.mouse.move(start.x, start.y);
        await page.mouse.down();
        await page.mouse.move(start.x - 100, start.y + 48, { steps: 5 });
        assert.equal(
          await page
            .locator("#desktop > .selection-box")
            .evaluate((el) => getComputedStyle(el).borderTopStyle),
          expected,
        );
        await page.mouse.up();
        const archive = tile("Archive.7z");
        await archive.press("Space");
        const selection = await archive.evaluate((el) => {
          const style = getComputedStyle(el);
          return { outline: style.outlineStyle, shadow: style.boxShadow };
        });
        if (theme === "classic") assert.equal(selection.outline, "dotted");
        else assert.notEqual(selection.shadow, "none");
        await archive.press("Space");
        if (mode === "light" || theme === "modern") {
          await page.locator("#start").click();
          const panel = page.locator("#startMenu");
          const anchor = await page.locator("#start").boundingBox();
          const placed = await panel.boundingBox();
          assert.ok(Math.abs(placed.x - anchor.x) < 1, theme);
          assert.ok(
            Math.abs(placed.y + placed.height - anchor.y + 4) < 1,
            theme,
          );
          if (theme === "classic") {
            const sizes = await page
              .locator(
                ".start-columns :is(.xp-icon,.small-system-icon,.start-addon-icon)",
              )
              .evaluateAll((icons) =>
                icons.map((el) => [el.offsetWidth, el.offsetHeight]),
              );
            assert.ok(sizes.every(([w, h]) => w === 25 && h === 25));
          }
          if (theme === "modern") {
            const search = page.getByRole("searchbox");
            const more = panel.getByRole("button", {
              name: "More tools",
              exact: true,
            });
            const convert = panel.locator('[data-launcher-command="convert"]');
            assert.ok(!(await convert.isVisible()));
            await more.click();
            assert.ok(await convert.isVisible());
            await more.click();
            await search.fill("studio");
            const matching = page.locator(
              ".launcher-group button:not([hidden])",
            );
            assert.equal(await matching.count(), 1);
            await search.press("ArrowDown");
            assert.equal(
              await matching.evaluate(
                (button) => button === document.activeElement,
              ),
              true,
            );
            await matching.press("Escape");
            assert.ok(
              await page.locator('[data-launcher-command="paint"]').isVisible(),
            );
          }
          await page.screenshot({
            path: path.join(folder, `${theme}-${mode}-launcher.png`),
          });
          await page.locator("#start").click();
        }
      }
    }
  }
  assert.equal(walls.size, 6);
  assert.equal(
    await page.locator("#mpAudio").evaluate((audio) => audio.currentTime),
    0.75,
  );

  await tile("Proof.pdf").press("Space");
  await tray("documents");
  const doc = page.locator(".pdf-pro");
  await doc.getByRole("menuitem", { name: "File", exact: true }).waitFor();
  await doc.locator(".pdf-page-card").nth(1).click();
  await doc
    .locator(".textLayer")
    .getByText("Page two", { exact: true })
    .waitFor();
  const pdfWindow = page.locator(".xp-window").filter({ has: doc });
  await pdfWindow
    .getByRole("button", { name: "Maximize", exact: true })
    .click();
  await page.locator("#tray-studio").click();
  const project = page.locator("#studioName");
  await project.fill("Kaydet");
  await appearance();
  await settings.locator('[value="modern"]').check();
  await settings.locator('[value="tr"]').check();
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => {
    const pdf = document.querySelector(".pdf-pro")?.closest(".xp-window");
    return (
      Math.abs(
        pdf?.getBoundingClientRect().bottom -
          document.querySelector(".taskbar").getBoundingClientRect().top,
      ) < 2
    );
  });
  assert.equal(await project.inputValue(), "Kaydet");
  await doc.getByRole("menuitem", { name: "Dosya", exact: true }).waitFor();
  assert.equal(
    await doc.getByRole("spinbutton", { name: "Sayfaya git" }).inputValue(),
    "2",
  );
  await page.locator(".me-studio-badge").getByText("MEDYA STÜDYOSU").waitFor();
  await appearance();
  await settings.locator('[value="en"]').check();
  await page.keyboard.press("Escape");
  await page.locator(".me-studio-badge").getByText("MEDIA STUDIO").waitFor();
  assert.equal(await project.inputValue(), "Kaydet");
  await tray("documents");
  const fileMenu = doc.getByRole("menuitem", { name: "File", exact: true });
  await contrast(fileMenu, "dark PDF menu bar");
  await fileMenu.click();
  assert.ok(
    await doc
      .locator(".pdf-menu-panel:not([hidden])")
      .evaluate((panel) => panel.scrollWidth <= panel.clientWidth + 1),
  );
  await contrast(
    doc.locator(".pdf-menu-panel:not([hidden]) button").first(),
    "dark PDF menu item",
  );
  await page.screenshot({ path: path.join(folder, "modern-dark-pdf.png") });
  await page.keyboard.press("Escape");
  await contrast(
    doc.locator(".pdf-sidebar-header > span").first(),
    "dark PDF page list title",
  );
  await contrast(
    doc.locator(".card-header > span").first(),
    "dark PDF thumbnail number",
  );
  await tray("history");
  await page.locator('.xp-window[aria-label="Activity center"]').waitFor();
  await page.locator("#tray-components").click();
  const components = page.locator('.xp-window[aria-label="Components"]');
  await components
    .getByRole("heading", { name: "Included with the app" })
    .waitFor();
  assert.equal(
    await components
      .locator('[data-components="included"] [data-package-id]')
      .count(),
    2,
  );
  assert.equal(
    await components
      .locator('[data-components="optional"] [data-package-id]')
      .count(),
    4,
  );
  assert.equal(
    await components
      .getByRole("button", { name: "Download and install" })
      .count(),
    4,
  );
  await page.evaluate(() => window.convertorDesktop.installPackage("image"));
  assert.deepEqual(
    await fs.readdir(path.join(folder, "profile", "packages")),
    [],
  );
  await components.getByRole("button", { name: "Close", exact: true }).click();
  await tile("Document.DOCX").press("Enter");
  const officeGate = page.locator('.component-gate[data-component="office"]');
  await officeGate
    .getByRole("button", { name: "Download and continue" })
    .waitFor();
  assert.match(await officeGate.innerText(), /Office conversions.+MB/);
  await page
    .locator(".xp-window")
    .filter({ has: officeGate })
    .getByRole("button", { name: "Close", exact: true })
    .click();
  await checkMediaMenu("modern", "en", "light");
  await tile("Sound.wav").press("Shift+F10");
  await context
    .getByRole("button", { name: "Quick Edit", exact: true })
    .click();
  const mediaGate = page.locator('.component-gate[data-component="media"]');
  await mediaGate
    .getByRole("button", { name: "Download and continue" })
    .waitFor();
  assert.match(await mediaGate.innerText(), /Audio \/ video.+MB/);
  await page
    .locator(".xp-window")
    .filter({ has: mediaGate })
    .getByRole("button", { name: "Close", exact: true })
    .click();
  assert.deepEqual(
    await fs.readdir(path.join(folder, "profile", "packages")),
    [],
  );
  console.log(
    "PASS component shortcut, package grouping and permission-only downloads",
  );
  if (process.env.CXP_TEST_ARCHIVE_PACKAGE) {
    await app.evaluate(({ dialog }, archive) => {
      dialog.showOpenDialog = async () => ({
        canceled: false,
        filePaths: [archive],
      });
    }, process.env.CXP_TEST_ARCHIVE_PACKAGE);
    await tray("components");
    const archiveCard = components.locator('[data-package-id="archive"]');
    await archiveCard
      .getByRole("button", { name: "Install from local package" })
      .click();
    await archiveCard
      .getByText("Installed", { exact: true })
      .waitFor({ timeout: 60000 });
    const id = await page.evaluate(async () => {
      const api = window.convertorDesktop;
      const input = (await api.state()).entries.find(
        (entry) => entry.name === "Kaydet.txt",
      );
      return (
        await api.submit({
          operation: "archive.create",
          ids: [input.id],
          options: { format: "zip" },
        })
      )[0];
    });
    let job;
    const deadline = Date.now() + 20000;
    do {
      job = await page.evaluate(
        async (id) =>
          (await window.convertorDesktop.state()).jobs.find(
            (item) => item.id === id,
          ),
        id,
      );
      if (job && ["completed", "failed"].includes(job.status)) break;
      await new Promise((resolve) => setTimeout(resolve, 150));
    } while (Date.now() < deadline);
    assert.equal(job.status, "completed", job.message);
    assert.ok(job.outputs.length > 0);
    await components
      .getByRole("button", { name: "Close", exact: true })
      .click();
    console.log(
      "PASS verified local optional archive package installs and produces ZIP",
    );
  }
  await tray("settings");
  await settings.waitFor();
  await page.keyboard.press("Escape");
  console.log(
    "PASS six themes, two languages, imported icons, and live PDF and Studio state",
  );

  await page.evaluate(async () => {
    const api = window.convertorDesktop;
    const folder = await api.createFolder("Samples", null);
    const entries = (await api.state()).entries;
    await api.moveEntries(
      entries
        .filter((entry) =>
          [
            "Landscape.png",
            "Portrait.png",
            "Document.DOCX",
            "Broken.png",
          ].includes(entry.name),
        )
        .map((e) => e.id),
      folder.id,
    );
  });
  await tile("Samples").press("Enter");
  const browser = page.locator(".workspace-browser");
  for (const [view, pixels] of [
    ["tiles", 44],
    ["icons", 42],
    ["thumbnails", 64],
    ["details", 24],
  ]) {
    await browser
      .getByRole("combobox", { name: "Folder view" })
      .selectOption(view);
    const cells = await browser
      .locator(".file-symbol")
      .evaluateAll((icons) =>
        icons.map((el) => [el.offsetWidth, el.offsetHeight]),
      );
    assert.equal(cells.length, 4);
    assert.ok(
      cells.every(([w, h]) => w === pixels && h === pixels),
      view,
    );
  }
  await contrast(
    browser.locator("[data-folder-view]"),
    "dark Explorer view selector",
  );
  await contrast(
    browser.locator(".explorer-information strong"),
    "dark Explorer details",
  );
  await contrast(
    browser.locator(".explorer-columns button").first(),
    "dark Explorer column heading",
  );
  const breadcrumb = browser.locator(".explorer-breadcrumb");
  await contrast(
    breadcrumb.locator("[aria-current=location]"),
    "dark Explorer breadcrumb",
  );
  await contrast(
    browser.locator(".file-name").first(),
    "dark Explorer file name",
  );
  await page.screenshot({
    path: path.join(folder, "modern-dark-folder-details.png"),
  });
  await browser
    .getByRole("combobox", { name: "Folder view" })
    .selectOption("tiles");
  await browser.locator(".explorer-commands [data-action=new]").click();
  const folderName = page.locator(".workspace-dialog input");
  await folderName.fill("Çalışma");
  await folderName.press("Enter");
  const nested = browser.locator('.file[title="Çalışma"]');
  await nested.waitFor();
  await page.screenshot({ path: path.join(folder, "modern-dark-folder.png") });
  await nested.dblclick();
  assert.equal(
    await breadcrumb.locator("[aria-current=location]").innerText(),
    "Çalışma",
  );
  await browser.getByText("This folder is empty.", { exact: false }).waitFor();
  await breadcrumb
    .getByRole("button", { name: "Samples", exact: true })
    .click();
  assert.equal(
    await breadcrumb.locator("[aria-current=location]").innerText(),
    "Samples",
  );
  await browser.locator('[data-nav="back"]').click();
  assert.equal(
    await breadcrumb.locator("[aria-current=location]").innerText(),
    "Çalışma",
  );
  await browser.locator('[data-nav="forward"]').click();
  assert.equal(
    await breadcrumb.locator("[aria-current=location]").innerText(),
    "Samples",
  );
  await browser.locator(".explorer-more summary").click();
  await browser.locator(".explorer-more [data-action=select-all]").click();
  assert.equal(await browser.locator(".file.selected").count(), 5);
  await appearance();
  await settings.locator('[value="classic"]').check();
  await settings.locator('[value="light"]').check();
  await page.keyboard.press("Escape");
  await browser.getByText("Folder tree", { exact: true }).waitFor();
  assert.ok(
    !(await browser
      .locator(".explorer-commands [data-action=import]")
      .isVisible()),
  );
  assert.equal(
    await browser
      .locator(".explorer-location-list [aria-current=location]")
      .innerText(),
    "Samples",
  );
  assert.equal(await browser.locator(".file.selected").count(), 5);
  await page.screenshot({
    path: path.join(folder, "classic-light-folder.png"),
  });
  await appearance();
  await settings.locator('[value="xp"]').check();
  await page.keyboard.press("Escape");
  await browser.getByText("File and Folder Tasks", { exact: true }).waitFor();
  assert.ok(
    !(await browser
      .locator(".explorer-commands [data-action=import]")
      .isVisible()),
  );
  assert.ok(!(await breadcrumb.isVisible()));
  await appearance();
  await settings.locator('[value="modern"]').check();
  await settings.locator('[value="dark"]').check();
  await page.keyboard.press("Escape");
  await breadcrumb
    .getByRole("button", { name: "Samples", exact: true })
    .waitFor();
  const width = await browser.evaluate((node) => {
    const frame = node.closest(".xp-window");
    const width = frame.style.width;
    frame.style.width = "440px";
    return width;
  });
  await browser
    .getByRole("combobox", { name: "Folder view" })
    .selectOption("details");
  assert.ok(!(await browser.locator(".explorer-sidebar").isVisible()));
  assert.ok(
    await browser
      .locator(".explorer-toolbar")
      .evaluate((toolbar) => toolbar.scrollWidth <= toolbar.clientWidth + 1),
  );
  assert.ok(
    await browser
      .locator(".workspace-view")
      .evaluate((view) => view.scrollWidth <= view.clientWidth + 1),
  );
  await browser.evaluate((node, width) => {
    node.closest(".xp-window").style.width = width;
  }, width);
  console.log(
    "PASS Modern breadcrumb, folder creation, Classic tree, and XP taskbar alignment",
  );
  await tile("Kaydet.txt").press("Enter");
  const note = page.locator(".notepad-textarea");
  await note.waitFor();
  await contrast(note, "dark Notepad text area");
  assert.equal(await note.inputValue(), "Kaydet");
  await tray("paint");
  const paint = page.locator(".xp-paint-studio");
  await paint.waitFor();
  await contrast(paint.locator(".paint-menu-item").first(), "dark Paint menu");
  await contrast(
    paint.locator(".tools-grid button").first(),
    "dark Paint tool",
  );
  await contrast(paint.locator(".paint-zoom-label"), "dark Paint zoom reading");
  await page.screenshot({ path: path.join(folder, "modern-dark-paint.png") });
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].setContentSize(710, 610),
  );
  const overflow = page.getByRole("button", { name: "More shortcuts" });
  await overflow.waitFor();
  await overflow.press("Enter");
  const menu = page.locator("#tray-shortcuts-menu");
  await menu.getByRole("button", { name: "Media Player" }).waitFor();
  await menu.getByRole("button", { name: "Components", exact: true }).waitFor();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Escape");
  assert.ok(await overflow.evaluate((el) => el === document.activeElement));
  await page.reload();
  await page.locator("#tray-player").waitFor({ state: "attached" });
  assert.equal(await page.locator("html").getAttribute("data-theme"), "modern");
  assert.equal(
    await page.locator("html").getAttribute("data-color-mode"),
    "dark",
  );
  await page.evaluate(() => localStorage.removeItem("cxp.appearance.v1"));
  await page.reload();
  await page.locator("#tray-player").waitFor({ state: "attached" });
  assert.equal(await page.locator("html").getAttribute("data-theme"), "xp");
  assert.equal(
    await page.locator("html").getAttribute("data-color-mode"),
    "light",
  );
  assert.deepEqual(errors, []);
  console.log(
    "PASS folder sizes, keyboard overflow, theme persistence and legacy XP migration",
  );
} finally {
  console.log("ARTIFACTS", folder);
  await app.close();
}
