import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CodeEditor } from './components/CodeEditor';
import { HeaderBar } from './components/HeaderBar';
import { HelpModal } from './components/HelpModal';
import { JamPanel } from './components/JamPanel';
import { TimelineBar } from './components/TimelineBar';
import { ShareDialog } from './components/ShareDialog';
import { ShareResult, buildShare, readShareHash } from './engine/share';
import { TrackControlAction, TrackInspector } from './components/TrackInspector';
import { DjConsolePanel } from './components/DjConsole';
import { DjConsole } from './engine/djConsole';
import { DjController } from './engine/djController';
import { AudioEngine, AudioPerfStats, LoopRange } from './engine/audio';
import {
  ArrangePattern,
  AutoModConfig,
  CodeSection,
  GhostBinding,
  ResolvedTrackState,
  SongTimeline,
  Track,
  TrackControlItem,
  evaluateCode,
  formatChordNameFromMidis,
  formatChordNotesSummary,
  formatNumberForRange,
  formatSliderCall,
  isPlainSectionMap,
  noteTokenMidi,
  parseNoteToken,
  resolveTokenMidis,
  scanTrackControls,
  splitSections,
} from './engine/dsl';
import { buildDynamicParamGhostHtml, buildGhostLineHtml } from './engine/highlight';
import { Pat } from './engine/miniNotation';
import {
  PRESETS,
  PRESET_INDEX,
  PRESET_SEGMENTS,
  PresetIndexEntry,
  PresetSegment,
  renderPresetCode,
} from './engine/presets';
import { Scale, midiToName } from './engine/scales';
import {
  DomSyncCache,
  createDomSyncCache,
  renderStudioVisualFrame,
} from './engine/studioLoop';
import { I18N, Lang, SUPPORTED_LANGS, loadSavedLang, saveLang } from './i18n';

const LS_KEYS = {
  code: 'tc_code_v1',
  preset: 'tc_preset_v1',
  masterVol: 'tc_master_vol_v1',
  bufSec: 'tc_buf_sec_v1',
  autoPopup: 'tc_auto_popup_v1',
} as const;

const JAM_LOW_KEYS: Record<string, number> = {
  z: 0, s: 1, x: 2, d: 3, c: 4, v: 5, g: 6, b: 7, h: 8, n: 9, j: 10, m: 11,
};
const JAM_HIGH_KEYS: Record<string, number> = {
  q: 12, '2': 13, w: 14, '3': 15, e: 16, r: 17, '5': 18, t: 19, '6': 20, y: 21, '7': 22, u: 23,
};

// fetch is blocked on file:// (single-file HTML build) - the embedded presets are used then.
const CAN_FETCH = typeof location !== 'undefined' && location.protocol !== 'file:';

function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  window.setTimeout(() => {
    a.remove();
    URL.revokeObjectURL(url);
  }, 10000);
}

