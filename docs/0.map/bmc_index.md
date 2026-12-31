---
title: BMC / OpenBMC 文章索引
sidebar_label: BMC 系列索引
sidebar_position: 4
---

# BMC / OpenBMC 文章索引

本頁整理知識庫中所有 BMC / OpenBMC 筆記，依主題分類，方便從「想做什麼」找到對應文章。
名詞定義請參考 [BMC 名詞表](bmc_glossary.md)。

---

## 一、OpenBMC 架構與建置

| 文章 | 內容 |
|---|---|
| [OpenBMC 總覽](../BMC/openbmc.md) | 全貌：Yocto 建置（recipe `.bb`／`.bbappend`／`meta-layer`、build 產物與工作目錄路徑、唯讀 rofs + rwfs overlay），核心元件（phosphor-dbus-interfaces、entity-manager、phosphor-logging 與事件子系統），對外介面（Redfish、bmcweb 的 D-Bus→JSON 翻譯角色、SSE 長連線收事件） |
| [D-Bus](../BMC/dbus.md) | OpenBMC 的通訊骨幹：service／object path／interface／member 四層定址，property·method·signal 三種成員；`busctl list`／`tree`／`introspect`／`get-property`／`call`／`monitor` 逐一示範，含 type signature 對照表；末段講如何用 YAML + sdbusplus 建立自己的 service |
| [Entity Manager](../BMC/entity_manager.md) | 偵測者 → entity-manager → 反應者三角色分工；JSON 設定（`Probe`／`Exposes`／`Bind*`／`$bus`/`$index` 模板）、Probe 語法（AND/OR 無優先順序、`FOUND()`）、掃描與 debounce、D-Bus 路徑與 `Configuration.<Type>` 介面、自行建立 EEPROM／I2C mux、設定檔要 upstream 不放 meta layer、感測器沒出現的除錯順序。**附 QEMU bletchley 實測**：FruDevice 空的所以主機板／機殼設定都不成立，只有靠 Settings 的 `Asset.Model` 命中的 front panel；改 `Model` 約 0.5 秒換成另一份同名設定；`Thresholds0..3` 介面、`probed_by` association、`system.json` key 規則；自訂設定驗證 **`TRUE OR FALSE AND FALSE` 不成立**（從左到右）、語法錯誤只跳過該份、自建 24c02；**快取會沿用舊紀錄：改 JSON 不生效、執行期改的門檻重啟後還在，要刪 `system.json`**；`ReScan` 不重讀檔案、移除設定不會刪 I2C 裝置 |
| [dbus-sensors](../BMC/dbus-sensors.md) | entity-manager 的反應者：一類感測器一支 daemon（hwmontemp、psu、adc、fan、intelcpu、nvme、external…）；找設定 → 必要時 `new_device` → 從 hwmon 反查 bus/address → 輪詢；`/xyz/openbmc_project/sensors/<種類>/<Name>` 與 Sensor.Value／Threshold／Availability／OperationalStatus 介面；門檻 Severity 與 hysteresis、`PowerState`、連續 5 次失敗才判故障；風扇 PWM 交給 pid-control；除錯順序。**附 QEMU bletchley 實測**：kernel 有 10 顆 TMP421 但 D-Bus 上一顆都沒有（baseboard 靠 FRU 認不出來）；放 `/etc/entity-manager/configurations` 自訂設定讓感測器出現、`Name1` 對應第二通道；用 QEMU monitor `qom-set` 改溫度量出約 0.4 秒延遲；**預設遲滯 = 量程 × 1%（TMP421 是 2.55 °C）**實測；門檻 log 是 process 共用 static 計數器**只印 9 次**；`PowerState` 寫死查 `State.Host0`，多主機的 bletchley 永遠讀不到；unbind 後約 2.3 秒才判故障、之前讀值停在最後一個好的值，rebind 不會自動恢復 |
| [Yocto Project](../BMC/yocto.md) | OpenBMC 的 firmware image 建置框架：bitbake／recipe(`.bb`)／`.bbappend`／layer(`meta-*`)，`. setup <machine>` 後 `bitbake obmc-phosphor-image`，產物落在 `tmp/deploy/images/` |
| [在自己的筆電上開機 NVIDIA GB200 NVL 的 BMC firmware](../BMC/gb200nvl-qemu.md) | **把上面那套 Yocto 流程實際跑一遍的完整紀錄**，對象是 OpenBMC 樹內 `meta-nvidia` 的 `gb200nvl-obmc`——真實資料中心平台的 BMC 設定，且 QEMU 自 10.1 起內建由 NVIDIA 送上游的 `gb200nvl-bmc` machine，不需要實體機櫃。先讀 machine conf 能得到什麼（flash 分割 64 MB、`require pldm.inc` 讓 PLDM／MCTP 是平台原生而非自己加、`QB_MACHINE` 直接寫好怎麼開）。三個坑：發行版的 QEMU 太舊而 **`bitbake qemu-system-native` 可以免 sudo 生一份 11.0.2**（該 recipe 沒有任何 machine patch，反過來證明 machine 已在 upstream）；編出來的 QEMU 要設 `LD_LIBRARY_PATH`，否則載到系統舊版 `libslirp` 而報 `SLIRP_4.9 not found`；30 GB RAM 配 `-j 16` 會被 OOM killer 砍掉 `cc1plus`，要降平行度並開 `BB_PRESSURE_MAX_MEMORY`。最後用 PLDM 交握驗證——**`pldmd` 自己就是 responder，不需要 host**，在 `lo` 上指派 EID 後 `pldmtool base GetPLDMTypes`，並把 raw 位元組對回 DSP0240 header 自行驗算。末節誠實劃線：這證明的是軟體側能力，不是硬體 bring-up 經驗 |
| [Git / Gerrit Workflow](../BMC/git.md) | OpenBMC 上游的 Gerrit code review 流程：一個 commit = 一個 change，用 `git review` 推送、`Change-Id` 追蹤修訂、`Code-Review +2` 才可合併、每個 commit 要 `Signed-off-by` |
| [用 Agent Skill 自動 port OpenBMC driver](../BMC/agent-skill-openbmc-driver-porting.md) | **實驗紀錄**：一個最小 platform driver（DT 屬性 → kmsg 數值 + timer 取樣）走過三個真實 OpenBMC commit（Linux 6.6 → 6.12 → 6.18），把 porting 寫成 Claude Code skill（規格檔 → 改 driver／DTS patch／layer → bitbake → QEMU 比對 `dmesg`），由 agent 無人值守完成兩次進版。撞到的變動：`strlcpy` 移除、`platform_driver.remove` 改回傳 `void`、`from_timer`／`del_timer_sync` 改名、`LAYERSERIES_COMPAT` 換 series；agent 另外抓到 baseline 的三個 build／開機問題（`Upstream-Status`、`CONFIG_MODULES`、OpenBMC systemd 沒有 kmod 導致 `KERNEL_MODULE_AUTOLOAD` 無效）。每版附完整指令，driver 附 v1、v3 全文與 v1→v2、v2→v3 的 diff |

