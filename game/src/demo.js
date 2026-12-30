// demo.js — scripted scenes for screenshots and for anyone who wants to link to a
// particular moment: ?shot=aim | sweep | takeout | end | final  (&seed=N).
// The script plays a real match with the AI brain, then freezes at the moment.

import { PHASE } from './game.js';
import { chooseAiShot } from './ai.js';
import { FAR_TEE, SHEET } from './config.js';
import { inHouse } from './sheet.js';

export function parseDemo(search = window.location.search) {
  const params = new URLSearchParams(search);
  const shot = params.get('shot');
  if (!shot) return null;
  return {
    shot,
    seed: (Number(params.get('seed')) || 20261230) >>> 0,
    ends: Number(params.get('ends')) || 4,
    difficulty: params.get('difficulty') || 'club',
    mode: params.get('mode') || 'ai',
  };
}

function inHouseCount(match) {
  return match.stones.filter((s) => inHouse(s)).length;
}

/** Where the pointer should sit for a given aim, so the reticle matches the dial. */
export function pointerFor(angle, weightF) {
  const deg = (angle * 180) / Math.PI;
  return {
    x: 640 + (deg / 6.5) * 388,
    y: 772 - weightF * 720,
    inside: true,
    insideRink: true,
    down: false,
  };
}

export function createDemo(spec) {
  const state = { done: false, after: 0, steps: 0, reason: '' };
  return {
    spec,
    state,
    pointer: null,
    /** Advance the scripted match by one step. Returns true once the scene is frozen. */
    step(match, dt) {
      if (state.done) return true;
      state.steps++;
      const shot = spec.shot;

      if (match.phase === PHASE.MATCH_OVER) {
        state.done = true;
        state.reason = 'matchOver';
        return true;
      }

      if (match.phase === PHASE.AIM) {
        const plan = chooseAiShot(match, match.turn);
        match.setAim({ angle: plan.angle, weightF: plan.weightF, spin: plan.spin });
        if ((shot === 'aim' || shot === 'sweep') && !match.inDrawOff && match.turn === 'red') {
          // the scripted Frostwick skip likes to draw: it fills the house for the camera
          const k = match.throwIndex;
          const spin = k % 4 < 2 ? 1 : -1;
          const spread = ((k * 37) % 7) / 7 - 0.5;
          const angle = (-spin * (1.55 + spread * 0.9) * Math.PI) / 180;
          const weightF = 0.462 + ((k * 13) % 5) * 0.006;
          match.setAim({ angle, weightF, spin });
        }
        if (
          shot === 'aim' &&
          match.endNumber >= 2 &&
          match.throwIndex >= 6 &&
          inHouseCount(match) >= 3
        ) {
          // a pretty shot to frame: a come-around draw to the button
          const spin = 1;
          const weightF = 0.468;
          const angle = (-1.62 * Math.PI) / 180;
          match.setAim({ angle, weightF, spin });
          this.pointer = pointerFor(angle, weightF);
          state.done = true;
          state.reason = 'aim';
          return true;
        }
        match.deliver();
      } else if (match.phase === PHASE.SLIDE) {
        const s = match.shot;
        const stone = match.currentStone();
        if (s && !s.isAI && stone) {
          let want;
          if (shot === 'sweep') {
            want = stone.y > 13.2 && stone.y < 27.6;
          } else {
            const g = s.ghost;
            want = !!g && !g.hit && g.stop.y < FAR_TEE - 0.05 && stone.y > 9 && stone.y < 28.2;
          }
          match.setSweeping(want);
        }
        if (
          shot === 'sweep' &&
          s &&
          !s.isAI &&
          stone &&
          match.endNumber >= 2 &&
          inHouseCount(match) >= 3 &&
          stone.y >= 25.3 &&
          s.sweepLevel > 0.9 &&
          s.sweeping
        ) {
          state.done = true;
          state.reason = 'sweep';
          return true;
        }
        if (shot === 'takeout' && state.after > 0 && match.shot?.stoneId) {
          state.after -= dt;
          if (state.after <= 0) {
            state.done = true;
            state.reason = 'takeout';
            return true;
          }
        }
      } else if (match.phase === PHASE.END_SUMMARY) {
        if (
          shot === 'end' &&
          match.endResult &&
          !match.endResult.drawOff &&
          ((match.endResult.points >= 2 && match.endNumber >= 2) || (match.endResult.points >= 1 && match.endNumber >= 3))
        ) {
          state.done = true;
          state.reason = 'end';
          return true;
        }
        match.continueAfterEnd();
        return false;
      }

      const before = match.events.length;
      match.update(dt);
      if (shot === 'takeout' && state.after <= 0) {
        const sid = match.shot?.stoneId;
        for (let i = before; i < match.events.length; i++) {
          const e = match.events[i];
          if (e.type !== 'stone' || e.speed < 1.4) continue;
          if (e.a.id !== sid && e.b.id !== sid) continue;
          // the shooter buries into a stone that is sitting in the house
          if (match.endNumber < 2 || inHouseCount(match) < 3) continue;
          if (Math.abs(e.x) > 1.85 || Math.abs(e.y - FAR_TEE) > 1.9) continue;
          state.after = 0.1;
          break;
        }
      }
      return state.done;
    },
  };
}
