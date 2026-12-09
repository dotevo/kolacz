export const VOICE_ARCHETYPES = [
  'tenor',
  'soprano',
  'alto',
  'mezzo',
  'baritone',
  'falsetto',
  'child',
  'choir',
  'robot',
  'whisper',
] as const;

export type VoiceArchetype = (typeof VOICE_ARCHETYPES)[number];

export const VOICE_CONSTANTS: Record<Uppercase<VoiceArchetype>, VoiceArchetype> = {
  TENOR: 'tenor',
  SOPRANO: 'soprano',
  ALTO: 'alto',
  MEZZO: 'mezzo',
  BARITONE: 'baritone',
  FALSETTO: 'falsetto',
  CHILD: 'child',
  CHOIR: 'choir',
  ROBOT: 'robot',
  WHISPER: 'whisper',
};

export interface ResolvedVoiceConfig {
  base: VoiceArchetype;
  formant: number;
  tense: number;
  breath: number;
  nasal: number;
  growl: number;
  artic: number;
  consonants: number;
  warmth: number;
  brightness: number;
  focus: number;
  ring: number;
  chest: number;
  voiced: number;
  vib: number;
  vibRate: number;
  vibDelay: number;
  scoop: number;
  scoopTime: number;
  humanize: number;
  unison: number;
  detune: number;
  width: number;
  attack: number;
  release: number;
  isRobot?: boolean;
}

export type VoiceNumericParamKey = Exclude<keyof ResolvedVoiceConfig, 'base' | 'isRobot'>;

export type VoiceOptions = Partial<ResolvedVoiceConfig> & {
  preset?: VoiceArchetype | string;
  type?: VoiceArchetype | string;
  air?: number;
  warm?: number;
  bright?: number;
  formantQ?: number;
  presence?: number;
  grit?: number;
  vibDepth?: number;
  choirSpread?: number;
  robot?: boolean;
};

export type VoiceParamLabels = Record<'en' | 'pl' | 'eo' | 'de' | 'es' | 'fr' | 'pt', string>;

export interface VoiceParamSpec {
  key: VoiceNumericParamKey;
  min: number;
  max: number;
  step: number;
  group: 'timbre' | 'express' | 'ensemble' | 'artic';
  labelEn: string;
  labelPl: string;
  labels: VoiceParamLabels;
}

