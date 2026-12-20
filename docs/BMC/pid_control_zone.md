# DbusPidZone：phosphor-pid-control 的 zone 原始碼導讀

[PID Control](./pid_control.md) 那篇從使用者角度講 phosphor-pid-control 怎麼設定；這篇往下一層，讀它最核心的 class **`DbusPidZone`**。一個散熱 zone 的所有狀態都在這個物件上：有哪些感測器、哪些控制器、目前的 setpoint、誰在 failsafe、是不是手動模式，同時它也是 D-Bus 上 `/xyz/openbmc_project/settings/fanctrl/zone<N>` 那個物件本身。

對照的 upstream 版本是 2026-11 的 `master`（commit `9451065`），主要檔案：

| 檔案 | 內容 |
|---|---|
| `pid/zone_interface.hpp` | `ZoneInterface`：控制器看得到的 zone 介面 |
| `pid/zone.hpp`、`pid/zone.cpp` | `DbusPidZone` 的宣告與實作 |
| `pid/builder.cpp` | 依設定建出 zone 與控制器 |
| `pid/pidloop.cpp` | 驅動 zone 的 timer 迴圈 |
| `pid/thermalcontroller.cpp`、`fancontroller.cpp`、`stepwisecontroller.cpp` | 三種控制器怎麼跟 zone 互動 |

## 類別關係

```mermaid
classDiagram
    class ZoneInterface {
        <<interface>>
        +addSetPoint()
        +addRPMCeiling()
        +getMaxSetPointRequest()
        +getCachedValue()
        +getFailSafeMode()
        +processFans()
        +processThermals()
    }
    class ModeObject {
        <<D-Bus>>
        Control.Mode
        Debug.Pid.Zone
    }
    class DbusPidZone
    class Controller {
        +process()
    }
    class SensorManager
    ZoneInterface <|-- DbusPidZone
    ModeObject <|-- DbusPidZone
    DbusPidZone o-- "many" Controller : _fans / _thermals
    DbusPidZone --> SensorManager : _mgr
```

`DbusPidZone` 繼承兩個東西：

- **`ZoneInterface`**：純虛擬介面。控制器只拿得到 `ZoneInterface*`（程式裡叫 `_owner`），透過它讀快取的感測器值、回報 setpoint。這層抽象讓單元測試可以用假的 zone 測控制器。
- **`ModeObject`**：sdbusplus 產生的 D-Bus server 物件，同時實作 `xyz.openbmc_project.Control.Mode`（`Manual`、`FailSafe`）和 `xyz.openbmc_project.Debug.Pid.Zone`（`Leader`）。**所以 zone 物件本身就是 D-Bus 物件**，`busctl set-property ... Manual b true` 會直接呼叫到它覆寫的 `manual()`。

感測器本身不屬於 zone，而是放在全域共用的 `SensorManager`。zone 只記住感測器的名字，需要時用 `_mgr.getSensor(name)` 去拿；這也是為什麼多個 zone 可以共用同一顆溫度感測器。

## 主要成員

讀懂這些欄位，就讀懂了一半：

| 成員 | 型別 | 用途 |
|---|---|---|
| `_fanInputs` / `_thermalInputs` | `vector<string>` | 這個 zone 要讀的風扇／溫度感測器名稱 |
| `_fans` / `_thermals` | `vector<unique_ptr<Controller>>` | fan 控制器與 thermal 控制器（含 stepwise） |
| `_cachedValuesByName` | `map<string, ValueCacheEntry>` | 每顆感測器這一輪讀到的值（scaled 與 unscaled 兩份） |
| `_cachedFanOutputs` | `map<string, ValueCacheEntry>` | 寫給每顆風扇的 PWM（只給 log 用） |
| `setPoints` | `map<string, double>` | 這一輪各 thermal 控制器回報的 setpoint |
| `rpmCeilings` | `vector<double>` | 這一輪 stepwise ceiling 回報的上限 |
| `_maximumSetPoint` / `_maximumSetPointName` | `double` / `string` | 最終 setpoint，以及是誰決定的（就是 D-Bus 上的 `Leader`） |
| `_failSafeSensors` | `map<string, pair<原因, 百分比>>` | 目前造成 failsafe 的感測器 |
| `_missingAcceptable` | `set<string>` | 不見了也不算失效的感測器 |
| `_sensorFailSafePercent` | `map<string, double>` | 每顆感測器對應的 failsafe 百分比 |
| `_manualMode` / `_redundantWrite` | `bool` | 手動模式；切回自動時強制重寫 PWM 一次 |
| `_pidsControlProcess` | `map<string, unique_ptr<ProcessObject>>` | 每個 thermal 控制器的 D-Bus 物件 |

