import fs from 'node:fs';
import path from 'node:path';
import { AudioEngine, encodeAudioBufferToWav, encodeStereoChunksToWav } from '../src/engine/audio';
import {
  evaluateCode,
  Track,
  arp,
  gallop,
  chug,
  seq,
  strum,
  and,
  or,
  xor,
  not,
  match,
  rhythm,
  plain,
  replace,
  wave,
  sweep,
  rand,
  pingpong,
  parseNoteToken,
  noteTokenMidi,
  resolveTokenMidis,
  formatChordNameFromMidis,
  formatChordNotesSummary,
  slideFromMidi,
  scanTrackControls,
  scanInlineWidgets,
  findWidgetAtCursor,
  formatNumMethodCall,
  formatGenStyleCall,
  formatVoiceCall,
} from '../src/engine/dsl';
import {
  drawGuitarFretboard,
  estimateBarHandPosition,
  mapNotesToFretboard,
  selectGuitarTuning,
} from '../src/engine/guitarFretboard';
import {
  buildDynamicParamGhostHtml,
  buildGhostLineHtml,
  ghostEventId,
  collectDictSpans,
  extractIpaBadge,
  highlightCode,
  renderMiniTokensHtml,
} from '../src/engine/highlight';
import {
  parseIpaSyllable,
  VOICE_CONSTANTS,
  VOICE_PARAM_SPECS,
  getVoiceParamLabel,
  resolveVoiceConfig,
} from '../src/engine/ipa';
import { Pat } from '../src/engine/miniNotation';
import {
  PRESETS,
  PRESET_INDEX,
  PRESET_SEGMENTS,
  getPresetCode,
  renderPresetCode,
} from '../src/engine/presets';
import { Scale } from '../src/engine/scales';
import {
  AC_GLOBAL_DESC,
  AC_METHOD_DESC,
  I18N,
  SUPPORTED_LANGS,
} from '../src/i18n';

function assert(cond: unknown, msg: string): void {
  if (!cond) throw new Error(`ASSERTION FAILED: ${msg}`);
}

// 1. Rest highlighting (~, ., -) via allEvents vs audio-safe events()
{
  const p = new Pat('<[bd ~ . -] [~ hh]*2>', '0:0');
  const audioEvs0 = p.events(0);
  const uiEvs0 = p.allEvents(0);
  assert(audioEvs0.length === 1 && audioEvs0[0].tok === 'bd', 'events(0) must only emit sounding bd');
  assert(uiEvs0.length === 4, `allEvents(0) must emit all 4 tokens including rests (got ${uiEvs0.length})`);
  assert(uiEvs0[1].tok === '~' && uiEvs0[1].isRest === true, 'token ~ should have isRest=true');
  assert(uiEvs0[2].tok === '.' && uiEvs0[2].isRest === true, 'token . should have isRest=true');
  assert(uiEvs0[3].tok === '-' && uiEvs0[3].isRest === true, 'token - should have isRest=true');

  const html = renderMiniTokensHtml('<[bd ~ . -] [~ hh]*2>', '0:0');
  assert(html.includes('class="tk" data-id="0:0:0">bd<'), 'bd span missing');
  assert(html.includes('class="tk tk-rest" data-id="0:0:1">~<'), '~ rest span missing tk-rest');
  assert(html.includes('class="tk tk-rest" data-id="0:0:2">.<'), '. rest span missing tk-rest');
  assert(html.includes('class="tk tk-rest" data-id="0:0:3">-<'), '- rest span missing tk-rest');
}

// 2. $PIANO: deg(arp("<0 5 2 6>", "piano")) rootLink + ghost expansion + live step matching
{
  const code = `$PIANO: deg(arp("<0 5 2 6>", "piano")).scale("a:minor:2").i("piano")`;
  const res = evaluateCode(code);
  assert(res.tracks.length === 1, 'Expected 1 track');
  const tr = res.tracks[0];
  assert(tr.main.isGenerated, 'arp result must be a generated Pat');
  assert(tr.main.rootLink !== null, 'arp("<0 5 2 6>", ...) must keep rootLink back to "<0 5 2 6>"');

  const hl = highlightCode(code, res.sections);
  assert(hl.includes('data-id="0:0:0">0<'), 'source token 0 missing');
  assert(hl.includes('data-id="0:0:1">5<'), 'source token 5 missing');
  assert(hl.includes('data-id="0:0:2">2<'), 'source token 2 missing');
  assert(hl.includes('data-id="0:0:3">6<'), 'source token 6 missing');

  // Bar 0 -> root 0, Bar 1 -> root 5, Bar 2 -> root 2, Bar 3 -> root 6
  for (let bar = 0; bar < 4; bar++) {
    const st = tr.resolveAtBar(bar);
    assert(st.pat !== null, `bar ${bar} pat missing`);
    const rl = st.pat!.resolveRootLink(st.localCycle);
    assert(rl !== null && rl.patId === '0:0' && rl.leafK === bar, `bar ${bar} rootLink mismatch`);
    const ghost = buildGhostLineHtml(st.pat!, st.localCycle);
    const activeEvs = st.pat!.allEvents(st.localCycle);
    assert(activeEvs.length > 0, `bar ${bar} arp should emit events`);
    const ev0 = activeEvs[0];
    assert(
      ghost.includes(`data-id="${st.pat!.id}:${ev0.k}"`),
      `ghost html on bar ${bar} must contain data-id="${st.pat!.id}:${ev0.k}"`
    );
  }
}

// 3. Rests inside arp("<0 ~ 2 6>", "piano") still link & highlight '~'
{
  const code = `$ARP: deg(arp("<0 ~ 2 6>", "piano")).scale("a:minor:2")`;
  const res = evaluateCode(code);
  const tr = res.tracks[0];
  const st1 = tr.resolveAtBar(1);
  const evs1 = st1.pat!.allEvents(st1.localCycle);
  assert(evs1.length === 1 && evs1[0].tok === '~' && evs1[0].isRest === true, 'bar 1 must emit rest ~');
  const rl1 = st1.pat!.resolveRootLink(st1.localCycle);
  assert(rl1 !== null && rl1.patId === '0:0' && rl1.leafK === 1 && rl1.isRest === true, 'bar 1 rootLink must point to ~');
}

// 4. deg(seq("uplift_lead")), constants, template strings, functions, section maps, arrange
{
  const code = [
    `const LEAD_CONST = seq("uplift_lead")`,
    `const RIFF_STR = "0 ~ 4 7"`,
    ``,
    `function dynFn(bar) {`,
    `  return bar % 2 === 1 ? seq("piano_ballad") : gallop("<0 5>", "drive8")`,
    `}`,
    ``,
    `$L1: deg(seq("uplift_lead")).scale("f:minor:2")`,
    `$L2: deg(LEAD_CONST).scale("f:minor:2")`,
    `$L3: deg(RIFF_STR).scale("f:minor:2")`,
    `$L4: deg(dynFn).scale("f:minor:2")`,
    `$L5: note(\`<\${gallop("e2")} \${gallop("g2")}>\`)`,
    `$L6: deg({ main: gallop("<0 5>", "drive8") }).scale("a:minor:2")`,
    `$L7: deg(arrange([2, seq("alberti_piano")], [2, "<0,2,4 5,7,9>"])).scale("a:minor:2")`,
  ].join('\n');

  const res = evaluateCode(code);
  assert(res.sections.every((s) => !s.err), `Unexpected eval error: ${res.sections.find((s) => s.err)?.err}`);

  const ghostBindings = res.bindings.filter((b) => b.showGhost);
  const byLine = new Map(ghostBindings.map((b) => [b.line, b]));
  const lines = code.split('\n');

  // Expect ghost on LEAD_CONST (0), NOT on plain literal RIFF_STR (1), YES on dynFn (3), and all $L1..$L7 lines
  assert(byLine.has(0), 'const LEAD_CONST = seq(...) should have ghost');
  assert(!byLine.has(1), 'plain literal const RIFF_STR = "0 ~ 4 7" should not duplicate ghost');
  assert(byLine.has(3), 'function dynFn(bar) should have ghost when used by track');

  for (let i = 7; i <= 13; i++) {
    assert(byLine.has(i), `Track line ${i + 1} (${lines[i]}) should have ghost binding`);
  }

  // Verify dynamic function calls during playback produce stable Pat IDs
  const trDyn = res.tracks.find((t) => t.name === 'L4') as Track;
  const stBar1a = trDyn.resolveAtBar(0);
  const stBar1b = trDyn.resolveAtBar(0);
  assert(
    stBar1a.pat!.id === stBar1b.pat!.id,
    `Dynamic fn pat ID must be stable across frames (${stBar1a.pat!.id} vs ${stBar1b.pat!.id})`
  );

  // Verify ghost tokens for $L1 deg(seq("uplift_lead")) include rest spans '~'
  const trL1 = res.tracks.find((t) => t.name === 'L1')!;
  const stL1 = trL1.resolveAtBar(0);
  const ghostL1 = buildGhostLineHtml(stL1.pat!, stL1.localCycle);
  assert(ghostL1.includes('tk-ghost tk-rest'), 'seq("uplift_lead") ghost should render rest tokens (~)');
  const l1Evs = stL1.pat!.allEvents(stL1.localCycle);
  assert(l1Evs.some((e) => e.isRest && ghostL1.includes(`data-id="${stL1.pat!.id}:${e.k}"`)), 'seq("uplift_lead") rest data-id must match ghost span');

  // Verify template string ``<${gallop("e2")} ${gallop("g2")}>`` still concatenates properly
  const trL5 = res.tracks.find((t) => t.name === 'L5')!;
  assert(trL5.main.str === '<[e2 [e2 e2]]*4 [g2 [g2 g2]]*4>', `Template string mismatch: ${trL5.main.str}`);
}

