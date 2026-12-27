---
title: "嵌入式 C 面試 Q&A：從「0x10 Best Questions」的 16 個主題自己出題、自己實測"
sidebar_label: "嵌入式 C 面試 Q&A（0x10 題）"
tags: [embedded, c, interview, qa, volatile]
---

# 嵌入式 C 面試 Q&A：從「0x10 Best Questions」的 16 個主題自己出題、自己實測

Nigel Jones 的〈A 'C' Test: The 0x10 Best Questions for Would-be Embedded Programmers〉是嵌入式面試的經典考題，`0x10` 就是 16 題。這篇**不是翻譯**：我只沿用它考的 16 個主題，題目、範例和解答都重新寫過，順序也依觀念重排。想看原題和作者的評分觀點，請找原文來讀。

**答案預設是收起來的**：先自己回答，再點開「答案」核對。裡面先是一句可以直接回答的話，再說為什麼，最後是面試官可能的追問，追問的答案也要另外點開。文末的複習表會直接看到重點，建議做完再看。

環境：x86-64 Ubuntu 24.04、GCC 13.3；組合語言用 `riscv64-linux-gnu-gcc -O2` 產生。標了「實測」的輸出都是真的跑出來的。

| 分類 | 主題 |
|---|---|
| 一、前置處理器 | 常數巨集、帶參數的巨集、`#error` |
| 二、宣告與修飾字 | 讀懂宣告、`typedef`、`static`、`const`、`volatile` |
| 三、碰硬體 | 位元操作、固定位址、ISR、無窮迴圈 |
| 四、整數與語法陷阱 | 整數提升、字長可攜性、動態記憶體、最長匹配 |

---

## 一、前置處理器

### 1. 常數巨集

**Q：用巨集定義「30 天有幾毫秒」，要注意什麼？**

<details>
<summary>答案</summary>

```c
#define MS_PER_30_DAYS (30UL * 24 * 60 * 60 * 1000)
```

**答：加括號、不加分號、讓編譯器算，並且加 `UL` 避免溢位。**

- 寫成算式而不是 `2592000000`，讀的人看得出來源；常數運算在編譯時就做完，沒有執行成本。
- 外層括號避免展開後被旁邊的運算子拆開，例如 `x / MS_PER_30_DAYS`。
- `UL` 要放在**第一個**運算元。運算由左到右，放最後面的話，前面可能已經用 `int` 溢位了。

不加 `UL` 的實測結果，即使接收的變數是 64 位元的 `long` 也沒用，因為右邊先用 `int` 算完：

```text
long a = 30 * 24 * 60 * 60 * 1000;
warning: integer overflow in expression of type 'int' results in '-1702967296' [-Woverflow]
```

**追問：在 `int` 只有 16 位元的 MCU 上呢？**

<details>
<summary>追問的答案</summary>

更早就爆：`24 * 60 * 60 = 86400` 已經超過 32767。

</details>

</details>

### 2. 帶參數的巨集

**Q：這個 `MAX` 有什麼問題？**

```c
#define MAX(a, b) ((a) > (b) ? (a) : (b))

int i = 5;
int m = MAX(i++, 3);
```

<details>
<summary>答案</summary>

**答：括號都對了，但參數會被展開兩次，`i++` 執行了兩次。**

實測得到 `m = 6`、`i = 7`；直覺會以為是 5 和 6。如果參數是讀硬體暫存器，讀兩次還可能真的改變硬體狀態（例如讀取即清除的暫存器）。

解法有兩種：

```c
/* 首選：inline 函式，參數只求值一次，還有型別檢查 */
static inline int max_int(int a, int b) { return a > b ? a : b; }

/* GCC／Clang 擴充：statement expression，可以支援多種型別 */
#define MAX_ONCE(a, b) ({ __typeof__(a) _a = (a); \
                          __typeof__(b) _b = (b); \
                          _a > _b ? _a : _b; })
```

換成 `MAX_ONCE` 後，實測是 `m = 5`、`i = 6`。

