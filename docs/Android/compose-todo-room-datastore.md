# 用 Jetpack Compose 寫 Todo App：Room 3、DataStore 與三層測試

這篇記錄我用 Jetpack Compose 從零寫一個待辦事項 App 的過程。第一版先用 SharedPreferences 存成 JSON 讓 App 能動；接著把清單換成 Room、把篩選條件交給 DataStore；最後補上三層測試：在電腦上跑的 ViewModel 單元測試，以及跑在模擬器上的 DAO 測試和 Compose UI 測試。每一步都順便記下踩到的坑。

> 環境：Android Studio 內建 JDK、AGP 9.5、Kotlin 2.2.10（AGP 9 內建 Kotlin，不用另外套 `kotlin-android` 外掛）、Compose BOM 2026.02.01、Room 3.0.3、DataStore 1.3.0、KSP 2.3.16。

---

## 一、App 的分層

最後的結構長這樣：

```text
todo/
├── Todo.kt               // 資料：@Entity + 篩選 enum
├── TodoDao.kt            // Room：用 SQL 定義怎麼讀寫
├── TodoDatabase.kt       // Room：資料庫本體（全 App 共用一個）
├── FilterPreferences.kt  // DataStore：記住篩選條件
├── TodoViewModel.kt      // 狀態與操作，畫面只跟它要資料
└── TodoScreen.kt         // Compose 畫面（無狀態，靠參數和 callback）
```

畫面是**無狀態**的，所有資料和操作都從參數傳進來：

```kotlin
@Composable
fun TodoScreen(
    todos: List<Todo>,
    filter: TodoFilter,
    onAdd: (String) -> Unit,
    onToggle: (Long) -> Unit,
    onRename: (Long, String) -> Unit,
    onDelete: (Long) -> Unit,
    onFilterChange: (TodoFilter) -> Unit,
    onClearCompleted: () -> Unit,
)
```

外面再包一層 `TodoApp()`，負責從 ViewModel 拿狀態接上去。好處是後面兩次換儲存方式時，**`TodoScreen.kt` 一行都沒改**，`@Preview` 也可以直接塞假資料。

---

## 二、三種存法怎麼選

| 存法 | 適合 | 不適合 |
|---|---|---|
| SharedPreferences | 舊 API，少量鍵值 | 讀寫可能卡住主執行緒；存清單得自己整包轉 JSON |
| Preferences DataStore | 少量設定（篩選條件、深色模式、語言） | 不能查詢；每次改動都把整個檔案重寫 |
| Room | 很多筆、要查詢或排序的資料 | 設定較多（KSP、Entity、DAO、Database），改欄位要寫 migration |

結論：**清單放 Room，設定放 DataStore**，一個 App 同時用兩種很正常。

---

## 三、Room 3：跟網路上 Room 2 教學不一樣的地方

Room 3 把底層換成 KMP 風格的 SQLite driver API，從 2.x 升上來有幾個明顯差異：

1. **套件名稱改了**：Maven group 是 `androidx.room3`，程式裡是 `import androidx.room3.*`。
2. **DAO 只能寫非同步的版本**：函式要嘛是 `suspend`，要嘛回傳 `Flow` 這類可觀察的型別，不能再寫會卡住執行緒的版本。
3. **要指定 SQLite driver**：`setDriver(...)`。我用 `AndroidSQLiteDriver()`，也就是系統內建的 SQLite，不用多包一份 native library。

### Gradle 設定

```toml
# gradle/libs.versions.toml
[versions]
ksp = "2.3.16"
room = "3.0.3"

[libraries]
androidx-room-runtime = { group = "androidx.room3", name = "room3-runtime", version.ref = "room" }
androidx-room-compiler = { group = "androidx.room3", name = "room3-compiler", version.ref = "room" }

[plugins]
ksp = { id = "com.google.devtools.ksp", version.ref = "ksp" }
```

