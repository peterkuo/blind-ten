'use strict';

const el = id => document.getElementById(id);
const E = BlindTenEngine;

const LANG_KEY = 'blind-ten.language';
const STATS_KEY = 'blind-ten.stats';
const NAME_KEY = 'blind-ten.name';
const MUTE_KEY = 'blind-ten.mute';

const language = el('language');
const dialog = document.querySelector('dialog');
const SVG_NS = 'http://www.w3.org/2000/svg';

// Safe read/write helpers using only getItem/setItem/removeItem for archive isolation.
function readKey(key) {
  try { return localStorage.getItem(key); } catch { return null; }
}
function writeKey(key, value) {
  try { localStorage.setItem(key, value); } catch {}
}
function dropKey(key) {
  try { localStorage.removeItem(key); } catch {}
}

let choice = matchLanguage(new URLSearchParams(location.search).get('lang'));
if (!choice) choice = matchLanguage(readKey(LANG_KEY));

function currentLang() {
  return choice || detectLanguage(navigator.languages, navigator.language);
}

function t(key, vars) {
  const dict = messages[currentLang()] || messages.en;
  let str = dict[key] ?? messages.en[key] ?? '';
  if (vars) {
    for (const [k, v] of Object.entries(vars)) {
      str = str.replaceAll(`{${k}}`, String(v));
    }
  }
  return str;
}

el('version').textContent = RELEASE + ' · Beta';
language.add(new Option('', 'auto'));
for (const [code, text] of Object.entries(messages)) language.add(new Option(text.name, code));

// App state
let modeId = 'c';
let activeDate = E.formatLocalDate();
let config = E.getModeConfig(modeId, activeDate);
let phase = 'idle'; // idle | countdown | running | blind | locked | result
let ghost = null;
let stats = loadStats();
let muted = readKey(MUTE_KEY) === '1';
let lastRun = null;
let lastClearedSnapshot = null;
let toastActionHandler = null;
let resetArmedTimer = null;
let toastTimer = null;
let beatTimers = [];
let activeAudioNodes = [];
let goTimer = null;
let blindTimer = null;
let lockTimer = null;
let maxTimer = null;
let rafId = null;
let startPerf = 0;
let audioCtx = null;

function loadStats() {
  const raw = readKey(STATS_KEY);
  if (!raw) return E.createEmptyStats();
  try {
    return E.sanitizeStats(JSON.parse(raw));
  } catch {
    return E.createEmptyStats();
  }
}

function saveStats() {
  try {
    writeKey(STATS_KEY, JSON.stringify(stats));
  } catch {}
}

// Restore optional nickname
el('playerName').value = E.sanitizeName(readKey(NAME_KEY) || '');

// Expose busy state so site.js never reloads mid-run
window.blindTenIsBusy = () => phase === 'countdown' || phase === 'running' || phase === 'blind' || phase === 'locked';

// WebAudio synthesized crisp woodblock/metronome ticks (lazy init on user gesture)
function ensureAudio() {
  if (muted) return null;
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx) return null;
  if (!audioCtx) {
    try { audioCtx = new Ctx(); } catch { return null; }
  }
  if (audioCtx.state === 'suspended') {
    audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

function stopScheduledAudio() {
  for (const osc of activeAudioNodes) {
    try { osc.stop(); } catch {}
    try { osc.disconnect(); } catch {}
  }
  activeAudioNodes = [];
}

function playBeatToneAt(ctx, when, freq, duration = 0.065, gainPeak = 0.22) {
  if (muted || !ctx) return;
  try {
    const startAt = Math.max(ctx.currentTime, when);
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(freq, startAt);
    osc.frequency.exponentialRampToValueAtTime(Math.max(120, freq * 0.72), startAt + duration);
    gain.gain.setValueAtTime(0.0001, startAt);
    gain.gain.exponentialRampToValueAtTime(gainPeak, startAt + 0.006);
    gain.gain.exponentialRampToValueAtTime(0.0001, startAt + duration);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(startAt);
    osc.stop(startAt + duration + 0.02);
    activeAudioNodes.push(osc);
    osc.onended = () => {
      activeAudioNodes = activeAudioNodes.filter(n => n !== osc);
    };
  } catch {}
}

function playBeatTone(freq, duration = 0.065, gainPeak = 0.22) {
  if (muted) return;
  const ctx = ensureAudio();
  if (!ctx) return;
  playBeatToneAt(ctx, ctx.currentTime, freq, duration, gainPeak);
}

function playStopChime(tier) {
  if (muted) return;
  const ctx = ensureAudio();
  if (!ctx) return;
  try {
    const now = ctx.currentTime;
    const freqs = tier === 'perfect' || tier === 'atomic'
      ? [659.25, 987.77]
      : tier === 'great' || tier === 'good'
        ? [523.25, 659.25]
        : [261.63];
    freqs.forEach((f, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(f, now + idx * 0.055);
      gain.gain.setValueAtTime(0.0001, now + idx * 0.055);
      gain.gain.exponentialRampToValueAtTime(0.14, now + idx * 0.055 + 0.008);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.055 + 0.24);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + idx * 0.055);
      osc.stop(now + idx * 0.055 + 0.26);
    });
  } catch {}
}

