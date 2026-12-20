# Entity Manager

entity-manager 是 OpenBMC 裡負責「**這台機器現在插了哪些硬體**」的服務。它本身不讀感測器、也不控制風扇，只做一件事：依 JSON 設定檔判斷哪些硬體存在，再把這些硬體的設定發佈到 D-Bus，讓其他 daemon 照著去工作。

這篇講它的設計與運作。實際移植感測器時怎麼跟 hwmon、FruDevice、dbus-sensors 串起來，見 [sensor_porting](./sensor_porting.md)。

## 要解決的問題

一台伺服器的硬體組合不是固定的：

- 同一張主機板可能搭配 1U 或 2U 機殼，風扇數量不同。
- PSU 可以插 2 顆或 4 顆，型號也可能來自不同廠商。
- 背板、riser、PCIe 卡都可以換。

如果把「有哪些感測器、各在哪條 I2C bus 上」寫死在韌體或 device tree 裡，每種組合都要出一版 image。entity-manager 改成**執行期偵測**：image 裡放進所有支援硬體的描述，開機後看實際偵測到什麼，才啟用對應的那幾份。

上游 README 列的目標也是這個方向：縮短移植新平台的時間、減少平台之間不同的程式碼、讓數百種平台與元件長期可維護。

## 三個角色

entity-manager 的架構把工作拆成三種角色，它自己只佔中間一格：

```text
偵測者 (detector)              entity-manager                 反應者 (reactor)
───────────────               ──────────────                 ────────────────
fru-device   ──┐                                          ┌── dbus-sensors
peci-pcie    ──┼─ D-Bus ─→  比對 JSON 的 Probe  ─ D-Bus ─→ ├── phosphor-pid-control
smbios-mdr   ──┤            命中就發佈 Exposes             ├── bmcweb / ipmid
gpio-presence──┘                                          └── ...
```

- **偵測者**：把「看到了什麼」放上 D-Bus。最常用的是同 repo 的 **fru-device**，它掃所有 I2C bus 找 IPMI FRU EEPROM 並解析內容。其他例子有 peci-pcie（透過 CPU 讀 PCIe 裝置清單）、smbios-mdr（讀 BIOS 給的 SMBIOS table）、gpio-presence（看 presence GPIO 腳位）。
- **entity-manager**：拿偵測者的 D-Bus 資料去比對每份 JSON 的 `Probe`，成立就把該份 JSON 的 `Exposes` 發佈到 D-Bus。
- **反應者**：讀取這些設定並真正去做事。dbus-sensors 依設定建立感測器並輪詢讀值；phosphor-pid-control 依設定建立風扇控制迴路。

上游明確把兩件事劃在範圍外：entity-manager **不直接偵測硬體**，也**不直接管理任何裝置**。這讓它保持小而通用；要支援新的偵測方式，就寫一個新的偵測者 daemon，把結果放上 D-Bus 即可。

一個 daemon 也可以同時是兩種角色。例如熱插拔背板的 daemon，既對「背板被偵測到」做反應，又負責回報上面插了哪些硬碟。

## 三個名詞

| 名詞 | 意思 |
|---|---|
| **Entity** | 一個實體上獨立、可被偵測、可被插拔的元件，例如一張主機板、一顆 PSU、一張 PCIe 卡。上游刻意不用 FRU、Component、Assembly，因為這些詞在業界已有更窄的定義 |
| **Exposes** | Entity 提供的功能，一個 Entity 通常有多筆。例如一顆 TMP75 溫度感測器、一組 PID 參數、一個風扇接頭 |
| **Probe** | 偵測這個 Entity 的規則，通常寫成「某個 D-Bus 介面上有沒有符合條件的物件」 |

## 設定檔長什麼樣子

上游原則是**一個實體硬體型號一份 JSON**，即使內容重複也一樣。理由是硬體的毛病會陸續被發現，分開放可以讓每次修改只影響那一款硬體，也讓「某某裝置有沒有支援」一眼就查得到。

