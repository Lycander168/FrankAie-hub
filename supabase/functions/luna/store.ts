import type { SupabaseClient } from "@supabase/supabase-js";
import type { GroupStore, OpenStore, Platform } from "./types.ts";

const RETENTION_DAYS = 30;
const AI_IMAGES_PER_DAY = 30; // 每個群組，避免費用失控
const MAX_PASSWORDS = 5; // 每開一個檔案會逐一試，不能太多
const TASK_COLUMNS = "id, title, assignee, due_date, status";

function check<T>(result: { data: T; error: { message: string } | null }): T {
  if (result.error) throw new Error(`Supabase: ${result.error.message}`);
  return result.data;
}

export function supabaseStore(sb: SupabaseClient): OpenStore {
  return (platform: Platform, groupId: string): GroupStore => {
    const group = { platform, group_id: groupId };
    return {
      async access() {
        check(await sb.from("luna_groups").upsert(group, {
          onConflict: "platform,group_id",
          ignoreDuplicates: true,
        }));
        const row = check(await sb.from("luna_groups").select("approved, role").match(group).single());
        return row?.approved === true ? row.role : null;
      },
      async fillLabel(label) {
        check(await sb.from("luna_groups").update({ label }).match(group).is("label", null));
      },
      async saveMessage(messageId, sender, content, isLuna) {
        const rows = check(
          await sb.from("luna_messages").upsert(
            { ...group, message_id: messageId, sender, content, is_luna: isLuna },
            { onConflict: "platform,message_id", ignoreDuplicates: true },
          ).select("id"),
        );
        return (rows?.length ?? 0) > 0;
      },
      async deleteMessage(messageId) {
        check(await sb.from("luna_messages").delete().match({ ...group, message_id: messageId }));
      },
      async history(limit) {
        const rows = check(
          await sb.from("luna_messages").select("message_id, sender, is_luna, content, created_at")
            .match(group).order("id", { ascending: false }).limit(limit),
        );
        return (rows ?? []).reverse().map((r) => ({
          id: r.message_id,
          sender: r.sender,
          isLuna: r.is_luna,
          content: r.content,
          createdAt: r.created_at,
        }));
      },
      async repliesInLastHour() {
        const since = new Date(Date.now() - 3_600_000).toISOString();
        const { count, error } = await sb.from("luna_messages")
          .select("id", { count: "exact", head: true })
          .match({ ...group, is_luna: true }).gte("created_at", since);
        if (error) throw new Error(`Supabase: ${error.message}`);
        return count ?? 0;
      },
      async createTask(task, createdBy) {
        return check(
          await sb.from("luna_tasks").insert({ ...group, ...task, created_by: createdBy })
            .select(TASK_COLUMNS).single(),
        )!;
      },
      async listTasks(includeClosed) {
        let query = sb.from("luna_tasks").select(TASK_COLUMNS).match(group);
        if (!includeClosed) query = query.in("status", ["todo", "doing"]);
        return check(
          await query.order("due_date", { ascending: true, nullsFirst: false }).limit(100),
        ) ?? [];
      },
      async updateTask(id, patch) {
        return check(
          await sb.from("luna_tasks").update({ ...patch, updated_at: new Date().toISOString() })
            .match({ ...group, id }).select(TASK_COLUMNS).maybeSingle(),
        );
      },
      async knowledge(role) {
        return check(await sb.from("luna_knowledge").select("topic, content").contains("audience", [role]).order("topic")) ?? [];
      },
      async saveAnnotation(name, url) {
        check(await sb.from("luna_annotations").insert({ ...group, name, url }));
      },
      async listAnnotations() {
        const rows = check(
          await sb.from("luna_annotations").select("id, name, url, created_at")
            .match(group).order("id", { ascending: false }).limit(100),
        );
        return (rows ?? []).reverse();
      },
      async reserveAiImage(prompt) {
        const since = new Date(Date.now() - 86_400_000).toISOString();
        const { count, error } = await sb.from("luna_ai_images").select("id", { count: "exact", head: true })
          .match(group).gt("created_at", since);
        if (error) throw new Error(`Supabase: ${error.message}`);
        if ((count ?? 0) >= AI_IMAGES_PER_DAY) return false;
        check(await sb.from("luna_ai_images").insert({ ...group, prompt }));
        return true;
      },
      async filePasswords() {
        return check(await sb.from("luna_groups").select("file_passwords").match(group).single())?.file_passwords ?? [];
      },
      async saveFilePassword(password) {
        const saved: string[] = await this.filePasswords();
        const next = [password, ...saved.filter((p) => p !== password)].slice(0, MAX_PASSWORDS);
        check(await sb.from("luna_groups").update({ file_passwords: next }).match(group));
      },
      async dropboxFolders() {
        const row = check(await sb.from("luna_groups").select("dropbox_folders").match(group).single());
        return row?.dropbox_folders ?? [];
      },
      async purgeExpired() {
        const cutoff = new Date(Date.now() - RETENTION_DAYS * 86_400_000).toISOString();
        check(await sb.from("luna_messages").delete().lt("created_at", cutoff));
        check(await sb.from("luna_annotations").delete().lt("created_at", cutoff));
        check(await sb.from("luna_ai_images").delete().lt("created_at", cutoff));

        // 產生的檔案依日期分資料夾，每次清掉最舊的一個過期資料夾
        for (const name of ["luna-annotated", "luna-files"]) {
          const bucket = sb.storage.from(name);
          const oldest = check(await bucket.list("", { limit: 1, sortBy: { column: "name", order: "asc" } }))?.[0]?.name;
          if (!oldest || oldest >= cutoff.slice(0, 10)) continue;
          const files = check(await bucket.list(oldest, { limit: 1000 })) ?? [];
          check(await bucket.remove(files.map((f) => `${oldest}/${f.name}`)));
        }
      },
    };
  };
}