function hideToast() {
  const node = el('toast');
  clearTimeout(toastTimer);
  toastActionHandler = null;
  el('toastAction').hidden = true;
  if (typeof node.hidePopover === 'function') {
    try { node.hidePopover(); } catch {}
  }
  node.hidden = true;
}

function showToast(msg, ms = 1900, action = null) {
  const node = el('toast');
  el('toastText').textContent = msg;
  const actionBtn = el('toastAction');
  if (action && action.label && typeof action.onClick === 'function') {
    toastActionHandler = action.onClick;
    actionBtn.textContent = action.label;
    actionBtn.hidden = false;
  } else {
    toastActionHandler = null;
    actionBtn.hidden = true;
  }
  node.hidden = false;
  if (typeof node.showPopover === 'function') {
    try { node.showPopover(); } catch {}
  }
  clearTimeout(toastTimer);
  toastTimer = setTimeout(hideToast, ms);
}

function clearTimers() {
  for (const id of beatTimers) clearTimeout(id);
  beatTimers = [];
  stopScheduledAudio();
  clearTimeout(goTimer);
  clearTimeout(blindTimer);
  clearTimeout(lockTimer);
  clearTimeout(maxTimer);
  if (rafId !== null) {
    cancelAnimationFrame(rafId);
    rafId = null;
  }
}

function setPips(activeIdx, doneUpTo = -1) {
  for (let i = 0; i < 4; i++) {
    const pip = el('pip' + i);
    pip.classList.toggle('is-lit', i === activeIdx);
    pip.classList.toggle('is-done', i !== activeIdx && i <= doneUpTo);
  }
}

function updateMuteUI() {
  const btn = el('mute');
  btn.setAttribute('aria-pressed', muted ? 'true' : 'false');
  btn.setAttribute('aria-label', `${t('muteLabel')}: ${muted ? t('soundOff') : t('soundOn')}`);
  el('iconSoundOn').hidden = muted;
  el('iconSoundOff').hidden = !muted;
}

function svgEl(tag, attrs = {}) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  return node;
}

function updateModeButtons() {
  for (const btn of document.querySelectorAll('.mode-btn')) {
    const active = btn.dataset.mode === modeId;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-selected', active ? 'true' : 'false');
  }
}

function updateMetaReadouts() {
  el('targetReadout').textContent = E.formatTargetLabel(config.targetMs);
  el('bpmReadout').textContent = `${config.bpm} BPM`;
  const dateLabel = el('dailyDateLabel');
  if (config.id === 'd' && config.date) {
    dateLabel.textContent = config.date;
    dateLabel.hidden = false;
  } else {
    dateLabel.hidden = true;
  }
  const bestAbs = E.getBestAbsMs(stats, config.id, config.date);
  el('bestReadout').textContent = bestAbs === null ? '—' : `±${E.formatSeconds(bestAbs)}`;
}

function isGhostMatchingCurrentMode(g = ghost) {
  return Boolean(
    g &&
    g.mode === config.id &&
    g.targetMs === config.targetMs &&
    (config.id !== 'd' || g.date === config.date)
  );
}

function updateGhostBanner() {
  const banner = el('ghostBanner');
  if (!isGhostMatchingCurrentMode(ghost)) {
    banner.hidden = true;
    return;
  }
  const name = ghost.name || t('ghostDefaultName');
  el('ghostBannerText').textContent = t('ghostBanner', {
    name,
    err: E.formatSignedError(ghost.errMs)
  });
  banner.hidden = false;
}

