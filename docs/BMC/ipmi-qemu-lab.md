---
title: "用 QEMU 練習 IPMI 與 OpenBMC 除錯指令"
sidebar_label: "IPMI 練習環境（QEMU）"
tags: [bmc, ipmi, ipmitool, qemu, openbmc]
---

# 用 QEMU 練習 IPMI 與 OpenBMC 除錯指令

想練 `ipmitool`、`busctl`、`journalctl` 這些指令，不需要一台真的伺服器。這篇用 QEMU 開一台 OpenBMC，前三個練習從自己的電腦透過網路（RMCP+）下 IPMI 指令，後三個用情境題練除錯。不用自己 build OpenBMC，image 直接用 OpenBMC CI 產出的版本。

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

試著回答（答案收合在題目下方，先自己想過再展開）：

1. 五個欄位各是什麼？
2. 大部分是 `ns`，`BootProgress` 卻是 `ok`，為什麼？
3. `cpu0` 為什麼出現兩次？`fan0` 查得到，`sdr type Fan` 為什麼卻是空的？

<details>
<summary>第 1 題答案</summary>

以 `dimm0_temp | 1Bh | ns | 32.17 | Disabled` 為例：

| 欄位 | 值 | 意思 |
| --- | --- | --- |
| 1 | `dimm0_temp` | 名稱 |
| 2 | `1Bh` | sensor number，下 Get Sensor Reading 時用的編號 |
| 3 | `ns` | 狀態；`ns` 是沒有有效讀值 |
| 4 | `32.17` | entity ID 與 instance：32 是 Memory Device，17 是第幾個 |
| 5 | `Disabled` | 讀值，這裡沒有讀值可顯示 |

</details>

<details>
<summary>第 2 題答案</summary>

**SDR 只說明「有這個 sensor」，不保證讀得到值。** 直接下 Get Sensor Reading 比較：

```text
ipmi raw 0x04 0x2d 0x02     # BootProgress
 00 40 00 00
ipmi raw 0x04 0x2d 0x1b     # dimm0_temp
 00 20 00 00
```

看第 2 個 byte：

- `0x40`（bit 6）：sensor scanning 已啟用，有讀值，所以是 `ok`。
- `0x20`（bit 5）：reading/state unavailable，所以是 `ns`。

背後的差別在 D-Bus：

- `BootProgress` 對應的物件 `/xyz/openbmc_project/state/host0` 由 BMC 自己的服務提供，host 沒開機也存在，值是 `Unspecified`。
- 這台 BMC 上沒有 `/xyz/openbmc_project/sensors/temperature`，inventory 底下也沒有任何 item。沒有真的 host，就沒有人提供 DIMM 和 CPU 的資料。

所以 `ns` 不等於硬體故障，也可能只是資料來源還沒出現。

</details>

<details>
<summary>第 3 題答案</summary>

因為 SDR 裡不只有 sensor。把 157 筆 SDR 用 `ipmi sdr dump <檔名>` 存下來，依 record type 分類：

| Record type | 筆數 | 內容 |
| --- | --- | --- |
| `0x01` Full Sensor Record | 135 | sensor，有 sensor number 和 sensor type |
| `0x11` FRU Device Locator | 22 | 指出「哪個零件的 FRU 資料在哪裡」，沒有讀值，也沒有 sensor type |

`cpu0` 兩種各有一筆：`08h` 是 sensor，顯示 `Logical FRU @01h` 的是 FRU locator。

`fan0` 只有 FRU locator。`sdr type Fan` 篩的是 sensor type，所以找不到它。`sdr get fan0` 是用名稱找，所以找得到，輸出裡也只有 `Device ID` 和 `Logical FRU Device`，沒有 `Sensor Type`。

</details>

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

<details>
<summary>第 4 題答案</summary>

**不會。** 原本有 1、2、3 三筆，執行 `sel delete 1` 之後剩下 2 和 3。

執行 `sel clear` 後 ID 也沒有從 1 開始，下一筆是 4；把 BMC 關掉再開，仍然接著往下編。在這個 image 上，SEL 的 record ID 跟 phosphor-logging 的 entry 編號相同。

所以寫腳本時不要假設 ID 連續，要用回應裡的 next record ID 往下走，直到 `0xFFFF`。

</details>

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

<details>
<summary>第 5 題答案</summary>

多 byte 欄位都是 little-endian（低位 byte 在前）。前 2 bytes 是 next record ID，後面 16 bytes 才是 SEL record 本身：

| Bytes | 欄位 | 解讀 |
| --- | --- | --- |
| `02 00` | Next record ID | `0x0002` |
| `01 00` | Record ID | `0x0001` |
| `02` | Record type | System event record |
| `ad 63 36 6b` | Timestamp | `0x6b3663ad` = 2026-12-31 14:16:13 UTC |
| `00 20` | Generator ID | `0x2000` |
| `04` | EvM revision | IPMI 2.0 的 event 格式 |
| `12` | Sensor type | System Event |
| `90` | Sensor number | `0x90` |
| `6f` | Event dir／type | bit 7 = 0 是 assertion，`0x6f` 是 sensor-specific |
| `02 00 00` | Event data 1–3 | offset 2，也就是 `Undetermined system hardware failure` |

