---
title: BMC 名詞表
sidebar_label: BMC 名詞表
sidebar_position: 5
---

# BMC 名詞表

彙整知識庫中所有 BMC / OpenBMC 筆記出現過的名詞。BMC 文章都集中在 `BMC/` 資料夾，文章清單直接走側邊欄即可（這類不另做索引），本表用於**從名詞反查回原始筆記**。

---

## 一、OpenBMC 架構與建置

### 專案與發行版

| 名詞 | 說明 | 出處 |
|---|---|---|
| **BMC (Baseboard Management Controller)** | 主機板上獨立於 Host CPU 的管理控制器。通常是一顆 ARM SoC 跑嵌入式 Linux，即使 Host 關機仍持續運作 | [bootup](../BMC/bootup.md)、[openbmc_boot_flow](../BMC/openbmc_boot_flow.md) |
| **OpenBMC** | Linux Foundation 主導的開源 BMC 韌體專案，廣泛用於 ASPEED AST2500/AST2600、Nuvoton NPCM 等管理晶片 | [openbmc_boot_flow](../BMC/openbmc_boot_flow.md)、[openbmc](../BMC/openbmc.md) |
| **Canopy (Canopy OpenBMC)** | 建立在 OpenBMC upstream 之上的**企業級發行版**，由 BlindSpot Software GmbH 維護。類比關係：Linux Kernel → Ubuntu，OpenBMC → Canopy | [openbmc_canopybmc](../BMC/openbmc_canopybmc.md) |
| **upstream-first** | Canopy 的核心策略：每週 rebase OpenBMC 最新版本，而非長年維護分叉。好處是不脫節、bug 可回饋社群 | [openbmc_canopybmc](../BMC/openbmc_canopybmc.md) |
| **Hardware CI** | 每個 commit 都真的 build firmware、flash 到實體機（如 Coffee Lake + AST2600）開機並測 IPMI / Redfish / Sensor / GPIO，而不只跑 bitbake 與 unit test | [openbmc_canopybmc](../BMC/openbmc_canopybmc.md) |
| **LTS (Long Term Support)** | Canopy 的長期維護版本（如 2026.06、2028.06），提供 security patch 與 bug fix，不像 upstream 只是不斷往前 | [openbmc_canopybmc](../BMC/openbmc_canopybmc.md) |

### D-Bus

| 名詞 | 說明 | 出處 |
|---|---|---|
| **D-Bus** | OpenBMC 的**服務溝通核心**。所有服務（bmcweb、ipmid、entity-manager、sensor、logging）都掛在同一條 message bus 上互相取用資料 | [dbus](../BMC/dbus.md)、[Linux/dbus](../Linux/dbus.md)、[openbmc_boot_flow](../BMC/openbmc_boot_flow.md) |
| **dbus-broker / dbus-daemon** | 實際承載 message bus 的程式，協定相同可互換；OpenBMC 用 dbus-broker | [openbmc_boot_flow](../BMC/openbmc_boot_flow.md)、[Linux/dbus](../Linux/dbus.md) |
| **object / interface / property / signal** | D-Bus 的四個基本概念：物件路徑、介面、屬性、訊號 | [dbus](../BMC/dbus.md) |
| **service (bus name)** | 一支行程在 bus 上註冊的名字，代表「誰提供這些資料」。**四層定址**由外而內是 service → object path → interface → member | [dbus](../BMC/dbus.md) |
| **property / method / signal 的分工** | property 是可讀寫的狀態值；method 是可呼叫且會等回傳的函式；**signal 是主動廣播的事件通知**（如 `PropertiesChanged`、`InterfacesAdded`），OpenBMC 靠它讓元件彼此解耦 | [dbus](../BMC/dbus.md) |
| **type signature** | `busctl call` 的參數型別字串：`s` string、`b` bool、`i`/`u` int32/uint32、`d` double、`a` array、`v` variant | [dbus](../BMC/dbus.md) |
| **`busctl monitor`** | 即時印出某服務收發的所有訊息，適合觀察 signal 何時被發出 | [dbus](../BMC/dbus.md) |
| **sdbusplus** | OpenBMC 對 systemd `sd-bus` 的 C++ 封裝。搭配 phosphor-dbus-interfaces 的 YAML 自動產生 binding，daemon 繼承後只需實作行為 | [dbus](../BMC/dbus.md)、[openbmc](../BMC/openbmc.md) |
| **`busctl`** | 查詢／操作 D-Bus 的命令列工具 | [dbus](../BMC/dbus.md) |
| **`busctl tree`** | 列出某個 service 底下的物件樹（如 `busctl tree xyz.openbmc_project.HwmonTempSensor`） | [dbus](../BMC/dbus.md)、[openbmc_boot_flow](../BMC/openbmc_boot_flow.md) |
| **`busctl introspect`** | 檢視某物件提供哪些 interface / property / method | [dbus](../BMC/dbus.md) |
| **`busctl call` / `busctl get-property`** | 呼叫 method／讀取屬性值 | [dbus](../BMC/dbus.md)、[openbmc_boot_flow](../BMC/openbmc_boot_flow.md) |
| **phosphor-dbus-interfaces** | OpenBMC 標準 D-Bus 介面定義的集中處 | [openbmc](../BMC/openbmc.md)、[ai_bmc](../AI/ai_bmc.md) |
| **ObjectMapper** | `xyz.openbmc_project.ObjectMapper`：監聽 `NameOwnerChanged`／`InterfacesAdded` 並 Introspect 各服務，建出 path → service → interface 的索引；`GetSubTree`／`GetObject` 讓 bmcweb 等程式不用寫死 service 名字 | [Linux/dbus](../Linux/dbus.md) |
| **`xyz.openbmc_project.*`** | OpenBMC D-Bus 命名空間。**大小寫敏感**，AI 產生的 code 常拼錯 | [ai_bmc](../AI/ai_bmc.md) |

### 服務

| 名詞 | 說明 | 出處 |
|---|---|---|
| **bmcweb** | 實作 Redfish server 與 Web UI 的服務，把 D-Bus 上的資料對映成 Redfish 資源（HTTP/HTTPS）；單 process、asio 非同步、每個請求即時查 D-Bus 不快取 | [bmcweb](../BMC/bmcweb.md)、[redfish](../BMC/redfish.md)、[openbmc_boot_flow](../BMC/openbmc_boot_flow.md) |
| **`BMCWEB_ROUTE`** | bmcweb 註冊路由的巨集：綁 URL、HTTP 方法與 `.privileges(...)`；權限表由 DMTF Privilege Registry 自動產生 | [bmcweb](../BMC/bmcweb.md) |
| **X-Auth-Token** | Redfish session 認證：`POST /redfish/v1/SessionService/Sessions` 取得 token，之後放在標頭；bmcweb session 預設閒置 1800 秒逾時 | [bmcweb](../BMC/bmcweb.md) |
| **`priv-admin`／`priv-operator`／`priv-user`** | OpenBMC 使用者角色，bmcweb 對到 Redfish 的 Administrator／Operator／ReadOnly；密碼過期時只剩 ConfigureSelf，必須先改密碼 | [bmcweb](../BMC/bmcweb.md) |
| **`redfish` 群組** | bmcweb 的 PAM 設定要求本機帳號屬於這個群組才能登入 Redfish（LDAP 等遠端帳號跳過檢查） | [bmcweb](../BMC/bmcweb.md) |
| **entity-manager** | 「描述硬體並動態探測」的服務。用 JSON 描述一塊板子有哪些 sensor/fan/FRU/電源，開機時依偵測結果決定啟用哪些設定 | [entity_manager](../BMC/entity_manager.md) |
| **`Exposes`** | Entity Manager JSON 中描述「該板提供哪些 sensor/裝置」的欄位 | [entity_manager](../BMC/entity_manager.md) |
| **`Probe`** | Entity Manager 的探測條件，常用 FRU EEPROM 內容（如 `BOARD_PRODUCT_NAME`）以 regex 比對，命中才套用該設定。**`AND`／`OR` 沒有優先順序，嚴格從左到右**，混用時要加括號 | [entity_manager](../BMC/entity_manager.md) |
| **`xyz.openbmc_project.Configuration.*`** | 探測成功後 Entity Manager 放上 D-Bus 的設定物件，供 dbus-sensors、phosphor-pid-control 等訂閱 | [entity_manager](../BMC/entity_manager.md) |
| **dbus-sensors** | 訂閱 Entity Manager 設定、動態建立 sensor 的服務群；一類感測器一支 daemon，物件放在 `/xyz/openbmc_project/sensors/<種類>/<Name>` | [dbus-sensors](../BMC/dbus-sensors.md)、[entity_manager](../BMC/entity_manager.md)、[sensor_porting](../BMC/sensor_porting.md) |
| **`PowerState`（dbus-sensors）** | 感測器何時讀：`Always`（預設）、`On`、`BiosPost`、`ChassisOn`；條件不成立時標 `Available = false`，不算故障 | [dbus-sensors](../BMC/dbus-sensors.md) |
| **`Available` vs `Functional`** | Sensor 物件上兩個狀態：`Available` 是「現在該不該有讀值」，`Functional` 是「感測器有沒有壞」；連續 5 次讀取失敗才把 `Functional` 設成 false | [dbus-sensors](../BMC/dbus-sensors.md) |
| **Threshold `Severity`** | Entity Manager 門檻設定的等級：0 = Warning、1 = Critical、2–4 = PerformanceLoss／SoftShutdown／HardShutdown；hysteresis 未設時為量程 1% | [dbus-sensors](../BMC/dbus-sensors.md) |
| **Entity Manager 的價值** | 同一份 image 支援多種板型；新增硬體多半只要加 JSON，不必改 C++ | [entity_manager](../BMC/entity_manager.md) |
| **Entity（Entity Manager）** | 實體上獨立、可偵測、可插拔的元件（主機板、PSU、PCIe 卡）；刻意不用 FRU／Component 等已有窄定義的詞 | [entity_manager](../BMC/entity_manager.md) |
| **偵測者／反應者（detector／reactor）** | Entity Manager 架構的兩端：偵測者（fru-device、peci-pcie、smbios-mdr、gpio-presence）把看到的硬體放上 D-Bus；反應者（dbus-sensors、phosphor-pid-control）讀設定去做事。entity-manager 本身只做中間的比對與發佈 | [entity_manager](../BMC/entity_manager.md) |
| **`FOUND()`** | Probe 運算元：指定名稱的設定已 Probe 成功才為真，讓機殼／子板設定依賴主機板 | [entity_manager](../BMC/entity_manager.md) |
| **`Bind*`（如 `BindConnector`）** | Exposes 欄位：這筆紀錄要跟另一份設定裡同名紀錄合併才完整，典型是主機板上的風扇接頭＋機殼裡的風扇 | [entity_manager](../BMC/entity_manager.md) |
| **`$bus`／`$address`／`$index`** | Entity Manager 模板變數，Probe 成功時代換成 FRU 所在 bus、位址、流水號，讓一份 JSON 涵蓋多個同款元件 | [entity_manager](../BMC/entity_manager.md) |
| **`/var/configuration/system.json`** | Entity Manager 存下的完整偵測結果。韌體版本（同目錄 `version` 檔）沒變時，再次命中的裝置**直接沿用這裡的紀錄、不重讀 JSON**，所以在板子上改 JSON 或執行期改過門檻後，要停服務刪掉這個檔才會讀回設定檔 | [entity_manager](../BMC/entity_manager.md) |
| **`ReScan`（Entity Manager）** | `xyz.openbmc_project.EntityManager` 上的 method，用啟動時載入的設定重跑一次 Probe；**不會重讀設定檔**，新增／刪除 JSON 要重啟服務 | [entity_manager](../BMC/entity_manager.md) |

### Yocto 建置

