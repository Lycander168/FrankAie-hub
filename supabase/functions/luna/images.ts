import { Buffer } from "node:buffer";

export const MAX_IMAGES = 20; // 超過 20 張時 Claude 會改用更嚴的尺寸上限
const MAX_EDGE = 8000; // Claude 單邊像素上限
export const MAX_IMAGE_BYTES = 7_000_000; // base64 後約 9.3 MB，低於 Claude 單張上限
export const MAX_PDF_PAGES = 30; // 每次回覆的 PDF 總頁數，控制費用與時間
const MAX_TOTAL_BYTES = 15_000_000; // 顧及請求大小與函式記憶體

export type ImageBlock = {
  type: "image";
  source: { type: "base64"; media_type: "image/jpeg" | "image/png" | "image/gif" | "image/webp"; data: string };
};
export type DocumentBlock = {
  type: "document";
  source: { type: "base64"; media_type: "application/pdf"; data: string } | { type: "file"; file_id: string };
};
export type Block = { type: "text"; text: string } | ImageBlock | DocumentBlock;

type MediaType = ImageBlock["source"]["media_type"];

/** 依檔頭判斷格式，不信任副檔名。 */
function mediaType(b: Uint8Array): MediaType | undefined {
  const ascii = (from: number, to: number) => String.fromCharCode(...b.subarray(from, to));
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b[0] === 0x89 && ascii(1, 4) === "PNG") return "image/png";
  if (ascii(0, 4) === "GIF8") return "image/gif";
  if (ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return "image/webp";
}

/** 只解析 JPEG 與 PNG 的尺寸；其他格式回傳 undefined。 */
export function dimensions(b: Uint8Array): Size | undefined {
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const type = mediaType(b);
  if (type === "image/png" && b.length >= 24) return { width: view.getUint32(16), height: view.getUint32(20) };
  if (type !== "image/jpeg") return undefined;
  let i = 2;
  while (i + 9 <= b.length) {
    if (b[i] !== 0xff) return undefined;
    const marker = b[i + 1];
    if (marker === 0xff) {
      i++; // 填充位元組
      continue;
    }
    // SOF0–SOF15，排除 DHT(C4)、JPG(C8)、DAC(CC)
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      return { height: view.getUint16(i + 5), width: view.getUint16(i + 7) };
    }
    i += 2 + view.getUint16(i + 2);
  }
}

export interface Size {
  width: number;
  height: number;
}

/** Claude 實際看到的尺寸：單邊上限 2576 px、4784 視覺 token，超過會等比縮小。座標以此為準。 */
export function shownSize({ width, height }: Size): Size {
  const cells = (n: number) => Math.ceil(n / 28);
  const fits = (w: number, h: number) =>
    cells(w) * 28 <= 2576 && cells(h) * 28 <= 2576 && cells(w) * cells(h) <= 4784;
  if (fits(width, height)) return { width, height };
  if (height > width) {
    const flipped = shownSize({ width: height, height: width });
    return { width: flipped.height, height: flipped.width };
  }
  const heightFor = (w: number) => Math.max(Math.round(w * height / width), 1);
  let lo = 1, hi = width;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (fits(mid, heightFor(mid))) lo = mid;
    else hi = mid;
  }
  return { width: lo, height: heightFor(lo) };
}

export interface ViewedImage {
  name: string;
  bytes: Uint8Array;
  mediaType: MediaType;
  /** GIF 與 WebP 不解析尺寸，因此不能標註 */
  size?: Size;
  /** 由 AI 生成，不是實際的產品圖 */
  ai?: boolean;
}

/** 控管一次回覆能看的圖片與 PDF 量。不能看的圖會說明原因，讓 LUNA 如實回報。 */
export class ImageBudget {
  /** 這次回覆看過的圖，編號從 1 開始 */
  readonly viewed: ViewedImage[] = [];
  #bytes = 0;
  #pdfPages = 0;

  get pdfPagesLeft(): number {
    return MAX_PDF_PAGES - this.#pdfPages;
  }

  /** 圖片和 PDF 會放進同一個請求，所以共用大小上限；放不下回傳 false。 */
  takePdf(bytes: number, pages: number): boolean {
    // 工具可能同時執行，頁數在這裡再檢查一次
    if (this.#bytes + bytes > MAX_TOTAL_BYTES || pages > this.pdfPagesLeft) return false;
    this.#bytes += bytes;
    this.#pdfPages += pages;
    return true;
  }

  /** 下載前先檢查，避免白抓 */
  get full(): boolean {
    return this.viewed.length >= MAX_IMAGES;
  }

  add(name: string, bytes: Uint8Array, ai = false): Block[] {
    const skip = (why: string): Block[] => [{ type: "text", text: `${name}：沒有讀取，${why}` }];
    const type = mediaType(bytes);
    if (!type) return skip("不是支援的圖片格式（JPG、PNG、GIF、WebP）");
    if (bytes.length > MAX_IMAGE_BYTES) return skip("檔案超過 7 MB");
    const size = dimensions(bytes);
    if (size && Math.max(size.width, size.height) > MAX_EDGE) {
      return skip(`尺寸 ${size.width}x${size.height} 超過 ${MAX_EDGE} px，請改看分張圖`);
    }
    if (this.full || this.#bytes + bytes.length > MAX_TOTAL_BYTES) return skip("這次回覆的圖片量已達上限");
    this.viewed.push({ name, bytes, mediaType: type, size, ai });
    this.#bytes += bytes.length;
    const shown = size && shownSize(size);
    const label = [
      `圖${this.viewed.length}：${name}`,
      shown ? `（${shown.width}x${shown.height}` + (shown.width < size.width ? "，已自動縮小，小字可能看不清）" : "）") : "",
    ].join("");
    return [
      { type: "text", text: label },
      { type: "image", source: { type: "base64", media_type: type, data: Buffer.from(bytes).toString("base64") } },
    ];
  }
}
