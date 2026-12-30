// config.js — every tunable number for the rink, the stones and the club's palette.
// Aurora Bonspiel: a top-down curling match played at midnight under the northern lights.

export const TITLE = 'Aurora Bonspiel';
export const SUBTITLE = 'A midnight curling match at the edge of the north';

// ---- Sheet geometry, in metres, following a real 150 ft curling sheet ----
// The world is measured from the near hog line (y = 0) toward the far house (+y).
export const SHEET = {
  width: 4.75,
  halfWidth: 2.375,
  hogToTee: 6.4008, // 21 ft: far hog line to the tee line
  hogToHog: 21.9456, // 72 ft between the hog lines
  teeToBack: 1.8288, // 6 ft: tee line to the back line
  backToBoard: 1.35, // boards behind the back line
  ring12: 1.8288, // 12-foot ring (6 ft radius)
  ring8: 1.2192, // 8-foot ring
  ring4: 0.6096, // 4-foot ring
  button: 0.1524, // the button
  stoneRadius: 0.145, // 11.5 in stone diameter
  stoneMass: 19.96, // 44 lb
};

export const FAR_HOG = SHEET.hogToHog; // 21.9456 m
export const FAR_TEE = FAR_HOG + SHEET.hogToTee; // 28.3464 m
export const FAR_BACK = FAR_TEE + SHEET.teeToBack; // 30.1752 m
export const BOARDS_TOP = FAR_BACK + SHEET.backToBoard; // top boards
export const BOARDS_BOTTOM = -1.6; // a little runway behind the near hog line
export const RELEASE_Y = 0.35; // stone centre where it leaves the hand (just behind the near hog line)

// ---- Physics ----
export const PHYS = {
  baseDecel: 0.86, // m/s^2 on nominal ice (straight-line friction)
  iceFactorMin: 0.94, // a "keener" sheet: stones run further
  iceFactorMax: 1.06, // a "heavier" sheet: stones die sooner
  curlAccel: 0.054, // m/s^2 sideways at the reference speed, full spin
  curlSpeedRef: 5.2, // m/s: the speed where curl is at its nominal strength
  curlSpeedExp: 0.75, // curl grows as the stone slows
  curlMinFactor: 0.45,
  curlMaxFactor: 2.4,
  curlSpeedFloor: 0.9,
  sweepDecelFactor: 0.70, // deceleration multiplier while sweeping hard (at its most effective)
  sweepCurlFactor: 0.46, // curl multiplier while sweeping hard (at its most effective)
  sweepSlowFrom: 6.8, // above this speed the broom has only its base bite
  sweepSlowTo: 1.8, // below this speed the broom works at full power
  sweepFastEffect: 0.28, // share of the sweep effect available at full speed
  sweepRampUp: 0.16, // seconds for the brush to bite
  sweepRampDown: 0.22, // seconds for the brush to lift
  sweepStamina: 3.6, // seconds of hard sweeping in one stone
  sweepRecover: 0.9, // stamina recovered per second while not sweeping
  stopSpeed: 0.05, // m/s under which a stone is at rest
  restitution: 0.9, // stone-to-stone bounce
  boardRestitution: 0.32, // side board bounce
  topBoardRestitution: 0.12,
  minImpactSpeed: 0.12, // ignore feather touches for sound and sparks
  releaseVariance: 0.015, // fractional release-speed wobble on every delivery
  spinTurnRate: 2.2, // visual rotation, radians per second per m/s of speed
};

// ---- Weight ladder: gauge fraction -> release speed (m/s) ----
// Fine control where it matters (draw weight), coarser for the heavy shots.
export const WEIGHT_KNOTS = [
  [0.0, 5.35],
  [0.16, 6.05],
  [0.32, 6.58],
  [0.46, 6.97],
  [0.56, 7.28],
  [0.72, 8.45],
  [0.86, 9.9],
  [1.0, 11.6],
];

export const WEIGHT_BANDS = [
  { name: 'Hog', from: 0.0, to: 0.16, color: '#7f8fa8' },
  { name: 'Guard', from: 0.16, to: 0.35, color: '#4f9dd9' },
  { name: 'Draw', from: 0.35, to: 0.53, color: '#3fc79a' },
  { name: 'Through', from: 0.53, to: 0.66, color: '#e8c15a' },
  { name: 'Takeout', from: 0.66, to: 0.86, color: '#e88a4a' },
  { name: 'Peel', from: 0.86, to: 1.0, color: '#e05a5a' },
];

