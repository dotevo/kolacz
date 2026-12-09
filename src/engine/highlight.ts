import { CodeSection, InlineWidget } from './dsl';
import { Pat, REST_TOKENS, parseMini } from './miniNotation';

export function extractIpaBadge(tok: string): string | null {
  const m = /\{([^}]*)\}/.exec(tok);
  return m ? m[1] : null;
}

function formatTokHtml(tok: string): string {
  const m = /^(.*?)(\{[^}]*\})(.*)$/.exec(tok);
  if (!m) return esc(tok);
  return `${esc(m[1])}<span class="tk-ipa">${esc(m[2])}</span>${esc(m[3])}`;
}

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

export function renderMiniTokensHtml(
  inner: string,
  patId: string,
  opts?: {
    sliceStart?: number;
    sliceEnd?: number;
    isGhost?: boolean;
    mapTokenLabel?: (tok: string, evT0: number) => string | null;
    eventsByLeafK?: Map<number, number>;
  }
): string {
  const sliceStart = opts?.sliceStart ?? 0;
  const sliceEnd = opts?.sliceEnd ?? inner.length;
  const isGhost = !!opts?.isGhost;
  const opClass = isGhost ? 'ghost-op' : 'syn-op';
  const gap = (s: string) =>
    esc(s).replace(/[\[\]<>*!,@]/g, `<span class="${opClass}">$&</span>`);

  const pp = parseMini(inner);
  const leaves = pp.leaves
    .filter((lf) => lf.s >= sliceStart && lf.e <= sliceEnd)
    .sort((a, b) => a.s - b.s);

  let html = '';
  let p = sliceStart;
  for (const lf of leaves) {
    if (lf.s > p) {
      html += gap(inner.slice(p, lf.s));
    }
    const isRest = REST_TOKENS.has(lf.tok);
    const cls = isGhost
      ? isRest
        ? 'tk tk-ghost tk-rest'
        : 'tk tk-ghost'
      : isRest
      ? 'tk tk-rest'
      : 'tk';
    let label = lf.tok;
    if (!isRest && opts?.mapTokenLabel) {
      const evT0 = opts.eventsByLeafK?.get(lf.k) ?? 0;
      const mapped = opts.mapTokenLabel(lf.tok, evT0);
      if (mapped) label = mapped;
    }
    html += `<span class="${cls}" data-id="${patId}:${lf.k}">${formatTokHtml(label)}</span>`;
    p = lf.e;
  }
  if (p < sliceEnd) {
    html += gap(inner.slice(p, sliceEnd));
  }
  return html;
}

/**
 * Id of a single event in a track's ghost preview. It contains the event time, because many
 * events can come from one source token (e.g. `hh*8`) and must light up separately.
 */
export function ghostEventId(block: number | undefined, patId: string, k: number, t0: number): string {
  const at = `${patId}:${k}@${Math.round(t0 * 10000)}`;
  return block === undefined ? at : `t${block}|${at}`;
}

export function buildGhostLineHtml(
  pat: Pat,
  localCycle: number,
  opts?: {
    label?: string;
    gatedOff?: boolean;
    needsScale?: boolean;
    trackBlock?: number;
    mapTokenLabel?: (tok: string, evT0: number) => string | null;
  }
): string {
  const useResolvedSlots = pat.hasFilters() || pat.cycleGen !== null;
  const branch = !useResolvedSlots && pat.str.length > 48 ? pat.activeBranch(localCycle) : null;
  const sliceStart = branch ? branch.sliceStart : 0;
  const sliceEnd = branch ? branch.sliceEnd : pat.str.length;

  const tagParts: string[] = [];
  if (opts?.needsScale) tagParts.push('deg · + .scale()');
  if (opts?.label) tagParts.push(opts.label);
  if (branch) tagParts.push(`${branch.barIndex + 1}/${branch.totalBars}`);

  const prefix = tagParts.length
    ? `<span class="ghost-prefix">↳ [${esc(tagParts.join(' · '))}]</span> `
    : `<span class="ghost-prefix">↳</span> `;

  let tokensHtml: string;
  if (useResolvedSlots) {
    const slots = pat.resolvedBarView(localCycle);
    tokensHtml = slots
      .map((slot) => {
        if (slot.isRest || slot.isFilteredOut || slot.events.length === 0) {
          return '<span class="tk tk-ghost tk-rest">~</span>';
        }
        return slot.events
          .map((ev) => {
            let label = ev.tok;
            if (opts?.mapTokenLabel) {
              const mapped = opts.mapTokenLabel(ev.tok, ev.t0);
              if (mapped) label = mapped;
            }
            // Every stroke has its own id (not the id of the source chord token); for a track the
            // id is per track, so it does not light up while a different track plays.
            const tid = ghostEventId(opts?.trackBlock, pat.id, ev.k, ev.t0);
            return `<span class="tk tk-ghost" data-id="${tid}">${formatTokHtml(label)}</span>`;
          })
          .join('<span class="ghost-op">,</span>');
      })
      .join(' ');
  } else {
    let eventsByLeafK: Map<number, number> | undefined;
    if (opts?.mapTokenLabel) {
      eventsByLeafK = new Map<number, number>();
      for (const ev of pat.events(localCycle)) {
        if (!eventsByLeafK.has(ev.k)) {
          eventsByLeafK.set(ev.k, ev.t0);
        }
      }
    }

    tokensHtml = renderMiniTokensHtml(pat.str, pat.id, {
      sliceStart,
      sliceEnd,
      isGhost: true,
      mapTokenLabel: opts?.mapTokenLabel,
      eventsByLeafK,
    });
  }

  return `<span class="ghost-expand${opts?.gatedOff || opts?.needsScale ? ' ghost-gated' : ''}">${prefix}${tokensHtml}</span>`;
}

