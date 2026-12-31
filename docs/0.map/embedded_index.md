---
title: Embedded / 韌體 / 硬體 文章索引
sidebar_label: Embedded 系列索引
sidebar_position: 6
---

# Embedded / 韌體 / 硬體 文章索引

本頁整理知識庫中所有嵌入式系統、韌體與硬體相關筆記，依主題分類：從開機流程、Bootloader、建置系統，到韌體工程實踐與底層硬體知識。

---

## 一、總覽與基礎

| 文章 | 內容 |
|---|---|
| [嵌入式系統背景知識](../Embedded/embedded.md) | 嵌入式 Linux 四大組成：Bootloader → Kernel → rootfs → Driver，含 Device Tree、cross-compile、`defconfig`、BusyBox/systemd 等關鍵字 |
| [State Machine](../Embedded/state_machine.md) | 狀態機在嵌入式的用途與實作四步驟（定義狀態／事件／轉換規則／實作），附一支 C 寫的 LED 控制器範例（OFF／ON／BLINKING 三態） |
| [C 變數放在哪一區？用 nm、size、readelf、objdump 親眼看](../Embedded/c-sections-nm-size-readelf.md) | 寫一個六行的 C 檔編成 `.o`，用 `nm` 的字母（T／R／D／B，小寫是 `static`）、`size`、`readelf -S` 的 `Flg` 與 `objdump -h` 的 `CONTENTS`／`ALLOC`／`LOAD` 看每個變數落在 `.text`／`.rodata`／`.data`／`.bss`。兩個實驗：給 `int b;` 初始值後從 `B` 變 `D`；`int big[100000]` 放 `.bss` 的 `.o` 只有 960 bytes，只差一個 `= {1}` 進了 `.data` 就變 400960 bytes，說明為什麼啟動程式碼要清 `.bss`。另記 `size` 的 text 欄包含 `.rodata`、指標全域變數會進 `.data.rel.local` |
| [linker script 入門（一）：MEMORY 畫倉庫、SECTIONS 放東西](../Embedded/linker-script-basics-memory-sections.md) | 接上一篇「`.o` 的位址都是 0」：用 STM32 風格的 `mini.ld`（FLASH `0x08000000`、RAM `0x20000000`）實際 `ld -T` 一次，`nm -n` 看 `f`、`a`、`b` 落在哪；`MEMORY` 的 `(rwx)`／ORIGIN／LENGTH 與 `SECTIONS` 的 `.text : { *(.text*) } > FLASH` 怎麼讀。實驗把 RAM 的 ORIGIN 改成 `0x20001000`，只有 `a` 跟著搬、`f` 不動；再用 flash 是書、RAM 是白板解釋為何程式碼放 flash；最後用「書架（LMA）與流理台（VMA）」五小步慢慢講 `.data` 的 VMA（RAM）≠ LMA（flash，存初始值 5）、`.text` 兩者相同，以及 startup 在 `main()` 前複製 `.data`、清 `.bss` |
| [linker script 入門（二）：位置計數器、書籤，與 startup 怎麼搬 .data、清 .bss](../Embedded/linker-script-symbols-startup.md) | 承上篇：`.` 是 linker 的游標，`_sdata = .;` 是在當下位址夾書籤，`_sidata = LOADADDR(.data)` 取 flash 上的初始值位置；用 `nm -n` 看實際的 `_sidata`／`_sdata`／`_edata`／`_sbss`／`_ebss`（`_sidata` 是 `A` absolute）。startup 用兩根手指（src／dst）複製 `.data`、一根手指清 `.bss`，C 裡要寫 `&_sdata`；清 `.bss` 是在兌現 C 標準「沒寫初始值的全域變數保證為 0」 |
| [一題經典的 ISR 面試題：compute_area 錯在哪裡？](../Embedded/isr-compute-area-pitfalls.md) | Nigel Jones「0x10 Best Questions」裡那段帶參數、回傳 `double`、做浮點乘法又 `printf` 的 ISR，逐一說明四個錯：前三個用 GCC x86-64 的 `__attribute__((interrupt))` 實測，編譯器直接報「must return void」「SSE instructions aren't allowed」；`printf` 編譯得過卻最危險（115200 baud 送 17 字元約 1.5 ms、不可重入、有鎖時會死結）。最後給「ISR 只存資料、舉 `volatile` 旗標，計算與 I/O 交給主程式」的寫法，含 32 位元 MCU 上共用 `double` 會讀到半新半舊的值、RTOS 改用 `xSemaphoreGiveFromISR` |
| [嵌入式 C 面試 Q&A（0x10 題）](../Embedded/c-test-0x10-embedded-qa.md) | 沿用 Nigel Jones「0x10 Best Questions」的 16 個主題，題目、範例與解答全部重寫，每題附一句話答案、原因與追問：巨集重複求值、`#error`／`_Static_assert`、宣告讀法、`typedef`／`static`／`const`／`volatile`、位元操作與讀改寫競爭、固定位址、ISR、整數提升、`~0UL`、`malloc` 碎片化、最長匹配。用 GCC 13.3 實測，並以 RISC-V 組合語言比較有無 `volatile` 的等待迴圈；最後有面試前複習表 |
| [Bring-up 學習路線：從 Blue Pill、BeagleBone Black 到 Tegra](../Embedded/bringup-learning-path.md) | 三階段路線：Blue Pill 練 OpenOCD + GDB → BBB 走 Boot ROM → SPL → U-Boot → kernel → Milk-V Jupiter 做 upstream bring-up，各階段連到已寫好的筆記。另整理 GDB／OpenOCD／debugger／JTAG vs SWD 的關係、BBB 不焊 JTAG 時的除錯方法（UART + LED、U-Boot 的 `loady`／`go`／`md`／`mw`、`earlycon`、debugfs），以及之後用 FT232H 接 BBB P2 的腳位、OpenOCD 設定與 nTRST 等注意事項 |
| [Tegra BSP 學習地圖](../Embedded/tegra-bsp-learning-map.md) | 從 Yocto／開機鏈 → driver + device tree → Jetson Orin 實作 → 深度補強的四階段路線圖。核心是一張**開機鏈對照表**：把 STM32MP1 的 TF-A BL2／BL31／OP-TEE／U-Boot 逐格對到 Jetson Orin 的 MB1-MB2／BL31／OP-TEE／UEFI(EDK2)，建構與燒錄則是 Yocto vs L4T 工具鏈、`flash.sh`／`l4t_initrd_flash.sh`。附每階段的完成條件與練習（QEMU out-of-tree platform driver、I2C 感測器 driver + `make dt_binding_check`、meta-tegra 自建 layer）|

---

## 二、開機流程與 Bootloader

