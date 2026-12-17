/**
 * Zero-KB Procedural WebAudio BGM Engine matching VerseDSL `assetManifest.bgmMood`.
 * Synthesizes atmospheric rain/chords, cyberpunk synthwave, deep-space drones, or fantasy harp
 * with clean lifecycle teardown and zero external audio downloads.
 */

export class ProceduralBgmEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private intervalId: ReturnType<typeof setInterval> | null = null;
  private noiseSource: AudioBufferSourceNode | null = null;
  private droneOscs: OscillatorNode[] = [];
  private playing = false;

  isPlaying(): boolean {
    return this.playing;
  }

  start(mood: string, volume = 0.14): void {
    this.stop();
    if (typeof window === 'undefined') return;
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    const ctx = new AudioCtx();
    const master = ctx.createGain();
    master.gain.value = volume;
    master.connect(ctx.destination);

    this.ctx = ctx;
    this.masterGain = master;
    this.playing = true;

    const lower = mood.toLowerCase();
    if (lower.includes('cyber') || lower.includes('synth')) {
      this.startCyberSynthwave(ctx, master);
    } else if (lower.includes('space') || lower.includes('2150')) {
      this.startDeepSpaceDrone(ctx, master);
    } else if (lower.includes('fantasy') || lower.includes('dungeon')) {
      this.startFantasyHarp(ctx, master);
    } else {
      this.startRainNoir(ctx, master);
    }
  }

  private playTone(
    ctx: AudioContext,
    dest: AudioNode,
    freq: number,
    durationSec: number,
    type: OscillatorType,
    gainPeak: number
  ): void {
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    g.gain.setValueAtTime(0.0001, now);
    g.gain.exponentialRampToValueAtTime(gainPeak, now + 0.04);
    g.gain.exponentialRampToValueAtTime(0.0001, now + durationSec);
    osc.connect(g);
    g.connect(dest);
    osc.start(now);
    osc.stop(now + durationSec + 0.05);
  }

  private startRainNoir(ctx: AudioContext, master: GainNode): void {
    // Soft bandpass rain texture
    const bufferSize = ctx.sampleRate * 2;
    const noiseBuffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
    const output = noiseBuffer.getChannelData(0);
    let lastOut = 0;
    for (let i = 0; i < bufferSize; i++) {
      const white = Math.random() * 2 - 1;
      output[i] = (lastOut + 0.03 * white) / 1.03;
      lastOut = output[i];
      output[i] *= 1.8;
    }
    const noise = ctx.createBufferSource();
    noise.buffer = noiseBuffer;
    noise.loop = true;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 950;
    filter.Q.value = 0.7;

    const rainGain = ctx.createGain();
    rainGain.gain.value = 0.28;
    noise.connect(filter);
    filter.connect(rainGain);
    rainGain.connect(master);
    noise.start();
    this.noiseSource = noise;

    // Warm melancholic minor-7th Rhodes progression (Dalat 1990 / Noir)
    const chords = [
      [220.0, 261.63, 329.63, 392.0], // Am7
      [174.61, 220.0, 261.63, 329.63], // Fmaj7
      [146.83, 174.61, 220.0, 261.63], // Dm7
      [164.81, 196.0, 246.94, 329.63], // Em7
    ];
    let step = 0;
    const trigger = () => {
      if (!this.playing || !this.ctx || !this.masterGain) return;
      const chord = chords[step % chords.length];
      chord.forEach((f, idx) => {
        setTimeout(() => {
          if (this.playing && this.ctx && this.masterGain) {
            this.playTone(this.ctx, this.masterGain, f, 2.6, 'sine', 0.16);
          }
        }, idx * 90);
      });
      step++;
    };
    trigger();
    this.intervalId = setInterval(trigger, 3200);
  }

  private startCyberSynthwave(ctx: AudioContext, master: GainNode): void {
    const bassline = [110, 110, 130.81, 146.83, 110, 110, 164.81, 146.83];
    let step = 0;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 680;
    filter.connect(master);

    const tick = () => {
      if (!this.playing || !this.ctx) return;
      const f = bassline[step % bassline.length];
      this.playTone(this.ctx, filter, f, 0.24, 'sawtooth', 0.22);
      if (step % 4 === 0) {
        this.playTone(this.ctx, filter, f * 2, 0.7, 'triangle', 0.12);
      }
      step++;
    };
    tick();
    this.intervalId = setInterval(tick, 240);
  }

  private startDeepSpaceDrone(ctx: AudioContext, master: GainNode): void {
    const freqs = [65.41, 98.0, 131.2];
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 420;
    filter.connect(master);

    this.droneOscs = freqs.map((f) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = f;
      g.gain.value = 0.18;
      osc.connect(g);
      g.connect(filter);
      osc.start();
      return osc;
    });

    const pings = [523.25, 659.25, 783.99, 587.33];
    let idx = 0;
    this.intervalId = setInterval(() => {
      if (!this.playing || !this.ctx || !this.masterGain) return;
      this.playTone(this.ctx, this.masterGain, pings[idx % pings.length], 2.2, 'sine', 0.08);
      idx++;
    }, 3400);
  }

  private startFantasyHarp(ctx: AudioContext, master: GainNode): void {
    const scale = [293.66, 329.63, 392.0, 440.0, 523.25, 587.33, 440.0, 392.0];
    let idx = 0;
    const pluck = () => {
      if (!this.playing || !this.ctx || !this.masterGain) return;
      this.playTone(this.ctx, this.masterGain, scale[idx % scale.length], 1.1, 'triangle', 0.16);
      idx++;
    };
    pluck();
    this.intervalId = setInterval(pluck, 520);
  }

  stop(): void {
    this.playing = false;
    if (this.intervalId) {
      clearInterval(this.intervalId);
      this.intervalId = null;
    }
    try {
      this.noiseSource?.stop();
    } catch {
      // ignore
    }
    this.noiseSource = null;
    for (const osc of this.droneOscs) {
      try {
        osc.stop();
      } catch {
        // ignore
      }
    }
    this.droneOscs = [];
    if (this.ctx) {
      void this.ctx.close().catch(() => {});
      this.ctx = null;
    }
    this.masterGain = null;
  }
}
