package com.example.myfirstapp.ui

import android.app.DatePickerDialog
import android.content.Context
import android.content.Intent
import android.content.res.ColorStateList
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.NetworkRequest
import android.os.Bundle
import android.text.InputType
import android.view.Gravity
import android.view.View
import android.widget.ArrayAdapter
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.Spinner
import android.widget.TextView
import android.widget.Toast
import androidx.activity.viewModels
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import androidx.core.widget.doAfterTextChanged
import androidx.fragment.app.Fragment
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.lifecycleScope
import androidx.lifecycle.repeatOnLifecycle
import com.example.myfirstapp.R
import com.example.myfirstapp.databinding.ActivityMainBinding
import com.example.myfirstapp.network.ContainerItemDto
import com.example.myfirstapp.network.PrepBatchDto
import com.example.myfirstapp.network.UnitDto
import com.example.myfirstapp.nfc.NfcHelper
import com.example.myfirstapp.ui.prep.PrepFragment
import com.example.myfirstapp.ui.receive.ReceiveFragment
import com.example.myfirstapp.ui.stickers.StickerSetupFragment
import com.example.myfirstapp.ui.stocktake.StocktakeFragment
import com.example.myfirstapp.ui.viewmodel.MainViewModel
import com.example.myfirstapp.ui.viewmodel.PendingTagBind
import com.example.myfirstapp.util.HapticFeedbackHelper
import com.example.myfirstapp.util.UiKit
import com.example.myfirstapp.util.UiKit.dp
import com.example.myfirstapp.util.UiKit.dpf
import com.google.android.material.button.MaterialButton
import com.google.android.material.dialog.MaterialAlertDialogBuilder
import com.journeyapps.barcodescanner.ScanContract
import com.journeyapps.barcodescanner.ScanOptions
import kotlinx.coroutines.launch
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

class MainActivity : AppCompatActivity() {

    private lateinit var binding: ActivityMainBinding
    private lateinit var nfcHelper: NfcHelper
    private val viewModel: MainViewModel by viewModels()

    private val stocktakeFragment: StocktakeFragment by lazy { StocktakeFragment() }
    private val receiveFragment: ReceiveFragment by lazy { ReceiveFragment() }
    private val prepFragment: PrepFragment by lazy { PrepFragment() }
    private val stickerFragment: StickerSetupFragment by lazy { StickerSetupFragment() }

    private val dateFmt = DateTimeFormatter.ofPattern("yyyy-MM-dd")
    private var existingBindDialog: AlertDialog? = null
    private var existingBindErrorTv: TextView? = null

    private var connectivityManager: ConnectivityManager? = null
    private val networkCallback = object : ConnectivityManager.NetworkCallback() {
        override fun onAvailable(network: Network) {
            runOnUiThread {
                viewModel.flushOfflineQueue(silentIfEmpty = true)
                viewModel.restartRealtimeSync()
            }
        }
    }

    private val serverPairingQrLauncher = registerForActivityResult(ScanContract()) { result ->
        val raw = result.contents ?: return@registerForActivityResult
        if (!viewModel.applyServerPairingFromQr(raw)) {
            viewModel.dispatchQrResult(raw)
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        binding = ActivityMainBinding.inflate(layoutInflater)
        setContentView(binding.root)

        nfcHelper = NfcHelper(this)
        setupTopBar()
        setupBottomNavigation()
        observeGlobalState()
        registerNetworkMonitor()

        binding.tvOfflineQueueBanner.setOnClickListener {
            viewModel.flushOfflineQueue(silentIfEmpty = false)
        }

        if (savedInstanceState == null) {
            binding.bottomNav.selectedItemId = R.id.nav_stocktake
            navigateTo(R.id.nav_stocktake)
        }

        handleIncomingIntent(intent)
    }

    override fun onStart() {
        super.onStart()
        viewModel.startRealtimeSync()
        viewModel.refreshAllActive(silent = true)
    }

    override fun onStop() {
        super.onStop()
        viewModel.stopRealtimeSync()
    }

    override fun onDestroy() {
        super.onDestroy()
        try { connectivityManager?.unregisterNetworkCallback(networkCallback) } catch (_: Exception) {}
    }

    private fun registerNetworkMonitor() {
        try {
            connectivityManager = getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
            val req = NetworkRequest.Builder()
                .addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
                .build()
            connectivityManager?.registerNetworkCallback(req, networkCallback)
        } catch (_: Exception) {}
    }

    // ── 自訂現代頂部狀態列 ───────────────────────────────────────────────────

    private fun setupTopBar() {
        binding.btnQuickScan.setOnClickListener { launchUniversalQrScanner() }
        binding.btnStatusPill.setOnClickListener { showServerSettingsDialog() }
        renderConnectionStatusPill()
    }

    private fun renderConnectionStatusPill() {
        val sseLive = viewModel.isSseLive.value
        val connected = viewModel.isBackendConnected.value
        val (label, bgHex, strokeHex, textHex, dotHex) = when {
            sseLive -> listOf("即時同步", "#ECFDF5", "#A7F3D0", "#065F46", "#10B981")
            connected -> listOf("已連線", "#FFFBEB", "#FDE68A", "#92400E", "#F59E0B")
            else -> listOf("連線設定", "#FFF1F2", "#FECDD3", "#BE123C", "#F43F5E")
        }
        binding.btnStatusPill.background = UiKit.roundedBg(this, bgHex, radiusDp = 999f, strokeHex = strokeHex)
        binding.tvStatusLabel.text = label
        binding.tvStatusLabel.setTextColor(Color.parseColor(textHex))
        binding.viewStatusDot.background = GradientDrawable().apply {
            shape = GradientDrawable.OVAL
            setColor(Color.parseColor(dotHex))
        }
    }

    private fun launchUniversalQrScanner(prompt: String = "可掃「空白預製 QR (FS:T001)」、「已綁酒瓶/備料/分區」或「Web 配對 QR」") {
        val options = ScanOptions().apply {
            setDesiredBarcodeFormats(ScanOptions.QR_CODE)
            setPrompt(prompt)
            setBeepEnabled(true)
            setOrientationLocked(true)
        }
        serverPairingQrLauncher.launch(options)
    }

    private fun showServerSettingsDialog() {
        val scroll = ScrollView(this)
        val container = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(22), dp(14), dp(22), dp(6))
        }
        scroll.addView(container)

