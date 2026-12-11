import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AMP_MODELS,
  ARP_STYLES,
  CAB_MODELS,
  CHORD_TYPES,
  CodeSection,
  GALLOP_STYLES,
  InlineWidget,
  MELODIC_INSTRUMENTS,
  PAN_PRESETS,
  PICKUP_POSITIONS,
  SEQ_STYLES,
  STRUM_STYLES,
  VOICE_ARCHETYPES,
  VOICE_CONSTANTS,
  findWidgetAtCursor,
  formatGenStyleCall,
  formatNumMethodCall,
  formatScaleCall,
  formatSliderCall,
  formatVoiceCall,
  scanInlineWidgets,
  splitSections,
} from '../engine/dsl';
import { buildWidgetUnderlayHtml, highlightCode } from '../engine/highlight';
import { NOTE_NAMES, ROOT_OPTIONS, SCALE_DEFS, Scale, normalizeRoot, rootSemi } from '../engine/scales';
import { AC_GLOBAL_DESC, AC_METHOD_DESC, I18N, Lang } from '../i18n';
import { NcursesPopover } from './NcursesPopover';
import { DjConsole } from '../engine/djConsole';
import { djWidgetValue } from '../engine/djBadge';

interface CodeEditorProps {
  code: string;
  sections: CodeSection[];
  ghostLines?: Map<number, string>;
  autoPopup: boolean;
  lang: Lang;
  onChange: (nextCode: string) => void;
  onRun: () => void;
  onAuditionScale: (sc: Scale) => void;
  jumpToOffsetRef: React.MutableRefObject<((offset: number) => void) | null>;
  dj?: DjConsole;
}

function makeMiniBar(val: number, min: number, max: number): string {
  const ratio = Math.max(0, Math.min(1, (val - min) / Math.max(1e-9, max - min)));
  const filled = Math.round(ratio * 6);
  return '▓'.repeat(filled) + '░'.repeat(6 - filled);
}

interface AutocompleteItem {
  label: string;
  insert: string;
  cursorOffset: number; // relative offset inside `insert` (before closing paren/quote)
  kind: 'method' | 'global' | 'section';
  sig: string;
  desc?: string;
}

const AC_METHODS: AutocompleteItem[] = [
  { label: 'i', insert: '.i("guitar")', cursorOffset: 4, kind: 'method', sig: '.i(inst)' },
  { label: 'inst', insert: '.inst("guitar")', cursorOffset: 7, kind: 'method', sig: '.inst(inst)' },
  { label: 'amp', insert: '.amp("highgain")', cursorOffset: 6, kind: 'method', sig: '.amp(model)' },
  { label: 'cab', insert: '.cab("4x12")', cursorOffset: 6, kind: 'method', sig: '.cab(cabinet)' },
  { label: 'pickup', insert: '.pickup("bridge")', cursorOffset: 9, kind: 'method', sig: '.pickup(pos)' },
  { label: 'chord', insert: '.chord("min")', cursorOffset: 8, kind: 'method', sig: '.chord(type)' },
  { label: 'arp', insert: '.arp("up")', cursorOffset: 6, kind: 'method', sig: '.arp(style)' },
  { label: 'strum', insert: '.strum("island")', cursorOffset: 8, kind: 'method', sig: '.strum(style | map)' },
  { label: 'gallop', insert: '.gallop("maiden")', cursorOffset: 9, kind: 'method', sig: '.gallop(style | map)' },
  { label: 'chug', insert: '.chug("sync")', cursorOffset: 7, kind: 'method', sig: '.chug(style | map)' },
  { label: 'pattern', insert: '.pattern({ _: p => p })', cursorOffset: 15, kind: 'method', sig: '.pattern(fn | map)' },
  { label: 'spread', insert: '.spread(0.35)', cursorOffset: 8, kind: 'method', sig: '.spread(0..1)' },
  { label: 'drive', insert: '.drive(0.65)', cursorOffset: 7, kind: 'method', sig: '.drive(0..1)' },
  { label: 'screamer', insert: '.screamer(0.55)', cursorOffset: 10, kind: 'method', sig: '.screamer(0..1)' },
  { label: 'wah', insert: '.wah(0.6)', cursorOffset: 5, kind: 'method', sig: '.wah(0..1)' },
  { label: 'chorus', insert: '.chorus(0.4)', cursorOffset: 8, kind: 'method', sig: '.chorus(0..1)' },
  { label: 'flanger', insert: '.flanger(0.4)', cursorOffset: 9, kind: 'method', sig: '.flanger(0..1)' },
  { label: 'phaser', insert: '.phaser(0.4)', cursorOffset: 8, kind: 'method', sig: '.phaser(0..1)' },
  { label: 'tremolo', insert: '.tremolo(0.5)', cursorOffset: 9, kind: 'method', sig: '.tremolo(0..1)' },
  { label: 'octaver', insert: '.octaver(0.4)', cursorOffset: 9, kind: 'method', sig: '.octaver(0..1)' },
  { label: 'comp', insert: '.comp(0.5)', cursorOffset: 6, kind: 'method', sig: '.comp(0..1)' },
  { label: 'pm', insert: '.pm(0.5)', cursorOffset: 4, kind: 'method', sig: '.pm(0..1)' },
  { label: 'gate', insert: '.gate(0.75)', cursorOffset: 6, kind: 'method', sig: '.gate(0..2)' },
  { label: 'lpf', insert: '.lpf(2400)', cursorOffset: 5, kind: 'method', sig: '.lpf(Hz)' },
  { label: 'hpf', insert: '.hpf(140)', cursorOffset: 5, kind: 'method', sig: '.hpf(Hz)' },
  { label: 'bpf', insert: '.bpf(1200)', cursorOffset: 5, kind: 'method', sig: '.bpf(Hz)' },
  { label: 'lpq', insert: '.lpq(3)', cursorOffset: 5, kind: 'method', sig: '.lpq(Q)' },
  { label: 'pan', insert: '.pan(0.5)', cursorOffset: 5, kind: 'method', sig: '.pan(0..1)' },
  { label: 'vib', insert: '.vib(0.35)', cursorOffset: 5, kind: 'method', sig: '.vib(0..1)' },
  { label: 'delay', insert: '.delay(0.3)', cursorOffset: 7, kind: 'method', sig: '.delay(0..1)' },
  { label: 'room', insert: '.room(0.35)', cursorOffset: 6, kind: 'method', sig: '.room(0..1)' },
  { label: 'duck', insert: '.duck(0.6)', cursorOffset: 6, kind: 'method', sig: '.duck(0..1)' },
  { label: 'gain', insert: '.gain(0.75)', cursorOffset: 6, kind: 'method', sig: '.gain(0..1.5)' },
  { label: 'oct', insert: '.oct(0)', cursorOffset: 5, kind: 'method', sig: '.oct(-3..3)' },
  { label: 'fast', insert: '.fast(2)', cursorOffset: 6, kind: 'method', sig: '.fast(n)' },
  { label: 'slow', insert: '.slow(2)', cursorOffset: 6, kind: 'method', sig: '.slow(n)' },
  { label: 'scale', insert: '.scale("A", "minor", 3)', cursorOffset: 8, kind: 'method', sig: '.scale(r, m, oct)' },
  { label: 'only', insert: '.only("chorus")', cursorOffset: 7, kind: 'method', sig: '.only(...secs)' },
  { label: 'skip', insert: '.skip("intro")', cursorOffset: 7, kind: 'method', sig: '.skip(...secs)' },
  { label: 'when', insert: '.when("5-8")', cursorOffset: 7, kind: 'method', sig: '.when(bars | fn)' },
  { label: 'unless', insert: '.unless("1-4")', cursorOffset: 9, kind: 'method', sig: '.unless(bars | fn)' },
  { label: 'loop', insert: '.loop(4)', cursorOffset: 6, kind: 'method', sig: '.loop(bars)' },
  { label: 'match', insert: '.match("D")', cursorOffset: 8, kind: 'method', sig: '.match(...toks)' },
  { label: 'rhythm', insert: '.rhythm()', cursorOffset: 9, kind: 'method', sig: '.rhythm(keepArtic?)' },
  { label: 'plain', insert: '.plain()', cursorOffset: 8, kind: 'method', sig: '.plain()' },
  { label: 'replace', insert: '.replace("0", "sh")', cursorOffset: 10, kind: 'method', sig: '.replace(from, to)' },
  { label: 'lowest', insert: '.lowest()', cursorOffset: 9, kind: 'method', sig: '.lowest()' },
  { label: 'highest', insert: '.highest()', cursorOffset: 10, kind: 'method', sig: '.highest()' },
  { label: 'changed', insert: '.changed()', cursorOffset: 10, kind: 'method', sig: '.changed()' },
  { label: 'every', insert: '.every(2)', cursorOffset: 7, kind: 'method', sig: '.every(n, offset?)' },
  { label: 'prob', insert: '.prob(0.75)', cursorOffset: 6, kind: 'method', sig: '.prob(p, seed?)' },
  { label: 'and', insert: '.and("x ~ x ~")', cursorOffset: 6, kind: 'method', sig: '.and(mask)' },
  { label: 'or', insert: '.or("~ x ~ x")', cursorOffset: 5, kind: 'method', sig: '.or(other)' },
  { label: 'xor', insert: '.xor("x ~ x ~")', cursorOffset: 6, kind: 'method', sig: '.xor(other)' },
  { label: 'not', insert: '.not("~ x ~ ~")', cursorOffset: 6, kind: 'method', sig: '.not(mask)' },
  { label: 'voice', insert: '.voice(TENOR)', cursorOffset: 12, kind: 'method', sig: '.voice(type, { ... })' },
  { label: 'voiceFull', insert: '.voice(SOPRANO, { formant: 1.18, tense: 0.5, breath: 0.18, warmth: 0.35, ring: 0.55, vib: 0.35, vibRate: 5.8 })', cursorOffset: 16, kind: 'method', sig: '.voice(PRESET, { ...params })' },
  { label: 'ipa', insert: '.ipa("ma")', cursorOffset: 6, kind: 'method', sig: '.ipa(pat)' },
  { label: 'formant', insert: '.formant(1.0)', cursorOffset: 9, kind: 'method', sig: '.formant(0.5..1.6)' },
  { label: 'tense', insert: '.tense(0.5)', cursorOffset: 7, kind: 'method', sig: '.tense(0..1)' },
  { label: 'breath', insert: '.breath(0.15)', cursorOffset: 8, kind: 'method', sig: '.breath(0..1)' },
  { label: 'nasal', insert: '.nasal(0.2)', cursorOffset: 7, kind: 'method', sig: '.nasal(0..1)' },
  { label: 'growl', insert: '.growl(0.4)', cursorOffset: 7, kind: 'method', sig: '.growl(0..1)' },
  { label: 'artic', insert: '.artic(1.0)', cursorOffset: 7, kind: 'method', sig: '.artic(0..2)' },
];

