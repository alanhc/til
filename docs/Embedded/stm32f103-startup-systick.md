# 自己寫 STM32F103 的 startup 和 SysTick 中斷：用 GDB 看 CPU 從向量表走到 main、再被中斷打斷

[上一篇](./stm32f103-rom-bootloader.md)把 ST 的 ROM bootloader 讀出來反組譯，一路追「向量表 → 啟動組語 → RAM 初始化 → `main`」。讀別人的程式碼很容易看過就忘，所以這篇反過來：**自己寫一支最小的程式，把同一條路走一遍**，每一步都用 GDB 停下來，看 RAM 和暫存器實際變成什麼。

分兩課：

1. **startup**：不用 HAL、CMSIS、libc，自己寫向量表、`Reset_Handler`、linker script，讓 LED 閃。看 `.data` 怎麼從 flash 搬到 RAM、`.bss` 怎麼清成 0，再趁程式在跑的時候直接改 RAM 裡的變數。
2. **SysTick 中斷**：LED 改由中斷翻轉。看中斷進來的瞬間硬體 push 了什麼、`LR` 為什麼是 `0xFFFFFFF9`，再故意把 VTOR 寫錯，看中斷會跑去哪裡。

做的過程中挖到一個原本沒料到的坑：**app 開始跑時，時脈不是 reset 預設的 8MHz**，因為 bootloader 已經改過了。

版本說明：

- 板子、除錯器同前幾篇：STM32F103C8T6 Blue Pill、[FT232H + OpenOCD](./ft232h-jtag-stm32.md)（xPack OpenOCD 0.12.0、Arm GNU Toolchain 14.3 的 GCC／GDB）。
- flash 前 8KB 是 [dapboot](./dapboot-bluepill.md)，所以兩課的程式都放在 **`0x0800_2000`**，開機流程是「dapboot → 我們的 app」。
- 以 `-O0` 編譯，方便對照原始碼行號。

