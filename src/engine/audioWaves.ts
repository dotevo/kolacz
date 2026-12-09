export function buildImpulseBuffer(
  ctx: BaseAudioContext,
  sec: number,
  decay: number
): AudioBuffer {
  const sr = ctx.sampleRate;
  const n = (sr * sec) | 0;
  const b = ctx.createBuffer(2, n, sr);
  const preDelaySamp = Math.floor(sr * 0.014);
  const earlyTapsL = [0.015, 0.023, 0.032, 0.044, 0.058, 0.073, 0.091];
  const earlyTapsR = [0.018, 0.027, 0.037, 0.051, 0.065, 0.081, 0.098];

  for (let c = 0; c < 2; c++) {
    const d = b.getChannelData(c);
    const taps = c === 0 ? earlyTapsL : earlyTapsR;
    // Diffused micro-burst early reflections (smoothed later by air-absorption LP so zero discrete clicks occur)
    const clusterLen = Math.max(8, Math.floor(sr * 0.0022));
    taps.forEach((secTap, idx) => {
      const pos = Math.floor(secTap * sr);
      const amp = (idx % 2 === 0 ? 1 : -1) * (0.09 / (1 + idx * 0.42));
      for (let j = 0; j < clusterLen && pos + j < n; j++) {
        const w = Math.sin(((j + 1) / (clusterLen + 1)) * Math.PI);
        d[pos + j] += amp * w * (0.65 + 0.35 * (Math.random() * 2 - 1));
      }
    });

    let lp = 0;
    let hp = 0;
    let prevIn = 0;
    let energy = 0;
    for (let i = preDelaySamp; i < n; i++) {
      const progress = (i - preDelaySamp) / Math.max(1, n - preDelaySamp);
      const env = Math.pow(1 - progress, decay) * Math.min(1, (i - preDelaySamp) / (sr * 0.028));
      const raw = (Math.random() * 2 - 1) * env * 0.85 + d[i] * 0.45;
      // Progressive air absorption lowpass + subtle DC/mud block applied across BOTH early reflections & tail
      const dampAlpha = 0.56 - 0.44 * Math.pow(progress, 0.72);
      lp = lp + dampAlpha * (raw - lp);
      hp = 0.985 * (hp + lp - prevIn);
      prevIn = lp;
      d[i] = hp;
      energy += hp * hp;
    }

    // Normalize true total impulse RMS energy consistently across all sample rates (unit-scaled wet return)
    const norm = 0.62 / Math.max(0.05, Math.sqrt(energy));
    for (let i = 0; i < n; i++) d[i] *= norm;
  }
  return b;
}

