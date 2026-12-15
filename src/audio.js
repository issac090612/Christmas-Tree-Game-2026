/**
 * The Christmas Tree's score and foley are synthesized, not sampled — a small
 * generative winter nocturne: wind in the glass, a breathing pad in
 * B minor, far-off glass bells, and snow that squeaks underfoot.
 */

const NOTE = (m) => 440 * Math.pow(2, (m - 69) / 12);
const CHORDS = [
  { root: 47, notes: [47, 50, 54, 57, 61] }, // Bm9
  { root: 43, notes: [43, 47, 50, 54, 57] }, // Gmaj9
  { root: 38, notes: [38, 45, 50, 54, 64] }, // Dadd9
  { root: 45, notes: [45, 52, 57, 61, 64] }, // Aadd9
  { root: 42, notes: [42, 49, 54, 57, 61] }, // F#m11-ish
  { root: 40, notes: [40, 47, 52, 55, 62] }, // Em9
];
const BELL_SCALE = [74, 76, 78, 81, 83, 86, 88, 90]; // D major pentatonic

export class Soundscape {
  constructor() {
    this.ctx = null;
    this.enabled = true;
    this.started = false;
    this.chordIndex = 0;
    this.nextChord = 0;
    this.nextTwinkle = 0;
    this.windLevel = 0.5;
    this.intensity = 0;
    this.master = null;
  }

  get ready() {
    return !!this.ctx;
  }

  async init() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') await this.ctx.resume();
      return;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const ctx = new AC();
    this.ctx = ctx;

    this.master = ctx.createGain();
    this.master.gain.value = this.enabled ? 0.86 : 0;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -16;
    comp.knee.value = 22;
    comp.ratio.value = 3;
    comp.attack.value = 0.01;
    comp.release.value = 0.35;
    this.master.connect(comp);
    comp.connect(ctx.destination);

    // reverb for the glass-world
    this.reverb = ctx.createConvolver();
    this.reverb.buffer = this.makeImpulse(3.8, 2.3);
    this.wet = ctx.createGain();
    this.wet.gain.value = 0.55;
    this.reverb.connect(this.wet);
    this.wet.connect(this.master);
    this.dry = ctx.createGain();
    this.dry.gain.value = 1.0;
    this.dry.connect(this.master);

    // shared noise buffer
    this.noiseBuffer = this.makeNoise(4.2);

    // buses
    this.musicBus = ctx.createGain();
    this.musicBus.gain.value = 0.9;
    this.musicDry = ctx.createGain();
    this.musicDry.gain.value = 0.6;
    this.musicWet = ctx.createGain();
    this.musicWet.gain.value = 0.75;
    this.musicBus.connect(this.musicDry).connect(this.dry);
    this.musicBus.connect(this.musicWet).connect(this.reverb);

    this.sfxBus = ctx.createGain();
    this.sfxBus.gain.value = 0.9;
    this.sfxDry = ctx.createGain();
    this.sfxDry.gain.value = 0.85;
    this.sfxWet = ctx.createGain();
    this.sfxWet.gain.value = 0.7;
    this.sfxBus.connect(this.sfxDry).connect(this.dry);
    this.sfxBus.connect(this.sfxWet).connect(this.reverb);

    // low pad filter
    this.padFilter = ctx.createBiquadFilter();
    this.padFilter.type = 'lowpass';
    this.padFilter.frequency.value = 1300;
    this.padFilter.Q.value = 0.4;
    this.padGain = ctx.createGain();
    this.padGain.gain.value = 0.5;
    this.padFilter.connect(this.padGain);
    this.padGain.connect(this.musicBus);
    // slow filter breathing
    const filterLfo = ctx.createOscillator();
    filterLfo.frequency.value = 0.045;
    const filterLfoGain = ctx.createGain();
    filterLfoGain.gain.value = 360;
    filterLfo.connect(filterLfoGain).connect(this.padFilter.frequency);
    filterLfo.start();

