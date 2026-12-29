import type Anthropic from "@anthropic-ai/sdk";
import { Buffer } from "node:buffer";
import { EncryptedPDFError, PDFDocument } from "pdf-lib";
import { type Block, type ImageBudget, MAX_PDF_PAGES } from "./images.ts";
import { type Box, type PageInfo, PdfFile, type PdfSource, type SlimPdf } from "./slim.ts";

const MAX_INLINE_BYTES = 12_000_000; // 轉成 base64 後直接放進請求；更大的改走檔案上傳
const MAX_SOURCE_BYTES = 500_000_000;
const MAX_UPLOAD_BYTES = 120_000_000; // 瘦身後的上限
const TILE = 340; // 約 12 公分見方。Claude 每頁只看約 120 萬像素，切到這麼小才看得清印刷小字
const MAX_TILES = 20;
const LARGE_PAGE = 900; // 邊長超過約 32 公分就提醒可以放大看
const MB = 1_000_000;

/** 大檔不放進請求，先上傳再引用 */
export interface PdfUploads {
  upload(pdf: ReadableStream<Uint8Array>): Promise<string>;
}

/** 上傳到 Claude 的檔案只在這次回覆使用，用完就刪；沒刪成功的一小時後到期 */
export function claudeUploads(client: Anthropic): PdfUploads & { cleanup(): Promise<void> } {
  const ids: string[] = [];
  return {
    async upload(pdf) {
      const boundary = `luna-${crypto.randomUUID()}`;
      const text = (s: string) => new TextEncoder().encode(s);
      // 用 SDK 的 files.upload 會先把整份檔案放進記憶體，所以自己組表單邊讀邊傳
      const body = ReadableStream.from((async function* () {
        yield text(
          `--${boundary}\r\nContent-Disposition: form-data; name="expires_in_seconds"\r\n\r\n3600\r\n` +
            `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="document.pdf"\r\nContent-Type: application/pdf\r\n\r\n`,
        );
        yield* pdf;
        yield text(`\r\n--${boundary}--\r\n`);
      })());
      const file = await client.post<{ id: string }>("/v1/files", {
        body,
        headers: { "content-type": `multipart/form-data; boundary=${boundary}` },
        maxRetries: 0, // 串流只能送一次
        signal: AbortSignal.timeout(70_000),
      });
      ids.push(file.id);
      return file.id;
    },
    async cleanup() {
      await Promise.all(ids.splice(0).map((id) =>
        client.files.delete(id).catch((err) => console.error("delete file failed:", String(err)))
      ));
    },
  };
}

export interface PdfView {
  firstPage?: unknown;
  /** 把這一頁切成多格放大看 */
  zoomPage?: unknown;
}

/** 看 PDF 的工具共用這個函式。文字轉外框的設計稿也讀得到，因為 Claude 看的是頁面畫面。 */
export type ReadPdf = (name: string, source: PdfSource, view: PdfView) => Promise<Block[]>;

export function pdfReader(budget: ImageBudget, uploads?: PdfUploads): ReadPdf {
  return async (name, source, { firstPage, zoomPage }) => {
    if (source.size > MAX_SOURCE_BYTES) throw new Error(`檔案超過 ${MAX_SOURCE_BYTES / MB} MB，請另存較小的 PDF 或截圖`);
    if (zoomPage !== undefined) return await zoom(name, source, zoomPage, budget, uploads);
    return source.size <= MAX_INLINE_BYTES
      ? await readSmall(name, await source.read(0, source.size), firstPage, budget)
      : await readLarge(name, source, firstPage, budget, uploads);
  };
}

function pageNumber(value: unknown, total: number): number {
  const n = value === undefined ? 1 : Number(value);
  if (!Number.isInteger(n) || n < 1 || n > total) throw new Error(`沒有第 ${value} 頁，這份共 ${total} 頁`);
  return n;
}

function pagesAllowed(wanted: number, budget: ImageBudget): number {
  if (budget.pdfPagesLeft <= 0) throw new Error(`這次回覆的 PDF 已達 ${MAX_PDF_PAGES} 頁上限，請同事再叫你繼續`);
  return Math.min(wanted, budget.pdfPagesLeft);
}

const FULL = "這次回覆讀取的檔案量已達上限，請同事再叫你繼續";

const inline = (bytes: Uint8Array): Block => ({
  type: "document",
  source: { type: "base64", media_type: "application/pdf", data: Buffer.from(bytes).toString("base64") },
});

function rangeLabel(name: string, total: number, first: number, sizes: [number, number][]): Block {
  const last = first + sizes.length - 1;
  const large = sizes.flatMap(([w, h], i) => Math.max(w, h) > LARGE_PAGE ? [first + i] : []);
  return {
    type: "text",
    text: `${name}：共 ${total} 頁，以下是第 ${first}–${last} 頁` + (last < total ? `，還有 ${total - last} 頁沒讀` : "") +
      (large.length ? `。第 ${large.join("、")} 頁版面很大，小字要用 zoom_page 放大才看得清楚` : ""),
  };
}

