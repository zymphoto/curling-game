// Game configuration constants and utility functions
export const SHEET = {
  halfWidth: 2.375,
  farHog: 21.9456,
  farTee: 28.3464,
  farBack: 30.1752,
  boardsTop: 31.525,
  boardsBottom: -1.6,
  releaseY: 0.35,
  stoneRadius: 0.145,
  ring12: 1.8288,
  ring8: 1.2192,
  ring4: 0.6096,
  button: 0.1524,
};

export const PHYS = {
  baseDecel: 0.86,
  curlAccel: 0.054,
  sweepDecelFactor: 0.70,
  sweepCurlFactor: 0.46,
  sweepSlowFrom: 6.8,
  sweepSlowTo: 1.8,
  sweepStamina: 3.6,
  sweepRecover: 0.8,
  releaseVariance: 0.015,
  iceMin: 0.94,
  iceMax: 1.06,
  stopSpeed: 0.05,
  restitution: 0.9,
  boardRestitution: 0.32,
  stoneFriction: 0.995,
  dt: 1 / 120,
};

export const WEIGHT_KNOTS = [
  [0, 5.35],
  [0.16, 6.05],
  [0.32, 6.58],
  [0.46, 6.97],
  [0.56, 7.28],
  [0.72, 8.45],
  [0.86, 9.9],
  [1.0, 11.6],
];

export const WEIGHT_BANDS = [
  { name: 'Hog', from: 0, to: 0.16 },
  { name: 'Guard', from: 0.16, to: 0.35 },
  { name: 'Draw', from: 0.35, to: 0.53 },
  { name: 'Through', from: 0.53, to: 0.66 },
  { name: 'Takeout', from: 0.66, to: 0.86 },
  { name: 'Peel', from: 0.86, to: 1.0 },
];

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

export function speedFromWeight(w) {
  w = clamp(w, 0, 1);
  const knots = WEIGHT_KNOTS;
  for (let i = 0; i < knots.length - 1; i++) {
    const [w0, s0] = knots[i];
    const [w1, s1] = knots[i + 1];
    if (w >= w0 && w <= w1) {
      const t = (w - w0) / (w1 - w0);
      return s0 + t * (s1 - s0);
    }
  }
  // beyond last knot
  return knots[knots.length - 1][1];
}

export function weightFromSpeed(s) {
  const knots = WEIGHT_KNOTS;
  // clamp speed to range
  const minS = knots[0][1];
  const maxS = knots[knots.length - 1][1];
  s = clamp(s, minS, maxS);
  for (let i = 0; i < knots.length - 1; i++) {
    const [w0, s0] = knots[i];
    const [w1, s1] = knots[i + 1];
    if (s >= s0 && s <= s1) {
      const t = (s - s0) / (s1 - s0);
      return w0 + t * (w1 - w0);
    }
  }
  return knots[knots.length - 1][0];
}

export function weightBandOf(w) {
  w = clamp(w, 0, 1);
  for (const b of WEIGHT_BANDS) {
    if (w >= b.from && w < b.to) return b;
  }
  // edge case: exactly 1.0
  return WEIGHT_BANDS[WEIGHT_BANDS.length - 1];
}

export const TEAMS = {
  red: { key: 'red', name: 'Frostwick', color: '#e0503f', light: '#ff8a73', dark: '#7a2118' },
  gold: { key: 'gold', name: 'Halloway', color: '#f2b93b', light: '#ffd97a', dark: '#7a5a12' },
};

export const DIFFICULTY = {
  club: { name: 'Club Night', angleError: 0.9, weightError: 0.055, noise: 0.35 },
  provincial: { name: 'Provincial', angleError: 0.45, weightError: 0.028, noise: 0.2 },
  world: { name: 'World Tour', angleError: 0.2, weightError: 0.012, noise: 0.1 },
};

export const RULES = { ends: 4, stonesPerTeam: 8, maxExtraEnds: 4 };

export const COLORS = {
  ice: '#0b2a3a',
  iceDeep: '#071c29',
  iceLight: '#123c50',
  line: '#e8f4ff',
  red: '#e0503f',
  gold: '#f2b93b',
  board: '#1b2a36',
  boardEdge: '#2c4254',
  ink: '#0a1620',
  paper: '#eaf3fb',
  muted: '#8fa9bd',
  accent: '#6ee7d8',
};
