import type { Annotate, Mark } from "./annotate.ts";
import { type DropboxListing, openDropbox } from "./dropbox.ts";
import { type Block, ImageBudget, MAX_IMAGE_BYTES, MAX_IMAGES, shownSize } from "./images.ts";
import { TASK_STATUSES } from "./types.ts";
import type { GroupStore, TaskPatch, TaskStatus } from "./types.ts";

export interface LunaTool {
  name: string;
  description: string;
  inputSchema: {
    type: "object";
    properties: Record<string, unknown>;
    required: string[];
    additionalProperties: false;
  };
  run: (input: Record<string, unknown>) => Promise<string | Block[]>;
}

const TITLE = { type: "string", description: "具體可執行的任務內容" };
const ASSIGNEE = { type: "string", description: "負責人姓名" };
const DUE = { type: "string", description: "截止日 YYYY-MM-DD" };

function text(value: unknown, field: string): string {
  if (typeof value !== "string" || !value.trim()) throw new Error(`${field} 必須是非空白文字`);
  return value.trim().slice(0, 500);
}

function date(value: unknown): string {
  const s = text(value, "due_date");
  const parsed = new Date(`${s}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== s) {
    throw new Error("due_date 必須是有效的 YYYY-MM-DD 日期");
  }
  return s;
}

function status(value: unknown): TaskStatus {
  if (!TASK_STATUSES.includes(value as TaskStatus)) {
    throw new Error(`status 必須是 ${TASK_STATUSES.join(" / ")}`);
  }
  return value as TaskStatus;
}

const MAX_LISTED = 300;

function integers(value: unknown, field: string): number[] {
  if (!Array.isArray(value) || value.length === 0 || !value.every(Number.isInteger)) {
    throw new Error(`${field} 必須是整數陣列`);
  }
  return [...new Set(value)].slice(0, MAX_IMAGES);
}

export interface ImageSource {
  /** 本群組近期圖片訊息的 ID，只有這些可以看 */
  ids: string[];
  fetch: (messageId: string) => Promise<Uint8Array>;
}

export interface Annotations {
  render: Annotate;
  /** 圖片編號 → 標註圖網址，回覆時一併送出 */
  results: Map<number, string>;
}

const MAX_MARKS = 20;
const MAX_ANNOTATE_PIXELS = 12_000_000; // 繪圖函式的 CPU 與記憶體上限
const PARALLEL_RENDERS = 3;

function parseMark(value: unknown): Mark {
  const { box, text: note, kind } = (value ?? {}) as Record<string, unknown>;
  if (!Array.isArray(box) || box.length !== 4 || !box.every((n) => Number.isFinite(n))) {
    throw new Error("box 必須是 4 個數字 [左, 上, 右, 下]");
  }
  if (kind !== "fix" && kind !== "confirm") throw new Error("kind 必須是 fix 或 confirm");
  return { box: box as Mark["box"], text: text(note, "text").slice(0, 200), kind };
}

function annotateTool(budget: ImageBudget, { render, results }: Annotations): LunaTool {
  const annotateOne = async (value: unknown): Promise<string> => {
    const { image: n, marks } = (value ?? {}) as Record<string, unknown>;
    try {
      const viewed = budget.viewed[Number(n) - 1];
      if (!viewed) throw new Error("這次回覆還沒看過這張圖，請先打開");
      const { name, bytes, mediaType, size } = viewed;
      if (!size) throw new Error("只能標註 JPG 與 PNG");
      if (size.width * size.height > MAX_ANNOTATE_PIXELS) throw new Error("圖片太大，無法標註");
      if (!Array.isArray(marks) || marks.length === 0) throw new Error("marks 必須是非空陣列");
      // 模型回傳的是縮圖座標，換算回原圖
      const scale = size.width / shownSize(size).width;
      const parsed = marks.slice(0, MAX_MARKS).map(parseMark)
        .map((m) => ({ ...m, box: m.box.map((v) => Math.round(v * scale)) as Mark["box"] }));
      const title = name.split("/").at(-1)!;
      results.set(Number(n), await render({ title, ...size, marks: parsed }, bytes, mediaType));
      return `圖${n}：標註完成，會附在你的回覆後面`;
    } catch (err) {
      return `圖${n}：標註失敗，${err instanceof Error ? err.message : err}`;
    }
  };

  return {
    name: "annotate_images",
    description:
      "把校稿意見畫到圖上，產生標註圖並自動附在你的回覆後面。只能標這次回覆已經打開的圖。一次把所有要標的圖都傳進來，沒問題的圖不用標。",
    inputSchema: {
      type: "object",
      properties: {
        images: {
          type: "array",
          items: {
            type: "object",
            properties: {
              image: { type: "integer", description: "打開圖片時顯示的「圖N」編號" },
              marks: {
                type: "array",
                items: {
                  type: "object",
                  properties: {
                    box: {
                      type: "array",
                      items: { type: "integer" },
                      description: "問題文字的範圍 [左, 上, 右, 下]，以該圖顯示尺寸的像素為單位，貼齊文字",
                    },
                    text: { type: "string", description: "寫在圖下方的意見，例如：「80Gbs」→「80Gbps」" },
                    kind: { type: "string", enum: ["fix", "confirm"], description: "fix 直接改；confirm 先確認再改" },
                  },
                  required: ["box", "text", "kind"],
                  additionalProperties: false,
                },
              },
            },
            required: ["image", "marks"],
            additionalProperties: false,
          },
        },
      },
      required: ["images"],
      additionalProperties: false,
    },
    run: async (input) => {
      if (!Array.isArray(input.images) || input.images.length === 0) throw new Error("images 必須是非空陣列");
      const jobs = input.images.slice(0, MAX_IMAGES);
      const lines: string[] = [];
      for (let i = 0; i < jobs.length; i += PARALLEL_RENDERS) {
        lines.push(...await Promise.all(jobs.slice(i, i + PARALLEL_RENDERS).map(annotateOne)));
      }
      return lines.join("\n");
    },
  };
}

/** 看圖工具。每次回覆建立一組，圖片額度與已下載的 Dropbox 資料夾只在這次回覆內共用。 */
export function buildImageTools(chat: ImageSource | undefined, annotations?: Annotations): LunaTool[] {
  const budget = new ImageBudget();
  const folders = new Map<string, Promise<DropboxListing>>();
  const open = (raw: unknown) => {
    const url = text(raw, "url");
    if (!folders.has(url)) {
      folders.set(url, openDropbox(url).catch((err) => {
        console.warn("Dropbox failed:", String(err));
        throw err;
      }));
    }
    return folders.get(url)!;
  };
  const URL_FIELD = { type: "string", description: "對話中出現的完整 Dropbox 分享連結，包含 rlkey" };

  const tools: LunaTool[] = [
    {
      name: "list_dropbox_images",
      description: "列出 Dropbox 公開分享連結裡的圖片，每張有編號、修改日期與大小。看圖前先用這個選圖。",
      inputSchema: { type: "object", properties: { url: URL_FIELD }, required: ["url"], additionalProperties: false },
      run: async (input) => {
        const { images, otherFiles } = await open(input.url);
        const lines = images.slice(0, MAX_LISTED).map((f, i) =>
          `${i + 1}. ${f.name}（${f.modified} ${Math.ceil(f.size / 1000)} KB）`
        );
        const hidden = images.length - lines.length;
        return [
          `共 ${images.length} 張圖片，另有 ${otherFiles} 個非圖片檔案無法讀取。`,
          ...lines,
          ...(hidden > 0 ? [`還有 ${hidden} 張未列出，請對方改貼子資料夾連結。`] : []),
        ].join("\n");
      },
    },
    {
      name: "view_dropbox_images",
      description: `看 Dropbox 連結裡的圖片。每次回覆最多看 ${MAX_IMAGES} 張，請挑真正需要的。`,
      inputSchema: {
        type: "object",
        properties: {
          url: URL_FIELD,
          numbers: { type: "array", items: { type: "integer" }, description: "list_dropbox_images 給的編號" },
        },
        required: ["url", "numbers"],
        additionalProperties: false,
      },
      run: async (input) => {
        const numbers = integers(input.numbers, "numbers");
        const { images } = await open(input.url);
        return numbers.flatMap((n): Block[] => {
          const image = images[n - 1];
          if (!image) return [{ type: "text", text: `沒有編號 ${n} 的圖片` }];
          if (image.size > MAX_IMAGE_BYTES) {
            return [{ type: "text", text: `${image.name}：沒有讀取，檔案超過 7 MB` }];
          }
          return budget.add(image.name, image.read());
        });
      },
    },
  ];
  if (annotations) tools.push(annotateTool(budget, annotations));
  if (!chat || chat.ids.length === 0) return tools;

  tools.push({
    name: "view_chat_images",
    description: `看群組對話裡的圖片，用對話紀錄中的 image_id 指定。每次回覆最多看 ${MAX_IMAGES} 張。`,
    inputSchema: {
      type: "object",
      properties: { image_ids: { type: "array", items: { type: "string" } } },
      required: ["image_ids"],
      additionalProperties: false,
    },
    run: async (input) => {
      if (!Array.isArray(input.image_ids) || input.image_ids.length === 0) {
        throw new Error("image_ids 必須是非空陣列");
      }
      const blocks: Block[] = [];
      for (const id of new Set(input.image_ids)) {
        if (!chat.ids.includes(id)) {
          blocks.push({ type: "text", text: `本群組近期對話沒有圖片 ${id}` });
        } else if (budget.full) {
          blocks.push({ type: "text", text: `圖片 ${id}：沒有讀取，這次回覆的圖片量已達上限` });
        } else {
          try {
            blocks.push(...budget.add(`圖片 ${id}`, await chat.fetch(id)));
          } catch (err) {
            blocks.push({ type: "text", text: `圖片 ${id}：${err instanceof Error ? err.message : err}` });
          }
        }
      }
      return blocks;
    },
  });
  return tools;
}

/** 丟出的錯誤會由 tool runner 轉成 is_error 結果，讓模型自行修正或如實回報。 */
export function buildTools(store: GroupStore, requester: string): LunaTool[] {
  return [
    {
      name: "create_task",
      description: "在本群組建立一筆任務。負責人或截止日沒人講清楚就不要填，並在回覆中追問。",
      inputSchema: {
        type: "object",
        properties: { title: TITLE, assignee: ASSIGNEE, due_date: DUE },
        required: ["title"],
        additionalProperties: false,
      },
      run: async (input) =>
        JSON.stringify(
          await store.createTask({
            title: text(input.title, "title"),
            assignee: input.assignee === undefined ? null : text(input.assignee, "assignee"),
            due_date: input.due_date === undefined ? null : date(input.due_date),
          }, requester),
        ),
    },
    {
      name: "list_tasks",
      description: "列出本群組的任務，依截止日排序。預設只列未完成的。",
      inputSchema: {
        type: "object",
        properties: { include_closed: { type: "boolean", description: "是否包含已完成與已取消" } },
        required: [],
        additionalProperties: false,
      },
      run: async (input) => JSON.stringify(await store.listTasks(input.include_closed === true)),
    },
    {
      name: "update_task",
      description: "更新本群組某筆任務，只填要改的欄位。不知道編號時先用 list_tasks 查。",
      inputSchema: {
        type: "object",
        properties: {
          id: { type: "integer", description: "任務編號" },
          title: TITLE,
          assignee: ASSIGNEE,
          due_date: DUE,
          status: { type: "string", enum: [...TASK_STATUSES] },
        },
        required: ["id"],
        additionalProperties: false,
      },
      run: async (input) => {
        if (!Number.isInteger(input.id)) throw new Error("id 必須是整數");
        const patch: TaskPatch = {};
        if (input.title !== undefined) patch.title = text(input.title, "title");
        if (input.assignee !== undefined) patch.assignee = text(input.assignee, "assignee");
        if (input.due_date !== undefined) patch.due_date = date(input.due_date);
        if (input.status !== undefined) patch.status = status(input.status);
        if (Object.keys(patch).length === 0) throw new Error("沒有要更新的欄位");
        const task = await store.updateTask(input.id as number, patch);
        if (!task) throw new Error(`本群組沒有任務 #${input.id}`);
        return JSON.stringify(task);
      },
    },
  ];
}
