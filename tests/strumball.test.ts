import { evaluateCode } from '../src/engine/dsl';
import { parseNoteToken } from '../src/engine/dslCatalog';
import {
  collectStrumStrokes,
  computeStrumBall,
  handPosition,
  handSwingWidth,
  inferStrumGrid,
  strumBallScreenY,
  StrumStroke,
} from '../src/engine/strumBall';

let fails = 0;
const ok = (c: boolean, m: string) => {
  if (!c) {
    fails++;
    console.error('FAIL:', m);
  }
};
const near = (a: number, b: number, e = 0.01) => Math.abs(a - b) <= e;

// --- island pattern: D ~ D U ~ U D U (8 slots) at 108 BPM, 4/4 ---
const bpm = 108;
const barSec = (4 * 60) / bpm;
const slot = barSec / 8;
const island: [number, 'D' | 'U'][] = [[0, 'D'], [2, 'D'], [3, 'U'], [5, 'U'], [6, 'D'], [7, 'U']];
const mk = (bars: number[]): StrumStroke[] =>
  bars.flatMap((b) => island.map(([j, d]) => ({ t: (b * 8 + j) * slot, dir: d })));
const strokes = mk([-1, 0, 1]);
const pass = 0.08; // spread ~0.45 (acoustic)

// 1) grid and phase: 8 slots per bar, even = D, all strokes consistent
const grid = inferStrumGrid(strokes, barSec)!;
ok(grid.slots === 8 && grid.parity === 0, `grid 8 slots, even=D (got ${JSON.stringify(grid)})`);
ok(near(grid.gSec, slot, 1e-9), 'slot length = bar/8');

// 2) SYNCHRONISATION: at the moment of every stroke the hand is at the first string
//    (D: top = 0, U: bottom = 1) and moves in the right direction
for (const s of strokes.filter((x) => x.t >= 0 && x.t < barSec)) {
  const st = computeStrumBall(strokes, s.t + 1e-6, pass, barSec, grid)!;
  ok(st.dir === s.dir && st.sounding, `stroke at ${s.t.toFixed(3)} must be ${s.dir} & sounding`);
  ok(near(st.pos, s.dir === 'D' ? 0 : 1, 0.01), `hand on first string at hit (${s.dir}) pos=${st.pos}`);
  const later = computeStrumBall(strokes, s.t + pass, pass, barSec, grid)!;
  ok(near(later.pos, s.dir === 'D' ? 1 : 0, 0.02), `hand on last string after spread time (${s.dir}) pos=${later.pos}`);
}

// 3) rest "~" = air stroke: slot 1 is U (nothing plays), slot 4 is D (nothing plays)
const air1 = computeStrumBall(strokes, 1 * slot + 1e-6, pass, barSec, grid)!;
ok(air1.dir === 'U' && !air1.sounding && near(air1.pos, 1, 0.01), 'slot 1: air up-stroke starts at bottom');
const air4 = computeStrumBall(strokes, 4 * slot + 1e-6, pass, barSec, grid)!;
ok(air4.dir === 'D' && !air4.sounding && near(air4.pos, 0, 0.01), 'slot 4: air down-stroke starts at top');

// 4) SZEROKOSC WYMACHU zalezy od tempa i spreadu: e_max = (g - p) / (4 p)
const eMax = handSwingWidth(slot, pass);
let maxOut = 0;
for (let tau = 0; tau < slot; tau += slot / 2000) maxOut = Math.max(maxOut, handPosition(tau, slot, pass, 'D') - 1);
ok(near(maxOut, eMax, 0.002), `swing width ${maxOut.toFixed(4)} should equal (g-p)/(4p)=${eMax.toFixed(4)}`);
// slower tempo => wider swing; slower hand (bigger spread) => narrower
ok(handSwingWidth(slot * 2, pass) > handSwingWidth(slot, pass), 'slower tempo => wider swing');
ok(handSwingWidth(slot, pass * 0.5) > handSwingWidth(slot, pass), 'faster hand (smaller pass time) => wider swing');

// 5) crossing speed over the strings = 1 / passSec (spread), constant
for (const p of [0.03, 0.08, 0.15]) {
  const d = 1e-4;
  const v = (handPosition(p * 0.5 + d, slot, p, 'D') - handPosition(p * 0.5, slot, p, 'D')) / d;
  ok(near(v, 1 / p, (1 / p) * 0.01), `crossing speed 1/p for p=${p}: ${v.toFixed(2)}`);
}