一份主機板設定檔的骨架：

```json
{
  "Name": "Example Baseboard",
  "Type": "Board",
  "Probe": "xyz.openbmc_project.FruDevice({'BOARD_PRODUCT_NAME': 'EXAMPLE-MB'})",
  "Exposes": [
    {
      "Name": "Inlet Temp",
      "Type": "TMP75",
      "Bus": 6,
      "Address": "0x49",
      "Thresholds": [
        { "Direction": "greater than", "Name": "upper critical",
          "Severity": 1, "Value": 55 }
      ]
    },
    {
      "Name": "Fan connector 1",
      "Type": "IntelFanConnector",
      "Pwm": 1,
      "Tachs": [1]
    }
  ]
}
```

頂層欄位：

| 欄位 | 作用 |
|---|---|
| `Name` | 人看的名字，也會變成 D-Bus object path 的一段 |
| `Type` | Entity 類型，如 `Board`、`Chassis`、`PowerSupply` |
| `Probe` | 偵測條件，成立時這份設定才生效；寫 `"TRUE"` 代表永遠套用 |
| `Exposes` | 這個 Entity 上的裝置陣列。每筆的 `Type` 決定由哪個反應者處理、用哪份 schema 驗證 |
| `Extra` | 需要同一介面多個實例時用（例如 eth0、eth1 各有 MAC），每筆掛在自己的子路徑 |

`Exposes` 內常見的輔助欄位：

- **`Status: "disabled"`**：預設不啟用，等別的設定來接上。
- **`Bind*`**（如 `BindConnector`）：這筆不完整，要跟另一份設定裡同名的紀錄合起來。典型例子是風扇：**風扇接頭在主機板上，風扇本體屬於機殼**，所以機殼的 JSON 寫 `"BindConnector": "Fan connector 1"`，兩邊都被偵測到時才組成一顆完整的風扇。
- **`DisableNode`**：把另一個 Entity 的狀態設成 disabled。

### 模板變數

同一款硬體在系統裡可能出現多次，例如兩片相同的背板插在不同 I2C bus 上。設定檔可以用模板變數，在 Probe 成功時才代換：

| 變數 | 代換成 |
|---|---|
| `$bus` | 偵測到的 FRU 所在的 I2C bus 編號 |
| `$address` | 該 FRU 的 7-bit I2C 位址 |
| `$index` | 執行期分配的流水號，讓相同裝置各有唯一名字 |

所以背板 JSON 可以寫 `"Name": "Backplane $index"`、感測器寫 `"Bus": "$bus"`，一份檔案就能涵蓋插在任何位置的同款背板。

## Probe 語法

最常見的 Probe 是比對 fru-device 解析出的欄位：

```json
"Probe": "xyz.openbmc_project.FruDevice({'BOARD_PRODUCT_NAME': '.*WFT'})"
```

意思是：D-Bus 上**至少有一個物件**實作 `xyz.openbmc_project.FruDevice` 介面，而且列出的屬性**全部**符合。字串值是用 regex 比對（上例的 `.*WFT`），數字與布林值則比對是否相等。

可以組合多個條件：

| 寫法 | 意思 |
|---|---|
| `A AND B`、`A OR B` | 邏輯組合 |
| `NOT A` | A 不成立時為真 |
| `( ... )` | 分組 |
| `FOUND('Some Board')` | 名為 `Some Board` 的設定已經 Probe 成功 |
| `TRUE`、`FALSE` | 常數 |
| 結尾加 `MATCH_ONE` | 多個裝置都符合時只保留最後一個 |

長的 Probe 可以寫成字串陣列，載入時會用空白串成一句：

```json
"Probe": [
  "xyz.openbmc_project.FruDevice({'BOARD_PRODUCT_NAME': 'FAN-BOARD'})",
  "AND",
  "FOUND('Example Baseboard')"
]
```

