import { escapeXml, FONT_FAMILY, wrap } from "./render.ts";

/** 內容放不下，訊息會轉告 LUNA 讓她改短 */
export class LayoutError extends Error {}

interface Item {
  label: string;
  value: string;
}

export interface Block {
  /** cards：大字卡片；bars：橫條圖；rows：兩欄表格 */
  kind: "cards" | "bars" | "rows";
  items: Item[];
}

export interface Mockup {
  aspect: "1:1" | "4:5" | "9:16" | "16:9";
  theme: "dark" | "light";
  /** 文字放在畫面哪一側 */
  textArea: "top" | "bottom" | "left" | "right" | "full";
  /** cover：底圖滿版，文字疊在上面；beside：底圖完整放在文字以外的區域 */
  picture: "cover" | "beside";
  headline?: string;
  subhead?: string;
  tags: string[];
  blocks: Block[];
  footnote?: string;
  /** 引線標示，座標是底圖的原始像素 */
  callouts: { at: [number, number]; text: string }[];
  /** 依序對應傳入的圖片：第一張是底圖，其餘是下方小圖。hasBase 為 false 時全部是小圖 */
  hasBase: boolean;
  sizes: { width: number; height: number }[];
  /** 右下角的小字，標明不是完稿 */
  mark: string;
}

const SIZES = { "1:1": [1000, 1000], "4:5": [1000, 1250], "9:16": [900, 1600], "16:9": [1200, 675] } as const;
const THEMES = {
  dark: { from: "#26303d", to: "#0e131a", ink: "#ffffff", soft: "#c9d5e3", accent: "#7fd4ff", panel: "#ffffff", on: "#0e131a" },
  light: { from: "#ffffff", to: "#e6ebf1", ink: "#141b24", soft: "#475467", accent: "#0b6fae", panel: "#0b2540", on: "#ffffff" },
};
const PAD = 56;
const SCALES = [1, 0.92, 0.84, 0.76, 0.68, 0.6];

const HALF = 0.6; // 半形字的平均寬度，單位是字級
const ems = (s: string) => [...s].reduce((n, c) => n + (/[\x20-\x7e]/.test(c) ? HALF : 1), 0);

/** 行數不變的前提下把每行拉平均，避免最後一行只剩一兩個字。 */
export function balance(text: string, maxEm: number): string[] {
  let best = wrap(text, maxEm);
  if (best.length < 2) return best;
  for (let em = maxEm - 0.5; em > maxEm * 0.5; em -= 0.5) {
    const lines = wrap(text, em);
    if (lines.length > best.length) break;
    best = lines;
  }
  return best;
}

interface Flow {
  svg: string;
  height: number;
}

