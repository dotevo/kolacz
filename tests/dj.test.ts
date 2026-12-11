import { evaluateCode } from '../src/engine/dsl';
import {
  DjConsole,
  NumChannel,
  StepChannel,
  djDefaultGain,
  djNextBoundary,
  djShapeCurve,
  DJ_SHAPES,
  djOverlay,
} from '../src/engine/djConsole';
import { djWidgetValue } from '../src/engine/djBadge';
import { scanInlineWidgets } from '../src/engine/dslWidgets';
import { DjAudioLike, DjController } from '../src/engine/djController';

let fails = 0;
const ok = (c: boolean, m: string) => {
  if (!c) {
    fails++;
    console.error('FAIL:', m);
  }
};
const near = (a: number | undefined, b: number, e = 1e-6) => a !== undefined && Math.abs(a - b) <= e;

// 1) Transition curves: endpoints, monotonic, character of each shape.
for (const s of DJ_SHAPES) {
  ok(djShapeCurve(s, 0) === 0, `${s}: starts at 0`);
  ok(djShapeCurve(s, 1) === 1, `${s}: ends at 1`);
  let prev = -1;
  let mono = true;
  for (let i = 0; i <= 100; i++) {
    const v = djShapeCurve(s, i / 100);
    if (v < prev - 1e-12) mono = false;
    prev = v;
  }
  ok(mono, `${s}: monotonic`);
}
ok(djShapeCurve('jump', 0.99) === 0, 'jump stays at the start until the end');
ok(near(djShapeCurve('linear', 0.5), 0.5), 'linear: midpoint');
ok(djShapeCurve('in', 0.5) < 0.5, 'build-up (ease in) is below linear at the midpoint');
ok(djShapeCurve('out', 0.5) > 0.5, 'fade (ease out) is above linear at the midpoint');
ok(near(djShapeCurve('smooth', 0.5), 0.5), 'smooth: symmetric midpoint');

// 2) NumChannel: ramp, hint, continuity when a new change arrives mid-ramp, log interpolation.
{
  const ch = new NumChannel();
  ok(ch.valueAt(0) === undefined, 'empty channel gives no value');
  ch.push(4, 1, 4, 'linear', false, 0.2);
  ok(near(ch.valueAt(0), 0.2), 'before the start: the hinted starting value');
  ok(near(ch.valueAt(4), 0.2), 'at the start');
  ok(near(ch.valueAt(6), 0.6), 'half way: linear');
  ok(near(ch.valueAt(8), 1) && near(ch.valueAt(99), 1), 'after the end: target');
  ch.push(6, 0, 2, 'linear', false, 123);
  ok(near(ch.valueAt(6), 0.6), 'continuity: new ramp starts from the current value (hint ignored)');
  ok(near(ch.valueAt(7), 0.3), 'new ramp is linear from 0.6 to 0 over 2 bars');
  ok(near(ch.valueAt(5), 0.4), 'earlier part of the old ramp is untouched');
  ch.settle(7);
  ok(near(ch.valueAt(-5), 0.3) && near(ch.valueAt(50), 0.3), 'settle freezes the current value');
}
{
  const ch = new NumChannel();
  ch.push(0, 3200, 2, 'linear', true, 200);
  ok(near(ch.valueAt(1), Math.sqrt(200 * 3200), 1e-6), 'log ramp: geometric mean at the midpoint');
  const lin = new NumChannel();
  lin.push(0, 3200, 2, 'linear', false, 200);
  ok(near(lin.valueAt(1), 1700), 'linear ramp: arithmetic mean');
}
{
  const ch = new NumChannel();
  ch.push(2, 5, 4, 'in', false, 1);
  ok(near(ch.valueAt(3), 1 + 4 * 0.0625), 'ease in at 25%: 1 + 4 * 0.25^2');
  const j = new NumChannel();
  j.push(2, 5, 4, 'jump', false, 1);
  ok(near(j.valueAt(1.999), 1) && near(j.valueAt(2), 5), 'jump is instant at c0 regardless of the length');
}

