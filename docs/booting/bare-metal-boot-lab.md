---
title: "從零寫 bootloader（一）：學習路線圖，與在 QEMU 上跑起第一條指令"
sidebar_label: 從零寫 bootloader（一）
date: 2026-11-21
tags: [Bootloader, Bare-metal, QEMU, AArch64, RISC-V, Assembly, PL011, Exception Level]
description: "不靠任何韌體，在 QEMU virt 上從 reset 後的第一條指令開始寫 bootloader。本篇是系列起點：整份六階段學習路線圖（RISC-V 與 arm64 兩條線），以及前兩步的實作——讓 CPU 停在自己的程式裡、從暫存器讀出 reset stub 留下的線索、發現 arm64 virt 預設從 EL1 而不是 EL3 開始，最後在 EL3 往 PL011 寫出第一個字元。"
---

# 從零寫 bootloader（一）：學習路線圖，與在 QEMU 上跑起第一條指令

我改過 U-Boot、讀過 TF-A 和 SPL 的原始碼，但一直缺一種感覺：**從 reset 後第一條指令開始，每一步都是自己寫、自己驗證過的**。讀別人的 `start.S` 時，很多行我知道「它在做什麼」，卻說不出「少了它會怎樣」。

所以這個系列從最底層重新走一次：不用 OpenSBI、不用 TF-A、不用 U-Boot，只有 QEMU、組譯器和 linker script。每一步都小到一個晚上做得完，做完都有一個看得見的結果。

## 學習路線圖

同一套練習可以走 RISC-V 或 arm64。兩邊的概念幾乎一一對應（reset vector、stack、trap、DTB、分段開機），換架構只是換名字；這系列先走 **arm64**，RISC-V 做為對照。

| 階段 | 做出來的東西 | 學到什麼 | 狀態 |
|---|---|---|---|
| 01 | `-bios none`，CPU 停在自己的 `_start` 原地打轉 | reset 後 PC 在哪、linker script 的位址、從 monitor 讀暫存器 | ✅ RISC-V、arm64 |
| 02 | 往 UART 寫出一個字元 | MMIO、load/store、literal pool、區域標籤 | ✅ arm64（EL3） |
| 03 | 印出整個字串 | `ldrb` 迴圈、`cbz`、`.asciz`、`.rodata` | 下一步 |
| 04 | 設 stack、清 `.bss`，跳進 C 的 `main()` | C 能跑之前要先替它準備什麼；分開 `.text`／`.data`／`.bss` | |
| 05 | 自己的小 SPL：從「磁碟」把第二段讀進 RAM 再跳過去 | 為什麼要分段開機、載入位址與連結位址 | |
| 06 | 例外向量與 timer，再從 EL3 降到 EL1（RISC-V：M-mode → S-mode） | TF-A BL31 與 OpenSBI 實際在做的事 | |
| 07 | 拿 TF-A BL1/BL2、U-Boot SPL、OpenSBI 對照自己的版本 | 真正的 bootloader 多做了什麼、為什麼 | |
| 08 | 回到實體板子：Milk-V Jupiter（SpacemiT K1）的 BootROM → FSBL → OpenSBI → U-Boot | DRAM 初始化、開機媒體、簽章，QEMU 教不了的部分 | |

前後文可以對照這幾篇：

- 概念總覽：[開機流程（泛用概念）](./boot.md)、[RISC-V Linux Boot Flow](./riscv_linux_boot_flow.md)
- 真實 bootloader 怎麼處理 relocation 之前的限制：[SPL 當 BL2：arm64 pre-relocation 的三個約束](../Embedded/spl-as-bl2-arm64-internals.md)
- 階段 07 要對照的完整鏈：[在 QEMU 上從原始碼拼出完整 Secure Boot 鏈](../tf-a-optee-qemu-from-source.md)

## 環境

Ubuntu 上用發行版套件就夠了，不需要自己編 toolchain：

```bash
sudo apt install gcc-aarch64-linux-gnu gcc-riscv64-linux-gnu qemu-system-arm qemu-system-misc
```

本文使用 QEMU 8.2.2、GCC 13。用 `riscv64-linux-gnu-gcc` 而不是 `riscv64-unknown-elf-gcc` 沒有關係，只要加 `-nostdlib`。

## 01：讓 CPU 停在自己的程式裡

### RISC-V

最小的程式只有一個跳回自己的指令：

