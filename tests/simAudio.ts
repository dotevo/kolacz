// Simulated AudioContext + PCM measurements for the DSP tests (shared by several tests).
import { evaluateCode } from '../src/engine/dsl';
import { AudioEngine } from '../src/engine/audio';
import { PRESETS } from '../src/engine/presets';
import { getAmpCurve, getCabinetIR, getPluckedStringBuffer } from '../src/engine/guitarSynth';

export const SR = 48000;
export const BLOCK = 512;

export class SimParam {
  value: number;
  defaultValue: number;
  events: Array<{ type: 'set' | 'lin' | 'exp' | 'target'; t: number; v: number; tc?: number }> = [];
  sources: Array<{ node: SimNode; outCh: number }> = [];
  minValue = -3.4e38;
  maxValue = 3.4e38;
  constructor(def = 0) {
    this.value = def;
    this.defaultValue = def;
  }
  setValueAtTime(v: number, t: number) {
    this.events.push({ type: 'set', t, v });
    return this;
  }
  linearRampToValueAtTime(v: number, t: number) {
    this.events.push({ type: 'lin', t, v });
    return this;
  }
  exponentialRampToValueAtTime(v: number, t: number) {
    this.events.push({ type: 'exp', t, v });
    return this;
  }
  setTargetAtTime(v: number, t: number, tc: number) {
    this.events.push({ type: 'target', t, v, tc: Math.max(1e-5, tc) });
    return this;
  }
  cancelScheduledValues(t: number) {
    this.events = this.events.filter((e) => e.t < t);
    return this;
  }
  evalAt(t: number, state: { cur: number; sorted?: boolean }): number {
    if (!state.sorted && this.events.length > 1) {
      this.events.sort((a, b) => a.t - b.t);
      state.sorted = true;
    }
    let val = this.value;
    if (this.events.length > 0) {
      let lastT = 0;
      let lastV = this.value;
      for (let i = 0; i < this.events.length; i++) {
        const ev = this.events[i];
        if (ev.t > t) {
          if (ev.type === 'lin') {
            const span = Math.max(1e-6, ev.t - lastT);
            const frac = Math.max(0, Math.min(1, (t - lastT) / span));
            val = lastV + (ev.v - lastV) * frac;
          } else if (ev.type === 'exp') {
            const span = Math.max(1e-6, ev.t - lastT);
            const frac = Math.max(0, Math.min(1, (t - lastT) / span));
            const s0 = Math.max(1e-6, Math.abs(lastV));
            const s1 = Math.max(1e-6, Math.abs(ev.v));
            val = s0 * Math.pow(s1 / s0, frac);
          }
          break;
        }
        if (ev.type === 'set' || ev.type === 'lin' || ev.type === 'exp') {
          val = ev.v;
          lastT = ev.t;
          lastV = ev.v;
        } else if (ev.type === 'target') {
          const nextEv = this.events[i + 1];
          const endT = nextEv && nextEv.t < t ? nextEv.t : t;
          const dt = Math.max(0, endT - ev.t);
          val = ev.v + (val - ev.v) * Math.exp(-dt / (ev.tc || 0.01));
          lastT = endT;
          lastV = val;
        }
      }
    }
    if (this.sources.length > 0) {
      for (const s of this.sources) val += s.node.lastOut[0][0] || 0;
    }
    state.cur = val;
    return val;
  }
  maxScheduledTime(): number {
    let m = 0;
    for (const e of this.events) {
      const end = e.type === 'target' ? e.t + (e.tc ?? 0) * 4 : e.t;
      if (end > m) m = end;
    }
    return m;
  }
}

export class SimBuffer {
  channels: Float32Array[];
  numberOfChannels: number;
  length: number;
  sampleRate: number;
  duration: number;
  constructor(ch: number, len: number, sr: number) {
    this.numberOfChannels = ch;
    this.length = len;
    this.sampleRate = sr;
    this.duration = len / sr;
    this.channels = Array.from({ length: ch }, () => new Float32Array(len));
  }
  getChannelData(c: number) {
    return this.channels[c];
  }
}

export class SimNode {
  ctx: SimAudioContext;
  inputs: Array<{ node: SimNode; outIdx: number; inIdx: number }> = [];
  outputs: Array<{ target: SimNode | SimParam; outIdx: number; inIdx: number }> = [];
  lastOut: Float32Array[] = [new Float32Array(BLOCK), new Float32Array(BLOCK)];
  paramState = new Map<SimParam, { cur: number; sorted?: boolean }>();
  constructor(ctx: SimAudioContext) {
    this.ctx = ctx;
    ctx.allNodes.push(this);
  }
  connect(dest: SimNode | SimParam, outIdx = 0, inIdx = 0) {
    if (dest instanceof SimParam) {
      dest.sources.push({ node: this, outCh: outIdx });
      return dest;
    }
    this.outputs.push({ target: dest, outIdx, inIdx });
    dest.inputs.push({ node: this, outIdx, inIdx });
    return dest;
  }
  disconnect(dest?: SimNode, outIdx?: number) {
    if (!dest) {
      for (const o of this.outputs) {
        if (o.target instanceof SimNode) {
          o.target.inputs = o.target.inputs.filter((x) => x.node !== this);
        }
      }
      this.outputs = [];
    } else {
      this.outputs = this.outputs.filter((o) => o.target !== dest || (outIdx !== undefined && o.outIdx !== outIdx));
      dest.inputs = dest.inputs.filter((x) => x.node !== this);
    }
  }
  evalParam(p: SimParam, t: number): number {
    let st = this.paramState.get(p);
    if (!st) {
      st = { cur: p.value };
      this.paramState.set(p, st);
    }
    return p.evalAt(t, st);
  }
  process(_tStart: number, _n: number): void {}
}

