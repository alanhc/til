# PID Control（phosphor-pid-control）

phosphor-pid-control 是 OpenBMC 的**風扇閉迴路控制 daemon**，執行檔叫 `swampd`，systemd unit 是 `phosphor-pid-control.service`。它持續讀取溫度與風扇轉速，用 PID（或查表）算出每個散熱分區該給多少 PWM，讓元件不過熱，同時避免風扇一直全速空轉。

散熱管理的整體概念見 [Thermal Management](./thermal.md)；感測器怎麼出現在 D-Bus 上見 [hwmon](./hwmon.md)；設定怎麼從 Entity Manager 產生見 [Entity Manager](./entity_manager.md)；zone 物件內部怎麼運作見 [DbusPidZone 原始碼導讀](./pid_control_zone.md)。

本文對照的 upstream 版本是 2026-11 的 `master`（commit `9451065`）。

## 在 OpenBMC 裡的位置

```mermaid
graph LR
    HW["溫度晶片 / 風扇 tach"] --> HWMON["kernel hwmon"]
    HWMON --> SENS["dbus-sensors / phosphor-hwmon<br/>/xyz/openbmc_project/sensors/..."]
    EM["Entity Manager<br/>Pid / Pid.Zone / Stepwise"] -.設定.-> SWAMPD
    SENS -->|PropertiesChanged| SWAMPD["swampd<br/>(phosphor-pid-control)"]
    SWAMPD -->|"寫 sysfs pwmN<br/>或 D-Bus Control.FanPwm"| PWM["風扇 PWM"]
    SWAMPD --> MODE["/xyz/openbmc_project/settings/fanctrl/zoneN<br/>Control.Mode（Manual / FailSafe）"]
```

- **輸入**：溫度、margin、風扇轉速。通常是 D-Bus 上 `/xyz/openbmc_project/sensors/...` 的感測器，swampd 以**被動方式**監聽 `PropertiesChanged`，而不是主動去讀；也可以直接讀 sysfs。
- **輸出**：風扇 PWM。可以直接寫 sysfs 的 `pwmN`，也可以寫 D-Bus 的 `xyz.openbmc_project.Control.FanPwm` 介面。
- **對外介面**：每個 zone 在 `/xyz/openbmc_project/settings/fanctrl/zone<N>` 提供 `xyz.openbmc_project.Control.Mode`，用來切手動模式、查 failsafe 狀態。

## 核心概念

### Zone

一個 **zone** 是一個散熱分區：一組風扇加上決定這組風扇轉速的感測器與控制器。

- 每個 zone **至少要有一顆它獨佔的風扇**，同一顆風扇不能被兩個 zone 控制。
- 溫度感測器可以被多個 zone 共用。
- 每個 zone 有自己的控制迴路，彼此獨立運作。

### 串接式（cascade）控制

swampd 典型的設計是兩層迴路串起來：

```mermaid
graph LR
    T1["CPU margin"] --> TP1["thermal PID<br/>(margin)"]
    T2["Inlet temp"] --> TP2["stepwise"]
    T3["DIMM temp"] --> TP3["thermal PID<br/>(temp)"]
    TP1 --> Z{"zone<br/>取最大值"}
    TP2 --> Z
    TP3 --> Z
    Z -->|setpoint| FP["fan PID"]
    TACH["風扇轉速"] --> FP
    FP --> PWM["PWM"]
```

1. **thermal 控制器**（`temp`、`margin`、`stepwise`）各自看自己的感測器，算出「我希望風扇多快」，丟進 zone 的 setpoint 清單。
2. **zone 取所有 setpoint 的最大值**：誰最熱就聽誰的。
3. **fan 控制器**拿這個值當目標，對照實際轉速算出 PWM 寫給風扇。

### 兩個週期

每個 zone 用一個 timer 驅動，有兩種節奏：

| 設定（JSON） | 預設 | 做什麼 |
|---|---|---|
| `cycleIntervalTimeMS` | 100 ms | 每次都跑 fan 控制器、寫 PWM |
| `updateThermalsTimeMS` | 1000 ms | 每隔這麼久才重新讀溫度、跑 thermal 控制器、更新 setpoint |

也就是說，**風扇迴路比溫度迴路快 10 倍**：溫度變化慢，沒必要每 100 ms 重算；風扇轉速則要快速追上目標。

每個 thermal 週期，zone 會做這幾件事（`pid/pidloop.cpp` 的 `processThermals()`）：

