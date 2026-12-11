import { Scale, midiToName, rootSemi } from './scales';

export interface TrackParams {
  gain?: number;
  lpf?: number;
  hpf?: number;
  bpf?: number;
  lpq?: number;
  drive?: number;
  pm?: number;
  gate?: number;
  duck?: number;
  delay?: number;
  room?: number;
  wob?: number;
  pan?: number;
  vib?: number;
  screamer?: number;
  chorus?: number;
  flanger?: number;
  phaser?: number;
  wah?: number;
  tremolo?: number;
  octaver?: number;
  comp?: number;
  spread?: number;
  formant?: number;
  tense?: number;
  breath?: number;
  nasal?: number;
  growl?: number;
  artic?: number;
  [key: string]: number | undefined;
}

export const PARAM_RANGES: Record<string, [number, number]> = {
  gain: [0, 2],
  lpf: [40, 18000],
  hpf: [20, 6000],
  bpf: [60, 12000],
  lpq: [0.1, 20],
  drive: [0, 1],
  pm: [0, 1],
  gate: [0.05, 1.5],
  duck: [0, 0.95],
  delay: [0, 0.9],
  room: [0, 1],
  wob: [0.1, 16],
  pan: [0, 1],
  vib: [0, 1],
  screamer: [0, 1],
  chorus: [0, 1],
  flanger: [0, 1],
  phaser: [0, 1],
  wah: [0, 12],
  tremolo: [0, 16],
  octaver: [0, 1],
  comp: [0, 1],
  spread: [0, 1],
  formant: [0.5, 1.6],
  tense: [0, 1],
  breath: [0, 1],
  nasal: [0, 1],
  growl: [0, 1],
  artic: [0, 2],
  oct: [-3, 3],
};

export function getMethodRange(method: string): [number, number] | null {
  if (method === 'res') return PARAM_RANGES.lpq;
  if (method === 'ts') return PARAM_RANGES.screamer;
  if (method === 'fast' || method === 'slow') return [0.25, 8];
  return PARAM_RANGES[method] ?? null;
}

export const CHORD_TYPES = [
  'power',
  'triad',
  'guitar',
  'barre',
  '7th',
  '9th',
  'add9',
  'min',
  'maj',
  'm7',
  'maj7',
  'sus2',
  'sus4',
  'dim',
  'aug',
  'oct',
] as const;

export const DIATONIC_CHORDS: Record<string, number[]> = {
  triad: [0, 2, 4],
  guitar: [0, 4, 7, 9, 11],
  barre: [0, 4, 7, 9, 11, 14],
  diatonic: [0, 2, 4],
  '7th': [0, 2, 4, 6],
  '9th': [0, 2, 4, 6, 8],
  add9: [0, 2, 4, 8],
};

export const INTERVAL_CHORDS: Record<string, number[]> = {
  power: [0, 7, 12],
  '5': [0, 7, 12],
  '5th': [0, 7, 12],
  fifth: [0, 7],
  min: [0, 3, 7],
  m: [0, 3, 7],
  maj: [0, 4, 7],
  M: [0, 4, 7],
  triad: [0, 4, 7],
  diatonic: [0, 4, 7],
  guitar: [0, 7, 12, 16, 19],
  barre: [0, 7, 12, 16, 19, 24],
  '7th': [0, 4, 7, 10],
  '7': [0, 4, 7, 10],
  dom7: [0, 4, 7, 10],
  m7: [0, 3, 7, 10],
  min7: [0, 3, 7, 10],
  maj7: [0, 4, 7, 11],
  '9th': [0, 4, 7, 10, 14],
  '9': [0, 4, 7, 10, 14],
  m9: [0, 3, 7, 10, 14],
  add9: [0, 4, 7, 14],
  '6': [0, 4, 7, 9],
  m6: [0, 3, 7, 9],
  sus2: [0, 2, 7],
  sus4: [0, 5, 7],
  dim: [0, 3, 6],
  aug: [0, 4, 8],
  oct: [0, 12],
};

