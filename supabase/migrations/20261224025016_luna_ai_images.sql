-- AI 生圖紀錄，用來限制每個群組每天的張數。只允許 service_role 存取，30 天後由 luna 清除。
create table public.luna_ai_images (
  id          bigint generated always as identity primary key,
  platform    text not null,
  group_id    text not null,
  prompt      text not null,
  created_at  timestamptz not null default now(),
  foreign key (platform, group_id) references public.luna_groups on delete cascade
);
create index luna_ai_images_group_idx on public.luna_ai_images (platform, group_id, created_at);

alter table public.luna_ai_images enable row level security;
revoke all on public.luna_ai_images from anon, authenticated;
grant select, insert, update, delete on public.luna_ai_images to service_role;
