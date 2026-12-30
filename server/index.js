import express from 'express';
import cors from 'cors';
import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = process.env.PORT || 3001;
const DB_FILE = path.join(__dirname, 'db.json');
const TUNNEL_URL_FILE = path.join(__dirname, 'tunnel_url.txt');
const TUNNEL_LOG_FILE = path.join(__dirname, '..', '.tunnel.log');

app.use(cors());
app.use(express.json({ limit: '4mb' }));

let cachedTunnelUrl = '';
let syncSeq = 0;

// SSE 即時推送連線池（Web 後台 + 多台 Android App 同時訂閱即時同步）
const sseClients = new Set();

function broadcastUpdate(eventType, detail = {}) {
  syncSeq += 1;
  const payload = JSON.stringify({
    seq: syncSeq,
    type: eventType,
    at: new Date().toISOString(),
    detail
  });
  for (const res of sseClients) {
    try {
      res.write(`event: update\ndata: ${payload}\n\n`);
    } catch (_) {
      sseClients.delete(res);
    }
  }
}

function round2(num) {
  return Math.round((Number(num) + Number.EPSILON) * 100) / 100;
}

// 台灣時區 (Asia/Taipei, UTC+8) YYYY-MM-DD
function getTaipeiDateStr(dateInput = new Date()) {
  const d = dateInput instanceof Date ? dateInput : new Date(dateInput);
  if (isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Taipei',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(d);
}

// 計算距離到期日天數（依台灣日期）
function computeExpiryMeta(expiryDate, todayStr = getTaipeiDateStr()) {
  if (!expiryDate || typeof expiryDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(expiryDate.trim())) {
    return { daysLeft: null, expiryStatus: 'none' };
  }
  const cleanExp = expiryDate.trim();
  const t0 = Date.parse(`${todayStr}T00:00:00Z`);
  const t1 = Date.parse(`${cleanExp}T00:00:00Z`);
  if (isNaN(t0) || isNaN(t1)) return { daysLeft: null, expiryStatus: 'none' };
  const daysLeft = Math.round((t1 - t0) / 86400000);
  if (daysLeft < 0) return { daysLeft, expiryStatus: 'expired' };
  if (daysLeft <= 3) return { daysLeft, expiryStatus: 'expiring_soon' };
  return { daysLeft, expiryStatus: 'ok' };
}

function deriveStockStatus(stock, safeStock) {
  const s = Number(stock) || 0;
  const safe = Number(safeStock) || 0;
  if (s <= 0) return '已見底';
  if (safe > 0 && s <= Math.max(0.5, round2(safe * 0.25))) return '已見底';
  if (s <= safe) return '需叫貨';
  return '充足';
}

function isItemLowStock(item) {
  return (
    Number(item.stock) <= Number(item.safeStock) ||
    item.stockStatus === '需叫貨' ||
    item.stockStatus === '已見底'
  );
}

// 酒吧單瓶量秤自動扣瓶重計算
function computeWeightMetrics(item, measuredGrossG) {
  const gross = Math.max(0, round2(Number(measuredGrossG) || 0));
  const tare = Math.max(0, round2(Number(item.tareWeightG) || 0));
  const fullGross = Math.max(0, round2(Number(item.fullGrossWeightG) || 0));
  const fullNet = fullGross > tare
    ? round2(fullGross - tare)
    : Math.max(0, round2(Number(item.fullNetWeightG) || 0));
  const volumeMl = Math.max(0, round2(Number(item.bottleVolumeMl) || 0));

  const belowTare = tare > 0 && gross < tare;
  const remainingNetG = Math.max(0, round2(gross - tare));
  const ratio = fullNet > 0 ? Math.min(1, Math.max(0, remainingNetG / fullNet)) : 0;
  const remainingMl = volumeMl > 0 ? Math.round(volumeMl * ratio) : Math.round(remainingNetG);

  return {
    measuredGrossG: gross,
    tareWeightG: tare,
    fullGrossWeightG: fullGross,
    fullNetWeightG: fullNet,
    remainingNetG,
    remainingMl,
    remainingRatio: round2(ratio),
    remainingPercent: Math.round(ratio * 100),
    quantity: round2(ratio),
    belowTare
  };
}

function readDb() {
  try {
    if (!fs.existsSync(DB_FILE)) {
      return {
        settings: { storePin: '' },
        containers: [],
        items: [],
        itemUnits: [],
        prepTemplates: [],
        prepBatches: [],
        tags: [],
        logs: []
      };
    }
    const raw = fs.readFileSync(DB_FILE, 'utf-8');
    const parsed = JSON.parse(raw);

    const settings = {
      storePin: typeof parsed.settings?.storePin === 'string' ? parsed.settings.storePin.trim() : ''
    };

    const containers = (parsed.containers || parsed.categories || []).map(c => ({
      code: c.code || c.id,
      id: c.id || c.code,
      name: c.name,
      desc: c.desc || '',
      color: c.color || 'emerald',
      detailMode: Boolean(c.detailMode),
      receiveDetailMode: Boolean(c.receiveDetailMode),
      lastStocktakeAt: c.lastStocktakeAt || null,
      lastReceiveAt: c.lastReceiveAt || null
    }));

    const items = (parsed.items || []).map(it => {
      const code = it.containerCode || it.categoryId || 'c1';
      const matchedContainer = containers.find(c => c.code === code);
      const stock = round2(Number(it.stock) || 0);
      const safeStock = round2(Number(it.safeStock) || 0);
      const tareWeightG = Math.max(0, round2(Number(it.tareWeightG) || 0));
      const fullGrossWeightG = Math.max(0, round2(Number(it.fullGrossWeightG) || 0));
      const fullNetWeightG = fullGrossWeightG > tareWeightG
        ? round2(fullGrossWeightG - tareWeightG)
        : Math.max(0, round2(Number(it.fullNetWeightG) || 0));
      const bottleVolumeMl = Math.max(0, round2(Number(it.bottleVolumeMl) || 0));
      const enableWeightScale = Boolean(it.enableWeightScale || (tareWeightG > 0 && fullGrossWeightG > tareWeightG));
      const trackMode = it.trackMode === 'unit_bottle' || enableWeightScale ? 'unit_bottle' : 'bulk';

      return {
        ...it,
        stock,
        safeStock,
        containerCode: code,
        categoryId: code,
        categoryName: matchedContainer ? matchedContainer.name : (it.categoryName || code),
        stockStatus: deriveStockStatus(stock, safeStock),
        trackMode,
        enableWeightScale,
        tareWeightG,
        fullGrossWeightG,
        fullNetWeightG,
        bottleVolumeMl
      };
    });

    const itemUnits = (Array.isArray(parsed.itemUnits) ? parsed.itemUnits : []).map(u => {
      const parent = items.find(i => i.id === u.itemId);
      return {
        unitId: u.unitId,
        boundTagCode: u.boundTagCode || '',
        tagPayload: u.boundTagCode ? `FS:${u.boundTagCode}` : `FS:${u.unitId}`,
        itemId: u.itemId,
        itemName: parent ? parent.name : (u.itemName || u.itemId),
        containerCode: parent ? parent.containerCode : (u.containerCode || 'c1'),
        unitKind: u.unitKind === 'batch' ? 'batch' : 'bottle',
        status: ['sealed', 'opened', 'empty', 'expired'].includes(u.status) ? u.status : 'sealed',
        receivedAt: u.receivedAt || new Date().toISOString(),
        openedAt: u.openedAt || null,
        expiryDate: u.expiryDate || '',
        batchCode: u.batchCode || '',
        lastGrossWeightG: u.lastGrossWeightG !== undefined && u.lastGrossWeightG !== null ? round2(u.lastGrossWeightG) : null,
        remainingNetG: u.remainingNetG !== undefined && u.remainingNetG !== null ? round2(u.remainingNetG) : null,
        remainingMl: u.remainingMl !== undefined && u.remainingMl !== null ? Math.round(Number(u.remainingMl)) : null,
        remainingRatio: u.remainingRatio !== undefined && u.remainingRatio !== null ? round2(u.remainingRatio) : (u.status === 'sealed' ? 1 : 0),
        quantity: round2(Number(u.quantity) || 0),
        unit: u.unit || (parent ? parent.unit : '瓶'),
        supplier: u.supplier || (parent ? parent.supplier : ''),
        note: u.note || '',
        updatedAt: u.updatedAt || u.receivedAt || new Date().toISOString()
      };
    });

    const prepTemplates = Array.isArray(parsed.prepTemplates) ? parsed.prepTemplates : [];
    const prepBatches = (Array.isArray(parsed.prepBatches) ? parsed.prepBatches : []).map(p => ({
      prepId: p.prepId,
      boundTagCode: p.boundTagCode || '',
      tagPayload: p.boundTagCode ? `FS:${p.boundTagCode}` : `FS:${p.prepId}`,
      name: p.name,
      containerCode: p.containerCode || 'c2',
      quantity: round2(Number(p.quantity) || 0),
      unit: p.unit || '份',
      madeDate: p.madeDate || getTaipeiDateStr(p.madeAt || new Date()),
      madeAt: p.madeAt || new Date().toISOString(),
      expiryDate: p.expiryDate || '',
      maker: p.maker || '廚房人員',
      status: ['active', 'used_up', 'discarded'].includes(p.status) ? p.status : 'active',
      note: p.note || '',
      updatedAt: p.updatedAt || p.madeAt || new Date().toISOString()
    }));

    const tags = (Array.isArray(parsed.tags) ? parsed.tags : []).map(t => ({
      tagCode: String(t.tagCode || '').trim(),
      tagPayload: `FS:${String(t.tagCode || '').trim()}`,
      status: t.status === 'bound' && t.targetType && t.targetId ? 'bound' : 'unbound',
      targetType: t.targetType || null,
      targetId: t.targetId || null,
      targetLabel: t.targetLabel || '',
      createdAt: t.createdAt || new Date().toISOString(),
      boundAt: t.boundAt || null,
      updatedAt: t.updatedAt || t.createdAt || new Date().toISOString()
    }));

    return {
      settings,
      containers,
      items,
      itemUnits,
      prepTemplates,
      prepBatches,
      tags,
      logs: Array.isArray(parsed.logs) ? parsed.logs : []
    };
  } catch (err) {
    console.error('Error reading db.json:', err);
    return {
      settings: { storePin: '' },
      containers: [],
      items: [],
      itemUnits: [],
      prepTemplates: [],
      prepBatches: [],
      tags: [],
      logs: []
    };
  }
}

function writeDb(data) {
  try {
    const tempFile = `${DB_FILE}.tmp`;
    const logs = Array.isArray(data.logs) ? data.logs.slice(0, 3000) : [];
    const payload = {
      settings: {
        storePin: typeof data.settings?.storePin === 'string' ? data.settings.storePin.trim() : ''
      },
      containers: data.containers || [],
      items: data.items || [],
      itemUnits: data.itemUnits || [],
      prepTemplates: data.prepTemplates || [],
      prepBatches: data.prepBatches || [],
      tags: data.tags || [],
      logs
    };
    fs.writeFileSync(tempFile, JSON.stringify(payload, null, 2), 'utf-8');
    fs.renameSync(tempFile, DB_FILE);
    return true;
  } catch (err) {
    console.error('Error writing db.json:', err);
    return false;
  }
}

// 規範化貼紙編號（移除 FS: 前綴）
function normalizeTagCode(raw) {
  const clean = String(raw || '').trim().replace(/^fs:/i, '').trim();
  if (/^t\d+$/i.test(clean)) return clean.toUpperCase();
  if (/^uid-/i.test(clean)) return clean.toUpperCase();
  return clean;
}

// 方案 A：空瓶核銷或備料用完／報廢時，自動解除該物件綁定的預製貼紙以供重複使用
function autoUnbindTagsForTarget(db, targetType, targetId, nowIso = new Date().toISOString()) {
  const freed = [];
  (db.tags || []).forEach(t => {
    if (t.status === 'bound' && t.targetType === targetType && String(t.targetId).toLowerCase() === String(targetId).toLowerCase()) {
      t.status = 'unbound';
      t.targetType = null;
      t.targetId = null;
      t.targetLabel = '';
      t.boundAt = null;
      t.updatedAt = nowIso;
      freed.push(t.tagCode);
    }
  });
  return freed;
}

function getNextTagNumber(tags, prefix = 'T') {
  let maxNum = 0;
  const regex = new RegExp(`^${prefix}(\\d+)$`, 'i');
  (tags || []).forEach(t => {
    const m = String(t.tagCode || '').match(regex);
    if (m) {
      const n = parseInt(m[1], 10);
      if (n > maxNum) maxNum = n;
    }
  });
  return maxNum + 1;
}

// 當單瓶/單件細項變動時，自動回算父品項總庫存與狀態
function syncParentItemFromBottleUnits(db, itemId, nowIso = new Date().toISOString()) {
  const item = db.items.find(i => i.id === itemId);
  if (!item) return null;
  const activeBottles = db.itemUnits.filter(
    u => u.itemId === itemId && u.unitKind === 'bottle' && (u.status === 'sealed' || u.status === 'opened')
  );
  if (item.trackMode === 'unit_bottle') {
    const total = round2(activeBottles.reduce((acc, u) => acc + (Number(u.quantity) || 0), 0));
    item.stock = total;
    item.stockStatus = deriveStockStatus(total, item.safeStock);
    item.updatedAt = nowIso;
  }
  return item;
}

// 方案 A：當細項模式關閉（或手動調整總庫存）造成總瓶數變動時，自動補齊／核銷「未開瓶」單件，確保總數與細項永遠 100% 一致
function reconcileBottleUnitsToTargetStock(db, item, targetStock, nowIso = new Date().toISOString(), opts = {}) {
  if (!item || item.trackMode !== 'unit_bottle') return { added: 0, removed: 0, adjusted: 0 };

  const cleanTarget = Math.max(0, round2(Number(targetStock) || 0));
  const todayStr = getTaipeiDateStr(nowIso);
  const batchCode = opts.batchCode || `ADJ${todayStr.replace(/-/g, '')}`;
  const expiryDate = typeof opts.expiryDate === 'string' ? opts.expiryDate.trim() : '';
  const supplier = opts.supplier || item.supplier || '';
  const noteText = (opts.note || '總量調整自動同步單瓶').trim();

  const getActiveBottles = () => db.itemUnits.filter(
    u => u.itemId === item.id && u.unitKind === 'bottle' && (u.status === 'sealed' || u.status === 'opened')
  );

  const activeBefore = getActiveBottles();
  const currentSum = round2(activeBefore.reduce((acc, u) => acc + (Number(u.quantity) || 0), 0));
  let diff = round2(cleanTarget - currentSum);
  let added = 0;
  let removed = 0;
  let adjusted = 0;

  if (Math.abs(diff) < 0.01) {
    syncParentItemFromBottleUnits(db, item.id, nowIso);
    return { added, removed, adjusted };
  }

  const makeBottle = (ratio) => {
    const unitId = getNextPrefixedId(db.itemUnits, 'unitId', 'u');
    const cleanRatio = Math.min(1, Math.max(0.01, round2(ratio)));
    const isFull = cleanRatio >= 0.999;
    const netG = item.fullNetWeightG > 0 ? round2(item.fullNetWeightG * cleanRatio) : null;
    const grossG = item.tareWeightG > 0 && netG !== null ? round2(item.tareWeightG + netG) : (item.fullGrossWeightG > 0 && isFull ? item.fullGrossWeightG : null);
    const ml = item.bottleVolumeMl > 0 ? Math.round(item.bottleVolumeMl * cleanRatio) : null;
    const bottle = {
      unitId,
      boundTagCode: '',
      tagPayload: `FS:${unitId}`,
      itemId: item.id,
      itemName: item.name,
      containerCode: item.containerCode,
      unitKind: 'bottle',
      status: isFull ? 'sealed' : 'opened',
      receivedAt: nowIso,
      openedAt: isFull ? null : nowIso,
      expiryDate,
      batchCode,
      lastGrossWeightG: grossG,
      remainingNetG: netG,
      remainingMl: ml,
      remainingRatio: cleanRatio,
      quantity: cleanRatio,
      unit: item.unit || '瓶',
      supplier,
      note: noteText,
      updatedAt: nowIso
    };
    db.itemUnits.unshift(bottle);
    added += 1;
    return bottle;
  };

  const applyRatioToBottle = (u, nextRatio) => {
    const cleanRatio = Math.min(1, Math.max(0, round2(nextRatio)));
    if (cleanRatio <= 0.01) {
      u.status = 'empty';
      u.quantity = 0;
      u.remainingRatio = 0;
      u.remainingMl = 0;
      u.remainingNetG = 0;
      autoUnbindTagsForTarget(db, 'unit', u.unitId, nowIso);
      u.boundTagCode = '';
      u.updatedAt = nowIso;
      removed += 1;
    } else {
      const isFull = cleanRatio >= 0.999;
      u.status = isFull ? 'sealed' : 'opened';
      if (!isFull && !u.openedAt) u.openedAt = nowIso;
      u.quantity = cleanRatio;
      u.remainingRatio = cleanRatio;
      if (item.bottleVolumeMl > 0) u.remainingMl = Math.round(item.bottleVolumeMl * cleanRatio);
      if (item.fullNetWeightG > 0) {
        u.remainingNetG = round2(item.fullNetWeightG * cleanRatio);
        if (item.tareWeightG > 0) u.lastGrossWeightG = round2(item.tareWeightG + u.remainingNetG);
      }
      u.updatedAt = nowIso;
      adjusted += 1;
    }
  };

  if (diff > 0) {
    const wholeAdd = Math.min(50, Math.floor(diff + 0.001));
    for (let k = 0; k < wholeAdd; k++) makeBottle(1);
    let rem = round2(diff - wholeAdd);

    if (rem >= 0.01) {
      const opened = getActiveBottles()
        .filter(u => u.status === 'opened' && Number(u.quantity) < 0.999)
        .sort((a, b) => Number(a.quantity) - Number(b.quantity));
      for (const u of opened) {
        if (rem < 0.01) break;
        const room = round2(1 - Number(u.quantity));
        const fill = Math.min(room, rem);
        applyRatioToBottle(u, round2(Number(u.quantity) + fill));
        rem = round2(rem - fill);
      }
    }
    if (rem >= 0.01) makeBottle(rem);
  } else {
    let toRemove = round2(Math.abs(diff));

    // 1. 優先核銷整瓶「未開瓶」（優先選未貼標的，避免誤刪已貼實體貼紙的瓶子）
    const sealed = getActiveBottles()
      .filter(u => u.status === 'sealed')
      .sort((a, b) => {
        const aBound = a.boundTagCode ? 1 : 0;
        const bBound = b.boundTagCode ? 1 : 0;
        if (aBound !== bBound) return aBound - bBound;
        return String(b.unitId).localeCompare(String(a.unitId));
      });

    for (const u of sealed) {
      if (toRemove < 0.999) break;
      applyRatioToBottle(u, 0);
      toRemove = round2(toRemove - 1);
    }

    // 2. 接著從已開瓶（剩餘最少優先）扣減
    if (toRemove >= 0.01) {
      const opened = getActiveBottles()
        .filter(u => u.status === 'opened')
        .sort((a, b) => Number(a.quantity) - Number(b.quantity));
      for (const u of opened) {
        if (toRemove < 0.01) break;
        const cur = Number(u.quantity) || 0;
        if (toRemove >= cur - 0.01) {
          applyRatioToBottle(u, 0);
          toRemove = round2(Math.max(0, toRemove - cur));
        } else {
          applyRatioToBottle(u, round2(cur - toRemove));
          toRemove = 0;
        }
      }
    }

    // 3. 若剩餘不足 1 瓶的尾數需要從未開瓶扣除，自動開一瓶未開瓶並設剩餘比例
    if (toRemove >= 0.01) {
      const stillSealed = getActiveBottles()
        .filter(u => u.status === 'sealed')
        .sort((a, b) => (a.boundTagCode ? 1 : 0) - (b.boundTagCode ? 1 : 0));
      for (const u of stillSealed) {
        if (toRemove < 0.01) break;
        if (toRemove >= 0.999) {
          applyRatioToBottle(u, 0);
          toRemove = round2(toRemove - 1);
        } else {
          applyRatioToBottle(u, round2(1 - toRemove));
          toRemove = 0;
        }
      }
    }
  }

  syncParentItemFromBottleUnits(db, item.id, nowIso);
  return { added, removed, adjusted };
}

function detectTunnelUrl() {
  if (cachedTunnelUrl) return cachedTunnelUrl;
  if (fs.existsSync(TUNNEL_URL_FILE)) {
    try {
      const url = fs.readFileSync(TUNNEL_URL_FILE, 'utf-8').trim();
      if (url && url.startsWith('http')) {
        cachedTunnelUrl = url;
        return cachedTunnelUrl;
      }
    } catch (_) {}
  }
  return '';
}

function getNextPrefixedId(list, key, prefix) {
  let maxNum = 0;
  const regex = new RegExp(`^${prefix}(\\d+)$`, 'i');
  (list || []).forEach(entry => {
    const match = String(entry[key] || '').match(regex);
    if (match) {
      const num = parseInt(match[1], 10);
      if (num > maxNum) maxNum = num;
    }
  });
  return `${prefix}${maxNum + 1}`;
}

function isValidContainerCode(code) {
  return /^[a-z0-9][a-z0-9_-]{0,19}$/i.test(code);
}

function enrichUnit(u, db, todayStr) {
  const parent = db.items.find(i => i.id === u.itemId);
  const exp = computeExpiryMeta(u.expiryDate, todayStr);
  const boundTag = (db.tags || []).find(t => t.status === 'bound' && t.targetType === 'unit' && t.targetId === u.unitId);
  const effectiveTagCode = boundTag ? boundTag.tagCode : (u.boundTagCode || '');
  return {
    ...u,
    boundTagCode: effectiveTagCode,
    tagPayload: effectiveTagCode ? `FS:${effectiveTagCode}` : `FS:${u.unitId}`,
    itemName: parent ? parent.name : u.itemName,
    containerCode: parent ? parent.containerCode : u.containerCode,
    enableWeightScale: parent ? parent.enableWeightScale : false,
    tareWeightG: parent ? parent.tareWeightG : 0,
    fullGrossWeightG: parent ? parent.fullGrossWeightG : 0,
    fullNetWeightG: parent ? parent.fullNetWeightG : 0,
    bottleVolumeMl: parent ? parent.bottleVolumeMl : 0,
    remainingPercent: Math.round((Number(u.remainingRatio) || 0) * 100),
    daysLeft: exp.daysLeft,
    expiryStatus: exp.expiryStatus
  };
}

function enrichPrep(p, db, todayStr) {
  const container = db.containers.find(c => c.code === p.containerCode);
  const exp = computeExpiryMeta(p.expiryDate, todayStr);
  const boundTag = (db.tags || []).find(t => t.status === 'bound' && t.targetType === 'prep' && t.targetId === p.prepId);
  const effectiveTagCode = boundTag ? boundTag.tagCode : (p.boundTagCode || '');
  return {
    ...p,
    boundTagCode: effectiveTagCode,
    tagPayload: effectiveTagCode ? `FS:${effectiveTagCode}` : `FS:${p.prepId}`,
    containerName: container ? container.name : p.containerCode,
    daysLeft: exp.daysLeft,
    expiryStatus: exp.expiryStatus
  };
}

function enrichItem(item, db, todayStr) {
  const activeUnits = db.itemUnits
    .filter(u => u.itemId === item.id && (u.status === 'sealed' || u.status === 'opened'))
    .map(u => enrichUnit(u, db, todayStr))
    .sort((a, b) => {
      if (a.expiryDate && b.expiryDate) return a.expiryDate.localeCompare(b.expiryDate);
      if (a.expiryDate) return -1;
      if (b.expiryDate) return 1;
      return a.unitId.localeCompare(b.unitId);
    });

  const earliestExpiryUnit = activeUnits.find(u => u.expiryDate);
  return {
    ...item,
    activeUnitCount: activeUnits.length,
    sealedCount: activeUnits.filter(u => u.status === 'sealed').length,
    openedCount: activeUnits.filter(u => u.status === 'opened').length,
    earliestExpiryDate: earliestExpiryUnit ? earliestExpiryUnit.expiryDate : '',
    earliestExpiryStatus: earliestExpiryUnit ? earliestExpiryUnit.expiryStatus : 'none',
    units: activeUnits
  };
}

function enrichContainer(container, db, todayStr) {
  const containerItems = db.items.filter(i => i.containerCode === container.code);
  const lowCount = containerItems.filter(isItemLowStock).length;
  const activeUnitsCount = db.itemUnits.filter(
    u => u.containerCode === container.code && (u.status === 'sealed' || u.status === 'opened')
  ).length;
  const activePrepCount = db.prepBatches.filter(
    p => p.containerCode === container.code && p.status === 'active'
  ).length;
  const checkedToday = Boolean(
    container.lastStocktakeAt && getTaipeiDateStr(container.lastStocktakeAt) === todayStr
  );
  const boundTag = (db.tags || []).find(
    t => t.status === 'bound' && t.targetType === 'container' && String(t.targetId).toLowerCase() === container.code.toLowerCase()
  );
  return {
    ...container,
    boundTagCode: boundTag ? boundTag.tagCode : '',
    tagPayload: `FS:${container.code}`,
    itemCount: containerItems.length,
    lowStockCount: lowCount,
    activeUnitsCount,
    activePrepCount,
    checkedToday
  };
}

function buildExpiryAlerts(db, todayStr) {
  const alerts = [];
  db.itemUnits.forEach(u => {
    if (u.status !== 'sealed' && u.status !== 'opened') return;
    const enriched = enrichUnit(u, db, todayStr);
    if (enriched.expiryStatus === 'expired' || enriched.expiryStatus === 'expiring_soon') {
      const container = db.containers.find(c => c.code === enriched.containerCode);
      alerts.push({
        kind: enriched.unitKind === 'bottle' ? 'bottle' : 'batch',
        id: enriched.unitId,
        tagPayload: enriched.tagPayload,
        name: enriched.itemName,
        containerCode: enriched.containerCode,
        containerName: container ? container.name : enriched.containerCode,
        quantity: enriched.quantity,
        unit: enriched.unit,
        expiryDate: enriched.expiryDate,
        daysLeft: enriched.daysLeft,
        expiryStatus: enriched.expiryStatus
      });
    }
  });

  db.prepBatches.forEach(p => {
    if (p.status !== 'active') return;
    const enriched = enrichPrep(p, db, todayStr);
    if (enriched.expiryStatus === 'expired' || enriched.expiryStatus === 'expiring_soon') {
      alerts.push({
        kind: 'prep',
        id: enriched.prepId,
        tagPayload: enriched.tagPayload,
        name: enriched.name,
        containerCode: enriched.containerCode,
        containerName: enriched.containerName,
        quantity: enriched.quantity,
        unit: enriched.unit,
        madeDate: enriched.madeDate,
        expiryDate: enriched.expiryDate,
        daysLeft: enriched.daysLeft,
        expiryStatus: enriched.expiryStatus
      });
    }
  });

  return alerts.sort((a, b) => (a.daysLeft ?? 999) - (b.daysLeft ?? 999));
}

function requirePinIfEnabled(req, res, next) {
  const db = readDb();
  const activePin = db.settings.storePin;
  if (!activePin) return next();

  const provided = String(req.headers['x-api-pin'] || req.query.pin || req.body?.pin || '').trim();
  if (provided === activePin) return next();

  return res.status(401).json({
    error: '需要店內安全 PIN 碼才能變更資料',
    pinRequired: true
  });
}

// ============================================================================
// 1. 系統狀態、安全 PIN 設定、Tunnel 與雙向 SSE 即時同步
// ============================================================================

app.get('/api/status', (req, res) => {
  const db = readDb();
  res.json({
    status: 'ok',
    version: '3.0',
    syncSeq,
    connectedClients: sseClients.size,
    time: new Date().toISOString(),
    taipeiDate: getTaipeiDateStr(),
    tunnelUrl: detectTunnelUrl(),
    pinEnabled: Boolean(db.settings.storePin)
  });
});

app.get('/api/events', (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  res.write(`event: connected\ndata: ${JSON.stringify({ seq: syncSeq, at: new Date().toISOString() })}\n\n`);
  sseClients.add(res);

  const heartbeat = setInterval(() => {
    try {
      res.write(': heartbeat\n\n');
    } catch (_) {
      clearInterval(heartbeat);
      sseClients.delete(res);
    }
  }, 20000);

  req.on('close', () => {
    clearInterval(heartbeat);
    sseClients.delete(res);
  });
});

app.get('/api/settings', (req, res) => {
  const db = readDb();
  const pinEnabled = Boolean(db.settings.storePin);
  const provided = String(req.headers['x-api-pin'] || req.query.pin || '').trim();
  const authorized = !pinEnabled || provided === db.settings.storePin;
  res.json({ pinEnabled, authorized, storePin: authorized ? db.settings.storePin : '' });
});

app.post('/api/auth/verify', (req, res) => {
  const db = readDb();
  const activePin = db.settings.storePin;
  if (!activePin) return res.json({ valid: true, pinEnabled: false });
  const provided = String(req.body?.pin || req.headers['x-api-pin'] || '').trim();
  if (provided === activePin) return res.json({ valid: true, pinEnabled: true });
  return res.status(401).json({ valid: false, pinEnabled: true, error: 'PIN 碼錯誤' });
});

app.put('/api/settings', requirePinIfEnabled, (req, res) => {
  const db = readDb();
  const nextPin = typeof req.body?.storePin === 'string' ? req.body.storePin.trim() : '';
  if (nextPin.length > 24) return res.status(400).json({ error: 'PIN 碼長度不可超過 24 字元' });
  db.settings.storePin = nextPin;
  writeDb(db);
  broadcastUpdate('settings_changed', { pinEnabled: Boolean(nextPin) });
  res.json({ success: true, pinEnabled: Boolean(nextPin), storePin: nextPin });
});

app.get('/api/tunnel-url', (req, res) => {
  const url = detectTunnelUrl();
  res.json({ url: url || '', status: url ? 'connected' : 'waiting' });
});

app.post('/api/tunnel-url', (req, res) => {
  const remoteIp = req.ip || req.socket?.remoteAddress || '';
  const isLoopback = remoteIp === '127.0.0.1' || remoteIp === '::1' || remoteIp === '::ffff:127.0.0.1';
  if (!isLoopback) {
    const db = readDb();
    const activePin = db.settings.storePin;
    const provided = String(req.headers['x-api-pin'] || req.body?.pin || '').trim();
    if (activePin && provided !== activePin) {
      return res.status(401).json({ error: '未授權更新 Tunnel 網址' });
    }
  }
  const { url } = req.body || {};
  if (url && typeof url === 'string' && url.trim().startsWith('http')) {
    cachedTunnelUrl = url.trim();
    try { fs.writeFileSync(TUNNEL_URL_FILE, cachedTunnelUrl, 'utf-8'); } catch (_) {}
    broadcastUpdate('tunnel_updated', { url: cachedTunnelUrl });
    return res.json({ success: true, url: cachedTunnelUrl });
  }
  res.status(400).json({ error: 'Invalid URL provided' });
});

// ============================================================================
// 2. 固定分區 / 容器管理 (含細項模式 detailMode / receiveDetailMode 開關)
// ============================================================================

app.get('/api/containers', (req, res) => {
  const db = readDb();
  const todayStr = getTaipeiDateStr();
  res.json(db.containers.map(c => enrichContainer(c, db, todayStr)));
});

app.get('/api/categories', (req, res) => {
  const db = readDb();
  const todayStr = getTaipeiDateStr();
  res.json(db.containers.map(c => enrichContainer(c, db, todayStr)));
});

function handleCreateContainer(req, res) {
  const db = readDb();
  const { code, name, desc, color, detailMode, receiveDetailMode } = req.body || {};
  if (!name || !name.trim()) return res.status(400).json({ error: '分區/容器名稱為必填' });

  const finalCode = (code && code.trim())
    ? code.trim().toLowerCase()
    : getNextPrefixedId(db.containers, 'code', 'c');

  if (!isValidContainerCode(finalCode)) {
    return res.status(400).json({ error: '容器代碼僅允許英數、連字號 (-) 或底線 (_)，長度 1~20 字元' });
  }
  if (db.containers.some(c => c.code.toLowerCase() === finalCode)) {
    return res.status(400).json({ error: `容器代碼 ${finalCode} 已存在` });
  }

  const newContainer = {
    code: finalCode,
    id: finalCode,
    name: name.trim(),
    desc: (desc || '固定儲存分區').trim(),
    color: color || 'emerald',
    detailMode: Boolean(detailMode),
    receiveDetailMode: Boolean(receiveDetailMode ?? detailMode),
    lastStocktakeAt: null,
    lastReceiveAt: null
  };

  db.containers.push(newContainer);
  writeDb(db);
  broadcastUpdate('container_created', { code: finalCode });
  res.status(201).json(enrichContainer(newContainer, db, getTaipeiDateStr()));
}

app.post('/api/containers', requirePinIfEnabled, handleCreateContainer);
app.post('/api/categories', requirePinIfEnabled, handleCreateContainer);

app.put('/api/containers/:code', requirePinIfEnabled, (req, res) => {
  const db = readDb();
  const targetCode = req.params.code.toLowerCase();
  const idx = db.containers.findIndex(c => c.code.toLowerCase() === targetCode);
  if (idx === -1) return res.status(404).json({ error: `找不到分區代碼 ${req.params.code}` });

  const { name, desc, color, detailMode, receiveDetailMode } = req.body || {};
  const existing = db.containers[idx];
  const updated = {
    ...existing,
    name: name !== undefined && name.trim() ? name.trim() : existing.name,
    desc: desc !== undefined ? desc.trim() : existing.desc,
    color: color || existing.color,
    detailMode: detailMode !== undefined ? Boolean(detailMode) : existing.detailMode,
    receiveDetailMode: receiveDetailMode !== undefined ? Boolean(receiveDetailMode) : existing.receiveDetailMode
  };
  db.containers[idx] = updated;

  db.items.forEach(item => {
    if (item.containerCode === updated.code) item.categoryName = updated.name;
  });

  writeDb(db);
  broadcastUpdate('container_updated', { code: updated.code, detailMode: updated.detailMode });
  res.json(enrichContainer(updated, db, getTaipeiDateStr()));
});

function handleToggleContainerMode(req, res) {
  const db = readDb();
  const targetCode = req.params.code.toLowerCase();
  const idx = db.containers.findIndex(c => c.code.toLowerCase() === targetCode);
  if (idx === -1) return res.status(404).json({ error: `找不到分區代碼 ${req.params.code}` });

  const nowIso = new Date().toISOString();
  const { detailMode, receiveDetailMode } = req.body || {};
  if (detailMode !== undefined) db.containers[idx].detailMode = Boolean(detailMode);
  if (receiveDetailMode !== undefined) db.containers[idx].receiveDetailMode = Boolean(receiveDetailMode);

  // 開啟細項模式時，自動檢查並對帳該分區所有單瓶追蹤品項（修復過去關閉細項時造成的總數與單瓶不一致！）
  if (db.containers[idx].detailMode) {
    db.items
      .filter(i => i.containerCode === db.containers[idx].code && i.trackMode === 'unit_bottle')
      .forEach(item => {
        reconcileBottleUnitsToTargetStock(db, item, item.stock, nowIso, { note: '開啟細項模式自動對帳補瓶' });
      });
  }

  writeDb(db);
  broadcastUpdate('container_mode_changed', {
    code: db.containers[idx].code,
    detailMode: db.containers[idx].detailMode,
    receiveDetailMode: db.containers[idx].receiveDetailMode
  });
  res.json(enrichContainer(db.containers[idx], db, getTaipeiDateStr()));
}

app.patch('/api/containers/:code/mode', requirePinIfEnabled, handleToggleContainerMode);
app.post('/api/containers/:code/mode', requirePinIfEnabled, handleToggleContainerMode);

app.delete('/api/containers/:code', requirePinIfEnabled, (req, res) => {
  const db = readDb();
  const targetCode = req.params.code.toLowerCase();
  const target = db.containers.find(c => c.code.toLowerCase() === targetCode);
  if (!target) return res.status(404).json({ error: `找不到分區代碼 ${req.params.code}` });

  const attachedItems = db.items.filter(i => i.containerCode === target.code);
  if (attachedItems.length > 0 && req.query.force !== 'true') {
    return res.status(409).json({
      error: `分區「${target.name} (${target.code})」內仍有 ${attachedItems.length} 項物料，請先移轉或刪除後再移除此分區`,
      itemCount: attachedItems.length
    });
  }

  db.containers = db.containers.filter(c => c.code !== target.code);
  writeDb(db);
  broadcastUpdate('container_deleted', { code: target.code });
  res.json({ success: true, deletedCode: target.code });
});

app.get('/api/containers/:code/items', (req, res) => {
  const db = readDb();
  const rawCode = req.params.code.trim().toLowerCase().replace(/^fs:/i, '');
  const container = db.containers.find(c => c.code.toLowerCase() === rawCode);
  if (!container) return res.status(404).json({ error: `查無此分區代碼 (${req.params.code})` });

  const todayStr = getTaipeiDateStr();
  let containerItems = db.items
    .filter(item => item.containerCode === container.code)
    .map(item => enrichItem(item, db, todayStr));

  if (req.query.mode === 'receive') {
    const priority = { '已見底': 0, '需叫貨': 1, '充足': 2 };
    containerItems = [...containerItems].sort((a, b) => {
      const pa = priority[a.stockStatus] ?? 2;
      const pb = priority[b.stockStatus] ?? 2;
      if (pa !== pb) return pa - pb;
      return a.id.localeCompare(b.id);
    });
  }

  const containerPrep = db.prepBatches
    .filter(p => p.containerCode === container.code && p.status === 'active')
    .map(p => enrichPrep(p, db, todayStr));

  const enriched = enrichContainer(container, db, todayStr);
  res.json({
    container: enriched,
    code: enriched.code,
    name: enriched.name,
    detailMode: enriched.detailMode,
    receiveDetailMode: enriched.receiveDetailMode,
    checkedToday: enriched.checkedToday,
    lastStocktakeAt: enriched.lastStocktakeAt,
    lastReceiveAt: enriched.lastReceiveAt,
    items: containerItems,
    prepBatches: containerPrep
  });
});

// ============================================================================
// 3. 進貨入庫 API（簡易累加 + 細項到期日 / 逐瓶建檔貼標）
// ============================================================================

app.post('/api/inventory/receive', requirePinIfEnabled, (req, res) => {
  const db = readDb();
  const {
    containerCode = '',
    operator = '進貨人員',
    note = '',
    detailMode = false,
    items: receiveList = []
  } = req.body || {};

  if (!Array.isArray(receiveList) || receiveList.length === 0) {
    return res.status(400).json({ error: '請至少輸入一項進貨數量' });
  }

  const nowIso = new Date().toISOString();
  const todayStr = getTaipeiDateStr();
  const defaultBatch = `B${todayStr.replace(/-/g, '')}`;
  const updatedItems = [];
  const createdUnits = [];
  const createdLogs = [];
  const touchedContainers = new Set();

  if (containerCode) touchedContainers.add(containerCode.trim().toLowerCase());

  receiveList.forEach(entry => {
    if (!entry || !entry.id) return;
    const addAmount = round2(Number(entry.addAmount ?? entry.amount ?? 0));
    if (isNaN(addAmount) || addAmount <= 0) return;

    const item = db.items.find(i => i.id === entry.id);
    if (!item) return;

    const prevStock = round2(Number(item.stock) || 0);
    const expiryDate = typeof entry.expiryDate === 'string' ? entry.expiryDate.trim() : '';
    const batchCode = (entry.batchCode && String(entry.batchCode).trim()) || defaultBatch;
    const supplier = (entry.supplier && String(entry.supplier).trim()) || item.supplier || '';
    if (supplier) item.supplier = supplier;

    // 判斷是否需建立細項（單瓶逐件 或 批次到期日）
    const shouldSplitBottles = Boolean(
      entry.splitToUnits === true ||
      (entry.splitToUnits !== false && item.trackMode === 'unit_bottle')
    );
    const shouldCreateBatch = Boolean(
      !shouldSplitBottles && (detailMode || expiryDate || entry.createBatch)
    );

    if (shouldSplitBottles) {
      const bottleCount = Math.max(1, Math.min(50, Math.round(addAmount)));
      for (let k = 0; k < bottleCount; k++) {
        const unitId = getNextPrefixedId(db.itemUnits, 'unitId', 'u');
        const newUnit = {
          unitId,
          tagPayload: `FS:${unitId}`,
          itemId: item.id,
          itemName: item.name,
          containerCode: item.containerCode,
          unitKind: 'bottle',
          status: 'sealed',
          receivedAt: nowIso,
          openedAt: null,
          expiryDate,
          batchCode,
          lastGrossWeightG: item.fullGrossWeightG > 0 ? item.fullGrossWeightG : null,
          remainingNetG: item.fullNetWeightG > 0 ? item.fullNetWeightG : null,
          remainingMl: item.bottleVolumeMl > 0 ? Math.round(item.bottleVolumeMl) : null,
          remainingRatio: 1,
          quantity: 1,
          unit: item.unit || '瓶',
          supplier,
          note: (entry.note || note || '').trim(),
          updatedAt: nowIso
        };
        db.itemUnits.unshift(newUnit);
        createdUnits.push(enrichUnit(newUnit, db, todayStr));
      }
      if (item.trackMode === 'unit_bottle') {
        syncParentItemFromBottleUnits(db, item.id, nowIso);
      } else {
        item.stock = round2(prevStock + bottleCount);
        item.stockStatus = deriveStockStatus(item.stock, item.safeStock);
        item.updatedAt = nowIso;
      }
    } else {
      if (shouldCreateBatch) {
        const unitId = getNextPrefixedId(db.itemUnits, 'unitId', 'u');
        const newBatch = {
          unitId,
          tagPayload: `FS:${unitId}`,
          itemId: item.id,
          itemName: item.name,
          containerCode: item.containerCode,
          unitKind: 'batch',
          status: 'sealed',
          receivedAt: nowIso,
          openedAt: null,
          expiryDate,
          batchCode,
          lastGrossWeightG: null,
          remainingNetG: null,
          remainingMl: null,
          remainingRatio: 1,
          quantity: addAmount,
          unit: item.unit || '個',
          supplier,
          note: (entry.note || note || '').trim(),
          updatedAt: nowIso
        };
        db.itemUnits.unshift(newBatch);
        createdUnits.push(enrichUnit(newBatch, db, todayStr));
      }
      if (item.trackMode === 'unit_bottle') {
        reconcileBottleUnitsToTargetStock(db, item, round2(prevStock + addAmount), nowIso, {
          expiryDate,
          batchCode,
          supplier,
          note: (entry.note || note || '簡易進貨自動同步單瓶').trim()
        });
      } else {
        item.stock = round2(prevStock + addAmount);
        item.stockStatus = deriveStockStatus(item.stock, item.safeStock);
        item.updatedAt = nowIso;
      }
    }

    updatedItems.push(item);
    touchedContainers.add(item.containerCode);

    const containerObj = db.containers.find(c => c.code === item.containerCode);
    const expHint = expiryDate ? `｜到期日 ${expiryDate}` : '';
    const splitHint = shouldSplitBottles ? `｜已建立 ${Math.max(1, Math.min(50, Math.round(addAmount)))} 筆單件貼紙` : '';
    const baseNote = (entry.note && String(entry.note).trim()) || (note && String(note).trim());
    const reasonText = baseNote
      ? `${baseNote}${expHint}${splitHint}`
      : `進貨入庫 (${containerObj ? containerObj.name : item.containerCode})${expHint}${splitHint}`;

    const logEntry = {
      id: `log-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      timestamp: nowIso,
      itemId: item.id,
      itemName: item.name,
      containerCode: item.containerCode,
      type: 'inbound',
      amount: round2(item.stock - prevStock),
      prevStock,
      newStock: item.stock,
      stockStatus: item.stockStatus,
      expiryDate,
      reason: reasonText,
      operator: (operator || '進貨人員').trim()
    };
    db.logs.unshift(logEntry);
    createdLogs.push(logEntry);
  });

  if (updatedItems.length === 0) {
    return res.status(400).json({ error: '沒有大於 0 的有效進貨項目' });
  }

  touchedContainers.forEach(code => {
    const c = db.containers.find(x => x.code.toLowerCase() === code.toLowerCase());
    if (c) c.lastReceiveAt = nowIso;
  });

  writeDb(db);
  broadcastUpdate('receive', {
    containerCode: containerCode || [...touchedContainers][0],
    updatedCount: updatedItems.length,
    createdUnitsCount: createdUnits.length
  });

  const unitMsg = createdUnits.length > 0 ? `（含 ${createdUnits.length} 筆細項／貼紙編號）` : '';
  res.json({
    success: true,
    message: `已完成 ${updatedItems.length} 項進貨入庫${unitMsg}並即時同步！`,
    updatedCount: updatedItems.length,
    updatedItems,
    createdUnits,
    logs: createdLogs
  });
});

// ============================================================================
// 4. 每日盤點 API（一般總量盤點）
// ============================================================================

function handleStocktake(req, res) {
  const db = readDb();
  const {
    containerCode = '',
    operator = '每日盤點員',
    note = '',
    items: checkList = []
  } = req.body || {};

  if (!Array.isArray(checkList)) {
    return res.status(400).json({ error: 'items 格式錯誤，必須為陣列' });
  }

  const nowIso = new Date().toISOString();
  const updatedItems = [];
  const createdLogs = [];
  const touchedContainers = new Set();
  const cleanCode = containerCode ? containerCode.trim().toLowerCase() : '';

  if (cleanCode) {
    const targetContainer = db.containers.find(c => c.code.toLowerCase() === cleanCode);
    if (!targetContainer) return res.status(404).json({ error: `找不到分區代碼 ${containerCode}` });
    touchedContainers.add(targetContainer.code);
  }

  checkList.forEach(entry => {
    if (!entry || !entry.id) return;
    const rawRemaining = entry.remainingStock ?? entry.newStock;
    if (rawRemaining === undefined || rawRemaining === null || rawRemaining === '') return;

    const parsedRemaining = Number(rawRemaining);
    if (isNaN(parsedRemaining) || parsedRemaining < 0) return;

    const item = db.items.find(i => i.id === entry.id);
    if (!item) return;

    const prevStock = round2(Number(item.stock) || 0);
    const newStock = Math.max(0, round2(parsedRemaining));
    let reconcileInfo = { added: 0, removed: 0, adjusted: 0 };

    if (item.trackMode === 'unit_bottle') {
      reconcileInfo = reconcileBottleUnitsToTargetStock(db, item, newStock, nowIso, {
        note: (entry.note && String(entry.note).trim()) || (note && String(note).trim()) || '總量盤點自動同步單瓶'
      });
    } else {
      item.stock = newStock;
      item.stockStatus = deriveStockStatus(newStock, item.safeStock);
      item.updatedAt = nowIso;
    }

    const finalStock = round2(Number(item.stock) || 0);
    const diff = round2(finalStock - prevStock);
    const newStatus = item.stockStatus;
    updatedItems.push(item);
    touchedContainers.add(item.containerCode);

    const containerObj = db.containers.find(c => c.code === item.containerCode);
    const diffLabel = diff === 0
      ? '與帳面相符'
      : diff < 0
        ? `消耗/盤虧 ${Math.abs(diff)} ${item.unit}`
        : `盤盈 +${diff} ${item.unit}`;
    const syncHint = (reconcileInfo.added > 0 || reconcileInfo.removed > 0)
      ? `（自動同步單瓶：${reconcileInfo.added > 0 ? `+${reconcileInfo.added}未開瓶` : ''}${reconcileInfo.added > 0 && reconcileInfo.removed > 0 ? '/' : ''}${reconcileInfo.removed > 0 ? `-${reconcileInfo.removed}核銷` : ''}）`
      : '';

    const reasonText =
      (entry.note && String(entry.note).trim()) ||
      (note && String(note).trim()) ||
      `每日盤點 (${containerObj ? containerObj.name : item.containerCode})：實盤剩餘 ${finalStock} ${item.unit}（${diffLabel}，狀態：${newStatus}）${syncHint}`;

    const logEntry = {
      id: `log-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      timestamp: nowIso,
      itemId: item.id,
      itemName: item.name,
      containerCode: item.containerCode,
      type: 'stocktake',
      amount: diff,
      prevStock,
      newStock: finalStock,
      stockStatus: newStatus,
      reason: reasonText,
      operator: (operator || '每日盤點員').trim()
    };
    db.logs.unshift(logEntry);
    createdLogs.push(logEntry);
  });

  if (updatedItems.length === 0 && touchedContainers.size === 0) {
    return res.status(400).json({ error: '請至少指定分區或輸入一項物料剩餘量' });
  }

  touchedContainers.forEach(code => {
    const c = db.containers.find(x => x.code.toLowerCase() === code.toLowerCase());
    if (c) c.lastStocktakeAt = nowIso;
  });

  writeDb(db);
  broadcastUpdate('stocktake', {
    containerCode: cleanCode || [...touchedContainers][0],
    updatedCount: updatedItems.length
  });

  const msg = updatedItems.length > 0
    ? `每日盤點完成！已更新 ${updatedItems.length} 項剩餘庫存並即時同步`
    : `已確認分區今日盤點完成（無數量異動）`;

  res.json({
    success: true,
    message: msg,
    updatedCount: updatedItems.length,
    updatedItems,
    logs: createdLogs
  });
}

app.post('/api/inventory/stocktake', requirePinIfEnabled, handleStocktake);
app.post('/api/inventory/quick-check', requirePinIfEnabled, handleStocktake);

// ============================================================================
// 5. 單瓶／批次細項 API + 酒吧量秤自動扣瓶重 (FS:u101)
// ============================================================================

app.get('/api/units', (req, res) => {
  const { containerCode, itemId, status = 'active' } = req.query;
  const db = readDb();
  const todayStr = getTaipeiDateStr();
  let list = db.itemUnits.map(u => enrichUnit(u, db, todayStr));

  if (containerCode) {
    const clean = containerCode.trim().toLowerCase();
    list = list.filter(u => u.containerCode.toLowerCase() === clean);
  }
  if (itemId) list = list.filter(u => u.itemId === itemId);
  if (status === 'active') {
    list = list.filter(u => u.status === 'sealed' || u.status === 'opened');
  } else if (status !== 'all') {
    list = list.filter(u => u.status === status);
  }

  res.json(list);
});

// 掃描單瓶 / 單件貼紙 (FS:u1) 取得完整秤重與效期資料
app.get('/api/units/:unitId', (req, res) => {
  const db = readDb();
  const cleanId = req.params.unitId.trim().toLowerCase().replace(/^fs:/i, '');
  const found = db.itemUnits.find(u => u.unitId.toLowerCase() === cleanId);
  if (!found) return res.status(404).json({ error: `查無此單件/單瓶貼紙編號 (${req.params.unitId})` });

  const todayStr = getTaipeiDateStr();
  const item = db.items.find(i => i.id === found.itemId) || null;
  const container = db.containers.find(c => c.code === (item ? item.containerCode : found.containerCode)) || null;

  res.json({
    unit: enrichUnit(found, db, todayStr),
    item,
    container: container ? enrichContainer(container, db, todayStr) : null
  });
});

// 酒吧單瓶量秤盤點：輸入毛重 (g) -> 自動扣除空瓶重 -> 算剩餘 ml / 百分比 / 回算總庫存
app.post('/api/units/:unitId/weigh', requirePinIfEnabled, (req, res) => {
  const db = readDb();
  const cleanId = req.params.unitId.trim().toLowerCase().replace(/^fs:/i, '');
  const unitObj = db.itemUnits.find(u => u.unitId.toLowerCase() === cleanId);
  if (!unitObj) return res.status(404).json({ error: `查無此單瓶編號 (${req.params.unitId})` });

  const item = db.items.find(i => i.id === unitObj.itemId);
  if (!item) return res.status(404).json({ error: '找不到對應的品項主檔' });

  const { grossWeightG, operator = '吧台盤點員', note = '' } = req.body || {};
  const parsedGross = Number(grossWeightG);
  if (grossWeightG === undefined || grossWeightG === '' || isNaN(parsedGross) || parsedGross < 0) {
    return res.status(400).json({ error: '請輸入有效的電子秤毛重（克數 g）' });
  }
  if (!item.tareWeightG || !item.fullGrossWeightG || item.fullGrossWeightG <= item.tareWeightG) {
    return res.status(400).json({
      error: `品項「${item.name}」尚未設定空瓶重與滿瓶毛重，請先設定秤重規格`,
      needsScaleSpec: true
    });
  }

  const nowIso = new Date().toISOString();
  const prevItemStock = round2(Number(item.stock) || 0);
  const metrics = computeWeightMetrics(item, parsedGross);

  unitObj.lastGrossWeightG = metrics.measuredGrossG;
  unitObj.remainingNetG = metrics.remainingNetG;
  unitObj.remainingMl = metrics.remainingMl;
  unitObj.remainingRatio = metrics.remainingRatio;
  unitObj.quantity = metrics.quantity;
  if (!unitObj.openedAt && metrics.remainingRatio < 0.99) {
    unitObj.openedAt = nowIso;
  }
  unitObj.status = metrics.remainingNetG <= 0 ? 'empty' : (metrics.remainingRatio >= 0.99 && unitObj.status === 'sealed' ? 'sealed' : 'opened');
  if (note && note.trim()) unitObj.note = note.trim();
  unitObj.updatedAt = nowIso;

  let freedTags = [];
  if (unitObj.status === 'empty') {
    freedTags = autoUnbindTagsForTarget(db, 'unit', unitObj.unitId, nowIso);
    unitObj.boundTagCode = '';
  }

  syncParentItemFromBottleUnits(db, item.id, nowIso);

  const container = db.containers.find(c => c.code === item.containerCode);
  if (container) container.lastStocktakeAt = nowIso;

  const diff = round2(item.stock - prevItemStock);
  const logEntry = {
    id: `log-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    timestamp: nowIso,
    itemId: item.id,
    itemName: `${item.name} [${unitObj.unitId}]`,
    containerCode: item.containerCode,
    unitId: unitObj.unitId,
    type: 'weigh',
    amount: diff,
    prevStock: prevItemStock,
    newStock: item.stock,
    stockStatus: item.stockStatus,
    reason:
      `量秤扣瓶重 (${unitObj.unitId})：毛重 ${metrics.measuredGrossG}g − 空瓶 ${metrics.tareWeightG}g = 淨重 ${metrics.remainingNetG}g` +
      `（剩餘約 ${metrics.remainingMl}ml / ${metrics.remainingPercent}%）` +
      (note && note.trim() ? `｜${note.trim()}` : ''),
    operator: (operator || '吧台盤點員').trim()
  };
  db.logs.unshift(logEntry);

  writeDb(db);
  broadcastUpdate('unit_weighed', {
    unitId: unitObj.unitId,
    itemId: item.id,
    containerCode: item.containerCode,
    remainingMl: metrics.remainingMl,
    remainingPercent: metrics.remainingPercent
  });

  res.json({
    success: true,
    message: `${item.name} (${unitObj.unitId}) 秤重完成：剩餘約 ${metrics.remainingMl}ml (${metrics.remainingPercent}%)`,
    metrics,
    unit: enrichUnit(unitObj, db, getTaipeiDateStr()),
    item: enrichItem(item, db, getTaipeiDateStr()),
    log: logEntry
  });
});

// 單瓶 / 批次狀態更新（標記開瓶、空瓶核銷、逾期報廢、或修改批次剩餘數量）
app.post('/api/units/:unitId/status', requirePinIfEnabled, (req, res) => {
  const db = readDb();
  const cleanId = req.params.unitId.trim().toLowerCase().replace(/^fs:/i, '');
  const unitObj = db.itemUnits.find(u => u.unitId.toLowerCase() === cleanId);
  if (!unitObj) return res.status(404).json({ error: `查無此細項編號 (${req.params.unitId})` });

  const item = db.items.find(i => i.id === unitObj.itemId);
  const { status, quantity, expiryDate, operator = '現場人員', note = '' } = req.body || {};
  const nowIso = new Date().toISOString();
  const prevItemStock = item ? round2(Number(item.stock) || 0) : 0;
  const prevUnitQty = round2(Number(unitObj.quantity) || 0);

  if (status && ['sealed', 'opened', 'empty', 'expired'].includes(status)) {
    unitObj.status = status;
    if (status === 'opened' && !unitObj.openedAt) unitObj.openedAt = nowIso;
    if (status === 'empty' || status === 'expired') {
      unitObj.quantity = 0;
      unitObj.remainingNetG = 0;
      unitObj.remainingMl = 0;
      unitObj.remainingRatio = 0;
      autoUnbindTagsForTarget(db, 'unit', unitObj.unitId, nowIso);
      unitObj.boundTagCode = '';
    }
  }

  if (quantity !== undefined && quantity !== '' && !isNaN(Number(quantity)) && unitObj.status !== 'empty' && unitObj.status !== 'expired') {
    const nextQty = Math.max(0, round2(Number(quantity)));
    unitObj.quantity = nextQty;
    if (nextQty <= 0) unitObj.status = 'empty';
  }

  if (expiryDate !== undefined) unitObj.expiryDate = String(expiryDate || '').trim();
  if (note !== undefined && String(note).trim()) unitObj.note = String(note).trim();
  unitObj.updatedAt = nowIso;

  if (item) {
    if (item.trackMode === 'unit_bottle') {
      syncParentItemFromBottleUnits(db, item.id, nowIso);
    } else {
      const unitDelta = round2(unitObj.quantity - prevUnitQty);
      item.stock = Math.max(0, round2(prevItemStock + unitDelta));
      item.stockStatus = deriveStockStatus(item.stock, item.safeStock);
      item.updatedAt = nowIso;
    }

    const container = db.containers.find(c => c.code === item.containerCode);
    if (container) container.lastStocktakeAt = nowIso;

    const statusLabel = {
      sealed: '未拆封',
      opened: '已開瓶/使用中',
      empty: '空瓶／已用完核銷',
      expired: '逾期報廢'
    }[unitObj.status] || unitObj.status;

    db.logs.unshift({
      id: `log-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      timestamp: nowIso,
      itemId: item.id,
      itemName: `${item.name} [${unitObj.unitId}]`,
      containerCode: item.containerCode,
      unitId: unitObj.unitId,
      type: unitObj.status === 'expired' || unitObj.status === 'empty' ? 'waste' : 'stocktake',
      amount: round2(item.stock - prevItemStock),
      prevStock: prevItemStock,
      newStock: item.stock,
      stockStatus: item.stockStatus,
      reason: `細項狀態更新 (${unitObj.unitId})：${statusLabel}${note ? `｜${note}` : ''}`,
      operator: (operator || '現場人員').trim()
    });
  }

  writeDb(db);
  broadcastUpdate('unit_updated', { unitId: unitObj.unitId, status: unitObj.status });

  res.json({
    success: true,
    message: `已更新 ${unitObj.itemName} (${unitObj.unitId}) 狀態`,
    unit: enrichUnit(unitObj, db, getTaipeiDateStr()),
    item: item ? enrichItem(item, db, getTaipeiDateStr()) : null
  });
});

