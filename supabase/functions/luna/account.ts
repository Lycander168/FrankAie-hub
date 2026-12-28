import { httpSource, type PdfSource } from "./slim.ts";
import type { SupabaseClient } from "@supabase/supabase-js";

const API = "https://api.dropboxapi.com";
const CONTENT_API = "https://content.dropboxapi.com";
const SCOPES = "files.metadata.read files.content.read"; // 唯讀
const SHEET = /\.(xlsx|xls|csv)$/i;
const IMAGE = /\.(jpe?g|png|webp)$/i;
const PDF = /\.pdf$/i;
const MAX_THUMBNAIL_SOURCE = 20_000_000; // Dropbox 不替更大的圖產生縮圖
export const MAX_FILE_BYTES = 5_000_000;
const TRANSFER_MS = 60_000;
const MAX_PAGES = 10; // 每頁最多 2000 個項目
/** dropbox_folders 填這個代表整個帳號，只限一對一私訊 */
export const WHOLE_ACCOUNT = "/";

export interface DropboxFile {
  id: string;
  kind: "sheet" | "image" | "pdf";
  /** 從開放的資料夾起算的路徑 */
  path: string;
  size: number;
  modified: string;
}

export interface DropboxFolder {
  id: string;
  path: string;
}

export interface Listing {
  files: DropboxFile[];
  folders: DropboxFolder[];
  complete: boolean;
}

const EXTENSIONS: Record<DropboxFile["kind"], string[]> = {
  sheet: ["xlsx", "xls", "csv"],
  image: ["jpg", "jpeg", "png", "webp"],
  pdf: ["pdf"],
};

// deno-lint-ignore no-explicit-any
type Entry = any;

function toFile(e: Entry, path: string): DropboxFile | undefined {
  const kind = SHEET.test(e.name) ? "sheet" : IMAGE.test(e.name) ? "image" : PDF.test(e.name) ? "pdf" : undefined;
  if (e[".tag"] !== "file" || !kind || e.name.startsWith("~$")) return undefined;
  return { id: e.id, kind, path, size: e.size, modified: String(e.server_modified).slice(0, 10) };
}

const toFolder = (e: Entry): DropboxFolder => ({ id: e.id, path: e.path_display ?? e.name });

const byNewest = (a: DropboxFile, b: DropboxFile) => b.modified.localeCompare(a.modified);

export interface DropboxAccount {
  /** 在整個帳號搜尋檔名與資料夾名稱 */
  search(query: string, kind: DropboxFile["kind"]): Promise<Listing>;
  /** 看單一資料夾的下一層，不填就是最上層 */
  browse(folderId?: string): Promise<Listing>;
  /** 列出這些資料夾底下可讀的檔案，新到舊；complete 為 false 代表資料夾太大沒列完 */
  list(folders: string[]): Promise<{ files: DropboxFile[]; complete: boolean }>;
  download(id: string): Promise<Uint8Array>;
  /** 分段讀大檔，不必整份下載 */
  source(file: DropboxFile): PdfSource;
  /** 由 Dropbox 縮好的圖，原檔再大也不會耗盡函式記憶體 */
  thumbnail(file: DropboxFile): Promise<Uint8Array>;
}

export interface AppKey {
  key: string;
  secret: string;
}

