# bmcweb

bmcweb 是 OpenBMC 的 web server，BMC 對外的 HTTPS 入口都在它身上：Redfish API、Web UI、KVM、序列埠主控台、虛擬媒體。上游 README 對自己的描述是「什麼都做的嵌入式 web server」。

它最重要的角色是**翻譯層**：把 Redfish 請求翻成 D-Bus 呼叫，把 D-Bus 回來的資料組成 Redfish JSON。感測器讀值、開關機狀態、韌體版本都不是 bmcweb 自己知道的，而是每次請求時去問 D-Bus 上對應的 daemon。這也是為什麼移植感測器只要做到「上 D-Bus」，Redfish 就自動有了。

Redfish 標準本身見 [Redfish](./redfish.md)；bmcweb 讀一顆感測器時在 D-Bus 上實際做了哪些呼叫，有 QEMU 實測，見 [D-Bus 篇](../Linux/dbus.md#bmcweb-怎麼把感測器變成-redfish)。

## 提供哪些介面

| 介面 | 路徑 | 預設 | 說明 |
|---|---|---|---|
| Redfish | `/redfish/v1/...` | 開 | DMTF 標準管理 API，主要功能 |
| 靜態檔案 | `/` | 開 | 託管 Web UI（webui-vue）的前端檔案 |
| KVM | `/kvm/0` | 開 | WebSocket 上跑 RFB（VNC）協定，搭配 Web UI 做遠端畫面 |
| 序列埠主控台 | `/console0`、`/console/<名稱>` | 開 | WebSocket 轉接主機的 serial console |
| 虛擬媒體 | `/vm/0/0`、`/nbd/<id>` | 開 | WebSocket 把用戶端的映像檔掛給主機當光碟或 USB |
| Phosphor REST | `/xyz/openbmc_project/...` | **關** | 直接對應 D-Bus 物件路徑的舊 REST API |

每一項都是 meson build 選項，平台可以只開需要的。早期 OpenBMC 主要靠 Phosphor REST 直接讀寫 D-Bus，現在預設關閉，對外以 Redfish 為準。

## 架構

### 單一 process、非同步

bmcweb 是**一個 process、單執行緒**，用 boost::asio 做非同步 I/O，HTTP 層用 boost::beast：

- 收到請求後，D-Bus 呼叫全部是非同步的。發出呼叫就把 callback 掛上，回到事件迴圈處理別的請求，D-Bus 回應到了再接著組 JSON。
- 一個 Redfish 資源常需要問好幾個 daemon，例如 `/redfish/v1/Systems/system` 要問電源狀態、BIOS 版本、CPU 與記憶體摘要。這些呼叫並行發出，全部回來才送出 response。
- **任何阻塞操作都會卡住所有使用者**，所以程式碼規範禁止 blocking call。上游的常見錯誤清單專門有一條講這個。

上游的效能目標（以 AST2500 為基準）：binary 加靜態檔案小於 1 MB、記憶體常駐低於 10 MB、啟動時間小於 1 秒。

### 不做快取

bmcweb 刻意**不快取**會變動的資料，每個請求都即時查 D-Bus。開發準則把「不要長期佔用系統資源（例如快取感測器值）」列為設計原則。好處是資料永遠是最新的、記憶體用量固定；代價是每個請求都有 D-Bus 往返的延遲。

### 路由與 handler

每個 Redfish 資源用一個 `BMCWEB_ROUTE` 註冊，綁定 URL、HTTP 方法與所需權限：

```cpp
BMCWEB_ROUTE(app, "/redfish/v1/Chassis/<str>/ThermalSubsystem/")
    .privileges(redfish::privileges::getThermalSubsystem)
    .methods(boost::beast::http::verb::get)(std::bind_front(
        handleThermalSubsystemCollectionGet, std::ref(app)));
```

- `<str>` 是路徑參數，會傳進 handler（這裡是 chassis ID）。
- `.privileges(...)` 指定權限。權限表是從 DMTF 的 **Privilege Registry** 自動產生的，不是手寫的。
- handler 裡先呼叫 `setUpRedfishRoute()` 處理共通的 query 參數與標頭，再去查 D-Bus。

Redfish 的 schema、message registry、enum 也都用 `scripts/` 底下的工具從 DMTF 的定義檔產生，確保欄位名稱與型別跟標準一致。

### 怎麼找到 D-Bus 上的資料

上游的 D-Bus 使用準則：

- 預期只會有一個實作的功能（網路設定、使用者管理），**直接用 well-known name 呼叫**對應 daemon。
- 可能有多個實作的功能（感測器、CPU、記憶體），**先問 ObjectMapper** 誰提供這個介面，再去呼叫。
- D-Bus 上缺某個介面或屬性**不算錯誤**，只是 Redfish 回應裡少那些欄位。屬性型別跟介面定義對不上，才回 500。
- 輸入驗證交給 daemon：bmcweb 照 D-Bus 介面定義傳值，值合不合理由提供介面的 daemon 判斷並回錯誤碼。這樣 Redfish、IPMI 等多個入口不必各寫一次驗證。

感測器、inventory 之間的關係靠 ObjectMapper 的 **association** 查，例如 chassis 的 `all_sensors` 列出所屬所有感測器。

## 認證

| 方式 | 用法 | 適合 |
|---|---|---|
| Basic | 每個請求帶 `Authorization: Basic ...` | 腳本、`curl` 快速測試 |
| Session + X-Auth-Token | `POST /redfish/v1/SessionService/Sessions` 取得 token，之後帶 `X-Auth-Token` 標頭 | 正式的 Redfish 用戶端，符合 DSP0266 |
| Cookie | 登入後由瀏覽器帶 cookie | Web UI |
| Mutual TLS | 用戶端出示憑證，從憑證欄位對應到使用者 | 自動化管理系統，不用密碼 |

幾個實作細節：

- 帳號密碼一律交給 **PAM** 驗證，平台可以換成 LDAP 等其他後端。
- PAM 設定要求**本機帳號必須在 `redfish` 群組**才能登入（LDAP 等遠端帳號跳過這項檢查）。帳號明明存在卻登不進 Redfish，先查群組。
- session 預設閒置 **1800 秒**逾時，可從 `SessionService` 調整。
- session 等需要跨重啟保存的資料放在 `bmcweb_persistent_data.json`。
- 各認證方式可以在 build 時關掉，也可以在執行期透過 Redfish API 啟用或停用。
- 用 cookie 認證時有 CSRF 保護，修改類請求要在 `X-XSRF-TOKEN` 標頭帶登入時拿到的 token。

## 授權

授權在**路由時**決定，每個路由各自檢查。OpenBMC 的使用者角色由 phosphor-user-manager 管理，bmcweb 把角色對到 Redfish 權限：

| OpenBMC 角色 | Redfish 角色 | 權限 |
|---|---|---|
| `priv-admin` | Administrator | Login、ConfigureManager、ConfigureUsers、ConfigureComponents、ConfigureSelf |
| `priv-operator` | Operator | Login、ConfigureComponents、ConfigureSelf |
| `priv-user` | ReadOnly | Login、ConfigureSelf |

**密碼過期的帳號只剩 ConfigureSelf**，其他請求一律回 403，並在訊息裡指向 `AccountService/Accounts/<自己>`，要求先改密碼。很多 image 的預設帳號第一次登入就是這個狀態，看到 `PasswordChangeRequired` 不是 bug。

不屬於 Redfish 的功能（KVM、序列埠等）對應到最接近的 Redfish 權限。序列埠主控台另外看使用者是否在 `hostconsole` 群組。

## TLS 與連線

- 預設監聽 **443**，以 systemd socket activation 啟動：`bmcweb.socket` 先佔住 port，有連線進來才帶起 `bmcweb.service`。
- 可以用 `additional-ports` 等選項開額外的 port，各自指定協定（HTTP／HTTPS）、綁定的網路介面與認證要求。例如只在內部管理網路介面上開不需要 TLS 的 port。
- 憑證在 `/etc/ssl/certs/https/server.pem`。**找不到可用憑證時，bmcweb 會在啟動時自己產生自簽憑證**，所以新機器上 `curl` 要加 `-k`。正式部署透過 Redfish 的 `CertificateService` 換上正式憑證。
- TLS 設定採用 Mozilla 的 `modern` profile，可改成 `intermediate` 以相容較舊的用戶端。
- 支援 HTTP/2（TLS 上用 ALPN 協商）與 zstd／gzip 壓縮。
- service 設了 systemd watchdog（預設 120 秒），事件迴圈卡死時會被重啟。

## Redfish 功能面的幾個重點

### Query 參數

| 參數 | 狀態 |
|---|---|
| `only`、`$select`、`$top`、`$skip` | 支援 |
| `$expand`、`$filter` | 需開 `insecure-enable-redfish-query`，**預設關閉** |

`$expand` 一次展開整棵資源樹，會在 BMC 上產生大量並行的 D-Bus 查詢。上游認為它還沒經過足夠的極限測試，不建議在正式環境開，所以選項名稱刻意帶 `insecure`。用戶端工具若依賴 `$expand`，在 OpenBMC 上要改成逐一 GET。

### 事件

`EventService` 支援兩種推送方式：

- **SSE**：用戶端連上串流端點，長連線接收事件，見 [SSE](./sse.md)。
- **Push**：用戶端註冊訂閱，bmcweb 主動 POST 到用戶端提供的 URL。走未加密 HTTP 的推送屬於 build 選項 `insecure-push-style-notification`，預設關閉。

訂閱方式與過濾條件見 [Event Service](./event_service.md)。

### 舊資源與新資源

bmcweb 會逐步淘汰被 DMTF 取代的舊資源，例如 `Chassis/<id>/Thermal` 與 `Power` 已改成 `ThermalSubsystem`、`PowerSubsystem`，舊的預設關閉（見 [Thermal Management](./thermal.md#redfish)）。上游的相容性原則是：新增屬性、新增集合成員、schema 版本升級不算破壞相容；移除或改名才需要事先公告、通常保留選項讓平台開回舊行為。

### OEM 擴充

標準沒有涵蓋的功能放在 `Oem` 底下，例如 `Managers/bmc` 的 `Oem/OpenBmc/Fan` 用來讀寫 phosphor-pid-control 的設定。上游有專門的 OEM schema 規範，要求 OEM 擴充也要有正式的 schema 定義。

### Aggregation

`redfish-aggregation` 選項開啟後，bmcweb 可以把其他 BMC（satellite）的資源合併到自己的 Redfish 樹裡，讓用戶端只連一個入口。satellite 的連線資訊由 Entity Manager 以 `SatelliteController` 類型的設定提供。目前預設關閉，satellite 認證只支援 `None`。

## URI 裡的名稱

Redfish 路徑裡有幾個 OpenBMC 固定的名稱：

| 路徑 | 預設名稱 | 對應 |
|---|---|---|
| `/redfish/v1/Systems/<id>` | `system` | 主機 |
| `/redfish/v1/Managers/<id>` | `bmc` | BMC 本身 |
| `/redfish/v1/Chassis/<id>` | inventory 物件名稱 | Entity Manager 發佈的 Board、Chassis 等物件 |

`system` 和 `bmc` 可以用 build 選項改名。Chassis ID 則來自 inventory，所以**同一份 image 在不同硬體上 Chassis ID 可能不同**，用戶端不該寫死，應該先 GET 集合再取成員。

## 常用操作

```bash
BMC=https://<bmc-ip>

# 服務根目錄，不需認證
curl -k $BMC/redfish/v1/

# Basic 認證讀主機狀態
curl -k -u root:<password> $BMC/redfish/v1/Systems/system

# 建 session，從回應標頭取 X-Auth-Token
curl -k -i -X POST $BMC/redfish/v1/SessionService/Sessions \
  -H "Content-Type: application/json" \
  -d '{"UserName":"root","Password":"<password>"}'

# 用 token 讀感測器
curl -k -H "X-Auth-Token: <token>" $BMC/redfish/v1/Chassis/<id>/Sensors

# 開機
curl -k -u root:<password> -X POST \
  $BMC/redfish/v1/Systems/system/Actions/ComputerSystem.Reset \
  -H "Content-Type: application/json" -d '{"ResetType":"On"}'

# 只取需要的欄位
curl -k -u root:<password> "$BMC/redfish/v1/Systems/system?\$select=PowerState,Status"
```

修改類請求（POST、PATCH）必須帶 `Content-Type: application/json`，否則會被拒絕。

## 除錯

```bash
# BMC 上看 bmcweb 的 log
journalctl -u bmcweb -f

# 看 bmcweb 在 D-Bus 上做了什麼（先用 busctl 找出 bmcweb 的 unique name）
busctl monitor --match "sender=:1.NN" --match "destination=:1.NN"
```

log 等級由 build 選項 `bmcweb-logging` 決定，預設只記錯誤。要看每個請求的細節，得用 `debug` 等級重新 build。

| 症狀 | 先查 |
|---|---|
| 401 | 帳號密碼、帳號是否在 `redfish` 群組、該認證方式是否被停用 |
| 403 | 角色權限不足；或密碼過期，只能改密碼 |
| 404 | URI 結尾、資源 ID 是否正確（Chassis ID 依平台而定）；相關功能是否在 build 時關掉 |
| 欄位缺漏 | D-Bus 上提供該資料的 daemon 有沒有在跑、介面有沒有出現（`busctl tree`） |
| 500 | 某個 daemon 回了型別不符的屬性，或 bmcweb 自己出錯，看 journal |
| 回應很慢 | 某個 D-Bus daemon 回得慢；bmcweb 每次請求都即時查，沒有快取可擋 |
| 憑證警告 | 還在用 bmcweb 自產的自簽憑證 |

驗證 Redfish 實作是否符合標準，可以用 DMTF 的 Redfish-Service-Validator 對著 BMC 跑。

## 參考

- bmcweb repo：https://github.com/openbmc/bmcweb
- 開發準則（DEVELOPING.md）：https://github.com/openbmc/bmcweb/blob/master/DEVELOPING.md
- D-Bus 使用準則：https://github.com/openbmc/bmcweb/blob/master/docs/DBUS_USAGE.md
- 常見錯誤：https://github.com/openbmc/bmcweb/blob/master/docs/COMMON_ERRORS.md
- Redfish 支援清單：https://github.com/openbmc/bmcweb/blob/master/docs/Redfish.md
- Aggregation：https://github.com/openbmc/bmcweb/blob/master/docs/AGGREGATION.md
- DMTF Redfish：https://www.dmtf.org/standards/redfish
- Redfish-Service-Validator：https://github.com/DMTF/Redfish-Service-Validator

相關筆記：[redfish](./redfish.md)、[sse](./sse.md)、[event_service](./event_service.md)、[openbmc](./openbmc.md)、[dbus](./dbus.md)、[Linux/dbus](../Linux/dbus.md)、[dbus-sensors](./dbus-sensors.md)、[thermal](./thermal.md)。
