import { SHEET, PHYS, RULES, TEAMS, speedFromWeight, weightBandOf } from './config.js';
import { traceShot, createStone } from './physics.js';
import { Match, endLabel, makeRng } from './game.js';
import { Renderer } from './render.js';

const $ = (id) => document.getElementById(id.startsWith('#') ? id.slice(1) : id);
const clamp = (v, a, b) => Math.min(Math.max(v, a), b);
const round3 = (v) => Math.round(v * 1000) / 1000; // keeps repeated keyboard steps from drifting (0.46 + 22 x -0.005 stays 0.35)
const MOUSE_SWEEP_DELAY_MS = 150; // real time a delivery click must be held before the broom bites (fast-forward does not shorten it)

let match = null;
let renderer = null;
let matchSerial = 0; // bumped on every startMatch, so per-match caches never carry over
let mode = 'ai';
let difficulty = 'provincial';
let lastMode = 'ai'; // the mode last started, so Space on the title repeats the player's choice
let guide = true;
let muted = false;
let paused = false;
let viewingHouse = false; // the end card's View house action hides the card so the settled rings can be inspected
let sweepHeld = false;
let spaceDown = false; // Space physically held, kept across a turn boundary so a held Space sweeps the next delivery
let mouseSweep = false;
let mouseSweepTimer = null; // pending broom for a delivery click (see pointerdown), in real time so fast-forward cannot shorten the hold
let fast = false;
let keyFast = false; // F held
let btnFast = false; // the Fast button held
const syncFast = () => { fast = isPlaying() && match.phase === 'slide' && (keyFast || btnFast); }; // F held or the Fast button only speeds up a slide
let syncAimToMouse = null; // set by bindInput; re-aims the mouse line while the aim camera is still easing
let preview = null;
let previewKey = '';
let trail = [];
let lastNow = 0;
let accum = 0;
let aiDelay = 0;
let trailClock = 0;
let overlay = 'title';
let lastImpactPlayed = 0;
let demoHold = false;
let touchAiming = false;
let touchPointerId = null;
let sweepPointerId = null;
let aiPlan = null;
let coarsePointer = typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
// a delivery click that has not yet turned into a broom is dropped when the button lifts, focus leaves or a shot resets
function cancelMouseSweep() {
  if (mouseSweepTimer !== null) { clearTimeout(mouseSweepTimer); mouseSweepTimer = null; }
}

const sfx = {
  ctx: null,
  master: null,
  sweepNode: null,
  sweepFilter: null,
  noise: null,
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
    // without a context there is no sound to unlock, so the flag goes back off
    if (!this.ctx) { this.unlocked = false; return; }
    if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
  },
  tone(freq, dur = 0.2, type = 'sine', gain = 0.2) {
    this.ensure();
    if (!this.ctx) return;
    if (this.ctx.state === 'suspended') {
      // resume() is async: queue the tone so the first delivery after unlocking is not swallowed
      this.ctx.resume().then(() => { if (this.ctx && this.ctx.state === 'running') this.tone(freq, dur, type, gain); }).catch(() => {});
      return;
    }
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
    if (!this.noise) {
      // ten seconds of white noise (longer than any single sweep), made once and reused for every sweep
      this.noise = this.ctx.createBuffer(1, this.ctx.sampleRate * 10, this.ctx.sampleRate);
      const data = this.noise.getChannelData(0);
      for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    }
    // the band-pass filter is made once and reused; only the looping noise source is swapped per sweep
    if (!this.sweepFilter) {
      const filter = this.ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.value = 1400;
      filter.connect(this.master);
      this.sweepFilter = filter;
    }
    const src = this.ctx.createBufferSource();
    src.buffer = this.noise;
    src.loop = true;
    src.connect(this.sweepFilter);
    src.start();
    this.sweepNode = src;
  },
  chime() {
    if (muted) return;
    this.tone(440, 0.12, 'triangle', 0.2);
    setTimeout(() => { if (!muted) this.tone(660, 0.12, 'triangle', 0.2); }, 150);
  }
};
const OVERLAY_IDS = { title: 'title-screen', end: 'end-card', final: 'final-card', pause: 'pause-screen' };
const HUD_IDS = ['rink', 'scoreboard', 'gauge', 'banner', 'hint', 'touch-controls'];
function showOverlay(name) {
  if (name !== 'none') viewingHouse = false; // any dialog (pause, end, final, title) closes a house view
  Object.values(OVERLAY_IDS).forEach(id => {
    const el = $(id);
    if (el) el.hidden = true;
  });
  // while a dialog is open the game behind it is inert, so focus and clicks stay inside the dialog
  HUD_IDS.forEach(id => {
    const el = $(id);
    if (el) el.inert = name !== 'none';
  });
  // the title hides the in-match HUD instead of showing the last match's score behind the menu
  if (typeof document !== 'undefined' && document.body) document.body.classList.toggle('title-open', name === 'title');
  if (renderer) renderer.invalidateGauge(); // the title hides the gauge, so its measured width is re-read next frame
  if (name !== 'none' && OVERLAY_IDS[name]) {
    const el = $(OVERLAY_IDS[name]);
    if (el) {
      el.hidden = false;
      const primary = el.querySelector('button.primary');
      if (primary) primary.focus({ preventScroll: true });
    }
  } else if (document.activeElement && typeof document.activeElement.blur === 'function') {
    document.activeElement.blur();
  }
  // updateHud owns the touch bar's visibility, which follows the overlay on the next frame
  overlay = name;
}

