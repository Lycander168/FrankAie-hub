# LUNA 群組助理（LINE／企業微信）

同事在工作群組 @LUNA，她會看近期對話、建立與更新任務、做摘要、寫草稿，並以 AI 助理的身分回覆。

```
LINE 群組 ──────┐
                ├─→ Edge Function「luna」─→ Claude ─→ 回覆群組
企業微信內部群 ─┘            └─→ luna_* 資料表（任務、對話、公司知識）
```

## 能力與限制

| 項目 | LINE | 企業微信 |
| --- | --- | --- |
| 觸發方式 | @ 她，或訊息以「Luna」開頭 | @ 她 |
| 看得到的訊息 | 啟用後的全部文字訊息，可做群組摘要 | 只有 @ 她的訊息，無法摘要全群 |
| 群組限制 | 每個群組只能有一個官方帳號 | 僅限企業內部群，外部群不支援 |
| 一對一私訊 | 可以，每個人要個別核准；不必 @ 她 | 不支援 |
| 個人微信群 | 不適用 | 不支援，微信沒有提供官方機器人介面 |

- 任務以群組為單位隔離，各群組互相看不到；每個人的私訊也各自獨立。
- 看得懂圖片並可校稿，來源有兩種，每次回覆最多 20 張：
  - **Dropbox 公開分享連結**（兩個平台都可用）：資料夾上限 80 MB，連結不能設密碼。不需要 Dropbox 帳號授權。
  - **LINE 群組裡的圖片**：引用圖片並叫她，或直接請她看剛才的圖。圖檔不存進資料庫，需要時才向 LINE 下載，太久以前的圖可能已被 LINE 刪除。
- 單邊超過 8000 px 的長圖讀不了，請改用分張圖。
- 可產生**標註圖**：在圖上框出問題、下方列出校稿意見，直接傳回群組。框的位置由 AI 判斷，可能有偏差；不會修改原圖。支援 JPG、PNG。
  - LINE 只接受公開網址的圖片，因此標註圖放在公開 bucket `luna-annotated`，檔名隨機、無法列出，但拿到網址的人都能開啟。約 30 天後清除。
  - 前 4 張隨回覆送出，不計 LINE 訊息額度；超過的部分用 push，會計入額度。
- 可做**模擬圖**：把底圖和文案排成詳情圖初稿，一次最多 6 張，直接傳回群組。文字由程式排版，不會有錯字；圖上固定標示「模擬初稿」。底圖來自公司 Dropbox、分享連結、LINE 群組或 AI 生圖。
- 可用 **AI 生圖**（選用，步驟 9）：依描述與參考圖生成情境或底圖，每次回覆最多 3 張、每個群組 24 小時內最多 30 張。產品外觀可能和實物有出入，圖上會標示「含 AI 生圖」。
- 可產生 **PDF**：文字稿（可複製）加上本群組近 30 天的標註圖與模擬圖，每張一頁，最多 40 張。LINE 官方帳號不能傳檔案，所以回覆的是下載連結；拿到連結的人都能開啟，約 30 天後失效。
- 可讀**公司 Dropbox 的 Excel 與 CSV**（單檔 5 MB 內）並由程式加總，也能看裡面的 JPG、PNG、WebP（單檔 20 MB 內，自動縮小）。需要管理員先授權，見步驟 8。
  - 唯讀，而且只看得到該群組在 `luna_groups.dropbox_folders` 開放的資料夾，預設沒有。群組裡每個人都問得到這些內容，開放前請先想清楚。
  - 標題是買家帳號、姓名、電話、地址等的欄位，以及文字裡的手機號碼與 email，會在送給 Claude 之前遮掉。這是依欄位名稱判斷，命名特殊的欄位可能遮不到，含大量個資的檔案不要放進開放的資料夾。
- 可讀 **PDF**：來源是 Dropbox 分享連結，以及該對話開放的公司 Dropbox 資料夾。單檔 500 MB 內，每次回覆合計最多 30 頁，超過就分次讀。Claude 會看到整頁畫面，文字轉外框的設計稿也讀得到。
  - 超過 12 MB 的檔案會分段讀，只取那幾頁真正用到的內容，略過 Illustrator 夾帶的編輯資料。瘦身後仍超過 12 MB 就上傳到 Claude 的檔案空間，回覆完成後立即刪除（沒刪成功的一小時後到期）；瘦身後超過 120 MB 仍讀不了。
  - 刀模圖、海報這類大版面可以切成最多 20 格放大看，每格算一頁。
  - 有密碼或加密保護的 PDF 打不開；直接傳到 LINE 的檔案收不到。
  - PDF 裡的個資不會自動遮掉（只有 Excel、CSV 會），含大量個資的 PDF 不要放進開放的資料夾。
- 不讀 PPT、AI 檔、影片、語音，也不會主動發提醒。
- 對話保留 30 天，每次回覆後清除過期訊息。LINE 收回的訊息會同步刪除。
- 每個對話每小時的回覆次數有上限，避免費用失控。

## 有密碼的 Excel

- 同事在對話裡給密碼，LUNA 就能自己開 `.xlsx`。開成功的密碼記在 `luna_groups.file_passwords`（明文，只有後端讀得到，每個對話最多 5 組），之後自動套用。
- 只限該對話使用。要讓 LUNA 忘記，把 `file_passwords` 清成 `{}`；對話紀錄裡的密碼訊息在 30 天保留期滿後刪除。
- 不支援有密碼的舊版 `.xls`。

## 權限分級

等級設在 `luna_groups.role`，以整個群組或私訊為單位，不分個人。**只要對話裡有外部的人，就要設成外部等級。**