**追問：那為什麼還要用巨集？**

<details>
<summary>追問的答案</summary>

需要不分型別、需要 `#`／`##`，或結果必須是常數運算式（例如陣列大小）的時候，函式做不到。

</details>

</details>

### 3. `#error`

**Q：怎麼讓錯誤的設定在編譯時就失敗？**

<details>
<summary>答案</summary>

**答：前置處理階段用 `#error`，需要 `sizeof` 時用 C11 的 `_Static_assert`。**

```c
#if (RX_BUF_SIZE & (RX_BUF_SIZE - 1)) != 0
#error "RX_BUF_SIZE must be a power of two"
#endif

struct pkt { char type; int len; };
_Static_assert(sizeof(struct pkt) == 5, "pkt layout");
```

把 `RX_BUF_SIZE` 設成 100，兩個都擋下來了（實測）：

```text
error: #error "RX_BUF_SIZE must be a power of two"
error: static assertion failed: "pkt layout"
```

第二個失敗是因為 `len` 要對齊 4 bytes，`struct pkt` 中間有 padding，大小不是 5。

**追問：為什麼不用 `assert()`？**

<details>
<summary>追問的答案</summary>

那要等程式跑到才知道，而韌體出問題時可能連 log 都沒有。能在編譯時抓到的，就不要留到板子上。`#if` 看不懂 `sizeof`，因為前置處理器不認識型別，所以兩種工具都需要。

</details>

</details>

---

## 二、宣告與修飾字

### 4. 讀懂宣告

**Q：下面各是什麼？**

```c
uint8_t *rows[4];
uint8_t (*frame)[4];
void (*on_event)(int);
void (*vectors[8])(void);
```

<details>
<summary>答案</summary>

**答：從名字開始，先往右讀，遇到右括號再往左讀。`[]` 和 `()` 的優先權高於 `*`。**

| 宣告 | 讀法 |
|---|---|
| `rows` | 4 個元素的**陣列**，每個元素是指向 `uint8_t` 的指標 |
| `frame` | 一個**指標**，指向「4 個 `uint8_t` 的陣列」 |
| `on_event` | 函式指標，函式收 `int`、不回傳 |
| `vectors` | 8 個函式指標的陣列，中斷向量表就長這樣 |

用 `sizeof` 最容易分辨前兩個：在 64 位元機器上，`rows` 是 32（四個指標），`frame` 是 8（一個指標）。

**追問：`frame + 1` 會前進幾 bytes？**

<details>
<summary>追問的答案</summary>

4，因為它指向的東西是 4 個 `uint8_t`。

</details>

</details>

### 5. `typedef` 與 `#define`

**Q：用兩種方式定義「字串指標」型別，差在哪？**

```c
typedef char *str_t;
#define STR_D char *

str_t a1, a2;
STR_D b1, b2;
```

<details>
<summary>答案</summary>

**答：`typedef` 是真正的型別，`#define` 只是文字替換，所以 `b2` 不是指標。**

第二行展開成 `char * b1, b2;`，星號只屬於 `b1`。實測 `sizeof` 依序是 `8 8 8 1`。

**追問：`const str_t s` 是什麼？**

<details>
<summary>追問的答案</summary>

是「指標本身不能改」，等於 `char *const s`，**不是** `const char *s`。實測時 `*s = 1` 可以編譯，`s = 0` 才會報錯：

```text
error: assignment of read-only parameter 's'
```

這也是不建議把指標藏進 `typedef` 的理由之一。函式指標則相反，用 `typedef` 會好讀很多。

</details>

</details>

### 6. `static`

**Q：`static` 有哪些用途？**

<details>
<summary>答案</summary>

**答：兩件事，延長生命週期，或縮小可見範圍。**

| 位置 | 效果 |
|---|---|
| 函式內的變數 | 值在多次呼叫之間保留，只初始化一次，不放在 stack |
| 檔案層級的變數 | 只有這個 `.c` 檔看得到 |
| 函式 | 只有這個 `.c` 檔能用名字呼叫 |