// 快速更新酒水品項秤重規格（空瓶重 / 滿瓶毛重 / 容量 ml）
app.put('/api/items/:id/scale-spec', requirePinIfEnabled, (req, res) => {
  const db = readDb();
  const item = db.items.find(i => i.id === req.params.id);
  if (!item) return res.status(404).json({ error: '找不到該品項' });

  const { tareWeightG, fullGrossWeightG, bottleVolumeMl, enableWeightScale = true } = req.body || {};
  const tare = Math.max(0, round2(Number(tareWeightG) || 0));
  const fullGross = Math.max(0, round2(Number(fullGrossWeightG) || 0));
  const vol = Math.max(0, round2(Number(bottleVolumeMl) || 0));

  if (enableWeightScale && (tare <= 0 || fullGross <= tare)) {
    return res.status(400).json({ error: '滿瓶毛重必須大於空瓶重，且兩者皆須大於 0 (g)' });
  }

  item.enableWeightScale = Boolean(enableWeightScale);
  item.trackMode = item.enableWeightScale ? 'unit_bottle' : item.trackMode;
  item.tareWeightG = tare;
  item.fullGrossWeightG = fullGross;
  item.fullNetWeightG = fullGross > tare ? round2(fullGross - tare) : 0;
  item.bottleVolumeMl = vol;
  item.updatedAt = new Date().toISOString();

  writeDb(db);
  broadcastUpdate('item_updated', { id: item.id, scaleSpecUpdated: true });
  res.json({ success: true, item: enrichItem(item, db, getTaipeiDateStr()) });
});