const AC_GLOBALS: AutocompleteItem[] = [
  { label: 'note', insert: 'note("e2 g2 a2 b2")', cursorOffset: 6, kind: 'global', sig: 'note(pat)' },
  { label: 'n', insert: 'n("e2 g2 a2 b2")', cursorOffset: 3, kind: 'global', sig: 'n(pat)' },
  { label: 'deg', insert: 'deg("0 2 4 2")', cursorOffset: 5, kind: 'global', sig: 'deg(pat).scale(...)' },
  { label: 'd', insert: 'd("0 2 4 2")', cursorOffset: 3, kind: 'global', sig: 'd(pat).scale(...)' },
  { label: 'samp', insert: 'samp("bd hh sd hh")', cursorOffset: 6, kind: 'global', sig: 'samp(pat)' },
  { label: 's', insert: 's("bd hh sd hh")', cursorOffset: 3, kind: 'global', sig: 's(pat)' },
  { label: 'chord', insert: 'chord("<Am F C G>")', cursorOffset: 7, kind: 'global', sig: 'chord(pat)' },
  { label: 'c', insert: 'c("<Am F C G>")', cursorOffset: 3, kind: 'global', sig: 'c(pat)' },
  { label: 'strum', insert: 'strum("0D 2U 0D 2U", "basic")', cursorOffset: 7, kind: 'global', sig: 'strum(pat, style)' },
  { label: 'arp', insert: 'arp("0 2 4", "up")', cursorOffset: 5, kind: 'global', sig: 'arp(pat, style)' },
  { label: 'gallop', insert: 'gallop("0", "maiden")', cursorOffset: 8, kind: 'global', sig: 'gallop(pat, style)' },
  { label: 'chug', insert: 'chug("0", "djent")', cursorOffset: 6, kind: 'global', sig: 'chug(pat, style)' },
  { label: 'seq', insert: 'seq("0 2 4 5")', cursorOffset: 5, kind: 'global', sig: 'seq(pat)' },
  { label: 'match', insert: 'match(STYLE, "D")', cursorOffset: 6, kind: 'global', sig: 'match(pat, ...toks)' },
  { label: 'rhythm', insert: 'rhythm(PAT)', cursorOffset: 7, kind: 'global', sig: 'rhythm(pat, keepArtic?)' },
  { label: 'plain', insert: 'plain(PAT)', cursorOffset: 6, kind: 'global', sig: 'plain(pat)' },
  { label: 'replace', insert: 'replace(PAT, "0", "sh")', cursorOffset: 8, kind: 'global', sig: 'replace(pat, from, to)' },
  { label: 'and', insert: 'and(STYLE, "x ~ x ~")', cursorOffset: 4, kind: 'global', sig: 'and(a, mask)' },
  { label: 'or', insert: 'or(A, B)', cursorOffset: 3, kind: 'global', sig: 'or(a, b)' },
  { label: 'xor', insert: 'xor(A, B)', cursorOffset: 4, kind: 'global', sig: 'xor(a, b)' },
  { label: 'not', insert: 'not(STYLE, "~ x ~ ~")', cursorOffset: 4, kind: 'global', sig: 'not(a, mask)' },
  { label: 'arrange', insert: 'arrange([[8, "A"], [8, "B"]])', cursorOffset: 10, kind: 'global', sig: 'arrange([[bars, pat]])' },
  { label: 'song', insert: 'song({ intro: 4, verse: 8, chorus: 8 })', cursorOffset: 7, kind: 'global', sig: 'song({ sec: bars })' },
  { label: 'scale', insert: 'scale("E", "minor", 3)', cursorOffset: 7, kind: 'global', sig: 'scale(root, mode, oct)' },
  { label: 'bpm', insert: 'bpm(140)', cursorOffset: 4, kind: 'global', sig: 'bpm(tempo)' },
  { label: 'meter', insert: 'meter(3, 4)', cursorOffset: 6, kind: 'global', sig: 'meter(beats, unit)' },
  { label: 'songBars', insert: 'songBars(16)', cursorOffset: 9, kind: 'global', sig: 'songBars(bars)' },
  { label: 'modulate', insert: 'modulate(2, 8)', cursorOffset: 9, kind: 'global', sig: 'modulate(semi, bars)' },
  { label: 'rand', insert: 'rand(0.2, 0.8)', cursorOffset: 5, kind: 'global', sig: 'rand(min, max)' },
  { label: 'sweep', insert: 'sweep(400, 3200, 8)', cursorOffset: 6, kind: 'global', sig: 'sweep(min, max, steps)' },
  { label: 'wave', insert: 'wave(0.5, 0.1, 0.9)', cursorOffset: 5, kind: 'global', sig: 'wave(hz, min, max)' },
  { label: 'pingpong', insert: 'pingpong(0.2, 0.8)', cursorOffset: 9, kind: 'global', sig: 'pingpong(a, b)' },
  { label: 'slider', insert: 'slider(0.5, 0, 1)', cursorOffset: 7, kind: 'global', sig: 'slider(val, min, max)' },
  { label: 'choose', insert: 'choose(0, "a", "b")', cursorOffset: 7, kind: 'global', sig: 'choose(idx, ...opts)' },
  ...Object.keys(VOICE_CONSTANTS).map((c) => ({
    label: c,
    insert: c,
    cursorOffset: c.length,
    kind: 'global' as const,
    sig: c,
  })),
];

