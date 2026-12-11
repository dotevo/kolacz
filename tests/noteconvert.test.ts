import { Scale } from '../src/engine/scales';
import { parseNoteToken, noteTokenMidi } from '../src/engine/dslCatalog';
import { evaluateCode } from '../src/engine/dsl';
import { findWidgetAtCursor, scanInlineWidgets } from '../src/engine/dslWidgets';
import {
  ScaleChoice,
  autoOctave,
  convertBody,
  degBodyToNotes,
  findDegSpans,
  midiToNoteName,
  findNoteSpans,
  midiToDeg,
  suggestScales,
} from '../src/engine/noteConvert';

let fails = 0;
const ok = (c: boolean, m: string) => {
  if (!c) {
    fails++;
    console.error('FAIL:', m);
  }
};

const aMin = (oct: number): ScaleChoice => ({ root: 'a', mode: 'minor', oct });

// 1) Tokenising: only note names are touched, structure and articulations stay.
ok(findNoteSpans('a3 c4 e4').map((s) => s.name).join() === 'a3,c4,e4', 'plain notes');
ok(findNoteSpans('[a3,c4]*2 ~ <e4 g4>@2 !2').length === 4, 'operators and numbers are not notes');
ok(findNoteSpans('c#4 bb3 Eb5 f-1').map((s) => s.name).join() === 'c#4,bb3,Eb5,f-1', 'accidentals, flats, negative octave');
ok(findNoteSpans('a3D c4v e4h').length === 3, 'articulation suffixes keep the note');
ok(findNoteSpans('a3/c4').length === 2, 'slides contain two notes');
ok(findNoteSpans('hello{a3} a4').map((s) => s.name).join() === 'a4', 'phonemes in braces are ignored');
ok(findNoteSpans('bd sd hh').length === 0, 'drum words are not notes');
ok(findNoteSpans('0 2 4').length === 0, 'degrees are not notes');

// 2) Mapping to degrees.
ok(convertBody('a3 c4 e4', aMin(3)).body === '0 2 4', 'A minor triad');
ok(convertBody('a3 a4 a2', aMin(3)).body === '0 7 -7', 'octaves wrap by scale length');
ok(convertBody('g3', aMin(3)).body === '-1', 'below the base gives a negative degree');
ok(convertBody('a3D c4v e4', aMin(3)).body === '0D 2v 4', 'suffixes survive');
ok(convertBody('[a3,c4]*2 ~ <e4 g4>@2', aMin(3)).body === '[0,2]*2 ~ <4 6>@2', 'structure survives');
ok(convertBody('a3/c4', aMin(3)).body === '0/2', 'slide');
ok(convertBody('c4 e4 g4', { root: 'c', mode: 'major', oct: 4 }).body === '0 2 4', 'C major triad from octave 4');
ok(convertBody('a3 a4 d5', { root: 'a', mode: 'pent_min', oct: 3 }).body === '0 5 7', 'pentatonic has 5 degrees per octave: a4 = 5, d5 = 7');

// 3) Out-of-scale notes are flagged and snapped.
{
  const c = convertBody('a3 c#4 e4', aMin(3));
  ok(c.misses === 1 && c.tokens[1].exact === false && c.tokens[0].exact && c.tokens[2].exact, 'c#4 is not in A minor');
  const snapped = midiToDeg(61, aMin(3)); // c#4 between c4 (deg 2) and d4 (deg 3)
  ok(!snapped.exact && snapped.deg === 2, 'ties snap down');
  ok(convertBody('a3 g#3', aMin(3)).tokens[1].exact === false, 'g#3 is not in A minor');
  ok(convertBody('a3 g#3', { root: 'a', mode: 'harmonic', oct: 3 }).misses === 0, 'but it is in A harmonic minor');
}

// 4) Round trip: converted degrees give exactly the same MIDI notes as the original names.
{
  const bodies = ['a3 c4 e4 g4', 'a2 e3 a3 c4 b3 g3', '[a3,c4,e4] ~ <d4 f4> a4*2', 'e3 g3 a3 b3 d4 e4 g4 a4', 'c3 e3 g3 c4'];
  const scales: ScaleChoice[] = [
    { root: 'a', mode: 'minor', oct: 3 },
    { root: 'c', mode: 'major', oct: 3 },
    { root: 'a', mode: 'pent_min', oct: 2 },
    { root: 'e', mode: 'dorian', oct: 3 },
  ];
  let checked = 0;
  for (const b of bodies) {
    for (const sc of scales) {
      const conv = convertBody(b, sc);
      if (conv.misses) continue;
      const S = new Scale(sc.root, sc.mode, sc.oct);
      conv.tokens.forEach((t) => {
        const orig = noteTokenMidi(parseNoteToken(t.span.name, 'note')!, S, 0, 0);
        const back = noteTokenMidi(parseNoteToken(String(t.deg), 'deg')!, S, 0, 0);
        checked++;
        ok(orig === back, `${b} in ${sc.root} ${sc.mode}: ${t.span.name} -> ${t.deg} gives ${back}, expected ${orig}`);
      });
    }
  }
  ok(checked > 40, `round trip covered ${checked} notes`);
}