// ============================================================================
// 6. 備料管理 API（製作日期 + 到期日 + 備料貼紙 FS:p101 + 常用範本）
// ============================================================================

app.get('/api/prep', (req, res) => {
  const { containerCode, status = 'active' } = req.query;
  const db = readDb();
  const todayStr = getTaipeiDateStr();

  let batches = db.prepBatches.map(p => enrichPrep(p, db, todayStr));
  if (containerCode) {
    const clean = containerCode.trim().toLowerCase();
    batches = batches.filter(p => p.containerCode.toLowerCase() === clean);
  }
  if (status !== 'all') {
    batches = batches.filter(p => p.status === status);
  }

  batches.sort((a, b) => (a.daysLeft ?? 999) - (b.daysLeft ?? 999));

  res.json({
    taipeiDate: todayStr,
    templates: db.prepTemplates,
    batches
  });
});

app.get('/api/prep/:prepId', (req, res) => {
  const db = readDb();
  const cleanId = req.params.prepId.trim().toLowerCase().replace(/^fs:/i, '');
  const found = db.prepBatches.find(p => p.prepId.toLowerCase() === cleanId);
  if (!found) return res.status(404).json({ error: `查無此備料貼紙編號 (${req.params.prepId})` });

  res.json(enrichPrep(found, db, getTaipeiDateStr()));
});

