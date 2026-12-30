package com.example.myfirstapp.ui.stocktake

import android.content.Context
import android.graphics.Color
import android.graphics.Typeface
import android.os.Bundle
import android.text.InputType
import android.view.Gravity
import android.view.LayoutInflater
import android.view.View
import android.view.ViewGroup
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import androidx.core.widget.doAfterTextChanged
import androidx.fragment.app.Fragment
import androidx.fragment.app.activityViewModels
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.lifecycleScope
import androidx.lifecycle.repeatOnLifecycle
import com.example.myfirstapp.data.model.ParsedTag
import com.example.myfirstapp.databinding.FragmentStocktakeBinding
import com.example.myfirstapp.network.ContainerInfo
import com.example.myfirstapp.network.ContainerItemDto
import com.example.myfirstapp.network.ContainerItemsResponse
import com.example.myfirstapp.network.StocktakeItemPayload
import com.example.myfirstapp.network.UnitDto
import com.example.myfirstapp.ui.MainActivity
import com.example.myfirstapp.ui.viewmodel.MainViewModel
import com.example.myfirstapp.util.HapticFeedbackHelper
import com.example.myfirstapp.util.UiKit
import com.example.myfirstapp.util.UiKit.dp
import com.example.myfirstapp.util.UiKit.dpf
import com.google.android.material.card.MaterialCardView
import com.journeyapps.barcodescanner.ScanContract
import com.journeyapps.barcodescanner.ScanOptions
import kotlinx.coroutines.launch
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.roundToInt

/**
 * 流程 1：每日盤點（樣式 1：品項手風琴收合 ＋ 已開瓶置頂液位卡 ＋ 未開瓶整組摺疊與開新瓶）
 */
class StocktakeFragment : Fragment() {

    private var _binding: FragmentStocktakeBinding? = null
    private val binding get() = _binding!!
    private val viewModel: MainViewModel by activityViewModels()

    private var activeContainerCode: String = "c5"
    private var currentItems: List<ContainerItemDto> = emptyList()
    private var suppressSwitchCallback = false
    private val remainingDrafts = mutableMapOf<String, String>()

    // 樣式 1 收合與篩選狀態（預設全收合，多款酒也不會卡頓；SSE 即時更新時保留展開狀態）
    private var detailFilter: String = "all" // "all" | "opened" | "untagged"
    private val expandedItemIds = mutableSetOf<String>()
    private val expandedSealedItemIds = mutableSetOf<String>()

    private val qrScannerLauncher = registerForActivityResult(ScanContract()) { result ->
        val raw = result.contents ?: return@registerForActivityResult
        viewModel.dispatchQrResult(raw)
    }

    override fun onCreateView(
        inflater: LayoutInflater, container: ViewGroup?, savedInstanceState: Bundle?
    ): View {
        _binding = FragmentStocktakeBinding.inflate(inflater, container, false)
        return binding.root
    }

    override fun onViewCreated(view: View, savedInstanceState: Bundle?) {
        super.onViewCreated(view, savedInstanceState)

        binding.btnScanQrStocktake.setOnClickListener {
            val options = ScanOptions().apply {
                setDesiredBarcodeFormats(ScanOptions.QR_CODE)
                setPrompt("掃描分區 (FS:c1)、酒瓶貼紙，或空白預製貼紙 (FS:T001) 秒綁")
                setBeepEnabled(true)
                setOrientationLocked(true)
            }
            qrScannerLauncher.launch(options)
        }

        binding.switchDetailMode.setOnCheckedChangeListener { _, isChecked ->
            if (suppressSwitchCallback) return@setOnCheckedChangeListener
            viewModel.toggleContainerDetailMode(activeContainerCode, detailMode = isChecked)
        }

        binding.btnSubmitStocktake.setOnClickListener { submitStocktake() }

        activeContainerCode = viewModel.containers.value.find { it.code == "c5" }?.code
            ?: viewModel.containers.value.firstOrNull()?.code ?: "c1"
        viewModel.loadStocktakeContainer(activeContainerCode)

        viewLifecycleOwner.lifecycleScope.launch {
            viewLifecycleOwner.repeatOnLifecycle(Lifecycle.State.STARTED) {
                launch {
                    viewModel.containers.collect { list ->
                        updateProgressHeader(list)
                        renderContainerTabs(list)
                    }
                }
                launch {
                    viewModel.stocktakeData.collect { data ->
                        if (data != null) {
                            val switched = data.code.isNotBlank() && !data.code.equals(activeContainerCode, ignoreCase = true)
                            if (switched) {
                                activeContainerCode = data.code
                                resetAccordionState()
                            }
                            renderContainerTabs(viewModel.containers.value)
                            renderContainerView(data)
                        }
                    }
                }
            }
        }

        viewLifecycleOwner.lifecycleScope.launch {
            viewLifecycleOwner.repeatOnLifecycle(Lifecycle.State.RESUMED) {
                viewModel.scanEvent.collect { event ->
                    val parsed = event.parsed
                    if (parsed is ParsedTag.Container) {
                        HapticFeedbackHelper.vibrateSuccess(requireContext())
                        activeContainerCode = parsed.code
                        remainingDrafts.clear()
                        resetAccordionState()
                        binding.etStocktakeNote.text?.clear()
                        Toast.makeText(context, "🔖 [${event.source}] 載入分區 FS:${parsed.code}", Toast.LENGTH_SHORT).show()
                        viewModel.loadStocktakeContainer(parsed.code)
                    }
                }
            }
        }
    }

