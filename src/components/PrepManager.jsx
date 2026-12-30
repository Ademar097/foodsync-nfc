import React, { useState } from 'react';
import {
  ChefHat,
  Plus,
  Calendar,
  QrCode,
  CheckCircle2,
  Trash2,
  AlertTriangle,
  Clock,
  Sparkles,
  Save
} from 'lucide-react';

function addDaysStr(dateStr, days) {
  if (!dateStr || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return '';
  const ms = Date.parse(`${dateStr}T00:00:00Z`);
  if (isNaN(ms)) return '';
  return new Date(ms + days * 86400000).toISOString().slice(0, 10);
}

export default function PrepManager({
  batches = [],
  templates = [],
  categories = [],
  taipeiDate = '',
  onCreatePrep,
  onUpdatePrep,
  onDeletePrep,
  onCreateTemplate,
  onDeleteTemplate,
  onOpenNfc
}) {
  const today = taipeiDate || new Date().toISOString().slice(0, 10);

  const [name, setName] = useState('');
  const [containerCode, setContainerCode] = useState(categories[1]?.code || categories[0]?.code || 'c2');
  const [quantity, setQuantity] = useState('500');
  const [unit, setUnit] = useState('ml');
  const [madeDate, setMadeDate] = useState(today);
  const [expiryDate, setExpiryDate] = useState(addDaysStr(today, 3));
  const [maker, setMaker] = useState('廚房／吧台人員');
  const [note, setNote] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const [filterStatus, setFilterStatus] = useState('active'); // 'active' | 'alert' | 'history'
  const [filterContainer, setFilterContainer] = useState('all');
  const [qtyDrafts, setQtyDrafts] = useState({});

  // Save as template inline
  const [saveAsTemplate, setSaveAsTemplate] = useState(false);

  const applyTemplate = (tpl) => {
    setName(tpl.name);
    setContainerCode(tpl.containerCode || 'c2');
    setUnit(tpl.defaultUnit || 'ml');
    setMadeDate(today);
    setExpiryDate(addDaysStr(today, tpl.defaultShelfLifeDays || 3));
    setNote(tpl.note || '');
  };

  const handleQuickShelfDays = (days) => {
    const base = madeDate || today;
    setExpiryDate(addDaysStr(base, days));
  };

  const handleCreate = async (e) => {
    e.preventDefault();
    if (!name.trim()) return;
    setSubmitting(true);
    try {
      const res = await onCreatePrep({
        name: name.trim(),
        containerCode,
        quantity: Number(quantity) || 0,
        unit: unit.trim() || '份',
        madeDate,
        expiryDate,
        maker: maker.trim() || '廚房人員',
        note: note.trim()
      });
      if (saveAsTemplate && res?.batch) {
        const diffDays = madeDate && expiryDate
          ? Math.max(1, Math.round((Date.parse(`${expiryDate}T00:00:00Z`) - Date.parse(`${madeDate}T00:00:00Z`)) / 86400000))
          : 3;
        await onCreateTemplate?.({
          name: name.trim(),
          containerCode,
          defaultShelfLifeDays: diffDays,
          defaultUnit: unit.trim() || '份',
          note: note.trim()
        });
      }
      if (res) {
        setName('');
        setNote('');
        setSaveAsTemplate(false);
      }
    } finally {
      setSubmitting(false);
    }
  };

  const filteredBatches = batches.filter((b) => {
    if (filterContainer !== 'all' && b.containerCode !== filterContainer) return false;
    if (filterStatus === 'active') return b.status === 'active';
    if (filterStatus === 'alert') {
      return b.status === 'active' && (b.expiryStatus === 'expired' || b.expiryStatus === 'expiring_soon');
    }
    return b.status !== 'active';
  });

  const renderExpiryBadge = (b) => {
    if (b.status === 'used_up') {
      return <span className="px-2 py-0.5 rounded-full text-xs font-bold bg-slate-200 text-slate-600">✓ 已用完</span>;
    }
    if (b.status === 'discarded') {
      return <span className="px-2 py-0.5 rounded-full text-xs font-bold bg-rose-100 text-rose-700">🗑 已報廢</span>;
    }
    if (b.expiryStatus === 'expired') {
      return <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-rose-600 text-white">🚨 已過期 {Math.abs(b.daysLeft)} 天</span>;
    }
    if (b.expiryStatus === 'expiring_soon') {
      return (
        <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-amber-500 text-white">
          ⚠️ {b.daysLeft === 0 ? '今天到期' : `剩 ${b.daysLeft} 天到期`}
        </span>
      );
    }
    if (b.daysLeft !== null && b.daysLeft !== undefined) {
      return <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-emerald-100 text-emerald-800">✓ 剩 {b.daysLeft} 天</span>;
    }
    return <span className="px-2 py-0.5 rounded-full text-xs bg-slate-100 text-slate-600">未設效期</span>;
  };

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <div className="bg-gradient-to-r from-amber-900 via-orange-900 to-slate-900 rounded-2xl p-6 text-white shadow-md">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="space-y-1.5">
            <div className="inline-flex items-center gap-2 bg-amber-500/20 text-amber-200 border border-amber-400/30 px-3 py-1 rounded-full text-xs font-semibold">
              <ChefHat className="w-4 h-4" />
              廚房 & 酒吧備料管理（製作日期 ＋ 到期日 ＋ 備料貼紙 FS:p...）
            </div>
            <h2 className="text-xl font-bold tracking-tight">半成品、自製糖漿、鮮榨果汁與醃漬備料效期追蹤</h2>
            <p className="text-xs text-amber-100/90 max-w-2xl">
              每次備料完成直接記錄「製作日期」與「到期日」，可印出含效期的 QR 標籤或用手機 App 寫入重複用 NFC 貼紙（<code className="bg-black/30 px-1.5 py-0.5 rounded font-mono">FS:p1</code>），與所有裝置即時同步。
            </p>
          </div>
          <div className="bg-white/10 px-4 py-3 rounded-xl border border-white/20 text-xs space-y-1 shrink-0">
            <div>使用中備料：<strong className="font-mono text-amber-300">{batches.filter(b => b.status === 'active').length}</strong> 批</div>
            <div>過期 / 3 天內到期：<strong className="font-mono text-rose-300">{batches.filter(b => b.status === 'active' && (b.expiryStatus === 'expired' || b.expiryStatus === 'expiring_soon')).length}</strong> 批</div>
          </div>
        </div>
      </div>

      {/* Quick Create Prep Form */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="px-6 py-4 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
            <Plus className="w-5 h-5 text-amber-600" />
            新增備料紀錄（自動生成備料貼紙代碼 FS:p...）
          </h3>
          {templates.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              <span className="text-slate-500 flex items-center gap-1"><Sparkles className="w-3.5 h-3.5 text-amber-500" />常用範本快帶：</span>
              {templates.map((tpl) => (
                <span key={tpl.id} className="inline-flex items-center bg-amber-50 border border-amber-200 rounded-full overflow-hidden">
                  <button
                    type="button"
                    onClick={() => applyTemplate(tpl)}
                    className="px-2.5 py-1 text-amber-900 hover:bg-amber-100 font-semibold transition"
                  >
                    {tpl.name} (+{tpl.defaultShelfLifeDays}天)
                  </button>
                  <button
                    type="button"
                    onClick={() => onDeleteTemplate?.(tpl.id)}
                    className="px-1.5 py-1 text-amber-400 hover:text-rose-600 hover:bg-rose-50"
                    title="移除範本"
                  >
                    ×
                  </button>
                </span>
              ))}
            </div>
          )}
        </div>

        <form onSubmit={handleCreate} className="p-6 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="lg:col-span-2">
              <label className="block text-xs font-semibold text-slate-700 mb-1">備料名稱 *</label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="例：鮮榨黃檸檬汁、自製桂花糖漿、醃漬雞腿排"
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:ring-2 focus:ring-amber-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">存放分區</label>
              <select
                value={containerCode}
                onChange={(e) => setContainerCode(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
              >
                {categories.map((c) => (
                  <option key={c.code} value={c.code}>{c.code} - {c.name}</option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">數量</label>
                <input
                  type="number"
                  step="any"
                  min="0"
                  value={quantity}
                  onChange={(e) => setQuantity(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">單位</label>
                <input
                  type="text"
                  value={unit}
                  onChange={(e) => setUnit(e.target.value)}
                  placeholder="ml / 盒 / 瓶"
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                />
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 items-end">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1 flex items-center gap-1">
                <Calendar className="w-3.5 h-3.5 text-slate-400" />
                製作日期 *
              </label>
              <input
                type="date"
                required
                value={madeDate}
                onChange={(e) => setMadeDate(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg"
              />
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="text-xs font-semibold text-rose-700">到期日 *</label>
                <div className="flex gap-1">
                  {[1, 2, 3, 5, 7].map((d) => (
                    <button
                      key={d}
                      type="button"
                      onClick={() => handleQuickShelfDays(d)}
                      className="px-1.5 py-0.5 text-[10px] font-bold bg-amber-100 hover:bg-amber-200 text-amber-900 rounded"
                    >
                      +{d}天
                    </button>
                  ))}
                </div>
              </div>
              <input
                type="date"
                required
                value={expiryDate}
                onChange={(e) => setExpiryDate(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono border border-amber-300 bg-amber-50/40 rounded-lg"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">製作人員</label>
              <input
                type="text"
                value={maker}
                onChange={(e) => setMaker(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">備註（選填）</label>
              <input
                type="text"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="例：1號擠壓瓶、冷藏上層"
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100">
            <label className="inline-flex items-center gap-2 text-xs text-slate-600 cursor-pointer">
              <input
                type="checkbox"
                checked={saveAsTemplate}
                onChange={(e) => setSaveAsTemplate(e.target.checked)}
                className="rounded border-slate-300 text-amber-600 focus:ring-amber-500"
              />
              同時存為「常用備料範本」（記住保存天數與分區，下次一鍵帶入）
            </label>

            <button
              type="submit"
              disabled={submitting || !name.trim()}
              className="inline-flex items-center gap-1.5 px-5 py-2.5 bg-amber-600 hover:bg-amber-500 disabled:opacity-50 text-white text-xs font-bold rounded-xl shadow transition"
            >
              <Plus className="w-4 h-4" />
              {submitting ? '建立中...' : '建立備料並即時同步'}
            </button>
          </div>
        </form>
      </div>

      {/* Prep Batches List */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="p-5 border-b border-slate-200 flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center bg-slate-100 p-0.5 rounded-lg text-xs">
            <button
              onClick={() => setFilterStatus('active')}
              className={`px-3 py-1.5 rounded-md font-semibold transition ${filterStatus === 'active' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'}`}
            >
              使用中 ({batches.filter(b => b.status === 'active').length})
            </button>
            <button
              onClick={() => setFilterStatus('alert')}
              className={`px-3 py-1.5 rounded-md font-semibold transition flex items-center gap-1 ${filterStatus === 'alert' ? 'bg-white text-rose-700 shadow-sm' : 'text-slate-600'}`}
            >
              <AlertTriangle className="w-3.5 h-3.5 text-amber-600" />
              過期 / 3天內 ({batches.filter(b => b.status === 'active' && (b.expiryStatus === 'expired' || b.expiryStatus === 'expiring_soon')).length})
            </button>
            <button
              onClick={() => setFilterStatus('history')}
              className={`px-3 py-1.5 rounded-md font-semibold transition ${filterStatus === 'history' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'}`}
            >
              已用完 / 已報廢 ({batches.filter(b => b.status !== 'active').length})
            </button>
          </div>

          <select
            value={filterContainer}
            onChange={(e) => setFilterContainer(e.target.value)}
            className="px-3 py-1.5 text-xs font-semibold bg-slate-50 border border-slate-200 rounded-lg"
          >
            <option value="all">全部分區</option>
            {categories.map((c) => (
              <option key={c.code} value={c.code}>{c.code}: {c.name}</option>
            ))}
          </select>
        </div>

        <div className="divide-y divide-slate-100">
          {filteredBatches.length === 0 ? (
            <div className="p-10 text-center text-sm text-slate-400">
              <Clock className="w-8 h-8 mx-auto text-slate-300 mb-2" />
              目前沒有符合條件的備料批次
            </div>
          ) : (
            filteredBatches.map((b) => {
              const draftQty = qtyDrafts[b.prepId] ?? String(b.quantity);
              return (
                <div key={b.prepId} className={`p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4 ${
                  b.status === 'active' && b.expiryStatus === 'expired' ? 'bg-rose-50/50' : ''
                }`}>
                  <div className="space-y-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-mono text-xs font-bold bg-amber-100 text-amber-900 px-2 py-0.5 rounded border border-amber-200">
                        {b.tagPayload}
                      </span>
                      <span className="font-bold text-slate-900 text-base">{b.name}</span>
                      <span className="text-xs px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 font-medium">
                        {b.containerCode}: {b.containerName}
                      </span>
                      {renderExpiryBadge(b)}
                    </div>
                    <div className="text-xs text-slate-500 flex flex-wrap items-center gap-x-4 gap-y-1 font-mono">
                      <span>製作日：<strong className="text-slate-700">{b.madeDate}</strong></span>
                      <span>到期日：<strong className={b.expiryStatus === 'expired' ? 'text-rose-600' : 'text-amber-700'}>{b.expiryDate || '無'}</strong></span>
                      <span className="font-sans">製作人：{b.maker}</span>
                      {b.note && <span className="font-sans text-slate-400">備註：{b.note}</span>}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {b.status === 'active' && (
                      <>
                        <div className="inline-flex items-center gap-1 bg-slate-100 p-1 rounded-lg border border-slate-200">
                          <span className="text-[11px] text-slate-500 pl-1.5">剩餘</span>
                          <input
                            type="number"
                            min="0"
                            step="any"
                            value={draftQty}
                            onChange={(e) => setQtyDrafts(prev => ({ ...prev, [b.prepId]: e.target.value }))}
                            className="w-20 px-2 py-1 text-xs font-mono font-bold text-center bg-white border border-slate-200 rounded"
                          />
                          <span className="text-[11px] text-slate-600 pr-1">{b.unit}</span>
                          <button
                            type="button"
                            onClick={() => onUpdatePrep(b.prepId, { quantity: Number(draftQty) || 0, operator: '後台管理員' })}
                            className="px-2 py-1 bg-indigo-600 hover:bg-indigo-500 text-white rounded text-xs font-bold flex items-center gap-0.5"
                            title="更新剩餘量"
                          >
                            <Save className="w-3 h-3" /> 存
                          </button>
                        </div>

                        <button
                          type="button"
                          onClick={() => onUpdatePrep(b.prepId, { status: 'used_up', operator: '後台管理員' })}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-emerald-100 hover:bg-emerald-200 text-emerald-800 rounded-lg text-xs font-bold transition"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" /> 用完
                        </button>
                        <button
                          type="button"
                          onClick={() => onUpdatePrep(b.prepId, { status: 'discarded', operator: '後台管理員' })}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-rose-100 hover:bg-rose-200 text-rose-700 rounded-lg text-xs font-bold transition"
                        >
                          報廢
                        </button>
                      </>
                    )}

                    <button
                      type="button"
                      onClick={() => onOpenNfc({ type: 'prep', code: b.prepId, prep: b })}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg text-xs font-semibold transition"
                      title="檢視並列印備料 QR 貼紙（含製作日與到期日）"
                    >
                      <QrCode className="w-3.5 h-3.5" /> 標籤
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        if (window.confirm(`確定要刪除備料「${b.name} (${b.prepId})」紀錄嗎？`)) {
                          onDeletePrep(b.prepId);
                        }
                      }}
                      className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg"
                      title="刪除紀錄"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
