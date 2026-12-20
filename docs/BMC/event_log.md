# Event Log（phosphor-logging）

OpenBMC 的紀錄分兩層，用途完全不同：

| | 一般 log | Event log |
|---|---|---|
| 給誰看 | 開發者除錯 | 管理者、維修人員、上層管理系統 |
| 內容 | 程式執行過程的訊息 | 需要被注意的事件：感測器越限、PSU 故障、韌體更新失敗 |
| 存在哪 | systemd journal | phosphor-logging 管理的持久檔案，D-Bus 上每筆一個物件 |
| 怎麼讀 | `journalctl` | `busctl`、Redfish LogService、IPMI SEL |
| 數量 | 依 journal 容量輪替 | 有固定上限（預設 200 筆） |

兩層都由 **phosphor-logging** 這個 repo 提供：寫 journal 的 `lg2` API，以及管理 event log 的 daemon `phosphor-log-manager`。這篇主要講 event log。`lg2` 的基本用法見 [OpenBMC 總覽](./openbmc.md#phosphor-logging)。

## 一筆 event log 長什麼樣子

`phosphor-log-manager` 的 D-Bus service name 是 `xyz.openbmc_project.Logging`。每筆紀錄是一個物件：

```text
/xyz/openbmc_project/logging/entry/<ID>
```

ID 從 1 開始遞增。物件上的介面：

| 介面 | 用途 |
|---|---|
| `xyz.openbmc_project.Logging.Entry` | 紀錄本體 |
| `xyz.openbmc_project.Association.Definitions` | 指向被點名的硬體（callout） |
| `xyz.openbmc_project.Object.Delete` | 提供 `Delete` 刪除這筆 |
| `xyz.openbmc_project.Software.Version` | 發生時的韌體版本 |

`Logging.Entry` 的主要屬性：

| 屬性 | 內容 |
|---|---|
| `Id` | 紀錄編號 |
| `Timestamp`／`UpdateTimestamp` | 建立時間、最後修改時間（毫秒） |
| `Severity` | 嚴重度，見下表 |
| `Message` | 事件名稱，例如 `xyz.openbmc_project.Common.Error.Timeout` |
| `AdditionalData` | 附加資訊，key-value 字典 |
| `Resolved` | 是否已處理，可寫 |
| `Resolution` | 建議的處理方式 |
| `EventId` | 給特定平台用的事件識別碼 |

`Severity` 沿用 syslog 的 8 個等級：

| D-Bus 值 | syslog 數值 | 計入哪個上限 |
|---|---|---|
| `Emergency`、`Alert`、`Critical`、`Error`、`Warning`、`Notice` | 0–5 | 錯誤上限（預設 200） |
| `Informational`、`Debug` | 6–7 | 資訊上限（預設 10） |

`Message` 是**事件類型**，不是給人讀的句子。人讀的訊息由 Redfish 的 Message Registry 依 `Message` 和 `AdditionalData` 組出來，見後面「對外呈現」。

## 建立紀錄的三種方式

phosphor-logging 經過幾次改版，現在三種寫法並存。新程式碼用第一種。

### 1. `lg2::commit`（現行做法）

事件先定義在 phosphor-dbus-interfaces 的 `*.events.yaml`：

```yaml
errors:
  - name: UpdateFailure
    severity: critical
    metadata:
      - name: TARGET
        type: string
        primary: true
    en:
      description: While updating the firmware on a device, the update failed.
      message: A failure occurred updating {TARGET}.
      resolution: Retry update.
```

build 時從這份 YAML 產生兩樣東西：**一個 C++ class** 和 **一份 Redfish Message Registry**。程式碼建構那個 class 再交給 `lg2::commit`：

```cpp
auto path = lg2::commit(
    sdbusplus::event::xyz::openbmc_project::Logging::Cleared(
        "NUMBER_OF_LOGS", count));

lg2::resolve(path);   // 之後要標記已解決時
```

這個做法解決了舊方式的幾個問題：

- **metadata 在編譯期檢查**。class 的建構子要求帶齊 YAML 定義的欄位，少帶就編不過。
- **一份定義產生兩端**。C++ 端與 Redfish Registry 從同一份 YAML 產生，訊息格式不會跟程式碼脫節。
- **應用程式不必知道 Redfish**。產生事件的 daemon 只管事件類型與參數，怎麼呈現給 Redfish、IPMI 是下游的事。

`lg2::commit` 送出的方式由 build 選項 `lg2_commit_strategy` 決定：`dbus`（呼叫 `Create` 建紀錄）、`journal`（寫成帶 `OPENBMC_MESSAGE_ID` 的 journal 訊息）、`both`（預設，兩者都做）。另外可以用 `event-filter` 選項指定一份 JSON 政策，在編譯期擋掉平台不想要的事件，常用來過濾大量的資訊等級事件。

### 2. D-Bus `Create`（已棄用，但很常見）

直接呼叫 daemon 的 method：

```text
service   : xyz.openbmc_project.Logging
path      : /xyz/openbmc_project/logging
interface : xyz.openbmc_project.Logging.Create
method    : Create(Message, Severity, AdditionalData)
```

不需要事先定義事件，什麼字串都可以塞，所以很多 daemon 還在用，例如 [phosphor-sel-logger](./sel_logger.md)。也最適合手動測試：

```bash
busctl call xyz.openbmc_project.Logging /xyz/openbmc_project/logging \
  xyz.openbmc_project.Logging.Create Create ssa{ss} \
  "xyz.openbmc_project.Common.Error.InternalFailure" \
  xyz.openbmc_project.Logging.Entry.Level.Error 1 \
  CALLOUT_INVENTORY_PATH /xyz/openbmc_project/inventory/system/board/<板子>
```

回傳新紀錄的 object path。上游建議即使用這個方法，`Message` 也照既有的命名規則寫（`<網域>.<分類>.Error.<名稱>`），方便之後轉成正式定義。

### 3. `elog`／`report`（已棄用）

最早的做法：事件定義在 `*.errors.yaml` 與 `*.metadata.yaml`，程式呼叫 `report<SomeError>(metadata...)` 或 `elog<SomeError>(...)` 丟例外。metadata 先寫進 journal，daemon 收到 `Commit` 後再**回頭搜尋 journal** 把 metadata 撈出來建紀錄。

上游設計文件點出它的問題：搜尋 journal 很慢、metadata 沒有編譯期檢查。舊程式碼裡還很多，例如 [phosphor-hwmon](./phosphor-hwmon.md) 讀取失敗時用 `report<ReadFailure>` 記錄錯誤。

## Callout：指出是哪個硬體壞了

`AdditionalData` 裡有幾個特殊 key，會讓 daemon 把紀錄連到 inventory 的硬體：

| key | 意思 |
|---|---|
| `CALLOUT_INVENTORY_PATH` | 直接給 inventory 物件路徑 |
| `CALLOUT_DEVICE_PATH` | 給 sysfs 裝置路徑，daemon 用 build 時的 callout YAML 對到 inventory 路徑 |

daemon 會在紀錄上加一條 association：紀錄這端叫 `callout`，硬體那端叫 `fault`。ObjectMapper 在兩邊各建一個 association 物件，所以：

- 讀 `.../logging/entry/<ID>/callout` 知道這筆怪誰。
- 讀 `.../inventory/.../<硬體>/fault` 知道這個硬體被哪些紀錄點名。

Redfish 與 IPMI 判斷零件健康狀態、亮故障燈，都可以靠這條 association，不必翻全部紀錄。紀錄被標成 `Resolved` 時 association 會被清掉，所以 `fault` 只反映**未解決**的錯誤。

### 硬體錯誤時禁止開機

phosphor-logging 支援一個設定：新紀錄帶有 callout、且嚴重度高於 Informational 時，讓主機無法開機，避免帶著壞掉的硬體繼續跑。

```bash
# 啟用
busctl set-property xyz.openbmc_project.Settings /xyz/openbmc_project/logging/settings \
  xyz.openbmc_project.Logging.Settings QuiesceOnHwError b true

# 查哪些紀錄正在擋開機
obmcutil listbootblock
```

把對應紀錄標成已解決或刪除，就能再開機。

## 存在哪裡、存多少

- 紀錄存在 `/var/lib/phosphor-logging/`，每筆一個檔案。新格式在 `errors-json/<ID>.json`，舊的 cereal 二進位格式在 `errors/`，是否同時寫舊格式由 build 選項 `cereal-persist` 決定。`/var` 在可寫分區上，所以重開機紀錄還在。
- daemon 啟動時從檔案讀回所有紀錄，重新放上 D-Bus。**檔案才是本體**，D-Bus 物件只是呈現。
- **數量有上限**，由 build 選項決定：
  - 錯誤等級（Notice 以上）：`error_cap`，預設 200。
  - 資訊等級（Informational、Debug）：`error_info_cap`，預設 10。
  - 滿了之後建新紀錄時，**先刪掉同一類裡最舊的一筆**。資訊等級上限很小，大量的資訊事件很快就會互相擠掉，但不會擠掉錯誤紀錄。
- 有冗餘 BMC 的系統，`redundant-bmc` 選項會把 BMC 位置編進 ID 的最高位元組，避免兩顆 BMC 產生相同 ID。

## 對外呈現

### Redfish

bmcweb 把紀錄放在 `/redfish/v1/Systems/system/LogServices/EventLog/Entries`（也可以用 build 選項移到 `Managers/bmc` 底下）。但要注意 **bmcweb 的 EventLog 有兩種來源**：

| bmcweb 選項 | EventLog 讀什麼 |
|---|---|
| `redfish-dbus-log` 關閉（**預設**） | `/var/log/redfish` 檔案：journal 裡帶 `REDFISH_MESSAGE_ID` 欄位的訊息 |
| `redfish-dbus-log` 開啟 | phosphor-logging 的 `Logging.Entry` 物件 |

也就是說，**在預設 build 的 bmcweb 上，phosphor-logging 的紀錄不會出現在 Redfish EventLog 裡**。舊的 journal 方式要求每個應用程式直接寫 Redfish 的 MessageId，跟 Redfish 綁得很緊；`lg2::commit` 的新設計就是要改成以 phosphor-logging 為唯一來源，由 bmcweb 依 Registry 轉換。平台用哪一種，看 bmcweb 的 build 選項。

在 D-Bus 來源模式下，bmcweb 依 `Message` 查 Message Registry，把 `AdditionalData` 填進 `MessageArgs`，組成人讀的 `Message`。Redfish 事件推送見 [Event Service](./event_service.md) 與 [bmcweb](./bmcweb.md)。

### IPMI SEL

**寫進 phosphor-logging 不代表會出現在 IPMI SEL**。兩者怎麼接，取決於平台用的 ipmid 實作與 [phosphor-sel-logger](./sel_logger.md) 的設定。實測案例見 [D-Bus 篇的 sel-logger 段](../Linux/dbus.md#sel-logger-怎麼寫-sel)。

### 遠端 syslog

phosphor-logging 另附 `phosphor-rsyslog-config`，可以設定遠端 rsyslog 伺服器的位址與 port，把 **journal** 的內容全部串流出去。這送的是一般 log，不是 event log；過濾與儲存要在 rsyslog 伺服器端做。

## 平台擴充

`phosphor-log-manager` 支援在 process 內掛擴充，在紀錄建立、刪除前後被呼叫，用來產生平台自己的錯誤格式：

- **OpenPOWER PEL**：IBM Power 平台的 Platform Event Log 格式，選項 `openpower-pel-extension`。
- **AMD Event Logging**：選項 `amd-event-log`。
- **CPER**：處理 UEFI 規範的 CPER 錯誤紀錄，選項 `cper-processor`。

擴充可以關掉預設的筆數上限、改用自己的保留規則，也可以禁止手動刪除特定紀錄。這些互動放在 process 內而不是另開 daemon 聽 D-Bus，就是為了做到這些事。

## 常用操作

```bash
# 列出所有紀錄
busctl tree xyz.openbmc_project.Logging

# 看一筆紀錄的所有屬性
busctl introspect xyz.openbmc_project.Logging /xyz/openbmc_project/logging/entry/<ID>

# 標記已解決
busctl set-property xyz.openbmc_project.Logging /xyz/openbmc_project/logging/entry/<ID> \
  xyz.openbmc_project.Logging.Entry Resolved b true

# 刪除一筆
busctl call xyz.openbmc_project.Logging /xyz/openbmc_project/logging/entry/<ID> \
  xyz.openbmc_project.Object.Delete Delete

# 清除全部
busctl call xyz.openbmc_project.Logging /xyz/openbmc_project/logging \
  xyz.openbmc_project.Collection.DeleteAll DeleteAll

# 直接看檔案
ls /var/lib/phosphor-logging/errors-json/
```

## 除錯

| 症狀 | 先查 |
|---|---|
| D-Bus 上有紀錄，Redfish EventLog 看不到 | bmcweb 是否開了 `redfish-dbus-log`；預設讀的是 journal 來源 |
| D-Bus 上有紀錄，IPMI SEL 看不到 | ipmid 與 sel-logger 的實作和設定 |
| 舊紀錄不見了 | 是否到了筆數上限被擠掉；資訊等級上限只有 10 筆 |
| 主機開不了機 | `obmcutil listbootblock`，看是否有帶 callout 的紀錄擋住 |
| 硬體一直顯示故障 | 讀它的 `fault` association，找出點名它的紀錄並標成已解決 |
| 紀錄的 metadata 是空的 | 舊的 `elog`／`report` 寫法要在 metadata YAML 先定義欄位，否則 daemon 不會去 journal 撈 |

## 參考

- phosphor-logging：https://github.com/openbmc/phosphor-logging
- Structured logging（`lg2`）：https://github.com/openbmc/phosphor-logging/blob/master/docs/structured-logging.md
- Event logging 設計文件：https://github.com/openbmc/docs/blob/master/designs/event-logging.md
- Redfish event logging in bmcweb：https://github.com/openbmc/docs/blob/master/architecture/redfish-logging-in-bmcweb.md
- Fail boot on hardware error 設計：https://github.com/openbmc/docs/blob/master/designs/fail-boot-on-hw-error.md
- Logging.Entry 介面：https://github.com/openbmc/phosphor-dbus-interfaces/blob/master/yaml/xyz/openbmc_project/Logging/Entry.interface.yaml

相關筆記：[sel_logger](./sel_logger.md)、[event_service](./event_service.md)、[bmcweb](./bmcweb.md)、[redfish](./redfish.md)、[openbmc](./openbmc.md)、[dbus](./dbus.md)、[Linux/dbus](../Linux/dbus.md)。
