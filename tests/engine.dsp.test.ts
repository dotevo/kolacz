import { evaluateCode } from '../src/engine/dsl';
import { AudioEngine } from '../src/engine/audio';
import { PRESETS } from '../src/engine/presets';
import { getAmpCurve, getCabinetIR, getPluckedStringBuffer } from '../src/engine/guitarSynth';
import {
  SR,
  SimAudioContext,
  SimConvolver,
  SimNode,
  analyzePCM,
  fftRadix2,
  renderCode,
  spectralMetrics,
} from './simAudio';

const failures: string[] = [];
function assertCheck(cond: boolean, msg: string) {
  if (!cond) failures.push(msg);
}

console.log('=== 1. AMP CURVE GAIN AUDIT ===');
for (const amp of ['5150', 'recto', 'jcm800', 'crunch', 'clean', 'acoustic', 'fuzz']) {
  for (const drv of [0.3, 0.78, 0.95]) {
    const c = getAmpCurve(amp, drv);
    const mid = Math.floor(c.length / 2);
    const dx = 2 / (c.length - 1);
    const slope0 = (c[mid + 1] - c[mid - 1]) / (2 * dx);
    const yn05 = c[mid - Math.round(0.05 / dx)];
    const yp05 = c[mid + Math.round(0.05 / dx)];
    assertCheck(Number.isFinite(slope0) && slope0 >= 0 && slope0 < 50, `amp ${amp} drv=${drv} invalid slope0=${slope0}`);
    assertCheck(Math.abs(c[mid]) < 0.02, `amp ${amp} drv=${drv} DC offset at 0=${c[mid]}`);
    console.log(`AMP ${amp.padEnd(8)} drv=${drv.toFixed(2)} | slope@0=${slope0.toFixed(1).padStart(5)}x | y(-0.05)=${yn05.toFixed(3)} y(+0.05)=${yp05.toFixed(3)}`);
  }
}

console.log('\n=== 2. STRING BUFFER TAIL NOISE AUDIT ===');
const tmpCtx = new SimAudioContext() as unknown as AudioContext;
for (const [pm, ac] of [[0, false], [0.85, false], [0, true]] as const) {
  const buf = getPluckedStringBuffer(tmpCtx, 110, pm, 'bridge', ac, 0);
  const d = buf.getChannelData(0);
  const midStart = Math.floor(d.length * 0.45);
  const midEnd = Math.floor(d.length * 0.85);
  let rmsSq = 0, diffSq = 0;
  for (let i = midStart; i < midEnd; i++) {
    assertCheck(Number.isFinite(d[i]), `string buf NaN at ${i}`);
    rmsSq += d[i] * d[i];
    const df = d[i] - d[i - 1];
    diffSq += df * df;
  }
  const n = midEnd - midStart;
  const rms = Math.sqrt(rmsSq / n);
  const tailDb = 20 * Math.log10(Math.max(1e-6, rms));
  const hf = Math.sqrt(diffSq / n) / Math.max(1e-6, rms);
  assertCheck(Math.abs(d[d.length - 1]) < 1e-4, `string buf non-zero end=${d[d.length - 1]}`);
  console.log(`STR 110Hz pm=${pm} ac=${ac} | dur=${buf.duration.toFixed(2)}s | tailRms=${tailDb.toFixed(1)}dB | tailHf=${hf.toFixed(3)}`);
}