export class SimGain extends SimNode {
  gain = new SimParam(1);
  tmpL = new Float32Array(BLOCK);
  tmpR = new Float32Array(BLOCK);
  process(tStart: number, n: number) {
    this.tmpL.fill(0);
    this.tmpR.fill(0);
    for (const inp of this.inputs) {
      const l = inp.node.lastOut[inp.outIdx] || inp.node.lastOut[0];
      const r = inp.node.lastOut.length > 1 && inp.outIdx === 0 ? inp.node.lastOut[1] : l;
      for (let i = 0; i < n; i++) {
        this.tmpL[i] += l[i];
        this.tmpR[i] += r[i];
      }
    }
    const g0 = this.evalParam(this.gain, tStart);
    const g1 = this.evalParam(this.gain, tStart + n / SR);
    const outL = this.lastOut[0];
    const outR = this.lastOut[1];
    for (let i = 0; i < n; i++) {
      const g = g0 + ((g1 - g0) * i) / n;
      outL[i] = this.tmpL[i] * g;
      outR[i] = this.tmpR[i] * g;
    }
  }
}

export class SimPeriodicWave {
  table: Float32Array;
  constructor(real: Float32Array, imag: Float32Array) {
    const N = 1024;
    const tbl = new Float32Array(N);
    const numH = Math.max(real.length, imag.length);
    let maxAbs = 0.0001;
    for (let i = 0; i < N; i++) {
      const ph = (2 * Math.PI * i) / N;
      let v = 0;
      for (let k = 1; k < numH; k++) {
        const rk = k < real.length ? real[k] : 0;
        const ik = k < imag.length ? imag[k] : 0;
        if (rk !== 0) v += rk * Math.cos(k * ph);
        if (ik !== 0) v += ik * Math.sin(k * ph);
      }
      tbl[i] = v;
      const av = v < 0 ? -v : v;
      if (av > maxAbs) maxAbs = av;
    }
    const norm = 1 / maxAbs;
    for (let i = 0; i < N; i++) tbl[i] *= norm;
    this.table = tbl;
  }
}

export class SimOsc extends SimNode {
  type: OscillatorType = 'sine';
  periodicWave: SimPeriodicWave | null = null;
  frequency = new SimParam(440);
  detune = new SimParam(0);
  startT = Infinity;
  stopT = Infinity;
  phase = 0;
  constructor(ctx: SimAudioContext) {
    super(ctx);
    ctx.sources.push(this);
  }
  setPeriodicWave(wave: SimPeriodicWave) {
    this.periodicWave = wave;
    this.type = 'custom';
  }
  start(t = 0) { this.startT = t; }
  stop(t = Infinity) { this.stopT = t; }
  process(tStart: number, n: number) {
    const outL = this.lastOut[0];
    const outR = this.lastOut[1];
    const tEnd = tStart + n / SR;
    if (tEnd < this.startT || tStart >= this.stopT) {
      outL.fill(0);
      outR.fill(0);
      return;
    }
    const tbl = this.periodicWave?.table;
    const tblLen = tbl ? tbl.length : 0;
    for (let i = 0; i < n; i++) {
      const t = tStart + i / SR;
      if (t < this.startT || t >= this.stopT) {
        outL[i] = 0;
        outR[i] = 0;
        continue;
      }
      const f = this.evalParam(this.frequency, t);
      const det = this.evalParam(this.detune, t);
      const ef = Math.max(0, Math.min(SR * 0.49, f * Math.pow(2, det / 1200)));
      this.phase += ef / SR;
      this.phase -= Math.floor(this.phase);
      const p = this.phase;
      let s = 0;
      if (tbl) {
        const pos = p * tblLen;
        const i0 = Math.floor(pos) % tblLen;
        const i1 = (i0 + 1) % tblLen;
        const frac = pos - Math.floor(pos);
        s = tbl[i0] * (1 - frac) + tbl[i1] * frac;
      } else if (this.type === 'sine') s = Math.sin(2 * Math.PI * p);
      else if (this.type === 'triangle') s = 1 - 4 * Math.abs(Math.round(p - 0.25) - (p - 0.25));
      else if (this.type === 'sawtooth') s = 2 * (p - Math.floor(p + 0.5));
      else if (this.type === 'square') s = p < 0.5 ? 1 : -1;
      outL[i] = s;
      outR[i] = s;
    }
  }
}

