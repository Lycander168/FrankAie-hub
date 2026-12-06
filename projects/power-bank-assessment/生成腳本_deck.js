// 行動電源立項評估 PPT 生成器
const pptxgen = require("pptxgenjs");
const pres = new pptxgen();
pres.defineLayout({ name: "W", width: 13.333, height: 7.5 });
pres.layout = "W";
pres.author = "LYCANDER AI RESEARCH HUB";
pres.title = "行動電源立項評估（台灣市場）";

// ---- 調色盤（Executive navy + warm accent + status）----
const NAVY = "14213D";      // 主色 深海軍藍
const NAVY2 = "22314F";     // 卡片深
const STEEL = "3E5C89";     // 支援藍
const ICE = "CBD6E8";       // 淺藍
const PAPER = "FFFFFF";
const INK = "1A2230";       // 深字
const MUTE = "5C6B82";      // 次字
const LINE = "D8DEE9";      // 分隔
const GO = "2E8B6F";        // 綠（Go/強）
const CAUTION = "C8872E";   // 琥珀（條件/疑慮）
const RISK = "B5473B";      // 紅（不支持/退回）
const GOLD = "C9A24B";      // 點綴金

const HFONT = "Cambria";
const BFONT = "Calibri";

function slide(bg) { const s = pres.addSlide(); s.background = { color: bg || PAPER }; return s; }
function tb(s, text, o) { s.addText(text, Object.assign({ isTextBox: true, fontFace: BFONT, color: INK }, o)); }

// 頁尾（淺色頁）
function footer(s, n) {
  tb(s, "LYCANDER AI RESEARCH HUB", { x: 0.55, y: 7.05, w: 6, h: 0.3, fontSize: 8, color: MUTE, align: "left", margin: 0 });
  tb(s, "自有磁吸行動電源・台灣市場立項評估", { x: 6.8, y: 7.05, w: 5.3, h: 0.3, fontSize: 8, color: MUTE, align: "right", margin: 0 });
  tb(s, String(n), { x: 12.5, y: 7.05, w: 0.5, h: 0.3, fontSize: 8, color: MUTE, align: "right", margin: 0 });
}
// 內容頁標題
function title(s, t, kicker) {
  if (kicker) tb(s, kicker, { x: 0.55, y: 0.42, w: 11, h: 0.3, fontSize: 12, color: STEEL, bold: true, charSpacing: 2, margin: 0 });
  tb(s, t, { x: 0.55, y: 0.72, w: 12.2, h: 0.7, fontSize: 28, bold: true, color: NAVY, fontFace: HFONT, margin: 0 });
}
// 圓標籤
function pill(s, x, y, w, text, fill, txtcolor) {
  s.addShape(pres.ShapeType.roundRect, { x, y, w, h: 0.38, rectRadius: 0.19, fill: { color: fill } });
  tb(s, text, { x, y, w, h: 0.38, fontSize: 11.5, bold: true, color: txtcolor || PAPER, align: "center", valign: "middle", margin: 0 });
}
// 卡片
function card(s, x, y, w, h, fill) {
  s.addShape(pres.ShapeType.roundRect, { x, y, w, h, rectRadius: 0.09, fill: { color: fill || PAPER }, line: { color: LINE, width: 1 }, shadow: { type: "outer", color: "9AA6B8", blur: 6, offset: 2, angle: 90, opacity: 0.28 } });
}

// ============ S1 封面 ============
let s = slide(NAVY);
s.addShape(pres.ShapeType.rect, { x: 0, y: 0, w: 13.333, h: 0.14, fill: { color: GOLD } });
tb(s, "立項評估報告　｜　專家交叉評估及評分", { x: 0.8, y: 1.5, w: 11.7, h: 0.4, fontSize: 14, color: ICE, bold: true, charSpacing: 2, margin: 0 });
tb(s, "自有磁吸行動電源（LUNA MAG 線）", { x: 0.8, y: 2.15, w: 11.7, h: 1.0, fontSize: 40, bold: true, color: PAPER, fontFace: HFONT, margin: 0 });
tb(s, "台灣市場・Go / No-Go 決策", { x: 0.8, y: 3.15, w: 11.7, h: 0.6, fontSize: 24, color: ICE, fontFace: HFONT, margin: 0 });
// 裁決徽章
s.addShape(pres.ShapeType.roundRect, { x: 0.8, y: 4.2, w: 4.9, h: 0.95, rectRadius: 0.12, fill: { color: CAUTION } });
tb(s, "裁決：條件式 GO", { x: 0.8, y: 4.32, w: 4.9, h: 0.4, fontSize: 20, bold: true, color: PAPER, align: "center", margin: 0 });
tb(s, "硬 Gate 6 條＋上市前 Gate 7 條", { x: 0.8, y: 4.74, w: 4.9, h: 0.3, fontSize: 11, color: PAPER, align: "center", margin: 0 });
tb(s, "評估方法：8 席 AI 專家交叉評分（七維度 0–100）＋ 22 位台灣 AI 消費者購買意願面板（1–5）＋ quality-gate 對抗式審查", { x: 0.8, y: 5.5, w: 11.7, h: 0.5, fontSize: 12, color: ICE, margin: 0 });
tb(s, "LYCANDER AI RESEARCH HUB　｜　評估日期 2026-10-26　｜　資料來源：行電產業情報日報 9 期＋競品追蹤 2 期", { x: 0.8, y: 6.35, w: 11.7, h: 0.4, fontSize: 10.5, color: STEEL, margin: 0 });
tb(s, "※ 專家與消費者皆為 AI 模擬角色；消費者結果為虛擬推估、非真實市調。", { x: 0.8, y: 6.75, w: 11.7, h: 0.35, fontSize: 9.5, italic: true, color: STEEL, margin: 0 });

