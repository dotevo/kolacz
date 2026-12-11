import React, { useEffect, useMemo, useReducer, useRef } from 'react';
import { CodeSection, Track, scanTrackControls } from '../engine/dsl';
import type { SongTimeline } from '../engine/dslPatterns';
import {
  DJ_METHOD_ALIAS,
  DJ_SHAPES,
  DJ_STATE_CHOICES,
  DjConsole as DjModel,
  DjShape,
} from '../engine/djConsole';
import { I18N, Lang } from '../i18n';

const ACCENT = '#3dff7a';
const PEND = '#ffb454';
const PALETTE = ['#ff6b5a', '#ffd35a', '#5ab0ff', '#3dff7a', '#c58aff', '#ff8ad8', '#5affe0', '#ff9f5a'];
/** Methods that are not useful as live DJ controls (timing / structure / handled separately). */
const SKIP_NUM = new Set(['gain', 'fast', 'slow', 'oct']);


/** Curve icon of a transition: value over time, from bottom-left to top-right. */
const SHAPE_PATH: Record<DjShape, string> = {
  jump: 'M2 14 H10 V2 H18',
  linear: 'M2 14 L18 2',
  in: 'M2 14 C10 14 14 10 18 2',
  out: 'M2 14 C6 6 10 2 18 2',
  smooth: 'M2 14 C9 14 11 2 18 2',
};
const ShapeIcon: React.FC<{ shape: DjShape; size?: number }> = ({ shape, size = 20 }) => (
  <svg width={size} height={size * 0.8} viewBox="0 0 20 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={SHAPE_PATH[shape]} />
  </svg>
);

interface NumCtl {
  param: string;
  label: string;
  min: number;
  max: number;
  fallback: number;
}
interface ChoiceCtl {
  param: string;
  label: string;
  choices: readonly string[];
  fallback: string;
}

interface Props {
  lang: Lang;
  dj: DjModel;
  tracks: Track[];
  sections: CodeSection[];
  timeline: SongTimeline | null;
  currentBarIndex: number;
  currentBpm: number;
  playing: boolean;
  visible: boolean;
}

/** A fader driven by pointer events: every finger / the mouse is an independent pointer. */
const Fader: React.FC<{
  value: number;
  live: number;
  min: number;
  max: number;
  pending: boolean;
  color: string;
  vertical?: boolean;
  size?: number;
  onChange: (v: number) => void;
  label?: string;
}> = ({ value, live, min, max, pending, color, vertical, size = 110, onChange, label }) => {
  const ref = useRef<HTMLDivElement>(null);
  const drag = useRef(false);
  const norm = (v: number) => Math.min(1, Math.max(0, (v - min) / (max - min)));
  const fromEvent = (e: React.PointerEvent) => {
    const r = ref.current!.getBoundingClientRect();
    const t = vertical ? 1 - (e.clientY - r.top) / r.height : (e.clientX - r.left) / r.width;
    return min + Math.min(1, Math.max(0, t)) * (max - min);
  };
  const lv = norm(live) * 100;
  const sv = norm(value) * 100;
  return (
    <div
      ref={ref}
      role="slider"
      aria-label={label}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={value}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = true;
        onChange(fromEvent(e));
      }}
      onPointerMove={(e) => drag.current && onChange(fromEvent(e))}
      onPointerUp={() => (drag.current = false)}
      onPointerCancel={() => (drag.current = false)}
      className="relative border border-[#193d25] bg-[#050b07] cursor-pointer"
      style={{
        touchAction: 'none',
        width: vertical ? 32 : '100%',
        height: vertical ? size : 22,
        flex: vertical ? 'none' : undefined,
      }}
    >
      <div
        className="absolute"
        style={
          vertical
            ? { left: 0, right: 0, bottom: 0, height: `${lv}%`, background: color, opacity: 0.85 }
            : { left: 0, top: 0, bottom: 0, width: `${lv}%`, background: color, opacity: 0.85 }
        }
      />
      <div
        className="absolute"
        style={
          vertical
            ? { left: -3, right: -3, bottom: `calc(${sv}% - 4px)`, height: 8, background: pending ? PEND : '#d6f5df' }
            : { top: -3, bottom: -3, left: `calc(${sv}% - 4px)`, width: 8, background: pending ? PEND : '#d6f5df' }
        }
      />
    </div>
  );
};

