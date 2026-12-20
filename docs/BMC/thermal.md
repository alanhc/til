# Thermal Management

散熱管理要在三件事之間取平衡：**元件不過熱**、**風扇不要太吵**、**風扇本身不要太耗電**。風扇功耗大約跟轉速的三次方成正比，一直全速雖然最安全，代價是噪音和電費。

這篇是總覽：散熱由哪幾層負責、OpenBMC 裡有哪些元件、怎麼對外呈現，以及 Linux kernel 自己的 thermal framework。風扇控制迴路的細節見 [PID Control](./pid_control.md)。

## 三層防線

一台伺服器的過熱保護不只靠 BMC，而是由近到遠三層：

| 層 | 誰負責 | 反應 | 時間尺度 |
|---|---|---|---|
| 1. 元件自保 | CPU、GPU、VR 等晶片內建的熱保護 | 接近上限時降頻（throttling），超過絕對上限時硬體直接斷電 | 微秒到毫秒 |
| 2. 風扇控制 | BMC 上的控制 daemon | 依溫度調整風扇轉速，讓元件留在安全範圍 | 秒 |
| 3. 告警與關機 | BMC 的感測器門檻與事件 | 越過 critical 門檻時記錄事件、通知管理系統，必要時關機 | 秒到分鐘 |

第 1 層不靠任何軟體，所以就算 BMC 當機，晶片也不會燒掉；但一直靠降頻撐著，效能會掉。**BMC 散熱控制的目標是讓第 1 層永遠不需要出手**，同時不要讓風扇轉得比需要的更快。

## 基本概念

### Thermal zone

一個散熱分區：**一組風扇**加上**決定這組風扇轉速的溫度來源**。例如 1U 伺服器可能把前排風扇分成「CPU 區」和「PCIe 區」兩個 zone，各自獨立調速。

同一個溫度感測器可以影響多個 zone，但一顆風扇只能屬於一個 zone，否則兩個控制迴路會互相搶。

### 絕對溫度與 margin

控制目標有兩種表示法：

- **絕對溫度**：例如「進風口不超過 35°C」。適合環境溫度、DIMM、硬碟這類上限固定的元件。
- **margin**：「離上限還剩幾度」。例如 CPU 在 100°C 開始降頻，目前 82°C，margin 就是 18。

margin 的好處是**不同元件可以用同一套邏輯控制**：不管 CPU 的上限是 95°C 還是 105°C，「margin 保持在 10 度以上」都是同樣的意思。換 CPU 型號也不必重調參數。很多 CPU 直接透過 PECI 或類似介面回報 margin，而不是絕對溫度。

