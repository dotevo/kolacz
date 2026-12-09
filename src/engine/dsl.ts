import { Pat } from './miniNotation';
import {
  VOICE_CONSTANTS,
  ResolvedVoiceConfig,
  VoiceOptions,
  VoiceNumericParamKey,
  getVoiceDefaultConfig,
  isVoiceConfigObject,
  resolveVoiceConfig,
} from './ipa';
import { Scale, midiToName } from './scales';
import {
  PARAM_RANGES,
  ParseMode,
  TrackParams,
  formatChordNameFromMidis,
  formatChordNotesSummary,
  normalizeChordToken,
  noteTokenMidi,
  parseNoteToken,
  resolveTokenMidis,
} from './dslCatalog';
import {
  ArrangePattern,
  BarCondition,
  BarFn,
  EventValueFn,
  MaybeBarFn,
  PanSource,
  PatternSource,
  SectionMap,
  SongTimeline,
  and,
  arp,
  arrange,
  chug,
  clamp01,
  filterChanged,
  filterEvery,
  filterExtreme,
  filterProb,
  gallop,
  getGenIdFactory,
  isEventValueFn,
  isPlainSectionMap,
  lookupSectionValue,
  match,
  not,
  or,
  parseBarPredicate,
  parsePanToken,
  pingpong,
  plain,
  rand,
  replace,
  rhythm,
  sampleChordPatEvent,
  sampleNumPatEvent,
  samplePanPat,
  samplePanPatEvent,
  seq,
  setGenIdFactory,
  strum,
  sweep,
  wave,
  xor,
} from './dslPatterns';

export {
  VOICE_ARCHETYPES,
  VOICE_CONSTANTS,
  VOICE_PARAM_SPECS,
  VOICE_POSITIONAL_KEYS,
  getVoiceDefaultConfig,
  getVoiceParamLabel,
  resolveVoiceConfig,
} from './ipa';
export type {
  ResolvedVoiceConfig,
  VoiceOptions,
  VoiceNumericParamKey,
  VoiceParamSpec,
} from './ipa';
export * from './dslCatalog';
export * from './dslPatterns';
export * from './dslWidgets';

export type TrackSourceKind = 'note' | 'deg' | 'chord' | 'samp';

export interface ResolvedTrackState {
  active: boolean;
  pat: Pat | null;
  localCycle: number;
  barNum: number;
  localBar: number;
  sectionName: string;
  p: TrackParams;
  sc: Scale;
  inst: string;
  amp: string;
  cab: string;
  pickup: string;
  voice: string;
  voiceCfg: ResolvedVoiceConfig;
  ipa: string | null;
  oct: number;
  fast: number;
  chord: string | null;
  arp: string | null;
}

export type VoiceSpecInput =
  | Pat
  | string
  | VoiceOptions
  | ResolvedVoiceConfig
  | SectionMap<Pat | string | VoiceOptions | ResolvedVoiceConfig>
  | BarFn<Pat | string | VoiceOptions | ResolvedVoiceConfig>;

type VisualEventResolver = (
  st: ResolvedTrackState,
  eventIdx: number,
  ph: number,
  tok: string
) => {
  val: number | undefined;
  activePat: Pat | null;
  activeLeafK: number | null;
  sourceTag: string | null;
};

type EventNumResolver = (
  st: ResolvedTrackState,
  eventIdx: number,
  ph: number,
  tok: string
) => number | undefined;

export class Track {
  readonly source: PatternSource;
  readonly sourceKind: TrackSourceKind;
  main: Pat;
  kind: 'note' | 'drum';
  private hasScaleFlag = false;
  p: TrackParams = {};
  private pFns: Record<string, BarFn<number | undefined>> = {};
  private pEventFns: Record<string, EventNumResolver> = {};
  private pVisualResolvers: Record<string, VisualEventResolver> = {};
  sc: Scale = new Scale('a', 'minor', 3);
  private scFn: BarFn<Scale> | null = null;
  private instVal = 'saw';
  private instFn: BarFn<string> | null = null;
  private ampVal = '5150';
  private ampFn: BarFn<string> | null = null;
  private cabVal = 'v30';
  private cabFn: BarFn<string> | null = null;
  private pickupVal = 'bridge';
  private pickupFn: BarFn<string> | null = null;
  private voiceVal = 'tenor';
  private voiceFn: BarFn<string> | null = null;
  private voiceCfgVal: ResolvedVoiceConfig = getVoiceDefaultConfig('tenor');
  private voiceCfgFn: BarFn<ResolvedVoiceConfig> | null = null;
  private ipaVal: string | null = null;
  private ipaFn: BarFn<string | null> | null = null;
  private octVal = 0;
  private octFn: BarFn<number> | null = null;
  fastVal = 1;
  private fastFn: BarFn<number> | null = null;
  private chordVal: string | null = null;
  private chordFn: BarFn<string | null> | null = null;
  private chordEventSpec: ((st: ResolvedTrackState, ph: number) => string | null) | null = null;
  private chordVisualResolver:
    | ((
        st: ResolvedTrackState,
        ph: number
      ) => {
        val: string | null;
        activePat: Pat | null;
        activeLeafK: number | null;
        sourceTag: string | null;
      })
    | null = null;
  private hasChordFlag = false;
  private arpVal: string | null = null;
  private arpFn: BarFn<string | null> | null = null;
  private whenFns: BarFn<boolean>[] = [];
  private unlessFns: BarFn<boolean>[] = [];
  private panEventSpec: EventNumResolver | null = null;
  private panVisualResolver: VisualEventResolver | null = null;
  private hasGuitarInstFlag = false;
  private _loopBars: number | null = null;
  private globalLoopBars: number | null = null;
  private timeline: SongTimeline | null = null;

  name = '';
  muted = false;
  block = 0;
  _now?: string;

  constructor(
    source: PatternSource,
    sourceKind: TrackSourceKind,
    globalLoopBars: number | null = null,
    timeline: SongTimeline | null = null
  ) {
    this.source = source;
    this.sourceKind = sourceKind;
    this.kind = sourceKind === 'samp' ? 'drum' : 'note';
    if (sourceKind === 'chord') {
      this.instVal = 'piano';
    }
    this.globalLoopBars = globalLoopBars;
    this.timeline = timeline;
    this.main = Track.initMainPat(source, timeline);
  }

  private static initMainPat(source: PatternSource, timeline: SongTimeline | null): Pat {
    if (source instanceof Pat) return source;
    if (typeof source === 'string') {
      const p = new Pat(source, 'x:0');
      p.isGenerated = true;
      return p;
    }
    if (source instanceof ArrangePattern) {
      return source.resolveAt(1, 0).pat ?? new Pat('~', 'arr:0');
    }
    if (isPlainSectionMap(source)) {
      const firstSec = timeline?.slots[0]?.name ?? 'intro';
      const val = lookupSectionValue(source, firstSec);
      return val instanceof Pat ? val : new Pat(String(val ?? '~'), 'map:0');
    }
    const firstSec = timeline?.slots[0]?.name ?? 'main';
    const init = source(1, 0, firstSec, 1);
    return init instanceof Pat ? init : new Pat(String(init ?? '~'), 'fn:0');
  }

  clone(overrides?: {
    source?: PatternSource;
    sourceKind?: TrackSourceKind;
    main?: Pat;
  }): Track {
    const nextKind = overrides?.sourceKind ?? this.sourceKind;
    const nextSource = overrides?.source !== undefined ? overrides.source : this.source;
    const t = new Track(nextSource, nextKind, this.globalLoopBars, this.timeline);
    if (overrides?.main) t.main = overrides.main;
    else if (overrides?.source === undefined) t.main = this.main;

    t.hasScaleFlag = this.hasScaleFlag;
    t.p = { ...this.p };
    t.pFns = { ...this.pFns };
    t.pEventFns = { ...this.pEventFns };
    t.pVisualResolvers = { ...this.pVisualResolvers };
    t.sc = this.sc;
    t.scFn = this.scFn;
    t.instVal = this.instVal;
    t.instFn = this.instFn;
    t.ampVal = this.ampVal;
    t.ampFn = this.ampFn;
    t.cabVal = this.cabVal;
    t.cabFn = this.cabFn;
    t.pickupVal = this.pickupVal;
    t.pickupFn = this.pickupFn;
    t.voiceVal = this.voiceVal;
    t.voiceFn = this.voiceFn;
    t.voiceCfgVal = this.voiceCfgVal;
    t.voiceCfgFn = this.voiceCfgFn;
    t.ipaVal = this.ipaVal;
    t.ipaFn = this.ipaFn;
    t.octVal = this.octVal;
    t.octFn = this.octFn;
    t.fastVal = this.fastVal;
    t.fastFn = this.fastFn;
    t.chordVal = this.chordVal;
    t.chordFn = this.chordFn;
    t.chordEventSpec = this.chordEventSpec;
    t.chordVisualResolver = this.chordVisualResolver;
    t.hasChordFlag = this.hasChordFlag;
    t.arpVal = this.arpVal;
    t.arpFn = this.arpFn;
    t.whenFns = [...this.whenFns];
    t.unlessFns = [...this.unlessFns];
    t.panEventSpec = this.panEventSpec;
    t.panVisualResolver = this.panVisualResolver;
    t.hasGuitarInstFlag = this.hasGuitarInstFlag;
    t._loopBars = this._loopBars;
    t.name = this.name;
    t.muted = this.muted;
    t.block = this.block;
    t._now = this._now;
    return t;
  }

  needsScale(): boolean {
    return this.sourceKind === 'deg' && !this.hasScaleFlag;
  }

  isPlayable(): boolean {
    return !this.needsScale();
  }

  get parseMode(): ParseMode {
    return this.sourceKind;
  }

  private mapPattern(
    fn: (pat: Pat, sectionName?: string) => Pat,
    overrides?: { sourceKind?: TrackSourceKind }
  ): Track {
    const src = this.source;
    let nextSource: PatternSource;
    if (src instanceof Pat) {
      nextSource = fn(src);
    } else if (typeof src === 'string') {
      nextSource = fn(new Pat(src, this.main.id));
    } else if (src instanceof ArrangePattern) {
      nextSource = new ArrangePattern(
        src.segments.map((seg, idx) => ({
          bars: seg.bars,
          source: (b, cyc, s, lb) => {
            const raw = typeof seg.source === 'function' ? seg.source(b, cyc, s, lb) : seg.source;
            if (raw === null || raw === undefined) return raw;
            const p = raw instanceof Pat ? raw : new Pat(String(raw), `arr:${src.id}:${idx}`);
            return fn(p, s);
          },
        })),
        src.id
      );
    } else if (isPlainSectionMap(src)) {
      const mapped: SectionMap<Pat | string | null | undefined> = {};
      for (const [k, v] of Object.entries(src)) {
        if (v === null || v === undefined) {
          mapped[k] = v;
        } else {
          const p = v instanceof Pat ? v : new Pat(String(v), `map:${this.block}:${k}`);
          mapped[k] = fn(p, k);
        }
      }
      nextSource = mapped;
    } else {
      nextSource = (b, cyc, s, lb) => {
        const raw = src(b, cyc, s, lb);
        if (raw === null || raw === undefined) return raw;
        const p = raw instanceof Pat ? raw : new Pat(String(raw), `fn:${this.block}`);
        return fn(p, s);
      };
    }
    return this.clone({
      source: nextSource,
      sourceKind: overrides?.sourceKind,
      main: Track.initMainPat(nextSource, this.timeline),
    });
  }

