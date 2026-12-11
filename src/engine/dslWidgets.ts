import {
  VOICE_ARCHETYPES,
  VOICE_CONSTANTS,
  VOICE_PARAM_SPECS,
  VOICE_POSITIONAL_KEYS,
  VOICE_CONFIG_KEYS,
  VoiceNumericParamKey,
  getVoiceDefaultConfig,
  normalizeVoiceArchetype,
} from './ipa';
import { resolveMode } from './scales';
import {
  AMP_MODELS,
  ARP_STYLES,
  CAB_MODELS,
  CHORD_TYPES,
  MELODIC_INSTRUMENTS,
  PICKUP_POSITIONS,
  getMethodRange,
} from './dslCatalog';

export type InlineWidget =
  | {
      id: string;
      occIndex: number;
      type: 'slider';
      start: number;
      end: number;
      line: number;
      val: number;
      min: number;
      max: number;
      label: string;
    }
  | {
      id: string;
      occIndex: number;
      type: 'scale';
      start: number;
      end: number;
      line: number;
      root: string;
      mode: string;
      oct: number;
      hasOctArg: boolean;
      isMethod: boolean;
    }
  | {
      id: string;
      occIndex: number;
      type: 'choose';
      start: number;
      end: number;
      line: number;
      idx: number;
      opts: string[];
    }
  | {
      id: string;
      occIndex: number;
      type: 'bpm';
      start: number;
      end: number;
      line: number;
      val: number;
    }
  | {
      id: string;
      occIndex: number;
      type: 'chord' | 'inst' | 'amp' | 'cab' | 'pickup' | 'arp' | 'panDir';
      start: number;
      end: number;
      line: number;
      val: string;
      hidden?: boolean;
      methodName?: string;
      mapKey?: string;
      replaceValueOnly?: boolean;
    }
  | {
      id: string;
      occIndex: number;
      type: 'voice';
      start: number;
      end: number;
      line: number;
      val: string;
      useConst?: boolean;
      voiceParams?: Partial<Record<VoiceNumericParamKey, number>>;
      hidden?: boolean;
      mapKey?: string;
      replaceValueOnly?: boolean;
    }
  | {
      id: string;
      occIndex: number;
      type: 'strum' | 'fnArp' | 'gallop' | 'chug' | 'seq';
      start: number;
      end: number;
      line: number;
      fnName: string;
      arg1: string;
      val: string;
      restArgs: string;
      isMethod?: boolean;
      hidden?: boolean;
      mapKey?: string;
      replaceValueOnly?: boolean;
    }
  | {
      // `deg("0 2 4").scale("a", "minor", 3)`: offers a conversion to `note("a3 c4 e4")` (drops the `.scale()`).
      id: string;
      occIndex: number;
      type: 'degConv';
      start: number;
      /** End of the call itself (widget ranges must not overlap other widgets). */
      end: number;
      /** End of the range a conversion replaces: the removed `.scale(...)` when found, otherwise `end`. */
      replaceEnd: number;
      kwEnd: number;
      line: number;
      fnName: string;
      body: string;
      /** Chain text between the call and the removed `.scale(...)`; kept as it is. */
      between: string;
      /** The scale used by the chain; null when the chain has no (readable) `.scale()`. */
      scale: { root: string; mode: string; oct: number } | null;
      scaleSource: 'literal' | 'const' | 'none';
    }
  | {
      // `note("a3 c4")` / `n("...")`: offers a conversion to `deg("0 2").scale(...)`.
      id: string;
      occIndex: number;
      type: 'noteConv';
      start: number;
      /** End of the whole call; the popup is only active on the keyword part (up to kwEnd). */
      end: number;
      kwEnd: number;
      line: number;
      fnName: string;
      body: string;
      /** A literal `.scale("a", "minor", 3)` found in the same method chain. */
      scaleLit: { root: string; mode: string; oct: number } | null;
      /** A `.scale(...)` in the chain that is not a literal (e.g. a const), so it cannot be read here. */
      otherScale: boolean;
    }
  | {
      id: string;
      occIndex: number;
      type: 'numMethod';
      start: number;
      end: number;
      line: number;
      method: string;
      hidden: boolean;
      val: number;
      min: number;
      max: number;
      isGlobalFn?: boolean;
    };

function offsetToLine(code: string, offset: number): number {
  let line = 0;
  for (let i = 0; i < offset && i < code.length; i++) {
    if (code[i] === '\n') line++;
  }
  return line;
}

function isCommentedOut(code: string, offset: number): boolean {
  const lineStart = code.lastIndexOf('\n', offset - 1) + 1;
  const before = code.slice(lineStart, offset);
  return before.includes('//');
}

