import { AudioEngine, LoopRange } from './audio';
import {
  GhostBinding,
  ResolvedTrackState,
  SongTimeline,
  StrumDir,
  Track,
  formatChordNameFromMidis,
  formatNumberForRange,
  noteTokenMidi,
  parseNoteToken,
  resolveTokenMidis,
  slideFromMidi,
} from './dsl';
import { FretHit, drawGuitarFretboard } from './guitarFretboard';
import { extractIpaBadge, ghostEventId } from './highlight';
import { midiToName } from './scales';
import { formatChordNotesSummary } from './dslCatalog';
import { computeStrumBall, collectStrumStrokes } from './strumBall';
import { I18N, Lang } from '../i18n';

export interface RollBar {
  t0: number;
  t1: number;
  yVal: number;
  strum: StrumDir | null;
  hasArtic: boolean;
  label: string;
  isChordUpper?: boolean;
  x: number;
  y: number;
  bw: number;
  h: number;
  drawLabel: boolean;
  tx: number;
  ty: number;
}

export interface RollEntry {
  cv: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D | null;
  width: number;
  bgCv?: HTMLCanvasElement;
  bgCtx?: CanvasRenderingContext2D | null;
  bgKey?: string;
  bgItems?: RollBar[];
  barMinMidi?: number;
  barMaxMidi?: number;
  barMidis?: number[];
}

export interface DomSyncCache {
  tkById: Map<string, HTMLElement[]>;
  activeTkEls: Set<HTMLElement>;
  dicts: Map<string, { bi: number; keys: Map<string, HTMLElement[]> }>;
  activeDictEls: Set<HTMLElement>;
  degByKey: Map<string, HTMLElement[]>;
  activeDegEls: Set<HTMLElement>;
  canvasByBlock: Map<number, RollEntry>;
  fretCanvasByBlock: Map<number, RollEntry>;
  fretPrevHitByBlock: Map<number, FretHit>;
  fretCurHitByBlock: Map<number, FretHit>;
  fretLastEvSigByBlock: Map<number, string>;
  nowByBlock: Map<number, HTMLElement>;
  dynDotsByKey: Map<string, { el: HTMLElement; min: number; max: number }[]>;
  dynValsByKey: Map<string, HTMLElement[]>;
  dynChoicesByKey: Map<string, HTMLElement[]>;
  chordLiveByBlock: Map<number, HTMLElement[]>;
  prevChordLiveText: Map<number, string>;
  prevNowText: Map<number, string>;
  prevDynDotTransform: Map<string, string>;
  prevDynValText: Map<string, string>;
  prevDynChoiceText: Map<string, string>;
  prevTokenSig: string;
  prevDictSig: string;
  prevDegSig: string;
  prevStatText: string;
  dirty: boolean;
}

export function createDomSyncCache(): DomSyncCache {
  return {
    tkById: new Map(),
    activeTkEls: new Set(),
    dicts: new Map(),
    activeDictEls: new Set(),
    degByKey: new Map(),
    activeDegEls: new Set(),
    canvasByBlock: new Map(),
    fretCanvasByBlock: new Map(),
    fretPrevHitByBlock: new Map(),
    fretCurHitByBlock: new Map(),
    fretLastEvSigByBlock: new Map(),
    nowByBlock: new Map(),
    dynDotsByKey: new Map(),
    dynValsByKey: new Map(),
    dynChoicesByKey: new Map(),
    chordLiveByBlock: new Map(),
    prevChordLiveText: new Map(),
    prevNowText: new Map(),
    prevDynDotTransform: new Map(),
    prevDynValText: new Map(),
    prevDynChoiceText: new Map(),
    prevTokenSig: '',
    prevDictSig: '',
    prevDegSig: '',
    prevStatText: '',
    dirty: true,
  };
}

export interface StudioFrameParams {
  audio: AudioEngine;
  cache: DomSyncCache;
  curTracks: Track[];
  bindings: GhostBinding[];
  soloSet: Set<string>;
  meter: [number, number];
  songLoopBars: number | null;
  timeline: SongTimeline | null;
  loopRange: LoopRange | null;
  lang: Lang;
  c: number | null;
  cc: number;
  shift: number;
  isPlaying: boolean;
  fastBarSig: string;
  onFastBarSig: (sig: string) => void;
  scopeCanvas: HTMLCanvasElement | null;
  statEl: HTMLElement | null;
  scopeBuf: Uint8Array<ArrayBuffer>;
}