function setPhase(next) {
  phase = next;
  const stagePhase = next === 'locked' ? 'result' : next;
  el('stage').dataset.phase = stagePhase;
  document.body.classList.toggle('is-blind', next === 'blind');

  const btn = el('actionBtn');
  btn.dataset.phase = next;
  btn.disabled = next === 'locked';

  if (next === 'idle') {
    el('actionLabel').textContent = t('startBtn');
    el('actionSub').textContent = t('keyHint');
    el('stageHint').textContent = config.id === 'd' ? t('dailyReadyNote') : t('readyHint');
  } else if (next === 'countdown') {
    el('actionLabel').textContent = t('cancelBtn');
    el('actionSub').textContent = t('keyHint');
    el('stageHint').textContent = t('countInHint');
  } else if (next === 'running') {
    el('actionLabel').textContent = t('stopBtn');
    el('actionSub').textContent = t('keyHint');
    el('stageHint').textContent = t('runningHint');
  } else if (next === 'blind') {
    el('actionLabel').textContent = t('stopBtn');
    el('actionSub').textContent = t('keyHint');
    el('stageHint').textContent = t('blindHint', { target: E.formatTargetLabel(config.targetMs) });
  } else if (next === 'locked') {
    el('actionLabel').textContent = t('waitBtn');
    el('actionSub').textContent = '';
  } else if (next === 'result') {
    el('actionLabel').textContent = t('retryBtn');
    el('actionSub').textContent = t('keyHint');
  }
}

function renderRuler(playerErrMs, ghostObj) {
  const svg = el('rulerSvg');
  svg.replaceChildren();
  const hasGhost = ghostObj &&
    ghostObj.mode === config.id &&
    ghostObj.targetMs === config.targetMs &&
    (config.id !== 'd' || ghostObj.date === config.date);
  const ghostErr = hasGhost ? ghostObj.errMs : null;
  const scale = E.computeRulerScale(playerErrMs, ghostErr);

  const W = 600;
  const padX = 34;
  const axisY = 50;
  const spanW = W - padX * 2;
  const xOf = pct => padX + (pct / 100) * spanW;

  // Background track
  svg.append(svgEl('line', {
    x1: padX, y1: axisY, x2: W - padX, y2: axisY,
    stroke: '#cfcbbd', 'stroke-width': 2.5, 'stroke-linecap': 'round'
  }));

  // Tick marks & numeric labels
  for (const val of scale.ticks) {
    const pct = ((val + scale.halfSpan) / (scale.halfSpan * 2)) * 100;
    const x = xOf(pct);
    const isZero = val === 0;
    svg.append(svgEl('line', {
      x1: x, y1: axisY - (isZero ? 14 : 6),
      x2: x, y2: axisY + (isZero ? 14 : 6),
      stroke: isZero ? '#2c5243' : '#9aa19c',
      'stroke-width': isZero ? 2.5 : 1.3
    }));
    const showLabel = isZero || val === -scale.halfSpan || val === scale.halfSpan ||
      (scale.ticks.length <= 7 && Math.abs(val) % scale.step === 0);
    if (showLabel) {
      const txt = svgEl('text', {
        x, y: axisY + 28,
        'text-anchor': 'middle',
        fill: isZero ? '#1f2924' : '#59635d',
        'font-size': isZero ? 13 : 11,
        'font-weight': isZero ? 700 : 500,
        'font-variant-numeric': 'tabular-nums'
      });
      txt.textContent = isZero ? '0ms' : `${val > 0 ? '+' : '−'}${Math.abs(val)}`;
      svg.append(txt);
    }
  }

  // Ghost marker line (dashed slate blue)
  if (hasGhost && scale.ghostPct !== null) {
    const gx = xOf(scale.ghostPct);
    svg.append(svgEl('line', {
      x1: gx, y1: 18, x2: gx, y2: axisY + 6,
      stroke: '#3d5f85', 'stroke-width': 2.5, 'stroke-dasharray': '4 3'
    }));
    svg.append(svgEl('circle', {
      cx: gx, cy: axisY, r: 6.5, fill: '#fffef9', stroke: '#3d5f85', 'stroke-width': 3
    }));
    const gLabel = svgEl('text', {
      x: Math.max(48, Math.min(W - 48, gx)),
      y: 13,
      'text-anchor': 'middle',
      fill: '#2b4a6c',
      'font-size': 12,
      'font-weight': 700
    });
    gLabel.textContent = `${ghostObj.name || t('ghostDefaultName')} ${E.formatSignedError(ghostObj.errMs)}`;
    svg.append(gLabel);
  }

  // Player marker pin (solid pine green or coral)
  const px = xOf(scale.playerPct);
  const absP = Math.abs(playerErrMs);
  const pColor = absP <= 80 ? '#256e4d' : absP <= 200 ? '#a66a1d' : '#a83c32';
  const closeToGhost = hasGhost && Math.abs(px - xOf(scale.ghostPct)) < 110;
  svg.append(svgEl('line', {
    x1: px, y1: closeToGhost ? 28 : 22, x2: px, y2: axisY,
    stroke: pColor, 'stroke-width': 3, 'stroke-linecap': 'round'
  }));
  svg.append(svgEl('circle', {
    cx: px, cy: axisY, r: 7.5, fill: pColor, stroke: '#fffef9', 'stroke-width': 2
  }));
  const pLabel = svgEl('text', {
    x: Math.max(48, Math.min(W - 48, px)),
    y: closeToGhost ? 89 : 16,
    'text-anchor': 'middle',
    fill: pColor,
    'font-size': 12,
    'font-weight': 800
  });
  pLabel.textContent = `${t('youLabel')} ${E.formatSignedError(playerErrMs)}`;
  svg.append(pLabel);

  el('rulerCaption').textContent = t('rulerCaption', { target: E.formatTargetLabel(config.targetMs) });
}

