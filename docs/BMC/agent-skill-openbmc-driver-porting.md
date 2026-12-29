---
title: "用 Agent Skill 自動 port OpenBMC driver：一個最小 driver 走過 Linux 6.6 → 6.12 → 6.18"
sidebar_label: "Agent Skill 自動 port driver"
tags: [openbmc, yocto, kernel, device-driver, device-tree, claude-code, agent-skills, porting]
---

# 用 Agent Skill 自動 port OpenBMC driver：一個最小 driver 走過 Linux 6.6 → 6.12 → 6.18

OpenBMC 每次進版，kernel、Yocto 和產品規格常常一起變，自己維護的 out-of-tree driver 就得跟著 port。這件事不難，但很瑣碎：查哪個 API 改名、改 DTS patch、重 build、開機確認數值對不對，每一版都要重來一次。

這篇用一個最小的 platform driver 實際走過三個 OpenBMC 版本，把 porting 流程寫成一個 Claude Code 的 agent skill，再讓 agent 在沒有人介入的情況下自己完成 v1 → v2 → v3。每一版都附上完整指令與 driver 原始碼，所有結果都在 QEMU 上開機驗證過。

---

## 一、實驗設計

### 進版時會變的三種東西

| 變動來源 | 例子 | 這個實驗怎麼模擬 |
|---|---|---|
| Kernel API | 函式被移除、callback 簽名改變 | 用真實的 OpenBMC commit，kernel 跟著從 6.6 升到 6.18 |
| 產品規格／Device tree | 屬性改名、新增必填屬性、kmsg 要印的數值改變 | 每一版附一份 `specs/<版本>.yaml` |
| Yocto | layer 相容的 series 改名、recipe 語法改變 | 跟著 OpenBMC commit 自然發生 |

### 三個版本

都是各 kernel 主線在 OpenBMC 上的最後一個 commit，machine 用 `evb-ast2600`，因為 QEMU 有對應的 `ast2600-evb`：

| 版本 | OpenBMC commit | Kernel | Yocto series |
|---|---|---|---|
| v1 | `a8aeb80556` | 6.6.106 | walnascar |
| v2 | `0d81f69fba` | 6.12.63 | walnascar |
| v3 | `ab101d8e06` | 6.18.38 | blacksail |

### 最小 driver 要撞到的 API 變動

v1 刻意用 6.6 時代的寫法，讓後面兩次進版都會碰到真實的 API 變動。以下都在三個 kernel 分支的 header 上確認過：

| 寫法 | 6.6 | 6.12 | 6.18 |
|---|---|---|---|
| `strlcpy()` | 有 | 移除（6.8） | 移除 |
| `platform_driver.remove` 回傳 `int` | 可以 | 改成 `void`（6.11） | `void` |
| `del_timer_sync()` | 有 | 有 | 移除（6.15） |
| `from_timer()` | 有 | 有 | 改名 `timer_container_of()`（6.16） |

### 每一版的規格

driver 在 probe 時從 DT 讀屬性並印一行，一秒後 timer 再印一次「取樣值」。每一版的規格改變 DT 和這兩行的數值：

| 版本 | DT 變動 | 預期 kmsg |
|---|---|---|
| v1 | `label = "evb-temp"`、`demo,scale = <100>` | `rev=1 label=evb-temp scale=100`、`evb-temp sample=4200` |
| v2 | `demo,scale` 改名為 `demo,gain`，值改成 250 | `rev=2 label=evb-temp gain=250`、`evb-temp sample=10500` |
| v3 | label 改成 `bmc-inlet`，新增必填的 `demo,offset = <7>` | `rev=3 label=bmc-inlet gain=250 offset=7`、`bmc-inlet sample=10507` |

v3 的規格檔長這樣，agent 拿到的輸入就只有這份檔案：

```yaml
# 進版規格：每一版 OpenBMC 對 agent-sensor 的要求
version: v3
openbmc_commit: ab101d8e06      # linux-aspeed dev-6.18 (6.18.38)
machine: evb-ast2600

driver:
  rev: 3

dt:                              # /agent-sensor node 的完整內容
  label: "bmc-inlet"             # label 改名
  demo,gain: 250
  demo,offset: 7                 # 新增屬性（必填）

expect_kmsg:
  - "rev=3 label=bmc-inlet gain=250 offset=7"
  - "bmc-inlet sample=10507"     # 42 * gain + offset
```

---

## 二、環境準備

Build host 是一台 28 核、62 GB 記憶體的 Ubuntu 24.04。三個版本各用一個 git worktree，共用 downloads 和 sstate。

```bash
# Yocto 需要但 Ubuntu 預設沒裝的兩個套件
sudo apt-get install -y chrpath lz4

# Ubuntu 24.04 的 AppArmor 預設禁止非特權 user namespace，BitBake 需要它
# （這是暫時設定，重開機會恢復）
sudo sysctl -w kernel.apparmor_restrict_unprivileged_userns=0

# OpenBMC 原始碼與三個版本的 worktree
git clone https://github.com/openbmc/openbmc ~/openbmc
mkdir -p ~/agent-port/cache/{downloads,sstate}
cd ~/openbmc
git worktree add --detach ~/agent-port/openbmc-v1 a8aeb80556
git worktree add --detach ~/agent-port/openbmc-v2 0d81f69fba
git worktree add --detach ~/agent-port/openbmc-v3 ab101d8e06
```

### Build host 的坑：pseudo 不認得 `openat2()`

v1 第一次 build 時，45 個 recipe 全部在 `do_package` 失敗：

```
got *at() syscall for unknown directory, fd 4
tar: ./usr/lib: Cannot mkdir: Bad address
```

Ubuntu 24.04 的 GNU tar 1.35 會呼叫 `openat2()`，而 v1／v2 這兩個 commit 用的 pseudo 1.9.0 要到 1.9.3 才支援它。v3 的 pseudo 已經是 1.9.8，兩版的 patch 清單一樣，所以在 `local.conf` 把 pseudo 釘到 1.9.8 就解決了。這段寫進了下面的 `obmc-env.sh`，偵測到舊版 pseudo 才會加。

### Layer 結構

```
meta-agentdemo/
├── conf/layer.conf
├── recipes-kernel/agent-sensor/
│   ├── agent-sensor.bb
│   └── files/{Makefile,agent-sensor.c}
├── recipes-kernel/linux/
│   ├── linux-aspeed_%.bbappend
│   └── files/{0001-...-add-agent-sensor.patch,agent-sensor.cfg}
├── recipes-phosphor/images/obmc-phosphor-image.bbappend
├── specs/{v1,v2,v3}.yaml
├── reports/                       # agent 每一版產生的報告與指令紀錄
└── .claude/skills/openbmc-driver-port/
    ├── SKILL.md
    ├── references/kernel-api-migrations.md
    └── scripts/{obmc-env.sh,prepare-worktree.sh,run.sh,boot-check.py}
```

