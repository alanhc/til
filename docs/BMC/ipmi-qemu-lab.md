---
title: "用 QEMU 練習 IPMI SDR 與 SEL"
sidebar_label: "IPMI 練習環境（QEMU）"
tags: [bmc, ipmi, ipmitool, qemu, openbmc]
---

# 用 QEMU 練習 IPMI SDR 與 SEL

想練 `ipmitool sdr` 和 `ipmitool sel`，不需要一台真的伺服器。這篇用 QEMU 開一台 OpenBMC，再從自己的電腦透過網路（RMCP+）下 IPMI 指令。不用自己 build OpenBMC，image 直接用 OpenBMC CI 產出的版本。

腳本與練習題放在 [alanhc/openbmc-ipmi-lab](https://github.com/alanhc/openbmc-ipmi-lab)。SDR、SEL、FRU 的觀念見 [IPMI](./ipmi.md)，這篇專注在動手做。

文中的輸出都是實際跑出來的：

| 項目 | 版本 |
| --- | --- |
| QEMU | 8.2.2（Ubuntu 套件） |
| ipmitool | 1.8.19 |
| OpenBMC | `romulus`，2026-12-31 的 CI build |

## 啟動

```bash
sudo apt install qemu-system-arm ipmitool sshpass curl
git clone https://github.com/alanhc/openbmc-ipmi-lab
cd openbmc-ipmi-lab
./ipmi-lab.sh start
```

第一次會下載 32 MB 的 image，實測大約 1 分鐘後 IPMI 就有回應。腳本做的事等同這個指令：

```bash
qemu-system-arm -M romulus-bmc -m 256 -display none -monitor none \
  -serial file:console.log \
  -drive file=romulus.mtd,format=raw,if=mtd \
  -net nic -net user,hostfwd=:127.0.0.1:2232-:22,hostfwd=:127.0.0.1:8453-:443,hostfwd=udp:127.0.0.1:6230-:623
```

最容易漏掉的是最後一段：**IPMI over LAN 走 UDP 623，要寫 `hostfwd=udp:`**。只轉發 22 和 443 的話，SSH 和 Redfish 會通，`ipmitool` 卻連不上。

接著設一個 alias：

```bash
alias ipmi='ipmitool -I lanplus -C 17 -H 127.0.0.1 -p 6230 -U root -P 0penBmc'
ipmi mc info
```

`root`／`0penBmc` 是 OpenBMC 開發用 image 的公開預設帳密，所以 port 只綁在 `127.0.0.1`。

## 練習一：SDR

```bash
ipmi sdr info
ipmi sdr elist all
ipmi sdr get BootProgress
ipmi sdr get fan0
ipmi sdr type Fan
```

`sdr elist all` 會列出 157 筆，節錄幾行：

```text
BootProgress     | 02h | ok  | 34.1 |
cpu0             | 08h | ns  |  3.1 | Disabled
dimm0_temp       | 1Bh | ns  | 32.17 | Disabled
cpu0             | 00h | ns  |  3.1 | Logical FRU @01h
fan0             | 00h | ns  | 29.1 | Logical FRU @32h
```

試著回答：

1. 五個欄位各是什麼？
2. 大部分是 `ns`，`BootProgress` 卻是 `ok`，為什麼？
3. `cpu0` 為什麼出現兩次？`fan0` 查得到，`sdr type Fan` 為什麼卻是空的？

## 練習二：SEL

先在 BMC 上製造一筆事件。`./ipmi-lab.sh event` 會登入 BMC 執行：

```bash
busctl call xyz.openbmc_project.Logging /xyz/openbmc_project/logging \
  xyz.openbmc_project.Logging.Create Create "ssa{ss}" \
  xyz.openbmc_project.Common.Error.InternalFailure \
  xyz.openbmc_project.Logging.Entry.Level.Error 0
```

它回傳 `/xyz/openbmc_project/logging/entry/3`，而 SEL 裡也多了 ID 為 3 的一筆：

```text
   1 | 12/31/26 | 22:30:22 CST | System Event #0x90 | Undetermined system hardware failure | Asserted
   2 | 12/31/26 | 22:30:29 CST | System Event #0x90 | Undetermined system hardware failure | Asserted
   3 | 12/31/26 | 22:30:31 CST | System Event #0x90 | Undetermined system hardware failure | Asserted
```

也就是說，在這個 image 上，SEL 是 `ipmid` 從 phosphor-logging 的 entry 轉出來的。接著練習查詢與刪除：

```bash
ipmi sel info
ipmi sel elist
ipmi sel get <ID>
ipmi sel delete <ID>
ipmi sel clear
```

4. 刪掉一筆後，其他筆的 ID 會重排嗎？

另外，`sel clear` 之後 SEL 不會是空的，會剩一筆。那是清空動作自己留下的紀錄，在 D-Bus 上的 `Message` 是 `xyz.openbmc_project.Logging.Cleared`。

### SEL 的文字不一定是真正的原因

上面三筆看起來一模一樣，但到 D-Bus 上查 `Message`，其實是三件不同的事：

| Entry | D-Bus 上的 `Message` |
| --- | --- |
| 1 | `xyz.openbmc_project.State.BMC.RebootCause` |
| 2 | `xyz.openbmc_project.State.BMC.StateChanged` |
| 3 | `xyz.openbmc_project.Common.Error.InternalFailure` |

第 1、2 筆只是 BMC 開機時記下的重開原因，以及狀態變成 `Ready`，並不是硬體壞了。所以在 OpenBMC 上看到 `Undetermined system hardware failure`，先回 BMC 看原始 log：

```bash
busctl get-property xyz.openbmc_project.Logging \
  /xyz/openbmc_project/logging/entry/1 \
  xyz.openbmc_project.Logging.Entry Message
```

## 練習三：raw command

```bash
ipmi raw 0x0a 0x40                   # Get SEL Info
ipmi raw 0x0a 0x43 0 0 0 0 0 0xff    # Get SEL Entry，第一筆
```

第二個指令的回應範例：

```text
 02 00 01 00 02 ad 63 36 6b 00 20 04 12 90 6f 02
 00 00
```

5. 把這 18 bytes 拆成 next record ID、record ID、record type、timestamp、sensor type，再跟 `ipmi sel get` 的結果對照。多 byte 的欄位要注意 byte order。

## 這個環境做不到的事

- **沒有溫度、電壓的讀值**：157 筆 SDR 只有 `BootProgress`、`AttemptsLeft`、`OperatingSystemS` 讀得到。
- **`ipmitool event 1` 會失敗**：回 `Request data length invalid`，所以改用 D-Bus 造事件。
- **`fru print` 沒有內容**：每一項都是 `Device not present`。

練完用 `./ipmi-lab.sh stop` 關機。SEL 會寫進 flash image，關掉再開還在；想從乾淨狀態重來就執行 `./ipmi-lab.sh reset`。

## 延伸閱讀

- [IPMI 驗證實戰（一）：基礎觀念與通用測試方法](./ipmi-validation-1-basics.md)
- [phosphor-sel-logger](./sel_logger.md)
- [在自己的筆電上開機 NVIDIA GB200 NVL 的 BMC firmware](./gb200nvl-qemu.md)
