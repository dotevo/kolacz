import { StrumDir } from './dsl';
import { midiToName } from './scales';
import { strumBallScreenY, type StrumBallState } from './strumBall';

export interface GuitarTuning {
  label: string;
  strings: number[]; // length 6, index 0 = lowest bass string (6th) .. index 5 = highest treble string (1st)
  names: string[];
}

export interface FretHit {
  stringIdx: number; // 0 (low E) .. 5 (high e)
  fret: number;      // 0 (open) .. 24
  midi: number;
  noteName: string;
}

const STANDARD_TUNING: GuitarTuning = {
  label: 'STD E',
  strings: [40, 45, 50, 55, 59, 64],
  names: ['E2', 'A2', 'D3', 'G3', 'B3', 'e4'],
};

const DROP_D_TUNING: GuitarTuning = {
  label: 'DROP D',
  strings: [38, 45, 50, 55, 59, 64],
  names: ['D2', 'A2', 'D3', 'G3', 'B3', 'e4'],
};

const DROP_C_TUNING: GuitarTuning = {
  label: 'DROP C',
  strings: [36, 43, 48, 53, 57, 62],
  names: ['C2', 'G2', 'C3', 'F3', 'A3', 'd4'],
};

const B_STD_TUNING: GuitarTuning = {
  label: 'B STD',
  strings: [35, 40, 45, 50, 54, 59],
  names: ['B1', 'E2', 'A2', 'D3', 'F#3', 'b3'],
};

export function selectGuitarTuning(minMidi: number): GuitarTuning {
  if (!Number.isFinite(minMidi) || minMidi >= 40) return STANDARD_TUNING;
  if (minMidi >= 38) return DROP_D_TUNING;
  if (minMidi >= 36) return DROP_C_TUNING;
  if (minMidi >= 35) return B_STD_TUNING;
  const shiftDown = Math.ceil((40 - minMidi) / 12) * 12;
  const strings = STANDARD_TUNING.strings.map((m) => m - shiftDown);
  return {
    label: `LOW ${midiToName(strings[0])}`,
    strings,
    names: strings.map((m) => midiToName(m)),
  };
}

export function estimateBarHandPosition(
  barMidis: number[],
  tuningStrings: number[] = STANDARD_TUNING.strings,
  prevCenterFret?: number
): number {
  if (barMidis.length === 0) return prevCenterFret ?? 5;
  const uniq = Array.from(new Set(barMidis.map((m) => Math.round(m))));

  let bestCenter = 3;
  let bestTotalCost = Infinity;

  // Search 5-fret hand boxes [boxStart .. boxStart + 4]
  for (let boxStart = 1; boxStart <= 19; boxStart++) {
    const center = boxStart + 2;
    let totalCost = boxStart * 0.06;
    if (prevCenterFret !== undefined) {
      totalCost += Math.abs(center - prevCenterFret) * 0.14;
    }

    for (let i = 0; i < uniq.length; i++) {
      const m = uniq[i];
      let minNoteCost = Infinity;
      for (let s = 0; s < tuningStrings.length; s++) {
        const f = m - tuningStrings[s];
        if (f < 0 || f > 24) continue;
        let cost: number;
        if (f === 0) {
          cost = boxStart <= 3 ? 0.25 : 4.2;
        } else if (f >= boxStart && f <= boxStart + 4) {
          cost = Math.abs(f - center) * 0.22;
        } else {
          const dist = f < boxStart ? boxStart - f : f - (boxStart + 4);
          cost = dist * 2.4 + (dist > 3 ? (dist - 3) * 1.8 : 0);
        }
        if (cost < minNoteCost) minNoteCost = cost;
      }
      totalCost += minNoteCost === Infinity ? 30 : minNoteCost;
    }

    if (totalCost < bestTotalCost) {
      bestTotalCost = totalCost;
      bestCenter = center;
    }
  }

  return bestCenter;
}

