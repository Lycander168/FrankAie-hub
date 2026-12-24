import Anthropic from "@anthropic-ai/sdk";
import { betaTool } from "@anthropic-ai/sdk/helpers/beta/json-schema";
import type { DropboxAccount } from "./account.ts";
import type { Painter } from "./gemini.ts";
import { ImageBudget } from "./images.ts";
import { buildMockupTools } from "./mockup.ts";
import type { Renderer } from "./render.ts";
import { buildImageTools, buildFileTools, buildPdfTools, buildTools } from "./tools.ts";
import { buildPrompt, SYSTEM_PROMPT } from "./prompt.ts";
import type { Think } from "./handler.ts";
import { IMAGE_MARK } from "./types.ts";

const MODEL = "claude-opus-5-6";
const DEADLINE_MS = 110_000; // Supabase 免費方案的函式上限是 150 秒

export function claudeBrain(client: Anthropic, renderer?: Renderer, dropbox?: DropboxAccount, painter?: Painter): Think {
  return async ({ store, inbound, sender, history, knowledge }) => {
    const system = knowledge.length === 0
      ? SYSTEM_PROMPT
      : `${SYSTEM_PROMPT}\n\n# 公司資料\n` +
        knowledge.map((k) => `## ${k.topic}\n${k.content}`).join("\n\n");

    const imageIds = history.filter((m) => m.content === IMAGE_MARK && !m.isLuna).map((m) => m.id);
    const { fetchImage } = inbound;
    const attached = new Map<string, string>();
    const budget = new ImageBudget();
    const pdfs: string[] = [];
    const folders = dropbox ? await store.dropboxFolders() : [];
    const tools = [
      ...buildTools(store, sender),
      ...buildImageTools(
        fetchImage && { ids: imageIds, fetch: fetchImage },
        renderer && { render: renderer.annotate, save: store.saveAnnotation, results: attached },
        budget,
      ),
      ...(renderer ? buildMockupTools(store, renderer.mockup, budget, attached, painter) : []),
      ...(renderer ? buildPdfTools(store, renderer.pdf, pdfs) : []),
      ...(dropbox && folders.length > 0 ? buildFileTools(dropbox, folders, budget) : []),
    ];
    // 聊天重視速度；可能要看圖校稿或讀報表時多花一點時間，換取準確度
    const needsCare = imageIds.length > 0 || folders.length > 0 ||
      [inbound.text, ...history.map((m) => m.content)].some((t) => t.includes("dropbox.com/"));

    const message = await client.beta.messages.toolRunner({
      model: MODEL,
      max_tokens: 16000,
      max_iterations: 12,
      output_config: { effort: needsCare ? "medium" : "low" },
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      cache_control: { type: "ephemeral" },
      system,
      // deno-lint-ignore no-explicit-any
      tools: tools.map((t) => betaTool(t as any)),
      messages: [{ role: "user", content: buildPrompt(inbound, sender, history, new Date()) }],
    }, { signal: AbortSignal.timeout(DEADLINE_MS) });

    if (message.stop_reason !== "end_turn") {
      throw new Error(`Claude stopped early: ${message.stop_reason}`);
    }
    const text = message.content.flatMap((b) => b.type === "text" ? [b.text] : []).join("").trim();
    if (!text) throw new Error("Claude returned no text");
    return { text: [...pdfs, text].join("\n\n"), images: [...attached.values()] };
  };
}