console.log('\n=== 3. ALL 24 INSTRUMENTS + GUITAR AMPS + FX AUDIT (0.5s note + silence tail) ===');
const instCases: Array<[string, string]> = [
  ['guitar_5150_pm', 'bpm(120)\n$T: note("a2 ~ ~ ~").i("guitar").amp("5150").cab("v30").chord("power").pm(0.85).drive(0.84).screamer(0.7).room(0.14).gain(0.85)'],
  ['guitar_recto', 'bpm(120)\n$T: note("a2 ~ ~ ~").i("guitar").amp("recto").cab("mesa").chord("power").pm(0.1).drive(0.85).screamer(0.6).room(0.24).gain(0.75)'],
  ['guitar_jcm800', 'bpm(120)\n$T: note("a2 ~ ~ ~").i("guitar").amp("jcm800").cab("green").pm(0.05).drive(0.8).room(0.24).gain(0.75)'],
  ['guitar_fuzz', 'bpm(120)\n$T: note("a2 ~ ~ ~").i("guitar").amp("fuzz").cab("green").pm(0.1).drive(0.8).room(0.2).gain(0.7)'],
  ['guitar_wah_phs', 'bpm(120)\n$T: note("a2 ~ ~ ~").i("guitar").amp("recto").wah(1.8).phaser(0.6).chorus(0.4).drive(0.8).room(0.2).gain(0.7)'],
  ['guitar_clean', 'bpm(120)\n$T: note("a3 ~ ~ ~").i("guitar").amp("clean").cab("combo").chorus(0.5).room(0.3).gain(0.7)'],
  ['guitar_acoustic', 'bpm(120)\n$T: note("a3 ~ ~ ~").i("guitar").amp("acoustic").cab("acoustic").room(0.3).gain(0.7)'],
  ['trem', 'bpm(140)\n$T: note("a3 ~ ~ ~").i("trem").amp("recto").cab("mesa").drive(0.8).room(0.3).gain(0.6)'],
  ['bass', 'bpm(120)\n$T: note("a1 ~ ~ ~").i("bass").lpf(760).gain(0.8)'],
  ['808', 'bpm(120)\n$T: note("a1 ~ ~ ~").i("808").drive(0.22).gain(0.8)'],
  ['sub', 'bpm(120)\n$T: note("a1 ~ ~ ~").i("sub").gain(0.8)'],
  ['wob', 'bpm(120)\n$T: note("a1 ~ ~ ~").i("wob").wob(2).lpf(520).gain(0.7)'],
  ['piano', 'bpm(120)\n$T: note("a3 ~ ~ ~").i("piano").room(0.4).gain(0.6)'],
  ['epiano', 'bpm(120)\n$T: note("a3 ~ ~ ~").i("epiano").room(0.4).gain(0.6)'],
  ['organ', 'bpm(120)\n$T: note("a3 ~ ~ ~").i("organ").drive(0.3).room(0.3).gain(0.5)'],
  ['harp', 'bpm(120)\n$T: note("a3 ~ ~ ~").i("harp").room(0.45).gain(0.55)'],
  ['koto', 'bpm(120)\n$T: note("a3 ~ ~ ~").i("koto").room(0.35).gain(0.55)'],
  ['violin', 'bpm(120)\n$T: note("a4 ~ ~ ~").i("violin").vib(0.35).room(0.4).gain(0.5)'],
  ['cello', 'bpm(120)\n$T: note("a2 ~ ~ ~").i("cello").room(0.4).gain(0.5)'],
  ['strings', 'bpm(120)\n$T: note("a3 ~ ~ ~").i("strings").room(0.5).gain(0.45)'],
  ['brass', 'bpm(120)\n$T: note("a2 ~ ~ ~").i("brass").chord("oct").room(0.4).gain(0.5)'],
  ['sax', 'bpm(120)\n$T: note("a3 ~ ~ ~").i("sax").vib(0.35).room(0.4).gain(0.55)'],
  ['flute', 'bpm(120)\n$T: note("a4 ~ ~ ~").i("flute").room(0.4).gain(0.5)'],
  ['bell', 'bpm(120)\n$T: note("a4 ~ ~ ~").i("bell").room(0.4).gain(0.4)'],
  ['choir', 'bpm(120)\n$T: note("a3 ~ ~ ~").i("choir").room(0.5).gain(0.45)'],
  ['vocal_a', 'bpm(120)\n$T: note("a3 ~ ~ ~").i("vocal").voice("tenor").ipa("a").room(0.3).gain(0.75)'],
  ['vocal_ipa', 'bpm(120)\n$T: deg("0{ʂa} 2{tʂɛ} 4{vlas} 5{maɪ}").scale("a:minor:3").i("vocal").voice("soprano").room(0.25).gain(0.75)'],
  ['vocal_whisper', 'bpm(120)\n$T: note("a3{ʃɪ} ~ ~ ~").i("vocal").voice("whisper").room(0.25).gain(1.6)'],
  ['vocal_robot', 'bpm(120)\n$T: note("a2{ro} ~ ~ ~").i("vocal").voice("robot").room(0.2).gain(0.7)'],
  ['vocal_mezzo', 'bpm(120)\n$T: note("a3{ma} ~ ~ ~").i("vocal").voice(MEZZO, { warmth: 0.45, ring: 0.6, vib: 0.4, vibRate: 5.8, humanize: 0.35 }).room(0.25).gain(0.75)'],
  ['vocal_choir_wide', 'bpm(120)\n$T: note("a3{a} ~ ~ ~").i("vocal").voice(CHOIR, { unison: 4, detune: 9, width: 0.9, attack: 0.04, release: 0.25 }).room(0.3).gain(0.75)'],
  ['vocal_sonorants', 'bpm(120)\n$T: deg("0{mla} 2{nɔ} 4{rɛ} 5{ɲa}").scale("a:minor:3").i("vocal").voice(TENOR).room(0.25).gain(0.75)'],
  ['saw', 'bpm(120)\n$T: note("a3 ~ ~ ~").i("saw").chord("oct").room(0.4).gain(0.4)'],
  ['pluck', 'bpm(120)\n$T: note("a3 ~ ~ ~").i("pluck").room(0.3).gain(0.5)'],
  ['pad', 'bpm(120)\n$T: note("a3 ~ ~ ~").i("pad").room(0.5).gain(0.45)'],
  ['acid', 'bpm(120)\n$T: note("a1 ~ ~ ~").i("acid").lpf(800).lpq(10).drive(0.6).room(0.25).gain(0.5)'],
  ['8bit', 'bpm(120)\n$T: note("a3 ~ ~ ~").i("8bit").room(0.25).gain(0.45)'],
];

for (const [name, code] of instCases) {
  const r = renderCode(code, 1, 1.8, true);
  const body = analyzePCM(r.L, r.R, 0.02, 0.55);
  const gap = analyzePCM(r.L, r.R, 0.6, 1.75);
  const sp = spectralMetrics(r.L, r.R, 0.12);
  assertCheck(r.badBiquads === 0, `${name}: badBiquads=${r.badBiquads} (min=${r.minBiquadF.toFixed(1)}Hz)`);
  assertCheck(r.earlyCutMax === 0, `${name}: earlyCutMax=${(r.earlyCutMax * 1000).toFixed(0)}ms`);
  assertCheck(r.truncatedNoiseCount === 0, `${name}: truncatedNoiseCount=${r.truncatedNoiseCount}`);
  assertCheck(!r.firstNanNode && body.nans === 0, `${name}: NaNs detected (${r.firstNanNode})`);
  assertCheck(body.clips === 0, `${name}: clips=${body.clips}`);
  assertCheck(body.jumps === 0 && gap.jumps === 0, `${name}: sample jumps body=${body.jumps} gap=${gap.jumps}`);
  assertCheck(body.db > -30, `${name}: too quiet rms=${body.db.toFixed(1)}dB`);
  assertCheck(sp.hiPct < 6, `${name}: excessive >5kHz hiss (${sp.hiPct.toFixed(1)}%)`);
  if (name === 'trem') {
    assertCheck(sp.peakHz >= 180 && sp.peakHz <= 460, `trem: unexpected f0=${sp.peakHz.toFixed(0)}Hz (expected ~220Hz/440Hz)`);
  }
  if (name === 'acid') {
    assertCheck(sp.peakHz <= 350, `acid: bass fundamental missing (f0=${sp.peakHz.toFixed(0)}Hz)`);
  }
  const flags = [
    r.badBiquads > 0 ? `BAD_BIQUAD(${r.minBiquadF.toFixed(0)}Hz)` : '',
    r.earlyCutMax > 0 ? `CUT(${(r.earlyCutMax * 1000).toFixed(0)}ms)` : '',
    r.truncatedNoiseCount > 0 ? `NZ_TRUNC(${r.truncatedNoiseCount})` : '',
    body.clips > 0 ? `CLIP(${body.clips})` : '',
    body.jumps > 0 ? `JUMPS(${body.jumps})` : '',
    gap.jumps > 0 ? `GAP_JUMPS(${gap.jumps})` : '',
    r.firstNanNode ? `NAN_NODE(${r.firstNanNode})` : '',
    body.nans > 0 ? `NAN(${body.nans})` : '',
  ].filter(Boolean).join(' ');
  console.log(
    `${name.padEnd(16)} | pk=${body.peak.toFixed(2)} rms=${body.db.toFixed(1).padStart(5)}dB | f0=${sp.peakHz.toFixed(0).padStart(4)}Hz flat=${sp.flatness.toFixed(4)} >5k=${sp.hiPct.toFixed(1).padStart(4)}% | gap=${gap.db.toFixed(1).padStart(5)}dB | ${flags || 'OK'}`
  );
}