| 文章 | 內容 |
|---|---|
| [開機流程（泛用概念）](../booting/boot.md) | 跨架構的共通骨架：Reset vector → 韌體／初階 bootloader → Bootloader → Kernel，解釋多階段開機為何存在、chain of trust 與 root of trust |
| [x86 Linux Boot Flow](../booting/x86_linux_boot_flow.md) | 從 Reset Vector `0xFFFFFFF0` 到 login：BIOS/POST/MBR 與 UEFI（SEC/PEI/DXE/BDS、ESP、Secure Boot）兩條路徑對照、GRUB 各載入階段、kernel 解壓縮與模式切換、initramfs、systemd target 順序、MBR vs GPT，含 `journalctl`／`systemd-analyze` 除錯與常見開機失敗原因 |
| [systemd](../Linux/systemd.md) | kernel 交棒後的 PID 1：為何取代 SysV init（平行啟動、cgroup 追蹤、socket activation）、unit 型別與 `.service` 三段、**`Wants`/`Requires` 管要不要拉起、`After`/`Before` 只管順序**、target 開機鏈、unit 檔優先序與 drop-in、`journalctl -b -1`；開機分析 `systemd-analyze` 的 blame／critical-chain／**`plot > bootup.svg` 時間軸圖讀法**（顏色、空白段代表在等誰；附 Ubuntu 24.04 cloud image 實測圖，cloud-init 卡住 10 秒），以及為何 blame 第一名不一定拖慢開機 |
| [RISC-V Linux Boot Flow](../booting/riscv_linux_boot_flow.md) | ZSBL → FSBL → OpenSBI → U-Boot SPL/Proper → Kernel：M/S/U-mode 特權層級與 CSR、SBI 介面與呼叫慣例、OpenSBI 三種韌體映像（FW_JUMP/FW_PAYLOAD/FW_DYNAMIC）、DTB 傳遞鏈、PLIC/CLINT 中斷架構，並比較 QEMU virt、HiFive Unmatched、VisionFive 2、Milk-V Pioneer 各平台 |
| [從零寫 bootloader（一）：學習路線圖，與在 QEMU 上跑起第一條指令](../booting/bare-metal-boot-lab.md) | **系列起點，不用任何韌體**：在 QEMU `virt` 上從 reset 後第一條指令開始寫。列出八階段路線圖（迴圈 → UART → 字串 → stack 與 C → 自己的 SPL → 例外與降 EL → 對照 TF-A／SPL／OpenSBI → 回到 Milk-V Jupiter 實機），arm64 為主、RISC-V 對照。實作前兩步：讀 RISC-V reset stub 留在 `a1` 的 DTB 位址與 `sp=0`、`mtvec=0` 這些伏筆；發現 arm64 `virt` 預設從 **EL1** 開始，`secure=on` 才是 EL3；在 EL3 用 `strb` 往 PL011 寫出第一個字元，並用 `objdump` 看 `ldr x0, =常數` 其實是 literal pool 讀取。附初學者會踩的五個坑 |
| [Das U-Boot](../Embedded/uboot.md) | U-Boot 實用速查：`printenv`/`setenv`/`saveenv` 環境變數、`bootcmd` 與 `bootargs` 差異、用 `tftp`／`fatload` 載入 kernel 與 dtb 後 `booti` 啟動 |
| [BeagleBone Black bring-up 練習：從 UART 到手動 bootz](../Embedded/bbb-uboot-bringup.md) | 實作紀錄：J1 debug UART 接線、錄原廠完整開機 log 當對照組、`bootdelay=0` 下靠持續送空白攔 autoboot；從記憶體角度走一次開機（ROM 把 MLO 搬進 SRAM → SPL 初始化 DDR、把 U-Boot 搬進 DRAM → U-Boot 重定位到頂端 → bootz 受 `bootm_size` 限制把 DTB／initrd 搬到 256 MB 內 → zImage 解壓到 `0x80008000`），附流程圖與完整記憶體地圖；在 U-Boot 用 `md`/`mw` 直接戳 GPIO1 點 USR LED（時脈 → pinmux → OE → SET/CLEARDATAOUT 四步）；手動 `load` + 驗 zImage／FDT magic + `bootz`；改走 TFTP（含 Tailscale subnet route 搶走回程路由的坑）；最後用 `omap2plus_defconfig` 自編 7.3 kernel 不帶 initrd 開機，拿掉 `net.ifnames=0` 會讓網卡改名 `end0` 而沒有 IP。完整過程整理成下一篇 |
| [BeagleBone Black 的 SPL 原始碼導讀：從 Boot ROM 到 DRAM](../Embedded/bbb-spl-source-walkthrough.md) | 照 U-Boot mainline 原始碼走一次 AM335x SPL，附流程圖與每步的程式碼片段：ROM 把 MLO 放進 SRAM `0x402F0400` 並用 r0 傳 boot parameters 指標 → `start.S` 第一件事把 r0 存到 `0x4030B424` → `crt0.S` 在 SRAM 頂端設 stack 與 `gd` → `board_init_f` 關 watchdog、解析 ROM 參數、讀 EEPROM（`A335BNLT`）、先調 TPS65217 電壓再鎖 PLL、用寫死的 MT41K256M16HA125E 參數設 EMIF → DRAM 可用後才清 BSS、把 `gd`／stack 搬到 DRAM（code 留在 SRAM）→ `board_init_r` 照 ROM 給的裝置與 FAT/raw 模式載 `u-boot.img`。另記 v2026.10 SPL 用 gcc 13.3 編會超出 SRAM 120 bytes |
| [SPL 當 BL2：arm64 pre-relocation 的三個約束，與 QEMU 的極限](../Embedded/spl-as-bl2-arm64-internals.md) | 承上一篇換成 arm64（ZynqMP）與「SPL 當 BL2」形態，用 GDB 把 relocation 之前的執行環境一個一個量出來：OCM 只有 256 KB 而且要分 61.5 KB 給 BL31（`0xfffea000`），所有限制都從這裡推導；`gd` 綁 `x18`（armv7 是 `r9`）是因為那時 `.bss` 沒清零、`.data` 可能不可寫；`board_init_f` 裡 `malloc` 必定回 NULL，因為 `malloc_limit` 要到 `board_init_r` 的 `spl_common_init()` 才設，錯誤訊息卻說 "alloc space exhausted"；用寫毒值的方式證實 BSS 清零排在 `board_init_f` 之後；`gd` 搬家後要 `dm_fixup_for_gd_move()`，因為 `uclass_root` 是嵌在 `gd` 裡的環狀 list sentinel；fdtgrep 靠 `bootph-*` 把 DTB 從 238 節點砍到 23 節點（49 KB → 4.7 KB）而且屬性用完就刪。最後記錄這條路在 QEMU 上跑不完：Rockchip 在 QEMU upstream 是 0 筆，`xlnx-zcu102` 則缺 CRL_APB 與 PMU firmware，UART 要時脈 → 時脈要問 PMU 形成循環依賴 |
| [LinkIt 7697 的 bootloader 原始碼導讀：向量表、自我搬移與 jump_to](../Embedded/mt7697-bootloader-walkthrough.md) | **Cortex-M 版的 bootloader 導讀**，照 MediaTek 公開的 Arduino SDK（commit `53acd43`）讀 MT7697 的第二階段 bootloader，並拿 Arduino 套件裡實際燒進板子的 `mt7697_bootloader.bin` 反組譯對照。先整理 MT7697 的記憶體（352KB SRAM、TCM `0x00100000`、SYSRAM `0x20000000`、外接 4MB flash 走 XIP `0x10000000`）與 flash 分區。核心是 linker script 的「**存在 flash、連結在 RAM**」（`> SYSRAM AT > XIP_LOADER_CODE`）：向量表 Reset 格不能寫 `ResetISR`，要手算 `0x10000000 + 0x80 + 1`；`ResetISR` 在 flash 上用 `bl getpc` 判斷位置、靠 GCC 產生 PC-relative 程式碼才能把自己複製到 SYSRAM，BSS 要用組語清（`KernelStack` 本身在 BSS），再用 `ldr r0, =main; bx r0` 長跳；`main` 把 VTOR 換成 RAM 上的表、SHCSR 寫 `0x70000`。`jump_to` 只有 `isb`／`dsb`／`mov sp`／`bx`，SP 寫死 `0x20040000`、PC 寫死 `0x10079001`，**不讀 app 的向量表**，所以 app 的 `Reset_Handler` 必須放在 `.init` 段當第一個位元組（跟 STM32 式 bootloader 的對照表）。最後發現燒錄工具送進 ROM 的 `da97.bin` 就是**同一份 bootloader 開選單、改連結在 RAM** 的版本，這正是 `ResetISR` 要判斷「已經在 RAM」的理由；實際燒的版本選單是關的 |
| [在 BeagleBone Black 上把自己編的 Linux 7.3 開起來](../Embedded/bbb-kernel-7.3-bringup.md)（[English](../Embedded/bbb-kernel-7.3-bringup-en.md)） | 上一篇的完整敘事版：`omap2plus_defconfig` 交叉編譯 mainline 7.3-rc7、確認 MMC／ext4／console／cpsw 都是 built-in 所以**不帶 initrd**，經 TFTP 開機到 SSH 驗收（`uname -r`、`/proc/cmdline`、ping）。一路的五個坑只有一個碰到 kernel：`bootdelay=0` 攔不下 autoboot、UART 轉接器和板子共用 USB hub 而在上電時掉線、Tailscale subnet route 搶走回程路由（用 `ip route get` 抓到）、拿掉 `net.ifnames=0` 讓網卡改名 `end0`、原廠系統軟重開卡死。附原廠 6.12 與自編 7.3 的開機時間對照 |
| [在 BeagleBone Black 上驗證 arm32 kexec，順便修掉一個 cpsw 的 kexec bug](../Embedded/bbb-kexec-cpts.md) | 承上一篇：u-root 的 arm32 kexec 實機驗證（`-L` 走 `kexec_load`、檔案放 `/dev/shm` 避開 SD）。抓到 u-root `pkg/dt` 不支援 32-bit `#address-cells` 的 bug；`Bye!` 之後沒輸出時用 `DEBUG_LL` + `earlyprintk` + decompressor `-DDEBUG` 讓黑箱說話；再追到 cpsw 在 probe 時就註冊 misc IRQ、CPTS 的 event pool 卻到 `ndo_open` 才初始化，kexec 後殘留事件造成 NULL deref。修了四次才對（清 `CPTS_EN` 會讓 `TS_PEND_RAW` 讀回 1），附 2026-10 kernel 取消 `Assisted-by`、AI 不得簽 DCO 與寄出的現況 |
| [在 BeagleBone Black 上寫一個最小的 platform driver](../Embedded/bbb-platform-driver.md) | 用 DT 的 `compatible` 比對、`devm_gpiod_get` 取 GPIO 點 USR LED：先做自己的 sysfs 屬性版，再改成 LED class（`container_of`、依 `gpiod_cansleep` 選 `brightness_set` 或 `_blocking`、不必寫 `remove`），掛 heartbeat trigger 實測。坑：omap2plus 把 `gpio-leds`／LED class／trigger 都編成 module、pinctrl 跟著 device 走、燈不亮先讀 `GPIO1_DATAIN` |
| [ARMv8 開機鏈三部曲（三）：U-Boot](../booting/u-boot.md) | 上一篇是指令速查，這篇是**原始碼層級的深入版**：U-Boot 作為 BL33 的角色、各 phase 切分、relocation、Driver Model、Standard Boot 與交棒 Linux 的協定。列在第三節與 TF-A／OP-TEE 兩篇同系列 |
| [MTK Boot 深入筆記:Preloader/DRAM Init 與 LK/AVB](../Android/boot-security/mtk-boot-deep-dive.md) | Part 1 是**這一節裡最貼近實機 bring-up 的一篇**：Preloader 作為 MTK 的 BL2 只能跑在幾百 KB SRAM、PMIC 上電與 DRAM 初始化這兩步佔了 bring-up 絕大多數問題；DRAM calibration 逐項拆解（MR discovery → ZQ → CA training → write leveling → DQS gating → RX/TX eye → DATLAT），以及 **Full-K vs Fast-K** 這個「改了 code 卻沒反應」的經典坑。判讀重點是 **window 寬度（margin）而非 pass/fail**，配合 shmoo 與 golden board 對照。附 coreboot 裡 MediaTek 官方開源的 DRAM calibration 程式碼當對照組。Part 2 轉到 LK 與 AVB，Android 視角見 [Android 系列索引](android_index.md) |
| [在 UEFI 階段用 gdb 除錯：從 QEMU 到 DXE dispatch 單步](../booting/uefi-gdb-dxe-debugging.md) | **把「SEC → PEI → DXE → BDS」那張架構圖變成能下中斷點的實作**，環境是 QEMU q35 + OVMF DEBUG build。前半是 build 會撞到的兩個坑：`GCC5` toolchain tag 已從 edk2 移除（除錯要選 `GCCNOLTO`，LTO 會把函式邊界打散讓 source-level stepping 對不上），以及 GCC 13 的 `-Werror=maybe-uninitialized` 要靠 DSC `[BuildOptions]` 而非 `tools_def.txt` 才修得掉。中段是讓 driver 停下來等你的土方法（entry point 放 `volatile` 旗標的等待迴圈，`-s` 不加 `-S`）與怎麼從 serial log 的 image base 自己算 section 位址（**不要背 `base + 0x240`**）。**核心是第四節**：`add-symbol-file <file> <addr>` 只重定位 `.text`，`.data` 沒搬，於是 backtrace 完全正確、全域變數卻讀出垃圾——症狀特別會騙人，要寫成 `-s .data <addr>` 才對。最後掛上 `DxeCore` 的 symbol 看見完整七層 dispatch 鏈，並在 `CoreDispatcher` 下中斷點觀察 Depex 分輪載入與 `mScheduledQueue` |
| [GRUB 修復](../booting/grub.md) | 灌 Windows 後 GRUB 被覆蓋、無法進 Ubuntu 的實際排除紀錄：`sudo os-prober` 找出 Windows 分割區 → `sudo update-grub` 重建選單 |
| [從按下電源到 Linux：PC、伺服器、Android、ARM Server 開機流程由淺入深](../booting/boot-flow-intro.md) | **這一節的入口總覽**，由淺入深五層：開機在做什麼 → PC 的 UEFI 五階段與「DXE 為何這麼肥」→ LinuxBoot／u-root 想砍掉 DXE → Android／嵌入式本來就沒有 DXE → ARM server 為何走回 PC 那一套。核心論點是**決定開機流程的是平台型態（開放通用 vs 垂直整合），不是 CPU 架構**；附 PC/UEFI 與 Android 各階段的對照表，以及「伺服器與手機都為了安全但出發點相反」（前者要換成看得見的程式碼，後者要從 BootROM 鎖死） |
| [LinuxBoot：用 Linux 取代韌體的開機流程](../booting/linuxboot.md) | **概論**：LinuxBoot 是什麼、2017 年由 Google／Meta 等發起、源頭是 Ron Minnich 1999 年的 LinuxBIOS（後來變成 coreboot）；它只取代 UEFI「平台初始化完成之後」那一段，SEC/PEI 仍保留。含核心元件、採用現況（Google 的 NERF、OCP Open System Firmware）與和 OpenBMC 的關係 |
| [LinuxBoot 與 u-root：用 Linux 取代 UEFI DXE 的伺服器韌體架構](../booting/linuxboot-u-root.md) | **深入版**：逐段對照 SEC/PEI/DXE/BDS 的職責、兩種實作方式（coreboot + LinuxBoot payload vs 保留廠商 SEC/PEI）、u-root 用 Go 寫 initramfs 的設計取捨與開機相關指令、`kexec` 怎麼繞過韌體直接換 kernel、為什麼只在資料中心流行、**為什麼 Android 用不到它**，以及和 OpenBMC 的分工 |
| [kexec：讓 Linux kernel 自己當 bootloader](../booting/kexec.md) | **LinuxBoot 最後一步的機制本身**：`kexec_load()` 與 `kexec_file_load()` 的差別（後者讓 kernel 自己解析 image，才能做簽章驗證）、載入與切換兩段流程、purgatory 的角色、kdump 怎麼靠預留記憶體保住 panic 現場、lockdown 與 `kexec_load_disabled` 的限制，以及硬體不會被韌體重置帶來的陷阱 |
| [u-root 與 LinuxBoot：20 秒伺服器開機是怎麼做到的](../booting/u-root-linuxboot-20s-boot.md) | **追一個常被誤傳的數字**：「20 秒」出自 Ron Minnich 2017 年在 coreboot mailing list 回報的 OCP Winterfell 開機實驗，量的是開機到 kexec，不是 build。拆解 dhclient → wget → gpgv → kexec 的流程，並逐項標出哪些加速原因有一手來源、哪些只是依架構推論；也整理 NERF／LinuxBoot／u-root／Heads 的命名沿革與 u-root 從 source mode 到 `gbb` mode 的構建方式。和上面兩篇 LinuxBoot 的差別：那兩篇講架構，這篇講一個具體數字從哪來 |
| [Arm SystemReady：讓 Arm 平台做到「裝了就能開機」](../booting/arm-systemready.md) | Arm 對抗生態碎片化（「一板一 image」）的標準與認證計畫：從 2018 ServerReady → 2020 SystemReady 四個 band → **2024 年底重整成兩個 band**（SystemReady Band 走 UEFI+ACPI、Devicetree Band 走 UEFI+DT，LS/LinuxBoot band 退場）；底層規範（BSA／BBR 等）認證的是什麼、ACS 測試怎麼跑、對產業的意義與現實面的限制 |
| [Android Generic Bootloader（GBL）介紹](../Android/boot-security/android-gbl-intro.md) | **同一條 UEFI 線在 Android 上的落點**：Google 用 Rust 寫的 UEFI application 取代各家 vendor bootloader 的 Android 專屬邏輯，理由之一正是「與 Arm SystemReady 方向一致」。想看 UEFI protocol 當成廠商擴充點怎麼用，這篇是具體案例。Android 視角見 [Android 系列索引](android_index.md) |

