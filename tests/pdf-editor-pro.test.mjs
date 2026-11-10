import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { PDFDocument, PDFName, PDFOperator } from "pdf-lib";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import {
  movePdfPages,
  pdfSelection,
  validatePdfEdit,
} from "../shared/pdf-editor-model.js";
import { composeEditedPdf, pdfEditorJob } from "../native/pdf-editor.mjs";
import { readPDF } from "../native/core-engines.mjs";
import { Workspace } from "../native/workspace.mjs";
import { renderPdfPage } from "../native/pdf-editor.mjs";
import { repairPdf } from "../native/pdf-repair.mjs";

test("PDF multi-selection and group moves preserve document order", () => {
  const pages = ["a", "b", "c", "d", "e"].map((id) => ({ id }));
  assert.deepEqual(
    [...pdfSelection(pages, "b", new Set(), "d", "range")],
    ["b", "c", "d"],
  );
  assert.deepEqual(
    [...pdfSelection(pages, "c", new Set(["c", "a"]), "d", "toggle")],
    ["a"],
  );
  assert.deepEqual(
    movePdfPages(pages, ["d", "b"], 5).map((p) => p.id),
    ["a", "c", "e", "b", "d"],
  );
});

test("Secure PDF copy removes original objects, OCR, attachments and target pixels", async () => {
  await fs.mkdir(".cxp-test", { recursive: true });
  const dir = await fs.mkdtemp(path.resolve(".cxp-test/pdf-secure-copy-"));
  const input = path.join(dir, "private.pdf");
  const pdf = await PDFDocument.create();
  const page = pdf.addPage([300, 260]);
  page.drawText("SECRET TEXT", { x: 35, y: 185, size: 18 });
  page.drawText("SECRET OCR", { x: 35, y: 185, size: 18, opacity: 0 });
  page.drawText("OLD WORDING", { x: 35, y: 120, size: 16 });
  page.drawText("KEEP VISIBLE", { x: 35, y: 40, size: 16 });
  const tile = createCanvas(30, 30);
  const tilePaint = tile.getContext("2d");
  tilePaint.fillStyle = "red";
  tilePaint.fillRect(0, 0, 30, 30);
  const sourceImage = await pdf.embedPng(tile.toBuffer("image/png"));
  page.drawImage(sourceImage, { x: 170, y: 175, width: 30, height: 30 });
  pdf.setTitle("private metadata");
  await pdf.attach(Buffer.from("private attachment"), "private.txt");
  const source = Buffer.from(await pdf.save());
  await fs.writeFile(input, source);
  const model = validatePdfEdit({
    action: "redact",
    sources: [{ id: "source", revision: "1" }],
    pages: [{ id: "page", source: 0, index: 0, rotation: 0, annotations: [] }],
    redactions: [
      { pageId: "page", box: [30, 173, 206, 209] },
      { pageId: "page", box: [32, 113, 175, 139], replacement: "İlk örnek" },
    ],
  });
  const [output] = await pdfEditorJob({
    dir,
    inputs: [input],
    engines: {},
    font: path.resolve("resources/fonts/NotoSans-Regular.ttf"),
    options: { pdf: model },
  });
  const opened = await readPDF(output);
  try {
    assert.equal(await opened.getAttachments(), null);
    assert.equal((await opened.getMetadata()).info.Title, undefined);
    const result = await opened.getPage(1);
    assert.deepEqual((await result.getTextContent()).items, []);
    assert.deepEqual(await result.getAnnotations(), []);
    const { canvas, viewport } = await renderPdfPage(result, 72);
    const paint = canvas.getContext("2d");
    const [x, y] = viewport.convertToViewportPoint(180, 190);
    assert.deepEqual([...paint.getImageData(x, y, 1, 1).data], [0, 0, 0, 255]);
    const dark = (x, y, width, height) =>
      paint
        .getImageData(x, y, width, height)
        .data.some((value, index) => index % 4 !== 3 && value < 60);
    assert.ok(dark(33, 121, 110, 26), "replacement is visible");
    assert.ok(dark(35, 204, 155, 16), "unmarked content is visible");
  } finally {
    await opened.destroy();
  }
  const [rotated] = await pdfEditorJob({
    dir, inputs: [input], engines: {},
    font: path.resolve("resources/fonts/NotoSans-Regular.ttf"),
    options: { pdf: validatePdfEdit({ ...model,
      pages: [{ ...model.pages[0], rotation: 90, crop: [0, 10, 280, 250] }],
      redactions: model.redactions.slice(0, 1),
    }) },
  });
  const reopened = await readPDF(rotated);
  try {
    const { canvas } = await renderPdfPage(await reopened.getPage(1), 72);
    assert.deepEqual([canvas.width, canvas.height], [240, 280]);
    assert.deepEqual([...canvas.getContext("2d").getImageData(180, 180, 1, 1).data], [0, 0, 0, 255]);
  } finally { await reopened.destroy(); }
  assert.deepEqual(await fs.readFile(input), source);
});