console.log('\n=== 4. ALL 17 DRUMS AUDIT ===');
for (const d of ['bd', 'bk', 'sd', 'rim', 'sh', 'cb', 'hh', 'oh', 'rd', 'ch', 'cp', 'cr', 'im', 'rs', 't1', 't2', 't3']) {
  const r = renderCode(`bpm(120)\n$D: s("${d} ~ ~ ~").gain(0.9)`, 1, 1.8, true);
  const st = analyzePCM(r.L, r.R, 0.01, 1.75);
  const sp = spectralMetrics(r.L, r.R, 0.03);
  assertCheck(r.badBiquads === 0, `drum:${d} badBiquads=${r.badBiquads}`);
  assertCheck(r.earlyCutMax === 0, `drum:${d} earlyCut=${(r.earlyCutMax * 1000).toFixed(0)}ms`);
  assertCheck(r.truncatedNoiseCount === 0, `drum:${d} truncatedNoise=${r.truncatedNoiseCount}`);
  assertCheck(!r.firstNanNode && st.nans === 0, `drum:${d} NaNs (${r.firstNanNode})`);
  assertCheck(st.clips === 0, `drum:${d} clips=${st.clips}`);
  assertCheck(st.jumps === 0, `drum:${d} jumps=${st.jumps}`);
  if (['hh', 'oh', 'cr', 'ch', 'rd'].includes(d)) {
    assertCheck(sp.flatness < 0.30, `drum:${d} noisy white-noise spectrum flatness=${sp.flatness.toFixed(4)}`);
    assertCheck(st.peak > 0.05, `drum:${d} cymbal too quiet pk=${st.peak.toFixed(3)}`);
  }
  const flags = [
    r.earlyCutMax > 0 ? `CUT(${(r.earlyCutMax * 1000).toFixed(0)}ms)` : '',
    r.truncatedNoiseCount > 0 ? `NZ_TRUNC(${r.truncatedNoiseCount})` : '',
    st.jumps > 0 ? `JUMPS(${st.jumps})` : '',
    st.clips > 0 ? `CLIP(${st.clips})` : '',
  ].filter(Boolean).join(' ');
  console.log(`drum:${d.padEnd(4)} | pk=${st.peak.toFixed(2)} rms=${st.db.toFixed(1).padStart(5)}dB | flat=${sp.flatness.toFixed(4)} >5k=${sp.hiPct.toFixed(1).padStart(4)}% | ${flags || 'OK'}`);
}

console.log('\n=== 5. ALL PRESETS + CRITICAL SECTIONS AUDIT ===');
const presetChecks: Array<[string, number, string]> = [
  ['guitar_strumming', 1, 'p1_down_vs_up_D'],
  ['guitar_strumming', 5, 'p1_down_vs_up_alt'],
  ['guitar_strumming', 9, 'p2_island_campfire'],
  ['guitar_strumming', 17, 'p3_folk_ballad'],
  ['guitar_strumming', 25, 'p4_reggae_skank'],
  ['guitar_strumming', 33, 'p5_funk_16th'],
  ['guitar_strumming', 41, 'p6_country_train'],
  ['guitar_strumming', 49, 'p7_spanish_rumba'],
  ['guitar_strumming', 57, 'p8_punk_drive'],
  ['guitar_strumming', 65, 'p9_metal_gallop'],
  ['14_modulacja_tonacji_i_arrange', 5, 'lead_poly_enters'],
  ['s01_trance_dawn', 9, 'trance_drop'],
  ['s02_djent_riff', 5, 'djent_groove_lead'],
  ['s02_djent_riff', 9, 'djent_breakdown'],
  ['s04_dnb_rush', 5, 'dnb_drop'],
  ['s06_8bit_adventure', 9, 'chip_boss_mod'],
  ['s07_acid_techno', 9, 'acid_peak'],
  ['s08_cinematic_rise', 5, 'cinematic_hero'],
  ['s10_blues_rock', 5, 'blues_lead'],
  ['song_trancecore_anthem', 17, 'anthem_drop'],
  ['song_trancecore_anthem', 41, 'anthem_drop2_gtr'],
  ['song_epic_ballad', 37, 'ballad_solo'],
  ['song_epic_ballad', 45, 'ballad_finale'],
];
for (const p of PRESETS) {
  if (p.id === 'empty') continue;
  presetChecks.push([p.id, 1, 'bar1']);
}
for (const [id, bar, label] of presetChecks) {
  const preset = PRESETS.find((p) => p.id === id)!;
  const r = renderCode(preset.code, bar, 1.1, true);
  const st = analyzePCM(r.L, r.R, 0.02, 1.08);
  assertCheck(r.badBiquads === 0, `${id}:${label} badBiquads=${r.badBiquads}`);
  assertCheck(r.earlyCutMax === 0, `${id}:${label} earlyCut=${(r.earlyCutMax * 1000).toFixed(0)}ms`);
  assertCheck(r.truncatedNoiseCount === 0, `${id}:${label} truncatedNoise=${r.truncatedNoiseCount}`);
  assertCheck(!r.firstNanNode && st.nans === 0, `${id}:${label} NaNs (${r.firstNanNode})`);
  assertCheck(st.clips === 0, `${id}:${label} clips=${st.clips}`);
  assertCheck(st.jumps === 0, `${id}:${label} jumps=${st.jumps}`);
  const flags = [
    r.badBiquads > 0 ? `BAD_BIQUAD(${r.minBiquadF.toFixed(0)}Hz)` : '',
    r.earlyCutMax > 0 ? `CUT(${(r.earlyCutMax * 1000).toFixed(0)}ms)` : '',
    r.truncatedNoiseCount > 0 ? `NZ_TRUNC(${r.truncatedNoiseCount})` : '',
    r.firstNanNode ? `NAN_NODE(${r.firstNanNode})` : '',
    st.clips > 0 ? `CLIP(${st.clips})` : '',
    st.jumps > 0 ? `JUMPS(${st.jumps})` : '',
  ].filter(Boolean).join(' ');
  console.log(`${(id + ':' + label).padEnd(32)} | nodes=${String(r.maxNodes).padStart(4)} | pk=${st.peak.toFixed(2)} rms=${st.db.toFixed(1)}dB hf=${st.hfRatio.toFixed(2)} | ${flags || 'OK'}`);
}

