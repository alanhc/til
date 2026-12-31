---
title: PCIe 降寬實例：LnkSta 顯示 downgraded 時怎麼判斷
sidebar_label: PCIe 降速與降寬除錯
tags: [linux, pcie, lspci, gpu, debug]
---

# PCIe 降寬實例：LnkSta 顯示 downgraded 時怎麼判斷

`lspci` 說 GPU 的速度和寬度都 `(downgraded)`，這是故障嗎？這篇用自己桌機上的一張 RTX 3060 走一遍判斷過程。結論是：**速度下降是閒置省電，寬度下降才要查。** 分辨的方法是加上負載再看一次，並且把上游 port 一起看。

| 項目 | 內容 |
| --- | --- |
| 主機板 | Intel W680 晶片組 |
| 被查的卡 | RTX 3060，`08:00.0`，接在晶片組（PCH）的插槽 |
| 對照組 | RTX 5070 Ti，`01:00.0` |
| 系統 | Linux 7.0，NVIDIA driver 580 |

## 第一眼：速度和寬度都 downgraded

```bash
sudo lspci -vvv -s 08:00.0 | grep -E 'LnkCap:|LnkSta:'
```

```text
LnkCap: Port #0, Speed 8GT/s, Width x16, ASPM L0s L1, Exit Latency L0s <512ns, L1 <4us
LnkSta: Speed 2.5GT/s (downgraded), Width x2 (downgraded)
```

- **LnkCap**：這個裝置宣告的能力上限。
- **LnkSta**：link 現在實際協商出來的速度和寬度。

沒有加 `sudo` 的話，`lspci` 通常讀不到這些欄位。速度和寬度也可以從 sysfs 讀，不需要 root：

```bash
cd /sys/bus/pci/devices/0000:08:00.0
grep . current_link_speed max_link_speed current_link_width max_link_width
```

## 看上游：link 有兩端

GPU 支援 x16，不代表插槽有 x16。先找出它接在哪個 port：

```bash
readlink -f /sys/bus/pci/devices/0000:08:00.0
# /sys/devices/pci0000:00/0000:00:1c.4/0000:08:00.0
```

上游是 `00:1c.4`，一個 PCH Root Port。兩端放在一起比：

| | 速度上限 | 寬度上限 | 目前寬度 |
| --- | --- | --- | --- |
| `00:1c.4` PCH Root Port | 8 GT/s | **x4** | x2 |
| `08:00.0` RTX 3060 | 16 GT/s（sysfs） | x16 | x2 |

所以合理的期望值是 **8 GT/s x4**，不是 x16。即使用這個標準，現在的 x2 還是少了一半。

:::note
同一張卡，`lspci` 的 LnkCap 顯示 8GT/s，sysfs 的 `max_link_speed` 卻是 16 GT/s；`nvidia-smi` 則回報目前最高 Gen3、GPU 本身最高 Gen4。數字來源不同，不要只看一個就下結論。
:::

## 加上負載再看一次

閒置的 GPU 會降低 link 速度省電。要證明「速度低只是省電」，就讓它忙起來再讀一次：

| RTX 3060 | 速度 | 寬度 | P-state | GPU 使用率 |
| --- | --- | --- | --- | --- |
| 閒置 | 2.5 GT/s | x2 | P8 | 0% |
| 主機記憶體複製到 GPU | **8 GT/s** | **x2** | P2 | 100% |
| `llama-bench` 推論 | **8 GT/s** | **x2** | P2 | 98–99% |
| 負載結束後 | 2.5 GT/s | x2 | P8 | 0% |

- **速度**：有負載就升到插槽的上限，結束後降回去，所以是省電。
- **寬度**：從頭到尾都是 x2，負載救不回來，所以是真的降寬。

自己重跑時，一邊觀察、一邊加負載：

```bash
watch -n 1 'nvidia-smi --query-gpu=pci.bus_id,pstate,utilization.gpu,pcie.link.gen.current,pcie.link.width.current --format=csv'
```

### 踩到的坑：負載根本沒跑起來

第一次測試時，我對本機的推論服務送請求當作負載，結果速度一直停在 2.5 GT/s，差點得出「有負載也不升速」的結論。真正的原因是 API 回了 401，請求沒有進到 GPU，使用率全程是 0%。

所以**看 LnkSta 時要同時看 GPU 使用率**，確認負載真的在跑。

## 用頻寬驗證

協商結果要跟實際頻寬對得上。Gen3 每條 lane 是 8 GT/s，用 128b/130b 編碼：

