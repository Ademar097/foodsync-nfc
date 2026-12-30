import React, { useState, useEffect } from 'react';
import QRCode from 'qrcode';
import {
  Nfc,
  Copy,
  Check,
  ExternalLink,
  QrCode,
  Layers,
  Plus,
  Edit3,
  Trash2,
  Save,
  X,
  ClipboardCheck,
  PackagePlus,
  Send,
  Printer,
  CheckCircle2,
  Clock,
  Scale,
  Calendar,
  ChevronDown,
  ChevronUp
} from 'lucide-react';

const COLOR_OPTIONS = [
  { id: 'rose', label: '紅', badge: 'bg-rose-100 text-rose-800 border-rose-200' },
  { id: 'emerald', label: '綠', badge: 'bg-emerald-100 text-emerald-800 border-emerald-200' },
  { id: 'amber', label: '橘', badge: 'bg-amber-100 text-amber-800 border-amber-200' },
  { id: 'blue', label: '藍', badge: 'bg-blue-100 text-blue-800 border-blue-200' },
  { id: 'purple', label: '紫', badge: 'bg-purple-100 text-purple-800 border-purple-200' },
  { id: 'slate', label: '灰', badge: 'bg-slate-200 text-slate-800 border-slate-300' }
];

function getColorBadgeClass(color) {
  return COLOR_OPTIONS.find(c => c.id === color)?.badge || COLOR_OPTIONS[4].badge;
}

function addDaysFromToday(days) {
  const now = new Date();
  now.setDate(now.getDate() + days);
  return now.toISOString().slice(0, 10);
}

function calcWeightPreview(grossRaw, tare, fullGross, volMl) {
  const g = Number(grossRaw);
  if (grossRaw === '' || isNaN(g) || g < 0 || !tare || fullGross <= tare) return null;
  const fullNet = fullGross - tare;
  const net = Math.max(0, Math.round((g - tare) * 100) / 100);
  const ratio = Math.min(1, Math.max(0, net / fullNet));
  const ml = volMl > 0 ? Math.round(volMl * ratio) : Math.round(net);
  return { net, ml, pct: Math.round(ratio * 100), belowTare: g < tare };
}