export function buildDynamicParamGhostHtml(opts: {
  block: number;
  method: string;
  kind: 'number' | 'choice';
  min: number;
  max: number;
  initVal: number;
  initStr?: string;
  exprPreview?: string;
  gatedOff?: boolean;
}): string {
  const { block, method, kind, min, max, initVal, initStr, exprPreview, gatedOff } = opts;
  const tag = exprPreview ? `[${esc(exprPreview)}]` : '';
  const prefix = `<span class="ghost-prefix">↳${tag ? ' ' + tag : ''}</span> `;
  const gatedCls = gatedOff ? ' ghost-gated' : '';

  if (kind === 'choice') {
    return `<span class="ghost-expand${gatedCls}">${prefix}<span class="tk-ghost on" style="padding:0 4px" data-dyn-choice="${block}:${esc(method)}">${esc(initStr || '...')}</span></span>`;
  }

  const ratio = Math.max(0, Math.min(1, (initVal - min) / Math.max(1e-9, max - min)));
  const px = (ratio * 50).toFixed(1);
  const isPan = method === 'pan';
  const endsL = isPan ? '<span class="param-end">L</span>' : '';
  const endsR = isPan ? '<span class="param-end">R</span>' : '';
  const midTick = isPan ? '<span class="param-mid"></span>' : '';
  const fmt = Math.abs(max - min) >= 100 ? String(Math.round(initVal)) : Number(initVal.toFixed(2)).toString();

  return (
    `<span class="ghost-expand${gatedCls}">${prefix}` +
    `<span class="param-line-viz">${endsL}` +
    `<span class="param-rail">${midTick}<span class="param-dot" data-dyn-dot="${block}:${esc(method)}" data-min="${min}" data-max="${max}" style="transform:translate(${px}px,-50%)"></span></span>` +
    `${endsR}</span> ` +
    `<span class="param-val" data-dyn-val="${block}:${esc(method)}">${esc(fmt)}</span>` +
    `</span>`
  );
}

export interface DictSpan {
  dictIdx: number;
  key: string;
  start: number;
  end: number;
}

const RESERVED_DICT_KEYS = new Set([
  'return',
  'if',
  'else',
  'const',
  'let',
  'var',
  'for',
  'while',
  'switch',
  'case',
  'function',
]);

function skipStringLiteral(text: string, start: number, limit: number): number {
  const quote = text[start];
  let i = start + 1;
  while (i < limit) {
    const ch = text[i];
    if (ch === '\\') {
      i += 2;
      continue;
    }
    if (ch === quote) {
      return i + 1;
    }
    if (quote !== '`' && ch === '\n') {
      return i;
    }
    i++;
  }
  return limit;
}

function findMatchingBrace(text: string, openIdx: number): number {
  let depth = 0;
  let i = openIdx;
  const n = text.length;
  while (i < n) {
    const ch = text[i];
    if (ch === '/' && text[i + 1] === '/') {
      while (i < n && text[i] !== '\n') i++;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      i = skipStringLiteral(text, i, n);
      continue;
    }
    if (ch === '{') {
      depth++;
    } else if (ch === '}') {
      depth--;
      if (depth === 0) return i;
    }
    i++;
  }
  return -1;
}

