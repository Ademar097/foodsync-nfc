package com.example.myfirstapp.ui.viewmodel

import android.app.Application
import android.content.Intent
import android.nfc.Tag
import android.util.Log
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import com.example.myfirstapp.data.model.ParsedTag
import com.example.myfirstapp.data.model.ServerPairingInfo
import com.example.myfirstapp.data.model.TagPayloadParser
import com.example.myfirstapp.network.ApiResult
import com.example.myfirstapp.network.ContainerInfo
import com.example.myfirstapp.network.ContainerItemDto
import com.example.myfirstapp.network.ContainerItemsResponse
import com.example.myfirstapp.network.PrepBatchDto
import com.example.myfirstapp.network.PrepListResponse
import com.example.myfirstapp.network.ReceiveItemPayload
import com.example.myfirstapp.network.RemoteSyncService
import com.example.myfirstapp.network.StocktakeItemPayload
import com.example.myfirstapp.network.UnitDto
import com.example.myfirstapp.network.UnitLookupResponse
import com.example.myfirstapp.nfc.NfcHelper
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

data class TagScanEvent(
    val parsed: ParsedTag,
    val source: String = "NFC"
)

/** 貼紙中心「嚴格單次綁定」待命任務（改由後端以實體 NFC 硬體 UID 鎖定 1 對 1，禁止覆寫與混綁） */
data class PendingNfcWrite(
    val targetType: String, // "container" | "unit" | "prep"
    val targetId: String,
    val payload: String,
    val displayLabel: String
)

/** 進貨或備料完成後，等待掃描「預製空白 QR / NFC 貼紙」立即綁定目標 */
data class PendingTagBind(
    val targetType: String, // "unit" | "prep" | "container"
    val targetId: String,
    val label: String
)

class MainViewModel(application: Application) : AndroidViewModel(application) {

    companion object {
        private const val TAG = "MainViewModel"
    }

    val remoteSyncService = RemoteSyncService(application)

    private val _isBackendConnected = MutableStateFlow(false)
    val isBackendConnected: StateFlow<Boolean> = _isBackendConnected.asStateFlow()

    private val _isSseLive = MutableStateFlow(false)
    val isSseLive: StateFlow<Boolean> = _isSseLive.asStateFlow()

    private val _pendingQueueCount = MutableStateFlow(remoteSyncService.getOfflineQueue().size)
    val pendingQueueCount: StateFlow<Int> = _pendingQueueCount.asStateFlow()

    private val _containers = MutableStateFlow(remoteSyncService.getCachedContainers())
    val containers: StateFlow<List<ContainerInfo>> = _containers.asStateFlow()

    private val _allItems = MutableStateFlow<List<ContainerItemDto>>(emptyList())
    val allItems: StateFlow<List<ContainerItemDto>> = _allItems.asStateFlow()

    private val _activeUnits = MutableStateFlow<List<UnitDto>>(emptyList())
    val activeUnits: StateFlow<List<UnitDto>> = _activeUnits.asStateFlow()

    private val _stocktakeData = MutableStateFlow<ContainerItemsResponse?>(null)
    val stocktakeData: StateFlow<ContainerItemsResponse?> = _stocktakeData.asStateFlow()

    private val _receiveData = MutableStateFlow<ContainerItemsResponse?>(null)
    val receiveData: StateFlow<ContainerItemsResponse?> = _receiveData.asStateFlow()

    private val _prepData = MutableStateFlow<PrepListResponse?>(null)
    val prepData: StateFlow<PrepListResponse?> = _prepData.asStateFlow()

    private val _toastMessage = MutableSharedFlow<String>(extraBufferCapacity = 4)
    val toastMessage: SharedFlow<String> = _toastMessage.asSharedFlow()

    private val _pinRequiredEvent = MutableSharedFlow<Unit>(extraBufferCapacity = 1)
    val pinRequiredEvent: SharedFlow<Unit> = _pinRequiredEvent.asSharedFlow()

    private val _scanEvent = MutableSharedFlow<TagScanEvent>(extraBufferCapacity = 2)
    val scanEvent: SharedFlow<TagScanEvent> = _scanEvent.asSharedFlow()