```kotlin
// app/build.gradle.kts
plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.compose)
    alias(libs.plugins.ksp)
}

dependencies {
    implementation(libs.androidx.room.runtime)
    ksp(libs.androidx.room.compiler)
}
```

KSP 2.3.x 已經跟 Kotlin 版本脫鉤，可以搭配 AGP 9 內建的 Kotlin 直接用。根目錄的 `build.gradle.kts` 也要加一行 `alias(libs.plugins.ksp) apply false`。

### Entity、DAO、Database

```kotlin
@Entity(tableName = "todos")
data class Todo(
    @PrimaryKey(autoGenerate = true) val id: Long = 0,
    val title: String,
    val done: Boolean = false,
)
```

`id` 預設給 `0`，新增時 Room 會自動產生真正的 id。

```kotlin
@Dao
interface TodoDao {
    @Query("SELECT * FROM todos ORDER BY id")
    fun observeAll(): Flow<List<Todo>>

    @Insert
    suspend fun insert(todo: Todo)

    @Query("UPDATE todos SET done = NOT done WHERE id = :id")
    suspend fun toggle(id: Long)

    @Query("UPDATE todos SET title = :title WHERE id = :id")
    suspend fun rename(id: Long, title: String)

    @Query("DELETE FROM todos WHERE id = :id")
    suspend fun delete(id: Long)

    @Query("DELETE FROM todos WHERE done = 1")
    suspend fun clearCompleted()
}
```

更新可以直接寫 SQL，例如 `done = NOT done`，不用先把資料讀出來改完再寫回去。

```kotlin
@Database(entities = [Todo::class], version = 1, exportSchema = false)
abstract class TodoDatabase : RoomDatabase() {
    abstract fun todoDao(): TodoDao

    companion object {
        @Volatile private var instance: TodoDatabase? = null

        fun getInstance(context: Context): TodoDatabase =
            instance ?: synchronized(this) {
                instance ?: Room.databaseBuilder<TodoDatabase>(context.applicationContext, "todo.db")
                    .setDriver(AndroidSQLiteDriver())
                    .build()
                    .also { instance = it }
            }
    }
}
```

編譯後到 `app/build/generated/ksp/` 看得到 `TodoDao_Impl.kt` 和 `TodoDatabase_Impl.kt`，這就是 Room 幫你產生的實作。

> **之後改了 `Todo` 的欄位**，要把 `version` 加 1 並寫 migration，否則 App 一打開就閃退。開發期間也可以直接移除 App 重裝。

---

## 四、讓畫面跟著資料庫自動更新

ViewModel 直接把 DAO 的 `Flow` 轉成 `StateFlow`：

```kotlin
val todos: StateFlow<List<Todo>> = dao.observeAll().stateIn(
    scope = viewModelScope,
    started = SharingStarted.WhileSubscribed(5_000),
    initialValue = emptyList(),
)

fun toggle(id: Long) {
    viewModelScope.launch { dao.toggle(id) }
}
```

- 寫入後**不用手動刷新**：Room 偵測到 `todos` 資料表變了，`observeAll()` 就會再推送一次最新清單，畫面跟著重組。
- `WhileSubscribed(5_000)`：沒人觀察時就停止收集，省資源；保留 5 秒是為了旋轉螢幕時 Activity 重建，不用重新查詢。
- 代價：第一個畫面會先顯示 `initialValue`。我的空清單會先顯示「還沒有待辦事項」，資料讀完才換成真的清單，看起來會閃一下。

---

## 五、DataStore 記住篩選條件

