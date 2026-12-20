# 讀電路圖（Schematic）入門：以 Raspberry Pi 3 Model B 為例

電路圖（schematic）描述**零件之間怎麼連接**：哪顆 IC 的哪一腳接到哪條線、電源從哪裡來、訊號經過哪些電阻電容。它不管零件放在板子的哪個位置（那是 layout／PCB 圖的事），也不管採購細節（那是 BOM）。

寫 firmware、bring-up、debug 硬體時，電路圖回答的是這類問題：

- UART 接在哪兩支腳？是幾伏特的電位？
- 這條 I2C 有沒有上拉電阻？
- 板子沒反應時，該量哪幾個點的電壓？
- 開機時哪個電源先起來？reset 什麼時候放開？

這篇先整理讀圖需要的基本功，再拿 Raspberry Pi 官方公開的 **Raspberry Pi 3 Model B 簡化電路圖**（Rev 1.2，單頁 PDF）逐區走一次。建議把 PDF 開在旁邊對照：

https://datasheets.raspberrypi.com/rpi3/raspberry-pi-3-b-reduced-schematics.pdf

BMC 板子上從電路圖推出 I2C 拓樸、位址表與 device tree 的作法，另見 [Schematic 判讀（BMC）](../BMC/schemantic.md)。

## 基本功

### 圖框、座標與標題欄

大張電路圖的四周有**格線座標**：上下邊緣標數字、左右邊緣標字母，像地圖一樣用來定位。Pi 3B 這張的橫向是 5（左）到 1（右），縱向是 D（上）到 A（下），所以「電源輸入在 5D」就是左上角。下文都用這種座標指出位置。

右下角是**標題欄（title block）**，記錄板名、版次（Rev）、日期、頁數。Pi 3B 這張寫的是 `Raspberry Pi 3 Model B (Reduced Schematics)`、Rev 1.2、2016-04-04、Sheet 1 of 1。**先確認版次跟手上的板子一致**，不同 revision 的接法可能不同。

### 位號（reference designator）

每個零件都有一個字母加數字的編號，字母代表零件種類：

| 字首 | 零件 | Pi 3B 上的例子 |
|---|---|---|
| R | 電阻 | R1、R23 |
| C | 電容 | C1、C10 |
| L | 電感 | L1、L3 |
| D | 二極體、LED、TVS | D1（紅色 PWR LED）、D5（TVS） |
| Q | 電晶體（MOSFET、BJT） | Q3、Q8 |
| U | IC | U1（SoC）、U3（電源 IC） |
| J | 連接器、排針 | J1（micro-USB）、J8（40-pin 排針） |
| F | 保險絲 | F1 |
| X / Y | 石英振盪器 | X1 |
| TP / PP | 測試點 | PP7、PP8 |

位號同時印在 PCB 的絲印上，所以**圖上看到 R23，就能在板子上找到同一顆零件**（沒印絲印的密集區域則要對照 layout 圖）。

### 數值與封裝

零件旁邊通常有三到四行文字，以 R1 為例：

```text
R1
100K      ← 阻值
1%        ← 精度
1005      ← 封裝尺寸
```

- 數值寫法會省略小數點：`4R7` = 4.7Ω、`100n` = 100nF、`4.7u` = 4.7µH，`NF` 表示 not fitted（有焊盤但沒焊零件）。
- Pi 3B 的封裝標的是**公制代碼**：`1005` = 1.0×0.5mm（即英制的 0402）、`2012` = 0805、`3216` = 1206。同一個數字在公制和英制代表不同尺寸，看到要確認是哪一套。

### 符號

| 符號 | 意思 |
|---|---|
| 三條橫線遞減的倒三角形 | 接地（GND） |
| 一條短橫線上面寫 `5V`、`3V3` | 電源 rail，**同名就是同一條線**，不必真的拉線過去 |
| 線末端的雙箭頭 `>>` 加紅字 | net label／off-page connector：這條線在圖上別處（或別頁）有同名的 label，兩邊是相連的 |
| 線交叉處有實心圓點 | 有連接 |
| 線交叉但沒有圓點 | 只是畫面上交叉，沒有連接 |
| 腳位上打 `×` | NC（no connect），刻意不接 |
| 訊號名上面有一條橫線，或結尾是 `_N` | active low（低電位有效），例如 `RST` 上面畫線、`PWR_LOW_N` |

**net label 是讀圖的關鍵**。大部分線不會真的畫到目的地，而是貼一個名字（例如 `RUN`、`INT_SCL`），在 PDF 裡用搜尋功能找同名的 label，就知道它接到哪裡。

