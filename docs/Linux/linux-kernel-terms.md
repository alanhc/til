---
title: Linux 核心與作業系統名詞表
sidebar_label: Linux 核心名詞表
---

# Linux 核心與作業系統名詞表

讀 Linux kernel 文件、效能分析文章或面試考古題時，常會一次出現一大串名詞：page fault、TLB、CFS、futex、softirq、io_uring……這篇把它們依主題整理成名詞表，每個詞用一兩句話說明「它是什麼、為什麼重要」，並附上建議的學習順序。

## 學習順序（基礎 → 進階）

| 優先 | 分類 | 主題 |
|---|---|---|
| 1 | 作業系統核心原理 | user／kernel mode、system call、POSIX、CPU scheduling |
| 2 | 記憶體管理 | page fault、mmap、TLB、huge page、NUMA、cache |
| 3 | 排程與同步 | CFS／EEVDF、runqueue、mutex、futex、spinlock、semaphore、deadlock、atomic |
| 4 | I/O 模型與非同步 | blocking vs non-blocking、epoll、io_uring、AIO |
| 5 | 中斷與延後處理 | IRQ、softirq、tasklet、workqueue、interrupt context vs process context |
| 6 | 執行緒與程序 | pthread、process 與 thread 的差異、thread pool、nice、critical section |
| 7 | IPC 與共享資源 | pipe、socket、shared memory、mmap、rpmsg |
| 8 | 效能分析與追蹤 | perf、strace、uftrace、ftrace、microbenchmark |
| 9 | Barrier 與協作 | spin barrier、yield barrier、spin-then-sleep |
| 10 | 並行與 SIMD | SIMD、SIMT、vectorization、P-core／E-core 調校 |
| 11 | 開機流程 | boot ROM、bootloader、kernel 載入 |
| 12 | 硬體 pipeline hazard | data hazard、control hazard、pipeline stall |

- **1～4 是基礎核心**：不管做效能分析、驅動開發還是一般應用程式，都會遇到。
- **5～8 是實作與除錯的工具包**。
- **9～12 是進階或跟平台相關的主題**，前面熟了再深入。

| 階段 | 學習重點 | 搭配的工具與練習 |
|---|---|---|
| 1 | 作業系統核心原理、記憶體、排程 | 用 `strace` 看 system call |
| 2 | I/O 模型、執行緒與同步 | 用 `perf`、`uftrace` 做分析實驗 |
| 3 | 中斷與延後處理 | kernel log + `ftrace` |
| 4 | IPC、shared memory、rpmsg | 實作 `mmap`、在 SoC 上驗證 |
| 5 | SIMD、hazard、硬體效能瓶頸 | 向量化迴圈、flame graph、cache 調校 |
| 6 | bootloader、平台 bring-up | QEMU 或 ARM 開發板 |

## 1. 作業系統核心原理

- **user mode（使用者模式）**：一般應用程式執行的模式，不能直接存取硬體，要透過 system call 請 kernel 代辦。
- **kernel mode（核心模式）**：kernel 執行的模式，擁有完整的硬體控制權，負責中斷處理、排程、記憶體管理等工作。
- **system call（系統呼叫）**：使用者程式和 kernel 之間的介面，讓程式使用檔案、網路、程序管理等核心服務。呼叫時 CPU 會從 user mode 切到 kernel mode。
- **POSIX**：IEEE 制定的作業系統 API 標準，讓程式在不同的 Unix-like 系統之間可以移植。
- **CPU scheduling**：決定哪一個可執行的程序或執行緒拿到 CPU 的機制。

## 2. 記憶體管理

### 頁面與映射

- **page fault**：程式存取的虛擬位址目前沒有對應到實體記憶體時，CPU 觸發例外，交給 kernel 處理。
  - **minor fault**：資料其實已經在記憶體裡，只要補上 page table，很快。
  - **major fault**：要從磁碟讀進來，執行緒會被阻塞，代價高很多。
