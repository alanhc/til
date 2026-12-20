# systemd

systemd 是現代多數 Linux 發行版（Ubuntu、Debian、Fedora、Arch）的 **init system**。kernel 開完機後執行的第一支 user space 程式就是它，所以它的 PID 是 1。它負責拉起並管理所有服務、掛載點、裝置、socket、定時任務，也一併處理 log（journald）、網路（networkd）、時間同步（timesyncd）等周邊工作。

OpenBMC 上的用法（`Type=dbus`、電源狀態機 target）另見 [BMC/systemd](../BMC/systemd.md)；開機流程中 systemd 位在哪一段，見 [x86 Linux Boot Flow](../booting/x86_linux_boot_flow.md)。

## 為什麼取代 SysV init

SysV init 用 `/etc/init.d/` 底下的 shell script，依 runlevel 編號**一支一支照順序**跑。問題是：

- **循序執行**：前一支沒跑完，後面全部等，開機慢。
- **相依關係靠檔名排序**（`S20foo`、`S30bar`）表達，容易排錯也看不出原因。
- **不追蹤 process**：daemon fork 兩次脫離後，init 就不知道它還在不在、掛了也不會重啟。

systemd 的作法是：

- **宣告式 unit 檔**取代 script：只寫「要跑什麼、依賴誰」，怎麼跑交給 systemd。
- **平行啟動**：根據相依關係算出哪些 unit 可以同時起。
- **用 cgroup 追蹤每個服務**的所有子 process，stop 時一個都不漏，掛掉可自動重啟。
- **socket activation**：先由 systemd 開好 socket，有連線才拉起服務，服務之間的啟動順序也因此可以放鬆。

## Unit：systemd 管理的基本單位

| 型別 | 用途 |
|---|---|
| `.service` | 一支服務（daemon 或一次性工作），最常見 |
| `.target` | 一組 unit 的集合，表示「系統到達某個階段」，是 runlevel 的一般化 |
| `.socket` | socket activation，有連線才拉起對應 service |
| `.timer` | 定時觸發，取代 cron |
| `.mount` / `.automount` | 掛載點（`/etc/fstab` 也會被轉成 `.mount`） |
| `.device` | udev 偵測到的裝置 |
| `.path` | 監看檔案路徑，有變動就觸發 |
| `.slice` / `.scope` | cgroup 資源分組 |

### 一個 service 長什麼樣

```ini
[Unit]
Description=My demo daemon
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
ExecStart=/usr/local/bin/demo --port 8080
Restart=on-failure
User=demo

[Install]
WantedBy=multi-user.target
```

- `[Unit]`：描述與相依關係。
- `[Service]`：怎麼跑。`Type=simple` 是前景程式；`oneshot` 跑完就結束；`notify` 要等程式主動回報 ready；`forking` 給傳統會自己 fork 到背景的 daemon。
- `[Install]`：`systemctl enable` 時要掛到哪個 target 底下。

### 相依與順序是兩件事

這是最常搞混的地方：

- **`Wants=` / `Requires=` 決定「要不要一起拉起來」**。`Wants` 是弱依賴（對方失敗不影響自己），`Requires` 是強依賴（對方失敗自己也不啟動）。
- **`After=` / `Before=` 只決定「誰先誰後」**，本身不會把對方拉起來。

只寫 `After=foo.service` 而沒有 `Wants=`，foo 沒被別人拉起的話就不會啟動；只寫 `Wants=` 而沒有 `After=`，兩者會**平行**啟動。要「先起 foo 再起我」，兩個都要寫。

### Target 與開機目標

target 本身不跑任何程式，只是同步點。開機時 systemd 會一路拉起 `default.target`（通常是 `graphical.target` 或 `multi-user.target`）以及它依賴的一切：

```text
local-fs.target ─┐
swap.target ─────┼─> sysinit.target ─> basic.target ─> multi-user.target ─> graphical.target
cryptsetup.target┘
```

```bash
systemctl get-default                       # 目前的預設目標
systemctl set-default multi-user.target     # 改成開機進文字模式
systemctl isolate rescue.target             # 立即切到救援模式
```

## unit 檔放在哪

同名 unit 依優先序覆寫，**越上面優先權越高**：

| 路徑 | 用途 |
|---|---|
| `/etc/systemd/system/` | 管理者自訂／覆寫 |
| `/run/systemd/system/` | 執行期產生，重開就消失 |
| `/usr/lib/systemd/system/` | 套件安裝的原始 unit，不要直接改 |
| `~/.config/systemd/user/` | user unit（`systemctl --user`） |

