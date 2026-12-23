-- 公司 Dropbox 的唯讀授權。只允許 service_role 存取，整張表最多一列。
create table public.luna_dropbox (
  id               int primary key default 1 check (id = 1),
  refresh_token    text,
  connected_at     timestamptz,
  state            text,                          -- 管理員授權連結的一次性代碼
  state_expires_at timestamptz
);
alter table public.luna_dropbox enable row level security;
revoke all on public.luna_dropbox from anon, authenticated;
grant select, insert, update, delete on public.luna_dropbox to service_role;

-- 每個群組各自開放哪些資料夾，預設一個都沒有。
alter table public.luna_groups add column dropbox_folders text[] not null default '{}';