**最容易踩的雷：`AND` 和 `OR` 沒有優先順序，嚴格從左到右計算。** `A OR B AND C` 會被當成 `(A OR B) AND C`，跟多數程式語言不同。上游保留這個行為，是因為既有平台的設定檔已經依賴它（常見寫法是「幾種 FRU 之一符合，**而且**主機板已找到」）。新寫的 Probe 混用兩種運算子時，直接加括號，別依賴從左到右的規則。

`FOUND()` 讓設定之間形成依賴鏈：機殼 JSON 可以寫成「主機板已被找到才檢查我」。另外 `NOT` 不能接在 `FOUND()` 或括號分組前面，因為 `FOUND()` 的結果取決於當下哪些設定已經成功，否定它沒有穩定的意義。語法錯誤的 Probe 在載入時就會被拒絕並記 log，那份設定不會生效。

## 執行流程

1. **載入設定**：讀取 `/usr/share/entity-manager/configurations/` 與 `/etc/entity-manager/configurations/` 下的 JSON。這些檔案預設在 build 時就用 `schemas/` 裡的 JSON schema 驗證過（執行期驗證是另一個預設關閉的選項），Probe 寫錯的設定則在載入時被拒絕。
2. **收集 Probe 用到的介面**：例如 `xyz.openbmc_project.FruDevice`，之後只對這些介面的變化有反應。
3. **掃描**：查詢 D-Bus 上這些介面的物件，逐一評估每份設定的 Probe。成功的設定若有 `FOUND()` 依賴，會讓其他設定在下一輪接著成立。
4. **發佈**：把成功的設定與其 `Exposes` 放上 D-Bus，同時把整份結果寫到 `/var/configuration/system.json`。
5. **持續監聽**：訂閱 `InterfacesAdded`、`InterfacesRemoved`、`NameOwnerChanged` 與相關物件的 `PropertiesChanged`。有變化就重新掃描。

幾個實作細節值得知道：

- **重新掃描有 500 ms 的 debounce**。fru-device 開機時會一口氣丟出大量物件，若每個都觸發一次掃描會很浪費，所以等訊號平息後才掃。
- **開機時參考上次的結果**。韌體版本沒變時，entity-manager 啟動會載入上次存下的 `system.json` 當基準。這次掃描命中、而且 key 跟快取相同的裝置，**直接沿用快取裡那筆紀錄**，不重新讀 JSON。快取裡有、這次沒命中的裝置，掃描完成約 10 秒後記錄為「裝置被移除」。這個快取由 build 選項 `new-device-detection` 控制，預設開啟。副作用見下方實測。
- **只做最小變動**。上游需求寫明支援多次偵測，例如主機上電、硬碟或 PSU 熱插拔，每次只新增或移除有變化的部分，不會整個重建。
- **可以手動觸發**：entity-manager 在 D-Bus 上提供 `ReScan` method。它只用啟動時載入的設定重跑一次 Probe，**不會重讀設定檔**。

## D-Bus 上的樣子

entity-manager 的 service name 是 `xyz.openbmc_project.EntityManager`，物件放在 inventory 底下，路徑規則是：

```text
/xyz/openbmc_project/inventory/system/<Type 小寫>/<Name>/<Exposes 的 Name>
```

空白等不能出現在 object path 的字元會被換成底線。前面範例會產生：

```text
/xyz/openbmc_project/inventory/system/board/Example_Baseboard
/xyz/openbmc_project/inventory/system/board/Example_Baseboard/Inlet_Temp
/xyz/openbmc_project/inventory/system/board/Example_Baseboard/Fan_connector_1
```

各層會帶的介面：

| 物件 | 介面 | 內容 |
|---|---|---|
| Entity（`.../board/Example_Baseboard`） | `xyz.openbmc_project.Inventory.Item.Board` 等 | 說明這是什麼硬體，型別與 Redfish 對齊 |
| Entity | `xyz.openbmc_project.Configuration.Probe` | 這份設定的 `Name`、`Type`，以及當初靠哪些 Probe 命中 |
| Exposes 項目 | `xyz.openbmc_project.Configuration.<Type>` | JSON 裡的簡單欄位逐一變成 property，例如 `Configuration.TMP75` 上有 `Bus`、`Address` |
| Exposes 項目 | `xyz.openbmc_project.Configuration.Object` | 沒有 property，讓其他服務不必知道 Type 也能找到所有 Exposes 物件 |