async function requestToken(app: AppKey, params: Record<string, string>) {
  const res = await fetch(`${API}/oauth2/token`, {
    method: "POST",
    headers: { Authorization: `Basic ${btoa(`${app.key}:${app.secret}`)}` },
    body: new URLSearchParams(params),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`Dropbox 授權失敗（HTTP ${res.status}）：${(await res.text()).slice(0, 200)}`);
  return await res.json();
}

export function dropboxAccount(loadRefreshToken: () => Promise<string | null>, app: AppKey): DropboxAccount {
  let access: { token: string; expires: number } | undefined;
  const accessToken = async () => {
    if (!access || access.expires < Date.now()) {
      const refresh = await loadRefreshToken();
      if (!refresh) throw new Error("公司 Dropbox 還沒完成授權，請管理員處理");
      const body = await requestToken(app, { grant_type: "refresh_token", refresh_token: refresh });
      access = { token: body.access_token, expires: Date.now() + (body.expires_in - 300) * 1000 };
    }
    return access.token;
  };

  const post = async (path: string, body: unknown): Promise<Entry> => {
    const res = await fetch(API + path, {
      method: "POST",
      headers: { Authorization: `Bearer ${await accessToken()}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) {
      console.error("Dropbox failed:", path, res.status, (await res.text()).slice(0, 300));
      throw new Error(`Dropbox 查詢失敗（HTTP ${res.status}）`);
    }
    return await res.json();
  };

  const listFolder = async (folder: string) => {
    const files: DropboxFile[] = [];
    let path = "/2/files/list_folder";
    let body: Record<string, unknown> = { path: folder, recursive: true, limit: 2000 };
    const base = folder.split("/").at(-1)!;
    for (let page = 0; page < MAX_PAGES; page++) {
      const res = await fetch(API + path, {
        method: "POST",
        headers: { Authorization: `Bearer ${await accessToken()}`, "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(20_000),
      });
      if (!res.ok) {
        console.error("Dropbox list failed:", res.status, (await res.text()).slice(0, 300));
        throw new Error(`Dropbox 資料夾「${base}」讀取失敗（HTTP ${res.status}）`);
      }
      const { entries, cursor, has_more } = await res.json();
      for (const e of entries) {
        const full: string = e.path_display ?? e.name;
        const at = full.toLowerCase().indexOf(`/${base.toLowerCase()}/`);
        const file = toFile(e, at < 0 ? full : full.slice(at + 1));
        if (file) files.push(file);
      }
      if (!has_more) return { files, complete: true };
      path = "/2/files/list_folder/continue";
      body = { cursor };
    }
    return { files, complete: false };
  };

  return {
    async search(query, kind) {
      const find = async (options: Record<string, unknown>) => {
        const body = await post("/2/files/search_v2", {
          query,
          options: { path: "", max_results: 100, filename_only: true, ...options },
        });
        const entries: Entry[] = body.matches.map((m: Entry) => m.metadata.metadata);
        return { entries, complete: !body.has_more };
      };
      const [files, folders] = await Promise.all([
        find({ file_extensions: EXTENSIONS[kind] }),
        find({ file_categories: ["folder"] }),
      ]);
      return {
        files: files.entries.flatMap((e) => toFile(e, e.path_display ?? e.name) ?? []).sort(byNewest),
        folders: folders.entries.filter((e) => e[".tag"] === "folder").map(toFolder),
        complete: files.complete && folders.complete,
      };
    },
    async browse(folderId = "") {
      const entries: Entry[] = [];
      let body = await post("/2/files/list_folder", { path: folderId, limit: 2000 });
      entries.push(...body.entries);
      for (let page = 1; body.has_more && page < MAX_PAGES; page++) {
        body = await post("/2/files/list_folder/continue", { cursor: body.cursor });
        entries.push(...body.entries);
      }
      return {
        files: entries.flatMap((e) => toFile(e, e.path_display ?? e.name) ?? []).sort(byNewest),
        folders: entries.filter((e) => e[".tag"] === "folder").map(toFolder),
        complete: !body.has_more,
      };
    },
    async list(folders) {
      const parts = await Promise.all(folders.map(listFolder));
      return {
        files: parts.flatMap((p) => p.files).sort(byNewest),
        complete: parts.every((p) => p.complete),
      };
    },
    async download(id) {
      const res = await fetch(`${CONTENT_API}/2/files/download`, {
        method: "POST",
        headers: { Authorization: `Bearer ${await accessToken()}`, "Dropbox-API-Arg": JSON.stringify({ path: id }) },
        signal: AbortSignal.timeout(30_000),
      });
      if (!res.ok || Number(res.headers.get("content-length")) > MAX_FILE_BYTES) {
        await res.body?.cancel();
        throw new Error(res.ok ? "檔案超過 5 MB" : `Dropbox 下載失敗（HTTP ${res.status}）`);
      }
      return new Uint8Array(await res.arrayBuffer());
    },
    source: ({ id, size }) =>
      httpSource(size, async (range) =>
        await fetch(`${CONTENT_API}/2/files/download`, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${await accessToken()}`,
            "Dropbox-API-Arg": JSON.stringify({ path: id }),
            Range: range,
          },
          signal: AbortSignal.timeout(TRANSFER_MS),
        })),
    async thumbnail({ id, path, size }) {
      if (size > MAX_THUMBNAIL_SOURCE) throw new Error("檔案超過 20 MB，無法讀取");
      // 去背圖保留透明，才能疊在模擬圖的底色上；PNG 較大，所以尺寸小一級
      const cutout = /去背[^/]*\.png$/i.test(path);
      const arg = {
        resource: { ".tag": "path", path: id },
        ...(cutout
          ? { format: "png", size: "w1024h768", preserve_transparency: true }
          : { format: "jpeg", size: "w2048h1536" }),
      };
      const res = await fetch(`${CONTENT_API}/2/files/get_thumbnail_v2`, {
        method: "POST",
        headers: { Authorization: `Bearer ${await accessToken()}`, "Dropbox-API-Arg": JSON.stringify(arg) },
        signal: AbortSignal.timeout(30_000),
      });
      if (!res.ok) {
        console.error("Dropbox thumbnail failed:", res.status, (await res.text()).slice(0, 300));
        throw new Error(`Dropbox 圖片讀取失敗（HTTP ${res.status}）`);
      }
      return new Uint8Array(await res.arrayBuffer());
    },
  };
}