        val scanBtn = UiKit.pillButton(
            this,
            label = "📷 掃描 Web 後台配對 QR Code",
            bgHex = "#4F46E5",
            textHex = "#FFFFFF",
            cornerDp = 14,
            textSizeSp = 13f
        ) { }
        scanBtn.layoutParams = LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT,
            dp(46)
        )

        val urlInput = UiKit.styledInput(
            this,
            hint = "https://xxxx.trycloudflare.com",
            initialText = viewModel.getServerUrl(),
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI
        )
        val pinInput = UiKit.styledInput(
            this,
            hint = "店內安全 PIN 碼（選填）",
            initialText = viewModel.getApiPin()
        )
        val operatorInput = UiKit.styledInput(
            this,
            hint = "例：吧台阿傑 / 進貨阿明",
            initialText = viewModel.getOperatorName()
        )

        container.addView(scanBtn)
        container.addView(UiKit.fieldLabel(this, "伺服器網址"))
        container.addView(urlInput)
        container.addView(UiKit.fieldLabel(this, "店內安全 PIN 碼（選填）"))
        container.addView(pinInput)
        container.addView(UiKit.fieldLabel(this, "操作人員姓名（紀錄於異動歷程）"))
        container.addView(operatorInput)

        val dialog = MaterialAlertDialogBuilder(this)
            .setTitle("🔗 後台即時同步與人員設定")
            .setView(scroll)
            .setPositiveButton("儲存並同步") { _, _ ->
                viewModel.updateConnectionSettings(
                    url = urlInput.text.toString().trim(),
                    pin = pinInput.text.toString().trim(),
                    operatorName = operatorInput.text.toString().trim()
                )
            }
            .setNegativeButton("取消", null)
            .show()

        scanBtn.setOnClickListener {
            dialog.dismiss()
            launchUniversalQrScanner()
        }
    }

    // ── 全域事件監聽 ──────────────────────────────────────────────────────────

    private fun observeGlobalState() {
        lifecycleScope.launch {
            repeatOnLifecycle(Lifecycle.State.STARTED) {
                launch { viewModel.isBackendConnected.collect { renderConnectionStatusPill() } }
                launch { viewModel.isSseLive.collect { renderConnectionStatusPill() } }
                launch {
                    viewModel.pendingQueueCount.collect { count ->
                        if (count > 0) {
                            binding.tvOfflineQueueBanner.visibility = View.VISIBLE
                            binding.tvOfflineQueueBanner.text = "⏳ 目前有 $count 筆離線暫存資料待同步，網路恢復自動補傳（點此立即重試）"
                        } else {
                            binding.tvOfflineQueueBanner.visibility = View.GONE
                        }
                    }
                }
                launch {
                    viewModel.toastMessage.collect { msg ->
                        Toast.makeText(this@MainActivity, msg, Toast.LENGTH_SHORT).show()
                    }
                }
                launch { viewModel.pinRequiredEvent.collect { showServerSettingsDialog() } }
                launch {
                    viewModel.scannedUnitPopup.collect { lookup ->
                        HapticFeedbackHelper.vibrateSuccess(this@MainActivity)
                        showBottleWeighDialog(lookup.unit, lookup.item)
                    }
                }
                launch {
                    viewModel.scannedPrepPopup.collect { prep ->
                        HapticFeedbackHelper.vibrateSuccess(this@MainActivity)
                        showPrepQuickActionDialog(prep)
                    }
                }
                launch {
                    viewModel.unboundTagScanned.collect { tagCode ->
                        HapticFeedbackHelper.vibrateSuccess(this@MainActivity)
                        showBindUnboundTagDialog(tagCode)
                    }
                }
                launch {
                    viewModel.tagBindWizardResult.collect { (ok, msg) ->
                        if (existingBindDialog?.isShowing != true) return@collect
                        if (ok) {
                            HapticFeedbackHelper.vibrateSuccess(this@MainActivity)
                            viewModel.pendingTagBind = null
                            existingBindDialog?.dismiss()
                            existingBindDialog = null
                        } else {
                            existingBindErrorTv?.visibility = View.VISIBLE
                            existingBindErrorTv?.text = "❌ $msg\n請改掃另一張未使用的預製貼紙"
                        }
                    }
                }
            }
        }
    }

    // ── 一掃即綁：掃到空白預製貼紙 (FS:T001 / 空白 NFC UID) ────────────────────

    private fun showBindUnboundTagDialog(tagCode: String) {
        val box = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(22), dp(12), dp(22), dp(8))
        }

        val badgeRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(0, 0, 0, dp(10))
        }
        badgeRow.addView(UiKit.pillBadge(this, "FS:$tagCode", "#EEF2FF", "#4338CA", "#C7D2FE", 12f))
        badgeRow.addView(TextView(this).apply {
            text = "  尚未綁定 · 空瓶／用完自動歸還"
            textSize = 12f
            setTextColor(Color.parseColor("#64748B"))
        })
        box.addView(badgeRow)

        var chooserDialog: AlertDialog? = null

        box.addView(
            UiKit.choiceCard(
                this, "🍾",
                title = "綁定為單瓶酒水／進貨細項",
                subtitle = "同步 +1 入庫、設定到期日並啟用秤重扣瓶重",
                accentHex = "#C4B5FD",
                softBgHex = "#FAF5FF"
            ) {
                chooserDialog?.dismiss()
                showBindTagAsUnitDialog(tagCode)
            }
        )
        box.addView(
            UiKit.choiceCard(
                this, "🍳",
                title = "綁定為廚房／吧台備料",
                subtitle = "套用常用備料範本、記錄製作日與到期日",
                accentHex = "#FCD34D",
                softBgHex = "#FFFBEB"
            ) {
                chooserDialog?.dismiss()
                showBindTagAsPrepDialog(tagCode)
            }
        )
        box.addView(
            UiKit.choiceCard(
                this, "📦",
                title = "綁定為固定分區貼紙",
                subtitle = "將此貼紙指派為某個冰箱、儲藏區或吧台代碼",
                accentHex = "#A5B4FC",
                softBgHex = "#EEF2FF"
            ) {
                chooserDialog?.dismiss()
                showBindTagAsContainerDialog(tagCode)
            }
        )

        chooserDialog = MaterialAlertDialogBuilder(this)
            .setTitle("🏷️ 新貼紙一掃即綁")
            .setView(box)
            .setNegativeButton("取消", null)
            .show()
    }

    private fun showBindTagAsUnitDialog(tagCode: String) {
        val items = viewModel.allItems.value.sortedWith(
            compareByDescending<ContainerItemDto> { it.trackMode == "unit_bottle" || it.enableWeightScale || it.containerCode == "c5" }
                .thenBy { it.containerCode }
                .thenBy { it.id }
        )
        if (items.isEmpty()) {
            viewModel.loadAllItems()
            Toast.makeText(this, "正在同步品項清單，請稍後再掃一次貼紙", Toast.LENGTH_SHORT).show()
            return
        }

        val scroll = ScrollView(this)
        val form = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(22), dp(12), dp(22), dp(6))
        }
        scroll.addView(form)

        form.addView(TextView(this).apply {
            text = "將貼紙 [FS:$tagCode] 貼上瓶身後，選擇對應品項即會同步 +1 入庫並建立單瓶追蹤。"
            textSize = 12f
            setTextColor(Color.parseColor("#64748B"))
        })

        form.addView(UiKit.fieldLabel(this, "選擇酒水／物料品項"))
        val spinnerBox = FrameLayout(this).apply {
            background = UiKit.roundedBg(this@MainActivity, "#F8FAFC", 12f, "#CBD5E1")
            setPadding(dp(6), dp(2), dp(6), dp(2))
        }
        val spinner = Spinner(this).apply {
            adapter = ArrayAdapter(
                this@MainActivity,
                android.R.layout.simple_spinner_dropdown_item,
                items.map { item ->
                    val tagIcon = if (item.trackMode == "unit_bottle" || item.enableWeightScale) "🍾 " else ""
                    "$tagIcon[${item.containerCode}] ${item.name}（現存 ${item.stock} ${item.unit}）"
                }
            )
        }
        spinnerBox.addView(spinner)
        form.addView(spinnerBox)

        var expiryDateStr = ""
        form.addView(UiKit.fieldLabel(this, "到期日（選填）"))
        val btnExp = UiKit.pillButton(
            this,
            label = "📅 點此選擇到期日",
            bgHex = "#FFFBEB",
            textHex = "#92400E",
            strokeHex = "#FDE68A",
            cornerDp = 12,
            textSizeSp = 13f
        ) { }
        btnExp.layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, dp(42))
        btnExp.setOnClickListener {
            val today = LocalDate.now()
            DatePickerDialog(this, { _, y, m, d ->
                expiryDateStr = LocalDate.of(y, m + 1, d).format(dateFmt)
                btnExp.text = "📅 到期日：$expiryDateStr（點此更改）"
            }, today.year, today.monthValue - 1, today.dayOfMonth).show()
        }
        form.addView(btnExp)

        val quickRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply { topMargin = dp(8) }
        }
        listOf(7L to "+7天", 30L to "+30天", 180L to "+180天", 0L to "清除").forEachIndexed { idx, (days, lbl) ->
            val b = UiKit.pillButton(this, lbl, "#F8FAFC", "#475569", "#E2E8F0", 10, 11f) {
                if (days == 0L) {
                    expiryDateStr = ""
                    btnExp.text = "📅 點此選擇到期日"
                } else {
                    expiryDateStr = LocalDate.now().plusDays(days).format(dateFmt)
                    btnExp.text = "📅 到期日：$expiryDateStr（點此更改）"
                }
            }
            b.layoutParams = LinearLayout.LayoutParams(0, dp(34), 1f).apply {
                if (idx < 3) marginEnd = dp(6)
            }
            quickRow.addView(b)
        }
        form.addView(quickRow)

        form.addView(UiKit.fieldLabel(this, "備註（選填）"))
        val etNote = UiKit.styledInput(this, hint = "例：今日開箱進貨")
        form.addView(etNote)

        MaterialAlertDialogBuilder(this)
            .setTitle("🍾 綁定單瓶 [FS:$tagCode]")
            .setView(scroll)
            .setPositiveButton("綁定並 +1 入庫") { _, _ ->
                val chosen = items.getOrNull(spinner.selectedItemPosition) ?: return@setPositiveButton
                viewModel.bindTagCreateUnit(tagCode, chosen.id, expiryDateStr, etNote.text.toString().trim()) { ok ->
                    if (ok) HapticFeedbackHelper.vibrateSuccess(this)
                }
            }
            .setNegativeButton("取消", null)
            .show()
    }

    private fun showBindTagAsPrepDialog(tagCode: String) {
        val today = LocalDate.now()
        var madeDateStr = today.format(dateFmt)
        var expiryDateStr = today.plusDays(3).format(dateFmt)

        val scroll = ScrollView(this)
        val form = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(22), dp(12), dp(22), dp(6))
        }
        scroll.addView(form)

        val etName = UiKit.styledInput(this, hint = "例：鮮榨黃檸檬汁")
        val containers = viewModel.containers.value
        val spinnerBox = FrameLayout(this).apply {
            background = UiKit.roundedBg(this@MainActivity, "#F8FAFC", 12f, "#CBD5E1")
            setPadding(dp(6), dp(2), dp(6), dp(2))
        }
        val spinner = Spinner(this).apply {
            adapter = ArrayAdapter(this@MainActivity, android.R.layout.simple_spinner_dropdown_item, containers.map { "${it.code}: ${it.name}" })
            val idx = containers.indexOfFirst { it.code == "c5" }.takeIf { it >= 0 } ?: 0
            setSelection(idx)
        }
        spinnerBox.addView(spinner)

        val qtyRow = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        val etQty = UiKit.styledInput(this, hint = "500", initialText = "500", inputType = InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_FLAG_DECIMAL).apply {
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply { marginEnd = dp(8) }
        }
        val etUnit = UiKit.styledInput(this, hint = "ml / 份", initialText = "ml").apply {
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 0.8f)
        }
        qtyRow.addView(etQty); qtyRow.addView(etUnit)

        val dateRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply { topMargin = dp(4) }
        }
        val btnMadeDate = UiKit.pillButton(this, "製作 $madeDateStr", "#EEF2FF", "#3730A3", "#C7D2FE", 12, 12f) { }
        btnMadeDate.layoutParams = LinearLayout.LayoutParams(0, dp(40), 1f).apply { marginEnd = dp(8) }
        val btnExpDate = UiKit.pillButton(this, "到期 $expiryDateStr", "#FFFBEB", "#B45309", "#FDE68A", 12, 12f) { }
        btnExpDate.layoutParams = LinearLayout.LayoutParams(0, dp(40), 1f)
        dateRow.addView(btnMadeDate)
        dateRow.addView(btnExpDate)

        // 快速範本
        val templates = viewModel.prepData.value?.templates ?: emptyList()
        if (templates.isNotEmpty()) {
            form.addView(UiKit.fieldLabel(this, "⚡ 常用備料快速帶入", topMarginDp = 0))
            templates.chunked(2).forEach { pair ->
                val row = LinearLayout(this).apply {
                    orientation = LinearLayout.HORIZONTAL
                    layoutParams = LinearLayout.LayoutParams(
                        LinearLayout.LayoutParams.MATCH_PARENT,
                        LinearLayout.LayoutParams.WRAP_CONTENT
                    ).apply { bottomMargin = dp(6) }
                }
                pair.forEachIndexed { idx, tpl ->
                    val b = UiKit.pillButton(
                        this,
                        label = "${tpl.name} (+${tpl.defaultShelfLifeDays}天)",
                        bgHex = "#FFFBEB",
                        textHex = "#92400E",
                        strokeHex = "#FDE68A",
                        cornerDp = 10,
                        textSizeSp = 11f
                    ) {
                        etName.setText(tpl.name)
                        etUnit.setText(tpl.defaultUnit)
                        val cIdx = containers.indexOfFirst { it.code == tpl.containerCode }
                        if (cIdx >= 0) spinner.setSelection(cIdx)
                        expiryDateStr = LocalDate.parse(madeDateStr, dateFmt).plusDays(tpl.defaultShelfLifeDays.toLong()).format(dateFmt)
                        btnExpDate.text = "到期 $expiryDateStr"
                    }
                    b.layoutParams = LinearLayout.LayoutParams(0, dp(34), 1f).apply {
                        if (idx == 0 && pair.size > 1) marginEnd = dp(6)
                    }
                    row.addView(b)
                }
                form.addView(row)
            }
        }

        btnMadeDate.setOnClickListener {
            val d0 = LocalDate.parse(madeDateStr, dateFmt)
            DatePickerDialog(this, { _, y, m, d ->
                madeDateStr = LocalDate.of(y, m + 1, d).format(dateFmt)
                btnMadeDate.text = "製作 $madeDateStr"
            }, d0.year, d0.monthValue - 1, d0.dayOfMonth).show()
        }
        btnExpDate.setOnClickListener {
            val d0 = LocalDate.parse(expiryDateStr, dateFmt)
            DatePickerDialog(this, { _, y, m, d ->
                expiryDateStr = LocalDate.of(y, m + 1, d).format(dateFmt)
                btnExpDate.text = "到期 $expiryDateStr"
            }, d0.year, d0.monthValue - 1, d0.dayOfMonth).show()
        }

        val quickRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply { topMargin = dp(8) }
        }
        listOf(1L, 2L, 3L, 5L, 7L).forEachIndexed { idx, days ->
            val b = UiKit.pillButton(this, "+${days}天", "#F8FAFC", "#475569", "#E2E8F0", 10, 11f) {
                expiryDateStr = LocalDate.parse(madeDateStr, dateFmt).plusDays(days).format(dateFmt)
                btnExpDate.text = "到期 $expiryDateStr"
            }
            b.layoutParams = LinearLayout.LayoutParams(0, dp(32), 1f).apply {
                if (idx < 4) marginEnd = dp(4)
            }
            quickRow.addView(b)
        }

        val etNote = UiKit.styledInput(this, hint = "備註（選填）")

        form.addView(UiKit.fieldLabel(this, "備料名稱"))
        form.addView(etName)
        form.addView(UiKit.fieldLabel(this, "存放分區"))
        form.addView(spinnerBox)
        form.addView(UiKit.fieldLabel(this, "數量與單位"))
        form.addView(qtyRow)
        form.addView(UiKit.fieldLabel(this, "製作日期與到期日"))
        form.addView(dateRow)
        form.addView(quickRow)
        form.addView(UiKit.fieldLabel(this, "備註"))
        form.addView(etNote)

        MaterialAlertDialogBuilder(this)
            .setTitle("🍳 綁定備料 [FS:$tagCode]")
            .setView(scroll)
            .setPositiveButton("建立備料並綁定") { _, _ ->
                val name = etName.text.toString().trim()
                if (name.isEmpty()) {
                    Toast.makeText(this, "請輸入備料名稱", Toast.LENGTH_SHORT).show()
                    return@setPositiveButton
                }
                val selectedCode = containers.getOrNull(spinner.selectedItemPosition)?.code ?: "c5"
                viewModel.bindTagCreatePrep(
                    tagCode = tagCode,
                    name = name,
                    containerCode = selectedCode,
                    quantity = etQty.text.toString().toDoubleOrNull() ?: 1.0,
                    unit = etUnit.text.toString().trim().ifEmpty { "份" },
                    madeDate = madeDateStr,
                    expiryDate = expiryDateStr,
                    note = etNote.text.toString().trim()
                ) { ok -> if (ok) HapticFeedbackHelper.vibrateSuccess(this) }
            }
            .setNegativeButton("取消", null)
            .show()
    }

    private fun showBindTagAsContainerDialog(tagCode: String) {
        val containers = viewModel.containers.value
        if (containers.isEmpty()) {
            Toast.makeText(this, "尚未載入分區資料", Toast.LENGTH_SHORT).show()
            return
        }
        val labels = containers.map { c ->
            if (c.boundTagCode.isNotBlank()) "${c.code} · ${c.name}（🔒 已綁 ${c.boundTagCode}）"
            else "${c.code} · ${c.name}（尚未綁定）"
        }.toTypedArray()
        MaterialAlertDialogBuilder(this)
            .setTitle("📦 將 [FS:$tagCode] 綁定至分區（單次鎖定）")
            .setItems(labels) { _, which ->
                val chosen = containers[which]
                if (chosen.boundTagCode.isNotBlank()) {
                    Toast.makeText(this, "🔒 分區「${chosen.name}」已綁定 ${chosen.boundTagCode}，每個分區只能綁定一次！", Toast.LENGTH_LONG).show()
                    return@setItems
                }
                viewModel.bindTagToExisting(tagCode, "container", chosen.code) { ok, _ ->
                    if (ok) HapticFeedbackHelper.vibrateSuccess(this)
                }
            }
            .setNegativeButton("取消", null)
            .show()
    }

    /** 給已建好的單瓶／備料「事後掃描一張預製 QR / NFC 貼紙立即綁定」共用視窗 */
    fun openBindExistingTargetDialog(targetType: String, targetId: String, label: String) {
        viewModel.pendingTagBind = PendingTagBind(targetType, targetId, label)

        val box = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_HORIZONTAL
            setPadding(dp(22), dp(14), dp(22), dp(8))
        }
        box.addView(TextView(this).apply {
            text = label
            textSize = 15f
            setTypeface(typeface, Typeface.BOLD)
            setTextColor(Color.parseColor("#0F172A"))
            gravity = Gravity.CENTER
            background = UiKit.roundedBg(this@MainActivity, "#F8FAFC", 12f, "#E2E8F0")
            setPadding(dp(14), dp(10), dp(14), dp(10))
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply { bottomMargin = dp(12) }
        })

        box.addView(TextView(this).apply {
            text = "隨手拿一張預印好的空白 QR（或空白 NFC）貼上後，按下方掃描即可秒綁："
            textSize = 12f
            gravity = Gravity.CENTER
            setTextColor(Color.parseColor("#64748B"))
            setPadding(0, 0, 0, dp(16))
        })

        val scanBtn = UiKit.pillButton(
            this,
            label = "📷 掃描預製 QR 貼紙並綁定",
            bgHex = "#4F46E5",
            textHex = "#FFFFFF",
            cornerDp = 14,
            textSizeSp = 14f
        ) {
            launchUniversalQrScanner("請掃描要綁定給「$label」的預製 QR 貼紙 (FS:T...)")
        }
        scanBtn.layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, dp(48))
        box.addView(scanBtn)

        box.addView(TextView(this).apply {
            text = "📡 若貼的是空白 NFC，現在直接靠上手機背面也會自動秒綁！"
            textSize = 12f
            gravity = Gravity.CENTER
            setTextColor(Color.parseColor("#6D28D9"))
            setPadding(0, dp(12), 0, 0)
        })

        val errTv = TextView(this).apply {
            visibility = View.GONE
            textSize = 12f
            gravity = Gravity.CENTER
            setTextColor(Color.parseColor("#BE123C"))
            setPadding(0, dp(10), 0, 0)
        }
        existingBindErrorTv = errTv
        box.addView(errTv)

        existingBindDialog?.dismiss()
        existingBindDialog = MaterialAlertDialogBuilder(this)
            .setTitle("🏷️ 掃描預製貼紙綁定")
            .setView(box)
            .setNegativeButton("略過 / 關閉") { _, _ -> viewModel.pendingTagBind = null }
            .setOnDismissListener { viewModel.pendingTagBind = null }
            .show()
    }

    // ── 酒吧單瓶秤重自動扣瓶重對話框（含即時動態液位條） ────────────────────────

    fun showBottleWeighDialog(unit: UnitDto, item: ContainerItemDto? = null) {
        val tareG = item?.tareWeightG ?: unit.tareWeightG
        val fullGrossG = item?.fullGrossWeightG ?: unit.fullGrossWeightG
        val volMl = item?.bottleVolumeMl ?: unit.bottleVolumeMl
        val hasScaleSpec = tareG > 0.0 && fullGrossG > tareG

        val scroll = ScrollView(this)
        val box = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(22), dp(12), dp(22), dp(8))
        }
        scroll.addView(box)

        // 頂部標籤列
        val badgeRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(0, 0, 0, dp(10))
        }
        val tagText = if (unit.boundTagCode.isNotBlank()) "FS:${unit.boundTagCode}" else unit.tagPayload
        badgeRow.addView(UiKit.pillBadge(this, tagText, "#EDE9FE", "#5B21B6", "#DDD6FE"))
        val statusLabel = when (unit.status) {
            "sealed" -> "未開瓶 100%"
            "opened" -> "已開瓶 ${unit.remainingPercent}%"
            else -> unit.status
        }
        badgeRow.addView(UiKit.pillBadge(this, statusLabel, "#EEF2FF", "#4338CA").apply {
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply { marginStart = dp(6) }
        })
        if (unit.expiryDate.isNotBlank()) {
            badgeRow.addView(UiKit.pillBadge(this, "到期 ${unit.expiryDate}", "#FFFBEB", "#B45309").apply {
                layoutParams = LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.WRAP_CONTENT,
                    LinearLayout.LayoutParams.WRAP_CONTENT
                ).apply { marginStart = dp(6) }
            })
        }
        box.addView(badgeRow)

        if (!hasScaleSpec) {
            box.addView(TextView(this).apply {
                text = "⚠️ 此品項尚未設定「空瓶重 / 滿瓶毛重」，請先設定一次（同款酒每瓶自動共用）。"
                textSize = 13f
                setTextColor(Color.parseColor("#BE123C"))
                background = UiKit.roundedBg(this@MainActivity, "#FFF1F2", 12f, "#FECDD3")
                setPadding(dp(12), dp(10), dp(12), dp(10))
            })
            MaterialAlertDialogBuilder(this)
                .setTitle("⚖️ ${unit.itemName}")
                .setView(scroll)
                .setPositiveButton("設定空瓶重") { _, _ ->
                    showCalibrateScaleDialog(unit.itemId, unit.itemName, tareG, fullGrossG, volMl) {
                        viewModel.openUnitForWeighing(unit.unitId)
                    }
                }
                .setNeutralButton("空瓶核銷") { _, _ ->
                    viewModel.markUnitStatus(unit.unitId, "empty")
                }
                .setNegativeButton("關閉", null)
                .show()
            return
        }

        // 規格提示膠囊卡片
        val fullNet = ((fullGrossG - tareG) * 100).roundToInt() / 100.0
        box.addView(TextView(this).apply {
            text = "空瓶 ${tareG.toInt()}g  ·  滿瓶 ${fullGrossG.toInt()}g  ·  滿液 ${fullNet.toInt()}g (${volMl.toInt()} ml)"
            textSize = 12f
            setTypeface(typeface, Typeface.BOLD)
            setTextColor(Color.parseColor("#5B21B6"))
            gravity = Gravity.CENTER
            background = UiKit.roundedBg(this@MainActivity, "#F5F3FF", 12f, "#DDD6FE")
            setPadding(dp(12), dp(10), dp(12), dp(10))
        })

        box.addView(UiKit.fieldLabel(this, "放上電子秤，輸入目前總毛重 (g)", topMarginDp = 14))
        val grossInput = UiKit.styledInput(
            this,
            hint = "例如：${((tareG + fullGrossG) / 2).toInt()}",
            inputType = InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_FLAG_DECIMAL,
            center = true,
            textSizeSp = 24f
        ).apply {
            setPadding(dp(16), dp(14), dp(16), dp(14))
        }
        box.addView(grossInput)

        // 即時液位預覽卡（含動態進度條）
        val previewCard = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = UiKit.roundedBg(this@MainActivity, "#F8FAFC", 14f, "#E2E8F0")
            setPadding(dp(14), dp(12), dp(14), dp(12))
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply { topMargin = dp(12) }
        }
        val calcPreviewTv = TextView(this).apply {
            text = "輸入秤上克數，將自動扣除空瓶重 ${tareG.toInt()}g"
            textSize = 13f
            gravity = Gravity.CENTER
            setTypeface(typeface, Typeface.BOLD)
            setTextColor(Color.parseColor("#475569"))
        }
        val gaugeSlot = FrameLayout(this).apply {
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply { topMargin = dp(10) }
        }
        gaugeSlot.addView(UiKit.liquidGaugeBar(this, unit.remainingPercent, heightDp = 10))
        previewCard.addView(calcPreviewTv)
        previewCard.addView(gaugeSlot)
        box.addView(previewCard)

        grossInput.doAfterTextChanged { ed ->
            val g = ed?.toString()?.trim()?.toDoubleOrNull()
            gaugeSlot.removeAllViews()
            if (g == null || g < 0.0) {
                calcPreviewTv.text = "輸入秤上克數，將自動扣除空瓶重 ${tareG.toInt()}g"
                calcPreviewTv.setTextColor(Color.parseColor("#475569"))
                gaugeSlot.addView(UiKit.liquidGaugeBar(this, unit.remainingPercent, heightDp = 10))
                return@doAfterTextChanged
            }
            val net = max(0.0, g - tareG)
            val ratio = min(1.0, max(0.0, net / fullNet))
            val ml = if (volMl > 0) (volMl * ratio).roundToInt() else net.roundToInt()
            val pct = (ratio * 100).roundToInt()
            gaugeSlot.addView(UiKit.liquidGaugeBar(this, pct, heightDp = 10))
            if (g < tareG) {
                calcPreviewTv.text = "⚠️ 低於空瓶重 (${tareG.toInt()}g)，送出將標記為空瓶並歸還貼紙"
                calcPreviewTv.setTextColor(Color.parseColor("#BE123C"))
            } else {
                calcPreviewTv.text = "扣瓶重後淨重 ${net.roundToInt()}g  ➔  剩約 $ml ml（$pct%）"
                calcPreviewTv.setTextColor(Color.parseColor("#047857"))
            }
        }

        val calibrateBtn = UiKit.pillButton(
            this,
            label = "⚙️ 修改此款酒的空瓶／滿瓶重量規格",
            bgHex = "#F1F5F9",
            textHex = "#475569",
            strokeHex = "#E2E8F0",
            cornerDp = 12,
            textSizeSp = 12f
        ) { }
        calibrateBtn.layoutParams = LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT,
            dp(38)
        ).apply { topMargin = dp(12) }
        box.addView(calibrateBtn)

        val dialog = MaterialAlertDialogBuilder(this)
            .setTitle("⚖️ ${unit.itemName}")
            .setView(scroll)
            .setPositiveButton("送出秤重") { _, _ ->
                val gross = grossInput.text.toString().trim().toDoubleOrNull()
                if (gross == null || gross < 0.0) {
                    Toast.makeText(this, "請輸入有效的電子秤克數 (g)", Toast.LENGTH_SHORT).show()
                    return@setPositiveButton
                }
                viewModel.submitUnitWeigh(unit.unitId, gross) { ok ->
                    if (ok) HapticFeedbackHelper.vibrateSuccess(this)
                }
            }
            .setNeutralButton("空瓶核銷") { _, _ ->
                viewModel.markUnitStatus(unit.unitId, "empty") { ok ->
                    if (ok) HapticFeedbackHelper.vibrateSuccess(this)
                }
            }
            .setNegativeButton("取消", null)
            .show()

        calibrateBtn.setOnClickListener {
            dialog.dismiss()
            showCalibrateScaleDialog(unit.itemId, unit.itemName, tareG, fullGrossG, volMl) {
                viewModel.openUnitForWeighing(unit.unitId)
            }
        }
    }

    private fun showCalibrateScaleDialog(
        itemId: String,
        itemName: String,
        curTare: Double,
        curFull: Double,
        curVol: Double,
        onSaved: () -> Unit
    ) {
        val box = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(22), dp(12), dp(22), dp(8))
        }
        val etTare = UiKit.styledInput(this, "例如：520", if (curTare > 0) curTare.toInt().toString() else "", InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_FLAG_DECIMAL)
        val etFull = UiKit.styledInput(this, "例如：1230", if (curFull > 0) curFull.toInt().toString() else "", InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_FLAG_DECIMAL)
        val etVol = UiKit.styledInput(this, "例如：750", (if (curVol > 0) curVol else 750.0).toInt().toString(), InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_FLAG_DECIMAL)

        box.addView(TextView(this).apply {
            text = "設定後同款「$itemName」每瓶將自動套用："
            textSize = 12f
            setTextColor(Color.parseColor("#64748B"))
        })
        box.addView(UiKit.fieldLabel(this, "空瓶重 (g)"))
        box.addView(etTare)
        box.addView(UiKit.fieldLabel(this, "滿瓶未開毛重 (g)"))
        box.addView(etFull)
        box.addView(UiKit.fieldLabel(this, "標示容量 (ml)"))
        box.addView(etVol)

        MaterialAlertDialogBuilder(this)
            .setTitle("⚙️ 酒瓶秤重規格")
            .setView(box)
            .setPositiveButton("儲存規格") { _, _ ->
                val tare = etTare.text.toString().toDoubleOrNull() ?: 0.0
                val full = etFull.text.toString().toDoubleOrNull() ?: 0.0
                val vol = etVol.text.toString().toDoubleOrNull() ?: 750.0
                viewModel.saveScaleSpec(itemId, tare, full, vol) { ok -> if (ok) onSaved() }
            }
            .setNegativeButton("取消", null)
            .show()
    }

    /** 掃描備料貼紙即時操作對話框 */
    fun showPrepQuickActionDialog(prep: PrepBatchDto) {
        val (statusMsg, bgHex, fgHex) = when (prep.expiryStatus) {
            "expired" -> Triple("🚨 已過期 ${abs(prep.daysLeft ?: 0)} 天！請立即報廢", "#FFF1F2", "#BE123C")
            "expiring_soon" -> Triple(if (prep.daysLeft == 0) "⚠️ 今天到期！請優先使用" else "⚠️ 剩 ${prep.daysLeft} 天到期", "#FFFBEB", "#B45309")
            else -> Triple("✓ 效期正常（剩 ${prep.daysLeft ?: "-"} 天）", "#ECFDF5", "#065F46")
        }

        val box = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(22), dp(12), dp(22), dp(8))
        }
        box.addView(TextView(this).apply {
            text = statusMsg
            textSize = 13f
            setTypeface(typeface, Typeface.BOLD)
            setTextColor(Color.parseColor(fgHex))
            background = UiKit.roundedBg(this@MainActivity, bgHex, 12f)
            setPadding(dp(12), dp(10), dp(12), dp(10))
        })

        box.addView(TextView(this).apply {
            text = "製作日：${prep.madeDate}   ｜   到期日：${prep.expiryDate}\n存放分區：${prep.containerName}   ｜   製作人：${prep.maker}"
            textSize = 12f
            setTextColor(Color.parseColor("#475569"))
            setPadding(0, dp(10), 0, dp(6))
        })

        box.addView(UiKit.fieldLabel(this, "目前剩餘數量 (${prep.unit})"))
        val etQty = UiKit.styledInput(
            this,
            hint = "剩餘量",
            initialText = prep.quantity.toString(),
            inputType = InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_FLAG_DECIMAL,
            center = true,
            textSizeSp = 18f
        )
        box.addView(etQty)

        MaterialAlertDialogBuilder(this)
            .setTitle("🍳 ${prep.name} [${prep.tagPayload}]")
            .setView(box)
            .setPositiveButton("更新剩餘量") { _, _ ->
                val q = etQty.text.toString().toDoubleOrNull()
                if (q != null) viewModel.updatePrepBatch(prep.prepId, quantity = q)
            }
            .setNeutralButton("✓ 已用完") { _, _ ->
                viewModel.updatePrepBatch(prep.prepId, status = "used_up")
            }
            .setNegativeButton("🗑 報廢") { _, _ ->
                viewModel.updatePrepBatch(prep.prepId, status = "discarded")
            }
            .show()
    }

    // ── NFC 生命週期 ──────────────────────────────────────────────────────────

    override fun onResume() {
        super.onResume()
        nfcHelper.enableNfc { tag -> viewModel.dispatchNfcTagFromReader(tag) }
    }

    override fun onPause() {
        super.onPause()
        nfcHelper.disableNfc()
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleIncomingIntent(intent)
    }

    private fun handleIncomingIntent(intent: Intent) {
        intent.getStringExtra("server_url")?.let { injectedUrl ->
            if (injectedUrl.isNotBlank()) {
                val injectedPin = intent.getStringExtra("api_pin")
                viewModel.updateConnectionSettings(
                    url = injectedUrl,
                    pin = injectedPin ?: viewModel.getApiPin(),
                    operatorName = viewModel.getOperatorName()
                )
            }
        }
        if (NfcHelper.isNfcIntent(intent)) viewModel.dispatchNfcIntent(intent)
    }

    // ── 底部 4 大導覽 ─────────────────────────────────────────────────────────

    private fun setupBottomNavigation() {
        binding.bottomNav.setOnItemSelectedListener { item ->
            navigateTo(item.itemId)
            true
        }
    }

    private fun navigateTo(navItemId: Int) {
        if (navItemId != R.id.nav_stickers) {
            viewModel.pendingNfcWrite = null
        }
        viewModel.pendingTagBind = null
        val (fragment, titleRes, subtitleRes) = when (navItemId) {
            R.id.nav_stocktake -> Triple(stocktakeFragment, R.string.title_stocktake, R.string.subtitle_stocktake)
            R.id.nav_receive   -> Triple(receiveFragment, R.string.title_receive, R.string.subtitle_receive)
            R.id.nav_prep      -> Triple(prepFragment, R.string.title_prep, R.string.subtitle_prep)
            R.id.nav_stickers  -> Triple(stickerFragment, R.string.title_stickers, R.string.subtitle_stickers)
            else -> return
        }
        replaceFragment(fragment)
        binding.tvHeaderTitle.text = getString(titleRes)
        binding.tvHeaderSubtitle.text = getString(subtitleRes)
    }

    private fun replaceFragment(fragment: Fragment) {
        supportFragmentManager.beginTransaction()
            .replace(R.id.fragment_container, fragment)
            .commit()
    }
}