// ============ S2 執行摘要 ============
s = slide(PAPER);
title(s, "結論先行：賽道順風，但不存在無條件上市的路徑", "執行摘要");
// 左：裁決塊
card(s, 0.55, 1.65, 4.0, 5.0, NAVY);
tb(s, "裁　決", { x: 0.75, y: 1.9, w: 3.6, h: 0.3, fontSize: 12, color: ICE, bold: true, charSpacing: 2, margin: 0 });
tb(s, "條件式 GO", { x: 0.75, y: 2.25, w: 3.6, h: 0.6, fontSize: 30, bold: true, color: PAPER, fontFace: HFONT, margin: 0 });
tb(s, [
  { text: "8/8 席專家一致「條件式 Go」\n", options: { breakLine: true } },
  { text: "任一硬 Gate 逾期 >5 工作日\n", options: { breakLine: true } },
  { text: "＝自動降級 No-Go", options: {} }
], { x: 0.75, y: 3.0, w: 3.6, h: 1.1, fontSize: 13, color: ICE, lineSpacingMultiple: 1.1, margin: 0 });
tb(s, "主席信心度", { x: 0.75, y: 4.35, w: 3.6, h: 0.3, fontSize: 11, color: ICE, bold: true, margin: 0 });
tb(s, "中（偏低側）", { x: 0.75, y: 4.62, w: 3.6, h: 0.4, fontSize: 18, bold: true, color: GOLD, margin: 0 });
tb(s, "四維裁決（1–5）\n需求 4　｜　商業性 2\n技術 3　｜　戰略契合 3", { x: 0.75, y: 5.2, w: 3.6, h: 1.2, fontSize: 13, color: PAPER, lineSpacingMultiple: 1.15, margin: 0 });
// 右上：七維度綜合分條
const dims = [["市場潛力",84.8,GO],["需求強度",88.0,GO],["競爭優勢",59.1,RISK],["技術可行性",73.8,CAUTION],["供應鏈",64.9,CAUTION],["品牌適配",81.6,GO],["獲利性",63.7,CAUTION]];
tb(s, "第二輪專家維度綜合分（0–100）", { x: 4.85, y: 1.65, w: 7.9, h: 0.35, fontSize: 14, bold: true, color: NAVY, margin: 0 });
let yy = 2.15;
dims.forEach(d => {
  tb(s, d[0], { x: 4.85, y: yy, w: 1.7, h: 0.3, fontSize: 11.5, color: INK, align: "right", valign: "middle", margin: 0 });
  s.addShape(pres.ShapeType.roundRect, { x: 6.7, y: yy + 0.03, w: 5.0, h: 0.24, rectRadius: 0.12, fill: { color: "EEF1F6" } });
  s.addShape(pres.ShapeType.roundRect, { x: 6.7, y: yy + 0.03, w: 5.0 * d[1] / 100, h: 0.24, rectRadius: 0.12, fill: { color: d[2] } });
  tb(s, d[1].toFixed(1), { x: 11.8, y: yy, w: 0.9, h: 0.3, fontSize: 11.5, bold: true, color: d[2], valign: "middle", margin: 0 });
  yy += 0.44;
});
tb(s, "競爭優勢 59.1 落「<60 不支持立項」帶＝全案最弱維、8/8 共識", { x: 4.85, y: yy + 0.05, w: 7.9, h: 0.3, fontSize: 11, italic: true, color: RISK, margin: 0 });
// 右下：消費者 + 關鍵事實
card(s, 4.85, 5.5, 3.85, 1.15, "F4F2EC");
tb(s, "台灣消費者面板（虛擬推估）", { x: 5.0, y: 5.6, w: 3.6, h: 0.28, fontSize: 10.5, bold: true, color: CAUTION, margin: 0 });
tb(s, [{text:"A 案 NT$1,690：",options:{bold:true}},{text:"3.27／5 → 改善再測\n",options:{breakLine:true}},{text:"B 案 NT$2,290：",options:{bold:true}},{text:"2.36／5 → 退回",options:{}}], { x: 5.0, y: 5.9, w: 3.6, h: 0.7, fontSize: 11, color: INK, lineSpacingMultiple: 1.1, margin: 0 });
card(s, 8.85, 5.5, 3.85, 1.15, "F7EDEC");
tb(s, "一句話風險", { x: 9.0, y: 5.6, w: 3.6, h: 0.28, fontSize: 10.5, bold: true, color: RISK, margin: 0 });
tb(s, "差異化核心（第三方實測＋具名電芯＋掃碼履歷）至今全為規劃、無一項已取得；本土 UniBANK 已出貨佔位。", { x: 9.0, y: 5.9, w: 3.6, h: 0.7, fontSize: 10.5, color: INK, lineSpacingMultiple: 1.0, margin: 0 });
footer(s, 2);

