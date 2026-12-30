// main.js — boots Aurora Bonspiel, runs the fixed-step loop and ties the match,
// the camera, the renderer, the HUD, the audio and the menus together.

import { Match, PHASE } from './game.js';
import { TEAMS, FAR_TEE, RELEASE_Y, weightBandOf, weightFromSpeed } from './config.js';
import { Renderer } from './render.js';
import { createCamera, setTarget, updateCamera, VIEWS, addShake, viewForMatch, STAGE } from './camera.js';
import { createHud } from './hud.js';
import { createScenes } from './scenes.js';
import { createAudio } from './audio.js';
import { attachInput } from './input.js';
import { createDemo, parseDemo, pointerFor } from './demo.js';
import { createStone, traceStone } from './physics.js';

const STEP = 1 / 120;
const AIM_RANGE = (6.5 * Math.PI) / 180; // full-width aim swing

/** The attract scene behind the title card: a house mid-end with a swept draw on it. */
function createIdleScene() {
  const stones = [
    ['i1', 'red', 0.3, 0.24],
    ['i2', 'gold', -0.72, -0.42],
    ['i3', 'red', 0.78, -0.62],
    ['i4', 'gold', 0.02, 0.98],
    ['i5', 'red', -0.78, -1.12],
    ['i6', 'gold', 1.25, -1.75],
    ['i7', 'red', 0.5, 2.3],
    ['i8', 'gold', -0.62, 2.72],
    ['i9', 'gold', 0.9, 1.9],
  ].map(([id, team, dx, dy], i) => {
    const s = createStone({ id, team, x: dx, y: FAR_TEE + dy, spin: i % 2 ? -1 : 1 });
    s.rotation = i * 0.9;
    return s;
  });
  const points = [];
  for (let i = 0; i <= 30; i++) {
    const t = i / 30;
    points.push({
      x: -1.05 + 1.35 * t - Math.sin(t * Math.PI) * 0.24,
      y: FAR_TEE - 4.1 + t * 4.34,
      s: 0.85,
    });
  }
  const trails = [{ team: 'red', stoneId: 'i1', born: performance.now() / 1000 + 1e5, closed: true, points }];
  // a come-around draw: it swings out left and curls back to sit behind the tee
  const angle = (-2.3 * Math.PI) / 180;
  const speed = 7.02;
  const probe = createStone({
    id: 'idle',
    team: 'red',
    x: 0,
    y: RELEASE_Y,
    vx: Math.sin(angle) * speed,
    vy: Math.cos(angle) * speed,
    spin: 1,
  });
  const predicted = traceStone(probe, stones, { factor: 1 }, { sweep: 0 });
  return {
    phase: 'idle',
    stones,
    trails,
    paths: {},
    removed: [],
    events: [],
    ice: { factor: 1 },
    shot: { team: 'red', angle, weightF: weightFromSpeed(speed), spin: 1, released: false, predicted },
  };
}

const canvas = document.getElementById('rink');
const stageEl = document.getElementById('stage');

const app = {
  state: 'title',
  match: null,
  idle: createIdleScene(),
  cam: createCamera(),
  renderer: new Renderer(canvas),
  hud: createHud(),
  audio: createAudio(),
  demo: null,
  settings: { mode: 'ai', ends: 4, difficulty: 'club' },
  pointer: { x: 640, y: 400, inside: false, insideRink: false, down: false },
  pointerMoved: false,
  time: 0,
  now: performance.now() / 1000,
  fast: false,
  showGuide: true,
  paused: false,
  acc: 0,
  last: 0,
  demoFrozen: false,
};

const scenes = createScenes({
  audio: app.audio,
  onStart: (settings) => startMatch(settings),
  onContinue: () => continueAfterSummary(),
  onRematch: () => startMatch(app.settings),
  onMenu: () => goMenu(),
  onResume: () => setPaused(false),
});

// ---------- layout ----------

function fitStage() {
  const k = Math.min(window.innerWidth / STAGE.w, window.innerHeight / STAGE.h);
  stageEl.style.transform = `translate(-50%, -50%) scale(${k})`;
  app.renderer.resize(window.devicePixelRatio || 1);
}
window.addEventListener('resize', fitStage);

// ---------- input ----------