const Chip: React.FC<{
  on?: boolean;
  pending?: boolean;
  color?: string;
  onClick: () => void;
  children: React.ReactNode;
  title?: string;
  disabled?: boolean;
  tone?: 'red' | 'amber';
}> = ({ on, pending, color = ACCENT, onClick, children, title, disabled, tone }) => {
  const bg = on ? (tone === 'red' ? '#ff5d4d' : tone === 'amber' ? PEND : color) : 'transparent';
  return (
    <button
      type="button"
      title={title}
      disabled={disabled}
      onClick={onClick}
      className="px-1.5 min-h-[26px] text-[11px] border border-[#193d25] cursor-pointer disabled:opacity-30 disabled:cursor-default"
      style={{
        background: bg,
        color: on ? '#04100a' : '#8be9a8',
        fontWeight: on ? 700 : 400,
        outline: pending ? `2px dashed ${PEND}` : undefined,
        outlineOffset: 1,
      }}
    >
      {children}
    </button>
  );
};

export const DjConsolePanel: React.FC<Props> = ({
  lang,
  dj,
  tracks,
  sections,
  timeline,
  currentBarIndex,
  currentBpm,
  playing,
  visible,
}) => {
  const t = I18N[lang];
  const [, bump] = useReducer((n: number) => n + 1, 0);

  // Repaint at ~12 fps while visible (clock, countdown, ramps) and on every model change.
  useEffect(() => {
    if (!visible) return;
    const id = setInterval(bump, 80);
    return () => clearInterval(id);
  }, [visible]);

  // Keyboard on a desktop (no multitouch): Shift = hold NOW, F = hold FREEZE.
  useEffect(() => {
    if (!visible) return;
    const typing = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      return !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable);
    };
    const down = (e: KeyboardEvent) => {
      if (e.repeat || typing(e)) return;
      if (e.key === 'Shift') dj.held.now = true;
      else if (e.key === 'f' || e.key === 'F') dj.held.freeze = true;
      else return;
      dj.autoCommit();
      bump();
    };
    const up = (e: KeyboardEvent) => {
      if (e.key === 'Shift') dj.held.now = false;
      else if (e.key === 'f' || e.key === 'F') dj.held.freeze = false;
      else return;
      bump();
    };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
    };
  }, [visible, dj]);

  // What can be controlled: taken from the code of every track (same scan as the inspector).
  const model = useMemo(() => {
    return tracks.map((tr, i) => {
      const sec = sections.find((s) => s.trackName === tr.name);
      const nums: NumCtl[] = [];
      const choices: ChoiceCtl[] = [];
      if (sec) {
        for (const c of scanTrackControls(sec.text, sec.startOffset, sec.startLine)) {
          if (c.isDynamic) continue;
          const param = DJ_METHOD_ALIAS[c.method] ?? c.method;
          if (c.kind === 'number') {
            if (SKIP_NUM.has(c.method) || nums.some((n) => n.param === param)) continue;
            nums.push({ param, label: c.method, min: c.min, max: c.max, fallback: c.val });
          } else if (c.choices && (DJ_STATE_CHOICES as readonly string[]).includes(param)) {
            if (choices.some((n) => n.param === param)) continue;
            choices.push({ param, label: c.method, choices: c.choices, fallback: c.strVal });
          }
        }
      }
      const slotsOn = (timeline?.slots ?? []).map((s) => {
        try {
          return tr.resolveAtBar(s.startBar - 1).active;
        } catch {
          return false;
        }
      });
      return { tr, color: PALETTE[i % PALETTE.length], nums: nums.slice(0, 5), choices: choices.slice(0, 3), slotsOn };
    });
  }, [tracks, sections, timeline]);

  const slots = timeline?.slots ?? [];
  const curSlot = timeline ? timeline.atBar(currentBarIndex + 1) : null;
  const clock = dj.clock;
  const secs = dj.secondsToCommit();
  const pc = dj.pendingCount();
  const shapeLabel: Record<DjShape, string> = {
    jump: t.djShapeJump,
    linear: t.djShapeLinear,
    in: t.djShapeIn,
    out: t.djShapeOut,
    smooth: t.djShapeSmooth,
  };
  const refresh = () => bump();

  const bpmPending = dj.pending.get('|bpm');
  const bpmLive = dj.bpmAt(clock.cyc) ?? currentBpm;
  const bpmShown = bpmPending ? (bpmPending.to as number) : bpmLive;

  const holdProps = (name: 'now' | 'freeze') => ({
    onPointerDown: (e: React.PointerEvent) => {
      if (e.pointerType === 'mouse') return; // desktop: click latches (see onClick)
      e.currentTarget.setPointerCapture(e.pointerId);
      dj.held[name] = true;
      dj.autoCommit();
      refresh();
    },
    onPointerUp: (e: React.PointerEvent) => {
      if (e.pointerType === 'mouse') return;
      dj.held[name] = false;
      refresh();
    },
    onPointerCancel: () => {
      dj.held[name] = false;
      refresh();
    },
    onClick: (e: React.MouseEvent) => {
      if ((e.nativeEvent as PointerEvent).pointerType && (e.nativeEvent as PointerEvent).pointerType !== 'mouse') return;
      dj.held[name] = !dj.held[name];
      dj.autoCommit();
      refresh();
    },
  });

  const bigBtn = (on: boolean, color: string) => ({
    className: 'px-3 py-2 text-[12px] font-bold border border-[#193d25] cursor-pointer select-none leading-tight',
    style: { background: on ? color : '#07120b', color: on ? '#04100a' : '#8be9a8', touchAction: 'none' as const },
  });

  const fmt = (v: number, lo: number, hi: number) => (hi - lo >= 100 ? String(Math.round(v)) : v.toFixed(2));

  return (
    <div className="h-full min-h-0 flex flex-col bg-[#040906] border border-[#193d25] text-[#8be9a8] overflow-hidden">
      {/* transport + settings */}
      <div className="shrink-0 grid gap-x-4 gap-y-1.5 p-2 border-b border-[#193d25] grid-cols-[auto_1fr] items-center">
        <div className="flex items-center gap-2 min-w-[190px]">
          <span className="text-[10px] opacity-70">BPM</span>
          <b className="text-[22px] w-[3ch] tabular-nums" style={{ color: bpmPending ? PEND : '#d6f5df' }}>
            {Math.round(bpmShown)}
          </b>
          <div className="flex-1 min-w-[80px]">
            <Fader
              value={bpmShown}
              live={bpmLive}
              min={60}
              max={200}
              pending={!!bpmPending}
              color={ACCENT}
              label="BPM"
              onChange={(v) => {
                dj.stageBpm(Math.round(v), bpmLive);
                refresh();
              }}
            />
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <div className="flex items-center gap-1" title={t.djQuantHint}>
            <span className="text-[10px] opacity-70">{t.djApply}</span>
            {[0, 1, 2, 4].map((n) => (
              <Chip
                key={n}
                on={dj.settings.every === n}
                onClick={() => {
                  dj.settings.every = n;
                  dj.autoCommit();
                  refresh();
                }}
              >
                {n === 0 ? t.djNowShort : `${n}${t.djBarShort}`}
              </Chip>
            ))}
          </div>
          <div className="flex items-center gap-1 flex-wrap">
            <span className="text-[10px] opacity-70">{t.djTransition}</span>
            {DJ_SHAPES.map((s) => (
              <Chip
                key={s}
                on={dj.settings.shape === s}
                title={shapeLabel[s]}
                onClick={() => {
                  dj.settings.shape = s;
                  refresh();
                }}
              >
                <span className="flex items-center justify-center px-1" aria-label={shapeLabel[s]}>
                  <ShapeIcon shape={s} />
                </span>
              </Chip>
            ))}
          </div>
          <div className="flex items-center gap-1" style={{ opacity: dj.settings.shape === 'jump' ? 0.35 : 1 }}>
            <span className="text-[10px] opacity-70">{t.djLength}</span>
            {[1, 2, 4, 8].map((n) => (
              <Chip
                key={n}
                on={dj.settings.bars === n}
                onClick={() => {
                  dj.settings.bars = n;
                  refresh();
                }}
              >
                {n}
                {t.djBarShort}
              </Chip>
            ))}
          </div>
        </div>
        {slots.length > 0 && (
          <>
            <span className="text-[10px] opacity-70">{t.djSections}</span>
            <div className="flex gap-1 overflow-x-auto">
              {slots.map((s, i) => (
                <Chip
                  key={`${s.name}${i}`}
                  on={curSlot?.slotIndex === i}
                  pending={dj.pendingJump === s.startBar - 1}
                  onClick={() => {
                    dj.stageJump(s.startBar - 1);
                    dj.autoCommit();
                    refresh();
                  }}
                  title={t.djJumpHint}
                >
                  {s.name}
                </Chip>
              ))}
            </div>
          </>
        )}
      </div>

      {/* channel strips: swipe sideways when there are many */}
      <div className="flex-1 min-h-0 overflow-auto" style={{ scrollSnapType: 'x proximity' }}>
        {model.length === 0 ? (
          <div className="p-4 text-[12px] opacity-70">{t.djNoTracks}</div>
        ) : (
          <div className="flex gap-px bg-[#193d25] min-w-max min-h-full">
            {model.map(({ tr, color, nums, choices, slotsOn }) => {
              const name = tr.name;
              const volLive = dj.liveNum(name, 'vol', 1);
              const volShown = dj.shownNum(name, 'vol', 1);
              const muted = dj.shownStep(name, 'mute', false) === true;
              const solo = dj.shownStep(name, 'solo', false) === true;
              const audible = dj.audibleAt(name, clock.cyc);
              return (
                <div
                  key={name}
                  className="bg-[#040906] p-2 flex flex-col gap-2 w-[152px] shrink-0"
                  style={{ scrollSnapAlign: 'start', opacity: audible ? 1 : 0.55 }}
                >
                  <div className="flex items-center gap-1">
                    <span className="flex-1 truncate font-bold text-[12px]" style={{ color }} title={name}>
                      {playing && audible ? '● ' : ''}
                      {name}
                    </span>
                    <Chip
                      on={muted}
                      tone="red"
                      pending={dj.isPending(name, 'mute')}
                      onClick={() => {
                        dj.stageStep(name, 'mute', !muted, dj.stepAt(name, 'mute', clock.cyc) ?? false);
                        refresh();
                      }}
                    >
                      M
                    </Chip>
                    <Chip
                      on={solo}
                      tone="amber"
                      pending={dj.isPending(name, 'solo')}
                      onClick={() => {
                        dj.stageStep(name, 'solo', !solo, dj.stepAt(name, 'solo', clock.cyc) ?? false);
                        refresh();
                      }}
                    >
                      S
                    </Chip>
                  </div>
                  <div className="flex gap-2">
                    <Fader
                      vertical
                      size={118}
                      value={volShown}
                      live={volLive}
                      min={0}
                      max={1.5}
                      pending={dj.isPending(name, 'vol')}
                      color={color}
                      label={`${name} ${t.djVolume}`}
                      onChange={(v) => {
                        dj.stageNum(name, 'vol', Math.round(v * 100) / 100, volLive);
                        refresh();
                      }}
                    />
                    <div className="flex flex-col gap-1 flex-1 min-w-0">
                      {slots.map((s, i) => {
                        const p = `sec:${s.name}`;
                        const on = dj.shownStep(name, p, true) === true;
                        return (
                          <Chip
                            key={`${s.name}${i}`}
                            on={on && slotsOn[i]}
                            color={color}
                            disabled={!slotsOn[i]}
                            pending={dj.isPending(name, p)}
                            onClick={() => {
                              dj.stageStep(name, p, !on, dj.stepAt(name, p, clock.cyc) ?? true);
                              refresh();
                            }}
                          >
                            <span className="block truncate text-left">{s.name}</span>
                          </Chip>
                        );
                      })}
                    </div>
                  </div>
                  <div className="text-[10px] opacity-70 tabular-nums">
                    {t.djVolume} {Math.round(volShown * 100)}
                    {dj.isPending(name, 'vol') ? ' ⏳' : ''}
                  </div>
                  {nums.map((n) => {
                    const live = dj.liveNum(name, n.param, n.fallback);
                    const shown = dj.shownNum(name, n.param, n.fallback);
                    const pend = dj.isPending(name, n.param);
                    return (
                      <div key={n.param} className="flex flex-col gap-0.5">
                        <div className="flex justify-between text-[10px]">
                          <span className="opacity-70">{n.label}</span>
                          <span className="tabular-nums" style={{ color: pend ? PEND : undefined }}>
                            {fmt(shown, n.min, n.max)}
                            {pend ? ' ⏳' : ''}
                          </span>
                        </div>
                        <Fader
                          value={shown}
                          live={live}
                          min={n.min}
                          max={n.max}
                          pending={pend}
                          color={color}
                          label={`${name} ${n.label}`}
                          onChange={(v) => {
                            dj.stageNum(name, n.param, +v.toFixed(n.max - n.min >= 100 ? 0 : 3), live);
                            refresh();
                          }}
                        />
                      </div>
                    );
                  })}
                  {choices.map((c) => {
                    const live = (dj.stepAt(name, c.param, clock.cyc) as string | undefined) ?? c.fallback;
                    const shown = dj.shownStep(name, c.param, c.fallback) as string;
                    return (
                      <div key={c.param} className="flex flex-col gap-0.5">
                        <span className="text-[10px] opacity-70">{c.label}</span>
                        {c.choices.length > 6 ? (
                          <select
                            value={shown}
                            onChange={(e) => {
                              dj.stageStep(name, c.param, e.target.value, live);
                              refresh();
                            }}
                            className="bg-[#050b07] border text-[11px] min-h-[26px] w-full"
                            style={{
                              borderColor: dj.isPending(name, c.param) ? PEND : '#193d25',
                              color: dj.isPending(name, c.param) ? PEND : '#8be9a8',
                            }}
                          >
                            {c.choices.map((o) => (
                              <option key={o} value={o}>
                                {o === live ? `● ${o}` : o}
                              </option>
                            ))}
                          </select>
                        ) : (
                        <div className="flex flex-wrap gap-1">
                          {c.choices.map((o) => (
                            <Chip
                              key={o}
                              on={o === live}
                              color={color}
                              pending={dj.isPending(name, c.param) && o === shown}
                              onClick={() => {
                                dj.stageStep(name, c.param, o, live);
                                refresh();
                              }}
                            >
                              {o}
                            </Chip>
                          ))}
                        </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* queue and hold buttons */}
      <div className="shrink-0 border-t border-[#193d25] p-2 flex flex-wrap items-center gap-2">
        <button type="button" {...bigBtn(dj.held.freeze, PEND)} {...holdProps('freeze')} title={t.djFreezeHint}>
          {t.djFreeze}
          <small className="block font-normal opacity-70 text-[9px]">{t.djFreezeSub}</small>
        </button>
        <button type="button" {...bigBtn(dj.held.now, '#ff5d4d')} {...holdProps('now')} title={t.djNowHint}>
          {t.djNow}
          <small className="block font-normal opacity-70 text-[9px]">{t.djNowSub}</small>
        </button>
        <button
          type="button"
          disabled={pc === 0}
          onClick={() => {
            dj.commitAt(dj.clock.playing ? dj.clock.cyc + 0.1 / dj.clock.barSec : -1e9);
            refresh();
          }}
          className="px-4 py-2 text-[13px] font-bold cursor-pointer disabled:opacity-40"
          style={{ background: pc ? ACCENT : '#07120b', color: pc ? '#04100a' : '#8be9a8', border: '1px solid #193d25' }}
        >
          {t.djGo}
          {pc ? ` · ${pc}` : ''}
        </button>
        <Chip
          onClick={() => {
            dj.revert();
            refresh();
          }}
          disabled={pc === 0}
        >
          {t.djRevert}
        </Chip>
        <div className="flex-1 min-w-[180px] flex flex-wrap gap-1 text-[11px]">
          {pc === 0 ? (
            <span className="opacity-60">{t.djQueueEmpty}</span>
          ) : (
            [...dj.pending.values()].map((p) => (
              <em
                key={`${p.track}|${p.param}`}
                className="not-italic px-1.5 border border-dashed"
                style={{ color: PEND, borderColor: PEND }}
              >
                {p.track ? `${p.track}.` : ''}
                {p.param.replace('sec:', '')} {String(p.kind === 'num' ? +(+p.from).toFixed(2) : p.from)}→
                {String(p.kind === 'num' || p.kind === 'bpm' ? +(+p.to).toFixed(2) : p.to)}
                {p.shape !== 'jump' && (
                  <span className="inline-flex items-center gap-0.5 ml-1 align-middle" title={shapeLabel[p.shape]}>
                    <ShapeIcon shape={p.shape} size={14} />
                    {p.bars}
                    {t.djBarShort}
                  </span>
                )}
              </em>
            ))
          )}
        </div>
        <span className="text-[11px] tabular-nums" style={{ color: dj.held.freeze ? PEND : undefined }}>
          {dj.held.freeze
            ? t.djFrozen
            : secs === null
            ? ''
            : secs <= 0
            ? t.djNowStatus
            : t.djCommitIn(secs.toFixed(1))}
        </span>
      </div>
    </div>
  );
};