export const CHORD_SYMBOL_INTERVALS: Record<string, number[]> = {
  maj: [0, 7, 12, 16, 19],
  min: [0, 7, 12, 15, 19],
  '5': [0, 7, 12],
  '6': [0, 7, 9, 16, 19],
  m6: [0, 7, 9, 15, 19],
  '7': [0, 7, 10, 16, 19],
  m7: [0, 7, 10, 15, 19],
  maj7: [0, 7, 11, 16, 19],
  '9': [0, 7, 10, 14, 16],
  m9: [0, 7, 10, 14, 15],
  maj9: [0, 7, 11, 14, 16],
  add9: [0, 7, 14, 16, 19],
  sus2: [0, 7, 12, 14, 19],
  sus4: [0, 7, 12, 17, 19],
  '7sus4': [0, 7, 10, 17, 19],
  dim: [0, 6, 12, 15],
  dim7: [0, 6, 9, 15],
  aug: [0, 8, 12, 16],
};

export function normalizeChordToken(raw: string | null | undefined): string | null {
  if (raw === null || raw === undefined) return null;
  const trimmed = String(raw).trim();
  if (!trimmed) return null;
  if (trimmed === 'm') return 'min';
  if (trimmed === 'M') return 'maj';
  const low = trimmed.toLowerCase();
  if (low === 'off' || low === 'none' || low === '~' || low === '.' || low === '-') return null;
  if (low === '5' || low === '5th' || low === 'fifth') return 'power';
  if (low === 'dom7' || low === '7') return '7th';
  if (low === 'min7') return 'm7';
  return low;
}

export function resolveTokenMidis(
  sc: Scale,
  oct: number,
  chord: string | null,
  deg: number | null,
  baseMidi: number,
  shift: number,
  parsed?: ParsedNoteToken | null
): number[] {
  const effChord = chord === 'm' || chord === 'M' ? normalizeChordToken(chord) : normalizeChordToken(chord);
  if (effChord) {
    if (deg !== null && DIATONIC_CHORDS[effChord]) {
      return DIATONIC_CHORDS[effChord].map((off) => sc.midi(deg + off, shift) + 12 * oct);
    }
    const semis = INTERVAL_CHORDS[effChord] ?? INTERVAL_CHORDS[chord ?? ''];
    if (semis) {
      return semis.map((s) => baseMidi + s);
    }
  }
  if (parsed?.chordQuality) {
    const cSemis = CHORD_SYMBOL_INTERVALS[parsed.chordQuality] ?? CHORD_SYMBOL_INTERVALS.maj;
    return cSemis.map((s) => baseMidi + s);
  }
  return [baseMidi];
}

const CHORD_PC_NAMES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'] as const;

