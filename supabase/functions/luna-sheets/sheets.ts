import * as XLSX from "@e965/xlsx";

export type Cell = string | number | null;
export interface Sheet {
  name: string;
  rows: Cell[][];
}

const MAX_ROWS = 20_000;
const MAX_COLS = 100;
const ROWS_PER_READ = 100;
const MAX_CHARS = 30_000;
const MAX_GROUPS = 100;
const HIDDEN = "[個資已隱藏]";
const PERSONAL_HEADER =
  /^(買家(帳號|姓名|名稱|備註)?|(收件|收貨|訂購|聯絡)(人|者).*|(客戶|會員)(姓名|帳號)|姓名|.*(電話|手機|地址|身分證|身份證|電子郵件|e-?mail).*)$/i;
export const TOTAL_ROW = /^(總計|合計|小計|total)/i;

function cellValue(cell: XLSX.CellObject | undefined): Cell {
  if (!cell || cell.v === undefined || cell.v === null || cell.t === "z") return null;
  if (cell.t === "n") {
    return cell.z && XLSX.SSF.is_date(String(cell.z)) ? XLSX.SSF.format("yyyy-mm-dd", cell.v) : Number(cell.v);
  }
  if (cell.t === "e") return cell.w ?? "#錯誤";
  return String(cell.v).trim() || null;
}

const isPersonalHeader = (c: Cell) =>
  typeof c === "string" && c.length <= 20 && !/\d/.test(c) && PERSONAL_HEADER.test(c);

/**
 * 遮住買家帳號、姓名、電話、地址等欄位；之後的讀取與加總都只看得到遮過的內容。
 * 欄位一旦判定為個資就不再解除，寧可多遮也不要漏。
 */
function hidePersonal(rows: Cell[][]) {
  const hidden = new Set<number>();
  for (const row of rows) {
    if (row.filter((c) => typeof c === "string").length >= 3 && row.some(isPersonalHeader)) {
      row.forEach((c, i) => isPersonalHeader(c) && hidden.add(i));
    }
    row.forEach((c, i) => {
      if (c === null || isPersonalHeader(c)) return;
      if (hidden.has(i)) row[i] = HIDDEN;
      else if (typeof c === "string") {
        row[i] = c.replace(/(?<![A-Za-z0-9])09\d{2}-?\d{3}-?\d{3}(?![A-Za-z0-9])/g, HIDDEN)
          .replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, HIDDEN);
      }
    });
  }
}

export function parseSheets(bytes: Uint8Array, filename: string): Sheet[] {
  const isCsv = /\.csv$/i.test(filename);
  const book = isCsv
    ? XLSX.read(new TextDecoder().decode(bytes), { type: "string", raw: true })
    : XLSX.read(bytes, { type: "array", cellNF: true, cellHTML: false, sheetRows: MAX_ROWS });
  return book.SheetNames.map((name) => {
    const sheet = book.Sheets[name];
    const rows: Cell[][] = [];
    if (sheet["!ref"]) {
      const { e } = XLSX.utils.decode_range(sheet["!ref"]);
      for (let r = 0; r <= Math.min(e.r, MAX_ROWS - 1); r++) {
        const row: Cell[] = [];
        for (let c = 0; c <= Math.min(e.c, MAX_COLS - 1); c++) row.push(cellValue(sheet[XLSX.utils.encode_cell({ r, c })]));
        rows.push(row);
      }
      while (rows.length > 0 && rows.at(-1)!.every((c) => c === null)) rows.pop();
    }
    hidePersonal(rows);
    return { name, rows };
  });
}

export function pickSheet(sheets: Sheet[], name: unknown): Sheet {
  const sheet = name === undefined ? sheets[0] : sheets.find((s) => s.name === name);
  if (!sheet) throw new Error(`沒有這個工作表，可選：${sheets.map((s) => s.name).join("、")}`);
  return sheet;
}

