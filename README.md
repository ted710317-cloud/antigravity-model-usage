# Antigravity Model Usage Monitor (`model-usage`)

一個專為 **Google Antigravity** 打造的本地端 **Model 用量與額度監控外掛**（MCP App）。
無須外部 API 金鑰、無須執行 `npm install`，直接讀取本機 Antigravity 對話紀錄資料庫（`~/.gemini/antigravity/conversations/*.db`），在側邊欄與側邊窗格提供即時視覺化監控儀表板。

---

## ✨ 功能特色

- **左側邊欄 & 側邊窗格入口**：安裝後可從 Antigravity 左側邊欄 **Model Usage** 或側邊窗格 `+` 選單開啟，也可以直接在對話中要求開啟。
- **Gemini 帳戶額度剩餘估算**：
  - **每 5 小時滾動用量 (`Rolling 5h`)** 與 **每週 (7 天) 用量 (`Rolling 7d`)** 雙卡片對照。
  - 即時計算剩餘百分比、已用量、可用餘額，並推算**最早用量開始釋放的時間**。
  - 內建 **⚙ 設定上限**與 **🎯 百分比校準**：可輸入官方 Settings 顯示的剩餘百分比自動反推各帳號總額度，也可自由調整 5 小時／7 天上限、統計範圍（僅 Gemini 或全部模型）、快取讀取權重（`100%` / `10%` / `0%`）與自動更新頻率，並支援**滾動視窗**與**固定重置週期**雙模式。
- **多帳號切換與自動偵測**：支援綁定 Antigravity 登入帳號 Email，偵測切換登入時**自動切換對應帳號流量**（亦可在選單手動切換、新增、重新命名與重置），透過時間區段隔離各帳號流量，避免輪流使用時混算。
- **詳細用量分析區間**：支援 `5 小時`、`24 小時`、`7 天`、`30 天`、`全部` 五種時間窗格，並可切換「目前帳號」或「本機全部」，呈現 4 項核心指標：
  - 總 Token 用量（含呼叫次數與對話數）
  - 快取命中率（與快取讀取總量）
  - 新輸入 Tokens
  - 模型輸出 Tokens（細分思考 Tokens 與回覆 Tokens）
- **各 Model 用量分佈**：依模型分類顯示佔比進度條與輸入／快取／輸出明細。
- **極速增量快取**：透過 Node 內建 `node:sqlite` 建立本地增量索引，僅重新解析有變動的 `.db` 檔案，日常刷新只需十餘毫秒。

---

## 📦 環境需求

- **Google Antigravity**（支援 MCP Apps / Plugins）
- **Node.js 22.5 以上**（建議 **Node.js 24+**，需支援內建 `node:sqlite`）

---

## 🚀 安裝方式（免 `npm install`，即插即用）

本倉庫已包含打包完成的 `dist/server.mjs`（零依賴單檔）與 `dist/dashboard.html`，好友下載後**不需執行任何建置指令**即可直接使用：

### 方法一：使用 Git Clone（推薦）

**Windows (PowerShell)：**
```powershell
git clone https://github.com/ted710317-cloud/antigravity-model-usage.git "$env:USERPROFILE\.gemini\config\plugins\model-usage"
```

**macOS / Linux：**
```bash
git clone https://github.com/ted710317-cloud/antigravity-model-usage.git ~/.gemini/config/plugins/model-usage
```

### 方法二：下載 ZIP 壓縮檔
1. 點擊本頁面右上角 **Code → Download ZIP**。
2. 解壓縮後，將整個資料夾重新命名為 `model-usage`，放入：
   - **Windows**：`C:\Users\<你的使用者名稱>\.gemini\config\plugins\model-usage`
   - **macOS / Linux**：`~/.gemini/config/plugins/model-usage`
3. 確認路徑下直接包含 `plugin.json`、`mcp_config.json` 與 `dist/`。

### 啟用外掛
- 若 Antigravity 已開啟，重新整理或重開視窗後，左側邊欄即會出現 **Model Usage**。
- 也可以在 Antigravity 的 **Plugins** 頁面確認 `model-usage` 已開啟。

---

## 🛠️ 開發與重新打包

如果你想自行修改介面（`src/ui.ts`、`src/ui.css`、`src/ui.html`）或掃描邏輯（`src/scanner.mjs`、`src/server.mjs`）：

```bash
npm install
npm run build
```

---

## 🔒 隱私與安全說明

- 本外掛僅在你的電腦本機以**只讀模式**掃描 `~/.gemini/antigravity/conversations/*.db`。
- 不會連線任何外部伺服器，也不會上傳任何對話內容或 Token 數據。
- 個人設定（`settings.json`）與快取索引（`usage_cache.db`）皆儲存在 Antigravity 分配的 `${PLUGIN_DATA}` 目錄中。
