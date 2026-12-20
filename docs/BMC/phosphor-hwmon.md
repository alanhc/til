# phosphor-hwmon

phosphor-hwmon 把 kernel hwmon 的讀值搬到 D-Bus。kernel driver 在 `/sys/class/hwmon/hwmonN/` 產生 `temp1_input` 這類檔案，phosphor-hwmon 定時讀取，放成 `/xyz/openbmc_project/sensors/temperature/<名稱>` 這樣的 D-Bus 物件，給 Redfish、IPMI、風扇控制使用。

OpenBMC 有兩套做這件事的程式，另一套是 [dbus-sensors](./dbus-sensors.md)。上游文件把兩者並列為兩種方法：**設定方式不同，D-Bus 上呈現的結果大致相同**。這篇介紹 phosphor-hwmon，最後比較兩者。kernel 端的 hwmon 介面見 [hwmon](./hwmon.md)。

## 一個 hwmon 裝置一個 process

phosphor-hwmon 最大的特點是**每個 hwmon 裝置各跑一個 process**，由 udev 觸發：

```text
kernel driver 綁定，產生 /sys/class/hwmon/hwmon3
        │
        ▼  udev 事件 (SUBSYSTEM=="hwmon", ACTION=="add")
70-hwmon.rules
        │  RUN="/usr/bin/start_hwmon.sh start %p %E{OF_FULLNAME}"
        ▼
start_hwmon.sh：把裝置路徑轉成設定檔路徑，再做 systemd-escape
        │
        ▼
systemctl start xyz.openbmc_project.Hwmon@<escaped path>.service
        │  ConditionFileNotEmpty=/etc/default/obmc/hwmon/<path>.conf
        │  EnvironmentFile=/etc/default/obmc/hwmon/<path>.conf
        ▼
phosphor-hwmon-readd -o <path>
```

- 裝置移除時 udev 送 `remove` 事件，腳本對同一個 unit 做 `stop`。
- **沒有對應的設定檔，或設定檔是空的，service 就不會啟動**（`ConditionFileNotEmpty`）。所以 kernel 可以有很多 hwmon 裝置，只有寫了設定檔的才會出現在 D-Bus 上。
- 一裝置一 process 的理由，上游 README 寫的是可以利用 cgroups 優先權、udev 和 systemd 的控制。代價是裝置多時 process 也多。
- IIO 裝置走同一套機制（`70-iio.rules`）。上游的 IIO 說明提醒：透過 `iio-hwmon` 橋接時，每個 iio-hwmon 實例只能放一個 IIO channel，放多個的行為未定義。

### D-Bus service name

每個 process 要有穩定、唯一的 bus name，格式是：

```text
xyz.openbmc_project.Hwmon-<ID>.Hwmon1
```

`<ID>` 預設是裝置路徑的 `std::hash` 十進位值，也可以用命令列參數 `-i` 指定。因為名字是 hash，**實際查詢時不要寫死 service name**，透過 ObjectMapper 用物件路徑反查比較穩。

## 設定檔

### 放在哪裡

設定檔在 `/etc/default/obmc/hwmon/` 底下，檔名由裝置路徑決定。在 Yocto 裡由機器 layer 的 `phosphor-hwmon` bbappend 安裝（見 [OpenBMC 總覽](./openbmc.md) 的 recipe 說明）。

`start_hwmon.sh` 選路徑的規則：

| 模式 | 用什麼當路徑 | 設定檔範例 |
|---|---|---|
| 預設 | 有 device tree 節點時用 `OF_FULLNAME`，否則用 `/sys/devices` 路徑 | `ahb/apb/bus@1e78a000/i2c-bus@c0/tmp423@4c.conf` |
| `always-use-devpath` | 一律用 `/sys/devices` 路徑 | `devices/platform/ahb/.../i2c-3/3-0068.conf` |
| `override-with-devpath` | 預設用 `OF_FULLNAME`，列在清單裡的節點名改用 devpath | 同上 |
| `use-bus-device` | 一律用 `<bus 類型>,<bus>-<位址>`，目前只支援 I2C | `i2c,3-0068.conf` |