1. 更新所有感測器讀值，檢查有沒有失效或逾時（決定要不要進 failsafe）。
2. 清空上一輪的 setpoint 和 ceiling。
3. 跑每個 thermal 控制器，收集新的 setpoint／ceiling。
4. 決定最終 setpoint：**所有 setpoint 取最大值，再被所有 ceiling 的最小值壓住，最後不能低於 `minThermalOutput`**。

## 控制器種類

| `type` | 輸入怎麼合併 | 用途 |
|---|---|---|
| `fan` | 所有輸入風扇 | 把 zone 的 setpoint 轉成 PWM，也負責寫出 PWM |
| `temp` | 取**最大值**（最熱的那顆） | 絕對溫度，數值越大越熱 |
| `margin` | 取**最小值**（離上限最近的那顆） | 距離過熱門檻還剩幾度，數值越小越熱 |
| `power` | 取最大值 | 功耗，用法同 `temp` |
| `powersum` | 所有輸入**加總** | 例如整個 zone 的總功耗 |
| `stepwise` | 取最大值 | 查表，不做 PID |

### temp 與 margin

**margin** 是「離門檻還剩多少度」。例如 CPU 在 100°C 開始降頻，目前 80°C，margin 就是 20。用 margin 的好處是不同元件的門檻不同，換算成 margin 之後可以用同一套邏輯控制。

### stepwise

stepwise 是查表：

```text
reading: 45  46  47      （輸入溫度，必須遞增，最多 20 項）
output : 5000 2400 2600  （對應的輸出）
```

每個週期取輸入的最大值，在 `reading` 裡找**小於等於它的最大一項**，輸出對應的 `output`。`positiveHysteresis`／`negativeHysteresis` 設定遲滯：溫度要多升（或多降）這麼多才換檔，避免在邊界來回跳。

`isCeiling: true` 時，它輸出的是**上限**而不是 setpoint，可以用來限制風扇最高轉速（例如機器關機時不需要全速）。

## PID 演算法

核心在 `pid/ec/pid.cpp`，每次呼叫做這些事：

```text
error  = setpoint - input
P      = proportionalCoeff * error
I      = clamp(上次 I + error * integralCoeff * samplePeriod, integralLimit_min, integralLimit_max)
D      = derivativeCoeff * (error - 上次 error) / samplePeriod
FF     = (setpoint + feedFwdOffsetCoeff) * feedFwdGainCoeff

output = clamp(P + I + D + FF, outLim_min, outLim_max)
再套用 slew rate：每秒最多上升 slewPos、下降 slewNeg（0 表示不限制）
```

這個公式有兩個容易踩的地方：

1. **error 是 `setpoint - input`**。對 `temp` 控制器來說，溫度超過 setpoint 時 error 是負的，但我們要的是風扇**加速**，所以 **`temp` PID 的 P、I 係數要填負數**。`margin` 相反：margin 低於 setpoint 代表太熱，error 為正，係數用正數。upstream 的設定裡可以看到 temp PID 用 `PCoefficient: -0.15`、`ICoefficient: -4.64` 這樣的值。
2. **slew 的方向**：程式算的是 `lastOutput + slewNeg * samplePeriod` 當下限，所以 **`slewNeg` 要填負值**，才代表「每秒最多下降多少」。

另外，`derivativeCoeff` 是比較晚加入的參數，JSON 裡可以省略（預設 0）。實務上風扇控制多半只用 PI，D 項對雜訊很敏感。

### 一個常見的 fan 控制器寫法

Meta 的 Tioga Pass 設定（upstream `configurations/meta/fbtp.json`）裡，fan PID 長這樣：

```json
{
  "Type": "Pid",
  "Class": "fan",
  "Name": "SP_FAN0_TACH",
  "Inputs": ["SP_FAN0_TACH"],
  "Outputs": ["Pwm 1"],
  "Zones": ["Left"],
  "PCoefficient": 0.0,
  "ICoefficient": 0.0,
  "FFGainCoefficient": 1.0,
  "FFOffCoefficient": 0.0,
  "ILimitMin": 0.0,
  "ILimitMax": 0.0,
  "OutLimitMin": 10.0,
  "OutLimitMax": 100.0,
  "SlewNeg": 0.0,
  "SlewPos": 0.0
}
```

P 和 I 都是 0、FF gain 是 1，代入公式就是 `output = setpoint`：**fan 控制器不做閉迴路，直接把 thermal 那層算出的值當 PWM 百分比輸出**（再夾在 10–100% 之間）。這時 thermal 控制器的輸出單位就是 PWM %，而不是 RPM。不少平台都這樣用，因為讓 thermal 層直接決定 PWM 比較好調，風扇轉速閉迴路帶來的好處有限。

## 設定

### 設定從哪裡來

swampd 啟動時依序找 `config.json`（`main.cpp` 的 `searchConfigurationPath()`）：

