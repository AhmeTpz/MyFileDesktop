import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { PDFArray, PDFDict, PDFDocument, PDFName, degrees, rgb } from "pdf-lib";
import fontkit from "@pdf-lib/fontkit";
import { createCanvas } from "@napi-rs/canvas";
import { normalizePdfRotation } from "../shared/pdf-editor-model.js";
import { readPDF } from "./core-engines.mjs";
import { run } from "./util.mjs";

const name = PDFName.of;
const color = (hex) =>
  rgb(
    ...hex
      .slice(1)
      .match(/../g)
      .map((v) => parseInt(v, 16) / 255),
  );
const stopIfCancelled = (signal) => {
  if (signal?.aborted) throw Error("PDF işlemi iptal edildi.");
};

function internalLinks(page) {
  const annots = page.node.Annots();
  if (!annots) return [];
  return annots
    .asArray()
    .map((ref, index) => {
      const annot = page.doc.context.lookupMaybe(ref, PDFDict);
      if (annot?.get(name("Subtype")) !== name("Link")) return -1;
      const action = annot.lookupMaybe(name("A"), PDFDict);
      return annot.has(name("Dest")) || action?.get(name("S")) === name("GoTo")
        ? index
        : -1;
    })
    .filter((index) => index >= 0);
}

export async function composeEditedPdf(ctx, settings) {
  const sources = new Map();
  const images = new Map();
  async function source(index) {
    if (!sources.has(index)) {
      if (path.extname(ctx.inputs[index]).toLowerCase() !== ".pdf")
        throw Error("Bu sayfanın PDF kaynağı geçersiz.");
      const bytes = await fs.readFile(ctx.inputs[index]);
      const doc = await PDFDocument.load(bytes, { updateMetadata: false });
      sources.set(index, doc);
    }
    return sources.get(index);
  }
  const usedSources = [
    ...new Set(
      settings.pages
        .map((page) => page.source)
        .filter((index) => index !== null),
    ),
  ];
  const first = usedSources[0] === 0 ? await source(0) : null;
  const preservesDocument =
    first &&
    settings.action !== "split" &&
    usedSources.length === 1 &&
    settings.pages.length === first.getPageCount() &&
    settings.pages.every(
      (page, index) => page.source === 0 && page.index === index && !page.paper,
    );
  const outputsPdf = ["save", "split", "compress", "protect", "privacy"].includes(settings.action) ||
    (settings.action === "ocr" && settings.format === "pdf");
  let result = preservesDocument ? first : await PDFDocument.create();
  let font;
  const getFont = async () => {
    if (!font) {
      result.registerFontkit(fontkit);
      font = await result.embedFont(await fs.readFile(ctx.font));
    }
    return font;
  };

  for (const index of usedSources) {
    const doc = await source(index);
    if (doc.catalog.has(name("AcroForm"))) {
      const form = doc.getForm();
      for (const field of form.getFields()) {
        const value =
          index === 0 && Object.hasOwn(settings.forms, field.getName())
            ? settings.forms[field.getName()]
            : undefined;
        if (value === undefined) continue;
        if (typeof field.setText === "function") field.setText(String(value));
        else if (typeof field.check === "function")
          value ? field.check() : field.uncheck();
        else if (typeof field.select === "function")
          field.select(String(value));
        else throw Error("Bu form alanı desteklenmiyor: " + field.getName());
      }
      if (!preservesDocument && form.getFields().length && !settings.flatten)
        throw Error(
          "Sayfa düzeni bu belgenin form alanlarını etkiler. Alanları sabitleyerek kopya oluştur.",
        );
      if (
        form.getFields().length &&
        (settings.flatten || Object.keys(settings.forms).length)
      ) {
        doc.registerFontkit(fontkit);
        const embedded = await doc.embedFont(await fs.readFile(ctx.font));
        form.updateFieldAppearances(embedded);
      }
      if (settings.flatten) form.flatten({ updateFieldAppearances: false });
    }
    if (
      !preservesDocument &&
      !settings.flatten &&
      (doc.catalog.has(name("Outlines")) ||
        doc.catalog.has(name("Names")) ||
        (outputsPdf && doc.catalog.has(name("StructTreeRoot"))) ||
        doc.getPages().some((p) => internalLinks(p).length) ||
        settings.pages.some(
          (p) =>
            p.source === index &&
            p.paper &&
            p.index < doc.getPageCount() &&
            doc.getPage(p.index).node.Annots()?.size(),
        ))
    )
      throw Error(
        "Bu işlem yer imlerini, ekleri, erişilebilirlik etiketlerini veya sayfa içi bağlantıları kaldırabilir. Yapısal öğeleri kaldırma seçeneğiyle kopya oluştur.",
      );
  }

  for (const [index, model] of settings.pages.entries()) {
    stopIfCancelled(ctx.signal);
    let page;
    if (preservesDocument) page = result.getPage(index);
    else if (model.source === null)
      page = result.addPage([model.width, model.height]);
    else {
      const doc = await source(model.source);
      if (model.index >= doc.getPageCount())
        throw Error("Kaynak sayfa bulunamadı.");
      [page] = await result.copyPages(doc, [model.index]);
      result.addPage(page);
      const annotations = page.node.Annots();
      for (const index of internalLinks(page).reverse())
        annotations.remove(index);
    }
    page.setRotation(
      degrees(normalizePdfRotation(page.getRotation().angle + model.rotation)),
    );
    if (model.crop) {
      const [x, y, right, top] = model.crop;
      const bounds = page.getCropBox();
      if (
        x < bounds.x - 0.1 ||
        y < bounds.y - 0.1 ||
        right > bounds.x + bounds.width + 0.1 ||
        top > bounds.y + bounds.height + 0.1
      )
        throw Error("Kırpma alanı sayfa sınırlarını aşıyor.");
      page.setCropBox(x, y, right - x, top - y);
    }
    for (const item of model.annotations) {
      if (item.type === "highlight") {
        const [x, y, right, top] = item.box;
        page.drawRectangle({
          x,
          y,
          width: right - x,
          height: top - y,
          color: color(item.color),
          opacity: 0.28,
        });
      } else if (item.type === "ink") {
        for (let i = 1; i < item.points.length; i++) {
          const [x, y] = item.points[i - 1];
          const [endX, endY] = item.points[i];
          page.drawLine({
            start: { x, y },
            end: { x: endX, y: endY },
            thickness: 2,
            color: color(item.color),
          });
        }
      } else if (item.type === "image") {
        if (!images.has(item.source)) {
          const input = ctx.inputs[item.source];
          const bytes = await fs.readFile(input);
          images.set(
            item.source,
            await (/\.jpe?g$/i.test(input)
              ? result.embedJpg(bytes)
              : result.embedPng(bytes)),
          );
        }
        page.drawImage(images.get(item.source), {
          x: item.x,
          y: item.y,
          width: item.width,
          height: item.height,
          rotate: degrees(item.angle),
        });
      } else {
        const embedded = await getFont();
        const radians = (item.angle * Math.PI) / 180;
        const lines = item.text.replace(/\r\n?/g, "\n").split("\n");
        for (const [i, line] of lines.entries()) {
          const width = embedded.widthOfTextAtSize(line, item.size);
          const dx =
            item.align === "center"
              ? -width / 2
              : item.align === "right"
                ? -width
                : 0;
          const dy = -i * item.size * 1.2;
          page.drawText(line, {
            x: item.x + dx * Math.cos(radians) - dy * Math.sin(radians),
            y: item.y + dx * Math.sin(radians) + dy * Math.cos(radians),
            size: item.size,
            color: color(item.color),
            font: embedded,
            rotate: degrees(item.angle),
          });
        }
      }
    }
    ctx.progress?.(Math.round((40 * (index + 1)) / settings.pages.length));
  }
  if (settings.pages.some((p) => p.paper)) {
    const sized = await PDFDocument.create();
    for (const [index, model] of settings.pages.entries()) {
      const page = result.getPage(index);
      if (!model.paper) {
        sized.addPage((await sized.copyPages(result, [index]))[0]);
        continue;
      }
      const target = sized.addPage([model.width, model.height]);
      if (!page.node.Contents()) continue;
      const box = page.getCropBox();
      const rotation = normalizePdfRotation(page.getRotation().angle);
      const sideways = rotation % 180 !== 0;
      const w = sideways ? box.height : box.width;
      const h = sideways ? box.width : box.height;
      const scale = Math.min(model.width / w, model.height / h);
      const x = (model.width - w * scale) / 2;
      const y = (model.height - h * scale) / 2;
      const embedded = await sized.embedPage(page, {
        left: box.x,
        bottom: box.y,
        right: box.x + box.width,
        top: box.y + box.height,
      });
      target.drawPage(embedded, {
        x: x + (rotation >= 180 ? w * scale : 0),
        y: y + ([90, 180].includes(rotation) ? h * scale : 0),
        xScale: scale,
        yScale: scale,
        rotate: degrees(-rotation),
      });
    }
    result = sized;
  }
  return result;
}

