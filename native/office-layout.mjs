import fs from "node:fs/promises";
import path from "node:path";
import yauzl from "yauzl";
import seven from "7zip-bin";
import { DOMParser, XMLSerializer } from "@xmldom/xmldom";
import { run } from "./util.mjs";
import { readPDF } from "./core-engines.mjs";
import { PDFDocument, PDFName, PDFDict } from "pdf-lib";

const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const WP =
  "http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing";
const MC = "http://schemas.openxmlformats.org/markup-compatibility/2006";
const APP =
  "http://schemas.openxmlformats.org/officeDocument/2006/extended-properties";
const XLSX = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const xlsxSheet = /^xl\/worksheets\/sheet[1-9]\d*\.xml$/;
const limits = {
  "word/document.xml": 8 * 1024 ** 2,
  "word/settings.xml": 1024 ** 2,
  "docProps/app.xml": 256 * 1024,
};
const elements = (node, ns, name) =>
  Array.from(node.getElementsByTagNameNS(ns, name));

function parseXML(text) {
  if (/<!DOCTYPE|<!ENTITY/i.test(text)) throw Error("Unsafe Office XML.");
  return new DOMParser({
    errorHandler: {
      warning() {},
      error(message) {
        throw Error(message);
      },
      fatalError(message) {
        throw Error(message);
      },
    },
  }).parseFromString(text, "application/xml");
}

// Read only bounded known XML parts; never extract paths supplied by the archive.
export async function readDocxLayoutParts(file) {
  return readOfficeXml(file, (name) => Object.hasOwn(limits, name) && limits[name]);
}

function readOfficeXml(file, limitFor) {
  return new Promise((resolve, reject) => {
    yauzl.open(
      file,
      { lazyEntries: true, validateEntrySizes: true },
      (error, zip) => {
        if (error) return reject(error);
        const parts = Object.create(null);
        let count = 0, total = 0,
          settled = false;
        const fail = (error) => {
          if (!settled) {
            settled = true;
            zip.close();
            reject(error);
          }
        };
        zip.on("error", fail);
        zip.on("end", () => {
          if (!settled) {
            settled = true;
            resolve(parts);
          }
        });
        zip.on("entry", (entry) => {
          if (++count > 20000)
            return fail(Error("Office archive entry limit."));
          const limit = limitFor(entry.fileName);
          if (!limit) {
            zip.readEntry();
            return;
          }
          total += entry.uncompressedSize;
          if (
            parts[entry.fileName] !== undefined ||
            entry.uncompressedSize > limit || total > 64 * 1024 ** 2
          )
            return fail(Error("Office XML limit or duplicate part."));
          zip.openReadStream(entry, (error, stream) => {
            if (error) return fail(error);
            const chunks = [];
            let length = 0;
            stream.on("error", fail);
            stream.on("data", (chunk) => {
              length += chunk.length;
              if (length > limit) {
                stream.destroy();
                fail(Error("Office XML size limit."));
              } else chunks.push(chunk);
            });
            stream.on("end", () => {
              if (!settled) {
                parts[entry.fileName] = Buffer.concat(chunks).toString("utf8");
                zip.readEntry();
              }
            });
          });
        });
        zip.readEntry();
      },
    );
  });
}

function inTextBox(node, stop) {
  for (
    let parent = node.parentNode;
    parent && parent !== stop;
    parent = parent.parentNode
  )
    if (parent.namespaceURI === W && parent.localName === "txbxContent")
      return true;
  return false;
}

function inFallback(node, stop) {
  for (
    let parent = node.parentNode;
    parent && parent !== stop;
    parent = parent.parentNode
  )
    if (parent.namespaceURI === MC && parent.localName === "Fallback")
      return true;
  return false;
}