---

## 三、v1：Linux 6.6 的基準版本

### Driver

```c
// SPDX-License-Identifier: GPL-2.0
/*
 * agent-sensor: minimal platform driver used to demo agent-assisted porting.
 * Written against Linux 6.6 APIs.
 */
#include <linux/module.h>
#include <linux/of.h>
#include <linux/platform_device.h>
#include <linux/string.h>
#include <linux/timer.h>

#define DRV_REV 1

struct agent_sensor {
	struct device *dev;
	struct timer_list timer;
	char label[16];
	u32 scale;
};

static void agent_sensor_sample(struct timer_list *t)
{
	struct agent_sensor *as = from_timer(as, t, timer);

	dev_info(as->dev, "%s sample=%u\n", as->label, 42 * as->scale);
}

static int agent_sensor_probe(struct platform_device *pdev)
{
	struct device_node *np = pdev->dev.of_node;
	const char *label = "unknown";
	struct agent_sensor *as;

	as = devm_kzalloc(&pdev->dev, sizeof(*as), GFP_KERNEL);
	if (!as)
		return -ENOMEM;

	as->dev = &pdev->dev;
	of_property_read_string(np, "label", &label);
	strlcpy(as->label, label, sizeof(as->label));
	if (of_property_read_u32(np, "demo,scale", &as->scale))
		return dev_err_probe(&pdev->dev, -EINVAL, "missing demo,scale\n");

	platform_set_drvdata(pdev, as);
	timer_setup(&as->timer, agent_sensor_sample, 0);
	mod_timer(&as->timer, jiffies + HZ);

	dev_info(&pdev->dev, "rev=%d label=%s scale=%u\n",
		 DRV_REV, as->label, as->scale);
	return 0;
}

static int agent_sensor_remove(struct platform_device *pdev)
{
	struct agent_sensor *as = platform_get_drvdata(pdev);

	del_timer_sync(&as->timer);
	return 0;
}

static const struct of_device_id agent_sensor_of_match[] = {
	{ .compatible = "demo,agent-sensor" },
	{ }
};
MODULE_DEVICE_TABLE(of, agent_sensor_of_match);

static struct platform_driver agent_sensor_driver = {
	.probe = agent_sensor_probe,
	.remove = agent_sensor_remove,
	.driver = {
		.name = "agent-sensor",
		.of_match_table = agent_sensor_of_match,
	},
};
module_platform_driver(agent_sensor_driver);

MODULE_DESCRIPTION("Minimal demo driver for agent-assisted porting");
MODULE_LICENSE("GPL");
```

### Recipe 與其他檔案

`agent-sensor.bb` 用 `module` class 編 out-of-tree module：

```bitbake
SUMMARY = "Minimal demo platform driver for agent-assisted porting"
LICENSE = "GPL-2.0-only"
LIC_FILES_CHKSUM = "file://${COMMON_LICENSE_DIR}/GPL-2.0-only;md5=801f80980d171dd6425610833a22dbe6"

inherit module

SRC_URI = " \
    file://Makefile \
    file://agent-sensor.c \
"

S = "${UNPACKDIR}"

RPROVIDES:${PN} += "kernel-module-agent-sensor"
KERNEL_MODULE_AUTOLOAD += "agent-sensor"
```

`Makefile`：

```makefile
obj-m := agent-sensor.o

SRC := $(shell pwd)

all:
	$(MAKE) -C $(KERNEL_SRC) M=$(SRC) modules

modules_install:
	$(MAKE) -C $(KERNEL_SRC) M=$(SRC) modules_install

clean:
	rm -f *.o *~ core .depend .*.cmd *.ko *.mod.c *.mod
	rm -f Module.markers Module.symvers modules.order
	rm -rf .tmp_versions Modules.symvers
```

`obmc-phosphor-image.bbappend` 把 module 裝進 image：

```bitbake
IMAGE_INSTALL:append = " agent-sensor"
```

DT node 用 kernel patch 加進 `aspeed-ast2600-evb.dts`。三個 kernel 分支在 root node 開頭的內容都一樣，所以 node 插在 `compatible` 和 `aliases` 之間，patch 在三版都套得上：

```diff
From: agent-port demo <demo@example.com>
Subject: [PATCH] ARM: dts: aspeed: ast2600-evb: add agent-sensor node

---
 arch/arm/boot/dts/aspeed/aspeed-ast2600-evb.dts | 6 ++++++
 1 file changed, 6 insertions(+)

diff --git a/arch/arm/boot/dts/aspeed/aspeed-ast2600-evb.dts b/arch/arm/boot/dts/aspeed/aspeed-ast2600-evb.dts
--- a/arch/arm/boot/dts/aspeed/aspeed-ast2600-evb.dts
+++ b/arch/arm/boot/dts/aspeed/aspeed-ast2600-evb.dts
@@ -10,6 +10,12 @@
 	model = "AST2600 EVB";
 	compatible = "aspeed,ast2600-evb", "aspeed,ast2600";
 
+	agent-sensor {
+		compatible = "demo,agent-sensor";
+		label = "evb-temp";
+		demo,scale = <100>;
+	};
+
 	aliases {
 		serial4 = &uart5;
 	};
```

### 我寫的 v1 其實 build 不起來

上面是我手寫的 v1。它的 image build 失敗，而且就算 build 過了，開機也不會載入 driver。這三個問題不是我找到的，是 agent 在 port v2 時發現的（見第五節）：

1. DTS patch 缺 `Upstream-Status` 標頭，Yocto 的 `patch-status` QA 直接讓 `do_patch` 失敗。
2. aspeed-g6 的 defconfig 沒開 `CONFIG_MODULES`，out-of-tree module 完全無法編譯。
3. `KERNEL_MODULE_AUTOLOAD` 在 OpenBMC 上沒有作用：OpenBMC 的 systemd 編譯時沒有 kmod，所以沒有 `systemd-modules-load.service` 去讀 `modules-load.d`。

所以 v1 的驗證是用 **v1.1** 做的：從 v1 補上這三個修正，driver 原始碼完全不動。這三個修正的內容就是 v2 的 agent 加的那幾個檔案（`agent-sensor.cfg`、bbappend、recipe 裡的 `modprobe@` symlink），完整內容見第五節。

### v1.1 的指令與結果

```bash
S=~/agent-port/meta-agentdemo/.claude/skills/openbmc-driver-port/scripts
$S/run.sh v1 'bitbake obmc-phosphor-image'
$S/run.sh v1 '$SKILL_SCRIPTS/boot-check.py $BUILDDIR/tmp/deploy/images/evb-ast2600/obmc-phosphor-image-evb-ast2600.static.mtd $LAYER/reports/v1-boot.log "rev=1 label=evb-temp scale=100" "evb-temp sample=4200"'
```