- **mmap**：把檔案或裝置映射到虛擬記憶體，常用於共享記憶體、直接對檔案讀寫、載入大型模型檔。
- **huge page**：比標準 4 KiB 更大的頁面（例如 2 MiB 或 1 GiB）。一個 TLB 項目能涵蓋更大的範圍，所以 TLB miss 變少。
  - **Transparent Huge Page（THP）**：由 kernel 自動把一般頁面合併成 huge page，不用改程式，但效能不一定穩定。

### TLB

- **TLB（Translation Lookaside Buffer）**：快取「虛擬位址 → 實體位址」的轉換結果。命中率越高，位址轉換越快。
- **iTLB miss**：取指令時的 TLB miss，代表 CPU 要執行的程式碼位址轉換不在 TLB 裡。程式碼很大、跳來跳去時容易發生。

### NUMA

- **NUMA（Non-Uniform Memory Access）**：多插槽或多晶片的系統裡，每組 CPU 有離自己比較近的記憶體。存取本地記憶體快，存取其他節點的記憶體慢，所以排程和記憶體配置要盡量讓執行緒用本地記憶體。
- **NUMA node**：一組 CPU 加上離它們最近的那塊記憶體。可以用 `numactl --hardware` 查看。

### 快取與存取模式

- **cache／cache miss**：CPU 快取記憶體。miss 時要到更下一層（最後是 DRAM）讀，延遲大幅增加。
- **cache coherence（快取一致性）**：多核心各自有快取時，確保大家看到同一個位址的值是一致的。
- **存取順序重排（reordering／interleaving）**：調整資料的排列或存取順序，讓存取連續，提高 cache locality，也方便 SIMD 向量化。

延伸閱讀：[Linux 記憶體管理](./memory.md)。

## 3. 排程與同步

### Linux 排程器

- **scheduler（排程器）**：決定哪個執行緒在什麼時候、在哪個 CPU 上執行。
- **runqueue**：存放「可以執行、正在等 CPU」的執行緒佇列，每個 CPU 各有一個。
- **O(1) scheduler**：Linux 2.6 早期的排程器，挑下一個執行緒的時間是常數，後來被 CFS 取代以改善公平性。
- **CFS（Completely Fair Scheduler）**：2.6.23 開始的預設排程器，用 virtual runtime 追蹤每個執行緒用了多少 CPU，讓用得最少的先跑。
- **EEVDF（Earliest Eligible Virtual Deadline First）**：Linux 6.6 用 EEVDF 取代 CFS 原本挑選下一個執行緒的演算法。除了公平，還考慮延遲需求（virtual deadline）。
- **EAS（Energy Aware Scheduling）**：排程時考慮耗電，用在 big.LITTLE 這類大小核混合的行動裝置。

### 同步原語

- **critical section（臨界區）**：存取共享資源、同一時間只能有一個執行緒進入的程式區段。
- **mutex**：互斥鎖。誰鎖的就由誰解鎖；拿不到鎖的執行緒會睡眠等待。
- **futex（fast userspace mutex）**：Linux 提供的機制。沒有競爭時，上鎖和解鎖都在 user space 用 atomic 操作完成，不用進 kernel；有競爭時才用 `futex()` system call 讓執行緒睡眠或喚醒。glibc 的 `pthread_mutex` 就是用 futex 實作的。
- **spinlock**：拿不到鎖就原地 busy-wait。適合持有時間很短、而且不能睡眠的場合，例如 kernel 的中斷處理。
- **semaphore**：用計數控制同時可以使用某資源的數量，例如限制同時連到資料庫的連線數。和 mutex 不同，可以由別的執行緒 release。
- **atomic operation（原子操作）**：執行過程不會被其他執行緒打斷的基本操作，用來避免 data race。
- **contention（競爭）**：多個執行緒同時搶同一個資源（例如同一把鎖、同一條 cache line）。競爭越多，等待越久。
- **deadlock（死結）**：多個執行緒互相等待對方手上的資源，全部卡住。
- **priority inheritance mutex**：低優先權的執行緒持有鎖、高優先權的在等時，暫時提升持鎖者的優先權，避免 priority inversion。詳見 [priority inversion](../perf/os_priority_inversion.md)。

