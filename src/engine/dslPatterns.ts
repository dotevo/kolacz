import { MiniEvent, Pat } from './miniNotation';
import { Scale, midiToName, rootSemi } from './scales';
import {
  ARP_PATTERNS,
  CHORD_SYMBOL_INTERVALS,
  GALLOP_PATTERNS,
  ParseMode,
  STRUM_PATTERNS,
  StrumDir,
  normalizeChordToken,
  parseNoteToken,
  pitchRefMidi,
} from './dslCatalog';

const REST_TOK = new Set(['~', '.', '-']);
const LOGIC_EPS = 1e-6;
const PITCH_CLASS_SEMI: Record<string, number> = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 };

function hashPatStr(s: string): string {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

type GenIdFactory = (hint?: string) => string;
let curGenIdFactory: GenIdFactory = (hint?: string): string => `dyn:${hashPatStr(hint ?? '')}`;

export function getGenIdFactory(): GenIdFactory {
  return curGenIdFactory;
}

export function setGenIdFactory(fn: GenIdFactory): void {
  curGenIdFactory = fn;
}

function toPat(src: Pat | string | number[], role: string): Pat {
  if (src instanceof Pat) return src;
  if (Array.isArray(src)) {
    const tokens = src.map((x) => String(x));
    const str = tokens.length <= 1 ? (tokens[0] ?? '0') : `<${tokens.join(' ')}>`;
    return new Pat(str, `mask:${role}`);
  }
  return new Pat(String(src), `mask:${role}`);
}

function tryExtractSimpleBarEntries(
  src: Pat | string | number[]
): { entries: { tok: string; k: number; isRest: boolean }[]; patId: string | null } | null {
  if (Array.isArray(src)) {
    const entries = src.map((x) => {
      const tok = String(x);
      return { tok, k: -1, isRest: REST_TOK.has(tok) };
    });
    return {
      entries: entries.length ? entries : [{ tok: '0', k: -1, isRest: false }],
      patId: null,
    };
  }
  if (src instanceof Pat) {
    if (src.hasFilters() || src.cycleGen) return null;
    const items = src.p.root.t === 'seq' ? src.p.root.items : [];
    if (items.length === 1 && items[0].t === 'leaf' && items[0].w === undefined) {
      const lf = items[0];
      return {
        entries: [{ tok: lf.tok, k: lf.k, isRest: REST_TOK.has(lf.tok) }],
        patId: src.id,
      };
    }
    if (
      items.length === 1 &&
      items[0].t === 'alt' &&
      items[0].items.length > 0 &&
      items[0].items.every((it) => it.t === 'leaf' && it.w === undefined)
    ) {
      return {
        entries: items[0].items.map((it) => {
          const lf = it as Extract<typeof it, { t: 'leaf' }>;
          return { tok: lf.tok, k: lf.k, isRest: REST_TOK.has(lf.tok) };
        }),
        patId: src.id,
      };
    }
    return null;
  }
  const s = String(src).trim();
  if (!s) return { entries: [{ tok: '0', k: -1, isRest: false }], patId: null };
  if (/^[^\s\[\]<>*!,@]+$/.test(s)) {
    return { entries: [{ tok: s, k: -1, isRest: REST_TOK.has(s) }], patId: null };
  }
  const altM = /^<([^<>]+)>$/.exec(s);
  if (altM && !/[\[\]*!,@]/.test(altM[1])) {
    const parts = altM[1].trim().split(/\s+/).filter(Boolean);
    if (parts.length > 0) {
      return {
        entries: parts.map((tok) => ({ tok, k: -1, isRest: REST_TOK.has(tok) })),
        patId: null,
      };
    }
  }
  return null;
}

function makeSimpleGeneratedPat(
  bars: string[],
  patId: string | null,
  entries: { k: number; isRest: boolean }[]
): Pat {
  const str = bars.length === 1 ? bars[0] : `<${bars.join(' ')}>`;
  const pat = new Pat(str, curGenIdFactory(patId ? `${patId}:${str}` : str));
  pat.isGenerated = true;
  if (patId && entries.some((e) => e.k >= 0)) {
    pat.rootLink = {
      patId,
      barCount: bars.length,
      barToLeafK: entries.map((e) => e.k),
      barIsRest: entries.map((e) => e.isRest),
    };
  }
  return pat;
}

function findActiveSourceEventsAt(srcEvs: MiniEvent[], t0: number): MiniEvent[] {
  const covering = srcEvs.filter((ev) => ev.t0 - LOGIC_EPS <= t0 && t0 < ev.t1 - LOGIC_EPS);
  if (covering.length > 0) return covering;
  return [];
}

function stripStrumSuffix(tok: string): string {
  const parsedTok = parseNoteToken(tok);
  if (!parsedTok?.strum) return tok;
  const braceIdx = tok.indexOf('{');
  if (braceIdx > 0 && /[du]/i.test(tok[braceIdx - 1])) {
    return tok.slice(0, braceIdx - 1) + tok.slice(braceIdx);
  }
  if (braceIdx < 0 && /[du]$/i.test(tok)) {
    return tok.slice(0, -1);
  }
  return tok;
}

function attachStrumSuffix(tok: string, dirTok: string): string {
  const clean = stripStrumSuffix(tok);
  const low = dirTok.trim().toLowerCase();
  if (low !== 'd' && low !== 'u' && low !== 'down' && low !== 'up') {
    return clean;
  }
  const dir = low === 'u' || low === 'up' ? 'U' : 'D';
  const braceIdx = clean.indexOf('{');
  if (braceIdx >= 0) {
    return clean.slice(0, braceIdx) + dir + clean.slice(braceIdx);
  }
  return clean + dir;
}

function applyArpOffsetToToken(tok: string, offset: number): string {
  const parsed = parseNoteToken(tok);
  if (!parsed) return tok;
  const braceIdx = tok.indexOf('{');
  const ipaSuffix = braceIdx >= 0 ? tok.slice(braceIdx) : '';
  const dirSuffix = parsed.strum ?? '';

  if (parsed.deg !== null) {
    return `${parsed.deg + offset}${dirSuffix}${ipaSuffix}`;
  }
  if (parsed.noteName !== null && parsed.chordQuality) {
    const defaultSc = new Scale('a', 'minor', 3);
    const rootMidi = pitchRefMidi(parsed, defaultSc, 0, 0);
    if (rootMidi !== null) {
      const intervals = CHORD_SYMBOL_INTERVALS[parsed.chordQuality] ?? CHORD_SYMBOL_INTERVALS.maj;
      const pcs = Array.from(new Set(intervals.map((s) => ((s % 12) + 12) % 12))).sort((a, b) => a - b);
      const degStep = Math.round(offset / 2);
      const octDelta = Math.floor(degStep / Math.max(1, pcs.length));
      const voiceIdx = ((degStep % pcs.length) + pcs.length) % pcs.length;
      const targetMidi = rootMidi + octDelta * 12 + pcs[voiceIdx];
      return `${midiToName(targetMidi).toLowerCase()}${dirSuffix}${ipaSuffix}`;
    }
  }
  if (parsed.noteName !== null && parsed.oct !== null) {
    const semiOff = Math.round(offset * 1.7);
    const midi = 12 * (parsed.oct + 1) + rootSemi(parsed.noteName) + semiOff;
    return `${midiToName(midi).toLowerCase()}${dirSuffix}${ipaSuffix}`;
  }
  return tok;
}

function formatPreviewFromEvents(pat: Pat): string {
  const view = pat.resolvedBarView(0);
  if (view.length === 0) return '~';
  return view
    .map((slot) => {
      if (slot.events.length === 0) return '~';
      return slot.events.map((e) => e.tok).join(',');
    })
    .join(' ');
}

export function arp(
  roots: Pat | string | number[],
  style: Pat | string | number[] = 'updown',
  repeats?: number
): Pat {
  let offsets: number[] = [0, 2, 4, 7, 4, 2, 0, 4];
  let defMult = 2;

  if (Array.isArray(style)) {
    offsets = style.map((n) => Math.round(+n || 0));
    defMult = offsets.length <= 4 ? 4 : offsets.length <= 8 ? 2 : 1;
  } else {
    const styleStr = String(style).trim().toLowerCase();
    if (ARP_PATTERNS[styleStr]) {
      offsets = ARP_PATTERNS[styleStr].offsets;
      defMult = ARP_PATTERNS[styleStr].defMult;
    } else {
      const nums = styleStr
        .split(/[\s,]+/)
        .map((t) => Number(t))
        .filter((n) => Number.isFinite(n));
      if (nums.length > 0) {
        offsets = nums.map((n) => Math.round(n));
        defMult = offsets.length <= 4 ? 4 : offsets.length <= 8 ? 2 : 1;
      }
    }
  }
  if (offsets.length === 0) offsets = [0];

  const mult =
    repeats !== undefined && Number.isFinite(+repeats) && +repeats >= 1
      ? Math.round(+repeats)
      : defMult;

  const simple = tryExtractSimpleBarEntries(roots);
  if (simple) {
    const bars = simple.entries.map(({ tok }) => {
      if (REST_TOK.has(tok)) return '~';
      const seqStr = offsets.map((off) => applyArpOffsetToToken(tok, off)).join(' ');
      return mult > 1 ? `[${seqStr}]*${mult}` : `[${seqStr}]`;
    });
    return makeSimpleGeneratedPat(bars, simple.patId, simple.entries);
  }

  const srcPat = toPat(roots, 'arp');
  const totalSteps = Math.max(1, offsets.length * mult);
  const genPat = new Pat('~', curGenIdFactory(`arp:${srcPat.id}:${offsets.join(',')}:${mult}`));
  genPat.isGenerated = true;
  genPat.cycleGen = (cycle: number, includeRests: boolean) => {
    const srcEvs = srcPat.events(cycle);
    const out: MiniEvent[] = [];
    for (let idx = 0; idx < totalSteps; idx++) {
      const t0 = idx / totalSteps;
      const t1 = (idx + 1) / totalSteps;
      const hits = findActiveSourceEventsAt(srcEvs, t0);
      if (hits.length === 0) {
        if (includeRests) out.push({ t0, t1, tok: '~', k: idx, isRest: true });
        continue;
      }
      const off = offsets[idx % offsets.length];
      let targetEv = hits[0];
      let tokOut = '';
      if (hits.length > 1) {
        const degStep = Math.round(off / 2);
        const octDelta = Math.floor(degStep / hits.length);
        targetEv = hits[((degStep % hits.length) + hits.length) % hits.length];
        tokOut = applyArpOffsetToToken(targetEv.tok, octDelta * 7);
      } else {
        tokOut = applyArpOffsetToToken(targetEv.tok, off);
      }
      out.push({
        t0,
        t1,
        tok: tokOut,
        k: idx,
        srcPatId: targetEv.srcPatId ?? srcPat.id,
        srcK: targetEv.srcK ?? targetEv.k,
      });
    }
    return out;
  };
  genPat.str = formatPreviewFromEvents(genPat);
  return genPat;
}

export function strum(
  roots: Pat | string | number[],
  styleOrPat: Pat | string = 'island',
  repeats?: number
): Pat {
  const styleIsPat = styleOrPat instanceof Pat;
  const rawStyle = String(styleOrPat).trim();
  const key = rawStyle.toLowerCase();
  if (!styleIsPat && !STRUM_PATTERNS[key] && /^[a-z_][a-z0-9_]+$/i.test(rawStyle) && !/^[dux]+$/i.test(rawStyle)) {
    throw new Error(`strum: unknown style "${rawStyle}". Available: ${Object.keys(STRUM_PATTERNS).join(', ')}`);
  }
  const basePatStr = STRUM_PATTERNS[key] ?? (rawStyle || STRUM_PATTERNS.island);
  const stylePat =
    styleIsPat && !STRUM_PATTERNS[key]
      ? styleOrPat
      : new Pat(basePatStr, styleIsPat ? styleOrPat.id : 'gen:strum');
  const rep =
    repeats !== undefined && Number.isFinite(+repeats) && +repeats > 1
      ? Math.round(+repeats)
      : 1;

  const simple = !styleIsPat ? tryExtractSimpleBarEntries(roots) : null;
  if (simple) {
    const bars = simple.entries.map(({ tok }) => {
      if (REST_TOK.has(tok)) return '~';
      const cleanTok = stripStrumSuffix(tok);
      const expanded = basePatStr.replace(/(^|[\s\[<])([du])(?=$|[\s\]>*!,@])/gi, (_m, pre, dir) => {
        return `${pre}${cleanTok}${dir.toUpperCase()}`;
      });
      const trimmed = expanded.trim();
      const wrapped = trimmed.startsWith('[') && trimmed.endsWith(']') ? trimmed : `[${trimmed}]`;
      return rep > 1 ? `${wrapped}*${rep}` : wrapped;
    });
    return makeSimpleGeneratedPat(bars, simple.patId, simple.entries);
  }

  const srcPat = toPat(roots, 'strum');
  const genPat = new Pat('~', curGenIdFactory(`strum:${srcPat.id}:${rawStyle}:${rep}`));
  genPat.isGenerated = true;
  genPat.cycleGen = (cycle: number, includeRests: boolean) => {
    const srcEvs = srcPat.events(cycle);
    const out: MiniEvent[] = [];
    let stepIdx = 0;
    for (let r = 0; r < rep; r++) {
      const rEvs = stylePat.rawEvents(cycle * rep + r, includeRests);
      for (const sEv of rEvs) {
        const t0 = (r + sEv.t0) / rep;
        const t1 = (r + sEv.t1) / rep;
        if (sEv.isRest) {
          if (includeRests) out.push({ t0, t1, tok: '~', k: stepIdx++, isRest: true });
          continue;
        }
        const hits = findActiveSourceEventsAt(srcEvs, t0);
        if (hits.length === 0) {
          if (includeRests) out.push({ t0, t1, tok: '~', k: stepIdx++, isRest: true });
          continue;
        }
        const curK = stepIdx++;
        for (const h of hits) {
          out.push({
            t0,
            t1,
            tok: attachStrumSuffix(h.tok, sEv.tok),
            k: styleIsPat ? sEv.k : curK,
            srcPatId: h.srcPatId ?? srcPat.id,
            srcK: h.srcK ?? h.k,
          });
        }
      }
    }
    return out;
  };
  genPat.str = formatPreviewFromEvents(genPat);
  return genPat;
}

export function gallop(
  roots: Pat | string | number[],
  style: Pat | string = 'maiden'
): Pat {
  const st = String(style).trim().toLowerCase();
  const basePatStr = GALLOP_PATTERNS[st] ?? GALLOP_PATTERNS.maiden;
  const simple = tryExtractSimpleBarEntries(roots);
  if (simple) {
    const bars = simple.entries.map(({ tok }) => {
      if (REST_TOK.has(tok)) return '~';
      return basePatStr.replace(/\bx\b/g, tok);
    });
    return makeSimpleGeneratedPat(bars, simple.patId, simple.entries);
  }

  const srcPat = toPat(roots, 'gallop');
  const stylePat = new Pat(basePatStr, 'gen:gallop');
  const genPat = new Pat('~', curGenIdFactory(`gallop:${srcPat.id}:${st}`));
  genPat.isGenerated = true;
  genPat.cycleGen = (cycle: number, includeRests: boolean) => {
    const srcEvs = srcPat.events(cycle);
    const rEvs = stylePat.rawEvents(cycle, includeRests);
    const out: MiniEvent[] = [];
    for (let idx = 0; idx < rEvs.length; idx++) {
      const sEv = rEvs[idx];
      if (sEv.isRest) {
        if (includeRests) out.push({ t0: sEv.t0, t1: sEv.t1, tok: '~', k: idx, isRest: true });
        continue;
      }
      const hits = findActiveSourceEventsAt(srcEvs, sEv.t0);
      if (hits.length === 0) {
        if (includeRests) out.push({ t0: sEv.t0, t1: sEv.t1, tok: '~', k: idx, isRest: true });
        continue;
      }
      for (const h of hits) {
        out.push({
          t0: sEv.t0,
          t1: sEv.t1,
          tok: h.tok,
          k: idx,
          srcPatId: h.srcPatId ?? srcPat.id,
          srcK: h.srcK ?? h.k,
        });
      }
    }
    return out;
  };
  genPat.str = formatPreviewFromEvents(genPat);
  return genPat;
}

export function chug(
  roots: Pat | string | number[],
  style: Pat | string = 'sync'
): Pat {
  return gallop(roots, style);
}

function pitchSortKey(tok: string, mode: ParseMode = 'any'): number | null {
  const parsed = parseNoteToken(tok, mode);
  if (!parsed) return null;
  if (parsed.deg !== null) return parsed.deg;
  if (parsed.noteName !== null && parsed.oct !== null) {
    const nm = parsed.noteName.toLowerCase();
    let semi = PITCH_CLASS_SEMI[nm[0]] ?? 0;
    const acc = nm.slice(1);
    if (acc === 's' || acc === '#') semi += 1;
    else if (acc === 'ss' || acc === '##') semi += 2;
    else if (acc === 'b') semi -= 1;
    else if (acc === 'bb') semi -= 2;
    return (parsed.oct + 1) * 12 + semi;
  }
  if (parsed.noteName !== null && parsed.chordQuality) {
    const defaultSc = new Scale('a', 'minor', 3);
    const base = pitchRefMidi(parsed, defaultSc, 0, 0);
    if (base !== null) {
      const ivs = CHORD_SYMBOL_INTERVALS[parsed.chordQuality] ?? CHORD_SYMBOL_INTERVALS.maj;
      return base + Math.min(...ivs);
    }
  }
  return null;
}

function resolveExtremeTokenIfChord(
  tok: string,
  mode: 'lowest' | 'highest',
  parseMode: ParseMode = 'any'
): string {
  const parsed = parseNoteToken(tok, parseMode);
  if (!parsed || !parsed.chordQuality || parsed.noteName === null) return tok;
  const defaultSc = new Scale('a', 'minor', 3);
  const baseMidi = pitchRefMidi(parsed, defaultSc, 0, 0);
  if (baseMidi === null) return tok;
  const ivs = CHORD_SYMBOL_INTERVALS[parsed.chordQuality] ?? CHORD_SYMBOL_INTERVALS.maj;
  const targetMidi = mode === 'lowest' ? baseMidi + Math.min(...ivs) : baseMidi + Math.max(...ivs);
  const braceIdx = tok.indexOf('{');
  const ipa = braceIdx >= 0 ? tok.slice(braceIdx) : '';
  const dir = parsed.strum ?? '';
  return `${midiToName(targetMidi).toLowerCase()}${dir}${ipa}`;
}

function hasEventAt(evs: MiniEvent[], t0: number): boolean {
  for (const e of evs) {
    if (Math.abs(e.t0 - t0) < LOGIC_EPS) return true;
  }
  return false;
}

function groupByTime(evs: MiniEvent[]): MiniEvent[][] {
  const groups: MiniEvent[][] = [];
  for (const ev of evs) {
    const hit = groups.find((g) => Math.abs(g[0].t0 - ev.t0) < LOGIC_EPS);
    if (hit) hit.push(ev);
    else groups.push([ev]);
  }
  return groups.sort((a, b) => a[0].t0 - b[0].t0);
}

function detProbHash(cycle: number, slot: number, seed: number): number {
  let h = (cycle * 374761393 + slot * 668265263 + seed * 0x7fffffff) | 0;
  h = Math.imul(h ^ (h >>> 13), 0x4bf19f61);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

function combinePatterns(
  mode: 'and' | 'or' | 'xor' | 'not',
  a: Pat | string,
  b: Pat | string
): Pat {
  const pa = toPat(a, 'a');
  const pb = toPat(b, 'b');
  return pa.derive((evs, cycle) => {
    const other = pb.events(cycle);
    if (mode === 'and') return evs.filter((e) => hasEventAt(other, e.t0));
    if (mode === 'not') return evs.filter((e) => !hasEventAt(other, e.t0));
    if (mode === 'or') {
      const added = other
        .filter((e) => !hasEventAt(evs, e.t0))
        .map((e) => ({
          ...e,
          k: -1,
          srcPatId: e.srcPatId ?? pb.id,
          srcK: e.srcK ?? e.k,
        }));
      return [...evs, ...added].sort((x, y) => x.t0 - y.t0);
    }
    const onlyA = evs.filter((e) => !hasEventAt(other, e.t0));
    const onlyB = other
      .filter((e) => !hasEventAt(evs, e.t0))
      .map((e) => ({
        ...e,
        k: -1,
        srcPatId: e.srcPatId ?? pb.id,
        srcK: e.srcK ?? e.k,
      }));
    return [...onlyA, ...onlyB].sort((x, y) => x.t0 - y.t0);
  });
}

export function and(a: Pat | string, b: Pat | string): Pat {
  return combinePatterns('and', a, b);
}

export function or(a: Pat | string, b: Pat | string): Pat {
  return combinePatterns('or', a, b);
}

export function xor(a: Pat | string, b: Pat | string): Pat {
  return combinePatterns('xor', a, b);
}

export function not(a: Pat | string, b: Pat | string): Pat {
  return combinePatterns('not', a, b);
}

function stripIpaBraces(tok: string): { base: string; ipa: string } {
  const idx = tok.indexOf('{');
  if (idx < 0) return { base: tok, ipa: '' };
  return { base: tok.slice(0, idx), ipa: tok.slice(idx) };
}

function matchSingleTarget(evTok: string, targetRaw: string): boolean {
  const target = String(targetRaw).trim();
  if (!target) return false;
  const norm = target.toLowerCase();
  if (norm === 'd' || norm === 'down' || norm === 'dol') {
    return parseNoteToken(evTok)?.strum === 'D';
  }
  if (norm === 'u' || norm === 'up' || norm === 'gora') {
    return parseNoteToken(evTok)?.strum === 'U';
  }
  const { base } = stripIpaBraces(evTok);
  if (base === target) return true;
  const parsed = parseNoteToken(evTok);
  if (parsed && parsed.pitchTok === target) return true;
  return false;
}

export function match(pat: Pat | string, ...targets: (Pat | string)[]): Pat {
  const list = targets.map((t) => String(t).trim()).filter(Boolean);
  if (list.length === 0) return toPat(pat, 'match');
  const dirOnly = list.every((t) => {
    const l = t.toLowerCase();
    return l === 'd' || l === 'down' || l === 'dol' || l === 'u' || l === 'up' || l === 'gora';
  });
  return toPat(pat, 'match').derive((evs) => {
    if (dirOnly) {
      return groupByTime(evs)
        .filter((g) => g.some((e) => list.some((t) => matchSingleTarget(e.tok, t))))
        .flat();
    }
    return evs.filter((e) => list.some((t) => matchSingleTarget(e.tok, t)));
  });
}

export function filterExtreme(
  pat: Pat | string,
  mode: 'lowest' | 'highest',
  parseMode: ParseMode = 'any'
): Pat {
  return toPat(pat, mode).derive((evs) => {
    const out: MiniEvent[] = [];
    for (const g of groupByTime(evs)) {
      if (g.length === 1) {
        const single = g[0];
        const converted = resolveExtremeTokenIfChord(single.tok, mode, parseMode);
        out.push(converted !== single.tok ? { ...single, tok: converted } : single);
        continue;
      }
      const keys = g.map((e) => pitchSortKey(e.tok, parseMode));
      const nums = keys.filter((v): v is number => v !== null);
      if (nums.length === 0) {
        out.push(...g);
        continue;
      }
      const targetKey = mode === 'lowest' ? Math.min(...nums) : Math.max(...nums);
      const groupStrum = g.map((e) => parseNoteToken(e.tok, parseMode)?.strum).find(Boolean) ?? null;
      let picked = false;
      g.forEach((ev, idx) => {
        if (!picked && keys[idx] === targetKey) {
          picked = true;
          let nextTok = resolveExtremeTokenIfChord(ev.tok, mode, parseMode);
          if (groupStrum && !parseNoteToken(nextTok, parseMode)?.strum) {
            const braceIdx = nextTok.indexOf('{');
            nextTok =
              braceIdx >= 0
                ? nextTok.slice(0, braceIdx) + groupStrum + nextTok.slice(braceIdx)
                : nextTok + groupStrum;
          }
          out.push(nextTok !== ev.tok ? { ...ev, tok: nextTok } : ev);
        }
      });
    }
    return out;
  });
}

export function rhythm(pat: Pat | string, keepArtic = false): Pat {
  return toPat(pat, 'rhythm').derive((evs) => {
    const out: MiniEvent[] = [];
    for (const g of groupByTime(evs)) {
      const first = g[0];
      let suffix = '';
      if (keepArtic) {
        const dir = g.map((e) => parseNoteToken(e.tok)?.strum).find(Boolean);
        if (dir) suffix = dir;
      }
      out.push({
        ...first,
        tok: `0${suffix}`,
      });
    }
    return out;
  });
}

export function plain(pat: Pat | string): Pat {
  return toPat(pat, 'plain').derive((evs) =>
    evs.map((e) => {
      const parsed = parseNoteToken(e.tok, 'any');
      if (!parsed) return e;
      const ipaSuffix = parsed.phoneme ? `{${parsed.phoneme}}` : '';
      return {
        ...e,
        tok: `${parsed.pitchTok}${ipaSuffix}`,
      };
    })
  );
}

export function replace(
  pat: Pat | string,
  fromOrMap: string | string[] | Record<string, string>,
  to?: Pat | string
): Pat {
  // String literals in user code are wrapped in Pat (for highlighting) - that is not a section map.
  const isMap =
    typeof fromOrMap === 'object' &&
    fromOrMap !== null &&
    !Array.isArray(fromOrMap) &&
    !(fromOrMap instanceof Pat);
  const mapObj = isMap ? (fromOrMap as Record<string, string>) : null;
  const fromList = isMap
    ? []
    : Array.isArray(fromOrMap)
    ? fromOrMap.map((x) => String(x).trim())
    : [String(fromOrMap).trim()];
  const targetStr = to !== undefined ? String(to).trim() : '';

  return toPat(pat, 'replace').derive((evs) => {
    const out: MiniEvent[] = [];
    for (const e of evs) {
      const { base, ipa } = stripIpaBraces(e.tok);
      const parsed = parseNoteToken(e.tok, 'any');
      let replacement: string | undefined;

      if (mapObj) {
        if (base in mapObj) replacement = String(mapObj[base]);
        else if (parsed && parsed.pitchTok in mapObj) replacement = String(mapObj[parsed.pitchTok]);
        else if ('_' in mapObj) replacement = String(mapObj['_']);
      } else {
        if (fromList.includes(base) || (parsed && fromList.includes(parsed.pitchTok))) {
          replacement = targetStr;
        }
      }

      if (replacement !== undefined) {
        const cleanRep = replacement.trim();
        if (REST_TOK.has(cleanRep)) continue;
        out.push({ ...e, tok: `${cleanRep}${ipa}` });
      } else {
        out.push(e);
      }
    }
    return out;
  });
}

export function filterChanged(pat: Pat | string): Pat {
  const sig = (g: MiniEvent[]) =>
    g
      .map((e) => pitchSortKey(e.tok) ?? e.tok)
      .sort()
      .join(',');
  return toPat(pat, 'changed').derive((evs, cycle, prev) => {
    const groups = groupByTime(evs);
    let prevSig: string | null = null;
    const prevGroups = groupByTime(prev(cycle - 1));
    if (prevGroups.length > 0) prevSig = sig(prevGroups[prevGroups.length - 1]);
    const out: MiniEvent[] = [];
    for (const g of groups) {
      const curSig = sig(g);
      if (curSig !== prevSig) out.push(...g);
      prevSig = curSig;
    }
    return out;
  });
}

export function filterEvery(pat: Pat | string, step: number, offset = 0): Pat {
  const n = Math.max(1, Math.round(+step) || 1);
  const off = Math.round(+offset) || 0;
  return toPat(pat, 'every').derive((evs) => {
    const out: MiniEvent[] = [];
    groupByTime(evs).forEach((g, idx) => {
      if ((((idx - off) % n) + n) % n === 0) out.push(...g);
    });
    return out;
  });
}

export function filterProb(pat: Pat | string, probability: number, seed = 0): Pat {
  const p = Math.max(0, Math.min(1, +probability));
  const s = Math.round(+seed) || 0;
  return toPat(pat, 'prob').derive((evs, cycle) => {
    const out: MiniEvent[] = [];
    for (const g of groupByTime(evs)) {
      if (detProbHash(cycle, Math.round(g[0].t0 * 1e4), s) < p) out.push(...g);
    }
    return out;
  });
}

declare module './miniNotation' {
  interface Pat {
    and(other: Pat | string): Pat;
    or(other: Pat | string): Pat;
    xor(other: Pat | string): Pat;
    not(other: Pat | string): Pat;
    match(...targets: (Pat | string)[]): Pat;
    rhythm(keepArtic?: boolean): Pat;
    plain(): Pat;
    replace(fromOrMap: string | string[] | Record<string, string>, to?: Pat | string): Pat;
    strum(styleOrPat?: Pat | string, repeats?: number): Pat;
    gallop(style?: Pat | string): Pat;
    chug(style?: Pat | string): Pat;
    arp(style?: Pat | string | number[], repeats?: number): Pat;
    lowest(): Pat;
    highest(): Pat;
    changed(): Pat;
    every(step: number, offset?: number): Pat;
    prob(probability: number, seed?: number): Pat;
  }
}

Pat.prototype.and = function (other: Pat | string): Pat {
  return and(this, other);
};
Pat.prototype.or = function (other: Pat | string): Pat {
  return or(this, other);
};
Pat.prototype.xor = function (other: Pat | string): Pat {
  return xor(this, other);
};
Pat.prototype.not = function (other: Pat | string): Pat {
  return not(this, other);
};
Pat.prototype.match = function (...targets: (Pat | string)[]): Pat {
  return match(this, ...targets);
};
Pat.prototype.rhythm = function (keepArtic = false): Pat {
  return rhythm(this, keepArtic);
};
Pat.prototype.plain = function (): Pat {
  return plain(this);
};
Pat.prototype.replace = function (
  fromOrMap: string | string[] | Record<string, string>,
  to?: Pat | string
): Pat {
  return replace(this, fromOrMap, to);
};
Pat.prototype.strum = function (styleOrPat: Pat | string = 'island', repeats?: number): Pat {
  return strum(this, styleOrPat, repeats);
};
Pat.prototype.gallop = function (style: Pat | string = 'maiden'): Pat {
  return gallop(this, style);
};
Pat.prototype.chug = function (style: Pat | string = 'sync'): Pat {
  return chug(this, style);
};
Pat.prototype.arp = function (style: Pat | string | number[] = 'updown', repeats?: number): Pat {
  return arp(this, style, repeats);
};
Pat.prototype.lowest = function (): Pat {
  return filterExtreme(this, 'lowest');
};
Pat.prototype.highest = function (): Pat {
  return filterExtreme(this, 'highest');
};
Pat.prototype.changed = function (): Pat {
  return filterChanged(this);
};
Pat.prototype.every = function (step: number, offset?: number): Pat {
  return filterEvery(this, step, offset);
};
Pat.prototype.prob = function (probability: number, seed?: number): Pat {
  return filterProb(this, probability, seed);
};

export const NAMED_SEQUENCES: Record<string, string> = {
  trance_arp: '<[0 4 7 4 9 7 4 7]*2 [5 9 12 9 11 9 7 9]*2 [6 10 13 10 11 10 8 10]*2 [4 8 11 8 7 8 9 11]*2>',
  uplift_lead: '<[7 ~ 9 ~ 11 ~ 9 ~] [12 ~ 11 ~ 9 ~ 7 ~] [9 ~ 7 ~ 6 ~ 4 ~] [8 ~ 10 ~ 13 ~ 11 ~]>',
  piano_ballad: '<[0 4 7 9 7 4 2 4] [5 9 12 14 12 9 7 9] [3 7 10 12 10 7 5 7] [4 8 11 9 7 4 2 4]>',
  alberti_piano: '<[0 4 2 4]*4 [5 9 7 9]*4 [3 7 5 7]*4 [4 8 6 8]*4>',
  maiden_gallop: '<[0 [0 0]]*4 [0 [0 0]]*4 [[5 [5 5]]*2 [6 [6 6]]*2] [0 [0 0] 0 [0 0] 2 3 4 5]>',
  djent_chug: '<[0 ~ 0 0 ~ 0 ~ 0 ~ 0 0 ~ 0 ~ ~ ~] [0 ~ 0 0 ~ 0 ~ 0 ~ 0 0 ~ 3 ~ 1 ~]>',
  offbeat_bass: '<[~ 0 0 0]*4 [~ 5 5 5]*4 [~ 6 6 6]*4 [~ 4 4 4]*4>',
  neoclassic_solo: '<[0 2 3 6 7 6 3 2] [7 ~ ~ 6 7 ~ 10 ~] [5 7 8 10 12 10 8 7] [11 ~ ~ 10 11 ~ ~ ~]>',
  acid_303: '<[0 ~ 7 0 10 0 7 ~ 0 3 5 7 ~ 5 3 2] [0 ~ 7 0 12 0 10 ~ 5 7 9 7 ~ 5 4 2]>',
  double_kick: '<[bk bk [bk bk] bk ~ bk [bk bk] bk]*3 [bk*4 bk*8]>',
  blastbeat: '[bk sd]*8',
  trance_drums: 'bd*4',
  metal_drums: '<[bk ~ ~ bk ~ ~ bk ~ bk ~ ~ bk bk ~ ~ ~]!3 [bk*4 bk*8]>',
  orchestral_pad: '<0,2,4 5,7,9 6,8,10 4,6,8>',
};

export const SEQ_STYLES = Object.keys(NAMED_SEQUENCES);

export function seq(name: Pat | string): Pat {
  const key = String(name).trim().toLowerCase();
  const str = NAMED_SEQUENCES[key] ?? String(name);
  const pat = new Pat(str, curGenIdFactory(str));
  pat.isGenerated = true;
  return pat;
}

export interface SongSectionSlot {
  name: string;
  bars: number;
  startBar: number; // 1-based inclusive
  endBar: number;   // 1-based inclusive
  patId?: string;
}

export class SongTimeline {
  slots: SongSectionSlot[];
  totalBars: number;

  constructor(entries: [number, Pat | string][]) {
    let cursor = 1;
    this.slots = entries
      .filter(([bars]) => +bars > 0)
      .map(([bars, name]) => {
        const b = Math.max(1, Math.round(+bars));
        const slot: SongSectionSlot = {
          name: String(name).trim(),
          bars: b,
          startBar: cursor,
          endBar: cursor + b - 1,
          patId: name instanceof Pat ? name.id : undefined,
        };
        cursor += b;
        return slot;
      });
    this.totalBars = Math.max(1, cursor - 1);
  }

  atBar(bar1Based: number): { name: string; localBar: number; localCycle: number; slotIndex: number; patId?: string } {
    const wrapped = ((bar1Based - 1) % this.totalBars + this.totalBars) % this.totalBars + 1;
    for (let i = 0; i < this.slots.length; i++) {
      const s = this.slots[i];
      if (wrapped >= s.startBar && wrapped <= s.endBar) {
        const localCycle = wrapped - s.startBar;
        return { name: s.name, localBar: localCycle + 1, localCycle, slotIndex: i, patId: s.patId };
      }
    }
    return { name: 'main', localBar: bar1Based, localCycle: bar1Based - 1, slotIndex: 0 };
  }
}

export type BarFn<T> = (bar: number, cycle: number, sectionName: string, localBar: number) => T;
export type SectionMap<T> = Record<string, T>;
export type EventValueFn = ((
  i: number,
  ph: number,
  bar: number,
  sectionName: string,
  localBar: number,
  tok: string
) => number) & { __isEventFn?: true };
export type MaybeBarFn<T> = T | BarFn<T> | EventValueFn | SectionMap<T>;
export type PatternSource =
  | Pat
  | string
  | ArrangePattern
  | SectionMap<Pat | string | null | undefined>
  | BarFn<Pat | string | null | undefined>;
export type BarCondition = string | BarFn<boolean>;

export interface ArrangeSegment {
  bars: number;
  source: Pat | string | BarFn<Pat | string | null | undefined>;
}

export class ArrangePattern {
  segments: ArrangeSegment[];
  totalBars: number;
  id: string;

  constructor(segments: ArrangeSegment[], id = curGenIdFactory()) {
    this.segments = segments.filter((s) => s.bars > 0);
    this.totalBars = this.segments.reduce((acc, s) => acc + s.bars, 0) || 1;
    this.id = id;
  }

  resolveAt(bar1Based: number, rawCycle: number): { pat: Pat | null; localCycle: number } {
    const pos = ((bar1Based - 1) % this.totalBars + this.totalBars) % this.totalBars;
    let acc = 0;
    for (let segIdx = 0; segIdx < this.segments.length; segIdx++) {
      const seg = this.segments[segIdx];
      if (pos < acc + seg.bars) {
        const localCycle = pos - acc;
        const localBar = localCycle + 1;
        const val =
          typeof seg.source === 'function'
            ? seg.source(localBar, rawCycle, 'arrange', localBar)
            : seg.source;
        if (val === null || val === undefined) return { pat: null, localCycle };
        let pat: Pat;
        if (val instanceof Pat) {
          pat = val;
        } else {
          pat = new Pat(String(val), `arr:${this.id}:${segIdx}`);
          pat.isGenerated = true;
        }
        return { pat, localCycle };
      }
      acc += seg.bars;
    }
    return { pat: null, localCycle: 0 };
  }
}

export function arrange(
  ...entries: [number, Pat | string | BarFn<Pat | string | null | undefined>][]
): ArrangePattern {
  return new ArrangePattern(
    entries.map(([bars, source]) => ({ bars: Math.max(1, Math.round(+bars || 1)), source }))
  );
}

export function isPlainSectionMap(v: unknown): v is Record<string, unknown> {
  return (
    typeof v === 'object' &&
    v !== null &&
    !(v instanceof Pat) &&
    !(v instanceof Scale) &&
    !(v instanceof ArrangePattern) &&
    !Array.isArray(v)
  );
}

export function lookupSectionValue<T>(map: Record<string, T>, sectionName: string): T | undefined {
  if (sectionName in map) return map[sectionName];
  if ('_' in map) return map['_'];
  if ('default' in map) return map['default'];
  return undefined;
}

export function parseBarPredicate(spec: string | BarFn<boolean>): BarFn<boolean> {
  if (typeof spec === 'function') return spec;
  const str = String(spec).trim();
  const ranges: [number, number][] = [];
  const names = new Set<string>();

  for (const part of str.split(/[,\s]+/)) {
    if (!part) continue;
    const m = /^(\d+)(?:-(\d+))?$/.exec(part);
    if (m) {
      const a = +m[1];
      const b = m[2] !== undefined ? +m[2] : a;
      ranges.push([Math.min(a, b), Math.max(a, b)]);
    } else {
      names.add(part);
    }
  }
  return (bar: number, _cyc: number, secName: string) =>
    names.has(secName) || ranges.some(([a, b]) => bar >= a && bar <= b);
}

export type PanEventFn = (
  i: number,
  ph: number,
  bar: number,
  sectionName: string,
  localBar: number,
  tok: string
) => number;

export type PanSource =
  | number
  | Pat
  | string
  | PanEventFn
  | EventValueFn
  | SectionMap<number | Pat | string | PanEventFn | EventValueFn | undefined>;

export const clamp01 = (v: number): number => Math.max(0, Math.min(1, v));

export function isEventValueFn(v: unknown): v is EventValueFn {
  return typeof v === 'function' && Boolean((v as EventValueFn).__isEventFn);
}

function resolveMaybePanArg(v: number | string | Pat): number {
  if (typeof v === 'number') return v;
  const s = String(v).trim().toLowerCase();
  if (s === 'left' || s === 'l') return 0;
  if (s === 'right' || s === 'r') return 1;
  if (s === 'center' || s === 'centre' || s === 'mid' || s === 'c') return 0.5;
  const n = +s;
  return Number.isFinite(n) ? n : 0.5;
}

export function pingpong(a: number | string | Pat = 0.15, b: number | string | Pat = 0.85): EventValueFn {
  const va = resolveMaybePanArg(a);
  const vb = resolveMaybePanArg(b);
  const fn: EventValueFn = (i) => (i % 2 === 0 ? va : vb);
  fn.__isEventFn = true;
  return fn;
}

export function wave(cyclesPerBar = 1, min = 0, max = 1): EventValueFn {
  const mid = (min + max) * 0.5;
  const amp = (max - min) * 0.5;
  const fn: EventValueFn = (_i, ph, bar) =>
    mid + amp * Math.sin(2 * Math.PI * cyclesPerBar * (bar - 1 + ph));
  fn.__isEventFn = true;
  return fn;
}

export function sweep(min = 0, max = 1, steps = 8): EventValueFn {
  const n = Math.max(2, Math.round(steps));
  const fn: EventValueFn = (i) => {
    const p = (i % (n * 2)) / n;
    const tri = p <= 1 ? p : 2 - p;
    return min + (max - min) * tri;
  };
  fn.__isEventFn = true;
  return fn;
}

export function rand(min = 0, max = 1): EventValueFn {
  const fn: EventValueFn = (i) => {
    let h = Math.imul((i | 0) + 1, 0x9e3779b1);
    h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
    h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
    const u = ((h ^ (h >>> 16)) >>> 0) / 4294967296;
    return min + (max - min) * u;
  };
  fn.__isEventFn = true;
  return fn;
}

export function parsePanToken(raw: unknown): number | undefined {
  if (raw === undefined || raw === null) return undefined;
  const s = String(raw).trim().toLowerCase();
  if (!s) return undefined;
  if (s === 'left' || s === 'l') return 0;
  if (s === 'right' || s === 'r') return 1;
  if (s === 'center' || s === 'centre' || s === 'mid' || s === 'c') return 0.5;
  const num = +s;
  return Number.isFinite(num) ? clamp01(num) : undefined;
}

export function sampleNumPatEvent(
  pat: Pat,
  localCycle: number,
  ph: number
): { val: number | undefined; leafK: number | null } {
  const evs = pat.events(localCycle);
  if (evs.length === 0) return { val: undefined, leafK: null };
  let chosen = evs[0];
  for (const ev of evs) {
    if (ph >= ev.t0 - 1e-6 && ph < ev.t1 - 1e-6) {
      chosen = ev;
      break;
    }
    if (ev.t0 <= ph + 1e-6) chosen = ev;
  }
  const num = +chosen.tok;
  return { val: Number.isFinite(num) ? num : undefined, leafK: chosen.k };
}

export function samplePanPatEvent(
  pat: Pat,
  localCycle: number,
  ph: number
): { val: number | undefined; leafK: number | null } {
  const evs = pat.events(localCycle);
  if (evs.length === 0) return { val: undefined, leafK: null };
  let chosen = evs[0];
  for (const ev of evs) {
    if (ph >= ev.t0 - 1e-6 && ph < ev.t1 - 1e-6) {
      chosen = ev;
      break;
    }
    if (ev.t0 <= ph + 1e-6) chosen = ev;
  }
  return { val: parsePanToken(chosen.tok), leafK: chosen.k };
}

export function samplePanPat(pat: Pat, localCycle: number, ph: number): number | undefined {
  return samplePanPatEvent(pat, localCycle, ph).val;
}

export function sampleChordPatEvent(
  pat: Pat,
  localCycle: number,
  ph: number
): { val: string | null; leafK: number | null; firstVal: string | null } {
  const evs = pat.allEvents(localCycle);
  if (evs.length === 0) return { val: null, leafK: null, firstVal: null };
  let firstVal: string | null = null;
  for (const ev of evs) {
    if (!ev.isRest) {
      firstVal = normalizeChordToken(ev.tok);
      if (firstVal) break;
    }
  }
  let chosen = evs[0];
  for (const ev of evs) {
    if (ph >= ev.t0 - 1e-6 && ph < ev.t1 - 1e-6) {
      chosen = ev;
      break;
    }
    if (ev.t0 <= ph + 1e-6) chosen = ev;
  }
  return {
    val: chosen.isRest ? null : normalizeChordToken(chosen.tok),
    leafK: chosen.k,
    firstVal,
  };
}