```
[   11.851177] systemd[1]: Starting Load Kernel Module agent-sensor...
[   12.145670] agent-sensor agent-sensor: rev=1 label=evb-temp scale=100
[   13.198705] agent-sensor agent-sensor: evb-temp sample=4200
OK   rev=1 label=evb-temp scale=100
OK   evb-temp sample=4200
```

---

## 四、Skill 設計

### SKILL.md 全文

````markdown
---
name: openbmc-driver-port
description: 把 meta-agentdemo 的 agent-sensor driver、DTS patch 與 layer 設定 port 到新版 OpenBMC（新 kernel、新 Yocto series），並在 QEMU 開機驗證 dmesg。使用時機：拿到新的 specs/<version>.yaml，或使用者說「進版」「port 到 vN」。
---

# OpenBMC driver 進版 porting

輸入：一份 `specs/<version>.yaml`（目標 OpenBMC commit、driver rev、DT node 內容、預期 kmsg）。
輸出：layer 已改好並 commit、QEMU 驗證通過、`reports/<version>.md` 報告。

所有路徑相對於 layer 根目錄（`meta-agentdemo/`）。`S=.claude/skills/openbmc-driver-port/scripts`。

## 規則

- **所有 bitbake／驗證指令都透過 `$S/run.sh <version> '<指令>'` 執行**，它會記到 `reports/<version>.cmdlog`，報告的指令清單從這裡產生。讀檔、grep、編輯不用經過它。
- 只改 `meta-agentdemo/` 裡的檔案。不要改 OpenBMC worktree、不要改 kernel 原始碼。
- bitbake 常常超過 10 分鐘。**一律用 Bash 工具的背景執行（`run_in_background`）跑 `run.sh`**，等完成通知再看結果；不要用前景執行等到 timeout。等待期間可以先讀 kernel 原始碼、準備下一步的修改。
- 同一個版本同時只能有一個 bitbake 在跑（BitBake 會鎖住 build 目錄）。前一個還沒結束就不要再開新的。
- 編譯錯誤一次只修一類，修完就重編，不要一次猜很多改法。
- 不要為了讓 build 過而關掉 warning、加 `-Wno-*`、或用 `#if LINUX_VERSION_CODE` 讓舊寫法繼續存在。目標是乾淨地改成新 kernel 的寫法。

## 步驟

### 1. 讀規格、比對差異

讀 `specs/<version>.yaml`，再讀目前 layer 對應的上一版 spec（`git describe --tags --abbrev=0` 取得目前版本），列出：
- driver rev 的變化
- DT 屬性的新增、刪除、改名、改值
- 預期 kmsg 的變化

### 2. 準備 worktree，取得版本資訊

```bash
$S/prepare-worktree.sh specs/<version>.yaml
```

記下輸出的 `linux_version` 和 `yocto_series`。

### 3. Layer 相容性

若 `yocto_series` 不在 `conf/layer.conf` 的 `LAYERSERIES_COMPAT_agentdemo` 裡，改成新的 series。
接著檢查 recipe 語法是否還被新版 Yocto 接受：

```bash
$S/run.sh <version> 'bitbake -p'
```

有 parse error 就依錯誤訊息改 recipe（例如變數改名），直到 parse 通過。

### 4. 更新 DTS patch

依 spec 的 `dt:` 改寫 `recipes-kernel/linux/files/0001-*.patch` 裡的 `agent-sensor` node，**同時更新 hunk header 的行數**（`@@ -a,b +c,d @@` 的 `d`）與 diffstat。然後確認 patch 套得上新 kernel：

```bash
$S/run.sh <version> 'bitbake linux-aspeed -c patch'
```

套不上時，到 `~/agent-port/openbmc-<version>/build/evb-ast2600/tmp/work-shared/evb-ast2600/kernel-source/arch/arm/boot/dts/aspeed/aspeed-ast2600-evb.dts` 看新的 context，重寫 patch。

### 5. 更新 driver 並編譯

依 spec 改 `recipes-kernel/agent-sensor/files/agent-sensor.c`：`DRV_REV`、讀取的 DT 屬性、kmsg 格式與數值計算。kmsg 必須能產生 spec 的 `expect_kmsg` 每一行。

```bash
$S/run.sh <version> 'bitbake agent-sensor -c compile -f'
```

編不過時：
1. 先查 `references/kernel-api-migrations.md`，有對應的就照表改。
2. 表裡沒有，到 `~/agent-port/openbmc-<version>/build/evb-ast2600/tmp/work-shared/evb-ast2600/kernel-source/` 查證：舊 API 還在不在、新 API 的名稱和簽名是什麼（用 grep，有 git 歷史時加上 `git log -S`）。
3. 改好後**在對照表補一列**，「查證依據」寫你看到的檔案與行號或 commit。

### 6. Build image 並在 QEMU 驗證

```bash
$S/run.sh <version> 'bitbake obmc-phosphor-image'
$S/run.sh <version> '$SKILL_SCRIPTS/boot-check.py $BUILDDIR/tmp/deploy/images/evb-ast2600/obmc-phosphor-image-evb-ast2600.static.mtd $LAYER/reports/<version>-boot.log "<expect 1>" "<expect 2>"'
```

外層用單引號，`$SKILL_SCRIPTS`、`$BUILDDIR`、`$LAYER` 才會在 build 環境裡展開。`boot-check.py` 的 expect 參數逐字使用 spec 的 `expect_kmsg`。失敗就回到步驟 4 或 5。

### 7. 寫報告、commit

寫 `reports/<version>.md`，包含：
1. 版本資訊：OpenBMC commit、kernel 版本、Yocto series
2. 這一版的變更摘要：規格造成的變更、kernel API 造成的變更、Yocto 造成的變更，分開列
3. 完整指令：照 `reports/<version>.cmdlog` 的順序列出（含失敗的那幾次和結束碼），讓別人能照著重現
4. 每個編譯錯誤：錯誤訊息原文、原因、改法
5. `git diff` 摘要（driver、DTS patch、layer.conf）
6. 最終的 `agent-sensor.c` 全文與 DTS patch 全文
7. QEMU 驗證結果：`dmesg | grep agent-sensor` 的輸出

最後：

```bash
git add -A && git commit -m "<version>: port agent-sensor to OpenBMC <commit> (Linux <linux_version>)" && git tag <version>
```
````

### 幾個設計上的選擇

**指令全部經過 `run.sh`。** 「每次進版都要附上完整指令」這個要求，靠 agent 自己記不可靠。`run.sh` 會把每條 bitbake 和驗證指令連同結束碼、耗時寫進 `reports/<版本>.cmdlog`，報告裡的指令清單直接從這份紀錄產生，失敗的那幾次也會留下來。

**驗證標準寫死在規格裡。** 「port 完成」的定義是 QEMU 開機後，`dmesg` 裡出現 spec 列出的每一行。agent 不能自己判斷「應該沒問題」，`boot-check.py` 沒有回傳 0 就是沒完成。

