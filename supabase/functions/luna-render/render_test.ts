import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { buildSvg, type Job, wrap } from "./render.ts";

const job = (marks: Job["marks"]): Job => ({ title: "a.jpg", width: 1200, height: 1200, marks });

Deno.test("折行：每行不超寬，英數不從中間切斷", () => {
  const lines = wrap("主機連線 Thunderbolt 5 頻寬 80Gbps，請確認版本", 12);
  assert(lines.length > 1);
  assertEquals(lines.join("").replaceAll(" ", ""), "主機連線Thunderbolt5頻寬80Gbps，請確認版本");
  assert(lines.some((l) => l.includes("Thunderbolt")));
  assertEquals(wrap("x".repeat(100), 10).join(""), "x".repeat(100));
});

Deno.test("SVG：校稿文字會跳脫，無法插入標籤", () => {
  const svg = buildSvg(job([{ box: [1, 1, 9, 9], text: `<image href="http://x"/>`, kind: "fix" }]), "data:,");
  assertEquals(svg.match(/<image /g)?.length, 1);
});

Deno.test("SVG：超出圖片的框會縮回圖內", () => {
  const svg = buildSvg(job([{ box: [1300, -50, 900, 2000], text: "a", kind: "confirm" }]), "data:,");
  assertStringIncludes(svg, `<rect x="894" y="0" width="306" height="1200"`);
});

Deno.test("折行：句尾標點不會落在行首", () => {
  assertEquals(wrap("一二三四，五六", 4), ["一二三四，", "五六"]);
});

Deno.test("SVG：編號在框的左上角外側", () => {
  const svg = buildSvg(job([{ box: [306, 306, 500, 350], text: "a", kind: "fix" }]), "data:,");
  assertStringIncludes(svg, `<rect x="300" y="300"`);
  assertStringIncludes(svg, `<circle cx="285" cy="285"`);
});