注意 **failsafe 沒有一個獨立的 bool**：

```cpp
bool DbusPidZone::getFailSafeMode(void) const
{
    // If any keys are present at least one sensor is in fail safe mode.
    return !_failSafeSensors.empty();
}
```

「zone 在 failsafe」就等於「`_failSafeSensors` 不是空的」。感測器失效時被加進去，恢復時被移除，最後一顆移除時 zone 自然離開 failsafe。

## 建構：builder 怎麼把 zone 組起來

`pid/builder.cpp` 的 `buildZones()` 依設定對每個 zone：

1. `make_shared<DbusPidZone>(...)`，D-Bus 路徑是 `/xyz/openbmc_project/settings/fanctrl/zone<id>`，用 **defer emit** 先不發 `InterfacesAdded`。
2. 逐一處理這個 zone 的控制器設定：
   - **`fan`**：每個輸入呼叫 `addFanInput()`，建 `FanController` 後 `addFanPID()`。
   - **`temp`／`margin`／`power`／`powersum`**：每個輸入呼叫 `addThermalInput()`，建 `ThermalController` 後 `addThermalPID()`，再 `addPidControlProcess()` 為它建一個 D-Bus 物件。
   - **`stepwise`**：同上，但建的是 `StepwiseController`，一樣放進 `_thermals`。
   - 每種都呼叫 `addPidFailSafePercent()`，記下這些輸入感測器的 failsafe 百分比。
3. 全部加完才 `emit_object_added()`，D-Bus 上的物件一次完整出現。

兩個細節：

- `addThermalInput()` 會先檢查有沒有重複，因為**同一顆感測器可能同時被 PID 和 stepwise 使用**，但每輪只該讀一次。
- 所以 thermal 控制器的種類其實有四種 PID 加上 stepwise。`power` 和 `temp` 一樣取輸入最大值；`powersum` 則把所有輸入加總，用在「整個 zone 總功耗」這類控制。

## 每個 thermal 控制器都有自己的 D-Bus 物件

`addPidControlProcess()` 在 `/xyz/openbmc_project/settings/fanctrl/zone<N>/<控制器名稱>` 建一個物件，實作兩個介面：

| 介面 | 屬性 | 意義 |
|---|---|---|
| `xyz.openbmc_project.Object.Enable` | `Enabled` | 預設 true；設成 false，這個控制器的 setpoint 就不算數 |
| `xyz.openbmc_project.Debug.Pid.ThermalPower` | `ClassType` | `Temperature`／`Margin`／`Power`／`PowerSum` |
| | `Setpoint` | 設定的 setpoint |
| | `Input` | 這一輪實際餵給 PID 的值 |
| | `Leader` | 多個輸入中，是哪一顆感測器決定了 `Input` |
| | `Output` | PID 算出的輸出 |

`Enabled` 的效果寫在 `addSetPoint()` 的第一行：

```cpp
void DbusPidZone::addSetPoint(double setPoint, const std::string& name)
{
    /* exclude disabled pidloop from _maximumSetPoint calculation*/
    if (!isPidProcessEnabled(name))
    {
        return;
    }
    ...
```