後三種是 meson build 選項，互斥。路徑中的 `:` 會換成 `--`，因為冒號在 bitbake 裡有特殊意義。

**預設模式下，設定檔路徑綁著 device tree 節點路徑**。改 device tree 結構（例如 I2C 控制器節點改名）時，設定檔名也要跟著改，否則 service 不會啟動，感測器就無聲無息地消失了。`use-bus-device` 模式改用 bus 號和位址，不受 device tree 結構影響。

### 格式

設定檔是 systemd 的 `EnvironmentFile`，也就是一行一個 `KEY=value`。key 的格式是 `<屬性>_<hwmon 類型><編號>`：

```text
LABEL_temp1=ambient
WARNLO_temp1=10000
WARNHI_temp1=40000
CRITHI_temp1=45000

LABEL_temp2=cpu
WARNHI_temp2=80000
```

意思是：`temp1_input` 放成名為 `ambient` 的感測器，警告門檻 10–40°C、上限臨界 45°C；`temp2_input` 放成 `cpu`。

**門檻值用的是 hwmon 的原始單位**：溫度是毫度 C，所以 40°C 寫 `40000`。phosphor-hwmon 載入時會乘上 10 的 scale 次方換算。

### 屬性一覽

| 屬性 | 作用 |
|---|---|
| `LABEL_<類型><N>` | D-Bus 物件名稱。**沒有 LABEL 的通道一律忽略**，這是決定哪些通道上 D-Bus 的開關 |
| `WARNHI`／`WARNLO` | 產生 `Sensor.Threshold.Warning` 介面與門檻 |
| `CRITHI`／`CRITLO` | 產生 `Sensor.Threshold.Critical` 介面與門檻 |
| `GAIN`／`OFFSET` | 讀值修正：`值 = 原始值 × GAIN + OFFSET`。用在分壓電阻這類硬體縮放 |
| `MINVALUE`／`MAXVALUE` | 設定 `Sensor.Value` 的 `MinValue`／`MaxValue` |
| `INTERVAL` | 整個裝置的輪詢間隔，**單位是微秒**，預設 `1000000`（1 秒） |
| `MODE_<類型><N>` | 間接編號，見下文 |
| `REMOVERCS`／`REMOVERCS_<類型><N>` | 讀取時遇到這些 errno 就把感測器從 D-Bus 拿掉，讀成功再加回來 |
| `TARGET_MODE` | driver 同時提供 RPM 和 PWM 控制時選一種：`RPM` 或 `PWM` |
| `PWM_TARGET_fan<N>` | 指定 fan N 用哪個 `pwmM` 控制 |
| `ENABLE_fan<N>` | 啟動時寫入對應的 `pwmN_enable` |
| `AVERAGE_power<N>` | 功率改讀 `powerN_average` 而不是 `powerN_input` |
| `GPIOCHIP`／`GPIO` | 讀取前先把指定 GPIO 拉高、等 500 ms，讀完拉低。用在需要先打開量測電路的感測器 |
| `ASYNC_READ_TIMEOUT` | 以非同步方式讀取並設逾時，避免慢的裝置卡住整個 process |
| `ACCURACY`、`PRIORITY` | 加上對應的 D-Bus 介面 |

### MODE：編號不固定的 driver

有些 driver 的通道編號是動態的。上游舉的例子是 OpenPOWER 的 OCC driver：`temp26_input` 的 26 只是 hwmon 分配的順序，真正的身分寫在 `temp26_label` 裡（例如 `171`，對應某條 DIMM 的溫度）。

```text
MODE_temp26="label"
LABEL_temp171="dimm3_temp"
```

