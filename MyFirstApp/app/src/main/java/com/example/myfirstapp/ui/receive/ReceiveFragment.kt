package com.example.myfirstapp.ui.receive

import android.app.DatePickerDialog
import android.content.res.ColorStateList
import android.graphics.Color
import android.graphics.Typeface
import android.os.Bundle
import android.text.InputType
import android.view.Gravity
import android.view.LayoutInflater
import android.view.View
import android.view.ViewGroup
import android.widget.CheckBox
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import androidx.appcompat.app.AlertDialog
import androidx.core.widget.doAfterTextChanged
import androidx.fragment.app.Fragment
import androidx.fragment.app.activityViewModels
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.lifecycleScope
import androidx.lifecycle.repeatOnLifecycle
import com.example.myfirstapp.data.model.ParsedTag
import com.example.myfirstapp.databinding.FragmentReceiveBinding
import com.example.myfirstapp.network.ContainerInfo
import com.example.myfirstapp.network.ContainerItemDto
import com.example.myfirstapp.network.ContainerItemsResponse
import com.example.myfirstapp.network.ReceiveItemPayload
import com.example.myfirstapp.network.UnitDto
import com.example.myfirstapp.ui.viewmodel.MainViewModel
import com.example.myfirstapp.ui.viewmodel.PendingTagBind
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
import kotlin.math.ceil
import kotlin.math.max
import kotlin.math.roundToInt

/**
 * 流程 2：進貨人員入庫（支援細項進貨開關 ＋ 到期日 ＋ 預製貼紙逐瓶掃碼綁定精靈）
 */
class ReceiveFragment : Fragment() {

    private var _binding: FragmentReceiveBinding? = null
    private val binding get() = _binding!!
    private val viewModel: MainViewModel by activityViewModels()

    private val dateFmt = DateTimeFormatter.ofPattern("yyyy-MM-dd")
    private var activeContainerCode: String = "c5"
    private var currentItems: List<ContainerItemDto> = emptyList()
    private var detailModeOn: Boolean = true
    private var suppressSwitch = false

    private data class DraftEntry(
        var qty: Double = 0.0,
        var expiryDate: String = "",
        var splitToUnits: Boolean = false
    )

    private val drafts = mutableMapOf<String, DraftEntry>()

    private var wizardUnits: List<UnitDto> = emptyList()
    private var wizardIndex: Int = 0
    private var wizardDialog: AlertDialog? = null
    private var wizardStatusTv: TextView? = null
    private var wizardErrorTv: TextView? = null

    private val qrScannerLauncher = registerForActivityResult(ScanContract()) { result ->
        val raw = result.contents ?: return@registerForActivityResult
        viewModel.dispatchQrResult(raw)
    }

    override fun onCreateView(
        inflater: LayoutInflater, container: ViewGroup?, savedInstanceState: Bundle?
    ): View {
        _binding = FragmentReceiveBinding.inflate(inflater, container, false)
        return binding.root
    }

