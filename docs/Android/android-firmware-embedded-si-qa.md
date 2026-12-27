---
title: "Android 韌體／Embedded／系統整合 Q&A：自我檢核題與除錯情境"
sidebar_label: "Android 韌體／Embedded／SI Q&A"
tags: [android, embedded, system-integration, qa, debugging, bootloader, selinux, gki]
---

# Android 韌體／Embedded／系統整合 Q&A：自我檢核題與除錯情境

這篇把 Android 韌體、Embedded 與系統整合（SI）三塊常被問到的問題整理成問答，寫法跟 [BMC 學習 Q&A](../BMC/bmc-qa.md) 一樣：前半是自我檢核題，後半是除錯情境，最後一節是需要判斷力、沒有標準答案的題目。每題都盡量寫出**為什麼**和**怎麼驗證**，細節連到這個知識庫裡對應的主題文章。

---

## 一、自我檢核題：Android 平台

### 開機流程

**Q：從按下電源到看到桌面，中間經過哪些階段？**
Boot ROM（不可改，是信任根）→ 第一階段 bootloader（初始化 DRAM）→ TF-A BL31（常駐 EL3 的 secure monitor）→ TEE（OP-TEE 或 SoC 自家的 TEE）→ BL33（LK、ABL 或 U-Boot：負責 A/B slot 選擇、AVB 驗證、fastboot）→ Linux kernel → first stage init（從 ramdisk 掛載分割區、載入早期 module）→ second stage init（解析 `init.rc`）→ Zygote → system_server → Launcher。
詳見 [Android Boot Flow](./boot-security/android_boot_flow.md)、[Bootloader](../booting/bootloader.md)。

**Q：為什麼 bootloader 要分好幾段？**
最早跑的程式碼只能用晶片內很小的 ROM 和 SRAM，DRAM 還沒初始化。所以第一段只做「把 DRAM 叫醒、載入下一段」，空間夠了才跑功能完整的 bootloader。詳見 [SPL 當 BL2：arm64 pre-relocation 的三個約束](../Embedded/spl-as-bl2-arm64-internals.md)。

**Q：arm64 的 bootloader 交棒給 kernel 時要準備什麼？**
`x0` 放 DTB 的實體位址，`x1`～`x3` 為 0，MMU 關閉、D-cache 關閉（或已清乾淨），CPU 在 EL2 或 EL1。這是 kernel 文件 `Documentation/arch/arm64/booting.rst` 規定的協定。詳見 [U-Boot：從 BL33 到 Starting kernel](../booting/u-boot.md)。

**Q：BL31 開機完成後還在做什麼？**
它常駐 EL3，處理 SMC 呼叫：Linux 的 CPU hotplug、suspend、reboot 都透過 PSCI 走到 BL31；切換 secure／normal world 也是它。詳見 [Trusted Firmware-A](../booting/tf-a.md)。

### Verified Boot

**Q：AVB 的信任鏈長什麼樣？`vbmeta` 扮演什麼角色？**
硬體信任根（eFuse 裡的公鑰雜湊）驗 bootloader，bootloader 再用內建或使用者設定的公鑰驗 `vbmeta`。`vbmeta` 記錄其他分割區的驗證資訊：小分割區（如 `boot`）用整塊 hash descriptor；大分割區（如 `system`）用 hashtree descriptor，開機後交給 dm-verity 在讀取時逐 block 驗證；也可以用 chain descriptor 把某個分割區交給另一把 key 簽。詳見 [AVB 深入解析](./boot-security/Android-Verified-Boot-AVB.md)。

**Q：GREEN／YELLOW／ORANGE／RED 各代表什麼？**
GREEN：鎖定、用內建 key 驗證通過；YELLOW：鎖定、用使用者自訂 key 驗證通過；ORANGE：已解鎖，不強制驗證；RED：驗證失敗。Keystore attestation 會把這個狀態帶出去，讓遠端判斷能不能信任這台裝置。

**Q：rollback index 防的是什麼？存在哪？**
防止刷回有已知漏洞的舊版映像。`vbmeta` 帶有 rollback index，bootloader 比對防竄改儲存（RPMB 或 eFuse）裡記錄的最小值，比它小就拒絕開機。代價是：值一旦往上推就回不去。

### Build 與分割區

