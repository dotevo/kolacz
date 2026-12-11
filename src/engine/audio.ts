import type { DjConsole } from './djConsole';
import { slidePathKeys } from './articulation';
import {
  AudioPerfStats,
  AudioVoiceHost,
  BassChain,
  DrumTrackChain,
  GuitarChain,
  LoopRange,
  NoteArticulation,
  OutBus,
  QueuedEvent,
  ScheduledNoteHandle,
  SynthChain,
  TrackChain,
} from './audioTypes';
import {
  buildImpulseBuffer,
  buildMasterSoftClipCurve,
  buildPeriodicWaves,
  getOrBuildDriveCurve,
} from './audioWaves';
import { playDrumVoice } from './audioDrums';
import { CHORD_SYMBOL_INTERVALS } from './dslCatalog';
import { playGuitarVoice, playMelodicOrBassVoice } from './audioInstruments';
import {
  ARP_PATTERNS,
  AutoModConfig,
  ResolvedTrackState,
  StrumDir,
  Track,
  TrackParams,
  noteTokenMidi,
  parseNoteToken,
  resolveTokenMidis,
  slideFromMidi,
  slidePathOffsets,
} from './dsl';
import {
  AMP_STAGE_HEADROOM,
  getAmpCurve,
  getCabinetIR,
  getGuitarCacheStats,
  getPluckedStringBuffer,
  hasPluckedStringBuffer,
} from './guitarSynth';
import { Scale, midiToFreq } from './scales';

export type { AudioPerfStats, LoopRange, NoteArticulation } from './audioTypes';

export class AudioEngine {
  ctx: BaseAudioContext | null = null;
  musicBus!: GainNode;
  drumBus!: GainNode;
  master!: DynamicsCompressorNode;
  masterGainNode: GainNode | null = null;
  an: AnalyserNode | null = null;
  private anFloatBuf: Float32Array<ArrayBuffer> | null = null;
  private anByteBuf: Uint8Array<ArrayBuffer> | null = null;
  noiseBuf!: AudioBuffer;
  cymbalBuf!: AudioBuffer;
  delayIn!: GainNode;
  dly!: DelayNode;
  dlyR!: DelayNode;
  revIn!: GainNode;

  private curves: Record<number, Float32Array<ArrayBuffer>> = {};
  private waves: Record<string, PeriodicWave> = {};
  private vocalWaveScale: number[] = [];
  private chains = new Map<string, TrackChain>();
  private chainParamCache = new WeakMap<TrackChain, Record<string, number | string>>();
  private eventSeq = new WeakMap<Track, number>();
  private scheduledNotes: ScheduledNoteHandle[] = [];
  private pendingEvents: QueuedEvent[] = [];
  private pendingIdx = 0;
  private activeCapture: ScheduledNoteHandle | null = null;

  bpm = 138;
  meterNum = 4;
  meterDen = 4;
  masterVolume = 0.9;
  lookaheadSec = 5;
  private readonly audioHorizonSec = 0.42;
  playing = false;
  paused = false;
  recording = false;
  pausedCyc = 0;
  anchorT = 0;
  anchorC = 0;
  schedTo = 0;
  keyShift = 0;
  soloNames: Set<string> = new Set();
  loopRange: LoopRange | null = null;
  private lastDlyTime = -1;
  private lastDuckT = -1;
  private bkFoot = 0;
  private clipHoldUntil = 0;
  private timer: number | null = null;
  private recNode: ScriptProcessorNode | null = null;
  private recSink: GainNode | null = null;
  private recLeft: Float32Array[] = [];
  private recRight: Float32Array[] = [];
  private recSamples = 0;
  private recStartMs = 0;
  private perfTicks = 0;
  private perfLastMs = 0;
  private perfSumMs = 0;
  private perfMaxMs = 0;
  private perfOverruns = 0;
  private tracksProvider: () => Track[] = () => [];
  private modProvider: () => AutoModConfig | null = () => null;
  private onStatus?: (msg: string) => void;
  private voiceHost: AudioVoiceHost | null = null;

  private getVoiceHost(): AudioVoiceHost {
    if (this.voiceHost) return this.voiceHost;
    const engine = this;
    this.voiceHost = {
      get ctx() {
        return engine.ctx!;
      },
      get bpm() {
        return engine.bpm;
      },
      get noiseBuf() {
        return engine.noiseBuf;
      },
      get cymbalBuf() {
        return engine.cymbalBuf;
      },
      get vocalWaveScale() {
        return engine.vocalWaveScale;
      },
      get bkFoot() {
        return engine.bkFoot;
      },
      set bkFoot(v: number) {
        engine.bkFoot = v;
      },
      bar: () => engine.bar(),
      safeFreq: (f) => engine.safeFreq(f),
      toStereoPan: (pan01) => engine.toStereoPan(pan01),
      trackSrc: (src, stopAt) => engine.trackSrc(src, stopAt),
      trackEnv: (g) => engine.trackEnv(g),
      trackAux: (node) => engine.trackAux(node),
      env: (g, t, a, pk, hold, rel) => engine.env(g, t, a, pk, hold, rel),
      osc: (type, f, t, end, det = 0) => engine.osc(type, f, t, end, det),
      waveOsc: (name, f, t, end, det = 0) => engine.waveOsc(name, f, t, end, det),
      fil: (ty, fr, gn, q) => engine.fil(ty, fr, gn, q),
      nz: (t, dur, type, freq, peak, bus, rel, q, useCymbal = false) =>
        engine.nz(t, dur, type, freq, peak, bus, rel, q, useCymbal),
      duck: (t, d) => engine.duck(t, d),
      getCurve: (d) => engine.getCurve(d),
      attachVibrato: (params, t, end, vibAmount, delaySec = 0, rateHz = 5.4) =>
        engine.attachVibrato(params, t, end, vibAmount, delaySec, rateHz),
      applyArticulation: (paramBases, t, dur, end, art) =>
        engine.applyArticulation(paramBases, t, dur, end, art),
      getSynthNoteTarget: (c, st, evPan01) => engine.getSynthNoteTarget(c, st, evPan01),
    };
    return this.voiceHost;
  }

  private nowMs(): number {
    return typeof performance !== 'undefined' ? performance.now() : Date.now();
  }

  private resumeLiveCtx(): void {
    const c = this.ctx as AudioContext | null;
    if (c && typeof c.resume === 'function') {
      c.resume().catch(() => {});
    }
  }

  private toStereoPan(pan01: number): number {
    if (!Number.isFinite(pan01)) return 0;
    return Math.max(-1, Math.min(1, (pan01 - 0.5) * 2));
  }

  private safeFreq(f: number): number {
    const sr = this.ctx?.sampleRate ?? 48000;
    const nyq = sr * 0.42;
    if (!Number.isFinite(f)) return 440;
    return Math.max(20, Math.min(nyq, f));
  }

  private trackSrc(src: AudioScheduledSourceNode, stopAt: number): void {
    if (!this.activeCapture) return;
    this.activeCapture.srcs.push(src);
    if (stopAt > this.activeCapture.stopAt) {
      this.activeCapture.stopAt = stopAt;
    }
  }

  private trackEnv(g: GainNode): void {
    if (!this.activeCapture) return;
    this.activeCapture.envs.push(g);
  }

  private trackAux(node: AudioNode): void {
    if (!this.activeCapture) return;
    this.activeCapture.auxNodes.push(node);
  }

  private disconnectHandle(h: ScheduledNoteHandle, stopSources = false): void {
    for (let j = 0; j < h.srcs.length; j++) {
      const s = h.srcs[j];
      if (stopSources) {
        try {
          s.stop(0);
        } catch {
          /* ignore */
        }
      }
      try {
        s.disconnect();
      } catch {
        /* ignore */
      }
    }
    for (let j = 0; j < h.envs.length; j++) {
      const g = h.envs[j];
      try {
        g.gain.cancelScheduledValues(0);
        g.gain.value = 0;
        g.disconnect();
      } catch {
        /* ignore */
      }
    }
    for (let j = 0; j < h.auxNodes.length; j++) {
      try {
        h.auxNodes[j].disconnect();
      } catch {
        /* ignore */
      }
    }
  }

  private getKeyShiftAtCycle(cycVal: number, mod: AutoModConfig | null): number {
    if (!mod || mod.bars <= 0 || cycVal < 0) return 0;
    const mb = Math.floor(cycVal / mod.bars);
    return (((mb * mod.step) % 12) + 12) % 12;
  }

  getLookaheadSec(): number {
    return this.lookaheadSec;
  }

  setLookaheadSec(sec: number): void {
    const clamped = Math.max(0.15, Math.min(15, Number.isFinite(sec) ? sec : 5));
    const prev = this.lookaheadSec;
    this.lookaheadSec = clamped;
    if (this.playing && this.ctx) {
      if (clamped < prev) {
        this.rescheduleAhead(Math.max(0.08, clamped));
      } else {
        this.tick();
      }
    }
  }

  private setParamCached(
    chain: TrackChain,
    key: string,
    param: AudioParam,
    val: number,
    atTime: number,
    tc = 0.018
  ): void {
    if (!Number.isFinite(val)) return;
    let cache = this.chainParamCache.get(chain);
    if (!cache) {
      cache = {};
      this.chainParamCache.set(chain, cache);
    }
    const prev = cache[key];
    if (typeof prev === 'number' && Math.abs(prev - val) < 1e-5) return;
    cache[key] = val;
    param.setTargetAtTime(val, atTime, tc);
  }

  private cancelChainParams(c: TrackChain, cutoff: number): void {
    const cancel = (prm: AudioParam | undefined) => {
      if (!prm) return;
      try {
        prm.cancelScheduledValues(cutoff);
      } catch {
        /* ignore */
      }
    };
    if (c.kind === 'g') {
      cancel(c.preGain.gain);
      cancel(c.cabOutGain.gain);
      cancel(c.tsHp.frequency);
      cancel(c.tsMid.gain);
      cancel(c.wahFil.gain);
      cancel(c.wahLfo.frequency);
      cancel(c.wahDepth.gain);
      cancel(c.preLp.frequency);
      cancel(c.pmBody.gain);
      cancel(c.postLp.frequency);
      cancel(c.tightHp.frequency);
      cancel(c.bp.frequency);
      cancel(c.bp.Q);
      cancel(c.chorusWetL.gain);
      cancel(c.chorusWetR.gain);
      cancel(c.flangeWetL.gain);
      cancel(c.flangeWetR.gain);
      cancel(c.flangeFbL.gain);
      cancel(c.flangeFbR.gain);
      cancel(c.phaserWetL.gain);
      cancel(c.phaserWetR.gain);
      cancel(c.tremLfo.frequency);
      cancel(c.tremDepth.gain);
      cancel(c.tremGain.gain);
      cancel(c.tremR.gain);
      cancel(c.L.i.gain);
      cancel(c.R.i.gain);
      cancel(c.L.pan.pan);
      cancel(c.R.pan.pan);
      cancel(c.L.ds.gain);
      cancel(c.R.ds.gain);
      cancel(c.L.rs.gain);
      cancel(c.R.rs.gain);
    } else if (c.kind === 'b') {
      cancel(c.hp.frequency);
      cancel(c.lp.frequency);
      cancel(c.lp.Q);
      cancel(c.L.i.gain);
      cancel(c.L.pan.pan);
      cancel(c.L.ds.gain);
      cancel(c.L.rs.gain);
    } else if (c.kind === 's') {
      cancel(c.inL.frequency);
      cancel(c.inR.frequency);
      cancel(c.inL.Q);
      cancel(c.inR.Q);
      cancel(c.hpL.frequency);
      cancel(c.hpR.frequency);
      cancel(c.bpL.frequency);
      cancel(c.bpR.frequency);
      cancel(c.bpL.Q);
      cancel(c.bpR.Q);
      cancel(c.chorusWetL.gain);
      cancel(c.chorusWetR.gain);
      cancel(c.L.pan.pan);
      cancel(c.R.pan.pan);
      cancel(c.L.ds.gain);
      cancel(c.R.ds.gain);
      cancel(c.L.rs.gain);
      cancel(c.R.rs.gain);
      if (c.dyn) {
        cancel(c.dyn.inFil.frequency);
        cancel(c.dyn.inFil.Q);
        cancel(c.dyn.hp.frequency);
        cancel(c.dyn.bp.frequency);
        cancel(c.dyn.bp.Q);
        cancel(c.dyn.ds.gain);
        cancel(c.dyn.rs.gain);
      }
    } else if (c.kind === 'd') {
      cancel(c.hp.frequency);
      cancel(c.lp.frequency);
      cancel(c.lp.Q);
      cancel(c.bp.frequency);
      cancel(c.bp.Q);
      cancel(c.out.pan.pan);
      cancel(c.revPan.pan);
      cancel(c.out.ds.gain);
      cancel(c.out.rs.gain);
    }
  }

  private clearFutureFrom(cutoffTime: number): void {
    const keep: ScheduledNoteHandle[] = [];
    for (let i = 0; i < this.scheduledNotes.length; i++) {
      const h = this.scheduledNotes[i];
      if (h.tStart >= cutoffTime) {
        this.disconnectHandle(h, true);
      } else {
        keep.push(h);
      }
    }
    this.scheduledNotes = keep;

    if (cutoffTime <= 0) {
      this.pendingEvents = [];
      this.pendingIdx = 0;
    } else if (this.pendingIdx < this.pendingEvents.length) {
      const keptPending: QueuedEvent[] = [];
      for (let i = this.pendingIdx; i < this.pendingEvents.length; i++) {
        const ev = this.pendingEvents[i];
        if (ev.t < cutoffTime) keptPending.push(ev);
      }
      this.pendingEvents = keptPending;
      this.pendingIdx = 0;
    } else {
      this.pendingEvents = [];
      this.pendingIdx = 0;
    }

    if (this.ctx) {
      if (this.musicBus) {
        try {
          this.musicBus.gain.cancelScheduledValues(cutoffTime);
          if (cutoffTime <= 0) {
            this.musicBus.gain.value = 1;
          } else {
            this.musicBus.gain.setTargetAtTime(1, cutoffTime, 0.03);
          }
        } catch {
          /* ignore */
        }
      }
      this.chains.forEach((c) => this.cancelChainParams(c, cutoffTime));
    }
    this.chainParamCache = new WeakMap<TrackChain, Record<string, number | string>>();
  }

