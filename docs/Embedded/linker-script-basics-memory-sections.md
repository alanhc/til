# linker script 入門（一）：MEMORY 畫倉庫、SECTIONS 放東西

[上一篇](./c-sections-nm-size-readelf.md)看到 `.o` 裡每個 section 的位址都是 0，因為還沒 link。這篇接著問：**link 之後的位址是誰決定的？** 答案是 linker script。

這篇只講最核心的兩塊，`MEMORY` 和 `SECTIONS`，一樣用一個小檔案實際 link，看位址怎麼來。

環境：x86-64 Ubuntu 24.04、GCC 13.3、GNU ld 2.42。範例的位址照 STM32F103 寫（flash 從 `0x08000000`、RAM 從 `0x20000000` 開始），但用的是 PC 上的 `ld`，所以產生的 ELF 裡是 x86 的機器碼，**不能真的在 STM32 上跑**，只用來觀察 linker 怎麼排位址。要做給真正的 MCU 用，換成 `arm-none-eabi-gcc`／`arm-none-eabi-ld`，script 的寫法一樣。

## 第 0 步：誰決定位址？

C 程式變成可執行檔要經過兩步：

```text
demo.c  ──編譯(gcc -c)──>  demo.o  ──連結(ld)──>  demo.elf
```

- **編譯**：把 C 翻成機器碼，但還不知道要放在記憶體哪裡，所以 `.o` 裡的位址全是 0。
- **連結**：把所有 `.o` 合起來，決定每一段放在哪個位址。

**linker script 就是給 linker 看的說明書，告訴它每一段放哪裡。** 寫一般 Linux 程式時用的是工具鏈內建的預設 script（`ld --verbose` 可以印出來），所以平常感覺不到它；寫 MCU 韌體、bootloader、kernel 時，就要自己寫。

## 實驗用的檔案

```c
// demo.c
int a = 5;          // .data
int b;              // .bss
const int d = 3;    // .rodata
void f(void) { a++; b++; }   // .text
```

```ld
/* mini.ld */
MEMORY
{
    FLASH (rx)  : ORIGIN = 0x08000000, LENGTH = 64K
    RAM   (rwx) : ORIGIN = 0x20000000, LENGTH = 20K
}

SECTIONS
{
    .text : {
        *(.text*)
        *(.rodata*)
    } > FLASH

    .data : {
        *(.data*)
    } > RAM AT > FLASH

    .bss : {
        *(.bss*)
    } > RAM

    /DISCARD/ : { *(.eh_frame) *(.note*) *(.comment) }
}
```

```bash
gcc -c -O0 -fno-pic demo.c
ld -T mini.ld -e f demo.o -o demo.elf
```

`-T` 指定 linker script，`-e f` 是把進入點設成 `f`，因為這個範例沒有 `main` 和 C runtime。`/DISCARD/` 會把用不到的 section 丟掉，讓輸出比較乾淨。

## 第 1 步：`MEMORY`，先畫出倉庫的平面圖

```ld
MEMORY
{
    FLASH (rx)  : ORIGIN = 0x08000000, LENGTH = 64K
    RAM   (rwx) : ORIGIN = 0x20000000, LENGTH = 20K
}
```

| 寫法 | 意思 |
|---|---|
| `FLASH` | 這塊記憶體的名字，自己取的 |
| `(rx)` | 可讀（r）、可執行（x）；RAM 多一個 `w`，可寫 |
| `ORIGIN` | 從哪個位址開始 |
| `LENGTH` | 有多大 |

`MEMORY` 只是先畫出「有哪幾個倉庫、各從哪裡開始、有多大」，還沒放任何東西。這些數字要看晶片的 datasheet，不是隨便寫的。

**為什麼 RAM 有 `w`，FLASH 沒有？** 變數在執行時要被修改（例如 `a++`），只有 RAM 能隨時寫；flash 平常不能直接寫，要經過特別的燒錄程序。

## 第 2 步：`SECTIONS`，決定每樣東西放進哪一倉

核心只有這種寫法：

```ld
.text : { *(.text*) } > FLASH
```

從左到右讀：

```text
.text   :   { *(.text*) }   > FLASH
  │              │             │
  │              │             └─ 放進 FLASH 這一倉
  │              └─ 收集所有 .o 檔裡名字是 .text 開頭的 section（* 是萬用字元）
  └─ 輸出檔裡叫做 .text
```

