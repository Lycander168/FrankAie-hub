import { createClient } from "@supabase/supabase-js";
import { Buffer } from "node:buffer";
import { timingSafeEqual } from "node:crypto";
import { buildMockup, LayoutError, type Mockup } from "./mockup.ts";
import { dataUri, type Job, rasterize, render } from "./render.ts";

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
    const images = await Promise.all(
      (form.getAll("image") as File[]).map(async (f) => ({ bytes: new Uint8Array(await f.arrayBuffer()), type: f.type })),
    );
    let jpeg: Uint8Array;
    if (form.has("mockup")) {
      const job: Mockup = JSON.parse(String(form.get("mockup")));
      const { svg, width } = buildMockup(job, images.map((i) => dataUri(i.bytes, i.type)));
      jpeg = await rasterize(svg, width);
    } else {
      const job: Job = JSON.parse(String(form.get("job")));
      jpeg = await render(job, images[0].bytes, images[0].type);
    }
    const path = `${new Date().toISOString().slice(0, 10)}/${crypto.randomUUID()}.jpg`;
    const { error } = await storage.upload(path, jpeg, { contentType: "image/jpeg", cacheControl: "2592000" });
    if (error) throw error;
    return Response.json({ url: storage.getPublicUrl(path).data.publicUrl });
  } catch (err) {
    // 內容排不下是呼叫端可以修正的，把原因傳回去
    if (err instanceof LayoutError) return new Response(err.message, { status: 422 });
    console.error("render failed:", err);
    return new Response("Render failed", { status: 500 });
  }
});