**Q：`user`、`userdebug`、`eng` 差在哪？測效能該用哪個？**
關鍵是 `ro.secure` 和 `ro.debuggable` 兩個屬性：`eng` 是 0／1，開機即 root；`userdebug` 是 1／1，可以 `adb root`；`user` 是 1／0，無法提權。`eng` 關掉 dexpreopt 等最佳化，量到的數字不能代表出貨狀態，所以 QA 和效能測試用 `userdebug`。詳見 [三種 Build Variant](./android-build-variants.md)。

**Q：`boot`、`init_boot`、`vendor_boot` 各放什麼？**
GKI 架構下，`boot` 放 Google 發的通用 kernel；Android 13 起出廠的裝置，通用 ramdisk 移到 `init_boot`；`vendor_boot` 放 vendor ramdisk（含 first stage 要載入的 module）、DTB 和 vendor 的 cmdline。詳見 [GKI 與 Kleaf](./chip-vendor-series/02-gki-kleaf-kernel-build.md)。

**Q：`repo` 的 manifest 是做什麼的？怎麼釘住某個版本？**
manifest 是一份 XML，列出要抓哪些 git repo、放在哪個路徑、用哪個 revision。要重現某次 build，就把 `revision` 釘成 commit SHA（`repo manifest -r` 可以把目前狀態匯出成釘死版本的 manifest）。加自己的 repo 而不改上游 manifest，用 `local_manifests`。詳見 [AOSP codebase](./aosp_codebase.md)、[BSP 分支與 manifest 管理](./chip-vendor-series/16-bsp-branch-manifest-management.md)。

### Treble、GKI 與 HAL

**Q：Treble 切的是哪一刀？**
把 Android framework（`system`）和硬體相關實作（`vendor`）切開，中間用穩定的 vendor interface 溝通：HAL 介面、VINTF manifest 與 compatibility matrix、VNDK。目標是 framework 升級時 vendor 不必跟著重編。GSI 能在裝置上開機，就代表這條界線守住了。詳見 [Project Treble 移植開發者筆記](./project-treble-移植開發者筆記.md)。

**Q：GKI 解決什麼問題？KMI 是什麼？**
以前每家 SoC 都 fork 一份 kernel，碎片化讓安全更新很難推下去。GKI 把 core kernel 收成 Google 統一發布，SoC 相關的東西全部做成 vendor module；KMI（Kernel Module Interface）是 core kernel 承諾對 module 保持穩定的符號與資料結構，module 只能用 symbol list 裡的符號。詳見 [Android Kernel](./android-kernel.md)。

**Q：vendor module 需要改 core kernel 的行為時怎麼辦？**
不能直接 patch core kernel，要用 vendor hook：core kernel 在特定位置預留基於 tracepoint 的 hook，vendor module 註冊自己的處理函式。新 hook 要向上游申請。詳見 [Android Vendor Hook](./android-vendor-hook.md)。

**Q：寫一個新的 AIDL HAL，要準備哪幾樣東西？**
1. `aidl_interface`（stability 設成 `vintf`，版本要 freeze）
2. service 實作，向 servicemanager 註冊
3. `init.rc` 片段讓它開機啟動
4. VINTF manifest 片段宣告這個 HAL，否則 servicemanager 會拒絕註冊
5. sepolicy：domain、執行檔 label、service label、需要的 allow

漏掉任何一項，症狀都可能只是「service 起不來」。詳見 [HAL 開發：AIDL](./chip-vendor-series/08-hal-development-aidl.md)。

### SELinux

**Q：怎麼讀一行 `avc: denied`？**
看四個欄位：`scontext`（誰）、`tcontext`（對誰）、`tclass`（什麼類型的物件）、大括號裡的權限（想做什麼）。例如 `scontext=u:r:hal_foo_default:s0 tcontext=u:object_r:sysfs:s0 tclass=file { read }`：問題通常不是「缺一條 allow」，而是那個 sysfs 節點沒有被標成專屬的 type。詳見 [SELinux](./boot-security/selinux.md)。

**Q：`audit2allow` 吐出來的規則可以直接加嗎？**
不行。它只會照著 denial 開權限，常常開得太寬（例如讓 HAL 讀所有 `sysfs`），還可能撞到 `neverallow` 直接 build 失敗。正確做法是先修 label（`file_contexts`、`genfscon`），再寫最小權限的 allow。詳見 [SELinux／sepolicy 除錯](./chip-vendor-series/04-selinux-sepolicy-debugging.md)。

