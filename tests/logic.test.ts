import { evaluateCode, strum } from '../src/engine/dsl';
import { Pat } from '../src/engine/miniNotation';

const fails: string[] = [];
const eq = (a: unknown, b: unknown, msg: string) => {
  if (JSON.stringify(a) !== JSON.stringify(b)) fails.push(`${msg}: got ${JSON.stringify(a)} expected ${JSON.stringify(b)}`);
};
const toks = (p: Pat, c = 0) => p.events(c).map((e) => e.tok);
const ons = (p: Pat, c = 0) => p.events(c).map((e) => +e.t0.toFixed(4));

// bazowy wzorzec: 8 uderzen D U D U ...
const base = new Pat('[0D 0U 0D 0U 0D 0U 0D 0U]', 'b');

// and / or / xor / not na maskach
eq(ons(base.and('x ~ x ~')), [0, 0.5], 'and: maska 4-krokowa na 8 uderzeniach');
eq(ons(base.not('x ~ x ~')), [0.125, 0.25, 0.375, 0.625, 0.75, 0.875], 'not: reszta');
eq(ons(base.and('x ~ ~ ~').or('~ ~ x ~')), [0, 0.5], 'or: laczy');
eq(ons(new Pat('x ~ ~ ~', 'm').xor('x x ~ ~')), [0.25], 'xor: tylko w jednym'); // 0.25 z drugiego wzorca
eq(toks(base.and('x ~ ~ ~')), ['0D'], 'and zachowuje tokeny nutowe');

// only D / U
eq(toks(base.match('D')), ['0D', '0D', '0D', '0D'], 'only D');
eq(toks(base.match('up')), ['0U', '0U', '0U', '0U'], 'only up');
eq(toks(new Pat('[0 1D]', 'n').match('D')), ['1D'], 'only pomija bez kierunku');
eq(toks(new Pat('[0,2,4D 1U]', 'n').match('D')), ['0', '2', '4D'], 'only trzyma caly akord');

// lowest / highest w akordzie
const chord = new Pat('[0,2,4D 0,2,4U]', 'c');
eq(toks(chord.lowest()), ['0D', '0U'], 'lowest');
eq(toks(chord.highest()), ['4D', '4U'], 'highest');
eq(toks(new Pat('[c3,g3,e4]', 'n').lowest()), ['c3'], 'lowest nazwy nut');

// changed: tylko gdy zmienia sie dzwiek
eq(toks(new Pat('[0 0 2 2 2 4 0 0]', 'x').changed()), ['2', '4', '0'], 'changed (pierwsze 0 powtarza ostatnie 0 poprzedniego obiegu)');
// pierwsze uderzenie taktu 2 == ostatnie taktu 1 -> pominiete
const alt = new Pat('<[0 2] [2 4]>', 'a').changed();
eq(toks(alt, 0), ['0', '2'], 'changed takt 1');
eq(toks(alt, 1), ['4'], 'changed takt 2 uwzglednia poprzedni takt');

// every
eq(ons(base.every(2)), [0, 0.25, 0.5, 0.75], 'every(2)');
eq(ons(base.every(2, 1)), [0.125, 0.375, 0.625, 0.875], 'every(2,1)');
eq(ons(base.every(4)), [0, 0.5], 'every(4)');

// prob: deterministyczne i skrajne
eq(ons(base.prob(1)).length, 8, 'prob(1) wszystko');
eq(ons(base.prob(0)).length, 0, 'prob(0) nic');
eq(JSON.stringify(ons(base.prob(0.5))), JSON.stringify(ons(base.prob(0.5))), 'prob deterministyczne');
{
  let total = 0;
  for (let c = 0; c < 200; c++) total += base.prob(0.5).events(c).length;
  if (total < 640 || total > 960) fails.push(`prob(0.5) rozklad: ${total}/1600`);
}

// laczenie lancuchowe + strum
const st = strum('0 4', 'folk');
eq(toks(st.match('D').and('x ~ ~ ~ x ~ ~ ~')).length > 0, true, 'strum.only.and lancuch');
eq(st.match('U').events(0).every((e) => e.tok.endsWith('U')), true, 'strum only U');

// allEvents z filtrami nie gubi pauz i zostaje posortowane
{
  const p = new Pat('[0D ~ 0U 0D]', 'r').match('D');
  const all = p.allEvents(0);
  eq(all.map((e) => !!e.isRest), [false, true, false], 'allEvents: pauza zostaje, odfiltrowana nuta znika');
}

// pelna sciezka DSL: funkcje globalne i metody w trackach
const code = `bpm(120)
songBars(4)
const STYLE = strum("0 4", "folk")
$A: deg(and(STYLE, "x ~ x ~ x ~ x ~")).scale("c","major",3).i("guitar")
$B: deg(STYLE.match("D").lowest()).scale("c","major",3).i("guitar")
$C: deg(or(strum("0","down"), "x")).scale("c","major",3).i("guitar")`;
{
  const ev: any = evaluateCode(code);
  const errs = ev.sections.filter((s: any) => s.err).map((s: any) => s.err);
  eq(errs, [], 'DSL: brak bledow');
  const a = ev.tracks.find((t: any) => t.name === 'A');
  const b = ev.tracks.find((t: any) => t.name === 'B');
  const c = ev.tracks.find((t: any) => t.name === 'C');
  eq(!!a && !!b && !!c, true, 'DSL: tory istnieja');
  if (a && b) {
    const ea = a.resolveAtBar(0).pat.events(0);
    const eb = b.resolveAtBar(0).pat.events(0);
    eq(ea.length > 0 && ea.length < 8, true, 'DSL: and(STYLE, maska) przycina');
    eq(eb.every((e: any) => e.tok.endsWith('D')), true, 'DSL: only("D") w torze');
  }
}

if (fails.length) {
  console.error('LOGIC TESTS FAILED:\n' + fails.join('\n'));
  process.exit(1);
}
console.log('ALL PATTERN LOGIC TESTS PASSED!');