function renderResult(run) {
  el('resultPanel').hidden = false;
  el('clockDisplay').textContent = E.formatSeconds(run.elapsedMs);
  const cls = E.classifyError(run.errMs);
  const badge = el('errorReadout');
  badge.textContent = E.formatSignedError(run.errMs);
  badge.className = 'error-badge tier-' + cls.tier;
  el('rankTitle').textContent = t(cls.key);
  el('bestBadge').hidden = !run.isNewBest;

  const verdict = el('duelVerdict');
  const matchingGhost = ghost &&
    ghost.mode === config.id &&
    ghost.targetMs === config.targetMs &&
    (config.id !== 'd' || ghost.date === config.date);
  if (matchingGhost) {
    const cmp = E.compareWithGhost(run.errMs, ghost.errMs);
    const name = ghost.name || t('ghostDefaultName');
    verdict.className = 'duel-verdict ' + (cmp.outcome === 'win' ? 'is-win' : cmp.outcome === 'lose' ? 'is-lose' : '');
    verdict.textContent = cmp.outcome === 'win'
      ? t('ghostWin', { name, diff: cmp.diffMs })
      : cmp.outcome === 'lose'
        ? t('ghostLose', { name, diff: cmp.diffMs })
        : t('ghostTie', { name });
    verdict.hidden = false;
  } else {
    verdict.hidden = true;
  }

  renderRuler(run.errMs, ghost);
  el('shareBtn').disabled = false;
}

