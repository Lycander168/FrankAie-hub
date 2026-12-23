import { createClient } from "@supabase/supabase-js";
import { Buffer } from "node:buffer";
import { timingSafeEqual } from "node:crypto";
import { type Job, render } from "./render.ts";

// 只供 luna 內部呼叫。獨立成一個函式，讓每張圖有自己的 CPU 額度，也不拖慢 LUNA 平常的回覆。
const BUCKET = "luna-annotated";
const url = Deno.env.get("SUPABASE_URL")!;
const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const storage = createClient(url, key, { auth: { persistSession: false } }).storage.from(BUCKET);

function authorized(req: Request): boolean {
  const actual = Buffer.from(req.headers.get("authorization") ?? "");
  const expected = Buffer.from(`Bearer ${key}`);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

Deno.serve(async (req) => {
  if (req.method !== "POST" || !authorized(req)) return new Response("Unauthorized", { status: 401 });
  try {
    const form = await req.formData();
    const image = form.get("image") as File;
    const job: Job = JSON.parse(String(form.get("job")));
    const jpeg = await render(job, new Uint8Array(await image.arrayBuffer()), image.type);
    const path = `${new Date().toISOString().slice(0, 10)}/${crypto.randomUUID()}.jpg`;
    const { error } = await storage.upload(path, jpeg, { contentType: "image/jpeg", cacheControl: "2592000" });
    if (error) throw error;
    return Response.json({ url: storage.getPublicUrl(path).data.publicUrl });
  } catch (err) {
    console.error("render failed:", err);
    return new Response("Render failed", { status: 500 });
  }
});
