package com.example.myfirstapp.ui.prep

import android.app.DatePickerDialog
import android.graphics.Color
import android.graphics.Typeface
import android.os.Bundle
import android.text.InputType
import android.view.Gravity
import android.view.LayoutInflater
import android.view.View
import android.view.ViewGroup
import android.widget.ArrayAdapter
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.Spinner
import android.widget.TextView
import android.widget.Toast
import androidx.fragment.app.Fragment
import androidx.fragment.app.activityViewModels
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.lifecycleScope
import androidx.lifecycle.repeatOnLifecycle
import com.example.myfirstapp.databinding.FragmentPrepBinding
import com.example.myfirstapp.network.PrepBatchDto
import com.example.myfirstapp.network.PrepTemplateDto
import com.example.myfirstapp.ui.MainActivity
import com.example.myfirstapp.ui.viewmodel.MainViewModel
import com.example.myfirstapp.util.HapticFeedbackHelper
import com.example.myfirstapp.util.UiKit
import com.example.myfirstapp.util.UiKit.dp
import com.example.myfirstapp.util.UiKit.dpf
import com.google.android.material.card.MaterialCardView
import com.google.android.material.dialog.MaterialAlertDialogBuilder
import com.journeyapps.barcodescanner.ScanContract
import com.journeyapps.barcodescanner.ScanOptions
import kotlinx.coroutines.launch
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import kotlin.math.abs

/**
 * 流程 3：廚房與酒吧備料效期管理（左色條警示卡片 ＋ 日期晶片 ＋ 貼紙綁定）
 */
class PrepFragment : Fragment() {

    private var _binding: FragmentPrepBinding? = null
    private val binding get() = _binding!!
    private val viewModel: MainViewModel by activityViewModels()

    private val dateFmt = DateTimeFormatter.ofPattern("yyyy-MM-dd")

    private val qrScannerLauncher = registerForActivityResult(ScanContract()) { result ->
        val raw = result.contents ?: return@registerForActivityResult
        viewModel.dispatchQrResult(raw)
    }

    override fun onCreateView(
        inflater: LayoutInflater, container: ViewGroup?, savedInstanceState: Bundle?
    ): View {
        _binding = FragmentPrepBinding.inflate(inflater, container, false)
        return binding.root
    }

    override fun onViewCreated(view: View, savedInstanceState: Bundle?) {
        super.onViewCreated(view, savedInstanceState)

        binding.btnScanQrPrep.setOnClickListener {
            val options = ScanOptions().apply {
                setDesiredBarcodeFormats(ScanOptions.QR_CODE)
                setPrompt("請掃描備料貼紙或預製空白 QR 貼紙 (FS:T001)")
                setBeepEnabled(true)
                setOrientationLocked(true)
            }
            qrScannerLauncher.launch(options)
        }

        binding.btnAddPrep.setOnClickListener { showCreatePrepDialog(null) }

        viewModel.loadPrepList()

        viewLifecycleOwner.lifecycleScope.launch {
            viewLifecycleOwner.repeatOnLifecycle(Lifecycle.State.STARTED) {
                viewModel.prepData.collect { resp ->
                    if (resp != null) {
                        val alertCount = resp.batches.count { it.expiryStatus == "expired" || it.expiryStatus == "expiring_soon" }
                        binding.tvPrepSummary.text = "使用中 ${resp.batches.size} 批  ·  需注意效期 $alertCount 批"
                        renderTemplates(resp.templates)
                        renderBatches(resp.batches)
                    }
                }
            }
        }
    }

