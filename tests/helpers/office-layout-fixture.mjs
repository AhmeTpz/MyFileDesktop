import fs from "node:fs/promises";
import path from "node:path";
import seven from "7zip-bin";
import { run } from "../../native/util.mjs";

export const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
export const WP =
  "http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing";
const A = "http://schemas.openxmlformats.org/drawingml/2006/main";
const WPS = "http://schemas.microsoft.com/office/word/2010/wordprocessingShape";
const MC = "http://schemas.openxmlformats.org/markup-compatibility/2006";
const emu = (n) => Math.round(n * 12700);
const paragraph = (text) =>
  `<w:p><w:pPr><w:spacing w:line="280" w:lineRule="exact"/></w:pPr><w:r><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial"/><w:sz w:val="22"/></w:rPr><w:t>${text}</w:t></w:r></w:p>`;
function box(id, x, y, width, height, text) {
  const content = text.startsWith("PUBLIC MAIN")
    ? Array.from({ length: 24 }, (_, i) =>
        paragraph(`PUBLIC MAIN CONTENT LINE ${i + 1}`),
      ).join("")
    : paragraph(text);
  return `<w:r><w:drawing><wp:anchor distT="45720" distB="45720" distL="114300" distR="114300" simplePos="0" relativeHeight="${id}" behindDoc="0" locked="0" layoutInCell="1" allowOverlap="1"><wp:simplePos x="0" y="0"/><wp:positionH relativeFrom="column"><wp:posOffset>${emu(x)}</wp:posOffset></wp:positionH><wp:positionV relativeFrom="paragraph"><wp:posOffset>${emu(y)}</wp:posOffset></wp:positionV><wp:extent cx="${emu(width)}" cy="${emu(height)}"/><wp:effectExtent l="0" t="0" r="0" b="0"/><wp:wrapSquare wrapText="bothSides"/><wp:docPr id="${id}" name="Public layout box ${id}"/><wp:cNvGraphicFramePr/><a:graphic><a:graphicData uri="${WPS}"><wps:wsp><wps:cNvSpPr txBox="1"/><wps:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${emu(width)}" cy="${emu(height)}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/><a:ln><a:noFill/></a:ln></wps:spPr><wps:txbx><w:txbxContent>${content}</w:txbxContent></wps:txbx><wps:bodyPr wrap="square" lIns="91440" tIns="45720" rIns="91440" bIns="45720" anchor="t"><a:spAutoFit/></wps:bodyPr></wps:wsp></a:graphicData></a:graphic></wp:anchor></w:drawing></w:r>`;
}

// Original synthetic sample. No user CV, photo, contact information or template assets.
export function officeLayoutParts({
  flow = false,
  pages = 1,
  compatibility = 15,
} = {}) {
  const properties = (size) =>
    `<w:pPr><w:rPr><w:sz w:val="${size}"/></w:rPr></w:pPr>`;
  const spacer = (size) =>
    `<w:r><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial"/><w:sz w:val="${size}"/></w:rPr><w:t xml:space="preserve"> </w:t></w:r>`;
  const section =
    '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="720" w:right="720" w:bottom="720" w:left="720" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr>';
  const body = flow
    ? `${paragraph("PUBLIC FIRST PAGE")}<w:p><w:r><w:br w:type="page"/><w:t>PUBLIC SECOND PAGE</w:t></w:r></w:p>`
    : `<w:p>${properties(24)}${box(1, 0, 0, 500, 30, "PUBLIC HEADER")}</w:p><w:p>${properties(112)}${spacer(112)}</w:p><w:p>${properties(48)}${spacer(48)}</w:p><w:p>${properties(48)}${box(2, 200, 35, 300, 650, "PUBLIC MAIN CONTENT 123")}${box(3, 0, 220, 160, 180, "PUBLIC SIDEBAR 456")}</w:p>`;
  return {
    "[Content_Types].xml":
      '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/settings.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml"/><Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/></Types>',
    "_rels/.rels":
      '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/></Relationships>',
    "word/_rels/document.xml.rels":
      '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/settings" Target="settings.xml"/></Relationships>',
    "word/document.xml": `<?xml version="1.0"?><w:document xmlns:w="${W}" xmlns:wp="${WP}" xmlns:a="${A}" xmlns:wps="${WPS}" xmlns:mc="${MC}"><w:body>${body.replaceAll("<w:drawing>", '<mc:AlternateContent><mc:Choice Requires="wps"><w:drawing>').replaceAll("</w:drawing>", "</w:drawing></mc:Choice><mc:Fallback/></mc:AlternateContent>")}${section}</w:body></w:document>`,
    "word/settings.xml": `<?xml version="1.0"?><w:settings xmlns:w="${W}"><w:compat><w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="${compatibility}"/></w:compat></w:settings>`,
    "docProps/app.xml": `<?xml version="1.0"?><Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Pages>${pages}</Pages><Application>Microsoft Office Word</Application><AppVersion>16.0000</AppVersion></Properties>`,
  };
}

export async function writeOfficeFixture(folder, parts = officeLayoutParts()) {
  await fs.mkdir(folder, { recursive: true });
  for (const [name, data] of Object.entries(parts)) {
    const target = path.join(folder, name);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, data);
  }
  const output = path.join(folder, "public-layout.docx");
  await run(
    seven.path7za,
    ["a", "-tzip", "-bd", "-y", output, ...Object.keys(parts)],
    { cwd: folder },
  );
  return output;
}
