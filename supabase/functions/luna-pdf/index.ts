import { createClient } from "@supabase/supabase-js";
import { Buffer } from "node:buffer";
import { timingSafeEqual } from "node:crypto";
import { buildPdf } from "./build.ts";

// 只供 luna 內部呼叫。獨立成一個函式，不和標註圖共用 CPU 額度。
const url = Deno.env.get("SUPABASE_URL")!;
const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const storage = createClient(url, key, { auth: { persistSession: false } }).storage.from("luna-annotated");

function authorized(req: Request): boolean {
  const actual = Buffer.from(req.headers.get("authorization") ?? "");
  const expected = Buffer.from(`Bearer ${key}`);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

Deno.serve(async (req) => {
  if (req.method !== "POST" || !authorized(req)) return new Response("Unauthorized", { status: 401 });
  try {
    const pdf = await buildPdf(await req.json());
    const path = `${new Date().toISOString().slice(0, 10)}/${crypto.randomUUID()}.pdf`;
    const { error } = await storage.upload(path, pdf, { contentType: "application/pdf", cacheControl: "2592000" });
    if (error) throw error;
    return Response.json({ url: storage.getPublicUrl(path).data.publicUrl });
  } catch (err) {
    console.error("pdf failed:", err);
    return new Response("PDF failed", { status: 500 });
  }
});
