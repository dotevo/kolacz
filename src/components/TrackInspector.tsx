import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  CodeSection,
  ResolvedTrackState,
  Track,
  TrackControlItem,
  formatNumberForRange,
  scanTrackControls,
} from '../engine/dsl';
import { I18N, Lang } from '../i18n';
import { DjConsole, DjOverlay, DJ_METHOD_ALIAS, djOverlay } from '../engine/djConsole';

export type TrackControlAction =
  | { kind: 'setRatio'; ratio: number }
  | { kind: 'step'; dir: number; fine?: boolean }
  | { kind: 'choiceStep'; dir: number }
  | { kind: 'toggleHide' };

interface TrackInspectorProps {
  dj?: DjConsole;
  sections: CodeSection[];
  tracks: Track[];
  keyShift: number;
  currentBarIndex: number;
  soloTracks: Set<string>;
  lang: Lang;
  onToggleMute: (secIndex: number) => void;
  onToggleSolo: (trackName: string) => void;
  onClearSolo: () => void;
  onJumpToLine: (offset: number) => void;
  onUpdateControl: (
    secIndex: number,
    method: string,
    occIndex: number,
    action: TrackControlAction
  ) => void;
}

function asciiBar(ratio: number, width = 10): string {
  const clamped = Math.max(0, Math.min(1, ratio));
  const filled = Math.round(clamped * width);
  return '█'.repeat(filled) + '░'.repeat(Math.max(0, width - filled));
}

interface TrackCardProps {
  secIndex: number;
  secStartOffset: number;
  secErr: string | null;
  tr: Track;
  resolved: ResolvedTrackState;
  active: boolean;
  gatedOff: boolean;
  inst: string;
  amp: string;
  cab: string;
  pickup: string;
  voice: string;
  voiceUnison: number;
  chord: string | null;
  arp: string | null;
  oct: number;
  sectionName: string;
  scLabel: string;
  fxMask: number;
  muted: boolean;
  djo: DjOverlay | null;
  keyShift: number;
  isSolo: boolean;
  soloActive: boolean;
  showHidden: boolean;
  allControls: TrackControlItem[];
  lang: Lang;
  onToggleMute: (secIndex: number) => void;
  onToggleSolo: (trackName: string) => void;
  onJumpToLine: (offset: number) => void;
  onToggleHidden: (secIndex: number) => void;
  onApplySlider: (secIndex: number, ctrl: TrackControlItem, clientX: number, el: HTMLDivElement) => void;
  onStepControl: (secIndex: number, ctrl: TrackControlItem, dir: number, fine?: boolean) => void;
  onToggleHideControl: (secIndex: number, ctrl: TrackControlItem) => void;
}

/** Re-reads the DJ overlay ~8x/s while it is doing anything; objects stay identical while nothing changes. */
function useDjOverlays(dj: DjConsole | undefined, tracks: Track[]): Map<string, DjOverlay> {
  const [, bump] = useState(0);
  const cache = useRef(new Map<string, DjOverlay>());
  const out = new Map<string, DjOverlay>();
  if (dj) {
    for (const tr of tracks) {
      const o = djOverlay(dj, tr.name, dj.clock.cyc);
      if (!o) continue;
      const prev = cache.current.get(tr.name);
      out.set(tr.name, prev && prev.sig === o.sig ? prev : o);
    }
  }
  cache.current = out;
  const active = !!dj && (out.size > 0 || dj.pendingCount() > 0);
  useEffect(() => {
    if (!dj) return;
    const id = setInterval(() => {
      const any = dj.pendingCount() > 0 || tracks.some((tr) => djOverlay(dj, tr.name, dj.clock.cyc) !== null);
      if (any || active) bump((n) => n + 1);
    }, 120);
    return () => clearInterval(id);
  }, [dj, tracks, active]);
  return out;
}