控制器照常運算，只是結果被丟掉。這讓你可以**在執行中暫時排除某個控制器**，例如懷疑某顆感測器讀值異常、一直把風扇拉高時：

```bash
SVC=xyz.openbmc_project.State.FanCtrl
OBJ=/xyz/openbmc_project/settings/fanctrl/zone0/<控制器名稱>

busctl introspect $SVC $OBJ                                    # 看 Input / Leader / Output
busctl set-property $SVC $OBJ xyz.openbmc_project.Object.Enable Enabled b false
```

這不會存檔，swampd 重啟或重新載入設定後就恢復。

## 一個 zone 的一輪

`pid/pidloop.cpp` 的 `pidControlLoop()` 用一個 asio timer 驅動 zone，每 `cycleIntervalTimeMS`（預設 100 ms）醒來一次：

```mermaid
sequenceDiagram
    participant L as pidControlLoop
    participant Z as DbusPidZone
    participant T as thermal 控制器
    participant F as fan 控制器

    L->>Z: getManualMode()
    Note over L: 手動模式就跳過，直接排下一輪
    L->>Z: updateFanTelemetry()
    Note over Z: 讀風扇轉速進快取、檢查失效
    alt 累積滿 updateThermalsTimeMS（預設 1000 ms）
        L->>Z: updateSensors()
        L->>Z: clearSetPoints() / clearRPMCeilings()
        L->>Z: processThermals()
        Z->>T: process()
        T->>Z: getCachedValue()
        T->>Z: addSetPoint() 或 addRPMCeiling()
        L->>Z: determineMaxSetPointRequest()
    end
    L->>Z: processFans()
    Z->>F: process()
    F->>Z: getMaxSetPointRequest()
    F->>F: 算 PWM、寫出
```

重點是**zone 自己不算 PID**。zone 只負責兩件事：準備好這一輪的輸入（讀感測器進快取、判斷失效），以及彙整控制器的輸出（setpoint 取最大、套 ceiling）。PID 的數學都在控制器裡。

### 讀感測器：processSensorInputs()

`updateFanTelemetry()` 和 `updateSensors()` 都呼叫同一個 template：

```cpp
for (const auto& sensorInput : sensorInputs)
{
    auto sensor = _mgr.getSensor(sensorInput);
    ReadReturn r = sensor->read();
    _cachedValuesByName[sensorInput] = {r.value, r.unscaled};
    ...
    if (sensor->getFailed())
        markSensorMissing(sensorInput, sensor->getFailReason());
    else if (timeout != 0 && duration >= period)
        markSensorMissing(sensorInput, "Sensor timeout");
    else
        // 原本在 _failSafeSensors 裡就移除，並記一筆 "The sensor has recovered."
}
```

- `sensor->read()` 對被動 D-Bus 感測器來說**不會真的發 D-Bus 呼叫**，只是回傳背景收到 `PropertiesChanged` 時存下的最新值與時間戳。
- 讀完先放進 `_cachedValuesByName`，**之後控制器都讀快取**，同一輪裡所有控制器看到的是同一份數值。
- 失效判斷分兩種：感測器自己回報失效（`getFailed()`，涵蓋 `Functional` false、critical 告警、讀值非有限數、物件不存在、margin ≤ 0 等），或是超過 timeout 沒更新。

### 標記失效：markSensorMissing()

```cpp
if (_missingAcceptable.find(name) != _missingAcceptable.end())
    return;   // 列在 MissingIsAcceptable 的感測器不會造成 failsafe

if (_sensorFailSafePercent[name] == 0)
    _failSafeSensors[name] = std::pair(failReason, _zoneFailSafePercent);
else
    _failSafeSensors[name] = std::pair(failReason, _sensorFailSafePercent[name]);
```

每顆失效感測器記下原因和它對應的百分比。之後 `getFailSafePercent()` 取 `_failSafeSensors` 裡百分比最大的那個；若全是 0（沒設個別值），就用 zone 的 `failsafePercent`。

### 收集 setpoint：addSetPoint()

