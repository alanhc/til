---
title: D-Bus：Linux 桌面與系統服務的訊息匯流排
sidebar_label: D-Bus
---

# D-Bus：Linux 桌面與系統服務的訊息匯流排

D-Bus 是 Linux 上最通用的行程間通訊（IPC）機制。改主機名稱、查登入 session、
NetworkManager 換 Wi-Fi、桌面跳通知、systemd 啟停服務，背後幾乎都是 D-Bus 訊息。

這篇從 Linux 通用的角度講 D-Bus 怎麼運作：bus daemon、名字、訊息格式、
按需啟動、權限，最後講 OpenBMC 怎麼把它當成整個系統的骨幹。`busctl` 各子指令的逐一示範與 OpenBMC 的用法另見
[BMC/D-Bus](../BMC/dbus.md)，這裡不重複。

## 為什麼不直接用 socket

兩支程式要溝通，最直接的是開一條 Unix socket。但系統服務一多，每一對都自己開 socket
會一直遇到同樣的問題：

| 問題 | 自己開 socket | D-Bus 的做法 |
|---|---|---|
| **找對方** | 要約定 socket 路徑 | 用名字定址（`org.freedesktop.login1`），由 bus 轉送 |
| **訊息格式** | 每對程式自訂協定 | 統一的型別系統與序列化格式 |
| **一對多通知** | 自己維護訂閱者清單 | 發一個 signal，bus 轉給所有訂閱者 |
| **權限** | 自己檢查對方 uid | bus 依 policy 過濾，並提供對方的 uid／pid 憑證 |
| **服務沒在跑** | 呼叫失敗 | bus 可以先把服務拉起來再轉送（activation） |

D-Bus 等於把這些共通需求抽成一層基礎建設。代價是多一跳轉送，所以它適合**控制訊息**，
不適合大量資料（後面會講）。

## 架構：一個 daemon、很多連線

D-Bus 是星狀拓撲：每支程式只連到中間的 **bus daemon**，所有訊息都經過它轉送。
程式之間不直接連線。

```mermaid
flowchart LR
  A[GNOME Settings] --> B((bus daemon))
  C[hostnamectl] --> B
  B --> D[systemd-hostnamed]
  B --> E[systemd-logind]
  B --> F[NetworkManager]
```

一台機器上通常有兩種 bus：

- **system bus**：全機一條，給系統服務用。socket 在 `/run/dbus/system_bus_socket`。
- **session bus**：每個登入使用者一條，給桌面程式用。位址放在環境變數
  `DBUS_SESSION_BUS_ADDRESS`，systemd 環境下通常是 `unix:path=/run/user/<uid>/bus`。

在一台 Ubuntu 24.04 桌機上看實際跑的 daemon：

```console
$ ps -o pid,cmd -C dbus-daemon
    PID CMD
   1139 @dbus-daemon --system --address=systemd: --nofork --nopidfile --systemd-activation --syslog-only
   1697 /usr/bin/dbus-daemon --session --address=systemd: --nofork --nopidfile --systemd-activation --syslog-only
  14574 /usr/bin/dbus-daemon --config-file=/usr/share/defaults/at-spi2/accessibility.conf ...
```

前兩個就是 system bus 與 session bus。`--address=systemd:` 表示 socket 是 systemd
先開好再交給它的（`dbus.socket` → `dbus.service`）。第三個是無障礙功能（AT-SPI）專用的
私有 bus，說明 bus 不只兩條，任何程式都可以自己起一條。

### dbus-daemon 與 dbus-broker

bus daemon 有兩種實作，協定相同，程式不用改：

- **dbus-daemon**：freedesktop.org 的參考實作，Ubuntu 目前仍預設用它。
- **dbus-broker**：重寫的實作，效能與資源記帳較好，Fedora、Arch 等發行版已預設改用。

OpenBMC 用的也是 dbus-broker。

## 名字：unique name 與 well-known name

每條連線一接上 bus，bus 就發給它一個 **unique name**，像 `:1.10`。這個名字不會重複使用，
連線斷了就消失。

程式另外可以向 bus 申請 **well-known name**，像 `org.freedesktop.login1`，讓別人用固定的名字找到它。
well-known name 只是指向某個 unique name 的別名，同一時間只有一個擁有者。

```console
$ busctl call org.freedesktop.DBus /org/freedesktop/DBus \
    org.freedesktop.DBus GetNameOwner s org.freedesktop.login1
s ":1.10"
```

這裡呼叫的是 bus daemon 自己。bus 本身也是一個 D-Bus 服務，名字就是 `org.freedesktop.DBus`，
申請名字（`RequestName`）、訂閱訊息（`AddMatch`）、查連線憑證都是呼叫它的 method。

這種分層的好處是服務可以**無縫替換**：舊行程退出、新行程拿到同一個 well-known name，
呼叫端完全不用知道。名字換手時 bus 會廣播 `NameOwnerChanged` signal，關心的程式可以監聽它，
知道對方重啟了。

`busctl list` 的 `CONNECTION` 欄就是這個對應：

```console
$ busctl list | grep -E '^org.freedesktop.(login1|systemd1|hostname1) '
org.freedesktop.hostname1     - -              -    (activatable) -                      -  -
org.freedesktop.login1     1173 systemd-logind root :1.10         systemd-logind.service -  -
org.freedesktop.systemd1      1 systemd        root :1.774        init.scope             -  -
```

`hostname1` 沒有 PID，標成 `(activatable)`：名字已經登記，但服務目前沒在跑。下一節講它。

## 訊息長什麼樣

D-Bus 只有四種訊息：

| 類型 | 方向 | 用途 |
|---|---|---|
| `METHOD_CALL` | 呼叫端 → 服務 | 呼叫一個 method |
| `METHOD_RETURN` | 服務 → 呼叫端 | 回傳結果 |
| `ERROR` | 服務 → 呼叫端 | 回傳錯誤，帶一個錯誤名稱（如 `org.freedesktop.DBus.Error.AccessDenied`） |
| `SIGNAL` | 服務 → 所有訂閱者 | 廣播事件，沒有回應 |

property 不是獨立的訊息類型。讀寫 property 其實是呼叫標準介面
`org.freedesktop.DBus.Properties` 的 `Get`／`Set`／`GetAll`，變動通知則是它的
`PropertiesChanged` signal。

每則訊息由 **header** 與 **body** 組成：

- **header** 放路由資訊：目的地名字、object path、interface、member、
  body 的型別簽章（signature）、序號（serial）。回應訊息另帶 `REPLY_SERIAL`，
  對應到它回的是哪一個呼叫，所以一條連線上可以同時有很多個呼叫在飛。
- **body** 依 signature 序列化。型別系統有基本型別（`s` 字串、`u` uint32、`b` 布林、`d` double、
  `o` object path）與容器型別（`a` 陣列、`(...)` struct、`{...}` dict entry、`v` variant）。

`busctl --verbose` 會把 body 按型別展開：

```console
$ busctl --verbose call org.freedesktop.DBus /org/freedesktop/DBus \
    org.freedesktop.DBus GetNameOwner s org.freedesktop.login1
MESSAGE "s" {
        STRING ":1.10";
};
```

較複雜的例子，查 logind 這條連線的憑證，回傳型別 `a{sv}` 是「字串對 variant 的字典」，
D-Bus 裡最常見的可擴充結構：

```console
$ busctl call org.freedesktop.DBus /org/freedesktop/DBus \
    org.freedesktop.DBus GetConnectionCredentials s org.freedesktop.login1
a{sv} 4 "ProcessID" u 1173 "UnixUserID" u 0 "UnixGroupIDs" au 1 0 "LinuxSecurityLabel" ay 11 ...
```

這些憑證是 bus 從 kernel（`SO_PEERCRED`）拿的，不是對方自己報的，所以服務可以拿來做權限判斷。

### object path 的跳脫

object path 只允許 `[A-Za-z0-9_]` 與 `/`，其他字元要跳脫成 `_` 加兩位十六進位。
所以 systemd 裡 `dbus.service` 這個 unit 的 path 長這樣：

```console
$ busctl call org.freedesktop.systemd1 /org/freedesktop/systemd1 \
    org.freedesktop.systemd1.Manager GetUnit s dbus.service
o "/org/freedesktop/systemd1/unit/dbus_2eservice"
```

`.` 變成 `_2e`。手打 path 失敗時先檢查這個。

### 不知道有什麼 method：Introspect

幾乎每個 object 都實作 `org.freedesktop.DBus.Introspectable`，呼叫 `Introspect` 會回傳一段 XML，
列出所有 interface、method、參數型別。`busctl introspect` 就是把這段 XML 排成表格：

```console
$ busctl call org.freedesktop.hostname1 /org/freedesktop/hostname1 \
    org.freedesktop.DBus.Introspectable Introspect
s "<!DOCTYPE node PUBLIC ...>\n<node>\n <interface name=\"org.freedesktop.DBus.Peer\">\n  <method name=\"Ping\"/>..."
```