```kotlin
// 頂層 delegate：確保同一個檔案只有一個 DataStore 實例
private val Context.settingsDataStore: DataStore<Preferences> by preferencesDataStore(name = "settings")

class FilterPreferences(context: Context) : FilterStore {
    private val dataStore = context.applicationContext.settingsDataStore

    override val filter: Flow<TodoFilter> = dataStore.data.map { prefs ->
        prefs[FILTER_KEY]
            ?.let { name -> TodoFilter.entries.firstOrNull { it.name == name } }
            ?: TodoFilter.ALL
    }

    override suspend fun setFilter(filter: TodoFilter) {
        dataStore.edit { prefs -> prefs[FILTER_KEY] = filter.name }
    }

    private companion object {
        val FILTER_KEY = stringPreferencesKey("todo_filter")
    }
}
```

幾個重點：

- **同一個檔案不能開兩個 DataStore**，否則會丟例外。用頂層的 `preferencesDataStore` delegate 是官方建議的寫法。
- enum 存成 `name` 字串，讀回時**找不到對應的值就給預設值**。以後改了 enum 名稱，舊資料也不會讓 App 壞掉。
- ViewModel 一樣用 `stateIn` 把它轉成 `StateFlow`，點分頁時呼叫 `setFilter` 寫入，畫面再從 Flow 收到新值。資料只有一個來源，不會兩邊不同步。

---

## 六、為了能測試：依賴從外面傳進來

第一版的 ViewModel 是 `AndroidViewModel`，在裡面自己建立資料庫和 DataStore，測試時根本換不掉。改成從建構子傳進來：

```kotlin
class TodoViewModel(
    private val dao: TodoDao,
    private val filterStore: FilterStore,
) : ViewModel() {
    // ...

    companion object {
        val Factory = viewModelFactory {
            initializer {
                val app = checkNotNull(this[APPLICATION_KEY])
                TodoViewModel(
                    dao = TodoDatabase.getInstance(app).todoDao(),
                    filterStore = FilterPreferences(app),
                )
            }
        }
    }
}
```

```kotlin
@Composable
fun TodoApp(viewModel: TodoViewModel = viewModel(factory = TodoViewModel.Factory)) { ... }
```

DAO 本來就是 interface；DataStore 則多包一層 `FilterStore` 介面。正式執行時由 `Factory` 給真的 Room 和 DataStore，測試時就能塞假的。

---

## 七、ViewModel 單元測試（`src/test`，在電腦上跑）

### 假物件

用 `MutableStateFlow` 模擬 DAO，資料一改就推送，行為跟 Room 的 `Flow` 一樣：

```kotlin
class FakeTodoDao(initial: List<Todo> = emptyList()) : TodoDao {
    val todos = MutableStateFlow(initial)
    private var nextId = (initial.maxOfOrNull { it.id } ?: 0) + 1

    override fun observeAll(): Flow<List<Todo>> = todos
    override suspend fun insert(todo: Todo) { todos.update { it + todo.copy(id = nextId++) } }
    override suspend fun toggle(id: Long) {
        todos.update { list -> list.map { if (it.id == id) it.copy(done = !it.done) else it } }
    }
    // rename / delete / clearCompleted 同理
}
```

### 換掉 Main dispatcher

`viewModelScope` 跑在 `Dispatchers.Main` 上，但電腦上沒有 Android 主執行緒，所以要用 JUnit rule 在每個測試前換成測試用的 dispatcher：

```kotlin
class MainDispatcherRule(
    val testDispatcher: TestDispatcher = UnconfinedTestDispatcher(),
) : TestWatcher() {
    override fun starting(description: Description) = Dispatchers.setMain(testDispatcher)
    override fun finished(description: Description) = Dispatchers.resetMain()
}
```

依賴是 `testImplementation("org.jetbrains.kotlinx:kotlinx-coroutines-test")`。**版本要跟專案實際解析到的 coroutines 版本一樣**，可以用 `./gradlew :app:dependencies --configuration debugUnitTestRuntimeClasspath` 查。

### 最容易卡住的地方：`WhileSubscribed` 沒人觀察就不更新

