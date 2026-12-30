package com.example.myfirstapp.network

import android.content.Context
import android.util.Log
import com.google.gson.Gson
import com.google.gson.JsonObject
import com.google.gson.reflect.TypeToken
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.withContext
import java.io.BufferedReader
import java.io.InputStreamReader
import java.io.OutputStreamWriter
import java.net.HttpURLConnection
import java.net.URL

data class ContainerInfo(
    val code: String,
    val name: String,
    val desc: String = "",
    val color: String = "emerald",
    val boundTagCode: String = "",
    val detailMode: Boolean = false,
    val receiveDetailMode: Boolean = false,
    val itemCount: Int = 0,
    val lowStockCount: Int = 0,
    val activeUnitsCount: Int = 0,
    val activePrepCount: Int = 0,
    val checkedToday: Boolean = false,
    val lastStocktakeAt: String? = null,
    val lastReceiveAt: String? = null
)

data class UnitDto(
    val unitId: String = "",
    val boundTagCode: String = "",
    val tagPayload: String = "",
    val itemId: String = "",
    val itemName: String = "",
    val containerCode: String = "c1",
    val unitKind: String = "bottle",
    val status: String = "sealed",
    val expiryDate: String = "",
    val batchCode: String = "",
    val lastGrossWeightG: Double? = null,
    val remainingNetG: Double? = null,
    val remainingMl: Int? = null,
    val remainingRatio: Double = 1.0,
    val remainingPercent: Int = 100,
    val quantity: Double = 1.0,
    val unit: String = "瓶",
    val enableWeightScale: Boolean = false,
    val tareWeightG: Double = 0.0,
    val fullGrossWeightG: Double = 0.0,
    val fullNetWeightG: Double = 0.0,
    val bottleVolumeMl: Double = 0.0,
    val daysLeft: Int? = null,
    val expiryStatus: String = "none",
    val note: String = ""
)

data class ContainerItemDto(
    val id: String,
    val name: String,
    val containerCode: String = "c1",
    val categoryName: String = "",
    val stock: Double = 0.0,
    val unit: String = "",
    val safeStock: Double = 0.0,
    val stockStatus: String = "充足",
    val supplier: String = "",
    val note: String = "",
    val trackMode: String = "bulk",
    val enableWeightScale: Boolean = false,
    val tareWeightG: Double = 0.0,
    val fullGrossWeightG: Double = 0.0,
    val fullNetWeightG: Double = 0.0,
    val bottleVolumeMl: Double = 0.0,
    val activeUnitCount: Int = 0,
    val earliestExpiryDate: String = "",
    val units: List<UnitDto> = emptyList()
)

data class ContainerItemsResponse(
    val code: String = "",
    val name: String = "",
    val detailMode: Boolean = false,
    val receiveDetailMode: Boolean = false,
    val checkedToday: Boolean = false,
    val container: ContainerInfo? = null,
    val items: List<ContainerItemDto> = emptyList(),
    val prepBatches: List<PrepBatchDto> = emptyList()
)

data class UnitLookupResponse(
    val unit: UnitDto,
    val item: ContainerItemDto? = null,
    val container: ContainerInfo? = null
)

data class WeighResponse(
    val success: Boolean = false,
    val message: String = "",
    val unit: UnitDto? = null
)

data class ReceiveResponse(
    val success: Boolean = false,
    val message: String = "",
    val createdUnits: List<UnitDto> = emptyList()
)

data class StocktakeItemPayload(
    val id: String,
    val remainingStock: Double
)

data class ReceiveItemPayload(
    val id: String,
    val addAmount: Double,
    val expiryDate: String = "",
    val splitToUnits: Boolean? = null
)

data class PrepTemplateDto(
    val id: String = "",
    val name: String = "",
    val containerCode: String = "c2",
    val defaultShelfLifeDays: Int = 3,
    val defaultUnit: String = "ml",
    val note: String = ""
)

data class PrepBatchDto(
    val prepId: String = "",
    val boundTagCode: String = "",
    val tagPayload: String = "",
    val name: String = "",
    val containerCode: String = "c2",
    val containerName: String = "",
    val quantity: Double = 0.0,
    val unit: String = "份",
    val madeDate: String = "",
    val expiryDate: String = "",
    val maker: String = "",
    val status: String = "active",
    val note: String = "",
    val daysLeft: Int? = null,
    val expiryStatus: String = "none"
)

data class PrepListResponse(
    val taipeiDate: String = "",
    val templates: List<PrepTemplateDto> = emptyList(),
    val batches: List<PrepBatchDto> = emptyList()
)

data class PrepCreateResponse(
    val success: Boolean = false,
    val message: String = "",
    val batch: PrepBatchDto? = null
)

data class TagResolveResponse(
    val bound: Boolean = false,
    val tagCode: String = "",
    val tagPayload: String = "",
    val targetType: String? = null,
    val targetId: String? = null,
    val container: ContainerInfo? = null,
    val unit: UnitDto? = null,
    val item: ContainerItemDto? = null,
    val prep: PrepBatchDto? = null
)

