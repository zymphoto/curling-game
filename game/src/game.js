import { SHEET, PHYS, DIFFICULTY, RULES, TEAMS, speedFromWeight } from './config.js';
import { createStone, traceShot, stepWorld, removeDead, sweepEffectAt } from './physics.js';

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
export function endLabel(n) { return n > RULES.ends ? `Extra end ${n - RULES.ends}` : `End ${n}`; }
// Closest-stone comparisons closer than this are a tie; one tolerance is used for every comparison.
const CLOSE_EPS = 1e-4;
// One degree of release angle shifts the draw by about 0.49 m at the far house (28.3 m * tan 1 degree).
const ANGLE_ERROR_M_PER_DEG = 0.49;
const TRACE_IN_HOUSE_BONUS = 0.35; // the AI's own delivered stone staying in the house is worth a little extra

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
    this.stepImpact = 0;
    this.nextId = 1;
    this.deliveredId = null;
  }

  start() {
    // a restarted seeded match replays the same draw
    this.rng = makeRng(this.seed);
    this.scores = { red: [], gold: [] };
    this.endNumber = 1;
    this.stones = [];
    this.stamina = 1;
    this.sweeping = false;
    this.winner = null;
    this.lastEnd = null;
    this.stepImpact = 0;
    this.nextId = 1;
    this.deliveredId = null;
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
    this.stepImpact = 0;
    this.deliveredId = null;
    this.phase = 'aim';
    this.currentTeam = this.throwIndex % 2 === 0 ? other(this.hammer) : this.hammer;
    this.shot = { x: 0, weight: 0.46, spin: 1 };
    this.lastEnd = null;
    const teamName = TEAMS[this.currentTeam].name;
    this.message = this.endNumber === 1
      ? `End 1 · ${teamName} to throw · ${TEAMS[this.hammer].name} won the draw for hammer`
      : `${endLabel(this.endNumber)} · ${teamName} to throw`;
  }

  deliver({ noVariance = false } = {}) {
    if (this.phase !== 'aim') return;
    // every input path already clamps the line to ±1.6 m, so the delivery uses the same limit
    const x = Math.max(-1.6, Math.min(1.6, this.shot.x));
    const speed = speedFromWeight(this.shot.weight);
    const stone = createStone(this.nextId++, this.currentTeam, x, SHEET.releaseY, 0, speed, this.shot.spin);
    // the AI's look-ahead is deterministic, so its delivery skips the human release error
    if (!noVariance) stone.vy += (this.rng() - 0.5) * PHYS.releaseVariance;
    this.stones.push(stone);
    this.deliveredId = stone.id;
    this.phase = 'slide';
    this.message = `${endLabel(this.endNumber)} · ${TEAMS[this.currentTeam].name} delivering`;
    this.sweeping = false;
    this.stepImpact = 0;
  }

  step(dt, sweepHeld) {
    if (this.phase !== 'slide') return;
    // The broom only ever belongs to the stone that was delivered this turn.
    const activeStone = this.stones.find(s => s.id === this.deliveredId) || null;
    const activeSpeed = activeStone && activeStone.live && activeStone.moving ? Math.hypot(activeStone.vx, activeStone.vy) : 0;
    // A broom only bites while the delivered stone is sliding through the speed band where sweeping helps.
    const effective = sweepEffectAt(activeSpeed) > 0;
    // Resolve sweep intent per fixed substep so stamina does not depend on frame grouping.
    if (sweepHeld && effective) {
      if (this.stamina > 0) {
        this.sweeping = true;
        this.stamina = Math.max(0, this.stamina - dt / PHYS.sweepStamina);
      } else {
        // Holding an exhausted broom does not sweep and does not start recovering until released.
        this.sweeping = false;
      }
    } else if (sweepHeld) {
      // Below the effective speed, or once the stone is gone: no sweep, and no recovery while held.
      this.sweeping = false;
    } else {
      this.sweeping = false;
      this.stamina = Math.min(1, this.stamina + dt * PHYS.sweepRecover);
    }
    for (const s of this.stones) s.sweeping = false;
    if (activeStone && this.sweeping) activeStone.sweeping = true;
    const impact = stepWorld(this.stones, dt, this.ice, this.sweeping ? 1 : 0);
    this.stepImpact = impact;
    const moving = this.stones.some(s => s.moving);
    if (!moving) {
      // why the delivered stone left play, read before removeDead drops it, so the banner can say so:
      // a stone that hit a side board or the back line was already retired at its exit point, so look it up by id
      const gone = this.stones.find(s => s.id === this.deliveredId);
      let retired = '';
      if (gone) {
        const r = SHEET.stoneRadius;
        if (Math.abs(gone.x) + r > SHEET.halfWidth) retired = 'out at the side';
        else if (!gone.crossedHog && gone.y - r <= SHEET.farHog) retired = 'short of the hog';
        else if (gone.y - r > SHEET.farBack) retired = 'through the back';
        else if (gone.y + r < SHEET.boardsBottom) retired = 'off the back board'; // knocked back off the delivery-end board
      }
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
        this.stepImpact = 0;
        this.deliveredId = null;
        this.shot = { x: 0, weight: 0.46, spin: 1 };
        const teamName = TEAMS[this.currentTeam].name;
        this.message = `${endLabel(this.endNumber)} · ${teamName} to throw` + (retired ? ` · ${TEAMS[other(this.currentTeam)].name}'s stone ${retired}` : '');
      }
    }
  }

  finishEnd() {
    const res = this.scoreHouse();
    const team = res.team;
    const points = res.points;
    const blank = res.blank;
    this.sweeping = false; // the end can finish while the last stone was still being swept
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
    // Opposing stones equally close to the button cannot be measured apart: the end is blank.
    // one measurement tolerance for both comparisons: stones closer than this cannot be told apart
    if (Math.abs(redBest - goldBest) < CLOSE_EPS) {
      return { team: null, points: 0, blank: true, dist: Math.min(redBest, goldBest) };
    }
    const team = redBest < goldBest ? 'red' : 'gold';
    const oppDist = team === 'red' ? goldBest : redBest;
    let points = 0;
    for (const s of house) {
      if (s.team === team && s.dist < oppDist - CLOSE_EPS) points++;
    }
    if (points === 0) return { team: null, points: 0, blank: true, dist: Math.min(redBest, goldBest) };
    return { team, points, blank: false, dist: team === 'red' ? redBest : goldBest };
  }

  // AI utilities
  static aiCandidates() {
    // seven lines, eight weights (guards through big takeouts), both curls
    const xs = [-1.2, -0.8, -0.4, 0, 0.4, 0.8, 1.2];
    const ws = [0.28, 0.34, 0.42, 0.48, 0.55, 0.70, 0.80, 0.88];
    const out = [];
    for (const x of xs) {
      for (const w of ws) {
        for (const spin of [1, -1]) out.push({ x, weight: w, spin });
      }
    }
    return out;
  }

  // Score one candidate shot by tracing it and reading the house it leaves.
  // The AI cannot sweep, so every candidate is scored on the same unswept trace the aim guide shows.
  static aiScore(match, cand) {
    const shot = { x: cand.x, spin: cand.spin, speed: speedFromWeight(cand.weight), sweep: 0 };
    const pred = traceShot(match.stones, shot, match.ice, { team: match.currentTeam });
    // evaluate against the same house rules as the match
    const far = SHEET.farTee;
    let score = 0;
    const finalStones = pred.final; // traceShot returns live stones with their full state
    const result = Match.evaluateStones(finalStones);
    const own = match.currentTeam;
    const opp = other(own);
    // the sixteenth delivery of a regulation end is scored at once, so position has no future value: only the
    // points this stone settles and who holds the hammer next end count
    if (match.throwIndex === RULES.stonesPerTeam * 2 - 1 && match.endNumber < RULES.ends) {
      const gained = result.team === own ? result.points : 0;
      const conceded = result.team === opp ? result.points : 0;
      const keepsHammer = result.team !== own; // a blank end or an opponent's score leaves us the hammer
      return (gained - conceded) * 4 + (keepsHammer ? 1.2 : -1.2);
    }
    if (result.team === own) score += 2.2 + result.points * 1.4;
    else if (result.team === opp) score -= 2.2 + result.points * 1.4;
    for (const s of finalStones) {
      const d = Math.hypot(s.x, s.y - far);
      if (d > SHEET.ring12 + SHEET.stoneRadius) continue;
      const contrib = 0.25 + 0.5 / (0.5 + d);
      if (s.team === own) {
        score += contrib;
        if (s.id === 'trace') score += TRACE_IN_HOUSE_BONUS;
      } else {
        score -= contrib;
      }
    }
    // a front guard between the hog line and the house (not a stone already in the rings) is worth a little
    for (const s of finalStones) {
      if (s.y > SHEET.farHog && s.y < far - 0.2 && Math.hypot(s.x, s.y - far) > SHEET.ring12 + SHEET.stoneRadius) {
        score += s.team === own ? 0.16 : -0.1;
      }
    }
    // small penalty for leaving the delivered stone out of play
    if (!finalStones.some(s => s.id === 'trace')) score -= 0.6;
    // on the very last delivery of the match, the result of the match outweighs any extra points
    if (match.throwIndex === RULES.stonesPerTeam * 2 - 1 && match.endNumber >= RULES.ends) {
      // totals before this throw plus the points this one stone awards; the end's points go to a single side,
      // so a level game is won by whichever side this stone leaves closer
      const beforeOwn = match.total(own);
      const beforeOpp = match.total(opp);
      const ownGain = result.team === own ? result.points : 0;
      const oppGain = result.team === opp ? result.points : 0;
      const ownFinal = beforeOwn + ownGain;
      const oppFinal = beforeOpp + oppGain;
      const extraLeft = match.endNumber < RULES.ends + RULES.maxExtraEnds; // another extra end can still be played
      if (ownFinal > oppFinal) score += 30;
      else if (ownFinal === oppFinal) score += extraLeft ? 6 : 0; // level with an extra end left is not a loss
      else score -= 30;
    }
    return score;
  }

  // Turn the best candidate into the shot the AI actually delivers, with the difficulty's error.
  static finishAiShot(match, best) {
    if (!best) return { x: 0, weight: 0.55, spin: 1 };
    const diff = DIFFICULTY[match.difficulty];
    const shot = { x: best.x, weight: best.weight, spin: best.spin };
    // apply difficulty errors (angleError in degrees, converted to metres at the house)
    const angleErrMetres = diff.angleError * ANGLE_ERROR_M_PER_DEG;
    shot.x += (match.rng() - 0.5) * 2 * angleErrMetres;
    shot.weight += (match.rng() - 0.5) * 2 * diff.weightError;
    shot.x = Math.max(-1.6, Math.min(1.6, shot.x));
    shot.weight = Math.max(0.28, Math.min(0.88, shot.weight)); // stay inside the band the AI actually evaluated
    return shot;
  }

  // A finer second pass around the best grid shot: five lines and three weights at its own curl.
  static aiRefine(best) {
    if (!best) return [];
    const out = [];
    for (const dx of [-0.2, -0.1, 0, 0.1, 0.2]) {
      for (const dw of [-0.03, 0, 0.03]) {
        out.push({
          x: Math.max(-1.6, Math.min(1.6, best.x + dx)),
          weight: Math.max(0.28, Math.min(0.88, best.weight + dw)),
          spin: best.spin,
        });
      }
    }
    return out;
  }
}
