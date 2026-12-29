import type { SheetRequest, WorkbookJob } from "../luna-sheets/types.ts";

/** 試算表的解析與計算都交給 luna-sheets，luna 本身只轉送檔案 */
export interface SheetService {
  run: (bytes: Uint8Array, path: string, request: SheetRequest) => Promise<string>;
  /** 產生 Excel 並回傳限時下載連結 */
  write: (job: WorkbookJob) => Promise<string>;
}

const unset = () => Promise.reject(new Error("試算表功能還沒設定"));
export const noSheets: SheetService = { run: unset, write: unset };

export function remoteSheets(supabaseUrl: string, serviceKey: string): SheetService {
  const call = async (body: () => FormData): Promise<string> => {
    let status = 0;
    for (let attempt = 0; attempt < 2; attempt++) {
      const res = await fetch(`${supabaseUrl}/functions/v1/luna-sheets`, {
        method: "POST",
        headers: { Authorization: `Bearer ${serviceKey}` },
        body: body(),
        signal: AbortSignal.timeout(25_000),
      });
      const text = await res.text();
      if (res.ok) return text;
      status = res.status;
      if (status === 422) throw new Error(text);
    }
    throw new Error(`試算表處理失敗（${status}），檔案可能太大`);
  };
  return {
    run: (bytes, path, request) =>
      call(() => {
        const form = new FormData();
        form.set("file", new Blob([new Uint8Array(bytes)]), "file");
        form.set("path", path);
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
