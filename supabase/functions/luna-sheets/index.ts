import { createClient } from "@supabase/supabase-js";
import { Buffer } from "node:buffer";
import { timingSafeEqual } from "node:crypto";
import { runRequest } from "./run.ts";
import { unlock } from "./unlock.ts";
import { buildWorkbook } from "./workbook.ts";

// 只供 luna 內部呼叫。每次只處理一個檔案，各有自己的 CPU 額度；讀進來的檔案與密碼都不留存。
const url = Deno.env.get("SUPABASE_URL")!;
const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const storage = createClient(url, key, { auth: { persistSession: false } }).storage.from("luna-files");
const LINK_SECONDS = 7 * 86_400;

function authorized(req: Request): boolean {
  const actual = Buffer.from(req.headers.get("authorization") ?? "");
  const expected = Buffer.from(`Bearer ${key}`);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

Deno.serve(async (req) => {
  if (req.method !== "POST" || !authorized(req)) return new Response("Unauthorized", { status: 401 });
  try {
    const form = await req.formData();
    const job = form.get("workbook");
    if (typeof job === "string") {
      const parsed = JSON.parse(job);
      const path = `${new Date().toISOString().slice(0, 10)}/${crypto.randomUUID()}.xlsx`;
      const { error } = await storage.upload(path, buildWorkbook(parsed), {
        contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      });
      if (error) throw error;
      // 報表含營業數字，放私人空間，連結 7 天後失效
      const signed = await storage.createSignedUrl(path, LINK_SECONDS, { download: `${parsed.title}.xlsx` });
      if (signed.error) throw signed.error;
      return new Response(signed.data.signedUrl);
    }
    let file: Uint8Array = new Uint8Array(await (form.get("file") as File).arrayBuffer());
    const password = form.get("password");
    try {
      if (typeof password === "string") file = unlock(file, password);
      return new Response(runRequest(file, String(form.get("path")), JSON.parse(String(form.get("request")))));
    } catch (err) {
      // 欄位或工作表指定錯誤，原因要讓模型看到才能修正
      return new Response(err instanceof Error ? err.message : String(err), { status: 422 });
    }
  } catch (err) {
    console.error("sheets failed:", err);
    return new Response("Sheets failed", { status: 500 });
  }
});