  private mapPatternBySection(
    spec:
      | Pat
      | string
      | ((pat: Pat) => Pat)
      | SectionMap<Pat | string | ((pat: Pat) => Pat) | undefined>,
    build: (pat: Pat, val: unknown) => Pat
  ): Track {
    if (isPlainSectionMap(spec)) {
      if (isPlainSectionMap(this.source)) {
        const allKeys = new Set([...Object.keys(this.source), ...Object.keys(spec)]);
        const mapped: SectionMap<Pat | string | null | undefined> = {};
        for (const secKey of allKeys) {
          if (secKey === '_' && !(secKey in this.source)) continue;
          const rawVal = lookupSectionValue(this.source, secKey);
          if (rawVal === null || rawVal === undefined) {
            mapped[secKey] = rawVal;
            continue;
          }
          const basePat =
            rawVal instanceof Pat ? rawVal : new Pat(String(rawVal), `map:${this.block}:${secKey}`);
          const sVal = lookupSectionValue(spec as Record<string, unknown>, secKey);
          mapped[secKey] = sVal !== undefined ? build(basePat, sVal) : basePat;
        }
        return this.clone({
          source: mapped,
          main: Track.initMainPat(mapped, this.timeline),
        });
      }
      const baseSrc = this.source;
      const secFn: BarFn<Pat | string | null | undefined> = (b, cyc, secName, lb) => {
        const sVal = lookupSectionValue(spec as Record<string, unknown>, secName);
        let rawBase: Pat | string | null | undefined;
        if (baseSrc instanceof Pat) rawBase = baseSrc;
        else if (typeof baseSrc === 'string') rawBase = this.main;
        else if (baseSrc instanceof ArrangePattern) rawBase = baseSrc.resolveAt(b, cyc).pat;
        else if (typeof baseSrc === 'function') rawBase = baseSrc(b, cyc, secName, lb);
        if (rawBase === null || rawBase === undefined) return rawBase;
        const p = rawBase instanceof Pat ? rawBase : new Pat(String(rawBase), this.main.id);
        return sVal !== undefined ? build(p, sVal) : p;
      };
      return this.clone({
        source: secFn,
        main: Track.initMainPat(secFn, this.timeline),
      });
    }
    return this.mapPattern((p) => build(p, spec));
  }

  pattern(
    spec:
      | ((pat: Pat) => Pat)
      | SectionMap<Pat | string | ((pat: Pat) => Pat) | undefined>
  ): Track {
    return this.mapPatternBySection(spec, (p, val) => {
      if (typeof val === 'function') {
        const res = (val as (pat: Pat) => Pat | string)(p);
        return res instanceof Pat ? res : new Pat(String(res), p.id);
      }
      if (val instanceof Pat) return val;
      return new Pat(String(val), p.id);
    });
  }

  strum(
    styleOrMap: Pat | string | SectionMap<Pat | string | undefined> = 'island',
    repeats?: number
  ): Track {
    return this.mapPatternBySection(styleOrMap, (p, val) =>
      strum(p, val as Pat | string, repeats)
    );
  }

  gallop(styleOrMap: Pat | string | SectionMap<Pat | string | undefined> = 'maiden'): Track {
    return this.mapPatternBySection(styleOrMap, (p, val) => gallop(p, val as Pat | string));
  }

  chug(styleOrMap: Pat | string | SectionMap<Pat | string | undefined> = 'sync'): Track {
    return this.mapPatternBySection(styleOrMap, (p, val) => chug(p, val as Pat | string));
  }

  match(...targets: (Pat | string)[]): Track {
    return this.mapPattern((p) => match(p, ...targets));
  }

  rhythm(keepArtic = false): Track {
    return this.mapPattern((p) => rhythm(p, keepArtic), {
      sourceKind: this.sourceKind === 'samp' ? 'deg' : this.sourceKind,
    });
  }

  plain(): Track {
    return this.mapPattern((p) => plain(p));
  }

  replace(
    fromOrMap: string | string[] | Record<string, string>,
    to?: Pat | string
  ): Track {
    return this.mapPattern((p) => replace(p, fromOrMap, to));
  }

  private extractExtremeFromTrack(mode: 'lowest' | 'highest'): Track {
    const parseMode = this.parseMode;
    if (!this.hasChordFlag && this.sourceKind !== 'chord') {
      return this.mapPattern((p) => filterExtreme(p, mode, parseMode));
    }
    const sc = this.sc;
    const baseOct = this.octVal;
    const baseChord = this.chordVal;
    const hasTrackChord = this.hasChordFlag;
    const trRef = this;

    const derived = this.mapPattern((p, secName) =>
      p.derive((evs, cycle) => {
        const out: typeof evs = [];
        const eps = 1e-6;
        const groups: (typeof evs)[] = [];
        for (const ev of evs) {
          const hit = groups.find((g) => Math.abs(g[0].t0 - ev.t0) < eps);
          if (hit) hit.push(ev);
          else groups.push([ev]);
        }
        groups.sort((a, b) => a[0].t0 - b[0].t0);

        const secState = secName ? trRef.resolveAtSection(secName, cycle) : trRef.resolveAtBar(cycle);
        const effSc = secState.sc ?? sc;
        const effOct = secState.oct ?? baseOct;

        for (const g of groups) {
          let bestMidi: number | null = null;
          let bestDir: string = '';
          let bestIpa = '';
          for (const ev of g) {
            const parsed = parseNoteToken(ev.tok, parseMode);
            if (!parsed) continue;
            if (parsed.strum && !bestDir) bestDir = parsed.strum;
            if (parsed.phoneme && !bestIpa) bestIpa = `{${parsed.phoneme}}`;
            const baseM = noteTokenMidi(parsed, effSc, 0, effOct);
            if (baseM === null) continue;
            const evChord = trRef.hasDynamicChord()
              ? trRef.resolveEventChord(secState, ev.t0)
              : secState.chord ?? baseChord;
            const midis = resolveTokenMidis(
              effSc,
              effOct,
              hasTrackChord ? evChord : null,
              parsed.deg,
              baseM,
              0,
              parsed
            );
            for (const m of midis) {
              if (bestMidi === null || (mode === 'lowest' ? m < bestMidi : m > bestMidi)) {
                bestMidi = m;
              }
            }
          }
          if (bestMidi !== null) {
            const targetNote = midiToName(bestMidi - effOct * 12).toLowerCase();
            out.push({
              ...g[0],
              tok: `${targetNote}${bestDir}${bestIpa}`,
            });
          } else {
            out.push(...g);
          }
        }
        return out;
      }),
      { sourceKind: 'note' }
    );
    derived.chordVal = null;
    derived.chordFn = null;
    derived.chordEventSpec = null;
    derived.chordVisualResolver = null;
    derived.hasChordFlag = false;
    return derived;
  }

  lowest(): Track {
    return this.extractExtremeFromTrack('lowest');
  }

  highest(): Track {
    return this.extractExtremeFromTrack('highest');
  }

  and(other: Pat | Track | string): Track {
    const otherPat = other instanceof Track ? other.main : other;
    return this.mapPattern((p) => and(p, otherPat));
  }

  or(other: Pat | Track | string): Track {
    const otherPat = other instanceof Track ? other.main : other;
    return this.mapPattern((p) => or(p, otherPat));
  }

  xor(other: Pat | Track | string): Track {
    const otherPat = other instanceof Track ? other.main : other;
    return this.mapPattern((p) => xor(p, otherPat));
  }

  not(other: Pat | Track | string): Track {
    const otherPat = other instanceof Track ? other.main : other;
    return this.mapPattern((p) => not(p, otherPat));
  }

  changed(): Track {
    return this.mapPattern((p) => filterChanged(p));
  }

  every(step: number, offset = 0): Track {
    return this.mapPattern((p) => filterEvery(p, step, offset));
  }

  prob(probability: number, seed = 0): Track {
    return this.mapPattern((p) => filterProb(p, probability, seed));
  }

  loop(bars: number): Track {
    const t = this.clone();
    const n = Math.round(+bars);
    t._loopBars = Number.isFinite(n) && n > 0 ? n : null;
    return t;
  }

  when(cond: BarCondition | number, endBar?: number): Track {
    const t = this.clone();
    if (typeof cond === 'number') {
      const a = cond;
      const b = endBar ?? cond;
      t.whenFns.push((bar) => bar >= a && bar <= b);
    } else {
      t.whenFns.push(parseBarPredicate(typeof cond !== 'function' ? String(cond) : cond));
    }
    return t;
  }

  unless(cond: BarCondition | number, endBar?: number): Track {
    const t = this.clone();
    if (typeof cond === 'number') {
      const a = cond;
      const b = endBar ?? cond;
      t.unlessFns.push((bar) => bar >= a && bar <= b);
    } else {
      t.unlessFns.push(parseBarPredicate(typeof cond !== 'function' ? String(cond) : cond));
    }
    return t;
  }

  only(...sectionNames: (Pat | string)[]): Track {
    const t = this.clone();
    const set = new Set(sectionNames.map((n) => String(n).trim()));
    t.whenFns.push((_b, _c, secName) => set.has(secName));
    return t;
  }

  skip(...sectionNames: (Pat | string)[]): Track {
    const t = this.clone();
    const set = new Set(sectionNames.map((n) => String(n).trim()));
    t.unlessFns.push((_b, _c, secName) => set.has(secName));
    return t;
  }

  private wrapStringOrMap(
    x: MaybeBarFn<Pat | string>,
    fallback: string
  ): { fn: BarFn<string> | null; init: string } {
    if (typeof x === 'function') {
      const bf = x as BarFn<Pat | string>;
      return {
        fn: (b, k, s, lb) => String(bf(b, k, s, lb) ?? fallback),
        init: String(bf(1, 0, this.timeline?.slots[0]?.name ?? 'main', 1) ?? fallback),
      };
    }
    if (isPlainSectionMap(x)) {
      const fn: BarFn<string> = (_b, _k, s) => {
        const val = lookupSectionValue(x, s);
        return val === undefined ? fallback : String(val);
      };
      return { fn, init: fn(1, 0, this.timeline?.slots[0]?.name ?? 'main', 1) };
    }
    return { fn: null, init: String(x) };
  }

  i(x: MaybeBarFn<Pat | string>): Track {
    const t = this.clone();
    const r = t.wrapStringOrMap(x, 'saw');
    t.instFn = r.fn;
    t.instVal = r.init;
    if (
      r.init === 'guitar' ||
      r.init === 'trem' ||
      typeof x === 'function' ||
      (isPlainSectionMap(x) &&
        Object.values(x).some((v) => String(v) === 'guitar' || String(v) === 'trem'))
    ) {
      t.hasGuitarInstFlag = true;
    }
    return t;
  }

  inst(x: MaybeBarFn<Pat | string>): Track {
    return this.i(x);
  }

  usesGuitar(): boolean {
    return this.hasGuitarInstFlag || this.instVal === 'guitar' || this.instVal === 'trem';
  }

  amp(x: MaybeBarFn<Pat | string>): Track {
    const t = this.clone();
    const r = t.wrapStringOrMap(x, '5150');
    t.ampFn = r.fn;
    t.ampVal = r.init;
    return t;
  }

  cab(x: MaybeBarFn<Pat | string>): Track {
    const t = this.clone();
    const r = t.wrapStringOrMap(x, 'v30');
    t.cabFn = r.fn;
    t.cabVal = r.init;
    return t;
  }