## 按需啟動：bus activation

前面 `hostname1` 標著 `(activatable)`，沒在跑。直接讀它的 property：

```console
$ busctl get-property org.freedesktop.hostname1 /org/freedesktop/hostname1 \
    org.freedesktop.hostname1 Chassis
s "desktop"

$ systemctl status systemd-hostnamed | sed -n 3p
     Active: active (running) since Sun 2026-12-20 10:26:29 CST; 14ms ago
```

呼叫成功了，而且服務是 14 ms 前才起來的。流程是：

1. bus 收到送往 `org.freedesktop.hostname1` 的訊息，發現沒有人擁有這個名字。
2. 查 `/usr/share/dbus-1/system-services/` 下的 service 檔，找到對應的服務。
3. 請 systemd 啟動 service 檔指定的 unit，訊息先暫存。
4. 服務起來、拿到名字後，bus 把暫存的訊息轉過去。

service 檔長這樣：

```ini
[D-BUS Service]
Name=org.freedesktop.hostname1
Exec=/bin/false
User=root
SystemdService=dbus-org.freedesktop.hostname1.service
```

`SystemdService=` 把啟動工作交給 systemd，所以服務照樣有 cgroup、journal、依賴關係。
`Exec=/bin/false` 是保險：bus 不是在 systemd 模式下跑時，寧可失敗也不要自己 fork 一個沒人管的行程。

反方向也成立：hostnamed 閒置約 30 秒會自己退出，等下一次有人呼叫再被拉起來。
四十秒後再看：

```console
$ systemctl is-active systemd-hostnamed
inactive
```

這是 systemd 一堆小工具（hostnamed、timedated、localed）平常不佔資源的原因。

## 權限：兩層檢查

D-Bus 的權限分兩層，常被混在一起：

**第一層是 bus policy**：bus daemon 依 `/usr/share/dbus-1/system.d/*.conf` 的 XML 決定
誰可以**擁有**某個名字、誰可以**送訊息**給它。hostnamed 的設定：

```xml
<policy user="root">
        <allow own="org.freedesktop.hostname1"/>
        <allow send_destination="org.freedesktop.hostname1"/>
        <allow receive_sender="org.freedesktop.hostname1"/>
</policy>

<policy context="default">
        <allow send_destination="org.freedesktop.hostname1"/>
        <allow receive_sender="org.freedesktop.hostname1"/>
</policy>
```

意思是只有 root 能註冊這個名字（防止一般使用者冒充 hostnamed），但任何人都能送訊息給它。

**第二層是服務自己的判斷**，通常交給 **polkit**。任何人都能送 `SetStaticHostname` 給 hostnamed，
但 hostnamed 收到後會拿呼叫者的憑證問 polkit「這個 uid 可以改主機名稱嗎」。
polkit 可能直接放行、拒絕，或要求輸入密碼。桌面上改設定時跳出的密碼視窗就是這一層。

所以 bus policy 管「能不能送到」，polkit 管「送到之後准不准做」。

另一個例子是監聽：一般使用者對 system bus 跑 `busctl monitor` 會失敗：

```console
$ busctl monitor org.freedesktop.hostname1
Call to org.freedesktop.DBus.Monitoring.BecomeMonitor failed: Access denied
```

偷看全機的訊息需要 root。session bus 是自己的，`busctl --user monitor` 就不用。

## signal 與訂閱

signal 不指定接收者，bus 怎麼知道要送給誰？訂閱者要先呼叫 bus 的 `AddMatch`，
送一條 **match rule**：

```text
type='signal',sender='org.freedesktop.login1',interface='org.freedesktop.login1.Manager',member='PrepareForSleep'
```

bus 只把符合規則的 signal 轉給它。這條規則的用途是系統要睡眠前收到通知，
讓程式先存檔或鎖螢幕。

早期 match rule 可以加 `eavesdrop='true'` 偷看別人的訊息，現在已棄用，
改用上面那個需要權限的 `BecomeMonitor`。

## 用程式操作

| 函式庫 | 語言 | 說明 |
|---|---|---|
| **libdbus** | C | 參考實作的底層函式庫，API 繁瑣，官方文件自己都建議改用上層封裝 |
| **sd-bus** | C | systemd 的實作，`busctl` 就是用它寫的，API 精簡 |
| **GDBus** | C（GLib） | GNOME 生態系，附 `gdbus` 命令列工具 |
| **sdbusplus** | C++ | OpenBMC 對 sd-bus 的封裝，見 [BMC/D-Bus](../BMC/dbus.md) |
| **dbus-next**、**jeepney** | Python | 純 Python 實作，不依賴 libdbus |
| **zbus** | Rust | 純 Rust 實作 |

命令列除了 `busctl`，還有 `dbus-send`（libdbus 附的，到處都有）與 `gdbus`。
寫 shell script 時 `busctl` 的輸出格式最好解析，加 `--json=short` 可以直接輸出 JSON。

## 不適合做什麼

- **大量資料**：每則訊息要經過 bus daemon 複製兩次，規格上單則上限 128 MiB，
  實務上幾 MB 就很慢。要傳大東西時，D-Bus 有 `h` 型別可以傳 **file descriptor**：
  用 D-Bus 協商，拿到 fd 之後直接讀寫，資料不經過 bus。
- **高頻率訊息**：每秒上千則的感測資料走 D-Bus 會讓 bus daemon 吃滿 CPU。
- **開機極早期**：bus daemon 本身是 systemd 拉起來的服務，在它之前的元件用不到 D-Bus。

曾經有人想把 D-Bus 搬進 kernel 解決效能問題（kdbus，之後的 bus1），都沒有被 Linux 主線接受。
systemd 近年部分新介面改用 **Varlink**：點對點的 JSON over Unix socket，不需要中央 daemon，
開機早期也能用。

## OpenBMC：把 D-Bus 當成整個系統的骨幹

一般 Linux 桌機上，D-Bus 是很多 IPC 管道中的一條。OpenBMC 則把它放在正中間：
感測器讀值、電源狀態、韌體版本、事件記錄，每個 daemon 都把自己的狀態掛成 D-Bus object，
彼此只透過 D-Bus 溝通。對外的 Redfish 與 IPMI 也只是把 D-Bus 上的資料翻譯出去。

```mermaid
flowchart LR
  R[Redfish client] --> W[bmcweb]
  I[ipmitool] --> P[ipmid]
  W --> B((dbus-broker))
  P --> B
  B --- S[dbus-sensors]
  B --- E[entity-manager]
  B --- L[phosphor-logging]
  B --- F[pid-control]
  B --- M[ObjectMapper]
```

前面講的每個概念，在 OpenBMC 都有對應的用法：

| 本文概念 | 在 OpenBMC 的樣子 |
|---|---|
| bus daemon | 用 **dbus-broker**，只用 system bus |
| well-known name | 每個 daemon 一個 `xyz.openbmc_project.*` 名字，例如 `xyz.openbmc_project.EntityManager` |
| 型別系統與 Introspect | 介面規格集中寫在 **phosphor-dbus-interfaces** 的 YAML，build 時用 **sdbusplus** 產生 C++ 程式碼。介面定義就是各 daemon 之間的合約 |
| signal | 元件之間靠 signal 解耦，見下面的例子 |
| bus activation | 不是主要手段。服務開機時就由 systemd 全部拉起，常配 `Type=dbus` 加 `BusName=`：拿到名字才算啟動完成，其他服務的 `After=` 才排得準（見 [BMC/systemd](../BMC/systemd.md)）。少數核心服務（ObjectMapper、Logging）另外放了 activation 檔當保險，開機早期誰先呼叫就先拉起來 |
| polkit | 不用。使用者認證與權限檢查在對外入口（bmcweb 檢查 Redfish 角色、ipmid 檢查 IPMI 權限等級），通過之後才代替使用者呼叫 D-Bus |

### 多出來的一塊：ObjectMapper

D-Bus 的定址要先知道 **service 名字**才能送訊息。可是 OpenBMC 有很多個服務都實作
`xyz.openbmc_project.Sensor.Value`：溫度、電壓、風扇轉速可能分屬不同的 daemon，
有些 daemon 還是每個硬體裝置跑一份。bmcweb 要列出「所有感測器」時，不可能把每個 service 名字寫死。

解法是一個專門的索引服務 **`xyz.openbmc_project.ObjectMapper`**。它監聽 bus 上的
`NameOwnerChanged` 與 `InterfacesAdded`／`InterfacesRemoved`，對每個新出現的服務做 Introspect，
建出「object path → 哪個 service 提供、實作哪些 interface」的對照表。
其他程式改成先問 mapper，再去找真正的服務。