export class SimBufSrc extends SimNode {
  buffer: SimBuffer | null = null;
  detune = new SimParam(0);
  playbackRate = new SimParam(1);
  loop = false;
  startT = Infinity;
  stopT = Infinity;
  offsetSec = 0;
  pos = 0;
  started = false;
  truncatedNoise = false;
  constructor(ctx: SimAudioContext) {
    super(ctx);
    ctx.sources.push(this);
  }
  start(t = 0, offset = 0, dur = Infinity) {
    this.startT = t;
    this.offsetSec = offset;
    this.stopT = Math.min(this.stopT, t + dur);
    if (this.buffer && !this.loop && Number.isFinite(dur)) {
      if (offset + dur > this.buffer.duration + 0.005) {
        this.truncatedNoise = true;
      }
    }
  }
  stop(t = Infinity) { this.stopT = Math.min(this.stopT, t); }
  process(tStart: number, n: number) {
    const outL = this.lastOut[0];
    const outR = this.lastOut[1];
    const tEnd = tStart + n / SR;
    if (!this.buffer || tEnd < this.startT || tStart >= this.stopT) {
      outL.fill(0);
      outR.fill(0);
      return;
    }
    const data = this.buffer.channels[0];
    const len = data.length;
    for (let i = 0; i < n; i++) {
      const t = tStart + i / SR;
      if (t < this.startT || t >= this.stopT) {
        outL[i] = 0;
        outR[i] = 0;
        continue;
      }
      if (!this.started) {
        this.pos = this.offsetSec * this.buffer.sampleRate;
        this.started = true;
      }
      const det = this.evalParam(this.detune, t);
      const rate = this.evalParam(this.playbackRate, t) * Math.pow(2, det / 1200) * (this.buffer.sampleRate / SR);
      if (this.pos >= len) {
        if (this.loop) this.pos %= len;
        else { outL[i] = 0; outR[i] = 0; continue; }
      }
      const idx = Math.floor(this.pos);
      const frac = this.pos - idx;
      const s0 = data[idx];
      const s1 = idx + 1 < len ? data[idx + 1] : (this.loop ? data[0] : 0);
      const v = s0 + (s1 - s0) * frac;
      outL[i] = v;
      outR[i] = v;
      this.pos += rate;
    }
  }
}

export class SimBiquad extends SimNode {
  type: BiquadFilterType = 'lowpass';
  frequency = new SimParam(350);
  Q = new SimParam(1);
  gain = new SimParam(0);
  x1 = [0, 0]; x2 = [0, 0]; y1 = [0, 0]; y2 = [0, 0];
  inL = new Float32Array(BLOCK);
  inR = new Float32Array(BLOCK);
  badFreqCount = 0;
  minFreqSeen = Infinity;
  maxFreqSeen = -Infinity;
  process(tStart: number, n: number) {
    this.inL.fill(0);
    this.inR.fill(0);
    for (const inp of this.inputs) {
      const l = inp.node.lastOut[inp.outIdx] || inp.node.lastOut[0];
      const r = inp.node.lastOut.length > 1 && inp.outIdx === 0 ? inp.node.lastOut[1] : l;
      for (let i = 0; i < n; i++) {
        this.inL[i] += l[i];
        this.inR[i] += r[i];
      }
    }
    const rawF = this.evalParam(this.frequency, tStart);
    if (this.inputs.length > 0 && (rawF <= 0 || rawF >= SR * 0.5)) this.badFreqCount++;
    if (this.inputs.length > 0 && rawF < this.minFreqSeen) this.minFreqSeen = rawF;
    if (this.inputs.length > 0 && rawF > this.maxFreqSeen) this.maxFreqSeen = rawF;
    const freq = Math.max(10, Math.min(SR * 0.49, rawF));
    const q = Math.max(0.01, this.evalParam(this.Q, tStart));
    const gDb = this.evalParam(this.gain, tStart);

    const w0 = (2 * Math.PI * freq) / SR;
    const cos = Math.cos(w0);
    const sin = Math.sin(w0);
    const alpha = sin / (2 * q);
    const A = Math.pow(10, gDb / 40);
    let b0 = 1, b1 = 0, b2 = 0, a0 = 1, a1 = 0, a2 = 0;
    if (this.type === 'lowpass') {
      b0 = (1 - cos) / 2; b1 = 1 - cos; b2 = (1 - cos) / 2;
      a0 = 1 + alpha; a1 = -2 * cos; a2 = 1 - alpha;
    } else if (this.type === 'highpass') {
      b0 = (1 + cos) / 2; b1 = -(1 + cos); b2 = (1 + cos) / 2;
      a0 = 1 + alpha; a1 = -2 * cos; a2 = 1 - alpha;
    } else if (this.type === 'bandpass') {
      b0 = alpha; b1 = 0; b2 = -alpha;
      a0 = 1 + alpha; a1 = -2 * cos; a2 = 1 - alpha;
    } else if (this.type === 'peaking') {
      b0 = 1 + alpha * A; b1 = -2 * cos; b2 = 1 - alpha * A;
      a0 = 1 + alpha / A; a1 = -2 * cos; a2 = 1 - alpha / A;
    } else if (this.type === 'allpass') {
      b0 = 1 - alpha; b1 = -2 * cos; b2 = 1 + alpha;
      a0 = 1 + alpha; a1 = -2 * cos; a2 = 1 - alpha;
    }
    const ib0 = b0 / a0, ib1 = b1 / a0, ib2 = b2 / a0, ia1 = a1 / a0, ia2 = a2 / a0;
    for (let c = 0; c < 2; c++) {
      const inp = c === 0 ? this.inL : this.inR;
      const out = this.lastOut[c];
      let x1 = this.x1[c], x2 = this.x2[c], y1 = this.y1[c], y2 = this.y2[c];
      for (let i = 0; i < n; i++) {
        const x0 = inp[i];
        const y0 = ib0 * x0 + ib1 * x1 + ib2 * x2 - ia1 * y1 - ia2 * y2;
        x2 = x1; x1 = x0; y2 = y1; y1 = y0;
        out[i] = y0;
      }
      this.x1[c] = x1; this.x2[c] = x2; this.y1[c] = y1; this.y2[c] = y2;
    }
  }
}