const input = attachInput({
  canvas,
  handlers: {
    move(pointer) {
      Object.assign(app.pointer, { x: pointer.x, y: pointer.y, inside: pointer.inside, insideRink: pointer.insideRink });
      app.pointerMoved = true;
    },
    down(pointer) {
      app.audio.unlock();
      Object.assign(app.pointer, { down: true, x: pointer.x, y: pointer.y, insideRink: pointer.insideRink });
      if (app.demo || app.paused) return;
      const m = app.match;
      if (app.state === 'playing' && m && m.phase === PHASE.AIM && pointer.insideRink) {
        applyPointerAim(m);
        deliverHuman();
      }
    },
    up() {
      app.pointer.down = false;
    },
    wheel(deltaY, pointer) {
      if (app.demo || app.paused) return;
      const m = app.match;
      if (app.state !== 'playing' || !m || m.phase !== PHASE.AIM) return;
      app.pointerMoved = false;
      m.nudgeAim({ dWeight: -deltaY * 0.00035 });
    },
    key(code, e, down) {
      if (down) onKeyDown(code, e);
    },
  },
});

function onKeyDown(code, e) {
  const m = app.match;
  if (app.demo) return;

  if (code === 'KeyM') {
    const muted = app.audio.toggleMute();
    app.hud.toast(muted ? 'Sound off' : 'Sound on', 1.2, app.now);
    return;
  }
  if (code === 'KeyG' && app.state === 'playing') {
    app.showGuide = !app.showGuide;
    app.hud.toast(app.showGuide ? 'Guide line on' : 'Guide line off', 1.2, app.now);
    return;
  }

  if (app.state === 'title') {
    if (code === 'Enter' || code === 'Space') {
      app.audio.unlock();
      startMatch(scenes.settings);
    }
    return;
  }

  if (app.state === 'summary' || app.state === 'over') {
    if (code === 'Enter' || code === 'Space') {
      e?.preventDefault?.();
      scenes.clickPrimary();
    }
    return;
  }

  if (app.paused) {
    if (code === 'Escape') setPaused(false);
    return;
  }

  if (code === 'Escape') {
    setPaused(true);
    return;
  }
  if (!m) return;
  if (m.phase === PHASE.AIM) {
    if (code === 'KeyQ') {
      app.pointerMoved = false;
      m.setAim({ spin: -1 });
    } else if (code === 'KeyE') {
      app.pointerMoved = false;
      m.setAim({ spin: 1 });
    }
  }
  if (code === 'KeyF') {
    app.fast = !app.fast;
    app.hud.toast(app.fast ? 'Fast forward on' : 'Fast forward off', 1.2, app.now);
  }
}

// ---------- aim helpers ----------

function applyPointerAim(m) {
  const p = app.pointer;
  if (!p.insideRink || m.phase !== PHASE.AIM) return;
  const nx = Math.max(-1, Math.min(1, (p.x - 640) / 388));
  const angle = nx * AIM_RANGE;
  const weightF = Math.max(0, Math.min(1, (772 - p.y) / 720));
  m.setAim({ angle, weightF });
}

function applyAimControls(m, dt) {
  if (m.phase !== PHASE.AIM) return;
  if (app.pointerMoved && app.pointer.insideRink) {
    applyPointerAim(m);
    app.pointerMoved = false;
  }
  const keys = input.keys;
  let dA = 0;
  let dW = 0;
  if (keys.has('KeyA') || keys.has('ArrowLeft')) dA -= 1;
  if (keys.has('KeyD') || keys.has('ArrowRight')) dA += 1;
  if (keys.has('KeyW') || keys.has('ArrowUp')) dW += 1;
  if (keys.has('KeyS') || keys.has('ArrowDown')) dW -= 1;
  if (dA || dW) {
    const fine = keys.has('ShiftLeft') || keys.has('ShiftRight') ? 0.3 : 1;
    m.nudgeAim({
      dAngle: dA * ((3.2 * Math.PI) / 180) * dt * fine,
      dWeight: dW * 0.12 * dt * fine,
    });
  }
}

function deliverHuman() {
  const m = app.match;
  if (!m || m.phase !== PHASE.AIM) return;
  app.audio.unlock();
  m.deliver();
}

// ---------- match flow ----------