// 6) CONTINUITY: no position jumps, speed roughly bounded (metronome, not teleportation)
{
  let prev = computeStrumBall(strokes, 0, pass, barSec, grid)!.pos;
  const dt = 0.001;
  let maxStep = 0;
  for (let t = dt; t < barSec * 2; t += dt) {
    const cur = computeStrumBall(strokes, t, pass, barSec, grid)!.pos;
    maxStep = Math.max(maxStep, Math.abs(cur - prev));
    prev = cur;
  }
  ok(maxStep <= (1 / pass) * dt * 1.05, `hand never jumps (max step ${maxStep.toFixed(4)})`);
}

// 7) PERIODICITY: the motion repeats every 2 slots (down-down = metronome period)
for (const t of [0.05, 0.13, 0.2]) {
  const a = computeStrumBall(strokes, t, pass, barSec, grid)!.pos;
  const b = computeStrumBall(strokes, t + 2 * slot, pass, barSec, grid)!.pos;
  ok(near(a, b, 1e-6), `period = 2 slots (${a} vs ${b})`);
}

// 8) Pattern "D ~ ~ ~" on quarters (all D): the grid must alternate D/U (air U strokes in between)
{
  const q: StrumStroke[] = [0, 1, 2, 3].map((i) => ({ t: (i * barSec) / 4, dir: 'D' as const }));
  const g2 = inferStrumGrid(q, barSec)!;
  ok(g2.slots === 8, `all-D quarters need 8-slot grid with air up-strokes (got ${g2.slots})`);
  const st = computeStrumBall(q, (barSec / 8) * 1 + 1e-6, 0.08, barSec, g2)!;
  ok(st.dir === 'U' && !st.sounding, 'between two D strokes the hand goes up (air)');
}

// 9) The hand disappears when nothing has played for a long time
ok(computeStrumBall(strokes.slice(0, 1), barSec * 5, pass, barSec) === null, 'hand hidden long after last stroke');
ok(inferStrumGrid([], barSec) === null, 'no strokes -> no grid');

// 10) INTEGRATION with the real DSL engine (same event path as playback):
//     chord(...).strum("island") => 8-slot grid, sounding slots = island pattern, motion consistent with D/U
{
  const code = '$G: chord("<Am Dm>").strum("island").i("guitar").spread(0.45)';
  const r = evaluateCode(code);
  const tr: any = r.tracks[0];
  const bs = (4 * 60) / 108;
  const strokesReal = collectStrumStrokes(
    (off) => {
      const k = 2 + off;
      const s = tr.resolveAtBar(k);
      return s.active && s.pat ? { active: true, events: s.pat.allEvents(s.localCycle) } : null;
    },
    bs,
    (tok) => parseNoteToken(tok, tr.parseMode)?.strum ?? null
  );
  const gr = inferStrumGrid(strokesReal, bs)!;
  ok(gr && gr.slots === 8 && gr.parity === 0, `real engine island => 8 slots, even=D (${JSON.stringify(gr)})`);
  const pattern = 'D ~ D U ~ U D U'.split(' ');
  for (let j = 0; j < 8; j++) {
    const st = computeStrumBall(strokesReal, j * (bs / 8) + 1e-6, 0.08, bs, gr)!;
    const want = pattern[j];
    ok(st.sounding === (want !== '~'), `slot ${j}: sounding=${st.sounding} expected ${want !== '~'}`);
    if (want !== '~') ok(st.dir === want, `slot ${j}: direction ${st.dir} expected ${want}`);
  }
}

// 11) SCREEN DIRECTION = direction of the arrow next to the fretboard (bass at the bottom, treble at the top):
//     D plays from bass to treble => the ball moves UP on screen; U => DOWN.
{
  const top = 28, bot = 70;
  const yD0 = strumBallScreenY(computeStrumBall(strokes, 0 + 1e-6, pass, barSec, grid)!.pos, top, bot);
  const yD1 = strumBallScreenY(computeStrumBall(strokes, pass, pass, barSec, grid)!.pos, top, bot);
  ok(yD0 > yD1 && near(yD0, bot, 0.5) && near(yD1, top, 1), `D moves up on screen (bass bottom -> treble top): ${yD0} -> ${yD1}`);
  const tU = 3 * slot;
  const yU0 = strumBallScreenY(computeStrumBall(strokes, tU + 1e-6, pass, barSec, grid)!.pos, top, bot);
  const yU1 = strumBallScreenY(computeStrumBall(strokes, tU + pass, pass, barSec, grid)!.pos, top, bot);
  ok(yU0 < yU1 && near(yU0, top, 0.5) && near(yU1, bot, 1), `U moves down on screen (treble top -> bass bottom): ${yU0} -> ${yU1}`);
}

if (fails) {
  console.error(`${fails} strum ball assertion(s) failed`);
  process.exit(1);
}
console.log('ALL STRUM BALL TESTS PASSED!');
