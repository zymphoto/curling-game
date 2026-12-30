// audio.js — every sound is synthesised in the browser with WebAudio: no audio
// files, no network. Stone clacks, board thuds, the broom's hiss and the end bell.

export function createAudio() {
  let ctx = null;
  let master = null;
  let noiseBuf = null;
  let sweepGain = null;
  let sweepFilter = null;
  let muted = false;
  const MASTER = 0.55;

  function ensure() {
    if (ctx) return ctx;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    try {
      ctx = new AC();
    } catch {
      return null;
    }
    master = ctx.createGain();
    master.gain.value = muted ? 0 : MASTER;
    master.connect(ctx.destination);

    noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const data = noiseBuf.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;

    // looping broom hiss, silent until the player sweeps
    const src = ctx.createBufferSource();
    src.buffer = noiseBuf;
    src.loop = true;
    sweepFilter = ctx.createBiquadFilter();
    sweepFilter.type = 'bandpass';
    sweepFilter.frequency.value = 1500;
    sweepFilter.Q.value = 0.6;
    sweepGain = ctx.createGain();
    sweepGain.gain.value = 0;
    src.connect(sweepFilter);
    sweepFilter.connect(sweepGain);
    sweepGain.connect(master);
    src.start();
    return ctx;
  }

  function noiseBurst({ dur = 0.2, gain = 0.2, type = 'lowpass', from = 2000, to = 400, q = 0.8, attack = 0.005 }) {
    if (!ensure()) return;
    const t = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = noiseBuf;
    src.loop = true;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.Q.value = q;
    f.frequency.setValueAtTime(from, t);
    f.frequency.exponentialRampToValueAtTime(Math.max(40, to), t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(gain, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f);
    f.connect(g);
    g.connect(master);
    src.start(t);
    src.stop(t + dur + 0.05);
  }

  function tone({ freq = 440, dur = 0.2, gain = 0.2, type = 'sine', slideTo = null, delay = 0 }) {
    if (!ensure()) return;
    const t = ctx.currentTime + delay;
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(Math.max(30, slideTo), t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(gain, t + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g);
    g.connect(master);
    o.start(t);
    o.stop(t + dur + 0.05);
  }

  return {
    unlock() {
      const c = ensure();
      if (c && c.state === 'suspended') c.resume().catch(() => {});
    },
    isMuted() {
      return muted;
    },
    setMuted(m) {
      muted = !!m;
      if (master && ctx) master.gain.setTargetAtTime(muted ? 0 : MASTER, ctx.currentTime, 0.03);
      return muted;
    },
    toggleMute() {
      return this.setMuted(!muted);
    },
    sweep(on, level = 1) {
      if (!ensure()) return;
      const t = ctx.currentTime;
      sweepGain.gain.setTargetAtTime(on ? 0.3 * level : 0, t, on ? 0.05 : 0.12);
      sweepFilter.frequency.setTargetAtTime(on ? 1900 : 1100, t, 0.1);
    },
    release() {
      noiseBurst({ dur: 0.5, gain: 0.22, type: 'lowpass', from: 900, to: 160 });
      tone({ freq: 120, dur: 0.25, gain: 0.08, type: 'sine', slideTo: 70 });
    },
    stone(speed = 1) {
      const v = Math.max(0.12, Math.min(1, speed / 3.2));
      tone({ freq: 420 + Math.random() * 80, dur: 0.09, gain: 0.3 * v, type: 'triangle', slideTo: 260 });
      tone({ freq: 880 + Math.random() * 160, dur: 0.05, gain: 0.16 * v, type: 'square', slideTo: 600 });
      noiseBurst({ dur: 0.06, gain: 0.22 * v, type: 'bandpass', from: 2600, to: 900, q: 1.2 });
    },
    board(speed = 1) {
      const v = Math.max(0.1, Math.min(1, speed / 3));
      tone({ freq: 110, dur: 0.22, gain: 0.32 * v, type: 'sine', slideTo: 55 });
      noiseBurst({ dur: 0.12, gain: 0.14 * v, type: 'lowpass', from: 600, to: 120 });
    },
    out() {
      noiseBurst({ dur: 0.45, gain: 0.14, type: 'lowpass', from: 700, to: 90 });
      tone({ freq: 260, dur: 0.4, gain: 0.1, type: 'sine', slideTo: 70 });
    },
    bell() {
      tone({ freq: 659.25, dur: 1.6, gain: 0.16, type: 'sine' });
      tone({ freq: 987.77, dur: 1.3, gain: 0.1, type: 'sine', delay: 0.02 });
      tone({ freq: 1318.5, dur: 1.0, gain: 0.06, type: 'sine', delay: 0.04 });
    },
    click() {
      tone({ freq: 760, dur: 0.05, gain: 0.08, type: 'sine', slideTo: 980 });
    },
    cheer() {
      noiseBurst({ dur: 1.4, gain: 0.1, type: 'bandpass', from: 700, to: 1400, q: 0.4, attack: 0.25 });
      tone({ freq: 523.25, dur: 0.9, gain: 0.1, type: 'triangle' });
      tone({ freq: 659.25, dur: 0.9, gain: 0.09, type: 'triangle', delay: 0.12 });
      tone({ freq: 783.99, dur: 1.2, gain: 0.09, type: 'triangle', delay: 0.24 });
    },
  };
}