下面的輸出取自 QEMU 的 `romulus-bmc` machine，跑 OpenBMC CI 2026-12-19 build 的 romulus image
（`VERSION_ID=3.2.0-dev-379-gb81fc3777d`）。不用自己 build，照 OpenBMC 官方
dev-environment 文件下載 CI 的 image，用 Ubuntu 套件內的 QEMU 8.2 就能開機：

```bash
qemu-system-arm -m 256 -M romulus-bmc -nographic \
  -drive file=obmc-phosphor-image-romulus.static.mtd,format=raw,if=mtd \
  -net nic -net user,hostfwd=:127.0.0.1:2222-:22,hostname=qemu
# 等出現 login 提示，帳密 root / 0penBmc
```


```console
root@romulus:~# busctl call xyz.openbmc_project.ObjectMapper /xyz/openbmc_project/object_mapper \
    xyz.openbmc_project.ObjectMapper GetSubTree sias \
    /xyz/openbmc_project/sensors 0 1 xyz.openbmc_project.Sensor.Value
a{sa{sas}} 4 "/xyz/openbmc_project/sensors/fan_tach/fan0" 1 "xyz.openbmc_project.Hwmon-c802d5b0aa994ff2acc1a47875439b0307ccaf4671c4a383ba55073cebadade2.Hwmon1" 6 "org.freedesktop.DBus.Introspectable" "org.freedesktop.DBus.Peer" "org.freedesktop.DBus.Properties" "xyz.openbmc_project.Control.FanPwm" "xyz.openbmc_project.Sensor.Value" "xyz.openbmc_project.State.Decorator.OperationalStatus" "/xyz/openbmc_project/sensors/fan_tach/fan1" 1 "xyz.openbmc_project.Hwmon-c802d5b0...Hwmon1" 6 ... "/xyz/openbmc_project/sensors/fan_tach/fan2" 1 "xyz.openbmc_project.Hwmon-c802d5b0...Hwmon1" 6 ... "/xyz/openbmc_project/sensors/voltage/vbat" 1 "xyz.openbmc_project.Hwmon-90dc5dd3857daeb224c11f832395c5c454995ef20ee9cda4c1747f544f1f8541.Hwmon1" 5 "org.freedesktop.DBus.Introspectable" "org.freedesktop.DBus.Peer" "org.freedesktop.DBus.Properties" "xyz.openbmc_project.Sensor.Value" "xyz.openbmc_project.State.Decorator.OperationalStatus"
```

（中間三個風扇的重複部分以 `...` 省略。）

參數 `sias` 是起點 path、深度（0 表示不限）、要篩的 interface 清單。回傳型別 `a{sa{sas}}`
讀作「path → (service → interface 清單)」，排成表就是：

| object path | service | 額外的 interface |
|---|---|---|
| `.../fan_tach/fan0`、`fan1`、`fan2` | `xyz.openbmc_project.Hwmon-c802d5b0…Hwmon1` | `Control.FanPwm` |
| `.../voltage/vbat` | `xyz.openbmc_project.Hwmon-90dc5dd3…Hwmon1` | — |

四個感測器分屬兩個 service，而且 **service 名字裡帶一長串 hash**。romulus 用的是
phosphor-hwmon，每個 hwmon 裝置各跑一份 `phosphor-hwmon-readd`，名字裡的 hash 是依該裝置算出的 ID：

```console
root@romulus:~# ps | grep hwmon-readd
  285 root     13248 S    /usr/bin/phosphor-hwmon-readd -i c802d5b0aa994ff2acc...
  286 root     13248 S    /usr/bin/phosphor-hwmon-readd -i 90dc5dd3857daeb224c...
```

這種名字只能查、不能寫死，正是 mapper 存在的理由。實際讀值也是兩步：先用 `GetObject`
問某個 path 由誰提供，再對那個 service 讀 property：

```console
root@romulus:~# busctl call xyz.openbmc_project.ObjectMapper /xyz/openbmc_project/object_mapper \
    xyz.openbmc_project.ObjectMapper GetObject sas /xyz/openbmc_project/sensors/voltage/vbat 1 \
    xyz.openbmc_project.Sensor.Value
a{sas} 1 "xyz.openbmc_project.Hwmon-90dc5dd3857daeb224c11f832395c5c454995ef20ee9cda4c1747f544f1f8541.Hwmon1" 5 ...

root@romulus:~# busctl get-property xyz.openbmc_project.Hwmon-90dc5dd3...Hwmon1 \
    /xyz/openbmc_project/sensors/voltage/vbat xyz.openbmc_project.Sensor.Value Value Unit
d 1.8765
s "xyz.openbmc_project.Sensor.Value.Unit.Volts"
```

這是 D-Bus 規格裡沒有、OpenBMC 自己補上的一層，bmcweb 處理幾乎每個 Redfish 請求都會先問它。
同一台機器上也看得到前面講的其他元件：bus daemon 是 `dbus-broker`（以 `messagebus` 使用者執行），
mapper 本身是 `/usr/libexec/phosphor-objmgr/mapperx`。

拿到 service 之後，常用標準介面 `org.freedesktop.DBus.ObjectManager` 的 `GetManagedObjects`
一次撈回某個服務底下所有 object 的所有 property，省掉一個一個 `Get` 的來回。

### signal 串起來的資料流

以 entity-manager 加 dbus-sensors 的較新組合為例（上面 romulus 用的是較早的 phosphor-hwmon），各 daemon 之間沒有直接呼叫，全靠 signal：

1. **entity-manager** 依板子上偵測到的硬體，放出 `xyz.openbmc_project.Configuration.*` object，
   bus 廣播 `InterfacesAdded`。
2. **dbus-sensors** 訂閱這個 signal，看到設定就建立對應的感測器 object，定期更新 `Value`。
3. `Value` 變動時發出 `PropertiesChanged`，**phosphor-pid-control** 訂閱它來調風扇轉速，
   **phosphor-sel-logger** 訂閱越限事件寫成 SEL（較早的分工，新平台不一定如此，見下面的實測）。

加一顆新感測器時，只要 entity-manager 的設定有它，下游自動跟上，不用改任何一個 daemon。
細節見 [Entity Manager](../BMC/entity_manager.md) 與 [Sensor Porting](../BMC/sensor_porting.md)。

### 用 busctl monitor 實際看一次

romulus 沒有 entity-manager，所以這段改用 QEMU 的 `bletchley-bmc` machine（Meta 的平台，
用 entity-manager 加 dbus-sensors），image 同樣取自 OpenBMC CI 2026-12-19 的 build：

```bash
# CI 產出的 static.mtd 只有約 59 MB，QEMU 要求和 128 MB flash 一樣大，先補零
truncate -s 128M obmc-phosphor-image-bletchley.static.mtd
qemu-system-arm -m 512 -M bletchley-bmc -nographic \
  -drive file=obmc-phosphor-image-bletchley.static.mtd,format=raw,if=mtd \
  -net nic -net user,hostfwd=:127.0.0.1:2223-:22,hostname=qemu
```

開機後 entity-manager 依板子設定，在 `.../Bletchley_Front_Panel_Board/FRONT_PANEL_TEMP` 放出一顆
SI7020 溫溼度感測器的設定（I2C bus 10、位址 0x40），還有四組門檻值：

```console
root@bletchley:~# busctl introspect xyz.openbmc_project.EntityManager \
    /xyz/openbmc_project/inventory/system/board/Bletchley_Front_Panel_Board/FRONT_PANEL_TEMP
NAME                                                 TYPE      SIGNATURE RESULT/VALUE          FLAGS
xyz.openbmc_project.Configuration.SI7020             interface -         -                     -
.Address                                             property  t         64                    emits-change
.Bus                                                 property  t         10                    emits-change
.Name                                                property  s         "FRONT_PANEL_TEMP"    emits-change
.Type                                                property  s         "SI7020"              emits-change
xyz.openbmc_project.Configuration.SI7020.Thresholds0 interface -         -                     -
.Name                                                property  s         "upper critical"      emits-change writable
.Value                                               property  d         40                    emits-change writable
...
```

**實驗：改一個門檻值，看誰有反應。** 一邊用 `busctl monitor` 監聽 entity-manager，
一邊把 upper critical 從 40 改成 41：

```bash
busctl monitor xyz.openbmc_project.EntityManager > /tmp/th.txt &
busctl set-property xyz.openbmc_project.EntityManager \
  /xyz/openbmc_project/inventory/system/board/Bletchley_Front_Panel_Board/FRONT_PANEL_TEMP \
  xyz.openbmc_project.Configuration.SI7020.Thresholds0 Value d 41
```

當時各服務的 unique name 是：entity-manager `:1.537`、HwmonTempSensor `:1.545`、
ObjectMapper `:1.12`，下指令的 busctl 是 `:1.790`。整理後的訊息順序：

