# Bring-up 學習路線：從 Blue Pill、BeagleBone Black 到 Tegra

這篇整理用手邊開發板學 bring-up 的順序：先在 STM32 Blue Pill 練除錯工具，再用 BeagleBone Black 走完整條 Linux 開機鏈，最後挑一塊 mainline 支援還不完整的板子做真正的 bring-up。各階段已經寫成筆記的部分，直接連到對應文章。

## Bring-up 在學什麼

Bring-up 就是讓一塊不會動的板子動起來：沿著開機流程，一層層確認硬體有被正確初始化。

```text
Boot ROM → SPL / TF-A → U-Boot → Kernel（device tree、clock、pinmux、regulator）→ driver → userspace
```

每一層卡住的樣子不同，核心能力是**看到症狀，知道該懷疑哪一層、用什麼工具驗證**：

| 症狀 | 優先懷疑 |
|---|---|
| UART 完全沒輸出 | Boot ROM 沒載入、image header 錯、UART 的 clock 或 pinmux |
| 卡在 SPL | DDR 初始化 |
| Kernel panic 在某個 probe | device tree、clock、regulator、driver |
| 量得到訊號但 driver 讀不到 | pinmux、device tree 設定、driver 本身 |

需要的基本功：

- 讀 datasheet、TRM（Technical Reference Manual）、schematic
- UART console、JTAG／SWD、邏輯分析儀
- Device tree、clock tree、pinmux、power domain
- U-Boot 與 Linux kernel driver model

## 除錯工具之間的關係

```text
GDB（下指令）→ OpenOCD（軟體）→ debugger 硬體 → 除錯協定（JTAG／SWD）→ 晶片
```

**OpenOCD** 是開源的 on-chip debugger，把 GDB 的指令翻譯成 JTAG／SWD 訊號，並內建大量晶片設定檔（例如 `target/am335x.cfg`、`target/stm32f1x.cfg`）。接上之後可以暫停 CPU、讀寫暫存器與記憶體、設中斷點、單步，也能直接把程式載進 RAM 執行。開機最早期 UART 還沒起來時，它是少數能「看進去」的方法。

**協定**：

| | JTAG | SWD |
|---|---|---|
| 訊號線 | 至少 4 條（TCK、TMS、TDI、TDO） | 2 條（SWDIO、SWCLK） |
| 來源 | 業界標準，也用於板級測試 | Arm 定義的精簡版 |
| 常見於 | Cortex-A、TI AM335x | Cortex-M |

STM32F103 兩種都支援。

**Debugger 硬體**：

| Debugger | 支援協定 | 備註 |
|---|---|---|
| ST-Link V2（副廠） | 通常只有 SWD | 主要給 STM32 用 |
| FT232H | JTAG（SWD 需額外接電阻）；也能當 UART | MPSSE 模式，OpenOCD `ftdi` driver |
| J-Link | SWD、JTAG | 支援範圍最廣，價格較高 |

FT232H 一次只能當一種介面，同時要 JTAG 和 UART 時需要第二個 USB 轉接器。

## 各開發板的角色

| 硬體 | 用途 |
|---|---|
| STM32F103C8T6（Blue Pill） | 練 OpenOCD + GDB、暫存器、startup code |
| BeagleBone Black（AM335x） | 走完整的 Boot ROM → SPL → U-Boot → kernel 開機鏈 |
| FT232H | Blue Pill 的 JTAG 除錯器、BBB 的 UART |
| Milk-V Jupiter（SpacemiT K1） | upstream 支援仍在進行中，適合做真正的 bring-up |
| Raspberry Pi | 不適合學 bring-up：開機由 GPU 端閉源韌體主導，最底層碰不到 |

## 第一階段：STM32 練除錯工具

目標是學會用 debugger 看進硬體裡面。重點在於**不用 HAL、不用 CubeMX**，直接寫暫存器，自己寫 startup code 和 linker script，否則想學的那一層會被藏起來。

已完成的筆記：

- [把 STM32F103 的 ROM bootloader 讀出來](./stm32f103-rom-bootloader.md)
- [自己寫 STM32F103 的 startup 和 SysTick 中斷](./stm32f103-startup-systick.md)
- [用 FT232H 當 JTAG 除錯器（STM32 Blue Pill）](./ft232h-jtag-stm32.md)

完成標準：程式出問題時，第一反應是開 GDB 看暫存器，而不是亂改程式碼再試。

STM32 學不到 MMU、DDR 初始化、多階段開機鏈與 device tree，這些才是 Linux 平台 bring-up 的主體，所以這一階段是暖身，不需要停留太久。

## 第二階段：BeagleBone Black 走開機鏈

目標是把 Boot ROM → SPL → U-Boot → kernel 這條路摸透：

- 用 J1 的 debug UART 看完整開機 log
- 在 AM335x 上跑 bare-metal 程式，搞懂 Boot ROM 怎麼從 SD 卡載入程式、image header 的格式
- 從原始碼編 U-Boot SPL、U-Boot、mainline kernel 並開機
- 接一個 I2C／SPI 感測器，自己寫 device tree node 和 driver