export const VOICE_PARAM_SPECS: readonly VoiceParamSpec[] = [
  {
    key: 'formant', min: 0.5, max: 1.6, step: 0.02, group: 'timbre',
    labelEn: 'Formant', labelPl: 'Formant',
    labels: { en: 'Formant', pl: 'Formant', eo: 'Formanto', de: 'Formant', es: 'Formante', fr: 'Formant', pt: 'Formante' },
  },
  {
    key: 'tense', min: 0, max: 1, step: 0.02, group: 'timbre',
    labelEn: 'Tense', labelPl: 'Napięcie',
    labels: { en: 'Tense', pl: 'Napięcie', eo: 'Streĉo', de: 'Spannung', es: 'Tensión', fr: 'Tension', pt: 'Tensão' },
  },
  {
    key: 'breath', min: 0, max: 1, step: 0.02, group: 'timbre',
    labelEn: 'Breath', labelPl: 'Oddech',
    labels: { en: 'Breath', pl: 'Oddech', eo: 'Spiro', de: 'Atem', es: 'Aliento', fr: 'Souffle', pt: 'Sopro' },
  },
  {
    key: 'nasal', min: 0, max: 1, step: 0.02, group: 'timbre',
    labelEn: 'Nasal', labelPl: 'Nosowość',
    labels: { en: 'Nasal', pl: 'Nosowość', eo: 'Nazeco', de: 'Nasal', es: 'Nasal', fr: 'Nasal', pt: 'Nasal' },
  },
  {
    key: 'warmth', min: 0, max: 1, step: 0.02, group: 'timbre',
    labelEn: 'Warmth', labelPl: 'Ciepło',
    labels: { en: 'Warmth', pl: 'Ciepło', eo: 'Varmo', de: 'Wärme', es: 'Calidez', fr: 'Chaleur', pt: 'Calor' },
  },
  {
    key: 'brightness', min: 0, max: 1, step: 0.02, group: 'timbre',
    labelEn: 'Bright', labelPl: 'Jasność',
    labels: { en: 'Bright', pl: 'Jasność', eo: 'Brilo', de: 'Helligk.', es: 'Brillo', fr: 'Clarté', pt: 'Brilho' },
  },
  {
    key: 'focus', min: 0.4, max: 1.8, step: 0.05, group: 'timbre',
    labelEn: 'Focus Q', labelPl: 'Ostrość Q',
    labels: { en: 'Focus Q', pl: 'Ostrość Q', eo: 'Fokuso Q', de: 'Fokus Q', es: 'Foco Q', fr: 'Focus Q', pt: 'Foco Q' },
  },
  {
    key: 'ring', min: 0, max: 1, step: 0.02, group: 'timbre',
    labelEn: 'Ring', labelPl: 'Blask',
    labels: { en: 'Ring', pl: 'Blask', eo: 'Sonoro', de: 'Präsenz', es: 'Timbre', fr: 'Éclat', pt: 'Presença' },
  },
  {
    key: 'chest', min: 0, max: 1, step: 0.02, group: 'timbre',
    labelEn: 'Chest', labelPl: 'Pierś',
    labels: { en: 'Chest', pl: 'Pierś', eo: 'Brusto', de: 'Brust', es: 'Pecho', fr: 'Poitrine', pt: 'Peito' },
  },
  {
    key: 'growl', min: 0, max: 1, step: 0.02, group: 'timbre',
    labelEn: 'Growl', labelPl: 'Chrypa',
    labels: { en: 'Growl', pl: 'Chrypa', eo: 'Raŭko', de: 'Knurren', es: 'Gruñido', fr: 'Raucité', pt: 'Rosnado' },
  },
  {
    key: 'voiced', min: 0, max: 1, step: 0.02, group: 'timbre',
    labelEn: 'Voiced', labelPl: 'Dźwięczność',
    labels: { en: 'Voiced', pl: 'Dźwięczn.', eo: 'Voĉeco', de: 'Stimmh.', es: 'Sonoro', fr: 'Voisé', pt: 'Sonoro' },
  },
  {
    key: 'artic', min: 0, max: 2, step: 0.05, group: 'artic',
    labelEn: 'Artic', labelPl: 'Artykulacja',
    labels: { en: 'Artic', pl: 'Artykul.', eo: 'Artik.', de: 'Artik.', es: 'Artic.', fr: 'Artic.', pt: 'Artic.' },
  },
  {
    key: 'consonants', min: 0, max: 2, step: 0.05, group: 'artic',
    labelEn: 'Consonants', labelPl: 'Spółgłoski',
    labels: { en: 'Conson.', pl: 'Spółgł.', eo: 'Konson.', de: 'Konson.', es: 'Conson.', fr: 'Conson.', pt: 'Consoan.' },
  },
  {
    key: 'attack', min: 0.005, max: 0.25, step: 0.005, group: 'artic',
    labelEn: 'Attack', labelPl: 'Atak',
    labels: { en: 'Attack', pl: 'Atak', eo: 'Atako', de: 'Attack', es: 'Ataque', fr: 'Attaque', pt: 'Ataque' },
  },
  {
    key: 'release', min: 0.02, max: 0.6, step: 0.01, group: 'artic',
    labelEn: 'Release', labelPl: 'Wybrzm.',
    labels: { en: 'Release', pl: 'Wybrzm.', eo: 'Malapero', de: 'Release', es: 'Relaj.', fr: 'Relâch.', pt: 'Cauda' },
  },
  {
    key: 'vib', min: 0, max: 1, step: 0.02, group: 'express',
    labelEn: 'Vib Depth', labelPl: 'Vibrato',
    labels: { en: 'Vib Depth', pl: 'Vibrato', eo: 'Vibro', de: 'Vibrato', es: 'Vibrato', fr: 'Vibrato', pt: 'Vibrato' },
  },
  {
    key: 'vibRate', min: 2, max: 10, step: 0.1, group: 'express',
    labelEn: 'Vib Hz', labelPl: 'Tempo vib',
    labels: { en: 'Vib Hz', pl: 'Tempo vib', eo: 'Vib Hz', de: 'Vib Hz', es: 'Vib Hz', fr: 'Vib Hz', pt: 'Vib Hz' },
  },
  {
    key: 'vibDelay', min: 0, max: 0.6, step: 0.01, group: 'express',
    labelEn: 'Vib Delay', labelPl: 'Opóźn. vib',
    labels: { en: 'Vib Delay', pl: 'Opóźn. vib', eo: 'Vib prokr.', de: 'Vib Verz.', es: 'Ret. vib', fr: 'Délai vib', pt: 'Atraso vib' },
  },
  {
    key: 'scoop', min: -100, max: 50, step: 1, group: 'express',
    labelEn: 'Scoop c', labelPl: 'Podjazd c',
    labels: { en: 'Scoop c', pl: 'Podjazd c', eo: 'Glito c', de: 'Scoop c', es: 'Arrastr. c', fr: 'Attaq. c', pt: 'Slide c' },
  },
  {
    key: 'scoopTime', min: 0.005, max: 0.15, step: 0.005, group: 'express',
    labelEn: 'Scoop s', labelPl: 'Czas podj.',
    labels: { en: 'Scoop s', pl: 'Czas podj.', eo: 'Glito s', de: 'Scoop s', es: 'Tiempo sc.', fr: 'Durée gl.', pt: 'Tempo sc.' },
  },
  {
    key: 'humanize', min: 0, max: 1, step: 0.02, group: 'express',
    labelEn: 'Humanize', labelPl: 'Humaniz.',
    labels: { en: 'Humanize', pl: 'Humaniz.', eo: 'Homigo', de: 'Human.', es: 'Humaniz.', fr: 'Humanis.', pt: 'Humaniz.' },
  },
  {
    key: 'unison', min: 1, max: 5, step: 1, group: 'ensemble',
    labelEn: 'Unison', labelPl: 'Głosy',
    labels: { en: 'Unison', pl: 'Głosy', eo: 'Voĉoj', de: 'Stimmen', es: 'Voces', fr: 'Voix', pt: 'Vozes' },
  },
  {
    key: 'detune', min: 0, max: 25, step: 0.5, group: 'ensemble',
    labelEn: 'Detune c', labelPl: 'Rozstrój',
    labels: { en: 'Detune c', pl: 'Rozstrój', eo: 'Malakord.', de: 'Detune c', es: 'Desafin.', fr: 'Désacc.', pt: 'Detune c' },
  },
  {
    key: 'width', min: 0, max: 1, step: 0.05, group: 'ensemble',
    labelEn: 'Width', labelPl: 'Szerokość',
    labels: { en: 'Width', pl: 'Szerokość', eo: 'Larĝo', de: 'Breite', es: 'Anchura', fr: 'Largeur', pt: 'Largura' },
  },
] as const;

export function getVoiceParamLabel(spec: VoiceParamSpec, lang: string): string {
  return (spec.labels as Record<string, string>)[lang] ?? spec.labelEn;
}

export const VOICE_POSITIONAL_KEYS: readonly VoiceNumericParamKey[] = [
  'formant',
  'tense',
  'breath',
  'nasal',
  'growl',
  'artic',
  'vib',
  'vibRate',
  'warmth',
  'ring',
  'detune',
  'width',
  'unison',
  'brightness',
  'focus',
  'chest',
  'voiced',
  'consonants',
  'vibDelay',
  'scoop',
  'scoopTime',
  'humanize',
  'attack',
  'release',
];

const VOICE_PARAM_RANGE_MAP: Record<VoiceNumericParamKey, [number, number]> = Object.fromEntries(
  VOICE_PARAM_SPECS.map((s) => [s.key, [s.min, s.max]])
) as Record<VoiceNumericParamKey, [number, number]>;

