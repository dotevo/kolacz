export interface LeafNode {
  t: 'leaf';
  tok: string;
  s: number;
  e: number;
  k: number;
  w?: number;
}

export interface SeqNode {
  t: 'seq';
  items: MiniNode[];
  s?: number;
  e?: number;
  w?: number;
}

export interface AltNode {
  t: 'alt';
  items: MiniNode[];
  s?: number;
  e?: number;
  w?: number;
}

export interface StackNode {
  t: 'stack';
  items: MiniNode[];
  s?: number;
  e?: number;
  w?: number;
}

export interface FastNode {
  t: 'fast';
  n: number;
  x: MiniNode;
  s?: number;
  e?: number;
  w?: number;
}

export type MiniNode = LeafNode | SeqNode | AltNode | StackNode | FastNode;

export interface ParsedMini {
  root: MiniNode;
  leaves: LeafNode[];
}

export interface MiniEvent {
  t0: number;
  t1: number;
  tok: string;
  k: number;
  isRest?: boolean;
  srcPatId?: string;
  srcK?: number;
}

export interface RootLink {
  patId: string;
  barCount: number;
  barToLeafK: number[];
  barIsRest: boolean[];
}

export interface ActiveBranchSlice {
  sliceStart: number;
  sliceEnd: number;
  barIndex: number;
  totalBars: number;
}

export const REST_TOKENS = new Set(['~', '.', '-']);
const parseMiniCache = new Map<string, ParsedMini>();
const MAX_MINI_CACHE = 800;

export function parseMini(str: string): ParsedMini {
  const hit = parseMiniCache.get(str);
  if (hit) return hit;
  let i = 0;
  let k = 0;
  const leaves: LeafNode[] = [];

  function seq(close: string | null): MiniNode[] {
    const items: MiniNode[] = [];
    while (i < str.length && str[i] !== close) {
      const c = str[i];
      if (/\s/.test(c)) {
        i++;
        continue;
      }
      if (/[\]>*!,@]/.test(c)) {
        i++;
        continue;
      }

      const branch = readChordOrAtom(close);
      for (const item of branch) items.push(item);
    }
    return items;
  }

  function readAtomWithOps(close: string | null): { node: MiniNode; copies: number } | null {
    while (i < str.length && str[i] !== close && /\s/.test(str[i])) i++;
    if (i >= str.length || str[i] === close || /[\]>*!,@]/.test(str[i])) return null;

    const atomStart = i;
    const c = str[i];
    let node: MiniNode;
    if (c === '[') {
      i++;
      const items = seq(']');
      if (str[i] === ']') i++;
      node = { t: 'seq', items, s: atomStart, e: i };
    } else if (c === '<') {
      i++;
      const items = seq('>');
      if (str[i] === '>') i++;
      node = { t: 'alt', items, s: atomStart, e: i };
    } else {
      const s = i;
      while (i < str.length && !/[\s\[\]<>*!,@]/.test(str[i])) i++;
      const leaf: LeafNode = { t: 'leaf', tok: str.slice(s, i), s, e: i, k: k++ };
      leaves.push(leaf);
      node = leaf;
    }

    let copies = 1;
    while (str[i] === '*' || str[i] === '!' || str[i] === '@') {
      const op = str[i++];
      const s = i;
      while (i < str.length && /[\d.]/.test(str[i])) i++;
      if (op === '@') {
        const w = parseFloat(str.slice(s, i));
        node.w = Number.isFinite(w) ? Math.max(0.1, Math.min(32, w)) : 2;
        continue;
      }
      const n = parseFloat(str.slice(s, i)) || 2;
      if (op === '*') {
        node = {
          t: 'fast',
          n: Math.max(1, Math.min(32, Math.round(n))),
          x: node,
          s: atomStart,
          e: i,
          w: node.w,
        };
      } else {
        copies = Math.max(1, Math.min(32, Math.round(n)));
      }
    }
    return { node, copies };
  }

  function readChordOrAtom(close: string | null): MiniNode[] {
    const first = readAtomWithOps(close);
    if (!first) return [];

    if (str[i] === ',') {
      const stackItems: MiniNode[] = [first.node];
      let stackEnd = first.node.e ?? i;
      while (str[i] === ',') {
        i++;
        const next = readAtomWithOps(close);
        if (next) {
          stackItems.push(next.node);
          if (next.node.e !== undefined) stackEnd = next.node.e;
        }
      }
      const stack: MiniNode = {
        t: 'stack',
        items: stackItems,
        s: first.node.s,
        e: stackEnd,
      };
      const out: MiniNode[] = [];
      for (let j = 0; j < first.copies; j++) out.push(stack);
      return out;
    }

    const out: MiniNode[] = [];
    for (let j = 0; j < first.copies; j++) out.push(first.node);
    return out;
  }

  const rootItems = seq(null);
  const res: ParsedMini = { root: { t: 'seq', items: rootItems, s: 0, e: str.length }, leaves };
  if (str.length <= 1024) {
    if (parseMiniCache.size >= MAX_MINI_CACHE) {
      const firstKey = parseMiniCache.keys().next().value;
      if (firstKey !== undefined) parseMiniCache.delete(firstKey);
    }
    parseMiniCache.set(str, res);
  }
  return res;
}