| 名詞 | 說明 | 出處 |
|---|---|---|
| **Yocto Project** | OpenBMC 用來產生 BMC firmware image 的嵌入式 Linux build 框架。**不是發行版，而是「幫你組出自己發行版」的工具鏈** | [yocto](../BMC/yocto.md) |
| **bitbake** | build 引擎，解析 recipe、處理相依、跑各 task（fetch / compile / install / package） | [yocto](../BMC/yocto.md) |
| **recipe (`.bb`)** | 描述單一軟體怎麼抓原始碼、編譯、安裝 | [yocto](../BMC/yocto.md)、[openbmc](../BMC/openbmc.md) |
| **`.bbappend`** | 覆寫／擴充既有 recipe（常搭配 `FILESEXTRAPATHS:prepend` 與 `SRC_URI += "file://xxx.patch"` 打 patch） | [yocto](../BMC/yocto.md)、[ai_bmc](../AI/ai_bmc.md) |
| **layer (`meta-*`)** | 一組 recipe 與設定的集合，可疊加。OpenBMC 有 `meta-phosphor`、各廠 `meta-<vendor>` / `meta-<board>` | [yocto](../BMC/yocto.md)、[openbmc](../BMC/openbmc.md) |
| **image recipe** | 定義最終要放進 rootfs 的套件集合 | [yocto](../BMC/yocto.md) |
| **machine / distro conf** | 選硬體與發行版設定 | [yocto](../BMC/yocto.md) |
| **`bitbake obmc-phosphor-image`** | OpenBMC 標準 image 的建置指令（前置 `. setup <machine>`）。產物在 `tmp/deploy/images/<machine>/` | [yocto](../BMC/yocto.md) |
| **`DEPENDS` vs `RDEPENDS`** | 前者是**建置期**依賴（編譯要用到的函式庫），後者是**執行期**依賴（跑起來才需要） | [openbmc](../BMC/openbmc.md) |
| **`devtool modify <recipe>`** | 把某個套件的原始碼取出到 `build/<machine>/workspace/sources/<recipe>/` 直接修改，之後 bitbake 會用改過的樹去編。改 kernel／device tree 的標準做法 | [openbmc](../BMC/openbmc.md)、[device_tree](../BMC/device_tree.md) |
| **`bitbake -c cleansstate` / `-c devshell` / `-e`** | 分別是：清建置快取強制重編、進入該套件的建置環境手動除錯、印出所有變數最終解析值 | [openbmc](../BMC/openbmc.md) |
| **rofs / rwfs（唯讀 rootfs）** | OpenBMC 的 rootfs **預設唯讀**，可寫入部分是 overlay 分割。**直接改 `/usr/` 底下的檔案重開就消失**，需持久化的放 `/var/lib/`、`/etc/` | [openbmc](../BMC/openbmc.md) |
| **Buildroot** | 另一套嵌入式建置系統，同樣往下產出 kernel / u-boot / driver / device tree。改 driver 通常只會動到 **Driver** 與 **Device Tree** 兩塊 | [device_driver](../BMC/device_driver/device_driver.md)、[porting_pmbus_driver](../BMC/device_driver/porting_pmbus_driver.md) |
| **`LAYERSERIES_COMPAT`** | layer 宣告自己相容哪些 Yocto release（walnascar、blacksail…）。OpenBMC 換 Yocto release 時，自己的 layer 沒改這行就無法 parse | [agent-skill-openbmc-driver-porting](../BMC/agent-skill-openbmc-driver-porting.md) |
| **`Upstream-Status`** | Yocto 要求每個 patch 標頭都要有的欄位（`Pending`、`Submitted`、`Inappropriate [原因]`…），缺少時 `patch-status` QA 會讓 `do_patch` 失敗 | [agent-skill-openbmc-driver-porting](../BMC/agent-skill-openbmc-driver-porting.md) |
| **`modprobe@<module>.service`** | systemd 的 template unit，開機時載入指定 module。OpenBMC 的 systemd 編譯時沒有 kmod，沒有 `systemd-modules-load`，所以 `KERNEL_MODULE_AUTOLOAD` 寫進 `modules-load.d` 的設定不會生效，要改用這個 unit | [agent-skill-openbmc-driver-porting](../BMC/agent-skill-openbmc-driver-porting.md) |

| **`meta-nvidia`** | OpenBMC 樹內的 NVIDIA 資料中心平台層，含 `gb200nvl-obmc`（GB200 NVL 機櫃）與 `nvl32-obmc`。machine conf 直接 `require conf/distro/include/pldm.inc`，所以 PLDM／MCTP 是平台原生而非自己加進 `IMAGE_INSTALL` | [gb200nvl-qemu](../BMC/gb200nvl-qemu.md) |
| **`gb200nvl-bmc`（QEMU machine）** | QEMU ≥ 10.1 內建、由 NVIDIA 送進 upstream 的模型，基於 OpenBMC kernel 樹裡同一份 device tree。**注意發布公告寫的是 `gb200-bmc`，實際註冊名是 `gb200nvl-bmc`**，照公告去 `-M help` 找會找不到 | [gb200nvl-qemu](../BMC/gb200nvl-qemu.md) |
| **`bitbake qemu-system-native`** | 不必自己 `apt` 裝 `libpixman-1-dev`／`libslirp-dev`，讓 Yocto 生一份新版 QEMU（免 sudo）。該 recipe 的 `.bbappend` 沒有任何 machine patch——這反過來是「machine 已在 upstream」的證據 | [gb200nvl-qemu](../BMC/gb200nvl-qemu.md) |
| **`SLIRP_4.9 not found`** | Yocto 編出的 QEMU binary 與其函式庫不在同一目錄，直接執行會退回載系統舊版 `libslirp`。**不是 build 壞掉**，設 `LD_LIBRARY_PATH` 指向 `recipe-sysroot-native/usr/lib` 即可 | [gb200nvl-qemu](../BMC/gb200nvl-qemu.md) |
| **`BB_PRESSURE_MAX_MEMORY`** | Yocto 依 Linux PSI（pressure stall information）自動節流的機制，記憶體吃緊時暫停派發新 task。30 GB RAM 上 `BB_NUMBER_THREADS`／`PARALLEL_MAKE` 開到 16 會讓 OOM killer 砍掉 `cc1plus`（`Killed signal terminated program cc1plus`），因為 C++20 recipe 每個 `cc1plus` 吃 1–2 GB。**同一台機器 romulus 用 `-j 16` 過得了，不代表設定安全** | [gb200nvl-qemu](../BMC/gb200nvl-qemu.md) |

---

### Gerrit Workflow

| 名詞 | 說明 | 出處 |
|---|---|---|
| **Gerrit** | OpenBMC 上游採用的 code review 系統。與 GitHub PR 不同：以「**每個 commit = 一個可審查的 change**」為單位 | [git](../BMC/git.md) |
| **`git review`** | 推送 change 到 Gerrit 的核心工具 | [git](../BMC/git.md) |
| **`Change-Id`** | commit message 尾端由 commit-msg hook 產生的識別碼，同一個 change 的多次修訂共用它 | [git](../BMC/git.md) |
| **修訂既有 change** | 改完後 `git commit --amend` 再 `git review`，會變成**同一 change 的新 patch set**，而不是新 change | [git](../BMC/git.md) |
| **`Code-Review +2` / `Verified +1`** | Gerrit 的 review 分數。`+2` 才可合併，`Verified +1` 多由 CI 給 | [git](../BMC/git.md) |
| **`Signed-off-by` (DCO)** | 每個 commit 都必須有，用 `git commit -s` 加上 | [git](../BMC/git.md) |

---

## 二、管理介面（IPMI / Redfish / SSE / SOL）

### IPMI

| 名詞 | 說明 | 出處 |
|---|---|---|
| **IPMI** | 傳統的伺服器管理協定，二進位格式、難擴充，正逐步被 Redfish 取代 | [ipmi](../BMC/ipmi.md)、[redfish](../BMC/redfish.md) |
| **ipmid** | OpenBMC 處理 IPMI 協定的服務（KCS / LAN channel） | [openbmc_boot_flow](../BMC/openbmc_boot_flow.md) |
| **SDR (Sensor Data Record)** | IPMI 的感測器**描述**紀錄，**不是讀值**。內含 sensor 編號／型別／單位／線性化換算係數／各級門檻——BMC 讀到的是 raw byte，要靠 SDR 才能轉成 °C·V·RPM，也才知道算不算異常。全部存在 **SDR Repository** | [ipmi](../BMC/ipmi.md)、[openbmc_boot_flow](../BMC/openbmc_boot_flow.md) |
| **SEL (System Event Log)** | IPMI 的硬體事件日誌，存在 BMC 的**非揮發記憶體**，主機斷電也不會消失，是事後追查當機的第一手資料。空間有限（數百～數千筆），滿了可能停止記錄，維運上要定期收走 | [ipmi](../BMC/ipmi.md)、[sel_logger](../BMC/sel_logger.md) |
| **`ipmitool sel elist`** | 比 `sel list` 多展開 SDR 資訊，比較好讀。`sel clear` 清空**清掉就沒了**，先備份 | [ipmi](../BMC/ipmi.md) |
| **`Undetermined system hardware failure`** | OpenBMC（`romulus` image 實測）把 phosphor-logging 的 entry 轉成 SEL 時可能出現的描述，連「BMC 狀態變成 Ready」也會顯示這句。**不代表真的有硬體故障**，要回 D-Bus 查該 entry 的 `Message` | [ipmi-qemu-lab](../BMC/ipmi-qemu-lab.md) |
| **FRU (Field Replaceable Unit)** | 可現場更換的單元（主機板、電源、風扇背板）。每片板子放一顆 EEPROM，以 **IPMI Platform Management FRU Information** 格式存製造商、產品名、序號、part number | [fru](../BMC/fru.md)、[ipmi](../BMC/ipmi.md) |
| **IPMI raw command** | 直接送原始 byte 的指令，格式 `ipmitool raw <NetFn> <Cmd> [data...]`，如 `ipmitool raw 0x04 0x2d 0x01`。**沒有任何保護**，打錯可能觸發非預期行為 | [ipmi](../BMC/ipmi.md)、[ai_bmc](../AI/ai_bmc.md) |
| **NetFn (Network Function)** | raw command 的功能分類碼：`0x00` Chassis、`0x04` Sensor/Event、`0x06` App、`0x0a` Storage、`0x2c` DCMI，`0x2e`／`0x30` 起為 **OEM 自訂區**（`ipmitool` 沒有對應子命令時就走 raw） | [ipmi](../BMC/ipmi.md)、[ipmi-validation-1](../BMC/ipmi-validation-1-basics.md) |
| **RMCP+** | IPMI v2.0 的網路傳輸協定（UDP 623），相較舊版 RMCP 支援加密與 RAKP 金鑰交換。`ipmitool -I lanplus` 即指定它 | [ipmi](../BMC/ipmi.md)、[sol](../BMC/sol.md) |
| **KCS** | Keyboard Controller Style，Host 與 BMC 間的 IPMI 傳輸介面之一。`ipmid` 無回應時常見原因就是 KCS 驅動問題 | [openbmc_boot_flow](../BMC/openbmc_boot_flow.md)、[mctp](../BMC/mctp.md) |
| **IPMI LAN channel** | 經網路下 IPMI 指令的通道，也可用來設定網路（相容舊工具） | [network](../BMC/network.md)、[openbmc_boot_flow](../BMC/openbmc_boot_flow.md) |
| **Completion Code** | IPMI response 的**第一個 byte**，`00` 為成功（`ipmitool raw` 成功時不顯示）。驗證時常見：`C1` 未實作、`C5` Reservation ID 失效、`C7` 長度錯、`C9` 超出範圍、`CB` 資料不存在、`CC` 欄位不合法、`D4` 權限不足、`D5` 目前狀態不允許。**回 `00` 不代表功能正確**，還要看實機行為與 SEL | [ipmi-validation-1](../BMC/ipmi-validation-1-basics.md) |
| **raw 與 string 雙驗證** | 同一功能分別用 `ipmitool raw` 與字串子命令（`mc info`、`sel list`…）執行並比對：raw 驗 BMC 的 byte-level 行為，string 驗工具與實作的相容性 | [ipmi-validation-1](../BMC/ipmi-validation-1-basics.md) |
| **Privilege Level** | IPMI session 的權限等級：1 Callback、2 User、3 Operator、4 Administrator、5 OEM。低權限帳號下管理命令應回 `D4` | [ipmi-validation-2](../BMC/ipmi-validation-2-commands.md) |
| **Cipher Suite** | RMCP+ session 的認證／完整性／加密演算法組合，`ipmitool -C <id>` 指定、`channel getciphers ipmi <ch>` 查詢。**Cipher Suite 0 不做認證，應停用**；IPMI 1.5 的 `-I lan` 非必要也應關閉 | [ipmi-validation-2](../BMC/ipmi-validation-2-commands.md) |
| **Watchdog Timer** | BMC 的看門狗（App `0x22`／`0x24`／`0x25`）：Set 只設定、**Reset 才開始倒數**，逾時可 Hard Reset／Power Down／Power Cycle；觸發後應有 Watchdog 2 SEL 與對應的 Restart Cause | [ipmi-validation-2](../BMC/ipmi-validation-2-commands.md) |
| **System Restart Cause** | Chassis `0x07`：回報上次開機原因（Chassis Control、Reset／Power 按鈕、Watchdog、AC 恢復…），用來確認重開的觸發來源與預期一致 | [ipmi-validation-2](../BMC/ipmi-validation-2-commands.md) |
| **Reservation ID** | 操作 SEL／SDR（Clear、Delete、Partial Add）前先 Reserve 取得的 ID；被其他 reserve 取代後再用舊 ID 會回 `C5`。Clear SEL 要帶 `'C' 'L' 'R'`（`0x43 0x4c 0x52`）加 `0xAA` | [ipmi-validation-2](../BMC/ipmi-validation-2-commands.md) |
| **PEF / PET** | Platform Event Filter：BMC 依規則對 event 執行動作（power off、reset、送 alert）；送出的 alert 是 SNMP Trap 格式的 **Platform Event Trap**，可用 `tcpdump udp port 162` 驗證 | [ipmi-validation-2](../BMC/ipmi-validation-2-commands.md) |
| **DCMI** | Data Center Manageability Interface：IPMI 之上的資料中心擴充（NetFn `0x2C`、Group ID `0xDC`），提供 power reading／power limit、asset tag、溫度讀值等，`ipmitool dcmi` 操作 | [ipmi-validation-2](../BMC/ipmi-validation-2-commands.md) |
| **IANA Enterprise Number** | NetFn `0x2E`／`0x2F` OEM 命令 request 前 3 bytes 帶的廠商識別碼（LS byte 在前），成功 response 也會帶回同樣 3 bytes | [ipmi-validation-3](../BMC/ipmi-validation-3-firmware-cheatsheet.md) |
| **HPM.1** | PICMG 的韌體升級規格，`ipmitool hpm check`／`hpm upgrade <file>.hpm` 使用。驗證韌體更新要涵蓋升版、降版、同版重燒 × in-band／out-of-band × 主機開關機，燒完檢查版本、SEL、LED 與設定是否保留 | [ipmi-validation-3](../BMC/ipmi-validation-3-firmware-cheatsheet.md)、[flash](../BMC/flash.md) |

### Redfish

