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
  run: (input: Record<string, unknown>) => Promise<string>;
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
