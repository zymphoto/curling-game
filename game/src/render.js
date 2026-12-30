// render.js — paints the whole midnight rink on one canvas: snow field and pines,
// aurora light, wooden boards and lanterns, the pebbled ice, the house, brush
// trails, guide lines, stones, brooms and ice spray.

import {
  SHEET,
  PHYS,
  TEAMS,
  FAR_HOG,
  FAR_TEE,
  FAR_BACK,
  BOARDS_TOP,
  BOARDS_BOTTOM,
  RELEASE_Y,
} from './config.js';
import { STAGE, worldToScreen, visibleBounds } from './camera.js';
import { inHouse, shotStone, distanceToTee } from './sheet.js';

const HALF = SHEET.halfWidth;
const R = SHEET.stoneRadius;
const BOARD = 0.42; // wooden board thickness in metres

function makeNoise(seed) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function rr(ctx, x, y, w, h, r) {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

function teamOf(id) {
  return TEAMS.find((t) => t.id === id) ?? TEAMS[0];
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.dpr = 1;
    this.particles = [];
    this.tick = 0;

    const rnd = makeNoise(20261230);
    // pines scattered over the snow around the rink
    this.trees = [];
    for (let i = 0; i < 90 && this.trees.length < 54; i++) {
      const x = -15 + rnd() * 30;
      const y = -11 + rnd() * 55;
      if (Math.abs(x) < 4.1 && y > -3.4 && y < 33.4) continue;
      if (Math.abs(x) < 3.1) continue;
      this.trees.push({
        x,
        y,
        r: 0.45 + rnd() * 0.75,
        dark: 0.75 + rnd() * 0.25,
        snow: 0.15 + rnd() * 0.35,
        spin: rnd() * Math.PI * 2,
      });
    }
    this.trees.sort((a, b) => a.y - b.y);

    // snow sparkle specks
    this.specks = [];
    for (let i = 0; i < 420; i++) {
      this.specks.push({
        x: -16 + rnd() * 32,
        y: -12 + rnd() * 56,
        r: 0.02 + rnd() * 0.05,
        a: 0.06 + rnd() * 0.22,
        tw: rnd() * Math.PI * 2,
      });
    }

    this.lanterns = [
      { x: -(HALF + BOARD + 0.55), y: BOARDS_BOTTOM - 0.55 },
      { x: HALF + BOARD + 0.55, y: BOARDS_BOTTOM - 0.55 },
      { x: -(HALF + BOARD + 0.55), y: 15.5 },
      { x: HALF + BOARD + 0.55, y: 15.5 },
      { x: -(HALF + BOARD + 0.55), y: BOARDS_TOP + 0.6 },
      { x: HALF + BOARD + 0.55, y: BOARDS_TOP + 0.6 },
    ];

    this.aurora = [
      { x: -8.5, y: 4, r: 15, c: '63,240,184', a: 0.2, ph: 0.0 },
      { x: 7.5, y: 12, r: 14, c: '79,184,255', a: 0.18, ph: 1.3 },
      { x: -7.0, y: 24, r: 13, c: '165,107,255', a: 0.19, ph: 2.4 },
      { x: 8.0, y: 34, r: 12, c: '63,240,184', a: 0.15, ph: 3.7 },
      { x: -9.0, y: 41, r: 12, c: '79,184,255', a: 0.13, ph: 5.0 },
    ];

    this.pebble = this.makePebble();
  }

  makePebble() {
    const tile = document.createElement('canvas');
    tile.width = 192;
    tile.height = 192;
    const c = tile.getContext('2d');
    const rnd = makeNoise(77);
    for (let i = 0; i < 520; i++) {
      const x = rnd() * 192;
      const y = rnd() * 192;
      const r = 0.5 + rnd() * 1.3;
      const bright = rnd() > 0.35;
      c.fillStyle = bright ? `rgba(255,255,255,${0.1 + rnd() * 0.22})` : `rgba(90,130,170,${0.05 + rnd() * 0.1})`;
      c.beginPath();
      c.arc(x, y, r, 0, Math.PI * 2);
      c.fill();
    }
    return this.ctx.createPattern(tile, 'repeat');
  }

  resize(dpr = window.devicePixelRatio || 1) {
    this.dpr = Math.min(2, Math.max(1, dpr));
    this.canvas.width = STAGE.w * this.dpr;
    this.canvas.height = STAGE.h * this.dpr;
  }

  // ---------- particles ----------

  spawnHit(e) {
    const team = teamOf(e.a?.team ?? 'red');
    const n = Math.min(26, 6 + Math.round(e.speed * 6));
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = (0.4 + Math.random() * 1.8) * Math.min(4, e.speed);
      this.particles.push({
        x: e.x,
        y: e.y,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp,
        life: 0.35 + Math.random() * 0.45,
        max: 0.8,
        size: 0.012 + Math.random() * 0.022,
        color: Math.random() < 0.3 ? team.handleLight : '#eaf6ff',
        drag: 2.4,
      });
    }
  }

  spawnBoard(e) {
    for (let i = 0; i < 8; i++) {
      this.particles.push({
        x: e.x,
        y: e.y,
        vx: (Math.random() - 0.5) * 0.9,
        vy: (Math.random() - 0.5) * 0.9 + 0.2,
        life: 0.4 + Math.random() * 0.3,
        max: 0.7,
        size: 0.02 + Math.random() * 0.03,
        color: '#dfeaf7',
        drag: 2.8,
      });
    }
  }

  spawnFrost(x, y, ux, uy, strength = 1) {
    for (let i = 0; i < 2; i++) {
      const side = Math.random() < 0.5 ? -1 : 1;
      const nx = uy * side;
      const ny = -ux * side;
      const sp = 0.5 + Math.random() * 1.6;
      this.particles.push({
        x: x + nx * 0.16,
        y: y + ny * 0.16,
        vx: ux * 0.8 + nx * sp,
        vy: uy * 0.8 + ny * sp,
        life: 0.25 + Math.random() * 0.35 * strength,
        max: 0.6,
        size: 0.01 + Math.random() * 0.018,
        color: '#f2fbff',
        drag: 3.2,
      });
    }
  }

  updateParticles(dt) {
    const list = this.particles;
    for (let i = list.length - 1; i >= 0; i--) {
      const p = list[i];
      p.life -= dt;
      if (p.life <= 0) {
        list.splice(i, 1);
        continue;
      }
      const k = Math.exp(-dt * p.drag);
      p.vx *= k;
      p.vy *= k;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
    }
    if (list.length > 420) list.splice(0, list.length - 420);
  }

  // ---------- main ----------

  draw(view) {
    const { cam, time } = view;
    const ctx = this.ctx;
    const dpr = this.dpr;
    this.tick++;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, STAGE.w, STAGE.h);

    ctx.save();
    ctx.translate(cam.shakeX, cam.shakeY);
    this.drawGround(ctx, cam, time);
    this.drawSnow(ctx, cam, time);
    this.drawSurround(ctx, cam, time);
    this.drawIce(ctx, cam, time);
    this.drawMarkings(ctx, cam);
    this.drawHouse(ctx, cam);
    if (view.match) {
      this.drawTrails(ctx, cam, view.match, view.now);
      this.drawPaths(ctx, cam, view.match);
      if (view.showGuide) this.drawGuide(ctx, cam, view.match, time);
      this.drawRemoved(ctx, cam, view.match, view.now);
      this.drawStones(ctx, cam, view.match, time);
      this.drawBrooms(ctx, cam, view.match, time);
    }
    this.drawParticles(ctx, cam);
    ctx.restore();

    this.drawScreenFx(ctx, time);
    if (view.reticle) this.drawReticle(ctx, view.reticle);
  }

  drawGround(ctx, cam, time) {
    const b = visibleBounds(cam);
    const g = ctx.createLinearGradient(0, 0, 0, STAGE.h);
    g.addColorStop(0, '#0a1730');
    g.addColorStop(0.45, '#0c1d3c');
    g.addColorStop(1, '#081326');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, STAGE.w, STAGE.h);

    // aurora light pooling on the snow
    for (const a of this.aurora) {
      const sway = Math.sin(time * 0.25 + a.ph) * 1.2;
      const p = worldToScreen(cam, a.x + sway, a.y);
      const rad = a.r * cam.scale * (0.92 + 0.08 * Math.sin(time * 0.4 + a.ph));
      if (p.x + rad < 0 || p.x - rad > STAGE.w || p.y + rad < 0 || p.y - rad > STAGE.h) continue;
      const grad = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, rad);
      grad.addColorStop(0, `rgba(${a.c},${a.a * (0.85 + 0.15 * Math.sin(time * 0.7 + a.ph))})`);
      grad.addColorStop(0.55, `rgba(${a.c},${a.a * 0.35})`);
      grad.addColorStop(1, `rgba(${a.c},0)`);
      ctx.fillStyle = grad;
      ctx.fillRect(p.x - rad, p.y - rad, rad * 2, rad * 2);
    }
    return b;
  }

  drawSnow(ctx, cam, time) {
    // sparkles
    for (const s of this.specks) {
      const p = worldToScreen(cam, s.x, s.y);
      if (p.x < -10 || p.x > STAGE.w + 10 || p.y < -10 || p.y > STAGE.h + 10) continue;
      const tw = 0.6 + 0.4 * Math.sin(time * 1.3 + s.tw);
      ctx.fillStyle = `rgba(226,240,255,${s.a * tw})`;
      ctx.beginPath();
      ctx.arc(p.x, p.y, Math.max(0.7, s.r * cam.scale), 0, Math.PI * 2);
      ctx.fill();
    }
    // pines
    for (const t of this.trees) {
      const p = worldToScreen(cam, t.x, t.y);
      const rad = t.r * cam.scale;
      if (p.x + rad * 1.4 < 0 || p.x - rad * 1.4 > STAGE.w || p.y + rad * 1.4 < 0 || p.y - rad * 1.4 > STAGE.h) continue;
      // soft snow shadow
      ctx.fillStyle = 'rgba(3,8,18,0.5)';
      ctx.beginPath();
      ctx.ellipse(p.x + rad * 0.35, p.y + rad * 0.4, rad * 1.05, rad * 0.8, 0, 0, Math.PI * 2);
      ctx.fill();
      // star of boughs
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(t.spin);
      const grad = ctx.createRadialGradient(0, 0, rad * 0.1, 0, 0, rad * 1.2);
      grad.addColorStop(0, `rgba(${Math.round(34 * t.dark)},${Math.round(92 * t.dark)},${Math.round(88 * t.dark)},0.95)`);
      grad.addColorStop(0.7, `rgba(${Math.round(18 * t.dark)},${Math.round(58 * t.dark)},${Math.round(64 * t.dark)},0.92)`);
      grad.addColorStop(1, 'rgba(8,30,40,0)');
      ctx.fillStyle = grad;
      for (let i = 0; i < 7; i++) {
        const a = (i / 7) * Math.PI * 2;
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(Math.cos(a - 0.22) * rad * 1.25, Math.sin(a - 0.22) * rad * 1.25);
        ctx.lineTo(Math.cos(a + 0.22) * rad * 1.25, Math.sin(a + 0.22) * rad * 1.25);
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();
      // snow dusting on the crown
      ctx.fillStyle = `rgba(214,232,250,${t.snow})`;
      ctx.beginPath();
      ctx.arc(p.x - rad * 0.12, p.y - rad * 0.12, rad * 0.3, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  drawSurround(ctx, cam, time) {
    const s = cam.scale;
    const p0 = worldToScreen(cam, -HALF - 0.95, BOARDS_TOP + 1.0);
    const p1 = worldToScreen(cam, HALF + 0.95, BOARDS_BOTTOM - 1.0);
    // snow bank around the rink
    const bankGrad = ctx.createLinearGradient(0, p0.y, 0, p1.y);
    bankGrad.addColorStop(0, 'rgba(190,214,238,0.5)');
    bankGrad.addColorStop(0.5, 'rgba(160,190,222,0.42)');
    bankGrad.addColorStop(1, 'rgba(120,150,190,0.34)');
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.55)';
    ctx.shadowBlur = 30;
    ctx.shadowOffsetY = 10;
    ctx.fillStyle = bankGrad;
    rr(ctx, p0.x, p0.y, p1.x - p0.x, p1.y - p0.y, 0.7 * s);
    ctx.fill();
    ctx.restore();

    // lantern glow on the snow
    for (const l of this.lanterns) {
      const p = worldToScreen(cam, l.x, l.y);
      const fl = 0.82 + 0.18 * Math.sin(time * 5.3 + l.x * 2.1 + l.y);
      const rad = 3.4 * s;
      const grad = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, rad);
      grad.addColorStop(0, `rgba(255,208,120,${0.42 * fl})`);
      grad.addColorStop(0.35, `rgba(255,170,80,${0.16 * fl})`);
      grad.addColorStop(1, 'rgba(255,150,60,0)');
      ctx.fillStyle = grad;
      ctx.fillRect(p.x - rad, p.y - rad, rad * 2, rad * 2);
    }

    // wooden boards
    const o0 = worldToScreen(cam, -HALF - BOARD, BOARDS_TOP + BOARD);
    const o1 = worldToScreen(cam, HALF + BOARD, BOARDS_BOTTOM - BOARD);
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.6)';
    ctx.shadowBlur = 22;
    ctx.shadowOffsetY = 8;
    const wood = ctx.createLinearGradient(o0.x, 0, o1.x, 0);
    wood.addColorStop(0, '#22150e');
    wood.addColorStop(0.12, '#4a3223');
    wood.addColorStop(0.5, '#5c3e2b');
    wood.addColorStop(0.88, '#4a3223');
    wood.addColorStop(1, '#22150e');
    ctx.fillStyle = wood;
    rr(ctx, o0.x, o0.y, o1.x - o0.x, o1.y - o0.y, 0.35 * s);
    ctx.fill();
    ctx.restore();

    // board seams and brass inlay
    ctx.save();
    ctx.strokeStyle = 'rgba(20,12,8,0.55)';
    ctx.lineWidth = 1.5;
    for (let y = Math.ceil(BOARDS_BOTTOM); y <= BOARDS_TOP; y += 1.2) {
      const a = worldToScreen(cam, -HALF - BOARD, y);
      const b = worldToScreen(cam, -HALF, y);
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.moveTo(STAGE.cx + (HALF - cam.x) * s, a.y);
      ctx.lineTo(STAGE.cx + (HALF + BOARD - cam.x) * s, a.y);
      ctx.stroke();
    }
    // top and bottom boards (horizontal planks)
    const tp0 = worldToScreen(cam, -HALF - BOARD, BOARDS_TOP + BOARD);
    const tp1 = worldToScreen(cam, HALF + BOARD, BOARDS_TOP);
    ctx.strokeStyle = 'rgba(20,12,8,0.45)';
    for (let x = -HALF - BOARD + 0.7; x < HALF + BOARD; x += 0.9) {
      const a = worldToScreen(cam, x, BOARDS_TOP + BOARD);
      const b = worldToScreen(cam, x, BOARDS_TOP);
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    }
    // brass rail on the inner lip of the boards
    ctx.strokeStyle = 'rgba(217,180,90,0.5)';
    ctx.lineWidth = 2;
    const i0 = worldToScreen(cam, -HALF - 0.06, BOARDS_TOP + 0.06);
    const i1 = worldToScreen(cam, HALF + 0.06, BOARDS_BOTTOM - 0.06);
    rr(ctx, i0.x, i0.y, i1.x - i0.x, i1.y - i0.y, 0.2 * s);
    ctx.stroke();
    // plank highlight
    ctx.strokeStyle = 'rgba(255,220,180,0.12)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(o0.x + 8, o0.y + 3);
    ctx.lineTo(o1.x - 8, o0.y + 3);
    ctx.stroke();
    ctx.restore();

    // lanterns themselves
    for (const l of this.lanterns) {
      const p = worldToScreen(cam, l.x, l.y);
      const rad = 0.34 * s;
      const fl = 0.85 + 0.15 * Math.sin(time * 6.1 + l.y);
      ctx.fillStyle = '#1a120c';
      rr(ctx, p.x - rad * 0.55, p.y - rad * 0.55, rad * 1.1, rad * 1.1, rad * 0.25);
      ctx.fill();
      ctx.fillStyle = `rgba(255,214,130,${0.85 * fl})`;
      rr(ctx, p.x - rad * 0.36, p.y - rad * 0.36, rad * 0.72, rad * 0.72, rad * 0.18);
      ctx.fill();
      ctx.fillStyle = `rgba(255,250,230,${0.9 * fl})`;
      ctx.beginPath();
      ctx.arc(p.x, p.y, rad * 0.16, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  drawIce(ctx, cam, time) {
    const s = cam.scale;
    const p0 = worldToScreen(cam, -HALF, BOARDS_TOP);
    const p1 = worldToScreen(cam, HALF, BOARDS_BOTTOM);
    ctx.save();
    rr(ctx, p0.x, p0.y, p1.x - p0.x, p1.y - p0.y, 0.18 * s);
    ctx.clip();

    const g = ctx.createLinearGradient(p0.x, p0.y, p0.x, p1.y);
    g.addColorStop(0, '#d8eefc');
    g.addColorStop(0.25, '#c9e4f5');
    g.addColorStop(0.6, '#b9d8ee');
    g.addColorStop(1, '#a6c9e2');
    ctx.fillStyle = g;
    ctx.fillRect(p0.x, p0.y, p1.x - p0.x, p1.y - p0.y);

    // pebble
    if (this.pebble) {
      ctx.save();
      ctx.globalAlpha = 0.75;
      ctx.fillStyle = this.pebble;
      const o = worldToScreen(cam, 0, 0);
      const ox = ((o.x % 192) + 192) % 192;
      const oy = ((o.y % 192) + 192) % 192;
      ctx.translate(ox, oy);
      ctx.fillRect(p0.x - ox - 10, p0.y - oy - 10, p1.x - p0.x + 20, p1.y - p0.y + 20);
      ctx.restore();
    }

    // aurora sheen on the ice
    for (const a of this.aurora) {
      const p = worldToScreen(cam, a.x * 0.35 + Math.sin(time * 0.2 + a.ph) * 0.6, a.y);
      const rad = a.r * 0.75 * s;
      const grad = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, rad);
      grad.addColorStop(0, `rgba(${a.c},0.14)`);
      grad.addColorStop(1, `rgba(${a.c},0)`);
      ctx.fillStyle = grad;
      ctx.fillRect(p.x - rad, p.y - rad, rad * 2, rad * 2);
    }

    // long diagonal sheen
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const sheen = ctx.createLinearGradient(p0.x, p0.y, p1.x, p1.y);
    sheen.addColorStop(0, 'rgba(255,255,255,0)');
    sheen.addColorStop(0.42, 'rgba(255,255,255,0.07)');
    sheen.addColorStop(0.5, 'rgba(255,255,255,0.13)');
    sheen.addColorStop(0.58, 'rgba(255,255,255,0.05)');
    sheen.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = sheen;
    ctx.fillRect(p0.x, p0.y, p1.x - p0.x, p1.y - p0.y);
    ctx.restore();

    // frost creeping in from the boards
    const edge = ctx.createLinearGradient(p0.x, 0, p0.x + 0.5 * s, 0);
    edge.addColorStop(0, 'rgba(255,255,255,0.5)');
    edge.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = edge;
    ctx.fillRect(p0.x, p0.y, 0.5 * s, p1.y - p0.y);
    const edge2 = ctx.createLinearGradient(p1.x, 0, p1.x - 0.5 * s, 0);
    edge2.addColorStop(0, 'rgba(255,255,255,0.5)');
    edge2.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = edge2;
    ctx.fillRect(p1.x - 0.5 * s, p0.y, 0.5 * s, p1.y - p0.y);

    ctx.restore();
  }

  drawMarkings(ctx, cam) {
    const s = cam.scale;
    const b = visibleBounds(cam);
    ctx.save();
    const line = (y0, y1, wM, color) => {
      if (y1 < b.bottom - 0.2 || y0 > b.top + 0.2) return;
      const a = worldToScreen(cam, -HALF, y0);
      const c = worldToScreen(cam, HALF, y1);
      ctx.fillStyle = color;
      ctx.fillRect(a.x, c.y, c.x - a.x, Math.max(1, wM * s));
    };
    // centre line
    if (b.top > 0 && b.bottom < FAR_BACK) {
      const a = worldToScreen(cam, -0.012, 0.4);
      const c = worldToScreen(cam, 0.012, FAR_BACK);
      ctx.fillStyle = 'rgba(30,58,104,0.5)';
      ctx.fillRect(a.x, c.y, Math.max(1.5, 0.024 * s), Math.max(0, a.y - c.y));
    }
    // tee line
    if (b.top > FAR_TEE - 0.3 && b.bottom < FAR_TEE + 0.3) {
      const a = worldToScreen(cam, -HALF, FAR_TEE + 0.012);
      const c = worldToScreen(cam, HALF, FAR_TEE - 0.012);
      ctx.fillStyle = 'rgba(30,58,104,0.55)';
      ctx.fillRect(a.x, a.y, c.x - a.x, Math.max(1.5, 0.024 * s));
    }
    // back line
    line(FAR_BACK - 0.015, FAR_BACK + 0.015, 0.03, 'rgba(248,252,255,0.9)');
    // hog lines
    line(-0.05, 0.05, 0.1, 'rgba(207,58,54,0.88)');
    line(FAR_HOG - 0.05, FAR_HOG + 0.05, 0.1, 'rgba(207,58,54,0.88)');

    // the hacks behind the near hog line
    if (b.bottom < 0) {
      for (const side of [-1, 1]) {
        const a = worldToScreen(cam, side * 0.055, -0.28);
        const c = worldToScreen(cam, side * 0.24, -0.78);
        ctx.fillStyle = 'rgba(26,36,58,0.85)';
        rr(ctx, Math.min(a.x, c.x), Math.min(a.y, c.y), Math.abs(c.x - a.x), Math.abs(c.y - a.y), 3);
        ctx.fill();
        ctx.fillStyle = 'rgba(217,180,90,0.55)';
        rr(ctx, Math.min(a.x, c.x) + 2, Math.min(a.y, c.y) + 2, Math.abs(c.x - a.x) - 4, Math.abs(c.y - a.y) - 4, 2);
        ctx.fill();
      }
    }
    ctx.restore();
  }

  drawHouse(ctx, cam) {
    const s = cam.scale;
    const c = worldToScreen(cam, 0, FAR_TEE);
    const b = visibleBounds(cam);
    if (b.top < FAR_TEE - 2.2 || b.bottom > FAR_TEE + 2.2) return;
    ctx.save();
    // soft shadow under the painted rings
    const rings = [
      { r: SHEET.ring12, fill: '#2a6fd0' },
      { r: SHEET.ring8, fill: '#f6faff' },
      { r: SHEET.ring4, fill: '#d6403c' },
      { r: SHEET.button, fill: '#f8fcff' },
    ];
    ctx.shadowColor = 'rgba(20,50,90,0.25)';
    ctx.shadowBlur = 6;
    for (const ring of rings) {
      ctx.beginPath();
      ctx.arc(c.x, c.y, ring.r * s, 0, Math.PI * 2);
      ctx.fillStyle = ring.fill;
      ctx.fill();
    }
    ctx.shadowBlur = 0;
    // painted edges
    ctx.strokeStyle = 'rgba(255,255,255,0.55)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(c.x, c.y, SHEET.ring12 * s, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(180,30,30,0.5)';
    ctx.beginPath();
    ctx.arc(c.x, c.y, SHEET.ring4 * s, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(30,70,140,0.4)';
    ctx.beginPath();
    ctx.arc(c.x, c.y, SHEET.ring8 * s, 0, Math.PI * 2);
    ctx.stroke();
    // glassy highlight over the paint
    const gloss = ctx.createRadialGradient(c.x - s * 0.6, c.y - s * 0.7, 0, c.x, c.y, SHEET.ring12 * s);
    gloss.addColorStop(0, 'rgba(255,255,255,0.2)');
    gloss.addColorStop(0.5, 'rgba(255,255,255,0.04)');
    gloss.addColorStop(1, 'rgba(10,30,60,0.12)');
    ctx.beginPath();
    ctx.arc(c.x, c.y, SHEET.ring12 * s, 0, Math.PI * 2);
    ctx.fillStyle = gloss;
    ctx.fill();
    ctx.restore();
  }

  // ---------- dynamic layers ----------

  drawTrails(ctx, cam, match, now) {
    if (!match.trails?.length) return;
    const s = cam.scale;
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const trail of match.trails) {
      const pts = trail.points;
      if (pts.length < 2) continue;
      const age = now - trail.born;
      const fade = Math.max(0, Math.min(1, 1 - age / 26));
      if (fade <= 0) continue;
      const team = teamOf(trail.team);
      // soft blue shadow under the frost so the mark reads on bright ice
      ctx.beginPath();
      for (let i = 0; i < pts.length; i++) {
        const p = worldToScreen(cam, pts[i].x, pts[i].y);
        if (i === 0) ctx.moveTo(p.x, p.y);
        else ctx.lineTo(p.x, p.y);
      }
      ctx.strokeStyle = `rgba(40,96,150,${0.2 * fade})`;
      ctx.lineWidth = Math.max(2, 0.3 * s);
      ctx.stroke();
      ctx.strokeStyle = `rgba(240,250,255,${0.62 * fade})`;
      ctx.lineWidth = Math.max(1.5, 0.19 * s);
      ctx.stroke();
      // bright core with the team tint
      ctx.strokeStyle = `rgba(${hexToRgb(team.handleLight)},${0.34 * fade})`;
      ctx.lineWidth = Math.max(1, 0.06 * s);
      ctx.stroke();
      // brush hatching
      ctx.strokeStyle = `rgba(255,255,255,${0.4 * fade})`;
      ctx.lineWidth = 1;
      for (let i = 1; i < pts.length; i++) {
        const a = worldToScreen(cam, pts[i - 1].x, pts[i - 1].y);
        const b = worldToScreen(cam, pts[i].x, pts[i].y);
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const len = Math.hypot(dx, dy) || 1;
        const nx = -dy / len;
        const ny = dx / len;
        const w = 0.11 * s;
        ctx.beginPath();
        ctx.moveTo(b.x - nx * w, b.y - ny * w);
        ctx.lineTo(b.x + nx * w, b.y + ny * w);
        ctx.stroke();
      }
      // glowing head on the open trail
      if (!trail.closed) {
        const last = pts[pts.length - 1];
        const p = worldToScreen(cam, last.x, last.y);
        const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, 0.5 * s);
        g.addColorStop(0, 'rgba(255,255,255,0.5)');
        g.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.fillStyle = g;
        ctx.fillRect(p.x - 0.5 * s, p.y - 0.5 * s, s, s);
      }
    }
    ctx.restore();
  }

  drawPaths(ctx, cam, match) {
    const shot = match.shot;
    if (!shot?.stoneId) return;
    const pts = match.paths?.[shot.stoneId];
    if (!pts || pts.length < 2) return;
    const team = teamOf(shot.team);
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    for (let i = 0; i < pts.length; i++) {
      const p = worldToScreen(cam, pts[i].x, pts[i].y);
      if (i === 0) ctx.moveTo(p.x, p.y);
      else ctx.lineTo(p.x, p.y);
    }
    ctx.strokeStyle = 'rgba(8,16,32,0.28)';
    ctx.lineWidth = 5;
    ctx.stroke();
    ctx.strokeStyle = team.glow;
    ctx.lineWidth = 2.4;
    ctx.globalAlpha = 0.85;
    ctx.stroke();
    ctx.restore();
  }

  drawGuide(ctx, cam, match, time) {
    const shot = match.shot;
    if (!shot) return;
    const guide = shot.released ? shot.ghost ?? shot.predicted : shot.predicted;
    if (!guide || !guide.points || guide.points.length < 2) return;
    const s = cam.scale;
    const team = teamOf(shot.team);
    ctx.save();
    ctx.lineCap = 'round';
    ctx.setLineDash([9, 8]);
    ctx.lineDashOffset = -time * 26;
    ctx.beginPath();
    for (let i = 0; i < guide.points.length; i++) {
      const p = worldToScreen(cam, guide.points[i].x, guide.points[i].y);
      if (i === 0) ctx.moveTo(p.x, p.y);
      else ctx.lineTo(p.x, p.y);
    }
    ctx.strokeStyle = 'rgba(10,22,44,0.35)';
    ctx.lineWidth = 4.5;
    ctx.stroke();
    ctx.strokeStyle = 'rgba(255,255,255,0.92)';
    ctx.lineWidth = 2.2;
    ctx.stroke();
    ctx.setLineDash([]);

    const endPt = guide.hit ? guide.hit : guide.stop;
    const p = worldToScreen(cam, endPt.x, endPt.y);
    if (guide.out) {
      ctx.strokeStyle = '#ff6b5e';
      ctx.lineWidth = 3;
      const r = 0.16 * s;
      ctx.beginPath();
      ctx.moveTo(p.x - r, p.y - r);
      ctx.lineTo(p.x + r, p.y + r);
      ctx.moveTo(p.x + r, p.y - r);
      ctx.lineTo(p.x - r, p.y + r);
      ctx.stroke();
    } else if (guide.hit) {
      ctx.strokeStyle = team.glow;
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.arc(p.x, p.y, 0.24 * s, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(p.x, p.y, 0.08 * s, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255,255,255,0.9)';
      ctx.fill();
    } else if (guide.hogged) {
      ctx.strokeStyle = '#ffb35e';
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.arc(p.x, p.y, 0.2 * s, 0, Math.PI * 2);
      ctx.stroke();
    } else {
      ctx.strokeStyle = team.glow;
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.arc(p.x, p.y, 0.22 * s, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(p.x, p.y, 0.07 * s, 0, Math.PI * 2);
      ctx.fillStyle = '#fff';
      ctx.fill();
    }
    ctx.restore();
  }

  drawRemoved(ctx, cam, match, now) {
    for (const r of match.removed ?? []) {
      const age = now - r.at;
      const t = Math.max(0, Math.min(1, age / 1.2));
      const alpha = 1 - t;
      if (alpha <= 0) continue;
      const s = r.stone;
      this.drawStone(ctx, cam, s, { alpha, grow: 1 + 0.6 * t, ring: r.reason === 'out' ? '#ff6b5e' : '#ffb35e' });
    }
  }

  drawStones(ctx, cam, match, time) {
    const stones = match.stones;
    if (!stones?.length) return;
    const shot = shotStone(stones);
    const liveId = match.shot?.released ? match.shot.stoneId : null;
    for (const s of stones) {
      if (s.out) continue;
      const isLive = s.id === liveId;
      const isShot = shot && shot.id === s.id;
      const pulse = isLive ? 0.5 + 0.35 * Math.sin(time * 7) : 0;
      this.drawStone(ctx, cam, s, { alpha: 1, isShot, glow: pulse, live: isLive });
    }
  }

  drawStone(ctx, cam, s, opts = {}) {
    const alpha = opts.alpha ?? 1;
    const grow = opts.grow ?? 1;
    const scl = cam.scale;
    const p = worldToScreen(cam, s.x, s.y);
    const rad = R * scl * grow;
    if (p.x + rad * 3 < 0 || p.x - rad * 3 > STAGE.w || p.y + rad * 3 < 0 || p.y - rad * 3 > STAGE.h) return;
    const team = teamOf(s.team);

    ctx.save();
    ctx.globalAlpha = alpha;

    // shadow
    ctx.fillStyle = 'rgba(6,14,28,0.42)';
    ctx.beginPath();
    ctx.ellipse(p.x + rad * 0.24, p.y + rad * 0.3, rad * 1.02, rad * 0.9, 0, 0, Math.PI * 2);
    ctx.fill();

    // glow ring for the live stone or a stone leaving the sheet
    if (opts.glow) {
      ctx.strokeStyle = team.glow;
      ctx.globalAlpha = alpha * opts.glow;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(p.x, p.y, rad * 1.42, 0, Math.PI * 2);
      ctx.stroke();
      ctx.globalAlpha = alpha;
    }
    if (opts.ring) {
      ctx.strokeStyle = opts.ring;
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(p.x, p.y, rad * 1.3, 0, Math.PI * 2);
      ctx.stroke();
    }

    // granite body
    const g = ctx.createRadialGradient(p.x - rad * 0.38, p.y - rad * 0.42, rad * 0.08, p.x, p.y, rad * 1.04);
    g.addColorStop(0, '#aeb7c4');
    g.addColorStop(0.3, '#6a7280');
    g.addColorStop(0.72, '#363c46');
    g.addColorStop(1, '#1a1e25');
    ctx.beginPath();
    ctx.arc(p.x, p.y, rad, 0, Math.PI * 2);
    ctx.fillStyle = g;
    ctx.fill();

    // running band
    ctx.beginPath();
    ctx.arc(p.x, p.y, rad * 0.8, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(206,216,230,0.5)';
    ctx.lineWidth = rad * 0.12;
    ctx.stroke();

    // coloured handle ring
    ctx.beginPath();
    ctx.arc(p.x, p.y, rad * 0.6, 0, Math.PI * 2);
    ctx.strokeStyle = team.handle;
    ctx.lineWidth = rad * 0.3;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(p.x, p.y, rad * 0.6, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(0,0,0,0.22)';
    ctx.lineWidth = 1;
    ctx.stroke();

    // centre cap
    const cap = ctx.createRadialGradient(p.x - rad * 0.12, p.y - rad * 0.14, 0, p.x, p.y, rad * 0.46);
    cap.addColorStop(0, team.handleLight);
    cap.addColorStop(0.55, team.handle);
    cap.addColorStop(1, team.handleDark);
    ctx.beginPath();
    ctx.arc(p.x, p.y, rad * 0.44, 0, Math.PI * 2);
    ctx.fillStyle = cap;
    ctx.fill();

    // rotating grip
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate(s.rotation || 0);
    ctx.fillStyle = 'rgba(255,255,255,0.5)';
    rr(ctx, -rad * 0.34, -rad * 0.09, rad * 0.68, rad * 0.18, rad * 0.08);
    ctx.fill();
    ctx.restore();

    // rim light
    ctx.beginPath();
    ctx.arc(p.x, p.y, rad * 0.9, Math.PI * 1.08, Math.PI * 1.62);
    ctx.strokeStyle = 'rgba(255,255,255,0.34)';
    ctx.lineWidth = Math.max(1, rad * 0.09);
    ctx.stroke();

    // shot-stone marker
    if (opts.isShot && !opts.ring) {
      ctx.strokeStyle = 'rgba(255,231,166,0.95)';
      ctx.lineWidth = 1.8;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.arc(p.x, p.y, rad * 1.5, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    ctx.restore();
  }

  drawBrooms(ctx, cam, match, time) {
    const shot = match.shot;
    if (!shot?.released || !(shot.sweepLevel > 0.04)) return;
    const stone = match.stones.find((s) => s.id === shot.stoneId);
    if (!stone || stone.out) return;
    const scl = cam.scale;
    const v = Math.hypot(stone.vx, stone.vy) || 1;
    const ux = stone.vx / v;
    const uy = stone.vy / v;
    const nx = uy;
    const ny = -ux;
    const p = worldToScreen(cam, stone.x, stone.y);
    const rad = R * scl;
    const lvl = Math.min(1, shot.sweepLevel);
    const ph = time * 15;
    ctx.save();
    for (const side of [-1, 1]) {
      const swing = Math.sin(ph + (side > 0 ? Math.PI : 0)) * 0.11;
      const lateral = side * 0.3 + swing;
      const ahead = 0.42 + Math.cos(ph * 2 + side) * 0.05;
      const wx = stone.x + ux * ahead + nx * lateral;
      const wy = stone.y + uy * ahead + ny * lateral;
      const q = worldToScreen(cam, wx, wy);
      const ang = Math.atan2(-uy, ux);
      // handle toward the viewer's lower edge
      ctx.strokeStyle = 'rgba(217,180,90,0.9)';
      ctx.lineWidth = 3.2;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(q.x, q.y);
      ctx.lineTo(q.x + side * rad * 1.1, q.y + rad * 3.1);
      ctx.stroke();
      ctx.save();
      ctx.translate(q.x, q.y);
      ctx.rotate(ang);
      const w = rad * 1.7;
      const h = rad * 0.72;
      // bristles
      ctx.fillStyle = `rgba(255,240,205,${0.75 + 0.25 * lvl})`;
      rr(ctx, -w / 2, -h / 2, w, h, h * 0.3);
      ctx.fill();
      ctx.strokeStyle = 'rgba(150,120,70,0.55)';
      ctx.lineWidth = 1;
      for (let i = 1; i < 7; i++) {
        const x = -w / 2 + (w * i) / 7;
        ctx.beginPath();
        ctx.moveTo(x, -h / 2 + 2);
        ctx.lineTo(x, h / 2 - 1);
        ctx.stroke();
      }
      // pad
      ctx.fillStyle = '#d9b45a';
      rr(ctx, -w / 2, -h / 2 - h * 0.3, w, h * 0.55, h * 0.2);
      ctx.fill();
      ctx.restore();
      // frost kicked up in front
      if (Math.random() < 0.55 * lvl) this.spawnFrost(wx, wy, ux, uy, 0.8);
    }
    ctx.restore();
  }

  drawParticles(ctx, cam) {
    const scl = cam.scale;
    for (const p of this.particles) {
      const p1 = worldToScreen(cam, p.x, p.y);
      const a = Math.max(0, Math.min(1, p.life / p.max));
      ctx.globalAlpha = a;
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p1.x, p1.y, Math.max(0.8, p.size * scl), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  drawScreenFx(ctx, time) {
    // vignette
    const g = ctx.createRadialGradient(STAGE.cx, STAGE.cy, 260, STAGE.cx, STAGE.cy, 760);
    g.addColorStop(0, 'rgba(3,8,18,0)');
    g.addColorStop(0.72, 'rgba(3,8,18,0.28)');
    g.addColorStop(1, 'rgba(2,5,12,0.72)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, STAGE.w, STAGE.h);

    // aurora ribbons breathing along the top edge
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (let i = 0; i < 3; i++) {
      const y = 70 + i * 26 + Math.sin(time * 0.35 + i * 1.7) * 14;
      const grad = ctx.createLinearGradient(0, 0, STAGE.w, 0);
      grad.addColorStop(0, 'rgba(63,240,184,0)');
      grad.addColorStop(0.25, `rgba(63,240,184,${0.075 + 0.025 * Math.sin(time * 0.6 + i)})`);
      grad.addColorStop(0.5, `rgba(79,184,255,${0.085 + 0.025 * Math.sin(time * 0.5 + i + 1)})`);
      grad.addColorStop(0.75, `rgba(165,107,255,${0.065 + 0.02 * Math.sin(time * 0.7 + i + 2)})`);
      grad.addColorStop(1, 'rgba(165,107,255,0)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, y - 60, STAGE.w, 120);
    }
    ctx.restore();
  }

  drawReticle(ctx, ret) {
    const { x, y, color, active } = ret;
    ctx.save();
    ctx.translate(x, y);
    ctx.strokeStyle = 'rgba(6,14,28,0.55)';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(0, 0, 13, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(0, 0, 13, 0, Math.PI * 2);
    ctx.stroke();
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      ctx.beginPath();
      ctx.moveTo(dx * 17, dy * 17);
      ctx.lineTo(dx * 25, dy * 25);
      ctx.stroke();
    }
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(0, 0, active ? 3.2 : 2.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
}

function hexToRgb(hex) {
  const h = hex.replace('#', '');
  const n = parseInt(h.length === 3 ? h.split('').map((c) => c + c).join('') : h, 16);
  return `${(n >> 16) & 255},${(n >> 8) & 255},${n & 255}`;
}