test("PDF xref recovery refuses a missing stream and preserves all verified pages", async (t) => {
  const qpdf = path.resolve(
    "resources/engines/qpdf/qpdf-12.4.2-msvc64/bin/qpdf.exe",
  );
  if (
    !(await fs.access(qpdf).then(
      () => true,
      () => false,
    ))
  )
    return t.skip("qpdf unavailable");
  await fs.mkdir(".cxp-test", { recursive: true });
  const dir = await fs.mkdtemp(path.resolve(".cxp-test/pdf-xref-"));
  const input = path.join(dir, "broken.pdf");
  const pdf = await PDFDocument.create();
  const page = pdf.addPage();
  page.drawText("SOURCE CONTENT");
  pdf.addPage().drawText("SECOND PAGE");
  const raw = Buffer.from(await pdf.save({ useObjectStreams: false })).toString(
    "latin1",
  );
  const damaged = raw.replace(/startxref\s+\d+/, "startxref\n0");
  await fs.writeFile(input, Buffer.from(damaged, "latin1"));
  const [recovered] = await repairPdf({
    dir,
    inputs: [input],
    engines: { qpdf },
  });
  assert.equal(
    (await PDFDocument.load(await fs.readFile(recovered))).getPageCount(),
    2,
  );
  assert.equal(await fs.readFile(input, "latin1"), damaged);
  const ref = page.node
    .Contents()
    .asArray()[0]
    .toString()
    .replace(/ R$/, " obj");
  const start = raw.indexOf("\n" + ref + "\n") + 1;
  assert.ok(start > 0);
  const end = raw.indexOf("\nendobj", start) + 7;
  const missing =
    raw.slice(0, start) + " ".repeat(end - start) + raw.slice(end);
  await fs.writeFile(input, Buffer.from(missing, "latin1"));
  await assert.rejects(
    () => repairPdf({ dir, inputs: [input], engines: { qpdf } }),
    /hasar|onarıl|doğrula/,
  );
});

test("Failed PDF publication preserves the old revision and cleans partial files", async (t) => {
  await fs.mkdir(".cxp-test", { recursive: true });
  const dir = await fs.mkdtemp(path.resolve(".cxp-test/pdf-disk-"));
  const home = path.join(dir, "workspace");
  const workspace = new Workspace(home, path.resolve("resources"), {
    executable: async () => null,
  });
  await workspace.init();
  const sourcePath = path.join(dir, "source.pdf");
  const output = path.join(dir, "candidate.pdf");
  const pdf = await PDFDocument.create();
  pdf.addPage();
  const original = Buffer.from(await pdf.save());
  await fs.writeFile(sourcePath, original);
  pdf.addPage();
  await fs.writeFile(output, await pdf.save());
  const entry = await workspace.add(sourcePath);
  const rename = fs.rename;
  const failure = t.mock.method(fs, "rename", async (from, to) => {
    if (to === path.join(home, "workspace.json"))
      throw Object.assign(Error("No space left on device"), { code: "ENOSPC" });
    return rename(from, to);
  });
  const settings = { target: "replace", revision: entry.revision };
  await assert.rejects(
    () => workspace.commitMedia(output, entry.id, settings),
    { code: "ENOSPC" },
  );
  await assert.rejects(
    () => workspace.publishFile(output, { name: "Copy.pdf" }),
    { code: "ENOSPC" },
  );
  assert.equal(workspace.entries.size, 1);
  assert.deepEqual(await fs.readdir(path.join(home, "outputs")), []);
  assert.ok(!(await fs.readdir(home)).some((file) => file.endsWith(".tmp")));
  assert.equal(
    workspace.public(workspace.entries.get(entry.id)).revision,
    entry.revision,
  );
  failure.mock.restore();
  const result = await workspace.commitMedia(output, entry.id, settings);
  assert.equal(result.id, entry.id);
  await assert.rejects(
    () => workspace.commitMedia(output, entry.id, settings),
    /Kaynak değişmiş/,
  );
  assert.deepEqual(await fs.readFile(sourcePath), original);
});