  rescheduleAhead(horizonSec = 0.08): void {
    if (!this.ctx || !this.playing) return;
    const b = this.bar();
    const now = this.ctx.currentTime;
    const cutoff = now + Math.max(0.02, horizonSec);
    const cutoffCyc = this.anchorC + (cutoff - this.anchorT) / b;
    const exactCutoffTime = this.anchorT + (cutoffCyc - this.anchorC) * b;
    this.clearFutureFrom(exactCutoffTime);
    if (this.schedTo > cutoffCyc) {
      this.schedTo = cutoffCyc;
    }
    this.tick();
  }

  setProviders(
    tracksProvider: () => Track[],
    modProvider: () => AutoModConfig | null,
    onStatus?: (msg: string) => void
  ) {
    this.tracksProvider = tracksProvider;
    this.modProvider = modProvider;
    this.onStatus = onStatus;
  }

  bar(): number {
    return (60 / this.bpm) * this.meterNum * (4 / this.meterDen);
  }

  getPerfStats(): AudioPerfStats {
    let liveSources = 0;
    for (let i = 0; i < this.scheduledNotes.length; i++) {
      liveSources += this.scheduledNotes[i].srcs.length;
    }
    const gCache = getGuitarCacheStats();
    const liveCtx = this.ctx as (AudioContext & { outputLatency?: number }) | null;
    const baseLatencyMs =
      liveCtx && typeof liveCtx.baseLatency === 'number' && Number.isFinite(liveCtx.baseLatency)
        ? liveCtx.baseLatency * 1000
        : 0;
    const outputLatencyMs =
      liveCtx && typeof liveCtx.outputLatency === 'number' && Number.isFinite(liveCtx.outputLatency)
        ? liveCtx.outputLatency * 1000
        : 0;
    return {
      tickCount: this.perfTicks,
      tickLastMs: this.perfLastMs,
      tickAvgMs: this.perfTicks > 0 ? this.perfSumMs / this.perfTicks : 0,
      tickMaxMs: this.perfMaxMs,
      overrunCount: this.perfOverruns,
      scheduledHandles: this.scheduledNotes.length,
      liveSources,
      pendingQueue: Math.max(0, this.pendingEvents.length - this.pendingIdx),
      chainsCount: this.chains.size,
      sampleRate: this.ctx?.sampleRate ?? 48000,
      baseLatencyMs,
      outputLatencyMs,
      ...gCache,
    };
  }

  resetPerfStats(): void {
    this.perfTicks = 0;
    this.perfLastMs = 0;
    this.perfSumMs = 0;
    this.perfMaxMs = 0;
    this.perfOverruns = 0;
  }

  private wrapCycleForLoop(rawCyc: number): number {
    if (!this.loopRange) return rawCyc;
    const start0 = Math.max(0, this.loopRange.startBar - 1);
    const len = Math.max(1, this.loopRange.endBar - this.loopRange.startBar + 1);
    if (rawCyc < start0) return rawCyc;
    return start0 + (((rawCyc - start0) % len) + len) % len;
  }

  private wrapBarForLoop(barK: number, fastVal: number): number {
    if (!this.loopRange) return barK;
    const f = Math.max(1, fastVal);
    const startK = Math.max(0, (this.loopRange.startBar - 1) * f);
    const lenK = Math.max(1, (this.loopRange.endBar - this.loopRange.startBar + 1) * f);
    if (barK < startK) return barK;
    return startK + (((barK - startK) % lenK) + lenK) % lenK;
  }

  /** DJ console overlay (mute / solo / section mask / parameter ramps), applied per queued event. */
  dj: DjConsole | null = null;

  setDj(d: DjConsole | null): void {
    this.dj = d;
  }

  /** Absolute cycle since playback start; unlike cyc() it is never wrapped by a loop range. */
  rawCyc(): number | null {
    if (!this.ctx || !this.playing) return null;
    return this.anchorC + (this.ctx.currentTime - this.anchorT) / this.bar();
  }

  cyc(): number | null {
    if (!this.ctx) return null;
    if (this.paused && !this.playing) return this.wrapCycleForLoop(this.pausedCyc);
    if (!this.playing) return null;
    const raw = this.anchorC + (this.ctx.currentTime - this.anchorT) / this.bar();
    return this.wrapCycleForLoop(raw);
  }

  setMasterVolume(vol: number): void {
    const clamped = Math.max(0, Math.min(1.5, Number.isFinite(vol) ? vol : 0.75));
    this.masterVolume = clamped;
    if (this.masterGainNode && this.ctx) {
      this.masterGainNode.gain.setTargetAtTime(clamped, this.ctx.currentTime, 0.015);
    }
  }

  async startRecording(): Promise<boolean> {
    this.initAudio();
    const live = this.ctx as AudioContext | null;
    if (!live || !this.masterGainNode) return false;
    if (typeof live.resume === 'function') {
      await live.resume().catch(() => {});
    }
    this.teardownRecorder();
    this.recLeft = [];
    this.recRight = [];
    this.recSamples = 0;
    this.recStartMs = this.nowMs();
    if (typeof live.createScriptProcessor !== 'function') {
      return false;
    }
    const proc = live.createScriptProcessor(4096, 2, 2);
    const sink = live.createGain();
    sink.gain.value = 0;
    proc.onaudioprocess = (ev: AudioProcessingEvent) => {
      if (!this.recording) return;
      const inBuf = ev.inputBuffer;
      const ch0 = inBuf.getChannelData(0);
      const ch1 = inBuf.numberOfChannels > 1 ? inBuf.getChannelData(1) : ch0;
      this.recLeft.push(new Float32Array(ch0));
      this.recRight.push(new Float32Array(ch1));
      this.recSamples += ch0.length;
    };
    this.masterGainNode.connect(proc);
    proc.connect(sink);
    sink.connect(live.destination);
    this.recNode = proc;
    this.recSink = sink;
    this.recording = true;
    return true;
  }

  getRecordingElapsedSec(): number {
    return this.recording ? Math.max(0, (this.nowMs() - this.recStartMs) / 1000) : 0;
  }

  private teardownRecorder(): void {
    if (this.recNode) {
      this.recNode.onaudioprocess = null;
      try {
        this.masterGainNode?.disconnect(this.recNode);
      } catch {
        /* ignore */
      }
      try {
        this.recNode.disconnect();
      } catch {
        /* ignore */
      }
      this.recNode = null;
    }
    if (this.recSink) {
      try {
        this.recSink.disconnect();
      } catch {
        /* ignore */
      }
      this.recSink = null;
    }
  }

  stopRecording(): Blob | null {
    this.recording = false;
    const sr = this.ctx?.sampleRate ?? 44100;
    const left = this.recLeft;
    const right = this.recRight;
    const total = this.recSamples;
    this.teardownRecorder();
    this.recLeft = [];
    this.recRight = [];
    this.recSamples = 0;
    if (total === 0) return null;
    return encodeStereoChunksToWav(left, right, total, sr);
  }

  getMeterLevel(): { peak: number; clip: boolean } {
    if (!this.an) return { peak: 0, clip: false };
    let peak = 0;
    if (typeof this.an.getFloatTimeDomainData === 'function') {
      if (!this.anFloatBuf || this.anFloatBuf.length !== this.an.fftSize) {
        this.anFloatBuf = new Float32Array(this.an.fftSize);
      }
      this.an.getFloatTimeDomainData(this.anFloatBuf);
      for (let i = 0; i < this.anFloatBuf.length; i++) {
        const av = Math.abs(this.anFloatBuf[i]);
        if (av > peak) peak = av;
      }
    } else {
      if (!this.anByteBuf || this.anByteBuf.length !== this.an.fftSize) {
        this.anByteBuf = new Uint8Array(this.an.fftSize);
      }
      this.an.getByteTimeDomainData(this.anByteBuf);
      for (let i = 0; i < this.anByteBuf.length; i++) {
        const av = Math.abs((this.anByteBuf[i] - 128) / 128);
        if (av > peak) peak = av;
      }
    }
    const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (peak >= 0.96) {
      this.clipHoldUntil = nowMs + 900;
    }
    return { peak, clip: nowMs < this.clipHoldUntil };
  }

  setSoloTracks(names: Set<string>): void {
    this.soloNames = new Set(names);
    if (this.playing && this.ctx) {
      this.rescheduleAhead(0.06);
    }
  }

  setLoopRange(range: LoopRange | null): void {
    this.loopRange = range ? { ...range } : null;
    if (this.playing && this.ctx) {
      if (this.loopRange) {
        const cur = this.cyc() ?? 0;
        if (cur < this.loopRange.startBar - 1 || cur >= this.loopRange.endBar) {
          this.seekToBar(this.loopRange.startBar);
          return;
        }
      }
      this.rescheduleAhead(0.06);
    }
  }

  private isTrackAudible(tr: Track): boolean {
    if (tr.muted || !tr.isPlayable()) return false;
    if (this.soloNames.size > 0 && !this.soloNames.has(tr.name)) return false;
    return true;
  }

  setBpm(v: number): void {
    const clamped = Math.max(40, Math.min(260, +v || 138));
    if (Math.abs(clamped - this.bpm) < 1e-4) return;
    if (this.playing && this.ctx) {
      const now = this.ctx.currentTime;
      const c = this.cyc();
      if (c !== null) this.anchorC = c;
      this.anchorT = now;
      this.bpm = clamped;
      const cutoff = now + 0.06;
      const cutoffCyc = this.anchorC + (cutoff - this.anchorT) / this.bar();
      const exactCutoffTime = this.anchorT + (cutoffCyc - this.anchorC) * this.bar();
      this.clearFutureFrom(exactCutoffTime);
      if (this.schedTo > cutoffCyc) {
        this.schedTo = cutoffCyc;
      }
      this.lastDlyTime = -1;
      return;
    }
    this.bpm = clamped;
  }

  setMeter(num: number, den = 4): void {
    const n = Math.max(1, Math.min(16, Math.round(+num || 4)));
    const rawD = Math.round(+den || 4);
    const d = rawD === 2 || rawD === 4 || rawD === 8 || rawD === 16 ? rawD : 4;
    if (n === this.meterNum && d === this.meterDen) return;
    if (this.playing && this.ctx) {
      const now = this.ctx.currentTime;
      const c = this.cyc();
      if (c !== null) this.anchorC = c;
      this.anchorT = now;
      this.meterNum = n;
      this.meterDen = d;
      const cutoff = now + 0.06;
      const cutoffCyc = this.anchorC + (cutoff - this.anchorT) / this.bar();
      const exactCutoffTime = this.anchorT + (cutoffCyc - this.anchorC) * this.bar();
      this.clearFutureFrom(exactCutoffTime);
      if (this.schedTo > cutoffCyc) {
        this.schedTo = cutoffCyc;
      }
      this.lastDlyTime = -1;
      return;
    }
    this.meterNum = n;
    this.meterDen = d;
  }

  private impulse(sec: number, decay: number): AudioBuffer {
    return buildImpulseBuffer(this.ctx!, sec, decay);
  }

  private initWaves(ctx: BaseAudioContext): void {
    const built = buildPeriodicWaves(ctx);
    this.waves = built.waves;
    this.vocalWaveScale = built.vocalWaveScale;
  }

  private createMasterSoftClipCurve(): Float32Array<ArrayBuffer> {
    return buildMasterSoftClipCurve();
  }