    // 掃到已綁定單瓶 / 備料 -> 直接開操作視窗
    private val _scannedUnitPopup = MutableSharedFlow<UnitLookupResponse>(extraBufferCapacity = 1)
    val scannedUnitPopup: SharedFlow<UnitLookupResponse> = _scannedUnitPopup.asSharedFlow()

    private val _scannedPrepPopup = MutableSharedFlow<PrepBatchDto>(extraBufferCapacity = 1)
    val scannedPrepPopup: SharedFlow<PrepBatchDto> = _scannedPrepPopup.asSharedFlow()

    // 掃到「尚未綁定」的預製貼紙 (FS:T001 / UID-xxxx) -> 直接開一鍵綁定視窗！
    private val _unboundTagScanned = MutableSharedFlow<String>(extraBufferCapacity = 1)
    val unboundTagScanned: SharedFlow<String> = _unboundTagScanned.asSharedFlow()

    // 貼紙寫入頁的 NFC 寫入模式
    @Volatile
    var pendingNfcWrite: PendingNfcWrite? = null

    private val _nfcWriteResult = MutableSharedFlow<Pair<PendingNfcWrite, NfcHelper.WriteResult>>(extraBufferCapacity = 1)
    val nfcWriteResult: SharedFlow<Pair<PendingNfcWrite, NfcHelper.WriteResult>> = _nfcWriteResult.asSharedFlow()

    // 進貨／備料精靈等待「掃描一張預製 QR/NFC 貼紙進行綁定」
    @Volatile
    var pendingTagBind: PendingTagBind? = null

    private val _tagBindWizardResult = MutableSharedFlow<Pair<Boolean, String>>(extraBufferCapacity = 1)
    val tagBindWizardResult: SharedFlow<Pair<Boolean, String>> = _tagBindWizardResult.asSharedFlow()

    private var sseJob: Job? = null
    private var currentStocktakeCode: String = "c5"
    private var currentReceiveCode: String = "c5"
    @Volatile
    private var lastNfcKey: String = ""
    @Volatile
    private var lastNfcTimeMs: Long = 0L
    @Volatile
    private var nfcBusy: Boolean = false

    init {
        refreshAllActive(silent = true)
    }

    // ── SSE 雙向即時同步與離線補傳 ────────────────────────────────────────────

    fun startRealtimeSync() {
        if (sseJob?.isActive == true) return
        sseJob = viewModelScope.launch {
            remoteSyncService.listenSseLoop(
                onConnectedChange = { live ->
                    _isSseLive.value = live
                    if (live) {
                        _isBackendConnected.value = true
                        flushOfflineQueue(silentIfEmpty = true)
                    }
                },
                onUpdateEvent = { eventType ->
                    Log.d(TAG, "收到 SSE 即時推播: $eventType")
                    refreshAllActive(silent = true)
                }
            )
        }
    }

    fun stopRealtimeSync() {
        sseJob?.cancel()
        sseJob = null
        _isSseLive.value = false
    }

    fun restartRealtimeSync() {
        stopRealtimeSync()
        startRealtimeSync()
    }

    fun flushOfflineQueue(silentIfEmpty: Boolean = false) {
        viewModelScope.launch {
            val before = remoteSyncService.getOfflineQueue().size
            if (before == 0) {
                _pendingQueueCount.value = 0
                if (!silentIfEmpty) _toastMessage.emit("✅ 目前沒有離線待同步項目")
                return@launch
            }
            val (sent, left) = remoteSyncService.flushOfflineQueue()
            _pendingQueueCount.value = left
            if (sent > 0) {
                _toastMessage.emit("☁️ 已自動補傳 $sent 筆離線紀錄至 Web 後台！")
                refreshAllActive(silent = true)
            } else if (!silentIfEmpty) {
                _toastMessage.emit("⚠️ 仍有 $left 筆離線資料等待連線")
            }
        }
    }