app.post('/api/prep', requirePinIfEnabled, (req, res) => {
  const db = readDb();
  const {
    name,
    containerCode = 'c2',
    quantity = 1,
    unit = '份',
    madeDate,
    expiryDate,
    shelfLifeDays,
    maker = '廚房人員',
    note = ''
  } = req.body || {};

  if (!name || !name.trim()) return res.status(400).json({ error: '備料名稱為必填欄位' });

  const todayStr = getTaipeiDateStr();
  const finalMadeDate = (madeDate && /^\d{4}-\d{2}-\d{2}$/.test(madeDate.trim())) ? madeDate.trim() : todayStr;
  let finalExpiryDate = (expiryDate && /^\d{4}-\d{2}-\d{2}$/.test(expiryDate.trim())) ? expiryDate.trim() : '';

  if (!finalExpiryDate && shelfLifeDays !== undefined && !isNaN(Number(shelfLifeDays)) && Number(shelfLifeDays) >= 0) {
    const baseMs = Date.parse(`${finalMadeDate}T00:00:00Z`);
    finalExpiryDate = new Date(baseMs + Math.round(Number(shelfLifeDays)) * 86400000).toISOString().slice(0, 10);
  }

  const nowIso = new Date().toISOString();
  const prepId = getNextPrefixedId(db.prepBatches, 'prepId', 'p');
  const numQty = Math.max(0, round2(Number(quantity) || 0));
  const cleanContainer = (containerCode || 'c2').trim().toLowerCase();

  const newPrep = {
    prepId,
    tagPayload: `FS:${prepId}`,
    name: name.trim(),
    containerCode: cleanContainer,
    quantity: numQty,
    unit: (unit || '份').trim(),
    madeDate: finalMadeDate,
    madeAt: nowIso,
    expiryDate: finalExpiryDate,
    maker: (maker || '廚房人員').trim(),
    status: 'active',
    note: (note || '').trim(),
    updatedAt: nowIso
  };

  db.prepBatches.unshift(newPrep);
  db.logs.unshift({
    id: `log-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    timestamp: nowIso,
    itemId: prepId,
    itemName: `[備料] ${newPrep.name}`,
    containerCode: cleanContainer,
    type: 'prep',
    amount: numQty,
    prevStock: 0,
    newStock: numQty,
    stockStatus: '充足',
    reason: `新增備料 (${prepId})：製作日 ${finalMadeDate}${finalExpiryDate ? `｜到期日 ${finalExpiryDate}` : ''}${newPrep.note ? `｜${newPrep.note}` : ''}`,
    operator: newPrep.maker
  });

  writeDb(db);
  broadcastUpdate('prep_created', { prepId, containerCode: cleanContainer });
  res.status(201).json({
    success: true,
    message: `已建立備料「${newPrep.name}」(${newPrep.tagPayload})並即時同步`,
    batch: enrichPrep(newPrep, db, todayStr)
  });
});

app.put('/api/prep/:prepId', requirePinIfEnabled, (req, res) => {
  const db = readDb();
  const cleanId = req.params.prepId.trim().toLowerCase().replace(/^fs:/i, '');
  const idx = db.prepBatches.findIndex(p => p.prepId.toLowerCase() === cleanId);
  if (idx === -1) return res.status(404).json({ error: `查無此備料 (${req.params.prepId})` });

  const existing = db.prepBatches[idx];
  const { name, containerCode, quantity, unit, madeDate, expiryDate, status, maker, note, operator } = req.body || {};
  const nowIso = new Date().toISOString();
  const prevQty = existing.quantity;

  const nextStatus = status && ['active', 'used_up', 'discarded'].includes(status) ? status : existing.status;
  let nextQty = quantity !== undefined && quantity !== '' && !isNaN(Number(quantity))
    ? Math.max(0, round2(Number(quantity)))
    : existing.quantity;
  if (nextStatus === 'used_up' || nextStatus === 'discarded') {
    nextQty = 0;
    autoUnbindTagsForTarget(db, 'prep', existing.prepId, nowIso);
    existing.boundTagCode = '';
  }

  const updated = {
    ...existing,
    name: name !== undefined && name.trim() ? name.trim() : existing.name,
    containerCode: containerCode ? containerCode.trim().toLowerCase() : existing.containerCode,
    quantity: nextQty,
    unit: unit !== undefined && unit.trim() ? unit.trim() : existing.unit,
    madeDate: madeDate !== undefined ? String(madeDate).trim() : existing.madeDate,
    expiryDate: expiryDate !== undefined ? String(expiryDate).trim() : existing.expiryDate,
    maker: maker !== undefined && maker.trim() ? maker.trim() : existing.maker,
    status: nextStatus,
    note: note !== undefined ? String(note).trim() : existing.note,
    updatedAt: nowIso
  };
  db.prepBatches[idx] = updated;

  const statusText = { active: '更新剩餘量', used_up: '已用完', discarded: '逾期／損耗報廢' }[nextStatus];
  db.logs.unshift({
    id: `log-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    timestamp: nowIso,
    itemId: updated.prepId,
    itemName: `[備料] ${updated.name}`,
    containerCode: updated.containerCode,
    type: nextStatus === 'discarded' ? 'waste' : 'prep',
    amount: round2(nextQty - prevQty),
    prevStock: prevQty,
    newStock: nextQty,
    stockStatus: nextStatus === 'active' ? '充足' : '已見底',
    reason: `備料${statusText} (${updated.prepId})：剩餘 ${nextQty} ${updated.unit}${updated.expiryDate ? `｜到期日 ${updated.expiryDate}` : ''}`,
    operator: (operator || updated.maker || '廚房人員').trim()
  });

  writeDb(db);
  broadcastUpdate('prep_updated', { prepId: updated.prepId, status: updated.status });
  res.json({
    success: true,
    message: `備料「${updated.name}」已${statusText}`,
    batch: enrichPrep(updated, db, getTaipeiDateStr())
  });
});

