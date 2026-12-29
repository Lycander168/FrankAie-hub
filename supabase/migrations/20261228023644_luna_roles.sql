-- 權限分級：internal 內部、supplier 供應商、customer 客戶。
-- 以整個對話為單位；新對話預設最低權限，管理員核准內部對話時要自己改成 internal。
alter table public.luna_groups
  add column role text not null default 'customer' check (role in ('internal', 'supplier', 'customer'));
update public.luna_groups set role = 'internal' where approved;

-- 每筆公司資料開放給哪些等級，預設只有內部
alter table public.luna_knowledge
  add column audience text[] not null default '{internal}'
  check (audience <@ array['internal', 'supplier', 'customer']);
