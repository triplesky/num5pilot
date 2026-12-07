// @ts-nocheck
// Music and sound. Ported 1:1 from the original.
// See README.md in this folder for conventions.
//
// Contents: note helpers and the SONG sections · the AudioEngine: audio graph, engine/propeller/
// wind/water noise loops, instruments (pluck, music box, flute, reed) and every sound effect.

/** MIDI note number -> frequency in Hz. */
const midiToFreq = (i) => 440 * 2 ** ((i - 69) / 12);

/** Note-name helpers: 'F#4' -> MIDI number, and a tune line into a list of notes (null = rest). */
const NOTE_SEMITONES = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

const noteToMidi = (i) => NOTE_SEMITONES[i[0]] + (i[1] === '#' ? 1 : 0) + 12 * (+i[i.length - 1] + 1);

const parseTune = (i) =>
  i
    .trim()
    .split(/\s+/)
    .map((t) => (t === '.' ? null : noteToMidi(t)));

/**
 * The soundtrack as sections, each starting at a course position `at`:
 *   ch    chord progression (root + three upper notes)
 *   tune  melody, one line per bar, eight eighth-notes per line
 *   lead  1 flute · 2 music box · 3 plucked strings · 4 reed with a pluck doubling
 *   arp   1 / 2 arpeggio density · pad level · swell (noise rise) · shake (shaker) · drum · bass · bell
 */
export const SONG = [
  {
    at: -9,
    ch: ['D2 F#4 A4 D5', 'G2 G4 B4 D5'],
    tune: ['A5 . . . F#5 . . .', 'B5 . . . A5 . . .'],
    lead: 2,
    arp: 1,
    pad: 0.5,
  },
  {
    at: -3.2,
    ch: ['D2 F#4 A4 D5', 'G2 G4 B4 D5'],
    tune: ['A5 . F#5 A5 B5 . A5 .', 'D6 . B5 A5 F#5 . E5 F#5'],
    lead: 1,
    arp: 1,
    pad: 0.7,
    shake: 1,
  },
  {
    at: 3.6,
    ch: ['E2 G4 B4 E5', 'A2 A4 C#5 E5'],
    tune: ['G5 . A5 . B5 . C#6 .', 'D6 . . C#6 E6 . . .'],
    lead: 1,
    arp: 2,
    pad: 1.5,
    swell: 1,
    shake: 1,
  },
  {
    at: 7.8,
    ch: ['G2 G4 B4 D5', 'D2 F#4 A4 D5'],
    tune: ['B5 . D6 . B5 A5 . F#5', 'A5 . . F#5 E5 . D5 .'],
    lead: 3,
    arp: 1,
    pad: 0.8,
  },
  {
    at: 11.8,
    ch: ['B1 F#4 B4 D5', 'G2 G4 B4 D5', 'A2 A4 C#5 E5'],
    tune: ['F#5 F#5 . E5 F#5 . A5 .', 'B5 . A5 . F#5 . D5 .', 'E5 . F#5 . A5 . C#6 .'],
    lead: 3,
    arp: 2,
    pad: 0.8,
    drum: 1,
    shake: 1,
  },
  {
    at: 16.9,
    ch: ['D2 F#4 A4 D5', 'B1 F#4 B4 D5', 'G2 G4 B4 D5', 'A2 A4 C#5 E5'],
    tune: [
      'D6 . A5 F#5 A5 . B5 A5',
      'F#5 . D5 . F#5 G5 A5 .',
      'B5 . D6 B5 A5 . G5 .',
      'A5 . B5 . C#6 . E6 .',
    ],
    lead: 4,
    arp: 2,
    pad: 0.7,
    drum: 2,
    shake: 2,
    bass: 2,
  },
  {
    at: 23.8,
    ch: ['E2 G#4 B4 E5', 'C#2 G#4 C#5 E5', 'A2 A4 C#5 E5'],
    tune: ['E6 . B5 G#5 B5 . C#6 B5', 'E6 . F#6 . G#6 . E6 .', 'F#6 . E6 . C#6 . E6 .'],
    lead: 4,
    arp: 2,
    pad: 1.3,
    drum: 1,
    shake: 2,
    bass: 2,
    swell: 1,
  },
  {
    at: 28.9,
    ch: ['A2 A4 C#5 E5', 'E2 G#4 B4 E5'],
    tune: ['C#6 . E6 . A6 . G#6 F#6', 'G#6 . B5 . E6 . . .'],
    lead: 1,
    arp: 1,
    pad: 1.6,
    shake: 1,
    bell: 1,
  },
].map((i) => ({ ...i, ch: i.ch.map((t) => t.split(' ').map(noteToMidi)), tune: i.tune.map(parseTune) }));

