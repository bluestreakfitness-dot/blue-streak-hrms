import ExcelJS from "exceljs";
import { looksLikeFourPunch, parseFourPunch, type FourPunchOptions } from "./fourPunch";
import { parseRawLog } from "./rawLog";
import type { Cell, Grid, ParseResult } from "./types";

function normaliseCell(v: ExcelJS.CellValue): Cell {
  if (v === null || v === undefined) return null;
  if (v instanceof Date || typeof v === "string" || typeof v === "number" || typeof v === "boolean") return v;
  if (typeof v === "object") {
    if ("richText" in v) return v.richText.map((t) => t.text).join("");
    if ("result" in v) return normaliseCell(v.result as ExcelJS.CellValue);
    if ("text" in v) return String(v.text);
    if ("error" in v) return null;
  }
  return String(v);
}

export async function xlsxToGrid(buf: ArrayBuffer): Promise<Grid> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf);
  const ws = wb.worksheets[0];
  if (!ws) return [];
  const grid: Grid = [];
  ws.eachRow({ includeEmpty: true }, (row, rowNumber) => {
    const cells: Cell[] = [];
    row.eachCell({ includeEmpty: true }, (cell, col) => {
      // Merged cells repeat the master's value; keep it only on the master cell.
      cells[col - 1] = cell.isMerged && cell.master.address !== cell.address ? null : normaliseCell(cell.value);
    });
    grid[rowNumber - 1] = cells;
  });
  for (let i = 0; i < grid.length; i++) grid[i] ??= [];
  return grid;
}

export function csvToGrid(text: string): Grid {
  const rows: Grid = [];
  let row: Cell[] = [];
  let field = "";
  let quoted = false;
  const delim = (text.split(/\r?\n/, 1)[0].match(/\t/g)?.length ?? 0) > 0 ? "\t" : ",";
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === delim) {
      row.push(field);
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else field += ch;
  }
  if (field || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows.map((r) => r.map((c) => (c === "" ? null : c)));
}

export async function parseAttendanceFile(name: string, buf: ArrayBuffer, opts: FourPunchOptions = {}): Promise<ParseResult> {
  const lower = name.toLowerCase();
  let grid: Grid;
  if (lower.endsWith(".xlsx")) grid = await xlsxToGrid(buf);
  else if (lower.endsWith(".csv") || lower.endsWith(".txt")) grid = csvToGrid(new TextDecoder().decode(buf));
  else if (lower.endsWith(".xls")) {
    throw new Error("This is an old .xls file. Open it in Excel and use Save As > Excel Workbook (.xlsx), then upload that.");
  } else throw new Error("Upload an .xlsx or .csv file.");
  return looksLikeFourPunch(grid) ? parseFourPunch(grid, opts) : parseRawLog(grid);
}
