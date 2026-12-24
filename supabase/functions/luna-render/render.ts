import { initWasm, Resvg } from "@resvg/resvg-wasm";
import { encode } from "jpeg-js";
import { Buffer } from "node:buffer";

export interface Mark {
  /** 原圖像素座標：左、上、右、下 */
  box: [number, number, number, number];
  text: string;
  /** fix：直接改；confirm：先確認再改 */
  kind: "fix" | "confirm";
}

export interface Job {
  title: string;
  width: number;
  height: number;
  marks: Mark[];
}

const COLORS = { fix: "#D92D20", confirm: "#D97706" };
const LABELS = { fix: "修改", confirm: "確認" };
const MAX_OUTPUT_WIDTH = 1200;
export const FONT_FAMILY = "Noto Sans TC";
const FONT_URL =
  "https://fonts.gstatic.com/s/notosanstc/v40/-nFuOG829Oofr2wohFbTp9ifNAn722rq0MXz70e1_Co.ttf";

export function escapeXml(s: string): string {
  // deno-lint-ignore no-control-regex
  return s.replace(/[\x00-\x1f\ufffe\uffff]/g, " ")
    .replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

/** 以字元寬度估算折行：中文與全形 1 字寬，半形約 0.6。 */
export function wrap(text: string, maxEm: number): string[] {
  const lines: string[] = [];
  let line = "";
  let width = 0;
  for (const word of text.match(/[\x21-\x7e]+|[^\x21-\x7e]/gu) ?? []) {
    const size = /^[\x20-\x7e]/.test(word) ? word.length * 0.62 : 1;
    // 英數字串整段換行；單段就超過一行時才拆開
    const pieces = size > maxEm ? [...word] : [word];
    for (const piece of pieces) {
      const w = pieces.length > 1 ? 0.62 : size;
      // 句尾標點不放行首，容許超出一字寬
      const limit = /[，。、；：！？」』）】]/.test(piece) ? maxEm + 1 : maxEm;
      if (width + w > limit && line.trim()) {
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

/** 原圖加上編號框，下方白底區列出對應的校稿文字。 */
export function buildSvg(job: Job, imageHref: string): string {
  const { width: w, height: h, marks } = job;
  const u = w / 1200; // 以 1200 px 寬為基準縮放
  const font = 30 * u;
  const lineHeight = 44 * u;
  const pad = 40 * u;
  const textX = pad + 60 * u;
  const badge = (cx: number, cy: number, n: number, color: string) =>
    `<circle cx="${cx}" cy="${cy}" r="${22 * u}" fill="${color}" stroke="#fff" stroke-width="${3 * u}"/>` +
    `<text x="${cx}" y="${cy + 9 * u}" font-size="${26 * u}" fill="#fff" text-anchor="middle">${n}</text>`;
  const clamp = (v: number, max: number) => Math.min(Math.max(v, 0), max);

  let y = h + pad + font;
  let panel = `<text x="${pad}" y="${y}" font-size="${font}" fill="#475467">${escapeXml(job.title)}</text>`;
  y += lineHeight * 1.3;
  let overlay = "";
  marks.forEach((mark, i) => {
    const color = COLORS[mark.kind];
    const gap = 6 * u;
    const x1 = clamp(Math.min(mark.box[0], mark.box[2]) - gap, w);
    const y1 = clamp(Math.min(mark.box[1], mark.box[3]) - gap, h);
    const x2 = clamp(Math.max(mark.box[0], mark.box[2]) + gap, w);
    const y2 = clamp(Math.max(mark.box[1], mark.box[3]) + gap, h);
    overlay += `<rect x="${x1}" y="${y1}" width="${x2 - x1}" height="${y2 - y1}" rx="${6 * u}" ` +
      `fill="none" stroke="${color}" stroke-width="${5 * u}"/>` +
      // 編號放在框的左上角外側，不遮住文字
      badge(Math.max(x1 - 15 * u, 26 * u), Math.max(y1 - 15 * u, 26 * u), i + 1, color);
    panel += badge(pad + 22 * u, y - 10 * u, i + 1, color);
    for (const line of wrap(`${LABELS[mark.kind]}｜${mark.text}`, (w - textX - pad) / font)) {
      panel += `<text x="${textX}" y="${y}" font-size="${font}" fill="#101828">${escapeXml(line)}</text>`;
      y += lineHeight;
    }
    y += 12 * u;
  });
  const total = Math.ceil(y);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${total}" viewBox="0 0 ${w} ${total}" ` +
    `font-family="${FONT_FAMILY}" font-weight="700"><rect width="${w}" height="${total}" fill="#fff"/>` +
    `<image href="${imageHref}" width="${w}" height="${h}"/>${overlay}${panel}</svg>`;
}

/** 冷啟動時載入一次，之後共用；失敗則下次重試。 */
let assets: Promise<Uint8Array> | undefined;
function loadAssets(): Promise<Uint8Array> {
  assets ??= (async () => {
    const wasm = Deno.readFile(
      new URL("index_bg.wasm", import.meta.resolve("@resvg/resvg-wasm")),
    );
    const font = fetch(FONT_URL, { signal: AbortSignal.timeout(20_000) }).then(async (res) => {
      if (!res.ok) throw new Error(`font ${res.status}`);
      return new Uint8Array(await res.arrayBuffer());
    });
    const [wasmBytes, fontBytes] = await Promise.all([wasm, font]);
    await initWasm(wasmBytes);
    return fontBytes;
  })().catch((err) => {
    assets = undefined;
    throw err;
  });
  return assets;
}

/** SVG 轉成 JPEG；同一張可兼作 LINE 預覽圖（上限 1 MB）。 */
export async function rasterize(svg: string, width: number): Promise<Uint8Array> {
  const font = await loadAssets();
  const resvg = new Resvg(svg, {
    font: { fontBuffers: [font], defaultFontFamily: FONT_FAMILY, loadSystemFonts: false } as never,
    ...(width > MAX_OUTPUT_WIDTH ? { fitTo: { mode: "width" as const, value: MAX_OUTPUT_WIDTH } } : {}),
  });
  const out = resvg.render();
  try {
    return encode({ data: out.pixels, width: out.width, height: out.height }, 80).data;
  } finally {
    out.free();
    resvg.free();
  }
}

export function dataUri(image: Uint8Array, mediaType: string): string {
  return `data:${mediaType};base64,${Buffer.from(image).toString("base64")}`;
}

export function render(job: Job, image: Uint8Array, mediaType: string): Promise<Uint8Array> {
  return rasterize(buildSvg(job, dataUri(image, mediaType)), job.width);
}