**禁止用 `#if LINUX_VERSION_CODE` 繞過去。** 這是讓 build 過最快的方法，但會讓舊寫法一直留在程式碼裡。skill 明確要求改成新 kernel 的寫法。

**一次只修一類錯誤。** 兩個 API 錯誤同時出現時，agent 會先修一個、重編、再修另一個。編譯一次只要十秒，這樣做幾乎沒有成本，但每個修改的因果都很清楚。

**對照表會自己長大。** `references/kernel-api-migrations.md` 一開始只有欄位，沒有任何一列。agent 每查證一個 API 變動就補一列，下一次進版先查表。

**長時間的 build 放背景。** Claude Code 單次 Bash 呼叫上限是 10 分鐘，完整 image build 要四、五十分鐘，所以 skill 規定 bitbake 一律用背景執行，等完成通知再看結果。

<details>
<summary>scripts/run.sh</summary>

```bash
#!/bin/bash
# usage: run.sh <version> <command...>
# 在 <version> 的 OpenBMC build 環境裡執行一條指令，並把「指令、結束碼、耗時」
# 記到 reports/<version>.cmdlog。報告裡的「完整指令」就從這份紀錄產生。
V=${1:?usage: run.sh <version> <command...>}; shift
HERE=$(cd "$(dirname "$0")" && pwd)
LAYER=$(cd "$HERE/../../../.." && pwd)
LOG="$LAYER/reports/$V.cmdlog"
mkdir -p "$LAYER/reports"

start=$(date +%s)
(
    # 指令裡可用的變數：$LAYER（layer 根目錄）、$SKILL_SCRIPTS（本目錄）、
    # $BUILDDIR（由 OpenBMC setup 匯出，指令執行時的工作目錄）
    export LAYER SKILL_SCRIPTS="$HERE"
    source "$HERE/obmc-env.sh" "$V" || exit 1
    eval "$@"
)
rc=$?
printf '%s\t%s\t%ss\t%s\n' "$(date -Is)" "$rc" "$(( $(date +%s) - start ))" "$*" >> "$LOG"
exit $rc
```

</details>

<details>
<summary>scripts/obmc-env.sh</summary>

```bash
#!/bin/bash
# usage: source obmc-env.sh <version>
# 進入 ~/agent-port/openbmc-<version> 的 build 環境：
# 共用 downloads／sstate、開 rm_work，並把 meta-agentdemo 加進 bblayers。
V=${1:?usage: source obmc-env.sh <version>}
ROOT=${AGENT_PORT_ROOT:-$HOME/agent-port}
cd "$ROOT/openbmc-$V" || return 1
. ./setup evb-ast2600 build/evb-ast2600 >/dev/null || return 1
if ! grep -q "agent-port lab" conf/local.conf; then
cat >> conf/local.conf <<EOC

# --- agent-port lab ---
DL_DIR = "$ROOT/cache/downloads"
SSTATE_DIR = "$ROOT/cache/sstate"
INHERIT += "rm_work"
BB_NUMBER_THREADS = "24"
PARALLEL_MAKE = "-j 24"
EOC
fi
# Host 相容性：Ubuntu 24.04 的 GNU tar 1.35 會呼叫 openat2()，pseudo 1.9.3 之前不認得，
# 所有 do_package 都會失敗（"got *at() syscall for unknown directory"）。
# 遇到舊版 pseudo 就釘到 1.9.8（patch 清單相同，只換 SRCREV）。
if grep -q '^PV = "1.9.0+git"' ../../meta/recipes-devtools/pseudo/pseudo_git.bb 2>/dev/null &&
   ! grep -q "pseudo host fix" conf/local.conf; then
cat >> conf/local.conf <<'EOC'
# --- pseudo host fix (openat2) ---
SRCREV:pn-pseudo-native = "823895ba708c63f6ae4dcbfc266210f26c02c698"
PV:pn-pseudo-native = "1.9.8"
EOC
fi
grep -q meta-agentdemo conf/bblayers.conf ||
    bitbake-layers add-layer "$ROOT/meta-agentdemo" >/dev/null
```

</details>

<details>
<summary>scripts/prepare-worktree.sh</summary>

```bash
#!/bin/bash
# usage: prepare-worktree.sh <spec.yaml>
# 依 spec 的 openbmc_commit 建立 ~/agent-port/openbmc-<version> worktree，
# 並印出這一版的 kernel 版本與 Yocto series，供後續步驟使用。
set -euo pipefail
SPEC=${1:?usage: prepare-worktree.sh <spec.yaml>}
ROOT=${AGENT_PORT_ROOT:-$HOME/agent-port}
UPSTREAM=${OPENBMC_REPO:-$HOME/openbmc}

V=$(awk '/^version:/{print $2}' "$SPEC")
C=$(awk '/^openbmc_commit:/{print $2}' "$SPEC")
WT="$ROOT/openbmc-$V"

[ -d "$WT" ] || git -C "$UPSTREAM" worktree add -q --detach "$WT" "$C"
[ "$(git -C "$WT" rev-parse --short=10 HEAD)" = "$C" ] ||
    { echo "worktree $WT 不在 $C" >&2; exit 1; }

KREC="$WT/meta-aspeed/recipes-kernel/linux/linux-aspeed_git.bb"
echo "version=$V"
echo "worktree=$WT"
echo "kbranch=$(sed -n 's/^KBRANCH ?= "\(.*\)"/\1/p' "$KREC")"
echo "linux_version=$(sed -n 's/^LINUX_VERSION ?= "\(.*\)"/\1/p' "$KREC")"
echo "yocto_series=$(sed -n 's/^LAYERSERIES_COMPAT_core = "\(.*\)"/\1/p' "$WT/meta/conf/layer.conf")"
```

</details>

<details>
<summary>scripts/boot-check.py</summary>