// This repair is deliberately limited to single-page canvas-style documents.
// Flowing prose, tables, sections, explicit page breaks and multi-page documents stay unchanged.
export function inspectDocxLayout(parts) {
  if (!Object.keys(limits).every((key) => parts[key])) return null;
  const settings = parseXML(parts["word/settings.xml"]),
    document = parseXML(parts["word/document.xml"]),
    app = parseXML(parts["docProps/app.xml"]);
  const compatibility = elements(settings, W, "compatSetting").find(
    (e) =>
      e.getAttributeNS(W, "name") === "compatibilityMode" &&
      e.getAttributeNS(W, "val") === "15",
  );
  if (
    !compatibility ||
    elements(app, APP, "Pages")[0]?.textContent.trim() !== "1"
  )
    return null;
  const body = elements(document, W, "body")[0];
  if (!body || elements(body, W, "sectPr").length !== 1) return null;
  const children = Array.from(body.childNodes).filter((n) => n.nodeType === 1);
  if (
    children.some(
      (n) => n.namespaceURI !== W || !["p", "sectPr"].includes(n.localName),
    )
  )
    return null;
  const anchors = elements(body, WP, "anchor").filter(
    (n) => !inTextBox(n, body) && !inFallback(n, body),
  );
  if (anchors.length < 3 || elements(body, W, "txbxContent").length < 2)
    return null;
  if (
    !anchors.some(
      (n) =>
        elements(n, WP, "wrapSquare").length &&
        elements(n, WP, "positionV").some(
          (v) => v.getAttribute("relativeFrom") === "paragraph",
        ),
    )
  )
    return null;
  for (const name of [
    "t",
    "sym",
    "fldChar",
    "instrText",
    "br",
    "pageBreakBefore",
    "tbl",
  ]) {
    for (const node of elements(body, W, name)) {
      if (inFallback(node, body)) continue;
      if (
        ["t", "sym", "fldChar", "instrText", "tbl"].includes(name) &&
        inTextBox(node, body)
      )
        continue;
      if (name === "t" && !node.textContent.trim()) continue;
      if (
        name === "br" &&
        !["page", "column"].includes(node.getAttributeNS(W, "type"))
      )
        continue;
      return null;
    }
  }
  const attr = compatibility.getAttributeNodeNS(W, "val");
  compatibility.setAttributeNS(W, attr?.name || "w:val", "14");
  return {
    settings: new XMLSerializer().serializeToString(settings),
    anchors: anchors.length,
  };
}

export async function prepareCompatibleDocx(input, folder, layout, signal) {
  await fs.mkdir(path.join(folder, "word"), { recursive: true });
  const copy = path.join(folder, "layout.docx");
  await fs.copyFile(input, copy);
  await fs.writeFile(
    path.join(folder, "word", "settings.xml"),
    layout.settings,
  );
  await run(
    seven.path7za.replace(/\.asar([\\/])/g, ".asar.unpacked$1"),
    ["u", "-tzip", "-bd", "-y", copy, "word/settings.xml"],
    { cwd: folder, signal, timeout: 30000 },
  );
  return copy;
}