export function mapNotesToFretboard(
  rawMidis: number[],
  tuningStrings: number[] = STANDARD_TUNING.strings,
  preferredCenterFret?: number,
  prevHit?: { stringIdx: number; fret: number } | null
): FretHit[] {
  if (rawMidis.length === 0) return [];
  const uniq = Array.from(new Set(rawMidis.map((m) => Math.round(m)))).sort((a, b) => a - b);
  const midis = uniq.length > 6 ? [uniq[0], ...uniq.slice(uniq.length - 5)] : uniq;

  const candidatesPerNote: { stringIdx: number; fret: number }[][] = midis.map((m) => {
    const list: { stringIdx: number; fret: number }[] = [];
    for (let s = 0; s < tuningStrings.length; s++) {
      const f = m - tuningStrings[s];
      if (f >= 0 && f <= 24) {
        list.push({ stringIdx: s, fret: f });
      }
    }
    return list;
  });

  // Single note: pick balanced ergonomic position inside the hand box, preferring string switches over big fret jumps
  if (midis.length === 1) {
    const cands = candidatesPerNote[0];
    if (cands.length === 0) {
      // Clamp onto nearest boundary string
      const m = midis[0];
      const s = m < tuningStrings[0] ? 0 : tuningStrings.length - 1;
      const fret = Math.max(0, Math.min(24, m - tuningStrings[s]));
      return [{ stringIdx: s, fret, midi: m, noteName: midiToName(m) }];
    }
    let best = cands[0];
    let bestCost = Infinity;
    for (const c of cands) {
      let anchorCost: number;
      if (preferredCenterFret !== undefined) {
        if (c.fret === 0) {
          anchorCost = preferredCenterFret <= 4.0 ? -0.35 : 4.8;
        } else {
          const d = Math.abs(c.fret - preferredCenterFret);
          anchorCost = d <= 2.5 ? d * 0.6 : 2.5 * 0.6 + (d - 2.5) * 3.2;
        }
      } else {
        const openBonus = c.fret === 0 ? -0.7 : 0;
        anchorCost = c.fret * 0.45 + (c.fret > 15 ? (c.fret - 15) * 1.8 : 0) + openBonus;
      }

      let contCost = 0;
      if (prevHit) {
        const slideDist = c.fret === 0 && prevHit.fret === 0 ? 0 : Math.abs(c.fret - prevHit.fret);
        const strDiff = Math.abs(c.stringIdx - prevHit.stringIdx);
        contCost =
          slideDist * 0.48 +
          (strDiff === 0 && slideDist > 4 ? 2.8 : 0) +
          (strDiff > 2 ? (strDiff - 2) * 0.35 : 0);
      }

      const posPref = midis[0] >= 60 ? (5 - c.stringIdx) * 0.08 : c.stringIdx * 0.06;
      const cost = anchorCost + contCost + posPref;
      if (cost < bestCost) {
        bestCost = cost;
        best = c;
      }
    }
    return [{ stringIdx: best.stringIdx, fret: best.fret, midi: midis[0], noteName: midiToName(midis[0]) }];
  }

  // Multi-note chord: search strictly increasing string assignment (s0 < s1 < ... < sk-1)
  let bestCombo: { stringIdx: number; fret: number }[] | null = null;
  let bestScore = Infinity;
  const cur: { stringIdx: number; fret: number }[] = [];

  const search = (idx: number, minStr: number) => {
    if (idx === midis.length) {
      let minPosFret = Infinity;
      let maxPosFret = -Infinity;
      let sumFret = 0;
      let openCount = 0;
      for (const item of cur) {
        sumFret += item.fret;
        if (item.fret === 0) {
          openCount++;
        } else {
          if (item.fret < minPosFret) minPosFret = item.fret;
          if (item.fret > maxPosFret) maxPosFret = item.fret;
        }
      }
      const span = maxPosFret >= minPosFret ? maxPosFret - minPosFret : 0;
      const stretchPenalty = span > 4 ? (span - 4) * 18 : 0;
      const anchorPenalty =
        preferredCenterFret !== undefined && maxPosFret >= minPosFret
          ? Math.abs((minPosFret + maxPosFret) * 0.5 - preferredCenterFret) * 0.6
          : 0;
      const score =
        span * 4.0 +
        stretchPenalty +
        (sumFret / cur.length) * 0.45 -
        openCount * 0.8 +
        anchorPenalty;
      if (score < bestScore) {
        bestScore = score;
        bestCombo = cur.map((x) => ({ ...x }));
      }
      return;
    }

    const cands = candidatesPerNote[idx];
    for (let i = 0; i < cands.length; i++) {
      const c = cands[i];
      if (c.stringIdx < minStr) continue;
      cur.push(c);
      search(idx + 1, c.stringIdx + 1);
      cur.pop();
    }
  };

  search(0, 0);

  if (bestCombo) {
    return (bestCombo as { stringIdx: number; fret: number }[]).map((c, i) => ({
      stringIdx: c.stringIdx,
      fret: c.fret,
      midi: midis[i],
      noteName: midiToName(midis[i]),
    }));
  }

  // Fallback greedy distinct-string assignment if wide interval exceeds standard reach
  const used = new Set<number>();
  const out: FretHit[] = [];
  for (let i = 0; i < midis.length; i++) {
    const m = midis[i];
    const cands = candidatesPerNote[i].filter((c) => !used.has(c.stringIdx));
    if (cands.length > 0) {
      cands.sort((a, b) => a.fret - b.fret);
      const chosen = cands[0];
      used.add(chosen.stringIdx);
      out.push({ stringIdx: chosen.stringIdx, fret: chosen.fret, midi: m, noteName: midiToName(m) });
    }
  }
  return out.sort((a, b) => a.stringIdx - b.stringIdx);
}

const INLAY_FRETS = new Set([3, 5, 7, 9, 12, 15, 17, 19, 21]);
const LABEL_FRETS = new Set([3, 5, 7, 9, 12, 15, 17, 19, 21]);

export interface FretboardDrawOpts {
  activeMidis: number[];
  barMidis?: number[];
  barMinMidi: number;
  barMaxMidi: number;
  strumDir: StrumDir | null;
  strumAgeSec: number;
  noteDurSec?: number;
  timeSec: number;
  muted: boolean;
  resting: boolean;
  chordLabel?: string | null;
  preferredFret?: number;
  prevHit?: { stringIdx: number; fret: number } | null;
  slideFromMidi?: number | null;
  bendSemis?: number;
  vibAmt?: number;
  legatoKind?: 'H' | 'P' | null;
  pm?: number;
  strumBall?: StrumBallState | null;
}