thermal 控制器算完 PID，在 `outputProc()` 裡呼叫 `_owner->addSetPoint(value, _id)`：

```cpp
if (getAccSetPoint())
{
    profileName = name.substr(name.find('_') + 1);
    setPoints[profileName] += setPoint;          // 累加模式
}
else
{
    if (setPoints[profileName] < setPoint)
        setPoints[profileName] = setPoint;       // 一般模式：同名取大
}

if (_maximumSetPoint < setPoints[profileName])
{
    _maximumSetPoint = setPoints[profileName];
    _maximumSetPointName = profileName;
}
```

每加一個就順便更新目前的最大值與它的名字，所以 `processThermals()` 跑完，`_maximumSetPoint` 就已經是所有控制器裡最大的那個。

**`accumulateSetPoint`（D-Bus 設定叫 `AccumulateSetPoint`）** 是一個少見但有用的模式：控制器名稱去掉第一個 `_` 之前的前綴後同名的，setpoint 會**相加**而不是取大。例如 `PID_CPU0_Temp` 和 `Stepwise_CPU0_Temp` 都歸到 `CPU0_Temp`，一個 stepwise 提供基準轉速、一個 PID 在上面做微調。

stepwise 的 `isCeiling: true` 則改呼叫 `addRPMCeiling()`，只是把值推進 `rpmCeilings`。

### 決定最終 setpoint：determineMaxSetPointRequest()

```cpp
if (rpmCeilings.size() > 0)
{
    result = std::min_element(rpmCeilings.begin(), rpmCeilings.end());
    if (*result < _maximumSetPoint)
    {
        _maximumSetPoint = *result;
        _maximumSetPointName = "Ceiling";
    }
}
...
if (minThermalThreshold >= _maximumSetPoint)
{
    _maximumSetPoint = minThermalThreshold;
    _maximumSetPointName = "Minimum";
}
```

順序是：

1. setpoint 取最大（在 `addSetPoint()` 裡已經做完）。
2. 被最小的 ceiling 壓住。
3. **最後才套 `minThermalOutput`**。所以 `minThermalOutput` 的優先權高於 ceiling：ceiling 設得比它低也沒用。

`_maximumSetPointName` 改變時會記一筆 `PID Zone ... max SetPoint ... requested by ...` 的 log，同一個名字也就是 D-Bus `Debug.Pid.Zone` 的 `Leader`。查「現在是誰在決定風扇轉速」，直接讀這個屬性就好：

```bash
busctl get-property xyz.openbmc_project.State.FanCtrl \
    /xyz/openbmc_project/settings/fanctrl/zone0 \
    xyz.openbmc_project.Debug.Pid.Zone Leader
```

tuning 模式（`-t`）下，最後還會用 `/etc/thermal.d/setpoint` 的內容覆蓋 `_maximumSetPoint`，而且**每個 zone 可以用 `/etc/thermal.d/setpoint.zone<N>` 個別覆蓋**。檔案內容小於等於 100 會被拒絕，log 會說「必須是 RPM，不是 PWM」，避免誤把百分比寫進去。

### 風扇那一層

fan 控制器每 100 ms 跑一次，它跟 zone 的互動很單純：

- **`setptProc()`**：`_owner->getMaxSetPointRequest()` 拿上面算好的值當目標。
- **`inputProc()`**：讀所有輸入風扇的轉速，**忽略 NaN 和 ≤ 0 的值**（壞掉的風扇不算），剩下的**取最小值**。原始碼註解說用平均值時 PID 不穩定，改成最小值效果比較好。
- **`outputProc()`**：處理 failsafe（取 max 或強制）、把 PWM 寫給每顆風扇，並用 `setOutputCache()` 把寫出的值存回 zone 給 log 用。

## 生命週期中的兩個特殊狀態

### 開機就在 failsafe

`initializeCache()` 在迴圈第一次執行時被呼叫：