// 3) StepChannel.
{
  const ch = new StepChannel<string>('a');
  ok(ch.valueAt(10) === 'a', 'initial value');
  ch.push(4, 'b');
  ch.push(8, 'c');
  ok(ch.valueAt(3.99) === 'a' && ch.valueAt(4) === 'b' && ch.valueAt(8) === 'c', 'switches exactly at c0');
  ch.push(6, 'x'); // a later change replaces everything from c0 on
  ok(ch.valueAt(9) === 'x' && ch.valueAt(5) === 'b', 'new change drops later segments');
}

// 4) Boundaries.
ok(djNextBoundary(0.2, 1) === 1 && djNextBoundary(1, 1) === 1 && djNextBoundary(1.01, 1) === 2, 'boundary every bar');
ok(djNextBoundary(5.2, 4) === 8 && djNextBoundary(4, 4) === 4, 'boundary every 4 bars');

// 5) Staging and committing (playing at 120 BPM: 2 s per bar).
const mkDj = (cyc: number, every = 1) => {
  const dj = new DjConsole();
  dj.settings.every = every;
  dj.clock = { cyc, barSec: 2, playing: true };
  return dj;
};
{
  const dj = mkDj(3.1);
  dj.stageNum('BASS', 'lpf', 2000, 900);
  ok(dj.pendingCount() === 1 && dj.isPending('BASS', 'lpf'), 'change waits in the queue');
  ok(dj.liveNum('BASS', 'lpf', 900) === 900, 'live value unchanged while pending');
  ok(dj.shownNum('BASS', 'lpf', 900) === 2000, 'the control shows the staged value');
  ok(dj.autoCommit() === false, 'far from the boundary (1.8 s) nothing happens');
  dj.clock.cyc = 3.9; // 0.2 s before bar 4: inside the lead window but later than the minimum lead
  ok(dj.autoCommit() === true, 'inside the lead window it commits');
  ok(dj.pendingCount() === 0, 'queue is empty after commit');
  ok(near(dj.numAt('BASS', 'lpf', 3.99), 900) && near(dj.numAt('BASS', 'lpf', 4), 2000), 'takes effect exactly on bar 4');
}
{
  const dj = mkDj(3.95); // only 0.1 s to the boundary: too close, rolls over to the next bar
  dj.stageNum('BASS', 'lpf', 2000, 900);
  ok(dj.autoCommit() === false, 'too close to the boundary: wait');
  dj.clock.cyc = 4.9;
  ok(dj.autoCommit() === true, 'commits before the following boundary');
  ok(near(dj.numAt('BASS', 'lpf', 5.0), 2000) && near(dj.numAt('BASS', 'lpf', 4.99), 900), 'applied on bar 5');
}
{
  const dj = mkDj(3.1);
  dj.held.freeze = true;
  dj.stageNum('BASS', 'lpf', 2000, 900);
  dj.clock.cyc = 3.9;
  ok(dj.autoCommit() === false, 'FREEZE blocks the boundary');
  ok(dj.secondsToCommit() === null, 'frozen: no countdown');
  dj.clock.cyc = 4.9;
  ok(dj.autoCommit() === false && dj.pendingCount() === 1, 'still frozen one bar later');
  dj.held.freeze = false;
  dj.clock.cyc = 5.0;
  ok(dj.secondsToCommit() !== null && dj.secondsToCommit()! > 0, 'released: countdown to the next boundary');
  dj.clock.cyc = 5.9;
  ok(dj.autoCommit() === true && near(dj.numAt('BASS', 'lpf', 6), 2000), 'after release it lands on the next boundary (bar 6)');
}
{
  const dj = mkDj(3.1);
  dj.held.now = true;
  dj.stageNum('BASS', 'lpf', 2000, 900);
  ok(dj.pendingCount() === 0, 'NOW commits immediately');
  ok(near(dj.numAt('BASS', 'lpf', 3.1 + 0.2), 2000), 'NOW is audible within ~0.1 s');
  ok(dj.numAt('BASS', 'lpf', 3.1) === 900, 'but not retroactively');
  const dj2 = mkDj(3.1, 0);
  dj2.stageStep('LEAD', 'mute', true, false);
  ok(dj2.pendingCount() === 0 && dj2.audibleAt('LEAD', 3.5) === false, 'quantisation "instant" applies at once');
}
{
  // NOW ignores the transition: even a configured ramp is a jump
  const dj = mkDj(3.1);
  dj.settings.shape = 'linear';
  dj.settings.bars = 4;
  dj.held.now = true;
  dj.stageNum('PAD', 'room', 1, 0);
  ok(dj.numAt('PAD', 'room', 3.4) === 1, 'NOW applies a transition as an instant jump');
}
{
  // not playing: everything applies at once and is settled
  const dj = new DjConsole();
  dj.clock = { cyc: 0, barSec: 2, playing: false };
  dj.stageNum('BASS', 'lpf', 2000, 900);
  ok(dj.pendingCount() === 0 && near(dj.numAt('BASS', 'lpf', 0), 2000), 'when stopped the change applies at once');
}
{
  // reverting a control to its live value cancels the staged change; revert() clears the queue
  const dj = mkDj(3.1);
  dj.stageStep('GTR', 'amp', 'crunch', 'clean');
  dj.stageStep('GTR', 'amp', 'clean', 'clean');
  ok(dj.pendingCount() === 0, 'choosing the live option again cancels the change');
  dj.stageNum('A', 'room', 0.5, 0.2);
  dj.stageNum('A', 'room', 0.2, 0.2);
  ok(dj.pendingCount() === 0, 'dragging back to the live value cancels the change');
  dj.stageNum('A', 'room', 0.9, 0.2);
  dj.stageStep('A', 'mute', true, false);
  dj.revert();
  ok(dj.pendingCount() === 0, 'revert clears the queue');
}

