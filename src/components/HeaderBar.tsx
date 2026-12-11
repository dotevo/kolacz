import React from 'react';
import { LoopRange } from '../engine/audio';
import { PresetIndexEntry, getPresetLabel } from '../engine/presets';
import { I18N, LANG_OPTIONS, Lang } from '../i18n';

export interface HeaderBarProps {
  lang: Lang;
  playing: boolean;
  paused: boolean;
  presetId: string;
  presetList: PresetIndexEntry[];
  isDirtyPreset: boolean;
  exportingWav: boolean;
  recording: boolean;
  recSec: number;
  loopRange: LoopRange | null;
  jamOpen: boolean;
  bufSec: number;
  autoPopup: boolean;
  showPerf: boolean;
  masterVol: number;
  currentBpm: number;
  meter: [number, number];
  songLoopBars: number | null;
  statusText: string;
  fileInputRef: React.RefObject<HTMLInputElement | null>;
  meterFillRef: React.RefObject<HTMLDivElement | null>;
  clipLedRef: React.RefObject<HTMLSpanElement | null>;
  scopeRef: React.RefObject<HTMLCanvasElement | null>;
  statRef: React.RefObject<HTMLSpanElement | null>;
  onRun: () => void;
  onPauseToggle: () => void;
  onStop: () => void;
  onPresetChange: (nextId: string) => void;
  onResetPreset: () => void;
  onAddTrack: () => void;
  onOpenTxt: (e: React.ChangeEvent<HTMLInputElement>) => void;
  onSaveTxt: () => void;
  onShare: () => void;
  onExportWav: () => void;
  onToggleRecord: () => void;
  onToggleJam: () => void;
  onBufSecChange: (nextSec: number) => void;
  onToggleAutoPopup: () => void;
  onLangChange: (nextLang: Lang) => void;
  onTogglePerf: () => void;
  onShowHelp: () => void;
  onMasterVolChange: (nextVol: number) => void;
}

