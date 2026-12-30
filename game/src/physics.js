// Stone physics simulation
import { SHEET, PHYS } from './config.js';

// Helper clamp (in case not exported)
function _clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }

export function createStone(id, team, x, y, vx, vy, spin) {
  return {
    id, team, x, y, vx, vy, spin, rot: 0, moving: true, live: true, sweeping: false,
    // Existing stones already in play have cleared the hog line; a newly delivered stone has not.
    crossedHog: y - SHEET.stoneRadius > SHEET.farHog,
  };
}

function speed(vx, vy) { return Math.hypot(vx, vy); }

function retire(s) {
  s.live = false;
  s.moving = false;
  s.sweeping = false;
  s.vx = 0;
  s.vy = 0;
}

// The side lines are the boards: a stone whose outer edge reaches one has hit it and is out at once.
function isInPlay(s) {
  const r = SHEET.stoneRadius;
  return Math.abs(s.x) + r <= SHEET.halfWidth && s.y - r <= SHEET.farBack && s.y + r >= SHEET.boardsBottom;
}

function applyBounds(stones) {
  for (const s of stones) {
    if (s.live && !isInPlay(s)) retire(s);
  }
}

// The broom bites on any stone still moving faster than sweepSlowTo, and at full strength from sweepSlowFrom up.
export function sweepEffectAt(spd) {
  return _clamp((spd - PHYS.sweepSlowTo) / (PHYS.sweepSlowFrom - PHYS.sweepSlowTo), 0, 1);
}

// A 120 Hz step carries a fast takeout nearly 10 cm, enough for two stones to graze past each other between
// collision checks; the step is split so no stone moves more than 3 cm per check. Live play and traceShot share it.
export function stepWorld(stones, dt, ice, sweep) {
  let vmax = 0;
  for (const s of stones) if (s.live && s.moving) vmax = Math.max(vmax, speed(s.vx, s.vy));
  const sub = Math.max(1, Math.min(4, Math.ceil(vmax * dt / 0.03)));
  let impact = 0;
  for (let k = 0; k < sub; k++) impact = Math.max(impact, stepOnce(stones, dt / sub, ice, sweep));
  return impact;
}
function stepOnce(stones, dt, ice, sweep) {
  let maxImpact = 0;
  // advance each moving stone
  for (const s of stones) {
    if (!s.live || !s.moving) continue;
    const spd = speed(s.vx, s.vy);
    if (spd < PHYS.stopSpeed) { s.vx = s.vy = 0; s.spin = 0; s.moving = false; continue; } // at rest: no spin left to curl with
    // determine sweep effect if this stone is sweeping
    let sweepFactor = 1;
    if (s.sweeping && sweep > 0) {
      const eff = sweepEffectAt(spd);
      sweepFactor = 1 - (1 - PHYS.sweepDecelFactor) * eff * sweep;
    }
    const decel = PHYS.baseDecel * ice * sweepFactor;
    const axDecel = -decel * s.vx / spd;
    const ayDecel = -decel * s.vy / spd;
    // curl acceleration
    let curlFactor = 1;
    if (s.sweeping && sweep > 0) {
      const eff = sweepEffectAt(spd);
      curlFactor = 1 - (1 - PHYS.sweepCurlFactor) * eff * sweep;
    }
    const perpX = s.vy / spd; // right-hand perp when moving up (+y)
    const perpY = -s.vx / spd;
    const axCurl = perpX * s.spin * PHYS.curlAccel * ice * curlFactor;
    const ayCurl = perpY * s.spin * PHYS.curlAccel * ice * curlFactor;
    const ax = axDecel + axCurl;
    const ay = ayDecel + ayCurl;
    // integrate
    s.vx += ax * dt;
    s.vy += ay * dt;
    s.x += s.vx * dt;
    s.y += s.vy * dt;
    s.rot += s.spin * spd * dt * 6;
    if (!s.crossedHog && s.y - SHEET.stoneRadius > SHEET.farHog) s.crossedHog = true;
    // edge of the sheet: a stone whose outer edge reaches a side board, or that crosses the back line, is out
    if (!isInPlay(s)) retire(s);
  }
  // collisions between stones
  for (let i = 0; i < stones.length; i++) {
    const a = stones[i];
    if (!a.live) continue;
    for (let j = i + 1; j < stones.length; j++) {
      const b = stones[j];
      if (!b.live) continue;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const dist = Math.hypot(dx, dy);
      const minDist = 2 * SHEET.stoneRadius;
      if (dist < minDist) {
        // exactly coincident stones are pushed apart along x rather than skipped
        const nx = dist > 1e-9 ? dx / dist : 1;
        const ny = dist > 1e-9 ? dy / dist : 0;
        // always separate overlapping stones, even a pair that is already drifting apart
        const overlap = minDist - dist;
        a.x -= nx * overlap / 2;
        a.y -= ny * overlap / 2;
        b.x += nx * overlap / 2;
        b.y += ny * overlap / 2;
        // touching a stone already in play puts a stone in play as well, whichever way the pair is moving
        if (a.crossedHog) b.crossedHog = true;
        if (b.crossedHog) a.crossedHog = true;
        // relative velocity
        const rvx = b.vx - a.vx;
        const rvy = b.vy - a.vy;
        const relNorm = rvx * nx + rvy * ny;
        if (relNorm <= 0) { // approaching or resting in contact: an impulse and a little friction
          if (-relNorm > maxImpact) maxImpact = -relNorm;
          const e = PHYS.restitution;
          const jImpulse = -(1 + e) * relNorm / 2; // equal mass
          const impX = jImpulse * nx;
          const impY = jImpulse * ny;
          a.vx -= impX;
          a.vy -= impY;
          b.vx += impX;
          b.vy += impY;
          // tangential friction only on a real hit: two stones resting in contact would otherwise creep
          // along the contact, because the friction acts on their tiny residual velocities
          if (relNorm < -1e-4) {
            const tx = -ny;
            const ty = nx;
            const relTan = rvx * tx + rvy * ty;
            a.vx += relTan * PHYS.stoneFriction * tx / 2;
            a.vy += relTan * PHYS.stoneFriction * ty / 2;
            b.vx -= relTan * PHYS.stoneFriction * tx / 2;
            b.vy -= relTan * PHYS.stoneFriction * ty / 2;
          }
          // A sub-threshold impulse must not leave stale velocity on a resting stone.
          if (speed(a.vx, a.vy) >= PHYS.stopSpeed) a.moving = true; else { a.vx = 0; a.vy = 0; a.spin = 0; a.moving = false; }
          if (speed(b.vx, b.vy) >= PHYS.stopSpeed) b.moving = true; else { b.vx = 0; b.vy = 0; b.spin = 0; b.moving = false; }
        }
        // separation can push a stone over a board: retire it at once, not later in the step
        if (!isInPlay(a)) retire(a);
        if (!isInPlay(b)) retire(b);
        if (!a.live) break;
      }
    }
  }
  // separating a later pair can push a stone back into a pair already handled: repeat (bounded) until the
  // worst overlap left is under a tenth of a millimetre
  for (let pass = 0; pass < 8; pass++) {
    let worst = 0;
    for (let i = 0; i < stones.length; i++) {
      const a = stones[i];
      if (!a.live) continue;
      for (let j = i + 1; j < stones.length; j++) {
        const b = stones[j];
        if (!b.live) continue;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const dist = Math.hypot(dx, dy);
        const minDist = 2 * SHEET.stoneRadius;
        if (dist >= minDist) continue;
        const nx = dist > 1e-9 ? dx / dist : 1;
        const ny = dist > 1e-9 ? dy / dist : 0;
        const overlap = minDist - dist;
        if (overlap > worst) worst = overlap;
        a.x -= nx * overlap / 2;
        a.y -= ny * overlap / 2;
        b.x += nx * overlap / 2;
        b.y += ny * overlap / 2;
        if (a.crossedHog) b.crossedHog = true;
        if (b.crossedHog) a.crossedHog = true;
        if (!isInPlay(a)) retire(a);
        if (!isInPlay(b)) retire(b);
        if (!a.live) break;
      }
    }
    if (worst < 1e-4) break;
  }
  // separation can push a stone over a board even when it was not moving
  applyBounds(stones);
  return maxImpact;
}