  initAudio(customCtx?: BaseAudioContext): void {
    if (this.ctx) return;
    let ctx: BaseAudioContext;
    if (customCtx) {
      ctx = customCtx;
    } else {
      try {
        ctx = new AudioContext({ latencyHint: 'playback' });
      } catch {
        ctx = new AudioContext();
      }
    }
    this.ctx = ctx;
    this.lastDlyTime = -1;

    const mi = ctx.createBiquadFilter();
    mi.type = 'highpass';
    mi.frequency.value = 32;

    const mixHeadroom = ctx.createGain();
    mixHeadroom.gain.value = 0.31;

    this.master = ctx.createDynamicsCompressor();
    this.master.threshold.value = -11;
    this.master.ratio.value = 1.6;
    this.master.attack.value = 0.025;
    this.master.release.value = 0.16;
    this.master.knee.value = 12;

    const lim = ctx.createDynamicsCompressor();
    lim.threshold.value = -2.2;
    lim.ratio.value = 8;
    lim.attack.value = 0.008;
    lim.release.value = 0.16;
    lim.knee.value = 6;

    const softClip = ctx.createWaveShaper();
    softClip.oversample = '2x';
    softClip.curve = this.createMasterSoftClipCurve();

    const mg = ctx.createGain();
    mg.gain.value = this.masterVolume;
    this.masterGainNode = mg;

    mi.connect(mixHeadroom);
    mixHeadroom.connect(this.master);
    this.master.connect(lim);
    lim.connect(softClip);
    softClip.connect(mg);

    if (!customCtx && typeof (ctx as AudioContext).createAnalyser === 'function') {
      this.an = (ctx as AudioContext).createAnalyser();
      this.an.fftSize = 1024;
      mg.connect(this.an);
      this.an.connect(ctx.destination);
    } else {
      this.an = null;
      mg.connect(ctx.destination);
    }

    this.musicBus = ctx.createGain();
    this.drumBus = ctx.createGain();
    this.musicBus.connect(mi);
    this.drumBus.connect(mi);

    const sr = ctx.sampleRate;
    this.initWaves(ctx);
    this.noiseBuf = ctx.createBuffer(1, sr * 2, sr);
    const nd = this.noiseBuf.getChannelData(0);
    for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1;

    // Pre-synthesized B20 bronze cymbal bank spanning 312Hz..8.2kHz (metallic ring-mod + crisp air)
    this.cymbalBuf = ctx.createBuffer(1, sr * 2, sr);
    const cd = this.cymbalBuf.getChannelData(0);
    const metalFreqs = [312, 439, 587, 756, 944, 1280, 1790, 2540, 3680, 5240];
    const shimmerFreqs = [4410, 5630, 6890, 8140];
    let cMax = 0.001;
    let airLp = 0;
    for (let i = 0; i < cd.length; i++) {
      const t = i / sr;
      let m = 0;
      for (let p = 0; p < metalFreqs.length; p++) {
        const w = 2 * Math.PI * metalFreqs[p] * t;
        m += (Math.sin(w) + 0.34 * Math.sin(3 * w)) * (0.18 - p * 0.009);
      }
      // Ring modulation sum/difference shimmer for real bronze overtones into upper air band
      const rm1 = Math.sin(2 * Math.PI * 3840 * t) * Math.sin(2 * Math.PI * 756 * t);
      const rm2 = Math.sin(2 * Math.PI * 5920 * t) * Math.sin(2 * Math.PI * 1280 * t);
      let shim = 0;
      for (let p = 0; p < shimmerFreqs.length; p++) {
        shim += Math.sin(2 * Math.PI * shimmerFreqs[p] * t) * (0.20 - p * 0.02);
      }
      const rawAir = Math.random() * 2 - 1;
      airLp = airLp + 0.42 * (rawAir - airLp);
      const hpAir = rawAir - airLp;
      const val = Math.tanh((m * 0.45 + (rm1 + rm2) * 0.36 + shim * 0.62 + hpAir * 0.32) * 1.15);
      cd[i] = val;
      const av = val < 0 ? -val : val;
      if (av > cMax) cMax = av;
    }
    const cNorm = 0.88 / cMax;
    for (let i = 0; i < cd.length; i++) cd[i] *= cNorm;

    // True Stereo Dual-Channel Analog Tape Delay (strict L/R channel isolation)
    this.delayIn = ctx.createGain();
    const dlySplit = ctx.createChannelSplitter(2);
    const dlyMerge = ctx.createChannelMerger(2);
    this.dly = ctx.createDelay(2);
    this.dlyR = ctx.createDelay(2);
    const dHpL = this.fil('highpass', 155);
    const dHpR = this.fil('highpass', 155);
    const dLpL = this.fil('lowpass', 2850);
    const dLpR = this.fil('lowpass', 2650);
    const fbL = ctx.createGain();
    const fbR = ctx.createGain();
    fbL.gain.value = 0.36;
    fbR.gain.value = 0.36;
    const dlyOut = ctx.createGain();
    dlyOut.gain.value = 0.48;

    this.delayIn.connect(dlySplit);
    dlySplit.connect(this.dly, 0);
    dlySplit.connect(this.dlyR, 1);
    this.dly.connect(dHpL);
    dHpL.connect(dLpL);
    dLpL.connect(fbL);
    fbL.connect(this.dly);
    dLpL.connect(dlyMerge, 0, 0);

    this.dlyR.connect(dHpR);
    dHpR.connect(dLpR);
    dLpR.connect(fbR);
    fbR.connect(this.dlyR);
    dLpR.connect(dlyMerge, 0, 1);

    dlyMerge.connect(dlyOut);
    dlyOut.connect(mi);

    // Lush Stereo Hall Reverb (pre-delay + progressive warm damping, zero muddy lows)
    this.revIn = ctx.createGain();
    const revHp = this.fil('highpass', 135);
    const revLp = this.fil('lowpass', 5600);
    const cvl = ctx.createConvolver();
    cvl.normalize = false;
    cvl.buffer = this.impulse(2.35, 2.5);
    const rg = ctx.createGain();
    rg.gain.value = 0.48;
    this.revIn.connect(revHp);
    revHp.connect(cvl);
    cvl.connect(revLp);
    revLp.connect(rg);
    rg.connect(mi);
  }

  resetAudio(): void {
    const c = this.cyc() ?? 0;
    this.pruneChains();
    this.activeCapture = null;
    this.lastDuckT = -1;
    // Keep the user-activated AudioContext alive whenever possible so Chrome never drops to suspended!
    if (!this.ctx || (this.ctx as { state?: string }).state === 'closed') {
      this.ctx = null;
      this.waves = {};
      this.chainParamCache = new WeakMap<TrackChain, Record<string, number | string>>();
      this.initAudio();
    } else {
      const now = this.ctx.currentTime;
      try {
        this.musicBus.gain.cancelScheduledValues(0);
        this.musicBus.gain.setValueAtTime(1, now);
      } catch {
        /* ignore */
      }
      this.chainParamCache = new WeakMap<TrackChain, Record<string, number | string>>();
    }
    this.resumeLiveCtx();
    if (this.playing && this.ctx) {
      this.anchorC = c;
      this.anchorT = this.ctx.currentTime + 0.05;
      this.schedTo = c;
      this.tick();
    }
    this.onStatus?.('audio reset (NaN guard)');
  }

  pruneChains(): void {
    this.clearFutureFrom(0);
    this.chains.forEach((c) => {
      if (c.kind === 'g') {
        if (c.wahStarted) { try { c.wahLfo.stop(); } catch { /* ignore */ } }
        if (c.chorusStarted) { try { c.chorusLfo.stop(); } catch { /* ignore */ } }
        if (c.phaserStarted) { try { c.phaserLfo.stop(); } catch { /* ignore */ } }
        if (c.tremStarted) { try { c.tremLfo.stop(); } catch { /* ignore */ } }
      } else if (c.kind === 's') {
        if (c.chorusStarted) { try { c.chorusLfo.stop(); } catch { /* ignore */ } }
      }
      if ('L' in c && c.L) {
        try { c.L.i.disconnect(); } catch { /* ignore */ }
      }
      if ('R' in c && c.R) {
        try { c.R.i.disconnect(); } catch { /* ignore */ }
      }
      if (c.kind === 's' && c.dyn) {
        try { c.dyn.out.disconnect(); } catch { /* ignore */ }
        try { c.dyn.ds.disconnect(); } catch { /* ignore */ }
        try { c.dyn.rs.disconnect(); } catch { /* ignore */ }
      }
      if ('out' in c && c.out) {
        try { c.out.i.disconnect(); } catch { /* ignore */ }
      }
      if ('revPan' in c && c.revPan) {
        try { c.revPan.disconnect(); } catch { /* ignore */ }
      }
    });
    this.chains.clear();
  }

  async start(fromCycle?: number): Promise<void> {
    this.initAudio();
    const live = this.ctx as AudioContext;
    if (typeof live.resume === 'function') await live.resume();
    if (this.playing) return;
    this.clearFutureFrom(0);
    const startC =
      fromCycle !== undefined
        ? fromCycle
        : this.paused
        ? this.pausedCyc
        : this.loopRange
        ? Math.max(0, this.loopRange.startBar - 1)
        : 0;
    this.paused = false;
    this.pausedCyc = startC;
    this.playing = true;
    this.anchorT = this.ctx!.currentTime + 0.08;
    this.anchorC = startC;
    this.schedTo = startC;
    this.keyShift = this.getKeyShiftAtCycle(startC, this.modProvider());
    this.lastDuckT = -1;
    this.bkFoot = 0;
    this.eventSeq = new WeakMap<Track, number>();
    this.prewarmTracks(this.tracksProvider());
    this.tick();
    this.timer = window.setInterval(() => this.tick(), 25);
  }

  pause(): number {
    const c = this.cyc() ?? this.pausedCyc ?? 0;
    this.pausedCyc = c;
    this.playing = false;
    this.paused = true;
    this.lastDuckT = -1;
    if (this.timer !== null) {
      clearInterval(this.timer);
      this.timer = null;
    }
    this.clearFutureFrom(0);
    return c;
  }

  stop(): void {
    this.playing = false;
    this.paused = false;
    this.pausedCyc = 0;
    this.keyShift = 0;
    this.lastDuckT = -1;
    if (this.timer !== null) {
      clearInterval(this.timer);
      this.timer = null;
    }
    this.clearFutureFrom(0);
  }

  async auditionNote(tr: Track, st: ResolvedTrackState, midi: number, dur = 0.34): Promise<void> {
    this.initAudio();
    const live = this.ctx as AudioContext;
    if (typeof live.resume === 'function') await live.resume();
    const t = this.ctx!.currentTime + 0.012;
    const handle: ScheduledNoteHandle = {
      tStart: t,
      stopAt: t + dur + 0.6,
      srcs: [],
      envs: [],
      auxNodes: [],
    };
    this.activeCapture = handle;
    try {
      if (tr.kind === 'drum') {
        const dc = this.getDrumChain(tr, st.p, t, false);
        const drumNames = ['bd', 'sd', 'hh', 'oh', 'cp', 'rim', 'sh', 'cb', 't1', 't2', 't3', 'rd', 'cr', 'ch', 'bk'];
        const tok = drumNames[((Math.round(midi) % drumNames.length) + drumNames.length) % drumNames.length];
        this.drum(tok, t, st.p, dc.inp, dc.revPan);
        return;
      }
      const c = this.getChain(tr, st, t);
      const freqs = [midiToFreq(midi)];
      if (st.inst === 'guitar' && c.kind === 'g') {
        this.gtr(c, st, freqs, t, dur, false, undefined, 'D');
      } else if (st.inst === 'trem' && c.kind === 'g') {
        this.gtr(c, st, freqs, t, dur, false, undefined, null);
      } else {
        this.voice(c, st, freqs, t, dur, undefined, st.ipa ?? 'a');
      }
    } finally {
      this.activeCapture = null;
      if (handle.srcs.length > 0 || handle.envs.length > 0) {
        this.scheduledNotes.push(handle);
      }
    }
  }

  auditionScale(sc: Scale, octOffset = 0): void {
    this.initAudio();
    this.resumeLiveCtx();
    const ctx = this.ctx!;
    const now = ctx.currentTime + 0.02;
    const iv = sc.intervals;
    for (let i = 0; i <= iv.length; i++) {
      const deg = i < iv.length ? i : iv.length;
      const m = sc.midi(deg, this.keyShift) + 12 * octOffset;
      const f = midiToFreq(m);
      const t = now + i * 0.11;
      const o = this.osc('triangle', f, t, t + 0.18, 0);
      const o2 = this.osc('sawtooth', f, t, t + 0.18, 5);
      const fl = this.fil('lowpass', 2400, undefined, 1.5);
      const g = ctx.createGain();
      this.env(g, t, 0.005, 0.16, 0.04, 0.12);
      o.connect(fl);
      o2.connect(fl);
      fl.connect(g);
      g.connect(this.musicBus);
    }
  }

  private env(g: GainNode, t: number, a: number, pk: number, hold: number, rel: number): void {
    const safePk = Math.max(0.0002, Number.isFinite(pk) ? pk : 0.0002);
    const sa = Math.max(0.001, a);
    const h = Math.max(0, hold);
    const sr = Math.max(0.004, rel);
    g.gain.value = 0.0001;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(safePk, t + sa);
    g.gain.setValueAtTime(safePk, t + sa + h);
    g.gain.exponentialRampToValueAtTime(0.0001, t + sa + h + sr);
  }

  private osc(type: OscillatorType, f: number, t: number, end: number, det = 0): OscillatorNode {
    const o = this.ctx!.createOscillator();
    o.type = type;
    o.frequency.value = this.safeFreq(f);
    o.detune.value = det;
    o.start(t);
    o.stop(end);
    this.trackSrc(o, end);
    return o;
  }

  private waveOsc(name: string, f: number, t: number, end: number, det = 0): OscillatorNode {
    const o = this.ctx!.createOscillator();
    const w = this.waves[name];
    if (w) o.setPeriodicWave(w);
    else o.type = 'sawtooth';
    o.frequency.value = this.safeFreq(f);
    o.detune.value = det;
    o.start(t);
    o.stop(end);
    this.trackSrc(o, end);
    return o;
  }

  private attachVibrato(
    params: AudioParam[],
    t: number,
    end: number,
    vibAmount?: number,
    delaySec = 0,
    rateHz = 5.4
  ): void {
    if (!vibAmount || vibAmount <= 0.01) return;
    const startAt = t + delaySec;
    if (startAt >= end - 0.01) return;
    const ctx = this.ctx!;
    const lfo = ctx.createOscillator();
    const depth = ctx.createGain();
    lfo.frequency.value = Math.max(1.5, Math.min(12, rateHz));
    const cents = vibAmount * 36;
    depth.gain.setValueAtTime(0.001, t);
    depth.gain.setValueAtTime(0.001, startAt);
    depth.gain.linearRampToValueAtTime(cents, Math.min(end, startAt + 0.14));
    lfo.connect(depth);
    for (const prm of params) depth.connect(prm);
    lfo.start(t);
    lfo.stop(end);
    this.trackSrc(lfo, end);
  }

