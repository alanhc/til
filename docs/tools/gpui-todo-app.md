# 用 GPUI 寫一個 Todo App：從 Metal 編譯錯誤到支援中文輸入

[GPUI](https://www.gpui.rs/) 是 Zed 編輯器自己開發的 Rust UI 框架，直接用 GPU 繪製畫面。這篇記錄我用 GPUI 0.3 從零寫一個桌面待辦事項 App 的過程：先解決 macOS 上第一個就會撞到的 Metal 編譯錯誤，再一步步做出新增、勾選、編輯、刪除、篩選和存檔，最後補上支援中文輸入法的文字輸入框。

> 環境：macOS 26、Xcode 27、Rust 1.100、`gpui` 0.3.0。

---

## 一、建立專案

```sh
cargo new gpui-todo
cd gpui-todo
cargo add gpui gpui_platform
```

GPUI 0.3 把平台相關的程式拆到 `gpui_platform`，啟動 App 的入口 `application()` 從這裡來。一個最小的視窗長這樣：

```rust
use gpui::{App, Bounds, Context, Window, WindowBounds, WindowOptions, div, prelude::*, px, size};
use gpui_platform::application;

struct Hello;

impl Render for Hello {
    fn render(&mut self, _: &mut Window, _: &mut Context<Self>) -> impl IntoElement {
        div().size_full().flex().justify_center().items_center().child("Hello!")
    }
}

fn main() {
    application().run(|cx: &mut App| {
        let bounds = Bounds::centered(None, size(px(500.), px(500.)), cx);
        cx.open_window(
            WindowOptions {
                window_bounds: Some(WindowBounds::Windowed(bounds)),
                ..Default::default()
            },
            |_, cx| cx.new(|_| Hello),
        )
        .detach_and_log_err(cx);
        cx.activate(true);
    });
}
```

樣式寫法跟 Tailwind 很像：`.flex()`、`.p_4()`、`.rounded_md()`、`.bg(rgb(0xffffff))`，用鏈式呼叫串起來。

---

## 二、第一個坑：`metal shader compilation failed`

第一次 `cargo build` 就失敗了：

```
error: failed to run custom build command for `gpui_platform_apple v0.3.0`
  cargo::error=metal shader compilation failed
```

GPUI 在編譯時會用 `xcrun metal` 把 shader 編成 `.metallib`。但從 Xcode 26 開始，**Metal 編譯器不再內建在 Xcode 裡**，要另外下載。用這個指令就能確認：

```sh
$ xcrun -sdk macosx metal --version
error: cannot execute tool 'metal' due to missing Metal Toolchain;
use: xcodebuild -downloadComponent MetalToolchain
```

### 正規解法：下載 Metal Toolchain

```sh
xcodebuild -downloadComponent MetalToolchain
```

也可以在 Xcode → Settings → Components 裡，按 Metal Toolchain 旁邊的 Get。大小約 840 MB。

### 我遇到的狀況：下載一直被取消

我這台機器上，不管用指令還是在 Xcode 裡按，都會立刻失敗：

```
Download was cancelled. (Asset download for com.apple.MobileAsset.MetalToolchain ...)
Domain: com.apple.MobileAssetError.Download
Code: 48
```

我依序排除了這些可能：

| 檢查 | 結果 |
| --- | --- |
| 網路能不能連到 Apple CDN | 可以：用 `curl` 直接抓錯誤訊息裡的網址，拿到 HTTP 206 |
| 磁碟空間 | 充足 |
| 重啟下載服務 `sudo killall -9 mobileassetd` | 剛重啟時會變成「mobileassetd 還在啟動」，等它起來後一樣失敗 |
| 重開機 | 一樣失敗 |

結論是問題出在 macOS 負責下載系統元件的 `mobileassetd` 本身，不是網路。

我也試過繞過它手動安裝：錯誤訊息的詳細資訊裡有下載網址和解密用的 key，下載後用 macOS 內建的 `aea decrypt` 解密，拆開裡面的 Apple Archive，可以取出一個 cryptex 映像檔，掛載後裡面就是完整的 `Metal.xctoolchain`，`metal` 編譯器也能直接執行。

但這條路最後走不通：

- `xcodebuild -importComponent` 需要一個 `ExportMetadata.plist`，手動解出來的檔案裡沒有。
- 把工具鏈放到 `~/Library/Developer/Toolchains/` 也沒用。Xcode 裡的 `metal` 只是一個轉接程式，只認系統掛載好的 cryptex，`TOOLCHAINS=` 環境變數也指不過去。

### 實際解法：`runtime_shaders`

翻 `gpui_platform` 的 `Cargo.toml` 會發現它有一個 feature：

```toml
runtime_shaders = [
    "gpui_platform_macos/runtime_shaders",
    "gpui_platform_ios/runtime_shaders",
]
```

開了之後，build script 就不呼叫 `xcrun metal`，shader 改成在程式啟動時，交給 macOS 內建的 Metal framework 編譯：

```toml
[dependencies]
gpui_platform = { version = "0.3.0", features = ["font-kit", "wayland", "x11", "runtime_shaders"] }
```

加上之後 6 秒就編譯完成。代價是每次啟動要多花一點時間編譯 shader，開發階段感覺不出來。之後要正式發佈的話，還是裝好 Metal Toolchain、再把這個 feature 拿掉比較好。

---

## 三、GPUI 的幾個核心概念

寫 Todo App 前，先搞懂這幾個概念，後面的程式碼就很好讀了。

### Entity 與 `Render`

App 的狀態放在一個 struct 裡，用 `cx.new(...)` 建立後會變成 `Entity<T>`，由 GPUI 管理。實作 `Render` 的 entity 可以直接當成畫面元件使用：

```rust
struct TodoApp {
    todos: Vec<Todo>,
    filter: Filter,
    // ...
}

impl Render for TodoApp {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        div() /* ... */
    }
}
```

### 狀態改了要呼叫 `cx.notify()`

GPUI 不會自動偵測狀態變化。改完資料後要呼叫 `cx.notify()`，畫面才會重新 render：

```rust
fn toggle(&mut self, id: u64, cx: &mut Context<Self>) {
    if let Some(todo) = self.todos.iter_mut().find(|t| t.id == id) {
        todo.done = !todo.done;
        cx.notify();
    }
}
```

### 事件處理用 `cx.listener`

點擊之類的事件處理函式拿不到 `&mut self`，要用 `cx.listener` 包起來，GPUI 才會把 entity 傳進來。另外，**能點擊的元素必須先給 `.id(...)`**，`on_click` 只有加了 id 的元素才有：

```rust
div()
    .id(("delete", id))          // 列表裡用 (名稱, 數字) 組成唯一 id
    .cursor_pointer()
    .child("✕")
    .on_click(cx.listener(move |this, _: &ClickEvent, _, cx| this.remove(id, cx)))
```

雙擊可以從 `ClickEvent` 的 `click_count()` 判斷：

```rust
.on_click(cx.listener(move |this, event: &ClickEvent, window, cx| {
    if event.click_count() >= 2 {
        this.start_edit(id, window, cx);
    }
}))
```

### Action 與快捷鍵

鍵盤操作用 action 處理：先用 `actions!` 宣告，再用 `KeyBinding` 綁定按鍵。第三個參數是 key context，只有在焦點落在設了 `.key_context("TextInput")` 的元素裡時，這組快捷鍵才會生效：

```rust
actions!(text_input, [Backspace, Submit, Cancel /* ... */]);

cx.bind_keys([
    KeyBinding::new("enter", Submit, Some("TextInput")),
    KeyBinding::new("escape", Cancel, Some("TextInput")),
]);

// 元件裡
div()
    .key_context("TextInput")
    .track_focus(&self.focus_handle)
    .on_action(cx.listener(Self::submit))
```

### 元件之間溝通：`EventEmitter` 與 `subscribe`

子元件用 `cx.emit(...)` 發出事件，父元件用 `cx.subscribe_in(...)` 接收。這個 App 裡，輸入框按 Enter 時會發出 `Submit`，主畫面收到後新增一筆待辦：

```rust
pub enum TextInputEvent { Submit, Cancel }
impl EventEmitter<TextInputEvent> for TextInput {}

// 主畫面
cx.subscribe_in(&new_input, window, |this, _, event, window, cx| {
    if let TextInputEvent::Submit = event {
        this.add_todo(window, cx);
    }
})
```

`subscribe_in` 回傳的 `Subscription` 要存起來（我放在 struct 的 `_subscriptions` 欄位），一旦被 drop，訂閱就失效了。

---

## 四、文字輸入框：GPUI 沒有內建

GPUI 只提供繪製和事件的基礎設施，**沒有現成的文字輸入框元件**。好在官方範例 `examples/input.rs` 有一個完整實作，我把它複製成 `src/text_input.rs` 再改成可以重複使用的元件。

它的重點是實作 `EntityInputHandler` trait，讓作業系統的輸入法可以跟元件溝通。注音、拼音這類輸入法在選字時會先產生「組字中」的文字，也就是 `marked_range`，畫面上會顯示底線，選完字才真正寫入。

原本的範例按 Enter 沒有任何作用，我加了一個 `Submit` action。這裡有個中文使用者一定會踩到的坑：**選字時按 Enter，是在確認候選字，不應該把文字送出**。所以要先檢查有沒有組字中的文字：

```rust
fn submit(&mut self, _: &Submit, _: &mut Window, cx: &mut Context<Self>) {
    // 輸入法組字中按 Enter 是在確認選字，不要送出
    if self.marked_range.is_some() {
        return;
    }
    cx.emit(TextInputEvent::Submit);
}
```

另外補了 `set_text()`（編輯時把原本的文字放進去）和 `reset()`（新增後清空），以及 `⌘←`／`⌘→` 跳到行首行尾。

---

## 五、存檔

存檔用 `serde_json` 寫進 `~/Library/Application Support/gpui-todo/todos.json`。**先寫到暫存檔再 rename**，這樣程式在寫入途中當掉，也不會留下寫一半的壞檔：

```rust
pub fn save(todos: &[Todo]) -> io::Result<()> {
    let path = data_file().ok_or_else(|| io::Error::other("找不到 HOME 目錄"))?;
    fs::create_dir_all(path.parent().unwrap())?;
    let json = serde_json::to_string_pretty(todos).map_err(io::Error::other)?;
    let tmp = path.with_extension("json.tmp");
    fs::write(&tmp, json)?;
    fs::rename(tmp, path)
}
```

每次新增、勾選、編輯、刪除後都呼叫一次 `save()`。資料量很小，不需要另外做 debounce。

---

## 六、第二個坑：Rust 2024 的 `impl Trait` lifetime

我把每一列待辦抽成 `render_todo()` 函式，在 `render` 裡這樣呼叫：

```rust
div().children(visible.iter().map(|todo| self.render_todo(todo, cx)))
```

結果編譯失敗：

```
error: captured variable cannot escape `FnMut` closure body
```

原因是 **Rust 2024 edition 的回傳位置 `impl Trait` 預設會捕捉所有 lifetime**。編譯器因此認為回傳的元素借用了 `&self` 和 `cx`，不能從 closure 裡傳出去。實際上回傳的元素是 `'static` 的（listener 都是 `move` closure），只要用 `use<>` 明確表示「不捕捉任何 lifetime」就好：

```rust
fn render_todo(&self, todo: &Todo, cx: &mut Context<Self>) -> impl IntoElement + use<> {
    // ...
}
```

---

## 七、成果

最後的功能：

- 新增：輸入後按 Enter 或「新增」按鈕
- 勾選完成：完成的項目變灰並加刪除線
- 全部勾選或取消
- 雙擊編輯：Enter 儲存、Esc 取消，把文字清空再儲存就是刪除
- 刪除、依「全部／未完成／已完成」篩選、清除已完成
- 自動存檔
- 中文輸入法正常運作

專案結構：

```
src/
├── main.rs        # 主畫面與待辦清單邏輯（約 480 行）
├── text_input.rs  # 文字輸入框，改寫自 gpui 的 examples/input.rs（約 770 行）
└── store.rs       # 讀寫 JSON（約 50 行）
```

可以看出，最花行數的其實是文字輸入框，比整個 Todo 邏輯還多。

---

## 八、學到的事

- **Xcode 26 之後 Metal 編譯器要另外下載**。下載失敗時，GPUI 的 `runtime_shaders` feature 可以先讓專案編譯起來。
- `MobileAssetError.Download Code 48` 這類錯誤出在系統下載服務本身，網路正常也會發生；重啟 `mobileassetd` 或重開機不一定有用。
- GPUI 狀態改了要自己呼叫 `cx.notify()`；可點擊的元素要先 `.id()`；`subscribe` 回傳的 `Subscription` 要存起來。
- GPUI 沒有內建文字輸入框，從官方 `examples/input.rs` 改最快。支援中文時，記得在 Enter 的處理裡先檢查 `marked_range`。
- Rust 2024 的 `impl Trait` 會捕捉所有 lifetime；回傳值沒有借用參數時，加上 `+ use<>`。

## 參考資料

- [GPUI 官網](https://www.gpui.rs/)
- [Zed 原始碼中的 GPUI](https://github.com/zed-industries/zed/tree/main/crates/gpui)，`examples/` 裡有大量範例
- [Rust 2024：RPIT lifetime capture rules](https://doc.rust-lang.org/edition-guide/rust-2024/rpit-lifetime-capture.html)
