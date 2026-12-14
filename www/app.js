'use strict';
const $ = i => document.getElementById(i);
const store = { get:(k,d)=>{ try{ return localStorage.getItem(k) ?? d }catch{ return d } }, set:(k,v)=>{ try{ localStorage.setItem(k,v) }catch{} } };
const GRACE = 120;                       // seconds a due reminder may still be spoken late
let defaults = [], custom = [], session = null, wake = null, actx = null;
let fired = new Set(), firedDate = '', disabled = new Set(), logItems = [];
let queue = [], speaking = false, muteUntil = 0, listSig = '';
let theme = store.get('theme', matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark');

const sgtNow = () => new Date(Date.now() + 8*3600e3);
const dateOf = d => d.toISOString().slice(0,10);
const secOf = d => d.getUTCHours()*3600 + d.getUTCMinutes()*60 + d.getUTCSeconds();
const minOf = t => { const [h,m] = String(t).split(':').map(Number); return Number.isFinite(h) && Number.isFinite(m) ? h*60 + m : NaN; };
const hhmm = s => String(Math.floor(s/3600)%24).padStart(2,'0') + ':' + String(Math.floor(s%3600/60)).padStart(2,'0');
const pad = n => String(n).padStart(2,'0');
const fmtDur = s => { s = Math.max(0, Math.floor(s)); const h = Math.floor(s/3600), m = Math.floor(s%3600/60); return h ? `${h}:${pad(m)}:${pad(s%60)}` : `${pad(m)}:${pad(s%60)}`; };
const esc = s => String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const arr = v => Array.isArray(v) ? v : [];
const isTime = t => typeof t === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(t);
const str = (v, d = '') => typeof v === 'string' ? v : d;
const uid = () => 'c' + (globalThis.crypto?.randomUUID?.() || Date.now().toString(36) + Math.random().toString(36).slice(2));

// ---------- persisted per-day state ----------
function syncDay(date) {
  firedDate = date;
  try { fired = new Set(arr(JSON.parse(store.get('fired_'+date, '[]'))).filter(k => typeof k === 'string')); } catch { fired = new Set(); }
  try { logItems = arr(JSON.parse(store.get('log_'+date, '[]'))).filter(x => x && typeof x === 'object'); } catch { logItems = []; }
  try { for (let i = localStorage.length-1; i >= 0; i--) { const k = localStorage.key(i); if (/^(fired|log|first)_/.test(k) && !k.endsWith(date)) localStorage.removeItem(k); } } catch {}
  listSig = '';
  renderLog();
}
function markFired(key) { fired.add(key); store.set('fired_'+firedDate, JSON.stringify([...fired])); }
function addLog(label, status) {
  if (!Array.isArray(logItems)) logItems = [];
  logItems.unshift({ t: hhmm(secOf(sgtNow())), label, status });
  logItems = logItems.slice(0, 15); store.set('log_'+firedDate, JSON.stringify(logItems)); renderLog();
}

// ---------- voice ----------
function setChip(id, s, text) { const c = $(id); if (!c) return; c.dataset.s = s; c.textContent = text; }
const isNative = () => !!window.Capacitor?.isNativePlatform?.();
const ttsPlugin = () => isNative() ? window.Capacitor?.Plugins?.TextToSpeech : null;
const voiceKey = v => `${v.name}||${v.lang || ''}`;
const rateVal = () => Math.min(2, Math.max(0.5, +store.get('rate', 1) || 1));
let nativeVoices = [];

// ---------- background reliability ----------
// A foreground service keeps the process alive, exempt from Doze, and the plugin
// holds a PARTIAL_WAKE_LOCK, so tick() keeps running with the screen off.
const FG_ID = 1001, FG_CHANNEL = 'safedrive_drive';
const fgPlugin = () => isNative() ? window.Capacitor?.Plugins?.ForegroundService : null;
let fgRunning = false, fgPermAsked = false;
function setFg(on) {
  fgRunning = on;
  if (!isNative()) return;
  setChip('chipSvc', on ? 'ok' : 'idle', on ? 'Background: active' : 'Background: off');
}
async function startDriveService() {
  const p = fgPlugin();
  if (!p?.startForegroundService) { setFg(false); return; }
  try {
    try {
      const perm = await p.checkPermissions?.();
      if (perm && perm.display !== 'granted' && !fgPermAsked) { fgPermAsked = true; await p.requestPermissions?.(); }
    } catch {}
    try {
      await p.createNotificationChannel?.({ id: FG_CHANNEL, name: 'Drive session', description: 'Keeps voice reminders running while the screen is off', importance: 2 });
    } catch {}
    await p.startForegroundService({
      id: FG_ID,
      title: 'SafeDrive is running',
      body: 'Voice reminders stay on with the screen off.',
      smallIcon: 'ic_stat_safedrive',
      silent: true,
      notificationChannelId: FG_CHANNEL
    });
    setFg(true);
  } catch { setFg(false); }
}
async function stopDriveService() {
  const p = fgPlugin();
  setFg(false);
  if (!p?.stopForegroundService) return;
  try { await p.stopForegroundService(); } catch {}
}
function unlock() {
  try { const C = window.AudioContext || window.webkitAudioContext; if (C) { actx = actx || new C(); actx.resume?.(); } } catch {}
  try { if (!isNative() && 'speechSynthesis' in window) { const u = new SpeechSynthesisUtterance(' '); u.volume = 0; speechSynthesis.speak(u); } } catch {}
}
function beep() {
  try {
    if (!actx) return; const t = actx.currentTime;
    [0, .22, .44].forEach(o => { const os = actx.createOscillator(), g = actx.createGain(); os.frequency.value = 880;
      g.gain.setValueAtTime(.0001, t+o); g.gain.exponentialRampToValueAtTime(.4, t+o+.02); g.gain.exponentialRampToValueAtTime(.0001, t+o+.16);
      os.connect(g).connect(actx.destination); os.start(t+o); os.stop(t+o+.18); });
  } catch {}
}
function allVoices() {
  if (isNative()) return nativeVoices;
  return 'speechSynthesis' in window ? speechSynthesis.getVoices() : [];
}
function pickVoice() {
  const key = store.get('voice', ''), vs = allVoices();
  return vs.find(v => voiceKey(v) === key) || vs.find(v => v.name === key) || vs.find(v => v.lang === 'en-SG') || vs.find(v => String(v.lang || '').startsWith('en')) || null;
}
function announce(text, label) {
  $('message').textContent = text; $('subline').innerHTML = esc(label) + ' · Elapsed <span id="elapsed">00:00</span>';
  if (Date.now() < muteUntil) { addLog(label, 'muted'); return; }
  queue.push({ text, label }); pump();
}
let speakToken = 0, speakStartedAt = 0, speakMaxMs = 0, speakLabel = '';
function pump() {
  if (speaking || !queue.length) return;
  const it = queue.shift(); speaking = true;
  const token = ++speakToken;
  speakStartedAt = Date.now(); speakMaxMs = it.text.length*130 + 15000; speakLabel = it.label;
  const stale = () => token !== speakToken;
  let started = false, wd;
  let fin = false;
  const done = () => { if (stale() || fin) return; fin = true; speakStartedAt = 0; clearTimeout(wd); $('dash').classList.remove('talking'); const next = () => { speaking = false; pump(); }; queue.length ? setTimeout(next, 3000) : next(); };  // 3 s gap if reminders overlap
  const fail = () => { if (stale()) return; setChip('chipVoice','bad', isNative() ? 'Voice error' : 'Voice blocked'); beep(); navigator.vibrate?.([300,150,300]); addLog(it.label, 'alert only'); done(); };
  if (isNative()) {
    const p = ttsPlugin();
    if (!p?.speak) { fail(); return; }
    const v = pickVoice(), idx = v ? nativeVoices.indexOf(v) : -1;
    const opts = { text: it.text, lang: v?.lang || 'en-SG', rate: rateVal(), pitch: 1.0, volume: 1.0 };
    if (idx >= 0) opts.voice = idx;
    let settled = false;
    const finish = good => { if (stale() || settled) return; settled = true; clearTimeout(wd); good ? (addLog(it.label, 'spoken'), done()) : fail(); };
    setChip('chipVoice','ok','Voice: Enabled'); $('dash').classList.add('talking');
    wd = setTimeout(() => { if (settled) return; try { p.stop?.(); } catch {} finish(false); }, it.text.length*130 + 10000);
    p.speak(opts).then(() => finish(true)).catch(() => finish(false));
    return;
  }
  if (!('speechSynthesis' in window)) { fail(); return; }
  const u = new SpeechSynthesisUtterance(it.text), v = pickVoice();
  if (v) { u.voice = v; u.lang = v.lang; } else u.lang = 'en-SG';
  u.rate = rateVal();
  u.onstart = () => { started = true; setChip('chipVoice','ok','Voice: Enabled'); $('dash').classList.add('talking'); };
  u.onend = () => { if (started) addLog(it.label, 'spoken'); done(); };
  u.onerror = e => (e.error === 'interrupted' || e.error === 'canceled') ? done() : fail();
  wd = setTimeout(() => { if (!started) fail(); else { try { speechSynthesis.cancel(); } catch {} done(); } }, it.text.length*130 + 5000);
  try { speechSynthesis.speak(u); } catch { fail(); }
}
// Watchdog that survives throttled timers: tick() runs off Date.now(), so a
// native onDone that never arrives can no longer block every later reminder.
function selfHeal() {
  if (!speaking || !speakStartedAt || !speakMaxMs) return;
  if (Date.now() - speakStartedAt <= speakMaxMs) return;
  const label = speakLabel;
  speakToken++; speakStartedAt = 0; speaking = false;
  try { ttsPlugin()?.stop?.(); } catch {}
  try { speechSynthesis.cancel(); } catch {}
  $('dash').classList.remove('talking');
  addLog(label || 'Voice', 'timed out');
  setTimeout(pump, 1000);
}
function acquireWake() {
  if (!('wakeLock' in navigator) || document.visibilityState !== 'visible') return;
  if (wake && !wake.released) return;
  navigator.wakeLock.request('screen').then(w => {
    wake = w; setChip('chipWake','ok','Screen: kept awake');
    w.addEventListener('release', () => {
      if (wake !== w) return;
      wake = null;
      if (document.visibilityState === 'visible') setTimeout(acquireWake, 1000);
      else setChip('chipWake','idle','Screen: normal');
    });
  }).catch(() => { setChip('chipWake','idle','Screen: normal'); });
}
let releaseSessionLock = null;
function lockSession() {
  if (!navigator.locks?.request) return Promise.resolve(true);
  return new Promise(resolve => {
    try {
      navigator.locks.request('safedrive-session', { ifAvailable: true }, lock => {
        if (!lock) { resolve(false); return; }
        resolve(true);
        return new Promise(done => { releaseSessionLock = done; });
      }).catch(() => resolve(true));
    } catch { resolve(true); }
  });
}
function unlockSession() { try { releaseSessionLock?.(); } catch {} releaseSessionLock = null; }

// ---------- data ----------
function cleanSchedule(raw) {
  return arr(raw)
    .filter(r => r && typeof r === 'object' && typeof r.id === 'string' && typeof r.kind === 'string')
    .map(r => ({
      ...r,
      label: str(r.label, 'Reminder'),
      message: str(r.message),
      times: (r.times == null ? [] : arr(r.times)).filter(isTime),
      offsets: (r.offsets == null ? [] : arr(r.offsets)).filter(o => Number.isFinite(o) && o >= 0),
      before: typeof r.before === 'string' ? r.before : undefined,
      window: Array.isArray(r.window) ? r.window : undefined
    }));
}
function cleanCustom(raw) {
  const seen = new Set();
  return arr(raw)
    .filter(r => r && typeof r === 'object' && typeof r.id === 'string' && r.id && !seen.has(r.id) && seen.add(r.id))
    .map(r => ({
      id: r.id,
      kind: 'custom',
      label: str(r.label, 'Custom') || 'Custom',
      message: str(r.message),
      times: arr(r.times).filter(isTime)
    }))
    .filter(r => r.times.length);
}
async function load() {
  let ok = true;
  try {
    const res = await fetch('data/reminders.json');
    if (!res.ok) throw new Error('HTTP '+res.status);
    const data = await res.json();
    defaults = cleanSchedule(data && data.reminders);
    $('startBtn').disabled = false;
  } catch (e) {
    ok = false; console.error(e); defaults = [];
    if (!session) {
      $('message').textContent = 'Could not load the reminder schedule. Retrying…';
      $('startBtn').disabled = true;
    }
  }
  try { custom = cleanCustom(JSON.parse(store.get('customReminders','[]'))); } catch { custom = []; }
  try { disabled = new Set(arr(JSON.parse(store.get('disabled','[]'))).filter(x => typeof x === 'string')); } catch { disabled = new Set(); }
  const ids = new Set(defaults.map(r => r.id));
  custom = custom.filter(r => !ids.has(r.id));
  renderCustom(); listSig = ''; render();
  if (ok && !session && $('message').textContent.startsWith('Could not load')) $('message').textContent = 'Start a session when you begin driving.';
  if (!ok) setTimeout(load, 10000);
}
const all = () => defaults.concat(custom);
const scheduled = () => all().filter(r => (r.kind === 'clock' || r.kind === 'custom' || r.kind === 'relative') && !disabled.has(r.id));

// items for today: [{sec,key,r,label}]
function itemsToday(date) {
  const first = +store.get('first_'+date, 0) || (session && session.base) || 0, out = [];
  for (const r of all()) {
    if (r.kind === 'relative') {
      if (first) for (const o of r.offsets || []) {
        const due = new Date(first + o*60000 + 8*3600e3);
        if (!Number.isFinite(due.getTime()) || dateOf(due) !== date) continue;
        out.push({ sec:secOf(due), key:`${r.id}+${o}`, r, label:`${r.label} (+${o} min)` });
      }
    }
    else if (r.kind === 'clock' || r.kind === 'custom') for (const t of r.times || []) out.push({ sec:minOf(t)*60, key:`${r.id}@${t}`, r, label:`${r.label || 'Reminder'} · ${t}` });
  }
  return out;
}

// ---------- session ----------
let starting = false;
async function startSession(resumed) {
  if (session || starting) return;
  starting = true;
  unlock();
  if (!(await lockSession())) {
    starting = false;
    $('message').textContent = 'SafeDrive is already running in another tab.';
    $('subline').textContent = 'Only one tab can run a session at a time.';
    return;
  }
  const now = sgtNow(), date = dateOf(now), nowMin = secOf(now)/60;
  if (date !== firedDate) syncDay(date);
  let firstTs = +store.get('first_'+date, 0);
  if (!Number.isFinite(firstTs) || firstTs <= 0) { firstTs = Date.now(); store.set('first_'+date, String(firstTs)); }
  session = { runStart: Date.now(), startTs: resumed ? (+store.get('sessTs', 0) || Date.now()) : Date.now(), base: firstTs };
  starting = false;
  store.set('sessTs', String(session.startTs)); store.set('active', '1'); acquireWake(); startDriveService();
  let spoke = false;
  if (!resumed) {
    const w = defaults.find(r => r.kind === 'welcome');
    if (w && !fired.has('welcome')) { markFired('welcome'); if (nowMin < minOf(w.before || '12:00')) { announce(w.message, 'Welcome'); spoke = true; } }
    const rm = defaults.find(r => r.kind === 'resume'), win = rm?.window || ['12:00','14:00'];
    if (rm && !fired.has('resume') && nowMin >= minOf(win[0]) && nowMin < minOf(win[1])) { markFired('resume'); announce(rm.message, 'Resume'); spoke = true; }
    if (!spoke) announce('Session started. Drive safely.', 'Session');
  } else { $('message').textContent = 'Session resumed. Drive safely.'; }
  $('resumeBar').hidden = true; $('startBtn').hidden = true; $('endBtn').hidden = false;
  $('statusBadge').textContent = 'Driving'; $('statusBadge').classList.add('live'); $('dash').classList.add('run'); setChip('chipVoice','ok','Voice: Enabled');
  tick();
}
function endSession() {
  if (!session) return;
  session = null; queue = []; speaking = false; speakToken++; speakStartedAt = 0; try { speechSynthesis.cancel(); } catch {}
  if (isNative()) { try { ttsPlugin()?.stop?.()?.catch?.(() => {}); } catch {} }
  stopDriveService();
  unlockSession();
  store.set('active', '0');
  $('startBtn').hidden = false; $('endBtn').hidden = true;
  $('statusBadge').textContent = 'Not driving'; $('statusBadge').classList.remove('live'); $('dash').classList.remove('run','talking'); setChip('chipVoice','idle','Voice: Disabled');
  $('message').textContent = 'Session ended.'; $('subline').innerHTML = 'Start a session when you begin driving.';
  render();
}
function runDue(now, date) {
  const s = secOf(now), runSec = dateOf(new Date(session.runStart + 8*3600e3)) === date ? secOf(new Date(session.runStart + 8*3600e3)) : 0;
  for (const it of itemsToday(date)) {
    if (disabled.has(it.r.id) || fired.has(it.key) || s < it.sec) continue;
    markFired(it.key);
    const late = s - it.sec;
    if (late <= GRACE) announce(it.r.message, it.label);
    else if (it.sec >= runSec - GRACE) addLog(it.label, 'missed');   // came due while running, but too late to speak
  }
}

// ---------- render ----------
function tick() {
  const now = sgtNow(), date = dateOf(now);
  if (date !== firedDate) syncDay(date);
  if (session) runDue(now, date);
  selfHeal();
  // Skip DOM work while the screen is off; catch up on visibilitychange.
  if (document.visibilityState !== 'visible') return;
  $('clock').textContent = `${pad(now.getUTCHours())}:${pad(now.getUTCMinutes())}:${pad(now.getUTCSeconds())} SGT`;
  render(now);
}
function render(now = sgtNow()) {
  const s = secOf(now), date = dateOf(now), items = itemsToday(date).filter(i => !disabled.has(i.r.id));
  const el = $('elapsed'); if (el) el.textContent = session ? fmtDur((Date.now() - session.startTs)/1000) : '00:00';
  const up = items.filter(i => i.sec > s).sort((a,b) => a.sec - b.sec), nx = up[0];
  let p = 0;
  if (!session) { $('next').textContent = '--:--'; $('nextLabel').textContent = 'Press Start driving to begin'; }
  else if (nx) {
    $('next').textContent = `${hhmm(nx.sec)} · in ${fmtDur(nx.sec - s)}`; $('nextLabel').textContent = nx.r.label || '';
    const runSec = session && dateOf(new Date(session.runStart + 8*3600e3)) === date ? secOf(new Date(session.runStart + 8*3600e3)) : 0;
    const prev = Math.max(0, ...items.filter(i => i.sec <= s).map(i => i.sec), runSec);
    p = Math.min(100, Math.max(0, (s - prev) / Math.max(1, nx.sec - prev) * 100));
  } else {
    const first = scheduled().filter(r => r.kind !== 'relative').flatMap(r => (r.times||[]).map(minOf)).sort((a,b) => a-b)[0];
    $('next').textContent = first != null ? 'Tomorrow ' + hhmm(first*60) : '—'; $('nextLabel').textContent = first != null ? 'No more reminders today' : '';
    p = 0;
  }
  $('progBar').style.width = p + '%'; $('car').style.left = `calc(22px + (100% - 88px) * ${p/100})`;
  const muted = Date.now() < muteUntil;
  $('muteLbl').textContent = muted ? `Muted · ${Math.ceil((muteUntil-Date.now())/60000)} min left` : 'Mute 15 min';
  const sig = [date, Math.floor(s/60), fired.size, disabled.size, custom.length, session ? 1 : 0, items.length].join('|');
  if (sig !== listSig) { listSig = sig; renderList(items, s, nx); }
}
const orderOf = r => r.kind === 'welcome' ? -2 : r.kind === 'relative' ? -1 : r.kind === 'resume' ? minOf((r.window || [])[0] ?? '12:00') : ((r.times || []).map(minOf).filter(Number.isFinite).sort((a,b) => a-b)[0] ?? 1e9);
function renderList(items, s, nx) {
  const el = $('reminderList'), rs = all().filter(r => ['welcome','clock','custom','relative','resume'].includes(r.kind)).sort((a,b) => orderOf(a) - orderOf(b));
  if (!rs.length) { el.innerHTML = '<div class="sub">No reminders loaded.</div>'; return; }
  el.innerHTML = rs.map(r => {
    const off = disabled.has(r.id), mine = items.length ? itemsToday(firedDate) : [];
    const fx = r.kind === 'welcome' || r.kind === 'resume';
    const cls = ['reminder', r.kind === 'custom' ? 'custom' : '', off ? 'off' : ''].filter(Boolean).join(' ');
    const chips = (fx ? [] : r.kind === 'relative' ? mine.filter(i => i.r.id === r.id) : (r.times||[]).map(t => ({ sec:minOf(t)*60, key:`${r.id}@${t}`, txt:t })))
      .map(i => { const m = (i.label || '').match(/\+(\d+)/), txt = i.txt || (m ? '+' + m[1] + 'm' : ''), c = !off && nx && i.key === nx.key ? 'next' : (i.sec <= s || fired.has(i.key)) ? 'done' : '';
        return `<span class="tm ${c}">${esc(txt)}</span>`; }).join('');
    const times = chips ? `<div class="times">${chips}</div>` : fx ? '' : '<div class="times"><span class="m">Set after first start today</span></div>';
    return `<div class="${cls}"><div class="rhead"><span class="rn">${esc(r.label || 'Reminder')}</span><label ${fx ? 'hidden' : ''}><input type="checkbox" data-id="${esc(r.id)}" ${off ? '' : 'checked'} aria-label="Enable ${esc(r.label || 'reminder')}"> On</label></div><div class="m">${esc(r.message)}</div>${times}</div>`;
  }).join('');
}
function clearLog() { logItems = []; store.set('log_'+firedDate, '[]'); renderLog(); }
function renderLog() {
  $('log').innerHTML = logItems.length ? logItems.map(l => `<div class="lg"><span>${esc(l.label)}</span><span>${esc(l.t)} · ${esc(l.status)}</span></div>`).join('') : '<div class="sub">Nothing yet today.</div>';
}

// ---------- settings ----------
function renderCustom() {
  const el = $('custList');
  el.innerHTML = custom.length ? custom.map((r,i) => `<div class="reminder custom"><div class="rhead"><span class="rn">${esc(r.label)}</span><span class="acts"><button class="play" data-i="${i}" aria-label="Play ${esc(r.label)} now">Play</button><button class="edit" data-i="${i}" aria-label="Edit ${esc(r.label)}">Edit</button><button class="del" data-i="${i}" aria-label="Delete ${esc(r.label)}">Delete</button></span></div><div class="m">${esc(r.message)}</div><div class="times">${r.times.map(t => `<span class="tm">${esc(t)}</span>`).join('')}</div></div>`).join('') : '<div class="sub">No custom reminders yet.</div>';
}
let editIdx = -1;
function editCustom(i) { const r = custom[i], t = r.times, m = x => minOf(x); editIdx = i; $('custMsg').value = r.message; $('custLabel').value = r.label; $('custStart').value = t[0]; $('custEnd').value = t[t.length-1]; $('custEvery').value = t.length > 1 ? m(t[1]) - m(t[0]) : 60; $('custAdd').textContent = 'Save changes'; $('formMsg').textContent = 'Editing: ' + r.label; $('custMsg').focus(); }
function addCustom() {
  const msg = $('custMsg').value.trim(), a = $('custStart').value, b = $('custEnd').value, step = Math.floor(+$('custEvery').value);
  const err = t => { $('formMsg').textContent = t; };
  if (!msg) return err('Enter a message.');
  if (!a || !b || minOf(b) < minOf(a)) return err('"To" must be later than "From".');
  if (!(step >= 5)) return err('Every must be 5 minutes or more.');
  const times = []; for (let m = minOf(a); m <= minOf(b); m += step) times.push(pad(Math.floor(m/60)) + ':' + pad(m%60));
  if (times.length > 60) return err('That makes ' + times.length + ' reminders. Use a longer interval.');
  const item = { id: editIdx >= 0 ? custom[editIdx].id : uid(), kind:'custom', label:$('custLabel').value.trim() || 'Custom', message:msg, times };
  editIdx >= 0 ? (custom[editIdx] = item) : custom.push(item); editIdx = -1; $('custAdd').textContent = 'Add reminder';
  store.set('customReminders', JSON.stringify(custom));
  $('custMsg').value = ''; $('custLabel').value = ''; err('Added.'); renderCustom(); listSig = ''; render();
}
let lastFocus = null;
function openSettings() { lastFocus = document.activeElement; $('settings').hidden = false; $('settingsClose').focus(); fillVoices(); }
function closeSettings() { $('settings').hidden = true; lastFocus?.focus(); }
async function loadNativeVoices() {
  const p = ttsPlugin();
  if (!p?.getSupportedVoices) { nativeVoices = []; return; }
  try { nativeVoices = arr((await p.getSupportedVoices())?.voices).filter(v => v && typeof v.name === 'string'); }
  catch { nativeVoices = []; }
}
async function fillVoices() {
  const sel = $('voiceSel');
  if (isNative()) {
    if (!nativeVoices.length) { sel.innerHTML = '<option value="">Loading voices…</option>'; await loadNativeVoices(); }
    const en = nativeVoices.filter(v => /^en/i.test(v.lang || '')), vs = en.length ? en : nativeVoices, cur = store.get('voice', '');
    sel.innerHTML = vs.length
      ? vs.map(v => { const k = voiceKey(v); return `<option value="${esc(k)}" ${k === cur ? 'selected' : ''}>${esc(v.name)} (${esc(v.lang || 'unknown')})</option>`; }).join('')
      : '<option value="">Default voice</option>';
    return;
  }
  if (!('speechSynthesis' in window)) { sel.innerHTML = '<option value="">Default voice</option>'; return; }
  const all = speechSynthesis.getVoices(), en = all.filter(v => /^en/i.test(v.lang || '')), vs = en.length ? en : all, cur = store.get('voice', '');
  sel.innerHTML = vs.length
    ? vs.map(v => { const k = voiceKey(v); return `<option value="${esc(k)}" ${k === cur ? 'selected' : ''}>${esc(v.name)} (${esc(v.lang || 'unknown')})</option>`; }).join('')
    : '<option value="">Default voice</option>';
}
function setTheme(t) { theme = t; store.set('theme', t); document.documentElement.dataset.theme = t; $('themeBtn').textContent = t === 'dark' ? '🌙' : '☀️'; }

// ---------- init ----------
document.addEventListener('DOMContentLoaded', () => {
  setTheme(theme); document.documentElement.dataset.size = store.get('size', 'normal');
  $('large').checked = store.get('size','normal') === 'large'; $('rate').value = store.get('rate', 1);
  $('startBtn').disabled = true;
  if (!isNative()) $('chipSvc').hidden = true; else setFg(false);
  syncDay(dateOf(sgtNow())); load(); tick(); acquireWake(); setInterval(tick, 1000);
  if (store.get('active','0') === '1' && Date.now() - (+store.get('sessTs', 0)) < 12*3600e3) $('resumeBar').hidden = false;
  $('clearLog').onclick = clearLog; $('startBtn').onclick = () => startSession(false); $('endBtn').onclick = endSession; $('resumeBtn').onclick = () => startSession(true);
  $('themeBtn').onclick = () => setTheme(theme === 'dark' ? 'light' : 'dark');
  $('testBtn').onclick = () => { unlock(); announce('This is how your reminders will sound.', 'Voice test'); };
  $('muteBtn').onclick = () => { muteUntil = Date.now() < muteUntil ? 0 : Date.now() + 15*60000; render(); };
  $('settingsBtn').onclick = openSettings; $('settingsClose').onclick = closeSettings;
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && !$('settings').hidden) closeSettings(); });
  $('custAdd').onclick = addCustom;
  $('voiceSel').onchange = e => store.set('voice', e.target.value);
  $('rate').onchange = e => store.set('rate', e.target.value);
  $('large').onchange = e => { const v = e.target.checked ? 'large' : 'normal'; store.set('size', v); document.documentElement.dataset.size = v; };
  $('custList').onclick = e => { const ed = e.target.closest('.edit'), pl = e.target.closest('.play'); if (ed) return editCustom(+ed.dataset.i); if (pl) { unlock(); const r = custom[+pl.dataset.i]; return announce(r.message, r.label + ' (test)'); } const b = e.target.closest('.del'); if (!b) return; editIdx = -1; $('custAdd').textContent = 'Add reminder'; custom.splice(+b.dataset.i, 1); store.set('customReminders', JSON.stringify(custom)); renderCustom(); listSig = ''; render(); };
  $('reminderList').onchange = e => { const id = e.target.dataset.id; if (!id) return; e.target.checked ? disabled.delete(id) : disabled.add(id); store.set('disabled', JSON.stringify([...disabled])); listSig = ''; render(); };
  if (isNative()) loadNativeVoices().then(fillVoices);
  else if ('speechSynthesis' in window) speechSynthesis.onvoiceschanged = fillVoices;
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    acquireWake();
    if (session) { actx?.resume?.(); if (isNative() && !fgRunning) startDriveService(); }
    tick();
  });
  window.addEventListener('storage', e => {
    if (e.key === 'customReminders') {
      try { custom = cleanCustom(JSON.parse(e.newValue || '[]')); } catch { custom = []; }
      editIdx = -1; $('custAdd').textContent = 'Add reminder';
      renderCustom(); listSig = ''; render();
    } else if (e.key === 'disabled') {
      try { disabled = new Set(arr(JSON.parse(e.newValue || '[]')).filter(x => typeof x === 'string')); } catch { disabled = new Set(); }
      listSig = ''; render();
    }
  });
});
// On Android the APK already serves www/ locally, so a Service Worker only risks
// serving stale assets after an app update. Skip it there and clear any old one.
function dropNativeCaches() {
  if (!window.caches) return;
  caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('safedrive-')).map(k => caches.delete(k)))).catch(() => {});
}
if ('serviceWorker' in navigator) window.addEventListener('load', () => {
  if (isNative()) {
    navigator.serviceWorker.getRegistrations?.().then(rs => rs.forEach(r => r.unregister())).catch(() => {});
    dropNativeCaches();
    return;
  }
  navigator.serviceWorker.register('sw.js').catch(() => {});
});