async function compressPdf(ctx, input, settings) {
  if (!ctx.engines.qpdf) throw Error("PDF sıkıştırma bileşeni gerekli.");
  const args = [
    "--object-streams=generate",
    "--recompress-flate",
    "--compression-level=9",
  ];
  const candidates =
    settings.quality === "lossless"
      ? [null]
      : settings.targetBytes
        ? [null, 88, 75, 62, 48, 38]
        : [null, settings.quality === "small" ? 52 : 77];
  let best = input,
    size = (await fs.stat(input)).size;
  for (const [index, quality] of candidates.entries()) {
    stopIfCancelled(ctx.signal);
    if (settings.targetBytes && size <= settings.targetBytes) break;
    const out = path.join(ctx.dir, "candidate-" + index + ".pdf");
    await run(
      ctx.engines.qpdf,
      [
        input,
        ...args,
        ...(quality ? ["--optimize-images", "--jpeg-quality=" + quality] : []),
        out,
      ],
      { signal: ctx.signal },
    );
    const candidateSize = (await fs.stat(out)).size;
    if (candidateSize < size) {
      best = out;
      size = candidateSize;
    }
    ctx.progress?.(40 + Math.round((55 * (index + 1)) / candidates.length));
  }
  if (settings.targetBytes && size > settings.targetBytes)
    ctx.notice?.(
      "Hedefe ulaşılamadı. Doğrulanan en küçük dosya " +
        size.toLocaleString("tr") +
        " bayt.",
    );
  return [best];
}