    fun refreshAllActive(silent: Boolean = true) {
        refreshContainers(silent = silent)
        loadStocktakeContainer(currentStocktakeCode, silentError = true)
        loadReceiveContainer(currentReceiveCode, silentError = true)
        loadPrepList(silentError = true)
        loadActiveUnits()
        loadAllItems()
    }

    // ── 連線設定 ──────────────────────────────────────────────────────────────

    fun getServerUrl(): String = remoteSyncService.getServerUrl()
    fun getApiPin(): String = remoteSyncService.getApiPin()
    fun getOperatorName(): String = remoteSyncService.getOperatorName()

    fun updateConnectionSettings(url: String, pin: String?, operatorName: String?) {
        if (url.isNotBlank()) remoteSyncService.setServerUrl(url)
        remoteSyncService.setApiPin(pin)
        remoteSyncService.setOperatorName(operatorName)
        restartRealtimeSync()
        refreshAllActive(silent = false)
    }

    fun applyServerPairingFromQr(rawText: String): Boolean {
        val pairing = ServerPairingInfo.parse(rawText) ?: return false
        remoteSyncService.setServerUrl(pairing.baseUrl)
        if (pairing.pin != null) remoteSyncService.setApiPin(pairing.pin)
        viewModelScope.launch {
            val pinNote = if (pairing.pin != null) "（含安全 PIN）" else ""
            _toastMessage.emit("🔗 已綁定伺服器並啟動即時同步：${pairing.baseUrl}$pinNote")
        }
        restartRealtimeSync()
        refreshAllActive(silent = false)
        return true
    }

    // ── 容器與基礎清單 ────────────────────────────────────────────────────────

    fun refreshContainers(silent: Boolean = false) {
        viewModelScope.launch {
            when (val res = remoteSyncService.fetchContainers()) {
                is ApiResult.Success -> {
                    _isBackendConnected.value = true
                    _containers.value = res.data
                    if (!silent) _toastMessage.emit("🟢 已即時同步 ${res.data.size} 個分區")
                }
                is ApiResult.Error -> {
                    _isBackendConnected.value = false
                    if (!silent) _toastMessage.emit("⚠️ ${res.message}")
                }
                else -> {}
            }
        }
    }

    fun loadAllItems() {
        viewModelScope.launch {
            when (val res = remoteSyncService.fetchAllItems()) {
                is ApiResult.Success -> _allItems.value = res.data
                else -> {}
            }
        }
    }

    fun loadActiveUnits() {
        viewModelScope.launch {
            when (val res = remoteSyncService.fetchUnits("active")) {
                is ApiResult.Success -> _activeUnits.value = res.data
                else -> {}
            }
        }
    }

    fun toggleContainerDetailMode(code: String, detailMode: Boolean? = null, receiveDetailMode: Boolean? = null) {
        viewModelScope.launch {
            when (val res = remoteSyncService.toggleContainerMode(code, detailMode, receiveDetailMode)) {
                is ApiResult.Success -> {
                    _isBackendConnected.value = true
                    val label = if (detailMode != null) {
                        "分區 [${res.data.name}] 細項盤點模式已${if (res.data.detailMode) "開啟" else "關閉"}"
                    } else {
                        "分區 [${res.data.name}] 進貨細項已${if (res.data.receiveDetailMode) "開啟" else "關閉"}"
                    }
                    _toastMessage.emit(label)
                    refreshAllActive(silent = true)
                }
                is ApiResult.Error -> {
                    if (res.pinRequired) _pinRequiredEvent.emit(Unit)
                    _toastMessage.emit("❌ ${res.message}")
                }
                else -> {}
            }
        }
    }

    // ── 預製貼紙綁定方法 (Scan-to-Bind) ───────────────────────────────────────

    fun bindTagToExisting(tagCode: String, targetType: String, targetId: String, onComplete: (Boolean, String) -> Unit = { _, _ -> }) {
        viewModelScope.launch {
            val op = remoteSyncService.getOperatorName().ifBlank { "現場人員 (App)" }
            when (val res = remoteSyncService.bindTagToExisting(tagCode, targetType, targetId, op)) {
                is ApiResult.Success -> {
                    _toastMessage.emit("🏷️ ${res.message}")
                    refreshAllActive(silent = true)
                    onComplete(true, res.message)
                }
                is ApiResult.Error -> {
                    if (res.pinRequired) _pinRequiredEvent.emit(Unit)
                    _toastMessage.emit("❌ ${res.message}")
                    onComplete(false, res.message)
                }
                else -> onComplete(false, "綁定失敗")
            }
        }
    }