export class SimWaveShaper extends SimNode {
  curve: Float32Array | null = null;
  oversample: OverSampleType = 'none';
  inL = new Float32Array(BLOCK);
  inR = new Float32Array(BLOCK);
  prevL = 0;
  prevR = 0;
  sample(x: number): number {
    if (!this.curve || this.curve.length === 0) return x;
    const len = this.curve.length;
    const pos = ((Math.max(-1, Math.min(1, x)) + 1) * 0.5) * (len - 1);
    const i0 = Math.floor(pos);
    const i1 = Math.min(len - 1, i0 + 1);
    const frac = pos - i0;
    return this.curve[i0] * (1 - frac) + this.curve[i1] * frac;
  }
  process(_t: number, n: number) {
    this.inL.fill(0); this.inR.fill(0);
    for (const inp of this.inputs) {
      const l = inp.node.lastOut[inp.outIdx] || inp.node.lastOut[0];
      const r = inp.node.lastOut.length > 1 && inp.outIdx === 0 ? inp.node.lastOut[1] : l;
      for (let i = 0; i < n; i++) { this.inL[i] += l[i]; this.inR[i] += r[i]; }
    }
    if (this.oversample === '2x' || this.oversample === '4x') {
      for (let i = 0; i < n; i++) {
        const xl = this.inL[i];
        const midL = 0.5 * (this.prevL + xl);
        this.lastOut[0][i] = 0.5 * (this.sample(midL) + this.sample(xl));
        this.prevL = xl;
        const xr = this.inR[i];
        const midR = 0.5 * (this.prevR + xr);
        this.lastOut[1][i] = 0.5 * (this.sample(midR) + this.sample(xr));
        this.prevR = xr;
      }
    } else {
      for (let i = 0; i < n; i++) {
        this.lastOut[0][i] = this.sample(this.inL[i]);
        this.lastOut[1][i] = this.sample(this.inR[i]);
      }
    }
  }
}

export class SimPanner extends SimNode {
  pan = new SimParam(0);
  inL = new Float32Array(BLOCK);
  inR = new Float32Array(BLOCK);
  process(tStart: number, n: number) {
    this.inL.fill(0); this.inR.fill(0);
    for (const inp of this.inputs) {
      const l = inp.node.lastOut[inp.outIdx] || inp.node.lastOut[0];
      const r = inp.node.lastOut.length > 1 && inp.outIdx === 0 ? inp.node.lastOut[1] : l;
      for (let i = 0; i < n; i++) { this.inL[i] += l[i]; this.inR[i] += r[i]; }
    }
    const pv = Math.max(-1, Math.min(1, this.evalParam(this.pan, tStart)));
    const x = (pv + 1) * 0.5;
    const gL = Math.cos((x * Math.PI) / 2);
    const gR = Math.sin((x * Math.PI) / 2);
    for (let i = 0; i < n; i++) {
      const mono = 0.5 * (this.inL[i] + this.inR[i]);
      this.lastOut[0][i] = mono * gL;
      this.lastOut[1][i] = mono * gR;
    }
  }
}

export class SimDelay extends SimNode {
  delayTime = new SimParam(0);
  bufL: Float32Array;
  bufR: Float32Array;
  wp = 0;
  inL = new Float32Array(BLOCK);
  inR = new Float32Array(BLOCK);
  constructor(ctx: SimAudioContext, maxSec = 1) {
    super(ctx);
    const cap = Math.max(BLOCK * 2, Math.ceil(maxSec * SR) + BLOCK);
    this.bufL = new Float32Array(cap);
    this.bufR = new Float32Array(cap);
  }
  process(tStart: number, n: number) {
    this.inL.fill(0); this.inR.fill(0);
    for (const inp of this.inputs) {
      const l = inp.node.lastOut[inp.outIdx] || inp.node.lastOut[0];
      const r = inp.node.lastOut.length > 1 && inp.outIdx === 0 ? inp.node.lastOut[1] : l;
      for (let i = 0; i < n; i++) { this.inL[i] += l[i]; this.inR[i] += r[i]; }
    }
    const dt = Math.max(0, this.evalParam(this.delayTime, tStart));
    const ds = Math.min(this.bufL.length - 2, dt * SR);
    const cap = this.bufL.length;
    for (let i = 0; i < n; i++) {
      this.bufL[this.wp] = this.inL[i];
      this.bufR[this.wp] = this.inR[i];
      let rp = this.wp - ds;
      if (rp < 0) rp += cap;
      const i0 = Math.floor(rp) % cap;
      const i1 = (i0 + 1) % cap;
      const f = rp - Math.floor(rp);
      this.lastOut[0][i] = this.bufL[i0] * (1 - f) + this.bufL[i1] * f;
      this.lastOut[1][i] = this.bufR[i0] * (1 - f) + this.bufR[i1] * f;
      this.wp = (this.wp + 1) % cap;
    }
  }
}