    override fun onViewCreated(view: View, savedInstanceState: Bundle?) {
        super.onViewCreated(view, savedInstanceState)

        binding.btnScanQrReceive.setOnClickListener {
            val options = ScanOptions().apply {
                setDesiredBarcodeFormats(ScanOptions.QR_CODE)
                setPrompt("掃描分區貼紙 (FS:c1) 或預製空白貼紙 (FS:T001)")
                setBeepEnabled(true)
                setOrientationLocked(true)
            }
            qrScannerLauncher.launch(options)
        }

        binding.switchReceiveDetail.trackTintList = ColorStateList(
            arrayOf(intArrayOf(android.R.attr.state_checked), intArrayOf()),
            intArrayOf(Color.parseColor("#059669"), Color.parseColor("#CBD5E1"))
        )
        binding.switchReceiveDetail.setOnCheckedChangeListener { _, isChecked ->
            if (suppressSwitch) return@setOnCheckedChangeListener
            detailModeOn = isChecked
            rebuildItemRows()
        }

        binding.btnAddItemInContainer.setOnClickListener { showCreateItemDialog() }
        binding.btnSubmitReceive.setOnClickListener { submitReceive() }

        activeContainerCode = viewModel.containers.value.find { it.code == "c5" }?.code
            ?: viewModel.containers.value.firstOrNull()?.code ?: "c1"
        viewModel.loadReceiveContainer(activeContainerCode)

        viewLifecycleOwner.lifecycleScope.launch {
            viewLifecycleOwner.repeatOnLifecycle(Lifecycle.State.STARTED) {
                launch { viewModel.containers.collect { renderContainerTabs(it) } }
                launch {
                    viewModel.receiveData.collect { data ->
                        if (data != null) {
                            val switched = !activeContainerCode.equals(data.code, ignoreCase = true)
                            activeContainerCode = data.code.ifBlank { activeContainerCode }
                            if (switched) {
                                detailModeOn = data.receiveDetailMode
                                suppressSwitch = true
                                binding.switchReceiveDetail.isChecked = detailModeOn
                                suppressSwitch = false
                            }
                            renderContainerTabs(viewModel.containers.value)
                            renderHeaderAndItems(data)
                        }
                    }
                }
            }
        }

        viewLifecycleOwner.lifecycleScope.launch {
            viewLifecycleOwner.repeatOnLifecycle(Lifecycle.State.RESUMED) {
                launch {
                    viewModel.scanEvent.collect { event ->
                        if (event.parsed is ParsedTag.Container) {
                            HapticFeedbackHelper.vibrateSuccess(requireContext())
                            activeContainerCode = event.parsed.code
                            drafts.clear()
                            binding.etReceiveNote.text?.clear()
                            Toast.makeText(context, "🚚 [${event.source}] 載入分區 FS:${event.parsed.code} 進貨單", Toast.LENGTH_SHORT).show()
                            viewModel.loadReceiveContainer(event.parsed.code)
                        }
                    }
                }
                launch {
                    viewModel.tagBindWizardResult.collect { (ok, msg) ->
                        if (wizardDialog?.isShowing != true) return@collect
                        if (ok) {
                            HapticFeedbackHelper.vibrateSuccess(requireContext())
                            wizardErrorTv?.visibility = View.GONE
                            wizardIndex++
                            updateWizardStep()
                        } else {
                            wizardErrorTv?.visibility = View.VISIBLE
                            wizardErrorTv?.text = "❌ $msg\n請改掃另一張未使用的預製貼紙"
                        }
                    }
                }
            }
        }
    }