- **`enable` 其實就是建 symlink**：依 `WantedBy=` 在 `/etc/systemd/system/multi-user.target.wants/` 放一個指向原始 unit 的連結。
- **只改幾個欄位用 drop-in**：`systemctl edit foo.service` 會建 `/etc/systemd/system/foo.service.d/override.conf`，不必整份複製。
- 手動改 unit 檔後要 `systemctl daemon-reload`。

## 常用 systemctl

```bash
systemctl status  nginx          # 狀態 + 最近幾行 log（最常用）
systemctl start   nginx
systemctl stop    nginx
systemctl restart nginx
systemctl enable --now nginx     # 設定開機啟動並立刻啟動
systemctl disable nginx
systemctl mask    nginx          # 徹底禁用，連手動 start 都擋

systemctl list-units --type=service
systemctl list-units --failed    # 找出啟動失敗的 unit
systemctl cat  nginx             # 實際生效的內容（含 drop-in）
systemctl list-dependencies multi-user.target
```

## Journal（日誌）

systemd 用 `journald` 收集 kernel log、各服務的 stdout/stderr 與 syslog 訊息，存成**二進位格式**，所以要用 `journalctl` 讀：

```bash
journalctl -u nginx              # 特定服務
journalctl -b                    # 本次開機
journalctl -b -1                 # 上一次開機（查當機原因）
journalctl -f                    # 即時追蹤
journalctl -p err -b             # 本次開機的 error 以上
journalctl -k                    # 只看 kernel（等同 dmesg）
journalctl --since "10 min ago"
```

`journalctl -b -1` 要能用，journal 必須存在 `/var/log/journal/`（`Storage=persistent`）；有些系統預設只存在 `/run/log/journal/`，重開就沒了。

## 開機分析：systemd-analyze

開機慢的時候，`systemd-analyze` 能告訴你時間花在哪。

### 總時間

```bash
$ systemd-analyze
Startup finished in 3.2s (firmware) + 1.1s (loader) + 2.4s (kernel) + 8.7s (userspace) = 15.4s
graphical.target reached after 8.5s in userspace.
```

拆成四段：

- **firmware**：UEFI/BIOS 自己花的時間。
- **loader**：bootloader（GRUB、systemd-boot）。
- **kernel**：kernel 初始化加上 initrd。
- **userspace**：systemd 接手後，到所有 job 跑完為止。

firmware 和 loader 兩段只有在 UEFI 搭配支援 Boot Loader Interface 的 bootloader 時才量得到，否則不會顯示。

### blame：誰花最久

```bash
$ systemd-analyze blame
 5.912s NetworkManager-wait-online.service
 2.104s apt-daily.service
 1.337s docker.service
   ...
```

列出每個 unit 從開始啟動到啟動完成的時間。**但它不代表那個 unit 拖慢了開機**：因為是平行啟動，一個跑 30 秒的服務如果沒人在等它，對開機時間的影響是零。

### critical-chain：真正卡住的路徑

```bash
$ systemd-analyze critical-chain
graphical.target @8.5s
└─multi-user.target @8.5s
  └─docker.service @7.1s +1.3s
    └─network-online.target @7.0s
      └─NetworkManager-wait-online.service @1.1s +5.9s
        └─NetworkManager.service @0.9s +0.2s
          └─basic.target @0.8s
```

`@` 是 unit 進入 active 的時間點，`+` 是它自己花的時間。這條鏈才是開機時間的瓶頸。上例中 `docker.service` 要等 `network-online.target`，`network-online.target` 又要等 `NetworkManager-wait-online`，所以真正該處理的是「誰在等網路」，而不是 blame 最上面那一行。

### plot：把整個開機畫成 SVG

```bash
systemd-analyze plot > bootup.svg
```

輸出是一張時間軸圖（像 Gantt chart），用瀏覽器開最快（Firefox、Chrome 都可以；圖檔通常很寬，用圖片檢視器開會很慢）：

```bash
xdg-open bootup.svg              # 或直接拖進瀏覽器
```

圖的讀法：