export function fftRadix2(re: Float64Array, im: Float64Array, invert: boolean): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      let tmp = re[i]; re[i] = re[j]; re[j] = tmp;
      tmp = im[i]; im[i] = im[j]; im[j] = tmp;
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (2 * Math.PI / len) * (invert ? -1 : 1);
    const wlenRe = Math.cos(ang);
    const wlenIm = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let wRe = 1, wIm = 0;
      const half = len >> 1;
      for (let j = 0; j < half; j++) {
        const uRe = re[i + j], uIm = im[i + j];
        const vRe = re[i + j + half] * wRe - im[i + j + half] * wIm;
        const vIm = re[i + j + half] * wIm + im[i + j + half] * wRe;
        re[i + j] = uRe + vRe; im[i + j] = uIm + vIm;
        re[i + j + half] = uRe - vRe; im[i + j + half] = uIm - vIm;
        const nRe = wRe * wlenRe - wIm * wlenIm;
        wIm = wRe * wlenIm + wIm * wlenRe;
        wRe = nRe;
      }
    }
  }
  if (invert) {
    const inv = 1 / n;
    for (let i = 0; i < n; i++) { re[i] *= inv; im[i] *= inv; }
  }
}

// Fast partitioned FFT convolver (partition size = BLOCK = 128, FFT size = 256)
export class SimConvolver extends SimNode {
  buffer: SimBuffer | null = null;
  normalize = true;
  private cachedBuf: SimBuffer | null = null;
  private partsLRe: Float64Array[] = [];
  private partsLIm: Float64Array[] = [];
  private partsRRe: Float64Array[] = [];
  private partsRIm: Float64Array[] = [];
  private fdlRe: Float64Array[] = [];
  private fdlIm: Float64Array[] = [];
  private fdlIdx = 0;
  private ovL = new Float64Array(BLOCK);
  private ovR = new Float64Array(BLOCK);
  private fftRe = new Float64Array(BLOCK * 2);
  private fftIm = new Float64Array(BLOCK * 2);
  private accRe = new Float64Array(BLOCK * 2);
  private accIm = new Float64Array(BLOCK * 2);
  inL = new Float32Array(BLOCK);
  inR = new Float32Array(BLOCK);
  nonZeroTail = 0;

  private buildPartitions(buf: SimBuffer) {
    this.cachedBuf = buf;
    const irL = buf.channels[0];
    const irR = buf.channels[Math.min(1, buf.channels.length - 1)];
    const numP = Math.max(1, Math.ceil(buf.length / BLOCK));
    const fftN = BLOCK * 2;
    this.partsLRe = []; this.partsLIm = [];
    this.partsRRe = []; this.partsRIm = [];
    this.fdlRe = []; this.fdlIm = [];
    for (let p = 0; p < numP; p++) {
      const lRe = new Float64Array(fftN), lIm = new Float64Array(fftN);
      const rRe = new Float64Array(fftN), rIm = new Float64Array(fftN);
      const off = p * BLOCK;
      const end = Math.min(buf.length, off + BLOCK);
      for (let i = off; i < end; i++) {
        lRe[i - off] = irL[i];
        rRe[i - off] = irR[i];
      }
      fftRadix2(lRe, lIm, false);
      fftRadix2(rRe, rIm, false);
      this.partsLRe.push(lRe); this.partsLIm.push(lIm);
      this.partsRRe.push(rRe); this.partsRIm.push(rIm);
      this.fdlRe.push(new Float64Array(fftN));
      this.fdlIm.push(new Float64Array(fftN));
    }
    this.fdlIdx = 0;
    this.ovL.fill(0);
    this.ovR.fill(0);
  }