**Q：可以先 `setenforce 0` 或把 domain 設成 permissive 嗎？**
除錯時可以，用來確認問題是不是 SELinux 造成的；但 `user` build 不允許 permissive domain，CTS 也會檢查，所以只能當診斷手段。

### OTA

**Q：A/B OTA 怎麼保證更新失敗還能開機？**
`update_engine` 把新版寫進目前沒在用的 slot，寫完才把下次開機切過去。新 slot 開機後由 `update_verifier` 確認沒問題，才標記為 successful；連續開不起來時，bootloader 會退回舊 slot。Virtual A/B 則用 snapshot 省下一半空間，開機完成後再 merge。詳見 [OTA 與簽章流程](./chip-vendor-series/05-ota-signing-flow.md)。

**Q：出貨前用 test key 簽的 build 為什麼是大問題？**
test key 是公開的，任何人都能簽出被裝置接受的映像或 OTA。量產前要換成自己的 release key，並確認 bootloader、`vbmeta`、APK 平台簽章、OTA 驗證這幾處都換掉了。

---

## 二、自我檢核題：Embedded

### 開機與記憶體配置

**Q：MCU 的 `.data` 和 `.bss` 為什麼要在 startup 處理？**
`.data` 是有初值的全域變數：初值存在 flash（LMA），執行時要在 RAM（VMA），所以 startup 要依照 linker script 給的符號（如 `_sidata`、`_sdata`、`_edata`）把它從 flash 複製到 RAM。`.bss` 是沒有初值的全域變數，不佔 flash 空間，只要把 RAM 那段清成 0。做完這兩件事才能呼叫 `main()`。詳見 [Linker script 符號與 startup](../Embedded/linker-script-symbols-startup.md)、[Linker script 基礎](../Embedded/linker-script-basics-memory-sections.md)。

**Q：怎麼看一個 ELF 各區佔了多少？**
`size` 看 text／data／bss 總量，`nm` 看每個符號落在哪一區，`readelf -S` 看 section 的位址與大小，`objdump -h` 看 LMA／VMA。詳見 [nm、size、readelf](../Embedded/c-sections-nm-size-readelf.md)。

### 中斷與並行

**Q：ISR 裡不該做哪些事？**
不要做耗時運算、不要呼叫不可重入的函式（如 `printf`、`malloc`）、不要等鎖或 sleep。ISR 只負責清中斷旗標、把資料放進 buffer、通知主程式，計算交給主程式或 bottom half。詳見 [ISR 的四個常見錯誤](../Embedded/isr-compute-area-pitfalls.md)。

**Q：`volatile` 能保證多執行緒安全嗎？**
不能。`volatile` 只阻止編譯器把讀寫最佳化掉，適合 MMIO register 和 ISR 共用旗標；它不保證 atomic，也不保證記憶體順序。跨執行緒同步要用 atomic、鎖或 memory barrier。

**Q：什麼是 priority inversion？怎麼解？**
低優先權的 task 拿著鎖，高優先權的 task 等這把鎖，中優先權的 task 卻一直搶走 CPU，結果高優先權的被卡住。解法是 priority inheritance：拿鎖的低優先權 task 暫時提升到等待者的優先權。詳見 [Priority Inversion](../perf/os_priority_inversion.md)。

**Q：mutex 和 semaphore 差在哪？中斷 context 能用哪種鎖？**
mutex 有擁有者，誰鎖誰解，可以搭配 priority inheritance；semaphore 是計數器，常用來在 ISR 和 task 之間發訊號。中斷 context 不能 sleep，所以 Linux 裡只能用 spinlock（搭配 `spin_lock_irqsave`），不能用 mutex。

### Driver 與硬體介面

**Q：Device tree 的 `compatible` 怎麼讓 driver 被 probe？**
kernel 解析 DT 時為每個 node 建立 device，driver 的 `of_match_table` 列出它支援的 `compatible` 字串，兩邊對上就呼叫 `probe()`。node 的 `status` 不是 `"okay"` 就不會被建立。板子之間的差異通常放在 DT overlay（`dtbo`）。詳見 [Device Tree](../Linux/device_tree.md)、[BBB platform driver 實作](../Embedded/bbb-platform-driver.md)。