// 5) The converted code evaluates in the real DSL and plays exactly the same MIDI notes.
{
  const midisOf = (code: string): { err: boolean; midis: number[] } => {
    const r = evaluateCode(code);
    const midis: number[] = [];
    for (let bar = 0; bar < 2; bar++) {
      const st = r.tracks[0].resolveAtBar(bar);
      for (const ev of st.pat!.allEvents(bar)) {
        const parsed = parseNoteToken(ev.tok ?? '', 'any');
        if (parsed) midis.push(noteTokenMidi(parsed, st.sc, 0, st.oct) ?? -1);
      }
    }
    return { err: r.sections.some((s) => !!s.err), midis };
  };
  for (const body of ['a3 c4 e4 g4', '[a3,c4,e4] ~ <d4 f4> a4*2', 'a2 e3 a3 c4 b3 g3']) {
    const oc = autoOctave(findNoteSpans(body).map((x) => x.midi), 'a');
    const conv = convertBody(body, { root: 'a', mode: 'minor', oct: oc });
    const a = midisOf(`$T: note("${body}").oct(1).i("saw")`);
    const b = midisOf(`$T: deg("${conv.body}").scale("a", "minor", ${oc}).oct(1).i("saw")`);
    ok(!a.err && !b.err, `${body}: both evaluate without errors`);
    ok(a.midis.length > 0 && JSON.stringify(a.midis) === JSON.stringify(b.midis), `${body}: same notes (${a.midis.join(',')} vs ${b.midis.join(',')})`);
  }
}

// 6) Octave choice.
ok(autoOctave([57, 60, 64], 'a') === 3, 'lowest note a3 -> octave 3');
ok(autoOctave([45, 57], 'a') === 2, 'lowest note a2 -> octave 2');
ok(autoOctave([48], 'c') === 3, 'c3 -> octave 3');
{
  const sc = { root: 'a', mode: 'minor', oct: autoOctave([57, 60, 64, 45], 'a') };
  ok(convertBody('a3 c4 e4 a2', sc).tokens.every((t) => t.deg >= 0), 'auto octave keeps all degrees non-negative');
}

// 7) Auto-fit.
{
  const midis = (s: string) => findNoteSpans(s).map((x) => x.midi);
  const sug = suggestScales(midis('a3 c4 e4 d4 c4 b3 a3'));
  ok(sug[0].root === 'a' && sug[0].mode === 'minor' && sug[0].misses === 0, `A minor melody -> ${sug[0].label}`);
  const sug2 = suggestScales(midis('c4 e4 g4 f4 d4 c4'));
  ok(sug2[0].root === 'c' && sug2[0].mode === 'major' && sug2[0].misses === 0, `C major melody -> ${sug2[0].label}`);
  const sug3 = suggestScales(midis('a3 c4 e4 g#4 a4'));
  ok(sug3[0].misses === 0 && sug3[0].mode === 'harmonic' && sug3[0].root === 'a', `needs the raised 7th -> ${sug3[0].label}`);
  ok(sug3.every((s, i) => i === 0 || s.score <= sug3[i - 1].score), 'sorted by score');
  const sug4 = suggestScales(midis('e3 g3 a3 b3 d4 e4'));
  ok(sug4.some((s) => s.root === 'e' && s.misses === 0), 'E minor family is offered');
  ok(suggestScales([]).length === 0, 'no notes -> no suggestions');
  const chrom = suggestScales(midis('c4 c#4 d4 d#4 e4 f4 f#4 g4 g#4 a4 a#4 b4'));
  ok(chrom[0].misses > 0, 'all 12 notes: no 7-note scale fits fully, misses are reported');
  ok(sug[0].oct === 3, 'suggestion carries the auto octave');
}

// 8) Widget scan: note("...") calls are found; the scale of the chain is read when it is a literal.
{
  const code = `$A: note("a3 c4").i("saw")
$B: n("c3 e3")
  .scale("a", "minor", 2)
  .lpf(900)
$C: note("e3").scale(KEY)
$D: deg("0 2")
// $E: note("a3")`;
  const ws = scanInlineWidgets(code).filter((w) => w.type === 'noteConv') as any[];
  ok(ws.length === 3, `3 convertible calls (got ${ws.length})`);
  ok(ws[0].body === 'a3 c4' && ws[0].scaleLit === null && !ws[0].otherScale, 'plain note()');
  ok(ws[1].fnName === 'n' && ws[1].scaleLit?.root === 'a' && ws[1].scaleLit?.oct === 2, 'literal .scale() on following lines is found');
  ok(ws[2].scaleLit === null && ws[2].otherScale === true, 'non-literal .scale(KEY) is reported');
  const i = code.indexOf('note("a3 c4")');
  ok(findWidgetAtCursor(scanInlineWidgets(code), i + 2)?.type === 'noteConv', 'cursor on the keyword activates the popup');
  ok(findWidgetAtCursor(scanInlineWidgets(code), i + 8) === null, 'cursor inside the string does not');
}