`MODE_temp26="label"` 告訴 phosphor-hwmon 去讀 `temp26_label` 得到 `171`，再用 `LABEL_temp171` 取名。這樣不管 hwmon 怎麼編號，名稱都對得上。

## D-Bus 上的樣子

```text
service : xyz.openbmc_project.Hwmon-<hash>.Hwmon1
path    : /xyz/openbmc_project/sensors/<種類>/<LABEL>
```

`<種類>` 由 hwmon 類型決定：

| hwmon 檔案 | 種類 | 單位 | scale |
|---|---|---|---|
| `tempN_*` | `temperature` | DegreesC | −3 |
| `inN_*` | `voltage` | Volts | −3 |
| `currN_*` | `current` | Amperes | −3 |
| `powerN_*` | `power` | Watts | −6 |
| `energyN_*` | `energy` | Joules | −6 |
| `fanN_*` | `fan_tach` | RPMS | 0 |

scale 是 hwmon 原始值的十進位指數。`temp1_input` 讀到 `30125` 乘上 10⁻³，D-Bus 上的 `Value` 就是 `30.125`。

物件上可能有的介面：

| 介面 | 什麼時候有 |
|---|---|
| `xyz.openbmc_project.Sensor.Value` | 一定有 |
| `xyz.openbmc_project.Sensor.Threshold.Warning`／`Critical` | 設了對應門檻時 |
| `xyz.openbmc_project.State.Decorator.OperationalStatus` | hwmon 有 `*_fault` 檔時，`Functional` 跟著 fault 檔變化 |
| `xyz.openbmc_project.Control.FanSpeed` | 風扇可用 RPM 控制時，寫 `Target` 設定目標轉速 |
| `xyz.openbmc_project.Control.FanPwm` | 風扇可用 PWM 控制時，寫 `Target` 設定 PWM |

讀值或門檻狀態改變時送出 `PropertiesChanged`；越過門檻時還會多送一個 assert／deassert signal。

## 讀取失敗怎麼辦

phosphor-hwmon 的錯誤處理很直接，**預設是整個 process 結束**：

1. 讀 sysfs 失敗時，可重試的錯誤（例如 `EAGAIN`、`ETIMEDOUT`、多主控 I2C 匯流排上偶發的 `EPROTO`）會重試，最多 10 次、每次間隔 100 ms。
2. 檔案或裝置不見了（`ENOENT`、`ENODEV`）：正常結束（exit 0）。這通常是 driver 被卸載、udev 正要停掉 service 的競態，不算錯誤。
3. 錯誤碼在 `REMOVERCS` 清單裡：把那個感測器從 D-Bus 拿掉，其他感測器照常運作，之後讀成功再加回來。
4. 其他錯誤：記錄一筆 `Sensor.Device.ReadFailure` 錯誤事件（帶 errno 與裝置路徑），然後 **`exit(EXIT_FAILURE)`**。service 設了 `Restart=on-failure`，由 systemd 重新啟動。

所以一個裝置上只要有一個通道讀不到，**同一裝置的所有感測器都會跟著消失再出現**，journal 裡會看到 service 反覆重啟。兩個 build 選項可以改變這個行為：

- `update-functional-on-fail`：讀取失敗時不結束，改把 `Functional` 設成 false。
- `negative-errno-on-fail`：讀取失敗時把讀值設成負的 errno。

兩者互斥。熱插拔元件、或主機關機時就讀不到的感測器，通常要靠 `REMOVERCS` 或這兩個選項處理，否則 process 會不停重啟。

## 跟 dbus-sensors 比較