一句話：**把所有檔案的 `.text` 收集起來，放進 FLASH。** linker 會從那一倉的開頭開始依序放。

link 完用 `nm -n`（照位址排序）看結果：

```text
$ nm -n demo.elf
0000000008000000 T f        ← .text 進 FLASH，放在 FLASH 開頭
000000000800002c T d        ← .rodata 也併進 .text，跟著放在 FLASH
0000000020000000 D a        ← .data 進 RAM，放在 RAM 開頭
0000000020000004 B b        ← .bss 進 RAM，接在 .data 後面
```

注意 `d` 顯示成 `T` 而不是 `R`：因為 script 把 `.rodata` 併進了輸出的 `.text`。`nm` 的字母反映的是**最後被放進哪個輸出 section**。

## 實驗：把 RAM 搬家

**先猜**：把 RAM 的 `ORIGIN` 從 `0x20000000` 改成 `0x20001000`，`a` 和 `f` 的位址各會怎麼變？

```bash
sed -i 's/0x20000000/0x20001000/' mini.ld
ld -T mini.ld -e f demo.o -o demo.elf && nm -n demo.elf
```

```text
RAM ORIGIN = 0x20000000          RAM ORIGIN = 0x20001000
08000000 T f                     08000000 T f      ← 沒變
20000000 D a                     20001000 D a      ← 跟著 ORIGIN 變
```

規則：**哪一倉的開頭搬了家，只有放在那一倉的東西會跟著搬。**

- `a` 在 `.data`，被放進 RAM，所以 RAM 的 ORIGIN 一改，`a` 就跟著變。
- `f` 在 `.text`，被放進 FLASH，跟 RAM 無關，所以不變。

## 為什麼程式碼放 flash、變數放 RAM？

| | FLASH | RAM |
|---|---|---|
| 斷電後 | 內容還在 | 內容消失 |
| 執行時能不能改 | 不能（要特別燒錄） | 可以 |

比喻：**flash 像一本印好的書**，內容固定、關燈後還在；**RAM 像一塊白板**，可以一直擦一直寫，但下班就被擦掉。

- 程式碼每次開機都要用，不能斷電就不見，所以放 flash。MCU 的 CPU 可以直接從 flash 讀指令執行。
- 變數執行時要一直改，所以放 RAM。

## VMA 和 LMA：書架與流理台

這引出一個問題：`a` 住在 RAM，但 RAM 斷電就清空了，那**初始值 5 要存在哪裡**？要回答這個問題，得先認識每個 section 都有的兩個位址。這一段慢慢走。

### 第 1 小步：每個 section 都有兩個位址

`objdump -h` 的每一行都有兩欄位址：

```text
$ objdump -h demo.elf
Idx Name   Size      VMA               LMA
  0 .text  00000030  0000000008000000  0000000008000000
  1 .data  00000004  0000000020000000  0000000008000030
  2 .bss   00000004  0000000020000004  0000000008000034
```

| 欄位 | 全名 | 白話 |
|---|---|---|
| **LMA** | Load Memory Address | **存放**在哪裡（燒錄時放進去的地方） |
| **VMA** | Virtual Memory Address | **執行**時在哪裡（程式跑起來時去找它的地方） |

用一本**食譜**來比喻：

- **LMA** 是食譜收在**書架**的哪一格，也就是平常放著的地方。
- **VMA** 是做菜時食譜攤在**流理台**的哪裡，也就是真正使用的地方。

### 第 2 小步：`.text` 的兩個位址一樣

```text
.text   VMA 08000000   LMA 08000000
```

兩個數字相同，代表程式碼**存放在哪裡，就在哪裡執行**：放在 flash，也直接在 flash 執行，不用搬家。就像站在書架前直接看食譜。

### 第 3 小步：`.data` 的兩個位址不一樣

```text
.data   VMA 20000000   LMA 08000030
```

對照 `MEMORY`：FLASH 從 `0x08000000` 開始，RAM 從 `0x20000000` 開始。所以：

- **LMA `0x08000030` 在 flash**：初始值 5 存在這裡。
- **VMA `0x20000000` 在 RAM**：執行時 `a` 在這裡。