data class TagBindResponse(
    val success: Boolean = false,
    val message: String = "",
    val unit: UnitDto? = null,
    val prep: PrepBatchDto? = null
)

data class OfflineAction(
    val id: String,
    val method: String,
    val path: String,
    val jsonBody: String,
    val label: String,
    val createdAt: Long = System.currentTimeMillis()
)

sealed class ApiResult<out T> {
    data class Success<T>(val data: T, val message: String = "") : ApiResult<T>()
    data class Queued(val message: String, val queueSize: Int) : ApiResult<Nothing>()
    data class Error(val message: String, val pinRequired: Boolean = false) : ApiResult<Nothing>()
}

/**
 * RemoteSyncService v3：
 * 1. 完整支援分區細項模式開關、酒吧秤重自動扣瓶重、進貨細項到期日、備料管理
 * 2. 支援前景 SSE (`/api/events`) 雙向即時同步
 * 3. 支援離線暫存佇列 (Offline Queue)，斷網照常作業、連線恢復自動補傳
 */
class RemoteSyncService(context: Context) {

    companion object {
        private const val TAG = "RemoteSyncService"
        private const val PREFS_NAME = "foodsync_v3_prefs"
        private const val KEY_SERVER_URL = "server_url"
        private const val KEY_API_PIN = "api_pin"
        private const val KEY_OPERATOR = "operator_name"
        private const val KEY_CACHED_CONTAINERS = "cached_containers"
        private const val KEY_OFFLINE_QUEUE = "offline_queue_json"

        const val ADB_REVERSE_URL = "http://127.0.0.1:5173"

        val DEFAULT_CONTAINERS = listOf(
            ContainerInfo("c1", "一號冷凍櫃", "冷凍肉品、海鮮與急凍半成品 (-18°C)", "rose"),
            ContainerInfo("c2", "冷藏蔬果籃", "新鮮葉菜、根莖蔬果與鮮乳製品 (0~4°C)", "emerald"),
            ContainerInfo("c3", "乾貨架", "常溫米麵、調味料、罐頭與食用油品", "amber"),
            ContainerInfo("c4", "包材區", "外帶紙盒、冷飲杯、防油紙袋與餐具耗材", "blue"),
            ContainerInfo("c5", "酒吧台", "基酒、威士忌、利口酒與調酒原料（秤重扣瓶重）", "purple", detailMode = true, receiveDetailMode = true)
        )
    }

    private val prefs = context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
    private val gson = Gson()

    // 若從 v2 升級，自動繼承舊 server_url
    init {
        if (prefs.getString(KEY_SERVER_URL, null).isNullOrBlank()) {
            val oldPrefs = context.applicationContext.getSharedPreferences("foodsync_v2_prefs", Context.MODE_PRIVATE)
            oldPrefs.getString("server_url", null)?.let { setServerUrl(it) }
            oldPrefs.getString("api_pin", null)?.let { setApiPin(it) }
            oldPrefs.getString("operator_name", null)?.let { setOperatorName(it) }
        }
    }

    fun getServerUrl(): String {
        val saved = prefs.getString(KEY_SERVER_URL, null)
        return if (!saved.isNullOrBlank()) normalizeBaseUrl(saved) else ADB_REVERSE_URL
    }

    fun setServerUrl(url: String) {
        val clean = normalizeBaseUrl(url)
        if (clean.isNotEmpty()) prefs.edit().putString(KEY_SERVER_URL, clean).apply()
    }

    fun getApiPin(): String = prefs.getString(KEY_API_PIN, "") ?: ""
    fun setApiPin(pin: String?) { prefs.edit().putString(KEY_API_PIN, (pin ?: "").trim()).apply() }

    fun getOperatorName(): String = prefs.getString(KEY_OPERATOR, "") ?: ""
    fun setOperatorName(name: String?) { prefs.edit().putString(KEY_OPERATOR, (name ?: "").trim()).apply() }

    fun getCachedContainers(): List<ContainerInfo> {
        val raw = prefs.getString(KEY_CACHED_CONTAINERS, null) ?: return DEFAULT_CONTAINERS
        return try {
            val type = object : TypeToken<List<ContainerInfo>>() {}.type
            val list: List<ContainerInfo> = gson.fromJson(raw, type)
            if (list.isNotEmpty()) list else DEFAULT_CONTAINERS
        } catch (_: Exception) {
            DEFAULT_CONTAINERS
        }
    }

    private fun saveCachedContainers(list: List<ContainerInfo>) {
        try { prefs.edit().putString(KEY_CACHED_CONTAINERS, gson.toJson(list)).apply() } catch (_: Exception) {}
    }

    // ── Offline Queue（離線暫存自動補傳） ────────────────────────────────────