  pickup(x: MaybeBarFn<Pat | string>): Track {
    const t = this.clone();
    const r = t.wrapStringOrMap(x, 'bridge');
    t.pickupFn = r.fn;
    t.pickupVal = r.init;
    return t;
  }

  voice(x: VoiceSpecInput, ...rest: unknown[]): Track {
    const t = this.clone();
    const firstSec = t.timeline?.slots[0]?.name ?? 'main';
    if (typeof x === 'function') {
      t.voiceCfgFn = (b, k, s, lb) => {
        const res = x(b, k, s, lb);
        if (res === undefined || res === null) return getVoiceDefaultConfig('tenor');
        const spec = res instanceof Pat ? String(res) : res;
        return resolveVoiceConfig(spec as string | VoiceOptions, rest);
      };
      t.voiceFn = (b, k, s, lb) => t.voiceCfgFn!(b, k, s, lb).base;
      t.voiceCfgVal = t.voiceCfgFn(1, 0, firstSec, 1);
      t.voiceVal = t.voiceCfgVal.base;
      return t;
    }
    if (isPlainSectionMap(x) && !isVoiceConfigObject(x)) {
      t.voiceCfgFn = (_b, _k, s) => {
        const val = lookupSectionValue(x as Record<string, unknown>, s);
        if (val === undefined || val === null) return getVoiceDefaultConfig('tenor');
        const spec = val instanceof Pat ? String(val) : val;
        return resolveVoiceConfig(spec as string | VoiceOptions, rest);
      };
      t.voiceFn = (b, k, s, lb) => t.voiceCfgFn!(b, k, s, lb).base;
      t.voiceCfgVal = t.voiceCfgFn(1, 0, firstSec, 1);
      t.voiceVal = t.voiceCfgVal.base;
      return t;
    }
    t.voiceCfgFn = null;
    t.voiceFn = null;
    const spec = x instanceof Pat ? String(x) : x;
    t.voiceCfgVal = resolveVoiceConfig(spec as string | VoiceOptions, rest);
    t.voiceVal = t.voiceCfgVal.base;
    return t;
  }

  ipa(x: MaybeBarFn<Pat | string | null>): Track {
    const t = this.clone();
    if (typeof x === 'function') {
      const bf = x as BarFn<Pat | string | null>;
      t.ipaFn = (b, k, s, lb) => {
        const res = bf(b, k, s, lb);
        return res === null || res === undefined ? null : String(res);
      };
      t.ipaVal = t.ipaFn(1, 0, t.timeline?.slots[0]?.name ?? 'main', 1);
    } else if (isPlainSectionMap(x)) {
      t.ipaFn = (_b, _k, s) => {
        const res = lookupSectionValue(x, s);
        return res === null || res === undefined ? null : String(res);
      };
      t.ipaVal = t.ipaFn(1, 0, t.timeline?.slots[0]?.name ?? 'main', 1);
    } else {
      t.ipaFn = null;
      t.ipaVal = x === null ? null : String(x);
    }
    return t;
  }

  scale(a: Scale | string | BarFn<Scale | string> | SectionMap<Scale | string>, b?: string, c?: number): Track {
    const t = this.clone();
    t.hasScaleFlag = true;
    if (typeof a === 'function') {
      t.scFn = (bar, cyc, sec, lb) => {
        const res = a(bar, cyc, sec, lb);
        return res instanceof Scale ? res : mkScale(res);
      };
      t.sc = t.scFn(1, 0, t.timeline?.slots[0]?.name ?? 'main', 1);
    } else if (isPlainSectionMap(a)) {
      t.scFn = (_bar, _cyc, sec) => {
        const res = lookupSectionValue(a, sec);
        if (!res) return t.sc;
        return res instanceof Scale ? res : mkScale(res);
      };
      t.sc = t.scFn(1, 0, t.timeline?.slots[0]?.name ?? 'main', 1);
    } else {
      t.scFn = null;
      t.sc = mkScale(a, b, c);
    }
    return t;
  }

  oct(n: MaybeBarFn<number>): Track {
    const t = this.clone();
    if (typeof n === 'function') {
      const bf = n as BarFn<number>;
      t.octFn = (b, k, s, lb) => +bf(b, k, s, lb) || 0;
      t.octVal = t.octFn(1, 0, t.timeline?.slots[0]?.name ?? 'main', 1);
    } else if (isPlainSectionMap(n)) {
      t.octFn = (_b, _k, s) => {
        const v = lookupSectionValue(n, s);
        return v !== undefined ? +v || 0 : 0;
      };
      t.octVal = t.octFn(1, 0, t.timeline?.slots[0]?.name ?? 'main', 1);
    } else {
      t.octFn = null;
      t.octVal = +n || 0;
    }
    return t;
  }

  fast(n: MaybeBarFn<number>): Track {
    const t = this.clone();
    if (typeof n === 'function') {
      const bf = n as BarFn<number>;
      t.fastFn = (b, k, s, lb) => +bf(b, k, s, lb) || 1;
      t.fastVal = t.fastFn(1, 0, t.timeline?.slots[0]?.name ?? 'main', 1);
    } else if (isPlainSectionMap(n)) {
      t.fastFn = (_b, _k, s) => {
        const v = lookupSectionValue(n, s);
        return v !== undefined ? +v || 1 : 1;
      };
      t.fastVal = t.fastFn(1, 0, t.timeline?.slots[0]?.name ?? 'main', 1);
    } else {
      t.fastFn = null;
      t.fastVal = +n || 1;
    }
    return t;
  }

  slow(n: MaybeBarFn<number>): Track {
    const t = this.clone();
    if (typeof n === 'function') {
      const bf = n as BarFn<number>;
      t.fastFn = (b, k, s, lb) => 1 / (+bf(b, k, s, lb) || 1);
      t.fastVal = t.fastFn(1, 0, t.timeline?.slots[0]?.name ?? 'main', 1);
    } else if (isPlainSectionMap(n)) {
      t.fastFn = (_b, _k, s) => {
        const v = lookupSectionValue(n, s);
        return 1 / (v !== undefined ? +v || 1 : 1);
      };
      t.fastVal = t.fastFn(1, 0, t.timeline?.slots[0]?.name ?? 'main', 1);
    } else {
      t.fastFn = null;
      t.fastVal = 1 / (+n || 1);
    }
    return t;
  }

  chord(x: MaybeBarFn<Pat | string | null>): Track {
    const t = this.clone();
    t.chordFn = null;
    t.chordEventSpec = null;
    t.chordVisualResolver = null;
    if (x === null || x === undefined) {
      t.chordVal = null;
      t.hasChordFlag = false;
      return t;
    }

    const compiledMap = new Map<string, Pat>();
    const sampleDynamic = (
      rawVal: unknown,
      cyc: number,
      ph: number,
      tag: string
    ): {
      val: string | null;
      activePat: Pat | null;
      activeLeafK: number | null;
      sourceTag: string | null;
    } => {
      if (rawVal === null || rawVal === undefined) {
        return { val: null, activePat: null, activeLeafK: null, sourceTag: tag };
      }
      if (rawVal instanceof Pat) {
        const res = sampleChordPatEvent(rawVal, cyc, ph);
        return { val: res.val, activePat: rawVal, activeLeafK: res.leafK, sourceTag: tag };
      }
      const s = String(rawVal).trim();
      if (!s) return { val: null, activePat: null, activeLeafK: null, sourceTag: tag };
      if (/[\s\[\]<>*!,@]/.test(s)) {
        let p = compiledMap.get(s);
        if (!p) {
          p = new Pat(s, `chord:${tag}`);
          compiledMap.set(s, p);
        }
        const res = sampleChordPatEvent(p, cyc, ph);
        return { val: res.val, activePat: p, activeLeafK: res.leafK, sourceTag: tag };
      }
      return { val: normalizeChordToken(s), activePat: null, activeLeafK: null, sourceTag: tag };
    };

    if (typeof x === 'function') {
      const bf = x as BarFn<Pat | string | null>;
      t.hasChordFlag = true;
      t.chordFn = (b, k, s, lb) => {
        const res = bf(b, k, s, lb);
        if (res === null || res === undefined) return null;
        const rawStr = String(res).trim();
        if (/[\s\[\]<>*!,@]/.test(rawStr) || res instanceof Pat) {
          const p = res instanceof Pat ? res : new Pat(rawStr, 'chord:fn');
          return sampleChordPatEvent(p, k, 0).firstVal;
        }
        return normalizeChordToken(rawStr);
      };
      t.chordVal = t.chordFn(1, 0, t.timeline?.slots[0]?.name ?? 'main', 1);
      t.chordEventSpec = (st, ph) => {
        const raw = bf(st.barNum, st.localCycle, st.sectionName, st.localBar);
        return sampleDynamic(raw, st.localCycle, ph, 'fn').val;
      };
      t.chordVisualResolver = (st, ph) => {
        const raw = bf(st.barNum, st.localCycle, st.sectionName, st.localBar);
        return sampleDynamic(raw, st.localCycle, ph, 'fn');
      };
      return t;
    }

    if (isPlainSectionMap(x)) {
      t.hasChordFlag = true;
      t.chordFn = (_b, k, s) => {
        const res = lookupSectionValue(x, s);
        if (res === null || res === undefined) return null;
        const rawStr = String(res).trim();
        if (/[\s\[\]<>*!,@]/.test(rawStr) || res instanceof Pat) {
          const p = res instanceof Pat ? res : new Pat(rawStr, `chord:${s}`);
          return sampleChordPatEvent(p, k, 0).firstVal;
        }
        return normalizeChordToken(rawStr);
      };
      t.chordVal = t.chordFn(1, 0, t.timeline?.slots[0]?.name ?? 'main', 1);
      t.chordEventSpec = (st, ph) => {
        const res = lookupSectionValue(x, st.sectionName);
        return sampleDynamic(res, st.localCycle, ph, st.sectionName).val;
      };
      t.chordVisualResolver = (st, ph) => {
        const res = lookupSectionValue(x, st.sectionName);
        return sampleDynamic(res, st.localCycle, ph, st.sectionName);
      };
      return t;
    }

    const rawStr = String(x).trim();
    if (!rawStr) {
      t.chordVal = null;
      t.hasChordFlag = false;
      return t;
    }
    if (/[\s\[\]<>*!,@]/.test(rawStr)) {
      const pat = x instanceof Pat ? x : new Pat(rawStr, 'chord:0');
      const init = sampleChordPatEvent(pat, 0, 0);
      t.chordVal = init.firstVal;
      t.hasChordFlag = true;
      t.chordEventSpec = (st, ph) => sampleChordPatEvent(pat, st.localCycle, ph).val;
      t.chordVisualResolver = (st, ph) => {
        const res = sampleChordPatEvent(pat, st.localCycle, ph);
        return {
          val: res.val,
          activePat: pat,
          activeLeafK: res.leafK,
          sourceTag: 'pat',
        };
      };
      return t;
    }

    const norm = normalizeChordToken(rawStr);
    t.chordVal = norm;
    t.hasChordFlag = norm !== null;
    return t;
  }

