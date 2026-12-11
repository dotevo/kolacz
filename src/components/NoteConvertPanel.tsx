import React, { useMemo, useState } from 'react';
import type { InlineWidget } from '../engine/dsl';
import {
  ScaleChoice,
  autoOctave,
  convertBody,
  findNoteSpans,
  formatScaleLiteral,
  suggestScales,
} from '../engine/noteConvert';
import { ROOT_OPTIONS, SCALE_DEFS, normalizeRoot } from '../engine/scales';
import { I18N, Lang } from '../i18n';

type NoteConvWidget = Extract<InlineWidget, { type: 'noteConv' }>;

const ROOT_LABEL = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

const btn =
  'px-1.5 py-0.5 border border-[#1f5633] text-[#8be9a8] hover:bg-[#3dff7a] hover:text-black cursor-pointer disabled:opacity-40 disabled:cursor-default';

/** Popup body for `note("...")`: pick a scale (or let it be found) and convert the notes to degrees. */
export const NoteConvertPanel: React.FC<{
  widget: NoteConvWidget;
  lang: Lang;
  onApply: (replacement: string) => void;
}> = ({ widget, lang, onApply }) => {
  const t = I18N[lang];
  const midis = useMemo(() => findNoteSpans(widget.body).map((s) => s.midi), [widget.body]);
  const locked = widget.scaleLit !== null;
  const best = useMemo(() => suggestScales(midis, 6), [midis]);

  const [root, setRoot] = useState<string>(() =>
    widget.scaleLit ? normalizeRoot(widget.scaleLit.root) : best[0]?.root ?? 'a'
  );
  const [mode, setMode] = useState<string>(() => widget.scaleLit?.mode ?? best[0]?.mode ?? 'minor');
  const [octManual, setOctManual] = useState<number | null>(() => (widget.scaleLit ? widget.scaleLit.oct : null));
  const [showBest, setShowBest] = useState(false);

  const sc: ScaleChoice = {
    root,
    mode,
    oct: octManual ?? autoOctave(midis, root),
  };
  const conv = useMemo(() => convertBody(widget.body, sc), [widget.body, sc.root, sc.mode, sc.oct]);
  const rootIdx = ROOT_OPTIONS.indexOf(root as (typeof ROOT_OPTIONS)[number]);

  // Preview: the notes with their degrees; notes outside the scale are red.
  const preview: React.ReactNode[] = [];
  let last = 0;
  conv.tokens.forEach((tk, i) => {
    if (tk.span.start > last) preview.push(<span key={`t${i}`}>{widget.body.slice(last, tk.span.start)}</span>);
    preview.push(
      <span
        key={`n${i}`}
        title={`${tk.span.name}${tk.exact ? '' : ' ✗'}`}
        className={tk.exact ? 'text-[#3dff7a]' : 'text-[#ff5555] underline decoration-wavy font-bold'}
      >
        {tk.deg}
        <sub className={`text-[9px] ${tk.exact ? 'text-[#4a8a63]' : 'text-[#ff8a8a]'}`}>{tk.span.name}</sub>
      </span>
    );
    last = tk.span.end;
  });
  if (last < widget.body.length) preview.push(<span key="tail">{widget.body.slice(last)}</span>);

  const apply = () => {
    const body = `deg("${conv.body}")`;
    onApply(locked || widget.otherScale ? body : body + formatScaleLiteral(sc));
  };

  const pick = (s: ScaleChoice) => {
    setRoot(s.root);
    setMode(s.mode);
    setOctManual(null);
  };

  if (midis.length === 0) {
    return <div className="text-[11px] text-[#6fa883]">{t.noteConvNoNotes}</div>;
  }

  return (
    <div className="space-y-2">
      <div className="p-1.5 border border-[#153320] bg-[#020503] text-[12px] leading-5 break-words">
        <div className="text-[10px] text-[#6fa883] mb-0.5">{t.noteConvPreview}</div>
        {preview}
      </div>

      <div className="flex items-center justify-between text-[11px]">
        <span className={conv.misses ? 'text-[#ff5555] font-bold' : 'text-[#3dff7a]'}>
          {conv.misses ? `✗ ${t.noteConvMiss(conv.misses)}` : `✓ ${t.noteConvAllFit}`}
        </span>
        <button
          type="button"
          disabled={locked}
          onClick={() => {
            if (best[0]) pick(best[0]);
            setShowBest(true);
          }}
          className={btn}
        >
          ✦ {t.noteConvAuto}
        </button>
      </div>

      {locked && <div className="text-[10px] text-[#ffb454]">{t.noteConvLocked}</div>}
      {!locked && widget.otherScale && <div className="text-[10px] text-[#ffb454]">{t.noteConvOther}</div>}

      {showBest && !locked && (
        <div>
          <div className="text-[10px] text-[#6fa883] mb-0.5">{t.noteConvBest}</div>
          <div className="flex flex-wrap gap-1">
            {best.map((b) => {
              const active = b.root === root && b.mode === mode;
              return (
                <button
                  key={`${b.root}-${b.mode}`}
                  type="button"
                  onClick={() => pick(b)}
                  className={`px-1.5 py-0.5 border text-[11px] cursor-pointer ${
                    active
                      ? 'bg-[#3dff7a] text-black border-[#3dff7a] font-bold'
                      : 'border-[#1f5633] text-[#8be9a8] hover:border-[#3dff7a]'
                  }`}
                >
                  {b.label}
                  {b.misses > 0 ? ` ✗${b.misses}` : ' ✓'}
                </button>
              );
            })}
          </div>
        </div>
      )}

      <div className={locked ? 'opacity-50 pointer-events-none space-y-2' : 'space-y-2'}>
        <div>
          <div className="text-[10px] text-[#6fa883] mb-0.5">{t.noteConvRoot}</div>
          <div className="grid grid-cols-12 gap-px">
            {ROOT_OPTIONS.map((r, i) => (
              <button
                key={r}
                type="button"
                onClick={() => {
                  setRoot(r);
                  setOctManual(null);
                }}
                className={`py-0.5 text-[10px] border cursor-pointer ${
                  i === rootIdx
                    ? 'bg-[#3dff7a] text-black border-[#3dff7a] font-bold'
                    : 'border-[#1f5633] text-[#8be9a8] hover:border-[#3dff7a]'
                }`}
              >
                {ROOT_LABEL[i]}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-2">
          <select
            value={mode}
            onChange={(e) => setMode(e.target.value)}
            aria-label={t.noteConvScale}
            className="flex-1 min-w-0 bg-black border border-[#1f5633] text-[#8be9a8] px-1 py-0.5 text-[11px]"
          >
            {SCALE_DEFS.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
          <div className="flex items-center gap-1 text-[11px]">
            <span className="text-[#6fa883]">{t.noteConvOct}</span>
            <button type="button" className={btn} onClick={() => setOctManual(Math.max(-1, sc.oct - 1))}>
              ◀
            </button>
            <span className="w-4 text-center text-[#ffb454] font-bold">{sc.oct}</span>
            <button type="button" className={btn} onClick={() => setOctManual(Math.min(8, sc.oct + 1))}>
              ▶
            </button>
          </div>
        </div>
      </div>

      {conv.misses > 0 && <div className="text-[10px] text-[#ff8a8a]">{t.noteConvSnap}</div>}

      <button
        type="button"
        onClick={apply}
        className="w-full py-1 border border-[#3dff7a] bg-[#3dff7a] text-black font-bold cursor-pointer hover:bg-[#8bffae]"
      >
        {t.noteConvApply}
      </button>
    </div>
  );
};
