import { TrackParams } from './dsl';
import { AudioVoiceHost } from './audioTypes';

export function playDrumVoice(
  host: AudioVoiceHost,
  name: string,
  t: number,
  p: TrackParams,
  bus: AudioNode,
  revBus: AudioNode
): void {
  const ctx = host.ctx;
  const hv = 0.88 + 0.12 * Math.random();
  const v = (p.gain ?? 1) * hv;
  const kv = p.gain ?? 1;

  const tone = (
    f0: number,
    f1: number,
    sw: number,
    dec: number,
    pk: number,
    type: OscillatorType = 'sine'
  ) => {
    const o = ctx.createOscillator();
    o.type = type;
    const g = ctx.createGain();
    o.frequency.setValueAtTime(host.safeFreq(f0), t);
    o.frequency.exponentialRampToValueAtTime(host.safeFreq(f1), t + sw);
    host.env(g, t, 0.001, pk, 0, dec);
    o.connect(g);
    g.connect(bus);
    o.start(t);
    const stopT = t + dec + 0.05;
    o.stop(stopT);
    host.trackSrc(o, stopT);
    host.trackEnv(g);
  };

  if (name === 'bd') {
    tone(185, 46, 0.068, 0.34, 0.84 * kv);
    tone(94, 44, 0.036, 0.16, 0.36 * kv, 'triangle');
    host.nz(t, 0.003, 'bandpass', 2700, 0.34 * kv, bus, 0.012, 1.4);
    host.nz(t, 0.002, 'highpass', 4400, 0.2 * kv, bus, 0.012);
    if (p.duck) host.duck(t, p.duck);
  } else if (name === 'bk') {
    // Triggered tight metal double-kick with L/R foot micro-humanization & zero WaveShaper allocs
    host.bkFoot ^= 1;
    const footGain = host.bkFoot ? 0.94 : 1.0;
    const clickMul = host.bkFoot ? 0.97 : 1.02;
    const bkAmp = kv * footGain;

    const o = ctx.createOscillator();
    const tri = ctx.createOscillator();
    tri.type = 'triangle';
    const triG = ctx.createGain();
    triG.gain.value = 0.22;
    const g = ctx.createGain();
    o.frequency.setValueAtTime(235, t);
    o.frequency.exponentialRampToValueAtTime(84, t + 0.014);
    o.frequency.exponentialRampToValueAtTime(48, t + 0.065);
    tri.frequency.setValueAtTime(235, t);
    tri.frequency.exponentialRampToValueAtTime(84, t + 0.014);
    tri.frequency.exponentialRampToValueAtTime(48, t + 0.065);
    host.env(g, t, 0.001, 0.8 * bkAmp, 0.004, 0.088);
    o.connect(g);
    tri.connect(triG);
    triG.connect(g);
    g.connect(bus);
    o.start(t);
    o.stop(t + 0.105);
    tri.start(t);
    tri.stop(t + 0.105);
    host.trackSrc(o, t + 0.105);
    host.trackSrc(tri, t + 0.105);
    host.trackEnv(g);

    // Crisp beater snap + woody chest click cutting over heavy guitars
    host.nz(t, 0.003, 'bandpass', 3200 * clickMul, 0.6 * bkAmp, bus, 0.011, 1.5);
    host.nz(t, 0.002, 'bandpass', 1480, 0.36 * bkAmp, bus, 0.008, 1.2);
    if (p.duck) host.duck(t, p.duck);
  } else if (name === 'sd') {
    tone(212, 134, 0.036, 0.15, 0.8 * v);
    tone(338, 214, 0.028, 0.085, 0.24 * v, 'triangle');
    host.nz(t, 0.014, 'bandpass', 2350, 0.56 * v, bus, 0.145, 0.85);
    host.nz(t, 0.004, 'bandpass', 4100, 0.36 * v, bus, 0.025, 1.3);
    host.nz(t, 0.012, 'bandpass', 2400, 0.22 * v, revBus, 0.26, 1.1);
  } else if (name === 'hh') {
    host.nz(t, 0.004, 'highpass', 4600, 0.78 * v, bus, 0.034, 0.7, true);
    host.nz(t, 0.002, 'bandpass', 3500, 0.44 * v, bus, 0.008, 1.6, true);
  } else if (name === 'oh') {
    host.nz(t, 0.04, 'highpass', 3900, 0.56 * v, bus, 0.3, 0.7, true);
    host.nz(t, 0.003, 'bandpass', 3200, 0.24 * v, bus, 0.014, 1.5, true);
  } else if (name === 'rd') {
    const ping = ctx.createOscillator();
    const pg = ctx.createGain();
    ping.type = 'triangle';
    ping.frequency.value = 3450;
    host.env(pg, t, 0.001, 0.16 * v, 0.01, 0.26);
    ping.connect(pg);
    pg.connect(bus);
    ping.start(t);
    ping.stop(t + 0.32);
    host.trackSrc(ping, t + 0.32);
    host.trackEnv(pg);
    host.nz(t, 0.02, 'bandpass', 5200, 0.48 * v, bus, 0.34, 1.35, true);
  } else if (name === 'ch') {
    host.nz(t, 0.055, 'bandpass', 1950, 0.62 * v, bus, 0.72, 1.0, true);
    host.nz(t, 0.045, 'highpass', 3800, 0.44 * v, bus, 0.65, 0.7, true);
    host.nz(t, 0.04, 'bandpass', 2800, 0.2 * v, revBus, 0.7, 1.0, true);
  } else if (name === 'cp') {
    for (let i = 0; i < 3; i++) {
      host.nz(t + i * 0.011, 0.005, 'bandpass', 1480, 0.56 * v, bus, 0.078, 0.9);
    }
    host.nz(t, 0.01, 'bandpass', 1650, 0.2 * v, revBus, 0.32);
  } else if (name === 'cr') {
    host.nz(t, 0.085, 'highpass', 3200, 0.54 * v, bus, 1.25, 0.7, true);
    host.nz(t, 0.05, 'bandpass', 6200, 0.36 * v, bus, 0.92, 1.05, true);
    host.nz(t, 0.05, 'bandpass', 3000, 0.18 * v, revBus, 1.0, 1.0, true);
  } else if (name === 'im') {
    tone(92, 28, 0.38, 1.4, 0.92 * kv);
    host.nz(t, 0.05, 'bandpass', 2400, 0.46 * kv, bus, 1.35, 0.75, true);
    host.nz(t, 0.05, 'bandpass', 1200, 0.22 * kv, revBus, 1.3);
    host.duck(t, 0.26);
  } else if (name === 'rs') {
    const b = host.bar();
    const s = ctx.createBufferSource();
    s.buffer = host.noiseBuf;
    s.loop = true;
    s.start(t);
    s.stop(t + b + 0.05);
    host.trackSrc(s, t + b + 0.05);
    const f = host.fil('bandpass', 300, undefined, 1.6);
    const g = ctx.createGain();
    f.frequency.setValueAtTime(300, t);
    f.frequency.exponentialRampToValueAtTime(8800, t + b);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, 0.52 * kv), t + b);
    g.gain.linearRampToValueAtTime(0, t + b + 0.04);
    s.connect(f);
    f.connect(g);
    g.connect(bus);
    host.trackEnv(g);
  } else if (name === 'rim') {
    tone(860, 610, 0.008, 0.034, 0.62 * v, 'triangle');
    tone(1690, 1510, 0.006, 0.024, 0.4 * v, 'sine');
    host.nz(t, 0.002, 'bandpass', 2400, 0.22 * v, bus, 0.008, 2.2);
  } else if (name === 'sh') {
    const s = ctx.createBufferSource();
    const buf = host.cymbalBuf;
    s.buffer = buf;
    const playLen = 0.085;
    const maxOffset = Math.max(0, buf.duration - playLen - 0.02);
    const offset = Math.random() * Math.min(0.45, maxOffset);
    if (offset + playLen > buf.duration - 0.01) s.loop = true;
    s.start(t, offset, playLen);
    host.trackSrc(s, t + playLen);
    const f = host.fil('bandpass', 5200, undefined, 1.4);
    const g = ctx.createGain();
    host.env(g, t, 0.012, 0.34 * v, 0.012, 0.044);
    host.trackEnv(g);
    s.connect(f);
    f.connect(g);
    g.connect(bus);
  } else if (name === 'cb') {
    const bp = host.fil('bandpass', 720, undefined, 2.6);
    const g = ctx.createGain();
    const o1 = host.waveOsc('squareBL', 540, t, t + 0.22);
    const o2 = host.waveOsc('squareBL', 800, t, t + 0.22);
    o1.connect(bp);
    o2.connect(bp);
    bp.connect(g);
    g.connect(bus);
    host.env(g, t, 0.001, 0.56 * v, 0.012, 0.16);
    host.trackAux(bp);
    host.trackEnv(g);
  } else if (/^t[1-3]$/.test(name)) {
    const f = [205, 152, 108][+name[1] - 1];
    tone(f * 1.42, f, 0.075, 0.28, 0.82 * v);
    tone(f * 2.18, f * 1.58, 0.05, 0.14, 0.22 * v, 'triangle');
    host.nz(t, 0.004, 'bandpass', f * 3.4, 0.34 * v, bus, 0.045, 1.2);
  }
}
