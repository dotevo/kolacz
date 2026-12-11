import { ResolvedTrackState, resolveVoiceConfig } from './dsl';
import { computeDetuneSpread, parseIpaSyllable } from './ipa';
import { AudioVoiceHost, NoteArticulation, TrackChain } from './audioTypes';

export function playVocalVoice(
  host: AudioVoiceHost,
  c: TrackChain,
  st: ResolvedTrackState,
  freqs: number[],
  t: number,
  dur: number,
  tailSec: number,
  end: number,
  gv: number,
  tgt: { inL: AudioNode; inR: AudioNode },
  phoneme?: string | null,
  art?: NoteArticulation,
  eventIdx = 0
): void {
  const ctx = host.ctx;
  const nyq = ctx.sampleRate * 0.42;
  const p = st.p;
  const rootFreq = freqs[0];

  // Hybrid Parallel Bandpass Formant + Glottal Vocal & Speech Synthesizer
  const vcfg =
    st.voiceCfg ??
    resolveVoiceConfig(st.voice ?? 'tenor', [], p as Record<string, number | undefined>);
  const isRobot = Boolean(vcfg.isRobot);
  const formantScale = Math.max(0.5, Math.min(1.6, vcfg.formant));
  const tenseAmt = Math.max(0, Math.min(1, vcfg.tense));
  const breathAmt = Math.max(0, Math.min(1, vcfg.breath));
  const nasalExtra = Math.max(0, Math.min(1, vcfg.nasal));
  const growlAmt = Math.max(0, Math.min(1, vcfg.growl));
  const articScale = Math.max(0, Math.min(2, vcfg.artic));
  const consGain = Math.max(0, Math.min(2, vcfg.consonants));
  const warmthAmt = Math.max(0, Math.min(1, vcfg.warmth));
  const brightAmt = Math.max(0, Math.min(1, vcfg.brightness));
  const focusScale = Math.max(0.4, Math.min(1.8, vcfg.focus));
  const ringAmt = Math.max(0, Math.min(1, vcfg.ring));
  const chestAmt = Math.max(0, Math.min(1, vcfg.chest));
  const voicedMix = Math.max(0, Math.min(1, vcfg.voiced));
  const vibLevel = art?.vib ? Math.max(0.65, vcfg.vib) : vcfg.vib;
  const detunes = computeDetuneSpread(isRobot ? 1 : vcfg.unison, isRobot ? 0 : vcfg.detune);
  const stereoWidth = detunes.length > 1 ? Math.max(0, Math.min(1, vcfg.width)) : 0;

  // Deterministic organic micro-variation when humanize > 0
  let hSeed = Math.imul((eventIdx + 1) ^ Math.round(rootFreq * 13), 0x9e3779b1);
  hSeed = Math.imul(hSeed ^ (hSeed >>> 15), 0x85ebca6b);
  const hRandA = ((hSeed ^ (hSeed >>> 13)) >>> 0) / 4294967296;
  const hRandB = (((Math.imul(hSeed, 0xc2b2ae35)) >>> 0) % 1000) / 1000;
  const humanCents = (hRandA * 2 - 1) * vcfg.humanize * 3.4;
  const humanFormant = 1 + (hRandB * 2 - 1) * vcfg.humanize * 0.016;

  const syl = parseIpaSyllable(phoneme ?? 'a');
  const v0 = syl.vowels[0];
  const vLast = syl.vowels[syl.vowels.length - 1];
  const scaleF = (hz: number, minHz = 110): number =>
    host.safeFreq(Math.min(nyq * 0.9, Math.max(minHz, hz * formantScale * humanFormant)));

  // Helper for velar /k, g/ coarticulation with adjacent vowel F2
  const coartCons = (cs: (typeof syl.onsets)[number], targetV: typeof v0) => {
    if (!cs.coarticulate) return { f2: cs.f2Locus, burstHz: cs.noiseHz };
    const f2 = cs.f2Locus * 0.35 + targetV.f2 * 0.65;
    const burstHz = Math.min(3400, Math.max(1050, targetV.f2 * 1.12));
    return { f2, burstHz };
  };

  const burstBus = ctx.createGain();
  burstBus.gain.value = 1;
  burstBus.connect(tgt.inL);
  if (tgt.inR !== tgt.inL) burstBus.connect(tgt.inR);
  host.trackAux(burstBus);

  // Helper for formant-filtered aspiration (/h/ and voiceless stop VOT puffs)
  const emitFormantAspiration = (
    atT: number,
    aspDur: number,
    amp: number,
    f1Hz: number,
    f2Hz: number,
    relSec = 0.016
  ) => {
    if (amp <= 0.002 || aspDur <= 0.002) return;
    const s = ctx.createBufferSource();
    s.buffer = host.noiseBuf;
    const playLen = Math.max(0.012, aspDur + relSec + 0.025);
    const maxOff = Math.max(0, host.noiseBuf.duration - playLen - 0.02);
    s.start(atT, Math.random() * Math.min(0.45, maxOff), playLen);
    host.trackSrc(s, atT + playLen);
    const bp1 = host.fil('bandpass', scaleF(f1Hz, 180), undefined, 2.2);
    const bp2 = host.fil('bandpass', scaleF(f2Hz, 500), undefined, 2.4);
    const g = ctx.createGain();
    host.env(g, atT, 0.003, amp, aspDur, relSec);
    host.trackAux(bp1);
    host.trackAux(bp2);
    host.trackEnv(g);
    s.connect(bp1);
    s.connect(bp2);
    bp1.connect(g);
    bp2.connect(g);
    g.connect(burstBus);
  };

  // 1. Phonetic Onset Scheduling (beat-locked connected-speech closures + cluster separation + voiced co-voicing)
  const lastOnset = syl.onsets.length > 0 ? syl.onsets[syl.onsets.length - 1] : null;
  const firstOnset = syl.onsets.length > 0 ? syl.onsets[0] : null;
  const hasStopOrAffricateOnset = syl.onsets.some(
    (oc) => oc.cls === 'stop' || oc.cls === 'affricate'
  );
  const hasVoicelessFricOnset = syl.onsets.some(
    (oc) => oc.cls === 'fricative' && !oc.voiced
  );
  const hasVoicedFricOnset = Boolean(
    lastOnset && lastOnset.cls === 'fricative' && lastOnset.voiced && articScale > 0.1
  );
  const isSonorantOnset = Boolean(
    lastOnset &&
      (lastOnset.cls === 'nasal' || lastOnset.cls === 'liquid') &&
      lastOnset.noiseGain === 0 &&
      articScale > 0.1
  );

  const synthChain = c.kind === 's' ? c : null;
  const hasPrevVocalNote = Boolean(
    synthChain &&
      synthChain.lastVocalNote &&
      freqs.length === 1 &&
      t > synthChain.lastVocalNote.t + 0.012
  );

  const maxOnsetSpan = Math.min(0.11, dur * 0.36);
  const artSpeed = 0.55 + 0.45 * Math.min(1.6, articScale);

  let closureGap = 0;
  let preBeatShift = 0;
  let fricSpan = 0;
  let votAspr = 0;
  let sonorantHold = 0;

  if (articScale > 0.05 && syl.onsets.length > 0) {
    if (firstOnset && (firstOnset.cls === 'stop' || firstOnset.cls === 'affricate')) {
      const rawClosure = hasPrevVocalNote
        ? (firstOnset.voiced ? 0.015 : 0.023) * artSpeed
        : (firstOnset.voiced ? 0.008 : 0.012) * artSpeed;
      closureGap = Math.min(maxOnsetSpan * 0.28, rawClosure);
      if (hasPrevVocalNote) {
        preBeatShift = Math.min(
          closureGap * 0.72,
          Math.max(0, t - ctx.currentTime - 0.002)
        );
      }
    }
  }

  // Monophonic vocal de-smear: cleanly terminate previous syllable + its coda noise into any pre-beat stop closure
  if (hasPrevVocalNote && synthChain?.lastVocalNote) {
    const prev = synthChain.lastVocalNote;
    const chokeAt = Math.max(ctx.currentTime, t - preBeatShift - 0.008);
    const outTc = detunes.length > 2 ? 0.014 : 0.0025;
    const burstTc = detunes.length > 2 ? 0.01 : 0.003;
    for (const prevOut of prev.outs) {
      try {
        prevOut.gain.cancelScheduledValues(chokeAt);
        prevOut.gain.setTargetAtTime(0.0001, chokeAt, outTc);
      } catch {
        /* ignore */
      }
    }
    if (prev.burstBus) {
      try {
        prev.burstBus.gain.cancelScheduledValues(chokeAt);
        prev.burstBus.gain.setTargetAtTime(0.0001, chokeAt, burstTc);
      } catch {
        /* ignore */
      }
    }
  }

  if (articScale > 0.05 && syl.onsets.length > 0) {
    let curT = Math.max(ctx.currentTime, t + closureGap - preBeatShift);
    for (let oi = 0; oi < syl.onsets.length; oi++) {
      const oc = syl.onsets[oi];
      const prevOc = oi > 0 ? syl.onsets[oi - 1] : null;
      const nextOc = oi + 1 < syl.onsets.length ? syl.onsets[oi + 1] : null;
      // Insert micro stop-closure pause inside fricative+stop clusters like {stɹɔ}, {ʂtʂɛ̃}
      if (
        prevOc &&
        prevOc.cls === 'fricative' &&
        (oc.cls === 'stop' || oc.cls === 'affricate')
      ) {
        const intraGap = Math.min(0.018, 0.015 * artSpeed);
        curT += intraGap;
        fricSpan += intraGap;
      }
      const { burstHz } = coartCons(oc, v0);
      if (oc.noiseGain > 0 && oc.noiseDur > 0 && consGain > 0.02) {
        const isFric = oc.cls === 'fricative' || oc.cls === 'affricate';
        const isGlottalH = oc.sym === 'h' || oc.sym === 'ɦ';
        const fricBeforeStop =
          oc.cls === 'fricative' &&
          Boolean(nextOc && (nextOc.cls === 'stop' || nextOc.cls === 'affricate'));
        const rawNDur = isFric
          ? Math.min(fricBeforeStop ? 0.036 : 0.058, oc.noiseDur * 1.02 * artSpeed)
          : Math.min(0.018, oc.noiseDur * 1.0 * artSpeed);
        const bDur = Math.max(0.007, Math.min(maxOnsetSpan * 0.56, rawNDur));
        const bRel = fricBeforeStop
          ? 0.006
          : Math.min(0.018, bDur * 0.32 + 0.004);
        const bHz = host.safeFreq(
          Math.min(8200, Math.max(240, burstHz * (0.78 + 0.22 * formantScale)))
        );

        if (isGlottalH) {
          emitFormantAspiration(
            curT,
            bDur,
            gv * oc.noiseGain * 2.15 * (0.55 + 0.45 * articScale) * consGain,
            v0.f1,
            v0.f2,
            0.015
          );
        } else {
          const bwComp = Math.sqrt(Math.max(1, oc.noiseQ) * 1.35);
          const bGain = gv * oc.noiseGain * 2.55 * bwComp * (0.55 + 0.48 * articScale) * consGain;
          host.nz(curT, bDur, 'bandpass', bHz, bGain, burstBus, bRel, oc.noiseQ);
          // Crisp plosive transient pop right at stop & affricate release (p/t/k/b/d/g/ts/tʃ/tɕ/tʂ)
          if (oc.cls === 'stop' || oc.cls === 'affricate') {
            const clickHz = host.safeFreq(
              Math.min(6400, Math.max(480, bHz * (oc.cls === 'stop' ? 1.15 : 1.02)))
            );
            const clickScale = oc.cls === 'stop' ? 0.92 : 0.72;
            host.nz(curT, 0.005, 'bandpass', clickHz, bGain * clickScale, burstBus, 0.004, 0.85);
          }
        }

        // Voiceless stop VOT aspiration blended directly into vowel entry (zero post-burst dip)
        if (oc.cls === 'stop' && (!oc.voiced || oc.aspirated)) {
          const aspDur = Math.min(0.024, (oc.aspirated ? 0.024 : 0.016) * artSpeed);
          emitFormantAspiration(
            curT + bDur * 0.35,
            aspDur,
            gv * (oc.aspirated ? 0.56 : 0.36) * consGain,
            v0.f1,
            v0.f2,
            0.012
          );
          votAspr += aspDur * 0.48;
        }

        const advanceFrac = isFric ? (oc.voiced ? 0.45 : 0.65) : 0.68;
        curT += bDur * advanceFrac;
        if (!isFric || !oc.voiced || hasStopOrAffricateOnset || hasVoicelessFricOnset) {
          fricSpan += bDur * (isFric ? (oc.voiced ? 0.35 : 0.58) : 0.55);
        }
      } else if (oc.cls === 'nasal' || oc.cls === 'liquid') {
        const baseHold =
          oc.cls === 'nasal'
            ? 0.032
            : syl.onsets.length > 1
            ? 0.01
            : 0.016;
        const hold = Math.min(maxOnsetSpan * 0.36, baseHold * artSpeed);
        sonorantHold = Math.max(sonorantHold, hold);
      }
    }
  }

  // Voiced fricatives (/v, z, ʐ, ʑ/) co-voice from t=0; voiceless stops/frics lead minimally
  const preVoiceDelay = hasStopOrAffricateOnset
    ? Math.min(maxOnsetSpan, Math.max(0.004, closureGap - preBeatShift + fricSpan + votAspr))
    : hasVoicelessFricOnset
    ? Math.min(maxOnsetSpan * 0.62, fricSpan)
    : 0;
  const envStart = Math.max(ctx.currentTime, t + preVoiceDelay);
  const fricCoVoiceHold =
    hasVoicedFricOnset && !hasStopOrAffricateOnset && !hasVoicelessFricOnset
      ? Math.min(0.024, (lastOnset?.durSec ?? 0.04) * 0.55 * artSpeed)
      : 0;
  const holdStart = envStart + (isSonorantOnset ? sonorantHold : fricCoVoiceHold);

  // Voice bar murmur during voiced stop closure (b, d, g, dz, dʒ, dʑ, dʐ)
  if (
    firstOnset &&
    (firstOnset.cls === 'stop' || firstOnset.cls === 'affricate') &&
    firstOnset.voiced &&
    closureGap > 0.006 &&
    voicedMix > 0.2
  ) {
    const vbOsc = host.osc('sine', Math.max(65, Math.min(190, rootFreq)), t, envStart + 0.02, 0);
    const vbG = ctx.createGain();
    host.env(vbG, t, 0.002, gv * 0.26 * voicedMix, Math.max(0.002, closureGap - 0.002), 0.007);
    vbOsc.connect(vbG);
    vbG.connect(tgt.inL);
    if (tgt.inR !== tgt.inL) vbG.connect(tgt.inR);
    host.trackEnv(vbG);
  }

  // 2. Parallel Bandpass Formant Bank (+F1, -F2, +F3, -F4, +Fnasal, +Fchest)
  const onsetCoart = lastOnset ? coartCons(lastOnset, v0) : null;
  const initF1 = lastOnset && articScale > 0.1 ? lastOnset.f1Locus : v0.f1;
  const rawInitF2 = lastOnset && onsetCoart && articScale > 0.1 ? onsetCoart.f2 : v0.f2;
  const initF3 = lastOnset && articScale > 0.1 ? lastOnset.f3Locus : v0.f3;

  const codaDur =
    syl.codas.length > 0 && articScale > 0.1 ? Math.min(0.095, dur * 0.27) : 0;
  const vowelSpan = Math.max(0.032, t + dur - holdStart - codaDur);
  const transDur =
    lastOnset && articScale > 0.1
      ? Math.min(0.046, Math.max(0.022, lastOnset.durSec * 0.9), vowelSpan * 0.55)
      : 0;
  const v0Reach = Math.min(t + dur - codaDur * 0.5, holdStart + transDur);

  // Pitch-adaptive close-vowel F1 floor (mimics soprano/child jaw lowering so F0 never starves below F1)
  const effV1 = (hz: number): number => {
    const scaled = scaleF(hz);
    if (rootFreq <= 240 || scaled >= rootFreq * 0.98) return scaled;
    return host.safeFreq(Math.min(scaled + 135, rootFreq * 1.02));
  };

  // Pitch-proportional formant bandwidths so F2/F3 never drop between wide C4-G4 harmonics
  const pitchSpread = Math.max(0, rootFreq - 140);
  const isWhisperVoice = voicedMix < 0.25;
  const nasalBw = (v0.nasal ? 1.22 : 1.0) * (isWhisperVoice ? 1.45 : 1.0);
  const bw1 = (68 + pitchSpread * 0.34) * nasalBw;
  const bw2 = 96 + pitchSpread * 0.48;
  const bw3 = 142 + pitchSpread * 0.56;
  const bw4 = 190 + pitchSpread * 0.56;
  const q1 = Math.max(2.2, Math.min(9.2, (effV1(v0.f1) / bw1) * focusScale));
  const q2 = Math.max(3.2, Math.min(11.5, (scaleF(v0.f2, 420) / bw2) * focusScale));
  const q3 = Math.max(4.4, Math.min(14.0, (scaleF(v0.f3, 1200) / bw3) * focusScale));
  const q4 = Math.max(5.5, Math.min(15.0, (scaleF(v0.f4, 2200) / bw4) * focusScale));

  const ringHz = host.safeFreq(
    Math.min(
      nyq * 0.88,
      Math.max(2300, 2880 * (0.84 + 0.16 / Math.max(0.75, formantScale)) * (0.9 + 0.1 * formantScale))
    )
  );

  // Vowel & nasal formant gains (glottal low-F1 tilt compensation + clear F2/F3 front/diphthong contrast)
  const roundFor = (vw: typeof v0) => Math.max(0, Math.min(1, (1180 - vw.f2 * formantScale) / 360));
  const calcFormantGains = (vw: typeof v0, isNasalMurmur: boolean, nasalSym?: string) => {
    const rd = roundFor(vw);
    const f1S = effV1(vw.f1);
    const f2S = scaleF(vw.f2, 420);
    const f3S = scaleF(vw.f3, 1200);
    const lowF1Comp = isWhisperVoice
      ? 0.54
      : 0.58 + 0.46 * Math.min(1, Math.max(0, (f1S - 230) / 410));
    const f2Lift = 1 + Math.max(0, (f2S - 1000) / 1050) * (isWhisperVoice ? 1.05 : 0.96);
    const f3Lift = 1 + Math.max(0, (f3S - 2000) / 1300) * 0.46;
    const nasDamp = isNasalMurmur ? 0.34 : vw.nasal ? 0.9 : 1.0;
    const nasMid2 = nasalSym === 'ɲ' ? 0.82 : nasalSym === 'n' || nasalSym === 'ɳ' ? 0.62 : 0.24;
    const nasMid3 = nasalSym === 'ɲ' ? 0.56 : nasalSym === 'n' || nasalSym === 'ɳ' ? 0.44 : 0.2;
    const g1 = 1.12 * lowF1Comp * nasDamp;
    const rawG2 = (0.94 + brightAmt * 0.26) * f2Lift * (1 - rd * (isWhisperVoice ? 0.22 : 0.38));
    const g2 = -(isWhisperVoice ? Math.max(0.68, rawG2) : rawG2) * (isNasalMurmur ? nasMid2 : 1.0);
    const g3 = (0.5 + brightAmt * 0.3 + ringAmt * 0.18) * f3Lift * (1 - rd * (isWhisperVoice ? 0.35 : 0.62)) * (isNasalMurmur ? nasMid3 : 1.0);
    const g4 = -(0.2 + brightAmt * 0.18 + ringAmt * 0.14) * (1 - rd * 0.65) * (isNasalMurmur ? 0.2 : 1.0);
    const gNasal = isNasalMurmur
      ? nasalSym === 'm' || nasalSym === 'ɱ'
        ? 0.54
        : nasalSym === 'ɲ'
        ? 0.38
        : 0.44
      : vw.nasal
      ? 0.21 + nasalExtra * 0.2
      : 0.03 + nasalExtra * 0.26;
    return { g1, g2, g3, g4, gNasal, rd };
  };

  const nasalZeroDb = (vNasal: boolean, cNasal: boolean) =>
    cNasal ? -12.0 : vNasal ? -(5.5 + nasalExtra * 4.0) : -(nasalExtra * 5.0);
  const nasalZeroHzFor = (sym?: string) =>
    sym === 'm' || sym === 'ɱ' ? 920 : sym === 'ɲ' ? 1120 : 1280;

  const isNasalOnset = Boolean(lastOnset && lastOnset.cls === 'nasal' && articScale > 0.1);
  const startFormantState =
    !isNasalOnset && lastOnset && articScale > 0.1
      ? { ...v0, f1: initF1, f2: rawInitF2, f3: initF3 }
      : v0;
  const startGains = calcFormantGains(startFormantState, isNasalOnset, lastOnset?.sym);
  const vowelGains = calcFormantGains(v0, false);
  const startZeroDb = nasalZeroDb(Boolean(v0.nasal), isNasalOnset);
  const vowelZeroDb = nasalZeroDb(Boolean(v0.nasal), false);
  const startZeroHz = scaleF(isNasalOnset ? nasalZeroHzFor(lastOnset?.sym) : 1280, 550);

  const f1VsF0 = effV1(v0.f1) / Math.max(65, rootFreq);
  const chestScale = (v0.f1 < 370 ? 0.32 : f1VsF0 > 1.8 ? 0.48 : 0.8) * (rootFreq > 250 ? 0.36 : 1.0);
  const gChestVal = (0.05 + chestAmt * 0.13 + warmthAmt * 0.07) * chestScale * voicedMix;

  const useStereoTract = stereoWidth > 0.05 && detunes.length > 1 && tgt.inR !== tgt.inL;
  const tiltHz = host.safeFreq(
    Math.min(
      nyq * 0.88,
      Math.max(1800, (2200 + brightAmt * 5600 + tenseAmt * 1400) * (0.88 + 0.12 * formantScale))
    )
  );
  const airCutHz = host.safeFreq(Math.min(nyq * 0.88, 5600 + brightAmt * 3200));

  interface VocalTractBus {
    src: GainNode;
    f1: BiquadFilterNode;
    f2: BiquadFilterNode;
    f3: BiquadFilterNode;
    f4: BiquadFilterNode;
    g1: GainNode;
    g2: GainNode;
    g3: GainNode;
    g4: GainNode;
    gNasal: GainNode;
    fNasalZero: BiquadFilterNode;
    out: GainNode;
  }

  const buildTract = (dest: AudioNode, extraDest?: AudioNode): VocalTractBus => {
    const src = ctx.createGain();
    const hpSub = host.fil(
      'highpass',
      host.safeFreq(voicedMix < 0.25 ? 280 : Math.max(75, rootFreq * 0.72)),
      undefined,
      0.7
    );
    const tilt = host.fil('lowpass', tiltHz, undefined, 0.65);
    const fNasalZero = host.fil('peaking', startZeroHz, startZeroDb, 2.2);

    const f1 = host.fil('bandpass', scaleF(initF1), undefined, q1);
    const f2 = host.fil('bandpass', scaleF(rawInitF2, 420), undefined, q2);
    const f3 = host.fil('bandpass', scaleF(initF3, 1200), undefined, q3);
    const f4 = host.fil('bandpass', scaleF(v0.f4, 2200), undefined, q4);
    const fNasal = host.fil('bandpass', scaleF(265, 180), undefined, 3.6);

    const g1 = ctx.createGain();
    const g2 = ctx.createGain();
    const g3 = ctx.createGain();
    const g4 = ctx.createGain();
    const gNasal = ctx.createGain();
    g1.gain.value = startGains.g1;
    g2.gain.value = startGains.g2;
    g3.gain.value = startGains.g3;
    g4.gain.value = startGains.g4;
    gNasal.gain.value = startGains.gNasal;

    const tractSum = ctx.createGain();
    const useRing = ringAmt * voicedMix > 0.025;
    const fRing = useRing
      ? host.fil('peaking', ringHz, ringAmt * (startGains.rd > 0.5 ? 2.0 : 5.0) * voicedMix, 4.5)
      : null;
    const airLp = host.fil('lowpass', airCutHz, undefined, 0.65);
    const out = ctx.createGain();

    src.connect(hpSub);
    hpSub.connect(tilt);
    tilt.connect(fNasalZero);

    fNasalZero.connect(f1);
    fNasalZero.connect(f2);
    fNasalZero.connect(f3);
    fNasalZero.connect(f4);
    fNasalZero.connect(fNasal);

    f1.connect(g1);
    f2.connect(g2);
    f3.connect(g3);
    f4.connect(g4);
    fNasal.connect(gNasal);

    g1.connect(tractSum);
    g2.connect(tractSum);
    g3.connect(tractSum);
    g4.connect(tractSum);
    gNasal.connect(tractSum);

    if (gChestVal > 0.008) {
      const fChest = host.fil(
        'lowpass',
        host.safeFreq(Math.min(280, Math.max(125, rootFreq * 1.25))),
        undefined,
        0.75
      );
      const gChest = ctx.createGain();
      gChest.gain.value = gChestVal;
      hpSub.connect(fChest);
      fChest.connect(gChest);
      gChest.connect(tractSum);
      host.trackAux(fChest);
      host.trackAux(gChest);
    }

    if (fRing) {
      tractSum.connect(fRing);
      fRing.connect(airLp);
      host.trackAux(fRing);
    } else {
      tractSum.connect(airLp);
    }
    airLp.connect(out);
    out.connect(dest);
    if (extraDest) out.connect(extraDest);

    host.trackAux(src);
    host.trackAux(hpSub);
    host.trackAux(tilt);
    host.trackAux(fNasalZero);
    host.trackAux(f1);
    host.trackAux(f2);
    host.trackAux(f3);
    host.trackAux(f4);
    host.trackAux(fNasal);
    host.trackAux(g1);
    host.trackAux(g2);
    host.trackAux(g3);
    host.trackAux(g4);
    host.trackAux(gNasal);
    host.trackAux(tractSum);
    host.trackAux(airLp);
    host.trackEnv(out);

    return { src, f1, f2, f3, f4, g1, g2, g3, g4, gNasal, fNasalZero, out };
  };

  const trBus = buildTract(tgt.inL);
  if (tgt.inR !== tgt.inL) {
    if (useStereoTract) {
      const rDry = ctx.createGain();
      rDry.gain.value = 1 - 0.3 * stereoWidth;
      const rDly = ctx.createDelay(0.025);
      rDly.delayTime.value = 0.0085;
      const rWet = ctx.createGain();
      rWet.gain.value = 0.45 * stereoWidth;
      trBus.out.connect(rDry);
      rDry.connect(tgt.inR);
      trBus.out.connect(rDly);
      rDly.connect(rWet);
      rWet.connect(tgt.inR);
      host.trackAux(rDry);
      host.trackAux(rDly);
      host.trackAux(rWet);
    } else {
      trBus.out.connect(tgt.inR);
    }
  }

  if (synthChain && freqs.length === 1) {
    synthChain.lastVocalNote = {
      t,
      outs: [trBus.out],
      burstBus,
    };
  }

  // 3. Dynamic Formant Trajectory (Sonorant hold -> Locus glide -> Diphthong -> Coda)
  if (transDur > 0.005) {
    trBus.f1.frequency.setValueAtTime(scaleF(initF1), envStart);
    trBus.f2.frequency.setValueAtTime(scaleF(rawInitF2, 420), envStart);
    trBus.f3.frequency.setValueAtTime(scaleF(initF3, 1200), envStart);
    trBus.g1.gain.setValueAtTime(startGains.g1, envStart);
    trBus.g2.gain.setValueAtTime(startGains.g2, envStart);
    trBus.g3.gain.setValueAtTime(startGains.g3, envStart);
    trBus.gNasal.gain.setValueAtTime(startGains.gNasal, envStart);
    trBus.fNasalZero.gain.setValueAtTime(startZeroDb, envStart);

    if (holdStart > envStart + 0.004) {
      trBus.f1.frequency.setValueAtTime(scaleF(initF1), holdStart);
      trBus.f2.frequency.setValueAtTime(scaleF(rawInitF2, 420), holdStart);
      trBus.f3.frequency.setValueAtTime(scaleF(initF3, 1200), holdStart);
      trBus.g1.gain.setValueAtTime(startGains.g1, holdStart);
      trBus.g2.gain.setValueAtTime(startGains.g2, holdStart);
      trBus.g3.gain.setValueAtTime(startGains.g3, holdStart);
      trBus.gNasal.gain.setValueAtTime(startGains.gNasal, holdStart);
      trBus.fNasalZero.gain.setValueAtTime(startZeroDb, holdStart);
    }

    trBus.f1.frequency.linearRampToValueAtTime(effV1(v0.f1), v0Reach);
    trBus.f2.frequency.linearRampToValueAtTime(scaleF(v0.f2, 420), v0Reach);
    trBus.f3.frequency.linearRampToValueAtTime(scaleF(v0.f3, 1200), v0Reach);
    trBus.g1.gain.linearRampToValueAtTime(vowelGains.g1, v0Reach);
    trBus.g2.gain.linearRampToValueAtTime(vowelGains.g2, v0Reach);
    trBus.g3.gain.linearRampToValueAtTime(vowelGains.g3, v0Reach);
    if (isNasalOnset) {
      trBus.gNasal.gain.linearRampToValueAtTime(vowelGains.gNasal, v0Reach);
    }
    if (startZeroDb !== vowelZeroDb) {
      trBus.fNasalZero.gain.linearRampToValueAtTime(vowelZeroDb, v0Reach);
    }
  } else if (effV1(v0.f1) !== scaleF(v0.f1)) {
    trBus.f1.frequency.setValueAtTime(effV1(v0.f1), envStart);
  }

  if (syl.vowels.length > 1) {
    let totalW = 0;
    for (const vw of syl.vowels) totalW += vw.weight ?? 1;
    let vCursor = holdStart;
    for (let vi = 0; vi < syl.vowels.length - 1; vi++) {
      const curV = syl.vowels[vi];
      const nxtV = syl.vowels[vi + 1];
      const segDur = (vowelSpan * (curV.weight ?? 1)) / Math.max(0.1, totalW);
      const glideStart = Math.max(v0Reach, vCursor + segDur * 0.34);
      const glideEnd = Math.min(t + dur - codaDur, vCursor + segDur + 0.024);
      if (glideEnd > glideStart + 0.006) {
        const curG = calcFormantGains(curV, false);
        const nxtG = calcFormantGains(nxtV, false);
        trBus.f1.frequency.setValueAtTime(effV1(curV.f1), glideStart);
        trBus.f2.frequency.setValueAtTime(scaleF(curV.f2, 420), glideStart);
        trBus.f3.frequency.setValueAtTime(scaleF(curV.f3, 1200), glideStart);
        trBus.f1.frequency.linearRampToValueAtTime(effV1(nxtV.f1), glideEnd);
        trBus.f2.frequency.linearRampToValueAtTime(scaleF(nxtV.f2, 420), glideEnd);
        trBus.f3.frequency.linearRampToValueAtTime(scaleF(nxtV.f3, 1200), glideEnd);
        trBus.g1.gain.setValueAtTime(curG.g1, glideStart);
        trBus.g2.gain.setValueAtTime(curG.g2, glideStart);
        trBus.g3.gain.setValueAtTime(curG.g3, glideStart);
        trBus.g1.gain.linearRampToValueAtTime(nxtG.g1, glideEnd);
        trBus.g2.gain.linearRampToValueAtTime(nxtG.g2, glideEnd);
        trBus.g3.gain.linearRampToValueAtTime(nxtG.g3, glideEnd);
        if (Boolean(curV.nasal) !== Boolean(nxtV.nasal)) {
          trBus.gNasal.gain.linearRampToValueAtTime(nxtG.gNasal, glideEnd);
          trBus.fNasalZero.gain.linearRampToValueAtTime(
            nasalZeroDb(Boolean(nxtV.nasal), false),
            glideEnd
          );
        }
      }
      vCursor += segDur;
    }
  }

  if (syl.codas.length > 0 && articScale > 0.04) {
    const lastCoda = syl.codas[syl.codas.length - 1];
    const firstCoda = syl.codas[0];
    const targetCodaFormant = firstCoda.cls === 'nasal' ? firstCoda : lastCoda;
    const codaStart = Math.max(v0Reach + 0.014, t + dur - codaDur);
    const codaEnd = Math.min(end - 0.04, t + dur + 0.005);
    if (codaEnd > codaStart + 0.008) {
      const codaCoart = coartCons(targetCodaFormant, vLast);
      trBus.f1.frequency.setValueAtTime(effV1(vLast.f1), codaStart);
      trBus.f2.frequency.setValueAtTime(scaleF(vLast.f2, 420), codaStart);
      trBus.f3.frequency.setValueAtTime(scaleF(vLast.f3, 1200), codaStart);
      trBus.f1.frequency.linearRampToValueAtTime(scaleF(targetCodaFormant.f1Locus), codaEnd);
      trBus.f2.frequency.linearRampToValueAtTime(scaleF(codaCoart.f2, 420), codaEnd);
      trBus.f3.frequency.linearRampToValueAtTime(scaleF(targetCodaFormant.f3Locus, 1200), codaEnd);
      if (targetCodaFormant.cls === 'nasal') {
        const nasG = calcFormantGains(vLast, true, targetCodaFormant.sym);
        trBus.fNasalZero.frequency.setValueAtTime(
          scaleF(nasalZeroHzFor(targetCodaFormant.sym), 550),
          codaStart
        );
        trBus.g1.gain.linearRampToValueAtTime(nasG.g1, codaEnd);
        trBus.g2.gain.linearRampToValueAtTime(nasG.g2, codaEnd);
        trBus.g3.gain.linearRampToValueAtTime(nasG.g3, codaEnd);
        trBus.gNasal.gain.linearRampToValueAtTime(nasG.gNasal, codaEnd);
        trBus.fNasalZero.gain.linearRampToValueAtTime(nasalZeroDb(true, true), codaEnd);
      }
    }
  }

  // Coda burst / frication synthesis
  const codaFirst = syl.codas.length > 0 ? syl.codas[0] : null;
  const codaStop = syl.codas.find((cc) => cc.cls === 'stop' || cc.cls === 'affricate') ?? null;
  const codaStopIdx = codaStop ? syl.codas.indexOf(codaStop) : -1;
  const codaHasStopClosure = Boolean(codaStop);
  const codaPrefixDelay = codaStopIdx > 0 ? Math.min(0.028, codaDur * 0.34) : 0;
  if (syl.codas.length > 0 && articScale > 0.04 && consGain > 0.02) {
    const codaStart = Math.max(v0Reach + 0.014, t + dur - codaDur);
    const codaClosureGap = codaHasStopClosure
      ? Math.min(codaDur * 0.45, (codaStop!.voiced ? 0.016 : 0.026) * artSpeed)
      : Math.min(0.014, codaDur * 0.22);
    let ccT = codaStart + codaPrefixDelay + codaClosureGap;
    for (const cc of syl.codas) {
      if (cc.noiseGain > 0 && cc.noiseDur > 0) {
        const isFric = cc.cls === 'fricative' || cc.cls === 'affricate';
        const codaCoart = coartCons(cc, vLast);
        const cbDur = Math.max(
          0.008,
          Math.min(
            isFric ? 0.062 : 0.022,
            cc.noiseDur * (isFric ? 1.05 : 1.0) * artSpeed
          )
        );
        const cbRel = Math.min(0.018, cbDur * 0.32 + 0.005);
        const cbHz = host.safeFreq(
          Math.min(8200, Math.max(240, codaCoart.burstHz * (0.78 + 0.22 * formantScale)))
        );
        const bwComp = Math.sqrt(Math.max(1, cc.noiseQ) * 1.35);
        const cbGain = gv * cc.noiseGain * 2.4 * bwComp * (0.5 + 0.45 * articScale) * consGain;
        const safeCcT = Math.min(ccT, end - cbDur - cbRel - 0.035);
        host.nz(safeCcT, cbDur, 'bandpass', cbHz, cbGain, burstBus, cbRel, cc.noiseQ);
        if (cc.cls === 'stop' || cc.cls === 'affricate') {
          host.nz(
            safeCcT,
            0.005,
            'bandpass',
            host.safeFreq(Math.min(6400, Math.max(480, cbHz * (cc.cls === 'stop' ? 1.15 : 1.02)))),
            cbGain * (cc.cls === 'stop' ? 0.88 : 0.68),
            burstBus,
            0.004,
            0.85
          );
        }
        ccT += cbDur * 0.68;
      }
    }
  }

  // 4. Glottal excitation + crisp /r/ alveolar tap(s) + nasal murmur + liquid leveling + coda closure/devoicing
  const hasTrill = syl.onsets.some((co) => co.trill) && articScale > 0.15;
  const isLiquidOnly = isSonorantOnset && lastOnset?.cls === 'liquid' && !hasTrill;
  const codaIsVoicelessFric = Boolean(
    codaFirst && codaFirst.cls === 'fricative' && !codaFirst.voiced
  );
  if (hasTrill && consGain > 0.05) {
    const nTaps = dur < 0.24 ? 1 : 2;
    for (let ti = 0; ti < nTaps; ti++) {
      const tapT = envStart + ti * 0.029 + 0.011;
      host.nz(
        tapT,
        0.008,
        'bandpass',
        host.safeFreq(1850 * (0.85 + 0.15 * formantScale)),
        gv * 0.16 * consGain,
        burstBus,
        0.006,
        1.6
      );
    }
  }
  if (hasTrill) {
    const nTaps = dur < 0.24 ? 1 : 2;
    let trT = envStart;
    trBus.src.gain.setValueAtTime(0.14, trT);
    for (let ti = 0; ti < nTaps; ti++) {
      trBus.src.gain.linearRampToValueAtTime(1.0, trT + 0.013);
      if (ti < nTaps - 1) {
        trBus.src.gain.linearRampToValueAtTime(0.16, trT + 0.024);
        trT += 0.029;
      }
    }
  } else if (isNasalOnset && holdStart > envStart + 0.006) {
    trBus.src.gain.setValueAtTime(0.76, envStart);
    trBus.src.gain.setValueAtTime(0.78, holdStart);
    trBus.src.gain.linearRampToValueAtTime(1.0, v0Reach);
  } else if (hasVoicedFricOnset && holdStart > envStart + 0.006) {
    trBus.src.gain.setValueAtTime(0.48, envStart);
    trBus.src.gain.setValueAtTime(0.54, holdStart);
    trBus.src.gain.linearRampToValueAtTime(1.0, v0Reach);
  } else if (isLiquidOnly) {
    trBus.src.gain.setValueAtTime(0.76, envStart);
    trBus.src.gain.linearRampToValueAtTime(1.0, v0Reach);
  } else {
    trBus.src.gain.value = 1;
  }
  if (codaHasStopClosure && articScale > 0.1) {
    const codaCloseAt = Math.max(v0Reach + 0.014, t + dur - codaDur + codaPrefixDelay);
    const closEnd = Math.min(end - 0.035, codaCloseAt + 0.012);
    trBus.src.gain.setValueAtTime(1.0, codaCloseAt);
    trBus.src.gain.linearRampToValueAtTime(codaStop!.voiced ? 0.14 : 0.002, closEnd);
  } else if (codaIsVoicelessFric && articScale > 0.1) {
    const codaStart = Math.max(v0Reach + 0.014, t + dur - codaDur);
    const devStart = codaStart + 0.008;
    const devEnd = Math.min(end - 0.035, codaStart + codaDur * 0.62);
    if (devEnd > devStart + 0.006) {
      trBus.src.gain.setValueAtTime(1.0, devStart);
      trBus.src.gain.linearRampToValueAtTime(0.05, devEnd);
    }
  }

  const routeToTracts = (node: AudioNode) => {
    node.connect(trBus.src);
  };

  const detuneParams: AudioParam[] = [];
  const detuneBases: { param: AudioParam; base: number }[] = [];
  const voiceGainScale = voicedMix / Math.pow(detunes.length, 0.36);

  for (const f of freqs) {
    for (let ui = 0; ui < detunes.length; ui++) {
      const d = detunes[ui] + humanCents;

      if (isRobot) {
        const p1 = host.waveOsc('pulse25', f, t, end, d);
        const p2 = host.waveOsc('squareBL', f, t, end, d + 0.4);
        const p1G = ctx.createGain();
        const p2G = ctx.createGain();
        p1G.gain.value = 1.68 * voiceGainScale;
        p2G.gain.value = 0.74 * voiceGainScale;
        p1.connect(p1G);
        p2.connect(p2G);
        routeToTracts(p1G);
        routeToTracts(p2G);
        host.trackAux(p1G);
        host.trackAux(p2G);
        detuneParams.push(p1.detune, p2.detune);
        detuneBases.push({ param: p1.detune, base: d }, { param: p2.detune, base: d + 0.4 });
      } else {
        const tIdx = Math.max(0, Math.min(10, Math.round(tenseAmt * 10)));
        const glotScale = (host.vocalWaveScale[tIdx] ?? 1) * voiceGainScale;
        const oGlot = host.waveOsc(`vocal_t${tIdx}`, f, t, end, d);
        if (Math.abs(glotScale - 1) > 1e-4) {
          const gGlot = ctx.createGain();
          gGlot.gain.value = glotScale;
          oGlot.connect(gGlot);
          routeToTracts(gGlot);
          host.trackAux(gGlot);
        } else {
          routeToTracts(oGlot);
        }
        if (!art?.legato && !art?.slideSemis && !art?.slidePath && Math.abs(vcfg.scoop) >= 0.5) {
          const scoopDur = Math.max(0.005, Math.min(dur * 0.45, vcfg.scoopTime));
          const scoopEnd = Math.min(end - 0.04, envStart + scoopDur);
          oGlot.detune.setValueAtTime(d + vcfg.scoop, t);
          oGlot.detune.linearRampToValueAtTime(d, scoopEnd);
        }
        detuneParams.push(oGlot.detune);
        detuneBases.push({ param: oGlot.detune, base: d });
      }
    }

    if (growlAmt > 0.02 && !isRobot && f > 72) {
      const subOsc = host.osc('sawtooth', f * 0.5, t, end, humanCents);
      const subWs = ctx.createWaveShaper();
      subWs.oversample = 'none';
      subWs.curve = host.getCurve(0.42 + growlAmt * 0.45);
      const subG = ctx.createGain();
      subG.gain.value = growlAmt * 0.34 * voicedMix;
      subOsc.connect(subWs);
      subWs.connect(subG);
      routeToTracts(subG);
      host.trackAux(subWs);
      host.trackAux(subG);
      detuneParams.push(subOsc.detune);
      detuneBases.push({ param: subOsc.detune, base: humanCents });
    }
  }

  if (art && (art.slideSemis || art.bendSemis || art.slidePath) && detuneBases.length > 0) {
    host.applyArticulation(detuneBases, t, dur, end, art);
  }
  if (vibLevel > 0.01 && detuneParams.length > 0 && !isRobot) {
    host.attachVibrato(
      detuneParams,
      envStart,
      end,
      vibLevel,
      Math.min(vcfg.vibDelay, Math.max(0.02, dur * 0.42)),
      vcfg.vibRate
    );
  }

  if (breathAmt > 0.015) {
    const bSrc = ctx.createBufferSource();
    bSrc.buffer = host.noiseBuf;
    bSrc.loop = true;
    bSrc.start(t);
    bSrc.stop(end);
    host.trackSrc(bSrc, end);
    const bHp = host.fil('highpass', voicedMix < 0.25 ? 280 : 850, undefined, 0.7);
    const bG = ctx.createGain();
    bG.gain.value = breathAmt * (voicedMix < 0.25 ? 1.15 : 0.24);
    bSrc.connect(bHp);
    bHp.connect(bG);
    bG.connect(trBus.src);
    host.trackAux(bHp);
    host.trackAux(bG);
  }

  const atk = art?.legato
    ? 0.012
    : hasStopOrAffricateOnset
    ? Math.min(0.007, Math.max(0.004, vcfg.attack * 0.45))
    : Math.min(Math.max(0.006, dur * 0.36), Math.max(0.005, vcfg.attack));
  const rel = Math.min(
    Math.max(0.04, tailSec - 0.04),
    Math.max(0.024, vcfg.release, dur * 0.12)
  );
  const hold = Math.max(0.01, t + dur - envStart - atk * 0.5);
  const highPitchComp = 1 / (1 + Math.max(0, rootFreq - 240) / 850);
  const pk = (gv * 2.25 * highPitchComp) / Math.sqrt(freqs.length);
  host.env(trBus.out, envStart, atk, pk, hold, rel);
}