  private applyArticulation(
    paramBases: { param: AudioParam; base: number }[],
    t: number,
    dur: number,
    end: number,
    art?: NoteArticulation
  ): void {
    if (!art || paramBases.length === 0) return;
    if (art.slidePath && art.slidePath.length >= 3) {
      // chain such as 2/4/3: glide through every pitch over the note
      const keys = slidePathKeys(art.slidePath, t, Math.max(t + 0.06, end - 0.02));
      for (const { param, base } of paramBases) {
        param.setValueAtTime(base + keys[0].cents, t);
        for (let i = 1; i < keys.length; i++) param.linearRampToValueAtTime(base + keys[i].cents, keys[i].time);
      }
      return;
    }
    const slideCents = (art.slideSemis ?? 0) * 100;
    const bendCents = (art.bendSemis ?? 0) * 100;
    if (Math.abs(slideCents) < 1 && Math.abs(bendCents) < 1) return;
    const slideDur = Math.min(0.14, Math.max(0.032, dur * 0.4));
    const bendStart = t + (Math.abs(slideCents) >= 1 ? slideDur : Math.min(0.045, dur * 0.15));
    const bendEnd = Math.min(end - 0.02, bendStart + Math.min(0.24, Math.max(0.05, dur * 0.48)));

    for (const { param, base } of paramBases) {
      if (Math.abs(slideCents) >= 1) {
        param.setValueAtTime(base + slideCents, t);
        param.linearRampToValueAtTime(base, t + slideDur);
      }
      if (Math.abs(bendCents) >= 1 && bendEnd > bendStart + 0.008) {
        if (Math.abs(slideCents) < 1) {
          param.setValueAtTime(base, t);
        }
        param.setValueAtTime(base, bendStart);
        param.linearRampToValueAtTime(base + bendCents, bendEnd);
      }
    }
  }

  private fil(ty: BiquadFilterType, fr: number, gn?: number, q?: number): BiquadFilterNode {
    const b = this.ctx!.createBiquadFilter();
    b.type = ty;
    b.frequency.value = this.safeFreq(fr);
    if (gn !== undefined && Number.isFinite(gn)) b.gain.value = gn;
    if (q !== undefined && Number.isFinite(q)) b.Q.value = Math.max(0.05, q);
    return b;
  }

  private nz(
    t: number,
    dur: number,
    type: BiquadFilterType,
    freq: number,
    peak: number,
    bus: AudioNode,
    rel: number,
    q?: number,
    useCymbal = false
  ): void {
    const s = this.ctx!.createBufferSource();
    const buf = useCymbal ? this.cymbalBuf : this.noiseBuf;
    s.buffer = buf;
    const playLen = Math.max(0.01, dur + rel + 0.03);
    const maxOffset = Math.max(0, buf.duration - playLen - 0.02);
    const offset = Math.random() * Math.min(0.45, maxOffset);
    if (offset + playLen > buf.duration - 0.01) {
      s.loop = true;
    }
    s.start(t, offset, playLen);
    this.trackSrc(s, t + playLen);
    const f = this.fil(type, freq, undefined, q);
    const g = this.ctx!.createGain();
    this.env(g, t, 0.001, peak, dur, rel);
    this.trackEnv(g);
    s.connect(f);
    f.connect(g);
    g.connect(bus);
  }

  private duck(t: number, d: number): void {
    // Prevent rapid double-kick (e.g. bk*16) from chopping musicBus into tremolo stutter
    const rapid = this.lastDuckT >= 0 && t - this.lastDuckT < 0.145;
    this.lastDuckT = t;
    const effDuck = rapid ? Math.min(0.14, d * 0.22) : d;
    if (effDuck <= 0.01) return;
    const g = this.musicBus.gain;
    g.setTargetAtTime(Math.max(0.05, 1 - effDuck), t, 0.008);
    g.setTargetAtTime(1, t + (rapid ? 0.025 : 0.048), rapid ? 0.035 : 0.068);
  }

  private drum(
    name: string,
    t: number,
    p: TrackParams,
    bus: AudioNode,
    revBus: AudioNode
  ): void {
    playDrumVoice(this.getVoiceHost(), name, t, p, bus, revBus);
  }

  private getCurve(d: number): Float32Array<ArrayBuffer> {
    return getOrBuildDriveCurve(this.curves, d);
  }

  private mkOut(panVal: number, targetBus: AudioNode): OutBus {
    const ctx = this.ctx!;
    const i = ctx.createGain();
    const pan = ctx.createStereoPanner();
    const ds = ctx.createGain();
    const rs = ctx.createGain();
    pan.pan.value = panVal;
    i.connect(pan);
    // Tap dry output AND delay/reverb sends POST-panner so hard L/R panning stays 100% isolated!
    pan.connect(targetBus);
    pan.connect(ds);
    ds.connect(this.delayIn);
    pan.connect(rs);
    rs.connect(this.revIn);
    return { i, pan, ds, rs };
  }

  private getDrumChain(
    tr: Track,
    p: TrackParams,
    atTime: number,
    hasDynPan = false
  ): DrumTrackChain {
    const key = `${tr.name}|drum`;
    let c = this.chains.get(key) as DrumTrackChain | undefined;
    if (!c) {
      const hp = this.fil('highpass', 20);
      const lp = this.fil('lowpass', 18000);
      const bp = this.fil('peaking', 1000, 0, 1);
      const out = this.mkOut(0, this.drumBus);
      const revPan = this.ctx!.createStereoPanner();
      revPan.connect(this.revIn);
      hp.connect(lp);
      lp.connect(bp);
      bp.connect(out.i);
      c = { kind: 'd', hp, lp, bp, inp: hp, revPan, out };
      this.chains.set(key, c);
    }

    this.setParamCached(c, 'hp', c.hp.frequency, p.hpf ?? 20, atTime, 0.015);
    this.setParamCached(c, 'lp', c.lp.frequency, p.lpf ?? 18000, atTime, 0.015);
    this.setParamCached(c, 'lpq', c.lp.Q, p.lpq ?? 0.7, atTime, 0.015);
    if (p.bpf !== undefined) {
      if (c.bp.type !== 'bandpass') c.bp.type = 'bandpass';
      this.setParamCached(c, 'bpf', c.bp.frequency, p.bpf, atTime, 0.015);
      this.setParamCached(c, 'bpq', c.bp.Q, p.lpq ?? 1.8, atTime, 0.015);
    } else if (c.bp.type !== 'peaking') {
      c.bp.type = 'peaking';
      c.bp.gain.value = 0;
    }
    const targetPan = hasDynPan ? 0 : this.toStereoPan(p.pan ?? 0.5);
    this.setParamCached(c, 'pan', c.out.pan.pan, targetPan, atTime, 0.015);
    this.setParamCached(c, 'revPan', c.revPan.pan, targetPan, atTime, 0.015);
    this.setParamCached(c, 'delay', c.out.ds.gain, p.delay ?? 0, atTime, 0.015);
    this.setParamCached(c, 'room', c.out.rs.gain, p.room ?? 0, atTime, 0.015);
    return c;
  }

  private createGuitarChain(ampName: string, cabName: string, initialDrive?: number): GuitarChain {
    const ctx = this.ctx!;
    // Dual-mono stereo input (L take ch0, R take ch1) so double-tracking stays wide with zero crosstalk
    const inpL = ctx.createGain();
    const inpR = ctx.createGain();
    const merger = ctx.createChannelMerger(2);
    inpL.connect(merger, 0, 0);
    inpR.connect(merger, 0, 1);

    // Tube Screamer pre-EQ
    const tsHp = this.fil('highpass', 82);
    const tsMid = this.fil('peaking', 740, 0, 1.3);
    // Wah pedal (LFO started & connected lazily only when .wah() is active)
    const wahFil = this.fil('peaking', 1450, 0, 2.4);
    const wahLfo = ctx.createOscillator();
    wahLfo.frequency.value = 1.5;
    const wahDepth = ctx.createGain();
    wahDepth.gain.value = 0;
    wahLfo.connect(wahDepth);

    // Amp Preamp Boost + Cascaded Dual Tube Stages
    const isAcoustic = ampName === 'acoustic';
    const isCleanAmp = ampName === 'clean' || isAcoustic;
    const initDrive = initialDrive ?? (isAcoustic ? 0.05 : isCleanAmp ? 0.12 : 0.78);
    const rawPreGain = isAcoustic
      ? 1.85
      : isCleanAmp
      ? 2.08
      : ampName === 'crunch' || ampName === 'jcm800'
      ? 2.05 + initDrive * 1.4
      : 2.4 + initDrive * 1.85;

    const preLp = this.fil('lowpass', isAcoustic ? 10500 : 6200);
    const tightHp = this.fil('highpass', isCleanAmp ? 70 : 84);
    const preGain = ctx.createGain();
    preGain.gain.value = rawPreGain / AMP_STAGE_HEADROOM;

    const ws1 = ctx.createWaveShaper();
    ws1.oversample = '2x';
    ws1.curve = getAmpCurve(ampName, initDrive * 0.65);
    const couplingHp = this.fil('highpass', 95);
    const interStagePad = ctx.createGain();
    interStagePad.gain.value = 1 / AMP_STAGE_HEADROOM;
    const ws2 = ctx.createWaveShaper();
    ws2.oversample = '2x';
    ws2.curve = getAmpCurve(ampName, initDrive);

    // Stereo 4x12 Cabinet Impulse Response (processes ch0/ch1 independently; disable reverb norm!)
    const cabConv = ctx.createConvolver();
    cabConv.normalize = false;
    cabConv.buffer = getCabinetIR(ctx, cabName);

    // Palm-mute low-end chug body + post-cab EQ
    const pmBody = this.fil('peaking', 135, 0, 1.4);
    const postLp = this.fil('lowpass', isAcoustic ? 9800 : isCleanAmp ? 7400 : 5400, undefined, 0.7);
    const bp = this.fil('peaking', 1000, 0, 1);
    const cabOutGain = ctx.createGain();
    cabOutGain.gain.value = isAcoustic ? 1.65 : isCleanAmp ? 1.86 : 0.54;

    [
      merger,
      tsHp,
      tsMid,
      wahFil,
      preLp,
      tightHp,
      preGain,
      ws1,
      couplingHp,
      interStagePad,
      ws2,
      cabConv,
      pmBody,
      postLp,
      bp,
      cabOutGain,
    ].reduce((a, b) => {
      a.connect(b);
      return b;
    });

    const splitter = ctx.createChannelSplitter(2);
    cabOutGain.connect(splitter);

    // Stereo Modulation Rack (lazy-connected only when effect amount > 0)
    const tremGain = ctx.createGain();
    tremGain.gain.value = 1;
    const tremR = ctx.createGain();
    tremR.gain.value = 1;
    const tremLfo = ctx.createOscillator();
    tremLfo.frequency.value = 4;
    const tremDepth = ctx.createGain();
    tremDepth.gain.value = 0;
    tremLfo.connect(tremDepth);

    const L = this.mkOut(-0.76, this.musicBus);
    const R = this.mkOut(0.76, this.musicBus);

    const dryL = ctx.createGain();
    const dryR = ctx.createGain();
    splitter.connect(dryL, 0);
    splitter.connect(dryR, 1);

    const sumL = ctx.createGain();
    const sumR = ctx.createGain();
    dryL.connect(sumL);
    dryR.connect(sumR);

    // True Stereo BBD Chorus (warm lowpassed wet + phase-inverted L/R LFO)
    const chorusWetL = ctx.createGain();
    const chorusWetR = ctx.createGain();
    chorusWetL.gain.value = 0;
    chorusWetR.gain.value = 0;
    const chorusLpL = this.fil('lowpass', 3600);
    const chorusLpR = this.fil('lowpass', 3600);
    const cDlyL = ctx.createDelay(0.08);
    const cDlyR = ctx.createDelay(0.08);
    cDlyL.delayTime.value = 0.016;
    cDlyR.delayTime.value = 0.021;
    const chorusLfo = ctx.createOscillator();
    chorusLfo.frequency.value = 0.82;
    const chorusDepthL = ctx.createGain();
    const chorusDepthR = ctx.createGain();
    chorusDepthL.gain.value = 0.0038;
    chorusDepthR.gain.value = -0.0038;
    chorusLfo.connect(chorusDepthL);
    chorusLfo.connect(chorusDepthR);
    chorusDepthL.connect(cDlyL.delayTime);
    chorusDepthR.connect(cDlyR.delayTime);
    cDlyL.connect(chorusLpL);
    cDlyR.connect(chorusLpR);
    chorusLpL.connect(chorusWetL);
    chorusLpR.connect(chorusWetR);

    // Stereo Flanger
    const flangeWetL = ctx.createGain();
    const flangeWetR = ctx.createGain();
    flangeWetL.gain.value = 0;
    flangeWetR.gain.value = 0;
    const flangeDlyL = ctx.createDelay(0.04);
    const flangeDlyR = ctx.createDelay(0.04);
    flangeDlyL.delayTime.value = 0.0042;
    flangeDlyR.delayTime.value = 0.0054;
    const flangeFbL = ctx.createGain();
    const flangeFbR = ctx.createGain();
    flangeFbL.gain.value = 0.48;
    flangeFbR.gain.value = 0.48;
    const flangeModL = ctx.createGain();
    const flangeModR = ctx.createGain();
    flangeModL.gain.value = 0.0022;
    flangeModR.gain.value = -0.002;
    chorusLfo.connect(flangeModL);
    chorusLfo.connect(flangeModR);
    flangeModL.connect(flangeDlyL.delayTime);
    flangeModR.connect(flangeDlyR.delayTime);
    flangeDlyL.connect(flangeWetL);
    flangeDlyR.connect(flangeWetR);

    // True Stereo 4-Stage Phaser
    const phaserWetL = ctx.createGain();
    const phaserWetR = ctx.createGain();
    phaserWetL.gain.value = 0;
    phaserWetR.gain.value = 0;
    const apL1 = this.fil('allpass', 950, undefined, 1.3);
    const apL2 = this.fil('allpass', 1450, undefined, 1.3);
    const apL3 = this.fil('allpass', 2150, undefined, 1.3);
    const apL4 = this.fil('allpass', 3100, undefined, 1.3);
    const apR1 = this.fil('allpass', 1050, undefined, 1.3);
    const apR2 = this.fil('allpass', 1600, undefined, 1.3);
    const apR3 = this.fil('allpass', 2350, undefined, 1.3);
    const apR4 = this.fil('allpass', 3350, undefined, 1.3);
    const phaserLfo = ctx.createOscillator();
    phaserLfo.frequency.value = 0.52;
    const phaserDepth = ctx.createGain();
    phaserDepth.gain.value = 520;
    phaserLfo.connect(phaserDepth);
    for (const ap of [apL1, apL2, apL3, apL4, apR1, apR2, apR3, apR4]) {
      phaserDepth.connect(ap.frequency);
    }
    apL1.connect(apL2);
    apL2.connect(apL3);
    apL3.connect(apL4);
    apL4.connect(phaserWetL);
    apR1.connect(apR2);
    apR2.connect(apR3);
    apR3.connect(apR4);
    apR4.connect(phaserWetR);

    sumL.connect(tremGain);
    sumR.connect(tremR);
    tremGain.connect(L.i);
    tremR.connect(R.i);

    return {
      kind: 'g',
      inpL,
      inpR,
      tsHp,
      tsMid,
      wahFil,
      wahLfo,
      wahDepth,
      preLp,
      tightHp,
      preGain,
      ws1,
      ws2,
      cabConv,
      pmBody,
      postLp,
      bp,
      cabOutGain,
      splitter,
      sumL,
      sumR,
      chorusWetL,
      chorusWetR,
      chorusLpL,
      chorusLpR,
      cDlyL,
      cDlyR,
      chorusLfo,
      chorusDepthL,
      chorusDepthR,
      flangeFbL,
      flangeFbR,
      flangeWetL,
      flangeWetR,
      flangeDlyL,
      flangeDlyR,
      apL1,
      apR1,
      phaserWetL,
      phaserWetR,
      phaserLfo,
      phaserDepth,
      tremGain,
      tremR,
      tremLfo,
      tremDepth,
      wahStarted: false,
      chorusStarted: false,
      phaserStarted: false,
      tremStarted: false,
      wahOn: false,
      chorusOn: false,
      flangerOn: false,
      phaserOn: false,
      tremOn: false,
      L,
      R,
      ampName,
      cabName,
      pm: 0.7,
    };
  }

