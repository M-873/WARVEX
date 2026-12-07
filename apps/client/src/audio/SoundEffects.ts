import { WeaponId } from '@browser-tdm/shared';

/**
 * Lightweight zero-asset procedural WebAudio synthesizer for realistic gunshots,
 * sniper cracks, hitmarkers, headshots, water splashes, and grenade blasts.
 */
export class SoundEffects {
  private ctx: AudioContext | null = null;
  private noiseBuffer: AudioBuffer | null = null;

  public unlock(): void {
    if (typeof window === 'undefined') return;
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      this.ctx = new AudioCtx();
      this.noiseBuffer = this.createNoiseBuffer(this.ctx, 1.2);
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
  }

  public playGunshot(weapon: WeaponId, distance = 0): void {
    if (!this.ctx || !this.noiseBuffer) return;
    const vol = Math.max(0.03, 1 / (1 + distance * 0.045));
    if (vol <= 0.035) return;

    const now = this.ctx.currentTime;
    const isSniper = weapon === 'awm';

    // Crisp supersonic crack / noise burst
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(isSniper ? 1150 : 1800, now);
    filter.frequency.exponentialRampToValueAtTime(isSniper ? 260 : 420, now + (isSniper ? 0.28 : 0.11));
    filter.Q.value = isSniper ? 0.7 : 1.1;

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(vol * (isSniper ? 0.65 : 0.34), now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + (isSniper ? 0.32 : 0.12));

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.ctx.destination);
    src.start(now);
    src.stop(now + (isSniper ? 0.35 : 0.14));

    // Low-end breech punch
    const osc = this.ctx.createOscillator();
    const oscGain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(isSniper ? 145 : 190, now);
    osc.frequency.exponentialRampToValueAtTime(isSniper ? 38 : 58, now + (isSniper ? 0.18 : 0.065));
    oscGain.gain.setValueAtTime(vol * (isSniper ? 0.55 : 0.25), now);
    oscGain.gain.exponentialRampToValueAtTime(0.001, now + (isSniper ? 0.2 : 0.075));

    osc.connect(oscGain);
    oscGain.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + (isSniper ? 0.21 : 0.08));
  }

  public playHitmarker(headshot: boolean): void {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = headshot ? 'sine' : 'triangle';
    osc.frequency.setValueAtTime(headshot ? 1750 : 920, now);
    osc.frequency.exponentialRampToValueAtTime(headshot ? 2350 : 540, now + 0.055);
    gain.gain.setValueAtTime(headshot ? 0.24 : 0.16, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.065);
    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.07);
  }

  public playExplosion(distance = 0): void {
    if (!this.ctx || !this.noiseBuffer) return;
    const vol = Math.max(0.04, 1 / (1 + distance * 0.032));
    const now = this.ctx.currentTime;

    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(750, now);
    filter.frequency.exponentialRampToValueAtTime(85, now + 0.85);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(vol * 0.72, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.9);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.ctx.destination);
    src.start(now);
    src.stop(now + 0.95);
  }

  public playWaterSplash(distance = 0): void {
    if (!this.ctx || !this.noiseBuffer) return;
    const vol = Math.max(0.02, 1 / (1 + distance * 0.045));
    const now = this.ctx.currentTime;

    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(1400, now);
    filter.frequency.exponentialRampToValueAtTime(480, now + 0.22);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(vol * 0.18, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.24);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.ctx.destination);
    src.start(now);
    src.stop(now + 0.26);
  }

  private createNoiseBuffer(ctx: AudioContext, seconds: number): AudioBuffer {
    const length = Math.floor(ctx.sampleRate * seconds);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    return buffer;
  }
}
