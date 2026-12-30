package com.example.myfirstapp.ui.stickers

import android.content.res.ColorStateList
import android.graphics.Color
import android.graphics.Typeface
import android.os.Bundle
import android.view.Gravity
import android.view.LayoutInflater
import android.view.View
import android.view.ViewGroup
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import androidx.fragment.app.Fragment
import androidx.fragment.app.activityViewModels
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.lifecycleScope
import androidx.lifecycle.repeatOnLifecycle
import com.example.myfirstapp.R
import com.example.myfirstapp.databinding.FragmentStickerSetupBinding
import com.example.myfirstapp.nfc.NfcHelper
import com.example.myfirstapp.ui.viewmodel.MainViewModel
import com.example.myfirstapp.ui.viewmodel.PendingNfcWrite
import com.example.myfirstapp.util.HapticFeedbackHelper
import com.example.myfirstapp.util.QrBitmapHelper
import com.example.myfirstapp.util.UiKit
import com.example.myfirstapp.util.UiKit.dp
import com.example.myfirstapp.util.UiKit.dpf
import com.google.android.material.button.MaterialButton
import com.google.android.material.card.MaterialCardView
import com.google.android.material.dialog.MaterialAlertDialogBuilder
import kotlinx.coroutines.launch

/**
 * 流程 4：貼紙中心（嚴格 1 對 1 單次綁定鎖定版）
 * - 絕不自動選取待命，必須手動點選「尚未綁定」項目才進入綁定待命狀態
 * - 綁定 NFC 一律以實體晶片硬體 UID 向後端鎖定 1 對 1，綁完立刻解除待命防二次誤綁
 * - 已綁定項目顯示 🔒 鎖定標記，禁止重複綁定造成分區與細項混綁
 */
class StickerSetupFragment : Fragment() {

    private var _binding: FragmentStickerSetupBinding? = null
    private val binding get() = _binding!!
    private val viewModel: MainViewModel by activityViewModels()

    private data class StickerEntry(
        val targetType: String, // "container" | "unit" | "prep"
        val targetId: String,
        val payload: String,
        val boundTagCode: String,
        val title: String,
        val subtitle: String
    )

    private var currentMode: String = "zones"
    private var selectedTargetKey: String? = null // "${targetType}:${targetId}"
    private var selectedEntry: StickerEntry? = null

    override fun onCreateView(
        inflater: LayoutInflater, container: ViewGroup?, savedInstanceState: Bundle?
    ): View {
        _binding = FragmentStickerSetupBinding.inflate(inflater, container, false)
        return binding.root
    }

    override fun onViewCreated(view: View, savedInstanceState: Bundle?) {
        super.onViewCreated(view, savedInstanceState)

        binding.btnSyncContainers.setOnClickListener { viewModel.refreshAllActive(silent = false) }
        binding.btnTabZones.setOnClickListener { switchTab("zones") }
        binding.btnTabUnits.setOnClickListener { switchTab("units") }
        binding.btnTabPrep.setOnClickListener { switchTab("prep") }

        updateTabButtons()
        disarmSelection("🔒 單次綁定保護：請先點選下方「未綁定」項目，再將空白 NFC 靠上手機背面")

        viewLifecycleOwner.lifecycleScope.launch {
            viewLifecycleOwner.repeatOnLifecycle(Lifecycle.State.STARTED) {
                launch { viewModel.containers.collect { if (currentMode == "zones") rebuildList() } }
                launch { viewModel.activeUnits.collect { if (currentMode == "units") rebuildList() } }
                launch { viewModel.prepData.collect { if (currentMode == "prep") rebuildList() } }
            }
        }

        viewLifecycleOwner.lifecycleScope.launch {
            viewLifecycleOwner.repeatOnLifecycle(Lifecycle.State.RESUMED) {
                viewModel.nfcWriteResult.collect { (task, result) ->
                    when (result) {
                        is NfcHelper.WriteResult.Success -> {
                            HapticFeedbackHelper.vibrateSuccess(requireContext())
                            // 綁定完成立即解除待命，防止再靠到一次造成重複綁定或混綁！
                            selectedTargetKey = null
                            selectedEntry = null
                            viewModel.pendingNfcWrite = null
                            binding.cardNfcWriteStatus.setBackgroundResource(R.drawable.bg_hero_emerald)
                            binding.tvNfcWriteStatus.text = "🎉 單次綁定完成！[${task.payload}] ➔ ${task.displayLabel}\n已自動解除待命防止重複誤綁"
                            Toast.makeText(context, "✅ 綁定鎖定成功：${task.displayLabel}", Toast.LENGTH_LONG).show()
                            rebuildList()
                        }
                        is NfcHelper.WriteResult.Error -> {
                            binding.cardNfcWriteStatus.background = UiKit.roundedBg(requireContext(), "#E11D48", 22f)
                            binding.tvNfcWriteStatus.text = "⛔ 綁定已攔截：${result.message}"
                            MaterialAlertDialogBuilder(requireContext())
                                .setTitle("🔒 貼紙單次綁定保護")
                                .setMessage(result.message)
                                .setPositiveButton("我知道了", null)
                                .show()
                        }
                    }
                }
            }
        }
    }

