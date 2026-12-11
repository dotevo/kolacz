// Drives a DjConsole against the audio engine: keeps its clock in sync, commits staged changes
// on quantisation boundaries, performs section jumps and ramps the tempo.

import { DjConsole } from './djConsole';

export interface DjAudioLike {
  playing: boolean;
  bpm: number;
  bar(): number;
  /** Absolute cycle (bars since playback start), not wrapped by loops; null when stopped. */
  rawCyc(): number | null;
  rescheduleAhead(horizonSec?: number): void;
  setBpm(v: number): void;
  seekToBar(bar1Based: number): void;
}

/** A jump is performed this many seconds before its boundary (seekToBar lands ~25 ms later). */
const JUMP_LEAD_SEC = 0.04;
const BPM_STEP_MS = 100;
const BPM_EPS = 0.25;

export class DjController {
  private wasPlaying = false;
  private lastRaw = 0;
  private lastBpmMs = -1e9;
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(readonly dj: DjConsole, private audio: DjAudioLike, private now: () => number = () => Date.now()) {}

  start(periodMs = 20): void {
    if (this.timer !== null) return;
    this.timer = setInterval(() => this.step(), periodMs);
  }

  stop(): void {
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
  }

  step(): void {
    const a = this.audio;
    const dj = this.dj;
    const raw = a.playing ? a.rawCyc() : null;
    const playing = raw !== null;
    if (playing && raw! < this.lastRaw - 0.5) dj.settle(this.lastRaw); // user sought backwards / restarted
    dj.clock = { cyc: raw ?? this.lastRaw, barSec: a.bar(), playing };
    if (playing) this.lastRaw = raw!;
    else if (this.wasPlaying) {
      dj.settle(this.lastRaw);
      this.lastRaw = 0;
    }
    this.wasPlaying = playing;

    if (dj.autoCommit() && playing) a.rescheduleAhead(0.08);

    if (playing && dj.jumpDue) {
      const remaining = (dj.jumpDue.c - raw!) * dj.clock.barSec;
      if (remaining <= JUMP_LEAD_SEC) {
        const target = dj.jumpDue.bar0;
        dj.settle(dj.jumpDue.c + 1e-6);
        a.seekToBar(target + 1);
        this.lastRaw = target;
      }
    }

    const v = dj.bpmAt(raw ?? this.lastRaw);
    const t = this.now();
    if (v !== undefined && Math.abs(v - a.bpm) >= BPM_EPS && t - this.lastBpmMs >= BPM_STEP_MS) {
      this.lastBpmMs = t;
      a.setBpm(v);
    }
  }
}