    @Synchronized
    fun getOfflineQueue(): List<OfflineAction> {
        val raw = prefs.getString(KEY_OFFLINE_QUEUE, null) ?: return emptyList()
        return try {
            val type = object : TypeToken<List<OfflineAction>>() {}.type
            gson.fromJson(raw, type) ?: emptyList()
        } catch (_: Exception) {
            emptyList()
        }
    }

    @Synchronized
    private fun saveOfflineQueue(list: List<OfflineAction>) {
        prefs.edit().putString(KEY_OFFLINE_QUEUE, gson.toJson(list)).apply()
    }

    @Synchronized
    private fun enqueueOffline(method: String, path: String, jsonBody: String, label: String): Int {
        val list = getOfflineQueue().toMutableList()
        list.add(OfflineAction("q-${System.currentTimeMillis()}-${list.size}", method, path, jsonBody, label))
        saveOfflineQueue(list)
        return list.size
    }

    suspend fun flushOfflineQueue(): Pair<Int, Int> = withContext(Dispatchers.IO) {
        val current = getOfflineQueue()
        if (current.isEmpty()) return@withContext 0 to 0

        val remaining = mutableListOf<OfflineAction>()
        var sentCount = 0
        var networkFailed = false

        for (action in current) {
            if (networkFailed) {
                remaining.add(action)
                continue
            }
            when (val res = httpSend(action.method, action.path, action.jsonBody)) {
                is HttpOutcome.Ok -> sentCount++
                is HttpOutcome.NetworkFail -> {
                    networkFailed = true
                    remaining.add(action)
                }
                is HttpOutcome.ClientFail -> {
                    if (res.pinRequired) {
                        networkFailed = true
                        remaining.add(action)
                    } else {
                        Log.w(TAG, "丟棄無法重送的離線項目 (${action.label}): ${res.message}")
                    }
                }
            }
        }
        saveOfflineQueue(remaining)
        sentCount to remaining.size
    }

    // ── App 前景 SSE 即時同步串流 ────────────────────────────────────────────

    suspend fun listenSseLoop(
        onConnectedChange: (Boolean) -> Unit,
        onUpdateEvent: (String) -> Unit
    ) = withContext(Dispatchers.IO) {
        while (currentCoroutineContext().isActive) {
            var conn: HttpURLConnection? = null
            try {
                val base = getServerUrl()
                conn = (URL("$base/api/events").openConnection() as HttpURLConnection).apply {
                    requestMethod = "GET"
                    setRequestProperty("Accept", "text/event-stream")
                    connectTimeout = 5000
                    readTimeout = 35000 // server sends heartbeat every 20s
                }
                if (conn.responseCode in 200..299) {
                    onConnectedChange(true)
                    BufferedReader(InputStreamReader(conn.inputStream, Charsets.UTF_8)).use { reader ->
                        var currentEvent = ""
                        while (currentCoroutineContext().isActive) {
                            val line = reader.readLine() ?: break
                            when {
                                line.startsWith("event:") -> currentEvent = line.substringAfter("event:").trim()
                                line.startsWith("data:") -> {
                                    val dataStr = line.substringAfter("data:").trim()
                                    if (currentEvent == "update") {
                                        val type = try {
                                            gson.fromJson(dataStr, JsonObject::class.java)?.get("type")?.asString ?: "update"
                                        } catch (_: Exception) { "update" }
                                        onUpdateEvent(type)
                                    }
                                }
                                line.isEmpty() -> currentEvent = ""
                            }
                        }
                    }
                }
            } catch (e: Exception) {
                Log.d(TAG, "SSE 中斷準備重連: ${e.message}")
            } finally {
                try { conn?.disconnect() } catch (_: Exception) {}
                onConnectedChange(false)
            }
            if (currentCoroutineContext().isActive) delay(3500)
        }
    }

    // ── 核心 REST APIs ────────────────────────────────────────────────────────

    suspend fun fetchContainers(): ApiResult<List<ContainerInfo>> = withContext(Dispatchers.IO) {
        when (val res = httpGet("/api/containers")) {
            is HttpOutcome.Ok -> try {
                val type = object : TypeToken<List<ContainerInfo>>() {}.type
                val list: List<ContainerInfo> = gson.fromJson(res.body, type)
                if (list.isNotEmpty()) saveCachedContainers(list)
                ApiResult.Success(list)
            } catch (e: Exception) { ApiResult.Error("解析分區清單失敗：${e.message}") }
            is HttpOutcome.ClientFail -> ApiResult.Error(res.message, res.pinRequired)
            is HttpOutcome.NetworkFail -> ApiResult.Error(res.message)
        }
    }

