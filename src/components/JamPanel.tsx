import React from 'react';
import { Track } from '../engine/dsl';
import { I18N, Lang } from '../i18n';

export interface JamNoteButton {
  midi: number;
  label: string;
  isSharp: boolean;
}

export interface JamPanelProps {
  lang: Lang;
  tracks: Track[];
  jamTrack: Track | null;
  jamOct: number;
  scrubBar1: number;
  jamNotes: JamNoteButton[];
  jamActiveMidis: Set<number>;
  midiStatus: string;
  jamHistory: string[];
  onTrackChange: (name: string) => void;
  onOctChange: (updater: (prev: number) => number) => void;
  onTriggerMidi: (midi: number) => void;
  onCopyRiff: () => void;
  onClearHistory: () => void;
}

export const JamPanel: React.FC<JamPanelProps> = ({
  lang,
  tracks,
  jamTrack,
  jamOct,
  scrubBar1,
  jamNotes,
  jamActiveMidis,
  midiStatus,
  jamHistory,
  onTrackChange,
  onOctChange,
  onTriggerMidi,
  onCopyRiff,
  onClearHistory,
}) => {
  const t = I18N[lang];

  return (
    <div className="shrink-0 flex flex-wrap items-center gap-2 px-2 lg:px-3 py-1.5 border-b border-[#193d25] bg-[#04100b] text-[11px]">
      <span className="text-[#8be9fd] font-bold">{t.jamHeader}</span>

      <label className="flex items-center gap-1 text-[#6fa883]">
        <span>{t.jamTrackLabel}</span>
        <select
          value={jamTrack?.name ?? ''}
          onChange={(e) => onTrackChange(e.target.value)}
          className="bg-black text-[#3dff7a] border border-[#255c38] px-1.5 py-0.5 text-[11px] outline-none"
        >
          {tracks.map((tr) => (
            <option key={tr.block} value={tr.name}>
              ${tr.name} ({tr.kind === 'drum' ? 'drums' : tr.resolveAtBar(scrubBar1 - 1).inst})
            </option>
          ))}
        </select>
      </label>

      <div className="flex items-center gap-1">
        <span className="text-[#6fa883]">{t.jamOctLabel}</span>
        <button
          type="button"
          onClick={() => onOctChange((o) => Math.max(1, o - 1))}
          className="px-1.5 lg:px-1 border border-[#255c38] text-[#8be9a8] hover:border-[#3dff7a] cursor-pointer"
        >
          -
        </button>
        <span className="text-[#ffb454] font-bold w-4 text-center">{jamOct}</span>
        <button
          type="button"
          onClick={() => onOctChange((o) => Math.min(6, o + 1))}
          className="px-1.5 lg:px-1 border border-[#255c38] text-[#8be9a8] hover:border-[#3dff7a] cursor-pointer"
        >
          +
        </button>
      </div>

      {/* 2-octave clickable / touch keyboard */}
      <div className="flex items-center gap-0.5 overflow-x-auto no-scrollbar max-w-full py-0.5">
        {jamNotes.map((n) => {
          const active = jamActiveMidis.has(n.midi);
          return (
            <button
              key={n.midi}
              type="button"
              onPointerDown={(e) => {
                e.preventDefault();
                onTriggerMidi(n.midi);
              }}
              className={`px-1.5 lg:px-1 py-1.5 lg:py-0.5 border text-[10px] leading-tight cursor-pointer select-none shrink-0 ${
                active
                  ? 'bg-[#3dff7a] text-black border-[#3dff7a] font-bold'
                  : n.isSharp
                  ? 'bg-[#020503] text-[#ffb454] border-[#193d25] hover:border-[#ffb454]'
                  : 'bg-[#09180e] text-[#c5d6c9] border-[#255c38] hover:border-[#3dff7a]'
              }`}
            >
              {n.label}
            </button>
          );
        })}
      </div>

      <div className="lg:ml-auto flex items-center gap-2 shrink-0">
        <span className="text-[#4a6b55] text-[10px] hidden sm:inline">
          {midiStatus} · {t.jamHint}
        </span>
        {jamHistory.length > 0 && (
          <>
            <code className="px-1.5 py-0.5 bg-black border border-[#193d25] text-[#8be9fd] text-[10px] max-w-[160px] truncate">
              {jamHistory.join(' ')}
            </code>
            <button
              type="button"
              onClick={onCopyRiff}
              className="px-1.5 py-0.5 lg:py-0 border border-[#255c38] text-[#3dff7a] hover:bg-[#3dff7a] hover:text-black text-[10px] cursor-pointer"
            >
              {t.jamCopyLabel}
            </button>
            <button
              type="button"
              onClick={onClearHistory}
              className="px-1.5 lg:px-1 py-0.5 lg:py-0 border border-[#255c38] text-[#4a6b55] hover:text-[#ff5555] text-[10px] cursor-pointer"
            >
              ✕
            </button>
          </>
        )}
      </div>
    </div>
  );
};