方向要注意：**溫度越高越危險，margin 越低越危險**。這會影響控制器的設定方式，見 [PID Control](./pid_control.md#temp-與-margin)。

### 控制方式

| 方式 | 做法 | 優缺點 |
|---|---|---|
| 查表（stepwise） | 溫度落在某區間就給固定轉速 | 簡單、好預測；轉速是一階一階的，邊界附近容易來回跳，需要遲滯 |
| 閉迴路（PID） | 依「目標與實際的差距」連續調整轉速 | 能把溫度穩在目標附近；要調參，調不好會振盪 |
| 下限（floor）＋事件 | 依系統狀態（插了什麼卡、哪種模式）決定最低轉速，再疊加溫度規則 | 能處理偵測不到的配置差異；規則多了不好維護 |

實務上常混用：進風口溫度用查表、CPU 用 PID，再取所有要求裡的最大值。

### 遲滯（hysteresis）

溫度在門檻附近抖動時，若每次越過門檻就換檔或告警，風扇會忽快忽慢、事件會洗版。遲滯的做法是「上升時 50°C 換檔，下降要到 47°C 才換回來」，中間 3 度的緩衝吸收抖動。

### Failsafe

控制軟體不確定狀況時（感測器讀不到、讀值逾時、設定錯誤），直接把風扇拉到一個安全的高轉速。原則是**寧可吵，不可燒**。風扇莫名其妙一直全速，多半就是 failsafe 被觸發了。

## OpenBMC 裡的散熱元件

```text
 感測                       控制                         監控                 對外
─────────                  ─────────                    ─────────            ─────────
dbus-sensors        ─┐     phosphor-pid-control  ─┐     fan presence  ─┐     bmcweb (Redfish)
phosphor-hwmon      ─┼─→   或                     ├─→   fan monitor   ─┼─→   ipmid (IPMI)
（溫度、轉速、功耗）  ─┘     phosphor-fan-control  ─┘     sensor monitor ─┘     事件記錄
                            寫 PWM
```

### 感測

溫度、風扇轉速、功耗從 [dbus-sensors](./dbus-sensors.md) 或 [phosphor-hwmon](./phosphor-hwmon.md) 放上 D-Bus，路徑是 `/xyz/openbmc_project/sensors/temperature/...`、`.../fan_tach/...`。控制 daemon 只看 D-Bus，不直接碰硬體。

有些溫度沒有實體感測器，而是**算出來的**。dbus-sensors 的 `exitairsensor` 用系統功耗與風量估算出風口溫度：功耗越高、風量越小，出風就越熱。

### 控制

OpenBMC 有兩套主要的風扇控制實作，平台擇一使用：

| | phosphor-pid-control | phosphor-fan-control |
|---|---|---|
| repo | phosphor-pid-control | phosphor-fan-presence 的 `control/`（詳見 [phosphor-fan-presence](./phosphor-fan-presence.md)） |
| 演算法 | PID 與 stepwise，兩層串接（thermal → fan） | 事件驅動：群組（一組 D-Bus 物件）＋ 觸發條件 ＋ 動作 |
| 設定來源 | JSON，或 Entity Manager 的 `Pid`／`Stepwise` 設定 | JSON 設定檔（舊版用 build 時的 YAML，已棄用） |
| 典型動作 | 每個控制器算 setpoint，zone 取最大值 | 依讀值查表設下限（`mapped_floor`）、依數量設目標（`count_state_target`）、逐步加減轉速（`net_target_increase`／`decrease`） |
| 特點 | 控制理論味道重，需要調 PID 參數 | 規則式，容易表達「插了某種卡就提高下限」這類配置相關邏輯 |

phosphor-pid-control 每個 zone 在 D-Bus 上提供 `Control.Mode`，可切手動模式、查是否在 failsafe；phosphor-fan-control 的 zone 物件則提供下文的散熱模式介面。

### 監控

phosphor-fan-presence repo 除了 fan control，還有幾支監控用的 daemon：

- **fan presence**：用 tach 讀值或 GPIO 判斷風扇在不在位，更新 inventory 的 `Present`。
- **fan monitor**：比對目標轉速與實際轉速，差太多就把風扇標成不正常（`Functional = false`），可設定缺幾顆風扇時記錄錯誤或關機。
- **sensor monitor**：盯感測器的門檻告警。Warning、Critical 等級成立時記錄事件；HardShutdown、SoftShutdown 等級成立後啟動計時器，時間到告警仍未解除就關機。

這一層對應前面的第 3 層防線：控制失效時，至少要有人發現並記錄。

### 散熱模式

使用者有時想在「安靜」和「效能」之間選擇，或某些配置無法自動偵測（上游設計文件舉的例子是 GPU 下風處插了光纖線，線材會過熱，但 BMC 偵測不到插的是光纖還是銅線）。OpenBMC 用 D-Bus 介面 `xyz.openbmc_project.Control.ThermalMode` 處理：`Supported` 列出可選模式，`Current` 是目前模式。

- phosphor-pid-control：設定可以標 `Profiles`，只在對應模式生效；`Current` 一改就重新載入。
- phosphor-fan-control：依模式切換不同的下限表。

## 對外呈現

### Redfish

bmcweb 目前用新版的 **ThermalSubsystem** 模型：

```text
/redfish/v1/Chassis/<id>/ThermalSubsystem
├── Fans/                      每顆風扇一個資源：SpeedPercent、Location、狀態
└── ThermalMetrics             TemperatureReadingsCelsius：這個機殼所有溫度讀值
```

舊版的 `/redfish/v1/Chassis/<id>/Thermal` 把溫度與風扇放在同一個資源裡，已被 ThermalSubsystem 取代。bmcweb 把它放在 `redfish-allow-deprecated-power-thermal` 選項後面，**預設關閉**。用舊版 Redfish 工具查不到 `Thermal` 時，先確認是不是這個原因。

phosphor-pid-control 的設定也可以透過 Redfish 讀寫：bmcweb 在 `/redfish/v1/Managers/bmc` 的 `Oem/OpenBmc/Fan` 底下提供 `FanControllers`、`PidControllers`、`StepwiseControllers`、`FanZones`、`Profile`，可以用 PATCH 修改。這是 OpenBMC 自訂的 OEM 擴充，不是 DMTF 標準。

溫度感測器的資料與門檻怎麼對應到 Redfish，見 [Redfish](./redfish.md)。

### IPMI

IPMI 透過 SDR 呈現溫度與風扇感測器，`ipmitool sdr type Temperature`、`ipmitool sdr type Fan` 可以列出來。phosphor-pid-control 另有 OEM 指令可切手動模式、查 failsafe，見 [PID Control](./pid_control.md#手動模式與-d-bus-介面)。

## Linux kernel 的 thermal framework

Linux kernel 有自己一套散熱架構，在 `/sys/class/thermal/`。它跟 BMC 的風扇控制**是兩回事**，但名詞相近，容易混淆。

### 三個元素

| 元素 | sysfs | 意思 |
|---|---|---|
| thermal zone | `thermal_zoneN/` | 一個溫度來源，`temp` 是毫度 C |
| trip point | `thermal_zoneN/trip_point_M_*` | 溫度門檻，有 `active`、`passive`、`hot`、`critical` 四種類型 |
| cooling device | `cooling_deviceN/` | 能降溫的東西：風扇、CPU 降頻、PCIe 降速等，用 `cur_state`／`max_state` 表示強度 |

trip point 類型決定越過時做什麼：

- **active**：啟動主動散熱裝置，通常是開風扇或提高風扇檔位。
- **passive**：被動降溫，也就是降頻、降速，用效能換溫度。
- **hot**：通知 driver 已經很熱了，由平台決定怎麼處理。
- **critical**：kernel 直接關機。

zone 和 cooling device 透過 trip point 綁在一起，由 **governor** 決定越過 trip 時 cooling device 要開到第幾檔：

| governor | 策略 |
|---|---|
| `step_wise` | 溫度上升就加一檔、下降就減一檔（多數平台預設） |
| `bang_bang` | 只有開和關，搭配遲滯，適合只有一段速的風扇 |
| `fair_share` | 依權重把降溫需求分給多個 cooling device |
| `power_allocator` | 用 PID 算出可用功率預算，分配給各 cooling device |
| `user_space` | kernel 不處理，透過 uevent 通知使用者空間的程式 |

### 實機範例

一台 x86 桌機（Linux 7.0）上的 ACPI thermal zone：

```text
$ cat /sys/class/thermal/thermal_zone0/{type,temp,policy}
acpitz
27800
step_wise

$ for i in 0 1 2 3 4 5; do
    echo "$(cat trip_point_${i}_type) $(cat trip_point_${i}_temp)"
  done
critical 105000
active 80000
active 55000
active 50000
active 45000
active 40000
```

這個 zone 有 1 個 critical trip（105°C 關機）和 5 個 active trip，分別綁到 5 個類型為 `Fan` 的 cooling device：溫度每越過一個 active trip，就多開一段風扇。同一台機器上還有 28 個 `Processor` 類型（CPU 降頻）、多個 `PCIe_Port_Link_Speed`（PCIe 降速）和 `intel_powerclamp`（強制插入閒置時間）的 cooling device，都是 passive 降溫的手段。

### 跟 BMC 的關係

- **主機上的 thermal framework** 管的是主機自己：OS 層的降頻、筆電或桌機的風扇。伺服器上主機 OS 通常不控制機殼風扇，那是 BMC 的工作。
- **BMC 自己的 kernel** 也有 thermal framework，但 OpenBMC 平台一般不用它控制系統風扇。系統風扇的 PWM 以 hwmon 的 `pwmN` 形式出現，由使用者空間的 phosphor-pid-control 或 phosphor-fan-control 寫入。原因是系統風扇的控制邏輯牽涉整台機器的所有感測器（CPU、GPU、DIMM、PSU、進風口），大多不在 BMC 本地，而是透過 PECI、IPMB、MCTP 等讀來的，放在使用者空間比較好處理。
- 共同點是概念：zone、門檻、遲滯、PID、critical 關機在兩邊都一樣，只是實作的層級不同。

## 除錯：從症狀找原因

| 症狀 | 先查 |
|---|---|
| 風扇一直全速 | 是否進了 failsafe：phosphor-pid-control 看 zone 的 `FailSafe` 屬性，再看控制 daemon 的 journal。常見原因是感測器名稱對不上、主機關機時 CPU 溫度不可用 |
| 風扇不轉或很慢，溫度一直升 | zone 是否被切成手動模式且忘了切回；溫度感測器是否根本沒進控制設定 |
| 風扇忽快忽慢 | PID 參數太積極、查表沒設遲滯 |
| Redfish 看不到 `Thermal` | 新版 bmcweb 預設只提供 `ThermalSubsystem` |
| 溫度讀值不合理 | 回到感測層：hwmon 原始讀值、門檻、`PowerState`，見 [dbus-sensors](./dbus-sensors.md#感測器沒出現或讀值不對) |

## 參考

- phosphor-pid-control：https://github.com/openbmc/phosphor-pid-control
- phosphor-fan-presence（fan control／presence／monitor）：https://github.com/openbmc/phosphor-fan-presence
- Control.ThermalMode 設計文件：https://github.com/openbmc/docs/blob/master/designs/thermal-control-modes.md
- DMTF Redfish ThermalSubsystem schema：https://redfish.dmtf.org/schemas/v1/ThermalSubsystem.json
- Linux thermal sysfs API：https://docs.kernel.org/driver-api/thermal/sysfs-api.html
- Linux power allocator governor：https://docs.kernel.org/driver-api/thermal/power_allocator.html

相關筆記：[pid_control](./pid_control.md)、[pid_control_zone](./pid_control_zone.md)、[phosphor-fan-presence](./phosphor-fan-presence.md)、[dbus-sensors](./dbus-sensors.md)、[entity_manager](./entity_manager.md)、[hwmon](./hwmon.md)、[redfish](./redfish.md)、[ipmi](./ipmi.md)。