// 5. Verify all built-in presets evaluate with 0 errors and direct generator helpers return Pat with toString()
{
  assert(arp('<0 5>', 'trance') instanceof Pat && String(gallop('e2')) === '[e2 [e2 e2]]*4', 'Pat helpers string coercion failed');
  assert(
    chug('0', 'djent') instanceof Pat &&
      seq('uplift_lead') instanceof Pat &&
      rhythm('a3 c4 ~') instanceof Pat &&
      plain('0Db2 ~') instanceof Pat &&
      replace('0 ~ 0', '0', 'sh') instanceof Pat &&
      match('0D 0U', 'D') instanceof Pat,
    'Generator/logic helper return types failed'
  );

  for (const preset of PRESETS) {
    const res = evaluateCode(preset.code);
    const errSec = res.sections.find((s) => s.err);
    assert(!errSec, `Preset ${preset.id} eval error: ${errSec?.err}`);
    assert(res.tracks.length > 0, `Preset ${preset.id} produced 0 tracks`);
    assert(res.tracks.every((t) => !t.needsScale()), `Preset ${preset.id} contains track missing .scale()`);
  }
}

// 6. D/U stroke suffix parsing + strum() helper + ghost & rootLink
{
  const p2u = parseNoteToken('2U');
  const p4d = parseNoteToken('4D');
  const pe3d = parseNoteToken('e3D');
  const pfs4u = parseNoteToken('fs4u');
  const pd3 = parseNoteToken('d3');
  assert(p2u?.deg === 2 && p2u.strum === 'U', '2U parse failed');
  assert(p4d?.deg === 4 && p4d.strum === 'D', '4D parse failed');
  assert(pe3d?.noteName === 'e' && pe3d.oct === 3 && pe3d.strum === 'D', 'e3D parse failed');
  assert(pfs4u?.noteName === 'fs' && pfs4u.oct === 4 && pfs4u.strum === 'U', 'fs4u parse failed');
  assert(pd3?.noteName === 'd' && pd3.oct === 3 && pd3.strum === null, 'd3 should not match suffix');
  assert(parseNoteToken('~') === null, 'rest should return null');

  const code = `$G: deg(strum("<0 ~ 4 5>", "island")).scale("a:minor:2").chord("guitar")`;
  const res = evaluateCode(code);
  assert(!res.sections[0].err, `strum eval failed: ${res.sections[0].err}`);
  const tr = res.tracks[0];
  const st0 = tr.resolveAtBar(0);
  const st1 = tr.resolveAtBar(1);
  const st2 = tr.resolveAtBar(2);
  const evToks = (st: any) => st.pat!.allEvents(st.localCycle).map((e: any) => e.tok).join(' ');
  assert(evToks(st0).includes('0D') && evToks(st0).includes('0U'), 'island strum bar 0 missing 0D/0U');
  assert(st1.pat!.allEvents(st1.localCycle)[0].isRest === true, 'strum bar 1 should preserve rest');
  assert(evToks(st2).includes('4D') && evToks(st2).includes('4U'), 'island strum bar 2 missing 4D/4U');
  const ev2 = st2.pat!.allEvents(st2.localCycle)[0] as any;
  assert(ev2.srcPatId === '0:0' && ev2.srcK === 2, 'strum source link mismatch on bar 2');

  const hl = highlightCode(code, res.sections);
  assert(hl.includes('<span class="syn-fn">strum</span>'), 'strum() should highlight as syn-fn');

  const custom = strum('<-2 3>', 'D ~ U ~');
  assert(custom.str === '<[-2D ~ -2U ~] [3D ~ 3U ~]>', `custom strum mismatch: ${custom.str}`);
}

// 7. Dynamic .pan() & function/map parameter highlighting + moving-dot ghost HTML
{
  const code = [
    `$G1: deg("0 2 4 7").scale("a:minor:2")`,
    `  .i("guitar")`,
    `  .pan("0.15 0.85")`,
    `  .lpf((b) => 900 + b * 200)`,
    `$G2: deg("0 4 7 9").scale("a:minor:2")`,
    `  .i("guitar")`,
    `  .pan(pingpong(0.2, 0.8))`,
    `  .amp({ intro: "clean", _: "5150" })`,
  ].join('\n');

  const res = evaluateCode(code);
  assert(res.sections.every((s) => !s.err), 'Dynamic pan/param test code eval failed');

  const hl = highlightCode(code, res.sections);
  const tr1 = res.tracks[0];
  const st1 = tr1.resolveAtBar(0);
  const pvL = tr1.resolvePanVisual(st1, 0, 0.1, '0');
  const pvR = tr1.resolvePanVisual(st1, 1, 0.6, '2');
  assert(pvL.val === 0.15 && pvL.activePat !== null && pvL.activeLeafK === 0, 'pan("0.15 0.85") left phase mismatch');
  assert(pvR.val === 0.85 && pvR.activePat !== null && pvR.activeLeafK === 1, 'pan("0.15 0.85") right phase mismatch');
  assert(hl.includes(`data-id="${pvL.activePat!.id}:0">0.15<`), 'pan left token span missing in highlighted code');
  assert(hl.includes(`data-id="${pvR.activePat!.id}:1">0.85<`), 'pan right token span missing in highlighted code');

  const tr2 = res.tracks[1];
  const st2 = tr2.resolveAtBar(0);
  const cv0 = tr2.resolveControlVisual(st2, 'pan', 0, 0, '0');
  const cv1 = tr2.resolveControlVisual(st2, 'pan', 1, 0.25, '4');
  assert(cv0.numVal === 0.2 && cv1.numVal === 0.8, `pingpong pan resolve mismatch: ${cv0.numVal}, ${cv1.numVal}`);
  const ampVis = tr2.resolveControlVisual(st2, 'amp', 0, 0, '0');
  assert(ampVis.kind === 'choice' && ampVis.strVal === '5150', `amp dynamic resolve mismatch: ${ampVis.strVal}`);

  const ctrls0 = scanTrackControls(res.sections[0].text, res.sections[0].startOffset, res.sections[0].startLine);
  const panCtrl = ctrls0.find((c) => c.method === 'pan');
  const lpfCtrl = ctrls0.find((c) => c.method === 'lpf');
  assert(panCtrl?.isDynamic === true && panCtrl.line === 2, 'pan pattern ctrl metadata mismatch');
  assert(lpfCtrl?.isDynamic === true && lpfCtrl.line === 3, 'lpf fn ctrl metadata mismatch');

  const dynHtml = buildDynamicParamGhostHtml({
    block: tr1.block,
    method: 'pan',
    kind: 'number',
    min: 0,
    max: 1,
    initVal: 0.15,
    exprPreview: 'pat',
  });
  assert(dynHtml.includes('data-dyn-dot=') && dynHtml.includes('data-dyn-val='), 'Moving-dot ghost HTML missing selectors');
}

// 8. Guitar fretboard tuning & voicing mapping
{
  const std = selectGuitarTuning(40);
  assert(std.label === 'STD E' && std.strings[0] === 40 && std.strings[5] === 64, 'Standard tuning mismatch');
  const dropD = selectGuitarTuning(38);
  assert(dropD.label === 'DROP D' && dropD.strings[0] === 38, 'Drop D auto-tuning mismatch');

  // E5 power chord (E2=40, B2=47, E3=52) -> 0-2-2
  const e5 = mapNotesToFretboard([40, 47, 52], std.strings);
  assert(
    e5.length === 3 && e5[0].stringIdx === 0 && e5[0].fret === 0 && e5[1].fret === 2 && e5[2].fret === 2,
    `E5 voicing unexpected: ${JSON.stringify(e5)}`
  );

  // Open G guitar chord (G2=43, D3=50, G3=55, B3=59, D4=62) -> distinct ascending strings, <= 3 fret span
  const gChord = mapNotesToFretboard([43, 50, 55, 59, 62], std.strings);
  assert(gChord.length === 5, `G guitar chord should place 5 strings, got ${gChord.length}`);
  const strSet = new Set(gChord.map((h) => h.stringIdx));
  assert(strSet.size === 5, 'Chord notes must sit on 5 distinct strings');
  const nonZeroFrets = gChord.filter((h) => h.fret > 0).map((h) => h.fret);
  const span = Math.max(...nonZeroFrets) - Math.min(...nonZeroFrets);
  assert(span <= 3, `G chord fret span should be ergonomic (<= 3), got ${span}`);
}

