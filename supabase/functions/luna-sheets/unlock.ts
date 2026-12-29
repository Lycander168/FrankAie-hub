import CFB from "cfb";
import { Buffer } from "node:buffer";
import { createDecipheriv, createHash, timingSafeEqual } from "node:crypto";

/** 使用者能處理的問題，訊息會原樣傳回去 */
export class UnlockError extends Error {}

const WRONG = "密碼不正確";
const UNSUPPORTED = "不支援這種加密方式，請另存成一般密碼保護的 .xlsx";
const NO_IV = Buffer.alloc(0); // 正式環境的 Deno 較舊，ECB 模式傳 null 會出錯
const MAX_SPINS = 200_000; // Excel 用 100,000；再高會用完 CPU 額度
const SEGMENT = 4096;
const VERIFIER_INPUT = Buffer.from("fea7d2763b4b9e79", "hex");
const VERIFIER_VALUE = Buffer.from("d7aa0f6d3061344e", "hex");
const PACKAGE_KEY = Buffer.from("146e0be7abacd0d6", "hex");

const hash = (algorithm: string, ...parts: Uint8Array[]) => {
  const h = createHash(algorithm);
  for (const p of parts) h.update(p);
  return h.digest();
};

const uint32 = (n: number) => {
  const b = Buffer.alloc(4);
  b.writeUInt32LE(n);
  return b;
};

/** 反覆雜湊是最花時間的一步，每個檔案只做一次 */
function stretch(algorithm: string, salt: Uint8Array, password: string, spins: number): Buffer {
  if (!(spins >= 0 && spins <= MAX_SPINS)) throw new UnlockError(UNSUPPORTED);
  const first = hash(algorithm, salt, Buffer.from(password, "utf16le"));
  const block = Buffer.alloc(4 + first.length);
  first.copy(block, 4);
  for (let i = 0; i < spins; i++) {
    block.writeUInt32LE(i, 0);
    createHash(algorithm).update(block).digest().copy(block, 4);
  }
  return block.subarray(4);
}

const fit = (b: Uint8Array, length: number) => {
  const out = Buffer.alloc(length, 0x36);
  out.set(b.subarray(0, length));
  return out;
};

function decipher(mode: "cbc" | "ecb", key: Uint8Array, iv: Uint8Array, data: Uint8Array): Buffer {
  const c = createDecipheriv(`aes-${key.length * 8}-${mode}`, key, iv);
  c.setAutoPadding(false);
  return Buffer.concat([c.update(data.subarray(0, data.length - data.length % 16)), c.final()]);
}

const same = (a: Uint8Array, b: Uint8Array) => a.length === b.length && timingSafeEqual(a, b);

function attributes(xml: string, tag: string): (name: string) => string {
  const element = xml.match(new RegExp(`<(?:\\w+:)?${tag}\\s[^>]*>`))?.[0] ?? "";
  return (name) => {
    const value = element.match(new RegExp(`\\s${name}="([^"]*)"`))?.[1];
    if (value === undefined) throw new UnlockError(UNSUPPORTED);
    return value;
  };
}

function algorithmOf(attr: (name: string) => string): string {
  const name = attr("hashAlgorithm").replace("-", "").toLowerCase();
  if (attr("cipherAlgorithm") !== "AES" || attr("cipherChaining") !== "ChainingModeCBC" || !/^sha(1|256|384|512)$/.test(name)) {
    throw new UnlockError(UNSUPPORTED);
  }
  return name;
}

/** Excel 2010 以後的預設加密 */
function agile(info: Buffer, body: Buffer, password: string): Buffer {
  const xml = info.subarray(8).toString("utf8");
  const data = attributes(xml, "keyData");
  const lock = attributes(xml, "encryptedKey");
  const algorithm = algorithmOf(lock);
  const salt = Buffer.from(lock("saltValue"), "base64");
  const stretched = stretch(algorithm, salt, password, Number(lock("spinCount")));
  const open = (purpose: Buffer, field: string) =>
    decipher("cbc", fit(hash(algorithm, stretched, purpose), Number(lock("keyBits")) / 8), fit(salt, 16), Buffer.from(lock(field), "base64"));

  const digest = hash(algorithm, open(VERIFIER_INPUT, "encryptedVerifierHashInput").subarray(0, Number(lock("saltSize"))));
  if (!same(digest, open(VERIFIER_VALUE, "encryptedVerifierHashValue").subarray(0, digest.length))) throw new UnlockError(WRONG);

  const key = open(PACKAGE_KEY, "encryptedKeyValue").subarray(0, Number(data("keyBits")) / 8);
  const dataAlgorithm = algorithmOf(data);
  const dataSalt = Buffer.from(data("saltValue"), "base64");
  const parts: Buffer[] = [];
  for (let at = 0, i = 0; at < body.length; at += SEGMENT, i++) {
    parts.push(decipher("cbc", key, fit(hash(dataAlgorithm, dataSalt, uint32(i)), 16), body.subarray(at, at + SEGMENT)));
  }
  return Buffer.concat(parts);
}

/** Excel 2007 與部分系統匯出的加密 */
function standard(info: Buffer, body: Buffer, password: string): Buffer {
  const headerSize = info.readUInt32LE(8);
  const algorithm = info.readUInt32LE(12 + 8);
  const keyBytes = info.readUInt32LE(12 + 16) / 8;
  if (![0x660e, 0x660f, 0x6610].includes(algorithm) || ![16, 24, 32].includes(keyBytes)) throw new UnlockError(UNSUPPORTED);
  const at = 12 + headerSize + 4;
  const salt = info.subarray(at, at + 16);
  const verifier = info.subarray(at + 16, at + 32);
  const verifierHash = info.subarray(at + 36, at + 68);

  const last = hash("sha1", stretch("sha1", salt, password, 50_000), uint32(0));
  const derive = (fill: number) => {
    const pad = Buffer.alloc(64, fill);
    last.forEach((b, i) => pad[i] ^= b);
    return hash("sha1", pad);
  };
  const key = Buffer.concat([derive(0x36), derive(0x5c)]).subarray(0, keyBytes);
  const digest = hash("sha1", decipher("ecb", key, NO_IV, verifier));
  if (!same(digest, decipher("ecb", key, NO_IV, verifierHash).subarray(0, 20))) throw new UnlockError(WRONG);
  return decipher("ecb", key, NO_IV, body);
}

/** 解開有開啟密碼的 .xlsx，回傳一般的 .xlsx 內容。 */
export function unlock(bytes: Uint8Array, password: string): Uint8Array {
  const file = CFB.read(Buffer.from(bytes), { type: "buffer" });
  const read = (name: string) => {
    const entry = CFB.find(file, name);
    if (!entry) throw new UnlockError(UNSUPPORTED);
    return Buffer.from(entry.content as unknown as Uint8Array);
  };
  const info = read("/EncryptionInfo");
  const sealed = read("/EncryptedPackage");
  const size = Number(sealed.readBigUInt64LE(0));
  const minor = info.readUInt16LE(2);
  if (minor !== 4 && minor !== 2) throw new UnlockError(UNSUPPORTED);
  const plain = (minor === 4 ? agile : standard)(info, sealed.subarray(8), password);
  return plain.subarray(0, size);
}