    fun bindTagCreateUnit(tagCode: String, itemId: String, expiryDate: String, note: String = "", onComplete: (Boolean) -> Unit = {}) {
        viewModelScope.launch {
            val op = remoteSyncService.getOperatorName().ifBlank { "進貨人員 (App)" }
            when (val res = remoteSyncService.bindTagCreateUnit(tagCode, itemId, expiryDate, note, op)) {
                is ApiResult.Success -> {
                    _toastMessage.emit("🍾 ${res.message}")
                    refreshAllActive(silent = true)
                    onComplete(true)
                }
                is ApiResult.Error -> {
                    if (res.pinRequired) _pinRequiredEvent.emit(Unit)
                    _toastMessage.emit("❌ ${res.message}")
                    onComplete(false)
                }
                else -> onComplete(false)
            }
        }
    }

    fun bindTagCreatePrep(
        tagCode: String,
        name: String,
        containerCode: String,
        quantity: Double,
        unit: String,
        madeDate: String,
        expiryDate: String,
        note: String = "",
        onComplete: (Boolean) -> Unit = {}
    ) {
        viewModelScope.launch {
            val op = remoteSyncService.getOperatorName().ifBlank { "廚房/吧台人員 (App)" }
            when (val res = remoteSyncService.bindTagCreatePrep(tagCode, name, containerCode, quantity, unit, madeDate, expiryDate, note, op)) {
                is ApiResult.Success -> {
                    _toastMessage.emit("🍳 ${res.message}")
                    refreshAllActive(silent = true)
                    onComplete(true)
                }
                is ApiResult.Error -> {
                    if (res.pinRequired) _pinRequiredEvent.emit(Unit)
                    _toastMessage.emit("❌ ${res.message}")
                    onComplete(false)
                }
                else -> onComplete(false)
            }
        }
    }

    // ── 每日盤點 & 酒吧秤重扣重 ───────────────────────────────────────────────

    fun loadStocktakeContainer(code: String, silentError: Boolean = false) {
        currentStocktakeCode = code
        viewModelScope.launch {
            when (val res = remoteSyncService.fetchContainerItems(code, mode = "stocktake")) {
                is ApiResult.Success -> {
                    _isBackendConnected.value = true
                    _stocktakeData.value = res.data
                }
                is ApiResult.Error -> {
                    if (!silentError) _toastMessage.emit("⚠️ ${res.message}")
                }
                else -> {}
            }
        }
    }

    fun submitDailyStocktake(containerCode: String, items: List<StocktakeItemPayload>, note: String = "", onComplete: (Boolean) -> Unit) {
        viewModelScope.launch {
            val op = remoteSyncService.getOperatorName().ifBlank { "每日盤點員 (App)" }
            when (val res = remoteSyncService.submitStocktake(containerCode, items, op, note)) {
                is ApiResult.Success -> {
                    _isBackendConnected.value = true
                    _toastMessage.emit("☁️ ${res.data}")
                    refreshAllActive(silent = true)
                    onComplete(true)
                }
                is ApiResult.Queued -> {
                    _pendingQueueCount.value = res.queueSize
                    _toastMessage.emit("⏳ ${res.message}")
                    onComplete(true)
                }
                is ApiResult.Error -> {
                    if (res.pinRequired) _pinRequiredEvent.emit(Unit)
                    _toastMessage.emit("❌ ${res.message}")
                    onComplete(false)
                }
            }
        }
    }

    fun openUnitForWeighing(unitId: String) {
        viewModelScope.launch {
            when (val res = remoteSyncService.fetchUnit(unitId)) {
                is ApiResult.Success -> _scannedUnitPopup.emit(res.data)
                is ApiResult.Error -> _toastMessage.emit("⚠️ ${res.message}")
                else -> {}
            }
        }
    }

