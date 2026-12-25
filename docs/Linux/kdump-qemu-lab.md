---
title: 用 QEMU 學 kdump：從設定到用 crash 抓出 NULL 指標
sidebar_label: kdump 實作（QEMU）
---

# 用 QEMU 學 kdump：從設定到用 crash 抓出 NULL 指標

這篇在一台遠端 Linux 主機上用 QEMU 開一台 VM，讓它的 kernel 當機，把當機瞬間的記憶體存成 vmcore，再用 `crash` 一路追到原始碼的第 10 行。全程不需要 host 的 sudo，也不需要螢幕。

kdump 的機制本身（`kexec_load` 與 `kexec_file_load`、purgatory）見 [kexec](../booting/kexec.md)；讀 Oops 與真實案例的分析方法見 [Linux 核心除錯案例分析](kernel_debugging.md)。這篇專注在「親手做一次」。

文中所有指令與輸出都是實際跑出來的結果：

| 項目 | 版本 |
| --- | --- |
| Host | Ubuntu 24.04，KVM，使用者在 `kvm` 群組 |
| QEMU | 8.2.2 |
| Guest | Ubuntu 24.04.5 cloud image，kernel 6.8.0-155-generic |
| crash | 9.0.3（自行編譯；內建的 8.0.4 有問題，後面會說明） |

## kdump 原理

kdump 的核心是事先準備好第二個 kernel。正常 kernel 開機時預留一塊記憶體，並用 kexec 把 capture kernel 放進去；panic 時直接跳過去，由它把舊 kernel 的記憶體存成檔案。

```mermaid
flowchart LR
  subgraph first["第一個 kernel：正常運作"]
    direction LR
    A1["1. 開機預留記憶體<br/>crashkernel=512M"] --> A2["2. 預載 capture kernel<br/>kexec -p"] --> A3["3. kernel panic<br/>sysrq-c 或 Oops"]
  end
  subgraph second["第二個 kernel：只活在預留的 512MB 裡"]
    direction RL
    B1["4. capture kernel 開機<br/>nr_cpus=1 reset_devices"] --> B2["5. 擷取記憶體<br/>/proc/vmcore → makedumpfile"] --> B3["6. 存檔並重開機<br/>/var/crash/時間/dump.*"]
  end
  A3 -- "kexec 直接跳轉，不經 BIOS" --> B1
```

第 3 步跳到第 4 步不經過 BIOS 與 bootloader，所以舊 kernel 的記憶體內容完整保留，capture kernel 再透過 `/proc/vmcore` 把它當成一個 ELF 檔讀出來。

| 名詞 | 是什麼 |
| --- | --- |
| `crashkernel=` | 開機參數，替 capture kernel 預留記憶體 |
| kexec | 不經 BIOS、直接從一個 kernel 啟動另一個 kernel 的機制；`kexec -p` 是「panic 時才啟動」 |
| capture kernel | 第二個 kernel，只負責把記憶體存下來 |
| vmcore | 當機瞬間的記憶體映像 |
| makedumpfile | 壓縮並過濾 vmcore 的工具 |
| 除錯符號 vmlinux | 未壓縮、含 DWARF 資訊的 kernel，crash 靠它把位址翻成函式名與原始碼行號 |

## 為什麼用 QEMU 而不是 Docker

kdump 處理的是 kernel 本身當機，而 Docker 容器沒有自己的 kernel。容器只是 host kernel 上一組用 namespace 和 cgroup 隔離的行程，在容器裡跑 `uname -r` 看到的就是 host 的版本。

| kdump 需要的 | 在 Docker 裡 | 在 QEMU VM 裡 |
| --- | --- | --- |
| 開機參數 `crashkernel=` 預留記憶體 | 容器不會開機，只能改 host 的開機參數 | guest 有自己的 grub，照常設定 |
| `kexec -p` 載入第二個 kernel | 需要 `CAP_SYS_BOOT`，載入的也是 host 的 | guest 自己載入 |
| `echo c > /proc/sysrq-trigger` | 當掉整台 host，SSH 斷線 | 只當掉 VM |
| `insmod` 有 bug 的 module | 載入 host kernel，一樣當掉 host | 只當掉 VM |
| capture kernel 開機存 dump | 沒有這個階段 | serial log 可以看到全程 |