test("One PDF snapshot retains ordered imported pages and Turkish overlays", async () => {
  await fs.mkdir(".cxp-test", { recursive: true });
  const dir = await fs.mkdtemp(path.resolve(".cxp-test/pdf-editor-"));
  const input = path.join(dir, "source.pdf");
  const imported = path.join(dir, "imported.pdf");
  for (const [file, words] of [
    [input, ["PAGE ONE", "PAGE TWO"]],
    [imported, ["IMPORTED"]],
  ]) {
    const pdf = await PDFDocument.create();
    for (const word of words)
      pdf.addPage([300, 400]).drawText(word, { x: 20, y: 340 });
    await fs.writeFile(file, await pdf.save());
  }
  const ctx = {
    dir,
    inputs: [input, imported],
    font: path.resolve("resources/fonts/NotoSans-Regular.ttf"),
    engines: {},
  };
  const settings = validatePdfEdit({
    action: "save",
    sources: [
      { id: "a", revision: "1" },
      { id: "b", revision: "2" },
    ],
    pages: [
      { id: "p1", source: 0, index: 0, rotation: 0, annotations: [] },
      {
        id: "p2",
        source: 1,
        index: 0,
        rotation: 90,
        annotations: [
          {
            id: "text",
            type: "text",
            x: 40,
            y: 50,
            angle: 90,
            text: "Türkçe İğüş",
            size: 16,
            align: "left",
            color: "#222222",
          },
        ],
      },
      { id: "p3", source: 0, index: 1, rotation: 0, annotations: [] },
    ],
  });
  const pdf = await composeEditedPdf(ctx, settings);
  assert.equal(pdf.getPageCount(), 3);
  assert.equal(pdf.getPage(1).getRotation().angle, 90);
  const [written] = await pdfEditorJob({ ...ctx, options: { pdf: settings } });
  const rendered = await readPDF(written);
  try {
    const text = [];
    for (let i = 1; i <= rendered.numPages; i++) {
      const page = await rendered.getPage(i);
      text.push(
        (await page.getTextContent()).items.map((item) => item.str).join(" "),
      );
    }
    assert.match(text[0], /PAGE ONE/);
    assert.match(text[1], /IMPORTED/);
    assert.match(text[1], /Türkçe İğüş/);
    assert.match(text[2], /PAGE TWO/);
  } finally {
    await rendered.destroy();
  }
  const split = await pdfEditorJob({
    ...ctx,
    options: { pdf: { ...settings, action: "split" } },
  });
  assert.equal(split.length, 3);
  const part = await readPDF(split[1]);
  try {
    assert.equal(part.numPages, 1);
    assert.match(
      (await (await part.getPage(1)).getTextContent()).items
        .map((item) => item.str)
        .join(" "),
      /Türkçe İğüş/,
    );
  } finally {
    await part.destroy();
  }

});

test("Tagged PDFs retain their structure in the original page order", async () => {
  await fs.mkdir(".cxp-test", { recursive: true });
  const dir = await fs.mkdtemp(path.resolve(".cxp-test/pdf-tagged-"));
  const input = path.join(dir, "tagged.pdf");
  const pdf = await PDFDocument.create();
  pdf.addPage().drawText("Other page", { x: 20, y: 200 });
  const page = pdf.addPage([400, 500]);
  const { context } = pdf;
  const root = context.obj({ Type: "StructTreeRoot" });
  const rootRef = context.register(root);
  const parents = [];
  function node(role, parent, children) {
    const dict = context.obj({
      Type: "StructElem",
      S: role,
      P: parent,
      Pg: page.ref,
    });
    const ref = context.register(dict);
    dict.set(
      PDFName.of("K"),
      context.obj(typeof children === "function" ? children(ref) : children),
    );
    if (typeof children === "number") parents[children] = ref;
    return ref;
  }
  const document = node("Document", rootRef, (parent) => [
    node("H1", parent, 1),
    node("P", parent, 0),
    node("L", parent, (list) => [
      node("LI", list, (item) => [
        node("Lbl", item, 2),
        node("LBody", item, 3),
      ]),
      node("LI", list, (item) => [
        node("Lbl", item, 4),
        node("LBody", item, 5),
      ]),
    ]),
    node("Table", parent, (table) => [
      node("TR", table, (row) => [node("TH", row, 6), node("TH", row, 7)]),
      node("TR", table, (row) => [node("TD", row, 8), node("TD", row, 9)]),
    ]),
  ]);
  root.set(PDFName.of("K"), context.obj([document]));
  root.set(PDFName.of("ParentTree"), context.obj({ Nums: [0, parents] }));
  page.node.set(PDFName.of("StructParents"), context.obj(0));
  pdf.catalog.set(PDFName.of("StructTreeRoot"), rootRef);
  pdf.catalog.set(PDFName.of("MarkInfo"), context.obj({ Marked: true }));
  for (const [id, text] of [
    "Paragraph follows heading.",
    "Semantic heading",
    "3.",
    "List alpha",
    "4.",
    "List beta",
    "Item",
    "Quantity",
    "Pencils",
    "001",
  ].entries()) {
    page.pushOperators(
      PDFOperator.of("BDC", [PDFName.of("Span"), context.obj({ MCID: id })]),
    );
    page.drawText(text, { x: 30, y: 470 - id * 36, size: 14 });
    page.pushOperators(PDFOperator.of("EMC"));
  }
  await fs.writeFile(input, await pdf.save());
  const selected = {
    id: "selected",
    source: 0,
    index: 1,
    rotation: 0,
    annotations: [],
  };
  const pdfOptions = validatePdfEdit({
    action: "save",
    sources: [{ id: "source", revision: "1" }],
    pages: [selected],
  });
  const ctx = {
    dir,
    inputs: [input],
    engines: {},
    font: path.resolve("resources/fonts/NotoSans-Regular.ttf"),
  };
  await assert.rejects(
    () => composeEditedPdf(ctx, { ...pdfOptions, action: "save" }),
    /erişilebilirlik etiketlerini/,
  );
  const [intact] = await pdfEditorJob({
    ...ctx,
    options: {
      pdf: {
        ...pdfOptions,
        action: "save",
        pages: [{ ...selected, index: 0 }, selected],
      },
    },
  });
  const readable = await readPDF(intact);
  try {
    assert.ok(await (await readable.getPage(2)).getStructTree());
  } finally {
    await readable.destroy();
  }


});

