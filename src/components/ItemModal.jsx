import React, { useState, useEffect } from 'react';
import { X, Save, AlertCircle, Scale } from 'lucide-react';

function previewStatus(stock, safeStock) {
  const s = Number(stock) || 0;
  const safe = Number(safeStock) || 0;
  if (s <= 0 || (safe > 0 && s <= Math.max(0.5, Math.round(safe * 25) / 100))) return '已見底';
  if (s <= safe) return '需叫貨';
  return '充足';
}

export default function ItemModal({
  isOpen,
  onClose,
  onSave,
  item = null,
  categories = []
}) {
  const isEditing = !!item;

  const [formData, setFormData] = useState({
    name: '',
    categoryId: 'c1',
    stock: 0,
    unit: 'kg',
    safeStock: 10,
    supplier: '',
    note: '',
    enableWeightScale: false,
    tareWeightG: '',
    fullGrossWeightG: '',
    bottleVolumeMl: '750'
  });
  const [error, setError] = useState('');

  useEffect(() => {
    if (!isOpen) return;
    const defaultCat = categories[0]?.code || categories[0]?.id || 'c1';
    if (item) {
      setFormData({
        name: item.name || '',
        categoryId: item.containerCode || item.categoryId || defaultCat,
        stock: item.stock ?? 0,
        unit: item.unit || 'kg',
        safeStock: item.safeStock ?? 10,
        supplier: item.supplier || '',
        note: item.note || '',
        enableWeightScale: Boolean(item.enableWeightScale),
        tareWeightG: item.tareWeightG ? String(item.tareWeightG) : '',
        fullGrossWeightG: item.fullGrossWeightG ? String(item.fullGrossWeightG) : '',
        bottleVolumeMl: item.bottleVolumeMl ? String(item.bottleVolumeMl) : '750'
      });
    } else {
      setFormData({
        name: '',
        categoryId: defaultCat,
        stock: 0,
        unit: 'kg',
        safeStock: 10,
        supplier: '',
        note: '',
        enableWeightScale: false,
        tareWeightG: '',
        fullGrossWeightG: '',
        bottleVolumeMl: '750'
      });
    }
    setError('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item, isOpen]);

  if (!isOpen) return null;

  const derivedStatus = previewStatus(formData.stock, formData.safeStock);
  const netWeightPreview = formData.enableWeightScale && Number(formData.fullGrossWeightG) > Number(formData.tareWeightG)
    ? Math.round((Number(formData.fullGrossWeightG) - Number(formData.tareWeightG)) * 100) / 100
    : 0;

  const handleSubmit = (e) => {
    e.preventDefault();
    if (!formData.name.trim()) {
      setError('請輸入品項名稱');
      return;
    }
    if (formData.enableWeightScale) {
      const tare = Number(formData.tareWeightG);
      const fullG = Number(formData.fullGrossWeightG);
      if (!tare || tare <= 0 || !fullG || fullG <= tare) {
        setError('啟用電子秤自動扣瓶重時，「滿瓶未開毛重 (g)」必須大於「空瓶重 (g)」');
        return;
      }
    }

    onSave({
      ...formData,
      containerCode: formData.categoryId,
      categoryId: formData.categoryId,
      stock: Number(formData.stock),
      safeStock: Number(formData.safeStock),
      trackMode: formData.enableWeightScale ? 'unit_bottle' : 'bulk',
      enableWeightScale: Boolean(formData.enableWeightScale),
      tareWeightG: formData.enableWeightScale ? Number(formData.tareWeightG) : 0,
      fullGrossWeightG: formData.enableWeightScale ? Number(formData.fullGrossWeightG) : 0,
      bottleVolumeMl: formData.enableWeightScale ? Number(formData.bottleVolumeMl || 750) : 0
    });
  };

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl max-w-lg w-full shadow-2xl border border-slate-200 overflow-hidden">
        <div className="px-6 py-4 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
          <div>
            <h3 className="text-base font-bold text-slate-900">
              {isEditing ? `編輯食材 / 酒水 (${item.id})` : '新增食材 / 酒水品項'}
            </h3>
            <p className="text-xs text-slate-500">可為酒水或精準控制物料開啟「單瓶電子秤自動扣瓶重」</p>
          </div>
          <button onClick={onClose} className="p-1.5 text-slate-400 hover:text-slate-600 rounded-lg"><X className="w-5 h-5" /></button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          {error && (
            <div className="p-3 bg-rose-50 border border-rose-200 rounded-lg text-rose-700 text-xs flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" /><span>{error}</span>
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">品項名稱 *</label>
            <input
              type="text"
              required
              value={formData.name}
              onChange={(e) => setFormData({ ...formData, name: e.target.value })}
              placeholder="例如：龐貝藍鑽琴酒 750ml、澳洲牛梅花肉"
              className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:ring-2 focus:ring-emerald-500 focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">所屬固定分區 *</label>
              <select
                value={formData.categoryId}
                onChange={(e) => {
                  const nextCat = categories.find(c => c.code === e.target.value);
                  setFormData(prev => ({
                    ...prev,
                    categoryId: e.target.value,
                    enableWeightScale: !isEditing && nextCat?.detailMode ? true : prev.enableWeightScale,
                    unit: !isEditing && nextCat?.detailMode ? '瓶' : prev.unit
                  }));
                }}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
              >
                {categories.map((cat) => (
                  <option key={cat.code} value={cat.code}>{cat.code} - {cat.name}{cat.detailMode ? ' (細項)' : ''}</option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">自動推算狀態</label>
              <div className="h-[38px] px-3 rounded-lg border border-slate-200 bg-slate-50 flex items-center justify-between text-xs">
                <span className="text-slate-500">依水位判定：</span>
                <span className={`font-bold px-2 py-0.5 rounded-full ${
                  derivedStatus === '已見底' ? 'bg-rose-600 text-white' : derivedStatus === '需叫貨' ? 'bg-amber-100 text-amber-800' : 'bg-emerald-100 text-emerald-800'
                }`}>{derivedStatus}</span>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">目前庫存</label>
              <input type="number" step="any" min="0" value={formData.stock} onChange={(e) => setFormData({ ...formData, stock: e.target.value })} className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg" />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">單位 *</label>
              <input type="text" required value={formData.unit} onChange={(e) => setFormData({ ...formData, unit: e.target.value })} placeholder="瓶, kg, 包" className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg" />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">安全水位 *</label>
              <input type="number" step="any" min="0" required value={formData.safeStock} onChange={(e) => setFormData({ ...formData, safeStock: e.target.value })} className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg" />
            </div>
          </div>

          {/* 酒吧 / 單瓶秤重自動扣瓶重設定 */}
          <div className="p-3.5 rounded-xl border border-purple-200 bg-purple-50/50 space-y-3">
            <label className="flex items-center justify-between cursor-pointer">
              <span className="text-xs font-bold text-purple-900 flex items-center gap-1.5">
                <Scale className="w-4 h-4 text-purple-600" />
                啟用「逐瓶貼標 ＋ 電子秤自動扣瓶重」（酒吧酒水專用）
              </span>
              <input
                type="checkbox"
                checked={formData.enableWeightScale}
                onChange={(e) => setFormData({ ...formData, enableWeightScale: e.target.checked, unit: e.target.checked ? '瓶' : formData.unit })}
                className="rounded text-purple-600 w-4 h-4"
              />
            </label>

            {formData.enableWeightScale && (
              <>
                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <label className="block text-[11px] font-semibold text-purple-900 mb-1">空瓶重 (g) *</label>
                    <input
                      type="number"
                      min="1"
                      step="any"
                      value={formData.tareWeightG}
                      onChange={(e) => setFormData({ ...formData, tareWeightG: e.target.value })}
                      placeholder="例：520"
                      className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-purple-200 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-purple-900 mb-1">滿瓶毛重 (g) *</label>
                    <input
                      type="number"
                      min="1"
                      step="any"
                      value={formData.fullGrossWeightG}
                      onChange={(e) => setFormData({ ...formData, fullGrossWeightG: e.target.value })}
                      placeholder="例：1230"
                      className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-purple-200 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-purple-900 mb-1">標示容量 (ml)</label>
                    <input
                      type="number"
                      min="1"
                      step="any"
                      value={formData.bottleVolumeMl}
                      onChange={(e) => setFormData({ ...formData, bottleVolumeMl: e.target.value })}
                      placeholder="750"
                      className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-purple-200 rounded-lg"
                    />
                  </div>
                </div>
                <p className="text-[11px] text-purple-800">
                  {netWeightPreview > 0
                    ? `✓ 自動推算滿瓶液體淨重 = ${netWeightPreview} g（對應 ${formData.bottleVolumeMl || 750} ml），盤點時放秤上輸入毛重即可自動扣重！`
                    : '請把未開新酒與空瓶各放電子秤量一次並填入克數。'}
                </p>
              </>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">供應商</label>
              <input type="text" value={formData.supplier} onChange={(e) => setFormData({ ...formData, supplier: e.target.value })} placeholder="例：酒條通洋酒" className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg" />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">備註</label>
              <input type="text" value={formData.note} onChange={(e) => setFormData({ ...formData, note: e.target.value })} placeholder="擺放位置或用途" className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg" />
            </div>
          </div>

          <div className="pt-3 border-t border-slate-200 flex items-center justify-end gap-2">
            <button type="button" onClick={onClose} className="px-4 py-2 border border-slate-200 text-slate-600 hover:bg-slate-100 rounded-lg text-sm font-medium">取消</button>
            <button type="submit" className="inline-flex items-center gap-1.5 px-4 py-2 bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg text-sm font-semibold shadow-sm">
              <Save className="w-4 h-4" /> {isEditing ? '儲存變更' : '建立品項'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
