import { createDecipheriv, createHash, timingSafeEqual } from "node:crypto";
import { Buffer } from "node:buffer";
import type { Inbound } from "./types.ts";

const MAX_TEXT = 6000; // 中文每字 3 bytes，約 18KB，低於 20KB 上限

export function verifyWecom(token: string, query: URLSearchParams, encrypted: string): boolean {
  const expected = createHash("sha1")
    .update([token, query.get("timestamp") ?? "", query.get("nonce") ?? "", encrypted].sort().join(""))
    .digest();
  const actual = Buffer.from(query.get("msg_signature") ?? "", "hex");
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

/** 格式：16 bytes 隨機值 + 4 bytes 長度 + 內容 + receiveid，AES-256-CBC、PKCS#7（區塊 32）。 */
export function decryptWecom(encodingAesKey: string, encrypted: string): string {
  const key = Buffer.from(encodingAesKey + "=", "base64");
  const decipher = createDecipheriv("aes-256-cbc", key, key.subarray(0, 16));
  decipher.setAutoPadding(false);
  const plain = Buffer.concat([decipher.update(encrypted, "base64"), decipher.final()]);
  const length = plain.readUInt32BE(16);
  if (20 + length > plain.length) throw new Error("WeCom payload length mismatch");
  return plain.subarray(20, 20 + length).toString("utf8");
}

export interface WecomMessage {
  msgid?: string;
  chattype?: string;
  chatid?: string;
  from?: { userid?: string };
  msgtype?: string;
  text?: { content?: string };
  response_url?: string;
}

export function parseWecom(msg: WecomMessage): Inbound | null {
  if (msg.chattype !== "group" || !msg.chatid || !msg.msgid || !msg.response_url) return null;
  if (msg.msgtype !== "text" || !msg.text?.content) return null;
  const responseUrl = msg.response_url;
  const userId = msg.from?.userid;

  return {
    platform: "wecom",
    groupId: msg.chatid,
    messageId: msg.msgid,
    senderId: userId,
    text: msg.text.content,
    addressed: true, // 企業微信只在被 @ 時才會回呼
    senderName: () => Promise.resolve(userId),
    reply: async ({ text, images = [] }) => {
      const links = images.map((url, i) => `\n[標註圖 ${i + 1}](${url})`).join("");
      const res = await fetch(responseUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ msgtype: "markdown", markdown: { content: text.slice(0, MAX_TEXT - links.length) + links } }),
        signal: AbortSignal.timeout(10_000),
      });
      const body = await res.text();
      // 企業微信失敗時仍可能回 HTTP 200，要看 errcode
      if (!res.ok || /"errcode"\s*:\s*[^0\s]/.test(body)) {
        throw new Error(`WeCom reply ${res.status}: ${body}`);
      }
    },
  };
}