export function formatChordNameFromMidis(
  midis: number[],
  rootMidi: number,
  chordType?: string | null,
  parsed?: ParsedNoteToken | null
): string {
  const pc = ((Math.round(rootMidi) % 12) + 12) % 12;
  const rootLabel = CHORD_PC_NAMES[pc];
  if (midis.length <= 1) {
    const oct = Math.floor(Math.round(rootMidi) / 12) - 1;
    return `${rootLabel}${oct}`;
  }
  const effType = normalizeChordToken(chordType);
  const uniqueIvs = Array.from(
    new Set(midis.map((m) => (((Math.round(m) - Math.round(rootMidi)) % 12) + 12) % 12))
  ).sort((a, b) => a - b);
  const sig = uniqueIvs.join(',');

  if (effType === 'oct' || sig === '0') return `${rootLabel}+8`;
  if (sig === '0,7') return `${rootLabel}5`;
  if (sig === '0,3,6') return `${rootLabel}dim`;
  if (sig === '0,3,6,9') return `${rootLabel}dim7`;
  if (sig === '0,4,8') return `${rootLabel}aug`;
  if (sig === '0,2,7') return `${rootLabel}sus2`;
  if (sig === '0,5,7') return `${rootLabel}sus4`;
  if (sig === '0,5,7,10') return `${rootLabel}7sus4`;
  if (sig === '0,3,7') return `${rootLabel}m`;
  if (sig === '0,4,7') return rootLabel;
  if (sig === '0,3,7,10') return `${rootLabel}m7`;
  if (sig === '0,4,7,10') return `${rootLabel}7`;
  if (sig === '0,4,7,11') return `${rootLabel}maj7`;
  if (sig === '0,3,7,11') return `${rootLabel}m(maj7)`;
  if (sig === '0,2,4,7') return `${rootLabel}add9`;
  if (sig === '0,2,3,7') return `${rootLabel}m(add9)`;
  if (sig === '0,2,4,7,10') return `${rootLabel}9`;
  if (sig === '0,2,3,7,10') return `${rootLabel}m9`;
  if (sig === '0,2,4,7,11') return `${rootLabel}maj9`;
  if (sig === '0,4,7,9') return `${rootLabel}6`;
  if (sig === '0,3,7,9') return `${rootLabel}m6`;

  if (parsed?.chordQuality) {
    const qMap: Record<string, string> = {
      maj: '',
      min: 'm',
      '5': '5',
      '6': '6',
      m6: 'm6',
      '7': '7',
      m7: 'm7',
      maj7: 'maj7',
      '9': '9',
      m9: 'm9',
      maj9: 'maj9',
      add9: 'add9',
      sus2: 'sus2',
      sus4: 'sus4',
      '7sus4': '7sus4',
      dim: 'dim',
      dim7: 'dim7',
      aug: 'aug',
    };
    return `${rootLabel}${qMap[parsed.chordQuality] ?? ''}`;
  }
  if (effType && effType !== 'guitar' && effType !== 'barre' && effType !== 'triad') {
    return `${rootLabel}(${effType})`;
  }
  return rootLabel;
}

export function formatChordNotesSummary(midis: number[]): string {
  if (midis.length === 0) return '';
  return midis.map((m) => midiToName(m)).join(' ');
}

export const MELODIC_INSTRUMENTS = [
  'guitar',
  'trem',
  'bass',
  '808',
  'sub',
  'wob',
  'piano',
  'epiano',
  'organ',
  'harp',
  'koto',
  'violin',
  'cello',
  'strings',
  'brass',
  'sax',
  'flute',
  'bell',
  'choir',
  'saw',
  'pluck',
  'pad',
  'acid',
  '8bit',
  'vocal',
] as const;

export const AMP_MODELS = [
  '5150',
  'recto',
  'jcm800',
  'crunch',
  'clean',
  'fuzz',
  'acoustic',
] as const;

export const CAB_MODELS = [
  'v30',
  'green',
  'mesa',
  'combo',
  'acoustic',
  'direct',
] as const;

export const PICKUP_POSITIONS = [
  'bridge',
  'mid',
  'neck',
] as const;

export const ARP_STYLES = [
  'up',
  'down',
  'updown',
  'trance',
  'alberti',
  'bounce',
  'octave',
  'power',
  'seventh',
  'sweep',
  'rolling',
  'triplet',
  'gate16',
] as const;

export const ARP_PATTERNS: Record<string, { offsets: number[]; defMult: number }> = {
  up: { offsets: [0, 2, 4, 7], defMult: 4 },
  down: { offsets: [7, 4, 2, 0], defMult: 4 },
  updown: { offsets: [0, 2, 4, 7, 4, 2, 0, 4], defMult: 2 },
  pingpong: { offsets: [0, 2, 4, 7, 4, 2, 0, 4], defMult: 2 },
  trance: { offsets: [0, 4, 7, 4, 9, 7, 4, 7], defMult: 2 },
  alberti: { offsets: [0, 4, 2, 4], defMult: 4 },
  bounce: { offsets: [0, 7, 4, 7, 2, 7, 4, 7], defMult: 2 },
  octave: { offsets: [0, 7, 0, 7], defMult: 4 },
  oct: { offsets: [0, 7, 0, 7], defMult: 4 },
  power: { offsets: [0, 4, 7, 4], defMult: 4 },
  seventh: { offsets: [0, 2, 4, 6], defMult: 4 },
  '7th': { offsets: [0, 2, 4, 6], defMult: 4 },
  sweep: { offsets: [0, 2, 4, 7, 9, 11, 9, 7, 4, 2], defMult: 1 },
  shred: { offsets: [0, 2, 4, 7, 9, 11, 9, 7, 4, 2], defMult: 1 },
  rolling: { offsets: [0, 0, 2, 4, 7, 4, 2, 4], defMult: 2 },
  triplet: { offsets: [0, 2, 4], defMult: 4 },
  gate16: { offsets: [0, 0, 0, 0], defMult: 4 },
};

