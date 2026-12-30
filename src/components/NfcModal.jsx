import React, { useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import { X, Copy, Check, ExternalLink, Nfc, ShieldCheck, Smartphone, Printer } from 'lucide-react';

export default function NfcModal({
  isOpen,
  onClose,
  target = null, // { type: 'category' | 'unit' | 'prep', code, category?, unit?, prep? }
  tunnelUrl = ''
}) {
  const [copied, setCopied] = useState(false);
  const [qrMode, setQrMode] = useState('permanent');
  const canvasRef = useRef(null);

  const code = target?.code || '';
  const type = target?.type || 'category';
  const baseUrl = tunnelUrl || window.location.origin;
  const permanentPayload = `FS:${code}`;
  const queryKey = type === 'unit' ? 'u' : type === 'prep' ? 'p' : 'c';
  const webUrl = `${baseUrl}/q?${queryKey}=${code}`;
  const activePayload = qrMode === 'permanent' ? permanentPayload : webUrl;

  useEffect(() => {
    if (!isOpen || !target || !canvasRef.current || !activePayload) return;
    QRCode.toCanvas(
      canvasRef.current,
      activePayload,
      { width: 196, margin: 2, color: { dark: '#0f172a', light: '#ffffff' } },
      (err) => { if (err) console.error(err); }
    );
  }, [activePayload, isOpen, target]);

  if (!isOpen || !target) return null;

  const byteLength = new TextEncoder().encode(permanentPayload).length;
  const labelName = type === 'pool'
    ? (target.poolTag?.status === 'bound' ? target.poolTag.targetLabel : `預製空白貼紙 ${code}`)
    : type === 'unit'
    ? target.unit?.itemName || code
    : type === 'prep'
    ? target.prep?.name || code
    : target.category?.name || code;

  const subMeta = type === 'pool'
    ? (target.poolTag?.status === 'bound' ? `已綁定 (${target.poolTag.targetType}) ｜ 代碼 ${permanentPayload}` : '空白預製貼紙 · 用手機 App 掃描立即綁定！')
    : type === 'prep'
    ? `製作日：${target.prep?.madeDate || '-'} ｜ 到期日：${target.prep?.expiryDate || '-'}`
    : type === 'unit'
    ? `${target.unit?.unitKind === 'bottle' ? '單瓶秤重貼紙' : '進貨批次'}${target.unit?.expiryDate ? ` ｜ 到期日：${target.unit.expiryDate}` : ''}`
    : target.category?.desc || '固定分區永久貼紙';

  const typeTitle = type === 'pool' ? '預製 QR / NFC 貼紙' : type === 'prep' ? '備料效期貼紙' : type === 'unit' ? '單瓶／細項貼紙' : '固定分區貼紙';

  const handleCopy = () => {
    navigator.clipboard.writeText(activePayload);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handlePrintSingle = async () => {
    try {
      const qrImg = await QRCode.toDataURL(permanentPayload, { width: 260, margin: 1, color: { dark: '#0f172a', light: '#ffffff' } });
      const printWin = window.open('', '_blank', 'width=480,height=540');
      if (!printWin) return;
      printWin.document.write(`<!doctype html><html lang="zh-TW"><head><meta charset="UTF-8"><title>列印貼紙 ${permanentPayload}</title>
        <style>
          body { font-family: system-ui, sans-serif; display: flex; justify-content: center; padding: 24px; }
          .sticker { border: 2px dashed #64748b; border-radius: 16px; padding: 20px 24px; text-align: center; width: 270px; }
          .code { display: inline-block; font-family: monospace; font-size: 18px; font-weight: 800; background: #f1f5f9; padding: 4px 14px; border-radius: 999px; margin-bottom: 10px; }
          img { width: 196px; height: 196px; display: block; margin: 0 auto 10px; }
          .name { font-size: 18px; font-weight: 800; margin-bottom: 6px; }
          .desc { font-size: 12px; color: #334155; font-weight: 600; }
        </style></head><body>
        <div class="sticker">
          <div class="code">${permanentPayload}</div>
          <img src="${qrImg}" />
          <div class="name">${labelName}</div>
          <div class="desc">${subMeta}</div>
        </div>
        <script>window.onload = () => window.print();</script>
        </body></html>`);
      printWin.document.close();
    } catch (err) {
      console.error(err);
    }
  };

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl max-w-md w-full shadow-2xl border border-slate-200 overflow-hidden">
        <div className="px-6 py-4 bg-purple-50/60 border-b border-purple-100 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="p-2 bg-purple-600 text-white rounded-xl"><Nfc className="w-5 h-5" /></div>
            <div>
              <h3 className="text-base font-bold text-slate-900">{typeTitle}：{labelName}</h3>
              <p className="text-xs text-purple-700 font-medium">永久代碼：<span className="font-mono font-bold">{permanentPayload}</span></p>
            </div>
          </div>
          <button onClick={onClose} className="p-1.5 text-slate-400 hover:text-slate-600 rounded-lg"><X className="w-5 h-5" /></button>
        </div>

        <div className="p-6 space-y-4">
          <div className="grid grid-cols-2 gap-1.5 p-1 bg-slate-100 rounded-xl text-xs font-bold">
            <button type="button" onClick={() => setQrMode('permanent')} className={`py-1.5 rounded-lg ${qrMode === 'permanent' ? 'bg-white text-purple-700 shadow-sm' : 'text-slate-600'}`}>
              App 永久貼紙 ({permanentPayload})
            </button>
            <button type="button" onClick={() => setQrMode('web')} className={`py-1.5 rounded-lg ${qrMode === 'web' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'}`}>
              瀏覽器免裝 App 網址
            </button>
          </div>

          <div className="flex flex-col items-center justify-center bg-slate-50 p-4 rounded-xl border border-slate-200">
            <canvas ref={canvasRef} className="rounded-lg shadow-sm border border-slate-100 bg-white" />
            <span className="text-xs font-semibold text-slate-700 mt-2">{subMeta}</span>
            <span className="text-[11px] text-slate-400 mt-1 flex items-center gap-1">
              <Smartphone className="w-3.5 h-3.5" /> 使用 Android App 直接掃描即可開啟
            </span>
          </div>

          <div className="flex items-center gap-2">
            <input type="text" readOnly value={activePayload} className="w-full px-3 py-2 text-xs font-mono bg-slate-50 border border-slate-200 rounded-lg select-all text-slate-800" />
            <button onClick={handleCopy} className="px-3 py-2 bg-purple-600 hover:bg-purple-500 text-white rounded-lg text-xs font-semibold shrink-0 flex items-center gap-1">
              {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              {copied ? '已複製' : '複製'}
            </button>
          </div>

          <div className="p-3 bg-purple-50 rounded-xl border border-purple-100 text-xs text-purple-900 flex items-center justify-between font-medium">
            <span className="flex items-center gap-1"><ShieldCheck className="w-4 h-4 text-purple-600" /> NFC 容量檢查</span>
            <span className="font-mono font-bold text-purple-700">{byteLength} Bytes / 144 Bytes</span>
          </div>

          <div className="pt-1 flex items-center justify-between gap-2">
            <button type="button" onClick={handlePrintSingle} className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold rounded-lg">
              <Printer className="w-3.5 h-3.5" /> 列印此貼紙
            </button>
            <a href={`/q?${queryKey}=${code}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 px-3 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-medium rounded-lg">
              <ExternalLink className="w-3.5 h-3.5" /> 預覽 /q
            </a>
          </div>
        </div>
      </div>
    </div>
  );
}
