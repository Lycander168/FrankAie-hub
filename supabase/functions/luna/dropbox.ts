import { unzipSync } from "fflate";
import { httpSource, type PdfSource } from "./slim.ts";

const MAX_DOWNLOAD = 80_000_000; // 函式記憶體上限 256 MB
const TIMEOUT_MS = 60_000;
const READABLE_NAME = /\.(jpe?g|png|gif|webp|pdf)$/i;

/** 連結裡讀得到的檔案：圖片或 PDF */
export interface LinkedFile {
  name: string;
  size: number;
  modified: string;
  read: () => Uint8Array;
  /** 只有單一 PDF 的連結有，不必整份下載 */
  source?: PdfSource;
}

export interface DropboxListing {
  files: LinkedFile[];
  otherFiles: number;
}

/** 只接受 Dropbox 分享連結，避免函式被拿來抓任意網址。 */
export function parseDropboxUrl(raw: string): { url: string; isFolder: boolean } {
  const url = URL.canParse(raw) ? new URL(raw) : undefined;
  const hostOk = url?.protocol === "https:" && ["www.dropbox.com", "dropbox.com"].includes(url.hostname) && !url.port;
  if (!url || !hostOk || !/^\/(scl\/f[io]|sh?)\//.test(url.pathname)) {
    throw new Error("這不是 Dropbox 分享連結");
  }
  url.hostname = "www.dropbox.com";
  url.searchParams.set("dl", "1");
  return { url: url.href, isFolder: /^\/(scl\/fo|sh)\//.test(url.pathname) };
}

async function request(url: string, headers: HeadersInit = {}): Promise<Response & { body: ReadableStream<Uint8Array> }> {
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(TIMEOUT_MS) });
  const host = new URL(res.url).hostname;
  if (host !== "www.dropbox.com" && !host.endsWith(".dropboxusercontent.com")) {
    await res.body?.cancel();
    throw new Error("Dropbox 轉址到非預期的網站");
  }
  if (!res.ok || !res.body || res.headers.get("content-type")?.includes("text/html")) {
    await res.body?.cancel();
    throw new Error(`Dropbox 沒有提供檔案（HTTP ${res.status}）。連結可能已失效、需要登入或密碼，或關閉了下載`);
  }
  return res as Response & { body: ReadableStream<Uint8Array> };
}

function fileName(res: Response): string {
  const encoded = res.headers.get("content-disposition")?.match(/filename\*=UTF-8''([^;]+)/i)?.[1];
  return encoded ? decodeURIComponent(encoded) : "Dropbox 檔案";
}

async function readAll(res: Response & { body: ReadableStream<Uint8Array> }): Promise<Uint8Array> {
  const tooLarge = `連結內容超過 ${MAX_DOWNLOAD / 1_000_000} MB，沒有讀取。請改貼較小的子資料夾，或單一檔案的連結`;
  if (Number(res.headers.get("content-length")) > MAX_DOWNLOAD) {
    await res.body.cancel();
    throw new Error(tooLarge);
  }
  // 每個網路封包都佔一整塊 64 KB 緩衝區，留著封包會用掉數倍記憶體，所以收到就複製進同一塊
  const buffer = new Uint8Array(MAX_DOWNLOAD);
  let total = 0;
  for await (const chunk of res.body) {
    if (total + chunk.length > MAX_DOWNLOAD) throw new Error(tooLarge);
    buffer.set(chunk, total);
    total += chunk.length;
  }
  return buffer.subarray(0, total);
}

export async function openDropbox(raw: string): Promise<DropboxListing> {
  const { url, isFolder } = parseDropboxUrl(raw);
  const res = await request(url);
  const name = fileName(res);
  const size = Number(res.headers.get("content-length"));
  if (!isFolder && size && (/\.pdf$/i.test(name) || /\.pdf$/i.test(new URL(url).pathname))) {
    await res.body.cancel();
    const source = httpSource(size, (range) => request(url, { Range: range }));
    const read = () => {
      throw new Error("這是 PDF，請用 read_dropbox_pdf");
    };
    return { files: [{ name, size, modified: "", read, source }], otherFiles: 0 };
  }
  const bytes = await readAll(res);
  if (!isFolder) {
    return { files: [{ name, size: bytes.length, modified: "", read: () => bytes }], otherFiles: 0 };
  }
  const filenameDecoder = (b: Uint8Array) => new TextDecoder().decode(b); // 中文檔名
  const files: LinkedFile[] = [];
  let otherFiles = 0;
  // filter 一律回 false：只讀目錄，看到哪張才解壓哪張
  unzipSync(bytes, {
    filenameDecoder,
    filter: (f) => {
      if (f.name.endsWith("/")) return false;
      if (!READABLE_NAME.test(f.name)) {
        otherFiles++;
        return false;
      }
      files.push({
        name: f.name.replace(/^\/+/, ""),
        size: f.originalSize,
        modified: Number.isNaN(f.mtime.getTime()) ? "" : f.mtime.toISOString().slice(0, 10),
        read: () => unzipSync(bytes, { filenameDecoder, filter: (g) => g.name === f.name })[f.name],
      });
      return false;
    },
  });
  files.sort((a, b) => a.name.localeCompare(b.name, "zh-TW", { numeric: true }));
  return { files, otherFiles };
}
