import { Buffer } from "node:buffer";
import type { GroupStore } from "./types.ts";

export type PasswordStore = Pick<GroupStore, "filePasswords" | "saveFilePassword">;

/** luna-sheets 用這句話表示密碼錯誤 */
const WRONG = "密碼不正確";
const MARK = Buffer.from("EncryptionInfo", "utf16le");
const isLocked = (bytes: Uint8Array) =>
  bytes[0] === 0xd0 && bytes[1] === 0xcf && Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).includes(MARK);

/**
 * 有密碼的檔案要帶密碼才能處理。沒給密碼就試這個對話之前成功過的；新密碼開得了才記住。
 * 開檔和處理是同一次呼叫，因為內部函式的呼叫次數有上限。
 */
export async function withPassword<T>(
  bytes: Uint8Array,
  password: string | undefined,
  store: PasswordStore,
  use: (password?: string) => Promise<T>,
): Promise<T> {
  if (!isLocked(bytes)) return await use();
  const saved = await store.filePasswords();
  for (const candidate of new Set([...(password ? [password] : []), ...saved])) {
    let result: T;
    try {
      result = await use(candidate);
    } catch (err) {
      if (err instanceof Error && err.message === WRONG) continue;
      throw err;
    }
    if (!saved.includes(candidate)) await store.saveFilePassword(candidate);
    return result;
  }
  throw new Error(
    password
      ? "密碼不正確，檔案打不開。請對方確認密碼"
      : "這個檔案有密碼。對話裡同事給過密碼就填在 password 再試一次，沒有就請對方提供",
  );
}