export const refreshTokenLoader = (sb: SupabaseClient) => async (): Promise<string | null> => {
  const { data, error } = await sb.from("luna_dropbox").select("refresh_token").maybeSingle();
  if (error) throw new Error(`Supabase: ${error.message}`);
  return data?.refresh_token ?? null;
};

/**
 * 管理員授權用的網址。state 由管理員事先寫進 luna_dropbox，有期限且只能用一次，
 * 沒有它的人無法把別的 Dropbox 帳號接進來。
 */
export function dropboxConnect(sb: SupabaseClient, app: AppKey, redirectUri: string) {
  const reply = (text: string, status = 200) =>
    new Response(text, { status, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } });

  return async (url: URL): Promise<Response> => {
    const state = url.searchParams.get("state") ?? "";
    const code = url.searchParams.get("code");
    const denied = url.searchParams.has("error");
    const now = new Date().toISOString();
    if (!state) return reply("連結無效", 400);
    if (denied) return reply("已取消授權，LUNA 沒有連上 Dropbox。");

    if (!code) {
      const { data } = await sb.from("luna_dropbox").select("id").eq("state", state).gt("state_expires_at", now)
        .maybeSingle();
      if (!data) return reply("連結無效或已過期", 400);
      const target = new URL("https://www.dropbox.com/oauth2/authorize");
      target.search = new URLSearchParams({
        client_id: app.key,
        response_type: "code",
        token_access_type: "offline",
        scope: SCOPES,
        redirect_uri: redirectUri,
        state,
      }).toString();
      return new Response(null, { status: 302, headers: { location: target.href, "cache-control": "no-store" } });
    }

    const { data } = await sb.from("luna_dropbox").update({ state: null }).eq("state", state)
      .gt("state_expires_at", now).select("id").maybeSingle();
    if (!data) return reply("連結無效或已過期", 400);
    try {
      const body = await requestToken(app, { grant_type: "authorization_code", code, redirect_uri: redirectUri });
      const { error } = await sb.from("luna_dropbox").update({ refresh_token: body.refresh_token, connected_at: now })
        .eq("id", data.id);
      if (error) throw new Error(error.message);
      return reply("連線成功，LUNA 已可唯讀公司 Dropbox。這個頁面可以關掉了。");
    } catch (err) {
      console.error("Dropbox connect failed:", err);
      return reply("連線失敗，請重新產生授權連結再試一次。", 502);
    }
  };
}