    private fun renderContainerTabs(containers: List<ContainerInfo>) {
        val layout = binding.layoutReceiveTabs
        layout.removeAllViews()
        val ctx = requireContext()

        var selectedView: View? = null
        containers.forEach { c ->
            val isSelected = c.code.equals(activeContainerCode, ignoreCase = true)
            val lowHint = if (c.lowStockCount > 0) " · 缺${c.lowStockCount}" else ""
            val btn = UiKit.pillButton(
                ctx = ctx,
                label = "${c.name}$lowHint",
                bgHex = if (isSelected) "#FFFFFF" else "#26FFFFFF",
                textHex = if (isSelected) "#065F46" else "#D1FAE5",
                strokeHex = if (isSelected) null else "#4DFFFFFF",
                cornerDp = 999,
                textSizeSp = 12f
            ) {
                activeContainerCode = c.code
                detailModeOn = c.receiveDetailMode
                suppressSwitch = true
                binding.switchReceiveDetail.isChecked = detailModeOn
                suppressSwitch = false
                drafts.clear()
                binding.etReceiveNote.text?.clear()
                renderContainerTabs(containers)
                viewModel.loadReceiveContainer(c.code)
            }
            btn.layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT,
                ctx.dp(34)
            ).apply { marginEnd = ctx.dp(8) }
            layout.addView(btn)
            if (isSelected) selectedView = btn
        }
        selectedView?.let { target ->
            binding.scrollReceiveTabs.post {
                val targetX = (target.left - ctx.dp(24)).coerceAtLeast(0)
                binding.scrollReceiveTabs.smoothScrollTo(targetX, 0)
            }
        }
    }

    private fun renderHeaderAndItems(data: ContainerItemsResponse) {
        val name = data.container?.name ?: data.name.ifBlank { data.code }
        binding.tvReceiveTitle.text = name
        currentItems = data.items
        suppressSwitch = true
        binding.switchReceiveDetail.isChecked = detailModeOn
        suppressSwitch = false
        rebuildItemRows()
    }

    private fun rebuildItemRows() {
        val containerLayout = binding.layoutReceiveItems
        containerLayout.removeAllViews()
        val ctx = requireContext()

        if (currentItems.isEmpty()) {
            containerLayout.addView(TextView(ctx).apply {
                text = "此分區尚無品項，可點擊右上「＋ 新品項」建立。"
                textSize = 13f
                gravity = Gravity.CENTER
                setTextColor(Color.parseColor("#94A3B8"))
                setPadding(ctx.dp(12), ctx.dp(24), ctx.dp(12), ctx.dp(24))
            })
            return
        }

        currentItems.forEach { item ->
            val draft = drafts.getOrPut(item.id) { DraftEntry(splitToUnits = item.trackMode == "unit_bottle") }
            val isLow = item.stockStatus != "充足"
            val suggestFill = max(1.0, ceil(item.safeStock - item.stock + if (item.trackMode == "unit_bottle") 1.0 else 5.0))

            val card = MaterialCardView(ctx).apply {
                layoutParams = LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT,
                    LinearLayout.LayoutParams.WRAP_CONTENT
                ).apply { bottomMargin = ctx.dp(12) }
                radius = ctx.dpf(16f)
                cardElevation = 0f
                strokeWidth = ctx.dp(if (draft.qty > 0) 2 else 1)
                strokeColor = when {
                    draft.qty > 0 -> Color.parseColor("#059669")
                    isLow -> Color.parseColor("#FDA4AF")
                    else -> Color.parseColor("#E2E8F0")
                }
                setCardBackgroundColor(if (isLow) Color.parseColor("#FFF8F9") else Color.parseColor("#F8FAFC"))
            }

            val inner = LinearLayout(ctx).apply {
                orientation = LinearLayout.VERTICAL
                setPadding(ctx.dp(14), ctx.dp(12), ctx.dp(14), ctx.dp(12))
            }

            val topRow = LinearLayout(ctx).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
            }
            topRow.addView(TextView(ctx).apply {
                layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply {
                    marginEnd = ctx.dp(8)
                }
                text = item.name
                textSize = 15f
                setTypeface(typeface, Typeface.BOLD)
                setTextColor(Color.parseColor("#0F172A"))
            })
            if (item.trackMode == "unit_bottle") {
                topRow.addView(UiKit.pillBadge(ctx, "單瓶", "#F5F3FF", "#6D28D9", "#DDD6FE", 10.5f).apply {
                    layoutParams = LinearLayout.LayoutParams(
                        LinearLayout.LayoutParams.WRAP_CONTENT,
                        LinearLayout.LayoutParams.WRAP_CONTENT
                    ).apply { marginEnd = ctx.dp(6) }
                })
            }
            val statusBadge = when {
                item.stockStatus == "已見底" -> UiKit.pillBadge(ctx, "已見底", "#E11D48", "#FFFFFF")
                isLow -> UiKit.pillBadge(ctx, "需叫貨", "#FEF3C7", "#92400E", "#FDE68A")
                else -> UiKit.pillBadge(ctx, "充足", "#ECFDF5", "#065F46", "#A7F3D0")
            }
            topRow.addView(statusBadge)

            val previewTv = TextView(ctx).apply {
                text = if (draft.qty > 0.0) {
                    "目前 ${formatNum(item.stock)} ➔ 入庫後 ${formatNum(round2(item.stock + draft.qty))} ${item.unit}"
                } else {
                    "目前庫存 ${formatNum(item.stock)} ${item.unit}  ·  安全水位 ${formatNum(item.safeStock)}"
                }
                textSize = 12f
                setTypeface(typeface, if (draft.qty > 0.0) Typeface.BOLD else Typeface.NORMAL)
                setTextColor(Color.parseColor(if (draft.qty > 0.0) "#047857" else "#64748B"))
                setPadding(0, ctx.dp(4), 0, ctx.dp(10))
            }

            val inputRow = LinearLayout(ctx).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
            }
            val etAdd = UiKit.styledInput(
                ctx = ctx,
                hint = "0",
                initialText = if (draft.qty > 0.0) formatNum(draft.qty) else "",
                inputType = InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_FLAG_DECIMAL,
                center = true,
                textSizeSp = 16f
            ).apply {
                background = UiKit.roundedBg(ctx, "#FFFFFF", 12f, "#CBD5E1")
                layoutParams = LinearLayout.LayoutParams(0, ctx.dp(40), 1f).apply {
                    marginStart = ctx.dp(8); marginEnd = ctx.dp(8)
                }
                setPadding(ctx.dp(8), ctx.dp(4), ctx.dp(8), ctx.dp(4))
            }
            etAdd.doAfterTextChanged { ed ->
                val v = ed?.toString()?.trim()?.toDoubleOrNull() ?: 0.0
                draft.qty = if (v > 0.0) round2(v) else 0.0
                if (draft.qty > 0.0) {
                    previewTv.text = "目前 ${formatNum(item.stock)} ➔ 入庫後 ${formatNum(round2(item.stock + draft.qty))} ${item.unit}"
                    previewTv.setTypeface(null, Typeface.BOLD)
                    previewTv.setTextColor(Color.parseColor("#047857"))
                    card.strokeColor = Color.parseColor("#059669")
                    card.strokeWidth = ctx.dp(2)
                } else {
                    previewTv.text = "目前庫存 ${formatNum(item.stock)} ${item.unit}  ·  安全水位 ${formatNum(item.safeStock)}"
                    previewTv.setTypeface(null, Typeface.NORMAL)
                    previewTv.setTextColor(Color.parseColor("#64748B"))
                    card.strokeColor = if (isLow) Color.parseColor("#FDA4AF") else Color.parseColor("#E2E8F0")
                    card.strokeWidth = ctx.dp(1)
                }
            }

            inputRow.addView(TextView(ctx).apply {
                text = "＋ 進貨"
                textSize = 13f
                setTypeface(typeface, Typeface.BOLD)
                setTextColor(Color.parseColor("#047857"))
            })
            inputRow.addView(etAdd)
            inputRow.addView(TextView(ctx).apply {
                text = item.unit
                textSize = 13f
                setTypeface(typeface, Typeface.BOLD)
                setTextColor(Color.parseColor("#475569"))
            })

            val quickRow = LinearLayout(ctx).apply {
                orientation = LinearLayout.HORIZONTAL
                layoutParams = LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT,
                    LinearLayout.LayoutParams.WRAP_CONTENT
                ).apply { topMargin = ctx.dp(8) }
            }
            listOf(1.0, 3.0, 5.0).forEach { s ->
                val b = UiKit.pillButton(ctx, "+${formatNum(s)}", "#FFFFFF", "#0F172A", "#CBD5E1", 10, 12f) {
                    val cur = etAdd.text.toString().toDoubleOrNull() ?: 0.0
                    etAdd.setText(formatNum(round2(cur + s)))
                }
                b.layoutParams = LinearLayout.LayoutParams(0, ctx.dp(34), 1f).apply { marginEnd = ctx.dp(6) }
                quickRow.addView(b)
            }
            if (isLow) {
                val bFill = UiKit.pillButton(ctx, "補+${formatNum(suggestFill)}", "#ECFDF5", "#065F46", "#A7F3D0", 10, 12f) {
                    etAdd.setText(formatNum(suggestFill))
                }
                bFill.layoutParams = LinearLayout.LayoutParams(0, ctx.dp(34), 1.2f)
                quickRow.addView(bFill)
            }

            inner.addView(topRow)
            inner.addView(previewTv)
            inner.addView(inputRow)
            inner.addView(quickRow)

            // 細項進貨展開區
            if (detailModeOn) {
                val detailBox = LinearLayout(ctx).apply {
                    orientation = LinearLayout.VERTICAL
                    background = UiKit.roundedBg(ctx, "#FFFFFF", 12f, "#E2E8F0")
                    setPadding(ctx.dp(12), ctx.dp(10), ctx.dp(12), ctx.dp(8))
                    layoutParams = LinearLayout.LayoutParams(
                        LinearLayout.LayoutParams.MATCH_PARENT,
                        LinearLayout.LayoutParams.WRAP_CONTENT
                    ).apply { topMargin = ctx.dp(10) }
                }

                val expBtn = UiKit.pillButton(
                    ctx,
                    label = if (draft.expiryDate.isNotBlank()) "📅 到期日：${draft.expiryDate}（更改）" else "📅 設定到期日（選填）",
                    bgHex = "#FFFBEB",
                    textHex = "#92400E",
                    strokeHex = "#FDE68A",
                    cornerDp = 10,
                    textSizeSp = 12f
                ) { }
                expBtn.layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, ctx.dp(36))
                expBtn.setOnClickListener {
                    val today = LocalDate.now()
                    DatePickerDialog(ctx, { _, y, m, d ->
                        val picked = LocalDate.of(y, m + 1, d).format(dateFmt)
                        draft.expiryDate = picked
                        expBtn.text = "📅 到期日：$picked（更改）"
                    }, today.year, today.monthValue - 1, today.dayOfMonth).show()
                }
                detailBox.addView(expBtn)

                val quickDaysRow = LinearLayout(ctx).apply {
                    orientation = LinearLayout.HORIZONTAL
                    layoutParams = LinearLayout.LayoutParams(
                        LinearLayout.LayoutParams.MATCH_PARENT,
                        LinearLayout.LayoutParams.WRAP_CONTENT
                    ).apply { topMargin = ctx.dp(6) }
                }
                listOf(3L, 7L, 30L, 180L).forEachIndexed { idx, days ->
                    val bd = UiKit.pillButton(ctx, "+${days}天", "#F8FAFC", "#475569", "#E2E8F0", 10, 11f) {
                        val picked = LocalDate.now().plusDays(days).format(dateFmt)
                        draft.expiryDate = picked
                        expBtn.text = "📅 到期日：$picked（更改）"
                    }
                    bd.layoutParams = LinearLayout.LayoutParams(0, ctx.dp(30), 1f).apply {
                        if (idx < 3) marginEnd = ctx.dp(5)
                    }
                    quickDaysRow.addView(bd)
                }
                detailBox.addView(quickDaysRow)

                val cbSplit = CheckBox(ctx).apply {
                    text = "逐瓶/逐件建檔，入庫後立即掃「預製貼紙」綁定"
                    textSize = 12f
                    setTextColor(Color.parseColor("#334155"))
                    isChecked = draft.splitToUnits
                    setOnCheckedChangeListener { _, checked -> draft.splitToUnits = checked }
                }
                detailBox.addView(cbSplit)
                inner.addView(detailBox)
            }

            card.addView(inner)
            containerLayout.addView(card)
        }
    }

    private fun submitReceive() {
        val payload = currentItems.mapNotNull { item ->
            val d = drafts[item.id]
            if (d != null && d.qty > 0.0) {
                ReceiveItemPayload(
                    id = item.id,
                    addAmount = d.qty,
                    expiryDate = if (detailModeOn) d.expiryDate else "",
                    splitToUnits = if (detailModeOn) d.splitToUnits else (item.trackMode == "unit_bottle")
                )
            } else null
        }

        if (payload.isEmpty()) {
            Toast.makeText(context, "請至少輸入一項大於 0 的進貨數量", Toast.LENGTH_SHORT).show()
            return
        }

        val note = binding.etReceiveNote.text?.toString()?.trim() ?: ""
        binding.btnSubmitReceive.isEnabled = false
        binding.btnSubmitReceive.text = "送出進貨中..."

        viewModel.submitReceiving(activeContainerCode, detailModeOn, payload, note) { ok, createdUnits ->
            _binding?.let { b ->
                b.btnSubmitReceive.isEnabled = true
                b.btnSubmitReceive.text = "確認進貨入庫並即時同步"
                if (ok) {
                    drafts.clear()
                    b.etReceiveNote.text?.clear()
                    HapticFeedbackHelper.vibrateSuccess(requireContext())
                    val bottleUnits = createdUnits.filter { it.unitKind == "bottle" }
                    if (bottleUnits.isNotEmpty()) {
                        startBottleTagWriteWizard(bottleUnits)
                    }
                }
            }
        }
    }

    /** 進貨建立多瓶後，逐瓶掃描預製空白 QR / NFC 貼紙綁定精靈 (1/N -> N/N) */
    private fun startBottleTagWriteWizard(units: List<UnitDto>) {
        val ctx = requireContext()
        wizardUnits = units
        wizardIndex = 0
        viewModel.pendingNfcWrite = null

        val box = LinearLayout(ctx).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_HORIZONTAL
            setPadding(ctx.dp(22), ctx.dp(14), ctx.dp(22), ctx.dp(8))
        }
        val statusTv = TextView(ctx).apply {
            textSize = 14f
            gravity = Gravity.CENTER
            setTypeface(typeface, Typeface.BOLD)
            setTextColor(Color.parseColor("#312E81"))
            background = UiKit.roundedBg(ctx, "#EEF2FF", 14f, "#C7D2FE")
            setPadding(ctx.dp(14), ctx.dp(12), ctx.dp(14), ctx.dp(12))
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            )
        }
        val scanBtn = UiKit.pillButton(
            ctx,
            label = "📷 掃描這瓶的預製 QR 貼紙",
            bgHex = "#4F46E5",
            textHex = "#FFFFFF",
            cornerDp = 14,
            textSizeSp = 14f
        ) {
            val cur = wizardUnits.getOrNull(wizardIndex) ?: return@pillButton
            val options = ScanOptions().apply {
                setDesiredBarcodeFormats(ScanOptions.QR_CODE)
                setPrompt("第 ${wizardIndex + 1}/${wizardUnits.size} 瓶：掃描貼在「${cur.itemName}」上的預製 QR (FS:T...)")
                setBeepEnabled(true)
                setOrientationLocked(true)
            }
            qrScannerLauncher.launch(options)
        }
        scanBtn.layoutParams = LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT,
            ctx.dp(48)
        ).apply { topMargin = ctx.dp(16) }

        val nfcHintTv = TextView(ctx).apply {
            text = "📡 若貼的是空白 NFC，直接靠上手機背面也會自動秒綁！"
            textSize = 12f
            gravity = Gravity.CENTER
            setTextColor(Color.parseColor("#64748B"))
            setPadding(0, ctx.dp(12), 0, 0)
        }
        val errorTv = TextView(ctx).apply {
            visibility = View.GONE
            textSize = 12f
            gravity = Gravity.CENTER
            setTextColor(Color.parseColor("#BE123C"))
            setPadding(0, ctx.dp(10), 0, 0)
        }

        wizardStatusTv = statusTv
        wizardErrorTv = errorTv
        box.addView(statusTv)
        box.addView(scanBtn)
        box.addView(nfcHintTv)
        box.addView(errorTv)

        wizardDialog = MaterialAlertDialogBuilder(ctx)
            .setTitle("🏷️ 逐瓶掃描預製貼紙綁定")
            .setView(box)
            .setPositiveButton("略過這瓶", null)
            .setNegativeButton("稍後補綁") { _, _ -> viewModel.pendingTagBind = null }
            .setOnDismissListener { viewModel.pendingTagBind = null }
            .show()

        wizardDialog?.getButton(AlertDialog.BUTTON_POSITIVE)?.setOnClickListener {
            wizardErrorTv?.visibility = View.GONE
            wizardIndex++
            updateWizardStep()
        }

        updateWizardStep()
    }

    private fun updateWizardStep() {
        if (wizardIndex >= wizardUnits.size) {
            viewModel.pendingTagBind = null
            wizardDialog?.dismiss()
            Toast.makeText(context, "🎉 全部 ${wizardUnits.size} 瓶進貨貼紙綁定流程完成！", Toast.LENGTH_LONG).show()
            return
        }
        val cur = wizardUnits[wizardIndex]
        viewModel.pendingTagBind = PendingTagBind("unit", cur.unitId, "${cur.itemName} (${cur.unitId})")
        val expLine = if (cur.expiryDate.isNotBlank()) "\n到期日：${cur.expiryDate}" else ""
        wizardStatusTv?.text =
            "第 ${wizardIndex + 1} / ${wizardUnits.size} 瓶 · ${cur.itemName} (${cur.unitId})$expLine\n\n隨手貼上一張預製 QR / NFC 貼紙後立即掃描綁定"
    }

    private fun showCreateItemDialog() {
        val ctx = requireContext()
        val scroll = ScrollView(ctx)
        val form = LinearLayout(ctx).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(ctx.dp(22), ctx.dp(12), ctx.dp(22), ctx.dp(6))
        }
        scroll.addView(form)

        val etName = UiKit.styledInput(ctx, "例：坦奎利琴酒 750ml")
        val rowStock = LinearLayout(ctx).apply { orientation = LinearLayout.HORIZONTAL }
        val etStock = UiKit.styledInput(ctx, "0", "", InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_FLAG_DECIMAL).apply {
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply { marginEnd = ctx.dp(8) }
        }
        val etUnit = UiKit.styledInput(ctx, "瓶 / kg", if (activeContainerCode == "c5") "瓶" else "包").apply {
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 0.8f)
        }
        rowStock.addView(etStock); rowStock.addView(etUnit)

        val etSafe = UiKit.styledInput(ctx, "2", "2", InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_FLAG_DECIMAL)
        val etSupplier = UiKit.styledInput(ctx, "供應商（選填）")

        val cbScale = CheckBox(ctx).apply {
            text = "⚖️ 啟用酒吧電子秤自動扣瓶重"
            textSize = 13f
            setTypeface(typeface, Typeface.BOLD)
            setTextColor(Color.parseColor("#5B21B6"))
            isChecked = activeContainerCode == "c5"
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply { topMargin = ctx.dp(10) }
        }
        val etTare = UiKit.styledInput(ctx, "空瓶重 (g)，例：520", "", InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_FLAG_DECIMAL)
        val etFull = UiKit.styledInput(ctx, "滿瓶毛重 (g)，例：1230", "", InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_FLAG_DECIMAL)
        val etVol = UiKit.styledInput(ctx, "容量 (ml)，例：750", "750", InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_FLAG_DECIMAL)

        val scaleBox = LinearLayout(ctx).apply {
            orientation = LinearLayout.VERTICAL
            background = UiKit.roundedBg(ctx, "#FAF5FF", 12f, "#DDD6FE")
            setPadding(ctx.dp(12), ctx.dp(8), ctx.dp(12), ctx.dp(12))
            visibility = if (cbScale.isChecked) View.VISIBLE else View.GONE
            addView(UiKit.fieldLabel(ctx, "空瓶重 (g)", topMarginDp = 4)); addView(etTare)
            addView(UiKit.fieldLabel(ctx, "滿瓶毛重 (g)", topMarginDp = 8)); addView(etFull)
            addView(UiKit.fieldLabel(ctx, "標示容量 (ml)", topMarginDp = 8)); addView(etVol)
        }
        cbScale.setOnCheckedChangeListener { _, checked ->
            scaleBox.visibility = if (checked) View.VISIBLE else View.GONE
            if (checked) etUnit.setText("瓶")
        }

        form.addView(UiKit.fieldLabel(ctx, "品項名稱", topMarginDp = 0)); form.addView(etName)
        form.addView(UiKit.fieldLabel(ctx, "初始數量與單位")); form.addView(rowStock)
        form.addView(UiKit.fieldLabel(ctx, "安全水位")); form.addView(etSafe)
        form.addView(UiKit.fieldLabel(ctx, "供應商（選填）")); form.addView(etSupplier)
        form.addView(cbScale); form.addView(scaleBox)

        MaterialAlertDialogBuilder(ctx)
            .setTitle("＋ 新增品項至 [$activeContainerCode]")
            .setView(scroll)
            .setPositiveButton("建立並同步") { _, _ ->
                val name = etName.text.toString().trim()
                if (name.isEmpty()) return@setPositiveButton
                viewModel.createNewItemInContainer(
                    containerCode = activeContainerCode,
                    name = name,
                    stock = etStock.text.toString().toDoubleOrNull() ?: 0.0,
                    unit = etUnit.text.toString().trim().ifEmpty { "個" },
                    safeStock = etSafe.text.toString().toDoubleOrNull() ?: 2.0,
                    supplier = etSupplier.text.toString().trim(),
                    enableWeightScale = cbScale.isChecked,
                    tareWeightG = etTare.text.toString().toDoubleOrNull() ?: 0.0,
                    fullGrossWeightG = etFull.text.toString().toDoubleOrNull() ?: 0.0,
                    bottleVolumeMl = etVol.text.toString().toDoubleOrNull() ?: 750.0
                ) { ok -> if (ok) HapticFeedbackHelper.vibrateSuccess(ctx) }
            }
            .setNegativeButton("取消", null)
            .show()
    }

    private fun round2(v: Double): Double = (v * 100.0).roundToInt() / 100.0
    private fun formatNum(v: Double): String = if (v == v.toLong().toDouble()) v.toLong().toString() else round2(v).toString()

    override fun onDestroyView() {
        super.onDestroyView()
        viewModel.pendingTagBind = null
        wizardDialog?.dismiss()
        _binding = null
    }
}
