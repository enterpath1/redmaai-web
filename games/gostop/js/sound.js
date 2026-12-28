/* 레드마 고스톱 · WebAudio 효과음 (찰진 화투음 · 고 임팩트 + 말굽 갤럽) */
(function (root) {
  'use strict';
  let ctx = null;
  let master = null;
  let enabled = true;
  let unlocked = false;

  function ensure() {
    if (!unlocked) return null;
    if (!ctx) {
      const AC = root.AudioContext || root.webkitAudioContext;
      if (!AC) return null;
      ctx = new AC();
      master = ctx.createGain();
      master.gain.value = 0.85;
      master.connect(ctx.destination);
    }
    if (ctx.state === 'suspended') { try { ctx.resume(); } catch (e) { /* noop */ } }
    return ctx;
  }

  function now() { return ctx.currentTime; }

  function tone(freq, dur, type, gain, slideTo, when, dest) {
    if (!ensure()) return;
    const t0 = (when == null ? now() : when);
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = type || 'sine';
    o.frequency.setValueAtTime(freq, t0);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(Math.max(20, slideTo), t0 + dur);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, gain || 0.2), t0 + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(g); g.connect(dest || master);
    o.start(t0); o.stop(t0 + dur + 0.03);
  }

  function noise(dur, freq, q, gain, when, type, dest) {
    if (!ensure()) return;
    const t0 = (when == null ? now() : when);
    const len = Math.max(1, Math.floor(ctx.sampleRate * dur));
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 1.4);
    const src = ctx.createBufferSource(); src.buffer = buf;
    const f = ctx.createBiquadFilter(); f.type = type || 'bandpass'; f.frequency.value = freq || 1200; f.Q.value = q || 1;
    const g = ctx.createGain();
    g.gain.setValueAtTime(gain || 0.25, t0);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    src.connect(f); f.connect(g); g.connect(dest || master);
    src.start(t0);
  }

  const SFX = {
    click() { tone(720, 0.05, 'triangle', 0.08, 520); },
    select() { tone(880, 0.06, 'triangle', 0.09, 1100); },
    flip() { noise(0.09, 2400, 0.8, 0.12, null, 'highpass'); tone(420, 0.05, 'sine', 0.05, 300); },
    place() { noise(0.07, 900, 1.2, 0.16); tone(180, 0.09, 'sine', 0.12, 110); },
    capture() {
      noise(0.045, 2600, 1.6, 0.34);
      tone(260, 0.08, 'square', 0.1, 120);
      noise(0.09, 1200, 1.0, 0.16, now() + 0.045);
    },
    jjeok() {
      noise(0.04, 3200, 2.0, 0.36);
      tone(660, 0.09, 'triangle', 0.16, 900);
      noise(0.05, 2600, 2.0, 0.3, now() + 0.085);
      tone(990, 0.12, 'triangle', 0.16, 1320, now() + 0.085);
    },
    ddadak() {
      for (let i = 0; i < 3; i++) { noise(0.045, 2800 + i * 500, 2.0, 0.3, now() + i * 0.075); tone(520 + i * 180, 0.08, 'triangle', 0.12, null, now() + i * 0.075); }
    },
    ppuk() {
      tone(150, 0.22, 'sine', 0.38, 55);
      noise(0.16, 500, 0.8, 0.3);
      noise(0.1, 1600, 1.2, 0.14, now() + 0.06);
    },
    jappuk() {
      tone(170, 0.24, 'sine', 0.4, 60);
      noise(0.14, 700, 0.8, 0.3);
      tone(520, 0.16, 'triangle', 0.16, 780, now() + 0.1);
      tone(780, 0.2, 'triangle', 0.16, 1040, now() + 0.2);
    },
    sweep() {
      if (!ensure()) return;
      const t0 = now();
      noise(0.3, 900, 0.6, 0.28, t0, 'bandpass');
      tone(300, 0.3, 'sawtooth', 0.08, 1400, t0);
      noise(0.1, 3000, 1.5, 0.24, t0 + 0.26);
    },
    shake() {
      for (let i = 0; i < 6; i++) { noise(0.045, 1800 + (i % 2) * 900, 1.4, 0.22, now() + i * 0.055); tone(210 + i * 20, 0.05, 'square', 0.07, 160, now() + i * 0.055); }
      tone(330, 0.4, 'triangle', 0.14, 660, now() + 0.3);
    },
    bomb() {
      if (!ensure()) return;
      const t0 = now();
      tone(110, 0.6, 'sine', 0.55, 34, t0);
      noise(0.5, 300, 0.5, 0.5, t0, 'lowpass');
      noise(0.2, 2200, 1, 0.3, t0);
      tone(220, 0.3, 'sawtooth', 0.12, 80, t0 + 0.04);
    },
    godori() {
      if (!ensure()) return;
      const t0 = now();
      const notes = [523.25, 659.25, 783.99, 1046.5, 1318.5];
      notes.forEach((f, i) => {
        tone(f, 0.22, 'triangle', 0.2, null, t0 + i * 0.085);
        tone(f * 2, 0.16, 'sine', 0.07, null, t0 + i * 0.085);
      });
      tone(1568, 0.5, 'triangle', 0.18, 2093, t0 + 0.45);
    },
    go(level) {
      if (!ensure()) return;
      const t0 = now();
      const lv = Math.max(1, Math.min(5, level || 1));
      // 쿵! 하는 임팩트
      tone(120 - lv * 8, 0.55, 'sine', 0.5 + lv * 0.04, 36, t0);
      noise(0.35, 260 + lv * 60, 0.5, 0.4, t0, 'lowpass');
      // 우렁찬 금관 화음 (고 레벨일수록 화음이 두터움)
      const rootN = 196 * Math.pow(2, (lv - 1) / 12);
      [1, 1.25, 1.5, 2].slice(0, lv >= 3 ? 4 : 3).forEach((m, i) => {
        tone(rootN * m, 0.55 + lv * 0.08, 'sawtooth', 0.07 + lv * 0.012, rootN * m * 1.02, t0 + 0.03 + i * 0.03);
        tone(rootN * m * 2, 0.45, 'triangle', 0.06, null, t0 + 0.05 + i * 0.03);
      });
      if (lv >= 3) {
        tone(1568, 0.35, 'triangle', 0.14, 2349, t0 + 0.28);
        tone(2349, 0.5, 'triangle', 0.12, null, t0 + 0.42);
      }
      tone(300, 0.25, 'square', 0.09, 900, t0 + 0.16);
    },
    gallop(durMs, level) {
      if (!ensure()) return;
      const t0 = now();
      const dur = (durMs || 1050) / 1000;
      const lv = Math.max(1, Math.min(5, level || 1));
      // 바람 가르는 소리
      noise(dur, 600, 0.4, 0.22 + lv * 0.03, t0, 'bandpass');
      noise(dur * 0.8, 1800, 0.6, 0.1 + lv * 0.02, t0 + 0.08, 'highpass');
      // 말굽 다그닥 — 갤럽 4박자(다-다-다-다그닥) 반복, 점점 빨라짐
      let t = 0.04;
      let beat = 0;
      const pattern = [0.062, 0.062, 0.062, 0.115];
      while (t < dur - 0.05) {
        const speedUp = 1 - 0.18 * (t / dur);
        const gap = pattern[beat % 4] * speedUp;
        const strong = beat % 4 === 3 || beat % 4 === 0;
        // 말굽 소리: 낮은 탄성 + 딱딱한 클릭
        tone(150 + (beat % 3) * 14, 0.06, 'sine', strong ? 0.3 : 0.2, 70, t0 + t);
        noise(0.035, strong ? 1400 : 1900, 1.2, strong ? 0.24 : 0.15, t0 + t, 'bandpass');
        if (lv >= 3 && beat % 4 === 3) tone(1750, 0.08, 'triangle', 0.07, 2100, t0 + t);
        t += gap; beat++;
      }
      // 도착지의 울림
      noise(0.25, 300, 0.5, 0.22, t0 + dur - 0.06, 'lowpass');
    },
    stop() {
      if (!ensure()) return;
      const t0 = now();
      [392, 523.25, 659.25, 783.99].forEach((f, i) => tone(f, 0.9, 'triangle', 0.16, null, t0 + i * 0.05));
      tone(1046.5, 0.9, 'triangle', 0.14, null, t0 + 0.22);
    },
    win() {
      if (!ensure()) return;
      const t0 = now();
      const seq = [523.25, 659.25, 783.99, 1046.5, 1318.5, 1567.98];
      seq.forEach((f, i) => {
        tone(f, 0.34, 'triangle', 0.2, null, t0 + i * 0.11);
        tone(f / 2, 0.3, 'sine', 0.1, null, t0 + i * 0.11);
      });
      [1046.5, 1318.5, 1567.98, 2093].forEach(f => tone(f, 0.9, 'triangle', 0.1, null, t0 + 0.72));
      noise(0.4, 5000, 0.8, 0.12, t0 + 0.68, 'highpass');
    },
    lose() {
      if (!ensure()) return;
      const t0 = now();
      [440, 392, 329.63, 261.63].forEach((f, i) => tone(f, 0.45, 'triangle', 0.16, null, t0 + i * 0.17));
    },
    nagari() {
      if (!ensure()) return;
      const t0 = now();
      tone(330, 0.35, 'triangle', 0.16, 294, t0);
      tone(294, 0.5, 'triangle', 0.14, 247, t0 + 0.28);
    },
    coin() {
      if (!ensure()) return;
      const t0 = now();
      tone(1318.5, 0.12, 'triangle', 0.16, null, t0);
      tone(1760, 0.22, 'triangle', 0.16, null, t0 + 0.07);
      tone(2093, 0.3, 'triangle', 0.12, null, t0 + 0.14);
    }
  };

  root.GostopSound = {
    play(name, a, b) {
      if (!enabled) return;
      try { if (SFX[name]) SFX[name](a, b); } catch (e) { /* audio must never break the game */ }
    },
    unlock() { unlocked = true; const c = ensure(); if (c && c.state === 'suspended') { try { c.resume(); } catch (e) { /* noop */ } } },
    setEnabled(v) { enabled = !!v; },
    isEnabled() { return enabled; }
  };
})(typeof window !== 'undefined' ? window : this);