  arp(x: MaybeBarFn<Pat | string | null>): Track {
    const t = this.clone();
    if (typeof x === 'function') {
      const bf = x as BarFn<Pat | string | null>;
      t.arpFn = (b, k, s, lb) => {
        const res = bf(b, k, s, lb);
        return res === null || res === undefined ? null : String(res);
      };
      t.arpVal = t.arpFn(1, 0, t.timeline?.slots[0]?.name ?? 'main', 1);
    } else if (isPlainSectionMap(x)) {
      t.arpFn = (_b, _k, s) => {
        const res = lookupSectionValue(x, s);
        return res === null || res === undefined ? null : String(res);
      };
      t.arpVal = t.arpFn(1, 0, t.timeline?.slots[0]?.name ?? 'main', 1);
    } else {
      t.arpFn = null;
      t.arpVal = x === null ? null : String(x);
    }
    return t;
  }

  gain(v: MaybeBarFn<Pat | string | number | undefined>): Track { return this.setParam('gain', v); }
  lpf(v: MaybeBarFn<Pat | string | number | undefined>): Track { return this.setParam('lpf', v); }
  hpf(v: MaybeBarFn<Pat | string | number | undefined>): Track { return this.setParam('hpf', v); }
  bpf(v: MaybeBarFn<Pat | string | number | undefined>): Track { return this.setParam('bpf', v); }
  lpq(v: MaybeBarFn<Pat | string | number | undefined>): Track { return this.setParam('lpq', v); }
  res(v: MaybeBarFn<Pat | string | number | undefined>): Track { return this.setParam('lpq', v); }
  drive(v: MaybeBarFn<Pat | string | number | undefined>): Track { return this.setParam('drive', v); }
  pm(v: MaybeBarFn<Pat | string | number | undefined>): Track { return this.setParam('pm', v); }
  gate(v: MaybeBarFn<Pat | string | number | undefined>): Track { return this.setParam('gate', v); }
  duck(v: MaybeBarFn<Pat | string | number | undefined>): Track { return this.setParam('duck', v); }
  delay(v: MaybeBarFn<Pat | string | number | undefined>): Track { return this.setParam('delay', v); }
  room(v: MaybeBarFn<Pat | string | number | undefined>): Track { return this.setParam('room', v); }
  wob(v: MaybeBarFn<Pat | string | number | undefined>): Track { return this.setParam('wob', v); }
  pan(v: PanSource | undefined): Track {
    const t = this.clone();
    if (v === undefined || v === null) {
      t.panEventSpec = null;
      t.panVisualResolver = null;
      return t.setParamInPlace('pan', undefined);
    }
    if (typeof v === 'number') {
      t.panEventSpec = null;
      t.panVisualResolver = null;
      return t.setParamInPlace('pan', v);
    }
    if (v instanceof Pat || typeof v === 'string') {
      const str = String(v).trim();
      if (/^(?:left|l|right|r|center|centre|mid|c|-?(?:\d+\.?\d*|\.\d+))$/i.test(str)) {
        const staticVal = parsePanToken(str);
        if (staticVal !== undefined) {
          t.panEventSpec = null;
          t.panVisualResolver = null;
          return t.setParamInPlace('pan', staticVal);
        }
      }
      const pat = v instanceof Pat ? v : new Pat(v, 'pan:0');
      delete t.pFns.pan;
      delete t.pEventFns.pan;
      delete t.pVisualResolvers.pan;
      t.p.pan = 0.5;
      t.panEventSpec = (st, _idx, ph) => samplePanPat(pat, st.localCycle, ph);
      t.panVisualResolver = (st, _idx, ph) => {
        const res = samplePanPatEvent(pat, st.localCycle, ph);
        return {
          val: res.val,
          activePat: pat,
          activeLeafK: res.leafK,
          sourceTag: 'pat',
        };
      };
      return t;
    }
    if (typeof v === 'function') {
      const evFn = v as EventValueFn;
      delete t.pFns.pan;
      delete t.pEventFns.pan;
      delete t.pVisualResolvers.pan;
      t.p.pan = 0.5;
      t.panEventSpec = (st, idx, ph, tok) => {
        const raw = evFn(idx, ph, st.barNum, st.sectionName, st.localBar, tok);
        return parsePanToken(raw);
      };
      t.panVisualResolver = (st, idx, ph, tok) => {
        const raw = evFn(idx, ph, st.barNum, st.sectionName, st.localBar, tok);
        return {
          val: parsePanToken(raw),
          activePat: null,
          activeLeafK: null,
          sourceTag: 'fn',
        };
      };
      return t;
    }
    if (isPlainSectionMap(v)) {
      const entries = Object.values(v);
      const isSimpleWord = (x: unknown) =>
        typeof x === 'number' ||
        ((x instanceof Pat || typeof x === 'string') &&
          /^(?:left|l|right|r|center|centre|mid|c|-?(?:\d+\.?\d*|\.\d+))$/i.test(String(x).trim()));
      if (entries.every((x) => x === undefined || isSimpleWord(x))) {
        const numericMap: SectionMap<number | undefined> = {};
        for (const [k, val] of Object.entries(v)) {
          numericMap[k] = val === undefined ? undefined : parsePanToken(val);
        }
        t.panEventSpec = null;
        t.panVisualResolver = null;
        return t.setParamInPlace('pan', numericMap);
      }
      delete t.pFns.pan;
      delete t.pEventFns.pan;
      delete t.pVisualResolvers.pan;
      t.p.pan = 0.5;
      const compiled = new Map<string, Pat>();
      const evalMapVis: VisualEventResolver = (st, idx, ph, tok) => {
        const val = lookupSectionValue(v, st.sectionName);
        if (val === undefined || val === null) {
          return { val: 0.5, activePat: null, activeLeafK: null, sourceTag: st.sectionName };
        }
        if (typeof val === 'number') {
          return {
            val: Number.isFinite(val) ? clamp01(val) : undefined,
            activePat: null,
            activeLeafK: null,
            sourceTag: st.sectionName,
          };
        }
        if (typeof val === 'function') {
          const evFn = val as EventValueFn;
          const raw = evFn(idx, ph, st.barNum, st.sectionName, st.localBar, tok);
          return {
            val: parsePanToken(raw),
            activePat: null,
            activeLeafK: null,
            sourceTag: `${st.sectionName}·fn`,
          };
        }
        const single = parsePanToken(String(val).trim());
        if (single !== undefined && !/[\s\[\]<>]/.test(String(val).trim())) {
          return {
            val: single,
            activePat: val instanceof Pat ? val : null,
            activeLeafK: val instanceof Pat ? val.p.leaves[0]?.k ?? null : null,
            sourceTag: st.sectionName,
          };
        }
        let pat = val instanceof Pat ? val : compiled.get(String(val));
        if (!pat) {
          pat = new Pat(String(val), `pan:${st.sectionName}`);
          compiled.set(String(val), pat);
        }
        const res = samplePanPatEvent(pat, st.localCycle, ph);
        return {
          val: res.val,
          activePat: pat,
          activeLeafK: res.leafK,
          sourceTag: st.sectionName,
        };
      };
      t.panEventSpec = (st, idx, ph, tok) => evalMapVis(st, idx, ph, tok).val;
      t.panVisualResolver = evalMapVis;
      return t;
    }
    return t;
  }
  vib(v: MaybeBarFn<Pat | string | number | undefined>): Track { return this.setParam('vib', v); }
  screamer(v: MaybeBarFn<Pat | string | number | undefined>): Track { return this.setParam('screamer', v); }
  ts(v: MaybeBarFn<Pat | string | number | undefined>): Track { return this.setParam('screamer', v); }
  chorus(v: MaybeBarFn<Pat | string | number | undefined>): Track { return this.setParam('chorus', v); }
  flanger(v: MaybeBarFn<Pat | string | number | undefined>): Track { return this.setParam('flanger', v); }
  phaser(v: MaybeBarFn<Pat | string | number | undefined>): Track { return this.setParam('phaser', v); }
  wah(v: MaybeBarFn<Pat | string | number | undefined>): Track { return this.setParam('wah', v); }
  tremolo(v: MaybeBarFn<Pat | string | number | undefined>): Track { return this.setParam('tremolo', v); }
  octaver(v: MaybeBarFn<Pat | string | number | undefined>): Track { return this.setParam('octaver', v); }
  comp(v: MaybeBarFn<Pat | string | number | undefined>): Track { return this.setParam('comp', v); }
  spread(v: MaybeBarFn<Pat | string | number | undefined>): Track { return this.setParam('spread', v); }
  formant(v: MaybeBarFn<Pat | string | number | undefined>): Track { return this.setParam('formant', v); }
  tense(v: MaybeBarFn<Pat | string | number | undefined>): Track { return this.setParam('tense', v); }
  breath(v: MaybeBarFn<Pat | string | number | undefined>): Track { return this.setParam('breath', v); }
  nasal(v: MaybeBarFn<Pat | string | number | undefined>): Track { return this.setParam('nasal', v); }
  growl(v: MaybeBarFn<Pat | string | number | undefined>): Track { return this.setParam('growl', v); }
  artic(v: MaybeBarFn<Pat | string | number | undefined>): Track { return this.setParam('artic', v); }

  // Hidden-in-inspector aliases (._vib(...), ._room(...), etc.)
  _when(cond: BarCondition | number, endBar?: number): Track { return this.when(cond, endBar); }
  _unless(cond: BarCondition | number, endBar?: number): Track { return this.unless(cond, endBar); }
  _only(...sectionNames: (Pat | string)[]): Track { return this.only(...sectionNames); }
  _skip(...sectionNames: (Pat | string)[]): Track { return this.skip(...sectionNames); }
  _loop(bars: number): Track { return this.loop(bars); }
  _i(x: MaybeBarFn<Pat | string>): Track { return this.i(x); }
  _inst(x: MaybeBarFn<Pat | string>): Track { return this.i(x); }
  _amp(x: MaybeBarFn<Pat | string>): Track { return this.amp(x); }
  _cab(x: MaybeBarFn<Pat | string>): Track { return this.cab(x); }
  _pickup(x: MaybeBarFn<Pat | string>): Track { return this.pickup(x); }
  _voice(x: VoiceSpecInput, ...rest: unknown[]): Track { return this.voice(x, ...rest); }
  _ipa(x: MaybeBarFn<Pat | string | null>): Track { return this.ipa(x); }
  _scale(a: Scale | string | BarFn<Scale | string> | SectionMap<Scale | string>, b?: string, c?: number): Track { return this.scale(a, b, c); }
  _oct(n: MaybeBarFn<number>): Track { return this.oct(n); }
  _fast(n: MaybeBarFn<number>): Track { return this.fast(n); }
  _slow(n: MaybeBarFn<number>): Track { return this.slow(n); }
  _chord(x: MaybeBarFn<Pat | string | null>): Track { return this.chord(x); }
  _arp(x: MaybeBarFn<Pat | string | null>): Track { return this.arp(x); }
  _gain(v: MaybeBarFn<Pat | string | number | undefined>): Track { return this.gain(v); }
  _lpf(v: MaybeBarFn<Pat | string | number | undefined>): Track { return this.lpf(v); }
  _hpf(v: MaybeBarFn<Pat | string | number | undefined>): Track { return this.hpf(v); }
  _bpf(v: MaybeBarFn<Pat | string | number | undefined>): Track { return this.bpf(v); }
  _lpq(v: MaybeBarFn<Pat | string | number | undefined>): Track { return this.lpq(v); }
  _res(v: MaybeBarFn<Pat | string | number | undefined>): Track { return this.res(v); }
  _drive(v: MaybeBarFn<Pat | string | number | undefined>): Track { return this.drive(v); }
  _pm(v: MaybeBarFn<Pat | string | number | undefined>): Track { return this.pm(v); }
  _gate(v: MaybeBarFn<Pat | string | number | undefined>): Track { return this.gate(v); }
  _duck(v: MaybeBarFn<Pat | string | number | undefined>): Track { return this.duck(v); }
  _delay(v: MaybeBarFn<Pat | string | number | undefined>): Track { return this.delay(v); }
  _room(v: MaybeBarFn<Pat | string | number | undefined>): Track { return this.room(v); }
  _wob(v: MaybeBarFn<Pat | string | number | undefined>): Track { return this.wob(v); }
  _pan(v: PanSource | undefined): Track { return this.pan(v); }
  _vib(v: MaybeBarFn<Pat | string | number | undefined>): Track { return this.vib(v); }
  _screamer(v: MaybeBarFn<Pat | string | number | undefined>): Track { return this.screamer(v); }
  _ts(v: MaybeBarFn<Pat | string | number | undefined>): Track { return this.ts(v); }
  _chorus(v: MaybeBarFn<Pat | string | number | undefined>): Track { return this.chorus(v); }
  _flanger(v: MaybeBarFn<Pat | string | number | undefined>): Track { return this.flanger(v); }
  _phaser(v: MaybeBarFn<Pat | string | number | undefined>): Track { return this.phaser(v); }
  _wah(v: MaybeBarFn<Pat | string | number | undefined>): Track { return this.wah(v); }
  _tremolo(v: MaybeBarFn<Pat | string | number | undefined>): Track { return this.tremolo(v); }
  _octaver(v: MaybeBarFn<Pat | string | number | undefined>): Track { return this.octaver(v); }
  _comp(v: MaybeBarFn<Pat | string | number | undefined>): Track { return this.comp(v); }
  _spread(v: MaybeBarFn<Pat | string | number | undefined>): Track { return this.spread(v); }
  _formant(v: MaybeBarFn<Pat | string | number | undefined>): Track { return this.formant(v); }
  _tense(v: MaybeBarFn<Pat | string | number | undefined>): Track { return this.tense(v); }
  _breath(v: MaybeBarFn<Pat | string | number | undefined>): Track { return this.breath(v); }
  _nasal(v: MaybeBarFn<Pat | string | number | undefined>): Track { return this.nasal(v); }
  _growl(v: MaybeBarFn<Pat | string | number | undefined>): Track { return this.growl(v); }
  _artic(v: MaybeBarFn<Pat | string | number | undefined>): Track { return this.artic(v); }