1. 目前工作目錄
2. `/var/lib/swampd/config.json`
3. `/usr/share/swampd/config.json`

也可以用 `--conf` 指定路徑。**找不到 JSON 檔時，才改從 D-Bus 讀設定**，也就是 Entity Manager 根據 FRU 內容 expose 出來的 `xyz.openbmc_project.Configuration.Pid`、`.Pid.Zone`、`.Stepwise` 物件。現在大多數平台走 D-Bus 這條路，好處是同一個 image 可以依據實際插的板子、風扇數量載入不同設定。

改了設定之後，`systemctl reload phosphor-pid-control`（送 SIGHUP）就會重新載入，不必重啟。

### JSON 格式

JSON 有兩個頂層 key：`sensors`（有哪些感測器、怎麼讀寫）和 `zones`（每個 zone 的參數與控制器）。

```json
{
  "sensors": [
    {
      "name": "fan1",
      "type": "fan",
      "readPath": "/xyz/openbmc_project/sensors/fan_tach/fan1",
      "writePath": "/sys/class/hwmon/hwmon0/pwm1",
      "min": 0,
      "max": 255
    },
    {
      "name": "cpu_margin",
      "type": "margin",
      "readPath": "/xyz/openbmc_project/sensors/temperature/cpu_margin",
      "timeout": 4
    }
  ],
  "zones": [
    {
      "id": 0,
      "minThermalOutput": 25.0,
      "failsafePercent": 100.0,
      "pids": [
        {
          "name": "cpu",
          "type": "margin",
          "inputs": ["cpu_margin"],
          "setpoint": 10.0,
          "pid": {
            "samplePeriod": 1.0,
            "proportionalCoeff": 3.0,
            "integralCoeff": 0.3,
            "feedFwdOffsetCoeff": 0.0,
            "feedFwdGainCoeff": 0.0,
            "integralLimit_min": 0.0,
            "integralLimit_max": 100.0,
            "outLim_min": 25.0,
            "outLim_max": 100.0,
            "slewNeg": 0.0,
            "slewPos": 0.0
          }
        },
        {
          "name": "fans",
          "type": "fan",
          "inputs": ["fan1"],
          "setpoint": 0.0,
          "pid": {
            "samplePeriod": 0.1,
            "proportionalCoeff": 0.0,
            "integralCoeff": 0.0,
            "feedFwdOffsetCoeff": 0.0,
            "feedFwdGainCoeff": 1.0,
            "integralLimit_min": 0.0,
            "integralLimit_max": 0.0,
            "outLim_min": 25.0,
            "outLim_max": 100.0,
            "slewNeg": 0.0,
            "slewPos": 0.0
          }
        }
      ]
    }
  ]
}
```

上面是示意用的係數，不能直接拿去用。幾個欄位說明：

