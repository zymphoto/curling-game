import { SHEET, TEAMS, COLORS } from './config.js';

function clamp(val, min, max) {
  return val < min ? min : val > max ? max : val;
}

// A live stone knocked back behind the hog line is still in play and still in the way. The aim camera reaches
// this far behind the hog to keep it in view; a stone further back than that gets a marker on the bottom edge.
const AIM_BACK_REACH = 6;

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.cam = { y: 6.2, scale: 60 };
    this.lastPhase = '';
    this.time = 0;
    this.stars = null;
    this.drawAimMark = false; // set by main.js while a human aims with the guide switched off
    this.resize();
    // open on the same house view updateCamera settles on, so the first frame is already still and a capture
    // does not depend on how long the page has been open
    const narrow = this.w <= 720;
    const bar = this.touchReserve();
    const clearW = Math.max(narrow ? 100 : this.w * 0.35, this.w - 2 * this.gaugeReserve());
    const sheetHalf = SHEET.halfWidth + 0.35;
    const short = this.h <= 560;
    const topPad = short ? 96 : 0;
    const botPad = Math.max(short ? 36 : 0, bar > 0 ? bar + 6 : 0, this.hintReserve() + 12);
    const fitScale = short ? Math.max(12, (this.h - topPad - botPad) / 8.2) : this.h * 0.8 / 8.2;
    this.cam.scale = Math.min(fitScale, clearW / (sheetHalf * 2));
    this.cam.y = 22.8;
    // lift until the hog line clears the bottom limit, then shrink if the back of the house would sit under the
    // banner: the same fit updateCamera uses, on mouse screens as well as touch ones
    const headPad = Math.max(96, this.bannerFloor() + 6); // same banner-aware pad as updateCamera
    const limit = this.h - botPad;
    const hogY = this.h * 0.86 - (SHEET.farHog - this.cam.y) * this.cam.scale;
    if (hogY > limit) this.cam.y -= (hogY - limit) / this.cam.scale;
    const backY = this.h * 0.86 - (SHEET.farBack + SHEET.stoneRadius - this.cam.y) * this.cam.scale;
    if (backY < headPad) {
      const span = SHEET.farBack - SHEET.farHog + SHEET.stoneRadius * 2;
      this.cam.scale = Math.max(12, Math.min((limit - headPad) / span, clearW / (sheetHalf * 2)));
      this.cam.y = SHEET.farBack + SHEET.stoneRadius - (this.h * 0.86 - headPad) / this.cam.scale;
    }
  }

  resize() {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = this.canvas.clientWidth || 1280;
    const h = this.canvas.clientHeight || 800;
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
    this.w = w;
    this.h = h;
    this.gaugeReserveLast = 0; // a resize can move the gauge, so measure it again
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  toScreen(x, y) {
    const scale = this.cam.scale;
    const sx = this.w / 2 + (x - 0) * scale;
    const sy = this.h * 0.86 - (y - this.cam.y) * scale;
    return { x: sx, y: sy };
  }

  // Width the gauge takes up on the right, measured from the page so the sheet never runs under it.
  invalidateGauge() {
    this.gaugeReserveLast = 0;
  }
  gaugeReserve() {
    const el = typeof document !== 'undefined' ? document.getElementById('gauge') : null;
    if (!el || !el.getBoundingClientRect) return 92;
    // measured once per layout: resize() and a change of overlay clear the cache, so no layout is forced per frame
    if (this.gaugeReserveLast) return this.gaugeReserveLast;
    const rect = el.getBoundingClientRect();
    // a gauge with no box (hidden behind a dialog) must not read as a reserve as wide as the viewport
    if (!rect.width) return 92;
    const canvasLeft = this.canvas.getBoundingClientRect ? this.canvas.getBoundingClientRect().left : 0;
    this.gaugeReserveLast = Math.max(60, this.w - (rect.left - canvasLeft) + 8);
    return this.gaugeReserveLast;
  }

  // Pixels above the bottom edge taken by the touch bar, 0 when it is hidden or the pointer is fine.
  touchReserve() {
    const el = typeof document !== 'undefined' ? document.getElementById('touch-controls') : null;
    if (!el || el.hidden || !el.getBoundingClientRect) return 0;
    const rect = el.getBoundingClientRect();
    return rect.height ? this.h - rect.top + 10 : 0;
  }
  // Height of the hint pill over the bottom of the canvas; the camera keeps the hog line and the guards above it.
  // the title hides the banner and hint with CSS (body.title-open), not the hidden attribute, so cache on that too
  titleOpenKey() { return typeof document !== 'undefined' && document.body && document.body.classList.contains('title-open') ? 'T' : ''; }
  hintReserve() {
    const el = typeof document !== 'undefined' ? document.getElementById('hint') : null;
    if (!el || !el.getBoundingClientRect) return 0;
    const key = this.w + '|' + this.h + '|' + el.textContent + '|' + (el.hidden ? '~' : '') + this.titleOpenKey();
    if (this.hintHKey !== key) {
      this.hintHKey = key;
      const rect = el.getBoundingClientRect();
      this.hintH = el.hidden || !rect.height ? 0 : Math.min(rect.height, 60);
    }
    return this.hintH;
  }
  // The hint pill can wrap to two lines on a narrow desktop window; the release chevron (tip at h - 44) is lifted
  // by whatever the hint covers. The measurement is cached on the hint text and the canvas size.
  hintExtra() {
    const el = typeof document !== 'undefined' ? document.getElementById('hint') : null;
    if (!el || !el.getBoundingClientRect || !el.textContent) return 0;
    const key = this.w + '|' + this.h + '|' + el.textContent + '|' + (el.hidden ? '~' : '') + this.titleOpenKey();
    if (this.hintKey !== key) {
      this.hintKey = key;
      const rect = el.getBoundingClientRect();
      this.hintTop = rect.height ? rect.top : this.h;
    }
    return Math.max(0, this.h - this.hintTop + 2 - 44 - this.touchReserve());
  }
  // the visible banner's bottom edge, measured once per canvas size, banner text and visibility
  bannerFloor() {
    const banner = typeof document !== 'undefined' ? document.getElementById('banner') : null;
    if (!banner || !banner.getBoundingClientRect) return 0;
    const key = this.w + '|' + this.h + '|' + (banner.hidden ? '~' : '') + banner.textContent + this.titleOpenKey();
    if (this.bFloorKey !== key) {
      this.bFloorKey = key;
      const r = banner.getBoundingClientRect();
      this.bFloor = r.height ? r.bottom : 0;
    }
    return this.bFloor || 0;
  }
  updateCamera(match, dt, speedMul = 1) {
    // The gauge sits on the right, so the sheet only gets the width the gauge leaves free.
    // The sheet is centred on the canvas, so it needs that clearance on both sides.
    const narrow = this.w <= 720; // matches the CSS max-width: 720px breakpoint
    const gauge = this.gaugeReserve();
    const clearW = Math.max(narrow ? 100 : this.w * 0.35, this.w - 2 * gauge);
    const sheetHalf = SHEET.halfWidth + 0.35; // the sheet plus its boards
    // A short landscape screen has the scoreboard and banner at the top and the hint pill at the bottom, so the
    // house is fitted between them instead of to a fixed fraction of the canvas height.
    const short = this.h <= 560;
    const bar = this.touchReserve();
    const topPad = short ? 96 : 0;
    const botPad = Math.max(short ? 36 : 0, bar > 0 ? bar + 6 : 0, this.hintReserve() + 12);
    const fitScale = short ? Math.max(12, (this.h - topPad - botPad) / 8.2) : this.h * 0.8 / 8.2;
    const houseScale = Math.min(fitScale, clearW / (sheetHalf * 2));
    const slideScale = Math.min(this.h * 0.8 / 10.5, clearW * 0.92 / (sheetHalf * 2));
    let ty;
    let ts;
    if (match.phase === 'slide') {
      // Follow the delivered stone; if it leaves play, follow the fastest stone still moving.
      const delivered = match.stones.find(s => s.id === match.deliveredId) || null;
      let stone = delivered && delivered.live && delivered.moving ? delivered : null;
      if (!stone) {
        const movers = match.stones.filter(s => s.live && s.moving);
        stone = movers.length ? movers.reduce((a, b) => (Math.hypot(a.vx, a.vy) >= Math.hypot(b.vx, b.vy) ? a : b)) : { y: 22.4 };
      }
      ty = clamp(stone.y - 2.4, -2.2, 24.6);
      ts = slideScale;
    } else if (match.phase === 'aim' || match.phase === 'endOver' || match.phase === 'complete') {
      ty = 22.8;
      ts = houseScale;
      // the scoreboard and banner sit over the top of the sheet and the touch bar over the bottom: lift the view
      // until the hog line clears the bottom limit, and if that pushes the back of the house under the banner,
      // shrink so the whole house fits between the head pad and the bottom limit on any screen, mouse or touch.
      // A live stone knocked back behind the hog is still in play, so the bottom edge reaches back for it (at most
      // AIM_BACK_REACH metres behind the hog; deeper stones get an edge marker instead, see drawBackMarkers).
      let lowest = SHEET.farHog;
      for (const s of match.stones) if (s.live) lowest = Math.min(lowest, s.y - SHEET.stoneRadius);
      const lowEdge = Math.max(SHEET.farHog - AIM_BACK_REACH, lowest);
      const headPad = Math.max(96, this.bannerFloor() + 6); // a wrapped banner on a narrow screen reaches below 96 px
      const limit = this.h - botPad;
      ty = Math.min(ty, lowEdge - (this.h * 0.86 - limit) / ts); // put lowEdge on the bottom limit (never higher than the house view)
      const backY = this.h * 0.86 - (SHEET.farBack + SHEET.stoneRadius - ty) * ts;
      if (backY < headPad) {
        const span = SHEET.farBack + SHEET.stoneRadius - lowEdge;
        ts = Math.max(12, Math.min((limit - headPad) / span, clearW / (sheetHalf * 2)));
        ty = SHEET.farBack + SHEET.stoneRadius - (this.h * 0.86 - headPad) / ts;
      }
    } else {
      ty = this.cam.y;
      ts = this.cam.scale;
    }
    // the first frame of a delivery jumps straight to the release view, so the stone never slides out of frame
    const enteringSlide = match.phase === 'slide' && this.lastPhase !== 'slide';
    this.lastPhase = match.phase;
    if (enteringSlide) {
      this.cam.y = ty;
      this.cam.scale = ts;
      return;
    }
    const k = Math.min(1, dt * 4.5 * speedMul); // fast-forward runs the physics faster, so the camera tracks it at the same pace
    this.cam.y += (ty - this.cam.y) * k;
    this.cam.scale += (ts - this.cam.scale) * k;
  }

  draw(state) {
    const { match, time, preview, sweep, trail } = state;
    this.time = time;
    const ctx = this.ctx;
    ctx.save();
    this.drawBackground();
    this.drawSheet();
    this.drawHouse();
    this.drawTrail(trail);
    if (preview && match.phase === 'aim') this.drawGuide(preview, match);
    else if (!preview && this.drawAimMark && match.phase === 'aim') this.drawReleaseMark(match);
    this.drawStones(match.stones);
    if (match.phase !== 'slide') this.drawBackMarkers(match); // aim / end / final framing: name any live stone that sits below the ice
    if (preview && preview.path && preview.path.length >= 2 && match.phase === 'aim') this.drawGuideLabel(match);
    if (sweep && sweep.active) this.drawSweep(match, sweep);
    this.drawVignette();
    ctx.restore();
  }

  drawBackground() {
    const ctx = this.ctx;
    // gradient background
    const grad = ctx.createLinearGradient(0, 0, 0, this.h);
    grad.addColorStop(0, COLORS.iceDeep);
    grad.addColorStop(1, '#04121b');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, this.w, this.h);
    // stars
    if (!this.stars) {
      // a fixed sequence, so the sky (and the demo captures) look the same on every load
      this.stars = [];
      let seed = 0x5eed1e;
      const next = () => {
        seed = (seed * 1664525 + 1013904223) >>> 0;
        return seed / 4294967296;
      };
      for (let i = 0; i < 120; i++) {
        this.stars.push({
          x: next(),
          y: next() * 0.55,
          r: 0.5 + next() * 1.4,
          a: 0.3 + next() * 0.6,
        });
      }
    }
    ctx.save();
    for (const s of this.stars) {
      ctx.beginPath();
      ctx.arc(s.x * this.w, s.y * this.h, s.r, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(220,240,255,${s.a})`;
      ctx.fill();
    }
    ctx.restore();
    // aurora ribbons
    const colors = ['#3ef0c8', '#6a7dff', '#b06cff'];
    for (let k = 0; k < 3; k++) {
      ctx.save();
      ctx.globalAlpha = 0.10 + 0.04 * k;
      ctx.lineWidth = 26 + 14 * k;
      ctx.strokeStyle = colors[k];
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(-50, this.h * (0.10 + 0.09 * k));
      for (let i = 0; i < 5; i++) {
        const nx = (i + 1) * this.w / 5;
        const ny = this.h * (0.10 + 0.09 * k) + Math.sin(this.time * 0.25 + k + i) * 18;
        const cx = (i + 0.5) * this.w / 5;
        const cy = this.h * (0.10 + 0.09 * k) + Math.sin(this.time * 0.25 + k + i + 0.5) * 18;
        ctx.quadraticCurveTo(cx, cy, nx, ny);
      }
      ctx.stroke();
      ctx.restore();
    }
    ctx.globalAlpha = 1;
  }
  drawSheet() {
    const ctx = this.ctx;
    const x0 = -SHEET.halfWidth - 0.35;
    const x1 = SHEET.halfWidth + 0.35;
    const yb = SHEET.boardsBottom;
    const yt = SHEET.boardsTop;
    const p0 = this.toScreen(x0, yb);
    const p1 = this.toScreen(x1, yt);
    // ice gradient
    const grad = ctx.createLinearGradient(p0.x, p0.y, p1.x, p1.y);
    grad.addColorStop(0, COLORS.iceLight);
    grad.addColorStop(1, COLORS.ice);
    ctx.fillStyle = grad;
    ctx.fillRect(p0.x, p1.y, p1.x - p0.x, p0.y - p1.y);
    // pebble dots
    ctx.fillStyle = 'rgba(255,255,255,0.05)';
    ctx.beginPath();
    for (let i = 0; i < 260; i++) {
      const px = x0 + ((i * 0.6180339) % 1) * (x1 - x0);
      const py = yb + ((i * 0.4142135624) % 1) * (yt - yb); // sqrt(2)-1: incommensurate with the x step, so no diagonal rows
      const sp = this.toScreen(px, py);
      ctx.moveTo(sp.x + 1.2, sp.y);
      ctx.arc(sp.x, sp.y, 1.2, 0, Math.PI * 2);
    }
    ctx.fill();
    // rails
    for (const side of [-1, 1]) {
      const railX = side * (SHEET.halfWidth + 0.3);
      const pStart = this.toScreen(railX, yb);
      const pEnd = this.toScreen(railX, yt);
      ctx.strokeStyle = COLORS.board;
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(pStart.x, pStart.y);
      ctx.lineTo(pEnd.x, pEnd.y);
      ctx.stroke();
      ctx.strokeStyle = COLORS.boardEdge;
      ctx.lineWidth = 1;
      const innerX = side * SHEET.halfWidth;
      const pInStart = this.toScreen(innerX, yb);
      const pInEnd = this.toScreen(innerX, yt);
      ctx.beginPath();
      ctx.moveTo(pInStart.x, pInStart.y);
      ctx.lineTo(pInEnd.x, pInEnd.y);
      ctx.stroke();
    }
  }

  drawHouse() {
    const ctx = this.ctx;
    const cx = this.toScreen(0, SHEET.farTee);
    const r12 = SHEET.ring12 * this.cam.scale;
    const drawRing = (radius, fill) => {
      ctx.beginPath();
      ctx.arc(cx.x, cx.y, radius, 0, Math.PI * 2);
      ctx.fillStyle = fill;
      ctx.fill();
      ctx.strokeStyle = 'rgba(6,18,28,0.55)';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    };
    drawRing(r12, '#1d4f96');
    drawRing(SHEET.ring8 * this.cam.scale, '#e9f2fa');
    drawRing(SHEET.ring4 * this.cam.scale, '#cf463b');
    drawRing(SHEET.button * this.cam.scale, '#ffffff');
    // lines
    ctx.globalAlpha = 0.35;
    ctx.strokeStyle = COLORS.line;
    ctx.lineWidth = 1.5;
    const teeY = this.toScreen(-SHEET.halfWidth, SHEET.farTee);
    const teeY2 = this.toScreen(SHEET.halfWidth, SHEET.farTee);
    ctx.beginPath();
    ctx.moveTo(teeY.x, teeY.y);
    ctx.lineTo(teeY2.x, teeY2.y);
    ctx.stroke();
    const backY = this.toScreen(-SHEET.halfWidth, SHEET.farBack);
    const backY2 = this.toScreen(SHEET.halfWidth, SHEET.farBack);
    ctx.beginPath();
    ctx.moveTo(backY.x, backY.y);
    ctx.lineTo(backY2.x, backY2.y);
    ctx.stroke();
    ctx.globalAlpha = 0.8;
    const hogY = this.toScreen(-SHEET.halfWidth, SHEET.farHog);
    const hogY2 = this.toScreen(SHEET.halfWidth, SHEET.farHog);
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(hogY.x, hogY.y);
    ctx.lineTo(hogY2.x, hogY2.y);
    ctx.stroke();
    ctx.globalAlpha = 0.3;
    ctx.setLineDash([10, 10]);
    const cenStart = this.toScreen(0, 0);
    const cenEnd = this.toScreen(0, SHEET.farBack);
    ctx.beginPath();
    ctx.moveTo(cenStart.x, cenStart.y);
    ctx.lineTo(cenEnd.x, cenEnd.y);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.globalAlpha = 1;
  }
  drawTrail(trail) {
    if (!trail || trail.length < 2) return;
    const ctx = this.ctx;
    ctx.beginPath();
    const start = this.toScreen(trail[0].x, trail[0].y);
    ctx.moveTo(start.x, start.y);
    for (let i = 1; i < trail.length; i++) {
      const p = this.toScreen(trail[i].x, trail[i].y);
      ctx.lineTo(p.x, p.y);
    }
    ctx.strokeStyle = COLORS.accent;
    ctx.globalAlpha = 0.35;
    ctx.lineWidth = 2.5;
    ctx.lineJoin = 'round';
    ctx.stroke();
    ctx.globalAlpha = 1;
  }

  drawGuide(preview, match) {
    if (!preview || !preview.path || preview.path.length < 2) return;
    const team = TEAMS[match.currentTeam] || TEAMS.red;
    const ctx = this.ctx;
    ctx.save();
    ctx.setLineDash([7, 8]);
    ctx.lineCap = 'round'; // round dash ends, so the guide reads as one line on every browser
    const first = this.toScreen(preview.path[0].x, preview.path[0].y);
    ctx.beginPath();
    ctx.moveTo(first.x, first.y);
    for (let i = 1; i < preview.path.length; i++) {
      const pt = this.toScreen(preview.path[i].x, preview.path[i].y);
      ctx.lineTo(pt.x, pt.y);
    }
    // a soft dark edge under the coloured dashes keeps the line readable on the bright ice
    ctx.strokeStyle = 'rgba(4,18,27,0.45)';
    ctx.globalAlpha = 0.9;
    ctx.lineWidth = 6;
    ctx.stroke();
    ctx.strokeStyle = team.color;
    ctx.globalAlpha = 0.9;
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.lineCap = 'butt';
    // where the shot ends: a ring when the stone stays in play, a cross when it leaves the sheet
    const last = this.toScreen(preview.path[preview.path.length - 1].x, preview.path[preview.path.length - 1].y);
    const stays = preview.final.some(s => s.id === 'trace');
    ctx.strokeStyle = team.light;
    ctx.lineWidth = 2;
    ctx.globalAlpha = 0.9;
    ctx.beginPath();
    if (stays) {
      ctx.arc(last.x, last.y, SHEET.stoneRadius * this.cam.scale, 0, Math.PI * 2);
    } else {
      const k = 7;
      ctx.moveTo(last.x - k, last.y - k);
      ctx.lineTo(last.x + k, last.y + k);
      ctx.moveTo(last.x + k, last.y - k);
      ctx.lineTo(last.x - k, last.y + k);
    }
    ctx.stroke();
    // a shot that ends behind the hint pill or the touch bar leaves only the chevron in view, so name the outcome there
    const bar = this.touchReserve();
    const floor = this.h - 6 - bar - 34 - this.hintExtra(); // the hint pill sits along the bottom edge above the touch bar and can wrap
    // short landscape screens (h <= 560) fit the house between the banner and the hint, so the pill is left out there
    // like the legend in drawGuideLabel; below 43 px there is no room above the chevron either
    if (this.h > 560 && last.y > floor && floor > 43) {
      // the outcome comes from where the traced stone really ends, not from the screen position (which also
      // moves while the camera eases); the screen position only decides where the pill goes
      const endPt = preview.path[preview.path.length - 1];
      // eligibility uses the trailing edge (y - r must be past the hog line), not the centre
      const pastHog = endPt.y - SHEET.stoneRadius > SHEET.farHog; // strict, like removeDead's shortOfHog (<= farHog)
      const sideOut = Math.abs(endPt.x) + SHEET.stoneRadius > SHEET.halfWidth; // the same boundary removeDead uses: only a stone past the side board is out
      const text = stays
        ? (pastHog && endPt.y < SHEET.farHog + 1.5 + SHEET.stoneRadius ? 'Just past the hog' : 'Ends in play')
        : (sideOut ? 'Out at the side' : (pastHog ? 'Through the back' : 'Short of hog'));
      ctx.setLineDash([]);
      ctx.globalAlpha = 1;
      ctx.font = '600 11px ui-sans-serif, system-ui, sans-serif';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      const pillW = ctx.measureText(text).width + 20;
      const pillH = 20;
      const px = clamp(last.x - pillW / 2, 6, Math.max(6, this.w - pillW - 6));
      const py = Math.max(6, floor - 37); // above the release chevron: the chevron spans h - 6 - bar - hintExtra() - 45 .. - 38, and floor - 17 (the pill bottom) clears its top by 6 px
      ctx.fillStyle = 'rgba(4,18,27,0.78)';
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(px, py, pillW, pillH, 10);
      else ctx.rect(px, py, pillW, pillH);
      ctx.fill();
      ctx.fillStyle = team.light;
      ctx.fillText(text, px + 10, py + pillH / 2 + 0.5);
    }
    // the release point is below the house view: mark the line where the shot enters the sheet
    this.drawReleaseMark(match);
    ctx.restore();
  }
  // Where the shot enters the sheet: a cross on the release line, or a chevron above the bottom edge when
  // that point is off screen. Drawn with the guide, and on its own while a human aims with the guide off.
  drawReleaseMark(match) {
    const ctx = this.ctx;
    const team = TEAMS[match.currentTeam] || TEAMS.red;
    ctx.save();
    ctx.strokeStyle = team.light;
    ctx.lineWidth = 2;
    ctx.globalAlpha = 0.9;
    const cross = this.toScreen(match.shot.x, SHEET.releaseY);
    const floor = this.h - 6 - this.touchReserve() - this.hintExtra(); // keep clear of the touch bar and a wrapped hint
    ctx.beginPath();
    if (cross.y < floor) {
      ctx.moveTo(cross.x - 6, cross.y);
      ctx.lineTo(cross.x + 6, cross.y);
      ctx.moveTo(cross.x, cross.y - 6);
      ctx.lineTo(cross.x, cross.y + 6);
    } else if (floor > 43) {
      const by = floor - 38;
      ctx.moveTo(cross.x - 7, by - 7);
      ctx.lineTo(cross.x, by);
      ctx.lineTo(cross.x + 7, by - 7);
    }
    ctx.stroke();
    ctx.restore();
  }
  // The traced line is the unswept path, so say so right where it ends (drawn above the stones).
  drawGuideLabel(match) {
    // The traced line is the unswept path, so a fixed legend says so without covering the house or the stones.
    const team = TEAMS[match.currentTeam] || TEAMS.red;
    const ctx = this.ctx;
    const narrow = this.w <= 720; // matches the CSS max-width: 720px breakpoint
    const text = 'Guide: no sweep';
    ctx.save();
    // a short landscape screen fits the house between the banner and the hint, so the legend would sit on the rings:
    // leave it out without measuring the banner at all
    if (this.h <= 560) { ctx.restore(); return; }
    ctx.font = '600 11px ui-sans-serif, system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    const tw = ctx.measureText(text).width;
    const pillW = tw + 20;
    const pillH = 20;
    const px = narrow ? 10 : 14;
    // clear of the scoreboard and the banner, whose height depends on the layout; the banner is only measured
    // when its text or the canvas width changes, so no layout is forced on every frame
    const banner = typeof document !== 'undefined' ? document.getElementById('banner') : null;
    const sb = typeof document !== 'undefined' ? document.getElementById('scoreboard') : null;
    const endsEl = typeof document !== 'undefined' ? document.getElementById('ends') : null;
    const key = this.w + '|' + this.h + '|' + (banner ? (banner.hidden ? '~' : '') + banner.textContent : '') + '|'
      + (sb && !sb.hidden ? 's' : '~') + (endsEl ? endsEl.textContent : '') + '|'
      + (typeof document !== 'undefined' && document.body.classList.contains('title-open') ? 't' : '');
    if (this.bannerKey !== key) {
      this.bannerKey = key;
      const br = banner && !banner.hidden && banner.getBoundingClientRect ? banner.getBoundingClientRect() : null;
      this.bannerBottom = br && br.height ? br.bottom + 10 : 0;
    }
    const py = Math.max(narrow ? 104 : 96, (this.bannerBottom || 0) + 4);
    if (py > this.h - 40) { ctx.restore(); return; } // a banner this tall would sit on the legend: leave the legend out
    ctx.fillStyle = 'rgba(4,18,27,0.72)';
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(px, py, pillW, pillH, 10);
    else ctx.rect(px, py, pillW, pillH);
    ctx.fill();
    ctx.fillStyle = team.light;
    ctx.fillText(text, px + 10, py + pillH / 2 + 0.5);
    ctx.restore();
  }

  // A live stone knocked back behind the hog is still in play, but the aim camera only reaches AIM_BACK_REACH metres
  // behind the hog; a stone below the visible ice gets a small team-coloured marker on the bottom edge at its own
  // line, so the next shot can see where it lies.
  drawBackMarkers(match) {
    const ctx = this.ctx;
    const r = SHEET.stoneRadius * this.cam.scale;
    const floor = this.h - 6 - this.touchReserve() - this.hintExtra();
    for (const s of match.stones) {
      if (!s.live) continue;
      const p = this.toScreen(s.x, s.y);
      if (p.y - r <= floor) continue; // at least the top of the stone is above the floor, so it is in view
      const team = TEAMS[s.team];
      const x = clamp(p.x, 10, this.w - 10);
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(x - 7, floor - 16);
      ctx.lineTo(x + 7, floor - 16);
      ctx.lineTo(x, floor - 3);
      ctx.closePath();
      ctx.fillStyle = team.color;
      ctx.fill();
      ctx.strokeStyle = team.light;
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.restore();
    }
  }

  drawStones(stones) {
    const ctx = this.ctx;
    const r = SHEET.stoneRadius * this.cam.scale;
    // far stones first so nearer stones overlap them, as they do on the ice
    const live = stones.filter(s => s.live).sort((a, b) => b.y - a.y);
    for (const s of live) {
      const p = this.toScreen(s.x, s.y);
      // shadow
      ctx.beginPath();
      ctx.ellipse(p.x + r * 0.25, p.y + r * 0.35, r, r * 0.55, 0, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(0,0,0,0.35)';
      ctx.fill();
      // stone body
      const team = TEAMS[s.team];
      const grad = ctx.createRadialGradient(p.x - r * 0.3, p.y - r * 0.3, r * 0.1, p.x, p.y, r);
      grad.addColorStop(0, team.light);
      grad.addColorStop(1, team.color);
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = team.dark;
      ctx.lineWidth = 2;
      ctx.stroke();
      // handle
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(s.rot || 0);
      if (ctx.roundRect) {
        ctx.fillStyle = team.light;
        ctx.beginPath();
        ctx.roundRect(-r * 0.32, -r * 0.16, r * 0.64, r * 0.32, r * 0.14);
        ctx.fill();
      } else {
        ctx.fillStyle = team.light;
        ctx.fillRect(-r * 0.32, -r * 0.16, r * 0.64, r * 0.32);
      }
      // a non-colour cue: Frostwick's handle is plain, Halloway's carries a dark centre stud
      if (s.team === 'gold') {
        ctx.fillStyle = team.dark;
        ctx.beginPath();
        ctx.arc(0, 0, r * 0.11, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
  }

  drawSweep(match, sweep) {
    // The glow belongs to the delivered stone only; once it leaves play, the glow is gone.
    const stone = match.stones.find(s => s.id === match.deliveredId);
    if (!stone || !stone.live || !stone.moving) return;
    const p = this.toScreen(stone.x, stone.y);
    const r = SHEET.stoneRadius * this.cam.scale;
    const ctx = this.ctx;
    ctx.save();
    for (let i = 0; i < 14; i++) {
      // each bristle breathes on its own smooth wave instead of stepping with the frame clock
      const a = i * (Math.PI * 2 / 14) + this.time * 1.6;
      const r0 = r * 1.2;
      const r1 = r * (1.6 + 0.25 * (1 + Math.sin(this.time * 9 + i * 1.7)) / 2);
      const x0 = p.x + Math.cos(a) * r0;
      const y0 = p.y + Math.sin(a) * r0;
      const x1 = p.x + Math.cos(a) * r1;
      const y1 = p.y + Math.sin(a) * r1;
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.lineTo(x1, y1);
      ctx.strokeStyle = 'rgba(255,255,255,0.5)';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }
    ctx.strokeStyle = COLORS.accent;
    ctx.globalAlpha = 0.6;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(p.x, p.y, r * 1.25, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  drawVignette() {
    const ctx = this.ctx;
    const w = this.w;
    const h = this.h;
    const g = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.35, w / 2, h / 2, Math.max(w, h) * 0.75);
    g.addColorStop(0, 'rgba(0,0,0,0)');
    g.addColorStop(1, 'rgba(0,0,0,0.35)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
  }
}