    fun submitUnitWeigh(unitId: String, grossWeightG: Double, note: String = "", onComplete: (Boolean) -> Unit) {
        viewModelScope.launch {
            val op = remoteSyncService.getOperatorName().ifBlank { "吧台盤點員 (App)" }
            when (val res = remoteSyncService.weighUnit(unitId, grossWeightG, op, note)) {
                is ApiResult.Success -> {
                    _isBackendConnected.value = true
                    _toastMessage.emit("⚖️ ${res.message}")
                    refreshAllActive(silent = true)
                    onComplete(true)
                }
                is ApiResult.Queued -> {
                    _pendingQueueCount.value = res.queueSize
                    _toastMessage.emit("⏳ ${res.message}")
                    onComplete(true)
                }
                is ApiResult.Error -> {
                    if (res.pinRequired) _pinRequiredEvent.emit(Unit)
                    _toastMessage.emit("❌ ${res.message}")
                    onComplete(false)
                }
            }
        }
    }

    fun markUnitStatus(unitId: String, status: String, note: String = "", onComplete: (Boolean) -> Unit = {}) {
        viewModelScope.launch {
            val op = remoteSyncService.getOperatorName().ifBlank { "現場人員 (App)" }
            when (val res = remoteSyncService.updateUnitStatus(unitId, status, op, note)) {
                is ApiResult.Success -> {
                    _toastMessage.emit("✅ ${res.data}")
                    refreshAllActive(silent = true)
                    onComplete(true)
                }
                is ApiResult.Queued -> {
                    _pendingQueueCount.value = res.queueSize
                    _toastMessage.emit("⏳ ${res.message}")
                    onComplete(true)
                }
                is ApiResult.Error -> {
                    if (res.pinRequired) _pinRequiredEvent.emit(Unit)
                    _toastMessage.emit("❌ ${res.message}")
                    onComplete(false)
                }
            }
        }
    }

    fun saveScaleSpec(itemId: String, tareG: Double, fullGrossG: Double, volMl: Double, onComplete: (Boolean) -> Unit) {
        viewModelScope.launch {
            when (val res = remoteSyncService.updateItemScaleSpec(itemId, tareG, fullGrossG, volMl)) {
                is ApiResult.Success -> {
                    _toastMessage.emit("⚖️ ${res.data}")
                    refreshAllActive(silent = true)
                    onComplete(true)
                }
                is ApiResult.Error -> {
                    if (res.pinRequired) _pinRequiredEvent.emit(Unit)
                    _toastMessage.emit("❌ ${res.message}")
                    onComplete(false)
                }
                else -> onComplete(false)
            }
        }
    }

    // ── 進貨入庫 ──────────────────────────────────────────────────────────────

    fun loadReceiveContainer(code: String, silentError: Boolean = false) {
        currentReceiveCode = code
        viewModelScope.launch {
            when (val res = remoteSyncService.fetchContainerItems(code, mode = "receive")) {
                is ApiResult.Success -> {
                    _isBackendConnected.value = true
                    _receiveData.value = res.data
                }
                is ApiResult.Error -> {
                    if (!silentError) _toastMessage.emit("⚠️ ${res.message}")
                }
                else -> {}
            }
        }
    }

    fun submitReceiving(
        containerCode: String,
        detailMode: Boolean,
        items: List<ReceiveItemPayload>,
        note: String = "",
        onComplete: (Boolean, List<UnitDto>) -> Unit
    ) {
        viewModelScope.launch {
            val op = remoteSyncService.getOperatorName().ifBlank { "進貨人員 (App)" }
            when (val res = remoteSyncService.submitReceive(containerCode, detailMode, items, op, note)) {
                is ApiResult.Success -> {
                    _isBackendConnected.value = true
                    _toastMessage.emit("📦 ${res.message}")
                    refreshAllActive(silent = true)
                    onComplete(true, res.data.createdUnits)
                }
                is ApiResult.Queued -> {
                    _pendingQueueCount.value = res.queueSize
                    _toastMessage.emit("⏳ ${res.message}")
                    onComplete(true, emptyList())
                }
                is ApiResult.Error -> {
                    if (res.pinRequired) _pinRequiredEvent.emit(Unit)
                    _toastMessage.emit("❌ ${res.message}")
                    onComplete(false, emptyList())
                }
            }
        }
    }