app.delete('/api/prep/:prepId', requirePinIfEnabled, (req, res) => {
  const db = readDb();
  const cleanId = req.params.prepId.trim().toLowerCase().replace(/^fs:/i, '');
  const exists = db.prepBatches.some(p => p.prepId.toLowerCase() === cleanId);
  if (!exists) return res.status(404).json({ error: `查無此備料 (${req.params.prepId})` });

  db.prepBatches = db.prepBatches.filter(p => p.prepId.toLowerCase() !== cleanId);
  autoUnbindTagsForTarget(db, 'prep', cleanId);
  writeDb(db);
  broadcastUpdate('prep_deleted', { prepId: cleanId });
  res.json({ success: true });
});

app.post('/api/prep/templates', requirePinIfEnabled, (req, res) => {
  const db = readDb();
  const { name, containerCode = 'c2', defaultShelfLifeDays = 3, defaultUnit = '份', note = '' } = req.body || {};
  if (!name || !name.trim()) return res.status(400).json({ error: '範本名稱為必填' });

  const tpl = {
    id: getNextPrefixedId(db.prepTemplates, 'id', 'pt'),
    name: name.trim(),
    containerCode: containerCode.trim().toLowerCase(),
    defaultShelfLifeDays: Math.max(0, Math.round(Number(defaultShelfLifeDays) || 0)),
    defaultUnit: (defaultUnit || '份').trim(),
    note: (note || '').trim()
  };
  db.prepTemplates.push(tpl);
  writeDb(db);
  broadcastUpdate('prep_template_changed', { id: tpl.id });
  res.status(201).json(tpl);
});

app.delete('/api/prep/templates/:id', requirePinIfEnabled, (req, res) => {
  const db = readDb();
  db.prepTemplates = db.prepTemplates.filter(t => t.id !== req.params.id);
  writeDb(db);
  broadcastUpdate('prep_template_changed', { deletedId: req.params.id });
  res.json({ success: true });
});

// ============================================================================
// 7. Web 後台管理系統 API (Dashboard / 食材 CRUD / 手動調整 / Logs)
// ============================================================================

app.get('/api/dashboard', (req, res) => {
  const db = readDb();
  const todayStr = getTaipeiDateStr();
  const items = db.items.map(it => enrichItem(it, db, todayStr));
  const logs = db.logs || [];
  const containers = db.containers.map(c => enrichContainer(c, db, todayStr));
  const expiryAlerts = buildExpiryAlerts(db, todayStr);

  const totalItems = items.length;
  const urgentRestockList = items
    .filter(isItemLowStock)
    .sort((a, b) => {
      const priority = { '已見底': 0, '需叫貨': 1, '充足': 2 };
      const pa = priority[a.stockStatus] ?? 1;
      const pb = priority[b.stockStatus] ?? 1;
      if (pa !== pb) return pa - pb;
      return (Number(a.stock) / (Number(a.safeStock) || 1)) - (Number(b.stock) / (Number(b.safeStock) || 1));
    });

  const todayLogs = logs.filter(log => log.timestamp && getTaipeiDateStr(log.timestamp) === todayStr);
  const activePrepCount = db.prepBatches.filter(p => p.status === 'active').length;
  const activeBottleCount = db.itemUnits.filter(
    u => u.unitKind === 'bottle' && (u.status === 'sealed' || u.status === 'opened')
  ).length;

  res.json({
    version: '3.0',
    syncSeq,
    taipeiDate: todayStr,
    totalItems,
    lowStockCount: urgentRestockList.length,
    todayLogsCount: todayLogs.length,
    todayReceiveCount: todayLogs.filter(l => l.type === 'inbound').length,
    todayStocktakeCount: todayLogs.filter(l => l.type === 'stocktake' || l.type === 'weigh').length,
    containersCount: containers.length,
    checkedContainersToday: containers.filter(c => c.checkedToday).length,
    activePrepCount,
    activeBottleCount,
    expiredCount: expiryAlerts.filter(a => a.expiryStatus === 'expired').length,
    expiringSoonCount: expiryAlerts.filter(a => a.expiryStatus === 'expiring_soon').length,
    expiryAlerts,
    containers,
    categories: containers,
    urgentRestockList,
    tunnelUrl: detectTunnelUrl(),
    pinEnabled: Boolean(db.settings.storePin)
  });
});