export const STRUM_STYLES = [
  'island',
  'folk',
  'alt',
  '16s',
  'down',
  'rock',
  'country',
  'reggae',
  'funk',
  'rumba',
  'punk',
  'grunge',
  'metal',
  'waltz',
  '6/8',
] as const;

export const STRUM_PATTERNS: Record<string, string> = {
  island: 'D ~ D U ~ U D U',
  folk: 'D ~ D U D U D U',
  alt: 'D U D U D U D U',
  '16s': 'D U D U D U D U D U D U D U D U',
  down: 'D D D D',
  rock: 'D D D D D D D D',
  country: 'D ~ D U D ~ D U',
  reggae: '~ U ~ U ~ U ~ U',
  funk: 'D U ~ U ~ U D U',
  rumba: 'D ~ U ~ D U ~ U',
  punk: 'D ~ D D U D U D',
  grunge: 'D ~ D ~ D U D U',
  metal: 'D [D U] D [D U] D [D U] D [D U]',
  waltz: 'D D U',
  '6/8': 'D D U D D U',
};

export const GALLOP_STYLES = [
  'maiden',
  'reverse',
  'thrash',
  'sync',
  'chug',
  'djent',
  'breakdown',
  'half',
  'offbass',
  'triplet',
  'drive8',
  'drive16',
  'pedal',
] as const;

export const GALLOP_PATTERNS: Record<string, string> = {
  maiden: '[x [x x]]*4',
  reverse: '[[x x] x]*4',
  thrash: '[x x [x x] x x [x x] x x]',
  sync: '[x ~ ~ x ~ ~ x ~ x ~ ~ x x ~ ~ ~]',
  chug: '[x ~ ~ x ~ ~ x ~ x ~ ~ x x ~ ~ ~]',
  djent: '[x ~ x x ~ x ~ x ~ x x ~ x ~ ~ ~]',
  breakdown: '[x ~ ~ x ~ ~ x ~ ~ ~ x x ~ ~ ~ ~]',
  half: '[x ~ ~ x ~ ~ x ~ ~ ~ x x ~ ~ ~ ~]',
  offbass: '[~ x x x]*4',
  triplet: '[x x x]*4',
  drive8: 'x*8',
  drive16: 'x*16',
  pedal: '[x ~ x x ~ x ~ x]*2',
};

export const GALLOP_PREVIEW: Record<string, string> = {
  maiden: 'x [x x] x [x x] ...',
  reverse: '[x x] x [x x] x ...',
  thrash: 'x x [xx] x x [xx] x x',
  sync: 'x ~ ~ x ~ ~ x ~ x ~ ~ x x ~ ~ ~',
  chug: 'x ~ ~ x ~ ~ x ~ x ~ ~ x x ~ ~ ~',
  djent: 'x ~ x x ~ x ~ x ~ x x ~ x ~ ~ ~',
  breakdown: 'x ~ ~ x ~ ~ x ~ ~ ~ x x ~ ~ ~ ~',
  half: 'x ~ ~ x ~ ~ x ~ ~ ~ x x ~ ~ ~ ~',
  offbass: '[~ x x x]*4',
  triplet: '[x x x]*4',
  drive8: 'x*8',
  drive16: 'x*16',
  pedal: '[x ~ x x ~ x ~ x]*2',
};

export const PAN_PRESETS = ['left', 'center', 'right'] as const;

export type StrumDir = 'D' | 'U';

export interface ParsedPitchRef {
  deg: number | null;
  noteName: string | null;
  oct: number | null;
  chordQuality?: string | null;
}

