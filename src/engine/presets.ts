import type { Lang } from '../i18n';
import indexData from '../../public/presets/index.json';

import p01 from '../../public/presets/01_start_pierwszy_bit.json';
import p02 from '../../public/presets/02_rytmika_i_notacja.json';
import p03 from '../../public/presets/03_struktura_utworu.json';
import p04 from '../../public/presets/05_skale_akordy_fx.json';
import p05 from '../../public/presets/fx_filters_tutorial.json';
import p06 from '../../public/presets/04_gitara_artykulacje.json';
import p07 from '../../public/presets/07_generatory_i_funkcje.json';
import p08 from '../../public/presets/08_synteza_wob_acid.json';
import p09 from '../../public/presets/09_perkusja_i_polimetria.json';
import p10 from '../../public/presets/10_live_ukryte_i_nuty.json';
import p11 from '../../public/presets/11_basy_808_sub_i_trap.json';
import p12 from '../../public/presets/12_bicia_gitarowe_strum_i_kostki.json';
import p13 from '../../public/presets/19_logika_wzorcow.json';
import p14 from '../../public/presets/13_orkiestra_harfa_koto_i_sax.json';
import p15 from '../../public/presets/14_modulacja_tonacji_i_arrange.json';
import p16 from '../../public/presets/15_chiptune_8bit_i_dynamika.json';
import p17 from '../../public/presets/s01_trance_dawn.json';
import p18 from '../../public/presets/s02_djent_riff.json';
import p19 from '../../public/presets/s03_lofi_chill.json';
import p20 from '../../public/presets/s04_dnb_rush.json';
import p21 from '../../public/presets/s05_folk_campfire.json';
import p22 from '../../public/presets/s06_8bit_adventure.json';
import p23 from '../../public/presets/s07_acid_techno.json';
import p24 from '../../public/presets/s08_cinematic_rise.json';
import p25 from '../../public/presets/s09_trap_808.json';
import p26 from '../../public/presets/s10_blues_rock.json';
import p27 from '../../public/presets/s11_funk_groove.json';
import p28 from '../../public/presets/empty.json';
import p29 from '../../public/presets/guitar_strumming.json';
import p30 from '../../public/presets/song_trancecore_anthem.json';
import p31 from '../../public/presets/song_epic_ballad.json';
import p32 from '../../public/presets/20_piosenka_ogniskowa.json';

export type PresetGroup = 'tutorial' | 'samples' | 'demos' | 'songs';

export interface PresetSegment {
  text?: string;
  'lang:en'?: string;
  'lang:pl'?: string;
  'lang:eo'?: string;
  'lang:de'?: string;
  'lang:es'?: string;
  'lang:fr'?: string;
  'lang:pt'?: string;
}

export interface PresetIndexEntry {
  id: string;
  label: string;
  labels?: Partial<Record<Lang, string>>;
  file: string;
  group?: PresetGroup;
}

export interface PresetItem {
  id: string;
  label: string;
  labels?: Partial<Record<Lang, string>>;
  group?: PresetGroup;
  code: string;
}

export const PRESET_SEGMENTS: Record<string, PresetSegment[]> = {
  "01_start_pierwszy_bit": p01 as PresetSegment[],
  "02_rytmika_i_notacja": p02 as PresetSegment[],
  "03_struktura_utworu": p03 as PresetSegment[],
  "05_skale_akordy_fx": p04 as PresetSegment[],
  "fx_filters_tutorial": p05 as PresetSegment[],
  "04_gitara_artykulacje": p06 as PresetSegment[],
  "07_generatory_i_funkcje": p07 as PresetSegment[],
  "08_synteza_wob_acid": p08 as PresetSegment[],
  "09_perkusja_i_polimetria": p09 as PresetSegment[],
  "10_live_ukryte_i_nuty": p10 as PresetSegment[],
  "11_basy_808_sub_i_trap": p11 as PresetSegment[],
  "12_bicia_gitarowe_strum_i_kostki": p12 as PresetSegment[],
  "19_logika_wzorcow": p13 as PresetSegment[],
  "13_orkiestra_harfa_koto_i_sax": p14 as PresetSegment[],
  "14_modulacja_tonacji_i_arrange": p15 as PresetSegment[],
  "15_chiptune_8bit_i_dynamika": p16 as PresetSegment[],
  "s01_trance_dawn": p17 as PresetSegment[],
  "s02_djent_riff": p18 as PresetSegment[],
  "s03_lofi_chill": p19 as PresetSegment[],
  "s04_dnb_rush": p20 as PresetSegment[],
  "s05_folk_campfire": p21 as PresetSegment[],
  "s06_8bit_adventure": p22 as PresetSegment[],
  "s07_acid_techno": p23 as PresetSegment[],
  "s08_cinematic_rise": p24 as PresetSegment[],
  "s09_trap_808": p25 as PresetSegment[],
  "s10_blues_rock": p26 as PresetSegment[],
  "s11_funk_groove": p27 as PresetSegment[],
  "empty": p28 as PresetSegment[],
  "guitar_strumming": p29 as PresetSegment[],
  "song_trancecore_anthem": p30 as PresetSegment[],
  "song_epic_ballad": p31 as PresetSegment[],
  "20_piosenka_ogniskowa": p32 as PresetSegment[],
};

export const PRESET_INDEX: PresetIndexEntry[] = indexData as PresetIndexEntry[];

export function renderPresetCode(segments: PresetSegment[], lang: Lang): string {
  const key = `lang:${lang}` as keyof PresetSegment;
  let out = '';
  for (const seg of segments) {
    if (typeof seg.text === 'string') {
      out += seg.text;
    } else {
      out += seg[key] ?? seg['lang:en'] ?? seg['lang:pl'] ?? '';
    }
  }
  return out;
}

export function getPresetLabel(
  entry: Pick<PresetIndexEntry, 'id' | 'label' | 'labels'>,
  lang: Lang
): string {
  return entry.labels?.[lang] ?? entry.labels?.en ?? entry.labels?.pl ?? entry.label ?? entry.id;
}

export function getPresetCode(id: string, lang: Lang = 'en'): string {
  const segs = PRESET_SEGMENTS[id] ?? PRESET_SEGMENTS['01_start_pierwszy_bit'];
  return renderPresetCode(segs, lang);
}

export function getPresetsForLang(lang: Lang): PresetItem[] {
  return PRESET_INDEX.map((entry) => ({
    id: entry.id,
    label: getPresetLabel(entry, lang),
    labels: entry.labels,
    group: entry.group,
    code: getPresetCode(entry.id, lang),
  }));
}

export const PRESETS: PresetItem[] = getPresetsForLang('en');