app.get('/api/items', (req, res) => {
  const { containerCode, categoryId, search, lowStockOnly } = req.query;
  const db = readDb();
  const todayStr = getTaipeiDateStr();
  let items = db.items.map(it => enrichItem(it, db, todayStr));

  const filterCode = (containerCode || categoryId || '').trim().toLowerCase();
  if (filterCode) items = items.filter(item => item.containerCode.toLowerCase() === filterCode);
  if (search) {
    const q = search.toLowerCase();
    items = items.filter(item =>
      item.name.toLowerCase().includes(q) ||
      item.id.toLowerCase().includes(q) ||
      (item.supplier && item.supplier.toLowerCase().includes(q))
    );
  }
  if (lowStockOnly === 'true') items = items.filter(isItemLowStock);

  res.json(items);
});

app.get('/api/items/:id', (req, res) => {
  const db = readDb();
  const item = db.items.find(i => i.id === req.params.id);
  if (!item) return res.status(404).json({ error: '找不到該食材品項' });
  res.json(enrichItem(item, db, getTaipeiDateStr()));
});

app.post('/api/items', requirePinIfEnabled, (req, res) => {
  const db = readDb();
  const {
    name,
    containerCode,
    categoryId,
    stock,
    unit,
    safeStock,
    supplier,
    note,
    operator,
    trackMode,
    enableWeightScale,
    tareWeightG,
    fullGrossWeightG,
    bottleVolumeMl
  } = req.body || {};

  const targetCode = (containerCode || categoryId || '').trim().toLowerCase();
  if (!name || !name.trim() || !targetCode) {
    return res.status(400).json({ error: '品項名稱與所屬固定分區為必填欄位' });
  }

  const container = db.containers.find(c => c.code.toLowerCase() === targetCode);
  if (!container) return res.status(400).json({ error: `找不到固定分區 ${targetCode}` });

  const newId = getNextPrefixedId(db.items, 'id', 'i');
  const numStock = Math.max(0, round2(Number(stock) || 0));
  const numSafe = Math.max(0, round2(Number(safeStock) || 0));
  const tare = Math.max(0, round2(Number(tareWeightG) || 0));
  const fullGross = Math.max(0, round2(Number(fullGrossWeightG) || 0));
  const fullNet = fullGross > tare ? round2(fullGross - tare) : 0;
  const volMl = Math.max(0, round2(Number(bottleVolumeMl) || 0));
  const useScale = Boolean(enableWeightScale || (tare > 0 && fullGross > tare));
  const finalTrackMode = (trackMode === 'unit_bottle' || useScale) ? 'unit_bottle' : 'bulk';
  const nowIso = new Date().toISOString();

  const newItem = {
    id: newId,
    name: name.trim(),
    containerCode: container.code,
    categoryId: container.code,
    categoryName: container.name,
    stock: numStock,
    unit: (unit || (useScale ? '瓶' : '個')).trim(),
    safeStock: numSafe,
    stockStatus: deriveStockStatus(numStock, numSafe),
    supplier: (supplier || '').trim(),
    note: (note || '').trim(),
    trackMode: finalTrackMode,
    enableWeightScale: useScale,
    tareWeightG: tare,
    fullGrossWeightG: fullGross,
    fullNetWeightG: fullNet,
    bottleVolumeMl: volMl,
    updatedAt: nowIso
  };

  db.items.push(newItem);

  // 若新建的是逐瓶追蹤品項且有初始庫存瓶數，自動建立對應單瓶細項
  if (finalTrackMode === 'unit_bottle' && numStock >= 1) {
    const count = Math.min(30, Math.floor(numStock));
    for (let k = 0; k < count; k++) {
      const unitId = getNextPrefixedId(db.itemUnits, 'unitId', 'u');
      db.itemUnits.unshift({
        unitId,
        tagPayload: `FS:${unitId}`,
        itemId: newItem.id,
        itemName: newItem.name,
        containerCode: newItem.containerCode,
        unitKind: 'bottle',
        status: 'sealed',
        receivedAt: nowIso,
        openedAt: null,
        expiryDate: '',
        batchCode: `INIT`,
        lastGrossWeightG: fullGross > 0 ? fullGross : null,
        remainingNetG: fullNet > 0 ? fullNet : null,
        remainingMl: volMl > 0 ? Math.round(volMl) : null,
        remainingRatio: 1,
        quantity: 1,
        unit: newItem.unit,
        supplier: newItem.supplier,
        note: '初始建檔單瓶',
        updatedAt: nowIso
      });
    }
    syncParentItemFromBottleUnits(db, newItem.id, nowIso);
  }

  db.logs.unshift({
    id: `log-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    timestamp: nowIso,
    itemId: newItem.id,
    itemName: newItem.name,
    containerCode: newItem.containerCode,
    type: 'inbound',
    amount: newItem.stock,
    prevStock: 0,
    newStock: newItem.stock,
    stockStatus: newItem.stockStatus,
    reason: '新品項初始建檔入庫',
    operator: (operator || '後台管理員').trim()
  });

  writeDb(db);
  broadcastUpdate('item_created', { id: newItem.id, containerCode: newItem.containerCode });
  res.status(201).json(enrichItem(newItem, db, getTaipeiDateStr()));
});

app.put('/api/items/:id', requirePinIfEnabled, (req, res) => {
  const db = readDb();
  const index = db.items.findIndex(i => i.id === req.params.id);
  if (index === -1) return res.status(404).json({ error: '找不到該食材品項' });

  const existing = db.items[index];
  const {
    name,
    containerCode,
    categoryId,
    stock,
    unit,
    safeStock,
    supplier,
    note,
    trackMode,
    enableWeightScale,
    tareWeightG,
    fullGrossWeightG,
    bottleVolumeMl
  } = req.body || {};

  const nextCode = (containerCode || categoryId || existing.containerCode).trim().toLowerCase();
  const container = db.containers.find(c => c.code.toLowerCase() === nextCode);
  const nextStock = stock !== undefined ? Math.max(0, round2(Number(stock))) : existing.stock;
  const nextSafe = safeStock !== undefined ? Math.max(0, round2(Number(safeStock))) : existing.safeStock;

  const tare = tareWeightG !== undefined ? Math.max(0, round2(Number(tareWeightG) || 0)) : existing.tareWeightG;
  const fullGross = fullGrossWeightG !== undefined ? Math.max(0, round2(Number(fullGrossWeightG) || 0)) : existing.fullGrossWeightG;
  const fullNet = fullGross > tare ? round2(fullGross - tare) : 0;
  const volMl = bottleVolumeMl !== undefined ? Math.max(0, round2(Number(bottleVolumeMl) || 0)) : existing.bottleVolumeMl;
  const useScale = enableWeightScale !== undefined ? Boolean(enableWeightScale) : existing.enableWeightScale;
  const nextTrackMode = trackMode !== undefined
    ? (trackMode === 'unit_bottle' || useScale ? 'unit_bottle' : 'bulk')
    : (useScale ? 'unit_bottle' : existing.trackMode);

  const updatedItem = {
    ...existing,
    name: name !== undefined && name.trim() ? name.trim() : existing.name,
    containerCode: container ? container.code : existing.containerCode,
    categoryId: container ? container.code : existing.containerCode,
    categoryName: container ? container.name : existing.categoryName,
    stock: nextStock,
    unit: unit !== undefined && unit.trim() ? unit.trim() : existing.unit,
    safeStock: nextSafe,
    stockStatus: deriveStockStatus(nextStock, nextSafe),
    supplier: supplier !== undefined ? supplier.trim() : existing.supplier,
    note: note !== undefined ? note.trim() : existing.note,
    trackMode: nextTrackMode,
    enableWeightScale: useScale,
    tareWeightG: tare,
    fullGrossWeightG: fullGross,
    fullNetWeightG: fullNet,
    bottleVolumeMl: volMl,
    updatedAt: new Date().toISOString()
  };

  db.items[index] = updatedItem;
  db.itemUnits.forEach(u => {
    if (u.itemId === updatedItem.id) {
      u.itemName = updatedItem.name;
      u.containerCode = updatedItem.containerCode;
    }
  });
  if (updatedItem.trackMode === 'unit_bottle') {
    reconcileBottleUnitsToTargetStock(db, updatedItem, nextStock, updatedItem.updatedAt, { note: '主檔修改自動對帳單瓶' });
  }

  writeDb(db);
  broadcastUpdate('item_updated', { id: updatedItem.id });
  res.json(enrichItem(updatedItem, db, getTaipeiDateStr()));
});

app.delete('/api/items/:id', requirePinIfEnabled, (req, res) => {
  const db = readDb();
  const id = req.params.id;
  const item = db.items.find(i => i.id === id);
  if (!item) return res.status(404).json({ error: '找不到該食材品項' });

  const nowIso = new Date().toISOString();
  db.items = db.items.filter(i => i.id !== id);
  db.itemUnits.filter(u => u.itemId === id).forEach(u => autoUnbindTagsForTarget(db, 'unit', u.unitId, nowIso));
  db.itemUnits = db.itemUnits.filter(u => u.itemId !== id);
  db.logs.unshift({
    id: `log-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    timestamp: nowIso,
    itemId: id,
    itemName: item.name,
    containerCode: item.containerCode,
    type: 'waste',
    amount: -round2(Number(item.stock)),
    prevStock: round2(Number(item.stock)),
    newStock: 0,
    stockStatus: '已見底',
    reason: '品項刪除下架',
    operator: '後台管理員'
  });

  writeDb(db);
  broadcastUpdate('item_deleted', { id });
  res.json({ success: true, message: '品項已成功刪除' });
});

