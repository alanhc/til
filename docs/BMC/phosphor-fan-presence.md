# phosphor-fan-presence

phosphor-fan-presence 名字裡只有 presence，實際上是 OpenBMC **一整組風扇相關 daemon 的 repo**：判斷風扇在不在、決定風扇轉多快、檢查風扇有沒有壞、溫度告警成立時關機。每支 daemon 各自獨立，可以在 build 時只挑需要的。

它和 [phosphor-pid-control](./pid_control.md) 是 OpenBMC 兩條不同的散熱路線：pid-control 只負責控制，用 PID 算轉速；phosphor-fan-presence 從偵測、控制到故障處理都包了，控制用的是規則與事件。上游 repo 裡附設定檔的平台是 IBM 的 Power 系列（`p10bmc`、`witherspoon`、`huygens`）。兩條路線的比較與散熱整體概念見 [Thermal Management](./thermal.md)。

## 五支 daemon

| daemon | systemd unit | 做什麼 | 預設 build |
|---|---|---|---|
| fan presence | `phosphor-fan-presence-tach@<N>` | 判斷每顆風扇在不在位，更新 inventory 的 `Present` | 是 |
| fan control | `phosphor-fan-control@<N>` | 依事件與規則算出風扇目標轉速並寫出 | 是 |
| fan monitor | `phosphor-fan-monitor@<N>` | 比對目標與實際轉速，判斷風扇是否故障；缺風扇或壞風扇太多時關機 | 是 |
| sensor monitor | `sensor-monitor` | 溫度等感測器的 Shutdown 等級告警成立一段時間後關機，其他等級告警記事件 | 是 |
| cooling type | （需另外啟用） | 依 GPIO 或參數把系統標成氣冷或水冷 | 否 |

unit 名稱後面的 `@<N>` 是 systemd template 的實例參數，通常是 `@0`，對應第 0 個 chassis。

它們之間透過 D-Bus 串起來，不直接互相呼叫：

```text
 fan tach 感測器 (dbus-sensors / phosphor-hwmon)
        │  /xyz/openbmc_project/sensors/fan_tach/fan0_0
        ▼
 fan presence ──寫──→ inventory: .../fan0  Present = true/false
                              │
        ┌─────────────────────┼──────────────────────┐
        ▼                     ▼                      ▼
   fan control           fan monitor            Redfish / IPMI
   讀 Present、溫度       讀 Present、目標與      顯示風扇狀態
   寫 Target ───────────→ 實際轉速
                          寫 Functional，必要時關機
```

## 設定檔放哪裡

四支主要 daemon 共用同一套搜尋規則，這也是這個 repo 的特色：

1. **覆寫目錄** `/etc/phosphor-fan-presence/<app>/`：可寫，放測試用設定，韌體更新不會動它。
2. **支援目錄** `/usr/share/phosphor-fan-presence/<app>/`：唯讀，隨 image 安裝。
   - 先看目錄底下有沒有設定檔。
   - 沒有的話，依 D-Bus 上 `xyz.openbmc_project.Inventory.Decorator.Compatible` 的 `Names`（例如 `com.ibm.Hardware.Chassis.Model.Rainier`）逐一找同名子目錄。

`<app>` 是 `presence`、`control`、`monitor`。靠 `Compatible` 選子目錄，**一份 image 可以帶多種機型的設定**，開機後依實際機型載入。這跟 [Entity Manager](./entity_manager.md) 用 Probe 選設定的目的相同，做法比較單純。

幾個共同行為：

- 找不到設定檔而主機已上電時，daemon 記錄錯誤並結束，**主機會因此無法開機**。沒有散熱設定就不讓機器跑，是刻意的保守設計。
- 覆寫目錄的設定在韌體更新後仍然有效。測試完要記得刪掉，否則新 image 的設定永遠不會被用到。
- 改完設定可以送 SIGHUP 重新載入，例如 `systemctl kill -s HUP phosphor-fan-control@0.service`。
- 想知道實際載入哪個檔案：`journalctl -u <unit> | grep Loading`。
- 舊版用 build 時的 YAML 設定，已經棄用，現在預設是執行期讀 JSON。

## Fan presence：風扇在不在

設定檔是 `presence/config.json`，每顆風扇一筆：

```json
[
  {
    "name": "fan0",
    "path": "/system/chassis/motherboard/fan0",
    "methods": [
      { "type": "tach", "sensors": ["fan0_0", "fan0_1"] },
      { "type": "gpio", "key": 1,
        "physpath": "/sys/bus/i2c/devices/1-0001",
        "devpath": "/dev/input/by-path/platform-gpio-keys-polled-event" }
    ],
    "rpolicy": { "type": "anyof" }
  }
]
```