```asm
.global _start
_start:
    j _start
```

linker script 只要說「從哪個位址開始放」：

```ld
ENTRY(_start)
SECTIONS {
    . = 0x80000000;
    .text : { *(.text) }
}
```

`0x80000000` 是 QEMU `virt` 的 RAM 起點。`-bios none` 時，QEMU 在 `0x1000` 放了一小段 reset stub，跑完就跳到這裡。

```bash
riscv64-linux-gnu-gcc -nostdlib -T link.ld -o loop.elf start.S
qemu-system-riscv64 -machine virt -bios none -nographic -kernel loop.elf
```

畫面是空的，因為 CPU 在原地打轉。按 `Ctrl-A` 放開再按 `c` 進 QEMU monitor，`info registers`：

```text
 pc       0000000080000000
 mstatus  0000000a00000000
 mtvec    0000000000000000
 x2/sp    0000000000000000
 x5/t0    0000000080000000
 x10/a0   0000000000000000
 x11/a1   0000000087e00000
 x12/a2   0000000000001028
```

`pc` 對了。更有意思的是 reset stub 留下的其他暫存器，每一個都是後面某一階段的伏筆：

| 暫存器 | 值 | 意思 |
|---|---|---|
| `t0` | `0x80000000` | reset stub 用它存跳躍目標 |
| `a0` | `0` | `mhartid`，第幾個 hart |
| `a1` | `0x87e00000` | **DTB 的位址**。QEMU 把硬體描述放在 RAM 尾端並告訴你在哪 |
| `a2` | `0x1028` | 給 OpenSBI `FW_DYNAMIC` 的資訊結構 |
| `sp` | `0` | **還沒有 stack**，這時呼叫 C 函式會寫到位址 0 附近 → 階段 04 |
| `mtvec` | `0` | **還沒有 trap handler**，一出例外就跳到 0 → 階段 06 |

`m` 開頭的 CSR 都讀得到，表示現在在 M-mode，最高權限。

### arm64

同一個練習換成 arm64，要改兩個地方。位址可以直接問 QEMU：

```bash
printf 'info mtree -f\nquit\n' | \
  qemu-system-aarch64 -machine virt -cpu cortex-a57 -display none -monitor stdio -S
```

```text
  0000000000000000-0000000003ffffff (prio 0, romd): virt.flash0
  0000000008000000-0000000008000fff (prio 0, i/o): gic_dist
  0000000009000000-0000000009000fff (prio 0, i/o): pl011
  0000000040000000-0000000047ffffff (prio 0, ram): mach-virt.ram
```

| | RISC-V `virt` | arm64 `virt` |
|---|---|---|
| RAM 起點 | `0x80000000` | `0x40000000` |
| UART | NS16550 @ `0x10000000` | PL011 @ `0x09000000` |
| 無條件跳躍 | `j` | `b` |

把 `j _start` 改成 `b _start`、位址改成 `0x40000000` 後，`info registers`：

```text
 PC=0000000040000000 X00=0000000000000000 X01=0000000000000000
 ...
X29=0000000000000000 X30=0000000000000000  SP=0000000000000000
PSTATE=400003c5 -Z-- EL1h    FPU disabled
```

**意外的是 `EL1h`。** RISC-V 一開始就在 M-mode，arm64 卻是從 kernel 的層級開始。原因是 QEMU `virt` 預設不模擬 EL3 和 EL2。用同一個 ELF 換三種開法：

| QEMU 選項 | 起始 EL |
|---|---|
| `-machine virt` | EL1h |
| `-machine virt,virtualization=on` | EL2h |
| `-machine virt,secure=on` | **EL3h**（真正的晶片 reset 時在這裡） |

所以要在 arm64 上從真正的最底層開始，之後都要加 `secure=on`。這也是 arm64 比 RISC-V 多出來的複雜度：有 secure／non-secure 兩個世界，開機要從 EL3 一層一層往下降，TF-A 做的就是這件事。

| arm64 | 誰在這裡 | RISC-V 對應 |
|---|---|---|
| EL3 | Secure monitor（TF-A BL31） | M-mode（OpenSBI） |
| EL2 | Hypervisor | HS-mode |
| EL1 | OS kernel | S-mode |
| EL0 | 應用程式 | U-mode |