```cpp
for (const auto& f : _fanInputs)
{
    _cachedValuesByName[f] = {nan, nan};
    _cachedFanOutputs[f] = {nan, nan};
    // Start all fans in fail-safe mode.
    markSensorMissing(f, "Initialization");
}
for (const auto& t : _thermalInputs)
{
    _cachedValuesByName[t] = {nan, nan};
    // Start all sensors in fail-safe mode.
    markSensorMissing(t, "Initialization");
}
```

**所有感測器一開始都被標成失效**，zone 從 failsafe 起步；每顆感測器收到第一個有效值時，才在 `processSensorInputs()` 裡被移除。這是刻意的保守設計：還不知道溫度時就先用高轉速。所以 BMC 開機或 swampd 重啟後，風扇先衝高一陣子再降下來是正常的。如果一直降不下來，就是某顆感測器始終沒有送出有效值。

thermal 控制器這邊也有對應的保護：所有輸入都無效時，`inputProc()` 直接回傳 setpoint 當輸入，error 為 0，PID 輸出維持不動，等感測器恢復。

### 手動模式與 redundant write

```cpp
void DbusPidZone::setManualMode(bool mode)
{
    _manualMode = mode;
    // If returning to automatic mode, need to restore PWM from PID loop
    if (!mode)
    {
        _redundantWrite = true;
    }
}
```

寫 PWM 的物件會記住上次寫的值，**新值相同時就不重寫**，省掉多餘的 sysfs／D-Bus 寫入。問題出在手動模式：別人直接改了 PWM，但 swampd 記住的「上次的值」沒變，切回自動後如果 PID 算出的值剛好跟上次一樣，就永遠不會寫回去。

`_redundantWrite` 就是為此存在：切回自動時設成 true，下一次 `processFans()` 強制寫一次，然後清掉。

## 讀 zone log

開 `-l` 或建 `/etc/thermal.d/logging` 後，每個 zone 寫一份 `zone_<id>.log`。目前程式產生的表頭（`initializeLog()`）是：

```text
epoch_ms,setpt,requester,fan1,fan1_raw,fan1_pwm,fan1_pwm_raw,...,temp1,temp1_raw,...,failsafe
```

- `setpt`、`requester`：當下的 `_maximumSetPoint` 和 `_maximumSetPointName`。
- 每顆風扇四欄：轉速（scaled／raw）與寫出的 PWM（scaled／raw）。
- 每顆 thermal 感測器兩欄：scaled 與 raw。
- `failsafe`：0 或 1。

upstream `tuning.md` 裡寫的表頭（`epoch_ms,setpt,fan1,...,fleeting,failsafe`）是舊格式，解析 log 時以實際檔案第一行為準。

## 小結

| 想知道 | 看哪裡 |
|---|---|
| 為什麼在 failsafe | `_failSafeSensors`；journal 的 failsafe log 會列出感測器與原因 |
| 誰在決定風扇轉速 | zone 的 `Debug.Pid.Zone.Leader`，或 log 的 `requester` 欄 |
| 某個控制器算出多少 | `zone<N>/<名稱>` 的 `Input`、`Leader`、`Output` |
| 暫時排除某個控制器 | `zone<N>/<名稱>` 的 `Object.Enable.Enabled = false` |
| 自己控制風扇 | zone 的 `Control.Mode.Manual = true` |

## 參考

- phosphor-pid-control `pid/zone.hpp`：https://github.com/openbmc/phosphor-pid-control/blob/master/pid/zone.hpp
- phosphor-pid-control `pid/zone.cpp`：https://github.com/openbmc/phosphor-pid-control/blob/master/pid/zone.cpp
- phosphor-pid-control `pid/builder.cpp`：https://github.com/openbmc/phosphor-pid-control/blob/master/pid/builder.cpp
- `Debug.Pid.Zone`／`Debug.Pid.ThermalPower` 介面：https://github.com/openbmc/phosphor-dbus-interfaces/tree/master/yaml/xyz/openbmc_project/Debug/Pid
