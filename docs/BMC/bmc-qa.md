---
title: "BMC 學習 Q&A：入門自我檢核題與除錯現場的問答"
sidebar_label: "BMC 學習 Q&A"
tags: [bmc, openbmc, qa, debugging, pmbus, i2c, retimer]
---

# BMC 學習 Q&A：入門自我檢核題與除錯現場的問答

這篇把學 BMC 過程中「被問到、或自己卡住過」的問題整理成問答。前半是入門時用來自我檢核的題目，後半是實際除錯時遇到的問題，每題都盡量寫出**為什麼**和**怎麼驗證**，細節則連到對應的主題文章。

---

## 一、入門自我檢核題

### Yocto

**Q：`.bb` 和 `.bbappend` 差在哪？**
`.bb` 是 recipe，定義一個軟體怎麼 fetch、configure、compile、package；`.bbappend` 用來在**不改原檔**的前提下擴充或覆寫既有 recipe（加 patch、改設定、多裝檔案）。客製化平台時幾乎都是寫 `.bbappend`，讓上游 recipe 保持乾淨、好升級。

**Q：meta layer 是什麼？怎麼指定要 build 哪個平台？**
layer 是一組 recipe 與設定的集合（通用的 `meta`、硬體相關的 BSP layer、應用類的 `meta-oe` 等）。`conf/machine/*.conf` 決定目標硬體，`local.conf` 設 `MACHINE`／`DISTRO`，最後 `bitbake <target>`。OpenBMC 用 `TEMPLATECONF` 指到平台的設定模板，再 source 環境腳本。

**Q：build 出來的東西在哪？**
單一 recipe 的安裝結果在 `tmp/work/<machine>/<recipe>/<version>/image/`；整包 image 在 `tmp/deploy/images/<machine>/`。詳見 [Yocto Project](./yocto.md)。

### systemd

**Q：service 和 target 差在哪？設定檔放在哪？**
service 是一個被管理的背景程序（`.service`）；target 是一組 unit 的集合，代表一個系統狀態，類似 SysVinit 的 runlevel（例：`multi-user.target`）。相依關係用 `Requires`（必要）、`Wants`（建議）、`After`（順序）表達。套件裝的放 `/usr/lib/systemd/system/`，管理者自訂的放 `/etc/systemd/system/`。看 log 用 `journalctl -u <service>`。詳見 [systemd](./systemd.md)。

### D-Bus

**Q：object、interface、property、signal 各是什麼？**
object 用 path 識別（`/xyz/openbmc_project/...`）；interface 是這個 object 對外的 API 合約；property 是可讀寫的狀態；signal 是單向、非同步的事件廣播（例：`PropertiesChanged`）。`busctl tree`／`introspect`／`call`／`get-property`／`monitor` 是最常用的五個指令。詳見 [D-Bus](./dbus.md)。

### I2C / SMBus / PMBus

**Q：三者是什麼關係？**
I²C 定義實體訊號與交易；SMBus 在上面加了 PEC（CRC）、timeout 與標準交易型態，用於系統管理；PMBus 再往上定義電源裝置專用的 command code 與資料格式。詳見 [Hardware](./hardware.md)、[PMBus](./pmbus.md)。

**Q：怎麼用 `i2ctransfer` 直接讀溫度感測器和 EEPROM？**
先 `i2cdetect -y <bus>` 看位址：數字代表有裝置回應、`UU` 代表已經被 kernel driver 佔用。EEPROM 若是 16-bit 位址，要先寫兩個 byte 的 offset 再讀：

```bash
i2ctransfer -y <bus> w2@0x50 0x00 0x00 r128
```

TMP75 這類感測器讀回 `0x2710` 時，取高 12 bit 得 `0x271 = 625`，乘上 0.0625°C/LSB ≈ 39.06°C；hwmon 顯示的是放大 1000 倍的整數 `39062`。注意 word 模式的 byte order，詳見 [Spec / Datasheet 判讀](./spec.md)。

**Q：datasheet 寫 0x22，程式卻要填 0x11？**
這是 7-bit 和 8-bit 位址的差別：8-bit 寫法把 R/W bit 也算進去，右移一位才是 Linux 要的 7-bit 位址。詳見 [Schematic 判讀](./schemantic.md)。

### GPIO / ADC

