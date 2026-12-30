import React, { useState, useEffect } from 'react';
import QRCode from 'qrcode';
import {
  Package,
  AlertTriangle,
  Activity,
  TrendingDown,
  PlusCircle,
  ShieldCheck,
  Truck,
  Layers,
  ChevronRight,
  Copy,
  Check,
  Smartphone,
  ClipboardCheck,
  CheckCircle2,
  Clock,
  CalendarClock,
  Scale,
  ChefHat
} from 'lucide-react';

export default function DashboardOverview({
  dashboardData,
  categories = [],
  tunnelUrl = '',
  pairingPayload = '',
  pinEnabled = false,
  onOpenAdjust,
  onNavigateTab
}) {
  const [copiedTunnel, setCopiedTunnel] = useState(false);
  const [qrDataUrl, setQrDataUrl] = useState('');

  const {
    taipeiDate = '',
    totalItems = 0,
    lowStockCount = 0,
    todayLogsCount = 0,
    todayReceiveCount = 0,
    todayStocktakeCount = 0,
    checkedContainersToday = 0,
    activePrepCount = 0,
    activeBottleCount = 0,
    expiredCount = 0,
    expiringSoonCount = 0,
    expiryAlerts = [],
    urgentRestockList = []
  } = dashboardData || {};

  const activeServerUrl = tunnelUrl || window.location.origin;
  const qrContent = pairingPayload || `FS_SERVER:${activeServerUrl}`;

  useEffect(() => {
    if (qrContent) {
      QRCode.toDataURL(qrContent, {
        width: 148,
        margin: 1,
        color: { dark: '#0f172a', light: '#ffffff' }
      })
        .then(url => setQrDataUrl(url))
        .catch(() => {});
    }
  }, [qrContent]);

  const totalContainers = categories.length;
  const stocktakePercent = totalContainers > 0
    ? Math.round((checkedContainersToday / totalContainers) * 100)
    : 0;

  const handleCopyServerUrl = () => {
    navigator.clipboard.writeText(activeServerUrl);
    setCopiedTunnel(true);
    setTimeout(() => setCopiedTunnel(false), 2000);
  };

  const formatShortTime = (iso) => {
    if (!iso) return '尚未紀錄';
    try {
      return new Date(iso).toLocaleString('zh-TW', {
        month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false
      });
    } catch (_) {
      return iso;
    }
  };

  const renderStatusBadge = (status) => {
    if (status === '已見底') {
      return <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-bold bg-rose-600 text-white shadow-sm">🚨 已見底</span>;
    }
    if (status === '需叫貨') {
      return <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-bold bg-amber-100 text-amber-800 border border-amber-300">⚠️ 需叫貨</span>;
    }
    return <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-bold bg-emerald-100 text-emerald-800 border border-emerald-200">✓ 充足</span>;
  };

  return (
    <div className="space-y-6">
      {/* 頂部手機 App 配對與 v3 雙向即時同步中心 */}
      <div className="bg-gradient-to-r from-slate-900 via-slate-800 to-purple-950 rounded-2xl p-5 text-white shadow-md border border-slate-700">
        <div className="flex flex-col md:flex-row items-center justify-between gap-5">
          <div className="space-y-2.5 flex-1">
            <div className="inline-flex items-center gap-2 bg-purple-500/20 text-purple-200 border border-purple-400/30 px-3 py-1 rounded-full text-xs font-semibold">
              <Smartphone className="w-4 h-4" />
              FOODSYNC v3 全端即時同步中心 {pinEnabled ? '（安全 PIN 保護中）' : ''}
            </div>
            <h2 className="text-lg md:text-xl font-bold tracking-tight">
              伺服器位址：
              <span className="font-mono text-emerald-300 ml-2 select-all break-all">{activeServerUrl}</span>
            </h2>
            <p className="text-xs text-slate-300 leading-relaxed max-w-2xl">
              永久貼紙支援 <code className="bg-slate-950/70 text-purple-300 px-1.5 py-0.5 rounded">FS:c...</code>（分區）、
              <code className="bg-slate-950/70 text-emerald-300 px-1.5 py-0.5 rounded mx-1">FS:u...</code>（酒吧單瓶秤重扣重）、
              <code className="bg-slate-950/70 text-amber-300 px-1.5 py-0.5 rounded">FS:p...</code>（備料製作與到期日）。
              Web 與所有連線中的手機 App 透過 SSE 雙向即時同步，斷網時 App 自動離線暫存補傳！
            </p>
            <div className="pt-1 flex flex-wrap items-center gap-2">
              <button onClick={handleCopyServerUrl} className="inline-flex items-center gap-1.5 px-4 py-2 bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg text-xs font-bold shadow transition">
                {copiedTunnel ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                {copiedTunnel ? '已複製網址' : '一鍵複製網址'}
              </button>
              <button onClick={() => onNavigateTab('nfc')} className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-slate-700 hover:bg-slate-600 text-slate-100 rounded-lg text-xs font-semibold transition">
                <Layers className="w-4 h-4 text-purple-300" />
                分區細項開關與貼紙 ({totalContainers})
              </button>
              <button onClick={() => onNavigateTab('prep')} className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-amber-600 hover:bg-amber-500 text-white rounded-lg text-xs font-semibold transition">
                <ChefHat className="w-4 h-4" />
                備料效期管理 ({activePrepCount})
              </button>
            </div>
          </div>

          {qrDataUrl && (
            <div className="bg-white p-2.5 rounded-xl shadow-lg flex flex-col items-center shrink-0">
              <img src={qrDataUrl} alt="Server Pairing QR Code" className="w-28 h-28 rounded" />
              <span className="text-[11px] font-bold text-slate-700 mt-1">App 掃碼配對伺服器</span>
            </div>
          )}
        </div>
      </div>

      {/* 4 大 KPI 指標卡 */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white rounded-xl p-5 border border-indigo-200 shadow-sm flex items-center justify-between">
          <div className="flex-1 mr-3">
            <p className="text-xs font-medium text-indigo-600 uppercase">今日盤點進度 {taipeiDate ? `(${taipeiDate.slice(5)})` : ''}</p>
            <h3 className="text-2xl font-bold text-slate-900 mt-1">
              {checkedContainersToday} / {totalContainers} <span className="text-sm font-normal text-slate-500">區</span>
            </h3>
            <div className="w-full bg-slate-100 rounded-full h-2 mt-2 overflow-hidden">
              <div className={`h-2 rounded-full transition-all duration-500 ${stocktakePercent === 100 ? 'bg-emerald-500' : 'bg-indigo-500'}`} style={{ width: `${stocktakePercent}%` }}></div>
            </div>
          </div>
          <div className="w-12 h-12 bg-indigo-50 text-indigo-600 rounded-xl flex items-center justify-center shrink-0">
            <ClipboardCheck className="w-6 h-6" />
          </div>
        </div>

        <div className={`rounded-xl p-5 border shadow-sm flex items-center justify-between ${
          (expiredCount + expiringSoonCount) > 0 ? 'bg-amber-50/70 border-amber-300' : 'bg-white border-slate-200'
        }`}>
          <div>
            <p className="text-xs font-medium text-amber-700 uppercase flex items-center gap-1">
              <CalendarClock className="w-3.5 h-3.5" />
              效期警示（備料＋進貨）
            </p>
            <h3 className="text-2xl font-bold text-amber-900 mt-1">
              {expiredCount + expiringSoonCount} <span className="text-sm font-normal text-amber-700">項</span>
            </h3>
            <p className="text-xs text-amber-800/80 mt-1">
              已過期 <strong className="text-rose-600">{expiredCount}</strong> · 3 天內到期 <strong>{expiringSoonCount}</strong>
            </p>
          </div>
          <div className="w-12 h-12 bg-amber-100 text-amber-700 rounded-xl flex items-center justify-center">
            <CalendarClock className="w-6 h-6" />
          </div>
        </div>

        <div className={`rounded-xl p-5 border shadow-sm flex items-center justify-between ${
          lowStockCount > 0 ? 'bg-rose-50/60 border-rose-200' : 'bg-white border-slate-200'
        }`}>
          <div>
            <p className="text-xs font-medium text-rose-600 uppercase flex items-center gap-1">
              <AlertTriangle className="w-3.5 h-3.5" />
              急需補貨品項
            </p>
            <h3 className="text-2xl font-bold text-rose-700 mt-1">
              {lowStockCount} <span className="text-sm font-normal text-rose-600">/ {totalItems} 項</span>
            </h3>
            <p className="text-xs text-rose-600/80 mt-1">
              含酒吧單瓶監控中 <strong className="font-mono">{activeBottleCount}</strong> 瓶
            </p>
          </div>
          <div className={`w-12 h-12 rounded-xl flex items-center justify-center ${lowStockCount > 0 ? 'bg-rose-100 text-rose-600' : 'bg-slate-100 text-slate-500'}`}>
            <AlertTriangle className="w-6 h-6" />
          </div>
        </div>

        <div className="bg-white rounded-xl p-5 border border-slate-200 shadow-sm flex items-center justify-between">
          <div>
            <p className="text-xs font-medium text-slate-500 uppercase">今日作業紀錄</p>
            <h3 className="text-2xl font-bold text-slate-900 mt-1">
              {todayLogsCount} <span className="text-sm font-normal text-slate-500">筆</span>
            </h3>
            <p className="text-xs text-slate-600 mt-1">
              進貨 <strong className="text-emerald-600">{todayReceiveCount}</strong> · 盤點/秤重 <strong className="text-indigo-600">{todayStocktakeCount}</strong>
            </p>
          </div>
          <div className="w-12 h-12 bg-emerald-50 text-emerald-600 rounded-xl flex items-center justify-center">
            <Activity className="w-6 h-6" />
          </div>
        </div>
      </div>

      {/* 效期警示中心（進貨到期日 + 備料到期日） */}
      {expiryAlerts.length > 0 && (
        <div className="bg-white rounded-xl border border-amber-300 shadow-sm overflow-hidden">
          <div className="px-6 py-4 bg-gradient-to-r from-amber-50 via-white to-rose-50 border-b border-amber-200 flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <div className="p-2 bg-amber-500 text-white rounded-lg shadow-sm">
                <CalendarClock className="w-5 h-5" />
              </div>
              <div>
                <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                  效期預警中心（已過期與 3 天內到期）
                  <span className="bg-amber-100 text-amber-900 text-xs px-2 py-0.5 rounded-full font-bold">
                    {expiryAlerts.length} 項需注意
                  </span>
                </h2>
                <p className="text-xs text-slate-500">同步追蹤「廚房／吧台備料」與「細項進貨批次」之到期日</p>
              </div>
            </div>
            <button onClick={() => onNavigateTab('prep')} className="text-xs font-semibold text-amber-700 hover:underline flex items-center gap-1">
              管理備料效期 <ChevronRight className="w-4 h-4" />
            </button>
          </div>
          <div className="p-4 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {expiryAlerts.map((a) => {
              const isExpired = a.expiryStatus === 'expired';
              const dayText = isExpired
                ? `已過期 ${Math.abs(a.daysLeft)} 天`
                : a.daysLeft === 0
                ? '今天到期！'
                : `剩 ${a.daysLeft} 天到期`;
              return (
                <div key={`${a.kind}-${a.id}`} className={`p-3.5 rounded-xl border flex flex-col justify-between gap-2 ${
                  isExpired ? 'bg-rose-50 border-rose-300' : 'bg-amber-50/70 border-amber-200'
                }`}>
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                        a.kind === 'prep' ? 'bg-amber-200 text-amber-900' : 'bg-purple-100 text-purple-800'
                      }`}>
                        {a.kind === 'prep' ? '🍳 備料' : a.kind === 'bottle' ? '🍾 單瓶' : '📦 進貨批'}
                      </span>
                      <span className="font-mono text-[11px] font-bold text-slate-600">{a.tagPayload}</span>
                    </div>
                    <span className={`text-xs font-bold px-2 py-0.5 rounded-full ${
                      isExpired ? 'bg-rose-600 text-white' : 'bg-amber-500 text-white'
                    }`}>
                      {dayText}
                    </span>
                  </div>
                  <div>
                    <div className="font-bold text-sm text-slate-900">{a.name}</div>
                    <div className="text-xs text-slate-600 mt-0.5">
                      {a.containerName} · 剩餘 <strong className="font-mono">{a.quantity} {a.unit}</strong>
                    </div>
                  </div>
                  <div className="text-[11px] font-mono text-slate-500 flex items-center justify-between pt-1 border-t border-slate-200/70">
                    <span>{a.madeDate ? `製作 ${a.madeDate}` : `分區 ${a.containerCode}`}</span>
                    <span className="font-bold text-rose-700">到期 {a.expiryDate}</span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* 今日各分區盤點狀態與細項模式總覽 */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="px-6 py-4 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="p-2 bg-indigo-600 text-white rounded-lg">
              <ClipboardCheck className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-900">各固定分區狀態（今日盤點進度 ＋ 細項模式）</h2>
              <p className="text-xs text-slate-500">顯示各分區是否開啟細項逐瓶／批次管理，以及今日盤點完成狀態</p>
            </div>
          </div>
          <button onClick={() => onNavigateTab('nfc')} className="text-xs font-semibold text-indigo-600 hover:underline flex items-center gap-1">
            切換分區細項開關 <ChevronRight className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3.5">
          {categories.map((c) => (
            <div key={c.code} className={`p-4 rounded-xl border transition ${
              c.checkedToday ? 'bg-emerald-50/50 border-emerald-200' : 'bg-slate-50/70 border-slate-200'
            }`}>
              <div className="flex items-center justify-between gap-1 mb-2">
                <span className="font-mono font-bold text-xs px-2 py-0.5 rounded bg-white border border-slate-200 text-slate-700">
                  FS:{c.code}
                </span>
                {c.checkedToday ? (
                  <span className="inline-flex items-center gap-0.5 text-[11px] font-bold text-emerald-700 bg-emerald-100 px-2 py-0.5 rounded-full">
                    <CheckCircle2 className="w-3 h-3" /> 已盤
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-amber-700 bg-amber-100 px-2 py-0.5 rounded-full">
                    <Clock className="w-3 h-3" /> 待盤
                  </span>
                )}
              </div>
              <h4 className="font-bold text-slate-900 text-sm">{c.name}</h4>
              <div className="mt-1.5 flex flex-wrap gap-1">
                {c.detailMode ? (
                  <span className="inline-flex items-center gap-0.5 text-[10px] font-bold bg-purple-100 text-purple-800 px-1.5 py-0.5 rounded">
                    <Scale className="w-2.5 h-2.5" /> 細項 ON ({c.activeUnitsCount ?? 0})
                  </span>
                ) : (
                  <span className="text-[10px] font-medium bg-slate-200/70 text-slate-600 px-1.5 py-0.5 rounded">
                    整區總量模式
                  </span>
                )}
                {(c.activePrepCount ?? 0) > 0 && (
                  <span className="text-[10px] font-bold bg-amber-100 text-amber-800 px-1.5 py-0.5 rounded">
                    備料 {c.activePrepCount}
                  </span>
                )}
              </div>
              <div className="mt-2 flex items-center justify-between text-xs text-slate-500">
                <span>{c.itemCount ?? 0} 品項</span>
                {(c.lowStockCount ?? 0) > 0 ? (
                  <span className="text-rose-600 font-bold">⚠️ {c.lowStockCount} 缺</span>
                ) : (
                  <span className="text-emerald-600 font-medium">充足</span>
                )}
              </div>
              <div className="mt-2 pt-2 border-t border-slate-200/70 text-[10px] text-slate-400">
                <div>上次盤點：{formatShortTime(c.lastStocktakeAt)}</div>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* 急需補貨清單 */}
      <div className="bg-white rounded-xl border border-rose-200 shadow-sm overflow-hidden">
        <div className="px-6 py-4 bg-gradient-to-r from-rose-50 via-white to-amber-50 border-b border-rose-100 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="p-2 bg-rose-500 text-white rounded-lg shadow-sm">
              <TrendingDown className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                急需補貨清單（含酒吧秤重後自動匯總瓶數）
                <span className="bg-rose-100 text-rose-800 text-xs px-2 py-0.5 rounded-full font-semibold">
                  {urgentRestockList.length} 項告急
                </span>
              </h2>
              <p className="text-xs text-slate-500">目前總庫存 ≤ 安全庫存水位之所有物料與酒水</p>
            </div>
          </div>
          <button onClick={() => onNavigateTab('inventory')} className="text-xs font-medium text-rose-600 hover:underline flex items-center gap-1">
            前往食材與酒水 <ChevronRight className="w-4 h-4" />
          </button>
        </div>

        {urgentRestockList.length === 0 ? (
          <div className="p-8 text-center text-slate-500">
            <ShieldCheck className="w-8 h-8 mx-auto text-emerald-500 mb-2" />
            <h4 className="font-medium text-slate-800">所有食材與酒水庫存均充足</h4>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm text-slate-700">
              <thead className="bg-slate-50/80 text-xs text-slate-500 uppercase border-b border-slate-200">
                <tr>
                  <th className="px-5 py-3 font-semibold">ID / 分區</th>
                  <th className="px-5 py-3 font-semibold">品項名稱</th>
                  <th className="px-5 py-3 font-semibold text-center">狀態</th>
                  <th className="px-5 py-3 font-semibold text-center">目前總庫存</th>
                  <th className="px-5 py-3 font-semibold text-center">安全水位</th>
                  <th className="px-5 py-3 font-semibold">供應商</th>
                  <th className="px-5 py-3 font-semibold text-right">快速補貨</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {urgentRestockList.map((item) => {
                  const suggestedAdd = Math.max(1, Math.ceil(Number(item.safeStock) - Number(item.stock) + (item.trackMode === 'unit_bottle' ? 1 : 5)));
                  return (
                    <tr key={item.id} className="hover:bg-rose-50/30 transition">
                      <td className="px-5 py-3.5 whitespace-nowrap">
                        <div className="flex items-center gap-2">
                          <span className="font-mono font-bold text-xs bg-slate-100 text-slate-700 px-2 py-0.5 rounded border border-slate-200">{item.id}</span>
                          <span className="text-xs px-2 py-0.5 rounded-full font-medium bg-purple-100 text-purple-800">
                            {item.containerCode}: {item.categoryName}
                          </span>
                        </div>
                      </td>
                      <td className="px-5 py-3.5 font-medium text-slate-900">
                        <div className="flex items-center gap-1.5">
                          <span>{item.name}</span>
                          {item.enableWeightScale && (
                            <span className="text-[10px] font-bold bg-purple-100 text-purple-700 px-1.5 py-0.5 rounded">⚖️ 秤重</span>
                          )}
                        </div>
                      </td>
                      <td className="px-5 py-3.5 text-center whitespace-nowrap">{renderStatusBadge(item.stockStatus)}</td>
                      <td className="px-5 py-3.5 text-center font-mono font-bold text-rose-700">{item.stock} {item.unit}</td>
                      <td className="px-5 py-3.5 text-center text-slate-600 font-mono">{item.safeStock} {item.unit}</td>
                      <td className="px-5 py-3.5 text-xs text-slate-600">
                        <span className="flex items-center gap-1"><Truck className="w-3.5 h-3.5 text-slate-400" />{item.supplier || '無'}</span>
                      </td>
                      <td className="px-5 py-3.5 text-right whitespace-nowrap">
                        <button
                          onClick={() => onOpenAdjust(item, 'inbound', suggestedAdd)}
                          className="inline-flex items-center gap-1 px-3 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold rounded-lg shadow-sm transition"
                        >
                          <PlusCircle className="w-3.5 h-3.5" />
                          進貨 +{suggestedAdd}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