export function collectDictSpans(text: string): DictSpan[] {
  const spans: DictSpan[] = [];
  let nextDictIdx = 0;
  let lastSig = '';
  let lastWord = '';
  const n = text.length;
  let i = 0;

  while (i < n) {
    const ch = text[i];

    if (ch === '/' && text[i + 1] === '/') {
      while (i < n && text[i] !== '\n') i++;
      continue;
    }

    if (ch === '"' || ch === "'" || ch === '`') {
      i = skipStringLiteral(text, i, n);
      lastSig = 'lit';
      lastWord = '';
      continue;
    }

    if (/\s/.test(ch)) {
      i++;
      continue;
    }

    if (ch === '=' && text[i + 1] === '>') {
      lastSig = '=>';
      lastWord = '';
      i += 2;
      continue;
    }
    if ((ch === '=' || ch === '!') && text[i + 1] === '=') {
      lastSig = 'op';
      lastWord = '';
      i += text[i + 2] === '=' ? 3 : 2;
      continue;
    }

    if (ch === '{') {
      const canBeObject =
        lastSig === '(' ||
        lastSig === '=' ||
        lastSig === ':' ||
        lastSig === ',' ||
        lastSig === '[' ||
        lastSig === '?' ||
        lastSig === '' ||
        lastWord === 'return';

      if (canBeObject) {
        const closeIdx = findMatchingBrace(text, i);
        if (closeIdx > i + 1) {
          const chunks: { start: number; end: number }[] = [];
          let chunkStart = i + 1;
          let pDepth = 0;
          let bDepth = 0;
          let kDepth = 0;
          let p = i + 1;

          while (p < closeIdx) {
            const pc = text[p];
            if (pc === '/' && text[p + 1] === '/') {
              while (p < closeIdx && text[p] !== '\n') p++;
              continue;
            }
            if (pc === '"' || pc === "'" || pc === '`') {
              p = skipStringLiteral(text, p, closeIdx);
              continue;
            }
            if (pc === '(') pDepth++;
            else if (pc === ')' && pDepth > 0) pDepth--;
            else if (pc === '[') bDepth++;
            else if (pc === ']' && bDepth > 0) bDepth--;
            else if (pc === '{') kDepth++;
            else if (pc === '}' && kDepth > 0) kDepth--;
            else if (pc === ',' && pDepth === 0 && bDepth === 0 && kDepth === 0) {
              chunks.push({ start: chunkStart, end: p });
              chunkStart = p + 1;
            }
            p++;
          }
          chunks.push({ start: chunkStart, end: closeIdx });

          const parsedEntries: { key: string; start: number; end: number }[] = [];
          let validDict = true;

          for (const chnk of chunks) {
            let s = chnk.start;
            while (s < chnk.end) {
              if (/\s/.test(text[s])) {
                s++;
              } else if (text[s] === '/' && text[s + 1] === '/') {
                while (s < chnk.end && text[s] !== '\n') s++;
              } else {
                break;
              }
            }

            let e = s;
            let q = s;
            while (q < chnk.end) {
              const qc = text[q];
              if (qc === '/' && text[q + 1] === '/') {
                while (q < chnk.end && text[q] !== '\n') q++;
                continue;
              }
              if (qc === '"' || qc === "'" || qc === '`') {
                q = skipStringLiteral(text, q, chnk.end);
                e = q;
                continue;
              }
              if (!/\s/.test(qc)) {
                q++;
                e = q;
                continue;
              }
              q++;
            }

            if (s >= e) continue;
            const slice = text.slice(s, e);
            const km = /^([a-zA-Z_$][\w$]*)\s*:\s*([\s\S]+)$/.exec(slice);
            if (!km || RESERVED_DICT_KEYS.has(km[1])) {
              validDict = false;
              break;
            }
            parsedEntries.push({ key: km[1], start: s, end: e });
          }

          if (validDict && parsedEntries.length > 0) {
            const dictIdx = nextDictIdx++;
            for (const ent of parsedEntries) {
              spans.push({ dictIdx, key: ent.key, start: ent.start, end: ent.end });
            }
            i = closeIdx + 1;
            lastSig = '}';
            lastWord = '';
            continue;
          }
        }
      }

      lastSig = '{';
      lastWord = '';
      i++;
      continue;
    }

    if (/[a-zA-Z_$]/.test(ch)) {
      const startW = i;
      while (i < n && /[\w$]/.test(text[i])) i++;
      lastWord = text.slice(startW, i);
      lastSig = 'id';
      continue;
    }

    lastSig = ch;
    lastWord = '';
    i++;
  }

  return spans;
}

const sectionHtmlCache = new Map<string, string>();
const MAX_SECTION_HTML_CACHE = 240;