```python
#!/usr/bin/env python3
"""Boot an OpenBMC evb-ast2600 image in QEMU and check dmesg for expected lines.

usage: boot-check.py <image.static.mtd> <log-file> <expect> [<expect> ...]
exit 0 when every <expect> substring appears in `dmesg`, 1 otherwise.
"""
import shutil
import subprocess
import sys
import tempfile

import pexpect

LOGIN_PROMPT = r"login:"
SHELL_PROMPT = r"root@[\w-]+:~# "
USER, PASSWORD = "root", "0penBmc"


def main():
    if len(sys.argv) < 4:
        sys.exit(__doc__)
    image, log_path, expects = sys.argv[1], sys.argv[2], sys.argv[3:]

    # QEMU 會寫入 flash 映像，複製一份避免弄髒 deploy 目錄
    work = tempfile.mkdtemp(prefix="bootcheck-")
    mtd = shutil.copy(image, f"{work}/flash.mtd")

    cmd = (
        "qemu-system-arm -M ast2600-evb -m 1G -nographic "
        f"-drive file={mtd},if=mtd,format=raw "
        "-net nic -net user"
    )
    print(f"$ {cmd}")
    with open(log_path, "w") as log:
        child = pexpect.spawn(cmd, encoding="utf-8", timeout=600, logfile=log)
        try:
            child.expect(LOGIN_PROMPT)
            child.sendline(USER)
            child.expect("Password:")
            child.sendline(PASSWORD)
            child.expect(SHELL_PROMPT)
            # 每行加上 "@@ " 前綴，才能和命令本身的回顯分開
            child.sendline("dmesg | grep agent-sensor | sed 's/^/@@ /'")
            child.expect(SHELL_PROMPT)
            dmesg = "\n".join(
                line[3:] for line in child.before.splitlines()
                if line.startswith("@@ ")
            )
        finally:
            child.terminate(force=True)
            shutil.rmtree(work, ignore_errors=True)

    print("---- dmesg | grep agent-sensor ----")
    print(dmesg.strip())
    print("-----------------------------------")
    missing = [e for e in expects if e not in dmesg]
    for e in expects:
        print(("MISS " if e in missing else "OK   ") + e)
    sys.exit(1 if missing else 0)


if __name__ == "__main__":
    main()
```

</details>

### 怎麼啟動 agent

在 layer 根目錄用 Claude Code 的非互動模式執行，整個過程沒有人介入：

```bash
cd ~/agent-port/meta-agentdemo
claude -p "把這個 layer 進版到 specs/v2.yaml。照 openbmc-driver-port skill 的步驟全部做完，包含 QEMU 驗證、報告與 commit/tag。" \
  --allowedTools "Bash,Read,Edit,Write,Glob,Grep,Skill" \
  --output-format stream-json --verbose > ~/agent-port/agent-v2.jsonl
```

---

## 五、v2：Linux 6.6 → 6.12

### agent 執行的完整指令

```bash
S=.claude/skills/openbmc-driver-port/scripts
$S/prepare-worktree.sh specs/v2.yaml

# 1. 結束碼 0，耗時 46s
$S/run.sh v2 'bitbake -p'
# 2. 結束碼 0，耗時 24s
$S/run.sh v2 'bitbake linux-aspeed -c patch'
# 3. 結束碼 1，耗時 109s
$S/run.sh v2 'bitbake agent-sensor -c compile -f'
# 4. 結束碼 1，耗時 117s
$S/run.sh v2 'bitbake agent-sensor -c compile -f'
# 5. 結束碼 1，耗時 10s
$S/run.sh v2 'bitbake agent-sensor -c compile -f'
# 6. 結束碼 0，耗時 10s
$S/run.sh v2 'bitbake agent-sensor -c compile -f'
# 7. 結束碼 0，耗時 2598s
$S/run.sh v2 'bitbake obmc-phosphor-image'
# 8. 結束碼 1，耗時 40s
$S/run.sh v2 '$SKILL_SCRIPTS/boot-check.py $BUILDDIR/tmp/deploy/images/evb-ast2600/obmc-phosphor-image-evb-ast2600.static.mtd $LAYER/reports/v2-boot.log "rev=2 label=evb-temp gain=250" "evb-temp sample=10500"'
# 9. 結束碼 0，耗時 53s
$S/run.sh v2 'bitbake obmc-phosphor-image'
# 10. 結束碼 0，耗時 41s
$S/run.sh v2 '$SKILL_SCRIPTS/boot-check.py $BUILDDIR/tmp/deploy/images/evb-ast2600/obmc-phosphor-image-evb-ast2600.static.mtd $LAYER/reports/v2-boot.log "rev=2 label=evb-temp gain=250" "evb-temp sample=10500"'
```

指令 3～6 的四次編譯，對應 agent 依序解決的三個問題：

| 編譯 | 錯誤 | 原因 | 改法 |
|---|---|---|---|
| 3 | `The present kernel disabled CONFIG_MODULES.` | aspeed-g6 defconfig 沒開 module 支援 | 新增 config fragment `agent-sensor.cfg` |
| 4 | `implicit declaration of function 'strlcpy'` | `strlcpy()` 在 6.8 移除（commit `d26270061ae6`） | 改用 `strscpy()` |
| 5 | `initialization of 'void (*)(struct platform_device *)' from incompatible pointer type 'int (*)(struct platform_device *)'` | `platform_driver::remove()` 在 6.11 改成回傳 `void`（commit `0edb555a65d1`） | 函式改成 `static void`，刪掉 `return 0;` |
| 6 | 通過 | | |

編譯 4 其實同時出現 `strlcpy` 和 `remove` 兩個錯誤，agent 照規則一次只修一個。

接著第 8 步的 QEMU 驗證失敗了：image 開得起來，module 也確實在 rootfs 裡，但 `dmesg` 沒有任何 driver 輸出。agent 直接在 QEMU 裡手動 `modprobe agent-sensor`，確認 driver 本身沒問題；再查開機紀錄，發現根本沒有載入 module 的 systemd service，最後找到原因是 OpenBMC 的 systemd 沒有 kmod 支援。改用 `modprobe@agent-sensor.service` 之後，第 9、10 步重 build（53 秒，只重做受影響的部分）、驗證通過。

### 變更的檔案

```bitbake
# agent-sensor.bb（新增的部分）
# OpenBMC builds systemd without kmod, so there is no systemd-modules-load to
# read modules-load.d. Load the module through systemd's modprobe@ template.
do_install:append() {
    install -d ${D}${systemd_system_unitdir}/multi-user.target.wants
    ln -s ../modprobe@.service \
        ${D}${systemd_system_unitdir}/multi-user.target.wants/modprobe@agent-sensor.service
}
FILES:${PN} += "${systemd_system_unitdir}/multi-user.target.wants"
```

```
# recipes-kernel/linux/files/agent-sensor.cfg
# agent-sensor is an out-of-tree module; the aspeed-g6 defconfig has no module support
CONFIG_MODULES=y
CONFIG_MODULE_UNLOAD=y
```

```bitbake
# linux-aspeed_%.bbappend
FILESEXTRAPATHS:prepend := "${THISDIR}/files:"
SRC_URI:append:evb-ast2600 = " \
    file://0001-ARM-dts-aspeed-ast2600-evb-add-agent-sensor.patch \
    file://agent-sensor.cfg \
"
```

### v2 的完整 driver