// 9. Dictionary entry highlighting (.dict-entry) + song() slot patId tracking
{
  const strumCode = getPresetCode('guitar_strumming', 'en');
  const res = evaluateCode(strumCode);
  assert(res.sections.every((s) => !s.err), 'guitar_strumming preset eval failed');
  assert(res.timeline !== null && res.timeline.slots.length === 9, 'Expected 9 song slots');
  assert(
    res.timeline!.atBar(1).name === 'p1_down_vs_up' &&
      res.timeline!.atBar(1).patId !== undefined &&
      res.timeline!.atBar(9).name === 'p2_island_campfire' &&
      res.timeline!.atBar(9).patId !== res.timeline!.atBar(1).patId,
    'SongTimeline slots must retain distinct patId strings'
  );

  const hl = highlightCode(strumCode, res.sections);
  assert(hl.includes(`data-id="${res.timeline!.atBar(1).patId}:0">p1_down_vs_up<`), 'song() slot patId token missing in highlightCode');
  assert(hl.includes('class="dict-entry" data-dict='), 'Dictionary entries must emit .dict-entry spans');
  assert(
    hl.includes(':p1_down_vs_up">p<span class="syn-num">1</span>_down_vs_up:      <span class="syn-str">"&lt;<span class="syn-op">[</span><span class="tk"'),
    'String values inside dict should preserve tk spans inside dict-entry'
  );
  assert(
    hl.includes(':p9_metal_gallop">p<span class="syn-num">9</span>_metal_gallop: <span class="syn-num">0.72</span></span>'),
    'Numeric param dict entry (.screamer) should wrap cleanly'
  );
  assert(hl.includes(':_">_: <span class="syn-num">0</span></span>'), 'Fallback key _ should emit dict-entry span');

  // Verify every <span ...> matches </span> cleanly (balanced HTML)
  const openCount = (hl.match(/<span\b/g) || []).length;
  const closeCount = (hl.match(/<\/span>/g) || []).length;
  assert(openCount === closeCount, `Unbalanced HTML spans in highlightCode: ${openCount} open vs ${closeCount} close`);

  // Verify function blocks { return ... } are NOT mistaken for dictionaries, while return { ... } IS
  const fnSample = [
    `function pick(b) {`,
    `  if (b % 2 === 0) {`,
    `    return "0 2"`,
    `  }`,
    `  return "4 5"`,
    `}`,
    `const AMP_DICT = { intro: "clean", _: "5150" }`,
  ].join('\n');
  const spans = collectDictSpans(fnSample);
  assert(spans.length === 2 && spans[0].key === 'intro' && spans[1].key === '_', `Expected only AMP_DICT spans, got ${JSON.stringify(spans)}`);
}

// 10. Guitar solo hand-box position tracking (crosses strings smoothly instead of jumping fret 0..20)
{
  const std = selectGuitarTuning(40);
  // 12th-position E-minor solo box (E4..G5: 64, 67, 69, 71, 74, 76, 79)
  const soloMidis12 = [64, 67, 69, 71, 74, 76, 79];
  const center12 = estimateBarHandPosition(soloMidis12, std.strings);
  assert(
    center12 >= 12 && center12 <= 16,
    `Solo hand box center should sit around 12th-15th fret, got ${center12}`
  );

  let prev: { stringIdx: number; fret: number } | null = null;
  const hits12 = soloMidis12.map((m) => {
    const res = mapNotesToFretboard([m], std.strings, center12, prev);
    prev = res[0];
    return res[0];
  });
  const frets12 = hits12.map((h) => h.fret);
  assert(
    Math.max(...frets12) - Math.min(...frets12) <= 4 && Math.min(...frets12) >= 11 && Math.max(...frets12) <= 18,
    `Solo 12th-pos box must stay in a tight 4-fret box (11..18), got [${frets12.join(', ')}]`
  );
  assert(
    new Set(hits12.map((h) => h.stringIdx)).size >= 3,
    `Solo 12th-pos melody must switch across >=3 strings`
  );

  // High E4..B5 run (includes B5=83 at fret 19): shifts whole box to upper frets without fret-0 jumps
  const soloMidisHigh = [64, 67, 69, 71, 74, 76, 79, 83];
  const centerHigh = estimateBarHandPosition(soloMidisHigh, std.strings);
  assert(
    centerHigh >= 15 && centerHigh <= 20,
    `High solo hand box center should sit in 15..20, got ${centerHigh}`
  );
  prev = null;
  const hitsHigh = soloMidisHigh.map((m) => {
    const res = mapNotesToFretboard([m], std.strings, centerHigh, prev);
    prev = res[0];
    return res[0];
  });
  const fretsHigh = hitsHigh.map((h) => h.fret);
  assert(
    Math.max(...fretsHigh) - Math.min(...fretsHigh) <= 5 && Math.min(...fretsHigh) >= 14,
    `High solo box must stay within a 5-fret span (no open-string jump), got [${fretsHigh.join(', ')}]`
  );
  assert(
    new Set(hitsHigh.map((h) => h.stringIdx)).size >= 4,
    `High solo melody must cross >=4 strings`
  );
}

// 11. Inline popover widget coverage (strum, seq, arp, gallop, numMethod, panDir, etc.) + zero overlap
{
  const sample = [
    `bpm(132)`,
    `songBars(16)`,
    `$LEAD: deg(strum("<0 4 5 3>", "island")).scale("a:minor:2")`,
    `  .i("guitar")`,
    `  .amp("5150")`,
    `  .cab("4x12")`,
    `  .pickup("bridge")`,
    `  .arp("trance")`,
    `  .spread(0.56)`,
    `  .drive(0.82)`,
    `  ._pm(0.14)`,
    `  .pan("left")`,
    `  .lpf(1850)`,
    `$BASS: note(gallop("e2", "maiden")).i("bass")`,
    `$CHUG: deg(chug("0", "djent")).scale("a:minor:2").i("guitar")`,
    `$ARP2: deg(arp("<0 5 2 6>", "piano")).scale("a:minor:2").i("piano")`,
    `$SEQ: deg(seq("uplift_lead")).scale("a:minor:2").i("saw")`,
    `$NO_ARGH: deg(strum("<-2 3>", "D ~ U ~")).scale("a:minor:2").i("acoustic")`,
  ].join('\n');

  const widgets = scanInlineWidgets(sample);
  const types = new Set(widgets.map((w) => w.type));
  for (const expected of [
    'bpm',
    'strum',
    'inst',
    'amp',
    'cab',
    'pickup',
    'arp',
    'numMethod',
    'panDir',
    'gallop',
    'chug',
    'fnArp',
    'seq',
  ] as const) {
    assert(types.has(expected), `Expected inline widget type "${expected}"`);
  }

  const numMethods = widgets.filter((w) => w.type === 'numMethod');
  assert(
    numMethods.some((w) => w.method === 'spread' && w.val === 0.56),
    '.spread(0.56) numMethod widget missing'
  );
  assert(
    numMethods.some((w) => w.method === 'pm' && w.hidden === true && w.val === 0.14),
    '._pm(0.14) hidden numMethod widget missing'
  );
  assert(
    numMethods.some((w) => w.method === 'songBars' && w.isGlobalFn === true && w.val === 16),
    'songBars(16) numMethod widget missing'
  );

  // Verify cursor lookup on strum(...) and formatting helpers
  const strumIdx = sample.indexOf('strum("<0 4 5 3>", "island")') + 3;
  const hit = findWidgetAtCursor(widgets, strumIdx);
  assert(hit !== null && hit.type === 'strum' && hit.val === 'island', 'Cursor lookup on strum() failed');

  assert(
    formatGenStyleCall('strum', '"<0 4>"', 'D ~ U ~') === 'strum("<0 4>", "D ~ U ~")',
    'formatGenStyleCall strum failed'
  );
  assert(
    formatGenStyleCall('seq', '', 'uplift_lead') === 'seq("uplift_lead")',
    'formatGenStyleCall seq failed'
  );
  assert(
    formatNumMethodCall('drive', 0.85, 0, 1, false, false) === '.drive(0.85)',
    'formatNumMethodCall drive failed'
  );
  assert(
    formatNumMethodCall('songBars', 16, 1, 64, false, true) === 'songBars(16)',
    'formatNumMethodCall songBars failed'
  );

  // Ensure non-overlapping sorted widgets across all built-in presets & public preset files
  const presetCodes = PRESETS.map((p) => ({ name: p.id, code: p.code }));
  for (const p of presetCodes) {
    const ws = scanInlineWidgets(p.code);
    for (let i = 1; i < ws.length; i++) {
      assert(
        ws[i].start >= ws[i - 1].end,
        `Overlapping inline widgets in ${p.name}: ${ws[i - 1].id} (${ws[i - 1].start}-${ws[i - 1].end}) vs ${ws[i].id} (${ws[i].start}-${ws[i].end})`
      );
    }
  }
}

