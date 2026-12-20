---
title: 這個 TIL 站是怎麼運作的
sidebar_label: 關於這個站
sidebar_position: 16
---

# 這個 TIL 站是怎麼運作的

TIL 是 Today I Learned 的縮寫：今天學到什麼就寫一篇。這個站收的就是這類筆記，
大多是工作與 side project 邊做邊記下來的，以繁體中文為主，目前三百多篇。

這篇講三件事：裡面有什麼、怎麼找東西、以及一篇筆記從寫完到上線經過哪些步驟。

## 裡面有什麼

主題跟著手上的工作走，所以分佈不平均：

- **Android / Pixel** 與 **開機流程**：AOSP 建置、TF-A、AVB、各平台 boot flow
- **BMC** 與 **Embedded**：OpenBMC、IPMI／Redfish、bootloader、韌體測試、半導體
- **AI / Agent**：Claude Code、MCP、本地推論
- **Linux**、**效能 Benchmark**、**DSA**
- **職涯生活**、**投資理財**、**工具雜項**

每類的篇數與入口整理在 [知識地圖](README.md)。

## 怎麼找東西

側邊欄照資料夾與檔名排列，篇數一多就不好找，所以多了幾種入口：

- **[知識地圖](README.md)**：每個主題一份**索引**（有哪些文章、建議從哪篇讀起）
  與一份**名詞表**（看到陌生的縮寫，反查是哪篇講的）。
- **全站搜尋**：右上角的搜尋框。
- **`llms.txt`／`llms-full.txt`**：build 時一起產生的純文字版全站內容，
  丟給 LLM 當參考資料比一頁頁爬省事。
- **離線閱讀**：站台是 PWA，安裝到桌面或手機後沒有網路也能讀。

## 一篇筆記怎麼上線

整個站是一個 Docusaurus 專案，原始檔放在 GitHub 的 `alanhc/til`。
**push 到 `main` 就等於發佈**，中間沒有人工審核的關卡，所以檢查都放在 push 之前。

```mermaid
flowchart LR
  A[寫 Markdown] --> B[git commit]
  B --> C{pre-push hook}
  C -->|機密掃描| D{preflight}
  D -->|lint + build| E[push 到 main]
  E --> F[自架機器每 5 分鐘輪詢]
  F --> G[build 後推到 gh-pages]
  G --> H[GitHub Pages 上線]
```

### 寫

筆記就是 `docs/` 底下的 Markdown，依主題放資料夾。平常用 Obsidian 編輯，
所以檔案都是本機純文字，可以直接進 Git 版控。

### push 前：兩道檢查

repo 附了一個 pre-push hook，跑一次 `git config core.hooksPath .githooks` 就會啟用：

1. **機密關鍵字掃描**：只掃這次要推上去的新增行，比對一份關鍵字清單，命中就中止並列出
   `檔案:行號`。誤判可以加進允許清單並註明原因。
2. **preflight**：`markdownlint` 加上完整的 `docusaurus build`。
   設定裡開了 `onBrokenLinks: 'throw'`，壞掉的連結會直接讓 build 失敗，
   在本機就抓到，不會等到上線才發現。

### push 後：自架機器 build

GitHub Pages 讀的是 `gh-pages` 分支。一台家裡的 Mac mini 用 launchd 每 5 分鐘檢查一次
`origin/main`，有新 commit 就 lint、build，再把產出推到 `gh-pages`。
所以 push 後大約五分鐘內上線。

原本是用 GitHub Actions build，後來改成自架；workflow 檔還留在 repo 裡，只是停用了。

## 踩過的坑

- **文件是 MDX，不是純 Markdown**。`<https://...>` 這種角括號自動連結會被當成 JSX 標籤而 build
  失敗，網址要直接寫，不加括號。
- **SVG 裡的中文變方塊**。圖片最佳化插件會把所有圖轉成點陣圖，build 機器沒有中文字型，
  SVG 裡的字就壞了。解法是讓 SVG 跳過轉檔，原樣交給瀏覽器畫，順便保住深淺色切換。
- **搬檔就斷網址**。筆記搬資料夾後，舊網址要在 `docusaurus.config.js` 的
  client-redirects 補一條導向，不然外部連進來的會 404。

## 寫作原則

這是公開網站，所以工作相關的筆記預設做**去識別化**：講技術原理與通用流程，
不寫非公開的路徑、檔名、內部工具或專案代號。真的公開的資訊（上游 kernel、AOSP、
U-Boot 等）就正常寫並附來源。

repo 根目錄的 `AGENTS.md` 把這些規則寫成文字，給協助整理筆記的 coding agent 讀。
