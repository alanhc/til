# 把網頁 Todo App 改寫成 SwiftUI + SwiftData，並用命令列跑在模擬器上

今天先用一個 HTML 檔寫了 Todo App，再把它改寫成 SwiftUI 版，最後用命令列把它跑在 iOS 模擬器上。以下是過程中學到的東西。

> 環境：macOS 26、Xcode 27、iOS 27 模擬器（iPhone 17）。

---

## 1. 網頁版：中文輸入法選字時按的 Enter 不要當成送出

用注音或拼音輸入時，選字按的 Enter 也會觸發 `keydown`。判斷 `isComposing` 就能避免把它誤當成送出：

```js
input.addEventListener("keydown", e => {
  if (e.key === "Enter" && !e.isComposing) finish(true);
});
```

> `<form>` 的 `submit` 事件，瀏覽器本來就會等選字完成才觸發；需要自己處理的是直接監聽 `keydown` 的地方。

---

## 2. SwiftData 是 SwiftUI 版的 localStorage

網頁版用 `localStorage` 存成 JSON。SwiftUI 這邊用 SwiftData，只需要三個步驟：

```swift
// ① 宣告模型
@Model
final class Todo {
    var text: String
    var isDone: Bool
    var createdAt: Date
    init(text: String, isDone: Bool = false, createdAt: Date = .now) { ... }
}

// ② 在 App 掛上 container
WindowGroup { ContentView() }
    .modelContainer(for: Todo.self)

// ③ 在 View 裡讀寫
@Environment(\.modelContext) private var context
@Query(sort: \Todo.createdAt) private var todos: [Todo]

context.insert(Todo(text: "買牛奶"))
context.delete(todo)
```

- 預設會**自動儲存**，不需要像網頁版那樣到處呼叫 `save()`。
- `@Query` 的結果會自動更新：資料一變，畫面就會重畫。
- 篩選（全部／未完成／已完成）直接對 `todos` 用 `filter`。資料量小的時候，這比動態改 `@Query` 的條件簡單。

### Preview 要用 in-memory container

```swift
#Preview {
    let container = try! ModelContainer(
        for: Todo.self,
        configurations: ModelConfiguration(isStoredInMemoryOnly: true)
    )
    container.mainContext.insert(Todo(text: "買牛奶"))
    return ContentView().modelContainer(container)
}
```

這樣預覽可以有假資料，也不會動到真正的資料庫。

---

## 3. `@Bindable`：讓每一列都能直接編輯

`@Model` 的物件可以用 `@Bindable` 包起來，再把 `$todo.text` 傳給 `TextField`，打字時就直接改到資料本身：

```swift
struct TodoRow: View {
    @Bindable var todo: Todo
    var body: some View {
        TextField("待辦事項", text: $todo.text)
    }
}
```

網頁版的「雙擊後換成 input，再換回來」那一整套，在這裡一行就做完了。

### 離開編輯時檢查內容：`@FocusState` + `onChange`

為了做到「清空文字就刪除這項」，除了按 Return（`onSubmit`），使用者點到別處的情況也要處理：

```swift
@FocusState private var isEditing: Bool

TextField(...)
    .focused($isEditing)
    .onSubmit(commit)
    .onChange(of: isEditing) { _, editing in
        if !editing { commit() }
    }
```

---

## 4. 跨平台要注意的小地方

這個專案同時支援 iOS、macOS 和 visionOS，所以：

- 刪除同時做了 `.swipeActions`（iOS 往左滑）和 `.contextMenu`（macOS 右鍵）。
- 沒有用 `EditButton`，因為它只在 iOS 上有。
- 空清單用 `ContentUnavailableView` 顯示，三個平台都能用。

---

## 5. 新版 Xcode 的專案格式

`learn.xcodeproj` 裡不再是 `project.pbxproj`，而是一個 **JSON 格式的 `project.xcproj`**：

```json
"files": [
  { "kind": "folder", "path": "learn", "target-membership": [ "learn" ] }
]
```

`learn/` 是同步資料夾，**新增 `.swift` 檔會自動加入 target**，不用再到 Xcode 裡手動加。

---

## 6. 用命令列 build、安裝、啟動、截圖

```bash
# 找出已開機的模擬器
xcrun simctl list devices booted

# build 給指定的模擬器
xcodebuild -project learn.xcodeproj -scheme learn \
  -destination "id=<UDID>" -derivedDataPath /tmp/learn-dd build

# 從 Info.plist 讀出 bundle id
/usr/libexec/PlistBuddy -c "Print CFBundleIdentifier" \
  /tmp/learn-dd/Build/Products/Debug-iphonesimulator/learn.app/Info.plist

# 安裝 → 啟動 → 截圖
xcrun simctl install <UDID> /tmp/learn-dd/Build/Products/Debug-iphonesimulator/learn.app
xcrun simctl launch  <UDID> <bundle-id>
xcrun simctl io      <UDID> screenshot /tmp/shot.png
```

只想確認能不能編譯、不需要簽章時，可以加上：

```bash
xcodebuild ... -destination 'generic/platform=iOS Simulator' build CODE_SIGNING_ALLOWED=NO
```

### 意外發現：模擬器可以沒有視窗

這台 Mac 上找不到 `Simulator.app`，但 `simctl` 照樣可以開機、安裝、啟動 App，甚至截圖。**模擬器裝置和 Simulator 這個「視窗程式」是兩回事**。只想做自動化或截圖的話，不需要那個視窗；要用手點來操作，才需要 Simulator.app，或者從 Xcode 用 ⌘R 執行。

---

## 一句話總結

> 從網頁換到 SwiftUI，最大的差別是「狀態綁定」：`@Model` + `@Query` + `@Bindable` 取代了手動 `save()`、`render()` 和 DOM 操作，程式碼少很多，資料也不容易和畫面不同步。