console.log('\n=== 6. LIVE GRAPH PRUNING & 5s LOOKAHEAD STABILITY TEST ===');
{
  const preset = PRESETS.find((p) => p.id === 'song_trancecore_anthem')!;
  const ev = evaluateCode(preset.code);
  const eng = new AudioEngine();
  eng.setProviders(() => ev.tracks, () => ev.mod);
  eng.initAudio();
  const ctx = eng.ctx as unknown as SimAudioContext;
  eng.bpm = ev.bpm ?? 138;
  eng.lookaheadSec = 5;
  eng.playing = true;
  eng.anchorC = 24;
  eng.anchorT = 0.02;
  eng.schedTo = 24;
  let peakLiveNodes = 0;
  for (let i = 0; i < 40; i++) {
    ctx.currentTime = i * 0.25;
    (eng as any).tick();
    const activeNodes = ctx.topoOrder().length;
    if (activeNodes > peakLiveNodes) peakLiveNodes = activeNodes;
  }
  const endLiveNodes = ctx.topoOrder().length;
  const remainingHandles = (eng as any).scheduledNotes.length;
  console.log(`10s dense tick() | peakLiveNodes=${peakLiveNodes} | endLiveNodes=${endLiveNodes} | activeHandles=${remainingHandles}`);
  assertCheck(endLiveNodes < peakLiveNodes + 80, `graph leak: endLiveNodes=${endLiveNodes}`);
  assertCheck(remainingHandles < 600, `handle leak: remainingHandles=${remainingHandles}`);
}

console.log('\n=== 7. REAL 2.35s HALL REVERB & SUSTAINED HEADROOM AUDIT ===');
{
  const r = renderCode('bpm(120)\n$G: note("a3 ~ ~ ~").i("guitar").amp("clean").cab("combo").room(0.45).gain(0.7)', 1, 2.6, false);
  const body = analyzePCM(r.L, r.R, 0.02, 0.55);
  const tail = analyzePCM(r.L, r.R, 1.8, 2.55);
  console.log(`2.35s Hall Reverb | body=${body.db.toFixed(1)}dB | tail=${tail.db.toFixed(1)}dB | clips=${body.clips + tail.clips} jumps=${body.jumps + tail.jumps} nans=${body.nans + tail.nans}`);
  assertCheck(!r.firstNanNode && body.nans === 0 && tail.nans === 0, 'Hall reverb produced NaN');
  assertCheck(body.clips === 0 && tail.clips === 0, 'Hall reverb clipped');
  assertCheck(body.jumps === 0 && tail.jumps === 0, 'Hall reverb produced sample jump');

  // Verify convolver IR energy is unit-normalized (not +21dB boosted)
  const revEng = new AudioEngine();
  revEng.initAudio();
  const revHpNode = (revEng.revIn as unknown as SimNode).outputs[0].target as SimNode;
  const cvlNode = revHpNode.outputs[0].target as SimConvolver;
  const ir0 = cvlNode.buffer!.getChannelData(0);
  let irEnergy = 0;
  let irPeak = 0;
  for (let i = 0; i < ir0.length; i++) {
    irEnergy += ir0[i] * ir0[i];
    if (Math.abs(ir0[i]) > irPeak) irPeak = Math.abs(ir0[i]);
  }
  console.log(`Reverb IR energy  | sum(h^2)=${irEnergy.toFixed(3)} | peak=${irPeak.toFixed(4)}`);
  assertCheck(irEnergy >= 0.15 && irEnergy <= 0.85, `Reverb IR energy out of range: ${irEnergy.toFixed(3)}`);
  assertCheck(irPeak < 0.08, `Reverb IR contains sharp un-diffused spike: peak=${irPeak.toFixed(4)}`);

  const P = (id: string) => PRESETS.find((p) => p.id === id)!.code;
  const sustainedCases: Array<[string, string, number, number, number]> = [
    ['cinematic_mist', P('s08_cinematic_rise'), 1, 6.0, 0.72],
    ['cinematic_hero', P('s08_cinematic_rise'), 5, 4.0, 0.88],
    ['anthem_intro', P('song_trancecore_anthem'), 1, 5.0, 0.72],
    ['anthem_drop', P('song_trancecore_anthem'), 25, 4.0, 0.88],
    ['anthem_drop2', P('song_trancecore_anthem'), 41, 4.0, 0.88],
    ['ballad_chorus', P('song_epic_ballad'), 13, 4.0, 0.85],
    ['ballad_solo', P('song_epic_ballad'), 37, 4.0, 0.85],
    ['ballad_finale', P('song_epic_ballad'), 45, 4.0, 0.88],
    ['djent_groove', P('s02_djent_riff'), 5, 4.0, 0.88],
    ['blues_lead', P('s10_blues_rock'), 5, 4.0, 0.85],
    ['strum_folk_ballad', P('guitar_strumming'), 17, 4.0, 0.85],
    ['strum_funk_16th', P('guitar_strumming'), 33, 4.0, 0.85],
    ['strum_metal_gallop', P('guitar_strumming'), 65, 4.0, 0.85],
  ];
  for (const [label, code, bar, sec, maxPk] of sustainedCases) {
    const sr = renderCode(code, bar, sec, false);
    const st = analyzePCM(sr.L, sr.R, 0.02, sec - 0.02);
    console.log(`${label.padEnd(18)} (real rev ${sec}s) | pk=${st.peak.toFixed(3)} rms=${st.db.toFixed(1)}dB | clips=${st.clips} jumps=${st.jumps}`);
    assertCheck(!sr.firstNanNode && st.nans === 0, `${label} real rev NaN`);
    assertCheck(st.clips === 0 && st.jumps === 0, `${label} real rev clips=${st.clips} jumps=${st.jumps}`);
    assertCheck(st.peak < maxPk, `${label} real rev peak=${st.peak.toFixed(3)} >= ${maxPk} (overloading limiter/softClip!)`);
  }
}

