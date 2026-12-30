// sheet.js — the curling house and the sport's scoring rules: rings, shot stone,
// counting an end, and who throws last (the hammer) in the next one.

import { SHEET, FAR_TEE, FAR_HOG, FAR_BACK } from './config.js';

export function distanceToTee(x, y, teeY = FAR_TEE) {
  return Math.hypot(x, y - teeY);
}

export function inHouse(stone, teeY = FAR_TEE) {
  return !stone.out && distanceToTee(stone.x, stone.y, teeY) <= SHEET.ring12;
}

export function ringName(x, y, teeY = FAR_TEE) {
  const d = distanceToTee(x, y, teeY);
  if (d <= SHEET.button) return 'button';
  if (d <= SHEET.ring4) return '4-foot';
  if (d <= SHEET.ring8) return '8-foot';
  if (d <= SHEET.ring12) return '12-foot';
  return 'out';
}

export function stonesInPlay(stones) {
  return stones.filter((s) => !s.out && !s.hogged);
}

export function stonesInHouse(stones) {
  return stonesInPlay(stones).filter((s) => inHouse(s));
}

/** The stone nearest the button among those in the house: the shot stone. */
export function shotStone(stones) {
  let best = null;
  let bestD = Infinity;
  for (const s of stonesInPlay(stones)) {
    const d = distanceToTee(s.x, s.y);
    if (d <= SHEET.ring12 && d < bestD) {
      bestD = d;
      best = s;
    }
  }
  return best;
}

/**
 * Count the house the way a curling scoreboard does: the team with the stone
 * nearest the button scores one for that stone plus one for every further stone
 * of its own that lies closer than the opponent's nearest stone.
 */
export function evaluateHouse(stones) {
  const red = stonesInHouse(stones)
    .filter((s) => s.team === 'red')
    .sort((a, b) => distanceToTee(a.x, a.y) - distanceToTee(b.x, b.y));
  const gold = stonesInHouse(stones)
    .filter((s) => s.team === 'gold')
    .sort((a, b) => distanceToTee(a.x, a.y) - distanceToTee(b.x, b.y));
  const nearestRed = red.length ? distanceToTee(red[0].x, red[0].y) : Infinity;
  const nearestGold = gold.length ? distanceToTee(gold[0].x, gold[0].y) : Infinity;
  if (nearestRed === Infinity && nearestGold === Infinity) {
    return { team: null, points: 0, red, gold, nearestRed, nearestGold };
  }
  if (nearestRed <= nearestGold) {
    const points = red.filter((s) => distanceToTee(s.x, s.y) < nearestGold).length;
    return { team: 'red', points, red, gold, nearestRed, nearestGold };
  }
  const points = gold.filter((s) => distanceToTee(s.x, s.y) < nearestRed).length;
  return { team: 'gold', points, red, gold, nearestRed, nearestGold };
}

/** Hammer rule: the team that scored gives up the hammer; a blank end keeps it. */
export function hammerAfterEnd(hammer, scoredTeam, points) {
  if (!scoredTeam || points === 0) return hammer;
  return scoredTeam === 'red' ? 'gold' : 'red';
}

/** Which team throws the first stone of an end (the team without the hammer). */
export function firstThrower(hammer) {
  return hammer === 'red' ? 'gold' : 'red';
}

/** Distance from the tee along the sheet, for HUD readouts ("short by 0.4 m"). */
export function distancePastTee(y) {
  return y - FAR_TEE;
}

export function isPastHog(y) {
  return y - SHEET.stoneRadius > FAR_HOG;
}

export function isPastBack(y) {
  return y - SHEET.stoneRadius > FAR_BACK;
}

/** A friendly description of where a stone lies on the sheet. */
export function describeLie(x, y) {
  const d = distanceToTee(x, y);
  if (y < FAR_HOG) return 'before the hog line';
  if (d > SHEET.ring12) {
    if (y > FAR_TEE) return 'behind the house';
    return 'in the open ice';
  }
  const ring = ringName(x, y);
  if (ring === 'button') return 'on the button';
  return `in the ${ring}`;
}
