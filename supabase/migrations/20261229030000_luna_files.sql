-- LUNA 產生的 Excel 報表。含營業數字，所以用私人 bucket，只透過 7 天有效的簽章連結下載。
-- 沒有任何 storage policy，外部無法列出、下載或上傳。30 天後由 luna 清除。
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('luna-files', 'luna-files', false, 20000000,
        array['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'])
on conflict (id) do nothing;