export async function renderPdfPage(page, dpi = 150) {
  const viewport = page.getViewport({ scale: dpi / 72 });
  const w = Math.ceil(viewport.width),
    h = Math.ceil(viewport.height);
  if (!w || !h || w * h > 24000000 || Math.max(w, h) > 16384)
    throw Error("Sayfa çözünürlüğü sınırı aşıyor. Daha düşük DPI seç.");
  const canvas = createCanvas(w, h);
  await page.render({ canvasContext: canvas.getContext("2d"), viewport })
    .promise;
  return { canvas, viewport };
}

export async function pdfEditorJob(ctx) {
  const settings = ctx.options.pdf;
  const doc = await composeEditedPdf(ctx, settings.action === "redact" ? { ...settings, flatten: true } : settings);
  const input = path.join(ctx.dir, "belge.pdf");
  await fs.writeFile(input, await doc.save({ updateFieldAppearances: false }));
  if (
    (await PDFDocument.load(await fs.readFile(input))).getPageCount() !==
    settings.pages.length
  )
    throw Error("PDF sayfa sayısı doğrulanamadı.");
  if (settings.action === "save") return [input];
  if (settings.action === "compress") return compressPdf(ctx, input, settings);
  if (settings.action === "split") {
    const outputs = [];
    for (let i = 0; i < doc.getPageCount(); i++) {
      stopIfCancelled(ctx.signal);
      const split = await PDFDocument.create();
      split.addPage((await split.copyPages(doc, [i]))[0]);
      const out = path.join(ctx.dir, "sayfa-" + (i + 1) + ".pdf");
      await fs.writeFile(out, await split.save());
      outputs.push(out);
    }
    return outputs;
  }
  if (["privacy", "protect"].includes(settings.action)) {
    if (!ctx.engines.qpdf) throw Error("PDF güvenlik bileşeni gerekli.");
    const out = path.join(ctx.dir, "sonuc.pdf");
    if (settings.action === "protect") {
      if (!settings.password) throw Error("Belge parolasını yaz.");
      try {
        await run(ctx.engines.qpdf, ["@-"], {
          signal: ctx.signal,
          input:
            [
              input,
              "--encrypt",
              "--user-password=" + settings.password,
              "--owner-password=" + randomUUID(),
              "--bits=256",
              "--",
              out,
            ].join("\n") + "\n",
        });
        await run(ctx.engines.qpdf, ["--password-file=-", "--check", out], {
          signal: ctx.signal,
          input: settings.password + "\n",
        });
      } catch (error) {
        if (ctx.signal?.aborted) throw error;
        throw Error("PDF parola ile korunamadı.");
      }
      return [out];
    }
    const args = settings.stripMetadata
      ? ["--remove-info", "--remove-metadata"]
      : [];
    if (settings.stripAttachments) {
      const json = JSON.parse(
        (
          await run(
            ctx.engines.qpdf,
            ["--json", "--json-key=attachments", input],
            { signal: ctx.signal },
          )
        ).stdout,
      );
      for (const key of Object.keys(json.attachments || {}))
        args.push("--remove-attachment=" + key);
    }
    await run(ctx.engines.qpdf, [input, ...args, out], { signal: ctx.signal });
    return [out];
  }
  const opened = await readPDF(input);
  try {
    if (settings.action === "redact")
      return await (await import("./pdf-redaction.mjs")).redactPdf(ctx, settings, opened);
    if (["png", "jpg"].includes(settings.action)) {
      const outputs = [];
      for (let i = 1; i <= opened.numPages; i++) {
        stopIfCancelled(ctx.signal);
        const page = await opened.getPage(i);
        const { canvas } = await renderPdfPage(page, settings.dpi);
        const out = path.join(ctx.dir, "sayfa-" + i + "." + settings.action);
        await fs.writeFile(
          out,
          settings.action === "jpg"
            ? canvas.toBuffer("image/jpeg", 90)
            : canvas.toBuffer("image/png"),
        );
        page.cleanup();
        outputs.push(out);
        ctx.progress?.(40 + Math.round((55 * i) / opened.numPages));
      }
      return outputs;
    }
    return await (
      await import("./pdf-content.mjs")
    ).pdfContentJob(ctx, settings, input, opened);
  } finally {
    await opened.destroy();
  }
}