`ipmitool` 會換成本地時間，所以在台灣看到的是 22:16:13 CST。Completion code 是 `00`（成功）時，`ipmitool raw` 不會印出來。

</details>

## 練習四：感測器沒讀值

題目：I2C bus 12 上應該有一顆溫度感測器，但 D-Bus 上看不到任何溫度。**斷在哪一層？** 這是這個環境裡本來就有的故障，不用自己弄壞。

登入 BMC（`./ipmi-lab.sh ssh`），從 D-Bus 往下一層一層查。每打一個指令前，先想「我要確認什麼」：

```bash
# 1. D-Bus 上有哪些感測器？
busctl call xyz.openbmc_project.ObjectMapper /xyz/openbmc_project/object_mapper \
  xyz.openbmc_project.ObjectMapper GetSubTreePaths sias \
  /xyz/openbmc_project/sensors 0 1 xyz.openbmc_project.Sensor.Value

# 2. 其他感測器讀得到值嗎？（對照組）
P=/xyz/openbmc_project/sensors/voltage/vbat
S=$(busctl call xyz.openbmc_project.ObjectMapper /xyz/openbmc_project/object_mapper \
  xyz.openbmc_project.ObjectMapper GetObject sas $P 0 | cut -d\" -f2)
busctl introspect $S $P
busctl get-property $S $P xyz.openbmc_project.Sensor.Value Value

# 3. kernel 有沒有建立 hwmon？
grep . /sys/class/hwmon/*/name

# 4. device 有沒有建立、driver 有沒有綁上？
cat /sys/bus/i2c/devices/12-004c/name
ls /sys/bus/i2c/devices/12-004c/driver

# 5. driver 為什麼失敗？
dmesg | grep 12-004c

# 6. 晶片有沒有回應？（位址是 7-bit）
i2cdetect -y 12
i2cget -y 12 0x4c 0x00
```

:::note
很多教學會用 `busctl tree xyz.openbmc_project.HwmonTempSensor`，那是 dbus-sensors 的服務。`romulus` 用的是 phosphor-hwmon，服務名稱是 `xyz.openbmc_project.Hwmon-<一長串 hash>.Hwmon1`，可以用 `busctl list | grep -i hwmon` 找到。

對風扇那個服務下 `busctl tree`，實測等了 70 秒才有回應，當時它正停在 kernel 讀風扇轉速的函式 `rpm_show`。問 ObjectMapper 不必等該服務回應，1 秒就有結果，所以上面用 ObjectMapper。
:::

6. 斷在哪一層？證據是哪一行輸出？

<details>
<summary>第 6 題答案</summary>

| 步驟 | 看到什麼 | 所以 |
| --- | --- | --- |
| 1 | 只有 `fan0`–`fan2` 和 `vbat`，沒有溫度 | 不是所有感測器都不見，只缺溫度 |
| 2 | `d 1.8765` | D-Bus 這條路正常，往下查 |
| 3 | 只有 `aspeed_pwm_tacho`、`iio_hwmon_battery` | kernel 沒有這顆的 hwmon，userspace 沒東西可讀 |
| 4 | 名稱是 `w83773g`，`driver` 不存在 | device tree 有描述它，但 driver 沒綁上 |
| 5 | `w83773g 12-004c: error writing config rate register` | driver 有嘗試 probe，寫暫存器時失敗 |
| 6 | 整條 bus 都是 `--`，`Error: Read failed` | `0x4c` 沒有回應 |

**結論：斷在硬體層。** 關鍵證據是第 5 步的 `error writing config rate register`，加上第 6 步整條 bus 都沒有回應。晶片沒有回應，所以 probe 失敗、沒有 hwmon，D-Bus 上也就沒有。在這裡是因為 QEMU 沒有模擬這顆晶片；真機上接著查供電、焊接、I2C mux、pull-up 和位址。

對照 `i2cdetect -y 11`：`0x32` 顯示 `UU`，代表位址已被 driver 占用，是正常的。

</details>

## 練習五：網頁打不開

先登入 BMC，把服務弄壞：

```bash
systemctl stop bmcweb.socket bmcweb.service
```

接著假裝不知道原因，開始查：

```bash
# 1. 在自己的電腦：是連不上，還是有回 HTTP 錯誤碼？
curl -k -u root:0penBmc https://127.0.0.1:8453/redfish/v1/Chassis

# 2. 在 BMC：服務和 socket 有沒有在跑？
systemctl status bmcweb
systemctl is-active bmcweb.socket bmcweb.service

# 3. 是被停掉、crash，還是一直重啟？
journalctl -u bmcweb -b          # -u 指定 unit，-b 只看這次開機，-f 即時追蹤
systemctl show bmcweb -p Result -p ExecMainStatus -p NRestarts -p Restart

# 4. 修復，再重跑第 1 步
systemctl start bmcweb.socket
```

<details>
<summary>練習五各步驟的輸出</summary>