- **`readPath`** 決定讀法：含 `/xyz/openbmc_project/` 是被動 D-Bus 感測器；含 `/sys/` 是直接讀 sysfs；含 `/xyz/openbmc_project/extsensors/` 則由 swampd 自己在 D-Bus 上建立感測器，數值由外部（例如 host）寫入。
- **`writePath`** 只對 `fan` 有意義：`/sys/...` 直接寫 sysfs；`/xyz/openbmc_project/sensors/fan_tach/fanN` 則寫 D-Bus 的 `Control.FanPwm`。sysfs 路徑可以用 `**` 代替會變動的 hwmon 編號。
- **`min`／`max`**：`max` 非 0 時，控制器輸出的百分比會換算到 min–max 之間再寫出（例如 0–255）。
- **`timeout`**：秒，設 0 表示不檢查。**預設值是風扇 0、其他類型 2 秒**（`Sensor::getDefaultTimeout()`）；upstream `configure.md` 寫成「fan 2 秒、其他 0」，剛好相反，以程式為準，QEMU 實測見 [DbusPidZone 篇](./pid_control_zone.md#timeout-造成的-failsafe)。超過這麼久沒收到新值就進 failsafe。
- **fan 控制器的 `setpoint` 沒有作用**，它的目標來自 zone。

### Entity Manager 的寫法

D-Bus 設定的 key 名稱和 JSON 不同但對得起來：

| JSON | Entity Manager |
|---|---|
| `type` | `Class`（`Type` 固定是 `Pid` 或 `Stepwise`） |
| `inputs` | `Inputs`（填感測器名稱，不是路徑） |
| fan 感測器的 `writePath` | `Outputs`（填 PWM 感測器名稱） |
| zone 的 `id` | `Zones`（填 zone 名稱，對應 `Pid.Zone` 的 `Name`） |
| `proportionalCoeff`／`integralCoeff`／`derivativeCoeff` | `PCoefficient`／`ICoefficient`／`DCoefficient` |
| `feedFwdOffsetCoeff`／`feedFwdGainCoeff` | `FFOffCoefficient`／`FFGainCoefficient` |
| `integralLimit_min/max`、`outLim_min/max` | `ILimitMin/Max`、`OutLimitMin/Max` |
| `slewNeg`／`slewPos` | `SlewNeg`／`SlewPos` |
| stepwise 的 `reading`／`output`（dictionary） | `Reading`／`Output`（一般陣列） |
| zone 的 `minThermalOutput`／`failsafePercent` | `Pid.Zone` 的 `MinThermalOutput`／`FailSafePercent` |

D-Bus 設定還有幾個 JSON 沒有的選項：

- **`Profiles`**：控制器只在某個 profile 生效時才載入。profile 由 D-Bus 上的 `xyz.openbmc_project.Control.ThermalMode` 的 `Current` 決定（例如「效能」「安靜」模式），`Current` 一改，swampd 會自動重新載入整份設定。
- **`MissingIsAcceptable`**：列出的感測器不存在時，不算失效（例如選配的元件沒插）。
- **`InputUnavailableAsFailed`**：設成 false 時，感測器 unavailable 不會觸發 failsafe。典型用途是**主機關機時 CPU／DIMM 溫度讀不到**，但風扇常開的系統不該因此衝到全速。

## Failsafe

swampd 不確定狀況時，會讓 zone 進入 **failsafe**，把風扇拉到 `failsafePercent`。觸發條件（`pid/zone.hpp` 的 `processSensorInputs()` 與 `dbus/dbuspassive.cpp` 的 `getFailed()`）：

- 感測器**超過 `timeout` 沒有更新**。
- 感測器被標成失效：`OperationalStatus` 的 `Functional` 為 false、critical 門檻告警成立、讀值無效（例如 NaN）。
- 設定裡列的感測器 **D-Bus 物件不存在**（除非在 `MissingIsAcceptable` 裡）。
- 感測器 `Available` 為 false（除非 `InputUnavailableAsFailed` 設成 false）。
- **margin 感測器讀到 0 或負值**：讀值本身沒錯，但代表已經沒有餘裕，PID 顯然壓不住，直接進 failsafe。
- 剛啟動、還沒收到任何讀值時，所有感測器都先算缺值，收到值才解除。

進 failsafe 之後的輸出：

- 預設是 **`max(PID 算出的值, failsafePercent)`**：PID 算出更高的值時照用。
- 編譯時開 `strict-failsafe-pwm` 選項，則**強制等於 failsafePercent**，就算 PID 想要更高也不行。
- 個別 PID 可以設自己的 `FailSafePercent`；觸發 failsafe 的感測器分屬不同 PID 時，取其中最大值。
- 開 tuning 模式（`-t`）時不會進 failsafe。

## 手動模式與 D-Bus 介面

swampd 的 bus name 是 `xyz.openbmc_project.State.FanCtrl`。每個 zone 一個物件（沒有任何 zone 時 `fanctrl` 底下是空的，journal 會印 `No fan zones, application pausing until new configuration`；QEMU bletchley 的預設 image 就是這樣，因為 PID 設定所依附的 baseboard 在 QEMU 裡認不出來，完整的 `busctl` 實測輸出見 [DbusPidZone 篇](./pid_control_zone.md#在-qemu-bletchley-上實測)）：

```bash
busctl tree xyz.openbmc_project.State.FanCtrl

# 看 zone 0 的狀態
busctl get-property xyz.openbmc_project.State.FanCtrl \
    /xyz/openbmc_project/settings/fanctrl/zone0 \
    xyz.openbmc_project.Control.Mode FailSafe

# 切到手動模式：swampd 停止寫 PWM，交給別人控制
busctl set-property xyz.openbmc_project.State.FanCtrl \
    /xyz/openbmc_project/settings/fanctrl/zone0 \
    xyz.openbmc_project.Control.Mode Manual b true
```

切到 `Manual` 之後，swampd 該 zone 的迴路會空轉，PWM 由人或其他工具直接寫（sysfs `pwmN` 或 `Control.FanPwm` 的 `Target`）。量測風扇特性、壓力測試時常用；**做完記得切回 `false`**，否則風扇會一直停在手動設定的轉速。

除了 zone 本身，每個 thermal 控制器在 `zone<N>/<控制器名稱>` 底下也有自己的物件：`Debug.Pid.ThermalPower` 可以看它當下的 `Input`、`Leader`、`Output`，`Object.Enable` 的 `Enabled` 設成 false 則能在執行中暫時排除它；zone 的 `Debug.Pid.Zone.Leader` 則顯示目前是誰決定風扇轉速。細節見 [DbusPidZone 導讀](./pid_control_zone.md)。

同樣的切換也有 IPMI OEM 指令（netfn `0x2e`、cmd `0x04`、OEN `0xcf 0xc2`），讓 host 端工具可以切手動、查 failsafe，格式見 upstream 的 `ipmi.md`。

## 除錯與調參

### 先看 journal

```bash
journalctl -u phosphor-pid-control -f
```

swampd 在最大 setpoint 的來源改變時會印一行，例如 `PID Zone 0 max SetPoint 68.000000 requested by inlet_pid`，由此可以看出**現在是哪個控制器在決定風扇轉速**；來源是 `Minimum` 代表所有控制器都低於 `minThermalOutput`，`Ceiling` 代表被 stepwise ceiling 壓住。進出 failsafe 也會記錄是哪個感測器、什麼原因。

### 啟動參數與開關檔

| 參數 | 開關檔（存在就啟用，免改 service） | 作用 |
|---|---|---|
| `-l <dir>` | `/etc/thermal.d/logging`（內容可寫 log 目錄） | 每個 zone 寫一份 CSV：`<dir>/zone_<id>.log` |
| `-t` | `/etc/thermal.d/tuning` | tuning 模式：fan setpoint 改讀 `/etc/thermal.d/setpoint`（RPM），且不進 failsafe |
| `-g` | `/etc/thermal.d/corelogging` | 記錄每個 PID 的內部計算：`pidcoeffs.<name>`、`pidcore.<name>` |
| `-d` | `/etc/thermal.d/debugging` | 額外的 debug 輸出 |

開關檔是啟動時讀的，建好之後要重啟 service 才生效。zone log 的欄位（以目前程式的 `initializeLog()` 為準；upstream `tuning.md` 寫的 `epoch_ms,setpt,fan1,...,fleeting,failsafe` 是舊格式）：

```text
epoch_ms,setpt,requester,fan1,fan1_raw,fan1_pwm,fan1_pwm_raw,...,temp1,temp1_raw,...,failsafe
```

`requester` 是當下決定 setpoint 的控制器名稱，各欄位的意思見 [DbusPidZone 導讀](./pid_control_zone.md#讀-zone-log)。

`pidcore.*` 會記下每一步的 error、P、I、D、FF、clamp 前後的輸出，PID 行為不如預期時最有用；但它長得很快，用完要關掉。

### 調參流程（JSON 設定）

upstream `tuning.md` 建議的順序：

1. **先調 fan 迴路**：開 `-t`，在 `/etc/thermal.d/setpoint` 寫一個固定 RPM，看風扇多快、多穩地追上；或用 `tools/fan_rpm_loop_test.sh` 掃過一串 RPM，收集風扇的反應曲線。
2. **再調 thermal 迴路**：在實際負載下看溫度和 setpoint 的變化，調 P、I 和 setpoint。
3. 每次改完 `config.json`，重啟或 reload，再收一次 log 比較。

## 常見問題

- **風扇一直全速**：幾乎都是 failsafe。看 journal 找是哪個感測器、什麼原因：名稱打錯（D-Bus 上不存在）、主機關機時 CPU 溫度 unavailable、margin 感測器的門檻沒設好讀到 0。
- **溫度越高風扇越慢**：`temp` 控制器的係數忘了用負數。
- **風扇轉速忽快忽慢**：P 太大或 I 太大；stepwise 沒設遲滯；或 `slewPos`／`slewNeg` 沒限制變化速度。
- **調了 PWM 沒反應**：zone 還在自動模式，swampd 每 100 ms 就把它寫回去；先切 `Manual`。
- **改了 Entity Manager 設定沒生效**：確認板子上沒有殘留的 `config.json`（有 JSON 就不會讀 D-Bus），再 `systemctl reload phosphor-pid-control`。

## 參考

- phosphor-pid-control：https://github.com/openbmc/phosphor-pid-control
- 設定說明（configure.md）：https://github.com/openbmc/phosphor-pid-control/blob/master/configure.md
- 調參與 log（tuning.md）：https://github.com/openbmc/phosphor-pid-control/blob/master/tuning.md
- Entity Manager 的 Pid／Stepwise schema：https://github.com/openbmc/entity-manager/tree/master/schemas
- Control.Mode 介面：https://github.com/openbmc/phosphor-dbus-interfaces/blob/master/yaml/xyz/openbmc_project/Control/Mode.interface.yaml