function highlightSection(text: string, bi: number): string {
  const cacheKey = `${bi}\0${text}`;
  const cached = sectionHtmlCache.get(cacheKey);
  if (cached !== undefined) return cached;

  const dictSpans = collectDictSpans(text);
  let dictCursor = 0;
  let openDict: DictSpan | null = null;

  let si = 0;
  const re =
    /(\/\/[^\n]*)|("(?:[^"\\\n]|\\.)*")|(_?\$\w+:)|\b(const|let|var|if|else|return|function)\b|(\._\w+)(?=\()|(\.\w+)(?=\()|\b(slider|choose|scale|note|n|deg|d|samp|s|chord|c|bpm|meter|modulate|arrange|songBars|song|parts|pingpong|wave|sweep|rand|arp|strum|gallop|chug|seq|match|rhythm|plain|replace|and|or|xor|not)(?=\()|(-?\d*\.\d+|-?\d+)|\b([A-Z][A-Z0-9_]+)\b/g;

  let out = '';
  let last = 0;
  let m: RegExpExecArray | null;

  const emitRange = (from: number, to: number) => {
    let pos = from;
    while (pos <= to) {
      if (openDict) {
        if (openDict.end <= to) {
          if (openDict.end > pos) {
            out += esc(text.slice(pos, openDict.end));
            pos = openDict.end;
          }
          out += '</span>';
          openDict = null;
          continue;
        }
        if (to > pos) out += esc(text.slice(pos, to));
        return;
      }

      const nextSpan = dictCursor < dictSpans.length ? dictSpans[dictCursor] : null;
      if (nextSpan && nextSpan.start <= to) {
        if (nextSpan.start > pos) {
          out += esc(text.slice(pos, nextSpan.start));
          pos = nextSpan.start;
        }
        out += `<span class="dict-entry" data-dict="${bi}:${nextSpan.dictIdx}:${esc(nextSpan.key)}">`;
        openDict = nextSpan;
        dictCursor++;
        continue;
      }

      if (to > pos) out += esc(text.slice(pos, to));
      return;
    }
  };

  while ((m = re.exec(text))) {
    emitRange(last, m.index);
    last = re.lastIndex;

    if (m[1]) {
      out += `<span class="syn-comment">${esc(m[1])}</span>`;
    } else if (m[2]) {
      const id = `${bi}:${si++}`;
      const inner = m[2].slice(1, -1);
      const html = renderMiniTokensHtml(inner, id);
      out += `<span class="syn-str">"${html}"</span>`;
    } else if (m[3]) {
      out += `<span class="syn-track">${esc(m[3])}</span>`;
    } else if (m[4]) {
      out += `<span class="syn-kw">${esc(m[4])}</span>`;
    } else if (m[5]) {
      out += `<span class="syn-method-hidden">${esc(m[5])}</span>`;
    } else if (m[6]) {
      out += `<span class="syn-method">${esc(m[6])}</span>`;
    } else if (m[7]) {
      out += `<span class="syn-fn">${esc(m[7])}</span>`;
    } else if (m[8]) {
      out += `<span class="syn-num">${esc(m[8])}</span>`;
    } else if (m[9]) {
      out += `<span class="syn-const">${esc(m[9])}</span>`;
    }
  }

  emitRange(last, text.length);
  if (openDict) {
    out += '</span>';
    openDict = null;
  }

  const res = out;
  if (sectionHtmlCache.size >= MAX_SECTION_HTML_CACHE) {
    const firstKey = sectionHtmlCache.keys().next().value;
    if (firstKey !== undefined) sectionHtmlCache.delete(firstKey);
  }
  sectionHtmlCache.set(cacheKey, res);
  return res;
}

export function highlightCode(code: string, sections: CodeSection[]): string {
  let out = '';
  let cursor = 0;

  for (const sec of sections) {
    if (sec.startOffset > cursor) {
      out += esc(code.slice(cursor, sec.startOffset));
    }
    const actualSlice = code.slice(sec.startOffset, sec.endOffset);
    out += highlightSection(actualSlice, sec.index);
    cursor = sec.endOffset;
  }

  if (cursor < code.length) {
    out += esc(code.slice(cursor));
  }

  // Trailing newline ensures last empty line renders with full line height
  return out + '\n';
}

export function buildWidgetUnderlayHtml(
  code: string,
  widgets: InlineWidget[],
  activeWidgetId: string | null
): string {
  let out = '';
  let cursor = 0;

  for (const w of widgets) {
    if (w.start < cursor) continue;
    if (w.start > cursor) {
      out += esc(code.slice(cursor, w.start));
    }
    const cls = w.id === activeWidgetId ? 'syn-widget-active' : 'syn-widget';
    out += `<span class="${cls}">${esc(code.slice(w.start, w.end))}</span>`;
    cursor = w.end;
  }

  if (cursor < code.length) {
    out += esc(code.slice(cursor));
  }
  return out + '\n';
}