    override fun onResume() {
        super.onResume()
        armSelectedBindIfValid()
    }

    override fun onPause() {
        super.onPause()
        viewModel.pendingNfcWrite = null
    }

    private fun switchTab(mode: String) {
        currentMode = mode
        // 切換分頁一律清除待命狀態，絕對避免切去「酒瓶細項」時自動幫分區貼紙覆寫成酒瓶！
        disarmSelection("🔒 請手動點選一個「尚未綁定」的項目，再靠上全新空白 NFC 貼紙")
        updateTabButtons()
        rebuildList()
    }

    private fun disarmSelection(bannerText: String) {
        selectedTargetKey = null
        selectedEntry = null
        viewModel.pendingNfcWrite = null
        _binding?.let { b ->
            b.cardNfcWriteStatus.background = UiKit.roundedBg(requireContext(), "#475569", 22f)
            b.tvNfcWriteStatus.text = bannerText
        }
    }

    private fun updateTabButtons() {
        fun styleBtn(btn: MaterialButton, active: Boolean) {
            btn.backgroundTintList = ColorStateList.valueOf(
                Color.parseColor(if (active) "#4F46E5" else "#00000000")
            )
            btn.setTextColor(if (active) Color.WHITE else Color.parseColor("#64748B"))
        }
        styleBtn(binding.btnTabZones, currentMode == "zones")
        styleBtn(binding.btnTabUnits, currentMode == "units")
        styleBtn(binding.btnTabPrep, currentMode == "prep")
    }

    private fun getEntriesForCurrentMode(): List<StickerEntry> = when (currentMode) {
        "units" -> viewModel.activeUnits.value.map { u ->
            StickerEntry(
                targetType = "unit",
                targetId = u.unitId,
                payload = u.tagPayload.ifBlank { "FS:${u.unitId}" },
                boundTagCode = u.boundTagCode,
                title = u.itemName,
                subtitle = "${u.unitId} · ${if (u.unitKind == "bottle") "單瓶秤重" else "進貨批次"} · 剩 ${u.remainingMl ?: u.quantity}${if (u.unitKind == "bottle") "ml" else u.unit}" +
                    if (u.expiryDate.isNotBlank()) " · 到期 ${u.expiryDate}" else ""
            )
        }
        "prep" -> (viewModel.prepData.value?.batches ?: emptyList()).map { p ->
            StickerEntry(
                targetType = "prep",
                targetId = p.prepId,
                payload = p.tagPayload.ifBlank { "FS:${p.prepId}" },
                boundTagCode = p.boundTagCode,
                title = p.name,
                subtitle = "${p.prepId} · 製作 ${p.madeDate} · 到期 ${p.expiryDate} · ${p.containerName}"
            )
        }
        else -> viewModel.containers.value.map { c ->
            StickerEntry(
                targetType = "container",
                targetId = c.code,
                payload = if (c.boundTagCode.isNotBlank()) "FS:${c.boundTagCode}" else "FS:${c.code}",
                boundTagCode = c.boundTagCode,
                title = c.name,
                subtitle = "${c.code} · ${c.itemCount} 品項" + (if (c.detailMode) " · 細項模式 ON" else "") + (if (c.desc.isNotBlank()) " · ${c.desc}" else "")
            )
        }
    }