export async function prepareFittedWorkbook(input, folder, mode, signal) {
  const parts = await readOfficeXml(input, (name) =>
    xlsxSheet.test(name) ? 32 * 1024 ** 2 : 0,
  );
  const files = Object.keys(parts);
  if (!files.length || files.length > 512)
    throw Error("Excel çalışma sayfaları ölçekleme için okunamadı.");
  await fs.mkdir(path.join(folder, "xl", "worksheets"), { recursive: true });
  const output = path.join(folder, path.basename(input));
  await fs.copyFile(input, output);
  const serializer = new XMLSerializer();
  const followsPageSetup = new Set([
    "headerFooter", "rowBreaks", "colBreaks", "customProperties", "cellWatches",
    "ignoredErrors", "smartTags", "drawing", "legacyDrawing", "legacyDrawingHF",
    "picture", "oleObjects", "controls", "webPublishItems", "tableParts", "extLst",
  ]);
  for (const file of files) {
    if (signal?.aborted) throw Error("Excel dönüşümü iptal edildi.");
    const xml = parseXML(parts[file]), sheet = xml.documentElement;
    if (sheet.namespaceURI !== XLSX || sheet.localName !== "worksheet")
      throw Error("Excel çalışma sayfası biçimi desteklenmiyor.");
    const create = (name) => xml.createElementNS(XLSX, sheet.prefix ? `${sheet.prefix}:${name}` : name);
    let props = elements(sheet, XLSX, "sheetPr")[0];
    if (!props) props = sheet.insertBefore(create("sheetPr"), sheet.firstChild);
    let print = elements(props, XLSX, "pageSetUpPr")[0];
    if (!print) print = props.appendChild(create("pageSetUpPr"));
    print.setAttribute("fitToPage", "1");
    let setup = elements(sheet, XLSX, "pageSetup")[0];
    if (!setup) {
      const next = Array.from(sheet.childNodes).find((node) =>
        node.namespaceURI === XLSX && followsPageSetup.has(node.localName),
      );
      setup = sheet.insertBefore(create("pageSetup"), next || null);
    }
    setup.removeAttribute("scale");
    setup.setAttribute("fitToWidth", mode === "wide" ? "2" : "1");
    setup.setAttribute("fitToHeight", "0");
    if (mode === "wide") {
      setup.setAttribute("paperSize", "8");
      setup.setAttribute("orientation", "landscape");
      setup.removeAttribute("paperWidth");
      setup.removeAttribute("paperHeight");
    }
    await fs.writeFile(path.join(folder, file), serializer.serializeToString(xml));
  }
  await run(
    seven.path7za.replace(/\.asar([\\/])/g, ".asar.unpacked$1"),
    ["a", "-tzip", "-bd", "-y", output, ...files],
    { cwd: folder, signal, timeout: 30000 },
  );
  return output;
}

async function textInventory(file, checkBounds = false) {
  const pdf = await readPDF(file),
    counts = new Map();
  try {
    for (let i = 1; i <= pdf.numPages; i++) {
      const page = await pdf.getPage(i),
        content = await page.getTextContent();
      if (checkBounds) {
        const [left, bottom, right, top] = page.view;
        for (const item of content.items) {
          if (!(item.str || "").trim()) continue;
          const [a, b, c, d, x, y] = item.transform,
            sx = Math.hypot(a, b),
            sy = Math.hypot(c, d);
          if (!sx || !sy) return null;
          const ascent = content.styles[item.fontName]?.ascent ?? 0.8;
          const lower = (ascent - 1) * item.height,
            upper = ascent * item.height;
          for (const dx of [0, item.width])
            for (const dy of [lower, upper]) {
              const px = x + (dx * a) / sx + (dy * c) / sy,
                py = y + (dx * b) / sx + (dy * d) / sy;
              if (
                px < left - 3 ||
                px > right + 3 ||
                py < bottom - 3 ||
                py > top + 3
              )
                return null;
            }
        }
      }
      for (const item of content.items)
        for (const char of (item.str || "")
          .normalize("NFKC")
          .replace(/[^\p{L}\p{N}]/gu, ""))
          counts.set(char, (counts.get(char) || 0) + 1);
    }
  } finally {
    await pdf.destroy();
  }
  return counts;
}

export async function preservesOfficeText(original, candidate) {
  const before = await textInventory(original),
    after = await textInventory(candidate, true);
  return (
    after !== null &&
    before.size > 0 &&
    [...before].every(([char, count]) => (after.get(char) || 0) >= count)
  );
}

export async function preservesOfficeLinks(original, candidate) {
  const links = async (file) => {
    const pdf = await PDFDocument.load(await fs.readFile(file)),
      targets = new Set();
    for (const page of pdf.getPages()) {
      const annotations = page.node.Annots();
      for (let i = 0; i < (annotations?.size() || 0); i++) {
        const annotation = pdf.context.lookup(annotations.get(i));
        if (!(annotation instanceof PDFDict)) continue;
        const action = annotation.lookup(PDFName.of("A"));
        if (!(action instanceof PDFDict)) continue;
        const uri = action.lookup(PDFName.of("URI"));
        if (uri?.decodeText) targets.add(uri.decodeText());
      }
    }
    return targets;
  };
  const before = await links(original),
    after = await links(candidate);
  return [...before].every((uri) => after.has(uri));
}
