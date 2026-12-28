import { createHmac, timingSafeEqual } from "node:crypto";
import { Buffer } from "node:buffer";
import { MAX_IMAGE_BYTES } from "./images.ts";
import { IMAGE_MARK, type Inbound } from "./types.ts";

const API = "https://api.line.me/v2/bot";
const DATA_API = "https://api-data.line.me/v2/bot";
const MAX_TEXT = 4900; // LINE 單則上限 5000 字元
const MAX_BUBBLES = 5; // 每次請求最多 5 則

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
    quotedMessageId?: string;
    contentProvider?: { type: string };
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

async function fetchImage(token: string, messageId: string): Promise<Uint8Array> {
  const res = await fetch(`${DATA_API}/message/${encodeURIComponent(messageId)}/content`, {
    headers: { Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(20_000),
  });
  if (res.status !== 200 || Number(res.headers.get("content-length")) > MAX_IMAGE_BYTES) {
    await res.body?.cancel();
    throw new Error(res.status === 200 ? "圖片超過 7 MB" : `LINE 已無法提供這張圖片（HTTP ${res.status}）`);
  }
  return new Uint8Array(await res.arrayBuffer());
}

/** 對話的 ID：群組用 groupId，一對一私訊用對方的 userId；多人聊天室等其他來源不支援。 */
export function lineChatId(source: LineEvent["source"]): string | undefined {
  if (source?.type === "group") return source.groupId;
  if (source?.type === "user") return source.userId;
}

export function parseLine(event: LineEvent, token: string): Inbound | null {
  const { source, message, replyToken } = event;
  const chatId = lineChatId(source);
  if (event.type !== "message" || !chatId) return null;
  const isImage = message?.type === "image" && message.contentProvider?.type === "line";
  const text = isImage ? IMAGE_MARK : message?.type === "text" ? message.text : undefined;
  if (!message || !text) return null;
  const direct = source?.type === "user";
  const userId = source?.userId;

  return {
    platform: "line",
    groupId: chatId,
    direct,
    messageId: message.id,
    senderId: userId,
    text,
    quotedId: message.quotedMessageId,
    fetchImage: (id) => fetchImage(token, id),
    // 私訊的文字一律回覆；圖片和群組一樣先記下來，等對方說要做什麼
    addressed: (direct && !isImage) || startsWithLuna(text) ||
      (message.mention?.mentionees?.some((m) => m.isSelf) ?? false),
    senderName: async () => {
      if (!userId) return undefined;
      const res = await call(token, direct ? `/profile/${userId}` : `/group/${chatId}/member/${userId}`);
      return (await res.json()).displayName;
    },
    reply: async ({ text, images = [] }) => {
      const all = [
        { type: "text", text: text.slice(0, MAX_TEXT) },
        ...images.map((url) => ({ type: "image", originalContentUrl: url, previewImageUrl: url })),
      ];
      const push = (messages: unknown[]) =>
        call(token, "/message/push", { method: "POST", body: JSON.stringify({ to: chatId, messages }) });
      const messages = all.slice(0, MAX_BUBBLES);
      try {
        await call(token, "/message/reply", {
          method: "POST",
          body: JSON.stringify({ replyToken, messages }),
        });
      } catch (err) {
        // reply token 約 1 分鐘失效；逾時改用 push（會計入 LINE 訊息額度）
        console.warn("LINE reply failed, falling back to push:", String(err));
        await push(messages);
      }
      // reply token 只能用一次，第 6 則起用 push
      for (let i = MAX_BUBBLES; i < all.length; i += MAX_BUBBLES) await push(all.slice(i, i + MAX_BUBBLES));
    },
  };
}