// 6) Transition settings are captured per change and used on commit.
{
  const dj = mkDj(3.1);
  dj.settings.shape = 'linear';
  dj.settings.bars = 4;
  dj.stageNum('BASS', 'lpf', 2000, 1000);
  dj.settings.shape = 'in';
  dj.settings.bars = 2;
  dj.stageNum('LEAD', 'room', 1, 0);
  dj.clock.cyc = 3.9;
  dj.autoCommit();
  ok(near(dj.numAt('BASS', 'lpf', 6), 1000 * Math.sqrt(2)), 'BASS: cutoff ramps geometrically over 4 bars, half way after 2 bars');
  ok(near(dj.numAt('LEAD', 'room', 5), 0.25), 'LEAD: ease-in over 2 bars, 25% at half time');
  ok(near(dj.numAt('BASS', 'lpf', 8), 2000) && near(dj.numAt('LEAD', 'room', 6), 1), 'both reach their targets');
}
{
  const dj = mkDj(3.1);
  dj.settings.shape = 'linear';
  dj.settings.bars = 4;
  dj.stageNum('BASS', 'lpf', 3200, 200);
  dj.clock.cyc = 3.9;
  dj.autoCommit();
  ok(near(dj.numAt('BASS', 'lpf', 6), Math.sqrt(200 * 3200)), 'filter cutoff ramps geometrically');
  dj.clock.cyc = 4.1;
  dj.stageNum('BASS', 'gain', 1, 0.5);
  ok(dj.pendingCount() === 1, 'gain is staged');
}

// 7) mute / solo / sections.
{
  const dj = mkDj(0);
  ok(dj.audibleAt('A', 5) && dj.eventAllowed('A', 'intro', 5), 'untouched console lets everything through');
  dj.commitAt(4);
  dj.stageStep('A', 'mute', true, false);
  dj.commitAt(8);
  ok(dj.audibleAt('A', 7.99) && !dj.audibleAt('A', 8), 'mute starts on its bar');
  ok(dj.audibleAt('B', 9), 'other tracks are not muted');
  dj.stageStep('B', 'solo', true, false);
  dj.commitAt(12);
  ok(!dj.audibleAt('C', 12) && dj.audibleAt('B', 12) && !dj.audibleAt('A', 12), 'solo silences the rest');
  ok(dj.audibleAt('C', 11.9), 'solo starts on its bar');
  dj.stageStep('B', 'mute', true, false);
  dj.commitAt(14);
  ok(!dj.audibleAt('B', 14), 'a muted soloed track stays silent');
  dj.stageStep('C', 'sec:drop', false, true);
  dj.commitAt(16);
  ok(!dj.sectionOnAt('C', 'drop', 16) && dj.sectionOnAt('C', 'intro', 16) && dj.sectionOnAt('C', 'drop', 15), 'section mask is per section and per time');
}