反應者就是靠 `Configuration.<Type>` 這個介面名稱認領工作：dbus-sensors 裡處理溫度的 daemon 監聽 `Configuration.TMP75` 等介面出現，看到就讀 `Bus`、`Address` 去建立感測器。

常用的檢查指令：

```bash
# 看 entity-manager 發佈了哪些物件
busctl tree xyz.openbmc_project.EntityManager

# 看某個 Exposes 項目的設定值
busctl introspect xyz.openbmc_project.EntityManager \
  /xyz/openbmc_project/inventory/system/board/Example_Baseboard/Inlet_Temp

# 看 fru-device 解析出的 FRU 欄位（Probe 比對的就是這些）
busctl tree xyz.openbmc_project.FruDevice

# 看完整的偵測結果
cat /var/configuration/system.json

# 手動要求重新掃描
busctl call xyz.openbmc_project.EntityManager \
  /xyz/openbmc_project/EntityManager xyz.openbmc_project.EntityManager ReScan
```

## entity-manager 自己建立的 I2C 裝置

雖然原則上它不管理裝置，但有少數 `Exposes` 類型 entity-manager 會自己動手：**EEPROM（`EEPROM_24C02` 等）、I2C mux（`PCA9548Mux` 等），以及部分 ADC、GPIO expander、電源晶片**。做法是往 `/sys/bus/i2c/devices/i2c-<Bus>/new_device` 寫入「驅動名稱 位址」，請 kernel 在那個位址實例化裝置並綁上驅動。

這解決了一個雞生蛋的問題：mux 後面的 bus 要等 mux 驅動起來才存在，而 mux 本身又是 Probe 成功後才知道有沒有。由 entity-manager 動態建立 mux，fru-device 才看得到 mux 後面的 EEPROM，接著觸發下一輪 Probe。這也是為什麼用 entity-manager 的平台，device tree 裡通常只描述固定存在的 I2C 控制器，可插拔元件上的晶片留給執行期處理。

## 設定檔要放哪裡

