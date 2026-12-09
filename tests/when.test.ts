import { evaluateCode } from '../src/engine/dsl';

const fails: string[] = [];
const active = (code: string, track: string, rawCycle: number): boolean => {
  const ev: any = evaluateCode(code);
  const errs = ev.sections.filter((s: any) => s.err);
  if (errs.length) throw new Error('eval error: ' + errs.map((s: any) => s.err).join('; '));
  const t = ev.tracks.find((x: any) => x.name === track);
  if (!t) throw new Error('no track ' + track);
  return t.resolveAtBar(rawCycle).active;
};
// takt n (liczony od 1) to rawCycle n-1
const bars = (code: string, track: string, from: number, to: number): number[] => {
  const out: number[] = [];
  for (let b = from; b <= to; b++) if (active(code, track, b - 1)) out.push(b);
  return out;
};
const eq = (a: unknown, b: unknown, msg: string) => {
  if (JSON.stringify(a) !== JSON.stringify(b)) fails.push(`${msg}: got ${JSON.stringify(a)} expected ${JSON.stringify(b)}`);
};

// --- BEZ petli: .when("5-8") gra tylko raz (numer taktu rosnie bez konca) ---
const noLoop = 'bpm(120)\n$A: s("bd*4").when("5-8")';
eq(bars(noLoop, 'A', 1, 20), [5, 6, 7, 8], 'when("5-8") bez songBars gra tylko raz');

// --- Z songBars(8): ten sam wzorzec zapetla sie co 8 taktow ---
const withLoop = 'bpm(120)\nsongBars(8)\n$A: s("bd*4").when("5-8")';
eq(bars(withLoop, 'A', 1, 20), [5, 6, 7, 8, 13, 14, 15, 16], 'when("5-8") z songBars(8) zapetla sie');

// --- warianty skladni when/unless ---
const forms = (call: string) => bars(`bpm(120)\nsongBars(8)\n$A: s("bd*4")${call}`, 'A', 1, 8);
eq(forms('.when("3-4, 7-8")'), [3, 4, 7, 8], 'when z lista zakresow');
eq(forms('.when(2, 3)'), [2, 3], 'when(a, b)');
eq(forms('.when(5)'), [5], 'when(a)');
eq(forms('.when(b => b % 4 === 3 || b % 4 === 0)'), [3, 4, 7, 8], 'when z funkcja');
eq(forms('.unless("2-7")'), [1, 8], 'unless z zakresem');
eq(forms('.when("1-6").unless("3-4")'), [1, 2, 5, 6], 'when + unless razem');
eq(forms('.loop(2).when(5, 8)'), [5, 6, 7, 8], 'when z loop(2)');

// --- sekcje song(): only/skip dzialaja i zapetlaja sie z utworem ---
const sg = 'bpm(120)\nsong([2,"a"],[2,"b"])\n$A: s("bd*4").only("b")\n$B: s("bd*4").skip("b")';
eq(bars(sg, 'A', 1, 8), [3, 4, 7, 8], 'only("b") w song()');
eq(bars(sg, 'B', 1, 8), [1, 2, 5, 6], 'skip("b") w song()');

if (fails.length) {
  console.error('WHEN TESTS FAILED:\n' + fails.join('\n'));
  process.exit(1);
}
console.log('ALL WHEN / UNLESS / SECTION TESTS PASSED!');