    fun createNewItemInContainer(
        containerCode: String,
        name: String,
        stock: Double,
        unit: String,
        safeStock: Double,
        supplier: String,
        enableWeightScale: Boolean = false,
        tareWeightG: Double = 0.0,
        fullGrossWeightG: Double = 0.0,
        bottleVolumeMl: Double = 750.0,
        onComplete: (Boolean) -> Unit
    ) {
        viewModelScope.launch {
            val op = remoteSyncService.getOperatorName().ifBlank { "進貨人員 (App)" }
            when (val res = remoteSyncService.createItem(
                containerCode, name, stock, unit, safeStock, supplier, op,
                enableWeightScale, tareWeightG, fullGrossWeightG, bottleVolumeMl
            )) {
                is ApiResult.Success -> {
                    _toastMessage.emit("✅ ${res.message}")
                    refreshAllActive(silent = true)
                    onComplete(true)
                }
                is ApiResult.Error -> {
                    if (res.pinRequired) _pinRequiredEvent.emit(Unit)
                    _toastMessage.emit("❌ ${res.message}")
                    onComplete(false)
                }
                else -> onComplete(false)
            }
        }
    }

    // ── 備料管理 ──────────────────────────────────────────────────────────────

    fun loadPrepList(silentError: Boolean = false) {
        viewModelScope.launch {
            when (val res = remoteSyncService.fetchPrep("active")) {
                is ApiResult.Success -> {
                    _isBackendConnected.value = true
                    _prepData.value = res.data
                }
                is ApiResult.Error -> {
                    if (!silentError) _toastMessage.emit("⚠️ ${res.message}")
                }
                else -> {}
            }
        }
    }

    fun createPrepBatch(
        name: String,
        containerCode: String,
        quantity: Double,
        unit: String,
        madeDate: String,
        expiryDate: String,
        note: String,
        onComplete: (PrepBatchDto?) -> Unit
    ) {
        viewModelScope.launch {
            val maker = remoteSyncService.getOperatorName().ifBlank { "廚房/吧台人員 (App)" }
            when (val res = remoteSyncService.createPrep(name, containerCode, quantity, unit, madeDate, expiryDate, maker, note)) {
                is ApiResult.Success -> {
                    _toastMessage.emit("🍳 ${res.message}")
                    refreshAllActive(silent = true)
                    onComplete(res.data)
                }
                is ApiResult.Queued -> {
                    _pendingQueueCount.value = res.queueSize
                    _toastMessage.emit("⏳ ${res.message}")
                    onComplete(null)
                }
                is ApiResult.Error -> {
                    if (res.pinRequired) _pinRequiredEvent.emit(Unit)
                    _toastMessage.emit("❌ ${res.message}")
                    onComplete(null)
                }
            }
        }
    }

    fun updatePrepBatch(prepId: String, quantity: Double? = null, status: String? = null, onComplete: (Boolean) -> Unit = {}) {
        viewModelScope.launch {
            val op = remoteSyncService.getOperatorName().ifBlank { "廚房/吧台人員 (App)" }
            when (val res = remoteSyncService.updatePrep(prepId, quantity, status, op)) {
                is ApiResult.Success -> {
                    _toastMessage.emit("✅ ${res.data}")
                    refreshAllActive(silent = true)
                    onComplete(true)
                }
                is ApiResult.Queued -> {
                    _pendingQueueCount.value = res.queueSize
                    _toastMessage.emit("⏳ ${res.message}")
                    onComplete(true)
                }
                is ApiResult.Error -> {
                    if (res.pinRequired) _pinRequiredEvent.emit(Unit)
                    _toastMessage.emit("❌ ${res.message}")
                    onComplete(false)
                }
            }
        }
    }

    // ── NFC & QR 統一解析＋嚴格 1 對 1 單次綁定路由 ───────────────────────────

