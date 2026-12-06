# 一題經典的 ISR 面試題：compute_area 錯在哪裡？

嵌入式面試很常出這一題，最早出自 Nigel Jones 的〈A 'C' Test: The 0x10 Best Questions for Would-be Embedded Programmers〉，題目只有幾行：

```c
__interrupt double compute_area(double radius)
{
    double area = PI * radius * radius;
    printf("Area = %f", area);
    return area;
}
```

這是一個中斷處理函式（ISR），問它錯在哪裡。看起來每一行都很普通，但放在 ISR 裡，**四個地方都有問題**。這篇先講一個核心觀念，再逐一說明四個錯誤，前三個會用 GCC 實際編譯一次，讓編譯器自己說出來。最後給出正確的寫法。

## 核心觀念：ISR 要短、要快、不能卡住

中斷是**硬體**在任何時間點觸發的：CPU 正在執行的程式被打斷，跳去執行 ISR，結束後再回到被打斷的地方。所以 ISR 有三個特性：

- **沒有人呼叫它**：不是程式碼裡某一行呼叫了它，而是硬體跳過去的。
- **會擋住其他事情**：ISR 執行期間，同等或更低優先權的中斷通常都要等；主程式也停在原地。
- **可能在任何地方插隊**：包括主程式正在呼叫某個函式、正握著某個鎖的時候。

所以 ISR 只做**最少、最快**的事，例如讀暫存器、存一下資料、設定一個旗標，其他的都交給主程式。

## 四個錯誤

### 1. ISR 不能有參數

`radius` 是誰傳進來的？沒有人。中斷是硬體觸發的，沒有呼叫者會準備參數。

### 2. ISR 不能有回傳值

同樣的道理，回傳的 `area` 要給誰？沒有人會收。

這兩點用 GCC 在 x86-64 上就能驗證。GCC 提供 `__attribute__((interrupt))`，可以把函式標記成 ISR（題目的 `__interrupt` 是某些嵌入式編譯器的寫法，意思相同）：

```c
__attribute__((interrupt))
double compute_area(double radius) { ... }
```

```
$ gcc -c bad.c
bad.c:5:1: error: interrupt service routine should have a pointer as the first argument
bad.c:5:1: error: interrupt service routine must return 'void'
```

GCC 規定 x86 的 ISR 只能長這樣：回傳 `void`，唯一的參數是硬體推進 stack 的 interrupt frame 指標。在 ARM Cortex-M 上，ISR 則是放在向量表裡的普通 `void Handler(void)` 函式，一樣沒有參數、沒有回傳值。

### 3. ISR 裡不要做浮點運算

把簽名改對，只留下浮點乘法：

```c
struct interrupt_frame;
volatile double g_r = 2.0, g_area;

__attribute__((interrupt))
void isr(struct interrupt_frame *f) { g_area = 3.14159 * g_r * g_r; }
```

```
$ gcc -O2 -c fp.c
fp.c:4:17: sorry, unimplemented: SSE instructions aren't allowed in an interrupt service routine
```

GCC 直接拒絕編譯。原因是 x86-64 的浮點運算要用 SSE 暫存器，而 ISR 進出時只保存一般暫存器。如果 ISR 偷偷改了 SSE 暫存器，被打斷的程式回來後，浮點數就會莫名其妙地壞掉。

其他平台的情況也類似：

- **沒有 FPU 的 MCU**：浮點運算是用軟體模擬的，一次乘法可能要幾十到上百個 cycle，ISR 就變慢了。
- **有 FPU 的 Cortex-M4F**：硬體可以保存浮點暫存器（lazy stacking），但進出中斷要多存一批暫存器，延遲會變長。

所以就算能編譯，ISR 裡也應該避免浮點運算。

### 4. ISR 裡不能呼叫 `printf`

這是唯一一個**編譯器抓不到**的錯，把 `printf` 放進 ISR 照樣能編譯過，但執行時會出事：