    suspend fun toggleContainerMode(code: String, detailMode: Boolean? = null, receiveDetailMode: Boolean? = null): ApiResult<ContainerInfo> =
        withContext(Dispatchers.IO) {
            val payload = mutableMapOf<String, Any>()
            if (detailMode != null) payload["detailMode"] = detailMode
            if (receiveDetailMode != null) payload["receiveDetailMode"] = receiveDetailMode
            when (val res = httpSend("PATCH", "/api/containers/${code.lowercase()}/mode", gson.toJson(payload))) {
                is HttpOutcome.Ok -> try {
                    ApiResult.Success(gson.fromJson(res.body, ContainerInfo::class.java))
                } catch (e: Exception) { ApiResult.Error(e.message ?: "解析失敗") }
                is HttpOutcome.ClientFail -> ApiResult.Error(res.message, res.pinRequired)
                is HttpOutcome.NetworkFail -> ApiResult.Error(res.message)
            }
        }

    suspend fun fetchContainerItems(code: String, mode: String = ""): ApiResult<ContainerItemsResponse> =
        withContext(Dispatchers.IO) {
            val cleanCode = code.trim().lowercase().removePrefix("fs:")
            val query = if (mode.isNotBlank()) "?mode=$mode" else ""
            when (val res = httpGet("/api/containers/$cleanCode/items$query")) {
                is HttpOutcome.Ok -> try {
                    ApiResult.Success(gson.fromJson(res.body, ContainerItemsResponse::class.java))
                } catch (e: Exception) { ApiResult.Error("解析分區物料失敗：${e.message}") }
                is HttpOutcome.ClientFail -> ApiResult.Error(res.message, res.pinRequired)
                is HttpOutcome.NetworkFail -> ApiResult.Error(res.message)
            }
        }

    suspend fun fetchUnits(status: String = "active"): ApiResult<List<UnitDto>> = withContext(Dispatchers.IO) {
        when (val res = httpGet("/api/units?status=$status")) {
            is HttpOutcome.Ok -> try {
                val type = object : TypeToken<List<UnitDto>>() {}.type
                ApiResult.Success(gson.fromJson(res.body, type))
            } catch (e: Exception) { ApiResult.Error("解析單瓶清單失敗：${e.message}") }
            is HttpOutcome.ClientFail -> ApiResult.Error(res.message, res.pinRequired)
            is HttpOutcome.NetworkFail -> ApiResult.Error(res.message)
        }
    }

    suspend fun fetchAllItems(): ApiResult<List<ContainerItemDto>> = withContext(Dispatchers.IO) {
        when (val res = httpGet("/api/items")) {
            is HttpOutcome.Ok -> try {
                val type = object : TypeToken<List<ContainerItemDto>>() {}.type
                ApiResult.Success(gson.fromJson(res.body, type))
            } catch (e: Exception) { ApiResult.Error("解析品項清單失敗：${e.message}") }
            is HttpOutcome.ClientFail -> ApiResult.Error(res.message, res.pinRequired)
            is HttpOutcome.NetworkFail -> ApiResult.Error(res.message)
        }
    }

    // ── 預製貼紙池解析與一掃即綁 API ──────────────────────────────────────────

    suspend fun resolveTag(tagCode: String, ndefFallback: String? = null): ApiResult<TagResolveResponse> = withContext(Dispatchers.IO) {
        val clean = tagCode.trim().removePrefix("FS:").removePrefix("fs:")
        val query = if (!ndefFallback.isNullOrBlank()) {
            "?ndef=" + java.net.URLEncoder.encode(ndefFallback.trim(), "UTF-8")
        } else ""
        when (val res = httpGet("/api/tags/$clean/resolve$query")) {
            is HttpOutcome.Ok -> try {
                ApiResult.Success(gson.fromJson(res.body, TagResolveResponse::class.java))
            } catch (e: Exception) { ApiResult.Error("解析貼紙狀態失敗：${e.message}") }
            is HttpOutcome.ClientFail -> ApiResult.Error(res.message, res.pinRequired)
            is HttpOutcome.NetworkFail -> ApiResult.Error(res.message)
        }
    }

    suspend fun bindTagToExisting(
        tagCode: String,
        targetType: String,
        targetId: String,
        operator: String,
        existingNdef: String? = null
    ): ApiResult<TagBindResponse> = withContext(Dispatchers.IO) {
        val body = mutableMapOf<String, Any>(
            "tagCode" to tagCode,
            "targetType" to targetType,
            "targetId" to targetId,
            "operator" to operator.ifBlank { "現場人員 (App)" }
        )
        if (!existingNdef.isNullOrBlank()) body["existingNdef"] = existingNdef.trim()
        val json = gson.toJson(body)
        when (val res = httpSend("POST", "/api/tags/bind", json)) {
            is HttpOutcome.Ok -> try {
                val parsed = gson.fromJson(res.body, TagBindResponse::class.java)
                ApiResult.Success(parsed, parsed.message)
            } catch (e: Exception) { ApiResult.Error(e.message ?: "解析失敗") }
            is HttpOutcome.ClientFail -> ApiResult.Error(res.message, res.pinRequired)
            is HttpOutcome.NetworkFail -> ApiResult.Error(res.message)
        }
    }