| 時間 | 訊息 | 說明 |
|---|---|---|
| 26.296 | `:1.790` → entity-manager，`method_call Set` | busctl 寫入 `Thresholds0.Value = 41` |
| 26.318 | entity-manager 發出 `signal PropertiesChanged` | 廣播「這個 object 的屬性變了」，沒有指定收件人 |
| 26.327 | entity-manager → `:1.790`，`method_return` | 回覆 busctl 寫入成功 |
| 27.350 | mapper → `:1.545`，`method_return a{sa{sas}}` | HwmonTempSensor 問 mapper 現在有哪些設定 object |
| 27.361 | `:1.545` → entity-manager，`method_call GetAll` ×5 | HwmonTempSensor 把 SI7020 和四組門檻一一重讀 |

其中 signal 的內容：

```text
‣ Type=signal  Sender=:1.537  Path=.../FRONT_PANEL_TEMP  Interface=org.freedesktop.DBus.Properties  Member=PropertiesChanged
  MESSAGE "sa{sv}as" {
          STRING "xyz.openbmc_project.Configuration.SI7020.Thresholds0";
          ARRAY "{sv}" {
                  DICT_ENTRY "sv" {
                          STRING "Value";
                          VARIANT "d" {
                                  DOUBLE 41;
                          };
                  };
          };
          ARRAY "s" {
          };
  };
```

幾個值得注意的地方：

- **entity-manager 不知道誰在聽。** 它只發了一個 signal，HwmonTempSensor 會收到，
  是因為它事先向 bus 登記了 match rule。這就是前面說的解耦。
- **收到 signal 後是「回頭重讀」，不是直接用 signal 帶來的值。** HwmonTempSensor 先問 mapper、
  再對每個 interface 呼叫 `GetAll`。signal 只當成「設定變了」的通知。
- **中間隔了約 1 秒。** dbus-sensors 收到設定變動後會先等一下，把連續的變動合併成一次處理，
  免得 entity-manager 一口氣放出幾十個 object 時重建幾十次。

在 QEMU 裡這條鏈停在第 2 步：QEMU 的 bletchley 模型在 bus 10 的 0x40 沒有放這顆晶片，
所以 HwmonTempSensor 讀完設定也建不出感測器，`/xyz/openbmc_project/sensors` 底下沒有 `FRONT_PANEL_TEMP`。
設定有了、訂閱者也反應了，缺的是硬體。真機上沒看到某顆感測器時，可以照這個順序一段一段查。

**另一個觀察：重啟 entity-manager。** 一邊監聽 `NameOwnerChanged` 與 `InterfacesAdded`，
一邊 `systemctl restart xyz.openbmc_project.EntityManager`：

| 時間 | 事件 |
|---|---|
| 46.92–46.97 | ADCSensor、FanSensor、HwmonTempSensor、PSUSensor 的名字**全部被釋放** |
| 47.21 | EntityManager 的名字被釋放 |
| 47.92 | 新的 entity-manager 拿到名字（`:1.537`） |
| 48.89–49.14 | 四支 dbus-sensors daemon 重新拿到名字 |
| 59.00–59.15 | entity-manager 開始放出 `InterfacesAdded`：Front Panel Board、SI7020 設定、四組門檻 |

dbus-sensors 跟著一起重啟，**不是 signal 造成的**，是 systemd 的依賴：

```console
root@bletchley:~# systemctl cat xyz.openbmc_project.hwmontempsensor.service | grep -E 'Requires|After|Type|BusName'
Requires=xyz.openbmc_project.EntityManager.service
After=xyz.openbmc_project.EntityManager.service
Type=dbus
BusName=xyz.openbmc_project.HwmonTempSensor
```

`Requires=` 讓 entity-manager 停止時連帶停掉它。另外，entity-manager 拿到名字後約 11 秒才放出設定，
這段時間在做 probe（依條件判斷哪些板子存在）。這裡 front panel 的 probe 條件是
`Inventory.Decorator.Asset` 的 `Model` 等於 `Bletchley_FPB_SI7021`，由 settings 服務提供的
`/xyz/openbmc_project/inventory/system/chassis0/frontpanel` 滿足。

**monitor 的雜訊。** 在這台 bletchley 上被動監聽 20 秒，會看到 63 條「連上就斷」的短命連線，
絕大多數是 `Hello` → 一次 `Get` 查 `presence_sled1`～`presence_sled6` → 斷線。
這是平台腳本每次呼叫 `busctl get-property` 留下的痕跡，每次呼叫都是一條新連線。
在 monitor 裡找東西時，先用 `--match` 把範圍縮小，不然會被這類訊息淹沒。

### pid-control 怎麼訂閱感測器

資料流的第 3 步是 **phosphor-pid-control**（執行檔叫 `swampd`）訂閱感測器的 `PropertiesChanged` 來調風扇。
同一台 bletchley 上，swampd 開機後只印了一行就停住：

```console
root@bletchley:~# journalctl -u phosphor-pid-control
swampd[1191]: No fan zones, application pausing until new configuration
```

它的 PID 設定寫在 entity-manager 的 `bletchley_chassis.json`，probe 條件是
`FOUND('Bletchley Baseboard')`。QEMU 裡 baseboard 沒被認出來，這份設定就不會放上 D-Bus，
swampd 也就沒有 zone 可跑。QEMU 的模型也沒有風扇轉速與 PWM 控制器可以讀寫。

所以這裡改用 swampd 的 `-c` 選項直接餵 JSON 設定，繞過 entity-manager：

- **溫度輸入**：`Virtual_Inlet_Temp`。它的計算來源在 QEMU 裡不存在，值停在 `nan`，
  但 `Value` 可寫，而且寫進去的值不會被蓋掉，正好當成可以手動調整的溫度。
- **風扇**：讀寫 `/tmp` 底下的兩個普通檔案冒充 sysfs。swampd 用路徑裡有沒有 `/sys/` 判斷讀寫方式，
  所以路徑取名 `/tmp/fake/sys/...`。
- **控制邏輯**：照搬 bletchley 原本的 `inlet_temp` Stepwise 表（例如 24 °C → 37%、33 °C → 48%、
  39 °C → 60%），風扇 PID 只用前饋（`feedFwdGainCoeff` 1.0），讓 zone 的 setpoint 直接變成 PWM 百分比。

```json
{
  "sensors": [
    {"name": "fan0", "type": "fan",
     "readPath": "/tmp/fake/sys/fan0_input", "writePath": "/tmp/fake/sys/pwm1",
     "min": 0, "max": 255},
    {"name": "inlet", "type": "temp",
     "readPath": "/xyz/openbmc_project/sensors/temperature/Virtual_Inlet_Temp",
     "writePath": "", "ignoreDbusMinMax": true, "timeout": 0}
  ],
  "zones": [{"id": 0, "minThermalOutput": 15.0, "failsafePercent": 60.0, "pids": [
    {"name": "fan", "type": "fan", "inputs": ["fan0"], "setpoint": 0.0,
     "pid": {"samplePeriod": 0.1, "feedFwdGainCoeff": 1.0, "outLim_min": 0.0, "outLim_max": 100.0, "...": "其餘係數皆為 0"}},
    {"name": "inlet_temp", "type": "stepwise", "inputs": ["inlet"], "setpoint": 0.0,
     "pid": {"isCeiling": false, "reading": {"0": 15, "...": "...", "16": 40},
             "output": {"0": 27, "...": "...", "16": 80}}}
  ]}]
}
```

（上面省略了重複的係數與表格內容；`"..."` 不是合法設定。）

停掉原本的服務，一邊監聽、一邊啟動 swampd，再用 `busctl set-property` 改溫度：

```bash
systemctl stop phosphor-pid-control
P=/xyz/openbmc_project/sensors/temperature/Virtual_Inlet_Temp
busctl monitor --match "type=method_call,destination=org.freedesktop.DBus,member=AddMatch" \
               --match "type=method_call,path=$P" --match "type=signal,path=$P" > /tmp/pidmon.txt &
swampd -c /tmp/pid.json -l /tmp/pidlog &
busctl set-property xyz.openbmc_project.VirtualSensor $P xyz.openbmc_project.Sensor.Value Value d 33
```

**結果：假風扇的 PWM 跟著溫度走。**

| 寫入溫度 | Stepwise 查到 | 寫進 `pwm1`（0–255） |
|---|---|---|
| 25 °C | 37% | 94 |
| 33 °C | 48% | 122 |
| 39.5 °C | 60% | 153 |
| 20 °C | 30% | 76 |

**monitor 看到的訊息順序。** swampd 這次的連線之一是 `:1.797`，virtual-sensor 是 `:1.151`：