在遠端主機上用容器練 kdump，等於拿主機本身來練，主機一當機就連不回去了。QEMU 搭配 KVM 則給 guest 一個完整、真實的 kernel，當掉的只有 VM；而且只要使用者在 `kvm` 群組就能用，不需要 sudo。

Docker 唯一適合的是「分析」：`crash` 是一般的 user-space 程式，把 vmcore 和 vmlinux 掛進容器就能跑。產生 dump 一定要用 VM 或實體機。

## 環境需求

Host 只需要 KVM 和幾個常見工具：

```bash
ls -l /dev/kvm                 # 要存在
id | grep kvm                  # 自己要在 kvm 群組
which qemu-system-x86_64 qemu-img wget mkfs.vfat mcopy ssh python3
# 缺的話：sudo apt install qemu-system-x86 qemu-utils dosfstools mtools
```

我把下面所有步驟包成一支腳本 `kdump-lab.sh`（放在 [alanhc/kdump-lab](https://github.com/alanhc/kdump-lab)），子指令依序是 `prepare` → `start` → `wait` → `status` → `setup-debug` → `panic` → `oops-module` → `analyze`，每個子指令執行前都會把實際命令印出來。以下直接列出每一步實際跑的命令，不依賴腳本也能照做。所有 VM 檔案放在 `~/kdump-lab/`。

## 步驟一：建立 VM

先準備開機需要的三樣東西：磁碟、SSH key、cloud-init 設定碟。

```bash
mkdir -p ~/kdump-lab

# 1) 下載 Ubuntu 24.04 cloud image（約 600MB，只下載一次）
wget -O ~/kdump-lab/noble-base.img \
  https://cloud-images.ubuntu.com/noble/current/noble-server-cloudimg-amd64.img

# 2) overlay 磁碟：寫入只進 disk.qcow2，base image 不動，壞了刪掉重來
qemu-img create -f qcow2 -F qcow2 -b ~/kdump-lab/noble-base.img ~/kdump-lab/disk.qcow2 30G

# 3) 實驗專用 SSH key，不碰自己的 ~/.ssh
ssh-keygen -t ed25519 -N '' -f ~/kdump-lab/id_lab

# 4) 把 user-data / meta-data 打包成 NoCloud 設定碟：vfat、label 必須是 CIDATA
truncate -s 2M ~/kdump-lab/seed.img
mkfs.vfat -n CIDATA ~/kdump-lab/seed.img
mcopy -i ~/kdump-lab/seed.img ~/kdump-lab/user-data ~/kdump-lab/meta-data ::
```

cloud-init 開機時會自動找 label 為 CIDATA 的磁碟並套用設定。`user-data` 的重點如下（`users` 區段放 SSH 公鑰，這裡省略）：

```yaml
#cloud-config
package_update: true
package_upgrade: true        # 先升到最新 kernel，才找得到同版本的除錯符號
packages:
  - kdump-tools              # 自動在 grub 加上 crashkernel=，並在開機時載入 capture kernel
  - crash
  - makedumpfile
  - build-essential
write_files:
  - path: /etc/sysctl.d/90-kdump-lab.conf
    content: |
      kernel.panic_on_oops = 1
      kernel.sysrq = 1
runcmd:
  - [update-grub]
power_state:
  mode: reboot               # 重開機讓 crashkernel= 生效
```

`panic_on_oops = 1` 讓 Oops 直接升級成 panic，才會觸發 kdump；`sysrq = 1` 允許 `echo c > /proc/sysrq-trigger`。

接著在背景開機：

```bash
qemu-system-x86_64 \
  -name kdump-lab \
  -machine q35,accel=kvm -cpu host \
  -m 4096 -smp 4 \
  -drive file=$HOME/kdump-lab/disk.qcow2,if=virtio,format=qcow2 \
  -drive file=$HOME/kdump-lab/seed.img,if=virtio,format=raw,readonly=on \
  -netdev user,id=n0,hostfwd=tcp:127.0.0.1:2222-:22 \
  -device virtio-net-pci,netdev=n0 \
  -display none \
  -serial file:$HOME/kdump-lab/console.log \
  -monitor unix:$HOME/kdump-lab/monitor.sock,server,nowait \
  -pidfile $HOME/kdump-lab/qemu.pid -daemonize
```

| 參數 | 意義 |
| --- | --- |
| `-machine q35,accel=kvm -cpu host` | 用 KVM 硬體加速 |
| `-m 4096 -smp 4` | 4GB RAM、4 vCPU；crashkernel 會從中預留 512MB |
| `-netdev user,hostfwd=...` | 使用者模式網路不需要 root；host 的 2222 埠轉到 guest 的 22，只綁 localhost |
| `-display none` | 遠端主機沒有螢幕 |
| `-serial file:...` | guest 的 ttyS0 寫進檔案，panic 與 kdump 的過程都會留在這裡 |
| `-monitor unix:...` | QEMU 控制台，關機時用它送 `system_powerdown` |
| `-daemonize` | 丟到背景，SSH 斷線也不會停 |

第一次開機 cloud-init 會升級套件、裝 kdump-tools、再重開機，約 3–10 分鐘。等 SSH 連得上、`cloud-init status --wait` 結束、而且 `/proc/cmdline` 裡出現 `crashkernel=` 就完成了。等待時可以 `tail -f ~/kdump-lab/console.log` 看開機過程。

```bash
ssh -i ~/kdump-lab/id_lab -p 2222 ubuntu@127.0.0.1 'cloud-init status --wait; grep -o "crashkernel=[^ ]*" /proc/cmdline'
```

## 步驟二：確認 kdump 就緒

kdump 要四個條件都成立才算就緒。guest 裡的實際輸出：

```text
$ cat /proc/cmdline
BOOT_IMAGE=/vmlinuz-6.8.0-155-generic ... crashkernel=2G-4G:320M,4G-32G:512M,32G-64G:1024M,64G-128G:2048M,128G-:4096M

$ sudo grep -i "crash kernel" /proc/iomem
  5f000000-7effffff : Crash kernel

$ sudo dmesg | grep crashkernel
[    0.003208] crashkernel reserved: 0x000000005f000000 - 0x000000007f000000 (512 MB)

$ cat /sys/kernel/kexec_crash_loaded
1

$ sudo kdump-config show
current state:    ready to kdump
kexec command:
  /sbin/kexec -p --command-line="... reset_devices systemd.unit=kdump-tools-dump.service nr_cpus=1 irqpoll usbcore.nousb" --initrd=/var/lib/kdump/initrd.img /var/lib/kdump/vmlinuz
```

| 檢查項目 | 意義 |
| --- | --- |
| cmdline 有 `crashkernel=` | 預留大小依 RAM 而定，4GB 落在 `4G-32G:512M` 這一級 |
| `/proc/iomem` 有 `Crash kernel` | 實際被預留的實體位址範圍，正常 kernel 不會使用 |
| `kexec_crash_loaded` = 1 | 第二個 kernel 已經用 `kexec -p` 放進那塊記憶體 |
| `ready to kdump` | kdump-tools 的整體判定 |

kexec 命令裡 capture kernel 的開機參數值得細看：`nr_cpus=1` 只用一顆 CPU 省記憶體，`reset_devices` 要求驅動程式重置硬體，`systemd.unit=kdump-tools-dump.service` 讓它開機後只做「存 dump」這件事。capture kernel 只能活在那 512MB 裡，所以必須精簡。

## 步驟三：除錯符號 vmlinux 與新版 crash

crash 需要兩樣東西才能讀懂 vmcore：一個有除錯符號的 vmlinux，和一個認得這版 kernel 的 crash。

### 除錯符號

`/boot/vmlinuz` 是壓縮過、沒有符號的 kernel，crash 用不上。Ubuntu 把除錯符號放在 ddebs 套件庫：

```bash
sudo apt-get install -y ubuntu-dbgsym-keyring
echo "deb http://ddebs.ubuntu.com noble main restricted universe multiverse
deb http://ddebs.ubuntu.com noble-updates main restricted universe multiverse" \
  | sudo tee /etc/apt/sources.list.d/ddebs.list
sudo apt-get update
sudo apt-get install -y linux-image-unsigned-$(uname -r)-dbgsym
```

實測時 ddebs 鏡像最新只到 6.8.0-149，guest 跑的是 6.8.0-155，而且常回 503。Launchpad 一定有每個版本的 `.ddeb`，可以改走 Launchpad API：

```bash
PKG=linux-image-unsigned-$(uname -r)-dbgsym
API=https://api.launchpad.net/devel/ubuntu/+archive/primary
# 1) 查這個 binary 的發佈紀錄
curl "$API?ws.op=getPublishedBinaries&binary_name=$PKG&exact_match=true&status=Published&distro_arch_series=https://api.launchpad.net/devel/ubuntu/noble/amd64"
# 2) 用回傳的 self_link 取得檔案網址
curl "<self_link>?ws.op=binaryFileUrls"
# 3) 下載安裝（約 1.7GB）
wget -O /tmp/$PKG.ddeb "<網址>" && sudo dpkg -i /tmp/$PKG.ddeb
```

裝好後 vmlinux 在 `/usr/lib/debug/boot/vmlinux-6.8.0-155-generic`，約 399MB。

### 新版 crash

Ubuntu 24.04 附的 crash 8.0.4 在 sysrq 造成的 dump 上正常，但分析 Oops 造成的 dump 時，一跑 `bt` 就 segfault。從原始碼編 [crash](https://github.com/crash-utility/crash) 9.0.3 就沒有這個問題：

```bash
sudo apt-get install -y git bison flex texinfo g++ libncurses-dev zlib1g-dev \
     libgmp-dev libmpfr-dev liblzo2-dev libsnappy-dev libzstd-dev
git clone --depth 1 -b 9.0.3 https://github.com/crash-utility/crash.git ~/crash-src
cd ~/crash-src && make -j$(nproc) lzo snappy zstd   # 會自動下載並一起編 gdb 16.2
sudo install -m 755 crash /usr/local/bin/crash
sync
```

`/usr/local/bin` 在 PATH 裡排在 `/usr/bin` 前面，sudo 的 `secure_path` 也是，所以 `sudo crash` 會用到新版。缺 `libgmp-dev` 和 `libmpfr-dev` 時，gdb 的 configure 會失敗。

## 步驟四：第一次當機（sysrq-c）

讓 kernel 當機最簡單的方法，是寫 `c` 到 `/proc/sysrq-trigger`。透過 SSH 觸發時要讓 SSH 先返回，否則連線會卡住：

```bash
# 記下目前的 boot_id，之後用來確認真的重開機過
ssh ... cat /proc/sys/kernel/random/boot_id
# 用 nohup + sleep 1，讓 SSH 先正常返回再觸發
ssh ... 'sudo nohup sh -c "sleep 1; echo c > /proc/sysrq-trigger" >/dev/null 2>&1 &'
# 之後反覆重連，直到 boot_id 改變
```

整個過程都會留在 `console.log`。capture kernel 階段的關鍵幾行：

```text
kdump-tools[604]:  * running makedumpfile -F -c -d 31 /proc/vmcore | compress > /var/crash/202612200901/dump-incomplete
kdump-tools[626]: Excluding unnecessary pages        : [100.0 %]
kdump-tools[626]: Copying data                       : [100.0 %]
kdump-tools[626]: makedumpfile Completed.
kdump-tools[604]:  * kdump-tools: saved vmcore in /var/crash/202612200901
```

| makedumpfile 參數 | 意義 |
| --- | --- |
| `-c` | 每個 page 壓縮 |
| `-d 31` | 濾掉 zero、cache、user-space、free page，只留 kernel 記憶體 |
| `-F` | 以串流格式輸出到 stdout，再導進檔案 |

4GB 的 RAM 最後只存了約 89MB，所以之後 crash 會標示 `[PARTIAL DUMP]`。重開機後，每次當機各有一個目錄：

```text
$ ls -l /var/crash/202612200901/
-rw------- 1 root root    51543 dmesg.202612200901    # 當機前的 kernel log
-rw-r--r-- 1 root root 92890878 dump.202612200901     # vmcore 本體
```

這次當機的 backtrace 完整呈現了從 write syscall 走到 panic 的路徑：

```text
PANIC: "Kernel panic - not syncing: sysrq triggered crash"
PID: 6660  COMMAND: "sh"
 #2 panic
 #3 sysrq_handle_crash
 #4 __handle_sysrq
 #5 write_sysrq_trigger      ← 寫 /proc/sysrq-trigger
 #6 proc_reg_write
 #7 vfs_write
 #8 ksys_write
```

## 步驟五：自己寫一個會當機的 kernel module

真實世界的 kernel 當機，多半出在有 bug 的 driver。在 guest 建立一個載入時就解參考 NULL 的 module：

```c
// ~/oops/oops.c
#include <linux/module.h>
#include <linux/kernel.h>

struct lab_obj { int magic; };

static noinline void lab_do_bad_thing(struct lab_obj *p)
{
	pr_info("kdump-lab: about to dereference %px\n", p);
	p->magic = 0xdead;          /* 第 10 行：p == NULL，這行會 Oops */
}

static int __init lab_init(void)
{
	lab_do_bad_thing(NULL);
	return 0;
}

static void __exit lab_exit(void) { }

module_init(lab_init);
module_exit(lab_exit);
MODULE_LICENSE("GPL");
```

```makefile
# ~/oops/Makefile
obj-m += oops.o
KDIR ?= /lib/modules/$(shell uname -r)/build
all:
	$(MAKE) -C $(KDIR) M=$(PWD) modules
```

`noinline` 讓 `lab_do_bad_thing` 保持成獨立函式，backtrace 才看得到它。編譯需要對應的 headers（`sudo apt-get install linux-headers-$(uname -r)`）。編譯與載入：

```bash
cd ~/oops && make
sync                               # 一定要先 sync，原因見「實戰踩坑整理」
sudo insmod /home/ubuntu/oops/oops.ko
```

當機的連鎖反應是：寫入位址 0 引發 page fault，kernel 判定為 Oops；因為 `kernel.panic_on_oops = 1`，Oops 升級成 panic，接著觸發 kdump。沒設這個 sysctl 的話，kernel 只會殺掉 insmod 行程、繼續執行，不會產生 vmcore。

## 步驟六：用 crash 驗屍

五個指令就能從「有東西當了」追到「oops.c 第 10 行」。開啟最新的 dump：

```bash
sudo /usr/local/bin/crash /usr/lib/debug/boot/vmlinux-$(uname -r) /var/crash/202612201030/dump.202612201030
```

### 1. sys：總覽

```text
      KERNEL: /usr/lib/debug/boot/vmlinux-6.8.0-155-generic  [TAINTED]
    DUMPFILE: /var/crash/202612201030/dump.202612201030  [PARTIAL DUMP]
      UPTIME: 00:00:20
       PANIC: "Oops: 0002 [#1] PREEMPT SMP NOPTI" (check log for details)
         PID: 1783
     COMMAND: "insmod"
    CPU/NUMA:    0/0
```

| 欄位 | 讀法 |
| --- | --- |
| `[TAINTED]` | 載入了 out-of-tree（O）且沒簽章（E）的 module；回報 kernel bug 時維護者第一眼就看這個 |
| `[PARTIAL DUMP]` | makedumpfile `-d 31` 濾掉了非 kernel 的記憶體 |
| `Oops: 0002` | 不是直接 panic，而是 Oops 升級成 panic；0002 是 page fault error code，bit1=1 代表寫入、bit0=0 代表頁面不存在 |
| `COMMAND: insmod` | 當機時 CPU 0 上跑的是 insmod |

### 2. log：kernel 自己怎麼說

```text
crash> log | grep -A6 BUG:
BUG: kernel NULL pointer dereference, address: 0000000000000000
#PF: supervisor write access in kernel mode
#PF: error_code(0x0002) - not-present page
PGD 0 P4D 0
Oops: 0002 [#1] PREEMPT SMP NOPTI
CPU: 0 PID: 1783 Comm: insmod Kdump: loaded Tainted: G           OE      6.8.0-155-generic
```

`PGD 0` 表示查頁表第一層就是空的。位址 0 刻意不映射，就是為了讓 NULL 存取立刻出錯，而不是悄悄寫壞記憶體。

### 3. bt：怎麼走到這裡

```text
crash> bt
PID: 1783     TASK: ffff88e207270000  CPU/NUMA:    0/0    COMMAND: "insmod"
 #2 [ffffd0ff81507670] crash_kexec at ffffffffa3839354
 #3 [ffffd0ff81507680] oops_end at ffffffffa365c931
 #4 [ffffd0ff815076a8] page_fault_oops at ffffffffa36d8870
 #7 [ffffd0ff81507780] asm_exc_page_fault at ffffffffa4a00bc7
    [exception RIP: lab_do_bad_thing.constprop.0+23]
    RIP: ffffffffc07c4027  RSP: ffffd0ff81507830  RFLAGS: 00010246
    RAX: 0000000000000030  RBX: ffffffffc093f010  RCX: 0000000000000000
    RDX: 0000000000000000  RSI: 0000000000000000  RDI: 0000000000000000
    R15: ffffffffc07c6040  CS: 0010
 #8 [ffffd0ff81507838] _MODULE_INIT_TEXT_START_oops at ffffffffc093f01e [oops]
 #9 [ffffd0ff81507848] do_one_initcall at ffffffffa3602eeb
#11 [ffffd0ff815078e8] load_module at ffffffffa3801d88
#14 [ffffd0ff81507b28] __x64_sys_finit_module at ffffffffa38026d4
#17 [ffffd0ff81507f50] entry_SYSCALL_64_after_hwframe at ffffffffa4a00130
    RIP: 000070279bd2716d  RDI: 0000000000000003  ORIG_RAX: 0000000000000139  CS: 0033
```

（為了篇幅省略了部分 frame 與暫存器。）由下往上讀：insmod 呼叫 `finit_module` syscall，經 `load_module`、`do_one_initcall` 執行 module 的 init 函式，在 `lab_do_bad_thing` 觸發 page fault，最後 `oops_end` → `crash_kexec` 跳進 capture kernel。

### 4. 從暫存器找線索

| 暫存器 | 值 | 說明了什麼 |
| --- | --- | --- |
| exception `RIP` | `lab_do_bad_thing.constprop.0+23` | 出錯的那條指令 |
| exception `RDI` | `0` | x86-64 第 1 個參數放 RDI，所以 `p` 是 NULL |
| exception `RAX` | `0x30` | 前一行 `pr_info()` 的回傳值：印了 48 個字元，代表 printk 跑完了 |
| exception `R15` | `ffffffffc07c6040` | 這個 module 的 `struct module` 位址 |
| exception `CS` | `0010` | kernel code segment（ring 0） |
| 最下方 `ORIG_RAX` | `0x139` = 313 | x86-64 的 `finit_module` syscall 編號 |
| 最下方 `RDI` | `3` | syscall 第 1 個參數：開啟 oops.ko 的 fd |
| 最下方 `CS` | `0033` | user code segment（ring 3），這組是進 kernel 前的 user-space 狀態 |

### 5. mod + dis -l：對到原始碼

```text
crash> mod -s oops /home/ubuntu/oops/oops.ko
     MODULE       NAME     TEXT_BASE         SIZE  OBJECT FILE
ffffffffc07c6040  oops  ffffffffc07c4000    12288  /home/ubuntu/oops/oops.ko

crash> dis -l lab_do_bad_thing.constprop.0 12
/home/ubuntu/oops/oops.c: 9
0xffffffffc07c4022 <lab_do_bad_thing.constprop.0+18>:   call   0xffffffffa37b8d80 <_printk>
/home/ubuntu/oops/oops.c: 10
0xffffffffc07c4027 <lab_do_bad_thing.constprop.0+23>:   movl   $0xdead,0x0
/home/ubuntu/oops/oops.c: 11
0xffffffffc07c4032 <lab_do_bad_thing.constprop.0+34>:   pop    %rbp
```

`mod` 印出的 `ffffffffc07c6040` 跟 R15 一致。`+23` 正是 exception RIP，對到 `oops.c` 第 10 行 `p->magic = 0xdead;`。GCC 知道 `p` 一定是 NULL，直接把它編成「寫入絕對位址 0」，函式名的 `.constprop.0` 就是這個 constant propagation 最佳化產生的副本。`dis -l` 不加數量時這個版本只印一行，所以要指定 `12`。

| crash 常用指令 | 用途 |
| --- | --- |
| `sys` | 總覽與 panic 原因 |
| `log` | 當機前的 dmesg |
| `bt` / `bt -a` / `bt -f` | 當機 task / 所有 CPU / 含 stack 內容的 backtrace |
| `ps` | 所有行程，`>` 標示當時正在 CPU 上的 |
| `mod -s <名> <.ko>` | 載入 module 的除錯資訊 |
| `dis -l <函式> <數量>` | 反組譯並標出原始碼行號 |
| `sym <位址>` | 位址翻成符號 |
| `struct <型別> <位址>` | 依型別印出記憶體 |
| `files <pid>` / `task <pid>` | 某行程開的檔案 / task_struct |

## 實戰踩坑整理

這些坑都是實際跑的時候碰到的。其中三個來自同一個原因：當機時 page cache 裡還沒寫回磁碟的資料會直接消失。

| 症狀 | 原因 | 解法 |
| --- | --- | --- |
| `apt` 找不到 `linux-image-unsigned-6.8.0-155-generic-dbgsym` | ddebs.ubuntu.com 落後最新 kernel 好幾版，也常回 503 | 改從 Launchpad API 取得 `.ddeb` 下載 |
| crash 跑 `bt` 時 Segmentation fault | Ubuntu 24.04 的 crash 8.0.4 對 6.8 kernel 的 Oops dump 支援不完整 | 編 crash 9.0.3 裝到 `/usr/local/bin` |
| 重開機後 `oops.ko` 不見了，`mod -s` 讀不到 | 剛編好的檔案還在 page cache，ext4 延遲寫入 | `insmod` 前先 `sync` |
| 重編 crash 時 `breakpoint.o: file too short` | 編譯到一半 VM 重開，`.o` 檔被截斷 | 清乾淨重編；guest 裡有 `make`/`apt-get` 在跑時不要觸發當機 |
| module 編譯錯誤 `previous declaration of 'oops_exit'` | kernel 在 `include/linux/panic.h` 已有 `oops_init` / `oops_exit` | 改名為 `lab_init` / `lab_exit` |
| `sudo sh -c "insmod ~/oops/oops.ko"` 沒反應 | `~` 在 root 的 shell 展開成 `/root` | 改用 `$HOME`，由外層 shell 先展開 |
| 以為當機重開完了，其實根本沒當機 | 觸發失敗時 SSH 一直連得上 | 觸發前後比對 `/proc/sys/kernel/random/boot_id` |

還有一個容易忽略的坑：重新產生 cloud-init 設定碟時若換了新的 instance-id，cloud-init 會以為是新機器，下次開機重跑全部設定並自動重開機，會打斷手上的工作。重建設定碟時要沿用原本的 instance-id。

## 延伸練習

整條流程就是：預留記憶體 → 預先載入第二個 kernel → 當機時跳過去 → 存下舊 kernel 的記憶體 → 用除錯符號解讀。分析的核心是三件事：用 `bt` 找出是誰、在哪個函式出事，用暫存器推出當時的參數，再用 `dis -l` 對回原始碼。

接下來可以在同一套環境練習：

1. **觀察 module 狀態**：`struct module.name,state ffffffffc07c6040`。init 當掉的 module 會停在 `MODULE_STATE_COMING`，永遠進不到 `LIVE`。
2. **讀 stack 原始內容**：`bt -f` 或 `rd -s ffffd0ff81507830 8`，看返回位址怎麼排在 stack 上。
3. **crashkernel 太小會怎樣**：把 guest 的 `/etc/default/grub.d/kdump-tools.cfg` 改成 `crashkernel=128M`，`update-grub` 後重開再 panic，看 capture kernel 會不會 OOM。
4. **比較 dump level**：在 `/etc/default/kdump-tools` 設 `MAKEDUMP_ARGS="-c -d 0"`（不過濾），比較 dump 大小。
5. **soft lockup**：寫一個在 spinlock 裡死迴圈的 module，搭配 `kernel.softlockup_panic=1`，用 `bt -a` 看每顆 CPU。
6. **use-after-free**：`kfree` 後再寫入，開機參數加 `slub_debug=FZP`，用 `kmem -s` 觀察 slab。

## 參考資料

1. [Documentation for Kdump — The kexec-based Crash Dumping Solution](https://docs.kernel.org/admin-guide/kdump/kdump.html)
2. [crash-utility/crash](https://github.com/crash-utility/crash)
3. [Ubuntu：Debug symbol packages](https://ubuntu.com/server/docs/debug-symbol-packages)