  process(_t: number, n: number) {
    this.inL.fill(0); this.inR.fill(0);
    let hasSig = false;
    for (const inp of this.inputs) {
      const l = inp.node.lastOut[inp.outIdx] || inp.node.lastOut[0];
      const r = inp.node.lastOut.length > 1 && inp.outIdx === 0 ? inp.node.lastOut[1] : l;
      for (let i = 0; i < n; i++) {
        if (l[i] !== 0 || r[i] !== 0) hasSig = true;
        this.inL[i] += l[i];
        this.inR[i] += r[i];
      }
    }
    if (!this.buffer || (!hasSig && this.nonZeroTail <= 0)) {
      this.lastOut[0].fill(0);
      this.lastOut[1].fill(0);
      return;
    }
    if (this.cachedBuf !== this.buffer) {
      this.buildPartitions(this.buffer);
    }
    if (hasSig) this.nonZeroTail = this.buffer.length + BLOCK;
    else this.nonZeroTail -= n;

    const fftN = BLOCK * 2;
    const numP = this.partsLRe.length;
    const inRe = this.fdlRe[this.fdlIdx];
    const inIm = this.fdlIm[this.fdlIdx];
    inRe.fill(0); inIm.fill(0);
    for (let i = 0; i < n; i++) inRe[i] = 0.5 * (this.inL[i] + this.inR[i]);
    // wait: preserve true stereo L/R separately if needed! Let's check input stereo:
    // Actually store L and R separately? Wait: let's convolve L with irL and R with irR via packed complex FFT or check if L===R:
    let stereoDiff = false;
    for (let i = 0; i < n; i++) {
      if (this.inL[i] !== this.inR[i]) { stereoDiff = true; break; }
    }
    if (!stereoDiff) {
      for (let i = 0; i < n; i++) inRe[i] = this.inL[i];
      fftRadix2(inRe, inIm, false);
      // L channel
      this.accRe.fill(0); this.accIm.fill(0);
      for (let p = 0; p < numP; p++) {
        const fi = (this.fdlIdx - p + numP) % numP;
        const xRe = this.fdlRe[fi], xIm = this.fdlIm[fi];
        const hRe = this.partsLRe[p], hIm = this.partsLIm[p];
        for (let k = 0; k < fftN; k++) {
          this.accRe[k] += xRe[k] * hRe[k] - xIm[k] * hIm[k];
          this.accIm[k] += xRe[k] * hIm[k] + xIm[k] * hRe[k];
        }
      }
      fftRadix2(this.accRe, this.accIm, true);
      for (let i = 0; i < n; i++) {
        this.lastOut[0][i] = this.accRe[i] + this.ovL[i];
        this.ovL[i] = this.accRe[i + BLOCK];
      }
      // R channel
      this.accRe.fill(0); this.accIm.fill(0);
      for (let p = 0; p < numP; p++) {
        const fi = (this.fdlIdx - p + numP) % numP;
        const xRe = this.fdlRe[fi], xIm = this.fdlIm[fi];
        const hRe = this.partsRRe[p], hIm = this.partsRIm[p];
        for (let k = 0; k < fftN; k++) {
          this.accRe[k] += xRe[k] * hRe[k] - xIm[k] * hIm[k];
          this.accIm[k] += xRe[k] * hIm[k] + xIm[k] * hRe[k];
        }
      }
      fftRadix2(this.accRe, this.accIm, true);
      for (let i = 0; i < n; i++) {
        this.lastOut[1][i] = this.accRe[i] + this.ovR[i];
        this.ovR[i] = this.accRe[i + BLOCK];
      }
    } else {
      // Encode L as real, R as imag in fdl? Wait: real IRs -> (L + iR) * H_R? No, separate L/R FFTs are cheap!
      for (let i = 0; i < n; i++) { inRe[i] = this.inL[i]; inIm[i] = this.inR[i]; }
      fftRadix2(inRe, inIm, false);
      // Unpack X_L[k] and X_R[k] from complex FFT of (L + jR)
      // X_L[k] = 0.5 * (Z[k] + conj(Z[N-k])), X_R[k] = -0.5j * (Z[k] - conj(Z[N-k]))
      this.fftRe.fill(0); this.fftIm.fill(0); // acc for L
      this.accRe.fill(0); this.accIm.fill(0); // acc for R
      for (let p = 0; p < numP; p++) {
        const fi = (this.fdlIdx - p + numP) % numP;
        const zRe = this.fdlRe[fi], zIm = this.fdlIm[fi];
        const hLRe = this.partsLRe[p], hLIm = this.partsLIm[p];
        const hRRe = this.partsRRe[p], hRIm = this.partsRIm[p];
        for (let k = 0; k < fftN; k++) {
          const mk = (fftN - k) & (fftN - 1);
          const xlRe = 0.5 * (zRe[k] + zRe[mk]);
          const xlIm = 0.5 * (zIm[k] - zIm[mk]);
          const xrRe = 0.5 * (zIm[k] + zIm[mk]);
          const xrIm = -0.5 * (zRe[k] - zRe[mk]);
          this.fftRe[k] += xlRe * hLRe[k] - xlIm * hLIm[k];
          this.fftIm[k] += xlRe * hLIm[k] + xlIm * hLRe[k];
          this.accRe[k] += xrRe * hRRe[k] - xrIm * hRIm[k];
          this.accIm[k] += xrRe * hRIm[k] + xrIm * hRRe[k];
        }
      }
      fftRadix2(this.fftRe, this.fftIm, true);
      fftRadix2(this.accRe, this.accIm, true);
      for (let i = 0; i < n; i++) {
        this.lastOut[0][i] = this.fftRe[i] + this.ovL[i];
        this.ovL[i] = this.fftRe[i + BLOCK];
        this.lastOut[1][i] = this.accRe[i] + this.ovR[i];
        this.ovR[i] = this.accRe[i + BLOCK];
      }
    }
    this.fdlIdx = (this.fdlIdx + 1) % numP;
  }
}

export class SimSplitter extends SimNode {
  process(_t: number, n: number) {
    this.lastOut[0].fill(0);
    this.lastOut[1].fill(0);
    for (const inp of this.inputs) {
      const l = inp.node.lastOut[0];
      const r = inp.node.lastOut[1] || l;
      for (let i = 0; i < n; i++) { this.lastOut[0][i] += l[i]; this.lastOut[1][i] += r[i]; }
    }
  }
}

export class SimMerger extends SimNode {
  process(_t: number, n: number) {
    this.lastOut[0].fill(0);
    this.lastOut[1].fill(0);
    for (const inp of this.inputs) {
      const src = inp.node.lastOut[inp.outIdx] || inp.node.lastOut[0];
      const dst = this.lastOut[Math.min(1, inp.inIdx)];
      for (let i = 0; i < n; i++) dst[i] += src[i];
    }
  }
}