    suspend fun bindTagCreateUnit(
        tagCode: String,
        itemId: String,
        expiryDate: String,
        note: String,
        operator: String,
        existingNdef: String? = null
    ): ApiResult<TagBindResponse> = withContext(Dispatchers.IO) {
        val body = mutableMapOf<String, Any>(
            "tagCode" to tagCode,
            "targetType" to "unit",
            "itemId" to itemId,
            "expiryDate" to expiryDate.trim(),
            "note" to note.trim(),
            "operator" to operator.ifBlank { "進貨人員 (App)" }
        )
        if (!existingNdef.isNullOrBlank()) body["existingNdef"] = existingNdef.trim()
        val json = gson.toJson(body)
        when (val res = httpSend("POST", "/api/tags/bind", json)) {
            is HttpOutcome.Ok -> try {
                val parsed = gson.fromJson(res.body, TagBindResponse::class.java)
                ApiResult.Success(parsed, parsed.message)
            } catch (e: Exception) { ApiResult.Error(e.message ?: "解析失敗") }
            is HttpOutcome.ClientFail -> ApiResult.Error(res.message, res.pinRequired)
            is HttpOutcome.NetworkFail -> ApiResult.Error(res.message)
        }
    }

    suspend fun bindTagCreatePrep(
        tagCode: String,
        name: String,
        containerCode: String,
        quantity: Double,
        unit: String,
        madeDate: String,
        expiryDate: String,
        note: String,
        operator: String,
        existingNdef: String? = null
    ): ApiResult<TagBindResponse> = withContext(Dispatchers.IO) {
        val body = mutableMapOf<String, Any>(
            "tagCode" to tagCode,
            "targetType" to "prep",
            "name" to name.trim(),
            "containerCode" to containerCode.trim().lowercase(),
            "quantity" to quantity,
            "unit" to unit.trim().ifEmpty { "份" },
            "madeDate" to madeDate.trim(),
            "expiryDate" to expiryDate.trim(),
            "note" to note.trim(),
            "operator" to operator.ifBlank { "廚房/吧台人員 (App)" }
        )
        if (!existingNdef.isNullOrBlank()) body["existingNdef"] = existingNdef.trim()
        val json = gson.toJson(body)
        when (val res = httpSend("POST", "/api/tags/bind", json)) {
            is HttpOutcome.Ok -> try {
                val parsed = gson.fromJson(res.body, TagBindResponse::class.java)
                ApiResult.Success(parsed, parsed.message)
            } catch (e: Exception) { ApiResult.Error(e.message ?: "解析失敗") }
            is HttpOutcome.ClientFail -> ApiResult.Error(res.message, res.pinRequired)
            is HttpOutcome.NetworkFail -> ApiResult.Error(res.message)
        }
    }

    suspend fun fetchUnit(unitId: String): ApiResult<UnitLookupResponse> = withContext(Dispatchers.IO) {
        val clean = unitId.trim().lowercase().removePrefix("fs:")
        when (val res = httpGet("/api/units/$clean")) {
            is HttpOutcome.Ok -> try {
                ApiResult.Success(gson.fromJson(res.body, UnitLookupResponse::class.java))
            } catch (e: Exception) { ApiResult.Error("解析單瓶資料失敗：${e.message}") }
            is HttpOutcome.ClientFail -> ApiResult.Error(res.message, res.pinRequired)
            is HttpOutcome.NetworkFail -> ApiResult.Error(res.message)
        }
    }

    suspend fun weighUnit(unitId: String, grossWeightG: Double, operator: String, note: String = ""): ApiResult<WeighResponse> =
        withContext(Dispatchers.IO) {
            val clean = unitId.trim().lowercase().removePrefix("fs:")
            val path = "/api/units/$clean/weigh"
            val json = gson.toJson(mapOf(
                "grossWeightG" to grossWeightG,
                "operator" to operator.ifBlank { "吧台盤點員 (App)" },
                "note" to note.trim()
            ))
            when (val res = httpSend("POST", path, json)) {
                is HttpOutcome.Ok -> try {
                    val parsed = gson.fromJson(res.body, WeighResponse::class.java)
                    ApiResult.Success(parsed, parsed.message)
                } catch (e: Exception) { ApiResult.Error(e.message ?: "解析失敗") }
                is HttpOutcome.ClientFail -> ApiResult.Error(res.message, res.pinRequired)
                is HttpOutcome.NetworkFail -> {
                    val qSize = enqueueOffline("POST", path, json, "秤重 $clean (${grossWeightG}g)")
                    ApiResult.Queued("離線暫存秤重 $clean (${grossWeightG}g)，恢復連線自動同步", qSize)
                }
            }
        }