export const HeaderBar: React.FC<HeaderBarProps> = ({
  lang,
  playing,
  paused,
  presetId,
  presetList,
  isDirtyPreset,
  exportingWav,
  recording,
  recSec,
  loopRange,
  jamOpen,
  bufSec,
  autoPopup,
  showPerf,
  masterVol,
  currentBpm,
  meter,
  songLoopBars,
  statusText,
  fileInputRef,
  meterFillRef,
  clipLedRef,
  scopeRef,
  statRef,
  onRun,
  onPauseToggle,
  onStop,
  onPresetChange,
  onResetPreset,
  onAddTrack,
  onOpenTxt,
  onSaveTxt,
  onShare,
  onExportWav,
  onToggleRecord,
  onToggleJam,
  onBufSecChange,
  onToggleAutoPopup,
  onLangChange,
  onTogglePerf,
  onShowHelp,
  onMasterVolChange,
}) => {
  const t = I18N[lang];

  return (
    <header className="shrink-0 flex flex-nowrap overflow-x-auto no-scrollbar lg:flex-wrap lg:overflow-visible items-center gap-1 lg:gap-1.5 px-2 lg:px-3 py-1 lg:py-1.5 border-b border-[#193d25] bg-[#060d08] text-[11px] lg:text-[12px]">
      <span className="text-[#3dff7a] font-bold whitespace-nowrap shrink-0 mr-0.5 lg:mr-1">
        <span className="hidden lg:inline">kolacz@live:~$</span>
        <span className="lg:hidden">kolacz:~$</span>
      </span>

      <button
        type="button"
        onClick={onRun}
        className={`px-2 py-1 lg:py-0.5 border font-bold whitespace-nowrap shrink-0 cursor-pointer ${
          playing
            ? 'bg-[#3dff7a] text-black border-[#3dff7a]'
            : 'bg-[#0a1f12] text-[#3dff7a] border-[#2b6e44] hover:bg-[#3dff7a] hover:text-black'
        }`}
      >
        <span className="lg:hidden">{t.runShort}</span>
        <span className="hidden lg:inline">{t.runLabel}</span>
      </button>

      <button
        type="button"
        onClick={onPauseToggle}
        disabled={!playing && !paused}
        className={`px-2 py-1 lg:py-0.5 border whitespace-nowrap shrink-0 ${
          paused
            ? 'bg-[#ffb454] text-black border-[#ffb454] font-bold cursor-pointer'
            : playing
            ? 'border-[#2b6e44] text-[#ffb454] hover:bg-[#ffb454] hover:text-black cursor-pointer'
            : 'border-[#162d1e] text-[#355741] cursor-not-allowed'
        }`}
        title={t.pauseTitle}
      >
        {paused ? t.resumeLabel : t.pauseLabel}
      </button>

      <button
        type="button"
        onClick={onStop}
        className="px-2 py-1 lg:py-0.5 border border-[#2b6e44] text-[#8be9a8] hover:bg-[#ff5555] hover:text-black hover:border-[#ff5555] whitespace-nowrap shrink-0 cursor-pointer"
      >
        {t.stopLabel}
      </button>

      <div className="flex items-center gap-1 whitespace-nowrap shrink-0">
        <span className="text-[#4a6b55] hidden sm:inline">{t.presetLabel}</span>
        <select
          value={presetId}
          onChange={(e) => onPresetChange(e.target.value)}
          className="bg-black text-[#ffb454] border border-[#255c38] px-1.5 lg:px-2 py-1 lg:py-0.5 max-w-[155px] sm:max-w-none outline-none focus:border-[#3dff7a] cursor-pointer"
        >
          {(['tutorial', 'samples', 'demos', 'songs'] as const).map((grp) => {
            const items = presetList.filter((p) => p.group === grp);
            if (items.length === 0) return null;
            return (
              <optgroup key={grp} label={t.presetGroups[grp]} className="bg-[#07110b] text-[#3dff7a]">
                {items.map((p) => (
                  <option key={p.id} value={p.id} className="bg-black text-[#ffb454]">
                    {getPresetLabel(p, lang)}
                  </option>
                ))}
              </optgroup>
            );
          })}
          {presetList
            .filter((p) => !p.group)
            .map((p) => (
              <option key={p.id} value={p.id}>
                {getPresetLabel(p, lang)}
              </option>
            ))}
        </select>
        {isDirtyPreset && (
          <button
            type="button"
            onClick={onResetPreset}
            className="px-1.5 py-1 lg:py-0.5 border border-[#ffb454] text-[#ffb454] bg-[#1a1204] hover:bg-[#ffb454] hover:text-black text-[11px] font-bold cursor-pointer"
            title={t.resetTitle}
          >
            {t.resetLabel}
          </button>
        )}
      </div>

      <button
        type="button"
        onClick={onAddTrack}
        className="px-2 py-1 lg:py-0.5 border border-[#255c38] text-[#8be9fd] hover:bg-[#8be9fd] hover:text-black whitespace-nowrap shrink-0 cursor-pointer"
      >
        {t.addTrackLabel}
      </button>

      <input
        ref={fileInputRef}
        type="file"
        accept=".txt,.js"
        onChange={onOpenTxt}
        className="hidden"
      />
      <button
        type="button"
        onClick={() => fileInputRef.current?.click()}
        className="px-2 py-1 lg:py-0.5 border border-[#255c38] text-[#8be9a8] hover:bg-[#3dff7a] hover:text-black whitespace-nowrap shrink-0 cursor-pointer"
        title={t.openTxtTitle}
      >
        {t.openTxtLabel}
      </button>
      <button
        type="button"
        onClick={onSaveTxt}
        className="px-2 py-1 lg:py-0.5 border border-[#255c38] text-[#8be9a8] hover:bg-[#3dff7a] hover:text-black whitespace-nowrap shrink-0 cursor-pointer"
        title={t.saveTxtTitle}
      >
        {t.saveTxtLabel}
      </button>
      <button
        type="button"
        onClick={onShare}
        className="px-2 py-1 lg:py-0.5 border border-[#255c38] text-[#8be9a8] hover:bg-[#3dff7a] hover:text-black whitespace-nowrap shrink-0 cursor-pointer"
        title={t.shareTitle}
      >
        {t.shareLabel}
      </button>

      <button
        type="button"
        onClick={onExportWav}
        disabled={exportingWav}
        className={`px-2 py-1 lg:py-0.5 border whitespace-nowrap shrink-0 cursor-pointer ${
          exportingWav
            ? 'border-[#ffb454] bg-[#241a06] text-[#ffb454] animate-pulse'
            : 'border-[#255c38] text-[#8be9fd] hover:bg-[#8be9fd] hover:text-black'
        }`}
        title={loopRange ? t.wavTitleLoop(loopRange.startBar, loopRange.endBar) : t.wavTitleSong}
      >
        {exportingWav ? t.wavBusyLabel : t.wavLabel}
      </button>

      <button
        type="button"
        onClick={onToggleRecord}
        className={`px-2 py-1 lg:py-0.5 border whitespace-nowrap shrink-0 cursor-pointer ${
          recording
            ? 'border-[#ff5555] bg-[#3a0909] text-[#ff7777] font-bold animate-pulse'
            : 'border-[#255c38] text-[#ff7777] hover:bg-[#ff5555] hover:text-black'
        }`}
        title={recording ? t.recTitleStop : t.recTitleStart}
      >
        {recording ? t.recStopLabel(recSec) : t.recLabel}
      </button>

      <button
        type="button"
        onClick={onToggleJam}
        className={`px-2 py-1 lg:py-0.5 border text-[11px] whitespace-nowrap shrink-0 cursor-pointer ${
          jamOpen
            ? 'bg-[#8be9fd] text-black border-[#8be9fd] font-bold'
            : 'border-[#255c38] text-[#8be9fd] hover:border-[#8be9fd]'
        }`}
        title={t.jamTitle}
      >
        {t.jamLabel}
      </button>

      <div
        className="flex items-center gap-1 whitespace-nowrap shrink-0"
        title={t.bufTitle}
      >
        <span className="text-[#4a6b55] text-[11px]">{t.bufLabel}</span>
        <select
          value={bufSec}
          onChange={(e) => onBufSecChange(Number(e.target.value))}
          className="bg-black text-[#8be9fd] border border-[#255c38] px-1 py-1 lg:py-0.5 outline-none focus:border-[#3dff7a] cursor-pointer text-[11px]"
        >
          {[0.25, 0.5, 1, 2, 3, 5, 8, 10].map((sec) => (
            <option key={sec} value={sec}>
              {sec}s
            </option>
          ))}
        </select>
      </div>

      <button
        type="button"
        onClick={onToggleAutoPopup}
        className={`px-2 py-1 lg:py-0.5 border text-[11px] whitespace-nowrap shrink-0 cursor-pointer ${
          autoPopup
            ? 'border-[#255c38] text-[#3dff7a] bg-[#08170d]'
            : 'border-[#1d3324] text-[#4a6b55]'
        }`}
        title={t.popupTitle}
      >
        [POPUP:{autoPopup ? 'AUTO' : 'F2'}]
      </button>

      <select
        value={lang}
        onChange={(e) => onLangChange(e.target.value as Lang)}
        aria-label={t.langTitle}
        title={t.langTitle}
        className="bg-black text-[#8be9fd] border border-[#255c38] px-1.5 py-1 lg:py-0.5 text-[11px] font-bold outline-none focus:border-[#3dff7a] cursor-pointer shrink-0"
      >
        {LANG_OPTIONS.map((opt) => (
          <option key={opt.id} value={opt.id} className="bg-black text-[#8be9fd]">
            {opt.label}
          </option>
        ))}
      </select>

      <button
        type="button"
        onClick={onTogglePerf}
        className={`px-2 py-1 lg:py-0.5 border text-[11px] whitespace-nowrap shrink-0 cursor-pointer ${
          showPerf
            ? 'border-[#3dff7a] bg-[#3dff7a] text-black font-bold'
            : 'border-[#255c38] text-[#8be9a8] hover:border-[#3dff7a]'
        }`}
        title={t.perfTitle}
      >
        {t.perfLabel}
      </button>

      <button
        type="button"
        onClick={onShowHelp}
        className="px-2 py-1 lg:py-0.5 border border-[#255c38] text-[#ffb454] hover:bg-[#ffb454] hover:text-black whitespace-nowrap shrink-0 cursor-pointer"
      >
        {t.helpLabel}
      </button>

      <div className="lg:ml-auto flex items-center gap-2 shrink-0">
        {/* Master Volume + Peak/Clip Meter */}
        <div
          className="flex items-center gap-1.5 border border-[#193d25] bg-[#030704] px-2 py-1 lg:py-0.5"
          title={`Master Volume: ${Math.round(masterVol * 100)}%`}
        >
          <span className="text-[#4a6b55] text-[10px]">{t.volLabel}</span>
          <input
            type="range"
            min={0}
            max={1.5}
            step={0.02}
            value={masterVol}
            onChange={(e) => onMasterVolChange(Number(e.target.value))}
            className="w-16 accent-[#3dff7a] cursor-pointer h-2"
          />
          <div className="w-12 sm:w-14 h-2 bg-[#08140c] border border-[#193d25] overflow-hidden">
            <div
              ref={meterFillRef}
              className="h-full"
              style={{ width: '0%', backgroundColor: '#3dff7a' }}
            />
          </div>
          <span
            ref={clipLedRef}
            className="px-1 text-[9px] font-bold border border-[#193d25] bg-[#08120c] text-[#355741]"
          >
            {t.clipLabel}
          </span>
        </div>

        <span className="text-[#6fa883] text-[11px] whitespace-nowrap">
          {t.bpmLabel} <b className="text-[#ffb454]">{currentBpm}</b>
          {(meter[0] !== 4 || meter[1] !== 4) && (
            <span className="text-[#8be9fd] ml-1">· {meter[0]}/{meter[1]}</span>
          )}
          {songLoopBars ? (
            <span className="text-[#4a6b55] ml-1">· {songLoopBars}b</span>
          ) : null}
        </span>
        <canvas
          ref={scopeRef}
          width={136}
          height={26}
          className="hidden sm:block border border-[#193d25] bg-[#020403]"
        />
        <span
          ref={statRef}
          className="text-[#ffb454] font-bold text-[11px] min-w-[110px] lg:min-w-[155px] text-right whitespace-nowrap"
        >
          {statusText}
        </span>
      </div>
    </header>
  );
};