後兩者就是 C 的模組化工具：避免撞名，也讓編譯器知道外面沒有人用，更容易 inline 或刪掉。可以用 `nm` 驗證，`static` 的符號是小寫字母，見 [C 變數放在哪一區](./c-sections-nm-size-readelf.md)。

**追問：函式內的 `static` 變數有什麼風險？**

<details>
<summary>追問的答案</summary>

不可重入。主程式和 ISR，或兩個 task 都呼叫這個函式時，用的是同一份變數。

</details>

</details>

### 7. `const`

**Q：`const` 是什麼意思？下面哪幾行會編譯失敗？**

```c
void f(const int *a, int *const b)
{
    *a = 1;   /* (1) */
    a = 0;    /* (2) */
    *b = 1;   /* (3) */
    b = 0;    /* (4) */
}
```

<details>
<summary>答案</summary>

**答：`const` 是「不能透過這個名字去改」，比較接近唯讀，而不是常數。(1) 和 (4) 會失敗。**

`const` 在 `*` 左邊，保護的是被指的內容；在 `*` 右邊，保護的是指標本身。

在韌體裡的好處：

- **介面說明**：`send(const uint8_t *buf)` 表示函式不會透過這個指標改你的資料。
- **省 RAM**：全域的 `const` 表格通常放在 `.rodata`，在 MCU 上可以留在 flash。
- **編譯器幫忙抓錯**。

**追問：可以同時是 `const` 和 `volatile` 嗎？**

<details>
<summary>追問的答案</summary>

可以，而且很常見。唯讀的狀態暫存器就是：程式不該寫它（`const`），但硬體會改它（`volatile`）。

</details>

</details>

### 8. `volatile`

**Q：`volatile` 做了什麼？什麼時候需要？**

<details>
<summary>答案</summary>

**答：告訴編譯器「這個值可能在你看不到的地方改變，每次存取都要真的去做」。** 典型場合有三個：硬體暫存器、ISR 和主程式共用的變數、多個執行緒共用的變數（但最後這個光靠 `volatile` 不夠）。

同樣是等待旗標，差別直接看組合語言（實測，節錄）：

```c
int flag;
volatile int vflag;
void w(void) { while (!flag); }
void v(void) { while (!vflag); }
```

```text
w:                          v:
    lw   a5,flag                lla  a4,.LANCHOR0
    bne  a5,zero,.L1        .L6:
.L3:                            lw   a5,4(a4)     ← 每圈都重讀
    j    .L3   ← 不再讀記憶體    beq  a5,zero,.L6
.L1:                            ret
    ret
```

`w()` 只讀一次，如果是 0 就永遠空轉，ISR 之後再怎麼改 `flag` 都沒用。這就是「開 `-O0` 正常、開 `-O2` 就卡死」的經典原因。

**追問 1：這段讀狀態暫存器的程式哪裡危險？**

```c
if ((UART->SR & RX_READY) || (UART->SR & RX_ERROR)) { ... }
```

<details>
<summary>追問的答案</summary>

`SR` 是 `volatile`，所以會真的讀兩次，兩次之間硬體可能已經變了。應該先存進區域變數，再對同一份快照做判斷：

```c
uint32_t sr = UART->SR;
if (sr & (RX_READY | RX_ERROR)) { ... }
```

</details>

**追問 2：`volatile` 能保證原子性嗎？**

<details>
<summary>追問的答案</summary>

不能。`volatile uint32_t cnt; cnt++;` 實測仍然是三個步驟，中間都可能被中斷：

```text
lw     a5,cnt       讀
addiw  a5,a5,1      加
sw     a5,cnt,a4    寫
```

`volatile` 也不保證 CPU 或 cache 層面的順序。跨核心要用 atomic 或 lock，跟 DMA 配合還要 memory barrier 和 cache 維護。

</details>

</details>

---

