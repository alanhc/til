# dbus-sensors

dbus-sensors 是 OpenBMC 裡**把感測器讀值放上 D-Bus** 的一組 daemon。溫度、電壓、電流、功率、風扇轉速都靠它們讀出來，再以統一的 `xyz.openbmc_project.Sensor.*` 介面提供給 Redfish、IPMI 和風扇控制使用。

它是 [Entity Manager](./entity_manager.md) 架構裡的「反應者」：entity-manager 判斷哪些硬體存在並發佈設定，dbus-sensors 讀這些設定去建立感測器。移植新板子時怎麼從 hwmon 一路查到 D-Bus，見 [sensor_porting](./sensor_porting.md)。

## 在整條鏈中的位置

```text
JSON 設定 (Exposes) ─→ entity-manager ─→ D-Bus: inventory/.../Configuration.TMP75
                                                    │
                                                    ▼
kernel driver ─→ /sys/class/hwmon/hwmonN/temp1_input ─→ hwmontempsensor
                                                    │
                                                    ▼
                         D-Bus: /xyz/openbmc_project/sensors/temperature/Inlet_Temp
                                                    │
                     ┌──────────────────────────────┼──────────────────────┐
                     ▼                              ▼                      ▼
                  bmcweb (Redfish)          phosphor-pid-control     ipmid (SDR)
```

dbus-sensors 夾在 kernel 與 D-Bus 消費者中間。它不知道板子長什麼樣，只認得 D-Bus 上 `Configuration.<Type>` 的設定；它也不決定風扇要轉多快，只負責回報讀值與提供 PWM 寫入點。

## 設計特點

上游 README 列的幾個特點：

- **執行期可重新設定**：設定來自 D-Bus（通常是 entity-manager），硬體插拔時感測器跟著增減，不用重開 daemon。
- **一類感測器一支 daemon**：一支 daemon 出 bug 不容易波及其他類型，改某類感測器也只動一支。
- **單執行緒、非同步**：用 sdbusplus 的 asio 綁定，計時器驅動輪詢，不開多執行緒。
- **多種資料來源**：hwmon sysfs、IIO、直接透過 driver 或 bus 協定（PECI、IPMB、MCTP 等）讀取。

## 有哪些 daemon

每支都是獨立的 systemd service（`xyz.openbmc_project.<name>.service`），可在 build 時用 meson 選項個別關掉：

| daemon | 讀什麼 | 資料來源 |
|---|---|---|
| `hwmontempsensor` | I2C 溫度、溼度、氣壓感測器（TMP75、LM75A、EMC1413…） | hwmon、IIO |
| `psusensor` | PSU 與 PMBus 裝置（hot-swap controller、VR）的電壓、電流、功率、溫度、風扇 | hwmon |
| `adcsensor` | SoC 內建 ADC 量到的電壓（例如 12V、3.3V 電源軌） | IIO（經 `iio-hwmon` 轉成 hwmon） |
| `fansensor` | 風扇轉速（tach）、PWM、風扇在位 GPIO | hwmon |
| `intrusionsensor` | 機殼開闔 | GPIO 或晶片暫存器 |
| `intelcpusensor` | Intel CPU／DIMM 溫度 | PECI |
| `ipmbsensor` | 透過 IPMB 向其他控制器（如 ME）讀感測器 | IPMB |
| `nvmesensor` | NVMe 硬碟溫度 | NVMe-MI |
| `mcutempsensor` | 板上 MCU 回報的溫度 | SMBus |
| `exitairsensor` | 依風量與功耗**計算**出的出風口溫度 | 其他 D-Bus 感測器 |
| `externalsensor` | 值由別的程式透過 D-Bus 寫入的虛擬感測器 | D-Bus |
| `nvidiagpusensor`、`smbpbisensor` | NVIDIA GPU 的溫度、功耗等 | MCTP、SMBPBI |

同一 repo 裡還有幾支不算是讀值感測器、但同樣以 entity-manager 設定驅動的 daemon：`mctpreactor`（依設定建立 MCTP endpoint）、`leakdetector`（液冷漏液偵測）、`cablemonitor`（線材連接狀態）。

## 一支 daemon 怎麼運作

以最常見的 `hwmontempsensor` 為例，其他 daemon 大同小異：

### 1. 找設定

daemon 內建一張「認得哪些 `Type`」的表，例如 `TMP75` 對應 kernel driver `tmp75`。啟動時查詢 D-Bus 上 inventory 底下所有 `xyz.openbmc_project.Configuration.TMP75` 等介面的物件，取得每顆感測器的 `Name`、`Bus`、`Address`、門檻等設定。

### 2. 必要時建立 I2C 裝置

如果該位址還沒有 kernel 裝置，daemon 會自己往 `/sys/bus/i2c/devices/i2c-<Bus>/new_device` 寫入「driver 名稱 位址」，請 kernel 實例化裝置並綁上 driver；設定被移除時則寫 `delete_device` 拆掉。所以**可插拔元件上的感測器不必寫進 device tree**，等 entity-manager 確認元件存在才建立。