/** 每列標出列號與欄位代號，讓模型能指定要加總的欄位。 */
export function readRows(sheets: Sheet[], sheet: Sheet, start: number): string {
  const lines: string[] = [];
  let chars = 0;
  let next = Math.max(1, start);
  for (; next <= sheet.rows.length && lines.length < ROWS_PER_READ; next++) {
    const cells = sheet.rows[next - 1].flatMap((c, i) => c === null ? [] : [`${XLSX.utils.encode_col(i)}=${c}`]);
    if (cells.length === 0) continue;
    const line = `${next}: ${cells.join(" | ")}`;
    chars += line.length;
    if (chars > MAX_CHARS && lines.length > 0) break;
    lines.push(line);
  }
  return [
    `工作表：${sheets.map((s) => `${s.name}（${s.rows.length} 列）`).join("、")}`,
    `目前：${sheet.name}`,
    ...lines,
    next <= sheet.rows.length ? `（還有內容，從第 ${next} 列繼續）` : "（已到最後一列）",
  ].join("\n");
}

export function toNumber(cell: Cell | undefined): number | undefined {
  if (typeof cell === "number") return cell;
  if (typeof cell !== "string") return undefined;
  const text = cell.replace(/,/g, "").replace(/^(NT)?\$/, "");
  return /^-?\d+(\.\d+)?$/.test(text) ? Number(text) : undefined;
}

export interface SumRequest {
  headerRow: number;
  columns: string[];
  groupBy?: string;
}

/** 加總由程式計算，不讓模型心算。 */
export function sumRows(sheet: Sheet, { headerRow, columns, groupBy }: SumRequest): string {
  const header = sheet.rows[headerRow - 1];
  if (!header) throw new Error(`沒有第 ${headerRow} 列`);
  const column = (letter: string) => {
    const i = /^[A-Z]{1,2}$/.test(letter) ? XLSX.utils.decode_col(letter) : -1;
    if (i < 0 || header[i] === null || header[i] === undefined) {
      throw new Error(`第 ${headerRow} 列沒有欄位 ${letter}，請確認標題列與欄位代號`);
    }
    return i;
  };
  const sums = columns.map(column);
  const group = groupBy === undefined ? undefined : column(groupBy);

  type Total = { count: number; sums: number[] };
  const empty = (): Total => ({ count: 0, sums: sums.map(() => 0) });
  const total = empty();
  const groups = new Map<string, Total>();
  let last = 0, skippedTotals = 0, nonNumeric = 0;
  for (let r = headerRow; r < sheet.rows.length; r++) {
    const row = sheet.rows[r];
    const values = sums.map((i) => toNumber(row[i]));
    if (values.every((v) => v === undefined)) continue;
    const first = row.find((c) => c !== null);
    if (typeof first === "string" && TOTAL_ROW.test(first)) {
      skippedTotals++;
      continue;
    }
    nonNumeric += sums.filter((i, n) => values[n] === undefined && row[i] !== null).length;
    const targets = [total];
    if (group !== undefined) {
      const key = String(row[group] ?? "（空白）");
      if (!groups.has(key)) groups.set(key, empty());
      targets.push(groups.get(key)!);
    }
    for (const t of targets) {
      t.count++;
      values.forEach((v, n) => t.sums[n] += v ?? 0);
    }
    last = r + 1;
  }
  const show = (t: Total) =>
    `${t.count} 筆 | ` + sums.map((i, n) => `${header[i]}=${Math.round(t.sums[n] * 100) / 100}`).join(" | ");
  const sorted = [...groups].sort((a, b) => b[1].sums[0] - a[1].sums[0]);
  return [
    `${sheet.name} 第 ${headerRow + 1}–${last} 列合計：${show(total)}`,
    ...sorted.slice(0, MAX_GROUPS).map(([key, t]) => `${key}：${show(t)}`),
    ...(sorted.length > MAX_GROUPS ? [`另有 ${sorted.length - MAX_GROUPS} 組未列出`] : []),
    ...(skippedTotals ? [`已排除 ${skippedTotals} 列總計`] : []),
    ...(nonNumeric ? [`有 ${nonNumeric} 格不是數字，沒有計入`] : []),
  ].join("\n");
}
