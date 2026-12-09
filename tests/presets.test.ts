import * as fs from 'fs';
import { evaluateCode } from '../src/engine/dsl';
import { PRESET_INDEX, PRESET_SEGMENTS, renderPresetCode } from '../src/engine/presets';
import type { Lang } from '../src/i18n';

const fails: string[] = [];
const LANGS: Lang[] = ['pl', 'en', 'eo', 'de', 'es', 'fr', 'pt'];
const DIR = 'public/presets';

// --- spojnosc index.json <-> pliki <-> presets.ts ---
const ids = new Set<string>();
for (const e of PRESET_INDEX) {
  if (ids.has(e.id)) fails.push(`duplikat id: ${e.id}`);
  ids.add(e.id);
  if (!fs.existsSync(`${DIR}/${e.file}`)) fails.push(`index.json wskazuje na brakujacy plik ${e.file}`);
  if (!PRESET_SEGMENTS[e.id]) fails.push(`preset ${e.id} is not imported in src/engine/presets.ts`);
  else if (JSON.stringify(PRESET_SEGMENTS[e.id]) !== JSON.stringify(JSON.parse(fs.readFileSync(`${DIR}/${e.file}`, 'utf8'))))
    fails.push(`preset ${e.id}: presets.ts and ${e.file} differ`);
  if (!e.labels?.pl && !e.labels?.en && !e.label) fails.push(`preset ${e.id} has no label`);
}
for (const f of fs.readdirSync(DIR).filter((x) => x.endsWith('.json') && x !== 'index.json')) {
  if (!PRESET_INDEX.some((e) => e.file === f)) fails.push(`${f} is not listed in index.json`);
}
for (const id of Object.keys(PRESET_SEGMENTS)) if (!ids.has(id)) fails.push(`presets.ts contains ${id}, which is not in index.json`);

// --- every preset in every language: renders and evaluates without errors ---
const secondsOf = (ev: any): number | null => {
  const bars = ev.songLoopBars ?? ev.timeline?.totalBars ?? null;
  if (!bars || !ev.bpm) return null;
  return (bars * ev.meterNum * (4 / ev.meterDen) * 60) / ev.bpm;
};
let loopless = 0;
const rows: string[] = [];
for (const e of PRESET_INDEX) {
  for (const lang of LANGS) {
    const code = renderPresetCode(PRESET_SEGMENTS[e.id], lang);
    let ev: any;
    try {
      ev = evaluateCode(code);
    } catch (err) {
      fails.push(`${e.id} [${lang}]: exception during evaluation: ${String(err)}`);
      continue;
    }
    const errs = ev.sections.filter((s: any) => s.err).map((s: any) => s.err);
    if (errs.length) fails.push(`${e.id} [${lang}]: bledy: ${errs.join('; ')}`);
    if (lang !== 'en') continue;

    const sec = secondsOf(ev);
    const loopBars = ev.songLoopBars ?? ev.timeline?.totalBars ?? null;
    // no loop: a track with .when/.unless on a bar range would play only once
    if (loopBars === null) {
      for (const t of ev.tracks) {
        let early = false, late = false;
        for (let c = 0; c < 128; c++) {
          const a = t.resolveAtBar(c).active;
          if (c < 32 && a) early = true;
          if (c >= 96 && a) late = true;
        }
        loopless++;
        if (early && !late) fails.push(`${e.id}: track ${t.name} plays only once (missing songBars()/song())`);
      }
    } else {
      // every track must play something within the song loop
      for (const t of ev.tracks) {
        let any = false;
        for (let c = 0; c < loopBars && !any; c++) {
          const st = t.resolveAtBar(c);
          if (st.active && st.pat && st.pat.events(st.localCycle ?? c).length > 0) any = true;
        }
        if (!any) fails.push(`${e.id}: track ${t.name} never plays in ${loopBars} bars`);
      }
    }
    if (e.group === 'samples' && e.id !== 'empty') {
      if (sec === null) fails.push(`${e.id}: sample musi miec song()/songBars()`);
      else {
        if (sec > 30.0001) fails.push(`${e.id}: sample lasts ${sec.toFixed(1)} s (max 30 s)`);
        if (sec < 15) fails.push(`${e.id}: sample lasts only ${sec.toFixed(1)} s (min 15 s)`);
      }
    }
    if (e.group === 'songs') {
      if (sec === null || sec < 90 || sec > 240) fails.push(`${e.id}: utwor ma ${sec?.toFixed(0)} s (oczekiwano 90-240 s)`);
    }
    rows.push(`${e.group?.padEnd(8)} ${e.id.padEnd(34)} ${sec === null ? '   -  ' : sec.toFixed(1).padStart(6) + ' s'}  tracks ${ev.tracks.length}`);
  }
}

console.log(rows.join('\n'));
if (fails.length) {
  console.error('PRESET TESTS FAILED:\n' + fails.join('\n'));
  process.exit(1);
}
console.log(`ALL PRESET TESTS PASSED! (${PRESET_INDEX.length} presets x ${LANGS.length} languages, loopless tracks checked: ${loopless})`);