### 3. 對應到 hwmon 檔案

driver 綁上後會在 `/sys/class/hwmon/hwmonN/` 產生 `temp1_input` 之類的檔案。`hwmonN` 的編號每次開機可能不同，所以 daemon 不靠編號，而是**從 hwmon 目錄往上找到所屬的 I2C 裝置**（例如 `6-0049`），解析出 bus 與 address，再跟設定比對。

一顆晶片有多個通道時（例如遠端溫度二極體），設定用 `Name`、`Name1`、`Name2`… 分別對應 `temp1_input`、`temp2_input`、`temp3_input`。

### 4. 定時輪詢

每顆感測器有一個 asio 計時器，`hwmontempsensor` 預設每 0.5 秒讀一次，可用設定裡的 `PollRate`（單位秒）調整。hwmon 讀到的是放大過的整數（溫度是毫度 C），daemon 換算後寫進 D-Bus 的 `Value` property。

為了不讓 D-Bus 被微小波動洗版，**變化小於量程的 0.01% 時不更新 property**，也就不會送出 `PropertiesChanged`。

### 5. 跟著設定變化

daemon 監聽 inventory 底下 `Configuration.<Type>` 介面的變化與移除。收到變化後等 1 秒（debounce），再依新設定增減感測器。這就是 PSU 熱插拔、子板被偵測到後，對應感測器會自動出現或消失的原因。

## D-Bus 上的樣子

每顆感測器是一個物件：

```text
service : xyz.openbmc_project.HwmonTempSensor     ← 每支 daemon 各有自己的 service name
path    : /xyz/openbmc_project/sensors/<種類>/<Name>
```

`<種類>` 由單位決定：

| 種類 | 單位 |
|---|---|
| `temperature` | DegreesC |
| `voltage` | Volts |
| `current` | Amperes |
| `power` | Watts |
| `fan_tach` | RPMS |
| `fan_pwm` | Percent |
| `humidity`、`pressure`、`airflow`… | PercentRH、Pascals、CFM… |

`<Name>` 是設定裡的 `Name`，空白等不合法字元換成底線，所以 `"Inlet Temp"` 會變成 `/xyz/openbmc_project/sensors/temperature/Inlet_Temp`。

物件上常見的介面：

| 介面 | 內容 |
|---|---|
| `xyz.openbmc_project.Sensor.Value` | `Value`（讀值）、`Unit`、`MinValue`、`MaxValue` |
| `xyz.openbmc_project.Sensor.Threshold.Warning` | `WarningHigh`／`WarningLow` 門檻值，`WarningAlarmHigh`／`WarningAlarmLow` 是否觸發 |
| `xyz.openbmc_project.Sensor.Threshold.Critical` | 同上，Critical 等級 |
| `xyz.openbmc_project.State.Decorator.Availability` | `Available`：現在該不該有讀值（例如主機關機時 CPU 溫度不可用） |
| `xyz.openbmc_project.State.Decorator.OperationalStatus` | `Functional`：感測器是否被判定故障 |
| `xyz.openbmc_project.Association.Definitions` | 指回 inventory 裡所屬的硬體（例如這顆溫度屬於哪張板子） |

消費者只看這些標準介面，不在乎讀值來自哪支 daemon。這是 bmcweb 能用同一段程式碼產生所有 Redfish `Sensors` 資源的原因。

## 門檻（Thresholds）

門檻寫在 JSON 的 `Exposes` 裡：

```json
"Thresholds": [
  { "Direction": "greater than", "Name": "upper critical", "Severity": 1, "Value": 85 },
  { "Direction": "greater than", "Name": "upper non critical", "Severity": 0, "Value": 75 },
  { "Direction": "less than",    "Name": "lower critical", "Severity": 1, "Value": 5 }
]
```

- **`Severity`** 決定等級：`0` = Warning、`1` = Critical，另有 `2`–`4` 對應 PerformanceLoss、SoftShutdown、HardShutdown。
- **`Direction`** 決定是上限（`greater than` → `*High`）還是下限（`less than` → `*Low`）。
- **`Hysteresis`** 可選。沒寫時預設是量程的 1%，避免讀值在門檻附近抖動時警報反覆觸發又解除。

讀值越過門檻時，daemon 把對應的 `*AlarmHigh`／`*AlarmLow` 設成 true 並送出 signal，事件記錄（sel-logger、phosphor-logging）和 Redfish 事件就從這裡來。門檻值也可以從 D-Bus 改寫，daemon 會把新值寫回 entity-manager 的設定。

## 主機電源狀態：`PowerState`

很多感測器只在主機開機時才有意義：CPU、DIMM、VR 在主機關機時沒供電，讀了只會得到錯誤或 0。設定裡的 `PowerState` 控制何時讀：

| 值 | 何時讀 |
|---|---|
| `Always`（預設） | 一直讀，BMC 待機電源下就有的感測器用這個 |
| `On` | 主機上電後才讀 |
| `BiosPost` | 主機上電且 BIOS POST 完成後才讀 |
| `ChassisOn` | 機殼電源開啟後才讀 |