`todos` 用了 `WhileSubscribed`，如果測試只是讀 `viewModel.todos.value`，**沒有人在觀察，上游根本不會開始收集**，讀到的永遠是 `emptyList()`。解法是在背景開一個觀察者，測試結束時自動取消：

```kotlin
private fun <T> TestScope.keepCollecting(flow: StateFlow<T>) {
    backgroundScope.launch(UnconfinedTestDispatcher(testScheduler)) { flow.collect {} }
}

@Test
fun add_insertsTrimmedTitle() = runTest {
    val viewModel = TodoViewModel(FakeTodoDao(), FakeFilterStore())
    keepCollecting(viewModel.todos)

    viewModel.add("  買牛奶  ")

    assertEquals(listOf("買牛奶"), viewModel.todos.value.map { it.title })
}
```

我寫了 11 個測試，涵蓋：讀取既有資料、新增時去掉前後空白、空白內容不新增、勾選只影響那一筆、修改、刪除、清除已完成、篩選預設值、讀回上次存的篩選、切換篩選會寫進 DataStore。

---

## 八、DAO 測試（`src/androidTest`，在模擬器上跑）

ViewModel 測試用的是假 DAO，**SQL 寫錯它抓不到**。要測真的 SQL，就在裝置上開一個只存在記憶體裡的資料庫：

```kotlin
@RunWith(AndroidJUnit4::class)
class TodoDaoTest {
    private lateinit var db: TodoDatabase
    private lateinit var dao: TodoDao

    @Before
    fun createDb() {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        db = Room.inMemoryDatabaseBuilder<TodoDatabase>(context)
            .setDriver(AndroidSQLiteDriver()) // 跟正式 App 用同一個 driver
            .build()
        dao = db.todoDao()
    }

    @After
    fun closeDb() = db.close()

    private suspend fun all() = dao.observeAll().first()

    @Test
    fun clearCompleted_removesOnlyDoneRows() = runTest {
        dao.insert(Todo(title = "A", done = true))
        dao.insert(Todo(title = "B"))
        dao.insert(Todo(title = "C", done = true))

        dao.clearCompleted()

        assertEquals(listOf("B"), all().map { it.title })
    }
}
```

- 每個測試都是全新的空資料庫，`@After` 關掉後就消失，測試之間互不影響。
- `androidTest` 也要加 `androidTestImplementation(kotlinx-coroutines-test)` 才能用 `runTest`。

### 測「Flow 會自動更新」時要注意順序

這是整個 App 會自動更新畫面的關鍵，值得單獨測。但如果直接開始收集然後馬上寫入，**初始查詢和寫入誰先執行不一定**，測試會時好時壞。正確做法是先確定收到初始的空清單，再寫入：

```kotlin
@Test
fun observeAll_emitsNewListAfterEachWrite() = runTest {
    val emissions = Channel<List<Todo>>(Channel.UNLIMITED)
    backgroundScope.launch { dao.observeAll().collect { emissions.send(it) } }

    assertEquals(emptyList<Todo>(), emissions.receive()) // 確定已經在觀察了

    dao.insert(Todo(title = "A"))
    val afterInsert = emissions.receive()
    assertEquals(listOf("A"), afterInsert.map { it.title })

    dao.toggle(afterInsert.single().id)
    assertEquals(listOf(true), emissions.receive().map { it.done })
}
```

8 個 DAO 測試涵蓋：空資料庫、自動產生 id 且照 id 排序、勾選、修改、不存在的 id 不影響其他資料、刪除、清除已完成，以及上面這個自動更新。

---

## 九、Compose UI 測試（`src/androidTest`，在模擬器上跑）

第一節把 `TodoScreen` 寫成無狀態，這時候就派上用場了：UI 測試**只測畫面本身**，直接把假資料傳進去，再檢查兩件事——

1. 給定這些資料，畫面顯示得對不對。
2. 使用者操作後，有沒有用正確的參數呼叫 callback。

