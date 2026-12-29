import { aggregate, findBarcodes } from "./aggregate.ts";
import { parseSheets, pickSheet, readRows, sumRows } from "./sheets.ts";
import type { SheetRequest } from "./types.ts";

/** read、sum 回傳給模型看的文字；aggregate、barcodes 回傳 JSON 給 luna 合併。 */
export function runRequest(bytes: Uint8Array, path: string, request: SheetRequest): string {
  const sheets = parseSheets(bytes, path);
  switch (request.op) {
    case "read":
      return readRows(sheets, pickSheet(sheets, request.sheet), request.start);
    case "sum":
      return sumRows(pickSheet(sheets, request.sheet), request);
    case "aggregate":
      return JSON.stringify(aggregate(sheets, request));
    case "barcodes":
      return JSON.stringify(findBarcodes(sheets, request.keys));
  }
}