export const VOICE_CONFIG_KEYS = new Set<string>([
  'base',
  'preset',
  'type',
  'isRobot',
  'robot',
  'air',
  'warm',
  'bright',
  'formantQ',
  'presence',
  'grit',
  'vibDepth',
  'choirSpread',
  ...VOICE_PARAM_SPECS.map((s) => s.key),
]);

const VOICE_DEFAULTS: Record<VoiceArchetype, ResolvedVoiceConfig> = {
  tenor: {
    base: 'tenor',
    formant: 1.0,
    tense: 0.56,
    breath: 0.14,
    nasal: 0.08,
    growl: 0,
    artic: 1.0,
    consonants: 1.0,
    warmth: 0.42,
    brightness: 0.58,
    focus: 1.0,
    ring: 0.45,
    chest: 0.48,
    voiced: 1.0,
    vib: 0.24,
    vibRate: 5.5,
    vibDelay: 0.14,
    scoop: -22,
    scoopTime: 0.036,
    humanize: 0.24,
    unison: 1,
    detune: 0,
    width: 0,
    attack: 0.016,
    release: 0.065,
  },
  soprano: {
    base: 'soprano',
    formant: 1.13,
    tense: 0.48,
    breath: 0.16,
    nasal: 0.08,
    growl: 0,
    artic: 1.0,
    consonants: 1.0,
    warmth: 0.26,
    brightness: 0.68,
    focus: 1.08,
    ring: 0.54,
    chest: 0.22,
    voiced: 1.0,
    vib: 0.3,
    vibRate: 5.9,
    vibDelay: 0.12,
    scoop: -18,
    scoopTime: 0.034,
    humanize: 0.22,
    unison: 1,
    detune: 0,
    width: 0,
    attack: 0.018,
    release: 0.07,
  },
  alto: {
    base: 'alto',
    formant: 1.07,
    tense: 0.46,
    breath: 0.16,
    nasal: 0.09,
    growl: 0,
    artic: 1.0,
    consonants: 0.98,
    warmth: 0.52,
    brightness: 0.5,
    focus: 0.96,
    ring: 0.32,
    chest: 0.55,
    voiced: 1.0,
    vib: 0.26,
    vibRate: 5.2,
    vibDelay: 0.15,
    scoop: -22,
    scoopTime: 0.04,
    humanize: 0.24,
    unison: 1,
    detune: 0,
    width: 0,
    attack: 0.02,
    release: 0.07,
  },
  mezzo: {
    base: 'mezzo',
    formant: 1.1,
    tense: 0.54,
    breath: 0.15,
    nasal: 0.08,
    growl: 0,
    artic: 1.02,
    consonants: 1.0,
    warmth: 0.4,
    brightness: 0.6,
    focus: 1.05,
    ring: 0.5,
    chest: 0.4,
    voiced: 1.0,
    vib: 0.3,
    vibRate: 5.6,
    vibDelay: 0.13,
    scoop: -20,
    scoopTime: 0.036,
    humanize: 0.22,
    unison: 1,
    detune: 0,
    width: 0,
    attack: 0.016,
    release: 0.065,
  },
  baritone: {
    base: 'baritone',
    formant: 0.87,
    tense: 0.62,
    breath: 0.12,
    nasal: 0.08,
    growl: 0.04,
    artic: 1.0,
    consonants: 1.02,
    warmth: 0.65,
    brightness: 0.48,
    focus: 0.96,
    ring: 0.38,
    chest: 0.68,
    voiced: 1.0,
    vib: 0.22,
    vibRate: 5.0,
    vibDelay: 0.16,
    scoop: -24,
    scoopTime: 0.042,
    humanize: 0.24,
    unison: 1,
    detune: 0,
    width: 0,
    attack: 0.02,
    release: 0.07,
  },
  falsetto: {
    base: 'falsetto',
    formant: 1.1,
    tense: 0.26,
    breath: 0.4,
    nasal: 0.06,
    growl: 0,
    artic: 0.94,
    consonants: 0.9,
    warmth: 0.24,
    brightness: 0.46,
    focus: 0.88,
    ring: 0.18,
    chest: 0.14,
    voiced: 0.95,
    vib: 0.28,
    vibRate: 5.7,
    vibDelay: 0.15,
    scoop: -16,
    scoopTime: 0.04,
    humanize: 0.28,
    unison: 1,
    detune: 0,
    width: 0,
    attack: 0.026,
    release: 0.08,
  },
  child: {
    base: 'child',
    formant: 1.2,
    tense: 0.48,
    breath: 0.11,
    nasal: 0.07,
    growl: 0,
    artic: 1.12,
    consonants: 1.1,
    warmth: 0.18,
    brightness: 0.68,
    focus: 1.0,
    ring: 0.22,
    chest: 0.14,
    voiced: 1.0,
    vib: 0.12,
    vibRate: 6.0,
    vibDelay: 0.18,
    scoop: -12,
    scoopTime: 0.025,
    humanize: 0.2,
    unison: 1,
    detune: 0,
    width: 0,
    attack: 0.012,
    release: 0.05,
  },
  choir: {
    base: 'choir',
    formant: 1.02,
    tense: 0.44,
    breath: 0.22,
    nasal: 0.09,
    growl: 0,
    artic: 0.9,
    consonants: 0.82,
    warmth: 0.5,
    brightness: 0.52,
    focus: 0.92,
    ring: 0.3,
    chest: 0.46,
    voiced: 1.0,
    vib: 0.34,
    vibRate: 5.3,
    vibDelay: 0.16,
    scoop: -12,
    scoopTime: 0.055,
    humanize: 0.45,
    unison: 3,
    detune: 8.5,
    width: 0.85,
    attack: 0.048,
    release: 0.22,
  },
  robot: {
    base: 'robot',
    formant: 1.0,
    tense: 0.9,
    breath: 0.03,
    nasal: 0.14,
    growl: 0,
    artic: 1.18,
    consonants: 1.18,
    warmth: 0.2,
    brightness: 0.82,
    focus: 1.28,
    ring: 0.28,
    chest: 0.3,
    voiced: 1.0,
    vib: 0,
    vibRate: 5.5,
    vibDelay: 0.14,
    scoop: 0,
    scoopTime: 0.01,
    humanize: 0,
    unison: 1,
    detune: 0,
    width: 0,
    attack: 0.01,
    release: 0.055,
    isRobot: true,
  },
  whisper: {
    base: 'whisper',
    formant: 1.04,
    tense: 0.2,
    breath: 0.96,
    nasal: 0.06,
    growl: 0,
    artic: 1.18,
    consonants: 1.25,
    warmth: 0.16,
    brightness: 0.56,
    focus: 1.04,
    ring: 0.12,
    chest: 0.06,
    voiced: 0.07,
    vib: 0,
    vibRate: 5.4,
    vibDelay: 0.14,
    scoop: 0,
    scoopTime: 0.02,
    humanize: 0.15,
    unison: 1,
    detune: 0,
    width: 0.15,
    attack: 0.02,
    release: 0.075,
  },
};

