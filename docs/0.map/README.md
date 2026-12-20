---
title: 知識地圖
sidebar_label: 知識地圖（總表）
sidebar_position: 0
---

# 知識地圖

整個知識庫的入口。文章依主題分成九類，每類會逐步長出自己的**文章索引**與**名詞表**。

六個分類（Android、AI、BMC、Embedded、效能 Benchmark、職涯生活）已有索引與名詞表，DSA、投資理財、工具其他只有索引，其餘標「待建」——等該類文章累積到「靠側邊欄找不到東西」的程度再補，不預先建空殼。

## 分類總表

| 分類 | 內容 | 起點 | 索引 | 名詞表 |
|---|---|---|---|---|
| **Android / Pixel** | AOSP 建置、boot flow、TF-A、Pixel 刷機、SELinux、Root | [android.md](../Android/android.md) | [Android 系列索引](android_index.md) | [Android 名詞表](android_glossary.md) |
| **AI / Agent** | Claude Code / Skills、MCP、Gemini、本地推論（Ollama、Jan AI）、AI 應用與文章 | [AI.md](../AI/AI.md) | [AI 系列索引](ai_index.md) | [AI 名詞表](ai_glossary.md) |
| **BMC** | OpenBMC、CanopyBMC、IPMI / Redfish、sensor / thermal、Yocto | [BMC/openbmc_boot_flow.md](../BMC/openbmc_boot_flow.md) | [BMC 系列索引](bmc_index.md) | [BMC 名詞表](bmc_glossary.md) |
| **Linux / 系統** | Kernel、kernel 除錯（Oops／crash dump）、device tree / driver、systemd、D-Bus、memory、Ubuntu 指令、GRUB、Docker | [Linux/Linux.md](../Linux/Linux.md) | 走 `Linux/` 資料夾側邊欄 | [Linux 核心名詞表](../Linux/linux-kernel-terms.md) |
| **Embedded / 韌體 / 硬體** | Bootloader、firmware testing / image management、Raspberry Pi、晶片與半導體、矽後驗證與半導體量產測試 | [embedded.md](../Embedded/embedded.md) | [Embedded 系列索引](embedded_index.md) | [Embedded 名詞表](embedded_glossary.md) |
| **DSA / 演算法** | Linked List、hash / LRU、樹與堆積、圖與 BFS/DFS、二分與排序、DP／回溯、雙指標／單調堆疊、位元與環形緩衝 | [DSA/Linked_List/0.linked_list.md](../DSA/Linked_List/0.linked_list.md) | [DSA 系列索引](dsa_index.md) | — |
| **效能 / Benchmark** | CPU DVFS、power / browser benchmark、codec 判讀、PMU/Ftrace/EMI 三層觀測 | [benchmark.md](../perf/benchmark.md) | [效能 Benchmark 索引](perf_index.md) | [效能 Benchmark 名詞表](perf_glossary.md) |
| **投資 / 理財** | 投資計劃、個股風險、程式交易、酒田戰法、房、銀行操作 | [投資.md](../investing/投資.md) | [投資理財索引](investing_index.md) | — |
| **職涯 / 生活 / 學習** | 組織與問責、面試、學習方法、說不、人際、健康、簡報、英文、書與電影 | [career.md](../career/career.md) | [職涯生活索引](career_index.md) | [職涯生活名詞表](career_glossary.md) |
| **工具 / 其他** | Obsidian、Supabase、Cloudflare、n8n、爬蟲、資安、side projects | [tools.md](../tools/tools.md) | [工具與其他索引](tools_index.md) | — |

篇數量級（有索引的分類直接取索引收錄數，跨分類文章會在兩邊各算一次）：Android ≈ 81、AI ≈ 44、BMC ≈ 42、Embedded ≈ 41、工具其他 ≈ 25、DSA ≈ 19、職涯生活 ≈ 19、Linux ≈ 13、投資 ≈ 8、效能 ≈ 7。

## 關於作者

[關於我](about.md)——工作範圍、技術主軸、代表性筆記與聯絡方式。

## 這個站

[這個 TIL 站是怎麼運作的](til.md)——內容分佈、找東西的入口、從寫完到上線的流程與踩過的坑。

## 開源貢獻

[開源貢獻紀錄](contributions.md)——GitHub PR、AOSP Gerrit、OpenBMC Gerrit 三邊的貢獻與合入狀態，
附可重跑的查詢指令。它不是文章索引，但同屬「從一個入口找到東西」這層，所以放這個資料夾。

## 索引與名詞表的分工

兩者刻意分開，因為回答的是不同問題：

- **索引（`<主題>_index.md`）**——「這個主題有哪些文章、我該從哪篇開始讀？」依子主題分節的文章清單，每篇一句話說明內容，最後附建議閱讀順序。
- **名詞表（`<主題>_glossary.md`）**——「這個縮寫是什麼意思？在哪篇有講？」名詞定義加上出處連結，讓你從一個陌生的詞反查回原始筆記。

## 為什麼需要這層

筆記依主題放在 `docs/` 底下的資料夾（例如 `android/`、`investing/`、`tools/`），但側邊欄只能照資料夾與檔名排列。索引與名詞表補上檔名給不了的東西：主題分組、閱讀順序、以及從名詞反查文章的能力。

## 維護慣例

- 新增索引／名詞表時放這個資料夾，命名為 `<主題>_index.md` 與 `<主題>_glossary.md`，並在上面的總表補一列。
- 新筆記放進對應的主題資料夾，不要放在 `docs/` 根目錄；搬移既有筆記時在 `docusaurus.config.js` 的 client-redirects 補一條舊網址導向。
- 從這裡連到筆記要用相對路徑（`../<資料夾>/xxx.md`）。`onBrokenMarkdownLinks: 'throw'` 會讓連結錯誤直接 build 失敗。
- 有些文章跨分類（ATF 同屬 Android 與 Embedded、`ai_bmc.md` 同屬 AI 與 BMC）。總表只指向各類索引，不列個別文章，所以重複歸類的問題留給各類索引自己決定。