    this.startWind();
    this.nextChord = ctx.currentTime + 1.0;
    this.nextTwinkle = ctx.currentTime + 3.0;
    this.started = true;
  }

  makeNoise(duration = 2) {
    const ctx = this.ctx;
    const len = Math.floor(ctx.sampleRate * duration);
    const buf = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      let last = 0;
      for (let i = 0; i < len; i++) {
        const white = Math.random() * 2 - 1;
        last = (last + 0.02 * white) / 1.02;
        d[i] = white * 0.6 + last * 3.2;
      }
    }
    return buf;
  }

  makeImpulse(duration, decay) {
    const ctx = this.ctx;
    const rate = ctx.sampleRate;
    const len = Math.floor(rate * duration);
    const buf = ctx.createBuffer(2, len, rate);
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      for (let i = 0; i < len; i++) {
        const t = i / len;
        const env = Math.pow(1 - t, decay) * (1 - Math.exp(-t * 90));
        d[i] = (Math.random() * 2 - 1) * env;
      }
      // soften the tail with a tiny one-pole lowpass
      let prev = 0;
      for (let i = 0; i < len; i++) {
        prev += (d[i] - prev) * 0.34;
        d[i] = prev * 1.7;
      }
    }
    return buf;
  }

  startWind() {
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    src.loop = true;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 520;
    bp.Q.value = 0.55;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 1400;
    const gain = ctx.createGain();
    gain.gain.value = 0.085;
    src.connect(bp).connect(lp).connect(gain);
    gain.connect(this.dry);
    const wetSend = ctx.createGain();
    wetSend.gain.value = 0.18;
    gain.connect(wetSend).connect(this.reverb);

    // slow breathing of the wind
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 0.06;
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = 0.035;
    lfo.connect(lfoGain).connect(gain.gain);
    const lfo2 = ctx.createOscillator();
    lfo2.frequency.value = 0.11;
    const lfo2Gain = ctx.createGain();
    lfo2Gain.gain.value = 160;
    lfo2.connect(lfo2Gain).connect(bp.frequency);
    lfo.start();
    lfo2.start();
    src.start();
    this.windGain = gain;

    // fine, high glassy hiss
    const src2 = ctx.createBufferSource();
    src2.buffer = this.noiseBuffer;
    src2.loop = true;
    src2.playbackRate.value = 2.3;
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 2600;
    const g2 = ctx.createGain();
    g2.gain.value = 0.011;
    src2.connect(hp).connect(g2).connect(this.dry);
    src2.start();
  }

  scheduleChord() {
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const chord = CHORDS[this.chordIndex % CHORDS.length];
    const dur = 10.5;
    const attack = 3.4;
    const release = 5.2;
    this.chordIndex++;
    const mainGain = 0.03 + this.intensity * 0.012;
    chord.notes.forEach((m, i) => {
      // main warm body
      this.padVoice(NOTE(m), now, dur, mainGain * (i === 0 ? 1.15 : 1), attack, release, i % 2 === 0 ? 'sine' : 'triangle', -6 + i * 2.1);
      // a soft octave shimmer
      if (i >= 2) {
        this.padVoice(NOTE(m + 12), now + 0.35, dur - 0.5, mainGain * 0.2, attack + 0.6, release, 'sine', 4 - i * 1.3);
      }
    });
    // low root, gently swelling
    this.padVoice(NOTE(chord.root - 12), now, dur + 1.2, mainGain * 0.95, 2.8, 5.8, 'sine', 0);
    this.nextChord = now + dur - 2.2;
  }

  padVoice(freq, start, dur, gain, attack, release, type = 'sine', detune = 0) {
    const ctx = this.ctx;
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.value = freq;
    osc.detune.value = detune + (Math.random() - 0.5) * 5;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, start);
    g.gain.linearRampToValueAtTime(gain, start + attack);
    g.gain.setValueAtTime(gain, start + Math.max(attack + 0.1, dur - release));
    g.gain.exponentialRampToValueAtTime(0.0001, start + dur);
    osc.connect(g).connect(this.padFilter);
    osc.start(start);
    osc.stop(start + dur + 0.1);
    osc.onended = () => {
      try {
        g.disconnect();
        osc.disconnect();
      } catch (e) {
        /* noop */
      }
    };
  }

  twinkle() {
    const ctx = this.ctx;
    if (!ctx) return;
    const now = ctx.currentTime + 0.02;
    const m = BELL_SCALE[Math.floor(Math.random() * BELL_SCALE.length)] + (Math.random() < 0.3 ? 12 : 0);
    this.bell(m, now, 0.018 + Math.random() * 0.015, 2.6, Math.random() * 1.2 - 0.6, true);
    if (Math.random() < 0.35) {
      const m2 = BELL_SCALE[Math.floor(Math.random() * BELL_SCALE.length)];
      this.bell(m2, now + 0.16 + Math.random() * 0.3, 0.012, 2.0, Math.random() * 1.2 - 0.6, true);
    }
    this.nextTwinkle = now + 1.8 + Math.random() * 3.8;
  }

  /** A soft glass-bell voice. */
  bell(midi, time, gain = 0.06, decay = 2.2, pan = 0, wetOnly = false) {
    const ctx = this.ctx;
    if (!ctx) return;
    const freq = NOTE(midi);
    const out = wetOnly ? this.musicBus : this.sfxBus;
    const partials = [
      [1, 1.0, 1.0],
      [2.01, 0.34, 0.62],
      [3.02, 0.16, 0.42],
      [4.17, 0.08, 0.28],
    ];
    for (const [ratio, amp, decMul] of partials) {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.value = freq * ratio;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, time);
      g.gain.linearRampToValueAtTime(gain * amp, time + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, time + decay * decMul);
      const panner = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
      if (panner) {
        panner.pan.value = pan;
        osc.connect(g).connect(panner).connect(out);
      } else {
        osc.connect(g).connect(out);
      }
      osc.start(time);
      osc.stop(time + decay + 0.1);
      osc.onended = () => {
        try {
          g.disconnect();
          osc.disconnect();
          if (panner) panner.disconnect();
        } catch (e) {
          /* noop */
        }
      };
    }
  }

  noiseSweep({ type = 'bandpass', f0 = 600, f1 = 1400, q = 0.8, dur = 0.3, gain = 0.08, pan = 0, bus = null, when = 0, rate = 1 }) {
    const ctx = this.ctx;
    if (!ctx) return;
    const t = ctx.currentTime + when;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    src.loop = true;
    src.playbackRate.value = rate;
    const filt = ctx.createBiquadFilter();
    filt.type = type;
    filt.Q.value = q;
    filt.frequency.setValueAtTime(f0, t);
    filt.frequency.exponentialRampToValueAtTime(Math.max(30, f1), t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(gain, t + Math.min(0.04, dur * 0.35));
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    const out = bus || this.sfxBus;
    src.connect(filt).connect(g).connect(out);
    src.start(t, Math.random() * 2);
    src.stop(t + dur + 0.05);
    src.onended = () => {
      try {
        g.disconnect();
        filt.disconnect();
      } catch (e) {
        /* noop */
      }
    };
  }

  tone({ freq = 440, type = 'sine', dur = 0.3, gain = 0.08, pan = 0, attack = 0.008, slideTo = null, bus = null, when = 0, decay = true }) {
    const ctx = this.ctx;
    if (!ctx) return;
    const t = ctx.currentTime + when;
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(gain, t + attack);
    if (decay) {
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    } else {
      g.gain.setValueAtTime(gain, t + dur * 0.55);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    }
    const panner = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
    const out = bus || this.sfxBus;
    if (panner) {
      panner.pan.value = pan;
      osc.connect(g).connect(panner).connect(out);
    } else {
      osc.connect(g).connect(out);
    }
    osc.start(t);
    osc.stop(t + dur + 0.05);
    osc.onended = () => {
      try {
        g.disconnect();
        osc.disconnect();
        if (panner) panner.disconnect();
      } catch (e) {
        /* noop */
      }
    };
  }

  /* ------------------------- public controls ------------------------- */

  async start() {
    await this.init();
    if (!this.ctx) return;
    if (this.ctx.state === 'suspended') await this.ctx.resume();
    this.started = true;
  }

  setEnabled(on) {
    this.enabled = on;
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.master.gain.cancelScheduledValues(t);
    this.master.gain.setTargetAtTime(on ? 0.86 : 0.0, t, 0.12);
  }

  setIntensity(v) {
    this.intensity = v;
  }

  update() {
    if (!this.ctx || !this.started) return;
    const now = this.ctx.currentTime;
    if (now >= this.nextChord) this.scheduleChord();
    if (now >= this.nextTwinkle) this.twinkle();
  }

  /* ------------------------------ SFX ------------------------------ */

  step(speed = 2.5) {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    const pan = (Math.random() - 0.5) * 0.5;
    this.noiseSweep({ type: 'bandpass', f0: 900 + Math.random() * 500, f1: 380, q: 1.1, dur: 0.11, gain: 0.03 + Math.min(0.025, speed * 0.006), pan, rate: 1.5 + Math.random() * 0.4 });
    this.noiseSweep({ type: 'highpass', f0: 3200, f1: 2400, q: 0.6, dur: 0.055, gain: 0.012, pan, rate: 2.2 });
    this.tone({ freq: 130 + Math.random() * 30, type: 'sine', dur: 0.09, gain: 0.022, pan });
  }

  jump() {
    if (!this.ctx) return;
    this.noiseSweep({ f0: 300, f1: 2400, q: 0.9, dur: 0.38, gain: 0.075, rate: 1.1 });
    this.noiseSweep({ f0: 120, f1: 60, q: 0.6, dur: 0.32, gain: 0.09, rate: 0.7 });
    this.bell(86, this.ctx.currentTime + 0.04, 0.025, 1.5, 0.3);
    this.bell(90, this.ctx.currentTime + 0.12, 0.018, 1.3, -0.3);
    this.tone({ freq: 150, slideTo: 78, dur: 0.3, gain: 0.05, type: 'sine' });
  }

  snowWhoosh() {
    if (!this.ctx) return;
    this.noiseSweep({ f0: 240, f1: 1900, q: 0.65, dur: 0.85, gain: 0.05, rate: 0.85 });
    this.noiseSweep({ f0: 1700, f1: 500, q: 0.55, dur: 0.95, gain: 0.03, rate: 1.3 });
  }

  land(power = 1) {
    if (!this.ctx) return;
    const p = Math.min(1.3, Math.max(0.5, power));
    this.tone({ freq: 98, slideTo: 52, dur: 0.22, gain: 0.11 * p, type: 'sine' });
    this.noiseSweep({ type: 'lowpass', f0: 520, f1: 130, q: 0.7, dur: 0.24, gain: 0.075 * p, rate: 0.8 });
    for (let i = 0; i < 3; i++) {
      this.noiseSweep({ f0: 1300 + i * 500, f1: 450, q: 1.2, dur: 0.12, gain: 0.014, when: 0.015 + i * 0.025, rate: 1.7 });
    }
  }

  push(power = 1) {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    const p = Math.min(1.4, Math.max(0.5, power));
    // woody give + deep thump
    const osc = this.ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(64, now);
    osc.frequency.exponentialRampToValueAtTime(46, now + 0.26);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(0.13 * p, now + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.42);
    osc.connect(g).connect(this.sfxBus);
    osc.start(now);
    osc.stop(now + 0.5);
    // creaking snow-laden boughs
    this.noiseSweep({ f0: 440, f1: 180, q: 1.8, dur: 0.28, gain: 0.055 * p, rate: 0.55 });
    this.noiseSweep({ f0: 900, f1: 2200, q: 0.7, dur: 0.36, gain: 0.032 * p, when: 0.02, rate: 1.25 });
    // cascading glass bauble bells
    const scale = [86, 88, 90, 93, 95, 98];
    const n = 4 + Math.floor(Math.random() * 3);
    for (let i = 0; i < n; i++) {
      this.bell(scale[Math.floor(Math.random() * scale.length)], now + 0.045 + i * 0.055 + Math.random() * 0.04, 0.02 + Math.random() * 0.015, 1.2 + Math.random() * 0.9, Math.random() * 1.2 - 0.6);
    }
    // snow sliding off in a hush
    this.noiseSweep({ type: 'highpass', f0: 2200, f1: 900, q: 0.4, dur: 0.65, gain: 0.017, when: 0.12, rate: 1.05 });
  }

  /** A full snowglobe shake: a rolling low swell, swirling glass, and bauble clatter. */
  globeShake(strength = 1) {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    const p = Math.min(1.35, Math.max(0.55, strength));
    // rolling water-and-glass boom
    this.tone({ freq: 64, slideTo: 38, dur: 1.8, gain: 0.08 * p, type: 'sine', attack: 0.05 });
    this.tone({ freq: 43, slideTo: 31, dur: 2.0, gain: 0.055 * p, type: 'triangle', attack: 0.12, when: 0.08 });
    // a swirling curtain of snow
    this.noiseSweep({ f0: 300, f1: 170, q: 0.6, dur: 2.0, gain: 0.055 * p, when: 0.03, rate: 0.7 });
    this.noiseSweep({ f0: 900, f1: 2400, q: 0.55, dur: 1.65, gain: 0.03 * p, when: 0.08, rate: 1.1 });
    this.noiseSweep({ type: 'highpass', f0: 2500, f1: 900, q: 0.4, dur: 1.9, gain: 0.014 * p, when: 0.2, rate: 1.4 });
    this.noiseSweep({ type: 'bandpass', f0: 430, f1: 290, q: 1.2, dur: 1.15, gain: 0.035 * p, when: 0.28, rate: 0.9 });
    // the ornaments answer with a cascade of little glass bells
    const scale = [86, 88, 90, 93, 95, 98, 102];
    for (let i = 0; i < 7; i++) {
      this.bell(
        scale[Math.floor(Math.random() * scale.length)],
        now + 0.12 + i * 0.19 + Math.random() * 0.08,
        0.016 + Math.random() * 0.015,
        1.7 + Math.random() * 1.1,
        Math.random() * 1.2 - 0.6
      );
    }
    for (let i = 0; i < 4; i++) {
      this.noiseSweep({ type: 'highpass', f0: 3300, f1: 2200, q: 0.8, dur: 0.09, gain: 0.011 * p, when: 0.5 + i * 0.34, rate: 1.8 });
    }
  }

  /** A slow magical shimmer when the exhibition tour begins. */
  tour() {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    this.noiseSweep({ f0: 320, f1: 1700, q: 0.6, dur: 2.8, gain: 0.04, rate: 0.7 });
    [78, 81, 86, 90, 93, 98].forEach((m, i) => {
      this.bell(m, now + 0.22 + i * 0.24, 0.034, 3.4, Math.sin(i * 1.3) * 0.55);
    });
    this.tone({ freq: NOTE(50), type: 'sine', dur: 5.0, gain: 0.03, attack: 1.2, decay: false });
  }

  collect(count = 0) {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    const base = count * 2;
    const notes = [BELL_SCALE[base % 8], BELL_SCALE[(base + 2) % 8] + (base > 4 ? 12 : 0), BELL_SCALE[(base + 4) % 8] + 12];
    notes.forEach((m, i) => this.bell(m, now + i * 0.085, 0.075, 2.4, (i - 1) * 0.3));
    this.bell(notes[0] - 12, now, 0.045, 2.8, 0);
    this.noiseSweep({ f0: 3600, f1: 5200, q: 1.4, dur: 0.35, gain: 0.012, rate: 2.0 });
  }

  awaken() {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    this.noiseSweep({ f0: 180, f1: 2400, q: 0.5, dur: 2.4, gain: 0.06, rate: 0.7 });
    const arp = [74, 78, 81, 86, 88, 90, 93, 98, 102];
    arp.forEach((m, i) => {
      this.bell(m, now + 0.25 + i * 0.17, 0.065, 3.6, Math.sin(i * 1.7) * 0.6);
      this.bell(m - 12, now + 0.25 + i * 0.17, 0.035, 4.0, -Math.sin(i * 1.7) * 0.5);
    });
    [50, 57, 62, 66, 69].forEach((m, i) => {
      this.tone({ freq: NOTE(m), type: 'sine', dur: 5.5, gain: 0.035, attack: 1.2, decay: false, when: 0.1 * i });
      this.tone({ freq: NOTE(m + 12), type: 'sine', dur: 4.5, gain: 0.018, attack: 1.6, decay: false, when: 0.2 + 0.1 * i });
    });
    this.tone({ freq: 72, slideTo: 40, dur: 0.9, gain: 0.09, type: 'sine' });
  }

  dive() {
    if (!this.ctx) return;
    this.noiseSweep({ f0: 180, f1: 2600, q: 0.6, dur: 1.5, gain: 0.065, rate: 0.75 });
    this.noiseSweep({ type: 'highpass', f0: 1900, f1: 700, q: 0.5, dur: 1.8, gain: 0.02, rate: 1.4, when: 0.5 });
    this.bell(86, this.ctx.currentTime + 1.05, 0.03, 2.4, 0.3);
    this.bell(93, this.ctx.currentTime + 1.3, 0.026, 2.2, -0.4);
  }

  ui() {
    if (!this.ctx) return;
    this.bell(93, this.ctx.currentTime, 0.028, 0.8, 0.1);
    this.noiseSweep({ f0: 2400, f1: 3400, q: 1.5, dur: 0.06, gain: 0.012, rate: 2.2 });
  }
}
