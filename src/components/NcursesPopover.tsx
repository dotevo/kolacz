import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AMP_MODELS,
  ARP_PATTERNS,
  ARP_STYLES,
  CAB_MODELS,
  CHORD_TYPES,
  GALLOP_PREVIEW,
  GALLOP_STYLES,
  InlineWidget,
  MELODIC_INSTRUMENTS,
  NAMED_SEQUENCES,
  PAN_PRESETS,
  PICKUP_POSITIONS,
  SEQ_STYLES,
  STRUM_PATTERNS,
  STRUM_STYLES,
  VOICE_ARCHETYPES,
  VOICE_PARAM_SPECS,
  VoiceNumericParamKey,
  formatGenStyleCall,
  formatNumMethodCall,
  formatNumberForRange,
  formatScaleCall,
  formatSliderCall,
  formatVoiceCall,
  getVoiceDefaultConfig,
  getVoiceParamLabel,
} from '../engine/dsl';
import {
  NOTE_NAMES,
  ROOT_OPTIONS,
  SCALE_DEFS,
  Scale,
  normalizeRoot,
  rootSemi,
} from '../engine/scales';
import { I18N, Lang } from '../i18n';
import { NoteConvertPanel } from './NoteConvertPanel';
import { DegConvertPanel } from './DegConvertPanel';

interface NcursesPopoverProps {
  widget: InlineWidget;
  coords: { top: number; left: number };
  focused: boolean;
  lang: Lang;
  onFocusRequest: () => void;
  onReturnToEditor: (dismiss?: boolean) => void;
  onReplaceWidget: (
    type: InlineWidget['type'],
    occIndex: number,
    buildReplacement: (fresh: InlineWidget) => string
  ) => void;
  onAuditionScale: (sc: Scale) => void;
}

function makeAsciiBar(ratio: number, width = 22): string {
  const clamped = Math.max(0, Math.min(1, ratio));
  const filled = Math.round(clamped * width);
  return '█'.repeat(filled) + '░'.repeat(Math.max(0, width - filled));
}

function getChoiceList(
  type: 'chord' | 'inst' | 'amp' | 'cab' | 'pickup' | 'arp' | 'panDir' | 'voice'
): readonly string[] {
  if (type === 'chord') return CHORD_TYPES;
  if (type === 'inst') return MELODIC_INSTRUMENTS;
  if (type === 'amp') return AMP_MODELS;
  if (type === 'cab') return CAB_MODELS;
  if (type === 'pickup') return PICKUP_POSITIONS;
  if (type === 'arp') return ARP_STYLES;
  if (type === 'voice') return VOICE_ARCHETYPES;
  return PAN_PRESETS;
}

function getGenStyleOptions(
  type: 'strum' | 'fnArp' | 'gallop' | 'chug' | 'seq'
): { id: string; preview: string }[] {
  if (type === 'strum') {
    return STRUM_STYLES.map((id) => ({ id, preview: STRUM_PATTERNS[id] ?? '' }));
  }
  if (type === 'fnArp') {
    return ARP_STYLES.map((id) => ({
      id,
      preview: ARP_PATTERNS[id] ? `[${ARP_PATTERNS[id].offsets.join(' ')}]` : '',
    }));
  }
  if (type === 'gallop' || type === 'chug') {
    return GALLOP_STYLES.map((id) => ({ id, preview: GALLOP_PREVIEW[id] ?? '' }));
  }
  return SEQ_STYLES.map((id) => ({
    id,
    preview: (NAMED_SEQUENCES[id] ?? '').slice(0, 34),
  }));
}

