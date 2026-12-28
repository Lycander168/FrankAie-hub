import { Buffer } from "node:buffer";
import { decodeXref, dictAt, inflate, refsIn, Truncated, valueAt } from "./pdfsyntax.ts";

/** 可以分段讀的 PDF，大檔不必整份放進記憶體 */
export interface PdfSource {
  size: number;
  read(start: number, end: number): Promise<Uint8Array>;
  stream(start: number, end: number): Promise<ReadableStream<Uint8Array>>;
}

export function bytesSource(bytes: Uint8Array): PdfSource {
  return {
    size: bytes.length,
    read: (start, end) => Promise.resolve(bytes.subarray(start, end)),
    stream: (start, end) => Promise.resolve(ReadableStream.from([bytes.subarray(start, end)])),
  };
}

/** 用 HTTP Range 分段讀。伺服器不理會 Range 就中止，避免誤把整份大檔讀進記憶體。 */
export function httpSource(size: number, request: (range: string) => Promise<Response>): PdfSource {
  const open = async (start: number, end: number) => {
    const res = await request(`bytes=${start}-${end - 1}`);
    if (res.status !== 206 || !res.body) {
      await res.body?.cancel();
      throw new Error(`Dropbox 分段讀取失敗（HTTP ${res.status}）`);
    }
    return res;
  };
  return {
    size,
    read: async (start, end) => new Uint8Array(await (await open(start, end)).arrayBuffer()),
    stream: async (start, end) => (await open(start, end)).body!,
  };
}

/** [左, 下, 右, 上]，單位是 pt */
export type Box = [number, number, number, number];
export interface PageInfo {
  box: Box;
  rotated: boolean;
  entries: Map<string, string>;
}
export interface PagePart {
  page: PageInfo;
  /** 只顯示這個範圍，不填就是整頁 */
  crop?: Box;
}
export interface SlimPdf {
  size: number;
  stream(): ReadableStream<Uint8Array>;
}

interface Entry {
  gen: number;
  offset?: number;
  /** 放在哪個物件串流 */
  inStream?: number;
}
/** offset 有值代表原樣複製那一段，否則內容就是 text */
interface PdfObject {
  text: string;
  dict?: Map<string, string>;
  offset?: number;
  body?: number;
}

const BLOCK = 128 * 1024;
const MAX_BLOCKS = 64;
const MAX_HEAD = 8_000_000; // 單一物件的字典或陣列上限
const MAX_OBJECTS = 20_000;
const PARALLEL = 8;
const MERGE_GAP = 32 * 1024; // 相近的片段合併成一次讀取
const INHERITED = ["Resources", "MediaBox", "CropBox", "Rotate"];
const REF = /^(\d+)\s+\d+\s+R$/;

const latin1 = (b: Uint8Array) => Buffer.from(b.buffer, b.byteOffset, b.byteLength).toString("latin1");
const bytesOf = (s: string) => new Uint8Array(Buffer.from(s, "latin1"));

/**
 * 從大型 PDF 挑出指定頁面真正用到的物件，組成新的 PDF。
 * Illustrator 存的 PDF 常夾帶整份編輯資料（PieceInfo），看畫面用不到，略過後小很多。
 */
export class PdfFile {
  #entries = new Map<number, Entry>();
  #offsets: number[] = [];
  #blocks = new Map<number, Promise<Uint8Array>>();
  #packed = new Map<number, Promise<Map<number, string>>>();
  #catalog = new Map<string, string>();

  private constructor(private source: PdfSource) {}

  static async open(source: PdfSource): Promise<PdfFile> {
    const file = new PdfFile(source);
    const tail = latin1(await source.read(Math.max(0, source.size - 2048), source.size));
    const start = [...tail.matchAll(/startxref\s+(\d+)/g)].at(-1);
    if (!start) throw new Error("找不到 PDF 的索引，檔案可能已損壞");
    await file.#loadXref(Number(start[1]));
    return file;
  }

  async #bytes(start: number, end: number): Promise<Uint8Array> {
    const out = new Uint8Array(Math.max(0, Math.min(end, this.source.size) - start));
    const first = Math.floor(start / BLOCK), last = Math.floor((start + out.length - 1) / BLOCK);
    await Promise.all(Array.from({ length: Math.max(0, last - first + 1) }, async (_, i) => {
      const n = first + i;
      let block = this.#blocks.get(n);
      if (block) this.#blocks.delete(n); // 重新放到最後，代表最近用過
      block ??= this.source.read(n * BLOCK, Math.min((n + 1) * BLOCK, this.source.size));
      this.#blocks.set(n, block);
      if (this.#blocks.size > MAX_BLOCKS) this.#blocks.delete(this.#blocks.keys().next().value!);
      const data = await block;
      const from = Math.max(start, n * BLOCK);
      out.set(data.subarray(from - n * BLOCK, start + out.length - n * BLOCK), from - start);
    }));
    return out;
  }