    suspend fun updateUnitStatus(unitId: String, status: String, operator: String, note: String = ""): ApiResult<String> =
        withContext(Dispatchers.IO) {
            val clean = unitId.trim().lowercase().removePrefix("fs:")
            val path = "/api/units/$clean/status"
            val json = gson.toJson(mapOf("status" to status, "operator" to operator.ifBlank { "現場人員 (App)" }, "note" to note))
            when (val res = httpSend("POST", path, json)) {
                is HttpOutcome.Ok -> ApiResult.Success(extractMessage(res.body, "已更新細項狀態"))
                is HttpOutcome.ClientFail -> ApiResult.Error(res.message, res.pinRequired)
                is HttpOutcome.NetworkFail -> {
                    val qSize = enqueueOffline("POST", path, json, "更新 $clean -> $status")
                    ApiResult.Queued("離線暫存狀態更新 ($clean)，恢復連線自動同步", qSize)
                }
            }
        }

    suspend fun updateItemScaleSpec(itemId: String, tareWeightG: Double, fullGrossWeightG: Double, bottleVolumeMl: Double): ApiResult<String> =
        withContext(Dispatchers.IO) {
            val json = gson.toJson(mapOf(
                "enableWeightScale" to true,
                "tareWeightG" to tareWeightG,
                "fullGrossWeightG" to fullGrossWeightG,
                "bottleVolumeMl" to bottleVolumeMl
            ))
            when (val res = httpSend("PUT", "/api/items/$itemId/scale-spec", json)) {
                is HttpOutcome.Ok -> ApiResult.Success("已儲存瓶重規格並即時同步")
                is HttpOutcome.ClientFail -> ApiResult.Error(res.message, res.pinRequired)
                is HttpOutcome.NetworkFail -> ApiResult.Error(res.message)
            }
        }

    suspend fun submitStocktake(
        containerCode: String,
        items: List<StocktakeItemPayload>,
        operator: String,
        note: String = ""
    ): ApiResult<String> = withContext(Dispatchers.IO) {
        val path = "/api/inventory/stocktake"
        val json = gson.toJson(mapOf(
            "containerCode" to containerCode.trim().lowercase(),
            "operator" to operator.ifBlank { "每日盤點員 (App)" },
            "note" to note.trim(),
            "items" to items
        ))
        when (val res = httpSend("POST", path, json)) {
            is HttpOutcome.Ok -> ApiResult.Success(extractMessage(res.body, "每日盤點已即時同步！"))
            is HttpOutcome.ClientFail -> ApiResult.Error(res.message, res.pinRequired)
            is HttpOutcome.NetworkFail -> {
                val qSize = enqueueOffline("POST", path, json, "盤點 [$containerCode]")
                ApiResult.Queued("無網路！已暫存 [$containerCode] 盤點，恢復連線自動同步", qSize)
            }
        }
    }

    suspend fun submitReceive(
        containerCode: String,
        detailMode: Boolean,
        items: List<ReceiveItemPayload>,
        operator: String,
        note: String = ""
    ): ApiResult<ReceiveResponse> = withContext(Dispatchers.IO) {
        val path = "/api/inventory/receive"
        val json = gson.toJson(mapOf(
            "containerCode" to containerCode.trim().lowercase(),
            "detailMode" to detailMode,
            "operator" to operator.ifBlank { "進貨人員 (App)" },
            "note" to note.trim(),
            "items" to items
        ))
        when (val res = httpSend("POST", path, json)) {
            is HttpOutcome.Ok -> try {
                val parsed = gson.fromJson(res.body, ReceiveResponse::class.java)
                ApiResult.Success(parsed, parsed.message)
            } catch (e: Exception) { ApiResult.Error(e.message ?: "解析進貨回傳失敗") }
            is HttpOutcome.ClientFail -> ApiResult.Error(res.message, res.pinRequired)
            is HttpOutcome.NetworkFail -> {
                val qSize = enqueueOffline("POST", path, json, "進貨 [$containerCode]")
                ApiResult.Queued("無網路！已暫存 [$containerCode] 進貨，恢復連線自動同步", qSize)
            }
        }
    }

    suspend fun createItem(
        containerCode: String,
        name: String,
        stock: Double,
        unit: String,
        safeStock: Double,
        supplier: String,
        operator: String,
        enableWeightScale: Boolean = false,
        tareWeightG: Double = 0.0,
        fullGrossWeightG: Double = 0.0,
        bottleVolumeMl: Double = 750.0
    ): ApiResult<ContainerItemDto> = withContext(Dispatchers.IO) {
        val payload = mapOf(
            "containerCode" to containerCode.trim().lowercase(),
            "name" to name.trim(),
            "stock" to stock,
            "unit" to unit.trim().ifEmpty { if (enableWeightScale) "瓶" else "個" },
            "safeStock" to safeStock,
            "supplier" to supplier.trim(),
            "operator" to operator.ifBlank { "進貨人員 (App)" },
            "enableWeightScale" to enableWeightScale,
            "trackMode" to if (enableWeightScale) "unit_bottle" else "bulk",
            "tareWeightG" to tareWeightG,
            "fullGrossWeightG" to fullGrossWeightG,
            "bottleVolumeMl" to bottleVolumeMl
        )
        when (val res = httpSend("POST", "/api/items", gson.toJson(payload))) {
            is HttpOutcome.Ok -> try {
                val created = gson.fromJson(res.body, ContainerItemDto::class.java)
                ApiResult.Success(created, "已新增品項「${created.name}」")
            } catch (e: Exception) { ApiResult.Error(e.message ?: "解析失敗") }
            is HttpOutcome.ClientFail -> ApiResult.Error(res.message, res.pinRequired)
            is HttpOutcome.NetworkFail -> ApiResult.Error(res.message)
        }
    }

