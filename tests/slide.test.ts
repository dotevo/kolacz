// Slide chains: `a3/c4` slides into a note, `2/4/3` glides through any number of pitches.
import { AudioEngine } from '../src/engine/audio';
import { SLIDE_PATH_TRAVEL, slidePathKeys } from '../src/engine/articulation';
import { evaluateCode } from '../src/engine/dsl';
import { Scale } from '../src/engine/scales';
import { noteTokenMidi, parseNoteToken, slideFromMidi, slidePathOffsets } from '../src/engine/dslCatalog';
import { SimParam } from './simAudio';

let fails = 0;
const ok = (c: boolean, m: string) => {
  if (!c) {
    fails++;
    console.error('FAIL:', m);
  }
};
const near = (a: number, b: number, e = 1e-6) => Math.abs(a - b) <= e;

const sc = new Scale('a', 'minor', 3);

// 1) Parsing.
{
  const two = parseNoteToken('a3/c4', 'note')!;
  ok(!!two && two.slidePath?.length === 1 && two.slideFrom?.noteName === 'a', 'two pitches keep the old slide-into meaning');
  const three = parseNoteToken('2/4/3', 'deg')!;
  ok(!!three && three.deg === 3 && three.slidePath?.length === 2, '2/4/3: target is the last pitch, two earlier pitches');
  ok(three.slidePath![0].deg === 2 && three.slidePath![1].deg === 4, 'earlier pitches are kept in order');
  ok(three.slideFrom?.deg === 2, 'slideFrom is the first pitch');
  const notes = parseNoteToken('a3/c4/e4/d4', 'note')!;
  ok(notes.slidePath?.length === 3 && notes.noteName === 'd', 'four pitches');
  ok(parseNoteToken('2/4/3v', 'deg')!.vib === true, 'articulation suffix on the last pitch still works');
  ok(parseNoteToken('2/4/3D', 'deg')!.strum === 'D', 'strum suffix on the last pitch');
  ok(parseNoteToken('a3//c4', 'note') === null, 'empty part is invalid');
  ok(parseNoteToken('2/', 'deg') === null && parseNoteToken('/2', 'deg') === null, 'dangling slash is invalid');
  ok(parseNoteToken('2/x/3', 'deg') === null, 'an invalid part invalidates the chain');
  ok(parseNoteToken('2', 'deg')!.slidePath === null, 'plain token has no slide path');
  ok(parseNoteToken('2/4/3{ma}', 'deg')!.phoneme === 'ma', 'phoneme survives');
}

// 2) Pitch offsets relative to the target.
{
  const p = parseNoteToken('2/4/3', 'deg')!;
  const offs = slidePathOffsets(p, sc, 0, 0)!;
  const m = (d: number) => sc.midi(d, 0);
  ok(offs.length === 3 && near(offs[0], m(2) - m(3)) && near(offs[1], m(4) - m(3)) && offs[2] === 0, `offsets ${offs}`);
  ok(slidePathOffsets(parseNoteToken('a3/c4', 'note')!, sc, 0, 0) === null, 'two-pitch slide uses the old path');
  const q = parseNoteToken('a3/c4/e4', 'note')!;
  const o2 = slidePathOffsets(q, sc, 0, 0)!;
  ok(near(o2[0], -7) && near(o2[1], -4) && o2[2] === 0, `a3/c4/e4 -> ${o2}`);
  const octUp = slidePathOffsets(q, sc, 0, 1)!;
  ok(o2.every((v, i) => near(v, octUp[i])), 'octave offset moves every pitch equally');
  ok(slideFromMidi(parseNoteToken('a3/c4', 'note')!, sc, 0, 0) === 57, 'old helper still works');
  ok(noteTokenMidi(q, sc, 0, 0) === 64, 'target midi is the last pitch');
}

// 3) Keyframes.
{
  const k = slidePathKeys([-7, -4, 0], 10, 12);
  ok(k.length === 3 && near(k[0].time, 10) && near(k[2].time, 10 + 2 * SLIDE_PATH_TRAVEL), 'first at note start, last at the travel fraction');
  ok(near(k[0].cents, -700) && near(k[1].cents, -400) && k[2].cents === 0, 'cents come from semitone offsets');
  ok(near(k[1].time - k[0].time, k[2].time - k[1].time), 'equal time per segment');
  ok(slidePathKeys([0], 0, 1).length === 0, 'single pitch has no path');
}

// 4) Detune automation through the engine (used by every instrument and the vocal engine).
{
  const eng = new AudioEngine();
  const param = new SimParam(0);
  (eng as any).applyArticulation([{ param, base: 5 }], 1, 1, 2, { slidePath: [-7, -4, 0] });
  const ev = param.events;
  ok(ev.length === 3 && ev[0].type === 'set' && ev[1].type === 'lin' && ev[2].type === 'lin', 'set + two ramps');
  ok(near(ev[0].v, 5 - 700) && near(ev[1].v, 5 - 400) && near(ev[2].v, 5), 'values start low, pass the middle pitch and land on the base');
  ok(ev[0].t < ev[1].t && ev[1].t < ev[2].t && ev[2].t <= 2, 'times increase and stay inside the note');
  const legacy = new SimParam(0);
  (eng as any).applyArticulation([{ param: legacy, base: 0 }], 1, 1, 2, { slideSemis: -3 });
  ok(legacy.events.length === 2 && near(legacy.events[0].v, -300), 'old two-pitch slide is unchanged');
}

// 5) Whole DSL: the chain survives mini-notation and evaluates on any instrument, vocal included.
for (const inst of ['vocal', 'saw', 'piano', 'guitar']) {
  const r = evaluateCode(`$T: deg("2/4/3 0 ~ 5/7/5/6").scale("a", "minor", 3).i("${inst}")`);
  ok(!r.sections.some((s) => !!s.err), `${inst}: no evaluation error`);
  const st = r.tracks[0].resolveAtBar(0);
  const toks = st.pat!.allEvents(0).map((e: any) => e.tok);
  ok(toks.includes('2/4/3') && toks.includes('5/7/5/6'), `${inst}: slide chains stay one event each (${toks.join(' | ')})`);
}

if (fails) {
  console.error(`${fails} slide test(s) failed`);
  process.exit(1);
}
console.log('ALL SLIDE TESTS PASSED!');