/** 從上往下排出整塊文字，回傳高度讓外層決定位置與縮放。 */
function flow(m: Mockup, x: number, width: number, k: number, centered: boolean): Flow {
  const c = THEMES[m.theme];
  let y = 0;
  let svg = "";
  const label = (s: string, tx: number, ty: number, size: number, fill: string, anchor = "start") =>
    `<text x="${tx}" y="${ty}" font-size="${size}" fill="${fill}" text-anchor="${anchor}">${escapeXml(s)}</text>`;
  const para = (text: string, size: number, fill: string, leading: number) => {
    for (const line of balance(text, width / size)) {
      svg += label(line, centered ? x + width / 2 : x, y + size * 0.9, size, fill, centered ? "middle" : "start");
      y += size * leading;
    }
  };

  if (m.headline) para(m.headline, 66 * k, c.ink, 1.24);
  if (m.subhead) {
    y += 8 * k;
    para(m.subhead, 32 * k, c.soft, 1.4);
  }
  if (m.tags.length > 0) {
    y += 16 * k;
    const size = 26 * k;
    const h = 50 * k;
    const gap = 12 * k;
    const rows: { text: string; w: number }[][] = [[]];
    let used = 0;
    for (const text of m.tags) {
      const w = ems(text) * size + 40 * k;
      if (w > width) throw new LayoutError(`標籤「${text}」太長，請縮短`);
      if (used > 0 && used + w > width) {
        rows.push([]);
        used = 0;
      }
      rows.at(-1)!.push({ text, w });
      used += w + gap;
    }
    for (const row of rows) {
      const total = row.reduce((n, t) => n + t.w + gap, -gap);
      let tx = centered ? x + (width - total) / 2 : x;
      for (const t of row) {
        svg += `<rect x="${tx}" y="${y}" width="${t.w}" height="${h}" rx="${h / 2}" fill="${c.accent}"/>` +
          label(t.text, tx + t.w / 2, y + h / 2 + size * 0.36, size, c.on, "middle");
        tx += t.w + gap;
      }
      y += h + gap;
    }
  }
  for (const { kind, items } of m.blocks) {
    if (items.length === 0) continue;
    y += 20 * k;
    if (kind === "cards") {
      const gap = 16 * k;
      const columns = Math.min(items.length, width > 600 ? (items.length === 5 || items.length === 6 ? 3 : 4) : 2);
      const w = (width - gap * (columns - 1)) / columns;
      const small = 23 * k;
      for (let i = 0; i < items.length; i += columns) {
        const cells = items.slice(i, i + columns).map((it) => ({ ...it, lines: balance(it.label, (w - 28 * k) / small) }));
        const h = 100 * k + Math.max(...cells.map((t) => t.lines.length)) * small * 1.35 + 12 * k;
        cells.forEach((t, j) => {
          const cx = x + j * (w + gap) + w / 2;
          const big = Math.min(50 * k, (w - 24 * k) / Math.max(ems(t.value), 1));
          svg += `<rect x="${cx - w / 2}" y="${y}" width="${w}" height="${h}" rx="${16 * k}" fill="${c.panel}" fill-opacity="0.12"/>` +
            label(t.value, cx, y + 70 * k, big, c.accent, "middle");
          t.lines.forEach((line, n) => {
            svg += label(line, cx, y + 100 * k + (n + 0.8) * small * 1.35, small, c.ink, "middle");
          });
        });
        y += h + gap;
      }
    } else if (kind === "bars") {
      const numbers = items.map((it) => parseFloat(it.value.replace(/[^\d.]/g, "")) || 0);
      const max = Math.max(...numbers, 1);
      const size = 28 * k;
      const left = Math.max(...items.map((it) => ems(it.label))) * size + 24 * k;
      const right = Math.max(...items.map((it) => ems(it.value))) * size + 20 * k;
      const track = width - left - right;
      if (track < 120) throw new LayoutError("橫條圖的名稱或數值太長，請縮短");
      items.forEach((it, i) => {
        const w = Math.max(track * numbers[i] / max, 6);
        svg += label(it.label, x, y + 36 * k, size, c.ink) +
          `<rect x="${x + left}" y="${y + 8 * k}" width="${track}" height="${36 * k}" rx="${8 * k}" fill="${c.panel}" fill-opacity="0.12"/>` +
          `<rect x="${x + left}" y="${y + 8 * k}" width="${w}" height="${36 * k}" rx="${8 * k}" fill="${c.accent}"/>` +
          label(it.value, x + width, y + 36 * k, size, c.accent, "end");
        y += 66 * k;
      });
    } else {
      const size = 25 * k;
      const leading = size * 1.4;
      const left = Math.min(Math.max(...items.map((it) => ems(it.label))) * size, width * 0.42);
      for (const it of items) {
        const a = wrap(it.label, left / size + 0.1);
        const b = wrap(it.value, (width - left - 28 * k) / size);
        a.forEach((line, n) => svg += label(line, x, y + leading * (n + 0.8), size, c.accent));
        b.forEach((line, n) => svg += label(line, x + left + 28 * k, y + leading * (n + 0.8), size, c.ink));
        y += Math.max(a.length, b.length) * leading + 8 * k;
        svg += `<rect x="${x}" y="${y}" width="${width}" height="1" fill="${c.ink}" fill-opacity="0.2"/>`;
        y += 8 * k;
      }
    }
  }
  if (m.footnote) {
    y += 14 * k;
    para(m.footnote, Math.max(21 * k, 17), c.soft, 1.45);
  }
  return { svg, height: y };
}

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export function buildMockup(m: Mockup, hrefs: string[]): { svg: string; width: number; height: number } {
  const [W, H] = SIZES[m.aspect];
  const c = THEMES[m.theme];
  const base = m.hasBase ? hrefs[0] : undefined;
  const insets = hrefs.slice(m.hasBase ? 1 : 0);
  const insetSizes = m.sizes.slice(m.hasBase ? 1 : 0);
  const strip = insets.length > 0 ? Math.min(H * 0.28, (W - 2 * PAD) / insets.length) : 0;
  const bottom = H - (strip > 0 ? strip + PAD : 0); // 小圖以上可用的高度

  const side = m.textArea === "left" || m.textArea === "right";
  const textW = side ? W * 0.44 : W - 2 * PAD;
  const textX = m.textArea === "right" ? W - PAD - textW : PAD;
  const room = side || m.textArea === "full" || !base
    ? bottom - 2 * PAD
    : (bottom - PAD) * (m.picture === "beside" ? 0.62 : 0.55);
  let text: Flow | undefined;
  for (const k of SCALES) {
    text = flow(m, textX, textW, k, !side);
    if (text.height <= room) break;
  }
  if (text!.height > room) {
    throw new LayoutError("文字太多，縮小後仍放不下。請刪減文字、改用 text_area=full 或拆成兩張");
  }
  const { svg: textSvg, height: textH } = text!;
  const hasText = textH > 0;
  const textY = m.textArea === "bottom"
    ? bottom - PAD - textH
    : m.textArea === "top"
    ? PAD
    : (bottom - textH) / 2;

  // 底圖位置
  let frame: Box = { x: 0, y: 0, w: W, h: H };
  if (base && m.picture === "beside" && hasText) {
    const gap = 24;
    if (m.textArea === "left") frame = { x: PAD + textW + gap, y: PAD, w: W - 2 * PAD - textW - gap, h: bottom - 2 * PAD };
    if (m.textArea === "right") frame = { x: PAD, y: PAD, w: W - 2 * PAD - textW - gap, h: bottom - 2 * PAD };
    if (m.textArea === "top") frame = { x: PAD, y: PAD + textH + gap, w: W - 2 * PAD, h: bottom - 2 * PAD - textH - gap };
    if (m.textArea === "bottom") frame = { x: PAD, y: PAD, w: W - 2 * PAD, h: bottom - 2 * PAD - textH - gap };
  }
  let art = "";
  const place = (href: string, size: { width: number; height: number }, box: Box, cover: boolean, id: string): Box => {
    const s = (cover ? Math.max : Math.min)(box.w / size.width, box.h / size.height);
    const w = size.width * s;
    const h = size.height * s;
    const at = { x: box.x + (box.w - w) / 2, y: box.y + (box.h - h) / 2, w, h };
    const clip = cover ? box : at;
    art += `<clipPath id="${id}"><rect x="${clip.x}" y="${clip.y}" width="${clip.w}" height="${clip.h}" rx="${clip.w === W ? 0 : 18}"/></clipPath>` +
      `<image href="${href}" x="${at.x}" y="${at.y}" width="${w}" height="${h}" preserveAspectRatio="none" clip-path="url(#${id})"/>`;
    return at;
  };
  const covering = m.picture === "cover" || !hasText;
  const placed = base ? place(base, m.sizes[0], frame, covering, "base") : undefined;

  // 滿版底圖上的文字要有襯底才看得清楚
  if (base && covering && hasText) {
    if (m.textArea === "full") {
      art += `<rect width="${W}" height="${H}" fill="${c.to}" fill-opacity="0.72"/>`;
    } else {
      const solid = side ? (textW + PAD) / W : (textH + PAD) / H;
      const end = Math.min(solid + 0.2, 1);
      const [x1, y1, x2, y2] = { top: [0, 0, 0, 1], bottom: [0, 1, 0, 0], left: [0, 0, 1, 0], right: [1, 0, 0, 0] }[m.textArea];
      const shift = m.textArea === "bottom" ? (H - bottom) / H : 0;
      art += `<linearGradient id="scrim" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}">` +
        `<stop offset="0" stop-color="${c.to}" stop-opacity="0.94"/>` +
        `<stop offset="${solid * 0.9 + shift}" stop-color="${c.to}" stop-opacity="0.82"/>` +
        `<stop offset="${Math.min(end + shift, 1)}" stop-color="${c.to}" stop-opacity="0"/></linearGradient>` +
        `<rect width="${W}" height="${H}" fill="url(#scrim)"/>`;
    }
  }
  insets.forEach((href, i) => {
    const gap = 16;
    const w = (W - 2 * PAD - gap * (insets.length - 1)) / insets.length;
    place(href, insetSizes[i], { x: PAD + i * (w + gap), y: H - PAD - strip, w, h: strip }, true, `inset${i}`);
  });

  if (placed && m.callouts.length > 0) {
    const size = 25;
    const h = 48;
    // 標示只放在沒有文字的高度範圍
    const top = !side && hasText && m.textArea === "top" ? textY + textH + 16 : PAD;
    const low = !side && hasText && m.textArea === "bottom" ? textY - 16 : bottom - PAD;
    const points = m.callouts.map(({ at, text }) => ({
      text,
      x: Math.min(Math.max(placed.x + at[0] / m.sizes[0].width * placed.w, 8), W - 8),
      y: Math.min(Math.max(placed.y + at[1] / m.sizes[0].height * placed.h, 8), H - 8),
    }));
    for (const toLeft of [true, false]) {
      if (side && toLeft === (m.textArea === "left")) {
        if (points.some((p) => (p.x < W / 2) === toLeft)) {
          throw new LayoutError("引線標示會壓到文字，請把 text_area 改成 top 或 bottom");
        }
        continue;
      }
      const group = points.filter((p) => (p.x < W / 2) === toLeft).sort((a, b) => a.y - b.y);
      if (group.length * (h + 12) > low - top) throw new LayoutError("引線標示太多，放不下");
      let next = top;
      const ys = group.map((p) => {
        const y = Math.max(next, p.y - h / 2);
        next = y + h + 12;
        return y;
      });
      for (let i = ys.length - 1, limit = low - h; i >= 0; i--, limit = ys[i + 1] - h - 12) ys[i] = Math.min(ys[i], limit);
      group.forEach((p, i) => {
        const w = ems(p.text) * size + 36;
        if (w > W * 0.45) throw new LayoutError(`引線標示「${p.text}」太長，請縮短`);
        const x = toLeft ? 24 : W - 24 - w;
        art += `<path d="M${toLeft ? x + w : x} ${ys[i] + h / 2}L${p.x} ${p.y}" stroke="${c.accent}" stroke-width="3" fill="none"/>` +
          `<circle cx="${p.x}" cy="${p.y}" r="9" fill="${c.accent}" stroke="#fff" stroke-width="3"/>` +
          `<rect x="${x}" y="${ys[i]}" width="${w}" height="${h}" rx="10" fill="${c.to}" fill-opacity="0.92" stroke="${c.accent}" stroke-width="2"/>` +
          `<text x="${x + w / 2}" y="${ys[i] + h / 2 + 9}" font-size="${size}" fill="${c.ink}" text-anchor="middle">${escapeXml(p.text)}</text>`;
      });
    }
  }

  const markW = ems(m.mark) * 17 + 20;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" ` +
    `font-family="${FONT_FAMILY}" font-weight="700"><linearGradient id="bg" x1="0" y1="0" x2="0" y2="1">` +
    `<stop offset="0" stop-color="${c.from}"/><stop offset="1" stop-color="${c.to}"/></linearGradient>` +
    `<rect width="${W}" height="${H}" fill="url(#bg)"/>${art}` +
    (hasText ? `<g transform="translate(0 ${textY})">${textSvg}</g>` : "") +
    `<rect x="${W - markW - 12}" y="${H - 40}" width="${markW}" height="28" rx="6" fill="#000" fill-opacity="0.45"/>` +
    `<text x="${W - 12 - markW / 2}" y="${H - 20}" font-size="17" fill="#fff" text-anchor="middle">${escapeXml(m.mark)}</text></svg>`;
  return { svg, width: W, height: H };
}
