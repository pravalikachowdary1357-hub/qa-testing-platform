import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import type { CellDef, RowInput, Styles } from 'jspdf-autotable';
import type { CellStyle, Sheet } from './xlsx';

// Renders the same Sheet object the Excel writer uses as a PDF, so every
// QMICS report (test cases, defects, requirements, ...) downloads as a file
// that opens with a double-click on any computer, with no Excel needed.

const PT_TO_MM = 0.3528;
const MARGIN = 8;

function colNumber(letters: string): number {
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n;
}

function parseRef(text: string): { row: number; col: number } {
  const m = /^([A-Z]+)(\d+)$/.exec(text);
  return m ? { col: colNumber(m[1]), row: Number(m[2]) } : { col: 1, row: 1 };
}

function rgb(hex: string | undefined): [number, number, number] | undefined {
  if (!hex || !/^[0-9a-fA-F]{6}$/.test(hex)) return undefined;
  return [parseInt(hex.slice(0, 2), 16), parseInt(hex.slice(2, 4), 16), parseInt(hex.slice(4, 6), 16)];
}

function valueAt(sheet: Sheet, row: number, col: number): string {
  const cell = sheet.cells.get(`${colLabel(col)}${row}`);
  if (!cell || cell.value === null || cell.value === undefined) return '';
  return String(cell.value);
}

function colLabel(col: number): string {
  let n = col;
  let out = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

// The reports only use two formula shapes (totals): COUNTA(range) and
// COUNTIF(range,"text"). PDFs have no formulas, so evaluate them here.
function evaluateFormula(sheet: Sheet, formula: string): string {
  const counta = /^COUNTA\(([A-Z]+\d+):([A-Z]+\d+)\)$/.exec(formula);
  const countif = /^COUNTIF\(([A-Z]+\d+):([A-Z]+\d+),"(.*)"\)$/.exec(formula);
  const m = counta ?? countif;
  if (!m) return '';
  const a = parseRef(m[1]);
  const b = parseRef(m[2]);
  let count = 0;
  for (let r = Math.min(a.row, b.row); r <= Math.max(a.row, b.row); r += 1) {
    for (let c = Math.min(a.col, b.col); c <= Math.max(a.col, b.col); c += 1) {
      const v = valueAt(sheet, r, c);
      if (counta ? v !== '' : v === m[3]) count += 1;
    }
  }
  return String(count);
}

function toStyles(style: CellStyle | undefined, minHeightMm: number, tiny: boolean): Partial<Styles> {
  const size = style?.font?.size ?? 10;
  const bold = style?.font?.bold === true;
  const italic = style?.font?.italic === true;
  const fill = rgb(style?.fill);
  const text = rgb(style?.font?.color);
  const line = rgb(style?.border?.color);
  const v = style?.align?.v;
  return {
    fontSize: tiny ? 1 : Math.max(5.5, Math.min(11, size * 0.65)),
    fontStyle: bold && italic ? 'bolditalic' : bold ? 'bold' : italic ? 'italic' : 'normal',
    textColor: text ?? [15, 23, 42],
    fillColor: fill ?? false,
    halign: style?.align?.h ?? 'left',
    valign: v === 'center' || v === undefined ? 'middle' : v,
    lineColor: line ?? [203, 213, 225],
    lineWidth: style?.border ? 0.2 : 0,
    cellPadding: tiny ? 0 : { top: 1, bottom: 1, left: 1.2, right: 1.2 },
    minCellHeight: minHeightMm,
    overflow: 'linebreak',
  };
}

export function downloadPdf(filename: string, sheet: Sheet): void {
  let maxRow = 0;
  let maxCol = 0;
  for (const cell of sheet.cells.values()) {
    if (cell.r > maxRow) maxRow = cell.r;
    if (cell.c > maxCol) maxCol = cell.c;
  }

  // Merged blocks: the origin cell spans, the rest are skipped.
  const spans = new Map<string, { rowSpan: number; colSpan: number }>();
  const covered = new Set<string>();
  for (const merge of sheet.merges) {
    const [from, to] = merge.split(':');
    const a = parseRef(from);
    const b = parseRef(to);
    spans.set(`${a.row},${a.col}`, { rowSpan: b.row - a.row + 1, colSpan: b.col - a.col + 1 });
    for (let r = a.row; r <= b.row; r += 1) {
      for (let c = a.col; c <= b.col; c += 1) {
        if (r !== a.row || c !== a.col) covered.add(`${r},${c}`);
      }
    }
  }

  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const usable = doc.internal.pageSize.getWidth() - MARGIN * 2;

  const widths: number[] = [];
  let totalWidth = 0;
  for (let c = 1; c <= maxCol; c += 1) {
    const w = sheet.colWidths.get(c) ?? 12;
    widths.push(w);
    totalWidth += w;
  }
  const columnStyles: Record<number, { cellWidth: number }> = {};
  widths.forEach((w, i) => {
    columnStyles[i] = { cellWidth: (w / totalWidth) * usable };
  });

  const buildRow = (r: number): RowInput => {
    const heightPt = sheet.rowHeights.get(r);
    const tiny = heightPt !== undefined && heightPt < 8;
    const minHeight = heightPt ? heightPt * PT_TO_MM * 0.85 : 0;
    const row: CellDef[] = [];
    for (let c = 1; c <= maxCol; c += 1) {
      if (covered.has(`${r},${c}`)) continue;
      const cell = sheet.cells.get(`${colLabel(c)}${r}`);
      const span = spans.get(`${r},${c}`);
      const content = cell?.formula ? evaluateFormula(sheet, cell.formula) : valueAt(sheet, r, c);
      row.push({
        content: tiny ? '' : content,
        colSpan: span?.colSpan ?? 1,
        rowSpan: span?.rowSpan ?? 1,
        styles: toStyles(cell?.style, minHeight, tiny),
      });
    }
    return row;
  };

  const titleRow = sheet.printTitleRow;
  const rowsWithCells = new Set<number>();
  for (const cell of sheet.cells.values()) rowsWithCells.add(cell.r);
  const rowsFrom = (from: number, to: number): RowInput[] => {
    const out: RowInput[] = [];
    for (let r = from; r <= to; r += 1) {
      // Rows nobody wrote to are just Excel spacing; leave them out of the PDF.
      if (rowsWithCells.has(r)) out.push(buildRow(r));
    }
    return out;
  };

  const common = {
    theme: 'plain' as const,
    margin: { left: MARGIN, right: MARGIN, top: MARGIN, bottom: 12 },
    tableWidth: usable,
    columnStyles,
    styles: { overflow: 'linebreak' as const },
  };

  if (titleRow && titleRow > 1 && titleRow < maxRow) {
    autoTable(doc, { ...common, body: rowsFrom(1, titleRow - 1) });
    const finalY = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? MARGIN;
    autoTable(doc, {
      ...common,
      startY: finalY,
      head: [buildRow(titleRow)],
      body: rowsFrom(titleRow + 1, maxRow),
      showHead: 'everyPage',
    });
  } else {
    autoTable(doc, { ...common, body: rowsFrom(1, maxRow) });
  }

  const pages = doc.getNumberOfPages();
  const height = doc.internal.pageSize.getHeight();
  doc.setFontSize(7);
  doc.setTextColor(100, 116, 139);
  for (let p = 1; p <= pages; p += 1) {
    doc.setPage(p);
    doc.text(`Page ${p} of ${pages}`, doc.internal.pageSize.getWidth() / 2, height - 5, { align: 'center' });
  }

  doc.save(filename);
}