- **`path`**：inventory 物件的路徑（相對於 `/xyz/openbmc_project/inventory`），結果寫到這個物件的 `xyz.openbmc_project.Inventory.Item.Present`。
- **`methods`**：偵測方法，可以有多個。
  - **`tach`**：看轉速感測器。有轉速就代表風扇在。好處是不需要額外接線；缺點是風扇插著但不轉時也會被當成不在位。
  - **`gpio`**：看專用的在位腳位。插槽上有一根腳在風扇插入時被拉低或拉高，kernel 用 `gpio-keys` 把它變成 input 事件，daemon 讀 `/dev/input/...` 的按鍵事件。
- **`rpolicy`**：多個方法時怎麼合併。
  - **`anyof`**：任一方法說在就算在，全部說不在才算不在。
  - **`fallback`**：先用第一個方法，它說不在時才改看下一個。

風扇上有 EEPROM 時可以加 `eeprom` 設定（`bus_address`、`driver_name`、`bind_delay_ms`）。偵測到風扇插入後，daemon 會重新綁定 EEPROM driver，讓 VPD 收集程式讀到新風扇的料號與序號。

## Fan control：轉多快

fan control 不跑 PID，而是一套**事件驅動的規則引擎**：「當某些 D-Bus 屬性變了，就執行某些動作」。

### 設定檔

| 檔案 | 必要 | 內容 |
|---|---|---|
| `fans.json` | 是 | 每顆風扇屬於哪個 zone、轉速感測器名稱、寫目標用的介面（`Control.FanSpeed` 是 RPM，`Control.FanPwm` 是 PWM） |
| `zones.json` | 是 | 每個 zone 的開機目標、預設下限、加減速節奏 |
| `groups.json` | 是 | 給 D-Bus 物件路徑取群組名稱，例如「所有風扇 inventory」「所有 PCIe 溫度」 |
| `events.json` | 是 | 規則本體：群組 + 觸發條件 + 動作 |
| `profiles.json` | 否 | profile 啟用時才載入某些事件 |
| `manager.json` | 否 | daemon 本身的運作參數，不影響控制邏輯 |
| `pcie_cards.json` | 否 | PCIe 卡型號與所需的風扇下限 |

### Zone 參數

```json
{
  "name": "0",
  "poweron_target": 18000,
  "default_floor": 18000,
  "increase_delay": 5,
  "decrease_interval": 30
}
```

- **`poweron_target`**：主機一上電就先設這個轉速，等規則接手。沒設 `default_ceiling` 時它也是上限。
- **`default_floor`**：預設下限。
- **`increase_delay`**／**`decrease_interval`**：加速、減速的節奏（秒）。這段時間內收到的所有加速或減速要求會先累積，時間到才取其中最高的目標套用。**加速通常設得比減速快**：溫度上升要快反應，下降時慢慢降，避免轉速來回擺動。

### 事件 = 群組 + 觸發 + 動作

上游文件裡的例子：任一風扇不在位，就把轉速鎖在 15000 RPM。

```json
{
  "name": "fan(s) missing",
  "groups": [
    { "name": "fan inventory",
      "interface": "xyz.openbmc_project.Inventory.Item",
      "property": { "name": "Present" } }
  ],
  "triggers": [
    { "class": "init", "method": "get_properties" },
    { "class": "signal", "signal": "properties_changed" }
  ],
  "actions": [
    { "name": "count_state_before_target",
      "count": 1, "state": false, "target": 15000 }
  ]
}
```

- **群組**：要看的 D-Bus 物件與屬性。這裡是 `fan inventory` 群組裡每顆風扇的 `Present`。
- **觸發**：何時執行動作。

  | 觸發 | 時機 |
  |---|---|
  | `init` | daemon 啟動時讀一次屬性 |
  | `signal` | D-Bus signal，例如屬性變化、介面新增或移除、服務擁有者改變 |
  | `timer` | 定時，一次性或重複 |
  | `parameter` | 某個內部參數被改時 |
  | `poweron`／`poweroff` | 主機上電或斷電時 |

- **動作**：讀群組的值，決定轉速。這裡的 `count_state_before_target` 是「有 1 個以上成員的值是 `false`，就把目標鎖在 15000」。

daemon 把群組裡所有屬性的最新值存在一份 **object cache**，觸發時更新 cache，動作從 cache 讀，不必每次都查 D-Bus。

### 常用動作

| 動作 | 做什麼 |
|---|---|
| `set_net_increase_target` | 群組裡有值超過門檻時，依超出多少乘上倍率，要求加速 |
| `set_net_decrease_target` | 群組裡的值都低於門檻時，依低多少要求減速 |
| `count_state_floor`／`count_state_before_target` | 群組裡有幾個成員處於某狀態時，鎖住下限或目標 |
| `mapped_floor` | 查多維表決定下限：先依「關鍵群組」（例如環境溫度）選一張表，再依其他群組的值查出下限 |
| `target_from_group_max` | 依群組最大值查表得出目標 |
| `pcie_card_floors` | 依插了哪些 PCIe 卡決定下限 |
| `default_floor_on_missing_owner`／`set_target_on_missing_owner` | 提供感測器的服務掛掉時，退回預設下限或指定目標 |
| `override_fan_target` | 條件成立時直接覆寫特定風扇的目標 |
| `call_actions_based_on_timer` | 用計時器定期呼叫其他動作 |

