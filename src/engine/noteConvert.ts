// Converting concrete notes (`note("a3 c4 e4")`) to scale degrees (`deg("0 2 4").scale(...)`).
// Pure functions: tokenising a mini-notation string, mapping notes to degrees in a chosen scale
// (flagging notes that are not in the scale) and searching for the scale that fits best.

import { MODES, ROOT_OPTIONS, SCALE_DEFS, rootSemi } from './scales';

export interface NoteSpan {
  /** Offset of the note name + octave inside the body string. */
  start: number;
  end: number;
  /** e.g. "c#4" */
  name: string;
  midi: number;
}

// A note name with octave; the lookbehind / lookahead keep us away from words and numbers.
const NOTE_RE = /(?<![\w#.])([a-gA-G][sb#]?)(-?\d)(?![\w#])|(?<![\w#.])([a-gA-G][sb#]?)(-?\d)(?=[duvhpDUVHPbB])/g;

/** Finds the note names inside a mini-notation string (ignores {phonemes} and everything else). */
export function findNoteSpans(body: string): NoteSpan[] {
  const masked = body.replace(/\{[^}]*\}/g, (m) => ' '.repeat(m.length));
  const out: NoteSpan[] = [];
  const re = new RegExp(NOTE_RE.source, 'g');
  let m: RegExpExecArray | null;
  while ((m = re.exec(masked))) {
    const name = m[1] ?? m[3];
    const oct = +(m[2] ?? m[4]);
    const full = m[0];
    // Suffix letters (d u v h p b1-4) must be a valid articulation run, or this is not a note.
    const after = /^((?:[duvhpDUVHP]|[bB][1-4]?)*)(?![\w#])/.exec(masked.slice(m.index + full.length));
    if (m[3] !== undefined && (!after || after[1].length === 0)) continue;
    out.push({
      start: m.index,
      end: m.index + full.length,
      name: name + oct,
      midi: 12 * (oct + 1) + rootSemi(name),
    });
    re.lastIndex = m.index + full.length;
  }
  return out;
}

export interface ScaleChoice {
  root: string; // 'a', 'c#' ...
  mode: string; // id from SCALE_DEFS
  oct: number;
}

/** The base pitch of degree 0 for a scale (matches Scale.midi in scales.ts). */
export function scaleBase(root: string, oct: number): number {
  return 12 * (oct + 1) + rootSemi(root);
}

export interface DegResult {
  deg: number;
  /** false: the note is not in the scale and was snapped to the nearest scale note. */
  exact: boolean;
}

/** Degree of a MIDI note in a scale. Out-of-scale notes snap to the nearest one (ties go down). */
export function midiToDeg(midi: number, sc: ScaleChoice): DegResult {
  const iv = MODES[sc.mode] ?? MODES.minor;
  const L = iv.length;
  const n = midi - scaleBase(sc.root, sc.oct);
  const k = Math.floor(n / 12);
  const pc = n - 12 * k;
  const idx = iv.indexOf(pc);
  if (idx >= 0) return { deg: k * L + idx, exact: true };
  // nearest scale note, looking one octave around
  let best = 0;
  let bestDist = Infinity;
  for (let kk = -1; kk <= 1; kk++) {
    iv.forEach((v, i) => {
      const dist = Math.abs(pc - (v + 12 * kk));
      const d = (k + (kk < 0 ? -1 : kk > 0 ? 1 : 0)) * L + i;
      const cand = v + 12 * kk;
      if (dist < bestDist || (dist === bestDist && cand < pc)) {
        bestDist = dist;
        best = d;
      }
    });
  }
  return { deg: best, exact: false };
}

export interface ConvertedToken {
  span: NoteSpan;
  deg: number;
  exact: boolean;
}

export interface Conversion {
  /** The body with every note name replaced by its degree. */
  body: string;
  tokens: ConvertedToken[];
  misses: number;
}

export function convertBody(body: string, sc: ScaleChoice): Conversion {
  const spans = findNoteSpans(body);
  let out = '';
  let last = 0;
  const tokens: ConvertedToken[] = [];
  let misses = 0;
  for (const sp of spans) {
    const r = midiToDeg(sp.midi, sc);
    out += body.slice(last, sp.start) + String(r.deg);
    last = sp.end;
    if (!r.exact) misses++;
    tokens.push({ span: sp, deg: r.deg, exact: r.exact });
  }
  out += body.slice(last);
  return { body: out, tokens, misses };
}

/** Octave for degree 0 so that the lowest note maps to a degree >= 0. */
export function autoOctave(midis: number[], root: string): number {
  if (midis.length === 0) return 3;
  const lo = Math.min(...midis);
  return Math.floor((lo - rootSemi(root)) / 12) - 1;
}

export interface ScaleSuggestion extends ScaleChoice {
  /** Number of notes outside the scale. */
  misses: number;
  /** Distinct out-of-scale pitch classes. */
  missPcs: number;
  score: number;
  label: string;
}

const MODE_PRIOR: Record<string, number> = {
  major: 16,
  minor: 16,
  dorian: 8,
  mixolydian: 8,
  phrygian: 7,
  lydian: 7,
  pent_min: 7,
  pent_maj: 7,
  harmonic: 5,
  melodic: 4,
  blues: 4,
};

const ROOT_LABEL = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

/** Ranks scales by how well they contain the notes (fewest misses first, then tonic evidence). */
export function suggestScales(midis: number[], limit = 6): ScaleSuggestion[] {
  if (midis.length === 0) return [];
  const counts = new Array<number>(12).fill(0);
  for (const m of midis) counts[((m % 12) + 12) % 12]++;
  const present = counts.map((c) => c > 0);
  const first = ((midis[0] % 12) + 12) % 12;
  const lastPc = ((midis[midis.length - 1] % 12) + 12) % 12;
  const top = counts.indexOf(Math.max(...counts));
  const res: ScaleSuggestion[] = [];
  for (let r = 0; r < 12; r++) {
    for (const def of SCALE_DEFS) {
      if (def.id === 'chromatic') continue;
      const inScale = new Array<boolean>(12).fill(false);
      for (const v of def.intervals) inScale[(r + v) % 12] = true;
      let misses = 0;
      let missPcs = 0;
      let unused = 0;
      for (let pc = 0; pc < 12; pc++) {
        if (present[pc] && !inScale[pc]) {
          misses += counts[pc];
          missPcs++;
        }
        if (!present[pc] && inScale[pc]) unused++;
      }
      let score = -1000 * missPcs - 100 * misses - 2 * unused + (MODE_PRIOR[def.id] ?? 0);
      if (first === r) score += 30;
      if (lastPc === r) score += 20;
      if (top === r) score += 25;
      const root = ROOT_OPTIONS[r];
      res.push({
        root,
        mode: def.id,
        oct: autoOctave(midis, root),
        misses,
        missPcs,
        score,
        label: `${ROOT_LABEL[r]} ${def.name}`,
      });
    }
  }
  res.sort((a, b) => b.score - a.score);
  return res.slice(0, limit);
}

export function formatScaleLiteral(sc: ScaleChoice): string {
  return `.scale("${sc.root}", "${sc.mode}", ${sc.oct})`;
}

// ---------- deg -> note ----------

const PC_NAMES = ['c', 'c#', 'd', 'd#', 'e', 'f', 'f#', 'g', 'g#', 'a', 'a#', 'b'];

/** Note name with octave for a MIDI number, e.g. 57 -> "a3". */
export function midiToNoteName(midi: number): string {
  return PC_NAMES[((midi % 12) + 12) % 12] + (Math.floor(midi / 12) - 1);
}

/** MIDI note of a scale degree (inverse of midiToDeg for notes inside the scale). */
export function degToMidi(deg: number, sc: ScaleChoice): number {
  const iv = MODES[sc.mode] ?? MODES.minor;
  const L = iv.length;
  return scaleBase(sc.root, sc.oct) + 12 * Math.floor(deg / L) + iv[((deg % L) + L) % L];
}

export interface DegSpan {
  start: number;
  end: number;
  deg: number;
}

/**
 * Degree tokens in a mini-notation body: integers (optionally negative), including every part of a slide
 * chain (`2/4/3`). Euclid arguments `(3,8)`, `{phonemes}`, and modifier numbers (`*2`, `@3`, `!2`, `:1`) are not degrees.
 */
export function findDegSpans(body: string): DegSpan[] {
  const masked = body
    .replace(/\{[^}]*\}/g, (m) => ' '.repeat(m.length))
    .replace(/\([^)]*\)/g, (m) => ' '.repeat(m.length));
  const out: DegSpan[] = [];
  const atom = /[^\s\[\]<>{}(),|~]+/g;
  let a: RegExpExecArray | null;
  while ((a = atom.exec(masked))) {
    const m = /^(-?\d+(?:\/-?\d+)*)(?![\d])/.exec(a[0]);
    if (!m) continue;
    const rest = a[0].slice(m[1].length);
    // what follows the pitches must be articulation letters and / or modifiers, nothing else
    if (!/^(?:[A-Za-z]\d?)*(?:[*@!?:%][\d.]*)*$/.test(rest)) continue;
    const re = /-?\d+/g;
    let p: RegExpExecArray | null;
    while ((p = re.exec(m[1]))) {
      out.push({ start: a.index + p.index, end: a.index + p.index + p[0].length, deg: +p[0] });
    }
  }
  return out;
}

/** Replaces every degree by its note name in the chosen scale. */
export function degBodyToNotes(body: string, sc: ScaleChoice): string {
  let out = '';
  let last = 0;
  for (const sp of findDegSpans(body)) {
    out += body.slice(last, sp.start) + midiToNoteName(degToMidi(sp.deg, sc));
    last = sp.end;
  }
  return out + body.slice(last);
}