    private fun armSelectedBindIfValid() {
        val e = selectedEntry
        if (e != null && e.boundTagCode.isBlank()) {
            viewModel.pendingNfcWrite = PendingNfcWrite(
                targetType = e.targetType,
                targetId = e.targetId,
                payload = e.payload,
                displayLabel = e.title
            )
            binding.cardNfcWriteStatus.setBackgroundResource(R.drawable.bg_hero_violet)
            binding.tvNfcWriteStatus.text = "📡 待命綁定：${e.title} (${e.targetId})\n請將一張「未使用過」的空白 NFC 貼紙靠上手機背面"
        } else {
            viewModel.pendingNfcWrite = null
        }
    }

    private fun rebuildList() {
        val entries = getEntriesForCurrentMode()
        // 若目前選取的項目已經被綁定完成，自動解除選取
        if (selectedTargetKey != null) {
            val fresh = entries.find { "${it.targetType}:${it.targetId}" == selectedTargetKey }
            if (fresh == null || fresh.boundTagCode.isNotBlank()) {
                selectedTargetKey = null
                selectedEntry = null
                viewModel.pendingNfcWrite = null
            } else {
                selectedEntry = fresh
                if (isResumed) armSelectedBindIfValid()
            }
        }

        val layout = binding.layoutStickerContainers
        layout.removeAllViews()
        val ctx = requireContext()

        if (entries.isEmpty()) {
            layout.addView(TextView(ctx).apply {
                text = "此分類目前沒有項目，請先同步或新增資料。"
                textSize = 13f
                gravity = Gravity.CENTER
                setTextColor(Color.parseColor("#94A3B8"))
                setPadding(ctx.dp(12), ctx.dp(24), ctx.dp(12), ctx.dp(24))
            })
            return
        }

        entries.forEach { e ->
            val key = "${e.targetType}:${e.targetId}"
            val isBound = e.boundTagCode.isNotBlank()
            val isSelected = !isBound && selectedTargetKey == key

            val card = MaterialCardView(ctx).apply {
                layoutParams = LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT,
                    LinearLayout.LayoutParams.WRAP_CONTENT
                ).apply { bottomMargin = ctx.dp(10) }
                radius = ctx.dpf(16f)
                cardElevation = 0f
                strokeWidth = ctx.dp(if (isSelected) 2 else 1)
                strokeColor = Color.parseColor(
                    when {
                        isSelected -> "#4F46E5"
                        isBound -> "#A7F3D0"
                        else -> "#E2E8F0"
                    }
                )
                setCardBackgroundColor(
                    Color.parseColor(
                        when {
                            isSelected -> "#EEF2FF"
                            isBound -> "#F0FDF4"
                            else -> "#F8FAFC"
                        }
                    )
                )
                setOnClickListener {
                    if (isBound) {
                        Toast.makeText(
                            ctx,
                            "🔒「${e.title}」已單次綁定 ${e.boundTagCode}，禁止重複綁定（如需更換請先到 Web 貼紙中心解綁）",
                            Toast.LENGTH_LONG
                        ).show()
                        return@setOnClickListener
                    }
                    if (isSelected) {
                        disarmSelection("已取消待命 · 點選下方任一「未綁定」項目再靠上空白 NFC")
                        rebuildList()
                    } else {
                        selectedTargetKey = key
                        selectedEntry = e
                        armSelectedBindIfValid()
                        rebuildList()
                        Toast.makeText(ctx, "📡 已待命綁定「${e.title}」，靠上空白 NFC 即可單次鎖定", Toast.LENGTH_SHORT).show()
                    }
                }
            }

            val row = LinearLayout(ctx).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
                setPadding(ctx.dp(14), ctx.dp(12), ctx.dp(12), ctx.dp(12))
            }
            val infoCol = LinearLayout(ctx).apply {
                layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply {
                    marginEnd = ctx.dp(8)
                }
                orientation = LinearLayout.VERTICAL
            }