| 步驟 | 看到什麼 | 所以 |
| --- | --- | --- |
| 1 | `curl: (35)`，沒有 HTTP 狀態碼 | 連 TLS 都沒建立，不是帳密問題 |
| 2 | 都是 `inactive`，`status=0/SUCCESS` | 沒在跑，而且是正常結束 |
| 3 | `Stopping bmcweb server...`、`Deactivated successfully`，`Result=success` | 是被停掉的，不是 crash |
| 4 | 帶帳密回 `200`，不帶回 `401` | 恢復正常 |

`curl: (35)` 是因為中間隔著 QEMU 的 port forward；直接連真機時，通常會看到 `Connection refused`。

</details>

7. 怎麼分辨服務是被停掉、crash，還是一直重啟？

<details>
<summary>第 7 題答案</summary>

看 `Result` 和 journal，不要只看 `NRestarts`。前兩列是實測，crash 用 `systemctl kill -s SEGV bmcweb` 製造：

| 情況 | `systemctl` | journal |
| --- | --- | --- |
| 被停掉 | `inactive`，`Result=success` | `Stopping bmcweb server...`、`Deactivated successfully` |
| crash | `failed`，`Result=core-dump`，`ExecMainStatus=11` | `Main process exited, code=dumped, status=11/SEGV` |
| 一直重啟 | `NRestarts` 持續增加，可能停在 `Result=start-limit-hit` | `Started` 和 `Main process exited` 反覆出現 |

**陷阱：`NRestarts=0` 不代表沒有 crash。** 這個 image 的 bmcweb 設定是 `Restart=no`，systemd 不會自動重啟它，所以 crash 之後 `NRestarts` 仍然是 0。先用 `systemctl show bmcweb -p Restart` 確認設定，再決定這個數字有沒有意義。

第三列是有設定 `Restart=` 的服務才會出現的一般情況，在這個 bmcweb 上不會發生。

</details>

8. 為什麼只啟動 `bmcweb.socket` 就夠？

<details>
<summary>第 8 題答案</summary>

因為用了 systemd 的 **socket activation**。`bmcweb.socket` 設定了 `ListenStream=443` 和 `Service=bmcweb.service`，由 systemd 先監聽 443，第一個連線進來時才帶起 `bmcweb.service`。

實測的順序：

1. `systemctl start bmcweb.socket` 之後，socket 是 `active`，service 仍是 `inactive`。
2. 用 `curl` 連一次，回 `200`。
3. 再查一次，兩個都是 `active`。

所以只看到 service 是 `inactive`，不能直接說網頁壞了，要連 socket 一起看。反過來，想真的停掉網頁，兩個都要停；只停 service 的話，下一個連線又會把它帶起來。

</details>

## 練習六：伺服器半夜重開（口述）

這台沒有真的 host，不會有真實的重開事件，適合用來練「看到什麼、代表什麼」：

```bash
ipmi sel elist
ipmi chassis restart_cause
ipmi chassis status
ipmi sensor
ipmi sdr list
```

9. 在 SEL 裡要找哪四種事件？各自接著查什麼？

<details>
<summary>第 9 題答案</summary>

先核對 BMC 的時間準不準，再看重開時間點前後的事件：

| 類型 | 常見關鍵字 | 接著查 |
| --- | --- | --- |
| 電源 | `Power Supply`、`AC lost` | PSU、PDU，同機櫃是否也斷電 |
| 溫度 | `Upper Critical going high` | 風扇、進風溫度 |
| Watchdog | `Watchdog2`、`Hard reset` | OS 可能卡死，查 host 的 kernel log |
| Machine check | `Processor`、`IERR` | CPU、記憶體、PCIe 錯誤 |

再用 `chassis restart_cause` 跟 SEL 互相印證（這個環境回 `unknown`），用 `sensor` 看目前讀值離門檻多遠。

如果 SEL 什麼都沒有，可能是 OS 自己重開（更新、panic），也可能是突然斷電來不及記錄。host 還能開機的話，用 `journalctl -b -1` 看上一次開機的 log。

</details>

BMC 上沒有 `lspci`，GPU 或 PCIe 裝置變慢的練習要在一般電腦上做，見 [PCIe 降寬實例](../Linux/pcie-link-width-debug.md)。

## 這個環境做不到的事

- **沒有溫度、電壓的讀值**：157 筆 SDR 只有 `BootProgress`、`AttemptsLeft`、`OperatingSystemS` 讀得到。
- **`ipmitool event 1` 會失敗**：回 `Request data length invalid`，所以改用 D-Bus 造事件。
- **`fru print` 沒有內容**：每一項都是 `Device not present`。

練完用 `./ipmi-lab.sh stop` 關機。SEL 會寫進 flash image，關掉再開還在；想從乾淨狀態重來就執行 `./ipmi-lab.sh reset`。

## 延伸閱讀

- [IPMI 驗證實戰（一）：基礎觀念與通用測試方法](./ipmi-validation-1-basics.md)
- [phosphor-sel-logger](./sel_logger.md)
- [在自己的筆電上開機 NVIDIA GB200 NVL 的 BMC firmware](./gb200nvl-qemu.md)
