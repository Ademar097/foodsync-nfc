package com.example.myfirstapp.util

import android.content.Context
import android.content.res.ColorStateList
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.text.InputType
import android.view.Gravity
import android.view.View
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import com.google.android.material.button.MaterialButton
import com.google.android.material.card.MaterialCardView
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/**
 * FOODSYNC 統一現代 UI 元件工具組：
 * 確保所有動態卡片、圓角膠囊標籤、酒瓶液位進度條與表單輸入框皆使用標準 dp 縮放，在高解析度螢幕保持俐落比例。
 */
object UiKit {

    fun Context.dp(value: Int): Int = (value * resources.displayMetrics.density).roundToInt()
    fun Context.dpf(value: Float): Float = value * resources.displayMetrics.density

    fun roundedBg(
        ctx: Context,
        fillHex: String,
        radiusDp: Float = 12f,
        strokeHex: String? = null,
        strokeWidthDp: Float = 1f
    ): GradientDrawable = GradientDrawable().apply {
        shape = GradientDrawable.RECTANGLE
        cornerRadius = ctx.dpf(radiusDp)
        setColor(Color.parseColor(fillHex))
        if (strokeHex != null) {
            setStroke(ctx.dp(strokeWidthDp.roundToInt()).coerceAtLeast(1), Color.parseColor(strokeHex))
        }
    }

    /** 圓角膠囊標籤（狀態、貼紙碼、日期晶片） */
    fun pillBadge(
        ctx: Context,
        text: String,
        bgHex: String,
        textHex: String,
        strokeHex: String? = null,
        textSizeSp: Float = 11f
    ): TextView = TextView(ctx).apply {
        this.text = text
        this.textSize = textSizeSp
        setTypeface(typeface, Typeface.BOLD)
        setTextColor(Color.parseColor(textHex))
        background = roundedBg(ctx, bgHex, radiusDp = 999f, strokeHex = strokeHex, strokeWidthDp = 1f)
        setPadding(ctx.dp(10), ctx.dp(4), ctx.dp(10), ctx.dp(4))
        maxLines = 1
    }

    /** 更新現有膠囊標籤色彩與文字 */
    fun applyPillStyle(
        ctx: Context,
        tv: TextView,
        label: String,
        bgHex: String,
        textHex: String,
        strokeHex: String? = null
    ) {
        tv.text = label
        tv.setTextColor(Color.parseColor(textHex))
        tv.background = roundedBg(ctx, bgHex, radiusDp = 999f, strokeHex = strokeHex)
        tv.setPadding(ctx.dp(10), ctx.dp(4), ctx.dp(10), ctx.dp(4))
    }

