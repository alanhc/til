# C 變數放在哪一區？用 nm、size、readelf、objdump 親眼看 .text／.rodata／.data／.bss

教科書都會畫一張「程式的記憶體分區」圖：`.text`、`.rodata`、`.data`、`.bss`，再加上執行時才有的 stack 和 heap。這張圖背起來不難，但很容易背了就忘，所以這篇反過來：**寫一個六行的 C 檔，編譯成 `.o`，用四個指令看每個變數到底被放進哪一區**，最後再做兩個小實驗驗證規則。

環境：x86-64 Ubuntu 24.04，GCC 13.3，binutils 的 `nm`／`size`／`readelf`。換成 ARM 或 RISC-V 的 cross toolchain（例如 `arm-none-eabi-nm`），結論是一樣的。

## 先記住這張表

| 區段 | 放什麼 | 能不能改 |
|---|---|---|
| `.text` | 程式碼（機器指令） | 唯讀 |
| `.rodata` | 唯讀資料：`const` 全域變數、字串常數 | 唯讀 |
| `.data` | **有初始值**（而且不是 0）的全域變數、`static` 變數 | 可改 |
| `.bss` | **沒有初始值**，或初始值是 0 的全域變數、`static` 變數 | 可改，啟動時清成 0 |
| stack | 函式裡的區域變數 | 執行時才有 |
| heap | `malloc` 出來的記憶體 | 執行時才有 |

## 六行的實驗檔

```c
// demo.c
int a = 5;            // 預期 .data
int b;                // 預期 .bss
static int c = 0;     // 預期 .bss（初始值是 0）
const int d = 3;      // 預期 .rodata
char *s = "hi";       // "hi" 在 .rodata，s 這個指標本身在 .data
void f(void) { int x = 0; (void)x; }   // f 在 .text，x 在 stack
```

```bash
gcc -c demo.c -o demo.o
```

只編成 `.o` 就夠了，不用 link。

## 指令一：`nm`，看每個符號在哪一區

```
$ nm demo.o
0000000000000000 D a
0000000000000000 B b
0000000000000004 b c
0000000000000000 R d
0000000000000000 T f
0000000000000000 D s
```

中間那個字母就是區段：

| 字母 | 區段 |
|---|---|
| `T` | `.text` |
| `R` | `.rodata` |
| `D` | `.data` |
| `B` | `.bss` |

**大寫是全域符號，小寫是 `static`**（只有這個檔案看得到）。`c` 是 `static int c = 0`，所以是小寫 `b`：在 `.bss`，而且是 local。

`x` 沒有出現，因為區域變數在 stack 上，執行時才會配置，不在任何 section 裡。

## 指令二：`size`，看每一區總共多大

```
$ size demo.o
   text    data     bss     dec     hex filename
    113      12       8     133      85 demo.o
```

- `bss` = 8：`b` 和 `c` 各 4 bytes。
- `data` = 12：`a` 4 bytes，加上指標 `s` 8 bytes。
- `text` = 113：這欄**不只是 `.text`**。`size` 預設的 Berkeley 格式會把所有唯讀、會載入的 section 都算進來，所以 `.rodata`、`.eh_frame` 也在裡面。函式 `f` 本身只有 18 bytes。

## 指令三：`readelf -S`，看每個 section 的細節

```
$ readelf -S -W demo.o
  [Nr] Name              Type            ...    Off    Size   ES Flg
  [ 1] .text             PROGBITS        ... 000040 000012 00  AX
  [ 2] .data             PROGBITS        ... 000054 000004 00  WA
  [ 3] .bss              NOBITS          ... 000058 000008 00  WA
  [ 4] .rodata           PROGBITS        ... 000058 000007 00   A
  [ 5] .data.rel.local   PROGBITS        ... 000060 000008 00  WA
```

看 `Flg` 這一欄就知道權限：`A` 是會載入記憶體，`W` 是可寫，`X` 是可執行。

- `.text` 是 `AX`：可執行、不可寫。
- `.rodata` 只有 `A`：不可寫，所以叫 read-only data。
- `.data` 和 `.bss` 都是 `WA`：可寫。

