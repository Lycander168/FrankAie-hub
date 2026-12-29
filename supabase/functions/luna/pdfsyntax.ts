/** 資料還沒讀完整，需要再多讀一點 */
export class Truncated extends Error {
  constructor() {
    super("PDF 內容不完整");
  }
}

const SPACE = /(?:[\0\t\n\f\r ]+|%[^\r\n]*)*/y;
const NAME = /\/[^\0\t\n\f\r ()<>[\]{}/%]*/y;
const REFERENCE = /(\d+)[\0\t\n\f\r ]+\d+[\0\t\n\f\r ]+R(?![^\0\t\n\f\r ()<>[\]{}/%])/y;
const WORD = /[^\0\t\n\f\r ()<>[\]{}/%]+/y;

function match(re: RegExp, s: string, i: number): RegExpExecArray | null {
  re.lastIndex = i;
  return re.exec(s);
}

function skipSpace(s: string, i: number): number {
  const end = i + match(SPACE, s, i)![0].length;
  if (end >= s.length) throw new Truncated();
  return end;
}

/**
 * 找出從 i 開始的一個值的範圍。遇到 ] 或 >> 時回傳那個結尾符號，由呼叫端判斷。
 * s 是 latin1 字串，一個字元就是一個位元組。
 */
export function valueAt(s: string, i: number, onRef?: (num: number) => void): { start: number; end: number } {
  const start = skipSpace(s, i);
  const c = s[start];
  if (c === "]") return { start, end: start + 1 };
  if (c === "[" || s.startsWith("<<", start)) {
    const close = c === "[" ? "]" : ">>";
    let at = start + (c === "[" ? 1 : 2);
    while (true) {
      const item = valueAt(s, at, onRef);
      at = item.end;
      if (s.slice(item.start, item.end) === close) return { start, end: at };
    }
  }
  if (c === ">") {
    if (start + 1 >= s.length) throw new Truncated();
    if (s[start + 1] !== ">") throw new Error("PDF 語法錯誤");
    return { start, end: start + 2 };
  }
  if (c === "<") {
    const end = s.indexOf(">", start);
    if (end < 0) throw new Truncated();
    return { start, end: end + 1 };
  }
  if (c === "(") {
    let depth = 0;
    for (let k = start; k < s.length; k++) {
      if (s[k] === "\\") k++;
      else if (s[k] === "(") depth++;
      else if (s[k] === ")" && --depth === 0) return { start, end: k + 1 };
    }
    throw new Truncated();
  }
  const ref = match(REFERENCE, s, start);
  const token = ref ?? match(c === "/" ? NAME : WORD, s, start);
  if (!token) throw new Error("PDF 語法錯誤");
  const end = start + token[0].length;
  if (end >= s.length) throw new Truncated(); // 後面可能還有字
  if (ref) onRef?.(Number(ref[1]));
  return { start, end };
}

/** 字典的第一層：鍵 → 原始內容 */
export function dictAt(s: string, i = 0): Map<string, string> {
  const start = skipSpace(s, i);
  if (!s.startsWith("<<", start)) throw new Error("PDF 語法錯誤");
  const dict = new Map<string, string>();
  const text = s + " ";
  for (let at = start + 2;;) {
    const key = valueAt(text, at);
    const name = text.slice(key.start, key.end);
    if (name === ">>") return dict;
    if (name[0] !== "/") throw new Error("PDF 語法錯誤");
    const value = valueAt(text, key.end);
    dict.set(name.slice(1), text.slice(value.start, value.end));
    at = value.end;
  }
}

export function refsIn(raw: string): number[] {
  const found: number[] = [];
  valueAt(raw + " ", 0, (n) => found.push(n));
  return found;
}

const integers = (raw = "") => (raw.match(/\d+/g) ?? []).map(Number);

/** 解壓縮 PDF 的內部索引，只會用到 FlateDecode */
export async function inflate(bytes: Uint8Array, dict: Map<string, string>): Promise<Uint8Array> {
  const filter = (dict.get("Filter") ?? "").replace(/[[\]\s]/g, "");
  if (filter === "") return bytes;
  if (filter !== "/FlateDecode") throw new Error("PDF 使用不支援的壓縮格式，請另存新檔再試");
  const plain = new Uint8Array(
    await new Response(new Blob([new Uint8Array(bytes)]).stream().pipeThrough(new DecompressionStream("deflate"))).arrayBuffer(),
  );
  const params = (dict.get("DecodeParms") ?? "").replace(/^\[\s*|\s*\]$/g, "");
  const options = params.startsWith("<<") ? dictAt(params) : new Map<string, string>();
  return Number(options.get("Predictor") ?? 1) < 10 ? plain : undoPng(plain, Number(options.get("Columns") ?? 1));
}

/** 還原 PNG 差分編碼，每個值一個位元組 */
function undoPng(data: Uint8Array, columns: number): Uint8Array {
  const rows = Math.floor(data.length / (columns + 1));
  const out = new Uint8Array(rows * columns);
  for (let r = 0; r < rows; r++) {
    const type = data[r * (columns + 1)];
    for (let c = 0; c < columns; c++) {
      const at = r * columns + c;
      const left = c ? out[at - 1] : 0, up = r ? out[at - columns] : 0, corner = c && r ? out[at - columns - 1] : 0;
      const p = left + up - corner;
      const [dl, du, dc] = [Math.abs(p - left), Math.abs(p - up), Math.abs(p - corner)];
      const paeth = dl <= du && dl <= dc ? left : du <= dc ? up : corner;
      out[at] = data[r * (columns + 1) + 1 + c] + [0, left, up, (left + up) >> 1, paeth][type];
    }
  }
  return out;
}

export function* decodeXref(data: Uint8Array, dict: Map<string, string>) {
  const widths = integers(dict.get("W"));
  const index = dict.has("Index") ? integers(dict.get("Index")) : [0, Number(dict.get("Size"))];
  if (widths.length !== 3) throw new Error("PDF 結構不完整");
  let at = 0;
  const field = (width: number, missing: number) => {
    if (!width) return missing;
    let n = 0;
    for (let k = 0; k < width; k++) n = n * 256 + data[at++];
    return n;
  };
  for (let i = 0; i + 1 < index.length; i += 2) {
    for (let k = 0; k < index[i + 1] && at < data.length; k++) {
      yield { num: index[i] + k, type: field(widths[0], 1), a: field(widths[1], 0), b: field(widths[2], 0) };
    }
  }
}