export function scanInlineWidgets(code: string): InlineWidget[] {
  const widgets: InlineWidget[] = [];
  const occCounts: Record<string, number> = {};
  const nextOcc = (type: string) => {
    const idx = occCounts[type] ?? 0;
    occCounts[type] = idx + 1;
    return idx;
  };

  const sliderRe = /slider\(\s*(-?[\d.]+)\s*,\s*(-?[\d.]+)\s*,\s*(-?[\d.]+)\s*\)/g;
  let m: RegExpExecArray | null;
  while ((m = sliderRe.exec(code))) {
    if (isCommentedOut(code, m.index)) continue;
    const before = code.slice(Math.max(0, m.index - 32), m.index);
    const labelMatch = /\.(_?\w+)\(\s*$/.exec(before);
    const occIndex = nextOcc('slider');
    widgets.push({
      id: `slider:${occIndex}`,
      occIndex,
      type: 'slider',
      start: m.index,
      end: m.index + m[0].length,
      line: offsetToLine(code, m.index),
      val: +m[1],
      min: +m[2],
      max: +m[3],
      label: labelMatch ? `.${labelMatch[1]}` : 'slider',
    });
  }

  const scaleRe = /(\._?)?scale\(\s*"([^"]+)"\s*,\s*"([^"]+)"(?:\s*,\s*(-?\d+))?\s*\)/g;
  while ((m = scaleRe.exec(code))) {
    if (isCommentedOut(code, m.index)) continue;
    const occIndex = nextOcc('scale');
    widgets.push({
      id: `scale:${occIndex}`,
      occIndex,
      type: 'scale',
      start: m.index,
      end: m.index + m[0].length,
      line: offsetToLine(code, m.index),
      root: m[2].toLowerCase(),
      mode: resolveMode(m[3]),
      oct: m[4] !== undefined ? +m[4] : 3,
      hasOctArg: m[4] !== undefined,
      isMethod: Boolean(m[1]),
    });
  }

  const chooseRe = /choose\(\s*(\d+)\s*((?:,\s*"[^"]*"\s*)+)\)/g;
  while ((m = chooseRe.exec(code))) {
    if (isCommentedOut(code, m.index)) continue;
    const opts = (m[2].match(/"([^"]*)"/g) || []).map((x) => x.slice(1, -1));
    const occIndex = nextOcc('choose');
    widgets.push({
      id: `choose:${occIndex}`,
      occIndex,
      type: 'choose',
      start: m.index,
      end: m.index + m[0].length,
      line: offsetToLine(code, m.index),
      idx: +m[1],
      opts,
    });
  }

  const bpmRe = /\bbpm\(\s*(\d+(?:\.\d+)?)\s*\)/g;
  while ((m = bpmRe.exec(code))) {
    if (isCommentedOut(code, m.index)) continue;
    const occIndex = nextOcc('bpm');
    widgets.push({
      id: `bpm:${occIndex}`,
      occIndex,
      type: 'bpm',
      start: m.index,
      end: m.index + m[0].length,
      line: offsetToLine(code, m.index),
      val: +m[1],
    });
  }

  const strMethodSpecs: {
    re: RegExp;
    type: 'chord' | 'inst' | 'amp' | 'cab' | 'pickup' | 'arp' | 'panDir';
    methodName: string;
  }[] = [
    { re: /\.(_?)chord\(\s*"([^"]+)"\s*\)/g, type: 'chord', methodName: 'chord' },
    { re: /\.(_?)inst\(\s*"([^"]+)"\s*\)/g, type: 'inst', methodName: 'inst' },
    { re: /\.(_?)i\(\s*"([^"]+)"\s*\)/g, type: 'inst', methodName: 'i' },
    { re: /\.(_?)amp\(\s*"([^"]+)"\s*\)/g, type: 'amp', methodName: 'amp' },
    { re: /\.(_?)cab\(\s*"([^"]+)"\s*\)/g, type: 'cab', methodName: 'cab' },
    { re: /\.(_?)pickup\(\s*"([^"]+)"\s*\)/g, type: 'pickup', methodName: 'pickup' },
    { re: /\.(_?)arp\(\s*"([^"]+)"\s*\)/g, type: 'arp', methodName: 'arp' },
    { re: /\.(_?)pan\(\s*"(left|center|right|l|c|r)"\s*\)/gi, type: 'panDir', methodName: 'pan' },
  ];

  for (const spec of strMethodSpecs) {
    while ((m = spec.re.exec(code))) {
      if (isCommentedOut(code, m.index)) continue;
      if (m.index > 0 && /\d/.test(code[m.index - 1])) continue;
      if (spec.type === 'chord' && /[\s\[\]<>*!,@]/.test(m[2])) continue;
      const occIndex = nextOcc(spec.type);
      widgets.push({
        id: `${spec.type}:${occIndex}`,
        occIndex,
        type: spec.type,
        start: m.index,
        end: m.index + m[0].length,
        line: offsetToLine(code, m.index),
        val: m[2],
        hidden: m[1] === '_',
        methodName: spec.methodName,
      });
    }
  }

  // Chained pattern style methods: .strum("island"), .gallop("maiden"), .chug("sync")
  const chainedStyleRe =
    /\.(_?)(strum|gallop|chug)\(\s*"([^"\\\n]*)"(\s*,\s*[^)\n]+)?\s*\)/g;
  while ((m = chainedStyleRe.exec(code))) {
    if (isCommentedOut(code, m.index)) continue;
    if (m.index > 0 && /\d/.test(code[m.index - 1])) continue;
    const fnName = m[2];
    const type: 'strum' | 'gallop' | 'chug' = fnName as 'strum' | 'gallop' | 'chug';
    const occIndex = nextOcc(type);
    widgets.push({
      id: `${type}:${occIndex}`,
      occIndex,
      type,
      start: m.index,
      end: m.index + m[0].length,
      line: offsetToLine(code, m.index),
      fnName,
      arg1: '',
      val: m[3],
      restArgs: m[4] ?? '',
      isMethod: true,
      hidden: m[1] === '_',
    });
  }

  // Section-map choice / style entries inside .method({ intro: "val", _: "fallback" })
  const MAP_METHOD_TO_TYPE: Record<
    string,
    'chord' | 'inst' | 'amp' | 'cab' | 'pickup' | 'arp' | 'voice' | 'strum' | 'gallop' | 'chug'
  > = {
    chord: 'chord',
    i: 'inst',
    inst: 'inst',
    amp: 'amp',
    cab: 'cab',
    pickup: 'pickup',
    arp: 'arp',
    voice: 'voice',
    strum: 'strum',
    gallop: 'gallop',
    chug: 'chug',
  };
  const mapMethodRe =
    /\.(_?)(chord|inst|i|amp|cab|pickup|arp|voice|strum|gallop|chug)\s*\(/g;
  while ((m = mapMethodRe.exec(code))) {
    if (isCommentedOut(code, m.index)) continue;
    if (m.index > 0 && /\d/.test(code[m.index - 1])) continue;
    const hidden = m[1] === '_';
    const methodName = m[2];
    const wType = MAP_METHOD_TO_TYPE[methodName];
    if (!wType) continue;
    const openParen = m.index + m[0].length - 1;
    const closeParen = findMatchingParen(code, openParen);
    if (closeParen < 0) continue;
    const rawInside = code.slice(openParen + 1, closeParen);
    const trimmed = rawInside.trim();
    if (!trimmed.startsWith('{') || !trimmed.endsWith('}')) continue;
    const braceStartRel = rawInside.indexOf('{');
    const braceEndRel = rawInside.lastIndexOf('}');
    const objBody = rawInside.slice(braceStartRel + 1, braceEndRel);
    const entries = splitTopLevelCommas(objBody);
    for (const ent of entries) {
      const kv = /^\s*([a-zA-Z_$][\w$]*|"[^"]+"|'[^']+')\s*:\s*([\s\S]+?)\s*$/.exec(ent.text);
      if (!kv) continue;
      const rawKey = kv[1].replace(/^["']|["']$/g, '');
      const valRaw = kv[2].trim();
      const valStartRelInEnt = ent.text.indexOf(valRaw, ent.text.indexOf(':'));
      if (valStartRelInEnt < 0) continue;
      const absStart = openParen + 1 + braceStartRel + 1 + ent.start + valStartRelInEnt;
      const absEnd = absStart + valRaw.length;

      if (wType === 'voice') {
        const qm = /^"([a-zA-Z]+)"$/.exec(valRaw) || /^'([a-zA-Z]+)'$/.exec(valRaw);
        const isConst = !qm && VOICE_CONST_NAMES.has(valRaw);
        if (!qm && !isConst) continue;
        const occIndex = nextOcc('voice');
        widgets.push({
          id: `voice:${occIndex}`,
          occIndex,
          type: 'voice',
          start: absStart,
          end: absEnd,
          line: offsetToLine(code, absStart),
          val: normalizeVoiceArchetype(qm ? qm[1] : valRaw),
          useConst: isConst,
          hidden,
          mapKey: rawKey,
          replaceValueOnly: true,
        });
        continue;
      }

      const qm = /^"([^"\\\n]*)"$/.exec(valRaw);
      if (!qm) continue;
      if (wType === 'chord' && /[\s\[\]<>*!,@]/.test(qm[1])) continue;
      const occIndex = nextOcc(wType);
      if (wType === 'strum' || wType === 'gallop' || wType === 'chug') {
        widgets.push({
          id: `${wType}:${occIndex}`,
          occIndex,
          type: wType,
          start: absStart,
          end: absEnd,
          line: offsetToLine(code, absStart),
          fnName: methodName,
          arg1: '',
          val: qm[1],
          restArgs: '',
          isMethod: true,
          hidden,
          mapKey: rawKey,
          replaceValueOnly: true,
        });
      } else {
        widgets.push({
          id: `${wType}:${occIndex}`,
          occIndex,
          type: wType,
          start: absStart,
          end: absEnd,
          line: offsetToLine(code, absStart),
          val: qm[1],
          hidden,
          methodName,
          mapKey: rawKey,
          replaceValueOnly: true,
        });
      }
    }
  }

  const voiceRe = /\.(_?)voice\s*\(/g;
  while ((m = voiceRe.exec(code))) {
    if (isCommentedOut(code, m.index)) continue;
    if (m.index > 0 && /\d/.test(code[m.index - 1])) continue;
    const openIdx = m.index + m[0].length - 1;
    const closeIdx = findMatchingParen(code, openIdx);
    if (closeIdx < 0) continue;
    const argRaw = code.slice(openIdx + 1, closeIdx);
    const parsed = parseStaticVoiceArgs(argRaw);
    if (!parsed) continue;
    const occIndex = nextOcc('voice');
    widgets.push({
      id: `voice:${occIndex}`,
      occIndex,
      type: 'voice',
      start: m.index,
      end: closeIdx + 1,
      line: offsetToLine(code, m.index),
      val: parsed.base,
      useConst: parsed.useConst,
      voiceParams: parsed.voiceParams,
      hidden: m[1] === '_',
    });
  }

  const genCallRe =
    /\b(strum|arp|gallop|chug)\(\s*("(?:[^"\\\n]|\\.)*"|[a-zA-Z_$][\w$]*)(?:\s*,\s*"([^"\\\n]*)")?(\s*,\s*[^)\n]+)?\s*\)/g;
  const DEF_GEN_STYLE: Record<string, string> = {
    strum: 'island',
    arp: 'updown',
    gallop: 'maiden',
    chug: 'sync',
  };
  while ((m = genCallRe.exec(code))) {
    if (isCommentedOut(code, m.index)) continue;
    const prevCh = m.index > 0 ? code[m.index - 1] : '';
    const prev2Ch = m.index > 1 ? code[m.index - 2] : '';
    if (prevCh === '.' || (prevCh === '_' && prev2Ch === '.')) continue;
    const fnName = m[1];
    const type: InlineWidget['type'] =
      fnName === 'strum'
        ? 'strum'
        : fnName === 'arp'
        ? 'fnArp'
        : fnName === 'gallop'
        ? 'gallop'
        : 'chug';
    const occIndex = nextOcc(type);
    widgets.push({
      id: `${type}:${occIndex}`,
      occIndex,
      type,
      start: m.index,
      end: m.index + m[0].length,
      line: offsetToLine(code, m.index),
      fnName,
      arg1: m[2],
      val: m[3] !== undefined ? m[3] : DEF_GEN_STYLE[fnName],
      restArgs: m[4] ?? '',
    });
  }

  const seqRe = /\bseq\(\s*"([^"\\\n]*)"\s*\)/g;
  while ((m = seqRe.exec(code))) {
    if (isCommentedOut(code, m.index)) continue;
    const prevCh = m.index > 0 ? code[m.index - 1] : '';
    if (prevCh === '.') continue;
    const occIndex = nextOcc('seq');
    widgets.push({
      id: `seq:${occIndex}`,
      occIndex,
      type: 'seq',
      start: m.index,
      end: m.index + m[0].length,
      line: offsetToLine(code, m.index),
      fnName: 'seq',
      arg1: '',
      val: m[1],
      restArgs: '',
    });
  }

  const numMethodRe =
    /\.(_?)(gain|lpf|hpf|bpf|lpq|res|drive|pm|gate|duck|delay|room|wob|pan|vib|screamer|ts|chorus|flanger|phaser|wah|tremolo|octaver|comp|spread|formant|tense|breath|nasal|growl|artic|oct|fast|slow|loop)\(\s*(-?(?:\d+\.?\d*|\.\d+))\s*\)/g;
  while ((m = numMethodRe.exec(code))) {
    if (isCommentedOut(code, m.index)) continue;
    if (m.index > 0 && /\d/.test(code[m.index - 1])) continue;
    const method = m[2];
    const val = +m[3];
    const baseRange = method === 'loop' ? ([1, 64] as [number, number]) : getMethodRange(method);
    if (!baseRange || !Number.isFinite(val)) continue;
    const occIndex = nextOcc('numMethod');
    widgets.push({
      id: `numMethod:${occIndex}`,
      occIndex,
      type: 'numMethod',
      start: m.index,
      end: m.index + m[0].length,
      line: offsetToLine(code, m.index),
      method,
      hidden: m[1] === '_',
      val,
      min: Math.min(baseRange[0], val),
      max: Math.max(baseRange[1], val),
    });
  }

  const songBarsRe = /\bsongBars\(\s*(\d+)\s*\)/g;
  while ((m = songBarsRe.exec(code))) {
    if (isCommentedOut(code, m.index)) continue;
    const val = +m[1];
    if (!Number.isFinite(val)) continue;
    const occIndex = nextOcc('numMethod');
    widgets.push({
      id: `numMethod:${occIndex}`,
      occIndex,
      type: 'numMethod',
      start: m.index,
      end: m.index + m[0].length,
      line: offsetToLine(code, m.index),
      method: 'songBars',
      hidden: false,
      val,
      min: 1,
      max: Math.max(64, val),
      isGlobalFn: true,
    });
  }

  // note("...") calls that can be converted to degrees
  const noteConvRe = /(?<![\w.$])(note|n)\(\s*"([^"]*)"\s*\)/g;
  while ((m = noteConvRe.exec(code))) {
    if (isCommentedOut(code, m.index)) continue;
    // the method chain: following lines that start with "."
    let chainEnd = code.indexOf('\n', m.index + m[0].length);
    if (chainEnd < 0) chainEnd = code.length;
    while (chainEnd < code.length) {
      const nl = code.indexOf('\n', chainEnd + 1);
      const lineEnd = nl < 0 ? code.length : nl;
      if (!code.slice(chainEnd + 1, lineEnd).trimStart().startsWith('.')) break;
      chainEnd = lineEnd;
    }
    const chain = code.slice(m.index + m[0].length, chainEnd).replace(/\/\/.*$/gm, '');
    const lit = /\.scale\(\s*"([^"]+)"\s*,\s*"([^"]+)"(?:\s*,\s*(-?\d+))?\s*\)/.exec(chain);
    const occIndex = nextOcc('noteConv');
    widgets.push({
      id: `noteConv:${occIndex}`,
      occIndex,
      type: 'noteConv',
      start: m.index,
      end: m.index + m[0].length,
      kwEnd: m.index + m[1].length + 1,
      line: offsetToLine(code, m.index),
      fnName: m[1],
      body: m[2],
      scaleLit: lit ? { root: lit[1].toLowerCase(), mode: resolveMode(lit[2]), oct: lit[3] !== undefined ? +lit[3] : 3 } : null,
      otherScale: !lit && /\.scale\(/.test(chain),
    });
  }

  // deg("...") calls that can be converted to note names
  const degConvRe = /(?<![\w.$])(deg|d)\(\s*"([^"]*)"\s*\)/g;
  while ((m = degConvRe.exec(code))) {
    if (isCommentedOut(code, m.index)) continue;
    const callEnd = m.index + m[0].length;
    let chainEnd = code.indexOf('\n', callEnd);
    if (chainEnd < 0) chainEnd = code.length;
    while (chainEnd < code.length) {
      const nl = code.indexOf('\n', chainEnd + 1);
      const lineEnd = nl < 0 ? code.length : nl;
      if (!code.slice(chainEnd + 1, lineEnd).trimStart().startsWith('.')) break;
      chainEnd = lineEnd;
    }
    // comments blanked out, offsets preserved
    const chain = code.slice(callEnd, chainEnd).replace(/\/\/.*$/gm, (c) => ' '.repeat(c.length));
    let scale: { root: string; mode: string; oct: number } | null = null;
    let source: 'literal' | 'const' | 'none' = 'none';
    let rm: { index: number; length: number } | null = null;
    const lit = /\s*\.scale\(\s*"([^"]+)"\s*,\s*"([^"]+)"(?:\s*,\s*(-?\d+))?\s*\)/.exec(chain);
    if (lit) {
      scale = { root: lit[1].toLowerCase(), mode: resolveMode(lit[2]), oct: lit[3] !== undefined ? +lit[3] : 3 };
      source = 'literal';
      rm = { index: lit.index, length: lit[0].length };
    } else {
      const cm = /\s*\.scale\(\s*([A-Za-z_$][\w$]*)\s*\)/.exec(chain);
      if (cm) {
        const decl = new RegExp(
          '(?:const|let|var)\\s+' + cm[1].replace(/\$/g, '\\$') +
            '\\s*=\\s*scale\\(\\s*"([^"]+)"\\s*,\\s*"([^"]+)"(?:\\s*,\\s*(-?\\d+))?\\s*\\)'
        ).exec(code);
        if (decl) {
          scale = { root: decl[1].toLowerCase(), mode: resolveMode(decl[2]), oct: decl[3] !== undefined ? +decl[3] : 3 };
          source = 'const';
          rm = { index: cm.index, length: cm[0].length };
        }
      }
    }
    const occIndex = nextOcc('degConv');
    widgets.push({
      id: `degConv:${occIndex}`,
      occIndex,
      type: 'degConv',
      start: m.index,
      end: callEnd,
      replaceEnd: rm ? callEnd + rm.index + rm.length : callEnd,
      kwEnd: m.index + m[1].length + 1,
      line: offsetToLine(code, m.index),
      fnName: m[1],
      body: m[2],
      between: rm ? code.slice(callEnd, callEnd + rm.index) : '',
      scale,
      scaleSource: source,
    });
  }

  widgets.sort((a, b) => a.start - b.start);
  return widgets;
}

export function findWidgetAtCursor(widgets: InlineWidget[], cursor: number): InlineWidget | null {
  const hits = widgets.filter(
    (w) => cursor >= w.start && cursor <= (w.type === 'noteConv' || w.type === 'degConv' ? w.kwEnd : w.end)
  );
  if (hits.length === 0) return null;
  if (hits.length === 1) return hits[0];
  hits.sort((a, b) => a.end - a.start - (b.end - b.start));
  return hits[0];
}

export function formatNumberForRange(val: number, min: number, max: number): string {
  const span = Math.abs(max - min);
  const decimals = span >= 100 ? 0 : span >= 10 ? 1 : span >= 2 ? 2 : 3;
  return String(Number(val.toFixed(decimals)));
}

export function formatSliderCall(val: number, min: number, max: number): string {
  return `slider(${formatNumberForRange(val, min, max)}, ${min}, ${max})`;
}

export function formatNumMethodCall(
  method: string,
  val: number,
  min: number,
  max: number,
  hidden = false,
  isGlobalFn = false
): string {
  const isInt = method === 'oct' || method === 'loop' || method === 'songBars';
  const numStr = isInt ? String(Math.round(val)) : formatNumberForRange(val, min, max);
  if (isGlobalFn) return `${method}(${numStr})`;
  return `.${hidden ? '_' : ''}${method}(${numStr})`;
}

export function formatGenStyleCall(
  fnName: string,
  arg1: string,
  val: string,
  restArgs = '',
  isMethod = false,
  hidden = false,
  replaceValueOnly = false
): string {
  if (replaceValueOnly) return `"${val}"`;
  if (isMethod) return `.${hidden ? '_' : ''}${fnName}("${val}"${restArgs})`;
  if (fnName === 'seq') return `seq("${val}")`;
  return `${fnName}(${arg1}, "${val}"${restArgs})`;
}

export function formatScaleCall(
  root: string,
  mode: string,
  oct: number,
  isMethod: boolean
): string {
  return `${isMethod ? '.' : ''}scale("${root}", "${mode}", ${oct})`;
}

const VOICE_ALIAS_TO_KEY: Record<string, VoiceNumericParamKey> = {
  air: 'breath',
  warm: 'warmth',
  bright: 'brightness',
  formantQ: 'focus',
  presence: 'ring',
  grit: 'growl',
  vibDepth: 'vib',
  choirSpread: 'width',
};

const VOICE_CONST_NAMES = new Set(Object.keys(VOICE_CONSTANTS));

function findMatchingParen(code: string, openIdx: number): number {
  let depth = 1;
  let p = openIdx + 1;
  const n = code.length;
  while (p < n && depth > 0) {
    const pc = code[p];
    if (pc === '"' || pc === "'" || pc === '`') {
      const q = pc;
      p++;
      while (p < n && code[p] !== q) {
        if (code[p] === '\\') p++;
        p++;
      }
      p++;
      continue;
    }
    if (pc === '/' && code[p + 1] === '/') {
      while (p < n && code[p] !== '\n') p++;
      continue;
    }
    if (pc === '(') depth++;
    else if (pc === ')') depth--;
    p++;
  }
  return depth === 0 ? p - 1 : -1;
}

function splitTopLevelCommas(raw: string): { text: string; start: number; end: number }[] {
  const parts: { text: string; start: number; end: number }[] = [];
  let paren = 0;
  let brace = 0;
  let bracket = 0;
  let segStart = 0;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (ch === '"' || ch === "'" || ch === '`') {
      const q = ch;
      i++;
      while (i < raw.length && raw[i] !== q) {
        if (raw[i] === '\\') i++;
        i++;
      }
      continue;
    }
    if (ch === '/' && raw[i + 1] === '/') {
      while (i < raw.length && raw[i] !== '\n') i++;
      continue;
    }
    if (ch === '(') paren++;
    else if (ch === ')') paren--;
    else if (ch === '{') brace++;
    else if (ch === '}') brace--;
    else if (ch === '[') bracket++;
    else if (ch === ']') bracket--;
    else if (ch === ',' && paren === 0 && brace === 0 && bracket === 0) {
      parts.push({ text: raw.slice(segStart, i), start: segStart, end: i });
      segStart = i + 1;
    }
  }
  parts.push({ text: raw.slice(segStart), start: segStart, end: raw.length });
  return parts;
}