// ============ S3 評估方法 ============
s = slide(PAPER);
title(s, "評估方法：三層交叉驗證", "方法論");
const steps = [
  ["01", "8 席專家交叉評估", "電子・機構・財務・供應鏈・通路・法遵・行銷・PM 各席依統一七維度（0–100）獨立評分，再經指名質詢與四大爭點對質，產出第二輪修正分。", STEEL],
  ["02", "22 位台灣消費者面板", "consumers-taiwan T01–T22 以 1–5 購買意願 rubric 對兩個定價情境做概念驗證；判讀基準 ≥3.8 推進／3.0–3.8 改善／<3.0 退回。", GO],
  ["03", "quality-gate 對抗式審查", "防臆造抽查、全數複算、裁決邏輯對質；致命項未修不放行。本案結論：條件放行。", CAUTION],
];
let cx = 0.55;
steps.forEach(st => {
  card(s, cx, 1.8, 4.0, 3.6, PAPER);
  s.addShape(pres.ShapeType.roundRect, { x: cx + 0.3, y: 2.1, w: 0.95, h: 0.95, rectRadius: 0.1, fill: { color: st[3] } });
  tb(s, st[0], { x: cx + 0.3, y: 2.1, w: 0.95, h: 0.95, fontSize: 30, bold: true, color: PAPER, align: "center", valign: "middle", fontFace: HFONT, margin: 0 });
  tb(s, st[1], { x: cx + 0.3, y: 3.25, w: 3.4, h: 0.8, fontSize: 16, bold: true, color: NAVY, fontFace: HFONT, margin: 0 });
  tb(s, st[2], { x: cx + 0.3, y: 4.0, w: 3.45, h: 1.3, fontSize: 11.5, color: MUTE, lineSpacingMultiple: 1.12, margin: 0 });
  cx += 4.19;
});
card(s, 0.55, 5.7, 12.23, 0.95, "F4F6F9");
tb(s, [{text:"評審團席位　",options:{bold:true,color:NAVY}},{text:"主席 PM｜電子工程（葉學仁）｜機構設計（吳定安）｜財務分析｜供應鏈策略｜通路業務｜法遵智財｜行銷品牌（何翊騰）",options:{color:INK}}], { x: 0.8, y: 5.82, w: 11.8, h: 0.7, fontSize: 12, valign: "middle", lineSpacingMultiple: 1.1, margin: 0 });
footer(s, 3);

// ============ S4 台灣市場環境 ============
s = slide(PAPER);
title(s, "台灣市場環境：法規即門檻，信任缺口即機會", "市場脈絡");
const envs = [
  ["法規＝入場門檻", "BSMI 強制檢驗（R 字軌，未過檢罰 NT$2 萬–200 萬）；2027/7/1 改 CNS 62133-2。高鐵／捷運／民航局：限 2 顆、禁機上充電、≤100Wh 免申請。", NAVY],
  ["信任缺口＝機會", "台灣 BSMI 累計召回約 8.7 萬顆／8 品牌 9 款；蝦皮・團購 <NT$500「假固態」盜用失效 BSMI／NCC 號碼充斥——安全焦慮高。", GO],
  ["需求催化", "Apple 9/9 後「殼即磁吸」命題延續，磁吸配件需求受 iPhone 換機潮推動。", STEEL],
  ["通路現況", "momo／Shopee／PChome 貨架競爭；嘖嘖群募為台灣新品首發通路但已紅海化。台幣分通路價格帶數據【需查證】。", CAUTION],
];
let gx = 0.55, gy = 1.8;
envs.forEach((e,i) => {
  const x = gx + (i%2)*6.15, y = gy + Math.floor(i/2)*2.35;
  card(s, x, y, 5.95, 2.1, PAPER);
  s.addShape(pres.ShapeType.roundRect, { x: x+0.28, y: y+0.3, w: 0.16, h: 1.5, rectRadius: 0.08, fill: { color: e[2] } });
  tb(s, e[0], { x: x+0.6, y: y+0.28, w: 5.1, h: 0.45, fontSize: 17, bold: true, color: NAVY, fontFace: HFONT, margin: 0 });
  tb(s, e[1], { x: x+0.6, y: y+0.78, w: 5.1, h: 1.2, fontSize: 12, color: MUTE, lineSpacingMultiple: 1.15, margin: 0 });
});
footer(s, 4);

// ============ S5 競品格局（價格全譜）============
s = slide(PAPER);
title(s, "競品格局：磁吸帶被雙向擊穿，散熱走向軍備賽", "競爭態勢");
const chartData = [{
  name: "美元價",
  labels: ["PISEN\nTP-D178", "Baseus\nPicoGo AM52", "UGREEN\nMagFlow", "Anker\nMagGo 2 Pro", "UGREEN\nMagFlow Pro"],
  values: [19.99, 59.99, 89.99, 109.99, 149.99]
}];
s.addChart(pres.ChartType.bar, chartData, {
  x: 0.55, y: 1.75, w: 7.5, h: 4.7, barDir: "col",
  chartColors: [STEEL],
  showValue: true, dataLabelPosition: "outEnd", dataLabelColor: INK, dataLabelFontSize: 11, dataLabelFontFace: BFONT, dataLabelFormatCode: '"US$"0.00',
  catAxisLabelColor: INK, catAxisLabelFontSize: 10, catAxisLabelFontFace: BFONT,
  valAxisHidden: true, valGridLine: { style: "none" }, catGridLine: { style: "none" },
  valAxisMaxVal: 170, valAxisMinVal: 0,
  showLegend: false, showTitle: false
});
tb(s, "10,000mAh Qi2.2 25W 磁吸帶價格全譜", { x: 0.55, y: 6.4, w: 7.5, h: 0.3, fontSize: 10.5, italic: true, color: MUTE, align: "center", margin: 0 });
// 右側要點
card(s, 8.35, 1.75, 4.45, 4.7, "F4F6F9");
tb(s, "三個訊號", { x: 8.6, y: 1.95, w: 4.0, h: 0.35, fontSize: 15, bold: true, color: NAVY, fontFace: HFONT, margin: 0 });
tb(s, [
  {text:"價格向下擊穿　",options:{bold:true,color:RISK,breakLine:true}},
  {text:"PISEN 5K 磁吸無線殺到 US$19.99，自有 10K 定價天花板兩個月由 US$110+ 壓至 US$99.99 元。\n\n",options:{color:INK,breakLine:true}},
  {text:"散熱軍備賽　",options:{bold:true,color:CAUTION,breakLine:true}},
  {text:"風冷（Anker）→ 液冷＋可視窗（UGREEN US$149.99）→ 平價石墨＋AI 溫控（Baseus US$59.99）。\n\n",options:{color:INK,breakLine:true}},
  {text:"LYCANDER 定位　",options:{bold:true,color:GO,breakLine:true}},
  {text:"不打液冷軍備、不追瓦數價格戰，走「可驗證安全」差異化。",options:{color:INK}},
], { x: 8.6, y: 2.4, w: 4.0, h: 3.9, fontSize: 11.5, lineSpacingMultiple: 1.08, margin: 0 });
footer(s, 5);

