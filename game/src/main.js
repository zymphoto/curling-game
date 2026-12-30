import { SHEET, PHYS, RULES, TEAMS, DIFFICULTY, speedFromWeight, weightFromSpeed, weightBandOf } from './config.js';
import { traceShot, createStone } from './physics.js';
import { Match, aiTakeShot } from './game.js';
import { Renderer } from './render.js';

const $ = (id) => document.getElementById(id.startsWith('#') ? id.slice(1) : id);
const clamp = (v, a, b) => Math.min(Math.max(v, a), b);

let match = null;
let renderer = null;
let mode = 'ai';
let difficulty = 'provincial';
let guide = true;
let muted = false;
let paused = false;
let sweepHeld = false;
let mouseSweep = false;
let fast = false;
let preview = null;
let previewKey = '';
let trail = [];
let lastNow = 0;
let accum = 0;
let aiDelay = 0;
let trailClock = 0;
let overlay = 'title';
let lastImpactPlayed = 0;
const keys = {};

const sfx = {
  ctx: null,
  master: null,
  sweepNode: null,
  unlocked: false,
  ensure() {
    if (this.ctx || !this.unlocked) return;
    try {
      this.ctx = new (window.AudioContext || window.webkitAudioContext)();
      this.master = this.ctx.createGain();
      this.master.gain.value = muted ? 0 : 1;
      this.master.connect(this.ctx.destination);
    } catch (e) {
      console.warn('AudioContext not supported', e);
    }
  },
  resume() {
    this.unlocked = true;
    this.ensure();
    if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
  },
  tone(freq, dur = 0.2, type = 'sine', gain = 0.2) {
    this.ensure();
    if (!this.ctx) return;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.frequency.value = freq;
    osc.type = type;
    g.gain.setValueAtTime(gain, this.ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, this.ctx.currentTime + dur);
    osc.connect(g).connect(this.master);
    osc.start();
    osc.stop(this.ctx.currentTime + dur);
  },
  release() {
    this.tone(200, 0.15, 'triangle', 0.1);
  },
  hit(speed) {
    const gain = Math.min(0.7, Math.max(0.08, speed * 0.08));
    this.tone(100, 0.3, 'sawtooth', gain);
  },
  sweep(on) {
    if (!on && !this.ctx) return;
    this.ensure();
    if (!this.ctx) return;
    if (!on) {
      if (this.sweepNode) {
        try { this.sweepNode.stop(); this.sweepNode.disconnect(); } catch (e) {}
        this.sweepNode = null;
      }
      return;
    }
    if (this.sweepNode) return; // already sweeping
    const buffer = this.ctx.createBuffer(1, this.ctx.sampleRate, this.ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    const src = this.ctx.createBufferSource();
    src.buffer = buffer;
    src.loop = true;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 1400;
    src.connect(filter).connect(this.master);
    src.start();
    this.sweepNode = src;
  },
  chime() {
    this.tone(440, 0.12, 'triangle', 0.2);
    setTimeout(() => this.tone(660, 0.12, 'triangle', 0.2), 150);
  }
};
const OVERLAY_IDS = { title: 'title-screen', end: 'end-card', final: 'final-card', pause: 'pause-screen' };
function showOverlay(name) {
  Object.values(OVERLAY_IDS).forEach(id => {
    const el = $(id);
    if (el) el.hidden = true;
  });
  if (name !== 'none' && OVERLAY_IDS[name]) {
    const el = $(OVERLAY_IDS[name]);
    if (el) el.hidden = false;
  }
  overlay = name;
}

let hudCache = {};
function updateHud() {
  if (!match) return;
  const redTotal = match.total('red');
  const goldTotal = match.total('gold');
  if (hudCache.redTotal !== redTotal) { $('#total-red').textContent = redTotal; hudCache.redTotal = redTotal; }
  if (hudCache.goldTotal !== goldTotal) { $('#total-gold').textContent = goldTotal; hudCache.goldTotal = goldTotal; }
  const hammerRed = $('#hammer-red');
  const hammerGold = $('#hammer-gold');
  const isRedHammer = match.hammer === 'red';
  if (hudCache.hammerRed !== isRedHammer) { hammerRed.hidden = !isRedHammer; hammerGold.hidden = isRedHammer; hudCache.hammerRed = isRedHammer; }
  // ends list (includes the current extra end before it has been scored)
  const endsEl = $('#ends');
  const maxEnd = Math.max(RULES.ends, match.endNumber, match.scores.red.length);
  const endKey = [maxEnd, match.endNumber, match.scores.red.join(','), match.scores.gold.join(',')].join('|');
  if (hudCache.endKey !== endKey) {
    endsEl.innerHTML = '';
    for (let i = 1; i <= maxEnd; i++) {
      const li = document.createElement('li');
      if (i === match.endNumber && match.phase !== 'complete') li.classList.add('current');
      if (i > RULES.ends) li.classList.add('extra');
      const redSpan = document.createElement('span');
      redSpan.textContent = match.scores.red[i - 1] ?? '·';
      const goldSpan = document.createElement('span');
      goldSpan.textContent = match.scores.gold[i - 1] ?? '·';
      li.appendChild(redSpan);
      li.appendChild(goldSpan);
      endsEl.appendChild(li);
    }
    hudCache.endKey = endKey;
  }
  if (hudCache.message !== match.message) { $('#banner').textContent = match.message; hudCache.message = match.message; }
  const weight = match.shot?.weight ?? 0;
  const band = weightBandOf(weight).name;
  if (hudCache.band !== band) { $('#weight-band').textContent = band; hudCache.band = band; }
  const weightVal = weight.toFixed(2);
  if (hudCache.weightVal !== weightVal) { $('#weight-value').textContent = weightVal; hudCache.weightVal = weightVal; }
  const speedTxt = (speedFromWeight(weight).toFixed(2) + ' m/s');
  if (hudCache.speedTxt !== speedTxt) { $('#weight-meta').textContent = speedTxt; hudCache.speedTxt = speedTxt; }
  $('#weight-fill').style.height = (weight * 100) + '%';
  const iceTxt = match.ice > 1.025 ? 'Ice · Heavy' : match.ice < 0.975 ? 'Ice · Keen' : 'Ice · True';
  if (hudCache.iceTxt !== iceTxt) { $('#ice-chip').textContent = iceTxt; hudCache.iceTxt = iceTxt; }
  $('#stamina-fill').style.width = (match.stamina * 100) + '%';
  // hint based on phase
  let hint = '';
  switch (match.phase) {
    case 'aim': hint = mode === 'ai' && match.currentTeam === 'gold' ? 'Halloway is lining up the shot…' : 'Move the mouse to aim · click or Enter to deliver · Q/E curl'; break;
    case 'slide': hint = 'Hold Space or the mouse button to sweep'; break;
    case 'endOver': hint = 'Press Enter or Space to continue'; break;
    case 'complete': hint = 'Press Enter or Space to return to the title'; break;
    default: hint = '';
  }
  if (hudCache.hint !== hint) { $('#hint').textContent = hint; hudCache.hint = hint; }
}

function fillBands() {
  const container = $('#weight-bands');
  if (!container) return;
  container.innerHTML = '';
  const names = ['Hog', 'Guard', 'Draw', 'Through', 'Takeout', 'Peel'];
  names.forEach(n => {
    const span = document.createElement('span');
    span.textContent = n;
    container.appendChild(span);
  });
}

function updateEndCard() {
  const title = $('#end-title');
  const body = $('#end-body');
  const le = match.lastEnd || { endNumber: match.endNumber, team: null, points: 0, blank: true };
  const label = le.endNumber > RULES.ends ? `Extra end ${le.endNumber - RULES.ends}` : `End ${le.endNumber}`;
  title.textContent = le.blank ? `${label} · blank end` : `${label} · ${TEAMS[le.team].name} scores ${le.points}`;
  const totalRed = match.total('red');
  const totalGold = match.total('gold');
  const extraUsed = Math.max(0, le.endNumber - RULES.ends);
  let next;
  if (le.endNumber >= RULES.ends) {
    if (totalRed === totalGold) next = extraUsed < RULES.maxExtraEnds ? 'Extra end next' : 'All square after extra ends';
    else next = 'Match decided';
  } else {
    next = `Hammer: ${TEAMS[match.hammer].name}`;
  }
  body.textContent = `Frostwick ${totalRed} – ${totalGold} Halloway · ${next}`;
}

function updateFinalCard() {
  const title = $('#final-title');
  const score = $('#final-score');
  if (match.winner) {
    title.textContent = `${TEAMS[match.winner].name} takes the bonspiel`;
    const totalRed = match.total('red');
    const totalGold = match.total('gold');
    score.textContent = `${TEAMS.red.name} ${totalRed} – ${totalGold} ${TEAMS.gold.name}`;
  } else {
    title.textContent = 'All square';
    const totalRed = match.total('red');
    const totalGold = match.total('gold');
    score.textContent = `${TEAMS.red.name} ${totalRed} – ${totalGold} ${TEAMS.gold.name}`;
  }
}
function queryParams() { return new URLSearchParams(location.search); }
function seedFromQuery() {
  const raw = queryParams().get('seed');
  if (raw !== null && raw.trim() !== '') {
    const n = Number(raw);
    if (Number.isFinite(n)) return n;
  }
  return Date.now() % 2147483647;
}
function clearTransient() {
  sweepHeld = false;
  mouseSweep = false;
  fast = false;
  preview = null;
  previewKey = '';
  trail = [];
  accum = 0;
  aiDelay = 0;
  trailClock = 0;
  lastImpactPlayed = 0;
  sfx.sweep(false);
}
function startMatch(m, diff) {
  mode = m;
  difficulty = diff;
  match = new Match({ seed: seedFromQuery(), difficulty: diff, mode: m });
  match.start();
  paused = false;
  clearTransient();
  showOverlay('none');
  fillBands();
  hudCache = {};
  updateHud();
  const demo = queryParams().get('demo');
  if (demo) applyDemo(demo);
}
function isPlaying() { return !!match && !paused && overlay === 'none'; }
function humanTurn() {
  return isPlaying() && match.phase === 'aim' && (mode === 'two' || match.currentTeam === 'red');
}
function computePreview() {
  if (!humanTurn() || !guide) { preview = null; return; }
  const key = [match.shot.x.toFixed(3), match.shot.weight.toFixed(3), match.shot.spin, match.ice.toFixed(3), match.stones.length, match.throwIndex].join('|');
  if (key !== previewKey) {
    previewKey = key;
    preview = traceShot(match.stones, { x: match.shot.x, spin: match.shot.spin, speed: speedFromWeight(match.shot.weight), sweep: 0 }, match.ice);
  }
}
function deliver() {
  if (humanTurn()) {
    sfx.resume();
    match.deliver();
    preview = null;
    trail = [{ x: match.shot.x, y: SHEET.releaseY }];
    sfx.release();
  }
}
function advanceOverlay() {
  if (overlay === 'end') $('#end-next').click();
  else if (overlay === 'final') $('#final-again').click();
}
function bindInput() {
  const canvas = $('rink');
  canvas.addEventListener('mousemove', (e) => {
    if (!humanTurn()) return;
    const rect = canvas.getBoundingClientRect();
    const cssX = (e.clientX - rect.left) * (renderer.w / rect.width);
    match.shot.x = clamp((cssX - renderer.w / 2) / renderer.cam.scale, -1.6, 1.6);
    const ny = 1 - (e.clientY - rect.top) / rect.height;
    match.shot.weight = clamp(ny, 0.05, 1);
  });
  canvas.addEventListener('mousedown', (e) => {
    if (e.button !== 0) return;
    sfx.resume();
    if (humanTurn()) {
      deliver();
    } else if (isPlaying() && match.phase === 'slide') {
      mouseSweep = true;
    }
  });
  window.addEventListener('mouseup', () => { mouseSweep = false; });
  window.addEventListener('blur', () => { sweepHeld = false; mouseSweep = false; fast = false; sfx.sweep(false); });
  // keyboard
  window.addEventListener('keydown', (e) => {
    if (e.repeat) return;
    const tag = e.target && e.target.tagName;
    const onControl = tag === 'BUTTON' || tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA';
    switch (e.code) {
      case 'Space':
        if (overlay === 'end' || overlay === 'final') {
          advanceOverlay();
          e.preventDefault();
        } else if (!onControl) {
          if (isPlaying() && match.phase === 'slide') sweepHeld = true;
          e.preventDefault();
        }
        break;
      case 'ArrowLeft': if (humanTurn()) match.shot.x = clamp(match.shot.x - 0.08, -1.6, 1.6); break;
      case 'ArrowRight': if (humanTurn()) match.shot.x = clamp(match.shot.x + 0.08, -1.6, 1.6); break;
      case 'ArrowUp': if (humanTurn()) match.shot.weight = clamp(match.shot.weight + 0.02, 0.05, 1); break;
      case 'ArrowDown': if (humanTurn()) match.shot.weight = clamp(match.shot.weight - 0.02, 0.05, 1); break;
      case 'KeyQ': if (humanTurn()) match.shot.spin = -1; break;
      case 'KeyE': if (humanTurn()) match.shot.spin = 1; break;
      case 'KeyG': if (isPlaying()) guide = !guide; break;
      case 'KeyF': if (isPlaying() && match.phase === 'slide') fast = true; break;
      case 'KeyM': muted = !muted; sfx.resume(); if (sfx.master) sfx.master.gain.value = muted ? 0 : 1; break;
      case 'Escape':
        if (overlay === 'none' || overlay === 'pause') {
          paused = overlay === 'none';
          sweepHeld = false; mouseSweep = false; fast = false; sfx.sweep(false);
          showOverlay(paused ? 'pause' : 'none');
        }
        break;
      case 'Enter':
        if (overlay === 'end' || overlay === 'final') advanceOverlay();
        else if (humanTurn()) deliver();
        break;
      case 'NumpadEnter':
        if (humanTurn()) deliver();
        break;
    }
  });
  window.addEventListener('keyup', (e) => {
    switch (e.code) {
      case 'Space': sweepHeld = false; break;
      case 'KeyF': fast = false; break;
    }
  });
  // UI buttons
  document.querySelectorAll('.diff').forEach(btn => {
    btn.addEventListener('click', () => {
      difficulty = btn.dataset.difficulty;
      document.querySelectorAll('.diff').forEach(b => b.classList.toggle('active', b===btn));
    });
  });
  $('#start-ai').addEventListener('click', () => { sfx.resume(); startMatch('ai', difficulty); });
  $('#start-two').addEventListener('click', () => { sfx.resume(); startMatch('two', difficulty); });
  $('#end-next').addEventListener('click', () => {
    if (!match || match.phase !== 'endOver') return;
    match.nextEnd();
    clearTransient();
    showOverlay('none');
    updateHud();
    if (match.phase === 'complete') { updateFinalCard(); showOverlay('final'); sfx.chime(); }
  });
  $('#final-again').addEventListener('click', () => { clearTransient(); showOverlay('title'); });
  $('#pause-resume').addEventListener('click', () => { sfx.resume(); paused = false; showOverlay('none'); });
  $('#pause-menu').addEventListener('click', () => { paused = false; clearTransient(); showOverlay('title'); });
}
function update(dt) {
  if (!match) return;
  if (match.phase === 'aim') {
    if (mode === 'ai' && match.currentTeam === 'gold') {
      aiDelay += dt;
      preview = null;
      if (aiDelay > 0.8) {
        aiDelay = 0;
        aiTakeShot(match);
        trail = [{ x: match.shot.x, y: SHEET.releaseY }];
        if (sfx.unlocked) sfx.resume();
        sfx.release();
      }
    } else {
      computePreview();
    }
  } else if (match.phase === 'slide') {
    const steps = (fast ? 4 : 1) * dt;
    accum += steps;
    const canSweep = mode === 'two' || match.currentTeam === 'red';
    const holdingSweep = (sweepHeld || mouseSweep) && canSweep;
    let sweptThisFrame = false;
    while (accum >= PHYS.dt) {
      accum -= PHYS.dt;
      match.step(PHYS.dt, holdingSweep);
      if (match.sweeping) sweptThisFrame = true;
      if (match.phase !== 'slide') break;
    }
    // record trail
    if (match.stones.length) {
      const stone = match.stones.reduce((a, b) => (a === null || b.id > a.id ? b : a), null);
      if (stone && stone.moving) {
        const now = performance.now();
        if (now - trailClock > 40) {
          trailClock = now;
          trail.push({ x: stone.x, y: stone.y });
          if (trail.length > 120) trail.shift();
        }
      }
    }
    if (match.lastImpact > 0.6 && match.lastImpact > lastImpactPlayed * 1.25) {
      lastImpactPlayed = match.lastImpact;
      sfx.hit(match.lastImpact);
    }
    sfx.sweep(sweptThisFrame);
    if (match.phase !== 'slide') { sfx.sweep(false); fast = false; sweepHeld = false; mouseSweep = false; }
    if (match.phase === 'endOver') { updateEndCard(); showOverlay('end'); }
    if (match.phase === 'complete') { updateFinalCard(); showOverlay('final'); sfx.chime(); }
  }
}

function frame(now) {
  const dt = Math.min(0.05, (now - lastNow) / 1000 || 0);
  lastNow = now;
  if (match && !paused && overlay === 'none') update(dt);
  if (match) {
    renderer.updateCamera(match, dt);
    renderer.draw({ match, time: now / 1000, preview, sweep: { active: match.sweeping, stamina: match.stamina }, trail });
    updateHud();
  }
  requestAnimationFrame(frame);
}

function applyDemo(name) {
  if (!match) return;
  clearTransient();
  switch (name) {
    case 'aim': {
      match.scores = { red: [1, 0], gold: [0, 2] };
      match.endNumber = 3;
      match.hammer = 'gold';
      match.currentTeam = 'red';
      match.throwIndex = 4;
      match.phase = 'aim';
      match.stones = [
        createStone(101, 'red', 0.25, 28.15, 0, 0, 1),
        createStone(102, 'gold', -0.35, 28.05, 0, 0, -1),
        createStone(103, 'red', -0.95, 29.1, 0, 0, 1),
        createStone(104, 'gold', 1.1, 27.4, 0, 0, -1)
      ];
      match.stones.forEach(s => { s.moving = false; s.live = true; });
      match.nextId = 105;
      match.shot = { x: -0.55, weight: 0.47, spin: 1 };
      match.message = 'End 3 · Frostwick to throw';
      break;
    }
    case 'sweep': {
      match.scores = { red: [1], gold: [0] };
      match.endNumber = 2;
      match.hammer = 'gold';
      match.currentTeam = 'red';
      match.throwIndex = 2;
      match.phase = 'aim';
      match.stones = [
        createStone(201, 'gold', 0.15, 28.4, 0, 0, 1),
        createStone(202, 'red', -0.4, 28.9, 0, 0, -1)
      ];
      match.nextId = 203;
      match.shot = { x: -0.3, weight: 0.5, spin: 1 };
      match.deliver();
      for (let i = 0; i < 1200 && match.phase === 'slide'; i++) {
        match.step(PHYS.dt, true);
        const s = match.stones.find(t => t.id === 203);
        if (!s) break;
        trail.push({ x: s.x, y: s.y });
        if (s.y > 24.2) break;
      }
      match.message = 'End 2 · Frostwick sweeping a draw';
      break;
    }
    case 'final': {
      match.scores = { red: [1, 0, 2, 2], gold: [2, 0, 0, 0] };
      match.endNumber = 4;
      match.phase = 'complete';
      match.winner = 'red';
      match.message = 'Frostwick wins 5–2';
      updateFinalCard();
      showOverlay('final');
      break;
    }
  }
}

function boot() {
  const canvas = $('rink');
  renderer = new Renderer(canvas);
  window.addEventListener('resize', () => renderer.resize());
  fillBands();
  bindInput();
  startMatch('ai', difficulty);
  if (!queryParams().get('demo')) showOverlay('title');
  window.__curling = { get match() { return match; }, get preview() { return preview; }, get overlay() { return overlay; }, get paused() { return paused; } };
  requestAnimationFrame((t) => { lastNow = t; requestAnimationFrame(frame); });
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