let hudCache = {};
// the title's .keys paragraph is the one copy of the desktop legend; coarse pointers swap in the touch legend
const keysEl = typeof document !== 'undefined' ? (document.getElementById('title-keys') || document.querySelector('.keys')) : null;
const KEY_LEGEND = keysEl ? keysEl.textContent.trim() : '';
const TOUCH_LEGEND = 'Drag across for line, up for more weight · lift to deliver · hold to sweep · buttons switch curl, fast-forward (while a stone slides) and pause';
const PAUSE_LEGEND = 'Enter or Esc resumes · M mute/unmute';
function applyMute() {
  if (sfx.master) sfx.master.gain.value = muted ? 0 : 1;
  const b = $('#pause-mute');
  if (b) b.textContent = muted ? 'Unmute sound' : 'Mute sound';
  const chip = $('#mute-chip');
  if (chip) chip.hidden = !muted;
  hudCache.muted = muted; // set here too so the chip is right immediately, not only on the next HUD tick
}
function applyPointerHints() {
  const keys = keysEl || document.querySelector('.keys');
  if (keys) keys.textContent = coarsePointer ? TOUCH_LEGEND : KEY_LEGEND;
  const pauseKeys = $('#pause-keys');
  if (pauseKeys) pauseKeys.textContent = coarsePointer ? 'Tap Back to the rink to resume · Tap Mute sound or Unmute sound to change audio' : PAUSE_LEGEND;
  const foot = document.querySelector('.gauge-foot');
  if (foot) foot.textContent = coarsePointer ? 'Touch and hold the ice to sweep' : 'Hold Space to sweep';
  hudCache.hint = undefined; // the hint text depends on the pointer type
  hudCache.hideTouch = undefined; // updateHud owns the touch bar's visibility
}
const hudEls = {}; // cached lookups: updateHud runs every frame
const hudEl = (id) => hudEls[id] || (hudEls[id] = document.getElementById(id));
function updateHud() {
  if (!match) return;
  const redTotal = match.total('red');
  const goldTotal = match.total('gold');
  if (hudCache.redTotal !== redTotal) { $('#total-red').textContent = redTotal; hudCache.redTotal = redTotal; }
  if (hudCache.goldTotal !== goldTotal) { $('#total-gold').textContent = goldTotal; hudCache.goldTotal = goldTotal; }
  const hammerRed = hudEl('hammer-red');
  const hammerGold = hudEl('hammer-gold');
  const isRedHammer = match.hammer === 'red';
  if (hudCache.hammerRed !== isRedHammer) { hammerRed.hidden = !isRedHammer; hammerGold.hidden = isRedHammer; hudCache.hammerRed = isRedHammer; }
  // ends list (includes the current extra end before it has been scored)
  const endsEl = hudEl('ends');
  const maxEnd = Math.max(RULES.ends, match.endNumber, match.scores.red.length);
  const endKey = [maxEnd, match.endNumber, match.phase === 'complete' ? 'done' : 'live', match.scores.red.join(','), match.scores.gold.join(',')].join('|');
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
      // screen readers get the end spelled out instead of two bare numbers
      li.setAttribute('aria-label', `${endLabel(i)}: ${TEAMS.red.name} ${redSpan.textContent}, ${TEAMS.gold.name} ${goldSpan.textContent}`);
      endsEl.appendChild(li);
    }
    hudCache.endKey = endKey;
  }
  if (hudCache.message !== match.message) { $('#banner').textContent = match.message; hudCache.message = match.message; }
  // the gauge belongs to a throw: behind an end card or the final card it reads blank instead of the last shot
  // paused, behind a dialog, or the AI still choosing its shot: the gauge reads blank
  const liveThrow = isPlaying() && (mode === 'two' || match.currentTeam === 'red') && (match.phase === 'slide' || match.phase === 'aim'); // the AI's stone keeps the gauge at —
  const weight = liveThrow ? (match.shot?.weight ?? 0) : 0;
  const band = liveThrow ? weightBandOf(weight).name : '—';
  if (hudCache.band !== band) { $('#weight-band').textContent = band; hudCache.band = band; }
  // up to three decimals, so a Shift step of 0.005 always changes the number
  const weightVal = liveThrow ? String(Math.round(weight * 1000) / 1000) : '—';
  if (hudCache.weightVal !== weightVal) { $('#weight-value').textContent = weightVal; hudCache.weightVal = weightVal; }
  const speedTxt = liveThrow ? (speedFromWeight(weight).toFixed(2) + ' m/s') : '';
  if (hudCache.speedTxt !== speedTxt) { $('#weight-meta').textContent = speedTxt; hudCache.speedTxt = speedTxt; }
  const weightPct = liveThrow ? (weight * 100).toFixed(1) + '%' : '0%';
  if (hudCache.weightPct !== weightPct) { $('#weight-fill').style.height = weightPct; hudCache.weightPct = weightPct; }
  const iceTxt = match.ice > 1.025 ? 'Ice · Heavy' : match.ice < 0.975 ? 'Ice · Keen' : 'Ice · True';
  if (hudCache.iceTxt !== iceTxt) { $('#ice-chip').textContent = iceTxt; hudCache.iceTxt = iceTxt; }
  if (hudCache.muted !== muted) { const chip = $('#mute-chip'); if (chip) chip.hidden = !muted; hudCache.muted = muted; }
  const stamPct = (match.stamina * 100).toFixed(1) + '%';
  if (hudCache.stamPct !== stamPct) {
    $('#stamina-fill').style.width = stamPct;
    const meter = $('#stamina-meter');
    if (meter) { meter.setAttribute('aria-valuenow', String(Math.round(match.stamina * 100))); meter.setAttribute('aria-valuetext', Math.round(match.stamina * 100) + '% stamina'); }
    hudCache.stamPct = stamPct;
  }
  const stoneNo = Math.min(RULES.stonesPerTeam, Math.floor(match.throwIndex / 2) + 1);
  const stoneTxt = match.phase === 'aim' || match.phase === 'slide' ? `Stone ${stoneNo}/${RULES.stonesPerTeam}` : endLabel(match.endNumber);
  if (hudCache.stoneTxt !== stoneTxt) { const chip = $('#stone-chip'); if (chip) chip.textContent = stoneTxt; hudCache.stoneTxt = stoneTxt; }
  const curlTxt = match.shot && match.shot.spin < 0 ? 'Curl ↺' : 'Curl ↻';
  const aiThrowNow = mode === 'ai' && match.currentTeam === 'gold' && (match.phase === 'aim' || match.phase === 'slide');
  const curlChipTxt = aiThrowNow ? '—' : curlTxt;
  if (hudCache.curlTxt !== curlChipTxt) {
    const btn = $('#touch-curl');
    if (btn) {
      btn.textContent = curlChipTxt; // the disabled button reads — with the chip while the AI throws, never a stale direction
      btn.setAttribute('aria-label', aiThrowNow ? 'Curl direction, Halloway is throwing' : (match.shot && match.shot.spin < 0 ? 'Switch curl direction, currently curling left' : 'Switch curl direction, currently curling right'));
    }
    const chip = $('#curl-chip');
    if (chip) chip.textContent = curlChipTxt;
    hudCache.curlTxt = curlChipTxt;
  }
  // hint based on phase
  const aiTurn = mode === 'ai' && match.currentTeam === 'gold';
  let hint = '';
  switch (match.phase) {
    case 'aim': hint = aiTurn ? 'Halloway is lining up the shot…' : (coarsePointer ? 'Drag to aim · release to deliver' : 'Move the mouse to aim · click or Enter to deliver · Q/E curl · G guide'); break;
    case 'slide': hint = aiTurn ? "Halloway's stone is on its way…" : (coarsePointer ? 'Hold the ice to sweep · hold Fast to speed up' : 'Hold Space or the mouse button to sweep · F fast-forward'); break;
    case 'endOver': hint = viewingHouse ? (coarsePointer ? 'Tap the ice to return to the end card' : 'Click the ice or press any key to return to the end card') : (coarsePointer ? 'Tap Continue to keep playing' : 'Press Enter or Space to continue'); break;
    case 'complete': hint = coarsePointer ? 'Tap Back to the title' : 'Press Enter or Space to return to the title'; break;
    default: hint = '';
  }
  if (demoHold) hint = ''; // a held demo scene is a still, not an invitation to play on
  if (hudCache.hint !== hint) { $('#hint').textContent = hint; hudCache.hint = hint; }
  const hideTouch = !coarsePointer || overlay !== 'none' || demoHold;
  if (hudCache.hideTouch !== hideTouch) {
    const pad = $('#touch-controls');
    if (pad) pad.hidden = hideTouch;
    hudCache.hideTouch = hideTouch;
  }
  // the fast-forward button only appears while a stone is sliding
  const showFast = !hideTouch && match.phase === 'slide';
  if (hudCache.showFast !== showFast) {
    const fb = $('#touch-fast');
    if (fb) fb.hidden = !showFast;
    hudCache.showFast = showFast;
  }
  // Curl only acts on your own aiming turn, so it reads as disabled while the AI lines up or a stone is running
  const curlOff = !humanTurn();
  if (hudCache.curlOff !== curlOff) {
    const cb = $('#touch-curl');
    if (cb) cb.disabled = curlOff;
    hudCache.curlOff = curlOff;
  }
  // the sweep footer only applies while the player can sweep; hide it (keeping its space) during Halloway's turn
  const humanControls = isPlaying() && (match.phase === 'aim' || match.phase === 'slide') && (mode === 'two' || match.currentTeam === 'red');
  const footHide = !humanControls; // shown while the player can sweep (own aim and slide), hidden during Halloway's turn
  if (hudCache.footHide !== footHide) {
    const foot = document.querySelector('.gauge-foot');
    if (foot) foot.style.visibility = footHide ? 'hidden' : '';
    hudCache.footHide = footHide;
  }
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
  const label = endLabel(le.endNumber);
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
  const totalRed = match.total('red');
  const totalGold = match.total('gold');
  title.textContent = match.winner ? `${TEAMS[match.winner].name} takes the bonspiel` : 'All square';
  score.textContent = `${TEAMS.red.name} ${totalRed} – ${totalGold} ${TEAMS.gold.name}`;
  // end-by-end scorecard, built from the recorded end scores
  const ends = $('#final-ends');
  if (!ends) return;
  ends.textContent = '';
  const cols = Math.max(match.scores.red.length, match.scores.gold.length);
  if (!cols) return;
  const table = document.createElement('table');
  const head = table.insertRow();
  for (const label of ['', ...Array.from({ length: cols }, (_, i) => (i + 1 > RULES.ends ? `E${i + 1 - RULES.ends}` : String(i + 1))), 'Total']) {
    const th = document.createElement('th');
    th.textContent = label;
    // E1, E2 are abbreviations for the "Extra end 1" the HUD and banner use
    if (/^E\d+$/.test(label)) th.title = `Extra end ${label.slice(1)}`;
    head.appendChild(th);
  }
  for (const team of ['red', 'gold']) {
    const row = table.insertRow();
    row.className = team;
    const name = row.insertCell();
    name.textContent = TEAMS[team].name;
    name.className = 'team';
    for (let i = 0; i < cols; i++) row.insertCell().textContent = String(match.scores[team][i] ?? '·');
    const tot = row.insertCell();
    tot.textContent = String(match.total(team));
    tot.className = 'total';
  }
  ends.appendChild(table);
}
function queryParams() { return new URLSearchParams(location.search); }
let querySeedUsed = false;
const warnedSeeds = new Set();
// ?seed= picks the seed of the first match the player starts (the title backdrop reuses it without spending it);
// matches started after that get a fresh seed, so "Play again" never replays the same game.
function seedFromQuery(consume = true) {
  const raw = queryParams().get('seed');
  if (raw !== null && !(consume && querySeedUsed)) {
    if (raw.trim() === '') {
      if (!warnedSeeds.has(raw)) { warnedSeeds.add(raw); console.warn('Ignoring empty seed'); }
    } else {
      const text = raw.trim();
      const n = Number(text);
      // plain decimal digits only: Number('0x10') would quietly read as 16, and '1e3' is not a seed the player typed
      if (/^-?\d+(\.\d+)?$/.test(text) && Number.isFinite(n)) {
        if (consume) querySeedUsed = true;
        return n;
      }
      if (!warnedSeeds.has(raw)) { warnedSeeds.add(raw); console.warn(`Ignoring non-numeric seed "${raw}"`); }
    }
  }
  return (Date.now() ^ Math.floor(Math.random() * 0x7fffffff)) >>> 0;
}
function clearTransient() {
  demoHold = false;
  viewingHouse = false;
  touchAiming = false;
  touchPointerId = null;
  sweepPointerId = null;
  aiPlan = null;
  sweepHeld = false; spaceDown = false;
  mouseSweep = false; cancelMouseSweep();
  keyFast = false; btnFast = false; fast = false;
  preview = null;
  previewKey = '';
  trail = [];
  accum = 0;
  aiDelay = 0;
  trailClock = 0;
  lastImpactPlayed = 0;
  sfx.sweep(false);
}
function startMatch(m, diff, opts) {
  mode = m;
  difficulty = diff;
  matchSerial++;
  if (!(opts && opts.boot)) lastMode = m; // the title backdrop must not overwrite the player's last choice
  match = new Match({ seed: seedFromQuery(!(opts && opts.boot)), difficulty: diff, mode: m });
  match.start();
  paused = false;
  clearTransient();
  showOverlay('none');
  fillBands();
  hudCache = {};
  updateHud();
}
function showTitle() {
  // back to the title on a clean sheet: no old score, stones or banner showing behind the menu
  startMatch('ai', difficulty, { boot: true });
  showOverlay('title');
}
function isPlaying() { return !!match && !paused && overlay === 'none'; }
// Leaving the pause menu restores whatever sat underneath: the end card or the final card when the end is
// already over (the pause can be opened from View house), otherwise the live table.
function resumeFromPause() {
  paused = false;
  aiDelay = 0;
  if (match && match.phase === 'endOver') { updateHud(); showOverlay('end'); }
  else if (match && match.phase === 'complete') { updateFinalCard(); showOverlay('final'); }
  else showOverlay('none');
}
function humanTurn() {
  return isPlaying() && match.phase === 'aim' && (mode === 'two' || match.currentTeam === 'red');
}
function computePreview() {
  if (!humanTurn() || !guide) { preview = null; previewKey = ''; return; }
  // stone positions are part of the key, so a stone moved by the last shot always redraws the guide
  // exact values, not rounded ones: two shots that differ below the rounding still trace differently
  const stonesKey = match.stones.map(s => `${s.id}:${s.x}:${s.y}`).join(',');
  const key = [match.shot.x, match.shot.weight, match.shot.spin, match.ice, match.throwIndex, stonesKey].join('|');
  if (preview && key === previewKey) return;
  // a full trace costs about 2 ms with a house full of stones, so the guide is redrawn on every change of line
  previewKey = key;
  preview = traceShot(match.stones, { x: match.shot.x, spin: match.shot.spin, speed: speedFromWeight(match.shot.weight), sweep: 0 }, match.ice);
}
function deliver() {
  if (humanTurn()) {
    sfx.resume();
    match.deliver();
    touchAiming = false; // a delivery from any input ends a touch-aim gesture, so a late lift cannot throw again
    touchPointerId = null;
    sweepPointerId = null; // a broom still held from the last slide does not carry into this delivery
    mouseSweep = false; cancelMouseSweep();
    accum = 0;
    trailClock = 0;
    preview = null;
    lastImpactPlayed = 0;
    trail = [{ x: Math.max(-1.6, Math.min(1.6, match.shot.x)), y: SHEET.releaseY }]; // same clamp as Match.deliver
    sfx.release();
  }
}
function advanceOverlay() {
  if (overlay === 'end') $('#end-next').click();
  else if (overlay === 'final') $('#final-again').click();
}
function bindInput() {
  const canvas = $('rink');
  const aimFrom = (e) => {
    const rect = canvas.getBoundingClientRect();
    const cssX = (e.clientX - rect.left) * (renderer.w / rect.width);
    match.shot.x = clamp((cssX - renderer.w / 2) / renderer.cam.scale, -1.6, 1.6);
    const ny = 1 - (e.clientY - rect.top) / rect.height;
    match.shot.weight = round3(clamp(ny, 0.05, 1)); // rounded to the displayed precision, so the band and the number always agree
  };
  const capture = (e) => { try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* not capturable */ } };
  const insideCanvas = (e) => {
    const rect = canvas.getBoundingClientRect();
    return e.clientX >= rect.left && e.clientX <= rect.right && e.clientY >= rect.top && e.clientY <= rect.bottom;
  };
  // Mouse: move to aim, press to deliver and keep holding to sweep. Touch and pen: drag to aim, lift to deliver, hold to sweep.
  const turnKey = () => matchSerial + ':' + match.endNumber + ':' + match.throwIndex + ':' + match.currentTeam;
  const lastMouse = { x: null, y: null, turn: '', cam: '', keys: false }; // where the mouse was last aimed this turn, so a still click keeps the keyboard line
  const camKey = () => renderer.cam.scale.toFixed(4) + ',' + renderer.cam.y.toFixed(4);
  // while the aim camera is still easing in after a slide, re-aim from the mouse each frame so the chosen line stays
  // under the cursor; the arrow keys set lastMouse.keys, so a keyboard line is never pulled back to the mouse
  syncAimToMouse = () => {
    if (lastMouse.x === null || lastMouse.keys || lastMouse.turn !== turnKey() || !humanTurn() || touchAiming) return;
    if (lastMouse.cam === camKey()) return;
    lastMouse.cam = camKey();
    aimFrom({ clientX: lastMouse.x, clientY: lastMouse.y });
  };
  canvas.addEventListener('pointermove', (e) => {
    if (!humanTurn()) return;
    if (touchAiming) { if (e.pointerId === touchPointerId) aimFrom(e); return; } // the touch aim owns the line; mouse moves wait
    if (e.pointerType === 'mouse') { lastMouse.x = e.clientX; lastMouse.y = e.clientY; lastMouse.turn = turnKey(); lastMouse.cam = camKey(); lastMouse.keys = false; aimFrom(e); }
  });
  canvas.addEventListener('pointerdown', (e) => {
    // a second finger is allowed while your own stone slides, so Fast and the broom can be held together
    if (e.pointerType === 'mouse' ? e.button !== 0 : (!e.isPrimary && !(isPlaying() && match.phase === 'slide' && sweepPointerId === null && (mode === 'two' || match.currentTeam === 'red')))) return;
    sfx.resume();
    if (demoHold) { demoHold = false; return; }
    if (viewingHouse) { viewingHouse = false; showOverlay('end'); return; } // a click or tap on the ice brings the card back
    if (humanTurn()) {
      if (e.pointerType === 'mouse') {
        if (touchAiming) return; // a mouse click never delivers a throw a finger is still aiming
        // a click with the mouse at rest keeps the line the arrow keys set; a moved mouse already aimed on pointermove
        // a still click keeps the keyboard line only within the same turn; a new turn starts from the reset shot
        if (lastMouse.x !== e.clientX || lastMouse.y !== e.clientY || lastMouse.turn !== turnKey()) aimFrom(e);
        lastMouse.x = e.clientX; lastMouse.y = e.clientY; lastMouse.turn = turnKey(); lastMouse.cam = camKey(); lastMouse.keys = false;
        deliver();
        // a delivery click only becomes a broom once the button has been held for a moment of real time, so an
        // ordinary click (and a fast-forwarded slide) never adds sweep; the mouse has its own flag, so a touch finger does not take it away
        cancelMouseSweep();
        mouseSweepTimer = setTimeout(() => {
          mouseSweepTimer = null;
          if (isPlaying() && match.phase === 'slide' && (mode === 'two' || match.currentTeam === 'red')) mouseSweep = true;
        }, MOUSE_SWEEP_DELAY_MS);
        capture(e);
      } else {
        if (touchAiming) return; // a second touch or pen during a touch aim never takes over the gesture
        lastMouse.turn = ''; // the touch aim owns the line now, so the mouse cache no longer reprojects it
        touchAiming = true;
        touchPointerId = e.pointerId;
        aimFrom(e);
        capture(e);
      }
    } else if (isPlaying() && match.phase === 'slide' && (mode === 'two' || match.currentTeam === 'red')) {
      // mouse and touch hold the broom independently; the first finger or pen keeps it until it lifts
      if (e.pointerType === 'mouse') { mouseSweep = true; capture(e); }
      else if (sweepPointerId === null) { sweepPointerId = e.pointerId; capture(e); }
    }
  });
  canvas.addEventListener('pointerup', (e) => {
    if (e.pointerType !== 'mouse' && touchAiming && e.pointerId === touchPointerId) {
      touchAiming = false;
      touchPointerId = null;
      // a captured pointer can lift outside the canvas: that aborts the aim instead of throwing an unseen line
      if (humanTurn() && insideCanvas(e)) { aimFrom(e); deliver(); } // deliver from the lift point, not the last move
    }
    // only the pointer that holds the broom can let go of it
    if (e.pointerType === 'mouse') { mouseSweep = false; cancelMouseSweep(); }
    if (e.pointerId === sweepPointerId) sweepPointerId = null;
  });
  canvas.addEventListener('pointercancel', (e) => {
    if (e.pointerId === touchPointerId) { touchAiming = false; touchPointerId = null; }
    if (e.pointerType === 'mouse') { mouseSweep = false; cancelMouseSweep(); }
    if (e.pointerId === sweepPointerId) sweepPointerId = null;
  });
  window.addEventListener('pointerup', (e) => {
    if (e.pointerId === touchPointerId) {
      // Only reached if the canvas could not capture the pointer: same rule, a lift inside delivers, outside aborts.
      if (touchAiming && humanTurn() && insideCanvas(e)) { aimFrom(e); deliver(); }
      touchAiming = false;
      touchPointerId = null;
    }
    if (e.pointerType === 'mouse') { mouseSweep = false; cancelMouseSweep(); }
    if (e.pointerId === sweepPointerId) sweepPointerId = null;
  });
  // losing focus or hiding the tab puts a live match on the pause menu, so no shot is delivered unseen
  const leaveTable = () => {
    sweepHeld = false; spaceDown = false; mouseSweep = false; cancelMouseSweep(); sweepPointerId = null; keyFast = false; btnFast = false; fast = false; touchAiming = false; touchPointerId = null; sfx.sweep(false);
    if (isPlaying() && !demoHold && !viewingHouse) { paused = true; showOverlay('pause'); } // a held demo still or a house view is not a live match
  };
  window.addEventListener('blur', leaveTable);
  document.addEventListener('visibilitychange', () => { if (document.hidden) leaveTable(); });
  // keyboard
  window.addEventListener('keydown', (e) => {
    const tag = e.target && e.target.tagName;
    const onControl = tag === 'BUTTON' || tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA';
    if (e.ctrlKey || e.metaKey || e.altKey || e.key === 'F5') return; // leave browser shortcuts (refresh, tab switching) alone, repeats included
    // arrow keys may auto-repeat for fine tuning; every other key acts once per press
    if (e.repeat && e.code === 'KeyF') { if (isPlaying() && !demoHold) { keyFast = true; syncFast(); } return; } // a held F re-arms after an end card cleared it
    if (e.repeat && !e.code.startsWith('Arrow')) {
      // a held Enter or Space on a focused button would keep activating dialogs as focus moves between them
      if (onControl && (e.code === 'Enter' || e.code === 'NumpadEnter' || e.code === 'Space')) e.preventDefault();
      return;
    }
    if (viewingHouse && overlay === 'none') {
      // any key brings the end card back over the settled house
      viewingHouse = false;
      showOverlay('end');
      e.preventDefault();
      return;
    }
    if (touchAiming && e.code !== 'Escape' && e.code !== 'KeyM' && e.code !== 'KeyF') {
      // the finger aiming owns the shot; keys wait until it lifts, and Enter/Space must not activate a focused button natively
      if (e.code === 'Enter' || e.code === 'NumpadEnter' || e.code === 'Space') e.preventDefault();
      return;
    }
    switch (e.code) {
      case 'Space':
        if (onControl) break; // a focused button handles its own Space activation
        if (overlay === 'end' || overlay === 'final') {
          advanceOverlay();
          e.preventDefault();
        } else if (overlay === 'pause') {
          resumeFromPause(); // the AI gives the resumed player the same short beat before its delivery
          e.preventDefault();
        } else if (overlay === 'title') {
          // the focused title button already takes Space natively; this covers the case where focus has moved away
          e.preventDefault();
          $('#' + (lastMode === 'two' ? 'start-two' : 'start-ai')).click();
        } else {
          if (isPlaying() && !demoHold) { spaceDown = true; sweepHeld = true; } // held from the aim, the broom is already down at release; spaceDown survives an AI slide
          e.preventDefault();
        }
        break;
      // Shift gives finer steps: 1 cm of line (instead of 8 cm) and 0.005 of weight (instead of 0.02)
      case 'ArrowLeft': if (humanTurn()) { match.shot.x = round3(clamp(match.shot.x - (e.shiftKey ? 0.01 : 0.08), -1.6, 1.6)); lastMouse.keys = true; } break;
      case 'ArrowRight': if (humanTurn()) { match.shot.x = round3(clamp(match.shot.x + (e.shiftKey ? 0.01 : 0.08), -1.6, 1.6)); lastMouse.keys = true; } break;
      case 'ArrowUp': if (humanTurn()) { match.shot.weight = round3(clamp(match.shot.weight + (e.shiftKey ? 0.005 : 0.02), 0.05, 1)); lastMouse.keys = true; } break;
      case 'ArrowDown': if (humanTurn()) { match.shot.weight = round3(clamp(match.shot.weight - (e.shiftKey ? 0.005 : 0.02), 0.05, 1)); lastMouse.keys = true; } break;
      case 'KeyQ': if (humanTurn()) { match.shot.spin = -1; lastMouse.keys = true; } break;
      case 'KeyE': if (humanTurn()) { match.shot.spin = 1; lastMouse.keys = true; } break;
      case 'KeyG': if (humanTurn()) { guide = !guide; preview = null; previewKey = ''; } break; // humanTurn is true only in aim, never during the AI's beat
      case 'KeyF': if (isPlaying() && !demoHold) { keyFast = true; syncFast(); } break; // armed from the aim too, so holding F from the release fast-forwards the slide; a held demo still ignores it
      case 'KeyM': muted = !muted; sfx.resume(); applyMute(); break;
      case 'Escape':
        if (overlay === 'end' || overlay === 'final') { advanceOverlay(); e.preventDefault(); break; }
        if (overlay === 'none' && demoHold) { demoHold = false; break; } // a held demo still has no live match to pause: Esc lets it go like a click
        if (overlay === 'none' || overlay === 'pause') {
          paused = overlay === 'none';
          sweepHeld = false; spaceDown = false; mouseSweep = false; cancelMouseSweep(); sweepPointerId = null; keyFast = false; btnFast = false; fast = false;
          touchAiming = false; touchPointerId = null; sfx.sweep(false);
          if (paused) showOverlay('pause'); else resumeFromPause();
        }
        break;
      case 'Enter':
      case 'NumpadEnter':
        if (onControl) break; // a focused button handles its own Enter activation
        if (overlay === 'end' || overlay === 'final') { advanceOverlay(); e.preventDefault(); }
        else if (overlay === 'title') { e.preventDefault(); $('#' + (lastMode === 'two' ? 'start-two' : 'start-ai')).click(); }
        else if (overlay === 'pause') { resumeFromPause(); e.preventDefault(); }
        else if (humanTurn()) deliver();
        break;
    }
  });
  window.addEventListener('keyup', (e) => {
    switch (e.code) {
      case 'Space': spaceDown = false; sweepHeld = false; break;
      case 'KeyF': keyFast = false; syncFast(); break;
    }
  });
  // UI buttons
  document.querySelectorAll('.diff').forEach(btn => {
    btn.addEventListener('click', () => {
      difficulty = btn.dataset.difficulty;
      document.querySelectorAll('.diff').forEach(b => {
        const on = b === btn;
        b.classList.toggle('active', on);
        b.setAttribute('aria-pressed', on ? 'true' : 'false');
      });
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
  $('#final-again').addEventListener('click', () => { showTitle(); });
  $('#end-view').addEventListener('click', () => {
    if (!match || match.phase !== 'endOver' || overlay !== 'end') return;
    viewingHouse = true;
    showOverlay('none');
    updateHud();
  });
  $('#pause-resume').addEventListener('click', () => { sfx.resume(); resumeFromPause(); });
  $('#pause-mute').addEventListener('click', () => { muted = !muted; sfx.resume(); applyMute(); });
  $('#pause-menu').addEventListener('click', () => { showTitle(); });
  // on-screen touch buttons: curl direction and pause
  $('#touch-curl').addEventListener('click', (e) => {
    e.currentTarget.blur(); // neither a pointer press nor the keyboard leaves focus here, where Space would re-trigger it
    if (!humanTurn()) return;
    match.shot.spin = -match.shot.spin;
    previewKey = '';
    updateHud();
  });
  $('#touch-pause').addEventListener('click', (e) => {
    e.currentTarget.blur(); // same: Space after a keyboard press must sweep, not press Pause again
    if (overlay !== 'none') return;
    paused = true;
    sweepHeld = false; spaceDown = false; mouseSweep = false; cancelMouseSweep(); sweepPointerId = null; keyFast = false; btnFast = false; fast = false; touchAiming = false; touchPointerId = null;
    sfx.sweep(false);
    showOverlay('pause');
  });
  // hold the Fast button to play a slide at four times the speed, as the F key does
  const fastBtn = $('#touch-fast');
  if (fastBtn) {
    const stopFast = () => { btnFast = false; syncFast(); };
    const startFast = () => { if (isPlaying() && match.phase === 'slide') { btnFast = true; syncFast(); } };
    fastBtn.addEventListener('pointerdown', (e) => { startFast(); e.preventDefault(); });
    fastBtn.addEventListener('pointerup', stopFast);
    fastBtn.addEventListener('pointercancel', stopFast);
    fastBtn.addEventListener('pointerleave', stopFast);
    // keyboard users get the same hold-to-fast behaviour from Space or Enter on the button
    fastBtn.addEventListener('keydown', (e) => {
      if (e.code !== 'Space' && e.code !== 'Enter' && e.code !== 'NumpadEnter') return;
      e.preventDefault();
      if (!e.repeat) startFast();
    });
    fastBtn.addEventListener('keyup', (e) => {
      if (e.code === 'Space' || e.code === 'Enter' || e.code === 'NumpadEnter') { stopFast(); fastBtn.blur(); }
    });
    fastBtn.addEventListener('blur', stopFast);
  }
}
function update(dt) {
  if (!match) return;
  syncFast(); // a held F (or Fast button) arms the slide that starts while it is still down
  if (match.phase === 'aim') {
    if (mode === 'ai' && match.currentTeam === 'gold') {
      aiDelay += dt;
      preview = null;
      previewKey = '';
      // the search runs a small slice of candidates per frame (about 8 ms for four), so no single frame stalls on 100+ traces
      if (!aiPlan) aiPlan = { list: Match.aiCandidates(), i: 0, best: null, bestScore: -Infinity, refined: false };
      for (let n = 0; n < 4 && aiPlan.i < aiPlan.list.length; n++, aiPlan.i++) {
        const cand = aiPlan.list[aiPlan.i];
        const score = Match.aiScore(match, cand);
        if (score > aiPlan.bestScore) { aiPlan.bestScore = score; aiPlan.best = cand; }
      }
      if (aiPlan.i >= aiPlan.list.length && !aiPlan.refined) {
        // a second, finer pass around the best grid shot sharpens the line and the weight
        aiPlan.list = Match.aiRefine(aiPlan.best);
        aiPlan.i = 0;
        aiPlan.refined = true;
      }
      if (aiPlan.refined && aiPlan.i >= aiPlan.list.length && aiDelay > 0.8) {
        const shot = Match.finishAiShot(match, aiPlan.best);
        aiPlan = null;
        aiDelay = 0;
        match.shot = shot;
        match.deliver({ noVariance: true });
        accum = 0;
        trailClock = 0;
        trail = [{ x: match.shot.x, y: SHEET.releaseY }];
        sfx.resume();
        sfx.release();
      }
    } else {
      aiPlan = null; // the human's preview is traced once per frame in frame(), after the camera and the mouse have settled
    }
  } else if (match.phase === 'slide') {
    const stepTime = dt * (fast ? 4 : 1);
    accum = Math.min(accum + stepTime, PHYS.dt * (fast ? 32 : 8));
    const canSweep = mode === 'two' || match.currentTeam === 'red';
    const holdingSweep = (sweepHeld || spaceDown || mouseSweep || sweepPointerId !== null) && canSweep;
    let sweptThisFrame = false;
    let frameImpact = 0;
    while (accum >= PHYS.dt) {
      accum -= PHYS.dt;
      match.step(PHYS.dt, holdingSweep);
      if (match.sweeping) sweptThisFrame = true;
      if (match.stepImpact > frameImpact) frameImpact = match.stepImpact;
      if (match.phase !== 'slide') break;
    }
    // record trail
    if (match.stones.length) {
      const stone = match.stones.find(s => s.id === match.deliveredId);
      if (stone && stone.moving) {
        const now = performance.now();
        if (now - trailClock > 40) {
          trailClock = now;
          trail.push({ x: stone.x, y: stone.y });
          if (trail.length > 120) trail.shift();
        }
      }
    }
    // every solid contact of this frame is heard, with a short cooldown so a rattle does not buzz
    if (frameImpact > 0.6) {
      const nowMs = performance.now();
      if (nowMs - lastImpactPlayed > 110) {
        lastImpactPlayed = nowMs;
        sfx.hit(frameImpact);
      }
    }
    sfx.sweep(sweptThisFrame || match.sweeping); // holds the brush noise steady when a frame steps no substep
    if (match.phase !== 'slide') {
      // the slide is over: drop the leftover simulation time and the old brush trail
      accum = 0;
      trail = [];
      sfx.sweep(false);
      btnFast = false; syncFast(); sweepHeld = false; mouseSweep = false; cancelMouseSweep(); sweepPointerId = null; // keyFast stays: holding F carries into the next slide
    }
    if (match.phase === 'endOver') { updateEndCard(); showOverlay('end'); }
  }
}

function frame(now) {
  const dt = Math.min(0.05, (now - lastNow) / 1000 || 0);
  lastNow = now;
  if (match && !paused && overlay === 'none' && !demoHold) update(dt);
  if (match) {
    renderer.updateCamera(match, dt, fast ? 4 : 1);
    if (overlay === 'none' && !paused && !demoHold && humanTurn()) {
      if (!touchAiming && syncAimToMouse) syncAimToMouse(); // the trace follows the line the camera just reprojected
      computePreview(); // once per frame: after the camera moved and the mouse line was reprojected, or from the finger's line
    }
    renderer.drawAimMark = humanTurn() && !guide; // with the guide off, the release line is still marked
    renderer.draw({ match, time: now / 1000, preview, sweep: { active: match.sweeping, stamina: match.stamina }, trail });
    updateHud();
  }
  requestAnimationFrame(frame);
}

function applyDemo(name) {
  if (!match) return;
  clearTransient();
  match.ice = 0.972; // pin the ice so a demo query always poses the same scene
  match.rng = makeRng(20261230); // and reseed the match so nothing random is left over from the start
  switch (name) {
    case 'aim': {
      // Frostwick scored in end 2, so Halloway holds the hammer in end 3
      match.scores = { red: [0, 1], gold: [2, 0] };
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
      match.stones.forEach(s => { s.moving = false; s.live = true; s.spin = 0; }); // stones at rest carry no spin
      match.nextId = 105;
      match.shot = { x: -0.55, weight: 0.47, spin: 1 };
      match.message = 'End 3 · Frostwick to throw';
      computePreview();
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
      match.stones.forEach(s => { s.spin = 0; }); // the stones already at rest carry no spin
      match.nextId = 203;
      match.shot = { x: -0.3, weight: 0.5, spin: 1 };
      match.deliver({ noVariance: true });
      const stone = match.stones.find(t => t.id === 203);
      let sweeping = false;
      let posed = false;
      for (let i = 0; i < 2400 && match.phase === 'slide' && stone && stone.live; i++) {
        // sweep only the last few metres, as a real team does, so the broom and stamina are still up
        sweeping = stone.y > 21.2;
        match.step(PHYS.dt, sweeping);
        trail.push({ x: stone.x, y: stone.y });
        if (trail.length > 120) trail.shift();
        if (stone.y > 25.9) { posed = true; break; }
      }
      // the loop also ends early if the stone comes to rest; the pinned ice and seed make this pose reproducible
      // only the frozen pose is held as moving (so the glow stays up); a stone that really stopped stays stopped
      if (stone && posed) stone.moving = true;
      match.sweeping = posed && sweeping && match.stamina > 0; // only the held pose sweeps; a stone that really stopped is not
      if (stone) stone.sweeping = match.sweeping;
      match.message = 'End 2 · Frostwick sweeping a draw';
      demoHold = true; // hold the posed frame so the sweeping glow stays up for the capture
      break;
    }
    case 'final': {
      // one side scores in each end and the hammer follows the rule: Frostwick 5, Halloway 2
      match.scores = { red: [0, 1, 2, 2], gold: [2, 0, 0, 0] };
      match.hammer = 'gold';
      match.endNumber = 4;
      match.phase = 'complete';
      match.throwIndex = RULES.stonesPerTeam * 2; // a completed end: all sixteen stones delivered
      match.currentTeam = 'gold'; // Halloway, the hammer side, delivered the last stone
      match.deliveredId = null;
      match.stones = [
        createStone(201, 'red', 0.35, 28.15, 0, 0, 1), // 0.40 m from the button
        createStone(202, 'gold', 0.1, 27.75, 0, 0, -1), // 0.60 m
        createStone(203, 'red', -0.5, 28.6, 0, 0, 1), // 0.56 m: Frostwick's second counter
        createStone(204, 'gold', -1.0, 27.55, 0, 0, -1) // 1.27 m
      ];
      match.stones.forEach(s => { s.moving = false; s.live = true; s.spin = 0; });
      match.nextId = 205;
      match.winner = 'red';
      match.message = 'Frostwick wins 5–2';
      updateHud();
      updateFinalCard();
      showOverlay('final');
      break;
    }
    default: {
      showOverlay('title');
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
  // touch devices get a touch legend instead of the keyboard one, and follow a pointer change mid-session
  applyPointerHints();
  if (typeof window.matchMedia === 'function') {
    const coarseQuery = window.matchMedia('(pointer: coarse)');
    const onPointerChange = (e) => { coarsePointer = e.matches; applyPointerHints(); };
    if (coarseQuery.addEventListener) coarseQuery.addEventListener('change', onPointerChange);
    else if (coarseQuery.addListener) coarseQuery.addListener(onPointerChange);
  }
  startMatch('ai', difficulty, { boot: true });
  // a demo query poses one scene on load only; starting a match from the title is always a fresh match
  const demo = queryParams().get('demo');
  if (demo) applyDemo(demo); else showOverlay('title');
  // read-only handle the local smoke and verification scripts use
  window.__curling = {
    get match() { return match; }, get preview() { return preview; }, get overlay() { return overlay; }, get paused() { return paused; },
    get fast() { return fast; }, get keyFast() { return keyFast; }, get mouseSweep() { return mouseSweep; }, get renderer() { return renderer; },
  };
  requestAnimationFrame((t) => { lastNow = t; requestAnimationFrame(frame); });
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