function startMatch(settings) {
  app.settings = { ...settings };
  app.match = new Match({
    mode: settings.mode,
    ends: settings.ends,
    difficulty: settings.difficulty,
    seed: (Math.floor(Math.random() * 0x7fffffff) ^ 0x51ed) >>> 0,
  });
  app.state = 'playing';
  app.paused = false;
  app.fast = false;
  app.acc = 0;
  app.pointerMoved = false;
  scenes.hideTitle();
  scenes.hideModal();
  scenes.hidePause();
  app.hud.show();
  app.match.start();
  setTarget(app.cam, VIEWS.aim, true);
  app.hud.toast(
    settings.mode === 'practice'
      ? 'Practice draws — no score, just the read'
      : `${app.match.iceLabel.word} ice tonight — ${app.match.iceLabel.note}`,
    3,
    app.now,
  );
}

function enterSummary() {
  const m = app.match;
  app.state = 'summary';
  app.audio.bell();
  scenes.showEndSummary(m);
}

function continueAfterSummary() {
  const m = app.match;
  if (!m) return;
  app.state = 'playing';
  m.continueAfterEnd();
  setTarget(app.cam, VIEWS.aim, true);
  if (m.phase === PHASE.MATCH_OVER) enterMatchOver();
}

function enterMatchOver() {
  app.state = 'over';
  app.audio.cheer();
  scenes.showMatchOver(app.match);
}

function goMenu() {
  app.match = null;
  app.state = 'title';
  app.paused = false;
  app.demo = null;
  app.hud.hide();
  scenes.hideModal();
  scenes.hidePause();
  scenes.showTitle();
  setTarget(app.cam, VIEWS.title, true);
}

function setPaused(paused) {
  if (app.state !== 'playing' && paused) return;
  app.paused = paused;
  if (paused) scenes.showPause();
  else scenes.hidePause();
}

// pause card buttons
document.getElementById('pause').addEventListener('click', (e) => {
  const btn = e.target.closest('button[data-action]');
  if (!btn) return;
  app.audio.click();
  if (btn.dataset.action === 'resume') setPaused(false);
  else if (btn.dataset.action === 'menu') goMenu();
});

// ---------- events from the physics ----------

function drainEvents(m) {
  const evs = m.events;
  if (!evs.length) return;
  const silent = !!app.demo;
  for (const e of evs) {
    if (e.type === 'stone') {
      app.renderer.spawnHit(e);
      if (!silent) {
        app.audio.stone(e.speed);
        addShake(app.cam, Math.min(9, e.speed * 2.2));
      }
    } else if (e.type === 'board') {
      app.renderer.spawnBoard(e);
      if (!silent) {
        app.audio.board(e.speed);
        addShake(app.cam, Math.min(4, e.speed));
      }
    } else if (e.type === 'release') {
      if (!silent) app.audio.release();
    } else if (e.type === 'out' || e.type === 'hogged') {
      if (!silent) {
        app.audio.out();
        app.hud.toast(
          e.type === 'hogged' ? 'Hogged — short of the far hog line' : 'Out of play — through the back line',
          2.2,
          app.now,
        );
      }
    }
  }
  evs.length = 0;
}

// ---------- the loop ----------

