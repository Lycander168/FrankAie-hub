import { type DropboxListing, openDropbox } from "./dropbox.ts";
import { type Block, ImageBudget, MAX_IMAGE_BYTES, MAX_IMAGES } from "./images.ts";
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

/** 看圖工具。每次回覆建立一組，圖片額度與已下載的 Dropbox 資料夾只在這次回覆內共用。 */
export function buildImageTools(chat: ImageSource | undefined): LunaTool[] {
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