---

## 三、ARM Trusted Firmware 與 Secure World

> 這三篇同時屬於 Android 分類。Android 視角的**深入版**請見 [ARM Trusted Firmware (TF-A) 解析](../booting/ARM_Trusted_Firmware_解析.md) 與 [Secure Boot 解析](../booting/Secure_Boot_解析.md)，完整清單見 [Android 系列索引](android_index.md)。

| 文章 | 內容 |
|---|---|
| [ARM Trusted Firmware (ATF)](../booting/atf-glossary.md) | **名詞與對照表為主**：BL1~BL3-3 階段對應表（含 EL 層級）、EL0~EL3 權限分層表、TrustZone 的 Secure/Normal World 與 OP-TEE 元件樹、TrustZone vs 機密運算比較、ARMv7-A/v8-A/v9-A 安全模型演進表，以及 TrustZone → CCA 的 mermaid 時間軸 |
| [ARM Trusted Firmware（TF-A）](../booting/atf.md) | **散文式說明為主**（與上篇不同檔案）：逐段講 BL1（AP Trusted ROM）、BL2（Trusted Boot Firmware）、BL31（EL3 Runtime Firmware 常駐 Secure Monitor 並實作 PSCI）、BL32（OP-TEE）、BL33（U-Boot/UEFI）各自職責，附 Arm Juno 官方文件等參考連結 |
| [一支手機從開機到連上網，中間跨過了幾道信任邊界](../booting/mobile-trust-boundaries.md) | 把 TF-A 的分階段模型放回一整支裝置的脈絡：BootROM 為何是不可變的信任根、efuse 存的是公鑰雜湊而非公鑰、簽章 ≠ 加密、anti-rollback 的單向代價；接著跨出 AP 談 **modem 這個獨立信任域**（協定處理器／基頻 DSP／RF 的分工、1 ms subframe 的硬性即時要求、IOMMU/SMMU 為何是 CP 值最高的緩解措施）；最後談整合階段：PSA 生命週期狀態、「有支援 ≠ 有生效」、**驗證「攻擊失敗」而非「機制存在」**，以及五類典型實作缺陷 |
| [ARM Trusted Firmware 元件](../booting/arm_trust_firmware.md) | 速記卡：What／Why／When（ARMv8 引入 TrustZone + EL3、2013-14 首版、2015 成標準）、主要元件列表（BL 各階段、TF-A、PSCI、SMC Dispatcher、SiP service、憑證鏈／RoT）與待補的名詞清單 |
| [ARMv8 開機鏈三部曲（一）：Trusted Firmware-A](../booting/tf-a.md) | **對照 upstream 原始碼的深入版**：BL1/BL2/BL31/BL32/BL33 分工、FIP 打包與 `fiptool`、以 ROTPK 為根的 TBB/TBBR 憑證鏈；BL31 常駐 EL3 後怎麼依 SMCCC 的 Function ID 把 SMC 分派給 PSCI、SiP service 與 SPD（`opteed`）；Linux 的 CPU hotplug／suspend／reboot 如何經 DT 的 `psci` node 走到 BL31；新架構 SPMD + SPMC（FF-A）如何取代「一個 Trusted OS 配一個專用 SPD」。附 QEMU v8 觀察開機 log 與面試 Q&A |
| [ARMv8 開機鏈三部曲（二）：OP-TEE](../booting/optee.md) | BL32 視角：`optee_os`（S-EL1 核心 + S-EL0 TA）、Linux TEE subsystem／OP-TEE driver、`libteec` 與 `tee-supplicant` 四塊的分工；`TEEC_InvokeCommand()` 一路到 TA `TA_InvokeCommandEntryPoint()` 的完整呼叫鏈，以及反方向 RPC（secure world 請 normal world 幫忙配記憶體、存檔、載入 TA）；pseudo TA vs user TA、foreign interrupt 處理、TA crash 用 `symbolize.py` 解 abort dump。附 QEMU 跑 `xtest`／`hello_world` |
| [ARMv8 開機鏈三部曲（三）：U-Boot](../booting/u-boot.md) | BL33 視角：TPL/VPL/SPL/U-Boot proper 各 phase（Rockchip、Allwinner 的 SPL 直接當 BL2 並用 `CONFIG_SPL_ATF` 載 BL31）、`board_init_f` → relocation → `board_init_r` 骨幹與 `gd`、Driver Model（uclass/udevice/`U_BOOT_DRIVER`）、從 `distro_bootcmd` 演進到 Standard Boot（bootdev/bootmeth/bootflow）、FIT verified boot；交棒 arm64 Linux 的協定（x0 = DTB、x1~x3 = 0、MMU off）與交棒前的 DT fixup；AVB／A/B／fastboot 整合與「量產 Android 手機多半不用 U-Boot」的現實 |
| [實作篇：在 QEMU 上從原始碼拼出完整 Secure Boot 鏈](../booting/tf-a-optee-qemu-from-source.md) | **動手篇，不走 OP-TEE build repo**：分別從原始碼 build `optee_os`／`optee_client`／`optee_test`／kernel／TF-A，用 `SPD=opteed` + `ARM_LINUX_KERNEL_AS_BL33=1` 拼成 BL1→BL2→BL31→BL32→BL33 五段鏈並跑完 xtest（10608 subtest 全過）。記錄九個只有自己接才會遇到的坑：semihosting 與 flash 兩種開機方式互斥、OP-TEE 的 console 在第二個 secure UART（`0x09040000`）、**探測 gdb port 會讓 `-S` 失效**、用 debug info 而非手算 offset 讀 `entry_point_info`、world switch 方向看 `flags` 的 `SMC_FROM_NON_SECURE` 而非 FID、U-Boot 搬不動 50 MB kernel、kernel 進 FIP 後要內建 cmdline／initramfs、initramfs 缺 `/dev/console` 導致 init 輸出全失、cross-compile xtest 的 header 與 `-Wl,-rpath-link=` 問題。附「QEMU 教不了你的事」一節 |

