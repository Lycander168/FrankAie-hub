import type { Painter } from "./gemini.ts";
import { type Block, type ImageBudget, shownSize, type ViewedImage } from "./images.ts";
import type { MockupJob, Renderer } from "./render.ts";
import { type LunaTool, text } from "./tools.ts";
import type { GroupStore } from "./types.ts";

const MAX_MOCKUPS = 6; // 一次回覆的時間上限內做得完的量
const MAX_GENERATED = 3;
const MAX_REFERENCES = 4;
const MAX_INSETS = 3;
const MAX_PIXELS = 12_000_000; // 繪圖函式的 CPU 與記憶體上限
const PARALLEL = 3;

const ASPECTS = ["1:1", "4:5", "9:16", "16:9"];
const THEMES = ["dark", "light"];
const AREAS = ["top", "bottom", "left", "right", "full"];
const PICTURES = ["cover", "beside"];
const KINDS = ["cards", "bars", "rows"];

type Input = Record<string, unknown>;

function pick(value: unknown, options: string[], field: string): string {
  if (value === undefined) return options[0];
  if (!options.includes(value as string)) throw new Error(`${field} 必須是 ${options.join(" / ")}`);
  return value as string;
}

const optional = (value: unknown, field: string) => value === undefined || value === "" ? undefined : text(value, field);

function list(value: unknown, field: string): unknown[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new Error(`${field} 必須是陣列`);
  return value;
}

function viewedImage(budget: ImageBudget, n: unknown): ViewedImage {
  const image = budget.viewed[Number(n) - 1];
  if (!image) throw new Error(`這次回覆還沒看過圖${n}，請先打開`);
  return image;
}

const reason = (err: unknown) => err instanceof Error ? err.message : String(err);

async function inBatches<T, R>(items: T[], run: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  for (let i = 0; i < items.length; i += PARALLEL) {
    out.push(...await Promise.all(items.slice(i, i + PARALLEL).map(run)));
  }
  return out;
}

