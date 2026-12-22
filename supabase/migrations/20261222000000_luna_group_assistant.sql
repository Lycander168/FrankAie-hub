-- LUNA 群組助理。
-- 只允許 service_role（Edge Function）存取：開啟 RLS 且刻意不建任何 policy，
-- 並收回 anon / authenticated 權限，群組對話不會經由前端公開金鑰外洩。

create table public.luna_groups (
  platform    text not null check (platform in ('line', 'wecom')),
  group_id    text not null,
  label       text,                              -- 管理員自填，方便辨識
  approved    boolean not null default false,    -- 核准前 LUNA 不存訊息、不呼叫 AI
  created_at  timestamptz not null default now(),
  primary key (platform, group_id)
);

create table public.luna_messages (
  id          bigint generated always as identity primary key,
  platform    text not null,
  group_id    text not null,
  message_id  text not null,                     -- 平台訊息 ID，用於去重
  sender      text not null,
  is_luna     boolean not null default false,
  content     text not null,
  created_at  timestamptz not null default now(),
  unique (platform, message_id),
  foreign key (platform, group_id) references public.luna_groups on delete cascade
);
create index luna_messages_group_idx on public.luna_messages (platform, group_id, id desc);
create index luna_messages_created_idx on public.luna_messages (created_at);

create table public.luna_tasks (
  id          bigint generated always as identity primary key,
  platform    text not null,
  group_id    text not null,
  title       text not null,
  assignee    text,
  due_date    date,
  status      text not null default 'todo' check (status in ('todo', 'doing', 'done', 'cancelled')),
  created_by  text not null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  foreign key (platform, group_id) references public.luna_groups on delete cascade
);
create index luna_tasks_group_idx on public.luna_tasks (platform, group_id, status, due_date);

-- LUNA 的公司知識：組織分工、產品重點、SOP。由管理員在 Supabase 後台維護。
create table public.luna_knowledge (
  topic       text primary key,
  content     text not null,
  updated_at  timestamptz not null default now()
);

alter table public.luna_groups    enable row level security;
alter table public.luna_messages  enable row level security;
alter table public.luna_tasks     enable row level security;
alter table public.luna_knowledge enable row level security;

revoke all on public.luna_groups, public.luna_messages, public.luna_tasks, public.luna_knowledge
  from anon, authenticated;
grant select, insert, update, delete
  on public.luna_groups, public.luna_messages, public.luna_tasks, public.luna_knowledge
  to service_role;
