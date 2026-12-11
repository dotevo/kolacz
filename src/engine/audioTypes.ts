import { ResolvedTrackState, StrumDir, Track, TrackParams } from './dsl';

export interface NoteArticulation {
  slideSemis?: number;
  /** Smooth glide through several pitches: semitone offsets from the final pitch (last entry is 0). */
  slidePath?: number[];
  bendSemis?: number;
  vib?: boolean;
  legato?: boolean;
}

export interface LoopRange {
  startBar: number; // 1-based inclusive
  endBar: number; // 1-based inclusive
}

export interface AudioPerfStats {
  tickCount: number;
  tickLastMs: number;
  tickAvgMs: number;
  tickMaxMs: number;
  overrunCount: number;
  scheduledHandles: number;
  liveSources: number;
  pendingQueue: number;
  chainsCount: number;
  sampleRate: number;
  baseLatencyMs: number;
  outputLatencyMs: number;
  strings: number;
  curves: number;
  cabs: number;
}

export interface OutBus {
  i: GainNode;
  pan: StereoPannerNode;
  ds: GainNode;
  rs: GainNode;
}

export interface GuitarChain {
  kind: 'g';
  inpL: GainNode;
  inpR: GainNode;
  tsHp: BiquadFilterNode;
  tsMid: BiquadFilterNode;
  wahFil: BiquadFilterNode;
  wahLfo: OscillatorNode;
  wahDepth: GainNode;
  preLp: BiquadFilterNode;
  tightHp: BiquadFilterNode;
  preGain: GainNode;
  ws1: WaveShaperNode;
  ws2: WaveShaperNode;
  cabConv: ConvolverNode;
  pmBody: BiquadFilterNode;
  postLp: BiquadFilterNode;
  bp: BiquadFilterNode;
  cabOutGain: GainNode;
  splitter: ChannelSplitterNode;
  sumL: GainNode;
  sumR: GainNode;
  // Stereo Modulation rack (lazy-connected when active)
  chorusWetL: GainNode;
  chorusWetR: GainNode;
  chorusLpL: BiquadFilterNode;
  chorusLpR: BiquadFilterNode;
  cDlyL: DelayNode;
  cDlyR: DelayNode;
  chorusLfo: OscillatorNode;
  chorusDepthL: GainNode;
  chorusDepthR: GainNode;
  flangeFbL: GainNode;
  flangeFbR: GainNode;
  flangeWetL: GainNode;
  flangeWetR: GainNode;
  flangeDlyL: DelayNode;
  flangeDlyR: DelayNode;
  apL1: BiquadFilterNode;
  apR1: BiquadFilterNode;
  phaserWetL: GainNode;
  phaserWetR: GainNode;
  phaserLfo: OscillatorNode;
  phaserDepth: GainNode;
  tremGain: GainNode;
  tremR: GainNode;
  tremLfo: OscillatorNode;
  tremDepth: GainNode;
  wahStarted: boolean;
  chorusStarted: boolean;
  phaserStarted: boolean;
  tremStarted: boolean;
  wahOn: boolean;
  chorusOn: boolean;
  flangerOn: boolean;
  phaserOn: boolean;
  tremOn: boolean;
  L: OutBus;
  R: OutBus;
  ampName: string;
  cabName: string;
  driveVal?: number;
  pm: number;
}

export interface BassChain {
  kind: 'b';
  ws: WaveShaperNode;
  hp: BiquadFilterNode;
  lp: BiquadFilterNode;
  inp: AudioNode;
  sub: AudioNode;
  L: OutBus;
  driveVal?: number;
}

export interface SynthChain {
  kind: 's';
  inL: BiquadFilterNode;
  inR: BiquadFilterNode;
  hpL: BiquadFilterNode;
  hpR: BiquadFilterNode;
  bpL: BiquadFilterNode;
  bpR: BiquadFilterNode;
  sumL: GainNode;
  sumR: GainNode;
  cDlyL: DelayNode;
  cDlyR: DelayNode;
  chorusWetL: GainNode;
  chorusWetR: GainNode;
  chorusLfo: OscillatorNode;
  chorusDepthL: GainNode;
  chorusDepthR: GainNode;
  chorusStarted: boolean;
  chorusOn: boolean;
  L: OutBus;
  R: OutBus;
  rd: number;
  dyn?: {
    inFil: BiquadFilterNode;
    hp: BiquadFilterNode;
    bp: BiquadFilterNode;
    out: GainNode;
    ds: GainNode;
    rs: GainNode;
  };
  lastVocalNote?: { t: number; outs: GainNode[]; burstBus?: GainNode };
}

export interface DrumTrackChain {
  kind: 'd';
  hp: BiquadFilterNode;
  lp: BiquadFilterNode;
  bp: BiquadFilterNode;
  inp: AudioNode;
  revPan: StereoPannerNode;
  out: OutBus;
}

export type TrackChain = GuitarChain | BassChain | SynthChain | DrumTrackChain;

export interface ScheduledNoteHandle {
  tStart: number;
  stopAt: number;
  srcs: AudioScheduledSourceNode[];
  envs: GainNode[];
  auxNodes: AudioNode[];
}

export interface QueuedEvent {
  ac: number;
  t: number;
  dur: number;
  barDur: number;
  tr: Track;
  st: ResolvedTrackState;
  tok: string;
  stackToks?: string[];
  eventIdx: number;
  ph: number;
  shift: number;
  prewarmed?: boolean;
}

export interface AudioVoiceHost {
  readonly ctx: BaseAudioContext;
  readonly bpm: number;
  readonly noiseBuf: AudioBuffer;
  readonly cymbalBuf: AudioBuffer;
  readonly vocalWaveScale: number[];
  bkFoot: number;
  bar(): number;
  safeFreq(f: number): number;
  toStereoPan(pan01: number): number;
  trackSrc(src: AudioScheduledSourceNode, stopAt: number): void;
  trackEnv(g: GainNode): void;
  trackAux(node: AudioNode): void;
  env(g: GainNode, t: number, a: number, pk: number, hold: number, rel: number): void;
  osc(type: OscillatorType, f: number, t: number, end: number, det?: number): OscillatorNode;
  waveOsc(name: string, f: number, t: number, end: number, det?: number): OscillatorNode;
  fil(ty: BiquadFilterType, fr: number, gn?: number, q?: number): BiquadFilterNode;
  nz(
    t: number,
    dur: number,
    type: BiquadFilterType,
    freq: number,
    peak: number,
    bus: AudioNode,
    rel: number,
    q?: number,
    useCymbal?: boolean
  ): void;
  duck(t: number, d: number): void;
  getCurve(d: number): Float32Array<ArrayBuffer>;
  attachVibrato(
    params: AudioParam[],
    t: number,
    end: number,
    vibAmount?: number,
    delaySec?: number,
    rateHz?: number
  ): void;
  applyArticulation(
    paramBases: { param: AudioParam; base: number }[],
    t: number,
    dur: number,
    end: number,
    art?: NoteArticulation
  ): void;
  getSynthNoteTarget(
    c: SynthChain,
    st: ResolvedTrackState,
    evPan01?: number
  ): { inL: AudioNode; inR: AudioNode };
}

export type PlayGuitarFn = (
  c: GuitarChain,
  st: ResolvedTrackState,
  freqs: number[],
  t: number,
  dur: number,
  isTrem?: boolean,
  evPan01?: number,
  strumDir?: StrumDir | null,
  art?: NoteArticulation
) => void;

export type PlayDrumFn = (
  name: string,
  t: number,
  p: TrackParams,
  bus: AudioNode,
  revBus: AudioNode
) => void;