function parseVoiceObjectLiteral(
  objText: string
): {
  base?: string;
  baseStart?: number;
  baseEnd?: number;
  useConst?: boolean;
  params: Partial<Record<VoiceNumericParamKey, number>>;
} | null {
  const trimmed = objText.trim();
  if (!trimmed.startsWith('{') || !trimmed.endsWith('}')) return null;
  const openBrace = objText.indexOf('{');
  const inner = objText.slice(openBrace + 1, objText.lastIndexOf('}'));
  if (inner.includes('=>')) return null;
  const entries = splitTopLevelCommas(inner).filter((e) => e.text.trim().length > 0);
  const params: Partial<Record<VoiceNumericParamKey, number>> = {};
  let base: string | undefined;
  let baseStart: number | undefined;
  let baseEnd: number | undefined;
  let useConst: boolean | undefined;
  let sawKnownKey = entries.length === 0;

  for (const ent of entries) {
    const kv = /^\s*([a-zA-Z_]\w*)\s*:\s*([\s\S]+?)\s*$/.exec(ent.text);
    if (!kv) return null;
    const rawKey = kv[1];
    if (!VOICE_CONFIG_KEYS.has(rawKey)) return null;
    sawKnownKey = true;
    const valStr = kv[2].trim();
    if (rawKey === 'base' || rawKey === 'preset' || rawKey === 'type') {
      const qm = /^"([a-zA-Z]+)"$/.exec(valStr) || /^'([a-zA-Z]+)'$/.exec(valStr);
      if (qm) {
        base = normalizeVoiceArchetype(qm[1]);
        useConst = false;
      } else if (VOICE_CONST_NAMES.has(valStr)) {
        base = normalizeVoiceArchetype(valStr);
        useConst = true;
      } else {
        return null;
      }
      const valRel = ent.text.indexOf(valStr, ent.text.indexOf(':'));
      baseStart = openBrace + 1 + ent.start + valRel;
      baseEnd = baseStart + valStr.length;
      continue;
    }
    const canonKey = (VOICE_ALIAS_TO_KEY[rawKey] ?? rawKey) as VoiceNumericParamKey;
    const spec = VOICE_PARAM_SPECS.find((s) => s.key === canonKey);
    if (spec) {
      const num = +valStr;
      if (!Number.isFinite(num)) return null;
      params[canonKey] = num;
    }
  }

  return sawKnownKey ? { base, baseStart, baseEnd, useConst, params } : null;
}