```c
// SPDX-License-Identifier: GPL-2.0
/*
 * agent-sensor: minimal platform driver used to demo agent-assisted porting.
 * Written against Linux 6.12 APIs.
 */
#include <linux/module.h>
#include <linux/of.h>
#include <linux/platform_device.h>
#include <linux/string.h>
#include <linux/timer.h>

#define DRV_REV 2

struct agent_sensor {
	struct device *dev;
	struct timer_list timer;
	char label[16];
	u32 gain;
};

static void agent_sensor_sample(struct timer_list *t)
{
	struct agent_sensor *as = from_timer(as, t, timer);

	dev_info(as->dev, "%s sample=%u\n", as->label, 42 * as->gain);
}

static int agent_sensor_probe(struct platform_device *pdev)
{
	struct device_node *np = pdev->dev.of_node;
	const char *label = "unknown";
	struct agent_sensor *as;

	as = devm_kzalloc(&pdev->dev, sizeof(*as), GFP_KERNEL);
	if (!as)
		return -ENOMEM;

	as->dev = &pdev->dev;
	of_property_read_string(np, "label", &label);
	strscpy(as->label, label, sizeof(as->label));
	if (of_property_read_u32(np, "demo,gain", &as->gain))
		return dev_err_probe(&pdev->dev, -EINVAL, "missing demo,gain\n");

	platform_set_drvdata(pdev, as);
	timer_setup(&as->timer, agent_sensor_sample, 0);
	mod_timer(&as->timer, jiffies + HZ);

	dev_info(&pdev->dev, "rev=%d label=%s gain=%u\n",
		 DRV_REV, as->label, as->gain);
	return 0;
}

static void agent_sensor_remove(struct platform_device *pdev)
{
	struct agent_sensor *as = platform_get_drvdata(pdev);

	del_timer_sync(&as->timer);
}

static const struct of_device_id agent_sensor_of_match[] = {
	{ .compatible = "demo,agent-sensor" },
	{ }
};
MODULE_DEVICE_TABLE(of, agent_sensor_of_match);

static struct platform_driver agent_sensor_driver = {
	.probe = agent_sensor_probe,
	.remove = agent_sensor_remove,
	.driver = {
		.name = "agent-sensor",
		.of_match_table = agent_sensor_of_match,
	},
};
module_platform_driver(agent_sensor_driver);

MODULE_DESCRIPTION("Minimal demo driver for agent-assisted porting");
MODULE_LICENSE("GPL");
```

與 v1 的差異：

```diff
--- a/agent-sensor.c
+++ b/agent-sensor.c
@@ -1,7 +1,7 @@
 // SPDX-License-Identifier: GPL-2.0
 /*
  * agent-sensor: minimal platform driver used to demo agent-assisted porting.
- * Written against Linux 6.6 APIs.
+ * Written against Linux 6.12 APIs.
  */
 #include <linux/module.h>
 #include <linux/of.h>
@@ -9,20 +9,20 @@
 #include <linux/string.h>
 #include <linux/timer.h>
 
-#define DRV_REV 1
+#define DRV_REV 2
 
 struct agent_sensor {
 	struct device *dev;
 	struct timer_list timer;
 	char label[16];
-	u32 scale;
+	u32 gain;
 };
 
 static void agent_sensor_sample(struct timer_list *t)
 {
 	struct agent_sensor *as = from_timer(as, t, timer);
 
-	dev_info(as->dev, "%s sample=%u\n", as->label, 42 * as->scale);
+	dev_info(as->dev, "%s sample=%u\n", as->label, 42 * as->gain);
 }
 
 static int agent_sensor_probe(struct platform_device *pdev)
@@ -37,25 +37,24 @@
 
 	as->dev = &pdev->dev;
 	of_property_read_string(np, "label", &label);
-	strlcpy(as->label, label, sizeof(as->label));
-	if (of_property_read_u32(np, "demo,scale", &as->scale))
-		return dev_err_probe(&pdev->dev, -EINVAL, "missing demo,scale\n");
+	strscpy(as->label, label, sizeof(as->label));
+	if (of_property_read_u32(np, "demo,gain", &as->gain))
+		return dev_err_probe(&pdev->dev, -EINVAL, "missing demo,gain\n");
 
 	platform_set_drvdata(pdev, as);
 	timer_setup(&as->timer, agent_sensor_sample, 0);
 	mod_timer(&as->timer, jiffies + HZ);
 
-	dev_info(&pdev->dev, "rev=%d label=%s scale=%u\n",
-		 DRV_REV, as->label, as->scale);
+	dev_info(&pdev->dev, "rev=%d label=%s gain=%u\n",
+		 DRV_REV, as->label, as->gain);
 	return 0;
 }
 
-static int agent_sensor_remove(struct platform_device *pdev)
+static void agent_sensor_remove(struct platform_device *pdev)
 {
 	struct agent_sensor *as = platform_get_drvdata(pdev);
 
 	del_timer_sync(&as->timer);
-	return 0;
 }
 
 static const struct of_device_id agent_sensor_of_match[] = {
```

### 驗證結果

```
---- dmesg | grep agent-sensor ----
[    6.733923] systemd[1]: Starting Load Kernel Module agent-sensor...
[    7.002338] agent-sensor agent-sensor: rev=2 label=evb-temp gain=250
[    8.021593] agent-sensor agent-sensor: evb-temp sample=10500
[    8.390918] systemd[1]: modprobe@agent-sensor.service: Deactivated successfully.
[    8.426006] systemd[1]: Finished Load Kernel Module agent-sensor.
-----------------------------------
OK   rev=2 label=evb-temp gain=250
OK   evb-temp sample=10500
```

---

## 六、v2 → v3：Linux 6.12 → 6.18

### agent 執行的完整指令

```bash
S=.claude/skills/openbmc-driver-port/scripts
$S/prepare-worktree.sh specs/v3.yaml

# 1. 結束碼 0，耗時 28s
$S/run.sh v3 'bitbake -p'
# 2. 結束碼 0，耗時 665s
$S/run.sh v3 'bitbake linux-aspeed -c patch'
# 3. 結束碼 1，耗時 521s
$S/run.sh v3 'bitbake agent-sensor -c compile -f'
# 4. 結束碼 1，耗時 9s
$S/run.sh v3 'bitbake agent-sensor -c compile -f'
# 5. 結束碼 0，耗時 9s
$S/run.sh v3 'bitbake agent-sensor -c compile -f'
# 6. 結束碼 0，耗時 3253s
$S/run.sh v3 'bitbake obmc-phosphor-image'
# 7. 結束碼 0，耗時 54s
$S/run.sh v3 '$SKILL_SCRIPTS/boot-check.py $BUILDDIR/tmp/deploy/images/evb-ast2600/obmc-phosphor-image-evb-ast2600.static.mtd $LAYER/reports/v3-boot.log "rev=3 label=bmc-inlet gain=250 offset=7" "bmc-inlet sample=10507"'
```

這一版沒有意料外的問題，對應關係很單純：

| 步驟 | 變動 | 改法 |
|---|---|---|
| Yocto | series 從 walnascar 換成 blacksail | `LAYERSERIES_COMPAT_agentdemo = "blacksail"`；recipe 語法不用改，`bitbake -p` 一次通過 |
| 編譯 3 | `implicit declaration of function 'from_timer'`，連帶 `'timer' undeclared` | 6.16 改名（commit `41cb08555c41`），改用 `timer_container_of()` |
| 編譯 4 | `implicit declaration of function 'del_timer_sync'` | 6.15 移除（commit `8fa7292fee5c`），改用 `timer_delete_sync()` |
| 規格 | label 改名、新增必填 `demo,offset` | driver 多讀一個屬性；DTS patch 多一行，hunk header 從 `+10,12` 改成 `+10,13` |

