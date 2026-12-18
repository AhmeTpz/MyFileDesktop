import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import { PDFDocument, PDFName, PDFString } from "pdf-lib";
import {
  readDocxLayoutParts,
  inspectDocxLayout,
  inspectDocxPdfArtifacts,
  prepareCompatibleDocx,
  preservesOfficeText,
  preservesOfficeLinks,
  preservesOfficeGraphics,
} from "../native/office-layout.mjs";
import { officeJob } from "../native/extra-engines.mjs";
import { Packages } from "../native/packages.mjs";
import {
  officeLayoutParts,
  writeOfficeFixture,
} from "./helpers/office-layout-fixture.mjs";

async function directory() {
  await fs.mkdir(".cxp-office-layout-tests", { recursive: true });
  return fs.mkdtemp(path.resolve(".cxp-office-layout-tests/run-"));
}
test("Layout compatibility excludes flowing text, tables, explicit breaks, stale multipage metadata and existing legacy documents", () => {
  assert.equal(inspectDocxLayout(officeLayoutParts()).anchors, 3);
  for (const options of [{ flow: true }, { pages: 2 }, { compatibility: 14 }])
    assert.equal(inspectDocxLayout(officeLayoutParts(options)), null);
  const original = officeLayoutParts();
  for (const xml of [
    original["word/document.xml"].replace(
      "<w:body>",
      "<w:body><w:p><w:r><w:t>REAL FLOWING CONTENT</w:t></w:r></w:p>",
    ),
    original["word/document.xml"].replace("<w:body>", "<w:body><w:tbl/>"),
    original["word/document.xml"].replace(
      "<w:body>",
      '<w:body><w:p><w:r><w:br w:type="page"/></w:r></w:p>',
    ),
  ])
    assert.equal(
      inspectDocxLayout({ ...original, "word/document.xml": xml }),
      null,
    );
  assert.throws(() =>
    inspectDocxLayout({
      ...original,
      "word/settings.xml":
        '<!DOCTYPE x [<!ENTITY external SYSTEM "file:///outside">]>' +
        original["word/settings.xml"],
    }),
  );
});

test("Compatibility copy changes only settings; original archive and body remain byte-identical", async () => {
  const root = await directory(),
    parts = officeLayoutParts(),
    source = await writeOfficeFixture(path.join(root, "source"), parts),
    before = await fs.readFile(source);
  const parsed = await readDocxLayoutParts(source),
    fixed = await prepareCompatibleDocx(
      source,
      path.join(root, "copy"),
      inspectDocxLayout(parsed),
    ),
    after = await readDocxLayoutParts(fixed);
  assert.deepEqual(await fs.readFile(source), before);
  assert.equal(after["word/document.xml"], parsed["word/document.xml"]);
  assert.equal(after["docProps/app.xml"], parsed["docProps/app.xml"]);
  assert.match(after["word/settings.xml"], /w:val="14"/);
  assert.equal(inspectDocxLayout(after), null);
  const large = await writeOfficeFixture(path.join(root, "large"), {
    ...parts,
    "word/settings.xml": "x".repeat(1024 ** 2 + 1),
  });
  await assert.rejects(readDocxLayoutParts(large), /limit/);
});