- **太慢**：假設 `printf` 最後是從 115200 baud 的 UART 送出去。每個字元是 10 個 bit（含 start bit 和 stop bit），每秒只能送 11520 個字元，一個字元大約 87 µs。`Area = 12.566360` 有 17 個字元，光是送出去就要將近 **1.5 ms**，這段時間同等或更低優先權的中斷都要等。
- **不可重入（non-reentrant）**：`printf` 會用到共用的輸出緩衝區，有些實作還會加鎖。如果主程式正在 `printf` 到一半時被中斷，ISR 又呼叫 `printf`，緩衝區可能被寫亂；有鎖的話，ISR 會等一個「被它自己打斷的主程式」放開鎖，結果就是**死結（deadlock）**。
- **可能會睡眠或配置記憶體**：有些 `printf` 實作內部會呼叫 `malloc`，或是等待 I/O。ISR 裡不能睡眠，`malloc` 也同樣不可重入。

## 正確的寫法：ISR 只交棒，計算交給主程式

把工作拆成兩半：ISR 只把資料存下來、舉一個旗標；計算和印出由主程式負責。

```c
volatile uint32_t g_raw;          /* ISR 寫、主程式讀，所以要 volatile */
volatile bool     g_ready = false;

void ADC_IRQHandler(void)         /* 沒有參數、沒有回傳值 */
{
    g_raw = ADC->DR;              /* 只讀暫存器，整數運算 */
    g_ready = true;               /* 通知主程式 */
}

int main(void)
{
    for (;;) {
        if (g_ready) {
            g_ready = false;
            double r = g_raw * SCALE;          /* 浮點運算在這裡做 */
            double area = PI * r * r;
            printf("Area = %f\n", area);      /* 慢的 I/O 也在這裡做 */
        }
    }
}
```

（`ADC_IRQHandler`、`ADC->DR`、`SCALE` 是示意用的名字，實際名稱依晶片而定。）

幾個重點：

- **`volatile`**：`g_ready` 會在主程式看不到的地方（ISR）被改，沒有 `volatile` 的話，編譯器可能只讀一次就一直沿用舊值，迴圈永遠等不到。
- **共用變數要能一次讀寫完成**：`g_raw` 用 32 位元整數，在 32 位元 MCU 上一條指令就能讀完。如果換成 `double`（8 bytes），主程式讀到一半可能被 ISR 改掉另一半，讀到前後不一致的值。這種情況要先關中斷再讀，或改用 ring buffer。
- **有 RTOS 的話**：可以把旗標換成 semaphore，由 ISR 呼叫 give 或 post 的 ISR 專用版本（例如 FreeRTOS 的 `xSemaphoreGiveFromISR`），讓等待資料的 task 醒過來。ISR 不能用 mutex，因為 mutex 要由上鎖的同一個 task 解鎖，而且等 mutex 會睡眠。

## 一句話總結

**ISR 沒有呼叫者，所以不能有參數和回傳值；ISR 要短、不能卡住，所以不做浮點運算、不呼叫 `printf`。ISR 只存資料、舉旗標，計算和 I/O 交給主程式。**

想看 ISR 進來時硬體實際 push 了什麼，可以參考[手寫 STM32 startup 和 SysTick 中斷](./stm32f103-startup-systick.md)。

## 自我檢查

1. 為什麼 ISR 不能有參數？
2. 這四個錯誤中，哪一個編譯器抓不到？為什麼它還是很危險？
3. 在 x86-64 上，GCC 為什麼拒絕在 ISR 裡做浮點運算？
4. 主程式正在 `printf` 時被中斷，ISR 也呼叫 `printf`，可能發生什麼事？
5. ISR 和主程式共用的旗標為什麼要加 `volatile`？
6. 在 32 位元 MCU 上，ISR 寫入一個 `double` 給主程式讀，會有什麼問題？

<details>
<summary>答案</summary>

1. 中斷是硬體觸發的，沒有呼叫者，也就沒有人準備參數。
2. `printf`。能編譯過，但執行時太慢（1.5 ms 級別）、不可重入，加鎖的實作還可能死結。
3. 浮點運算要用 SSE 暫存器，ISR 進出只保存一般暫存器，改了 SSE 暫存器會破壞被打斷的程式。
4. 共用的輸出緩衝區被寫亂；如果有鎖，ISR 等主程式放鎖、主程式又等 ISR 結束，形成死結。
5. 它會在主程式看不到的地方被改，沒有 `volatile` 時編譯器可能只讀一次就沿用舊值。
6. `double` 有 8 bytes，要分兩次讀寫，主程式可能讀到一半新、一半舊的值。要先關中斷再讀，或用整數、ring buffer。

</details>