    // ── 備料管理 APIs ────────────────────────────────────────────────────────

    suspend fun fetchPrep(status: String = "active"): ApiResult<PrepListResponse> = withContext(Dispatchers.IO) {
        when (val res = httpGet("/api/prep?status=$status")) {
            is HttpOutcome.Ok -> try {
                ApiResult.Success(gson.fromJson(res.body, PrepListResponse::class.java))
            } catch (e: Exception) { ApiResult.Error("解析備料清單失敗：${e.message}") }
            is HttpOutcome.ClientFail -> ApiResult.Error(res.message, res.pinRequired)
            is HttpOutcome.NetworkFail -> ApiResult.Error(res.message)
        }
    }

    suspend fun fetchPrepById(prepId: String): ApiResult<PrepBatchDto> = withContext(Dispatchers.IO) {
        val clean = prepId.trim().lowercase().removePrefix("fs:")
        when (val res = httpGet("/api/prep/$clean")) {
            is HttpOutcome.Ok -> try {
                ApiResult.Success(gson.fromJson(res.body, PrepBatchDto::class.java))
            } catch (e: Exception) { ApiResult.Error(e.message ?: "解析失敗") }
            is HttpOutcome.ClientFail -> ApiResult.Error(res.message, res.pinRequired)
            is HttpOutcome.NetworkFail -> ApiResult.Error(res.message)
        }
    }

    suspend fun createPrep(
        name: String,
        containerCode: String,
        quantity: Double,
        unit: String,
        madeDate: String,
        expiryDate: String,
        maker: String,
        note: String = ""
    ): ApiResult<PrepBatchDto> = withContext(Dispatchers.IO) {
        val path = "/api/prep"
        val json = gson.toJson(mapOf(
            "name" to name.trim(),
            "containerCode" to containerCode.trim().lowercase(),
            "quantity" to quantity,
            "unit" to unit.trim().ifEmpty { "份" },
            "madeDate" to madeDate.trim(),
            "expiryDate" to expiryDate.trim(),
            "maker" to maker.ifBlank { "廚房人員 (App)" },
            "note" to note.trim()
        ))
        when (val res = httpSend("POST", path, json)) {
            is HttpOutcome.Ok -> try {
                val parsed = gson.fromJson(res.body, PrepCreateResponse::class.java)
                val b = parsed.batch ?: return@withContext ApiResult.Error("建立回傳異常")
                ApiResult.Success(b, parsed.message)
            } catch (e: Exception) { ApiResult.Error(e.message ?: "解析失敗") }
            is HttpOutcome.ClientFail -> ApiResult.Error(res.message, res.pinRequired)
            is HttpOutcome.NetworkFail -> {
                val qSize = enqueueOffline("POST", path, json, "新增備料：$name")
                ApiResult.Queued("無網路！已暫存備料「$name」，恢復連線自動同步", qSize)
            }
        }
    }

    suspend fun updatePrep(prepId: String, quantity: Double? = null, status: String? = null, operator: String): ApiResult<String> =
        withContext(Dispatchers.IO) {
            val clean = prepId.trim().lowercase().removePrefix("fs:")
            val path = "/api/prep/$clean"
            val payload = mutableMapOf<String, Any>("operator" to operator.ifBlank { "廚房人員 (App)" })
            if (quantity != null) payload["quantity"] = quantity
            if (status != null) payload["status"] = status
            val json = gson.toJson(payload)
            when (val res = httpSend("PUT", path, json)) {
                is HttpOutcome.Ok -> ApiResult.Success(extractMessage(res.body, "備料已即時更新"))
                is HttpOutcome.ClientFail -> ApiResult.Error(res.message, res.pinRequired)
                is HttpOutcome.NetworkFail -> {
                    val qSize = enqueueOffline("PUT", path, json, "更新備料 $clean")
                    ApiResult.Queued("離線暫存備料更新 ($clean)，恢復連線自動同步", qSize)
                }
            }
        }

    // ── 底層 HTTP ─────────────────────────────────────────────────────────────

    private sealed class HttpOutcome {
        data class Ok(val body: String) : HttpOutcome()
        data class ClientFail(val message: String, val pinRequired: Boolean = false) : HttpOutcome()
        data class NetworkFail(val message: String) : HttpOutcome()
    }

