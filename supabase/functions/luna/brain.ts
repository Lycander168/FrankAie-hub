import Anthropic from "@anthropic-ai/sdk";
import { betaTool } from "@anthropic-ai/sdk/helpers/beta/json-schema";
import { buildTools } from "./tools.ts";
import { buildPrompt, SYSTEM_PROMPT } from "./prompt.ts";
import type { Think } from "./handler.ts";

const MODEL = "claude-opus-5-6";
const DEADLINE_MS = 110_000; // Supabase 免費方案的函式上限是 150 秒

export function claudeBrain(client: Anthropic): Think {
  return async ({ store, inbound, sender, history, knowledge }) => {
    const system = knowledge.length === 0
      ? SYSTEM_PROMPT
      : `${SYSTEM_PROMPT}\n\n# 公司資料\n` +
        knowledge.map((k) => `## ${k.topic}\n${k.content}`).join("\n\n");

    const message = await client.beta.messages.toolRunner({
      model: MODEL,
      max_tokens: 8000,
      max_iterations: 6,
      output_config: { effort: "low" }, // 聊天室重視回覆速度
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      cache_control: { type: "ephemeral" },
      system,
      // deno-lint-ignore no-explicit-any
      tools: buildTools(store, sender).map((t) => betaTool(t as any)),
      messages: [{ role: "user", content: buildPrompt(inbound, sender, history, new Date()) }],
    }, { signal: AbortSignal.timeout(DEADLINE_MS) });

    if (message.stop_reason !== "end_turn") {
      throw new Error(`Claude stopped early: ${message.stop_reason}`);
    }
    const reply = message.content.flatMap((b) => b.type === "text" ? [b.text] : []).join("").trim();
    if (!reply) throw new Error("Claude returned no text");
    return reply;
  };
}