  private getChain(
    tr: Track,
    st: ResolvedTrackState,
    atTime: number
  ): TrackChain {
    const inst = st.inst;
    const p = st.p;
    const effCab =
      inst === 'guitar' || inst === 'trem'
        ? st.amp === 'acoustic' && st.cab === 'v30'
          ? 'acoustic'
          : st.cab
        : '';
    const key =
      inst === 'guitar' || inst === 'trem'
        ? `${tr.name}|${inst}|${st.amp}|${effCab}`
        : `${tr.name}|${inst}`;
    let c = this.chains.get(key);

    if (!c) {
      if (inst === 'guitar' || inst === 'trem') {
        const isAcousticInit = st.amp === 'acoustic';
        const isCleanInit = st.amp === 'clean' || isAcousticInit;
        const initDrive = p.drive ?? (isAcousticInit ? 0.05 : isCleanInit ? 0.12 : 0.78);
        c = this.createGuitarChain(st.amp, effCab, initDrive);
        c.ampName = st.amp;
        c.driveVal = initDrive;
      } else if (inst === 'bass' || inst === 'wob' || inst === '808' || inst === 'sub') {
        const ws = this.ctx!.createWaveShaper();
        ws.oversample = '2x';
        const drv = p.drive ?? (inst === 'wob' ? 0.24 : inst === '808' ? 0.16 : inst === 'sub' ? 0.02 : 0.08);
        ws.curve = this.getCurve(drv);
        const hp = this.fil('highpass', inst === '808' || inst === 'sub' ? 28 : 34);
        const lp = this.fil('lowpass', inst === 'sub' ? 420 : inst === '808' ? 920 : 760);
        ws.connect(hp);
        hp.connect(lp);
        const L = this.mkOut(0, this.musicBus);
        lp.connect(L.i);
        c = { kind: 'b', ws, hp, lp, inp: ws, sub: hp, L, driveVal: drv };
      } else {
        const ctx = this.ctx!;
        const lowHpf =
          inst === 'acid'
            ? 38
            : inst === 'violin' || inst === 'flute' || inst === 'bell' || inst === 'sax'
            ? 90
            : inst === 'vocal'
            ? 75
            : 48;
        const inL = this.fil('lowpass', 18000, undefined, inst === 'saw' ? 1.05 : 0.7);
        const inR = this.fil('lowpass', 18000, undefined, inst === 'saw' ? 1.05 : 0.7);
        const hpL = this.fil('highpass', lowHpf);
        const hpR = this.fil('highpass', lowHpf);
        const bpL = this.fil('peaking', 1000, 0, 1);
        const bpR = this.fil('peaking', 1000, 0, 1);
        const sumL = ctx.createGain();
        const sumR = ctx.createGain();

        const cDlyL = ctx.createDelay(0.06);
        const cDlyR = ctx.createDelay(0.06);
        cDlyL.delayTime.value = 0.014;
        cDlyR.delayTime.value = 0.019;
        const cLpL = this.fil('lowpass', 4400);
        const cLpR = this.fil('lowpass', 4400);
        const chorusWetL = ctx.createGain();
        const chorusWetR = ctx.createGain();
        chorusWetL.gain.value = 0;
        chorusWetR.gain.value = 0;
        const chorusLfo = ctx.createOscillator();
        chorusLfo.frequency.value = 0.78;
        const chorusDepthL = ctx.createGain();
        const chorusDepthR = ctx.createGain();
        chorusDepthL.gain.value = 0.0032;
        chorusDepthR.gain.value = -0.0032;
        chorusLfo.connect(chorusDepthL);
        chorusLfo.connect(chorusDepthR);
        chorusDepthL.connect(cDlyL.delayTime);
        chorusDepthR.connect(cDlyR.delayTime);
        cDlyL.connect(cLpL);
        cDlyR.connect(cLpR);
        cLpL.connect(chorusWetL);
        cLpR.connect(chorusWetR);

        const L = this.mkOut(-0.68, this.musicBus);
        const R = this.mkOut(0.68, this.musicBus);
        inL.connect(hpL);
        hpL.connect(bpL);
        bpL.connect(sumL);
        sumL.connect(L.i);

        inR.connect(hpR);
        hpR.connect(bpR);
        bpR.connect(sumR);
        sumR.connect(R.i);

        const defRoom =
          inst === 'pluck' || inst === 'koto' || inst === 'sax'
            ? 0.26
            : inst === 'harp' || inst === 'pad' || inst === 'strings' || inst === 'choir' || inst === 'vocal'
            ? 0.34
            : inst === 'piano' || inst === 'epiano' || inst === 'flute' || inst === 'bell'
            ? 0.26
            : inst === 'violin' || inst === 'cello' || inst === 'brass'
            ? 0.28
            : 0.14;

        c = {
          kind: 's',
          inL,
          inR,
          hpL,
          hpR,
          bpL,
          bpR,
          sumL,
          sumR,
          cDlyL,
          cDlyR,
          chorusWetL,
          chorusWetR,
          chorusLfo,
          chorusDepthL,
          chorusDepthR,
          chorusStarted: false,
          chorusOn: false,
          L,
          R,
          rd: defRoom,
        };
      }
      this.chains.set(key, c);
    }

    const dynPan = tr.hasDynamicPan();

    if (c.kind === 'g') {
      const pm = p.pm ?? (inst === 'trem' ? 0.2 : 0.65);
      c.pm = pm;

      const effCab = st.amp === 'acoustic' && st.cab === 'v30' ? 'acoustic' : st.cab;
      if (c.cabName !== effCab) {
        c.cabName = effCab;
        c.cabConv.normalize = false;
        c.cabConv.buffer = getCabinetIR(this.ctx!, effCab);
      }

      const isAcoustic = st.amp === 'acoustic';
      const isCleanAmp = st.amp === 'clean' || isAcoustic;
      const drive = p.drive ?? (isAcoustic ? 0.05 : isCleanAmp ? 0.12 : 0.78);
      const rawPreGain = isAcoustic
        ? 1.85
        : isCleanAmp
        ? 2.08
        : st.amp === 'crunch' || st.amp === 'jcm800'
        ? 2.05 + drive * 1.4
        : 2.4 + drive * 1.85;
      const targetPreGain = rawPreGain / AMP_STAGE_HEADROOM;
      const targetCabOut = isAcoustic ? 1.65 : isCleanAmp ? 1.86 : 0.54;
      const outGain = (p.gain ?? 0.65) * 0.72;
      this.setParamCached(c, 'preGain', c.preGain.gain, targetPreGain, atTime);
      this.setParamCached(c, 'cabOut', c.cabOutGain.gain, targetCabOut, atTime);
      this.setParamCached(c, 'outL', c.L.i.gain, outGain, atTime, 0.015);
      this.setParamCached(c, 'outR', c.R.i.gain, outGain, atTime, 0.015);

      if (c.ampName !== st.amp || c.driveVal !== drive) {
        c.ampName = st.amp;
        c.driveVal = drive;
        c.ws1.curve = getAmpCurve(st.amp, drive * 0.65);
        c.ws2.curve = getAmpCurve(st.amp, drive);
      }

      const ts = p.screamer ?? 0;
      this.setParamCached(c, 'tsHp', c.tsHp.frequency, isAcoustic ? 65 : 72 + ts * 145, atTime);
      this.setParamCached(c, 'tsMid', c.tsMid.gain, ts * 7.2, atTime);

      const wah = p.wah ?? 0;
      if (wah > 0.05) {
        if (!c.wahStarted) {
          c.wahLfo.start();
          c.wahStarted = true;
        }
        if (!c.wahOn) {
          c.wahDepth.connect(c.wahFil.frequency);
          c.wahOn = true;
        }
        this.setParamCached(c, 'wahGain', c.wahFil.gain, 8.5, atTime, 0.02);
        this.setParamCached(c, 'wahFreq', c.wahLfo.frequency, wah, atTime, 0.02);
        this.setParamCached(c, 'wahDepth', c.wahDepth.gain, 760, atTime, 0.02);
      } else {
        this.setParamCached(c, 'wahGain', c.wahFil.gain, 0, atTime, 0.02);
        this.setParamCached(c, 'wahDepth', c.wahDepth.gain, 0, atTime, 0.02);
      }

      this.setParamCached(
        c,
        'preLp',
        c.preLp.frequency,
        (p.lpf ?? (isAcoustic ? 10500 : 6200)) * (1 - 0.3 * pm),
        atTime
      );
      this.setParamCached(c, 'pmBody', c.pmBody.gain, isCleanAmp ? 0 : pm * 5.8, atTime);
      this.setParamCached(
        c,
        'postLp',
        c.postLp.frequency,
        p.lpf !== undefined
          ? Math.min(isCleanAmp ? 11500 : 7200, p.lpf)
          : isAcoustic
          ? 9800
          : isCleanAmp
          ? 7400
          : inst === 'trem'
          ? 4600
          : 5400,
        atTime
      );
      this.setParamCached(
        c,
        'tightHp',
        c.tightHp.frequency,
        p.hpf ?? (isCleanAmp ? 70 : 84),
        atTime
      );

      if (p.bpf !== undefined) {
        if (c.bp.type !== 'bandpass') c.bp.type = 'bandpass';
        this.setParamCached(c, 'bpf', c.bp.frequency, p.bpf, atTime);
        this.setParamCached(c, 'bpq', c.bp.Q, p.lpq ?? 1.8, atTime);
      } else if (c.bp.type !== 'peaking') {
        c.bp.type = 'peaking';
        c.bp.gain.value = 0;
      }

      const chAmt = p.chorus ?? 0;
      if (chAmt > 0.005) {
        if (!c.chorusStarted) {
          c.chorusLfo.start();
          c.chorusStarted = true;
        }
        if (!c.chorusOn) {
          c.splitter.connect(c.cDlyL, 0);
          c.splitter.connect(c.cDlyR, 1);
          c.chorusWetL.connect(c.sumL);
          c.chorusWetR.connect(c.sumR);
          c.chorusOn = true;
        }
        this.setParamCached(c, 'chorL', c.chorusWetL.gain, chAmt * 0.68, atTime);
        this.setParamCached(c, 'chorR', c.chorusWetR.gain, chAmt * 0.68, atTime);
      } else {
        this.setParamCached(c, 'chorL', c.chorusWetL.gain, 0, atTime);
        this.setParamCached(c, 'chorR', c.chorusWetR.gain, 0, atTime);
      }

      const flgAmt = p.flanger ?? 0;
      if (flgAmt > 0.005) {
        if (!c.chorusStarted) {
          c.chorusLfo.start();
          c.chorusStarted = true;
        }
        if (!c.flangerOn) {
          c.splitter.connect(c.flangeDlyL, 0);
          c.splitter.connect(c.flangeDlyR, 1);
          c.flangeDlyL.connect(c.flangeFbL);
          c.flangeFbL.connect(c.flangeDlyL);
          c.flangeDlyR.connect(c.flangeFbR);
          c.flangeFbR.connect(c.flangeDlyR);
          c.flangeWetL.connect(c.sumL);
          c.flangeWetR.connect(c.sumR);
          c.flangerOn = true;
        }
        this.setParamCached(c, 'flgWL', c.flangeWetL.gain, flgAmt * 0.55, atTime);
        this.setParamCached(c, 'flgWR', c.flangeWetR.gain, flgAmt * 0.55, atTime);
        this.setParamCached(c, 'flgFbL', c.flangeFbL.gain, flgAmt * 0.58, atTime);
        this.setParamCached(c, 'flgFbR', c.flangeFbR.gain, flgAmt * 0.58, atTime);
      } else {
        this.setParamCached(c, 'flgWL', c.flangeWetL.gain, 0, atTime);
        this.setParamCached(c, 'flgWR', c.flangeWetR.gain, 0, atTime);
        this.setParamCached(c, 'flgFbL', c.flangeFbL.gain, 0, atTime);
        this.setParamCached(c, 'flgFbR', c.flangeFbR.gain, 0, atTime);
      }

      const phsAmt = p.phaser ?? 0;
      if (phsAmt > 0.005) {
        if (!c.phaserStarted) {
          c.phaserLfo.start();
          c.phaserStarted = true;
        }
        if (!c.phaserOn) {
          c.splitter.connect(c.apL1, 0);
          c.splitter.connect(c.apR1, 1);
          c.phaserWetL.connect(c.sumL);
          c.phaserWetR.connect(c.sumR);
          c.phaserOn = true;
        }
        this.setParamCached(c, 'phsL', c.phaserWetL.gain, phsAmt * 0.72, atTime);
        this.setParamCached(c, 'phsR', c.phaserWetR.gain, phsAmt * 0.72, atTime);
      } else {
        this.setParamCached(c, 'phsL', c.phaserWetL.gain, 0, atTime);
        this.setParamCached(c, 'phsR', c.phaserWetR.gain, 0, atTime);
      }

      const trem = p.tremolo ?? 0;
      if (trem > 0.05) {
        if (!c.tremStarted) {
          c.tremLfo.start();
          c.tremStarted = true;
        }
        if (!c.tremOn) {
          c.tremDepth.connect(c.tremGain.gain);
          c.tremDepth.connect(c.tremR.gain);
          c.tremOn = true;
        }
        this.setParamCached(c, 'trmF', c.tremLfo.frequency, trem, atTime);
        this.setParamCached(c, 'trmD', c.tremDepth.gain, 0.45, atTime);
      } else {
        this.setParamCached(c, 'trmD', c.tremDepth.gain, 0, atTime);
      }

      const defaultRoom = isCleanAmp ? 0.24 : 0.14;
      this.setParamCached(c, 'dsL', c.L.ds.gain, p.delay ?? 0, atTime, 0.015);
      this.setParamCached(c, 'dsR', c.R.ds.gain, p.delay ?? 0, atTime, 0.015);
      this.setParamCached(c, 'rsL', c.L.rs.gain, p.room ?? defaultRoom, atTime, 0.015);
      this.setParamCached(c, 'rsR', c.R.rs.gain, p.room ?? defaultRoom, atTime, 0.015);
      if (!dynPan) {
        if (p.pan !== undefined) {
          const center = this.toStereoPan(p.pan);
          const spread = 0.72 * (1 - Math.abs(center));
          this.setParamCached(c, 'panL', c.L.pan.pan, Math.max(-1, Math.min(1, center - spread)), atTime);
          this.setParamCached(c, 'panR', c.R.pan.pan, Math.max(-1, Math.min(1, center + spread)), atTime);
        } else {
          this.setParamCached(c, 'panL', c.L.pan.pan, -0.78, atTime);
          this.setParamCached(c, 'panR', c.R.pan.pan, 0.78, atTime);
        }
      }
    } else if (c.kind === 'b') {
      const drv = p.drive ?? (inst === 'wob' ? 0.24 : inst === '808' ? 0.16 : inst === 'sub' ? 0.02 : 0.08);
      if (c.driveVal !== drv) {
        c.driveVal = drv;
        c.ws.curve = this.getCurve(drv);
      }
      this.setParamCached(c, 'hp', c.hp.frequency, p.hpf ?? (inst === '808' || inst === 'sub' ? 28 : 34), atTime);
      this.setParamCached(
        c,
        'lp',
        c.lp.frequency,
        inst === 'wob' ? 18000 : (p.lpf ?? (inst === 'sub' ? 420 : inst === '808' ? 920 : 760)),
        atTime
      );
      this.setParamCached(c, 'lpq', c.lp.Q, 0.707, atTime);
      this.setParamCached(c, 'outB', c.L.i.gain, (p.gain ?? 0.65) * 0.76, atTime, 0.015);
      this.setParamCached(c, 'ds', c.L.ds.gain, p.delay || 0, atTime, 0.015);
      this.setParamCached(c, 'rs', c.L.rs.gain, p.room ?? 0, atTime, 0.015);
      if (!dynPan) {
        this.setParamCached(c, 'pan', c.L.pan.pan, this.toStereoPan(p.pan ?? 0.5), atTime);
      }
    } else if (c.kind === 's') {
      const defLp =
        inst === 'pluck' || inst === 'bell' || inst === 'piano' || inst === 'epiano' || inst === 'harp' || inst === 'koto'
          ? 15000
          : inst === 'organ'
          ? 9000
          : inst === 'vocal'
          ? 9500
          : inst === '8bit'
          ? 6400
          : inst === 'strings' || inst === 'cello' || inst === 'violin' || inst === 'sax'
          ? 5200
          : inst === 'saw'
          ? 5600
          : 3800;
      const defHp =
        inst === 'acid'
          ? 38
          : inst === 'violin' || inst === 'flute' || inst === 'bell' || inst === 'sax'
          ? 90
          : inst === 'vocal'
          ? 75
          : 48;
      const lpfTarget = p.lpf ?? defLp;
      this.setParamCached(c, 'lpL', c.inL.frequency, lpfTarget, atTime);
      this.setParamCached(c, 'lpR', c.inR.frequency, lpfTarget, atTime);
      if (p.lpq !== undefined) {
        this.setParamCached(c, 'lpqL', c.inL.Q, p.lpq, atTime);
        this.setParamCached(c, 'lpqR', c.inR.Q, p.lpq, atTime);
      }
      this.setParamCached(c, 'hpL', c.hpL.frequency, p.hpf ?? defHp, atTime);
      this.setParamCached(c, 'hpR', c.hpR.frequency, p.hpf ?? defHp, atTime);
      if (p.bpf !== undefined) {
        if (c.bpL.type !== 'bandpass') {
          c.bpL.type = 'bandpass';
          c.bpR.type = 'bandpass';
        }
        this.setParamCached(c, 'bpfL', c.bpL.frequency, p.bpf, atTime);
        this.setParamCached(c, 'bpfR', c.bpR.frequency, p.bpf, atTime);
        this.setParamCached(c, 'bpqL', c.bpL.Q, p.lpq ?? 1.8, atTime);
        this.setParamCached(c, 'bpqR', c.bpR.Q, p.lpq ?? 1.8, atTime);
      } else if (c.bpL.type !== 'peaking') {
        c.bpL.type = 'peaking';
        c.bpR.type = 'peaking';
        c.bpL.gain.value = 0;
        c.bpR.gain.value = 0;
      }

      const sChor = p.chorus ?? (inst === 'strings' || inst === 'epiano' || inst === 'organ' ? 0.35 : 0);
      if (sChor > 0.005) {
        if (!c.chorusStarted) {
          c.chorusLfo.start();
          c.chorusStarted = true;
        }
        if (!c.chorusOn) {
          c.bpL.connect(c.cDlyL);
          c.bpR.connect(c.cDlyR);
          c.chorusWetL.connect(c.sumL);
          c.chorusWetR.connect(c.sumR);
          c.chorusOn = true;
        }
        this.setParamCached(c, 'sChorL', c.chorusWetL.gain, sChor * 0.55, atTime);
        this.setParamCached(c, 'sChorR', c.chorusWetR.gain, sChor * 0.55, atTime);
      } else {
        this.setParamCached(c, 'sChorL', c.chorusWetL.gain, 0, atTime);
        this.setParamCached(c, 'sChorR', c.chorusWetR.gain, 0, atTime);
      }

      this.setParamCached(c, 'dsL', c.L.ds.gain, (p.delay || 0) * 0.5, atTime, 0.015);
      this.setParamCached(c, 'dsR', c.R.ds.gain, (p.delay || 0) * 0.5, atTime, 0.015);
      this.setParamCached(c, 'rsL', c.L.rs.gain, (p.room ?? c.rd) * 0.5, atTime, 0.015);
      this.setParamCached(c, 'rsR', c.R.rs.gain, (p.room ?? c.rd) * 0.5, atTime, 0.015);
      if (!dynPan) {
        if (p.pan !== undefined) {
          const center = this.toStereoPan(p.pan);
          const spread = 0.68 * (1 - Math.abs(center));
          this.setParamCached(c, 'panL', c.L.pan.pan, Math.max(-1, Math.min(1, center - spread)), atTime);
          this.setParamCached(c, 'panR', c.R.pan.pan, Math.max(-1, Math.min(1, center + spread)), atTime);
        } else {
          this.setParamCached(c, 'panL', c.L.pan.pan, -0.68, atTime);
          this.setParamCached(c, 'panR', c.R.pan.pan, 0.68, atTime);
        }
      }
      if (c.dyn) {
        this.setParamCached(c, 'dynLp', c.dyn.inFil.frequency, lpfTarget, atTime);
        if (p.lpq !== undefined) {
          this.setParamCached(c, 'dynLpq', c.dyn.inFil.Q, p.lpq, atTime);
        }
        this.setParamCached(c, 'dynHp', c.dyn.hp.frequency, p.hpf ?? defHp, atTime);
        if (p.bpf !== undefined) {
          if (c.dyn.bp.type !== 'bandpass') c.dyn.bp.type = 'bandpass';
          this.setParamCached(c, 'dynBpf', c.dyn.bp.frequency, p.bpf, atTime);
          this.setParamCached(c, 'dynBpq', c.dyn.bp.Q, p.lpq ?? 1.8, atTime);
        } else if (c.dyn.bp.type !== 'peaking') {
          c.dyn.bp.type = 'peaking';
          c.dyn.bp.gain.value = 0;
        }
        this.setParamCached(c, 'dynDs', c.dyn.ds.gain, (p.delay || 0) * 0.65, atTime, 0.015);
        this.setParamCached(c, 'dynRs', c.dyn.rs.gain, (p.room ?? c.rd) * 0.65, atTime, 0.015);
      }
    }

    return c;
  }