const TrackCard = React.memo<TrackCardProps>(
  ({
    secIndex,
    secStartOffset,
    secErr,
    tr,
    resolved,
    gatedOff,
    inst,
    amp,
    cab,
    pickup,
    voice,
    voiceUnison,
    chord,
    arp,
    oct,
    sectionName,
    scLabel,
    djo,
    keyShift,
    isSolo,
    soloActive,
    showHidden,
    allControls,
    lang,
    onToggleMute,
    onToggleSolo,
    onJumpToLine,
    onToggleHidden,
    onApplySlider,
    onStepControl,
    onToggleHideControl,
  }) => {
    const t = I18N[lang];
    const degs = tr.kind === 'note' ? resolved.sc.degrees(oct, keyShift) : [];
    const visibleControls = allControls.filter((c) => !c.hidden);
    const hiddenControls = allControls.filter((c) => c.hidden);
    const baseControls = showHidden
      ? [...visibleControls, ...hiddenControls]
      : visibleControls;
    const djKeys = new Set<string>();
    const controlsToRender = djo
      ? baseControls.map((c) => {
          if (c.isDynamic) return c;
          const key = DJ_METHOD_ALIAS[c.method] ?? c.method;
          if (c.kind === 'number' && djo.nums[key] !== undefined) {
            djKeys.add(`${c.method}:${c.occIndex}`);
            return { ...c, val: djo.nums[key] };
          }
          if (c.kind === 'choice' && djo.steps[key] !== undefined) {
            djKeys.add(`${c.method}:${c.occIndex}`);
            return { ...c, strVal: djo.steps[key] };
          }
          return c;
        })
      : baseControls;
    const soloDimmed = soloActive && !isSolo;
    const needsScale = tr.needsScale();

    return (
      <div
        className={`border p-2 space-y-1.5 ${
          tr.muted || soloDimmed || djo?.silenced
            ? 'border-[#18291e] bg-[#040805] opacity-55'
            : isSolo
            ? 'border-[#ffb454] bg-[#0b0a04]'
            : needsScale
            ? 'border-[#4a3818] bg-[#090704] opacity-75'
            : gatedOff
            ? 'border-[#193322] bg-[#050a07] opacity-75'
            : 'border-[#1d452a] bg-[#060c08]'
        }`}
      >
        {/* Track header */}
        <div className="flex items-center justify-between gap-2 text-[11px]">
          <div className="flex items-center gap-1.5 min-w-0">
            <button
              type="button"
              onClick={() => onToggleMute(secIndex)}
              className={`px-1.5 py-0.5 lg:py-0 border text-[10px] cursor-pointer shrink-0 ${
                tr.muted
                  ? 'border-[#6b2020] text-[#ff5555] bg-[#1d0909]'
                  : 'border-[#255c38] text-[#3dff7a] hover:bg-[#3dff7a] hover:text-black'
              }`}
              title={tr.muted ? t.unmuteTitle : t.muteTitle}
            >
              {tr.muted ? t.muteLabel : t.onLabel}
            </button>
            {djo && (djo.muted || djo.silenced) && (
              <span
                className="px-1 border border-[#7a3a8a] bg-[#1a0a20] text-[#e08cff] text-[9px] font-bold shrink-0"
                title="DJ"
              >
                DJ {djo.muted ? '✕' : '·S'}
              </span>
            )}
            <button
              type="button"
              onClick={() => onToggleSolo(tr.name)}
              className={`px-2 lg:px-1.5 py-0.5 lg:py-0 border text-[10px] cursor-pointer shrink-0 font-bold ${
                isSolo || djo?.solo
                  ? 'border-[#ffb454] bg-[#ffb454] text-black'
                  : 'border-[#255c38] text-[#8b9d90] hover:border-[#ffb454] hover:text-[#ffb454]'
              }`}
              title={isSolo ? t.soloOnTitle : t.soloOffTitle}
            >
              S
            </button>
            <button
              type="button"
              onClick={() => onJumpToLine(secStartOffset)}
              className="text-[#3dff7a] font-bold hover:underline truncate cursor-pointer"
              title={t.jumpLineTitle}
            >
              ${tr.name}
            </button>
            <span className="text-[#8be9fd] text-[10px] truncate">
              {tr.kind === 'drum'
                ? 'drums'
                : inst === 'guitar' || inst === 'trem'
                ? `${inst}·${amp}/${cab}·${pickup}`
                : inst === 'vocal'
                ? `${inst}·${voice}${voiceUnison > 2 ? `·x${voiceUnison}` : ''}`
                : inst}
              {chord ? `·${chord}` : ''}
              {oct ? `·oct${oct > 0 ? '+' : ''}${oct}` : ''}
              {resolved.p.screamer ? `·TS` : ''}
              {resolved.p.chorus ? `·CHR` : ''}
              {resolved.p.wah ? `·WAH` : ''}
              {resolved.p.phaser ? `·PHS` : ''}
              {resolved.p.flanger ? `·FLG` : ''}
              {resolved.p.tremolo ? `·TRM` : ''}
            </span>
            {sectionName && sectionName !== 'main' && (
              <span className="px-1 border border-[#4a3818] bg-[#1a1306] text-[#ffb454] text-[9px] shrink-0">
                {sectionName}
              </span>
            )}
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {hiddenControls.length > 0 && (
              <button
                type="button"
                onClick={() => onToggleHidden(secIndex)}
                className={`px-1.5 lg:px-1 py-0.5 lg:py-0 border text-[9px] cursor-pointer ${
                  showHidden
                    ? 'border-[#ffb454] text-[#ffb454]'
                    : 'border-[#1d3b27] text-[#5e856b] hover:text-[#ffb454] hover:border-[#ffb454]'
                }`}
                title={
                  showHidden
                    ? t.hideHiddenTitle
                    : t.showHiddenTitle(hiddenControls.length)
                }
              >
                {showHidden ? `[−${hiddenControls.length} ._]` : `[+${hiddenControls.length} ._ ]`}
              </button>
            )}
            <span
              data-now-block={tr.block}
              className="text-[#ffb454] text-[10px] tabular-nums"
            >
              {tr.muted ? t.mutedWord : djo?.silenced ? 'DJ' : needsScale ? '+ .scale()' : gatedOff ? t.restWord : '·'}
            </span>
          </div>
        </div>

        {secErr && (
          <div className="text-[10px] text-[#ff5555] bg-[#1d0909] px-1.5 py-0.5 border border-[#6b2020]">
            ⚠ {secErr}
          </div>
        )}

        {needsScale && (
          <div className="text-[10px] text-[#ffb454] bg-[#1a1306] px-1.5 py-0.5 border border-[#4a3818]">
            ⚠ deg → + .scale(&quot;A&quot;, &quot;minor&quot;)
          </div>
        )}

        {/* Piano Roll Canvas (with note pitch labels) */}
        <canvas
          data-roll-block={tr.block}
          className="w-full h-[56px] bg-black border border-[#122e1c] block"
        />

        {/* Guitar Fretboard Canvas (for guitar / tremolo tracks) */}
        {tr.usesGuitar() && (
          <canvas
            data-fret-block={tr.block}
            className={
              inst === 'guitar' || inst === 'trem'
                ? 'w-full h-[96px] bg-[#030604] border border-[#122e1c] block'
                : 'hidden'
            }
          />
        )}

        {/* Code-driven inline parameters & rig controls */}
        {controlsToRender.length > 0 && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-1 pt-0.5">
            {controlsToRender.map((ctrl) => {
              const stableKey = `${ctrl.method}:${ctrl.occIndex}`;
              const dynKey = `${tr.block}:${ctrl.method}`;

              if (ctrl.kind === 'choice' && ctrl.isDynamic) {
                const liveChoice =
                  ctrl.method === 'amp'
                    ? amp
                    : ctrl.method === 'cab'
                    ? cab
                    : ctrl.method === 'pickup'
                    ? pickup
                    : ctrl.method === 'chord'
                    ? chord ?? 'off'
                    : ctrl.method === 'arp'
                    ? arp ?? 'off'
                    : ctrl.method === 'voice'
                    ? voice
                    : inst;
                return (
                  <div
                    key={stableKey}
                    className={`flex items-center justify-between gap-1 px-1.5 py-0.5 border text-[10px] ${
                      ctrl.hidden
                        ? 'border-[#18291e] bg-[#040705] opacity-65'
                        : 'border-[#163621] bg-[#030704]'
                    }`}
                    title={`.${ctrl.method} (${ctrl.exprPreview ?? 'dynamic'})`}
                  >
                    <span className="text-[#6fa883] truncate">
                      {ctrl.hidden ? `_${ctrl.method}` : ctrl.method}
                      <span className="text-[#4a6b55] ml-1">[{ctrl.exprPreview ?? 'fn'}]</span>
                    </span>
                    <div className="flex items-center gap-1 shrink-0">
                      <span
                        data-dyn-choice={dynKey}
                        className="px-1 text-[#8be9fd] font-bold"
                      >
                        {liveChoice}
                      </span>
                      <button
                        type="button"
                        onClick={() => onToggleHideControl(secIndex, ctrl)}
                        className="px-1 lg:px-0.5 text-[#4a6b55] hover:text-[#ffb454] cursor-pointer"
                        title={
                          ctrl.hidden
                            ? t.restoreParamTitle(ctrl.method)
                            : t.hideCodeParamTitle(ctrl.method)
                        }
                      >
                        {ctrl.hidden ? '+' : '._'}
                      </button>
                    </div>
                  </div>
                );
              }

              if (ctrl.kind === 'choice') {
                return (
                  <div
                    key={stableKey}
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === 'ArrowRight' || e.key === 'l') {
                        e.preventDefault();
                        onStepControl(secIndex, ctrl, 1);
                      } else if (e.key === 'ArrowLeft' || e.key === 'h') {
                        e.preventDefault();
                        onStepControl(secIndex, ctrl, -1);
                      }
                    }}
                    className={`flex items-center justify-between gap-1 px-1.5 py-1 lg:py-0.5 border text-[10px] outline-none focus:border-[#3dff7a] ${
                      ctrl.hidden
                        ? 'border-[#18291e] bg-[#040705] opacity-65'
                        : 'border-[#163621] bg-[#030704]'
                    }`}
                  >
                    <span className="text-[#6fa883] truncate">
                      {ctrl.hidden ? `_${ctrl.method}` : ctrl.method}
                    </span>
                    <div className="flex items-center gap-0.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => onStepControl(secIndex, ctrl, -1)}
                        className="px-1.5 lg:px-1 py-0.5 lg:py-0 text-[#6fa883] hover:text-[#3dff7a] cursor-pointer"
                        title={t.prevChoiceTitle}
                      >
                        ‹
                      </button>
                      <button
                        type="button"
                        onClick={() => onStepControl(secIndex, ctrl, 1)}
                        className={`px-1 font-bold hover:text-[#3dff7a] cursor-pointer ${
                          djKeys.has(stableKey) ? 'text-[#e08cff]' : 'text-[#8be9fd]'
                        }`}
                        title={t.nextChoiceKeyTitle}
                      >
                        {ctrl.useConst ? ctrl.strVal.toUpperCase() : ctrl.strVal}
                      </button>
                      <button
                        type="button"
                        onClick={() => onStepControl(secIndex, ctrl, 1)}
                        className="px-1.5 lg:px-1 py-0.5 lg:py-0 text-[#6fa883] hover:text-[#3dff7a] cursor-pointer"
                        title={t.nextChoiceTitle}
                      >
                        ›
                      </button>
                      <button
                        type="button"
                        onClick={() => onToggleHideControl(secIndex, ctrl)}
                        className="ml-0.5 px-1 text-[#4a6b55] hover:text-[#ffb454] cursor-pointer"
                        title={
                          ctrl.hidden
                            ? t.restoreParamTitle(ctrl.method)
                            : t.hideCodeParamTitle(ctrl.method)
                        }
                      >
                        {ctrl.hidden ? '+' : '._'}
                      </button>
                    </div>
                  </div>
                );
              }

              if (ctrl.isDynamic) {
                const ratio = Math.max(
                  0,
                  Math.min(1, (ctrl.val - ctrl.min) / Math.max(1e-9, ctrl.max - ctrl.min))
                );
                const valLabel = formatNumberForRange(ctrl.val, ctrl.min, ctrl.max);
                const isPan = ctrl.method === 'pan';

                return (
                  <div
                    key={stableKey}
                    className={`flex items-center gap-1 px-1.5 py-0.5 border text-[10px] ${
                      ctrl.hidden
                        ? 'border-[#18291e] bg-[#040705] opacity-65'
                        : 'border-[#163621] bg-[#030704]'
                    }`}
                    title={`.${ctrl.hidden ? '_' : ''}${ctrl.method} (${ctrl.exprPreview ?? 'dynamic'})`}
                  >
                    <span className="w-[58px] truncate shrink-0 text-[#8be9fd]">
                      {ctrl.hidden ? `_${ctrl.method}` : ctrl.method}
                      <span className="text-[#4a6b55] ml-0.5">
                        {ctrl.exprPreview ? `(${ctrl.exprPreview})` : '*'}
                      </span>
                    </span>

                    <div className="flex-1 flex items-center justify-center gap-1 min-w-0">
                      {isPan && <span className="param-end">L</span>}
                      <div className="param-rail">
                        {isPan && <span className="param-mid" />}
                        <span
                          className="param-dot"
                          data-dyn-dot={dynKey}
                          data-min={ctrl.min}
                          data-max={ctrl.max}
                          style={{ transform: `translate(${(ratio * 50).toFixed(1)}px, -50%)` }}
                        />
                      </div>
                      {isPan && <span className="param-end">R</span>}
                    </div>

                    <span
                      data-dyn-val={dynKey}
                      className="text-[#ffb454] tabular-nums w-[34px] text-right shrink-0"
                    >
                      {valLabel}
                    </span>

                    <button
                      type="button"
                      onClick={() => onToggleHideControl(secIndex, ctrl)}
                      className="px-1 lg:px-0.5 text-[#4a6b55] hover:text-[#ffb454] cursor-pointer shrink-0"
                      title={
                        ctrl.hidden
                          ? t.showParamTitle(ctrl.method)
                          : t.hideParamTitle(ctrl.method)
                      }
                    >
                      {ctrl.hidden ? '+' : '._'}
                    </button>
                  </div>
                );
              }

              const ratio =
                (ctrl.val - ctrl.min) / Math.max(1e-9, ctrl.max - ctrl.min);
              const valLabel = formatNumberForRange(ctrl.val, ctrl.min, ctrl.max);
              const isPanStatic = ctrl.method === 'pan';

              return (
                <div
                  key={stableKey}
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'ArrowRight' || e.key === 'l') {
                      e.preventDefault();
                      onStepControl(secIndex, ctrl, 1, e.shiftKey);
                    } else if (e.key === 'ArrowLeft' || e.key === 'h') {
                      e.preventDefault();
                      onStepControl(secIndex, ctrl, -1, e.shiftKey);
                    }
                  }}
                  onWheel={(e) => {
                    if (document.activeElement === e.currentTarget) {
                      e.preventDefault();
                      onStepControl(secIndex, ctrl, e.deltaY < 0 ? 1 : -1, e.shiftKey);
                    }
                  }}
                  className={`flex items-center gap-1 px-1.5 py-1 lg:py-0.5 border text-[10px] outline-none focus:border-[#3dff7a] ${
                    ctrl.hidden
                      ? 'border-[#18291e] bg-[#040705] opacity-65'
                      : 'border-[#163621] bg-[#030704]'
                  }`}
                >
                  <span
                    className={`w-[54px] truncate shrink-0 ${
                      ctrl.isSliderCall ? 'text-[#f1fa8c]' : 'text-[#8be9a8]'
                    }`}
                    title={`.${ctrl.hidden ? '_' : ''}${ctrl.method} (${ctrl.min}..${ctrl.max})`}
                  >
                    {ctrl.hidden ? `_${ctrl.method}` : ctrl.method}
                    {ctrl.isMapFallback ? '*' : ''}
                  </span>

                  {isPanStatic ? (
                    <div
                      onPointerDown={(e) => {
                        e.preventDefault();
                        onApplySlider(secIndex, ctrl, e.clientX, e.currentTarget);
                      }}
                      className="flex-1 flex items-center justify-center gap-1 select-none cursor-ew-resize touch-none py-1 lg:py-0.5"
                      title={t.sliderDragTitle}
                    >
                      <span className="param-end">L</span>
                      <div className="param-rail">
                        <span className="param-mid" />
                        <span
                          className="param-dot"
                          style={{
                            transform: `translate(${(Math.max(0, Math.min(1, ratio)) * 50).toFixed(1)}px, -50%)`,
                          }}
                        />
                      </div>
                      <span className="param-end">R</span>
                    </div>
                  ) : (
                    <div
                      onPointerDown={(e) => {
                        e.preventDefault();
                        onApplySlider(secIndex, ctrl, e.clientX, e.currentTarget);
                      }}
                      className="flex-1 text-center select-none cursor-ew-resize touch-none text-[#3dff7a] tracking-tighter leading-none py-1 lg:py-0.5"
                      title={t.sliderDragTitle}
                    >
                      {asciiBar(ratio, 10)}
                    </div>
                  )}

                  <span
                    className={`tabular-nums w-[34px] text-right shrink-0 ${
                      djKeys.has(stableKey) ? 'text-[#e08cff] font-bold' : 'text-[#ffb454]'
                    }`}
                    title={djKeys.has(stableKey) ? 'DJ' : undefined}
                  >
                    {valLabel}
                  </span>

                  <button
                    type="button"
                    onClick={() => onToggleHideControl(secIndex, ctrl)}
                    className="px-1 lg:px-0.5 text-[#4a6b55] hover:text-[#ffb454] cursor-pointer shrink-0"
                    title={
                      ctrl.hidden
                        ? t.showParamTitle(ctrl.method)
                        : t.hideParamTitle(ctrl.method)
                    }
                  >
                    {ctrl.hidden ? '+' : '._'}
                  </button>
                </div>
              );
            })}
          </div>
        )}

        {/* Strictly per-track scale degrees! */}
        {tr.kind === 'note' && !needsScale && (
          <div className="flex flex-wrap items-center gap-1 pt-0.5">
            <span className="text-[10px] text-[#4a6b55] mr-0.5">
              {scLabel}:
            </span>
            {degs.map((d) => (
              <span
                key={d.degree}
                data-deg={`${tr.block}|${d.degree}`}
                className="deg-chip px-1 border border-[#443318] text-[#cfa05c] text-[10px] leading-[15px]"
              >
                <i className="not-italic text-[#6f5a38] mr-0.5">{d.degree}</i>
                {d.name}
              </span>
            ))}
          </div>
        )}
      </div>
    );
  },
  (a, b) =>
    a.secIndex === b.secIndex &&
    a.secStartOffset === b.secStartOffset &&
    a.secErr === b.secErr &&
    a.tr === b.tr &&
    a.active === b.active &&
    a.gatedOff === b.gatedOff &&
    a.inst === b.inst &&
    a.amp === b.amp &&
    a.cab === b.cab &&
    a.pickup === b.pickup &&
    a.voice === b.voice &&
    a.voiceUnison === b.voiceUnison &&
    a.chord === b.chord &&
    a.arp === b.arp &&
    a.oct === b.oct &&
    a.sectionName === b.sectionName &&
    a.scLabel === b.scLabel &&
    a.fxMask === b.fxMask &&
    a.muted === b.muted &&
    (a.djo?.sig ?? '') === (b.djo?.sig ?? '') &&
    a.keyShift === b.keyShift &&
    a.isSolo === b.isSolo &&
    a.soloActive === b.soloActive &&
    a.showHidden === b.showHidden &&
    a.allControls === b.allControls &&
    a.lang === b.lang &&
    a.onToggleMute === b.onToggleMute &&
    a.onToggleSolo === b.onToggleSolo &&
    a.onJumpToLine === b.onJumpToLine &&
    a.onToggleHidden === b.onToggleHidden &&
    a.onApplySlider === b.onApplySlider &&
    a.onStepControl === b.onStepControl &&
    a.onToggleHideControl === b.onToggleHideControl
);

