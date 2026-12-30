import React, { useState } from 'react';
import {
  Package,
  Search,
  Plus,
  AlertTriangle,
  Edit2,
  Trash2,
  Truck,
  Minus,
  SlidersHorizontal,
  ChevronDown,
  ChevronRight,
  Scale,
  QrCode
} from 'lucide-react';

const BADGE_COLOR_MAP = {
  rose: 'bg-rose-100 text-rose-700',
  emerald: 'bg-emerald-100 text-emerald-700',
  amber: 'bg-amber-100 text-amber-700',
  blue: 'bg-blue-100 text-blue-700',
  purple: 'bg-purple-100 text-purple-700',
  slate: 'bg-slate-200 text-slate-700'
};

export default function InventoryTable({
  items = [],
  categories = [],
  onOpenAdd,
  onOpenEdit,
  onDelete,
  onOpenAdjust,
  onQuickInlineAdjust,
  onWeighUnit,
  onUpdateUnitStatus,
  onOpenNfc,
  initialFilterLowStock = false
}) {
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedContainer, setSelectedContainer] = useState('all');
  const [showLowStockOnly, setShowLowStockOnly] = useState(initialFilterLowStock);
  const [rowDeltas, setRowDeltas] = useState({});
  const [expandedItemIds, setExpandedItemIds] = useState({});
  const [inlineWeighDrafts, setInlineWeighDrafts] = useState({});

  const toggleExpand = (id) => setExpandedItemIds(prev => ({ ...prev, [id]: !prev[id] }));
  const getRowDelta = (id) => (rowDeltas[id] !== undefined ? rowDeltas[id] : 1);
  const setRowDelta = (id, val) => setRowDeltas(prev => ({ ...prev, [id]: val }));

  const getContainerColorClass = (code) => {
    const found = categories.find(c => (c.code || c.id) === code);
    return BADGE_COLOR_MAP[found?.color || 'blue'] || BADGE_COLOR_MAP.blue;
  };

  const filteredItems = items.filter(item => {
    const code = item.containerCode || item.categoryId;
    if (selectedContainer !== 'all' && code !== selectedContainer) return false;
    if (showLowStockOnly) {
      const isLow = Number(item.stock) <= Number(item.safeStock) || item.stockStatus === '需叫貨' || item.stockStatus === '已見底';
      if (!isLow) return false;
    }
    if (searchTerm.trim()) {
      const q = searchTerm.toLowerCase();
      return (
        item.name.toLowerCase().includes(q) ||
        item.id.toLowerCase().includes(q) ||
        (item.supplier && item.supplier.toLowerCase().includes(q))
      );
    }
    return true;
  });

  const handleInlineStep = (item, type) => {
    const rawDelta = Number(getRowDelta(item.id));
    const amount = (!rawDelta || rawDelta <= 0) ? 1 : rawDelta;
    onQuickInlineAdjust?.(item.id, {
      type,
      amount,
      reason: type === 'inbound' ? '後台列表快速進貨 (+)' : '後台列表快速出庫 (-)',
      operator: '後台管理員'
    });
  };

  const renderStatusBadge = (status) => {
    if (status === '已見底') return <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-bold bg-rose-600 text-white">🚨 已見底</span>;
    if (status === '需叫貨') return <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-bold bg-amber-100 text-amber-800 border border-amber-300">⚠️ 需叫貨</span>;
    return <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-bold bg-emerald-100 text-emerald-800 border border-emerald-200">✓ 充足</span>;
  };

  return (
    <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
      <div className="p-5 border-b border-slate-200 bg-white">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <h2 className="text-lg font-bold text-slate-900 flex items-center gap-2">
              <Package className="w-5 h-5 text-emerald-600" />
              食材、酒水主檔與細項單瓶清單
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              共 {items.length} 項物料；有細項／單瓶（如酒吧台酒水）可展開直接秤重扣瓶重、查效期與印貼紙
            </p>
          </div>
          <button onClick={onOpenAdd} className="inline-flex items-center gap-1.5 px-4 py-2 bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-semibold rounded-lg shadow-sm transition">
            <Plus className="w-4 h-4" /> 新增食材 / 酒水
          </button>
        </div>

        <div className="mt-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-3 border-t border-slate-100">
          <div className="relative flex-1 max-w-sm">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="搜尋品項 ID、名稱或供應商..."
              className="w-full pl-9 pr-3 py-1.5 text-xs md:text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-500 focus:bg-white"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex flex-wrap items-center bg-slate-100 p-0.5 rounded-lg text-xs">
              <button onClick={() => setSelectedContainer('all')} className={`px-2.5 py-1 rounded-md font-medium ${selectedContainer === 'all' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'}`}>全部</button>
              {categories.map((cat) => (
                <button key={cat.code} onClick={() => setSelectedContainer(cat.code)} className={`px-2.5 py-1 rounded-md font-medium ${selectedContainer === cat.code ? 'bg-white text-emerald-700 shadow-sm' : 'text-slate-600'}`}>
                  {cat.code}: {cat.name}
                </button>
              ))}
            </div>
            <button onClick={() => setShowLowStockOnly(!showLowStockOnly)} className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium border ${showLowStockOnly ? 'bg-rose-50 text-rose-700 border-rose-300' : 'bg-white text-slate-600 border-slate-200'}`}>
              <AlertTriangle className="w-3.5 h-3.5" /> 僅顯示缺貨
            </button>
          </div>
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm text-slate-700">
          <thead className="bg-slate-50 text-xs text-slate-500 uppercase border-b border-slate-200">
            <tr>
              <th className="px-4 py-3 font-semibold">ID / 細項</th>
              <th className="px-4 py-3 font-semibold">品項名稱 / 秤重規格</th>
              <th className="px-4 py-3 font-semibold">所屬分區</th>
              <th className="px-4 py-3 font-semibold text-center">總庫存</th>
              <th className="px-4 py-3 font-semibold text-center">水位</th>
              <th className="px-4 py-3 font-semibold text-center">狀態</th>
              <th className="px-4 py-3 font-semibold">供應商</th>
              <th className="px-4 py-3 font-semibold text-center">快速調整</th>
              <th className="px-4 py-3 font-semibold text-right">操作</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {filteredItems.length === 0 ? (
              <tr><td colSpan="9" className="px-5 py-12 text-center text-slate-400">查無符合條件的品項</td></tr>
            ) : (
              filteredItems.map((item) => {
                const units = item.units || [];
                const hasDetail = units.length > 0 || item.enableWeightScale;
                const isExpanded = Boolean(expandedItemIds[item.id]);

                return (
                  <React.Fragment key={item.id}>
                    <tr className="hover:bg-slate-50/70 transition">
                      <td className="px-4 py-3.5 whitespace-nowrap">
                        <div className="flex items-center gap-1.5">
                          {hasDetail ? (
                            <button onClick={() => toggleExpand(item.id)} className="p-1 text-purple-600 hover:bg-purple-100 rounded">
                              {isExpanded ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
                            </button>
                          ) : <span className="w-6 inline-block"></span>}
                          <span className="font-mono font-bold text-xs bg-slate-100 text-slate-800 px-2 py-0.5 rounded border border-slate-300">{item.id}</span>
                        </div>
                      </td>

                      <td className="px-4 py-3.5">
                        <div className="flex flex-col gap-0.5">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="font-medium text-slate-900">{item.name}</span>
                            {item.enableWeightScale && (
                              <span className="inline-flex items-center gap-0.5 text-[10px] font-bold bg-purple-100 text-purple-800 px-1.5 py-0.5 rounded">
                                <Scale className="w-3 h-3" /> 空{item.tareWeightG}g/滿{item.fullGrossWeightG}g ({item.bottleVolumeMl}ml)
                              </span>
                            )}
                            {units.length > 0 && (
                              <button onClick={() => toggleExpand(item.id)} className="text-[10px] font-bold bg-indigo-50 text-indigo-700 border border-indigo-200 px-1.5 py-0.5 rounded hover:bg-indigo-100">
                                展開 {units.length} 筆細項
                              </button>
                            )}
                          </div>
                          {item.earliestExpiryDate && (
                            <span className={`text-[11px] font-mono ${item.earliestExpiryStatus === 'expired' ? 'text-rose-600 font-bold' : 'text-amber-700'}`}>
                              最近到期：{item.earliestExpiryDate}
                            </span>
                          )}
                        </div>
                      </td>

                      <td className="px-4 py-3.5 whitespace-nowrap">
                        <span className={`inline-flex items-center gap-1 text-xs px-2.5 py-0.5 rounded-full font-medium ${getContainerColorClass(item.containerCode)}`}>
                          <span className="font-mono font-bold">{item.containerCode}:</span>
                          <span>{item.categoryName}</span>
                        </span>
                      </td>

                      <td className="px-4 py-3.5 text-center whitespace-nowrap font-mono font-bold text-slate-900">
                        {item.stock} <span className="text-xs font-normal text-slate-500">{item.unit}</span>
                      </td>

                      <td className="px-4 py-3.5 text-center text-slate-600 font-mono text-xs">{item.safeStock}</td>
                      <td className="px-4 py-3.5 text-center whitespace-nowrap">{renderStatusBadge(item.stockStatus)}</td>

                      <td className="px-4 py-3.5 text-xs text-slate-600 max-w-[130px] truncate">
                        <span className="flex items-center gap-1"><Truck className="w-3.5 h-3.5 text-slate-400 shrink-0" /><span className="truncate">{item.supplier || '-'}</span></span>
                      </td>

                      <td className="px-4 py-3.5 text-center whitespace-nowrap">
                        <div className="inline-flex items-center gap-1 bg-slate-100 p-1 rounded-lg border border-slate-200">
                          <button onClick={() => handleInlineStep(item, 'outbound')} className="w-7 h-7 flex items-center justify-center bg-white hover:bg-rose-600 hover:text-white rounded border border-slate-200"><Minus className="w-3.5 h-3.5" /></button>
                          <input type="number" min="0.01" step="any" value={getRowDelta(item.id)} onChange={(e) => setRowDelta(item.id, e.target.value)} className="w-12 h-7 text-center text-xs font-mono font-bold bg-white border border-slate-200 rounded" />
                          <button onClick={() => handleInlineStep(item, 'inbound')} className="w-7 h-7 flex items-center justify-center bg-emerald-600 hover:bg-emerald-500 text-white rounded"><Plus className="w-3.5 h-3.5" /></button>
                          <button onClick={() => onOpenAdjust(item, 'inbound', Number(getRowDelta(item.id)) || 1)} className="px-2 h-7 flex items-center bg-slate-200 hover:bg-slate-300 text-slate-700 rounded"><SlidersHorizontal className="w-3 h-3" /></button>
                        </div>
                      </td>

                      <td className="px-4 py-3.5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <button onClick={() => onOpenEdit(item)} className="p-1.5 text-slate-600 hover:bg-slate-100 rounded-lg" title="編輯品項與秤重規格"><Edit2 className="w-4 h-4" /></button>
                          <button onClick={() => onDelete(item)} className="p-1.5 text-rose-500 hover:bg-rose-50 rounded-lg" title="刪除"><Trash2 className="w-4 h-4" /></button>
                        </div>
                      </td>
                    </tr>

                    {/* 展開細項單瓶／批次子清單 */}
                    {isExpanded && (
                      <tr className="bg-purple-50/40">
                        <td colSpan="9" className="px-6 py-3">
                          {units.length === 0 ? (
                            <div className="text-xs text-slate-500">尚無單瓶／進貨細項（請於「分區與細項」或 App 進行細項進貨建檔）。</div>
                          ) : (
                            <div className="space-y-2">
                              <div className="text-xs font-bold text-purple-900">細項單瓶／進貨批次列表（{units.length} 筆有效）：</div>
                              {units.map((u) => (
                                <div key={u.unitId} className="p-2.5 bg-white border border-purple-200 rounded-lg flex flex-wrap items-center justify-between gap-2 text-xs">
                                  <div className="flex items-center gap-2 flex-wrap">
                                    <span className="font-mono font-bold bg-slate-900 text-white px-2 py-0.5 rounded">{u.tagPayload}</span>
                                    <span className={`px-2 py-0.5 rounded-full font-bold ${u.status === 'sealed' ? 'bg-emerald-100 text-emerald-800' : 'bg-indigo-100 text-indigo-800'}`}>
                                      {u.unitKind === 'bottle'
                                        ? (u.status === 'sealed' ? '未開瓶 (100%)' : `已開瓶 · 剩 ${u.remainingMl ?? '-'}ml (${u.remainingPercent}%)`)
                                        : `批次剩餘 ${u.quantity} ${u.unit}`}
                                    </span>
                                    {u.lastGrossWeightG && <span className="font-mono text-slate-500">毛重 {u.lastGrossWeightG}g</span>}
                                    {u.expiryDate && <span className="font-mono text-amber-700 font-semibold">到期 {u.expiryDate}</span>}
                                    {u.batchCode && <span className="font-mono text-slate-400">批號 {u.batchCode}</span>}
                                  </div>

                                  <div className="flex items-center gap-1.5">
                                    {item.enableWeightScale && u.unitKind === 'bottle' && (
                                      <>
                                        <input
                                          type="number"
                                          min="0"
                                          step="any"
                                          placeholder="秤毛重(g)"
                                          value={inlineWeighDrafts[u.unitId] ?? ''}
                                          onChange={(e) => setInlineWeighDrafts(prev => ({ ...prev, [u.unitId]: e.target.value }))}
                                          className="w-24 px-2 py-1 font-mono text-center border border-purple-300 rounded"
                                        />
                                        <button
                                          onClick={async () => {
                                            const val = inlineWeighDrafts[u.unitId];
                                            if (val === undefined || val === '') return;
                                            const res = await onWeighUnit?.(u.unitId, { grossWeightG: Number(val), operator: '後台秤重' });
                                            if (res) setInlineWeighDrafts(prev => ({ ...prev, [u.unitId]: '' }));
                                          }}
                                          className="px-2.5 py-1 bg-purple-600 hover:bg-purple-500 text-white font-bold rounded"
                                        >
                                          秤重
                                        </button>
                                      </>
                                    )}
                                    <button onClick={() => onUpdateUnitStatus?.(u.unitId, { status: 'empty', operator: '後台管理員' })} className="px-2 py-1 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 rounded font-semibold">
                                      {u.unitKind === 'bottle' ? '空瓶核銷' : '用完核銷'}
                                    </button>
                                    <button onClick={() => onOpenNfc?.({ type: 'unit', code: u.unitId, unit: u })} className="p-1 bg-slate-100 hover:bg-slate-200 rounded" title="單瓶貼紙">
                                      <QrCode className="w-3.5 h-3.5" />
                                    </button>
                                  </div>
                                </div>
                              ))}
                            </div>
                          )}
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
