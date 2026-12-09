import { Pat } from '../src/engine/miniNotation';

const fails: string[] = [];
function eq(a: unknown, b: unknown, msg: string) {
  if (JSON.stringify(a) !== JSON.stringify(b)) fails.push(`${msg}: got ${JSON.stringify(a)} expected ${JSON.stringify(b)}`);
}
const near = (x: number, y: number) => Math.abs(x - y) < 1e-5;
const ev = (s: string, c = 0) => new Pat(s, 't').events(c).map((e) => ({ tok: e.tok, t0: +e.t0.toFixed(6), t1: +e.t1.toFixed(6) }));

// @ = waga: "a@2 b" => a zajmuje 2/3, b 1/3
let e = ev('a@2 b');
eq(e.map((x) => x.tok), ['a', 'b'], '@ tokens');
if (!(near(e[0].t0, 0) && near(e[0].t1, 2 / 3) && near(e[1].t0, 2 / 3) && near(e[1].t1, 1))) fails.push('a@2 b widths ' + JSON.stringify(e));

// 3/4 bar: [[c e] g@2] => c,e 1/6 each, g 2/3
e = ev('[[c4 e4] g4@2]');
if (!(near(e[0].t1 - e[0].t0, 1 / 6) && near(e[1].t1 - e[1].t0, 1 / 6) && near(e[2].t0, 1 / 3) && near(e[2].t1, 1))) fails.push('waltz measure ' + JSON.stringify(e));

// IPA w klamrach + @
e = ev('g4{ɡa}@2 e4{kɔ}');
eq(e.map((x) => x.tok), ['g4{ɡa}', 'e4{kɔ}'], 'ipa + @ tokens');

// @ inside <> keeps the alternation intact, fractional weight, combination with * and !
eq(ev('<a b@2>', 1).map((x) => x.tok), ['b'], 'alt with @');
e = ev('a@1.5 b');
if (!near(e[0].t1, 0.6)) fails.push('a@1.5 width ' + JSON.stringify(e));
e = ev('a*2@2 b');
if (!(e.length === 3 && near(e[1].t1, 2 / 3))) fails.push('a*2@2 ' + JSON.stringify(e));
eq(ev('a!2 b').length, 3, '! still works');
eq(ev('a b c').map((x) => +x.t1.toFixed(4)), [0.3333, 0.6667, 1], 'equal split unchanged');
eq(ev('a ~ b@2').length, 2, 'rest with weights');

if (fails.length) {
  console.error('MINI NOTATION TESTS FAILED:\n' + fails.join('\n'));
  process.exit(1);
}
console.log('ALL MINI NOTATION TESTS PASSED!');
