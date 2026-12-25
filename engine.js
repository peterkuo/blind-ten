'use strict';

// Pure game logic shared between the browser app and Node unit tests.
const BlindTenEngine = (() => {
  const MODES = {
    c: { id: 'c', targetMs: 10000, bpm: 80, blindAtMs: 2000 },
    q: { id: 'q', targetMs: 5000, bpm: 100, blindAtMs: 2000 },
    d: { id: 'd', targetMs: 7500, bpm: 92, blindAtMs: 2000 }
  };

  const RETRY_LOCK_MS = 300;
  const MAX_HISTORY_PER_MODE = 20;
  const MAX_NAME_LEN = 16;

  // Deterministic FNV-1a 32-bit hash + mulberry32 PRNG for daily challenge parity.
  function hashSeed(str) {
    let h = 2166136261 >>> 0;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619) >>> 0;
    }
    return h >>> 0;
  }

  function mulberry32(seed) {
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function formatLocalDate(date = new Date()) {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, '0');
    const d = String(date.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  function isValidDateString(s) {
    if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
    const [y, m, d] = s.split('-').map(Number);
    if (y < 2020 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return false;
    const dt = new Date(y, m - 1, d);
    return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d;
  }

  const DAILY_TARGETS = [
    6000, 6500, 7000, 7250, 7500, 8000, 8500, 9000,
    9500, 10500, 11000, 11500, 12000, 12500, 13000, 14000
  ];
  const DAILY_BPMS = [64, 68, 72, 76, 84, 88, 92, 96, 104, 108, 112, 116];

  function getDailyConfig(dateStr = formatLocalDate()) {
    const safeDate = isValidDateString(dateStr) ? dateStr : formatLocalDate();
    const rand = mulberry32(hashSeed('blind-ten:daily:' + safeDate));
    const targetMs = DAILY_TARGETS[Math.floor(rand() * DAILY_TARGETS.length)];
    const bpm = DAILY_BPMS[Math.floor(rand() * DAILY_BPMS.length)];
    const beatMs = 60000 / bpm;
    return {
      id: 'd',
      date: safeDate,
      targetMs,
      bpm,
      beatMs,
      blindAtMs: 2000,
      maxMs: Math.max(targetMs * 2.5, 25000)
    };
  }

  function getModeConfig(modeId, dateStr = formatLocalDate()) {
    if (modeId === 'd') return getDailyConfig(dateStr);
    const base = MODES[modeId] || MODES.c;
    return {
      id: base.id,
      date: null,
      targetMs: base.targetMs,
      bpm: base.bpm,
      beatMs: 60000 / base.bpm,
      blindAtMs: base.blindAtMs,
      maxMs: Math.max(base.targetMs * 2.5, 20000)
    };
  }

  function formatSeconds(ms) {
    const clamped = Math.max(0, Math.round(ms));
    return (clamped / 1000).toFixed(3) + 's';
  }

  function formatSignedError(errMs) {
    const rounded = Math.round(errMs);
    const sign = rounded > 0 ? '+' : rounded < 0 ? '−' : '±';
    return `${sign}${(Math.abs(rounded) / 1000).toFixed(3)}s`;
  }

  function formatTargetLabel(targetMs) {
    return (targetMs / 1000).toFixed(3) + 's';
  }

  function classifyError(errMs) {
    const abs = Math.abs(Math.round(errMs));
    if (abs === 0) return { key: 'titleZero', tier: 'perfect' };
    if (abs <= 25) return { key: 'titleAtomic', tier: 'atomic' };
    if (abs <= 80) return { key: 'titleMetronome', tier: 'great' };
    if (abs <= 200) return { key: 'titleTraveler', tier: 'good' };
    if (errMs < 0) return { key: 'titleEarly', tier: 'early' };
    if (abs <= 800) return { key: 'titleLate', tier: 'late' };
    return { key: 'titleLost', tier: 'miss' };
  }

  function sanitizeName(raw) {
    if (typeof raw !== 'string') return '';
    return raw.replace(/[\x00-\x1f\x7f<>]/g, '').trim().slice(0, MAX_NAME_LEN);
  }

  function encodeBase64Url(str) {
    if (typeof TextEncoder !== 'undefined' && typeof btoa === 'function') {
      const bytes = new TextEncoder().encode(str);
      let bin = '';
      for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
      return btoa(bin).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/g, '');
    }
    return Buffer.from(str, 'utf8').toString('base64url');
  }

  function decodeBase64Url(b64) {
    if (typeof b64 !== 'string' || !/^[A-Za-z0-9\-_]*$/.test(b64)) return null;
    if (!b64) return '';
    try {
      if (typeof TextDecoder !== 'undefined' && typeof atob === 'function') {
        const padded = b64.replaceAll('-', '+').replaceAll('_', '/') + '==='.slice((b64.length + 3) % 4);
        const bin = atob(padded);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
      }
      return Buffer.from(b64, 'base64url').toString('utf8');
    } catch {
      return null;
    }
  }

  // Compact fragment format: #t=<mode>.<targetMs>.<elapsedMs>.<bpm>.<dateOr0>.<nameB64>
  function encodeGhostHash(payload) {
    const mode = payload?.mode === 'q' || payload?.mode === 'd' ? payload.mode : 'c';
    const targetMs = Math.round(Number(payload?.targetMs));
    const elapsedMs = Math.round(Number(payload?.elapsedMs));
    const bpm = Math.round(Number(payload?.bpm));
    if (!Number.isFinite(targetMs) || targetMs < 2000 || targetMs > 60000) return '';
    if (!Number.isFinite(elapsedMs) || elapsedMs < 0 || elapsedMs > 120000) return '';
    if (!Number.isFinite(bpm) || bpm < 40 || bpm > 180) return '';
    const date = mode === 'd' && isValidDateString(payload?.date) ? payload.date : '0';
    const name = sanitizeName(payload?.name);
    const nameToken = name ? encodeBase64Url(name) : '';
    return `#t=${mode}.${targetMs}.${elapsedMs}.${bpm}.${date}.${nameToken}`;
  }

  function decodeGhostHash(hash) {
    if (typeof hash !== 'string') return null;
    const match = /(?:^#|&|#)t=([cqd])\.(\d{4,5})\.(\d{1,6})\.(\d{2,3})\.([0-9\-]{1,10})\.([A-Za-z0-9\-_]{0,128})(?:&|$)/.exec(hash);
    if (!match) return null;
    const [, mode, targetStr, elapsedStr, bpmStr, dateToken, nameToken] = match;
    const targetMs = Number(targetStr);
    const elapsedMs = Number(elapsedStr);
    const bpm = Number(bpmStr);
    if (targetMs < 2000 || targetMs > 60000) return null;
    if (elapsedMs < 0 || elapsedMs > 120000) return null;
    if (bpm < 40 || bpm > 180) return null;
    const date = dateToken === '0' ? null : (isValidDateString(dateToken) ? dateToken : null);
    if (mode === 'd' && !date) return null;
    const decodedName = nameToken ? decodeBase64Url(nameToken) : '';
    if (decodedName === null) return null;
    return {
      mode,
      targetMs,
      elapsedMs,
      errMs: elapsedMs - targetMs,
      bpm,
      date,
      name: sanitizeName(decodedName)
    };
  }

  // Compute zoomed millisecond ruler geometry centered on 0ms (exact target).
  function computeRulerScale(playerErrMs, ghostErrMs = null) {
    const errors = [Math.abs(playerErrMs)];
    if (typeof ghostErrMs === 'number' && Number.isFinite(ghostErrMs)) {
      errors.push(Math.abs(ghostErrMs));
    }
    const maxAbs = Math.max(...errors, 10);
    // Snap half-span up to a clean readable ceiling so close duels zoom to ms precision.
    const niceSpans = [25, 50, 100, 150, 250, 400, 600, 1000, 1500, 2500, 4000, 6000, 10000, 20000];
    const needed = maxAbs * 1.28;
    const halfSpan = niceSpans.find(s => s >= needed) || Math.ceil(needed / 5000) * 5000;
    const step = halfSpan <= 50 ? 10 : halfSpan <= 150 ? 25 : halfSpan <= 400 ? 50 :
      halfSpan <= 1000 ? 200 : halfSpan <= 2500 ? 500 : halfSpan <= 6000 ? 1000 : 2500;
    const ticks = [];
    for (let v = -halfSpan; v <= halfSpan; v += step) ticks.push(v);
    if (ticks[0] !== -halfSpan) ticks.unshift(-halfSpan);
    if (ticks[ticks.length - 1] !== halfSpan) ticks.push(halfSpan);
    const toPercent = err => {
      const clamped = Math.max(-halfSpan, Math.min(halfSpan, err));
      return ((clamped + halfSpan) / (halfSpan * 2)) * 100;
    };
    return {
      halfSpan,
      step,
      ticks,
      playerPct: toPercent(playerErrMs),
      ghostPct: ghostErrMs === null ? null : toPercent(ghostErrMs)
    };
  }

  function createEmptyStats() {
    return {
      best: { c: null, q: null, d: {} },
      history: { c: [], q: [], d: [] }
    };
  }

  function sanitizeAttempt(row) {
    if (!row || typeof row !== 'object') return null;
    const targetMs = Math.round(Number(row.targetMs));
    const elapsedMs = Math.round(Number(row.elapsedMs));
    const errMs = elapsedMs - targetMs;
    const ts = Number(row.ts);
    if (!Number.isFinite(targetMs) || targetMs < 2000 || targetMs > 60000) return null;
    if (!Number.isFinite(elapsedMs) || elapsedMs < 0 || elapsedMs > 120000) return null;
    if (!Number.isFinite(ts) || ts < 0) return null;
    const date = isValidDateString(row.date) ? row.date : null;
    return { targetMs, elapsedMs, errMs, ts: Math.round(ts), date };
  }

  function sanitizeStats(raw) {
    const out = createEmptyStats();
    if (!raw || typeof raw !== 'object') return out;
    const validMs = val => {
      if (val === null || val === undefined || val === '' || typeof val === 'boolean') return null;
      const n = Number(val);
      return Number.isFinite(n) && n >= 0 && n <= 120000 ? Math.round(n) : null;
    };
    if (raw.best && typeof raw.best === 'object') {
      for (const m of ['c', 'q']) {
        const v = validMs(raw.best[m]);
        if (v !== null) out.best[m] = v;
      }
      if (raw.best.d && typeof raw.best.d === 'object' && !Array.isArray(raw.best.d)) {
        const entries = Object.entries(raw.best.d)
          .map(([k, v]) => [k, validMs(v)])
          .filter(([k, v]) => isValidDateString(k) && v !== null)
          .sort(([a], [b]) => b.localeCompare(a))
          .slice(0, 14);
        for (const [k, v] of entries) out.best.d[k] = v;
      }
    }
    if (raw.history && typeof raw.history === 'object') {
      for (const m of ['c', 'q', 'd']) {
        if (!Array.isArray(raw.history[m])) continue;
        out.history[m] = raw.history[m]
          .map(sanitizeAttempt)
          .filter(Boolean)
          .slice(-MAX_HISTORY_PER_MODE);
      }
    }
    return out;
  }

  function recordAttempt(stats, modeId, targetMs, elapsedMs, dateStr = null, ts = Date.now()) {
    const next = sanitizeStats(stats);
    const m = modeId === 'q' || modeId === 'd' ? modeId : 'c';
    const safeTarget = Math.round(targetMs);
    const safeElapsed = Math.round(elapsedMs);
    const errMs = safeElapsed - safeTarget;
    const absErr = Math.abs(errMs);
    const safeDate = m === 'd' && isValidDateString(dateStr) ? dateStr : null;

    let isNewBest = false;
    if (m === 'd' && safeDate) {
      if (next.best.d[safeDate] === undefined || absErr < next.best.d[safeDate]) {
        next.best.d[safeDate] = absErr;
        isNewBest = true;
      }
    } else if (m === 'c' || m === 'q') {
      if (next.best[m] === null || absErr < next.best[m]) {
        next.best[m] = absErr;
        isNewBest = true;
      }
    }

    const entry = { targetMs: safeTarget, elapsedMs: safeElapsed, errMs, ts: Math.round(ts), date: safeDate };
    next.history[m] = [...next.history[m], entry].slice(-MAX_HISTORY_PER_MODE);
    return { stats: next, entry, isNewBest };
  }

  function getBestAbsMs(stats, modeId, dateStr = null) {
    const s = sanitizeStats(stats);
    if (modeId === 'd') {
      return dateStr && s.best.d[dateStr] !== undefined ? s.best.d[dateStr] : null;
    }
    return s.best[modeId === 'q' ? 'q' : 'c'];
  }

  function computeHistorySummary(list) {
    if (!Array.isArray(list) || list.length === 0) {
      return { count: 0, meanErrMs: 0, meanAbsMs: 0, spanMs: 500 };
    }
    const errs = list.map(item => item.errMs);
    const meanErrMs = Math.round(errs.reduce((a, b) => a + b, 0) / errs.length);
    const meanAbsMs = Math.round(errs.reduce((a, b) => a + Math.abs(b), 0) / errs.length);
    const maxAbs = Math.max(...errs.map(Math.abs), 150);
    const spanMs = Math.min(10000, Math.max(250, Math.ceil(maxAbs / 100) * 100));
    return { count: list.length, meanErrMs, meanAbsMs, spanMs };
  }

  function compareWithGhost(playerErrMs, ghostErrMs) {
    const pAbs = Math.abs(Math.round(playerErrMs));
    const gAbs = Math.abs(Math.round(ghostErrMs));
    const diffMs = pAbs - gAbs;
    if (diffMs < 0) return { outcome: 'win', diffMs: Math.abs(diffMs) };
    if (diffMs > 0) return { outcome: 'lose', diffMs };
    return { outcome: 'tie', diffMs: 0 };
  }

  return {
    MODES,
    RETRY_LOCK_MS,
    MAX_HISTORY_PER_MODE,
    MAX_NAME_LEN,
    hashSeed,
    mulberry32,
    formatLocalDate,
    isValidDateString,
    getDailyConfig,
    getModeConfig,
    formatSeconds,
    formatSignedError,
    formatTargetLabel,
    classifyError,
    sanitizeName,
    encodeGhostHash,
    decodeGhostHash,
    computeRulerScale,
    createEmptyStats,
    sanitizeStats,
    recordAttempt,
    getBestAbsMs,
    computeHistorySummary,
    compareWithGhost
  };
})();

if (typeof module !== 'undefined') module.exports = BlindTenEngine;