    /** 酒吧單瓶液位進度條（依剩餘比例自動變色） */
    fun liquidGaugeBar(
        ctx: Context,
        percent: Int,
        heightDp: Int = 8
    ): FrameLayout {
        val clamped = min(100, max(0, percent))
        val fillHex = when {
            clamped >= 60 -> "#10B981" // 充足翠綠
            clamped >= 30 -> "#6366F1" // 中段靛紫
            clamped >= 12 -> "#F59E0B" // 偏低琥珀
            else -> "#E11D48"          // 見底警示紅
        }
        val track = FrameLayout(ctx).apply {
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                ctx.dp(heightDp)
            )
            background = roundedBg(ctx, "#E2E8F0", radiusDp = 999f)
        }
        val fillRow = LinearLayout(ctx).apply {
            layoutParams = FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
            )
            orientation = LinearLayout.HORIZONTAL
            weightSum = 100f
        }
        val filledView = View(ctx).apply {
            layoutParams = LinearLayout.LayoutParams(
                0,
                LinearLayout.LayoutParams.MATCH_PARENT,
                clamped.toFloat().coerceAtLeast(if (clamped > 0) 4f else 0f)
            )
            background = roundedBg(ctx, fillHex, radiusDp = 999f)
        }
        fillRow.addView(filledView)
        track.addView(fillRow)
        return track
    }

    /** 現代圓角白底輸入框 */
    fun styledInput(
        ctx: Context,
        hint: String,
        initialText: String = "",
        inputType: Int = InputType.TYPE_CLASS_TEXT,
        center: Boolean = false,
        textSizeSp: Float = 15f
    ): EditText = EditText(ctx).apply {
        this.hint = hint
        this.inputType = inputType
        this.textSize = textSizeSp
        setTextColor(Color.parseColor("#0F172A"))
        setHintTextColor(Color.parseColor("#94A3B8"))
        if (initialText.isNotEmpty()) setText(initialText)
        if (center) {
            gravity = Gravity.CENTER
            setTypeface(typeface, Typeface.BOLD)
        }
        background = roundedBg(ctx, "#F8FAFC", radiusDp = 12f, strokeHex = "#CBD5E1", strokeWidthDp = 1f)
        setPadding(ctx.dp(14), ctx.dp(11), ctx.dp(14), ctx.dp(11))
    }

    /** 表單小標題 */
    fun fieldLabel(ctx: Context, text: String, topMarginDp: Int = 12): TextView = TextView(ctx).apply {
        this.text = text
        this.textSize = 12f
        setTypeface(typeface, Typeface.BOLD)
        setTextColor(Color.parseColor("#475569"))
        layoutParams = LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT,
            LinearLayout.LayoutParams.WRAP_CONTENT
        ).apply {
            topMargin = ctx.dp(topMarginDp)
            bottomMargin = ctx.dp(5)
        }
    }

    /** 俐落圓角按鈕（去除預設過大上下 inset，高密度不擁擠） */
    fun pillButton(
        ctx: Context,
        label: String,
        bgHex: String,
        textHex: String,
        strokeHex: String? = null,
        cornerDp: Int = 12,
        textSizeSp: Float = 12f,
        onClick: () -> Unit
    ): MaterialButton = MaterialButton(ctx).apply {
        isAllCaps = false
        text = label
        textSize = textSizeSp
        setTypeface(typeface, Typeface.BOLD)
        cornerRadius = ctx.dp(cornerDp)
        minWidth = 0
        minimumWidth = 0
        minHeight = ctx.dp(36)
        minimumHeight = ctx.dp(36)
        insetTop = 0
        insetBottom = 0
        elevation = 0f
        setPadding(ctx.dp(12), ctx.dp(6), ctx.dp(12), ctx.dp(6))
        backgroundTintList = ColorStateList.valueOf(Color.parseColor(bgHex))
        setTextColor(Color.parseColor(textHex))
        if (strokeHex != null) {
            strokeWidth = ctx.dp(1)
            strokeColor = ColorStateList.valueOf(Color.parseColor(strokeHex))
        }
        setOnClickListener { onClick() }
    }

    /** 一掃即綁三選一精緻互動卡片 */
    fun choiceCard(
        ctx: Context,
        badgeEmoji: String,
        title: String,
        subtitle: String,
        accentHex: String,
        softBgHex: String,
        onClick: () -> Unit
    ): MaterialCardView {
        val card = MaterialCardView(ctx).apply {
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply { bottomMargin = ctx.dp(10) }
            radius = ctx.dpf(16f)
            cardElevation = 0f
            strokeWidth = ctx.dp(1)
            strokeColor = Color.parseColor(accentHex)
            setCardBackgroundColor(Color.parseColor(softBgHex))
            isClickable = true
            isFocusable = true
            setOnClickListener { onClick() }
        }
        val row = LinearLayout(ctx).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(ctx.dp(14), ctx.dp(14), ctx.dp(14), ctx.dp(14))
        }
        val iconCircle = TextView(ctx).apply {
            text = badgeEmoji
            textSize = 20f
            gravity = Gravity.CENTER
            background = roundedBg(ctx, "#FFFFFF", radiusDp = 12f, strokeHex = "#E2E8F0")
            layoutParams = LinearLayout.LayoutParams(ctx.dp(44), ctx.dp(44)).apply {
                marginEnd = ctx.dp(12)
            }
        }
        val textCol = LinearLayout(ctx).apply {
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
            orientation = LinearLayout.VERTICAL
        }
        textCol.addView(TextView(ctx).apply {
            text = title
            textSize = 14f
            setTypeface(typeface, Typeface.BOLD)
            setTextColor(Color.parseColor("#0F172A"))
        })
        textCol.addView(TextView(ctx).apply {
            text = subtitle
            textSize = 12f
            setTextColor(Color.parseColor("#475569"))
            setPadding(0, ctx.dp(2), 0, 0)
        })
        val chevron = TextView(ctx).apply {
            text = "›"
            textSize = 22f
            setTypeface(typeface, Typeface.BOLD)
            setTextColor(Color.parseColor(accentHex))
            setPadding(ctx.dp(6), 0, 0, 0)
        }
        row.addView(iconCircle)
        row.addView(textCol)
        row.addView(chevron)
        card.addView(row)
        return card
    }
}
