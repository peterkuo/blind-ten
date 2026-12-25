# blind-ten 接手紀錄

## 目標與使用情境
- 產品：**Blind Ten · 盲數十秒**（`v001 · Beta`）。
- 玩法：4 拍 WebAudio 預備（靜音亦有 4 顆視覺節拍點）→ 起跑後第 `2.000s` 完全隱形變黑 → 靠體感停在目標秒數（`10.000s` / `5.000s` / 每日變速同種子目標），揭曉毫秒誤差與稱號，支援 `#t=` URL 幽靈條並排 PK、近 20 局落點散佈圖與 `300ms` 無縫再挑戰。
- 目標裝置：全裝置（手機單手拇指優先＋桌機空白鍵 `Space` / `M` 靜音）。

## 檔案分工、資料保存、版本與快取機制
- `engine.js`：純邏輯模組（模式、每日種子 PRNG、誤差稱號、幽靈 `#t=` 編解碼、毫秒尺標縮放、紀錄清洗與平均偏差統計），同時供瀏覽器與 Node 單元測試使用。
- `app.js`：UI 控制、WebAudio 節拍合成（首次互動後惰性啟動＋靜音鍵）、`performance.now()` 高精度計時、SVG 毫秒尺標與 20 局散佈圖、複製分享 Toast、雙擊防誤觸清空。
- `site.js`：保留 GoatCounter `/blind-ten/` 固定路徑與手動更新機制，`canApplyUpdate()` 已改接 `!window.blindTenIsBusy()`。
- `locales.js`：保留完整 18 語系結構；遊戲 UI 提供完整 `zh-TW` 與 `en`，其餘 16 語系共用範本既有翻譯並以 `en` 補齊遊戲鍵。
- `tools/icons.mjs`：程式生成原創「日蝕碼錶＋4 拍節拍點」PNG 圖示（180 / 192 / 512）。
- `tools/history.mjs`：封存檢查排除精確的 `#feedback` 外部回報連結（對齊 `tools/verify.mjs` 既有規則），其餘連線與儲存隔離檢查照舊。
- 資料只留本機 `localStorage`（僅呼叫 `getItem`/`setItem`/`removeItem`）：`blind-ten.language`、`blind-ten.stats`、`blind-ten.name`、`blind-ten.mute`。
- 版號：`version.js` 維持 `v001`，畫面標示 `v001 · Beta`，純文字不可點擊 `by TaiOne`。

## 施工前查核與適用條件
- 查核日期：2026-12-25。
- 依據：已讀 `webApp/AGENTS.md`、`webapp-kit/AGENTS.md`、`webapp-kit/START.md`、`webapp-kit/docs/TASTE.md`。
- `.github/workflows/verify.yml` 已依本機 `gh` token 權限限制移除。
- `webApps` 公開目錄：本次依指令**不修改**，交由主排程統一登錄。
- 本機清單：將透過 `webapp-kit/tools/catalog.mjs --add blind-ten "Blind Ten"` 登記。

## 本機預覽、測試、建置及發布指令
- `node tools/icons.mjs`
- `node tools/prepare-preview.mjs`
- `node --test tools/verify.mjs`
- `node tools/preview.mjs`
- GitHub 正式網址：`https://peterkuo.github.io/blind-ten/`

## 已測項目與結果、實機待測項目
- `node tools/prepare-preview.mjs`：`Preview v001`（重建 `offline.html` 與版號同步）。
- `node --test tools/verify.mjs`：**19/19 PASS**（含 18 語系完整鍵、18 語系 `directory-names.json`、單檔離線 `offline.html`、GoatCounter `/blind-ten/` 隔離、歷史封存拒絕連網／非法儲存、互動控件接線）。
- `node --check *.js`：全部 JS 檔通過語法檢查。
- `node C:\projects\webApp\webapp-kit\tools\stability-lint.mjs blind-ten`：**0 error(s), 0 warn(s)**。
- `node C:\projects\webApp\webapp-kit\tools\stability-smoke.mjs blind-ten`：**5/5 gates PASS**（含 `1280×800`、`390×844`、`844×390` 零水平溢位、損毀 `localStorage` 自癒、`offline.html` 離線實開、連點防呆、`de`/`ar` 排版）。
- `engine.js` 單元與回歸測試：PASS（每日種子決定性、分級稱號含 `早洩星人`/`原子鐘`/`人體節拍器`/`時間旅人`、`#t=` UTF-8 編解碼與 XSS 過濾、尺標縮放、空紀錄 `best === null` 回歸檢查、20 局上限與平均偏差）。
- 無頭 Edge E2E 實跑 5 秒幽靈對決與視覺截圖複檢：PASS（已修正靜音鈕雙 SVG 顯示與空紀錄 `Number(null)===0` 誤顯 `±0.000s`）。
- 待實機驗證：iOS Safari / 主畫面安裝版 WebAudio 延遲、靜音硬體開關行為、各語系頂部安全區清晰度。

## 已知限制與下一步
- 目前 `zh-TW` / `en` 以外的 16 語系遊戲內文案暫以英文顯示（符合 Beta 範圍）；正式版可再補齊其餘語系翻譯。
- 發布後待主排程統一同步至 `webApps` 公開目錄。

## 補推與公開上架紀錄（2026-12-26）
- **GitHub 儲存庫**：[peterkuo/blind-ten](https://github.com/peterkuo/blind-ten)（public，`main`）
- **正式網址 / Pages**：[https://peterkuo.github.io/blind-ten/](https://peterkuo.github.io/blind-ten/)（`main` / `/` 已啟用）
- **交付版本**：`v001`（程式提交 `3b5f62981b0d134ec4b107e9c9c569ec8bfa7fb6`，純交接紀錄不升版）
- **公開目錄佇列**：已投遞進 `webapp-kit` `directory-queue`，待全批補推完成後合批同步至 `webApps`。
