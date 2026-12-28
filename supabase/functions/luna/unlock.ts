import { Buffer } from "node:buffer";
import type { GroupStore } from "./types.ts";

/** 解開檔案；密碼不正確時回傳 null */
export type Unlock = (bytes: Uint8Array, password: string) => Promise<Uint8Array | null>;

/** 交給 luna-unlock 解密，每個檔案有自己的 CPU 額度 */
export function remoteUnlock(supabaseUrl: string, serviceKey: string): Unlock {
  return async (bytes, password) => {
    let status = 0;
    for (let attempt = 0; attempt < 2; attempt++) {
      const form = new FormData();
      form.set("file", new Blob([new Uint8Array(bytes)]), "file");
      form.set("password", password);
      const res = await fetch(`${supabaseUrl}/functions/v1/luna-unlock`, {
        method: "POST",
        headers: { Authorization: `Bearer ${serviceKey}` },
        body: form,
        signal: AbortSignal.timeout(25_000),
      });
      if (res.ok) return new Uint8Array(await res.arrayBuffer());
      status = res.status;
      const reason = await res.text();
      if (status === 422 && reason === "密碼不正確") return null;
      if (status === 422) throw new Error(reason);
    }
    throw new Error(`檔案解密失敗（${status}）`);
  };
}

const MARK = Buffer.from("EncryptionInfo", "utf16le");
const isLocked = (bytes: Uint8Array) =>
  bytes[0] === 0xd0 && bytes[1] === 0xcf && Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).includes(MARK);

/** 有密碼的檔案先解開。沒給密碼就試這個對話之前成功過的；新密碼開得了才記住。 */
export async function openLocked(
  bytes: Uint8Array,
  password: string | undefined,
  unlock: Unlock,
  store: Pick<GroupStore, "filePasswords" | "saveFilePassword">,
): Promise<Uint8Array> {
  if (!isLocked(bytes)) return bytes;
  const saved = await store.filePasswords();
  for (const candidate of new Set([...(password ? [password] : []), ...saved])) {
    const plain = await unlock(bytes, candidate);
    if (!plain) continue;
    if (!saved.includes(candidate)) await store.saveFilePassword(candidate);
    return plain;
  }
  throw new Error(
    password
      ? "密碼不正確，檔案打不開。請對方確認密碼"
      : "這個檔案有密碼。對話裡同事給過密碼就填在 password 再試一次，沒有就請對方提供",
  );
}