  private resolveChordFreqs(
    st: ResolvedTrackState,
    deg: number | null,
    baseMidi: number,
    shift: number,
    chordOverride?: string | null,
    parsed?: ReturnType<typeof parseNoteToken>
  ): number[] {
    const effChord = chordOverride !== undefined ? chordOverride : st.chord;
    return resolveTokenMidis(st.sc, st.oct, effChord, deg, baseMidi, shift, parsed).map((m) =>
      midiToFreq(m)
    );
  }

  private gtr(
    c: GuitarChain,
    st: ResolvedTrackState,
    freqs: number[],
    t: number,
    dur: number,
    isTrem = false,
    evPan01?: number,
    strumDir?: StrumDir | null,
    art?: NoteArticulation
  ): void {
    playGuitarVoice(this.getVoiceHost(), c, st, freqs, t, dur, isTrem, evPan01, strumDir, art);
  }

  private getSynthNoteTarget(
    c: SynthChain,
    st: ResolvedTrackState,
    evPan01?: number
  ): { inL: AudioNode; inR: AudioNode } {
    if (evPan01 === undefined) {
      return { inL: c.inL, inR: c.inR };
    }
    const ctx = this.ctx!;
    const p = st.p;
    const inst = st.inst;
    if (!c.dyn) {
      const defLp =
        inst === 'pluck' || inst === 'bell' || inst === 'piano' || inst === 'epiano' || inst === 'harp' || inst === 'koto'
          ? 15000
          : inst === 'organ'
          ? 9000
          : inst === 'vocal'
          ? 9500
          : inst === '8bit'
          ? 6400
          : inst === 'strings' || inst === 'cello' || inst === 'violin' || inst === 'sax'
          ? 5200
          : inst === 'saw'
          ? 5600
          : 3800;
      const defHp =
        inst === 'acid'
          ? 38
          : inst === 'violin' || inst === 'flute' || inst === 'bell' || inst === 'sax'
          ? 90
          : inst === 'vocal'
          ? 75
          : 48;
      const lpfTarget = p.lpf ?? defLp;
      const inFil = this.fil('lowpass', lpfTarget, undefined, p.lpq ?? (inst === 'saw' ? 1.2 : 0.7));
      const hp = this.fil('highpass', p.hpf ?? defHp);
      const bp =
        p.bpf !== undefined
          ? this.fil('bandpass', p.bpf, undefined, p.lpq ?? 1.8)
          : this.fil('peaking', 1000, 0, 1);
      const out = ctx.createGain();
      out.gain.value = 0.92;
      const ds = ctx.createGain();
      ds.gain.value = (p.delay || 0) * 0.65;
      const rs = ctx.createGain();
      rs.gain.value = (p.room ?? c.rd) * 0.65;
      inFil.connect(hp);
      hp.connect(bp);
      bp.connect(out);
      out.connect(this.musicBus);
      out.connect(ds);
      ds.connect(this.delayIn);
      out.connect(rs);
      rs.connect(this.revIn);
      c.dyn = { inFil, hp, bp, out, ds, rs };
    }

    const inL = ctx.createGain();
    const inR = ctx.createGain();
    inL.gain.value = 0.85;
    inR.gain.value = 0.85;
    const merger = ctx.createChannelMerger(2);
    const panNode = ctx.createStereoPanner();
    panNode.pan.value = this.toStereoPan(evPan01);
    const bypassLp =
      inst === 'pluck' ||
      inst === 'acid' ||
      inst === 'piano' ||
      inst === 'epiano' ||
      inst === 'brass' ||
      inst === 'bell';
    inL.connect(merger, 0, 0);
    inR.connect(merger, 0, 1);
    merger.connect(panNode);
    panNode.connect(bypassLp ? c.dyn.hp : c.dyn.inFil);
    this.trackAux(inL);
    this.trackAux(inR);
    this.trackAux(merger);
    this.trackAux(panNode);
    return { inL, inR };
  }