### IC 的腳位編號

小 IC 的腳位是 1、2、3……；BGA 封裝的 SoC 則是用**球位座標**，像 `J2`、`L3`。Pi 3B 圖上 BCM2837 的 `GPIO14` 旁邊寫 `J2`，指的是晶片底部第 J 列第 2 行的錫球，不是連接器 J2。

大型 SoC 通常會被拆成好幾個方塊分開畫，位號加後綴區分：Pi 3B 的 SoC 在圖上出現成 `U1N`（時脈、RUN）和 `U1C`（GPIO bank）兩塊，其實是同一顆晶片。

### 讀圖順序

拿到一張陌生的電路圖，建議照這個順序：

1. **電源**：從輸入接頭開始，追出每一條電源 rail 由哪顆 IC 產生、電壓多少、誰先誰後。
2. **時脈與 reset**：主晶片的 crystal、reset 腳由誰控制。
3. **debug 介面**：UART、JTAG/SWD 拉到哪裡。
4. **你關心的周邊**：I2C、SPI、GPIO 等，看上拉電阻、電壓位準、有沒有經過 buffer 或 level shifter。

## Raspberry Pi 3B 逐區導讀

### 這張圖畫了什麼、沒畫什麼

這是 **reduced（簡化版）** 電路圖，只公開了電源、時脈、GPIO、排針、相機／螢幕連接器、HDMI、音訊和 LED。**DRAM、USB hub/Ethernet 晶片、Wi-Fi/藍牙模組、microSD 都沒有畫出來**。要研究那些部分，得看各晶片的 datasheet 或其他公開資料。

| 座標 | 區塊 | 主要零件 |
|---|---|---|
| 5D–4D | 電源輸入與保護 | J1、F1、Q3、U14、D5 |
| 3D | 3.3V／1.8V 降壓 | U3 PAM2306 |
| 2D | SoC 核心電壓 | U16 RT8088A |
| 5C–4C | 5V_CORE 開關、RUN 產生 | Q7、Q8 |
| 3C | SoC 時脈、RUN 排針 | U1N、X1、J2 |
| 2C–1C | 低電壓偵測、LED | U4、D1、D2 |
| 5B–4B | 相機（CSI）、螢幕（DSI） | J3、J4 |
| 3B | SoC 的 GPIO bank | U1C |
| 2B | 40-pin GPIO 排針 | J8 |
| 5A–4A | HDMI | U9、J6 |
| 3A–2A | 類比音訊、A/V 接頭 | U11、J7 |

### 電源輸入（5D–4D）

```mermaid
graph LR
    J1["J1 micro-USB<br/>pin1 VBUS"] --> F1["F1 自恢復保險絲<br/>MF-MSMF250"]
    F1 --> ID["Q3 + U14<br/>理想二極體"]
    ID --> R5V(("5V"))
    R5V --- D5["D5 TVS<br/>SMBJ5.0A"]
    R5V --- C1["C1 47µF"]
```

- **J1 micro-USB 只用了 pin 1（VBUS）和 pin 5（GND）**，D−、D+、ID 三支腳都打了 `×`。所以這個 micro-USB 只能供電，不能傳資料。
- **F1** 是 PTC 自恢復保險絲：電流過大時發熱、阻值上升限流，冷卻後自動恢復。
- **Q3（P-MOSFET）加 U14（一對 PNP 電晶體）** 組成一個分離式的**理想二極體**，圖上方框裡畫了一個二極體符號並標 `~0V`，意思是「功能上是二極體，但壓降接近 0V」。作用是只讓電流從 USB 端流向板子，不讓它倒流；用 MOSFET 而不用真的二極體，是為了避免約 0.3–0.7V 的壓降。
- **D5** 是 TVS 二極體，吸收突波，保護後面的電路不被過壓打壞。
- 線上的 **PP1–PP7** 是測試點。**PP7 就在 5V rail 上**，量板子有沒有吃到電從這裡下手。

### 電源樹與上電順序（3D、2D、5C–4C）

把電源相關的區塊串起來，可以畫出整張板子的電源樹：

