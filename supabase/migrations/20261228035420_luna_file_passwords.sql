-- 同事給過、而且成功開啟檔案的 Excel 密碼，只在該對話自動套用。這張表只有後端讀得到。
alter table public.luna_groups add column file_passwords text[] not null default '{}';
