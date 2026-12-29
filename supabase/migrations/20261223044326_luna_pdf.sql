-- LUNA 產生過的標註圖清單，讓她之後能挑圖整理成 PDF。只允許 service_role 存取。
create table public.luna_annotations (
  id          bigint generated always as identity primary key,
  platform    text not null,
  group_id    text not null,
  name        text not null,                     -- 原圖檔名
  url         text not null,
  created_at  timestamptz not null default now(),
  foreign key (platform, group_id) references public.luna_groups on delete cascade
);
create index luna_annotations_group_idx on public.luna_annotations (platform, group_id, id desc);
create index luna_annotations_created_idx on public.luna_annotations (created_at);

alter table public.luna_annotations enable row level security;
revoke all on public.luna_annotations from anon, authenticated;
grant select, insert, update, delete on public.luna_annotations to service_role;

-- 同一個 bucket 也放 PDF，沿用隨機檔名與 30 天清除。
update storage.buckets
set file_size_limit = 20000000, allowed_mime_types = array['image/jpeg', 'application/pdf']
where id = 'luna-annotated';
