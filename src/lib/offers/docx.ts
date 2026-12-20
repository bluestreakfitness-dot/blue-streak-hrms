import "server-only";
import { readFile } from "node:fs/promises";
import path from "node:path";
import JSZip from "jszip";
import { blocksToDocx, type Block, type DocxStyle } from "./letter";

// Templates are built by scripts/build-letterheads.py from each branch's Word letterhead.
// Margins differ per letterhead, so the body indent is set to line up with each one's branding.
const STYLES: Record<string, DocxStyle> = {
  "FIT7-SRE": { font: "Segoe UI", size: 19, indentLeft: 700, indentRight: 500 },
  "FIT7-HDW": { font: "Segoe UI", size: 19, indentLeft: 700, indentRight: 500 },
  "FIT7-YNR": { font: "Segoe UI", size: 19, indentLeft: 700, indentRight: 500 },
  "ICN-KNL": { font: "Calibri", size: 21, indentLeft: 0, indentRight: 0 },
  "ICN-DDN": { font: "Calibri", size: 21, indentLeft: 0, indentRight: 0 },
  EHS: { font: "Calibri", size: 21, indentLeft: 0, indentRight: 0 },
  HSC: { font: "Times New Roman", size: 22, indentLeft: 300, indentRight: 300 },
  RSC: { font: "Times New Roman", size: 22, indentLeft: 300, indentRight: 300 },
};

export const LETTERHEAD_CODES = Object.keys(STYLES);

export function hasLetterhead(branchCode: string) {
  return branchCode in STYLES;
}

/** The letter as a Word file on the branch's letterhead. */
export async function offerDocx(branchCode: string, blocks: Block[]): Promise<Buffer> {
  const style = STYLES[branchCode];
  if (!style) throw new Error(`No letterhead for branch ${branchCode}`);
  const file = await readFile(path.join(process.cwd(), "src", "letterheads", `${branchCode}.docx`));
  const zip = await JSZip.loadAsync(file);
  const doc = await zip.file("word/document.xml")!.async("string");
  const placeholder = "<w:p><w:r><w:t>{{BODY}}</w:t></w:r></w:p>";
  if (!doc.includes(placeholder)) throw new Error("Letterhead template has no {{BODY}} placeholder");
  zip.file("word/document.xml", doc.replace(placeholder, blocksToDocx(blocks, style)));
  return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
}