程式和腳本放在 [`static/code/stm32f103-startup-systick/`](https://github.com/alanhc/til/tree/main/static/code/stm32f103-startup-systick)：

| 檔案 | 用途 |
|---|---|
| `startup-lab.c` | 第一課：最小 startup + 閃燈，約 60 行 |
| `systick-lab.c` | 第二課：SysTick 中斷版，可用 `-D` 編出兩個 VTOR 寫錯的版本 |
| `link.ld` | 兩課共用的 linker script |
| `build.sh` | 編出 `lab.elf`、`tick.elf`、`tick-novtor.elf`、`tick-badvtor.elf` |
| `startup-lab.gdb` | 第一課：燒錄後停在 startup 每個階段看 RAM |
| `systick-lab.gdb` | 第二課：看中斷進入、量 tick 數 |
| `variant.gdb` | 第二課：讓任一版本跑 1 秒，看 VTOR 和 CPU 停在哪 |

## 名詞解釋

先把後面會一直出現的名詞講清楚。不用背，讀到卡住再回來查。

**開機與記憶體**

| 名詞 | 意思 |
|---|---|
| startup | `main()` 之前要跑的那一小段程式：設好 stack、搬 `.data`、清 `.bss`，然後呼叫 `main`。平常由 CMSIS 或 libc 提供，這篇自己寫 |
| 向量表（vector table） | 放在程式最前面的一排 32-bit 位址。第 0 格是初始 SP，第 1 格是 reset 後要跳去的函式，之後每一格對應一種例外或中斷該跳去哪 |
| `Reset_Handler` | 向量表第 1 格指向的函式，也就是 CPU reset 後執行的第一個函式，startup 就寫在這裡 |
| SP／MSP | stack pointer。Cortex-M 有兩個，沒有 RTOS 時只用 MSP（main stack pointer）。stack 從 RAM 頂端往下長 |
| `_estack` | linker script 定義的符號，等於 RAM 的結尾 `0x2000_5000`，放進向量表第 0 格當初始 SP |
| linker script | 告訴 linker 每個 section 放在哪個位址的設定檔（`link.ld`），並匯出 `_sdata` 這類符號給 startup 用 |
| `.text` | 程式碼和唯讀資料，放在 flash |
| `.data` | **有初值**的全域變數。執行時在 RAM，但初值得存在 flash，開機時由 startup 複製過去 |
| `.bss` | **沒有初值**的全域變數。C 規定它們開始時是 0，所以 startup 要把這塊 RAM 清成 0 |
| LMA／VMA | load address／virtual address。`.data` 的 LMA 在 flash（初值存的位置），VMA 在 RAM（執行時的位置）。linker script 的 `> RAM AT > FLASH` 就是在說這件事 |
| ELF | 編譯出來的檔案格式，除了要燒進晶片的內容，還帶著符號表和除錯資訊給 GDB 用 |
| Thumb 位元（+1） | Cortex-M 只跑 Thumb 指令，跳轉位址的最低位元必須是 1。所以向量表裡的函式位址都是「實際位址 + 1」 |
| BOOT0 與 flash 映射 | BOOT0 = 0 時，STM32F1 會把 flash（`0x0800_0000`）同時映射到 `0x0000_0000`，同一塊 flash 有兩個位址可讀 |
| dapboot | 一個開源的 USB DFU bootloader，佔 flash 前 8KB。開機先跑它，再跳到 `0x0800_2000` 的 app |

**中斷**

| 名詞 | 意思 |
|---|---|
| 例外（exception）／中斷（interrupt） | CPU 暫停目前的程式，跳去執行另一段程式。Cortex-M 把 reset、fault、SysTick、周邊中斷都統稱例外，各有一個編號 |
| handler | 例外發生時要執行的函式，例如 `SysTick_Handler`。沒有人呼叫它，是 CPU 查向量表自己跳過去 |
| SysTick | Cortex-M 核心內建的 24-bit 倒數計時器，數到 0 就發出 15 號例外。三個暫存器：CSR（開關）、RVR（重載值）、CVR（目前值） |
| VTOR | vector table offset register（`0xE000_ED08`）。告訴 CPU 向量表在哪，例外發生時讀 `VTOR + 4 × 編號` 拿到 handler 位址 |
| xPSR／IPSR | 程式狀態暫存器。低 9 bit（IPSR）記錄目前在處理幾號例外，0 表示沒有在處理例外 |
| exception frame | 例外進入時，硬體自動 push 到 stack 上的 8 個字：`r0-r3`、`r12`、`lr`、`pc`、`xPSR` |
| EXC_RETURN | 進 handler 時 `LR` 被設成的特殊值，例如 `0xFFFF_FFF9`。handler 返回時 CPU 看到它，就知道要把 exception frame pop 回去 |
| STKALIGN | `SCB_CCR` 的一個位元。打開時，硬體會在需要時多墊 4 bytes，讓 exception frame 對齊 8 bytes |
| prologue | 編譯器在函式開頭產生的那幾條指令（`push`、`sub sp`），負責保存暫存器、留空間給區域變數 |

**除錯工具**

| 名詞 | 意思 |
|---|---|
| JTAG | 晶片的除錯介面，可以停住 CPU、讀寫暫存器和記憶體。這篇用 FT232H 當 JTAG 轉接器 |
| OpenOCD | 在 PC 上跑的程式，透過 JTAG 控制晶片，再開一個 port（3333）讓 GDB 連 |
| GDB | 除錯器。`load` 燒錄、`break`／`hbreak` 設中斷點、`x` 看記憶體、`print` 看變數 |
| 硬體中斷點（`hbreak`） | 由晶片內的比較器實作，不用改寫 flash，適合程式在 flash 上執行的情況 |
| 硬體 watchpoint | 由晶片內的 DWT 單元實作，某個位址被讀或寫時就停下來，用來抓「誰改了這個變數」 |

## 先講結論

- **startup 就是兩個迴圈加一個呼叫**：從 flash 複製 `.data` 到 RAM、把 `.bss` 填 0、呼叫 `main()`。在這之前，C 語言對全域變數的保證（有初值、沒初值就是 0）都還不成立。GDB 在 `Reset_Handler` 開頭讀到的是上一支程式留在 RAM 的亂碼。
- **變數就是 RAM 的一個位址**。`speed` 這個名字只存在 ELF 的符號表裡；用 `set var speed = ...` 和 `set {unsigned int}0x20000000 = ...` 效果一模一樣，改完 LED 當場變速。
- **中斷進來時，硬體自動 push 8 個暫存器**（`r0-r3`、`r12`、`lr`、`pc`、`xPSR`），再把 `LR` 設成 `0xFFFFFFF9` 這個暗號。handler 結束時 `bx lr` 碰到這個值就自動 pop 回去，所以 handler 能寫成普通 C 函式。從 SysTick 歸零到 handler 第一條指令約 13 個 cycle。
- **bootloader 會留下狀態**。dapboot 為了 USB 把時脈切到 72MHz（`RCC_CFGR = 0x001DC40A`），跳到 app 後不會改回來。照「reset 後 8MHz」算 SysTick，計時快了 9 倍。
- **VTOR 寫錯不會當機，只會「沒反應」**。寫成 `0x0800_0000` 時，SysTick 每 1ms 照樣發生，但查的是 dapboot 的向量表，跳進一個只有 `bx lr` 的空函式就返回了。LED 不閃，`main` 照跑，沒有任何錯誤。

---

# 第一課：最小的 startup

## 步驟 1：程式本體

整個程式分成五塊，從下往上讀比較符合 CPU 實際執行的順序：

```c
/* ---------- 1. registers we touch (addresses from RM0008) ---------- */
#define RCC_APB2ENR (*(volatile uint32_t *)0x40021018)
#define GPIOC_CRH   (*(volatile uint32_t *)0x40011004)
#define GPIOC_ODR   (*(volatile uint32_t *)0x4001100C)
#define SCB_VTOR    (*(volatile uint32_t *)0xE000ED08)

/* ---------- 2. two globals, one per RAM section ---------- */
uint32_t speed = 200000;        /* has a value  -> .data (copied from flash) */
uint32_t blink_count;           /* no value     -> .bss  (must be zeroed)    */

/* ---------- 3. the program ---------- */
int main(void)
{
    RCC_APB2ENR |= (1u << 4);           /* turn on GPIOC's clock          */
    GPIOC_CRH = (GPIOC_CRH & ~(0xFu << 20)) | (0x2u << 20); /* PC13 = output */

    for (;;) {
        GPIOC_ODR ^= (1u << 13);        /* flip the LED                   */
        blink_count++;
        for (volatile uint32_t i = 0; i < speed; i++) {
        }
    }
}

/* ---------- 4. the startup: what runs BEFORE main ---------- */
extern uint32_t _sidata, _sdata, _edata, _sbss, _ebss, _estack;  /* from the .ld */

void Reset_Handler(void)
{
    SCB_VTOR = 0x08002000;              /* our vector table, not dapboot's */

    uint32_t *src = &_sidata;           /* .data: copy initial values      */
    uint32_t *dst = &_sdata;            /*        from flash into RAM      */
    while (dst < &_edata)
        *dst++ = *src++;

    for (dst = &_sbss; dst < &_ebss; )  /* .bss: fill with zero            */
        *dst++ = 0;

    main();
    for (;;) {
    }
}

/* ---------- 5. the vector table: the first thing the CPU reads ---------- */
__attribute__((section(".isr_vector"), used))
void (*const vectors[])(void) = {
    (void (*)(void))&_estack,   /* [0] initial SP  */
    Reset_Handler,              /* [1] reset       */
    Default_Handler,            /* [2] NMI         */
    Default_Handler,            /* [3] HardFault   */
};
```

（`Default_Handler` 是一個空的無窮迴圈，完整檔案見 `startup-lab.c`。）

幾個刻意的安排：

- **兩個全域變數各放一區**：`speed` 有初值，會進 `.data`；`blink_count` 沒有，會進 `.bss`。這樣兩個迴圈各自都有東西可以看。
- **暫存器直接用位址**：每個 `#define` 都能在 RM0008 查到。GPIOC 的 `CRH` 每 4 bit 管一支腳，PC13 是 bit 23:20，`0x2` 代表「推挽輸出，2MHz」。
- **`volatile`**：延遲迴圈的 `i` 和暫存器都要加，不然編譯器會認為「寫了沒人讀」而把它們最佳化掉。

## 步驟 2：linker script 決定東西放哪

```ld
MEMORY
{
    FLASH (rx)  : ORIGIN = 0x08002000, LENGTH = 56K
    RAM   (rwx) : ORIGIN = 0x20000000, LENGTH = 20K
}

_estack = ORIGIN(RAM) + LENGTH(RAM);    /* stack starts at the top of RAM */
ENTRY(Reset_Handler)

SECTIONS
{
    .isr_vector : { KEEP(*(.isr_vector)) } > FLASH   /* must be first */
    .text       : { *(.text*) *(.rodata*) } > FLASH

    _sidata = LOADADDR(.data);                      /* where .data sits in flash */
    .data : { _sdata = .; *(.data*) _edata = .; } > RAM AT > FLASH
    .bss  : { _sbss = .; *(.bss*) *(COMMON) _ebss = .; } > RAM
}
```

重點是 `.data` 那一行的 `> RAM AT > FLASH`：**執行時的位址在 RAM，但內容存在 FLASH**。`_sidata` 記的是 flash 上那份內容的位址，`_sdata`／`_edata` 是 RAM 上的範圍。`Reset_Handler` 裡用的這幾個符號全部來自這裡，C 程式只是用 `extern` 借來當位址。

畫成圖，左邊是 flash、右邊是 RAM，中間那條實線就是 `Reset_Handler` 要做的 `.data` 複製：

```mermaid
flowchart LR
  subgraph FLASH["Flash（0x0800_0000，64KB）"]
    direction TB
    DB["dapboot<br/>0x0800_0000，8KB"]
    VEC[".isr_vector<br/>0x0800_2000：向量 0 = SP、向量 1 = PC"]
    TXT[".text<br/>Reset_Handler、main"]
    DI[".data 的初值（200000）<br/>LMA = _sidata"]
    DB --- VEC --- TXT --- DI
  end
  subgraph RAM["RAM（0x2000_0000，20KB）"]
    direction TB
    D[".data：speed<br/>VMA = _sdata = 0x2000_0000"]
    B[".bss：blink_count<br/>開機清 0"]
    F["（未使用）"]
    S["stack，往下長<br/>頂端 _estack = 0x2000_5000"]
    D --- B --- F --- S
  end
  DI -- "Reset_Handler 複製" --> D
  VEC -. "向量 0" .-> S
  VEC -. "向量 1" .-> TXT
```

- `.bss` 在 flash 裡沒有對應的方塊：全是 0 的資料不用存，開機時直接填 0。
- 向量表第 0 格是 RAM 的頂端（初始 SP），第 1 格指向 `.text` 裡的 `Reset_Handler`。CPU 上電只讀這兩格，其餘都是 `Reset_Handler` 自己做的。

## 步驟 3：編譯，看產物

```bash
arm-none-eabi-gcc -mcpu=cortex-m3 -mthumb -O0 -g -ffreestanding -nostdlib -Wall \
    -T link.ld -Wl,-Map=lab.map -o lab.elf startup-lab.c
arm-none-eabi-size -A lab.elf
```

```text
.isr_vector         16   134225920      ← 0x08002000
.text              216   134225936      ← 0x08002010
.data                4   536870912      ← 0x20000000
.bss                 4   536870916      ← 0x20000004
```

`-nostdlib` 表示不連結 libc，也不用它的 startup（`crt0`），所有開機前要做的事都在我們自己的 `Reset_Handler` 裡。`-ffreestanding` 告訴編譯器沒有標準函式庫可用。

向量表的 16 bytes：

```bash
arm-none-eabi-objdump -s -j .isr_vector lab.elf
```

```text
 8002000 00500020 75200008 e1200008 e1200008  .P. u ... ... ..
```

little-endian 倒過來讀：

| 格 | 值 | 意思 |
|---|---|---|
| `[0]` | `0x2000_5000` | 初始 SP，RAM 頂端（`_estack`） |
| `[1]` | `0x0800_2075` | `Reset_Handler`（`0x0800_2074`）+ 1，bit0 是 Thumb bit |
| `[2]`、`[3]` | `0x0800_20E1` | `Default_Handler` + 1 |

各符號的位址：

```bash
arm-none-eabi-nm -n lab.elf
```

```text
08002010 T main
08002074 T Reset_Handler
080020e8 A _sidata           ← speed 的初值存在 flash 這裡
20000000 D _sdata
20000000 D speed
20000004 D _edata
20000004 B _sbss
20000004 B blink_count
20000008 B _ebss
20005000 R _estack
```

flash 上那份初值：

```bash
arm-none-eabi-objdump -s -j .data lab.elf
```

```text
 20000000 400d0300                             @...
```

`0x0003_0D40` = 200000。objdump 標的是 RAM 位址 `0x2000_0000`，但這 4 bytes 實際燒在 flash 的 `0x0800_20E8`。

## 步驟 4：ELF 裡到底有什麼

`lab.elf` 有 11156 bytes，但真正燒進晶片的只有一小部分：

```bash
arm-none-eabi-objcopy -O binary lab.elf lab.bin   # 236 bytes
xxd -l 4 lab.elf                                  # 7f45 4c46 = "\x7fELF"
arm-none-eabi-readelf -S lab.elf
```

| 區段 | 內容 | 進晶片嗎 |
|---|---|---|
| `.isr_vector`、`.text` | 向量表、機器碼 | ✓ |
| `.data` | `speed` 的初值 | ✓ 燒進 flash，開機時複製到 RAM |
| `.bss` | 只記「要留 4 bytes」，類型是 `NOBITS`，檔案裡沒有內容 | ✗ |
| `.symtab`、`.strtab` | 符號表：`speed` 在 `0x2000_0000`、`main` 在 `0x0800_2010` | ✗ 給 GDB 用 |
| `.debug_*` | 原始碼行號、型別 | ✗ 給 GDB 用 |

晶片完全不知道 `speed` 這個名字。GDB 能 `print speed`，是因為它查 `.symtab` 得到位址，查 `.debug_info` 得到型別，再透過 JTAG 去讀那個位址。這也是為什麼：

- GDB 的 `load` 和 OpenOCD 吃 `.elf`：位址寫在檔案裡。
- `dfu-util`、ROM bootloader 吃 `.bin`：純 bytes，位址要另外指定（[dapboot 那篇](./dapboot-bluepill.md)用 `dfu-util` 燒的就是 `.bin`）。

## 步驟 5：燒錄，停在 startup 每個階段看 RAM

先開 OpenOCD：

```bash
openocd -f ft232h-jtag.cfg -f target/stm32f1x.cfg
```

再跑 GDB 腳本：

```bash
arm-none-eabi-gdb -q -batch -x startup-lab.gdb
```

腳本先把 `0x0800_2000` 原本的 app 備份成 `app-backup.bin`，再 `load` 燒錄，然後 `monitor reset halt`。之後從真正的 reset 開始跑：dapboot 先執行，檢查我們的向量表 `[0]` 落在 RAM，再跳過來。

### A. 剛進 `Reset_Handler`

```gdb
hbreak Reset_Handler
continue
```

```text
34	    SCB_VTOR = 0x08002000;
pc=0x0800207a sp=0x20004ff0 (from our vector [0])
speed=134224405 blink_count=134224416   <- RAM leftovers, nothing copied yet
```

- `speed` 和 `blink_count` 都是亂碼（`0x0800_xxxx` 開頭，是 dapboot 留在 RAM 的指標，怎麼查出來的見下面的 E）。**這時 C 語言說的「`speed` 初值是 200000」還不成立**。
- SP 是 `0x2000_4FF0`，不是向量表的 `0x2000_5000`。差的 16 bytes 是 `-O0` 編出的函式開頭（prologue）先 push 了暫存器，GDB 的 `hbreak 函式名` 會停在 prologue 之後。

### B. `.data` 複製完

```gdb
hbreak startup-lab.c:41      # .bss 迴圈開頭
continue
```

```text
speed=200000   <- copied from flash 0x080020e8
blink_count=134224416   <- not zeroed yet
```

`speed` 有值了，是從 flash `0x0800_20E8` 搬過來的。`blink_count` 還是亂碼。

### C. 到 `main`

```text
speed=200000 blink_count=0
```

`.bss` 清完了。C 標準保證「沒初值的全域變數是 0」，是靠這個迴圈兌現的，硬體不會自動清。

### D. `main` 在跑

在 `blink_count++` 那行停三次：

```text
blink_count=0 PC13 ODR bit=0
blink_count=1 PC13 ODR bit=1
blink_count=2 PC13 ODR bit=0
```

每圈 PC13 翻轉一次。腳本最後 `monitor reset run`，LED 開始閃。

對照上一篇：ROM bootloader 的 `__scatterload` 做的就是 B 和 C，只是 Keil 寫成查表的形式。

### E. 追查：A 的殘值是誰留的

A 看到的 `134224405`、`134224416` 先讓 GDB 換成十六進位。不要心算，算錯一位就會去追一條不存在的線索：

```gdb
print/x 134224405      # 0x8001a15
print/x 134224416      # 0x8001a20
```

看起來像 flash 位址，但猜「這是什麼值」很難猜中（函式指標？返回位址？）。換個問法：**`0x2000_0000` 這個位址在上一支程式裡是誰的？** 把 dapboot 的符號也載進 GDB：

```gdb
add-symbol-file dapboot.elf
info symbol 0x20000000     # usb_strings in section .data
info symbol 0x20000004     # usb_strings + 4 in section .data
x/s 0x08001a15             # "Devanarchy"
x/s 0x08001a20             # "DAPBoot DFU Bootloader"
```

dapboot 的 `.data` 也從 `0x2000_0000` 開始，第一個變數是 `usb_strings`：USB 描述字串的指標陣列，`[0]` 是廠商名、`[1]` 是產品名。字串只是一般資料，位址是奇數也很正常，跟 Thumb bit 無關。用 `objdump -s -j .data dapboot.elf` 可以看到同樣的初值 `151a0008 201a0008 ...`。

最後用硬體 watchpoint（Cortex-M3 的 DWT）抓「誰、在哪裡寫了這格」：

```gdb
load
monitor reset halt
watch *(unsigned *)0x20000000     # 要回 "Hardware watchpoint"
hbreak Reset_Handler
continue
```

```text
Hardware watchpoint 6: *(unsigned *)0x20000000
Old value = 0x2e006816      <- left by OpenOCD's flash loader during load
New value = 0x08001a15
0x0800104c in reset_handler ()    <- dapboot's own .data copy loop
```

- 停的位置在 dapboot 的 `reset_handler`。它的複製迴圈是 `ldr r0, [r2], #4` 加 `str r0, [r3], #4`，跟我們的 `Reset_Handler` 一模一樣。停下時 `r2 = 0x0800_1A48`（flash 來源）、`r3 = 0x2000_0004`（RAM 目的），剛搬完第一個字。DWT 會在寫入後一兩條指令才停。
- `Old value` 不是 0，是 `load` 時 OpenOCD 放在 RAM 的燒錄程式（work area 從 `0x2000_0000` 開始）。
- 再 `continue` 就直接停在我們的 `Reset_Handler`，中間沒人再寫過這一格。

把 reset 到 `main` 串起來，`0x2000_0000` 這一格依序換了四個主人：

```mermaid
flowchart TB
  R["reset：pc = 0x0800_1040（dapboot reset_handler）<br/>0x2000_0000 = 0x2E00_6816（load 留下的燒錄程式）"]
  C["dapboot 複製自己的 .data<br/>0x2000_0000 = 0x0800_1A15（usb_strings 第 0 格）"]
  J["dapboot 交棒<br/>VTOR = 0x2000、MSP = app 向量 0、跳到 app 向量 1"]
  A["我們的 Reset_Handler 開頭<br/>speed 讀到 0x0800_1A15"]
  M["複製 .data、清 .bss 之後<br/>speed = 200000、blink_count = 0"]
  R --> C --> J --> A --> M
```

交棒那段在 dapboot 的反組譯裡只有 8 條指令：

```text
mov.w r2, #0x2000
ldr   r3, =0xE000ED08    ; SCB_VTOR
str   r2, [r3]           ; VTOR = 0x0000_2000
ldr   r3, =0x08002000    ; app vector table
ldr   r2, [r3]           ; [0] = initial SP
msr   MSP, r2
ldr   r3, [r3, #4]       ; [1] = Reset_Handler | 1
blx   r3
```

結論：**RAM 沒有「乾淨的初始狀態」，只有上一支程式留下的東西**。app 不能假設全域變數是 0，`.data` 複製和 `.bss` 清零一步都不能省。查記憶體被蓋掉的問題，先問「這個位址歸誰管」，再用 watchpoint 抓「誰在什麼時候寫」，比猜這個值是什麼有效得多。

## 步驟 6：程式在跑的時候改變數

OpenOCD 開著，手動進 GDB：

```bash
arm-none-eabi-gdb -q lab.elf
```

```text
(gdb) target extended-remote localhost:3333
0x0800205a in main () at startup-lab.c:24
24	        for (volatile uint32_t i = 0; i < speed; i++) {
```

**GDB 一連上 CPU 就停了**（OpenOCD 在 GDB 連線時會 halt），LED 停在亮或暗。連續 `print blink_count` 幾次，數字都不變：CPU 停住時 RAM 也凍結。

```text
(gdb) print &speed
$1 = (uint32_t *) 0x20000000 <speed>
(gdb) x/1xw 0x20000000
0x20000000 <speed>:     0x00030d40
```

變數就是 RAM 第一格。接著改它：

| 指令 | 板子上 |
|---|---|
| `set var speed = 1000000` → `continue` | LED 變很慢 |
| `Ctrl+C` | 停住 |
| `set {unsigned int}0x20000000 = 50000` → `continue` | 變快。不用變數名稱，直接寫位址也一樣 |
| `Ctrl+C` → `monitor resume` → `quit` | 離開，LED 照目前速度繼續閃 |

最後按板子的 reset 鍵：速度回到 200000。`Reset_Handler` 又從 flash 複製了一次初值，蓋掉剛剛手動改的值。

---

# 第二課：SysTick 中斷

## 步驟 7：讓中斷來翻 LED

改動三處（完整檔案見 `systick-lab.c`）：

```c
#define SYST_CSR    (*(volatile uint32_t *)0xE000E010)   /* SysTick control   */
#define SYST_RVR    (*(volatile uint32_t *)0xE000E014)   /* SysTick reload    */
#define SYST_CVR    (*(volatile uint32_t *)0xE000E018)   /* SysTick current   */

uint32_t half_period_ms = 500;  /* .data: LED toggles every 500 ms          */
volatile uint32_t ms;           /* .bss : counted up by the interrupt       */

/* Runs by itself every 1 ms. Nobody calls it: the CPU jumps here. */
void SysTick_Handler(void)
{
    ms++;
    if (ms % half_period_ms == 0)
        GPIOC_ODR ^= (1u << 13);
}

int main(void)
{
    /* ...GPIO setup as before... */
    SYST_RVR = 72000 - 1;       /* 72 MHz: 72000 ticks = 1 ms (see step 9) */
    SYST_CVR = 0;
    SYST_CSR = 0x7;             /* bit2 CPU clock, bit1 interrupt, bit0 on  */

    for (;;)
        __asm volatile ("wfi"); /* sleep until the next interrupt           */
}
```

- **`SysTick_Handler` 沒有任何人呼叫**。CPU 在 SysTick 數到 0 時自己跳過去。
- `ms` 加了 `volatile`：它在中斷裡被改，`main` 的角度看不到誰在改它。
- `main` 設好之後就 `wfi`（wait for interrupt）睡覺，有中斷才醒。

向量表要擴充到 16 格，因為 Cortex-M 規定前 16 格的用途，SysTick 是第 15 格（offset `0x3C`）：

```c
__attribute__((section(".isr_vector"), used))
void (*const vectors[16])(void) = {
    [0]  = (void (*)(void))&_estack,
    [1]  = Reset_Handler,
    [2]  = Default_Handler,     /* NMI        */
    [3]  = Default_Handler,     /* HardFault  */
    [4]  = Default_Handler,     /* MemManage  */
    [5]  = Default_Handler,     /* BusFault   */
    [6]  = Default_Handler,     /* UsageFault */
                                /* 7-10 reserved, left 0 */
    [11] = Default_Handler,     /* SVCall     */
    [12] = Default_Handler,     /* DebugMon   */
                                /* 13 reserved */
    [14] = Default_Handler,     /* PendSV     */
    [15] = SysTick_Handler,     /* SysTick    */
};
```

編出來：

```text
 8002000 00500020 d1200008 3d210008 3d210008
 8002010 3d210008 3d210008 3d210008 00000000
 8002020 00000000 00000000 00000000 3d210008
 8002030 3d210008 00000000 3d210008 41200008   ← [15] = 0x08002041
```

`SysTick_Handler` 剛好排在向量表後面，位址 `0x0800_2040`。

## 步驟 8：看中斷進來的瞬間

```bash
arm-none-eabi-gdb -q -batch -x systick-lab.gdb
```

### A. VTOR 和第 15 格

```text
VTOR=0x08002000 (set by Reset_Handler)
vector[15] at VTOR+0x3C = 0x08002041, SysTick_Handler = 0x08002040
```

CPU 收到 SysTick 時做的事就是：讀 `VTOR + 15 × 4`，拿到位址，跳過去。

### B. 停在 handler 的第一條指令

這次用 `hbreak *SysTick_Handler`（加 `*` 表示停在函式的**第一個位址**，不跳過 prologue），這時 SP 指的正好是硬體 push 的那 8 個字：

```text
IPSR=15 (15 = SysTick)  lr=0xfffffff9  sp=0x20004fc8
hardware pushed 8 words onto the stack:
  r0=0x00000001 r1=0x20000004 r2=0x00000007 r3=0xe000e010
  r12=0x0000000f lr=0x0800211f pc=0x080020b8 xpsr=0x21000200
main + 52 in section .text
```

- **`IPSR = 15`**：xPSR 的低 9 bit 記錄目前在處理幾號例外。
- **stack 上的 `pc = main + 52`**：被打斷的位置，也就是 `wfi` 那一行。中斷結束後從這裡繼續。
- **stack 上的 `xpsr` bit9 = 1**：硬體為了讓 stack 對齊 8 bytes 多墊了 4 bytes，返回時要拿掉。
- **`lr = 0xFFFF_FFF9`** 不是真的位址，叫 **EXC_RETURN**。`0xF9` 表示「返回 Thread mode、用 MSP」。handler 結尾編譯器產生的是普通的 `bx lr` 或 `pop {..., pc}`，CPU 看到 PC 被設成 `0xFFFF_FFxx`，就知道這是例外返回，自動把那 8 個字 pop 回暫存器。

這套機制讓 handler 能寫成普通 C 函式，不需要特別的組語進出口。

**SP 往下推了多少？** 從 `_estack` 一路倒推回去，每一步都對得上：

```text
0x20005000  _estack（向量表第 0 格）
            Reset_Handler 和 main 的 prologue（push / sub sp）共用 20 bytes
0x20004fec  被打斷那一刻的 SP：不是 8 的倍數
0x20004fe8  硬體先墊 4 bytes 對齊 → 所以 xPSR bit9 = 1
0x20004fc8  再 push 8 個字（32 bytes）→ 進 handler 時的 SP ✔
```

中斷本身吃掉 36 bytes（8 個暫存器 + 4 bytes 對齊）。prologue 用了多少可以在 `objdump -d` 裡數 `push`／`sub sp` 的大小對照。AAPCS 要求呼叫函式時 SP 對齊 8 bytes，但中斷可能在任何一條指令打進來，所以這個對齊得由硬體補，返回時 CPU 看到 bit9 就把那 4 bytes 一起加回去。

這個功能由 `SCB_CCR`（`0xE000_ED14`）的 bit9 `STKALIGN` 開關。STM32F103 的核心是 Cortex-M3 r1p1，reset 預設是**關的**（r2p0 起才預設開）。那這裡為什麼有對齊？反組譯 dapboot 的 `reset_handler`，開頭沒幾條就是：

```text
ldr   r2, =0xE000ED14    ; SCB_CCR
ldr   r3, [r2]
orr.w r3, r3, #0x200     ; STKALIGN
str   r3, [r2]
```

libopencm3 的 startup 會主動打開它。所以這又是一個 **bootloader 留下來的狀態**：沒有 dapboot、直接從 `0x0800_0000` 跑我們的程式，中斷 stack frame 就不會墊這 4 bytes。

stack 上其他幾個字也都有來歷：`r2 = 7`、`r3 = 0xE000E010` 就是 `SYST_CSR = 7` 那一行留下的，表示打開 SysTick 後才繞了沒幾圈，第一個 tick 就來了；stack 上的 `lr` 是 `main` 自己的返回位址（`Reset_Handler` 裡 `bl main` 的下一條，+1）。

### C. 再停三次

```text
ms=1  SysTick CVR=71986
ms=2  SysTick CVR=71986
ms=3  SysTick CVR=71986
```

SysTick 從 71999 倒數，歸零時觸發中斷並重新載入。停在 handler 第一條指令時已經數到 71986，差了 13 個 cycle：Cortex-M3 的中斷延遲是 12 個 cycle，大部分花在 push 那 8 個字上。三次都是 71986，表示這個延遲是固定的。

### D. 跑 2 秒數 tick

```text
ms went from 3 to 2010: 2007 ticks in ~2000 ms
```

`monitor sleep 2000` 的時間不精確，加上 JTAG 通訊的時間，多出幾 ms 合理。

## 步驟 9：一開始快了 9 倍

第一版我照「reset 後跑 HSI 8MHz」寫 `SYST_RVR = 8000 - 1`，結果 2 秒數到 **18050**，LED 閃得像在抖。讀時脈暫存器：

```text
在 app 裡：RCC_CR = 0x03035583  RCC_CFGR = 0x001DC40A
剛 reset： RCC_CR = 0x00005583  RCC_CFGR = 0x00000000
```

拆 `RCC_CFGR = 0x001D_C40A`（RM0008 的 RCC 章節）：

| bit | 值 | 意思 |
|---|---|---|
| 3:2 SWS | `10` | 系統時脈 = PLL |
| 16 PLLSRC | `1` | PLL 輸入 = HSE（板上 8MHz 石英） |
| 21:18 PLLMUL | `0111` | ×9 |

8MHz × 9 = **72MHz**。`RCC_CR` 的 bit16/17（HSEON／HSERDY）和 bit24/25（PLLON／PLLRDY）也都是 1。dapboot 跑 USB 需要 48MHz 的 USB 時脈，所以先把系統切到 72MHz，跳到 app 時沒有改回來。18050 ÷ 9 ≈ 2000，剛好對上。

改成 `72000 - 1` 之後就正確了。**app 開始執行時，CPU 不是剛 reset 的乾淨狀態**：時脈、VTOR、有開的周邊，都是 bootloader 用過之後留下的樣子。正式的專案會在 startup 裡自己把時脈設一遍（CMSIS 的 `SystemInit()` 就是做這件事），不依賴前面的人。

## 步驟 10：VTOR 寫錯會怎樣

`systick-lab.c` 的 VTOR 那行可以用編譯參數換掉：

```c
#ifndef VTOR_VALUE
#define VTOR_VALUE 0x08002000
#endif
#ifndef NO_VTOR
    SCB_VTOR = VTOR_VALUE;
#endif
```

`build.sh` 會編出三個版本，各自燒進去，用 `variant.gdb` 讓它從 reset 跑 1 秒再停下來看：

```bash
arm-none-eabi-gdb -q -batch -ex "file tick-badvtor.elf" -x variant.gdb
```

| 版本 | VTOR | 1 秒後 `ms` | LED |
|---|---|---|---|
| `tick.elf` | `0x0800_2000` | 約 1000 | 正常 |
| `tick-novtor.elf`（不寫） | `0x0000_2000` | 968 | **正常** |
| `tick-badvtor.elf`（寫成 `0x0800_0000`） | `0x0800_0000` | **0** | **不閃** |

**不寫也能跑**：dapboot 跳過來之前已經把 VTOR 設成 `0x2000`（`APP_BASE_ADDRESS & 0xFFFF`）。STM32F1 從 flash 開機時 flash 會映射到位址 0，所以 `0x2000` 跟 `0x0800_2000` 是同一塊。但這是靠 bootloader 剛好幫忙，換一支 bootloader 就不一定了。

**寫錯的版本**輸出：

```text
VTOR=0x08000000  vector[15] there=0x08000695  IPSR=0
pc=0x080020b8  ms=0
main + 52 in section .text
```

CPU 還在 `main` 的 `wfi` 迴圈裡，沒有當機，但 `ms` 一直是 0。看 dapboot 向量表第 15 格指到哪：

```text
(gdb) x/2i 0x08000694
   0x8000694:	bx	lr
   0x8000696:	b.n	0x8000696
```

一個只有 `bx lr` 的空函式。dapboot 是用 libopencm3 寫的，沒用到的中斷都指到這種預設的空 handler（下一個位址 `b .` 是另一種會卡住的預設 handler）。所以 SysTick 每 1ms 照常觸發，CPU 照常跳進去、照常返回，**只是從來沒進到我們的 `SysTick_Handler`**。

要證明「中斷有發生、只是跑錯地方」，在那個空函式上設硬體中斷點：

```text
(gdb) add-symbol-file ../dapboot/dapboot.elf
(gdb) print tick_ms
$1 = 0
(gdb) hbreak *0x08000694
Hardware assisted breakpoint 1 at 0x8000694: file ../../cm3/vector.c, line 110.
(gdb) continue
Breakpoint 1, null_handler () at ../../cm3/vector.c:110
```

`tick_ms` 是 0，但 `null_handler` 馬上就停下來了。（`vector.c: No such file` 的警告只是本機沒有 libopencm3 原始碼，不影響。）三種 VTOR 放在一起看：

```mermaid
flowchart LR
  T["SysTick 歸零"] --> R["CPU 讀 VTOR + 0x3C"]
  R -->|"VTOR = 0x0800_2000"| A["app 向量表<br/>→ SysTick_Handler ✔"]
  R -->|"VTOR = 0x0000_2000<br/>（dapboot 留下的）"| B["flash 映射到 0<br/>→ 一樣是 app 向量表 ✔（靠運氣）"]
  R -->|"VTOR = 0x0800_0000"| C["dapboot 向量表<br/>→ null_handler: bx lr ✘"]
```

這就是 [dapboot 那篇](./dapboot-bluepill.md)提到「app 的 VTOR 寫死成 `0x0800_0000` 會跳回 bootloader 的向量表」的實際樣子。不會 HardFault、不會重開，只是「沒反應」，是最難 debug 的那一類錯誤。查這種問題的第一步：讀 `VTOR`，再看 `VTOR + 4 × 例外編號` 那格指到哪。

---

## 自我檢查：10 題

兩課做完後，我隔天開一個空資料夾，不看這篇從頭重做，再回答下面 10 題。先自己答，再展開看答案。

<details>
<summary>1. 向量表第 1 格為什麼是 <code>Reset_Handler</code> 位址 + 1？</summary>

Cortex-M 只跑 Thumb 指令。跳轉位址的 bit0 不是位址的一部分（指令 2 bytes 對齊，bit0 本來就是 0），而是拿來設定 xPSR 的 T bit。bit0 = 0 會讓 T = 0，CPU 連第一條指令都不執行，直接 UsageFault（INVSTATE）。這個 +1 是 linker 加的：符號表記得 `Reset_Handler` 是 Thumb 函式，取位址時自動 +1。

</details>

<details>
<summary>2. <code>.data</code> 的初值存在哪？linker script 哪一句讓它「存在 A、跑在 B」？</summary>

`> RAM AT > FLASH`：VMA 在 RAM，LMA 在 flash，緊接在 `.text` 後面。linker 只安排位址，**真正搬資料的是 `Reset_Handler` 的複製迴圈**，從 `_sidata = LOADADDR(.data)` 搬到 `_sdata`～`_edata`。`.bss` 全是 0，不需要在 flash 存東西。

</details>

<details>
<summary>3. 進 <code>Reset_Handler</code> 時全域變數為什麼不是初值？殘值是誰留的？</summary>

reset 不會清 SRAM（沒斷電就保留內容），冷開機時則是隨機值，兩種都不是 0。C 對全域變數的保證要等 startup 做完才成立。這塊板子上，殘值是 dapboot 自己的 `.data`（`usb_strings`，也放在 `0x2000_0000`），由它的 startup 寫進去，見步驟 5 的 E 段。

</details>

<details>
<summary>4. SysTick 是幾號例外？向量表 offset 多少？</summary>

15 號，offset `15 × 4 = 0x3C`。0～15 號是每顆 Cortex-M 都一樣的系統例外，16 號起才是廠商的周邊中斷（IRQ0 起）。SysTick 不用設 NVIC，`TICKINT = 1` 就會進來；周邊中斷還要開 NVIC 的 `ISER`。

</details>

<details>
<summary>5. 停在 <code>hbreak *SysTick_Handler</code> 時 <code>lr</code> 是多少？代表什麼？</summary>

`0xFFFF_FFF9`，EXC_RETURN，意思是「返回 Thread mode、用 MSP」。真正的返回位址已經被硬體 push 到 stack 上了。handler 結尾的普通 `bx lr` 碰到 `0xFFFF_FFxx` 就變成例外返回，所以 handler 可以是普通 C 函式。`0xFFFF_FFF1` 是巢狀中斷，`0xFFFF_FFFD` 是用 PSP（RTOS）。

</details>

<details>
<summary>6. 從 <code>_estack</code> 到進 handler，SP 掉了多少 bytes？每一段是什麼？</summary>

**56 bytes**：prologue 20（`Reset_Handler` 的 `push {r7, lr}` + `sub sp, #8`、`main` 的 `push {r7}`）＋對齊 4＋exception frame 32。見步驟 8 的 B 段。

我第一次只答了 36（中斷本身那段），漏了 prologue。這 20 bytes 不能跳過：**對齊的 4 bytes 要不要補，取決於被打斷那一刻的 SP**，換個最佳化等級，prologue 一變，這 4 bytes 可能就消失了。

</details>

<details>
<summary>7. <code>LOAD</code> 填多少？為什麼不是照 8MHz 算？讀哪個暫存器能證明？</summary>

`72000 − 1`。SysTick 從 `LOAD` 數到 0 共 `LOAD + 1` 個 cycle，所以要 −1。`CLKSOURCE = 1` 吃的是 HCLK，設 0 則是 HCLK/8，那時要填 `9000 − 1`。dapboot 為了 USB 的 48MHz（72 ÷ 1.5）把系統切到 72MHz，跳到 app 時沒改回來。讀 `RCC_CFGR = 0x001D_C40A` 可以證明：SWS = PLL、PLLSRC = HSE、PLLMUL = ×9。

</details>

<details>
<summary>8. 不設 VTOR 為什麼還能跑？什麼情況會壞？</summary>

能跑：dapboot 已經把 VTOR 設成 `0x2000`，而 BOOT0 = 0 時 flash 映射到位址 0，`0x2000` 剛好就是 `0x0800_2000`。

會壞：換一支不設 VTOR 的 bootloader（VTOR 停在 0）、app 搬到別的位址（dapboot 還是寫 `0x2000`）、向量表放在 RAM。**能跑只是因為前一支程式剛好做對了。**

我第一次只答了前半。和第 3、7 題是同一件事：app 繼承了 bootloader 留下的狀態，需要的東西就要自己設一遍。

</details>

<details>
<summary>9. VTOR 設成 <code>0x0800_0000</code>：為什麼不當機，但 LED 不閃？怎麼證明中斷有發生？</summary>

CPU 查的是 dapboot 向量表的第 15 格，指到 `null_handler`，裡面只有一條 `bx lr`。這時 `lr` 是 EXC_RETURN，所以這是一次合法的例外返回，不會 fault，只是從來沒進到我們的 handler。證明方法：在 `0x0800_0694` 設 `hbreak` 會停下來，但 `tick_ms` 一直是 0。見步驟 10。

</details>

<details>
<summary>10. 挑戰：stack 上 xPSR 的 bit9 為什麼是 1？是誰打開的？</summary>

AAPCS 要求進入函式時 SP 對齊 8 bytes，但中斷可能在任何一條指令打進來，所以由硬體補。打開 `CCR.STKALIGN` 時，SP 沒對齊就先墊 4 bytes，並把 bit9 設 1，返回時據此拿掉。Cortex-M3 r1p1 預設關，這裡是 dapboot 的 startup 打開的（見步驟 8 的 B 段反組譯）。

</details>

回頭看答錯的兩題（6、8），毛病是同一個：**只看眼前那一段**。算 SP 只算中斷那一段，沒往前追到 `_estack`；解釋 VTOR 只解釋了「現在為什麼能跑」，沒想「條件換了會怎樣」。

---

## 踩到的坑

- **OpenOCD 同時只接受一個 GDB 連線**。手動開的 GDB 沒 `quit`，腳本再連就會出現 `Remote communication error`，OpenOCD log 裡是 `rejected 'gdb' connection, no more connections allowed`。
- **GDB `detach` 之後 CPU 不會自動繼續跑**。要先 `monitor resume`（或 `monitor reset run`）再 `detach`／`quit`，不然 LED 停在原狀，看起來像程式壞了。我第一次就是因為這樣，讀到的 `blink_count` 一直停在同一個數字。
- **`monitor halt` 之後 `$pc` 可能是舊的**。`monitor` 指令繞過 GDB 直接叫 OpenOCD 停下 CPU，GDB 不知道狀態變了，暫存器還是快取的舊值（我讀到的是 `load` 時設的進入點）。要先 `maintenance flush register-cache`。記憶體不受影響，所以 `ms` 是對的、`pc` 是錯的。
- **`hbreak 函式名` 停在 prologue 之後**，SP 已經被 push 改過；要看函式進入那一刻的 stack（例如中斷的 8 個字），用 `hbreak *函式名`。
- **GDB 的 `watch` 只在值「改變」時才停**。硬體每次寫入都會觸發，但 GDB 比對前後值相同就默默繼續跑。RAM 裡剛好已經是 dapboot 會寫的值時，watchpoint 看起來就像沒作用。要每次存取都停，改用 `awatch`。另外 `watch` 回的要是 `Hardware watchpoint`，軟體 watchpoint 會一條一條單步執行，在低速 JTAG 上等於當機。
- **`load` 會弄髒 RAM**。OpenOCD 燒 flash 時把燒錄程式放在 `0x2000_0000` 起的 work area，燒完後 RAM 開頭是一堆 Thumb 機械碼。reset 後要等 startup 重新複製 `.data` 才會恢復。
- **`add-symbol-file` 會問 `(y or n)`**。沒回答就貼下一行指令，那行會被當成答案吃掉（GDB 回 `Please answer y or n.`），要重打一次。
- **bootloader 會改時脈**。在 bootloader 後面跑的 app，不要假設時脈是 reset 預設值；不確定就讀 `RCC_CFGR`。
- **燒錄會蓋掉 `0x0800_2000` 原本的 app**。`startup-lab.gdb` 會先 `dump binary memory` 備份。
- Windows 上的 GDB 偶爾印 `could not convert ... from the host encoding (CP1252)`，是型別名稱顯示時的編碼警告，不影響結果。

## 參考資料

- [RM0008：STM32F10x Reference Manual](https://www.st.com/resource/en/reference_manual/rm0008-stm32f101xx-stm32f102xx-stm32f103xx-stm32f105xx-and-stm32f107xx-advanced-armbased-32bit-mcus-stmicroelectronics.pdf)（RCC_CFGR／RCC_CR、GPIO CRH、boot 映射）
- PM0056：STM32F10xxx/20xxx/21xxx/L1xxxx Cortex-M3 programming manual（向量表、例外進入與返回、EXC_RETURN、SysTick、VTOR；在 ST 官網搜尋文件編號）
- [Arm Cortex-M3 Technical Reference Manual](https://developer.arm.com/documentation/ddi0337/latest/)（中斷延遲 12 cycle）
- [dapboot](https://github.com/devanlai/dapboot)（app 位址 `0x0800_2000`、跳轉前設 VTOR）
- [libopencm3](https://github.com/libopencm3/libopencm3)（dapboot 用的函式庫，預設的空中斷 handler）