    private fun resetAccordionState() {
        expandedItemIds.clear()
        expandedSealedItemIds.clear()
        detailFilter = "all"
    }

    private fun updateProgressHeader(containers: List<ContainerInfo>) {
        val total = containers.size.coerceAtLeast(1)
        val checked = containers.count { it.checkedToday }
        val pct = ((checked * 100.0) / total).roundToInt()
        binding.tvStocktakeRatio.text = "今日進度 $checked / ${containers.size} 分區"
        binding.progressStocktake.setProgressCompat(pct, true)
        binding.tvStocktakeProgress.text =
            if (checked == containers.size && containers.isNotEmpty()) "🎉 全部分區今日皆已完成盤點！"
            else "靠上分區 / 酒瓶 NFC，或掃預製貼紙 (FS:T001)"
    }

    private fun renderContainerTabs(containers: List<ContainerInfo>) {
        val layout = binding.layoutStocktakeTabs
        layout.removeAllViews()
        val ctx = requireContext()

        var selectedView: View? = null
        containers.forEach { c ->
            val isSelected = c.code.equals(activeContainerCode, ignoreCase = true)
            val mark = when {
                c.checkedToday -> "✓ "
                c.detailMode -> "⚖ "
                else -> ""
            }
            val btn = UiKit.pillButton(
                ctx = ctx,
                label = "$mark${c.name}",
                bgHex = if (isSelected) "#FFFFFF" else "#26FFFFFF",
                textHex = if (isSelected) "#312E81" else "#E0E7FF",
                strokeHex = if (isSelected) null else "#4DFFFFFF",
                cornerDp = 999,
                textSizeSp = 12f
            ) {
                activeContainerCode = c.code
                remainingDrafts.clear()
                resetAccordionState()
                binding.etStocktakeNote.text?.clear()
                renderContainerTabs(containers)
                viewModel.loadStocktakeContainer(c.code)
            }
            btn.layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT,
                ctx.dp(34)
            ).apply { marginEnd = ctx.dp(8) }
            layout.addView(btn)
            if (isSelected) selectedView = btn
        }
        selectedView?.let { target ->
            binding.scrollStocktakeTabs.post {
                val targetX = (target.left - ctx.dp(24)).coerceAtLeast(0)
                binding.scrollStocktakeTabs.smoothScrollTo(targetX, 0)
            }
        }
    }

    private fun renderContainerView(data: ContainerItemsResponse) {
        val name = data.container?.name ?: data.name.ifBlank { data.code }
        val checkedBadge = if (data.checkedToday) " ✓" else ""
        binding.tvStocktakeTitle.text = "$name$checkedBadge"

        suppressSwitchCallback = true
        binding.switchDetailMode.isChecked = data.detailMode
        suppressSwitchCallback = false

        currentItems = data.items
        val containerLayout = binding.layoutStocktakeItems
        containerLayout.removeAllViews()
        val ctx = requireContext()

        if (currentItems.isEmpty()) {
            containerLayout.addView(TextView(ctx).apply {
                text = "此分區目前沒有物料，或尚未連線至後台。"
                textSize = 13f
                gravity = Gravity.CENTER
                setTextColor(Color.parseColor("#94A3B8"))
                setPadding(ctx.dp(12), ctx.dp(24), ctx.dp(12), ctx.dp(24))
            })
            return
        }

        if (data.detailMode) {
            binding.tvStocktakeSubtitle.text = "細項模式 ON · 點品項展開收合（未開瓶自動摺疊），或直接掃瓶身貼紙"
            binding.layoutBulkSubmitArea.visibility = View.GONE
            renderDetailBottleRows(ctx, containerLayout)
        } else {
            binding.tvStocktakeSubtitle.text = "調整「實際剩餘量」（酒水類送出會自動補齊／核銷未開瓶細項）"
            binding.layoutBulkSubmitArea.visibility = View.VISIBLE
            renderBulkRows(ctx, containerLayout)
        }
    }

    /** 樣式 1：品項手風琴收合 ＋ 已開瓶置頂液位卡 ＋ 未開瓶整組摺疊與開新瓶 */
    private fun renderDetailBottleRows(ctx: Context, containerLayout: LinearLayout) {
        containerLayout.removeAllViews()

        // 1. 頂部篩選膠囊列 ＋ 全部展開/收合鈕
        val controlBar = LinearLayout(ctx).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply { bottomMargin = ctx.dp(10) }
        }

        val filterGroup = LinearLayout(ctx).apply {
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
            orientation = LinearLayout.HORIZONTAL
        }

        listOf(
            "all" to "全部 (${currentItems.size})",
            "opened" to "僅已開瓶",
            "untagged" to "未貼標"
        ).forEach { (key, lbl) ->
            val active = detailFilter == key
            val pill = UiKit.pillButton(
                ctx = ctx,
                label = lbl,
                bgHex = if (active) "#4F46E5" else "#F1F5F9",
                textHex = if (active) "#FFFFFF" else "#475569",
                strokeHex = if (active) null else "#E2E8F0",
                cornerDp = 999,
                textSizeSp = 11f
            ) {
                detailFilter = key
                if (key != "all") {
                    expandedItemIds.clear()
                    currentItems.forEach { it ->
                        val hasMatch = if (key == "opened") it.units.any { u -> u.status == "opened" }
                        else it.units.any { u -> u.boundTagCode.isBlank() }
                        if (hasMatch) expandedItemIds.add(it.id)
                    }
                }
                renderDetailBottleRows(ctx, containerLayout)
            }.apply {
                minHeight = ctx.dp(30)
                minimumHeight = ctx.dp(30)
                setPadding(ctx.dp(10), ctx.dp(3), ctx.dp(10), ctx.dp(3))
                layoutParams = LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.WRAP_CONTENT,
                    ctx.dp(30)
                ).apply { marginEnd = ctx.dp(6) }
            }
            filterGroup.addView(pill)
        }
        controlBar.addView(filterGroup)

        val allExpanded = currentItems.isNotEmpty() && currentItems.all { expandedItemIds.contains(it.id) }
        val toggleAllTv = TextView(ctx).apply {
            text = if (allExpanded) "全收合 ▴" else "全展開 ▾"
            textSize = 11.5f
            setTypeface(typeface, Typeface.BOLD)
            setTextColor(Color.parseColor("#4F46E5"))
            setPadding(ctx.dp(6), ctx.dp(4), ctx.dp(2), ctx.dp(4))
            setOnClickListener {
                if (allExpanded) expandedItemIds.clear()
                else currentItems.forEach { expandedItemIds.add(it.id) }
                renderDetailBottleRows(ctx, containerLayout)
            }
        }
        controlBar.addView(toggleAllTv)
        containerLayout.addView(controlBar)

        // 2. 逐項建立手風琴收合卡片（未展開的品項不建立子 View，品項再多也流暢不卡！）
        currentItems.forEach { item ->
            val openedUnits = item.units.filter { it.status == "opened" }
            val sealedUnits = item.units.filter { it.status == "sealed" }
            val untaggedUnits = item.units.filter { it.boundTagCode.isBlank() }
            val isExpanded = expandedItemIds.contains(item.id)
            val isSealedExpanded = expandedSealedItemIds.contains(item.id)

            val card = MaterialCardView(ctx).apply {
                layoutParams = LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT,
                    LinearLayout.LayoutParams.WRAP_CONTENT
                ).apply { bottomMargin = ctx.dp(10) }
                radius = ctx.dpf(16f)
                cardElevation = 0f
                strokeWidth = ctx.dp(1)
                strokeColor = Color.parseColor(if (isExpanded) "#C4B5FD" else "#E2E8F0")
                setCardBackgroundColor(Color.parseColor(if (isExpanded) "#FAF5FF" else "#F8FAFC"))
            }

            val inner = LinearLayout(ctx).apply {
                orientation = LinearLayout.VERTICAL
                setPadding(ctx.dp(14), ctx.dp(12), ctx.dp(14), ctx.dp(12))
            }

            // ── 永遠顯示的精簡摘要標頭（點擊展開／收合） ──
            val headerBox = LinearLayout(ctx).apply {
                orientation = LinearLayout.VERTICAL
                isClickable = true
                isFocusable = true
                setOnClickListener {
                    if (isExpanded) expandedItemIds.remove(item.id) else expandedItemIds.add(item.id)
                    renderDetailBottleRows(ctx, containerLayout)
                }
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
                textSize = 14.5f
                setTypeface(typeface, Typeface.BOLD)
                setTextColor(Color.parseColor("#0F172A"))
            })
            topRow.addView(
                UiKit.pillBadge(ctx, "共 ${formatNum(item.stock)} ${item.unit}", "#EDE9FE", "#5B21B6", null, 11f)
            )
            topRow.addView(TextView(ctx).apply {
                text = if (isExpanded) " ▴" else " ▾"
                textSize = 14f
                setTypeface(typeface, Typeface.BOLD)
                setTextColor(Color.parseColor(if (isExpanded) "#6D28D9" else "#64748B"))
                setPadding(ctx.dp(4), 0, 0, 0)
            })
            headerBox.addView(topRow)

            // 摘要膠囊列（已開 / 未開 / 未貼標）
            val summaryRow = LinearLayout(ctx).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
                layoutParams = LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT,
                    LinearLayout.LayoutParams.WRAP_CONTENT
                ).apply { topMargin = ctx.dp(7) }
            }
            val openedSummaryText = if (openedUnits.isNotEmpty()) {
                val pcts = openedUnits.take(2).joinToString("/") { "${it.remainingPercent}%" } +
                    if (openedUnits.size > 2) "…" else ""
                "🔵 已開 ${openedUnits.size} ($pcts)"
            } else "🔵 無已開瓶"
            summaryRow.addView(UiKit.pillBadge(ctx, openedSummaryText, "#EEF2FF", "#4338CA", null, 10.5f))

            summaryRow.addView(UiKit.pillBadge(ctx, "🟢 未開 ${sealedUnits.size} 瓶", "#ECFDF5", "#047857", null, 10.5f).apply {
                layoutParams = LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.WRAP_CONTENT,
                    LinearLayout.LayoutParams.WRAP_CONTENT
                ).apply { marginStart = ctx.dp(6) }
            })
            if (untaggedUnits.isNotEmpty()) {
                summaryRow.addView(UiKit.pillBadge(ctx, "未貼標 ${untaggedUnits.size}", "#FFFBEB", "#B45309", "#FDE68A", 10.5f).apply {
                    layoutParams = LinearLayout.LayoutParams(
                        LinearLayout.LayoutParams.WRAP_CONTENT,
                        LinearLayout.LayoutParams.WRAP_CONTENT
                    ).apply { marginStart = ctx.dp(6) }
                })
            }
            headerBox.addView(summaryRow)
            inner.addView(headerBox)

            // ── 展開後才渲染明細內容 ──
            if (isExpanded) {
                inner.addView(View(ctx).apply {
                    layoutParams = LinearLayout.LayoutParams(
                        LinearLayout.LayoutParams.MATCH_PARENT,
                        ctx.dp(1)
                    ).apply { topMargin = ctx.dp(10); bottomMargin = ctx.dp(8) }
                    setBackgroundColor(Color.parseColor("#DDD6FE"))
                })

                val specText = if (item.enableWeightScale) {
                    "⚖ 空瓶 ${item.tareWeightG.toInt()}g · 滿瓶 ${item.fullGrossWeightG.toInt()}g (${item.bottleVolumeMl.toInt()}ml) · 水位 ${formatNum(item.safeStock)}"
                } else {
                    "安全水位 ${formatNum(item.safeStock)} ${item.unit}"
                }
                inner.addView(TextView(ctx).apply {
                    text = specText
                    textSize = 11f
                    setTextColor(Color.parseColor("#6D28D9"))
                    setPadding(0, 0, 0, ctx.dp(8))
                })

                if (item.units.isEmpty()) {
                    inner.addView(TextView(ctx).apply {
                        text = "尚無使用中的單瓶紀錄，可至「進貨入庫」新增或直接掃預製貼紙 +1 入庫。"
                        textSize = 12f
                        setTextColor(Color.parseColor("#64748B"))
                        background = UiKit.roundedBg(ctx, "#FFFFFF", 12f, "#E2E8F0")
                        setPadding(ctx.dp(12), ctx.dp(10), ctx.dp(12), ctx.dp(10))
                    })
                } else if (detailFilter == "all") {
                    // 1) 已開瓶置頂：完整液位卡片
                    openedUnits.forEach { u ->
                        inner.addView(buildFullBottleCard(ctx, item, u))
                    }

                    // 2) 未開瓶整組摺疊 ＋ 一鍵「開新瓶」
                    if (sealedUnits.isNotEmpty()) {
                        val sealedBox = LinearLayout(ctx).apply {
                            orientation = LinearLayout.VERTICAL
                            background = UiKit.roundedBg(ctx, "#ECFDF5", 14f, "#A7F3D0")
                            setPadding(ctx.dp(12), ctx.dp(10), ctx.dp(12), ctx.dp(10))
                            layoutParams = LinearLayout.LayoutParams(
                                LinearLayout.LayoutParams.MATCH_PARENT,
                                LinearLayout.LayoutParams.WRAP_CONTENT
                            ).apply { topMargin = if (openedUnits.isNotEmpty()) ctx.dp(2) else 0 }
                        }

                        val sealedHeader = LinearLayout(ctx).apply {
                            orientation = LinearLayout.HORIZONTAL
                            gravity = Gravity.CENTER_VERTICAL
                        }
                        sealedHeader.addView(TextView(ctx).apply {
                            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
                            text = "🟢 未開瓶庫存（${sealedUnits.size} 瓶 · 100%） ${if (isSealedExpanded) "▴" else "▾"}"
                            textSize = 12f
                            setTypeface(typeface, Typeface.BOLD)
                            setTextColor(Color.parseColor("#065F46"))
                            setOnClickListener {
                                if (isSealedExpanded) expandedSealedItemIds.remove(item.id)
                                else expandedSealedItemIds.add(item.id)
                                renderDetailBottleRows(ctx, containerLayout)
                            }
                        })
                        sealedHeader.addView(
                            UiKit.pillButton(ctx, "開新瓶", "#059669", "#FFFFFF", null, 10, 11.5f) {
                                val target = sealedUnits.first()
                                viewModel.markUnitStatus(target.unitId, "opened", "開新瓶使用") { ok ->
                                    if (ok) HapticFeedbackHelper.vibrateSuccess(ctx)
                                }
                            }.apply {
                                minHeight = ctx.dp(30); minimumHeight = ctx.dp(30)
                                setPadding(ctx.dp(10), ctx.dp(3), ctx.dp(10), ctx.dp(3))
                                layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, ctx.dp(30))
                            }
                        )
                        sealedBox.addView(sealedHeader)

                        if (isSealedExpanded) {
                            val listWrap = LinearLayout(ctx).apply {
                                orientation = LinearLayout.VERTICAL
                                layoutParams = LinearLayout.LayoutParams(
                                    LinearLayout.LayoutParams.MATCH_PARENT,
                                    LinearLayout.LayoutParams.WRAP_CONTENT
                                ).apply { topMargin = ctx.dp(8) }
                            }
                            sealedUnits.forEach { u ->
                                listWrap.addView(buildCompactBottleRow(ctx, item, u))
                            }
                            sealedBox.addView(listWrap)
                        }
                        inner.addView(sealedBox)
                    }
                } else {
                    val filtered = if (detailFilter == "opened") openedUnits else untaggedUnits
                    if (filtered.isEmpty()) {
                        inner.addView(TextView(ctx).apply {
                            text = "此篩選條件下沒有符合的單瓶"
                            textSize = 12f
                            gravity = Gravity.CENTER
                            setTextColor(Color.parseColor("#94A3B8"))
                            setPadding(ctx.dp(8), ctx.dp(8), ctx.dp(8), ctx.dp(8))
                        })
                    } else {
                        filtered.forEach { u ->
                            if (detailFilter == "opened") inner.addView(buildFullBottleCard(ctx, item, u))
                            else inner.addView(buildCompactBottleRow(ctx, item, u))
                        }
                    }
                }
            }

            card.addView(inner)
            containerLayout.addView(card)
        }
    }

    /** 完整單瓶卡片（用於已開瓶置頂，方便直接看液位與秤重） */
    private fun buildFullBottleCard(ctx: Context, item: ContainerItemDto, u: UnitDto): MaterialCardView {
        val rowCard = MaterialCardView(ctx).apply {
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply { bottomMargin = ctx.dp(8) }
            radius = ctx.dpf(14f)
            cardElevation = 0f
            strokeWidth = ctx.dp(1)
            strokeColor = Color.parseColor("#E2E8F0")
            setCardBackgroundColor(Color.WHITE)
        }
        val rowInner = LinearLayout(ctx).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(ctx.dp(12), ctx.dp(10), ctx.dp(12), ctx.dp(10))
        }

        val uHeader = LinearLayout(ctx).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        val isBoundPool = u.boundTagCode.isNotBlank()
        uHeader.addView(
            UiKit.pillBadge(
                ctx,
                text = if (isBoundPool) "🏷 ${u.tagPayload}" else u.tagPayload,
                bgHex = if (isBoundPool) "#EDE9FE" else "#F1F5F9",
                textHex = if (isBoundPool) "#5B21B6" else "#475569",
                strokeHex = if (isBoundPool) "#DDD6FE" else "#E2E8F0"
            )
        )
        val isSealed = u.unitKind == "bottle" && u.status == "sealed"
        uHeader.addView(
            UiKit.pillBadge(
                ctx,
                text = if (isSealed) "未開瓶" else if (u.unitKind == "bottle") "已開瓶" else "批次",
                bgHex = if (isSealed) "#ECFDF5" else "#EEF2FF",
                textHex = if (isSealed) "#047857" else "#4338CA"
            ).apply {
                layoutParams = LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.WRAP_CONTENT,
                    LinearLayout.LayoutParams.WRAP_CONTENT
                ).apply { marginStart = ctx.dp(6) }
            }
        )

        val rightMetric = when {
            isSealed -> "${item.bottleVolumeMl.toInt()} ml · 100%"
            u.unitKind == "bottle" -> "${u.remainingMl ?: 0} ml · ${u.remainingPercent}%"
            else -> "${formatNum(u.quantity)} ${u.unit}"
        }
        uHeader.addView(TextView(ctx).apply {
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
            gravity = Gravity.END
            text = rightMetric
            textSize = 13f
            setTypeface(typeface, Typeface.BOLD)
            setTextColor(Color.parseColor("#0F172A"))
        })
        rowInner.addView(uHeader)

        if (u.unitKind == "bottle") {
            val pct = if (isSealed) 100 else u.remainingPercent
            rowInner.addView(UiKit.liquidGaugeBar(ctx, pct, heightDp = 7).apply {
                layoutParams = LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT,
                    ctx.dp(7)
                ).apply { topMargin = ctx.dp(8) }
            })
        }

        if (u.expiryDate.isNotBlank()) {
            rowInner.addView(TextView(ctx).apply {
                text = "📅 到期日 ${u.expiryDate}"
                textSize = 11f
                setTextColor(Color.parseColor("#B45309"))
                setPadding(0, ctx.dp(5), 0, 0)
            })
        }

        val btnRow = LinearLayout(ctx).apply {
            orientation = LinearLayout.HORIZONTAL
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply { topMargin = ctx.dp(9) }
        }
        if (item.enableWeightScale || u.unitKind == "bottle") {
            val bWeigh = UiKit.pillButton(ctx, "⚖ 秤重", "#6D28D9", "#FFFFFF", null, 10, 12f) {
                (activity as? MainActivity)?.showBottleWeighDialog(u, item)
            }
            bWeigh.layoutParams = LinearLayout.LayoutParams(0, ctx.dp(34), 1.3f).apply { marginEnd = ctx.dp(6) }
            btnRow.addView(bWeigh)
        }
        if (!isBoundPool) {
            val bBind = UiKit.pillButton(ctx, "🏷 綁貼紙", "#EEF2FF", "#4338CA", "#C7D2FE", 10, 12f) {
                (activity as? MainActivity)?.openBindExistingTargetDialog("unit", u.unitId, "${u.itemName} (${u.unitId})")
            }
            bBind.layoutParams = LinearLayout.LayoutParams(0, ctx.dp(34), 1.15f).apply { marginEnd = ctx.dp(6) }
            btnRow.addView(bBind)
        }
        val bEmpty = UiKit.pillButton(
            ctx,
            label = if (u.unitKind == "bottle") "空瓶核銷" else "用完核銷",
            bgHex = "#FFF1F2",
            textHex = "#BE123C",
            strokeHex = "#FECDD3",
            cornerDp = 10,
            textSizeSp = 12f
        ) {
            viewModel.markUnitStatus(u.unitId, "empty") { ok ->
                if (ok) HapticFeedbackHelper.vibrateSuccess(ctx)
            }
        }
        bEmpty.layoutParams = LinearLayout.LayoutParams(0, ctx.dp(34), 1f)
        btnRow.addView(bEmpty)

        rowInner.addView(btnRow)
        rowCard.addView(rowInner)
        return rowCard
    }

    /** 精簡單行瓶身條列（用於展開未開瓶群組或未貼標篩選，極省空間不佔畫面） */
    private fun buildCompactBottleRow(ctx: Context, item: ContainerItemDto, u: UnitDto): LinearLayout {
        val isBoundPool = u.boundTagCode.isNotBlank()
        val isSealed = u.status == "sealed"
        val row = LinearLayout(ctx).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            background = UiKit.roundedBg(ctx, "#FFFFFF", 12f, "#E2E8F0")
            setPadding(ctx.dp(10), ctx.dp(8), ctx.dp(8), ctx.dp(8))
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply { bottomMargin = ctx.dp(6) }
        }

        val leftCol = LinearLayout(ctx).apply {
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply {
                marginEnd = ctx.dp(6)
            }
            orientation = LinearLayout.VERTICAL
        }
        val topLine = LinearLayout(ctx).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        topLine.addView(
            UiKit.pillBadge(
                ctx,
                text = if (isBoundPool) "🏷 ${u.tagPayload}" else u.tagPayload,
                bgHex = if (isBoundPool) "#EDE9FE" else "#F1F5F9",
                textHex = if (isBoundPool) "#5B21B6" else "#475569",
                textSizeSp = 10f
            )
        )
        topLine.addView(TextView(ctx).apply {
            text = if (isSealed) "  ${item.bottleVolumeMl.toInt()}ml · 100%" else "  ${u.remainingMl ?: 0}ml (${u.remainingPercent}%)"
            textSize = 11.5f
            setTypeface(typeface, Typeface.BOLD)
            setTextColor(Color.parseColor("#0F172A"))
        })
        leftCol.addView(topLine)
        if (u.expiryDate.isNotBlank()) {
            leftCol.addView(TextView(ctx).apply {
                text = "到期 ${u.expiryDate}"
                textSize = 10.5f
                setTextColor(Color.parseColor("#B45309"))
                setPadding(ctx.dp(2), ctx.dp(2), 0, 0)
            })
        }
        row.addView(leftCol)

        if (!isBoundPool) {
            row.addView(UiKit.pillButton(ctx, "綁貼紙", "#EEF2FF", "#4338CA", "#C7D2FE", 9, 11f) {
                (activity as? MainActivity)?.openBindExistingTargetDialog("unit", u.unitId, "${u.itemName} (${u.unitId})")
            }.apply {
                minHeight = ctx.dp(30); minimumHeight = ctx.dp(30)
                setPadding(ctx.dp(8), ctx.dp(2), ctx.dp(8), ctx.dp(2))
                layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, ctx.dp(30)).apply { marginEnd = ctx.dp(4) }
            })
        }
        row.addView(UiKit.pillButton(ctx, "秤重", "#6D28D9", "#FFFFFF", null, 9, 11f) {
            (activity as? MainActivity)?.showBottleWeighDialog(u, item)
        }.apply {
            minHeight = ctx.dp(30); minimumHeight = ctx.dp(30)
            setPadding(ctx.dp(9), ctx.dp(2), ctx.dp(9), ctx.dp(2))
            layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, ctx.dp(30)).apply { marginEnd = ctx.dp(4) }
        })
        row.addView(UiKit.pillButton(ctx, "空", "#FFF1F2", "#BE123C", "#FECDD3", 9, 11f) {
            viewModel.markUnitStatus(u.unitId, "empty") { ok ->
                if (ok) HapticFeedbackHelper.vibrateSuccess(ctx)
            }
        }.apply {
            minHeight = ctx.dp(30); minimumHeight = ctx.dp(30)
            setPadding(ctx.dp(8), ctx.dp(2), ctx.dp(8), ctx.dp(2))
            layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, ctx.dp(30))
        })

        return row
    }

    /** 細項模式 OFF：現代圓角數量步進器盤點列 */
    private fun renderBulkRows(ctx: Context, containerLayout: LinearLayout) {
        currentItems.forEach { item ->
            val card = MaterialCardView(ctx).apply {
                layoutParams = LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT,
                    LinearLayout.LayoutParams.WRAP_CONTENT
                ).apply { bottomMargin = ctx.dp(10) }
                radius = ctx.dpf(16f)
                cardElevation = 0f
                strokeWidth = ctx.dp(1)
                strokeColor = Color.parseColor("#E2E8F0")
                setCardBackgroundColor(Color.parseColor("#F8FAFC"))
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
                layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
                text = item.name
                textSize = 15f
                setTypeface(typeface, Typeface.BOLD)
                setTextColor(Color.parseColor("#0F172A"))
            })
            val statusTv = UiKit.pillBadge(ctx, item.stockStatus, "#ECFDF5", "#065F46")
            applyStatusPill(ctx, statusTv, item.stockStatus)
            topRow.addView(statusTv)

            val infoTv = TextView(ctx).apply {
                text = "帳面 ${formatNum(item.stock)} ${item.unit}  ·  安全水位 ${formatNum(item.safeStock)} ${item.unit}"
                textSize = 12f
                setTextColor(Color.parseColor("#64748B"))
                setPadding(0, ctx.dp(3), 0, ctx.dp(10))
            }

            val controlRow = LinearLayout(ctx).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
            }

            val etRemaining = UiKit.styledInput(
                ctx = ctx,
                hint = formatNum(item.stock),
                initialText = remainingDrafts[item.id] ?: "",
                inputType = InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_FLAG_DECIMAL,
                center = true,
                textSizeSp = 16f
            ).apply {
                background = UiKit.roundedBg(ctx, "#FFFFFF", 12f, "#CBD5E1")
                layoutParams = LinearLayout.LayoutParams(0, ctx.dp(40), 1.3f).apply {
                    marginStart = ctx.dp(6); marginEnd = ctx.dp(6)
                }
                setPadding(ctx.dp(8), ctx.dp(4), ctx.dp(8), ctx.dp(4))
            }

            etRemaining.doAfterTextChanged { ed ->
                val raw = ed?.toString()?.trim() ?: ""
                val parsed = raw.toDoubleOrNull()
                if (parsed != null && parsed >= 0.0) {
                    remainingDrafts[item.id] = raw
                    val st = deriveStatus(parsed, item.safeStock)
                    applyStatusPill(ctx, statusTv, "➔ $st", st)
                    card.strokeColor = Color.parseColor("#4F46E5")
                    card.strokeWidth = ctx.dp(2)
                } else {
                    remainingDrafts.remove(item.id)
                    applyStatusPill(ctx, statusTv, item.stockStatus)
                    card.strokeColor = Color.parseColor("#E2E8F0")
                    card.strokeWidth = ctx.dp(1)
                }
            }

            val btnMinus = UiKit.pillButton(ctx, "−1", "#FFFFFF", "#0F172A", "#CBD5E1", 12, 13f) {
                val base = etRemaining.text.toString().toDoubleOrNull() ?: item.stock
                etRemaining.setText(formatNum(max(0.0, round2(base - 1.0))))
            }.apply { layoutParams = LinearLayout.LayoutParams(ctx.dp(48), ctx.dp(40)) }

            val btnPlus = UiKit.pillButton(ctx, "+1", "#FFFFFF", "#0F172A", "#CBD5E1", 12, 13f) {
                val base = etRemaining.text.toString().toDoubleOrNull() ?: item.stock
                etRemaining.setText(formatNum(round2(base + 1.0)))
            }.apply {
                layoutParams = LinearLayout.LayoutParams(ctx.dp(48), ctx.dp(40)).apply { marginEnd = ctx.dp(6) }
            }

            val btnZero = UiKit.pillButton(ctx, "歸零", "#FFF1F2", "#BE123C", "#FECDD3", 12, 12f) {
                etRemaining.setText("0")
            }.apply { layoutParams = LinearLayout.LayoutParams(ctx.dp(56), ctx.dp(40)) }

            controlRow.addView(btnMinus)
            controlRow.addView(etRemaining)
            controlRow.addView(btnPlus)
            controlRow.addView(btnZero)

            inner.addView(topRow)
            inner.addView(infoTv)
            inner.addView(controlRow)
            card.addView(inner)
            containerLayout.addView(card)
        }
    }

    private fun submitStocktake() {
        val payload = currentItems.mapNotNull { item ->
            val num = remainingDrafts[item.id]?.trim()?.toDoubleOrNull()
            if (num != null && num >= 0.0) StocktakeItemPayload(id = item.id, remainingStock = num) else null
        }
        val note = binding.etStocktakeNote.text?.toString()?.trim() ?: ""
        binding.btnSubmitStocktake.isEnabled = false
        binding.btnSubmitStocktake.text = "同步中..."

        viewModel.submitDailyStocktake(activeContainerCode, payload, note) { ok ->
            _binding?.let { b ->
                b.btnSubmitStocktake.isEnabled = true
                b.btnSubmitStocktake.text = "送出今日盤點並即時同步"
                if (ok) {
                    remainingDrafts.clear()
                    b.etStocktakeNote.text?.clear()
                    HapticFeedbackHelper.vibrateSuccess(requireContext())
                }
            }
        }
    }

    private fun deriveStatus(stock: Double, safeStock: Double): String {
        if (stock <= 0.0) return "已見底"
        if (safeStock > 0.0 && stock <= max(0.5, floor(safeStock * 0.25))) return "已見底"
        if (stock <= safeStock) return "需叫貨"
        return "充足"
    }

    private fun applyStatusPill(ctx: Context, tv: TextView, label: String, statusKey: String = label) {
        when (statusKey) {
            "已見底" -> UiKit.applyPillStyle(ctx, tv, label, "#E11D48", "#FFFFFF")
            "需叫貨" -> UiKit.applyPillStyle(ctx, tv, label, "#FEF3C7", "#92400E", "#FDE68A")
            else -> UiKit.applyPillStyle(ctx, tv, label, "#ECFDF5", "#065F46", "#A7F3D0")
        }
    }

    private fun round2(v: Double): Double = (v * 100.0).roundToInt() / 100.0
    private fun formatNum(v: Double): String = if (v == v.toLong().toDouble()) v.toLong().toString() else round2(v).toString()

    override fun onDestroyView() {
        super.onDestroyView()
        _binding = null
    }
}
