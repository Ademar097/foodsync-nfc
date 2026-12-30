import React, { useState, useEffect, useRef, useCallback } from 'react';
import Navbar from './components/Navbar';
import DashboardOverview from './components/DashboardOverview';
import InventoryTable from './components/InventoryTable';
import LogsTable from './components/LogsTable';
import NfcHub from './components/NfcHub';
import PrepManager from './components/PrepManager';
import ItemModal from './components/ItemModal';
import StockAdjustModal from './components/StockAdjustModal';
import NfcModal from './components/NfcModal';
import NfcQuickView from './components/NfcQuickView';
import QRCode from 'qrcode';

import {
  fetchDashboard,
  fetchTunnelUrl,
  fetchContainers,
  createContainer,
  updateContainer,
  toggleContainerMode,
  deleteContainer,
  submitReceive,
  submitStocktake,
  weighUnit,
  updateUnitStatus,
  fetchPrep,
  createPrep,
  updatePrep,
  deletePrep,
  createPrepTemplate,
  deletePrepTemplate,
  fetchTags,
  generateTags,
  unbindTag,
  fetchItems,
  fetchLogs,
  createItem,
  updateItem,
  deleteItem,
  adjustStock,
  fetchSettings,
  updateSettings,
  verifyPin,
  getSavedPin,
  savePin,
  subscribeEvents
} from './services/api';

import { CheckCircle2, AlertCircle, X, Smartphone, Copy, Check, Lock, ShieldCheck } from 'lucide-react';

export default function App() {
  if (window.location.pathname === '/q') {
    return <NfcQuickView />;
  }
  return <AdminDashboardApp />;
}