    private fun shouldIgnoreDuplicateNfc(uidOrKey: String): Boolean {
        val now = System.currentTimeMillis()
        if (nfcBusy) return true
        if (uidOrKey.isNotBlank() && uidOrKey == lastNfcKey && (now - lastNfcTimeMs) < 2000L) {
            return true
        }
        lastNfcKey = uidOrKey
        lastNfcTimeMs = now
        return false
    }

    fun dispatchNfcTagFromReader(tag: Tag) {
        val hardwareUid = NfcHelper.readHardwareUid(tag)
        if (shouldIgnoreDuplicateNfc(hardwareUid ?: "tag")) return

        viewModelScope.launch {
            nfcBusy = true
            try {
                val rawText = withContext(Dispatchers.IO) { NfcHelper.readNdefTextFromTag(tag) }
                val existingNdefCode = TagPayloadParser.extractResolvableCode(rawText)

                // 模式 A：在「貼紙中心」點選了某個未綁定項目準備綁定 NFC（嚴格 1 對 1 單次鎖定！）
                val writeTask = pendingNfcWrite
                if (writeTask != null) {
                    if (hardwareUid.isNullOrBlank()) {
                        _nfcWriteResult.emit(writeTask to NfcHelper.WriteResult.Error("無法讀取此 NFC 貼紙硬體序號 (UID)，請重新貼緊手機背面"))
                        return@launch
                    }
                    val op = remoteSyncService.getOperatorName().ifBlank { "現場人員 (App)" }
                    // 先向後端執行嚴格單次綁定鎖定檢查（擋掉已綁貼紙、舊 NDEF 分區/細項殘留、已綁目標）
                    when (val bindRes = remoteSyncService.bindTagToExisting(
                        tagCode = hardwareUid,
                        targetType = writeTask.targetType,
                        targetId = writeTask.targetId,
                        operator = op,
                        existingNdef = existingNdefCode
                    )) {
                        is ApiResult.Success -> {
                            // 立刻解除待命，防止手機靠近多 1 秒誤觸發二次綁定！
                            pendingNfcWrite = null
                            // 順手將該 NFC 晶片自己的硬體 ID (FS:UID-xxxx) 寫入 NDEF，徹底清除舊分區/細項殘留文字（若晶片為唯讀亦不影響 UID 綁定）
                            withContext(Dispatchers.IO) {
                                try { NfcHelper.writeNdef(tag, "FS:$hardwareUid") } catch (_: Exception) {}
                            }
                            refreshAllActive(silent = true)
                            _nfcWriteResult.emit(writeTask.copy(payload = "FS:$hardwareUid") to NfcHelper.WriteResult.Success)
                        }
                        is ApiResult.Error -> {
                            if (bindRes.pinRequired) _pinRequiredEvent.emit(Unit)
                            _nfcWriteResult.emit(writeTask to NfcHelper.WriteResult.Error(bindRes.message))
                        }
                        else -> {
                            _nfcWriteResult.emit(writeTask to NfcHelper.WriteResult.Error("連線後端失敗，請確認網路後再試"))
                        }
                    }
                    return@launch
                }

                // 模式 B：一般掃描或「進貨/補綁精靈」模式
                handleScannedPayload(rawText, hardwareUid, "NFC")
            } finally {
                nfcBusy = false
            }
        }
    }

    fun dispatchNfcIntent(intent: Intent) {
        val tag = NfcHelper.getTag(intent)
        val hardwareUid = NfcHelper.readHardwareUid(tag)
        if (shouldIgnoreDuplicateNfc(hardwareUid ?: "intent")) return

        viewModelScope.launch {
            nfcBusy = true
            try {
                val rawText = withContext(Dispatchers.IO) { NfcHelper.readNdefText(intent) }
                handleScannedPayload(rawText, hardwareUid, "NFC")
            } finally {
                nfcBusy = false
            }
        }
    }

    fun dispatchQrResult(rawText: String) {
        viewModelScope.launch { handleScannedPayload(rawText, null, "QR") }
    }