export function buildPeriodicWaves(ctx: BaseAudioContext): {
  waves: Record<string, PeriodicWave>;
  vocalWaveScale: number[];
} {
  const waves: Record<string, PeriodicWave> = {};
  const mk = (harms: number[]): PeriodicWave => {
    const real = new Float32Array(harms.length);
    const imag = new Float32Array(harms);
    return ctx.createPeriodicWave(real, imag);
  };

  // Grand piano soundboard spectrum (zero sawtooth buzz)
  waves.piano = mk([0, 1.0, 0.44, 0.25, 0.14, 0.08, 0.04, 0.02, 0.01]);

  // Bowed string Helmholtz spectrum (smoother upper partials for violin/cello/strings)
  const bowed = new Array<number>(25).fill(0);
  for (let k = 1; k < bowed.length; k++) {
    bowed[k] = (k % 2 === 1 ? 1.0 : 0.76) / Math.pow(k, 1.34);
  }
  waves.bowed = mk(bowed);

  // Symphonic brass horn spectrum
  const brass = new Array<number>(21).fill(0);
  for (let k = 1; k < brass.length; k++) {
    brass[k] = Math.exp(-0.075 * (k - 1)) / Math.pow(k, 0.68);
  }
  waves.brass = mk(brass);

  // 6-drawbar Hammond B3 tonewheel profile (played at f * 0.5 -> 16', 8', 5-1/3', 4', 2-2/3', 2')
  waves.organ = mk([0, 0.38, 0.58, 0.3, 0.38, 0, 0.22, 0, 0.14]);

  // Analog warm sawtooth (creamy Roland/Moog rolloff)
  const warmSaw = new Array<number>(21).fill(0);
  for (let k = 1; k < warmSaw.length; k++) {
    warmSaw[k] = (1 / k) * (1 / (1 + (k / 13) * (k / 13)));
  }
  waves.warmSaw = mk(warmSaw);

  // Choir vocal glottal source
  const choir = new Array<number>(17).fill(0);
  for (let k = 1; k < choir.length; k++) {
    choir[k] = 1 / Math.pow(k, 1.42);
  }
  waves.choir = mk(choir);

  // Expressive singing vocal glottal+lip-radiation waves (LF-like tilt: warm chest + crisp F2/F3, zero >4.5kHz fizz)
  const peakSinSeries = (harms: number[]): number => {
    const N = 256;
    let maxAbs = 0.0001;
    for (let i = 0; i < N; i++) {
      const ph = (2 * Math.PI * i) / N;
      let v = 0;
      for (let k = 1; k < harms.length; k++) {
        if (harms[k] !== 0) v += harms[k] * Math.sin(k * ph);
      }
      const av = v < 0 ? -v : v;
      if (av > maxAbs) maxAbs = av;
    }
    return maxAbs;
  };

  const vocalSoft = new Array<number>(41).fill(0);
  for (let k = 1; k < vocalSoft.length; k++) {
    vocalSoft[k] = (1 / Math.pow(k, 0.88)) * (1 / (1 + Math.pow(k / 30, 3.4)));
  }
  waves.vocalSoft = mk(vocalSoft);
  const softPeak = peakSinSeries(vocalSoft);

  const vocalBright = new Array<number>(49).fill(0);
  for (let k = 1; k < vocalBright.length; k++) {
    vocalBright[k] = (1 / Math.pow(k, 0.7)) * (1 / (1 + Math.pow(k / 36, 3.4)));
  }
  waves.vocalBright = mk(vocalBright);
  const brightPeak = peakSinSeries(vocalBright);

  // Pre-blended 11-step tense curves (vocal_t0..vocal_t10) halve per-unison oscillator & gain node counts
  const vocalWaveScale = new Array<number>(11).fill(1);
  for (let ti = 0; ti <= 10; ti++) {
    const tNorm = ti / 10;
    const wSoft = (0.72 * (1 - tNorm * 0.5)) / softPeak;
    const wBright = (0.34 + tNorm * 0.8) / brightPeak;
    const blended = new Array<number>(vocalBright.length).fill(0);
    for (let k = 1; k < blended.length; k++) {
      blended[k] = (k < vocalSoft.length ? vocalSoft[k] * wSoft : 0) + vocalBright[k] * wBright;
    }
    waves[`vocal_t${ti}`] = mk(blended);
    vocalWaveScale[ti] = peakSinSeries(blended);
  }

  // Concert harp plucked gut-string spectrum
  waves.harp = mk([0, 1.0, 0.52, 0.28, 0.16, 0.09, 0.05, 0.025, 0.012]);

  // Japanese koto bright silk-string over movable bridge
  waves.koto = mk([0, 1.0, 0.64, 0.48, 0.35, 0.24, 0.17, 0.12, 0.08, 0.05, 0.025]);

  // Solo expressive saxophone reed spectrum
  waves.sax = mk([0, 1.0, 0.78, 0.62, 0.44, 0.28, 0.18, 0.11, 0.06, 0.03]);

  // Band-limited chiptune 25% pulse & square waves (zero aliasing)
  const pulse25 = new Array<number>(17).fill(0);
  const squareBL = new Array<number>(18).fill(0);
  for (let k = 1; k < 17; k++) {
    const taper = 1 / (1 + Math.pow(k / 14, 4));
    pulse25[k] = (Math.sin(k * Math.PI * 0.25) / (k * Math.PI * 0.25)) * taper;
    squareBL[k] = k % 2 === 1 ? (1 / k) * taper : 0;
  }
  waves.pulse25 = mk(pulse25);
  waves.squareBL = mk(squareBL);

  return { waves, vocalWaveScale };
}

export function buildMasterSoftClipCurve(): Float32Array<ArrayBuffer> {
  const n = 1025;
  const curve = new Float32Array(n);
  const knee = 0.86;
  const head = 1 - knee;
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    const ax = Math.abs(x);
    if (ax <= knee) {
      curve[i] = x;
    } else {
      const sign = x < 0 ? -1 : 1;
      curve[i] = sign * (knee + head * Math.tanh((ax - knee) / head));
    }
  }
  return curve;
}

export function getOrBuildDriveCurve(
  cache: Record<number, Float32Array<ArrayBuffer>>,
  d: number
): Float32Array<ArrayBuffer> {
  const q = Math.round((Number.isFinite(d) ? d : 0.7) * 20) / 20;
  if (!cache[q]) {
    const a = new Float32Array(1024);
    const k = 1 + q * 42;
    const norm = Math.tanh(k);
    for (let i = 0; i < 1024; i++) {
      a[i] = Math.tanh(k * (i / 512 - 1)) / norm;
    }
    cache[q] = a;
  }
  return cache[q];
}
