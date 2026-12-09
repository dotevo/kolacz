// Strumming hand motion (the "ball" in the guitar view).
// Pure functions (no DOM) - a physical model covered by unit tests.
//
// How guitarists play, and what follows from it:
//  * The hand swings LIKE A METRONOME on a steady grid (e.g. eighth notes): one motion per grid
//    slot, alternating down (D) and up (U). A slot without a sound ("~") is an air stroke - the
//    hand still passes over the strings, it just plays nothing.
//  * SPREAD = how fast the hand crosses the strings (time to cross all 6 strings, `passSec`).
//    The crossing speed is constant: v = 1 / passSec (string span per second).
//  * TEMPO = time between slots (g). After crossing the strings the hand travels on, brakes,
//    turns around and comes back so that it hits the strings again at speed v in the next slot.
//    The remaining g - passSec is the swing time, so the swing width (beyond the strings) is:
//        e_max = (g - passSec) / (4 * passSec)   [in string spans]
//    Slow tempo / fast hand = wide swing (the ball leaves the guitar and vanishes),
//    fast tempo = the hand stays close to the strings.
//  * A stroke hits the first string EXACTLY at the slot time (in sync with the sound).

export type StrumDirLite = 'D' | 'U';

export interface StrumStroke {
  /** stroke time in seconds from the start of the current bar (may be negative or beyond the bar) */
  t: number;
  dir: StrumDirLite;
}

export interface StrumGrid {
  /** number of grid slots per bar */
  slots: number;
  /** slot length in seconds */
  gSec: number;
  /** 0: even slots = D, 1: even slots = U */
  parity: 0 | 1;
}

export interface StrumBallState {
  /** vertical position: 0 = first string of a D stroke, 1 = last; outside 0..1 = off the guitar */
  pos: number;
  /** direction of motion in this slot */
  dir: StrumDirLite;
  /** true = something plays in this slot, false = air stroke */
  sounding: boolean;
  /** 0..1 visibility (the hand fades out when nothing has played for a long time) */
  alpha: number;
}

const SLOT_CANDIDATES = [4, 6, 8, 12, 16, 24, 32, 48];
const ALIGN_TOL = 0.03; // tolerance for aligning strokes to the grid (in slots)

/** Picks the slot grid and D/U phase so that all strokes fit an alternating motion. */
export function inferStrumGrid(strokes: StrumStroke[], barSec: number): StrumGrid | null {
  if (strokes.length === 0 || barSec <= 0) return null;
  let best: { score: number; slots: number; parity: 0 | 1 } | null = null;
  for (const slots of SLOT_CANDIDATES) {
    let aligned = true;
    const match = [0, 0];
    for (const s of strokes) {
      const x = (s.t / barSec) * slots;
      const j = Math.round(x);
      if (Math.abs(x - j) > ALIGN_TOL) {
        aligned = false;
        break;
      }
      const isEven = ((j % 2) + 2) % 2 === 0;
      // parity 0: even slots = D
      if ((s.dir === 'D') === isEven) match[0]++;
      else match[1]++;
    }
    if (!aligned) continue;
    const parity: 0 | 1 = match[0] >= match[1] ? 0 : 1;
    const score = Math.max(match[0], match[1]);
    // prefer the coarsest grid in which every stroke agrees with the alternation
    if (score === strokes.length) return { slots, gSec: barSec / slots, parity };
    if (!best || score > best.score) best = { score, slots, parity };
  }
  if (!best) return null;
  return { slots: best.slots, gSec: barSec / best.slots, parity: best.parity };
}

/** Hand position within a slot: tau = time since the slot start, dir = direction of the slot. */
export function handPosition(tau: number, g: number, passSec: number, dir: StrumDirLite): number {
  const p = Math.min(Math.max(passSec, 1e-3), g * 0.85);
  const v = 1 / p;
  let y: number; // 0..1 crossing, then distance beyond the end
  if (tau <= p) {
    y = tau / p; // crossing the strings at constant speed
  } else {
    const span = g - p; // swing time beyond the strings (out and back)
    const t2 = Math.min(tau - p, span);
    const e = v * t2 - (v / span) * t2 * t2; // e(t) = v t - (v/span) t^2 (parabola, e(span)=0)
    y = 1 + Math.max(0, e);
  }
  // y: 0..1 crossing (first to last string), >1 = beyond the last string in the direction of motion
  return dir === 'D' ? y : 1 - y;
}

/** Maximum swing beyond the strings (in string spans) - used by tests and docs. */
export function handSwingWidth(g: number, passSec: number): number {
  const p = Math.min(Math.max(passSec, 1e-3), g * 0.85);
  return (g - p) / (4 * p);
}

export function computeStrumBall(
  strokes: StrumStroke[],
  now: number,
  passSec: number,
  barSec: number,
  grid?: StrumGrid | null
): StrumBallState | null {
  const gr = grid ?? inferStrumGrid(strokes, barSec);
  if (!gr) return null;
  const g = gr.gSec;
  const j = Math.floor(now / g + 1e-9);
  const tau = now - j * g;
  const isEven = ((j % 2) + 2) % 2 === 0;
  const dir: StrumDirLite = (gr.parity === 0) === isEven ? 'D' : 'U';
  const slotT = j * g;
  let sounding = false;
  let nearest = Infinity;
  for (const s of strokes) {
    if (Math.abs(s.t - slotT) < g * 0.2) sounding = true;
    nearest = Math.min(nearest, Math.abs(s.t - now));
  }
  // the hand stops swinging when nothing has played for more than a bar
  const alpha = nearest <= barSec ? 1 : Math.max(0, 1 - (nearest - barSec) / barSec);
  if (alpha <= 0) return null;
  return { pos: handPosition(tau, g, passSec, dir), dir, sounding, alpha };
}

export interface StrumBarEvents {
  active: boolean;
  events: { t0: number; tok: string; isRest?: boolean }[];
}

/**
 * Collects strokes from the previous, current and next bar (time in seconds from the start of
 * the current bar). Used by the editor and the tests - the same path as for playback.
 */
export function collectStrumStrokes(
  barAt: (offset: number) => StrumBarEvents | null,
  secPerBar: number,
  dirOf: (tok: string) => StrumDirLite | null
): StrumStroke[] {
  const out: StrumStroke[] = [];
  for (let off = -1; off <= 1; off++) {
    const bar = barAt(off);
    if (!bar || !bar.active) continue;
    let lastT = -1;
    for (const e of bar.events) {
      if (e.isRest || Math.abs(e.t0 - lastT) < 1e-6) continue;
      const d = dirOf(e.tok);
      if (!d) continue;
      lastT = e.t0;
      out.push({ t: (off + e.t0) * secPerBar, dir: d });
    }
  }
  return out;
}

/**
 * Vertical position of the ball on screen. The fretboard is drawn with the bass at the bottom and
 * the high strings at the top, and a D stroke plays from bass to treble (same as the D arrow next
 * to the fretboard) - so on screen D travels UP and U travels DOWN.
 * pos: 0 = first string of a D stroke (bass), 1 = last (treble).
 */
export function strumBallScreenY(pos: number, top: number, bot: number): number {
  return bot - pos * (bot - top);
}