// 8) applyToState on real tracks from the DSL.
{
  const code = `bpm(120)
song([2, "intro"], [2, "drop"])
$BASS: deg("0 2").scale("a:minor:2").i("bass").lpf(900)
$KICK: s("bd*4")
$GTR: chord("Am").i("guitar").amp("clean")`;
  const res = evaluateCode(code);
  const tr = (n: string) => res.tracks.find((t) => t.name === n)!;
  const dj = mkDj(0);
  const st0 = tr('BASS').resolveAtBar(0);
  ok(dj.applyToState('BASS', st0, 1, 'note') === st0, 'no overrides: same object, no copying');
  dj.stageNum('BASS', 'lpf', 2000, 900);
  dj.stageNum('BASS', 'vol', 0.5, 1);
  dj.stageStep('BASS', 'inst', 'saw', 'bass');
  dj.stageStep('GTR', 'amp', 'crunch', 'clean');
  dj.stageNum('KICK', 'vol', 0.5, 1);
  dj.commitAt(2);
  const before = dj.applyToState('BASS', st0, 1.5, 'note');
  ok(before.p.lpf === 900 || before.p.lpf === st0.p.lpf, 'before the commit the code value is used');
  const after = dj.applyToState('BASS', st0, 2.5, 'note');
  ok(after.p.lpf === 2000, 'lpf overridden');
  ok(after.inst === 'saw', 'instrument overridden');
  ok(near(after.p.gain, 0.34 * 0.5), 'volume scales the default synth gain (0.34)');
  ok(st0.p.lpf === 900 && st0.inst === 'bass' && st0.p.gain === undefined, 'the original state is never mutated');
  const g = dj.applyToState('GTR', tr('GTR').resolveAtBar(0), 3, 'note');
  ok(g.amp === 'crunch', 'amp overridden');
  const k = dj.applyToState('KICK', tr('KICK').resolveAtBar(0), 3, 'drum');
  ok(near(k.p.gain, 0.5), 'drum volume scales the default gain 1');
  ok(djDefaultGain('note', 'guitar') === 0.65 && djDefaultGain('note', 'wob') === 0.65 && djDefaultGain('drum', 'x') === 1, 'default gains');
  // section toggle uses the resolved section name
  dj.stageStep('BASS', 'sec:drop', false, true);
  dj.commitAt(4);
  const stDrop = tr('BASS').resolveAtBar(2);
  ok(stDrop.sectionName === 'drop' && !dj.eventAllowed('BASS', stDrop.sectionName, 4.5), 'drop section can be muted per track');
  ok(dj.eventAllowed('BASS', tr('BASS').resolveAtBar(0).sectionName, 4.5), 'intro is unaffected');
}