**Q：DMA 和 cache 會出什麼問題？**
CPU 寫的資料可能還在 cache 裡，device 透過 DMA 讀到的是 DRAM 裡的舊資料；反過來，device 寫進 DRAM 後，CPU 可能讀到 cache 裡的舊資料。所以送給 device 前要 clean（flush），device 寫完後要 invalidate。Linux 的 `dma_map_single()`／`dma_unmap_single()` 會處理這些，自己繞過 DMA API 時最容易出事。詳見 [DMA-heap](./dma-heap-guide.md)。

**Q：I²C、SPI、UART 怎麼選？**
I²C 兩條線、open-drain 要外接 pull-up、用位址區分裝置，速度慢但省腳位，適合 sensor、PMIC、EEPROM；SPI 四條線、全雙工、用 CS 選裝置，速度快，適合 flash、顯示器；UART 非同步、點對點，最常拿來當 console。

---

## 三、除錯情境

**Q：裝置開不了機，第一步看什麼？**
先判斷卡在哪一段：有沒有 bootloader 的 UART log、有沒有 `Starting kernel`、kernel log 停在哪、有沒有進到 init、`adb` 有沒有出現、`sys.boot_completed` 有沒有變成 1。每一段能用的觀察工具不同：kernel 起來前只有 UART（或 JTAG）；`adb` 要等 `adbd` 起來才能用。詳見 [adb logcat vs UART](./adb-logcat-vs-uart.md)、[開機流程各階段的除錯手法](./chip-vendor-series/07-boot-flow-bootloader.md)。

**Q：裝置一直重開，但重開前的 log 都沒了？**
- 看 `ro.boot.bootreason` 或 `sys.boot.reason`，先分辨是 kernel panic、watchdog 還是使用者重開。
- 看 pstore：`/sys/fs/pstore/console-ramoops-0` 會保留上一次開機的 kernel log（需要 DT 裡設定 ramoops 保留的記憶體）。
- kernel panic 的話，有 ramdump 就用 `crash` 分析，沒有就從 Oops 的 PC 用 `addr2line` 或 `gdb` 對回原始碼行號。

詳見 [Ramdump 與穩定性除錯](./chip-vendor-series/12-ramdump-stability-debugging.md)、[讀懂 kernel Oops](../Linux/kernel_debugging.md)、[用 QEMU 學 kdump](../Linux/kdump-qemu-lab.md)。

**Q：userspace 的 native crash 和 ANR 去哪找？**
native crash 看 `/data/tombstones/`（有 backtrace 和 register），ANR 看 `/data/anr/`（各 thread 的 stack），`adb bugreport` 會把這些連同 logcat、dumpsys 一起打包。

**Q：driver 改完 push 上去，log 卻一模一樣？**
先確認 module 是從哪裡載入的。first stage init 從 `vendor_boot` ramdisk 載入的 module（storage、PMIC、clock、pinctrl 常在這裡），`adb remount` 後 push 到 `/vendor/lib/modules` 完全不會生效，只能重刷 `vendor_boot`。對照兩邊的 `modules.load` 就知道。詳見 [adb remount 深入解析](./android-remount-deep-dive.md)。

**Q：`adb remount` 之後 OTA 失敗？**
overlayfs 還在的時候，`update_engine` 會拒絕更新；scratch 分割區也會佔用 `super` 的空間。先 `adb enable-verity` 清掉 overlay，之後的 OTA 會是完整更新而不是增量更新。

**Q：新 HAL 的 service 起不來？**
依序檢查：
1. `logcat` 裡有沒有 init 啟動失敗的訊息（執行檔路徑、user／group）
2. 有沒有 `avc: denied`
3. servicemanager 有沒有說這個 instance 沒在 VINTF manifest 宣告
4. client 端拿的 instance 名稱跟 manifest 是否一致

最常見的是 3：介面寫好、service 也跑了，但 manifest 片段沒被裝進 image。

**Q：kernel module 載入失敗，說 `Unknown symbol`？**
GKI 下最常見的原因是用到了不在 KMI symbol list 裡的符號，或 module 和 GKI kernel 版本不合。先確認符號是不是被 export、有沒有在 vendor 的 symbol list 裡；要新增符號就得更新 symbol list 並向上游送。

