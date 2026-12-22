import { createHmac, timingSafeEqual } from "node:crypto";
import { Buffer } from "node:buffer";
import type { Inbound } from "./types.ts";

const API = "https://api.line.me/v2/bot";
const MAX_TEXT = 4900; // LINE 單則上限 5000 字元

export function verifyLine(body: string, signature: string | null, secret: string): boolean {
  if (!signature) return false;
  const expected = createHmac("sha256", secret).update(body).digest();
  const actual = Buffer.from(signature, "base64");
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

/** 以「Luna」開頭也算在叫她，但「LUNA MAG」是產品名，不能誤觸發。 */
export function startsWithLuna(text: string): boolean {
  return /^\s*@?luna(?![a-z0-9])(?!\s*mag)/i.test(text);
}

export interface LineEvent {
  type: string;
  webhookEventId?: string;
  replyToken?: string;
  source?: { type: string; groupId?: string; userId?: string };
  message?: {
    id: string;
    type: string;
    text?: string;
    mention?: { mentionees?: { isSelf?: boolean }[] };
  };
  unsend?: { messageId: string };
}

async function call(token: string, path: string, init: RequestInit = {}): Promise<Response> {
  const res = await fetch(API + path, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`LINE ${path.split("/")[1]} ${res.status}: ${await res.text()}`);
  return res;
}

export function parseLine(event: LineEvent, token: string): Inbound | null {
  const { source, message, replyToken } = event;
  if (event.type !== "message" || source?.type !== "group" || !source.groupId) return null;
  if (message?.type !== "text" || !message.text) return null;
  const groupId = source.groupId;
  const userId = source.userId;

  return {
    platform: "line",
    groupId,
    messageId: message.id,
    senderId: userId,
    text: message.text,
    addressed: startsWithLuna(message.text) ||
      (message.mention?.mentionees?.some((m) => m.isSelf) ?? false),
    senderName: async () => {
      if (!userId) return undefined;
      const res = await call(token, `/group/${groupId}/member/${userId}`);
      return (await res.json()).displayName;
    },
    reply: async (text) => {
      const messages = [{ type: "text", text: text.slice(0, MAX_TEXT) }];
      try {
        await call(token, "/message/reply", {
          method: "POST",
          body: JSON.stringify({ replyToken, messages }),
        });
      } catch (err) {
        // reply token 約 1 分鐘失效；逾時改用 push（會計入 LINE 訊息額度）
        console.warn("LINE reply failed, falling back to push:", String(err));
        await call(token, "/message/push", {
          method: "POST",
          body: JSON.stringify({ to: groupId, messages }),
        });
      }
    },
  };
}