### 多工模式

- **cooperative multitasking（協作式多工）**：每個任務要自己主動讓出 CPU。
- **preemptive multitasking（搶佔式多工）**：排程器可以中斷正在執行的任務，切換到別的任務。
- **coroutine**：由程式自己控制切換的輕量執行單位，常用於 async 程式設計。
- **thread pool**：預先建立固定數量的執行緒來處理工作，省掉一直建立、銷毀執行緒的成本。
- **cooperative thread pool**：thread pool 裡的工作採協作式排程，每個工作主動讓出控制權，避免彼此過度競爭。常見於 coroutine 和 event loop（例如 libuv）。

## 4. I/O 模型與非同步處理

- **blocking I/O**：呼叫後執行緒會等到 I/O 完成才返回。
- **non-blocking I/O**：呼叫後立刻返回，沒資料就回報「現在沒有」，要靠輪詢或通知再來處理。
- **I/O multiplexing（多路複用）**：一個執行緒同時等待多個 I/O 事件，例如 `select()`、`poll()`、`epoll`，常搭配 event loop，適合高並發的伺服器。
- **epoll**：Linux 上效能比 `select`／`poll` 好的多路複用 API，監看大量連線時特別明顯。
- **AIO（Asynchronous I/O）**：送出 I/O 請求後就去做別的事，由 kernel 完成後再通知應用程式。
- **io_uring**：Linux 5.1 加入的非同步 I/O 介面。應用程式和 kernel 透過兩個共享的 ring buffer 交換請求與完成事件，減少 system call 次數，延遲低、吞吐量高。
- **duplex**：雙向通訊。full-duplex 可以同時收和送，half-duplex 同一時間只能單向。

## 5. 中斷與延後處理

- **IRQ（Interrupt Request）**：硬體發出的中斷請求，讓 CPU 暫停目前的工作，立即處理事件。
- **interrupt context vs process context**：
  - interrupt context：在中斷處理中執行，**不能睡眠**，要盡快結束。
  - process context：代表某個執行緒在執行，**可以睡眠**，例如等鎖、等 I/O。
- **top half／bottom half**：中斷處理拆成兩半。top half 在中斷裡只做最急的事（例如讀暫存器、清中斷）；其他比較花時間的工作延後到 bottom half 再做。下面三種都是 bottom half 的機制。
- **softirq**：kernel 在編譯時就固定好的幾種軟體中斷（網路收送、timer 等），在 interrupt context 執行，同一種 softirq 可以同時在多個 CPU 上跑。
- **tasklet**：建立在 softirq 之上、可以動態註冊的延後處理。一樣在 interrupt context 執行、不能睡眠，但**同一個 tasklet 不會同時在兩個 CPU 上執行**，寫起來比 softirq 簡單。新的 kernel 程式碼已經不建議用 tasklet，改用 BH workqueue（Linux 6.9 加入）。
- **workqueue**：把工作交給 kernel worker thread 在 process context 執行，所以**可以睡眠**、可以做比較久的事，是三者裡最有彈性的。

| 機制 | 執行環境 | 能不能睡眠 | 特性 |
|---|---|---|---|
| softirq | interrupt context | 不能 | 種類固定，同一種可在多個 CPU 同時跑 |
| tasklet | interrupt context | 不能 | 動態註冊，同一個 tasklet 不會並行 |
| workqueue | process context | 可以 | 由 worker thread 執行，最有彈性 |

## 6. 執行緒與程序