不碰 ViewModel、Room 和 DataStore，所以跑起來快又穩定。依賴在專案範本裡就有：`androidTestImplementation(ui-test-junit4)` 和 `debugImplementation(ui-test-manifest)`。

### 把 callback 的呼叫記下來

```kotlin
@RunWith(AndroidJUnit4::class)
class TodoScreenTest {
    @get:Rule
    val composeRule = createComposeRule()

    private class Calls {
        val added = mutableListOf<String>()
        val toggled = mutableListOf<Long>()
        val renamed = mutableListOf<Pair<Long, String>>()
        // deleted / filters / clearCompleted 同理
    }

    private fun setScreen(todos: List<Todo>, filter: TodoFilter = TodoFilter.ALL): Calls {
        val calls = Calls()
        composeRule.setContent {
            LearnandroidTheme {
                TodoScreen(
                    todos = todos,
                    filter = filter,
                    onAdd = { calls.added += it },
                    onToggle = { calls.toggled += it },
                    onRename = { id, title -> calls.renamed += id to title },
                    // ...
                )
            }
        }
        return calls
    }
}
```

```kotlin
@Test
fun clickingAdd_callsOnAddAndClearsInput() {
    val calls = setScreen(todos = emptyList())

    composeRule.onNode(addField).performTextInput("買牛奶")
    composeRule.onNodeWithText("新增").performClick()

    assertEquals(listOf("買牛奶"), calls.added)
}
```

### 不加 testTag，也能找到「某一列」的按鈕

每一列都是 `[勾選框][標題][刪除]`，畫面上有好幾個「刪除」。與其在正式程式碼裡加 `testTag`，不如用**「旁邊有這個標題」**來組合 matcher：

```kotlin
private fun checkboxOf(title: String) =
    composeRule.onNode(isToggleable() and hasAnySibling(hasText(title)))

private fun deleteButtonOf(title: String) =
    composeRule.onNode(hasText("刪除") and hasAnySibling(hasText(title)))

// 新增用的輸入框 vs 編輯對話框裡的輸入框
private val addField = hasSetTextAction() and !hasAnyAncestor(isDialog())
private val dialogField = hasSetTextAction() and hasAnyAncestor(isDialog())
```

`FilterChip` 本身就帶有 selected 的語意，可以直接 `assertIsSelected()`；`Checkbox` 用 `assertIsOn()`／`assertIsOff()`。

### 坑一：`assertTextEquals("")` 會把提示文字也算進去

想驗證「新增後輸入框被清空」，直覺寫 `assertTextEquals("")`，結果失敗。錯誤訊息裡看得到原因：

```text
EditableText = ''
Text = '[要做什麼？]'
```

輸入框確實清空了，但 `assertTextEquals` 比對的是 `Text + EditableText`，**placeholder 也算在 `Text` 裡**。改成只看使用者輸入的內容：

```kotlin
composeRule.onNode(addField)
    .assert(SemanticsMatcher.expectValue(SemanticsProperties.EditableText, AnnotatedString("")))
```

### 坑二：專案範本附的 Espresso 在新版 Android 上全滅

第一次跑，17 個 UI 測試**全部**失敗，而且錯誤跟測試內容無關：

```text
java.lang.NoSuchMethodException: android.hardware.input.InputManager.getInstance []
    at androidx.test.espresso.Espresso.onIdle(...)
    at androidx.compose.ui.test.EspressoLink.runUntilIdle(...)
```

Compose 測試底層會透過 Espresso 等待畫面閒置，而新專案範本附的 `espresso-core` 3.5.1 還在呼叫新版 Android 已經拿掉的 hidden API。把 `espresso-core` 升到 3.7.0、`androidx.test.ext:junit` 升到 1.3.0 就好了。**同一個專案的 DAO 測試沒事**，因為它不經過 Espresso——所以看到「只有 UI 測試全滅」時，先懷疑測試函式庫版本。

