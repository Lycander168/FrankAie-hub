/** 來源欄位空白時的分組名稱 */
export const BLANK = "（空白）";

/** 彙總的欄位一律用標題文字指定，因為每個檔案的欄位位置可能不同。 */
export interface AggregateSpec {
  rowFields: string[];
  values: { name: string; field: string; times?: string }[];
  /** 依這個日期欄位分月，並只留下區間內的資料（YYYY-MM） */
  month?: { field: string; from: string; to: string };
  exclude?: { field: string; values: string[] };
  /** 這個欄位的值（例如訂單編號）若在 seen 裡，代表其他檔案已經算過，整列略過 */
  unique?: { field: string; seen: string[] };
}

export interface Aggregate {
  sheet: string;
  /** 標題列以下有內容的列數 */
  rows: number;
  used: number;
  outOfPeriod: number;
  excluded: number;
  noDate: number;
  nonNumeric: number;
  /** 因為其他檔案已經算過而略過的列數 */
  duplicates: number;
  /** 這個檔案出現過的 unique 欄位值，含被排除的列 */
  ids: string[];
  groups: { keys: string[]; month: string; sums: number[] }[];
}

/** 型號 → 在同一列找到的條碼；多於一個代表需要人確認，空陣列代表有型號但沒有條碼 */
export type Barcodes = Record<string, string[]>;

export type SheetRequest =
  | { op: "read"; sheet?: string; start: number }
  | { op: "sum"; sheet?: string; headerRow: number; columns: string[]; groupBy?: string }
  | ({ op: "aggregate" } & AggregateSpec)
  | { op: "barcodes"; keys: string[] };

export interface WorkbookJob {
  title: string;
  notes: string[];
  rowFields: string[];
  values: string[];
  months: string[];
  /** 有比對條碼時才有 */
  barcodes?: { field: string; found: Barcodes };
  groups: Aggregate["groups"];
}