function mapSlideToSingleString(
  fromMidiRaw: number,
  toMidiRaw: number,
  tuningStrings: number[],
  preferredCenterFret?: number,
  prevHit?: { stringIdx: number; fret: number } | null
): { hit: FretHit; fromFret: number } | null {
  const fromMidi = Math.round(fromMidiRaw);
  const toMidi = Math.round(toMidiRaw);
  let best: { stringIdx: number; toFret: number; fromFret: number } | null = null;
  let bestCost = Infinity;

  for (let s = 0; s < tuningStrings.length; s++) {
    const toFret = toMidi - tuningStrings[s];
    const fromFret = fromMidi - tuningStrings[s];
    if (toFret < 0 || toFret > 24 || fromFret < 0 || fromFret > 24) continue;
    const midFret = (fromFret + toFret) * 0.5;
    let cost =
      preferredCenterFret !== undefined
        ? Math.abs(midFret - preferredCenterFret) * 0.8
        : midFret * 0.35;
    if (fromFret === 0 || toFret === 0) cost += 0.65;
    if (prevHit) {
      cost +=
        Math.abs(fromFret - prevHit.fret) * 0.45 +
        Math.abs(s - prevHit.stringIdx) * 0.25;
    }
    cost += toMidi >= 60 ? (5 - s) * 0.08 : s * 0.06;
    if (cost < bestCost) {
      bestCost = cost;
      best = { stringIdx: s, toFret, fromFret };
    }
  }

  if (!best) return null;
  return {
    hit: {
      stringIdx: best.stringIdx,
      fret: best.toFret,
      midi: toMidi,
      noteName: midiToName(toMidi),
    },
    fromFret: best.fromFret,
  };
}

const fretBgCache = new Map<string, HTMLCanvasElement>();
const MAX_FRET_BG_CACHE = 16;

