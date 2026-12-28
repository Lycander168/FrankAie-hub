import { Buffer } from "node:buffer";
import { EncryptedPDFError, PDFDocument } from "pdf-lib";
import { type Block, type ImageBudget, MAX_PDF_PAGES } from "./images.ts";

export const MAX_PDF_BYTES = 12_000_000; // 轉成 base64 後要能和其他內容一起放進同一個請求

/** 把 PDF 的指定頁交給 Claude 看，文字轉外框的設計稿也讀得到。先在這裡檢查，壞檔送出去會讓整次回覆失敗。 */
export async function readPdf(name: string, bytes: Uint8Array, firstPage: unknown, budget: ImageBudget): Promise<Block[]> {
  if (bytes.length > MAX_PDF_BYTES) throw new Error(`檔案超過 ${MAX_PDF_BYTES / 1_000_000} MB，請另存較小的 PDF 或截圖`);
  const doc = await PDFDocument.load(bytes, { updateMetadata: false }).catch((err) => {
    throw new Error(err instanceof EncryptedPDFError ? "PDF 有密碼或加密保護，請另存沒有保護的版本" : "不是有效的 PDF，或檔案已損壞");
  });
  const total = doc.getPageCount();
  const first = firstPage === undefined ? 1 : Number(firstPage);
  if (!Number.isInteger(first) || first < 1 || first > total) throw new Error(`沒有第 ${firstPage} 頁，這份共 ${total} 頁`);
  const count = Math.min(total - first + 1, budget.pdfPagesLeft);
  if (count === 0) throw new Error(`這次回覆的 PDF 已達 ${MAX_PDF_PAGES} 頁上限，請同事再叫你繼續`);

  let part = bytes;
  if (count < total) {
    const cut = await PDFDocument.create();
    const pages = await cut.copyPages(doc, Array.from({ length: count }, (_, i) => first - 1 + i));
    pages.forEach((p) => cut.addPage(p));
    part = await cut.save();
  }
  if (!budget.takePdf(part.length, count)) throw new Error("這次回覆讀取的檔案量已達上限，請同事再叫你繼續");
  const last = first + count - 1;
  return [
    {
      type: "text",
      text: `${name}：共 ${total} 頁，以下是第 ${first}–${last} 頁` +
        (last < total ? `，還有 ${total - last} 頁沒讀` : ""),
    },
    {
      type: "document",
      source: { type: "base64", media_type: "application/pdf", data: Buffer.from(part).toString("base64") },
    },
  ];
}
