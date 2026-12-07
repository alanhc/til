# Linux 記憶體管理

每個 process 看到的是自己獨立的 **virtual address space**，實體記憶體（physical memory）由 kernel 統一管理。virtual → physical 的轉換靠 **MMU** 搭配 page table 完成。

這篇先用一張圖把各個名詞串起來，再逐一用「是什麼（what）／為什麼需要（why）」整理。名詞的簡短定義也可以查 [Linux 核心名詞表](./linux-kernel-terms.md)。

## 全貌：一次記憶體存取經過哪些東西

```mermaid
graph TD
    CPU[CPU 發出虛擬位址] --> TLB{TLB 命中？}
    TLB -->|命中| PA[實體位址]
    TLB -->|miss| PT[走 page table]
    PT -->|有映射| PA
    PT -->|沒有映射| PF[page fault → kernel 處理]
    PF -->|配新頁| BUDDY[buddy system 配實體頁]
    PF -->|檔案頁| PC[page cache ← 磁碟]
    PF -->|被換出的頁| SWAP[從 swap 讀回]
    PA --> CACHE{L1/L2/L3 cache 命中？}
    CACHE -->|miss| RAM[DRAM]
    BUDDY --> SLUB[SLUB：在頁上切小物件給 kernel 用]
```

讀法：

- **位址轉換**這條線：CPU → TLB → page table → 實體位址。TLB miss 會變慢，page fault 更慢。
- **資料存取**這條線：拿到實體位址後，先查 CPU cache，miss 才去 DRAM。
- **配置**這條線：kernel 要實體頁時找 buddy system；要小物件（如 `task_struct`）時找建在 buddy 之上的 SLUB。

## 位址與分頁

### Virtual memory（虛擬記憶體）

- **what**：每個 process 看到的獨立位址空間，透過 page table 對映到實體記憶體。
- **why**：
  - process 之間互相隔離，一個 process 改不到另一個的記憶體。
  - 支援 lazy allocation：`malloc` 一大塊時先不配實體頁，真的用到才配。
  - 支援 `mmap`、copy-on-write、memory overcommit。

### Physical memory（實體記憶體）

- **what**：實際的 RAM，由 kernel 管理和分配。
- **為什麼要跟虛擬記憶體分開**：應用程式不用管資料實際放在 RAM 的哪裡，kernel 可以自由搬移、換出、共用實體頁。

### Address translation（位址轉換）

- **what**：把虛擬位址轉成實體位址，由硬體（MMU 走 page table、查 TLB）和 kernel（建立、維護 page table）合作完成。
- **why**：沒有這一層，就沒有虛擬記憶體這個抽象。

### Paging（分頁）

- **what**：把記憶體切成固定大小的頁（通常 4 KiB），虛擬頁對映到實體頁框（page frame）。
- **why**：大小固定，配置和回收簡單，不會有 external fragmentation；也讓 swap、虛擬記憶體得以實現。

### Segmentation（分段）

- **what**：把記憶體依用途切成大小不一的段（程式碼段、資料段、堆疊段）。
- **why 被 paging 取代**：段的大小不固定，配置久了會產生 external fragmentation，管理複雜。x86-64 的 64 位元模式下，分段幾乎只剩形式（`fs`／`gs` 例外，用來存 thread-local storage 的位址）。

## TLB

- **what**：MMU 裡的硬體快取，存放最近用過的「虛擬頁 → 實體頁」對映（page table entry）。
- **why**：每次存取都走一遍多層 page table，等於多做好幾次記憶體讀取。TLB 命中時幾個 cycle 就能完成轉換。

### TLB miss

- **what**：要找的對映不在 TLB 裡，必須走完整的 page table（x86-64 四層，就是最多四次額外的記憶體存取）。
- **為什麼會發生**：
  - TLB 很小，通常只有幾十到一兩千個 entry。
  - 程式碰到的頁越多，越裝不下。
  - context switch 時，如果硬體沒有 ASID／PCID 這類標記，TLB 要整個清掉（flush）。