export default function App() {
  const [lang, setLang] = useState<Lang>(() => loadSavedLang());
  const [presetList, setPresetList] = useState<PresetIndexEntry[]>(() => PRESET_INDEX);
  const [presetId, setPresetId] = useState<string>(() => {
    try {
      return localStorage.getItem(LS_KEYS.preset) || PRESET_INDEX[0].id;
    } catch {
      return PRESET_INDEX[0].id;
    }
  });
  const [code, setCode] = useState<string>(() => {
    try {
      const saved = localStorage.getItem(LS_KEYS.code);
      if (saved) return saved;
    } catch {
      /* ignore */
    }
    const initId = PRESET_INDEX[0].id;
    return renderPresetCode(PRESET_SEGMENTS[initId], loadSavedLang());
  });
  const [loadedPresetBaseCode, setLoadedPresetBaseCode] = useState<string>('');
  const [sections, setSections] = useState<CodeSection[]>([]);
  const [tracks, setTracks] = useState<Track[]>([]);
  const [bindings, setBindings] = useState<GhostBinding[]>([]);
  const [playing, setPlaying] = useState(false);
  const [paused, setPaused] = useState(false);
  const [currentBpm, setCurrentBpm] = useState(156);
  const [meter, setMeter] = useState<[number, number]>([4, 4]);
  const [songLoopBars, setSongLoopBars] = useState<number | null>(null);
  const [timeline, setTimeline] = useState<SongTimeline | null>(null);
  const [currentBarIndex, setCurrentBarIndex] = useState(0);
  const [fastBarSig, setFastBarSig] = useState('');
  const [keyShift, setKeyShift] = useState(0);
  const [autoPopup, setAutoPopup] = useState<boolean>(() => {
    try {
      const raw = localStorage.getItem(LS_KEYS.autoPopup);
      return raw === null ? true : raw === '1';
    } catch {
      return true;
    }
  });
  const [bufSec, setBufSec] = useState<number>(() => {
    try {
      const raw = localStorage.getItem(LS_KEYS.bufSec);
      const n = raw !== null && raw.trim() !== '' ? Number(raw) : NaN;
      return Number.isFinite(n) && n > 0 ? n : 5;
    } catch {
      return 5;
    }
  });
  const [masterVol, setMasterVol] = useState<number>(() => {
    try {
      const raw = localStorage.getItem(LS_KEYS.masterVol);
      const n = raw !== null && raw.trim() !== '' ? Number(raw) : NaN;
      return Number.isFinite(n) && n >= 0 && n <= 1.5 ? n : 0.75;
    } catch {
      return 0.75;
    }
  });
  const [soloTracks, setSoloTracks] = useState<Set<string>>(() => new Set());
  const [loopRange, setLoopRange] = useState<LoopRange | null>(null);
  const [exportingWav, setExportingWav] = useState(false);
  const [recording, setRecording] = useState(false);
  const [recSec, setRecSec] = useState(0);
  const [jamOpen, setJamOpen] = useState(false);
  const [jamTrackName, setJamTrackName] = useState('');
  const [jamOct, setJamOct] = useState(3);
  const [jamActiveMidis, setJamActiveMidis] = useState<Set<number>>(() => new Set());
  const [jamHistory, setJamHistory] = useState<string[]>([]);
  const [mobileTab, setMobileTab] = useState<'editor' | 'tracks' | 'dj'>('editor');
  // Desktop: the left column shows either the code or the DJ console.
  const [leftTab, setLeftTab] = useState<'code' | 'dj'>('code');
  const [midiStatus, setMidiStatus] = useState(() => I18N[loadSavedLang()].midiUnsupported);
  const [showHelp, setShowHelp] = useState(false);
  const [shareResult, setShareResult] = useState<ShareResult | null>(null);
  const [showPerf, setShowPerf] = useState(false);
  const [perfSnap, setPerfSnap] = useState<{
    audio: AudioPerfStats;
    fps: number;
    rafAvgMs: number;
    rafMaxMs: number;
    slowFrames: number;
    evalMs: number;
  } | null>(null);
  const [statusText, setStatusText] = useState(() => I18N[loadSavedLang()].statusReady);

  const t = I18N[lang];
  const langRef = useRef<Lang>(lang);
  langRef.current = lang;

  const audioRef = useRef<AudioEngine | null>(null);
  const tracksRef = useRef<Track[]>([]);
  const bindingsRef = useRef<GhostBinding[]>([]);
  const modRef = useRef<AutoModConfig | null>(null);
  const meterRef = useRef<[number, number]>([4, 4]);
  const songLoopRef = useRef<number | null>(null);
  const timelineRef = useRef<SongTimeline | null>(null);
  const soloTracksRef = useRef<Set<string>>(soloTracks);
  soloTracksRef.current = soloTracks;
  const loopRangeRef = useRef<LoopRange | null>(loopRange);
  loopRangeRef.current = loopRange;
  const curBarRef = useRef<number>(0);
  const fastBarSigRef = useRef<string>('');
  const keyShiftRef = useRef<number>(0);
  const codeRef = useRef<string>(code);
  codeRef.current = code;
  const loadedPresetBaseCodeRef = useRef<string>(loadedPresetBaseCode);
  loadedPresetBaseCodeRef.current = loadedPresetBaseCode;
  const loadedPresetSegmentsRef = useRef<PresetSegment[] | null>(
    PRESET_SEGMENTS[presetId] ?? PRESET_SEGMENTS[PRESETS[0].id]
  );
  const evalLastMsRef = useRef<number>(0);
  const uiPerfRef = useRef<{
    lastFrameTs: number;
    fps: number;
    rafSumMs: number;
    rafCount: number;
    rafMaxMs: number;
    slowFrames: number;
  }>({
    lastFrameTs: 0,
    fps: 0,
    rafSumMs: 0,
    rafCount: 0,
    rafMaxMs: 0,
    slowFrames: 0,
  });
  const editorWrapRef = useRef<HTMLDivElement>(null);
  const inspectorWrapRef = useRef<HTMLDivElement>(null);
  const prevGhostLinesRef = useRef<Map<number, string>>(new Map());
  const scopeRef = useRef<HTMLCanvasElement>(null);
  const meterFillRef = useRef<HTMLDivElement>(null);
  const clipLedRef = useRef<HTMLSpanElement>(null);
  const statRef = useRef<HTMLSpanElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const jumpToOffsetRef = useRef<((offset: number) => void) | null>(null);
  const domCacheRef = useRef<DomSyncCache>(createDomSyncCache());

  if (!audioRef.current) {
    audioRef.current = new AudioEngine();
  }
  const djRef = useRef<DjConsole | null>(null);
  if (!djRef.current) djRef.current = new DjConsole();

  // The DJ console keeps working (committing queued changes on bar boundaries) even when its tab is hidden.
  useEffect(() => {
    const audio = audioRef.current!;
    const dj = djRef.current!;
    audio.setDj(dj);
    const ctl = new DjController(dj, audio);
    ctl.start();
    return () => {
      ctl.stop();
      audio.setDj(null);
    };
  }, []);

  const handleBufSecChange = useCallback((nextSec: number) => {
    setBufSec(nextSec);
    audioRef.current?.setLookaheadSec(nextSec);
    try {
      localStorage.setItem(LS_KEYS.bufSec, String(nextSec));
    } catch {
      /* ignore */
    }
  }, []);

  const handleMasterVolChange = useCallback((nextVol: number) => {
    const clamped = Math.max(0, Math.min(1.5, nextVol));
    setMasterVol(clamped);
    audioRef.current?.setMasterVolume(clamped);
    try {
      localStorage.setItem(LS_KEYS.masterVol, String(clamped));
    } catch {
      /* ignore */
    }
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(LS_KEYS.autoPopup, autoPopup ? '1' : '0');
    } catch {
      /* ignore */
    }
  }, [autoPopup]);

  useEffect(() => {
    document.documentElement.lang = lang;
    saveLang(lang);
    const cache = domCacheRef.current;
    cache.prevNowText.clear();
    cache.prevStatText = '';
    cache.dirty = true;
    const lt = I18N[lang];
    setStatusText((prev) => {
      if (SUPPORTED_LANGS.some((l) => I18N[l].statusReady === prev)) return lt.statusReady;
      if (SUPPORTED_LANGS.some((l) => I18N[l].statusPlay === prev)) return lt.statusPlay;
      if (SUPPORTED_LANGS.some((l) => I18N[l].statusStop === prev)) return lt.statusStop;
      if (SUPPORTED_LANGS.some((l) => I18N[l].statusReset === prev)) return lt.statusReset;
      return prev;
    });
  }, [lang]);

  useEffect(() => {
    const cache = domCacheRef.current;
    cache.dirty = true;
    if (mobileTab === 'tracks') {
      requestAnimationFrame(() => {
        for (const item of cache.canvasByBlock.values()) {
          const w = item.cv.clientWidth;
          if (w > 0 && item.width !== w) item.width = w;
        }
        for (const item of cache.fretCanvasByBlock.values()) {
          const w = item.cv.clientWidth;
          if (w > 0 && item.width !== w) item.width = w;
        }
        cache.dirty = true;
      });
    }
  }, [mobileTab]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      try {
        localStorage.setItem(LS_KEYS.code, code);
        localStorage.setItem(LS_KEYS.preset, presetId);
      } catch {
        /* ignore */
      }
    }, 180);
    return () => clearTimeout(timer);
  }, [code, presetId]);

  const runEval = useCallback((src: string) => {
    const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const res = evaluateCode(src, tracksRef.current);
    evalLastMsRef.current =
      (typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0;
    tracksRef.current = res.tracks;
    bindingsRef.current = res.bindings;
    modRef.current = res.mod;
    meterRef.current = [res.meterNum, res.meterDen];
    songLoopRef.current = res.songLoopBars;
    timelineRef.current = res.timeline;
    setSections(res.sections);
    setTracks(res.tracks);
    setBindings(res.bindings);
    setMeter((prev) =>
      prev[0] === res.meterNum && prev[1] === res.meterDen ? prev : [res.meterNum, res.meterDen]
    );
    setSongLoopBars(res.songLoopBars);
    setTimeline(res.timeline);
    const audio = audioRef.current;
    if (audio) {
      audio.setMeter(res.meterNum, res.meterDen);
      if (res.bpm !== null) {
        audio.setBpm(res.bpm);
        setCurrentBpm(audio.bpm);
      }
      if (audio.playing) {
        audio.rescheduleAhead(0.08);
      }
    }
  }, []);

  const handleLangChange = useCallback(
    (nextLang: Lang) => {
      const segs = loadedPresetSegmentsRef.current;
      langRef.current = nextLang;
      setLang(nextLang);
      if (segs) {
        const nextBase = renderPresetCode(segs, nextLang);
        const wasClean = codeRef.current === loadedPresetBaseCodeRef.current;
        loadedPresetBaseCodeRef.current = nextBase;
        setLoadedPresetBaseCode(nextBase);
        if (wasClean) {
          codeRef.current = nextBase;
          setCode(nextBase);
          runEval(nextBase);
        }
      }
    },
    [runEval]
  );

  const fetchPresetSegments = useCallback(async (entry: PresetIndexEntry): Promise<PresetSegment[]> => {
    try {
      if (!CAN_FETCH) throw new Error('file://');
      const res = await fetch(`${import.meta.env.BASE_URL}presets/${entry.file}`);
      if (res.ok) {
        const data = (await res.json()) as PresetSegment[];
        if (Array.isArray(data) && data.length > 0) return data;
      }
    } catch {
      /* fallback below */
    }
    return PRESET_SEGMENTS[entry.id] ?? PRESET_SEGMENTS[PRESETS[0].id];
  }, []);

  const loadPresetFile = useCallback(
    async (entry: PresetIndexEntry, preserveSavedCode?: string | null) => {
      const segments = await fetchPresetSegments(entry);
      const baseTxt = renderPresetCode(segments, langRef.current);
      const activeTxt =
        preserveSavedCode && preserveSavedCode.trim().length > 0 ? preserveSavedCode : baseTxt;
      audioRef.current?.pruneChains();
      djRef.current?.reset();
      const emptySolo = new Set<string>();
      setSoloTracks(emptySolo);
      soloTracksRef.current = emptySolo;
      audioRef.current?.setSoloTracks(emptySolo);
      setLoopRange(null);
      loopRangeRef.current = null;
      audioRef.current?.setLoopRange(null);

      loadedPresetSegmentsRef.current = segments;
      loadedPresetBaseCodeRef.current = baseTxt;
      codeRef.current = activeTxt;
      setPresetId(entry.id);
      setLoadedPresetBaseCode(baseTxt);
      setCode(activeTxt);
      runEval(activeTxt);
    },
    [fetchPresetSegments, runEval]
  );

  // Dynamically load /presets/index.json and restore saved code/settings from localStorage
  useEffect(() => {
    const audio = audioRef.current!;
    audio.setProviders(
      () => tracksRef.current,
      () => modRef.current,
      (msg) => setStatusText(msg)
    );
    audio.setMasterVolume(masterVol);
    audio.setLookaheadSec(bufSec);

    let savedCode: string | null = null;
    let savedPresetId: string | null = null;
    try {
      savedCode = localStorage.getItem(LS_KEYS.code);
      savedPresetId = localStorage.getItem(LS_KEYS.preset);
    } catch {
      /* ignore */
    }

    let cancelled = false;
    (async () => {
      // A shared link (#song=...) replaces the saved code; the hash is dropped so a reload keeps later edits.
      if (window.location.hash.startsWith('#song=')) {
        const shared = await readShareHash(window.location.hash);
        try {
          window.history.replaceState(null, '', window.location.pathname + window.location.search);
        } catch {
          /* ignore */
        }
        if (shared && shared.trim()) {
          savedCode = shared;
          codeRef.current = shared;
          setCode(shared);
          setStatusText(I18N[langRef.current].shareLoaded);
        } else {
          setStatusText(I18N[langRef.current].shareBroken);
        }
      }
      try {
        if (!CAN_FETCH) throw new Error('file://');
        const res = await fetch(`${import.meta.env.BASE_URL}presets/index.json`);
        if (res.ok) {
          const list = (await res.json()) as PresetIndexEntry[];
          if (!cancelled && Array.isArray(list) && list.length > 0) {
            setPresetList(list);
            const initial = (savedPresetId && list.find((p) => p.id === savedPresetId)) || list[0];
            await loadPresetFile(initial, savedCode);
            return;
          }
        }
      } catch {
        // fallback to embedded preset
      }
      if (!cancelled) {
        const fallback = PRESET_INDEX.find((p) => p.id === savedPresetId) ?? PRESET_INDEX[0];
        const segs = PRESET_SEGMENTS[fallback.id] ?? PRESET_SEGMENTS[PRESETS[0].id];
        loadedPresetSegmentsRef.current = segs;
        const baseTxt = renderPresetCode(segs, langRef.current);
        loadedPresetBaseCodeRef.current = baseTxt;
        setLoadedPresetBaseCode(baseTxt);
        runEval(codeRef.current);
      }
    })();

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleShare = useCallback(async () => {
    const base = `${window.location.origin}${window.location.pathname}`;
    setShareResult(await buildShare(codeRef.current, base));
  }, []);

  const handleCodeChange = useCallback(
    (next: string) => {
      codeRef.current = next;
      setCode(next);
      runEval(next);
    },
    [runEval]
  );

  const handleResetPreset = useCallback(() => {
    if (!loadedPresetBaseCode) return;
    audioRef.current?.pruneChains();
    handleCodeChange(loadedPresetBaseCode);
    setStatusText(I18N[langRef.current].statusReset);
    domCacheRef.current.dirty = true;
  }, [loadedPresetBaseCode, handleCodeChange]);

  const handleUpdateControl = useCallback(
    (secIndex: number, method: string, occIndex: number, action: TrackControlAction) => {
      const cur = codeRef.current;
      const secs = splitSections(cur);
      const sec = secs[secIndex];
      if (!sec) return;

      const controls = scanTrackControls(sec.text, sec.startOffset);
      const ctrl = controls.find((c) => c.method === method && c.occIndex === occIndex);
      if (!ctrl) return;

      let next: string | null = null;
      if (action.kind === 'toggleHide') {
        const targetPrefix = ctrl.hidden ? `.${ctrl.method}` : `._${ctrl.method}`;
        next = cur.slice(0, ctrl.dotStart) + targetPrefix + cur.slice(ctrl.methodEnd);
      } else if (ctrl.isDynamic) {
        return;
      } else if (action.kind === 'setRatio' && ctrl.kind === 'number') {
        const nextVal = ctrl.min + Math.max(0, Math.min(1, action.ratio)) * (ctrl.max - ctrl.min);
        const clamped = Math.max(ctrl.min, Math.min(ctrl.max, nextVal));
        const rep = ctrl.isSliderCall
          ? formatSliderCall(clamped, ctrl.min, ctrl.max)
          : formatNumberForRange(clamped, ctrl.min, ctrl.max);
        next = cur.slice(0, ctrl.valueStart) + rep + cur.slice(ctrl.valueEnd);
      } else if (action.kind === 'step' && ctrl.kind === 'number') {
        const isInt = ctrl.method === 'oct';
        const step = isInt
          ? action.dir
          : action.dir * (ctrl.max - ctrl.min) * (action.fine ? 0.008 : 0.035);
        const clamped = Math.max(ctrl.min, Math.min(ctrl.max, ctrl.val + step));
        const rep = ctrl.isSliderCall
          ? formatSliderCall(clamped, ctrl.min, ctrl.max)
          : formatNumberForRange(clamped, ctrl.min, ctrl.max);
        next = cur.slice(0, ctrl.valueStart) + rep + cur.slice(ctrl.valueEnd);
      } else if (
        action.kind === 'choiceStep' &&
        ctrl.kind === 'choice' &&
        ctrl.choices &&
        ctrl.choices.length > 0
      ) {
        const idx = Math.max(0, ctrl.choices.indexOf(ctrl.strVal));
        const nextChoice =
          ctrl.choices[(idx + action.dir + ctrl.choices.length) % ctrl.choices.length];
        const formatted = ctrl.useConst ? nextChoice.toUpperCase() : `"${nextChoice}"`;
        next = cur.slice(0, ctrl.valueStart) + formatted + cur.slice(ctrl.valueEnd);
      }

      if (next !== null && next !== cur) {
        handleCodeChange(next);
      }
    },
    [handleCodeChange]
  );

  const handleRun = useCallback(async () => {
    runEval(codeRef.current);
    const audio = audioRef.current!;
    await audio.start();
    setPlaying(true);
    setPaused(false);
    setStatusText(I18N[langRef.current].statusPlay);
    domCacheRef.current.dirty = true;
  }, [runEval]);

  const handlePauseToggle = useCallback(async () => {
    const audio = audioRef.current!;
    if (audio.playing) {
      const c = audio.pause();
      setPlaying(false);
      setPaused(true);
      const b = Math.floor(c) + 1;
      setCurrentBarIndex(Math.max(0, b - 1));
      curBarRef.current = Math.max(0, b - 1);
      setStatusText(I18N[langRef.current].statusPauseBar(b));
      domCacheRef.current.dirty = true;
    } else if (paused) {
      runEval(codeRef.current);
      await audio.start();
      setPlaying(true);
      setPaused(false);
      setStatusText(I18N[langRef.current].statusPlay);
      domCacheRef.current.dirty = true;
    }
  }, [paused, runEval]);

  const handleStop = useCallback(() => {
    audioRef.current?.stop();
    setPlaying(false);
    setPaused(false);
    setKeyShift(0);
    keyShiftRef.current = 0;
    const resetBar = loopRangeRef.current ? Math.max(0, loopRangeRef.current.startBar - 1) : 0;
    setCurrentBarIndex(resetBar);
    curBarRef.current = resetBar;
    setStatusText(I18N[langRef.current].statusStop);
    domCacheRef.current.dirty = true;
  }, []);

  const handleScrubBar = useCallback((bar1Based: number) => {
    const b = Math.max(1, Math.round(bar1Based));
    const audio = audioRef.current!;
    if (!audio.playing && !audio.paused) {
      audio.paused = true;
      audio.pausedCyc = b - 1;
      setPaused(true);
    } else {
      audio.seekToBar(b);
    }
    curBarRef.current = b - 1;
    setCurrentBarIndex(b - 1);
    if (!audio.playing) {
      setStatusText(I18N[langRef.current].statusPauseBar(b));
    }
    domCacheRef.current.dirty = true;
  }, []);

  const handleSeekSection = useCallback(
    async (startBar: number) => {
      runEval(codeRef.current);
      const audio = audioRef.current!;
      if (!audio.playing) {
        await audio.start(startBar - 1);
        setPlaying(true);
        setPaused(false);
      } else {
        audio.seekToBar(startBar);
      }
      curBarRef.current = startBar - 1;
      setCurrentBarIndex(startBar - 1);
      domCacheRef.current.dirty = true;
    },
    [runEval]
  );

  const handleToggleLoopSection = useCallback((startBar: number, endBar: number) => {
    const cur = loopRangeRef.current;
    const isSame = cur && cur.startBar === startBar && cur.endBar === endBar;
    const next: LoopRange | null = isSame ? null : { startBar, endBar };
    setLoopRange(next);
    loopRangeRef.current = next;
    audioRef.current?.setLoopRange(next);
    if (next) {
      curBarRef.current = next.startBar - 1;
      setCurrentBarIndex(next.startBar - 1);
    }
    domCacheRef.current.dirty = true;
  }, []);

  const handleClearLoop = useCallback(() => {
    setLoopRange(null);
    loopRangeRef.current = null;
    audioRef.current?.setLoopRange(null);
    domCacheRef.current.dirty = true;
  }, []);

  const handleToggleSolo = useCallback((trackName: string) => {
    const next = new Set(soloTracksRef.current);
    if (next.has(trackName)) next.delete(trackName);
    else next.add(trackName);
    setSoloTracks(next);
    soloTracksRef.current = next;
    audioRef.current?.setSoloTracks(next);
    domCacheRef.current.dirty = true;
  }, []);

  const handleClearSolo = useCallback(() => {
    const next = new Set<string>();
    setSoloTracks(next);
    soloTracksRef.current = next;
    audioRef.current?.setSoloTracks(next);
    domCacheRef.current.dirty = true;
  }, []);

  useEffect(() => {
    if (!recording) return;
    const id = window.setInterval(() => {
      const elapsed = audioRef.current?.getRecordingElapsedSec() ?? 0;
      setRecSec(Math.floor(elapsed));
    }, 250);
    return () => window.clearInterval(id);
  }, [recording]);

  const handleToggleRecord = useCallback(async () => {
    const audio = audioRef.current;
    if (!audio) return;
    const lt = I18N[langRef.current];
    if (!recording) {
      const ok = await audio.startRecording();
      if (ok) {
        setRecording(true);
        setRecSec(0);
        setStatusText(lt.statusRecStart);
      }
      return;
    }
    const elapsed = Math.max(1, Math.round(audio.getRecordingElapsedSec()));
    const blob = audio.stopRecording();
    setRecording(false);
    setRecSec(0);
    if (blob) {
      triggerBlobDownload(blob, `${presetId || 'kolacz'}_live.wav`);
      setStatusText(lt.statusRecOk(elapsed));
    } else {
      setStatusText(lt.statusRecEmpty);
    }
  }, [recording, presetId]);

  const handleExportWav = useCallback(async () => {
    if (exportingWav) return;
    setExportingWav(true);
    const lt = I18N[langRef.current];
    setStatusText(lt.statusWavRender);
    try {
      runEval(codeRef.current);
      const lr = loopRangeRef.current;
      const startBar1 = lr ? lr.startBar : 1;
      const bars = lr
        ? lr.endBar - lr.startBar + 1
        : timelineRef.current?.totalBars ?? songLoopRef.current ?? 8;
      const blob = await audioRef.current!.renderOfflineWav({
        tracks: tracksRef.current,
        mod: modRef.current,
        startBar1,
        bars,
        bpm: audioRef.current!.bpm,
        meterNum: meterRef.current[0],
        meterDen: meterRef.current[1],
        masterVolume: masterVol,
        soloNames: soloTracksRef.current,
      });
      const suffix = lr ? `_bars${lr.startBar}-${lr.endBar}` : '';
      triggerBlobDownload(blob, `${presetId || 'kolacz'}${suffix}.wav`);
      setStatusText(I18N[langRef.current].statusWavOk(bars));
    } catch (err) {
      console.error('[WAV export]', err);
      setStatusText(I18N[langRef.current].statusWavErr);
    } finally {
      setExportingWav(false);
    }
  }, [exportingWav, masterVol, presetId, runEval]);

  const handlePresetChange = useCallback(
    (nextId: string) => {
      const entry = presetList.find((p) => p.id === nextId);
      if (entry) loadPresetFile(entry);
    },
    [presetList, loadPresetFile]
  );

  const handleAddTrack = useCallback(() => {
    const count = tracksRef.current.length + 1;
    const snippet = `\n$TRK${count}: s("hh*8").gain(slider(0.35, 0, 1))\n`;
    const next = codeRef.current.replace(/\s*$/, '') + '\n' + snippet;
    handleCodeChange(next);
    setMobileTab('editor');
    requestAnimationFrame(() => {
      jumpToOffsetRef.current?.(next.length - 1);
    });
  }, [handleCodeChange]);

  const handleOpenTxt = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        audioRef.current?.pruneChains();
        handleCodeChange(reader.result);
        setStatusText(I18N[langRef.current].statusLoadFile(file.name));
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const handleSaveTxt = () => {
    const blob = new Blob([codeRef.current], { type: 'text/plain;charset=utf-8' });
    triggerBlobDownload(blob, `${presetId || 'song'}.txt`);
  };

  const handleToggleMute = useCallback(
    (secIndex: number) => {
      const cur = codeRef.current;
      const sec = splitSections(cur)[secIndex];
      if (!sec) return;
      const replaced = sec.text.replace(
        /(^|\n)(\s*)(_?)\$/m,
        (_m, a, w, u) => `${a}${w}${u ? '' : '_'}$`
      );
      if (replaced !== sec.text) {
        const next = cur.slice(0, sec.startOffset) + replaced + cur.slice(sec.endOffset);
        handleCodeChange(next);
      }
    },
    [handleCodeChange]
  );

  const handleJumpToLine = useCallback((offset: number) => {
    setMobileTab('editor');
    requestAnimationFrame(() => {
      jumpToOffsetRef.current?.(offset);
    });
  }, []);

  const handleAuditionScale = useCallback((sc: Scale) => {
    audioRef.current?.auditionScale(sc);
  }, []);

  const jamTrack = useMemo(() => {
    const found = tracks.find((t) => t.name === jamTrackName);
    if (found) return found;
    return tracks.find((t) => t.kind === 'note') ?? tracks[0] ?? null;
  }, [tracks, jamTrackName]);

  useEffect(() => {
    if (jamTrack && jamTrack.name !== jamTrackName) {
      setJamTrackName(jamTrack.name);
    }
  }, [jamTrack, jamTrackName]);

  const triggerJamMidi = useCallback(
    (midi: number) => {
      const tr =
        tracksRef.current.find((t) => t.name === jamTrackName) ??
        tracksRef.current.find((t) => t.kind === 'note') ??
        tracksRef.current[0];
      if (!tr || !audioRef.current) return;
      const barK = curBarRef.current;
      const st = tr.resolveAtBar(barK);
      const playSt = st.active ? st : { ...st, active: true };
      audioRef.current.auditionNote(tr, playSt, midi, 0.42);
      const tok = midiToName(midi).toLowerCase();
      setJamHistory((prev) => [...prev.slice(-15), tok]);
      setJamActiveMidis((prev) => {
        const next = new Set(prev);
        next.add(midi);
        return next;
      });
      window.setTimeout(() => {
        setJamActiveMidis((prev) => {
          if (!prev.has(midi)) return prev;
          const next = new Set(prev);
          next.delete(midi);
          return next;
        });
      }, 240);
    },
    [jamTrackName]
  );

  useEffect(() => {
    if (!jamOpen) return;
    const onJamKey = (e: KeyboardEvent) => {
      if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
      const tag = (document.activeElement?.tagName || '').toLowerCase();
      if (tag === 'textarea' || tag === 'input' || tag === 'select') return;
      const k = e.key.toLowerCase();
      if (k === '-' || k === '_') {
        e.preventDefault();
        setJamOct((o) => Math.max(1, o - 1));
        return;
      }
      if (k === '=' || k === '+') {
        e.preventDefault();
        setJamOct((o) => Math.min(6, o + 1));
        return;
      }
      const off = JAM_LOW_KEYS[k] ?? JAM_HIGH_KEYS[k];
      if (off !== undefined) {
        e.preventDefault();
        triggerJamMidi(jamOct * 12 + 12 + off);
      }
    };
    window.addEventListener('keydown', onJamKey);
    return () => window.removeEventListener('keydown', onJamKey);
  }, [jamOpen, jamOct, triggerJamMidi]);

  useEffect(() => {
    if (!jamOpen) return;
    const lt = I18N[lang];
    if (typeof navigator.requestMIDIAccess !== 'function') {
      setMidiStatus(lt.midiUnsupported);
      return;
    }
    let cancelled = false;
    let accessRef: MIDIAccess | null = null;

    const bindInputs = () => {
      if (!accessRef || cancelled) return;
      let count = 0;
      accessRef.inputs.forEach((inp) => {
        count++;
        inp.onmidimessage = (ev) => {
          const d = ev.data;
          if (!d || d.length < 3) return;
          const status = d[0] & 0xf0;
          const note = d[1];
          const vel = d[2];
          if (status === 0x90 && vel > 0) {
            triggerJamMidi(note);
          }
        };
      });
      const curLt = I18N[langRef.current];
      setMidiStatus(count > 0 ? curLt.midiDevices(count) : curLt.midiNoDevices);
    };

    navigator
      .requestMIDIAccess()
      .then((access) => {
        if (cancelled) return;
        accessRef = access;
        bindInputs();
        access.onstatechange = bindInputs;
      })
      .catch(() => {
        if (!cancelled) setMidiStatus(I18N[langRef.current].midiBlocked);
      });

    return () => {
      cancelled = true;
      if (accessRef) {
        accessRef.onstatechange = null;
        accessRef.inputs.forEach((inp) => {
          inp.onmidimessage = null;
        });
      }
    };
  }, [jamOpen, triggerJamMidi, lang]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
        e.preventDefault();
        handleRun();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [handleRun]);

  useEffect(() => {
    if (!showPerf) return;
    const sample = () => {
      const audio = audioRef.current;
      if (!audio) return;
      const u = uiPerfRef.current;
      setPerfSnap({
        audio: audio.getPerfStats(),
        fps: u.fps,
        rafAvgMs: u.rafCount > 0 ? u.rafSumMs / u.rafCount : 0,
        rafMaxMs: u.rafMaxMs,
        slowFrames: u.slowFrames,
        evalMs: evalLastMsRef.current,
      });
    };
    sample();
    const id = window.setInterval(sample, 250);
    return () => clearInterval(id);
  }, [showPerf]);

  const handleResetPerf = useCallback(() => {
    audioRef.current?.resetPerfStats();
    uiPerfRef.current.rafSumMs = 0;
    uiPerfRef.current.rafCount = 0;
    uiPerfRef.current.rafMaxMs = 0;
    uiPerfRef.current.slowFrames = 0;
    const audio = audioRef.current;
    if (audio) {
      setPerfSnap({
        audio: audio.getPerfStats(),
        fps: uiPerfRef.current.fps,
        rafAvgMs: 0,
        rafMaxMs: 0,
        slowFrames: 0,
        evalMs: evalLastMsRef.current,
      });
    }
  }, []);

  const controlsBySec = useMemo(() => {
    const map = new Map<number, TrackControlItem[]>();
    for (const sec of sections) {
      map.set(sec.index, scanTrackControls(sec.text, sec.startOffset, sec.startLine));
    }
    return map;
  }, [sections]);

  const ghostLines = useMemo(() => {
    const map = new Map<number, string>();
    if (bindings.length === 0) {
      if (prevGhostLinesRef.current.size === 0) return prevGhostLinesRef.current;
      prevGhostLinesRef.current = map;
      return map;
    }

    const trackByBlock = new Map<number, Track>();
    const trackBySource = new Map<unknown, Track>();
    const resolvedByBlock = new Map<number, ResolvedTrackState>();

    const audioCyc = playing || paused ? audioRef.current?.cyc() ?? null : null;
    const baseCyc = audioCyc !== null && audioCyc >= 0 ? audioCyc : currentBarIndex;

    for (const tr of tracks) {
      trackByBlock.set(tr.block, tr);
      const st = tr.resolveAtBar(
        tr.fastVal !== 1 && playing ? Math.floor(baseCyc * tr.fastVal) : currentBarIndex
      );
      resolvedByBlock.set(tr.block, st);
      const prevLinked = trackBySource.get(tr.source);
      if (!prevLinked || (st.active && !resolvedByBlock.get(prevLinked.block)?.active)) {
        trackBySource.set(tr.source, tr);
      }
    }

    const makeChordLabelMapper = (tr: Track, st: ResolvedTrackState) => {
      if (tr.kind !== 'note' || !tr.hasChordConfig() || tr.needsScale()) return undefined;
      return (tok: string, evT0: number): string | null => {
        const p = parseNoteToken(tok, tr.parseMode);
        if (!p) return null;
        const m = noteTokenMidi(p, st.sc, keyShift, st.oct);
        if (m === null) return null;
        const evChord = tr.hasDynamicChord() ? tr.resolveEventChord(st, evT0) : st.chord;
        if (!evChord && !p.chordQuality) return null;
        const midis = resolveTokenMidis(st.sc, st.oct, evChord, p.deg, m, keyShift, p);
        const name = formatChordNameFromMidis(midis, m, evChord, p);
        const arrow = p.strum === 'D' ? '↓' : p.strum === 'U' ? '↑' : '';
        return `${name}${arrow}`;
      };
    };

    for (const b of bindings) {
      if (!b.showGhost || map.has(b.line)) continue;

      if (b.kind === 'track' && b.trackBlock !== undefined) {
        const tr = trackByBlock.get(b.trackBlock);
        const st = resolvedByBlock.get(b.trackBlock);
        if (!tr || !st) continue;
        const needsScale = tr.needsScale();
        const mapTokenLabel = makeChordLabelMapper(tr, st);
        if (st.active && st.pat) {
          const isDynamicSrc =
            isPlainSectionMap(tr.source) ||
            typeof tr.source === 'function' ||
            tr.source instanceof ArrangePattern;
          const label = isDynamicSrc && st.sectionName !== 'main' ? st.sectionName : undefined;
          map.set(
            b.line,
            buildGhostLineHtml(st.pat, st.localCycle, { label, mapTokenLabel, needsScale, trackBlock: tr.block })
          );
        } else if (tr.main) {
          map.set(
            b.line,
            buildGhostLineHtml(tr.main, 0, { gatedOff: true, mapTokenLabel, needsScale })
          );
        }
      } else if (b.kind === 'mapKey') {
        const tr =
          b.trackBlock !== undefined ? trackByBlock.get(b.trackBlock) : trackBySource.get(b.value);
        const st = tr ? resolvedByBlock.get(tr.block) : undefined;
        let isCurrentKey = false;
        if (tr && st && st.active && isPlainSectionMap(tr.source)) {
          const srcMap = tr.source;
          if (st.sectionName in srcMap) {
            isCurrentKey = b.mapKey === st.sectionName;
          } else if ('_' in srcMap) {
            isCurrentKey = b.mapKey === '_';
          } else if ('default' in srcMap) {
            isCurrentKey = b.mapKey === 'default';
          }
        }
        const mapSt =
          isCurrentKey && st
            ? st
            : tr && b.mapKey
            ? tr.resolveAtSection(b.mapKey, 0)
            : st;
        const mapTokenLabel = tr && mapSt ? makeChordLabelMapper(tr, mapSt) : undefined;
        const needsScale = tr?.needsScale();
        if (b.value instanceof Pat) {
          map.set(
            b.line,
            buildGhostLineHtml(b.value, isCurrentKey && st ? st.localCycle : 0, {
              gatedOff: tr ? !isCurrentKey : false,
              mapTokenLabel,
              needsScale,
            })
          );
        } else if (typeof b.value === 'function' && isCurrentKey && st?.pat) {
          map.set(
            b.line,
            buildGhostLineHtml(st.pat, st.localCycle, {
              mapTokenLabel,
              needsScale,
              trackBlock: tr?.block,
            })
          );
        }
      } else if (b.kind === 'var' || b.kind === 'fn') {
        const linkedTr = trackBySource.get(b.value);
        const needsScale = linkedTr?.needsScale();
        if (linkedTr) {
          const st = resolvedByBlock.get(linkedTr.block);
          const mapTokenLabel = st ? makeChordLabelMapper(linkedTr, st) : undefined;
          if (st?.active && st.pat) {
            map.set(
              b.line,
              buildGhostLineHtml(st.pat, st.localCycle, {
                mapTokenLabel,
                needsScale,
                trackBlock: linkedTr.block,
              })
            );
            continue;
          }
        }
        if (b.value instanceof Pat) {
          map.set(b.line, buildGhostLineHtml(b.value, 0, { gatedOff: !!linkedTr, needsScale }));
        } else if (b.value instanceof ArrangePattern) {
          const res = b.value.resolveAt(currentBarIndex + 1, currentBarIndex);
          if (res.pat) {
            map.set(
              b.line,
              buildGhostLineHtml(res.pat, res.localCycle, { gatedOff: !!linkedTr, needsScale })
            );
          }
        } else if (isPlainSectionMap(b.value)) {
          const secName = timeline?.atBar(currentBarIndex + 1).name ?? 'intro';
          const candidate =
            b.value[secName] ?? b.value['_'] ?? b.value['default'] ?? Object.values(b.value)[0];
          if (candidate instanceof Pat) {
            map.set(b.line, buildGhostLineHtml(candidate, 0, { label: secName, needsScale }));
          }
        } else if (linkedTr?.main) {
          map.set(b.line, buildGhostLineHtml(linkedTr.main, 0, { gatedOff: true, needsScale }));
        }
      }
    }

    const escHtml = (s: string) =>
      s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

    for (const sec of sections) {
      const tr = trackByBlock.get(sec.index);
      const st = resolvedByBlock.get(sec.index);
      if (!tr || !st) continue;
      const ctrls = controlsBySec.get(sec.index) ?? [];
      for (const ctrl of ctrls) {
        if (ctrl.isDynamic) {
          const vis = tr.resolveControlVisual(st, ctrl.method, 0, 0, '');
          const dynHtml = buildDynamicParamGhostHtml({
            block: tr.block,
            method: ctrl.method,
            kind: ctrl.kind,
            min: ctrl.min,
            max: ctrl.max,
            initVal: vis.numVal ?? ctrl.val,
            initStr: vis.strVal ?? ctrl.strVal,
            exprPreview: ctrl.exprPreview,
            gatedOff: !st.active || tr.needsScale(),
          });
          const prev = map.get(ctrl.line);
          map.set(ctrl.line, prev ? `${prev}  ${dynHtml}` : dynHtml);
        }

        if (ctrl.method === 'chord' && tr.kind === 'note' && !tr.needsScale()) {
          const previewPat = st.active && st.pat ? st.pat : tr.main;
          const previewCycle = st.active && st.pat ? st.localCycle : 0;
          const ev = previewPat?.events(previewCycle).find((e) => !e.isRest);
          if (ev) {
            const parsed = parseNoteToken(ev.tok, tr.parseMode);
            if (parsed) {
              const baseM = noteTokenMidi(parsed, st.sc, keyShift, st.oct);
              const evChord = tr.hasDynamicChord() ? tr.resolveEventChord(st, ev.t0) : st.chord;
              if (baseM !== null && (evChord || parsed.chordQuality)) {
                const midis = resolveTokenMidis(
                  st.sc,
                  st.oct,
                  evChord,
                  parsed.deg,
                  baseM,
                  keyShift,
                  parsed
                );
                const chordName = formatChordNameFromMidis(midis, baseM, evChord, parsed);
                const notesSummary = formatChordNotesSummary(midis);
                if (chordName && notesSummary) {
                  const gatedCls = !st.active ? ' ghost-gated' : '';
                  const notesHtml = `<span class="ghost-expand${gatedCls}"><span class="ghost-prefix">↳ [<span data-chord-live="${tr.block}">${escHtml(chordName)}: ${escHtml(notesSummary)}</span>]</span></span>`;
                  const prev = map.get(ctrl.line);
                  map.set(ctrl.line, prev ? `${prev}  ${notesHtml}` : notesHtml);
                }
              }
            }
          }
        }
      }
    }

    const prevMap = prevGhostLinesRef.current;
    if (map.size === prevMap.size) {
      let same = true;
      for (const [k, v] of map) {
        if (prevMap.get(k) !== v) {
          same = false;
          break;
        }
      }
      if (same) return prevMap;
    }
    prevGhostLinesRef.current = map;
    return map;
  }, [bindings, sections, controlsBySec, tracks, timeline, currentBarIndex, playing, paused, fastBarSig, keyShift]);

  // Rebuild token & dynamic-param DOM cache whenever sections, tracks, or expanded ghost lines change
  useEffect(() => {
    const cache = domCacheRef.current;
    for (const el of cache.activeTkEls) {
      el.classList.remove('on');
    }
    cache.activeTkEls.clear();
    cache.tkById.clear();
    cache.dynDotsByKey.clear();
    cache.dynValsByKey.clear();
    cache.dynChoicesByKey.clear();
    cache.chordLiveByBlock.clear();
    cache.prevChordLiveText.clear();
    cache.prevDynDotTransform.clear();
    cache.prevDynValText.clear();
    cache.prevDynChoiceText.clear();
    cache.prevTokenSig = '';
    cache.dirty = true;

    const edRoot = editorWrapRef.current ?? document;
    const insRoot = inspectorWrapRef.current ?? document;

    edRoot.querySelectorAll<HTMLElement>('.tk[data-id]').forEach((el) => {
      const id = el.dataset.id;
      if (!id) return;
      let list = cache.tkById.get(id);
      if (!list) {
        list = [];
        cache.tkById.set(id, list);
      }
      list.push(el);
    });

    const addDynDot = (el: HTMLElement) => {
      const key = el.dataset.dynDot;
      if (!key) return;
      const min = Number(el.dataset.min ?? 0);
      const max = Number(el.dataset.max ?? 1);
      let list = cache.dynDotsByKey.get(key);
      if (!list) {
        list = [];
        cache.dynDotsByKey.set(key, list);
      }
      list.push({ el, min, max });
    };
    edRoot.querySelectorAll<HTMLElement>('[data-dyn-dot]').forEach(addDynDot);
    insRoot.querySelectorAll<HTMLElement>('[data-dyn-dot]').forEach(addDynDot);

    const addDynVal = (el: HTMLElement) => {
      const key = el.dataset.dynVal;
      if (!key) return;
      let list = cache.dynValsByKey.get(key);
      if (!list) {
        list = [];
        cache.dynValsByKey.set(key, list);
      }
      list.push(el);
    };
    edRoot.querySelectorAll<HTMLElement>('[data-dyn-val]').forEach(addDynVal);
    insRoot.querySelectorAll<HTMLElement>('[data-dyn-val]').forEach(addDynVal);

    const addDynChoice = (el: HTMLElement) => {
      const key = el.dataset.dynChoice;
      if (!key) return;
      let list = cache.dynChoicesByKey.get(key);
      if (!list) {
        list = [];
        cache.dynChoicesByKey.set(key, list);
      }
      list.push(el);
    };
    edRoot.querySelectorAll<HTMLElement>('[data-chord-live]').forEach((el) => {
      const blk = Number(el.dataset.chordLive);
      if (!Number.isFinite(blk)) return;
      let list = cache.chordLiveByBlock.get(blk);
      if (!list) {
        list = [];
        cache.chordLiveByBlock.set(blk, list);
      }
      list.push(el);
    });
    edRoot.querySelectorAll<HTMLElement>('[data-dyn-choice]').forEach(addDynChoice);
    insRoot.querySelectorAll<HTMLElement>('[data-dyn-choice]').forEach(addDynChoice);
  }, [sections, tracks, ghostLines]);

  // Rebuild scale chip, dict-entry DOM caches & canvas ResizeObserver ONLY when sections/tracks change
  useEffect(() => {
    const cache = domCacheRef.current;
    for (const el of cache.activeDictEls) {
      el.classList.remove('on');
    }
    cache.activeDictEls.clear();
    cache.dicts.clear();
    cache.prevDictSig = '';
    cache.degByKey.clear();
    cache.activeDegEls.clear();
    cache.canvasByBlock.clear();
    cache.fretCanvasByBlock.clear();
    cache.fretPrevHitByBlock.clear();
    cache.nowByBlock.clear();
    cache.prevNowText.clear();
    cache.prevDegSig = '';
    cache.prevStatText = '';
    cache.dirty = true;

    const edRoot = editorWrapRef.current ?? document;
    const insRoot = inspectorWrapRef.current ?? document;

    edRoot.querySelectorAll<HTMLElement>('.dict-entry[data-dict]').forEach((el) => {
      const raw = el.dataset.dict;
      if (!raw) return;
      const c1 = raw.indexOf(':');
      const c2 = raw.indexOf(':', c1 + 1);
      if (c1 < 0 || c2 < 0) return;
      const bi = Number(raw.slice(0, c1));
      const dictId = raw.slice(0, c2);
      const key = raw.slice(c2 + 1);
      let entry = cache.dicts.get(dictId);
      if (!entry) {
        entry = { bi, keys: new Map() };
        cache.dicts.set(dictId, entry);
      }
      let list = entry.keys.get(key);
      if (!list) {
        list = [];
        entry.keys.set(key, list);
      }
      list.push(el);
    });

    insRoot.querySelectorAll<HTMLElement>('.deg-chip[data-deg]').forEach((el) => {
      const key = el.dataset.deg;
      if (!key) return;
      let list = cache.degByKey.get(key);
      if (!list) {
        list = [];
        cache.degByKey.set(key, list);
      }
      list.push(el);
    });

    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const cv = entry.target as HTMLCanvasElement;
        const blkRoll = cv.dataset.rollBlock;
        const blkFret = cv.dataset.fretBlock;
        const w = Math.round(entry.contentRect.width);
        if (w <= 0) continue;
        if (blkRoll !== undefined) {
          const item = cache.canvasByBlock.get(Number(blkRoll));
          if (item && item.width !== w) {
            item.width = w;
            item.bgKey = '';
            cache.dirty = true;
          }
        } else if (blkFret !== undefined) {
          const item = cache.fretCanvasByBlock.get(Number(blkFret));
          if (item && item.width !== w) {
            item.width = w;
            cache.dirty = true;
          }
        }
      }
    });

    insRoot.querySelectorAll<HTMLCanvasElement>('canvas[data-roll-block]').forEach((cv) => {
      const blk = Number(cv.dataset.rollBlock);
      const w = cv.clientWidth || 320;
      cache.canvasByBlock.set(blk, { cv, ctx: cv.getContext('2d'), width: w });
      ro.observe(cv);
    });

    insRoot.querySelectorAll<HTMLCanvasElement>('canvas[data-fret-block]').forEach((cv) => {
      const blk = Number(cv.dataset.fretBlock);
      const w = cv.clientWidth || 320;
      cache.fretCanvasByBlock.set(blk, { cv, ctx: cv.getContext('2d'), width: w });
      ro.observe(cv);
    });

    insRoot.querySelectorAll<HTMLElement>('[data-now-block]').forEach((el) => {
      const blk = Number(el.dataset.nowBlock);
      cache.nowByBlock.set(blk, el);
    });

    return () => {
      ro.disconnect();
    };
  }, [sections, tracks]);

  // Throttled animation loop using cached DOM maps (0 querySelector & 0 layout reflows per frame)
  useEffect(() => {
    let rafId = 0;
    let fc = 0;
    let wasPlaying = false;
    const nf = new Float32Array(1024);
    const scopeBuf = new Uint8Array(1024);

    const frame = () => {
      rafId = requestAnimationFrame(frame);
      const frameStart = typeof performance !== 'undefined' ? performance.now() : Date.now();
      const up = uiPerfRef.current;
      if (up.lastFrameTs > 0) {
        const gap = frameStart - up.lastFrameTs;
        if (gap > 0 && gap < 500) {
          const instFps = 1000 / gap;
          up.fps = up.fps > 0 ? up.fps * 0.88 + instFps * 0.12 : instFps;
        }
      }
      up.lastFrameTs = frameStart;

      try {
        const audio = audioRef.current;
        if (!audio) return;

        const cache = domCacheRef.current;
        const isPlaying = audio.playing;
        if (wasPlaying && !isPlaying) {
          cache.dirty = true;
        }
        wasPlaying = isPlaying;

        fc++;
        const c = audio.cyc();
        const shift = audio.keyShift;
        if (shift !== keyShiftRef.current) {
          keyShiftRef.current = shift;
          setKeyShift(shift);
        }

        const rawBar = c !== null && c >= 0 ? Math.floor(c) : 0;
        if (rawBar !== curBarRef.current) {
          curBarRef.current = rawBar;
          setCurrentBarIndex(rawBar);
        }

        if (isPlaying && audio.an && fc % 30 === 0) {
          audio.an.getFloatTimeDomainData(nf);
          for (let i = 0; i < nf.length; i++) {
            if (!Number.isFinite(nf[i])) {
              audio.resetAudio();
              break;
            }
          }
        }

        if (meterFillRef.current && clipLedRef.current) {
          const { peak, clip } = isPlaying ? audio.getMeterLevel() : { peak: 0, clip: false };
          const pct = Math.min(100, Math.round(peak * 100));
          meterFillRef.current.style.width = `${pct}%`;
          meterFillRef.current.style.backgroundColor =
            peak >= 0.92 ? '#ff5555' : peak >= 0.72 ? '#ffb454' : '#3dff7a';
          if (clip) {
            clipLedRef.current.style.backgroundColor = '#ff3333';
            clipLedRef.current.style.color = '#ffffff';
            clipLedRef.current.style.borderColor = '#ff5555';
          } else {
            clipLedRef.current.style.backgroundColor = '#08120c';
            clipLedRef.current.style.color = '#355741';
            clipLedRef.current.style.borderColor = '#193d25';
          }
        }

        if (!isPlaying && !cache.dirty) return;
        if (isPlaying && !cache.dirty && fc % 2 !== 0) return;
        cache.dirty = false;

        renderStudioVisualFrame({
          audio,
          cache,
          curTracks: tracksRef.current,
          bindings: bindingsRef.current,
          soloSet: soloTracksRef.current,
          meter: meterRef.current,
          songLoopBars: songLoopRef.current,
          timeline: timelineRef.current,
          loopRange: loopRangeRef.current,
          lang: langRef.current,
          c,
          cc: c !== null && c >= 0 ? c : 0,
          shift,
          isPlaying,
          fastBarSig: fastBarSigRef.current,
          onFastBarSig: (sig) => {
            fastBarSigRef.current = sig;
            setFastBarSig(sig);
          },
          scopeCanvas: scopeRef.current,
          statEl: statRef.current,
          scopeBuf,
        });
      } finally {
        const frameCost =
          (typeof performance !== 'undefined' ? performance.now() : Date.now()) - frameStart;
        up.rafCount++;
        up.rafSumMs += frameCost;
        if (frameCost > up.rafMaxMs) up.rafMaxMs = frameCost;
        if (frameCost > 16) up.slowFrames++;
      }
    };

    rafId = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(rafId);
  }, []);

  const isDirtyPreset =
    loadedPresetBaseCode.length > 0 && code !== loadedPresetBaseCode;
  const totalScrubBars = timeline?.totalBars ?? songLoopBars ?? 16;
  const scrubBar1 = Math.max(
    1,
    Math.min(
      totalScrubBars,
      ((currentBarIndex % totalScrubBars) + totalScrubBars) % totalScrubBars + 1
    )
  );
  const jamNotes = useMemo(() => {
    const startMidi = jamOct * 12 + 12;
    return Array.from({ length: 24 }, (_, i) => ({
      midi: startMidi + i,
      label: midiToName(startMidi + i),
      isSharp: midiToName(startMidi + i).includes('#'),
    }));
  }, [jamOct]);

  return (
    <div className="crt-scanlines h-dvh w-screen flex flex-col bg-[#040705] text-[#c5d6c9] overflow-hidden">
      <HeaderBar
        lang={lang}
        playing={playing}
        paused={paused}
        presetId={presetId}
        presetList={presetList}
        isDirtyPreset={isDirtyPreset}
        exportingWav={exportingWav}
        recording={recording}
        recSec={recSec}
        loopRange={loopRange}
        jamOpen={jamOpen}
        bufSec={bufSec}
        autoPopup={autoPopup}
        showPerf={showPerf}
        masterVol={masterVol}
        currentBpm={currentBpm}
        meter={meter}
        songLoopBars={songLoopBars}
        statusText={statusText}
        fileInputRef={fileInputRef}
        meterFillRef={meterFillRef}
        clipLedRef={clipLedRef}
        scopeRef={scopeRef}
        statRef={statRef}
        onRun={handleRun}
        onPauseToggle={handlePauseToggle}
        onStop={handleStop}
        onPresetChange={handlePresetChange}
        onResetPreset={handleResetPreset}
        onAddTrack={handleAddTrack}
        onOpenTxt={handleOpenTxt}
        onSaveTxt={handleSaveTxt}
        onShare={handleShare}
        onExportWav={handleExportWav}
        onToggleRecord={handleToggleRecord}
        onToggleJam={() => setJamOpen((v) => !v)}
        onBufSecChange={handleBufSecChange}
        onToggleAutoPopup={() => setAutoPopup((v) => !v)}
        onLangChange={handleLangChange}
        onTogglePerf={() => setShowPerf((v) => !v)}
        onShowHelp={() => setShowHelp(true)}
        onMasterVolChange={handleMasterVolChange}
      />

      {/* Collapsible Live Performance Profiler Bar */}
      {showPerf && perfSnap && (
        <div className="shrink-0 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-2 lg:px-3 py-1 border-b border-[#193d25] bg-[#030a06] text-[10px] font-mono tabular-nums">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5">
            <span className="text-[#3dff7a] font-bold">PERF</span>
            <span
              className={
                perfSnap.audio.tickMaxMs > 20 || perfSnap.audio.overrunCount > 0
                  ? 'text-[#ff5555]'
                  : perfSnap.audio.tickMaxMs > 8
                  ? 'text-[#ffb454]'
                  : 'text-[#8be9a8]'
              }
            >
              AUDIO tick: avg {perfSnap.audio.tickAvgMs.toFixed(2)}ms · max {perfSnap.audio.tickMaxMs.toFixed(2)}ms ({perfSnap.audio.overrunCount} overruns)
            </span>
            <span className="text-[#8be9fd]">
              NODES: {perfSnap.audio.liveSources} src / {perfSnap.audio.scheduledHandles} hnd · {perfSnap.audio.chainsCount} chn · q={perfSnap.audio.pendingQueue}
            </span>
            <span className="text-[#c5d6c9]">
              CACHE: str={perfSnap.audio.strings} · crv={perfSnap.audio.curves} · cab={perfSnap.audio.cabs} · {(perfSnap.audio.sampleRate / 1000).toFixed(1)}kHz
              {perfSnap.audio.baseLatencyMs > 0
                ? ` · lat ${(perfSnap.audio.baseLatencyMs + perfSnap.audio.outputLatencyMs).toFixed(0)}ms`
                : ''}
            </span>
            <span
              className={
                perfSnap.rafMaxMs > 16 || perfSnap.slowFrames > 0
                  ? 'text-[#ffb454]'
                  : 'text-[#8be9a8]'
              }
            >
              UI: {Math.round(perfSnap.fps)}fps · raf {perfSnap.rafAvgMs.toFixed(2)}/{perfSnap.rafMaxMs.toFixed(2)}ms ({perfSnap.slowFrames} slow) · eval {perfSnap.evalMs.toFixed(1)}ms
            </span>
          </div>
          <button
            type="button"
            onClick={handleResetPerf}
            className="px-1.5 py-0 border border-[#255c38] text-[#8be9fd] hover:bg-[#8be9fd] hover:text-black cursor-pointer shrink-0"
          >
            {t.perfResetLabel}
          </button>
        </div>
      )}

      <TimelineBar
        lang={lang}
        timeline={timeline}
        playing={playing}
        paused={paused}
        loopRange={loopRange}
        scrubBar1={scrubBar1}
        totalScrubBars={totalScrubBars}
        onSeekSection={handleSeekSection}
        onToggleLoopSection={handleToggleLoopSection}
        onClearLoop={handleClearLoop}
        onScrubBar={handleScrubBar}
      />

      {jamOpen && (
        <JamPanel
          lang={lang}
          tracks={tracks}
          jamTrack={jamTrack}
          jamOct={jamOct}
          scrubBar1={scrubBar1}
          jamNotes={jamNotes}
          jamActiveMidis={jamActiveMidis}
          midiStatus={midiStatus}
          jamHistory={jamHistory}
          onTrackChange={setJamTrackName}
          onOctChange={setJamOct}
          onTriggerMidi={triggerJamMidi}
          onCopyRiff={() => {
            navigator.clipboard?.writeText(jamHistory.join(' ')).catch(() => {});
            setStatusText(t.statusRiffCopied);
          }}
          onClearHistory={() => setJamHistory([])}
        />
      )}

      <main className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-[minmax(0,1.45fr)_minmax(340px,0.95fr)] gap-1.5 p-1 lg:p-1.5 overflow-hidden">
        <div className={`${mobileTab === 'tracks' ? 'hidden' : 'flex'} lg:flex flex-col min-h-0 h-full overflow-hidden`}>
          <div className="hidden lg:flex shrink-0 text-[11px] font-bold border border-b-0 border-[#193d25] bg-[#040906]">
            {(['code', 'dj'] as const).map((id) => (
              <button
                key={id}
                type="button"
                onClick={() => setLeftTab(id)}
                className={`px-3 py-1 cursor-pointer ${
                  leftTab === id ? 'bg-[#3dff7a] text-black' : 'text-[#8be9a8] hover:text-[#3dff7a]'
                }`}
              >
                {id === 'code' ? t.tabEditor : t.tabDj}
              </button>
            ))}
          </div>
          <div
            ref={editorWrapRef}
            className={`${mobileTab === 'editor' ? 'block' : 'hidden'} ${
              leftTab === 'code' ? 'lg:block' : 'lg:hidden'
            } flex-1 min-h-0 overflow-hidden`}
          >
            <CodeEditor
              code={code}
              sections={sections}
              ghostLines={ghostLines}
              autoPopup={autoPopup}
              lang={lang}
              onChange={handleCodeChange}
              onRun={handleRun}
              onAuditionScale={handleAuditionScale}
              jumpToOffsetRef={jumpToOffsetRef}
              dj={djRef.current!}
            />
          </div>
          <div
            className={`${mobileTab === 'dj' ? 'block' : 'hidden'} ${
              leftTab === 'dj' ? 'lg:block' : 'lg:hidden'
            } flex-1 min-h-0 overflow-hidden`}
          >
            <DjConsolePanel
              lang={lang}
              dj={djRef.current!}
              tracks={tracks}
              sections={sections}
              timeline={timeline}
              currentBarIndex={currentBarIndex}
              currentBpm={currentBpm}
              playing={playing}
              visible={mobileTab === 'dj' || leftTab === 'dj'}
            />
          </div>
        </div>
        <div
          ref={inspectorWrapRef}
          className={`${
            mobileTab === 'tracks' ? 'block' : 'hidden lg:block'
          } min-h-0 h-full overflow-hidden`}
        >
          <TrackInspector
            dj={djRef.current!}
            sections={sections}
            tracks={tracks}
            keyShift={keyShift}
            currentBarIndex={currentBarIndex}
            soloTracks={soloTracks}
            lang={lang}
            onToggleMute={handleToggleMute}
            onToggleSolo={handleToggleSolo}
            onClearSolo={handleClearSolo}
            onJumpToLine={handleJumpToLine}
            onUpdateControl={handleUpdateControl}
          />
        </div>
      </main>

      {/* Mobile 2-tab switcher (thumb zone) */}
      <nav className="lg:hidden shrink-0 grid grid-cols-3 border-t border-[#193d25] bg-[#040906] h-11 text-[12px] font-bold">
        <button
          type="button"
          onClick={() => setMobileTab('editor')}
          className={`flex items-center justify-center gap-1.5 border-r border-[#193d25] cursor-pointer ${
            mobileTab === 'editor'
              ? 'bg-[#3dff7a] text-black'
              : 'text-[#8be9a8] hover:text-[#3dff7a]'
          }`}
        >
          <span>{t.tabEditor}</span>
        </button>
        <button
          type="button"
          onClick={() => setMobileTab('tracks')}
          className={`flex items-center justify-center gap-1.5 border-r border-[#193d25] cursor-pointer ${
            mobileTab === 'tracks'
              ? 'bg-[#3dff7a] text-black'
              : 'text-[#8be9a8] hover:text-[#3dff7a]'
          }`}
        >
          <span>{t.tabTracks}</span>
          <span
            className={`text-[10px] px-1 border ${
              mobileTab === 'tracks'
                ? 'border-black/40 text-black'
                : 'border-[#255c38] text-[#ffb454]'
            }`}
          >
            {tracks.length}
          </span>
        </button>
        <button
          type="button"
          onClick={() => setMobileTab('dj')}
          className={`flex items-center justify-center gap-1.5 cursor-pointer ${
            mobileTab === 'dj' ? 'bg-[#3dff7a] text-black' : 'text-[#8be9a8] hover:text-[#3dff7a]'
          }`}
        >
          <span>{t.tabDj}</span>
        </button>
      </nav>

      {/* Desktop keyboard legend footer */}
      <footer className="hidden lg:flex shrink-0 flex-wrap items-center justify-between gap-x-4 gap-y-0.5 px-3 py-1 bg-[#3dff7a] text-black text-[11px] font-bold">
        <div className="flex flex-wrap items-center gap-x-3">
          <span>
            <code className="bg-black/15 px-1">Ctrl+Enter</code> {t.footerRun}
          </span>
          <span>
            <code className="bg-black/15 px-1">Ctrl+Space</code> {t.footerAutocomplete}
          </span>
          <span>
            <code className="bg-black/15 px-1">F2 / Ctrl+E</code> {t.footerEditWidget}
          </span>
          <span>
            <code className="bg-black/15 px-1">Alt+←/→</code> {t.footerNudge}
          </span>
          <span>
            <code className="bg-black/15 px-1">Alt+M</code> {t.footerMute}
          </span>
        </div>
        <span className="text-black/80 font-normal">
          {t.footerRightHint}
        </span>
      </footer>

      {shareResult && <ShareDialog lang={lang} result={shareResult} onClose={() => setShareResult(null)} />}
      {showHelp && <HelpModal lang={lang} onClose={() => setShowHelp(false)} />}
    </div>
  );
}