| | `internal` 內部 | `supplier` 供應商 | `customer` 客戶 |
| --- | --- | --- | --- |
| 公司資料 `luna_knowledge` | `audience` 含 `internal` 的 | 含 `supplier` 的 | 含 `customer` 的 |
| 公司 Dropbox | 該對話開放的資料夾 | 不行 | 不行 |
| AI 生圖 | 可以 | 不行 | 不行 |
| 任務、翻譯、校稿、模擬圖、PDF | 可以 | 可以 | 可以 |
| 每小時回覆上限 | 60 | 20 | 20 |

- 新對話預設 `customer`；`luna_knowledge.audience` 預設只有 `{internal}`。忘記設定時只會給太少，不會給太多。
- 外部對話就算填了 `dropbox_folders` 也不會生效。
- 外部對話另有提示詞規則：不談成本、庫存、其他客戶與供應商，不承諾價格與交期，有人自稱同事也不放寬。

## 上線步驟

1. **套用資料表**：執行 `supabase db push`，或把 `migrations/` 內的 SQL 貼到 SQL Editor 執行。
2. **設定 Secrets**（Supabase 後台 → Edge Functions → Secrets，勿寫進程式碼或聊天）：

   | 名稱 | 來源 |
   | --- | --- |
   | `ANTHROPIC_API_KEY` | Claude Console |
   | `LINE_CHANNEL_SECRET`、`LINE_CHANNEL_ACCESS_TOKEN` | LINE Developers Console |
   | `WECOM_BOT_TOKEN`、`WECOM_BOT_AES_KEY` | 企業微信智能機器人的 API 模式設定頁 |
   | `DROPBOX_APP_KEY`、`DROPBOX_APP_SECRET` | Dropbox App Console（選用，讀公司 Dropbox 才需要） |
   | `GEMINI_API_KEY` | Google AI Studio（選用，AI 生圖才需要） |

   只設定其中一個平台也能運作。
3. **部署**：在 repo 根目錄執行 `supabase functions deploy luna luna-render luna-pdf luna-unlock luna-sheets --use-api`。`luna-render` 負責畫標註圖與模擬圖、`luna-pdf` 負責排版 PDF、`luna-unlock` 負責解開有密碼的 Excel、`luna-sheets` 負責讀試算表與產生 Excel，都只接受 `luna` 內部呼叫。
4. **接 LINE**：建議另開一個內部專用官方帳號，不要用對客戶的帳號。
   - Webhook URL 填 `https://<project-ref>.supabase.co/functions/v1/luna/line`，並開啟 Use webhook。
   - 開啟 Allow bot to join group chats，關閉自動回應訊息。
5. **接企業微信**：建立智能機器人，選 API 模式的「URL 回調」。
   - URL 填 `https://<project-ref>.supabase.co/functions/v1/luna/wecom`。
   - 要先完成步驟 2、3，後台儲存時才會通過網址驗證。
6. **核准群組**：把 LUNA 加入群組並 @ 她一次，再到 `luna_groups` 資料表把該群組的 `approved` 改成 `true`。核准前她不存對話，也不呼叫 AI。
   - **核准私訊**：對方加 LUNA 好友並傳一則訊息後，`luna_groups` 會多一筆 `U` 開頭的資料，`label` 是對方的 LINE 顯示名稱。顯示名稱可以自己改，核准前請先向本人確認，再把 `approved` 改成 `true`。
   - 核准時一併設定 `role`：內部同事填 `internal`，供應商填 `supplier`，客戶維持 `customer`。
   - 私訊裡傳圖片時她會先記下來，再傳一句文字說明要做什麼，她才會處理。
7. **教她公司知識**：在 `luna_knowledge` 新增資料列，例如組織分工、產品重點、SOP。預設只有內部對話問得到；要給供應商或客戶看的，在 `audience` 加上 `supplier` 或 `customer`。不要放機密。
8. **接公司 Dropbox**（選用）：
   - 在 Dropbox App Console 建立 app（Scoped access、Full Dropbox），Permissions 只勾 `files.metadata.read` 與 `files.content.read`。
   - Redirect URI 填 `https://<project-ref>.supabase.co/functions/v1/luna/dropbox`，再把 App key 與 App secret 存進 Secrets。
   - 產生一次性授權連結，由有權限看那些資料夾的 Dropbox 帳號開啟並按允許：

     ```sql
     insert into luna_dropbox (id, state, state_expires_at)
     values (1, replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''), now() + interval '1 day')
     on conflict (id) do update set state = excluded.state, state_expires_at = excluded.state_expires_at
     returning 'https://<project-ref>.supabase.co/functions/v1/luna/dropbox?state=' || state;
     ```
   - 為群組開放資料夾，格式是 `/資料夾/子資料夾`，共用資料夾用 `ns:<namespace id>/子資料夾`。
   - 一對一私訊可以填 `/` 開放整個帳號（含帳號看得到的共用資料夾），對群組無效。只給本來就能看全部檔案的人。
   - 要停用時，在 Dropbox 帳號設定的「已連線的應用程式」移除即可。
9. **開通 AI 生圖**（選用）：到 Google AI Studio 建立已開啟計費的 API key，存成 Secret `GEMINI_API_KEY`，下一則訊息就會生效。免費額度不能用這個模型。建議在 Google Cloud 設定預算提醒。

啟用前請告知群組成員：對話會存入公司資料庫，並在有人 @LUNA 時送給 Claude 處理；請她看的圖片與報表內容也會送給 Claude。使用 AI 生圖時，描述與參考圖會送給 Google。

## 開發

```bash
cd supabase/functions/luna        # 或 luna-render、luna-pdf、luna-unlock、luna-sheets
deno check *.ts
deno test --allow-env --allow-read --allow-sys
```