最值得注意的是 **`.bss` 的 Type 是 `NOBITS`**，而且它的 `Off`（在檔案裡的位置）跟下一個 `.rodata` 一樣都是 `0x58`。也就是說，`.bss` 在檔案裡**一個 byte 都不佔**，只記錄了「執行時需要 8 bytes」。

`.rodata` 的 7 bytes 可以直接倒出來看：

```
$ objdump -s -j .rodata demo.o
Contents of section .rodata:
 0000 03000000 686900                      ....hi.
```

前 4 bytes 是 `d = 3`（little-endian 的 `03 00 00 00`），後面是字串 `"hi"` 加上結尾的 `'\0'`。

兩個小細節：

- `s` 沒有在 `.data`，而是在 `.data.rel.local`。因為它存的是位址，這個位址要到 link 或載入時才確定，所以被放在需要重定位的 data 區。它仍然屬於可寫的資料，`nm` 也標成 `D`。
- 這一節的 `.data` 只有 4 bytes（`a`）。前面 `size` 的 data 欄 12 bytes，是 `.data` 加上 `.data.rel.local`。

## 指令四：`objdump -h`，用文字旗標看同一件事

`readelf -S` 的 `NOBITS` 和 `Flg` 比較精簡，`objdump -h` 則把每個 section 的屬性直接寫成英文旗標，更好讀（以下是實驗一改過 `b` 之後的輸出）：

```
$ objdump -h demo.o
Idx Name          Size      VMA               LMA               File off  Algn
  0 .text         00000012  0000000000000000  0000000000000000  00000040  2**0
                  CONTENTS, ALLOC, LOAD, READONLY, CODE
  1 .data         00000008  0000000000000000  0000000000000000  00000054  2**2
                  CONTENTS, ALLOC, LOAD, DATA
  2 .bss          00000004  0000000000000000  0000000000000000  0000005c  2**2
                  ALLOC
  3 .rodata       00000007  0000000000000000  0000000000000000  0000005c  2**2
                  CONTENTS, ALLOC, LOAD, READONLY, DATA
```

三個關鍵旗標：

| 旗標 | 意思 |
|---|---|
| `CONTENTS` | 檔案裡真的存了這段內容 |
| `ALLOC` | 執行時要在記憶體裡配置空間 |
| `LOAD` | 要把檔案裡的內容載入到記憶體 |

`.bss` **只有 `ALLOC`**，沒有 `CONTENTS` 和 `LOAD`，意思是「執行時給我 4 bytes，但檔案裡沒有東西要搬」。這跟 `readelf` 的 `NOBITS`、以及 `.bss` 和 `.rodata` 的 `File off` 同樣是 `0x5c`，是同一件事的三種表現。`.text` 和 `.rodata` 多了 `READONLY`，對應 `readelf` 裡沒有 `W`。

另外，`VMA`（執行時的位址）和 `LMA`（載入時的位址）在 `.o` 裡**全部都是 0**，因為還沒 link。要等 linker 依 linker script 把各個 `.o` 的 section 合併、排好位置，才會有真正的位址。在 MCU 上，`.data` 的 VMA 在 RAM、LMA 在 flash，啟動程式碼就是照著這兩個位址把初始值搬過去的（見[手寫 STM32 startup](./stm32f103-startup-systick.md)）。

## 實驗一：給 `b` 一個初始值

**先猜**：把 `int b;` 改成 `int b = 7;`，`b` 會從 `B` 變成什麼？

```bash
sed -i 's/^int b;/int b = 7;/' demo.c && gcc -c demo.c && nm demo.o && size demo.o
```

```
0000000000000000 D a
0000000000000004 D b      ← B 變成 D
0000000000000000 b c
...
   text    data     bss
    113      16       4    ← data +4、bss -4
```

`b` 有了非 0 的初始值，就從 `.bss` 搬到 `.data`。因為 `.bss` 沒有 `CONTENTS`，檔案裡存不了「7」這個值；只有 `.data` 會把內容存進檔案，載入時才能還原。