- **process（程序）**：執行中的程式，有自己獨立的虛擬記憶體空間。
- **thread（執行緒）**：比較輕量的執行單位，同一個 process 裡的執行緒共用記憶體和檔案等資源。
- **pthread（POSIX threads）**：C/C++ 在 Unix/Linux 上的標準多執行緒 API，提供建立、join、mutex、condition variable 等功能。
- **nice 值**：調整 process 的排程優先權，範圍是 -20（最優先）到 19（最不優先）。數字越大越「nice」，越願意讓出 CPU。

## 7. IPC 與共享資源

- **IPC（Inter-Process Communication）**：process 之間的通訊方式，例如 pipe、message queue、shared memory、socket。
- **shared memory**：多個 process 直接共用同一塊記憶體，是最快的 IPC，但要自己處理同步。常搭配 `mmap()`。
- **rpmsg（remote processor messaging）**：Linux 在 SoC 上和協同處理器（例如 Cortex-M、DSP）溝通的訊息框架，搭配 remoteproc 使用。

## 8. 效能分析與追蹤

- **perf**：Linux 內建的效能分析工具，可以量 CPU cycle、cache miss、branch miss 等硬體事件，也能做 sampling 找熱點。
- **strace**：追蹤一個程式呼叫了哪些 system call、參數和回傳值，常用來除錯或了解程式在做什麼。
- **uftrace**：追蹤 user space 的函式呼叫和每個函式花的時間。
- **ftrace**：kernel 內建的追蹤框架，適合查 kernel 裡的延遲問題。
- **microbenchmark**：只量很小一段程式（單一 API、演算法、函式）的效能測試。
- **deterministic（可重現）**：每次測都得到一樣的結果，不受排程或其他負載影響。效能測試要盡量做到這一點，數字才能比較。

## 9. Barrier 與協作

- **barrier**：讓一組執行緒都到達某個點後，才一起繼續往下執行。
- **spin barrier**：先到的執行緒原地 busy-wait 等其他人，反應快但浪費 CPU。
- **yield barrier**：先到的執行緒用 futex 等方式睡眠，不再佔用 CPU。
- **spin-then-sleep**：先 spin 一小段時間，其他執行緒還沒到就改去睡眠，兼顧反應速度和 CPU 使用率。
- **counter／throttle**：用計數器追蹤有幾個執行緒已經到達；throttle 用來避免太早進入睡眠。

## 10. 並行與 SIMD

- **SIMD（Single Instruction, Multiple Data）**：一條指令同時處理多筆資料，例如一次加 8 個 `int`。廣泛用在影音處理、機器學習、數值運算、壓縮等資料密集的工作。
- **SIMT（Single Instruction, Multiple Threads）**：GPU 的執行模型。每個 thread 寫起來像是獨立的，實際上一群 thread 會以 SIMD 的方式同步執行同一條指令。
- **vectorization（向量化）**：把一般的 for 迴圈轉成 SIMD 指令，可以由編譯器自動做，也可以手寫 intrinsics。
- **hybrid core 調校**：在 P-core／E-core 混合的 CPU 上，調整執行緒的分配和同步方式，讓重要的工作跑在大核心上。

## 11. 開機流程

- **boot ROM**：晶片上電後最早執行、燒在唯讀記憶體裡的程式，負責找到並載入下一階段的 bootloader。
- **bootloader**：初始化 DRAM 等硬體，再把 kernel 載入記憶體並跳過去執行，例如 U-Boot。

## 12. 硬體 pipeline hazard

**hazard** 是 pipeline 裡下一條指令沒辦法在預定的週期執行的情況，通常會造成 pipeline stall（暫停等待）。

- **data hazard**：一條指令需要前一條指令的結果，但前一條還沒算完。
- **control hazard**：分支還沒決定要跳到哪裡，CPU 已經先抓了後面的指令；猜錯就要把抓錯的指令丟掉。
- **structural hazard**：兩條指令在同一個週期要用同一個硬體資源（例如同一個記憶體埠）。

## 原始筆記

這篇是從我在 HackMD 上的筆記整理過來的：https://hackmd.io/@alanhc/linux-kernel-terms
