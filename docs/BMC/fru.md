# FRU（Field Replaceable Unit）

**FRU** 指「可現場更換的單元」（如主機板、電源、風扇背板）。每片板子上通常放一顆 **EEPROM**，以 **IPMI Platform Management FRU Information** 格式儲存製造商、產品名、序號、part number 等資料，供 BMC 讀取做資產盤點與識別。

EEPROM 掛在 I2C bus 上，透過 sysfs 存取：

```
/sys/bus/i2c/devices/13-0048
```

## 讀取 FRU EEPROM 的指令

1. 若 kernel 已綁定 `at24` 之類的 eeprom driver，會產生 `eeprom` 節點，可直接 dump 內容：

```
/sys/bus/i2c/devices/13-0048/# hexdump -C eeprom
```

其中 `13-0048` 代表 **I2C bus 13 上位址 0x48 的裝置**。

2. 若沒有 driver，也可用 `i2ctransfer` 直接對 EEPROM 做原始讀寫。下例對 bus 13、位址 0x48 先寫入 2-byte 的內部位址 `0x00 0x00`（word address），再連續讀出 128 bytes：

```
i2ctransfer -y -f 13 w2@0x48 0x00 0x00 r128
```

- `-y`：不詢問直接執行；`-f`：強制存取（即使裝置已被 driver 佔用）。
- `w2@0x48 0x00 0x00`：對 0x48 寫 2 bytes（設定讀取起始 offset）。
- `r128`：接著讀取 128 bytes。

## 解析

dump 出的 bytes 依 IPMI FRU 格式解析：開頭是 **Common Header**，內含指向 Chassis / Board / Product Info 各區塊的 offset。可用 `ipmitool fru` 或 `frutool` 直接解析成人類可讀欄位。

## FruDevice：OpenBMC 怎麼讀 FRU

OpenBMC 裡負責讀 FRU 的是 entity-manager repo 裡的 `fru-device`，D-Bus service name 是 `xyz.openbmc_project.FruDevice`。它是 [entity-manager](./entity_manager.md) 最常用的偵測者：把 FRU 欄位放上 D-Bus，讓 `Probe` 拿去比對。以下對照上游 entity-manager commit 9ec4d47。

**掃描方式**：

- 對 `/dev/i2c-*` 每條 bus 掃 `0x03`–`0x77`，但跳過 `0x0c` 以下，所以實際是 `0x0d`–`0x77`，**不是只看 EEPROM 常用的 `0x50`–`0x57`**。
- 已經被 kernel 的 EEPROM 驅動綁定、有 sysfs `eeprom` 檔的位址，直接讀那個檔；其他位址用 SMBus read byte 探一下，有回應才嘗試讀 FRU。
- 有回應的位址會多一個 `/xyz/openbmc_project/FruDevice/<bus>_<address>` 物件（介面 `Inventory.Item.I2CDevice`），也可以當 Probe 的依據。
- `/usr/share/entity-manager/block-list.json` 可以跳過整條 bus，或某條 bus 上的特定位址。亂讀某些裝置可能有副作用，所以平台會在這裡列出不能碰的位址。
- 會重新掃描的時機：新的 `/dev/i2c-*` 出現（inotify）、`host0` 進入 Running，或有人呼叫 `ReScan`／`ReScanBus`。

**放上 D-Bus 的樣子**：

- 物件路徑取 `BOARD_PRODUCT_NAME`，沒有就用 `PRODUCT_PRODUCT_NAME`，都沒有就叫 `UNKNOWN<n>`。不能放進 object path 的字元換成底線。
- 名字重複時，第二個加上 `_0`，之後依序遞增。
- 欄位名稱是「區域_欄位」，例如 `BOARD_MANUFACTURER`、`PRODUCT_SERIAL_NUMBER`，外加 `BUS`、`ADDRESS`。製造商、序號這類文字欄位是 writable。

**FruDeviceManager 介面**（掛在 `/xyz/openbmc_project/FruDevice`）：

