import { Buffer } from "node:buffer";
import type { Picture } from "./render.ts";

const URL = "https://generativelanguage.googleapis.com/v1beta/interactions";
const MODEL = "gemini-nano-banana-3";
const TIMEOUT_MS = 60_000;

/** 依描述與參考圖生成一張圖 */
export type Painter = (prompt: string, aspect: string, references: Picture[]) => Promise<Uint8Array>;

export function geminiPainter(apiKey: string): Painter {
  return async (prompt, aspect, references) => {
    const res = await fetch(URL, {
      method: "POST",
      headers: { "x-goog-api-key": apiKey, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: MODEL,
        store: false, // 不讓 Google 保留這次的產品圖與描述供之後取用
        input: [
          { type: "text", text: prompt },
          ...references.map((r) => ({
            type: "image",
            data: Buffer.from(r.bytes).toString("base64"),
            mime_type: r.mediaType,
          })),
        ],
        response_format: { type: "image", mime_type: "image/jpeg", aspect_ratio: aspect, image_size: "1K" },
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) {
      console.error("Gemini failed:", res.status, (await res.text()).slice(0, 500));
      if (res.status === 429) throw new Error("生圖服務額度用完或太忙");
      throw new Error(`生圖服務回應錯誤（HTTP ${res.status}）`);
    }
    const body = await res.json();
    // deno-lint-ignore no-explicit-any
    const blocks = (body.steps ?? []).filter((s: any) => s.type === "model_output").flatMap((s: any) => s.content ?? []);
    // deno-lint-ignore no-explicit-any
    const image = blocks.findLast((b: any) => b.type === "image" && b.data);
    if (!image) {
      console.error("Gemini returned no image:", body.status);
      throw new Error("生圖服務沒有產生圖片，可能是內容不被接受，請換個描述");
    }
    return new Uint8Array(Buffer.from(image.data, "base64"));
  };
}
