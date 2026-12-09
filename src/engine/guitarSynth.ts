// Physical-modelled Karplus-Strong guitar string synthesizer,
// asymmetric tube amp waveshapers, and 4x12 cabinet impulse responses.

const stringBufferCache = new Map<string, AudioBuffer>();
const MAX_STRING_CACHE = 500;

const cabIRCache = new Map<string, AudioBuffer>();
const ampCurveCache = new Map<string, Float32Array<ArrayBuffer>>();

function makeSeededRand(seed: number): () => number {
  let s = (seed | 0) ^ 0x9e3779b9;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function getGuitarCacheStats(): { strings: number; curves: number; cabs: number } {
  return {
    strings: stringBufferCache.size,
    curves: ampCurveCache.size,
    cabs: cabIRCache.size,
  };
}

export function hasPluckedStringBuffer(
  ctx: BaseAudioContext,
  freq: number,
  pm: number,
  pickup: string,
  isAcoustic = false,
  take = 0
): boolean {
  const clampedFreq = Math.max(40, Math.min(2400, freq));
  const pmQ = Math.round(Math.max(0, Math.min(1, pm)) * 12);
  const pk = pickup === 'neck' || pickup === 'mid' ? pickup : 'bridge';
  const tk = take ? 1 : 0;
  const key = `${ctx.sampleRate}|${Math.round(clampedFreq * 4)}|${pmQ}|${pk}|${isAcoustic ? 1 : 0}|${tk}`;
  return stringBufferCache.has(key);
}

export function getPluckedStringBuffer(
  ctx: BaseAudioContext,
  freq: number,
  pm: number,
  pickup: string,
  isAcoustic = false,
  take = 0
): AudioBuffer {
  const clampedFreq = Math.max(40, Math.min(2400, freq));
  const pmQ = Math.round(Math.max(0, Math.min(1, pm)) * 12);
  const pk = pickup === 'neck' || pickup === 'mid' ? pickup : 'bridge';
  const tk = take ? 1 : 0;
  const sr = ctx.sampleRate;
  const key = `${sr}|${Math.round(clampedFreq * 4)}|${pmQ}|${pk}|${isAcoustic ? 1 : 0}|${tk}`;

  const cached = stringBufferCache.get(key);
  if (cached) return cached;

  const pmNorm = pmQ / 12;
  const openDur = isAcoustic ? 1.85 : 1.75;
  const durSec = pmNorm > 0.72 ? 0.58 : Math.max(0.75, openDur - pmNorm * 1.15);
  const totalLen = Math.floor(sr * durSec);

  // Brightness & stiffness balance: singing highs without harsh static
  const freqScale = Math.min(1, Math.max(0, (clampedFreq - 82) / 560));
  const openBright = isAcoustic
    ? 0.70 + 0.09 * freqScale
    : Math.min(0.92, 0.84 + 0.07 * freqScale);
  const bright = openBright * (1 - pmNorm * (isAcoustic ? 0.44 : 0.58));
  const filterDelay = Math.max(0, 1 - bright);
  const period = Math.max(4.5, sr / clampedFreq - filterDelay);
  const N = Math.max(4, Math.floor(period));
  const frac = period - N;

  const rand = makeSeededRand(
    Math.round(clampedFreq * 13) +
      pmQ * 97 +
      (pk === 'neck' ? 311 : pk === 'mid' ? 193 : 53) +
      tk * 4099
  );

  // Pick position comb fraction
  const pickupRatio = isAcoustic ? 0.22 : pk === 'neck' ? 0.41 : pk === 'mid' ? 0.25 : 0.13;
  const pickOff = Math.max(1, Math.min(N - 1, Math.round(N * pickupRatio)));

  // Plucked steel-string excitation: cyclic 2-pass LP so N-1 wraps smoothly into 0 (zero periodic loop click)
  const rawExc = new Float32Array(N);
  const exc = new Float32Array(N);
  const excAlpha = isAcoustic ? 0.46 : 0.60 - 0.28 * pmNorm;
  const harmonicTilt = isAcoustic ? 0.86 : 0.74;
  const noiseAmt = isAcoustic ? 0.28 : 0.34 - 0.14 * pmNorm;
  for (let i = 0; i < N; i++) {
    const phase = i / N;
    const steel =
      Math.sin(phase * Math.PI * 2) * 0.42 +
      Math.sin(phase * Math.PI * 4) * 0.25 +
      Math.sin(phase * Math.PI * 6) * 0.15 * harmonicTilt +
      Math.sin(phase * Math.PI * 8) * 0.09 * harmonicTilt +
      Math.sin(phase * Math.PI * 10) * 0.055 * harmonicTilt +
      Math.sin(phase * Math.PI * 12) * 0.035 * harmonicTilt;
    const nz = rand() * 2 - 1;
    rawExc[i] = nz * noiseAmt + steel * 0.85;
  }
  let lp = 0;
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 0; i < N; i++) {
      lp = lp + excAlpha * (rawExc[i] - lp);
      exc[i] = lp;
    }
  }
  let excMean = 0;
  for (let i = 0; i < N; i++) excMean += exc[i];
  excMean /= N;
  for (let i = 0; i < N; i++) exc[i] -= excMean;

  // Pickup position comb filter + gentle neck/bridge impedance shaping
  const ring = new Float32Array(N + 2);
  const combDepth = isAcoustic ? 0.24 : pk === 'neck' ? 0.34 : 0.44;
  for (let i = 0; i < N; i++) {
    const delayed = exc[(i - pickOff + N) % N];
    ring[i] = exc[i] - delayed * combDepth;
  }
  ring[N] = ring[0];
  ring[N + 1] = ring[1];

  const out = new Float32Array(totalLen);

  // Frequency-scaled natural sustain (high notes sing smoothly, low palm mutes stop tight)
  const sustainBase = isAcoustic ? 0.58 : 0.62 + 0.12 * freqScale;
  const openLoss = Math.min(0.9996, Math.max(0.9968, Math.pow(sustainBase, 1 / Math.max(82, clampedFreq))));
  const pmLoss = Math.min(0.984, Math.max(0.918, Math.pow(0.0022, 1 / Math.max(82, clampedFreq))));
  const loss = openLoss * (1 - pmNorm) + pmLoss * pmNorm;

  let idx = 0;
  let prevSample = 0;
  let apState = 0;
  let maxAbs = 0.0001;
  const pickSamples = Math.min(totalLen, Math.floor(sr * (isAcoustic ? 0.006 : 0.0042)));
  // Unity-gain 1st-order stiffness allpass coefficient (real steel string inharmonicity)
  const disp = isAcoustic ? 0.04 : 0.06 * (1 - pmNorm * 0.5);
  // Subtle dual-polarization coupling (X/Y string plane beating) using 2-mul complex phasor (zero Math.sin in loop)
  const polRate = (isAcoustic ? 0.85 : 1.15) + tk * 0.37;
  const polDepth = pmNorm > 0.5 ? 0 : (isAcoustic ? 0.14 : 0.10) * (1 - pmNorm * 1.4);
  const polOff = Math.floor(N * 0.37);
  const polStep = (2 * Math.PI * polRate) / sr;
  const polCos = Math.cos(polStep);
  const polSin = Math.sin(polStep);
  let polRe = 1;
  let polIm = 0;
  const oneMinusFrac = 1 - frac;
  const oneMinusBright = 1 - bright;

  let pickNoiseLp = 0;
  for (let i = 0; i < totalLen; i++) {
    const nextIdx = idx + 1 >= N ? 0 : idx + 1;
    const s0 = ring[idx];
    const s1 = ring[nextIdx];
    const interpolated = s0 * oneMinusFrac + s1 * frac;

    const damped = loss * (bright * interpolated + oneMinusBright * prevSample);
    prevSample = interpolated;
    const dispersed = -disp * damped + apState;
    apState = damped + disp * dispersed;
    ring[idx] = dispersed * 0.996 + damped * 0.004;

    // Cross-polarization shimmer sampled from continuous history (avoids ring wrap discontinuity)
    let polSample = 0;
    if (polDepth > 0) {
      if (i >= polOff) {
        const ramp = i - polOff < 32 ? (i - polOff) / 32 : 1;
        polSample = out[i - polOff] * polIm * polDepth * ramp;
      }
      const nextRe = polRe * polCos - polIm * polSin;
      polIm = polRe * polSin + polIm * polCos;
      polRe = nextRe;
    }
    let sample = interpolated + polSample;
    if (i < pickSamples) {
      const clickEnv = 1 - i / pickSamples;
      const thump = Math.sin((i / pickSamples) * Math.PI) * (isAcoustic ? 0.15 : 0.14 + 0.10 * pmNorm);
      const plectrumChirp = Math.sin((i / pickSamples) * Math.PI * 3.0) * (isAcoustic ? 0.04 : 0.05) * clickEnv;
      pickNoiseLp += 0.28 * (rand() * 2 - 1 - pickNoiseLp);
      sample += pickNoiseLp * 0.015 * clickEnv + thump + plectrumChirp;
    }

    out[i] = sample;
    if (i >= pickSamples) {
      const abs = sample < 0 ? -sample : sample;
      if (abs > maxAbs) maxAbs = abs;
    }

    idx = nextIdx;
  }

  const normScale = (0.86 / Math.max(0.08, maxAbs)) * 1.04;
  const attackRamp = Math.min(totalLen, Math.floor(sr * (isAcoustic ? 0.0024 : 0.0016)));
  const fadeSamples = Math.min(totalLen, Math.floor(sr * 0.055));
  const fadeStart = totalLen - fadeSamples;
  for (let i = 0; i < totalLen; i++) {
    const ax = out[i] * normScale;
    const ax2 = ax * ax;
    let v = ax >= 3 ? 1 : ax <= -3 ? -1 : (ax * (27 + ax2)) / (27 + 9 * ax2);
    if (i < attackRamp) {
      const a = i / attackRamp;
      v *= 0.5 - 0.5 * Math.cos(Math.PI * a);
    }
    if (i > fadeStart) {
      const rem = (totalLen - i) / fadeSamples;
      v *= rem * rem;
    }
    out[i] = v;
  }

  const buf = ctx.createBuffer(1, totalLen, sr);
  buf.getChannelData(0).set(out);

  if (stringBufferCache.size >= MAX_STRING_CACHE) {
    const firstKey = stringBufferCache.keys().next().value;
    if (firstKey !== undefined) stringBufferCache.delete(firstKey);
  }
  stringBufferCache.set(key, buf);
  return buf;
}