export interface ParsedNoteToken extends ParsedPitchRef {
  strum: StrumDir | null;
  pitchTok: string;
  bend: number;
  vib: boolean;
  legato: boolean;
  legatoKind: 'H' | 'P' | null;
  phoneme: string | null;
  chordQuality: string | null;
  slideFrom: ParsedPitchRef | null;
  /**
   * Every pitch before the last one in a slide chain (`2/4/3` -> refs of 2 and 4). `slideFrom` is the
   * first of them; a chain of three or more pitches glides smoothly through all of them.
   */
  slidePath: ParsedPitchRef[] | null;
}

function normalizeParsedChordQuality(rawQ: string): string {
  if (!rawQ || rawQ === 'maj') return 'maj';
  if (rawQ === 'm' || rawQ === 'min') return 'min';
  if (rawQ === 'min7') return 'm7';
  return rawQ;
}

export type ParseMode = 'note' | 'deg' | 'chord' | 'samp' | 'any';

const UPPER_CHORD_RE =
  /^([A-G](?:[#b]|s(?!us))?)(maj9|maj7|maj|min7|min|m9|m7|m6|m|7sus4|sus2|sus4|add9|dim7|dim|aug|5|6|7|9|)([DU])?$/;
const LOWER_CHORD_RE =
  /^([a-g](?:[#b]|s(?!us))?)(maj9|maj7|maj|min7|min|m9|m7|m6|m|7sus4|sus2|sus4|add9|dim7|dim|aug|6|7|9)([DU])?$/;
const CHORD_MODE_RE =
  /^([a-gA-G](?:[#b]|s(?!us))?)(maj9|maj7|maj|min7|min|m9|m7|m6|m|7sus4|sus2|sus4|add9|dim7|dim|aug|5|6|7|9|)([duvhpDUVHP]*)$/;

function parseSinglePitch(
  raw: string,
  mode: ParseMode = 'any'
): Omit<ParsedNoteToken, 'slideFrom' | 'slidePath' | 'phoneme'> | null {
  const s = raw.trim();
  if (!s || mode === 'samp') return null;
  let deg: number | null = null;
  let noteName: string | null = null;
  let oct: number | null = null;
  let chordQuality: string | null = null;
  let pitchTok = '';
  let suffix = '';
  let strum: StrumDir | null = null;
  let bend = 0;
  let vib = false;
  let legato = false;
  let legatoKind: 'H' | 'P' | null = null;

  const dm = /^(-?\d+)((?:[duvhp]|b[1-4]?)*)$/i.exec(s);
  if (dm) {
    if (mode !== 'deg' && mode !== 'any') return null;
    deg = +dm[1];
    pitchTok = dm[1];
    suffix = dm[2] || '';
  } else {
    // 1. Concrete pitch+octave note (in strict 'note' mode uppercase E5..E7 are concrete notes, NOT chords!)
    const nm =
      mode === 'note'
        ? /^([a-gA-G][sb#]?)(-?\d)((?:[duvhpDUVHP]|[bB][1-4]?)*)$/.exec(s)
        : mode === 'any'
        ? /^([a-g][sb#]?)(-?\d)((?:[duvhpDUVHP]|[bB][1-4]?)*)$/.exec(s) ??
          /^([A-G][sb#]?)(-?[0-489])((?:[duvhpDUVHP]|[bB][1-4]?)*)$/.exec(s)
        : null;
    if (nm) {
      noteName = nm[1];
      oct = +nm[2];
      pitchTok = nm[1] + nm[2];
      suffix = nm[3] || '';
    } else if (mode === 'chord' || mode === 'any') {
      // 2. Chord symbol (e.g. Dm, Am, C, G7, E5, F#m7, Cmaj7, Gsus4, AmD, E5U)
      const cm = mode === 'chord' ? CHORD_MODE_RE.exec(s) : UPPER_CHORD_RE.exec(s) ?? LOWER_CHORD_RE.exec(s);
      if (!cm) return null;
      noteName = cm[1];
      chordQuality = normalizeParsedChordQuality(cm[2] || '');
      pitchTok = cm[1] + (cm[2] || '');
      suffix = cm[3] || '';
    } else {
      return null;
    }
  }

  if (suffix) {
    const tokRe = /b[1-4]?|[duvhp]/gi;
    let sm: RegExpExecArray | null;
    while ((sm = tokRe.exec(suffix))) {
      const part = sm[0].toLowerCase();
      if (part === 'd') strum = 'D';
      else if (part === 'u') strum = 'U';
      else if (part === 'v') vib = true;
      else if (part === 'h' || part === 'p') {
        legato = true;
        legatoKind = part === 'h' ? 'H' : 'P';
      } else if (part[0] === 'b') {
        bend = part.length > 1 ? Math.max(1, Math.min(4, +part.slice(1))) : 2;
      }
    }
  }

  return { deg, noteName, oct, strum, pitchTok, bend, vib, legato, legatoKind, chordQuality };
}

export function parseNoteToken(rawTok: string, mode: ParseMode = 'any'): ParsedNoteToken | null {
  const raw = rawTok.trim();
  if (!raw || mode === 'samp') return null;
  const phonemes: string[] = [];
  const tok = raw
    .replace(/\{([^}]*)\}/g, (_m, inner: string) => {
      const trimmed = inner.trim();
      if (trimmed) phonemes.push(trimmed);
      return '';
    })
    .trim();
  if (!tok) return null;
  const phoneme = phonemes.length > 0 ? phonemes[phonemes.length - 1] : null;

  // Slide chain: `a/b` slides into b, `a/b/c` glides a -> b -> c (any number of points).
  if (tok.includes('/')) {
    const parts = tok.split('/');
    if (parts.length < 2 || parts.some((x) => x.length === 0)) return null;
    const parsedParts = parts.map((x) => parseSinglePitch(x, mode));
    if (parsedParts.some((x) => !x)) return null;
    const toParsed = parsedParts[parsedParts.length - 1]!;
    const refs: ParsedPitchRef[] = parsedParts.slice(0, -1).map((x) => ({
      deg: x!.deg,
      noteName: x!.noteName,
      oct: x!.oct,
      chordQuality: x!.chordQuality,
    }));
    return { ...toParsed, phoneme, slideFrom: refs[0], slidePath: refs };
  }
  const single = parseSinglePitch(tok, mode);
  if (!single) return null;
  return { ...single, phoneme, slideFrom: null, slidePath: null };
}

export function pitchRefMidi(
  ref: ParsedPitchRef,
  sc: Scale,
  shift: number,
  octOffset: number
): number | null {
  if (ref.deg !== null) {
    return sc.midi(ref.deg, shift) + 12 * octOffset;
  }
  if (ref.noteName !== null && ref.oct !== null) {
    return 12 * (ref.oct + 1) + rootSemi(ref.noteName) + shift + 12 * octOffset;
  }
  if (ref.noteName !== null && ref.chordQuality) {
    const semi = rootSemi(ref.noteName);
    // Guitar/campfire friendly open register: E2 (40) .. Eb3 (51)
    const baseMidi = 40 + (((semi - 4) % 12) + 12) % 12;
    return baseMidi + shift + 12 * octOffset;
  }
  return null;
}

export function noteTokenMidi(
  parsed: ParsedNoteToken,
  sc: Scale,
  shift: number,
  octOffset: number
): number | null {
  return pitchRefMidi(parsed, sc, shift, octOffset);
}

export function slideFromMidi(
  parsed: ParsedNoteToken,
  sc: Scale,
  shift: number,
  octOffset: number
): number | null {
  if (!parsed.slideFrom) return null;
  return pitchRefMidi(parsed.slideFrom, sc, shift, octOffset);
}

/** Semitone offsets (relative to the final pitch, which is the last entry = 0) of a 3+ point slide chain. */
export function slidePathOffsets(
  parsed: ParsedNoteToken,
  sc: Scale,
  shift: number,
  octOffset: number
): number[] | null {
  if (!parsed.slidePath || parsed.slidePath.length < 2) return null;
  const end = pitchRefMidi(parsed, sc, shift, octOffset);
  if (end === null) return null;
  const pts: number[] = [];
  for (const r of parsed.slidePath) {
    const m = pitchRefMidi(r, sc, shift, octOffset);
    if (m === null) return null;
    pts.push(m - end);
  }
  pts.push(0);
  return pts;
}