/**
 * All sound, synthesised with the Web Audio API (no samples). `init()` builds the graph on the first
 * user gesture; `tick(time, u)` is the sequencer; `flow(...)` follows the flight with the engine,
 * propeller, wind, water, waterfall, foliage and spray loops.
 */
export const AudioEngine = class {
  constructor() {
    ((this.on = !1), (this.next = null), (this.sec = -1), (this.sb = 0), (this.lt = 0), (this.seed = 7));
  }
  rnd() {
    return ((this.seed = (this.seed * 16807) % 2147483647), this.seed / 2147483647);
  }
  /**
   * Creates the audio graph: compressor -> master gain, music and effects buses, a convolution
   * reverb, a noise buffer and the looping sources (engine, propeller, wind, water, waterfall, leaves, spray).
   */
  init(t = null) {
    if (this.on) return;
    let e = (this.c = t || new (window.AudioContext || window.webkitAudioContext)());
    this.on = !0;
    let n = e.sampleRate,
      s = (f, g) => {
        let v = e.createGain();
        return ((v.gain.value = f), g && v.connect(g), v);
      };
    this.G = s;
    let r = e.createDynamicsCompressor();
    ((r.threshold.value = -13), (r.ratio.value = 7), (r.attack.value = 0.004), (r.release.value = 0.18));
    let o = s(0.8, e.destination);
    (r.connect(o), (this.out = s(1.2, r)), (this.mus = s(1.05, this.out)), (this.fx = s(1, this.out)));
    let a = (f, g, v = 1) => {
        let m = e.createBuffer(v, Math.floor(f * n), n);
        for (let p = 0; p < v; p++) {
          let x = m.getChannelData(p);
          for (let _ = 0; _ < x.length; _++) x[_] = g(_ / n, _, p);
        }
        return m;
      },
      c = e.createConvolver();
    ((c.buffer = a(2.4, (f) => (this.rnd() * 2 - 1) * Math.exp(-f * 2.6) * Math.min(1, f * 80), 2)),
      (this.rev = s(0.42, c)),
      c.connect(this.out),
      (this.noise = a(3, () => this.rnd() * 2 - 1)));
    let l = Array.from({ length: 28 }, () => 0.75 + 0.5 * this.rnd()),
      h = 28,
      u = a(1, (f) => {
        let g = Math.floor(f * h),
          v = f * h - g,
          m = v / h;
        return (
          l[g] *
            (Math.sin(6.283 * 92 * m) * Math.exp(-m * 70) * 0.9 +
              Math.sin(6.283 * 210 * m) * Math.exp(-m * 130) * 0.35) +
          0.06 * Math.sin(6.283 * 56 * f)
        );
      }),
      d = (f, g, v, m = null) => {
        let p = e.createBufferSource();
        ((p.buffer = f), (p.loop = !0));
        let x = s(g, v);
        if (m) {
          let _ = e.createBiquadFilter();
          (Object.assign(_, { type: m[0] }),
            (_.frequency.value = m[1]),
            (_.Q.value = m[2] || 0.7),
            p.connect(_),
            _.connect(x),
            (p.q = _));
        } else p.connect(x);
        return (p.start(), (p.g = x), p);
      };
    ((this.eng = d(u, 0, this.fx, ['lowpass', 620])),
      (this.prop = d(this.noise, 0, this.fx, ['bandpass', 260, 1.2])),
      (this.windN = d(this.noise, 0, this.fx, ['bandpass', 700, 0.5])),
      (this.windH = d(this.noise, 0, this.fx, ['highpass', 3800])),
      (this.waterN = d(this.noise, 0, this.fx, ['bandpass', 1500, 0.4])),
      (this.fallN = d(this.noise, 0, this.fx, ['lowpass', 900])),
      (this.leafN = d(this.noise, 0, this.fx, ['bandpass', 5200, 0.6])),
      (this.spray = d(this.noise, 0, this.fx, ['highpass', 2400])),
      e.state === 'suspended' && !e.startRendering && e.resume());
  }
  // [port-adaptation] mute + dispose for the React shell (the original had neither)
  setMuted(t) {
    ((this.muted = t), this.on && this.out.gain.setTargetAtTime(t ? 0 : 1.2, this.c.currentTime, 0.05));
  }
  isMuted() {
    return !!this.muted;
  }
  dispose() {
    (this.on && this.c?.close?.(), (this.on = !1));
  }
  /** Smoothly moves an AudioParam to a value. */
  set(t, e, n = 0.08) {
    t.setTargetAtTime(e, this.c.currentTime, n);
  }
  /**
   * Follows the flight: (throttle, speed, boost, roll, skim, water, waterfall, leaves) drive the
   * pitch, filter and gain of the looping engine, propeller, wind, water, waterfall, foliage and spray sounds.
   */
  flow(t, e, n, s, r, o, a, c) {
    if (!this.on) return;
    let l = t;
    (this.set(this.eng.playbackRate, 0.4 + 0.42 * l + 0.2 * e + 0.28 * n + 0.05 * s, 0.15),
      this.set(this.eng.g.gain, 0.05 + 0.035 * l + 0.045 * n),
      this.set(this.eng.q.frequency, 460 + 520 * l + 600 * n),
      this.set(this.prop.g.gain, 0.035 * l + 0.04 * n),
      this.set(this.prop.q.frequency, 190 + 160 * l),
      this.set(this.windN.g.gain, 0.012 + 0.075 * e * e + 0.05 * n + 0.06 * s),
      this.set(this.windN.q.frequency, 420 + 700 * e + 500 * s),
      this.set(this.windH.g.gain, 0.004 + 0.012 * e + 0.02 * n),
      this.set(this.waterN.g.gain, 0.034 * o),
      this.set(this.fallN.g.gain, 0.62 * a * a),
      this.set(this.leafN.g.gain, 0.022 * c * (0.5 + e)),
      this.set(this.spray.g.gain, 0.16 * r, 0.04));
  }
  /** Gain envelope: (destination, time, attack, peak, decay, reverb send). Returns the gain node. */
  env(t, e, n, s, r, o = 0) {
    let a = this.c.createGain();
    if (
      (a.gain.setValueAtTime(0, e),
      a.gain.linearRampToValueAtTime(s, e + n),
      a.gain.exponentialRampToValueAtTime(1e-4, e + n + r),
      a.connect(t),
      o)
    ) {
      let c = this.G(o, this.rev);
      a.connect(c);
    }
    return a;
  }
  /** Oscillator voice: (type, frequency, start time, duration, destination). */
  osc(t, e, n, s, r) {
    let o = this.c.createOscillator();
    return (
      (o.type = t),
      o.frequency.setValueAtTime(e, n),
      o.connect(r),
      o.start(n),
      o.stop(n + s + 0.05),
      o
    );
  }
  /** Filtered noise burst: (time, duration, destination, filter type, frequency, Q). */
  nz(t, e, n, s, r, o = 0.8) {
    let a = this.c.createBufferSource();
    ((a.buffer = this.noise), (a.loop = !0));
    let c = this.c.createBiquadFilter();
    return (
      (c.type = s),
      c.frequency.setValueAtTime(r, t),
      (c.Q.value = o),
      a.connect(c),
      c.connect(n),
      a.start(t, this.rnd() * 2),
      a.stop(t + e + 0.05),
      c
    );
  }
  /** Plucked string (koto-like): (midi, time, velocity, duration, brightness). */
  pluck(t, e, n, s = 0.5, r = 1) {
    let o = midiToFreq(t),
      a = this.env(this.mus, e, 0.003, n, s, 0.5);
    this.osc('triangle', o, e, s, a);
    let c = this.env(this.mus, e, 0.002, n * 0.42 * r, s * 0.35, 0.2);
    this.osc('sine', o * 3.99, e, s, c);
  }
  /** Music box: (midi, time, velocity). */
  box(t, e, n) {
    let s = midiToFreq(t),
      r = this.env(this.mus, e, 0.002, n, 1.3, 1);
    this.osc('sine', s, e, 1.3, r);
    let o = this.env(this.mus, e, 0.001, n * 0.3, 0.35, 0.6);
    (this.osc('sine', s * 2.76, e, 0.4, o),
      this.osc('sine', s * 5.4, e, 0.2, this.env(this.mus, e, 0.001, n * 0.12, 0.12)));
  }
  /** Flute with vibrato and breath: (midi, time, duration, velocity). */
  flute(t, e, n, s) {
    let r = midiToFreq(t),
      o = this.c.createGain();
    (o.gain.setValueAtTime(0, e),
      o.gain.linearRampToValueAtTime(s, e + 0.05),
      o.gain.setValueAtTime(s * 0.85, e + n * 0.7),
      o.gain.linearRampToValueAtTime(0, e + n + 0.1),
      o.connect(this.mus),
      o.connect(this.G(0.7, this.rev)));
    let a = this.osc('triangle', r, e, n + 0.1, o),
      c = this.osc('sine', r * 2, e, n + 0.1, this.G(0.16, o)),
      l = this.c.createOscillator(),
      h = this.G(r * 0.006);
    ((l.frequency.value = 5.2),
      l.connect(h),
      h.connect(a.frequency),
      h.connect(c.frequency),
      l.start(e + 0.12),
      l.stop(e + n + 0.2));
    let u = this.env(this.mus, e, 0.02, s * 0.1, n * 0.5);
    this.nz(e, n * 0.5, u, 'bandpass', r * 2, 3);
  }
  /** Reed pipe (shakuhachi-like): (midi, time, duration, velocity). */
  reed(t, e, n, s) {
    let r = midiToFreq(t),
      o = this.c.createBiquadFilter();
    ((o.type = 'lowpass'),
      o.frequency.setValueAtTime(900, e),
      o.frequency.linearRampToValueAtTime(r * 4.5, e + 0.05));
    let a = this.env(this.mus, e, 0.018, s, n + 0.12, 0.45);
    (o.connect(a),
      this.osc('square', r, e, n + 0.15, this.G(0.55, o)),
      this.osc('triangle', r, e, n + 0.15, this.G(0.8, o)));
  }
  /** Soft sustained chord: (midi notes, time, duration, velocity). */
  pad(t, e, n, s) {
    let r = this.c.createBiquadFilter();
    ((r.type = 'lowpass'),
      r.frequency.setValueAtTime(700, e),
      r.frequency.linearRampToValueAtTime(1700, e + n * 0.6));
    let o = this.c.createGain();
    (o.gain.setValueAtTime(0, e),
      o.gain.linearRampToValueAtTime(s, e + n * 0.35),
      o.gain.setValueAtTime(s, e + n * 0.75),
      o.gain.linearRampToValueAtTime(0, e + n + 0.5),
      r.connect(o),
      o.connect(this.mus),
      o.connect(this.G(0.6, this.rev)));
    for (let a of t)
      for (let c of [-5, 6]) {
        let l = this.osc('sawtooth', midiToFreq(a), e, n + 0.5, r);
        l.detune.value = c;
      }
  }
  /** Bass note: (midi, time, duration). */
  bass(t, e, n) {
    let s = this.env(this.mus, e, 0.006, n, 0.36, 0.05),
      r = midiToFreq(t);
    (this.osc('triangle', r, e, 0.4, s), this.osc('sine', r * 2, e, 0.3, this.G(0.3, s)));
  }
  /** Taiko-like drum: (time, velocity, pitch). */
  drum(t, e, n = 105) {
    let s = this.env(this.mus, t, 0.003, e, 0.34, 0.25);
    (this.osc('sine', n, t, 0.36, s).frequency.exponentialRampToValueAtTime(n * 0.5, t + 0.22),
      this.nz(t, 0.05, this.env(this.mus, t, 0.001, e * 0.3, 0.05), 'lowpass', 1400));
  }
  /** Shaker hit: (time, velocity). */
  shaker(t, e) {
    this.nz(t, 0.06, this.env(this.mus, t, 0.008, e, 0.05), 'highpass', 6500);
  }
  /** Woodblock: (time, velocity, pitch). */
  wood(t, e, n = 920) {
    let s = this.env(this.mus, t, 0.001, e, 0.07, 0.3);
    (this.osc('sine', n, t, 0.08, s), this.osc('triangle', n * 1.51, t, 0.06, this.G(0.4, s)));
  }
  /**
   * The sequencer, called every frame: schedules the eighth-note steps (0.25 s) that fall within the
   * next 0.14 s. `t` is the music clock, `e` the course position that selects the section of SONG.
   */
  tick(t, e) {
    if (this.on)
      for (
        (this.next == null || Math.abs(t - this.lt) > 0.6) &&
          ((this.next = Math.ceil(t / 0.25)), (this.sec = -1)),
          this.lt = t;
        this.next * 0.25 < t + 0.14;
      ) {
        let n = this.next++,
          s = ((n % 8) + 8) % 8,
          r = this.c.currentTime + Math.max(0, n * 0.25 - t) + 0.02;
        if (s === 0 || this.sec < 0) {
          let o = 0;
          (SONG.forEach((a, c) => {
            e + 0.15 >= a.at && (o = c);
          }),
            o !== this.sec ? ((this.sec = o), (this.sb = 0)) : s === 0 && this.sb++);
        }
        this.play(SONG[this.sec], this.sb, s, r);
      }
  }
  /** Plays one eighth-note step: (section, bar, step 0..7, time). */
  play(t, e, n, s) {
    let r = t.ch[e % t.ch.length],
      o = t.tune[e % t.tune.length],
      [a, ...c] = r;
    (n === 0 &&
      (this.pad(c, s, 2, 0.02 * t.pad),
      t.swell &&
        this.nz(
          s,
          1.9,
          (() => {
            let u = this.c.createGain();
            return (
              u.gain.setValueAtTime(0, s),
              u.gain.linearRampToValueAtTime(0.05, s + 1.7),
              u.gain.linearRampToValueAtTime(0, s + 2),
              u.connect(this.mus),
              u
            );
          })(),
          'highpass',
          5200,
        )),
      (t.bass === 2 ? n % 2 === 0 : n === 0 || n === 4) &&
        this.bass(a + 12 + (n === 4 ? 7 : 0) + (t.bass === 2 && n === 6 ? 12 : 0), s, 0.26));
    let l = o[n];
    if (l) {
      let u = 1;
      for (; n + u < 8 && !o[n + u];) u++;
      let d = Math.min(u, 4) * 0.25 * 0.92;
      (t.lead === 1
        ? this.flute(l, s, d, 0.15)
        : t.lead === 2
          ? this.box(l, s, 0.13)
          : t.lead === 3
            ? this.pluck(l, s, 0.24, 0.7)
            : (this.reed(l - 12, s, d, 0.085), this.pluck(l, s, 0.13, 0.5)),
        t.lead === 1 && n === 0 && this.box(l, s, 0.05));
    }
    let h = [0, 1, 2, 1, 2, 0, 2, 1];
    (this.pluck(c[h[n]], s, 0.075, 0.35, 0.6),
      t.arp === 2 && this.pluck(c[h[(n + 3) % 8]] + 12, s + 0.25 / 2, 0.045, 0.25, 0.6),
      t.shake && (this.shaker(s, n % 2 ? 0.035 : 0.018), t.shake === 2 && this.shaker(s + 0.25 / 2, 0.014)),
      t.drum &&
        ((n === 0 || n === 3 || (n === 6 && t.drum === 2)) && this.drum(s, 0.34),
        n === 4 && this.drum(s, 0.22, 150),
        t.drum === 2 && (n === 2 || n === 5) && this.wood(s, 0.07, n === 2 ? 880 : 1100)),
      t.bell && n % 4 === 0 && this.box(c[(n / 4 + e) % 3] + 24, s, 0.05));
  }
  /** Bell collected: a rising chime; `t` is the bell's index. */
  collect(t) {
    if (!this.on) return;
    let e = this.c.currentTime,
      n = [74, 76, 78, 81, 83, 86, 88, 90],
      s = n[t % 8];
    for (let [r, o, a] of [
      [0, 0, 0.2],
      [0.07, 7, 0.15],
      [0.14, 12, 0.12],
    ]) {
      let c = midiToFreq(s + o),
        l = this.env(this.fx, e + r, 0.002, a, 0.7, 0.8);
      (this.osc('sine', c, e + r, 0.7, l),
        this.osc('sine', c * 2.76, e + r, 0.25, this.env(this.fx, e + r, 0.001, a * 0.35, 0.2, 0.4)));
    }
    for (let r = 0; r < 5; r++)
      this.nz(
        e + r * 0.045,
        0.03,
        this.env(this.fx, e + r * 0.045, 0.001, 0.05, 0.03),
        'bandpass',
        7200 + 500 * r,
        9,
      );
  }
  /** Thud when the plane hits something: (strength). */
  bump(t) {
    if (!this.on) return;
    let e = this.c.currentTime,
      n = this.env(this.fx, e, 0.002, 0.5 * t, 0.22, 0.3);
    (this.osc('sine', 150, e, 0.25, n).frequency.exponentialRampToValueAtTime(60, e + 0.2),
      this.nz(e, 0.12, this.env(this.fx, e, 0.001, 0.22 * t, 0.11), 'bandpass', 900, 1.5));
  }
  /** Leaves rustling as the plane brushes a tree: (strength). */
  rustle(t) {
    if (!this.on) return;
    let e = this.c.currentTime;
    for (let n = 0; n < 3; n++)
      this.nz(
        e + n * 0.035,
        0.08,
        this.env(this.fx, e + n * 0.035, 0.01, 0.05 + 0.06 * t, 0.07, 0.1),
        'bandpass',
        3600 + 900 * n,
        0.9,
      );
  }
  /** Water splash: (strength). */
  splash(t) {
    if (!this.on) return;
    let e = this.c.currentTime;
    this.nz(
      e,
      0.9,
      this.env(this.fx, e, 0.02, 0.24 * t, 0.8, 0.3),
      'bandpass',
      2600,
      0.5,
    ).frequency.exponentialRampToValueAtTime(700, e + 0.8);
    for (let s = 0; s < 6; s++) {
      let r = e + 0.1 + this.rnd() * 0.6;
      this.osc(
        'sine',
        500 + 900 * this.rnd(),
        r,
        0.07,
        this.env(this.fx, r, 0.002, 0.05 * t, 0.06, 0.3),
      ).frequency.exponentialRampToValueAtTime(1600, r + 0.06);
    }
  }
  /** Whoosh of passing a torii or the shrine gate: (strength). */
  pass(t) {
    if (!this.on) return;
    let e = this.c.currentTime,
      n = this.nz(e, 0.42, this.env(this.fx, e, 0.09, 0.3 * t, 0.26, 0.25), 'bandpass', 420, 1.1);
    (n.frequency.linearRampToValueAtTime(1500, e + 0.1),
      n.frequency.exponentialRampToValueAtTime(260, e + 0.4));
  }
  /** Paper lanterns fluttering as the plane passes: (strength). */
  lanterns(t) {
    if (!this.on) return;
    let e = this.c.currentTime;
    for (let n = 0; n < 6; n++) {
      let s = e + n * 0.05 + this.rnd() * 0.04,
        r = 480 + 260 * this.rnd();
      (this.osc('sine', r, s, 0.06, this.env(this.fx, s, 0.001, 0.09 * t, 0.05, 0.3)),
        this.nz(s, 0.05, this.env(this.fx, s, 0.004, 0.05 * t, 0.04), 'bandpass', 2300, 2));
    }
  }
  /** Crane call: (strength). */
  crane(t) {
    if (!this.on) return;
    let e = this.c.currentTime;
    for (let n = 0; n < 2; n++) {
      let s = e + n * 0.2,
        r = this.env(this.fx, s, 0.02, 0.1, 0.17, 0.9),
        o = this.c.createBiquadFilter();
      ((o.type = 'bandpass'), (o.frequency.value = 1250 * t), (o.Q.value = 3), o.connect(r));
      let a = this.osc('sawtooth', 560 * t, s, 0.18, o);
      (a.frequency.linearRampToValueAtTime(690 * t, s + 0.06),
        a.frequency.linearRampToValueAtTime(520 * t, s + 0.18));
    }
  }
  /** Wing beats of the cranes: (strength). */
  wings(t) {
    if (!this.on) return;
    let e = this.c.currentTime;
    for (let n = 0; n < 9; n++)
      this.nz(
        e + n * 0.085,
        0.07,
        this.env(this.fx, e + n * 0.085, 0.025, 0.055 * t * (1 - n / 11), 0.05, 0.2),
        'bandpass',
        620 + 60 * (n % 3),
        1.2,
      );
  }
  /** Small bird chirp: (strength). */
  bird(t) {
    if (!this.on) return;
    let e = this.c.currentTime;
    for (let n = 0; n < 3; n++) {
      let s = e + n * 0.11,
        r = this.osc('sine', 2600 * t, s, 0.08, this.env(this.fx, s, 0.01, 0.038, 0.07, 0.7));
      (r.frequency.linearRampToValueAtTime((3400 + 300 * n) * t, s + 0.04),
        r.frequency.linearRampToValueAtTime(2500 * t, s + 0.08));
    }
  }
  /** The cat's meow: (pitch). */
  meow(t) {
    if (!this.on) return;
    let e = this.c.currentTime,
      n = 0.42,
      s = this.env(this.fx, e, 0.05, 0.22, n, 0.5),
      r = this.c.createBiquadFilter();
    ((r.type = 'bandpass'),
      (r.Q.value = 2.2),
      r.frequency.setValueAtTime(900 * t, e),
      r.frequency.linearRampToValueAtTime(1900 * t, e + 0.14),
      r.frequency.linearRampToValueAtTime(800 * t, e + n),
      r.connect(s));
    let o = this.osc('sawtooth', 480 * t, e, n, r);
    (o.frequency.linearRampToValueAtTime(680 * t, e + 0.14),
      o.frequency.linearRampToValueAtTime(430 * t, e + n),
      this.osc('triangle', 480 * t, e, n * 0.8, this.G(0.25, r)).frequency.linearRampToValueAtTime(
        680 * t,
        e + 0.14,
      ));
  }
  /** Closing arpeggio when the flight ends. */
  finish(t) {
    if (!this.on) return;
    let e = this.c.currentTime;
    [64, 68, 71, 76, 80, 83, 88].forEach((n, s) => this.box(n, e + s * 0.09, 0.12 * t));
  }
};
