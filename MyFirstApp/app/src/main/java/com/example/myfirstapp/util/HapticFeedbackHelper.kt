package com.example.myfirstapp.util

import android.content.Context
import android.os.Build
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import androidx.core.content.getSystemService

/**
 * HapticFeedbackHelper — 震動回饋封裝
 *
 * 相容性：
 * - Android 8.0+ (API 26)：使用 [VibrationEffect] 精確波形控制
 * - 舊版：使用 deprecated vibrate(pattern, repeat) 降級回退
 *
 * 由於 minSdk=26，實際上 VibrationEffect 路徑永遠啟用，
 * 保留舊版分支以應對未來 minSdk 調整。
 */
object HapticFeedbackHelper {

    /**
     * 短震動 100ms — 進貨寫入成功回饋
     * 節奏：[等待=0ms, 震動=100ms]
     */
    fun vibrateSuccess(context: Context) {
        vibrate(context, longArrayOf(0, 100))
    }

    /**
     * 強烈雙震動 — 食材逾期告警
     * 節奏：[等待=0ms, 震=400ms, 停=150ms, 震=400ms]
     */
    fun vibrateExpiredAlert(context: Context) {
        vibrate(context, longArrayOf(0, 400, 150, 400))
    }

    // ── 私有實作 ──────────────────────────────────────────────────────────────

    private fun vibrate(context: Context, pattern: LongArray) {
        val vibrator = getVibrator(context) ?: return
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            // API 26+：精確波形，不重複（repeat = -1）
            vibrator.vibrate(VibrationEffect.createWaveform(pattern, -1))
        } else {
            @Suppress("DEPRECATION")
            vibrator.vibrate(pattern, -1)
        }
    }

    private fun getVibrator(context: Context): Vibrator? =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            // API 31+：透過 VibratorManager 取得預設震動器
            context.getSystemService<VibratorManager>()?.defaultVibrator
        } else {
            @Suppress("DEPRECATION")
            context.getSystemService<Vibrator>()
        }
}