| 名詞 | 說明 | 出處 |
|---|---|---|
| **Redfish** | DMTF 定義的 RESTful 管理介面標準，用 HTTPS + JSON 管理伺服器硬體，目標是取代 IPMI。資源導向、標準動詞 `GET/POST/PATCH/DELETE` | [redfish](../BMC/redfish.md) |
| **`/redfish/v1/`** | 根資源，透過 hyperlink 逐層瀏覽 | [redfish](../BMC/redfish.md) |
| **`/redfish/v1/Systems`** | 主機資源：電源狀態、開關機、boot override | [redfish](../BMC/redfish.md) |
| **`/redfish/v1/Chassis`** | 機殼、感測器、電源／散熱 | [redfish](../BMC/redfish.md) |
| **`/redfish/v1/Managers`** | BMC 本身。NTP 設定在 `Managers/bmc/NetworkProtocol` | [redfish](../BMC/redfish.md)、[ntp](../BMC/ntp.md) |
| **LogService / UpdateService / EventService / AccountService** | Redfish 常見的其他資源集合 | [redfish](../BMC/redfish.md) |
| **`ComputerSystem.Reset`** | Redfish 的開關機動作：`POST /redfish/v1/Systems/system/Actions/ComputerSystem.Reset` | [openbmc_boot_flow](../BMC/openbmc_boot_flow.md) |

### EventService 與 SSE

| 名詞 | 說明 | 出處 |
|---|---|---|
| **EventService** | Redfish 的事件訂閱機制，讓管理端不必一直輪詢（polling），改由 BMC 主動推送。資源根 `/redfish/v1/EventService` | [event_service](../BMC/event_service.md) |
| **Subscription** | `POST` 到 `EventService/Subscriptions` 建立訂閱，帶 `Destination`（接收 URL）、`EventTypes` / `RegistryPrefixes` / `ResourceTypes` 過濾條件、`Protocol` | [event_service](../BMC/event_service.md) |
| **Push（webhook）** | 遞送方式之一：BMC 主動 POST 到訂閱時登記的目標 URL。**需要一個可被 BMC 連到的 URL** | [event_service](../BMC/event_service.md)、[sse](../BMC/sse.md) |
| **SSE (Server-Sent Events)** | 基於 HTTP 的**單向**串流（server → client）。client 開長連線，事件即時串流下來，**免預先註冊 webhook destination** | [sse](../BMC/sse.md)、[event_service](../BMC/event_service.md) |
| **`text/event-stream`** | SSE 的 MIME 型別。資料格式為 `data: ...` 後接空行，可帶 `event:`、`id:` | [sse](../BMC/sse.md) |
| **SSE vs WebSocket** | SSE 較簡單（免自訂協定、瀏覽器可自動重連），但只能單向 | [sse](../BMC/sse.md) |
| **Message Registry** | Redfish 事件訊息的定義來源，OpenBMC 事件多半由 phosphor-logging 的 log 對映而來 | [event_service](../BMC/event_service.md) |

### SOL（Serial over LAN）

| 名詞 | 說明 | 出處 |
|---|---|---|
| **SOL (Serial over LAN)** | 把 host 序列埠資料轉封包、經網路傳送、再還原成串列資料，讓管理者不必實體接 serial cable 就能看 BIOS/POST 與 console | [sol](../BMC/sol.md)、[serial_over_lan](../BMC/serial_over_lan.md) |
| **RMCP+** | Remote Management Control Protocol Plus。SOL 走 IPMI v2.0 的 RMCP+，相較舊版 RMCP 支援加密與更強的 session 驗證（RAKP 金鑰交換） | [sol](../BMC/sol.md)、[serial_over_lan](../BMC/serial_over_lan.md) |
| **UDP port 623** | IPMI over LAN / RMCP+ 使用的連接埠 | [sol](../BMC/sol.md)、[serial_over_lan](../BMC/serial_over_lan.md) |
| **SOL 封包內容** | `Payload Type = SerialOverLan`、`Sequence Number`、`Data`（真實串列字元）、`ACK/NACK` | [serial_over_lan](../BMC/serial_over_lan.md) |
| **`ipmitool sol activate` / `deactivate` / `info`** | 啟用／關閉／查詢 SOL session（需 `-I lanplus` 指定 IPMI v2.0 / RMCP+） | [sol](../BMC/sol.md)、[serial_over_lan](../BMC/serial_over_lan.md) |
| **`~.`** | 離開 SOL session 的預設跳脫序列 | [sol](../BMC/sol.md) |
| **obmc-console** | OpenBMC 的 SOL console 轉發服務 | [openbmc_boot_flow](../BMC/openbmc_boot_flow.md) |
| **Console Redirection** | BIOS 設定，允許把畫面輸出轉導到串列埠 | [serial_over_lan](../BMC/serial_over_lan.md) |
| **Redfish ConsoleService** | 現代 BMC 用 Redfish（如 WebSocket 串流）取代 IPMI SOL 的作法 | [serial_over_lan](../BMC/serial_over_lan.md) |

---

## 三、硬體存取與匯流排

### I2C / SMBus

| 名詞 | 說明 | 出處 |
|---|---|---|
| **I2C** | BMC 存取板上晶片（sensor、EEPROM、CPLD、retimer）最主要的匯流排 | [hardware](../BMC/hardware.md) |
| **SMBus** | 基於 I2C 的系統管理匯流排協定 | [hardware](../BMC/hardware.md)、[device_driver](../BMC/device_driver/device_driver.md) |
| **`i2cdetect`** | 掃描 bus 上有哪些位址有裝置，也可用來查是否有 driver 佔用 | [hardware](../BMC/hardware.md)、[pmbus](../BMC/pmbus.md) |
| **`UU` vs 位址數字** | `i2cdetect` 輸出中：印出位址數字（如 `63`）代表 **no device driver**；印 `UU` 代表**目前有 driver 佔用** | [device_driver](../BMC/device_driver/device_driver.md) |
| **`i2cget` / `i2cset` / `i2ctransfer`** | 直接對 I2C 裝置讀寫。`-y` 不詢問直接執行、`-f` 強制存取（即使已被 driver 佔用） | [hardware](../BMC/hardware.md)、[fru](../BMC/fru.md) |
| **`i2cget -fy 7 0x63 0x8c w`** | 讀 bus 7、位址 0x63、command 0x8c 的 word——驗證 driver 讀值最快的方式 | [porting_pmbus_driver](../BMC/device_driver/porting_pmbus_driver.md) |
| **`13-0048`** | sysfs 上 I2C 裝置的命名：**bus 13 上位址 0x48 的裝置**，路徑 `/sys/bus/i2c/devices/13-0048` | [fru](../BMC/fru.md) |
| **`/sys/class/i2c-dev`** | I2C 在檔案系統上的介面路徑 | [hardware](../BMC/hardware.md) |
| **i2c topology / address table** | 看 schematic 時要確認的兩件事：bus 怎麼接、每顆裝置的位址。**schematic 的 bus 編號從 1 開始數** | [schemantic](../BMC/schemantic.md)、[porting_pmbus_driver](../BMC/device_driver/porting_pmbus_driver.md) |
| **i2c-mux** | I2C 多工器，用來把一條 bus 擴展成多條子 bus | [hotplug](../BMC/hotplug.md) |
| **open-drain / 上拉電阻** | I2C 裝置只能把線拉低，回高電位靠上拉電阻（常見 2.2k／4.7k／10kΩ）。**一條 bus 只該有一組上拉**；阻值太大上升緣太慢會間歇性讀錯 | [hardware](../BMC/hardware.md)、[schemantic](../BMC/schemantic.md) |
| **ACK** | 每個 byte 後接收端拉低 SDA 一個時脈。**沒有 ACK 就代表該位址沒裝置**——`i2cdetect` 正是靠這點掃描 | [hardware](../BMC/hardware.md) |
| **repeated START** | 讀暫存器的標準模式：先寫 pointer，**不放開 bus** 直接再發一次 START 轉成讀，避免中途被其他 master 插隊 | [hardware](../BMC/hardware.md) |
| **clock stretching** | slave 來不及時把 SCL 壓住讓 master 等待。部分控制器支援不完整，是難查的相容性問題來源 | [hardware](../BMC/hardware.md) |
| **7-bit vs 8-bit 位址** | 線上傳的是「7-bit 位址左移一位 + R/W」。**Linux／device tree／`i2cdetect` 一律用 7-bit**，datasheet 與電路圖常寫 8-bit。看到位址 > `0x77` 就要警覺，八成要除以 2 | [schemantic](../BMC/schemantic.md)、[spec](../BMC/spec.md) |
| **`clock-frequency`** | device tree 上設定 I2C 速度。**必須取這條 bus 上所有裝置支援的最低值** | [schemantic](../BMC/schemantic.md) |
| **Linux bus 編號 ≠ 電路圖編號** | `/dev/i2c-N` 的 N 取決於 device tree `aliases` 與註冊順序；**mux 底下每個 channel 都是獨立的新 bus 編號**。用 `i2cdetect -l` 對照 | [schemantic](../BMC/schemantic.md) |
| **i2c-hotplug** | 在可熱插拔裝置（模組、cable card、riser）出現/消失時動態建立或移除 I2C bus 與 device node，不需重開機。由 presence GPIO 或 interrupt 觸發。**重點是拔除時要乾淨移除**，避免殘留 stale 的 `/sys/bus/i2c/devices/...` | [hotplug](../BMC/hotplug.md) |

### PMBus

| 名詞 | 說明 | 出處 |
|---|---|---|
| **PMBus (Power Management Bus)** | 建立在 SMBus 上的電源管理協定，用來讀電壓、電流、功率等 | [pmbus](../BMC/pmbus.md)、[device_driver](../BMC/device_driver/device_driver.md) |
| **PMBus 讀寫原語** | read byte / read word / write byte / write word | [pmbus](../BMC/pmbus.md) |
| **PMBus 資料格式** | **linear**（m=1）與 **direct** 兩種。格式定義在 `pmbus.h` | [pmbus](../BMC/pmbus.md)、[porting_pmbus_driver](../BMC/device_driver/porting_pmbus_driver.md) |
| **Linear11** | 浮點編碼格式：N = 高 5 bit 有號整數、Y = 低 11 bit 有號整數，實際值 = Y 乘以 2 的 N 次方 | [device_driver](../BMC/device_driver/device_driver.md)、[ai_bmc](../AI/ai_bmc.md) |
| **Linear16 (ULINEAR16)** | **專給 `READ_VOUT`**：整個 16-bit word 都是無號尾數 Y，指數 N 另外放在 `VOUT_MODE` 的低 5 bit（有號）。分開是為了給電壓更高解析度 | [pmbus](../BMC/pmbus.md) |
| **`VOUT_MODE` (0x20)** | 回報 VOUT 用哪種格式與指數。**probe 時要先讀它才能正確換算電壓** | [pmbus](../BMC/pmbus.md) |
| **`PB_VOUT_MODE_DIRECT`** | driver 在 `read_word_data` 攔截 `PMBUS_VOUT_MODE` 直接回傳此值，強制 VOUT 用 direct 格式；用於各 rail 格式可不同的晶片，避免 core 因格式不符回 `-ENODEV` | [bmc-qa](../BMC/bmc-qa.md) |
| **`PAGE` (0x00)** | PMBus 的分頁機制：多路輸出的晶片用它切換目前操作哪一路，各路有各自的 `READ_VOUT` 等暫存器 | [pmbus](../BMC/pmbus.md) |
| **格式判斷錯誤** | 移植 driver 最常見的 bug：用 Linear 解 Direct 的值，會得到「看起來有點像但就是不對」的數字。用 `P=IV` 或轉換效率是否 > 100% 可快速察覺 | [pmbus](../BMC/pmbus.md) |
| **direct format 的 m / b / R** | direct 格式需依公式填入三個係數：`X = (1/m) * (Y * 10^(-R) - b)`，程式中設定 `info->m[...]`、`info->b[...]`、`info->R[...]` | [porting_pmbus_driver](../BMC/device_driver/porting_pmbus_driver.md) |
| **`pmbus_driver_info`** | driver 的核心結構。`.pages` 指定裝置支援幾個 page、`.format[PSC_VOLTAGE_IN]` 指定資料格式、`.func[0]` 用 functionality bitmask 啟用支援的 PMBus 指令 | [porting_pmbus_driver](../BMC/device_driver/porting_pmbus_driver.md) |
| **`pmbus_do_probe(client, info)`** | probe 流程的第二步：填完 `pmbus_driver_info` 後呼叫它交給 PMBus core | [porting_pmbus_driver](../BMC/device_driver/porting_pmbus_driver.md) |
| **`pmbus_read_word_data()`** | 送 PMBus 指令讀取指定 register 的 16-bit word。另有 `pmbus_read_byte_data()`、`pmbus_write_word_data()` | [porting_pmbus_driver](../BMC/device_driver/porting_pmbus_driver.md)、[device_driver](../BMC/device_driver/device_driver.md) |
| **`.read_word_data`** | driver 的 word 讀取 handler，負責讀出 sensor 值 | [porting_pmbus_driver](../BMC/device_driver/porting_pmbus_driver.md) |
| **`PMBUS_READ_VIN` 等常數** | PMBus register 常數，定義在 `pmbus.h` | [porting_pmbus_driver](../BMC/device_driver/porting_pmbus_driver.md) |
| **VIN / VOUT / POUT / IOUT 對照** | function bitmask `PMBUS_HAVE_VIN` → reg `PMBUS_READ_VIN` → sysfs `in1`；VOUT → `in2`；POUT → `power2`；IOUT → `curr2` | [porting_pmbus_driver](../BMC/device_driver/porting_pmbus_driver.md) |
| **`P = I * V` 驗證** | porting 完成後，用輸入輸出值是否滿足此式、且落在 schematic 標示的範圍內來驗證 | [porting_pmbus_driver](../BMC/device_driver/porting_pmbus_driver.md)、[pmbus](../BMC/pmbus.md) |
| **呼叫鏈** | user space（如 `sensors`）→ PMBus core → driver 的 `read_word_data` → 底層 I2C 送 command code → 取得 word | [device_driver](../BMC/device_driver/device_driver.md) |