  private voice(
    c: TrackChain,
    st: ResolvedTrackState,
    freqs: number[],
    t: number,
    dur: number,
    evPan01?: number,
    phoneme?: string | null,
    art?: NoteArticulation,
    eventIdx = 0
  ): void {
    playMelodicOrBassVoice(
      this.getVoiceHost(),
      c,
      st,
      freqs,
      t,
      dur,
      evPan01,
      phoneme,
      art,
      eventIdx
    );
  }

  private fire(
    tr: Track,
    st: ResolvedTrackState,
    tok: string,
    dur: number,
    t: number,
    barDur: number,
    eventIdx: number,
    ph: number,
    shift: number,
    stackToks?: string[]
  ): void {
    let effSt = st;
    if (tr.hasDynamicParams()) {
      const dynP = tr.resolveEventParams(st, eventIdx, ph, tok);
      if (Object.keys(dynP).length > 0) {
        effSt = { ...st, p: { ...st.p, ...dynP } };
      }
    }
    const p = effSt.p;
    const evPan01 = tr.hasDynamicPan() ? tr.resolveEventPan(effSt, eventIdx, ph, tok) : undefined;
    const handle: ScheduledNoteHandle = {
      tStart: t,
      stopAt: t + dur + 0.5,
      srcs: [],
      envs: [],
      auxNodes: [],
    };
    this.activeCapture = handle;

    try {
      if (tr.kind === 'drum') {
        const dc = this.getDrumChain(tr, p, t, evPan01 !== undefined);
        if (evPan01 !== undefined) {
          const panVal = this.toStereoPan(evPan01);
          const hitPan = this.ctx!.createStereoPanner();
          hitPan.pan.value = panVal;
          hitPan.connect(dc.inp);
          this.trackAux(hitPan);
          let revBus: AudioNode = dc.revPan;
          if (tok === 'sd' || tok === 'ch' || tok === 'cp' || tok === 'im' || tok === 'rim') {
            const hitRevPan = this.ctx!.createStereoPanner();
            hitRevPan.pan.value = panVal;
            hitRevPan.connect(this.revIn);
            this.trackAux(hitRevPan);
            revBus = hitRevPan;
          }
          this.drum(tok, t, p, hitPan, revBus);
        } else {
          this.drum(tok, t, p, dc.inp, dc.revPan);
        }
        return;
      }

      const c = this.getChain(tr, effSt, t);

      // Simultaneous comma-chord stack (e.g. "0,4,7,9D" / "e2,b2,e3,g3U") on guitar strums cleanly
      if (
        stackToks &&
        stackToks.length > 1 &&
        effSt.inst === 'guitar' &&
        c.kind === 'g' &&
        !effSt.chord &&
        !tr.hasDynamicChord() &&
        !effSt.arp
      ) {
        const midis: number[] = [];
        let stackStrum: StrumDir | null = null;
        for (const stTok of stackToks) {
          const parsed = parseNoteToken(stTok, tr.parseMode);
          if (!parsed) continue;
          if (parsed.strum) stackStrum = parsed.strum;
          const mm = noteTokenMidi(parsed, effSt.sc, shift, effSt.oct);
          if (mm !== null) midis.push(mm);
        }
        if (midis.length === 0) return;
        midis.sort((a, b) => a - b);
        const freqs = midis.map((mm) => midiToFreq(mm));
        const d = Math.max(0.03, dur * (p.gate ?? 0.9));
        this.gtr(c, effSt, freqs, t, d, false, evPan01, stackStrum);
        return;
      }

      const parsed = parseNoteToken(tok, tr.parseMode);
      if (!parsed) return;
      const m = noteTokenMidi(parsed, effSt.sc, shift, effSt.oct);
      if (m === null) return;
      const deg = parsed.deg;
      const strumDir = parsed.strum;
      const fromM = slideFromMidi(parsed, effSt.sc, shift, effSt.oct);
      const art: NoteArticulation | undefined =
        fromM !== null || parsed.bend > 0 || parsed.vib || parsed.legato
          ? {
              slideSemis: fromM !== null ? fromM - m : 0,
              slidePath: slidePathOffsets(parsed, effSt.sc, shift, effSt.oct) ?? undefined,
              bendSemis: parsed.bend,
              vib: parsed.vib,
              legato: parsed.legato,
            }
          : undefined;

      // .arp("up"|"trance"|...) track modifier: expands note/chord into arpeggiated steps across dur
      if (effSt.arp) {
        const patDef = ARP_PATTERNS[effSt.arp.toLowerCase()] || ARP_PATTERNS.updown;
        const offs = patDef.offsets;
        const totalSteps = Math.max(
          offs.length,
          Math.round(offs.length * Math.max(1, (dur / barDur) * patDef.defMult))
        );
        const stepDur = dur / totalSteps;
        const noteLen = Math.max(0.03, stepDur * (p.gate ?? 0.88));
        const chordSemis = parsed.chordQuality ? CHORD_SYMBOL_INTERVALS[parsed.chordQuality] : null;
        for (let stepIdx = 0; stepIdx < totalSteps; stepIdx++) {
          const off = offs[stepIdx % offs.length];
          const stepT = t + stepIdx * stepDur;
          const stepPan = tr.hasDynamicPan()
            ? tr.resolveEventPan(
                effSt,
                eventIdx * totalSteps + stepIdx,
                ph + (stepIdx / totalSteps) * (dur / barDur),
                tok
              )
            : evPan01;
          let stepMidi: number;
          if (chordSemis && chordSemis.length > 0) {
            const len = chordSemis.length;
            const octShift = Math.floor(off / len) * 12;
            const idx = ((off % len) + len) % len;
            stepMidi = m + chordSemis[idx] + octShift;
          } else if (deg !== null) {
            stepMidi = effSt.sc.midi(deg + off, shift) + 12 * effSt.oct;
          } else {
            stepMidi = m + Math.round(off * 1.7);
          }
          const freqs = [midiToFreq(stepMidi)];
          if (effSt.inst === 'guitar' && c.kind === 'g') {
            const stepArt = art
              ? {
                  slideSemis: stepIdx === 0 ? art.slideSemis : 0,
                  bendSemis: art.bendSemis,
                  vib: art.vib,
                  legato: art.legato,
                }
              : undefined;
            this.gtr(c, effSt, freqs, stepT, noteLen, false, stepPan, strumDir, stepArt);
          } else {
            this.voice(
              c,
              effSt,
              freqs,
              stepT,
              noteLen,
              stepPan,
              parsed.phoneme ?? effSt.ipa,
              art,
              eventIdx * totalSteps + stepIdx
            );
          }
        }
        return;
      }

      const evChord = tr.hasDynamicChord() ? tr.resolveEventChord(effSt, ph) : effSt.chord;
      const freqs = this.resolveChordFreqs(effSt, deg, m, shift, evChord, parsed);
      const d = Math.max(0.03, dur * (p.gate ?? 0.9));

      if (effSt.inst === 'trem' && c.kind === 'g') {
        const sd = barDur / 32;
        for (let x = 0, ti = 0; x < d; x += sd, ti++) {
          const tremArt = art
            ? {
                slideSemis: ti === 0 ? art.slideSemis : 0,
                bendSemis: art.bendSemis,
                vib: art.vib,
                legato: ti === 0 ? art.legato : true,
              }
            : undefined;
          this.gtr(c, effSt, freqs, t + x, sd * 0.94, true, evPan01, undefined, tremArt);
        }
      } else if (effSt.inst === 'guitar' && c.kind === 'g') {
        this.gtr(c, effSt, freqs, t, d, false, evPan01, strumDir, art);
      } else {
        this.voice(c, effSt, freqs, t, d, evPan01, parsed.phoneme ?? effSt.ipa, art, eventIdx);
      }
    } finally {
      this.activeCapture = null;
      if (handle.srcs.length > 0 || handle.envs.length > 0) {
        this.scheduledNotes.push(handle);
      }
    }
  }

  seekToBar(bar1Based: number): void {
    const targetCycle = Math.max(0, bar1Based - 1);
    this.eventSeq = new WeakMap<Track, number>();
    this.lastDuckT = -1;
    if (this.paused && !this.playing) {
      this.pausedCyc = targetCycle;
      return;
    }
    if (this.ctx && this.playing) {
      this.clearFutureFrom(0);
      this.anchorC = targetCycle;
      this.anchorT = this.ctx.currentTime + 0.025;
      this.schedTo = targetCycle;
      this.tick();
    }
  }

  private prewarmTracks(tracks: Track[]): void {
    if (!this.ctx) return;
    let initBufs = 0;
    for (const tr of tracks) {
      if (!this.isTrackAudible(tr)) continue;
      let firstActive: ResolvedTrackState | null = null;
      for (let b0 = 0; b0 < 16; b0++) {
        try {
          const st = tr.resolveAtBar(b0);
          if (st.active) {
            firstActive = st;
            break;
          }
        } catch {
          /* ignore */
        }
      }
      if (!firstActive || (firstActive.inst !== 'guitar' && firstActive.inst !== 'trem')) continue;
      const isAcoustic = firstActive.amp === 'acoustic';
      const effCab = isAcoustic && firstActive.cab === 'v30' ? 'acoustic' : firstActive.cab;
      const isCleanAmp = firstActive.amp === 'clean' || isAcoustic;
      const drive = firstActive.p.drive ?? (isAcoustic ? 0.05 : isCleanAmp ? 0.12 : 0.78);
      try {
        getCabinetIR(this.ctx, effCab);
        getAmpCurve(firstActive.amp, drive * 0.65);
        getAmpCurve(firstActive.amp, drive);
      } catch {
        /* ignore */
      }
      if (initBufs < 4 && firstActive.pat) {
        try {
          const evs = firstActive.pat.events(firstActive.localCycle);
          const pm = firstActive.p.pm ?? (firstActive.inst === 'trem' ? 0.2 : 0.65);
          for (let ei = 0; ei < evs.length && initBufs < 4; ei++) {
            const pTok = parseNoteToken(evs[ei].tok, tr.parseMode);
            if (!pTok) continue;
            const mm = noteTokenMidi(pTok, firstActive.sc, 0, firstActive.oct);
            if (mm === null) continue;
            const evChord = tr.hasDynamicChord()
              ? tr.resolveEventChord(firstActive, evs[ei].t0)
              : firstActive.chord;
            const freqs = this.resolveChordFreqs(firstActive, pTok.deg, mm, 0, evChord, pTok);
            for (const ff of freqs) {
              if (!hasPluckedStringBuffer(this.ctx, ff, pm, firstActive.pickup, isAcoustic, 0)) {
                getPluckedStringBuffer(this.ctx, ff, pm, firstActive.pickup, isAcoustic, 0);
                initBufs++;
              }
              if (!hasPluckedStringBuffer(this.ctx, ff, pm, firstActive.pickup, isAcoustic, 1)) {
                getPluckedStringBuffer(this.ctx, ff, pm, firstActive.pickup, isAcoustic, 1);
                initBufs++;
              }
              if (initBufs >= 4) break;
            }
          }
        } catch {
          /* ignore */
        }
      }
    }
  }

  private prewarmEvent(ev: QueuedEvent): number {
    if (ev.prewarmed || !this.ctx) return 0;
    ev.prewarmed = true;
    const { st, tok, shift, stackToks } = ev;
    if (ev.tr.kind !== 'note' || (st.inst !== 'guitar' && st.inst !== 'trem')) return 0;
    const pm = st.p.pm ?? (st.inst === 'trem' ? 0.2 : 0.65);
    const isAcoustic = st.amp === 'acoustic';
    let created = 0;
    if (
      stackToks &&
      stackToks.length > 1 &&
      st.inst === 'guitar' &&
      !st.chord &&
      !ev.tr.hasDynamicChord() &&
      !st.arp
    ) {
      for (const sTok of stackToks) {
        const pTok = parseNoteToken(sTok, ev.tr.parseMode);
        if (!pTok) continue;
        const mm = noteTokenMidi(pTok, st.sc, shift, st.oct);
        if (mm === null) continue;
        const ff = midiToFreq(mm);
        if (!hasPluckedStringBuffer(this.ctx, ff, pm, st.pickup, isAcoustic, 0)) created++;
        getPluckedStringBuffer(this.ctx, ff, pm, st.pickup, isAcoustic, 0);
        if (!hasPluckedStringBuffer(this.ctx, ff, pm, st.pickup, isAcoustic, 1)) created++;
        getPluckedStringBuffer(this.ctx, ff, pm, st.pickup, isAcoustic, 1);
      }
      return created;
    }
    const parsed = parseNoteToken(tok, ev.tr.parseMode);
    if (!parsed) return 0;
    const m = noteTokenMidi(parsed, st.sc, shift, st.oct);
    if (m === null) return 0;
    const evChord = ev.tr.hasDynamicChord() ? ev.tr.resolveEventChord(st, ev.ph) : st.chord;
    const freqs = this.resolveChordFreqs(st, parsed.deg, m, shift, evChord, parsed);
    for (let i = 0; i < freqs.length; i++) {
      if (!hasPluckedStringBuffer(this.ctx, freqs[i], pm, st.pickup, isAcoustic, 0)) created++;
      getPluckedStringBuffer(this.ctx, freqs[i], pm, st.pickup, isAcoustic, 0);
      if (!hasPluckedStringBuffer(this.ctx, freqs[i], pm, st.pickup, isAcoustic, 1)) created++;
      getPluckedStringBuffer(this.ctx, freqs[i], pm, st.pickup, isAcoustic, 1);
    }
    return created;
  }

