import { unzipSync } from "fflate";

const MAX_DOWNLOAD = 80_000_000; // 函式記憶體上限 256 MB
const TIMEOUT_MS = 60_000;
const IMAGE_NAME = /\.(jpe?g|png|gif|webp)$/i;

export interface DropboxImage {
  name: string;
  size: number;
  modified: string;
  read: () => Uint8Array;
}

export interface DropboxListing {
  images: DropboxImage[];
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

async function download(url: string): Promise<{ bytes: Uint8Array; name: string }> {
  const res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  const host = new URL(res.url).hostname;
  if (host !== "www.dropbox.com" && !host.endsWith(".dropboxusercontent.com")) {
    await res.body?.cancel();
    throw new Error("Dropbox 轉址到非預期的網站");
  }
  if (!res.ok || !res.body || res.headers.get("content-type")?.includes("text/html")) {
    await res.body?.cancel();
    throw new Error(`Dropbox 沒有提供檔案（HTTP ${res.status}）。連結可能已失效、需要登入或密碼，或關閉了下載`);
  }
  const chunks: Uint8Array[] = [];
  let total = 0;
  for await (const chunk of res.body) {
    total += chunk.length;
    if (total > MAX_DOWNLOAD) throw new Error("資料夾超過 80 MB，請改貼較小的子資料夾連結");
    chunks.push(chunk);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  const encoded = res.headers.get("content-disposition")?.match(/filename\*=UTF-8''([^;]+)/i)?.[1];
  return { bytes, name: encoded ? decodeURIComponent(encoded) : "Dropbox 檔案" };
}

export async function openDropbox(raw: string): Promise<DropboxListing> {
  const { url, isFolder } = parseDropboxUrl(raw);
  const { bytes, name } = await download(url);
  if (!isFolder) {
    return { images: [{ name, size: bytes.length, modified: "", read: () => bytes }], otherFiles: 0 };
  }
  const filenameDecoder = (b: Uint8Array) => new TextDecoder().decode(b); // 中文檔名
  const images: DropboxImage[] = [];
  let otherFiles = 0;
  // filter 一律回 false：只讀目錄，看到哪張才解壓哪張
  unzipSync(bytes, {
    filenameDecoder,
    filter: (f) => {
      if (f.name.endsWith("/")) return false;
      if (!IMAGE_NAME.test(f.name)) {
        otherFiles++;
        return false;
      }
      images.push({
        name: f.name.replace(/^\/+/, ""),
        size: f.originalSize,
        modified: Number.isNaN(f.mtime.getTime()) ? "" : f.mtime.toISOString().slice(0, 10),
        read: () => unzipSync(bytes, { filenameDecoder, filter: (g) => g.name === f.name })[f.name],
      });
      return false;
    },
  });
  images.sort((a, b) => a.name.localeCompare(b.name, "zh-TW", { numeric: true }));
  return { images, otherFiles };
}