export default function NfcHub({
  categories = [],
  items = [],
  tagPoolData = { total: 0, boundCount: 0, unboundCount: 0, tags: [] },
  onOpenNfc,
  onCreateCategory,
  onUpdateCategory,
  onToggleContainerMode,
  onDeleteCategory,
  onSubmitReceive,
  onSubmitStocktake,
  onWeighUnit,
  onUpdateUnitStatus,
  onGenerateTags,
  onUnbindTag
}) {
  const [tagGenCount, setTagGenCount] = useState(20);
  const [tagFilter, setTagFilter] = useState('all'); // 'all' | 'unbound' | 'bound'
  const [generatingTags, setGeneratingTags] = useState(false);
  const [copiedCode, setCopiedCode] = useState('');
  const [newCatCode, setNewCatCode] = useState('');
  const [newCatName, setNewCatName] = useState('');
  const [newCatDesc, setNewCatDesc] = useState('');
  const [newCatColor, setNewCatColor] = useState('emerald');
  const [newCatDetailMode, setNewCatDetailMode] = useState(false);
  const [addingCat, setAddingCat] = useState(false);

  const [editingCode, setEditingCode] = useState(null);
  const [editName, setEditName] = useState('');
  const [editDesc, setEditDesc] = useState('');
  const [editColor, setEditColor] = useState('emerald');

  // Simulator states
  const [simMode, setSimMode] = useState('stocktake'); // 'stocktake' | 'receive'
  const [selectedContainerCode, setSelectedContainerCode] = useState(categories.find(c => c.code === 'c5')?.code || categories[0]?.code || 'c1');
  const [stocktakeDrafts, setStocktakeDrafts] = useState({});
  const [weighDrafts, setWeighDrafts] = useState({}); // { [unitId]: string }
  const [receiveDrafts, setReceiveDrafts] = useState({}); // { [itemId]: { qty, expiryDate, splitToUnits } }
  const [receiveDetailToggle, setReceiveDetailToggle] = useState(true);
  const [lastCreatedUnits, setLastCreatedUnits] = useState([]);
  const [simOperator, setSimOperator] = useState('');
  const [simNote, setSimNote] = useState('');
  const [submittingSim, setSubmittingSim] = useState(false);

  // 樣式 1 收合與篩選狀態（預設全部收合，品項再多也不卡！）
  const [detailFilter, setDetailFilter] = useState('all'); // 'all' | 'opened' | 'untagged'
  const [expandedDetailItems, setExpandedDetailItems] = useState({}); // { [itemId]: true }
  const [expandedSealedGroups, setExpandedSealedGroups] = useState({}); // { [itemId]: true }

  const toggleDetailItem = (itemId) => {
    setExpandedDetailItems(prev => ({ ...prev, [itemId]: !prev[itemId] }));
  };
  const toggleSealedGroup = (itemId) => {
    setExpandedSealedGroups(prev => ({ ...prev, [itemId]: !prev[itemId] }));
  };

  const selectedContainer = categories.find(c => c.code === selectedContainerCode) || categories[0];

  useEffect(() => {
    if (categories.length > 0 && !categories.some(c => c.code === selectedContainerCode)) {
      setSelectedContainerCode(categories[0].code);
    }
  }, [categories, selectedContainerCode]);

  const handleSwitchContainer = (code) => {
    setSelectedContainerCode(code);
    const target = categories.find(c => c.code === code);
    if (target) setReceiveDetailToggle(Boolean(target.receiveDetailMode));
    setStocktakeDrafts({});
    setWeighDrafts({});
    setReceiveDrafts({});
    setLastCreatedUnits([]);
    setSimNote('');
  };

  const handleCopyPayload = (text, code) => {
    navigator.clipboard.writeText(text);
    setCopiedCode(code);
    setTimeout(() => setCopiedCode(''), 2000);
  };

  const handleAddContainer = async (e) => {
    e.preventDefault();
    if (!newCatName.trim() || !onCreateCategory) return;
    setAddingCat(true);
    try {
      const ok = await onCreateCategory({
        code: newCatCode.trim() || undefined,
        name: newCatName.trim(),
        desc: newCatDesc.trim(),
        color: newCatColor,
        detailMode: newCatDetailMode,
        receiveDetailMode: newCatDetailMode
      });
      if (ok !== false) {
        setNewCatCode('');
        setNewCatName('');
        setNewCatDesc('');
        setNewCatColor('emerald');
        setNewCatDetailMode(false);
      }
    } finally {
      setAddingCat(false);
    }
  };

  const startEditing = (cat) => {
    setEditingCode(cat.code);
    setEditName(cat.name || '');
    setEditDesc(cat.desc || '');
    setEditColor(cat.color || 'emerald');
  };

  const saveEditing = async (code) => {
    if (!editName.trim() || !onUpdateCategory) return;
    await onUpdateCategory(code, { name: editName.trim(), desc: editDesc.trim(), color: editColor });
    setEditingCode(null);
  };

  // 列印任意一批貼紙（分區 FS:c1 或 單瓶 FS:u1）
  const printStickerSheet = async (title, entries) => {
    if (!entries.length) return;
    try {
      const rendered = await Promise.all(
        entries.map(async (e) => ({
          ...e,
          qrImg: await QRCode.toDataURL(e.payload, { width: 220, margin: 1, color: { dark: '#0f172a', light: '#ffffff' } })
        }))
      );
      const printWin = window.open('', '_blank', 'width=900,height=700');
      if (!printWin) {
        alert('請允許彈出視窗以開啟貼紙列印預覽');
        return;
      }
      const cardsHtml = rendered.map(s => `
        <div class="card">
          <div class="badge">${s.payload}</div>
          <img src="${s.qrImg}" alt="${s.payload}" />
          <div class="name">${s.name}</div>
          <div class="desc">${s.sub || ''}</div>
        </div>`).join('');

      printWin.document.write(`<!doctype html><html lang="zh-TW"><head><meta charset="UTF-8" /><title>${title}</title>
        <style>
          body { font-family: system-ui, sans-serif; padding: 20px; color: #0f172a; }
          .bar { display: flex; justify-content: space-between; align-items: center; margin-bottom: 16px; border-bottom: 1px solid #e2e8f0; padding-bottom: 10px; }
          .btn { background: #0f172a; color: #fff; border: none; padding: 8px 16px; border-radius: 8px; cursor: pointer; font-weight: bold; }
          .grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 14px; }
          .card { border: 2px dashed #94a3b8; border-radius: 12px; padding: 14px; text-align: center; break-inside: avoid; }
          .badge { display: inline-block; font-family: monospace; font-size: 14px; font-weight: 800; background: #f1f5f9; border: 1px solid #cbd5e1; padding: 2px 10px; border-radius: 999px; margin-bottom: 8px; }
          img { width: 140px; height: 140px; display: block; margin: 0 auto 8px; }
          .name { font-size: 15px; font-weight: 800; margin-bottom: 3px; }
          .desc { font-size: 11px; color: #475569; }
          @media print { .bar { display: none; } body { padding: 0; } }
        </style></head><body>
        <div class="bar"><strong>${title}</strong><button class="btn" onclick="window.print()">列印貼紙</button></div>
        <div class="grid">${cardsHtml}</div>
        </body></html>`);
      printWin.document.close();
    } catch (err) {
      console.error(err);
    }
  };

  const handlePrintAllContainerStickers = () => {
    printStickerSheet(
      'FOODSYNC 固定分區永久貼紙 (FS:c...)',
      categories.map(c => ({ payload: `FS:${c.code}`, name: c.name, sub: c.desc || '固定分區永久貼紙' }))
    );
  };

  const handleGenerateAndPrintBlankTags = async () => {
    if (!onGenerateTags) return;
    setGeneratingTags(true);
    try {
      const created = await onGenerateTags({ count: Number(tagGenCount) || 20, prefix: 'T' });
      if (created && created.length > 0) {
        printStickerSheet(
          `FOODSYNC 預製空白 QR 貼紙卷（${created[0].tagCode} ~ ${created[created.length - 1].tagCode}｜隨貼隨掃即綁定）`,
          created.map(t => ({ payload: t.tagPayload, name: t.tagCode, sub: '預製空白貼紙（手機掃碼綁定）' }))
        );
      }
    } finally {
      setGeneratingTags(false);
    }
  };

  const handlePrintUnboundPoolTags = () => {
    const unbound = (tagPoolData.tags || []).filter(t => t.status === 'unbound');
    if (unbound.length === 0) {
      alert('目前沒有未綁定的空白貼紙，請先點「批量生成」產生新的一批！');
      return;
    }
    printStickerSheet(
      `FOODSYNC 預製空白 QR 貼紙（共 ${unbound.length} 張未綁定）`,
      unbound.map(t => ({ payload: t.tagPayload, name: t.tagCode, sub: '隨貼隨掃 · 手機 App 即時綁定' }))
    );
  };

  const filteredPoolTags = (tagPoolData.tags || []).filter(t => {
    if (tagFilter === 'all') return true;
    return t.status === tagFilter;
  });

  const handleSubmitSimStocktake = async () => {
    if (!onSubmitStocktake) return;
    const containerItems = items.filter((i) => i.containerCode === selectedContainerCode);
    const payloadItems = containerItems
      .filter((it) => stocktakeDrafts[it.id] !== undefined && stocktakeDrafts[it.id] !== '' && !isNaN(Number(stocktakeDrafts[it.id])))
      .map((it) => ({ id: it.id, remainingStock: Math.max(0, Number(stocktakeDrafts[it.id])) }));

    setSubmittingSim(true);
    try {
      const res = await onSubmitStocktake({
        containerCode: selectedContainerCode,
        operator: simOperator.trim() || 'Web 盤點員',
        note: simNote.trim(),
        items: payloadItems
      });
      if (res) {
        setStocktakeDrafts({});
        setSimNote('');
      }
    } finally {
      setSubmittingSim(false);
    }
  };

  const handleSubmitSimWeigh = async (unitObj) => {
    const raw = weighDrafts[unitObj.unitId];
    if (raw === undefined || raw === '' || isNaN(Number(raw))) {
      alert('請輸入電子秤顯示的毛重 (g)');
      return;
    }
    const res = await onWeighUnit?.(unitObj.unitId, {
      grossWeightG: Number(raw),
      operator: simOperator.trim() || '吧台盤點員 (Web)',
      note: simNote.trim()
    });
    if (res) {
      setWeighDrafts(prev => {
        const next = { ...prev };
        delete next[unitObj.unitId];
        return next;
      });
    }
  };

  const handleSubmitSimReceive = async () => {
    if (!onSubmitReceive) return;
    const containerItems = items.filter((i) => i.containerCode === selectedContainerCode);
    const payloadItems = containerItems
      .filter((it) => Number(receiveDrafts[it.id]?.qty) > 0)
      .map((it) => {
        const d = receiveDrafts[it.id];
        return {
          id: it.id,
          addAmount: Number(d.qty),
          expiryDate: receiveDetailToggle ? (d.expiryDate || '') : '',
          splitToUnits: receiveDetailToggle
            ? (d.splitToUnits !== undefined ? Boolean(d.splitToUnits) : it.trackMode === 'unit_bottle')
            : it.trackMode === 'unit_bottle'
        };
      });

    if (payloadItems.length === 0) {
      alert('請至少為一項物料輸入大於 0 的進貨數量');
      return;
    }

    setSubmittingSim(true);
    try {
      const res = await onSubmitReceive({
        containerCode: selectedContainerCode,
        detailMode: receiveDetailToggle,
        operator: simOperator.trim() || '進貨人員 (Web)',
        note: simNote.trim(),
        items: payloadItems
      });
      if (res) {
        setReceiveDrafts({});
        setSimNote('');
        setLastCreatedUnits(res.createdUnits || []);
      }
    } finally {
      setSubmittingSim(false);
    }
  };

  const selectedContainerItems = items
    .filter((i) => i.containerCode === selectedContainerCode)
    .sort((a, b) => {
      if (simMode === 'receive') {
        const pri = { '已見底': 0, '需叫貨': 1, '充足': 2 };
        const diff = (pri[a.stockStatus] ?? 2) - (pri[b.stockStatus] ?? 2);
        if (diff !== 0) return diff;
      }
      return a.id.localeCompare(b.id);
    });

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="bg-gradient-to-r from-indigo-950 via-purple-900 to-slate-900 rounded-2xl p-6 text-white shadow-md">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="space-y-2">
            <div className="inline-flex items-center gap-2 bg-purple-800/80 text-purple-200 px-3 py-1 rounded-full text-xs font-semibold">
              <Nfc className="w-4 h-4 text-purple-300" />
              分區細項模式開關 ＋ 一次性永久貼紙中心
            </div>
            <h2 className="text-xl md:text-2xl font-bold tracking-tight">
              每個分區皆可獨立開關「細項模式」（例：酒吧台逐瓶貼標＋量秤扣瓶重）
            </h2>
            <p className="text-xs md:text-sm text-purple-200 max-w-2xl leading-relaxed">
              一般乾貨／包材關閉細項即可快速盤整區總量；「酒吧台 (`c5`)」等高單價區域開啟細項模式，即可針對每一瓶貼上 <code className="bg-purple-800 px-1.5 py-0.5 rounded font-mono">FS:u1</code> 並放上電子秤自動扣空瓶重！
            </p>
          </div>
          <button
            onClick={handlePrintAllContainerStickers}
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-white text-slate-900 hover:bg-purple-50 rounded-xl text-xs font-bold shadow-md transition shrink-0"
          >
            <Printer className="w-4 h-4 text-purple-700" />
            一鍵列印全部分區 QR 貼紙 ({categories.length})
          </button>
        </div>
      </div>

      {/* Section 0: 預製空白 QR 貼紙池（免邊用邊印，事前印好放現場，手機即掃即綁） */}
      <div className="bg-white rounded-xl border-2 border-purple-200 shadow-sm overflow-hidden">
        <div className="px-6 py-4 bg-gradient-to-r from-purple-50 via-white to-indigo-50 border-b border-purple-200 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <QrCode className="w-5 h-5 text-purple-600" />
              預製空白 QR / NFC 貼紙池（嚴格 1 對 1 單次綁定 · 絕不混綁）
            </h3>
            <p className="text-xs text-slate-600 mt-0.5">
              每張貼紙（預製 QR <code className="font-mono bg-purple-100 text-purple-800 px-1 rounded">FS:T001</code> 或 NFC 晶片 <code className="font-mono bg-indigo-100 text-indigo-800 px-1 rounded">UID-...</code>）與每個分區／單瓶／備料皆<strong>只能綁定一次</strong>，徹底避免分區和細項一起綁定；空瓶核銷／備料用完後自動解綁歸還，或可於下方手動解綁。
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <select
              value={tagGenCount}
              onChange={(e) => setTagGenCount(Number(e.target.value))}
              className="px-2.5 py-1.5 text-xs font-bold bg-white border border-purple-300 rounded-lg"
            >
              <option value={20}>生成 20 張</option>
              <option value={30}>生成 30 張</option>
              <option value={60}>生成 60 張</option>
              <option value={100}>生成 100 張</option>
            </select>
            <button
              type="button"
              disabled={generatingTags}
              onClick={handleGenerateAndPrintBlankTags}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 bg-purple-600 hover:bg-purple-500 disabled:opacity-50 text-white rounded-lg text-xs font-bold shadow-sm transition"
            >
              <Plus className="w-3.5 h-3.5" />
              {generatingTags ? '生成中...' : '生成並列印新一批'}
            </button>
            <button
              type="button"
              onClick={handlePrintUnboundPoolTags}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-slate-900 hover:bg-slate-800 text-white rounded-lg text-xs font-bold shadow-sm transition"
            >
              <Printer className="w-3.5 h-3.5" />
              列印未綁定 ({tagPoolData.unboundCount})
            </button>
          </div>
        </div>

        <div className="p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center bg-slate-100 p-0.5 rounded-lg text-xs">
              <button onClick={() => setTagFilter('all')} className={`px-3 py-1 rounded-md font-semibold ${tagFilter === 'all' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'}`}>
                全部 ({tagPoolData.total})
              </button>
              <button onClick={() => setTagFilter('bound')} className={`px-3 py-1 rounded-md font-semibold ${tagFilter === 'bound' ? 'bg-white text-purple-700 shadow-sm' : 'text-slate-600'}`}>
                已綁定 ({tagPoolData.boundCount})
              </button>
              <button onClick={() => setTagFilter('unbound')} className={`px-3 py-1 rounded-md font-semibold ${tagFilter === 'unbound' ? 'bg-white text-emerald-700 shadow-sm' : 'text-slate-600'}`}>
                空白可用 ({tagPoolData.unboundCount})
              </button>
            </div>
            <span className="text-[11px] text-slate-500">
              💡 點任一張空白貼紙（如 <code className="font-mono">T001</code>）即可在螢幕上顯示 QR Code，直接拿手機 App 掃描測試「即掃即綁」！
            </span>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-2.5 max-h-72 overflow-y-auto pr-1">
            {filteredPoolTags.map((t) => {
              const isBound = t.status === 'bound';
              const isNfc = t.tagKind === 'nfc' || /^UID-/i.test(t.tagCode);
              return (
                <div
                  key={t.tagCode}
                  className={`p-2.5 rounded-xl border text-xs flex flex-col justify-between gap-1.5 transition ${
                    isBound ? 'bg-purple-50/70 border-purple-300' : 'bg-slate-50 border-slate-200 hover:border-emerald-300'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className={`font-mono font-extrabold truncate ${isBound ? 'text-purple-900' : 'text-slate-700'}`} title={t.tagCode}>
                      {isNfc ? '📡 ' : ''}{t.tagCode}
                    </span>
                    <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded-full shrink-0 ${
                      isBound ? 'bg-purple-600 text-white' : 'bg-emerald-100 text-emerald-800'
                    }`}>
                      {isBound ? (t.targetType === 'unit' ? '🔒酒瓶' : t.targetType === 'prep' ? '🔒備料' : '🔒分區') : '空白'}
                    </span>
                  </div>

                  <div className="text-[11px] text-slate-600 truncate" title={t.targetLabel || '尚未綁定'}>
                    {isBound ? (t.targetLabel || t.targetId) : '尚未綁定（可掃）'}
                  </div>

                  <div className="flex items-center justify-between gap-1 pt-1 border-t border-slate-200/70">
                    {isNfc ? (
                      <span className="text-[10px] font-semibold text-indigo-700">NFC 晶片鎖定</span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => onOpenNfc({ type: 'pool', code: t.tagCode, poolTag: t })}
                        className="inline-flex items-center gap-0.5 text-[11px] font-bold text-indigo-700 hover:underline"
                      >
                        <QrCode className="w-3 h-3" /> 看 QR
                      </button>
                    )}
                    {isBound && (
                      <button
                        type="button"
                        onClick={() => onUnbindTag?.(t.tagCode)}
                        className="text-[11px] font-bold text-rose-600 hover:underline"
                      >
                        解綁
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Section 1: Containers CRUD + Live Detail Mode Switches */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="px-6 py-4 bg-slate-50 border-b border-slate-200 flex flex-col xl:flex-row xl:items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Layers className="w-5 h-5 text-purple-600" />
            <div>
              <h3 className="text-base font-bold text-slate-900">固定分區管理與「細項模式」開關</h3>
              <p className="text-xs text-slate-500">切換開關會透過 SSE 即時同步給所有連線中的手機 App</p>
            </div>
          </div>

          <form onSubmit={handleAddContainer} className="flex flex-wrap items-center gap-2">
            <input type="text" value={newCatCode} onChange={(e) => setNewCatCode(e.target.value)} placeholder="代碼 (例: c6)" className="w-28 px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-200 rounded-lg" />
            <input type="text" value={newCatName} onChange={(e) => setNewCatName(e.target.value)} placeholder="分區名稱 (例: 二號吧台)" className="px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg" />
            <input type="text" value={newCatDesc} onChange={(e) => setNewCatDesc(e.target.value)} placeholder="說明 (選填)" className="px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg" />
            <select value={newCatColor} onChange={(e) => setNewCatColor(e.target.value)} className="px-2 py-1.5 text-xs bg-white border border-slate-200 rounded-lg">
              {COLOR_OPTIONS.map((c) => <option key={c.id} value={c.id}>色：{c.label}</option>)}
            </select>
            <label className="inline-flex items-center gap-1 text-xs font-semibold text-purple-800 bg-purple-50 border border-purple-200 px-2.5 py-1.5 rounded-lg cursor-pointer">
              <input type="checkbox" checked={newCatDetailMode} onChange={(e) => setNewCatDetailMode(e.target.checked)} className="rounded text-purple-600" />
              開啟細項
            </label>
            <button type="submit" disabled={addingCat || !newCatName.trim()} className="inline-flex items-center gap-1 px-3 py-1.5 bg-purple-600 hover:bg-purple-500 disabled:opacity-50 text-white rounded-lg text-xs font-semibold shadow-sm">
              <Plus className="w-3.5 h-3.5" /> 新增分區
            </button>
          </form>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 p-6">
          {categories.map((cat) => {
            const code = cat.code;
            const tagPayload = `FS:${code}`;
            const isCopied = copiedCode === code;
            const catItems = items.filter((i) => i.containerCode === code);
            const isEditing = editingCode === code;

            return (
              <div key={code} className={`p-4 rounded-xl border transition space-y-3 ${
                cat.detailMode ? 'border-purple-300 bg-purple-50/20' : 'border-slate-200 bg-slate-50/60'
              }`}>
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className={`font-mono font-bold text-xs px-2.5 py-1 rounded-md border ${getColorBadgeClass(cat.color)}`}>{tagPayload}</span>
                    {!isEditing ? (
                      <>
                        <h4 className="font-bold text-slate-900 text-sm">{cat.name}</h4>
                        <span className="text-xs text-slate-600 bg-white border border-slate-200 px-2 py-0.5 rounded-full">{catItems.length} 品項</span>
                        {cat.checkedToday ? (
                          <span className="inline-flex items-center gap-0.5 text-[11px] font-bold text-emerald-700 bg-emerald-100 px-2 py-0.5 rounded-full"><CheckCircle2 className="w-3 h-3" /> 已盤</span>
                        ) : (
                          <span className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-amber-700 bg-amber-100 px-2 py-0.5 rounded-full"><Clock className="w-3 h-3" /> 待盤</span>
                        )}
                      </>
                    ) : (
                      <div className="flex flex-wrap items-center gap-1.5">
                        <input type="text" value={editName} onChange={(e) => setEditName(e.target.value)} className="px-2 py-1 text-xs font-bold border border-purple-300 rounded bg-white" />
                        <input type="text" value={editDesc} onChange={(e) => setEditDesc(e.target.value)} className="px-2 py-1 text-xs border border-purple-300 rounded bg-white" />
                        <select value={editColor} onChange={(e) => setEditColor(e.target.value)} className="px-2 py-1 text-xs border border-purple-300 rounded bg-white">
                          {COLOR_OPTIONS.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
                        </select>
                      </div>
                    )}
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    {isEditing ? (
                      <>
                        <button onClick={() => saveEditing(code)} className="p-1.5 bg-emerald-600 text-white rounded-lg"><Save className="w-3.5 h-3.5" /></button>
                        <button onClick={() => setEditingCode(null)} className="p-1.5 bg-slate-200 text-slate-600 rounded-lg"><X className="w-3.5 h-3.5" /></button>
                      </>
                    ) : (
                      <>
                        <button onClick={() => startEditing(cat)} className="p-1.5 text-slate-500 hover:text-purple-600 hover:bg-purple-50 rounded-lg"><Edit3 className="w-3.5 h-3.5" /></button>
                        {onDeleteCategory && <button onClick={() => onDeleteCategory(cat)} className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg"><Trash2 className="w-3.5 h-3.5" /></button>}
                      </>
                    )}
                  </div>
                </div>

                {!isEditing && cat.desc && <p className="text-xs text-slate-500">{cat.desc}</p>}

                {!isEditing && cat.boundTagCode && (
                  <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-indigo-50 border border-indigo-200 text-[11px]">
                    <span className="font-mono font-bold text-indigo-900 truncate">
                      🔒 已綁實體貼紙：{cat.boundTagCode}（單次鎖定）
                    </span>
                    <button
                      type="button"
                      onClick={() => onUnbindTag?.(cat.boundTagCode)}
                      className="font-bold text-rose-600 hover:underline shrink-0"
                    >
                      解綁
                    </button>
                  </div>
                )}

                {/* 兩個細項模式即時開關 */}
                <div className="grid grid-cols-2 gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => onToggleContainerMode?.(code, { detailMode: !cat.detailMode })}
                    className={`px-3 py-2 rounded-lg border text-xs font-bold flex items-center justify-between transition ${
                      cat.detailMode
                        ? 'bg-purple-600 text-white border-purple-700 shadow-sm'
                        : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    <span className="flex items-center gap-1"><Scale className="w-3.5 h-3.5" /> 盤點細項模式</span>
                    <span>{cat.detailMode ? 'ON' : 'OFF'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => onToggleContainerMode?.(code, { receiveDetailMode: !cat.receiveDetailMode })}
                    className={`px-3 py-2 rounded-lg border text-xs font-bold flex items-center justify-between transition ${
                      cat.receiveDetailMode
                        ? 'bg-emerald-600 text-white border-emerald-700 shadow-sm'
                        : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    <span className="flex items-center gap-1"><Calendar className="w-3.5 h-3.5" /> 進貨細項/效期</span>
                    <span>{cat.receiveDetailMode ? 'ON' : 'OFF'}</span>
                  </button>
                </div>

                {/* Actions */}
                <div className="flex items-center gap-2 pt-1">
                  <button onClick={() => handleSwitchContainer(code)} className="flex-1 px-3 py-1.5 bg-indigo-50 hover:bg-indigo-100 text-indigo-800 border border-indigo-200 rounded-lg text-xs font-bold transition">
                    在下方作業台載入 {code}
                  </button>
                  <button onClick={() => handleCopyPayload(tagPayload, code)} className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-purple-600 hover:bg-purple-500 text-white rounded-lg text-xs font-semibold">
                    {isCopied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                    {isCopied ? '已複製' : tagPayload}
                  </button>
                  <button onClick={() => onOpenNfc({ type: 'category', code, category: cat })} className="p-1.5 bg-white border border-slate-200 hover:bg-slate-100 text-slate-700 rounded-lg" title="QR 貼紙">
                    <QrCode className="w-4 h-4" />
                  </button>
                  <a href={`/q?c=${code}`} target="_blank" rel="noreferrer" className="p-1.5 bg-slate-800 hover:bg-slate-700 text-white rounded-lg" title="/q 預覽">
                    <ExternalLink className="w-4 h-4" />
                  </a>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Section 2: v3 Dual-Mode Workbench (支援細項模式 + 酒吧秤重 + 進貨到期日) */}
      <div className="bg-white rounded-xl border border-indigo-200 shadow-sm overflow-hidden">
        <div className="px-6 py-4 bg-indigo-50/70 border-b border-indigo-100 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className={`p-2 rounded-lg text-white ${simMode === 'stocktake' ? 'bg-indigo-600' : 'bg-emerald-600'}`}>
              {simMode === 'stocktake' ? <ClipboardCheck className="w-5 h-5" /> : <PackagePlus className="w-5 h-5" />}
            </div>
            <div>
              <h3 className="text-base font-bold text-slate-900">
                Web 即時作業台（與手機 App 完全同步）
              </h3>
              <p className="text-xs text-slate-600">
                {simMode === 'stocktake'
                  ? selectedContainer?.detailMode
                    ? `【細項盤點 ON】${selectedContainer.name}：每瓶獨立顯示，酒水輸入電子秤毛重即自動扣除空瓶重！`
                    : `【總量盤點模式】${selectedContainer?.name || ''}：直接填物料剩餘總量 (=N)`
                  : `【進貨作業】可自由切換「細項進貨開關」，填寫到期日並自動產出單瓶貼紙編號`}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex bg-white p-1 rounded-xl border border-slate-200 text-xs font-bold">
              <button type="button" onClick={() => setSimMode('stocktake')} className={`px-3 py-1.5 rounded-lg transition flex items-center gap-1 ${simMode === 'stocktake' ? 'bg-indigo-600 text-white shadow-sm' : 'text-slate-600'}`}>
                <ClipboardCheck className="w-3.5 h-3.5" /> 盤點 / 秤重
              </button>
              <button type="button" onClick={() => setSimMode('receive')} className={`px-3 py-1.5 rounded-lg transition flex items-center gap-1 ${simMode === 'receive' ? 'bg-emerald-600 text-white shadow-sm' : 'text-slate-600'}`}>
                <PackagePlus className="w-3.5 h-3.5" /> 進貨入庫
              </button>
            </div>

            <select value={selectedContainerCode} onChange={(e) => handleSwitchContainer(e.target.value)} className="px-3 py-1.5 text-xs font-bold bg-white border border-indigo-300 text-indigo-900 rounded-lg">
              {categories.map((cat) => (
                <option key={cat.code} value={cat.code}>
                  FS:{cat.code} - {cat.name}{cat.detailMode ? ' [細項ON]' : ''}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="p-6 space-y-4">
          {/* 細項模式即時開關列 */}
          {simMode === 'receive' && (
            <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs">
              <div className="flex items-center gap-2">
                <Calendar className="w-4 h-4 text-emerald-700" />
                <span className="font-bold text-emerald-900">進貨細項模式（填到期日 ＋ 逐瓶生成貼紙編號 FS:u...）</span>
              </div>
              <button
                type="button"
                onClick={() => setReceiveDetailToggle(!receiveDetailToggle)}
                className={`px-3.5 py-1 rounded-full font-bold transition ${
                  receiveDetailToggle ? 'bg-emerald-600 text-white' : 'bg-white text-slate-600 border border-slate-300'
                }`}
              >
                {receiveDetailToggle ? '細項進貨：ON' : '細項進貨：OFF（簡易快加）'}
              </button>
            </div>
          )}

          {/* 新產生的單瓶貼紙列印提示條 */}
          {lastCreatedUnits.length > 0 && simMode === 'receive' && (
            <div className="p-4 rounded-xl bg-purple-50 border border-purple-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="text-xs text-purple-900">
                <strong className="font-bold">🎉 已為本次進貨建立 {lastCreatedUnits.length} 筆細項／單瓶貼紙：</strong>
                <div className="flex flex-wrap gap-1.5 mt-1.5">
                  {lastCreatedUnits.map(u => (
                    <span key={u.unitId} className="font-mono font-bold bg-white border border-purple-200 px-2 py-0.5 rounded text-purple-800">
                      {u.tagPayload} ({u.itemName}{u.expiryDate ? ` · 效期 ${u.expiryDate}` : ''})
                    </span>
                  ))}
                </div>
              </div>
              <button
                type="button"
                onClick={() =>
                  printStickerSheet(
                    'FOODSYNC 本次進貨單瓶／細項 QR 貼紙',
                    lastCreatedUnits.map(u => ({
                      payload: u.tagPayload,
                      name: u.itemName,
                      sub: `${u.unitKind === 'bottle' ? '單瓶秤重貼紙' : '進貨批次'}${u.expiryDate ? ` · 到期 ${u.expiryDate}` : ''}`
                    }))
                  )
                }
                className="inline-flex items-center gap-1.5 px-4 py-2 bg-purple-600 hover:bg-purple-500 text-white rounded-lg text-xs font-bold shrink-0"
              >
                <Printer className="w-4 h-4" /> 列印這 {lastCreatedUnits.length} 張貼紙
              </button>
            </div>
          )}

          {selectedContainerItems.length === 0 ? (
            <div className="text-center py-8 text-sm text-slate-400">此分區目前沒有食材品項。</div>
          ) : simMode === 'stocktake' ? (
            selectedContainer?.detailMode ? (
              /* 細項盤點 ON — 樣式 1：品項手風琴收合 ＋ 已開瓶置頂 ＋ 未開瓶整組摺疊 */
              <div className="space-y-3">
                {/* 篩選膠囊 ＋ 全部展開/收合 */}
                <div className="flex flex-wrap items-center justify-between gap-2 pb-1">
                  <div className="flex flex-wrap items-center gap-1.5 text-xs">
                    {[
                      { id: 'all', label: `全部 (${selectedContainerItems.length})` },
                      { id: 'opened', label: '僅看已開瓶' },
                      { id: 'untagged', label: '未貼實體貼紙' }
                    ].map(tab => (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => setDetailFilter(tab.id)}
                        className={`px-3 py-1 rounded-full font-bold transition ${
                          detailFilter === tab.id
                            ? 'bg-indigo-600 text-white shadow-sm'
                            : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                        }`}
                      >
                        {tab.label}
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      const allOpen = selectedContainerItems.length > 0 && selectedContainerItems.every(it => expandedDetailItems[it.id]);
                      const next = {};
                      if (!allOpen) selectedContainerItems.forEach(it => { next[it.id] = true; });
                      setExpandedDetailItems(next);
                    }}
                    className="text-xs font-bold text-indigo-700 hover:underline"
                  >
                    {selectedContainerItems.length > 0 && selectedContainerItems.every(it => expandedDetailItems[it.id]) ? '全部收合 ▴' : '全部展開 ▾'}
                  </button>
                </div>

                {selectedContainerItems.map((it) => {
                  const units = it.units || [];
                  const openedUnits = units.filter(u => u.status === 'opened');
                  const sealedUnits = units.filter(u => u.status === 'sealed');
                  const untaggedUnits = units.filter(u => !u.boundTagCode);
                  const isExpanded = Boolean(expandedDetailItems[it.id]);
                  const isSealedExpanded = Boolean(expandedSealedGroups[it.id]);

                  const renderUnitRow = (u) => {
                    const grossVal = weighDrafts[u.unitId] ?? '';
                    const preview = calcWeightPreview(grossVal, it.tareWeightG, it.fullGrossWeightG, it.bottleVolumeMl);
                    const pct = u.status === 'sealed' ? 100 : (u.remainingPercent ?? 0);
                    const barColor = pct >= 60 ? 'bg-emerald-500' : pct >= 30 ? 'bg-indigo-500' : pct >= 12 ? 'bg-amber-500' : 'bg-rose-500';

                    return (
                      <div key={u.unitId} className="p-3 flex flex-col lg:flex-row lg:items-center justify-between gap-2.5 bg-white">
                        <div className="space-y-1 flex-1 min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className={`font-mono text-xs font-bold px-2 py-0.5 rounded ${u.boundTagCode ? 'bg-purple-700 text-white' : 'bg-slate-800 text-white'}`}>
                              {u.boundTagCode ? `🏷 ${u.tagPayload}` : u.tagPayload}
                            </span>
                            <span className={`text-[11px] font-bold px-2 py-0.5 rounded-full ${
                              u.status === 'sealed' ? 'bg-emerald-100 text-emerald-800' : 'bg-indigo-100 text-indigo-800'
                            }`}>
                              {u.status === 'sealed' ? '未開瓶 (100%)' : `已開瓶 · 剩 ${u.remainingMl ?? '-'}ml (${pct}%)`}
                            </span>
                            {u.lastGrossWeightG && (
                              <span className="text-[11px] font-mono text-slate-500">上次秤重 {u.lastGrossWeightG}g</span>
                            )}
                            {u.expiryDate && (
                              <span className="text-[11px] font-mono text-amber-700">到期 {u.expiryDate}</span>
                            )}
                          </div>
                          {u.unitKind === 'bottle' && (
                            <div className="w-full max-w-xs h-1.5 bg-slate-200 rounded-full overflow-hidden">
                              <div className={`h-full rounded-full ${barColor}`} style={{ width: `${Math.max(4, pct)}%` }} />
                            </div>
                          )}
                          {preview && (
                            <div className={`text-xs font-bold ${preview.belowTare ? 'text-rose-600' : 'text-purple-700'}`}>
                              ⚖️ 扣空瓶重試算：{grossVal}g − {it.tareWeightG}g = 淨重 {preview.net}g ➔ 剩約 {preview.ml}ml（{preview.pct}%）
                            </div>
                          )}
                        </div>

                        <div className="flex items-center gap-2 flex-wrap shrink-0">
                          {it.enableWeightScale ? (
                            <>
                              <input
                                type="number"
                                min="0"
                                step="any"
                                placeholder="秤上毛重(g)"
                                value={grossVal}
                                onChange={(e) => setWeighDrafts(prev => ({ ...prev, [u.unitId]: e.target.value }))}
                                className="w-28 px-2.5 py-1.5 text-xs font-mono font-bold text-center border border-purple-300 rounded-lg"
                              />
                              <button
                                type="button"
                                onClick={() => handleSubmitSimWeigh(u)}
                                className="px-3 py-1.5 bg-purple-600 hover:bg-purple-500 text-white text-xs font-bold rounded-lg transition"
                              >
                                送出秤重
                              </button>
                            </>
                          ) : null}
                          <button
                            type="button"
                            onClick={() => onUpdateUnitStatus?.(u.unitId, { status: 'empty', operator: simOperator || '吧台人員' })}
                            className="px-2.5 py-1.5 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 rounded-lg text-xs font-bold"
                          >
                            空瓶核銷
                          </button>
                          <button
                            type="button"
                            onClick={() => onOpenNfc({ type: 'unit', code: u.unitId, unit: u })}
                            className="p-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg"
                            title="單瓶 QR 貼紙"
                          >
                            <QrCode className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                    );
                  };

                  return (
                    <div key={it.id} className={`border rounded-xl overflow-hidden transition ${isExpanded ? 'border-purple-300 bg-purple-50/30 shadow-sm' : 'border-slate-200 bg-white hover:border-purple-200'}`}>
                      {/* 摘要標題列（點擊展開／收合） */}
                      <button
                        type="button"
                        onClick={() => toggleDetailItem(it.id)}
                        className="w-full text-left px-4 py-3 flex flex-wrap items-center justify-between gap-2 bg-purple-50/50 hover:bg-purple-50 transition"
                      >
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-mono text-xs font-bold bg-white border border-purple-200 text-purple-800 px-2 py-0.5 rounded">{it.id}</span>
                          <span className="font-bold text-slate-900 text-sm">{it.name}</span>
                          <span className="text-[11px] font-bold bg-indigo-100 text-indigo-800 px-2 py-0.5 rounded-full">
                            🔵 已開 {openedUnits.length}{openedUnits.length > 0 ? ` (${openedUnits.map(u => `${u.remainingPercent}%`).join('/')})` : ''}
                          </span>
                          <span className="text-[11px] font-bold bg-emerald-100 text-emerald-800 px-2 py-0.5 rounded-full">
                            🟢 未開 {sealedUnits.length} 瓶
                          </span>
                          {untaggedUnits.length > 0 && (
                            <span className="text-[11px] font-bold bg-amber-100 text-amber-800 px-2 py-0.5 rounded-full">
                              未貼標 {untaggedUnits.length}
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <span className="text-xs font-mono font-extrabold text-purple-900 bg-purple-100 px-2.5 py-0.5 rounded-full">
                            共 {it.stock} {it.unit}
                          </span>
                          {isExpanded ? <ChevronUp className="w-4 h-4 text-purple-700" /> : <ChevronDown className="w-4 h-4 text-slate-500" />}
                        </div>
                      </button>

                      {/* 展開後的細項內容 */}
                      {isExpanded && (
                        <div className="p-3 space-y-2.5 border-t border-purple-100">
                          {it.enableWeightScale && (
                            <div className="text-[11px] font-semibold text-purple-800 bg-purple-100/60 px-3 py-1.5 rounded-lg">
                              ⚖️ 規格：空瓶 {it.tareWeightG}g · 滿瓶 {it.fullGrossWeightG}g · 容量 {it.bottleVolumeMl}ml · 安全水位 {it.safeStock} {it.unit}
                            </div>
                          )}

                          {units.length === 0 ? (
                            <div className="p-3 text-xs text-slate-400 bg-white rounded-lg border border-slate-100">目前無使用中單瓶細項（可透過進貨或盤點新增）</div>
                          ) : detailFilter === 'all' ? (
                            <>
                              {/* 1. 已開瓶置頂 */}
                              {openedUnits.length > 0 && (
                                <div className="rounded-xl border border-indigo-200 overflow-hidden divide-y divide-slate-100">
                                  {openedUnits.map(renderUnitRow)}
                                </div>
                              )}
                              {/* 2. 未開瓶整組摺疊 ＋ 一鍵開新瓶 */}
                              {sealedUnits.length > 0 && (
                                <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 overflow-hidden">
                                  <div className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
                                    <button
                                      type="button"
                                      onClick={() => toggleSealedGroup(it.id)}
                                      className="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-900"
                                    >
                                      <span>🟢 未開瓶庫存（{sealedUnits.length} 瓶 · 皆 100%）</span>
                                      <span className="text-emerald-700">{isSealedExpanded ? '▴ 收合明細' : '▾ 展開明細'}</span>
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => onUpdateUnitStatus?.(sealedUnits[0].unitId, { status: 'opened', operator: simOperator || '吧台人員', note: '開新瓶使用' })}
                                      className="px-3 py-1 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold rounded-lg transition"
                                    >
                                      🍾 開新瓶
                                    </button>
                                  </div>
                                  {isSealedExpanded && (
                                    <div className="border-t border-emerald-200 divide-y divide-slate-100">
                                      {sealedUnits.map(renderUnitRow)}
                                    </div>
                                  )}
                                </div>
                              )}
                            </>
                          ) : (
                            <div className="rounded-xl border border-slate-200 overflow-hidden divide-y divide-slate-100">
                              {(detailFilter === 'opened' ? openedUnits : untaggedUnits).length > 0
                                ? (detailFilter === 'opened' ? openedUnits : untaggedUnits).map(renderUnitRow)
                                : <div className="p-3 text-xs text-slate-400 bg-white text-center">此篩選條件下無符合單瓶</div>}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            ) : (
              /* 一般總量盤點 */
              <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden">
                {selectedContainerItems.map((it) => {
                  const draftVal = stocktakeDrafts[it.id] ?? '';
                  return (
                    <div key={it.id} className="p-4 bg-white flex flex-col md:flex-row md:items-center justify-between gap-3">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-xs font-bold bg-slate-100 text-slate-700 px-2 py-0.5 rounded">{it.id}</span>
                          <span className="font-bold text-slate-900 text-sm">{it.name}</span>
                        </div>
                        <p className="text-xs text-slate-500 mt-0.5">
                          目前帳面：<strong className="font-mono text-slate-800">{it.stock} {it.unit}</strong>｜安全水位：{it.safeStock}
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-semibold text-slate-600">實盤剩餘：</span>
                        <input
                          type="number"
                          min="0"
                          step="any"
                          placeholder={String(it.stock)}
                          value={draftVal}
                          onChange={(e) => setStocktakeDrafts(prev => ({ ...prev, [it.id]: e.target.value }))}
                          className="w-24 px-3 py-1.5 text-sm font-mono font-bold text-center border border-indigo-300 rounded-lg"
                        />
                        <span className="text-xs text-slate-500">{it.unit}</span>
                        <button type="button" onClick={() => setStocktakeDrafts(prev => ({ ...prev, [it.id]: '0' }))} className="px-2.5 py-1.5 text-xs font-bold bg-rose-50 text-rose-700 border border-rose-200 rounded-lg">
                          見底(0)
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )
          ) : (
            /* 進貨人員入庫（支援簡易與細項到期日／逐瓶貼標） */
            <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden">
              {selectedContainerItems.map((it) => {
                const draft = receiveDrafts[it.id] || { qty: '', expiryDate: '', splitToUnits: it.trackMode === 'unit_bottle' };
                const isLow = it.stockStatus !== '充足';
                const updateDraft = (patch) => setReceiveDrafts(prev => ({ ...prev, [it.id]: { ...draft, ...patch } }));

                return (
                  <div key={it.id} className={`p-4 space-y-2.5 ${Number(draft.qty) > 0 ? 'bg-emerald-50/50' : isLow ? 'bg-rose-50/20' : 'bg-white'}`}>
                    <div className="flex flex-col md:flex-row md:items-center justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-mono text-xs font-bold bg-slate-100 text-slate-700 px-2 py-0.5 rounded">{it.id}</span>
                          <span className="font-bold text-slate-900 text-sm">{it.name}</span>
                          {it.trackMode === 'unit_bottle' && <span className="text-[10px] font-bold bg-purple-100 text-purple-800 px-1.5 py-0.5 rounded">🍾 逐瓶貼標</span>}
                          {isLow && <span className="text-[11px] font-bold bg-rose-100 text-rose-700 px-2 py-0.5 rounded-full">⚠️ {it.stockStatus}</span>}
                        </div>
                        <p className="text-xs text-slate-500 mt-0.5">目前庫存：<strong className="font-mono text-slate-800">{it.stock} {it.unit}</strong>｜安全水位：{it.safeStock}</p>
                      </div>

                      <div className="flex items-center gap-1.5">
                        <span className="text-xs font-bold text-emerald-700">+ 進貨量：</span>
                        <input
                          type="number"
                          min="0"
                          step="any"
                          placeholder="0"
                          value={draft.qty}
                          onChange={(e) => updateDraft({ qty: e.target.value })}
                          className="w-20 px-2.5 py-1.5 text-sm font-mono font-bold text-center border border-emerald-300 rounded-lg bg-white"
                        />
                        <span className="text-xs text-slate-500 min-w-[32px]">{it.unit}</span>
                        {[1, 3, 5].map(n => (
                          <button key={n} type="button" onClick={() => updateDraft({ qty: String((Number(draft.qty) || 0) + n) })} className="px-2 py-1 text-xs font-mono font-bold bg-slate-100 hover:bg-emerald-100 rounded">
                            +{n}
                          </button>
                        ))}
                      </div>
                    </div>

                    {/* 細項進貨展開：到期日 + 逐瓶貼標開關 */}
                    {receiveDetailToggle && (
                      <div className="flex flex-wrap items-center gap-3 pt-2 border-t border-slate-100 text-xs">
                        <div className="flex items-center gap-1.5">
                          <span className="text-slate-600 font-semibold">到期日：</span>
                          <input
                            type="date"
                            value={draft.expiryDate || ''}
                            onChange={(e) => updateDraft({ expiryDate: e.target.value })}
                            className="px-2 py-1 font-mono border border-slate-200 rounded-lg bg-white"
                          />
                          {[3, 7, 30, 180].map(d => (
                            <button key={d} type="button" onClick={() => updateDraft({ expiryDate: addDaysFromToday(d) })} className="px-1.5 py-0.5 text-[11px] bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 rounded">
                              +{d}天
                            </button>
                          ))}
                        </div>

                        <label className="inline-flex items-center gap-1.5 text-purple-800 font-semibold cursor-pointer">
                          <input
                            type="checkbox"
                            checked={Boolean(draft.splitToUnits)}
                            onChange={(e) => updateDraft({ splitToUnits: e.target.checked })}
                            className="rounded text-purple-600"
                          />
                          逐件生成獨立貼紙編號 (FS:u...)
                        </label>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {/* Footer Submit (when bulk stocktake or receive) */}
          {(simMode === 'receive' || !selectedContainer?.detailMode) && (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2">
              <div className="flex flex-wrap items-center gap-2 flex-1">
                <input type="text" value={simOperator} onChange={(e) => setSimOperator(e.target.value)} placeholder="操作人員 (選填)" className="px-3 py-1.5 text-xs border border-slate-200 rounded-lg bg-slate-50" />
                <input type="text" value={simNote} onChange={(e) => setSimNote(e.target.value)} placeholder="備註 (選填)" className="flex-1 min-w-[160px] px-3 py-1.5 text-xs border border-slate-200 rounded-lg bg-slate-50" />
              </div>
              {simMode === 'stocktake' ? (
                <button type="button" disabled={submittingSim} onClick={handleSubmitSimStocktake} className="inline-flex items-center justify-center gap-2 px-5 py-2.5 bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white rounded-xl text-xs font-bold shadow">
                  <Send className="w-4 h-4" /> 送出 {selectedContainerCode} 盤點
                </button>
              ) : (
                <button type="button" disabled={submittingSim} onClick={handleSubmitSimReceive} className="inline-flex items-center justify-center gap-2 px-5 py-2.5 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white rounded-xl text-xs font-bold shadow">
                  <PackagePlus className="w-4 h-4" /> 確認 {selectedContainerCode} 進貨入庫
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
