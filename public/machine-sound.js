// Synthesised shop sounds: spindle whine from rpm, cutting noise from load, a hiss for the tool change.
export class MachineSound {
  constructor() { this.level = Math.min(1, Math.max(0.1, +(localStorage.getItem('machine sound') ?? 0.5))); }
  /** One step louder (1) or quieter (-1), remembered for the next visit. */
  change(d) {
    this.level = Math.min(1, Math.max(0.1, this.level * (d > 0 ? 1.6 : 1 / 1.6))); localStorage.setItem('machine sound', this.level); if (this.on) this.master.gain.setTargetAtTime(this.level, this.ctx.currentTime, 0.1);
  }
  async toggle(want = !this.on) {
    if (want === !!this.on) return want;
    if (this.on) { this.on = false; this.master.gain.setTargetAtTime(0, this.ctx.currentTime, 0.05); return false; }
    if (!this.ctx) {
      const c = (this.ctx = new AudioContext()), gain = (v, to) => { const g = c.createGain(); g.gain.value = v; g.connect(to); return g; };
      this.master = gain(0, c.destination); const buf = c.createBuffer(1, c.sampleRate * 2, c.sampleRate), d = buf.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
      const noise = c.createBufferSource(); noise.buffer = buf; noise.loop = true; noise.start();
      const osc = (type, g) => { const o = c.createOscillator(); o.type = type; o.connect(g); o.start(); return o; }, filter = (type, f, q, to) => { const b = c.createBiquadFilter(); b.type = type; b.frequency.value = f; b.Q.value = q; b.connect(to); return b; };
      this.motorG = gain(0, this.master); this.motor = osc('triangle', filter('lowpass', 900, 0.5, this.motorG)); this.whineG = gain(0, this.master); this.whine = osc('sine', this.whineG);
      this.cutG = gain(0, this.master); this.cutF = filter('bandpass', 1800, 1.2, this.cutG); noise.connect(this.cutF); this.toothG = gain(0, this.master); this.tooth = osc('sawtooth', filter('lowpass', 1600, 0.7, this.toothG));
      this.airG = gain(0, this.master); noise.connect(filter('highpass', 3500, 0.5, this.airG)); noise.connect(filter('lowpass', 160, 0.3, gain(0.05, this.master)));
    }
    await this.ctx.resume(); this.on = true; this.master.gain.setTargetAtTime(this.level, this.ctx.currentTime, 0.1); return true;
  }
  set(rpm, flutes, load, change) {
    if (!this.on) return; const t = this.ctx.currentTime, to = (p, v, k = 0.08) => p.setTargetAtTime(v, t, k), hz = rpm / 60;
    to(this.motor.frequency, 40 + hz * 1.2, 0.3); to(this.motorG.gain, rpm ? 0.16 : 0, 0.25); to(this.whine.frequency, 200 + hz * 9, 0.3); to(this.whineG.gain, rpm ? 0.018 : 0, 0.25);
    to(this.tooth.frequency, Math.max(30, hz * flutes)); to(this.toothG.gain, load > 0.01 ? 0.05 + 0.11 * load : 0, 0.04); to(this.cutF.frequency, 1200 + hz * 12); to(this.cutG.gain, load > 0.01 ? 0.1 + 0.3 * load : 0, 0.04); to(this.airG.gain, change ? 0.07 : 0, 0.05);
  }
}
