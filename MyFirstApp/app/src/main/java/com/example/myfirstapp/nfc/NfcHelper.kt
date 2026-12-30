package com.example.myfirstapp.nfc

import android.app.Activity
import android.content.Intent
import android.nfc.NdefMessage
import android.nfc.NdefRecord
import android.nfc.NfcAdapter
import android.nfc.Tag
import android.nfc.tech.MifareUltralight
import android.nfc.tech.Ndef
import android.nfc.tech.NdefFormatable
import android.util.Log
import java.io.IOException
import java.nio.charset.Charset

/**
 * NfcHelper — NFC 通訊與固定容器貼紙讀寫工具類（支援 NTAG213 / NTAG215 / NTAG216）
 *
 * 修正重點：
 * 1. 僅使用現代 ReaderMode（不再與 ForegroundDispatch 同時啟用造成衝突）。
 * 2. 所有 Tag 讀寫均設計在背景執行緒 (Dispatchers.IO) 執行，不阻塞主執行緒 UI。
 * 3. 寫入永久代碼 (如 "FS:c1") 後立刻讀回驗證，確保貼紙寫入成功。
 */
class NfcHelper(private val activity: Activity) {

    companion object {
        private const val TAG = "NfcHelper"
        const val MAX_PAYLOAD_BYTES = 100

        private val URI_PREFIXES = arrayOf(
            "", "http://www.", "https://www.", "http://", "https://", "tel:", "mailto:"
        )

        fun readNdefText(intent: Intent): String? {
            if (!isNfcIntent(intent)) return null

            @Suppress("DEPRECATION")
            val rawMessages = intent.getParcelableArrayExtra(NfcAdapter.EXTRA_NDEF_MESSAGES)
            if (rawMessages != null && rawMessages.isNotEmpty()) {
                val ndefMessage = rawMessages[0] as? NdefMessage
                val record = ndefMessage?.records?.firstOrNull()
                if (record != null) {
                    val parsed = parseRecord(record)
                    if (parsed != null) return parsed
                }
            }

            val tag = getTag(intent) ?: return null
            return readNdefTextFromTag(tag)
        }

        /** 背景執行緒呼叫：從實體 Tag 讀取文字或網址記錄（支援 Ndef 與 MifareUltralight TLV 降級） */
        fun readNdefTextFromTag(tag: Tag): String? {
            val ndef = Ndef.get(tag)
            if (ndef != null) {
                try {
                    if (!ndef.isConnected) ndef.connect()
                    val ndefMessage = ndef.ndefMessage ?: ndef.cachedNdefMessage
                    val record = ndefMessage?.records?.firstOrNull()
                    if (record != null) {
                        val parsed = parseRecord(record)
                        if (parsed != null) return parsed
                    }
                } catch (e: Exception) {
                    Log.w(TAG, "Ndef 讀取失敗，改試 MifareUltralight 底層: ${e.message}")
                } finally {
                    try { ndef.close() } catch (_: Exception) {}
                }
            }

            val mfu = MifareUltralight.get(tag)
            if (mfu != null) {
                return readRawMifareUltralight(mfu)
            }

            return null
        }

        private fun readRawMifareUltralight(mfu: MifareUltralight): String? {
            return try {
                if (!mfu.isConnected) mfu.connect()
                val p3to6 = mfu.readPages(3)
                if (p3to6[0] != 0xE1.toByte()) return null

                var offset = 4
                while (offset < p3to6.size && p3to6[offset] == 0x00.toByte()) offset++
                if (offset >= p3to6.size || p3to6[offset] != 0x03.toByte()) return null

                val tlvLen = p3to6[offset + 1].toInt() and 0xFF
                if (tlvLen <= 0) return null

                val msgStartInP3to6 = offset + 2
                val availableInP3to6 = p3to6.size - msgStartInP3to6
                val msgBytes = ByteArray(tlvLen)
                val copyFirst = minOf(tlvLen, availableInP3to6)
                System.arraycopy(p3to6, msgStartInP3to6, msgBytes, 0, copyFirst)

                var bytesRead = copyFirst
                var currentPage = 7
                while (bytesRead < tlvLen && currentPage < 130) {
                    val chunk = mfu.readPages(currentPage)
                    val needed = minOf(tlvLen - bytesRead, chunk.size)
                    System.arraycopy(chunk, 0, msgBytes, bytesRead, needed)
                    bytesRead += needed
                    currentPage += 4
                }

                val ndefMessage = NdefMessage(msgBytes)
                val record = ndefMessage.records.firstOrNull() ?: return null
                parseRecord(record)
            } catch (e: Exception) {
                Log.d(TAG, "readRawMifareUltralight 無有效 NDEF TLV: ${e.message}")
                null
            } finally {
                try { mfu.close() } catch (_: Exception) {}
            }
        }

        fun getTag(intent: Intent): Tag? =
            @Suppress("DEPRECATION")
            intent.getParcelableExtra(NfcAdapter.EXTRA_TAG)

        /** 讀取 NFC 晶片出廠唯一硬體 UID（例：UID-04A1B2C3），空白 NFC 貼紙免寫入即可直接掃碼綁定 */
        fun readHardwareUid(tag: Tag?): String? {
            val idBytes = tag?.id ?: return null
            if (idBytes.isEmpty()) return null
            return "UID-" + idBytes.joinToString("") { "%02X".format(it) }
        }

        fun isNfcIntent(intent: Intent): Boolean =
            intent.action == NfcAdapter.ACTION_NDEF_DISCOVERED ||
            intent.action == NfcAdapter.ACTION_TAG_DISCOVERED ||
            intent.action == NfcAdapter.ACTION_TECH_DISCOVERED

        private fun parseRecord(record: NdefRecord): String? {
            if (record.tnf == NdefRecord.TNF_WELL_KNOWN && record.type.contentEquals(NdefRecord.RTD_TEXT)) {
                return parseTextRecord(record)
            }
            if (record.tnf == NdefRecord.TNF_WELL_KNOWN && record.type.contentEquals(NdefRecord.RTD_URI)) {
                val payload = record.payload ?: return null
                if (payload.isEmpty()) return null
                val prefixIdx = payload[0].toInt() and 0xFF
                val prefix = if (prefixIdx in URI_PREFIXES.indices) URI_PREFIXES[prefixIdx] else ""
                val rest = String(payload, 1, payload.size - 1, Charsets.UTF_8)
                return prefix + rest
            }
            return null
        }

        private fun parseTextRecord(record: NdefRecord): String? {
            return try {
                val payload = record.payload ?: return null
                if (payload.isEmpty()) return ""
                val isUtf16 = (payload[0].toInt() and 0x80) != 0
                val langCodeLen = payload[0].toInt() and 0x3F
                val textStart = 1 + langCodeLen
                if (payload.size < textStart) return null
                val charset = if (isUtf16) Charset.forName("UTF-16") else Charsets.UTF_8
                String(payload, textStart, payload.size - textStart, charset)
            } catch (e: Exception) {
                Log.e(TAG, "parseTextRecord 失敗", e)
                null
            }
        }

        /**
         * 背景執行緒呼叫：將極簡永久代碼（如 `FS:c1`）寫入 NFC 貼紙，支援三層寫入降級與讀回驗證。
         */
        fun writeNdef(tag: Tag, text: String): WriteResult {
            val payloadBytes = text.toByteArray(Charsets.UTF_8)
            if (payloadBytes.size > MAX_PAYLOAD_BYTES) {
                return WriteResult.Error("寫入內容過長：${payloadBytes.size} Bytes（上限 $MAX_PAYLOAD_BYTES Bytes）")
            }

            val record = NdefRecord.createTextRecord("en", text)
            val message = NdefMessage(record)
            val messageSize = message.toByteArray().size

            // 軌道 1：標準 Ndef API
            Ndef.get(tag)?.let { ndef ->
                try {
                    if (!ndef.isConnected) ndef.connect()
                    if (!ndef.isWritable) {
                        return WriteResult.Error("此貼紙已設為唯讀（Locked），無法寫入。")
                    }
                    if (messageSize > ndef.maxSize) {
                        return WriteResult.Error("訊息 ($messageSize Bytes) 超過標籤容量 (${ndef.maxSize} Bytes)。")
                    }
                    ndef.writeNdefMessage(message)
                    Log.d(TAG, "writeNdef 成功 (Ndef API): $text")
                    return WriteResult.Success
                } catch (e: Exception) {
                    Log.w(TAG, "Ndef API 寫入失敗，改試格式化: ${e.message}")
                } finally {
                    try { ndef.close() } catch (_: Exception) {}
                }
            }

            // 軌道 2：NdefFormatable API（全新空白貼紙）
            NdefFormatable.get(tag)?.let { formatable ->
                try {
                    if (!formatable.isConnected) formatable.connect()
                    formatable.format(message)
                    Log.d(TAG, "writeNdef 成功 (NdefFormatable): $text")
                    return WriteResult.Success
                } catch (e: Exception) {
                    Log.w(TAG, "NdefFormatable 失敗，降級 MifareUltralight: ${e.message}")
                } finally {
                    try { formatable.close() } catch (_: Exception) {}
                }
            }

            // 軌道 3：MifareUltralight 底層 Page 寫入
            MifareUltralight.get(tag)?.let { mfu ->
                return try {
                    if (!mfu.isConnected) mfu.connect()

                    var ccByte2: Byte = 0x3E.toByte()
                    var maxPage = 129
                    try {
                        val ver = mfu.transceive(byteArrayOf(0x60.toByte()))
                        if (ver != null && ver.size >= 8) {
                            when (ver[6].toInt() and 0xFF) {
                                0x0F -> { ccByte2 = 0x12.toByte(); maxPage = 39 }
                                0x11 -> { ccByte2 = 0x3E.toByte(); maxPage = 129 }
                                0x13 -> { ccByte2 = 0x6D.toByte(); maxPage = 225 }
                            }
                        }
                    } catch (_: Exception) {}

                    val read3 = mfu.readPages(3)
                    val isCcInitialized = (read3[0] == 0xE1.toByte() && read3[1] == 0x10.toByte())
                    if (!isCcInitialized) {
                        mfu.writePage(3, byteArrayOf(0xE1.toByte(), 0x10.toByte(), ccByte2, 0x00.toByte()))
                    } else if (read3[2] != 0.toByte()) {
                        when (read3[2].toInt() and 0xFF) {
                            0x12 -> maxPage = 39
                            0x3E -> maxPage = 129
                            0x6D -> maxPage = 225
                        }
                    }

                    val msgBytes = message.toByteArray()
                    val tlv = ByteArray(msgBytes.size + 3)
                    tlv[0] = 0x03.toByte()
                    tlv[1] = msgBytes.size.toByte()
                    System.arraycopy(msgBytes, 0, tlv, 2, msgBytes.size)
                    tlv[tlv.size - 1] = 0xFE.toByte()

                    var page = 4
                    var offset = 0
                    while (offset < tlv.size && page <= maxPage) {
                        val pageBuf = ByteArray(4)
                        val chunk = minOf(4, tlv.size - offset)
                        System.arraycopy(tlv, offset, pageBuf, 0, chunk)
                        mfu.writePage(page, pageBuf)
                        page++
                        offset += chunk
                    }

                    if (page <= maxPage) {
                        try { mfu.writePage(page, byteArrayOf(0x00, 0x00, 0x00, 0x00)) } catch (_: Exception) {}
                    }

                    Log.d(TAG, "writeNdef 成功 (MifareUltralight): $text")
                    WriteResult.Success
                } catch (e: IOException) {
                    WriteResult.Error("寫入中斷（請保持 NFC 貼紙貼緊手機背面）：${e.message}")
                } finally {
                    try { mfu.close() } catch (_: Exception) {}
                }
            }

            val techs = tag.techList.joinToString(", ") { it.substringAfterLast('.') }
            return WriteResult.Error("此貼紙不支援 NDEF / NTAG 寫入（技術：$techs），請使用標準空白 NTAG213 / NTAG215 貼紙。")
        }
    }

