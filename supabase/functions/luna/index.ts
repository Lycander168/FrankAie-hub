import Anthropic from "@anthropic-ai/sdk";
import { createClient } from "@supabase/supabase-js";
import { dropboxAccount, dropboxConnect, refreshTokenLoader } from "./account.ts";
import { claudeBrain } from "./brain.ts";
import { geminiPainter } from "./gemini.ts";
import { apologizeForPending, type Deps, handle } from "./handler.ts";
import { remoteRenderer } from "./render.ts";
import { remoteSheets } from "./spreadsheet.ts";
import { supabaseStore } from "./store.ts";
import { remoteUnlock } from "./unlock.ts";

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

const dropbox = pair("DROPBOX_APP_KEY", "DROPBOX_APP_SECRET");
const dropboxApp = dropbox && { key: dropbox[0], secret: dropbox[1] };

const geminiKey = Deno.env.get("GEMINI_API_KEY");

const url = required("SUPABASE_URL");
const serviceKey = required("SUPABASE_SERVICE_ROLE_KEY");

const sb = createClient(url, serviceKey, { auth: { persistSession: false } });

const deps: Deps = {
  openStore: supabaseStore(sb),
  think: claudeBrain(
    new Anthropic({ apiKey: required("ANTHROPIC_API_KEY"), maxRetries: 1 }),
    remoteRenderer(url, serviceKey),
    dropboxApp && dropboxAccount(refreshTokenLoader(sb), dropboxApp),
    geminiKey ? geminiPainter(geminiKey) : undefined,
    remoteUnlock(url, serviceKey),
    remoteSheets(url, serviceKey),
  ),
  connectDropbox: dropboxApp && dropboxConnect(sb, dropboxApp, `${url}/functions/v1/luna/dropbox`),
  background: (work) => EdgeRuntime.waitUntil(work),
  line: line && { secret: line[0], token: line[1] },
  wecom: wecom && { token: wecom[0], aesKey: wecom[1] },
};

// 額度用完或逾時被平台中止前，盡量讓對方知道沒做完
addEventListener("beforeunload", () => EdgeRuntime.waitUntil(apologizeForPending()));

Deno.serve((req) => handle(req, deps));
