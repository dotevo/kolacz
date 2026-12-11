// DJ console model (pure TypeScript, no DOM, no WebAudio).
//
// The DJ console changes a running song WITHOUT touching the user's code. Every control owns a
// "channel": a list of segments in MUSICAL time (absolute cycles = bars since playback start).
// The audio scheduler asks `valueAt(cycle)` for every event it queues, so a change that starts on
// bar N is heard from exactly bar N on, no matter how far ahead the events were queued.
//
// Changes are first STAGED (pending). They are COMMITTED on the next quantisation boundary, or
// at once when "NOW" is held / quantisation is "instant", and never while "FREEZE" is held.
// A numeric change carries a transition: jump, linear, build-up (ease in), fade (ease out) or
// smooth (S-curve), spread over a number of bars.

import type { ResolvedTrackState } from './dsl';

export type DjShape = 'jump' | 'linear' | 'in' | 'out' | 'smooth';
export const DJ_SHAPES: readonly DjShape[] = ['jump', 'linear', 'in', 'out', 'smooth'];

/** Commit this far (seconds) before the boundary, so the scheduler can rebuild its queue. */
export const DJ_COMMIT_LEAD_SEC = 0.3;
/** A change staged closer than this to a boundary waits for the following one. */
export const DJ_MIN_LEAD_SEC = 0.12;
/** "NOW" commits slightly in the future (the scheduler keeps ~80 ms already materialised). */
export const DJ_NOW_LEAD_SEC = 0.1;
/** Settled channels start "in the far past". */
const PAST = -1e9;

/** Transition curve: maps progress 0..1 to value progress 0..1. */
export function djShapeCurve(shape: DjShape, x: number): number {
  const t = x <= 0 ? 0 : x >= 1 ? 1 : x;
  switch (shape) {
    case 'jump':
      return t >= 1 ? 1 : 0;
    case 'linear':
      return t;
    case 'in': // slow start, accelerating: a build-up
      return t * t;
    case 'out': // fast start, slowing down: a fade
      return 1 - (1 - t) * (1 - t);
    case 'smooth':
      return t * t * (3 - 2 * t);
  }
}

interface NumSeg {
  c0: number;
  c1: number;
  from: number;
  to: number;
  shape: DjShape;
  log: boolean;
}

/** Numeric channel with ramps. */
export class NumChannel {
  segs: NumSeg[] = [];

  has(): boolean {
    return this.segs.length > 0;
  }

  valueAt(c: number): number | undefined {
    const s = this.segs;
    if (s.length === 0) return undefined;
    if (c < s[0].c0) return s[0].from;
    let i = s.length - 1;
    while (i > 0 && s[i].c0 > c) i--;
    const g = s[i];
    if (g.c1 <= g.c0 || c >= g.c1) return g.to;
    const x = djShapeCurve(g.shape, (c - g.c0) / (g.c1 - g.c0));
    if (g.log && g.from > 0 && g.to > 0) return g.from * Math.pow(g.to / g.from, x);
    return g.from + (g.to - g.from) * x;
  }

  /** Starts a transition at cycle `c0`, continuing from whatever the channel gives there. */
  push(c0: number, to: number, durCycles: number, shape: DjShape, log: boolean, fromHint: number): void {
    const from = this.valueAt(c0) ?? fromHint;
    this.segs = this.segs.filter((g) => g.c0 < c0);
    const dur = shape === 'jump' ? 0 : Math.max(0, durCycles);
    this.segs.push({ c0, c1: c0 + dur, from, to, shape: dur > 0 ? shape : 'jump', log });
    if (this.segs.length > 48) this.segs.splice(0, this.segs.length - 48);
  }

  /** Collapses history into the value at cycle `c` (used after seeking or stopping). */
  settle(c: number): void {
    const v = this.valueAt(c);
    this.segs = v === undefined ? [] : [{ c0: PAST, c1: PAST, from: v, to: v, shape: 'jump', log: false }];
  }
}

/** Channel of discrete values (strings, booleans): always an instant switch. */
export class StepChannel<T> {
  init: T;
  segs: { c0: number; v: T }[] = [];

  constructor(init: T) {
    this.init = init;
  }

  has(): boolean {
    return this.segs.length > 0;
  }

  valueAt(c: number): T {
    let v = this.init;
    for (const g of this.segs) {
      if (g.c0 <= c) v = g.v;
      else break;
    }
    return v;
  }