    private fun normalizeBaseUrl(raw: String): String {
        val trimmed = raw.trim()
        if (trimmed.isEmpty()) return ""
        return try {
            val withScheme = if (!trimmed.startsWith("http://") && !trimmed.startsWith("https://")) {
                if (trimmed.contains("trycloudflare.com") || trimmed.contains("pinggy") || trimmed.contains("lhr.life")) "https://$trimmed" else "http://$trimmed"
            } else trimmed
            val parsed = URL(withScheme)
            val portPart = if (parsed.port != -1 && parsed.port != 80 && parsed.port != 443) ":${parsed.port}" else ""
            "${parsed.protocol}://${parsed.host}$portPart"
        } catch (_: Exception) {
            trimmed.trimEnd('/')
        }
    }

    private fun getCandidateBaseUrls(): List<String> {
        val saved = getServerUrl()
        return if (saved == ADB_REVERSE_URL) listOf(ADB_REVERSE_URL) else listOf(saved, ADB_REVERSE_URL)
    }

    private fun httpGet(path: String): HttpOutcome {
        var lastNetErr = "無法連線後台 (${getServerUrl()})"
        for (base in getCandidateBaseUrls()) {
            var conn: HttpURLConnection? = null
            try {
                conn = (URL("$base$path").openConnection() as HttpURLConnection).apply {
                    requestMethod = "GET"
                    connectTimeout = 3000
                    readTimeout = 3500
                    val pin = getApiPin()
                    if (pin.isNotEmpty()) setRequestProperty("X-API-PIN", pin)
                }
                val code = conn.responseCode
                val body = readStream(if (code in 200..299) conn.inputStream else conn.errorStream)
                if (code in 200..299) return HttpOutcome.Ok(body)
                if (code == 401) return HttpOutcome.ClientFail(extractError(body, "需要安全 PIN 碼"), pinRequired = true)
                if (code in 400..499) return HttpOutcome.ClientFail(extractError(body, "請求失敗 ($code)"))
                lastNetErr = extractError(body, "伺服器錯誤 ($code)")
            } catch (e: Exception) {
                lastNetErr = "無法連線後台 ($base)"
            } finally {
                conn?.disconnect()
            }
        }
        return HttpOutcome.NetworkFail(lastNetErr)
    }

    private fun httpSend(method: String, path: String, jsonBody: String): HttpOutcome {
        var lastNetErr = "無法連線後台 (${getServerUrl()})"
        for (base in getCandidateBaseUrls()) {
            var conn: HttpURLConnection? = null
            try {
                conn = (URL("$base$path").openConnection() as HttpURLConnection).apply {
                    requestMethod = if (method == "PATCH") "POST" else method
                    if (method == "PATCH") {
                        // Android HttpURLConnection 某些舊版不支援 PATCH，先試真實 PATCH 若失敗走 X-HTTP-Method-Override
                        try { requestMethod = "PATCH" } catch (_: Exception) {
                            requestMethod = "POST"
                            setRequestProperty("X-HTTP-Method-Override", "PATCH")
                        }
                    }
                    connectTimeout = 3000
                    readTimeout = 4500
                    doOutput = true
                    setRequestProperty("Content-Type", "application/json; charset=UTF-8")
                    val pin = getApiPin()
                    if (pin.isNotEmpty()) setRequestProperty("X-API-PIN", pin)
                }
                OutputStreamWriter(conn.outputStream, Charsets.UTF_8).use { writer ->
                    writer.write(jsonBody)
                    writer.flush()
                }
                val code = conn.responseCode
                val body = readStream(if (code in 200..299) conn.inputStream else conn.errorStream)
                if (code in 200..299) return HttpOutcome.Ok(body)
                if (code == 401) return HttpOutcome.ClientFail(extractError(body, "需要安全 PIN 碼"), pinRequired = true)
                if (code in 400..499) return HttpOutcome.ClientFail(extractError(body, "送出失敗 ($code)"))
                lastNetErr = extractError(body, "伺服器錯誤 ($code)")
            } catch (e: Exception) {
                lastNetErr = "無法連線後台 ($base)"
            } finally {
                conn?.disconnect()
            }
        }
        return HttpOutcome.NetworkFail(lastNetErr)
    }

    private fun readStream(stream: java.io.InputStream?): String {
        if (stream == null) return ""
        return BufferedReader(InputStreamReader(stream, Charsets.UTF_8)).use { it.readText() }
    }

    private fun extractError(body: String, fallback: String): String = try {
        gson.fromJson(body, JsonObject::class.java)?.get("error")?.asString ?: fallback
    } catch (_: Exception) { fallback }

    private fun extractMessage(body: String, fallback: String): String = try {
        gson.fromJson(body, JsonObject::class.java)?.get("message")?.asString ?: fallback
    } catch (_: Exception) { fallback }
}
