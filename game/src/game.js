// game.js — the match: ends, turns, the hammer, the draw-off, delivery variance,
// the broom's stamina and the hand-over from one shot to the next.

import {
  PHYS,
  SHEET,
  TEAMS,
  FAR_TEE,
  FAR_HOG,
  FAR_BACK,
  RELEASE_Y,
  DIFFICULTIES,
  speedFromWeight,
  weightBandOf,
  nominalDistance,
} from './config.js';
import { makeRng } from './rng.js';
import { createStone, stepStones, traceStone, anyMoving, isHogged } from './physics.js';
import { evaluateHouse, shotStone, hammerAfterEnd, firstThrower, inHouse, distanceToTee } from './sheet.js';
import { chooseAiShot } from './ai.js';

export const PHASE = {
  DRAW_OFF: 'drawOff',
  AIM: 'aim',
  AI_THINKING: 'aiThinking',
  SLIDE: 'slide',
  END_SUMMARY: 'endSummary',
  MATCH_OVER: 'matchOver',
};

export const STONES_PER_END = 16;

export function iceReport(factor) {
  if (factor <= 0.972) return { word: 'Keen', note: 'the pebble is fast tonight — stones run far' };
  if (factor >= 1.028) return { word: 'Heavy', note: 'the ice is slow — stones die early' };
  return { word: 'True', note: 'honest ice — what you throw is what you get' };
}

export class Match {
  constructor(options = {}) {
    this.mode = options.mode ?? 'ai';
    this.ends = options.ends ?? 4;
    this.difficulty = options.difficulty ?? 'club';
    this.seed = options.seed ?? 20261230;
    this.rng = makeRng(this.seed);
    this.teams = Object.fromEntries(TEAMS.map((t) => [t.id, t]));
    this.teamOrder = ['red', 'gold'];

    this.scores = { red: [], gold: [] };
    this.hammer = 'red';
    this.endNumber = 0;
    this.stones = [];
    this.removed = [];
    this.trails = [];
    this.paths = {};
    this.events = []; // physics events for sound and particles, drained by the renderer
    this.stoneSeq = 0;
    this.throwIndex = 0;
    this.turn = 'red';
    this.phase = PHASE.DRAW_OFF;
    this.shot = null;
    this.lastShot = null;
    this.endResult = null;
    this.matchResult = null;
    this.drawOff = null;
    this.inDrawOff = false;
    this.aiTimer = 0;
    this.paused = false;
    this.ice = { factor: 1 };
    this.iceLabel = iceReport(1);
    this.practiceCount = 0;
    this.history = [];
    this.lastSpin = 1;
  }

  other(team) {
    return team === 'red' ? 'gold' : 'red';
  }

  isHuman(team) {
    if (this.mode === 'ai') return team === 'red';
    return true; // two players, or practice (only red throws)
  }

  get variance() {
    return DIFFICULTIES[this.difficulty]?.releaseVariance ?? PHYS.releaseVariance;
  }

  total(team) {
    return this.scores[team].reduce((a, b) => a + b, 0);
  }

  rollIce() {
    const f = this.rng.range(PHYS.iceFactorMin, PHYS.iceFactorMax);
    const rounded = Math.round(f * 1000) / 1000;
    this.ice = { factor: rounded };
    this.iceLabel = iceReport(rounded);
    return this.ice;
  }

  // ---------- flow ----------

  start() {
    this.scores = { red: [], gold: [] };
    this.endNumber = 0;
    this.throwIndex = 0;
    this.stones = [];
    this.removed = [];
    this.trails = [];
    this.paths = {};
    this.history = [];
    this.matchResult = null;
    this.practiceCount = 0;
    this.inDrawOff = false;
    if (this.mode === 'practice') {
      this.rollIce();
      this.turn = 'red';
      this.hammer = 'red';
      this.beginAim();
      return;
    }
    this.startDrawOff();
  }

  startDrawOff() {
    this.phase = PHASE.DRAW_OFF;
    this.inDrawOff = true;
    this.drawOff = { red: null, gold: null, winner: null, done: false };
    this.stones = [];
    this.removed = [];
    this.trails = [];
    this.paths = {};
    this.throwIndex = 0;
    this.turn = 'red';
    this.rollIce();
    this.nextThrow();
  }

  startEnd(n) {
    this.inDrawOff = false;
    this.endNumber = n;
    this.throwIndex = 0;
    this.stones = [];
    this.removed = [];
    this.trails = [];
    this.paths = {};
    this.endResult = null;
    this.lastShot = null;
    this.rollIce();
    this.turn = firstThrower(this.hammer);
    this.nextThrow();
  }