function evalNode(
  n: MiniNode,
  c: number,
  a: number,
  b: number,
  out: MiniEvent[],
  includeRests = false
): void {
  if (n.t === 'leaf') {
    const isRest = REST_TOKENS.has(n.tok);
    if (!isRest || includeRests) {
      out.push(
        isRest
          ? { t0: a, t1: b, tok: n.tok, k: n.k, isRest: true }
          : { t0: a, t1: b, tok: n.tok, k: n.k }
      );
    }
    return;
  }
  if (n.t === 'seq') {
    const L = n.items.length;
    if (!L) return;
    let totalW = 0;
    for (let i = 0; i < L; i++) totalW += n.items[i].w ?? 1;
    const unit = (b - a) / totalW;
    let cur = a;
    for (let i = 0; i < L; i++) {
      const nxt = i === L - 1 ? b : cur + unit * (n.items[i].w ?? 1);
      evalNode(n.items[i], c, cur, nxt, out, includeRests);
      cur = nxt;
    }
    return;
  }
  if (n.t === 'stack') {
    for (const item of n.items) {
      evalNode(item, c, a, b, out, includeRests);
    }
    return;
  }
  if (n.t === 'alt') {
    const L = n.items.length;
    if (L) {
      evalNode(n.items[((c % L) + L) % L], Math.floor(c / L), a, b, out, includeRests);
    }
    return;
  }
  // fast
  for (let j = 0; j < n.n; j++) {
    evalNode(
      n.x,
      c * n.n + j,
      a + ((b - a) * j) / n.n,
      a + ((b - a) * (j + 1)) / n.n,
      out,
      includeRests
    );
  }
}

export type PatternFilter = (
  evs: MiniEvent[],
  cycle: number,
  prev: (c: number) => MiniEvent[]
) => MiniEvent[];

export type CycleGeneratorFn = (cycle: number, includeRests: boolean) => MiniEvent[];

export interface BarSlotView {
  t0: number;
  t1: number;
  events: MiniEvent[];
  isRest: boolean;
  isFilteredOut: boolean;
}

export class Pat {
  str: string;
  id: string;
  p: ParsedMini;
  filters: PatternFilter[] = [];
  isGenerated = false;
  rootLink: RootLink | null = null;
  cycleGen: CycleGeneratorFn | null = null;

  constructor(s: string, id: string) {
    this.str = s;
    this.id = id;
    try {
      this.p = parseMini(s);
    } catch {
      this.p = { root: { t: 'seq', items: [] }, leaves: [] };
    }
  }

  hasFilters(): boolean {
    return this.filters.length > 0;
  }