function AdminDashboardApp() {
  const [currentTab, setCurrentTab] = useState('dashboard');
  const [tunnelUrl, setTunnelUrl] = useState('');
  const [sseConnected, setSseConnected] = useState(false);
  const [lastSyncedAt, setLastSyncedAt] = useState('');

  const [pinEnabled, setPinEnabled] = useState(false);
  const [storePin, setStorePin] = useState(getSavedPin());
  const [securityModalOpen, setSecurityModalOpen] = useState(false);
  const [pinDraft, setPinDraft] = useState('');
  const [pinAuthModalOpen, setPinAuthModalOpen] = useState(false);
  const [pinAuthInput, setPinAuthInput] = useState('');
  const [pinAuthError, setPinAuthError] = useState('');

  const [dashboardData, setDashboardData] = useState({
    taipeiDate: '',
    totalItems: 0,
    lowStockCount: 0,
    todayLogsCount: 0,
    todayReceiveCount: 0,
    todayStocktakeCount: 0,
    containersCount: 0,
    checkedContainersToday: 0,
    activePrepCount: 0,
    activeBottleCount: 0,
    expiredCount: 0,
    expiringSoonCount: 0,
    expiryAlerts: [],
    urgentRestockList: []
  });

  const [categories, setCategories] = useState([]);
  const [items, setItems] = useState([]);
  const [logs, setLogs] = useState([]);
  const [prepBatches, setPrepBatches] = useState([]);
  const [prepTemplates, setPrepTemplates] = useState([]);
  const [tagPoolData, setTagPoolData] = useState({ total: 0, boundCount: 0, unboundCount: 0, tags: [] });

  // Modals state
  const [itemModalOpen, setItemModalOpen] = useState(false);
  const [editingItem, setEditingItem] = useState(null);

  const [adjustModalOpen, setAdjustModalOpen] = useState(false);
  const [adjustingItem, setAdjustingItem] = useState(null);
  const [adjustInitialType, setAdjustInitialType] = useState('inbound');
  const [adjustInitialAmount, setAdjustInitialAmount] = useState(1);

  const [nfcModalOpen, setNfcModalOpen] = useState(false);
  const [nfcTarget, setNfcTarget] = useState(null);

  // Phone Pairing QR Modal
  const [phoneQrModalOpen, setPhoneQrModalOpen] = useState(false);
  const [phoneQrInfo, setPhoneQrInfo] = useState({ url: '', pairingPayload: '', title: '' });
  const [phoneQrDataUrl, setPhoneQrDataUrl] = useState('');
  const [copiedPhoneUrl, setCopiedPhoneUrl] = useState(false);

  const [toast, setToast] = useState(null);
  const toastTimerRef = useRef(null);

  const showToast = useCallback((message, type = 'success') => {
    setToast({ message, type });
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToast(null), 3500);
  }, []);

  useEffect(() => () => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
  }, []);

  const loadAllData = useCallback(async () => {
    try {
      const [dashRes, catRes, itemsRes, logsRes, prepRes, tagsRes, settingsRes] = await Promise.all([
        fetchDashboard().catch(() => null),
        fetchContainers().catch(() => null),
        fetchItems().catch(() => null),
        fetchLogs().catch(() => null),
        fetchPrep({ status: 'all' }).catch(() => null),
        fetchTags('all').catch(() => null),
        fetchSettings().catch(() => null)
      ]);

      if (dashRes) setDashboardData(dashRes);
      if (catRes) setCategories(catRes);
      if (itemsRes) setItems(itemsRes);
      if (logsRes) setLogs(logsRes);
      if (prepRes) {
        setPrepBatches(prepRes.batches || []);
        setPrepTemplates(prepRes.templates || []);
      }
      if (tagsRes) setTagPoolData(tagsRes);
      if (settingsRes) {
        setPinEnabled(Boolean(settingsRes.pinEnabled));
        if (settingsRes.authorized && settingsRes.storePin) setStorePin(settingsRes.storePin);
        else if (!settingsRes.pinEnabled) setStorePin('');
      }
      setLastSyncedAt(new Date().toLocaleTimeString('zh-TW', { hour12: false }));
    } catch (err) {
      console.error('Failed to load data:', err);
    }
  }, []);

  const checkTunnelUrl = useCallback(async () => {
    try {
      const res = await fetchTunnelUrl();
      if (res && res.url) setTunnelUrl(res.url);
    } catch (_) {}
  }, []);

  useEffect(() => {
    loadAllData();
    checkTunnelUrl();

    const unsubscribe = subscribeEvents(
      (evt) => {
        if (evt?.type === 'tunnel_updated') checkTunnelUrl();
        loadAllData();
      },
      (connected) => setSseConnected(connected)
    );

    const fallbackInterval = setInterval(loadAllData, 30000);
    return () => {
      unsubscribe();
      clearInterval(fallbackInterval);
    };
  }, [loadAllData, checkTunnelUrl]);

  useEffect(() => {
    const interval = setInterval(checkTunnelUrl, tunnelUrl ? 20000 : 3000);
    return () => clearInterval(interval);
  }, [tunnelUrl, checkTunnelUrl]);

  const buildPairingPayload = useCallback((baseUrl) => {
    const clean = (baseUrl || window.location.origin).replace(/\/+$/, '');
    const activePin = pinEnabled ? (storePin || getSavedPin()) : '';
    return activePin ? `FS_SERVER:${clean}?pin=${encodeURIComponent(activePin)}` : `FS_SERVER:${clean}`;
  }, [pinEnabled, storePin]);

  const handleApiError = (err, prefix) => {
    if (err?.pinRequired || err?.status === 401) {
      setPinAuthError('此操作需要輸入店內安全 PIN 碼');
      setPinAuthModalOpen(true);
      return;
    }
    showToast(`${prefix}：${err.message}`, 'error');
  };

  const handleShowQr = async ({ url, title }) => {
    try {
      const pairingPayload = buildPairingPayload(url);
      const dataUrl = await QRCode.toDataURL(pairingPayload, {
        width: 240,
        margin: 2,
        color: { dark: '#0f172a', light: '#ffffff' }
      });
      setPhoneQrDataUrl(dataUrl);
      setPhoneQrInfo({ url, pairingPayload, title });
      setPhoneQrModalOpen(true);
    } catch (err) {
      console.error(err);
    }
  };

  const handleSaveSecurityPin = async (e) => {
    e.preventDefault();
    try {
      const res = await updateSettings({ storePin: pinDraft.trim() });
      savePin(res.storePin);
      setStorePin(res.storePin);
      setPinEnabled(Boolean(res.pinEnabled));
      setSecurityModalOpen(false);
      showToast(res.pinEnabled ? '已啟用店內安全 PIN 碼保護' : '已關閉安全 PIN 碼保護');
      loadAllData();
    } catch (err) {
      handleApiError(err, '儲存安全設定失敗');
    }
  };

  const handleVerifyAuthPin = async (e) => {
    e.preventDefault();
    setPinAuthError('');
    try {
      await verifyPin(pinAuthInput.trim());
      savePin(pinAuthInput.trim());
      setStorePin(pinAuthInput.trim());
      setPinAuthInput('');
      setPinAuthModalOpen(false);
      showToast('PIN 碼驗證成功');
      loadAllData();
    } catch (err) {
      setPinAuthError(err.message || 'PIN 碼錯誤');
    }
  };

  // Item CRUD
  const handleSaveItem = async (formData) => {
    try {
      if (editingItem) {
        await updateItem(editingItem.id, formData);
        showToast(`已成功更新品項：${formData.name}`);
      } else {
        const created = await createItem(formData);
        showToast(`已建立新品項：${created.name} (${created.id})`);
      }
      setItemModalOpen(false);
      setEditingItem(null);
      loadAllData();
    } catch (err) {
      handleApiError(err, '儲存品項失敗');
    }
  };

  const handleDeleteItem = async (item) => {
    if (!window.confirm(`確定要刪除物料「${item.name} (${item.id})」與其底下所有細項嗎？`)) return;
    try {
      await deleteItem(item.id);
      showToast(`品項已刪除：${item.name}`);
      loadAllData();
    } catch (err) {
      handleApiError(err, '刪除品項失敗');
    }
  };

  const handleConfirmAdjust = async (itemId, adjustData) => {
    try {
      const res = await adjustStock(itemId, adjustData);
      showToast(`庫存已更新：${res.item.name} → ${res.item.stock} ${res.item.unit}`);
      setAdjustModalOpen(false);
      setAdjustingItem(null);
      loadAllData();
    } catch (err) {
      handleApiError(err, '庫存調整失敗');
    }
  };

  // Container CRUD & Detail Mode Toggle
  const handleCreateCategory = async (catData) => {
    try {
      const created = await createContainer(catData);
      showToast(`已新增分區：${created.code} ${created.name}`);
      loadAllData();
      return true;
    } catch (err) {
      handleApiError(err, '新增分區失敗');
      return false;
    }
  };

  const handleUpdateCategory = async (code, catData) => {
    try {
      const updated = await updateContainer(code, catData);
      showToast(`已更新分區：${updated.code} ${updated.name}`);
      loadAllData();
    } catch (err) {
      handleApiError(err, '更新分區失敗');
    }
  };

  const handleToggleContainerMode = async (code, modePatch) => {
    try {
      const updated = await toggleContainerMode(code, modePatch);
      const label = modePatch.detailMode !== undefined
        ? `細項盤點模式已${updated.detailMode ? '開啟' : '關閉'}`
        : `進貨預設細項已${updated.receiveDetailMode ? '開啟' : '關閉'}`;
      showToast(`[${updated.code} ${updated.name}] ${label}`);
      loadAllData();
    } catch (err) {
      handleApiError(err, '切換模式失敗');
    }
  };

  const handleDeleteCategory = async (cat) => {
    const code = cat.code || cat.id;
    if (!window.confirm(`確定要刪除固定分區「${code}: ${cat.name}」嗎？`)) return;
    try {
      await deleteContainer(code);
      showToast(`已刪除分區：${code}`);
      loadAllData();
    } catch (err) {
      handleApiError(err, '刪除分區失敗');
    }
  };

  // Receive / Stocktake / Bottle Weighing
  const handleReceive = async (payload) => {
    try {
      const res = await submitReceive(payload);
      showToast(res.message || '進貨入庫已同步！');
      loadAllData();
      return res;
    } catch (err) {
      handleApiError(err, '進貨入庫失敗');
      return null;
    }
  };

  const handleStocktake = async (payload) => {
    try {
      const res = await submitStocktake(payload);
      showToast(res.message || '每日盤點已同步！');
      loadAllData();
      return res;
    } catch (err) {
      handleApiError(err, '每日盤點送出失敗');
      return null;
    }
  };

  const handleWeighUnit = async (unitId, payload) => {
    try {
      const res = await weighUnit(unitId, payload);
      showToast(res.message || '秤重已同步！');
      loadAllData();
      return res;
    } catch (err) {
      handleApiError(err, '秤重送出失敗');
      return null;
    }
  };

  const handleUpdateUnitStatus = async (unitId, payload) => {
    try {
      const res = await updateUnitStatus(unitId, payload);
      showToast(res.message || '細項狀態已更新！');
      loadAllData();
      return res;
    } catch (err) {
      handleApiError(err, '更新細項失敗');
      return null;
    }
  };

  // Prep Handlers
  const handleCreatePrep = async (payload) => {
    try {
      const res = await createPrep(payload);
      showToast(res.message || '已建立備料紀錄！');
      loadAllData();
      return res;
    } catch (err) {
      handleApiError(err, '建立備料失敗');
      return null;
    }
  };

  const handleUpdatePrep = async (prepId, payload) => {
    try {
      const res = await updatePrep(prepId, payload);
      showToast(res.message || '備料已更新！');
      loadAllData();
      return res;
    } catch (err) {
      handleApiError(err, '更新備料失敗');
      return null;
    }
  };

  const handleDeletePrep = async (prepId) => {
    try {
      await deletePrep(prepId);
      showToast(`已刪除備料 (${prepId})`);
      loadAllData();
    } catch (err) {
      handleApiError(err, '刪除備料失敗');
    }
  };

  const handleCreatePrepTemplate = async (payload) => {
    try {
      await createPrepTemplate(payload);
      showToast(`已新增備料範本：${payload.name}`);
      loadAllData();
      return true;
    } catch (err) {
      handleApiError(err, '新增範本失敗');
      return false;
    }
  };

  const handleDeletePrepTemplate = async (id) => {
    try {
      await deletePrepTemplate(id);
      showToast('已移除備料範本');
      loadAllData();
    } catch (err) {
      handleApiError(err, '刪除範本失敗');
    }
  };

  // Pre-printed Tag Pool Handlers
  const handleGenerateTags = async (payload) => {
    try {
      const res = await generateTags(payload);
      showToast(res.message || '已批量生成預製貼紙');
      loadAllData();
      return res.created || [];
    } catch (err) {
      handleApiError(err, '生成預製貼紙失敗');
      return [];
    }
  };

  const handleUnbindTag = async (tagCode) => {
    try {
      const res = await unbindTag(tagCode);
      showToast(res.message || `貼紙 FS:${tagCode} 已解綁`);
      loadAllData();
    } catch (err) {
      handleApiError(err, '解除綁定失敗');
    }
  };

  const expiryAlertCount = (dashboardData.expiredCount || 0) + (dashboardData.expiringSoonCount || 0);

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-800">
      {toast && (
        <div className={`fixed top-16 right-5 z-50 px-4 py-3 rounded-xl shadow-xl border text-sm font-medium flex items-center gap-2 ${
          toast.type === 'error'
            ? 'bg-rose-900 text-white border-rose-700'
            : 'bg-slate-900 text-white border-slate-700'
        }`}>
          {toast.type === 'error' ? (
            <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
          ) : (
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          )}
          <span>{toast.message}</span>
        </div>
      )}

      <Navbar
        currentTab={currentTab}
        setCurrentTab={setCurrentTab}
        tunnelUrl={tunnelUrl}
        sseConnected={sseConnected}
        lastSyncedAt={lastSyncedAt}
        pinEnabled={pinEnabled}
        onRefresh={loadAllData}
        onShowQr={handleShowQr}
        onOpenSecurity={() => {
          setPinDraft(storePin || getSavedPin() || '');
          setSecurityModalOpen(true);
        }}
        lowStockCount={dashboardData.lowStockCount}
        expiryAlertCount={expiryAlertCount}
        containersCount={categories.length}
        checkedContainersToday={dashboardData.checkedContainersToday || 0}
        activePrepCount={dashboardData.activePrepCount || 0}
      />

      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-6">
        {currentTab === 'dashboard' && (
          <DashboardOverview
            dashboardData={dashboardData}
            categories={categories}
            tunnelUrl={tunnelUrl}
            pairingPayload={buildPairingPayload(tunnelUrl || window.location.origin)}
            pinEnabled={pinEnabled}
            onOpenAdjust={(item, type, amount) => {
              setAdjustingItem(item);
              setAdjustInitialType(type);
              setAdjustInitialAmount(amount);
              setAdjustModalOpen(true);
            }}
            onNavigateTab={(tab) => setCurrentTab(tab)}
          />
        )}

        {currentTab === 'nfc' && (
          <NfcHub
            categories={categories}
            items={items}
            tagPoolData={tagPoolData}
            onCreateCategory={handleCreateCategory}
            onUpdateCategory={handleUpdateCategory}
            onToggleContainerMode={handleToggleContainerMode}
            onDeleteCategory={handleDeleteCategory}
            onSubmitReceive={handleReceive}
            onSubmitStocktake={handleStocktake}
            onWeighUnit={handleWeighUnit}
            onUpdateUnitStatus={handleUpdateUnitStatus}
            onGenerateTags={handleGenerateTags}
            onUnbindTag={handleUnbindTag}
            onOpenNfc={(target) => {
              setNfcTarget(target);
              setNfcModalOpen(true);
            }}
          />
        )}

        {currentTab === 'inventory' && (
          <InventoryTable
            items={items}
            categories={categories}
            onOpenAdd={() => {
              setEditingItem(null);
              setItemModalOpen(true);
            }}
            onOpenEdit={(item) => {
              setEditingItem(item);
              setItemModalOpen(true);
            }}
            onDelete={handleDeleteItem}
            onQuickInlineAdjust={handleConfirmAdjust}
            onOpenAdjust={(item, type = 'inbound', amount = 1) => {
              setAdjustingItem(item);
              setAdjustInitialType(type);
              setAdjustInitialAmount(amount);
              setAdjustModalOpen(true);
            }}
            onWeighUnit={handleWeighUnit}
            onUpdateUnitStatus={handleUpdateUnitStatus}
            onOpenNfc={(target) => {
              setNfcTarget(target);
              setNfcModalOpen(true);
            }}
          />
        )}

        {currentTab === 'prep' && (
          <PrepManager
            batches={prepBatches}
            templates={prepTemplates}
            categories={categories}
            taipeiDate={dashboardData.taipeiDate}
            onCreatePrep={handleCreatePrep}
            onUpdatePrep={handleUpdatePrep}
            onDeletePrep={handleDeletePrep}
            onCreateTemplate={handleCreatePrepTemplate}
            onDeleteTemplate={handleDeletePrepTemplate}
            onOpenNfc={(target) => {
              setNfcTarget(target);
              setNfcModalOpen(true);
            }}
          />
        )}

        {currentTab === 'logs' && <LogsTable logs={logs} />}
      </main>

      <footer className="bg-white border-t border-slate-200 py-4 text-xs text-slate-500 text-center">
        <div className="max-w-7xl mx-auto px-4 flex flex-col sm:flex-row items-center justify-between gap-2">
          <span>FOODSYNC v3（分區細項開關 · 酒吧秤重自動扣瓶重 · 進貨到期日 · 備料製作/到期日 · 雙向即時同步）</span>
          <span className="font-mono">Port 5173 (Proxy /api → 3001)</span>
        </div>
      </footer>

      <ItemModal
        isOpen={itemModalOpen}
        onClose={() => {
          setItemModalOpen(false);
          setEditingItem(null);
        }}
        onSave={handleSaveItem}
        item={editingItem}
        categories={categories}
      />

      <StockAdjustModal
        isOpen={adjustModalOpen}
        onClose={() => {
          setAdjustModalOpen(false);
          setAdjustingItem(null);
        }}
        onConfirm={handleConfirmAdjust}
        item={adjustingItem}
        initialType={adjustInitialType}
        initialAmount={adjustInitialAmount}
      />

      <NfcModal
        isOpen={nfcModalOpen}
        onClose={() => {
          setNfcModalOpen(false);
          setNfcTarget(null);
        }}
        target={nfcTarget}
        tunnelUrl={tunnelUrl}
      />

      {/* Server Pairing QR Modal */}
      {phoneQrModalOpen && (
        <div className="fixed inset-0 z-50 overflow-y-auto bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-sm w-full p-6 text-center shadow-2xl border border-slate-200 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-slate-900 text-sm flex items-center gap-1.5">
                <Smartphone className="w-4 h-4 text-emerald-600" />
                {phoneQrInfo.title || '手機 App 掃碼配對伺服器'}
              </h3>
              <button onClick={() => setPhoneQrModalOpen(false)} className="p-1 text-slate-400 hover:text-slate-600 rounded-lg">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="flex justify-center p-3 bg-slate-50 rounded-xl border border-slate-200">
              <img src={phoneQrDataUrl} alt="Server Pairing QR Code" className="w-52 h-52 rounded-lg shadow-sm" />
            </div>
            <div className="space-y-2 text-left">
              <p className="text-xs text-slate-500 text-center">
                打開 Android App 點選右上角「掃碼連線」，掃描此 QR 即可綁定伺服器並開啟雙向即時同步：
              </p>
              <div className="flex items-center gap-2">
                <input type="text" readOnly value={phoneQrInfo.url} className="w-full px-2.5 py-1.5 text-xs font-mono bg-slate-100 border border-slate-200 rounded-lg select-all" />
                <button
                  onClick={() => {
                    navigator.clipboard.writeText(phoneQrInfo.url);
                    setCopiedPhoneUrl(true);
                    setTimeout(() => setCopiedPhoneUrl(false), 2000);
                  }}
                  className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg text-xs font-semibold shrink-0"
                >
                  {copiedPhoneUrl ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Security PIN Settings Modal */}
      {securityModalOpen && (
        <div className="fixed inset-0 z-50 overflow-y-auto bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-sm w-full shadow-2xl border border-slate-200 overflow-hidden">
            <div className="px-5 py-4 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
              <h3 className="font-bold text-slate-900 text-sm flex items-center gap-1.5">
                <ShieldCheck className="w-4 h-4 text-emerald-600" />
                外網安全 PIN 碼設定（選配）
              </h3>
              <button onClick={() => setSecurityModalOpen(false)} className="p-1 text-slate-400 hover:text-slate-600 rounded-lg">
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSaveSecurityPin} className="p-5 space-y-4">
              <p className="text-xs text-slate-600">設定後，所有寫入與盤點異動都需要安全 PIN 碼（留空儲存即停用）。</p>
              <input
                type="text"
                value={pinDraft}
                onChange={(e) => setPinDraft(e.target.value)}
                placeholder="例如：2026 或留空停用"
                className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg focus:ring-2 focus:ring-emerald-500 focus:outline-none"
              />
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setSecurityModalOpen(false)} className="px-3.5 py-2 text-xs text-slate-600 border border-slate-200 rounded-lg">取消</button>
                <button type="submit" className="px-4 py-2 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-500 rounded-lg">儲存設定</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* PIN Auth Prompt */}
      {pinAuthModalOpen && (
        <div className="fixed inset-0 z-50 overflow-y-auto bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-sm w-full shadow-2xl border border-slate-200 overflow-hidden">
            <div className="px-5 py-4 bg-amber-50 border-b border-amber-200 flex items-center justify-between">
              <h3 className="font-bold text-slate-900 text-sm flex items-center gap-1.5">
                <Lock className="w-4 h-4 text-amber-600" />
                請輸入店內安全 PIN 碼
              </h3>
              <button onClick={() => setPinAuthModalOpen(false)} className="p-1 text-slate-400 hover:text-slate-600 rounded-lg">
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleVerifyAuthPin} className="p-5 space-y-4">
              {pinAuthError && <div className="p-2.5 text-xs bg-rose-50 border border-rose-200 text-rose-700 rounded-lg">{pinAuthError}</div>}
              <input
                type="password"
                autoFocus
                value={pinAuthInput}
                onChange={(e) => setPinAuthInput(e.target.value)}
                placeholder="輸入店內 PIN 碼"
                className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg"
              />
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setPinAuthModalOpen(false)} className="px-3.5 py-2 text-xs text-slate-600 border border-slate-200 rounded-lg">取消</button>
                <button type="submit" className="px-4 py-2 text-xs font-bold text-white bg-amber-600 hover:bg-amber-500 rounded-lg">解鎖</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