用 `readelf -S` 對照改前改後，`b` 的 4 bytes 從一區搬到了另一區：

| | 改之前 `int b;` | 改之後 `int b = 7;` |
|---|---|---|
| `nm` 裡的 `b` | `B` | `D` |
| `.data` Size | `0x4`（`a`） | `0x8`（`a` + `b`） |
| `.bss` Size | `0x8`（`b` + `c`） | `0x4`（`c`） |

## 實驗二：為什麼要有 `.bss`？看檔案大小

兩個檔案只差一個初始值：

```c
// bss_big.c
int big[100000];          // 400 KB，全部是 0

// data_big.c
int big[100000] = {1};    // 400 KB，第一個是 1，其他是 0
```

```
$ ls -l bss_big.o data_big.o
   960 bss_big.o
400960 data_big.o

$ size bss_big.o data_big.o
   text    data     bss filename
     32       0  400000 bss_big.o
     32  400000       0 data_big.o
```

只因為第一個元素是 1，整個陣列就進了 `.data`，檔案多了 400 KB，而且多出來的幾乎全是 0。放在 `.bss` 的版本只要記下「需要 400000 bytes」。

這就是 `.bss` 存在的理由：**全部是 0 的資料不必存在檔案或 flash 裡，啟動時再清成 0 就好**。所以 bootloader 和 MCU 的 startup 程式碼裡一定會有一段「清 `.bss`」的迴圈（見[手寫 STM32 startup](./stm32f103-startup-systick.md)）。如果漏了這一步，沒初始值的全域變數就會是 RAM 裡殘留的垃圾。

## 補充：函式裡的 `static` 變數

```c
void f(void) {
    static int n;         // .bss
    static int m = 3;     // .data
    const char *p = "abc";
    n++; m++;
}
```

```
$ nm local.o
0000000000000000 T f
0000000000000000 d m.0
0000000000000000 b n.1
```

函式裡的 `static` 變數跟全域變數一樣，放在 `.data` 或 `.bss`，不在 stack 上，所以函式返回後值還會保留。它們是小寫，表示只有這個檔案看得到，名字後面的 `.0`、`.1` 是編譯器加上的，避免不同函式裡的同名變數撞名。`p` 是區域變數，不在任何 section；但它指向的 `"abc"` 會在 `.rodata`。

## 一句話總結

**有初始值的放 `.data`，沒初始值或是 0 的放 `.bss`，`const` 和字串常數放 `.rodata`，程式碼放 `.text`。用 `nm` 看字母、`size` 看大小、`readelf -S` 看權限和 `NOBITS`、`objdump -h` 看 `CONTENTS`／`ALLOC`／`LOAD`。**

## 自我檢查

1. `static int x = 0;` 在 `nm` 裡會顯示哪個字母？
2. `const char msg[] = "hello";` 放在哪一區？
3. 為什麼 `.bss` 在 `readelf -S` 裡的 Type 是 `NOBITS`？
4. `size` 輸出的 `text` 欄為什麼比 `.text` section 大？
5. 啟動程式碼忘了清 `.bss`，會發生什麼事？
6. `objdump -h` 裡 `.bss` 只有哪個旗標？少了哪兩個？
7. 為什麼 `.o` 裡每個 section 的 VMA 都是 0？

<details>
<summary>答案</summary>

1. `b`：在 `.bss`（初始值是 0），小寫是因為 `static`。
2. `.rodata`：全域的 `const` 陣列（`nm` 顯示 `R`）。
3. 內容全部是 0，不用存在檔案裡，只記錄大小，載入或啟動時再清成 0。
4. Berkeley 格式會把 `.rodata`、`.eh_frame` 這些唯讀、會載入的 section 都算進 `text`。
5. 沒有初始值的全域變數會是 RAM 裡殘留的值，不一定是 0。程式可能在某些板子、某次開機才出錯，很難追。
6. 只有 `ALLOC`；少了 `CONTENTS` 和 `LOAD`，因為檔案裡沒有內容要載入。
7. `.o` 還沒 link，位址要等 linker 依 linker script 排好才決定。

</details>
