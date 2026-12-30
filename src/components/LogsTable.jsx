import React, { useState } from 'react';
import {
  History,
  Search,
  ArrowDownRight,
  ArrowUpRight,
  AlertOctagon,
  ClipboardCheck,
  Scale,
  ChefHat
} from 'lucide-react';

export default function LogsTable({ logs = [] }) {
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedType, setSelectedType] = useState('all');

  const normalizeType = (type) => (type === 'check' ? 'stocktake' : type);

  const filteredLogs = logs.filter((log) => {
    const t = normalizeType(log.type);
    if (selectedType !== 'all' && t !== selectedType) return false;
    if (searchTerm.trim()) {
      const q = searchTerm.toLowerCase();
      return (
        (log.itemName && log.itemName.toLowerCase().includes(q)) ||
        (log.itemId && log.itemId.toLowerCase().includes(q)) ||
        (log.reason && log.reason.toLowerCase().includes(q)) ||
        (log.operator && log.operator.toLowerCase().includes(q)) ||
        (log.containerCode && log.containerCode.toLowerCase().includes(q))
      );
    }
    return true;
  });

  const formatTime = (isoString) => {
    if (!isoString) return '-';
    try {
      return new Date(isoString).toLocaleString('zh-TW', {
        year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false
      });
    } catch (_) {
      return isoString;
    }
  };

  const counts = {
    all: logs.length,
    inbound: logs.filter(l => l.type === 'inbound').length,
    stocktake: logs.filter(l => normalizeType(l.type) === 'stocktake').length,
    weigh: logs.filter(l => l.type === 'weigh').length,
    prep: logs.filter(l => l.type === 'prep').length,
    outbound: logs.filter(l => l.type === 'outbound').length,
    waste: logs.filter(l => l.type === 'waste').length
  };

  const badgeMeta = {
    inbound: { label: '進貨入庫', cls: 'bg-emerald-100 text-emerald-800', icon: ArrowDownRight },
    stocktake: { label: '每日盤點', cls: 'bg-indigo-100 text-indigo-800', icon: ClipboardCheck },
    weigh: { label: '量秤扣重', cls: 'bg-purple-100 text-purple-800', icon: Scale },
    prep: { label: '備料紀錄', cls: 'bg-amber-100 text-amber-900', icon: ChefHat },
    outbound: { label: '手動出庫', cls: 'bg-blue-100 text-blue-800', icon: ArrowUpRight },
    waste: { label: '報廢/核銷', cls: 'bg-rose-100 text-rose-800', icon: AlertOctagon }
  };

  return (
    <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
      <div className="p-5 border-b border-slate-200">
        <h2 className="text-lg font-bold text-slate-900 flex items-center gap-2">
          <History className="w-5 h-5 text-emerald-600" />
          全站異動、秤重與備料紀錄 (Audit Logs)
        </h2>
        <p className="text-xs text-slate-500 mt-0.5">
          完整追蹤進貨、每日盤點、酒吧秤重自動扣重、備料製作與報廢核銷，共 {logs.length} 筆
        </p>

        <div className="mt-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3 pt-3 border-t border-slate-100">
          <div className="relative flex-1 max-w-sm">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="搜尋品項、瓶號、分區、人員或備註..."
              className="w-full pl-9 pr-3 py-1.5 text-xs md:text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-500 focus:bg-white"
            />
          </div>

          <div className="flex flex-wrap items-center bg-slate-100 p-0.5 rounded-lg text-xs gap-0.5">
            {[
              ['all', `全部 (${counts.all})`],
              ['inbound', `進貨 (${counts.inbound})`],
              ['stocktake', `盤點 (${counts.stocktake})`],
              ['weigh', `⚖️ 秤重 (${counts.weigh})`],
              ['prep', `🍳 備料 (${counts.prep})`],
              ['outbound', `出庫 (${counts.outbound})`],
              ['waste', `報廢 (${counts.waste})`]
            ].map(([key, label]) => (
              <button
                key={key}
                onClick={() => setSelectedType(key)}
                className={`px-2.5 py-1 rounded-md font-medium transition ${
                  selectedType === key ? 'bg-white text-slate-900 shadow-sm font-bold' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm text-slate-700">
          <thead className="bg-slate-50 text-xs text-slate-500 uppercase border-b border-slate-200">
            <tr>
              <th className="px-5 py-3 font-semibold">紀錄時間</th>
              <th className="px-5 py-3 font-semibold">對象 / 分區</th>
              <th className="px-5 py-3 font-semibold text-center">作業類型</th>
              <th className="px-5 py-3 font-semibold text-center">數量變化</th>
              <th className="px-5 py-3 font-semibold text-center">帳面變化</th>
              <th className="px-5 py-3 font-semibold">詳細說明</th>
              <th className="px-5 py-3 font-semibold text-right">人員</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {filteredLogs.length === 0 ? (
              <tr><td colSpan="7" className="px-5 py-12 text-center text-slate-400">目前無符合條件的異動紀錄</td></tr>
            ) : (
              filteredLogs.map((log) => {
                const t = normalizeType(log.type);
                const meta = badgeMeta[t] || badgeMeta.outbound;
                const IconComp = meta.icon;
                const amountNum = Number(log.amount) || 0;

                return (
                  <tr key={log.id} className="hover:bg-slate-50/70 transition">
                    <td className="px-5 py-3.5 whitespace-nowrap text-xs font-mono text-slate-500">{formatTime(log.timestamp)}</td>
                    <td className="px-5 py-3.5 whitespace-nowrap">
                      <div className="flex items-center gap-1.5">
                        <span className="font-mono text-xs font-bold bg-slate-100 text-slate-700 px-1.5 py-0.5 rounded border border-slate-200">{log.itemId}</span>
                        <span className="font-medium text-slate-900">{log.itemName}</span>
                        {log.containerCode && <span className="font-mono text-[11px] bg-purple-50 text-purple-700 px-1.5 py-0.5 rounded">{log.containerCode}</span>}
                      </div>
                    </td>
                    <td className="px-5 py-3.5 text-center whitespace-nowrap">
                      <span className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold ${meta.cls}`}>
                        <IconComp className="w-3.5 h-3.5" />
                        {meta.label}
                      </span>
                    </td>
                    <td className="px-5 py-3.5 text-center whitespace-nowrap font-mono font-bold">
                      <span className={amountNum > 0 ? 'text-emerald-600' : amountNum < 0 ? 'text-rose-600' : 'text-slate-500'}>
                        {amountNum > 0 ? `+${amountNum}` : amountNum === 0 ? '0' : String(amountNum)}
                      </span>
                    </td>
                    <td className="px-5 py-3.5 text-center whitespace-nowrap text-xs font-mono text-slate-500">
                      <span>{log.prevStock}</span>
                      <span className="mx-1 text-slate-300">➔</span>
                      <span className="font-bold text-slate-800">{log.newStock}</span>
                    </td>
                    <td className="px-5 py-3.5 text-xs text-slate-600 max-w-md">{log.reason || '-'}</td>
                    <td className="px-5 py-3.5 text-right whitespace-nowrap text-xs text-slate-700 font-medium">{log.operator || '系統'}</td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