```text
每條 lane = 8 × 128/130 ÷ 8 ≈ 0.985 GB/s
```

| 卡 | Link | 理論上限 | 實測（主機 → GPU） |
| --- | --- | --- | --- |
| RTX 3060 | Gen3 x2 | 約 1.97 GB/s | **1.66 GB/s** |
| 同一插槽若為 x4 | Gen3 x4 | 約 3.94 GB/s | － |
| RTX 5070 Ti | Gen5 x16 | 約 63 GB/s | 23.73 GB/s |

3060 的實測值低於 x2 的上限，跟 x2 的判斷一致。5070 Ti 離理論值還很遠，這個簡單測試只用單一執行緒做同步複製，測不出它的極限，這裡只用來確認測試方法本身沒有卡在 2 GB/s 以下。

## 還不知道的事

降寬的**原因還沒確認**。AER 的錯誤計數都是 0：

```bash
grep TOTAL /sys/bus/pci/devices/0000:08:00.0/aer_dev_*
```

但這不能排除接觸不良，因為壞掉的 lane 可能在 link training 時就被捨棄，之後用剩下的 lane 正常傳輸，不會累積錯誤。

接下來的排查順序，從不用動硬體的開始：

1. 查主機板手冊和 BIOS：這條插槽的 lane 有沒有跟其他插槽或 M.2 共用。
2. 關機後重插、清潔金手指；有轉接線或 riser 就先拿掉。
3. 交叉測試：把卡換到別的插槽，或在同一插槽換別張卡，分辨問題跟著卡走還是跟著插槽走。

## 判斷流程

```mermaid
flowchart TD
  A["LnkSta 顯示 downgraded"] --> B["查上游 port<br/>算出兩端都支援的上限"]
  B --> C["加負載，並確認 GPU 使用率"]
  C --> D{"速度有升到上限？"}
  D -- 有 --> E["速度低是閒置省電"]
  D -- 沒有 --> F["真的降速：查訊號、BIOS 設定、AER"]
  C --> G{"寬度等於上限？"}
  G -- 是 --> H["寬度正常"]
  G -- 否 --> I["真的降寬：查 lane 共用、重插、交叉測試"]
```

## 練習題

題號對應 [openbmc-ipmi-lab](https://github.com/alanhc/openbmc-ipmi-lab) README 的練習 7，指令也在那裡。

**第 10 題：`LnkSta` 顯示 `(downgraded)`，怎麼證明速度低是省電，不是故障？**

<details>
<summary>第 10 題答案</summary>

把「閒置省電」當成假設，設計一個可以推翻它的測試：

1. **閒置時記錄一次**：2.5 GT/s，P8，使用率 0%。
2. **加負載再讀一次**，同時確認 GPU 使用率真的上升。
3. **停掉負載再讀一次**。

| 結果 | 代表 |
| --- | --- |
| 有負載時升到兩端都支援的上限，結束後降回去 | 假設成立，是省電 |
| 使用率接近 100%，速度仍然停在低速 | 假設錯了，是真的降速，接著查訊號、BIOS 設定和 AER |
| 速度沒變，但使用率是 0% | 測試無效，負載沒有跑起來，不能下結論 |

這張 RTX 3060 有負載時升到 8 GT/s，結束後回到 2.5 GT/s，所以速度低是省電。這個測試只證明了速度沒問題，寬度要分開判斷。

</details>

**第 11 題：寬度的合理上限是多少？為什麼不能只看 GPU 的 `LnkCap`？**

<details>
<summary>第 11 題答案</summary>

**合理上限是 link 兩端寬度上限中較小的那個。** 這個例子是 `min(x16, x4) = x4`。

`LnkCap` 只說明那一個裝置自己的能力。link 由兩端協商，插槽只接了 4 條 lane 時，GPU 支援 x16 也用不到。只看 GPU 的 `LnkCap` 會有兩種誤判：

- 把 x4 當成故障，其實那已經是這條插槽的上限。
- 以為少了 14 條 lane，其實跟合理上限 x4 相比，少的是 2 條。

所以要用 `readlink -f` 找到上游 port，兩端一起看。這裡實際是 x2，低於 x4，而且加了負載也不變，才能說是真的降寬。

上游 port 回報的上限也不一定等於插槽實際的接線，最後還是要對照主機板手冊。

</details>

## 延伸閱讀

- [PCIe Retimer](../BMC/retimer.md)
- [Linux 核心除錯案例分析](kernel_debugging.md)