  /** 讀到足以解析為止 */
  async #parse<T>(offset: number, parse: (s: string) => T): Promise<T> {
    for (let size = 4096;; size *= 4) {
      const s = latin1(await this.#bytes(offset, offset + size));
      try {
        return parse(s);
      } catch (err) {
        if (!(err instanceof Truncated) || size > MAX_HEAD || offset + size >= this.source.size) throw err;
      }
    }
  }

  #indirect(offset: number, num?: number): Promise<PdfObject> {
    return this.#parse(offset, (s) => {
      const head = /^\s*(\d+)\s+\d+\s+obj/.exec(s);
      if (!head || (num !== undefined && Number(head[1]) !== num)) throw new Error("PDF 的索引和內容對不上");
      const { start, end } = valueAt(s, head[0].length);
      const text = s.slice(start, end);
      if (!text.startsWith("<<")) return { text, offset };
      if (end + 32 > s.length && offset + s.length < this.source.size) throw new Truncated();
      const stream = /^\s*stream(\r\n|\n|\r)/.exec(s.slice(end, end + 32));
      return { text, dict: dictAt(text), offset, body: stream ? offset + end + stream[0].length : undefined };
    });
  }

  async #loadXref(first: number) {
    const queue = [first];
    const seen = new Set<number>();
    let latest: Map<string, string> | undefined;
    for (let offset = queue.shift(); offset !== undefined; offset = queue.shift()) {
      if (seen.has(offset)) continue;
      seen.add(offset);
      this.#offsets.push(offset);
      const add = (num: number, entry: Entry | undefined) => {
        if (entry?.offset !== undefined) this.#offsets.push(entry.offset);
        // 由新到舊讀，先看到的才是最新版；刪除的物件也要記住，才不會撿到舊版
        if (!this.#entries.has(num)) this.#entries.set(num, entry ?? { gen: 0 });
      };
      let trailer: Map<string, string>;
      if (/^\s*xref/.test(latin1(await this.#bytes(offset, offset + 32)))) {
        const table = await this.#parse(offset, (s) => {
          const at = s.indexOf("trailer");
          if (at < 0) throw new Truncated();
          return { rows: s.slice(0, at).trim().split(/\s+/).slice(1), trailer: dictAt(s.slice(at + 7, valueAt(s, at + 7).end)) };
        });
        trailer = table.trailer;
        for (let i = 0; i + 1 < table.rows.length;) {
          const from = Number(table.rows[i++]), count = Number(table.rows[i++]);
          for (let k = 0; k < count; k++, i += 3) {
            add(from + k, table.rows[i + 2] === "n" ? { offset: Number(table.rows[i]), gen: Number(table.rows[i + 1]) } : undefined);
          }
        }
        const hybrid = Number(trailer.get("XRefStm"));
        if (hybrid) queue.push(hybrid);
      } else {
        const object = await this.#indirect(offset);
        trailer = object.dict ?? new Map();
        for (const { num, type, a, b } of decodeXref(await this.#content(object), trailer)) {
          add(num, type === 1 ? { offset: a, gen: b } : type === 2 ? { inStream: a, gen: 0 } : undefined);
        }
      }
      latest ??= trailer;
      const prev = Number(trailer.get("Prev"));
      if (prev) queue.push(prev);
    }
    this.#offsets = [...new Set(this.#offsets), this.source.size].sort((a, b) => a - b);
    if (latest?.has("Encrypt")) throw new Error("PDF 有密碼或加密保護，請另存沒有保護的版本");
    this.#catalog = (await this.#resolve(latest?.get("Root"))).dict ?? new Map();
  }

  /** 解開串流內容，只用在 PDF 的內部索引 */
  async #content({ dict, body }: PdfObject): Promise<Uint8Array> {
    if (!dict || body === undefined) throw new Error("PDF 結構不完整");
    const length = Number((await this.#resolve(dict.get("Length"))).text);
    if (!(length > 0 && length <= 50_000_000)) throw new Error("PDF 結構不完整");
    return inflate(await this.source.read(body, body + length), dict);
  }

  #unpack(num: number): Promise<Map<number, string>> {
    let pending = this.#packed.get(num);
    if (!pending) {
      pending = (async () => {
        const object = await this.#object(num);
        const s = latin1(await this.#content(object!)) + " ";
        const first = Number(object!.dict!.get("First"));
        const head = s.slice(0, first).trim().split(/\s+/).map(Number);
        const found = new Map<number, string>();
        for (let i = 0; i + 1 < head.length; i += 2) {
          const { start, end } = valueAt(s, first + head[i + 1]);
          found.set(head[i], s.slice(start, end));
        }
        return found;
      })();
      this.#packed.set(num, pending);
    }
    return pending;
  }

  async #object(num: number): Promise<PdfObject | undefined> {
    const entry = this.#entries.get(num);
    if (entry?.offset !== undefined) return this.#indirect(entry.offset, num);
    if (entry?.inStream === undefined) return undefined;
    const text = (await this.#unpack(entry.inStream)).get(num);
    return text === undefined ? undefined : { text, dict: text.startsWith("<<") ? dictAt(text) : undefined };
  }

  async #resolve(raw = "null"): Promise<PdfObject> {
    for (let depth = 0; depth < 10; depth++) {
      const ref = REF.exec(raw);
      if (!ref) return { text: raw, dict: raw.startsWith("<<") ? dictAt(raw) : undefined };
      const object = await this.#object(Number(ref[1]));
      if (!object || !REF.test(object.text)) return object ?? { text: "null" };
      raw = object.text;
    }
    throw new Error("PDF 結構不完整");
  }

  async #list(raw: string | undefined): Promise<string[]> {
    const { text } = await this.#resolve(raw);
    if (!text.startsWith("[")) return [];
    const items: string[] = [];
    for (let i = 1;;) {
      const { start, end } = valueAt(text, i);
      if (text[start] === "]") return items;
      items.push(text.slice(start, end));
      i = end;
    }
  }

  async pageCount(): Promise<number> {
    const { dict } = await this.#resolve(this.#catalog.get("Pages"));
    const count = Number((await this.#resolve(dict?.get("Count"))).text);
    if (!(count > 0)) throw new Error("PDF 裡沒有頁面");
    return count;
  }

  /** first 從 0 開始 */
  async pages(first: number, count: number): Promise<PageInfo[]> {
    const found: PageInfo[] = [];
    let index = 0;
    const visit = async (raw: string, inherited: Map<string, string>, depth: number): Promise<void> => {
      if (index >= first + count) return;
      const { dict } = await this.#resolve(raw);
      if (!dict || depth > 50) throw new Error("PDF 頁面結構不完整");
      if (dict.has("Kids")) {
        const size = Number((await this.#resolve(dict.get("Count"))).text);
        if (index + size <= first) {
          index += size;
          return;
        }
        const passed = new Map(inherited);
        for (const key of INHERITED) if (dict.has(key)) passed.set(key, dict.get(key)!);
        for (const kid of await this.#list(dict.get("Kids"))) await visit(kid, passed, depth + 1);
        return;
      }
      if (index++ < first) return;
      const entries = new Map([...inherited, ...dict]);
      const box = await this.#box(entries.get("CropBox")) ?? await this.#box(entries.get("MediaBox")) ?? [0, 0, 612, 792];
      const rotate = Number((await this.#resolve(entries.get("Rotate"))).text) || 0;
      found.push({ box, rotated: rotate % 360 !== 0, entries });
    };
    await visit(this.#catalog.get("Pages")!, new Map(), 0);
    if (found.length !== count) throw new Error("PDF 頁面結構不完整");
    return found;
  }

  async #box(raw: string | undefined): Promise<Box | undefined> {
    const items = await this.#list(raw);
    const n = await Promise.all(items.map(async (v) => Number((await this.#resolve(v)).text)));
    if (n.length !== 4 || !n.every(Number.isFinite)) return undefined;
    const box: Box = [Math.min(n[0], n[2]), Math.min(n[1], n[3]), Math.max(n[0], n[2]), Math.max(n[1], n[3])];
    return box[2] > box[0] && box[3] > box[1] ? box : undefined;
  }

  async build(parts: PagePart[]): Promise<SlimPdf> {
    let next = this.#entries.keys().reduce((a, b) => Math.max(a, b), 0) + 1;
    const root = next++, tree = next++;
    const fresh = parts.map(({ page, crop }) => {
      const box = `[${(crop ?? page.box).map((n) => n.toFixed(3)).join(" ")}]`;
      const kept = ["Resources", "Contents", "Rotate", "Group", "UserUnit", "Annots"]
        .flatMap((k) => page.entries.has(k) ? [`/${k} ${page.entries.get(k)}`] : []);
      return { num: next++, text: `<< /Type /Page /Parent ${tree} 0 R /MediaBox ${box} /CropBox ${box} ${kept.join(" ")} >>` };
    });
    const layers = this.#catalog.get("OCProperties");
    const catalog = `<< /Type /Catalog /Pages ${tree} 0 R ${layers ? `/OCProperties ${layers}` : ""} >>`;

    const needed = await this.#closure([catalog, ...fresh.map((p) => p.text)], new Set([tree]));
    const texts = [
      { num: root, text: catalog },
      { num: tree, text: `<< /Type /Pages /Count ${fresh.length} /Kids [${fresh.map((p) => `${p.num} 0 R`).join(" ")}] >>` },
      ...fresh,
    ];
    const copies: { num: number; start: number; end: number }[] = [];
    for (const [num, { text, offset }] of needed) {
      if (offset === undefined) texts.push({ num, text });
      else copies.push({ num, start: offset, end: this.#nextOffset(offset) });
    }

    let head = "%PDF-1.7\n%\xe2\xe3\xcf\xd3\n";
    const placed: { num: number; gen: number; at: number }[] = [];
    for (const { num, text } of texts) {
      placed.push({ num, gen: 0, at: head.length });
      head += `${num} 0 obj\n${text}\nendobj\n`;
    }
    let size = head.length;
    const ranges: { start: number; end: number }[] = [];
    for (const { num, start, end } of copies.sort((a, b) => a.start - b.start)) {
      const last = ranges.at(-1);
      if (last && start - last.end <= MERGE_GAP) {
        size += end - last.end;
        last.end = end;
      } else {
        ranges.push({ start, end });
        size += end - start;
      }
      placed.push({ num, gen: this.#entries.get(num)!.gen, at: size - (end - start) });
    }
    const table = placed.sort((a, b) => a.num - b.num)
      .map(({ num, gen, at }) => `${num} 1\n${String(at).padStart(10, "0")} ${String(gen).padStart(5, "0")} n \n`).join("");
    const foot = `\nxref\n0 1\n0000000000 65535 f \n${table}trailer\n<< /Size ${next} /Root ${root} 0 R >>\nstartxref\n${size + 1}\n%%EOF\n`;

    const { source } = this;
    return {
      size: size + foot.length,
      stream: () =>
        ReadableStream.from((async function* () {
          yield bytesOf(head);
          for (const { start, end } of ranges) yield* await source.stream(start, end);
          yield bytesOf(foot);
        })()),
    };
  }

  #nextOffset(offset: number): number {
    let lo = 0, hi = this.#offsets.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (this.#offsets[mid] > offset) hi = mid;
      else lo = mid + 1;
    }
    return this.#offsets[lo];
  }

  /** 從這些內容出發，找出所有會用到的物件 */
  async #closure(roots: string[], skip: Set<number>): Promise<Map<number, PdfObject>> {
    const found = new Map<number, PdfObject>();
    const seen = new Set(skip);
    let queue = roots.flatMap(refsIn);
    while (queue.length) {
      const batch = [...new Set(queue)].filter((n) => !seen.has(n));
      queue = [];
      batch.forEach((n) => seen.add(n));
      if (seen.size > MAX_OBJECTS) throw new Error("PDF 內容太複雜，請另存較小的 PDF 或截圖");
      for (let i = 0; i < batch.length; i += PARALLEL) {
        const nums = batch.slice(i, i + PARALLEL);
        const objects = await Promise.all(nums.map((n) => this.#object(n)));
        objects.forEach((object, k) => {
          // 註解會指回原本的頁面，跟過去會把整份檔案都帶進來
          if (!object || ["/Page", "/Pages", "/Catalog"].includes(object.dict?.get("Type") ?? "")) return;
          found.set(nums[k], object);
          if (!object.dict) queue.push(...refsIn(object.text));
          else for (const [key, raw] of object.dict) if (key !== "PieceInfo" && key !== "Metadata") queue.push(...refsIn(raw));
        });
      }
    }
    return found;
  }
}