---

## 二、管理介面（IPMI / Redfish / SSE / SOL）

| 文章 | 內容 |
|---|---|
| [IPMI](../BMC/ipmi.md) | 頻外管理標準：KCS／RMCP+／IPMB 傳輸介面；**SEL**（非揮發事件日誌）、**SDR**（感測器描述與換算門檻，非讀值）、**FRU**（零件身分資料）三者的分工；`ipmitool raw` 的 NetFn／Cmd 格式與 OEM command 用法；末段講與 Redfish 的世代關係 |
| [用 QEMU 練習 IPMI 與 OpenBMC 除錯指令](../BMC/ipmi-qemu-lab.md) | **沒有伺服器也能動手練 `ipmitool`**：用 OpenBMC CI 的 `romulus` image 在 QEMU 開一台 BMC（免 build），重點是要轉發 UDP 623；SDR、SEL、raw command 三組練習題，加上「感測器沒讀值」「網頁打不開」「半夜重開」三個除錯情境（答案收合）；用 D-Bus 造事件，並說明為什麼不同的 log 在 SEL 裡都顯示 `Undetermined system hardware failure`；附 [openbmc-ipmi-lab](https://github.com/alanhc/openbmc-ipmi-lab) 腳本 |
| [IPMI 驗證實戰（一）：基礎觀念與通用測試方法](../BMC/ipmi-validation-1-basics.md) | **驗證系列的入口**：為什麼「回 `00`」不代表功能正確；NetFn 對照、in-band／out-of-band、常見 Completion Code（`C5`／`CC`／`D4`…）與出現情境；一套可套用到所有命令的方法：raw 與 string 雙驗證、Set→Get→還原、負面測試、cold reset／AC cycle 後的持久性、用實機行為與 SEL 判定 |
| [IPMI 驗證實戰（二）：各命令類別的測試重點](../BMC/ipmi-validation-2-commands.md) | 依 NetFn 逐類整理命令、`ipmitool` 用法與測試重點：App（Device ID、Watchdog 的 byte 定義與觸發驗證、Session／Cipher Suite 安全檢查、User 權限）、Chassis（電源控制、Power Restore Policy 拔插 AC、Restart Cause、Boot Options）、Sensor／Event（人為觸發 UNC event）、Storage（FRU 先備份、SDR、SEL 的 Reservation ID 與 Clear 流程）、Transport（LAN、SOL baud rate）、DCMI |
| [IPMI 驗證實戰（三）：OEM 命令、韌體更新與命令速查](../BMC/ipmi-validation-3-firmware-cheatsheet.md) | OEM 命令（NetFn `0x2E` 帶 IANA、`0x30`–`0x3F`）的測試原則；韌體更新的測試矩陣（升降版 × in-band／out-of-band × 主機狀態 × 對象 × 異常情境）與燒錄後檢查項；整個系列的 `ipmitool` 速查與結語 |
| [Redfish](../BMC/redfish.md) | DMTF 的 RESTful 管理介面（HTTPS + JSON），資源導向、標準動詞，目標取代 IPMI；OpenBMC 由 bmcweb 把 D-Bus 資料對映成 `/redfish/v1/` 底下的 Systems／Chassis／Managers 等資源 |
| [bmcweb](../BMC/bmcweb.md) | OpenBMC 的 web server 與 Redfish 翻譯層：提供的介面（Redfish、Web UI、KVM、console、虛擬媒體，Phosphor REST 預設關）；**單 process 非同步、不快取**、`BMCWEB_ROUTE` 與從 DMTF 產生的權限表、D-Bus 使用準則（單一實作直呼、多實作問 mapper、缺介面不算錯）；四種認證、**本機帳號須在 `redfish` 群組**、角色對應 Redfish 權限、**密碼過期只剩 ConfigureSelf**；443 socket activation、自產自簽憑證；`$expand`／`$filter` 預設關、事件、舊資源淘汰、OEM、aggregation；`curl` 範例與 401／403／404／500 對照 |
| [Redfish EventService](../BMC/event_service.md) | Redfish 事件訂閱機制：`POST` 到 `EventService/Subscriptions` 帶 `Destination` 與過濾條件，事件發生時 BMC 主動推送，免管理端輪詢；遞送方式分 push(webhook) 與 SSE |
| [Server-Sent Events (SSE)](../BMC/sse.md) | 基於 HTTP 的單向串流（`text/event-stream`），client 開一條長連線即時收事件，免預先註冊 webhook destination；比 WebSocket 簡單但只能單向 |
| [SOL（Serial over LAN）](../BMC/sol.md) | 概念與運作要點：BMC 把 host serial 封進 IPMI over LAN（RMCP+、UDP 623）轉給遠端 client，`ipmitool -I lanplus ... sol activate` 啟用，跳脫序列 `~.` |
| [Serial over LAN（完整版）](../BMC/serial_over_lan.md) | SOL 的詳版筆記：元件角色表、封包走向圖、RMCP+ 封包格式、`ipmitool` 指令表與使用場景，並提到 Redfish ConsoleService（WebSocket 串流）取代 IPMI SOL |

---

## 三、硬體存取與匯流排

| 文章 | 內容 |
|---|---|
| [BMC 硬體入門總覽](../BMC/hardware-overview.md) | **這一節的入口**：從電子電路一路串到管理協定的地圖。歐姆定律／被動 vs 主動元件表／open-drain 與上拉電阻為何是 I2C 的前提／分壓比與 ADC 換算；I2C 交易時序圖與 `--`／數字／`UU` 三態、SMBus 與 PMBus 的三層堆疊對照；SPI 靠 CS 選裝置；**UART**（Controller vs COM Port 的分工、8N1 frame 組成、`/dev/ttyS0` 對照表、device tree 裡的 UART routing）；EEPROM 位址寬度／page size／`WP#` 三個坑、TMP75 的 0.0625°C/LSB 與 **word 模式 byte order** 實例（`0x1027` → 39°C）；MCTP／PLDM／SPDM 分層圖；AST2600 規格表；末段六題可上板操作的練習 |
| [Hardware（硬體存取）](../BMC/hardware.md) | 週邊介面總覽：I2C 協定要點與 `i2cdetect`／`i2cget`／`i2cset`／`i2ctransfer`／sysfs 動態綁定；I2C→SMBus→PMBus 三層堆疊差異表；EEPROM 與 FRU 的容器／內容關係；SCM 與 OCP **DC-SCM／DC-SCI**；GPIO 新舊介面對照（libgpiod vs 已 deprecated 的 sysfs）；`devmem`、ADC（IIO + 分壓比）、SPI 的 single／dual／quad／octal 模式 |
| [PMBus](../BMC/pmbus.md) | 電源管理協定：`P=IV` 拿來驗證換算與算轉換效率；**Linear11／Linear16／Direct** 三種資料格式的公式與適用暫存器（移植最常見的 bug 來源）；Read/Write × Byte/Word 交易型態對照 kernel API 與 `page` 分頁機制；常用 command code 表；`probe()` 流程與 `i2cdetect` 的 `--`／數字／`UU` 三態判讀 |
| [Device Driver（統整）](../BMC/device_driver/device_driver.md) | Driver 與 Device Tree 關係圖、SMBus／PMBus 筆記、Linear11 浮點格式，以及 user space → PMBus core → driver `read_word_data` → I2C 的呼叫鏈；另有 Kconfig／Makefile／binding yaml 的檔案位置對照 |
| [Porting PMBus Driver](../BMC/device_driver/porting_pmbus_driver.md) | 完整實作指南：讀 schematic 找 bus → 寫 device tree node（`compatible`／`reg`）→ Kconfig／defconfig／Makefile → 填 `pmbus_driver_info` 與 `.read_word_data` → binding yaml → 用 `dd` 拼 image 上板燒錄 → 用 `P=I*V` 驗證 |
| [Device Tree](../BMC/device_tree.md) | 為何 ARM 需要 device tree（週邊不可列舉）；dts／dtsi／dtc／dtb／dtbo 工具鏈與反編譯；`compatible` 作為硬體↔driver 的配對鍵（probe 沒被呼叫的頭號原因）；**phandle** 與 `#*-cells` 的引用機制；`/delete-node/`／`/delete-property/`；binding YAML 與 `make dtbs_check`；開機時 dtb 的傳遞路徑與 `devtool modify` 修改流程 |
| [CPLD](../BMC/cpld.md) | 板上可程式邏輯裝置（非揮發，開機即運作）：伺服器用它做 power sequencing、reset／clock 邏輯、glue logic、presence／strap 讀取；BMC 經 GPIO／I2C／JTAG 與它互動，並可在板做 in-system programming |
| [PCIe Retimer](../BMC/retimer.md) | retimer 用 CDR 重新取樣、重建 PCIe 訊號以延長走線（對比 redriver 只放大不重生時脈）；BMC 經 I2C／SMBus 讀 eye margin，並用 I2C 或 PLDM(Type 5) 更新其韌體 |
| [FRU（Field Replaceable Unit）](../BMC/fru.md) | FRU EEPROM（IPMI FRU 格式）存製造商／序號等資產資訊，掛在 I2C bus；有 `at24` driver 時 `hexdump -C eeprom`，無 driver 時用 `i2ctransfer` 直讀，`ipmitool fru` 解析成人類可讀欄位。**FruDevice**：掃 `0x0d`–`0x77`、block-list、命名與同名 `_0` 後綴、`WriteFru`／`ReScan` method。**附 QEMU bletchley 實測**：EEPROM 全 0 所以什麼都沒有；用 Python 產生最小 FRU、`WriteFru` 寫入後 2 秒內 Baseboard／Chassis 成立、感測器出現；改 writable 屬性會寫回 EEPROM；**header checksum 錯完全沒 log**、area checksum 錯照樣發佈；同名 FRU 讓 entity-manager 撞 path；清掉 FRU 後 **ADC 感測器不會移除**；製造日期 0 顯示成 2027 rollover |
| [GPIO Hog](../BMC/hog.md) | 在 device tree 用 `gpio-hog` 宣告某支 GPIO 開機時即被 kernel 佔用並設固定狀態（enable／reset／power-good），早於大部分服務啟動，但被 hog 的 pin 之後不能再被別的 driver 或 user space 請求 |
| [Linux 中斷處理（Interrupt）](../BMC/interrupt.md) | IRQ 機制與 `/proc/interrupts` 觀察；top half（interrupt context、不可睡眠、只做 ack 與記錄）／bottom half（softirq／tasklet／workqueue，其中 workqueue 可睡眠）；`request_irq()` 註冊 handler 回傳 `IRQ_HANDLED`／`IRQ_NONE` |
| [I2C Hotplug](../BMC/hotplug.md) | `i2c-hotplug`：在可熱插拔裝置（模組／cable card／riser）出現或消失時，由 presence GPIO／interrupt 觸發，動態建立或移除 I2C bus 與 device node，重點是拔除時要乾淨移除避免殘留 stale 節點 |
| [MCTP](../BMC/mctp.md) | DMTF PMCI 家族的傳輸協定，用 EID 定址、與底層匯流排無關，可跑在 SMBus／I2C、PCIe VDM、USB、Serial、KCS；上層承載 PLDM、NC-SI、SPDM，OpenBMC 以 libmctp／mctpd／pldmd 實作 |
| [Schematic 判讀](../BMC/schemantic.md) | 從電路圖推出 device tree：畫出 I2C topology、**電路圖 bus 編號 ≠ Linux `/dev/i2c-N`**（mux channel 會另外編號）；address table 與 **7-bit vs 8-bit 位址**的經典混淆；timing 面的上拉電阻、速度取全 bus 最低、電壓域 level shifter、上電順序；最後給 mux 前後兩種 dts 寫法 |
| [Spec / Datasheet 判讀](../BMC/spec.md) | 讀 datasheet 的固定順序（block diagram → pin → 位址 → register map → 資料格式 → timing）；以 **TMP75** 為例算出 0.0625°C／LSB 的換算；EEPROM datasheet 的位址寬度／page size／write cycle／WP 腳重點；`i2cget` 手動驗證與 **word 模式 byte order** 的坑；末附 datasheet 章節↔程式碼的對應表 |

---

## 四、感測與熱控

| 文章 | 內容 |
|---|---|
| [hwmon](../BMC/hwmon.md) | Linux hwmon 子系統以統一 sysfs（`/sys/class/hwmon/hwmonN/`、`temp1_input` 等命名慣例）暴露溫度／電壓／電流／風扇／功率；driver 註冊成 hwmon device，phosphor-hwmon 讀值轉成 D-Bus 的 `xyz.openbmc_project.Sensor.Value` |
| [phosphor-hwmon](../BMC/phosphor-hwmon.md) | 把 hwmon sysfs 搬上 D-Bus 的另一套做法：**一個 hwmon 裝置一個 process**，udev → `start_hwmon.sh` → `xyz.openbmc_project.Hwmon@<path>.service`，沒有 `.conf` 就不啟動；設定檔路徑四種選法（預設綁 `OF_FULLNAME`）、`LABEL_temp1` 等屬性（**沒 LABEL 不上 D-Bus**、門檻用原始單位、`INTERVAL` 是微秒、`MODE` 間接編號、`REMOVERCS`）；scale 與 D-Bus 介面；**讀取失敗預設整個 process 結束重啟**；與 dbus-sensors 比較表與除錯順序 |
| [Sensor Porting](../BMC/sensor_porting.md) | 打通四層的完整流程：**hwmon** sysfs 命名慣例與單位（全整數放大）；**entity-manager** 用 JSON 的 `Probe`／`Exposes` 做執行期硬體偵測；**FruDevice** 掃 EEPROM 認板子（整條鏈的起點）；**dbus-sensors** 各 daemon 分工與驗證指令；末附 8 步移植檢查清單 |
| [Thermal Management](../BMC/thermal.md) | 散熱總覽：**三層防線**（晶片自保降頻／斷電 → BMC 風扇控制 → 門檻告警與關機）；zone、絕對溫度 vs margin、查表／PID／下限三種控制方式、遲滯、failsafe；OpenBMC 的感測→控制→監控→對外（**phosphor-pid-control vs phosphor-fan-control** 比較、fan presence／monitor／sensor monitor、`Control.ThermalMode`）；Redfish **ThermalSubsystem**（舊 `Thermal` 在 bmcweb 預設關閉）與 `Oem/OpenBmc/Fan`；**Linux kernel thermal framework**（trip 類型、cooling device、governor，附 x86 實機輸出）與 BMC 風扇控制為何不用它；症狀對照除錯表 |
| [PID Control](../BMC/pid_control.md) | phosphor-pid-control（`swampd`）完整導覽：在 OpenBMC 的位置（被動監聽 D-Bus 感測器 → 寫 sysfs `pwmN` 或 `Control.FanPwm`）、zone 與**串接式控制**（thermal 控制器各出 setpoint → zone 取最大、被 ceiling 壓住、不低於 `minThermalOutput` → fan 控制器）、100 ms／1000 ms 兩個週期、`fan`／`temp`／`margin`／`stepwise` 的輸入合併規則；照原始碼列出 PID 公式（P／I／D／FF、clamp、slew），**`temp` PID 係數要用負數、`slewNeg` 要填負值**，以及 P=I=0、FF gain=1 讓 fan 層直接輸出 PWM% 的常見寫法；設定搜尋順序（`./` → `/var/lib/swampd` → `/usr/share/swampd`，都沒有才讀 Entity Manager）、JSON 與 EM key 對照、`Profiles`／`MissingIsAcceptable`／`InputUnavailableAsFailed`；failsafe 六種觸發條件與輸出規則；`Control.Mode` 切手動；`-l`／`-t`／`-g` 與 `/etc/thermal.d/` 開關檔、調參流程與常見問題 |
| [DbusPidZone：phosphor-pid-control 的 zone 原始碼導讀](../BMC/pid_control_zone.md) | 往下讀一層：`DbusPidZone` 同時繼承 `ZoneInterface`（控制器只看得到的介面）與 D-Bus `ModeObject`，**zone 物件本身就是 `fanctrl/zoneN`**；主要成員表、**failsafe 沒有 bool，就是 `_failSafeSensors` 非空**；builder 怎麼組 zone、`power`／`powersum` 型別；每個 thermal 控制器的 D-Bus 物件（`Object.Enable` 可在執行中排除、`Debug.Pid.ThermalPower` 看 Input／Leader／Output）；一輪的 sequence 圖與 `processSensorInputs`／`markSensorMissing`／`addSetPoint`（含 `accumulateSetPoint` 相加模式）／`determineMaxSetPointRequest`（**`minThermalOutput` 優先於 ceiling**）；fan 輸入取最小並忽略 ≤0；**開機所有感測器先標失效**、手動切回自動的 redundant write；實際 zone log 表頭與 `tuning.md` 舊格式的差異。**附 QEMU bletchley 實測**：預設 image 沒有 zone、用 extsensors＋假 sysfs 風扇自組 zone，`busctl` 看 zone／控制器物件、改溫度看 Leader 換人、`Enabled=false`、手動模式與 redundant write、開機 failsafe 與 timeout failsafe 的 journal、zone log 實際內容；並實證 **temp 預設 timeout 是 2 秒（`configure.md` 寫反）** |
| [phosphor-fan-presence](../BMC/phosphor-fan-presence.md) | 名為 presence、實為**一整組風扇 daemon**：presence（tach／GPIO 判在位，`anyof`／`fallback`）、control（**事件驅動規則引擎**：群組＋觸發＋動作、hold 與 parameter、下限保底再依溫度加減、profile 與 ThermalMode）、monitor（目標 vs 實際轉速的 deviation 公式、`timebased`／`count`、信任群組、`hard`／`soft`／`epow` 關機規則）、sensor monitor（Shutdown 告警逾時關機）；共用設定搜尋規則（`/etc` 覆寫 → `/usr/share` → `Compatible` 子目錄，找不到會擋開機）；`fanctl` 除錯與常見問題 |

---

## 五、事件與 Log

| 文章 | 內容 |
|---|---|
| [Event Log（phosphor-logging）](../BMC/event_log.md) | journal 與 event log 兩層的分工；`Logging.Entry` 屬性與 8 級 `Severity`；**三種建立方式**（`lg2::commit` + `*.events.yaml` 同時產生 C++ class 與 Redfish Registry、已棄用但常見的 D-Bus `Create`、最舊的 `elog`／`report` 回頭撈 journal）；callout 與 `callout`／`fault` association、`QuiesceOnHwError` 擋開機；存放於 `/var/lib/phosphor-logging/errors-json`、**上限 200／資訊 10 筆、滿了刪最舊**；**bmcweb 預設 EventLog 讀 journal 來源，要開 `redfish-dbus-log` 才看得到 phosphor-logging 紀錄**；PEL／AMD／CPER 擴充、rsyslog 遠端、除錯表 |
| [phosphor-sel-logger](../BMC/sel_logger.md) | 專責產生 IPMI 相容的 SEL：監聽 D-Bus 事件（sensor 越限等）寫成 SEL entry，`ipmitool sel list`／`sel clear` 查詢；對比 phosphor-logging 是通用 event／error log，本服務只負責 IPMI SEL 格式 |

---

## 六、開機流程

| 文章 | 內容 |
|---|---|
| [BMC 開機流程](../BMC/bootup.md) | 精簡版三階段（bootloader／u-boot → kernel `zImage` → rootfs／systemd）說明，附 flash 多 image slot（A/B fail-safe）與 `uImage`／FIT image 補充 |
| [OpenBMC Boot Flow](../BMC/openbmc_boot_flow.md) | 最完整的一篇：從 SoC 上電、Boot ROM、U-Boot SPL／Proper、kernel、OverlayFS rootfs、systemd target 到核心服務與 Host 電源管理，含 flash layout、kernel cmdline、除錯指令與常見開機失敗原因表 |
| [Flash 燒錄](../BMC/flash.md) | **MTD** 子系統與 flash 的擦除/寫入限制；`/dev/mtdN`（char）vs `/dev/mtdblockN`（block）該用哪個；`flashcp`／`flash_erase`／`nandwrite`／`dd` 的差異與 **為什麼不能用 `dd` 寫 flash**（只能 1→0，會得到 bitwise AND 的壞 image）；更新 BMC 的 Redfish／tarball 標準流程 vs 直寫 MTD；A/B slot fail-safe 與更新 u-boot 的變磚風險 |
| [systemd](../BMC/systemd.md) | unit 型別與 `.service` 關鍵欄位（`Type=dbus` 在 OpenBMC 的用途）；**target 是同步點不是程式**，對應 OpenBMC 的電源狀態機 target；unit 檔三層路徑優先序、enable 的 symlink 實作、drop-in 覆寫；**journald 是二進位格式**必須用 `journalctl`，以及 BMC 上 journal 預設只在記憶體、重開就消失的坑 |

---

## 七、系統服務與網路

| 文章 | 內容 |
|---|---|
| [Network（phosphor-networkd）](../BMC/network.md) | OpenBMC 網路管理服務，負責 BMC 網卡的 IP／DNS／hostname／VLAN／NTP，底層搭 systemd-networkd 的 `.network`，對外經 Redfish `EthernetInterfaces` 或 IPMI LAN channel 讀寫 |
| [NTP 時間同步](../BMC/ntp.md) | systemd-timesyncd（SNTP client）+ phosphor-time-manager；TimeSyncMethod 分 NTP／Manual，經 Redfish `Managers/bmc/NetworkProtocol` 設定；BMC 常無 RTC 電池，NTP 對 event log／SEL／憑證時間戳一致性很重要 |

---

## 八、除錯與測試

| 文章 | 內容 |
|---|---|
| [BMC 除錯手法](../BMC/debug.md) | 資源有限的兩種除錯：BMC 端跑輕量 `gdbserver` + 開發主機 cross gdb `target remote` 動態除錯；`ulimit -c unlimited` 保 coredump 後 `gdb binary core` 看 `bt`，須用未 strip 的 binary，OpenBMC 多用 systemd-coredump 收集 |
| [Agent 除錯：binary + log](../BMC/agent-debug-binary-logs.md) | 讓 AI agent 只憑 binary 和 log 除錯：腳本取出事實、agent 提假設並用實驗驗證。涵蓋呼叫關係的四種證據標籤（certain／registered／candidate／observed）、用模型檢查驗證修正、`lg2` 的 `std::source_location` 如何把已 strip 的 ARM binary 對回原始碼行號，以及 `phosphor-networkd` 主機名稱標記檔的真實案例 |
| [韌體測試流程](../BMC/testing.md) | BMC 韌體驗證三步：test plan（範圍／環境／通過標準）→ functional testing（IPMI／Redfish 回應、感測讀值、開關機／SOL／更新）→ report；並補 stress／regression／recovery 與 Robot Framework 自動化 |
| [BMC 學習 Q&A](../BMC/bmc-qa.md) | 問答形式整理：前半是入門自我檢核題（Yocto、systemd、D-Bus、I2C／SMBus／PMBus、GPIO 與 ADC 分壓換算、MTD／flash、IPMI SEL／SDR／FRU）；後半是除錯現場——PMBus `VOUT_MODE` 格式衝突與 uV／mV 單位、Kconfig 沒生效、I2C hotplug 的兩個 bus 編號與 phandle 為何不會 re-probe、中斷腳能力、retimer refclk 不宜 gpio-hog 與 unhealthy＝未 link up、`sel clear` 後 Record ID 不歸零、`ipmitool lan print` 遇 `0x80` 提前返回（皆附上游原始碼連結） |

---

## 九、資料中心與叢集

| 文章 | 內容 |
|---|---|
| [LinuxBoot 與 u-root](../booting/linuxboot-u-root.md) | **韌體側的鄰居**：把 UEFI 的 DXE 之後換成放在 SPI flash 裡的 Linux + u-root initramfs，再用 `kexec` 跳進正式 OS。與 BMC 的分工是——BMC 管上電、power cycle 與更新 host SPI flash，LinuxBoot 管 host 自己開機那一段。概論版見 [LinuxBoot](../booting/linuxboot.md) |
| [資料中心叢集架構](../BMC/data_center.md) | cluster 節點角色分工（headnode／compute node／storage node、job scheduler 如 Slurm/PBS）與 BMC 的關係：每個節點內建 BMC，經 out-of-band 管理網路（IPMI／Redfish）遠端開關機、監控、更新韌體 |
| [Telemetry、OpenTelemetry、BMC 與 Grafana/Loki 的關係](../BMC/telemetry-otel-bmc-grafana.md) | **把 BMC 放進整套 observability 架構裡看**：telemetry 的四類訊號、OpenTelemetry 管的是產生與傳輸（SDK／OTLP／Collector）而不管儲存、BMC 作為 out-of-band 來源（OpenBMC 內 dbus-sensors → telemetry daemon → bmcweb 的資料流、Redfish TelemetryService 的四種資源、pull 與 push 兩種取法）、LGTM stack 的分工與 Loki 只索引 label 的取捨；最後用「風扇故障 → 降頻 → 服務變慢」示範跨層找根因。實作層面的 PoC 見 [Shell Collector / VictoriaMetrics / Grafana](../BMC/metrics-stack-notes.md) |

---

## 十、開發板除錯與自動化工具

| 文章 | 內容 |
|---|---|
| [pyftdi / FT2232H / PCA9555](../BMC/pyftdi-ft2232h-pca9555.md) | 用 PC 直接當 SPI／I²C／GPIO master：FT2232H 的雙通道與 **MPSSE** 引擎、pyftdi 的 I²C／SPI／GPIO API 範例；PCA9555 暫存器表（Input／Output／Polarity／Config）、位址 0x20–0x27、INT# 腳；組起來做 **board farm 治具**撥 reset／power enable／boot strap。踩雷：`ftdi_sio` 搶裝置、I²C 要外接上拉、MPSSE I²C 對 clock stretching 支援差、1.8V 域要 level shifter、URL channel 是 1-based |
| [com0com / com2tcp](../BMC/com0com-com2tcp.md) | Windows 虛擬 null-modem 對（`CNCA0 ↔ CNCB0`）與 COM↔TCP 橋接；hub4com 一對多分流與 **RFC2217**；`setupc.exe` 管理與 `EmuBR`／`EmuOverrun` 兩個關鍵參數；Linux 對應端 `ser2net`／`socat`／`tty0tty`；典型組合是把機房板子的 UART 拉到桌機 PuTTY；坑：驅動簽章、baud 設定在虛擬對上不生效、斷線不自動重連 |
| [MediaMTX / RTSP / ONVIF](../BMC/mediamtx-rtsp-onvif.md) | 先分層：ONVIF 控制面（WS-Discovery、`GetStreamUri`、PTZ）、RTSP 訊令面、RTP/RTCP 資料面、MediaMTX 轉發；MediaMTX 代理真相機、`sourceOnDemand`、錄影保留、用 FFmpeg loop 影片檔當 **CI 假相機**；Python 自動探索 ONVIF 相機並產生 MediaMTX 設定；常見坑表（ONVIF 401 是時間差、多播跨不了 Docker bridge、UDP 丟包破圖） |
| [Shell Collector / VictoriaMetrics / Grafana](../BMC/metrics-stack-notes.md) | 採集 → 儲存 → 視覺化的指標管線：node_exporter textfile collector 與 `exec` input 讓 script 變成資料來源、VictoriaMetrics 當 Prometheus 相容 TSDB、Grafana 畫趨勢與 annotation；半天可跑的 PoC（CI job 直接 `curl` push）；注意 label cardinality、atomic write、gauge vs counter |
| [設備租約與遠端除錯通道](../BMC/device-lease-design.md) | 設計筆記：把開發板的除錯介面遠端化並加上互斥。核心是 **capability（一平台一 driver）× transport class（只有 byte-stream／usb-device／tcp-service／rpc 四種）** 兩層拆分；中央服務不在資料路徑上；**composite lease 原子發放**防死鎖、TTL 由 agent 自主倒數、epoch 防重放；Android（adb proxy 過濾 `host:devices`）、OpenBMC（BMC 開發必須租 `bmc:uart0`+`bmc:flash`+`:power` 才有救援路徑）、RISC-V（`ConflictsWith()` 宣告 jtag 與 power 衝突）三個平台驗證抽象；附失效模式表與實作順序 |

---

## 建議閱讀順序

**想看懂 OpenBMC 怎麼從上電跑到服務就緒：**

```
BMC 開機流程（bootup）
   → OpenBMC Boot Flow          ← 主線：上電 → U-Boot → kernel → rootfs → 服務
   → systemd                    ← init 系統與 target 啟動順序
   → Yocto Project              ← 這些服務是怎麼被 build 進 image 的
   → Redfish / IPMI             ← 開機後對外的管理介面
```

**想在 OpenBMC 上加一顆新的 sensor：**

```
Schematic 判讀（i2c topology / address table）
   → Device Tree                ← 把新裝置寫進 dts
   → Porting PMBus Driver       ← 主線：driver 落地與驗證
   → hwmon                      ← 讀值怎麼出現在 /sys/class/hwmon
   → Sensor Porting             ← hwmon → dbus-sensors → entity manager → fru
   → Entity Manager             ← 用 JSON 描述硬體、動態探測
   → dbus-sensors               ← 讀感測器放上 D-Bus 的反應者
   → PID Control / Thermal      ← 讓風扇跟著這顆 sensor 轉
```

**想驗證一顆 BMC 的 IPMI 實作：**

```
IPMI                            ← 先懂 SEL／SDR／FRU 與 NetFn／Cmd 格式
   → 用 QEMU 練習 IPMI          ← 開一台虛擬 BMC 實際下 sdr／sel／raw
   → IPMI 驗證實戰（一）        ← Completion Code 與通用測試方法（雙驗證、還原、負面、持久性）
   → IPMI 驗證實戰（二）        ← 主線：逐類命令的測試重點
   → IPMI 驗證實戰（三）        ← OEM 命令、韌體更新測試矩陣與速查
   → Flash 與韌體更新           ← 更新路徑的實作面
```

---

## 待補主題

用第一性原理拆 BMC：它的本質是「**獨立於主機、監控與控制伺服器**的管理處理器」，心智地圖是 **監控 → 控制 → 遠端介面 → 通訊協定 → OpenBMC 軟體棧 → 韌體更新 → 安全 → RAS**。目前筆記在 **監控（sensor／thermal／power）、OpenBMC 軟體棧、管理介面** 很紮實，但往「協定現代化、更新、安全、RAS」這幾條軸線走就出現缺口。下表依重要性排序。

| 主題 | 為什麼重要 | 狀態 |
|---|---|---|
| **韌體更新流程（Redfish UpdateService／code update／A/B image）** | [Flash 燒錄](../BMC/flash.md) 已補上 MTD 層的燒錄工具比較、Redfish `UpdateService` 與 tarball 兩種標準更新路徑、A/B slot fail-safe 的概念。仍缺的是**更新服務的內部機制**：phosphor-software-manager 的狀態機、image 簽章驗證流程、寫入備援 slot 後如何切換、開機失敗自動回滾的實作 | 部分補齊 |
| **PLDM（Platform Level Data Model）** | [MCTP](../BMC/mctp.md) 這篇把 PLDM 當成「MCTP 上承載的訊息類型」一句帶過，但 PLDM 本身的酬載——監控（Type 2）、FRU（Type 4）、firmware update（Type 5）——沒有專篇。這是逐步取代 IPMI 的現代 DMTF 協定，`pldmd` 已在 boot flow 出現卻無文章 | 待補 |
| **BMC 安全（Secure Boot for BMC／SPDM attestation／Redfish 角色權限／host-BMC 隔離）** | 全知識庫沒有一篇談 BMC 側的安全；[MCTP](../BMC/mctp.md) 僅把 SPDM 當訊息類型提一下。BMC 是伺服器最高權限的旁路處理器，一旦被攻陷等於拿下整台機器，Secure Boot、attestation、Redfish AccountService 權限模型都是空白 | 待補 |
| **KVM / 虛擬媒體（iKVM、virtual media）** | [SOL](../BMC/sol.md) 與 [Serial over LAN](../BMC/serial_over_lan.md) 只涵蓋文字序列埠 console。遠端圖形畫面重導與掛載虛擬光碟／USB（裝 OS、進 BIOS 設定）是遠端管理的另一半，目前完全沒有 | 待補 |
| **RAS / crashdump（記憶體錯誤記錄、host 當機資訊收集）** | [Event Log](../BMC/event_log.md) 與 [sel-logger](../BMC/sel_logger.md) 記的是 BMC 自己的事件，但 host CPU/記憶體的 MCA/MCE、host crashdump（透過 PECI／PLDM 收集）這類 RAS 機制沒有。資料中心靠這個判斷該不該換機器 | 待補 |
| **KCS / BT / SSIF（BIOS ↔ BMC 的 in-band host interface）** | KCS 只在 [OpenBMC Boot Flow](../BMC/openbmc_boot_flow.md) 與 [MCTP](../BMC/mctp.md) 當成 IPMI 傳輸介面之一被提到。host 端 BIOS/OS 怎麼透過 KCS／BT／SSIF 與 BMC 溝通（送 SEL、要 boot option、post 狀態）這條 in-band 通道沒有專篇 | 待補 |
| **NC-SI（BMC 與主機共用網卡的 sideband）** | [Network](../BMC/network.md) 只講 phosphor-networkd 管 IP／DNS／VLAN；[MCTP](../BMC/mctp.md) 提了「NC-SI over MCTP」一詞。但 NC-SI 本身——BMC 如何透過 sideband 共用 host 的 NIC 做管理流量、與專用管理埠的取捨——沒有文章 | 待補 |
| **POST code / 主機開機除錯（port 80 BIOS POST code 透過 BMC 讀）** | host 卡在開機時，BMC 讀 port 80／LPC/eSPI 上的 BIOS POST code 是第一線除錯手段。[SOL](../BMC/sol.md) 能看 console 輸出，但 console 還沒起來時就得靠 POST code，目前無筆記 | 待補 |