### Device Driver 與 Device Tree

| 名詞 | 說明 | 出處 |
|---|---|---|
| **`probe`** | driver 與裝置配對成功時被呼叫的初始化函式，porting 的核心工作之一 | [pmbus](../BMC/pmbus.md)、[device_driver](../BMC/device_driver/device_driver.md) |
| **Kconfig** | 定義 config 選項讓 kernel 能在 menuconfig 中辨識並啟用 driver。位置 `linux/drivers/hwmon/pmbus/Kconfig` | [porting_pmbus_driver](../BMC/device_driver/porting_pmbus_driver.md)、[device_driver](../BMC/device_driver/device_driver.md) |
| **defconfig** | 預設設定檔（`<linux>/arch/arm/configs/aspeed_<project>_defconfig`）。`y` = 編進 kernel、`m` = 編成模組 | [porting_pmbus_driver](../BMC/device_driver/porting_pmbus_driver.md) |
| **Makefile 一行** | `obj-$(CONFIG_SENSORS_XXX) += xxx.o`，告訴編譯器 `.config` 有這個選項時要 build | [porting_pmbus_driver](../BMC/device_driver/porting_pmbus_driver.md) |
| **`MODULE_DEVICE_TABLE(i2c, ...)`** | 宣告 driver 支援的 i2c device id 表 | [porting_pmbus_driver](../BMC/device_driver/porting_pmbus_driver.md) |
| **`i2c_driver` 結構** | 含 `.driver.name`、`.of_match_table`、`.probe_new`、`.remove`、`.id_table`，最後用 `module_i2c_driver()` 註冊 | [porting_pmbus_driver](../BMC/device_driver/porting_pmbus_driver.md) |
| **dts / dtsi / dtb / dtc** | Device Tree 的原始檔／可被 include 的片段／編譯後的 binary／編譯器 | [device_tree](../BMC/device_tree.md) |
| **`compatible`** | device node 與 driver 配對的字串（如 `"example,pmic1234"`），搭配 `reg` 指定 I2C 位址 | [device_tree](../BMC/device_tree.md)、[porting_pmbus_driver](../BMC/device_driver/porting_pmbus_driver.md)、[hwmon](../BMC/hwmon.md) |
| **binding yaml** | driver 的 device tree 文件，位置 `linux/Documentation/devicetree/bindings/hwmon/...`，用 `$id` / `$schema` / `properties` 描述 | [device_tree](../BMC/device_tree.md)、[porting_pmbus_driver](../BMC/device_driver/porting_pmbus_driver.md) |
| **phandle** | Device Tree 中指向另一個 node 的參照 | [device_tree](../BMC/device_tree.md) |
| **`of_i2c_register_devices()`** | I²C adapter 註冊時只掃**自己的直接子節點**建立 `i2c_client`；phandle 引用不會搬動節點，所以要被 hotplug re-probe 的裝置必須寫在 hotplug 節點底下 | [bmc-qa](../BMC/bmc-qa.md) |
| **device tree 階層** | 由 `.dts` 逐層 include `.dtsi`，如 `aspeed-<project>-<board>-evt.dts` → `...-ast2600-<board>.dtsi` → `...-swb.dtsi` → `...-swb-i2c.dtsi`。插入 node 前要先找對層級 | [porting_pmbus_driver](../BMC/device_driver/porting_pmbus_driver.md) |
| **i2c alias** | 在 `<board>-i2c-aliases.dtsi` 中用 `alias` 為 bus 取固定編號，避免編號浮動 | [device_driver](../BMC/device_driver/device_driver.md) |
| **`linux-aspeed`** | Yocto 建置樹中 kernel 原始碼的位置（`build/workspace/sources/linux-aspeed`） | [device_tree](../BMC/device_tree.md) |

### GPIO / 中斷 / 其他匯流排

| 名詞 | 說明 | 出處 |
|---|---|---|
| **GPIO 工具組** | `gpiodetect`（列 controller）、`gpioinfo`（列 line）、`gpioset` / `gpioget`（寫/讀）。sysfs 路徑 `/sys/class/gpio` | [hardware](../BMC/hardware.md) |
| **GPIO hog** | 在 device tree 中宣告某支 GPIO 於**開機時就被 kernel 佔用並設成固定狀態**，不需 driver 或 user space 介入。常用於 enable、reset、power-good select | [hog](../BMC/hog.md) |
| **`gpio-hog` 屬性** | 標示該子節點是一個 hog；方向用 `output-high` / `output-low` / `input`；`line-name` 命名 | [hog](../BMC/hog.md) |
| **hog 的取捨** | kernel 在 probe gpio controller 時就套用，**早於大部分服務**；但被 hog 的 pin 之後不能再被別的 driver/user space 請求。**要動態控制就別用 hog** | [hog](../BMC/hog.md) |
| **active-low enable 不宜 hog** | 用 `output-low` hog 住 active-low 的 enable 腳等於開機即使能，可能早於電源／reset 時序完成；應讓腳位維持硬體預設，條件滿足後再由軟體控制 | [bmc-qa](../BMC/bmc-qa.md)、[hog](../BMC/hog.md) |
| **`devmem`** | 直接讀寫實體記憶體位址（暫存器）的工具 | [hardware](../BMC/hardware.md) |
| **ADC** | 類比數位轉換，BMC 用來讀電壓（AST2600 上的驅動為 `aspeed-adc`） | [hardware](../BMC/hardware.md)、[openbmc_boot_flow](../BMC/openbmc_boot_flow.md) |
| **SPI（single / dual / quad / octal）** | 序列周邊介面，依資料線數量分級。BMC 的 U-Boot / kernel / rootfs 都放在 SPI Flash 上 | [hardware](../BMC/hardware.md) |
| **UART** | 非同步序列介面，**沒有時脈線**，兩端各自用約定好的波特率取樣。BMC 上是 host console／SOL 的來源 | [hardware-overview](../BMC/hardware-overview.md)、[sol](../BMC/sol.md) |
| **`8N1` / `115200n8`** | UART frame 格式：8 個資料位、無 parity、1 個停止位；BMC console 幾乎都是 115200 bps。frame 由 start bit（拉低）→ data（LSB first）→ parity（可選）→ stop bit（拉高）組成 | [hardware-overview](../BMC/hardware-overview.md) |
| **UART controller vs COM port** | controller 是 SoC 內的硬體區塊（負責編解碼、波特率、IRQ、FIFO）；`COM1`／`/dev/ttyS0` 只是 OS 給它的**名字**。`/dev/ttyUSB0` 是 USB 轉接器、`/dev/ttyAMA0` 常見於 PL011 | [hardware-overview](../BMC/hardware-overview.md) |
| **UART routing** | SoC 上一整排 UART **哪條接到哪裡是板子設計決定的**，kernel 不會自己知道，要在 device tree 宣告角色與腳位：哪條是 host console（給 SOL 用）、哪條接外部裝置、哪些要 disable | [hardware-overview](../BMC/hardware-overview.md)、[device_tree](../BMC/device_tree.md) |
| **SCM (System Controller Module)** | 把 BMC 與其周邊（flash、RAM、網路 PHY、TPM）從主機板拆出來做成獨立子卡。主機板改版時管理子系統不必重新驗證 | [hardware](../BMC/hardware.md) |
| **DC-SCM / DC-SCI** | OCP 把 SCM 標準化的規格。**DC-SCM** 是那張卡（Datacenter-ready Secure Control Module）；**DC-SCI** 是卡與主機板之間的介面規格（LPC/eSPI、I2C/I3C、PCIe、USB、UART 與電源/reset 控制線）。有 1.0／2.0 兩世代 | [hardware](../BMC/hardware.md) |
| **`gpio-line-names`** | device tree 上替每支 GPIO 命名的 property。填好之後 `gpioinfo` 會直接印出名稱，**是對照電路圖最快的方式** | [hardware](../BMC/hardware.md) |
| **sysfs GPIO 已 deprecated** | `/sys/class/gpio` 的全域編號會隨 kernel 版本與 probe 順序改變，腳本容易失效。**新專案一律用 libgpiod**（chip + offset 定址） | [hardware](../BMC/hardware.md) |
| **IRQ (Interrupt Request)** | 硬體通知 CPU 有事件發生，CPU 暫停當前工作轉去執行 irq handler，**不必忙碌輪詢即可即時反應** | [interrupt](../BMC/interrupt.md) |
| **`/proc/interrupts`** | 觀察每個 IRQ 編號、各 CPU 上的觸發次數、中斷控制器與裝置名稱。`watch -n1 cat /proc/interrupts` 可看哪個中斷正頻繁觸發 | [interrupt](../BMC/interrupt.md) |
| **top half** | 硬體中斷 handler，在 interrupt context 執行：**必須極短、不可睡眠**，通常只做硬體 ack 與記錄 | [interrupt](../BMC/interrupt.md) |
| **bottom half** | 延後處理機制：softirq、tasklet、workqueue（其中 workqueue 跑在 process context，**可睡眠**） | [interrupt](../BMC/interrupt.md) |
| **`request_irq()`** | driver 註冊中斷 handler。handler 回傳 `IRQ_HANDLED`（已處理）或 `IRQ_NONE`（非本裝置，用於共享 IRQ） | [interrupt](../BMC/interrupt.md) |

### EEPROM / FRU 讀取

| 名詞 | 說明 | 出處 |
|---|---|---|
| **EEPROM** | 存放 FRU 資訊的非揮發記憶體，掛在 I2C bus 上 | [fru](../BMC/fru.md)、[hardware](../BMC/hardware.md) |
| **`at24`** | 常見的 EEPROM kernel driver，綁定後會產生 `eeprom` sysfs 節點，可 `hexdump -C eeprom` 直接 dump | [fru](../BMC/fru.md) |
| **`i2ctransfer -y -f 13 w2@0x48 0x00 0x00 r128`** | 無 driver 時直接讀 EEPROM：對 bus 13、位址 0x48 先寫 2-byte 內部位址（word address），再連讀 128 bytes | [fru](../BMC/fru.md) |
| **Common Header** | FRU dump 開頭的區塊，內含指向 Chassis / Board / Product Info 各區塊的 offset | [fru](../BMC/fru.md) |
| **`ipmitool fru` / `frutool`** | 把 FRU raw bytes 解析成人類可讀欄位 | [fru](../BMC/fru.md) |
| **FruDevice** | entity-manager 的子程式：掃描各 I2C bus 的 `0x0d`–`0x77`（已綁驅動的讀 sysfs `eeprom`，`block-list.json` 可跳過 bus／位址），驗證 FRU header 後以 `BOARD_PRODUCT_NAME` 為路徑掛上 D-Bus。**它是硬體偵測整條鏈的起點**——FRU 沒燒好會出現「什麼感測器都沒有」 | [fru](../BMC/fru.md)、[sensor_porting](../BMC/sensor_porting.md) |
| **`WriteFru`／`ReScan`／`ReScanBus`** | FruDevice 在 `/xyz/openbmc_project/FruDevice` 上的 method：`WriteFru qyay` 寫 FRU 後自動重掃；改 `BOARD_SERIAL_NUMBER` 等 writable 屬性會寫回 EEPROM 並重算 checksum | [fru](../BMC/fru.md) |
| **FRU header checksum 錯** | FruDevice 只記 debug log，**整份當不存在、journal 看不到**；area checksum 錯則記 error 但照樣發佈 | [fru](../BMC/fru.md) |
| **IPMI 製造日期 rollover** | 3 bytes 分鐘數從 1996-01-01 起算，2027-11 溢位；fru-device 把小於 2006-01-01 的值當成溢位後的日期，所以填 0 會顯示 20271124 | [fru](../BMC/fru.md) |
| **EEPROM 位址寬度** | 2Kbit（256 byte）以下用 1 byte word address，再大要 2 byte。**用錯會讀到完全錯的位置**，是最常見的錯誤 | [spec](../BMC/spec.md) |
| **page size** | EEPROM 寫入的頁邊界。**跨頁不會自動接續，而是 wrap around 回頁首覆蓋掉前面的資料**——燒 FRU 時最容易踩的一項 | [hardware-overview](../BMC/hardware-overview.md)、[spec](../BMC/spec.md) |
| **write cycle time / WP 腳** | EEPROM 寫入後需約 5ms 內部寫入時間（期間不回 ACK）；WP 腳拉高則唯讀，板上常接 GPIO，燒 FRU 前要先放掉 | [spec](../BMC/spec.md) |

### 板上元件