  private setParam(k: string, v: MaybeBarFn<Pat | string | number | undefined>): Track {
    return this.clone().setParamInPlace(k, v);
  }

  private setParamInPlace(k: string, v: MaybeBarFn<Pat | string | number | undefined>): this {
    const [lo, hi] = PARAM_RANGES[k];
    const clamp = (num: number) => Math.min(hi, Math.max(lo, num));

    delete this.pEventFns[k];
    delete this.pVisualResolvers[k];

    if (isEventValueFn(v)) {
      delete this.pFns[k];
      this.p[k] = clamp(v(0, 0, 1, this.timeline?.slots[0]?.name ?? 'main', 1, ''));
      this.pEventFns[k] = (st, idx, ph, tok) => {
        const raw = v(idx, ph, st.barNum, st.sectionName, st.localBar, tok);
        return Number.isFinite(raw) ? clamp(raw) : undefined;
      };
      this.pVisualResolvers[k] = (st, idx, ph, tok) => {
        const raw = v(idx, ph, st.barNum, st.sectionName, st.localBar, tok);
        return {
          val: Number.isFinite(raw) ? clamp(raw) : undefined,
          activePat: null,
          activeLeafK: null,
          sourceTag: 'fn',
        };
      };
      return this;
    }

    if (v instanceof Pat || typeof v === 'string') {
      const str = String(v).trim();
      const simpleNum = +str;
      if (!str.includes(' ') && !/[\[\]<>*!,@]/.test(str) && Number.isFinite(simpleNum)) {
        delete this.pFns[k];
        this.p[k] = clamp(simpleNum);
        return this;
      }
      const pat = v instanceof Pat ? v : new Pat(str, `p:${k}`);
      delete this.pFns[k];
      const init = sampleNumPatEvent(pat, 0, 0).val;
      if (init !== undefined) this.p[k] = clamp(init);
      this.pEventFns[k] = (st, _idx, ph) => {
        const val = sampleNumPatEvent(pat, st.localCycle, ph).val;
        return val !== undefined ? clamp(val) : undefined;
      };
      this.pVisualResolvers[k] = (st, _idx, ph) => {
        const res = sampleNumPatEvent(pat, st.localCycle, ph);
        return {
          val: res.val !== undefined ? clamp(res.val) : undefined,
          activePat: pat,
          activeLeafK: res.leafK,
          sourceTag: 'pat',
        };
      };
      return this;
    }

    if (typeof v === 'function') {
      const bf = v as BarFn<number | undefined>;
      this.pFns[k] = (b, cyc, sec, lb) => {
        const raw = bf(b, cyc, sec, lb);
        if (raw === undefined || raw === null) return undefined;
        const val = +raw;
        return Number.isFinite(val) ? clamp(val) : undefined;
      };
      const initRaw = bf(1, 0, this.timeline?.slots[0]?.name ?? 'main', 1);
      if (initRaw === undefined || initRaw === null) {
        delete this.p[k];
      } else {
        const init = +initRaw;
        if (Number.isFinite(init)) this.p[k] = clamp(init);
      }
      return this;
    }

    if (isPlainSectionMap(v)) {
      const entries = Object.values(v);
      const needsEventRate = entries.some(
        (x) =>
          isEventValueFn(x) ||
          x instanceof Pat ||
          (typeof x === 'string' && /[\s\[\]<>*!,@]/.test(x))
      );
      if (!needsEventRate) {
        this.pFns[k] = (b, cyc, sec, lb) => {
          const raw = lookupSectionValue(v, sec);
          if (raw === undefined || raw === null) return undefined;
          const res = typeof raw === 'function' ? (raw as BarFn<number | undefined>)(b, cyc, sec, lb) : raw;
          if (res === undefined || res === null) return undefined;
          const val = +res;
          return Number.isFinite(val) ? clamp(val) : undefined;
        };
        const initRaw = this.pFns[k](1, 0, this.timeline?.slots[0]?.name ?? 'main', 1);
        if (initRaw === undefined) delete this.p[k];
        else this.p[k] = initRaw;
        return this;
      }

      delete this.pFns[k];
      const compiled = new Map<string, Pat>();
      const evalMap: VisualEventResolver = (st, idx, ph, tok) => {
        const entry = lookupSectionValue(v, st.sectionName);
        if (entry === undefined || entry === null) {
          return { val: undefined, activePat: null, activeLeafK: null, sourceTag: st.sectionName };
        }
        if (isEventValueFn(entry)) {
          const raw = entry(idx, ph, st.barNum, st.sectionName, st.localBar, tok);
          return {
            val: Number.isFinite(raw) ? clamp(raw) : undefined,
            activePat: null,
            activeLeafK: null,
            sourceTag: `${st.sectionName}·fn`,
          };
        }
        if (typeof entry === 'function') {
          const raw = (entry as BarFn<number | undefined>)(st.barNum, st.localCycle, st.sectionName, st.localBar);
          const num = raw === undefined || raw === null ? NaN : +raw;
          return {
            val: Number.isFinite(num) ? clamp(num) : undefined,
            activePat: null,
            activeLeafK: null,
            sourceTag: st.sectionName,
          };
        }
        if (typeof entry === 'number') {
          return {
            val: Number.isFinite(entry) ? clamp(entry) : undefined,
            activePat: null,
            activeLeafK: null,
            sourceTag: st.sectionName,
          };
        }
        const str = String(entry).trim();
        const simpleNum = +str;
        if (!(entry instanceof Pat) && !/[\s\[\]<>*!,@]/.test(str) && Number.isFinite(simpleNum)) {
          return { val: clamp(simpleNum), activePat: null, activeLeafK: null, sourceTag: st.sectionName };
        }
        let pat = entry instanceof Pat ? entry : compiled.get(str);
        if (!pat) {
          pat = new Pat(str, `p:${k}:${st.sectionName}`);
          compiled.set(str, pat);
        }
        const res = sampleNumPatEvent(pat, st.localCycle, ph);
        return {
          val: res.val !== undefined ? clamp(res.val) : undefined,
          activePat: pat,
          activeLeafK: res.leafK,
          sourceTag: st.sectionName,
        };
      };
      this.pEventFns[k] = (st, idx, ph, tok) => evalMap(st, idx, ph, tok).val;
      this.pVisualResolvers[k] = evalMap;
      const initRes = evalMap(
        {
          active: true,
          pat: this.main,
          localCycle: 0,
          barNum: 1,
          localBar: 1,
          sectionName: this.timeline?.slots[0]?.name ?? 'main',
          p: this.p,
          sc: this.sc,
          inst: this.instVal,
          amp: this.ampVal,
          cab: this.cabVal,
          pickup: this.pickupVal,
          voice: this.voiceVal,
          voiceCfg: this.voiceCfgVal,
          ipa: this.ipaVal,
          oct: this.octVal,
          fast: this.fastVal,
          chord: this.chordVal,
          arp: this.arpVal,
        },
        0,
        0,
        ''
      );
      if (initRes.val !== undefined) this.p[k] = initRes.val;
      return this;
    }

    delete this.pFns[k];
    if (v === undefined || v === null) {
      delete this.p[k];
    } else {
      const num = +v;
      if (Number.isFinite(num)) this.p[k] = clamp(num);
    }
    return this;
  }

  get effectiveLoopBars(): number | null {
    return this._loopBars ?? this.globalLoopBars ?? this.timeline?.totalBars ?? null;
  }

  hasDynamicPan(): boolean {
    return this.panEventSpec !== null;
  }

  hasDynamicParams(): boolean {
    return Object.keys(this.pEventFns).length > 0;
  }

  resolveEventParams(
    st: ResolvedTrackState,
    eventIdx: number,
    ph: number,
    tok: string
  ): Partial<TrackParams> {
    const out: Partial<TrackParams> = {};
    for (const [k, fn] of Object.entries(this.pEventFns)) {
      const val = fn(st, eventIdx, ph, tok);
      if (val !== undefined) out[k] = val;
    }
    return out;
  }

  resolveEventPan(
    st: ResolvedTrackState,
    eventIdx: number,
    ph: number,
    tok: string
  ): number | undefined {
    if (this.panEventSpec) {
      return this.panEventSpec(st, eventIdx, ph, tok);
    }
    return st.p.pan;
  }

  resolvePanVisual(
    st: ResolvedTrackState,
    eventIdx: number,
    ph: number,
    tok: string
  ): {
    val: number | undefined;
    activePat: Pat | null;
    activeLeafK: number | null;
    sourceTag: string | null;
  } {
    if (this.panVisualResolver) {
      return this.panVisualResolver(st, eventIdx, ph, tok);
    }
    return {
      val: st.p.pan,
      activePat: null,
      activeLeafK: null,
      sourceTag: this.pFns.pan ? st.sectionName : null,
    };
  }

  hasChordConfig(): boolean {
    return this.hasChordFlag;
  }

  hasDynamicChord(): boolean {
    return this.chordEventSpec !== null || this.chordFn !== null;
  }

