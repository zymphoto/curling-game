// input.js — mouse, wheel and keyboard, mapped into the 1280x800 stage space.
// It only reports what is happening; main.js decides what each action means.

import { STAGE } from './camera.js';

export const RINK_AREA = { left: 252, right: 1028, top: 0, bottom: 800 };

export function attachInput({ canvas, handlers = {} }) {
  const pointer = { x: 640, y: 400, inside: false, down: false, insideRink: false };
  const keys = new Set();

  function toStage(e) {
    const rect = canvas.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * STAGE.w;
    const y = ((e.clientY - rect.top) / rect.height) * STAGE.h;
    return { x, y };
  }

  function refresh(e) {
    const p = toStage(e);
    pointer.x = p.x;
    pointer.y = p.y;
    pointer.inside = p.x >= 0 && p.x <= STAGE.w && p.y >= 0 && p.y <= STAGE.h;
    pointer.insideRink = p.x >= RINK_AREA.left && p.x <= RINK_AREA.right && p.y >= RINK_AREA.top && p.y <= RINK_AREA.bottom;
  }

  const onMove = (e) => {
    refresh(e);
    handlers.move?.(pointer, e);
  };

  const onDown = (e) => {
    if (e.button !== undefined && e.button !== 0) return;
    refresh(e);
    pointer.down = true;
    handlers.down?.(pointer, e);
  };

  const onUp = () => {
    if (!pointer.down) return;
    pointer.down = false;
    handlers.up?.(pointer);
  };

  const onWheel = (e) => {
    refresh(e);
    handlers.wheel?.(e.deltaY, pointer, e);
    e.preventDefault();
  };

  const onKeyDown = (e) => {
    if (['Space', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.code)) e.preventDefault();
    const fresh = !keys.has(e.code);
    keys.add(e.code);
    if (fresh) handlers.key?.(e.code, e, true);
  };

  const onKeyUp = (e) => {
    keys.delete(e.code);
    handlers.key?.(e.code, e, false);
  };

  const onBlur = () => {
    keys.clear();
    pointer.down = false;
  };

  const onLeave = () => {
    pointer.inside = false;
    pointer.insideRink = false;
  };

  const onEnter = (e) => refresh(e);

  canvas.addEventListener('mousemove', onMove);
  canvas.addEventListener('mouseenter', onEnter);
  canvas.addEventListener('mouseleave', onLeave);
  canvas.addEventListener('mousedown', onDown);
  canvas.addEventListener('wheel', onWheel, { passive: false });
  window.addEventListener('mouseup', onUp);
  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('blur', onBlur);
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());

  return {
    pointer,
    keys,
    destroy() {
      canvas.removeEventListener('mousemove', onMove);
      canvas.removeEventListener('mouseenter', onEnter);
      canvas.removeEventListener('mouseleave', onLeave);
      canvas.removeEventListener('mousedown', onDown);
      canvas.removeEventListener('wheel', onWheel);
      window.removeEventListener('mouseup', onUp);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    },
  };
}