```mermaid
graph TD
    V5(("5V")) --> U3["U3 PAM2306<br/>雙路降壓"]
    U3 -->|"LX1 / L1"| V33(("3V3<br/>PP8"))
    U3 -->|"LX2 / L2，EN2 有 RC 延遲"| V18(("1V8<br/>PP9"))
    V18 -->|"Q8 導通"| Q7["Q7 P-MOSFET 開關"]
    V5 --> Q7
    Q7 --> V5C(("5V_CORE"))
    V5C --> U16["U16 RT8088A<br/>I2C 可調降壓"]
    U16 --> VC(("VDD_CORE<br/>PP58"))
    V5C -->|"分壓 + RC"| RUN["RUN / SDRAM_LDO_EN"]
    V5 --> U9["U9 RT9741<br/>限流開關"]
    U9 --> H5V(("H5V → HDMI pin 18"))
```

從圖上推得出的上電順序：

1. **5V 進來，U3 先產生 3V3**：U3 的 `EN1` 直接接到 `VIN1`，有電就啟動。
2. **1V8 稍晚**：`EN2` 不是直接接 5V，而是經過 **R1（100K）和 C2（100n）組成的 RC**，電容充到門檻才放行，所以 1V8 比 3V3 晚一點起來。
3. **1V8 起來之後才開 5V_CORE**：1V8 經 R69/R70 分壓推動 NPN 電晶體 Q8，Q8 導通後把 P-MOSFET Q7 的 gate 拉低，Q7 打開，5V 才送進 `5V_CORE`。
4. **5V_CORE 讓核心電源啟動**：U16 的 `EN` 直接接 `AVIN`（也就是 5V_CORE），所以 5V_CORE 一到，`VDD_CORE` 就跟著出來。
5. **最後放開 RUN**：5V_CORE 經 R68/R71 分壓、再經 R79 和 C165 的 RC 延遲，接到 SoC 的 `RUN` 腳和 `SDRAM_LDO_EN`。

這就是**電源時序（power sequencing）**：SoC 通常要求 I/O 電壓、PLL 電壓、核心電壓依特定順序上電，最後才能放開 reset。Pi 3B 沒有用專門的 PMIC，而是用 RC 延遲和兩顆電晶體以分離式零件做出這個順序。

另外兩個值得注意的地方：

- **U16 有 `SCL`、`SDA` 兩支腳，接到 `INT_SCL`／`INT_SDA`**。也就是說，核心電壓可以由 SoC 透過 I2C 動態調整，這是 DVFS（動態調整電壓與頻率）的硬體基礎。
- **HDMI 的 5V（H5V）另外經過 U9 限流開關**，外接螢幕短路時不會拖垮整片板子。

### 時脈與 RUN（3C）

- **X1 是 19.2MHz 石英振盪器**，接在 SoC 的 `XTALP`／`XTALN`，兩側的 **C10、C11（各 18pF）** 是負載電容。crystal 的負載電容配錯，頻率會偏移甚至不起振。
- **`RUN` 腳就是 SoC 的 reset**（拉低時 SoC 停住，放開才開始跑）。它除了接到前面的上電電路，也拉到 **J2 這組 2-pin 排針**，pin 2 接地。把 J2 兩腳短路就能讓板子重開，相當於一顆 reset 按鈕。PP21 是它的測試點。

### 低電壓偵測與 LED（2C–1C）

```text
5V ─> U4 APX803-46 ─RST─┬─> Q1 ─> D1 紅色 PWR LED
                        └─> PWR_LOW_N（送給 SoC）

STATUS_LED ─> Q6 ─> D2 綠色 ACT LED
```

- **U4 APX803-46 是電壓監控 IC**：監看 5V，型號後綴 `-46` 代表門檻約 4.6V。電壓夠時 `RST` 輸出被 R5 拉高，Q1 導通，紅燈亮；電壓掉到門檻以下時 `RST` 變低，**紅燈熄滅**，同時 `PWR_LOW_N` 通知 SoC。
- 所以 **Pi 3B 的紅色 PWR 燈閃爍或熄滅，代表供電不足**，不是單純的「有沒有通電」指示。系統裡的低電壓警告也來自這條訊號。
- 綠色 ACT 燈由 SoC 的 `STATUS_LED` 訊號經 Q6 驅動，通常反映 SD 卡存取。
- 兩顆 LED 都由 MOSFET 驅動，而不是讓 SoC 的腳直接推 LED，以免超過 GPIO 的電流能力。

### GPIO bank 與 40-pin 排針（3B、2B）