  resolveEventChord(st: ResolvedTrackState, ph: number): string | null {
    if (this.chordEventSpec) {
      return this.chordEventSpec(st, ph);
    }
    return st.chord;
  }

  resolveChordVisual(
    st: ResolvedTrackState,
    ph: number
  ): {
    val: string | null;
    activePat: Pat | null;
    activeLeafK: number | null;
    sourceTag: string | null;
  } {
    if (this.chordVisualResolver) {
      return this.chordVisualResolver(st, ph);
    }
    return {
      val: st.chord,
      activePat: null,
      activeLeafK: null,
      sourceTag: this.chordFn ? st.sectionName : null,
    };
  }

  resolveControlVisual(
    st: ResolvedTrackState,
    method: string,
    eventIdx: number,
    ph: number,
    tok: string
  ): {
    kind: 'number' | 'choice';
    numVal?: number;
    strVal?: string;
    activePat?: Pat | null;
    activeLeafK?: number | null;
    sourceTag?: string | null;
  } {
    if (method === 'pan') {
      const pv = this.resolvePanVisual(st, eventIdx, ph, tok);
      return {
        kind: 'number',
        numVal: pv.val ?? 0.5,
        activePat: pv.activePat,
        activeLeafK: pv.activeLeafK,
        sourceTag: pv.sourceTag,
      };
    }
    const key = method === 'res' ? 'lpq' : method === 'ts' ? 'screamer' : method;
    if (this.pVisualResolvers[key]) {
      const evVis = this.pVisualResolvers[key](st, eventIdx, ph, tok);
      return {
        kind: 'number',
        numVal: evVis.val ?? st.p[key],
        activePat: evVis.activePat,
        activeLeafK: evVis.activeLeafK,
        sourceTag: evVis.sourceTag,
      };
    }
    if (method === 'res') return { kind: 'number', numVal: st.p.lpq };
    if (method === 'ts') return { kind: 'number', numVal: st.p.screamer };
    if (method === 'fast') return { kind: 'number', numVal: st.fast };
    if (method === 'slow') return { kind: 'number', numVal: 1 / Math.max(0.05, st.fast) };
    if (method === 'oct') return { kind: 'number', numVal: st.oct };
    if (method === 'amp') return { kind: 'choice', strVal: st.amp };
    if (method === 'cab') return { kind: 'choice', strVal: st.cab };
    if (method === 'pickup') return { kind: 'choice', strVal: st.pickup };
    if (method === 'voice') return { kind: 'choice', strVal: st.voice };
    if (method === 'chord') {
      const cv = this.resolveChordVisual(st, ph);
      return {
        kind: 'choice',
        strVal: cv.val ?? 'off',
        activePat: cv.activePat,
        activeLeafK: cv.activeLeafK,
        sourceTag: cv.sourceTag,
      };
    }
    if (method === 'arp') return { kind: 'choice', strVal: st.arp ?? 'off' };
    if (method === 'i' || method === 'inst') return { kind: 'choice', strVal: st.inst };
    return { kind: 'number', numVal: st.p[method] };
  }

  isDynamic(): boolean {
    return (
      typeof this.source === 'function' ||
      this.source instanceof ArrangePattern ||
      isPlainSectionMap(this.source) ||
      this.whenFns.length > 0 ||
      this.unlessFns.length > 0 ||
      this.panEventSpec !== null ||
      this.chordEventSpec !== null ||
      Object.keys(this.pEventFns).length > 0 ||
      Object.keys(this.pFns).length > 0 ||
      this.scFn !== null ||
      this.instFn !== null ||
      this.ampFn !== null ||
      this.cabFn !== null ||
      this.pickupFn !== null ||
      this.voiceFn !== null ||
      this.ipaFn !== null ||
      this.octFn !== null ||
      this.chordFn !== null ||
      this.arpFn !== null
    );
  }

  resolveAtSection(secName: string, localCycle = 0): ResolvedTrackState {
    if (this.timeline) {
      const slot = this.timeline.slots.find((s) => s.name === secName);
      if (slot) {
        return this.resolveAtBar(slot.startBar - 1 + localCycle);
      }
    }
    const barNum = localCycle + 1;
    let pat: Pat | null = null;
    if (this.source instanceof Pat) pat = this.source;
    else if (typeof this.source === 'string') pat = this.main;
    else if (this.source instanceof ArrangePattern) pat = this.source.resolveAt(barNum, localCycle).pat;
    else if (isPlainSectionMap(this.source)) {
      const val = lookupSectionValue(this.source, secName);
      if (val !== null && val !== undefined) {
        pat = val instanceof Pat ? val : new Pat(String(val), `map:${this.block}:${secName}`);
      }
    } else {
      const res = this.source(barNum, localCycle, secName, barNum);
      if (res !== null && res !== undefined) {
        pat = res instanceof Pat ? res : new Pat(String(res), `fn:${this.block}`);
      }
    }
    const p: TrackParams = { ...this.p };
    for (const [k, fn] of Object.entries(this.pFns)) {
      const val = fn(barNum, localCycle, secName, barNum);
      if (val === undefined) delete p[k];
      else p[k] = val;
    }
    const baseVoiceCfg = this.voiceCfgFn
      ? this.voiceCfgFn(barNum, localCycle, secName, barNum)
      : this.voiceCfgVal;
    return {
      active: true,
      pat,
      localCycle,
      barNum,
      localBar: barNum,
      sectionName: secName,
      p,
      sc: this.scFn ? this.scFn(barNum, localCycle, secName, barNum) : this.sc,
      inst: this.instFn ? this.instFn(barNum, localCycle, secName, barNum) : this.instVal,
      amp: this.ampFn ? this.ampFn(barNum, localCycle, secName, barNum) : this.ampVal,
      cab: this.cabFn ? this.cabFn(barNum, localCycle, secName, barNum) : this.cabVal,
      pickup: this.pickupFn ? this.pickupFn(barNum, localCycle, secName, barNum) : this.pickupVal,
      voice: baseVoiceCfg.base,
      voiceCfg: baseVoiceCfg,
      ipa: this.ipaFn ? this.ipaFn(barNum, localCycle, secName, barNum) : this.ipaVal,
      oct: this.octFn ? this.octFn(barNum, localCycle, secName, barNum) : this.octVal,
      fast: this.fastFn ? this.fastFn(barNum, localCycle, secName, barNum) : this.fastVal,
      chord: this.chordFn ? this.chordFn(barNum, localCycle, secName, barNum) : this.chordVal,
      arp: this.arpFn ? this.arpFn(barNum, localCycle, secName, barNum) : this.arpVal,
    };
  }

  resolveAtBar(rawCycle: number): ResolvedTrackState {
    const songLoopLen = this.globalLoopBars ?? this.timeline?.totalBars ?? null;
    const barNum = songLoopLen
      ? (((rawCycle % songLoopLen) + songLoopLen) % songLoopLen) + 1
      : Math.max(1, rawCycle + 1);

    const secInfo = this.timeline
      ? this.timeline.atBar(barNum)
      : { name: 'main', localBar: barNum, localCycle: rawCycle, slotIndex: 0 };

    let active = true;
    for (const fn of this.whenFns) {
      if (!fn(barNum, rawCycle, secInfo.name, secInfo.localBar)) {
        active = false;
        break;
      }
    }
    if (active) {
      for (const fn of this.unlessFns) {
        if (fn(barNum, rawCycle, secInfo.name, secInfo.localBar)) {
          active = false;
          break;
        }
      }
    }

    let pat: Pat | null = null;
    let localCycle = this._loopBars
      ? (((rawCycle % this._loopBars) + this._loopBars) % this._loopBars)
      : this.timeline
      ? secInfo.localCycle
      : rawCycle;

    if (active) {
      if (this.source instanceof Pat) {
        pat = this.source;
      } else if (typeof this.source === 'string') {
        pat = this.main;
      } else if (this.source instanceof ArrangePattern) {
        const res = this.source.resolveAt(barNum, rawCycle);
        pat = res.pat;
        localCycle = res.localCycle;
      } else if (isPlainSectionMap(this.source)) {
        const val = lookupSectionValue(this.source, secInfo.name);
        if (val !== null && val !== undefined) {
          if (val instanceof Pat) {
            pat = val;
          } else {
            pat = new Pat(String(val), `map:${this.block}:${secInfo.name}`);
            pat.isGenerated = true;
          }
        }
      } else {
        const res = this.source(barNum, rawCycle, secInfo.name, secInfo.localBar);
        if (res !== null && res !== undefined) {
          if (res instanceof Pat) {
            pat = res;
          } else {
            pat = new Pat(String(res), `fn:${this.block}`);
            pat.isGenerated = true;
          }
        }
      }
    }

    const p: TrackParams = { ...this.p };
    for (const [k, fn] of Object.entries(this.pFns)) {
      const val = fn(barNum, rawCycle, secInfo.name, secInfo.localBar);
      if (val === undefined) delete p[k];
      else p[k] = val;
    }

    const baseVoiceCfg = this.voiceCfgFn
      ? this.voiceCfgFn(barNum, rawCycle, secInfo.name, secInfo.localBar)
      : this.voiceCfgVal;
    const hasTrackVoiceOverrides =
      p.formant !== undefined ||
      p.tense !== undefined ||
      p.breath !== undefined ||
      p.nasal !== undefined ||
      p.growl !== undefined ||
      p.artic !== undefined ||
      p.vib !== undefined;
    const voiceCfg = hasTrackVoiceOverrides
      ? resolveVoiceConfig(baseVoiceCfg, [], p as Partial<Record<VoiceNumericParamKey, number | undefined>>)
      : baseVoiceCfg;

    return {
      active,
      pat,
      localCycle,
      barNum,
      localBar: secInfo.localBar,
      sectionName: secInfo.name,
      p,
      sc: this.scFn ? this.scFn(barNum, rawCycle, secInfo.name, secInfo.localBar) : this.sc,
      inst: this.instFn ? this.instFn(barNum, rawCycle, secInfo.name, secInfo.localBar) : this.instVal,
      amp: this.ampFn ? this.ampFn(barNum, rawCycle, secInfo.name, secInfo.localBar) : this.ampVal,
      cab: this.cabFn ? this.cabFn(barNum, rawCycle, secInfo.name, secInfo.localBar) : this.cabVal,
      pickup: this.pickupFn
        ? this.pickupFn(barNum, rawCycle, secInfo.name, secInfo.localBar)
        : this.pickupVal,
      voice: voiceCfg.base,
      voiceCfg,
      ipa: this.ipaFn
        ? this.ipaFn(barNum, rawCycle, secInfo.name, secInfo.localBar)
        : this.ipaVal,
      oct: this.octFn ? this.octFn(barNum, rawCycle, secInfo.name, secInfo.localBar) : this.octVal,
      fast: this.fastFn ? this.fastFn(barNum, rawCycle, secInfo.name, secInfo.localBar) : this.fastVal,
      chord: this.chordFn
        ? this.chordFn(barNum, rawCycle, secInfo.name, secInfo.localBar)
        : this.chordVal,
      arp: this.arpFn
        ? this.arpFn(barNum, rawCycle, secInfo.name, secInfo.localBar)
        : this.arpVal,
    };
  }
}

export function mkScale(a: Scale | string, b?: string, c?: number): Scale {
  if (a instanceof Scale) return a;
  const sa = String(a);
  if (b === undefined) {
    const parts = sa.split(/[:\s]+/);
    return new Scale(parts[0], parts[1], parts[2] !== undefined ? +parts[2] : 3);
  }
  return new Scale(sa, String(b), c ?? 3);
}