---

## 四、建置系統

| 文章 | 內容 |
|---|---|
| [Yocto Project](../Embedded/yocto.md) | Yocto 是建構框架而非發行版：BitBake 引擎、Recipe（`.bb`／`SRC_URI`／`DEPENDS`）、Layer（`meta-*`／`bblayers.conf`）、`MACHINE`/`DISTRO`，以及 `source oe-init-build-env` → `bitbake core-image-minimal` 的基本流程與產物位置 |
| [Buildroot](../Embedded/buildroot.md) | `make menuconfig` 與 `make uboot-menuconfig` 兩個設定入口，附 mermaid 圖說明 Buildroot 統管 kernel 與 U-Boot、kernel 底下再掛 Driver 與 Device Tree 的關係 |

---

## 五、韌體工程實踐

| 文章 | 內容 |
|---|---|
| [Bring-up：新硬體從「不會動」到「能量產」](../Embedded/bringup-article.md) | 從一顆回廠的工程樣品到能量產的完整戰役，拆成**晶片（silicon）／板級（board）／軟體韌體**三層 bring-up：上電前阻抗檢查、電源/時脈/reset sanity、建 JTAG 通道、逐一驗 IP（DDR training、SerDes 眼圖、PVT corner shmoo）、first UART print → DDR init → kernel to shell 的軟體推進、分層隔離的 debug 方法論、常見坑（strap pin、pinmux、clock gating、cache coherency）、re-spin 決策的經濟學，以及「好的 bring-up 從 tape-out 前就開始」 |
| [Firmware Image 管理](../Embedded/firmware_image_management.md) | 把「正式 vs 非正式 image」對應到五個軟體工程概念：Release Channels（Chrome 的 Canary/Dev/Beta/Stable）、Build Promotion（build once, promote many）、Nightly Build + Trunk-Based Development、Shift-Left Testing、Release Candidate 與 release branch 凍結 |
| [Firmware Testing](../Embedded/firmware_testing.md) | 目前僅是連結收藏：FOSDEM 2022 的 LAVA/openQA 議程、Linaro validation 平台，以及韌體團隊 CI/CD、OpenWrt CI/CD 兩篇文章 |
| [Android 韌體／Embedded／系統整合 Q&A](../Android/android-firmware-embedded-si-qa.md) | 問答形式的總複習：Embedded 段涵蓋 linker script 與 startup、ISR 限制、`volatile` 不等於執行緒安全、priority inversion／inheritance、mutex vs semaphore vs spinlock、DT `compatible` 與 probe、DMA 與 cache 一致性、I²C／SPI／UART 選型；另含 Android 平台與系統整合的除錯情境 |

---

## 六、硬體與晶片

