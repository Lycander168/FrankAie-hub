import { assertEquals } from "@std/assert";
import { buildPdf, wrap } from "./build.ts";

const widthOf = (s: string) => [...s].reduce((sum, c) => sum + (c < "\x7f" ? 0.5 : 1), 0);

Deno.test("折行：英數不拆開，標點不落在行首，開頭括號不落在行尾", () => {
  assertEquals(wrap("改成「PD 36W」，可以", 5, widthOf), ["改成「PD", "36W」，可", "以"]);
  assertEquals(wrap("abcdefgh", 2, widthOf), ["abcd", "efgh"]);
  // 不漏字
  const text = "「「」。（甲）abc，！乙丙「";
  assertEquals(wrap(text + "丁", 3, widthOf).join(""), text + "丁");
});

Deno.test("圖片下載失敗時整份失敗，不產生缺頁的 PDF", async () => {
  const realFetch = globalThis.fetch;
  globalThis.fetch = () => Promise.resolve(new Response("x", { status: 404 }));
  try {
    const message = await buildPdf({ title: "t", date: "d", sections: [], images: ["https://x/a.jpg"] })
      .then(() => "ok", (err) => err.message);
    assertEquals(message, "download 404");
  } finally {
    globalThis.fetch = realFetch;
  }
});
