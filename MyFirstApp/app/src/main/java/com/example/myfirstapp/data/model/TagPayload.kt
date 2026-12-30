package com.example.myfirstapp.data.model

import android.net.Uri
import com.google.gson.Gson
import com.google.gson.annotations.SerializedName

/**
 * 統一解析所有 FOODSYNC QR / NFC 貼紙：
 * - `FS_SERVER:https://...`          → Web 伺服器配對
 * - `FS:T001` / `T001` / `UID-xxxx`  → 預製編號貼紙或空白 NFC 硬體 UID（由後端 /resolve 判別已綁／未綁）
 * - `FS:c1` / `FS:u1` / `FS:p1`      → 直接編號（由後端 /resolve 向下相容）
 */
sealed class ParsedTag {
    data class Container(val code: String) : ParsedTag()
    data class UnitBottle(val unitId: String) : ParsedTag()
    data class PrepBatch(val prepId: String) : ParsedTag()
    data class PoolTag(val tagCode: String) : ParsedTag()
    data class ServerPairing(val info: ServerPairingInfo) : ParsedTag()
    data class Unknown(val rawText: String) : ParsedTag()
}

data class ContainerTag(
    @SerializedName("c") val code: String,
    @SerializedName("name") val name: String = ""
) {
    fun toPermanentPayload(): String = "FS:${code.trim().lowercase()}"
}

data class ServerPairingInfo(
    val baseUrl: String,
    val pin: String? = null
) {
    companion object {
        private val urlRegex = Regex("""(https?://[^\s]+)""", RegexOption.IGNORE_CASE)

        fun parse(raw: String?): ServerPairingInfo? {
            if (raw.isNullOrBlank()) return null
            val trimmed = raw.trim()

            val isExplicitPairing = trimmed.startsWith("FS_SERVER:", ignoreCase = true)
            val candidate = if (isExplicitPairing) {
                trimmed.substring("FS_SERVER:".length).trim()
            } else if (trimmed.startsWith("http://", ignoreCase = true) || trimmed.startsWith("https://", ignoreCase = true)) {
                trimmed
            } else {
                urlRegex.find(trimmed)?.groupValues?.get(1) ?: return null
            }

            return try {
                val uri = Uri.parse(candidate)
                val scheme = uri.scheme ?: return null
                val host = uri.host ?: return null
                val portPart = if (uri.port != -1 && uri.port != 80 && uri.port != 443) ":${uri.port}" else ""
                val cleanBase = "$scheme://$host$portPart"
                val pin = uri.getQueryParameter("pin")?.trim()
                ServerPairingInfo(baseUrl = cleanBase, pin = pin?.takeIf { it.isNotEmpty() })
            } catch (_: Exception) {
                null
            }
        }
    }
}

object TagPayloadParser {
    private val gson = Gson()
    private val validCodeRegex = Regex("""^[a-z0-9][a-z0-9_-]{0,31}$""", RegexOption.IGNORE_CASE)
    private val poolTagRegex = Regex("""^(?:T\d+|UID-[a-f0-9]+)$""", RegexOption.IGNORE_CASE)
    private val unitCodeRegex = Regex("""^u\d+$""", RegexOption.IGNORE_CASE)
    private val prepCodeRegex = Regex("""^p\d+$""", RegexOption.IGNORE_CASE)
    private val fsPrefixRegex = Regex("""^FS:([a-z0-9][a-z0-9_-]{0,31})$""", RegexOption.IGNORE_CASE)
    private val urlUnitRegex = Regex("""[?&]u=(u\d+)""", RegexOption.IGNORE_CASE)
    private val urlPrepRegex = Regex("""[?&]p=(p\d+)""", RegexOption.IGNORE_CASE)
    private val urlContainerRegex = Regex("""[?&]c=([a-z0-9][a-z0-9_-]{0,31})""", RegexOption.IGNORE_CASE)

    /** 從任意 QR / NFC 字串萃取標準貼紙代碼（供 /api/tags/:code/resolve 與 /api/tags/bind 使用） */
    fun extractResolvableCode(raw: String?): String? {
        return when (val p = parse(raw)) {
            is ParsedTag.PoolTag -> p.tagCode
            is ParsedTag.Container -> p.code
            is ParsedTag.UnitBottle -> p.unitId
            is ParsedTag.PrepBatch -> p.prepId
            else -> null
        }
    }

    fun parse(raw: String?): ParsedTag? {
        if (raw.isNullOrBlank()) return null
        val trimmed = raw.trim()

        if (trimmed.startsWith("FS_SERVER:", ignoreCase = true)) {
            ServerPairingInfo.parse(trimmed)?.let { return ParsedTag.ServerPairing(it) }
        }

        fsPrefixRegex.matchEntire(trimmed)?.let { match ->
            return classifyId(match.groupValues[1])
        }

        urlUnitRegex.find(trimmed)?.let { return ParsedTag.UnitBottle(it.groupValues[1].lowercase()) }
        urlPrepRegex.find(trimmed)?.let { return ParsedTag.PrepBatch(it.groupValues[1].lowercase()) }
        urlContainerRegex.find(trimmed)?.let { return ParsedTag.Container(it.groupValues[1].lowercase()) }

        if (validCodeRegex.matches(trimmed)) {
            return classifyId(trimmed)
        }

        try {
            val parsed = gson.fromJson(trimmed, ContainerTag::class.java)
            @Suppress("SENSELESS_COMPARISON")
            if (parsed != null && !parsed.code.isNullOrBlank() && validCodeRegex.matches(parsed.code.trim())) {
                return ParsedTag.Container(parsed.code.trim().lowercase())
            }
        } catch (_: Throwable) {}

        if (trimmed.startsWith("http://", ignoreCase = true) || trimmed.startsWith("https://", ignoreCase = true)) {
            ServerPairingInfo.parse(trimmed)?.let { return ParsedTag.ServerPairing(it) }
        }

        return ParsedTag.Unknown(trimmed)
    }

    private fun classifyId(id: String): ParsedTag = when {
        poolTagRegex.matches(id) -> ParsedTag.PoolTag(id.uppercase())
        unitCodeRegex.matches(id) -> ParsedTag.UnitBottle(id.lowercase())
        prepCodeRegex.matches(id) -> ParsedTag.PrepBatch(id.lowercase())
        else -> ParsedTag.Container(id.lowercase())
    }
}