function renderHistory() {
  const list = stats.history[config.id] || [];
  const svg = el('scatterSvg');
  const empty = el('historyEmpty');
  const avgNode = el('historyAvg');
  const resetBtn = el('resetHistory');

  if (list.length === 0) {
    svg.hidden = true;
    empty.hidden = false;
    avgNode.textContent = '';
    resetBtn.hidden = true;
    return;
  }

  svg.hidden = false;
  empty.hidden = true;
  resetBtn.hidden = false;
  const summary = E.computeHistorySummary(list);
  avgNode.textContent = t('historyAvg', { err: E.formatSignedError(summary.meanErrMs) });

  svg.replaceChildren();
  const W = 600;
  const H = 96;
  const padL = 44;
  const padR = 44;
  const padT = 16;
  const padB = 22;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;
  const midX = padL + plotW / 2;

  // Target center line (0ms)
  svg.append(svgEl('line', {
    x1: midX, y1: padT - 4, x2: midX, y2: padT + plotH + 4,
    stroke: '#2c5243', 'stroke-width': 2, 'stroke-dasharray': '3 3'
  }));
  // Horizontal baseline
  svg.append(svgEl('line', {
    x1: padL, y1: padT + plotH, x2: W - padR, y2: padT + plotH,
    stroke: '#cfcbbd', 'stroke-width': 1.5
  }));

  // Axis end captions
  const labels = [
    { x: padL, anchor: 'start', text: `${t('historyEarly')} −${(summary.spanMs / 1000).toFixed(2)}s` },
    { x: midX, anchor: 'middle', text: '0.000s' },
    { x: W - padR, anchor: 'end', text: `${t('historyLate')} +${(summary.spanMs / 1000).toFixed(2)}s` }
  ];
  for (const item of labels) {
    const node = svgEl('text', {
      x: item.x, y: H - 5,
      'text-anchor': item.anchor,
      fill: item.anchor === 'middle' ? '#2c5243' : '#6d7771',
      'font-size': 11,
      'font-weight': item.anchor === 'middle' ? 700 : 500
    });
    node.textContent = item.text;
    svg.append(node);
  }

  // Mean marker tick
  const meanClamped = Math.max(-summary.spanMs, Math.min(summary.spanMs, summary.meanErrMs));
  const meanX = padL + ((meanClamped + summary.spanMs) / (summary.spanMs * 2)) * plotW;
  svg.append(svgEl('line', {
    x1: meanX, y1: padT, x2: meanX, y2: padT + plotH,
    stroke: '#b88b3a', 'stroke-width': 2, opacity: 0.7
  }));

  // Scatter points: oldest near top, newest near bottom with larger size
  const denom = Math.max(1, list.length - 1);
  list.forEach((item, idx) => {
    const clamped = Math.max(-summary.spanMs, Math.min(summary.spanMs, item.errMs));
    const cx = padL + ((clamped + summary.spanMs) / (summary.spanMs * 2)) * plotW;
    const cy = padT + 8 + (idx / denom) * (plotH - 16);
    const isLatest = idx === list.length - 1;
    const abs = Math.abs(item.errMs);
    const fill = abs <= 80 ? '#256e4d' : abs <= 200 ? '#b88b3a' : '#a83c32';
    svg.append(svgEl('circle', {
      cx, cy,
      r: isLatest ? 6.5 : 4.2,
      fill,
      opacity: isLatest ? 1 : 0.42 + (idx / denom) * 0.45,
      stroke: isLatest ? '#fffef9' : 'none',
      'stroke-width': isLatest ? 2 : 0
    }));
  });
}

function resetStageToIdle() {
  clearTimers();
  setPips(-1, -1);
  el('clockDisplay').textContent = '0.000s';
  el('resultPanel').hidden = true;
  el('shareBtn').disabled = !lastRun || lastRun.mode !== config.id || lastRun.targetMs !== config.targetMs;
  setPhase('idle');
}

function startRun() {
  clearTimers();
  if (document.activeElement?.tagName === 'INPUT') document.activeElement.blur();
  const ctx = ensureAudio();
  el('resultPanel').hidden = true;
  el('clockDisplay').textContent = '0.000s';
  setPips(-1, -1);
  setPhase('countdown');

  const beatMs = config.beatMs;
  const leadMs = 20;
  const runStart = performance.now();

  // Pre-schedule 4 count-in beats + GO tone directly on the WebAudio hardware clock (<0.1ms jitter).
  if (ctx && !muted) {
    const audioOrigin = ctx.currentTime + leadMs / 1000;
    const beatSec = beatMs / 1000;
    for (let i = 0; i < 4; i++) {
      playBeatToneAt(
        ctx,
        audioOrigin + i * beatSec,
        i === 3 ? 987.77 : 659.25,
        i === 3 ? 0.095 : 0.065,
        i === 3 ? 0.25 : 0.19
      );
    }
    playBeatToneAt(ctx, audioOrigin + 4 * beatSec, 1174.66, 0.11, 0.22);
  }

  // 4-beat visual pips (1-2-3-4), then GO immediately at t = leadMs + 4 * beatMs.
  for (let i = 0; i < 4; i++) {
    const delay = Math.max(0, leadMs + i * beatMs - (performance.now() - runStart));
    const id = setTimeout(() => {
      if (phase !== 'countdown') return;
      setPips(i, i - 1);
    }, delay);
    beatTimers.push(id);
  }

  goTimer = setTimeout(() => {
    if (phase !== 'countdown') return;
    startPerf = performance.now();
    setPips(-1, 3);
    setPhase('running');

    const tick = () => {
      if (phase !== 'running') return;
      const elapsed = performance.now() - startPerf;
      if (elapsed >= config.blindAtMs) {
        el('clockDisplay').textContent = '--.--';
        setPhase('blind');
        return;
      }
      el('clockDisplay').textContent = E.formatSeconds(elapsed);
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);

    blindTimer = setTimeout(() => {
      if (phase === 'running') {
        el('clockDisplay').textContent = '--.--';
        setPhase('blind');
      }
    }, config.blindAtMs + 16);

    maxTimer = setTimeout(() => {
      if (phase === 'running' || phase === 'blind') {
        finishRun(config.maxMs, true);
      }
    }, config.maxMs);
  }, leadMs + beatMs * 4);
}