console.log('\n=== 8. DOWNSTROKE (D) vs UPSTROKE (U) STRUMMING PHYSICS AUDIT ===');
{
  const downCode = `bpm(100)\n$G: deg("0D ~ ~ ~").scale("g","major",2).i("guitar").amp("acoustic").cab("acoustic").chord("guitar").spread(0.8).room(0).gain(0.75)`;
  const upCode = `bpm(100)\n$G: deg("0U ~ ~ ~").scale("g","major",2).i("guitar").amp("acoustic").cab("acoustic").chord("guitar").spread(0.8).room(0).gain(0.75)`;
  const rD = renderCode(downCode, 1, 1.0, true);
  const rU = renderCode(upCode, 1, 1.0, true);
  const stD = analyzePCM(rD.L, rD.R, 0.01, 0.95);
  const stU = analyzePCM(rU.L, rU.R, 0.01, 0.95);
  const spEarlyD = spectralMetrics(rD.L, rD.R, 0.02);
  const spEarlyU = spectralMetrics(rU.L, rU.R, 0.02);
  console.log(`Downstroke (0D) | early peakHz=${spEarlyD.peakHz.toFixed(0).padStart(4)}Hz hiPct=${spEarlyD.hiPct.toFixed(2)}% | rms=${stD.db.toFixed(1)}dB | clips=${stD.clips} jumps=${stD.jumps}`);
  console.log(`Upstroke   (0U) | early peakHz=${spEarlyU.peakHz.toFixed(0).padStart(4)}Hz hiPct=${spEarlyU.hiPct.toFixed(2)}% | rms=${stU.db.toFixed(1)}dB | clips=${stU.clips} jumps=${stU.jumps}`);
  assertCheck(stD.clips === 0 && stD.jumps === 0 && stD.nans === 0, 'Downstroke DSP defect');
  assertCheck(stU.clips === 0 && stU.jumps === 0 && stU.nans === 0, 'Upstroke DSP defect');
  assertCheck(spEarlyU.peakHz > spEarlyD.peakHz * 1.4, `Upstroke should strike higher treble strings first (early peakHz U=${spEarlyU.peakHz.toFixed(0)}Hz vs D=${spEarlyD.peakHz.toFixed(0)}Hz)`);
  assertCheck(stU.rms < stD.rms, `Upstroke should be lighter dynamically than Downstroke (${stU.rms.toFixed(4)} vs ${stD.rms.toFixed(4)})`);

  // Comma-chord stack + single-note alternate picking DSP check
  const commaCode = `bpm(112)\n$G: deg("0,4,7,9D ~ 0,4,7,9U ~ -2D -2U 2D 4U").scale("g","major",2).i("guitar").amp("clean").cab("combo").room(0.2).gain(0.7)`;
  const rc = renderCode(commaCode, 1, 2.2, true);
  const stc = analyzePCM(rc.L, rc.R, 0.01, 2.15);
  assertCheck(rc.badBiquads === 0 && rc.earlyCutMax === 0 && !rc.firstNanNode && stc.clips === 0 && stc.jumps === 0, 'Comma stack & alternate D/U picking defect');
}