`PSTATE=400003c5` 拆開：`0x4…` 是 Z flag；`0x3c0` 是 D/A/I/F 四個中斷遮罩全開，開機時所有中斷都被擋著；結尾 `0x5` 就是 `EL1h`，`h` 表示用這一層自己的 `SP_EL1`。

另一個差別是 **`X0=0`**。RISC-V 用 `a1` 遞了 DTB，arm64 這邊什麼都沒給：QEMU 只有載入 Linux 格式的 image 時才把 DTB 位址放進 `x0`，一般 ELF 被當成 bare-metal。

## 02：在 EL3 往 PL011 寫出一個字元

在 QEMU 上，PL011 不必初始化，把一個 byte 寫進它的資料暫存器（offset 0 的 `UARTDR`）就會送出去。arm64 沒有「直接寫入某個位址」的指令，所以分三步：位址放進暫存器、值放進暫存器、store。

```asm
.global _start
_start:
    ldr x0, =0x09000000     // PL011 UARTDR
    mov w1, #0x41           // 'A'
    strb w1, [x0]           // 寫一個 byte
1:  b 1b                    // 停在這裡
```

```bash
aarch64-linux-gnu-gcc -nostdlib -Wl,--no-warn-rwx-segments -T link.ld -o uart.elf start.S
qemu-system-aarch64 -machine virt,secure=on -cpu cortex-a57 -nographic -kernel uart.elf
```

```text
A
```

這個 `A` 的路徑：CPU 在 EL3 從 `0x40000000` 開始 → `ldr` 取得 UART 位址 → `mov` 準備 `0x41` → `strb` 寫進 PL011 → QEMU 轉到終端機 → CPU 停在 `1: b 1b`。中間沒有任何韌體。

### `ldr x0, =常數` 其實是一次記憶體讀取

用 `objdump -d` 看實際的機器碼：

```text
40000000:  58000080   ldr   x0, 40000010 <_start+0x10>
40000004:  52800821   mov   w1, #0x41
40000008:  39000001   strb  w1, [x0]
4000000c:  14000000   b     4000000c <_start+0xc>
40000010:  09000000   .word 0x09000000
40000014:  00000000   .word 0x00000000
```

arm64 指令固定 4 bytes，放不下 64-bit 常數，所以組譯器把 `0x09000000` 放在程式後面（**literal pool**），`ldr` 實際上是「從 `0x40000010` 讀 8 bytes」。這解釋了為什麼 bootloader 最早期的組語很在意自己被放在哪：若程式被搬到別處、literal pool 沒跟著過去，這種 `ldr` 就讀到錯的值。

### 為什麼停在 `1b` 而不是 `_start`

如果最後一行寫 `b _start`，CPU 會一直重跑整段，畫面會被 `AAAA…` 塞滿。`1:` 是**區域標籤**，引用時加方向：`1b` 往回（backward）找最近的 `1:`，`1f` 往前找。注意這行有兩個 `b`：前者是 branch 指令，後者是方向。

## 一路上踩到的坑

| 現象 | 原因 |
|---|---|
| `unknown mnemonic 'j'`，接著 QEMU `could not load kernel` | 把 RISC-V 的 `start.S` 拿來 arm64 用。後一個錯誤只是因為 ELF 沒產生，**多個錯誤先看第一個** |
| `ld: warning: ... LOAD segment with RWX permissions` | linker script 沒把程式和資料分開，全部落在同一個可讀寫執行的 segment。bare-metal 還沒開 MMU，不影響；先用 `-Wl,--no-warn-rwx-segments` 關掉，階段 04 分 section 時再處理 |
| `store w1, [x0]` 組譯失敗 | arm64 的 store 是 `str`，寫一個 byte 是 `strb`（`h` 是 halfword）。`ldr` 方向相反，是記憶體 → 暫存器 |
| `b loop` link 失敗、`b 1:` 組譯失敗 | 沒有叫 `loop` 的標籤；`1:` 是定義，引用要寫 `1b`／`1f` |
| `Ctrl-A c` 進不了 monitor | 在 tmux／screen 裡 `Ctrl-A` 可能被攔走。改用 `-display none -serial none -monitor stdio`，一開就是 `(qemu)` 提示符 |

## 下一步

03：印出整個字串。用 `.asciz` 把字串放進程式，`ldrb` 一次讀一個 byte、讀到結尾的 0 就用 `cbz` 跳出迴圈。這一步會第一次碰到 `.rodata`，也會讓「程式碼和資料放在哪」這件事變得具體。