已完成的筆記：

- [BeagleBone Black bring-up 練習：從 UART 到手動 bootz](./bbb-uboot-bringup.md)
- [BeagleBone Black 的 SPL 原始碼導讀](./bbb-spl-source-walkthrough.md)
- [在 BeagleBone Black 上把自己編的 Linux 7.3 開起來](./bbb-kernel-7.3-bringup.md)
- [在 BeagleBone Black 上寫一個最小的 platform driver](./bbb-platform-driver.md)

完成標準：開機卡在任何一個階段，大概知道該看哪一層的哪段程式碼。

## BBB 不接 JTAG 時怎麼除錯

BBB 的 JTAG 在板子背面的 20-pin cTI 焊盤（P2），出廠沒有焊排針；AM335x 的 JTAG 是專用腳，無法透過 pinmux 拉到 P8／P9 擴充排針。不焊的話，大部分工作仍做得到。

**UART + LED**：

| 現象 | 判斷 |
|---|---|
| LED 不亮 | image header 或載入位址錯，對照 TRM 的 boot 章節 |
| LED 亮、UART 沒輸出 | UART 的 clock、pinmux 或 baud rate |

**把 U-Boot 當監控程式**：讓 U-Boot 先把 DDR 和 UART 初始化好，再用 `loady`（UART 傳檔）或 `tftp` 把 bare-metal 程式載進 RAM，以 `go <位址>` 執行，不用每次重燒 SD 卡。`md`／`mw` 可以直接讀寫暫存器，確認 clock 和 pinmux 有沒有設對。不能設中斷點或單步，但「看暫存器」這件事大致都能做到。

**進到 Linux 之後**：

- `earlycon`：kernel 很早期就從 UART 印 log
- `devmem2`：在 userspace 直接讀寫暫存器
- debugfs：`/sys/kernel/debug/clk/clk_summary` 看 clock tree，`/sys/kernel/debug/pinctrl/` 看 pinmux 狀態

JTAG 真正不可或缺的，只有「連 U-Boot 都起不來」的超早期問題，例如自己改的 SPL 在 DDR 初始化前就掛掉。

## 之後要接 BBB 的 JTAG

FT232H 在 MPSSE 模式下的 JTAG 腳位：

| FT232H | JTAG |
|---|---|
| AD0 | TCK |
| AD1 | TDI |
| AD2 | TDO |
| AD3 | TMS |
| AD4（GPIO） | nTRST |
| GND | GND |

P2 上每個訊號的實際位置以 BeagleBone Black System Reference Manual 為準。

OpenOCD 設定的起點：

```tcl
adapter driver ftdi
ftdi vid_pid 0x0403 0x6014
ftdi layout_init 0x0008 0x000b
transport select jtag
adapter speed 1000

source [find target/am335x.cfg]
```

- 使用 `target/am335x.cfg`，而不是 board 設定檔：board 設定檔會自行指定 TI 的 debugger 介面，和 FT232H 衝突。實際檔名以安裝的 OpenOCD 版本為準。
- nTRST 需要另外設定給 AD4，由 OpenOCD 負責拉高；若 nTRST 被板子下拉而沒有主動拉高，其他線接對也連不上。實際的上下拉以 schematic 為準。
- 接線前先量 P2 的 VTREF，確認是 3.3V。
- 線要短，建議用 cTI-20 轉 2.54mm 的轉接板；速度先設 1000 kHz 或更低。

接上 P2 的三種方式：

1. **焊接**：1.27mm 2×10 SMD 排針，需要細烙鐵頭、助焊劑、吸錫線，建議先在練習板上練過。
2. **硬壓排針**（臨時）：酒精清潔焊盤 → 斷電對位 → 用夾子固定 → 三用電錶量導通，並確認相鄰腳沒有短路 → 上電量 VTREF → 速度降到 100 kHz 左右連線。接觸不穩是常態，只適合確認 JTAG 通不通。
3. **Pogo pin 治具**：彈簧針接觸比硬壓穩定，也不用焊。

連不上時的檢查順序：接地 → 電壓 → 腳位導通 → nTRST → 降速 → 重新對位。

## 第三階段：做出看得到的成果

- **Milk-V Jupiter**：挑一個 mainline 還沒支援好的 peripheral，讓它在 mainline U-Boot 或 kernel 上動起來，能送進 upstream 更好。文件不完整、vendor kernel 與 mainline 有落差，正是實際 bring-up 會遇到的狀況。
- **BBB JTAG**：需要追 SPL、DDR 初始化這類超早期問題時再接。
- **Jetson Orin Nano**：熟悉 Tegra 的開機流程（MB1／MB2、BPMP、UEFI、L4T），和一般 Arm SoC 的差異見 [Tegra BSP 學習地圖](../tegra-bsp-learning-map.md)。

## 學習方式

每完成一步就寫一篇短筆記。寫的過程會逼自己把模糊的地方搞清楚，累積下來就是一份可以拿出來給人看的紀錄。