export function renderStudioVisualFrame({
  audio,
  cache,
  curTracks,
  bindings,
  soloSet,
  meter,
  songLoopBars,
  timeline,
  loopRange,
  lang,
  c,
  cc,
  shift,
  isPlaying,
  fastBarSig,
  onFastBarSig,
  scopeCanvas,
  statEl,
  scopeBuf,
}: StudioFrameParams): void {
  const activeTokenIds = new Set<string>();
  const activeDegs = new Set<string>();

  const resolvedStates: {
    tr: Track;
    st: ResolvedTrackState;
    ph: number;
    k: number;
    activeEvIdx: number;
    activeTok: string;
    activeMidis: number[];
    activeEvChord: string | null;
    activeChordName: string | null;
    activeStrumDir: StrumDir | null;
    activeEvStartPh: number;
    activeEvEndPh: number;
    activeSlideFromMidi: number | null;
    activeBendSemis: number;
    activeVib: boolean;
    activeLegatoKind: 'H' | 'P' | null;
    isAudible: boolean;
  }[] = new Array(curTracks.length);

  let nextFastSig = '';
  for (let ti = 0; ti < curTracks.length; ti++) {
    const tr = curTracks[ti];
    const f = tr.fastVal;
    const k = Math.floor(cc * f);
    if (isPlaying && f !== 1) nextFastSig += `${tr.block}:${k},`;
    const ph = c !== null && c >= 0 ? cc * f - k : -1;
    const st = tr.resolveAtBar(k);
    const isAudible =
      !tr.muted && tr.isPlayable() && (soloSet.size === 0 || soloSet.has(tr.name));

    let activeEvIdx = k;
    let activeTok = '';
    const activeMidis: number[] = [];
    let activeEvChord: string | null = st.chord;
    let activeChordName: string | null = null;
    let activeStrumDir: StrumDir | null = null;
    let activeEvStartPh = -1;
    let activeEvEndPh = -1;
    let activeSlideFromMidi: number | null = null;
    let activeBendSemis = 0;
    let activeVib = false;
    let activeLegatoKind: 'H' | 'P' | null = null;

    if (c !== null && c >= 0 && isAudible && st.active && st.pat) {
      const evs = st.pat.allEvents(st.localCycle);
      let matchedAny = false;
      let distinctSlots = 0;
      let activeSlot = 0;
      let lastT0 = -1;
      for (let ei = 0; ei < evs.length; ei++) {
        const e = evs[ei];
        if (Math.abs(e.t0 - lastT0) > 1e-6) {
          if (!e.isRest) distinctSlots++;
          lastT0 = e.t0;
        }
        if (ph >= e.t0 && ph < e.t1) {
          matchedAny = true;
          activeTokenIds.add(`${st.pat.id}:${e.k}`);
          activeTokenIds.add(ghostEventId(tr.block, st.pat.id, e.k, e.t0));
          activeTokenIds.add(ghostEventId(undefined, st.pat.id, e.k, e.t0));
          if (e.srcPatId !== undefined && e.srcK !== undefined) {
            activeTokenIds.add(`${e.srcPatId}:${e.srcK}`);
          }
          if (!e.isRest) {
            activeSlot = Math.max(0, distinctSlots - 1);
            activeTok = e.tok;
            activeEvStartPh = e.t0;
            activeEvEndPh = e.t1;
            if (tr.kind === 'note') {
              const parsed = parseNoteToken(e.tok, tr.parseMode);
              if (parsed) {
                if (parsed.strum) activeStrumDir = parsed.strum;
                if (parsed.bend > activeBendSemis) activeBendSemis = parsed.bend;
                if (parsed.vib) activeVib = true;
                if (parsed.legatoKind) activeLegatoKind = parsed.legatoKind;
                const fromM = slideFromMidi(parsed, st.sc, shift, st.oct);
                if (fromM !== null) activeSlideFromMidi = fromM;
                if (parsed.deg !== null) {
                  const L = st.sc.intervals.length;
                  const degIdx = ((parsed.deg % L) + L) % L;
                  activeDegs.add(`${tr.block}|${degIdx}`);
                }
                const baseM = noteTokenMidi(parsed, st.sc, shift, st.oct);
                if (baseM !== null) {
                  const evChord = tr.hasDynamicChord() ? tr.resolveEventChord(st, e.t0) : st.chord;
                  activeEvChord = evChord;
                  const expanded = resolveTokenMidis(
                    st.sc,
                    st.oct,
                    evChord,
                    parsed.deg,
                    baseM,
                    shift,
                    parsed
                  );
                  for (let mi = 0; mi < expanded.length; mi++) {
                    activeMidis.push(expanded[mi]);
                  }
                  if ((evChord || parsed.chordQuality) && expanded.length > 0) {
                    activeChordName = formatChordNameFromMidis(expanded, baseM, evChord, parsed);
                  }
                }
              }
            }
            tr._now = e.tok;
          }
        }
      }
      if (distinctSlots > 0) {
        activeEvIdx = k * distinctSlots + activeSlot;
      }
      if (matchedAny) {
        const rl = st.pat.resolveRootLink(st.localCycle);
        if (rl) {
          activeTokenIds.add(`${rl.patId}:${rl.leafK}`);
        }
      }
    }

    if (c !== null && c >= 0 && isAudible && st.active && tr.hasDynamicPan()) {
      const pv = tr.resolvePanVisual(st, activeEvIdx, ph >= 0 ? ph : 0, activeTok);
      if (pv.activePat && pv.activeLeafK !== null) {
        activeTokenIds.add(`${pv.activePat.id}:${pv.activeLeafK}`);
      }
    }

    if (c !== null && c >= 0 && isAudible && st.active && tr.hasChordConfig()) {
      const cv = tr.resolveChordVisual(st, ph >= 0 ? ph : 0);
      if (cv.activePat && cv.activeLeafK !== null) {
        activeTokenIds.add(`${cv.activePat.id}:${cv.activeLeafK}`);
      }
    }

    resolvedStates[ti] = {
      tr,
      st,
      ph,
      k,
      activeEvIdx,
      activeTok,
      activeMidis,
      activeEvChord,
      activeChordName,
      activeStrumDir,
      activeEvStartPh,
      activeEvEndPh,
      activeSlideFromMidi,
      activeBendSemis,
      activeVib,
      activeLegatoKind,
      isAudible,
    };
  }

  if (c !== null && c >= 0 && timeline) {
    const rawB = Math.floor(cc);
    const loopLen = timeline.totalBars;
    const barNum = loopLen ? (rawB % loopLen) + 1 : rawB + 1;
    const activeSlot = timeline.atBar(barNum);
    if (activeSlot.patId) {
      activeTokenIds.add(`${activeSlot.patId}:0`);
    }
  }

  if (isPlaying && nextFastSig !== fastBarSig) {
    onFastBarSig(nextFastSig);
  }

  const tokenSig = [...activeTokenIds].join(',');
  if (tokenSig !== cache.prevTokenSig) {
    cache.prevTokenSig = tokenSig;
    for (const el of cache.activeTkEls) {
      const id = el.dataset.id;
      if (!id || !activeTokenIds.has(id)) {
        el.classList.remove('on');
        cache.activeTkEls.delete(el);
      }
    }
    for (const id of activeTokenIds) {
      const els = cache.tkById.get(id);
      if (!els) continue;
      for (let i = 0; i < els.length; i++) {
        const el = els[i];
        if (!cache.activeTkEls.has(el)) {
          el.classList.add('on');
          cache.activeTkEls.add(el);
        }
      }
    }
  }

  const stateByBlock = new Map<number, (typeof resolvedStates)[number]>();
  // Live chord-notes preview on .chord(...) lines: follows the chord that is playing right now
  if (cache.chordLiveByBlock.size > 0) {
    for (const [blk, els] of cache.chordLiveByBlock) {
      const rs = resolvedStates.find((r) => r.tr.block === blk);
      if (!rs || !rs.activeChordName || rs.activeMidis.length === 0) continue;
      const txt = `${rs.activeChordName}: ${formatChordNotesSummary(rs.activeMidis)}`;
      if (cache.prevChordLiveText.get(blk) === txt) continue;
      cache.prevChordLiveText.set(blk, txt);
      for (let i = 0; i < els.length; i++) els[i].textContent = txt;
    }
  }

  for (let ti = 0; ti < resolvedStates.length; ti++) {
    stateByBlock.set(resolvedStates[ti].tr.block, resolvedStates[ti]);
  }

  const activeDictMatches = new Map<string, string>();
  let nextDictSig = '';
  if (c !== null && c >= 0 && cache.dicts.size > 0) {
    const globalBarNum = timeline ? (Math.floor(cc) % timeline.totalBars) + 1 : Math.floor(cc) + 1;
    const globalSecName = timeline ? timeline.atBar(globalBarNum).name : 'main';

    const linkedStatesBySec = new Map<number, (typeof resolvedStates)[number][]>();
    for (let bi = 0; bi < bindings.length; bi++) {
      const b = bindings[bi];
      if (b.kind !== 'var' || b.value === undefined) continue;
      for (let ti = 0; ti < resolvedStates.length; ti++) {
        const rs = resolvedStates[ti];
        if (rs.tr.source === b.value) {
          let list = linkedStatesBySec.get(b.sectionIndex);
          if (!list) {
            list = [];
            linkedStatesBySec.set(b.sectionIndex, list);
          }
          list.push(rs);
        }
      }
    }

    for (const [dictId, dict] of cache.dicts) {
      let secName: string | null = null;
      const ownRs = stateByBlock.get(dict.bi);
      if (ownRs) {
        if (!ownRs.tr.muted && ownRs.st.active) {
          secName = ownRs.st.sectionName;
        }
      } else {
        const linked = linkedStatesBySec.get(dict.bi);
        if (linked && linked.length > 0) {
          const activeLinked = linked.find((rs) => !rs.tr.muted && rs.st.active);
          if (activeLinked) secName = activeLinked.st.sectionName;
        } else {
          secName = globalSecName;
        }
      }

      if (secName === null) continue;
      const matchedKey = dict.keys.has(secName)
        ? secName
        : dict.keys.has('_')
        ? '_'
        : dict.keys.has('default')
        ? 'default'
        : null;
      if (matchedKey !== null) {
        activeDictMatches.set(dictId, matchedKey);
        nextDictSig += `${dictId}=${matchedKey};`;
      }
    }
  }

  if (nextDictSig !== cache.prevDictSig) {
    cache.prevDictSig = nextDictSig;
    const desiredDictEls = new Set<HTMLElement>();
    for (const [dictId, key] of activeDictMatches) {
      const els = cache.dicts.get(dictId)?.keys.get(key);
      if (els) {
        for (let i = 0; i < els.length; i++) desiredDictEls.add(els[i]);
      }
    }
    for (const el of cache.activeDictEls) {
      if (!desiredDictEls.has(el)) {
        el.classList.remove('on');
        cache.activeDictEls.delete(el);
      }
    }
    for (const el of desiredDictEls) {
      if (!cache.activeDictEls.has(el)) {
        el.classList.add('on');
        cache.activeDictEls.add(el);
      }
    }
  }

  const degSig = [...activeDegs].join(',');
  if (degSig !== cache.prevDegSig) {
    cache.prevDegSig = degSig;
    for (const el of cache.activeDegEls) {
      const key = el.dataset.deg || '';
      if (!activeDegs.has(key)) {
        el.classList.remove('on');
        cache.activeDegEls.delete(el);
      }
    }
    for (const key of activeDegs) {
      const els = cache.degByKey.get(key);
      if (!els) continue;
      for (let i = 0; i < els.length; i++) {
        const el = els[i];
        if (!cache.activeDegEls.has(el)) {
          el.classList.add('on');
          cache.activeDegEls.add(el);
        }
      }
    }
  }

  const updateDynamicKeys = new Set<string>([
    ...cache.dynDotsByKey.keys(),
    ...cache.dynValsByKey.keys(),
    ...cache.dynChoicesByKey.keys(),
  ]);
  for (const dynKey of updateDynamicKeys) {
    const sep = dynKey.indexOf(':');
    if (sep < 0) continue;
    const blk = Number(dynKey.slice(0, sep));
    const method = dynKey.slice(sep + 1);
    const rs = stateByBlock.get(blk);
    if (!rs) continue;
    const vis = rs.tr.resolveControlVisual(
      rs.st,
      method,
      rs.activeEvIdx,
      rs.ph >= 0 ? rs.ph : 0,
      rs.activeTok
    );

    if (vis.kind === 'choice' && vis.strVal !== undefined) {
      if (cache.prevDynChoiceText.get(dynKey) !== vis.strVal) {
        cache.prevDynChoiceText.set(dynKey, vis.strVal);
        const cEls = cache.dynChoicesByKey.get(dynKey);
        if (cEls) {
          for (let i = 0; i < cEls.length; i++) cEls[i].textContent = vis.strVal;
        }
      }
      continue;
    }

    if (vis.numVal !== undefined && Number.isFinite(vis.numVal)) {
      const dots = cache.dynDotsByKey.get(dynKey);
      if (dots && dots.length > 0) {
        const { min, max } = dots[0];
        const ratio = Math.max(0, Math.min(1, (vis.numVal - min) / Math.max(1e-9, max - min)));
        const trStr = `translate(${(ratio * 50).toFixed(1)}px, -50%)`;
        if (cache.prevDynDotTransform.get(dynKey) !== trStr) {
          cache.prevDynDotTransform.set(dynKey, trStr);
          for (let i = 0; i < dots.length; i++) {
            dots[i].el.style.transform = trStr;
          }
        }
        const fmtVal = formatNumberForRange(vis.numVal, min, max);
        if (cache.prevDynValText.get(dynKey) !== fmtVal) {
          cache.prevDynValText.set(dynKey, fmtVal);
          const vEls = cache.dynValsByKey.get(dynKey);
          if (vEls) {
            for (let i = 0; i < vEls.length; i++) vEls[i].textContent = fmtVal;
          }
        }
      }
    }
  }

  const barDur = audio.bar();
  const [mNum, mDen] = meter;
  const subdiv = Math.max(4, Math.min(32, Math.round(mNum * (16 / mDen))));
  const beatStep = 16 % mDen === 0 ? 16 / mDen : 4;
  const lt = I18N[lang];

  for (let ti = 0; ti < resolvedStates.length; ti++) {
    const {
      tr,
      st,
      ph,
      activeTok,
      activeMidis,
      activeEvChord,
      activeChordName,
      activeStrumDir,
      activeEvStartPh,
      activeEvEndPh,
      activeSlideFromMidi,
      activeBendSemis,
      activeVib,
      activeLegatoKind,
      isAudible,
    } = resolvedStates[ti];
    const evs = st.active && st.pat ? st.pat.events(st.localCycle) : [];

    const roll = cache.canvasByBlock.get(tr.block);
    let barMinMidi = Infinity;
    let barMaxMidi = -Infinity;
    let barMidis: number[] = [];

    if (roll && roll.ctx) {
      const { cv, ctx: ctx2d, width: targetW } = roll;
      const H = 56;
      if (cv.width !== targetW) cv.width = targetW;
      if (cv.height !== H) cv.height = H;
      const W = cv.width;

      const chordKey = tr.hasDynamicChord() ? tr.resolveChordVisual(st, 0).val ?? '' : st.chord ?? '';
      const bgKey = `${W}|${mNum}/${mDen}|${isAudible ? 1 : 0}|${st.active && st.pat ? `${st.pat.id}:${st.localCycle}` : 'rest'}|${shift}|${chordKey}|${st.oct}|${st.sc.label(shift)}`;
      if (roll.bgKey !== bgKey || !roll.bgCv) {
        if (!roll.bgCv) {
          roll.bgCv = document.createElement('canvas');
          roll.bgCtx = roll.bgCv.getContext('2d');
        }
        const bgCv = roll.bgCv;
        if (bgCv.width !== W) bgCv.width = W;
        if (bgCv.height !== H) bgCv.height = H;
        const bctx = roll.bgCtx ?? bgCv.getContext('2d');
        roll.bgKey = bgKey;

        const items: RollBar[] = [];
        if (bctx) {
          bctx.fillStyle = '#020403';
          bctx.fillRect(0, 0, W, H);
          for (let i = 0; i <= subdiv; i++) {
            bctx.fillStyle = i % beatStep ? '#08180e' : '#133821';
            bctx.fillRect((i * W) / subdiv, 0, 1, H);
          }

          if (evs.length > 0) {
            const isDrum = tr.kind === 'drum';
            let lo = 0;
            let hi = 1;
            if (isDrum) {
              const rows: string[] = [];
              const seen = new Set<string>();
              for (let i = 0; i < evs.length; i++) {
                const tok = evs[i].tok;
                if (!seen.has(tok)) {
                  seen.add(tok);
                  rows.push(tok);
                }
              }
              hi = Math.max(1, rows.length);
              for (let i = 0; i < evs.length; i++) {
                const e = evs[i];
                items.push({
                  t0: e.t0,
                  t1: e.t1,
                  yVal: rows.indexOf(e.tok),
                  strum: null,
                  hasArtic: false,
                  label: e.tok,
                  x: 0,
                  y: 0,
                  bw: 0,
                  h: 0,
                  drawLabel: false,
                  tx: 0,
                  ty: 0,
                });
              }
            } else {
              for (let i = 0; i < evs.length; i++) {
                const e = evs[i];
                const parsed = parseNoteToken(e.tok, tr.parseMode);
                const noteM = parsed ? noteTokenMidi(parsed, st.sc, shift, st.oct) : null;
                if (noteM === null || !parsed) continue;
                const evChord = tr.hasDynamicChord() ? tr.resolveEventChord(st, e.t0) : st.chord;
                const midis = resolveTokenMidis(st.sc, st.oct, evChord, parsed.deg, noteM, shift, parsed);
                const artTag =
                  (parsed.slideFrom ? '/' : '') +
                  (parsed.bend > 0 ? '↗' : '') +
                  (parsed.vib ? '~' : '') +
                  (parsed.legato ? '⌒' : '');
                const ipaLabel = extractIpaBadge(e.tok);
                const chordName =
                  (evChord || parsed.chordQuality) && midis.length > 1
                    ? formatChordNameFromMidis(midis, noteM, evChord, parsed)
                    : null;
                for (let mi = 0; mi < midis.length; mi++) {
                  const mm = midis[mi];
                  barMidis.push(mm);
                  if (mm < barMinMidi) barMinMidi = mm;
                  if (mm > barMaxMidi) barMaxMidi = mm;
                  const arrow = mi === 0 && parsed.strum ? (parsed.strum === 'D' ? '↓' : '↑') : '';
                  const tag = mi === 0 ? `${arrow}${artTag}` : '';
                  const rootLabel = mi === 0 && chordName ? chordName : midiToName(mm);
                  items.push({
                    t0: e.t0,
                    t1: e.t1,
                    yVal: mm,
                    strum: parsed.strum,
                    hasArtic: artTag.length > 0,
                    label: `${rootLabel}${tag}${mi === 0 && ipaLabel ? ' ' + ipaLabel : ''}`,
                    isChordUpper: mi > 0,
                    x: 0,
                    y: 0,
                    bw: 0,
                    h: 0,
                    drawLabel: false,
                    tx: 0,
                    ty: 0,
                  });
                }
              }
              if (barMinMidi <= barMaxMidi) {
                lo = barMinMidi - 1;
                hi = Math.max(lo + 8, barMaxMidi + 2);
              }
            }

            const h = Math.max(6, isDrum ? H / hi - 2 : Math.min(13, H / (hi - lo)));
            const lastLabelRightByRow = new Map<number, number>();
            bctx.font = 'bold 9px "JetBrains Mono", ui-monospace, monospace';
            bctx.textBaseline = 'middle';
            bctx.textAlign = 'left';

            for (let idx = 0; idx < items.length; idx++) {
              const bItem = items[idx];
              const y = isDrum
                ? (bItem.yVal / hi) * H
                : ((hi - bItem.yVal - 1) / (hi - lo)) * H;
              const x = bItem.t0 * W;
              const bw = Math.max(4, (bItem.t1 - bItem.t0) * W - 1);
              const textW = bItem.label.length * 5.6;
              const tx = Math.min(W - textW - 2, x + 2);
              const ty = Math.max(6, Math.min(H - 6, y + h * 0.5));
              bItem.x = x;
              bItem.y = y;
              bItem.bw = bw;
              bItem.h = h;
              bItem.tx = tx;
              bItem.ty = ty;

              if (!isAudible) {
                bctx.fillStyle = '#25352a';
              } else {
                bctx.fillStyle =
                  bItem.strum === 'U' || bItem.hasArtic
                    ? bItem.isChordUpper
                      ? '#875c18'
                      : '#c78c28'
                    : bItem.isChordUpper
                    ? '#17753a'
                    : '#22a854';
              }
              bctx.fillRect(x, y, bw, h);

              const rowKey = Math.round(bItem.yVal);
              const prevEnd = lastLabelRightByRow.get(rowKey) ?? -999;
              if (x >= prevEnd + 3 && bw >= 12) {
                bItem.drawLabel = true;
                bctx.fillStyle = !isAudible ? '#4f6656' : '#d8f7e3';
                bctx.fillText(bItem.label, tx, ty);
                lastLabelRightByRow.set(rowKey, tx + textW);
              }
            }
          }
        }
        roll.bgItems = items;
        roll.barMinMidi = barMinMidi;
        roll.barMaxMidi = barMaxMidi;
        roll.barMidis = barMidis;
      } else {
        barMinMidi = roll.barMinMidi ?? Infinity;
        barMaxMidi = roll.barMaxMidi ?? -Infinity;
        barMidis = roll.barMidis ?? [];
      }

      if (roll.bgCv) {
        ctx2d.drawImage(roll.bgCv, 0, 0);
      }
      const cachedItems = roll.bgItems;
      if (isAudible && ph >= 0 && cachedItems && cachedItems.length > 0) {
        ctx2d.font = 'bold 9px "JetBrains Mono", ui-monospace, monospace';
        ctx2d.textBaseline = 'middle';
        ctx2d.textAlign = 'left';
        for (let idx = 0; idx < cachedItems.length; idx++) {
          const bItem = cachedItems[idx];
          if (ph < bItem.t0 || ph >= bItem.t1) continue;
          ctx2d.fillStyle =
            bItem.strum === 'U' || bItem.hasArtic
              ? bItem.isChordUpper
                ? '#e5c15e'
                : '#ffe08a'
              : bItem.isChordUpper
              ? '#6ce690'
              : '#9dffb5';
          ctx2d.fillRect(bItem.x, bItem.y, bItem.bw, bItem.h);
          if (bItem.h < 11) {
            ctx2d.strokeStyle = '#020403';
            ctx2d.lineWidth = 2.5;
            ctx2d.strokeText(bItem.label, bItem.tx, bItem.ty);
          }
          ctx2d.fillStyle = bItem.h >= 10 ? '#020804' : '#e8fff0';
          ctx2d.fillText(bItem.label, bItem.tx, bItem.ty);
        }
      }

      if (ph >= 0) {
        ctx2d.fillStyle = '#ffb454cc';
        ctx2d.fillRect(ph * W, 0, 1.5, H);
      }
    } else if (evs.length > 0 && tr.kind !== 'drum') {
      for (let i = 0; i < evs.length; i++) {
        const parsed = parseNoteToken(evs[i].tok, tr.parseMode);
        const noteM = parsed ? noteTokenMidi(parsed, st.sc, shift, st.oct) : null;
        if (noteM === null || !parsed) continue;
        const evChord = tr.hasDynamicChord() ? tr.resolveEventChord(st, evs[i].t0) : st.chord;
        const midis = resolveTokenMidis(st.sc, st.oct, evChord, parsed.deg, noteM, shift, parsed);
        for (const mm of midis) {
          barMidis.push(mm);
          if (mm < barMinMidi) barMinMidi = mm;
          if (mm > barMaxMidi) barMaxMidi = mm;
        }
      }
    }

    const fretEntry = cache.fretCanvasByBlock.get(tr.block);
    if (fretEntry && fretEntry.ctx && (st.inst === 'guitar' || st.inst === 'trem')) {
      const { cv, ctx: fctx, width: targetW } = fretEntry;
      const FH = 96;
      if (cv.width !== targetW) cv.width = targetW;
      if (cv.height !== FH) cv.height = FH;
      const hasNoteEv = isAudible && st.active && st.pat && activeMidis.length > 0 && activeEvStartPh >= 0;
      if (hasNoteEv) {
        const evSig = `${st.localCycle}:${activeEvStartPh.toFixed(6)}:${activeTok}`;
        if (cache.fretLastEvSigByBlock.get(tr.block) !== evSig) {
          const prevCur = cache.fretCurHitByBlock.get(tr.block);
          if (prevCur) cache.fretPrevHitByBlock.set(tr.block, prevCur);
          cache.fretLastEvSigByBlock.set(tr.block, evSig);
        }
      }
      const prevFretHit = cache.fretPrevHitByBlock.get(tr.block) ?? null;
      const noteDurSec =
        activeEvStartPh >= 0 && activeEvEndPh > activeEvStartPh
          ? Math.max(0.05, ((activeEvEndPh - activeEvStartPh) * barDur) / Math.max(0.25, tr.fastVal))
          : 0.35;
      const trackVib = st.p.vib ?? 0;

      // Strum ball: strokes from the current and neighbouring bars (continuity of the hand motion)
      let strumBall = null as ReturnType<typeof computeStrumBall>;
      if (st.inst === 'guitar' && c !== null && c >= 0 && ph >= 0 && isAudible) {
        const fv = Math.max(0.25, tr.fastVal);
        const kBar = Math.floor(cc * tr.fastVal);
        const secPerBar = barDur / fv;
        const strokes = collectStrumStrokes(
          (off) => {
            const kk = kBar + off;
            if (kk < 0) return null;
            const sk = off === 0 ? st : tr.resolveAtBar(kk);
            return sk.active && sk.pat ? { active: true, events: sk.pat.allEvents(sk.localCycle) } : null;
          },
          secPerBar,
          (tok) => (tr.kind === 'note' ? parseNoteToken(tok, tr.parseMode)?.strum ?? null : null)
        );
        if (strokes.length > 0) {
          const amt = st.p.spread ?? 0.48;
          const step = st.amp === 'acoustic' ? 0.036 : st.amp === 'clean' ? 0.028 : 0.014;
          strumBall = computeStrumBall(strokes, ph * secPerBar, step * Math.max(0, amt) * 5, secPerBar);
        }
      }
      const renderedHits = drawGuitarFretboard(fctx, targetW, FH, {
        activeMidis,
        barMidis,
        barMinMidi,
        barMaxMidi,
        strumDir: activeStrumDir,
        strumAgeSec:
          activeEvStartPh >= 0 && ph >= 0
            ? Math.max(0, ((ph - activeEvStartPh) * barDur) / Math.max(0.25, tr.fastVal))
            : 0,
        noteDurSec,
        timeSec: (cc >= 0 ? cc : 0) * barDur,
        muted: !isAudible,
        resting: !st.active || !st.pat,
        chordLabel: activeChordName ?? activeEvChord ?? st.chord,
        prevHit: prevFretHit,
        slideFromMidi: activeSlideFromMidi,
        bendSemis: activeBendSemis,
        vibAmt: Math.max(activeVib ? 0.75 : 0, trackVib),
        legatoKind: activeLegatoKind,
        pm: st.p.pm ?? 0,
        strumBall,
      });
      if (!isAudible || !st.active || !st.pat) {
        cache.fretPrevHitByBlock.delete(tr.block);
        cache.fretCurHitByBlock.delete(tr.block);
        cache.fretLastEvSigByBlock.delete(tr.block);
      } else if (renderedHits.length === 1) {
        cache.fretCurHitByBlock.set(tr.block, renderedHits[0]);
      } else if (renderedHits.length > 1) {
        cache.fretCurHitByBlock.set(
          tr.block,
          renderedHits[Math.floor(renderedHits.length / 2)]
        );
      }
    }

    const nowEl = cache.nowByBlock.get(tr.block);
    if (nowEl) {
      let nextNow = '·';
      if (tr.muted) {
        nextNow = lt.mutedWord;
      } else if (tr.needsScale()) {
        nextNow = '+ .scale()';
      } else if (!isAudible) {
        nextNow = lt.soloOffWord;
      } else if (!st.active || !st.pat) {
        nextNow = lt.restBarWord(st.barNum);
      } else if (c !== null && tr._now !== undefined) {
        const tok = tr._now;
        const parsedNow = tr.kind === 'note' ? parseNoteToken(tok, tr.parseMode) : null;
        if (parsedNow) {
          const arrow = parsedNow.strum === 'D' ? '↓' : parsedNow.strum === 'U' ? '↑' : '';
          const artSuffix =
            (parsedNow.bend > 0 ? ` ↗b${parsedNow.bend}` : '') +
            (parsedNow.vib ? ' ~vib' : '') +
            (parsedNow.legato ? ' ⌒leg' : '');
          const mNow = noteTokenMidi(parsedNow, st.sc, shift, st.oct);
          const fromM = slideFromMidi(parsedNow, st.sc, shift, st.oct);
          const slidePrefix = fromM !== null ? `${midiToName(fromM)}/` : '';
          const evPh = activeEvStartPh >= 0 ? activeEvStartPh : ph >= 0 ? ph : 0;
          const evChord = tr.hasDynamicChord() ? tr.resolveEventChord(st, evPh) : st.chord;
          const chordTitle =
            mNow !== null && (evChord || parsedNow.chordQuality)
              ? formatChordNameFromMidis(
                  resolveTokenMidis(st.sc, st.oct, evChord, parsedNow.deg, mNow, shift, parsedNow),
                  mNow,
                  evChord,
                  parsedNow
                )
              : null;
          nextNow =
            parsedNow.deg !== null && mNow !== null
              ? `deg ${parsedNow.deg}${arrow} → ${slidePrefix}${chordTitle ?? midiToName(mNow)}${artSuffix}`
              : `${slidePrefix}${chordTitle ?? parsedNow.pitchTok}${arrow}${artSuffix}`;
        } else {
          nextNow = tok;
        }
      }
      if (cache.prevNowText.get(tr.block) !== nextNow) {
        cache.prevNowText.set(tr.block, nextNow);
        nowEl.textContent = nextNow;
      }
    }
  }

  if (audio.an && scopeCanvas) {
    const sctx = scopeCanvas.getContext('2d');
    if (sctx) {
      audio.an.getByteTimeDomainData(scopeBuf);
      sctx.fillStyle = '#020403';
      sctx.fillRect(0, 0, scopeCanvas.width, scopeCanvas.height);
      sctx.strokeStyle = '#3dff7a';
      sctx.lineWidth = 1.5;
      sctx.beginPath();
      for (let i = 0; i < scopeCanvas.width; i++) {
        const v = scopeBuf[Math.floor((i * scopeBuf.length) / scopeCanvas.width)] / 255;
        if (i === 0) sctx.moveTo(i, v * scopeCanvas.height);
        else sctx.lineTo(i, v * scopeCanvas.height);
      }
      sctx.stroke();
    }
  }

  if (statEl && c !== null && c >= 0) {
    const rawB = Math.floor(c);
    const barNum = songLoopBars ? (rawB % songLoopBars) + 1 : rawB + 1;
    const stepNum = Math.floor((c - rawB) * subdiv) + 1;
    const barStr = songLoopBars
      ? `${String(barNum).padStart(2, '0')}/${songLoopBars}`
      : String(barNum).padStart(2, '0');
    const secLabel = timeline ? `[${timeline.atBar(barNum).name.toUpperCase()}] ` : '';
    const modeWord = audio.playing ? (loopRange ? 'LOOP' : lt.statusPlay) : 'PAUSE';
    const nextStat = `${modeWord} · ${secLabel}${lt.barWord} ${barStr} · STEP ${String(stepNum).padStart(2, '0')}`;
    if (nextStat !== cache.prevStatText) {
      cache.prevStatText = nextStat;
      statEl.textContent = nextStat;
    }
  }
}
