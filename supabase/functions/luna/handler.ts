import { lineChatId, type LineEvent, parseLine, verifyLine } from "./line.ts";
import { decryptWecom, parseWecom, verifyWecom } from "./wecom.ts";
import type { ChatLine, GroupStore, Inbound, OpenStore, Reply, Role } from "./types.ts";

const HISTORY_LIMIT = 60;
const MAX_REPLIES_PER_HOUR = { internal: 60, supplier: 20, customer: 20 };
const MAX_STORED_CHARS = 4000;
const MAX_LABEL_CHARS = 100;

export type Think = (ctx: {
  store: GroupStore;
  inbound: Inbound;
  role: Role;
  sender: string;
  history: ChatLine[];
  knowledge: { topic: string; content: string }[];
}) => Promise<Reply>;

export interface Deps {
  openStore: OpenStore;
  think: Think;
  /** 讓平台先收到 200，AI 在背景處理 */
  background: (work: Promise<void>) => void;
  line?: { secret: string; token: string };
  wecom?: { token: string; aesKey: string };
  /** 管理員授權公司 Dropbox 的網址 */
  connectDropbox?: (url: URL) => Promise<Response>;
}

/** 每月上限或餘額用完；重試沒有用，要管理員處理 */
const outOfQuota = (err: unknown) => /usage limits|credit balance/i.test(String(err));

const pending = new Set<Inbound>();

/** 函式被平台中止前呼叫；LINE 的回覆憑證只能用一次，不會重複回覆。 */
export async function apologizeForPending(): Promise<void> {
  const waiting = [...pending];
  pending.clear();
  await Promise.allSettled(
    waiting.map((m) => m.reply({ text: "這件工作太大，我一次做不完，已經中斷。請分成幾次叫我，例如一次處理 3 個月。" })),
  );
}

export async function processMessage(inbound: Inbound, deps: Deps): Promise<void> {
  const store = deps.openStore(inbound.platform, inbound.groupId);
  const role = await store.access();
  if (!role) {
    if (inbound.direct) {
      await inbound.reply({ text: "你的私訊還沒啟用 LUNA，請管理員先核准。" });
      // 記下顯示名稱，管理員才看得出是誰在等核准
      const name = await inbound.senderName();
      if (name) await store.fillLabel(name.slice(0, MAX_LABEL_CHARS));
    } else if (inbound.addressed) {
      await inbound.reply({ text: "這個群組還沒啟用 LUNA，請管理員先核准。" });
    }
    return;
  }

  const name = await inbound.senderName().catch((err) => {
    console.warn("sender name lookup failed:", String(err));
    return undefined;
  });
  const sender = name ?? "未知成員";

  // 先讀歷史再存，歷史就不會包含這一則
  const history = inbound.addressed ? await store.history(HISTORY_LIMIT) : [];
  const isNew = await store.saveMessage(
    inbound.messageId,
    sender,
    inbound.text.slice(0, MAX_STORED_CHARS),
    false,
  );
  if (!isNew || !inbound.addressed) return;

  if (await store.repliesInLastHour() >= MAX_REPLIES_PER_HOUR[role]) {
    await inbound.reply({ text: "我這小時的回覆次數到上限了，請稍後再找我。" });
    return;
  }

  let reply: Reply;
  pending.add(inbound);
  try {
    reply = await deps.think({ store, inbound, role, sender, history, knowledge: await store.knowledge(role) });
  } catch (err) {
    console.error("LUNA failed:", err);
    if (outOfQuota(err)) {
      await inbound.reply({
        text: role === "internal"
          ? "我的 AI 用量已達公司設定的上限，暫時不能工作。請管理員到 Claude Console 的 Limits 調高每月上限，或確認 Billing 的餘額，之後再叫我一次。"
          : "系統暫時無法回覆，請直接聯絡負責的同事。",
      });
      return;
    }
    await inbound.reply({ text: "我剛剛處理到一半出錯了。如果是任務異動，請先叫我列出任務確認，再決定要不要重試。" });
    return;
  } finally {
    pending.delete(inbound);
  }
  await inbound.reply(reply);
  const attached = reply.images?.length ? `（已附上 ${reply.images.length} 張圖）\n` : "";
  await store.saveMessage(
    `luna:${inbound.messageId}`,
    "LUNA",
    (attached + reply.text).slice(0, MAX_STORED_CHARS),
    true,
  );
  await store.purgeExpired();
}

function run(deps: Deps, work: () => Promise<void>) {
  deps.background(work().catch((err) => console.error("background work failed:", err)));
}

async function handleLine(req: Request, deps: Deps, config: NonNullable<Deps["line"]>) {
  if (req.method !== "POST") return new Response("Method not allowed", { status: 405 });
  const body = await req.text();
  if (!verifyLine(body, req.headers.get("x-line-signature"), config.secret)) {
    return new Response("Bad signature", { status: 401 });
  }
  const events: LineEvent[] = JSON.parse(body).events ?? [];
  run(deps, async () => {
    // 依序處理，確保同一批訊息的順序；單則失敗不影響其他則
    for (const event of events) {
      try {
        const chatId = lineChatId(event.source);
        if (event.type === "unsend" && event.unsend && chatId) {
          await deps.openStore("line", chatId).deleteMessage(event.unsend.messageId);
          continue;
        }
        const inbound = parseLine(event, config.token);
        if (inbound) await processMessage(inbound, deps);
      } catch (err) {
        console.error("LINE event failed:", err);
      }
    }
  });
  return new Response("OK");
}

async function handleWecom(req: Request, url: URL, deps: Deps, config: NonNullable<Deps["wecom"]>) {
  const query = url.searchParams;
  if (req.method === "GET") {
    // 後台儲存網址時的驗證；未編碼的 + 會被解析成空白，要還原
    const echo = (query.get("echostr") ?? "").replaceAll(" ", "+");
    if (!echo || !verifyWecom(config.token, query, echo)) {
      return new Response("Bad signature", { status: 401 });
    }
    return new Response(decryptWecom(config.aesKey, echo));
  }
  if (req.method !== "POST") return new Response("Method not allowed", { status: 405 });
  const encrypted = await req.json().then((b) => b?.encrypt, () => undefined);
  if (typeof encrypted !== "string" || !verifyWecom(config.token, query, encrypted)) {
    return new Response("Bad signature", { status: 401 });
  }
  const inbound = parseWecom(JSON.parse(decryptWecom(config.aesKey, encrypted)));
  if (inbound) run(deps, () => processMessage(inbound, deps));
  return new Response(null, { status: 200 });
}

export async function handle(req: Request, deps: Deps): Promise<Response> {
  const url = new URL(req.url);
  if (url.pathname.endsWith("/line")) {
    return deps.line
      ? await handleLine(req, deps, deps.line)
      : new Response("LINE not configured", { status: 503 });
  }
  if (url.pathname.endsWith("/wecom")) {
    return deps.wecom
      ? await handleWecom(req, url, deps, deps.wecom)
      : new Response("WeCom not configured", { status: 503 });
  }
  if (url.pathname.endsWith("/dropbox") && req.method === "GET" && deps.connectDropbox) {
    return await deps.connectDropbox(url);
  }
  return new Response("Not found", { status: 404 });
}