test("Form appearance and image placement survive shared PDF and PNG rendering", async () => {
  await fs.mkdir(".cxp-test", { recursive: true });
  const dir = await fs.mkdtemp(path.resolve(".cxp-test/pdf-form-"));
  const input = path.join(dir, "form.pdf");
  const stamp = path.join(dir, "stamp.png");
  const pdf = await PDFDocument.create();
  const page = pdf.addPage([250, 350]);
  const field = pdf.getForm().createTextField("Full name");
  field.addToPage(page, { x: 12, y: 260, width: 160, height: 28 });
  await fs.writeFile(input, await pdf.save());
  const canvas = createCanvas(25, 25);
  const painter = canvas.getContext("2d");
  painter.fillStyle = "#db192d";
  painter.fillRect(0, 0, 25, 25);
  await fs.writeFile(stamp, canvas.toBuffer("image/png"));
  const model = validatePdfEdit({
    action: "save",
    sources: [
      { id: "a", revision: "1" },
      { id: "b", revision: "1" },
    ],
    pages: [
      {
        id: "page",
        source: 0,
        index: 0,
        rotation: 90,
        annotations: [
          {
            id: "stamp",
            type: "image",
            source: 1,
            angle: 90,
            x: 160,
            y: 70,
            width: 25,
            height: 25,
            color: "#000000",
          },
        ],
      },
    ],
    forms: { "Full name": "İlknur Şığ" },
  });
  const ctx = {
    dir,
    inputs: [input, stamp],
    font: path.resolve("resources/fonts/NotoSans-Regular.ttf"),
    engines: {},
  };
  const [editable] = await pdfEditorJob({ ...ctx, options: { pdf: model } });
  const activeForm = (
    await PDFDocument.load(await fs.readFile(editable))
  ).getForm();
  assert.equal(activeForm.getTextField("Full name").getText(), "İlknur Şığ");
  const [flattened] = await pdfEditorJob({
    ...ctx,
    options: { pdf: { ...model, flatten: true } },
  });
  const reopened = await PDFDocument.load(await fs.readFile(flattened));
  assert.equal(reopened.getForm().getFields().length, 0);
  const [image] = await pdfEditorJob({
    ...ctx,
    options: { pdf: { ...model, action: "png", dpi: 72 } },
  });
  const rendered = await loadImage(image);
  assert.deepEqual([rendered.width, rendered.height], [350, 250]);
  const preview = createCanvas(350, 250),
    context = preview.getContext("2d");
  context.drawImage(rendered, 0, 0);
  const data = context.getImageData(0, 0, 350, 250).data;
  let red = 0;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i] > 170 && data[i + 1] < 65 && data[i + 2] < 90) red++;
  }
  assert.ok(red > 450, "Rotated PNG retains the placed signature graphic");
  const [extracted] = await pdfEditorJob({
    ...ctx,
    options: { pdf: { ...model, action: "images" } },
  });
  const embedded = await loadImage(extracted);
  assert.deepEqual([embedded.width, embedded.height], [25, 25]);
});
