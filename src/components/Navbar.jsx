import React, { useState } from 'react';
import {
  Store,
  Copy,
  Check,
  ExternalLink,
  QrCode,
  RotateCw,
  LayoutDashboard,
  Package,
  History,
  Layers,
  Lock,
  Unlock,
  Download,
  Wifi,
  ChefHat
} from 'lucide-react';

export default function Navbar({
  currentTab,
  setCurrentTab,
  tunnelUrl,
  sseConnected = false,
  lastSyncedAt = '',
  pinEnabled = false,
  onRefresh,
  onShowQr,
  onOpenSecurity,
  lowStockCount = 0,
  expiryAlertCount = 0,
  containersCount = 5,
  checkedContainersToday = 0,
  activePrepCount = 0
}) {
  const [copied, setCopied] = useState(false);
  const activeUrl = tunnelUrl || window.location.origin;

  const handleCopyTunnelUrl = () => {
    navigator.clipboard.writeText(activeUrl);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <header className="bg-white border-b border-slate-200 sticky top-0 z-30 shadow-sm print:hidden">
      {/* 頂部連線與配對列 */}
      <div className="bg-slate-900 text-white px-4 py-2 text-xs">
        <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 flex-wrap">
            <div className="flex items-center gap-2">
              <span className="flex h-2.5 w-2.5 relative">
                <span className={`animate-ping absolute inline-flex h-full w-full rounded-full opacity-75 ${
                  tunnelUrl ? 'bg-emerald-400' : 'bg-amber-400'
                }`}></span>
                <span className={`relative inline-flex rounded-full h-2.5 w-2.5 ${
                  tunnelUrl ? 'bg-emerald-500' : 'bg-amber-500'
                }`}></span>
              </span>
              <span className="font-mono bg-slate-800 text-emerald-300 px-2.5 py-0.5 rounded border border-slate-700 select-all font-bold">
                {activeUrl}
              </span>
            </div>

            <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium ${
              sseConnected
                ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                : 'bg-slate-800 text-slate-400 border border-slate-700'
            }`}>
              <Wifi className="w-3 h-3" />
              {sseConnected ? `即時同步中${lastSyncedAt ? ` · ${lastSyncedAt}` : ''}` : '重連中...'}
            </span>
          </div>

          <div className="flex items-center gap-1.5 flex-wrap">
            <button onClick={handleCopyTunnelUrl} className="inline-flex items-center gap-1 px-2.5 py-1 bg-emerald-600 hover:bg-emerald-500 text-white rounded-md text-xs font-semibold transition">
              {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              {copied ? '已複製' : '複製網址'}
            </button>
            <button onClick={() => onShowQr({ url: activeUrl, title: '手機 App 掃碼配對伺服器' })} className="inline-flex items-center gap-1 px-2.5 py-1 bg-purple-600 hover:bg-purple-500 text-white rounded-md text-xs font-semibold transition">
              <QrCode className="w-3.5 h-3.5" />
              App 配對 QR
            </button>
            <button
              onClick={onOpenSecurity}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-semibold transition border ${
                pinEnabled
                  ? 'bg-amber-500/20 text-amber-200 border-amber-400/40'
                  : 'bg-slate-800 text-slate-300 border-slate-700 hover:bg-slate-700'
              }`}
            >
              {pinEnabled ? <Lock className="w-3.5 h-3.5" /> : <Unlock className="w-3.5 h-3.5" />}
              {pinEnabled ? 'PIN' : 'PIN 未設'}
            </button>
            <a href="/api/app/download-apk" className="inline-flex items-center gap-1 px-2.5 py-1 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-md text-xs border border-slate-700 transition">
              <Download className="w-3.5 h-3.5" />
              APK
            </a>
            {tunnelUrl && (
              <a href={tunnelUrl} target="_blank" rel="noreferrer" className="inline-flex items-center p-1 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-md border border-slate-700">
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            )}
          </div>
        </div>
      </div>

      {/* 主導覽列 */}
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex items-center justify-between h-16 gap-3">
          <div className="flex items-center gap-3 shrink-0">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-tr from-emerald-600 to-teal-500 flex items-center justify-center text-white shadow-md">
              <Store className="w-6 h-6" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="font-bold text-lg text-slate-900 tracking-tight">FOODSYNC</span>
                <span className="text-xs font-bold bg-purple-100 text-purple-800 px-2 py-0.5 rounded">v3</span>
              </div>
              <p className="text-[11px] text-slate-500 hidden xl:block">
                分區細項開關 · 酒吧秤重扣瓶重 · 進貨到期日 · 備料管理
              </p>
            </div>
          </div>

          <nav className="flex items-center gap-1 overflow-x-auto">
            <button
              onClick={() => setCurrentTab('dashboard')}
              className={`flex items-center gap-1.5 px-3 py-2 rounded-lg text-sm font-medium transition whitespace-nowrap ${
                currentTab === 'dashboard'
                  ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                  : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              <LayoutDashboard className="w-4 h-4" />
              <span>儀表板</span>
              {(lowStockCount + expiryAlertCount) > 0 && (
                <span className="px-1.5 py-0.2 bg-rose-500 text-white text-xs font-bold rounded-full">
                  {lowStockCount + expiryAlertCount}
                </span>
              )}
            </button>

            <button
              onClick={() => setCurrentTab('nfc')}
              className={`flex items-center gap-1.5 px-3 py-2 rounded-lg text-sm font-medium transition whitespace-nowrap ${
                currentTab === 'nfc'
                  ? 'bg-purple-50 text-purple-700 border border-purple-200'
                  : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              <Layers className="w-4 h-4 text-purple-600" />
              <span>分區與細項</span>
              <span className="px-1.5 py-0.2 bg-purple-100 text-purple-800 text-xs font-bold rounded-full">
                {checkedContainersToday}/{containersCount}
              </span>
            </button>

            <button
              onClick={() => setCurrentTab('inventory')}
              className={`flex items-center gap-1.5 px-3 py-2 rounded-lg text-sm font-medium transition whitespace-nowrap ${
                currentTab === 'inventory'
                  ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                  : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              <Package className="w-4 h-4" />
              <span>食材與酒水</span>
            </button>

            <button
              onClick={() => setCurrentTab('prep')}
              className={`flex items-center gap-1.5 px-3 py-2 rounded-lg text-sm font-medium transition whitespace-nowrap ${
                currentTab === 'prep'
                  ? 'bg-amber-50 text-amber-800 border border-amber-300'
                  : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              <ChefHat className="w-4 h-4 text-amber-600" />
              <span>備料效期</span>
              <span className={`px-1.5 py-0.2 text-xs font-bold rounded-full ${
                expiryAlertCount > 0 ? 'bg-amber-500 text-white' : 'bg-amber-100 text-amber-800'
              }`}>
                {activePrepCount}
              </span>
            </button>

            <button
              onClick={() => setCurrentTab('logs')}
              className={`flex items-center gap-1.5 px-3 py-2 rounded-lg text-sm font-medium transition whitespace-nowrap ${
                currentTab === 'logs'
                  ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                  : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              <History className="w-4 h-4" />
              <span>全紀錄</span>
            </button>

            <div className="h-6 w-px bg-slate-200 mx-1"></div>

            <button onClick={onRefresh} className="p-2 text-slate-500 hover:text-slate-800 hover:bg-slate-100 rounded-lg transition" title="立即重新整理">
              <RotateCw className="w-4 h-4" />
            </button>
          </nav>
        </div>
      </div>
    </header>
  );
}
