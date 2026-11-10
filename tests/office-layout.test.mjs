import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import { PDFDocument, PDFName, PDFString } from "pdf-lib";
import {
  readDocxLayoutParts,
  inspectDocxLayout,
  prepareCompatibleDocx,
  preservesOfficeText,
  preservesOfficeLinks,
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
