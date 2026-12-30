import React, { useState, useEffect } from 'react';
import { X, ArrowDownRight, ArrowUpRight, AlertOctagon, Check } from 'lucide-react';

const REASON_PRESETS = {
  inbound: ['例行叫貨進貨', '廠商緊急補送', '跨店調撥轉入', '初次盤點校正'],
  outbound: ['午間備料耗用', '晚餐高峰耗用', '外帶訂單消耗', '跨店調撥轉出'],
  waste: ['效期過期報廢', '碰撞軟爛損耗', '烹調失誤報廢', '包裝破損污損']
};

export default function StockAdjustModal({
  isOpen,
  onClose,
  onConfirm,
  item = null,
  initialType = 'inbound',
  initialAmount = 1
}) {
  const [type, setType] = useState(initialType);
  const [amount, setAmount] = useState(initialAmount);
  const [reason, setReason] = useState('');
  const [operator, setOperator] = useState('店長');
  const [error, setError] = useState('');

  useEffect(() => {
    if (!isOpen || !item) return;
    const validType = REASON_PRESETS[initialType] ? initialType : 'inbound';
    setType(validType);
    setAmount(initialAmount || 1);
    setReason(REASON_PRESETS[validType][0] || '');
    setError('');
  }, [item, initialType, initialAmount, isOpen]);

  // 所有 Hooks 皆已宣告完畢，才執行條件渲染
  if (!isOpen || !item) return null;

  const handleTypeChange = (newType) => {
    setType(newType);
    setReason(REASON_PRESETS[newType]?.[0] || '');
  };

  const currentStock = Number(item.stock) || 0;
  const numAmount = Math.abs(Number(amount)) || 0;
  const rawTargetStock = type === 'inbound'
    ? currentStock + numAmount
    : currentStock - numAmount;
  const targetStock = Math.max(0, Math.round(rawTargetStock * 100) / 100);
  const isClampedToZero = type !== 'inbound' && rawTargetStock < 0;

  const handleSubmit = (e) => {
    e.preventDefault();
    if (!numAmount || numAmount <= 0) {
      setError('請輸入有效的異動數量 (大於 0)');
      return;
    }

    onConfirm(item.id, {
      type,
      amount: numAmount,
      reason: reason.trim() || (type === 'inbound' ? '進貨入庫' : type === 'outbound' ? '耗用出庫' : '報廢登記'),
      operator: operator.trim() || '店長'
    });
  };

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl max-w-md w-full shadow-2xl border border-slate-200 overflow-hidden">
        {/* Header */}
        <div className="px-6 py-4 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
          <div>
            <h3 className="text-base font-bold text-slate-900">
              庫存快速調整
            </h3>
            <p className="text-xs text-slate-500">
              {item.name} ({item.id}) - 目前庫存：<strong className="text-slate-800">{currentStock} {item.unit}</strong>
            </p>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-slate-600 rounded-lg hover:bg-slate-200/50 transition"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Form Body */}
        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          {error && (
            <div className="p-2.5 bg-rose-50 border border-rose-200 rounded-lg text-rose-700 text-xs">
              {error}
            </div>
          )}

          {/* Operation Type Selector */}
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              異動類型
            </label>
            <div className="grid grid-cols-3 gap-2">
              <button
                type="button"
                onClick={() => handleTypeChange('inbound')}
                className={`py-2 px-3 rounded-lg text-xs font-bold flex flex-col items-center gap-1 border transition ${
                  type === 'inbound'
                    ? 'bg-emerald-500 text-white border-emerald-600 shadow-sm'
                    : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                }`}
              >
                <ArrowDownRight className="w-4 h-4" />
                <span>進貨入庫 (+)</span>
              </button>

              <button
                type="button"
                onClick={() => handleTypeChange('outbound')}
                className={`py-2 px-3 rounded-lg text-xs font-bold flex flex-col items-center gap-1 border transition ${
                  type === 'outbound'
                    ? 'bg-blue-600 text-white border-blue-700 shadow-sm'
                    : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                }`}
              >
                <ArrowUpRight className="w-4 h-4" />
                <span>手動出庫 (-)</span>
              </button>

              <button
                type="button"
                onClick={() => handleTypeChange('waste')}
                className={`py-2 px-3 rounded-lg text-xs font-bold flex flex-col items-center gap-1 border transition ${
                  type === 'waste'
                    ? 'bg-rose-600 text-white border-rose-700 shadow-sm'
                    : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                }`}
              >
                <AlertOctagon className="w-4 h-4" />
                <span>損耗報廢 (-)</span>
              </button>
            </div>
          </div>

          {/* Amount Input & Quick Buttons */}
          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="text-xs font-semibold text-slate-700">
                異動數量 ({item.unit})
              </label>
              <div className="flex gap-1">
                {[1, 5, 10, 20].map((val) => (
                  <button
                    key={val}
                    type="button"
                    onClick={() => setAmount(val)}
                    className="px-2 py-0.5 text-[11px] bg-slate-100 hover:bg-slate-200 text-slate-700 rounded font-mono"
                  >
                    {val}
                  </button>
                ))}
              </div>
            </div>

            <div className="relative">
              <input
                type="number"
                step="any"
                min="0.01"
                required
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                className="w-full px-3 py-2 text-lg font-bold font-mono border border-slate-200 rounded-lg focus:ring-2 focus:ring-emerald-500 focus:outline-none text-slate-900"
              />
              <span className="absolute right-3 top-1/2 -translate-y-1/2 text-sm text-slate-400 font-medium">
                {item.unit}
              </span>
            </div>
          </div>

          {/* Result Calculation Preview Card */}
          <div className="p-3 bg-slate-50 rounded-xl border border-slate-200 text-xs space-y-1">
            <div className="flex items-center justify-between">
              <span className="text-slate-500">庫存預覽：</span>
              <div className="flex items-center gap-2 font-mono font-medium">
                <span className="text-slate-600">{currentStock}</span>
                <span className={`font-bold ${
                  type === 'inbound' ? 'text-emerald-600' : 'text-rose-600'
                }`}>
                  {type === 'inbound' ? `+${numAmount}` : `-${numAmount}`}
                </span>
                <span>➔</span>
                <span className={`text-base font-bold px-2 py-0.5 rounded ${
                  targetStock <= Number(item.safeStock)
                    ? 'bg-rose-100 text-rose-800'
                    : 'bg-emerald-100 text-emerald-800'
                }`}>
                  {targetStock} {item.unit}
                </span>
              </div>
            </div>
            {isClampedToZero && (
              <p className="text-[11px] text-amber-700">
                提示：扣除數量超過目前庫存，系統將扣至 0 {item.unit}（實際扣減 {currentStock} {item.unit}）。
              </p>
            )}
          </div>

          {/* Reason Input & Suggestions */}
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              異動原因 / 備註
            </label>
            <input
              type="text"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="請填寫異動原因"
              className="w-full px-3 py-1.5 text-xs md:text-sm border border-slate-200 rounded-lg focus:ring-2 focus:ring-emerald-500 focus:outline-none mb-1.5"
            />
            <div className="flex flex-wrap gap-1">
              {(REASON_PRESETS[type] || []).map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setReason(preset)}
                  className="text-[11px] px-2 py-0.5 bg-slate-100 hover:bg-slate-200 text-slate-600 rounded-md transition"
                >
                  {preset}
                </button>
              ))}
            </div>
          </div>

          {/* Operator */}
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              操作人員
            </label>
            <input
              type="text"
              value={operator}
              onChange={(e) => setOperator(e.target.value)}
              className="w-full px-3 py-1.5 text-xs md:text-sm border border-slate-200 rounded-lg focus:ring-2 focus:ring-emerald-500 focus:outline-none"
            />
          </div>

          {/* Footer Actions */}
          <div className="pt-4 border-t border-slate-200 flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 border border-slate-200 text-slate-600 hover:bg-slate-100 rounded-lg text-sm font-medium transition"
            >
              取消
            </button>
            <button
              type="submit"
              className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-sm font-semibold text-white shadow-sm transition ${
                type === 'inbound'
                  ? 'bg-emerald-600 hover:bg-emerald-500'
                  : type === 'outbound'
                  ? 'bg-blue-600 hover:bg-blue-500'
                  : 'bg-rose-600 hover:bg-rose-500'
              }`}
            >
              <Check className="w-4 h-4" />
              確認送出異動
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