| 名詞 | 說明 | 出處 |
|---|---|---|
| **CPLD** | Complex Programmable Logic Device，板上可程式邏輯裝置，容量介於 GAL 與 FPGA 之間。**非揮發**（開機即運作，不需外部載入 bitstream） | [cpld](../BMC/cpld.md) |
| **Power sequencing** | CPLD 的主要用途：依正確順序與時序拉起各組電源 rail，等 power-good 才進下一步。是開機流程中電源時序的關鍵一環 | [cpld](../BMC/cpld.md) |
| **Glue logic（膠合邏輯）** | 把各晶片間零散的訊號整合、解碼 | [cpld](../BMC/cpld.md) |
| **presence / strap 讀取** | CPLD 彙整板上偵測訊號給 BMC | [cpld](../BMC/cpld.md) |
| **in-system programming** | CPLD firmware 可更新，BMC 有時負責在板上更新 | [cpld](../BMC/cpld.md) |
| **Retimer** | 主動元件，把衰減的 PCIe 訊號**重新取樣、重建（re-clock）**，恢復乾淨眼圖、延長可用走線距離。常見於 PCIe Gen4/Gen5 跨 riser、cable、backplane 的長通道 | [retimer](../BMC/retimer.md) |
| **redriver vs retimer** | redriver 只做類比等化/放大（**不重生時脈**）；retimer 有 **CDR**，會完整重建訊號，等於一個新的訊號起點 | [retimer](../BMC/retimer.md) |
| **eye margin** | retimer 的訊號品質狀態，通常透過 I2C/SMBus 由 BMC 存取 | [retimer](../BMC/retimer.md) |
| **retimer 韌體更新** | BMC 常透過 I2C 或 **PLDM (Type 5, firmware update)** 更新並回報版本。**通常需在特定 power state 下進行**，避免影響鏈路 | [retimer](../BMC/retimer.md) |
| **retimer status unhealthy** | 多半代表**尚未 link up**，要等鏈路另一端的 PCIe 裝置也就緒；剛 AC on 就查常會看到，量測流程要寫明等待時間 | [bmc-qa](../BMC/bmc-qa.md) |
| **tmp75** | 常見的 I2C 溫度感測晶片，看 datasheet 與 address table 時的典型例子 | [schemantic](../BMC/schemantic.md)、[spec](../BMC/spec.md)、[hwmon](../BMC/hwmon.md) |
| **TMP75 換算與 byte order** | 12-bit 模式每個 LSB = **0.0625°C**（1/16），溫度值靠左對齊，須 $T = (raw \gg 4) \times 0.0625$。**word 模式讀回來的兩個 byte 順序與直覺相反**（`0x1027` 實際是 0x2710 → 39°C），換算前先確認 byte order | [hardware-overview](../BMC/hardware-overview.md)、[hwmon](../BMC/hwmon.md) |
| **block diagram** | 讀 spec / datasheet 時的入口，先看方塊圖再查暫存器 | [spec](../BMC/spec.md) |

### MCTP / PLDM

| 名詞 | 說明 | 出處 |
|---|---|---|
| **MCTP** | Management Component Transport Protocol，DMTF 定義的傳輸協定，讓平台管理元件（BMC、NIC、SSD、retimer、GPU）在各種實體匯流排上交換管理訊息 | [mctp](../BMC/mctp.md) |
| **PMCI** | Platform Management Communications Infrastructure，MCTP 所屬的 DMTF 標準家族 | [mctp](../BMC/mctp.md) |
| **EID (Endpoint ID)** | MCTP 的端點識別碼。MCTP 提供與底層匯流排無關的定址與封包傳送層 | [mctp](../BMC/mctp.md) |
| **binding** | MCTP 可跑的實體層：SMBus/I2C、PCIe VDM、USB、Serial、KCS | [mctp](../BMC/mctp.md) |
| **PLDM** | Platform Level Data Model，跑在 MCTP 上的訊息類型，涵蓋 sensor、FRU、firmware update | [mctp](../BMC/mctp.md)、[retimer](../BMC/retimer.md) |
| **NC-SI over MCTP / SPDM** | MCTP 承載的其他訊息類型（SPDM 用於安全驗證） | [mctp](../BMC/mctp.md) |
| **libmctp / mctpd / pldmd** | OpenBMC 中 MCTP 的函式庫與 daemon，負責建立端點、路由封包；`pldmd` 提供 PLDM over MCTP 支援 | [mctp](../BMC/mctp.md)、[openbmc_boot_flow](../BMC/openbmc_boot_flow.md) |
| **`pldmd` 自己就是 responder** | 常見誤解是「QEMU 裡沒有 host 就沒人回應 PLDM」。實際上在 `lo` 上 `mctp addr add 8 dev lo` 指派一個 EID 後，`pldmtool base GetPLDMTypes` 就能完成完整交握。log 裡的 `Failed to open remote terminus EID file` 只代表沒有**遠端** host terminus | [gb200nvl-qemu](../BMC/gb200nvl-qemu.md) |
| **DSP0240 message header** | PLDM 訊息表頭。可用 `pldmtool raw` 看 wire 上的位元組自行驗算：request `80 00 04` = Rq=1／InstanceID=0、PLDMType=0(Base)、GetPLDMTypes；回應第 4 byte 起 8 bytes 是 bitfield，`0x1d` = bit 0/2/3/4 = base／platform／bios／fru，與工具印的 JSON 一致 | [gb200nvl-qemu](../BMC/gb200nvl-qemu.md) |
| **`CONFIG_MCTP_TRANSPORT_I3C`** | I3C 是 GPU 與加速器底板上 MCTP 常走的匯流排，只出現在 NVIDIA 平台的 kernel config；共用的 `mctp.cfg` fragment 兩邊都要求，但 evb-ast2600 的 kernel 沒有（原文標為觀察而非已驗證的結論） | [gb200nvl-qemu](../BMC/gb200nvl-qemu.md) |

---

## 四、感測與熱控

### hwmon 與 sensor

| 名詞 | 說明 | 出處 |
|---|---|---|
| **hwmon** | Linux 的 hardware monitoring 子系統，用**統一介面**把溫度、電壓、電流、風扇轉速、功率暴露到 user space | [hwmon](../BMC/hwmon.md)、[sensor_porting](../BMC/sensor_porting.md) |
| **`/sys/class/hwmon/hwmonN/`** | hwmon 的 sysfs 節點位置 | [hwmon](../BMC/hwmon.md) |
| **`temp1_input` / `in0_input` / `fan1_input` / `curr1_input` / `power1_input`** | hwmon 的命名慣例，值多為毫度／毫伏／毫安 | [hwmon](../BMC/hwmon.md)、[device_driver](../BMC/device_driver/device_driver.md) |
| **`*_max` / `*_crit` / `*_label`** | 提供門檻與名稱的 hwmon 屬性 | [hwmon](../BMC/hwmon.md) |
| **找 driver 落在哪個 hwmon** | 逐一 `cat /sys/class/hwmon/hwmon*/name` 比對——hwmon 編號會浮動，不能寫死 | [porting_pmbus_driver](../BMC/device_driver/porting_pmbus_driver.md) |
| **driver define** | 感測晶片（tmp75、adm1275、pmbus 裝置）的 kernel driver 註冊成 hwmon device，並定義提供哪些 channel/屬性 | [hwmon](../BMC/hwmon.md) |
| **phosphor-hwmon** | 讀 hwmon sysfs，把讀值轉成 D-Bus 上的 `xyz.openbmc_project.Sensor.Value`；每個 hwmon 裝置由 udev 啟動一個 `xyz.openbmc_project.Hwmon@<path>.service`，設定在 `/etc/default/obmc/hwmon/<path>.conf` | [phosphor-hwmon](../BMC/phosphor-hwmon.md)、[hwmon](../BMC/hwmon.md)、[openbmc_boot_flow](../BMC/openbmc_boot_flow.md) |
| **`LABEL_<類型><N>`（phosphor-hwmon）** | `.conf` 裡決定通道名稱與是否上 D-Bus 的屬性；同格式還有 `WARNHI`／`CRITHI` 等門檻（hwmon 原始單位，40°C 寫 40000）、`GAIN`／`OFFSET`、`INTERVAL`（微秒） | [phosphor-hwmon](../BMC/phosphor-hwmon.md) |
| **`REMOVERCS`** | phosphor-hwmon 設定：讀取遇到列出的 errno 時只把該感測器從 D-Bus 拿掉，讀成功再加回；否則預設整個 process 結束、由 systemd 重啟 | [phosphor-hwmon](../BMC/phosphor-hwmon.md) |
| **`xyz.openbmc_project.Sensor.Value`** | 感測器讀值在 D-Bus 上的標準介面，供 Redfish / IPMI / 風扇控制取用 | [hwmon](../BMC/hwmon.md)、[openbmc_boot_flow](../BMC/openbmc_boot_flow.md) |
| **phosphor-sensor-svcs** | 感測器讀值服務（溫度、電壓、風扇轉速） | [openbmc_boot_flow](../BMC/openbmc_boot_flow.md) |
| **sensor porting 的四個環節** | hwmon → dbus-sensors → entity manager → fru device | [sensor_porting](../BMC/sensor_porting.md) |
| **感測器偵測流程** | Device Tree / JSON 設定 → Entity Manager → D-Bus 物件建立 → phosphor-hwmon 讀 `/sys/class/hwmon/hwmon*/` → 數值更新至 D-Bus → bmcweb（Redfish Sensors）與 ipmid（IPMI SDR）取用 | [openbmc_boot_flow](../BMC/openbmc_boot_flow.md) |

### 熱控

| 名詞 | 說明 | 出處 |
|---|---|---|
| **Thermal Management** | 讀溫度感測器、依策略調整風扇轉速，在「不過熱」與「不吵／省電」之間取平衡 | [thermal](../BMC/thermal.md) |
| **thermal zone** | 一個散熱分區，把一組熱源 sensor 與負責散熱的風扇綁在一起 | [thermal](../BMC/thermal.md) |
| **thermal margin vs absolute** | 控制常用「**距離上限還有多少度**」而非絕對溫度，便於跨不同元件統一調控 | [thermal](../BMC/thermal.md) |
| **failsafe** | sensor 失聯／逾時時，風扇拉到安全高轉速 | [thermal](../BMC/thermal.md)、[pid_control](../BMC/pid_control.md) |
| **phosphor-pid-control** | OpenBMC 的風扇/散熱**閉迴路控制 daemon**，依感測器讀值動態調整風扇 PWM，避免過熱也避免全速空轉 | [pid_control](../BMC/pid_control.md) |
| **PID zone** | 一個散熱分區，包含一組輸入 sensor 與輸出風扇 | [pid_control](../BMC/pid_control.md) |
| **thermal PID** | `temp -> margin/setpoint`：讀溫度算出目標 | [pid_control](../BMC/pid_control.md) |
| **fan PID** | `fan -> pwm`：以風扇轉速（RPM）為回授做閉迴路 | [pid_control](../BMC/pid_control.md) |
| **Stepwise** | 查表式的**非 PID** 控制方式 | [pid_control](../BMC/pid_control.md)、[thermal](../BMC/thermal.md) |
| **PID 參數** | `proportionalCoeff`(P)、`integralCoeff`(I)、`derivativeCoeff`(D)、`setpoint`、`samplePeriod` | [pid_control](../BMC/pid_control.md) |
| **串接式控制（cascade）** | thermal 控制器各自算出 setpoint → zone 取最大值、被 ceiling 最小值壓住、不低於 `minThermalOutput` → fan 控制器轉成 PWM。風扇迴路 100 ms、溫度迴路 1000 ms | [pid_control](../BMC/pid_control.md) |
| **`temp` vs `margin` 控制器** | `temp` 取輸入最大值（越大越熱），`margin` 取最小值（離門檻越近越熱）。因為 error＝setpoint−input，**`temp` PID 的 P／I 係數要填負數** | [pid_control](../BMC/pid_control.md) |
| **feed-forward 直通** | fan PID 設 P=I=0、FF gain=1 → output＝setpoint，thermal 層直接決定 PWM%，不做轉速閉迴路 | [pid_control](../BMC/pid_control.md) |
| **failsafe 觸發條件** | 感測器逾時、`Functional` false／critical 告警／讀值非有限數、D-Bus 物件不存在、unavailable、**margin ≤ 0**；輸出取 max(PID, failsafePercent)，`strict-failsafe-pwm` 則強制等於 | [pid_control](../BMC/pid_control.md) |
| **`Control.Mode`（fanctrl）** | `/xyz/openbmc_project/settings/fanctrl/zoneN` 的 `Manual`（切手動，swampd 停止寫 PWM）與 `FailSafe`（唯讀狀態） | [pid_control](../BMC/pid_control.md) |
| **`DbusPidZone`** | phosphor-pid-control 的 zone class，同時是 `ZoneInterface` 實作與 D-Bus 物件 `fanctrl/zoneN`；只負責讀感測器進快取、彙整 setpoint，PID 數學在控制器裡 | [pid_control_zone](../BMC/pid_control_zone.md) |
| **`Leader`（Debug.Pid）** | zone 上的 `Debug.Pid.Zone.Leader`＝目前決定風扇轉速的控制器（或 `Minimum`／`Ceiling`）；控制器上的 `Debug.Pid.ThermalPower.Leader`＝多個輸入中決定 `Input` 的那顆感測器 | [pid_control_zone](../BMC/pid_control_zone.md) |
| **`accumulateSetPoint`** | zone 選項：控制器名稱去掉第一個 `_` 前綴後同名者，setpoint **相加**而非取大（例如 stepwise 基準＋PID 微調） | [pid_control_zone](../BMC/pid_control_zone.md) |
| **redundant write** | 手動切回自動時強制重寫 PWM 一次，因為寫入端「值相同就不寫」，手動期間被改掉的 PWM 否則不會恢復 | [pid_control_zone](../BMC/pid_control_zone.md) |
| **swampd 感測器 timeout 預設值** | **fan 0（不檢查）、其他類型 2 秒**（`Sensor::getDefaultTimeout()`）；upstream `configure.md` 寫反。extsensors 由 host 推值時，推送間隔要短於 timeout | [pid_control](../BMC/pid_control.md)、[pid_control_zone](../BMC/pid_control_zone.md) |
| **dbus-sensors 門檻遲滯預設值** | 沒寫 `Hysteresis` 時是 `(MaxValue − MinValue) × 1%`；TMP421（−128～127）就是 2.55 °C，越過 40 °C 觸發、要降到 37.45 °C 以下才解除 | [dbus-sensors](../BMC/dbus-sensors.md) |
| **`/etc/entity-manager/configurations`** | entity-manager 除了 `/usr/share/...` 也讀這裡；`/etc` 是可寫 overlay，可在不重 build image 的情況下加測試設定（跨重開機會留著，用完要刪） | [dbus-sensors](../BMC/dbus-sensors.md) |
| **`PowerState` 與 `State.Host0`** | dbus-sensors 判斷主機電源寫死查 `xyz.openbmc_project.State.Host0`；多主機平台（如 bletchley 只有 Host1–6）查不到就當沒開機，設 `PowerState: On` 的感測器永遠 `Available=false` | [dbus-sensors](../BMC/dbus-sensors.md) |
| **`/etc/thermal.d/`** | swampd 的開關檔：`logging`（zone CSV log）、`tuning`（固定 setpoint 讀 `setpoint` 檔）、`corelogging`（`pidcore.*` 內部計算）、`debugging` | [pid_control](../BMC/pid_control.md) |
| **設定來源的演進** | swampd 依序找 `./config.json`、`/var/lib/swampd/config.json`、`/usr/share/swampd/config.json`（或 `--conf`）；**都找不到才改讀 Entity Manager** 產生的 D-Bus 設定（`Configuration.Pid`、`.Pid.Zone`、`.Stepwise`） | [pid_control](../BMC/pid_control.md)、[thermal](../BMC/thermal.md) |
| **phosphor-fan-presence** | 一個 repo 多支散熱 daemon：fan control（事件驅動，與 phosphor-pid-control 二擇一）、fan presence（tach／GPIO 判在位）、fan monitor（目標與實際轉速差太多標為故障）、sensor monitor（Shutdown 等級告警逾時關機） | [phosphor-fan-presence](../BMC/phosphor-fan-presence.md)、[thermal](../BMC/thermal.md)、[openbmc_boot_flow](../BMC/openbmc_boot_flow.md) |
| **hold（fan control）** | 動作對下限或目標下的鎖，其他動作不能設到它以下，直到原動作解除；多個 hold 取最高。風扇降不下來先用 `fanctl query_dump -s zones` 看 hold | [phosphor-fan-presence](../BMC/phosphor-fan-presence.md) |
| **deviation（fan monitor）** | 轉速允許偏離目標的百分比；範圍＝target×(100±deviation)/100×factor＋offset，超出範圍持續一段時間（`timebased`）或累積次數（`count`）才判故障 | [phosphor-fan-presence](../BMC/phosphor-fan-presence.md) |
| **`epow` 關機** | fan monitor 的兩段式關機：條件成立後等 `service_mode_delay`（可取消，給維修換風扇），再等 `meltdown_delay` 強制斷電（不可取消） | [phosphor-fan-presence](../BMC/phosphor-fan-presence.md) |
| **`fanctl`** | phosphor-fan-presence 的命令列工具：`status`／`get`／`set`（會停掉 fan control）／`resume`／`reload`／`dump`／`query_dump` | [phosphor-fan-presence](../BMC/phosphor-fan-presence.md) |
| **`pwm-fan`** | kernel 的風扇控制驅動 | [openbmc_boot_flow](../BMC/openbmc_boot_flow.md) |
| **Linux thermal framework** | kernel 自己的散熱框架：`/sys/class/thermal/thermal_zoneN/`、trip point、cooling device。OpenBMC 的系統風扇一般不走它，而由使用者空間 daemon 寫 hwmon `pwmN` | [thermal](../BMC/thermal.md) |
| **trip point 類型** | `active`（開風扇）、`passive`（降頻降速）、`hot`（通知 driver）、`critical`（kernel 關機） | [thermal](../BMC/thermal.md) |
| **thermal governor** | 決定越過 trip 時 cooling device 開幾檔：`step_wise`（預設）、`bang_bang`、`fair_share`、`power_allocator`（PID 分配功率預算）、`user_space` | [thermal](../BMC/thermal.md) |
| **散熱三層防線** | 晶片自保（降頻、超溫斷電）→ BMC 風扇控制 → 門檻告警與關機；BMC 控制的目標是讓第一層永遠不用出手 | [thermal](../BMC/thermal.md) |
| **`Control.ThermalMode`** | D-Bus 散熱模式介面：`Supported` 列可選模式、`Current` 為目前模式；pid-control 用 `Profiles` 對應，fan-control 切換下限表 | [thermal](../BMC/thermal.md)、[pid_control](../BMC/pid_control.md) |
| **Redfish `Chassis/.../Thermal`** | 舊版溫度與風扇資源，已由 `ThermalSubsystem`（`Fans/`、`ThermalMetrics`）取代；bmcweb 需開 `redfish-allow-deprecated-power-thermal` 才提供，預設關閉 | [thermal](../BMC/thermal.md) |

