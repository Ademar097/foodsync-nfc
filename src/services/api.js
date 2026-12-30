const BASE_URL = '/api';
const PIN_STORAGE_KEY = 'foodsync_api_pin';

export function getSavedPin() {
  try {
    return localStorage.getItem(PIN_STORAGE_KEY) || '';
  } catch (_) {
    return '';
  }
}

export function savePin(pin) {
  try {
    const clean = (pin || '').trim();
    if (clean) localStorage.setItem(PIN_STORAGE_KEY, clean);
    else localStorage.removeItem(PIN_STORAGE_KEY);
  } catch (_) {}
}

function buildHeaders(extra = {}) {
  const headers = { ...extra };
  const pin = getSavedPin();
  if (pin) headers['X-API-PIN'] = pin;
  return headers;
}

async function parseResponse(res, fallbackMsg) {
  let body = null;
  try {
    body = await res.json();
  } catch (_) {}

  if (!res.ok) {
    const err = new Error(body?.error || fallbackMsg);
    err.status = res.status;
    err.pinRequired = Boolean(body?.pinRequired);
    throw err;
  }
  return body;
}

export function subscribeEvents(onUpdate, onStatusChange) {
  if (typeof EventSource === 'undefined') return () => {};
  let es = null;
  let closed = false;
  let retryTimer = null;

  const connect = () => {
    if (closed) return;
    es = new EventSource(`${BASE_URL}/events`);
    es.addEventListener('connected', () => onStatusChange?.(true));
    es.addEventListener('update', (ev) => {
      try {
        const payload = JSON.parse(ev.data);
        onUpdate?.(payload);
      } catch (_) {
        onUpdate?.({ type: 'unknown' });
      }
    });
    es.onerror = () => {
      onStatusChange?.(false);
      es?.close();
      if (!closed) {
        retryTimer = setTimeout(connect, 3000);
      }
    };
  };

  connect();
  return () => {
    closed = true;
    if (retryTimer) clearTimeout(retryTimer);
    es?.close();
  };
}

export async function fetchTunnelUrl() {
  const res = await fetch(`${BASE_URL}/tunnel-url`);
  return parseResponse(res, '無法取得 Tunnel 網址');
}

export async function fetchSettings() {
  const res = await fetch(`${BASE_URL}/settings`, { headers: buildHeaders() });
  return parseResponse(res, '無法讀取系統設定');
}

export async function verifyPin(pin) {
  const res = await fetch(`${BASE_URL}/auth/verify`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pin }),
  });
  return parseResponse(res, 'PIN 碼驗證失敗');
}

export async function updateSettings(data) {
  const res = await fetch(`${BASE_URL}/settings`, {
    method: 'PUT',
    headers: buildHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(data),
  });
  return parseResponse(res, '更新設定失敗');
}

export async function fetchDashboard() {
  const res = await fetch(`${BASE_URL}/dashboard`);
  return parseResponse(res, '無法載入儀表板資料');
}

// 固定分區 / 容器 API
export async function fetchContainers() {
  const res = await fetch(`${BASE_URL}/containers`);
  return parseResponse(res, '無法載入分區清單');
}
export const fetchCategories = fetchContainers;

export async function createContainer(data) {
  const res = await fetch(`${BASE_URL}/containers`, {
    method: 'POST',
    headers: buildHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(data),
  });
  return parseResponse(res, '新增分區失敗');
}

export async function updateContainer(code, data) {
  const res = await fetch(`${BASE_URL}/containers/${encodeURIComponent(code)}`, {
    method: 'PUT',
    headers: buildHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(data),
  });
  return parseResponse(res, '更新分區失敗');
}

export async function toggleContainerMode(code, data) {
  const res = await fetch(`${BASE_URL}/containers/${encodeURIComponent(code)}/mode`, {
    method: 'PATCH',
    headers: buildHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(data),
  });
  return parseResponse(res, '切換細項模式失敗');
}

export async function deleteContainer(code) {
  const res = await fetch(`${BASE_URL}/containers/${encodeURIComponent(code)}`, {
    method: 'DELETE',
    headers: buildHeaders(),
  });
  return parseResponse(res, '刪除分區失敗');
}

export async function fetchContainerItems(code, mode = '') {
  const query = mode ? `?mode=${encodeURIComponent(mode)}` : '';
  const res = await fetch(`${BASE_URL}/containers/${encodeURIComponent(code)}/items${query}`);
  return parseResponse(res, '無法載入分區物料清單');
}

// 進貨入庫（簡易 + 細項到期日 / 逐瓶建檔）
export async function submitReceive(payload) {
  const res = await fetch(`${BASE_URL}/inventory/receive`, {
    method: 'POST',
    headers: buildHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(payload),
  });
  return parseResponse(res, '送出進貨入庫失敗');
}

// 每日盤點（一般總量）
export async function submitStocktake(payload) {
  const res = await fetch(`${BASE_URL}/inventory/stocktake`, {
    method: 'POST',
    headers: buildHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(payload),
  });
  return parseResponse(res, '送出每日盤點失敗');
}
export const submitQuickCheck = submitStocktake;

// 單瓶 / 細項批次 API + 酒吧量秤扣重
export async function fetchUnits(params = {}) {
  const query = new URLSearchParams();
  if (params.containerCode) query.append('containerCode', params.containerCode);
  if (params.itemId) query.append('itemId', params.itemId);
  if (params.status) query.append('status', params.status);
  const url = `${BASE_URL}/units${query.toString() ? `?${query.toString()}` : ''}`;
  const res = await fetch(url);
  return parseResponse(res, '無法載入細項清單');
}