function isInsideStringOrComment(src: string, pos: number): boolean {
  let inSingle = false;
  let inDouble = false;
  let inTick = false;
  let inLineComment = false;
  let inBlockComment = false;
  for (let i = 0; i < pos && i < src.length; i++) {
    const ch = src[i];
    const nxt = src[i + 1];
    if (inLineComment) {
      if (ch === '\n') inLineComment = false;
      continue;
    }
    if (inBlockComment) {
      if (ch === '*' && nxt === '/') {
        inBlockComment = false;
        i++;
      }
      continue;
    }
    if (inSingle) {
      if (ch === '\\') { i++; continue; }
      if (ch === "'") inSingle = false;
      continue;
    }
    if (inDouble) {
      if (ch === '\\') { i++; continue; }
      if (ch === '"') inDouble = false;
      continue;
    }
    if (inTick) {
      if (ch === '\\') { i++; continue; }
      if (ch === '`') inTick = false;
      continue;
    }
    if (ch === '/' && nxt === '/') {
      inLineComment = true;
      i++;
    } else if (ch === '/' && nxt === '*') {
      inBlockComment = true;
      i++;
    } else if (ch === "'") {
      inSingle = true;
    } else if (ch === '"') {
      inDouble = true;
    } else if (ch === '`') {
      inTick = true;
    }
  }
  return inSingle || inDouble || inTick || inLineComment || inBlockComment;
}

interface AcMatchContext {
  mode: 'method' | 'global' | 'section';
  replaceStart: number;
  replaceEnd: number;
  hiddenPrefix: boolean;
  items: AutocompleteItem[];
}

const DEFAULT_SECTIONS = [
  '_',
  'intro',
  'verse',
  'prechorus',
  'chorus',
  'drop',
  'solo',
  'bridge',
  'outro',
  'default',
];

const NUMERIC_MAP_METHODS = new Set([
  'gain', 'lpf', 'hpf', 'bpf', 'lpq', 'res', 'drive', 'screamer', 'wah', 'chorus',
  'flanger', 'phaser', 'tremolo', 'octaver', 'comp', 'spread', 'pm', 'gate',
  'pan', 'vib', 'delay', 'room', 'duck', 'oct', 'fast', 'slow', 'prob',
  'formant', 'tense', 'breath', 'nasal', 'growl', 'artic', 'every',
]);