---

## 五、事件與 Log

| 名詞 | 說明 | 出處 |
|---|---|---|
| **Event Log** | OpenBMC 的事件/錯誤紀錄機制，把硬體與系統事件記成**結構化 log**，供本機除錯與遠端（Redfish）查詢 | [event_log](../BMC/event_log.md) |
| **phosphor-logging** | 核心服務，提供建立與儲存 log 的 D-Bus 介面（`xyz.openbmc_project.Logging`） | [event_log](../BMC/event_log.md)、[openbmc](../BMC/openbmc.md) |
| **log entry 欄位** | `Severity`、`Message`、時間戳、`AdditionalData`（key=value 附加資訊） | [event_log](../BMC/event_log.md) |
| **`lg2` / `elog`** | 開發者用來產生 log 的 API：`lg2::error()` 等寫 journal；event log 現行用 `lg2::commit()`，`elog`／`report` 為舊式（metadata 經 journal 傳遞、已棄用） | [event_log](../BMC/event_log.md) |
| **`lg2::commit`** | 現行建立 event log 的方式：事件定義在 phosphor-dbus-interfaces 的 `*.events.yaml`，build 時同時產生 C++ class（編譯期檢查 metadata）與 Redfish Message Registry | [event_log](../BMC/event_log.md) |
| **`Logging.Create`** | phosphor-logging 的 D-Bus method `Create(Message, Severity, AdditionalData)`，不需事先定義事件；已棄用但許多 daemon 與手動測試仍在用 | [event_log](../BMC/event_log.md) |
| **event log 上限** | build 選項 `error_cap`（Notice 以上，預設 200）與 `error_info_cap`（Informational／Debug，預設 10）；滿了建新紀錄時刪同類最舊一筆 | [event_log](../BMC/event_log.md) |
| **`redfish-dbus-log`** | bmcweb 選項，預設關閉：關閉時 Redfish EventLog 讀 journal 裡帶 `REDFISH_MESSAGE_ID` 的訊息（`/var/log/redfish`），開啟才改讀 phosphor-logging 的紀錄 | [event_log](../BMC/event_log.md)、[bmcweb](../BMC/bmcweb.md) |
| **`QuiesceOnHwError`** | phosphor-logging 設定：帶 callout 且嚴重度高於 Informational 的紀錄會擋住主機開機，`obmcutil listbootblock` 查哪筆在擋 | [event_log](../BMC/event_log.md) |
| **callout** | 嚴重事件可帶的附加資訊，**指出故障零件**：`AdditionalData` 的 `CALLOUT_INVENTORY_PATH`／`CALLOUT_DEVICE_PATH` 會產生紀錄端 `callout`、硬體端 `fault` 的 association；紀錄標為已解決時清除 | [event_log](../BMC/event_log.md) |
| **`/xyz/openbmc_project/logging/entry/*`** | D-Bus 上的 log entry 路徑，可用 `busctl` 查詢 | [event_log](../BMC/event_log.md) |
| **Redfish LogService** | 對外讀取事件的介面：`/redfish/v1/Systems/system/LogServices/EventLog/Entries`；內容來源取決於 bmcweb 的 `redfish-dbus-log` 選項 | [event_log](../BMC/event_log.md) |
| **phosphor-log-manager** | 系統事件記錄服務（SEL / Event Log） | [openbmc_boot_flow](../BMC/openbmc_boot_flow.md) |
| **phosphor-sel-logger** | 專責產生並維護 **IPMI SEL** 的服務：監聽 D-Bus 事件（sensor threshold 觸發等），寫成 IPMI SEL entry（含 sensor type、event data、時間戳） | [sel_logger](../BMC/sel_logger.md) |
| **`ipmitool sel list` / `sel clear`** | 查詢／清除 SEL 的傳統工具指令 | [sel_logger](../BMC/sel_logger.md) |
| **`/xyz/openbmc_project/Logging/IPMI`** | D-Bus 上 SEL entry 的相關路徑 | [sel_logger](../BMC/sel_logger.md) |
| **sel-logger vs phosphor-logging** | phosphor-logging 是**通用**的 OpenBMC event/error log；sel-logger 專責產生「**IPMI 相容**」的 SEL 格式 | [sel_logger](../BMC/sel_logger.md) |
| **journal / journald** | systemd 的底層 daemon log，用 `journalctl` 查看 | [event_log](../BMC/event_log.md)、[systemd](../BMC/systemd.md) |

---

## 六、開機流程

### 階段

| 階段 | 說明 | 出處 |
|---|---|---|
| **Boot ROM（Chip ROM）** | SoC 內建**不可修改**的程式碼，CPU Reset 後從固定位址開始執行（AST2600 的 reset vector 為 `0x00000000`）。初始化最基本時鐘與 SRAM、決定 boot source、把 U-Boot SPL 複製到內部 SRAM | [openbmc_boot_flow](../BMC/openbmc_boot_flow.md)、[bootup](../BMC/bootup.md) |
| **U-Boot SPL (Secondary Program Loader)** | SoC 剛上電時只有內部 SRAM（64KB ~ 256KB）容不下完整 U-Boot，因此先跑輕量 SPL：初始化 **DRAM Controller（DDR4 training）**，把 U-Boot Proper 載入 DRAM | [openbmc_boot_flow](../BMC/openbmc_boot_flow.md) |
| **U-Boot Proper** | 初始化周邊（NCSI/RGMII 網路、USB、I2C、SPI、GPIO）、讀環境變數、從 SPI Flash 讀 FIT Image、傳 DTB 給 kernel、設 kernel cmdline。可透過序列埠中斷進入 console 手動下指令 | [openbmc_boot_flow](../BMC/openbmc_boot_flow.md)、[bootup](../BMC/bootup.md) |
| **Linux Kernel** | 解壓縮 zImage → 讀 DTB 識別硬體 → 初始化驅動 → 從 MTD 掛載 SquashFS rootfs → 執行 `/sbin/init` | [openbmc_boot_flow](../BMC/openbmc_boot_flow.md)、[bootup](../BMC/bootup.md) |
| **rootfs** | 掛載根檔案系統後執行 init（OpenBMC 用 systemd），啟動 Redfish、IPMI、感測器監控等服務，BMC 正式可運作 | [bootup](../BMC/bootup.md) |

### 相關名詞

| 名詞 | 說明 | 出處 |
|---|---|---|
| **BMC boot vs Host boot** | 兩條**相互獨立**的路徑。BMC 在 Host 開機前數秒到數十秒先完成啟動，之後持續運行等待 power on 指令 | [openbmc_boot_flow](../BMC/openbmc_boot_flow.md) |
| **+5VSB（Standby Power）** | 主機板插上 AC 後 ATX 輸出的待機電壓。**BMC 先上電，Host CPU 仍 Power Off** | [openbmc_boot_flow](../BMC/openbmc_boot_flow.md) |
| **SCU (System Control Unit)** | ASPEED 的暫存器區，決定 Boot Strap（開機引腳配置），可設定從 SPI / UART / eMMC 開機 | [openbmc_boot_flow](../BMC/openbmc_boot_flow.md) |
| **`zImage`** | 壓縮過的 ARM Linux kernel image，前段的解壓縮 stub 會先把自己解開再啟動真正的 kernel | [bootup](../BMC/bootup.md)、[openbmc_boot_flow](../BMC/openbmc_boot_flow.md) |
| **`uImage`** | 含 u-boot header 的 kernel image | [bootup](../BMC/bootup.md)、[openbmc_boot_flow](../BMC/openbmc_boot_flow.md) |
| **FIT Image (Flattened Image Tree)** | 把 kernel + DTB + initramfs 打包成一個檔，OpenBMC 的標準作法 | [openbmc_boot_flow](../BMC/openbmc_boot_flow.md)、[bootup](../BMC/bootup.md) |
| **`bootcmd` / `bootargs`** | U-Boot 環境變數。典型 `flashboot` 為 `sf probe && sf read ... && bootm ${loadaddr}` | [openbmc_boot_flow](../BMC/openbmc_boot_flow.md) |
| **kernel cmdline** | 如 `console=ttyS4,115200n8`（UART console）、`rootfstype=squashfs`、`root=/dev/mtdblock4`、`rw` | [openbmc_boot_flow](../BMC/openbmc_boot_flow.md) |
| **Flash layout（典型）** | SPI Flash（通常 128MB）依序放：U-Boot SPL（~64KB）→ U-Boot Proper（~512KB）→ U-Boot Env（~64KB）→ Linux Kernel FIT Image（~8MB）→ RootFS（剩餘空間） | [openbmc_boot_flow](../BMC/openbmc_boot_flow.md) |
| **Dual Flash / Dual Image (A/B)** | Flash A 正常使用、Flash B 備援，供 OTA 更新或 Flash A 損壞時切換（fail-safe）。U-Boot 讀 GPIO 或環境變數決定從哪個 image 開機 | [openbmc_boot_flow](../BMC/openbmc_boot_flow.md)、[bootup](../BMC/bootup.md) |
| **SquashFS / UBIFS / OverlayFS** | rootfs 以 **SquashFS（唯讀，在 Flash 上）** 搭配 **UBIFS / tmpfs（可讀寫層）**，透過 **OverlayFS** 對上層呈現統一可讀寫視圖。因此**韌體更新不影響使用者設定**，**工廠重置 = 清除可讀寫層** | [openbmc_boot_flow](../BMC/openbmc_boot_flow.md) |
| **initramfs** | 開機時的暫時根檔案系統（OpenBMC 中為可選） | [openbmc_boot_flow](../BMC/openbmc_boot_flow.md) |
| **ASPEED AST2500 / AST2600** | 最常見的 BMC SoC。AST2500 為 ARM Cortex-A7、AST2600 為 Cortex-A7 雙核，OpenBMC 主線 kernel 6.x | [openbmc_boot_flow](../BMC/openbmc_boot_flow.md)、[bootup](../BMC/bootup.md) |
| **Nuvoton NPCM750 / NPCM845** | 另一系列 BMC SoC，分別為 Cortex-A9 / Cortex-A35 | [openbmc_boot_flow](../BMC/openbmc_boot_flow.md) |
| **`aspeed-i2c` / `aspeed-adc` / `aspeed-vuart`** | AST 平台的 kernel 驅動：I2C bus、電壓感測器、Virtual UART（SOL 用） | [openbmc_boot_flow](../BMC/openbmc_boot_flow.md) |
| **phosphor-state-manager** | 管理 Host 電源狀態的服務。Redfish/IPMI 的開機請求最後會由它去控制 GPIO 的 **`PWRON#`**（電源按鈕訊號） | [openbmc_boot_flow](../BMC/openbmc_boot_flow.md) |
| **Power Restore Policy** | `AlwaysOff`（BMC 就緒後 Host 保持關機）／`AlwaysOn`（自動開啟 Host）／`LastState`（恢復斷電前狀態）。IPMI 對應 Chassis `0x06`（`chassis policy always-off\|always-on\|previous`），驗證時三種都要實際拔插 AC | [openbmc_boot_flow](../BMC/openbmc_boot_flow.md)、[ipmi-validation-2](../BMC/ipmi-validation-2-commands.md) |

