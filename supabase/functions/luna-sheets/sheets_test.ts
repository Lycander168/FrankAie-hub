import { assert, assertEquals, assertThrows } from "@std/assert";
import * as XLSX from "@e965/xlsx";
import { aggregate, findBarcodes } from "./aggregate.ts";
import { buildWorkbook } from "./workbook.ts";

const spec = {
  rowFields: ["品名"],
  values: [{ name: "金額", field: "單價", times: "數量" }],
  month: { field: "日期", from: "2026-01", to: "2026-02" },
};

Deno.test("彙總：自動找標題列，排除總計，未計入的列都有計數", () => {
  const sheets = [{ name: "說明", rows: [["品名"]] }, {
    name: "明細",
    rows: [
      ["期間 2026"],
      ["品 名", "單價", "數量", "日期"],
      ["A", "1,200", 2, "2026/1/3"],
      ["A", 100, "無", "2026-02-03 11:00"],
      ["B", 100, 1, "2026-03-03"],
      ["B", 100, 1, null],
      ["總計", 9999, 1, "2026-01-01"],
    ],
  }];
  assertEquals(aggregate(sheets, spec), {
    sheet: "明細", rows: 4, used: 2, outOfPeriod: 1, excluded: 0, noDate: 1, nonNumeric: 1, duplicates: 0, ids: [],
    groups: [{ keys: ["A"], month: "2026-01", sums: [2400] }, { keys: ["A"], month: "2026-02", sums: [0] }],
  });
  assertThrows(() => aggregate(sheets, { ...spec, rowFields: ["貨號"] }), Error, "找不到欄位：貨號");
});

Deno.test("條碼：不分大小寫與欄位位置，同型號多條碼全部列出", () => {
  const sheets = [
    { name: "a", rows: [["LY-A 1", 4711111111111], ["4722222222222", "ly-a1"], ["LY-B", null]] },
    { name: "b", rows: [["LY-A1X", "4733333333333"]] },
  ];
  assertEquals(findBarcodes(sheets, ["LY-A1", "LY-B", "LY-C"]), { "LY-A1": ["4711111111111", "4722222222222"], "LY-B": [] });
});

Deno.test("Excel：交叉表合計是公式且數字正確，條碼是文字，型號像公式也不會執行", () => {
  const bytes = buildWorkbook({
    title: "測試", notes: ["口徑"], rowFields: ["型號"], values: ["金額", "件數"], months: ["2026-01", "2026-02"],
    barcodes: { field: "型號", found: { A: ["4711111111111"], "=1+1": ["1", "2"] } },
    groups: [
      { keys: ["A"], month: "2026-01", sums: [100.5, 1] },
      { keys: ["A"], month: "2026-01", sums: [100, 1] },
      { keys: ["=1+1"], month: "2026-02", sums: [900, 3] },
      { keys: ["constructor"], month: "2026-02", sums: [1, 1] },
    ],
  });
  const book = XLSX.read(bytes, { type: "array", cellFormula: true });
  assertEquals(book.SheetNames, ["說明", "交叉表_金額", "交叉表_件數", "彙總資料"]);
  const s = book.Sheets["交叉表_金額"];
  assertEquals([s.A2.v, s.A2.f, s.C2.v, s.A3.v, s.B3.v, s.B3.t], ["=1+1", undefined, "待確認", "A", "4711111111111", "s"]);
  assertEquals([s.D3.v, s.F3.v, s.F3.f, s.F5.v, s.F5.f], [200.5, 200.5, "SUM(D3:E3)", 1101.5, "SUM(F2:F4)"]);
  assertEquals(s.C4.v, "料號表無此型號");
  assert(book.Sheets["彙總資料"]["!autofilter"]);
});
