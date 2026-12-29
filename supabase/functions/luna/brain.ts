import Anthropic from "@anthropic-ai/sdk";
import { betaTool } from "@anthropic-ai/sdk/helpers/beta/json-schema";
import { type DropboxAccount, WHOLE_ACCOUNT } from "./account.ts";
import type { Painter } from "./gemini.ts";
import { ImageBudget } from "./images.ts";
import { buildMockupTools } from "./mockup.ts";
import { claudeUploads, pdfReader } from "./pdf.ts";
import type { Renderer } from "./render.ts";
import { buildImageTools, buildFileTools, buildPdfTools, buildTools } from "./tools.ts";
import { buildPrompt, externalRules, SYSTEM_PROMPT } from "./prompt.ts";
import type { Think } from "./handler.ts";
import { IMAGE_MARK } from "./types.ts";
import { noSheets, type SheetService } from "./spreadsheet.ts";
import { openLocked, type Unlock } from "./unlock.ts";

const MODEL = "claude-opus-5-6";
const DEADLINE_MS = 110_000; // Supabase 免費方案的函式上限是 150 秒

const MAX_ITERATIONS = 20;
/** 過了這兩條線就不再執行工具，留時間讓模型用手上的結果寫回覆 */
const LAST_TOOL_ITERATION = 16;
const TOOLS_UNTIL_MS = 80_000;
const WRAP_UP = "時間快到了，這個工具沒有執行，也不要再呼叫其他工具。直接用已經拿到的結果回覆：說明做到哪裡、還缺什麼、下一步怎麼叫你繼續。";

const noUnlock: Unlock = () => Promise.reject(new Error("解密功能還沒設定"));

export function claudeBrain(client: Anthropic, renderer?: Renderer, dropbox?: DropboxAccount, painter?: Painter, unlock: Unlock = noUnlock, sheets: SheetService = noSheets): Think {
  return async ({ store, inbound, role, sender, history, knowledge }) => {
    const internal = role === "internal";
    const system = [
      SYSTEM_PROMPT,
      ...(role === "internal" ? [] : [externalRules(role)]),
      ...(knowledge.length ? ["# 公司資料\n" + knowledge.map((k) => `## ${k.topic}\n${k.content}`).join("\n\n")] : []),
    ].join("\n\n");

    const imageIds = history.filter((m) => m.content === IMAGE_MARK && !m.isLuna).map((m) => m.id);
    const { fetchImage } = inbound;
    const attached = new Map<string, string>();
    const budget = new ImageBudget();
    const uploads = claudeUploads(client);
    const readPdf = pdfReader(budget, uploads);
    const links: string[] = [];
    // 公司 Dropbox 只給內部對話；整個帳號再限一對一私訊，誤填在群組時不生效
    const folders = (dropbox && internal ? await store.dropboxFolders() : []).filter((f) => f !== WHOLE_ACCOUNT || inbound.direct);
    const tools = [
      ...buildTools(store, sender),
      ...buildImageTools(
        fetchImage && { ids: imageIds, fetch: fetchImage },
        renderer && { render: renderer.annotate, save: store.saveAnnotation, results: attached },
        budget,
        readPdf,
      ),
      ...(renderer ? buildMockupTools(store, renderer.mockup, budget, attached, internal ? painter : undefined) : []),
      ...(renderer ? buildPdfTools(store, renderer.pdf, links) : []),
      ...(dropbox && folders.length > 0 ? buildFileTools(dropbox, folders, budget, (bytes, password) => openLocked(bytes, password, unlock, store), readPdf, sheets, links) : []),
    ];
    // 聊天重視速度；可能要看圖校稿或讀報表時多花一點時間，換取準確度
    const needsCare = imageIds.length > 0 || folders.length > 0 ||
      [inbound.text, ...history.map((m) => m.content)].some((t) => t.includes("dropbox.com/"));

    const started = Date.now();
    let iterations = 0;
    const guarded = tools.map((t) => ({
      ...t,
      run: (input: Record<string, unknown>) => {
        if (iterations > LAST_TOOL_ITERATION || Date.now() - started > TOOLS_UNTIL_MS) throw new Error(WRAP_UP);
        return t.run(input);
      },
    }));
    const runner = client.beta.messages.toolRunner({
      model: MODEL,
      max_tokens: 16000,
      max_iterations: MAX_ITERATIONS,
      output_config: { effort: needsCare ? "medium" : "low" },
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      cache_control: { type: "ephemeral" },
      system,
      // deno-lint-ignore no-explicit-any
      tools: guarded.map((t) => betaTool(t as any)),
      messages: [{ role: "user", content: buildPrompt(inbound, sender, history, new Date()) }],
    }, { signal: AbortSignal.timeout(DEADLINE_MS) });
    let message: Anthropic.Beta.Messages.BetaMessage | undefined;
    const steps: string[] = [];
    try {
      for await (const m of runner) {
        iterations++;
        message = m as Anthropic.Beta.Messages.BetaMessage;
        steps.push(message.content.flatMap((b) => b.type === "tool_use" ? [b.name] : []).join("+") || message.stop_reason || "?");
      }
    } catch (err) {
      // 檔案已經做好就先交出去，不要因為說明沒寫完而整份丟掉
      if (links.length === 0) throw err;
      console.error("LUNA stopped after creating files:", err);
      return { text: [...links, "檔案做好了，但我來不及寫說明。內容請先看檔案，要我補充重點再叫我一次。"].join("\n\n"), images: [...attached.values()] };
    } finally {
      // 只記工具名稱，不記內容
      console.log(`LUNA steps (${Math.round((Date.now() - started) / 1000)}s): ${steps.join(" > ")}`);
      await uploads.cleanup();
    }

    if (!message) throw new Error("Claude returned nothing");
    if (message.stop_reason !== "end_turn") {
      throw new Error(`Claude stopped early: ${message.stop_reason}`);
    }
    const text = message.content.flatMap((b) => b.type === "text" ? [b.text] : []).join("").trim();
    if (!text) throw new Error("Claude returned no text");
    return { text: [...links, text].join("\n\n"), images: [...attached.values()] };
  };
}