  push(c0: number, v: T): void {
    this.segs = this.segs.filter((g) => g.c0 < c0);
    this.segs.push({ c0, v });
    if (this.segs.length > 48) {
      this.init = this.segs[0].v;
      this.segs.shift();
    }
  }

  settle(c: number): void {
    this.init = this.valueAt(c);
    this.segs = [];
  }
}

export interface DjClock {
  /** Absolute cycle (bars since the start, NOT wrapped by loops). */
  cyc: number;
  /** Seconds per bar. */
  barSec: number;
  playing: boolean;
}

export type DjValue = number | string | boolean;

export interface DjPending {
  track: string;
  param: string;
  kind: 'num' | 'step' | 'bpm';
  to: DjValue;
  /** The value shown as "live" when the change was staged (for display and ramp start). */
  from: DjValue;
  shape: DjShape;
  bars: number;
  log: boolean;
}

export interface DjSettings {
  /** Quantisation in bars; 0 = apply at once. */
  every: number;
  shape: DjShape;
  /** Length of numeric transitions, in bars. */
  bars: number;
}

/** Params whose perceived change is exponential: ramps interpolate in log space. */
const LOG_PARAMS = new Set(['lpf', 'hpf', 'bpf']);
/** Choice params that live directly on the resolved track state. */
export const DJ_STATE_CHOICES = ['inst', 'amp', 'cab', 'pickup', 'chord', 'arp'] as const;
/** Code method names that write a differently-named param. */
export const DJ_METHOD_ALIAS: Record<string, string> = { res: 'lpq', ts: 'screamer', i: 'inst' };

/** Default `p.gain` of the chain a track plays through (see audio.ts), so volume can scale it. */
export function djDefaultGain(kind: 'note' | 'drum', inst: string): number {
  if (kind === 'drum') return 1;
  if (inst === 'guitar' || inst === 'trem') return 0.65;
  if (inst === 'bass' || inst === 'wob' || inst === '808' || inst === 'sub') return 0.65;
  return 0.34;
}

export function djNextBoundary(cyc: number, every: number): number {
  const e = Math.max(1, every);
  return Math.ceil(cyc / e - 1e-9) * e;
}

const key = (track: string, param: string) => `${track}|${param}`;

const EMPTY_SET: ReadonlySet<string> = new Set();

export class DjConsole {
  settings: DjSettings = { every: 1, shape: 'jump', bars: 2 };
  held = { now: false, freeze: false };
  clock: DjClock = { cyc: 0, barSec: 2, playing: false };
  /** Bumped on every change, so a UI can cheaply detect "something moved". */
  version = 0;
  pending = new Map<string, DjPending>();
  /** Staged / committed section jump (target bar, 0-based). */
  pendingJump: number | null = null;
  jumpDue: { c: number; bar0: number } | null = null;

  private num = new Map<string, NumChannel>();
  private step = new Map<string, StepChannel<DjValue>>();
  private touched = new Map<string, Set<string>>();
  readonly bpmCh = new NumChannel();

  // ---------- staging ----------

  stageNum(track: string, param: string, to: number, from: number): void {
    const s = this.settings;
    const shape = this.canRamp() ? s.shape : 'jump';
    this.stage({
      track,
      param,
      kind: 'num',
      to,
      from,
      shape,
      bars: s.bars,
      log: LOG_PARAMS.has(param),
    });
  }

  stageStep(track: string, param: string, to: DjValue, from: DjValue): void {
    this.stage({ track, param, kind: 'step', to, from, shape: 'jump', bars: 0, log: false });
  }

  stageBpm(to: number, from: number): void {
    const s = this.settings;
    this.stage({
      track: '',
      param: 'bpm',
      kind: 'bpm',
      to,
      from,
      shape: this.canRamp() ? s.shape : 'jump',
      bars: s.bars,
      log: false,
    });
  }

  stageJump(bar0: number | null): void {
    this.pendingJump = this.pendingJump === bar0 ? null : bar0;
    this.version++;
  }

  private canRamp(): boolean {
    return this.settings.every !== 0 && !this.held.now;
  }

  private stage(p: DjPending): void {
    const k = key(p.track, p.param);
    const existing = this.pending.get(k);
    // Keep the very first "live" value, so reverting to it cancels the change.
    const from = existing ? existing.from : p.from;
    if (from === p.to && p.kind !== 'num') this.pending.delete(k);
    else if (p.kind === 'num' && Math.abs((from as number) - (p.to as number)) < 1e-9) this.pending.delete(k);
    else this.pending.set(k, { ...p, from });
    this.version++;
    this.autoCommit();
  }

