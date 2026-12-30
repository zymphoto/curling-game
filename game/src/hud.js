// hud.js — the club-house scoreboard, the weight dial, the broom gauge and the
// little sheet map, all living in DOM panels over the canvas.

import {
  TEAMS,
  SHEET,
  PHYS,
  WEIGHT_BANDS,
  speedFromWeight,
  nominalDistance,
  weightBandOf,
  FAR_HOG,
  FAR_TEE,
  FAR_BACK,
  BOARDS_TOP,
  BOARDS_BOTTOM,
} from './config.js';
import { PHASE } from './game.js';
import { evaluateHouse, shotStone, inHouse, distanceToTee } from './sheet.js';

const $ = (id) => document.getElementById(id);

function teamName(id) {
  return TEAMS.find((t) => t.id === id)?.name ?? '—';
}

export function createHud() {
  const els = {
    hud: $('hud'),
    endLabel: $('end-label'),
    iceChip: $('ice-chip'),
    iceNote: $('ice-note'),
    head: $('score-head'),
    rowRed: $('row-red'),
    rowGold: $('row-gold'),
    hammerName: $('hammer-name'),
    shotStone: $('shot-stone'),
    houseCount: $('house-count'),
    turnText: $('turn-text'),
    gauge: $('gauge'),
    gaugeFill: $('gauge-fill'),
    gaugeMark: $('gauge-mark'),
    gaugeScale: $('gauge-scale'),
    weightName: $('weight-name'),
    weightSub: $('weight-sub'),
    aimAngle: $('aim-angle'),
    curlDir: $('curl-dir'),
    staminaText: $('stamina-text'),
    staminaFill: $('stamina-fill'),
    staminaWrap: document.querySelector('.stamina'),
    minimap: $('minimap'),
    banner: $('banner'),
    hint: $('hint'),
    sweepPrompt: $('sweep-prompt'),
    toast: $('toast'),
  };
  const cache = {};
  const set = (key, el, text) => {
    if (cache[key] !== text) {
      cache[key] = text;
      el.textContent = text;
    }
  };
  const setClass = (key, el, cls) => {
    if (cache[key] !== cls) {
      cache[key] = cls;
      el.className = cls;
    }
  };
  const setHtml = (key, el, html) => {
    if (cache[key] !== html) {
      cache[key] = html;
      el.innerHTML = html;
    }
  };

  // gauge bands + ticks, built once
  for (const b of WEIGHT_BANDS) {
    const band = document.createElement('div');
    band.className = 'gauge-band';
    band.style.bottom = `${b.from * 100}%`;
    band.style.height = `${(b.to - b.from) * 100}%`;
    band.style.background = b.color;
    els.gauge.insertBefore(band, els.gaugeFill);
    const tick = document.createElement('div');
    tick.className = 'gauge-tick';
    tick.dataset.band = b.name;
    tick.style.bottom = `${((b.from + b.to) / 2) * 100}%`;
    tick.innerHTML = `<i></i>${b.name}`;
    els.gaugeScale.appendChild(tick);
  }

  const mm = els.minimap.getContext('2d');
  const toastState = { text: '', until: 0 };

  function buildScorecard(m) {
    const practice = m.mode === 'practice';
    const played = Math.max(m.scores.red.length, m.scores.gold.length);
    const cols = practice ? 0 : Math.max(m.ends, played);
    const sig = `${m.mode}|${m.ends}|${cols}|${played}`;
    if (cache.sig === sig) return;
    cache.sig = sig;

    let head = '<th></th>';
    for (let i = 1; i <= cols; i++) {
      const label = i > m.ends ? `E${i - m.ends}` : `${i}`;
      head += `<th>${label}</th>`;
    }
    head += '<th>T</th>';
    els.head.innerHTML = head;

    for (const [row, team] of [[els.rowRed, 'red'], [els.rowGold, 'gold']]) {
      const t = TEAMS.find((x) => x.id === team);
      let html = `<th><span class="dot dot-${team}"></span>${t.name}</th>`;
      if (practice) {
        html += `<td class="total" data-practice="${team}">0</td>`;
      } else {
        for (let i = 0; i < cols; i++) html += `<td data-col="${i}"></td>`;
        html += '<td class="total" data-total></td>';
      }
      row.innerHTML = html;
      row.dataset.team = team;
    }
    // the rows were rebuilt: forget what the cells used to hold so they fill in again
    for (const k of Object.keys(cache)) {
      if (/^(th-|c-|t-|p-|row-)/.test(k)) delete cache[k];
    }
  }

  function updateScorecard(m) {
    const practice = m.mode === 'practice';
    for (const [row, team] of [[els.rowRed, 'red'], [els.rowGold, 'gold']]) {
      if (practice) {
        const cell = row.querySelector(`[data-practice="${team}"]`);
        if (cell) set(`p-${team}`, cell, String(m.practiceCount));
      } else {
        const cols = row.querySelectorAll('td[data-col]');
        cols.forEach((td, i) => {
          const v = m.scores[team][i];
          set(`c-${team}-${i}`, td, v > 0 ? String(v) : '');
        });
        const total = row.querySelector('[data-total]');
        if (total) set(`t-${team}`, total, String(m.total(team)));
      }
      // hammer badge + whose turn
      const isHammer = m.hammer === team && !practice;
      const throwing = m.turn === team && [PHASE.AIM, PHASE.AI_THINKING, PHASE.SLIDE, PHASE.DRAW_OFF].includes(m.phase);
      const cls = `team-row${isHammer ? ' current' : ''}${throwing ? ' active-turn' : ''}`;
      setClass(`row-${team}`, row, cls);
      const th = row.querySelector('th');
      const html = `<span class="dot dot-${team}"></span>${teamName(team)}${isHammer ? '<span class="hammer-mark" title="Hammer">H</span>' : ''}`;
      setHtml(`th-${team}`, th, html);
    }
  }

  function drawMinimap(m, cam, now) {
    const W = 150;
    const H = 290;
    mm.clearRect(0, 0, W, H);
    const yMin = BOARDS_BOTTOM - 0.5;
    const yMax = BOARDS_TOP + 0.5;
    const pad = 12;
    const ky = (H - pad * 2) / (yMax - yMin);
    const kx = ky * 1.9;
    const cx = W / 2;
    const sy = (y) => H - pad - (y - yMin) * ky;
    const sx = (x) => cx + x * kx;

    // rink
    mm.fillStyle = 'rgba(150,200,235,0.22)';
    mm.fillRect(sx(-SHEET.halfWidth), sy(BOARDS_TOP), SHEET.halfWidth * 2 * kx, (BOARDS_TOP - BOARDS_BOTTOM) * ky);
    mm.strokeStyle = 'rgba(200,225,250,0.35)';
    mm.lineWidth = 1;
    mm.strokeRect(sx(-SHEET.halfWidth), sy(BOARDS_TOP), SHEET.halfWidth * 2 * kx, (BOARDS_TOP - BOARDS_BOTTOM) * ky);

    // hog lines
    mm.strokeStyle = 'rgba(220,90,80,0.75)';
    mm.lineWidth = 2;
    for (const y of [0, FAR_HOG]) {
      mm.beginPath();
      mm.moveTo(sx(-SHEET.halfWidth), sy(y));
      mm.lineTo(sx(SHEET.halfWidth), sy(y));
      mm.stroke();
    }
    // house
    const house = [
      [SHEET.ring12, 'rgba(60,120,220,0.55)'],
      [SHEET.ring8, 'rgba(240,248,255,0.55)'],
      [SHEET.ring4, 'rgba(215,70,65,0.7)'],
      [SHEET.button, 'rgba(255,255,255,0.9)'],
    ];
    for (const [r, c] of house) {
      mm.beginPath();
      mm.ellipse(sx(0), sy(FAR_TEE), r * kx, r * ky, 0, 0, Math.PI * 2);
      mm.fillStyle = c;
      mm.fill();
    }

    // camera viewport
    if (cam) {
      const half = 400 / cam.scale;
      const yTop = Math.min(yMax, cam.y + half);
      const yBot = Math.max(yMin, cam.y - half);
      mm.fillStyle = 'rgba(255,231,166,0.07)';
      mm.strokeStyle = 'rgba(255,231,166,0.65)';
      mm.lineWidth = 1;
      const ry = sy(yTop);
      const rh = sy(yBot) - ry;
      mm.fillRect(4, ry, W - 8, rh);
      mm.strokeRect(4, ry, W - 8, rh);
    }

    // stones
    if (m) {
      for (const s of m.stones) {
        if (s.out) continue;
        const t = TEAMS.find((x) => x.id === s.team);
        mm.beginPath();
        mm.arc(sx(s.x), sy(s.y), 4.2, 0, Math.PI * 2);
        mm.fillStyle = t.handle;
        mm.fill();
        mm.strokeStyle = 'rgba(0,0,0,0.55)';
        mm.lineWidth = 1;
        mm.stroke();
      }
      // guide / path
      const shot = m.shot;
      const guide = shot ? (shot.released ? shot.ghost ?? shot.predicted : shot.predicted) : null;
      if (guide?.points?.length > 1) {
        mm.beginPath();
        guide.points.forEach((p, i) => {
          const x = sx(p.x);
          const y = sy(p.y);
          if (i === 0) mm.moveTo(x, y);
          else mm.lineTo(x, y);
        });
        mm.strokeStyle = 'rgba(255,255,255,0.7)';
        mm.lineWidth = 1.2;
        mm.setLineDash([3, 3]);
        mm.stroke();
        mm.setLineDash([]);
      }
    }
  }

  return {
    show() {
      els.hud.classList.remove('hidden');
    },
    hide() {
      els.hud.classList.add('hidden');
    },
    toast(text, seconds = 1.8, now = performance.now() / 1000) {
      toastState.text = text;
      toastState.until = now + seconds;
      els.toast.textContent = text;
      els.toast.classList.remove('hidden');
    },
    update(view) {
      const { match: m, cam, now, time, pointer } = view;
      const practice = m.mode === 'practice';
      buildScorecard(m);
      updateScorecard(m);

      // --- end line ---
      let endLabel;
      if (practice) endLabel = 'PRACTICE DRAWS';
      else if (m.inDrawOff) endLabel = 'DRAW-OFF';
      else if (m.isExtraEnd()) endLabel = `EXTRA END ${m.endNumber - m.ends}`;
      else if (m.phase === PHASE.END_SUMMARY && m.endResult && !m.endResult.drawOff) endLabel = `END ${m.endResult.endNumber} COMPLETE`;
      else endLabel = `END ${Math.max(1, m.endNumber)} OF ${m.ends}`;
      set('endLabel', els.endLabel, endLabel);

      const word = m.iceLabel?.word ?? 'True';
      set('iceChip', els.iceChip, `ICE · ${word.toUpperCase()}`);
      setClass('iceChipCls', els.iceChip, `chip${word === 'Heavy' ? ' heavy' : word === 'Keen' ? ' keen' : ''}`);
      set('iceNote', els.iceNote, m.iceLabel?.note ?? '');

      // --- stats ---
      set('hammer', els.hammerName, practice ? '—' : teamName(m.hammer));
      const shot = shotStone(m.stones);
      if (shot) {
        set('shotStone', els.shotStone, `${teamName(shot.team)} · ${distanceToTee(shot.x, shot.y).toFixed(1)} m`);
      } else {
        set('shotStone', els.shotStone, '—');
      }
      const redIn = m.stones.filter((s) => s.team === 'red' && inHouse(s)).length;
      const goldIn = m.stones.filter((s) => s.team === 'gold' && inHouse(s)).length;
      set('houseCount', els.houseCount, `${redIn} – ${goldIn}`);

      // --- turn text ---
      const who = teamName(m.turn);
      let turn;
      if (m.inDrawOff) turn = `${who} · draw-off stone`;
      else if (m.phase === PHASE.AIM) turn = `${who} to throw${!practice && m.hammer === m.turn ? ' · hammer' : ''}`;
      else if (m.phase === PHASE.AI_THINKING) turn = `${who} is reading the ice…`;
      else if (m.phase === PHASE.SLIDE) turn = `${who} on the slide`;
      else if (m.phase === PHASE.END_SUMMARY) turn = 'End complete';
      else turn = 'Match complete';
      set('turn', els.turnText, turn);

      // --- weight dial ---
      const s = m.shot;
      const weightF = s?.weightF ?? 0.45;
      const band = weightBandOf(weightF);
      els.gaugeMark.style.bottom = `${weightF * 100}%`;
      els.gaugeFill.style.height = `${weightF * 100}%`;
      els.gaugeFill.style.background = `linear-gradient(180deg, ${band.color}, rgba(255,255,255,0.12))`;
      set('wName', els.weightName, band.name);
      if (cache.wNameColor !== band.color) {
        cache.wNameColor = band.color;
        els.weightName.style.color = band.color;
      }
      for (const tick of els.gaugeScale.children) {
        const active = tick.dataset.band === band.name;
        if (tick.classList.contains('active') !== active) tick.classList.toggle('active', active);
      }

      const nominal = speedFromWeight(weightF);
      if (s?.released) {
        const stone = m.stones.find((x) => x.id === s.stoneId);
        const v = stone ? Math.hypot(stone.vx, stone.vy) : 0;
        set('wSub', els.weightSub, `${v.toFixed(2)} m/s · ${Math.max(0, FAR_TEE - (stone?.y ?? FAR_TEE)).toFixed(1)} m to the tee`);
      } else {
        const dist = nominalDistance(nominal, m.ice?.factor ?? 1);
        set('wSub', els.weightSub, `${dist.toFixed(1)} m on this ice · ${nominal.toFixed(2)} m/s`);
      }

      const angle = s?.angle ?? 0;
      const deg = (angle * 180) / Math.PI;
      const angleText = Math.abs(deg) < 0.05 ? '0.0°' : deg < 0 ? `← ${Math.abs(deg).toFixed(1)}°` : `→ ${deg.toFixed(1)}°`;
      set('angle', els.aimAngle, angleText);
      set('curl', els.curlDir, (s?.spin ?? 1) > 0 ? 'Curls right →' : 'Curls left ←');

      const stamina = s?.sweepStamina ?? 1;
      const pctReal = Math.max(0, Math.min(1, stamina / PHYS.sweepStamina));
      els.staminaFill.style.width = `${(pctReal * 100).toFixed(1)}%`;
      set('stamTxt', els.staminaText, `${Math.round(pctReal * 100)}%`);
      const low = pctReal < 0.3 ? 'stamina low' : 'stamina';
      setClass('stamCls', els.staminaWrap, low);

      // --- banner ---
      let banner = '';
      if (m.inDrawOff && !s?.released) banner = 'Draw-off · closest to the button takes the hammer';
      else if (m.phase === PHASE.AI_THINKING) banner = `${who} is reading the ice…`;
      set('banner', els.banner, banner);
      els.banner.classList.toggle('hidden', !banner);

      // --- hint ---
      let hint = '';
      if (m.phase === PHASE.AIM) {
        hint = '<kbd>Mouse</kbd> aim &amp; weight · <kbd>A</kbd><kbd>D</kbd> line · <kbd>W</kbd><kbd>S</kbd> weight · <kbd>Q</kbd><kbd>E</kbd> curl · <kbd>Click</kbd> deliver · <kbd>G</kbd> guide';
      } else if (m.phase === PHASE.SLIDE && s && !s.isAI) {
        hint = '<kbd>Space</kbd> or hold the mouse button to sweep · <kbd>G</kbd> guide · <kbd>F</kbd> fast forward';
      } else if (m.phase === PHASE.SLIDE) {
        hint = 'Watch the line… · <kbd>F</kbd> fast forward';
      } else if (m.phase === PHASE.AI_THINKING) {
        hint = 'Halloway is choosing a shot';
      } else if (m.inDrawOff) {
        hint = '<kbd>Mouse</kbd> aim &amp; weight · <kbd>Click</kbd> deliver · hold <kbd>Space</kbd> to sweep';
      }
      setHtml('hint', els.hint, hint);
      els.hint.style.display = hint ? '' : 'none';

      // --- sweep prompt ---
      const showSweep = m.phase === PHASE.SLIDE && s && !s.isAI && !s.out && stamina > 0.05;
      els.sweepPrompt.classList.toggle('hidden', !showSweep);
      if (showSweep) {
        const wordEl = els.sweepPrompt.querySelector('.sweep-word');
        set('sweepWord', wordEl, s.sweeping ? 'Hard!' : 'Sweep!');
      }

      // --- toast ---
      if (toastState.text && now > toastState.until) {
        toastState.text = '';
        els.toast.classList.add('hidden');
      }

      drawMinimap(m, cam, now);
    },
  };
}