| 時間 | 訊息 | 說明 |
|---|---|---|
| 36.621 | `:1.797` → bus，`AddMatch` | 登記訂閱規則，內容見下 |
| 36.622 | `:1.797` → virtual-sensor，`GetAll Sensor.Value` | **只在啟動時**主動讀一次初值 |
| 36.627–36.633 | `:1.797` → virtual-sensor，`Get Availability`、`GetAll Threshold.Critical` | 順便讀可用狀態與門檻 |
| 42.599 | busctl → virtual-sensor，`Set Value = 33` | 手動改溫度 |
| 42.606 | virtual-sensor 發出 `PropertiesChanged`（`Value` = 33） | bus 依 match rule 轉給 swampd |
| 42.860 | （swampd 自己的 log）setpoint 37 → 48 | 下一個控制週期就用上新值 |
| 46.725 | `PropertiesChanged`（`Value` = 39.5） | |
| 46.860 | （swampd 的 log）setpoint 48 → 60 | |

swampd 登記的 match rule：

```text
type='signal',path_namespace='/xyz/openbmc_project/sensors/temperature/Virtual_Inlet_Temp',member='PropertiesChanged',interface='org.freedesktop.DBus.Properties',arg0namespace='xyz.openbmc_project',
```

這就是前面「signal 與訂閱」一節講的 match rule 的真實樣子：限定 path、只要 `PropertiesChanged`、
`arg0namespace` 篩第一個參數（變動的 interface 名稱）要在 `xyz.openbmc_project` 底下。

幾個觀察：

- **啟動後 swampd 再也沒有主動 `Get` 過溫度。** 後面每次溫度變化都只有 signal，而它的 log 照樣跟上新值。
  官方文件把這種感測器叫 **passive dbus sensor**：用監聽屬性變動取得數值，不主動輪詢。
  它的 zone log 每 0.1 秒記一筆，如果每個週期都用 method call 讀每顆感測器，bus 上的流量會大很多。
- **從 signal 到 setpoint 改變約 0.13–0.25 秒**，就是等到下一個控制週期。
- **一支行程可以有多條連線。** `busctl list` 裡 swampd 佔了 `:1.795`～`:1.798` 四個 unique name，
  另外還擁有 `xyz.openbmc_project.State.FanCtrl` 等 well-known name。match rule 是綁在連線上的，
  所以監聽時看到的 sender 是其中某一條。
- **踩到的坑：`timeout`。** 第一次跑時溫度感測器沒寫 `timeout`，swampd 反覆印出
  `The sensor is missing: Sensor timeout`，zone 一直掉進 failsafe，PWM 卡在 60%（153）。
  官方文件寫非風扇感測器的 `timeout` 預設是 0（不檢查），實測卻會逾時；明確寫 `"timeout": 0` 才正常。
  用 JSON 設定 swampd 時，溫度感測器的 `timeout` 最好明確寫出來。

### sel-logger 怎麼寫 SEL

資料流第 3 步的另一半是 **phosphor-sel-logger**：訂閱事件，寫成 IPMI 的 SEL（System Event Log）。
同一台 bletchley 上實測，發現它的行為跟上面那張圖畫的不太一樣。

**它訂閱什麼，要看 build 選項。** sel-logger 的每種事件監聽都是 build 時的開關
（`log-threshold`、`log-pulse`、`log-watchdog`、`log-alarm`…），另有 `send-to-logger`
決定紀錄送去 phosphor-logging 還是寫進 journal。從執行檔裡找得到的 match rule 只有兩條：

```console
root@bletchley:~# strings /usr/bin/sel-logger | grep "type='signal'"
type='signal',interface='org.freedesktop.DBus.Properties',member='PropertiesChanged',arg0namespace='xyz.openbmc_project.State.Host'
type='signal',interface='xyz.openbmc_project.Watchdog',member='Timeout'
```

也就是 Host 開關機狀態與 watchdog 逾時，**沒有門檻越限**。實際把 `Virtual_Inlet_Temp` 的
`CriticalAlarmHigh` 設成 true，monitor 只看到 virtual-sensor 發出的 `PropertiesChanged`，
sel-logger 完全沒有動作。原因在上游：meta-facebook 在 2026-10-14 的 commit e072b78e17
把 `log-threshold` 拿掉了，理由是門檻事件改由感測器服務自己產生。所以「sel-logger 負責記越限」
是較早的分工，新平台不一定如此。下一節實際看 dbus-sensors 越限時發了什麼。

**實驗：改 Host 狀態。** 一邊監聽，一邊把 host1 的 `CurrentHostState` 改成 Running，再改回 Off：

```bash
busctl set-property xyz.openbmc_project.State.Host1 /xyz/openbmc_project/state/host1 \
  xyz.openbmc_project.State.Host CurrentHostState s xyz.openbmc_project.State.Host.HostState.Running
```

當時的 unique name：phosphor-host-state-manager `:1.183`、sel-logger `:1.16`、
phosphor-logging `:1.17`、ipmid `:1.149`。

| 時間 | 訊息 | 說明 |
|---|---|---|
| 35.035 | busctl → Host1，`Set CurrentHostState` | 手動改狀態 |
| 35.054 | `:1.183` 發出 `PropertiesChanged` | 符合 sel-logger 的 match rule（`arg0namespace='xyz.openbmc_project.State.Host'`） |
| 35.062 | `:1.16` → phosphor-logging，`Create` | sel-logger 寫一筆紀錄 |
| 35.132 | `:1.17` 發出 `InterfacesAdded`（`/xyz/openbmc_project/logging/entry/68`） | 新紀錄出現在 D-Bus 上 |
| 35.149–35.177 | `:1.149` → mapper `GetObject`、→ phosphor-logging `Get Associations`、`GetAll Logging.Entry` | ipmid 收到 `InterfacesAdded`，回頭讀這筆紀錄 |

sel-logger 送出的 `Create`：

```text
‣ Type=method_call  Sender=:1.16  Destination=xyz.openbmc_project.Logging  Path=/xyz/openbmc_project/logging  Interface=xyz.openbmc_project.Logging.Create  Member=Create
  MESSAGE "ssa{ss}" {
          STRING "Host1 state is on";
          STRING "xyz.openbmc_project.Logging.Entry.Level.Informational";
          ARRAY "{ss}" {
                  DICT_ENTRY "ss" {
                          STRING "HOST_PATH";
                          STRING "/xyz/openbmc_project/state/host1";
                  };
          };
  };
```

這裡串了兩段 signal：Host 狀態的 `PropertiesChanged` 觸發 sel-logger，
phosphor-logging 的 `InterfacesAdded` 再觸發 ipmid。中間那一步是普通的 method call。

**sel-logger 也可以被直接呼叫。** 它在 D-Bus 上提供 `xyz.openbmc_project.Logging.IPMI` 介面，
其他服務要記 SEL 時呼叫 `IpmiSelAdd`，參數是訊息、感測器路徑、事件資料、assert 方向、generator ID：

```console
root@bletchley:~# busctl call xyz.openbmc_project.Logging.IPMI /xyz/openbmc_project/Logging/IPMI \
    xyz.openbmc_project.Logging.IPMI IpmiSelAdd ssaybq \
    "Inlet temp upper critical going high" \
    /xyz/openbmc_project/sensors/temperature/Virtual_Inlet_Temp 3 0x09 0x2d 0x28 true 0x20
q 0
```

sel-logger 把它轉成一筆 Critical 等級的紀錄，SEL 欄位放在 `AdditionalData`：

```console
root@bletchley:~# busctl get-property xyz.openbmc_project.Logging /xyz/openbmc_project/logging/entry/70 \
    xyz.openbmc_project.Logging.Entry AdditionalData
a{ss} 5 "EVENT_DIR" "1" "GENERATOR_ID" "32" "RECORD_TYPE" "2" "SENSOR_DATA" "092D28" "SENSOR_PATH" "/xyz/openbmc_project/sensors/temperature/Virtual_Inlet_Temp"
```

**但用 IPMI 查 SEL 是空的。** ipmid 同樣在 D-Bus 上提供 `xyz.openbmc_project.Ipmi.Server.execute`，
可以不經網路直接送 IPMI 指令。送 Get SEL Info（NetFn Storage `0x0a`、Cmd `0x40`）：

```console
root@bletchley:~# busctl call xyz.openbmc_project.Ipmi.Host /xyz/openbmc_project/Ipmi \
    xyz.openbmc_project.Ipmi.Server execute yyyaya{sv} 0x0a 0 0x40 0 0
(yyyyay) 11 0 64 0 14 81 0 0 255 255 255 255 255 255 255 255 255 255 2
```

回應依序是 NetFn（`0x0b`）、LUN、Cmd、completion code `0`，接著 14 bytes 資料：
SEL 版本 `0x51`、**筆數 `0 0`**。phosphor-logging 裡明明有紀錄，IPMI 卻看到零筆。

原因是 bletchley 的 ipmid 載入了 Meta 的 OEM 指令庫（`/usr/lib/ipmid-providers/libzfboemcmds.so`），
它的 SEL 存在自己的 `/var/log/fbSelRaw.json`，內容是 `{}`。也就是說，
**「寫進 phosphor-logging」和「出現在 IPMI SEL」是兩件事**，中間怎麼接要看平台的 ipmid 實作。
這台的 Redfish 也沒有開 EventLog，所以這些紀錄目前只看得到 D-Bus 上的 `logging/entry/*`。