// ============ S6 本土對標 + 定位 ============
s = slide(PAPER);
title(s, "本土直接對標：ZECZEC UniBANK 已佔住美學磁吸錨點", "關鍵威脅");
card(s, 0.55, 1.8, 6.0, 4.7, NAVY);
tb(s, "ZECZEC UniBANK（固態磁吸）", { x: 0.8, y: 2.05, w: 5.5, h: 0.5, fontSize: 18, bold: true, color: PAPER, fontFace: HFONT, margin: 0 });
tb(s, [
  {text:"募資成果　",options:{bold:true,color:GOLD,breakLine:true}},
  {text:"NT$298.9 萬／1,321 人（達標 29 倍）、2026/5 出貨\n\n",options:{color:ICE,breakLine:true}},
  {text:"產品　",options:{bold:true,color:GOLD,breakLine:true}},
  {text:"固態防爆電芯＋磁吸＋可更換插畫背板＋三段支架\n\n",options:{color:ICE,breakLine:true}},
  {text:"認證　",options:{bold:true,color:GOLD,breakLine:true}},
  {text:"BSMI R74635／NCC（雙認證已具備）\n\n",options:{color:ICE,breakLine:true}},
  {text:"與 LUNA MAG「女性輕薄美學磁吸」定位高度重疊",options:{bold:true,color:PAPER}},
], { x: 0.8, y: 2.6, w: 5.5, h: 3.7, fontSize: 12.5, lineSpacingMultiple: 1.1, margin: 0 });
card(s, 6.8, 1.8, 6.0, 4.7, "EDF3F0");
tb(s, "LYCANDER 唯一切入點", { x: 7.05, y: 2.05, w: 5.5, h: 0.45, fontSize: 18, bold: true, color: GO, fontFace: HFONT, margin: 0 });
tb(s, [
  {text:"對手弱點：",options:{bold:true,color:INK,breakLine:true}},
  {text:"UniBANK 行銷喊「固態防爆」，卻無任何第三方針刺／循環／低溫公開報告。\n\n",options:{color:INK,breakLine:true}},
  {text:"差異化四件套：",options:{bold:true,color:INK,breakLine:true}},
  {text:"① 美學套組（嫩色家族＋Apple 生態）\n② 雙合規（BSMI＋GB 47372）\n③ 第三方可稽核實測證據鏈（溫升／針刺／低溫＋掃碼查證＋電芯履歷 QR）\n④ 具名電芯料源\n\n",options:{color:INK,breakLine:true}},
  {text:"※ 但此四件套至今全為規劃、無一項已取得——這正是立項前置 Gate 的核心。",options:{bold:true,color:RISK}},
], { x: 7.05, y: 2.55, w: 5.5, h: 3.8, fontSize: 11.5, lineSpacingMultiple: 1.08, margin: 0 });
footer(s, 6);

// ============ S7 第二輪維度綜合分（長條）============
s = slide(PAPER);
title(s, "專家評分總表：競爭優勢落入不支持立項帶", "評分結果");
const d7 = [{ name:"綜合分", labels:["市場潛力","需求強度","競爭優勢","技術可行性","供應鏈","品牌適配","獲利性"], values:[84.8,88.0,59.1,73.8,64.9,81.6,63.7] }];
s.addChart(pres.ChartType.bar, d7, {
  x: 0.55, y: 1.75, w: 8.3, h: 4.6, barDir: "col",
  chartColors: [NAVY],
  showValue: true, dataLabelPosition: "outEnd", dataLabelColor: INK, dataLabelFontSize: 12, dataLabelFontFace: BFONT, dataLabelFormatCode: "0.0",
  catAxisLabelColor: INK, catAxisLabelFontSize: 11, catAxisLabelFontFace: BFONT,
  valAxisMinVal: 0, valAxisMaxVal: 100, valAxisHidden: true,
  valGridLine: { style: "none" }, catGridLine: { style: "none" },
  showLegend: false, showTitle: false
});
// 60 分參考線說明
card(s, 9.1, 1.75, 3.7, 4.6, "F7EDEC");
tb(s, "全案最弱維", { x: 9.3, y: 1.98, w: 3.3, h: 0.35, fontSize: 13, bold: true, color: RISK, margin: 0 });
tb(s, "競爭優勢 59.1", { x: 9.3, y: 2.35, w: 3.3, h: 0.5, fontSize: 24, bold: true, color: RISK, fontFace: HFONT, margin: 0 });
tb(s, [
  {text:"落「<60 不支持立項」帶，8/8 席共識。\n\n",options:{breakLine:true}},
  {text:"成因：唯一可防禦的差異化全為規劃、證據量為零——而非被證偽。\n\n",options:{breakLine:true}},
  {text:"對沖鏈綁定於 Gate（G3 第三方報告 → L5 真人再測 ≥3.8），對沖失效則自動收回裁決。",options:{}},
], { x: 9.3, y: 2.95, w: 3.3, h: 3.3, fontSize: 11.5, color: INK, lineSpacingMultiple: 1.1, margin: 0 });
tb(s, "計算：主場席 50% ＋ 其餘席均值 50%；交叉質詢修正 7 格（均 ±10 內）。", { x: 0.55, y: 6.45, w: 8.3, h: 0.3, fontSize: 10, italic: true, color: MUTE, align: "center", margin: 0 });
footer(s, 7);