export const AMP_STAGE_HEADROOM = 2.5;

export function getAmpCurve(amp: string, drive: number): Float32Array<ArrayBuffer> {
  const d = Math.round(Math.max(0, Math.min(1, drive)) * 20) / 20;
  const key = `${amp}|${d}`;
  const cached = ampCurveCache.get(key);
  if (cached) return cached;

  // High-resolution LUT + headroom domain (-2.5..+2.5) without zero-crossing crossover kink
  const n = 8193;
  const curve = new Float32Array(n);

  let k = 1.4 + d * 6.0;
  let asym = 0.12;
  if (amp === '5150') {
    k = 2.8 + d * 7.8;
    asym = 0.16;
  } else if (amp === 'recto') {
    k = 2.6 + d * 7.2;
    asym = 0.22;
  } else if (amp === 'jcm800') {
    k = 2.0 + d * 6.2;
    asym = 0.15;
  } else if (amp === 'crunch') {
    k = 1.5 + d * 4.2;
    asym = 0.11;
  } else if (amp === 'clean' || amp === 'acoustic') {
    k = 1.05 + d * 0.45;
    asym = 0.02;
  } else if (amp === 'fuzz') {
    k = 4.2 + d * 10.5;
    asym = 0.24;
  }

  // Evaluate raw asymmetric tube curve across expanded headroom domain (no hard +/-1 rail clipping inside WaveShaper)
  const evalRaw = (u: number): number => {
    const biased = k * u + asym * (0.45 + 0.55 * u * u);
    let y = Math.tanh(biased);
    if (amp === 'jcm800' || amp === 'crunch' || amp === 'recto') {
      y = y * 0.92 + Math.tanh(y * 1.15 - 0.06 * u * u) * 0.08;
    } else if (amp === 'fuzz') {
      y = Math.tanh(y * 1.32 + 0.12 * Math.sin(Math.max(-1.4, Math.min(1.4, u)) * Math.PI * 2));
    }
    return y;
  };

  const centerOffset = evalRaw(0);
  const norm = Math.max(
    0.35,
    Math.abs(evalRaw(AMP_STAGE_HEADROOM) - centerOffset),
    Math.abs(evalRaw(-AMP_STAGE_HEADROOM) - centerOffset)
  );

  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    const y = (evalRaw(x * AMP_STAGE_HEADROOM) - centerOffset) / norm;
    curve[i] = Math.max(-1, Math.min(1, y));
  }

  ampCurveCache.set(key, curve);
  return curve;
}