interface ParsedStaticVoice {
  base: string;
  useConst: boolean;
  voiceParams?: Partial<Record<VoiceNumericParamKey, number>>;
  baseRelStart: number;
  baseRelEnd: number;
}

function parseStaticVoiceArgs(argRaw: string): ParsedStaticVoice | null {
  const trimmed = argRaw.trim();
  if (!trimmed || trimmed.includes('=>')) return null;
  const parts = splitTopLevelCommas(argRaw);
  if (parts.length === 0) return null;

  const first = parts[0];
  const firstTrim = first.text.trim();
  const leadWs = first.text.length - first.text.trimStart().length;

  if (firstTrim.startsWith('{')) {
    if (parts.length > 1) return null;
    const obj = parseVoiceObjectLiteral(first.text);
    if (!obj) return null;
    return {
      base: obj.base ?? 'tenor',
      useConst: obj.useConst ?? false,
      voiceParams: Object.keys(obj.params).length > 0 ? obj.params : undefined,
      baseRelStart: obj.baseStart !== undefined ? first.start + obj.baseStart : first.start + leadWs,
      baseRelEnd: obj.baseEnd !== undefined ? first.start + obj.baseEnd : first.start + first.text.trimEnd().length,
    };
  }

  let base: string | null = null;
  let useConst = false;
  const qm = /^"([a-zA-Z]+)"$/.exec(firstTrim) || /^'([a-zA-Z]+)'$/.exec(firstTrim);
  if (qm) {
    base = normalizeVoiceArchetype(qm[1]);
    useConst = false;
  } else if (VOICE_CONST_NAMES.has(firstTrim)) {
    base = normalizeVoiceArchetype(firstTrim);
    useConst = true;
  } else {
    return null;
  }

  const baseRelStart = first.start + leadWs;
  const baseRelEnd = baseRelStart + firstTrim.length;
  const voiceParams: Partial<Record<VoiceNumericParamKey, number>> = {};

  if (parts.length === 2 && parts[1].text.trim().startsWith('{')) {
    const obj = parseVoiceObjectLiteral(parts[1].text);
    if (!obj) return null;
    Object.assign(voiceParams, obj.params);
  } else if (parts.length > 1) {
    for (let i = 1; i < parts.length && i - 1 < VOICE_POSITIONAL_KEYS.length; i++) {
      const num = +parts[i].text.trim();
      if (!Number.isFinite(num)) return null;
      voiceParams[VOICE_POSITIONAL_KEYS[i - 1]] = num;
    }
  }

  return {
    base,
    useConst,
    voiceParams: Object.keys(voiceParams).length > 0 ? voiceParams : undefined,
    baseRelStart,
    baseRelEnd,
  };
}