// ============ S8 第一輪矩陣 ============
s = slide(PAPER);
title(s, "第一輪 8 席 × 7 維度評分矩陣", "評分結果");
const rows = [
  ["席次（★主場）","市場","需求","競爭","技術","供應鏈","品牌","獲利"],
  ["電子 ★技術","92","91","58","72","68","88","72"],
  ["機構 ★技術","90","90","60","74","70","86","76"],
  ["財務 ★獲利","90","90","60","76","68","87","58"],
  ["供應鏈 ★供應鏈","92","91","60","77","64","90","83"],
  ["通路 ★市場","74","88","60","76","68","84","66"],
  ["法遵","90","90","60","70","64","86","80"],
  ["行銷 ★品牌","90","88","60","76","68","78","70"],
  ["PM 主席 ★市場/需求","82","84","55","72","58","80","55"],
];
const trows = rows.map((r, ri) => r.map((c, ci) => {
  const isH = ri === 0;
  let fill = isH ? NAVY : (ri % 2 ? "FFFFFF" : "F4F6F9");
  let color = isH ? "FFFFFF" : (ci === 0 ? NAVY : INK);
  let bold = isH || ci === 0;
  if (!isH && ci > 0) {
    const v = parseInt(c, 10);
    if (v < 60) { color = RISK; bold = true; }
    else if (v < 70) { color = CAUTION; }
    else if (v >= 85) { color = GO; }
  }
  return { text: c, options: { fill: { color: fill }, color, bold, align: ci === 0 ? "left" : "center", fontSize: ci === 0 ? 11 : 12, valign: "middle" } };
}));
s.addTable(trows, { x: 0.55, y: 1.85, w: 12.23, colW: [3.03,1.31,1.31,1.31,1.31,1.31,1.31,1.31], rowH: 0.52, border: { type: "solid", color: LINE, pt: 1 }, fontFace: BFONT, valign: "middle" });
tb(s, "紅＝<60 不支持　｜　橙＝60–69 明顯疑慮　｜　綠＝≥85 強　｜　8/8 席立場皆為「條件式 Go」", { x: 0.55, y: 6.65, w: 12.23, h: 0.3, fontSize: 10.5, italic: true, color: MUTE, align: "center", margin: 0 });
footer(s, 8);

// ============ S9 各席深評 ============
s = slide(PAPER);
title(s, "各席主場深評：賽道 87 刻度，手牌 60 刻度", "專家觀點");
const seat = [
  ["電子 72","規格無技術懸崖（Baseus US$59.99 已量產驗證）；卡在 2027 三軌認證疊加。溫升/針刺/低溫報告 4–8 週可得。",STEEL],
  ["財務 58","定價天花板塌至 US$99.99＋合規 +30%，而 BOM/毛利/MOQ 全無實證——不是低，是「不可知」。BEP 約 4,500–6,000 顆。",RISK],
  ["供應鏈 64","GB 47372 電芯層級雙標取證使選廠成硬門檻；自有電芯可具名性未盤點、雙源未落地。",CAUTION],
  ["通路 74","需求順風真實，但分通路價格帶數據全缺、嘖嘖已紅海化——「上架不等於上量」。",CAUTION],
  ["行銷 78","「女性嫩色磁吸」心智空位已被 UniBANK 佔走；唯一可守的可驗證安全敘事目前零證據。",CAUTION],
  ["PM 82/84","賽道值得有人贏（87），但 87 與 60 的落差＝四個未收口缺口；痛點本體是安全而非美學。",NAVY],
];
let px = 0.55, py = 1.8;
seat.forEach((se,i) => {
  const x = px + (i%2)*6.15, y = py + Math.floor(i/3) * 0 + Math.floor(i/2)*1.62;
  card(s, x, y, 5.95, 1.45, PAPER);
  s.addShape(pres.ShapeType.roundRect, { x: x+0.25, y: y+0.25, w: 1.55, h: 0.5, rectRadius: 0.1, fill: { color: se[2] } });
  tb(s, se[0], { x: x+0.25, y: y+0.25, w: 1.55, h: 0.5, fontSize: 13, bold: true, color: PAPER, align: "center", valign: "middle", margin: 0 });
  tb(s, se[1], { x: x+1.95, y: y+0.2, w: 3.8, h: 1.1, fontSize: 10.8, color: INK, lineSpacingMultiple: 1.05, valign: "middle", margin: 0 });
});
footer(s, 9);

// ============ S10 交叉質詢 ============
s = slide(PAPER);
title(s, "交叉質詢：四大爭點與裁決", "對抗式評估");
const disp = [
  ["市場潛力 74 vs 92","通路席指「規模子項數據為零」；電子/供應鏈席各 92→89，規模子項以不可知折減。",GO],
  ["獲利性 55 vs 83","財務 58/PM 55（證據量為零不得給可行分）vs 機構 76；第二輪仍差 21 分，留待 G1（ODM 實數 11-30）以事實終結。",RISK],
  ["供應鏈 58 vs 70","電芯層級雙標取證＋自有料源可具名性未盤點，供應鏈主場收斂至 64 分。",CAUTION],
  ["品牌 78 vs 90","行銷席以「美學心智空位已被 UniBANK 佔」守住 78 分。",CAUTION],
];
let dy = 1.85;
disp.forEach(dp => {
  card(s, 0.55, dy, 12.23, 1.12, PAPER);
  s.addShape(pres.ShapeType.roundRect, { x: 0.8, y: dy+0.26, w: 0.16, h: 0.6, rectRadius: 0.08, fill: { color: dp[2] } });
  tb(s, dp[0], { x: 1.1, y: dy+0.15, w: 3.3, h: 0.8, fontSize: 15, bold: true, color: NAVY, fontFace: HFONT, valign: "middle", margin: 0 });
  tb(s, dp[1], { x: 4.5, y: dy+0.15, w: 8.1, h: 0.82, fontSize: 11.5, color: INK, lineSpacingMultiple: 1.08, valign: "middle", margin: 0 });
  dy += 1.22;
});
footer(s, 10);