export class SimComp extends SimNode {
  threshold = new SimParam(-24);
  ratio = new SimParam(12);
  attack = new SimParam(0.003);
  release = new SimParam(0.25);
  knee = new SimParam(30);
  inL = new Float32Array(BLOCK);
  inR = new Float32Array(BLOCK);
  env = 0;
  process(tStart: number, n: number) {
    this.inL.fill(0); this.inR.fill(0);
    for (const inp of this.inputs) {
      const l = inp.node.lastOut[inp.outIdx] || inp.node.lastOut[0];
      const r = inp.node.lastOut.length > 1 && inp.outIdx === 0 ? inp.node.lastOut[1] : l;
      for (let i = 0; i < n; i++) { this.inL[i] += l[i]; this.inR[i] += r[i]; }
    }
    const thresh = Math.pow(10, this.evalParam(this.threshold, tStart) / 20);
    const ratio = Math.max(1, this.evalParam(this.ratio, tStart));
    const atk = Math.exp(-1 / (SR * Math.max(0.0005, this.evalParam(this.attack, tStart))));
    const rel = Math.exp(-1 / (SR * Math.max(0.005, this.evalParam(this.release, tStart))));
    for (let i = 0; i < n; i++) {
      const pk = Math.max(Math.abs(this.inL[i]), Math.abs(this.inR[i]));
      this.env = pk > this.env ? atk * this.env + (1 - atk) * pk : rel * this.env + (1 - rel) * pk;
      let g = 1;
      if (this.env > thresh) {
        const overDb = 20 * Math.log10(this.env / thresh);
        const redDb = overDb * (1 - 1 / ratio);
        g = Math.pow(10, -redDb / 20);
      }
      this.lastOut[0][i] = this.inL[i] * g;
      this.lastOut[1][i] = this.inR[i] * g;
    }
  }
}

export class SimAnalyser extends SimNode {
  fftSize = 1024;
  process(_t: number, n: number) {
    this.lastOut[0].fill(0); this.lastOut[1].fill(0);
    for (const inp of this.inputs) {
      const l = inp.node.lastOut[inp.outIdx] || inp.node.lastOut[0];
      const r = inp.node.lastOut.length > 1 && inp.outIdx === 0 ? inp.node.lastOut[1] : l;
      for (let i = 0; i < n; i++) { this.lastOut[0][i] += l[i]; this.lastOut[1][i] += r[i]; }
    }
  }
}

export class SimAudioContext {
  sampleRate = SR;
  currentTime = 0;
  allNodes: SimNode[] = [];
  sources: Array<SimOsc | SimBufSrc> = [];
  destination: SimGain;
  constructor() {
    this.destination = new SimGain(this);
  }
  resume() { return Promise.resolve(); }
  close() { return Promise.resolve(); }
  createGain() { return new SimGain(this); }
  createOscillator() { return new SimOsc(this); }
  createBufferSource() { return new SimBufSrc(this); }
  createBiquadFilter() { return new SimBiquad(this); }
  createWaveShaper() { return new SimWaveShaper(this); }
  createStereoPanner() { return new SimPanner(this); }
  createDelay(m = 1) { return new SimDelay(this, m); }
  createConvolver() { return new SimConvolver(this); }
  createChannelSplitter() { return new SimSplitter(this); }
  createChannelMerger() { return new SimMerger(this); }
  createDynamicsCompressor() { return new SimComp(this); }
  createAnalyser() { return new SimAnalyser(this); }
  createBuffer(ch: number, len: number, sr: number) { return new SimBuffer(ch, len, sr); }
  createPeriodicWave(real: Float32Array, imag: Float32Array) { return new SimPeriodicWave(real, imag); }

  topoOrder(): SimNode[] {
    const visited = new Set<SimNode>();
    const order: SimNode[] = [];
    const visit = (n: SimNode) => {
      if (visited.has(n)) return;
      visited.add(n);
      for (const inp of n.inputs) visit(inp.node);
      // Also visit AudioParam modulation sources (e.g. LFO -> Depth -> Filter.frequency / Delay.delayTime)
      for (const val of Object.values(n)) {
        if (val instanceof SimParam) {
          for (const src of val.sources) visit(src.node);
        }
      }
      order.push(n);
    };
    visit(this.destination);
    return order;
  }

  checkCutoffs(): { earlyCutMax: number; truncatedNoiseCount: number } {
    let earlyCutMax = 0;
    let truncatedNoiseCount = 0;
    for (const s of this.sources) {
      if (s instanceof SimBufSrc && s.truncatedNoise) truncatedNoiseCount++;
      if (!Number.isFinite(s.stopT)) continue;
      for (const out of s.outputs) {
        if (out.target instanceof SimGain) {
          const gEnd = out.target.gain.maxScheduledTime();
          if (gEnd > s.stopT + 0.002) {
            const diff = gEnd - s.stopT;
            if (diff > earlyCutMax) earlyCutMax = diff;
          }
        }
      }
    }
    return { earlyCutMax, truncatedNoiseCount };
  }