function getFretboardBgCanvas(
  W: number,
  H: number,
  tuning: GuitarTuning,
  maxFret: number,
  padLeft: number,
  padRight: number,
  neckTop: number,
  neckH: number,
  nutX: number,
  usableW: number,
  fretW: number
): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;
  const key = `${W}x${H}|${tuning.label}|${maxFret}|${padRight}`;
  const cached = fretBgCache.get(key);
  if (cached) return cached;

  const cv = document.createElement('canvas');
  cv.width = W;
  cv.height = H;
  const ctx = cv.getContext('2d');
  if (!ctx) return null;

  ctx.fillStyle = '#030604';
  ctx.fillRect(0, 0, W, H);

  // Top header bar (0..15px)
  ctx.fillStyle = '#07110a';
  ctx.fillRect(0, 0, W, 15);
  ctx.fillStyle = '#14331f';
  ctx.fillRect(0, 15, W, 1);

  ctx.font = 'bold 9px "JetBrains Mono", ui-monospace, monospace';
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.fillStyle = '#5a8c6b';
  ctx.fillText(`GRYF · ${tuning.label}`, 6, 8);

  // Rosewood fretboard surface
  const neckBot = neckTop + neckH;
  const grad = ctx.createLinearGradient(0, neckTop, 0, neckBot);
  grad.addColorStop(0, '#0a110c');
  grad.addColorStop(0.5, '#0f1812');
  grad.addColorStop(1, '#080e0a');
  ctx.fillStyle = grad;
  ctx.fillRect(nutX, neckTop, usableW, neckH);

  // Nut (separating fret 0 open strings from fretted neck)
  ctx.fillStyle = '#9db8a6';
  ctx.fillRect(nutX - 2, neckTop, 3, neckH);

  // Fret wires + pearl inlay dots + fret numbers
  for (let f = 1; f <= maxFret; f++) {
    const fx = nutX + f * fretW;
    ctx.fillStyle = '#264431';
    ctx.fillRect(Math.round(fx), neckTop, 1, neckH);

    const midX = fx - fretW * 0.5;
    if (INLAY_FRETS.has(f)) {
      ctx.fillStyle = '#1b3826';
      if (f === 12) {
        ctx.beginPath();
        ctx.arc(midX, neckTop + neckH * 0.3, 2.3, 0, Math.PI * 2);
        ctx.arc(midX, neckTop + neckH * 0.7, 2.3, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.beginPath();
        ctx.arc(midX, neckTop + neckH * 0.5, 2.3, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    if (LABEL_FRETS.has(f)) {
      ctx.font = '8px "JetBrains Mono", ui-monospace, monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#487056';
      ctx.fillText(String(f), midX, H - 6);
    }
  }

  // Static muted tuning labels
  ctx.font = '8px "JetBrains Mono", ui-monospace, monospace';
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#4e755c';
  for (let drawRow = 0; drawRow < 6; drawRow++) {
    const sIdx = 5 - drawRow;
    const sy = neckTop + ((drawRow + 0.5) / 6) * neckH;
    ctx.fillText(tuning.names[sIdx], padLeft - 4, sy);
  }

  if (fretBgCache.size >= MAX_FRET_BG_CACHE) {
    const firstKey = fretBgCache.keys().next().value;
    if (firstKey !== undefined) fretBgCache.delete(firstKey);
  }
  fretBgCache.set(key, cv);
  return cv;
}

export function drawGuitarFretboard(
  ctx: CanvasRenderingContext2D,
  W: number,
  H: number,
  opts: FretboardDrawOpts
): FretHit[] {
  const {
    activeMidis,
    barMidis,
    barMinMidi,
    barMaxMidi,
    strumDir,
    strumAgeSec,
    timeSec,
    muted,
    resting,
    chordLabel,
  } = opts;

  const slideFromMidi =
    opts.slideFromMidi !== undefined && opts.slideFromMidi !== null && Number.isFinite(opts.slideFromMidi)
      ? opts.slideFromMidi
      : null;

  const minMidiForTuning = Math.min(
    Number.isFinite(barMinMidi) ? barMinMidi : 40,
    activeMidis.length > 0 ? Math.min(...activeMidis) : 40,
    slideFromMidi !== null ? slideFromMidi : 40
  );
  const tuning = selectGuitarTuning(minMidiForTuning);
  const centerFret =
    opts.preferredFret !== undefined
      ? opts.preferredFret
      : barMidis && barMidis.length > 0
      ? estimateBarHandPosition(barMidis, tuning.strings, opts.prevHit?.fret)
      : opts.prevHit?.fret;

  let hits: FretHit[];
  const slideFromFretByStr = new Map<number, number>();
  if (muted || resting) {
    hits = [];
  } else if (slideFromMidi !== null && activeMidis.length === 1) {
    const singleSlide = mapSlideToSingleString(
      slideFromMidi,
      activeMidis[0],
      tuning.strings,
      centerFret,
      opts.prevHit
    );
    if (singleSlide) {
      hits = [singleSlide.hit];
      slideFromFretByStr.set(singleSlide.hit.stringIdx, singleSlide.fromFret);
    } else {
      hits = mapNotesToFretboard(activeMidis, tuning.strings, centerFret, opts.prevHit);
      if (hits.length > 0) {
        const clampedFrom = Math.max(
          0,
          Math.min(24, Math.round(slideFromMidi) - tuning.strings[hits[0].stringIdx])
        );
        slideFromFretByStr.set(hits[0].stringIdx, clampedFrom);
      }
    }
  } else {
    hits = mapNotesToFretboard(activeMidis, tuning.strings, centerFret, opts.prevHit);
    if (slideFromMidi !== null && hits.length > 0 && activeMidis.length > 0) {
      const semisDelta = Math.round(activeMidis[0] - slideFromMidi);
      for (const h of hits) {
        slideFromFretByStr.set(h.stringIdx, Math.max(0, Math.min(24, h.fret - semisDelta)));
      }
    }
  }

  const hitByStr = new Map<number, FretHit>();
  let maxHitFret = 0;
  for (const h of hits) {
    hitByStr.set(h.stringIdx, h);
    if (h.fret > maxHitFret) maxHitFret = h.fret;
  }
  for (const ff of slideFromFretByStr.values()) {
    if (ff > maxHitFret) maxHitFret = ff;
  }

  const estBarTopFret = Number.isFinite(barMaxMidi) ? barMaxMidi - tuning.strings[5] : 0;
  const maxFret = maxHitFret > 17 || estBarTopFret > 17 ? 22 : 17;

  // Fretboard geometry
  const padLeft = 28; // String labels + open string zone
  const strumBall = opts.strumBall ?? null;
  const padRight = strumBall ? 34 : strumDir ? 18 : 8;
  const neckTop = 18;
  const neckBot = H - 12;
  const neckH = Math.max(42, neckBot - neckTop);
  const rowStep = neckH / 6;
  const nutX = padLeft + 14;
  const usableW = Math.max(80, W - nutX - padRight);
  const fretW = usableW / maxFret;
  const fretBoxX = (fret: number) => (fret === 0 ? nutX - 7 : nutX + (fret - 0.5) * fretW);

  // Articulation envelopes matched to AudioEngine (audio.ts)
  const durSec = Math.max(0.05, opts.noteDurSec ?? 0.35);
  const ageSec = Math.max(0, strumAgeSec);
  const hasSlide = slideFromFretByStr.size > 0 && hits.length > 0 && !muted && !resting;
  const slideDur = hasSlide ? Math.min(0.14, Math.max(0.032, durSec * 0.4)) : 0;
  const slideProg = hasSlide ? Math.min(1, ageSec / Math.max(0.008, slideDur)) : 1;
  const slideEase = 1 - Math.pow(1 - slideProg, 2);

  const bendSemis = !muted && !resting ? Math.max(0, opts.bendSemis ?? 0) : 0;
  const hasBend = bendSemis > 0 && hits.length > 0;
  let bendProg = 0;
  if (hasBend) {
    const bendStart = hasSlide ? slideDur : Math.min(0.045, durSec * 0.15);
    const bendEnd = Math.min(
      durSec + 0.04,
      bendStart + Math.min(0.24, Math.max(0.05, durSec * 0.48))
    );
    if (ageSec >= bendStart) {
      bendProg =
        bendEnd > bendStart + 0.004
          ? Math.min(1, (ageSec - bendStart) / (bendEnd - bendStart))
          : 1;
    }
  }

  const vibAmt = !muted && !resting ? Math.max(0, opts.vibAmt ?? 0) : 0;
  const vibDelay =
    bendSemis > 0 ? Math.min(durSec * 0.45, 0.16) : Math.min(durSec * 0.25, 0.06);
  const vibEnv = vibAmt > 0 && ageSec >= vibDelay ? Math.min(1, (ageSec - vibDelay) / 0.14) : 0;
  const vibShiftPx =
    vibEnv > 0
      ? Math.sin((ageSec - vibDelay) * Math.PI * 2 * 5.4) * (1.8 + vibAmt * 2.8) * vibEnv
      : 0;

  const pmAmt = !muted && !resting ? Math.max(0, opts.pm ?? 0) : 0;
  const isPalmMuted = pmAmt > 0.25 && hits.length > 0;
  const legatoKind = !muted && !resting ? (opts.legatoKind ?? null) : null;

  const bg = getFretboardBgCanvas(
    W,
    H,
    tuning,
    maxFret,
    padLeft,
    padRight,
    neckTop,
    neckH,
    nutX,
    usableW,
    fretW
  );
  if (bg) {
    ctx.drawImage(bg, 0, 0);
  } else {
    ctx.fillStyle = '#030604';
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = '#07110a';
    ctx.fillRect(0, 0, W, 15);
    ctx.fillStyle = '#14331f';
    ctx.fillRect(0, 15, W, 1);
    ctx.font = 'bold 9px "JetBrains Mono", ui-monospace, monospace';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.fillStyle = '#5a8c6b';
    ctx.fillText(`GRYF · ${tuning.label}`, 6, 8);
  }

  ctx.font = 'bold 9px "JetBrains Mono", ui-monospace, monospace';
  ctx.textBaseline = 'middle';
  if (muted) {
    ctx.textAlign = 'right';
    ctx.fillStyle = '#804646';
    ctx.fillText('muted', W - 6, 8);
  } else if (resting) {
    ctx.textAlign = 'right';
    ctx.fillStyle = '#4a6b55';
    ctx.fillText('~ rest', W - 6, 8);
  } else if (hits.length > 0) {
    const dirLabel = strumDir === 'D' ? '↓ DOWN  ' : strumDir === 'U' ? '↑ UP  ' : '';
    const notesStr = hits
      .map((h) => {
        const ff = slideFromFretByStr.get(h.stringIdx);
        return ff !== undefined ? `${h.noteName}(f${ff}→${h.fret})` : `${h.noteName}(f${h.fret})`;
      })
      .join(' ');
    const artTags: string[] = [];
    if (bendSemis > 0) artTags.push(`↗+${bendSemis}`);
    if (vibAmt > 0) artTags.push('~vib');
    if (legatoKind) artTags.push(`⌒${legatoKind}`);
    if (isPalmMuted) artTags.push('PM');
    const artSuffix = artTags.length > 0 ? ` [${artTags.join(' ')}]` : '';
    const fullStr = chordLabel
      ? `${dirLabel}${chordLabel}: ${notesStr}${artSuffix}`
      : `${dirLabel}${notesStr}${artSuffix}`;
    ctx.textAlign = 'right';
    ctx.fillStyle =
      bendSemis > 0 ? '#ffc456' : strumDir === 'U' ? '#ffe08a' : '#8be9a8';
    ctx.fillText(fullStr.slice(0, Math.floor((W - 95) / 5.5)), W - 6, 8);
  }

  // Active strum sweep progression across hit strings
  const sortedHitStrs = hits.map((h) => h.stringIdx).sort((a, b) => a - b);
  const orderedStrs = strumDir === 'U' ? [...sortedHitStrs].reverse() : sortedHitStrs;
  const stepSec = 0.016;
  const topHitStr = sortedHitStrs.length > 0 ? sortedHitStrs[sortedHitStrs.length - 1] : -1;

  // Compute live per-string marker coordinates so strings, bends, slides & markers stay locked
  const hitStateByStr = new Map<
    number,
    {
      hit: FretHit;
      sy: number;
      markerX: number;
      markerY: number;
      anchorX: number;
      fromFret: number | null;
      fromX: number;
      bent: boolean;
      bendOffsetY: number;
      vibOffsetY: number;
      struckYet: boolean;
      vibDecay: number;
    }
  >();

  for (const hit of hits) {
    const drawRow = 5 - hit.stringIdx;
    const sy = neckTop + ((drawRow + 0.5) / 6) * neckH;
    const orderPos = orderedStrs.indexOf(hit.stringIdx);
    const delaySec = Math.max(0, orderPos) * stepSec;
    const struckYet = !strumDir || strumAgeSec >= delaySec - 0.008;
    const localAge = Math.max(0, strumAgeSec - delaySec);
    const vibDecay = struckYet ? Math.exp(-localAge * 4.5) : 0;

    const fromFret = slideFromFretByStr.get(hit.stringIdx) ?? null;
    const toX = fretBoxX(hit.fret);
    const fromX = fromFret !== null ? fretBoxX(fromFret) : toX;
    const markerX = fromFret !== null ? fromX + (toX - fromX) * slideEase : toX;
    const anchorX =
      fromFret !== null
        ? fromFret === 0 && slideEase < 0.05
          ? nutX
          : markerX
        : hit.fret === 0
        ? nutX
        : toX;

    const applyBendHere = hasBend && (hits.length === 1 || hit.stringIdx === topHitStr);
    const bendDir = hit.stringIdx <= 2 ? -1 : 1;
    const maxBendPx = Math.min(rowStep * 1.45, 5 + bendSemis * 3.4);
    const bendOffsetY = applyBendHere ? bendDir * maxBendPx * bendProg : 0;
    const vibOffsetY =
      vibAmt > 0 && (hit.fret > 0 || applyBendHere) ? vibShiftPx : 0;
    const markerY = Math.max(
      neckTop + 4,
      Math.min(neckBot - 4, sy + bendOffsetY + vibOffsetY)
    );

    hitStateByStr.set(hit.stringIdx, {
      hit,
      sy,
      markerX,
      markerY,
      anchorX,
      fromFret,
      fromX,
      bent: applyBendHere,
      bendOffsetY,
      vibOffsetY,
      struckYet,
      vibDecay,
    });
  }

  // Draw 6 strings: top = stringIdx 5 (1st / High e4), bottom = stringIdx 0 (6th / Low E2)
  for (let drawRow = 0; drawRow < 6; drawRow++) {
    const sIdx = 5 - drawRow;
    const sy = neckTop + ((drawRow + 0.5) / 6) * neckH;
    const st = hitStateByStr.get(sIdx);
    const baseGauge = 0.8 + (5 - drawRow) * 0.24;

    if (!st) {
      ctx.fillStyle = drawRow >= 3 ? '#3b5745' : '#2d4736';
      ctx.fillRect(nutX - 2, sy - baseGauge * 0.5, usableW + 2, baseGauge);
      continue;
    }

    const { hit, markerY, anchorX, bent, bendOffsetY, struckYet, vibDecay } = st;

    // Highlight active string tuning label on far left
    ctx.fillStyle = '#030604';
    ctx.fillRect(2, sy - 5, padLeft - 4, 10);
    ctx.font = '8px "JetBrains Mono", ui-monospace, monospace';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = bent && bendProg > 0.15 ? '#ffb347' : strumDir === 'U' ? '#ffe08a' : '#3dff7a';
    ctx.fillText(tuning.names[sIdx], padLeft - 4, sy);

    // Behind-the-finger muted segment (connects nut to bent/vibrating finger Y!)
    if (anchorX > nutX + 0.5) {
      ctx.strokeStyle = '#253c2d';
      ctx.lineWidth = baseGauge;
      ctx.beginPath();
      ctx.moveTo(nutX, sy);
      ctx.lineTo(anchorX, markerY);
      ctx.stroke();
    }

    // Active vibrating string span (finger/nut -> bridge), curved V-shape when bent or vibrato'd
    const strokeCol = !struckYet
      ? '#2c5a3c'
      : bent && bendProg > 0.1
      ? '#ffb347'
      : isPalmMuted
      ? '#5de0a8'
      : strumDir === 'U'
      ? '#ffd873'
      : '#3dff7a';
    ctx.strokeStyle = strokeCol;
    ctx.lineWidth = baseGauge + (struckYet ? 0.55 : 0);
    ctx.beginPath();
    const startX = anchorX;
    const endX = nutX + usableW;
    const rawVibAmp = struckYet
      ? Math.min(2.2, 1.8 * vibDecay * (1 + (5 - drawRow) * 0.12))
      : 0;
    const vibAmp = isPalmMuted ? rawVibAmp * (1 - pmAmt * 0.65) : rawVibAmp;
    const startY = markerY;
    const hasDeflection = Math.abs(startY - sy) > 0.4 || Math.abs(bendOffsetY) > 0.4;
    if (vibAmp > 0.15 || hasDeflection) {
      const segs = 14;
      for (let k = 0; k <= segs; k++) {
        const u = k / segs;
        const px = startX + (endX - startX) * u;
        const baseLineY = startY + (sy - startY) * u;
        const env = Math.sin(Math.PI * u);
        const py =
          baseLineY +
          (vibAmp > 0.15 ? Math.sin(timeSec * 85 + sIdx * 2.1 + u * 6) * vibAmp * env : 0);
        if (k === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
    } else {
      ctx.moveTo(startX, startY);
      ctx.lineTo(endX, sy);
    }
    ctx.stroke();
  }

  // Palm-mute damping block near bridge across active strings
  if (isPalmMuted && hits.length > 0) {
    const pmW = 10;
    const pmX = nutX + usableW - pmW;
    ctx.fillStyle = 'rgba(18, 42, 32, 0.78)';
    ctx.fillRect(pmX, neckTop + 1, pmW, neckH - 2);
    ctx.strokeStyle = '#6fe3b5';
    ctx.lineWidth = 1;
    ctx.strokeRect(pmX + 0.5, neckTop + 1.5, pmW - 1, neckH - 3);
    ctx.font = 'bold 7px "JetBrains Mono", ui-monospace, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#9cf5d2';
    ctx.fillText('PM', pmX + pmW * 0.5, neckTop + neckH * 0.5);
  }

  // Slide rail + origin ghost markers
  if (hasSlide) {
    for (const st of hitStateByStr.values()) {
      if (st.fromFret === null || st.fromFret === st.hit.fret) continue;
      const toX = fretBoxX(st.hit.fret);
      const gy = st.sy;
      const dir = toX >= st.fromX ? 1 : -1;

      // Full planned slide dashed rail
      ctx.save();
      ctx.strokeStyle = 'rgba(116, 232, 255, 0.35)';
      ctx.lineWidth = 1.2;
      if (typeof ctx.setLineDash === 'function') ctx.setLineDash([3, 2]);
      ctx.beginPath();
      ctx.moveTo(st.fromX, gy);
      ctx.lineTo(toX, gy);
      ctx.stroke();
      if (typeof ctx.setLineDash === 'function') ctx.setLineDash([]);

      // Active glowing slide wake from origin to current sliding finger
      ctx.strokeStyle = '#74e8ff';
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.moveTo(st.fromX, gy);
      ctx.lineTo(st.markerX, st.markerY);
      ctx.stroke();

      // Origin ghost circle + arrowhead
      ctx.fillStyle = 'rgba(116, 232, 255, 0.16)';
      ctx.strokeStyle = '#74e8ff';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(st.fromX, gy, 4.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      const midX = (st.fromX + toX) * 0.5;
      ctx.fillStyle = '#b4f3ff';
      ctx.beginPath();
      ctx.moveTo(midX + dir * 3.5, gy);
      ctx.lineTo(midX - dir * 2.5, gy - 3);
      ctx.lineTo(midX - dir * 2.5, gy + 3);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
  }

  // Hammer-on / Pull-off curved legato slur arc from previous hit
  if (legatoKind && opts.prevHit && hits.length > 0) {
    const primary = hitStateByStr.get(hits[0].stringIdx) ?? hitStateByStr.values().next().value;
    if (
      primary &&
      (opts.prevHit.fret !== primary.hit.fret || opts.prevHit.stringIdx !== primary.hit.stringIdx)
    ) {
      const prevX = fretBoxX(opts.prevHit.fret);
      const prevRow = 5 - opts.prevHit.stringIdx;
      const prevY = neckTop + ((prevRow + 0.5) / 6) * neckH;
      const dx = primary.markerX - prevX;
      const midX = (prevX + primary.markerX) * 0.5;
      const arcSign = Math.min(prevY, primary.markerY) < neckTop + 16 ? 1 : -1;
      const lift = Math.min(18, Math.max(8, Math.abs(dx) * 0.18 + 6));
      const ctrlY = Math.max(
        neckTop + 2,
        Math.min(neckBot - 2, (prevY + primary.markerY) * 0.5 + arcSign * lift)
      );
      const slurCol = legatoKind === 'H' ? '#74e8ff' : '#ffd873';

      ctx.save();
      ctx.strokeStyle = slurCol;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(prevX, prevY);
      ctx.quadraticCurveTo(midX, ctrlY, primary.markerX, primary.markerY);
      ctx.stroke();

      // Ghost ring on previous note
      ctx.strokeStyle = slurCol;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(prevX, prevY, 4, 0, Math.PI * 2);
      ctx.stroke();

      // Apex H/P badge
      const apexY = 0.25 * prevY + 0.5 * ctrlY + 0.25 * primary.markerY;
      ctx.fillStyle = '#07140d';
      ctx.fillRect(Math.round(midX - 5), Math.round(apexY - 5), 10, 10);
      ctx.strokeStyle = slurCol;
      ctx.strokeRect(Math.round(midX - 5) + 0.5, Math.round(apexY - 5) + 0.5, 9, 9);
      ctx.font = 'bold 8px "JetBrains Mono", ui-monospace, monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = slurCol;
      ctx.fillText(legatoKind, midX, apexY + 0.5);
      ctx.restore();
    }
  }

  // Bend unbent ghost fret circle + push arrow & semitone badge
  if (hasBend) {
    for (const st of hitStateByStr.values()) {
      if (!st.bent) continue;
      ctx.save();
      if (Math.abs(st.markerY - st.sy) > 1.5) {
        ctx.strokeStyle = 'rgba(255, 179, 71, 0.55)';
        ctx.lineWidth = 1;
        if (typeof ctx.setLineDash === 'function') ctx.setLineDash([2, 2]);
        ctx.beginPath();
        ctx.arc(st.markerX, st.sy, 4.5, 0, Math.PI * 2);
        ctx.stroke();
        if (typeof ctx.setLineDash === 'function') ctx.setLineDash([]);

        // Curved bend arrow from unbent fret to bent finger
        const sign = st.markerY < st.sy ? -1 : 1;
        const arcX = st.markerX - 11;
        ctx.strokeStyle = '#ffb347';
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.moveTo(st.markerX - 4, st.sy);
        ctx.quadraticCurveTo(arcX, (st.sy + st.markerY) * 0.5, st.markerX - 4, st.markerY);
        ctx.stroke();
        ctx.fillStyle = '#ffb347';
        ctx.beginPath();
        ctx.moveTo(st.markerX - 3, st.markerY);
        ctx.lineTo(st.markerX - 7.5, st.markerY - sign * 3.5);
        ctx.lineTo(st.markerX - 1.5, st.markerY - sign * 4.5);
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();
    }
  }

  // Draw active fret markers on top of strings so note labels are always crisp
  for (const hit of hits) {
    const st = hitStateByStr.get(hit.stringIdx);
    const drawRow = 5 - hit.stringIdx;
    const sy = st ? st.sy : neckTop + ((drawRow + 0.5) / 6) * neckH;
    const cx = st ? st.markerX : fretBoxX(hit.fret);
    const cy = st ? st.markerY : sy;
    const struckYet = st ? st.struckYet : true;
    const bentActive = Boolean(st?.bent && bendProg > 0.1);
    const accent = bentActive
      ? '#ffb347'
      : hasSlide && slideProg < 0.98
      ? '#74e8ff'
      : strumDir === 'U'
      ? '#ffe08a'
      : '#3dff7a';

    const boxW = Math.max(15, Math.min(24, fretW - 2));
    const boxH = 11;

    ctx.fillStyle = struckYet ? accent : '#123d22';
    ctx.fillRect(Math.round(cx - boxW / 2), Math.round(cy - boxH / 2), boxW, boxH);
    if (hit.fret === 0 && (!st || st.fromFret === null)) {
      ctx.strokeStyle = '#030604';
      ctx.lineWidth = 1;
      ctx.strokeRect(
        Math.round(cx - boxW / 2) + 0.5,
        Math.round(cy - boxH / 2) + 0.5,
        boxW - 1,
        boxH - 1
      );
    }

    ctx.font = 'bold 8px "JetBrains Mono", ui-monospace, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = struckYet ? '#030805' : '#9be6b4';
    ctx.fillText(hit.noteName, cx, cy + 0.5);

    // Compact articulation badge beside marker (+N for bend, ∿ for vibrato)
    if (st?.bent && bendSemis > 0) {
      ctx.font = 'bold 8px "JetBrains Mono", ui-monospace, monospace';
      ctx.textAlign = 'left';
      ctx.fillStyle = '#ffd178';
      ctx.fillText(`+${bendSemis}`, Math.round(cx + boxW / 2 + 3), cy + 0.5);
    } else if (vibAmt > 0 && vibEnv > 0.05 && (hit.fret > 0 || hits.length === 1)) {
      ctx.font = 'bold 9px "JetBrains Mono", ui-monospace, monospace';
      ctx.textAlign = 'left';
      ctx.fillStyle = '#8ef5c8';
      ctx.fillText('∿', Math.round(cx + boxW / 2 + 2), cy);
    }
  }

  // Right-edge pick sweep arrow (visually matches musical direction: D = bass(bottom)->treble(top), U = treble(top)->bass(bottom))
  if (strumDir && hits.length > 0 && !muted && !resting) {
    const ax = W - 9;
    const yBass = neckTop + (5.2 / 6) * neckH;
    const yTreble = neckTop + (0.8 / 6) * neckH;
    const col = strumDir === 'U' ? '#ffe08a' : '#3dff7a';
    ctx.strokeStyle = col;
    ctx.fillStyle = col;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(ax, yBass);
    ctx.lineTo(ax, yTreble);
    ctx.stroke();

    const tipY = strumDir === 'D' ? yTreble : yBass;
    const dirSign = strumDir === 'D' ? 1 : -1;
    ctx.beginPath();
    ctx.moveTo(ax, tipY);
    ctx.lineTo(ax - 3.5, tipY + 5 * dirSign);
    ctx.lineTo(ax + 3.5, tipY + 5 * dirSign);
    ctx.closePath();
    ctx.fill();

    ctx.font = 'bold 8px "JetBrains Mono", ui-monospace, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(strumDir, ax, H - 6);
  }

  // Reka przy strummingu (kulka): tor po prawej. Wymachuje jak metronom - w kazdym slocie
  // siatki raz w dol / raz w gore. Jasna kulka = w tym slocie gra dzwiek, przyciemniona =
  // ruch w powietrzu ("~"). Poza struny wylatuje i znika za krawedzia (szerokosc wymachu
  // zalezy od tempa i spreadu - patrz strumBall.ts).
  if (strumBall && !muted) {
    const rx = W - 26;
    const top = neckTop + 10;
    const bot = neckBot - 14;
    ctx.save();
    ctx.beginPath();
    ctx.rect(rx - 14, 0, 28, H);
    ctx.clip();
    ctx.strokeStyle = 'rgba(139, 233, 168, 0.22)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(rx, 2);
    ctx.lineTo(rx, H - 2);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(139, 233, 168, 0.55)';
    for (let i = 0; i < 6; i++) {
      const y = top + (i / 5) * (bot - top);
      ctx.beginPath();
      ctx.moveTo(rx - 5, y);
      ctx.lineTo(rx + 5, y);
      ctx.stroke();
    }
    const by = strumBallScreenY(strumBall.pos, top, bot);
    const col = strumBall.dir === 'U' ? '255, 224, 138' : '61, 255, 122';
    ctx.globalAlpha = (strumBall.sounding ? 1 : 0.3) * strumBall.alpha;
    if (strumBall.sounding) {
      ctx.shadowColor = `rgb(${col})`;
      ctx.shadowBlur = 8;
    }
    ctx.fillStyle = `rgb(${col})`;
    ctx.beginPath();
    ctx.arc(rx, by, strumBall.sounding ? 5 : 4, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  return hits;
}
