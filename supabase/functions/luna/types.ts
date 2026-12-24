export type Platform = "line" | "wecom";

export interface Reply {
  text: string;
  /** 公開圖片網址 */
  images?: string[];
}

/** 兩個平台的訊息統一成這個格式後，後續流程完全共用。 */
export interface Inbound {
  platform: Platform;
  groupId: string;
  messageId: string;
  senderId: string | undefined;
  text: string;
  /** 是否在叫 LUNA（@ 或以 Luna 開頭） */
  addressed: boolean;
  /** 只有 addressed 的訊息會呼叫 */
  reply: (reply: Reply) => Promise<void>;
  /** 查顯示名稱；查不到時丟錯或回 undefined 皆可 */
  senderName: () => Promise<string | undefined>;
  /** 引用回覆的那則訊息 */
  quotedId?: string;
  /** 下載群組內某則圖片訊息；平台不支援時沒有這個方法 */
  fetchImage?: (messageId: string) => Promise<Uint8Array>;
}

/** 圖片訊息存成這段文字，圖檔本身不落地，需要時才向平台下載。 */
export const IMAGE_MARK = "[圖片]";

export interface ChatLine {
  id: string;
  sender: string;
  isLuna: boolean;
  content: string;
  createdAt: string;
}

export const TASK_STATUSES = ["todo", "doing", "done", "cancelled"] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

export interface Task {
  id: number;
  title: string;
  assignee: string | null;
  due_date: string | null;
  status: TaskStatus;
}

export type TaskPatch = Partial<Omit<Task, "id">>;

/** 產生過的標註圖與模擬圖 */
export interface Annotation {
  id: number;
  name: string;
  url: string;
  created_at: string;
}

/** 所有方法都綁定單一群組，模型無法指定其他群組。 */
export interface GroupStore {
  /** 首次見到的群組會登記為未核准 */
  isApproved(): Promise<boolean>;
  /** 存入訊息；重複的 messageId 回傳 false */
  saveMessage(messageId: string, sender: string, content: string, isLuna: boolean): Promise<boolean>;
  deleteMessage(messageId: string): Promise<void>;
  history(limit: number): Promise<ChatLine[]>;
  repliesInLastHour(): Promise<number>;
  createTask(task: Omit<Task, "id" | "status">, createdBy: string): Promise<Task>;
  listTasks(includeClosed: boolean): Promise<Task[]>;
  updateTask(id: number, patch: TaskPatch): Promise<Task | null>;
  knowledge(): Promise<{ topic: string; content: string }[]>;
  saveAnnotation(name: string, url: string): Promise<void>;
  /** 舊到新 */
  listAnnotations(): Promise<Annotation[]>;
  /** 記一次 AI 生圖；本群組 24 小時內已達上限時回傳 false */
  reserveAiImage(prompt: string): Promise<boolean>;
  /** 本群組開放讀取的公司 Dropbox 資料夾，預設沒有 */
  dropboxFolders(): Promise<string[]>;
  purgeExpired(): Promise<void>;
}

export type OpenStore = (platform: Platform, groupId: string) => GroupStore;