上游的 [CONFIG_FORMAT](https://github.com/openbmc/entity-manager/blob/master/CONFIG_FORMAT.md) 講得很直接：

- **設定檔不是穩定的 ABI**。schema 會為了簡化而改，上游會同步更新 repo 裡所有設定檔，但不會管 repo 外的。
- 因此**不建議把設定檔放在 OpenBMC 的 meta layer**，而是直接 upstream 到 entity-manager 的 `configurations/`，依廠商分資料夾。
- 新增、搬移、刪除設定檔後要跑 `scripts/generate_config_list.sh`，讓 meson 知道要安裝哪些檔案。

另一條寫設定的原則：**只描述平台之間不同、而且執行期偵測不到的東西**。逾時、協定版本這類可以用一個通用預設值的參數，不該做成設定欄位。設定檔寫起來要簡單，複雜度寧可放進反應者，因為設定檔數量隨平台數線性成長，反應者的數量則越來越少新增。

## 除錯：感測器沒出現時

從偵測鏈的上游往下查：

1. **fru-device 有沒有讀到 FRU？** `busctl tree xyz.openbmc_project.FruDevice` 裡沒有你的板子，就是 EEPROM 沒燒、位址不對、或 mux 沒建起來。
2. **Probe 字串有沒有對上？** 比對 FRU 欄位實際值與 JSON 裡的條件。注意字串是 regex，`.`、`(` 等字元有特殊意義。
3. **設定有沒有被載入？** journal 裡會記 Probe 語法錯誤，那份設定就整個不生效；自己加的 JSON 也要確認有通過 build 時的 schema 驗證、有裝進 image。
4. **混用 AND / OR？** 確認從左到右的計算結果是你要的，不確定就加括號。
5. **entity-manager 有沒有發佈？** 看 `busctl tree xyz.openbmc_project.EntityManager` 或 `/var/configuration/system.json`。
6. **反應者有沒有接手？** 設定已在 D-Bus 上但沒有感測器，問題就在 dbus-sensors 那層，例如 `Type` 拼錯或該 daemon 沒裝進 image。

## 在 QEMU bletchley 上實測

環境：OpenBMC CI 的 bletchley image（`3.2.0-dev`，2026-12）跑在 QEMU 裡，entity-manager 原始碼對照 commit 9ec4d47。取得 image 與開機的方法見 [dbus-sensors 的實測](./dbus-sensors.md#在-qemu-bletchley-上實測)。

### 偵測鏈斷在第一環

```console
root@bletchley:~# busctl tree --list xyz.openbmc_project.FruDevice
/
/xyz
/xyz/openbmc_project
/xyz/openbmc_project/FruDevice
```

FruDevice 什麼都沒掃到：QEMU 模擬的 EEPROM 裡沒有合法的 IPMI FRU 內容。bletchley 主機板的設定檔 Probe 寫的是 `FruDevice({'BOARD_PRODUCT_NAME': ...})`，所以主機板、以及用 `FOUND('Bletchley Baseboard')` 依附它的機殼設定（風扇、PID）全部不會成立。這正是除錯清單的第 1 步。

### 唯一命中的設定：front panel

開機後 entity-manager 只發佈了一份設定：

```console
root@bletchley:~# journalctl -u xyz.openbmc_project.EntityManager -o short-monotonic | grep -v MESSAGE_ID
[   63.02] systemd[1]: Starting Entity Manager...
[   69.74] systemd[1]: Started Entity Manager.
[   81.13] entity-manager[970]: Clearing previous configuration
[   82.80] entity-manager[970]: Probe path added: /xyz/openbmc_project/inventory/system/chassis0/frontpanel probed_by /xyz/openbmc_project/inventory/system/board/Bletchley_Front_Panel_Board boards config
[   84.59] entity-manager[970]: Inventory Added: Bletchley Front Panel Board
```

上游 `bletchley_frontpanel.json` 有兩份同名設定，Probe 不是看 FRU，而是看 `Inventory.Decorator.Asset` 的 `Model`：

```json
"Probe": "xyz.openbmc_project.Inventory.Decorator.Asset({'Model': 'Bletchley_FPB_SI7021'})"
```

（另一份比對 `Bletchley_FPB_HDC1080`，Exposes 換成 HDC1080。）這個 `Model` 屬性由 settings daemon 提供，而且可寫：

```console
root@bletchley:~# busctl get-property xyz.openbmc_project.Settings \
    /xyz/openbmc_project/inventory/system/chassis0/frontpanel \
    xyz.openbmc_project.Inventory.Decorator.Asset Model
s "Bletchley_FPB_SI7021"
```

所以偵測者不一定是 fru-device，**任何放上 D-Bus 的屬性都能當 Probe 的依據**。

發佈出來的物件與介面：

```console
root@bletchley:~# busctl tree --list xyz.openbmc_project.EntityManager
/xyz/openbmc_project/EntityManager
/xyz/openbmc_project/inventory/system/board/Bletchley_Front_Panel_Board
/xyz/openbmc_project/inventory/system/board/Bletchley_Front_Panel_Board/FRONT_PANEL_TEMP
```

| 物件 | 介面（省略 `xyz.openbmc_project.`） |
|---|---|
| `.../board/Bletchley_Front_Panel_Board` | `Inventory.Item.Board`、`Configuration.Probe`（Name、Probe、Type）、`Association.Definitions`、`AddObject` |
| `.../FRONT_PANEL_TEMP` | `Configuration.Object`、`Configuration.SI7020`、`Configuration.SI7020.Thresholds0`～`Thresholds3` |
| `/xyz/openbmc_project/EntityManager` | `EntityManager`（method `ReScan`） |

幾個細節：

- **門檻陣列被拆成 `Thresholds0..3` 四個介面**，每個都有 `Direction`、`Name`、`Severity`、`Value` 等 property 和一個 `Delete` method。
- **Association 記下是誰讓它成立的**：`"probing" "probed_by" "/xyz/openbmc_project/inventory/system/chassis0/frontpanel"`，就是 journal 那行「Probe path added」。
- `/var/configuration/system.json` 存的是**代換後**的結果：JSON 裡的 `"Address": "0x40"` 變成 `"Address": 64`。同目錄的 `version` 檔是韌體版本的 hash，用來判斷快取能不能用。

### 改 Probe 依據的屬性：約 0.5 秒換一份設定

把 `Model` 改成另一個值：

```console
root@bletchley:~# busctl set-property xyz.openbmc_project.Settings \
    /xyz/openbmc_project/inventory/system/chassis0/frontpanel \
    xyz.openbmc_project.Inventory.Decorator.Asset Model s Bletchley_FPB_HDC1080
```

```text
[  126.04] Probe path added: .../chassis0/frontpanel probed_by .../board/Bletchley_Front_Panel_Board boards config
[  126.43] Inventory Removed: Bletchley Front Panel Board
[  126.52] Inventory Added: Bletchley Front Panel Board
```

`PropertiesChanged` 觸發重新掃描（中間有 500 ms debounce），SI7021 那份不再成立、HDC1080 那份成立。`FRONT_PANEL_TEMP` 上的介面從 `Configuration.SI7020` 換成 `Configuration.HDC1080`，`system.json` 也同步改寫。兩份設定同名，所以 log 看起來像同一塊板子被拔掉又插回去。

`system.json` 的頂層 key 也跟著變了（`1140524171` → `2194451401`）。Probe 命中 D-Bus 物件的紀錄，key 是「probe 名稱 + 命中物件內容」的 hash；Probe 寫 `TRUE` 的紀錄，key 直接是設定的 `Name`（如 `"Demo A"`）。

### 自己加設定測 Probe 語法

在可寫的 `/etc/entity-manager/configurations/` 放一份測試設定：

```json
[
  {"Name": "Demo A", "Probe": "TRUE", "Type": "Board",
   "Exposes": [{"Name": "DEMO_EEPROM", "Type": "EEPROM_24C02", "Bus": 13, "Address": "0x57"}]},
  {"Name": "Demo B", "Probe": "FOUND('Demo A')", "Type": "Board", "Exposes": []},
  {"Name": "Demo Prec", "Probe": ["TRUE", "OR", "FALSE", "AND", "FALSE"], "Type": "Board", "Exposes": []},
  {"Name": "Demo Missing", "Probe": "FOUND('No Such Board')", "Type": "Board", "Exposes": []}
]
```

另外放兩個故意寫壞的檔案：`bad.json` 的 Probe 是 `"FOUND("`，`broken.json` 根本不是合法 JSON。重啟 entity-manager 後：

```text
Inventory Added: Demo A
Inventory Added: Demo B
Probe statement failed to parse: FOUND(
invalid Probe statement in configuration 'Demo Bad'
syntax error in /etc/entity-manager/configurations/broken.json
```

| 設定 | 結果 | 說明 |
|---|---|---|
| Demo A | 成立 | `TRUE` 永遠成立 |
| Demo B | 成立 | `FOUND('Demo A')` 依附 A |
| Demo Prec | **不成立** | `TRUE OR FALSE AND FALSE` 從左到右算是 `(TRUE OR FALSE) AND FALSE` = false；照一般優先順序會是 true |
| Demo Missing | 不成立 | 依附的設定不存在，不會記 log |
| Demo Bad／broken.json | 跳過 | 只跳過那一份，其他設定照常；daemon 不會掛掉 |

Demo A 的 `EEPROM_24C02` 會由 entity-manager 自己建立 I2C 裝置，kernel 也接上了 at24 驅動：

```console
root@bletchley:~# cat /sys/bus/i2c/devices/13-0057/name
24c02
root@bletchley:~# dmesg | grep 13-0057
[  215.63] at24 13-0057: supply vcc not found, using dummy regulator
```

### 執行期改值會留在快取裡

Exposes 的 property 大多可寫。把門檻從 40 改成 50：

```console
root@bletchley:~# busctl set-property xyz.openbmc_project.EntityManager \
    /xyz/openbmc_project/inventory/system/board/Bletchley_Front_Panel_Board/FRONT_PANEL_TEMP \
    xyz.openbmc_project.Configuration.SI7020.Thresholds0 Value d 50
```

`system.json` 立刻寫入 `"Value": 50.0`。重啟 entity-manager 後讀回來**還是 50**，而且 journal 沒有再印 `Inventory Added`。因為這些紀錄已在快取裡，裝置再次命中時直接沿用快取。

### 坑：改了 JSON 卻沒生效

反過來說，快取也會蓋掉你對 JSON 的修改。實驗：

1. `/etc/entity-manager/configurations/c.json` 放一份 `TRUE` probe，Exposes 是 `TMP75` 位址 `0x48`。重啟後 D-Bus 上 `Address` 是 `t 72`（0x48）。
2. 把檔案裡的 `0x48` 改成 `0x49`，重啟 entity-manager，`Address` **還是 `t 72`**。
3. 停掉 entity-manager、刪掉 `/var/configuration/system.json` 再啟動，`Address` 才變成 `t 73`，前面改成 50 的門檻也回到 JSON 寫的 40。

```bash
systemctl stop xyz.openbmc_project.EntityManager
rm /var/configuration/system.json
systemctl start xyz.openbmc_project.EntityManager
```

判斷快取能不能用，看的是韌體版本，不是設定檔內容。正式更新韌體時版本會變、快取自然失效；**在板子上直接改 JSON 測試時，要記得清快取**。

### 移除設定與 ReScan

刪掉 `/etc/entity-manager/configurations/` 下的測試檔後：

- **只呼叫 `ReScan` 沒用**：5 秒後 Demo A／B 還在 D-Bus 上。`ReScan` 只是用啟動時載入的設定重跑 Probe，不重讀檔案。
- **重啟 entity-manager**：3 秒內 Demo 物件已從 D-Bus 消失，之後 `system.json` 裡也沒有了；約 15 秒後（掃描完成再等 10 秒）journal 才補記 `Inventory Removed: Demo A`。
- **entity-manager 建立的 `13-0057` 還在**：設定消失時它不會把 I2C 裝置刪掉，要自己往 `delete_device` 寫位址。

其他 daemon 怎麼接手 front panel 的設定（hwmontemp 建感測器、門檻事件），見 [D-Bus 筆記](../Linux/dbus.md) 與 [dbus-sensors](./dbus-sensors.md)。在這個 QEMU 環境裡，hwmontemp 換設定後印出 `Sensor name: FRONT_PANEL_TEMP, reading error!`，讀不到值。

## 參考

- entity-manager repo：https://github.com/openbmc/entity-manager
- 設定檔格式：https://github.com/openbmc/entity-manager/blob/master/CONFIG_FORMAT.md
- Probe 語法：https://github.com/openbmc/entity-manager/blob/master/docs/probe_grammar.md
- D-Bus API：https://github.com/openbmc/entity-manager/blob/master/docs/entity_manager_dbus_api.md
- 入門範例 My First Sensors：https://github.com/openbmc/entity-manager/blob/master/docs/my_first_sensors.md

相關筆記：[dbus-sensors](./dbus-sensors.md)、[sensor_porting](./sensor_porting.md)、[fru](./fru.md)、[hwmon](./hwmon.md)、[pid_control](./pid_control.md)、[hotplug](./hotplug.md)、[dbus](./dbus.md)。