**Q：控制 GPIO 有哪幾種方法？**
libgpiod（`gpioset`／`gpioget`／`gpioinfo`，推薦）、sysfs `/sys/class/gpio`（已 deprecated）、`devmem` 直接寫 SoC register（只適合 debug）。訊號名稱結尾是 `_N` 代表 active-low。

**Q：ADC 換算出來的電壓跟 rail 對不起來？**
例：10-bit ADC、參考電壓 2.5V，讀到 raw 762：

```text
腳位電壓 = 762 / 1023 × 2.5V ≈ 1.862V   ← hwmon 的 in*_input 顯示的就是這個
rail 電壓 = 腳位電壓 × (R1 + R2) / R2
         = 1.862V × (5600 + 1000) / 1000 ≈ 12.3V
```

hwmon 給的是**分壓之後**的腳位電壓，要乘上板上電阻的分壓比才是實際電壓。這個比例常寫在 device tree 或 user space 的設定裡。

### SPI / Flash / 韌體更新

**Q：MTD 是什麼？為什麼不能直接當硬碟寫？**
MTD 是 Linux 給 raw flash（NOR／NAND）用的子系統，沒有 block device 的抽象。flash 寫入前必須先**整個 erase block 擦掉**，所以要用 `flash_erase`／`flashcp` 這類懂 erase 的工具，或確保 `dd` 的 `bs` 對齊 erase block。

**Q：NOR 和 NAND 怎麼選？**
NOR 可以隨機讀、支援 XIP、可靠度高，適合放 bootloader 和 firmware；NAND 容量大、便宜、寫入快，但需要 ECC 與壞塊管理，適合大量資料。

**Q：BMC 韌體燒壞、開不了機怎麼辦？**
最後手段是拆下（或用夾具夾住）SPI NOR flash，用外部燒錄器直接寫回 image。這也是為什麼很多平台會規劃兩份 BMC image（主要＋備援）。詳見 [Flash](./flash.md)。

### IPMI

**Q：SEL、SDR、FRU 各放什麼？**
SEL 是事件日誌（record ID、時間戳、sensor type／number、event data）；SDR 描述每個 sensor 的屬性、換算參數與門檻（**不是讀值本身**）；FRU 是零件的身分資料（製造商、料號、序號），存在 EEPROM。練習方式是用 `ipmitool raw` 送 request，把 response 逐 byte 對照 IPMI spec 解碼。詳見 [IPMI](./ipmi.md)。

---

## 二、除錯現場的問答

### PMBus driver

