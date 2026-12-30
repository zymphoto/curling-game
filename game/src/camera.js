// camera.js — the broadcast camera: a wide look at the house while you aim,
// then a tracking shot that rides up the sheet with the stone.

export const STAGE = { w: 1280, h: 800, cx: 640, cy: 400 };

export const VIEWS = {
  title: { x: -3.96, y: 26.15, scale: 70 },
  aim: { x: 0, y: 27.15, scale: 80 },
  follow: { x: 0, y: 2.75, scale: 86 },
  endCard: { x: 0, y: 27.15, scale: 80 },
};

export function createCamera() {
  const v = VIEWS.aim;
  return {
    x: v.x,
    y: v.y,
    scale: v.scale,
    tx: v.x,
    ty: v.y,
    tscale: v.scale,
    shake: 0,
    shakeX: 0,
    shakeY: 0,
    seed: 1.7,
  };
}

export function setTarget(cam, view, snap = false) {
  cam.tx = view.x;
  cam.ty = view.y;
  cam.tscale = view.scale;
  if (snap) {
    cam.x = cam.tx;
    cam.y = cam.ty;
    cam.scale = cam.tscale;
  }
}

export function addShake(cam, amount) {
  cam.shake = Math.min(16, Math.max(cam.shake, amount));
}

export function updateCamera(cam, dt) {
  const k = 1 - Math.exp(-dt * 6.5);
  const ks = 1 - Math.exp(-dt * 4.5);
  // a hard cut when the target is far away (the cut from the house to the hack)
  if (Math.abs(cam.ty - cam.y) > 9) {
    cam.y = cam.ty;
    cam.x = cam.tx;
  } else {
    cam.y += (cam.ty - cam.y) * k;
    cam.x += (cam.tx - cam.x) * k;
  }
  cam.scale += (cam.tscale - cam.scale) * ks;
  if (cam.shake > 0.02) {
    cam.seed += dt * 40;
    const s = cam.shake;
    cam.shakeX = Math.sin(cam.seed * 1.31) * s * 0.55;
    cam.shakeY = Math.cos(cam.seed * 1.73) * s * 0.45;
    cam.shake *= Math.exp(-dt * 9);
  } else {
    cam.shake = 0;
    cam.shakeX = 0;
    cam.shakeY = 0;
  }
}

export function worldToScreen(cam, x, y) {
  return { x: STAGE.cx + (x - cam.x) * cam.scale, y: STAGE.cy - (y - cam.y) * cam.scale };
}

export function screenToWorld(cam, sx, sy) {
  return { x: cam.x + (sx - STAGE.cx) / cam.scale, y: cam.y - (sy - STAGE.cy) / cam.scale };
}

export function visibleBounds(cam) {
  const halfH = STAGE.cy / cam.scale;
  const halfW = STAGE.cx / cam.scale;
  return {
    left: cam.x - halfW,
    right: cam.x + halfW,
    bottom: cam.y - halfH,
    top: cam.y + halfH,
  };
}

// top of the tracking frame: the far boards, with a little snow showing
const FAR_TOP = 31.85;
const TRACK_MIN = 30;
const TRACK_MAX = VIEWS.follow.scale;

/** The camera target for a match in progress. */
export function viewForMatch(match) {
  if (match.phase === 'slide' && match.shot?.stoneId) {
    const stone = match.stones.find((s) => s.id === match.shot.stoneId);
    if (stone) {
      // ride up the sheet with the stone (kept 150px above the bottom edge so the
      // broom prompt never hides it), zooming out so the far house is in frame
      const s = Math.max(TRACK_MIN, Math.min(TRACK_MAX, 650 / Math.max(0.4, FAR_TOP - stone.y)));
      const y = Math.min(FAR_TOP - STAGE.cy / s, stone.y + 250 / s);
      return { x: 0, y: Math.min(y, VIEWS.aim.y), scale: s };
    }
  }
  return VIEWS.aim;
}