export function normalizeVoiceArchetype(raw: unknown, fallback: VoiceArchetype = 'tenor'): VoiceArchetype {
  const s = String(raw ?? '').trim().toLowerCase();
  if ((VOICE_ARCHETYPES as readonly string[]).includes(s)) return s as VoiceArchetype;
  return fallback;
}

export function getVoiceDefaultConfig(archetype: VoiceArchetype | string = 'tenor'): ResolvedVoiceConfig {
  const key = normalizeVoiceArchetype(archetype, 'tenor');
  return { ...VOICE_DEFAULTS[key] };
}

export function isVoiceConfigObject(v: unknown): v is VoiceOptions {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return false;
  const keys = Object.keys(v as Record<string, unknown>);
  if (keys.length === 0) return true;
  return keys.some((k) => VOICE_CONFIG_KEYS.has(k));
}

function computeDetuneSpread(unison: number, detuneCents: number): number[] {
  const count = Math.max(1, Math.min(5, Math.round(unison)));
  if (count === 1) return [0];
  const spread = Math.max(0, Math.min(25, detuneCents));
  const out: number[] = [];
  for (let i = 0; i < count; i++) {
    const pos = count === 1 ? 0 : (i / (count - 1)) * 2 - 1;
    out.push(Number((pos * spread).toFixed(2)));
  }
  return out;
}

export interface VoiceProfile {
  formantBase: number;
  tenseBase: number;
  breathBase: number;
  nasalBase: number;
  vibBase: number;
  detunes: number[];
  voicedMix: number;
  isRobot?: boolean;
}

export const VOICE_PROFILES: Record<VoiceArchetype, VoiceProfile> = Object.fromEntries(
  VOICE_ARCHETYPES.map((k) => {
    const d = VOICE_DEFAULTS[k];
    return [
      k,
      {
        formantBase: d.formant,
        tenseBase: d.tense,
        breathBase: d.breath,
        nasalBase: d.nasal,
        vibBase: d.vib,
        detunes: computeDetuneSpread(d.unison, d.detune),
        voicedMix: d.voiced,
        isRobot: d.isRobot,
      },
    ];
  })
) as Record<VoiceArchetype, VoiceProfile>;

function clampVoiceNum(key: VoiceNumericParamKey, val: number): number {
  const [lo, hi] = VOICE_PARAM_RANGE_MAP[key];
  const clamped = Math.max(lo, Math.min(hi, val));
  return key === 'unison' ? Math.round(clamped) : clamped;
}

export function resolveVoiceConfig(
  spec: VoiceArchetype | string | VoiceOptions | ResolvedVoiceConfig,
  extraArgs: unknown[] = [],
  trackOverrides?: Partial<Record<VoiceNumericParamKey, number | undefined>>
): ResolvedVoiceConfig {
  let opts: VoiceOptions = {};
  let baseKey: VoiceArchetype = 'tenor';

  if (typeof spec === 'string') {
    baseKey = normalizeVoiceArchetype(spec, 'tenor');
    if (extraArgs.length === 1 && isVoiceConfigObject(extraArgs[0])) {
      opts = extraArgs[0];
    } else if (extraArgs.length > 0 && typeof extraArgs[0] === 'number') {
      const posOpts: VoiceOptions = {};
      for (let i = 0; i < extraArgs.length && i < VOICE_POSITIONAL_KEYS.length; i++) {
        const num = extraArgs[i];
        if (typeof num === 'number' && Number.isFinite(num)) {
          posOpts[VOICE_POSITIONAL_KEYS[i]] = num;
        }
      }
      opts = posOpts;
    } else if (extraArgs.length > 1 && isVoiceConfigObject(extraArgs[0])) {
      opts = extraArgs[0];
    }
  } else if (spec && typeof spec === 'object') {
    opts = spec as VoiceOptions;
    baseKey = normalizeVoiceArchetype(opts.base ?? opts.preset ?? opts.type, 'tenor');
  }

  const out: ResolvedVoiceConfig = { ...VOICE_DEFAULTS[baseKey], base: baseKey };

  // Apply aliases first, then canonical keys
  const aliased: Partial<Record<VoiceNumericParamKey, unknown>> = {
    breath: opts.breath ?? opts.air,
    warmth: opts.warmth ?? opts.warm,
    brightness: opts.brightness ?? opts.bright,
    focus: opts.focus ?? opts.formantQ,
    ring: opts.ring ?? opts.presence,
    growl: opts.growl ?? opts.grit,
    vib: opts.vib ?? opts.vibDepth,
    width: opts.width ?? opts.choirSpread,
  };

  for (const s of VOICE_PARAM_SPECS) {
    const rawVal = opts[s.key] !== undefined ? opts[s.key] : aliased[s.key];
    if (rawVal !== undefined && rawVal !== null) {
      const num = +rawVal;
      if (Number.isFinite(num)) {
        out[s.key] = clampVoiceNum(s.key, num);
      }
    }
  }

  if (opts.isRobot !== undefined || opts.robot !== undefined) {
    out.isRobot = Boolean(opts.isRobot ?? opts.robot);
  }

  if (trackOverrides) {
    for (const s of VOICE_PARAM_SPECS) {
      const ov = trackOverrides[s.key];
      if (ov !== undefined && Number.isFinite(+ov)) {
        out[s.key] = clampVoiceNum(s.key, +ov);
      }
    }
  }

  return out;
}

