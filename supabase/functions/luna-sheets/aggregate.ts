import { type Cell, type Sheet, toNumber, TOTAL_ROW } from "./sheets.ts";
import { type Aggregate, type AggregateSpec, type Barcodes, BLANK } from "./types.ts";

const HEADER_SEARCH_ROWS = 50;
const MAX_GROUPS = 20_000;

const label = (c: Cell | undefined) => String(c ?? "").replace(/\s+/g, "");

function month(cell: Cell): string | undefined {
  const found = /^(\d{4})[-/.年](\d{1,2})(?!\d)/.exec(String(cell ?? "").trim());
  return found ? `${found[1]}-${found[2].padStart(2, "0")}` : undefined;
}

export class SheetError extends Error {}

/** 自動找出含有全部指定欄位的標題列，再依列欄位與月份彙總。 */
export function aggregate(sheets: Sheet[], spec: AggregateSpec): Aggregate {
  const needed = [...new Set([
    ...spec.rowFields,
    ...spec.values.flatMap((v) => v.times ? [v.field, v.times] : [v.field]),
    ...(spec.month ? [spec.month.field] : []),
    ...(spec.exclude ? [spec.exclude.field] : []),
    ...(spec.unique ? [spec.unique.field] : []),
  ])];
  let best = { missing: needed, sheet: undefined as Sheet | undefined, row: -1 };
  for (const sheet of sheets) {
    for (let r = 0; r < Math.min(sheet.rows.length, HEADER_SEARCH_ROWS); r++) {
      const names = new Set(sheet.rows[r].map(label));
      const missing = needed.filter((n) => !names.has(label(n)));
      if (missing.length < best.missing.length) best = { missing, sheet, row: r };
    }
  }
  if (!best.sheet || best.missing.length > 0) throw new SheetError(`找不到欄位：${best.missing.join("、")}`);

  const { sheet, row: headerRow } = best;
  const header = sheet.rows[headerRow].map(label);
  const at = (name: string) => header.indexOf(label(name));
  const keys = spec.rowFields.map(at);
  const values = spec.values.map((v) => ({ field: at(v.field), times: v.times ? at(v.times) : -1 }));
  const dates = spec.month ? at(spec.month.field) : -1;
  const excludeAt = spec.exclude ? at(spec.exclude.field) : -1;
  const uniqueAt = spec.unique ? at(spec.unique.field) : -1;
  const seen = new Set(spec.unique?.seen);
  const ids = new Set<string>();
  const excluded = new Set(spec.exclude?.values.map((v) => v.trim()));

  const result: Aggregate = {
    sheet: sheet.name, rows: 0, used: 0, outOfPeriod: 0, excluded: 0, noDate: 0, nonNumeric: 0, duplicates: 0, ids: [], groups: [],
  };
  const groups = new Map<string, Aggregate["groups"][number]>();
  for (const row of sheet.rows.slice(headerRow + 1)) {
    const first = row.find((c) => c !== null);
    if (first === undefined || (typeof first === "string" && TOTAL_ROW.test(first))) continue;
    result.rows++;
    const id = uniqueAt < 0 ? "" : String(row[uniqueAt] ?? "").trim();
    if (id) {
      if (seen.has(id)) {
        result.duplicates++;
        continue;
      }
      ids.add(id);
    }
    if (excludeAt >= 0 && excluded.has(String(row[excludeAt] ?? "").trim())) {
      result.excluded++;
      continue;
    }
    let when = "";
    if (spec.month) {
      const found = month(row[dates]);
      if (!found) {
        result.noDate++;
        continue;
      }
      if (found < spec.month.from || found > spec.month.to) {
        result.outOfPeriod++;
        continue;
      }
      when = found;
    }
    result.used++;
    const cells = keys.map((i) => String(row[i] ?? BLANK).trim());
    const key = JSON.stringify([when, ...cells]);
    let group = groups.get(key);
    if (!group) {
      if (groups.size >= MAX_GROUPS) throw new SheetError("分組太多，請減少列欄位");
      groups.set(key, group = { keys: cells, month: when, sums: values.map(() => 0) });
    }
    values.forEach(({ field, times }, n) => {
      const a = toNumber(row[field]);
      const b = times < 0 ? 1 : toNumber(row[times]);
      if (a === undefined || b === undefined) {
        // 空白當作 0；有內容卻不是數字才需要提醒
        if ((a === undefined && row[field] !== null) || (b === undefined && row[times] !== null)) result.nonNumeric++;
      } else group!.sums[n] += a * b;
    });
  }
  result.ids = [...ids];
  result.groups = [...groups.values()];
  return result;
}

const code = (c: Cell) => String(c ?? "").replace(/\s+/g, "").toUpperCase();

/** 料號表各分頁的欄位名稱不同，所以不看標題：同一列有型號，就取那一列的條碼。 */
export function findBarcodes(sheets: Sheet[], keys: string[]): Barcodes {
  const wanted = new Map(keys.map((k) => [code(k), k]));
  const found = new Map<string, Set<string>>();
  for (const { rows } of sheets) {
    for (const row of rows) {
      const hits = row.flatMap((c) => c === null ? [] : wanted.get(code(c)) ?? []);
      if (hits.length === 0) continue;
      const barcodes = row.map(code).filter((c) => /^\d{12,14}$/.test(c));
      for (const key of hits) {
        if (!found.has(key)) found.set(key, new Set());
        for (const b of barcodes) if (b !== code(key)) found.get(key)!.add(b);
      }
    }
  }
  return Object.fromEntries([...found].map(([k, v]) => [k, [...v]]));
}