  pendingCount(): number {
    return this.pending.size + (this.pendingJump !== null ? 1 : 0);
  }

  revert(): void {
    this.pending.clear();
    this.pendingJump = null;
    this.version++;
  }

  // ---------- committing ----------

  /** Applies all pending changes starting at cycle `c0`. */
  commitAt(c0: number): void {
    for (const p of this.pending.values()) {
      if (p.kind === 'num') {
        this.numCh(p.track, p.param).push(c0, p.to as number, p.bars, p.shape, p.log, p.from as number);
      } else if (p.kind === 'step') {
        this.stepCh(p.track, p.param, p.from).push(c0, p.to);
      } else {
        this.bpmCh.push(c0, p.to as number, p.bars, p.shape, false, p.from as number);
      }
    }
    if (this.pendingJump !== null) {
      this.jumpDue = { c: Math.max(c0, 0), bar0: this.pendingJump };
      this.pendingJump = null;
    }
    this.pending.clear();
    this.version++;
  }

  /**
   * Decides whether pending changes should start now. Call it after staging and on every
   * controller step. Returns true when something was committed (the scheduler must rebuild).
   */
  autoCommit(): boolean {
    if (this.pendingCount() === 0) return false;
    const { cyc, barSec, playing } = this.clock;
    if (!playing) {
      this.commitAt(PAST);
      return true;
    }
    if (this.held.freeze) return false;
    if (this.held.now || this.settings.every === 0) {
      this.commitAt(cyc + DJ_NOW_LEAD_SEC / barSec);
      return true;
    }
    const b = djNextBoundary(cyc + DJ_MIN_LEAD_SEC / barSec, this.settings.every);
    if ((b - cyc) * barSec <= DJ_COMMIT_LEAD_SEC + DJ_MIN_LEAD_SEC) {
      this.commitAt(b);
      return true;
    }
    return false;
  }

  /** Seconds until pending changes start (null: nothing pending / frozen / not quantised). */
  secondsToCommit(): number | null {
    if (this.pendingCount() === 0 || this.held.freeze) return null;
    const { cyc, barSec, playing } = this.clock;
    if (!playing || this.held.now || this.settings.every === 0) return 0;
    return (djNextBoundary(cyc + DJ_MIN_LEAD_SEC / barSec, this.settings.every) - cyc) * barSec;
  }

  /** Collapses all channels to their value at `c` (after a seek or when playback stops). */
  settle(c: number): void {
    for (const ch of this.num.values()) ch.settle(c);
    for (const ch of this.step.values()) ch.settle(c);
    this.bpmCh.settle(c);
    this.jumpDue = null;
    this.version++;
  }

  /** Forgets everything (new song loaded). */
  reset(): void {
    this.num.clear();
    this.step.clear();
    this.touched.clear();
    this.bpmCh.segs = [];
    this.pending.clear();
    this.pendingJump = null;
    this.jumpDue = null;
    this.version++;
  }

  // ---------- reading ----------

  private numCh(track: string, param: string): NumChannel {
    const k = key(track, param);
    let ch = this.num.get(k);
    if (!ch) {
      ch = new NumChannel();
      this.num.set(k, ch);
      this.touch(track, param);
    }
    return ch;
  }

  private stepCh(track: string, param: string, init: DjValue): StepChannel<DjValue> {
    const k = key(track, param);
    let ch = this.step.get(k);
    if (!ch) {
      ch = new StepChannel<DjValue>(init);
      this.step.set(k, ch);
      this.touch(track, param);
    }
    return ch;
  }

  private touch(track: string, param: string): void {
    let s = this.touched.get(track);
    if (!s) this.touched.set(track, (s = new Set()));
    s.add(param);
  }

  /** Parameters the DJ has ever touched on a track (empty when none). */
  touchedParams(track: string): ReadonlySet<string> {
    return this.touched.get(track) ?? EMPTY_SET;
  }

  numAt(track: string, param: string, c: number): number | undefined {
    return this.num.get(key(track, param))?.valueAt(c);
  }

  stepAt(track: string, param: string, c: number): DjValue | undefined {
    const ch = this.step.get(key(track, param));
    return ch ? ch.valueAt(c) : undefined;
  }

  bpmAt(c: number): number | undefined {
    return this.bpmCh.valueAt(c);
  }

  /** Value shown on a control: the staged value if any, otherwise the live one. */
  shownNum(track: string, param: string, fallback: number): number {
    const p = this.pending.get(key(track, param));
    if (p) return p.to as number;
    return this.numAt(track, param, this.clock.cyc) ?? fallback;
  }