  nextThrow() {
    if (this.isHuman(this.turn)) {
      this.beginAim();
    } else {
      this.phase = PHASE.AI_THINKING;
      this.aiTimer = 0.85;
      this.shot = null;
    }
  }

  beginAim() {
    this.phase = PHASE.AIM;
    const spin = this.lastSpin;
    // a sensible starting read: a draw aimed to finish on the button
    const angle = -spin * 1.05 * (Math.PI / 180);
    this.shot = {
      team: this.turn,
      angle,
      weightF: 0.455,
      spin,
      isAI: false,
      sweeping: false,
      sweepLevel: 0,
      sweepStamina: PHYS.sweepStamina,
      t: 0,
      predicted: null,
    };
    this.refreshAimPreview();
  }

  /** Recompute the preview path for the current aim and weight (nominal ice, no broom). */
  refreshAimPreview() {
    if (!this.shot) return;
    const speed = speedFromWeight(this.shot.weightF);
    const probe = createStone({
      id: '__aim__',
      team: this.shot.team,
      x: 0,
      y: RELEASE_Y,
      vx: Math.sin(this.shot.angle) * speed,
      vy: Math.cos(this.shot.angle) * speed,
      spin: this.shot.spin,
    });
    const trace = traceStone(probe, this.stones, this.ice, { sweep: 0 });
    this.shot.predicted = trace;
    this.shot.predictedSpeed = speed;
    this.shot.predictedBand = weightBandOf(this.shot.weightF);
  }

  setAim({ angle, weightF, spin }) {
    if (!this.shot || this.phase !== PHASE.AIM) return;
    if (angle !== undefined) this.shot.angle = angle;
    if (weightF !== undefined) this.shot.weightF = Math.min(1, Math.max(0, weightF));
    if (spin !== undefined) this.shot.spin = spin >= 0 ? 1 : -1;
    this.lastSpin = this.shot.spin;
    this.refreshAimPreview();
  }

  nudgeAim({ dAngle, dWeight }) {
    if (!this.shot || this.phase !== PHASE.AIM) return;
    this.setAim({
      angle: this.shot.angle + (dAngle ?? 0),
      weightF: this.shot.weightF + (dWeight ?? 0),
    });
  }

  toggleSpin() {
    if (!this.shot || this.phase !== PHASE.AIM) return;
    this.setAim({ spin: -this.shot.spin });
  }

  setSweeping(on) {
    if (this.phase === PHASE.SLIDE && this.shot && !this.shot.isAI) {
      this.shot.sweeping = !!on && this.shot.sweepStamina > 0.02;
    }
  }

  /** Deliver the stone. For humans, speed is the gauge speed with a little hand wobble. */
  deliver(override) {
    const shot = { ...(this.shot ?? {}) };
    if (override) Object.assign(shot, override);
    const nominal = speedFromWeight(shot.weightF);
    const wobble = this.rng.signed() * this.variance;
    const speed = nominal * (1 + wobble);
    const stone = createStone({
      id: `s${++this.stoneSeq}`,
      team: shot.team,
      x: 0,
      y: RELEASE_Y,
      vx: Math.sin(shot.angle) * speed,
      vy: Math.cos(shot.angle) * speed,
      spin: shot.spin,
    });
    stone.throwIndex = this.throwIndex;
    stone.endNumber = this.endNumber;
    this.stones.push(stone);
    this.paths[stone.id] = [{ x: stone.x, y: stone.y, t: 0 }];

    // The ghost line is what the dialled weight should do on nominal ice with no broom:
    // the release wobble and the real ice stay hidden until the stone shows them.
    const probe = createStone({
      id: '__ghost__',
      team: stone.team,
      x: stone.x,
      y: stone.y,
      vx: Math.sin(shot.angle) * nominal,
      vy: Math.cos(shot.angle) * nominal,
      spin: shot.spin,
    });
    const predicted = traceStone(probe, this.stones, this.ice, { sweep: 0 });
    this.shot = {
      ...shot,
      stoneId: stone.id,
      nominalSpeed: nominal,
      speed,
      wobble,
      predicted,
      ghost: predicted,
      ghostAt: 0,
      sweepStamina: shot.sweepStamina ?? PHYS.sweepStamina,
      sweepLevel: 0,
      sweeping: false,
      t: 0,
      trailAcc: 0,
      pathAcc: 0,
      aiPlan: shot.aiPlan ?? null,
      released: true,
    };
    this.phase = PHASE.SLIDE;
    this.events.push({ type: 'release', stone, speed });
  }

  currentStone() {
    if (!this.shot?.stoneId) return null;
    return this.stones.find((s) => s.id === this.shot.stoneId) ?? null;
  }

  // ---------- per-step update ----------