// deg -> note
{
  const sc: ScaleChoice = { root: 'a', mode: 'minor', oct: 3 };
  ok(midiToNoteName(57) === 'a3' && midiToNoteName(61) === 'c#4', 'midi -> note name');
  ok(degBodyToNotes('0 2 4', sc) === 'a3 c4 e4', `basic: ${degBodyToNotes('0 2 4', sc)}`);
  ok(degBodyToNotes('7 -1 14', sc) === 'a4 g3 a5', 'octave wrap, negative degrees');
  ok(degBodyToNotes('[0 2]*2 <4 ~> 0@3 2?', sc) === '[a3 c4]*2 <e4 ~> a3@3 c4?', 'structure and modifiers survive');
  ok(degBodyToNotes('0v 2D 4b2', sc) === 'a3v c4D e4b2', 'articulation suffixes survive');
  ok(degBodyToNotes('2/4/3 0', sc) === 'c4/e4/d4 a3', 'slide chains convert every pitch');
  ok(degBodyToNotes('0(3,8) 2{ma}', sc) === 'a3(3,8) c4{ma}', 'euclid args and phonemes are not degrees');
  ok(findDegSpans('0*2 1:3').length === 2, 'modifier numbers are not degrees');
  ok(findNoteSpans('a3/c4/e4 d4').length === 4, 'note -> deg sees every pitch of a slide chain');
  ok(convertBody('a3/c4/e4', sc).body === '0/2/4', 'slide chain converts note -> deg');
  // round trip with note -> deg
  const body = 'a3 c4 e4 g4 a4';
  const back = degBodyToNotes(convertBody(body, sc).body, sc);
  ok(back === body, `round trip note->deg->note (${back})`);
  // real DSL: same MIDI before and after
  const A = evaluateCode('$T: deg("0 2 4 7").scale("a", "minor", 3).i("saw")');
  const B = evaluateCode('$T: note("a3 c4 e4 a4").i("saw")');
  const ev = (r: any) => r.tracks[0].resolveAtBar(0).pat!.allEvents(0).map((e: any) => e.tok).join(' ');
  ok(!A.sections.some((x: any) => x.err) && !B.sections.some((x: any) => x.err), 'both evaluate');
  const pa = ev(A).split(' ').map((tk: string) => noteTokenMidi(parseNoteToken(tk, 'deg')!, new Scale('a', 'minor', 3), 0, 0));
  const pb = ev(B).split(' ').map((tk: string) => noteTokenMidi(parseNoteToken(tk, 'note')!, new Scale('a', 'minor', 3), 0, 0));
  ok(pa.join() === pb.join(), `same pitches ${pa} vs ${pb}`);

  // widget scan: literal scale is removed, chain kept
  const code = [
    '$A: deg("0 2 4")',
    '  .i("piano")',
    '  .scale("a", "minor", 3) // key',
    '  .lpf(800)',
    'const KEY = scale("c", "major", 4)',
    '$B: d("0 4").scale(KEY).i("saw")',
    '$C: deg("0 2")',
    '$D: deg("1 2").scale(UNKNOWN)',
  ].join('\n');
  const ws = scanInlineWidgets(code).filter((w) => w.type === 'degConv') as any[];
  ok(ws.length === 4, `4 degConv widgets (${ws.length})`);
  const w0 = ws[0];
  const next = code.slice(0, w0.start) + `note("${degBodyToNotes(w0.body, w0.scale)}")${w0.between}` + code.slice(w0.replaceEnd);
  ok(!next.split('\n').slice(0, 4).join('\n').includes('.scale('), 'literal .scale() removed');
  ok(next.includes('note("a3 c4 e4")\n  .i("piano")') && next.includes('// key\n  .lpf(800)'), 'rest of the chain intact:\n' + next);
  ok(ws[1].scaleSource === 'const' && ws[1].scale.root === 'c' && ws[1].scale.mode === 'major' && ws[1].scale.oct === 4, 'const scale is resolved');
  const n1 = code.slice(0, ws[1].start) + `n("${degBodyToNotes(ws[1].body, ws[1].scale)}")${ws[1].between}` + code.slice(ws[1].replaceEnd);
  ok(n1.includes('$B: n("c4 g4").i("saw")'), 'd( becomes n( and .scale(KEY) is removed');
  ok(ws[2].scale === null && ws[2].scaleSource === 'none', 'no scale -> not convertible');
  ok(ws[3].scale === null, 'unknown const -> not convertible');
  const i = code.indexOf('deg("0 2 4")');
  ok(findWidgetAtCursor(scanInlineWidgets(code), i + 1)?.type === 'degConv', 'cursor on keyword activates');
}

if (fails) {
  console.error(`${fails} note-conversion test(s) failed`);
  process.exit(1);
}
console.log('ALL NOTE CONVERSION TESTS PASSED!');
