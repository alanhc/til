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

## 在 QEMU bletchley 上實測

環境是 QEMU 的 `bletchley-bmc` machine，加上 OpenBMC CI 2026-12-20 的 bletchley build（`VERSION_ID=3.2.0-dev-381-g943e943e0d`），開法見 [D-Bus 那篇](../Linux/dbus.md#用-busctl-monitor-實際看一次)。這次多開一個 QEMU monitor socket，用來改模擬晶片的溫度：

```bash
qemu-system-arm -m 512 -M bletchley-bmc -nographic \
  -drive file=obmc-phosphor-image-bletchley.static.mtd,format=raw,if=mtd \
  -net nic -net user,hostfwd=:127.0.0.1:2233-:22,hostname=qemu \
  -monitor unix:/tmp/mon.sock,server,nowait
```

### daemon 都在跑，但一顆感測器都沒有

```console
root@bletchley:~# systemctl list-units --no-legend "xyz.openbmc_project.*sensor*"
  xyz.openbmc_project.adcsensor.service       loaded active running Adc Sensor
  xyz.openbmc_project.fansensor.service       loaded active running Fan Sensor
  xyz.openbmc_project.hwmontempsensor.service loaded active running Hwmon Temp Sensor
  xyz.openbmc_project.psusensor.service       loaded active running PSU Sensor
root@bletchley:~# busctl tree --list xyz.openbmc_project.HwmonTempSensor
/
/xyz
/xyz/openbmc_project
/xyz/openbmc_project/sensors
```

ADCSensor、FanSensor、PSUSensor 也一樣，`sensors` 底下是空的。但 kernel 這邊明明有 10 顆 TMP421，而且都讀得到：

```console
root@bletchley:~# for h in /sys/class/hwmon/hwmon*; do [ "$(cat $h/name)" = tmp421 ] && \
    echo "$h $(basename $(readlink -f $h/device)) $(cat $h/temp1_input)"; done
/sys/class/hwmon/hwmon0 0-004f 0
/sys/class/hwmon/hwmon1 1-004f 0
...
/sys/class/hwmon/hwmon8 12-004c 0
/sys/class/hwmon/hwmon9 12-004d 0
```

**這就是「dbus-sensors 由設定驅動」最直接的樣子：kernel 有裝置不夠，entity-manager 沒發佈設定，dbus-sensors 就不會建感測器。**

原因在 entity-manager。這 10 顆 TMP421 寫在 upstream 的 `bletchley_baseboard.json` 裡（還有 16 個 ADC、6 個 INA230、4 個風扇接頭等），它的 `Probe` 要求 FRU 裡的 `BOARD_PRODUCT_NAME` 是 `Bletchley -Class 1` 或 `Bletchley Chassis Controller.*`。QEMU 的模型沒有這份 FRU 內容，baseboard 不會被認出來，整份設定都不會出現：

```console
root@bletchley:~# busctl tree --list xyz.openbmc_project.EntityManager | grep board/
/xyz/openbmc_project/inventory/system/board/Bletchley_Front_Panel_Board
/xyz/openbmc_project/inventory/system/board/Bletchley_Front_Panel_Board/FRONT_PANEL_TEMP
```

唯一被認出來的前面板，設定裡那顆 SI7020 在 QEMU 模型上又不存在，所以 HwmonTempSensor 讀完設定也建不出感測器（訊息流程見 D-Bus 那篇）。

### 自己放一份設定

entity-manager 除了唯讀的 `/usr/share/entity-manager/configurations`，也會讀 **`/etc/entity-manager/configurations`**，而 `/etc` 在 OpenBMC 上是可寫的 overlay。把 baseboard 設定裡 bus 12 那兩顆 TMP421 抄出來，`Probe` 改成 `TRUE`，門檻調低方便觸發：

```json
{
  "Name": "Demo TMP421 Board",
  "Probe": "TRUE",
  "Type": "Board",
  "Exposes": [
    {
      "Name": "MB_U73_THERM_LOCAL",
      "Name1": "MB_U73_THERM_REMOTE",
      "Type": "TMP421",
      "Bus": 12,
      "Address": "0x4C",
      "Thresholds": [
        { "Direction": "greater than", "Name": "upper critical", "Severity": 1, "Value": 45.0 },
        { "Direction": "greater than", "Name": "upper non critical", "Severity": 0, "Value": 40.0 }
      ]
    },
    {
      "Name": "MB_U72_THERM_LOCAL",
      "Type": "TMP421",
      "Bus": 12,
      "Address": "0x4D",
      "PowerState": "On",
      "Thresholds": [
        { "Direction": "greater than", "Name": "upper critical", "Severity": 1, "Value": 45.0 }
      ]
    }
  ]
}
```

存成 `/etc/entity-manager/configurations/demo_tmp421.json`，重啟 entity-manager（hwmontempsensor 會因為 systemd 依賴跟著重啟）：

```console
root@bletchley:~# systemctl restart xyz.openbmc_project.EntityManager
root@bletchley:~# busctl tree --list xyz.openbmc_project.HwmonTempSensor
...
/xyz/openbmc_project/sensors/temperature
/xyz/openbmc_project/sensors/temperature/MB_U72_THERM_LOCAL
/xyz/openbmc_project/sensors/temperature/MB_U73_THERM_LOCAL
/xyz/openbmc_project/sensors/temperature/MB_U73_THERM_REMOTE
```

一份 `Exposes` 項目變成兩顆感測器：`Name` 對應 `temp1_input`（晶片本身的溫度），`Name1` 對應 `temp2_input`（遠端二極體）。兩顆 TMP421 在 kernel 裡本來就有（device tree 建好的），所以這裡沒有走 `new_device`，daemon 是靠 `12-004c` 這個裝置名稱比對到 hwmon8。

### 感測器物件

```console
root@bletchley:~# busctl introspect xyz.openbmc_project.HwmonTempSensor \
    /xyz/openbmc_project/sensors/temperature/MB_U73_THERM_LOCAL
NAME                                                  TYPE      SIGNATURE RESULT/VALUE                    FLAGS
...
xyz.openbmc_project.Association.Definitions           interface -         -                               -
.Associations                                         property  a(sss)    1 "chassis" "all_sensors" "/xyz/openbmc_project/inventory/system/board/Demo_TMP421_Board" emits-change
xyz.openbmc_project.Sensor.Threshold.Critical         interface -         -                               -
.CriticalAlarmHigh                                    property  b         false                           emits-change
.CriticalAlarmLow                                     property  b         false                           emits-change
.CriticalHigh                                         property  d         45                              emits-change writable
.CriticalLow                                          property  d         nan                             emits-change writable
xyz.openbmc_project.Sensor.Threshold.Warning          interface -         -                               -
.WarningAlarmHigh                                     property  b         false                           emits-change
.WarningAlarmLow                                      property  b         false                           emits-change
.WarningHigh                                          property  d         40                              emits-change writable
.WarningLow                                           property  d         nan                             emits-change writable
xyz.openbmc_project.Sensor.Value                      interface -         -                               -
.MaxValue                                             property  d         127                             emits-change
.MinValue                                             property  d         -128                            emits-change
.Unit                                                 property  s         "xyz.openbmc_project.Sensor.Value.Unit.DegreesC" emits-change
.Value                                                property  d         0                               emits-change writable
xyz.openbmc_project.State.Decorator.Availability      interface -         -                               -
.Available                                            property  b         true                            emits-change writable
xyz.openbmc_project.State.Decorator.OperationalStatus interface -         -                               -
.Functional                                           property  b         true                            emits-change
```

- 設定只寫了兩個上限，所以 `CriticalLow`／`WarningLow` 是 `nan`，但介面還是在。
- `MinValue`／`MaxValue` 是 −128／127，TMP421 能表示的範圍。這兩個值決定了下面門檻遲滯的大小。
- `Associations` 指回 entity-manager 的 `Demo_TMP421_Board`，Redfish 就是靠這個知道感測器屬於哪個 chassis。

### 改溫度：讀值多快跟上

QEMU 的 tmp421 模型有 `temperature0`～`temperature3` 四個屬性（毫度 C），可以從 monitor 直接改。bus 12、位址 0x4c 那顆在這個 build 的 QOM 樹裡是 `device[43]`（用 `info qom-tree` 和 `qom-get ... address` 對出來）：

```bash
echo "qom-set /machine/unattached/device[43] temperature0 36000" | socat - UNIX-CONNECT:/tmp/mon.sock
```

在 BMC 裡用 `/proc/uptime` 當時間戳，連續讀 sysfs 和 D-Bus：

```text
uptime   temp1_input  D-Bus Value
287.06   32938        32.938
290.48   35938        35.938
294.09   32938        35.938    ← sysfs 已經變了，D-Bus 還沒
294.54   32938        32.938    ← 0.45 秒後跟上
297.18   37938        32.938
297.57   37938        37.938    ← 0.39 秒後跟上
```

延遲都在 0.5 秒以內，對應 `hwmontempsensor` 預設 0.5 秒的輪詢週期（原始碼 `HwmonTempMain.cpp` 的 `pollRateDefault = 0.5`）。

（設 36000 會讀回 35938：TMP421 的解析度是 1/16 °C，跟 dbus-sensors 無關。）

### 門檻與遲滯

逐步改溫度，讀 `WarningAlarmHigh`（門檻 40）與 `CriticalAlarmHigh`（門檻 45）：

| 設定溫度 | 讀值 | WarningAlarmHigh | CriticalAlarmHigh |
|---|---|---|---|
| 38 °C | 37.938 | false | false |
| 42 °C | 41.938 | **true** | false |
| 47 °C | 46.938 | true | **true** |
| 30 °C | 29.938 | false | false |
| 41 °C | 40.938 | **true** | false |
| 39 °C | 38.938 | true | false |
| 38 °C | 37.938 | true | false |
| 37 °C | 36.938 | **false** | false |

越限當下 bus 上會發出哪些 signal（`PropertiesChanged` 與 dbus-sensors 自己的 `ThresholdAsserted`），見 [D-Bus 那篇的門檻事件實測](../Linux/dbus.md#dbus-sensors-怎麼產生門檻事件)。

往上時一越過 40 就觸發，往下卻要降到 37 才解除。這就是遲滯：設定沒寫 `Hysteresis` 時，預設是 `(MaxValue − MinValue) × 1%` = (127 − (−128)) × 0.01 = **2.55 °C**，所以要低於 40 − 2.55 = 37.45 才解除。37.938 還在遲滯區裡，36.938 才出來。

預設遲滯跟著量程走，量程越寬遲滯越大，不一定符合你要的精度。對遲滯敏感的感測器，最好在設定裡明確寫 `Hysteresis`。

### journal 只會印 9 次

觸發門檻時，journal 會出現這樣的訊息，每次輪詢（0.5 秒）一行：

```console
[  221.052875] hwmontempsensor[3653]: Sensor name: MB_U73_THERM_LOCAL, high threshold: 40.000000, assert value: 41.938000, raw data: nan
[  221.558204] hwmontempsensor[3653]: Sensor name: MB_U73_THERM_LOCAL, high threshold: 40.000000, assert value: 41.938000, raw data: nan
...
[  225.100312] hwmontempsensor[3653]: Sensor name: MB_U73_THERM_LOCAL, high threshold: 40.000000, assert value: 41.938000, raw data: nan
```

剛好 9 行，之後溫度升到 47 °C、critical 也觸發了，journal 卻再也沒有這行。原因在 `src/Thresholds.cpp`：

```cpp
static constexpr int assertLogCount = 10;
static int cHiTrue = 0;
...
if (++cHiTrue < assertLogCount)
{
    lg2::info("Sensor name: {NAME}, high threshold: {THRESHOLD}, ...");
}
```

`cHiTrue` 是**整個 process 共用的 static 計數器**，不是每顆感測器、每個門檻各一個。一支 daemon 從啟動到現在，所有感測器的 high 門檻加起來只會印前 9 次。**查門檻事件不要靠這行 log**，要看 D-Bus 上的 `*AlarmHigh` 屬性，或 sel-logger／phosphor-logging 留下的事件紀錄。

### PowerState 在多主機平台的坑

`MB_U72_THERM_LOCAL` 設了 `"PowerState": "On"`，結果它一直沒有讀值：

```console
root@bletchley:~# busctl introspect xyz.openbmc_project.HwmonTempSensor \
    /xyz/openbmc_project/sensors/temperature/MB_U72_THERM_LOCAL | grep -E "\.(Value|Available|Functional) "
.Value                                                property  d         nan     emits-change writable
.Available                                            property  b         false   emits-change writable
.Functional                                           property  b         true    emits-change
```

`Available = false`、`Functional = true`：不是壞了，而是「現在不該讀」。daemon 啟動時的 log 說明了原因：

```console
error getting power status: 'No route to host'
```

dbus-sensors 判斷主機電源時，**寫死去問 `xyz.openbmc_project.State.Host0` 的 `/xyz/openbmc_project/state/host0`**（`src/Utils.hpp`）。bletchley 是一台機殼裝 6 個 sled 的多主機平台，D-Bus 上只有 `State.Host1`～`State.Host6`，沒有 `Host0`：

```console
root@bletchley:~# busctl list | grep -E "State\.Host"
xyz.openbmc_project.State.Host1 ...
...
xyz.openbmc_project.State.Host6 ...
```

查不到就當成主機沒開，所以設了 `PowerState: On` 的感測器在這個平台上永遠不會讀。upstream 的 bletchley baseboard 設定裡，所有感測器（ADC、TMP421、INA230 等）都沒有設 `PowerState`，跟這個限制是一致的。

### 晶片失聯

把 0x4c 從 driver 上拆掉，模擬晶片沒有回應：

```console
root@bletchley:~# echo 12-004c > /sys/bus/i2c/drivers/tmp421/unbind
```

```text
uptime   Value    Functional
382.56   35.938   true
382.87   （unbind）
383.43   35.938   true     ← 讀取已經失敗，但讀值停在最後一個好的值
384.12   35.938   true
384.97   35.938   true
385.77   nan      false    ← 約 2.3 秒後判定故障
```

```console
[  385.197985] hwmontempsensor[3653]: Sensor name: MB_U73_THERM_LOCAL, reading error!
[  385.221948] hwmontempsensor[3653]: Sensor name: MB_U73_THERM_REMOTE, reading error!
```

- 和上面「連續 5 次失敗才判定故障」一致：5 次 × 0.5 秒，加上計時器的誤差。
- **判定故障之前，`Value` 會停在最後一個好的讀值**，看起來一切正常。消費者若只看 `Value` 不看 `Functional`，這兩秒多會誤以為溫度沒變。
- 同一顆晶片的兩個通道（LOCAL、REMOTE）一起失效。

再 bind 回去：

```console
root@bletchley:~# echo 12-004c > /sys/bus/i2c/drivers/tmp421/bind
```

hwmon 編號沒變（還是 hwmon8），但 13 秒後讀值仍是 `nan`，**直到 `systemctl restart xyz.openbmc_project.hwmontempsensor` 才恢復**。daemon 沒有自動重新找到重新出現的裝置；推測和它一直開著的舊 sysfs 檔案有關，但這裡沒有往下追。實務上，driver 重新綁定或晶片恢復後感測器沒回來，先試著重啟對應的 daemon。

### 收尾

```bash
rm /etc/entity-manager/configurations/demo_tmp421.json
systemctl restart xyz.openbmc_project.EntityManager
```

`/etc` 的改動會留在 overlay 裡，跨重開機也還在，不刪的話這份假設定會一直存在。

## 參考

- dbus-sensors repo：https://github.com/openbmc/dbus-sensors
- Sensor 介面定義（phosphor-dbus-interfaces）：https://github.com/openbmc/phosphor-dbus-interfaces/tree/master/yaml/xyz/openbmc_project/Sensor
- 設定欄位 schema：https://github.com/openbmc/entity-manager/tree/master/schemas
- 入門範例 My First Sensors：https://github.com/openbmc/entity-manager/blob/master/docs/my_first_sensors.md
- ExternalSensor 設計文件：https://github.com/openbmc/docs/blob/master/designs/external-sensor.md

相關筆記：[entity_manager](./entity_manager.md)、[sensor_porting](./sensor_porting.md)、[hwmon](./hwmon.md)、[phosphor-hwmon](./phosphor-hwmon.md)、[pid_control](./pid_control.md)、[pmbus](./pmbus.md)、[thermal](./thermal.md)、[dbus](./dbus.md)。