## 三、碰硬體

### 9. 位元操作

**Q：設定、清除、反轉一個 bit，以及改寫一個多 bit 欄位，怎麼寫？**

<details>
<summary>答案</summary>

```c
#define BIT(n) (1UL << (n))

reg |=  BIT(5);                 /* 設定 */
reg &= ~BIT(5);                 /* 清除 */
reg ^=  BIT(5);                 /* 反轉 */

/* 把 bit 6:4 改成 val：先清空欄位，再填入 */
#define MODE_SHIFT 4
#define MODE_MASK  (0x7UL << MODE_SHIFT)
reg = (reg & ~MODE_MASK) | ((val << MODE_SHIFT) & MODE_MASK);
```

**答：用遮罩配合 `|=`、`&= ~`、`^=`，其他 bit 不能動到。** 改欄位時最常見的錯，是只做 `|=` 沒有先清空，舊值就混進來了。

**追問 1：為什麼不用 struct 的 bit-field？**

<details>
<summary>追問的答案</summary>

bit 的排列順序和存取寬度由編譯器與 ABI 決定，拿來對應暫存器不可攜。

</details>

**追問 2：這些寫法在中斷環境安全嗎？**

<details>
<summary>追問的答案</summary>

不安全。`|=` 是讀、改、寫三步，中途 ISR 改了同一個暫存器，它的修改會被蓋掉。做法是短暫關中斷，或用硬體提供的 set／clear 專用暫存器，例如 STM32 GPIO 的 `BSRR`，寫一次就完成。

</details>

**追問 3：旗標暫存器是「寫 1 清除」時，可以用 `|=` 嗎？**

<details>
<summary>追問的答案</summary>

不要。讀回來已經是 1 的其他旗標會一起被寫 1 而清掉，應該直接寫 `SR = BIT(5);`。

</details>

更多題型見 [Bit Manipulation](../DSA/Bit-Manipulation.md)。

</details>

### 10. 存取固定位址

**Q：怎麼把值寫到位址 `0x40021018` 的 32 位元暫存器？**

<details>
<summary>答案</summary>

```c
#define RCC_APB2ENR (*(volatile uint32_t *)0x40021018UL)

RCC_APB2ENR |= BIT(4);
```

**答：把整數轉成指向 `volatile uint32_t` 的指標，再取值。** 拆開看：`0x40021018UL` 是整數，`(volatile uint32_t *)` 說「那裡有一個會自己變的 32 位元值」，最前面的 `*` 才是去存取它。

要檢查三件事：

- **寬度**：有些暫存器只接受特定寬度的存取，型別要跟 datasheet 一致。
- **對齊**：32 位元存取的位址要是 4 的倍數，否則某些 CPU 會觸發 fault。
- **`volatile`**：少了它，寫入可能被編譯器刪掉或合併。

**追問：在 Linux 使用者空間這樣寫會怎樣？**

<details>
<summary>追問的答案</summary>

通常是 segmentation fault，因為那是虛擬位址，沒有映射。Linux driver 要先 `ioremap()`，再用 `readl()`／`writel()`，它們也處理了順序問題。完整的裸機例子見[手寫 STM32 startup 和 SysTick 中斷](./stm32f103-startup-systick.md)。

</details>

</details>

### 11. 中斷服務程式

**Q：這個 UART 接收中斷有哪些問題？**

```c
int uart_rx_isr(int channel)
{
    char *line = malloc(64);
    while (!line_complete(channel))
        line[pos++] = read_byte(channel);
    log_printf("got %s\n", line);
    return 0;
}
```

<details>
<summary>答案</summary>

**答：**

1. **有參數和回傳值**：ISR 由硬體觸發，沒有呼叫者。
2. **呼叫 `malloc`**：執行時間不固定，而且通常不可重入；也沒檢查 `NULL`、沒釋放。
3. **在 ISR 裡等整行收完**：迴圈多久結束要看對方，期間其他中斷和主程式都停住。
4. **印 log**：又慢，又可能不可重入。
5. **沒有邊界檢查**：超過 64 bytes 就寫壞 heap；字串也沒有補 `'\0'`。