app.post('/api/items/:id/adjust', requirePinIfEnabled, (req, res) => {
  const db = readDb();
  const id = req.params.id;
  const item = db.items.find(i => i.id === id);
  if (!item) return res.status(404).json({ error: '品項不存在' });

  const { type = 'inbound', amount, reason, operator } = req.body || {};
  const numAmount = Math.abs(round2(Number(amount)));
  if (!numAmount || isNaN(numAmount) || numAmount <= 0) {
    return res.status(400).json({ error: '異動數量必須大於 0' });
  }

  const prevStock = round2(Number(item.stock) || 0);
  const isInbound = type === 'inbound';
  const newStock = isInbound ? round2(prevStock + numAmount) : Math.max(0, round2(prevStock - numAmount));
  const actualDiff = round2(newStock - prevStock);
  const nowIso = new Date().toISOString();
  if (item.trackMode === 'unit_bottle') {
    reconcileBottleUnitsToTargetStock(db, item, newStock, nowIso, {
      note: (reason || (isInbound ? '後台進貨調整單瓶' : '後台出庫核銷單瓶')).trim()
    });
  } else {
    item.stock = newStock;
    item.stockStatus = deriveStockStatus(newStock, item.safeStock);
    item.updatedAt = nowIso;
  }
  const finalStock = round2(Number(item.stock) || 0);
  const finalDiff = round2(finalStock - prevStock);

  const logRecord = {
    id: `log-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    timestamp: nowIso,
    itemId: item.id,
    itemName: item.name,
    containerCode: item.containerCode,
    type: ['inbound', 'outbound', 'waste', 'stocktake', 'weigh', 'prep'].includes(type) ? type : 'inbound',
    amount: finalDiff,
    prevStock,
    newStock: finalStock,
    stockStatus: item.stockStatus,
    reason: (reason || (isInbound ? '後台進貨入庫 (+)' : type === 'waste' ? '損耗報廢 (-)' : '後台手動出庫 (-)')).trim(),
    operator: (operator || '後台管理員').trim()
  };

  db.logs.unshift(logRecord);
  writeDb(db);
  broadcastUpdate('item_adjusted', { id: item.id, type: logRecord.type });

  res.json({ success: true, item: enrichItem(item, db, getTaipeiDateStr()), log: logRecord });
});

app.get('/api/logs', (req, res) => {
  const { itemId, type, containerCode, limit } = req.query;
  const db = readDb();
  let logs = db.logs || [];

  if (itemId) logs = logs.filter(l => l.itemId === itemId);
  if (type) logs = logs.filter(l => l.type === type);
  if (containerCode) logs = logs.filter(l => l.containerCode === containerCode);
  if (limit) logs = logs.slice(0, parseInt(limit, 10));

  res.json(logs);
});

app.get('/api/q', (req, res) => {
  const { c, i, u, p } = req.query;
  const db = readDb();
  const todayStr = getTaipeiDateStr();

  if (u) {
    const clean = String(u).trim().toLowerCase().replace(/^fs:/i, '');
    const unitObj = db.itemUnits.find(x => x.unitId.toLowerCase() === clean);
    if (!unitObj) return res.status(404).json({ error: '查無此單瓶/細項代碼' });
    const item = db.items.find(it => it.id === unitObj.itemId);
    const container = db.containers.find(cat => cat.code === unitObj.containerCode);
    return res.json({
      type: 'unit',
      code: unitObj.unitId,
      unit: enrichUnit(unitObj, db, todayStr),
      item: item ? enrichItem(item, db, todayStr) : null,
      category: container ? enrichContainer(container, db, todayStr) : null
    });
  }
  if (p) {
    const clean = String(p).trim().toLowerCase().replace(/^fs:/i, '');
    const prepObj = db.prepBatches.find(x => x.prepId.toLowerCase() === clean);
    if (!prepObj) return res.status(404).json({ error: '查無此備料代碼' });
    return res.json({ type: 'prep', code: prepObj.prepId, prep: enrichPrep(prepObj, db, todayStr) });
  }
  if (c) {
    const clean = String(c).trim().toLowerCase().replace(/^fs:/i, '');
    const container = db.containers.find(cat => cat.code.toLowerCase() === clean);
    if (!container) return res.status(404).json({ error: '查無此分區代碼' });
    const items = db.items.filter(it => it.containerCode === container.code).map(it => enrichItem(it, db, todayStr));
    return res.json({
      type: 'category',
      code: container.code,
      category: enrichContainer(container, db, todayStr),
      items
    });
  }
  if (i) {
    const item = db.items.find(it => it.id === i);
    if (!item) return res.status(404).json({ error: '查無此品項代碼' });
    const container = db.containers.find(cat => cat.code === item.containerCode);
    return res.json({
      type: 'item',
      code: i,
      item: enrichItem(item, db, todayStr),
      category: container ? enrichContainer(container, db, todayStr) : null
    });
  }
  res.status(400).json({ error: '請提供 c (分區)、u (單瓶細項)、p (備料) 或 i (品項) 參數' });
});

// ============================================================================
// 8. 預製空白貼紙池 (Tag Pool) + 掃碼解析 (resolve) + 手機即掃即綁 (bind/unbind)
// ============================================================================

app.get('/api/tags', (req, res) => {
  const { status = 'all' } = req.query;
  const db = readDb();
  const todayStr = getTaipeiDateStr();

  let list = (db.tags || []).map(t => {
    let liveDetail = null;
    if (t.status === 'bound') {
      if (t.targetType === 'container') {
        const c = db.containers.find(x => x.code === t.targetId);
        if (c) liveDetail = { name: c.name, code: c.code };
      } else if (t.targetType === 'unit') {
        const u = db.itemUnits.find(x => x.unitId === t.targetId);
        if (u) liveDetail = enrichUnit(u, db, todayStr);
      } else if (t.targetType === 'prep') {
        const p = db.prepBatches.find(x => x.prepId === t.targetId);
        if (p) liveDetail = enrichPrep(p, db, todayStr);
      }
    }
    return {
      ...t,
      tagKind: /^UID-/i.test(t.tagCode) ? 'nfc' : 'qr',
      liveDetail
    };
  });

  if (status === 'bound' || status === 'unbound') {
    list = list.filter(t => t.status === status);
  }

  res.json({
    total: (db.tags || []).length,
    boundCount: (db.tags || []).filter(t => t.status === 'bound').length,
    unboundCount: (db.tags || []).filter(t => t.status === 'unbound').length,
    tags: list
  });
});

// 事前批量生成預製空白貼紙編號（例：T001 ~ T060），供 Web 一次印整張貼紙放現場使用
app.post('/api/tags/generate', requirePinIfEnabled, (req, res) => {
  const db = readDb();
  const rawCount = Math.max(1, Math.min(200, Math.round(Number(req.body?.count) || 30)));
  const prefix = String(req.body?.prefix || 'T').trim().toUpperCase().replace(/[^A-Z0-9]/g, '') || 'T';
  const nowIso = new Date().toISOString();

  let nextNum = getNextTagNumber(db.tags, prefix);
  const created = [];

  for (let i = 0; i < rawCount; i++) {
    const numStr = String(nextNum).padStart(3, '0');
    const tagCode = `${prefix}${numStr}`;
    nextNum += 1;
    if (db.tags.some(t => t.tagCode.toLowerCase() === tagCode.toLowerCase())) continue;

    const entry = {
      tagCode,
      tagPayload: `FS:${tagCode}`,
      status: 'unbound',
      targetType: null,
      targetId: null,
      targetLabel: '',
      createdAt: nowIso,
      boundAt: null,
      updatedAt: nowIso
    };
    db.tags.push(entry);
    created.push(entry);
  }

  writeDb(db);
  broadcastUpdate('tags_generated', { count: created.length });
  res.status(201).json({
    success: true,
    message: `已批量生成 ${created.length} 張預製貼紙 (${created[0]?.tagPayload || ''} ~ ${created[created.length - 1]?.tagPayload || ''})`,
    created
  });
});

// 輔助：檢查代碼是否屬於系統保留之分區 / 單瓶 / 備料直接編號（防止 c5/u1/p1 被誤當成空白貼紙二次綁定！）
function describeDirectSystemTarget(db, code) {
  if (!code) return null;
  const lc = String(code).trim().toLowerCase();
  const c = (db.containers || []).find(x => x.code.toLowerCase() === lc);
  if (c) return { type: 'container', id: c.code, label: `分區：${c.name} (${c.code})`, active: true };
  const u = (db.itemUnits || []).find(x => x.unitId.toLowerCase() === lc);
  if (u) return { type: 'unit', id: u.unitId, label: `${u.itemName} (${u.unitId})`, active: u.status === 'sealed' || u.status === 'opened' };
  const p = (db.prepBatches || []).find(x => x.prepId.toLowerCase() === lc);
  if (p) return { type: 'prep', id: p.prepId, label: `[備料] ${p.name} (${p.prepId})`, active: p.status === 'active' };
  if (/^[cup]\d+$/i.test(lc)) return { type: 'reserved', id: lc, label: `系統代碼 ${lc}`, active: true };
  return null;
}

function resolveDirectLegacy(db, code, todayStr) {
  const lc = String(code || '').trim().toLowerCase();
  if (!lc) return null;

  const directContainer = db.containers.find(c => c.code.toLowerCase() === lc);
  if (directContainer) {
    return {
      bound: true,
      tagCode: directContainer.code,
      tagPayload: `FS:${directContainer.code}`,
      targetType: 'container',
      targetId: directContainer.code,
      container: enrichContainer(directContainer, db, todayStr)
    };
  }

  const directUnit = db.itemUnits.find(
    u => u.unitId.toLowerCase() === lc && (u.status === 'sealed' || u.status === 'opened')
  );
  if (directUnit) {
    const item = db.items.find(i => i.id === directUnit.itemId) || null;
    const container = db.containers.find(c => c.code === directUnit.containerCode) || null;
    return {
      bound: true,
      tagCode: directUnit.unitId,
      tagPayload: `FS:${directUnit.unitId}`,
      targetType: 'unit',
      targetId: directUnit.unitId,
      unit: enrichUnit(directUnit, db, todayStr),
      item: item ? enrichItem(item, db, todayStr) : null,
      container: container ? enrichContainer(container, db, todayStr) : null
    };
  }

  const directPrep = db.prepBatches.find(
    p => p.prepId.toLowerCase() === lc && p.status === 'active'
  );
  if (directPrep) {
    return {
      bound: true,
      tagCode: directPrep.prepId,
      tagPayload: `FS:${directPrep.prepId}`,
      targetType: 'prep',
      targetId: directPrep.prepId,
      prep: enrichPrep(directPrep, db, todayStr)
    };
  }

  return null;
}

function resolvePoolTagRecord(db, poolTag, todayStr) {
  if (!poolTag || poolTag.status !== 'bound' || !poolTag.targetType || !poolTag.targetId) return null;
  if (poolTag.targetType === 'container') {
    const container = db.containers.find(c => c.code.toLowerCase() === String(poolTag.targetId).toLowerCase());
    if (container) {
      return {
        bound: true,
        tagCode: poolTag.tagCode,
        tagPayload: poolTag.tagPayload,
        targetType: 'container',
        targetId: container.code,
        container: enrichContainer(container, db, todayStr)
      };
    }
  } else if (poolTag.targetType === 'unit') {
    const unitObj = db.itemUnits.find(
      u => u.unitId.toLowerCase() === String(poolTag.targetId).toLowerCase() && (u.status === 'sealed' || u.status === 'opened')
    );
    if (unitObj) {
      const item = db.items.find(i => i.id === unitObj.itemId) || null;
      const container = db.containers.find(c => c.code === unitObj.containerCode) || null;
      return {
        bound: true,
        tagCode: poolTag.tagCode,
        tagPayload: poolTag.tagPayload,
        targetType: 'unit',
        targetId: unitObj.unitId,
        unit: enrichUnit(unitObj, db, todayStr),
        item: item ? enrichItem(item, db, todayStr) : null,
        container: container ? enrichContainer(container, db, todayStr) : null
      };
    }
  } else if (poolTag.targetType === 'prep') {
    const prepObj = db.prepBatches.find(
      p => p.prepId.toLowerCase() === String(poolTag.targetId).toLowerCase() && p.status === 'active'
    );
    if (prepObj) {
      return {
        bound: true,
        tagCode: poolTag.tagCode,
        tagPayload: poolTag.tagPayload,
        targetType: 'prep',
        targetId: prepObj.prepId,
        prep: enrichPrep(prepObj, db, todayStr)
      };
    }
  }
  // 目標已核銷／不存在時自動歸回未綁定
  poolTag.status = 'unbound';
  poolTag.targetType = null;
  poolTag.targetId = null;
  poolTag.targetLabel = '';
  poolTag.boundAt = null;
  writeDb(db);
  return null;
}

// 掃描任意預製 QR / NFC 貼紙（FS:T017、UID-xxxx、FS:c5、FS:u1、FS:p1）統一解析
app.get('/api/tags/:tagCode/resolve', (req, res) => {
  const db = readDb();
  const todayStr = getTaipeiDateStr();
  const cleanCode = normalizeTagCode(req.params.tagCode);
  const ndefRaw = typeof req.query.ndef === 'string' ? req.query.ndef.trim() : '';
  const cleanNdef = ndefRaw ? normalizeTagCode(ndefRaw) : '';
  if (!cleanCode) return res.status(400).json({ error: '貼紙編號不可為空' });

  // 1. 優先以主鍵（NFC 硬體 UID 或預製 QR 碼 T001）查詢貼紙池 (db.tags) —— 嚴格唯一真相來源
  const poolTag = (db.tags || []).find(t => t.tagCode.toLowerCase() === cleanCode.toLowerCase());
  const poolResolved = resolvePoolTagRecord(db, poolTag, todayStr);
  if (poolResolved) return res.json(poolResolved);

  // 2. 若 NFC 晶片 UID 尚未建檔，但晶片內曾有舊版 NDEF 文字（例如舊寫入的 FS:c5 / FS:T001），回退解析該 NDEF 避免重複綁定
  if (cleanNdef && cleanNdef.toLowerCase() !== cleanCode.toLowerCase()) {
    const ndefPool = (db.tags || []).find(t => t.tagCode.toLowerCase() === cleanNdef.toLowerCase());
    const ndefPoolResolved = resolvePoolTagRecord(db, ndefPool, todayStr);
    if (ndefPoolResolved) return res.json(ndefPoolResolved);

    const ndefLegacy = resolveDirectLegacy(db, cleanNdef, todayStr);
    if (ndefLegacy) return res.json(ndefLegacy);
  }

  // 3. 向後相容直接 QR 編號（c1~c5 / u1~uN / p1~pN）
  const directLegacy = resolveDirectLegacy(db, cleanCode, todayStr);
  if (directLegacy) return res.json(directLegacy);

  // 4. 確實尚未綁定 -> App 立刻跳出「一鍵綁定視窗」
  return res.json({
    bound: false,
    tagCode: poolTag ? poolTag.tagCode : cleanCode,
    tagPayload: `FS:${poolTag ? poolTag.tagCode : cleanCode}`,
    inPool: Boolean(poolTag)
  });
});

// 手機 App 一掃即綁定（嚴格 1 對 1 單次綁定鎖：每張貼紙與每個目標皆僅能綁定一次！）
app.post('/api/tags/bind', requirePinIfEnabled, (req, res) => {
  const db = readDb();
  const todayStr = getTaipeiDateStr();
  const nowIso = new Date().toISOString();
  const {
    tagCode: rawTagCode,
    existingNdef = '',
    targetType,
    targetId,
    operator = '現場人員',
    // 若 targetType='unit' 且無 targetId -> 同時新建單瓶並進貨 +1
    itemId,
    expiryDate = '',
    batchCode = '',
    note = '',
    // 若 targetType='prep' 且無 targetId -> 同時新建備料
    name,
    containerCode,
    quantity,
    unit,
    madeDate,
    shelfLifeDays
  } = req.body || {};

  const tagCode = normalizeTagCode(rawTagCode);
  if (!tagCode) return res.status(400).json({ error: '請提供有效的貼紙編號 (tagCode)' });
  if (!['container', 'unit', 'prep'].includes(targetType)) {
    return res.status(400).json({ error: 'targetType 必須為 container、unit 或 prep' });
  }

  // 規則 1：禁止把既有的分區 / 單瓶 / 備料系統代碼 (c1, u1, p1) 當成空白貼紙再綁定到其他項目！
  const reservedSelf = describeDirectSystemTarget(db, tagCode);
  if (reservedSelf) {
    return res.status(409).json({
      error: `FS:${tagCode} 屬於「${reservedSelf.label}」固定代碼，不能重複綁定到其他項目！請改用尚未綁定的預製貼紙 (FS:T...) 或全新空白 NFC 貼紙。`,
      alreadyBound: true
    });
  }

  // 規則 2：每張貼紙（預製 QR 或 NFC 晶片 UID）只能綁定一次，不可同時綁分區又綁細項！
  let poolTag = db.tags.find(t => t.tagCode.toLowerCase() === tagCode.toLowerCase());
  if (poolTag && poolTag.status === 'bound') {
    // 順手確認舊目標是否仍有效，若目標已核銷/刪除則先釋放
    const stillValid = resolvePoolTagRecord(db, poolTag, todayStr);
    if (stillValid) {
      return res.status(409).json({
        error: `此貼紙 (${poolTag.tagCode}) 已綁定在「${poolTag.targetLabel || poolTag.targetId}」，每張貼紙只能綁定一次！如需重用請先核銷或到貼紙中心解綁。`,
        alreadyBound: true,
        existing: poolTag
      });
    }
  }

  // 規則 3：若是 NFC 晶片且內部殘留舊版 NDEF 文字（例如舊寫的 FS:c5 / FS:u1），也禁止混綁！
  const cleanNdef = existingNdef ? normalizeTagCode(existingNdef) : '';
  if (cleanNdef && cleanNdef.toLowerCase() !== tagCode.toLowerCase()) {
    const ndefBound = db.tags.find(t => t.tagCode.toLowerCase() === cleanNdef.toLowerCase() && t.status === 'bound');
    if (ndefBound && resolvePoolTagRecord(db, ndefBound, todayStr)) {
      return res.status(409).json({
        error: `此 NFC 貼紙內已有「${ndefBound.targetLabel || ndefBound.targetId}」的綁定資料，每張貼紙只能綁定一次！`,
        alreadyBound: true,
        existing: ndefBound
      });
    }
    const legacyNdef = describeDirectSystemTarget(db, cleanNdef);
    if (legacyNdef && legacyNdef.active) {
      return res.status(409).json({
        error: `此 NFC 貼紙已寫入舊代碼「${legacyNdef.label} (FS:${legacyNdef.id})」，不可重複綁定到其他分區或細項！請使用全新的空白 NFC 貼紙。`,
        alreadyBound: true
      });
    }
  }

  let resolvedTargetId = '';
  let resolvedLabel = '';
  let extraPayload = {};

  if (targetType === 'container') {
    const cleanC = String(targetId || containerCode || '').trim().toLowerCase();
    const container = db.containers.find(c => c.code.toLowerCase() === cleanC);
    if (!container) return res.status(404).json({ error: `找不到分區 ${cleanC}` });

    // 規則 4：每個分區只能綁定一張貼紙（嚴格 1 對 1）
    const existingForContainer = db.tags.find(
      t => t.status === 'bound' && t.targetType === 'container' && String(t.targetId).toLowerCase() === container.code.toLowerCase()
    );
    if (existingForContainer) {
      return res.status(409).json({
        error: `分區「${container.name} (${container.code})」已綁定貼紙 ${existingForContainer.tagCode}，每個分區只能綁定一次！如需更換請先至貼紙中心解綁。`,
        targetAlreadyBound: true,
        existing: existingForContainer
      });
    }

    resolvedTargetId = container.code;
    resolvedLabel = `分區：${container.name} (${container.code})`;
    extraPayload = { container: enrichContainer(container, db, todayStr) };
  } else if (targetType === 'unit') {
    if (targetId) {
      const unitObj = db.itemUnits.find(u => u.unitId.toLowerCase() === String(targetId).trim().toLowerCase());
      if (!unitObj) return res.status(404).json({ error: `找不到單瓶細項 ${targetId}` });

      // 規則 4：每個單瓶細項只能綁定一張貼紙（嚴格 1 對 1）
      const existingForUnit = db.tags.find(
        t => t.status === 'bound' && t.targetType === 'unit' && String(t.targetId).toLowerCase() === unitObj.unitId.toLowerCase()
      );
      if (existingForUnit) {
        return res.status(409).json({
          error: `「${unitObj.itemName} (${unitObj.unitId})」已綁定貼紙 ${existingForUnit.tagCode}，每瓶只能綁定一次！如需更換請先解綁。`,
          targetAlreadyBound: true,
          existing: existingForUnit
        });
      }

      unitObj.boundTagCode = tagCode;
      unitObj.tagPayload = `FS:${tagCode}`;
      unitObj.updatedAt = nowIso;
      resolvedTargetId = unitObj.unitId;
      resolvedLabel = `${unitObj.itemName} (${unitObj.unitId})`;
      extraPayload = { unit: enrichUnit(unitObj, db, todayStr) };
    } else {
      // 掃空白貼紙直接建立新單瓶並 +1 入庫！
      const item = db.items.find(i => i.id === itemId);
      if (!item) return res.status(404).json({ error: '請選擇要綁定的酒水／食材品項' });

      const prevStock = round2(Number(item.stock) || 0);
      const newUnitId = getNextPrefixedId(db.itemUnits, 'unitId', 'u');
      const isBottle = item.trackMode === 'unit_bottle' || item.enableWeightScale;
      const numQty = isBottle ? 1 : Math.max(0.01, round2(Number(quantity) || 1));
      const cleanExp = String(expiryDate || '').trim();
      const newUnit = {
        unitId: newUnitId,
        boundTagCode: tagCode,
        tagPayload: `FS:${tagCode}`,
        itemId: item.id,
        itemName: item.name,
        containerCode: item.containerCode,
        unitKind: isBottle ? 'bottle' : 'batch',
        status: 'sealed',
        receivedAt: nowIso,
        openedAt: null,
        expiryDate: cleanExp,
        batchCode: (batchCode && String(batchCode).trim()) || `B${todayStr.replace(/-/g, '')}`,
        lastGrossWeightG: item.fullGrossWeightG > 0 ? item.fullGrossWeightG : null,
        remainingNetG: item.fullNetWeightG > 0 ? item.fullNetWeightG : null,
        remainingMl: item.bottleVolumeMl > 0 ? Math.round(item.bottleVolumeMl) : null,
        remainingRatio: 1,
        quantity: numQty,
        unit: item.unit || '瓶',
        supplier: item.supplier || '',
        note: String(note || '').trim(),
        updatedAt: nowIso
      };
      db.itemUnits.unshift(newUnit);

      if (item.trackMode === 'unit_bottle') {
        syncParentItemFromBottleUnits(db, item.id, nowIso);
      } else {
        item.stock = round2(prevStock + numQty);
        item.stockStatus = deriveStockStatus(item.stock, item.safeStock);
        item.updatedAt = nowIso;
      }

      const container = db.containers.find(c => c.code === item.containerCode);
      if (container) container.lastReceiveAt = nowIso;

      db.logs.unshift({
        id: `log-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        timestamp: nowIso,
        itemId: item.id,
        itemName: `${item.name} [FS:${tagCode}]`,
        containerCode: item.containerCode,
        unitId: newUnitId,
        type: 'inbound',
        amount: round2(item.stock - prevStock),
        prevStock,
        newStock: item.stock,
        stockStatus: item.stockStatus,
        expiryDate: cleanExp,
        reason: `掃碼綁定預製貼紙入庫 (FS:${tagCode} ➔ ${newUnitId})${cleanExp ? `｜到期日 ${cleanExp}` : ''}`,
        operator: String(operator || '進貨人員').trim()
      });

      resolvedTargetId = newUnitId;
      resolvedLabel = `${item.name} (${newUnitId})`;
      extraPayload = {
        unit: enrichUnit(newUnit, db, todayStr),
        item: enrichItem(item, db, todayStr)
      };
    }
  } else if (targetType === 'prep') {
    if (targetId) {
      const prepObj = db.prepBatches.find(p => p.prepId.toLowerCase() === String(targetId).trim().toLowerCase());
      if (!prepObj) return res.status(404).json({ error: `找不到備料 ${targetId}` });

      // 規則 4：每批備料只能綁定一張貼紙（嚴格 1 對 1）
      const existingForPrep = db.tags.find(
        t => t.status === 'bound' && t.targetType === 'prep' && String(t.targetId).toLowerCase() === prepObj.prepId.toLowerCase()
      );
      if (existingForPrep) {
        return res.status(409).json({
          error: `備料「${prepObj.name} (${prepObj.prepId})」已綁定貼紙 ${existingForPrep.tagCode}，每批只能綁定一次！如需更換請先解綁。`,
          targetAlreadyBound: true,
          existing: existingForPrep
        });
      }

      prepObj.boundTagCode = tagCode;
      prepObj.tagPayload = `FS:${tagCode}`;
      prepObj.updatedAt = nowIso;
      resolvedTargetId = prepObj.prepId;
      resolvedLabel = `[備料] ${prepObj.name} (${prepObj.prepId})`;
      extraPayload = { prep: enrichPrep(prepObj, db, todayStr) };
    } else {
      // 掃空白貼紙直接建立新備料並綁定！
      if (!name || !String(name).trim()) return res.status(400).json({ error: '請輸入備料名稱' });
      const finalMade = (madeDate && /^\d{4}-\d{2}-\d{2}$/.test(String(madeDate).trim())) ? String(madeDate).trim() : todayStr;
      let finalExp = (expiryDate && /^\d{4}-\d{2}-\d{2}$/.test(String(expiryDate).trim())) ? String(expiryDate).trim() : '';
      if (!finalExp && shelfLifeDays !== undefined && !isNaN(Number(shelfLifeDays))) {
        finalExp = new Date(Date.parse(`${finalMade}T00:00:00Z`) + Math.round(Number(shelfLifeDays)) * 86400000).toISOString().slice(0, 10);
      }
      const newPrepId = getNextPrefixedId(db.prepBatches, 'prepId', 'p');
      const numQty = Math.max(0, round2(Number(quantity) || 1));
      const cleanC = (containerCode || 'c2').trim().toLowerCase();
      const newPrep = {
        prepId: newPrepId,
        boundTagCode: tagCode,
        tagPayload: `FS:${tagCode}`,
        name: String(name).trim(),
        containerCode: cleanC,
        quantity: numQty,
        unit: String(unit || '份').trim(),
        madeDate: finalMade,
        madeAt: nowIso,
        expiryDate: finalExp,
        maker: String(operator || '廚房人員').trim(),
        status: 'active',
        note: String(note || '').trim(),
        updatedAt: nowIso
      };
      db.prepBatches.unshift(newPrep);
      db.logs.unshift({
        id: `log-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        timestamp: nowIso,
        itemId: newPrepId,
        itemName: `[備料] ${newPrep.name} [FS:${tagCode}]`,
        containerCode: cleanC,
        type: 'prep',
        amount: numQty,
        prevStock: 0,
        newStock: numQty,
        stockStatus: '充足',
        reason: `掃碼綁定預製貼紙備料 (FS:${tagCode} ➔ ${newPrepId})：製作日 ${finalMade}${finalExp ? `｜到期日 ${finalExp}` : ''}`,
        operator: newPrep.maker
      });
      resolvedTargetId = newPrepId;
      resolvedLabel = `[備料] ${newPrep.name} (${newPrepId})`;
      extraPayload = { prep: enrichPrep(newPrep, db, todayStr) };
    }
  }

  // 更新或新增到預製貼紙池 (db.tags)
  if (!poolTag) {
    poolTag = {
      tagCode,
      tagPayload: `FS:${tagCode}`,
      status: 'bound',
      targetType,
      targetId: resolvedTargetId,
      targetLabel: resolvedLabel,
      createdAt: nowIso,
      boundAt: nowIso,
      updatedAt: nowIso
    };
    db.tags.push(poolTag);
  } else {
    poolTag.status = 'bound';
    poolTag.targetType = targetType;
    poolTag.targetId = resolvedTargetId;
    poolTag.targetLabel = resolvedLabel;
    poolTag.boundAt = nowIso;
    poolTag.updatedAt = nowIso;
  }

  writeDb(db);
  broadcastUpdate('tag_bound', { tagCode, targetType, targetId: resolvedTargetId });

  res.json({
    success: true,
    message: `貼紙 FS:${tagCode} 已綁定至「${resolvedLabel}」並即時同步！`,
    tag: poolTag,
    ...extraPayload
  });
});

// 手動解除貼紙綁定（歸還空白貼紙池）
app.post('/api/tags/:tagCode/unbind', requirePinIfEnabled, (req, res) => {
  const db = readDb();
  const cleanCode = normalizeTagCode(req.params.tagCode);
  const poolTag = (db.tags || []).find(t => t.tagCode.toLowerCase() === cleanCode.toLowerCase());
  if (!poolTag) return res.status(404).json({ error: `找不到貼紙 ${req.params.tagCode}` });

  const nowIso = new Date().toISOString();
  if (poolTag.targetType === 'unit' && poolTag.targetId) {
    const u = db.itemUnits.find(x => x.unitId === poolTag.targetId);
    if (u) u.boundTagCode = '';
  } else if (poolTag.targetType === 'prep' && poolTag.targetId) {
    const p = db.prepBatches.find(x => x.prepId === poolTag.targetId);
    if (p) p.boundTagCode = '';
  }

  poolTag.status = 'unbound';
  poolTag.targetType = null;
  poolTag.targetId = null;
  poolTag.targetLabel = '';
  poolTag.boundAt = null;
  poolTag.updatedAt = nowIso;

  writeDb(db);
  broadcastUpdate('tag_unbound', { tagCode: poolTag.tagCode });
  res.json({ success: true, message: `貼紙 FS:${poolTag.tagCode} 已解綁並可重複使用`, tag: poolTag });
});

app.get('/api/app/download-apk', (req, res) => {
  const apkPath = path.join(__dirname, '..', 'MyFirstApp', 'app', 'build', 'outputs', 'apk', 'debug', 'app-debug.apk');
  if (!fs.existsSync(apkPath)) {
    return res.status(404).json({ error: '尚未建置 APK 檔案，請稍候再試' });
  }
  res.download(apkPath, 'FOODSYNC-NFC-v3.apk');
});

// ── 提供前端正式打包版 (dist/) ＋ 內建 Gzip 壓縮（JS 333KB→94KB，外網 1 秒內秒開！） ──
const DIST_DIR = path.join(__dirname, '..', 'dist');
const gzipCache = new Map();
if (fs.existsSync(DIST_DIR)) {
  app.get('/assets/:filename', (req, res, next) => {
    const safeName = path.basename(req.params.filename || '');
    const filePath = path.join(DIST_DIR, 'assets', safeName);
    if (!fs.existsSync(filePath)) return next();

    const ext = path.extname(safeName).toLowerCase();
    const mime = ext === '.js' ? 'application/javascript; charset=utf-8'
      : ext === '.css' ? 'text/css; charset=utf-8'
      : 'application/octet-stream';

    res.setHeader('Content-Type', mime);
    res.setHeader('Cache-Control', 'public, max-age=604800, immutable');

    const acceptEnc = String(req.headers['accept-encoding'] || '');
    if (acceptEnc.includes('gzip') && (ext === '.js' || ext === '.css')) {
      let gz = gzipCache.get(filePath);
      if (!gz) {
        gz = zlib.gzipSync(fs.readFileSync(filePath), { level: 6 });
        gzipCache.set(filePath, gz);
      }
      res.setHeader('Content-Encoding', 'gzip');
      res.setHeader('Vary', 'Accept-Encoding');
      return res.end(gz);
    }
    return res.sendFile(filePath);
  });

  app.use(express.static(DIST_DIR, { maxAge: 0 }));
  app.get(/^(?!\/api).*/, (req, res) => {
    res.setHeader('Cache-Control', 'no-cache');
    res.sendFile(path.join(DIST_DIR, 'index.html'));
  });
}

app.listen(PORT, '0.0.0.0', () => {
  // 啟動時自動檢查既有 unit_bottle 品項，若總庫存與單瓶細項有舊版落差即自動補齊對帳
  try {
    const db = readDb();
    let healed = 0;
    const nowIso = new Date().toISOString();
    db.items.filter(i => i.trackMode === 'unit_bottle').forEach(it => {
      const res = reconcileBottleUnitsToTargetStock(db, it, it.stock, nowIso, { note: '啟動自動對帳補瓶' });
      if (res.added > 0 || res.removed > 0 || res.adjusted > 0) healed += 1;
    });
    if (healed > 0) {
      writeDb(db);
      console.log(`[FOODSYNC v3 Server] 已自動對帳修復 ${healed} 個單瓶追蹤品項`);
    }
  } catch (e) {
    console.error('Startup bottle reconciliation failed:', e);
  }
  console.log(`[FOODSYNC v3 Server] 後端 API 與 Web 正式版啟動於 http://0.0.0.0:${PORT}`);
});