export const TrackInspector: React.FC<TrackInspectorProps> = React.memo(({
  dj,
  sections,
  tracks,
  keyShift,
  currentBarIndex,
  soloTracks,
  lang,
  onToggleMute,
  onToggleSolo,
  onClearSolo,
  onJumpToLine,
  onUpdateControl,
}) => {
  const t = I18N[lang];
  const djOverlays = useDjOverlays(dj, tracks);
  const [expandedHidden, setExpandedHidden] = useState<Record<number, boolean>>({});
  const dragRef = useRef<{
    secIndex: number;
    method: string;
    occIndex: number;
    rect: DOMRect;
  } | null>(null);
  const dragClientXRef = useRef(0);
  const dragRafRef = useRef<number | null>(null);

  const controlsBySection = useMemo(() => {
    const map = new Map<number, TrackControlItem[]>();
    for (const sec of sections) {
      map.set(sec.index, scanTrackControls(sec.text, sec.startOffset, sec.startLine));
    }
    return map;
  }, [sections]);

  const updateControlRef = useRef(onUpdateControl);
  updateControlRef.current = onUpdateControl;

  useEffect(() => {
    const flushDrag = () => {
      dragRafRef.current = null;
      const d = dragRef.current;
      if (!d) return;
      const ratio = Math.max(
        0,
        Math.min(1, (dragClientXRef.current - d.rect.left) / Math.max(1, d.rect.width))
      );
      updateControlRef.current(d.secIndex, d.method, d.occIndex, { kind: 'setRatio', ratio });
    };
    const onMove = (e: PointerEvent) => {
      if (!dragRef.current) return;
      dragClientXRef.current = e.clientX;
      if (dragRafRef.current === null) {
        dragRafRef.current = requestAnimationFrame(flushDrag);
      }
    };
    const onUp = () => {
      if (dragRef.current && dragRafRef.current !== null) {
        cancelAnimationFrame(dragRafRef.current);
        flushDrag();
      }
      dragRef.current = null;
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      if (dragRafRef.current !== null) {
        cancelAnimationFrame(dragRafRef.current);
        dragRafRef.current = null;
      }
    };
  }, []);

  const trackByBlock = useMemo(() => {
    const map = new Map<number, Track>();
    for (const tr of tracks) map.set(tr.block, tr);
    return map;
  }, [tracks]);

  const visibleSections = useMemo(
    () => sections.filter((s) => trackByBlock.has(s.index) || s.scaleVarName || s.err),
    [sections, trackByBlock]
  );

  const applySliderByClick = React.useCallback(
    (secIndex: number, ctrl: TrackControlItem, clientX: number, el: HTMLDivElement) => {
      const rect = el.getBoundingClientRect();
      const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
      dragClientXRef.current = clientX;
      dragRef.current = { secIndex, method: ctrl.method, occIndex: ctrl.occIndex, rect };
      updateControlRef.current(secIndex, ctrl.method, ctrl.occIndex, { kind: 'setRatio', ratio });
    },
    []
  );

  const stepControl = React.useCallback(
    (secIndex: number, ctrl: TrackControlItem, dir: number, fine = false) => {
      if (ctrl.kind === 'number') {
        updateControlRef.current(secIndex, ctrl.method, ctrl.occIndex, { kind: 'step', dir, fine });
      } else if (ctrl.choices && ctrl.choices.length > 0) {
        updateControlRef.current(secIndex, ctrl.method, ctrl.occIndex, { kind: 'choiceStep', dir });
      }
    },
    []
  );

  const toggleHideControl = React.useCallback((secIndex: number, ctrl: TrackControlItem) => {
    updateControlRef.current(secIndex, ctrl.method, ctrl.occIndex, { kind: 'toggleHide' });
  }, []);

  const toggleHidden = React.useCallback((secIndex: number) => {
    setExpandedHidden((prev) => ({ ...prev, [secIndex]: !prev[secIndex] }));
  }, []);

  const soloActive = soloTracks.size > 0;

  return (
    <div className="flex flex-col h-full bg-[#040705] border border-[#193d25]">
      <div className="flex items-center justify-between px-2.5 sm:px-3 py-1 border-b border-[#193d25] bg-[#07100a] text-[11px] gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-[#3dff7a] font-bold truncate">{t.inspectorHeader}</span>
          {soloTracks.size > 0 && (
            <button
              type="button"
              onClick={onClearSolo}
              className="px-1.5 py-0.5 sm:py-0 border border-[#ffb454] bg-[#2a1d06] text-[#ffb454] text-[10px] hover:bg-[#ffb454] hover:text-black cursor-pointer font-bold shrink-0"
              title={t.soloClearTitle}
            >
              {t.soloLabel(soloTracks.size)}
            </button>
          )}
        </div>
        <span className="text-[#4a6b55] shrink-0" title={t.inspectorHintTitle}>
          {t.inspectorHint(tracks.length)}
        </span>
      </div>

      <div className="flex-1 overflow-y-auto p-2 space-y-2">
        {visibleSections.length === 0 && (
          <div className="p-3 border border-dashed border-[#193d25] text-[#4a6b55] text-[11px]">
            {t.noActiveTracks}
          </div>
        )}

        {visibleSections.map((sec) => {
          const tr = trackByBlock.get(sec.index);

          if (!tr && sec.scaleVarName && sec.scale) {
            const degs = sec.scale.degrees(0, keyShift);
            return (
              <div
                key={`scale-${sec.index}`}
                className="border border-[#193d25] bg-[#060c08] p-2 space-y-1"
              >
                <div className="flex items-center justify-between text-[11px]">
                  <button
                    type="button"
                    onClick={() => onJumpToLine(sec.startOffset)}
                    className="text-[#ffb86c] font-bold hover:underline cursor-pointer"
                  >
                    const {sec.scaleVarName} = {sec.scale.label(keyShift)}
                  </button>
                  <span className="text-[#4a6b55] text-[10px]">ln {sec.startLine + 1}</span>
                </div>
                <div className="flex flex-wrap gap-1">
                  {degs.map((d) => (
                    <span
                      key={d.degree}
                      className="px-1 border border-[#3a2d18] text-[#cfa05c] text-[10px]"
                    >
                      <i className="not-italic text-[#6f5a38] mr-1">{d.degree}</i>
                      {d.name}
                    </span>
                  ))}
                </div>
              </div>
            );
          }

          if (!tr) {
            return (
              <div
                key={`err-${sec.index}`}
                className="border border-[#6b2020] bg-[#160606] p-2 text-[11px] text-[#ff5555]"
              >
                ⚠ ln {sec.startLine + 1}: {sec.err}
              </div>
            );
          }

          const resolved = tr.resolveAtBar(currentBarIndex);
          const active = Boolean(resolved.active && resolved.pat);
          const gatedOff = !active || tr.needsScale();
          const scLabel = tr.kind === 'note' ? resolved.sc.label(keyShift) : '';
          const fxMask =
            (resolved.p.screamer ? 1 : 0) |
            (resolved.p.chorus ? 2 : 0) |
            (resolved.p.wah ? 4 : 0) |
            (resolved.p.phaser ? 8 : 0) |
            (resolved.p.flanger ? 16 : 0) |
            (resolved.p.tremolo ? 32 : 0);

          return (
            <TrackCard
              key={`tr-${sec.index}-${tr.name}`}
              secIndex={sec.index}
              secStartOffset={sec.startOffset}
              secErr={sec.err}
              tr={tr}
              resolved={resolved}
              active={active}
              gatedOff={gatedOff}
              inst={resolved.inst}
              amp={resolved.amp}
              cab={resolved.cab}
              pickup={resolved.pickup}
              voice={resolved.voice}
              voiceUnison={resolved.voiceCfg.unison}
              chord={resolved.chord}
              arp={resolved.arp}
              oct={resolved.oct}
              sectionName={resolved.sectionName}
              scLabel={scLabel}
              fxMask={fxMask}
              muted={tr.muted}
              djo={djOverlays.get(tr.name) ?? null}
              keyShift={keyShift}
              isSolo={soloTracks.has(tr.name)}
              soloActive={soloActive}
              showHidden={!!expandedHidden[sec.index]}
              allControls={controlsBySection.get(sec.index) ?? []}
              lang={lang}
              onToggleMute={onToggleMute}
              onToggleSolo={onToggleSolo}
              onJumpToLine={onJumpToLine}
              onToggleHidden={toggleHidden}
              onApplySlider={applySliderByClick}
              onStepControl={stepControl}
              onToggleHideControl={toggleHideControl}
            />
          );
        })}
      </div>
    </div>
  );
});