export function formatVoiceCall(
  archetype: string,
  useConst = false,
  voiceParams?: Partial<Record<VoiceNumericParamKey, number>>,
  hidden = false
): string {
  const baseKey = normalizeVoiceArchetype(archetype, 'tenor');
  const defaults = getVoiceDefaultConfig(baseKey);
  const head = useConst ? baseKey.toUpperCase() : `"${baseKey}"`;
  const prefix = `.${hidden ? '_' : ''}voice(`;
  if (!voiceParams) return `${prefix}${head})`;

  const entries: string[] = [];
  for (const s of VOICE_PARAM_SPECS) {
    const v = voiceParams[s.key];
    if (v === undefined || !Number.isFinite(v)) continue;
    if (Math.abs(v - defaults[s.key]) <= 1e-4) continue;
    entries.push(`${s.key}: ${formatNumberForRange(v, s.min, s.max)}`);
  }
  if (entries.length === 0) return `${prefix}${head})`;
  return `${prefix}${head}, { ${entries.join(', ')} })`;
}

export interface TrackControlItem {
  id: string;
  occIndex: number;
  method: string;
  hidden: boolean;
  kind: 'number' | 'choice';
  line: number;
  dotStart: number;
  methodEnd: number;
  valueStart: number;
  valueEnd: number;
  isSliderCall: boolean;
  isMapFallback?: boolean;
  isDynamic?: boolean;
  exprPreview?: string;
  useConst?: boolean;
  val: number;
  min: number;
  max: number;
  strVal: string;
  choices?: readonly string[];
}