### hold 與 parameter

兩個貫穿所有動作的機制：

- **hold**：動作可以對下限或目標下 hold，例如「至少 18000」。其他動作不能把值設到 hold 以下，直到下 hold 的動作自己解除。多個 hold 同時存在時取最高的。這讓「缺風扇時一律高轉速」這種安全規則不會被溫度規則蓋掉。
- **parameter**：動作之間交換資料的鍵值對。例如一個動作依 PCIe 卡算出 `pcie_floor_index`，另一個 `mapped_floor` 讀它查表。

整體思路是**用下限保底，再依溫度往上加**：配置相關的規則（插了什麼卡、環境溫度、海拔）決定下限；溫度超標時用 net increase 往上推，溫度回落時用 net decrease 慢慢降回下限。

### Profile 與散熱模式

`profiles.json` 定義 profile 與啟用條件（目前支援 `all_of`：列出的 D-Bus 屬性全部符合才啟用）。事件可以標註屬於哪些 profile：**沒標 profile 的事件永遠生效**，有標的只在 profile 啟用時載入。

zone 在 D-Bus 上提供 `xyz.openbmc_project.Control.ThermalMode`，使用者可以切換散熱模式，例如提高下限以應付 BMC 偵測不到的配置。

## Fan monitor：有沒有壞

fan monitor 判斷風扇是否正常運作，結果寫到 inventory 物件的 `xyz.openbmc_project.State.Decorator.OperationalStatus` `Functional`。

### 判斷方法

核心是**實際轉速有沒有跟上目標**。每個轉子（rotor，一顆風扇可能有前後兩個）的允許範圍是：

```text
下限 = target × (100 − deviation) / 100 × factor + offset
上限 = target × (100 + deviation) / 100 × factor + offset
```

`deviation` 是允許偏差百分比，可以另外用 `upper_deviation` 設不同的上偏差。`factor`、`offset` 用來修正同一顆風扇的兩個轉子轉速本來就不同的情況，例如後轉子比前轉子快 1.45 倍。

落在範圍外不會立刻判故障，有兩種判定方法：

| method | 做法 |
|---|---|
| `timebased`（預設） | 連續超出範圍 `allowed_out_of_range_time` 秒才判故障；回到範圍內連續 `functional_delay` 秒才恢復 |
| `count` | 上下計數器：每次超出範圍 +1、在範圍內 −1，累積到 `threshold` 判故障，降回 0 才恢復。適合時好時壞的風扇 |

一顆風扇有幾個轉子故障才算整顆故障，由 `num_sensors_nonfunc_for_fan_nonfunc` 決定。

### 開機與信任群組

剛上電、主機剛關機、風扇控制器還沒初始化時，轉速讀值可能全是 0，此時判斷會誤報。monitor 有幾種保護：

- **`monitor_start_delay`**：上電後延遲幾秒才開始監控。
- **sensor trust group**：把一群轉速感測器分成一組，用 `NonzeroSpeed` 規則判斷能不能信任。**組裡全部讀到 0** 時，比較可能是讀取路徑出問題而不是所有風扇同時壞掉，於是整組暫停監控。

### 錯誤與關機

- **`fan_missing_error_delay`**：風扇不在位超過幾秒才記錯誤；不設就不記。
- **`nonfunc_rotor_error_delay`**：轉子判定故障後延遲幾秒才記錯誤。
- **`num_nonfunc_rotors_before_error`**：故障轉子數少於這個數時只記資訊等級事件，達到才記錯誤。

`fault_handling.power_off_config` 定義關機規則：

```json
"fault_handling": {
  "power_off_config": [
    { "type": "hard", "cause": "missing_fan_frus", "count": 1,
      "delay": 25, "state": "at_pgood" },
    { "type": "soft", "cause": "nonfunc_fan_rotors", "count": 2,
      "delay": 30, "state": "runtime" },
    { "type": "epow", "cause": "nonfunc_fan_rotors", "count": 3,
      "service_mode_delay": 300, "meltdown_delay": 300 }
  ]
}
```

| 欄位 | 選項 |
|---|---|
| `type` | `hard`：立即斷電；`soft`：請主機 OS 正常關機；`epow`：先發出即將斷電的警告，再倒數斷電 |
| `cause` | `missing_fan_frus`：缺幾顆風扇；`nonfunc_fan_rotors`：壞幾個轉子；`fan_frus_with_nonfunc_rotors`：有壞轉子的風扇有幾顆 |
| `state` | `at_pgood`：上電時就檢查，條件成立會擋住開機；`runtime`（預設）：主機運行後才檢查 |

