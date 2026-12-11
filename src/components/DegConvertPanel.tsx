import React, { useMemo } from 'react';
import type { InlineWidget } from '../engine/dsl';
import { degBodyToNotes, findDegSpans, degToMidi, midiToNoteName } from '../engine/noteConvert';
import { I18N, Lang } from '../i18n';

type DegConvWidget = Extract<InlineWidget, { type: 'degConv' }>;

/** Popup body for `deg("...")`: shows the notes the degrees stand for and converts, dropping `.scale()`. */
export const DegConvertPanel: React.FC<{
  widget: DegConvWidget;
  lang: Lang;
  onApply: (replacement: string) => void;
}> = ({ widget, lang, onApply }) => {
  const t = I18N[lang];
  const sc = widget.scale;
  const spans = useMemo(() => findDegSpans(widget.body), [widget.body]);

  if (!sc) {
    return <div className="text-[11px] text-[#ffb454]">{t.degConvNoScale}</div>;
  }
  if (spans.length === 0) {
    return <div className="text-[11px] text-[#6fa883]">{t.degConvNoDegrees}</div>;
  }

  const preview: React.ReactNode[] = [];
  let last = 0;
  spans.forEach((sp, i) => {
    if (sp.start > last) preview.push(<span key={`t${i}`}>{widget.body.slice(last, sp.start)}</span>);
    preview.push(
      <span key={`n${i}`} className="text-[#3dff7a]">
        {midiToNoteName(degToMidi(sp.deg, sc))}
        <sub className="text-[9px] text-[#4a8a63]">{sp.deg}</sub>
      </span>
    );
    last = sp.end;
  });
  if (last < widget.body.length) preview.push(<span key="tail">{widget.body.slice(last)}</span>);

  const apply = () => {
    const fn = widget.fnName === 'd' ? 'n' : 'note';
    onApply(`${fn}("${degBodyToNotes(widget.body, sc)}")${widget.between}`);
  };

  return (
    <div className="space-y-2 text-[11px]">
      <div>
        <div className="text-[10px] text-[#6fa883] mb-0.5">{t.noteConvPreview}</div>
        <div className="px-1.5 py-1 border border-[#163621] bg-[#030704] font-mono break-all leading-5">{preview}</div>
      </div>
      <div className="text-[10px] text-[#6fa883]">
        {t.degConvScale}: <span className="text-[#ffb454]">{sc.root.toUpperCase()} {sc.mode} o{sc.oct}</span>
      </div>
      <button
        type="button"
        onClick={apply}
        className="w-full py-1 border border-[#3dff7a] bg-[#3dff7a] text-black font-bold cursor-pointer hover:bg-[#8bffae]"
      >
        {t.degConvApply}
      </button>
    </div>
  );
};