async function pdfFile(root, name, text, uri, y = 700) {
  const pdf = await PDFDocument.create(),
    page = pdf.addPage();
  page.drawText(text, { x: 50, y });
  if (uri) {
    const action = pdf.context.obj({
        Type: "Action",
        S: "URI",
        URI: PDFString.of(uri),
      }),
      annotation = pdf.context.obj({
        Type: "Annot",
        Subtype: "Link",
        Rect: [0, 0, 100, 100],
        A: action,
      });
    page.node.set(
      PDFName.of("Annots"),
      pdf.context.obj([pdf.context.register(annotation)]),
    );
  }
  const output = path.join(root, name + ".pdf");
  await fs.writeFile(output, await pdf.save());
  return output;
}
test("Candidate validation rejects removed text or external links", async () => {
  const root = await directory(),
    original = await pdfFile(
      root,
      "original",
      "PUBLIC DATA 123",
      "https://example.org/reference",
    ),
    good = await pdfFile(
      root,
      "good",
      "PUBLIC DATA 123",
      "https://example.org/reference",
    ),
    lostText = await pdfFile(
      root,
      "text-loss",
      "PUBLIC DATA",
      "https://example.org/reference",
    ),
    lostLink = await pdfFile(root, "link-loss", "PUBLIC DATA 123");
  assert.equal(await preservesOfficeText(original, good), true);
  assert.equal(await preservesOfficeText(original, lostText), false);
  assert.equal(await preservesOfficeLinks(original, good), true);
  assert.equal(await preservesOfficeLinks(original, lostLink), false);
  const clipped = await pdfFile(
    root,
    "off-page",
    "PUBLIC DATA 123",
    "https://example.org/reference",
    1000,
  );
  assert.equal(await preservesOfficeText(original, clipped), false);
});

const resources = path.resolve("resources"),
  packs = new Packages({ root: path.resolve(".cxp-test/packages"), resources });
await packs.init();
const office = await packs.executable("office", "soffice.bin");
test(
  "Real Office keeps valid single-page layouts and genuine two-page flowing documents unchanged",
  { skip: !office },
  async () => {
    const root = await directory(),
      source = await writeOfficeFixture(path.join(root, "fixture")),
      before = createHash("sha256")
        .update(await fs.readFile(source))
        .digest("hex");
    const convert = async (input, name, layout) => {
      const dir = path.join(root, name);
      await fs.mkdir(dir);
      const notices = [];
      const [output] = await officeJob({
        inputs: [input],
        options: { format: "pdf", layout },
        dir,
        engines: { office },
        notice: (n) => notices.push(n),
      });
      return {
        output,
        pages: (
          await PDFDocument.load(await fs.readFile(output))
        ).getPageCount(),
        notices,
      };
    };
    const standard = await convert(source, "standard", "standard");
    assert.equal(standard.pages, 1);
    const compatible = await convert(source, "automatic", "auto");
    assert.equal(compatible.pages, 1);
    assert.deepEqual(compatible.notices, []);
    assert.equal(
      await preservesOfficeText(standard.output, compatible.output),
      true,
    );
    assert.equal(
      createHash("sha256")
        .update(await fs.readFile(source))
        .digest("hex"),
      before,
    );
    const flow = await writeOfficeFixture(
        path.join(root, "flow"),
        officeLayoutParts({ flow: true }),
      ),
      flowResult = await convert(flow, "flow-conversion", "auto");
    assert.equal(flowResult.pages, 2);
    assert.deepEqual(flowResult.notices, []);
  },
);

