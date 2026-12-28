import { Buffer } from "node:buffer";
import { timingSafeEqual } from "node:crypto";
import { unlock, UnlockError } from "./unlock.ts";

// 只供 luna 內部呼叫。獨立成一個函式，讓每個檔案有自己的 CPU 額度。檔案與密碼都不留存。
const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

function authorized(req: Request): boolean {
  const actual = Buffer.from(req.headers.get("authorization") ?? "");
  const expected = Buffer.from(`Bearer ${key}`);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

Deno.serve(async (req) => {
  if (req.method !== "POST" || !authorized(req)) return new Response("Unauthorized", { status: 401 });
  try {
    const form = await req.formData();
    const file = new Uint8Array(await (form.get("file") as File).arrayBuffer());
    return new Response(new Uint8Array(unlock(file, String(form.get("password")))));
  } catch (err) {
    if (err instanceof UnlockError) return new Response(err.message, { status: 422 });
    console.error("unlock failed:", err);
    return new Response("Unlock failed", { status: 500 });
  }
});