指令 2 花了 11 分鐘、指令 3 花了快 9 分鐘，主要是第一次抓 6.18 的 kernel 原始碼和編 kernel。agent 利用這段時間先去 kernel 原始碼裡查證：`from_timer` 和 `del_timer_sync` 在 6.18 的 `timer.h` 裡已經找不到了，所以編譯錯誤出現時，修法已經準備好。

### v3 的完整 driver

```c
// SPDX-License-Identifier: GPL-2.0
/*
 * agent-sensor: minimal platform driver used to demo agent-assisted porting.
 * Written against Linux 6.18 APIs.
 */
#include <linux/module.h>
#include <linux/of.h>
#include <linux/platform_device.h>
#include <linux/string.h>
#include <linux/timer.h>

#define DRV_REV 3

struct agent_sensor {
	struct device *dev;
	struct timer_list timer;
	char label[16];
	u32 gain;
	u32 offset;
};

static void agent_sensor_sample(struct timer_list *t)
{
	struct agent_sensor *as = timer_container_of(as, t, timer);

	dev_info(as->dev, "%s sample=%u\n", as->label,
		 42 * as->gain + as->offset);
}

static int agent_sensor_probe(struct platform_device *pdev)
{
	struct device_node *np = pdev->dev.of_node;
	const char *label = "unknown";
	struct agent_sensor *as;

	as = devm_kzalloc(&pdev->dev, sizeof(*as), GFP_KERNEL);
	if (!as)
		return -ENOMEM;

	as->dev = &pdev->dev;
	of_property_read_string(np, "label", &label);
	strscpy(as->label, label, sizeof(as->label));
	if (of_property_read_u32(np, "demo,gain", &as->gain))
		return dev_err_probe(&pdev->dev, -EINVAL, "missing demo,gain\n");
	if (of_property_read_u32(np, "demo,offset", &as->offset))
		return dev_err_probe(&pdev->dev, -EINVAL, "missing demo,offset\n");

	platform_set_drvdata(pdev, as);
	timer_setup(&as->timer, agent_sensor_sample, 0);
	mod_timer(&as->timer, jiffies + HZ);

	dev_info(&pdev->dev, "rev=%d label=%s gain=%u offset=%u\n",
		 DRV_REV, as->label, as->gain, as->offset);
	return 0;
}

static void agent_sensor_remove(struct platform_device *pdev)
{
	struct agent_sensor *as = platform_get_drvdata(pdev);

	timer_delete_sync(&as->timer);
}

static const struct of_device_id agent_sensor_of_match[] = {
	{ .compatible = "demo,agent-sensor" },
	{ }
};
MODULE_DEVICE_TABLE(of, agent_sensor_of_match);

static struct platform_driver agent_sensor_driver = {
	.probe = agent_sensor_probe,
	.remove = agent_sensor_remove,
	.driver = {
		.name = "agent-sensor",
		.of_match_table = agent_sensor_of_match,
	},
};
module_platform_driver(agent_sensor_driver);

MODULE_DESCRIPTION("Minimal demo driver for agent-assisted porting");
MODULE_LICENSE("GPL");
```

與 v2 的差異：

```diff
--- a/agent-sensor.c
+++ b/agent-sensor.c
@@ -1,7 +1,7 @@
 // SPDX-License-Identifier: GPL-2.0
 /*
  * agent-sensor: minimal platform driver used to demo agent-assisted porting.
- * Written against Linux 6.12 APIs.
+ * Written against Linux 6.18 APIs.
  */
 #include <linux/module.h>
 #include <linux/of.h>
@@ -9,20 +9,22 @@
 #include <linux/string.h>
 #include <linux/timer.h>
 
-#define DRV_REV 2
+#define DRV_REV 3
 
 struct agent_sensor {
 	struct device *dev;
 	struct timer_list timer;
 	char label[16];
 	u32 gain;
+	u32 offset;
 };
 
 static void agent_sensor_sample(struct timer_list *t)
 {
-	struct agent_sensor *as = from_timer(as, t, timer);
+	struct agent_sensor *as = timer_container_of(as, t, timer);
 
-	dev_info(as->dev, "%s sample=%u\n", as->label, 42 * as->gain);
+	dev_info(as->dev, "%s sample=%u\n", as->label,
+		 42 * as->gain + as->offset);
 }
 
 static int agent_sensor_probe(struct platform_device *pdev)
@@ -40,13 +42,15 @@
 	strscpy(as->label, label, sizeof(as->label));
 	if (of_property_read_u32(np, "demo,gain", &as->gain))
 		return dev_err_probe(&pdev->dev, -EINVAL, "missing demo,gain\n");
+	if (of_property_read_u32(np, "demo,offset", &as->offset))
+		return dev_err_probe(&pdev->dev, -EINVAL, "missing demo,offset\n");
 
 	platform_set_drvdata(pdev, as);
 	timer_setup(&as->timer, agent_sensor_sample, 0);
 	mod_timer(&as->timer, jiffies + HZ);
 
-	dev_info(&pdev->dev, "rev=%d label=%s gain=%u\n",
-		 DRV_REV, as->label, as->gain);
+	dev_info(&pdev->dev, "rev=%d label=%s gain=%u offset=%u\n",
+		 DRV_REV, as->label, as->gain, as->offset);
 	return 0;
 }
 
@@ -54,7 +58,7 @@
 {
 	struct agent_sensor *as = platform_get_drvdata(pdev);
 
-	del_timer_sync(&as->timer);
+	timer_delete_sync(&as->timer);
 }
 
 static const struct of_device_id agent_sensor_of_match[] = {
```

DTS patch：

```diff
From: agent-port demo <demo@example.com>
Subject: [PATCH] ARM: dts: aspeed: ast2600-evb: add agent-sensor node

Upstream-Status: Inappropriate [demo device, not real hardware]

---
 arch/arm/boot/dts/aspeed/aspeed-ast2600-evb.dts | 7 +++++++
 1 file changed, 7 insertions(+)

diff --git a/arch/arm/boot/dts/aspeed/aspeed-ast2600-evb.dts b/arch/arm/boot/dts/aspeed/aspeed-ast2600-evb.dts
--- a/arch/arm/boot/dts/aspeed/aspeed-ast2600-evb.dts
+++ b/arch/arm/boot/dts/aspeed/aspeed-ast2600-evb.dts
@@ -10,6 +10,13 @@
 	model = "AST2600 EVB";
 	compatible = "aspeed,ast2600-evb", "aspeed,ast2600";
 
+	agent-sensor {
+		compatible = "demo,agent-sensor";
+		label = "bmc-inlet";
+		demo,gain = <250>;
+		demo,offset = <7>;
+	};
+
 	aliases {
 		serial4 = &uart5;
 	};
```