| | phosphor-hwmon | dbus-sensors |
|---|---|---|
| 設定來源 | build 時安裝的 `.conf` 檔，每個裝置一份 | 執行期從 Entity Manager 的 D-Bus 設定讀 |
| 誰決定感測器存在 | device tree 宣告裝置 → kernel 綁 driver → udev 啟動 service | Entity Manager 依 Probe 判斷硬體存在 → daemon 建立 |
| process 分法 | 每個 hwmon 裝置一個 | 每類感測器一個 |
| 熱插拔 | 靠 udev 的 add／remove；裝置要先在 kernel 出現 | 設定隨偵測結果增減，daemon 可自己建立 I2C 裝置 |
| 一份 image 多機型 | 設定檔綁 device tree 路徑，不同機型要不同 device tree 或設定 | Entity Manager 依 FRU 內容選設定 |
| 主機電源相依 | 沒有內建機制，靠 `REMOVERCS` 等方式處理讀不到的情況 | `PowerState` 控制何時讀 |
| 讀取失敗 | 預設整個 process 結束重啟 | 連續 5 次失敗才標 `Functional = false` |
| 門檻單位 | hwmon 原始單位（毫度 C） | 實際單位（°C） |

兩者在 D-Bus 上的路徑與介面大致相同，所以 bmcweb、ipmid、風扇控制不必在意用的是哪一套。phosphor-hwmon 的模型比較簡單：device tree 宣告什麼、`.conf` 寫什麼，就出現什麼，適合硬體配置固定的平台。dbus-sensors 搭配 Entity Manager 能處理執行期才知道的配置，代價是多一層偵測與設定。

## 除錯

```bash
# 有哪些 phosphor-hwmon 實例在跑
systemctl list-units 'xyz.openbmc_project.Hwmon@*'

# 某個實例的 log（讀取失敗、重啟都在這）
journalctl -u 'xyz.openbmc_project.Hwmon@*' --since "10 min ago"

# 不知道 service name 時，用物件路徑反查
busctl call xyz.openbmc_project.ObjectMapper /xyz/openbmc_project/object_mapper \
  xyz.openbmc_project.ObjectMapper GetObject sas \
  /xyz/openbmc_project/sensors/temperature/ambient 0

# 對照 kernel 層的原始值
cat /sys/class/hwmon/hwmon*/name
cat /sys/class/hwmon/hwmonN/temp1_input
```

感測器沒出現時依序檢查：

1. **kernel 有沒有 hwmon 裝置？** `ls /sys/class/hwmon/`。沒有就是 device tree 或 driver 問題，見 [device_tree](./device_tree.md)。
2. **service 有沒有啟動？** `systemctl list-units` 找不到對應實例，多半是**設定檔路徑對不上**。用 `udevadm info /sys/class/hwmon/hwmonN` 看 `OF_FULLNAME` 和 devpath，比對 `/etc/default/obmc/hwmon/` 底下的檔名（記得 `:` 要換成 `--`）。
3. **設定檔有沒有 `LABEL_`？** 沒有 LABEL 的通道不會上 D-Bus，而且編號要和 sysfs 檔名一致（`temp1` 對 `temp1_input`）。
4. **service 一直重啟？** 看 journal 的 `Failing sysfs file`，找出是哪個檔案、哪個 errno，再決定用 `REMOVERCS` 還是修硬體。
5. **讀值數量級不對？** 門檻和 `OFFSET` 用的是原始單位；分壓電路用 `GAIN` 修正。

## 參考

- phosphor-hwmon repo：https://github.com/openbmc/phosphor-hwmon
- OpenBMC sensor architecture（phosphor-hwmon 設定格式）：https://github.com/openbmc/docs/blob/master/architecture/sensor-architecture.md
- Linux hwmon sysfs 介面：https://docs.kernel.org/hwmon/sysfs-interface.html
- Sensor 介面定義：https://github.com/openbmc/phosphor-dbus-interfaces/tree/master/yaml/xyz/openbmc_project/Sensor

相關筆記：[hwmon](./hwmon.md)、[dbus-sensors](./dbus-sensors.md)、[sensor_porting](./sensor_porting.md)、[device_tree](./device_tree.md)、[entity_manager](./entity_manager.md)、[pid_control](./pid_control.md)。