  rawEvents(c: number, includeRests = false): MiniEvent[] {
    if (this.cycleGen) {
      return this.cycleGen(c, includeRests);
    }
    const evs: MiniEvent[] = [];
    evalNode(this.p.root, c, 0, 1, evs, includeRests);
    return evs;
  }

  eventsUpTo(c: number, limit: number): MiniEvent[] {
    let evs = this.rawEvents(c, false);
    for (let i = 0; i < limit; i++) {
      evs = this.filters[i](evs, c, (prevCycle) => this.eventsUpTo(prevCycle, i));
    }
    return evs;
  }

  events(c: number): MiniEvent[] {
    return this.eventsUpTo(c, this.filters.length);
  }

  allEvents(c: number): MiniEvent[] {
    if (this.filters.length === 0) {
      return this.rawEvents(c, true);
    }
    const base = this.rawEvents(c, true);
    const active = this.events(c);
    return [...base.filter((e) => e.isRest), ...active].sort((a, b) => a.t0 - b.t0);
  }

  resolvedBarView(c: number): BarSlotView[] {
    const EPS = 1e-6;
    const raw = this.rawEvents(c, true);
    const active = this.filters.length > 0 ? this.events(c) : raw.filter((e) => !e.isRest);

    const slotTimes: { t0: number; t1: number; hadNonRest: boolean }[] = [];
    for (const ev of raw) {
      const hit = slotTimes.find((s) => Math.abs(s.t0 - ev.t0) < EPS);
      if (hit) {
        if (!ev.isRest) hit.hadNonRest = true;
      } else {
        slotTimes.push({ t0: ev.t0, t1: ev.t1, hadNonRest: !ev.isRest });
      }
    }
    for (const ev of active) {
      const hit = slotTimes.find((s) => Math.abs(s.t0 - ev.t0) < EPS);
      if (!hit) {
        slotTimes.push({ t0: ev.t0, t1: ev.t1, hadNonRest: true });
      }
    }
    slotTimes.sort((a, b) => a.t0 - b.t0);

    return slotTimes.map((slot) => {
      const matching = active.filter((e) => Math.abs(e.t0 - slot.t0) < EPS && !e.isRest);
      if (matching.length > 0) {
        return {
          t0: slot.t0,
          t1: slot.t1,
          events: matching,
          isRest: false,
          isFilteredOut: false,
        };
      }
      return {
        t0: slot.t0,
        t1: slot.t1,
        events: [],
        isRest: !slot.hadNonRest,
        isFilteredOut: slot.hadNonRest,
      };
    });
  }

  derive(fn: PatternFilter): Pat {
    const next = new Pat(this.str, this.id);
    next.p = this.p;
    next.isGenerated = this.isGenerated;
    next.rootLink = this.rootLink;
    next.cycleGen = this.cycleGen;
    next.filters = [...this.filters, fn];
    return next;
  }

  resolveRootLink(c: number): { patId: string; leafK: number; isRest: boolean } | null {
    if (!this.rootLink) return null;
    const { patId, barCount, barToLeafK, barIsRest } = this.rootLink;
    if (barCount <= 0) return null;
    const idx = barCount === 1 ? 0 : ((c % barCount) + barCount) % barCount;
    const leafK = barToLeafK[idx];
    if (leafK === undefined) return null;
    return { patId, leafK, isRest: !!barIsRest[idx] };
  }

  activeBranch(c: number): ActiveBranchSlice | null {
    const root = this.p.root;
    if (root.t === 'seq' && root.items.length === 1 && root.items[0].t === 'alt') {
      const alt = root.items[0];
      const L = alt.items.length;
      if (L > 1) {
        const barIndex = ((c % L) + L) % L;
        const item = alt.items[barIndex];
        if (item.s !== undefined && item.e !== undefined) {
          return {
            sliceStart: item.s,
            sliceEnd: item.e,
            barIndex,
            totalBars: L,
          };
        }
      }
    }
    return null;
  }

  toString(): string {
    return this.str;
  }
}