const CHOICE_LISTS: Record<string, readonly string[]> = {
  amp: AMP_MODELS,
  cab: CAB_MODELS,
  pickup: PICKUP_POSITIONS,
  voice: VOICE_ARCHETYPES,
  chord: CHORD_TYPES,
  arp: ARP_STYLES,
  i: MELODIC_INSTRUMENTS,
  inst: MELODIC_INSTRUMENTS,
};

export function scanTrackControls(
  sectionText: string,
  sectionStartOffset: number,
  sectionStartLine = 0
): TrackControlItem[] {
  const controls: TrackControlItem[] = [];
  const occCount: Record<string, number> = {};
  const n = sectionText.length;
  let i = 0;

  while (i < n) {
    const ch = sectionText[i];
    if (ch === '/' && sectionText[i + 1] === '/') {
      while (i < n && sectionText[i] !== '\n') i++;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      const q = ch;
      i++;
      while (i < n && sectionText[i] !== q) {
        if (sectionText[i] === '\\') i++;
        i++;
      }
      i++;
      continue;
    }

    if (ch === '.' && (i === 0 || !/\d/.test(sectionText[i - 1]))) {
      const m = /^\.(_?)([a-zA-Z]\w*)\s*\(/.exec(sectionText.slice(i));
      if (m) {
        const dotLocal = i;
        const hidden = m[1] === '_';
        const method = m[2];
        const methodNameEndLocal = i + 1 + m[1].length + method.length;
        const openParenLocal = i + m[0].length - 1;

        let depth = 1;
        let p = openParenLocal + 1;
        while (p < n && depth > 0) {
          const pc = sectionText[p];
          if (pc === '"' || pc === "'" || pc === '`') {
            const q = pc;
            p++;
            while (p < n && sectionText[p] !== q) {
              if (sectionText[p] === '\\') p++;
              p++;
            }
            p++;
            continue;
          }
          if (pc === '/' && sectionText[p + 1] === '/') {
            while (p < n && sectionText[p] !== '\n') p++;
            continue;
          }
          if (pc === '(') depth++;
          else if (pc === ')') depth--;
          p++;
        }

        if (depth === 0) {
          const argRaw = sectionText.slice(openParenLocal + 1, p - 1);
          const argBaseOffset = sectionStartOffset + openParenLocal + 1;
          const dotStart = sectionStartOffset + dotLocal;
          const methodEnd = sectionStartOffset + methodNameEndLocal;
          const line = sectionStartLine + offsetToLine(sectionText, dotLocal);
          const trimmed = argRaw.trim();
          const occ = occCount[method] ?? 0;
          occCount[method] = occ + 1;

          const numRange = getMethodRange(method);
          if (numRange) {
            const sliderMatch = /slider\(\s*(-?[\d.]+)\s*,\s*(-?[\d.]+)\s*,\s*(-?[\d.]+)\s*\)/.exec(
              argRaw
            );
            if (sliderMatch) {
              controls.push({
                id: `${dotStart}:${method}`,
                occIndex: occ,
                method,
                hidden,
                kind: 'number',
                line,
                dotStart,
                methodEnd,
                valueStart: argBaseOffset + sliderMatch.index,
                valueEnd: argBaseOffset + sliderMatch.index + sliderMatch[0].length,
                isSliderCall: true,
                val: +sliderMatch[1],
                min: +sliderMatch[2],
                max: +sliderMatch[3],
                strVal: '',
              });
            } else {
              const pureNum = /^(\s*)(-?(?:\d+\.?\d*|\.\d+))(\s*)$/.exec(argRaw);
              if (pureNum) {
                const startLocal = pureNum[1].length;
                const val = +pureNum[2];
                const [rMin, rMax] = numRange;
                const min = Math.min(rMin, val);
                const max = Math.max(rMax, val);
                controls.push({
                  id: `${dotStart}:${method}`,
                  occIndex: occ,
                  method,
                  hidden,
                  kind: 'number',
                  line,
                  dotStart,
                  methodEnd,
                  valueStart: argBaseOffset + startLocal,
                  valueEnd: argBaseOffset + startLocal + pureNum[2].length,
                  isSliderCall: false,
                  val,
                  min,
                  max,
                  strVal: '',
                });
              } else {
                const mapNum = trimmed.startsWith('{')
                  ? /\b_\s*:\s*(-?(?:\d+\.?\d*|\.\d+))(?=\s*[,}])/.exec(argRaw)
                  : null;
                const [rMin, rMax] = numRange;
                const fnMatch = /^([a-zA-Z_]\w*)\s*\(/.exec(trimmed);
                const preview = fnMatch
                  ? fnMatch[1]
                  : trimmed.startsWith('{')
                  ? 'map'
                  : trimmed.startsWith('"')
                  ? 'pat'
                  : 'fn';
                if (mapNum) {
                  const numOffset = argRaw.indexOf(mapNum[1], mapNum.index);
                  const val = +mapNum[1];
                  controls.push({
                    id: `${dotStart}:${method}`,
                    occIndex: occ,
                    method,
                    hidden,
                    kind: 'number',
                    line,
                    dotStart,
                    methodEnd,
                    valueStart: argBaseOffset + numOffset,
                    valueEnd: argBaseOffset + numOffset + mapNum[1].length,
                    isSliderCall: false,
                    isMapFallback: true,
                    isDynamic: true,
                    exprPreview: 'map',
                    val,
                    min: Math.min(rMin, val),
                    max: Math.max(rMax, val),
                    strVal: '',
                  });
                } else {
                  const mid = method === 'pan' ? 0.5 : (rMin + rMax) * 0.5;
                  controls.push({
                    id: `${dotStart}:${method}`,
                    occIndex: occ,
                    method,
                    hidden,
                    kind: 'number',
                    line,
                    dotStart,
                    methodEnd,
                    valueStart: argBaseOffset,
                    valueEnd: argBaseOffset + argRaw.length,
                    isSliderCall: false,
                    isDynamic: true,
                    exprPreview: preview,
                    val: mid,
                    min: rMin,
                    max: rMax,
                    strVal: '',
                  });
                }
              }
            }
          } else if (CHOICE_LISTS[method]) {
            if (method === 'voice') {
              const parsedVoice = parseStaticVoiceArgs(argRaw);
              if (parsedVoice) {
                controls.push({
                  id: `${dotStart}:${method}`,
                  occIndex: occ,
                  method,
                  hidden,
                  kind: 'choice',
                  line,
                  dotStart,
                  methodEnd,
                  valueStart: argBaseOffset + parsedVoice.baseRelStart,
                  valueEnd: argBaseOffset + parsedVoice.baseRelEnd,
                  isSliderCall: false,
                  useConst: parsedVoice.useConst,
                  val: 0,
                  min: 0,
                  max: 1,
                  strVal: parsedVoice.base,
                  choices: CHOICE_LISTS[method],
                });
              } else {
                const fnMatch = /^([a-zA-Z_]\w*)\s*\(/.exec(trimmed);
                controls.push({
                  id: `${dotStart}:${method}`,
                  occIndex: occ,
                  method,
                  hidden,
                  kind: 'choice',
                  line,
                  dotStart,
                  methodEnd,
                  valueStart: argBaseOffset,
                  valueEnd: argBaseOffset + argRaw.length,
                  isSliderCall: false,
                  isDynamic: true,
                  exprPreview: fnMatch ? fnMatch[1] : trimmed.startsWith('{') ? 'map' : 'fn',
                  val: 0,
                  min: 0,
                  max: 1,
                  strVal: '...',
                  choices: CHOICE_LISTS[method],
                });
              }
            } else {
              const strMatch = /^(\s*)"([^"]+)"(\s*)$/.exec(argRaw);
              if (strMatch && !(method === 'chord' && /[\s\[\]<>*!,@]/.test(strMatch[2]))) {
                const startLocal = strMatch[1].length;
                controls.push({
                  id: `${dotStart}:${method}`,
                  occIndex: occ,
                  method,
                  hidden,
                  kind: 'choice',
                  line,
                  dotStart,
                  methodEnd,
                  valueStart: argBaseOffset + startLocal,
                  valueEnd: argBaseOffset + startLocal + strMatch[2].length + 2,
                  isSliderCall: false,
                  val: 0,
                  min: 0,
                  max: 1,
                  strVal: strMatch[2],
                  choices: CHOICE_LISTS[method],
                });
              } else {
                const fnMatch = /^([a-zA-Z_]\w*)\s*\(/.exec(trimmed);
                controls.push({
                  id: `${dotStart}:${method}`,
                  occIndex: occ,
                  method,
                  hidden,
                  kind: 'choice',
                  line,
                  dotStart,
                  methodEnd,
                  valueStart: argBaseOffset,
                  valueEnd: argBaseOffset + argRaw.length,
                  isSliderCall: false,
                  isDynamic: true,
                  exprPreview: fnMatch ? fnMatch[1] : trimmed.startsWith('{') ? 'map' : strMatch ? 'pat' : 'fn',
                  val: 0,
                  min: 0,
                  max: 1,
                  strVal: '...',
                  choices: CHOICE_LISTS[method],
                });
              }
            }
          }

          i = p;
          continue;
        }
      }
    }

    i++;
  }

  return controls;
}