// ============ S11 消費者面板 ============
s = slide(PAPER);
title(s, "台灣消費者面板：A 案改善再測、B 案退回", "消費者驗證 ｜ 虛擬推估");
const cd = [
  { name: "A 案 NT$1,690", labels: ["5★","4★","3★","2★","1★"], values: [2,7,9,3,1] },
  { name: "B 案 NT$2,290", labels: ["5★","4★","3★","2★","1★"], values: [0,3,6,9,4] },
];
s.addChart(pres.ChartType.bar, cd, {
  x: 0.55, y: 1.8, w: 7.8, h: 4.3, barDir: "col", barGrouping: "clustered",
  chartColors: [GO, RISK],
  showValue: true, dataLabelPosition: "outEnd", dataLabelColor: INK, dataLabelFontSize: 10, dataLabelFontFace: BFONT,
  catAxisLabelColor: INK, catAxisLabelFontSize: 12, catAxisLabelFontFace: BFONT,
  valAxisHidden: true, valAxisMaxVal: 11, valGridLine: { style: "none" }, catGridLine: { style: "none" },
  showLegend: true, legendPos: "t", legendColor: INK, legendFontSize: 11, legendFontFace: BFONT, showTitle: false
});
tb(s, "22 位 persona 購買意願分佈（1–5）", { x: 0.55, y: 6.1, w: 7.8, h: 0.3, fontSize: 10, italic: true, color: MUTE, align: "center", margin: 0 });
// 右側結論
card(s, 8.6, 1.8, 4.2, 2.0, "EDF3F0");
tb(s, "A 案 NT$1,690", { x: 8.8, y: 1.95, w: 3.8, h: 0.35, fontSize: 14, bold: true, color: GO, margin: 0 });
tb(s, "平均 3.27／5", { x: 8.8, y: 2.3, w: 3.8, h: 0.4, fontSize: 20, bold: true, color: INK, fontFace: HFONT, margin: 0 });
tb(s, "落 3.0–3.8 → 改善再測（主力定價帶）", { x: 8.8, y: 2.8, w: 3.8, h: 0.8, fontSize: 11.5, color: INK, lineSpacingMultiple: 1.05, margin: 0 });
card(s, 8.6, 3.95, 4.2, 2.0, "F7EDEC");
tb(s, "B 案 NT$2,290", { x: 8.8, y: 4.1, w: 3.8, h: 0.35, fontSize: 14, bold: true, color: RISK, margin: 0 });
tb(s, "平均 2.36／5", { x: 8.8, y: 4.45, w: 3.8, h: 0.4, fontSize: 20, bold: true, color: INK, fontFace: HFONT, margin: 0 });
tb(s, "<3.0 → 退回；單品上探死亡區，正式撤回", { x: 8.8, y: 4.95, w: 3.8, h: 0.8, fontSize: 11.5, color: INK, lineSpacingMultiple: 1.05, margin: 0 });
tb(s, "最大顧慮：品牌陌生＋零真實評論——第三方報告解決「安不安全」，替代不了「有沒有人用過」。", { x: 0.55, y: 6.5, w: 12.2, h: 0.5, fontSize: 11.5, italic: true, color: NAVY, align: "center", margin: 0 });
footer(s, 11);

// ============ S12 風險與緩解 ============
s = slide(PAPER);
title(s, "風險清單與緩解", "風險");
const risks = [
  ["證據縱深全為規劃","差異化四件套無一取得，恐被 UniBANK 同質化","G3 首份第三方報告 12-31；無報告不宣稱"],
  ["供應鏈雙法域收緊","GB 47372 電芯層級雙標（2027/4/1、+30%）＋CNS 62133-2","G4 鎖定已取證可具名電芯（含 SHARGE）至 1/31"],
  ["獲利不可知","定價天花板塌至 US$99.99，BOM/毛利全缺","G1 ODM 實數 11-30 → G2 三紅線審查 12-14"],
  ["品牌零社會證明","零真實評論，台灣評論文化下難轉換","L5 社會證明鋪墊＋真人再測 ≥3.8 才投放"],
  ["組織執行力","SSD MOU 連續逾期實證","任一硬 Gate 逾期 >5 工作日自動 No-Go"],
  ["廣告合規紅線","未取證「防爆/固態不燃」宣稱＝不實風險","L3 文案法遵前審六條紅線"],
];
const rr = [["風險","說明","緩解／對應 Gate"]].concat(risks);
const rtab = rr.map((r, ri) => r.map((c, ci) => ({
  text: c,
  options: { fill: { color: ri === 0 ? NAVY : (ri % 2 ? "FFFFFF" : "F4F6F9") }, color: ri === 0 ? "FFFFFF" : (ci===0?NAVY:INK), bold: ri === 0 || ci === 0, fontSize: ri===0?12:11, align: "left", valign: "middle" }
})));
s.addTable(rtab, { x: 0.55, y: 1.85, w: 12.23, colW: [3.0, 4.6, 4.63], rowH: [0.45,0.72,0.72,0.72,0.72,0.72,0.72], border: { type: "solid", color: LINE, pt: 1 }, fontFace: BFONT, valign: "middle", margin: 3 });
footer(s, 12);