test("DOCX PDF artifact sanitization removes stray revision/tab underlines and preserves floating divider lines", async () => {
  const root = await directory();
  const base = officeLayoutParts();
  const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
  const WP = "http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing";
  const A = "http://schemas.openxmlformats.org/drawingml/2006/main";
  const WPS = "http://schemas.microsoft.com/office/word/2010/wordprocessingShape";
  const MC = "http://schemas.openxmlformats.org/markup-compatibility/2006";
  const emu = (n) => Math.round(n * 12700);
  const line = `<w:r><mc:AlternateContent><mc:Choice Requires="wps"><w:drawing><wp:anchor distT="0" distB="0" distL="0" distR="0" simplePos="0" relativeHeight="9" behindDoc="0" locked="0" layoutInCell="1" allowOverlap="1"><wp:simplePos x="0" y="0"/><wp:positionH relativeFrom="column"><wp:posOffset>${emu(0)}</wp:posOffset></wp:positionH><wp:positionV relativeFrom="paragraph"><wp:posOffset>${emu(85)}</wp:posOffset></wp:positionV><wp:extent cx="${emu(180)}" cy="0"/><wp:effectExtent l="0" t="0" r="0" b="0"/><wp:wrapNone/><wp:docPr id="9" name="Divider line"/><wp:cNvGraphicFramePr/><a:graphic><a:graphicData uri="${WPS}"><wps:wsp><wps:cNvCnPr/><wps:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${emu(180)}" cy="0"/></a:xfrm><a:prstGeom prst="line"><a:avLst/></a:prstGeom><a:ln w="12700"><a:solidFill><a:srgbClr val="000000"/></a:solidFill></a:ln></wps:spPr></wps:wsp></a:graphicData></a:graphic></wp:anchor></w:drawing></mc:Choice><mc:Fallback/></mc:AlternateContent></w:r>`;

  const layoutWithLine = inspectDocxLayout({
    ...base,
    "word/document.xml": base["word/document.xml"].replace("</w:p><w:sectPr", `${line}</w:p><w:sectPr`),
  });
  assert.ok(layoutWithLine?.document);
  assert.ok(!layoutWithLine.document.includes("wrapSquare"));
  assert.ok(layoutWithLine.document.includes("wrapNone"));

  // Plain textbox fixture leaves document.xml untouched
  assert.equal(inspectDocxLayout(base).document, undefined);

  const dirtyDoc = `<?xml version="1.0"?><w:document xmlns:w="${W}"><w:body>
    <w:p><w:r><w:t>Phone </w:t></w:r><w:ins w:id="1" w:author="A" w:date="2026-01-01T00:00:00Z"><w:r><w:t>+90 555 000</w:t></w:r></w:ins><w:del w:id="2" w:author="A" w:date="2026-01-01T00:00:00Z"><w:r><w:delText>OLD</w:delText></w:r></w:del></w:p>
    <w:p><w:r><w:rPr><w:u w:val="single"/></w:rPr><w:t>Title</w:t><w:tab/></w:r><w:r><w:rPr><w:u w:val="single"/></w:rPr><w:t xml:space="preserve">    </w:t></w:r></w:p>
  </w:body></w:document>`;
  const sanitized = inspectDocxPdfArtifacts({
    ...base,
    "word/document.xml": dirtyDoc,
  });
  assert.ok(sanitized?.document);
  assert.equal(sanitized.document.includes("<w:ins"), false);
  assert.equal(sanitized.document.includes("<w:del"), false);
  assert.equal(sanitized.document.includes("+90 555 000"), true);
  assert.equal(sanitized.document.includes("OLD"), false);

  if (office) {
    const dirtyPath = await writeOfficeFixture(path.join(root, "dirty"), {
      ...base,
      "word/document.xml": dirtyDoc,
    });
    const outAuto = path.join(root, "out-auto");
    await fs.mkdir(outAuto);
    const [autoPdf] = await officeJob({
      inputs: [dirtyPath],
      options: { format: "pdf", layout: "auto" },
      dir: outAuto,
      engines: { office },
    });
    const outStd = path.join(root, "out-std");
    await fs.mkdir(outStd);
    const [stdPdf] = await officeJob({
      inputs: [dirtyPath],
      options: { format: "pdf", layout: "standard" },
      dir: outStd,
      engines: { office },
    });
    const countStrokes = async (file) => {
      const { readPDF } = await import("../native/core-engines.mjs");
      const { OPS } = await import("pdfjs-dist/legacy/build/pdf.mjs");
      const doc = await readPDF(file);
      const page = await doc.getPage(1);
      const ops = await page.getOperatorList();
      let lines = 0;
      for (let i = 0; i < ops.fnArray.length; i++) {
        if (ops.fnArray[i] !== OPS.constructPath) continue;
        const [minX, minY, maxX, maxY] = ops.argsArray[i][2];
        if (maxY - minY <= 2.5 && maxX - minX >= 1) lines++;
      }
      await doc.destroy();
      return lines;
    };
    const stdLines = await countStrokes(stdPdf);
    const autoLines = await countStrokes(autoPdf);
    assert.ok(stdLines > autoLines, `Expected fewer underline strokes in auto (${autoLines}) than standard (${stdLines})`);
    assert.equal(autoLines, 1, "Only 'Title' intentional underline should remain");
    assert.equal(await preservesOfficeGraphics(autoPdf, autoPdf), true);
  }
});