  render(sec: number, onTime?: (t: number) => void) {
    const totalSamples = Math.floor(sec * SR);
    const L = new Float32Array(totalSamples);
    const R = new Float32Array(totalSamples);
    if (onTime) onTime(0);
    let order = this.topoOrder();
    let lastTickT = 0;
    let firstNanNode: string | null = null;
    for (let pos = 0; pos < totalSamples; pos += BLOCK) {
      const n = Math.min(BLOCK, totalSamples - pos);
      const tStart = pos / SR;
      this.currentTime = tStart;
      if (onTime && tStart - lastTickT >= 0.05) {
        onTime(tStart);
        order = this.topoOrder();
        lastTickT = tStart;
      }
      for (let i = 0; i < order.length; i++) {
        const nd = order[i];
        nd.process(tStart, n);
        if (!firstNanNode) {
          for (let si = 0; si < n; si++) {
            if (!Number.isFinite(nd.lastOut[0][si]) || !Number.isFinite(nd.lastOut[1][si])) {
              firstNanNode = `${nd.constructor.name}@t=${tStart.toFixed(3)}s#${si}`;
              break;
            }
          }
        }
      }
      L.set(this.destination.lastOut[0].subarray(0, n), pos);
      R.set(this.destination.lastOut[1].subarray(0, n), pos);
    }
    let badBiquads = 0;
    let minBiquadF = Infinity;
    for (const nd of this.allNodes) {
      if (nd instanceof SimBiquad) {
        if (nd.badFreqCount > 0) badBiquads++;
        if (nd.minFreqSeen < minBiquadF) minBiquadF = nd.minFreqSeen;
      }
    }
    const { earlyCutMax, truncatedNoiseCount } = this.checkCutoffs();
    return { L, R, badBiquads, minBiquadF, maxNodes: order.length, earlyCutMax, truncatedNoiseCount, firstNanNode };
  }
}

(globalThis as any).AudioContext = SimAudioContext;
(globalThis as any).window = { setInterval: () => 0, clearInterval: () => {} };

export function analyzePCM(L: Float32Array, R: Float32Array, startSec: number, endSec: number) {
  const s0 = Math.max(0, Math.floor(startSec * SR));
  const s1 = Math.min(L.length, Math.floor(endSec * SR));
  let sumSq = 0, peak = 0, dc = 0, clips = 0, jumps = 0, nans = 0, diffSq = 0, maxDelta = 0;
  for (let i = s0; i < s1; i++) {
    const v = 0.5 * (L[i] + R[i]);
    if (!Number.isFinite(v)) { nans++; continue; }
    const aL = Math.abs(L[i]), aR = Math.abs(R[i]);
    if (aL > peak) peak = aL;
    if (aR > peak) peak = aR;
    if (aL >= 0.995 || aR >= 0.995) clips++;
    sumSq += v * v;
    dc += v;
    if (i > s0) {
      const d = v - 0.5 * (L[i - 1] + R[i - 1]);
      const dL = Math.abs(L[i] - L[i - 1]);
      const dR = Math.abs(R[i] - R[i - 1]);
      const md = Math.max(dL, dR);
      if (md > maxDelta) maxDelta = md;
      diffSq += d * d;
      if (Math.abs(d) > 0.35) jumps++;
    }
  }
  const n = Math.max(1, s1 - s0);
  const rms = Math.sqrt(sumSq / n);
  const hfRatio = rms > 1e-6 ? Math.sqrt(diffSq / n) / rms : 0;
  return { peak, rms, db: 20 * Math.log10(Math.max(1e-7, rms)), dc: dc / n, clips, jumps, nans, hfRatio, maxDelta };
}

export function renderCode(code: string, seekBar: number, renderSec: number, shortRev = true) {
  const ev = evaluateCode(code);
  const errs = ev.sections.filter((s) => s.err).map((s) => s.err);
  if (errs.length) throw new Error(errs.join('; '));
  const eng = new AudioEngine();
  eng.setProviders(() => ev.tracks, () => ev.mod);
  eng.initAudio();
  const ctx = eng.ctx as unknown as SimAudioContext;
  if (shortRev) {
    for (const nd of ctx.allNodes) {
      if (nd instanceof SimConvolver && nd.buffer && nd.buffer.length > 10000) {
        nd.buffer = ctx.createBuffer(2, 64, SR);
      }
    }
  }
  eng.bpm = ev.bpm ?? 138;
  eng.setMeter(ev.meterNum, ev.meterDen);
  eng.playing = true;
  eng.anchorC = Math.max(0, seekBar - 1);
  eng.anchorT = 0.02;
  eng.schedTo = eng.anchorC;
  return ctx.render(renderSec, (t) => {
    ctx.currentTime = t;
    (eng as any).tick();
  });
}

export function spectralMetrics(L: Float32Array, R: Float32Array, startSec: number) {
  const N = 2048;
  const s0 = Math.max(0, Math.min(L.length - N, Math.floor(startSec * SR)));
  const re = new Float64Array(N);
  const im = new Float64Array(N);
  for (let n = 0; n < N; n++) {
    const win = 0.5 * (1 - Math.cos((2 * Math.PI * n) / (N - 1)));
    re[n] = 0.5 * (L[s0 + n] + R[s0 + n]) * win;
  }
  fftRadix2(re, im, false);
  let totalE = 0, hiE = 0, logSum = 0, arithSum = 0, bins = 0;
  let peakBin = 1, peakMag = 0;
  for (let k = 1; k < N / 2; k++) {
    const p = re[k] * re[k] + im[k] * im[k];
    const hz = (k * SR) / N;
    totalE += p;
    if (hz > 5000) hiE += p;
    if (hz > 200 && hz < 12000) {
      logSum += Math.log(p + 1e-18);
      arithSum += p;
      bins++;
    }
    if (p > peakMag && hz > 30) {
      peakMag = p;
      peakBin = k;
    }
  }
  const peakHz = (peakBin * SR) / N;
  const flatness = Math.exp(logSum / Math.max(1, bins)) / Math.max(1e-18, arithSum / Math.max(1, bins));
  const hiPct = (hiE / Math.max(1e-18, totalE)) * 100;
  return { peakHz, flatness, hiPct };
}