export function removeDead(stones) {
  const removed = [];
  for (const s of stones) {
    if (!s.live) continue;
    if (s.moving) continue;
    const r = SHEET.stoneRadius;
    const outSide = Math.abs(s.x) + r > SHEET.halfWidth;
    // A delivered stone must completely cross the hog line; its trailing edge is y - r.
    // A stone that already crossed and was later knocked back behind the hog stays in play.
    const shortOfHog = !s.crossedHog && s.y - r <= SHEET.farHog;
    const outBack = s.y - r > SHEET.farBack;
    if (outSide || shortOfHog || outBack) {
      retire(s);
      removed.push(s);
    }
  }
  return removed;
}

export function traceShot(stones, shot, ice, opts = {}) {
  const maxSec = opts.maxSeconds || 22;
  const dt = PHYS.dt;
  let clones = stones.filter(s => s.live).map(s => ({
    ...s,
    sweeping: false,
    crossedHog: s.crossedHog ?? (s.y - SHEET.stoneRadius > SHEET.farHog),
  }));
  const stone = createStone('trace', opts.team || null, shot.x, SHEET.releaseY, 0, shot.speed, shot.spin);
  stone.sweeping = shot.sweep > 0;
  clones.push(stone);
  const path = [];
  let time = 0;
  let nextSample = 0;
  while (time < maxSec) {
    stepWorld(clones, dt, ice, shot.sweep);
    // like Match.step, stones are only retired once everything is at rest: a stone that stopped short still
    // blocks a sliding stone (and a touch sets crossedHog) until the delivery ends
    if (!clones.some(s => s.moving)) removeDead(clones);
    clones = clones.filter(s => s.live);
    time += dt;
    if (stone.live && time >= nextSample) {
      path.push({ x: stone.x, y: stone.y, t: time });
      nextSample += 0.1;
    }
    const moving = clones.some(s => s.moving);
    if (!moving) break;
  }
  // final sample (the exit point is kept even when the delivered stone was removed)
  const last = path[path.length - 1];
  if (!last || Math.hypot(last.x - stone.x, last.y - stone.y) > 1e-4) {
    path.push({ x: stone.x, y: stone.y, t: time });
  }
  const final = clones.filter(s => s.live).map(s => ({ id: s.id, team: s.team, x: s.x, y: s.y, live: true, crossedHog: s.crossedHog, moving: s.moving }));
  return { path, final };
}