export interface CodeSection {
  index: number;
  text: string;
  startOffset: number;
  endOffset: number;
  startLine: number;
  endLine: number;
  err: string | null;
  trackName?: string;
  scaleVarName?: string;
  scale?: Scale;
}

export interface AutoModConfig {
  step: number;
  bars: number;
}

export interface GhostBinding {
  sectionIndex: number;
  line: number;
  kind: 'var' | 'fn' | 'track' | 'mapKey';
  name: string;
  value?: unknown;
  trackBlock?: number;
  mapKey?: string;
  showGhost: boolean;
}

export interface EvalResult {
  sections: CodeSection[];
  tracks: Track[];
  bpm: number | null;
  meterNum: number;
  meterDen: number;
  mod: AutoModConfig | null;
  songLoopBars: number | null;
  timeline: SongTimeline | null;
  bindings: GhostBinding[];
}

function updateDelimiters(line: string, state: { brace: number; paren: number }): void {
  let inStr = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (!inStr && ch === '/' && line[i + 1] === '/') break;
    if (ch === '"' && line[i - 1] !== '\\') {
      inStr = !inStr;
      continue;
    }
    if (inStr) continue;
    if (ch === '{') state.brace++;
    else if (ch === '}') state.brace = Math.max(0, state.brace - 1);
    else if (ch === '(') state.paren++;
    else if (ch === ')') state.paren = Math.max(0, state.paren - 1);
  }
}