export { computeDetuneSpread };


export interface IpaVowelSpec {
  sym: string;
  f1: number;
  f2: number;
  f3: number;
  f4: number;
  nasal?: boolean;
  weight?: number;
}

const RAW_VOWELS: Record<string, [number, number, number, number]> = {
  i: [285, 2250, 2950, 3650],
  y: [285, 1720, 2320, 3400],
  ɪ: [395, 1980, 2550, 3550],
  ʏ: [395, 1540, 2240, 3380],
  ɨ: [330, 1520, 2450, 3500],
  ʉ: [320, 1340, 2260, 3350],
  ɯ: [325, 1120, 2320, 3400],
  u: [315, 840, 2260, 3350],
  ʊ: [435, 1020, 2250, 3350],
  e: [400, 2060, 2650, 3580],
  ø: [400, 1580, 2260, 3380],
  ɘ: [435, 1460, 2420, 3460],
  ɵ: [435, 1260, 2320, 3380],
  ɤ: [445, 1150, 2350, 3400],
  o: [445, 810, 2380, 3380],
  ə: [500, 1500, 2500, 3480],
  ɛ: [560, 1820, 2580, 3540],
  œ: [560, 1450, 2260, 3360],
  ɜ: [580, 1420, 2450, 3450],
  ɞ: [580, 1240, 2360, 3400],
  ʌ: [635, 1210, 2450, 3450],
  ɔ: [585, 920, 2460, 3400],
  æ: [685, 1690, 2520, 3520],
  ɐ: [675, 1380, 2480, 3460],
  a: [745, 1320, 2520, 3500],
  ɶ: [710, 1180, 2340, 3380],
  ɑ: [725, 1080, 2440, 3440],
  ɒ: [675, 930, 2380, 3380],
};

const PRECOMPOSED_NASAL: Record<string, string> = {
  ã: 'a',
  ẽ: 'e',
  ĩ: 'i',
  õ: 'o',
  ũ: 'u',
  ỹ: 'y',
};

export type ConsonantClass = 'stop' | 'affricate' | 'fricative' | 'nasal' | 'liquid';

export interface IpaConsonantSpec {
  sym: string;
  cls: ConsonantClass;
  voiced: boolean;
  durSec: number;
  f1Locus: number;
  f2Locus: number;
  f3Locus: number;
  noiseHz: number;
  noiseQ: number;
  noiseDur: number;
  noiseGain: number;
  coarticulate?: boolean;
  trill?: boolean;
  palatalized?: boolean;
  aspirated?: boolean;
}

