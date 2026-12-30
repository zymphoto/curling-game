// physics.js — how a stone slides, curls, answers the broom and collides.
// Pure functions with no DOM, so the same code runs the live match, the shot
// preview guide and the AI's headless what-if simulations.

import { PHYS, SHEET, FAR_HOG, FAR_BACK, BOARDS_TOP, BOARDS_BOTTOM } from './config.js';

const R = SHEET.stoneRadius;
const DIAMETER = R * 2;

export function createStone({ id, team, x = 0, y = 0, vx = 0, vy = 0, spin = 1 }) {
  return {
    id,
    team,
    x,
    y,
    vx,
    vy,
    spin, // +1 curls to the right of travel, -1 curls to the left
    rotation: 0,
    moving: Math.hypot(vx, vy) > 0,
    maxY: y,
    travelled: 0,
    out: false,
    hogged: false,
    sweptFor: 0,
    restTime: 0,
  };
}

export function cloneStone(s) {
  return { ...s };
}

export function cloneStones(stones) {
  return stones.map(cloneStone);
}

export function speedOf(s) {
  return Math.hypot(s.vx, s.vy);
}

// Curl bites harder as the stone slows down: a slow stone curls, a fast one runs straight.
export function curlFactor(v) {
  const raw = Math.pow(PHYS.curlSpeedRef / Math.max(v, PHYS.curlSpeedFloor), PHYS.curlSpeedExp);
  return Math.min(PHYS.curlMaxFactor, Math.max(PHYS.curlMinFactor, raw));
}

// Where a stone would come to rest sliding straight on ice with the given factor.
export function straightStopDistance(v, iceFactor) {
  return (v * v) / (2 * PHYS.baseDecel * iceFactor);
}

/**
 * Advance every stone by dt seconds.
 * env: { iceFactor } — the end's ice condition (1 = nominal).
 * sweepOf(stone): 0..1 how hard the broom is working on that stone right now.
 * Returns the events of this step (stone hits, board thuds, stones running out).
 */
