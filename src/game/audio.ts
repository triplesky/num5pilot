const NOTE_MAP: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

const midiToFreq = (midi: number) => 440 * 2 ** ((midi - 69) / 12);

const parseNote = (name: string): number => {
  const base = NOTE_MAP[name[0]];
  const sharp = name[1] === '#' ? 1 : 0;
  const oct = Number(name[name.length - 1]);
  return base + sharp + 12 * (oct + 1);
};

const parseTune = (line: string): Array<number | null> =>
  line
    .trim()
    .split(/\s+/)
    .map((tok) => (tok === '.' ? null : parseNote(tok)));

interface MusicSection {
  at: number;
  ch: number[][];
  tune: Array<Array<number | null>>;
  lead: number;
  arp: number;
  pad: number;
  shake?: number;
  swell?: number;
  drum?: number;
  bass?: number;
  bell?: number;
}

const SECTIONS: MusicSection[] = [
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
    tune: [
      'F#5 F#5 . E5 F#5 . A5 .',
      'B5 . A5 . F#5 . D5 .',
      'E5 . F#5 . A5 . C#6 .',
    ],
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
    tune: [
      'E6 . B5 G#5 B5 . C#6 B5',
      'E6 . F#6 . G#6 . E6 .',
      'F#6 . E6 . C#6 . E6 .',
    ],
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
].map((s) => ({
  ...s,
  ch: s.ch.map((line) => line.split(' ').map(parseNote)),
  tune: s.tune.map(parseTune),
}));