- **SoC 的 GPIO bank（U1C）供電腳 `VDDIO2` 接 3V3**，所以排針上的 GPIO 都是 **3.3V 邏輯，不能直接接 5V 訊號**。這是從電路圖推出電壓位準的典型方法：看那組 I/O 的供電腳接哪條 rail。
- **J8 是 40-pin 排針**，pin 1 是 3V3、pin 2 和 4 是 5V，pin 6、9、14、20、25、30、34、39 是 GND。
- **pin 8 = GPIO14（TXD0）、pin 10 = GPIO15（RXD0）**：這就是常用的 debug UART。接 USB-UART 線時要 TX 接 RX、RX 接 TX、GND 接 GND，而且**USB-UART 必須是 3.3V 電位**。
- 注意：圖上標的 `TXD0/RXD0` 是腳位的功能名稱。Pi 3B 預設把完整的 PL011 UART 分給藍牙，GPIO14/15 上跑的是 mini UART，可以在 `config.txt` 調整，詳見官方 UART 設定文件。
- **GPIO2／GPIO3（pin 3、5，即 I2C1 的 SDA／SCL）在板上已有 1.8kΩ 上拉電阻（R23、R24）到 3V3**。外接 I2C 模組時，模組自己若也有上拉，兩組並聯後阻值會變小，見 [BMC 篇的上拉電阻說明](../BMC/schemantic.md)。也因為有這組上拉，這兩支腳當一般 GPIO 用時，預設是高電位。
- **pin 27、28 是 `ID_SD`／`ID_SC`（GPIO0／1）**。圖上有一個方框特別註明：這兩支腳保留給 HAT 擴充板上的 ID EEPROM，開機時會透過 I2C 讀取，用來自動設定 GPIO 和載入 driver。**沒有要接 EEPROM 就不要碰這兩支腳**。

### 相機、螢幕與 HDMI（5B–4B、4A）

- **J3（CAMERA）和 J4（DISPLAY）** 是 15-pin 的 MIPI CSI／DSI 連接器，各有兩對資料線加一對時脈線（`CAM1_DP0/DN0`、`CAM1_CP/CN`……），差動訊號一律成對出現（`P`／`N`）。
- 兩個連接器的控制線都接到 **`SCL0`／`SDA0`**，也就是同一條 I2C bus：相機模組和觸控螢幕都在這條 bus 上被設定。
- **J6 HDMI** 有三對 TMDS 資料線加一對時脈線，另外有 `HDMI_SCL`／`HDMI_SDA`（讀螢幕的 EDID）、`HDMI_CEC`、`HDMI_HPD`（熱插拔偵測），以及 pin 18 的 H5V。

### 類比音訊（3A–2A）

Pi 3B 沒有獨立的音訊 DAC，而是用 SoC 的兩路 **PWM** 輸出模擬類比聲音：

```text
AUD_PWM0/1 ─> U11 NC7WZ16 buffer ─> R 220Ω + C 100nF 低通濾波 ─> C 47µF 隔直流 ─> 3.5mm 接頭
```

- **buffer（U11）** 由獨立的 `AUD_3V3` 供電，把 PWM 訊號整形並和 SoC 隔開。
- **220Ω 加 100nF 組成 RC 低通濾波器**，濾掉高頻的 PWM 載波，只留下聲音頻段。
- **47µF 串聯電容**擋掉直流成分，耳機只收到交流的聲音訊號。
- 同一個 3.5mm 接頭還有 `COMPVID`（複合視訊），所以它是 4 極的 A/V 接頭。

## 把電路圖用在 debug 上

板子不開機時，從電路圖可以列出一份量測清單：

| 測試點 | 電壓 | 不對的話 |
|---|---|---|
| PP7 | 5V（不能低於約 4.6V） | 供電或線材問題；紅燈也會熄滅 |
| PP8 | 3.3V | U3 第一路有問題 |
| PP9 | 1.8V | U3 第二路，或 EN2 的 RC 有問題 |
| PP58 | VDD_CORE（約 1.2V，會隨負載調整） | 5V_CORE 沒打開，或 U16 有問題 |
| PP21 | RUN 應為高電位 | reset 沒有放開 |

順序就是前面推出的上電順序：**前一級沒起來，後一級一定不會起來**，所以從 5V 開始往下量，第一個不對的點就是問題所在。

UART 沒有輸出時也一樣：先從圖上確認腳位（pin 8／10）和電位（3.3V），再確認 GND 有接、TX/RX 有交叉，最後才懷疑軟體設定。

## 參考

- Raspberry Pi 3 Model B reduced schematics：https://datasheets.raspberrypi.com/rpi3/raspberry-pi-3-b-reduced-schematics.pdf
- Raspberry Pi 官方文件（GPIO、UART 設定）：https://www.raspberrypi.com/documentation/computers/configuration.html
- Raspberry Pi HAT 規格（ID EEPROM）：https://github.com/raspberrypi/hats
