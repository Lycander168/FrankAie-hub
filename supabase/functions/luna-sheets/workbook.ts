import XLSX from "xlsx-js-style";
import { BLANK, type WorkbookJob } from "./types.ts";

const FONT = { name: "Arial", sz: 10 };
const HEAD = {
  font: { ...FONT, bold: true, color: { rgb: "FFFFFF" } },
  fill: { fgColor: { rgb: "1F3A5F" } },
  alignment: { horizontal: "center", vertical: "center", wrapText: true },
};
const TOTAL = { font: { ...FONT, bold: true }, fill: { fgColor: { rgb: "E8EDF3" } } };
const NUMBER = "#,##0.##;(#,##0.##);-";
const INTEGER = "#,##0;(#,##0);-";

type Out = Record<string, unknown>;
const str = (v: string, s: Out = { font: FONT }): Out => ({ t: "s", v, s });
const sum = (values: number[]) => Math.round(values.reduce((a, b) => a + b, 0) * 100) / 100;
const col = XLSX.utils.encode_col;

function sheet(rows: Out[][], widths: number[], filterRow?: number) {
  const ws: XLSX.WorkSheet = {};
  rows.forEach((row, r) => row.forEach((cell, c) => ws[XLSX.utils.encode_cell({ r, c })] = cell));
  const last = Math.max(...rows.map((r) => r.length)) - 1;
  ws["!ref"] = `A1:${col(last)}${rows.length}`;
  ws["!cols"] = widths.map((wch) => ({ wch }));
  if (filterRow) ws["!autofilter"] = { ref: `A${filterRow}:${col(last)}${rows.length - 1}` };
  return ws;
}

/** 每個數值一張交叉表（列欄位 × 月份），加上可再插入樞紐分析表的彙總資料。合計都是公式。 */
export function buildWorkbook(job: WorkbookJob): Uint8Array {
  const book = XLSX.utils.book_new();
  const used = new Set<string>();
  const add = (ws: XLSX.WorkSheet, name: string) => {
    const clean = name.replace(/[\\/?*[\]:']/g, " ").trim() || "工作表";
    let unique = clean.slice(0, 31);
    for (let n = 2; used.has(unique.toLowerCase()); n++) unique = `${clean.slice(0, 27)}(${n})`;
    used.add(unique.toLowerCase());
    XLSX.utils.book_append_sheet(book, ws, unique);
  };

  add(
    sheet([[str(job.title, { font: { ...FONT, sz: 14, bold: true } })], [], ...job.notes.map((n) => [str(n)])], [110]),
    "說明",
  );

  const { barcodes } = job;
  const barcodeKey = barcodes ? job.rowFields.indexOf(barcodes.field) : -1;
  const extra = (keys: string[]): Out[] => {
    if (!barcodes) return [];
    const found = Object.hasOwn(barcodes.found, keys[barcodeKey]) ? barcodes.found[keys[barcodeKey]] : undefined;
    const state = keys[barcodeKey] === BLANK ? "來源沒填型號" : !found ? "料號表無此型號" : found.length === 0 ? "料號表條碼空白" : found.length === 1 ? "相符" : "待確認";
    return [str(found?.join(" / ") ?? ""), str(state)];
  };
  const heads = [...job.rowFields, ...(barcodes ? ["國際條碼", "比對結果"] : [])].map((h) => str(h, HEAD));
  const widths = [...job.rowFields.map((_, i) => i === 0 ? 34 : 24), ...(barcodes ? [18, 16] : [])];
  const months = job.months.length > 0 ? job.months : [""];

  const lines = new Map<string, { keys: string[]; cells: Map<string, number[]> }>();
  for (const g of job.groups) {
    const id = JSON.stringify(g.keys);
    if (!lines.has(id)) lines.set(id, { keys: g.keys, cells: new Map() });
    const cells = lines.get(id)!.cells;
    const now = cells.get(g.month);
    cells.set(g.month, g.sums.map((v, i) => v + (now?.[i] ?? 0)));
  }

  job.values.forEach((name, n) => {
    const value = (l: { cells: Map<string, number[]> }, m: string) => sum([l.cells.get(m)?.[n] ?? 0]);
    const sorted = [...lines.values()].map((l) => ({ l, nums: months.map((m) => value(l, m)) }))
      .sort((a, b) => sum(b.nums) - sum(a.nums));
    const z = sorted.every(({ nums }) => nums.every(Number.isInteger)) ? INTEGER : NUMBER;
    const first = col(heads.length), last = col(heads.length + months.length - 1);
    const withTotal = job.months.length > 0;
    const num = (v: number, f?: string, s: Out = { font: FONT }): Out => ({ t: "n", v, z, s, ...(f ? { f } : {}) });
    const rows: Out[][] = [[
      ...heads,
      ...months.map((m) => str(m || name, HEAD)),
      ...(withTotal ? [str("合計", HEAD)] : []),
    ]];
    sorted.forEach(({ l, nums }, i) => {
      const r = i + 2;
      rows.push([
        ...l.keys.map((k) => str(k)),
        ...extra(l.keys),
        ...nums.map((v) => num(v)),
        ...(withTotal ? [num(sum(nums), `SUM(${first}${r}:${last}${r})`)] : []),
      ]);
    });
    const end = rows.length;
    const totals = months.map((_, i) => sum(sorted.map(({ nums }) => nums[i])));
    rows.push([
      ...heads.map((_, i) => str(i === 0 ? "合計" : "", TOTAL)),
      ...[...totals, ...(withTotal ? [sum(totals)] : [])].map((v, i) => {
        const c = col(heads.length + i);
        return num(v, `SUM(${c}2:${c}${end})`, TOTAL);
      }),
    ]);
    add(sheet(rows, [...widths, ...months.map(() => 13), 14], 1), `交叉表_${name}`);
  });

  const flat: Out[][] = [[
    ...(job.months.length > 0 ? [str("月份", HEAD)] : []),
    ...heads,
    ...job.values.map((v) => str(v, HEAD)),
  ]];
  for (const m of months) {
    for (const l of lines.values()) {
      const sums = l.cells.get(m);
      if (!sums) continue;
      flat.push([
        ...(job.months.length > 0 ? [str(m)] : []),
        ...l.keys.map((k) => str(k)),
        ...extra(l.keys),
        ...sums.map((v) => ({ t: "n", v: sum([v]), z: NUMBER, s: { font: FONT } })),
      ]);
    }
  }
  const flatSheet = sheet(flat, [...(job.months.length > 0 ? [10] : []), ...widths, ...job.values.map(() => 14)]);
  flatSheet["!autofilter"] = { ref: flatSheet["!ref"]! };
  add(flatSheet, "彙總資料");
  return new Uint8Array(XLSX.write(book, { type: "array", bookType: "xlsx", compression: true }));
}