// 9) Controller with a fake engine: commit, reschedule, jump, tempo ramp, stop.
{
  class FakeAudio implements DjAudioLike {
    playing = true;
    bpm = 120;
    t = 0; // seconds since start
    reschedules = 0;
    seeks: number[] = [];
    bpmSets: number[] = [];
    bar() {
      return 240 / this.bpm;
    }
    rawCyc() {
      return this.playing ? this.t / this.bar() : null;
    }
    rescheduleAhead() {
      this.reschedules++;
    }
    setBpm(v: number) {
      this.bpm = v;
      this.bpmSets.push(v);
    }
    seekToBar(b: number) {
      this.seeks.push(b);
    }
  }
  const a = new FakeAudio();
  let ms = 0;
  const dj = new DjConsole();
  const ctl = new DjController(dj, a, () => ms);
  const run = (sec: number, dt = 0.02) => {
    for (let i = 0; i < Math.round(sec / dt); i++) {
      a.t += dt;
      ms += dt * 1000;
      ctl.step();
    }
  };
  run(1.0); // cycle 0.5
  dj.stageNum('BASS', 'lpf', 2000, 900);
  ok(dj.pendingCount() === 1, 'staged during playback');
  run(0.5);
  ok(a.reschedules === 0, 'no commit yet (boundary is 1 s away)');
  run(0.6); // t = 2.1 s: bar 1 boundary at t = 2.0 was committed ~0.3 s earlier
  ok(a.reschedules === 1 && dj.pendingCount() === 0, 'committed once, scheduler asked to rebuild');
  ok(near(dj.numAt('BASS', 'lpf', 1), 2000) && near(dj.numAt('BASS', 'lpf', 0.99), 900), 'effective exactly on bar 1');

  // freeze: nothing lands, even across several boundaries
  dj.held.freeze = true;
  dj.stageStep('LEAD', 'mute', true, false);
  run(5);
  ok(dj.pendingCount() === 1 && a.reschedules === 1, 'FREEZE keeps the queue across boundaries');
  dj.held.freeze = false;
  run(2.2);
  ok(dj.pendingCount() === 0 && a.reschedules === 2, 'released: lands on the next boundary');

  // tempo ramp (2 bars, linear) from 120 to 140
  dj.settings.shape = 'linear';
  dj.settings.bars = 2;
  dj.stageBpm(140, a.bpm);
  const bpmSetsBefore = a.bpmSets.length;
  run(8);
  ok(a.bpmSets.length > bpmSetsBefore + 3, 'tempo is stepped gradually');
  ok(near(a.bpm, 140, 0.3), `tempo arrives at the target (${a.bpm.toFixed(2)})`);
  const seq = a.bpmSets.slice(bpmSetsBefore);
  ok(seq.every((v, i) => i === 0 || v >= seq[i - 1] - 1e-9), 'tempo ramp is monotonic');

  // section jump lands on the boundary: seek is issued shortly before it
  const cycNow = a.rawCyc()!;
  dj.stageJump(8);
  ok(dj.pendingJump === 8, 'jump staged');
  a.seeks = [];
  run(6);
  ok(a.seeks.length === 1 && a.seeks[0] === 9, `jump issued once to bar 9 (1-based), got ${JSON.stringify(a.seeks)}`);
  ok(cycNow >= 0, 'sanity');

  // stop: the console settles
  dj.settings.every = 1;
  dj.stageNum('PAD', 'room', 1, 0);
  a.playing = false;
  ctl.step();
  ok(dj.pendingCount() === 0 && near(dj.numAt('PAD', 'room', 0), 1), 'a change made while stopped applies at once');
}

// 9) The overlay must be visible to the UI: track panel (mute/solo/values) and code badges.
{
  const dj = new DjConsole();
  dj.clock = { cyc: 0, barSec: 2, playing: false };
  ok(djOverlay(dj, 'A', 0) === null, 'untouched track: no overlay');
  dj.stageStep('A', 'mute', true, false);
  const o = djOverlay(dj, 'A', 0)!;
  ok(!!o && o.muted && o.silenced, 'DJ mute shows up in the overlay');
  ok(djOverlay(dj, 'B', 0) === null, 'other track untouched');
  dj.stageStep('B', 'solo', true, false);
  const a = djOverlay(dj, 'A', 0)!;
  const b = djOverlay(dj, 'B', 0)!;
  ok(a.silenced && !b.silenced && b.solo, 'solo on B silences A and is flagged on B');
  dj.stageNum('B', 'lpf', 900, 2000);
  const b2 = djOverlay(dj, 'B', 0)!;
  ok(near(b2.nums.lpf, 900), 'numeric value is visible');
  ok(b2.sig !== b.sig, 'signature changes with the value (UI re-renders)');
  ok(djOverlay(dj, 'B', 0)!.sig === b2.sig, 'signature is stable when nothing changed');
  dj.stageStep('B', 'amp', 'metal', 'clean');
  ok(djOverlay(dj, 'B', 0)!.steps.amp === 'metal', 'choice value is visible');

  const code = '$B: n("c3").lpf(slider(2000, 100, 8000)).amp("clean").res(3)\nbpm(120)';
  const ws = scanInlineWidgets(code);
  const sl = ws.find((w) => w.type === 'slider')!;
  ok(djWidgetValue(dj, 'B', sl, 0) === '900', 'slider badge shows the DJ value');
  const ampW = ws.find((w) => w.type === 'amp');
  if (ampW) ok(djWidgetValue(dj, 'B', ampW, 0) === 'metal', 'choice badge shows the DJ value');
  ok(djWidgetValue(dj, 'A', sl, 0) === null, 'other tracks are unaffected');
  dj.stageBpm(140, 120);
  const bpmW = ws.find((w) => w.type === 'bpm');
  if (bpmW) ok(djWidgetValue(dj, undefined, bpmW, 0) === '140', 'bpm badge shows the DJ tempo');
}

if (fails) {
  console.error(`${fails} DJ test(s) failed`);
  process.exit(1);
}
console.log('ALL DJ CONSOLE TESTS PASSED!');
