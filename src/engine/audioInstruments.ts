import { ResolvedTrackState, StrumDir } from './dsl';
import { getPluckedStringBuffer } from './guitarSynth';
import {
  AudioVoiceHost,
  GuitarChain,
  NoteArticulation,
  TrackChain,
} from './audioTypes';
import { playVocalVoice } from './audioVocal';

export function playGuitarVoice(
  host: AudioVoiceHost,
  c: GuitarChain,
  st: ResolvedTrackState,
  freqs: number[],
  t: number,
  dur: number,
  isTrem = false,
  evPan01?: number,
  strumDir?: StrumDir | null,
  art?: NoteArticulation
): void {
  const ctx = host.ctx;
  const p = st.p;
  const pm = c.pm;
  const isAcoustic = st.amp === 'acoustic';
  const isClean = st.amp === 'clean' || isAcoustic;
  const explicitDir = !isTrem ? (strumDir ?? null) : null;
  const isUp = explicitDir === 'U';
  const atk = art?.legato ? 0.0095 : isTrem ? 0.0055 : isUp ? 0.0018 : 0.0014;
  const rawHold = isTrem ? dur * 0.72 : dur * (1 - 0.34 * pm) + (1 - pm) * 0.018;
  const rawRel = isTrem
    ? Math.max(0.028, dur * 0.45)
    : (0.036 + 0.16 * (1 - pm)) * (isUp && freqs.length === 1 ? 0.9 : 1);

  const strumAmt = p.spread ?? (explicitDir ? 0.48 : 0.36);
  const baseMaxStep = isAcoustic ? 0.036 : isClean ? 0.028 : 0.014;
  const rawStrumStep =
    freqs.length > 1 && !isTrem
      ? baseMaxStep * Math.max(0, strumAmt) * (isUp ? 0.84 : 1.0)
      : 0;
  const strumStep =
    freqs.length > 1 ? Math.min(rawStrumStep, (dur * 0.48) / (freqs.length - 1)) : 0;

  const isLeadNote = freqs.length === 1 && !isTrem && pm < 0.25 && !isAcoustic;
  const doubleTrackLag = isTrem
    ? 0.0008
    : isLeadNote
    ? 0.002
    : freqs.length > 1 || !isClean
    ? 0.0075
    : 0.0018;

  const orderedFreqs = isUp && freqs.length > 1 ? [...freqs].reverse() : freqs;
  const bufsL: AudioBuffer[] = [];
  const bufsR: AudioBuffer[] = [];
  let minBufDur = 10;
  for (let idx = 0; idx < orderedFreqs.length; idx++) {
    const f = orderedFreqs[idx];
    const bufL = getPluckedStringBuffer(ctx, f, pm, st.pickup, isAcoustic, isUp ? 1 : 0);
    const bufR = getPluckedStringBuffer(ctx, f, pm, st.pickup, isAcoustic, isUp ? 0 : 1);
    bufsL.push(bufL);
    bufsR.push(bufR);
    if (bufL.duration < minBufDur) minBufDur = bufL.duration;
    if (bufR.duration < minBufDur) minBufDur = bufR.duration;
  }

  // Clamp envelope strictly within shortest plucked buffer so notes never truncate mid-decay
  const maxEnvSpan = Math.max(0.05, minBufDur - 0.025);
  let effHold = rawHold;
  let effRel = rawRel;
  if (atk + effHold + effRel > maxEnvSpan) {
    effRel = Math.min(rawRel, Math.max(0.035, maxEnvSpan * 0.28));
    effHold = Math.max(0, maxEnvSpan - atk - effRel);
  }
  const end = t + atk + effHold + effRel + 0.02;

  if (evPan01 !== undefined) {
    const center = host.toStereoPan(evPan01);
    const spread = 0.45 * (1 - Math.abs(center));
    c.L.pan.pan.setTargetAtTime(Math.max(-1, Math.min(1, center - spread)), t, 0.008);
    c.R.pan.pan.setTargetAtTime(Math.max(-1, Math.min(1, center + spread)), t, 0.008);
  }

  const ngL = ctx.createGain();
  const ngR = ctx.createGain();
  const detuneParams: AudioParam[] = [];
  const detuneBases: { param: AudioParam; base: number }[] = [];
  const nStr = orderedFreqs.length;
  const wantVib = !isTrem && Boolean((p.vib && p.vib > 0.01) || art?.vib);

  orderedFreqs.forEach((f, idx) => {
    const startL = t + idx * strumStep;
    const startR = startL + doubleTrackLag;
    const bufL = bufsL[idx];
    const bufR = bufsR[idx];

    const srcL = ctx.createBufferSource();
    srcL.buffer = bufL;
    const srcR = ctx.createBufferSource();
    srcR.buffer = bufR;
    // L/R doubling: the same detune for every string of the chord. Alternating +/-3.2 cent
    // detuned the fifth against the root (~6 cent), which beat and "growled" after the distortion.
    const baseDetR = !isTrem && !isClean ? (isLeadNote ? 1.4 : 3.2) : 0;
    if (baseDetR !== 0) srcR.detune.value = baseDetR;

    if (nStr > 1 && explicitDir !== null) {
      const pitchPos = isUp ? (nStr - 1 - idx) / (nStr - 1) : idx / (nStr - 1);
      const strWeight = isUp
        ? (nStr >= 3 ? 0.54 : 0.78) + (1.04 - (nStr >= 3 ? 0.54 : 0.78)) * pitchPos
        : 1.04 - 0.14 * pitchPos;
      const sgL = ctx.createGain();
      const sgR = ctx.createGain();
      sgL.gain.value = strWeight;
      sgR.gain.value = strWeight;
      srcL.connect(sgL);
      srcR.connect(sgR);
      sgL.connect(ngL);
      sgR.connect(ngR);
      host.trackAux(sgL);
      host.trackAux(sgR);
    } else {
      srcL.connect(ngL);
      srcR.connect(ngR);
    }

    const stopL = Math.min(end + 0.02, startL + bufL.duration);
    srcL.start(startL);
    srcL.stop(stopL);
    host.trackSrc(srcL, stopL);

    const stopR = Math.min(end + 0.02, startR + bufR.duration);
    srcR.start(startR);
    srcR.stop(stopR);
    host.trackSrc(srcR, stopR);

    if (wantVib) detuneParams.push(srcL.detune, srcR.detune);
    if (art && (art.slideSemis || art.bendSemis || art.slidePath)) {
      detuneBases.push({ param: srcL.detune, base: 0 }, { param: srcR.detune, base: baseDetR });
    }

    if (p.octaver && p.octaver > 0.02 && idx === (isUp ? nStr - 1 : 0)) {
      const sub = host.osc('triangle', f * 0.5, startL, end);
      const sg = ctx.createGain();
      sg.gain.value = p.octaver * 0.45;
      sub.connect(sg);
      sg.connect(ngL);
      sg.connect(ngR);
      if (wantVib) detuneParams.push(sub.detune);
      if (art && (art.slideSemis || art.bendSemis || art.slidePath)) {
        detuneBases.push({ param: sub.detune, base: 0 });
      }
    }
  });

  if (detuneBases.length > 0) {
    host.applyArticulation(detuneBases, t, dur, end, art);
  }
  if (wantVib && detuneParams.length > 0) {
    const vibLevel = Math.max(p.vib ?? 0, art?.vib ? 0.72 : 0);
    const vibDelay = art?.bendSemis ? 0.16 : 0.11;
    host.attachVibrato(detuneParams, t, end, vibLevel, vibDelay);
  }

  ngL.connect(c.inpL);
  ngR.connect(c.inpR);
  const compBoost = 1 + (p.comp ?? 0) * 0.35;
  const leadBoost = freqs.length === 1 ? 1.24 : 1;
  const strokeBoost = explicitDir === 'U' ? 0.85 : explicitDir === 'D' ? 1.04 : 1.0;
  const legatoBoost = art?.legato ? 0.86 : 1.0;
  const feed =
    ((isTrem ? 0.46 : 0.52) * compBoost * leadBoost * strokeBoost * legatoBoost) /
    Math.pow(freqs.length, 0.72);
  host.env(ngL, t, atk, feed, effHold, effRel);
  host.env(ngR, t + doubleTrackLag, atk, feed, effHold, effRel);
  host.trackEnv(ngL);
  host.trackEnv(ngR);
}