**Q：xTS 有一項 fail，怎麼判斷是誰的問題？**
先在乾淨的參考 build（例如 GSI 或上一個通過的版本）上重跑，確認是不是這次才壞；再用 `--module`／`--test` 單獨重跑那一項，排除不穩定的 flaky test；最後看 fail 的是 framework、HAL 還是 kernel 行為，交給對應的人。詳見 [xTS 相容性測試](./chip-vendor-series/06-xts-compliance-testing.md)。

**Q：效能或耗電變差，從哪裡開始量？**
先量再調：Perfetto／systrace 看 CPU 排程、頻率、哪個 thread 在跑；ftrace 看 kernel 事件；PMU counter 看 cache miss 和 IPC。不要一開始就改 governor 參數，先確定瓶頸在 CPU、GPU、記憶體頻寬還是 thermal throttling。詳見 [效能與功耗調校](./chip-vendor-series/10-performance-power-tuning.md)、[PMU、ftrace、EMI](../perf/pmu-ftrace-emi.md)。

**Q：畫面掉幀，是 app 還是顯示 pipeline？**
用 `dumpsys SurfaceFlinger` 看每一層是 device composition（HWC 直接合成）還是 client composition（退回 GPU 合成）。大量退回 GPU 合成會吃掉 frame budget；再對照 Perfetto 上 VSYNC 和 app 送 buffer 的時間點。詳見 [SurfaceFlinger 合成與除錯](./surfaceflinger-composition-and-debugging.md)。

---

## 四、系統整合的判斷題

這一節沒有標準答案，練的是取捨。

**Q：修一個 bug，patch 該放在哪一層？**
優先順序大致是：上游（kernel、AOSP）＞ SoC 共用層 ＞ 產品／板級層。放得越低，越多產品受益，但審查越慢；放在板級最快，但每次升級都要重新 rebase。判斷依據是「這個問題只出現在這塊板子，還是所有用這顆 SoC 的產品都會遇到」。

**Q：每年 Android 大版本升級，最花時間的通常是什麼？**
通常不是 merge 本身，而是 bringup 後的行為差異：新的 sepolicy `neverallow`、HAL 版本要求、xTS 新增的測試、KMI 變動造成 module 要重新適配。升級前先盤點「哪些客製化可以改成上游已有的機制」，能降低之後每一年的成本。詳見 [每年 Android 升版](./chip-vendor-series/09-annual-android-upgrade.md)。

**Q：同一個問題，在 vendor 這邊修還是在 system 這邊修？**
Treble 之後，`system` 應該能直接換成 GSI。如果修法需要改 `system` 才能讓這個硬體正常工作，代表 vendor interface 沒守住，之後換 GSI 或升級就會壞。能在 vendor 側或 HAL 內解決的，就不要動 `system`。

**Q：audit2allow 說要加一條權限，但這條權限看起來很危險？**
先問「這個 process 為什麼需要碰這個東西」。很多時候答案是物件 label 錯了，或者應該改成透過 HAL／service 存取，而不是直接開權限。真的需要時，也要把範圍縮到專屬的 type。

**Q：問題只在量產機上出現，工程機上重現不了？**
先列出兩者的差異：build variant（`user` 和 `userdebug` 的最佳化與 log 等級不同）、SELinux 模式、fuse 狀態（secure boot 開或關）、AVB 狀態、出廠設定、韌體版本。很多「只在量產機出現」的問題，根源就在這些差異裡。

---

## 延伸閱讀

- 開機鏈全貌：[Bootloader](../booting/bootloader.md)、[Secure Boot 解析](../booting/Secure_Boot_解析.md)、[OP-TEE](../booting/optee.md)
- 兩家 SoC 的開機鏈對照：[高通與聯發科 Android 開機流程](./boot-security/qualcomm-vs-mediatek-android-boot-flow.md)
- Bring-up 方法論：[Bring-up 的三個層次](../Embedded/bringup-article.md)、[Bring-up 學習路線](../Embedded/bringup-learning-path.md)
- Build system：[Android build system](./chip-vendor-series/01-android-build-system-chip-vendor.md)、[Soong 與 vendor variant](./chip-vendor-series/03-soong-android-bp-vendor-vndk.md)
