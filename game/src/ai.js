// ai.js — Halloway's house AI: it tries a spread of possible deliveries in a headless
// copy of the physics, scores the house each one would leave, and plays the best.
// Draws, guards, take-outs and last-stone taps all come out of the same search.

import {
  PHYS,
  SHEET,
  FAR_TEE,
  FAR_HOG,
  RELEASE_Y,
  DIFFICULTIES,
  weightForDistance,
  weightFromSpeed,
  speedFromWeight,
} from './config.js';
import { simulateShot, cloneStones } from './physics.js';
import { evaluateHouse, shotStone, inHouse, distanceToTee } from './sheet.js';
import { makeRng } from './rng.js';

const SIM_DT = 1 / 60;

/** How good is this house for `team`? Bigger is better. */
export function positionScore(stones, team, ctx = {}) {
  const opp = team === 'red' ? 'gold' : 'red';
  const progress = ctx.progress ?? 0.5; // 0 = first stone of the end, 1 = last
  const urgency = 0.5 + 0.95 * progress;
  const house = evaluateHouse(stones);
  let score = 0;
  if (house.team === team) score += house.points * urgency;
  else if (house.team === opp) score -= house.points * urgency;
  // quality of the lie: a stone on the button is worth far more than one on the 12-foot ring
  for (const s of stones) {
    if (!inHouse(s)) continue;
    const q = Math.max(0, 1 - distanceToTee(s.x, s.y) / SHEET.ring12);
    score += (s.team === team ? 1 : -1) * (0.55 * Math.pow(q, 1.15) + 0.04) * urgency;
  }
  const shot = shotStone(stones);
  if (shot) score += (shot.team === team ? 0.34 : -0.34) * (0.65 + 0.7 * progress);
  const mine = stones.filter((s) => s.team === team && inHouse(s)).length;
  const theirs = stones.filter((s) => s.team === opp && inHouse(s)).length;
  score += 0.1 * (mine - theirs);
  // a centre guard in front of the house is worth something while the end is young
  for (const s of stones) {
    if (s.team === team && s.y > FAR_HOG + 0.3 && s.y < FAR_TEE - SHEET.ring12 && Math.abs(s.x) < 0.75) {
      score += 0.14 * (1 - 0.8 * progress);
    }
  }
  // a stone sitting on the button is a lovely thing
  if (shot && shot.team === team) score += Math.max(0, 0.25 - distanceToTee(shot.x, shot.y)) * 0.6;
  return score;
}

function playOut(candidate, stones, ice) {
  const sim = simulateShot(
    { id: 'sim', team: candidate.team, x: 0, y: RELEASE_Y, angle: candidate.angle, speed: candidate.speed, spin: candidate.spin },
    stones,
    ice,
    { dt: SIM_DT },
  );
  const r = SHEET.stoneRadius;
  const delivered = sim.stones.find((s) => s.id === 'sim');
  const wasted = !delivered || delivered.out || delivered.maxY - r <= FAR_HOG;
  const live = sim.stones.filter((s) => !s.out && !(s.id === 'sim' && s.maxY - r <= FAR_HOG));
  return { live, delivered, wasted, events: sim.events };
}

/** One scoring pass over a grid of deliveries. */
function search(candidates, stones, ice, team, scoreFn) {
  let best = null;
  for (const c of candidates) {
    const out = playOut({ ...c, team }, stones, ice);
    const score = scoreFn(out);
    if (!best || score > best.score) best = { ...c, team, score, out };
  }
  return best;
}

function makeGrid(ice) {
  const angles = [];
  for (let deg = -6.5; deg <= 6.51; deg += 0.5) angles.push((deg * Math.PI) / 180);
  const drawDistances = [FAR_HOG + 1.0, 24.4, 25.6, 26.8, 27.8, 28.8];
  const speeds = drawDistances.map((d) => weightForDistance(d, ice.factor));
  speeds.push(8.3, 9.0, 9.7, 10.5);
  return { angles, speeds };
}

function candidatesFor(grid, spins = [1, -1]) {
  const out = [];
  for (const spin of spins) for (const angle of grid.angles) for (const speed of grid.speeds) out.push({ angle, speed, spin });
  return out;
}

export function chooseAiShot(match, team) {
  const ice = match.ice;
  const stones = cloneStones(match.stones.filter((s) => !s.out && !s.hogged));
  const rng = makeRng((match.rng.next() * 0xffffffff) >>> 0);
  const noise = DIFFICULTIES[match.difficulty] ?? DIFFICULTIES.club;

  const drawOff = !!match.inDrawOff || match.phase === 'drawOff';
  const progress = drawOff ? 1 : Math.min(1, match.throwIndex / 15);
  const grid = makeGrid(ice);

  let scoreFn;
  if (drawOff) {
    // In the draw-off the AI simply tries to sit closest to the button.
    scoreFn = (out) => {
      if (!out.delivered || out.wasted) return -100;
      return -distanceToTee(out.delivered.x, out.delivered.y);
    };
  } else {
    scoreFn = (out) => {
      let s = positionScore(out.live, team, { progress });
      if (out.wasted) s -= 0.45 * (0.6 + progress);
      return s;
    };
  }

  const spins = drawOff ? [rng.next() < 0.5 ? 1 : -1] : [1, -1];
  let best = search(candidatesFor(grid, spins), stones, ice, team, scoreFn);

  // refine around the best delivery
  const angleStep = (0.35 * Math.PI) / 180;
  const fine = [];
  for (let i = -2; i <= 2; i++) {
    for (let j = -2; j <= 2; j++) {
      fine.push({
        angle: best.angle + i * (angleStep / 2),
        speed: best.speed * (1 + j * 0.0125),
        spin: best.spin,
      });
    }
  }
  const refined = search(fine, stones, ice, team, scoreFn);
  if (refined.score >= best.score) best = refined;

  // the house AI is good, not perfect: a little human wobble on the release
  const angle = best.angle + rng.signed() * (noise.aiNoiseAngle * Math.PI) / 180;
  const speed = best.speed * (1 + rng.signed() * noise.aiNoiseSpeed);
  const delivered = best.out.delivered;
  const targetY = delivered ? delivered.y : FAR_TEE;
  const weightF = weightFromSpeed(speed);
  return {
    angle,
    speed,
    weightF,
    spin: best.spin,
    targetY,
    draw: weightF < 0.62 && !best.out.wasted,
    kind: weightF < 0.62 ? 'draw' : 'takeout',
    score: best.score,
  };
}