// 12. Guitar articulations (bend/slide/vib/legato + flat disambiguation), WAV encoder, AudioEngine state
async function runAsyncTests() {
  const sc = new Scale('E', 'minor', 3);

  const pBend = parseNoteToken('14b');
  assert(pBend && pBend.deg === 14 && pBend.bend === 2 && !pBend.slideFrom, '14b parse failed');

  const pBend1 = parseNoteToken('14b1');
  assert(pBend1 && pBend1.deg === 14 && pBend1.bend === 1, '14b1 parse failed');

  const pFlat = parseNoteToken('eb3');
  assert(pFlat && pFlat.pitchTok === 'eb3' && pFlat.bend === 0, 'eb3 must parse as flat, not bend');

  const pPitchBend = parseNoteToken('e3b');
  assert(pPitchBend && pPitchBend.pitchTok === 'e3' && pPitchBend.bend === 2, 'e3b must parse as bend');

  const pSlide = parseNoteToken('12/14');
  assert(
    pSlide && pSlide.deg === 14 && pSlide.slideFrom?.deg === 12,
    '12/14 slide parse failed'
  );
  const fromM = slideFromMidi(pSlide!, sc, 0, 0);
  const toM = noteTokenMidi(pSlide!, sc, 0, 0);
  assert(fromM !== null && toM !== null && fromM < toM, '12/14 slideFromMidi < noteTokenMidi failed');

  const pSlideVib = parseNoteToken('a3/c4v');
  assert(
    pSlideVib &&
      pSlideVib.pitchTok === 'c4' &&
      pSlideVib.vib &&
      pSlideVib.slideFrom?.noteName === 'a' &&
      pSlideVib.slideFrom?.oct === 3,
    'a3/c4v parse failed'
  );
  assert(
    slideFromMidi(pSlideVib!, sc, 0, 0) === 57 && noteTokenMidi(pSlideVib!, sc, 0, 0) === 60,
    'a3/c4v MIDI resolution failed'
  );

  const pHammer = parseNoteToken('14h');
  const pPull = parseNoteToken('12p');
  assert(pHammer?.legato === true && pPull?.legato === true, 'hammer/pull legato parse failed');

  const pCombo = parseNoteToken('4Db2');
  const pSlideStrum = parseNoteToken('e4/g4U');
  assert(
    pCombo && pCombo.deg === 4 && pCombo.strum === 'D' && pCombo.bend === 2,
    '4Db2 combo parse failed'
  );
  assert(
    pSlideStrum &&
      pSlideStrum.pitchTok === 'g4' &&
      pSlideStrum.strum === 'U' &&
      pSlideStrum.slideFrom?.noteName === 'e' &&
      pSlideStrum.slideFrom?.oct === 4,
    'e4/g4U combo parse failed'
  );

  // Mini-notation must keep 12/14 intact as one token
  const artPat = new Pat('12/14 14b ~', '0:0');
  const artEvs = artPat.events(0);
  assert(
    artEvs.length === 2 && artEvs[0].tok === '12/14' && artEvs[1].tok === '14b',
    'miniNotation split 12/14 unexpectedly'
  );

  // WAV PCM encoder header verification
  const nFrames = 441;
  const chL = new Float32Array(nFrames);
  const chR = new Float32Array(nFrames);
  for (let i = 0; i < nFrames; i++) {
    chL[i] = Math.sin((2 * Math.PI * 440 * i) / 44100) * 0.5;
    chR[i] = -chL[i];
  }
  const fakeBuf = {
    numberOfChannels: 2,
    length: nFrames,
    sampleRate: 44100,
    getChannelData(c: number) {
      return c === 0 ? chL : chR;
    },
  } as unknown as AudioBuffer;
  const wavBlob = encodeAudioBufferToWav(fakeBuf);
  assert(wavBlob.type === 'audio/wav', 'WAV blob type must be audio/wav');
  assert(wavBlob.size === 44 + nFrames * 4, `Unexpected WAV size ${wavBlob.size}`);
  const dv = new DataView(await wavBlob.arrayBuffer());
  const riff = String.fromCharCode(dv.getUint8(0), dv.getUint8(1), dv.getUint8(2), dv.getUint8(3));
  const waveTag = String.fromCharCode(dv.getUint8(8), dv.getUint8(9), dv.getUint8(10), dv.getUint8(11));
  const dataTag = String.fromCharCode(dv.getUint8(36), dv.getUint8(37), dv.getUint8(38), dv.getUint8(39));
  assert(riff === 'RIFF' && waveTag === 'WAVE' && dataTag === 'data', 'Invalid RIFF/WAVE/data header');
  assert(dv.getUint16(20, true) === 1 && dv.getUint16(22, true) === 2, 'WAV must be stereo PCM');
  assert(dv.getUint32(24, true) === 44100 && dv.getUint32(40, true) === nFrames * 4, 'WAV rate/byteCount mismatch');

  // AudioEngine solo, loop, volume, seek while paused
  const eng = new AudioEngine();
  eng.setMasterVolume(1.25);
  assert(eng.masterVolume === 1.25, 'masterVolume set failed');
  eng.setMasterVolume(-5);
  assert(eng.masterVolume === 0, 'masterVolume lower clamp failed');
  eng.setMasterVolume(9);
  assert(eng.masterVolume === 1.5, 'masterVolume upper clamp failed');
  eng.setSoloTracks(new Set(['LEAD']));
  assert(eng.soloNames.has('LEAD') && eng.soloNames.size === 1, 'soloNames set failed');
  eng.setLoopRange({ startBar: 5, endBar: 12 });
  assert(eng.loopRange?.startBar === 5 && eng.loopRange?.endBar === 12, 'loopRange set failed');
  eng.paused = true;
  eng.seekToBar(9);
  assert(eng.pausedCyc === 8, `seekToBar(9) while paused expected pausedCyc=8, got ${eng.pausedCyc}`);

  // .loop(3).when(5, 16) must evaluate .when against song bars, not wrapped by .loop(3)
  const loopWhenCode = [
    `songBars(16)`,
    `$L: deg("<0 2 4>").scale("a:minor:2").loop(3).when(5, 16).i("saw")`,
  ].join('\n');
  const lwEv = evaluateCode(loopWhenCode);
  const lwTr = lwEv.tracks[0];
  for (let b = 0; b < 4; b++) {
    assert(lwTr.resolveAtBar(b).active === false, `Bar ${b + 1} should be inactive before .when(5, 16)`);
  }
  for (let b = 4; b < 16; b++) {
    const st = lwTr.resolveAtBar(b);
    assert(st.active === true, `Bar ${b + 1} should be active inside .when(5, 16) even with .loop(3)`);
    assert(st.localCycle === b % 3, `Bar ${b + 1} localCycle expected ${b % 3}, got ${st.localCycle}`);
  }
  assert(lwTr.resolveAtBar(16).active === false, 'Bar 17 wraps to bar 1 (songBars(16)) and should be inactive');

  // 13. IPA syllables, {phoneme} tokens, @N weighted durations, tk-ipa highlight, and vocal widgets
  {
    const syl1 = parseIpaSyllable('ʂtʂɛ̃');
    assert(
      syl1.onsets.map((c) => c.sym).join(',') === 'ʂ,tʂ' &&
        syl1.vowels.length === 1 &&
        syl1.vowels[0].sym === 'ɛ' &&
        syl1.vowels[0].nasal === true,
      `parseIpaSyllable('ʂtʂɛ̃') mismatch: ${JSON.stringify(syl1)}`
    );

    const syl2 = parseIpaSyllable('vlas');
    assert(
      syl2.onsets.map((c) => c.sym).join(',') === 'v,l' &&
        syl2.vowels[0].sym === 'a' &&
        syl2.codas.map((c) => c.sym).join(',') === 's',
      `parseIpaSyllable('vlas') mismatch`
    );

    const syl3 = parseIpaSyllable('maɪ');
    assert(
      syl3.onsets.map((c) => c.sym).join(',') === 'm' &&
        syl3.vowels.map((v) => v.sym).join(',') === 'a,ɪ',
      `parseIpaSyllable('maɪ') diphthong mismatch`
    );

    const tok1 = parseNoteToken('g4{vlas}');
    assert(tok1 && tok1.noteName === 'g' && tok1.oct === 4 && tok1.phoneme === 'vlas', 'g4{vlas} parse failed');
    const tok2 = parseNoteToken('12/14{ʂa}');
    assert(
      tok2 && tok2.deg === 14 && tok2.slideFrom?.deg === 12 && tok2.phoneme === 'ʂa',
      '12/14{ʂa} slide+phoneme parse failed'
    );

    const wPat = new Pat('[[c4{i} e4{mru}] g4{ɡa}@2]', '0:0');
    const wEvs = wPat.events(0);
    assert(wEvs.length === 3, `Expected 3 weighted events, got ${wEvs.length}`);
    assert(
      Math.abs(wEvs[0].t0 - 0) < 1e-6 &&
        Math.abs(wEvs[0].t1 - 1 / 6) < 1e-6 &&
        Math.abs(wEvs[1].t0 - 1 / 6) < 1e-6 &&
        Math.abs(wEvs[1].t1 - 1 / 3) < 1e-6 &&
        Math.abs(wEvs[2].t0 - 1 / 3) < 1e-6 &&
        Math.abs(wEvs[2].t1 - 1) < 1e-6,
      `@2 weight timing mismatch: ${JSON.stringify(wEvs.map((e) => [e.t0, e.t1]))}`
    );

    const ipaHtml = renderMiniTokensHtml('g4{vlas} e4@2', '0:0');
    assert(ipaHtml.includes('<span class="tk-ipa">{vlas}</span>'), 'tk-ipa span missing');
    assert(ipaHtml.includes('<span class="syn-op">@</span>'), '@ syn-op span missing');
    assert(extractIpaBadge('g4{vlas}') === 'vlas', 'extractIpaBadge g4{vlas} failed');
    assert(extractIpaBadge('e4@2') === null, 'extractIpaBadge non-IPA token must be null');

    const vocalCode = 'bpm(100)\n$V: note("c4{ma}").i("vocal").voice("child").formant(1.2).ipa("ma")';
    const vw = scanInlineWidgets(vocalCode);
    assert(vw.some((w) => w.type === 'voice' && w.val === 'child'), 'voice inline widget missing');
    assert(
      vw.some((w) => w.type === 'numMethod' && w.method === 'formant' && w.val === 1.2),
      'formant numMethod inline widget missing'
    );
  }

  // 14. Voice constants, full .voice(...) config forms, track overrides, and voice widget scanner/formatter
  {
    assert(Object.keys(VOICE_CONSTANTS).length === 10, 'Expected 10 VOICE_CONSTANTS');
    const resolvedDef = resolveVoiceConfig('mezzo', [{ warmth: 0.65 }], { formant: 1.08 });
    assert(
      resolvedDef.base === 'mezzo' &&
        resolvedDef.warmth === 0.65 &&
        resolvedDef.formant === 1.08,
      'resolveVoiceConfig merge order failed'
    );

    const evConst = evaluateCode('bpm(100)\n$V: note("a3{ma}").i("vocal").voice(SOPRANO)');
    const stConst = evConst.tracks[0].resolveAtBar(0);
    assert(stConst.voice === 'soprano' && stConst.voiceCfg.base === 'soprano', '.voice(SOPRANO) failed');

    const evObj = evaluateCode(
      'bpm(100)\n$V: note("a3{ma}").i("vocal").voice(TENOR, { formant: 1.15, warmth: 0.6, ring: 0.7, vibRate: 6.2, unison: 3, width: 0.8 }).formant(1.25)'
    );
    const stObj = evObj.tracks[0].resolveAtBar(0);
    assert(
      stObj.voice === 'tenor' &&
        stObj.voiceCfg.formant === 1.25 &&
        stObj.voiceCfg.warmth === 0.6 &&
        stObj.voiceCfg.ring === 0.7 &&
        stObj.voiceCfg.vibRate === 6.2 &&
        stObj.voiceCfg.unison === 3 &&
        stObj.voiceCfg.width === 0.8,
      `Extended .voice(TENOR, {...}).formant(1.25) mismatch: ${JSON.stringify(stObj.voiceCfg)}`
    );

    const evSoloObj = evaluateCode(
      'bpm(100)\n$V: note("a3{a}").i("vocal").voice({ base: CHOIR, width: 0.9, attack: 0.05 })'
    );
    const stSoloObj = evSoloObj.tracks[0].resolveAtBar(0);
    assert(
      stSoloObj.voice === 'choir' &&
        stSoloObj.voiceCfg.width === 0.9 &&
        stSoloObj.voiceCfg.attack === 0.05,
      '.voice({ base: CHOIR, ... }) failed'
    );

    const evPos = evaluateCode(
      'bpm(100)\n$V: note("a2{ɔ}").i("vocal").voice(BARITONE, 0.86, 0.62, 0.12)'
    );
    const stPos = evPos.tracks[0].resolveAtBar(0);
    assert(
      stPos.voice === 'baritone' &&
        Math.abs(stPos.voiceCfg.formant - 0.86) < 1e-6 &&
        Math.abs(stPos.voiceCfg.tense - 0.62) < 1e-6 &&
        Math.abs(stPos.voiceCfg.breath - 0.12) < 1e-6,
      'Positional .voice(BARITONE, ...) failed'
    );

    const evMap = evaluateCode(
      [
        'bpm(100)',
        'song([2, "v1"], [2, "ch1"])',
        '$V: note("a3{a}").i("vocal").voice({ ch1: { base: CHOIR, width: 0.9 }, _: SOPRANO })',
      ].join('\n')
    );
    const stBar1 = evMap.tracks[0].resolveAtBar(0);
    const stBar3 = evMap.tracks[0].resolveAtBar(2);
    assert(stBar1.voice === 'soprano' && stBar3.voice === 'choir' && stBar3.voiceCfg.width === 0.9, 'Section-mapped .voice failed');

    const studioCode = 'bpm(100)\n$V: note("a3{ma}").i("vocal").voice(TENOR, { warmth: 0.65, ring: 0.7 })';
    const ws = scanInlineWidgets(studioCode);
    const vwStudio = ws.find((w) => w.type === 'voice');
    assert(
      Boolean(
        vwStudio &&
          vwStudio.val === 'tenor' &&
          vwStudio.useConst === true &&
          vwStudio.voiceParams?.warmth === 0.65 &&
          vwStudio.voiceParams?.ring === 0.7
      ),
      `scanInlineWidgets .voice(TENOR, {...}) failed: ${JSON.stringify(vwStudio)}`
    );

    const ctrls = scanTrackControls(studioCode, 0, 0);
    const vCtrl = ctrls.find((c) => c.method === 'voice');
    assert(
      Boolean(
        vCtrl &&
          vCtrl.kind === 'choice' &&
          vCtrl.strVal === 'tenor' &&
          vCtrl.useConst === true &&
          studioCode.slice(vCtrl.valueStart, vCtrl.valueEnd) === 'TENOR'
      ),
      `scanTrackControls .voice(TENOR, {...}) failed: ${JSON.stringify(vCtrl)}`
    );

    assert(
      formatVoiceCall('soprano', true, { warmth: 0.65 }) === '.voice(SOPRANO, { warmth: 0.65 })',
      'formatVoiceCall constant + overrides failed'
    );
    assert(
      formatVoiceCall('tenor', false) === '.voice("tenor")',
      'formatVoiceCall string default failed'
    );
  }

  // 15. Pattern logic operators (and/or/xor/not) and filters (.only/.lowest/.highest/.changed/.every/.prob)
  {
    const base = new Pat('0D 2U 4D 5U', '0:0');
    const masked = and(base, 'x ~ x ~');
    assert(
      masked.events(0).map((e) => e.tok).join(' ') === '0D 4D',
      `and(base, "x ~ x ~") mismatch: ${masked.events(0).map((e) => e.tok)}`
    );

    const negated = base.not('x ~ x ~');
    assert(
      negated.events(0).map((e) => e.tok).join(' ') === '2U 5U',
      `not mismatch: ${negated.events(0).map((e) => e.tok)}`
    );

    const ored = or('0 ~ 4 ~', '~ 2 ~ 5');
    const orEvs = ored.events(0);
    assert(
      orEvs.map((e) => e.tok).join(' ') === '0 2 4 5',
      `or mismatch: ${orEvs.map((e) => e.tok)}`
    );
    // Events injected from pattern B must carry k === -1 so they never flash wrong tokens in pattern A
    assert(
      orEvs[0].k >= 0 && orEvs[1].k === -1 && orEvs[2].k >= 0 && orEvs[3].k === -1,
      `or foreign event k=-1 check failed: ${JSON.stringify(orEvs.map((e) => e.k))}`
    );

    const xored = xor('0 2 ~ ~', '~ 2 4 ~');
    const xorEvs = xored.events(0);
    assert(
      xorEvs.map((e) => e.tok).join(' ') === '0 4' && xorEvs[0].k >= 0 && xorEvs[1].k === -1,
      `xor mismatch: ${JSON.stringify(xorEvs)}`
    );

    const style = strum('<0 4>', 'island'); // bar 0 = [0D ~ 0D 0U ~ 0U 0D 0U]
    assert(
      style.match('D').events(0).every((e) => e.tok.endsWith('D')),
      '.match("D") emitted non-D strokes'
    );
    assert(
      style.match('U').events(0).every((e) => e.tok.endsWith('U')),
      '.match("U") emitted non-U strokes'
    );

    const chordPat = new Pat('0,4,7D 2,5,9U', '0:0');
    assert(
      chordPat.lowest().events(0).map((e) => e.tok).join(' ') === '0D 2U',
      `lowest() mismatch: ${chordPat.lowest().events(0).map((e) => e.tok)}`
    );
    assert(
      chordPat.highest().events(0).map((e) => e.tok).join(' ') === '7D 9U',
      `highest() mismatch: ${chordPat.highest().events(0).map((e) => e.tok)}`
    );

    const repPat = new Pat('<[0 0 4 4] [4 4 5 5]>', '0:0');
    assert(
      repPat.changed().events(1).map((e) => e.tok).join(' ') === '5',
      `changed() bar 1 mismatch: ${repPat.changed().events(1).map((e) => e.tok)}`
    );

    assert(
      base.every(2).events(0).map((e) => e.tok).join(' ') === '0D 4D',
      'every(2) mismatch'
    );
    assert(
      base.every(2, 1).events(0).map((e) => e.tok).join(' ') === '2U 5U',
      'every(2, 1) mismatch'
    );

    // Chord-coherent .prob(): simultaneous chord notes must drop or survive together
    const stackProb = new Pat('0,4,7 2,5,9 4,7,11 5,9,12', '0:0').prob(0.5, 42);
    for (let cyc = 0; cyc < 8; cyc++) {
      const evs = stackProb.events(cyc);
      const counts = new Map<number, number>();
      for (const ev of evs) {
        const key = Math.round(ev.t0 * 1e4);
        counts.set(key, (counts.get(key) ?? 0) + 1);
      }
      for (const cnt of counts.values()) {
        assert(cnt === 3, `Chord stack split by prob() at cycle ${cyc}: got ${cnt} notes instead of 3`);
      }
    }

    const p19 = PRESETS.find((p) => p.id === '19_logika_wzorcow');
    assert(Boolean(p19), '19_logika_wzorcow preset missing');
    const hl19 = highlightCode(p19!.code, evaluateCode(p19!.code).sections);
    assert(hl19.includes('<span class="syn-fn">and</span>'), 'and() must highlight as syn-fn');
  }

  // 17. Multi-language JSON presets & 7-language UI i18n verification
  {
    assert(SUPPORTED_LANGS.length === 7, `Expected 7 languages, got ${SUPPORTED_LANGS.length}`);
    for (const lang of SUPPORTED_LANGS) {
      assert(Boolean(I18N[lang]), `Missing I18N bundle for ${lang}`);
      assert(Boolean(I18N[lang].statusReady), `Missing statusReady for ${lang}`);
      assert(Object.keys(I18N[lang].drumSampleNames).length === 15, `Expected 15 drum names for ${lang}`);
      assert(Object.keys(AC_METHOD_DESC[lang]).length >= 30, `Incomplete AC_METHOD_DESC for ${lang}`);
      assert(Object.keys(AC_GLOBAL_DESC[lang]).length >= 8, `Incomplete AC_GLOBAL_DESC for ${lang}`);
      for (const vp of VOICE_PARAM_SPECS) {
        assert(getVoiceParamLabel(vp, lang).length > 0, `Missing voice param label ${vp.key} for ${lang}`);
      }
    }

    const forbiddenCodeIdentRe = /\b(akustyk|PROGRESJA|samogloski|polskie_dzwieki|piosenka)\b|\$(SAMOGLOSKI|POLSKIE|PIOSENKA|CHOR_TLO|BAS|SPIEW|AKORDY|STOPA|PERKUSJA|GITARA_MASKA|GITARA_DOL|GITARA|ZMIANA)\b/;
    assert(PRESET_INDEX.length === 32, `Expected 32 presets in index.json, got ${PRESET_INDEX.length}`);
    for (const entry of PRESET_INDEX) {
      assert(entry.file.endsWith('.json'), `Preset ${entry.id} file must be .json`);
      const diskPath = path.join(process.cwd(), 'public/presets', entry.file);
      assert(fs.existsSync(diskPath), `Missing preset JSON file ${entry.file}`);
      const segs = PRESET_SEGMENTS[entry.id];
      assert(Array.isArray(segs) && segs.length > 0, `Empty segments for ${entry.id}`);

      for (const lang of SUPPORTED_LANGS) {
        assert(Boolean(entry.labels?.[lang]), `Missing preset index label ${entry.id} [${lang}]`);
        for (const seg of segs) {
          if (typeof seg.text === 'string') {
            assert(
              !forbiddenCodeIdentRe.test(seg.text),
              `Old Polish identifier found in ${entry.id} code: ${seg.text.match(forbiddenCodeIdentRe)?.[0]}`
            );
          } else {
            const key = `lang:${lang}` as keyof typeof seg;
            assert(typeof seg[key] === 'string' && (seg[key] as string).length > 0, `Missing ${key} in ${entry.id}`);
          }
        }
        const rendered = renderPresetCode(segs, lang);
        const ev = evaluateCode(rendered);
        assert(
          ev.sections.every((s) => !s.err),
          `Preset ${entry.id} [${lang}] failed evaluation`
        );
        assert(
          ev.tracks.every((t) => !t.needsScale()),
          `Preset ${entry.id} [${lang}] has unscaled deg() track`
        );
        if (lang === 'en') {
          const hl = highlightCode(rendered, ev.sections);
          const openCount = (hl.match(/<span\b/g) || []).length;
          const closeCount = (hl.match(/<\/span>/g) || []).length;
          assert(openCount === closeCount, `Preset ${entry.id} unbalanced highlight spans (${openCount} vs ${closeCount})`);
        }
      }
    }
  }

  // 18. Regression: mapKey note ghosts must stay inside note()/s() map braces and NOT leak to .amp/.cab/.pickup/.chord/.strum/.gate lines
  {
    const gs = PRESETS.find((p) => p.id === 'guitar_strumming');
    assert(Boolean(gs), 'guitar_strumming preset missing');
    const gsCode = gs!.code;
    const gsLines = gsCode.split('\n');
    const ev = evaluateCode(gsCode);
    const mapKeyBindings = ev.bindings.filter((b) => b.kind === 'mapKey' && b.showGhost);
    assert(mapKeyBindings.length === 8, `Expected 8 strum() mapKey ghosts in guitar_strumming, got ${mapKeyBindings.length}`);
    for (const b of mapKeyBindings) {
      const lineText = gsLines[b.line] ?? '';
      assert(
        /\bstrum\s*\(/.test(lineText),
        `Unexpected mapKey ghost on non-strum line ${b.line + 1}: ${lineText}`
      );
      assert(
        !/\b(clean|crunch|jcm800|5150|acoustic|combo|green|v30|neck|mid|bridge|triad|power|0\.68|0\.92)\b/.test(lineText),
        `mapKey ghost leaked onto effect/amp parameter line ${b.line + 1}: ${lineText}`
      );
    }
  }

  // 19. Guitar fretboard visual articulations (bend V-deflection, single-string slide, vibrato, H/P slur arcs, PM block)
  {
    const pH = parseNoteToken('7h');
    const pP = parseNoteToken('6p');
    assert(pH?.legatoKind === 'H' && pP?.legatoKind === 'P', 'parseNoteToken legatoKind H/P failed');

    const texts: string[] = [];
    const strokes: Array<{ x: number; y: number; op: string }> = [];
    const mockCtx = {
      fillStyle: '',
      strokeStyle: '',
      lineWidth: 1,
      font: '',
      textAlign: 'left',
      textBaseline: 'alphabetic',
      fillRect() {},
      strokeRect() {},
      drawImage() {},
      save() {},
      restore() {},
      setLineDash() {},
      beginPath() {},
      closePath() {},
      fill() {},
      stroke() {},
      arc() {},
      moveTo(x: number, y: number) { strokes.push({ x, y, op: 'M' }); },
      lineTo(x: number, y: number) { strokes.push({ x, y, op: 'L' }); },
      quadraticCurveTo(x1: number, y1: number, x2: number, y2: number) {
        strokes.push({ x: x1, y: y1, op: 'Q1' });
        strokes.push({ x: x2, y: y2, op: 'Q2' });
      },
      fillText(txt: string) { texts.push(txt); },
    } as unknown as CanvasRenderingContext2D;

    // Bend + vibrato: should emit +2 badge, bend arrow/deflection, and header tag [↗+2 ~vib]
    const bendHits = drawGuitarFretboard(mockCtx, 420, 96, {
      activeMidis: [67], // G4 -> e.g. G string fret 12
      barMinMidi: 55,
      barMaxMidi: 72,
      strumDir: null,
      strumAgeSec: 0.25,
      noteDurSec: 0.5,
      timeSec: 1.25,
      muted: false,
      resting: false,
      preferredFret: 12,
      bendSemis: 2,
      vibAmt: 0.65,
    });
    assert(bendHits.length === 1, 'Bend draw should return 1 hit');
    assert(texts.includes('+2'), 'Bend draw missing +2 badge');
    assert(texts.some((t) => t.includes('↗+2') && t.includes('~vib')), `Header missing bend/vib tags: ${JSON.stringify(texts)}`);

    // Single-string slide (62 D4 -> 64 E4 on same string)
    texts.length = 0;
    strokes.length = 0;
    const slideHits = drawGuitarFretboard(mockCtx, 420, 96, {
      activeMidis: [64],
      slideFromMidi: 62,
      barMinMidi: 55,
      barMaxMidi: 72,
      strumDir: null,
      strumAgeSec: 0.04,
      noteDurSec: 0.35,
      timeSec: 0.4,
      muted: false,
      resting: false,
      preferredFret: 7,
    });
    assert(slideHits.length === 1 && slideHits[0].fret > 2, `Slide should map onto same string as origin fret: ${JSON.stringify(slideHits)}`);
    assert(texts.some((t) => /f\d+→\d+/.test(t)), `Slide header missing from→to indicator: ${JSON.stringify(texts)}`);

    // Hammer-on slur + Palm mute block
    texts.length = 0;
    strokes.length = 0;
    drawGuitarFretboard(mockCtx, 420, 96, {
      activeMidis: [67],
      barMinMidi: 55,
      barMaxMidi: 72,
      strumDir: 'D',
      strumAgeSec: 0.1,
      noteDurSec: 0.4,
      timeSec: 0.5,
      muted: false,
      resting: false,
      preferredFret: 11,
      prevHit: { stringIdx: 3, fret: 10 },
      legatoKind: 'H',
      pm: 0.85,
    });
    assert(texts.includes('H'), 'Hammer-on draw missing H badge on slur arc');
    assert(texts.includes('PM'), 'Palm-mute draw missing PM damping block');
    assert(strokes.some((s) => s.op === 'Q2'), 'Hammer-on slur missing bezier arc');
  }

  // 20. Pattern .chord(...), chord name ghost labels, standard chord tokens (Dm/Dsus4/DD), chord(), dotted @1.5, default masterVolume & WAV encoding
  {
    const ev = evaluateCode(
      '$A: note("a3 g3 c4 g3").chord("min maj [sus2 maj] maj")\n$B: chord("<Am Dm G C>").strum("island").i("guitar").amp("acoustic").cab("acoustic")'
    );
    assert(ev.sections.every((s) => !s.err), `Chord pattern & chord() should evaluate without error: ${ev.sections.find((s) => s.err)?.err}`);
    const trA = ev.tracks[0];
    assert(trA.hasChordConfig() && trA.hasDynamicChord(), 'Track A should report dynamic pattern chord config');
    const stA = trA.resolveAtBar(0);
    assert(trA.resolveEventChord(stA, 0.05) === 'min', 'ph 0.05 should resolve to min');
    assert(trA.resolveEventChord(stA, 0.30) === 'maj', 'ph 0.30 should resolve to maj');
    assert(trA.resolveEventChord(stA, 0.55) === 'sus2', 'ph 0.55 should resolve to sus2');
    assert(trA.resolveEventChord(stA, 0.68) === 'maj', 'ph 0.68 should resolve to maj');

    const ghost = buildGhostLineHtml(stA.pat!, 0, {
      mapTokenLabel: (tok, t0) => {
        const p = parseNoteToken(tok);
        if (!p) return null;
        const m = noteTokenMidi(p, stA.sc, 0, stA.oct);
        if (m === null) return null;
        const ch = trA.resolveEventChord(stA, t0);
        const midis = resolveTokenMidis(stA.sc, stA.oct, ch, p.deg, m, 0, p);
        return formatChordNameFromMidis(midis, m, ch, p);
      },
    });
    assert(ghost.includes('>Am<') && ghost.includes('>G<') && ghost.includes('>Csus2<'), `Ghost should display chord names: ${ghost}`);

    // Standard chord symbol parsing vs strum suffix
    const pD = parseNoteToken('D');
    const pDD = parseNoteToken('DD');
    const pDmU = parseNoteToken('DmU');
    const pDsus4 = parseNoteToken('Dsus4');
    assert(pD && pD.chordQuality === 'maj' && pD.strum === null, 'Bare "D" must keep D major quality without stripping strum D');
    assert(pDD && pDD.chordQuality === 'maj' && pDD.strum === 'D', '"DD" must strip trailing strum D leaving D major');
    assert(pDmU && pDmU.chordQuality === 'min' && pDmU.strum === 'U', '"DmU" must parse as Dm with up-strum');
    assert(pDsus4 && pDsus4.chordQuality === 'sus4', '"Dsus4" must parse sus4 properly without eating "s" as sharp');

    const stB = ev.tracks[1].resolveAtBar(0);
    assert(stB.inst === 'guitar' && stB.amp === 'acoustic' && stB.cab === 'acoustic', 'chord() should configure guitar rig when .i("guitar").amp("acoustic").cab("acoustic") is set');
    const bEvs = stB.pat!.events(0);
    assert(bEvs.length >= 6 && bEvs.some((e) => e.tok.startsWith('Am')), `chord().strum("island") events unexpected: ${JSON.stringify(bEvs.map((e) => e.tok))}`);

    const dotPat = new Pat('g4@1.5 d4@0.5', '0:0');
    const dotEvs = dotPat.events(0);
    assert(dotEvs.length === 2, 'Dotted pattern should emit 2 events');
    assert(Math.abs(dotEvs[0].t1 - 0.75) < 1e-6 && Math.abs(dotEvs[1].t0 - 0.75) < 1e-6, 'g4@1.5 d4@0.5 must split 3:1 (0.75)');

    const eng = new AudioEngine();
    assert(eng.masterVolume === 0.9, `AudioEngine reference masterVolume must be 0.9, got ${eng.masterVolume}`);
    const wavBlob = encodeStereoChunksToWav(
      [new Float32Array([0.1, -0.1, 0.25, -0.25])],
      [new Float32Array([0.1, -0.1, 0.25, -0.25])],
      4,
      44100
    );
    assert(wavBlob.size === 44 + 4 * 4, `Unexpected stereo WAV size: ${wavBlob.size}`);
  }

  // 21. Phase B DSL & UI regression checks: strict deg(), short/long aliases, rhythm/plain/replace/pattern, generators, ghost isolation & section-map widgets
  {
    // 21a. Strict deg() vs scaled deg() vs note() vs chord() defaults and short aliases
    const evTypes = evaluateCode([
      '$UNSCALED: d("0 2 4")',
      '$SCALED: deg("0 2 4").scale("c", "major", 2)',
      '$NOTES: n("c4 e4 g4")',
      '$CHORDS: c("<Am F C G>")',
      '$DRUMS: samp("bd cp")',
    ].join('\n'));
    assert(evTypes.sections.every((s) => !s.err), 'Type alias evaluation failed');
    const trUnscaled = evTypes.tracks.find((t) => t.name === 'UNSCALED')!;
    const trScaled = evTypes.tracks.find((t) => t.name === 'SCALED')!;
    const trNotes = evTypes.tracks.find((t) => t.name === 'NOTES')!;
    const trChords = evTypes.tracks.find((t) => t.name === 'CHORDS')!;
    const trDrums = evTypes.tracks.find((t) => t.name === 'DRUMS')!;
    assert(trUnscaled.needsScale() === true && trUnscaled.isPlayable() === false, 'Unscaled d() must require .scale() and not be playable');
    assert(trScaled.needsScale() === false && trScaled.isPlayable() === true, 'Scaled deg() must be playable');
    assert(trNotes.isPlayable() && trNotes.resolveAtBar(0).inst === 'saw', 'note()/n() default instrument must be saw');
    assert(trChords.isPlayable() && trChords.resolveAtBar(0).inst === 'piano', 'chord()/c() default instrument must be piano');
    assert(trDrums.kind === 'drum' && trDrums.isPlayable(), 'samp() must evaluate as sample track');

    const unscaledGhost = buildGhostLineHtml(trUnscaled.main, 0, { needsScale: trUnscaled.needsScale() });
    assert(unscaledGhost.includes('deg · + .scale()') && unscaledGhost.includes('ghost-gated'), 'Unscaled deg() ghost must indicate + .scale()');

    // 21b. Immutable Pat & Track helpers: match(), rhythm(), plain(), replace(), .strum({...}), .pattern({...}), .inst()
    const baseArt = new Pat('0D 2U ~ 4Db2', '0:0');
    assert(rhythm(baseArt).events(0).map((e) => e.tok).join(' ') === '0 0 0', 'rhythm() should normalize pitches/articulations to 0');
    assert(rhythm(baseArt, true).events(0).map((e) => e.tok).join(' ') === '0D 0U 0D', 'rhythm(pat, true) should keep D/U strokes');
    assert(plain(baseArt).events(0).map((e) => e.tok).join(' ') === '0 2 4', 'plain() should strip D/U and bend articulations while keeping degrees');
    assert(replace('0 ~ 0 2', '0', 'sh').events(0).map((e) => e.tok).join(' ') === 'sh sh 2', 'replace() token swap failed');

    const evChain = evaluateCode([
      'song([2, "intro"], [2, "punk"])',
      '$C: c("<Am F C G>").strum({ intro: "island", _: "punk" }).inst("guitar").spread(0.45)',
      '$R: s("bd ~ bd ~").rhythm().replace("0", "sh")',
      '$M: n("a3D g3U a3D").match("D").plain()',
      '$P: d("0 4").scale("e:minor:1").pattern({ intro: (p) => strum(p, "island"), _: (p) => gallop(p, "maiden") })',
    ].join('\n'));
    assert(evChain.sections.every((s) => !s.err), `Phase B track methods failed: ${evChain.sections.find((s) => s.err)?.err}`);
    const trC = evChain.tracks.find((t) => t.name === 'C')!;
    assert(trC.resolveAtBar(0).pat!.events(0).some((e) => e.tok === 'AmU'), 'chord().strum({ intro: "island" }) failed on bar 1');
    assert(trC.resolveAtBar(2).pat!.events(2).every((e) => e.tok.startsWith('C')), 'chord().strum({ _: "punk" }) failed on bar 3');
    assert(trC.resolveAtBar(0).p.spread === 0.45, '.spread(0.45) param mismatch');
    assert(evChain.tracks.find((t) => t.name === 'R')!.resolveAtBar(0).pat!.events(0).every((e) => e.tok === 'sh'), 'Track .rhythm().replace() failed');
    assert(evChain.tracks.find((t) => t.name === 'M')!.resolveAtBar(0).pat!.events(0).map((e) => e.tok).join(' ') === 'a3 a3', 'Track .match().plain() failed');
    const trP = evChain.tracks.find((t) => t.name === 'P')!;
    assert(trP.resolveAtBar(0).pat!.events(0).some((e) => e.tok.endsWith('U')), '.pattern({ intro: strum }) failed');
    assert(trP.resolveAtBar(2).pat!.events(2).length === 12, '.pattern({ _: gallop }) maiden expected 12 events per bar');

    // 21c. Universal parameter generators: wave(), sweep(), rand(), pingpong()
    const wFn = wave(1, 0.2, 0.8);
    const sFn = sweep(0.1, 0.9, 4);
    const rFn = rand(0.25, 0.75);
    const ppFn = pingpong(0.15, 0.85);
    assert(Math.abs(wFn(0, 0.25, 1, 'main', 1, '0') - 0.8) < 1e-6, 'wave(1, 0.2, 0.8) quarter phase should hit peak 0.8');
    assert(Math.abs(sFn(0, 0, 1, 'main', 1, '0') - 0.1) < 1e-6 && Math.abs(sFn(4, 0.5, 1, 'main', 1, '0') - 0.9) < 1e-6, 'sweep(0.1, 0.9, 4) endpoints mismatch');
    const rv = rFn(3, 0.5, 1, 'main', 1, '0');
    assert(rv >= 0.25 && rv <= 0.75, `rand(0.25, 0.75) out of range: ${rv}`);
    assert(ppFn(0, 0, 1, 'main', 1, '0') === 0.15 && ppFn(1, 0.5, 1, 'main', 1, '0') === 0.85, 'pingpong parity mismatch');

    // 21d. Ghosting regressions: 19_logika_wzorcow omits 0U; 04_gitara_artykulacje resolves Em vs E5 per-section; oct -> D+8; chord notes summary
    const p19 = PRESETS.find((p) => p.id === '19_logika_wzorcow')!;
    const ev19 = evaluateCode(p19.code);
    const trBass19 = ev19.tracks.find((t) => t.name === 'BASS')!;
    const stBass19 = trBass19.resolveAtBar(2); // bar 3 (.when("3-8"))
    const bassEvs19 = stBass19.pat!.events(stBass19.localCycle);
    assert(bassEvs19.length > 0 && bassEvs19.every((e) => e.tok.endsWith('D')), '19_logika_wzorcow BASS should only emit D strokes');
    const bassGhost19 = buildGhostLineHtml(stBass19.pat!, stBass19.localCycle);
    assert(!bassGhost19.includes('0U') && !bassGhost19.includes('4U'), `19_logika_wzorcow BASS ghost leaked filtered-out U strokes: ${bassGhost19}`);

    const p04 = PRESETS.find((p) => p.id === '04_gitara_artykulacje')!;
    const ev04 = evaluateCode(p04.code);
    const trRhythm04 = ev04.tracks.find((t) => t.name === 'RHYTHM')!;
    const stAc04 = trRhythm04.resolveAtSection('acoustic', 0);
    const stRiff04 = trRhythm04.resolveAtSection('riff', 0);
    const mkChordLabel = (st: typeof stAc04, tok: string, t0: number) => {
      const p = parseNoteToken(tok)!;
      const m = noteTokenMidi(p, st.sc, 0, st.oct)!;
      const ch = trRhythm04.resolveEventChord(st, t0);
      return formatChordNameFromMidis(resolveTokenMidis(st.sc, st.oct, ch, p.deg, m, 0, p), m, ch, p);
    };
    assert(mkChordLabel(stAc04, stAc04.pat!.events(0)[0].tok, 0) === 'Em', 'Tutorial 4 acoustic section must format chord as Em');
    assert(mkChordLabel(stRiff04, stRiff04.pat!.events(0)[0].tok, 0) === 'E5', 'Tutorial 4 riff section must format chord as E5 even independently of acoustic');

    // Oct label ('D+8', never 'D8') and formatChordNotesSummary distinguishing power vs guitar
    const dOctMidis = resolveTokenMidis(new Scale('d', 'minor', 3), 0, 'oct', 0, 62, 0);
    assert(formatChordNameFromMidis(dOctMidis, 62, 'oct') === 'D+8', 'oct chord must format as D+8 rather than D8');
    const ePowSummary = formatChordNotesSummary(resolveTokenMidis(new Scale('e', 'minor', 1), 0, 'power', 0, 40, 0));
    const eGtrSummary = formatChordNotesSummary(resolveTokenMidis(new Scale('e', 'minor', 1), 0, 'guitar', 0, 40, 0));
    assert(ePowSummary !== eGtrSummary && ePowSummary.includes('E2') && eGtrSummary.length > ePowSummary.length, `Chord summary should distinguish power (${ePowSummary}) vs guitar (${eGtrSummary})`);

    // Ghost: every stroke has its own unique marker per track (not one shared chord marker)
    {
      const rg = evaluateCode('$C: chord("<Am F C G>").strum("island").i("guitar")');
      const trg = rg.tracks[0];
      const sg = trg.resolveAtBar(1);
      const hg = buildGhostLineHtml(sg.pat!, sg.localCycle, { trackBlock: trg.block });
      const ids = [...hg.matchAll(/data-id="([^"]+)"/g)].map((m) => m[1]);
      assert(ids.length >= 5 && new Set(ids).size === ids.length, `strum ghost ids must be unique per stroke: ${ids.join(' ')}`);
      assert(ids.every((i) => i.startsWith(`t${trg.block}|`)), 'strum ghost ids must be per-track');
    }

    // Ghost: repeats from one token (hh*8) also light up separately - the id contains the stroke time
    {
      const rh = evaluateCode('$HAT: s(not("[hh*8]", "x ~ ~ ~ x ~ ~ ~"))');
      const trh = rh.tracks[0];
      const sh = trh.resolveAtBar(0);
      const hh = buildGhostLineHtml(sh.pat!, sh.localCycle, { trackBlock: trh.block });
      const idsH = [...hh.matchAll(/data-id="([^"]+)"/g)].map((m) => m[1]);
      assert(idsH.length === 6 && new Set(idsH).size === 6, `not() hats: 6 unique ghost ids, got ${idsH.join(' ')}`);
      const evs = sh.pat!.allEvents(sh.localCycle);
      const live = ghostEventId(trh.block, sh.pat!.id, evs[0].k, evs[0].t0);
      assert(idsH.filter((i) => i === live).length === 1, 'a playing hat must light exactly one ghost span');
    }

    // Section-map widgets (.pickup({ acoustic: "mid", _: "bridge" }))
    const mapWidgets = scanInlineWidgets(p04.code);
    const pickupWidgets = mapWidgets.filter((w) => w.type === 'pickup') as any[];
    assert(
      pickupWidgets.some((w) => w.mapKey === 'acoustic' && w.val === 'mid' && w.replaceValueOnly === true) &&
        pickupWidgets.some((w) => w.mapKey === '_' && w.val === 'bridge' && w.replaceValueOnly === true),
      `Expected section-map pickup widgets with mapKey & replaceValueOnly in 04_gitara_artykulacje: ${JSON.stringify(pickupWidgets)}`
    );
  }
}

runAsyncTests().then(() => {
  console.log('ALL HIGHLIGHT & GHOST EXPANSION TESTS PASSED!');
});