/** 先在這裡檢查，壞檔送出去會讓整次回覆失敗 */
async function readSmall(name: string, bytes: Uint8Array, firstPage: unknown, budget: ImageBudget): Promise<Block[]> {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false }).catch((err) => {
    throw new Error(err instanceof EncryptedPDFError ? "PDF 有密碼或加密保護，請另存沒有保護的版本" : "不是有效的 PDF，或檔案已損壞");
  });
  const total = doc.getPageCount();
  const first = pageNumber(firstPage, total);
  const count = pagesAllowed(total - first + 1, budget);
  const indexes = Array.from({ length: count }, (_, i) => first - 1 + i);
  let part = bytes;
  if (count < total) {
    const cut = await PDFDocument.create();
    for (const page of await cut.copyPages(doc, indexes)) cut.addPage(page);
    part = await cut.save();
  }
  if (!budget.takePdf(part.length, count)) throw new Error(FULL);
  const sizes = indexes.map((i): [number, number] => {
    const { width, height } = doc.getPage(i).getSize();
    return [width, height];
  });
  return [rangeLabel(name, total, first, sizes), inline(part)];
}

async function attach(pdf: SlimPdf, pages: number, budget: ImageBudget, uploads?: PdfUploads): Promise<Block> {
  if (pdf.size <= MAX_INLINE_BYTES && budget.takePdf(pdf.size, pages)) {
    return inline(new Uint8Array(await new Response(pdf.stream()).arrayBuffer()));
  }
  if (!uploads || pdf.size > MAX_UPLOAD_BYTES) {
    throw new Error(`這幾頁的內容有 ${Math.ceil(pdf.size / MB)} MB，太大無法讀取，請另存較小的 PDF 或截圖`);
  }
  if (!budget.takePdf(0, pages)) throw new Error(FULL);
  return { type: "document", source: { type: "file", file_id: await uploads.upload(pdf.stream()) } };
}

async function readLarge(name: string, source: PdfSource, firstPage: unknown, budget: ImageBudget, uploads?: PdfUploads): Promise<Block[]> {
  const file = await PdfFile.open(source);
  const total = await file.pageCount();
  const first = pageNumber(firstPage, total);
  const pages = await file.pages(first - 1, pagesAllowed(total - first + 1, budget));
  const pdf = await file.build(pages.map((page) => ({ page })));
  console.log(`PDF slimmed: ${source.size} -> ${pdf.size}`);
  const block = await attach(pdf, pages.length, budget, uploads);
  return [rangeLabel(name, total, first, pages.map(({ box }) => [box[2] - box[0], box[3] - box[1]])), block];
}

/** 由左到右、由上到下切成有重疊的格子，跨格的字至少在一格裡是完整的 */
export function tiles([left, bottom, right, top]: Box, limit: number): { boxes: Box[]; columns: number; rows: number } {
  const width = right - left, height = top - bottom;
  let side = TILE;
  const grid = () => [Math.ceil(width / side), Math.ceil(height / side)];
  while (grid()[0] * grid()[1] > limit) side *= 1.05;
  const [columns, rows] = grid();
  const w = width / columns, h = height / rows;
  const margin = 0.06 * Math.max(w, h);
  const boxes: Box[] = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < columns; c++) {
      boxes.push([
        Math.max(left, left + c * w - margin),
        Math.max(bottom, top - (r + 1) * h - margin),
        Math.min(right, left + (c + 1) * w + margin),
        Math.min(top, top - r * h + margin),
      ]);
    }
  }
  return { boxes, columns, rows };
}

async function zoom(name: string, source: PdfSource, zoomPage: unknown, budget: ImageBudget, uploads?: PdfUploads): Promise<Block[]> {
  const file = await PdfFile.open(source);
  const n = pageNumber(zoomPage, await file.pageCount());
  const [page]: PageInfo[] = await file.pages(n - 1, 1);
  const { boxes, columns, rows } = tiles(page.box, pagesAllowed(MAX_TILES, budget));
  const pdf = await file.build(boxes.map((crop) => ({ page, crop })));
  console.log(`PDF zoomed: ${source.size} -> ${pdf.size}, ${columns}x${rows}`);
  const block = await attach(pdf, boxes.length, budget, uploads);
  const order = page.rotated ? "" : "，由左到右、由上到下排列";
  return [{
    type: "text",
    text: `${name}：第 ${n} 頁放大，切成 ${columns} 欄 × ${rows} 列共 ${boxes.length} 格${order}，每格一頁，相鄰格有重疊。引用時仍寫第 ${n} 頁`,
  }, block];
}