除錯時的教訓：事件「沒出現在 SEL」可能斷在三個地方——產生端沒發 signal、
sel-logger 沒訂閱那種事件（build 選項）、或 ipmid 不從 phosphor-logging 讀 SEL。
用 `busctl monitor` 可以直接看出斷在哪一段。

### phosphor-logging 怎麼存一筆事件

sel-logger 最後是呼叫 phosphor-logging 的 `Create` 寫進去。直接對 phosphor-logging 做一輪
「建立 → 標記已解決 → 重啟服務 → 刪除」，看一筆事件在 D-Bus 上的一生。

phosphor-logging（`phosphor-log-manager`，名字 `xyz.openbmc_project.Logging`）在
`/xyz/openbmc_project/logging` 提供：

```text
xyz.openbmc_project.Logging.Create        .Create               ssa{ss}        o
                                          .CreateWithFFDCFiles  ssa{ss}a(syyh) o
xyz.openbmc_project.Collection.DeleteAll  .DeleteAll            -              -
org.freedesktop.DBus.ObjectManager        .GetManagedObjects / InterfacesAdded / InterfacesRemoved
```

`Create` 的參數是訊息、嚴重度、`AdditionalData` 字典，回傳新紀錄的 object path。
另外有 `/xyz/openbmc_project/logging/internal/manager` 的 `Commit`，是舊式 elog 先把資料寫進 journal、
再請 phosphor-logging 去撈的路徑，這裡沒有實測。

**建立：帶一個 callout。** `AdditionalData` 裡的 `CALLOUT_INVENTORY_PATH` 有特別意義，
表示「這個錯誤要怪這個硬體」：

```console
root@bletchley:~# busctl call xyz.openbmc_project.Logging /xyz/openbmc_project/logging \
    xyz.openbmc_project.Logging.Create Create ssa{ss} \
    "QEMU test: front panel temperature sensor fault" \
    xyz.openbmc_project.Logging.Entry.Level.Error 2 \
    CALLOUT_INVENTORY_PATH /xyz/openbmc_project/inventory/system/board/Bletchley_Front_Panel_Board \
    TEST_NOTE "made with busctl"
o "/xyz/openbmc_project/logging/entry/167"
```

監聽 phosphor-logging（`:1.16`）與 mapper（`:1.13`）：

| 時間 | 訊息 | 說明 |
|---|---|---|
| 55.403 | logging → bus，`GetConnectionUnixUser` | 查呼叫者是誰 |
| 55.465 | logging 發出 `InterfacesAdded`（`entry/167`） | 新紀錄出現 |
| 55.501 | logging → Settings，`Get QuiesceOnHwError` | 讀「硬體錯誤時是否讓 host 停下」的設定，這台是 `false` |
| 55.515 | mapper 發出 `InterfacesAdded`（`.../Bletchley_Front_Panel_Board/fault`） | association 的一端 |
| 55.524 | mapper 發出 `InterfacesAdded`（`.../entry/167/callout`） | association 的另一端 |

紀錄本身多了一個 `Associations` 屬性：

```text
.Associations  property  a(sss)  1 "callout" "fault" "/xyz/openbmc_project/inventory/system/board/Bletchley_Front_Panel_Board"
```

跟後面 bmcweb 那節會看到的 `chassis`／`all_sensors` 是同一套機制：mapper 看到這個屬性，在兩邊各建一個
association 物件，所以從哪一端都查得到另一端：

```console
root@bletchley:~# busctl get-property xyz.openbmc_project.ObjectMapper \
    /xyz/openbmc_project/logging/entry/167/callout xyz.openbmc_project.Association endpoints
as 1 "/xyz/openbmc_project/inventory/system/board/Bletchley_Front_Panel_Board"
root@bletchley:~# busctl get-property xyz.openbmc_project.ObjectMapper \
    /xyz/openbmc_project/inventory/system/board/Bletchley_Front_Panel_Board/fault xyz.openbmc_project.Association endpoints
as 1 "/xyz/openbmc_project/logging/entry/167"
```

想知道「這塊板子現在有沒有被哪筆錯誤點名」，讀它的 `fault` 就好，不用翻全部紀錄。
sel-logger 那節 ipmid 收到新紀錄時，第一件事就是讀 `Associations`。

**存在哪裡。** 每筆紀錄同時寫成一個 JSON 檔，`/var` 是 overlay 到可寫分區上的，所以重開機還在：

```console
root@bletchley:~# cat /var/lib/phosphor-logging/errors-json/167.json
{
    "additionalData": {
        "CALLOUT_INVENTORY_PATH": "/xyz/openbmc_project/inventory/system/board/Bletchley_Front_Panel_Board",
        "TEST_NOTE": "made with busctl"
    },
    "associations": [
        ["callout", "fault", "/xyz/openbmc_project/inventory/system/board/Bletchley_Front_Panel_Board"]
    ],
    "id": 167,
    "message": "QEMU test: front panel temperature sensor fault",
    "resolved": false,
    "severity": 3,
    "timestamp": 1797738355414,
    ...
}
```

D-Bus 上的 `Severity` 是字串 `...Level.Error`，檔案裡存成數字 3（syslog 的 error 等級）。
紀錄的 `Common.FilePath.Path` 屬性寫的是 `/var/lib/phosphor-logging/errors/167`，
但那個目錄是空的，實際內容在 `errors-json/`。

**標記已解決。** `Resolved` 可寫：

```bash
busctl set-property xyz.openbmc_project.Logging /xyz/openbmc_project/logging/entry/167 \
  xyz.openbmc_project.Logging.Entry Resolved b true
```

phosphor-logging 依序發出三個 `PropertiesChanged`：

1. `Association.Definitions.Associations` → 空陣列
2. `Logging.Entry.Resolved` → true
3. `Logging.Entry.UpdateTimestamp` → 新時間

第 1 個是重點：**解決一筆錯誤時，它的 callout association 會被清掉**，mapper 隨之移除板子的 `fault`
物件（之後再查會回 `Unknown object`）。「這塊板子有沒有故障」因此只反映未解決的錯誤。JSON 檔也同步更新
（`"resolved": true`、`"associations": []`）。

**重啟服務。** `systemctl restart xyz.openbmc_project.Logging.service` 之後，phosphor-logging 換了一條新連線
（`:1.483`），`entry/167` 從 JSON 檔讀回來，`Message`、`Severity`、`Resolved` 都和重啟前相同。
D-Bus 上的物件只是記憶體裡的呈現，檔案才是本體。

**刪除。** 呼叫紀錄自己的 `xyz.openbmc_project.Object.Delete.Delete`：

```text
‣ Type=signal  Sender=:1.483  Path=/xyz/openbmc_project/logging  Interface=org.freedesktop.DBus.ObjectManager  Member=InterfacesRemoved
  OBJECT_PATH "/xyz/openbmc_project/logging/entry/167";
  STRING "org.freedesktop.DBus.Peer";
  STRING "org.freedesktop.DBus.Introspectable";
  STRING "org.freedesktop.DBus.Properties";
  STRING "xyz.openbmc_project.Logging.Entry";
  STRING "xyz.openbmc_project.Object.Delete";
  STRING "xyz.openbmc_project.Association.Definitions";
  STRING "xyz.openbmc_project.Software.Version";
  STRING "xyz.openbmc_project.Common.FilePath";
```

`167.json` 同時被刪掉。`InterfacesRemoved` 列出這個物件原本的所有 interface，
訂閱者看到就知道該把這筆拿掉。

### dbus-sensors 怎麼產生門檻事件

sel-logger 那節的 commit 說門檻事件「改由感測器服務自己產生」。實際看 dbus-sensors 越限時在 bus 上發了什麼。

**先讓 dbus-sensors 有一顆真的感測器。** QEMU 的 bletchley 模型在每條 I2C bus 上放了 TMP421 溫度晶片，
但 entity-manager 的設定沒用到它們。entity-manager 除了唯讀的 `/usr/share/entity-manager/configurations`，
也會讀 `/etc/entity-manager/configurations`（`/etc` 是可寫的 overlay），所以放一份測試設定進去：

```json
{
    "Exposes": [
        {
            "Address": "0x4f",
            "Bus": 10,
            "Name": "FP_TMP421_LOCAL",
            "PowerState": "Always",
            "Thresholds": [
                {"Direction": "greater than", "Name": "upper critical", "Severity": 1, "Value": 40},
                {"Direction": "greater than", "Name": "upper non critical", "Severity": 0, "Value": 35}
            ],
            "Type": "TMP421"
        }
    ],
    "Name": "QEMU Test Board",
    "Probe": "TRUE",
    "Type": "Board"
}
```