/** 底圖＋文案排成模擬圖；有 painter 時另外提供 AI 生圖。圖片編號與看圖工具共用。 */
export function buildMockupTools(
  store: GroupStore,
  render: Renderer["mockup"],
  budget: ImageBudget,
  results: Map<string, string>,
  painter?: Painter,
): LunaTool[] {
  const make = async (value: unknown): Promise<Block[]> => {
    const m = (value ?? {}) as Input;
    const name = typeof m.name === "string" ? m.name.trim().slice(0, 80) : "";
    try {
      if (!name) throw new Error("name 必須是非空白文字");
      const base = m.image === undefined ? undefined : viewedImage(budget, m.image);
      const insets = list(m.insets, "insets").slice(0, MAX_INSETS).map((n) => viewedImage(budget, n));
      const images = base ? [base, ...insets] : insets;
      const sizes = images.map(({ size }) => {
        if (!size) throw new Error("底圖只支援 JPG 與 PNG");
        if (size.width * size.height > MAX_PIXELS) throw new Error("底圖太大，無法合成");
        return size;
      });
      const callouts = list(m.callouts, "callouts").map((c) => {
        const { at, text: note } = (c ?? {}) as Input;
        if (!base) throw new Error("引線標示需要底圖");
        if (!Array.isArray(at) || at.length !== 2 || !at.every(Number.isFinite)) throw new Error("at 必須是 [x, y]");
        // 模型回傳的是縮圖座標，換算回原圖
        const scale = sizes[0].width / shownSize(sizes[0]).width;
        return { at: at.map((v) => Math.round(v * scale)) as [number, number], text: text(note, "text") };
      });
      const job: MockupJob = {
        aspect: pick(m.aspect, ASPECTS, "aspect"),
        theme: pick(m.theme, THEMES, "theme"),
        textArea: pick(m.text_area, AREAS, "text_area"),
        picture: pick(m.picture, PICTURES, "picture"),
        headline: optional(m.headline, "headline"),
        subhead: optional(m.subhead, "subhead"),
        tags: list(m.tags, "tags").map((t) => text(t, "tags")),
        blocks: list(m.blocks, "blocks").map((b) => {
          const { kind, items } = (b ?? {}) as Input;
          return {
            kind: pick(kind, KINDS, "kind"),
            items: list(items, "items").map((it) => {
              const { label, value: v } = (it ?? {}) as Input;
              return { label: text(label, "label"), value: text(v, "value") };
            }),
          };
        }),
        footnote: optional(m.footnote, "footnote"),
        callouts,
        hasBase: base !== undefined,
        sizes,
        mark: images.some((i) => i.ai) ? "模擬初稿・含 AI 生圖" : "模擬初稿",
      };
      if (!base && !job.headline && job.blocks.length === 0) throw new Error("沒有內容");
      const url = await render(job, images);
      results.set(`模擬 ${name}`, url);
      await store.saveAnnotation(`模擬圖_${name}`, url).catch((err) => console.error("save mockup failed:", err));
      const done: Block = { type: "text", text: `${name}：完成，會附在你的回覆後面。成品如下` };
      if (budget.full) return [{ type: "text", text: `${name}：完成，會附在你的回覆後面` }];
      try {
        const res = await fetch(url, { signal: AbortSignal.timeout(10_000) });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return [done, ...budget.add(`${name}（成品）`, new Uint8Array(await res.arrayBuffer()), images.some((i) => i.ai))];
      } catch (err) {
        console.warn("mockup preview failed:", reason(err));
        return [{ type: "text", text: `${name}：完成，會附在你的回覆後面，但這次沒辦法給你看成品` }];
      }
    } catch (err) {
      return [{ type: "text", text: `${name || "未命名"}：沒有完成，${reason(err)}` }];
    }
  };

  const ITEMS = {
    type: "array",
    items: {
      type: "object",
      properties: { label: { type: "string" }, value: { type: "string" } },
      required: ["label", "value"],
      additionalProperties: false,
    },
  };
  const tools: LunaTool[] = [
    {
      name: "create_mockups",
      description:
        `把底圖和文案排成模擬圖，自動附在你的回覆後面，並把成品給你檢查。中文由程式排，不會有錯字。一次傳入全部要做的圖，最多 ${MAX_MOCKUPS} 張。同一個 name 重做會取代前一版。`,
      inputSchema: {
        type: "object",
        properties: {
          mockups: {
            type: "array",
            items: {
              type: "object",
              properties: {
                name: { type: "string", description: "圖號與名稱，例如 01_主視覺" },
                image: { type: "integer", description: "底圖的「圖N」編號；純圖表就不填" },
                insets: { type: "array", items: { type: "integer" }, description: `下方一排小圖的「圖N」編號，最多 ${MAX_INSETS} 張` },
                aspect: { type: "string", enum: ASPECTS, description: "預設 1:1（1000×1000）" },
                theme: { type: "string", enum: THEMES, description: "dark 白字深底（預設）；light 深字淺底" },
                text_area: { type: "string", enum: AREAS, description: "文字位置，選底圖留白的那一側，預設 top；圖表或規格用 full" },
                picture: {
                  type: "string",
                  enum: PICTURES,
                  description: "cover 底圖滿版、文字疊在上面（預設）；beside 底圖完整放在文字旁邊，產品置中填滿畫面時用這個",
                },
                headline: { type: "string", description: "主標" },
                subhead: { type: "string", description: "副標" },
                tags: { type: "array", items: { type: "string" }, description: "短標籤，例如 25W" },
                blocks: {
                  type: "array",
                  description: "cards 大字數據（value 放大、label 說明）；bars 橫條圖（value 要含數字）；rows 規格表或問答",
                  items: {
                    type: "object",
                    properties: { kind: { type: "string", enum: KINDS }, items: ITEMS },
                    required: ["kind", "items"],
                    additionalProperties: false,
                  },
                },
                callouts: {
                  type: "array",
                  description: "引線標示，只能搭配 text_area 的 top、bottom，或指向沒有文字的那一側",
                  items: {
                    type: "object",
                    properties: {
                      at: { type: "array", items: { type: "integer" }, description: "指向的位置 [x, y]，以底圖顯示尺寸的像素為單位" },
                      text: { type: "string" },
                    },
                    required: ["at", "text"],
                    additionalProperties: false,
                  },
                },
                footnote: { type: "string", description: "小字註記" },
              },
              required: ["name"],
              additionalProperties: false,
            },
          },
        },
        required: ["mockups"],
        additionalProperties: false,
      },
      run: async (input) => {
        const all = list(input.mockups, "mockups");
        if (all.length === 0) throw new Error("mockups 必須是非空陣列");
        const blocks = (await inBatches(all.slice(0, MAX_MOCKUPS), make)).flat();
        if (all.length > MAX_MOCKUPS) {
          blocks.push({ type: "text", text: `一次最多 ${MAX_MOCKUPS} 張，後面 ${all.length - MAX_MOCKUPS} 張沒有做` });
        }
        return blocks;
      },
    },
  ];
  if (!painter) return tools;

  let generated = 0;
  const paint = async (value: unknown): Promise<Block[]> => {
    const g = (value ?? {}) as Input;
    try {
      const name = text(g.name, "name").slice(0, 80);
      const prompt = typeof g.prompt === "string" ? g.prompt.trim().slice(0, 3000) : "";
      if (!prompt) throw new Error("prompt 必須是非空白文字");
      const aspect = pick(g.aspect, ASPECTS, "aspect");
      const references = list(g.references, "references").slice(0, MAX_REFERENCES).map((n) => viewedImage(budget, n));
      if (budget.full) throw new Error("這次回覆的圖片量已達上限");
      if (generated >= MAX_GENERATED) throw new Error(`一次回覆最多生成 ${MAX_GENERATED} 張，請下次再做`);
      generated++;
      if (!await store.reserveAiImage(prompt)) throw new Error("本群組 24 小時內的 AI 生圖次數已用完");
      return budget.add(`AI 生圖_${name}`, await painter(prompt, aspect, references), true);
    } catch (err) {
      return [{ type: "text", text: `沒有生成，${reason(err)}` }];
    }
  };
  tools.push({
    name: "generate_images",
    description:
      `用 AI 生成情境圖或底圖，每張要花錢，一次回覆最多 ${MAX_GENERATED} 張。成品只給你看，會有「圖N」編號，要用 create_mockups 才會傳到群組。`,
    inputSchema: {
      type: "object",
      properties: {
        images: {
          type: "array",
          items: {
            type: "object",
            properties: {
              name: { type: "string" },
              prompt: {
                type: "string",
                description: "用英文具體描述場景、構圖、光線、鏡頭，以及要留白放文字的位置。有產品時寫明外觀必須與參考圖完全一致。不要要求畫文字",
              },
              references: {
                type: "array",
                items: { type: "integer" },
                description: `參考圖的「圖N」編號，最多 ${MAX_REFERENCES} 張；有產品時必填`,
              },
              aspect: { type: "string", enum: ASPECTS, description: "預設 1:1" },
            },
            required: ["name", "prompt", "references"],
            additionalProperties: false,
          },
        },
      },
      required: ["images"],
      additionalProperties: false,
    },
    run: async (input) => {
      const all = list(input.images, "images");
      if (all.length === 0) throw new Error("images 必須是非空陣列");
      return (await inBatches(all, paint)).flat();
    },
  });
  return tools;
}