| 文章 | 內容 |
|---|---|
| [半導體](../半導體/半導體.md) | 半導體基礎：N/P 型摻雜、PN 接面、MOSFET、CMOS；產業鏈分工（fabless／foundry／OSAT／IDM）與代表廠商；光罩、微影、蝕刻、沉積、離子佈植等製程與製程節點意義 |
| [晶片](../半導體/晶片.md) | 影片筆記：Apple M5 與 NVIDIA 路線的比較（「Copying Nvidia?」），含三張截圖 |
| [NVIDIA GPU](../Embedded/gpu_nvidia.md) | Linux 上確認 NVIDIA 驅動狀態的指令與實測輸出：`lsmod \| grep nvidia` 看 `nvidia`/`nvidia_uvm`/`nvidia_drm`/`nvidia_modeset` 模組相依、`nvidia-smi` 查 RTX 5070 Ti 的驅動版本、CUDA 版本、溫度功耗與佔用 VRAM 的 process |
| [VAD 與 Silero VAD 的晶片效能](../AI/vad-silero-chip-performance.md) | VAD 是語音 pipeline 最前面的守門員（能量閾值 → WebRTC VAD 的 GMM → 小型 NN 的演進）；**Silero VAD** 規格（~1–2 MB、16 kHz 每 512 samples、STFT → CNN → 有狀態 LSTM、ONNX）；為什麼它是 always-on workload（每天約 270 萬次推論），關鍵指標是每次推論能耗、跑在哪個 core、能否讓 AP 睡覺、SRAM 佔用而非 TOPS；LSTM／batch=1／高頻 invoke 對 NPU 不友善之處；晶片廠為何在意與自行量測的方法表 |
| [Raspberry Pi](<../Embedded/raspberry-pi.md>) | 單板電腦筆記：用 Raspberry Pi Imager 燒錄 OS 並預先設定 SSH／Wi-Fi／帳號、GPIO 接周邊的應用場景、官方文件與一支影片連結 |
| [讀電路圖（Schematic）入門：以 Raspberry Pi 3 Model B 為例](../Embedded/schematic-rpi3b.md) | 讀圖基本功：格線座標與標題欄、位號字首（R/C/L/D/Q/U/J/F/X/PP）、數值與**公制封裝代碼**（`1005`＝0402）、net label／off-page connector、NC 與 active low、BGA 球位、讀圖順序（電源 → 時脈／reset → debug → 周邊）。再對照官方 reduced schematics 逐區走：理想二極體與 TVS、**用 RC 延遲與兩顆電晶體做出的上電順序**（3V3 → 1V8 → 5V_CORE → VDD_CORE → RUN）、I2C 可調核心電壓、19.2MHz crystal、J2 RUN 排針、**APX803 低電壓偵測讓紅燈熄滅**、GPIO 為 3.3V 的推法、UART pin 8/10、I2C1 板上 1.8k 上拉、HAT ID EEPROM 腳、PWM 音訊濾波；最後用測試點 PP7/8/9/58/21 排出不開機的量測順序 |
| [FT232H 驅動 0.96" SPI TFT（ST7735）](../Embedded/ft232h-spi-tft.md) | 實作紀錄：用 FT232H 的 MPSSE 當 USB 轉 SPI，在 Windows 上用 Python（pyftdi + Blinka）驅動小 TFT。附 **FT232H 腳位定義**（D0–D3 在 SPI／I2C／JTAG 下的固定功能、C0–C7 當 GPIO、Adafruit 板 I2C 開關用 SPI 時要關）、接線表、Zadig 換 WinUSB 與 libusb DLL 的錯誤訊息對照。主要的坑：**0.96" 不一定是 80×160**，這片其實是 128×64；ST7735 RAM 是 132×162，用「在整塊 RAM 上畫刻度尺」量出可見視窗 offset（2, 67）；紅→黃、綠→紫、藍→淺藍代表 `invert` 和 `bgr` 都設反。最後做成新聞＋時鐘小螢幕：Google 新聞 RSS 用標準函式庫解析、中文按像素寬度逐字斷行、長標題逐行上捲、RSS 放背景 thread、只在內容變了才送畫面；`render()` 不碰硬體，可先存 PNG 放大檢查排版。附截圖與完整程式碼（`static/code/ft232h-spi-tft/`） |
| [用 FT232H 當 JTAG 除錯器（STM32 Blue Pill）](../Embedded/ft232h-jtag-stm32.md) | 實作紀錄：把 FT232H 的 D0–D3 接到 Blue Pill 的 PA14／PA15／PB3／PA13（PA13、PA14 在尾端 SWD 排針），用 OpenOCD `ftdi` driver 當 JTAG 除錯器（`layout_init 0x0008 0x000b` 逐位元解釋）。`scan_chain` 掃出兩個 TAP：ARM JTAG-DP `0x3BA00477`（IR 4）與 ST boundary-scan `0x16410041`（IR 5），附 IDCODE 欄位拆解；再讀 DBGMCU_IDCODE／CPUID／Flash size 確認是正版 STM32F103C8。接著燒一支 272 bytes 的裸機 blink（直接寫 RCC／GPIO 暫存器），GDB 停在 `main()`、單步、看 ODR 切換 LED。主要的坑：**BOOT0 = 1 時 reset 跑 ROM**，要從向量表手動設 SP／PC 並設 VTOR；Windows **Smart App Control 擋沒簽章的 GDB**（`0xC0E90002`），改用 Arm 官方有簽章的工具鏈；`init` 後立刻 `halt` 要先 `sleep`；中斷點設在跑不到的行會讓 `continue` 卡住。附完整檔案（`static/code/ft232h-jtag-stm32/`） |
| [在 Blue Pill 上跑 dapboot：GDB 單步看 bootloader 交棒，再用 USB DFU 換 app](../Embedded/dapboot-bluepill.md) | 承上一篇與 [MT7697 bootloader 導讀](../Embedded/mt7697-bootloader-walkthrough.md)：在同一塊 Blue Pill 燒開源的 USB DFU bootloader dapboot（`8a1f099`，`BLUEPILL`），app 放在 `0x08002000`。先讀原始碼：進 DFU 的三個條件（`BKP_DR1 == 0x4F42`、BOOT1 跳線、app 初始 SP 不在 RAM），**沒有 CRC 也沒有簽章**。WSL 用 Zephyr SDK 0.10.3 編譯（`PREFIX` 要帶 `-`、沒有 newlib-nano 要拿掉 `nano.specs`，產出 6,744 bytes）。app 進入點記下 dapboot 留下的狀態：VTOR 是 **`0x0000_2000`**（靠 F1 的 flash 開機映射）、`RCC_CFGR 0x001DC40A` 拆出 HSE×9 = 72MHz。GDB 在 inline 後的 7 條交棒指令逐條 `stepi`，看 VTOR、MSP 換掉、`blx 0x080020a1` 後 PC 落在 `0x080020a0`。用 JTAG 寫 backup register 強制進 DFU，從晶片讀 USB 的 FNR／DADDR 確認 SOF 與位址；Windows 靠 MS OS 描述元自動綁 WinUSB（`1209:db42`），`dfu-util -D -R` 換成慢閃 v2 並讀回比對。坑：app 啟動碼寫死 VTOR、dapboot 列舉後收到 bus reset 會重開回 app、**OpenOCD `verify_image` 在 `0x20000000` 跑 CRC 小程式蓋掉 app 的 RAM**。附完整檔案（`static/code/dapboot-bluepill/`） |
| [把 STM32F103 的 ROM bootloader 讀出來：從向量表、啟動組語追到 C 的 main](../Embedded/stm32f103-rom-bootloader.md) | 承 dapboot 那篇：用 JTAG 把出廠內建、不開源的 system memory bootloader（`0x1FFF_F000`，2KB）讀出來反組譯，沿「向量表 → 啟動組語 → RAM 初始化 → C main」走一遍。先釐清 **MCU 沒有 DRAM 初始化**，SRAM 上電即可用，所謂 RAM 初始化只是設 SP、複製 `.data`、清 `.bss`。向量表只有 4 格，MSP `0x200001FC` 表示只用 SRAM 開頭 512 bytes，HardFault 直接寫 AIRCR 重開。啟動流程是 ARM 編譯器的 `Reset_Handler` → `__main` → `__scatterload` → `main`，而區段表**是空的**（沒有全域變數）。`main` 用 HSI/2×6 = 24MHz、開 IWDG、設 PA9／PA10，用 **SysTick 量 `0x7F` 的 7 個位元時間**直接得出 `USART_BRR`，設 8E1 後送 ACK `0x79` 進命令迴圈；開頭複製到 stack 的 16 bytes 就是 AN3155 GET 回應（版本 2.2 與指令清單）。靜態分析每一步都附指令與輸出（`objdump --adjust-vma`、`xxd -e` 讀 literal pool、用 `bl` 呼叫次數認出 putc／getc／flash 解鎖）。第二部分**不動 BOOT0**，用 GDB 手動載入 ROM 的 MSP／PC 在板子上實跑，以 `hbreak` 逐段讀出 `RCC_CFGR 0x0010000A`（SWS=PLL）、`GPIOA_CRH 0x444444B4`、stack 上的 GET 回應，再塞入假的量測值得到 115200 baud 的 `BRR = 208`、ACK 送出後 `SR = 0xC0`。最後和 STM32CubeF1 IAP 範例、dapboot 對照（進入條件、時脈、VTOR 由誰設、同樣的 `& 0x2FFE0000` 檢查，並指出這個 mask 只涵蓋 RAM 前 128KB，大 RAM 型號照抄會出事）。逐項對照 AN2606 Table 46 全部吻合，並在反組譯中找到 V2.2 的位址分類函式：RAM 前 512 bytes 不在合法範圍內，Read／Write／Go 一律 NACK。附 dump、反組譯與 GDB 腳本（`static/code/stm32f103-rom-bootloader/`），ROM 本身不放進 repo |
| [自己寫 STM32F103 的 startup 和 SysTick 中斷：用 GDB 看 CPU 從向量表走到 main、再被中斷打斷](../Embedded/stm32f103-startup-systick.md) | 承 ROM bootloader 那篇，改成自己寫一遍：不用 HAL／CMSIS／libc，手寫向量表、`Reset_Handler`、linker script（`.data` 的 `> RAM AT > FLASH`、`_sidata`），放在 dapboot 後的 `0x0800_2000`。GDB 停在 startup 各階段：進 `Reset_Handler` 時全域變數是上一支程式的殘值（`add-symbol-file` 載入 dapboot 符號查出是它的 `usb_strings`，再用硬體 watchpoint 抓到寫入者是 dapboot 自己的 `.data` 複製迴圈；附記憶體配置與開機交棒的 mermaid 圖），複製 `.data` 後 `speed = 200000`，清 `.bss` 後 `blink_count = 0`；ELF 11156 bytes 只有 236 bytes 進晶片，其餘是給 GDB 的符號與除錯資訊；程式在跑時用 `set var` 或直接寫 `0x2000_0000` 改變數，LED 當場變速。第二課用 SysTick 中斷閃燈：向量表擴到 16 格（第 15 格 `0x3C`），停在 handler 第一條指令看硬體 push 的 8 個字、`IPSR = 15`、`LR = 0xFFFFFFF9`（EXC_RETURN）、約 13 cycle 的中斷延遲，並從 `_estack` 倒推 SP 下降 36 bytes（8 個字 + xPSR bit9 的 4 bytes 對齊；`CCR.STKALIGN` 在 r1p1 預設關，是 dapboot 打開的）。實測發現 dapboot 把時脈留在 HSE×9 = 72MHz（`RCC_CFGR 0x001DC40A`），照 8MHz 算會快 9 倍；三個 VTOR 版本對照：不寫也能跑（dapboot 已設 `0x2000`），寫成 `0x0800_0000` 則中斷落入 dapboot 的空 handler（`bx lr`），不當機但 LED 不閃（在空 handler 設 `hbreak` 證明中斷有進來；附三種 VTOR 的 mermaid 圖）。文末附 10 題自我檢查（可展開看答案，含閉卷重做時答錯的 SP 總下降量與「不設 VTOR 何時會壞」）。附 GDB 的坑：OpenOCD 只收一個連線、`detach` 不會 resume、`monitor halt` 後要 flush register cache |

---

## 七、矽後驗證與半導體量產測試

> 兩段相接的故事。前半是 **post-silicon validation（矽後驗證）**——first silicon 從 fab 回來之後，在「跑得飛快但幾乎什麼都看不到」的條件下把 bug 找出來，並用電壓／頻率／溫度掃描決定這顆矽在什麼條件下能用。後半是**量產測試**——把驗證階段學到的東西，變成 CP／FT／SLT 上跑的 pattern 與分級規則。從系統整合／韌體工程師視角看，這整條線決定了拿到手的矽是什麼品質、怎麼分級，以及 MTBF 這類軟體穩定性度量為何落在整合團隊。

| 文章 | 內容 |
|---|---|
| [IC 設計的前段／中段／後段](../半導體/ic-design-flow.md) | **這條鏈的上游**：從 Spec 到 GDSII 的完整數位 IC 流程。前段（架構／微架構／RTL coding／驗證方法學：directed、constrained random、formal、emulation）；中段（Synthesis 與 SDC 約束太鬆/太緊的後果、DFT 的 Scan/MBIST/ATPG/JTAG/compression、LEC 等價性驗證）；後段（Floorplan→Placement→CTS→Routing→Signoff，含 STA/IR Drop/EM/DRC/LVS/Antenna/SI 檢查表）。另談「中段」邊界在各公司浮動、類比 IC 沒有合成步驟、流程實為迴授而非瀑布。**與下方量產測試系列直接相接**：DFT 決定了 ATE 上能測到什麼 |
| [Post-Silicon Validation 入門](../半導體/post-silicon-validation-introduction.md) | **tape-out 之後那一整段**：先用一張對照表講清楚 pre-Si 與 post-Si 的根本取捨——模擬什麼都看得到但跑不快，真晶片跑得飛快但只剩 pin 與 debug port，以及為何 state space、模擬深度、類比行為、製程變異、model 本身出錯這五件事讓 pre-Si 不可能做完。接著走完五個階段：階段 0 tape-out 前就要決定的 **DFD（Design-for-Debug）**（trace buffer、trigger、debug bus——**tape-out 後就沒得加**）、階段 1 bring-up 的檢查順序（power → clock/reset → JTAG → BIST → 第一條指令 → 開機）、階段 2 功能驗證（ISA、RIT 對 golden model、compliance、power virus、concurrency）、階段 3 用 shmoo 掃電氣角落、階段 4 debug 與 triage、階段 5 errata／workaround／stepping 決策。末尾是一個逐日推進的 debug case study（6 小時才當一次 → 建立重現性 → 敏感度掃描判定 setup violation → 找到加速條件把 MTTF 壓到 40 分鐘 → 縮測試回 pre-Si 定案 → metal fix 與 errata），與職務所需技能、相關職位分工 |
| [Shmoo 與電氣驗證](../半導體/shmoo-and-electrical-validation.md) | **上篇階段 3 的展開**：功能對了不等於能出貨，電氣驗證回答的是「在什麼條件下才不會算錯」。先講 V／F／T 三個旋鈕各自怎麼影響 timing（含 **temperature inversion**——先進製程低電壓下最壞角落可能是低溫而非高溫，這是常見的直覺陷阱），加上製程角落 SS/TT/FF 與 NBTI／HCI 老化。主體是**怎麼讀 shmoo plot**：乾淨斜線 = 正常 critical path；中間破洞 = PLL jitter／LDO 不穩／PDN 共振／lock 範圍邊界；左下角（高壓低頻）壞掉 = hold violation，降頻救不了；邊界毛躁 = 先懷疑環境再懷疑晶片。再談 **Vmin 是一個分布不是一個數字**（要外推到目標良率並疊 aging 與量測 margin，離群值要追），以及 Vmin 通常被 SRAM bitcell 與類比 IP 限制而非邏輯 critical path。最後是測試環境與時間成本（一次 characterization 動輒上百小時，自動化本身就是核心技能）、四個常見陷阱（量到的不是 die 上的電壓、溫度沒穩、測試順序的歷史效應、把環境問題當晶片問題），與資料最終如何變成 datasheet 規格、binning 規則與 DVFS 表 |
| [半導體量產測試全景](../半導體/semiconductor-test-overview-cp-ft-slt-ate.md) | **系列總綱**：CP（晶圓）→ FT（封裝後）→ SLT（出貨前）三個 test insertion 加上 ATE（設備）的定位；結構性 vs 功能性兩種測試哲學、「缺陷越晚發現越貴」的十倍法則經濟學、四角色對照表，以及從 chip vendor 看品質過濾／良率歸因／產品分級／閉環回饋四件事 |
| [ATE 是什麼](../半導體/what-is-ate.md) | 破除最常見的混淆——ATE 是 CP/FT **共用的設備**，不是一個測試階段。DFT／ATPG／scan chain 的結構性測試原理、fault model 與 coverage、市場格局，以及 ATE 覆蓋率的先天極限（為何仍需要 SLT） |
| [CP 晶圓測試](../半導體/what-is-cp-wafer-test.md) | 封裝前用探針卡扎裸 die、產出 wafer map 篩壞品；探針卡的接觸電阻／寄生電感如何限制高頻與大電流測試、CP 能不能省（盲封），以及最容易混淆的 CP vs WAT（測產品 vs 測製程） |
| [FT 最終測試](../半導體/what-is-ft-final-test.md) | 封裝後為何要再測一次（封裝製程也引入缺陷）、socket／load board 環境、以及 FT 不只判生死還做 speed binning（Fmax／Vmin 分級，直接決定 SKU 與 DVFS 設定） |
| [SLT 系統級測試](../半導體/what-is-slt-and-why-chip-vendors-care.md) | 出貨前把晶片放進類產品板開機跑軟體，攔 ATE 抓不到的跨 IP／邊際／軟硬互動缺陷；為何對 chip vendor 重要（DPPM 合約承諾、缺陷逃逸的乘數成本、大客戶把系統品質推回 vendor、閉環回饋），以及 SLT 本質是平台軟體 |
| [DFT（Design for Test）工程實務](../半導體/DFT_Design_for_Test_工程實務.md) | **設計端**：把上面「ATE 靠 DFT 才測得到內部」展開成設計方法——為何幾億電晶體只能靠幾百支 pin 觀測、fault model（stuck-at／transition／bridging）、Scan Design 的 shift-in→capture→shift-out 與實務重點、ATPG 覆蓋率指標與 test compression、MBIST／LBIST（LFSR + MISR）、Boundary Scan（JTAG／IEEE 1149.1）TAP 狀態機，以及 DFT 在設計鏈與 chip vendor 組織裡的位置 |
| [DFT Verification 學習筆記](../半導體/DFT_Verification_學習筆記.md) | **驗證端**：DFT 的 simulation-based 驗證需要的知識結構——VCS/Verdi 的 RTL/gate-level tracing 與 X-propagation debug、IP／cluster／full chip 三層驗證與收斂指標、SDF back-annotation、把 ATPG pattern 拉回 gate sim 驗證、SoC 基本盤（clock/reset/power rail/IO pad/package）與 DFT 的關係、Tcl/Python 自動化，附自我檢查清單與名詞速查 |
| [MTBF 與系統整合](../半導體/mtbf-and-why-si-owns-it.md) | **延伸篇**：前面講「矽」的品質，這篇講「軟體堆疊」的品質怎麼度量。為何 MTBF fail 天生沒 owner、是 build 層級度量、與 CI 同一套肌肉、直接面對客戶，因而落在系統整合（SI）的主場；附 MTBF triage 實務循環 |

---

## 八、Driver 與效能觀測

> 前面幾節講的是「板子怎麼開起來」；這一節講開起來之後——資料怎麼在硬體與 kernel 之間搬，以及效能出問題時該從哪一層看。

| 文章 | 內容 |
|---|---|
| [MediaTek UART APDMA：從 Virtual FIFO 硬體模型讀懂 `mtk-uart-apdma.c`](../Embedded/mtk-uart-apdma.md) | 對照 upstream `drivers/dma/mediatek/mtk-uart-apdma.c` 與 `8250_mtk.c` 逐段讀：為何高速 UART（BT/GNSS/modem）需要 DMA、**VFF（Virtual FIFO）** 的 ring buffer + 硬體讀寫指標模型、用額外一個 wrap bit 解 full/empty 歧義、TX/RX 中斷門檻為何刻意不對稱、完整 register map、建立在 virt-dma 之上的三層結構、TX/RX/terminate 三條路徑，以及 DT 綁定與 32→35 bit 定址演進。附八點除錯清單，重點是**兩種無聲降級**（port 是 console 就強制關 DMA、`dma-names` 數量不對就靜默退回 PIO）。文末區分公開來源與作者推論 |
| [DMA-BUF Heaps 完整導覽：Android 記憶體共享機制的前世今生](../Android/dma-heap-guide.md) | 一塊 buffer 要依序經過 camera sensor → ISP → GPU → encoder → display 五個不同廠商的 IP，各自對「實體連續／對齊／cacheability／TZ 保護」的要求彼此衝突——這就是需要專門配置器的起點。從 PMEM 群雄割據 → dma-buf 誕生（3.3）→ ION 的十年 → dma-heap 接班（5.6）講歷史包袱，再拆 exporter/importer 分工、`dma_buf_ops`／`dma_resv`／`dma_fence`／`sync_file` 各自負責什麼、System heap 與 CMA heap 的差別、page pool 與 deferred free 為何存在。六條核心 flow（註冊／配置／import 與 DMA 對映／CPU 存取與 cache 維護／釋放／fence 同步）逐段追。最後是 ION → dma-heap 遷移對照（**每個 heap 各自一個 `/dev/dma_heap/*` node，權限終於能用檔案模式與 SELinux 分開**）、`dmabuf_dump` 觀測，與六個踩雷（dma-buf 洩漏在記憶體統計上隱形、忘了 sync、對 CMA 期望過高、heap 名稱不可攜、GKI 下 vendor heap 註冊時機） |
| [Hibernation：一份可以寫回 kernel 記憶體的快照](../Linux/hibernation.md) | 換一個角度看 S4——重點不是省電，而是「**hibernation image 是一份可以被完整寫回 kernel 記憶體的資料**」。先建立 ACPI 電源狀態座標，再講 swsusp 怎麼做出 snapshot、image 在 swap 裡的長相；最反直覺的是**過程中存在兩個 kernel**（做 snapshot 的與 resume 時載入的）。`dev_pm_ops` 四組 callback（suspend/freeze/poweroff/restore）的語意差異與最常見的 bug 模式、freezer 為何是協作式而非搶佔式、**信任鏈在這裡斷開**的安全問題，以及分階段隔離／`pm_trace`／image 太大等除錯手法。最後解釋 ARM/Android 為何幾乎不用 S4，並區分同名不同物的 Android App Hibernation |
| [用 QEMU 學 kdump：從設定到用 crash 抓出 NULL 指標](../Linux/kdump-qemu-lab.md) | **把 [kexec](../booting/kexec.md) 第五節的 kdump 親手做一次**：在遠端主機用 QEMU/KVM 跑 Ubuntu 24.04 cloud image（不需要 host sudo、不需要螢幕），說明為何不能用 Docker（容器沒有自己的 kernel）。逐步確認 `crashkernel=` 預留、`/proc/iomem`、`kexec_crash_loaded`，再用 sysrq-c 與一個故意 NULL deref 的 module 產生 vmcore；用 `crash` 從 `sys`、`log`、`bt` 讀暫存器（`RDI=0` 就是參數 `p`、`ORIG_RAX=0x139` 是 `finit_module`），最後 `dis -l` 對到原始碼第 10 行。附七個實測踩坑：ddebs 落後最新 kernel 要改走 Launchpad、Ubuntu 內建 crash 8.0.4 在 Oops dump 上 `bt` 會 segfault、當機前沒 `sync` 檔案會消失 |
| [PCIe 降寬實例：LnkSta 顯示 downgraded 時怎麼判斷](../Linux/pcie-link-width-debug.md) | 用一張只跑 x2 的 RTX 3060 走一遍：先查**上游 port** 算出合理上限，再**加負載並確認 GPU 使用率**，分出「閒置省電的降速」和「真的降寬」，最後用實測頻寬驗證；附判斷流程圖，以及負載沒跑起來差點誤判的坑 |
| [異構 SoC 的 IPC 與三種 Domain：一份自學地圖](../Embedded/til-heterogeneous-ipc-and-domains.md) | 先解決「domain 一詞在不同文件指不同東西」造成的學不下去：拆成 **lifecycle（`remoteproc`）／power（`genpd`）／memory（IOMMU、carveout）** 三個獨立面向，三者在 device tree 的 `power-domains`／`iommus`／`mboxes`／`memory-region` 交會，一起讀才是一顆 IP 的完整身分。異構 IPC 不管叫 RPMsg／IPI／mailbox／SCPI，拆開都只有四個零件（共享記憶體 + vring、mailbox/doorbell 中斷、resource table、name service）。兩個實驗當對照組：**BeagleBone Black（AM3358 + PRU）**走完整 mainline remoteproc/rpmsg 四階段（跑通 loopback 並把 resource table 對到 `/proc/iomem`、拆解往返延遲後發現大頭在排程喚醒而非 IPC、故意弄壞它看 recovery、接上 power domain）；**Orange Pi Zero 2（H616，已無 ARISC）**則是無 SCP 的對照——BL31 直接寫 power sequence 暫存器。附 mainline 裡可讀的現成教材（`mtk_scp.c`、`mtk-pm-domains.c`、`mtk_iommu.c`、`mtk-cmdq-mailbox.c`、TF-A `plat/allwinner/`）與**從 patch series 反推系統架構**的讀法 |
| [PMU、Ftrace、EMI：SoC 效能問題的三個觀測層次](../perf/pmu-ftrace-emi.md) | 三個常被混在一起的縮寫，其實是 **CPU 微架構層 / 作業系統層 / 記憶體子系統層** 三個互補視角。先拆一詞多義（PMU = Performance Monitoring Unit 或 Power Management Unit；EMI = External Memory Interface 或電磁干擾），再講各自怎麼用：`perf` 與 counter multiplexing、big.LITTLE 的 event 編碼陷阱；Ftrace 的 tracer 種類、filter 為何不能省、Android 上 atrace/Perfetto 的資料來源就是它；EMI MPU violation log 與頻寬計數器。最後用「畫面偶爾卡頓」示範三層怎麼串著看 |

---

## 九、RTOS 與 MCU

> 前面幾節幾乎都是「板子上跑 Linux」；這一節是不跑 Linux 的那一側——MCU 等級的即時作業系統。

| 文章 | 內容 |
|---|---|
| [在 Arduino 101 上跑 Zephyr（Windows + WSL）](../Embedded/zephyr-arduino-101.md) | 實作紀錄：Intel Curie（Quark SE C1000，x86 + ARC 雙核）**只有 Zephyr 1.14 LTS 支援，v2.0 起整個移除**，所以要配 SDK 0.10.3。WSL 裡用 uv 建 Python 3.8 venv、`apt-get download` 解開 gperf，全程不用 sudo；`-DCONFIG_ARC_INIT=n` 只跑 x86 核心的 `blinky`。Windows 端用 dfu-util 在按 reset 後的 **5 秒 DFU 視窗**內寫入 `x86_app` 分區。最大的坑是 Zadig：Create New Device 會預填目前選到的序列埠 ID（`0AB6`），WinUSB 很容易裝錯裝置，要裝的是 DFU 的 `8087:0ABA`。後半**拆解原廠 bootloader**：用 DFU upload 唯讀讀回 9 個分區（`x86_rom`／`x86_boot`／`x86_app`／…／`sensor_core`／`ble_core`），對出內部 flash 位址與「入口在 +0x30」的約定；從 `arduino101load` 原始碼看出 **Arduino sketch 其實跑在 ARC**，x86 跑的是 Intel 提供 USB 序列埠與藍牙的 RTOS 韌體，所以燒 Zephyr 進 `x86_app` 會讓 COM port 消失，IDE 的 Burn Bootloader 實際上寫的是 alt 2 與 alt 8。最後一節是**讓 Zephyr 藍牙跑起來的除錯紀錄**：nRF51 換成 `hci_uart`、x86 跑協定堆疊，照官方預設完全不動，拆出四個疊在一起的問題——nRF51 的 CTS 永遠不成立、無流量控制時 1 Mbaud 掉資料、`CONFIG_BT_NRF51_PM` 的 reset 後立刻送指令、連線後 nRF51 的 6 bytes RX FIFO 溢位。解法是 **250 kbaud + 只用 RTS 的半邊流量控制**；手法是用 LED 回報的 HCI／UART 診斷小程式，以及把 Quark 的 USB 當 CDC console 看藍牙 log（Windows 上要 `USB_COMPOSITE_DEVICE` 才有 IAD）。附 PowerShell 5.1 呼叫 WinRT BLE API 測 GATT 的坑 |
| [在 STM32 Blue Pill 上跑 Zephyr（只接 ST-Link）](../Embedded/zephyr-stm32-bluepill.md) | 實作紀錄，附每一步的指令：只接 SWD 四條線（沒有 NRST、沒有 UART）。用 OpenOCD 讀 CPUID 分辨正版與相容晶片（正版 r1p1 是 `0x411FC231`）、先用 `st-flash read` 備份原廠韌體；Zephyr 4.4 用 `west config manifest.project-filter` 只抓 CMSIS／STM32 HAL／SEGGER，`west sdk install -t arm-zephyr-eabi` 只裝 ARM 工具鏈，board 是 `stm32_min_dev@blue`。主要的坑：**燒過一次後 SWD 就連不上**（`examination failed`），`CONFIG_STM32_ENABLE_DEBUG_SLEEP_STOP` 救不了、根因未查明，救援靠 **BOOT0 = 1 從系統 bootloader 開機**再燒；`st-info --probe` 會誤報 `0x000` 而 OpenOCD 連得上；以及接著除錯器讀到「tick 為 0、GPIO 不動」，斷電後 LED 卻正常閃——觀察低功耗 MCU 要先用最直接的方式確認現象 |

---

## 建議閱讀順序

**想理解一塊板子怎麼從上電跑到 Linux：**

```
嵌入式系統背景知識
   → 開機流程（泛用概念）      ← 先抓共通骨架
   → x86 Linux Boot Flow       ← 熟悉的桌面平台先建立直覺
   → RISC-V Linux Boot Flow    ← 換架構看 OpenSBI/SBI 的位置
   → ARM Trusted Firmware（TF-A）
   → Das U-Boot                ← 真的敲指令的那一層
```

**想自己做一份 embedded Linux image：**

```
嵌入式系統背景知識
   → Buildroot                 ← 小而快
   → Yocto Project             ← 大而全
   → Das U-Boot                ← 把 image 開起來
   → Firmware Image 管理       ← 出貨前的通道與晉升機制
```

**想搞懂 first silicon 回來之後發生什麼事：**

```
IC 設計的前段／中段／後段        ← 上游：矽是怎麼被做出來的
   → Post-Silicon Validation 入門  ← 整體流程與 debug 方法論
   → Shmoo 與電氣驗證              ← 其中最工程的一段：V/F/T 掃描與 Vmin
   → 半導體量產測試全景            ← 驗證結論怎麼變成量產測試與分級
```

**想搞懂一顆晶片出廠前經過哪些測試：**

```
半導體量產測試全景          ← 先看四者定位與經濟學
   → CP 晶圓測試             ← 封裝前
   → FT 最終測試             ← 封裝後
   → SLT 系統級測試          ← 出貨前，攔漏網
   → ATE 是什麼              ← 前三站的共用設備
   → MTBF 與系統整合         ← 延伸：軟體堆疊的品質度量
```

---

## 待補主題

用第一性原理拆嵌入式系統：**硬體 → boot → kernel／driver → userspace**，外加 **工具鏈、除錯、週邊通訊** 三條橫軸。目前筆記在 **boot flow 與建置系統**（U-Boot、Yocto、Buildroot、各架構開機）很完整，但 **driver、硬體介面、除錯**——嵌入式工程師每天在做的事——幾乎空白。下表依重要性排序。

| 主題 | 為什麼重要 | 狀態 |
|---|---|---|
| **Device Tree 深入** | DTB 在 boot flow、Buildroot、U-Boot 幾乎每篇都被提到，但**它本身**——語法、binding、overlay、`&label`／phandle、常見 `status`／`reg` 錯誤——沒有專門文章。這是描述「板子上有什麼硬體」的核心 | 待補 |
| **交叉編譯工具鏈** | [嵌入式背景](../Embedded/embedded.md) 帶了 cross-compile 一詞就沒了。target triplet（`arm-linux-gnueabihf`）、sysroot、`CC`/`CROSS_COMPILE`、libc 選擇（glibc／musl／uClibc）是 bring-up 第一道關卡 | 待補 |
| **Linux device driver 模型** | 從 char device、platform driver、`probe()`／device-tree match、到 `module_init`／sysfs。目前只有 BMC 分類零星碰到 driver，嵌入式視角的驅動撰寫沒有 | 待補 |
| **I2C / SPI / UART / GPIO 週邊匯流排** | 板子上感測器、EEPROM、周邊晶片幾乎都掛在這幾條匯流排上。每個嵌入式工程師都要會用 `i2cdetect`／`spidev`／sysfs GPIO 與對應的 kernel 子系統，目前散在 BMC 而無嵌入式專篇 | 待補 |
| **中斷、DMA 與 MMIO** | driver 與硬體對話的三種基本方式——記憶體映射暫存器、中斷（top/bottom half、threaded IRQ）、DMA。理解延遲與資料搬移瓶頸的基礎 | 待補 |
| **JTAG / OpenOCD / gdb 硬體除錯** | [TF-A 解析](../booting/ARM_Trusted_Firmware_解析.md) 提到「最難的 bug 靠 JTAG」，但沒有一篇講怎麼實際接 JTAG、用 OpenOCD + gdb 單步跟 bootloader／kernel。printk 救不了時的最後一哩 | 待補 |
| **Flash 儲存（eMMC / UFS / SPI-NOR / MTD / UBIFS）** | image 最終要落到儲存裝置上。raw flash 與 managed flash 的差異、MTD 分割、UBI/UBIFS 對 NAND 的磨損平衡，是選型與開機失敗排查的常見來源 | 待補 |
| **Clock / Regulator / Power management** | SoC 上每個 IP 都要供電與時脈才會動，bring-up 時「裝置沒反應」常常是 clock／regulator 沒開。runtime PM、suspend/resume 路徑也是耗電與喚不醒問題的核心 | 待補 |
| **RTOS（FreeRTOS / Zephyr）** | 不是所有嵌入式都跑 Linux。MCU 等級的即時系統、task/scheduler/IPC 與 [State Machine](../Embedded/state_machine.md) 的 bare-metal 手法互補，目前有兩篇上手實作（[Arduino 101 跑 Zephyr](../Embedded/zephyr-arduino-101.md)、[STM32 Blue Pill 跑 Zephyr](../Embedded/zephyr-stm32-bluepill.md)），還缺 RTOS 本身的概念篇 | 起步 |