- **解法**：用 huge page，一個 entry 涵蓋更大的範圍。

## Cache（CPU 快取）

- **what**：CPU 裡的 L1／L2／L3 快取，存放最近用過和預取（prefetch）的資料。
- **why**：DRAM 比 CPU 慢很多，cache 讓 CPU 不用一直空等。

### Cache miss

- **what**：要讀的資料不在 cache 裡，要往下一層找，最後到 DRAM。
- **代價**：L1 命中只要幾個 cycle，到 DRAM 要上百個 cycle。頻繁 miss 會讓 pipeline 停下來等資料（stall）。
- **跟什麼有關**：記憶體存取模式和資料排列。例如二維陣列照 row-major 順序走就是連續存取，換成 column 順序走就會一直跳。

## Page fault

- **what**：CPU 存取的虛擬頁沒有有效的對映時，觸發例外（exception），交給 kernel 處理：配一個新頁、從磁碟讀進來，或者因為存取不合法而送 `SIGSEGV`。
- **why 需要它**：虛擬記憶體的 lazy allocation、`mmap` 檔案、copy-on-write、overcommit 都靠 page fault 在「真的用到時」才做事。
- **代價**：
  - **minor fault**：資料已經在記憶體裡（例如在 page cache），只要補上 page table，延遲小。
  - **major fault**：要從磁碟讀，**是嚴重的效能瓶頸**。

## Page cache

- **what**：kernel 用 RAM 快取磁碟上的檔案內容。例如 `cat` 一個檔案，資料會先進 page cache。
- **why**：減少磁碟 I/O，第二次讀同一個檔案幾乎不用碰磁碟。`free -h` 裡的 `buff/cache` 大部分就是它，記憶體不夠時可以回收。

## 實體記憶體配置

### Zone

- **what**：Linux 把實體記憶體依硬體限制分成幾個 zone：
  - `ZONE_DMA`：給只能定址到很低位址的舊裝置做 DMA（x86 是最低 16 MiB）。
  - `ZONE_DMA32`：給只能定址 32 位元（4 GiB 以下）的裝置。
  - `ZONE_NORMAL`：一般用途。
  - `ZONE_HIGHMEM`：只有 32 位元系統才有，kernel 無法永久直接對映的高位址記憶體。
- **why**：有些裝置的 DMA 只能碰到特定範圍的記憶體，配置時要能指定從哪一區拿。NUMA 系統上每個 node 各有自己的一組 zone。

### Buddy system（夥伴系統）

- **what**：kernel 管理實體頁的配置器，以 2 的次方個頁為單位配置（1、2、4、8……頁）。
- **why**：釋放時，如果相鄰的「夥伴」區塊也是空的，就合併成更大的區塊，減少 external fragmentation，大塊連續記憶體比較容易配出來。代價是要求的大小會被進位到 2 的次方，可能浪費一些（internal fragmentation）。

### SLAB / SLUB（kernel 物件配置器）

- **what**：建在 buddy system 之上，把整頁切成固定大小的小物件，給 kernel 內部常用的結構（inode、`task_struct` 等）使用。
- **why**：kernel 頻繁配置、釋放小物件，每次都跟 buddy 要一整頁太浪費也太慢。SLUB 為每種物件維護快取，配置快、碎片少。
- **差別**：
  - SLAB：最早的實作，維護很多佇列，比較複雜。
  - SLUB：簡化版，現在的預設。Linux 6.8 已經把 SLAB 移除，只剩 SLUB。

## mmap

- **what**：`mmap()` system call，把檔案或裝置對映進 process 的位址空間。
- **why**：
  - 讀大檔案時不用一直呼叫 `read()`／`write()`，資料直接從 page cache 對映進來。
  - 檔案內容可以像陣列一樣存取。
  - 可以用來實作 shared memory 或 memory-mapped I/O。

## Swap