重啟 entity-manager 後，HwmonTempSensor 建出 `/xyz/openbmc_project/sensors/temperature/FP_TMP421_LOCAL`，
帶 `Threshold.Critical`（40）與 `Threshold.Warning`（35）兩個 interface。跟前面的 virtual-sensor 不同，
這裡的 `CriticalAlarmHigh` 等 alarm 屬性**不可寫**，只能讓讀值真的越限。

**從 QEMU 外面改溫度。** QEMU 啟動時加 `-qmp unix:qmp.sock,server,nowait`，就能用 QMP 的 `qom-set`
改晶片模型的屬性。TMP421 的 `temperature0` 單位是千分之一度：

```json
{"execute": "qom-set", "arguments": {"path": "/machine/unattached/device[41]", "property": "temperature0", "value": 42000}}
```

（`device[41]` 是哪一顆，是先對每顆 TMP421 設不同溫度、再對照 BMC 裡 `/sys/class/hwmon/*/temp1_input`
找出來的。）依序設成 37 °C、42 °C、25 °C，HwmonTempSensor 每 0.5 秒讀一次，發出的訊息
（`:1.601` 是 HwmonTempSensor，時間是 BMC 的時鐘）：

| 時間 | 訊息 | 說明 |
|---|---|---|
| 32.926 | `PropertiesChanged` `Sensor.Value` → 36.938 | 讀到新值（TMP421 解析度 1/16 °C） |
| 32.933 | `PropertiesChanged` `Threshold.Warning` → `WarningAlarmHigh` true | 越過 35 |
| 32.933 | **`ThresholdAsserted`**（interface `Threshold.Warning`） | dbus-sensors 自己的 signal |
| 38.973 | `PropertiesChanged` `Sensor.Value` → 41.938 | |
| 38.977 | `PropertiesChanged` `CriticalAlarmHigh` true，接著 `ThresholdAsserted`（`Threshold.Critical`） | 越過 40 |
| 53.949–53.950 | `Value` → 25 附近，`CriticalAlarmHigh`、`WarningAlarmHigh` 各自變回 false，各發一次 `ThresholdAsserted` | 解除也用同一個 signal，靠參數分辨 |

`ThresholdAsserted` 的內容：

```text
‣ Type=signal  Sender=:1.601  Path=/xyz/openbmc_project/sensors/temperature/FP_TMP421_LOCAL  Interface=xyz.openbmc_project.Sensor.Threshold.Critical  Member=ThresholdAsserted
  MESSAGE "sssbd" {
          STRING "FP_TMP421_LOCAL";
          STRING "xyz.openbmc_project.Sensor.Threshold.Critical";
          STRING "CriticalAlarmHigh";
          BOOLEAN true;
          DOUBLE 41.938;
  };
```

參數依序是感測器名稱、threshold interface、alarm 屬性名、assert 或 deassert、觸發時的讀值。
對照 dbus-sensors 原始碼的 `assertThresholds()`：先 `set_property` 改 alarm 屬性（所以會有
`PropertiesChanged`），改成功才另外送一個 `ThresholdAsserted`。同一個事件發兩種 signal，
是因為 `PropertiesChanged` 只說「現在的狀態」，`ThresholdAsserted` 多帶了**觸發當下的讀值**，
適合拿來寫事件紀錄。

**誰在聽 `ThresholdAsserted`？** 上游 sel-logger 的門檻監聽訂的正是它
（`type='signal', member='ThresholdAsserted'`），所以在有開 `log-threshold` 的平台上，
資料流是「dbus-sensors 發 `ThresholdAsserted` → sel-logger 寫 SEL」。但這個 bletchley image 的
sel-logger 沒有這段，在 BMC 的 `/usr/bin`、`/usr/sbin`、`/usr/libexec`、`/usr/lib` 與 ipmid 外掛裡搜尋，含有 `ThresholdAsserted` 字串的只有四支
dbus-sensors daemon 自己。實驗前後 phosphor-logging 的紀錄數也都沒變。也就是說，**在這個 image 上，
越限只改變了 D-Bus 上的 alarm 屬性與 signal，沒有任何服務把它變成一筆事件紀錄**。
外部要知道越限，只能透過讀感測器的 alarm 狀態。

**journal 裡的 log 會「用完」。** dbus-sensors 越限時會寫一行 INFO：

```text
hwmontempsensor[4290]: Sensor name: FP_TMP421_LOCAL, high threshold: 35.000000, assert value: 36.938000, raw data: nan
```

37 °C 時這行每 0.5 秒出現一次，出現 9 次後就停了；之後 42 °C 越過 critical 時一行都沒有。
原因在原始碼：計數器 `cHiTrue` 是整個行程共用的 `static`，`assertLogCount` 是 10，
`++cHiTrue < 10` 才印。所以**每個 daemon 從啟動到現在只會印前 9 次越限**，之後的越限在 journal 裡完全看不到。
拿 journal 判斷「有沒有越限過」不可靠，要看 alarm 屬性或用 `busctl monitor` 抓 `ThresholdAsserted`。

### bmcweb 怎麼把感測器變成 Redfish

最後看資料流的出口：Redfish 用戶端讀感測器時，bmcweb 在 D-Bus 上做了什麼。
沿用上一節的 TMP421 測試感測器（QEMU 溫度設 30 °C），在 BMC 上直接 `curl` 本機的 bmcweb，
同時監聽 bmcweb 那條連線（`:1.36`）收發的訊息：

```bash
busctl monitor --match "sender=:1.36" --match "destination=:1.36" > /tmp/bw.txt &
curl -sk -u root:0penBmc \
  https://localhost/redfish/v1/Chassis/QEMU_Test_Board/Sensors/temperature_FP_TMP421_LOCAL
```

```json
{
  "@odata.id": "/redfish/v1/Chassis/QEMU_Test_Board/Sensors/temperature_FP_TMP421_LOCAL",
  "@odata.type": "#Sensor.v1_11_1.Sensor",
  "Id": "temperature_FP_TMP421_LOCAL",
  "Name": "FP TMP421 LOCAL",
  "Reading": 29.938000000000002,
  "ReadingRangeMax": 127.0,
  "ReadingRangeMin": -128.0,
  "ReadingType": "Temperature",
  "ReadingUnits": "Cel",
  "Status": {"Health": "OK", "State": "Enabled"},
  "Thresholds": {
    "LowerCaution": {"Reading": null},
    "LowerCritical": {"Reading": null},
    "UpperCaution": {"Reading": 35.0},
    "UpperCritical": {"Reading": 40.0}
  }
}
```

**單一感測器：三個呼叫。**

| 時間 | 呼叫 | 用途 |
|---|---|---|
| 28.374 | → `User.Manager`，`GetUserInfo("root")` | 檢查帳號狀態與權限（回 `priv-admin`、群組含 `redfish`） |
| 28.449 | → mapper，`GetObject(path, ["xyz.openbmc_project.Sensor.Value"])` | 問這個 path 由哪個服務提供，回 `xyz.openbmc_project.HwmonTempSensor` |
| 28.460 | → HwmonTempSensor，`GetAll("")` | interface 名稱給空字串，**一次拿回所有 interface 的所有屬性** |

整個請求在 D-Bus 上花了約 0.1 秒。前面說過「polkit 不用，權限檢查在入口」，第一個呼叫就是那個入口：
bmcweb 向 phosphor-user-manager 確認使用者，之後的 D-Bus 呼叫都是 bmcweb 以自己（root）的身分做的。

Redfish 欄位幾乎是 D-Bus 屬性的直接翻譯：

| Redfish | D-Bus |
|---|---|
| `Reading` | `Sensor.Value.Value` |
| `ReadingRangeMax`／`Min` | `Sensor.Value.MaxValue`／`MinValue` |
| `ReadingUnits` `Cel` | `Sensor.Value.Unit` = `...Unit.DegreesC` |
| `Thresholds.UpperCaution` | `Threshold.Warning.WarningHigh` |
| `Thresholds.UpperCritical` | `Threshold.Critical.CriticalHigh` |
| `Status.Health` | 由 alarm 屬性推出來，見下 |
| URL 裡的 `temperature_FP_TMP421_LOCAL` | object path 最後兩段 `temperature/FP_TMP421_LOCAL` |

**感測器集合：靠 association 找。** 讀 `/redfish/v1/Chassis/QEMU_Test_Board/Sensors` 時，呼叫變成：

1. mapper `GetSubTreePaths("/xyz/openbmc_project/inventory", 0, [Inventory.Item.Board, Inventory.Item.Chassis])`，
   找出所有可當 Redfish Chassis 的 inventory 物件。
2. 對 mapper 讀 `.../board/QEMU_Test_Board/all_sensors` 這個 object 的 `endpoints` 屬性，
   回傳 `["/xyz/openbmc_project/sensors/temperature/FP_TMP421_LOCAL"]`。

第 2 步的 object 不是誰手動建的。感測器自己有一個 `Associations` 屬性：