### systemd

| 名詞 | 說明 | 出處 |
|---|---|---|
| **systemd (PID 1)** | OpenBMC 的 init 系統，管理所有服務的啟動順序與相依關係 | [systemd](../BMC/systemd.md)、[openbmc_boot_flow](../BMC/openbmc_boot_flow.md) |
| **service / target** | systemd 的兩個基本單位：服務本身／同步點（一組服務的集合） | [systemd](../BMC/systemd.md) |
| **unit 檔案位置** | `/etc/systemd/`（設定）與 `/lib/systemd/system/`（系統 service 檔案） | [systemd](../BMC/systemd.md)、[openbmc_boot_flow](../BMC/openbmc_boot_flow.md) |
| **標準 target 順序** | `sysinit.target` → `basic.target` → `network.target` → `multi-user.target`（bmcweb、ipmid、phosphor-log-manager、entity-manager、phosphor-fan-presence…） | [openbmc_boot_flow](../BMC/openbmc_boot_flow.md) |
| **OpenBMC 特有 target** | `obmc-standby.target`（BMC 就緒、Host 仍關機）、`obmc-chassis-on@0.target`（Host 開機中）、`obmc-host-on@0.target`、`obmc-host-off@0.target` | [openbmc_boot_flow](../BMC/openbmc_boot_flow.md) |
| **target 是同步點不是程式** | target 本身什麼都不做，只表達「系統到達某階段」，讓其他 unit 掛在它上面一起被拉起。是 SysV runlevel 的一般化 | [systemd](../BMC/systemd.md) |
| **`Type=dbus`** | 服務要等到在 D-Bus 上註冊到 `BusName` 才算啟動完成。**OpenBMC 大量使用**，因為元件間的相依是 D-Bus 層級的 | [systemd](../BMC/systemd.md) |
| **unit 覆寫優先序** | `/etc/systemd/system/` > `/run/systemd/system/` > `/lib/systemd/system/`。`enable` 的實作是在 `*.target.wants/` 建 symlink | [systemd](../BMC/systemd.md) |
| **drop-in 覆寫** | 只改幾個欄位而不整份複製：`/etc/systemd/system/foo.service.d/override.conf`，用 `systemctl edit` 建立。改完要 `daemon-reload` | [systemd](../BMC/systemd.md) |
| **journald / `journalctl`** | systemd 的 log 是**二進位格式**，不能 `cat`。`-u` 看單一服務、`-b -1` 看上次開機（查重開原因）、`-k` 等同 dmesg | [systemd](../BMC/systemd.md) |
| **BMC 上 journal 預設不持久** | 常只存在 `/run/log/journal/`，**一重開就沒了**。要跨重開保留需設 `Storage=persistent`，但 flash 空間與寫入壽命有限，要一併設 `SystemMaxUse=` | [systemd](../BMC/systemd.md) |

### Flash 燒錄

| 名詞 | 說明 | 出處 |
|---|---|---|
| **MTD (Memory Technology Device)** | Linux 的 flash 裝置抽象層，rootfs 從 `/dev/mtdblockN` 掛載 | [flash](../BMC/flash.md)、[openbmc_boot_flow](../BMC/openbmc_boot_flow.md) |
| **`flashcp` / `flash_erase` / `nandwrite` / `dd`** | 更新 BMC flash 的常用工具。**`flashcp` 是首選**（一次完成擦除→寫入→驗證）；`nandwrite` 供 NAND 用（會跳過 bad block） | [flash](../BMC/flash.md) |
| **不能用 `dd` 寫 flash** | flash 寫入只能把 bit 從 1 變 0，`dd` 不會先擦除，結果是舊資料與新資料的 **bitwise AND**——看似成功實際全壞。`dd` 只適合讀出來備份 | [flash](../BMC/flash.md) |
| **`/dev/mtdN` vs `/dev/mtdblockN`** | 前者是 character device，MTD 工具用它寫；後者是 block device，可 mount 但**寫入行為受限，不要拿來寫 image** | [flash](../BMC/flash.md) |
| **erase block** | flash 不能直接覆寫，要改一個 byte 得先把整個 erase block（NOR 常見 4K／64K）擦成全 `0xFF`。`/proc/mtd` 的 `erasesize` 欄位即是 | [flash](../BMC/flash.md) |
| **更新 u-boot 的風險** | `mtd0` 是**唯一寫壞就無法用軟體救回**的區段，只能用 SPI 燒錄夾外接重燒。非必要不要更新，一定要更新先 `dd` 備份 | [flash](../BMC/flash.md) |
| **用 `dd` 拼 image** | 依 offset 把 u-boot（seek=65536）、uImage（seek=524288）、dtb（seek=12689408）分別寫進同一個 image 檔（`conv=notrunc bs=1`） | [porting_pmbus_driver](../BMC/device_driver/porting_pmbus_driver.md) |
| **上板燒錄** | `scp` image 到 BMC 的 `/var/`，再 `dd if=... of=/dev/mtdblock0 bs=64k seek=0` 後 `reboot` | [porting_pmbus_driver](../BMC/device_driver/porting_pmbus_driver.md) |

---

## 七、系統服務與網路

| 名詞 | 說明 | 出處 |
|---|---|---|
| **phosphor-networkd** | OpenBMC 的網路管理服務（daemon 名 `xyz.openbmc_project.Network`），負責 IP、DNS、hostname、VLAN、NTP 設定，並透過 D-Bus 曝露給 Redfish / IPMI | [network](../BMC/network.md) |
| **systemd-networkd** | 底層實際管理 `.network` 設定的服務 | [network](../BMC/network.md) |
| **`/xyz/openbmc_project/network/<interface>`** | 網路設定的 D-Bus 物件路徑 | [network](../BMC/network.md) |
| **Redfish `EthernetInterfaces`** | 對外讀寫網路設定的資源（static / DHCP IPv4、IPv6、gateway、DNS、hostname、MAC、VLAN） | [network](../BMC/network.md) |
| **NTP** | 與外部時間伺服器對時。**BMC 常無 RTC 電池或會漂移**，NTP 對 event log、SEL、憑證有效期的時間戳一致性很重要 | [ntp](../BMC/ntp.md) |
| **systemd-timesyncd** | 輕量 SNTP client，底層負責向 NTP server 對時 | [ntp](../BMC/ntp.md) |
| **phosphor-time-manager** | OpenBMC 的時間管理服務，D-Bus 介面為 `xyz.openbmc_project.Time.*` | [ntp](../BMC/ntp.md) |
| **TimeSyncMethod** | 時間模式：**NTP**（由 NTP server 決定，timesyncd 生效）／**Manual**（手動設定，停用 NTP） | [ntp](../BMC/ntp.md) |
| **Redfish `Managers/bmc/NetworkProtocol`** | 設定 NTP server 與 NTP 開關的資源 | [ntp](../BMC/ntp.md) |

---

## 八、除錯與測試

### 除錯

| 名詞 | 說明 | 出處 |
|---|---|---|
| **BMC 除錯的限制** | 資源有限（記憶體小、無 GUI），因此靠遠端 gdbserver 動態除錯與事後 coredump 分析 | [debug](../BMC/debug.md) |
| **`gdbserver`** | BMC 端只跑輕量的 gdbserver（`gdbserver :2345 /usr/bin/my-daemon` 或 `gdbserver :2345 --attach <pid>`），完整 gdb 跑在開發主機上 | [debug](../BMC/debug.md) |
| **cross gdb + `target remote`** | 開發主機用對應 target 的 cross gdb（如 `arm-linux-gnueabi-gdb`）連線：`target remote <bmc-ip>:2345` | [debug](../BMC/debug.md) |
| **coredump analysis** | crash 時保留 core 檔，事後 `gdb /path/to/binary /path/to/core` 再 `bt` 印 backtrace 找 crash 位置。需先 `ulimit -c unlimited` | [debug](../BMC/debug.md) |
| **debug symbol / strip** | 分析時**務必用帶 debug symbol 的未 strip 版本 binary**，backtrace 才能對應到原始碼行號 | [debug](../BMC/debug.md) |
| **`systemd-coredump` / `coredumpctl`** | OpenBMC 多以 systemd-coredump 收集 core，用 `coredumpctl list` / `coredumpctl gdb` 取用 | [debug](../BMC/debug.md) |
| **`dmesg`** | 查 kernel log，如 `dmesg \| grep -i "i2c\|aspeed\|sensor"` | [device_driver](../BMC/device_driver/device_driver.md)、[openbmc_boot_flow](../BMC/openbmc_boot_flow.md) |
| **`journalctl`** | `journalctl -b`（本次開機所有 log）、`-u bmcweb`（特定服務）、`-f`（即時追蹤） | [openbmc_boot_flow](../BMC/openbmc_boot_flow.md)、[systemd](../BMC/systemd.md) |
| **`systemctl list-units --failed`** | 列出啟動失敗的服務。也可用 `systemctl list-units "phosphor*" "obmc*" "bmcweb*"` 看 OpenBMC 服務群 | [openbmc_boot_flow](../BMC/openbmc_boot_flow.md) |
| **`std::source_location`（`lg2`）** | C++20 功能。`lg2` 用它把檔名、行號、函式名編進 binary，strip 之後仍在；journal 裡對應 `CODE_FILE`／`CODE_LINE`／`CODE_FUNC` | [agent-debug-binary-logs](../BMC/agent-debug-binary-logs.md) |
| **silent failure（無聲失敗）** | 操作失敗卻沒有留下可重試的狀態或明顯錯誤，例如設定失敗仍寫入「已完成」標記檔，之後就不再嘗試 | [agent-debug-binary-logs](../BMC/agent-debug-binary-logs.md) |

### 常見開機失敗原因

| 現象 | 可能原因 | 出處 |
|---|---|---|
| U-Boot 無輸出 | SPI Flash 損壞、Boot ROM 無法讀取 SPL | [openbmc_boot_flow](../BMC/openbmc_boot_flow.md) |
| Kernel panic | DTB 錯誤、RootFS 損壞、MTD partition 錯誤 | [openbmc_boot_flow](../BMC/openbmc_boot_flow.md) |
| bmcweb 無法連線 | 網路設定錯誤、憑證問題、服務啟動失敗 | [openbmc_boot_flow](../BMC/openbmc_boot_flow.md) |
| 感測器無數據 | entity-manager 設定檔錯誤、I2C 裝置無回應 | [openbmc_boot_flow](../BMC/openbmc_boot_flow.md) |
| IPMI 無回應 | ipmid 服務崩潰、KCS 驅動問題 | [openbmc_boot_flow](../BMC/openbmc_boot_flow.md) |

### 測試

| 名詞 | 說明 | 出處 |
|---|---|---|
| **test plan（測試計畫）** | 測試前先定義測試範圍、對象版本、測試環境（硬體平台、連線方式）、通過標準與各項 test case。**讓測試有依據且可重複** | [testing](../BMC/testing.md) |
| **functional testing（功能測試）** | 依 test plan 逐項驗證：IPMI/Redfish 指令回應、感測器讀值、遠端開關機/SOL/韌體更新流程。**偏重「行為是否符合預期輸出」，而非內部實作** | [testing](../BMC/testing.md) |
| **report（測試報告）** | 彙整每個 test case 的 pass/fail、實際結果、log 與環境資訊，作為版本是否可釋出的判斷依據 | [testing](../BMC/testing.md) |
| **stress / regression / recovery test** | 完整驗證常再加上：長時間穩定度、回歸測試、斷電/更新失敗還原 | [testing](../BMC/testing.md) |
| **Robot Framework (`robot`)** | OpenBMC 上撰寫自動化測試腳本的工具 | [testing](../BMC/testing.md) |
| **VPD（virtual power drain）** | 模擬斷電再上電（S5 → S0），比 reboot 更接近 power cycle；驗證開機時腳位狀態要和 reboot、power cycle 三種情境一起測 | [bmc-qa](../BMC/bmc-qa.md) |