  shownStep(track: string, param: string, fallback: DjValue): DjValue {
    const p = this.pending.get(key(track, param));
    if (p) return p.to;
    return this.stepAt(track, param, this.clock.cyc) ?? fallback;
  }

  liveNum(track: string, param: string, fallback: number): number {
    return this.numAt(track, param, this.clock.cyc) ?? fallback;
  }

  isPending(track: string, param: string): boolean {
    return this.pending.has(key(track, param));
  }

  /** Is the track soloed / muted at cycle c (solo of any track silences the others). */
  audibleAt(track: string, c: number): boolean {
    if (this.touched.size === 0) return true;
    if (this.stepAt(track, 'mute', c) === true) return false;
    let anySolo = false;
    let mine = false;
    for (const [name, params] of this.touched) {
      if (!params.has('solo')) continue;
      if (this.stepAt(name, 'solo', c) === true) {
        anySolo = true;
        if (name === track) mine = true;
      }
    }
    return !anySolo || mine;
  }

  sectionOnAt(track: string, section: string, c: number): boolean {
    const v = this.stepAt(track, `sec:${section}`, c);
    return v === undefined ? true : v === true;
  }

  /** One check used by the scheduler for every event. */
  eventAllowed(track: string, section: string, c: number): boolean {
    if (this.touched.size === 0) return true;
    return this.audibleAt(track, c) && this.sectionOnAt(track, section, c);
  }

  /** Returns `st` itself when the track has no numeric / choice overrides. */
  applyToState(
    track: string,
    st: ResolvedTrackState,
    c: number,
    kind: 'note' | 'drum'
  ): ResolvedTrackState {
    const params = this.touched.get(track);
    if (!params) return st;
    let out: ResolvedTrackState | null = null;
    const ensure = (): ResolvedTrackState => (out ??= { ...st, p: { ...st.p } });
    for (const param of params) {
      if (!(DJ_STATE_CHOICES as readonly string[]).includes(param)) continue;
      const v = this.stepAt(track, param, c);
      if (typeof v === 'string' && v !== (st as unknown as Record<string, unknown>)[param]) {
        (ensure() as unknown as Record<string, unknown>)[param] = v;
      }
    }
    for (const param of params) {
      if (param === 'mute' || param === 'solo' || param.startsWith('sec:')) continue;
      if ((DJ_STATE_CHOICES as readonly string[]).includes(param)) continue;
      const v = this.numAt(track, param, c);
      if (v === undefined) continue;
      if (param === 'vol') {
        const e = ensure();
        e.p.gain = (st.p.gain ?? djDefaultGain(kind, e.inst)) * v;
      } else {
        ensure().p[param] = v;
      }
    }
    return out ?? st;
  }
}

/** What the DJ overlay currently does to one track, for showing it in the track panel and code widgets. */
export interface DjOverlay {
  /** Silenced by DJ mute or by someone else's DJ solo. */
  silenced: boolean;
  /** DJ mute switch itself is on. */
  muted: boolean;
  solo: boolean;
  nums: Record<string, number>;
  steps: Record<string, string>;
  /** Compact signature: equal signatures mean the UI has nothing new to show. */
  sig: string;
}

export function djOverlay(dj: DjConsole, track: string, c: number): DjOverlay | null {
  const params = dj.touchedParams(track);
  const anyTouched = params.size > 0 || dj.audibleAt(track, c) === false;
  if (!anyTouched) return null;
  const nums: Record<string, number> = {};
  const steps: Record<string, string> = {};
  for (const p of params) {
    if (p === 'mute' || p === 'solo' || p.startsWith('sec:') || p === 'vol') continue;
    const n = dj.numAt(track, p, c);
    if (n !== undefined) nums[p] = n;
    else {
      const v = dj.stepAt(track, p, c);
      if (typeof v === 'string') steps[p] = v;
    }
  }
  const muted = dj.stepAt(track, 'mute', c) === true;
  const solo = dj.stepAt(track, 'solo', c) === true;
  const silenced = !dj.audibleAt(track, c);
  if (!muted && !solo && !silenced && Object.keys(nums).length === 0 && Object.keys(steps).length === 0) return null;
  const sig =
    `${silenced ? 1 : 0}${muted ? 1 : 0}${solo ? 1 : 0}|` +
    Object.entries(nums).map(([k, v]) => `${k}=${v.toFixed(3)}`).join(',') + '|' +
    Object.entries(steps).map(([k, v]) => `${k}=${v}`).join(',');
  return { silenced, muted, solo, nums, steps, sig };
}
