import Anthropic from "@anthropic-ai/sdk";
import { createClient } from "@supabase/supabase-js";
import { remoteAnnotate } from "./annotate.ts";
import { claudeBrain } from "./brain.ts";
import { type Deps, handle } from "./handler.ts";
import { supabaseStore } from "./store.ts";

declare const EdgeRuntime: { waitUntil(work: Promise<unknown>): void };

function required(name: string): string {
  const value = Deno.env.get(name);
  if (!value) throw new Error(`Missing secret: ${name}`);
  return value;
}

/** 兩個值都設定才啟用該平台，因此可以先上 LINE、之後再加企業微信。 */
function pair(a: string, b: string): [string, string] | undefined {
  const first = Deno.env.get(a);
  const second = Deno.env.get(b);
  return first && second ? [first, second] : undefined;
}

const line = pair("LINE_CHANNEL_SECRET", "LINE_CHANNEL_ACCESS_TOKEN");
const wecom = pair("WECOM_BOT_TOKEN", "WECOM_BOT_AES_KEY");

const url = required("SUPABASE_URL");
const serviceKey = required("SUPABASE_SERVICE_ROLE_KEY");

const deps: Deps = {
  openStore: supabaseStore(
    createClient(url, serviceKey, {
      auth: { persistSession: false },
    }),
  ),
  think: claudeBrain(
    new Anthropic({ apiKey: required("ANTHROPIC_API_KEY"), maxRetries: 1 }),
    remoteAnnotate(url, serviceKey),
  ),
  background: (work) => EdgeRuntime.waitUntil(work),
  line: line && { secret: line[0], token: line[1] },
  wecom: wecom && { token: wecom[0], aesKey: wecom[1] },
};

Deno.serve((req) => handle(req, deps));