interface BiquadSpec {
  type: 'lowpass' | 'highpass' | 'peaking' | 'lowshelf';
  freq: number;
  q: number;
  gainDb?: number;
}

function runBiquad(buf: Float32Array, sr: number, spec: BiquadSpec): void {
  const w0 = (2 * Math.PI * spec.freq) / sr;
  const cos = Math.cos(w0);
  const sin = Math.sin(w0);
  const alpha = sin / (2 * Math.max(0.1, spec.q));
  const A = Math.pow(10, (spec.gainDb ?? 0) / 40);

  let b0 = 1, b1 = 0, b2 = 0, a0 = 1, a1 = 0, a2 = 0;

  if (spec.type === 'lowpass') {
    b0 = (1 - cos) / 2;
    b1 = 1 - cos;
    b2 = (1 - cos) / 2;
    a0 = 1 + alpha;
    a1 = -2 * cos;
    a2 = 1 - alpha;
  } else if (spec.type === 'highpass') {
    b0 = (1 + cos) / 2;
    b1 = -(1 + cos);
    b2 = (1 + cos) / 2;
    a0 = 1 + alpha;
    a1 = -2 * cos;
    a2 = 1 - alpha;
  } else if (spec.type === 'peaking') {
    b0 = 1 + alpha * A;
    b1 = -2 * cos;
    b2 = 1 - alpha * A;
    a0 = 1 + alpha / A;
    a1 = -2 * cos;
    a2 = 1 - alpha / A;
  } else if (spec.type === 'lowshelf') {
    const sqA = Math.sqrt(A);
    const beta = 2 * sqA * alpha;
    b0 = A * (A + 1 - (A - 1) * cos + beta);
    b1 = 2 * A * (A - 1 - (A + 1) * cos);
    b2 = A * (A + 1 - (A - 1) * cos - beta);
    a0 = A + 1 + (A - 1) * cos + beta;
    a1 = -2 * (A - 1 + (A + 1) * cos);
    a2 = A + 1 + (A - 1) * cos - beta;
  }

  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < buf.length; i++) {
    const x0 = buf[i];
    const y0 = (b0 * x0 + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2) / a0;
    x2 = x1;
    x1 = x0;
    y2 = y1;
    y1 = y0;
    buf[i] = y0;
  }
}