function applyVoiceArtAndVib(
  host: AudioVoiceHost,
  detuneBases: { param: AudioParam; base: number }[],
  detuneParams: AudioParam[],
  t: number,
  dur: number,
  end: number,
  pVib: number | undefined,
  art?: NoteArticulation,
  defaultVib = 0,
  defaultVibDelay = 0.08
): void {
  if (art && (art.slideSemis || art.bendSemis || art.slidePath) && detuneBases.length > 0) {
    host.applyArticulation(detuneBases, t, dur, end, art);
  }
  const vibAmt = Math.max(pVib ?? defaultVib, art?.vib ? 0.72 : 0);
  if (vibAmt > 0.01 && detuneParams.length > 0) {
    const delay = art?.bendSemis
      ? Math.min(dur * 0.45, 0.16)
      : art?.vib
      ? Math.min(dur * 0.25, 0.06)
      : defaultVibDelay;
    host.attachVibrato(detuneParams, t, end, vibAmt, delay);
  }
}

export function playMelodicOrBassVoice(
  host: AudioVoiceHost,
  c: TrackChain,
  st: ResolvedTrackState,
  freqs: number[],
  t: number,
  dur: number,
  evPan01?: number,
  phoneme?: string | null,
  art?: NoteArticulation,
  eventIdx = 0
): void {
  const ctx = host.ctx;
  const sr = ctx.sampleRate;
  const nyq = sr * 0.42;
  const p = st.p;
  const inst = st.inst;
  const gv = p.gain ?? 0.34;
  const isLegato = Boolean(art?.legato);
  const tailSec =
    inst === 'bass' || inst === 'wob' || inst === '8bit'
      ? 0.16
      : inst === 'sub'
      ? 0.24
      : inst === '808'
      ? 0.42
      : inst === 'pluck' || inst === 'acid' || inst === 'sax'
      ? 0.34
      : inst === 'vocal'
      ? Math.max(0.48, (st.voiceCfg?.release ?? 0.14) + 0.2)
      : inst === 'koto'
      ? 0.62
      : inst === 'piano' || inst === 'epiano' || inst === 'bell' || inst === 'harp'
      ? 1.22
      : inst === 'pad'
      ? 1.12
      : inst === 'strings' || inst === 'choir'
      ? 0.95
      : 0.65;
  const end = t + dur + tailSec;
  const rootFreq = freqs[0];

  if ((inst === 'bass' || inst === 'wob' || inst === '808' || inst === 'sub') && c.kind === 'b') {
    if (evPan01 !== undefined) {
      c.L.pan.pan.setValueAtTime(host.toStereoPan(evPan01), t);
    }
    const g = ctx.createGain();
    const gs = ctx.createGain();
    const detunes: AudioParam[] = [];
    const detuneBases: { param: AudioParam; base: number }[] = [];

    if (inst === 'wob') {
      const baseCut = Math.max(120, Math.min(4000, p.lpf ?? 520));
      const centerCut = Math.max(240, baseCut * 1.45);
      const fl = host.fil('lowpass', centerCut, undefined, p.lpq ?? 5.5);
      const lf = ctx.createOscillator();
      const lg = ctx.createGain();
      lf.frequency.value = (host.bpm / 60) * (p.wob ?? 2);
      lg.gain.value = centerCut * 0.68;
      lf.connect(lg);
      lg.connect(fl.frequency);
      lf.start(t);
      lf.stop(end);
      host.trackSrc(lf, end);
      const saw = host.osc('sawtooth', rootFreq, t, end);
      const sq = host.osc('square', rootFreq, t, end, 7);
      saw.connect(fl);
      sq.connect(fl);
      detunes.push(saw.detune, sq.detune);
      detuneBases.push({ param: saw.detune, base: 0 }, { param: sq.detune, base: 7 });
      fl.connect(g);
      g.connect(c.inp);
      host.env(g, t, isLegato ? 0.012 : 0.004, 0.42, dur, 0.08);
      const subSine = host.osc('sine', rootFreq, t, end);
      subSine.connect(gs);
      detunes.push(subSine.detune);
      detuneBases.push({ param: subSine.detune, base: 0 });
      if (rootFreq > 66) {
        const subOctG = ctx.createGain();
        subOctG.gain.value = 0.14;
        const subOct = host.osc('sine', rootFreq * 0.5, t, end);
        subOct.connect(subOctG);
        subOctG.connect(gs);
        detunes.push(subOct.detune);
        detuneBases.push({ param: subOct.detune, base: 0 });
      }
      gs.connect(c.sub);
      host.env(gs, t, isLegato ? 0.01 : 0.002, 0.44, dur * 0.85, 0.065);
    } else if (inst === '808') {
      const oPunch = host.osc('sine', rootFreq, t, end);
      oPunch.frequency.setValueAtTime(host.safeFreq(rootFreq * 2.2), t);
      oPunch.frequency.exponentialRampToValueAtTime(host.safeFreq(rootFreq), t + 0.028);
      const oWarm = host.osc('triangle', rootFreq, t, end, 2);
      const wG = ctx.createGain();
      wG.gain.value = 0.28;
      oPunch.connect(g);
      oWarm.connect(wG);
      wG.connect(g);
      g.connect(c.inp);
      detunes.push(oPunch.detune, oWarm.detune);
      detuneBases.push({ param: oPunch.detune, base: 0 }, { param: oWarm.detune, base: 2 });
      host.env(g, t, isLegato ? 0.01 : 0.002, 0.36, Math.max(0.06, dur * 0.72), 0.26);
      if (!isLegato) {
        host.nz(t, 0.002, 'bandpass', 1450, 0.14, c.inp, 0.01, 1.4);
      }

      const oSub = host.osc('sine', rootFreq, t, end);
      oSub.frequency.setValueAtTime(host.safeFreq(rootFreq * 1.45), t);
      oSub.frequency.exponentialRampToValueAtTime(host.safeFreq(rootFreq), t + 0.022);
      oSub.connect(gs);
      detunes.push(oSub.detune);
      detuneBases.push({ param: oSub.detune, base: 0 });
      gs.connect(c.sub);
      host.env(gs, t, isLegato ? 0.01 : 0.002, 0.54, Math.max(0.08, dur * 0.88), 0.3);
    } else if (inst === 'sub') {
      const fl = host.fil('lowpass', Math.min(480, p.lpf ?? 380), undefined, 0.7);
      const tri = host.osc('triangle', rootFreq, t, end);
      tri.connect(fl);
      fl.connect(g);
      g.connect(c.inp);
      detunes.push(tri.detune);
      detuneBases.push({ param: tri.detune, base: 0 });
      host.env(g, t, isLegato ? 0.014 : 0.008, 0.26, dur * 0.86, 0.14);

      const subSine = host.osc('sine', rootFreq, t, end);
      subSine.connect(gs);
      detunes.push(subSine.detune);
      detuneBases.push({ param: subSine.detune, base: 0 });
      if (rootFreq > 68) {
        const subOctG = ctx.createGain();
        subOctG.gain.value = 0.16;
        const subOct = host.osc('sine', rootFreq * 0.5, t, end);
        subOct.connect(subOctG);
        subOctG.connect(gs);
        detunes.push(subOct.detune);
        detuneBases.push({ param: subOct.detune, base: 0 });
      }
      gs.connect(c.sub);
      host.env(gs, t, isLegato ? 0.012 : 0.006, 0.56, dur * 0.9, 0.16);
    } else {
      const cutoff = p.lpf ?? 760;
      const pmAmt = p.pm ?? 0;
      const decayFactor = 1 - 0.45 * pmAmt;
      const fl = host.fil('lowpass', Math.min(4800, cutoff * 3.2), undefined, p.lpq ?? 1.45);
      fl.frequency.setValueAtTime(
        host.safeFreq(Math.min(5200, cutoff * (isLegato ? 2.1 : 3.4))),
        t
      );
      fl.frequency.exponentialRampToValueAtTime(host.safeFreq(Math.max(115, cutoff)), t + 0.095);
      const punch = host.fil('peaking', 155, 3.0, 1.2);
      const saw = host.osc('sawtooth', rootFreq, t, end);
      const tri = host.osc('triangle', rootFreq, t, end, 3);
      const triG = ctx.createGain();
      triG.gain.value = 0.55;
      saw.connect(fl);
      tri.connect(triG);
      triG.connect(fl);
      fl.connect(punch);
      punch.connect(g);
      g.connect(c.inp);
      detunes.push(saw.detune, tri.detune);
      detuneBases.push({ param: saw.detune, base: 0 }, { param: tri.detune, base: 3 });
      host.env(g, t, isLegato ? 0.01 : 0.002, 0.4, dur * 0.78 * decayFactor, 0.06);

      const clankLevel = isLegato ? 0 : Math.min(0.28, (cutoff / 2200) * 0.22);
      if (clankLevel > 0.03) {
        host.nz(t, 0.004, 'bandpass', Math.min(2600, cutoff * 1.4), clankLevel, c.inp, 0.018, 1.5);
      }

      const subSine = host.osc('sine', rootFreq, t, end);
      subSine.connect(gs);
      detunes.push(subSine.detune);
      detuneBases.push({ param: subSine.detune, base: 0 });
      if (rootFreq > 66) {
        const subOctG = ctx.createGain();
        subOctG.gain.value = 0.14;
        const subOct = host.osc('sine', rootFreq * 0.5, t, end);
        subOct.connect(subOctG);
        subOctG.connect(gs);
        detunes.push(subOct.detune);
        detuneBases.push({ param: subOct.detune, base: 0 });
      }
      gs.connect(c.sub);
      host.env(gs, t, isLegato ? 0.01 : 0.002, 0.44, dur * 0.85, 0.065);
    }

    applyVoiceArtAndVib(host, detuneBases, detunes, t, dur, end, p.vib, art);
    host.trackEnv(g);
    host.trackEnv(gs);
    return;
  }

  if (c.kind !== 's') return;

  const tgt = host.getSynthNoteTarget(c, st, evPan01);

  if (inst === 'piano') {
    const pianoRel = Math.min(0.75, Math.max(0.24, dur * 0.7));
    const pianoHold = Math.max(0.02, dur * 0.85);
    const innerHold = Math.min(dur * 0.35, 0.25);
    const maxInnerRel = Math.max(0.05, pianoHold + pianoRel - 0.04);
    const pianoEnd = t + Math.max(pianoHold + pianoRel + 0.06, 0.002 + innerHold + maxInnerRel + 0.04);
    const g = ctx.createGain();
    const board = host.fil('peaking', 235, 3.0, 1.1);
    const lp = host.fil('lowpass', p.lpf ?? Math.min(6800, rootFreq * 6.4), undefined, 0.72);
    lp.frequency.setValueAtTime(host.safeFreq(p.lpf ?? Math.min(7400, rootFreq * 7.2)), t);
    lp.frequency.exponentialRampToValueAtTime(
      host.safeFreq(Math.max(380, rootFreq * 1.9)),
      t + Math.min(1.4, dur + 0.45)
    );

    const detunes: AudioParam[] = [];
    const detuneBases: { param: AudioParam; base: number }[] = [];
    for (const f of freqs) {
      const keyScale = Math.max(0.32, Math.min(1.4, 260 / Math.max(65, f)));
      const ringDur = Math.min(maxInnerRel, dur + 0.9, 1.8 * keyScale);

      const spread = freqs.length > 2 ? [0] : [-1.8, 1.8];
      for (const d of spread) {
        const o1 = host.waveOsc('piano', f, t, pianoEnd, d);
        const g1 = ctx.createGain();
        host.env(g1, t, isLegato ? 0.008 : 0.002, 0.64 / spread.length, innerHold, ringDur);
        o1.connect(g1);
        g1.connect(board);
        detunes.push(o1.detune);
        detuneBases.push({ param: o1.detune, base: d });
      }

      if (f * 2.0014 < nyq) {
        const o2 = host.osc('sine', f * 2.0014, t, pianoEnd);
        const g2 = ctx.createGain();
        host.env(g2, t, isLegato ? 0.008 : 0.002, 0.22, Math.min(dur * 0.2, 0.12), Math.min(maxInnerRel, ringDur * 0.56));
        o2.connect(g2);
        g2.connect(board);
        detunes.push(o2.detune);
        detuneBases.push({ param: o2.detune, base: 0 });
      }
    }
    applyVoiceArtAndVib(host, detuneBases, detunes, t, dur, pianoEnd, p.vib, art);

    if (!isLegato) {
      host.nz(t, 0.005, 'bandpass', Math.min(2200, rootFreq * 2.2 + 240), gv * 0.08, board, 0.02, 1.2);
    }

    board.connect(lp);
    lp.connect(g);
    host.env(g, t, isLegato ? 0.009 : 0.001, (gv * 0.86) / Math.sqrt(freqs.length), pianoHold, pianoRel);
    g.connect(tgt.inL);
    if (tgt.inR !== tgt.inL) g.connect(tgt.inR);
    host.trackAux(board);
    host.trackAux(lp);
    host.trackEnv(g);
    return;
  }

  if (inst === 'epiano') {
    const warmth = host.fil('peaking', 320, 2.2, 1.1);
    const g = ctx.createGain();
    const detunes: AudioParam[] = [];
    const detuneBases: { param: AudioParam; base: number }[] = [];
    for (const f of freqs) {
      const body = host.osc('sine', f, t, end);
      const body2 = host.osc('triangle', f, t, end, 3.6);
      const bg = ctx.createGain();
      const bg2 = ctx.createGain();
      host.env(bg, t, isLegato ? 0.009 : 0.002, 0.62, Math.min(dur * 0.5, 0.45), 0.72);
      host.env(bg2, t, isLegato ? 0.009 : 0.003, 0.22, Math.min(dur * 0.4, 0.3), 0.55);
      body.connect(bg);
      body2.connect(bg2);
      bg.connect(warmth);
      bg2.connect(warmth);
      detunes.push(body.detune, body2.detune);
      detuneBases.push({ param: body.detune, base: 0 }, { param: body2.detune, base: 3.6 });

      if (f * 7.0 < nyq && !isLegato) {
        const tine = host.osc('sine', f * 7.0, t, t + 0.16);
        const tg = ctx.createGain();
        host.env(tg, t, 0.001, 0.18, 0.005, 0.08);
        tine.connect(tg);
        tg.connect(warmth);
        detuneBases.push({ param: tine.detune, base: 0 });
      }
      if (f * 2.0 < nyq) {
        const tine2 = host.osc('sine', f * 2.0, t, end, -3);
        const t2g = ctx.createGain();
        host.env(t2g, t, isLegato ? 0.009 : 0.002, 0.2, 0.03, 0.36);
        tine2.connect(t2g);
        t2g.connect(warmth);
        detunes.push(tine2.detune);
        detuneBases.push({ param: tine2.detune, base: -3 });
      }
    }
    applyVoiceArtAndVib(host, detuneBases, detunes, t, dur, end, p.vib, art);
    warmth.connect(g);
    host.env(g, t, isLegato ? 0.01 : 0.002, (gv * 0.72) / Math.sqrt(freqs.length), dur * 0.85, 0.22);
    g.connect(tgt.inL);
    if (tgt.inR !== tgt.inL) g.connect(tgt.inR);
    host.trackAux(warmth);
    host.trackEnv(g);
    return;
  }

  if (inst === 'organ') {
    const g = ctx.createGain();
    const drvAmt = p.drive ?? 0;
    const ws = drvAmt > 0.01 ? ctx.createWaveShaper() : null;
    if (ws) {
      ws.oversample = 'none';
      ws.curve = host.getCurve(drvAmt);
      host.trackAux(ws);
    }
    const detunes: AudioParam[] = [];
    const detuneBases: { param: AudioParam; base: number }[] = [];
    const rotorDetunes = freqs.length > 2 ? [0] : [-3.2, 3.2];
    for (const f of freqs) {
      for (const rd of rotorDetunes) {
        const o = host.waveOsc('organ', f * 0.5, t, end, rd);
        const dg = ctx.createGain();
        dg.gain.value = 0.9 / rotorDetunes.length;
        o.connect(dg);
        dg.connect(ws ?? g);
        detunes.push(o.detune);
        detuneBases.push({ param: o.detune, base: rd });
      }
    }
    applyVoiceArtAndVib(host, detuneBases, detunes, t, dur, end, p.vib, art, 0, 0.02);
    if (!isLegato) {
      host.nz(t, 0.004, 'bandpass', 4200, gv * 0.1, ws ?? g, 0.012, 1.4);
    }
    if (ws) ws.connect(g);
    host.env(g, t, isLegato ? 0.011 : 0.005, (gv * 0.72) / Math.sqrt(freqs.length), Math.max(0.02, dur - 0.01), 0.09);
    g.connect(tgt.inL);
    if (tgt.inR !== tgt.inL) g.connect(tgt.inR);
    host.trackEnv(g);
    return;
  }

  if (inst === 'bell') {
    const g = ctx.createGain();
    const detunes: AudioParam[] = [];
    const detuneBases: { param: AudioParam; base: number }[] = [];
    for (const f of freqs) {
      const car = host.osc('sine', f, t, end);
      const mod = host.osc('sine', Math.min(nyq, f * 2.41), t, t + 0.45);
      const modG = ctx.createGain();
      host.env(modG, t, 0.001, Math.min(nyq * 0.25, f * 1.75), 0.01, 0.26);
      mod.connect(modG);
      modG.connect(car.frequency);

      const carG = ctx.createGain();
      host.env(carG, t, isLegato ? 0.009 : 0.001, 0.8, 0.03, 1.1);
      car.connect(carG);
      carG.connect(g);
      detunes.push(car.detune, mod.detune);
      detuneBases.push({ param: car.detune, base: 0 }, { param: mod.detune, base: 0 });

      if (f * 2.0 < nyq) {
        const over = host.osc('sine', f * 2.0, t, end, 4);
        const overG = ctx.createGain();
        host.env(overG, t, isLegato ? 0.009 : 0.002, 0.26, 0.02, 0.62);
        over.connect(overG);
        overG.connect(g);
        detunes.push(over.detune);
        detuneBases.push({ param: over.detune, base: 4 });
      }
      if (f * 5.4 < nyq && !isLegato) {
        const chime = host.osc('sine', f * 5.4, t, t + 0.14);
        const chimeG = ctx.createGain();
        host.env(chimeG, t, 0.001, 0.1, 0.002, 0.055);
        chime.connect(chimeG);
        chimeG.connect(g);
        detuneBases.push({ param: chime.detune, base: 0 });
      }
    }
    applyVoiceArtAndVib(host, detuneBases, detunes, t, dur, end, p.vib, art);
    host.env(g, t, isLegato ? 0.01 : 0.001, (gv * 1.2) / Math.sqrt(freqs.length), dur * 0.4, 0.95);
    g.connect(tgt.inL);
    if (tgt.inR !== tgt.inL) g.connect(tgt.inR);
    host.trackEnv(g);
    return;
  }

  if (inst === 'flute') {
    const lp = host.fil('lowpass', p.lpf ?? 4600, undefined, 0.7);
    const g = ctx.createGain();
    const detunes: AudioParam[] = [];
    const detuneBases: { param: AudioParam; base: number }[] = [];
    for (const f of freqs) {
      const fund = host.osc('sine', f, t, end);
      fund.connect(lp);
      detunes.push(fund.detune);
      detuneBases.push({ param: fund.detune, base: 0 });
      if (f * 2 < nyq) {
        const oct = host.osc('sine', f * 2, t, end);
        const octG = ctx.createGain();
        octG.gain.value = 0.16;
        oct.connect(octG);
        octG.connect(lp);
        detunes.push(oct.detune);
        detuneBases.push({ param: oct.detune, base: 0 });
      }
      if (f * 3 < nyq) {
        const h3 = host.osc('sine', f * 3, t, end);
        const h3G = ctx.createGain();
        h3G.gain.value = 0.05;
        h3.connect(h3G);
        h3G.connect(lp);
        detunes.push(h3.detune);
        detuneBases.push({ param: h3.detune, base: 0 });
      }
    }
    applyVoiceArtAndVib(host, detuneBases, detunes, t, dur, end, p.vib, art, 0.34, Math.min(0.18, dur * 0.35));
    if (!isLegato) {
      host.nz(t, Math.min(0.05, dur * 0.22), 'bandpass', Math.min(3600, rootFreq * 2.1 + 300), gv * 0.08, lp, 0.075, 2.2);
    }
    lp.connect(g);
    const atk = isLegato ? Math.min(0.028, dur * 0.18) : Math.min(0.075, Math.max(0.022, dur * 0.2));
    host.env(g, t, atk, (gv * 0.78) / Math.sqrt(freqs.length), Math.max(0.01, dur - atk * 0.5), 0.16);
    g.connect(tgt.inL);
    if (tgt.inR !== tgt.inL) g.connect(tgt.inR);
    host.trackAux(lp);
    host.trackEnv(g);
    return;
  }

  if (inst === 'brass') {
    const targetLp = p.lpf ?? Math.min(5600, rootFreq * 6.2);
    const flL = host.fil('lowpass', targetLp, undefined, p.lpq ?? 1.45);
    const flR = host.fil('lowpass', targetLp, undefined, p.lpq ?? 1.45);
    const startLp = host.safeFreq(Math.max(180, rootFreq * 1.45));
    const endLp = host.safeFreq(targetLp);
    const flareT = t + Math.min(0.078, dur * 0.32);
    flL.frequency.setValueAtTime(startLp, t);
    flL.frequency.exponentialRampToValueAtTime(endLp, flareT);
    flR.frequency.setValueAtTime(startLp, t);
    flR.frequency.exponentialRampToValueAtTime(endLp, flareT);
    const hornL = host.fil('peaking', 780, 2.2, 1.1);
    const hornR = host.fil('peaking', 780, 2.2, 1.1);
    const gL = ctx.createGain();
    const gR = ctx.createGain();
    const detunes: AudioParam[] = [];
    const detuneBases: { param: AudioParam; base: number }[] = [];
    const hasPitchArt = Boolean(art && (art.slideSemis || art.bendSemis || art.slidePath || art.legato));
    const spread = freqs.length > 1 ? [-5, 5] : [-7, 0, 7];
    for (const f of freqs) {
      for (const d of spread) {
        const o = host.waveOsc('brass', f, t, end, d);
        if (!hasPitchArt) {
          o.detune.setValueAtTime(d - 20, t);
          o.detune.linearRampToValueAtTime(d, t + 0.028);
        }
        if (d <= 0) o.connect(gL);
        if (d >= 0) o.connect(gR);
        detunes.push(o.detune);
        detuneBases.push({ param: o.detune, base: d });
      }
    }
    applyVoiceArtAndVib(host, detuneBases, detunes, t, dur, end, p.vib, art, 0, 0.14);
    const atk = isLegato ? Math.min(0.026, dur * 0.16) : Math.min(0.065, Math.max(0.02, dur * 0.18));
    const pk = (gv * 0.45) / Math.sqrt(freqs.length);
    host.env(gL, t, atk, pk, Math.max(0.01, dur - atk * 0.4), 0.18);
    host.env(gR, t, atk, pk, Math.max(0.01, dur - atk * 0.4), 0.18);
    gL.connect(flL);
    gR.connect(flR);
    flL.connect(hornL);
    flR.connect(hornR);
    hornL.connect(tgt.inL);
    hornR.connect(tgt.inR);
    host.trackAux(flL);
    host.trackAux(flR);
    host.trackAux(hornL);
    host.trackAux(hornR);
    host.trackEnv(gL);
    host.trackEnv(gR);
    return;
  }

  if (inst === 'choir') {
    const f0 = host.fil('bandpass', 320, undefined, 2.2);
    const f1 = host.fil('bandpass', 620, undefined, 4.0);
    const f2 = host.fil('bandpass', 1080, undefined, 4.8);
    const f3 = host.fil('bandpass', 2480, undefined, 5.8);
    const g0 = ctx.createGain();
    const g1 = ctx.createGain();
    const g2 = ctx.createGain();
    const g3 = ctx.createGain();
    g0.gain.value = 0.55;
    g1.gain.value = 1.05;
    g2.gain.value = 0.68;
    g3.gain.value = 0.24;

    const srcSum = ctx.createGain();
    const detunes: AudioParam[] = [];
    const detuneBases: { param: AudioParam; base: number }[] = [];
    const spread = freqs.length > 1 ? [-6, 6] : [-8, 0, 8];
    for (const f of freqs) {
      for (const d of spread) {
        const o = host.waveOsc('choir', f, t, end, d);
        o.connect(srcSum);
        detunes.push(o.detune);
        detuneBases.push({ param: o.detune, base: d });
      }
    }
    applyVoiceArtAndVib(host, detuneBases, detunes, t, dur, end, p.vib, art, 0.28, 0.15);
    srcSum.connect(f0);
    srcSum.connect(f1);
    srcSum.connect(f2);
    srcSum.connect(f3);
    f0.connect(g0);
    f1.connect(g1);
    f2.connect(g2);
    f3.connect(g3);

    const outG = ctx.createGain();
    g0.connect(outG);
    g1.connect(outG);
    g2.connect(outG);
    g3.connect(outG);
    const atk = isLegato ? Math.min(0.06, Math.max(0.02, dur * 0.2)) : Math.min(0.24, Math.max(0.06, dur * 0.35));
    host.env(outG, t, atk, (gv * 0.92) / Math.sqrt(freqs.length), Math.max(0.02, dur * 0.8), 0.55);
    outG.connect(tgt.inL);
    if (tgt.inR !== tgt.inL) outG.connect(tgt.inR);
    host.trackAux(f0);
    host.trackAux(f1);
    host.trackAux(f2);
    host.trackAux(f3);
    host.trackEnv(outG);
    return;
  }

  if (inst === 'vocal') {
    playVocalVoice(host, c, st, freqs, t, dur, tailSec, end, gv, tgt, phoneme, art, eventIdx);
    return;
  }

  if (inst === 'violin' || inst === 'cello' || inst === 'strings') {
    const isCello = inst === 'cello';
    const isEns = inst === 'strings';
    const body1L = host.fil('peaking', isCello ? 210 : 450, isCello ? 4.4 : 3.6, 1.3);
    const body1R = host.fil('peaking', isCello ? 210 : 450, isCello ? 4.4 : 3.6, 1.3);
    const body2L = host.fil('peaking', isCello ? 720 : 1320, -3.2, 1.15);
    const body2R = host.fil('peaking', isCello ? 720 : 1320, -3.2, 1.15);
    const body3L = isEns ? null : host.fil('peaking', isCello ? 1720 : 2350, 2.4, 1.4);
    const body3R = isEns ? null : host.fil('peaking', isCello ? 1720 : 2350, 2.4, 1.4);
    const targetTopLp = p.lpf ?? (isCello ? 2600 : isEns ? 3400 : 3800);
    const topLpL = host.fil('lowpass', targetTopLp, undefined, 0.72);
    const topLpR = host.fil('lowpass', targetTopLp, undefined, 0.72);
    const gL = ctx.createGain();
    const gR = ctx.createGain();
    const detunes: AudioParam[] = [];
    const detuneBases: { param: AudioParam; base: number }[] = [];
    const spread = isEns ? (freqs.length > 1 ? [-5, 5] : [-8, 0, 8]) : [-3.5, 3.5];

    for (const f of freqs) {
      for (const d of spread) {
        const s = host.waveOsc('bowed', f, t, end, d);
        if (d <= 0) s.connect(gL);
        if (d >= 0) s.connect(gR);
        detunes.push(s.detune);
        detuneBases.push({ param: s.detune, base: d });
      }
      const tri = host.osc('triangle', f, t, end, 0);
      const triG = ctx.createGain();
      triG.gain.value = isCello ? 0.48 : 0.36;
      tri.connect(triG);
      triG.connect(gL);
      triG.connect(gR);
      detunes.push(tri.detune);
      detuneBases.push({ param: tri.detune, base: 0 });
    }

    const defaultVibAmt = isEns ? 0.24 : 0.35;
    applyVoiceArtAndVib(
      host,
      detuneBases,
      detunes,
      t,
      dur,
      end,
      p.vib,
      art,
      defaultVibAmt,
      Math.min(0.18, dur * 0.35)
    );

    const atk = isLegato
      ? Math.min(0.032, dur * 0.2)
      : isEns
      ? Math.min(0.22, Math.max(0.06, dur * 0.38))
      : isCello
      ? Math.min(0.15, Math.max(0.035, dur * 0.3))
      : Math.min(0.12, Math.max(0.025, dur * 0.25));

    const startLp = host.safeFreq(Math.max(480, targetTopLp * 0.32));
    const endLp = host.safeFreq(targetTopLp);
    topLpL.frequency.setValueAtTime(startLp, t);
    topLpL.frequency.exponentialRampToValueAtTime(endLp, t + atk * 0.9);
    topLpR.frequency.setValueAtTime(startLp, t);
    topLpR.frequency.exponentialRampToValueAtTime(endLp, t + atk * 0.9);

    const rel = isEns ? 0.52 : Math.min(0.42, Math.max(0.16, dur * 0.38));
    const baseMul = isEns ? 0.31 : isCello ? 0.28 : 0.42;
    const pk = (gv * baseMul) / Math.sqrt(freqs.length);
    host.env(gL, t, atk, pk, Math.max(0.01, dur - atk * 0.35), rel);
    host.env(gR, t, atk, pk, Math.max(0.01, dur - atk * 0.35), rel);

    if (!isEns && !isLegato) {
      host.nz(t, Math.min(0.04, dur * 0.16), 'bandpass', isCello ? 1850 : 2550, gv * 0.02, body1L, 0.045, 1.4);
    }

    gL.connect(body1L);
    gR.connect(body1R);
    body1L.connect(body2L);
    body1R.connect(body2R);
    host.trackAux(body1L);
    host.trackAux(body1R);
    host.trackAux(body2L);
    host.trackAux(body2R);
    if (body3L && body3R) {
      body2L.connect(body3L);
      body2R.connect(body3R);
      body3L.connect(topLpL);
      body3R.connect(topLpR);
      host.trackAux(body3L);
      host.trackAux(body3R);
    } else {
      body2L.connect(topLpL);
      body2R.connect(topLpR);
    }
    topLpL.connect(tgt.inL);
    topLpR.connect(tgt.inR);
    host.trackAux(topLpL);
    host.trackAux(topLpR);
    host.trackEnv(gL);
    host.trackEnv(gR);
    return;
  }

  if (inst === 'acid') {
    const baseCut = Math.max(110, Math.min(5000, p.lpf ?? 680));
    const resQ = Math.max(1.5, Math.min(9.5, p.lpq ?? 6.5));
    const fl1 = host.fil('lowpass', baseCut, undefined, resQ);
    const fl2 = host.fil('lowpass', baseCut, undefined, 0.707);
    const preWs = ctx.createGain();
    preWs.gain.value = 0.4;
    const ws = ctx.createWaveShaper();
    ws.oversample = 'none';
    ws.curve = host.getCurve(p.drive ?? 0.52);
    const g = ctx.createGain();

    const peakCut = host.safeFreq(Math.min(7200, baseCut * (isLegato ? 2.4 : 4.2)));
    const envT = Math.min(0.24, Math.max(0.06, dur * 0.88));
    for (const fl of [fl1, fl2]) {
      fl.frequency.setValueAtTime(peakCut, t);
      fl.frequency.exponentialRampToValueAtTime(host.safeFreq(Math.max(85, baseCut * 0.55)), t + envT);
    }

    const detunes: AudioParam[] = [];
    const detuneBases: { param: AudioParam; base: number }[] = [];
    for (const f of freqs) {
      const saw = host.osc('sawtooth', f, t, end);
      const sq = host.osc('square', f, t, end, -5);
      const sqG = ctx.createGain();
      sqG.gain.value = 0.35;
      saw.connect(fl1);
      sq.connect(sqG);
      sqG.connect(fl1);
      detunes.push(saw.detune, sq.detune);
      detuneBases.push({ param: saw.detune, base: 0 }, { param: sq.detune, base: -5 });
    }
    applyVoiceArtAndVib(host, detuneBases, detunes, t, dur, end, p.vib, art);

    fl1.connect(fl2);
    fl2.connect(preWs);
    preWs.connect(ws);
    ws.connect(g);
    host.env(g, t, isLegato ? 0.01 : 0.002, (gv * 0.54) / Math.sqrt(freqs.length), dur * 0.82, 0.09);
    g.connect(tgt.inL);
    if (tgt.inR !== tgt.inL) g.connect(tgt.inR);
    host.trackAux(fl1);
    host.trackAux(fl2);
    host.trackAux(preWs);
    host.trackAux(ws);
    host.trackEnv(g);
    return;
  }

  if (inst === 'harp') {
    const body = host.fil('peaking', 275, 2.6, 1.15);
    const lp = host.fil('lowpass', p.lpf ?? Math.min(5400, rootFreq * 7.2), undefined, 0.72);
    lp.frequency.setValueAtTime(host.safeFreq(p.lpf ?? Math.min(5800, rootFreq * 7.8)), t);
    lp.frequency.exponentialRampToValueAtTime(
      host.safeFreq(Math.max(420, rootFreq * 2.1)),
      t + Math.min(1.2, dur + 0.55)
    );
    const g = ctx.createGain();
    const detunes: AudioParam[] = [];
    const detuneBases: { param: AudioParam; base: number }[] = [];
    for (const f of freqs) {
      for (const d of freqs.length > 2 ? [0] : [-2.4, 2.4]) {
        const o = host.waveOsc('harp', f, t, end, d);
        const og = ctx.createGain();
        host.env(og, t, isLegato ? 0.01 : 0.004, freqs.length > 2 ? 0.65 : 0.36, 0.06, 0.92);
        o.connect(og);
        og.connect(body);
        detunes.push(o.detune);
        detuneBases.push({ param: o.detune, base: d });
      }
      if (f * 2 < nyq) {
        const h2 = host.osc('sine', f * 2, t, end);
        const h2g = ctx.createGain();
        host.env(h2g, t, isLegato ? 0.009 : 0.003, 0.16, 0.02, 0.45);
        h2.connect(h2g);
        h2g.connect(body);
        detunes.push(h2.detune);
        detuneBases.push({ param: h2.detune, base: 0 });
      }
    }
    applyVoiceArtAndVib(host, detuneBases, detunes, t, dur, end, p.vib, art);
    if (!isLegato) {
      host.nz(t, 0.004, 'bandpass', Math.min(2600, rootFreq * 2.5 + 300), gv * 0.05, body, 0.02, 1.2);
    }
    body.connect(lp);
    lp.connect(g);
    host.env(g, t, isLegato ? 0.01 : 0.003, (gv * 0.88) / Math.sqrt(freqs.length), Math.max(0.05, dur * 0.6), 0.88);
    g.connect(tgt.inL);
    if (tgt.inR !== tgt.inL) g.connect(tgt.inR);
    host.trackAux(body);
    host.trackAux(lp);
    host.trackEnv(g);
    return;
  }

  if (inst === 'koto') {
    const bridge = host.fil('peaking', 980, 3.4, 1.5);
    const lp = host.fil('lowpass', p.lpf ?? Math.min(6800, rootFreq * 8.5), undefined, 1.05);
    lp.frequency.setValueAtTime(host.safeFreq(p.lpf ?? Math.min(7200, rootFreq * 9.0)), t);
    lp.frequency.exponentialRampToValueAtTime(
      host.safeFreq(Math.max(680, rootFreq * 2.6)),
      t + 0.36
    );
    const g = ctx.createGain();
    const detunes: AudioParam[] = [];
    const detuneBases: { param: AudioParam; base: number }[] = [];
    const hasPitchArt = Boolean(art && (art.slideSemis || art.bendSemis || art.slidePath || art.legato));
    for (const f of freqs) {
      const o1 = host.waveOsc('koto', f, t, end, -2);
      const o2 = host.waveOsc('koto', f, t, end, 2);
      if (!hasPitchArt) {
        o1.detune.setValueAtTime(36, t);
        o1.detune.linearRampToValueAtTime(-2, t + 0.026);
        o2.detune.setValueAtTime(40, t);
        o2.detune.linearRampToValueAtTime(2, t + 0.026);
      }
      o1.connect(bridge);
      o2.connect(bridge);
      detunes.push(o1.detune, o2.detune);
      detuneBases.push({ param: o1.detune, base: -2 }, { param: o2.detune, base: 2 });
    }
    applyVoiceArtAndVib(host, detuneBases, detunes, t, dur, end, p.vib, art);
    if (!isLegato) {
      host.nz(t, 0.003, 'bandpass', Math.min(3400, rootFreq * 3.1 + 380), gv * 0.08, bridge, 0.015, 1.5);
    }
    bridge.connect(lp);
    lp.connect(g);
    host.env(g, t, isLegato ? 0.009 : 0.002, (gv * 0.62) / Math.sqrt(freqs.length), Math.max(0.08, dur * 0.55), 0.72);
    g.connect(tgt.inL);
    if (tgt.inR !== tgt.inL) g.connect(tgt.inR);
    host.trackAux(bridge);
    host.trackAux(lp);
    host.trackEnv(g);
    return;
  }

  if (inst === 'sax') {
    const f1 = host.fil('peaking', 620, 3.2, 1.4);
    const f2 = host.fil('peaking', 1380, 2.2, 1.6);
    const targetLp = p.lpf ?? Math.min(4400, rootFreq * 6.5);
    const lp = host.fil('lowpass', targetLp, undefined, p.lpq ?? 1.1);
    lp.frequency.setValueAtTime(host.safeFreq(Math.max(260, rootFreq * 1.6)), t);
    lp.frequency.exponentialRampToValueAtTime(host.safeFreq(targetLp), t + 0.068);
    const g = ctx.createGain();
    const detunes: AudioParam[] = [];
    const detuneBases: { param: AudioParam; base: number }[] = [];
    const hasPitchArt = Boolean(art && (art.slideSemis || art.bendSemis || art.slidePath || art.legato));
    for (const f of freqs) {
      const o1 = host.waveOsc('sax', f, t, end, -3);
      const o2 = host.waveOsc('sax', f, t, end, 3);
      if (!hasPitchArt) {
        o1.detune.setValueAtTime(-34, t);
        o1.detune.linearRampToValueAtTime(-3, t + 0.038);
        o2.detune.setValueAtTime(-30, t);
        o2.detune.linearRampToValueAtTime(3, t + 0.038);
      }
      o1.connect(f1);
      o2.connect(f1);
      detunes.push(o1.detune, o2.detune);
      detuneBases.push({ param: o1.detune, base: -3 }, { param: o2.detune, base: 3 });
    }
    applyVoiceArtAndVib(host, detuneBases, detunes, t, dur, end, p.vib, art, 0.36, Math.min(0.16, dur * 0.35));
    if (!isLegato) {
      host.nz(t, Math.min(0.04, dur * 0.16), 'bandpass', 1850, gv * 0.035, f1, 0.035, 1.8);
    }
    f1.connect(f2);
    f2.connect(lp);
    lp.connect(g);
    const atk = isLegato ? Math.min(0.024, dur * 0.16) : Math.min(0.055, Math.max(0.018, dur * 0.18));
    host.env(g, t, atk, (gv * 0.44) / Math.sqrt(freqs.length), Math.max(0.01, dur - atk * 0.4), 0.16);
    g.connect(tgt.inL);
    if (tgt.inR !== tgt.inL) g.connect(tgt.inR);
    host.trackAux(f1);
    host.trackAux(f2);
    host.trackAux(lp);
    host.trackEnv(g);
    return;
  }

  if (inst === '8bit') {
    const lp = host.fil('lowpass', p.lpf ?? 6400, undefined, 0.72);
    const g = ctx.createGain();
    const detunes: AudioParam[] = [];
    const detuneBases: { param: AudioParam; base: number }[] = [];
    for (const f of freqs) {
      const p25 = host.waveOsc('pulse25', f, t, end, -3);
      const sq = host.waveOsc('squareBL', f, t, end, 3);
      const pG = ctx.createGain();
      const sG = ctx.createGain();
      pG.gain.value = 0.56;
      sG.gain.value = 0.36;
      p25.connect(pG);
      sq.connect(sG);
      pG.connect(lp);
      sG.connect(lp);
      detunes.push(p25.detune, sq.detune);
      detuneBases.push({ param: p25.detune, base: -3 }, { param: sq.detune, base: 3 });
    }
    applyVoiceArtAndVib(host, detuneBases, detunes, t, dur, end, p.vib, art, 0, 0.05);
    lp.connect(g);
    host.env(g, t, isLegato ? 0.009 : 0.002, (gv * 0.68) / Math.sqrt(freqs.length), Math.max(0.02, dur * 0.85), 0.05);
    g.connect(tgt.inL);
    if (tgt.inR !== tgt.inL) g.connect(tgt.inR);
    host.trackAux(lp);
    host.trackEnv(g);
    return;
  }

  if (inst === 'pluck') {
    const fl = host.fil('lowpass', p.lpf ?? 4600, undefined, p.lpq ?? 1.9);
    const g = ctx.createGain();
    const detunes: AudioParam[] = [];
    const detuneBases: { param: AudioParam; base: number }[] = [];
    for (const f of freqs) {
      for (const d of [-6, 6]) {
        const o = host.waveOsc('warmSaw', f, t, end, d);
        o.connect(fl);
        detunes.push(o.detune);
        detuneBases.push({ param: o.detune, base: d });
      }
      if (f * 2 < nyq) {
        const sq = host.osc('triangle', f * 2, t, end);
        const sqG = ctx.createGain();
        sqG.gain.value = 0.42;
        sq.connect(sqG);
        sqG.connect(fl);
        detunes.push(sq.detune);
        detuneBases.push({ param: sq.detune, base: 0 });
      }
    }
    applyVoiceArtAndVib(host, detuneBases, detunes, t, dur, end, p.vib, art);
    fl.frequency.setValueAtTime(host.safeFreq(p.lpf ?? 4600), t);
    fl.frequency.exponentialRampToValueAtTime(320, t + 0.22);
    fl.connect(g);
    host.env(g, t, isLegato ? 0.009 : 0.002, (gv * 0.95) / Math.sqrt(freqs.length), 0, 0.27);
    g.connect(tgt.inL);
    if (tgt.inR !== tgt.inL) g.connect(tgt.inR);
    host.trackAux(fl);
    host.trackEnv(g);
    return;
  }

  // Supersaw / Analog Pad
  const pad = inst === 'pad';
  const gL = ctx.createGain();
  const gR = ctx.createGain();
  const ds = freqs.length > 1 ? [-7, 7] : [-12, -5, 0, 5, 12];
  const detunes: AudioParam[] = [];
  const detuneBases: { param: AudioParam; base: number }[] = [];
  for (const f of freqs) {
    for (const d of ds) {
      const o = host.waveOsc('warmSaw', f, t, end, d);
      if (d <= 0) o.connect(gL);
      if (d >= 0) o.connect(gR);
      detunes.push(o.detune);
      detuneBases.push({ param: o.detune, base: d });
    }
    if (pad) {
      const warm = host.osc('triangle', f, t, end, 0);
      const wg = ctx.createGain();
      wg.gain.value = 0.65;
      warm.connect(wg);
      wg.connect(gL);
      wg.connect(gR);
      detunes.push(warm.detune);
      detuneBases.push({ param: warm.detune, base: 0 });
    }
  }
  applyVoiceArtAndVib(host, detuneBases, detunes, t, dur, end, p.vib, art);
  const peak = pad
    ? (gv * 0.34) / Math.sqrt(freqs.length)
    : (gv * 0.56) / Math.sqrt(freqs.length);
  for (const g of [gL, gR]) {
    if (pad) {
      host.env(g, t, isLegato ? 0.08 : 0.26, peak, dur, 0.75);
    } else {
      host.env(g, t, isLegato ? 0.015 : 0.008, peak, dur, 0.14);
    }
  }
  if (pad) {
    const padLpL = host.fil('lowpass', p.lpf ?? 2400, undefined, 0.72);
    const padLpR = host.fil('lowpass', p.lpf ?? 2400, undefined, 0.72);
    padLpL.frequency.setValueAtTime(520, t);
    padLpL.frequency.exponentialRampToValueAtTime(host.safeFreq(p.lpf ?? 2400), t + 0.35);
    padLpR.frequency.setValueAtTime(520, t);
    padLpR.frequency.exponentialRampToValueAtTime(host.safeFreq(p.lpf ?? 2400), t + 0.35);
    gL.connect(padLpL);
    gR.connect(padLpR);
    padLpL.connect(tgt.inL);
    padLpR.connect(tgt.inR);
    host.trackAux(padLpL);
    host.trackAux(padLpR);
  } else {
    gL.connect(tgt.inL);
    gR.connect(tgt.inR);
  }
  host.trackEnv(gL);
  host.trackEnv(gR);
}