function finishRun(forcedElapsed = null, isTimeout = false) {
  const now = performance.now();
  const elapsedMs = forcedElapsed !== null ? Math.round(forcedElapsed) : Math.max(0, Math.round(now - startPerf));
  clearTimers();

  // Guard against accidental stops before the 2.000s blind phase so junk runs don't pollute the scatter plot.
  if (!isTimeout && forcedElapsed === null && elapsedMs < config.blindAtMs) {
    setPips(-1, -1);
    el('clockDisplay').textContent = '0.000s';
    setPhase('idle');
    el('stageHint').textContent = t('tooEarlyStop');
    playBeatTone(210, 0.14, 0.18);
    return;
  }

  setPips(-1, 3);

  const recorded = E.recordAttempt(stats, config.id, config.targetMs, elapsedMs, config.date, Date.now());
  stats = recorded.stats;
  saveStats();

  const errMs = elapsedMs - config.targetMs;
  const cls = E.classifyError(errMs);
  lastRun = {
    mode: config.id,
    targetMs: config.targetMs,
    elapsedMs,
    errMs,
    bpm: config.bpm,
    date: config.date,
    isNewBest: recorded.isNewBest
  };

  playStopChime(cls.tier);
  updateMetaReadouts();
  renderResult(lastRun);
  renderHistory();
  el('stageHint').textContent = isTimeout ? t('timeoutLabel') : '';
  setPhase('locked');

  // 0.3s anti-double-tap lock for crisp instant retry rhythm.
  lockTimer = setTimeout(() => {
    if (phase === 'locked') setPhase('result');
  }, E.RETRY_LOCK_MS);
}

function handleActionPress() {
  if (phase === 'idle' || phase === 'result') {
    startRun();
  } else if (phase === 'countdown') {
    clearTimers();
    setPips(-1, -1);
    el('clockDisplay').textContent = '0.000s';
    setPhase('idle');
    el('stageHint').textContent = t('falseStart');
    playBeatTone(210, 0.14, 0.18);
  } else if (phase === 'running' || phase === 'blind') {
    finishRun();
  }
}

function switchMode(nextMode, overrideDate = null) {
  if (!['c', 'q', 'd'].includes(nextMode)) return;
  modeId = nextMode;
  activeDate = overrideDate && E.isValidDateString(overrideDate) ? overrideDate : E.formatLocalDate();
  config = E.getModeConfig(modeId, activeDate);
  updateModeButtons();
  updateMetaReadouts();
  updateGhostBanner();
  renderHistory();
  resetStageToIdle();
}

function applyGhostFromHash() {
  const parsed = E.decodeGhostHash(location.hash);
  if (!parsed) return;
  ghost = parsed;
  modeId = parsed.mode;
  activeDate = parsed.mode === 'd' && parsed.date ? parsed.date : E.formatLocalDate();
  config = parsed.mode === 'd'
    ? E.getDailyConfig(activeDate)
    : { ...E.getModeConfig(parsed.mode, activeDate), targetMs: parsed.targetMs, bpm: parsed.bpm, beatMs: 60000 / parsed.bpm };
  updateModeButtons();
  updateMetaReadouts();
  updateGhostBanner();
  renderHistory();
  if (phase !== 'idle') resetStageToIdle();
}

async function copyText(text) {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {}
  }
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.setAttribute('readonly', '');
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.append(ta);
  ta.select();
  let ok = false;
  try { ok = document.execCommand('copy'); } catch {}
  ta.remove();
  return ok;
}