正確的分工是 ISR 只搬資料，解析交給主程式：

```c
void UART_IRQHandler(void)
{
    uint8_t c = UART->DR;        /* 在這個假想的 UART 上，讀取也會清除中斷 */
    ring_put(&rx_ring, c);       /* 固定時間，滿了就丟棄並計數 */
}
```

**追問：為什麼 ring buffer 適合這裡？**

<details>
<summary>追問的答案</summary>

只有一個生產者（ISR）和一個消費者（主程式）時，兩邊各自只寫自己的索引，在單核心上可以不用鎖，見 [Circular Buffer](../DSA/Circular-Buffer.md)。原文那題的浮點運算與 `printf` 陷阱，另外寫在 [compute_area 錯在哪裡？](./isr-compute-area-pitfalls.md)。

</details>

</details>

### 12. 無窮迴圈

**Q：韌體的主迴圈怎麼寫？**

<details>
<summary>答案</summary>

**答：`for (;;)` 或 `while (1)` 都可以，團隊統一就好。** 實測兩者（加上 `goto`）在 `-O2` 都編成一條跳到自己的 `j`，沒有效能差別。

會被問這題，是因為裸機的 `main()` 沒有作業系統可以返回，一定要停在迴圈裡。

**追問 1：迴圈裡沒事做時該怎麼辦？**

<details>
<summary>追問的答案</summary>

執行 `WFI`（wait for interrupt）讓 CPU 休眠，不要空轉耗電。

</details>

**追問 2：watchdog 該在哪裡餵？**

<details>
<summary>追問的答案</summary>

在主迴圈確認各項工作都有進度之後。放在 timer ISR 裡，主程式卡死時 watchdog 還是一直被餵，就失去作用了。

</details>

</details>

---

## 四、整數與語法陷阱

### 13. 整數提升與正負號

**Q：這兩個 `if` 會成立嗎？**

```c
char buf[8];
int temp = -5;
if (temp < sizeof(buf)) { ... }     /* (1) */

uint8_t b = 0x0F;
if (~b == 0xF0) { ... }             /* (2) */
```

<details>
<summary>答案</summary>

**答：兩個都不成立。**

- (1) `sizeof` 的型別是無號的 `size_t`，`-5` 會先轉成無號數，變成一個很大的值。
- (2) 比 `int` 小的型別在運算前會先提升成 `int`，所以 `~b` 是 `0xFFFFFFF0`，不是 `0xF0`。寫成 `(uint8_t)~b == 0xF0` 就成立了。

**追問：怎麼預防？**

<details>
<summary>追問的答案</summary>

開 `-Wextra`。實測兩行都會有 `-Wsign-compare` 警告。比較前先處理負數，或明確轉成有號型別：`temp < (int)sizeof(buf)`。

</details>

</details>

### 14. 字長可攜性

**Q：要一個「所有 bit 都是 1」的 `unsigned long`，寫 `0xFFFFFFFF` 可以嗎？**

<details>
<summary>答案</summary>

**答：不可攜，要寫 `~0UL`。** `0xFFFFFFFF` 假設了 `long` 是 32 位元。64 位元 Linux 上的實測：

| 寫法 | 結果 |
|---|---|
| `0xFFFFFFFF` | `0x00000000ffffffff`，高 32 位元是 0 |
| `~0U` | `0x00000000ffffffff`，先用 `unsigned int` 算完才放大 |
| `~0UL` | `0xffffffffffffffff` |

用 `-m32` 重編，三種寫法的結果就相同了，所以這種 bug 會在移植到 64 位元時才冒出來。

**追問：平常怎麼選型別？**

<details>
<summary>追問的答案</summary>

對應硬體或通訊協定的欄位用 `uint32_t` 這類固定寬度型別；大小和索引用 `size_t`；要把指標存成整數用 `uintptr_t`。