### AI 輔助開發

| 名詞 | 說明 | 出處 |
|---|---|---|
| **適合用 AI 的場景** | 查 IPMI / PMBus spec、寫 driver 骨架（probe / Kconfig / Makefile 模板）、解讀 dmesg / journalctl 錯誤、理解 Yocto recipe、寫 D-Bus interface、產 Redfish 測試腳本 | [ai_bmc](../AI/ai_bmc.md) |
| **AI 產出必須驗證的三處** | ①Kernel API 版本差異大（OpenBMC 常用 5.15 / 6.1）②PMBus 的 page / phase 參數容易出錯，務必對照 datasheet ③`xyz.openbmc_project.*` 大小寫敏感，AI 常拼錯 | [ai_bmc](../AI/ai_bmc.md) |
| **證據標籤（certain／registered／candidate／observed）** | 替每條呼叫關係標明可信度：直接呼叫、被註冊的 callback、間接呼叫的可能目標、追蹤時實際看到。避免 agent 把推測當成事實 | [agent-debug-binary-logs](../BMC/agent-debug-binary-logs.md) |
| **模型檢查（model checking）** | 窮舉小模型裡所有事件順序，檢查「不誤報」與「能恢復」等性質；只保證模型涵蓋的行為 | [agent-debug-binary-logs](../BMC/agent-debug-binary-logs.md) |

---

## 九、資料中心與叢集

| 名詞 | 說明 | 出處 |
|---|---|---|
| **cluster（叢集）** | 資料中心的組織單位，透過高速網路把大量伺服器組成一個運算/儲存整體 | [data_center](../BMC/data_center.md) |
| **headnode（管理/登入節點）** | 又稱 management node 或 login node。負責使用者登入、作業排程、監控與部署，是進入叢集的入口，**通常不跑重負載運算** | [data_center](../BMC/data_center.md) |
| **compute node（運算節點）** | 實際執行運算的主力機器，數量最多。通常**無狀態（stateless）**，由 headnode 統一開機與派工 | [data_center](../BMC/data_center.md) |
| **storage node（儲存節點）** | 提供共享儲存，常搭配分散式/平行檔案系統（Ceph、Lustre、NFS），讓各 compute node 共用同一份資料 | [data_center](../BMC/data_center.md) |
| **job scheduler** | headnode 上的作業排程器，如 Slurm、PBS | [data_center](../BMC/data_center.md) |
| **out-of-band 管理** | 每個節點內建 BMC，透過獨立的管理網路（IPMI/Redfish）遠端開關機、監控感測器、更新韌體，**不必實體接觸機器** | [data_center](../BMC/data_center.md) |
| **in-band vs out-of-band telemetry** | in-band 是 host 端自己回報（OTel SDK、node_exporter），host 當機就斷；out-of-band 由 BMC 經獨立管理網路回報溫度、電源、風扇與硬體錯誤，host 當機時仍可用 | [telemetry-otel-bmc-grafana](../BMC/telemetry-otel-bmc-grafana.md) |
| **OpenTelemetry（OTel）** | CNCF 專案，2019 年由 OpenTracing 與 OpenCensus 合併；定義 telemetry 的 SDK、OTLP 協定與 Collector，**不負責儲存與視覺化** | [telemetry-otel-bmc-grafana](../BMC/telemetry-otel-bmc-grafana.md) |
| **Redfish TelemetryService** | Redfish 的 metric 報表機制：MetricDefinitions（能收什麼）、MetricReportDefinitions（收哪些、多久收）、MetricReports（實際報表）、Triggers（越限觸發）；OpenBMC 由 telemetry daemon 提供、bmcweb 對外 | [telemetry-otel-bmc-grafana](../BMC/telemetry-otel-bmc-grafana.md) |
| **LGTM stack** | Grafana Labs 的 Loki（logs）、Grafana（UI）、Tempo（traces）、Mimir（metrics）；Loki 不索引 log 內容、只索引 label，所以高基數欄位不要放進 label | [telemetry-otel-bmc-grafana](../BMC/telemetry-otel-bmc-grafana.md) |

---

## 十、開發板除錯與自動化工具

### USB 橋接與 GPIO 擴充

| 名詞 | 說明 | 出處 |
|---|---|---|
| **FT2232H** | FTDI 的 USB 2.0 High-Speed 雙通道橋接晶片，每通道可設成 UART／FIFO／MPSSE。很多 JTAG debugger 與燒錄器底層都是它 | [pyftdi-ft2232h-pca9555](../BMC/pyftdi-ft2232h-pca9555.md) |
| **MPSSE (Multi-Protocol Synchronous Serial Engine)** | FTDI 晶片內用硬體產生 SPI／I²C／JTAG 時序的引擎，讓 PC 直接當 master。**I²C 是半模擬的**，clock stretching 支援不佳 | [pyftdi-ft2232h-pca9555](../BMC/pyftdi-ft2232h-pca9555.md) |
| **pyftdi** | 純 Python 的 FTDI 驅動（走 libusb，不需 D2XX）。裝置以 URL 定址如 `ftdi://ftdi:2232h/1`，**channel 是 1-based** | [pyftdi-ft2232h-pca9555](../BMC/pyftdi-ft2232h-pca9555.md) |
| **`ftdi_sio`** | Linux 自動把 FTDI 綁成 `/dev/ttyUSBx` 的 kernel driver，會讓 pyftdi 開不起來；要 unbind 或寫 udev rule | [pyftdi-ft2232h-pca9555](../BMC/pyftdi-ft2232h-pca9555.md) |
| **PCA9555 / TCA9555** | 16-bit I²C GPIO expander，位址 `0x20`–`0x27`；暫存器 Input／Output／Polarity Inversion／Configuration（1 = input）；INT# 在 input 變化時拉低 | [pyftdi-ft2232h-pca9555](../BMC/pyftdi-ft2232h-pca9555.md) |
| **push-pull vs quasi-bidirectional** | PCA9555 輸出是 push-pull；PCF8574 是 quasi-bidirectional，行為不同別混用 | [pyftdi-ft2232h-pca9555](../BMC/pyftdi-ft2232h-pca9555.md) |
| **board farm / 測試治具** | 用軟體撥 reset、power enable、boot strap、按鍵模擬，讓 CI 能自動重開、進 fastboot 或 download mode | [pyftdi-ft2232h-pca9555](../BMC/pyftdi-ft2232h-pca9555.md) |

### 序列埠轉發

| 名詞 | 說明 | 出處 |
|---|---|---|
| **com0com** | Windows 開源虛擬 null-modem 驅動，成對建立虛擬 COM（`CNCA0 ↔ CNCB0`）。官方 x64 driver 未簽名，Win10/11 要用社群 signed build 或 test signing | [com0com-com2tcp](../BMC/com0com-com2tcp.md) |
| **com2tcp / hub4com** | com0com 附帶工具：com2tcp 把 COM 橋接到 TCP（client 或 server）；hub4com 可一對多分流 | [com0com-com2tcp](../BMC/com0com-com2tcp.md) |
| **`EmuOverrun=yes`** | com0com 參數，**建議打開**；否則沒人讀的那端 buffer 滿了會把寫入端卡死。`EmuBR` 則是真的模擬 baud 速率 | [com0com-com2tcp](../BMC/com0com-com2tcp.md) |
| **RFC2217** | telnet 序列埠控制協定，可遠端協商 baud rate、流控、DTR/RTS | [com0com-com2tcp](../BMC/com0com-com2tcp.md) |
| **ser2net / socat / tty0tty** | Linux 對應端：ser2net 與 socat 把實體序列埠開成 TCP server；`socat pty pty` 或 tty0tty 做虛擬對 | [com0com-com2tcp](../BMC/com0com-com2tcp.md) |

### 影像串流

| 名詞 | 說明 | 出處 |
|---|---|---|
| **RTSP** | 串流的**訊令面**（`DESCRIBE`／`SETUP`／`PLAY`），本身不搬影像；影像走 RTP、品質回饋走 RTCP。瀏覽器不能直接播 | [mediamtx-rtsp-onvif](../BMC/mediamtx-rtsp-onvif.md) |
| **ONVIF** | IP camera 的跨廠牌控制面標準（SOAP/XML over HTTP），`GetProfiles` → `GetStreamUri` 問出串流位址，免記各廠 RTSP 路徑 | [mediamtx-rtsp-onvif](../BMC/mediamtx-rtsp-onvif.md) |
| **WS-Discovery** | ONVIF 的裝置探索：UDP 多播到 `239.255.255.250:3702`。**跨不了 VLAN 與 Docker bridge** | [mediamtx-rtsp-onvif](../BMC/mediamtx-rtsp-onvif.md) |
| **ONVIF 401 與時間差** | WS-UsernameToken digest 用 UTC 時間簽章，相機時間差超過約 5 秒就認證失敗，先對時 | [mediamtx-rtsp-onvif](../BMC/mediamtx-rtsp-onvif.md) |
| **MediaMTX** | Go 寫的單一 binary 媒體 server／proxy（前身 rtsp-simple-server），收 RTSP／RTMP／SRT／WebRTC，轉出 RTSP／HLS／WebRTC 等；預設 remux 不轉碼 | [mediamtx-rtsp-onvif](../BMC/mediamtx-rtsp-onvif.md) |
| **`sourceOnDemand`** | MediaMTX 設定：沒有 client 時不連相機，省頻寬與相機連線數 | [mediamtx-rtsp-onvif](../BMC/mediamtx-rtsp-onvif.md) |
| **TCP interleaved** | RTP 改走 RTSP 的 TCP 連線，解 NAT／丟包破圖（`rtsp_transport=tcp`、`sourceProtocol: tcp`） | [mediamtx-rtsp-onvif](../BMC/mediamtx-rtsp-onvif.md) |

### 指標管線

| 名詞 | 說明 | 出處 |
|---|---|---|
| **textfile collector** | node_exporter 功能：script 把 Prometheus exposition 格式寫成 `.prom` 檔，被抓取時一起吐出。**要先寫 tmp 再 `mv`**，避免讀到半成品 | [metrics-stack-notes](../BMC/metrics-stack-notes.md) |
| **VictoriaMetrics** | Prometheus 相容的時序資料庫，支援 PromQL／MetricsQL，壓縮率高；配套 vmagent／vmalert。可用 `/api/v1/import/prometheus` 直接 push | [metrics-stack-notes](../BMC/metrics-stack-notes.md) |
| **label cardinality** | 不要把 commit hash、build number 當 label，會炸掉 TSDB；label 只放低基數維度 | [metrics-stack-notes](../BMC/metrics-stack-notes.md) |
| **gauge vs counter** | 「最後一次的值」（build duration、image size）用 gauge；累計次數才用 counter | [metrics-stack-notes](../BMC/metrics-stack-notes.md) |

### 設備租約

| 名詞 | 說明 | 出處 |
|---|---|---|
| **capability / transport class** | 設備「有什麼能力」（`uart0`、`adb`、`jtag`、`power`…，一平台一 driver，開放集合）與「怎麼送到 client」（byte-stream／usb-device／tcp-service／rpc，**只有四種**、核心實作一次）的兩層拆分 | [device-lease-design](../BMC/device-lease-design.md) |
| **composite lease** | 一個 request 內的多個 capability **原子發放、整組排隊**，避免 A 拿 uart 等 jtag、B 拿 jtag 等 uart 的死鎖 | [device-lease-design](../BMC/device-lease-design.md) |
| **控制平面 / 資料平面分離** | 中央只發租約與短期 token，byte 流 client ↔ agent 直連；中央重啟不會踢掉正在 debug 的 session | [device-lease-design](../BMC/device-lease-design.md) |
| **lease epoch** | 每次發租約單調 `+1`，agent 只認最新；時鐘不同步或 token 重放時的最後防線 | [device-lease-design](../BMC/device-lease-design.md) |
| **USB/IP** | `usbip bind`／`attach` 把 USB 裝置搬到遠端主機，工具免改；但每個 USB transfer 都要過一次 RTT，跨網段 JTAG 會掉速 | [device-lease-design](../BMC/device-lease-design.md) |
| **`ADB_SERVER_SOCKET`** | 讓 adb client 改連指定的 server（如本地 proxy）；adb protocol 無認證，proxy 可過濾 `host:devices`／`host:transport`／`host:kill` | [device-lease-design](../BMC/device-lease-design.md) |
| **selector 租用** | 用條件（arch、具備哪些 capability、tag）租設備而不是寫死機器編號；agent 註冊時上報自己的 capability，由 lease service 匹配，排隊效率遠優於 CI 硬編 `dut-233` | [device-lease-design](../BMC/device-lease-design.md) |
| **TTL 雙邊生效 + 寬限期** | agent 自己倒數 TTL（建議 120s / heartbeat 30s / 寬限 30s），不等中央來叫它放；斷線先進寬限期讓人帶同一 `lease_id` 重連，逾時才回收並跑 `Release()` + `Reset()` | [device-lease-design](../BMC/device-lease-design.md) |
| **`ConflictsWith()`** | driver 宣告「這個 capability 不能和誰同時被別人持有」——JTAG halt 住 CPU 時別人斷電會卡死、FPGA 的 flash 與 jtag 共用同一顆 probe；核心不可能知道這些，只能放 driver | [device-lease-design](../BMC/device-lease-design.md) |