**Q：VOUT 一直報 error，或讀值的解析度怪怪的？**
pmbus core 在 probe 時會讀 `VOUT_MODE`：只要回傳值不是 `0xff`，就會依 mode bit 檢查 driver 宣告的格式（linear／VID／direct），對不上就回 `-ENODEV`。如果晶片每個 rail 可以設不同格式，常見做法是在 driver 的 `read_word_data` hook 裡攔截 `PMBUS_VOUT_MODE`，直接回 `PB_VOUT_MODE_DIRECT`，同時把 `format[PSC_VOLTAGE_OUT]` 設成 `direct`。上游有不少 driver 這樣寫，例如 [`mpq8785.c`](https://github.com/torvalds/linux/blob/master/drivers/hwmon/pmbus/mpq8785.c)，常數定義在 [`pmbus.h`](https://github.com/torvalds/linux/blob/master/drivers/hwmon/pmbus/pmbus.h)。

**Q：`in2_input` 讀到 `11726000`，這樣對嗎？**
不對。hwmon 的電壓單位是 **mV**，這個值是 uV（11.726V 被放大成 11726000）。上層程式都照 hwmon ABI 假設 mV，所以單位錯了就整條鏈都錯。驗證方式：看 [hwmon sysfs ABI](https://docs.kernel.org/hwmon/sysfs-interface.html) 的單位定義，再用 `P = I × V` 交叉檢查電壓、電流、功率三個讀值彼此是否吻合。詳見 [PMBus](./pmbus.md)。

**Q：datasheet 給的公式算不出合理的數值？**
先用預期值反推（例如輸入大約 51V、3–4A，功率就應該在 150–200W 之間），確認是 datasheet 本身有錯，再找 vendor 要正確的公式，不要硬調係數去湊。

**Q：改了 Kconfig，但板子上的 driver 好像還是舊的？**
比對兩邊的 config 是不是同一份：

```bash
zcat /proc/config.gz | md5sum          # 板子上實際在跑的 kernel config
md5sum <build-dir>/linux/.config       # build 機上的
```

Buildroot 的正確流程是 `make linux-menuconfig` → `make linux-savedefconfig`（寫回 defconfig）→ `make linux-dirclean` → `make`。只改 `.config` 不存回 defconfig，下次 clean 就會被蓋掉。

### U-Boot build

**Q：出現 `implicit declaration of function 'pci_conv_size_to_32'`？**
先 clean 再 build，排除殘留的 object。如果還是一樣，這個函式來自 U-Boot 的 PCI Driver Model，宣告在 [`include/pci.h`](https://github.com/u-boot/u-boot/blob/master/include/pci.h)，要開啟 DM PCI 相關 config 才會有宣告。

### I2C hotplug

**Q：hotplug 之後，同一顆裝置為什麼出現在兩個 bus 編號上？**
一個是 device tree 用 alias **固定**下來的編號，另一個是 hotplug driver 建出虛擬 adapter 時由 kernel **動態配置**的編號（通常是很大的數字）。在 dmesg 裡會看到同一個 driver 在兩個 bus 上各 probe 一次。`i2cget` 走的是 `/dev/i2c-N` → `i2c_transfer` → adapter driver → 硬體，所以要搞清楚自己是對哪一條 bus 下指令。

**Q：用 phandle 指到別處的節點，為什麼 hotplug 之後沒有被 re-probe？**
I²C adapter 註冊時，`of_i2c_register_devices()` 只會掃**自己的直接子節點**來建立 `i2c_client`。phandle 只是引用（像 C 的指標），不會把節點搬過去或換 parent。要被 hotplug 重新 probe 的裝置，必須真的寫在 hotplug 節點底下；不想改原始 dts 的話，可以在板級 dts 用 `/delete-node/` 刪掉舊位置再重新宣告。詳見 [Device Tree](./device_tree.md)、[I2C Hotplug](./hotplug.md)。

**Q：拿 power-good 訊號當 hotplug 的中斷來源，為什麼收不到事件？**
先確認那根腳**能不能產生中斷**。很多 IO expander 上的 power-good 只是 EN 腳（例如 I²C repeater 的 enable：High 接通、Low 斷開變高阻），是被動接收的輸入，本身不會產生 IRQ。要改接 SoC 上支援中斷的 GPIO，並查 SoC datasheet 確認該腳的中斷能力。用下面這行看中斷計數有沒有在動：

```bash
watch -n1 'grep -E "gpio|i2c-hotplug" /proc/interrupts'
```

詳見 [Linux 中斷處理](./interrupt.md)。

### Retimer 與 GPIO hog

**Q：retimer 的 refclk enable 腳為什麼不該用 gpio-hog 拉住？**
gpio-hog 會在 GPIO controller probe 的當下就把腳位設成固定值並一直佔著。若 enable 是 active-low，用 `output-low` hog 等於**一開機就打開 refclk**，這時電源和 reset 時序可能還沒完成，retimer 被過早使能，行為就不可預期。比較好的做法是讓腳位維持硬體預設狀態，等條件滿足再由軟體控制。驗證方式：

1. 拿掉 hog 後，`gpioinfo` 應顯示該腳 `unused`、方向 `input`。
2. 在 AC on、BMC reboot、power cycle 三種情境下都記錄腳位值，確認 BMC 沒有在這些事件中去翻動它。
3. 有示波器的話，量開機過程的波形。

詳見 [GPIO Hog](./hog.md)。

**Q：refclk 關掉之後讀不到 retimer status，是壞掉了嗎？**
不是。沒有參考時鐘的 retimer 多半會進入低功耗或未就緒狀態，管理匯流排上會 NACK，查詢回「unable to get data」是預期行為。

**Q：剛 AC on 就查，retimer 顯示 unhealthy？**
unhealthy 通常代表**還沒 link up**。要等鏈路另一端的 PCIe 裝置也就緒，host 完整開機可能要 15–20 分鐘以上（遇到新硬體、BIOS 要重新訓練時會更久）。量測流程要明確寫「等多久之後再查」，否則結果不可重現。

**Q：retimer 有自己的 firmware 嗎？**
有。BMC image 和 retimer firmware 是兩份，各自有版本。retimer 狀態異常時，除了 BMC 這邊，也要檢查 retimer FW 版本。詳見 [PCIe Retimer](./retimer.md)。

**Q：刷完 BMC 之後，一堆指令報 `nil value` 之類的錯誤？**
先比對 image 的 checksum，確認刷的是正確檔案；再確認板子的 **product name／平台識別**是不是這版 image 支援的。同一台機器可能剛被拿去驗證別的平台設定，刷之前先檢查，可以省下很多時間。

### IPMI / OpenBMC 服務

**Q：`ipmitool sel clear` 之後，新的 SEL 為什麼不是從 Record ID 1 開始？**
清除只刪了 log 檔，負責發號的 next-record 計數沒有重設。上游 [phosphor-sel-logger](https://github.com/openbmc/phosphor-sel-logger/blob/master/src/sel_logger.cpp) 的 `clearSelLogFiles()` 會刪 log 檔、reload rsyslog，**並把 next record 重設成 1、同步寫回 `next_records` 備份檔**，對外以 D-Bus `Clear` method 提供。所以要檢查 IPMI 的 Clear SEL handler 是不是走這個 method，而不是自己只刪檔。另外要注意：有些 IPMI 實作會把「Clear SEL」本身記成一筆 record，所以「清完從 1 開始」要先確認規格怎麼定義。詳見 [phosphor-sel-logger](./sel_logger.md)。

**Q：`ipmitool lan print` 印到一半就停了，少了後面的欄位？**
用 debug print 看到某個 LAN parameter 回傳 completion code `0x80`（parameter not supported）。舊的處理方式把它當錯誤**提前 return**，後面的欄位就全部沒印。新版 [ipmitool `lib/ipmi_lanp.c`](https://github.com/ipmitool/ipmitool/blob/master/lib/ipmi_lanp.c) 把 `0x80`／`0xC9`／`0xCC` 當成「合法但空的回應」繼續往下走。遇到不同平台結果不一樣，先比對兩邊的 ipmitool 版本。

**Q：Redfish webui 顯示「resource of type SSE not found」，但 SSE 功能壞了嗎？**
打開瀏覽器開發者工具看 request header：SSE 應該是 `Accept: text/event-stream`，這裡卻送 `text/html`，代表問題在前端怎麼發 request，不在 BMC。直接用 `curl` 打 SSE endpoint 驗證功能正常即可。詳見 [Server-Sent Events](./sse.md)。

**Q：NTP server 沒有預設值？**
時間同步本身可能是正常的（`journalctl -u systemd-timesyncd` 看得到已經連上 time server），但 `timedatectl show-timesync --all` 裡的 `LinkNTPServers=` 是空的，`/etc/systemd/network/` 底下也少了該介面的 `.network` 檔。修法的方向是：讓網路管理服務在 time-sync 之後才啟動，並在建立介面時寫入預設的 NTP 設定。詳見 [NTP](./ntp.md)、[Network](./network.md)。

### 測試自動化

**Q：BMC 功能測試要怎麼開始自動化？**
先把測項分三類：

1. **有標準答案可以比對**：SSH 下指令（例如用 paramiko），直接比對 stdout。
2. **要看 log**：同時監控 serial console 和 SSH 指令輸出，把 log 存檔後比對。
3. **要看實體現象**（LED、風扇）：不放進工具的範圍。

先把第 1 類做完就很有感：把測試表上的指令欄位自動執行、結果自動回填，就能大幅減少手動時間和複製貼上的錯誤。詳見 [韌體測試流程](./testing.md)。

**Q：VPD（virtual power drain）跟 reboot 差在哪？**
reboot 只重啟 BMC 或 host 的軟體；VPD 模擬斷電再上電（S5 → S0），比較接近 power cycle，會重新走一次電源時序。驗證「開機時腳位狀態」這類問題時，三種情境（VPD／reboot／power cycle）都要測。

---

## 三、還沒完全搞懂、之後要補的

- **SSC（Spread Spectrum Clocking）** 對 retimer refclk 架構的影響，以及它跟 Common Refclk、SRNS、SRIS 的關係。
- `dd` 寫 flash 時，`bs` 怎麼依 erase block 大小選才最有效率。
- GPIO 觸發的 I2C hotplug，跟「poll presence + 動態載入 overlay」兩種設計各自的取捨。
