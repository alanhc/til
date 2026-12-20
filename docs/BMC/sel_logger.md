# phosphor-sel-logger

OpenBMC 服務，負責產生並維護 **IPMI SEL**（System Event Log）——BMC 記錄硬體事件（感測器越限、power 事件等）的標準紀錄，供 `ipmitool sel` 這類傳統工具查詢。

運作方式：
- 監聽 D-Bus 上的事件（sensor threshold、Host 狀態、watchdog 逾時等，每種都是 build 選項 `log-threshold`／`log-pulse`／`log-watchdog`…，平台不一定全開），以及接受其他服務呼叫 `IpmiSelAdd` 直接新增。
- 把事件寫成 IPMI SEL entry（含 sensor type、event data、時間戳）。
- 對外經 IPMI SEL 指令存取；OpenBMC 也可把事件對映到 Redfish LogService。

常見操作：

```bash
ipmitool sel list
ipmitool sel clear
```

- `/xyz/openbmc_project/Logging/IPMI` 是 sel-logger 提供 `IpmiSelAdd` method 的 object，不是存放紀錄的地方。紀錄寫到哪裡看 build 選項：開 `send-to-logger` 就呼叫 phosphor-logging 的 `Create`，變成 `/xyz/openbmc_project/logging/entry/<N>`，SEL 欄位放在 `AdditionalData`；沒開則寫進 journal。

與 phosphor-logging 的差異：後者是通用的 OpenBMC event/error log，sel-logger 專責產生「IPMI 相容」的 SEL 格式；開了 `send-to-logger` 時，sel-logger 的輸出就存在 phosphor-logging 裡。至於 `ipmitool sel list` 看不看得到，還要看平台 ipmid 的 SEL 實作從哪裡讀。

在 QEMU 上用 `busctl monitor` 追 sel-logger 的實測（訂閱規則、`Create` 內容、ipmid 怎麼讀、IPMI SEL 為何是空的）見 [Linux/D-Bus](../Linux/dbus.md) 的「sel-logger 怎麼寫 SEL」一節。

參考：https://github.com/openbmc/phosphor-sel-logger

相關筆記：event_log、ipmi、redfish。
