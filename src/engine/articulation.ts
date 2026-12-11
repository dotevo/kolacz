// Pure helpers for pitch articulations.

/** Share of the note that the glide through a slide chain takes; the last pitch is then held. */
export const SLIDE_PATH_TRAVEL = 0.85;

export interface PitchKey {
  /** Absolute time in seconds. */
  time: number;
  /** Detune in cents relative to the note's base detune. */
  cents: number;
}

/**
 * Detune keyframes for a slide chain such as `2/4/3`: the note starts on the first pitch and glides
 * linearly through every following pitch, arriving on the last one at `SLIDE_PATH_TRAVEL` of the note.
 * `offsetsSemis` are relative to the final pitch (so the last entry is 0).
 */
export function slidePathKeys(offsetsSemis: number[], t: number, end: number): PitchKey[] {
  const n = offsetsSemis.length;
  if (n < 2) return [];
  const travel = Math.max(0.03, (end - t) * SLIDE_PATH_TRAVEL);
  const seg = travel / (n - 1);
  return offsetsSemis.map((o, i) => ({ time: t + i * seg, cents: o * 100 }));
}