### 測「狀態改變後畫面會重組」

上面的測試都只檢查 callback 有沒有被呼叫。另外寫一個讓 callback **真的改狀態**的測試，模擬 ViewModel 推送新清單，確認畫面會跟著更新：

```kotlin
var todos by mutableStateOf(listOf<Todo>())
composeRule.setContent {
    TodoScreen(
        todos = todos,
        onAdd = { todos = todos + Todo(nextId++, it) },
        onToggle = { id -> todos = todos.map { if (it.id == id) it.copy(done = !it.done) else it } },
        // ...
    )
}
```

17 個 UI 測試涵蓋：空清單提示、勾選狀態與剩餘數量、三種篩選與「分類沒有項目」提示、點分頁、沒打字時「新增」按鈕不能按、按鈕和鍵盤完成鍵都能新增、勾選／刪除傳出正確 id、沒有已完成項目時「清除已完成」不能按、編輯對話框的儲存／空白不能存／取消，以及上面這個重組測試。

### 三層測試的分工

| | ViewModel 測試（`test/`） | DAO 測試（`androidTest/`） | UI 測試（`androidTest/`） |
|---|---|---|---|
| 在哪跑 | 電腦上，約 1 秒 | 模擬器或手機 | 模擬器或手機 |
| 用什麼 | 假的 DAO、假的 DataStore | 真的 Room 和 SQLite | 只有畫面，資料和 callback 都是假的 |
| 抓什麼錯 | 邏輯：沒去掉空白、空內容沒擋掉 | SQL：條件寫錯、刪錯資料 | 畫面：篩選顯示錯、按鈕該停用沒停用、callback 傳錯 id |

---

## 十、怎麼確定測試真的有用

測試全綠不代表它抓得到錯。我的做法是**故意把程式改壞，確認測試會失敗，再改回來**：

- 把 `add()` 裡的 `trim()` 拿掉 → ViewModel 測試失敗。
- 把 `DELETE FROM todos WHERE done = 1` 改成 `done = 0` → DAO 測試失敗。
- 把「未完成」篩選的 `filterNot { it.done }` 改成 `filter { it.done }` → 2 個 UI 篩選測試失敗。

三次都確實失敗了，改回去後又全部通過。這比單純看到測試全綠更能讓人放心。

---

## 十一、開發環境的小雜事

- 系統沒裝 Java 時，在終端機跑 Gradle 會出現 `Unable to locate a Java Runtime`。可以直接借用 Android Studio 內建的 JDK：

  ```sh
  JAVA_HOME="/Applications/Android Studio.app/Contents/jbr/Contents/Home" ./gradlew testDebugUnitTest
  ```

- 不開模擬器視窗也能跑 instrumented test：

  ```sh
  emulator -avd <AVD 名稱> -no-window -no-audio -no-boot-anim &
  adb wait-for-device
  ./gradlew connectedDebugAndroidTest
  adb emu kill
  ```

- 只跑某一個測試類別：

  ```sh
  ./gradlew connectedDebugAndroidTest \
    -Pandroid.testInstrumentationRunnerArguments.class=<package>.TodoDaoTest
  ```

---

## 下一步

- Room migration 練習：幫 `Todo` 加一個「建立時間」欄位，寫 `version = 2` 的 migration 並測試它。
- 解決啟動時先閃一下空畫面：讓 `StateFlow` 的初始值是「載入中」，而不是空清單。

## 參考資料

- [Save data in a local database using Room](https://developer.android.com/training/data-storage/room)
- [Migrate from Room 2 to Room 3](https://developer.android.com/training/data-storage/room/migration-2-to-3)
- [App architecture: DataStore](https://developer.android.com/topic/libraries/architecture/datastore)
- [Testing Kotlin coroutines on Android](https://developer.android.com/kotlin/coroutines/test)
- [Test your Compose layout](https://developer.android.com/develop/ui/compose/testing)