`epow` 是兩段式：條件成立後等 `service_mode_delay` 秒，期間若修好（例如換上風扇）就取消；時間到仍未修好，就設定 thermal alert 屬性，再等 `meltdown_delay` 秒強制斷電，這段**不可取消**。第一段時間就是給維修人員熱插拔換風扇用的。

## Sensor monitor：溫度告警關機

sensor monitor 的設定是 build 時決定的，沒有 JSON：

- **ShutdownAlarmMonitor**：監看所有感測器的 `Sensor.Threshold.HardShutdown`、`SoftShutdown` 告警。告警成立後啟動計時器，時間到告警仍未解除就關機，並記錄事件。延遲由 build 選項 `sensor-monitor-hard-shutdown-delay`、`sensor-monitor-soft-shutdown-delay` 設定（毫秒）。
- **ThresholdAlarmLogger**：Warning、Critical、PerformanceLoss 告警成立時記錄事件，解除時再記一筆資訊等級的事件。

這一層補上 fan monitor 管不到的情況：風扇都正常，但某個元件還是過熱。

## 除錯工具：fanctl

`fanctl` 是 phosphor-fan-presence 附的命令列工具：

```bash
fanctl status            # 系統電源狀態、fan control service 狀態、各風扇概況
fanctl get               # 每個轉子的目標與實際轉速
fanctl set 10500         # 手動設定所有風扇目標（會停掉 phosphor-fan-control）
fanctl set 8500 fan0_0   # 只設定指定的風扇
fanctl resume            # 恢復自動控制（重新啟動 phosphor-fan-control）
fanctl reload            # 重新載入 JSON 設定
fanctl dump              # 讓 fan control 把內部狀態寫到 /tmp/fan_control_dump.json
fanctl query_dump -s zones            # 各 zone 的目標、下限、目前的 hold
fanctl query_dump -s flight_recorder  # 最近的重要事件，例如每次 zone 目標改變
fanctl query_dump -s objects -n sensors/temperature -p Value  # object cache 裡的溫度
```

**`fanctl set` 會停掉整個 fan control service**，風扇停在手動設定的轉速。做完記得 `fanctl resume`。上游文件提醒：系統若還沒設定好自動控制，resume 前要先設一個安全的轉速。

`query_dump -s zones` 最有用：直接看到每個 zone 目前的目標、下限，以及是**哪些 hold** 把轉速撐在那裡。風扇降不下來時，通常就是某個 hold 沒解除。

## 常見問題

- **風扇一直高轉速**：`fanctl query_dump -s zones` 看有哪些 hold。常見是某顆風扇被判定不在位（觸發缺風扇規則），或提供感測器的服務掛了（`*_on_missing_owner` 動作退回預設下限）。
- **新風扇插上去還是顯示不在位**：用 tach 偵測時，風扇要真的轉起來才算在；用 GPIO 偵測時檢查 `gpio-keys` 的 device tree 與 `key` 編號。
- **開機被擋住**：查 fan presence、fan control、fan monitor 的 journal。可能是找不到設定檔（`Compatible` 名稱對不上子目錄），或 `at_pgood` 的關機規則因缺風扇而成立。
- **改了設定沒生效**：先確認 `/etc/phosphor-fan-presence/` 底下沒有舊的覆寫檔，再看 journal 的 `Loading` 確認實際載入的路徑。
- **風扇被誤判故障**：調 `deviation`、`allowed_out_of_range_time`；兩個轉子轉速本來就不同時設 `factor`／`offset`；開機初期誤報就加 `monitor_start_delay` 或信任群組。

## 參考

- phosphor-fan-presence repo：https://github.com/openbmc/phosphor-fan-presence
- Fan presence 設定：https://github.com/openbmc/phosphor-fan-presence/blob/master/docs/presence/README.md
- Fan control 設定：https://github.com/openbmc/phosphor-fan-presence/blob/master/docs/control/README.md
- Fan control 事件與動作：https://github.com/openbmc/phosphor-fan-presence/blob/master/docs/control/events.md
- Fan monitor 設定：https://github.com/openbmc/phosphor-fan-presence/blob/master/docs/monitor/README.md
- fanctl：https://github.com/openbmc/phosphor-fan-presence/blob/master/docs/control/fanctl/README.md
- Control.ThermalMode 設計文件：https://github.com/openbmc/docs/blob/master/designs/thermal-control-modes.md

相關筆記：[thermal](./thermal.md)、[pid_control](./pid_control.md)、[dbus-sensors](./dbus-sensors.md)、[entity_manager](./entity_manager.md)、[hwmon](./hwmon.md)。