async function shareGhostLink() {
  if (!lastRun) return;
  const cleanName = E.sanitizeName(el('playerName').value);
  el('playerName').value = cleanName;
  if (cleanName) writeKey(NAME_KEY, cleanName);
  else dropKey(NAME_KEY);

  const hash = E.encodeGhostHash({
    mode: lastRun.mode,
    targetMs: lastRun.targetMs,
    elapsedMs: lastRun.elapsedMs,
    bpm: lastRun.bpm,
    date: lastRun.date,
    name: cleanName
  });
  if (!hash) return;

  const base = location.href.split('#')[0];
  const url = base + hash;
  if (location.protocol !== 'file:') {
    try { history.replaceState(null, '', hash); } catch {}
  }

  const modeKey = lastRun.mode === 'q' ? 'modeQuick' : lastRun.mode === 'd' ? 'modeDaily' : 'modeClassic';
  const cls = E.classifyError(lastRun.errMs);
  const summary = t('shareText', {
    mode: t(modeKey),
    err: E.formatSignedError(lastRun.errMs),
    title: t(cls.key)
  });

  if (typeof navigator.share === 'function' && location.protocol !== 'file:') {
    try {
      await navigator.share({ title: t('appTitle'), text: summary, url });
      showToast(t('shareDone'));
      return;
    } catch (err) {
      if (err && err.name === 'AbortError') return;
    }
  }

  const ok = await copyText(`${summary}\n${url}`);
  showToast(ok ? t('shareCopied') : t('shareCopyFail'));
}

function translate() {
  const code = currentLang();
  const dict = messages[code] || messages.en;
  document.documentElement.lang = code;
  document.documentElement.dir = code === 'ar' ? 'rtl' : 'ltr';
  document.title = dict.appTitle;
  language.options[0].textContent = dict.auto;
  language.value = choice || 'auto';
  for (const id of ['language', 'help', 'close']) el(id).setAttribute('aria-label', dict[id]);
  for (const node of document.querySelectorAll('[data-text]')) {
    const key = node.dataset.text;
    if (dict[key] !== undefined) node.textContent = dict[key];
  }
  el('playerName').setAttribute('placeholder', dict.namePlaceholder);
  el('playerName').setAttribute('aria-label', dict.nameLabel);
  el('rulerSvg').setAttribute('aria-label', t('rulerCaption', { target: E.formatTargetLabel(config.targetMs) }));
  updateMuteUI();
  updateMetaReadouts();
  updateGhostBanner();
  renderHistory();
  if (lastRun && (phase === 'result' || phase === 'locked')) {
    renderResult(lastRun);
  }
  setPhase(phase);
  const fb = el('feedback');
  if (fb) {
    const ver = typeof RELEASE === 'string' ? RELEASE : '';
    const params = new URLSearchParams({ app: 'blind-ten', v: ver, lang: code });
    fb.setAttribute('href', 'https://peterkuo.github.io/webApps/feedback/?' + params.toString());
  }
}

// Wire controls
language.onchange = () => {
  choice = matchLanguage(language.value);
  if (choice) writeKey(LANG_KEY, choice);
  else dropKey(LANG_KEY);
  if (location.protocol !== 'file:') {
    const url = new URL(location.href);
    url.searchParams.delete('lang');
    history.replaceState(null, '', url);
  }
  translate();
};

window.addEventListener('languagechange', () => { if (!choice) translate(); });
window.addEventListener('hashchange', applyGhostFromHash);

el('help').onclick = () => dialog.showModal();

el('mute').onclick = () => {
  muted = !muted;
  writeKey(MUTE_KEY, muted ? '1' : '0');
  updateMuteUI();
  if (muted) stopScheduledAudio();
  else playBeatTone(659.25, 0.05, 0.14);
};

for (const id of ['modeC', 'modeQ', 'modeD']) {
  el(id).onclick = () => {
    const next = el(id).dataset.mode;
    if (next === modeId && phase === 'idle' && (next !== 'd' || activeDate === E.formatLocalDate())) return;
    switchMode(next);
  };
}