console.log('\n=== 9. VOCAL FORMANT & POLISH SIBILANT INTELLIGIBILITY AUDIT ===');
{
  const bandEnergy = (L: Float32Array, R: Float32Array, startSec: number, loHz: number, hiHz: number, N = 4096) => {
    const s0 = Math.max(0, Math.min(L.length - N, Math.floor(startSec * SR)));
    const re = new Float64Array(N);
    const im = new Float64Array(N);
    for (let n = 0; n < N; n++) {
      const win = 0.5 * (1 - Math.cos((2 * Math.PI * n) / (N - 1)));
      re[n] = 0.5 * (L[s0 + n] + R[s0 + n]) * win;
    }
    fftRadix2(re, im, false);
    let e = 0;
    for (let k = 1; k < N / 2; k++) {
      const hz = (k * SR) / N;
      if (hz >= loHz && hz <= hiHz) e += re[k] * re[k] + im[k] * im[k];
    }
    return 10 * Math.log10(Math.max(1e-18, e));
  };
  const centroidHz = (L: Float32Array, R: Float32Array, startSec: number, loHz: number, hiHz: number, N = 2048) => {
    const s0 = Math.max(0, Math.min(L.length - N, Math.floor(startSec * SR)));
    const re = new Float64Array(N);
    const im = new Float64Array(N);
    for (let n = 0; n < N; n++) {
      const win = 0.5 * (1 - Math.cos((2 * Math.PI * n) / (N - 1)));
      re[n] = 0.5 * (L[s0 + n] + R[s0 + n]) * win;
    }
    fftRadix2(re, im, false);
    let wSum = 0, eSum = 0;
    for (let k = 1; k < N / 2; k++) {
      const hz = (k * SR) / N;
      if (hz >= loHz && hz <= hiHz) {
        const p = re[k] * re[k] + im[k] * im[k];
        wSum += hz * p;
        eSum += p;
      }
    }
    return eSum > 1e-15 ? wSum / eSum : 0;
  };

  // Vowel formant separation on TENOR C3 and CHILD G4
  const ra = renderCode('bpm(100)\n$V: note("c3{a} ~ ~ ~").i("vocal").voice(TENOR).room(0).gain(0.8)', 1, 0.7, true);
  const ri = renderCode('bpm(100)\n$V: note("c3{i} ~ ~ ~").i("vocal").voice(TENOR).room(0).gain(0.8)', 1, 0.7, true);
  const ru = renderCode('bpm(100)\n$V: note("c3{u} ~ ~ ~").i("vocal").voice(TENOR).room(0).gain(0.8)', 1, 0.7, true);
  const aF1 = bandEnergy(ra.L, ra.R, 0.14, 580, 960);
  const iF1 = bandEnergy(ri.L, ri.R, 0.14, 580, 960);
  const iF2 = bandEnergy(ri.L, ri.R, 0.14, 1950, 2700);
  const uF2 = bandEnergy(ru.L, ru.R, 0.14, 1950, 2700);
  const uLow = bandEnergy(ru.L, ru.R, 0.14, 220, 460);
  const aLow = bandEnergy(ra.L, ra.R, 0.14, 220, 460);
  console.log(`Vowels C3 | /a/ F1(580-960)=${aF1.toFixed(1)}dB vs /i/=${iF1.toFixed(1)}dB | /i/ F2(1950-2700)=${iF2.toFixed(1)}dB vs /u/=${uF2.toFixed(1)}dB | /u/ F1=${uLow.toFixed(1)}dB vs /a/=${aLow.toFixed(1)}dB`);
  assertCheck(aF1 > iF1 + 8, `/a/ should have strongly higher F1 than /i/ (${aF1.toFixed(1)} vs ${iF1.toFixed(1)})`);
  assertCheck(iF2 > uF2 + 12, `/i/ should have strongly higher F2 than /u/ (${iF2.toFixed(1)} vs ${uF2.toFixed(1)})`);
  assertCheck(uLow > uF2 + 8, `/u/ should be dark-rounded (low >> high: ${uLow.toFixed(1)} vs ${uF2.toFixed(1)})`);

  // Child pitch G4 (392 Hz): F1 for /a/ must stay louder than fundamental F0
  const rcG4 = renderCode('bpm(100)\n$V: note("g4{a} ~ ~ ~").i("vocal").voice(CHILD).room(0).gain(0.8)', 1, 0.7, true);
  const cG4f0 = bandEnergy(rcG4.L, rcG4.R, 0.14, 340, 440);
  const cG4f1 = bandEnergy(rcG4.L, rcG4.R, 0.14, 700, 1150);
  console.log(`Child G4 /a/ | F0(392Hz)=${cG4f0.toFixed(1)}dB | F1(700-1150)=${cG4f1.toFixed(1)}dB`);
  assertCheck(cG4f1 > cG4f0 + 4, `Child G4 /a/ F1 must dominate F0 (${cG4f1.toFixed(1)} vs ${cG4f0.toFixed(1)})`);

  // Polish sibilant spectral ordering: /s/ > /ɕ/ > /ʂ/
  const rs = renderCode('bpm(100)\n$V: note("c3{sa} ~ ~ ~").i("vocal").voice(TENOR).room(0).gain(0.8)', 1, 0.6, true);
  const rcs = renderCode('bpm(100)\n$V: note("c3{ɕa} ~ ~ ~").i("vocal").voice(TENOR).room(0).gain(0.8)', 1, 0.6, true);
  const rsz = renderCode('bpm(100)\n$V: note("c3{ʂa} ~ ~ ~").i("vocal").voice(TENOR).room(0).gain(0.8)', 1, 0.6, true);
  const cs = centroidHz(rs.L, rs.R, 0.02, 1200, 10000);
  const ccs = centroidHz(rcs.L, rcs.R, 0.02, 1200, 10000);
  const csz = centroidHz(rsz.L, rsz.R, 0.02, 1200, 10000);
  console.log(`Polish sibilants | /s/=${cs.toFixed(0)}Hz > /ɕ/=${ccs.toFixed(0)}Hz > /ʂ/=${csz.toFixed(0)}Hz`);
  assertCheck(cs > ccs + 500 && ccs > csz + 500, `Polish sibilant spectral order broken: s=${cs.toFixed(0)}, ɕ=${ccs.toFixed(0)}, ʂ=${csz.toFixed(0)}`);

  // Voiced vs voiceless fricative co-voicing (/va/ vs /fa/) and nasal place separation (/ɲa/ vs /ma/)
  const rva = renderCode('bpm(100)\n$V: note("c3{va} ~ ~ ~").i("vocal").voice(TENOR).room(0).gain(0.8)', 1, 0.5, true);
  const rfa = renderCode('bpm(100)\n$V: note("c3{fa} ~ ~ ~").i("vocal").voice(TENOR).room(0).gain(0.8)', 1, 0.5, true);
  const vaVoicing = bandEnergy(rva.L, rva.R, 0.015, 110, 320, 2048);
  const faVoicing = bandEnergy(rfa.L, rfa.R, 0.015, 110, 320, 2048);
  assertCheck(vaVoicing > faVoicing + 12, `/v/ must carry strong co-voicing vs unvoiced /f/ (${vaVoicing.toFixed(1)} vs ${faVoicing.toFixed(1)})`);

  const rma = renderCode('bpm(100)\n$V: note("c3{ma} ~ ~ ~").i("vocal").voice(TENOR).room(0).gain(0.8)', 1, 0.5, true);
  const rnya = renderCode('bpm(100)\n$V: note("c3{ɲa} ~ ~ ~").i("vocal").voice(TENOR).room(0).gain(0.8)', 1, 0.5, true);
  const maF2 = bandEnergy(rma.L, rma.R, 0.018, 1200, 2600, 2048);
  const nyaF2 = bandEnergy(rnya.L, rnya.R, 0.018, 1200, 2600, 2048);
  assertCheck(nyaF2 > maF2 + 5, `Palatal /ɲ/ murmur must carry stronger F2 than bilabial /m/ (${nyaF2.toFixed(1)} vs ${maF2.toFixed(1)})`);

  // Polish nasal vowel /ɛ̃/ keeps vowel F1+F2 prominent over sub-320Hz nasal boom
  const ren = renderCode('bpm(100)\n$V: note("c3{ɛ̃} ~ ~ ~").i("vocal").voice(TENOR).room(0).gain(0.8)', 1, 0.5, true);
  const enOral = bandEnergy(ren.L, ren.R, 0.22, 480, 2200, 4096);
  const enSub = bandEnergy(ren.L, ren.R, 0.22, 180, 320, 4096);
  assertCheck(enOral > enSub + 3, `Polish /ɛ̃/ F1/F2 must dominate sub-nasal boom (${enOral.toFixed(1)} vs ${enSub.toFixed(1)})`);
}

