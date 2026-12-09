import React from 'react';
import { LoopRange } from '../engine/audio';
import { SongTimeline } from '../engine/dsl';
import { I18N, Lang } from '../i18n';

export interface TimelineBarProps {
  lang: Lang;
  timeline: SongTimeline | null;
  playing: boolean;
  paused: boolean;
  loopRange: LoopRange | null;
  scrubBar1: number;
  totalScrubBars: number;
  onSeekSection: (startBar: number) => void;
  onToggleLoopSection: (startBar: number, endBar: number) => void;
  onClearLoop: () => void;
  onScrubBar: (bar1Based: number) => void;
}

export const TimelineBar: React.FC<TimelineBarProps> = ({
  lang,
  timeline,
  playing,
  paused,
  loopRange,
  scrubBar1,
  totalScrubBars,
  onSeekSection,
  onToggleLoopSection,
  onClearLoop,
  onScrubBar,
}) => {
  const t = I18N[lang];
  const activeInfo = timeline && timeline.slots.length > 0 ? timeline.atBar(scrubBar1) : null;

  return (
    <div className="shrink-0 flex flex-nowrap overflow-x-auto no-scrollbar lg:flex-wrap lg:overflow-visible items-center gap-2 px-2 lg:px-3 py-1 border-b border-[#193d25] bg-[#040906] text-[11px]">
      {timeline && timeline.slots.length > 0 && activeInfo && (
        <div className="flex items-center gap-1 shrink-0 lg:overflow-x-auto lg:max-w-full">
          <span className="text-[#4a6b55] font-bold mr-0.5 shrink-0">{t.songLabel}</span>
          {timeline.slots.map((slot, idx) => {
            const isCur = (playing || paused) && idx === activeInfo.slotIndex;
            const isLooped =
              loopRange !== null &&
              loopRange.startBar === slot.startBar &&
              loopRange.endBar === slot.endBar;
            return (
              <div
                key={`${slot.name}-${slot.startBar}`}
                className={`flex items-stretch border shrink-0 ${
                  isLooped
                    ? 'border-[#ffb454]'
                    : isCur
                    ? 'border-[#3dff7a]'
                    : 'border-[#1d452a]'
                }`}
              >
                <button
                  type="button"
                  onClick={() => onSeekSection(slot.startBar)}
                  title={t.jumpSectionTitle(slot.name, slot.startBar, slot.endBar)}
                  className={`px-1.5 py-0.5 lg:py-0 whitespace-nowrap cursor-pointer transition-colors ${
                    isCur
                      ? 'bg-[#3dff7a] text-black font-bold'
                      : 'text-[#8be9a8] bg-[#07110a] hover:text-[#ffb454]'
                  }`}
                >
                  {isCur
                    ? `► ${slot.name} (${activeInfo.localBar}/${slot.bars})`
                    : `${slot.name}:${slot.bars}`}
                </button>
                <button
                  type="button"
                  onClick={() => onToggleLoopSection(slot.startBar, slot.endBar)}
                  title={
                    isLooped
                      ? t.loopDisableTitle
                      : t.loopEnableTitle(slot.name, slot.startBar, slot.endBar)
                  }
                  className={`px-1.5 lg:px-1 py-0.5 lg:py-0 border-l text-[10px] cursor-pointer ${
                    isLooped
                      ? 'bg-[#ffb454] text-black border-[#ffb454] font-bold'
                      : 'bg-[#050d08] text-[#4a6b55] border-[#1d452a] hover:text-[#ffb454]'
                  }`}
                >
                  ↻
                </button>
              </div>
            );
          })}
          {loopRange && (
            <button
              type="button"
              onClick={onClearLoop}
              className="ml-1 px-1.5 py-0.5 lg:py-0 border border-[#ffb454] bg-[#241a06] text-[#ffb454] text-[10px] font-bold shrink-0 cursor-pointer hover:bg-[#ffb454] hover:text-black"
            >
              {t.loopBadge(loopRange.startBar, loopRange.endBar)}
            </button>
          )}
        </div>
      )}

      {/* Bar Scrub / Step slider */}
      <div className="lg:ml-auto flex items-center gap-1.5 shrink-0">
        <button
          type="button"
          onClick={() => onScrubBar(scrubBar1 <= 1 ? totalScrubBars : scrubBar1 - 1)}
          className="px-2 lg:px-1.5 py-0.5 lg:py-0 border border-[#1d452a] text-[#8be9a8] hover:border-[#3dff7a] cursor-pointer"
          title={t.prevBarTitle}
        >
          ◀
        </button>
        <input
          type="range"
          min={1}
          max={totalScrubBars}
          step={1}
          value={scrubBar1}
          onChange={(e) => onScrubBar(Number(e.target.value))}
          className="w-24 sm:w-40 accent-[#3dff7a] cursor-pointer h-2"
          title={t.scrubTitle(scrubBar1, totalScrubBars)}
        />
        <button
          type="button"
          onClick={() => onScrubBar(scrubBar1 >= totalScrubBars ? 1 : scrubBar1 + 1)}
          className="px-2 lg:px-1.5 py-0.5 lg:py-0 border border-[#1d452a] text-[#8be9a8] hover:border-[#3dff7a] cursor-pointer"
          title={t.nextBarTitle}
        >
          ▶
        </button>
        <span className="text-[#6fa883] text-[10px] font-mono min-w-[66px] text-right">
          {t.barWord} {String(scrubBar1).padStart(2, '0')}/{String(totalScrubBars).padStart(2, '0')}
        </span>
      </div>
    </div>
  );
};