function extractSongSectionNames(src: string): { declared: string[]; all: string[] } {
  const declared: string[] = [];
  const seen = new Set<string>();
  const add = (raw: string) => {
    const s = raw.trim();
    if (!s || seen.has(s)) return;
    seen.add(s);
    declared.push(s);
  };
  const songRe = /\bsong\s*\(/g;
  let m: RegExpExecArray | null;
  while ((m = songRe.exec(src)) !== null) {
    let depth = 1;
    let i = m.index + m[0].length;
    const start = i;
    let inS = false;
    let inD = false;
    while (i < src.length && depth > 0) {
      const ch = src[i];
      if (inS) {
        if (ch === '\\') i++;
        else if (ch === "'") inS = false;
      } else if (inD) {
        if (ch === '\\') i++;
        else if (ch === '"') inD = false;
      } else if (ch === "'") inS = true;
      else if (ch === '"') inD = true;
      else if (ch === '(') depth++;
      else if (ch === ')') depth--;
      i++;
    }
    const inner = src.slice(start, Math.max(start, i - 1));
    const quoteRe = /["']([a-zA-Z_][\w-]*)["']/g;
    let qm: RegExpExecArray | null;
    while ((qm = quoteRe.exec(inner)) !== null) add(qm[1]);
    const keyRe = /(?:^|[{,\s])([a-zA-Z_][\w-]*)\s*:/gm;
    let km: RegExpExecArray | null;
    while ((km = keyRe.exec(inner)) !== null) add(km[1]);
  }
  const all = [...declared];
  for (const def of DEFAULT_SECTIONS) {
    if (!seen.has(def)) {
      seen.add(def);
      all.push(def);
    }
  }
  return { declared, all };
}

function getSectionMapKeyContext(src: string, pos: number): {
  bracePos: number;
  word: string;
  afterDelim: boolean;
  existingKeys: Set<string>;
  valueStyle: 'string' | 'number' | 'bars';
} | null {
  const openBraces: number[] = [];
  let inSingle = false;
  let inDouble = false;
  let inTick = false;
  let inLineComment = false;
  let inBlockComment = false;

  for (let i = 0; i < pos && i < src.length; i++) {
    const ch = src[i];
    const nxt = src[i + 1];
    if (inLineComment) {
      if (ch === '\n') inLineComment = false;
      continue;
    }
    if (inBlockComment) {
      if (ch === '*' && nxt === '/') {
        inBlockComment = false;
        i++;
      }
      continue;
    }
    if (inSingle) {
      if (ch === '\\') i++;
      else if (ch === "'") inSingle = false;
      continue;
    }
    if (inDouble) {
      if (ch === '\\') i++;
      else if (ch === '"') inDouble = false;
      continue;
    }
    if (inTick) {
      if (ch === '\\') i++;
      else if (ch === '`') inTick = false;
      continue;
    }
    if (ch === '/' && nxt === '/') {
      inLineComment = true;
      i++;
    } else if (ch === '/' && nxt === '*') {
      inBlockComment = true;
      i++;
    } else if (ch === "'") inSingle = true;
    else if (ch === '"') inDouble = true;
    else if (ch === '`') inTick = true;
    else if (ch === '{') openBraces.push(i);
    else if (ch === '}' && openBraces.length > 0) openBraces.pop();
  }

  if (openBraces.length === 0) return null;
  const bracePos = openBraces[openBraces.length - 1];
  const beforeBrace = src.slice(Math.max(0, bracePos - 64), bracePos).trimEnd();
  if (beforeBrace.endsWith('=>') || /\bfunction\b[^({]*\([^)]*\)\s*$/.test(beforeBrace)) {
    return null;
  }

  // Extract segment inside this { ... } up to pos and check we're at top-level key slot
  const insideBefore = src.slice(bracePos + 1, pos);
  let lastSep = -1;
  let depth = 0;
  let s1 = false;
  let s2 = false;
  let s3 = false;
  for (let i = 0; i < insideBefore.length; i++) {
    const ch = insideBefore[i];
    if (s1) { if (ch === '\\') i++; else if (ch === "'") s1 = false; continue; }
    if (s2) { if (ch === '\\') i++; else if (ch === '"') s2 = false; continue; }
    if (s3) { if (ch === '\\') i++; else if (ch === '`') s3 = false; continue; }
    if (ch === "'") s1 = true;
    else if (ch === '"') s2 = true;
    else if (ch === '`') s3 = true;
    else if (ch === '{' || ch === '(' || ch === '[') depth++;
    else if (ch === '}' || ch === ')' || ch === ']') depth = Math.max(0, depth - 1);
    else if (depth === 0 && ch === ',') lastSep = i;
  }

  const tail = insideBefore.slice(lastSep + 1);
  // If tail already contains ':' at top level, cursor is editing the value, not key
  if (tail.includes(':')) return null;
  const keyMatch = tail.match(/^\s*([a-zA-Z_]\w*)?$/);
  if (!keyMatch) return null;
  const word = keyMatch[1] ?? '';

  // Collect existing keys at top level of the full { ... } block
  const existingKeys = new Set<string>();
  let endPos = src.length;
  let d = 1;
  s1 = s2 = s3 = false;
  for (let i = bracePos + 1; i < src.length && d > 0; i++) {
    const ch = src[i];
    if (s1) { if (ch === '\\') i++; else if (ch === "'") s1 = false; continue; }
    if (s2) { if (ch === '\\') i++; else if (ch === '"') s2 = false; continue; }
    if (s3) { if (ch === '\\') i++; else if (ch === '`') s3 = false; continue; }
    if (ch === "'") s1 = true;
    else if (ch === '"') s2 = true;
    else if (ch === '`') s3 = true;
    else if (ch === '{') d++;
    else if (ch === '}') {
      d--;
      if (d === 0) endPos = i;
    }
  }
  const fullInner = src.slice(bracePos + 1, endPos);
  const existRe = /(?:^|[,\n{])\s*(?:["']([^"']+)["']|([a-zA-Z_]\w*))\s*:/g;
  let em: RegExpExecArray | null;
  while ((em = existRe.exec(fullInner)) !== null) {
    const k = em[1] ?? em[2];
    if (k && k !== word) existingKeys.add(k);
  }

  const callMatch = beforeBrace.match(/(?:\._?|\b)([a-zA-Z_]\w*)\s*\($/);
  const fnName = callMatch ? callMatch[1] : '';
  const valueStyle: 'string' | 'number' | 'bars' =
    fnName === 'song'
      ? 'bars'
      : NUMERIC_MAP_METHODS.has(fnName)
      ? 'number'
      : 'string';

  return {
    bracePos,
    word,
    afterDelim: word.length === 0 && (tail.trim() === '' || lastSep >= 0),
    existingKeys,
    valueStyle,
  };
}

const CHOICE_VALUE_OPTIONS: Record<string, readonly string[]> = {
  amp: AMP_MODELS,
  cab: CAB_MODELS,
  pickup: PICKUP_POSITIONS,
  i: MELODIC_INSTRUMENTS,
  inst: MELODIC_INSTRUMENTS,
  chord: CHORD_TYPES,
  arp: ARP_STYLES,
  voice: VOICE_ARCHETYPES,
  strum: STRUM_STYLES,
  gallop: GALLOP_STYLES,
  chug: GALLOP_STYLES,
  pan: PAN_PRESETS,
};

function getStringValueAutocomplete(
  src: string,
  pos: number,
  forced: boolean
): AcMatchContext | null {
  const lineStart = src.lastIndexOf('\n', Math.max(0, pos - 1)) + 1;
  const lineBefore = src.slice(lineStart, pos);
  // Check if inside an open double-quoted literal on this line
  let openQuote = -1;
  let inQ = false;
  for (let i = 0; i < lineBefore.length; i++) {
    const ch = lineBefore[i];
    if (ch === '\\') {
      i++;
      continue;
    }
    if (ch === '"') {
      if (!inQ) {
        inQ = true;
        openQuote = lineStart + i;
      } else {
        inQ = false;
        openQuote = -1;
      }
    }
  }
  if (!inQ || openQuote < 0) return null;

  const typed = src.slice(openQuote + 1, pos);
  const beforeQuote = src.slice(0, openQuote);

  // Direct call: .method("...
  const directCall = beforeQuote.match(/\.(_?)(amp|cab|pickup|inst|i|chord|arp|voice|strum|gallop|chug|pan)\s*\(\s*$/);
  let targetMethod: string | null = directCall ? directCall[2] : null;

  // Section-map entry: .method({ intro: "...
  if (!targetMethod) {
    const kvBefore = beforeQuote.match(/([a-zA-Z_$][\w$]*|"[^"]+"|'[^']+')\s*:\s*$/);
    if (kvBefore) {
      const mapCtx = getSectionMapKeyContext(src, openQuote - kvBefore[0].length);
      if (mapCtx) {
        const prefixBeforeBrace = src.slice(Math.max(0, mapCtx.bracePos - 36), mapCtx.bracePos);
        const callMatch = prefixBeforeBrace.match(/\.(_?)(amp|cab|pickup|inst|i|chord|arp|voice|strum|gallop|chug|pan)\s*\(\s*$/);
        if (callMatch) targetMethod = callMatch[2];
      }
    }
  }

  if (!targetMethod) return null;
  const options = CHOICE_VALUE_OPTIONS[targetMethod];
  if (!options) return null;
  if (!forced && typed.length === 0 && src[openQuote] !== '"') return null;

  const lower = typed.toLowerCase();
  const filtered = options.filter((o) => o.toLowerCase().startsWith(lower));
  if (filtered.length === 0) return null;
  return {
    mode: 'section',
    replaceStart: openQuote + 1,
    replaceEnd: pos,
    hiddenPrefix: false,
    items: filtered.map((opt) => ({
      label: opt,
      insert: opt,
      cursorOffset: opt.length,
      kind: 'section',
      sig: `"${opt}"`,
      desc: `.${targetMethod}`,
    })),
  };
}

function getAutocompleteContext(
  src: string,
  pos: number,
  forced: boolean
): AcMatchContext | null {
  const before = src.slice(0, pos);

  // Check inside .only("...") / .skip("...") / .match("...") first
  const filterCallMatch = before.match(/\.(?:_?)(only|skip|match)\s*\([^)]*["']([a-zA-Z0-9_-]*)$/);
  if (filterCallMatch) {
    const method = filterCallMatch[1];
    const word = filterCallMatch[2];
    if (!forced && word.length === 0 && !before.endsWith('"') && !before.endsWith("'")) {
      return null;
    }
    const { declared, all } = extractSongSectionNames(src);
    const candidates =
      method === 'match'
        ? ['D', 'U', 'bd', 'sd', 'cp', 'hh', 'oh', 'rd', 'cr']
        : all;
    const declSet = new Set(declared);
    const prefix = word.toLowerCase();
    const filtered = candidates.filter((s) => s.toLowerCase().startsWith(prefix));
    if (filtered.length === 0) return null;
    return {
      mode: 'section',
      replaceStart: pos - word.length,
      replaceEnd: pos,
      hiddenPrefix: false,
      items: filtered.map((name) => ({
        label: name,
        insert: name,
        cursorOffset: name.length,
        kind: 'section',
        sig: `"${name}"`,
        desc:
          method === 'match'
            ? name === 'D' || name === 'U'
              ? 'strum dir'
              : 'token'
            : declSet.has(name)
            ? 'song(...)'
            : 'section',
      })),
    };
  }

  // Check string choice autocomplete inside .method("...") and .method({ sec: "..." })
  const strChoiceCtx = getStringValueAutocomplete(src, pos, forced);
  if (strChoiceCtx) return strChoiceCtx;

  if (isInsideStringOrComment(src, pos)) return null;

  // Check section-map object key context: { intro: "...", | }
  const mapCtx = getSectionMapKeyContext(src, pos);
  if (mapCtx) {
    const { declared, all } = extractSongSectionNames(src);
    const declSet = new Set(declared);
    const prefix = mapCtx.word.toLowerCase();
    const candidates = all.filter(
      (name) => !mapCtx.existingKeys.has(name) && name.toLowerCase().startsWith(prefix)
    );
    if (candidates.length > 0 && (forced || mapCtx.word.length >= 1 || src.slice(Math.max(0, pos - 2), pos).includes('{') || src[pos - 1] === ',' || src.slice(Math.max(0, pos - 2), pos) === ', ')) {
      return {
        mode: 'section',
        replaceStart: pos - mapCtx.word.length,
        replaceEnd: pos,
        hiddenPrefix: false,
        items: candidates.map((name) => {
          const insert =
            mapCtx.valueStyle === 'bars'
              ? `${name}: 4`
              : mapCtx.valueStyle === 'number'
              ? `${name}: `
              : `${name}: ""`;
          const cursorOffset =
            mapCtx.valueStyle === 'bars'
              ? name.length + 3
              : mapCtx.valueStyle === 'number'
              ? name.length + 2
              : name.length + 3;
          return {
            label: name,
            insert,
            cursorOffset,
            kind: 'section',
            sig: mapCtx.valueStyle === 'string' ? `${name}: "..."` : `${name}: ...`,
            desc: declSet.has(name) ? 'song(...)' : name === '_' || name === 'default' ? 'fallback' : 'section',
          };
        }),
      };
    }
  }

  const methodMatch = before.match(/\.(_?)([a-zA-Z]*)$/);
  if (methodMatch) {
    const hiddenPrefix = methodMatch[1] === '_';
    const prefix = methodMatch[2].toLowerCase();
    const items = AC_METHODS.filter((m) => m.label.toLowerCase().startsWith(prefix));
    if (items.length === 0) return null;
    return {
      mode: 'method',
      replaceStart: pos - methodMatch[0].length,
      replaceEnd: pos,
      hiddenPrefix,
      items,
    };
  }

  const globalMatch = before.match(/(?:^|[^.$\w])([a-zA-Z_]*)$/);
  if (globalMatch) {
    const word = globalMatch[1];
    if (!forced && word.length < 2) return null;
    const prefix = word.toLowerCase();
    const items = AC_GLOBALS.filter((g) => g.label.toLowerCase().startsWith(prefix));
    if (items.length === 0) return null;
    return {
      mode: 'global',
      replaceStart: pos - word.length,
      replaceEnd: pos,
      hiddenPrefix: false,
      items,
    };
  }

  if (forced) {
    return {
      mode: 'global',
      replaceStart: pos,
      replaceEnd: pos,
      hiddenPrefix: false,
      items: AC_GLOBALS,
    };
  }
  return null;
}

export const CodeEditor: React.FC<CodeEditorProps> = React.memo(({
  code,
  sections,
  ghostLines,
  autoPopup,
  lang,
  onChange,
  onRun,
  onAuditionScale,
  jumpToOffsetRef,
  dj,
}) => {
  const t = I18N[lang];
  // Repaint badges while the DJ overlay holds something, so [lpf:900→400] follows the console.
  const [, djBump] = useState(0);
  useEffect(() => {
    if (!dj) return;
    let last = '';
    const id = setInterval(() => {
      const sig = `${dj.version}|${dj.pendingCount()}|${dj.clock.playing ? Math.floor(dj.clock.cyc * 8) : 0}`;
      if (sig !== last && (dj.version > 0 || dj.pendingCount() > 0)) {
        last = sig;
        djBump((n) => n + 1);
      }
    }, 120);
    return () => clearInterval(id);
  }, [dj]);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const preRef = useRef<HTMLPreElement>(null);
  const underlayRef = useRef<HTMLPreElement>(null);
  const mirrorRef = useRef<HTMLDivElement>(null);
  const scrollerRef = useRef<HTMLDivElement>(null);

  const latestCodeRef = useRef(code);
  latestCodeRef.current = code;

  const [cursor, setCursor] = useState(0);
  const [popoverFocused, setPopoverFocused] = useState(false);
  const [dismissedId, setDismissedId] = useState<string | null>(null);
  const [forcedOpenId, setForcedOpenId] = useState<string | null>(null);
  const [popoverCoords, setPopoverCoords] = useState<{ top: number; left: number }>({
    top: 120,
    left: 200,
  });

  // Autocomplete state
  const [acOpen, setAcOpen] = useState(false);
  const [acForced, setAcForced] = useState(false);
  const [acIndex, setAcIndex] = useState(0);
  const [acCoords, setAcCoords] = useState<{ top: number; left: number }>({ top: 120, left: 200 });

  const widgets = useMemo(() => scanInlineWidgets(code), [code]);
  const activeWidget = useMemo(() => findWidgetAtCursor(widgets, cursor), [widgets, cursor]);

  const acContext = useMemo(() => {
    if (!acOpen) return null;
    return getAutocompleteContext(code, cursor, acForced);
  }, [acOpen, acForced, code, cursor]);

  useEffect(() => {
    if (acContext && acIndex >= acContext.items.length) {
      setAcIndex(0);
    }
  }, [acContext, acIndex]);

  const lines = useMemo(() => code.split('\n'), [code]);
  const cursorLine = useMemo(() => {
    let ln = 0;
    for (let i = 0; i < cursor && i < code.length; i++) {
      if (code[i] === '\n') ln++;
    }
    return ln;
  }, [code, cursor]);

  const widgetsByLine = useMemo(() => {
    const map = new Map<number, InlineWidget[]>();
    for (const w of widgets) {
      const list = map.get(w.line) || [];
      list.push(w);
      map.set(w.line, list);
    }
    return map;
  }, [widgets]);

  const highlightedHtml = useMemo(() => highlightCode(code, sections), [code, sections]);
  const underlayHtml = useMemo(
    () => buildWidgetUnderlayHtml(code, widgets, activeWidget?.id ?? null),
    [code, widgets, activeWidget]
  );

  const showPopover =
    !acContext &&
    activeWidget !== null &&
    dismissedId !== activeWidget.id &&
    (autoPopup || forcedOpenId === activeWidget.id || popoverFocused);

  // Measure caret/token screen coordinates for VS Code-style popover / autocomplete anchoring
  const measureOffsetCoords = useCallback((offset: number, fallbackToken = ' ') => {
    if (!textareaRef.current || !mirrorRef.current) return null;
    const ta = textareaRef.current;
    const mirror = mirrorRef.current;
    const taRect = ta.getBoundingClientRect();
    const cur = latestCodeRef.current;
    const safeOff = Math.max(0, Math.min(cur.length, offset));

    const before = cur.slice(0, safeOff);
    mirror.textContent = '';

    const preNode = document.createTextNode(before);
    const marker = document.createElement('span');
    marker.textContent = fallbackToken;
    mirror.appendChild(preNode);
    mirror.appendChild(marker);

    return {
      top: taRect.top + marker.offsetTop + 24,
      left: taRect.left + marker.offsetLeft,
    };
  }, []);

  const updatePopoverCoords = useCallback(
    (widget: InlineWidget | null) => {
      if (!widget) return;
      const tokenText = latestCodeRef.current.slice(widget.start, widget.end) || ' ';
      const coords = measureOffsetCoords(widget.start, tokenText);
      if (coords) setPopoverCoords(coords);
    },
    [measureOffsetCoords]
  );

  useEffect(() => {
    if (showPopover && activeWidget) {
      updatePopoverCoords(activeWidget);
    }
  }, [showPopover, activeWidget, updatePopoverCoords, code]);

  useEffect(() => {
    if (acContext) {
      const coords = measureOffsetCoords(acContext.replaceStart, '.');
      if (coords) {
        const vw = typeof window !== 'undefined' ? window.innerWidth : 1200;
        const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
        const menuW = Math.min(335, vw - 16);
        const left = Math.max(8, Math.min(coords.left, vw - menuW - 8));
        const top = coords.top + 220 > vh ? Math.max(40, coords.top - 220) : coords.top;
        setAcCoords({ top, left });
      }
    }
  }, [acContext, measureOffsetCoords, code, cursor]);

  // Reset dismissed state when cursor leaves widget
  useEffect(() => {
    if (!activeWidget) {
      setDismissedId(null);
      setForcedOpenId(null);
      setPopoverFocused(false);
    } else if (dismissedId && dismissedId !== activeWidget.id) {
      setDismissedId(null);
    }
  }, [activeWidget, dismissedId]);

  useEffect(() => {
    jumpToOffsetRef.current = (offset: number) => {
      const ta = textareaRef.current;
      if (!ta) return;
      const pos = Math.max(0, Math.min(code.length, offset));
      ta.focus();
      ta.setSelectionRange(pos, pos);
      setCursor(pos);
      setAcOpen(false);
      // Scroll cursor into view
      const lineIdx = code.slice(0, pos).split('\n').length - 1;
      if (scrollerRef.current) {
        const targetY = Math.max(0, lineIdx * 21 - 80);
        scrollerRef.current.scrollTop = targetY;
      }
    };
  }, [code, jumpToOffsetRef]);

  const syncCursor = () => {
    if (!textareaRef.current) return;
    setCursor(textareaRef.current.selectionStart);
  };

  const replaceWidget = useCallback(
    (
      type: InlineWidget['type'],
      occIndex: number,
      buildReplacement: (fresh: InlineWidget) => string
    ) => {
      const cur = latestCodeRef.current;
      const freshWidgets = scanInlineWidgets(cur);
      const fresh = freshWidgets.find((w) => w.type === type && w.occIndex === occIndex);
      if (!fresh) return;
      const replacement = buildReplacement(fresh);
      if (!replacement) return;
      const replaceEnd = fresh.type === 'degConv' ? fresh.replaceEnd : fresh.end;
      const next = cur.slice(0, fresh.start) + replacement + cur.slice(replaceEnd);
      if (next === cur) return;
      latestCodeRef.current = next;
      onChange(next);
      // Keep cursor safely inside replaced token so activeWidget doesn't drop
      const nextCursor = Math.min(fresh.start + 1, fresh.start + replacement.length);
      setCursor(nextCursor);
      requestAnimationFrame(() => {
        if (textareaRef.current && document.activeElement === textareaRef.current) {
          textareaRef.current.setSelectionRange(nextCursor, nextCursor);
        }
      });
    },
    [onChange]
  );

  const applyAutocomplete = useCallback(
    (item: AutocompleteItem) => {
      const cur = latestCodeRef.current;
      const ctx = getAutocompleteContext(cur, cursor, true);
      if (!ctx) {
        setAcOpen(false);
        return;
      }
      const insertText =
        item.kind === 'method' && ctx.hiddenPrefix
          ? `._${item.insert.slice(1)}`
          : item.insert;
      const extraOffset = item.kind === 'method' && ctx.hiddenPrefix ? 1 : 0;
      const next = cur.slice(0, ctx.replaceStart) + insertText + cur.slice(ctx.replaceEnd);
      const nextPos = ctx.replaceStart + item.cursorOffset + extraOffset;
      latestCodeRef.current = next;
      onChange(next);
      setCursor(nextPos);
      setAcOpen(false);
      setAcForced(false);
      requestAnimationFrame(() => {
        if (textareaRef.current) {
          textareaRef.current.focus();
          textareaRef.current.setSelectionRange(nextPos, nextPos);
        }
      });
    },
    [cursor, onChange]
  );

  const nudgeWidget = (w: InlineWidget, dir: -1 | 1, fine: boolean) => {
    replaceWidget(w.type, w.occIndex, (fresh) => {
      if (fresh.type === 'slider') {
        const span = fresh.max - fresh.min;
        const step = span * (fine ? 0.005 : 0.025);
        const nextVal = Math.max(fresh.min, Math.min(fresh.max, fresh.val + dir * step));
        return formatSliderCall(nextVal, fresh.min, fresh.max);
      } else if (fresh.type === 'bpm') {
        const next = Math.max(40, Math.min(260, fresh.val + dir * (fine ? 1 : 5)));
        return `bpm(${next})`;
      } else if (fresh.type === 'scale') {
        if (fine) {
          const idx = SCALE_DEFS.findIndex((s) => s.id === fresh.mode);
          const nextMode = SCALE_DEFS[(idx + dir + SCALE_DEFS.length) % SCALE_DEFS.length].id;
          return formatScaleCall(normalizeRoot(fresh.root), nextMode, fresh.oct, fresh.isMethod);
        } else {
          const semi = (rootSemi(fresh.root) + dir + 12) % 12;
          return formatScaleCall(ROOT_OPTIONS[semi], fresh.mode, fresh.oct, fresh.isMethod);
        }
      } else if (fresh.type === 'choose' && fresh.opts.length > 0) {
        const nextIdx = (fresh.idx + dir + fresh.opts.length) % fresh.opts.length;
        return `choose(${nextIdx}, ${fresh.opts.map((o) => `"${o}"`).join(', ')})`;
      } else if (fresh.type === 'numMethod') {
        const isInt =
          fresh.method === 'oct' || fresh.method === 'loop' || fresh.method === 'songBars';
        const step = isInt ? dir : dir * (fresh.max - fresh.min) * (fine ? 0.005 : 0.025);
        const nextVal = Math.max(fresh.min, Math.min(fresh.max, fresh.val + step));
        return formatNumMethodCall(
          fresh.method,
          nextVal,
          fresh.min,
          fresh.max,
          fresh.hidden,
          fresh.isGlobalFn
        );
      } else if (fresh.type === 'chord') {
        const idx = Math.max(0, CHORD_TYPES.indexOf(fresh.val as never));
        const next = CHORD_TYPES[(idx + dir + CHORD_TYPES.length) % CHORD_TYPES.length];
        return fresh.replaceValueOnly
          ? `"${next}"`
          : `.${fresh.hidden ? '_' : ''}chord("${next}")`;
      } else if (fresh.type === 'inst') {
        const idx = Math.max(0, MELODIC_INSTRUMENTS.indexOf(fresh.val as never));
        const next = MELODIC_INSTRUMENTS[(idx + dir + MELODIC_INSTRUMENTS.length) % MELODIC_INSTRUMENTS.length];
        return fresh.replaceValueOnly
          ? `"${next}"`
          : `.${fresh.hidden ? '_' : ''}${fresh.methodName ?? 'i'}("${next}")`;
      } else if (fresh.type === 'amp') {
        const idx = Math.max(0, AMP_MODELS.indexOf(fresh.val as never));
        const next = AMP_MODELS[(idx + dir + AMP_MODELS.length) % AMP_MODELS.length];
        return fresh.replaceValueOnly
          ? `"${next}"`
          : `.${fresh.hidden ? '_' : ''}amp("${next}")`;
      } else if (fresh.type === 'cab') {
        const idx = Math.max(0, CAB_MODELS.indexOf(fresh.val as never));
        const next = CAB_MODELS[(idx + dir + CAB_MODELS.length) % CAB_MODELS.length];
        return fresh.replaceValueOnly
          ? `"${next}"`
          : `.${fresh.hidden ? '_' : ''}cab("${next}")`;
      } else if (fresh.type === 'pickup') {
        const idx = Math.max(0, PICKUP_POSITIONS.indexOf(fresh.val as never));
        const next = PICKUP_POSITIONS[(idx + dir + PICKUP_POSITIONS.length) % PICKUP_POSITIONS.length];
        return fresh.replaceValueOnly
          ? `"${next}"`
          : `.${fresh.hidden ? '_' : ''}pickup("${next}")`;
      } else if (fresh.type === 'arp') {
        const idx = Math.max(0, ARP_STYLES.indexOf(fresh.val as never));
        const next = ARP_STYLES[(idx + dir + ARP_STYLES.length) % ARP_STYLES.length];
        return fresh.replaceValueOnly
          ? `"${next}"`
          : `.${fresh.hidden ? '_' : ''}arp("${next}")`;
      } else if (fresh.type === 'panDir') {
        const idx = Math.max(0, PAN_PRESETS.indexOf(fresh.val.toLowerCase() as never));
        const next = PAN_PRESETS[(idx + dir + PAN_PRESETS.length) % PAN_PRESETS.length];
        return fresh.replaceValueOnly
          ? `"${next}"`
          : `.${fresh.hidden ? '_' : ''}pan("${next}")`;
      } else if (fresh.type === 'voice') {
        const idx = Math.max(0, VOICE_ARCHETYPES.indexOf(fresh.val.toLowerCase() as never));
        const next = VOICE_ARCHETYPES[(idx + dir + VOICE_ARCHETYPES.length) % VOICE_ARCHETYPES.length];
        if (fresh.replaceValueOnly) {
          return fresh.useConst ? next.toUpperCase() : `"${next}"`;
        }
        return formatVoiceCall(next, Boolean(fresh.useConst), fresh.voiceParams, fresh.hidden);
      } else if (fresh.type === 'strum') {
        const idx = Math.max(0, STRUM_STYLES.indexOf(fresh.val.toLowerCase() as never));
        const next = STRUM_STYLES[(idx + dir + STRUM_STYLES.length) % STRUM_STYLES.length];
        return formatGenStyleCall(
          fresh.fnName,
          fresh.arg1,
          next,
          fresh.restArgs,
          fresh.isMethod,
          fresh.hidden,
          fresh.replaceValueOnly
        );
      } else if (fresh.type === 'fnArp') {
        const idx = Math.max(0, ARP_STYLES.indexOf(fresh.val.toLowerCase() as never));
        const next = ARP_STYLES[(idx + dir + ARP_STYLES.length) % ARP_STYLES.length];
        return formatGenStyleCall(fresh.fnName, fresh.arg1, next, fresh.restArgs);
      } else if (fresh.type === 'gallop' || fresh.type === 'chug') {
        const idx = Math.max(0, GALLOP_STYLES.indexOf(fresh.val.toLowerCase() as never));
        const next = GALLOP_STYLES[(idx + dir + GALLOP_STYLES.length) % GALLOP_STYLES.length];
        return formatGenStyleCall(
          fresh.fnName,
          fresh.arg1,
          next,
          fresh.restArgs,
          fresh.isMethod,
          fresh.hidden,
          fresh.replaceValueOnly
        );
      } else if (fresh.type === 'seq' && SEQ_STYLES.length > 0) {
        const idx = Math.max(0, SEQ_STYLES.indexOf(fresh.val.toLowerCase()));
        const next = SEQ_STYLES[(idx + dir + SEQ_STYLES.length) % SEQ_STYLES.length];
        return formatGenStyleCall(fresh.fnName, fresh.arg1, next, fresh.restArgs);
      }
      return '';
    });
  };

  const toggleMuteAtCursor = () => {
    const cur = latestCodeRef.current;
    const sec = splitSections(cur).find((s) => cursor >= s.startOffset && cursor <= s.endOffset + 1);
    if (!sec) return;
    const replaced = sec.text.replace(/(^|\n)(\s*)(_?)\$/m, (_m, a, w, u) => `${a}${w}${u ? '' : '_'}$`);
    if (replaced !== sec.text) {
      const next = cur.slice(0, sec.startOffset) + replaced + cur.slice(sec.endOffset);
      latestCodeRef.current = next;
      onChange(next);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      e.preventDefault();
      setAcOpen(false);
      onRun();
      return;
    }

    // Manual trigger for autocomplete: Ctrl+Space
    if ((e.ctrlKey || e.metaKey) && e.code === 'Space') {
      e.preventDefault();
      const ta = e.currentTarget;
      const pos = ta.selectionStart;
      setCursor(pos);
      const ctx = getAutocompleteContext(latestCodeRef.current, pos, true);
      if (ctx) {
        setAcForced(true);
        setAcOpen(true);
        setAcIndex(0);
      }
      return;
    }

    // Autocomplete keyboard navigation
    if (acContext && acContext.items.length > 0) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setAcIndex((i) => (i + 1) % acContext.items.length);
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setAcIndex((i) => (i - 1 + acContext.items.length) % acContext.items.length);
        return;
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        const item = acContext.items[Math.max(0, Math.min(acIndex, acContext.items.length - 1))];
        if (item) applyAutocomplete(item);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        setAcOpen(false);
        setAcForced(false);
        return;
      }
    }

    // Toggle mute on current track: Alt+M or Ctrl+/
    if ((e.altKey && e.key.toLowerCase() === 'm') || ((e.ctrlKey || e.metaKey) && e.key === '/')) {
      e.preventDefault();
      toggleMuteAtCursor();
      return;
    }

    // Open & focus ncurses widget: F2, Ctrl+E, or Alt+ArrowDown
    if (
      activeWidget &&
      (e.key === 'F2' ||
        ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'e') ||
        (e.altKey && e.key === 'ArrowDown'))
    ) {
      e.preventDefault();
      setDismissedId(null);
      setForcedOpenId(activeWidget.id);
      setPopoverFocused(true);
      updatePopoverCoords(activeWidget);
      return;
    }

    // Quick nudge without leaving editor: Alt+Left / Alt+Right (or Alt+- / Alt+=)
    if (activeWidget && e.altKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
      e.preventDefault();
      nudgeWidget(activeWidget, e.key === 'ArrowLeft' ? -1 : 1, e.shiftKey);
      return;
    }

    // Esc closes open popover if visible
    if (e.key === 'Escape' && activeWidget && (autoPopup || forcedOpenId === activeWidget.id)) {
      e.preventDefault();
      setDismissedId(activeWidget.id);
      setForcedOpenId(null);
      setPopoverFocused(false);
      return;
    }

    // Tab indentation
    if (e.key === 'Tab') {
      e.preventDefault();
      const ta = e.currentTarget;
      const start = ta.selectionStart;
      const end = ta.selectionEnd;
      const cur = latestCodeRef.current;
      const next = cur.slice(0, start) + '  ' + cur.slice(end);
      latestCodeRef.current = next;
      onChange(next);
      const nextPos = start + 2;
      setCursor(nextPos);
      requestAnimationFrame(() => {
        ta.setSelectionRange(nextPos, nextPos);
      });
    }
  };

  const handleBadgeClick = (w: InlineWidget) => {
    const pos = w.start + 1;
    setCursor(pos);
    setAcOpen(false);
    setDismissedId(null);
    setForcedOpenId(w.id);
    setPopoverFocused(true);
    updatePopoverCoords(w);
  };

  const errorByLine = useMemo(() => {
    const map = new Map<number, string>();
    for (const s of sections) {
      if (s.err) map.set(s.startLine, s.err);
    }
    return map;
  }, [sections]);

  return (
    <div className="relative flex flex-col h-full bg-[#040705] border border-[#193d25]">
      {/* ncurses panel header */}
      <div className="flex items-center justify-between px-2 sm:px-3 py-1 border-b border-[#193d25] bg-[#07100a] text-[11px] gap-2 overflow-x-auto no-scrollbar">
        <div className="flex items-center gap-2 sm:gap-3 shrink-0">
          <span className="text-[#3dff7a] font-bold">{t.editorHeader}</span>
          <span className="text-[#4a6b55]">
            ln:{cursorLine + 1}/{lines.length}
          </span>
          {activeWidget && (
            <span className="text-[#ffb454] whitespace-nowrap">
              ◆ {activeWidget.type.toUpperCase()} [{t.editorWidgetHint}]
            </span>
          )}
        </div>
        <div className="hidden sm:flex items-center gap-3 text-[#4a6b55] text-[10px] shrink-0">
          <span>{t.editorHintAc}</span>
          <span>{t.editorHintMute}</span>
          <span>Tab: 2sp</span>
        </div>
      </div>

      {/* Scrollable editor area */}
      <div
        ref={scrollerRef}
        onScroll={() => {
          if (showPopover && activeWidget) updatePopoverCoords(activeWidget);
        }}
        className="relative flex-1 overflow-auto"
      >
        <div className="relative flex min-h-full min-w-full w-max">
          {/* Line numbers gutter */}
          <div
            aria-hidden="true"
            className="sticky left-0 z-30 select-none shrink-0 w-10 py-3 pr-2 text-right text-[11px] leading-[21px] border-r border-[#122b1b] bg-[#030604] text-[#355741]"
          >
            {lines.map((_, idx) => {
              const hasErr = errorByLine.has(idx);
              const isCur = idx === cursorLine;
              return (
                <div
                  key={idx}
                  className={
                    hasErr
                      ? 'text-[#ff5555] font-bold bg-[#ff555518]'
                      : isCur
                      ? 'text-[#3dff7a] font-bold bg-[#3dff7a10]'
                      : ''
                  }
                >
                  {String(idx + 1).padStart(2, '0')}
                </div>
              );
            })}
          </div>

          {/* Code stack */}
          <div className="relative flex-1 min-w-full sm:min-w-[540px]">
            {/* Hidden mirror div for exact token coordinate measurement */}
            <div
              ref={mirrorRef}
              aria-hidden="true"
              className="code-layer-text absolute top-0 left-0 pl-3 pr-20 sm:pr-44 lg:pr-52 py-3 invisible pointer-events-none"
            />

            {/* Widget underline/highlight underlay */}
            <pre
              ref={underlayRef}
              aria-hidden="true"
              className="code-layer-text absolute inset-0 m-0 pl-3 pr-20 sm:pr-44 lg:pr-52 py-3 pointer-events-none text-transparent overflow-hidden"
              dangerouslySetInnerHTML={{ __html: underlayHtml }}
            />

            {/* Inline dimmed pattern expansion layer (seq/arp/gallop/constants/functions) */}
            <div
              aria-hidden="true"
              className="code-layer-text relative z-[5] m-0 pl-3 pr-20 sm:pr-44 lg:pr-52 py-3 pointer-events-none select-none"
            >
              {lines.map((lineText, idx) => {
                const ghost = ghostLines?.get(idx);
                return (
                  <div key={idx} className="h-[21px] leading-[21px]">
                    <span className="invisible">{lineText}</span>
                    {ghost ? (
                      <span
                        className="ml-3"
                        dangerouslySetInnerHTML={{ __html: ghost }}
                      />
                    ) : null}
                  </div>
                );
              })}
            </div>

            {/* Syntax highlight + live playing token overlay */}
            <pre
              ref={preRef}
              aria-hidden="true"
              className="code-layer-text absolute inset-0 z-10 m-0 pl-3 pr-20 sm:pr-44 lg:pr-52 py-3 pointer-events-none text-[#c5d6c9] overflow-hidden"
              dangerouslySetInnerHTML={{ __html: highlightedHtml }}
            />

            {/* Actual live-coding textarea */}
            <textarea
              ref={textareaRef}
              value={code}
              spellCheck={false}
              autoCapitalize="off"
              autoComplete="off"
              autoCorrect="off"
              onChange={(e) => {
                const val = e.target.value;
                const pos = e.target.selectionStart;
                latestCodeRef.current = val;
                onChange(val);
                setCursor(pos);
                const match = getAutocompleteContext(val, pos, false);
                if (match && match.items.length > 0) {
                  setAcOpen(true);
                  setAcForced(false);
                  setAcIndex(0);
                } else {
                  setAcOpen(false);
                  setAcForced(false);
                }
              }}
              onClick={() => {
                setAcOpen(false);
                syncCursor();
              }}
              onKeyUp={syncCursor}
              onSelect={syncCursor}
              onKeyDown={handleKeyDown}
              className="code-layer-text code-textarea absolute inset-0 z-20 w-full h-full m-0 pl-3 pr-20 sm:pr-44 lg:pr-52 py-3 bg-transparent text-transparent border-0 outline-none resize-none overflow-hidden"
            />

            {/* Inline VS Code-style ncurses badges per line (right margin) */}
            <div className="pointer-events-none absolute top-0 right-2 py-3 z-30 flex flex-col items-end">
              {lines.map((_, lineIdx) => {
                const lineWidgets = widgetsByLine.get(lineIdx);
                const err = errorByLine.get(lineIdx);
                return (
                  <div
                    key={lineIdx}
                    className="h-[21px] flex items-center gap-1 justify-end"
                  >
                    {err && (
                      <span className="pointer-events-auto bg-[#2a0909] border border-[#ff5555] text-[#ff5555] px-1 text-[10px] leading-tight">
                        ! {err.slice(0, 36)}
                      </span>
                    )}
                    {lineWidgets?.map((w) => {
                      const isActive = activeWidget?.id === w.id;
                      // Keep chained numeric methods unobtrusive until focused/clicked
                      if ((w.type === 'numMethod' || w.type === 'noteConv' || w.type === 'degConv') && !isActive) return null;
                      let badgeText = '';
                      const secTag = 'mapKey' in w && w.mapKey ? `@${w.mapKey}` : '';
                      if (w.type === 'slider') {
                        badgeText = `${makeMiniBar(w.val, w.min, w.max)} ${w.val}`;
                      } else if (w.type === 'numMethod') {
                        badgeText = `${w.method}:${w.val}`;
                      } else if (w.type === 'scale') {
                        const r = NOTE_NAMES[rootSemi(w.root)];
                        badgeText = `${r} ${w.mode} o${w.oct}`;
                      } else if (w.type === 'choose') {
                        badgeText = `${w.idx}:${w.opts[w.idx] ?? ''}`;
                      } else if (w.type === 'bpm') {
                        badgeText = `♩${w.val}`;
                      } else if (w.type === 'chord') {
                        badgeText = `♫${secTag}:${w.val}`;
                      } else if (w.type === 'inst') {
                        badgeText = `♪${secTag}:${w.val}`;
                      } else if (w.type === 'amp') {
                        badgeText = `amp${secTag}:${w.val}`;
                      } else if (w.type === 'cab') {
                        badgeText = `cab${secTag}:${w.val}`;
                      } else if (w.type === 'pickup') {
                        badgeText = `pu${secTag}:${w.val}`;
                      } else if (w.type === 'arp' || w.type === 'fnArp') {
                        badgeText = `arp${secTag}:${w.val}`;
                      } else if (w.type === 'panDir') {
                        badgeText = `pan:${w.val}`;
                      } else if (w.type === 'voice') {
                        const paramCnt = w.voiceParams ? Object.keys(w.voiceParams).length : 0;
                        const label = w.useConst ? w.val.toUpperCase() : w.val;
                        badgeText = `voice${secTag}:${label}${paramCnt > 0 ? `+${paramCnt}` : ''}`;
                      } else if (w.type === 'strum') {
                        badgeText = `strum${secTag}:${w.val.length > 14 ? w.val.slice(0, 14) + '…' : w.val}`;
                      } else if (w.type === 'gallop' || w.type === 'chug') {
                        badgeText = `${w.type}${secTag}:${w.val}`;
                      } else if (w.type === 'seq') {
                        badgeText = `seq:${w.val}`;
                      } else if (w.type === 'noteConv') {
                        badgeText = '→deg';
                      } else if (w.type === 'degConv') {
                        badgeText = '→note';
                      }
                      const djSec = dj
                        ? sections.find((sx) => lineIdx >= sx.startLine && lineIdx <= sx.endLine)
                        : undefined;
                      const djVal = dj ? djWidgetValue(dj, djSec?.trackName, w, dj.clock.cyc) : null;
                      if (djVal !== null) badgeText += `→${djVal}`;
                      return (
                        <button
                          key={w.id}
                          type="button"
                          onClick={() => handleBadgeClick(w)}
                          title={t.editorBadgeTitle}
                          className={`pointer-events-auto px-1 text-[10px] leading-[15px] border cursor-pointer transition-colors ${
                            isActive
                              ? 'bg-[#3dff7a] text-black border-[#3dff7a] font-bold'
                              : djVal !== null
                              ? 'bg-[#1a0a20]/90 text-[#e08cff] border-[#7a3a8a] hover:border-[#e08cff]'
                              : 'bg-[#07130b]/90 text-[#8be9a8] border-[#1f4d2e] hover:border-[#3dff7a] hover:text-[#3dff7a]'
                          }`}
                        >
                          [{badgeText}]
                        </button>
                      );
                    })}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      {/* ncurses Autocomplete menu */}
      {acContext && acContext.items.length > 0 && (
        <div
          style={{ top: acCoords.top, left: acCoords.left }}
          className="fixed z-50 w-[min(335px,calc(100vw-16px))] max-h-[220px] overflow-y-auto bg-[#030805] border border-[#3dff7a] shadow-[0_6px_24px_rgba(0,0,0,0.85)] text-[11px]"
        >
          <div className="sticky top-0 z-10 flex items-center justify-between px-2 py-0.5 bg-[#08170d] border-b border-[#193d25] text-[10px] text-[#6fa883]">
            <span>
              {acContext.mode === 'method'
                ? t.acMethodTitle
                : acContext.mode === 'section'
                ? '┌─[ SECTION { ... } ]'
                : t.acGlobalTitle}
            </span>
            <span>{t.acKeysHint}</span>
          </div>
          {acContext.items.map((item, idx) => {
            const active = idx === acIndex;
            const itemDesc =
              item.desc ??
              ((item.kind === 'method' ? AC_METHOD_DESC[lang][item.label] : AC_GLOBAL_DESC[lang][item.label]) ?? '');
            return (
              <button
                key={`${item.kind}-${item.label}`}
                ref={(el) => {
                  if (active && el) el.scrollIntoView({ block: 'nearest' });
                }}
                type="button"
                onMouseDown={(ev) => {
                  ev.preventDefault();
                  applyAutocomplete(item);
                }}
                onMouseEnter={() => setAcIndex(idx)}
                className={`w-full text-left px-2 py-1.5 sm:py-1 flex items-baseline justify-between gap-2 cursor-pointer border-b border-[#0c2013] last:border-b-0 ${
                  active ? 'bg-[#3dff7a] text-black' : 'text-[#c5d6c9] hover:bg-[#091c10]'
                }`}
              >
                <span className="font-bold shrink-0">{item.sig}</span>
                <span
                  className={`truncate text-[10px] ${
                    active ? 'text-black/80' : 'text-[#5b8068]'
                  }`}
                >
                  {itemDesc}
                </span>
              </button>
            );
          })}
        </div>
      )}

      {/* VS Code Color-Picker style floating ncurses widget */}
      {showPopover && activeWidget && (
        <NcursesPopover
          widget={activeWidget}
          coords={popoverCoords}
          focused={popoverFocused}
          lang={lang}
          onFocusRequest={() => setPopoverFocused(true)}
          onReturnToEditor={(dismiss) => {
            setPopoverFocused(false);
            if (dismiss) {
              setDismissedId(activeWidget.id);
              setForcedOpenId(null);
            }
            textareaRef.current?.focus({ preventScroll: true });
          }}
          onReplaceWidget={replaceWidget}
          onAuditionScale={onAuditionScale}
        />
      )}
    </div>
  );
});