// ============ S13 財務概算 ============
s = slide(PAPER);
title(s, "財務概算：天花板塌陷，證據量為零", "財務視角");
// 定價天花板趨勢
const pc = [{ name:"自有 10K 定價天花板(US$)", labels:["09-09 前","09-09","09-10"], values:[110,110,99.99] }];
s.addChart(pres.ChartType.line, pc, {
  x: 0.55, y: 1.9, w: 6.0, h: 3.5,
  chartColors: [RISK], lineSize: 3, lineDataSymbol: "circle", lineDataSymbolSize: 7,
  showValue: true, dataLabelColor: RISK, dataLabelFontSize: 11, dataLabelFontFace: BFONT, dataLabelPosition: "t", dataLabelFormatCode: '"US$"0.00',
  catAxisLabelColor: INK, catAxisLabelFontSize: 11, catAxisLabelFontFace: BFONT,
  valAxisMinVal: 90, valAxisMaxVal: 120, valAxisHidden: true,
  valGridLine: { style: "none" }, catGridLine: { style: "none" },
  showLegend: false, showTitle: false
});
tb(s, "定價天花板兩個月內由 US$110+ 壓至 US$99.99", { x: 0.55, y: 5.4, w: 6.0, h: 0.3, fontSize: 10.5, italic: true, color: MUTE, align: "center", margin: 0 });
// 右側數字卡
const fin = [["BEP 估算","4,500–6,000+ 顆","逼近 UniBANK 實證銷量 1,321 人",RISK],["合規成本","+30%","GB 雙標重驗疊加",CAUTION],["BOM／毛利／MOQ","全缺","證據量為零，待 G1 回收",RISK]];
let fy = 1.9;
fin.forEach(f => {
  card(s, 6.9, fy, 5.9, 1.45, PAPER);
  tb(s, f[0], { x: 7.1, y: fy+0.15, w: 5.5, h: 0.3, fontSize: 12, bold: true, color: MUTE, margin: 0 });
  tb(s, f[1], { x: 7.1, y: fy+0.45, w: 3.3, h: 0.6, fontSize: 26, bold: true, color: f[3], fontFace: HFONT, margin: 0 });
  tb(s, f[2], { x: 10.4, y: fy+0.5, w: 2.3, h: 0.8, fontSize: 10.5, color: INK, valign: "middle", lineSpacingMultiple: 1.0, margin: 0 });
  fy += 1.6;
});
tb(s, "財務獲利性 58／100：不是「低」，是「不可知且環境急遽惡化」——資料缺口本身即風險。", { x: 0.55, y: 6.5, w: 12.2, h: 0.4, fontSize: 11.5, italic: true, color: NAVY, align: "center", margin: 0 });
footer(s, 13);

// ============ S14 主席裁決 ============
s = slide(NAVY);
tb(s, "主席裁決", { x: 0.55, y: 0.5, w: 11, h: 0.3, fontSize: 12, color: ICE, bold: true, charSpacing: 2, margin: 0 });
tb(s, "條件式 Go：把「不可知」限期變成「可知」", { x: 0.55, y: 0.82, w: 12.2, h: 0.7, fontSize: 26, bold: true, color: PAPER, fontFace: HFONT, margin: 0 });
card(s, 0.55, 1.85, 5.9, 4.6, NAVY2);
tb(s, "對「證據量為零」的處理（不粉飾）", { x: 0.8, y: 2.05, w: 5.4, h: 0.35, fontSize: 14, bold: true, color: GOLD, margin: 0 });
tb(s, [
  {text:"主席自縛條款：財務證明毛利不成立、或供應鏈證明雙標不可達 → 改判 No-Go。\n\n",options:{color:ICE,breakLine:true}},
  {text:"質詢輪的答案：既未證實也未證偽，證據量為零。\n\n",options:{color:ICE,breakLine:true}},
  {text:"裁定：",options:{bold:true,color:PAPER}},
  {text:"「未被證偽」≠「成立」，舉證責任在 Go 方。故把兩條改判支線操作化為自動裁決規則，寫入硬 Gate（G2/G4），並對零證據狀態設死線（G1）。",options:{color:PAPER}},
], { x: 0.8, y: 2.5, w: 5.4, h: 3.8, fontSize: 12, lineSpacingMultiple: 1.12, margin: 0 });
card(s, 6.65, 1.85, 6.15, 2.15, NAVY2);
tb(s, "四維裁決（1–5）", { x: 6.9, y: 2.05, w: 5.6, h: 0.3, fontSize: 13, bold: true, color: GOLD, margin: 0 });
const fourd = [["需求強度",4,GO],["商業性",2,RISK],["技術可行性",3,CAUTION],["戰略契合",3,CAUTION]];
let qx = 6.9;
fourd.forEach(q => {
  s.addShape(pres.ShapeType.roundRect, { x: qx, y: 2.5, w: 1.35, h: 1.3, rectRadius: 0.1, fill: { color: "2C3E5E" } });
  tb(s, String(q[1]), { x: qx, y: 2.62, w: 1.35, h: 0.7, fontSize: 34, bold: true, color: q[2], align: "center", fontFace: HFONT, margin: 0 });
  tb(s, q[0], { x: qx, y: 3.35, w: 1.35, h: 0.4, fontSize: 10, color: ICE, align: "center", valign: "middle", margin: 0 });
  qx += 1.47;
});
card(s, 6.65, 4.3, 6.15, 2.15, NAVY2);
tb(s, "這個 Go 犧牲了哪些 No", { x: 6.9, y: 4.5, w: 5.6, h: 0.3, fontSize: 13, bold: true, color: GOLD, margin: 0 });
tb(s, [
  {text:"① 延緩加碼 FIREGUARD（~83）　② 延後外銷 OEM（~73）\n",options:{breakLine:true}},
  {text:"③ 放棄本季固態群募敘事窗　④ 不追規格先發\n",options:{breakLine:true}},
  {text:"⑤ 不進 US$55–100 肉搏帶　⑥ B 案單品 NT$2,290 撤回",options:{}},
], { x: 6.9, y: 4.85, w: 5.65, h: 1.5, fontSize: 11.5, color: PAPER, lineSpacingMultiple: 1.2, margin: 0 });
tb(s, "信心度：中（偏低側）　｜　覆核觸發器 9 條：UniBANK 取得公開實測／台灣主流帶跌破 NT$1,000／真人再測 <3.0 等", { x: 0.55, y: 6.65, w: 12.2, h: 0.4, fontSize: 10.5, color: STEEL, align: "center", margin: 0 });