export function speedFromWeight(f) {
  const x = Math.min(1, Math.max(0, f));
  const k = WEIGHT_KNOTS;
  for (let i = 0; i < k.length - 1; i++) {
    if (x <= k[i + 1][0]) {
      const t = (x - k[i][0]) / (k[i + 1][0] - k[i][0]);
      return k[i][1] + (k[i + 1][1] - k[i][1]) * t;
    }
  }
  return k[k.length - 1][1];
}

export function weightBandOf(f) {
  for (const b of WEIGHT_BANDS) if (f >= b.from && f <= b.to) return b;
  return WEIGHT_BANDS[WEIGHT_BANDS.length - 1];
}

/** Inverse of speedFromWeight: the gauge position that releases a stone at speed v. */
export function weightFromSpeed(v) {
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2;
    if (speedFromWeight(mid) < v) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

// Distance a stone travels at release speed v on nominal ice (no sweep, straight line).
export function nominalDistance(v, iceFactor = 1) {
  return (v * v) / (2 * PHYS.baseDecel * iceFactor);
}

export function weightForDistance(d, iceFactor = 1) {
  return Math.sqrt(Math.max(0, 2 * PHYS.baseDecel * iceFactor * d));
}

// ---- Teams ----
export const TEAMS = [
  {
    id: 'red',
    name: 'Frostwick',
    short: 'FRO',
    club: 'Frostwick Curling Club',
    handle: '#e0503f',
    handleDark: '#8e2a20',
    handleLight: '#ff8a70',
    glow: '#ff6a52',
    ink: '#ffe9e4',
  },
  {
    id: 'gold',
    name: 'Halloway',
    short: 'HAL',
    club: 'Halloway Curling Club',
    handle: '#f2b93b',
    handleDark: '#8f6512',
    handleLight: '#ffe08a',
    glow: '#ffc94d',
    ink: '#fff4d6',
  },
];

// ---- Club palette ----
export const COLORS = {
  night0: '#070d1c',
  night1: '#0e1a35',
  night2: '#1b3058',
  auroraA: '#3ff0b8',
  auroraB: '#4fb8ff',
  auroraC: '#a56bff',
  snow: '#dbe7f6',
  snowShade: '#a9bed9',
  wood: '#3b2a20',
  woodLight: '#6a4a34',
  woodDark: '#20150f',
  brass: '#d9b45a',
  brassLight: '#f6df9a',
  ice0: '#e8f6ff',
  ice1: '#c3e0f2',
  ice2: '#a7cbe4',
  iceDeep: '#7fb0d2',
  lineRed: '#cf3a36',
  lineBlue: '#1f5fbf',
  lineNavy: '#1b2a4a',
  ringBlue: '#2166c9',
  ringWhite: '#f8fcff',
  ringRed: '#d43b3b',
  text: '#f4f8ff',
  textDim: '#9fb3cf',
  panel: 'rgba(9, 17, 36, 0.86)',
  panelLine: 'rgba(217, 180, 90, 0.55)',
  panelSoft: 'rgba(16, 30, 60, 0.72)',
};

export const FONTS = {
  serif: "Georgia, 'Palatino Linotype', 'Times New Roman', serif",
  sans: "'Segoe UI', system-ui, -apple-system, 'Helvetica Neue', Arial, sans-serif",
  mono: "'SFMono-Regular', Consolas, 'Liberation Mono', monospace",
};

export const DIFFICULTIES = {
  club: { label: 'Club Night', aiNoiseAngle: 0.55, aiNoiseSpeed: 0.022, releaseVariance: 0.015 },
  provincial: { label: 'Provincial', aiNoiseAngle: 0.28, aiNoiseSpeed: 0.011, releaseVariance: 0.011 },
  world: { label: 'World Tour', aiNoiseAngle: 0.12, aiNoiseSpeed: 0.005, releaseVariance: 0.007 },
};

export const GAME_MODES = {
  ai: { label: 'Club Match vs AI', hint: 'You skip Frostwick against Halloway\'s house AI.' },
  two: { label: 'Two Players', hint: 'Share the mouse: Frostwick and Halloway take turns.' },
  practice: { label: 'Practice Draws', hint: 'Free draws to the button. No score, just the read.' },
};
