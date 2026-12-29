import type { SheetRequest, WorkbookJob } from "../luna-sheets/types.ts";

/** 試算表的解析與計算都交給 luna-sheets，luna 本身只轉送檔案 */
export interface SheetService {
  run: (bytes: Uint8Array, path: string, request: SheetRequest, password?: string) => Promise<string>;
  /** 產生 Excel 並回傳限時下載連結 */
  write: (job: WorkbookJob) => Promise<string>;
}

const unset = () => Promise.reject(new Error("試算表功能還沒設定"));
export const noSheets: SheetService = { run: unset, write: unset };

const MAX_RUNNING = 2;
const ATTEMPTS = 4;
/** Supabase 限制同一次對話 60 秒內最多 30 次內部呼叫；超過就等一下，但不能等到整次回覆逾時 */
const MAX_WAIT_MS = 40_000;

/** 被限制次數時回傳要等多久，不是這個原因就回傳 undefined */
function rateLimited(err: unknown): number | undefined {
  const { name, retryAfterMs } = (err ?? {}) as { name?: string; retryAfterMs?: number };
  return name === "RateLimitError" || typeof retryAfterMs === "number" ? retryAfterMs ?? 5_000 : undefined;
}

export function remoteSheets(supabaseUrl: string, serviceKey: string, retryDelay = 400): SheetService {
  // 平台會把同時進來的要求塞進同一個實例，共用 CPU 額度；所以限制同時數量，被中止就換實例重試
  let running = 0;
  const waiting: (() => void)[] = [];
  const call = async (body: () => FormData): Promise<string> => {
    while (running >= MAX_RUNNING) await new Promise<void>((resolve) => waiting.push(resolve));
    running++;
    try {
      return await attemptCall(body);
    } finally {
      running--;
      waiting.shift()?.();
    }
  };
  const attemptCall = async (body: () => FormData): Promise<string> => {
    let status = 0;
    let waited = 0;
    for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
      if (attempt > 0) await pause(retryDelay * attempt);
      let res: Response;
      try {
        res = await fetch(`${supabaseUrl}/functions/v1/luna-sheets`, {
          method: "POST",
          headers: { Authorization: `Bearer ${serviceKey}` },
          body: body(),
          signal: AbortSignal.timeout(25_000),
        });
      } catch (err) {
        const wait = rateLimited(err);
        if (wait === undefined) throw err;
        console.log(`luna-sheets rate limited, retry after ${wait} ms`);
        if (waited + wait > MAX_WAIT_MS) {
          throw new Error("這次讀取的檔案太多，系統暫時擋下。約一分鐘後可以繼續，請先用已經讀到的結果回覆");
        }
        waited += wait;
        await pause(wait);
        attempt--; // 沒有真的送出，不算一次失敗
        continue;
      }
      const text = await res.text();
      if (res.ok) return text;
      status = res.status;
      if (status === 422) throw new Error(text);
    }
    throw new Error(`試算表處理失敗（${status}），檔案可能太大`);
  };
  return {
    run: (bytes, path, request, password) =>
      call(() => {
        const form = new FormData();
        form.set("file", new Blob([new Uint8Array(bytes)]), "file");
        form.set("path", path);
        if (password !== undefined) form.set("password", password);
        form.set("request", JSON.stringify(request));
        return form;
      }),
    write: (job) =>
      call(() => {
        const form = new FormData();
        form.set("workbook", JSON.stringify(job));
        return form;
      }),
  };
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** 同時最多跑 limit 個，結果照原順序 */
export async function mapLimit<T, R>(items: T[], limit: number, work: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = [];
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await work(items[i]);
    }
  }));
  return results;
}