export function stepStones(stones, dt, env, sweepOf) {
  const events = [];
  const ice = env?.iceFactor ?? env?.factor ?? 1;

  for (const s of stones) {
    if (s.out || !s.moving) continue;
    const v = Math.hypot(s.vx, s.vy);
    if (v < PHYS.stopSpeed) {
      s.vx = 0;
      s.vy = 0;
      s.moving = false;
      events.push({ type: 'stop', stone: s });
      continue;
    }
    const sweep = sweepOf ? Math.min(1, Math.max(0, sweepOf(s))) : 0;
    if (sweep > 0.01) s.sweptFor += sweep * dt;

    // The broom bites hardest on a slow stone: sweeping early carries a little, sweeping late carries a lot.
    const slowness = Math.min(1, Math.max(0, (PHYS.sweepSlowFrom - v) / (PHYS.sweepSlowFrom - PHYS.sweepSlowTo)));
    const sweepPower = sweep * (PHYS.sweepFastEffect + (1 - PHYS.sweepFastEffect) * slowness);
    const decel = PHYS.baseDecel * ice * (1 - sweepPower * (1 - PHYS.sweepDecelFactor));
    const ux = s.vx / v;
    const uy = s.vy / v;
    const curl = PHYS.curlAccel * s.spin * curlFactor(v) * (1 - sweepPower * (1 - PHYS.sweepCurlFactor));

    // friction straight back along the direction of travel + curl square to it
    // (right of travel for +spin is (uy, -ux))
    const ax = -decel * ux + curl * uy;
    const ay = -decel * uy - curl * ux;

    let nvx = s.vx + ax * dt;
    let nvy = s.vy + ay * dt;
    // never let friction push a stone backwards
    if (nvx * s.vx + nvy * s.vy < 0) {
      nvx = 0;
      nvy = 0;
    }
    s.vx = nvx;
    s.vy = nvy;
    s.x += s.vx * dt;
    s.y += s.vy * dt;
    s.travelled += Math.hypot(s.vx, s.vy) * dt;
    if (s.y > s.maxY) s.maxY = s.y;
    s.rotation += s.spin * (0.9 + v * PHYS.spinTurnRate) * dt;

    // side boards
    if (s.x > SHEET.halfWidth - R) {
      s.x = SHEET.halfWidth - R;
      if (s.vx > 0) {
        events.push({ type: 'board', stone: s, x: s.x, y: s.y, speed: Math.abs(s.vx) });
        s.vx = -s.vx * PHYS.boardRestitution;
      }
    } else if (s.x < -(SHEET.halfWidth - R)) {
      s.x = -(SHEET.halfWidth - R);
      if (s.vx < 0) {
        events.push({ type: 'board', stone: s, x: s.x, y: s.y, speed: Math.abs(s.vx) });
        s.vx = -s.vx * PHYS.boardRestitution;
      }
    }
    // top boards
    if (s.y > BOARDS_TOP - R) {
      s.y = BOARDS_TOP - R;
      if (s.vy > 0) {
        events.push({ type: 'board', stone: s, x: s.x, y: s.y, speed: Math.abs(s.vy) });
        s.vy = -s.vy * PHYS.topBoardRestitution;
      }
    }
    // near boards
    if (s.y < BOARDS_BOTTOM + R) {
      s.y = BOARDS_BOTTOM + R;
      if (s.vy < 0) s.vy = -s.vy * PHYS.boardRestitution;
    }
    // a stone that completely crosses the back line is out of play
    if (s.y - R > FAR_BACK) {
      s.out = true;
      s.moving = false;
      events.push({ type: 'out', stone: s, x: s.x, y: s.y, speed: Math.hypot(s.vx, s.vy) });
      continue;
    }
    if (Math.hypot(s.vx, s.vy) < PHYS.stopSpeed) {
      s.vx = 0;
      s.vy = 0;
      s.moving = false;
      events.push({ type: 'stop', stone: s });
    }
  }

  // stone-to-stone collisions
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 0; i < stones.length; i++) {
      const a = stones[i];
      if (a.out) continue;
      for (let j = i + 1; j < stones.length; j++) {
        const b = stones[j];
        if (b.out) continue;
        let dx = b.x - a.x;
        let dy = b.y - a.y;
        let dist = Math.hypot(dx, dy);
        if (dist >= DIAMETER) continue;
        if (dist < 1e-6) {
          dx = 1;
          dy = 0;
          dist = 1;
        }
        const nx = dx / dist;
        const ny = dy / dist;
        const overlap = DIAMETER - dist;
        a.x -= nx * overlap * 0.5;
        a.y -= ny * overlap * 0.5;
        b.x += nx * overlap * 0.5;
        b.y += ny * overlap * 0.5;
        const rvx = a.vx - b.vx;
        const rvy = a.vy - b.vy;
        const vn = rvx * nx + rvy * ny;
        if (vn <= 0) continue; // already separating
        const impulse = ((1 + PHYS.restitution) / 2) * vn;
        a.vx -= impulse * nx;
        a.vy -= impulse * ny;
        b.vx += impulse * nx;
        b.vy += impulse * ny;
        // a whisper of tangential drag where the two running bands meet
        const tx = -ny;
        const ty = nx;
        const vt = rvx * tx + rvy * ty;
        const drag = vt * 0.04;
        a.vx -= drag * tx;
        a.vy -= drag * ty;
        b.vx += drag * tx;
        b.vy += drag * ty;
        a.moving = Math.hypot(a.vx, a.vy) > PHYS.stopSpeed;
        b.moving = Math.hypot(b.vx, b.vy) > PHYS.stopSpeed;
        if (vn > PHYS.minImpactSpeed) {
          events.push({
            type: 'stone',
            a,
            b,
            x: (a.x + b.x) / 2,
            y: (a.y + b.y) / 2,
            speed: vn,
          });
        }
      }
    }
  }
  return events;
}

export function anyMoving(stones) {
  for (const s of stones) if (s.moving && !s.out) return true;
  return false;
}