    private suspend fun handleScannedPayload(rawText: String?, hardwareUid: String?, source: String) {
        // 1. 優先處理伺服器配對 QR
        if (!rawText.isNullOrBlank()) {
            if (rawText.trim().startsWith("FS_SERVER:", ignoreCase = true)) {
                applyServerPairingFromQr(rawText)
                return
            }
            if (rawText.contains("trycloudflare.com", ignoreCase = true) ||
                rawText.contains("pinggy", ignoreCase = true) ||
                rawText.contains("lhr.life", ignoreCase = true)) {
                ServerPairingInfo.parse(rawText)?.let {
                    remoteSyncService.setServerUrl(it.baseUrl)
                    restartRealtimeSync()
                }
            }
        }

        // 2. 關鍵防混綁規則：
        //    - 若為 NFC，主鍵永遠鎖定為「出廠唯一硬體 UID (UID-xxxx)」，舊 NDEF 僅當防衝突檢查用！
        //    - 若為 QR，主鍵為掃到的編號 (T001 / c1 / u1 / p1)。
        val ndefCode = TagPayloadParser.extractResolvableCode(rawText)
        val primaryCode = if (source == "NFC" && !hardwareUid.isNullOrBlank()) hardwareUid else (ndefCode ?: hardwareUid)
        if (primaryCode.isNullOrBlank()) {
            _toastMessage.emit("無法辨識貼紙內容：${rawText ?: "空白"}")
            return
        }

        // 3. 若正處於「進貨／備料／單瓶補綁精靈」模式 -> 嚴格 1 對 1 單次綁定並檢查衝突！
        val bindTarget = pendingTagBind
        if (bindTarget != null) {
            val op = remoteSyncService.getOperatorName().ifBlank { "現場人員 (App)" }
            val conflictNdef = if (source == "NFC") ndefCode else null
            when (val res = remoteSyncService.bindTagToExisting(
                tagCode = primaryCode,
                targetType = bindTarget.targetType,
                targetId = bindTarget.targetId,
                operator = op,
                existingNdef = conflictNdef
            )) {
                is ApiResult.Success -> {
                    _toastMessage.emit("🏷️ ${res.message}")
                    refreshAllActive(silent = true)
                    _tagBindWizardResult.emit(true to res.message)
                }
                is ApiResult.Error -> {
                    if (res.pinRequired) _pinRequiredEvent.emit(Unit)
                    _tagBindWizardResult.emit(false to res.message)
                }
                else -> _tagBindWizardResult.emit(false to "綁定失敗")
            }
            return
        }

        // 4. 統一呼叫後端 /api/tags/:code/resolve（NFC 同步帶上 ?ndef= 防舊標籤衝突）
        val ndefFallback = if (source == "NFC") ndefCode else null
        when (val resolved = remoteSyncService.resolveTag(primaryCode, ndefFallback)) {
            is ApiResult.Success -> {
                val r = resolved.data
                if (!r.bound) {
                    // 未綁定預製 QR 或全新空白 NFC -> 立刻跳出「一掃即綁」視窗！
                    _unboundTagScanned.emit(r.tagCode)
                    return
                }
                when (r.targetType) {
                    "unit" -> {
                        val u = r.unit
                        if (u != null) _scannedUnitPopup.emit(UnitLookupResponse(u, r.item, r.container))
                    }
                    "prep" -> {
                        val p = r.prep
                        if (p != null) _scannedPrepPopup.emit(p)
                    }
                    "container" -> {
                        val code = r.targetId ?: r.container?.code
                        if (!code.isNullOrBlank()) {
                            _scanEvent.emit(TagScanEvent(ParsedTag.Container(code), source))
                        }
                    }
                }
            }
            is ApiResult.Error -> {
                // 離線時若為標準分區代碼 (c1~c5) 仍可離線切分區
                val fallback = TagPayloadParser.parse(rawText)
                if (fallback is ParsedTag.Container) {
                    _scanEvent.emit(TagScanEvent(fallback, source))
                } else {
                    _toastMessage.emit("⚠️ ${resolved.message}")
                }
            }
            else -> {}
        }
    }
}