```text
.Associations  property  a(sss)  1 "chassis" "all_sensors" "/xyz/openbmc_project/inventory/system/board/QEMU_Test_Board"
```

意思是「我這端叫 `chassis`，對方那端叫 `all_sensors`，對方是 QEMU_Test_Board」。mapper 看到這個屬性，
就在對方路徑底下建出 `all_sensors` 物件，`endpoints` 列出所有指向它的感測器。
bmcweb 不用掃全部感測器再比對，問一次 association 就知道某個 chassis 有哪些感測器。

**越限時 Health 跟著變。** 用 QMP 把溫度拉到 42 °C 再讀一次：

```json
"Reading": 41.938,
"Status": {"Health": "Critical", "State": "Enabled"}
```

`Health` 是 bmcweb 讀 `CriticalAlarmHigh`／`WarningAlarmHigh` 等 alarm 屬性推出來的。
上一節說這個 image 上沒有服務把越限變成事件紀錄；Redfish 用戶端要知道越限，就是靠這裡主動讀到
`Health: Critical`。

**沒有快取。** 監聽期間連續 GET 同一顆感測器 3 次，bmcweb 送出的是 3 次 `GetUserInfo`、
3 次 `GetObject`、3 次 `GetAll`，每個請求都即時問一輪。在 QEMU 裡一次請求（含 TLS）約 0.35–0.55 秒。
跟 pid-control 正好相反：pid-control 每 0.1 秒要用一次值，所以訂閱 signal 被動接收；
bmcweb 只在有人問時才需要值，所以每次現問。同一顆感測器，兩種讀法都是合理的設計。

### ipmid 怎麼讀感測器

對照 bmcweb，看另一個對外入口 ipmid。同一台 bletchley、同一顆 TMP421 測試感測器。
這台沒開 IPMI over LAN，但 ipmid 在 D-Bus 上提供 `xyz.openbmc_project.Ipmi.Server.execute`，
可以用 busctl 直接送 IPMI 指令。參數 `yyyaya{sv}` 依序是 NetFn、LUN、Cmd、資料、選項；
回應 `(yyyyay)` 依序是回應 NetFn、LUN、Cmd、completion code、資料。

**先列 SDR。** IPMI 用戶端要讀感測器，得先從 SDR（Sensor Data Record）知道有哪些感測器、
各自的 sensor number。送 Get Device SDR Info（NetFn `0x04`、Cmd `0x20`）：

```console
root@bletchley:~# busctl call xyz.openbmc_project.Ipmi.Host /xyz/openbmc_project/Ipmi \
    xyz.openbmc_project.Ipmi.Server execute yyyaya{sv} 0x04 0 0x20 0 0
(yyyyay) 5 0 32 0 2 71 1
```

71 個感測器。用 Reserve Device SDR（`0x22`）拿 reservation ID，再用 Get Device SDR（`0x21`）
一筆一筆讀，從每筆 Full Sensor Record 解出 sensor number 與名稱：

| sensor number | 名稱 |
|---|---|
| 3 | BootProgress |
| 5 | OperatingSystemS（名稱欄位 16 bytes 截斷） |
| 18–87 | cpu0_core0 … cpu0_core23 |
| 92–164 | cpu1_core0 … cpu1 |
| 166–196 | dimm0 … dimm15 |
| 216 | DeratingFactor |

**裡面沒有 `FP_TMP421_LOCAL`，也沒有 `Virtual_Inlet_Temp` 或任何溫度感測器。**
bletchley 也沒有這些 CPU 核心和 DIMM。

**讀一個感測器時 ipmid 做了什麼。** 送 Get Sensor Reading（NetFn `0x04`、Cmd `0x2d`），
同時監聽 ipmid（`:1.147`）：

| sensor | IPMI 回應的資料 | ipmid 的 D-Bus 呼叫 |
|---|---|---|
| 3 | `0 32 0 0` | `GetConnectionUnixUser`，mapper `GetObject("/xyz/openbmc_project/state/host0", [State.Boot.Progress])` |
| 18 | `0 32 0 0` | 同上，path 換成 `.../motherboard/cpu0/core0`、interface `Inventory.Item` |
| 166 | `0 32 0 0` | 同上，path 換成 `.../motherboard/dimm0` |
| 216 | `0 64 0 0` | 同上，path `/xyz/openbmc_project/control/power_supply_attributes`，接著對 Settings 服務 `Get DeratingFactor` |

回應資料第二個 byte 是狀態：`32`（`0x20`）表示讀不到，`64`（`0x40`）表示正常掃描中。
前三個讀不到，是因為 mapper 根本找不到那些 path，例如：

```console
root@bletchley:~# busctl call xyz.openbmc_project.ObjectMapper /xyz/openbmc_project/object_mapper \
    xyz.openbmc_project.ObjectMapper GetObject sas /xyz/openbmc_project/state/host0 0
Call failed: The resource is not found.
```

bletchley 的 host 叫 `host1`～`host6`，沒有 `host0`。

**這張表是編譯時寫死的。** sensor number 對 D-Bus path 的對應來自 build 時的 YAML。
bletchley 沒有自己的版本，用的是 meta-phosphor 的預設範例
（`meta-phosphor/recipes-phosphor/ipmi/phosphor-ipmi-sensor-inventory/config.yaml`），開頭就是 sensor 3：

```yaml
0x03:
  entityID: 0x22
  entityInstance: 1
  sensorType: 0x0F
  path: /xyz/openbmc_project/state/host0
  sensorReadingType: 0x6F
  serviceInterface: org.freedesktop.DBus.Properties
  readingType: eventdata2
  interfaces:
    xyz.openbmc_project.State.Boot.Progress:
      BootProgress:
        ...
```

216（`0xd8`）也在同一份檔案，對到 `power_supply_attributes` 的 `DeratingFactor`。
bletchley 的 ipmid bbappend 裡寫著「bletchley doesn't have IPMI support」，這份預設表就沒有人換掉。

phosphor-ipmi-host 另有 `dynamic-sensors` 選項：開啟後 SDR 改成執行時依 D-Bus 上的感測器產生，
新感測器出現在 D-Bus 上就會進 SDR。meta-tyan、meta-ampere、gb200nvl 等平台有開，bletchley 沒開。

**和 bmcweb 對照：**

| | bmcweb（Redfish） | ipmid（IPMI，靜態表） |
|---|---|---|
| 感測器清單從哪來 | 執行時問 mapper 與 association | build 時的 YAML |
| 新感測器出現在 D-Bus 上 | 下一次請求就看得到 | 看不到，要改 YAML 重編 |
| 讀值時的 D-Bus 呼叫 | mapper `GetObject` → `GetAll("")` | mapper `GetObject` → `Get` 單一屬性 |
| 權限檢查 | 問 `User.Manager` 帳號狀態 | `GetConnectionUnixUser` 查呼叫端連線的 uid |

最後一列是前面「權限：兩層檢查」講的連線憑證的實際用法：用 busctl 從 D-Bus 送進來的指令，
ipmid 不認帳號密碼，而是問 bus「這條連線是哪個 uid」。

### 前面講的限制在 OpenBMC 也成立

「不適合大量資料」在 OpenBMC 一樣適用。例如韌體更新時，bmcweb 把上傳的 image 寫成檔案，
由軟體更新服務去處理那個檔案，D-Bus 上只交換版本與進度等狀態。

## 常見坑

| 症狀 | 原因 |
|---|---|
| `Unknown object '/org/.../foo.service'` | object path 的 `.` 要跳脫成 `_2e` |
| `The name is not activatable` | 名字打錯，或服務沒裝 service 檔；名字大小寫敏感 |
| SSH 進去跑 `busctl --user` 失敗 | 沒有 `DBUS_SESSION_BUS_ADDRESS`，或使用者的 `user@.service` 沒在跑 |
| `Access denied` 但對方明明在跑 | bus policy 沒開放送給這個名字，或需要 root |
| `Interactive authentication required` | polkit 要求認證，但呼叫端沒有可以跳密碼視窗的 agent |
| 自己寫的服務拿不到名字 | system bus 要在 `system.d/` 放 policy 允許 `own`，否則 bus 直接拒絕 |

## 參考

- OpenBMC 開發環境（下載 image、QEMU 開機）：https://github.com/openbmc/docs/blob/master/development/dev-environment.md
- phosphor-objmgr（ObjectMapper）：https://github.com/openbmc/phosphor-objmgr

- D-Bus Specification：https://dbus.freedesktop.org/doc/dbus-specification.html
- `man busctl`、`man dbus-daemon`、`man sd-bus`
- systemd 對 D-Bus 的說明（The new sd-bus API of systemd）：https://0pointer.net/blog/the-new-sd-bus-api-of-systemd.html
- dbus-broker：https://github.com/bus1/dbus-broker
- Varlink：https://varlink.org/
