import React, { useEffect, useState, useCallback } from 'react';
import {
  fetchNfcQuery,
  fetchContainers,
  submitReceive,
  submitStocktake
} from '../services/api';
import {
  Nfc,
  Layers,
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  ClipboardCheck,
  PackagePlus,
  Send
} from 'lucide-react';

export default function NfcQuickView() {
  const [loading, setLoading] = useState(true);
  const [data, setData] = useState(null);
  const [categories, setCategories] = useState([]);
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [toastMessage, setToastMessage] = useState('');
  const [mode, setMode] = useState('stocktake'); // 'stocktake' | 'receive'
  const [drafts, setDrafts] = useState({});

  const searchParams = new URLSearchParams(window.location.search);
  const initialC = searchParams.get('c') || (!searchParams.get('i') ? 'c1' : null);
  const initialI = searchParams.get('i');

  const [activeC, setActiveC] = useState(initialC);
  const [activeI, setActiveI] = useState(initialI);

  const loadData = useCallback(async (cCode, iCode) => {
    try {
      setLoading(true);
      setError('');
      const [catList, res] = await Promise.all([
        fetchContainers().catch(() => []),
        fetchNfcQuery({ c: cCode, i: iCode })
      ]);
      setCategories(catList || []);
      setData(res);
    } catch (err) {
      setError(err.message || '讀取容器資料失敗');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData(activeC, activeI);
  }, [activeC, activeI, loadData]);

  const handleSwitchContainer = (code) => {
    setActiveI(null);
    setActiveC(code);
    setDrafts({});
    window.history.replaceState(null, '', `/q?c=${code}`);
  };

  const handleSwitchMode = (nextMode) => {
    setMode(nextMode);
    setDrafts({});
  };

  const handleSubmit = async () => {
    if (!data || data.type !== 'category') return;
    const containerCode = data.category.code || data.category.id;
    const list = data.items || [];

    setSubmitting(true);
    try {
      if (mode === 'stocktake') {
        const itemsPayload = list
          .filter((it) => drafts[it.id] !== undefined && drafts[it.id] !== '' && !isNaN(Number(drafts[it.id])))
          .map((it) => ({
            id: it.id,
            remainingStock: Math.max(0, Number(drafts[it.id]))
          }));
        const res = await submitStocktake({
          containerCode,
          operator: '現場盤點 (/q 網頁)',
          items: itemsPayload
        });
        setToastMessage(res.message || '每日盤點已送出並同步後台！');
      } else {
        const itemsPayload = list
          .filter((it) => Number(drafts[it.id]) > 0)
          .map((it) => ({
            id: it.id,
            addAmount: Number(drafts[it.id])
          }));
        if (itemsPayload.length === 0) {
          alert('請至少輸入一項大於 0 的進貨數量');
          setSubmitting(false);
          return;
        }
        const res = await submitReceive({
          containerCode,
          operator: '進貨人員 (/q 網頁)',
          items: itemsPayload
        });
        setToastMessage(res.message || '進貨入庫已送出並同步後台！');
      }
      setDrafts({});
      await loadData(activeC, activeI);
      setTimeout(() => setToastMessage(''), 3000);
    } catch (err) {
      alert(`送出失敗：${err.message}`);
    } finally {
      setSubmitting(false);
    }
  };

  const categoryItems = (data && data.type === 'category') ? (data.items || []) : [];

  return (
    <div className="min-h-screen bg-slate-100 flex flex-col justify-between">
      {toastMessage && (
        <div className="fixed top-4 left-1/2 -translate-x-1/2 z-50 bg-slate-900 text-white px-4 py-2.5 rounded-xl shadow-xl text-xs sm:text-sm font-medium flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          <span>{toastMessage}</span>
        </div>
      )}

      {/* Header */}
      <header className="bg-slate-900 text-white px-4 py-3 shadow">
        <div className="max-w-lg mx-auto flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="p-1.5 bg-purple-600 rounded-lg">
              <Nfc className="w-4 h-4 text-white" />
            </div>
            <div>
              <h1 className="font-bold text-sm tracking-tight">FOODSYNC 手機行動作業 (/q)</h1>
              <p className="text-[10px] text-slate-400">免裝 App 網頁版備援 · 即時同步 Web 後台</p>
            </div>
          </div>
          <a
            href="/"
            className="inline-flex items-center gap-1 text-xs text-purple-300 hover:text-white transition bg-slate-800 px-2.5 py-1 rounded-lg"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            後台
          </a>
        </div>
      </header>

      {/* Container Switcher */}
      {categories.length > 0 && (
        <div className="bg-white border-b border-slate-200 px-4 py-2">
          <div className="max-w-lg mx-auto flex items-center gap-1.5 overflow-x-auto">
            {categories.map((cat) => (
              <button
                key={cat.code}
                onClick={() => handleSwitchContainer(cat.code)}
                className={`px-2.5 py-1 rounded-lg text-xs font-semibold whitespace-nowrap transition ${
                  activeC === cat.code && !activeI
                    ? 'bg-purple-600 text-white shadow-sm'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }`}
              >
                {cat.code}: {cat.name}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Main */}
      <main className="max-w-lg mx-auto w-full p-4 flex-1">
        {loading ? (
          <div className="bg-white rounded-2xl p-8 text-center shadow-sm border border-slate-200 mt-6">
            <div className="animate-spin w-8 h-8 border-4 border-purple-500 border-t-transparent rounded-full mx-auto mb-3"></div>
            <p className="text-sm text-slate-600 font-medium">正在載入容器食材清單...</p>
          </div>
        ) : error ? (
          <div className="bg-white rounded-2xl p-6 text-center shadow-sm border border-rose-200 mt-6">
            <div className="inline-flex p-3 bg-rose-50 text-rose-500 rounded-full mb-3">
              <AlertTriangle className="w-8 h-8" />
            </div>
            <h3 className="font-bold text-slate-800 text-base mb-1">查無此容器代碼</h3>
            <p className="text-xs text-slate-500 mb-4">{error}</p>
            <a href="/" className="inline-flex items-center gap-1.5 px-4 py-2 bg-slate-900 text-white text-xs font-semibold rounded-xl">
              返回後台管理系統
            </a>
          </div>
        ) : data && data.type === 'category' ? (
          <div className="bg-white rounded-2xl shadow-md border border-slate-200 overflow-hidden space-y-4">
            <div className="p-4 bg-gradient-to-br from-purple-50 to-indigo-50 border-b border-purple-100 space-y-3">
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-1 font-mono font-bold text-xs bg-purple-600 text-white px-2.5 py-0.5 rounded-full">
                  <Layers className="w-3 h-3" />
                  FS:{data.category.code}
                </span>
                <span className="text-xs font-semibold text-purple-800">
                  {data.category.checkedToday ? '✅ 今日已盤點' : '⏳ 今日待盤點'}
                </span>
              </div>
              <div>
                <h2 className="text-xl font-bold text-slate-900">{data.category.name}</h2>
                <p className="text-xs text-slate-600 mt-0.5">{data.category.desc}</p>
              </div>

              {/* Mode toggle */}
              <div className="grid grid-cols-2 gap-1.5 p-1 bg-white rounded-xl border border-purple-200 text-xs font-bold">
                <button
                  type="button"
                  onClick={() => handleSwitchMode('stocktake')}
                  className={`py-2 rounded-lg flex items-center justify-center gap-1 transition ${
                    mode === 'stocktake' ? 'bg-indigo-600 text-white shadow' : 'text-slate-600'
                  }`}
                >
                  <ClipboardCheck className="w-4 h-4" />
                  每日盤點 (=剩餘)
                </button>
                <button
                  type="button"
                  onClick={() => handleSwitchMode('receive')}
                  className={`py-2 rounded-lg flex items-center justify-center gap-1 transition ${
                    mode === 'receive' ? 'bg-emerald-600 text-white shadow' : 'text-slate-600'
                  }`}
                >
                  <PackagePlus className="w-4 h-4" />
                  進貨入庫 (+進貨)
                </button>
              </div>
            </div>

            {/* Items */}
            <div className="px-4 divide-y divide-slate-100">
              {categoryItems.length === 0 ? (
                <div className="py-10 text-center text-xs text-slate-400">
                  此容器區域目前尚無食材品項
                </div>
              ) : (
                categoryItems.map((item) => {
                  const isLow = item.stockStatus !== '充足';
                  const val = drafts[item.id] ?? '';
                  return (
                    <div key={item.id} className="py-3.5 flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono text-[11px] font-bold bg-slate-100 text-slate-700 px-1.5 py-0.5 rounded">
                            {item.id}
                          </span>
                          <span className="text-sm font-bold text-slate-900 truncate">{item.name}</span>
                        </div>
                        <div className="text-xs text-slate-500 mt-0.5">
                          帳面 <strong className="font-mono text-slate-800">{item.stock}</strong> {item.unit}
                          <span className="mx-1">/</span>
                          水位 {item.safeStock}
                          {isLow && <span className="ml-1.5 text-rose-600 font-bold">({item.stockStatus})</span>}
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        {mode === 'stocktake' ? (
                          <>
                            <input
                              type="number"
                              min="0"
                              step="any"
                              placeholder={String(item.stock)}
                              value={val}
                              onChange={(e) => setDrafts(prev => ({ ...prev, [item.id]: e.target.value }))}
                              className="w-20 px-2 py-1.5 text-sm font-mono font-bold text-center border border-indigo-300 rounded-lg"
                            />
                            <button
                              type="button"
                              onClick={() => setDrafts(prev => ({ ...prev, [item.id]: '0' }))}
                              className="px-2 py-1.5 text-[11px] font-bold bg-rose-50 text-rose-700 border border-rose-200 rounded-lg"
                            >
                              見底
                            </button>
                          </>
                        ) : (
                          <>
                            <span className="text-xs font-bold text-emerald-600">+</span>
                            <input
                              type="number"
                              min="0"
                              step="any"
                              placeholder="0"
                              value={val}
                              onChange={(e) => setDrafts(prev => ({ ...prev, [item.id]: e.target.value }))}
                              className="w-20 px-2 py-1.5 text-sm font-mono font-bold text-center border border-emerald-300 rounded-lg"
                            />
                            <span className="text-xs text-slate-500">{item.unit}</span>
                          </>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            <div className="p-4 bg-slate-50 border-t border-slate-100">
              <button
                type="button"
                disabled={submitting}
                onClick={handleSubmit}
                className={`w-full py-3 rounded-xl text-sm font-bold text-white shadow-md flex items-center justify-center gap-2 transition disabled:opacity-50 ${
                  mode === 'stocktake' ? 'bg-indigo-600 hover:bg-indigo-500' : 'bg-emerald-600 hover:bg-emerald-500'
                }`}
              >
                <Send className="w-4 h-4" />
                {submitting
                  ? '同步中...'
                  : mode === 'stocktake'
                  ? '送出今日盤點結果'
                  : '確認進貨入庫'}
              </button>
            </div>
          </div>
        ) : null}
      </main>

      <footer className="p-4 text-center text-xs text-slate-400 border-t border-slate-200 bg-white">
        FOODSYNC 餐飲業庫存管理系統 &copy; 2026
      </footer>
    </div>
  );
}