            val headRow = LinearLayout(ctx).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
            }
            val badgeText = when {
                isBound -> "🔒 ${e.boundTagCode}"
                isSelected -> "📡 待命中"
                else -> "未綁定"
            }
            headRow.addView(
                UiKit.pillBadge(
                    ctx,
                    text = badgeText,
                    bgHex = when {
                        isBound -> "#059669"
                        isSelected -> "#4F46E5"
                        else -> "#FFFFFF"
                    },
                    textHex = if (isBound || isSelected) "#FFFFFF" else "#64748B",
                    strokeHex = if (isBound || isSelected) null else "#CBD5E1",
                    textSizeSp = 10.5f
                )
            )
            headRow.addView(TextView(ctx).apply {
                text = "  ${e.title}"
                textSize = 14f
                setTypeface(typeface, Typeface.BOLD)
                setTextColor(Color.parseColor("#0F172A"))
                maxLines = 1
            })
            infoCol.addView(headRow)

            infoCol.addView(TextView(ctx).apply {
                text = e.subtitle
                textSize = 11.5f
                setTextColor(Color.parseColor("#64748B"))
                setPadding(0, ctx.dp(5), 0, 0)
            })

            val qrBtn = UiKit.pillButton(ctx, "QR", "#FFFFFF", "#5B21B6", "#DDD6FE", 12, 12f) {
                showQrDialog(e)
            }.apply {
                layoutParams = LinearLayout.LayoutParams(ctx.dp(54), ctx.dp(36))
            }

            row.addView(infoCol)
            row.addView(qrBtn)
            card.addView(row)
            layout.addView(card)
        }
    }

    private fun showQrDialog(entry: StickerEntry) {
        val ctx = requireContext()
        val bmp = QrBitmapHelper.generateQrBitmap(entry.payload, 560)
        val box = LinearLayout(ctx).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_HORIZONTAL
            setPadding(ctx.dp(24), ctx.dp(16), ctx.dp(24), ctx.dp(10))
        }
        if (bmp != null) {
            val qrCard = MaterialCardView(ctx).apply {
                radius = ctx.dpf(18f)
                cardElevation = 0f
                strokeWidth = ctx.dp(1)
                strokeColor = Color.parseColor("#E2E8F0")
                setCardBackgroundColor(Color.WHITE)
            }
            qrCard.addView(ImageView(ctx).apply {
                setImageBitmap(bmp)
                setPadding(ctx.dp(14), ctx.dp(14), ctx.dp(14), ctx.dp(14))
                layoutParams = LinearLayout.LayoutParams(ctx.dp(220), ctx.dp(220))
            })
            box.addView(qrCard)
        }
        box.addView(
            UiKit.pillBadge(ctx, entry.payload, "#EEF2FF", "#4338CA", "#C7D2FE", 13f).apply {
                layoutParams = LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.WRAP_CONTENT,
                    LinearLayout.LayoutParams.WRAP_CONTENT
                ).apply { topMargin = ctx.dp(14) }
            }
        )
        box.addView(TextView(ctx).apply {
            text = "${entry.title}\n${entry.subtitle}"
            textSize = 13f
            setTextColor(Color.parseColor("#475569"))
            gravity = Gravity.CENTER
            setPadding(0, ctx.dp(8), 0, 0)
        })
        MaterialAlertDialogBuilder(ctx)
            .setTitle("🏷️ 永久 QR Code 貼紙")
            .setView(box)
            .setPositiveButton("關閉", null)
            .show()
    }

    override fun onDestroyView() {
        super.onDestroyView()
        viewModel.pendingNfcWrite = null
        _binding = null
    }
}