export function splitSections(src: string): CodeSection[] {
  const lines = src.split('\n');
  const sections: CodeSection[] = [];
  let curLines: string[] = [];
  let curStartLine = 0;
  let curStartOffset = 0;
  let offset = 0;
  let pendingLeading: { line: string; lineIdx: number; offset: number }[] = [];
  const depth = { brace: 0, paren: 0 };

  const flush = (endOffset: number, endLine: number) => {
    if (curLines.length === 0) return;
    sections.push({
      index: sections.length,
      text: curLines.join('\n'),
      startOffset: curStartOffset,
      endOffset,
      startLine: curStartLine,
      endLine,
      err: null,
    });
    curLines = [];
    depth.brace = 0;
    depth.paren = 0;
  };

  for (let li = 0; li < lines.length; li++) {
    const line = lines[li];
    const inNestedBlock = depth.brace > 0 || depth.paren > 0;
    const isStart =
      !inNestedBlock &&
      /^(_?\$\w+:|const\s|let\s|var\s|bpm\s*\(|meter\s*\(|modulate\s*\(|songBars\s*\(|song\s*\(|function\s)/.test(
        line
      );
    const isBlankOrComment = !line.trim() || /^\s*\/\//.test(line);

    if (isStart) {
      if (curLines.length > 0) {
        flush(offset - 1, li - 1);
      }
      if (pendingLeading.length > 0) {
        curStartLine = pendingLeading[0].lineIdx;
        curStartOffset = pendingLeading[0].offset;
        curLines = [...pendingLeading.map((p) => p.line), line];
        pendingLeading = [];
      } else {
        curStartLine = li;
        curStartOffset = offset;
        curLines = [line];
      }
      updateDelimiters(line, depth);
    } else if (isBlankOrComment && !inNestedBlock) {
      if (curLines.length > 0 && line.trim() === '') {
        flush(offset - 1, li - 1);
        pendingLeading.push({ line, lineIdx: li, offset });
      } else if (curLines.length > 0) {
        curLines.push(line);
      } else {
        pendingLeading.push({ line, lineIdx: li, offset });
      }
    } else {
      if (curLines.length > 0) {
        curLines.push(...pendingLeading.map((p) => p.line), line);
        pendingLeading = [];
      } else if (pendingLeading.length > 0) {
        curStartLine = pendingLeading[0].lineIdx;
        curStartOffset = pendingLeading[0].offset;
        curLines = [...pendingLeading.map((p) => p.line), line];
        pendingLeading = [];
      } else {
        curStartLine = li;
        curStartOffset = offset;
        curLines = [line];
      }
      updateDelimiters(line, depth);
    }
    offset += line.length + 1;
  }

  if (curLines.length > 0) {
    flush(src.length, lines.length - 1);
  } else if (pendingLeading.length > 0 && sections.length === 0) {
    sections.push({
      index: 0,
      text: pendingLeading.map((p) => p.line).join('\n'),
      startOffset: 0,
      endOffset: src.length,
      startLine: 0,
      endLine: lines.length - 1,
      err: null,
    });
  }

  return sections;
}

const STR_OR_COMMENT = /\/\/[^\n]*|"(?:[^"\\\n]|\\.)*"/g;

function transformSection(text: string, bi: number): string {
  let strIdx = 0;
  let code = text.replace(STR_OR_COMMENT, (m) =>
    m[0] === '/' ? m : `__m(${bi},${strIdx++},${m})`
  );
  code = code.replace(
    /(===|!==|==|!=|\bcase)\s*__m\(\d+,\d+,("(?:[^"\\\n]|\\.)*")\)/g,
    '$1 $2'
  );
  code = code.replace(
    /__m\(\d+,\d+,("(?:[^"\\\n]|\\.)*")\)\s*(===|!==|==|!=)/g,
    '$1 $2'
  );
  code = code.replace(/^(\s*)(?:const|let|var)\s+(\w+)\s*=/gm, '$1G.$2=');
  code = code.replace(/^(\s*)function\s+(\w+)\s*\(/gm, '$1G.$2=function(');
  const trackHeader = /(^|\n)\s*(_?)\$(\w+):/.exec(code);
  if (trackHeader) {
    const rest = code.slice(trackHeader.index + trackHeader[0].length).replace(/;\s*$/, '');
    code =
      code.slice(0, trackHeader.index) +
      `${trackHeader[1]}__t("${trackHeader[3]}",${!!trackHeader[2]},\n${rest}\n)`;
  }
  return code;
}

function lineOffsetInText(text: string, idx: number): number {
  let ln = 0;
  for (let i = 0; i < idx && i < text.length; i++) {
    if (text[i] === '\n') ln++;
  }
  return ln;
}

function skipQuotedLiteral(text: string, pos: number): number {
  const quote = text[pos];
  if (quote !== '"' && quote !== "'" && quote !== '`') return -1;
  let i = pos + 1;
  while (i < text.length) {
    const ch = text[i];
    if (ch === '\\') {
      i += 2;
      continue;
    }
    if (quote === '`' && ch === '$' && text[i + 1] === '{') {
      i = scanBalancedEnd(text, i + 1, '{', '}') + 1;
      continue;
    }
    if (ch === quote) return i + 1;
    i++;
  }
  return text.length;
}

function skipWsAndComments(text: string, pos: number): number {
  let i = pos;
  while (i < text.length) {
    const ch = text[i];
    if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') {
      i++;
    } else if (ch === '/' && text[i + 1] === '/') {
      const nl = text.indexOf('\n', i + 2);
      i = nl < 0 ? text.length : nl + 1;
    } else if (ch === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2);
      i = end < 0 ? text.length : end + 2;
    } else {
      break;
    }
  }
  return i;
}

function scanBalancedEnd(
  text: string,
  openIdx: number,
  openChar: string,
  closeChar: string
): number {
  let depth = 0;
  let i = openIdx;
  while (i < text.length) {
    const qEnd = skipQuotedLiteral(text, i);
    if (qEnd > 0) {
      i = qEnd;
      continue;
    }
    const ch = text[i];
    if (ch === '/' && (text[i + 1] === '/' || text[i + 1] === '*')) {
      i = skipWsAndComments(text, i);
      continue;
    }
    if (ch === openChar) depth++;
    else if (ch === closeChar) {
      depth--;
      if (depth === 0) return i;
    }
    i++;
  }
  return text.length - 1;
}

function findTrackSourceCall(
  text: string
): { kwOffset: number; afterParenOffset: number } | null {
  let i = 0;
  let depth = 0;
  while (i < text.length) {
    const qEnd = skipQuotedLiteral(text, i);
    if (qEnd > 0) {
      i = qEnd;
      continue;
    }
    const ch = text[i];
    if (ch === '/' && (text[i + 1] === '/' || text[i + 1] === '*')) {
      i = skipWsAndComments(text, i);
      continue;
    }
    if (ch === '{' || ch === '[' || ch === '(') {
      depth++;
      i++;
      continue;
    }
    if (ch === '}' || ch === ']' || ch === ')') {
      depth = Math.max(0, depth - 1);
      i++;
      continue;
    }
    if (depth === 0 && (ch === 'n' || ch === 'd' || ch === 's' || ch === 'c')) {
      const prev = i > 0 ? text[i - 1] : '';
      if (!/[a-zA-Z0-9_$.]/.test(prev)) {
        const sub = text.slice(i);
        const m = /^(note|n|deg|d|samp|s|chord|c)\s*\(/.exec(sub);
        if (m) {
          return { kwOffset: i, afterParenOffset: i + m[0].length };
        }
      }
    }
    i++;
  }
  return null;
}

function findMapObjectRange(
  text: string,
  anchorPos: number
): { start: number; end: number } | null {
  let pos = skipWsAndComments(text, anchorPos);
  if (text.startsWith('parts', pos) && !/[a-zA-Z0-9_$]/.test(text[pos + 5] ?? '')) {
    const afterParts = skipWsAndComments(text, pos + 5);
    if (text[afterParts] === '(') {
      pos = skipWsAndComments(text, afterParts + 1);
    }
  }
  if (text[pos] !== '{') return null;
  const end = scanBalancedEnd(text, pos, '{', '}');
  return { start: pos, end };
}

function stripCommentsPreserveStrings(expr: string): string {
  return expr
    .replace(/("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (_, str) => str ?? '')
    .trim();
}

function collectMapKeyBindings(
  secText: string,
  startLine: number,
  secIdx: number,
  mapObj: Record<string, unknown>,
  trackBlock: number | undefined,
  out: GhostBinding[],
  anchorPos: number
): void {
  const range = findMapObjectRange(secText, anchorPos);
  if (!range) return;

  let i = range.start + 1;
  while (i < range.end) {
    i = skipWsAndComments(secText, i);
    while (i < range.end && secText[i] === ',') {
      i = skipWsAndComments(secText, i + 1);
    }
    if (i >= range.end) break;

    const keyOffset = i;
    let key: string | null = null;
    if (secText[i] === '"' || secText[i] === "'") {
      const qEnd = skipQuotedLiteral(secText, i);
      if (qEnd > i + 1) {
        key = secText.slice(i + 1, qEnd - 1);
        i = qEnd;
      }
    } else {
      const km = /^[a-zA-Z_$][\w$]*/.exec(secText.slice(i));
      if (km) {
        key = km[0];
        i += km[0].length;
      }
    }

    i = skipWsAndComments(secText, i);
    if (!key || secText[i] !== ':') {
      let d = 0;
      while (i < range.end) {
        const qEnd = skipQuotedLiteral(secText, i);
        if (qEnd > 0) {
          i = qEnd;
          continue;
        }
        if (secText[i] === '/' && (secText[i + 1] === '/' || secText[i + 1] === '*')) {
          i = skipWsAndComments(secText, i);
          continue;
        }
        const ch = secText[i];
        if (ch === '{' || ch === '[' || ch === '(') d++;
        else if (ch === '}' || ch === ']' || ch === ')') d = Math.max(0, d - 1);
        else if (ch === ',' && d === 0) {
          i++;
          break;
        }
        i++;
      }
      continue;
    }

    i++; // skip ':'
    const valStart = i;
    let dBrace = 0;
    let dParen = 0;
    let dBracket = 0;
    while (i < range.end) {
      const qEnd = skipQuotedLiteral(secText, i);
      if (qEnd > 0) {
        i = qEnd;
        continue;
      }
      if (secText[i] === '/' && (secText[i + 1] === '/' || secText[i + 1] === '*')) {
        i = skipWsAndComments(secText, i);
        continue;
      }
      const ch = secText[i];
      if (ch === '{') dBrace++;
      else if (ch === '}') dBrace = Math.max(0, dBrace - 1);
      else if (ch === '(') dParen++;
      else if (ch === ')') dParen = Math.max(0, dParen - 1);
      else if (ch === '[') dBracket++;
      else if (ch === ']') dBracket = Math.max(0, dBracket - 1);
      else if (ch === ',' && dBrace === 0 && dParen === 0 && dBracket === 0) {
        break;
      }
      i++;
    }
    const valEnd = i;
    if (i < range.end && secText[i] === ',') i++;

    if (!(key in mapObj)) continue;
    const valClean = stripCommentsPreserveStrings(secText.slice(valStart, valEnd));
    if (
      /^"(?:[^"\\\n]|\\.)*"$/.test(valClean) ||
      /^'(?:[^'\\\n]|\\.)*'$/.test(valClean) ||
      /^-?(?:\d+\.?\d*|\.\d+)$/.test(valClean) ||
      /^(?:true|false|null|undefined)$/.test(valClean)
    ) {
      continue;
    }

    const rawVal = mapObj[key];
    let val: unknown = rawVal;
    if (typeof rawVal === 'string') {
      const p = new Pat(
        rawVal,
        trackBlock !== undefined ? `map:${trackBlock}:${key}` : `map:${secIdx}:${key}`
      );
      p.isGenerated = true;
      val = p;
    }
    out.push({
      sectionIndex: secIdx,
      line: startLine + lineOffsetInText(secText, keyOffset),
      kind: 'mapKey',
      name: key,
      mapKey: key,
      value: val,
      trackBlock,
      showGhost: true,
    });
  }
}

const sectionFnCache = new Map<string, (G: Record<string, unknown>) => void>();
const MAX_SECTION_FN_CACHE = 300;

export function evaluateCode(src: string, prevTracks: Track[] = []): EvalResult {
  const sections = splitSections(src);
  const tracks: Track[] = [];
  const bindings: GhostBinding[] = [];
  let detectedBpm: number | null = null;
  let detectedMeterNum = 4;
  let detectedMeterDen = 4;
  let detectedMod: AutoModConfig | null = null;
  let detectedLoopBars: number | null = null;
  let detectedTimeline: SongTimeline | null = null;
  let curBlock = 0;
  let localGenSeq = 0;

  const prevFactory = getGenIdFactory();
  setGenIdFactory(() => `gen:${localGenSeq++}`);

  const makeProducer = (targetKind: TrackSourceKind) => (p: PatternSource | Track) => {
    if (p instanceof Track) {
      return p.clone({
        sourceKind: targetKind,
      });
    }
    return new Track(p, targetKind, detectedLoopBars, detectedTimeline);
  };

  const G: Record<string, unknown> = {
    ...VOICE_CONSTANTS,
    note: makeProducer('note'),
    n: makeProducer('note'),
    deg: makeProducer('deg'),
    d: makeProducer('deg'),
    samp: makeProducer('samp'),
    s: makeProducer('samp'),
    chord: makeProducer('chord'),
    c: makeProducer('chord'),
    arrange,
    parts: (m: SectionMap<Pat | string | null | undefined>) => m,
    song: (...entries: [number, Pat | string][]) => {
      detectedTimeline = new SongTimeline(entries);
      detectedLoopBars = detectedTimeline.totalBars;
      return detectedTimeline;
    },
    scale: mkScale,
    slider: (v: number) => +v,
    choose: (i: number, ...opts: unknown[]) => String(opts[i] ?? opts[0] ?? ''),
    pingpong,
    wave,
    sweep,
    rand,
    arp,
    strum,
    gallop,
    chug,
    seq,
    and,
    or,
    xor,
    not,
    match,
    rhythm,
    plain,
    replace,
    bpm: (v: number) => {
      const n = +v;
      if (Number.isFinite(n)) detectedBpm = Math.max(40, Math.min(260, n));
    },
    meter: (beats: number, unit = 4) => {
      const n = Math.round(+beats);
      const u = Math.round(+unit);
      if (Number.isFinite(n) && n >= 1 && n <= 16) detectedMeterNum = n;
      if (u === 2 || u === 4 || u === 8 || u === 16) detectedMeterDen = u;
    },
    songBars: (n: number) => {
      const bars = Math.round(+n);
      if (Number.isFinite(bars) && bars > 0) detectedLoopBars = bars;
    },
    modulate: (step: number, bars = 8) => {
      const st = +step;
      const br = Math.max(1, +bars || 8);
      if (Number.isFinite(st) && st !== 0) {
        detectedMod = { step: st, bars: br };
      }
    },
    __m: (b: number, i: number, s: string) => new Pat(s, `${b}:${i}`),
    __t: (name: string, mute: boolean, tr: unknown) => {
      if (!(tr instanceof Track)) {
        throw new Error(`${name}: expected note(), deg(), chord(), or s()`);
      }
      const next = tr.clone();
      next.name = name;
      next.muted = mute;
      next.block = curBlock;
      if (
        next.main.id === 'x:0' ||
        next.main.id === 'arr:0' ||
        next.main.id === 'map:0' ||
        next.main.id === 'fn:0'
      ) {
        next.main.id = `trk:${curBlock}`;
      }
      tracks.push(next);
    },
  };

  try {
    sections.forEach((sec, bi) => {
      curBlock = bi;
      const beforeCount = tracks.length;
      try {
        const js = transformSection(sec.text, bi);
        const body = `with(G){${js}\n}`;
        let fn = sectionFnCache.get(body);
        if (!fn) {
          fn = new Function('G', body) as (G: Record<string, unknown>) => void;
          if (sectionFnCache.size >= MAX_SECTION_FN_CACHE) {
            const firstKey = sectionFnCache.keys().next().value;
            if (firstKey !== undefined) sectionFnCache.delete(firstKey);
          }
          sectionFnCache.set(body, fn);
        }
        fn(G);
        const added = tracks.find((t) => t.block === bi);
        if (added) {
          sec.trackName = added.name;
          if (added.kind === 'note') {
            sec.scale = added.sc;
          }
          const cleanSec = sec.text.replace(/\/\/[^\n]*/g, '');
          const srcCall = findTrackSourceCall(sec.text);
          const kwOffset = srcCall ? srcCall.kwOffset : 0;
          const patLine = sec.startLine + lineOffsetInText(sec.text, kwOffset);
          const isPlainLiteralCall =
            added.source instanceof Pat &&
            !added.source.isGenerated &&
            !added.source.hasFilters() &&
            !added.source.cycleGen &&
            added.source.id.startsWith(`${bi}:`) &&
            /(?:^|[:=\s])(?:note|n|deg|d|samp|s|chord|c)\s*\(\s*"(?:[^"\\\n]|\\.)*"\s*\)/.test(cleanSec);
          const showTrackChordGhost = added.kind === 'note' && added.hasChordConfig();
          const showNeedsScale = added.needsScale();

          bindings.push({
            sectionIndex: bi,
            line: patLine,
            kind: 'track',
            name: added.name,
            value: added.source,
            trackBlock: added.block,
            showGhost: !isPlainLiteralCall || showTrackChordGhost || showNeedsScale,
          });

          if (isPlainSectionMap(added.source) && srcCall) {
            collectMapKeyBindings(
              sec.text,
              sec.startLine,
              bi,
              added.source,
              added.block,
              bindings,
              srcCall.afterParenOffset
            );
          }
        } else {
          const decl = /^\s*(?:const|let|var)\s+(\w+)\s*=/m.exec(sec.text);
          if (decl && G[decl[1]] instanceof Scale) {
            sec.scaleVarName = decl[1];
            sec.scale = G[decl[1]] as Scale;
          }

          const varRe = /^[ \t]*(?:const|let|var)\s+(\w+)\s*=([^\n]*)/gm;
          let vm: RegExpExecArray | null;
          while ((vm = varRe.exec(sec.text))) {
            const varName = vm[1];
            const val = G[varName];
            const line = sec.startLine + lineOffsetInText(sec.text, vm.index);
            const rhsClean = vm[2].replace(/\/\/[^\n]*/, '').trim();
            const isPlainStrRhs = /^"(?:[^"\\\n]|\\.)*"\s*;?\s*$/.test(rhsClean);

            if (val instanceof Pat) {
              const showGhost = val.isGenerated || val.hasFilters() || !isPlainStrRhs;
              bindings.push({
                sectionIndex: bi,
                line,
                kind: 'var',
                name: varName,
                value: val,
                showGhost,
              });
            } else if (val instanceof Track) {
              bindings.push({
                sectionIndex: bi,
                line,
                kind: 'var',
                name: varName,
                value: val,
                showGhost: true,
              });
            } else if (val instanceof ArrangePattern || typeof val === 'function') {
              bindings.push({
                sectionIndex: bi,
                line,
                kind: 'var',
                name: varName,
                value: val,
                showGhost: true,
              });
            } else if (isPlainSectionMap(val)) {
              bindings.push({
                sectionIndex: bi,
                line,
                kind: 'var',
                name: varName,
                value: val,
                showGhost: true,
              });
              const eqOffset = vm.index + vm[0].indexOf('=') + 1;
              collectMapKeyBindings(sec.text, sec.startLine, bi, val, undefined, bindings, eqOffset);
            } else if (
              typeof val === 'string' &&
              !isPlainStrRhs &&
              !/^'[^']*'\s*;?\s*$/.test(rhsClean) &&
              val.trim().length > 0
            ) {
              const p = new Pat(val, `var:${bi}:${varName}`);
              p.isGenerated = true;
              bindings.push({
                sectionIndex: bi,
                line,
                kind: 'var',
                name: varName,
                value: p,
                showGhost: true,
              });
            }
          }

          const fnRe = /^[ \t]*function\s+(\w+)\s*\(/gm;
          let fm: RegExpExecArray | null;
          while ((fm = fnRe.exec(sec.text))) {
            const fnName = fm[1];
            const val = G[fnName];
            if (typeof val === 'function') {
              bindings.push({
                sectionIndex: bi,
                line: sec.startLine + lineOffsetInText(sec.text, fm.index),
                kind: 'fn',
                name: fnName,
                value: val,
                showGhost: true,
              });
            }
          }
        }
      } catch (e) {
        sec.err = e instanceof Error ? e.message : String(e);
        tracks.length = beforeCount;
        prevTracks
          .filter((t) => t.block === bi)
          .forEach((t) => {
            tracks.push(t);
          });
      }
    });
  } finally {
    setGenIdFactory(prevFactory);
  }

  return {
    sections,
    tracks,
    bpm: detectedBpm,
    meterNum: detectedMeterNum,
    meterDen: detectedMeterDen,
    mod: detectedMod,
    songLoopBars: detectedLoopBars,
    timeline: detectedTimeline,
    bindings,
  };
}

export { formatChordNotesSummary };
