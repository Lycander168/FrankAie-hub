import { assert, assertEquals, assertStringIncludes, assertThrows } from "@std/assert";
import { balance, buildMockup, LayoutError, type Mockup } from "./mockup.ts";

const mockup = (patch: Partial<Mockup> = {}): Mockup => ({
  aspect: "1:1",
  theme: "dark",
  textArea: "top",
  picture: "cover",
  headline: "一台，同時充 4 部",
  tags: [],
  blocks: [],
  callouts: [],
  hasBase: true,
  sizes: [{ width: 2000, height: 1000 }],
  mark: "模擬初稿",
  ...patch,
});

Deno.test("模擬圖：文字會跳脫，並標明是初稿", () => {
  const { svg } = buildMockup(mockup({ headline: `<image href="http://x"/>` }), ["data:,"]);
  assertEquals(svg.match(/<image /g)?.length, 1);
  assertStringIncludes(svg, "模擬初稿");
});

Deno.test("模擬圖：引線座標跟著裁切後的底圖走", () => {
  const { svg } = buildMockup(mockup({ callouts: [{ at: [1000, 500], text: "手機 25W" }] }), ["data:,"]);
  assertStringIncludes(svg, `<circle cx="500" cy="500"`);
});

Deno.test("模擬圖：放不下時說明原因，不硬塞", () => {
  const long = { items: Array.from({ length: 30 }, () => ({ label: "規格", value: "很長的說明文字".repeat(6) })) };
  assertThrows(() => buildMockup(mockup({ blocks: [{ kind: "rows", ...long }] }), ["data:,"]), LayoutError, "文字太多");
  assertThrows(
    () => buildMockup(mockup({ textArea: "left", callouts: [{ at: [10, 10], text: "手機" }] }), ["data:,"]),
    LayoutError,
    "壓到文字",
  );
});

Deno.test("模擬圖：沒有底圖、沒有文字都能產生", () => {
  assert(buildMockup(mockup({ hasBase: false, sizes: [] }), []).svg.includes("充"));
  assert(!buildMockup(mockup({ headline: undefined }), ["data:,"]).svg.includes("scrim"));
});

Deno.test("標題折行：每行長度平均，不留單字", () => {
  const lines = balance("四部同時充電合計八十瓦特輸出功率", 14);
  assertEquals(lines.length, 2);
  assert(lines[1].length > 5);
});
