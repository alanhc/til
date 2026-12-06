# linker script 入門（二）：位置計數器、書籤，與 startup 怎麼搬 .data、清 .bss

[上一篇](./linker-script-basics-memory-sections.md)講到 `.data` 有兩個位址：初始值存在 flash（LMA，書架），執行時在 RAM（VMA，流理台），開機時要由 startup 把書架上的內容影印到流理台。

這篇回答剩下的問題：**startup 怎麼知道要從哪裡複製到哪裡、複製多少？** 答案是 linker script 留下的幾個「書籤」。環境和範例跟上一篇相同（x86-64 的 GNU ld 2.42，位址照 STM32F103 排，只用來觀察位址）。

## 第 1 步：位置計數器 `.`

linker 在排東西時，手上像拿著一支筆，**`.` 就是筆尖現在指著的位址**。每放進一樣東西，筆尖就往後移那樣東西的大小。

```text
RAM 開頭 0x20000000
            ↓ . = 0x20000000（還沒放東西）
放入 a（4 bytes）
                        ↓ . = 0x20000004
放入 b（4 bytes）
                                    ↓ . = 0x20000008
```

比喻：在紙上由左往右寫字，`.` 就是游標，寫一個字就往右移一格。

## 第 2 步：`_sdata = .;`，在這裡夾一張書籤

既然 `.` 是現在的位址，就可以把它記下來：

```ld
.data : {
    _sdata = .;      /* 放東西之前，記下開頭 */
    *(.data*)        /* 放入所有 .data */
    _edata = .;      /* 放完之後，記下結尾 */
} > RAM AT > FLASH
```

`_sdata`、`_edata` 是自己取的名字（s = start，e = end），就像在 `.data` 的開頭和結尾各夾一張書籤。`.bss` 也一樣夾兩張：

```ld
.bss : {
    _sbss = .;
    *(.bss*)
    *(COMMON)
    _ebss = .;
} > RAM
```

（`*(COMMON)` 收的是舊式寫法的未初始化全域變數；GCC 10 之後預設 `-fno-common`，這類變數已經直接放進 `.bss`，留著這行是為了相容。）

## 第 3 步：`_sidata`，書架上那份在哪裡

`_sdata`、`_edata` 記的是 RAM 裡的位置（流理台）。startup 還需要知道 flash 上那份初始值（書架）在哪裡：

```ld
_sidata = LOADADDR(.data);    /* LOADADDR 取出 .data 的 LMA */
```

`i` 是 initial values 的縮寫，意思是「初始值放的地方」。

## link 之後的書籤

用跟上一篇相同的 `demo.c`（`int a = 5; int b; const int d = 3; void f(void)`），link 後用 `nm -n` 看：

```text
$ nm -n demo.elf
0000000008000000 T f
000000000800002c T d
0000000008000030 A _sidata    ← 書架：初始值在 flash 這裡
0000000020000000 D _sdata     ← 流理台開頭
0000000020000000 D a
0000000020000004 D _edata     ← 流理台結尾
0000000020000004 B _sbss
0000000020000004 B b
0000000020000008 B _ebss
```

| 書籤 | 位址 | 意思 |
|---|---|---|
| `_sidata` | `0x08000030` | flash 上 `.data` 初始值的位置（LMA） |
| `_sdata` | `0x20000000` | RAM 裡 `.data` 的開頭（VMA） |
| `_edata` | `0x20000004` | RAM 裡 `.data` 的結尾 |
| `_sbss` | `0x20000004` | `.bss` 的開頭 |
| `_ebss` | `0x20000008` | `.bss` 的結尾 |

幾個觀察：

- **`.data` 的大小 = `_edata − _sdata` = 4**，剛好是 `a` 的大小。結尾減開頭就知道要複製多少。
- `_edata` 和 `_sbss` 都是 `0x20000004`：`.bss` 緊接在 `.data` 後面。
- `_sidata` 的字母是 `A`（absolute），因為它是在 section 外面用 `LOADADDR()` 算出來的值，不屬於任何一個 section。

## 第 4 步：startup 照著書籤搬 `.data`

先用中文想流程：

1. 一根手指 `src` 指著書架上的 `_sidata`。
2. 另一根手指 `dst` 指著流理台的 `_sdata`。
3. 把 `src` 指的內容抄到 `dst`，兩根手指都往後移一格。
4. 重複第 3 步，直到 `dst` 碰到 `_edata` 為止。

寫成 C：

```c
extern uint32_t _sidata, _sdata, _edata;   /* linker script 留下的書籤 */

uint32_t *src = &_sidata;    /* 1. 手指指著書架 */
uint32_t *dst = &_sdata;     /* 2. 手指指著流理台 */
while (dst < &_edata) {      /* 4. 還沒碰到結尾書籤就繼續 */
    *dst++ = *src++;         /* 3. 抄一格，兩根手指都往後移 */
}
```