console.log('\n=== 10. POWER CHORD AMP CURVE & HEADROOM AUDIT ===');
{
  for (const amp of ['5150', 'recto', 'fuzz', 'clean']) {
    const c = getAmpCurve(amp, 0.8);
    assertCheck(c.length >= 8193, `amp ${amp} curve LUT resolution too low (${c.length})`);
    const mid = Math.floor(c.length / 2);
    const span = Math.floor(c.length * 0.03);
    const dx = 2 / (c.length - 1);
    let maxStepD2 = 0;
    let prevD2 = (c[mid - span + 1] - 2 * c[mid - span] + c[mid - span - 1]) / (dx * dx);
    for (let i = mid - span + 1; i <= mid + span; i++) {
      const d2 = (c[i + 1] - 2 * c[i] + c[i - 1]) / (dx * dx);
      const step = Math.abs(d2 - prevD2);
      if (step > maxStepD2) maxStepD2 = step;
      prevD2 = d2;
    }
    assertCheck(maxStepD2 < 250, `amp ${amp} has zero-crossing crossover kink (maxΔf''=${maxStepD2.toFixed(1)})`);
  }
  const pcCases: Array<[string, string, number?, number?]> = [
    ['pc_5150_8th', 'bpm(120)\n$G: note("e2*4").i("guitar").amp("5150").cab("v30").chord("power").drive(0.82).gain(0.8)', 1, 1.5],
    ['pc_clean_held', 'bpm(120)\n$G: note("e2").i("guitar").amp("clean").cab("combo").chord("power").gain(0.8)', 1, 1.5],
    ['pc_acoustic', 'bpm(120)\n$G: note("e2").i("guitar").amp("acoustic").cab("acoustic").chord("power").gain(0.8)', 1, 1.5],
    ['pc_trem_8th', 'bpm(120)\n$G: note("e2*4").i("trem").amp("recto").cab("mesa").chord("power").gain(0.75)', 1, 1.5],
    ['ex04_bar4_to_5', PRESETS.find((p) => p.id === '04_gitara_artykulacje')!.code, 4, 4.0],
    ['ex04_bar5_riff', PRESETS.find((p) => p.id === '04_gitara_artykulacje')!.code, 5, 4.0],
    ['ex04_gallop_only', 'bpm(120)\nconst KEY = scale("e","minor",1)\n$R: deg(gallop("<0 3 4 2>", "maiden")).scale(KEY).i("guitar").amp("5150").cab("v30").pickup("bridge").chord("power").pm(0.72).drive(0.8).spread(0.5).pan(0.35).gain(0.64)', 1, 4.0],
  ];
  for (const [label, code, bar = 1, sec = 1.5] of pcCases) {
    const r = renderCode(code, bar, sec, true);
    const st = analyzePCM(r.L, r.R, 0.02, sec - 0.05);
    const sp = spectralMetrics(r.L, r.R, 0.15);
    assertCheck(r.badBiquads === 0 && !r.firstNanNode && st.nans === 0, `${label}: DSP error`);
    assertCheck(st.clips === 0 && st.jumps === 0 && st.maxDelta < 0.25, `${label}: clips=${st.clips} jumps=${st.jumps} maxΔ=${st.maxDelta.toFixed(3)}`);
    assertCheck(st.db > -28, `${label}: too quiet rms=${st.db.toFixed(1)}dB`);
    assertCheck(sp.hiPct < 6, `${label}: excessive >5kHz hiss (${sp.hiPct.toFixed(1)}%)`);
    console.log(`${label.padEnd(16)} | pk=${st.peak.toFixed(3)} rms=${st.db.toFixed(1)}dB | >5k=${sp.hiPct.toFixed(1)}% maxΔ=${st.maxDelta.toFixed(3)} | clips=${st.clips} jumps=${st.jumps}`);
  }
}

console.log('\n=== 11. METER(3, 4), VOCAL BLEND & PERF STATS AUDIT ===');
{
  const code17 = 'bpm(100)\nmeter(3, 4)\nsongBars(12)\n$A: deg("0 2 4").scale("c", "major", 3).i("piano")';
  const ev17 = evaluateCode(code17);
  assertCheck(ev17.bpm === 100, `meter test bpm expected 100, got ${ev17.bpm}`);
  assertCheck(ev17.meterNum === 3 && ev17.meterDen === 4, `meter expected 3/4, got ${ev17.meterNum}/${ev17.meterDen}`);
  assertCheck(ev17.songLoopBars === 12, `songLoopBars expected 12, got ${ev17.songLoopBars}`);

  const eng = new AudioEngine();
  eng.setProviders(() => ev17.tracks, () => ev17.mod);
  eng.initAudio();
  eng.bpm = ev17.bpm ?? 100;
  eng.setMeter(ev17.meterNum, ev17.meterDen);
  assertCheck(Math.abs(eng.bar() - 1.8) < 1e-6, `3/4 bar() at 100 BPM expected 1.8s, got ${eng.bar()}`);

  // Prewarm + tick() updates perf stats and caches guitar strings cleanly
  const pGtr = PRESETS.find((p) => p.id === 'guitar_strumming')!;
  const evGtr = evaluateCode(pGtr.code);
  const gEng = new AudioEngine();
  gEng.setProviders(() => evGtr.tracks, () => evGtr.mod);
  gEng.initAudio();
  const gCtx = gEng.ctx as unknown as SimAudioContext;
  gEng.bpm = evGtr.bpm ?? 116;
  gEng.setMeter(evGtr.meterNum, evGtr.meterDen);
  gEng.playing = true;
  gEng.anchorC = 0;
  gEng.anchorT = 0.02;
  gEng.schedTo = 0;
  (gEng as any).prewarmTracks(evGtr.tracks);
  for (let i = 0; i < 6; i++) {
    gCtx.currentTime = i * 0.05;
    (gEng as any).tick();
  }
  const stPerf = gEng.getPerfStats();
  assertCheck(stPerf.tickCount === 6, `getPerfStats tickCount expected 6, got ${stPerf.tickCount}`);
  assertCheck(Number.isFinite(stPerf.tickLastMs) && stPerf.tickAvgMs >= 0 && stPerf.tickMaxMs >= stPerf.tickLastMs, 'getPerfStats timings invalid');
  assertCheck(stPerf.strings > 0 && stPerf.cabs > 0 && stPerf.curves > 0, `prewarmTracks cache stats empty: ${JSON.stringify(stPerf)}`);
  gEng.resetPerfStats();
  const stReset = gEng.getPerfStats();
  assertCheck(stReset.tickCount === 0 && stReset.tickMaxMs === 0 && stReset.overrunCount === 0, 'resetPerfStats did not reset counters');

  // Vocal in 3/4 (the vocal engine stays, even though there are no vocal presets any more) renders cleanly
  const r17 = renderCode(
    'bpm(100)\nmeter(3, 4)\nsongBars(4)\n$V: note("<[g4{vlas} e4{kɔ} e4{tɛk}] [f4{na} d4{pwɔ} d4{tɛk}]>").i("vocal").voice(TENOR).gain(0.8)',
    1, 2.2, true
  );
  const st17 = analyzePCM(r17.L, r17.R, 0.02, 2.15);
  assertCheck(r17.badBiquads === 0 && !r17.firstNanNode && st17.nans === 0, '3/4 vocal DSP error');
  assertCheck(st17.clips === 0 && st17.jumps === 0, `3/4 vocal clips=${st17.clips} jumps=${st17.jumps}`);
  assertCheck(st17.db > -40, `3/4 vocal is silent (rms=${st17.db.toFixed(1)}dB)`);

  const rIsoChoir = renderCode(
    'bpm(120)\n$V: note("a3{a} ~ ~ ~").i("vocal").voice(CHOIR, { unison: 4, detune: 9, width: 0.9 }).room(0.3).gain(0.75)',
    1,
    1.0,
    true
  );
  assertCheck(rIsoChoir.maxNodes < 90, `isolated single-tract CHOIR expected <90 nodes, got ${rIsoChoir.maxNodes}`);
  console.log(`3/4 vocal (100BPM) bar=${eng.bar().toFixed(2)}s | nodes=${r17.maxNodes} pk=${st17.peak.toFixed(2)} | isoChoir nodes=${rIsoChoir.maxNodes} | prewarm strings=${stPerf.strings}`);
}