- **最上面兩行文字**：作業系統、hostname、kernel 版本，以及和 `systemd-analyze` 相同的總時間。
- **最上方的灰色長條**：firmware、loader、kernel、initrd、userspace 各階段。
- **橫軸是時間**（秒），**每一列是一個 unit**，依開始時間由上往下排。
- **顏色**（圖最下方有圖例）：
  - **紅色（Activating）**：正在啟動中，**這段越長代表它啟動越慢**。
  - **淺粉紅（Active）**：已啟動完成、持續運作中。
  - **深棕（Deactivating）**：正在停止。
  - **藍色（Generators / Loading unit files）**、**綠色（Setting up security module）**：systemd 自己的初始化。

下面是一台全新 Ubuntu 24.04 minimal cloud image（QEMU/KVM，第二次開機）實際產生的圖（[開新分頁看原尺寸](../assets/systemd/bootup.svg)）：

![systemd-analyze plot：Ubuntu 24.04 cloud image 開機時間軸](../assets/systemd/bootup.svg)

同一次開機的文字輸出：

```text
$ systemd-analyze
Startup finished in 558ms (kernel) + 13.812s (userspace) = 14.371s
graphical.target reached after 13.643s in userspace.

$ systemd-analyze blame | head -3
10.682s cloud-init.service
 1.128s systemd-networkd-wait-online.service
  862ms cloud-init-local.service

$ systemd-analyze critical-chain
graphical.target @13.643s
└─multi-user.target @13.643s
  └─snapd.seeded.service @13.429s +211ms
    └─basic.target @13.419s
      └─sockets.target @13.419s
        └─snapd.socket @13.414s +4ms
          └─sysinit.target @13.400s
            └─cloud-init.service @2.716s +10.682s
              └─systemd-networkd-wait-online.service @1.583s +1.128s
                └─systemd-networkd.service @1.543s +23ms
                  └─network-pre.target @1.530s
                    └─cloud-init-local.service @666ms +862ms
                      └─systemd-remount-fs.service @594ms +61ms
                        └─...
```

對照著看：

- 圖上 `cloud-init.service` 那一列有一條約 10 秒的**紅色長條**，而它下方幾乎所有 unit 都要到 13 秒附近才開始，中間是一大片空白。
- critical-chain 說明了原因：`cloud-init.service` 被排在 `sysinit.target` 之前，**整個 `basic.target` 以後的開機都在等它**。這裡 blame 第一名剛好也在關鍵路徑上。
- 圖頂端沒有 firmware／loader 段，因為這台用 GRUB，沒有回報 Boot Loader Interface 的時間。
- 如果這台機器不需要 cloud-init（例如已經設定好的 VM），停用它就能省下大約 10 秒。

看圖時通常找兩件事：

1. **很長的紅色段**：服務本身啟動慢（例如在等 timeout）。
2. **大片空白後才開始的 unit**：它在等別人，往前找它依賴的那個 unit。這時再用 `critical-chain <unit>` 確認。

`plot` 的價值在於一眼看出「平行度」：blame 和 critical-chain 都是文字，plot 才看得出哪些 unit 是同時跑的、哪裡出現了一條長長的循序鏈。

:::caution 分享前先檢查
SVG 裡有 hostname、kernel 版本與每個 unit 的名稱（包括自己裝的服務、docker 掛載點），貼到公開地方前要先看過。
:::

### 其他實用子指令

```bash
systemd-analyze critical-chain docker.service   # 只看某個 unit 的關鍵路徑
systemd-analyze dot | dot -Tsvg > deps.svg      # 相依關係圖（需 graphviz）
systemd-analyze verify foo.service              # 檢查 unit 檔語法
systemd-analyze security nginx.service          # 評估服務的沙箱強度
```

### 常見的開機加速手段

- `NetworkManager-wait-online` / `systemd-networkd-wait-online` 很常出現在 critical chain 上。真的不需要「等網路好」的服務，就不要依賴 `network-online.target`。
- 用不到的服務 `disable` 或 `mask`。
- `apt-daily`、`fstrim` 這類由 timer 觸發的工作會出現在 blame 裡，但通常不在關鍵路徑上，不必動。
- 改完之後重開，再跑一次 `systemd-analyze` 和 `critical-chain` 確認真的有改善。

## 參考

- systemd(1)：https://www.freedesktop.org/software/systemd/man/latest/systemd.html
- systemd.unit(5)：https://www.freedesktop.org/software/systemd/man/latest/systemd.unit.html
- systemd-analyze(1)：https://www.freedesktop.org/software/systemd/man/latest/systemd-analyze.html
- bootup(7)：https://www.freedesktop.org/software/systemd/man/latest/bootup.html