    private fun renderTemplates(templates: List<PrepTemplateDto>) {
        val row = binding.layoutPrepTemplates
        row.removeAllViews()
        val ctx = requireContext()

        templates.forEach { tpl ->
            val btn = UiKit.pillButton(
                ctx = ctx,
                label = "⚡ ${tpl.name} (+${tpl.defaultShelfLifeDays}天)",
                bgHex = "#26FFFFFF",
                textHex = "#FFFFFF",
                strokeHex = "#59FFFFFF",
                cornerDp = 999,
                textSizeSp = 12f
            ) { showCreatePrepDialog(tpl) }
            btn.layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT,
                ctx.dp(34)
            ).apply { marginEnd = ctx.dp(8) }
            row.addView(btn)
        }
    }

    private fun renderBatches(batches: List<PrepBatchDto>) {
        val listLayout = binding.layoutPrepBatches
        listLayout.removeAllViews()
        val ctx = requireContext()

        if (batches.isEmpty()) {
            val emptyCard = MaterialCardView(ctx).apply {
                layoutParams = LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT,
                    LinearLayout.LayoutParams.WRAP_CONTENT
                )
                radius = ctx.dpf(18f)
                cardElevation = 0f
                strokeWidth = ctx.dp(1)
                strokeColor = Color.parseColor("#E2E8F0")
                setCardBackgroundColor(Color.WHITE)
            }
            emptyCard.addView(TextView(ctx).apply {
                text = "目前尚無使用中的備料紀錄\n點擊上方「常用範本」或「手動新增備料」開始追蹤效期"
                textSize = 13f
                setTextColor(Color.parseColor("#64748B"))
                setPadding(ctx.dp(20), ctx.dp(28), ctx.dp(20), ctx.dp(28))
                gravity = Gravity.CENTER
            })
            listLayout.addView(emptyCard)
            return
        }

        batches.forEach { b ->
            val isExpired = b.expiryStatus == "expired"
            val isSoon = b.expiryStatus == "expiring_soon"

            val accentHex = when {
                isExpired -> "#E11D48"
                isSoon -> "#F59E0B"
                else -> "#10B981"
            }

            val card = MaterialCardView(ctx).apply {
                layoutParams = LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT,
                    LinearLayout.LayoutParams.WRAP_CONTENT
                ).apply { bottomMargin = ctx.dp(12) }
                radius = ctx.dpf(18f)
                cardElevation = 0f
                strokeWidth = ctx.dp(1)
                strokeColor = when {
                    isExpired -> Color.parseColor("#FDA4AF")
                    isSoon -> Color.parseColor("#FDE68A")
                    else -> Color.parseColor("#E2E8F0")
                }
                setCardBackgroundColor(Color.WHITE)
            }

            val shell = LinearLayout(ctx).apply {
                orientation = LinearLayout.HORIZONTAL
            }

            // 左側狀態色條
            shell.addView(View(ctx).apply {
                layoutParams = LinearLayout.LayoutParams(ctx.dp(5), LinearLayout.LayoutParams.MATCH_PARENT)
                setBackgroundColor(Color.parseColor(accentHex))
            })

            val inner = LinearLayout(ctx).apply {
                layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
                orientation = LinearLayout.VERTICAL
                setPadding(ctx.dp(14), ctx.dp(12), ctx.dp(14), ctx.dp(12))
            }

            // 標題 + 效期倒數膠囊
            val topRow = LinearLayout(ctx).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
            }
            topRow.addView(TextView(ctx).apply {
                layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
                text = b.name
                textSize = 15f
                setTypeface(typeface, Typeface.BOLD)
                setTextColor(Color.parseColor("#0F172A"))
            })

            val countdownBadge = when {
                isExpired -> UiKit.pillBadge(ctx, "🚨 過期 ${abs(b.daysLeft ?: 0)} 天", "#E11D48", "#FFFFFF")
                isSoon && b.daysLeft == 0 -> UiKit.pillBadge(ctx, "⚠ 今天到期", "#D97706", "#FFFFFF")
                isSoon -> UiKit.pillBadge(ctx, "⚠ 剩 ${b.daysLeft} 天", "#FEF3C7", "#92400E", "#FDE68A")
                else -> UiKit.pillBadge(ctx, "✓ 剩 ${b.daysLeft ?: "-"} 天", "#ECFDF5", "#065F46", "#A7F3D0")
            }
            topRow.addView(countdownBadge)
            inner.addView(topRow)

            // 貼紙碼 + 數量 + 分區晶片列
            val metaRow = LinearLayout(ctx).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
                layoutParams = LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT,
                    LinearLayout.LayoutParams.WRAP_CONTENT
                ).apply { topMargin = ctx.dp(7) }
            }
            val isBoundPool = b.boundTagCode.isNotBlank()
            metaRow.addView(
                UiKit.pillBadge(
                    ctx,
                    text = if (isBoundPool) "🏷 ${b.tagPayload}" else b.tagPayload,
                    bgHex = if (isBoundPool) "#EDE9FE" else "#F1F5F9",
                    textHex = if (isBoundPool) "#5B21B6" else "#475569",
                    textSizeSp = 10f
                )
            )
            val qtyStr = if (b.quantity == b.quantity.toLong().toDouble()) b.quantity.toLong().toString() else b.quantity.toString()
            metaRow.addView(TextView(ctx).apply {
                text = "  $qtyStr ${b.unit}  ·  ${b.containerName}  ·  ${b.maker}"
                textSize = 12f
                setTextColor(Color.parseColor("#475569"))
            })
            inner.addView(metaRow)

            // 製作日 ➔ 到期日 雙欄軟灰條
            val dateStrip = LinearLayout(ctx).apply {
                orientation = LinearLayout.HORIZONTAL
                background = UiKit.roundedBg(ctx, "#F8FAFC", 10f, "#E2E8F0")
                setPadding(ctx.dp(10), ctx.dp(7), ctx.dp(10), ctx.dp(7))
                layoutParams = LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT,
                    LinearLayout.LayoutParams.WRAP_CONTENT
                ).apply { topMargin = ctx.dp(8) }
            }
            dateStrip.addView(TextView(ctx).apply {
                layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
                text = "製作日  ${b.madeDate}"
                textSize = 11f
                setTextColor(Color.parseColor("#64748B"))
            })
            dateStrip.addView(TextView(ctx).apply {
                layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
                gravity = Gravity.END
                text = "到期日  ${b.expiryDate}"
                textSize = 11f
                setTypeface(typeface, Typeface.BOLD)
                setTextColor(Color.parseColor(if (isExpired) "#BE123C" else if (isSoon) "#B45309" else "#0F172A"))
            })
            inner.addView(dateStrip)

            // 操作按鈕列
            val btnRow = LinearLayout(ctx).apply {
                orientation = LinearLayout.HORIZONTAL
                layoutParams = LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT,
                    LinearLayout.LayoutParams.WRAP_CONTENT
                ).apply { topMargin = ctx.dp(10) }
            }

            fun addBtn(lbl: String, bg: String, fg: String, stroke: String?, isLast: Boolean = false, onClick: () -> Unit) {
                val btn = UiKit.pillButton(ctx, lbl, bg, fg, stroke, 10, 11.5f, onClick)
                btn.layoutParams = LinearLayout.LayoutParams(0, ctx.dp(34), 1f).apply {
                    if (!isLast) marginEnd = ctx.dp(6)
                }
                btnRow.addView(btn)
            }

            addBtn("改餘量", "#EEF2FF", "#3730A3", "#C7D2FE") {
                (activity as? MainActivity)?.showPrepQuickActionDialog(b)
            }
            if (!isBoundPool) {
                addBtn("🏷 綁貼紙", "#F5F3FF", "#6D28D9", "#DDD6FE") {
                    (activity as? MainActivity)?.openBindExistingTargetDialog("prep", b.prepId, "備料：${b.name}（到期 ${b.expiryDate}）")
                }
            }
            addBtn("✓ 用完", "#ECFDF5", "#065F46", "#A7F3D0") {
                viewModel.updatePrepBatch(b.prepId, status = "used_up") { ok ->
                    if (ok) HapticFeedbackHelper.vibrateSuccess(ctx)
                }
            }
            addBtn("報廢", "#FFF1F2", "#BE123C", "#FECDD3", isLast = true) {
                viewModel.updatePrepBatch(b.prepId, status = "discarded") { ok ->
                    if (ok) HapticFeedbackHelper.vibrateSuccess(ctx)
                }
            }

            inner.addView(btnRow)
            shell.addView(inner)
            card.addView(shell)
            listLayout.addView(card)
        }
    }

    private fun showCreatePrepDialog(tpl: PrepTemplateDto?) {
        val ctx = requireContext()
        val today = LocalDate.now()
        var madeDateStr = today.format(dateFmt)
        var expiryDateStr = today.plusDays((tpl?.defaultShelfLifeDays ?: 3).toLong()).format(dateFmt)

        val scroll = ScrollView(ctx)
        val form = LinearLayout(ctx).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(ctx.dp(22), ctx.dp(12), ctx.dp(22), ctx.dp(6))
        }
        scroll.addView(form)

        val etName = UiKit.styledInput(ctx, "例：鮮榨黃檸檬汁", tpl?.name ?: "")

        val containers = viewModel.containers.value
        val spinnerBox = FrameLayout(ctx).apply {
            background = UiKit.roundedBg(ctx, "#F8FAFC", 12f, "#CBD5E1")
            setPadding(ctx.dp(6), ctx.dp(2), ctx.dp(6), ctx.dp(2))
        }
        val spinner = Spinner(ctx).apply {
            adapter = ArrayAdapter(ctx, android.R.layout.simple_spinner_dropdown_item, containers.map { "${it.code}: ${it.name}" })
            val defaultIdx = containers.indexOfFirst { it.code == (tpl?.containerCode ?: "c5") }
            if (defaultIdx >= 0) setSelection(defaultIdx)
        }
        spinnerBox.addView(spinner)

        val qtyRow = LinearLayout(ctx).apply { orientation = LinearLayout.HORIZONTAL }
        val etQty = UiKit.styledInput(ctx, "500", "500", InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_FLAG_DECIMAL).apply {
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply { marginEnd = ctx.dp(8) }
        }
        val etUnit = UiKit.styledInput(ctx, "ml / 份", tpl?.defaultUnit ?: "ml").apply {
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 0.8f)
        }
        qtyRow.addView(etQty); qtyRow.addView(etUnit)

        val dateRow = LinearLayout(ctx).apply { orientation = LinearLayout.HORIZONTAL }
        val btnMadeDate = UiKit.pillButton(ctx, "製作 $madeDateStr", "#EEF2FF", "#3730A3", "#C7D2FE", 12, 12f) { }
        btnMadeDate.layoutParams = LinearLayout.LayoutParams(0, ctx.dp(40), 1f).apply { marginEnd = ctx.dp(8) }
        val btnExpDate = UiKit.pillButton(ctx, "到期 $expiryDateStr", "#FFFBEB", "#B45309", "#FDE68A", 12, 12f) { }
        btnExpDate.layoutParams = LinearLayout.LayoutParams(0, ctx.dp(40), 1f)
        dateRow.addView(btnMadeDate); dateRow.addView(btnExpDate)

        btnMadeDate.setOnClickListener {
            val d0 = LocalDate.parse(madeDateStr, dateFmt)
            DatePickerDialog(ctx, { _, y, m, d ->
                madeDateStr = LocalDate.of(y, m + 1, d).format(dateFmt)
                btnMadeDate.text = "製作 $madeDateStr"
            }, d0.year, d0.monthValue - 1, d0.dayOfMonth).show()
        }
        btnExpDate.setOnClickListener {
            val d0 = LocalDate.parse(expiryDateStr, dateFmt)
            DatePickerDialog(ctx, { _, y, m, d ->
                expiryDateStr = LocalDate.of(y, m + 1, d).format(dateFmt)
                btnExpDate.text = "到期 $expiryDateStr"
            }, d0.year, d0.monthValue - 1, d0.dayOfMonth).show()
        }

        val quickRow = LinearLayout(ctx).apply {
            orientation = LinearLayout.HORIZONTAL
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply { topMargin = ctx.dp(8) }
        }
        listOf(1L, 2L, 3L, 5L, 7L).forEachIndexed { idx, days ->
            val b = UiKit.pillButton(ctx, "+${days}天", "#F8FAFC", "#475569", "#E2E8F0", 10, 11f) {
                expiryDateStr = LocalDate.parse(madeDateStr, dateFmt).plusDays(days).format(dateFmt)
                btnExpDate.text = "到期 $expiryDateStr"
            }
            b.layoutParams = LinearLayout.LayoutParams(0, ctx.dp(32), 1f).apply {
                if (idx < 4) marginEnd = ctx.dp(4)
            }
            quickRow.addView(b)
        }

        val etNote = UiKit.styledInput(ctx, "備註（選填）", tpl?.note ?: "")

        form.addView(UiKit.fieldLabel(ctx, "備料名稱", topMarginDp = 0)); form.addView(etName)
        form.addView(UiKit.fieldLabel(ctx, "存放分區")); form.addView(spinnerBox)
        form.addView(UiKit.fieldLabel(ctx, "數量與單位")); form.addView(qtyRow)
        form.addView(UiKit.fieldLabel(ctx, "製作日期與到期日")); form.addView(dateRow); form.addView(quickRow)
        form.addView(UiKit.fieldLabel(ctx, "備註（選填）")); form.addView(etNote)

        MaterialAlertDialogBuilder(ctx)
            .setTitle("🍳 新增備料紀錄")
            .setView(scroll)
            .setPositiveButton("建立並即時同步") { _, _ ->
                val name = etName.text.toString().trim()
                if (name.isEmpty()) {
                    Toast.makeText(ctx, "請輸入備料名稱", Toast.LENGTH_SHORT).show()
                    return@setPositiveButton
                }
                val selectedCode = containers.getOrNull(spinner.selectedItemPosition)?.code ?: "c2"
                viewModel.createPrepBatch(
                    name = name,
                    containerCode = selectedCode,
                    quantity = etQty.text.toString().toDoubleOrNull() ?: 1.0,
                    unit = etUnit.text.toString().trim().ifEmpty { "份" },
                    madeDate = madeDateStr,
                    expiryDate = expiryDateStr,
                    note = etNote.text.toString().trim()
                ) { created ->
                    if (created != null) {
                        HapticFeedbackHelper.vibrateSuccess(ctx)
                        offerWritePrepTagDialog(created)
                    }
                }
            }
            .setNegativeButton("取消", null)
            .show()
    }

    private fun offerWritePrepTagDialog(prep: PrepBatchDto) {
        (activity as? MainActivity)?.openBindExistingTargetDialog(
            targetType = "prep",
            targetId = prep.prepId,
            label = "備料：${prep.name}（製作 ${prep.madeDate} / 到期 ${prep.expiryDate}）"
        )
    }

    override fun onDestroyView() {
        super.onDestroyView()
        _binding = null
    }
}