  private tick(): void {
    if (!this.ctx || !this.playing) return;
    const t0 = this.nowMs();
    try {
      if ((this.ctx as { state?: string }).state === 'suspended') {
        this.resumeLiveCtx();
      }

      const b = this.bar();
      const now = this.ctx.currentTime;

      // 1. Prune completed note handles WITHOUT calling s.stop(0) so zero InvalidStateError exceptions occur
      if (this.scheduledNotes.length > 0) {
        let writeIdx = 0;
        for (let i = 0; i < this.scheduledNotes.length; i++) {
          const h = this.scheduledNotes[i];
          if (h.stopAt >= now - 0.15) {
            this.scheduledNotes[writeIdx++] = h;
          } else {
            this.disconnectHandle(h, false);
          }
        }
        this.scheduledNotes.length = writeIdx;
      }

      const curCyc = this.anchorC + (now - this.anchorT) / b;
      const mod = this.modProvider();
      this.keyShift = this.getKeyShiftAtCycle(this.wrapCycleForLoop(curCyc), mod);

      // Recover cleanly if browser tab was suspended/throttled
      if (this.schedTo < curCyc - 0.05 / b) {
        this.schedTo = curCyc;
      }

      const dotted8th = Math.min(1.88, (b * 3) / 16);
      if (Math.abs(dotted8th - this.lastDlyTime) > 1e-4) {
        this.lastDlyTime = dotted8th;
        this.dly.delayTime.setTargetAtTime(dotted8th, now, 0.025);
        this.dlyR.delayTime.setTargetAtTime(Math.min(1.9, dotted8th + 0.011), now, 0.025);
      }

      // Stage 1: Evaluate patterns & queue events up to lookaheadSec (default 5s) WITHOUT allocating WebAudio nodes yet
      const a = this.schedTo;
      const targetCyc = this.anchorC + (now + this.lookaheadSec - this.anchorT) / b;
      const urgentCyc =
        this.anchorC + (now + Math.min(this.lookaheadSec, 0.35) - this.anchorT) / b;
      const chunkCyc = 0.25 / b;
      const end = Math.min(targetCyc, Math.max(urgentCyc, a + chunkCyc));

      if (end > a + 1e-9) {
        const tracks = this.tracksProvider();
        let added = false;
        for (const tr of tracks) {
          if (!this.isTrackAudible(tr)) continue;
          const f = tr.fastVal;
          for (let k = Math.floor(a * f); k <= Math.floor(end * f); k++) {
            const effK = this.wrapBarForLoop(k, f);
            let st: ResolvedTrackState;
            let evs;
            try {
              st = tr.resolveAtBar(effK);
              if (!st.active || !st.pat) continue;
              evs = st.pat.events(st.localCycle);
            } catch {
              continue;
            }
            const groupGuitarStack =
              tr.kind === 'note' &&
              st.inst === 'guitar' &&
              !st.chord &&
              !tr.hasDynamicChord() &&
              !st.arp;
            for (let ei = 0; ei < evs.length; ei++) {
              const e = evs[ei];
              let stackToks: string[] | undefined;
              if (groupGuitarStack && ei + 1 < evs.length) {
                const next = evs[ei + 1];
                if (Math.abs(next.t0 - e.t0) < 1e-6 && Math.abs(next.t1 - e.t1) < 1e-6) {
                  stackToks = [e.tok];
                  while (
                    ei + 1 < evs.length &&
                    Math.abs(evs[ei + 1].t0 - e.t0) < 1e-6 &&
                    Math.abs(evs[ei + 1].t1 - e.t1) < 1e-6
                  ) {
                    ei++;
                    stackToks.push(evs[ei].tok);
                  }
                }
              }
              const ac = (k + e.t0) / f;
              const tt = this.anchorT + (ac - this.anchorC) * b;
              if (ac >= a && ac < end && tt > now - 0.03) {
                const dj = this.dj;
                if (dj && !dj.eventAllowed(tr.name, st.sectionName, ac)) continue;
                const evSt = dj ? dj.applyToState(tr.name, st, ac, tr.kind) : st;
                const dur = ((e.t1 - e.t0) / f) * b;
                const seq = this.eventSeq.get(tr) ?? 0;
                this.eventSeq.set(tr, seq + 1);
                const evShift = this.getKeyShiftAtCycle(effK / f, mod);
                this.pendingEvents.push({
                  ac,
                  t: Math.max(tt, now + 0.005),
                  dur,
                  barDur: b,
                  tr,
                  st: evSt,
                  tok: e.tok,
                  stackToks,
                  eventIdx: seq,
                  ph: e.t0,
                  shift: evShift,
                });
                added = true;
              }
            }
          }
        }
        if (added && this.pendingIdx < this.pendingEvents.length) {
          if (this.pendingIdx > 0) {
            this.pendingEvents = this.pendingEvents.slice(this.pendingIdx);
            this.pendingIdx = 0;
          }
          this.pendingEvents.sort((x, y) => x.t - y.t);
        }
        this.schedTo = end;
      }

      // Stage 1b: Pre-warm up to 2 uncached string buffers (max 2.2ms budget per tick) so Stage 2 never stalls
      let createdBufs = 0;
      const tWarmStart = this.nowMs();
      for (let i = this.pendingIdx; i < this.pendingEvents.length; i++) {
        const ev = this.pendingEvents[i];
        if (!ev.prewarmed) {
          try {
            createdBufs += this.prewarmEvent(ev);
          } catch {
            /* ignore */
          }
          if (createdBufs >= 2 || this.nowMs() - tWarmStart >= 2.2) break;
        }
      }

      // Stage 2: Materialize WebAudio nodes ONLY within tight audioHorizonSec (0.42s) so live graph stays ~10x lighter!
      const matHorizon = now + Math.max(0.14, Math.min(this.lookaheadSec, this.audioHorizonSec));
      while (this.pendingIdx < this.pendingEvents.length) {
        const ev = this.pendingEvents[this.pendingIdx];
        if (ev.t > matHorizon) break;
        this.pendingIdx++;
        try {
          this.fire(
            ev.tr,
            ev.st,
            ev.tok,
            ev.dur,
            Math.max(ev.t, now + 0.004),
            ev.barDur,
            ev.eventIdx,
            ev.ph,
            ev.shift,
            ev.stackToks
          );
        } catch {
          // Never allow a single event error to wedge the scheduler
        }
      }
      if (this.pendingIdx > 64 && this.pendingIdx * 2 >= this.pendingEvents.length) {
        this.pendingEvents = this.pendingEvents.slice(this.pendingIdx);
        this.pendingIdx = 0;
      }
    } finally {
      const dt = Math.max(0, this.nowMs() - t0);
      this.perfTicks++;
      this.perfLastMs = dt;
      this.perfSumMs += dt;
      if (dt > this.perfMaxMs) this.perfMaxMs = dt;
      if (dt > 20) this.perfOverruns++;
    }
  }

  async renderOfflineWav(opts: {
    tracks: Track[];
    mod: AutoModConfig | null;
    startBar1?: number;
    bars: number;
    bpm: number;
    meterNum?: number;
    meterDen?: number;
    masterVolume?: number;
    soloNames?: Set<string>;
    sampleRate?: number;
  }): Promise<Blob> {
    const sr = opts.sampleRate ?? 44100;
    const clampBpm = Math.max(40, Math.min(260, opts.bpm));
    const mNum = Math.max(1, Math.min(16, Math.round(opts.meterNum ?? this.meterNum ?? 4)));
    const rawD = Math.round(opts.meterDen ?? this.meterDen ?? 4);
    const mDen = rawD === 2 || rawD === 4 || rawD === 8 || rawD === 16 ? rawD : 4;
    const barDur = (60 / clampBpm) * mNum * (4 / mDen);
    const startBar0 = Math.max(0, (opts.startBar1 ?? 1) - 1);
    const numBars = Math.max(1, Math.round(opts.bars));
    const tailSec = 1.6;
    const totalSec = numBars * barDur + tailSec;
    const totalFrames = Math.ceil(totalSec * sr);

    const offline = new OfflineAudioContext(2, totalFrames, sr);
    const engine = new AudioEngine();
    engine.bpm = clampBpm;
    engine.meterNum = mNum;
    engine.meterDen = mDen;
    engine.masterVolume = opts.masterVolume ?? this.masterVolume;
    if (opts.soloNames) engine.soloNames = new Set(opts.soloNames);
    engine.initAudio(offline);

    const dotted8th = Math.min(1.88, (barDur * 3) / 16);
    engine.dly.delayTime.setValueAtTime(dotted8th, 0);
    engine.dlyR.delayTime.setValueAtTime(Math.min(1.9, dotted8th + 0.011), 0);

    interface OffEv {
      t: number;
      dur: number;
      tr: Track;
      st: ResolvedTrackState;
      tok: string;
      stackToks?: string[];
      seq: number;
      ph: number;
      shift: number;
    }
    const events: OffEv[] = [];
    for (const tr of opts.tracks) {
      if (!engine.isTrackAudible(tr)) continue;
      const f = tr.fastVal;
      let seq = 0;
      const kStart = Math.floor(startBar0 * f);
      const kEnd = Math.floor((startBar0 + numBars) * f) - 1;
      for (let k = kStart; k <= kEnd; k++) {
        let st: ResolvedTrackState;
        let evs;
        try {
          st = tr.resolveAtBar(k);
          if (!st.active || !st.pat) continue;
          evs = st.pat.events(st.localCycle);
        } catch {
          continue;
        }
        const groupGuitarStack =
          tr.kind === 'note' &&
          st.inst === 'guitar' &&
          !st.chord &&
          !tr.hasDynamicChord() &&
          !st.arp;
        for (let ei = 0; ei < evs.length; ei++) {
          const e = evs[ei];
          let stackToks: string[] | undefined;
          if (groupGuitarStack && ei + 1 < evs.length) {
            const next = evs[ei + 1];
            if (Math.abs(next.t0 - e.t0) < 1e-6 && Math.abs(next.t1 - e.t1) < 1e-6) {
              stackToks = [e.tok];
              while (
                ei + 1 < evs.length &&
                Math.abs(evs[ei + 1].t0 - e.t0) < 1e-6 &&
                Math.abs(evs[ei + 1].t1 - e.t1) < 1e-6
              ) {
                ei++;
                stackToks.push(evs[ei].tok);
              }
            }
          }
          const ac = (k + e.t0) / f;
          const relAc = ac - startBar0;
          if (relAc < 0 || relAc >= numBars) continue;
          const t = 0.02 + relAc * barDur;
          const dur = ((e.t1 - e.t0) / f) * barDur;
          const evShift = engine.getKeyShiftAtCycle(ac, opts.mod);
          events.push({ t, dur, tr, st, tok: e.tok, stackToks, seq: seq++, ph: e.t0, shift: evShift });
        }
      }
    }
    events.sort((a, b) => a.t - b.t);
    for (const ev of events) {
      try {
        engine.fire(ev.tr, ev.st, ev.tok, ev.dur, ev.t, barDur, ev.seq, ev.ph, ev.shift, ev.stackToks);
      } catch {
        /* ignore single malformed event */
      }
    }

    const rendered = await offline.startRendering();
    engine.pruneChains();
    return encodeAudioBufferToWav(rendered);
  }
}

export function encodeStereoChunksToWav(
  leftChunks: Float32Array[],
  rightChunks: Float32Array[],
  totalFrames: number,
  sampleRate: number
): Blob {
  const numCh = 2;
  const dataBytes = totalFrames * numCh * 2;
  const ab = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(ab);

  const writeStr = (off: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i));
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, numCh, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * numCh * 2, true);
  view.setUint16(32, numCh * 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataBytes, true);

  let offset = 44;
  for (let c = 0; c < leftChunks.length; c++) {
    const ch0 = leftChunks[c];
    const ch1 = rightChunks[c] ?? ch0;
    for (let i = 0; i < ch0.length; i++) {
      const l = Math.max(-1, Math.min(1, ch0[i]));
      view.setInt16(offset, l < 0 ? l * 0x8000 : l * 0x7fff, true);
      offset += 2;
      const r = Math.max(-1, Math.min(1, ch1[i]));
      view.setInt16(offset, r < 0 ? r * 0x8000 : r * 0x7fff, true);
      offset += 2;
    }
  }
  return new Blob([ab], { type: 'audio/wav' });
}

export function encodeAudioBufferToWav(buffer: AudioBuffer): Blob {
  const numCh = Math.min(2, buffer.numberOfChannels);
  const len = buffer.length;
  const ch0 = buffer.getChannelData(0);
  const ch1 = numCh > 1 ? buffer.getChannelData(1) : ch0;
  return encodeStereoChunksToWav([ch0], [ch1], len, buffer.sampleRate);
}