const RAW_CONSONANTS: Record<string, Omit<IpaConsonantSpec, 'sym'>> = {
  // Plosives / Stops
  p: { cls: 'stop', voiced: false, durSec: 0.032, f1Locus: 220, f2Locus: 740, f3Locus: 2150, noiseHz: 1100, noiseQ: 0.85, noiseDur: 0.011, noiseGain: 0.34 },
  b: { cls: 'stop', voiced: true, durSec: 0.024, f1Locus: 200, f2Locus: 760, f3Locus: 2150, noiseHz: 900, noiseQ: 0.95, noiseDur: 0.009, noiseGain: 0.21 },
  t: { cls: 'stop', voiced: false, durSec: 0.032, f1Locus: 240, f2Locus: 1800, f3Locus: 2780, noiseHz: 4300, noiseQ: 1.55, noiseDur: 0.013, noiseGain: 0.32 },
  d: { cls: 'stop', voiced: true, durSec: 0.024, f1Locus: 210, f2Locus: 1800, f3Locus: 2780, noiseHz: 3300, noiseQ: 1.45, noiseDur: 0.010, noiseGain: 0.20 },
  ʈ: { cls: 'stop', voiced: false, durSec: 0.032, f1Locus: 250, f2Locus: 1620, f3Locus: 2350, noiseHz: 2600, noiseQ: 1.8, noiseDur: 0.014, noiseGain: 0.28 },
  ɖ: { cls: 'stop', voiced: true, durSec: 0.024, f1Locus: 215, f2Locus: 1620, f3Locus: 2350, noiseHz: 2200, noiseQ: 1.65, noiseDur: 0.011, noiseGain: 0.19 },
  c: { cls: 'stop', voiced: false, durSec: 0.032, f1Locus: 240, f2Locus: 2150, f3Locus: 2900, noiseHz: 3400, noiseQ: 2.0, noiseDur: 0.014, noiseGain: 0.28 },
  ɟ: { cls: 'stop', voiced: true, durSec: 0.024, f1Locus: 215, f2Locus: 2150, f3Locus: 2900, noiseHz: 2800, noiseQ: 1.75, noiseDur: 0.011, noiseGain: 0.18 },
  k: { cls: 'stop', voiced: false, durSec: 0.035, f1Locus: 250, f2Locus: 1450, f3Locus: 2250, noiseHz: 1850, noiseQ: 3.1, noiseDur: 0.016, noiseGain: 0.34, coarticulate: true },
  ɡ: { cls: 'stop', voiced: true, durSec: 0.026, f1Locus: 215, f2Locus: 1450, f3Locus: 2250, noiseHz: 1550, noiseQ: 2.8, noiseDur: 0.012, noiseGain: 0.21, coarticulate: true },
  g: { cls: 'stop', voiced: true, durSec: 0.026, f1Locus: 215, f2Locus: 1450, f3Locus: 2250, noiseHz: 1550, noiseQ: 2.8, noiseDur: 0.012, noiseGain: 0.21, coarticulate: true },
  q: { cls: 'stop', voiced: false, durSec: 0.038, f1Locus: 320, f2Locus: 1120, f3Locus: 2200, noiseHz: 1350, noiseQ: 2.1, noiseDur: 0.02, noiseGain: 0.26 },
  ʔ: { cls: 'stop', voiced: false, durSec: 0.022, f1Locus: 460, f2Locus: 1400, f3Locus: 2450, noiseHz: 950, noiseQ: 1.0, noiseDur: 0.012, noiseGain: 0.12 },

  // Affricates
  ts: { cls: 'affricate', voiced: false, durSec: 0.056, f1Locus: 260, f2Locus: 1720, f3Locus: 2720, noiseHz: 6000, noiseQ: 2.1, noiseDur: 0.048, noiseGain: 0.26 },
  dz: { cls: 'affricate', voiced: true, durSec: 0.046, f1Locus: 235, f2Locus: 1720, f3Locus: 2720, noiseHz: 5500, noiseQ: 2.0, noiseDur: 0.04, noiseGain: 0.18 },
  tʃ: { cls: 'affricate', voiced: false, durSec: 0.056, f1Locus: 280, f2Locus: 1880, f3Locus: 2520, noiseHz: 2950, noiseQ: 2.1, noiseDur: 0.05, noiseGain: 0.25 },
  dʒ: { cls: 'affricate', voiced: true, durSec: 0.048, f1Locus: 250, f2Locus: 1880, f3Locus: 2520, noiseHz: 2750, noiseQ: 2.0, noiseDur: 0.042, noiseGain: 0.18 },
  tɕ: { cls: 'affricate', voiced: false, durSec: 0.056, f1Locus: 260, f2Locus: 2150, f3Locus: 2850, noiseHz: 4050, noiseQ: 2.3, noiseDur: 0.05, noiseGain: 0.25 },
  dʑ: { cls: 'affricate', voiced: true, durSec: 0.048, f1Locus: 240, f2Locus: 2150, f3Locus: 2850, noiseHz: 3850, noiseQ: 2.1, noiseDur: 0.042, noiseGain: 0.18 },
  tʂ: { cls: 'affricate', voiced: false, durSec: 0.056, f1Locus: 280, f2Locus: 1620, f3Locus: 2280, noiseHz: 2250, noiseQ: 2.2, noiseDur: 0.05, noiseGain: 0.25 },
  dʐ: { cls: 'affricate', voiced: true, durSec: 0.048, f1Locus: 250, f2Locus: 1620, f3Locus: 2280, noiseHz: 2100, noiseQ: 2.1, noiseDur: 0.042, noiseGain: 0.18 },

  // Fricatives
  ɸ: { cls: 'fricative', voiced: false, durSec: 0.046, f1Locus: 290, f2Locus: 820, f3Locus: 2200, noiseHz: 2600, noiseQ: 1.0, noiseDur: 0.044, noiseGain: 0.18 },
  β: { cls: 'fricative', voiced: true, durSec: 0.04, f1Locus: 270, f2Locus: 820, f3Locus: 2200, noiseHz: 2100, noiseQ: 1.1, noiseDur: 0.036, noiseGain: 0.12 },
  f: { cls: 'fricative', voiced: false, durSec: 0.052, f1Locus: 290, f2Locus: 920, f3Locus: 2250, noiseHz: 3700, noiseQ: 0.85, noiseDur: 0.05, noiseGain: 0.22 },
  v: { cls: 'fricative', voiced: true, durSec: 0.044, f1Locus: 255, f2Locus: 920, f3Locus: 2250, noiseHz: 2950, noiseQ: 0.95, noiseDur: 0.04, noiseGain: 0.19 },
  θ: { cls: 'fricative', voiced: false, durSec: 0.048, f1Locus: 300, f2Locus: 1520, f3Locus: 2520, noiseHz: 4200, noiseQ: 0.95, noiseDur: 0.046, noiseGain: 0.19 },
  ð: { cls: 'fricative', voiced: true, durSec: 0.042, f1Locus: 270, f2Locus: 1520, f3Locus: 2520, noiseHz: 3400, noiseQ: 1.1, noiseDur: 0.038, noiseGain: 0.16 },
  s: { cls: 'fricative', voiced: false, durSec: 0.062, f1Locus: 280, f2Locus: 1720, f3Locus: 2720, noiseHz: 6100, noiseQ: 2.1, noiseDur: 0.058, noiseGain: 0.28 },
  z: { cls: 'fricative', voiced: true, durSec: 0.048, f1Locus: 255, f2Locus: 1720, f3Locus: 2720, noiseHz: 5800, noiseQ: 2.1, noiseDur: 0.044, noiseGain: 0.22 },
  ʃ: { cls: 'fricative', voiced: false, durSec: 0.06, f1Locus: 290, f2Locus: 1880, f3Locus: 2520, noiseHz: 2900, noiseQ: 2.1, noiseDur: 0.058, noiseGain: 0.26 },
  ʒ: { cls: 'fricative', voiced: true, durSec: 0.048, f1Locus: 260, f2Locus: 1880, f3Locus: 2520, noiseHz: 2650, noiseQ: 2.0, noiseDur: 0.044, noiseGain: 0.20 },
  ʂ: { cls: 'fricative', voiced: false, durSec: 0.06, f1Locus: 300, f2Locus: 1620, f3Locus: 2260, noiseHz: 2200, noiseQ: 2.2, noiseDur: 0.058, noiseGain: 0.26 },
  ʐ: { cls: 'fricative', voiced: true, durSec: 0.048, f1Locus: 270, f2Locus: 1620, f3Locus: 2260, noiseHz: 2150, noiseQ: 2.1, noiseDur: 0.044, noiseGain: 0.21 },
  ɕ: { cls: 'fricative', voiced: false, durSec: 0.06, f1Locus: 270, f2Locus: 2150, f3Locus: 2850, noiseHz: 4000, noiseQ: 2.3, noiseDur: 0.058, noiseGain: 0.25 },
  ʑ: { cls: 'fricative', voiced: true, durSec: 0.048, f1Locus: 250, f2Locus: 2150, f3Locus: 2850, noiseHz: 3900, noiseQ: 2.2, noiseDur: 0.044, noiseGain: 0.21 },
  ç: { cls: 'fricative', voiced: false, durSec: 0.052, f1Locus: 280, f2Locus: 2200, f3Locus: 2950, noiseHz: 3500, noiseQ: 1.9, noiseDur: 0.048, noiseGain: 0.22 },
  ʝ: { cls: 'fricative', voiced: true, durSec: 0.042, f1Locus: 250, f2Locus: 2200, f3Locus: 2950, noiseHz: 3250, noiseQ: 1.8, noiseDur: 0.038, noiseGain: 0.16 },
  x: { cls: 'fricative', voiced: false, durSec: 0.054, f1Locus: 310, f2Locus: 1320, f3Locus: 2250, noiseHz: 1450, noiseQ: 1.8, noiseDur: 0.05, noiseGain: 0.25 },
  ɣ: { cls: 'fricative', voiced: true, durSec: 0.044, f1Locus: 280, f2Locus: 1320, f3Locus: 2250, noiseHz: 1350, noiseQ: 1.7, noiseDur: 0.04, noiseGain: 0.17 },
  χ: { cls: 'fricative', voiced: false, durSec: 0.054, f1Locus: 340, f2Locus: 1180, f3Locus: 2200, noiseHz: 1250, noiseQ: 1.8, noiseDur: 0.05, noiseGain: 0.24 },
  ʁ: { cls: 'fricative', voiced: true, durSec: 0.044, f1Locus: 310, f2Locus: 1180, f3Locus: 2200, noiseHz: 1180, noiseQ: 1.7, noiseDur: 0.04, noiseGain: 0.17 },
  h: { cls: 'fricative', voiced: false, durSec: 0.048, f1Locus: 460, f2Locus: 1420, f3Locus: 2450, noiseHz: 1300, noiseQ: 0.85, noiseDur: 0.044, noiseGain: 0.24 },
  ɦ: { cls: 'fricative', voiced: true, durSec: 0.042, f1Locus: 440, f2Locus: 1420, f3Locus: 2450, noiseHz: 1200, noiseQ: 0.85, noiseDur: 0.038, noiseGain: 0.17 },

  // Nasals
  m: { cls: 'nasal', voiced: true, durSec: 0.036, f1Locus: 250, f2Locus: 760, f3Locus: 2100, noiseHz: 0, noiseQ: 1, noiseDur: 0, noiseGain: 0 },
  ɱ: { cls: 'nasal', voiced: true, durSec: 0.036, f1Locus: 255, f2Locus: 920, f3Locus: 2150, noiseHz: 0, noiseQ: 1, noiseDur: 0, noiseGain: 0 },
  n: { cls: 'nasal', voiced: true, durSec: 0.036, f1Locus: 265, f2Locus: 1700, f3Locus: 2680, noiseHz: 0, noiseQ: 1, noiseDur: 0, noiseGain: 0 },
  ɳ: { cls: 'nasal', voiced: true, durSec: 0.036, f1Locus: 270, f2Locus: 1520, f3Locus: 2350, noiseHz: 0, noiseQ: 1, noiseDur: 0, noiseGain: 0 },
  ɲ: { cls: 'nasal', voiced: true, durSec: 0.040, f1Locus: 255, f2Locus: 2180, f3Locus: 2950, noiseHz: 0, noiseQ: 1, noiseDur: 0, noiseGain: 0 },
  ŋ: { cls: 'nasal', voiced: true, durSec: 0.040, f1Locus: 270, f2Locus: 1180, f3Locus: 2220, noiseHz: 0, noiseQ: 1, noiseDur: 0, noiseGain: 0 },

  // Liquids, Glides & Rhotics
  w: { cls: 'liquid', voiced: true, durSec: 0.046, f1Locus: 285, f2Locus: 620, f3Locus: 2120, noiseHz: 0, noiseQ: 1, noiseDur: 0, noiseGain: 0 },
  ɥ: { cls: 'liquid', voiced: true, durSec: 0.042, f1Locus: 280, f2Locus: 1750, f3Locus: 2350, noiseHz: 0, noiseQ: 1, noiseDur: 0, noiseGain: 0 },
  ʋ: { cls: 'liquid', voiced: true, durSec: 0.04, f1Locus: 285, f2Locus: 960, f3Locus: 2240, noiseHz: 0, noiseQ: 1, noiseDur: 0, noiseGain: 0 },
  j: { cls: 'liquid', voiced: true, durSec: 0.044, f1Locus: 270, f2Locus: 2320, f3Locus: 3020, noiseHz: 0, noiseQ: 1, noiseDur: 0, noiseGain: 0 },
  l: { cls: 'liquid', voiced: true, durSec: 0.04, f1Locus: 340, f2Locus: 1180, f3Locus: 2680, noiseHz: 0, noiseQ: 1, noiseDur: 0, noiseGain: 0 },
  ɫ: { cls: 'liquid', voiced: true, durSec: 0.042, f1Locus: 350, f2Locus: 860, f3Locus: 2550, noiseHz: 0, noiseQ: 1, noiseDur: 0, noiseGain: 0 },
  ʎ: { cls: 'liquid', voiced: true, durSec: 0.042, f1Locus: 320, f2Locus: 2050, f3Locus: 2850, noiseHz: 0, noiseQ: 1, noiseDur: 0, noiseGain: 0 },
  ɹ: { cls: 'liquid', voiced: true, durSec: 0.044, f1Locus: 390, f2Locus: 1320, f3Locus: 1680, noiseHz: 0, noiseQ: 1, noiseDur: 0, noiseGain: 0 },
  r: { cls: 'liquid', voiced: true, durSec: 0.048, f1Locus: 360, f2Locus: 1480, f3Locus: 2150, noiseHz: 0, noiseQ: 1, noiseDur: 0, noiseGain: 0, trill: true },
  ɾ: { cls: 'liquid', voiced: true, durSec: 0.026, f1Locus: 350, f2Locus: 1480, f3Locus: 2200, noiseHz: 0, noiseQ: 1, noiseDur: 0, noiseGain: 0, trill: true },
  ʀ: { cls: 'liquid', voiced: true, durSec: 0.046, f1Locus: 380, f2Locus: 1180, f3Locus: 2150, noiseHz: 0, noiseQ: 1, noiseDur: 0, noiseGain: 0, trill: true },
};

