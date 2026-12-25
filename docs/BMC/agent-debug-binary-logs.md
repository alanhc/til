---
title: 讓 AI agent 只憑 binary 和 log 除錯 OpenBMC
sidebar_label: Agent 除錯：binary + log
---

# 讓 AI agent 只憑 binary 和 log 除錯 OpenBMC

## 這篇在做什麼

把一整包 log 丟給模型問「哪裡壞了」，常會得到聽起來合理、但沒有根據的答案。這篇記錄另一種做法：**腳本從 binary 和 log 取出事實，agent 只負責提出假設，再用實驗驗證**。

起點是 OSFC 2026 的演講 [Agentic AI Software Debugging in OpenBMC](https://www.osfc.io/2026/talks/agentic-ai-software-debugging-in-openbmc-extracting-ground-truth-from-binaries-to-eliminate-hallucinations/)（Chunhui Jia）。以下的程式與測試是我和 Claude Code 自己做的，不是演講的實作；我把除錯步驟整理成一個 skill，放在 [alanhc/openbmc-debug-skills](https://github.com/alanhc/openbmc-debug-skills)。

過程分三段：先用自己埋的 bug 練習，再換成公開的 OpenBMC image，最後在上游程式碼裡遇到一個真的 bug。

---

## 一、先用一個埋好的 bug 說明

一個模擬的 PSU 監控程式，D-Bus 與硬體都是假的。熱插拔換了一顆不同型號的 PSU 之後，log 變成這樣：

```text
INFO Monitor started
INFO PSU status OK
INFO PSU presence updated, serial 2002
ERROR PEC mismatch: got 0x1f expected 0x9e
ERROR PEC mismatch: got 0x1f expected 0x9e
```

只看 log，很容易懷疑 PSU 或 I2C 線路。但 PEC 檢查只是**錯誤浮現的地方**。真正的原因在上游：

```cpp
busEmit("PresenceChange");                  // 發送端，少了一個 d
busMatch("PresenceChanged", rescanEntity);  // 訂閱端
```

名稱對不上，`rescanEntity` 從未執行，程式一直拿舊型號的 driver 去驗新 PSU 的資料。

### 靜態分析的盲點

這條因果鏈中間斷了兩次，而且都斷在 OpenBMC 很常見的寫法上：虛擬函式、callback、[D-Bus](./dbus.md) 訊號。組合語言裡只看得到「跳到某個暫存器指的位址」，看不到目標是誰。所以腳本不猜，而是替每條呼叫關係標上可信程度：

| 標籤 | 意思 |
|---|---|
| certain | binary 裡的直接呼叫；不代表這次真的有執行 |
| registered | 函式位址被當成參數傳出去，例如註冊 callback |
| candidate | 間接呼叫的可能目標 |
| observed | 用 gdb 追蹤時實際看到 |

在這個例子裡，把這幾種證據和正常版本放在一起比，答案就出來了：

```text
[registered] startMonitor -> rescanEntity  (via busMatch)
[observed]   busEmit -> NOTHING (never executed)
[observed]   processPecStatus -> AcmePsu::expectedPec x3
!! 'PresenceChange' has no subscriber; closest: ['PresenceChanged']
log anchors missing in failing run: ['rescanEntity']
```

最後一行特別有用：**沒有出現的 log 也是證據。**

### 改對字就好了嗎

把 `d` 補回去，demo 就正常了。但真正的 D-Bus 是非同步的，所以我又寫了一個很小的模型檢查器，把「換 PSU、送訊號、讀資料、檢查」的各種先後順序全部跑過（最多兩次熱插拔），並檢查兩件事：

- **不誤報**：硬體正常時不會報 PEC 錯誤
- **能恢復**：換完 PSU 之後，最終能回到正常狀態

| 設計 | 不誤報 | 能恢復 |
|---|---|---|
| 只修名稱，D-Bus 非同步 | ✗ | ✓ |
| 只加檢查（PSU 或 driver 已變就跳過），名稱仍錯 | ✓ | ✗ |
| 修名稱 + 加檢查 | ✓ | ✓ |

第二列值得留意：只驗證「錯誤訊息不見了」的話，它會過關，實際上是把故障藏起來。後來我另外加了一條規則：連續跳過數次就升級成 ERROR。

模型檢查只保證模型裡的情況，模型漏掉的行為它不會知道。

---

## 二、換成真的 OpenBMC image

練習程式有符號、沒最佳化，出貨的 image 則是**移除符號的 32-bit ARM**，原本的方法幾乎都不能用。

幸好 OpenBMC 的 `lg2` 用了 C++20 的 `std::source_location`，會把檔名、行號、函式名編進 binary，移除符號也還在。同樣的資訊在 [journal](./event_log.md) 裡就是 `CODE_FILE`、`CODE_LINE`、`CODE_FUNC` 三個欄位。這帶來兩個好處：

- 只拿到純文字 log，也能對回原始碼的檔案與行號
- journal 保留的欄位可以當標準答案，用來量腳本準不準

我用 OpenBMC CI 2026-12-25 的 Romulus image 在 QEMU 開機，只給腳本 log 文字，比對 59 筆 `lg2` log：

| 結果 | 筆數 |
|---|---|
| 對到正確的檔案與行號 | 37（其中 4 筆同時列出其他候選） |
| 只找到呼叫位址 | 14 |
| 沒找到 | 8 |
| 對錯位置 | 0 |

腳本是看著這批 log 改進的，換別的 image 結果可能較差。

---

## 三、遇到一個真的 bug

同一份 journal 裡，`phosphor-network-manager` 第一次開機時想設定唯一的主機名稱，但 QEMU 裡沒有序號，inventory 也查不到網卡：

```text
First boot detected, setting unique hostname
No BMC item found in inventory
BMC Serial Number not available, falling back to MAC address
No network interface found in inventory
Neither Serial Number nor MAC Address available, cannot set unique hostname
```

失敗本身是環境造成的，不奇怪。奇怪的是失敗**之後**：反組譯顯示程式印完錯誤仍然繼續往下，建立了「已設定過」的標記檔。重啟服務後，log 變成：

```text
Hostname already set on previous boot, skipping
```

也就是說，**第一次失敗，以後就不再嘗試**。[上游原始碼](https://github.com/openbmc/phosphor-networkd/blob/fadcafc/src/hostname_manager.cpp#L46-L48)證實了這一點：

```cpp
lg2::info("First boot detected, setting unique hostname");
setUniqueHostname();
markHostnameSet();   // 不管上一行有沒有成功
```

### 已經有人在修

動手修之前先查上游，發現 Gerrit 上已經有一個修正：[98253](https://gerrit.openbmc.org/c/openbmc/phosphor-networkd/+/98253)。所以我沒有另送 patch，而是去驗證 reviewer 提出、還沒有答案的兩個問題。用 OpenBMC SDK 編譯修正前後的版本，在 QEMU 裡比較：

| 情境 | 結果 |
|---|---|
| 不經過 networkd，直接向 `systemd-hostnamed` 設定名稱 | 使用者的名稱會被改掉（`admin-bmc` 變成 `admin-bmc-SN123`） |
| 透過 API 設定一個和目前相同的名稱 | 沒有寫進設定，重開機後變回 `localhost` |

第二個問題的原因是 `SystemConfiguration::hostName()` 發現名稱相同就提早返回。拿掉這個判斷後，QEMU 測試通過，既有單元測試也沒有失敗（193 通過、1 略過）；我沒有為它新增單元測試。第一個問題則還在。

這些結果與建議的 diff 已經留言到該 Gerrit change，並註明有 AI 協助。寫這篇時還沒有回覆，也還沒有合併。

---

## 四、skill 真的有幫助嗎

我找了沒看過答案的 agent 來測，每種組合只跑一次：

| 案例 | 模型 | 沒有 skill | 有 skill |
|---|---|---|---|
| 風扇控制 | 較強 | 解出 | 未比較 |
| PSU 現場 log | 較強 | 解出 | 解出 |
| PSU 現場 log | 較小（Haiku） | 漏掉潛在的訊號名稱 bug、沒做實驗，還斷言 PSU 正常 | 找到該 bug，並重播事件驗證 |

較強的模型本來就會做，差別出現在較小的模型。樣本這麼少，只能說方向看起來對，不能當成效能數據。

PSU 現場 log 這題是故意設計成**證據不足**的：程式裡有真的 bug，但它不是這次事件的原因。所以 skill 要求報告分開寫「已確認」「推論」「未知」，不能把找到的第一個 bug 就當成答案。

---

## 帶得走的重點

1. **報錯的地方，通常不是出錯的地方。** 往上游找，尤其是 callback 和訊號。
2. **沒出現的 log 也是證據。** 和正常版本比對最快。
3. **每個結論都標明怎麼知道的。** 直接呼叫、可能目標、實際觀察到，是三種不同的可信度。
4. **錯誤訊息消失不等於修好。** 要另外檢查系統能不能恢復。
5. **動手修之前先查上游。** 幫忙驗證現有的修正，可能比多送一個 patch 有用。

## 限制

- x86-64 腳本只支援有符號、非 PIE、接近 `-O0` 的程式。
- ARM 腳本只處理 `lg2` 的 log，不會產生呼叫圖，也不支援 Thumb 與 AArch64。
- 真實 image 只測過 Romulus 一種。

## 延伸閱讀

- [BMC 除錯手法](./debug.md)：gdbserver 與 coredump
- [Network](./network.md)：phosphor-networkd
- [在自己的筆電上開機 GB200 NVL 的 BMC firmware](./gb200nvl-qemu.md)：另一個 QEMU 平台