  update(dt) {
    this.updateAmbient(dt);
    if (this.phase === PHASE.AI_THINKING) {
      this.aiTimer -= dt;
      if (this.aiTimer <= 0) this.aiDeliver();
      return;
    }
    if (this.phase !== PHASE.SLIDE || !this.shot) return;
    const shot = this.shot;
    const stone = this.currentStone();
    if (!stone) {
      this.finishSlide();
      return;
    }
    shot.t += dt;

    // --- the broom ---
    if (shot.isAI && shot.aiPlan) this.thinkAiSweep(dt);
    let target = shot.sweeping && shot.sweepStamina > 0 ? 1 : 0;
    if (target > shot.sweepLevel) shot.sweepLevel = Math.min(1, shot.sweepLevel + dt / PHYS.sweepRampUp);
    else shot.sweepLevel = Math.max(0, shot.sweepLevel - dt / PHYS.sweepRampDown);
    if (shot.sweepLevel > 0.02) {
      shot.sweepStamina = Math.max(0, shot.sweepStamina - dt * shot.sweepLevel);
      if (shot.sweepStamina <= 0) shot.sweeping = false;
    } else if (!shot.sweeping) {
      shot.sweepStamina = Math.min(PHYS.sweepStamina, shot.sweepStamina + dt * PHYS.sweepRecover);
    }

    // --- the ice ---
    const ev = stepStones(this.stones, dt, this.ice, (s) => (s.id === stone.id ? shot.sweepLevel : 0));
    for (const e of ev) {
      this.events.push(e);
      if (e.type === 'out' && e.stone === stone) shot.out = true;
    }

    // --- records for the renderer ---
    shot.pathAcc += dt;
    if (shot.pathAcc > 0.06) {
      shot.pathAcc = 0;
      (this.paths[stone.id] ??= []).push({ x: stone.x, y: stone.y, t: shot.t });
    }
    shot.trailAcc += dt;
    if (shot.sweepLevel > 0.12 && shot.trailAcc > 0.045) {
      shot.trailAcc = 0;
      this.addTrailPoint(stone, shot.sweepLevel);
    }
    if (shot.isAI && shot.t > shot.ghostAt + 0.12) {
      // the AI reads its own stone live so it knows when to chase it with the broom
      shot.ghostAt = shot.t;
      shot.ghost = traceStone(stone, this.stones, this.ice, { sweep: 0 });
    }
    if (!anyMoving(this.stones)) this.finishSlide();
  }

  /** Housekeeping that runs in every phase: old brush marks fade, departed stones clear. */
  updateAmbient(dt) {
    const now = performance_now();
    this.clock = (this.clock ?? 0) + dt;
    if (this.removed.length) this.removed = this.removed.filter((r) => now - r.at < 1.5);
    while (this.trails.length && this.trails[0].closed && now - this.trails[0].born > 26) this.trails.shift();
  }

  addTrailPoint(stone, strength) {
    let trail = this.trails[this.trails.length - 1];
    if (!trail || trail.team !== stone.team || trail.stoneId !== stone.id || trail.closed) {
      trail = { team: stone.team, stoneId: stone.id, points: [], born: performance_now(), closed: false };
      this.trails.push(trail);
    }
    const last = trail.points[trail.points.length - 1];
    if (!last || Math.hypot(last.x - stone.x, last.y - stone.y) > 0.05) {
      trail.points.push({ x: stone.x, y: stone.y, s: strength });
    }
  }

  thinkAiSweep(dt) {
    const shot = this.shot;
    const plan = shot.aiPlan;
    if (!plan || !plan.draw) return;
    shot.aiSweepCheck = (shot.aiSweepCheck ?? 0) - dt;
    if (shot.aiSweepCheck > 0) return;
    shot.aiSweepCheck = 0.14;
    const stone = this.currentStone();
    if (!stone || shot.sweepStamina < 0.08) {
      shot.sweeping = false;
      return;
    }
    const ghost = shot.ghost;
    if (!ghost) return;
    // If the release came out light, the house AI hurries its own stone home.
    const stopY = ghost.hit ? ghost.hit.y : ghost.stop.y;
    shot.sweeping = stopY < plan.targetY - 0.1 && !ghost.out;
  }

  aiDeliver() {
    const plan = chooseAiShot(this, this.turn);
    this.shot = {
      team: this.turn,
      angle: plan.angle,
      weightF: plan.weightF,
      spin: plan.spin,
      isAI: true,
      sweeping: false,
      sweepLevel: 0,
      sweepStamina: PHYS.sweepStamina,
      aiPlan: plan,
      t: 0,
    };
    this.deliver({});
  }

  // ---------- after the stones stop ----------