function tick(ts) {
  requestAnimationFrame(tick);
  const dt = Math.min(0.05, Math.max(0.001, (ts - app.last) / 1000 || 0.016));
  app.last = ts;
  app.now = performance.now() / 1000;
  app.time += dt;

  if (app.demo) {
    tickDemo(dt);
    return;
  }

  if (app.state === 'title') {
    setTarget(app.cam, VIEWS.title);
    updateCamera(app.cam, dt);
    renderAll();
    return;
  }

  const m = app.match;
  if (!m) return;

  if (app.state === 'playing' && !app.paused) {
    applyAimControls(m, dt);
    app.acc += dt * (app.fast ? 2.4 : 1);
    let steps = 0;
    while (app.acc >= STEP && steps++ < 16) {
      app.acc -= STEP;
      // the broom answers the player's hand
      if (m.phase === PHASE.SLIDE && m.shot && !m.shot.isAI) {
        const want = app.pointer.down || input.keys.has('Space');
        m.setSweeping(want);
      }
      m.update(STEP);
      drainEvents(m);
      if (m.phase !== PHASE.SLIDE && m.phase !== PHASE.AI_THINKING) break;
    }
    if (m.phase === PHASE.END_SUMMARY) enterSummary();
    else if (m.phase === PHASE.MATCH_OVER) enterMatchOver();

    // broom hiss follows the actual sweep level
    const shot = m.shot;
    if (m.phase === PHASE.SLIDE && shot && !shot.isAI) app.audio.sweep(shot.sweepLevel > 0.05, shot.sweepLevel);
    else app.audio.sweep(false);

    // ice spray while sweeping
    if (m.phase === PHASE.SLIDE && shot && shot.sweepLevel > 0.25) {
      const stone = m.currentStone();
      if (stone && !stone.out) {
        const v = Math.hypot(stone.vx, stone.vy) || 1;
        app.renderer.spawnFrost(stone.x, stone.y, stone.vx / v, stone.vy / v, shot.sweepLevel);
      }
    }
    app.renderer.updateParticles(dt);
  }

  if (app.state === 'playing' || app.state === 'summary' || app.state === 'over') {
    setTarget(app.cam, viewForMatch(m));
    updateCamera(app.cam, dt);
  }
  renderAll();
}

function tickDemo(dt) {
  const m = app.match;
  const demo = app.demo;
  if (!demo.state.done) {
    const t0 = performance.now();
    let guard = 0;
    while (!demo.state.done && performance.now() - t0 < 42 && guard++ < 4000) {
      const frozen = demo.step(m, 1 / 60);
      drainEvents(m);
      if (frozen) break;
    }
    if (demo.state.done) onDemoFrozen();
  } else if (!app.demoFrozen) {
    onDemoFrozen();
  }
  if (demo.pointer) Object.assign(app.pointer, demo.pointer);
  const view = viewForMatch(m);
  setTarget(app.cam, view, true);
  updateCamera(app.cam, dt);
  if (!demo.state.done) app.renderer.updateParticles(dt);
  renderAll();
}

function onDemoFrozen() {
  app.demoFrozen = true;
  const m = app.match;
  if (m.phase === PHASE.MATCH_OVER) {
    app.state = 'over';
    scenes.showMatchOver(m);
  } else if (m.phase === PHASE.END_SUMMARY) {
    app.state = 'summary';
    scenes.showEndSummary(m);
  }
  if (app.demo.pointer) Object.assign(app.pointer, app.demo.pointer);
  // settle the camera on the frozen moment
  setTarget(app.cam, viewForMatch(m), true);
  window.__curling.frozen = true;
}

function renderAll() {
  const isTitle = app.state === 'title';
  const m = isTitle ? app.idle : app.match;
  const view = {
    match: m,
    cam: app.cam,
    now: app.now,
    time: app.time,
    showGuide: isTitle ? true : app.showGuide,
    reticle: null,
  };
  if (!isTitle && m && m.phase === PHASE.AIM && app.match?.shot) {
    if (app.pointer.insideRink || app.demo) {
      const band = weightBandOf(app.match.shot.weightF ?? 0.45);
      view.reticle = { x: app.pointer.x, y: app.pointer.y, color: band.color, active: app.pointer.down };
    }
  }
  app.renderer.draw(view);
  if (!isTitle && app.match) {
    app.hud.update({ match: app.match, cam: app.cam, now: app.now, time: app.time, pointer: app.pointer });
  }
}

// ---------- boot ----------

window.__curling = {
  app,
  startMatch,
  frozen: false,
  deliver: () => deliverHuman(),
  aim(angle, weightF, spin) {
    if (app.match?.phase === PHASE.AIM) app.match.setAim({ angle, weightF, spin });
  },
};

fitStage();
app.last = performance.now();

const demoSpec = parseDemo();
if (demoSpec) {
  app.demo = createDemo(demoSpec);
  app.match = new Match({
    mode: demoSpec.mode,
    ends: demoSpec.ends,
    difficulty: demoSpec.difficulty,
    seed: demoSpec.seed,
  });
  app.state = 'playing';
  scenes.hideTitle();
  app.hud.show();
  app.match.start();
  app.cam = createCamera();
  setTarget(app.cam, VIEWS.aim, true);
} else {
  setTarget(app.cam, VIEWS.title, true);
}

requestAnimationFrame(tick);
