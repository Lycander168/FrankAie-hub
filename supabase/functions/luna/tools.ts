import { type DropboxAccount, type DropboxFile, type DropboxFolder, type Listing, MAX_FILE_BYTES, WHOLE_ACCOUNT } from "./account.ts";
import { type DropboxListing, openDropbox, parseDropboxUrl } from "./dropbox.ts";
import { type Block, ImageBudget, MAX_IMAGE_BYTES, MAX_IMAGES, MAX_PDF_PAGES, shownSize } from "./images.ts";
import { clock } from "./prompt.ts";
import { pdfReader } from "./pdf.ts";
import type { Mark, Renderer } from "./render.ts";
import { bytesSource } from "./slim.ts";
import { mapLimit, noSheets, type SheetService } from "./spreadsheet.ts";
import { TASK_STATUSES } from "./types.ts";
import { type Aggregate, type AggregateSpec, type Barcodes, BLANK, type SheetRequest } from "../luna-sheets/types.ts";
import type { GroupStore, TaskPatch, TaskStatus } from "./types.ts";
import { type PasswordStore, withPassword } from "./unlock.ts";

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

export function text(value: unknown, field: string): string {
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
const PDF_LIMITS = `大檔也可以，每次回覆合計最多 ${MAX_PDF_PAGES} 頁。一般頁面直接看；版面很大或小字看不清時，用 zoom_page 切格放大再看一次。`;
const ZOOM_PAGE = { type: "integer", description: "只看這一頁，切成最多 20 格放大（每格算一頁）。填了就不看 first_page" };
const FIRST_PAGE = { type: "integer", description: "從第幾頁開始，預設 1。上次沒讀完時填下一頁" };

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
  render: Renderer["annotate"];
  /** 記下來，之後才能整理成 PDF */
  save: GroupStore["saveAnnotation"];
  /** 要附在回覆後面的圖，重做同一張會取代前一版 */
  results: Map<string, string>;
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

function annotateTool(budget: ImageBudget, { render, save, results }: Annotations): LunaTool {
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
      const url = await render({ title, ...size, marks: parsed }, bytes, mediaType);
      results.set(`標註 ${n}`, url);
      await save(title, url).catch((err) => console.error("save annotation failed:", err));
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
export function buildImageTools(
  chat: ImageSource | undefined,
  annotations?: Annotations,
  budget = new ImageBudget(),
  readPdf = pdfReader(budget),
): LunaTool[] {
  // 依序下載，而且只保留最近一個資料夾：兩個同時放會超過函式記憶體
  let opened: { url: string; listing: DropboxListing } | undefined;
  const failed = new Map<string, unknown>();
  let queue: Promise<unknown> = Promise.resolve();
  const open = (raw: unknown): Promise<DropboxListing> => {
    const { url } = parseDropboxUrl(text(raw, "url"));
    const job = queue.then(async () => {
      if (failed.has(url)) throw failed.get(url);
      if (opened?.url === url) return opened.listing;
      opened = undefined;
      try {
        const listing = await openDropbox(url);
        opened = { url, listing };
        return listing;
      } catch (err) {
        console.warn("Dropbox failed:", String(err));
        failed.set(url, err);
        throw err;
      }
    });
    queue = job.catch(() => {});
    return job;
  };
  const URL_FIELD = { type: "string", description: "對話中出現的完整 Dropbox 分享連結，包含 rlkey" };

  const tools: LunaTool[] = [
    {
      name: "list_dropbox_images",
      description: "列出 Dropbox 公開分享連結裡的圖片與 PDF，每個有編號、修改日期與大小。打開前先用這個選檔案。",
      inputSchema: { type: "object", properties: { url: URL_FIELD }, required: ["url"], additionalProperties: false },
      run: async (input) => {
        const { files, otherFiles } = await open(input.url);
        const lines = files.slice(0, MAX_LISTED).map((f, i) =>
          `${i + 1}. ${f.name}（${f.modified} ${Math.ceil(f.size / 1000)} KB）`
        );
        const hidden = files.length - lines.length;
        return [
          `共 ${files.length} 個圖片與 PDF，另有 ${otherFiles} 個其他檔案無法讀取。`,
          ...lines,
          ...(hidden > 0 ? [`還有 ${hidden} 個未列出，請對方改貼子資料夾連結。`] : []),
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
        const { files } = await open(input.url);
        return numbers.flatMap((n): Block[] => {
          const image = files[n - 1];
          if (!image) return [{ type: "text", text: `沒有編號 ${n} 的檔案` }];
          if (/\.pdf$/i.test(image.name)) return [{ type: "text", text: `${image.name}：這是 PDF，請用 read_dropbox_pdf` }];
          if (image.size > MAX_IMAGE_BYTES) {
            return [{ type: "text", text: `${image.name}：沒有讀取，檔案超過 7 MB` }];
          }
          return budget.add(image.name, image.read());
        });
      },
    },
    {
      name: "read_dropbox_pdf",
      description:
        `看 Dropbox 連結裡的一份 PDF，版面和文字都看得到。${PDF_LIMITS}`,
      inputSchema: {
        type: "object",
        properties: {
          url: URL_FIELD,
          number: { type: "integer", description: "list_dropbox_images 給的編號" },
          first_page: FIRST_PAGE,
          zoom_page: ZOOM_PAGE,
        },
        required: ["url", "number"],
        additionalProperties: false,
      },
      run: async (input) => {
        const file = (await open(input.url)).files[Number(input.number) - 1];
        if (!file) throw new Error(`沒有編號 ${input.number} 的檔案`);
        return readPdf(file.name, file.source ?? bytesSource(file.read()), { firstPage: input.first_page, zoomPage: input.zoom_page });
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

const MAX_PDF_IMAGES = 40;

/** 產生的 PDF 會以「標題＋連結」放進 results，由回覆附上。 */
export function buildPdfTools(store: GroupStore, render: Renderer["pdf"], results: string[]): LunaTool[] {
  return [
    {
      name: "list_annotated_images",
      description: "列出本群組近 30 天產生的標註圖與模擬圖，含這次回覆剛做好的，舊到新，每張有編號、檔名與產生時間。",
      inputSchema: { type: "object", properties: {}, required: [], additionalProperties: false },
      run: async () => {
        const rows = await store.listAnnotations();
        if (rows.length === 0) return "本群組沒有標註圖或模擬圖";
        return rows.map((r) => `${r.id}. ${r.name}（${clock(new Date(r.created_at))}）`).join("\n");
      },
    },
    {
      name: "create_pdf",
      description:
        `產生一份 PDF：前面是文字稿，後面每頁一張標註圖或模擬圖。連結會自動附在你的回覆前面。最多 ${MAX_PDF_IMAGES} 張圖。`,
      inputSchema: {
        type: "object",
        properties: {
          title: { type: "string", description: "文件標題" },
          sections: {
            type: "array",
            description: "文字稿，依序排列",
            items: {
              type: "object",
              properties: {
                heading: { type: "string", description: "小標題" },
                lines: { type: "array", items: { type: "string" }, description: "每項一行，純文字，不加項目符號" },
              },
              required: ["heading", "lines"],
              additionalProperties: false,
            },
          },
          image_ids: {
            type: "array",
            items: { type: "integer" },
            description: "list_annotated_images 給的編號，依此順序排頁；不放圖就給空陣列",
          },
        },
        required: ["title", "sections", "image_ids"],
        additionalProperties: false,
      },
      run: async (input) => {
        const title = text(input.title, "title").slice(0, 100);
        if (!Array.isArray(input.sections)) throw new Error("sections 必須是陣列");
        const sections = input.sections.map((s) => {
          if (!Array.isArray(s?.lines) || !s.lines.every((l: unknown) => typeof l === "string")) {
            throw new Error("lines 必須是文字陣列");
          }
          return { heading: text(s.heading, "heading"), lines: s.lines.filter((l: string) => l.trim()) };
        });
        const ids = Array.isArray(input.image_ids) ? [...new Set(input.image_ids)] : [];
        if (sections.length === 0 && ids.length === 0) throw new Error("PDF 沒有內容");
        if (ids.length > MAX_PDF_IMAGES) throw new Error(`一份 PDF 最多 ${MAX_PDF_IMAGES} 張圖，請分成多份`);
        const rows = ids.length > 0 ? await store.listAnnotations() : [];
        const images = ids.map((id) => {
          const row = rows.find((r) => r.id === id);
          if (!row) throw new Error(`本群組沒有編號 ${id} 的圖`);
          return row.url;
        });
        const url = await render({ title, date: clock(new Date()).slice(0, 10), sections, images });
        // LINE 內建瀏覽器開 PDF 不穩定，這個參數會改用手機預設瀏覽器
        results.push(`${title}（PDF）\n${url}?openExternalBrowser=1`);
        return `PDF 已產生，含 ${sections.length} 節文字、${images.length} 張圖`;
      },
    },
  ];
}

const MAX_FOUND = 100;

function fileQuery(input: Record<string, unknown>): { kind: DropboxFile["kind"]; words: string[] } {
  if (input.type !== "sheet" && input.type !== "image" && input.type !== "pdf") {
    throw new Error("type 必須是 sheet、image 或 pdf");
  }
  return { kind: input.type, words: Array.isArray(input.keywords) ? input.keywords.map((w) => String(w).toLowerCase()) : [] };
}

/** 整個帳號檔案太多，無法全部列出來比對，改用 Dropbox 搜尋與逐層瀏覽。 */
function wholeAccountFinders(dropbox: DropboxAccount, fileLines: (files: DropboxFile[]) => string[]): LunaTool[] {
  const dirs: DropboxFolder[] = [];
  const report = ({ files, folders, complete }: Listing) => [
    `資料夾 ${folders.length} 個`,
    ...folders.slice(0, MAX_FOUND).map((f) => {
      let n = dirs.findIndex((d) => d.id === f.id) + 1;
      if (!n) n = dirs.push(f);
      return `資料夾${n}. ${f.path}`;
    }),
    ...(folders.length > MAX_FOUND ? [`只列出前 ${MAX_FOUND} 個資料夾`] : []),
    `檔案 ${files.length} 個`,
    ...fileLines(files),
    ...(complete ? [] : ["結果太多，沒有全部列出"]),
  ].join("\n");

  return [
    {
      name: "find_dropbox_files",
      description:
        "在整個公司 Dropbox 搜尋檔名與資料夾名稱，新到舊。type 選 sheet（Excel、CSV）、image（JPG、PNG、WebP）或 pdf。只比對名稱，不含上層資料夾；找不到就減少關鍵字，或用 open_dropbox_folder 逐層找。",
      inputSchema: {
        type: "object",
        properties: {
          type: { type: "string", enum: ["sheet", "image", "pdf"] },
          keywords: { type: "array", items: { type: "string" }, description: "至少一個，例如 [\"銷售報表\"]" },
        },
        required: ["type", "keywords"],
        additionalProperties: false,
      },
      run: async (input) => {
        const { kind, words } = fileQuery(input);
        const query = words.join(" ").trim();
        if (!query) throw new Error("請給關鍵字，或用 open_dropbox_folder 瀏覽");
        return report(await dropbox.search(query, kind));
      },
    },
    {
      name: "open_dropbox_folder",
      description: "看公司 Dropbox 某個資料夾裡的子資料夾、試算表、圖片與 PDF。folder 填資料夾編號，不填就是最上層。",
      inputSchema: {
        type: "object",
        properties: {
          folder: { type: "integer", description: "前面結果給的資料夾編號" },
          keywords: { type: "array", items: { type: "string" }, description: "只列名稱含全部關鍵字的項目，內容太多時使用" },
        },
        required: [],
        additionalProperties: false,
      },
      run: async (input) => {
        const dir = dirs[Number(input.folder) - 1];
        if (input.folder !== undefined && !dir) throw new Error("沒有這個資料夾編號");
        const words = Array.isArray(input.keywords) ? input.keywords.map((w) => String(w).toLowerCase()) : [];
        const match = ({ path }: { path: string }) => {
          const name = path.split("/").at(-1)!.toLowerCase();
          return words.every((w) => name.includes(w));
        };
        const { files, folders, complete } = await dropbox.browse(dir?.id);
        return report({ files: files.filter(match), folders: folders.filter(match), complete });
      },
    },
  ];
}

/** 讀公司 Dropbox 的試算表、圖片與 PDF。只能開啟本群組開放資料夾裡的檔案，編號只在這次回覆內有效。 */
export function buildFileTools(
  dropbox: DropboxAccount,
  folders: string[],
  budget: ImageBudget,
  passwords: PasswordStore = { filePasswords: () => Promise.resolve([]), saveFilePassword: () => Promise.resolve() },
  readPdf = pdfReader(budget),
  sheets: SheetService = noSheets,
  links: string[] = [],
): LunaTool[] {
  let listing: ReturnType<DropboxAccount["list"]> | undefined;
  const numbered: DropboxFile[] = [];
  const opened = new Map<number, Promise<Uint8Array>>();
  const open = (n: number) => {
    let bytes = opened.get(n);
    if (!bytes) {
      opened.set(n, bytes = dropbox.download(numbered[n - 1].id));
      bytes.catch(() => opened.delete(n)); // 下載失敗可以再試
    }
    return bytes;
  };
  const compute = async (n: number, password: unknown, request: SheetRequest): Promise<string> => {
    const file = numbered[n - 1];
    if (!file) throw new Error("沒有這個檔案編號，請先用 find_dropbox_files");
    if (file.kind !== "sheet") throw new Error(file.kind === "pdf" ? "這是 PDF，請用 read_company_pdf" : "這是圖片，請用 view_company_images");
    if (file.size > MAX_FILE_BYTES) throw new Error("檔案超過 5 MB，無法讀取");
    const bytes = await open(n);
    return await withPassword(bytes, password === undefined ? undefined : String(password), passwords, (unlockWith) =>
      sheets.run(bytes, file.path, request, unlockWith));
  };
  const FILE = { type: "integer", description: "找檔案時給的檔案編號" };
  const PASSWORD = {
    type: "string",
    description: "檔案的開啟密碼，照同事在對話裡給的填。之前開過的檔案會自動套用，不用填。不要自己猜",
  };
  const SHEET = { type: "string", description: "工作表名稱，不填就是第一個" };
  const COLUMN = { type: "string", description: "欄位代號，例如 J" };

  const fileLines = (found: DropboxFile[]) => [
    ...found.slice(0, MAX_FOUND).map((f) => {
      let n = numbered.findIndex((x) => x.id === f.id) + 1;
      if (!n) n = numbered.push(f);
      return `${n}. ${f.path}（${f.modified} ${Math.ceil(f.size / 1000)} KB）`;
    }),
    ...(found.length > MAX_FOUND ? [`只列出前 ${MAX_FOUND} 個，請加關鍵字`] : []),
  ];

  const finders: LunaTool[] = folders.includes(WHOLE_ACCOUNT) ? wholeAccountFinders(dropbox, fileLines) : [
    {
      name: "find_dropbox_files",
      description: "找公司 Dropbox 裡本群組可讀的檔案，新到舊。type 選 sheet（Excel、CSV）、image（JPG、PNG、WebP）或 pdf。關鍵字比對資料夾與檔名，全部符合才列出；找不到就減少關鍵字。",
      inputSchema: {
        type: "object",
        properties: {
          type: { type: "string", enum: ["sheet", "image", "pdf"] },
          keywords: { type: "array", items: { type: "string" }, description: "例如 [\"202611\"]；空陣列列出全部" },
        },
        required: ["type", "keywords"],
        additionalProperties: false,
      },
      run: async (input) => {
        const { kind, words } = fileQuery(input);
        listing ??= dropbox.list(folders);
        const { files, complete } = await listing.catch((err) => {
          listing = undefined;
          throw err;
        });
        const found = files.filter((f) => f.kind === kind && words.every((w) => f.path.toLowerCase().includes(w)));
        return [
          `找到 ${found.length} 個檔案`,
          ...fileLines(found),
          ...(complete ? [] : ["資料夾太大，沒有全部找完"]),
        ].join("\n");
      },
    },
  ];

  return [
    ...finders,
    {
      name: "view_company_images",
      description:
        `看公司 Dropbox 裡的圖片，用 find_dropbox_files 給的檔案編號指定。每次回覆最多看 ${MAX_IMAGES} 張，大圖會自動縮小。`,
      inputSchema: {
        type: "object",
        properties: { files: { type: "array", items: { type: "integer" } } },
        required: ["files"],
        additionalProperties: false,
      },
      run: async (input) => {
        const blocks: Block[] = [];
        for (const n of integers(input.files, "files")) {
          const file = numbered[n - 1];
          const problem = !file ? "沒有這個檔案編號" : file.kind !== "image" ? "不是圖片" : budget.full ? "這次回覆的圖片量已達上限" : "";
          if (problem) {
            blocks.push({ type: "text", text: `檔案 ${n}：${problem}` });
            continue;
          }
          try {
            blocks.push(...budget.add(file.path, await dropbox.thumbnail(file)));
          } catch (err) {
            blocks.push({ type: "text", text: `${file.path}：${err instanceof Error ? err.message : err}` });
          }
        }
        return blocks;
      },
    },
    {
      name: "read_company_pdf",
      description:
        `看公司 Dropbox 裡的一份 PDF，版面和文字都看得到，用找檔案時給的編號指定。${PDF_LIMITS}`,
      inputSchema: {
        type: "object",
        properties: { file: FILE, first_page: FIRST_PAGE, zoom_page: ZOOM_PAGE },
        required: ["file"],
        additionalProperties: false,
      },
      run: async (input) => {
        const file = numbered[Number(input.file) - 1];
        if (!file) throw new Error("沒有這個檔案編號，請先用 find_dropbox_files");
        if (file.kind !== "pdf") throw new Error("這不是 PDF");
        return readPdf(file.path, dropbox.source(file), { firstPage: input.first_page, zoomPage: input.zoom_page });
      },
    },
    {
      name: "read_spreadsheet",
      description: "讀試算表內容，每次最多 100 列，會標出列號與欄位代號。買家個資已自動隱藏。要加總請用 sum_spreadsheet，不用讀完每一列。",
      inputSchema: {
        type: "object",
        properties: { file: FILE, password: PASSWORD, sheet: SHEET, start_row: { type: "integer", description: "從第幾列開始，預設 1" } },
        required: ["file"],
        additionalProperties: false,
      },
      run: async (input) => {
        const start = Number.isInteger(input.start_row) ? input.start_row as number : 1;
        return await compute(Number(input.file), input.password, { op: "read", sheet: sheetName(input.sheet), start });
      },
    },
    {
      name: "sum_spreadsheet",
      description: "由程式加總試算表的欄位並計算筆數，可依另一欄分組。所有合計、筆數都用這個算，不要自己心算。",
      inputSchema: {
        type: "object",
        properties: {
          file: FILE,
          password: PASSWORD,
          sheet: SHEET,
          header_row: { type: "integer", description: "標題列的列號，從下一列開始計算" },
          columns: { type: "array", items: COLUMN, description: "要加總的欄位代號" },
          group_by: { ...COLUMN, description: "分組欄位代號，不分組就不填" },
        },
        required: ["file", "header_row", "columns"],
        additionalProperties: false,
      },
      run: async (input) => {
        if (!Number.isInteger(input.header_row)) throw new Error("header_row 必須是整數");
        if (!Array.isArray(input.columns) || input.columns.length === 0) throw new Error("columns 必須是非空陣列");
        return await compute(Number(input.file), input.password, {
          op: "sum",
          sheet: sheetName(input.sheet),
          headerRow: input.header_row as number,
          columns: input.columns.map((c) => String(c).toUpperCase()),
          groupBy: input.group_by === undefined ? undefined : String(input.group_by).toUpperCase(),
        });
      },
    },
    {
      name: "create_excel_report",
      description:
        "把一或多個試算表依欄位彙總成一份 Excel，程式計算，不用先逐檔加總。內容是每個數值一張交叉表（列欄位 × 月份、含合計公式），加一張彙總資料。下載連結會自動附在回覆前面。欄位用標題文字指定，先用 read_spreadsheet 看過其中一個檔案的標題列再填。各檔欄位要相同；期間重疊的檔案可以一起放，用 unique_by 排除重複。結果會列出每個檔案涵蓋的月份、只有標題列的空檔和讀不到的檔案，不用先逐檔打開檢查。",
      inputSchema: {
        type: "object",
        properties: {
          title: { type: "string", description: "報表名稱，也是檔名" },
          files: { type: "array", items: { type: "integer" }, description: `來源檔案編號，最多 ${MAX_REPORT_FILES} 個` },
          password: PASSWORD,
          row_fields: { type: "array", items: { type: "string" }, description: "交叉表的列，例如 [\"商品名稱\",\"商品選項貨號\"]，最多 4 個" },
          values: {
            type: "array",
            description: "要加總的數值，最多 4 個。訂單層級的金額在多商品訂單會重複，商品銷售額要用單價乘數量",
            items: {
              type: "object",
              properties: {
                name: { type: "string", description: "報表上的名稱，例如 銷售金額" },
                field: { type: "string", description: "欄位標題" },
                times: { type: "string", description: "要相乘的另一欄標題，例如 數量；不用乘就不填" },
              },
              required: ["name", "field"],
              additionalProperties: false,
            },
          },
          month: {
            type: "object",
            description: "依日期欄位分月，並只算這段期間",
            properties: {
              field: { type: "string", description: "日期欄位標題，例如 訂單成立日期" },
              from: { type: "string", description: "YYYY-MM" },
              to: { type: "string", description: "YYYY-MM" },
            },
            required: ["field", "from", "to"],
            additionalProperties: false,
          },
          exclude: {
            type: "object",
            description: "排除某欄等於這些值的列，例如 訂單狀態 = 不成立",
            properties: { field: { type: "string" }, values: { type: "array", items: { type: "string" } } },
            required: ["field", "values"],
            additionalProperties: false,
          },
          unique_by: {
            type: "string",
            description: "用來排除重複的欄位標題，例如 訂單編號。同一張訂單出現在多個檔案時只算一次，以較新的檔案為準。訂單檔的期間常會重疊，一定要填",
          },
          barcodes: {
            type: "object",
            description: "用料號表核對型號並帶入國際條碼",
            properties: {
              file: { type: "integer", description: "料號表的檔案編號" },
              field: { type: "string", description: "row_fields 裡放型號或貨號的那一欄" },
            },
            required: ["file", "field"],
            additionalProperties: false,
          },
        },
        required: ["title", "files", "row_fields", "values"],
        additionalProperties: false,
      },
      run: (input) => createReport(input, numbered, open, compute, sheets, links),
    },
  ];
}

const MAX_REPORT_FILES = 24;
const DOWNLOAD_CONCURRENCY = 4;

const sheetName = (value: unknown) => value === undefined ? undefined : String(value);

function names(value: unknown, field: string, max: number): string[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > max) throw new Error(`${field} 要有 1 到 ${max} 個`);
  return [...new Set(value.map((v) => text(v, field)))];
}

function reportSpec(input: Record<string, unknown>): AggregateSpec {
  const values = input.values as { name: unknown; field: unknown; times?: unknown }[];
  if (!Array.isArray(values) || values.length === 0 || values.length > 4) throw new Error("values 要有 1 到 4 個");
  const spec: AggregateSpec = {
    rowFields: names(input.row_fields, "row_fields", 4),
    values: values.map((v) => ({
      name: text(v?.name, "name"),
      field: text(v?.field, "field"),
      ...(v.times === undefined ? {} : { times: text(v.times, "times") }),
    })),
  };
  if (input.month !== undefined) {
    const { field, from, to } = input.month as Record<string, unknown>;
    const valid = (m: unknown): m is string => typeof m === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(m);
    if (!valid(from) || !valid(to) || from > to) throw new Error("month 的 from、to 必須是 YYYY-MM，且 from 不能晚於 to");
    spec.month = { field: text(field, "month.field"), from, to };
  }
  if (input.exclude !== undefined) {
    const { field, values } = input.exclude as Record<string, unknown>;
    spec.exclude = { field: text(field, "exclude.field"), values: names(values, "exclude.values", 20) };
  }
  return spec;
}

function monthsBetween(from: string, to: string): string[] {
  const months: string[] = [];
  for (let [y, m] = from.split("-").map(Number); months.length < 36; m === 12 ? (y++, m = 1) : m++) {
    const now = `${y}-${String(m).padStart(2, "0")}`;
    if (now > to) return months;
    months.push(now);
  }
  throw new Error("期間最多 36 個月");
}

/** 逐檔彙總再合併。個別檔案失敗不中斷，但一定寫進說明，也要讓模型知道。 */
async function createReport(
  input: Record<string, unknown>,
  numbered: DropboxFile[],
  open: (n: number) => Promise<Uint8Array>,
  compute: (n: number, password: unknown, request: SheetRequest) => Promise<string>,
  sheets: SheetService,
  links: string[],
): Promise<string> {
  const title = text(input.title, "title").replace(/[\\/:*?"<>|]/g, "-").slice(0, 80);
  if (!Array.isArray(input.files) || input.files.length === 0 || !input.files.every(Number.isInteger)) {
    throw new Error("files 必須是檔案編號陣列");
  }
  const files: number[] = [...new Set(input.files as number[])];
  if (files.length > MAX_REPORT_FILES) throw new Error(`一次最多 ${MAX_REPORT_FILES} 個檔案`);
  const spec = reportSpec(input);
  const months = spec.month ? monthsBetween(spec.month.from, spec.month.to) : [];
  const lookup = input.barcodes as { file: number; field: string } | undefined;
  if (lookup && !spec.rowFields.includes(lookup.field)) throw new Error("barcodes.field 必須是 row_fields 其中一個");

  const uniqueBy = input.unique_by === undefined ? undefined : text(input.unique_by, "unique_by");
  // 較新的檔案先算，重複的訂單才會採用最新狀態。同一天更新的以檔名較後面的優先
  const newest = (n: number) => `${numbered[n - 1]?.modified} ${numbered[n - 1]?.path}`;
  files.sort((a, b) => newest(b).localeCompare(newest(a)));
  await mapLimit(files.filter((n) => numbered[n - 1]?.kind === "sheet" && numbered[n - 1].size <= MAX_FILE_BYTES), DOWNLOAD_CONCURRENCY, (n) =>
    open(n).catch(() => undefined));

  const groups: Aggregate["groups"] = [];
  const seen = new Set<string>();
  const covered = new Map<string, number>();
  const sources: string[] = [];
  for (const n of files) {
    const path = numbered[n - 1]?.path ?? `檔案 ${n}`;
    try {
      const unique = uniqueBy === undefined ? undefined : { field: uniqueBy, seen: [...seen] };
      const part: Aggregate = JSON.parse(await compute(n, input.password, { op: "aggregate", ...spec, unique }));
      groups.push(...part.groups);
      part.ids.forEach((id) => seen.add(id));
      const covers = [...new Set(part.groups.map((g) => g.month))].filter(Boolean).sort();
      covers.forEach((m) => covered.set(m, (covered.get(m) ?? 0) + 1));
      if (part.rows === 0) {
        sources.push(`${path}：只有標題列，沒有資料`);
        continue;
      }
      const skipped = [
        [part.duplicates, "列與較新的檔案重複"],
        [part.excluded, "列依條件排除"],
        [part.outOfPeriod, "列不在期間內"],
        [part.noDate, "列沒有日期，未計入"],
        [part.nonNumeric, "格不是數字，未計入"],
      ].filter(([count]) => count).map(([count, what]) => `${count} ${what}`);
      sources.push(`${path}：採用 ${part.used} 列${covers.length ? `，月份 ${covers.join("、")}` : ""}${skipped.length ? `（${skipped.join("、")}）` : ""}`);
    } catch (err) {
      sources.push(`${path}：讀取失敗，未計入（${err instanceof Error ? err.message : err}）`);
    }
  }
  if (groups.length === 0) throw new Error(`沒有可用的資料\n${sources.join("\n")}`);

  let barcodes: { field: string; found: Barcodes } | undefined;
  let match = "";
  if (lookup) {
    const at = spec.rowFields.indexOf(lookup.field);
    const keys = [...new Set(groups.map((g) => g.keys[at]))].filter((k) => k !== BLANK);
    const blank = groups.some((g) => g.keys[at] === BLANK);
    try {
      const found: Barcodes = JSON.parse(await compute(lookup.file, input.password, { op: "barcodes", keys }));
      const sizes = keys.map((k) => Object.hasOwn(found, k) ? found[k].length : -1);
      const count = (test: (n: number) => boolean) => sizes.filter(test).length;
      match = `條碼核對（${numbered[lookup.file - 1].path}）：${keys.length} 個型號，相符 ${count((n) => n === 1)}、有多個條碼待確認 ${
        count((n) => n > 1)
      }、料號表條碼空白 ${count((n) => n === 0)}、料號表無此型號 ${count((n) => n < 0)}${blank ? "；另有品項來源沒填型號" : ""}`;
      barcodes = { field: lookup.field, found };
    } catch (err) {
      match = `條碼核對失敗，報表沒有條碼（${err instanceof Error ? err.message : err}）`;
    }
  }

  const empty = months.filter((m) => !groups.some((g) => g.month === m));
  const overlaps = [...covered].filter(([, count]) => count > 1).map(([m]) => m).sort();
  const notes = [
    ...(spec.month ? [`期間：${spec.month.from} 到 ${spec.month.to}，依「${spec.month.field}」分月`] : []),
    ...spec.values.map((v) => `${v.name}＝${v.field}${v.times ? ` × ${v.times}` : ""}`),
    ...(spec.exclude ? [`已排除「${spec.exclude.field}」為 ${spec.exclude.values.join("、")} 的資料`] : []),
    ...(empty.length ? [`沒有資料的月份：${empty.join("、")}`] : []),
    ...(uniqueBy ? [`同一個「${uniqueBy}」只算一次，以較新的檔案為準`] : []),
    ...(!uniqueBy && overlaps.length ? [`注意：${overlaps.join("、")} 同時出現在多個檔案，沒有排除重複，金額可能重複計算`] : []),
    ...(match ? [match] : []),
    "來源檔案：",
    ...sources,
  ];
  const url = await sheets.write({
    title, notes, rowFields: spec.rowFields, values: spec.values.map((v) => v.name), months, barcodes, groups,
  });
  links.push(`${title}（Excel，連結 7 天內有效）\n${url}&openExternalBrowser=1`);
  const total = (part: Aggregate["groups"]) =>
    spec.values.map((v, i) => `${v.name}=${Math.round(part.reduce((a, g) => a + g.sums[i], 0) * 100) / 100}`).join(" | ");
  return [
    "Excel 已產生",
    `總計：${total(groups)}`,
    ...months.map((m) => `${m}：${total(groups.filter((g) => g.month === m))}`),
    ...notes,
  ].join("\n");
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