const MULTI_CONS_KEYS = ['tɕ', 'dʑ', 'tʂ', 'dʐ', 'tʃ', 'dʒ', 'ts', 'dz'] as const;

export interface ParsedIpaSyllable {
  raw: string;
  onsets: IpaConsonantSpec[];
  vowels: IpaVowelSpec[];
  codas: IpaConsonantSpec[];
}

const ipaCache = new Map<string, ParsedIpaSyllable>();

export function parseIpaSyllable(raw: string): ParsedIpaSyllable {
  const key = raw.trim();
  const cached = ipaCache.get(key);
  if (cached) return cached;

  // Strip tie bars and syllable stress/separator markers while normalizing precomposed nasal vowels
  const cleaned = key.replace(/[\u0361\u035Cˈˌ.]/g, '');
  type TokenItem =
    | { kind: 'v'; spec: IpaVowelSpec }
    | { kind: 'c'; spec: IpaConsonantSpec };
  const items: TokenItem[] = [];

  let i = 0;
  while (i < cleaned.length) {
    // Check 2-char affricates first
    const two = cleaned.slice(i, i + 2);
    if ((MULTI_CONS_KEYS as readonly string[]).includes(two)) {
      const base = RAW_CONSONANTS[two];
      const spec: IpaConsonantSpec = { sym: two, ...base };
      i += 2;
      while (i < cleaned.length && /[\u02B0\u02B2\u02D0:\u0303\u0329\u032F]/.test(cleaned[i])) {
        if (cleaned[i] === '\u02B0') spec.aspirated = true;
        if (cleaned[i] === '\u02B2') {
          spec.palatalized = true;
          spec.f2Locus = Math.max(spec.f2Locus, 1950);
        }
        i++;
      }
      items.push({ kind: 'c', spec });
      continue;
    }

    const ch = cleaned[i];
    const nasalVowelBase = PRECOMPOSED_NASAL[ch];
    const vowelKey = nasalVowelBase ?? (RAW_VOWELS[ch] ? ch : null);
    if (vowelKey) {
      const [f1, f2, f3, f4] = RAW_VOWELS[vowelKey];
      const spec: IpaVowelSpec = {
        sym: ch,
        f1,
        f2,
        f3,
        f4,
        nasal: Boolean(nasalVowelBase),
        weight: 1,
      };
      i++;
      while (i < cleaned.length && /[\u0303\u02D0:\u0329\u032F]/.test(cleaned[i])) {
        if (cleaned[i] === '\u0303') spec.nasal = true;
        if (cleaned[i] === '\u02D0' || cleaned[i] === ':') spec.weight = (spec.weight ?? 1) + 0.8;
        i++;
      }
      items.push({ kind: 'v', spec });
      continue;
    }

    if (RAW_CONSONANTS[ch]) {
      const spec: IpaConsonantSpec = { sym: ch, ...RAW_CONSONANTS[ch] };
      i++;
      while (i < cleaned.length && /[\u02B0\u02B2\u02D0:\u0303\u0329\u032F]/.test(cleaned[i])) {
        if (cleaned[i] === '\u02B0') spec.aspirated = true;
        if (cleaned[i] === '\u02B2') {
          spec.palatalized = true;
          spec.f2Locus = Math.max(spec.f2Locus, 1950);
        }
        i++;
      }
      items.push({ kind: 'c', spec });
      continue;
    }

    // Unknown symbol: advance safely
    i++;
  }

  const firstVowelIdx = items.findIndex((x) => x.kind === 'v');
  let lastVowelIdx = -1;
  for (let idx = items.length - 1; idx >= 0; idx--) {
    if (items[idx].kind === 'v') {
      lastVowelIdx = idx;
      break;
    }
  }

  const onsets: IpaConsonantSpec[] = [];
  const vowels: IpaVowelSpec[] = [];
  const codas: IpaConsonantSpec[] = [];

  if (firstVowelIdx === -1) {
    // Consonant-only token (e.g. {zw}, {m}, {ʃ}): sustain voiced consonant or neutral schwa
    const cons = items.map((x) => x.spec as IpaConsonantSpec);
    const voicedCarry = cons.find((c) => c.voiced);
    if (voicedCarry) {
      for (const c of cons) {
        if (c === voicedCarry) break;
        onsets.push(c);
      }
      vowels.push({
        sym: voicedCarry.sym,
        f1: voicedCarry.f1Locus,
        f2: voicedCarry.f2Locus,
        f3: voicedCarry.f3Locus,
        f4: 3350,
        nasal: voicedCarry.cls === 'nasal',
        weight: 1,
      });
      const carryIdx = cons.indexOf(voicedCarry);
      for (let k = carryIdx + 1; k < cons.length; k++) codas.push(cons[k]);
    } else {
      onsets.push(...cons);
      const [f1, f2, f3, f4] = RAW_VOWELS['ə'];
      vowels.push({ sym: 'ə', f1, f2, f3, f4, weight: 1 });
    }
  } else {
    for (let idx = 0; idx < items.length; idx++) {
      const it = items[idx];
      if (idx < firstVowelIdx) {
        if (it.kind === 'c') onsets.push(it.spec);
      } else if (idx <= lastVowelIdx) {
        if (it.kind === 'v') vowels.push(it.spec);
        else {
          // Intervocalic glide/consonant inside same syllable: treat as short coda/glide or ignore
          codas.push(it.spec);
        }
      } else {
        if (it.kind === 'c') codas.push(it.spec);
      }
    }
  }

  if (vowels.length === 0) {
    const [f1, f2, f3, f4] = RAW_VOWELS['a'];
    vowels.push({ sym: 'a', f1, f2, f3, f4, weight: 1 });
  }

  const res: ParsedIpaSyllable = { raw: key, onsets, vowels, codas };
  if (ipaCache.size > 400) {
    const first = ipaCache.keys().next().value;
    if (first !== undefined) ipaCache.delete(first);
  }
  ipaCache.set(key, res);
  return res;
}