console.log('\n=== 12. ALL-INSTRUMENTS ARTICULATION & VIBRATO AUDIT ===');
{
  const artInsts = [
    'bass',
    '808',
    'sub',
    'wob',
    'piano',
    'epiano',
    'organ',
    'harp',
    'koto',
    'violin',
    'cello',
    'strings',
    'brass',
    'sax',
    'flute',
    'bell',
    'choir',
    'saw',
    'pluck',
    'pad',
    'acid',
    '8bit',
  ];
  for (const inst of artInsts) {
    const oct = ['bass', '808', 'sub', 'wob', 'acid', 'cello'].includes(inst) ? 'a2/c3b2v' : 'a3/c4b2v';
    const leg = ['bass', '808', 'sub', 'wob', 'acid', 'cello'].includes(inst) ? 'd3h c3p' : 'd4h c4p';
    const code = `bpm(120)\n$T: note("${oct} ${leg}").i("${inst}").vib(0.55).gain(0.55)`;
    const r = renderCode(code, 1, 2.2, true);
    const st = analyzePCM(r.L, r.R, 0.02, 2.0);
    assertCheck(r.badBiquads === 0 && !r.firstNanNode && st.nans === 0, `${inst} art: DSP error`);
    assertCheck(st.clips === 0 && st.jumps === 0, `${inst} art: clips=${st.clips} jumps=${st.jumps}`);
    assertCheck(st.db > -36, `${inst} art: too quiet rms=${st.db.toFixed(1)}dB`);
  }

  // Verify measurable pitch articulation on non-guitar synth/bass (bend raises steady f0 above unbent A3=220Hz; slide starts below A3)
  const refSaw = renderCode('bpm(100)\n$S: note("a3 ~ ~ ~").i("saw").gain(0.5)', 1, 1.0, true);
  const bendSaw = renderCode('bpm(100)\n$S: note("a3b2 ~ ~ ~").i("saw").gain(0.5)', 1, 1.0, true);
  const fRef = spectralMetrics(refSaw.L, refSaw.R, 0.35).peakHz;
  const fBend = spectralMetrics(bendSaw.L, bendSaw.R, 0.35).peakHz;
  assertCheck(fBend > fRef * 1.08, `saw bend a3b2 must raise f0 above a3 (${fBend.toFixed(1)}Hz vs ${fRef.toFixed(1)}Hz)`);

  const slideBass = renderCode('bpm(100)\n$B: note("a1/e2 ~ ~ ~").i("bass").gain(0.6)', 1, 1.0, true);
  const fSlideEarly = spectralMetrics(slideBass.L, slideBass.R, 0.015).peakHz;
  const fSlideLate = spectralMetrics(slideBass.L, slideBass.R, 0.25).peakHz;
  assertCheck(fSlideLate > fSlideEarly * 1.15, `bass slide a1/e2 should glide up (${fSlideEarly.toFixed(1)}Hz -> ${fSlideLate.toFixed(1)}Hz)`);

  // Verify guitar .arp() + trem articulations stay clean without clipping/NaNs
  const rGtrArp = renderCode('bpm(120)\n$G: note("a3/c4b2v").i("guitar").arp("up").vib(0.4).gain(0.6)', 1, 2.0, true);
  const stGtrArp = analyzePCM(rGtrArp.L, rGtrArp.R, 0.02, 1.9);
  assertCheck(rGtrArp.badBiquads === 0 && !rGtrArp.firstNanNode && stGtrArp.clips === 0 && stGtrArp.jumps === 0, 'guitar arp articulation failed');

  const rTrem = renderCode('bpm(120)\n$T: note("a3/c4b2v ~ ~ ~").i("trem").amp("recto").cab("mesa").vib(0.4).gain(0.55)', 1, 1.6, true);
  const stTrem = analyzePCM(rTrem.L, rTrem.R, 0.02, 1.5);
  assertCheck(rTrem.badBiquads === 0 && !rTrem.firstNanNode && stTrem.clips === 0 && stTrem.jumps === 0, 'trem articulation failed');

  console.log(`All ${artInsts.length} melodic/bass voices + arp/trem articulated cleanly | saw a3=${fRef.toFixed(0)}Hz -> a3b2=${fBend.toFixed(0)}Hz | bass a1/e2=${fSlideEarly.toFixed(0)}->${fSlideLate.toFixed(0)}Hz`);
}

// 6b. Power chord: the fifth must not be detuned against the root (beating after distortion = "growl")
console.log('\n=== 13. POWER CHORD CLEANLINESS ===');
{
  const offHarm = (notes: string, amp: string) => {
    const r: any = renderCode(`bpm(100)\n$G: note("${notes} ~ ~ ~").i("guitar").amp("${amp}").gain(0.8)`, 1, 1.4);
    const R: Float32Array = r.R;
    const N = 32768, s0 = Math.floor(0.12 * SR);
    const re = new Float64Array(N), im = new Float64Array(N);
    for (let i = 0; i < N; i++) re[i] = (R[s0 + i] ?? 0) * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (N - 1)));
    fftRadix2(re, im, false);
    const fs = 82.41 / 2;
    let tot = 0, off = 0;
    for (let b = Math.floor((60 * N) / SR); b < Math.floor((6000 * N) / SR); b++) {
      const pw = re[b] * re[b] + im[b] * im[b];
      const k = ((b * SR) / N) / fs;
      const cents = Math.abs(1200 * Math.log2(k / Math.max(1, Math.round(k))));
      tot += pw;
      if (cents > 12) off += pw;
    }
    return off / tot;
  };
  for (const amp of ['5150', 'jcm800']) {
    const single = offHarm('e2', amp), power = offHarm('e2,b2,e3', amp);
    console.log(`power chord ${amp}: off-harmonic R ${(power * 100).toFixed(1)}% (single ${(single * 100).toFixed(1)}%)`);
    assertCheck(power - single < 0.075, `power chord ${amp}: too much inharmonic energy vs single note (${(power * 100).toFixed(1)}% vs ${(single * 100).toFixed(1)}%)`);
  }
}

if (failures.length > 0) {
  console.error(`\nFAILED (${failures.length}):`);
  for (const f of failures) console.error(' - ' + f);
  process.exit(1);
}
console.log('\nALL DSP AUDITS PASSED!');

