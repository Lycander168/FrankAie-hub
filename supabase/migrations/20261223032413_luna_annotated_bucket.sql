-- LUNA 標註圖。LINE 只接受公開網址的圖片，因此用公開 bucket 搭配隨機檔名；
-- 沒有任何 storage policy，外部無法列出或上傳檔案。30 天後由 luna 清除。
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('luna-annotated', 'luna-annotated', true, 1000000, array['image/jpeg'])
on conflict (id) do nothing;