兩個細節：

- **為什麼要寫 `&_sidata`？** linker script 的書籤只是一個**位址**，那個位置上不一定有對應的變數。在 C 裡把它宣告成 `extern` 變數、再取位址 `&`，拿到的才是書籤的位置。直接讀 `_sidata` 的「值」是沒有意義的。
- **`uint32_t *`**：一次搬 4 bytes。這也是為什麼正式的 linker script 會在書籤前後加 `. = ALIGN(4);`，確保開頭和結尾都對齊 4，迴圈才不會多搬或少搬。

## 第 5 步：清 `.bss` 只要一根手指

`.bss` 要寫進去的永遠是 0，不用看書架，所以只需要 `dst` 一根手指：

```c
extern uint32_t _sbss, _ebss;

uint32_t *dst = &_sbss;      /* 從 .bss 開頭 */
while (dst < &_ebss) {       /* 碰到結尾書籤就停 */
    *dst++ = 0;
}
```

### 為什麼一定要清 `.bss`？因為 C 標準有承諾

C 標準規定：**全域變數和 `static` 變數沒寫初始值，保證是 0**（區域變數則沒有這個保證）。

```c
int b;              // C 保證 b 一開始是 0
static int c;       // 也保證是 0
void f(void) {
    int x;          // 區域變數沒有保證，x 是亂碼
}
```

但編譯器並沒有在檔案裡存一堆 0（`.bss` 是 `NOBITS`，只記大小），所以這個承諾要靠執行前有人把那段 RAM 清成 0：

```text
C 標準：沒初始值的全域變數 = 0
     ↓ 編譯器：放進 .bss，不存 0，只記大小
     ↓ linker script：留下 _sbss、_ebss 書籤
     ↓ startup：從 _sbss 清到 _ebss
→ main() 開始時，b 真的是 0，C 的承諾兌現了
```

在 Linux 上，這件事由 kernel 載入程式時處理；在 MCU 和 bootloader 上，**自己寫的 startup 要負責**。忘了清，`b` 就會是 RAM 裡殘留的亂碼，出現「有時候正常、有時候壞掉」這種很難追的 bug。

## 整體流程

```text
linker script                         startup（main 之前）
─────────────                         ────────────────────
_sidata = LOADADDR(.data)  ──┐
_sdata  = . (.data 開頭)    ──┼──>   從 _sidata 複製到 _sdata，直到 _edata
_edata  = . (.data 結尾)    ──┘
_sbss   = . (.bss 開頭)     ──┐
_ebss   = . (.bss 結尾)     ──┴──>   從 _sbss 寫 0，直到 _ebss
                                         ↓
                                      main()
```

想看這兩個迴圈在真的 Cortex-M 上跑起來、用 GDB 觀察 RAM 被填進去的過程，可以看[手寫 STM32 startup](./stm32f103-startup-systick.md)。

## 一句話總結

**`.` 是 linker 的游標；`_sdata = .;` 是在當下的位址夾一張書籤；startup 用 `_sidata`／`_sdata`／`_edata` 兩根手指把 `.data` 從 flash 複製到 RAM，用 `_sbss`／`_ebss` 一根手指把 `.bss` 清成 0，兌現 C 對全域變數初始值的承諾。**

## 自我檢查

1. RAM 從 `0x20000000` 開始，先放一個 8 bytes 的變數，`.` 變成多少？
2. `_sdata` 是 `0x20000000`、`_edata` 是 `0x20000004`，`.data` 有幾個 bytes？
3. `_sidata` 是用什麼函式算出來的？它代表 LMA 還是 VMA？
4. 複製 `.data` 要從哪個書籤複製到哪個書籤？什麼時候停？
5. 為什麼清 `.bss` 只需要一根手指？
6. C 裡為什麼寫 `&_sdata` 而不是 `_sdata`？
7. 如果 startup 忘了清 `.bss`，`int b;` 會是多少？違反了什麼？

<details>
<summary>答案</summary>

1. `0x20000008`。
2. 4 bytes（`_edata − _sdata`）。
3. `LOADADDR(.data)`，代表 LMA（flash 上初始值的位置）。
4. 從 `_sidata` 複製到 `_sdata`，`dst` 碰到 `_edata` 就停。
5. 寫進去的永遠是 0，不用從書架讀，所以不需要 `src`。
6. 書籤只是一個位址，取 `&` 拿到的才是那個位置；讀它的值沒有意義。
7. RAM 裡殘留的亂碼，不一定是 0；違反了 C 標準「沒寫初始值的全域變數保證是 0」。

</details>