export class SoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private musGain: GainNode | null = null;
  private fxGain: GainNode | null = null;
  private revGain: GainNode | null = null;
  private noiseBuf: AudioBuffer | null = null;
  private windFilter: BiquadFilterNode | null = null;
  private windGain: GainNode | null = null;
  private engineOsc: OscillatorNode | null = null;
  private engineGain: GainNode | null = null;
  private initialized = false;
  private muted = false;
  private nextStep: number | null = null;
  private secIdx = -1;
  private stepBar = 0;
  private lastTickTime = 0;
  private seed = 7;

  private rnd() {
    this.seed = (this.seed * 16807) % 2147483647;
    return this.seed / 2147483647;
  }

  init() {
    if (this.initialized) {
      if (this.ctx?.state === 'suspended') {
        void this.ctx.resume();
      }
      return;
    }
    if (
      typeof navigator !== 'undefined' &&
      'userActivation' in navigator &&
      navigator.userActivation &&
      !navigator.userActivation.hasBeenActive
    ) {
      return;
    }
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    const ctx = new AudioCtx();
    this.ctx = ctx;
    this.initialized = true;

    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -13;
    comp.ratio.value = 7;
    comp.attack.value = 0.004;
    comp.release.value = 0.18;

    this.masterGain = ctx.createGain();
    this.masterGain.gain.value = this.muted ? 0 : 0.78;
    comp.connect(this.masterGain);
    this.masterGain.connect(ctx.destination);

    const out = ctx.createGain();
    out.gain.value = 1.1;
    out.connect(comp);

    this.musGain = ctx.createGain();
    this.musGain.gain.value = 0.9;
    this.musGain.connect(out);

    this.fxGain = ctx.createGain();
    this.fxGain.gain.value = 1.0;
    this.fxGain.connect(out);

    // Simple gentle feedback delay reverb
    const delay = ctx.createDelay();
    delay.delayTime.value = 0.24;
    const fb = ctx.createGain();
    fb.gain.value = 0.26;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 2600;
    delay.connect(lp);
    lp.connect(fb);
    fb.connect(delay);
    lp.connect(out);
    this.revGain = ctx.createGain();
    this.revGain.gain.value = 0.35;
    this.revGain.connect(delay);

    // Shared 2-second white noise buffer
    const len = ctx.sampleRate * 2;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      data[i] = this.rnd() * 2 - 1;
    }
    this.noiseBuf = buf;

    // Continuous wind & biplane radial engine hum
    const windSrc = ctx.createBufferSource();
    windSrc.buffer = buf;
    windSrc.loop = true;
    this.windFilter = ctx.createBiquadFilter();
    this.windFilter.type = 'bandpass';
    this.windFilter.frequency.value = 500;
    this.windFilter.Q.value = 0.7;
    this.windGain = ctx.createGain();
    this.windGain.gain.value = 0;
    windSrc.connect(this.windFilter);
    this.windFilter.connect(this.windGain);
    this.windGain.connect(this.fxGain);
    windSrc.start();

    this.engineOsc = ctx.createOscillator();
    this.engineOsc.type = 'sawtooth';
    this.engineOsc.frequency.value = 52;
    const engLp = ctx.createBiquadFilter();
    engLp.type = 'lowpass';
    engLp.frequency.value = 210;
    this.engineGain = ctx.createGain();
    this.engineGain.gain.value = 0;
    this.engineOsc.connect(engLp);
    engLp.connect(this.engineGain);
    this.engineGain.connect(this.fxGain);
    this.engineOsc.start();
  }

  setMuted(muted: boolean) {
    this.muted = muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(muted ? 0 : 0.78, this.ctx.currentTime, 0.04);
    }
  }

  isMuted(): boolean {
    return this.muted;
  }

  setPaused(paused: boolean) {
    if (!this.ctx) return;
    if (paused && this.ctx.state === 'running') {
      void this.ctx.suspend();
    } else if (!paused && this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
  }

  private env(
    dest: AudioNode,
    t: number,
    atk: number,
    peak: number,
    rel: number,
    revMix = 0.25,
  ): GainNode {
    const ctx = this.ctx!;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(peak, t + atk);
    g.gain.exponentialRampToValueAtTime(0.0001, t + atk + rel);
    g.connect(dest);
    if (revMix > 0 && this.revGain) {
      const rg = ctx.createGain();
      rg.gain.value = revMix;
      g.connect(rg);
      rg.connect(this.revGain);
    }
    return g;
  }

  private osc(type: OscillatorType, freq: number, t: number, dur: number, dest: AudioNode) {
    const ctx = this.ctx!;
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    o.connect(dest);
    o.start(t);
    o.stop(t + dur + 0.05);
    return o;
  }

  private nz(
    t: number,
    dur: number,
    dest: AudioNode,
    filterType: BiquadFilterType,
    freq: number,
    q = 1,
  ) {
    const ctx = this.ctx!;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const f = ctx.createBiquadFilter();
    f.type = filterType;
    f.frequency.setValueAtTime(freq, t);
    f.Q.value = q;
    src.connect(f);
    f.connect(dest);
    src.start(t);
    src.stop(t + dur + 0.05);
    return f.frequency;
  }

  private pluck(midi: number, t: number, vol: number, dur = 0.45, brightness = 0.7) {
    const f = midiToFreq(midi);
    const g = this.env(this.musGain!, t, 0.004, vol, dur, 0.25);
    this.osc('triangle', f, t, dur, g);
    const over = this.ctx!.createGain();
    over.gain.value = 0.28 * brightness;
    over.connect(g);
    this.osc('sine', f * 2, t, dur * 0.7, over);
  }

  private flute(midi: number, t: number, dur: number, vol: number) {
    const f = midiToFreq(midi);
    const g = this.env(this.musGain!, t, 0.04, vol, dur, 0.42);
    this.osc('sine', f, t, dur, g);
    const breath = this.ctx!.createGain();
    breath.gain.value = 0.14;
    breath.connect(g);
    this.osc('triangle', f * 2, t, dur, breath);
  }

  private box(midi: number, t: number, vol: number) {
    const f = midiToFreq(midi);
    const g = this.env(this.musGain!, t, 0.002, vol, 0.48, 0.45);
    this.osc('sine', f, t, 0.5, g);
    const h = this.ctx!.createGain();
    h.gain.value = 0.22;
    h.connect(g);
    this.osc('sine', f * 3, t, 0.25, h);
  }

  private reed(midi: number, t: number, dur: number, vol: number) {
    const f = midiToFreq(midi);
    const g = this.env(this.musGain!, t, 0.03, vol, dur, 0.35);
    const lp = this.ctx!.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 1800;
    lp.connect(g);
    this.osc('sawtooth', f, t, dur, lp);
  }

  private pad(notes: number[], t: number, dur: number, vol: number) {
    const ctx = this.ctx!;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(700, t);
    lp.frequency.linearRampToValueAtTime(1700, t + dur * 0.6);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(vol, t + dur * 0.35);
    g.gain.setValueAtTime(vol, t + dur * 0.75);
    g.gain.linearRampToValueAtTime(0, t + dur + 0.5);
    lp.connect(g);
    g.connect(this.musGain!);
    if (this.revGain) g.connect(this.revGain);
    for (const n of notes) {
      for (const det of [-5, 6]) {
        const o = this.osc('sawtooth', midiToFreq(n), t, dur + 0.5, lp);
        o.detune.value = det;
      }
    }
  }

  private bass(midi: number, t: number, vol: number) {
    const f = midiToFreq(midi);
    const g = this.env(this.musGain!, t, 0.006, vol, 0.36, 0.05);
    this.osc('triangle', f, t, 0.4, g);
  }

  private drum(t: number, vol: number, pitch = 105) {
    const g = this.env(this.musGain!, t, 0.003, vol, 0.34, 0.15);
    const o = this.osc('sine', pitch, t, 0.36, g);
    o.frequency.exponentialRampToValueAtTime(pitch * 0.5, t + 0.22);
    this.nz(t, 0.05, this.env(this.musGain!, t, 0.001, vol * 0.3, 0.05), 'lowpass', 1400);
  }

  private playMusicStep(sec: MusicSection, bar: number, step: number, t: number) {
    const chord = sec.ch[bar % sec.ch.length];
    const tune = sec.tune[bar % sec.tune.length];
    const [root, ...upper] = chord;

    if (step === 0) {
      this.pad(upper, t, 2, 0.018 * sec.pad);
    }
    if (sec.bass === 2 ? step % 2 === 0 : step === 0 || step === 4) {
      this.bass(
        root + 12 + (step === 4 ? 7 : 0) + (sec.bass === 2 && step === 6 ? 12 : 0),
        t,
        0.22,
      );
    }

    const note = tune[step];
    if (note) {
      let hold = 1;
      while (step + hold < 8 && !tune[step + hold]) hold++;
      const dur = Math.min(hold, 4) * 0.25 * 0.92;
      if (sec.lead === 1) this.flute(note, t, dur, 0.14);
      else if (sec.lead === 2) this.box(note, t, 0.12);
      else if (sec.lead === 3) this.pluck(note, t, 0.2, 0.7);
      else {
        this.reed(note - 12, t, dur, 0.075);
        this.pluck(note, t, 0.12, 0.5);
      }
    }

    const arpPat = [0, 1, 2, 1, 2, 0, 2, 1];
    this.pluck(upper[arpPat[step] % upper.length], t, 0.065, 0.35, 0.6);
    if (sec.arp === 2) {
      this.pluck(upper[arpPat[(step + 3) % 8] % upper.length] + 12, t + 0.125, 0.04, 0.25, 0.6);
    }
    if (sec.shake) {
      this.nz(
        t,
        0.05,
        this.env(this.musGain!, t, 0.006, step % 2 ? 0.025 : 0.014, 0.04, 0),
        'highpass',
        6500,
      );
    }
    if (sec.drum) {
      if (step === 0 || step === 3 || (step === 6 && sec.drum === 2)) {
        this.drum(t, 0.26);
      }
      if (step === 4) {
        this.drum(t, 0.18, 150);
      }
    }
    if (sec.bell && step % 4 === 0) {
      this.box(upper[(step / 4 + bar) % upper.length] + 24, t, 0.05);
    }
  }

  tick(musicTime: number, pathU: number, playing: boolean) {
    if (!this.initialized || !this.ctx || !playing) return;
    if (this.nextStep === null || Math.abs(musicTime - this.lastTickTime) > 0.6) {
      this.nextStep = Math.ceil(musicTime / 0.25);
      this.secIdx = -1;
    }
    this.lastTickTime = musicTime;
    while (this.nextStep * 0.25 < musicTime + 0.14) {
      const idx = this.nextStep++;
      const step = ((idx % 8) + 8) % 8;
      const schedTime = this.ctx.currentTime + Math.max(0, idx * 0.25 - musicTime) + 0.02;
      if (step === 0 || this.secIdx < 0) {
        let target = 0;
        SECTIONS.forEach((s, si) => {
          if (pathU + 0.15 >= s.at) target = si;
        });
        if (target !== this.secIdx) {
          this.secIdx = target;
          this.stepBar = 0;
        } else if (step === 0) {
          this.stepBar++;
        }
      }
      this.playMusicStep(SECTIONS[this.secIdx], this.stepBar, step, schedTime);
    }
  }

  updateFlightFlow(speedNorm: number, boost: number, thr: number, active: boolean) {
    if (!this.initialized || !this.ctx) return;
    const now = this.ctx.currentTime;
    if (this.windGain && this.windFilter) {
      this.windGain.gain.setTargetAtTime(
        active ? 0.03 + speedNorm * 0.05 + boost * 0.06 : 0.01,
        now,
        0.08,
      );
      this.windFilter.frequency.setTargetAtTime(340 + speedNorm * 620 + boost * 420, now, 0.08);
    }
    if (this.engineGain && this.engineOsc) {
      this.engineGain.gain.setTargetAtTime(active ? 0.028 + boost * 0.02 : 0.012, now, 0.08);
      this.engineOsc.frequency.setTargetAtTime(42 + thr * 28 + boost * 22, now, 0.08);
    }
  }

  collectBell(index: number) {
    if (!this.initialized || !this.ctx || !this.fxGain) return;
    const now = this.ctx.currentTime;
    const scale = [74, 76, 78, 81, 83, 86, 88, 90];
    const base = scale[index % scale.length];
    for (const [delay, offset, vol] of [
      [0, 0, 0.2],
      [0.07, 7, 0.15],
      [0.14, 12, 0.12],
    ] as const) {
      const freq = midiToFreq(base + offset);
      const g = this.env(this.fxGain, now + delay, 0.002, vol, 0.75, 0.65);
      this.osc('sine', freq, now + delay, 0.75, g);
      const g2 = this.env(this.fxGain, now + delay, 0.001, vol * 0.35, 0.35, 0.3);
      this.osc('sine', freq * 2.76, now + delay, 0.35, g2);
    }
  }

  bump(strength: number) {
    if (!this.initialized || !this.ctx || !this.fxGain) return;
    const now = this.ctx.currentTime;
    const g = this.env(this.fxGain, now, 0.002, 0.38 * strength, 0.22, 0.2);
    const o = this.osc('sine', 150, now, 0.25, g);
    o.frequency.exponentialRampToValueAtTime(60, now + 0.2);
  }

  rustle(strength: number) {
    if (!this.initialized || !this.ctx || !this.fxGain) return;
    const now = this.ctx.currentTime;
    for (let i = 0; i < 3; i++) {
      this.nz(
        now + i * 0.035,
        0.08,
        this.env(this.fxGain, now + i * 0.035, 0.01, 0.04 + 0.05 * strength, 0.07, 0.1),
        'bandpass',
        3600 + 900 * i,
        0.9,
      );
    }
  }

  splash(strength: number) {
    if (!this.initialized || !this.ctx || !this.fxGain) return;
    const now = this.ctx.currentTime;
    const f = this.nz(
      now,
      0.8,
      this.env(this.fxGain, now, 0.02, 0.22 * strength, 0.7, 0.25),
      'bandpass',
      2400,
      0.6,
    );
    f.exponentialRampToValueAtTime(700, now + 0.75);
  }

  passGate(strength = 1) {
    if (!this.initialized || !this.ctx || !this.fxGain) return;
    const now = this.ctx.currentTime;
    const f = this.nz(
      now,
      0.42,
      this.env(this.fxGain, now, 0.08, 0.22 * strength, 0.28, 0.2),
      'bandpass',
      420,
      1.1,
    );
    f.linearRampToValueAtTime(1450, now + 0.1);
    f.exponentialRampToValueAtTime(260, now + 0.4);
  }

  meow(pitchScale = 1) {
    if (!this.initialized || !this.ctx || !this.fxGain) return;
    const now = this.ctx.currentTime;
    const dur = 0.42;
    const g = this.env(this.fxGain, now, 0.05, 0.16, dur, 0.35);
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = 2.2;
    bp.frequency.setValueAtTime(900 * pitchScale, now);
    bp.frequency.linearRampToValueAtTime(1900 * pitchScale, now + 0.14);
    bp.frequency.linearRampToValueAtTime(800 * pitchScale, now + dur);
    bp.connect(g);
    const o = this.osc('sawtooth', 480 * pitchScale, now, dur, bp);
    o.frequency.linearRampToValueAtTime(680 * pitchScale, now + 0.14);
    o.frequency.linearRampToValueAtTime(430 * pitchScale, now + dur);
  }

  finish() {
    if (!this.initialized || !this.ctx || !this.musGain) return;
    const now = this.ctx.currentTime;
    [64, 68, 71, 76, 80, 83, 88].forEach((midi, i) => {
      this.box(midi, now + i * 0.09, 0.12);
    });
  }

  dispose() {
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
    }
  }
}