### 第 4 小步：為什麼 `.data` 要分兩個地方？

把前面學過的兩件事放在一起：

| 需求 | 只有哪裡做得到 |
|---|---|
| 5 這個初始值，斷電後要還在 | **flash**（書） |
| `a++` 時要能修改 | **RAM**（白板） |

一個地方滿足不了兩個需求，所以平常**存放**在 flash（LMA），執行時**使用**的是 RAM（VMA）。用食譜比喻：食譜收在書架上，做菜時要在上面寫筆記，所以先**影印一份**放到流理台，之後都改影印本。

script 裡 `.data` 那行多出來的 `AT > FLASH`，就是在交代這件事：

```ld
.data : { *(.data*) } > RAM AT > FLASH
/*                      ↑ VMA    ↑ LMA  */
```

### 第 5 小步：開機時要做什麼？

RAM 剛通電時裡面是亂碼，所以開機時要先**把 5 從 flash 複製到 RAM**，`a` 才會是 5：

```text
FLASH（斷電還在）              RAM（執行時用）
┌──────────────┐   開機時複製   ┌──────────────┐
│ 5（初始值）   │ ───────────> │ a = 5        │ ← 之後 a++ 改的是這裡
└──────────────┘               └──────────────┘
  0x08000030                     0x20000000
```

`objdump -s -j .data demo.elf` 會印出 `05000000`，就是 little-endian 的 5。

做這件事的是 **startup 程式碼**，它在 `main()` 之前執行，只做兩件事：

1. 把 `.data` 從 LMA（flash）**複製**到 VMA（RAM）。
2. 把 `.bss` **清成 0**。`.bss` 沒有初始值，所以不用複製；它的 LMA 欄雖然有數字，但沒有 `CONTENTS`，flash 裡其實沒存東西。

一句話：**LMA 像書架上的書（存放的地方），VMA 像流理台（使用的地方），startup 負責把書影印到流理台。**

不過 startup 要怎麼知道該從哪裡複製到哪裡、複製多少？這需要 script 留下 `_sidata`、`_sdata`、`_edata` 這類標籤給 C 程式讀，見[下一篇](./linker-script-symbols-startup.md)。實際的 startup 寫法可以先看[手寫 STM32 startup](./stm32f103-startup-systick.md)。

## 一句話總結

**連結決定位址；`MEMORY` 畫出有哪些記憶體，`SECTIONS` 用 `> 區域` 決定每段放進哪一塊，從那一塊的開頭依序放。程式碼放 flash（斷電還在），變數放 RAM（可以改），有初始值的變數在 flash 還留一份初始值。**

## 自我檢查

1. 編譯和連結，哪一個決定位址？
2. `(rwx)` 和 `(rx)` 差在哪裡？為什麼 RAM 需要 `w`？
3. `.data : { *(.data*) } > RAM` 用一句話怎麼讀？
4. 把 FLASH 的 `ORIGIN` 改掉，`a` 的位址會變嗎？`f` 呢？
5. `int a = 5;` 的 5 在斷電後存在哪裡？執行時 `a` 又在哪裡？
6. 為什麼這個範例裡 `const int d` 用 `nm` 看是 `T`？
7. `.text` 的 VMA 和 LMA 一樣，代表什麼？
8. startup 在 `main()` 之前要對 `.data` 和 `.bss` 各做什麼？

<details>
<summary>答案</summary>

1. 連結。`.o` 裡的位址都是 0，link 之後才有真正的位址。
2. `w` 代表可寫。變數在執行時要被修改，所以 RAM 要可寫；flash 平常不能直接寫。
3. 把所有檔案的 `.data` 收集起來，放進 RAM。
4. `a` 的位址不會變，因為它在 RAM（只有它在 flash 的初始值副本會跟著動）；`f` 會跟著變，因為它在 FLASH。
5. 斷電後存在 flash（LMA）；執行時 `a` 在 RAM（VMA），開機時由 startup 從 flash 複製過去。
6. script 把 `.rodata` 併進了輸出的 `.text`，`nm` 的字母看的是最後放進哪個輸出 section。
7. 存放在哪裡就在哪裡執行：程式碼放在 flash，也直接在 flash 執行，不用搬。
8. `.data` 從 LMA（flash）複製到 VMA（RAM）；`.bss` 清成 0。

</details>
