// scenes.js — the DOM screens around the rink: the title and match setup, the
// end-of-end card, the final scorecard and the pause card.

import { GAME_MODES, DIFFICULTIES, TEAMS, FAR_TEE } from './config.js';

const $ = (id) => document.getElementById(id);

function nameOf(id) {
  return TEAMS.find((t) => t.id === id)?.name ?? '—';
}

function endTable(match) {
  const played = Math.max(match.scores.red.length, match.scores.gold.length);
  const cols = Math.max(match.ends, played);
  let head = '<tr><th></th>';
  for (let i = 1; i <= cols; i++) head += `<th>${i > match.ends ? `E${i - match.ends}` : i}</th>`;
  head += '<th>T</th></tr>';
  const row = (team, cls) => {
    let r = `<tr class="${cls}"><th><span class="dot dot-${team}"></span>${nameOf(team)}</th>`;
    for (let i = 0; i < cols; i++) {
      const v = match.scores[team][i];
      r += `<td>${v > 0 ? v : ''}</td>`;
    }
    r += `<td class="total">${match.total(team)}</td></tr>`;
    return r;
  };
  return `<table class="endcard"><thead>${head}</thead><tbody>${row('red', 'r')}${row('gold', 'g')}</tbody></table>`;
}

export function createScenes({ audio, onStart, onContinue, onRematch, onMenu, onResume }) {
  const titleEl = $('title');
  const modalEl = $('modal');
  const pauseEl = $('pause');
  const segMode = $('seg-mode');
  const segEnds = $('seg-ends');
  const segDiff = $('seg-diff');
  const startBtn = $('start-btn');

  const settings = { mode: 'ai', ends: 4, difficulty: 'club' };
  const buttons = { mode: [], ends: [], difficulty: [] };

  function makeSeg(container, kind, entries) {
    container.innerHTML = '';
    for (const [value, label] of entries) {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = label;
      b.dataset.value = String(value);
      b.addEventListener('click', () => {
        audio.unlock();
        audio.click();
        select(kind, value);
      });
      container.appendChild(b);
      buttons[kind].push(b);
    }
  }

  function select(kind, value) {
    settings[kind] = value;
    for (const b of buttons[kind]) {
      const on = b.dataset.value === String(value);
      b.classList.toggle('on', on);
    }
    if (kind === 'mode') {
      const practice = value === 'practice';
      for (const b of buttons.ends) b.disabled = practice;
    }
  }

  makeSeg(segMode, 'mode', Object.entries(GAME_MODES).map(([id, m]) => [id, m.label]));
  makeSeg(segEnds, 'ends', [[2, '2 ends'], [4, '4 ends'], [8, '8 ends']]);
  makeSeg(segDiff, 'difficulty', Object.entries(DIFFICULTIES).map(([id, d]) => [id, d.label]));
  select('mode', 'ai');
  select('ends', 4);
  select('difficulty', 'club');

  startBtn.addEventListener('click', () => {
    audio.unlock();
    audio.click();
    onStart({ ...settings });
  });

  function showModal(html) {
    modalEl.innerHTML = html;
    modalEl.classList.remove('hidden');
    const primary = modalEl.querySelector('button.primary');
    if (primary) primary.focus({ preventScroll: true });
  }

  function hideModal() {
    modalEl.classList.add('hidden');
    modalEl.innerHTML = '';
  }

  let modalAction = null;
  modalEl.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-action]');
    if (!btn) return;
    audio.click();
    const action = btn.dataset.action;
    if (action === 'continue') {
      hideModal();
      onContinue();
    } else if (action === 'rematch') {
      hideModal();
      onRematch();
    } else if (action === 'menu') {
      hideModal();
      onMenu();
    }
  });

  function drawOffCard(match) {
    const d = match.endResult;
    const cell = (team, info) => {
      const win = d.winner === team;
      const t = TEAMS.find((x) => x.id === team);
      const dist = info.distance === Infinity ? '—' : `${info.distance.toFixed(2)} m`;
      const note = info.out ? 'slid through the house' : info.hogged ? 'hogged — short of the line' : 'from the button';
      return `<div class="do-cell${win ? ' win' : ''}">
        <div class="who"><span class="dot dot-${team}"></span>${t.name}</div>
        <div class="dist">${dist}</div>
        <div class="note">${note}</div>
      </div>`;
    };
    const w = nameOf(d.winner);
    showModal(`<div class="card">
      <div class="card-kicker">Draw-off</div>
      <h2>${w} takes the hammer</h2>
      <p>Closest to the button throws last in the first end. A blank end keeps the hammer.</p>
      <div class="draw-off-grid">${cell('red', d.red)}${cell('gold', d.gold)}</div>
      <div class="actions"><button class="primary" data-action="continue">Start end 1</button></div>
    </div>`);
  }

  function endCard(match) {
    const r = match.endResult;
    const name = nameOf(r.team);
    const scored = r.points > 0;
    const title = scored ? `${name} scores ${r.points}` : 'Blank end';
    const hammerNote = r.hammerAfter === r.hammerBefore
      ? `${nameOf(r.hammerAfter)} keeps the hammer.`
      : `${nameOf(r.hammerAfter)} takes the hammer.`;
    const tied = match.total('red') === match.total('gold');
    const last = r.endNumber >= match.ends && !tied;
    showModal(`<div class="card">
      <div class="card-kicker">End ${r.endNumber}${r.endNumber > match.ends ? ' · extra' : ''}</div>
      <h2>${title}</h2>
      <p>${scored ? `With the house at the close of the end. ` : 'Nothing counting in the house. '}${hammerNote}</p>
      ${endTable(match)}
      <div class="actions"><button class="primary" data-action="continue">${last ? 'Final result' : 'Next end'}</button></div>
    </div>`);
  }

  function matchCard(match) {
    const r = match.matchResult;
    const w = nameOf(r.winner);
    const redWin = r.winner === 'red';
    showModal(`<div class="card">
      <div class="card-kicker">Match complete · ${r.ends} end${r.ends === 1 ? '' : 's'}</div>
      <h2>${w} takes the bonspiel</h2>
      <div class="score-big">
        <div class="side${redWin ? ' winner' : ''}"><div class="num">${r.red}</div><div class="name">Frostwick</div></div>
        <div class="dash">–</div>
        <div class="side${!redWin ? ' winner' : ''}"><div class="num">${r.gold}</div><div class="name">Halloway</div></div>
      </div>
      ${endTable(match)}
      <div class="actions">
        <button class="primary" data-action="rematch">Rematch</button>
        <button class="ghost" data-action="menu">Main menu</button>
      </div>
    </div>`);
  }

  return {
    settings,
    hideModal,
    isModalOpen() {
      return !modalEl.classList.contains('hidden');
    },
    modalHasAction() {
      return !!modalEl.querySelector('button[data-action]');
    },
    clickPrimary() {
      const btn = modalEl.querySelector('button[data-action]');
      if (btn) btn.click();
    },
    showTitle() {
      titleEl.classList.remove('hidden');
      modalEl.classList.add('hidden');
    },
    hideTitle() {
      titleEl.classList.add('hidden');
    },
    showEndSummary(match) {
      if (match.endResult?.drawOff) drawOffCard(match);
      else endCard(match);
    },
    showMatchOver(match) {
      matchCard(match);
    },
    showPause() {
      pauseEl.innerHTML = `<div class="card">
        <div class="card-kicker">Paused</div>
        <h2>The ice can wait</h2>
        <p>Your match is frozen exactly where you left it.</p>
        <div class="actions">
          <button class="primary" data-action="resume">Back to the rink</button>
          <button class="ghost" data-action="menu">Main menu</button>
        </div>
      </div>`;
      pauseEl.classList.remove('hidden');
    },
    hidePause() {
      pauseEl.classList.add('hidden');
      pauseEl.innerHTML = '';
    },
    isPaused() {
      return !pauseEl.classList.contains('hidden');
    },
  };
}