export function getCabinetIR(ctx: BaseAudioContext, cab: string): AudioBuffer {
  const key = `${cab}|${ctx.sampleRate}`;
  const cached = cabIRCache.get(key);
  if (cached) return cached;

  const sr = ctx.sampleRate;
  const len = Math.floor(sr * 0.056); // 56ms stereo cab + room mic IR
  const ir = ctx.createBuffer(2, len, sr);

  const specsMap: Record<string, BiquadSpec[]> = {
    v30: [
      { type: 'highpass', freq: 78, q: 0.9 },
      { type: 'peaking', freq: 112, q: 1.5, gainDb: 4.2 },
      { type: 'peaking', freq: 375, q: 1.15, gainDb: -5.0 },
      { type: 'peaking', freq: 1850, q: 1.4, gainDb: 4.5 },
      { type: 'peaking', freq: 3050, q: 1.6, gainDb: 2.8 },
      { type: 'peaking', freq: 4350, q: 2.0, gainDb: -4.8 },
      { type: 'lowpass', freq: 5200, q: 0.95 },
      { type: 'lowpass', freq: 5600, q: 0.72 },
    ],
    green: [
      { type: 'highpass', freq: 86, q: 0.85 },
      { type: 'peaking', freq: 125, q: 1.4, gainDb: 3.4 },
      { type: 'peaking', freq: 1080, q: 1.15, gainDb: 4.2 },
      { type: 'peaking', freq: 2550, q: 1.5, gainDb: 3.0 },
      { type: 'peaking', freq: 4200, q: 1.8, gainDb: -4.4 },
      { type: 'lowpass', freq: 4950, q: 0.95 },
      { type: 'lowpass', freq: 5400, q: 0.72 },
    ],
    mesa: [
      { type: 'highpass', freq: 68, q: 0.95 },
      { type: 'peaking', freq: 96, q: 1.6, gainDb: 5.0 },
      { type: 'peaking', freq: 410, q: 1.15, gainDb: -5.4 },
      { type: 'peaking', freq: 2250, q: 1.5, gainDb: 4.6 },
      { type: 'peaking', freq: 4400, q: 2.0, gainDb: -4.6 },
      { type: 'lowpass', freq: 5350, q: 0.95 },
      { type: 'lowpass', freq: 5750, q: 0.72 },
    ],
    combo: [
      { type: 'highpass', freq: 95, q: 0.78 },
      { type: 'peaking', freq: 210, q: 1.2, gainDb: 2.6 },
      { type: 'peaking', freq: 340, q: 1.0, gainDb: -2.0 },
      { type: 'peaking', freq: 2750, q: 1.35, gainDb: 3.2 },
      { type: 'lowpass', freq: 6400, q: 0.85 },
      { type: 'lowpass', freq: 6800, q: 0.72 },
    ],
    acoustic: [
      { type: 'highpass', freq: 72, q: 0.75 },
      { type: 'peaking', freq: 102, q: 2.0, gainDb: 4.8 },
      { type: 'peaking', freq: 215, q: 1.6, gainDb: 3.2 },
      { type: 'peaking', freq: 420, q: 1.15, gainDb: -3.5 },
      { type: 'peaking', freq: 3150, q: 1.2, gainDb: 2.8 },
      { type: 'lowpass', freq: 9000, q: 0.72 },
    ],
    direct: [
      { type: 'highpass', freq: 48, q: 0.7 },
      { type: 'lowpass', freq: 9800, q: 0.75 },
    ],
  };

  const specs = specsMap[cab] || specsMap.v30;

  for (let ch = 0; ch < 2; ch++) {
    const d = ir.getChannelData(ch);
    d[0] = 0.86;
    // Speaker cone phase + subtle cabinet room mic micro-reflections
    const taps =
      ch === 0
        ? [
            [0.0014, 0.21],
            [0.0038, -0.14],
            [0.0074, 0.08],
            [0.0128, -0.045],
          ]
        : [
            [0.0021, 0.19],
            [0.0049, -0.13],
            [0.0089, 0.075],
            [0.0145, -0.04],
          ];
    for (const [sec, amp] of taps) {
      const idx = Math.floor(sr * sec);
      if (idx < len) d[idx] += amp;
    }

    for (const s of specs) {
      const freqShift = ch === 1 && s.type === 'peaking' ? s.freq * 1.04 : s.freq;
      runBiquad(d, sr, { ...s, freq: freqShift });
    }

    let energy = 0;
    for (let i = 0; i < len; i++) energy += d[i] * d[i];
    const scale = 0.76 / Math.max(0.05, Math.sqrt(energy));
    for (let i = 0; i < len; i++) d[i] *= scale;
  }

  cabIRCache.set(key, ir);
  return ir;
}