</details>

</details>

### 15. 動態記憶體

**Q：嵌入式系統用 `malloc` 有什麼問題？**

<details>
<summary>答案</summary>

**答：主要是碎片化、執行時間不固定，以及失敗時很難處理。**

- **碎片化**：總剩餘空間夠，但沒有一塊連續的夠大。裝置連續跑幾個月後才出現，很難重現。
- **時間不固定**：搜尋空閒區塊的時間取決於 heap 當下的狀態，不利於即時需求。
- **失敗與洩漏**：桌面程式可以結束，韌體不行，每個失敗路徑都要設計。

常見替代方案是**靜態配置**、**固定大小的 memory pool**（配置與釋放都是固定時間，沒有外部碎片），或只在開機初始化時配置、之後不再釋放。

**追問：`malloc(0)` 回傳什麼？**

<details>
<summary>追問的答案</summary>

由實作決定：可能是 `NULL`，也可能是一個不能取值、但可以 `free` 的指標。在這台機器的 glibc 上實測是非 `NULL`。所以不能只用「不是 `NULL`」判斷「有空間可用」。

</details>

</details>

### 16. 最長匹配（maximal munch）

**Q：這兩行編譯器會怎麼讀？**

```c
int s = q---r;     /* q = 7, r = 2 */
int x = y/*p;      /* p 是 int * */
```

<details>
<summary>答案</summary>

**答：編譯器切 token 時，每次都盡量取最長的。**

- `q---r` 切成 `q-- - r`，所以 `s = 5`，之後 `q` 變成 6（實測）。
- `y/*p` 裡的 `/*` 被當成**註解開頭**，後面的程式碼都被吃掉，GCC 報 `unterminated comment`。如果檔案後面剛好有另一個 `*/`，錯誤訊息會更難懂。

**追問：看到這種程式碼該怎麼辦？**

<details>
<summary>追問的答案</summary>

加空白或括號：`(q--) - r`、`y / *p`。知道規則是為了看懂別人的程式，不是為了這樣寫。

</details>

</details>

---

## 面試前快速複習

| 主題 | 一句話 |
|---|---|
| 常數巨集 | 括號、不加分號、`UL` 放最前面 |
| 函式型巨集 | 參數可能求值多次，優先用 `static inline` |
| `#error` | 錯誤的設定在編譯時就擋下來 |
| 宣告 | 從名字開始，先右後左 |
| `typedef` | 是型別，不是文字替換 |
| `static` | 延長生命週期，或縮小可見範圍 |
| `const` | 唯讀，不等於常數 |
| `volatile` | 每次都真的存取；不保證原子性 |
| 位元操作 | 改欄位要先清再設；讀改寫會被中斷打斷 |
| 固定位址 | 轉成 `volatile` 指標再取值 |
| ISR | 沒有呼叫者；短、不等待、不配置 |
| 無窮迴圈 | `for (;;)`，閒置時 `WFI` |
| 整數提升 | 小型別先變 `int`；有號遇無號會變無號 |
| 字長 | 用 `~0UL`，不要假設位元數 |
| `malloc` | 碎片化、時間不固定，改用 pool |
| 最長匹配 | 切 token 取最長，用空白消除歧義 |

這 16 題的共同點是：**語法只是入口，真正在問的是你知不知道編譯器和硬體在背後做了什麼**。回答時先講結論，再補一個在板子上會出事的例子，通常比背定義更有說服力。

## 參考資料

- Nigel Jones，〈A 'C' Test: The 0x10 Best Questions for Would-be Embedded Programmers〉（主題來源；2026-12 查詢時，作者網站上的原文頁面無法開啟，所以沒有附連結）
- GCC 文件，Statement Expressions：https://gcc.gnu.org/onlinedocs/gcc/Statement-Exprs.html
- Linux kernel 文件，Why the "volatile" type class should not be used：https://docs.kernel.org/process/volatile-considered-harmful.html