/** Run the stones until every one is at rest (or maxTime runs out). Mutates stones. */
export function settleStones(stones, env, sweepOf, dt = 1 / 120, maxTime = 40) {
  const events = [];
  let t = 0;
  while (t < maxTime && anyMoving(stones)) {
    const ev = stepStones(stones, dt, env, sweepOf);
    for (const e of ev) events.push(e);
    t += dt;
  }
  for (const s of stones) {
    if (s.moving) {
      s.vx = 0;
      s.vy = 0;
      s.moving = false;
    }
  }
  return events;
}

/** A stone is hogged when it never completely crossed the far hog line. */
export function isHogged(s) {
  return !s.out && s.maxY - R <= FAR_HOG + 1e-9;
}

/**
 * Trace one stone from its current state until it stops, hits a stone or runs out,
 * ignoring collisions except to stop the path at the first contact.
 * Returns { points: [{x,y,t}], stop: {x,y}, hit: {stoneId,x,y,stone} | null, out, hogged, time }.
 */
export function traceStone(stone, obstacles, env, opts = {}) {
  const dt = opts.dt ?? 1 / 120;
  const maxTime = opts.maxTime ?? 30;
  const sweep = opts.sweep ?? 0;
  const s = cloneStone(stone);
  s.moving = true;
  const points = [{ x: s.x, y: s.y, t: 0 }];
  const sampleEvery = opts.sampleEvery ?? 0.05;
  let acc = 0;
  let t = 0;
  let hit = null;
  const live = obstacles ? obstacles.filter((o) => !o.out && o.id !== stone.id) : [];
  while (t < maxTime && s.moving) {
    const before = { x: s.x, y: s.y };
    const ev = stepStones([s], dt, env, sweep > 0 ? () => sweep : null);
    t += dt;
    acc += dt;
    for (const e of ev) {
      if (e.type === 'out') {
        // ran out past the back line
      }
    }
    // contact test against obstacles (segment from before to now)
    if (live.length) {
      for (const o of live) {
        const d = distancePointToSegment(o.x, o.y, before.x, before.y, s.x, s.y);
        if (d <= DIAMETER) {
          hit = { stoneId: o.id, stone: o, x: s.x, y: s.y };
          break;
        }
      }
    }
    if (acc >= sampleEvery || !s.moving || hit) {
      points.push({ x: s.x, y: s.y, t });
      acc = 0;
    }
    if (hit) break;
  }
  return {
    points,
    stop: { x: s.x, y: s.y },
    hit,
    out: s.out,
    hogged: !hit && !s.out && s.maxY - R <= FAR_HOG,
    time: t,
  };
}

function distancePointToSegment(px, py, ax, ay, bx, by) {
  const vx = bx - ax;
  const vy = by - ay;
  const len2 = vx * vx + vy * vy;
  let t = len2 > 0 ? ((px - ax) * vx + (py - ay) * vy) / len2 : 0;
  t = Math.max(0, Math.min(1, t));
  const cx = ax + vx * t;
  const cy = ay + vy * t;
  return Math.hypot(px - cx, py - cy);
}

/** Headless full-shot simulation used by the AI and by tests: clone, fire, settle. */
export function simulateShot(shot, stones, env, opts = {}) {
  const dt = opts.dt ?? 1 / 120;
  const sim = cloneStones(stones.filter((s) => !s.out));
  const stone = createStone({
    id: shot.id ?? 'sim',
    team: shot.team ?? 'red',
    x: shot.x,
    y: shot.y,
    vx: Math.sin(shot.angle) * shot.speed,
    vy: Math.cos(shot.angle) * shot.speed,
    spin: shot.spin,
  });
  sim.push(stone);
  const sweepSchedule = opts.sweep ?? null; // function(stone, t) -> 0..1
  let t = 0;
  const events = [];
  while (t < 45 && anyMoving(sim)) {
    const ev = stepStones(sim, dt, env, sweepSchedule ? (st) => sweepSchedule(st, t) : null);
    for (const e of ev) events.push({ ...e, t });
    t += dt;
  }
  for (const s of sim) {
    if (s.moving) {
      s.vx = 0;
      s.vy = 0;
      s.moving = false;
    }
  }
  return { stones: sim, events, time: t };
}
