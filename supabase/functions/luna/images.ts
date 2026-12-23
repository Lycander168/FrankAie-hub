import { Buffer } from "node:buffer";

export const MAX_IMAGES = 20; // 超過 20 張時 Claude 會改用更嚴的尺寸上限
const MAX_EDGE = 8000; // Claude 單邊像素上限
export const MAX_IMAGE_BYTES = 7_000_000; // base64 後約 9.3 MB，低於 Claude 單張上限
const MAX_TOTAL_BYTES = 15_000_000; // 顧及請求大小與函式記憶體

export type ImageBlock = {
  type: "image";
  source: { type: "base64"; media_type: "image/jpeg" | "image/png" | "image/gif" | "image/webp"; data: string };
};
export type Block = { type: "text"; text: string } | ImageBlock;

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
export function dimensions(b: Uint8Array): { width: number; height: number } | undefined {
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

/** Claude 會把超過 2576 px 或 4784 視覺 token 的圖縮小，小字可能因此看不清。 */
function isDownscaled({ width, height }: { width: number; height: number }): boolean {
  return Math.max(width, height) > 2576 || Math.ceil(width / 28) * Math.ceil(height / 28) > 4784;
}

/** 控管一次回覆能看的圖片量。不能看的圖會說明原因，讓 LUNA 如實回報。 */
export class ImageBudget {
  #count = 0;
  #bytes = 0;

  /** 下載前先檢查，避免白抓 */
  get full(): boolean {
    return this.#count >= MAX_IMAGES;
  }

  add(name: string, bytes: Uint8Array): Block[] {
    const skip = (why: string): Block[] => [{ type: "text", text: `${name}：沒有讀取，${why}` }];
    const type = mediaType(bytes);
    if (!type) return skip("不是支援的圖片格式（JPG、PNG、GIF、WebP）");
    if (bytes.length > MAX_IMAGE_BYTES) return skip("檔案超過 7 MB");
    const size = dimensions(bytes);
    if (size && Math.max(size.width, size.height) > MAX_EDGE) {
      return skip(`尺寸 ${size.width}x${size.height} 超過 ${MAX_EDGE} px，請改看分張圖`);
    }
    if (this.full || this.#bytes + bytes.length > MAX_TOTAL_BYTES) return skip("這次回覆的圖片量已達上限");
    this.#count++;
    this.#bytes += bytes.length;
    const note = size && isDownscaled(size) ? "（原圖較大，已自動縮小，小字可能看不清）" : "";
    return [
      { type: "text", text: `${name}${note}` },
      { type: "image", source: { type: "base64", media_type: type, data: Buffer.from(bytes).toString("base64") } },
    ];
  }
}