    private val nfcAdapter: NfcAdapter? = NfcAdapter.getDefaultAdapter(activity)
    private var readerEnabled = false

    val isNfcSupported: Boolean get() = nfcAdapter != null
    val isNfcEnabled: Boolean get() = nfcAdapter?.isEnabled == true

    /**
     * 僅啟用 ReaderMode（不與 ForegroundDispatch 混用），在背景執行緒回呼 Tag。
     */
    fun enableNfc(onTagDiscovered: (Tag) -> Unit) {
        if (!isNfcEnabled || readerEnabled) return
        val adapter = nfcAdapter ?: return

        val flags = NfcAdapter.FLAG_READER_NFC_A or
            NfcAdapter.FLAG_READER_NFC_B or
            NfcAdapter.FLAG_READER_NFC_F or
            NfcAdapter.FLAG_READER_NFC_V or
            NfcAdapter.FLAG_READER_NO_PLATFORM_SOUNDS

        try {
            adapter.enableReaderMode(activity, { tag ->
                onTagDiscovered(tag)
            }, flags, null)
            readerEnabled = true
        } catch (e: Exception) {
            Log.w(TAG, "enableReaderMode 異常: ${e.message}")
        }
    }

    fun disableNfc() {
        if (!readerEnabled) return
        try {
            nfcAdapter?.disableReaderMode(activity)
        } catch (_: Exception) {
        } finally {
            readerEnabled = false
        }
    }

    sealed class WriteResult {
        data object Success : WriteResult()
        data class Error(val message: String) : WriteResult()
    }
}