// ============ S15 立項前置條件 ============
s = slide(PAPER);
title(s, "立項前置條件簽核版：兩層閘門", "執行護欄");
tb(s, "第一層　硬 Gate（任一未達或逾期 >5 工作日 ＝ 自動 No-Go）", { x: 0.55, y: 1.7, w: 12.2, h: 0.35, fontSize: 14, bold: true, color: RISK, margin: 0 });
const gates = [["G0","SSD MOU 收口判例","營運","前置"],["G1","ODM 實數 BOM/毛利/MOQ 回收","商品 PM","11-30"],["G2","財務三紅線審查","財務","12-14"],["G3","首份第三方實測報告到手","電子","12-31"],["G4","鎖定雙標可具名電芯","供應鏈","01-31"],["G5","台灣分通路價盤","通路","T+30"]];
let gx2 = 0.55;
gates.forEach(g => {
  card(s, gx2, 2.1, 1.96, 1.85, "F7EDEC");
  tb(s, g[0], { x: gx2, y: 2.22, w: 1.96, h: 0.5, fontSize: 22, bold: true, color: RISK, align: "center", fontFace: HFONT, margin: 0 });
  tb(s, g[1], { x: gx2+0.12, y: 2.74, w: 1.72, h: 0.8, fontSize: 10, color: INK, align: "center", valign: "top", lineSpacingMultiple: 1.0, margin: 0 });
  tb(s, g[2]+"｜"+g[3], { x: gx2+0.12, y: 3.56, w: 1.72, h: 0.32, fontSize: 9.5, bold: true, color: MUTE, align: "center", margin: 0 });
  gx2 += 2.045;
});
tb(s, "第二層　上市前 Gate（控制開模 / 送測 / 首發）", { x: 0.55, y: 4.25, w: 12.2, h: 0.35, fontSize: 14, bold: true, color: CAUTION, margin: 0 });
const lgates = [["L1 開模門檻（過 G1–G2）"],["L2 散熱鎖石墨＋AI 溫控，不進液冷"],["L3 文案法遵前審六條紅線"],["L4 MagSafe 標示＋FTO 法律意見"],["L5 社會證明＋真人再測 ≥3.8 才投放"],["L6 2027Q2 時程硬閘（逾期重審）"],["L7 PL 保險＋召回 SOP 入損益"]];
let lx = 0.55, ly = 4.65;
lgates.forEach((l,i) => {
  const x = lx + (i%2)*6.15, y = ly + Math.floor(i/2)*0.52;
  card(s, x, y, 5.95, 0.44, "FBF4E8");
  tb(s, l[0], { x: x+0.2, y: y, w: 5.6, h: 0.44, fontSize: 11.5, color: INK, valign: "middle", margin: 0 });
});
footer(s, 15);

// ============ S16 結論與下一步 ============
s = slide(NAVY);
s.addShape(pres.ShapeType.rect, { x: 0, y: 0, w: 13.333, h: 0.14, fill: { color: GOLD } });
tb(s, "結論與下一步", { x: 0.8, y: 1.1, w: 11, h: 0.4, fontSize: 14, color: ICE, bold: true, charSpacing: 2, margin: 0 });
tb(s, "條件式 Go：先把證據補上，再決定開模", { x: 0.8, y: 1.6, w: 11.7, h: 0.8, fontSize: 30, bold: true, color: PAPER, fontFace: HFONT, margin: 0 });
tb(s, [
  {text:"賽道順風真實（市場 84.8／需求 88.0），但競爭優勢 59.1 落入不支持立項帶，且差異化證據、商業數字、電芯取證、量產時點四大缺口未收口。\n\n",options:{color:ICE,breakLine:true}},
  {text:"最近 60 天的三件事決定成敗：",options:{bold:true,color:GOLD,breakLine:true}},
  {text:"① ODM 實數回收（11-30，G1）　② 財務三紅線審查（12-14，G2）　③ 首份第三方實測報告到手（12-31，G3）",options:{color:PAPER}},
], { x: 0.8, y: 2.65, w: 11.7, h: 2.4, fontSize: 14, lineSpacingMultiple: 1.15, margin: 0 });
pill(s, 0.8, 5.2, 3.4, "需求 4 / 商業性 2", CAUTION);
pill(s, 4.4, 5.2, 3.4, "信心度：中（偏低）", STEEL);
pill(s, 8.0, 5.2, 4.3, "逾期 >5 工作日 → 自動 No-Go", RISK);
tb(s, "※ 專家與消費者皆為 AI 模擬角色；消費者結果為虛擬推估、非真實市調。重大投資決策仍須以真人市調／實測佐證。", { x: 0.8, y: 6.5, w: 11.7, h: 0.5, fontSize: 10.5, italic: true, color: STEEL, margin: 0 });

pres.writeFile({ fileName: "/home/user/FrankAie-hub/projects/power-bank-assessment/行動電源立項評估_台灣市場.pptx" }).then(f => console.log("WROTE", f));