### 驗證結果

```
---- dmesg | grep agent-sensor ----
[   10.275958] systemd[1]: Starting Load Kernel Module agent-sensor...
[   10.537039] agent-sensor agent-sensor: rev=3 label=bmc-inlet gain=250 offset=7
[   11.593364] agent-sensor agent-sensor: bmc-inlet sample=10507
-----------------------------------
OK   rev=3 label=bmc-inlet gain=250 offset=7
OK   bmc-inlet sample=10507
```

---

## 七、進版三次後的 API 對照表

這是 agent 自己累積出來的 `references/kernel-api-migrations.md`，每一列都附上查證依據。四個 commit 我另外在 GitHub 上逐一確認過。

| 舊寫法 | 新寫法 | 從哪一版開始必須改 | 編譯錯誤長相 | 查證依據 |
|---|---|---|---|---|
| `strlcpy(dst, src, size)` | `strscpy(dst, src, size)`（回傳值不同：截斷時回 `-E2BIG`，不是來源長度） | 6.8 | `implicit declaration of function 'strlcpy'` | commit `d26270061ae6`（string: Remove strlcpy()，經 merge `57f22c8dab6b` strlcpy-removal-v6.8-rc1 進主線）；6.12.63 `include/linux/string.h:112` 的 `strscpy` |
| `platform_driver.remove` 回傳 `int` | 回傳 `void`，刪掉 `return 0;` | 6.11 | `initialization of 'void (*)(struct platform_device *)' from incompatible pointer type 'int (*)(struct platform_device *)'` | commit `0edb555a65d1`（platform: Make platform_driver::remove() return void，經 merge `c2a96b7f187f` driver-core-6.11-rc1 進主線）；6.12.63 `include/linux/platform_device.h:245` |
| `del_timer_sync(timer)`（`del_timer()` 同理改 `timer_delete()`） | `timer_delete_sync(timer)`，簽名與回傳值相同 | 6.15 | `implicit declaration of function 'del_timer_sync'` | commit `8fa7292fee5c`（treewide: Switch/rename to timer_delete[_sync]()，經 merge `16cd1c265776` timers-cleanups-2025-04-06 進 6.15-rc1）；6.18.38 `include/linux/timer.h:166` |
| `from_timer(var, t, field)` | `timer_container_of(var, t, field)`，參數相同 | 6.16 | `implicit declaration of function 'from_timer'`，並連帶出現 `'timer' undeclared` | commit `41cb08555c41`（treewide, timers: Rename from_timer() to timer_container_of()，經 merge `be54f8c55802` timers-cleanups-2025-06-08 進 6.16-rc1）；6.18.38 `include/linux/timer.h:132` |

### 不是 API 變更，但會擋住 build 的問題

| 錯誤訊息 | 原因 | 改法 |
|---|---|---|
| `QA Issue: Missing Upstream-Status in patch [patch-status]` | Yocto 要求 patch 標頭有 `Upstream-Status` | 在 patch 說明區加 `Upstream-Status: Inappropriate [<原因>]`，不要關掉 QA |
| `The present kernel disabled CONFIG_MODULES.` | aspeed-g6 defconfig 沒開 module 支援 | `recipes-kernel/linux/files/agent-sensor.cfg` 設 `CONFIG_MODULES=y`，由 bbappend 加進 `SRC_URI` |
| image build 過、module 也裝進 rootfs，但開機後 dmesg 沒有 driver 輸出 | OpenBMC 的 systemd 以 `-KMOD` 編譯，沒有 `systemd-modules-load`，`KERNEL_MODULE_AUTOLOAD` 無效 | recipe 在 `multi-user.target.wants/` 放 `modprobe@<module>.service` symlink |

---

## 八、觀察

### 數字

| | v2 | v3 |
|---|---|---|
| agent 總時間 | 83 分鐘 | 約 76 分鐘 |
| 其中完整 image build | 43 分鐘 | 54 分鐘 |
| 工具呼叫次數 | 37 | 22 |
| 編譯次數 | 4 | 3 |
| CLI 回報的費用 | 約 2.0 美元 | 約 1.3 美元 |

時間大部分花在 bitbake 上，agent 自己的判斷與修改只占一小段。v3 的工具呼叫比 v2 少了四成，主要是因為 build 環境的三個問題在 v2 已經解決，這一版只剩 API 和規格的變動。

### agent 做得好的地方

- **抓到我寫的 baseline 裡的 bug。** 第三節那三個問題都不在規格裡，是 agent 從錯誤訊息一路追出來的，其中 `KERNEL_MODULE_AUTOLOAD` 沒作用這一個，連錯誤訊息都沒有，只有「驗證不過」。
- **注意到別人正在用同一份檔案。** v2 開始時，v1 的 build 還在跑，而且引用同一個 layer。agent 先確認 v1 已經解開 driver 原始碼、套完 kernel patch，才開始改檔案。
- **commit 前再查證一次自己的說法。** v2 報告裡原本寫「v1 也沒開 `CONFIG_MODULES`」，agent 發現自己查的是 g5 的 defconfig，不是 v1 實際用的檔案，先查清楚才 commit。
- **報告寫明驗證範圍。** v3 報告特別註明 QEMU 只驗證了載入、probe 和一次取樣，沒有卸載 module，所以 `remove()` 裡的 `timer_delete_sync()` 只確認能編譯過。

### 限制

- **這個 skill 是為這個 driver 寫的。** machine、DTS 路徑、image 名稱都寫死了。換成別的 driver 要改的地方不多，但不是拿來就能用。
- **QEMU 只能驗證到這裡。** 這個 driver 不碰硬體，所以 QEMU 驗證等於完整驗證；真正的 sensor driver 還需要實機或 QEMU 的裝置模型。
- **build host 的問題在 skill 之外。** pseudo 和 AppArmor 是我先處理掉的；如果 agent 第一次 build 就撞上，它得在不能改 OpenBMC worktree 的規則下解決，這條規則可能要放寬。
- **規格檔是我寫的。** 真實進版時，「DT 和 kmsg 要怎麼變」來自上游的 binding 變更或產品需求，把這些整理成規格檔仍然要人來做。

---

## 延伸閱讀

- [Porting PMBus driver](./device_driver/porting_pmbus_driver.md)：手動 port 一個 PMBus driver 的完整流程
- [Yocto Project](./yocto.md)、[OpenBMC 總覽](./openbmc.md)
- [Device Tree](./device_tree.md)
- [AI 輔助韌體開發：MCP、Skills 與 Harness](../AI/ai-firmware-mcp-skills-harness.md)
- [Agent Skills](../AI/skills.md)