el('clearGhost').onclick = () => {
  ghost = null;
  if (modeId === 'd') activeDate = E.formatLocalDate();
  config = E.getModeConfig(modeId, activeDate);
  updateMetaReadouts();
  updateGhostBanner();
  renderHistory();
  if (location.protocol !== 'file:') {
    history.replaceState(null, '', location.pathname + location.search);
  }
  if (lastRun && phase === 'result' && lastRun.mode === config.id && lastRun.targetMs === config.targetMs &&
      (config.id !== 'd' || lastRun.date === config.date)) {
    renderResult(lastRun);
  } else {
    resetStageToIdle();
  }
};

// Use pointerdown for zero-latency stop response; reliably suppress its trailing synthetic click even after long holds.
let suppressNextClick = false;
let clickGuardTimer = null;
const actionBtn = el('actionBtn');
actionBtn.addEventListener('pointerdown', e => {
  if (e.button !== 0 && e.pointerType === 'mouse') return;
  if (actionBtn.disabled) return;
  e.preventDefault();
  clearTimeout(clickGuardTimer);
  suppressNextClick = true;
  handleActionPress();
});
const releaseClickGuard = () => {
  clearTimeout(clickGuardTimer);
  clickGuardTimer = setTimeout(() => { suppressNextClick = false; }, 120);
};
actionBtn.addEventListener('pointerup', releaseClickGuard);
actionBtn.addEventListener('pointercancel', releaseClickGuard);
actionBtn.addEventListener('click', e => {
  if (suppressNextClick) {
    suppressNextClick = false;
    clearTimeout(clickGuardTimer);
    e.preventDefault();
    return;
  }
  handleActionPress();
});

el('toastAction').onclick = () => {
  const fn = toastActionHandler;
  hideToast();
  if (fn) fn();
};

el('shareBtn').onclick = () => { shareGhostLink(); };

el('playerName').addEventListener('input', () => {
  const clean = E.sanitizeName(el('playerName').value);
  if (clean) writeKey(NAME_KEY, clean);
  else dropKey(NAME_KEY);
});

el('resetHistory').onclick = () => {
  const btn = el('resetHistory');
  if (!btn.classList.contains('is-armed')) {
    btn.classList.add('is-armed');
    btn.textContent = t('historyResetConfirm');
    clearTimeout(resetArmedTimer);
    resetArmedTimer = setTimeout(() => {
      btn.classList.remove('is-armed');
      btn.textContent = t('historyReset');
    }, 3000);
    return;
  }
  clearTimeout(resetArmedTimer);
  btn.classList.remove('is-armed');
  btn.textContent = t('historyReset');
  const clearedMode = config.id;
  const clearedDate = config.date;
  lastClearedSnapshot = {
    mode: clearedMode,
    date: clearedDate,
    history: [...(stats.history[clearedMode] || [])],
    best: clearedMode === 'd' && clearedDate ? stats.best.d[clearedDate] : stats.best[clearedMode]
  };
  stats.history[clearedMode] = [];
  if (clearedMode === 'd' && clearedDate) delete stats.best.d[clearedDate];
  else stats.best[clearedMode] = null;
  saveStats();
  lastRun = null;
  updateMetaReadouts();
  renderHistory();
  resetStageToIdle();
  showToast(t('historyCleared'), 5000, {
    label: t('undoBtn'),
    onClick: () => {
      if (!lastClearedSnapshot) return;
      const snap = lastClearedSnapshot;
      lastClearedSnapshot = null;
      stats.history[snap.mode] = snap.history;
      if (snap.mode === 'd' && snap.date) {
        if (snap.best !== undefined) stats.best.d[snap.date] = snap.best;
      } else {
        stats.best[snap.mode] = snap.best;
      }
      saveStats();
      updateMetaReadouts();
      renderHistory();
      showToast(t('historyRestored'));
    }
  });
};

// Keyboard shortcuts: Space to start/stop/retry, M to toggle mute
document.addEventListener('keydown', e => {
  if (dialog.open) return;
  const tag = document.activeElement?.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
  if (e.code === 'Space') {
    e.preventDefault();
    if (!e.repeat) handleActionPress();
  } else if (e.key.toLowerCase() === 'm' && !e.ctrlKey && !e.metaKey && !e.altKey) {
    e.preventDefault();
    el('mute').click();
  }
});

// Initialize
applyGhostFromHash();
updateModeButtons();
translate();
resetStageToIdle();