daemon 監聽 phosphor-state-manager 在 D-Bus 上的電源狀態。條件不成立時，感測器停止輪詢並標成 `Available = false`，而**不是**記成故障，也不會累計錯誤。主機開機後再恢復讀取。

## 故障判定

讀取失敗不會立刻判定故障。daemon 會累計錯誤次數，**連續 5 次**讀取失敗才把 `Functional` 設成 false、讀值設為 NaN。中間只要有一次讀成功，計數就歸零。

若讀取失敗時電源條件本來就不成立（例如主機剛關機），則只標記為不可用，不累計錯誤。這兩個狀態分開，Redfish 才能區分「感測器壞了」和「現在本來就讀不到」。

## 風扇與 PWM

`fansensor` 同時處理兩件事：

- **轉速**：讀 `fanN_input`，放在 `/xyz/openbmc_project/sensors/fan_tach/<Name>`。
- **PWM**：讀寫 `pwmN`，放在 `/xyz/openbmc_project/sensors/fan_pwm/<Name>`，同時提供 `xyz.openbmc_project.Control.FanPwm` 介面讓人寫入。

dbus-sensors 本身**不做風扇控制**，只提供 PWM 寫入點。實際閉迴路由 [phosphor-pid-control](./pid_control.md) 負責：它讀溫度感測器、算出 PWM，再寫回 `fansensor` 提供的物件。

風扇接頭與風扇本體分屬主機板和機殼，在 entity-manager 用 `BindConnector` 配對。接頭寫 `Pwm`、`Tachs` 欄位，風扇寫門檻；兩邊都被偵測到後 `fansensor` 才建立完整的風扇感測器。

## 常用檢查指令

```bash
# 列出所有感測器
busctl tree --list xyz.openbmc_project.HwmonTempSensor
busctl call xyz.openbmc_project.ObjectMapper /xyz/openbmc_project/object_mapper \
  xyz.openbmc_project.ObjectMapper GetSubTreePaths sias /xyz/openbmc_project/sensors 0 0

# 看一顆感測器的值、門檻、狀態
busctl introspect xyz.openbmc_project.HwmonTempSensor \
  /xyz/openbmc_project/sensors/temperature/Inlet_Temp

# 對照 kernel 層的原始讀值（毫度 C）
cat /sys/class/hwmon/hwmon*/name
cat /sys/class/hwmon/hwmonN/temp1_input

# 看 daemon 的 log
journalctl -u xyz.openbmc_project.hwmontempsensor
```

`GetSubTreePaths` 透過 ObjectMapper 查，不需要知道感測器由哪支 daemon 提供。

## 感測器沒出現或讀值不對

1. **entity-manager 有沒有發佈設定？** 用 `busctl tree xyz.openbmc_project.EntityManager` 找你的 `Exposes` 項目。沒有的話問題在 Probe 或 JSON，見 [Entity Manager 的除錯段](./entity_manager.md#除錯感測器沒出現時)。
2. **`Type` 有沒有被某支 daemon 認得？** 拼錯或該型號不在 daemon 的支援表裡，設定就沒人接手。
3. **那支 daemon 有沒有裝進 image、有沒有在跑？** 檢查對應的 systemd service。
4. **kernel 裝置有沒有建起來？** 看 `/sys/bus/i2c/devices/<bus>-00<addr>/` 是否存在、driver 是否綁上。
5. **hwmon 有沒有讀值？** 直接 `cat` 對應的 `*_input`。這裡就讀不到，是硬體或 driver 問題。
6. **讀值是 NaN 或不更新？** 先看 `Available`：false 多半是 `PowerState` 條件不成立。再看 `Functional`：false 代表連續讀取失敗。
7. **讀值數量級不對？** ADC 感測器檢查 `ScaleFactor`（分壓電阻的倍率），PSU 類檢查各通道的 `<Label>_ScaleFactor`／`<Label>_Offset`，以及 PMBus 裝置的格式換算（見 [pmbus](./pmbus.md)）。

## 參考

- dbus-sensors repo：https://github.com/openbmc/dbus-sensors
- Sensor 介面定義（phosphor-dbus-interfaces）：https://github.com/openbmc/phosphor-dbus-interfaces/tree/master/yaml/xyz/openbmc_project/Sensor
- 設定欄位 schema：https://github.com/openbmc/entity-manager/tree/master/schemas
- 入門範例 My First Sensors：https://github.com/openbmc/entity-manager/blob/master/docs/my_first_sensors.md
- ExternalSensor 設計文件：https://github.com/openbmc/docs/blob/master/designs/external-sensor.md

相關筆記：[entity_manager](./entity_manager.md)、[sensor_porting](./sensor_porting.md)、[hwmon](./hwmon.md)、[pid_control](./pid_control.md)、[pmbus](./pmbus.md)、[thermal](./thermal.md)、[dbus](./dbus.md)。