- **what**：磁碟上的一塊空間（分割區或檔案）。RAM 不夠時，把不常用的匿名頁（沒有對應檔案的資料，例如 heap）寫出去，騰出實體記憶體。
- **why**：記憶體吃緊時多一層緩衝，不會馬上觸發 OOM killer。
- **注意**：
  - 回收記憶體時，kernel 會在「丟掉 page cache」和「把匿名頁換到 swap」之間取捨，`vm.swappiness` 可以調整傾向。
  - 過度 swap 會造成 thrashing，系統幾乎都在搬頁，慢到不能用。

## cgroups 與 memcg

### cgroups（Control Groups）

- **what**：Linux 的資源控制機制，可以限制、監控、隔離一組 process 使用的 CPU、記憶體、I/O 等資源。
- **why**：避免一個應用程式吃光整台機器的資源；多個服務共用一台機器時互相隔離。Docker、Kubernetes 都靠它。

### memcg（memory cgroup）

- **what**：cgroups 裡負責記憶體的部分。
- **why**：
  - 精確限制每個容器或服務能用多少記憶體。
  - 超過上限時，回收和 OOM kill 只發生在那個 group 裡，不會波及其他服務。

## NUMA

- **what**：多插槽或多晶片的系統裡，每組 CPU 有離自己比較近的記憶體（一個 NUMA node）。存取本地記憶體快，跨 node 存取慢。
- **why 要在意**：執行緒如果跑在 node 0、資料卻配在 node 1，每次存取都比較慢。排程和記憶體配置要盡量讓兩者在同一個 node。
- **查看硬體拓撲**：
  - `lstopo`：用文字列出 CPU、cache、NUMA node 的階層；`lstopo --of png lstopo.png` 輸出成圖。
  - `numactl -H`：列出每個 node 有哪些 CPU、多少記憶體，以及 node 之間的距離。

## Huge page

- **what**：比 4 KiB 大的頁。x86-64 有 2 MiB 和 1 GiB 兩種。Windows 叫 large page，BSD／macOS 叫 super page。
- **why**：
  - 同樣大小的記憶體，需要的 TLB entry 少很多，**TLB miss 大幅減少**。
  - page table 變淺、page fault 次數變少。
- 用法分成兩種：自動的 THP，和手動的 hugetlb。

### THP（Transparent Huge Page）

- **what**：kernel 自動把適合的 4 KiB 頁合併成 2 MiB 的 huge page，應用程式不用改。
- **缺點**：
  - 應用程式只用了一小部分，也會佔掉整個 2 MiB，可能浪費記憶體。
  - 背景合併（khugepaged）和記憶體整理（compaction）可能帶來延遲抖動。
  - 效益看 workload，要實測。

### hugetlb（手動 huge page）

- **what**：事先保留 huge page，應用程式明確地要來用，例如掛載 hugetlbfs（常見在 `/dev/hugepages`），或 `mmap()` 時加上 `MAP_HUGETLB`。
- **why**：比 THP 穩定、可控。資料庫、LLM 推論這類吃大量記憶體的應用，常明確配置 huge page，避免 THP 的不確定性。

## 觀察指令

- `free -h`：總量、已用、`buff/cache`、swap。
- `vmstat 1`：每秒看 swap in／out、記憶體、CPU 狀態。
- `cat /proc/meminfo`：最完整的記憶體統計，包含 `HugePages_*`、`AnonHugePages`。
- `numactl -H`、`lstopo`：NUMA 拓撲。
- `perf stat -e page-faults,dTLB-load-misses,cache-misses <cmd>`：量 page fault、TLB miss、cache miss。

## 參考資料

- 原始筆記（HackMD）：https://hackmd.io/@alanhc/memory
- Linux 核心設計：記憶體管理：https://hackmd.io/@sysprog/linux-memory
- Mentorship Session: Huge Page Concepts in Linux（Linux Foundation）：https://youtu.be/n67gCNiKVcw
- 主題分享：Introduction to NUMA and Hugepage（Taiwan Linux Kernel Hackers）：https://youtu.be/eTxx68jEDXU