export async function weighUnit(unitId, payload) {
  const res = await fetch(`${BASE_URL}/units/${encodeURIComponent(unitId)}/weigh`, {
    method: 'POST',
    headers: buildHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(payload),
  });
  return parseResponse(res, '秤重計算失敗');
}

export async function updateUnitStatus(unitId, payload) {
  const res = await fetch(`${BASE_URL}/units/${encodeURIComponent(unitId)}/status`, {
    method: 'POST',
    headers: buildHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(payload),
  });
  return parseResponse(res, '更新細項狀態失敗');
}

// 備料管理 API（製作日期 + 到期日）
export async function fetchPrep(params = {}) {
  const query = new URLSearchParams();
  if (params.containerCode) query.append('containerCode', params.containerCode);
  if (params.status) query.append('status', params.status);
  const url = `${BASE_URL}/prep${query.toString() ? `?${query.toString()}` : ''}`;
  const res = await fetch(url);
  return parseResponse(res, '無法載入備料清單');
}

export async function createPrep(payload) {
  const res = await fetch(`${BASE_URL}/prep`, {
    method: 'POST',
    headers: buildHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(payload),
  });
  return parseResponse(res, '建立備料失敗');
}

export async function updatePrep(prepId, payload) {
  const res = await fetch(`${BASE_URL}/prep/${encodeURIComponent(prepId)}`, {
    method: 'PUT',
    headers: buildHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(payload),
  });
  return parseResponse(res, '更新備料失敗');
}

export async function deletePrep(prepId) {
  const res = await fetch(`${BASE_URL}/prep/${encodeURIComponent(prepId)}`, {
    method: 'DELETE',
    headers: buildHeaders(),
  });
  return parseResponse(res, '刪除備料失敗');
}

export async function createPrepTemplate(payload) {
  const res = await fetch(`${BASE_URL}/prep/templates`, {
    method: 'POST',
    headers: buildHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(payload),
  });
  return parseResponse(res, '建立備料範本失敗');
}

export async function deletePrepTemplate(id) {
  const res = await fetch(`${BASE_URL}/prep/templates/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers: buildHeaders(),
  });
  return parseResponse(res, '刪除備料範本失敗');
}

// 預製空白貼紙池 (Tag Pool) + 綁定 / 解綁 API
export async function fetchTags(status = 'all') {
  const res = await fetch(`${BASE_URL}/tags?status=${encodeURIComponent(status)}`);
  return parseResponse(res, '無法載入預製貼紙池');
}

export async function generateTags(payload) {
  const res = await fetch(`${BASE_URL}/tags/generate`, {
    method: 'POST',
    headers: buildHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(payload),
  });
  return parseResponse(res, '批量生成預製貼紙失敗');
}

export async function bindTag(payload) {
  const res = await fetch(`${BASE_URL}/tags/bind`, {
    method: 'POST',
    headers: buildHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(payload),
  });
  return parseResponse(res, '綁定貼紙失敗');
}

export async function unbindTag(tagCode) {
  const res = await fetch(`${BASE_URL}/tags/${encodeURIComponent(tagCode)}/unbind`, {
    method: 'POST',
    headers: buildHeaders(),
  });
  return parseResponse(res, '解除貼紙綁定失敗');
}

// 食材 CRUD & 單筆調整
export async function fetchItems(params = {}) {
  const query = new URLSearchParams();
  if (params.containerCode || params.categoryId) {
    query.append('containerCode', params.containerCode || params.categoryId);
  }
  if (params.search) query.append('search', params.search);
  if (params.lowStockOnly) query.append('lowStockOnly', 'true');

  const url = `${BASE_URL}/items${query.toString() ? `?${query.toString()}` : ''}`;
  const res = await fetch(url);
  return parseResponse(res, '無法載入食材清單');
}

export async function createItem(data) {
  const res = await fetch(`${BASE_URL}/items`, {
    method: 'POST',
    headers: buildHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(data),
  });
  return parseResponse(res, '新增食材失敗');
}

export async function updateItem(id, data) {
  const res = await fetch(`${BASE_URL}/items/${encodeURIComponent(id)}`, {
    method: 'PUT',
    headers: buildHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(data),
  });
  return parseResponse(res, '更新食材失敗');
}

export async function deleteItem(id) {
  const res = await fetch(`${BASE_URL}/items/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers: buildHeaders(),
  });
  return parseResponse(res, '刪除食材失敗');
}

export async function adjustStock(id, { type, amount, reason, operator }) {
  const res = await fetch(`${BASE_URL}/items/${encodeURIComponent(id)}/adjust`, {
    method: 'POST',
    headers: buildHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({ type, amount, reason, operator }),
  });
  return parseResponse(res, '庫存異動失敗');
}

export async function fetchLogs(params = {}) {
  const query = new URLSearchParams();
  if (params.itemId) query.append('itemId', params.itemId);
  if (params.type) query.append('type', params.type);
  if (params.containerCode) query.append('containerCode', params.containerCode);
  if (params.limit) query.append('limit', params.limit);

  const url = `${BASE_URL}/logs${query.toString() ? `?${query.toString()}` : ''}`;
  const res = await fetch(url);
  return parseResponse(res, '無法載入異動紀錄');
}

export async function fetchNfcQuery(params = {}) {
  const query = new URLSearchParams();
  if (params.c) query.append('c', params.c);
  if (params.i) query.append('i', params.i);
  if (params.u) query.append('u', params.u);
  if (params.p) query.append('p', params.p);

  const res = await fetch(`${BASE_URL}/q?${query.toString()}`);
  return parseResponse(res, '查詢資料失敗');
}
