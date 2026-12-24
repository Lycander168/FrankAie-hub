import { Readable } from "node:stream";
import * as fontkit from "fontkit";
import { PDFDocument, type PDFFont, type PDFPage, rgb } from "pdf-lib";

export interface PdfJob {
  title: string;
  /** 產生日期，顯示在標題下方 */
  date: string;
  sections: { heading: string; lines: string[] }[];
  /** 標註圖網址，每張一頁，依此順序排 */
  images: string[];
}

const PAGE: [number, number] = [595.28, 841.89]; // A4
const MARGIN = 48;
const FOOTER = 24;
const INK = rgb(0.06, 0.09, 0.16);
const MUTED = rgb(0.4, 0.44, 0.52);
const FONT_URL =
  "https://fonts.gstatic.com/s/notosanstc/v40/-nFuOG829Oofr2wohFbTp9ifNAn722rq0MXz76Cy_Co.ttf";

/**
 * pdf-lib 搭配的 @pdf-lib/fontkit 縮減 Noto 字型時會漏字，改用官方 fontkit，
 * 並補上 pdf-lib 需要的舊介面 encodeStream()。
 */
const fontEngine = {
  create(bytes: Uint8Array) {
    // deno-lint-ignore no-explicit-any
    const font = fontkit.create(bytes as any) as any;
    const createSubset = font.createSubset.bind(font);
    font.createSubset = () => {
      const subset = createSubset();
      subset.encodeStream = () => Readable.from([subset.encode()]);
      return subset;
    };
    return font;
  },
};

/** 依實際字寬折行：英數字串不拆開，開頭括號與句尾標點跟著相鄰的字走。 */
export function wrap(text: string, maxWidth: number, widthOf: (s: string) => number): string[] {
  const lines: string[] = [];
  let line = "";
  let width = 0;
  const words = text.match(/[「『（【]*(?:[\x21-\x7e]+|[^\x21-\x7e])[，。、；：！？」』）】]*/gu) ?? [];
  for (const word of words) {
    for (const piece of widthOf(word) > maxWidth ? [...word] : [word]) {
      const w = widthOf(piece);
      if (width + w > maxWidth && line.trim()) {
        lines.push(line.trimEnd());
        line = "";
        width = 0;
      }
      if (!line && piece === " ") continue;
      line += piece;
      width += w;
    }
  }
  if (line.trim()) lines.push(line.trimEnd());
  return lines;
}

let fontBytes: Promise<Uint8Array> | undefined;
function loadFont(): Promise<Uint8Array> {
  fontBytes ??= download(FONT_URL).catch((err) => {
    fontBytes = undefined;
    throw err;
  });
  return fontBytes;
}

async function download(url: string): Promise<Uint8Array> {
  const res = await fetch(url, { signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`download ${res.status}`);
  return new Uint8Array(await res.arrayBuffer());
}

/** 前面是可複製的文字稿，後面每頁一張標註圖。 */
export async function buildPdf(job: PdfJob): Promise<Uint8Array> {
  const [font, ...images] = await Promise.all([loadFont(), ...job.images.map(download)]);
  const doc = await PDFDocument.create();
  // deno-lint-ignore no-explicit-any
  doc.registerFontkit(fontEngine as any);
  doc.setTitle(job.title, { showInWindowTitleBar: true });
  const face = await doc.embedFont(font, { subset: true });

  writeText(doc, face, job);
  for (const bytes of images) {
    const image = await doc.embedJpg(bytes);
    const page = doc.addPage(PAGE);
    const fit = image.scaleToFit(PAGE[0] - MARGIN, PAGE[1] - MARGIN - FOOTER);
    page.drawImage(image, {
      x: (PAGE[0] - fit.width) / 2,
      y: PAGE[1] - MARGIN / 2 - fit.height,
      ...fit,
    });
  }

  const pages = doc.getPages();
  pages.forEach((page, i) => {
    const label = `${i + 1} / ${pages.length}`;
    page.drawText(label, {
      x: (PAGE[0] - face.widthOfTextAtSize(label, 9)) / 2,
      y: FOOTER,
      size: 9,
      font: face,
      color: MUTED,
    });
  });
  return await doc.save();
}

function writeText(doc: PDFDocument, font: PDFFont, job: PdfJob) {
  let page: PDFPage = doc.addPage(PAGE);
  let y = PAGE[1] - MARGIN;
  // 每個字只量一次寬度，避免長文重複計算
  const widths = new Map<string, number>();
  const em = (s: string) => {
    let sum = 0;
    for (const c of s) {
      if (!widths.has(c)) widths.set(c, font.widthOfTextAtSize(c, 1));
      sum += widths.get(c)!;
    }
    return sum;
  };
  const put = (text: string, size: number, { indent = 0, color = INK, bullet = false, keep = 0 } = {}) => {
    const leading = size * 1.6;
    const lines = wrap(text, (PAGE[0] - 2 * MARGIN - indent) / size, em);
    lines.forEach((line, i) => {
      // keep：標題下方至少留這麼多空間，避免標題單獨落在頁尾
      if (y - leading - keep < MARGIN) {
        page = doc.addPage(PAGE);
        y = PAGE[1] - MARGIN;
      }
      y -= leading;
      if (bullet && i === 0) page.drawText("•", { x: MARGIN + 2, y, size, font, color: MUTED });
      page.drawText(line, { x: MARGIN + indent, y, size, font, color });
    });
  };

  put(job.title, 20);
  put(job.date, 10, { color: MUTED });
  for (const { heading, lines } of job.sections) {
    y -= 14;
    put(heading, 14, { keep: 24 });
    y -= 2;
    for (const line of lines) {
      put(line, 10.5, { indent: 14, bullet: true });
      y -= 3;
    }
  }
}