| Method | 簽章 | 作用 |
|---|---|---|
| `ReScan` | — | 重掃所有 bus |
| `ReScanBus` | `q` | 只重掃一條 bus |
| `GetRawFru` | `yy` → `ay` | 讀回原始 bytes |
| `WriteFru` | `qyay` | 寫入 FRU（上限 512 bytes），成功後重掃所有 bus |

`WriteFru` 寫入前會用解析器把資料跑一遍，解析失敗就拒絕。另外 bus 0、address 0 是特例，代表 `/etc/fru/baseboard.fru.bin` 這個檔案，給主機板 FRU 不在 I2C 上的平台用。

## 在 QEMU bletchley 上實測

環境：OpenBMC CI 的 bletchley image（`3.2.0-dev`，2026-12）跑在 QEMU 裡。取得 image 與開機的方法見 [dbus-sensors 的實測](./dbus-sensors.md#在-qemu-bletchley-上實測)。

### 開機後：什麼都沒有

```console
root@bletchley:~# busctl tree --list xyz.openbmc_project.FruDevice
/
/xyz
/xyz/openbmc_project
/xyz/openbmc_project/FruDevice
```

連 `<bus>_<address>` 物件都沒有。原因有兩個：

1. **EEPROM 是空的**。device tree 裡宣告了兩顆 24c64，kernel 已經綁上 at24，但 QEMU 模擬出來的內容全是 0：

    ```console
    root@bletchley:~# ls /sys/bus/i2c/devices/*/eeprom
    /sys/bus/i2c/devices/6-0056/eeprom
    /sys/bus/i2c/devices/7-0054/eeprom
    root@bletchley:~# hexdump -C /sys/bus/i2c/devices/7-0054/eeprom
    00000000  00 00 00 00 00 00 00 00  00 00 00 00 00 00 00 00  |................|
    *
    00002000
    ```

2. **沒有空閒的裝置回應探測**。`i2cdetect` 看到的位址都已經被 kernel 驅動佔用（`UU`）。bletchley 也有自己的 `block-list.json`：bus 8、11、13、14、15 整條跳過，其他 bus 列出 TMP421、INA230 等感測器位址。

    ```console
    root@bletchley:~# i2cdetect -y 6
         0  1  2  3  4  5  6  7  8  9  a  b  c  d  e  f
    ...
    50: -- UU -- -- -- -- UU -- -- -- -- -- -- -- -- --
    ```

FRU 是空的，[entity-manager](./entity_manager.md#在-qemu-bletchley-上實測) 的主機板設定就不會成立，後面的感測器和風扇控制也都不會出現。

### 自己做一份 FRU 寫進去

在 host 端用 Python 產生一份最小的 IPMI FRU：Common Header 加一個 Board Info Area。

```python
def tl(s):                      # type/length byte：0xC0 = 8-bit ASCII
    b = s.encode()
    return bytes([0xC0 | len(b)]) + b

fields = [tl(x) for x in ["Example Corp", "Bletchley Chassis Controller",
                          "SN0001", "PN-1234", "fru1"]]
# 版本、長度（之後填）、語言、3 bytes 製造日期，接著各欄位，0xC1 結尾
body = bytes([0x01, 0, 0x00]) + (0).to_bytes(3, "little") + b"".join(fields) + b"\xC1"
n = (len(body) + 1 + 7) // 8 * 8              # 補到 8 的倍數，含最後的 checksum
body = bytearray(body + b"\x00" * (n - len(body) - 1))
body[1] = n // 8                              # area 長度以 8 bytes 為單位
body.append((-sum(body)) & 0xFF)              # 整個 area 加總為 0
hdr = bytearray([0x01, 0, 0, 1, 0, 0, 0])     # Board area 在 offset 1×8
hdr.append((-sum(hdr)) & 0xFF)
fru = bytes(hdr) + bytes(body)                # 共 80 bytes
```

`BOARD_PRODUCT_NAME` 選 `Bletchley Chassis Controller`，是為了對上上游 `bletchley_baseboard.json` 的 Probe：

```json
"xyz.openbmc_project.FruDevice({'BOARD_PRODUCT_NAME': 'Bletchley Chassis Controller.*'})"
```

用 `WriteFru` 寫到 bus 7 的 0x54（84）：

```console
root@bletchley:~# busctl call xyz.openbmc_project.FruDevice /xyz/openbmc_project/FruDevice \
    xyz.openbmc_project.FruDeviceManager WriteFru qyay 7 84 80 1 0 0 1 0 0 0 254 1 9 ...
root@bletchley:~# hexdump -C /sys/bus/i2c/devices/7-0054/eeprom | head -n 5
00000000  01 00 00 01 00 00 00 fe  01 09 00 00 00 00 cc 45  |...............E|
00000010  78 61 6d 70 6c 65 20 43  6f 72 70 dc 42 6c 65 74  |xample Corp.Blet|
00000020  63 68 6c 65 79 20 43 68  61 73 73 69 73 20 43 6f  |chley Chassis Co|
00000030  6e 74 72 6f 6c 6c 65 72  c6 53 4e 30 30 30 31 c7  |ntroller.SN0001.|
00000040  50 4e 2d 31 32 33 34 c4  66 72 75 31 c1 00 00 79  |PN-1234.fru1...y|
```

`WriteFru` 寫完會自己重掃，物件馬上出現：

```console
root@bletchley:~# busctl introspect xyz.openbmc_project.FruDevice \
    /xyz/openbmc_project/FruDevice/Bletchley_Chassis_Controller
NAME                           TYPE      SIGNATURE RESULT/VALUE                   FLAGS
xyz.openbmc_project.FruDevice  interface -         -                              -
.UpdateFruField                method    ss        b                              -
.ADDRESS                       property  u         84                             emits-change
.BOARD_FRU_VERSION_ID          property  s         "fru1"                         emits-change writable
.BOARD_LANGUAGE_CODE           property  s         "0"                            emits-change
.BOARD_MANUFACTURER            property  s         "Example Corp"                 emits-change writable
.BOARD_MANUFACTURE_DATE        property  s         "20271124T201600Z"             emits-change
.BOARD_PART_NUMBER             property  s         "PN-1234"                      emits-change writable
.BOARD_PRODUCT_NAME            property  s         "Bletchley Chassis Controller" emits-change writable
.BOARD_SERIAL_NUMBER           property  s         "SN0001"                       emits-change writable
.BUS                           property  u         7                              emits-change
.Common_Format_Version         property  s         "1"                            emits-change
```

**製造日期填 0，卻顯示 2027-11-24。** IPMI 的製造日期是「從 1996-01-01 起算的分鐘數」，只有 3 bytes，2^24 分鐘大約在 2027 年 11 月用完。fru-device 的處理方式是：**小於 2006-01-01 的值一律當成溢位後的日期**，加上 2^24 分鐘。0 就變成 rollover 那一刻。

### 整條偵測鏈接起來

entity-manager 收到新的 FruDevice 物件，2 秒內主機板和依附它的機殼設定都成立：

```text
[  123.41] entity-manager: There's still template variable $PRODUCT_PRODUCT_NAME un-replaced. Removing it from the string.
[  123.41] entity-manager: Probe path added: /xyz/openbmc_project/FruDevice/Bletchley_Chassis_Controller probed_by /xyz/openbmc_project/inventory/system/board/Bletchley_Baseboard boards config
[  123.94] entity-manager: Inventory Added: Bletchley Baseboard
[  123.96] entity-manager: Inventory Added: Bletchley Chassis
```

（template variable 那幾行是因為設定檔用 `$PRODUCT_*` 把 FRU 欄位帶進 Asset 介面，這份 FRU 沒有 Product area。）

dbus-sensors 接著建立感測器。依服務數有 `Sensor.Value` 的物件：

| 服務 | 寫入 FRU 後 | 清掉 FRU 後 |
|---|---|---|
| HwmonTempSensor | 12 | 0 |
| ADCSensor | 16 | **16** |
| nvme.manager | 6 | 6 |
| VirtualSensor | 3 | 3 |

nvme 與 virtual sensor 不靠這份 FRU，本來就在。

### 改 D-Bus 屬性會寫回 EEPROM

```console
root@bletchley:~# busctl set-property xyz.openbmc_project.FruDevice \
    /xyz/openbmc_project/FruDevice/Bletchley_Chassis_Controller \
    xyz.openbmc_project.FruDevice BOARD_SERIAL_NUMBER s SN0002
root@bletchley:~# hexdump -C /sys/bus/i2c/devices/7-0054/eeprom | sed -n 4,5p
00000030  6e 74 72 6f 6c 6c 65 72  c6 53 4e 30 30 30 32 c7  |ntroller.SN0002.|
00000040  50 4e 2d 31 32 33 34 c4  66 72 75 31 c1 00 00 78  |PN-1234.fru1...x|
```

序號改了，Board area 最後的 checksum 也從 `0x79` 重算成 `0x78`。產線補燒序號可以走這條路，不用自己算 checksum。

### checksum 錯的兩種下場

| 錯在哪 | 結果 |
|---|---|
| **Common Header** checksum（第 8 byte） | **整份當作不存在，journal 一行都沒有**。header 驗證失敗只記 debug 等級的 log，預設看不到。`WriteFru` 也沒擋：它只跑 area 解析，不驗 header checksum |
| **Board area** checksum | journal 記 `Checksum error in FRU area BOARD` 和 `Warnings while parsing FRU`，**但照樣放上 D-Bus** |

```text
[  200.53] fru-device: Checksum error in FRU area BOARD
                Computed checksum: 0xce
                The read checksum: 0xde
[  200.54] fru-device: Warnings while parsing FRU for device at bus 6 address 86
```

所以「EEPROM 明明有寫東西、FruDevice 卻沒有、journal 也沒錯誤」時，先手算 header 的 8 bytes 加總是不是 0。

### 兩顆 FRU 同名

把同一份 FRU 再寫進 6-0056、`ReScanBus 6`：

```text
/xyz/openbmc_project/FruDevice/Bletchley_Chassis_Controller
/xyz/openbmc_project/FruDevice/Bletchley_Chassis_Controller_0
```

FruDevice 這層沒問題，但 bletchley 的主機板設定 `Name` 是固定字串、沒用 `$index`。entity-manager 對第二個命中又發佈一次 `Bletchley_Baseboard`，撞到同一個 object path，journal 噴出 128 行：

```text
Unable to initialize dbus interface : sd_bus_add_object_vtable: org.freedesktop.DBus.Error.FileExists: File exists object Path : /xyz/openbmc_project/inventory/system/board/Bletchley_Baseboard interface name : xyz.openbmc_project.Configuration.Probe
```

一台機器只會有一塊的板子這樣寫沒問題；會重複出現的元件（背板、PSU）就要在 `Name` 裡用 `$index` 或 `$bus`。

### 清掉 FRU：移除會一路傳下去，但 ADC 不會

把兩顆 EEPROM 前 256 bytes 寫成 0，再呼叫 `ReScan`：

```text
[  234.82] entity-manager: Inventory Removed: Bletchley Baseboard
[  235.72] entity-manager: Inventory Removed: Bletchley Baseboard
[  235.78] entity-manager: Inventory Removed: Bletchley Chassis
```

呼叫 `ReScan` 後約 3 秒內，entity-manager 移除兩份 Baseboard 紀錄和機殼。HwmonTempSensor 跟著把 12 個溫度感測器收掉；**ADCSensor 的 16 個電壓感測器卻留在 D-Bus 上**。對照 dbus-sensors（commit 9cbe163）原始碼：`hwmon-temp`、`nvme` 等有訂閱 `InterfacesRemoved`，`adc` 沒有。所以 ADC 設定消失後感測器不會自己清掉，要重啟 adcsensor。
