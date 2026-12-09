export const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'] as const;
export const ROOT_OPTIONS = ['c', 'c#', 'd', 'd#', 'e', 'f', 'f#', 'g', 'g#', 'a', 'a#', 'b'] as const;

export interface ScaleDef {
  id: string;
  name: string;
  intervals: number[];
  tag: string;
}

export const SCALE_DEFS: ScaleDef[] = [
  { id: 'minor', name: 'Minor (Aeolian)', intervals: [0, 2, 3, 5, 7, 8, 10], tag: 'trance / metalcore' },
  { id: 'major', name: 'Major (Ionian)', intervals: [0, 2, 4, 5, 7, 9, 11], tag: 'uplifting / anthem' },
  { id: 'dorian', name: 'Dorian', intervals: [0, 2, 3, 5, 7, 9, 10], tag: 'ambient / prog' },
  { id: 'phrygian', name: 'Phrygian', intervals: [0, 1, 3, 5, 7, 8, 10], tag: 'djent / breakdown' },
  { id: 'lydian', name: 'Lydian', intervals: [0, 2, 4, 6, 7, 9, 11], tag: 'dreamy / uplifting' },
  { id: 'mixolydian', name: 'Mixolydian', intervals: [0, 2, 4, 5, 7, 9, 10], tag: 'driving / rock' },
  { id: 'locrian', name: 'Locrian', intervals: [0, 1, 3, 5, 6, 8, 10], tag: 'heavy / dissonant' },
  { id: 'harmonic', name: 'Harmonic Minor', intervals: [0, 2, 3, 5, 7, 8, 11], tag: 'neoclassical / blast' },
  { id: 'melodic', name: 'Melodic Minor', intervals: [0, 2, 3, 5, 7, 9, 11], tag: 'jazz / prog metal' },
  { id: 'phrygian_dom', name: 'Phrygian Dominant', intervals: [0, 1, 4, 5, 7, 8, 10], tag: 'psy / oriental metal' },
  { id: 'double_harm', name: 'Double Harmonic', intervals: [0, 1, 4, 5, 7, 8, 11], tag: 'byzantine / dark' },
  { id: 'hungarian', name: 'Hungarian Minor', intervals: [0, 2, 3, 6, 7, 8, 11], tag: 'symphonic / dark' },
  { id: 'pent_min', name: 'Minor Pentatonic', intervals: [0, 3, 5, 7, 10], tag: 'riff / groove' },
  { id: 'pent_maj', name: 'Major Pentatonic', intervals: [0, 2, 4, 7, 9], tag: 'melodic / bright' },
  { id: 'blues', name: 'Blues Hexatonic', intervals: [0, 3, 5, 6, 7, 10], tag: 'groove / heavy' },
  { id: 'whole_tone', name: 'Whole Tone', intervals: [0, 2, 4, 6, 8, 10], tag: 'tension / riser' },
  { id: 'diminished', name: 'Diminished (H-W)', intervals: [0, 1, 3, 4, 6, 7, 9, 10], tag: 'djent / tech' },
  { id: 'hirajoshi', name: 'Hirajoshi', intervals: [0, 2, 3, 7, 8], tag: 'japanese / ambient' },
  { id: 'chromatic', name: 'Chromatic', intervals: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], tag: 'all 12 semitones' },
];

export const MODES: Record<string, number[]> = Object.fromEntries(
  SCALE_DEFS.map((d) => [d.id, d.intervals])
);

const MODE_ALIASES: Record<string, string> = {
  aeolian: 'minor',
  ionian: 'major',
  harmonic_minor: 'harmonic',
  melodic_minor: 'melodic',
  phrygian_dominant: 'phrygian_dom',
  spanish: 'phrygian_dom',
  double_harmonic: 'double_harm',
  byzantine: 'double_harm',
  hungarian_minor: 'hungarian',
  minor_pentatonic: 'pent_min',
  major_pentatonic: 'pent_maj',
  pentatonic: 'pent_min',
  dim: 'diminished',
  octatonic: 'diminished',
};

export function resolveMode(mode: string): string {
  const m = String(mode || 'minor').toLowerCase().trim();
  if (MODES[m]) return m;
  if (MODE_ALIASES[m]) return MODE_ALIASES[m];
  return 'minor';
}

export function rootSemi(r: string): number {
  const s = String(r || 'a').toLowerCase().trim();
  const baseMap: Record<string, number> = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 };
  let v = baseMap[s[0]] ?? 9;
  if (s[1] === 's' || s[1] === '#') v++;
  if (s[1] === 'b') v--;
  return ((v % 12) + 12) % 12;
}

export function normalizeRoot(r: string): string {
  return NOTE_NAMES[rootSemi(r)].toLowerCase();
}

export function midiToName(m: number): string {
  return NOTE_NAMES[((m % 12) + 12) % 12] + (Math.floor(m / 12) - 1);
}

export function midiToFreq(m: number): number {
  return 440 * Math.pow(2, (m - 69) / 12);
}

export class Scale {
  r: string;
  m: string;
  o: number;

  constructor(r = 'a', m = 'minor', o = 3) {
    this.r = String(r || 'a');
    this.m = resolveMode(m);
    const oct = Number(o);
    this.o = Number.isFinite(oct) ? oct : 3;
  }

  get intervals(): number[] {
    return MODES[this.m] || MODES.minor;
  }

  midi(d: number, shiftSemitones = 0): number {
    const iv = this.intervals;
    const L = iv.length;
    const octOffset = Math.floor(d / L);
    const degIdx = ((d % L) + L) % L;
    return 12 * (this.o + 1 + octOffset) + rootSemi(this.r) + shiftSemitones + iv[degIdx];
  }

  label(shiftSemitones = 0): string {
    const rootName = NOTE_NAMES[(rootSemi(this.r) + shiftSemitones + 120) % 12];
    return `${rootName} ${this.m} oct${this.o}`;
  }

  degrees(extraOct = 0, shiftSemitones = 0): { degree: number; midi: number; name: string }[] {
    const iv = this.intervals;
    return iv.map((_, idx) => {
      const m = this.midi(idx, shiftSemitones) + 12 * extraOct;
      return { degree: idx, midi: m, name: midiToName(m) };
    });
  }
}
