// What the DJ overlay does to a code widget (slider, numeric method, choice) — shown as `code→DJ` in its badge.
import type { InlineWidget } from './dslWidgets';
import { DJ_METHOD_ALIAS, DjConsole } from './djConsole';

const STR_TYPES: Record<string, string> = {
  inst: 'inst',
  amp: 'amp',
  cab: 'cab',
  pickup: 'pickup',
  chord: 'chord',
  arp: 'arp',
  fnArp: 'arp',
};

export function fmtDjNum(v: number): string {
  const a = Math.abs(v);
  const s = a >= 100 ? v.toFixed(0) : a >= 10 ? v.toFixed(1) : v.toFixed(2);
  return s.replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');
}

/** The DJ's current value for this widget as text, or null when the DJ has not touched it. */
export function djWidgetValue(dj: DjConsole, track: string | undefined, w: InlineWidget, c: number): string | null {
  if (w.type === 'bpm') {
    const b = dj.bpmAt(c);
    return b === undefined ? null : String(Math.round(b));
  }
  if (!track) return null;
  let key: string | null = null;
  if (w.type === 'slider') key = w.label.replace(/^\./, '').replace(/^_/, '');
  else if (w.type === 'numMethod') key = w.method;
  if (key) {
    key = DJ_METHOD_ALIAS[key] ?? key;
    const n = dj.numAt(track, key, c);
    return n === undefined ? null : fmtDjNum(n);
  }
  const sk = STR_TYPES[w.type];
  if (sk) {
    const v = dj.stepAt(track, sk, c);
    return typeof v === 'string' ? v : null;
  }
  return null;
}