  finishSlide() {
    const shot = this.shot;
    const stone = this.currentStone();
    const delivered = stone;

    // Hog rule and back line: anything that did not finish in play leaves the sheet.
    const leaving = [];
    for (const s of this.stones) {
      if (s.out) {
        leaving.push({ stone: s, reason: 'out' });
      } else if (s.maxY - SHEET.stoneRadius <= FAR_HOG) {
        s.hogged = true;
        leaving.push({ stone: s, reason: 'hogged' });
      }
    }
    for (const l of leaving) {
      this.removed.push({ ...l, at: performance_now() });
      this.events.push({ type: l.reason, stone: l.stone });
    }
    if (leaving.length) this.stones = this.stones.filter((s) => !leaving.some((l) => l.stone === s));

    // close the brush trail
    const trail = this.trails[this.trails.length - 1];
    if (trail) trail.closed = true;

    const result = {
      team: shot.team,
      stoneId: delivered?.id ?? shot.stoneId,
      hogged: leaving.some((l) => l.stone === delivered && l.reason === 'hogged'),
      out: leaving.some((l) => l.stone === delivered && l.reason === 'out'),
      stop: delivered && this.stones.includes(delivered) ? { x: delivered.x, y: delivered.y } : null,
      weightBand: weightBandOf(shot.weightF),
      wobble: shot.wobble ?? 0,
      wasAI: shot.isAI,
    };
    this.lastShot = result;
    this.shot = null;

    if (this.inDrawOff) {
      this.resolveDrawOffThrow(result);
      return;
    }
    if (this.mode === 'practice') {
      this.practiceCount++;
      this.turn = 'red';
      this.beginAim();
      return;
    }

    this.throwIndex++;
    if (this.throwIndex >= STONES_PER_END) {
      this.scoreEnd();
      return;
    }
    this.turn = this.other(this.turn);
    this.nextThrow();
  }

  resolveDrawOffThrow(result) {
    const d = result.stop ? distanceToTee(result.stop.x, result.stop.y) : Infinity;
    this.drawOff[result.team] = { distance: d, stop: result.stop, hogged: result.hogged, out: result.out };
    if (result.team === 'red') {
      this.turn = 'gold';
      this.nextThrow();
      return;
    }
    // both thrown: closest to the button takes the hammer
    const r = this.drawOff.red.distance;
    const g = this.drawOff.gold.distance;
    this.drawOff.winner = g < r - 0.005 ? 'gold' : 'red';
    this.hammer = this.drawOff.winner;
    this.drawOff.done = true;
    this.phase = PHASE.END_SUMMARY;
    this.endResult = {
      drawOff: true,
      winner: this.drawOff.winner,
      red: this.drawOff.red,
      gold: this.drawOff.gold,
    };
  }

  scoreEnd() {
    const house = evaluateHouse(this.stones);
    this.scores.red.push(house.team === 'red' ? house.points : 0);
    this.scores.gold.push(house.team === 'gold' ? house.points : 0);
    const before = this.hammer;
    this.hammer = hammerAfterEnd(this.hammer, house.team, house.points);
    this.endResult = {
      endNumber: this.endNumber,
      team: house.team,
      points: house.points,
      house,
      hammerBefore: before,
      hammerAfter: this.hammer,
      totals: { red: this.total('red'), gold: this.total('gold') },
    };
    this.history.push(this.endResult);
    this.phase = PHASE.END_SUMMARY;
  }

  /** Called by the UI when the end summary is dismissed. */
  continueAfterEnd() {
    if (this.endResult?.drawOff) {
      this.startEnd(1);
      return;
    }
    const tied = this.total('red') === this.total('gold');
    if (this.endNumber >= this.ends && !tied) {
      this.matchResult = {
        winner: this.total('red') > this.total('gold') ? 'red' : 'gold',
        red: this.total('red'),
        gold: this.total('gold'),
        ends: this.endNumber,
      };
      this.phase = PHASE.MATCH_OVER;
      return;
    }
    this.startEnd(this.endNumber + 1);
  }

  // ---------- readouts for the HUD ----------

  /** What the house looks like right now, plus what the current stone would leave. */
  houseState() {
    return evaluateHouse(this.stones);
  }

  hammerTeam() {
    return this.hammer;
  }

  isExtraEnd() {
    return this.endNumber > this.ends;
  }

  /** How many ends the scoreboard should show as columns. */
  scoreColumns() {
    const played = Math.max(this.scores.red.length, this.scores.gold.length, 1);
    const extra = Math.max(0, played - this.ends);
    return { regulation: this.ends, extra };
  }
}

function performance_now() {
  return typeof performance !== 'undefined' ? performance.now() / 1000 : Date.now() / 1000;
}