export const NcursesPopover: React.FC<NcursesPopoverProps> = ({
  widget,
  coords,
  focused,
  lang,
  onFocusRequest,
  onReturnToEditor,
  onReplaceWidget,
  onAuditionScale,
}) => {
  const t = I18N[lang];
  const rootRef = useRef<HTMLDivElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const [dragging, setDragging] = useState(false);
  const [scaleZone, setScaleZone] = useState<'root' | 'oct' | 'mode'>('mode');
  const [modeFilter, setModeFilter] = useState('');
  const [numInput, setNumInput] = useState('');
  const [styleInput, setStyleInput] = useState('');
  const tapTimesRef = useRef<number[]>([]);

  const widgetRef = useRef(widget);
  widgetRef.current = widget;
  const replaceWidgetRef = useRef(onReplaceWidget);
  replaceWidgetRef.current = onReplaceWidget;
  const dragRectRef = useRef<DOMRect | null>(null);
  const dragRafRef = useRef<number | null>(null);
  const dragClientXRef = useRef(0);

  useEffect(() => {
    if (focused && rootRef.current) {
      rootRef.current.focus({ preventScroll: true });
    }
  }, [focused, widget.id]);

  useEffect(() => {
    if (widget.type === 'slider' || widget.type === 'bpm' || widget.type === 'numMethod') {
      setNumInput(String(widget.val));
    } else if (
      widget.type === 'strum' ||
      widget.type === 'fnArp' ||
      widget.type === 'gallop' ||
      widget.type === 'chug' ||
      widget.type === 'seq'
    ) {
      setStyleInput(widget.val);
    }
  }, [widget]);

  const filteredScales = useMemo(() => {
    const q = modeFilter.trim().toLowerCase();
    if (!q) return SCALE_DEFS;
    return SCALE_DEFS.filter(
      (s) =>
        s.id.toLowerCase().includes(q) ||
        s.name.toLowerCase().includes(q) ||
        s.tag.toLowerCase().includes(q)
    );
  }, [modeFilter]);

  const isNumericRangeWidget = widget.type === 'slider' || widget.type === 'numMethod';

  const formatNumericReplacement = (fresh: InlineWidget, rawVal: number): string => {
    if (fresh.type === 'slider') {
      const clamped = Math.max(fresh.min, Math.min(fresh.max, rawVal));
      return formatSliderCall(clamped, fresh.min, fresh.max);
    }
    if (fresh.type === 'numMethod') {
      const clamped = Math.max(fresh.min, Math.min(fresh.max, rawVal));
      return formatNumMethodCall(
        fresh.method,
        clamped,
        fresh.min,
        fresh.max,
        fresh.hidden,
        fresh.isGlobalFn
      );
    }
    return '';
  };

  // Slider / numMethod drag support (coalesced to rAF, zero listener churn)
  useEffect(() => {
    if (!dragging) return;
    const applyDrag = () => {
      dragRafRef.current = null;
      const curW = widgetRef.current;
      if (curW.type !== 'slider' && curW.type !== 'numMethod') return;
      const rect = dragRectRef.current ?? barRef.current?.getBoundingClientRect();
      if (!rect) return;
      const ratio = Math.max(
        0,
        Math.min(1, (dragClientXRef.current - rect.left) / Math.max(1, rect.width))
      );
      replaceWidgetRef.current(curW.type, curW.occIndex, (fresh) => {
        if (fresh.type !== 'slider' && fresh.type !== 'numMethod') return '';
        const nextVal = fresh.min + ratio * (fresh.max - fresh.min);
        return formatNumericReplacement(fresh, nextVal);
      });
    };
    const handleMove = (e: PointerEvent) => {
      dragClientXRef.current = e.clientX;
      if (dragRafRef.current === null) {
        dragRafRef.current = requestAnimationFrame(applyDrag);
      }
    };
    const handleUp = () => {
      if (dragRafRef.current !== null) {
        cancelAnimationFrame(dragRafRef.current);
        applyDrag();
      }
      dragRectRef.current = null;
      setDragging(false);
    };
    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
    window.addEventListener('pointercancel', handleUp);
    return () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
      window.removeEventListener('pointercancel', handleUp);
      if (dragRafRef.current !== null) {
        cancelAnimationFrame(dragRafRef.current);
        dragRafRef.current = null;
      }
    };
  }, [dragging]);

  const updateSliderByRatio = (clientX: number) => {
    const curW = widgetRef.current;
    if ((curW.type !== 'slider' && curW.type !== 'numMethod') || !barRef.current) return;
    const rect = barRef.current.getBoundingClientRect();
    dragRectRef.current = rect;
    dragClientXRef.current = clientX;
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
    replaceWidgetRef.current(curW.type, curW.occIndex, (fresh) => {
      if (fresh.type !== 'slider' && fresh.type !== 'numMethod') return '';
      const nextVal = fresh.min + ratio * (fresh.max - fresh.min);
      return formatNumericReplacement(fresh, nextVal);
    });
  };

  const stepSlider = (dir: number, fine: boolean, coarse = false) => {
    const curW = widgetRef.current;
    if (curW.type !== 'slider' && curW.type !== 'numMethod') return;
    replaceWidgetRef.current(curW.type, curW.occIndex, (fresh) => {
      if (fresh.type !== 'slider' && fresh.type !== 'numMethod') return '';
      const isInt =
        fresh.type === 'numMethod' &&
        (fresh.method === 'oct' || fresh.method === 'loop' || fresh.method === 'songBars');
      const nextVal = isInt
        ? fresh.val + dir * (coarse ? 2 : 1)
        : fresh.val + dir * (fresh.max - fresh.min) * (coarse ? 0.1 : fine ? 0.005 : 0.025);
      return formatNumericReplacement(fresh, nextVal);
    });
  };

  const handleScaleChange = (nextRoot: string, nextMode: string, nextOct: number) => {
    const curW = widgetRef.current;
    if (curW.type !== 'scale') return;
    replaceWidgetRef.current(curW.type, curW.occIndex, (fresh) =>
      fresh.type === 'scale' ? formatScaleCall(nextRoot, nextMode, nextOct, fresh.isMethod) : ''
    );
  };

  const handleTapTempo = () => {
    const curW = widgetRef.current;
    if (curW.type !== 'bpm') return;
    const now = performance.now();
    const taps = tapTimesRef.current.filter((t) => now - t < 2500);
    taps.push(now);
    tapTimesRef.current = taps;
    if (taps.length >= 2) {
      let sum = 0;
      for (let i = 1; i < taps.length; i++) sum += taps[i] - taps[i - 1];
      const avgMs = sum / (taps.length - 1);
      const nextBpm = Math.max(40, Math.min(260, Math.round(60000 / avgMs)));
      replaceWidgetRef.current(curW.type, curW.occIndex, () => `bpm(${nextBpm})`);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      onReturnToEditor(true);
      return;
    }

    if (e.key === 'Enter' && !(e.target instanceof HTMLInputElement)) {
      e.preventDefault();
      e.stopPropagation();
      onReturnToEditor(false);
      return;
    }

    // Allow Ctrl+Enter to pass up to run sequencer
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      return;
    }

    if (isNumericRangeWidget) {
      if (e.target instanceof HTMLInputElement) return;
      if (e.key === 'ArrowLeft' || e.key === 'h' || e.key === '-') {
        e.preventDefault();
        stepSlider(-1, e.shiftKey);
      } else if (e.key === 'ArrowRight' || e.key === 'l' || e.key === '=' || e.key === '+') {
        e.preventDefault();
        stepSlider(1, e.shiftKey);
      } else if (e.key === 'PageDown' || e.key === 'ArrowDown' || e.key === 'j') {
        e.preventDefault();
        stepSlider(-1, false, true);
      } else if (e.key === 'PageUp' || e.key === 'ArrowUp' || e.key === 'k') {
        e.preventDefault();
        stepSlider(1, false, true);
      } else if (e.key === 'Home') {
        e.preventDefault();
        replaceWidgetRef.current(widget.type, widget.occIndex, (fresh) =>
          fresh.type === 'slider' || fresh.type === 'numMethod'
            ? formatNumericReplacement(fresh, fresh.min)
            : ''
        );
      } else if (e.key === 'End') {
        e.preventDefault();
        replaceWidgetRef.current(widget.type, widget.occIndex, (fresh) =>
          fresh.type === 'slider' || fresh.type === 'numMethod'
            ? formatNumericReplacement(fresh, fresh.max)
            : ''
        );
      }
      return;
    }

    if (widget.type === 'bpm') {
      if (e.target instanceof HTMLInputElement) return;
      if (e.key === 'ArrowLeft' || e.key === 'h' || e.key === '-') {
        e.preventDefault();
        const delta = -(e.shiftKey ? 5 : 1);
        replaceWidgetRef.current(widget.type, widget.occIndex, (fresh) =>
          fresh.type === 'bpm'
            ? `bpm(${Math.max(40, Math.min(260, fresh.val + delta))})`
            : ''
        );
      } else if (e.key === 'ArrowRight' || e.key === 'l' || e.key === '=' || e.key === '+') {
        e.preventDefault();
        const delta = e.shiftKey ? 5 : 1;
        replaceWidgetRef.current(widget.type, widget.occIndex, (fresh) =>
          fresh.type === 'bpm'
            ? `bpm(${Math.max(40, Math.min(260, fresh.val + delta))})`
            : ''
        );
      } else if (e.key === 'ArrowUp' || e.key === 'k') {
        e.preventDefault();
        replaceWidgetRef.current(widget.type, widget.occIndex, (fresh) =>
          fresh.type === 'bpm' ? `bpm(${Math.min(260, fresh.val + 10)})` : ''
        );
      } else if (e.key === 'ArrowDown' || e.key === 'j') {
        e.preventDefault();
        replaceWidgetRef.current(widget.type, widget.occIndex, (fresh) =>
          fresh.type === 'bpm' ? `bpm(${Math.max(40, fresh.val - 10)})` : ''
        );
      } else if (e.key.toLowerCase() === 't') {
        e.preventDefault();
        handleTapTempo();
      }
      return;
    }

    if (widget.type === 'choose') {
      const len = widget.opts.length;
      if (!len) return;
      if (e.key === 'ArrowDown' || e.key === 'j' || e.key === 'ArrowRight') {
        e.preventDefault();
        replaceWidgetRef.current(widget.type, widget.occIndex, (fresh) => {
          if (fresh.type !== 'choose' || !fresh.opts.length) return '';
          const nextIdx = (fresh.idx + 1) % fresh.opts.length;
          return `choose(${nextIdx}, ${fresh.opts.map((o) => `"${o}"`).join(', ')})`;
        });
      } else if (e.key === 'ArrowUp' || e.key === 'k' || e.key === 'ArrowLeft') {
        e.preventDefault();
        replaceWidgetRef.current(widget.type, widget.occIndex, (fresh) => {
          if (fresh.type !== 'choose' || !fresh.opts.length) return '';
          const nextIdx = (fresh.idx - 1 + fresh.opts.length) % fresh.opts.length;
          return `choose(${nextIdx}, ${fresh.opts.map((o) => `"${o}"`).join(', ')})`;
        });
      } else if (/^[1-9]$/.test(e.key)) {
        const idx = +e.key - 1;
        if (idx < len) {
          e.preventDefault();
          replaceWidgetRef.current(widget.type, widget.occIndex, (fresh) => {
            if (fresh.type !== 'choose' || idx >= fresh.opts.length) return '';
            return `choose(${idx}, ${fresh.opts.map((o) => `"${o}"`).join(', ')})`;
          });
        }
      }
      return;
    }

    if (
      widget.type === 'chord' ||
      widget.type === 'inst' ||
      widget.type === 'amp' ||
      widget.type === 'cab' ||
      widget.type === 'pickup' ||
      widget.type === 'arp' ||
      widget.type === 'panDir' ||
      widget.type === 'voice'
    ) {
      const list = getChoiceList(widget.type);
      const formatChoice = (fresh: InlineWidget, next: string) => {
        if (fresh.type === 'voice') {
          if (fresh.replaceValueOnly) return fresh.useConst ? next.toUpperCase() : `"${next}"`;
          return formatVoiceCall(next, Boolean(fresh.useConst), fresh.voiceParams, fresh.hidden);
        }
        if (fresh.type === 'chord' || fresh.type === 'inst' || fresh.type === 'amp' || fresh.type === 'cab' || fresh.type === 'pickup' || fresh.type === 'arp' || fresh.type === 'panDir') {
          if (fresh.replaceValueOnly) return `"${next}"`;
          const mName =
            fresh.type === 'inst'
              ? fresh.methodName ?? 'i'
              : fresh.type === 'panDir'
              ? 'pan'
              : fresh.type;
          return `.${fresh.hidden ? '_' : ''}${mName}("${next}")`;
        }
        return '';
      };
      if (e.key === 'ArrowDown' || e.key === 'j' || e.key === 'ArrowRight') {
        e.preventDefault();
        replaceWidgetRef.current(widget.type, widget.occIndex, (fresh) => {
          if (fresh.type !== widget.type) return '';
          const curIdx = Math.max(0, list.indexOf(fresh.val));
          const next = list[(curIdx + 1) % list.length];
          return formatChoice(fresh, next);
        });
      } else if (e.key === 'ArrowUp' || e.key === 'k' || e.key === 'ArrowLeft') {
        e.preventDefault();
        replaceWidgetRef.current(widget.type, widget.occIndex, (fresh) => {
          if (fresh.type !== widget.type) return '';
          const curIdx = Math.max(0, list.indexOf(fresh.val));
          const next = list[(curIdx - 1 + list.length) % list.length];
          return formatChoice(fresh, next);
        });
      }
      return;
    }

    if (
      widget.type === 'strum' ||
      widget.type === 'fnArp' ||
      widget.type === 'gallop' ||
      widget.type === 'chug' ||
      widget.type === 'seq'
    ) {
      if (e.target instanceof HTMLInputElement) return;
      const opts = getGenStyleOptions(widget.type);
      if (opts.length === 0) return;
      if (e.key === 'ArrowDown' || e.key === 'j' || e.key === 'ArrowRight') {
        e.preventDefault();
        replaceWidgetRef.current(widget.type, widget.occIndex, (fresh) => {
          if (fresh.type !== widget.type) return '';
          const curIdx = opts.findIndex((o) => o.id === fresh.val.toLowerCase());
          const next = opts[(curIdx + 1 + opts.length) % opts.length].id;
          return formatGenStyleCall(
            fresh.fnName,
            fresh.arg1,
            next,
            fresh.restArgs,
            fresh.isMethod,
            fresh.hidden,
            fresh.replaceValueOnly
          );
        });
      } else if (e.key === 'ArrowUp' || e.key === 'k' || e.key === 'ArrowLeft') {
        e.preventDefault();
        replaceWidgetRef.current(widget.type, widget.occIndex, (fresh) => {
          if (fresh.type !== widget.type) return '';
          const curIdx = opts.findIndex((o) => o.id === fresh.val.toLowerCase());
          const next = opts[(Math.max(0, curIdx) - 1 + opts.length) % opts.length].id;
          return formatGenStyleCall(
            fresh.fnName,
            fresh.arg1,
            next,
            fresh.restArgs,
            fresh.isMethod,
            fresh.hidden,
            fresh.replaceValueOnly
          );
        });
      }
      return;
    }

    if (widget.type === 'scale') {
      const normRoot = normalizeRoot(widget.root);
      const rootIdx = Math.max(0, ROOT_OPTIONS.indexOf(normRoot as (typeof ROOT_OPTIONS)[number]));

      if (e.key === 'Tab') {
        e.preventDefault();
        const order: ('root' | 'oct' | 'mode')[] = ['root', 'oct', 'mode'];
        const next = order[(order.indexOf(scaleZone) + (e.shiftKey ? 2 : 1)) % 3];
        setScaleZone(next);
        return;
      }

      if (e.key === ' ' && !(e.target instanceof HTMLInputElement)) {
        e.preventDefault();
        onAuditionScale(new Scale(widget.root, widget.mode, widget.oct));
        return;
      }

      if (e.key === '[') {
        e.preventDefault();
        handleScaleChange(normRoot, widget.mode, Math.max(0, widget.oct - 1));
        return;
      }
      if (e.key === ']') {
        e.preventDefault();
        handleScaleChange(normRoot, widget.mode, Math.min(6, widget.oct + 1));
        return;
      }

      if (scaleZone === 'root') {
        if (e.key === 'ArrowLeft' || e.key === 'h') {
          e.preventDefault();
          handleScaleChange(ROOT_OPTIONS[(rootIdx + 11) % 12], widget.mode, widget.oct);
        } else if (e.key === 'ArrowRight' || e.key === 'l') {
          e.preventDefault();
          handleScaleChange(ROOT_OPTIONS[(rootIdx + 1) % 12], widget.mode, widget.oct);
        } else if (e.key === 'ArrowDown' || e.key === 'j') {
          e.preventDefault();
          setScaleZone('oct');
        }
      } else if (scaleZone === 'oct') {
        if (e.key === 'ArrowLeft' || e.key === 'h') {
          e.preventDefault();
          handleScaleChange(normRoot, widget.mode, Math.max(0, widget.oct - 1));
        } else if (e.key === 'ArrowRight' || e.key === 'l') {
          e.preventDefault();
          handleScaleChange(normRoot, widget.mode, Math.min(6, widget.oct + 1));
        } else if (e.key === 'ArrowUp' || e.key === 'k') {
          e.preventDefault();
          setScaleZone('root');
        } else if (e.key === 'ArrowDown' || e.key === 'j') {
          e.preventDefault();
          setScaleZone('mode');
        }
      } else {
        if (e.key === 'ArrowLeft') {
          e.preventDefault();
          handleScaleChange(ROOT_OPTIONS[(rootIdx + 11) % 12], widget.mode, widget.oct);
        } else if (e.key === 'ArrowRight') {
          e.preventDefault();
          handleScaleChange(ROOT_OPTIONS[(rootIdx + 1) % 12], widget.mode, widget.oct);
        } else if (e.key === 'ArrowDown' || (e.key === 'j' && !(e.target instanceof HTMLInputElement))) {
          e.preventDefault();
          if (filteredScales.length === 0) return;
          const idx = filteredScales.findIndex((s) => s.id === widget.mode);
          const next = filteredScales[(idx + 1) % filteredScales.length];
          handleScaleChange(normRoot, next.id, widget.oct);
        } else if (e.key === 'ArrowUp' || (e.key === 'k' && !(e.target instanceof HTMLInputElement))) {
          e.preventDefault();
          if (filteredScales.length === 0) return;
          const idx = filteredScales.findIndex((s) => s.id === widget.mode);
          const next = filteredScales[(idx - 1 + filteredScales.length) % filteredScales.length];
          handleScaleChange(normRoot, next.id, widget.oct);
        }
      }
    }
  };

  const mapTag = 'mapKey' in widget && widget.mapKey ? ` · ${widget.mapKey}` : '';
  const title =
    widget.type === 'noteConv'
      ? t.noteConvTitle
      : widget.type === 'degConv'
      ? t.degConvTitle
      : widget.type === 'slider'
      ? `SLIDER ${widget.label}`
      : widget.type === 'numMethod'
      ? `PARAM ${widget.isGlobalFn ? widget.method : `.${widget.hidden ? '_' : ''}${widget.method}`}`
      : `${t.popoverTitleMap[widget.type] ?? widget.type.toUpperCase()}${mapTag}`;

  const isWideGen =
    widget.type === 'scale' ||
    widget.type === 'noteConv' ||
    widget.type === 'degConv' ||
    widget.type === 'strum' ||
    widget.type === 'fnArp' ||
    widget.type === 'gallop' ||
    widget.type === 'chug' ||
    widget.type === 'seq' ||
    widget.type === 'voice';
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1024;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 768;
  const containerWidth = Math.min(widget.type === 'voice' ? 450 : isWideGen ? 410 : 320, Math.max(240, vw - 16));
  const clampedLeft = Math.max(8, Math.min(coords.left, vw - containerWidth - 8));
  const showAbove = coords.top > vh * 0.58;

  return (
    <div
      ref={rootRef}
      tabIndex={-1}
      onKeyDown={handleKeyDown}
      onPointerDown={(e) => {
        if (!(e.target instanceof HTMLInputElement)) {
          e.stopPropagation();
          onFocusRequest();
        }
      }}
      style={{
        top: showAbove ? undefined : `${coords.top}px`,
        bottom: showAbove ? `${vh - coords.top + 26}px` : undefined,
        left: `${clampedLeft}px`,
        width: `${containerWidth}px`,
      }}
      className={`fixed z-50 max-h-[75vh] overflow-y-auto bg-[#050b07] text-[#c5d6c9] border shadow-[0_8px_30px_rgba(0,0,0,0.92)] outline-none font-mono text-[12px] ${
        focused ? 'border-[#3dff7a]' : 'border-[#255c38]'
      }`}
    >
      {/* ncurses title bar */}
      <div className="flex items-center justify-between px-2 py-1 border-b border-[#1d452a] bg-[#09150d]">
        <span className="text-[#3dff7a] font-bold tracking-tight truncate">
          ┌─[ {title} ]
        </span>
        <div className="flex items-center gap-2 text-[10px] shrink-0">
          {!focused ? (
            <button
              type="button"
              onClick={onFocusRequest}
              className="px-1 border border-[#255c38] text-[#8be9a8] hover:bg-[#3dff7a] hover:text-black cursor-pointer"
              title={t.popoverFocusKbdTitle}
            >
              [F2]
            </button>
          ) : (
            <span className="px-1 bg-[#3dff7a] text-black font-bold">KBD</span>
          )}
          <button
            type="button"
            onClick={() => onReturnToEditor(true)}
            className="text-[#6fa883] hover:text-[#ff5555] cursor-pointer px-1"
            title={t.popoverCloseTitle}
          >
            [×]
          </button>
        </div>
      </div>

      {/* Body */}
      <div className="p-2.5 space-y-2">
        {widget.type === 'degConv' && (
          <DegConvertPanel
            key={widget.id + widget.body}
            widget={widget}
            lang={lang}
            onApply={(replacement) =>
              replaceWidgetRef.current(widget.type, widget.occIndex, () => replacement)
            }
          />
        )}
        {widget.type === 'noteConv' && (
          <NoteConvertPanel
            key={widget.id + widget.body}
            widget={widget}
            lang={lang}
            onApply={(replacement) =>
              replaceWidgetRef.current(widget.type, widget.occIndex, () => replacement)
            }
          />
        )}
        {(widget.type === 'slider' || widget.type === 'numMethod') && (
          <>
            <div className="flex items-center justify-between text-[11px] text-[#6fa883]">
              <span>min: {widget.min}</span>
              <span className="text-[#ffb454] font-bold text-[13px]">{widget.val}</span>
              <span>max: {widget.max}</span>
            </div>

            {/* Interactive ncurses ASCII bar */}
            <div
              ref={barRef}
              onPointerDown={(e) => {
                e.preventDefault();
                setDragging(true);
                updateSliderByRatio(e.clientX);
              }}
              className="flex items-center gap-1 select-none cursor-ew-resize touch-none bg-[#020503] border border-[#193b24] px-1.5 py-2 sm:py-1"
              title={t.popoverAsciiDragTitle}
            >
              <span className="text-[#4a8a63]">[</span>
              <span className="text-[#3dff7a] tracking-tighter flex-1 text-center text-[13px] leading-none">
                {makeAsciiBar((widget.val - widget.min) / Math.max(1e-9, widget.max - widget.min), 24)}
              </span>
              <span className="text-[#4a8a63]">]</span>
            </div>

            {widget.type === 'numMethod' && widget.method === 'pan' && (
              <div className="grid grid-cols-3 gap-1 text-[10px]">
                {[
                  { label: 'L (0)', v: 0 },
                  { label: 'CENTER (0.5)', v: 0.5 },
                  { label: 'R (1)', v: 1 },
                ].map((preset) => (
                  <button
                    key={preset.v}
                    type="button"
                    onClick={() =>
                      replaceWidgetRef.current(widget.type, widget.occIndex, (fresh) =>
                        formatNumericReplacement(fresh, preset.v)
                      )
                    }
                    className={`py-0.5 border cursor-pointer ${
                      Math.abs(widget.val - preset.v) < 0.03
                        ? 'bg-[#3dff7a] text-black border-[#3dff7a] font-bold'
                        : 'border-[#1f5633] text-[#8be9a8] hover:border-[#3dff7a]'
                    }`}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            )}

            <div className="flex items-center justify-between gap-1.5 text-[11px]">
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => stepSlider(-1, false, true)}
                  className="px-1.5 py-0.5 border border-[#1f5633] text-[#8be9a8] hover:bg-[#3dff7a] hover:text-black cursor-pointer"
                >
                  [-10%]
                </button>
                <button
                  type="button"
                  onClick={() => stepSlider(-1, false)}
                  className="px-1.5 py-0.5 border border-[#1f5633] text-[#8be9a8] hover:bg-[#3dff7a] hover:text-black cursor-pointer"
                >
                  [◀]
                </button>
                <button
                  type="button"
                  onClick={() => stepSlider(1, false)}
                  className="px-1.5 py-0.5 border border-[#1f5633] text-[#8be9a8] hover:bg-[#3dff7a] hover:text-black cursor-pointer"
                >
                  [▶]
                </button>
                <button
                  type="button"
                  onClick={() => stepSlider(1, false, true)}
                  className="px-1.5 py-0.5 border border-[#1f5633] text-[#8be9a8] hover:bg-[#3dff7a] hover:text-black cursor-pointer"
                >
                  [+10%]
                </button>
              </div>
              <input
                type="number"
                step="any"
                value={numInput}
                onChange={(e) => {
                  setNumInput(e.target.value);
                  const n = parseFloat(e.target.value);
                  if (Number.isFinite(n)) {
                    replaceWidgetRef.current(widget.type, widget.occIndex, (fresh) =>
                      formatNumericReplacement(fresh, n)
                    );
                  }
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === 'Escape') {
                    e.preventDefault();
                    onReturnToEditor(e.key === 'Escape');
                  }
                }}
                className="w-20 bg-black border border-[#1f5633] px-1.5 py-0.5 text-right text-[#ffb454] outline-none focus:border-[#3dff7a]"
              />
            </div>

            <div className="text-[10px] text-[#4a6b55] border-t border-[#122b1b] pt-1">
              {t.popoverSliderFooter}
            </div>
          </>
        )}

        {widget.type === 'scale' && (
          <>
            <div className={`p-1 border ${scaleZone === 'root' ? 'border-[#3dff7a] bg-[#0a180f]' : 'border-[#153320]'}`}>
              <div className="flex items-center justify-between text-[10px] text-[#6fa883] mb-1">
                <span>{t.popoverScaleRoot}</span>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => {
                      const idx = (rootSemi(widget.root) + 11) % 12;
                      handleScaleChange(ROOT_OPTIONS[idx], widget.mode, widget.oct);
                    }}
                    className="px-1 border border-[#1f5633] hover:bg-[#3dff7a] hover:text-black cursor-pointer"
                  >
                    [-1]
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const idx = (rootSemi(widget.root) + 1) % 12;
                      handleScaleChange(ROOT_OPTIONS[idx], widget.mode, widget.oct);
                    }}
                    className="px-1 border border-[#1f5633] hover:bg-[#3dff7a] hover:text-black cursor-pointer"
                  >
                    [+1]
                  </button>
                </div>
              </div>
              <div className="grid grid-cols-6 gap-1">
                {ROOT_OPTIONS.map((r, i) => {
                  const active = rootSemi(widget.root) === i;
                  return (
                    <button
                      key={r}
                      type="button"
                      onClick={() => {
                        setScaleZone('root');
                        handleScaleChange(r, widget.mode, widget.oct);
                      }}
                      className={`py-1 sm:py-0.5 text-center border text-[11px] cursor-pointer ${
                        active
                          ? 'bg-[#3dff7a] text-black border-[#3dff7a] font-bold'
                          : 'border-[#193b24] text-[#c5d6c9] hover:border-[#3dff7a]'
                      }`}
                    >
                      {NOTE_NAMES[i]}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className={`flex items-center justify-between p-1 border ${scaleZone === 'oct' ? 'border-[#3dff7a] bg-[#0a180f]' : 'border-[#153320]'}`}>
              <div className="flex items-center gap-1">
                <span className="text-[10px] text-[#6fa883] mr-1">{t.popoverOct}</span>
                {[0, 1, 2, 3, 4, 5].map((o) => (
                  <button
                    key={o}
                    type="button"
                    onClick={() => {
                      setScaleZone('oct');
                      handleScaleChange(normalizeRoot(widget.root), widget.mode, o);
                    }}
                    className={`px-1.5 py-0.5 border text-[11px] cursor-pointer ${
                      widget.oct === o
                        ? 'bg-[#ffb454] text-black border-[#ffb454] font-bold'
                        : 'border-[#193b24] text-[#c5d6c9] hover:border-[#ffb454]'
                    }`}
                  >
                    {o}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={() => onAuditionScale(new Scale(widget.root, widget.mode, widget.oct))}
                className="px-2 py-0.5 border border-[#2b6e44] text-[#8be9fd] hover:bg-[#8be9fd] hover:text-black text-[10px] cursor-pointer"
                title={t.popoverAuditionTitle}
              >
                {t.popoverPlayBtn}
              </button>
            </div>

            <div className={`p-1 border ${scaleZone === 'mode' ? 'border-[#3dff7a] bg-[#0a180f]' : 'border-[#153320]'}`}>
              <div className="flex items-center justify-between gap-2 mb-1">
                <span className="text-[10px] text-[#6fa883]">{t.popoverScaleMode(SCALE_DEFS.length)}</span>
                <input
                  type="text"
                  value={modeFilter}
                  onChange={(e) => setModeFilter(e.target.value)}
                  placeholder={t.popoverFilterPlaceholder}
                  className="w-28 sm:w-32 bg-black border border-[#193b24] px-1.5 py-0.5 text-[11px] text-[#8be9a8] outline-none focus:border-[#3dff7a]"
                />
              </div>
              <div className="max-h-40 overflow-y-auto space-y-0.5 pr-1">
                {filteredScales.map((scDef) => {
                  const active = scDef.id === widget.mode;
                  const previewScale = new Scale(widget.root, scDef.id, widget.oct);
                  const noteStr = previewScale
                    .degrees()
                    .map((d) => d.name.replace(/-?\d+$/, ''))
                    .join(' ');
                  return (
                    <button
                      key={scDef.id}
                      type="button"
                      onClick={() => {
                        setScaleZone('mode');
                        handleScaleChange(normalizeRoot(widget.root), scDef.id, widget.oct);
                      }}
                      className={`w-full text-left px-1.5 py-1 sm:py-0.5 flex items-center justify-between gap-2 text-[11px] cursor-pointer ${
                        active
                          ? 'bg-[#3dff7a] text-black font-bold'
                          : 'hover:bg-[#102618] text-[#c5d6c9]'
                      }`}
                    >
                      <span className="truncate">
                        {active ? '► ' : '  '}
                        {scDef.id}
                      </span>
                      <span
                        className={`text-[10px] truncate ${
                          active ? 'text-black/80' : 'text-[#6fa883]'
                        }`}
                      >
                        {noteStr}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="text-[10px] text-[#4a6b55] border-t border-[#122b1b] pt-1">
              {t.popoverScaleFooter}
            </div>
          </>
        )}

        {widget.type === 'choose' && (
          <>
            <div className="space-y-0.5">
              {widget.opts.map((opt, idx) => {
                const active = idx === widget.idx;
                return (
                  <button
                    key={`${opt}-${idx}`}
                    type="button"
                    onClick={() =>
                      replaceWidgetRef.current(widget.type, widget.occIndex, (fresh) =>
                        fresh.type === 'choose'
                          ? `choose(${idx}, ${fresh.opts.map((o) => `"${o}"`).join(', ')})`
                          : ''
                      )
                    }
                    className={`w-full text-left px-2 py-1.5 sm:py-1 flex items-center justify-between text-[12px] cursor-pointer ${
                      active
                        ? 'bg-[#3dff7a] text-black font-bold'
                        : 'hover:bg-[#102618] text-[#c5d6c9]'
                    }`}
                  >
                    <span>
                      {active ? '(•)' : '( )'} {opt}
                    </span>
                    <span className={active ? 'text-black/70' : 'text-[#4a6b55]'}>[{idx + 1}]</span>
                  </button>
                );
              })}
            </div>
            <div className="text-[10px] text-[#4a6b55] border-t border-[#122b1b] pt-1">
              {t.popoverChooseFooter}
            </div>
          </>
        )}

        {widget.type === 'bpm' && (
          <>
            <div className="flex items-center justify-center gap-1.5 py-1">
              {[-10, -5, -1].map((delta) => (
                <button
                  key={delta}
                  type="button"
                  onClick={() =>
                    replaceWidgetRef.current(widget.type, widget.occIndex, (fresh) =>
                      fresh.type === 'bpm'
                        ? `bpm(${Math.max(40, Math.min(260, fresh.val + delta))})`
                        : ''
                    )
                  }
                  className="px-1.5 py-1 sm:py-0.5 border border-[#1f5633] text-[#8be9a8] hover:bg-[#3dff7a] hover:text-black cursor-pointer"
                >
                  [{delta}]
                </button>
              ))}
              <span className="px-3 py-0.5 bg-[#0a180f] border border-[#ffb454] text-[#ffb454] font-bold text-[14px]">
                {widget.val}
              </span>
              {[1, 5, 10].map((delta) => (
                <button
                  key={delta}
                  type="button"
                  onClick={() =>
                    replaceWidgetRef.current(widget.type, widget.occIndex, (fresh) =>
                      fresh.type === 'bpm'
                        ? `bpm(${Math.max(40, Math.min(260, fresh.val + delta))})`
                        : ''
                    )
                  }
                  className="px-1.5 py-1 sm:py-0.5 border border-[#1f5633] text-[#8be9a8] hover:bg-[#3dff7a] hover:text-black cursor-pointer"
                >
                  [+{delta}]
                </button>
              ))}
            </div>
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={handleTapTempo}
                className="flex-1 py-1.5 sm:py-1 border border-[#2b6e44] text-[#8be9fd] hover:bg-[#8be9fd] hover:text-black font-bold cursor-pointer"
              >
                [T] TAP TEMPO
              </button>
              <input
                type="number"
                min={40}
                max={260}
                value={numInput}
                onChange={(e) => {
                  setNumInput(e.target.value);
                  const n = parseInt(e.target.value, 10);
                  if (Number.isFinite(n) && n >= 40 && n <= 260) {
                    replaceWidgetRef.current(widget.type, widget.occIndex, () => `bpm(${n})`);
                  }
                }}
                className="w-20 bg-black border border-[#1f5633] px-1.5 py-1 text-right text-[#ffb454] outline-none focus:border-[#3dff7a]"
              />
            </div>
            <div className="text-[10px] text-[#4a6b55] border-t border-[#122b1b] pt-1">
              {t.popoverBpmFooter}
            </div>
          </>
        )}

        {(widget.type === 'chord' ||
          widget.type === 'inst' ||
          widget.type === 'amp' ||
          widget.type === 'cab' ||
          widget.type === 'pickup' ||
          widget.type === 'arp' ||
          widget.type === 'panDir') && (
          <>
            <div className="grid grid-cols-2 gap-1 max-h-56 overflow-y-auto pr-0.5">
              {getChoiceList(widget.type).map((item) => {
                const active = item === widget.val.toLowerCase();
                return (
                  <button
                    key={item}
                    type="button"
                    onClick={() =>
                      replaceWidgetRef.current(widget.type, widget.occIndex, (fresh) => {
                        if (fresh.type !== widget.type) return '';
                        if ('replaceValueOnly' in fresh && fresh.replaceValueOnly) {
                          return `"${item}"`;
                        }
                        const mName =
                          fresh.type === 'inst'
                            ? fresh.methodName ?? 'i'
                            : fresh.type === 'panDir'
                            ? 'pan'
                            : fresh.type;
                        return `.${'hidden' in fresh && fresh.hidden ? '_' : ''}${mName}("${item}")`;
                      })
                    }
                    className={`text-left px-2 py-1.5 sm:py-1 text-[11px] border cursor-pointer ${
                      active
                        ? 'bg-[#3dff7a] text-black border-[#3dff7a] font-bold'
                        : 'border-[#193b24] text-[#c5d6c9] hover:border-[#3dff7a]'
                    }`}
                  >
                    {active ? '► ' : '  '}
                    {item}
                  </button>
                );
              })}
            </div>
            <div className="text-[10px] text-[#4a6b55] border-t border-[#122b1b] pt-1">
              {t.popoverChoiceFooter}
            </div>
          </>
        )}

        {widget.type === 'voice' && (() => {
          const baseDefaults = getVoiceDefaultConfig(widget.val);
          const curParams = widget.voiceParams ?? {};
          const setVoiceParam = (key: VoiceNumericParamKey, raw: number, step: number, min: number, max: number) => {
            const snapped = key === 'unison' ? Math.round(raw) : Math.round(raw / step) * step;
            const clamped = Math.max(min, Math.min(max, Number(snapped.toFixed(4))));
            replaceWidgetRef.current('voice', widget.occIndex, (fresh) => {
              if (fresh.type !== 'voice') return '';
              const nextParams: Partial<Record<VoiceNumericParamKey, number>> = {
                ...(fresh.voiceParams ?? {}),
                [key]: clamped,
              };
              return formatVoiceCall(fresh.val, Boolean(fresh.useConst), nextParams, fresh.hidden);
            });
          };
          return (
            <>
              <div className="flex items-center justify-between gap-1 text-[10px]">
                <span className="text-[#6fa883] font-bold">
                  {t.popoverVoicePresetLabel}
                </span>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() =>
                      replaceWidgetRef.current('voice', widget.occIndex, (fresh) => {
                        if (fresh.type !== 'voice') return '';
                        return formatVoiceCall(fresh.val, !fresh.useConst, fresh.voiceParams, fresh.hidden);
                      })
                    }
                    className={`px-1.5 py-0.5 border cursor-pointer ${
                      widget.useConst
                        ? 'border-[#ffb454] text-[#ffb454] bg-[#2a1d06]'
                        : 'border-[#1f5633] text-[#8be9a8]'
                    }`}
                    title={t.popoverVoiceToggleConstTitle}
                  >
                    {widget.useConst ? widget.val.toUpperCase() : `"${widget.val}"`}
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      replaceWidgetRef.current('voice', widget.occIndex, (fresh) => {
                        if (fresh.type !== 'voice') return '';
                        return formatVoiceCall(fresh.val, Boolean(fresh.useConst), undefined, fresh.hidden);
                      })
                    }
                    className="px-1.5 py-0.5 border border-[#1f5633] text-[#8be9a8] hover:border-[#ffb454] hover:text-[#ffb454] cursor-pointer"
                  >
                    [RESET]
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-5 gap-1">
                {VOICE_ARCHETYPES.map((item) => {
                  const active = item === widget.val.toLowerCase();
                  return (
                    <button
                      key={item}
                      type="button"
                      onClick={() =>
                        replaceWidgetRef.current('voice', widget.occIndex, (fresh) => {
                          if (fresh.type !== 'voice') return '';
                          return formatVoiceCall(item, Boolean(fresh.useConst), fresh.voiceParams, fresh.hidden);
                        })
                      }
                      className={`text-center px-1 py-1 text-[10px] border cursor-pointer truncate ${
                        active
                          ? 'bg-[#3dff7a] text-black border-[#3dff7a] font-bold'
                          : 'border-[#193b24] text-[#c5d6c9] hover:border-[#3dff7a]'
                      }`}
                      title={item.toUpperCase()}
                    >
                      {widget.useConst ? item.toUpperCase() : item}
                    </button>
                  );
                })}
              </div>

              <div className="max-h-56 overflow-y-auto grid grid-cols-2 gap-1 pr-0.5 border-t border-[#122b1b] pt-1.5">
                {VOICE_PARAM_SPECS.map((sp) => {
                  const overrideVal = curParams[sp.key];
                  const isCustom =
                    overrideVal !== undefined && Math.abs(overrideVal - baseDefaults[sp.key]) > 1e-4;
                  const val = overrideVal ?? baseDefaults[sp.key];
                  const ratio = (val - sp.min) / Math.max(1e-9, sp.max - sp.min);
                  return (
                    <div
                      key={sp.key}
                      className={`flex items-center gap-1 px-1 py-0.5 border text-[10px] ${
                        isCustom
                          ? 'border-[#ffb454]/70 bg-[#141005]'
                          : 'border-[#153320] bg-[#040906]'
                      }`}
                      title={`${sp.key}: ${sp.min}..${sp.max} (def ${baseDefaults[sp.key]})`}
                    >
                      <span
                        className={`w-[58px] truncate shrink-0 ${
                          isCustom ? 'text-[#ffb454] font-bold' : 'text-[#8be9a8]'
                        }`}
                      >
                        {getVoiceParamLabel(sp, lang)}
                      </span>
                      <div
                        onPointerDown={(e) => {
                          e.preventDefault();
                          const rect = e.currentTarget.getBoundingClientRect();
                          const r = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
                          setVoiceParam(sp.key, sp.min + r * (sp.max - sp.min), sp.step, sp.min, sp.max);
                        }}
                        className="flex-1 text-center cursor-ew-resize select-none text-[#3dff7a] tracking-tighter leading-none"
                      >
                        {makeAsciiBar(ratio, 7)}
                      </div>
                      <button
                        type="button"
                        onClick={() => setVoiceParam(sp.key, val - sp.step, sp.step, sp.min, sp.max)}
                        className="text-[#6fa883] hover:text-[#3dff7a] px-0.5 cursor-pointer"
                      >
                        -
                      </button>
                      <span className="w-[32px] text-right tabular-nums text-[#ffb454] shrink-0">
                        {formatNumberForRange(val, sp.min, sp.max)}
                      </span>
                      <button
                        type="button"
                        onClick={() => setVoiceParam(sp.key, val + sp.step, sp.step, sp.min, sp.max)}
                        className="text-[#6fa883] hover:text-[#3dff7a] px-0.5 cursor-pointer"
                      >
                        +
                      </button>
                    </div>
                  );
                })}
              </div>
              <div className="text-[10px] text-[#4a6b55] border-t border-[#122b1b] pt-1">
                {t.popoverChoiceFooter}
              </div>
            </>
          );
        })()}

        {(widget.type === 'strum' ||
          widget.type === 'fnArp' ||
          widget.type === 'gallop' ||
          widget.type === 'chug' ||
          widget.type === 'seq') && (
          <>
            <div className="flex items-center gap-1.5">
              <span className="text-[10px] text-[#6fa883] shrink-0">
                {widget.type === 'strum' ? t.popoverStylePatternLabel : t.popoverStyleLabel}
              </span>
              <input
                type="text"
                value={styleInput}
                placeholder={
                  widget.type === 'strum'
                    ? t.popoverStrumPlaceholder
                    : widget.type === 'fnArp'
                    ? t.popoverArpPlaceholder
                    : t.popoverStylePlaceholder
                }
                onChange={(e) => {
                  const val = e.target.value;
                  setStyleInput(val);
                  if (!val.includes('"') && !val.includes('\n')) {
                    replaceWidgetRef.current(widget.type, widget.occIndex, (fresh) => {
                      if (fresh.type !== widget.type) return '';
                      return formatGenStyleCall(
                        fresh.fnName,
                        fresh.arg1,
                        val,
                        fresh.restArgs,
                        fresh.isMethod,
                        fresh.hidden,
                        fresh.replaceValueOnly
                      );
                    });
                  }
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === 'Escape') {
                    e.preventDefault();
                    onReturnToEditor(e.key === 'Escape');
                  }
                }}
                className="flex-1 bg-black border border-[#1f5633] px-1.5 py-0.5 text-[11px] text-[#ffb454] outline-none focus:border-[#3dff7a]"
              />
            </div>

            <div className="max-h-52 overflow-y-auto space-y-0.5 pr-1">
              {getGenStyleOptions(widget.type).map((opt) => {
                const active = opt.id === widget.val.trim().toLowerCase();
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => {
                      setStyleInput(opt.id);
                      replaceWidgetRef.current(widget.type, widget.occIndex, (fresh) => {
                        if (fresh.type !== widget.type) return '';
                        return formatGenStyleCall(
                          fresh.fnName,
                          fresh.arg1,
                          opt.id,
                          fresh.restArgs,
                          fresh.isMethod,
                          fresh.hidden,
                          fresh.replaceValueOnly
                        );
                      });
                    }}
                    className={`w-full text-left px-1.5 py-1 sm:py-0.5 flex items-center justify-between gap-2 text-[11px] cursor-pointer ${
                      active
                        ? 'bg-[#3dff7a] text-black font-bold'
                        : 'hover:bg-[#102618] text-[#c5d6c9]'
                    }`}
                  >
                    <span className="shrink-0">
                      {active ? '► ' : '  '}
                      {opt.id}
                    </span>
                    {opt.preview && (
                      <span
                        className={`text-[10px] truncate ${
                          active ? 'text-black/80' : 'text-[#6fa883]'
                        }`}
                      >
                        {opt.preview}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>

            <div className="text-[10px] text-[#4a6b55] border-t border-[#122b1b] pt-1">
              {widget.type === 'strum'
                ? t.popoverStrumFooter
                : widget.type === 'fnArp'
                ? t.popoverArpFooter
                : t.popoverStyleFooter}
            </div>
          </>
        )}
      </div>
    </div>
  );
};
