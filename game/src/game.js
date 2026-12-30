import { SHEET, PHYS, DIFFICULTY, RULES, TEAMS, speedFromWeight } from './config.js';
import { createStone, traceShot, stepWorld, removeDead } from './physics.js';

// simple mulberry32 rng
export function makeRng(seed) {
  return function() {
    let t = (seed += 0x6D2B79F5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function other(team) { return team === 'red' ? 'gold' : 'red'; }
function endLabel(n) { return n > RULES.ends ? `Extra end ${n - RULES.ends}` : `End ${n}`; }

export class Match {
  constructor({ seed, difficulty = 'provincial', mode = 'ai' } = {}) {
    // A valid numeric seed (including 0) must be reproducible.
    const resolvedSeed = Number.isFinite(seed) ? (seed >>> 0) : (Date.now() >>> 0);
    this.seed = resolvedSeed;
    this.rng = makeRng(resolvedSeed);
    this.difficulty = difficulty;
    this.mode = mode;
    this.scores = { red: [], gold: [] };
    this.endNumber = 1;
    this.hammer = null;
    this.phase = 'complete';
    this.stones = [];
    this.throwIndex = 0;
    this.ice = 1;
    this.stamina = 1;
    this.shot = { x: 0, weight: 0.46, spin: 1 };
    this.message = '';
    this.lastEnd = null;
    this.winner = null;
    this.sweeping = false;
    this.lastImpact = 0;
    this.nextId = 1;
  }

  start() {
    this.scores = { red: [], gold: [] };
    this.endNumber = 1;
    this.stones = [];
    this.stamina = 1;
    this.sweeping = false;
    this.winner = null;
    this.lastEnd = null;
    this.lastImpact = 0;
    this.nextId = 1;
    // the draw decides who has the hammer in the first end
    this.hammer = this.rng() < 0.5 ? 'red' : 'gold';
    this.beginEnd();
  }

  beginEnd() {
    this.ice = PHYS.iceMin + this.rng() * (PHYS.iceMax - PHYS.iceMin);
    this.stones = [];
    this.throwIndex = 0;
    this.stamina = 1;
    this.sweeping = false;
    this.lastImpact = 0;
    this.phase = 'aim';
    this.currentTeam = this.throwIndex % 2 === 0 ? other(this.hammer) : this.hammer;
    this.shot = { x: 0, weight: 0.46, spin: 1 };
    this.lastEnd = null;
    const teamName = TEAMS[this.currentTeam].name;
    this.message = this.endNumber === 1
      ? `End 1 · ${teamName} to throw · ${TEAMS[this.hammer].name} won the draw for hammer`
      : `${endLabel(this.endNumber)} · ${teamName} to throw`;
  }

  deliver() {
    if (this.phase !== 'aim') return;
    let x = Math.max(-(SHEET.halfWidth - 0.4), Math.min(SHEET.halfWidth - 0.4, this.shot.x));
    const err = (this.rng() - 0.5) * PHYS.releaseVariance;
    const speed = speedFromWeight(this.shot.weight);
    const stone = createStone(this.nextId++, this.currentTeam, x, SHEET.releaseY, 0, speed, this.shot.spin);
    // apply release error to speed (angle-free)
    stone.vy += err;
    this.stones.push(stone);
    this.phase = 'slide';
    this.sweeping = false;
    this.lastImpact = 0;
  }

  step(dt, sweepHeld) {
    if (this.phase !== 'slide') return;
    // Resolve sweep intent per fixed substep so stamina does not depend on frame grouping.
    if (sweepHeld) {
      if (this.stamina > 0) {
        this.sweeping = true;
        this.stamina = Math.max(0, this.stamina - dt / PHYS.sweepStamina);
      } else {
        // Holding an exhausted broom does not sweep and does not start recovering until released.
        this.sweeping = false;
      }
    } else {
      this.sweeping = false;
      this.stamina = Math.min(1, this.stamina + dt * PHYS.sweepRecover);
    }
    for (const s of this.stones) s.sweeping = false;
    const activeStone = this.stones.reduce((a, b) => (a === null || b.id > a.id ? b : a), null);
    if (activeStone) activeStone.sweeping = this.sweeping;
    const impact = stepWorld(this.stones, dt, this.ice, this.sweeping ? 1 : 0);
    if (impact > 0) this.lastImpact = Math.max(this.lastImpact, impact);
    const moving = this.stones.some(s => s.moving);
    if (!moving) {
      removeDead(this.stones);
      this.stones = this.stones.filter(s => s.live);
      this.throwIndex++;
      if (this.throwIndex >= RULES.stonesPerTeam * 2) {
        this.finishEnd();
      } else {
        this.currentTeam = this.throwIndex % 2 === 0 ? other(this.hammer) : this.hammer;
        this.phase = 'aim';
        this.stamina = 1;
        this.sweeping = false;
        this.lastImpact = 0;
        this.shot = { x: 0, weight: 0.46, spin: 1 };
        const teamName = TEAMS[this.currentTeam].name;
        this.message = `${endLabel(this.endNumber)} · ${teamName} to throw`;
      }
    }
  }

  finishEnd() {
    const res = this.scoreHouse();
    const team = res.team;
    const points = res.points;
    const blank = res.blank;
    // record scores
    if (team) {
      this.scores[team].push(points);
      this.scores[other(team)].push(0);
    } else {
      this.scores.red.push(0);
      this.scores.gold.push(0);
    }
    // hammer update
    if (team) this.hammer = other(team);
    this.lastEnd = { points, team, blank, endNumber: this.endNumber };
    this.phase = 'endOver';
    if (blank) {
      this.message = `${endLabel(this.endNumber)} · blank end, hammer holds`;
    } else {
      const teamName = TEAMS[team].name;
      this.message = `${endLabel(this.endNumber)} · ${teamName} scores ${points}`;
    }
  }

  nextEnd() {
    if (this.phase !== 'endOver') return;
    const extraUsed = Math.max(0, this.endNumber - RULES.ends);
    if (this.endNumber >= RULES.ends) {
      const totRed = this.total('red');
      const totGold = this.total('gold');
      if (totRed === totGold && extraUsed < RULES.maxExtraEnds) {
        this.endNumber++;
        this.beginEnd();
        return;
      }
      this.phase = 'complete';
      if (totRed > totGold) this.winner = 'red';
      else if (totGold > totRed) this.winner = 'gold';
      else this.winner = null;
      if (this.winner) {
        const winScore = Math.max(totRed, totGold);
        const loseScore = Math.min(totRed, totGold);
        this.message = `${TEAMS[this.winner].name} wins ${winScore}–${loseScore}`;
      } else {
        this.message = `Tied ${totRed}–${totGold} after ${this.endNumber} ends`;
      }
    } else {
      this.endNumber++;
      this.beginEnd();
    }
  }

  total(team) { return this.scores[team].reduce((a, b) => a + b, 0); }

  houseStones() {
    const far = SHEET.farTee;
    const maxDist = SHEET.ring12 + SHEET.stoneRadius;
    return this.stones.filter(s => s.live &&
      Math.hypot(s.x, s.y - far) <= maxDist)
      .sort((a, b) => {
        const da = Math.hypot(a.x, a.y - far);
        const db = Math.hypot(b.x, b.y - far);
        return da - db;
      });
  }

  scoreHouse() {
    const result = Match.evaluateStones(this.stones);
    return { team: result.team, points: result.points, blank: result.blank };
  }

  // Score any list of stones (used by both match scoring and the AI's look-ahead).
  static evaluateStones(stones) {
    const far = SHEET.farTee;
    const maxDist = SHEET.ring12 + SHEET.stoneRadius;
    const house = stones.filter(s => s.live &&
      Math.hypot(s.x, s.y - far) <= maxDist)
      .map(s => ({ ...s, dist: Math.hypot(s.x, s.y - far) }))
      .sort((a, b) => a.dist - b.dist);
    if (house.length === 0) return { team: null, points: 0, blank: true, dist: Infinity };
    let redBest = Infinity;
    let goldBest = Infinity;
    for (const s of house) {
      if (s.team === 'red') redBest = Math.min(redBest, s.dist);
      else goldBest = Math.min(goldBest, s.dist);
    }
    // A tie for closest is broken by the next closest stone (the measuring rule): that team is
    // shot, and scores its tied stone plus any stone closer than the opponent's next stone.
    if (Math.abs(redBest - goldBest) < 1e-4) {
      const tieDist = Math.min(redBest, goldBest);
      const rest = house.filter(s => s.dist > tieDist + 1e-4);
      if (rest.length === 0) return { team: null, points: 0, blank: true, dist: tieDist };
      const team = rest[0].team;
      const opp = team === 'red' ? 'gold' : 'red';
      let oppNext = Infinity;
      for (const s of rest) { if (s.team === opp) { oppNext = s.dist; break; } }
      let points = 1;
      for (const s of rest) {
        if (s.team === team && s.dist < oppNext - 1e-9) points++;
      }
      return { team, points, blank: false, dist: tieDist };
    }
    const team = redBest < goldBest ? 'red' : 'gold';
    const oppDist = team === 'red' ? goldBest : redBest;
    let points = 0;
    for (const s of house) {
      if (s.team === team && s.dist < oppDist - 1e-9) points++;
    }
    if (points === 0) return { team: null, points: 0, blank: true, dist: Math.min(redBest, goldBest) };
    return { team, points, blank: false, dist: team === 'red' ? redBest : goldBest };
  }

  // AI utilities
  static chooseAiShot(match) {
    const xs = [-1.4, -1.05, -0.7, -0.35, 0, 0.35, 0.7, 1.05, 1.4];
    const ws = [0.42, 0.48, 0.55, 0.70, 0.80, 0.88];
    const spins = [1, -1];
    const diff = DIFFICULTY[match.difficulty];
    let bestScore = -Infinity;
    let best = null;
    for (const x of xs) {
      for (const w of ws) {
        for (const spin of spins) {
          const shot = { x, spin, speed: speedFromWeight(w), sweep: 0 };
          const pred = traceShot(match.stones, shot, match.ice, { team: match.currentTeam });
          // evaluate against the same house rules as the match
          const far = SHEET.farTee;
          let score = 0;
          const finalStones = pred.final.map(s => ({ ...s, live: true }));
          const result = Match.evaluateStones(finalStones);
          const own = match.currentTeam;
          const opp = other(own);
          if (result.team === own) score += 2.2 + result.points * 1.4;
          else if (result.team === opp) score -= 2.2 + result.points * 1.4;
          for (const s of finalStones) {
            const d = Math.hypot(s.x, s.y - far);
            if (d > SHEET.ring12 + SHEET.stoneRadius) continue;
            const contrib = 0.25 + 0.5 / (0.5 + d);
            if (s.team === own) {
              score += contrib;
              if (s.id === 'trace') score += 0.35;
            } else {
              score -= contrib;
            }
          }
          // small penalty for leaving the delivered stone out of play
          if (!finalStones.some(s => s.id === 'trace')) score -= 0.6;
          if (score > bestScore) {
            bestScore = score;
            best = { x, weight: w, spin };
          }
        }
      }
    }
    // apply difficulty errors (angleError in degrees → metres approx)
    const angleErrMetres = diff.angleError * 0.49;
    best.x += (match.rng() - 0.5) * 2 * angleErrMetres;
    best.weight += (match.rng() - 0.5) * 2 * diff.weightError;
    // clamp
    best.x = Math.max(-1.5, Math.min(1.5, best.x));
    best.weight = Math.max(0.05, Math.min(1, best.weight));
    return best;
  }

  static aiTakeShot(match) {
    match.shot = Match.chooseAiShot(match);
    match.deliver();
  }
}
export function aiTakeShot(match) { Match.aiTakeShot(match); }
