export type Platform = "line" | "wecom";

/** 對話的權限等級，由管理員設定。內部看得到公司資料；供應商與客戶是外部。 */
export type Role = "internal" | "supplier" | "customer";

export interface Reply {
  text: string;
  /** 公開圖片網址 */
  images?: string[];
}

/** 兩個平台的訊息統一成這個格式後，後續流程完全共用。 */
export interface Inbound {
  platform: Platform;
  /** 對話 ID；一對一私訊時是對方的使用者 ID */
  groupId: string;
  /** 一對一私訊 */
  direct?: boolean;
  messageId: string;
  senderId: string | undefined;
  text: string;
  /** 是否在叫 LUNA（@、以 Luna 開頭，或私訊裡的文字） */
  addressed: boolean;
  /** 只有 addressed 的訊息，以及未核准的私訊會呼叫 */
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

/** 所有方法都綁定單一群組或私訊，模型無法指定其他對話。 */
export interface GroupStore {
  /** 首次見到的群組或私訊會登記為未核准；未核准時回傳 null */
  access(): Promise<Role | null>;
  /** 還沒有名稱時才填，不覆蓋管理員填的 */
  fillLabel(label: string): Promise<void>;
  /** 存入訊息；重複的 messageId 回傳 false */
  saveMessage(messageId: string, sender: string, content: string, isLuna: boolean): Promise<boolean>;
  deleteMessage(messageId: string): Promise<void>;
  history(limit: number): Promise<ChatLine[]>;
  repliesInLastHour(): Promise<number>;
  createTask(task: Omit<Task, "id" | "status">, createdBy: string): Promise<Task>;
  listTasks(includeClosed: boolean): Promise<Task[]>;
  updateTask(id: number, patch: TaskPatch): Promise<Task | null>;
  /** 只回傳開放給這個等級的公司資料 */
  knowledge(role: Role): Promise<{ topic: string; content: string }[]>;
  saveAnnotation(name: string, url: string): Promise<void>;
  /** 舊到新 */
  listAnnotations(): Promise<Annotation[]>;
  /** 記一次 AI 生圖；本群組 24 小時內已達上限時回傳 false */
  reserveAiImage(prompt: string): Promise<boolean>;
  /** 本群組開放讀取的公司 Dropbox 資料夾，預設沒有 */
  dropboxFolders(): Promise<string[]>;
  /** 這個對話成功開過檔案的密碼，新到舊 */
  filePasswords(): Promise<string[]>;
  saveFilePassword(password: string): Promise<void>;
  purgeExpired(): Promise<void>;
}

export type OpenStore = (platform: Platform, groupId: string) => GroupStore;
