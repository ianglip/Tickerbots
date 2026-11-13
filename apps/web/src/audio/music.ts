/**
 * Background music: an original, generative two-piece score played live with the Web
 * Audio API. The pad, arp and bass are played on recordings of a real transistor organ
 * (organ.ts); everything else is synthesized.
 *
 * The sound world is cinematic, space-themed ambient electronica: slow warm pads
 * through a drifting low-pass, plucked arps in a long ping-pong delay, glassy bells, a
 * round sub and a big procedural hall. Two pieces share it, both in D lydian:
 *   menu  floating and beatless (menu.ts): workshop, Academy, tour
 *   game  the same world with a pulse (game.ts): the Pit and Live
 * Each piece runs on its own clock and kit; changing piece crossfades them over about
 * two seconds, and a piece that is already playing is never restarted. Notes go out
 * through a lookahead scheduler. The master chain is glue compression, a start/stop
 * fade, the player's volume, then an analyser for the level meter. Turning the music
 * off (or hiding the tab) fades out and suspends the AudioContext.
 */
import { GAME_DELAY, GameScore } from './game.ts';
import { hash, impulse, Kit, Line, makeShared, rng, type Score } from './kit.ts';
import { MENU_DELAY, MenuScore } from './menu.ts';
import { loadOrgan, type Organ } from './organ.ts';
import { clampVolume, loadVolume, meterLevel, type Piece, volumeGain } from './prefs.ts';

export type { Piece } from './prefs.ts';

export interface Music {
  /** Must be called from a user gesture (autoplay policy). Lazily creates the AudioContext; idempotent; resumes a suspended context. Fades in over ~1.5 s. */
  start(): Promise<void>;
  /** Fade out (~0.6 s), then stop scheduling and suspend the context. start() picks up where it left off. */
  stop(): void;
  /** Crossfade to a piece (about 2 s). Asking for the piece that is already playing does nothing. */
  setPiece(piece: Piece): void;
  /** Volume 0 to 100, applied to the master gain with a short ramp. */
  setVolume(volume: number): void;
  /** Dip under the narrator while it talks, and come back up after. */
  duck(on: boolean): void;
  /** The output level right now, 0 to 1, for the meter (0 while stopped). */
  level(): number;
  readonly playing: boolean;
  readonly piece: Piece;
}

const LOOKAHEAD = 0.2;
const TICK_MS = 25;
/** If the timer falls this far behind (breakpoint, busy main thread), skip ahead instead of bursting. */
const STALL = 0.3;
const FADE_IN = 1.5;
const FADE_OUT = 0.6;
/** Crossfade between pieces: the new one arrives a little faster than the old one leaves. */
const CROSS_IN = 1.8;
const CROSS_OUT = 2.3;
const VOLUME_RAMP = 0.08;
/** Under the narrator the music drops to this share of its level: quick down, slow back up. */
const DUCK = 0.3;
const DUCK_IN = 0.25;
const DUCK_OUT = 0.9;

// DRIVE sets how hard the mix meets the compressor; MASTER is the level at full volume.
const DRIVE = 1;
const MASTER = 0.28;
const HALL = 0.5;

interface Track {
  score: Score;
  /** The piece's dry mix and hall send, faded together. */
  dry: Line;
  wet: Line;
  origin: number;
  step: number;
  /** Time of the last step scheduled; a new run starts after it. */
  last: number;
  running: boolean;
  /** When a faded-out track may stop scheduling. */
  idleAt: number;
}

/** Both pieces, the hall and the glue compressor on one context, feeding `out`. */
class Rig {
  readonly tracks: Record<Piece, Track>;

  constructor(ctx: BaseAudioContext, out: AudioNode, seed: number, open: Piece | null, organ: Organ | null) {
    const comp = new DynamicsCompressorNode(ctx, {
      threshold: -14,
      knee: 10,
      ratio: 2.5,
      attack: 0.02,
      release: 0.3,
    });
    comp.connect(new GainNode(ctx, { gain: MASTER })).connect(out);
    const mix = new GainNode(ctx, { gain: DRIVE });
    mix.connect(comp);
    const hall = new ConvolverNode(ctx, { buffer: impulse(ctx, rng(hash(seed, 6))) });
    hall.connect(new GainNode(ctx, { gain: HALL })).connect(mix);
    const shared = makeShared(ctx, seed, organ);

    const track = (piece: Piece): Track => {
      const dry = new GainNode(ctx);
      dry.connect(mix);
      const wet = new GainNode(ctx);
      wet.connect(hall);
      const level = piece === open ? 1 : 0;
      const kit =
        piece === 'menu'
          ? new Kit(ctx, shared, dry, wet, hash(seed, 31), {
              delay: MENU_DELAY,
              feedback: 0.5,
              padCut: 1700,
              padAttack: 3,
              padRelease: 1.5,
            })
          : new Kit(ctx, shared, dry, wet, hash(seed, 32), {
              delay: GAME_DELAY,
              feedback: 0.4,
              padCut: 2000,
              padAttack: 0.9,
              padRelease: 0.8,
            });
      return {
        score: piece === 'menu' ? new MenuScore(kit, hash(seed, 41)) : new GameScore(kit, hash(seed, 42)),
        dry: new Line(dry.gain, level),
        wet: new Line(wet.gain, level),
        origin: 0,
        step: 0,
        last: 0,
        running: false,
        idleAt: 0,
      };
    };
    this.tracks = { menu: track('menu'), game: track('game') };
  }
}

/** Brings a silent track in at its next entry point, just after `now`. */
function enter(track: Track, now: number): void {
  const first = Math.max(now + 0.06, track.last + track.score.stepLen);
  track.step = track.score.entry(track.step);
  track.origin = first - track.step * track.score.stepLen;
  track.score.begin(track.step, first);
  track.running = true;
}

/** Schedules a track's steps up to `until`. */
function advance(track: Track, now: number, until: number): void {
  const { score } = track;
  const timeOf = (step: number) => track.origin + step * score.stepLen;
  if (timeOf(track.step) < now - STALL) {
    track.step = Math.ceil((now - track.origin) / score.stepLen);
    score.resync();
  }
  for (let t = timeOf(track.step); t < until; t = timeOf(track.step)) {
    score.step(track.step, t, now);
    track.last = t;
    track.step++;
  }
}

const PIECES: readonly Piece[] = ['menu', 'game'];

class Player implements Music {
  private ctx: AudioContext | null = null;
  private rig: Rig | null = null;
  private fade: Line | null = null;
  private out: AudioNode | null = null;
  private building: Promise<void> | null = null;
  private volumeLine: Line | null = null;
  private analyser: AnalyserNode | null = null;
  private samples: Float32Array<ArrayBuffer> | null = null;
  private timer: ReturnType<typeof setInterval> | undefined;
  private stopTimer: ReturnType<typeof setTimeout> | undefined;
  private target: Piece = 'menu';
  private volume = loadVolume();
  private ducked = false;
  private isPlaying = false;
  /** Paused because the tab was hidden; resumes when it shows again. */
  private resumeOnShow = false;

  get playing(): boolean {
    return this.isPlaying;
  }

  get piece(): Piece {
    return this.target;
  }

  async start(): Promise<void> {
    const ctx = this.context();
    // Resume inside the gesture itself (some browsers only honour it there), and always:
    // it also overrides a suspend() from a stop() that hasn't finished yet.
    const resumed = ctx.resume();
    clearTimeout(this.stopTimer);
    this.stopTimer = undefined;
    this.resumeOnShow = false;
    if (!this.isPlaying) {
      this.isPlaying = true;
      // The organ's recordings are fetched when the page loads, so they are ready by the first press.
      if (!this.rig) await this.build(ctx);
      // Stopped again while the recordings were coming.
      if (!this.isPlaying) return;
      this.route(ctx.currentTime, 0, 0);
      this.fade?.to(1, ctx.currentTime, FADE_IN);
      if (this.timer === undefined) {
        this.timer = setInterval(() => this.tick(), TICK_MS);
        this.tick();
      }
    }
    await resumed;
  }

  stop(): void {
    this.resumeOnShow = false;
    this.halt();
  }

  setPiece(piece: Piece): void {
    if (piece === this.target) return;
    this.target = piece;
    // While stopped there is nothing to crossfade: start() routes to the target.
    if (this.ctx && this.isPlaying) this.route(this.ctx.currentTime, CROSS_IN, CROSS_OUT);
  }

  setVolume(volume: number): void {
    this.volume = clampVolume(volume);
    if (this.ctx && this.volumeLine) this.volumeLine.to(this.gain(), this.ctx.currentTime, VOLUME_RAMP);
  }

  duck(on: boolean): void {
    if (on === this.ducked) return;
    this.ducked = on;
    if (this.ctx && this.volumeLine)
      this.volumeLine.to(this.gain(), this.ctx.currentTime, on ? DUCK_IN : DUCK_OUT);
  }

  private gain(): number {
    return volumeGain(this.volume) * (this.ducked ? DUCK : 1);
  }

  level(): number {
    const { analyser, samples } = this;
    if (!analyser || !samples || !this.isPlaying) return 0;
    analyser.getFloatTimeDomainData(samples);
    let sum = 0;
    for (const v of samples) sum += v * v;
    return meterLevel(Math.sqrt(sum / samples.length));
  }

  /** Tears the player down for good (module hot reload). */
  close(): void {
    clearTimeout(this.stopTimer);
    clearInterval(this.timer);
    this.stopTimer = undefined;
    this.timer = undefined;
    this.isPlaying = false;
    this.resumeOnShow = false;
    document.removeEventListener('visibilitychange', this.onVisibility);
    this.ctx?.close().catch(() => undefined);
    this.ctx = null;
    this.rig = null;
    this.out = null;
    this.building = null;
    this.analyser = null;
  }

  private halt(): void {
    const ctx = this.ctx;
    if (!ctx || !this.isPlaying) return;
    this.isPlaying = false;
    this.fade?.to(0, ctx.currentTime, FADE_OUT);
    this.stopTimer = setTimeout(
      () => {
        this.stopTimer = undefined;
        clearInterval(this.timer);
        this.timer = undefined;
        // A suspended context's clock stands still, so start() carries on from this exact point.
        ctx.suspend().catch(() => undefined);
      },
      (FADE_OUT + 0.1) * 1000,
    );
  }

  /** A hidden tab throttles timers and nobody is listening: pause there, and come back with the tab. */
  private readonly onVisibility = (): void => {
    if (document.hidden) {
      if (this.isPlaying) {
        this.halt();
        this.resumeOnShow = true;
      }
    } else if (this.resumeOnShow) {
      void this.start();
    }
  };

  private context(): AudioContext {
    if (this.ctx) return this.ctx;
    const ctx = new AudioContext({ latencyHint: 'playback' });
    const analyser = new AnalyserNode(ctx, { fftSize: 1024, smoothingTimeConstant: 0 });
    analyser.connect(ctx.destination);
    const volume = new GainNode(ctx);
    volume.connect(analyser);
    const fade = new GainNode(ctx);
    fade.connect(volume);
    this.volumeLine = new Line(volume.gain, this.gain());
    this.fade = new Line(fade.gain, 0);
    this.out = fade;
    this.analyser = analyser;
    this.samples = new Float32Array(analyser.fftSize);
    this.ctx = ctx;
    document.addEventListener('visibilitychange', this.onVisibility);
    return ctx;
  }

  /** Builds both pieces once the organ's recordings are in (or have failed: the saw plays then). */
  private build(ctx: AudioContext): Promise<void> {
    this.building ??= loadOrgan().then((organ) => {
      if (this.ctx === ctx && this.out)
        this.rig = new Rig(ctx, this.out, (Math.random() * 2 ** 32) >>> 0, null, organ);
    });
    return this.building;
  }

  /** Fades the target piece up (starting it if it is silent) and the other one down. */
  private route(now: number, fadeIn: number, fadeOut: number): void {
    if (!this.rig) return;
    for (const piece of PIECES) {
      const track = this.rig.tracks[piece];
      if (piece === this.target) {
        if (!track.running) enter(track, now);
        track.dry.to(1, now, fadeIn);
        track.wet.to(1, now, fadeIn);
      } else {
        track.dry.to(0, now, fadeOut);
        track.wet.to(0, now, fadeOut);
        track.idleAt = now + fadeOut + 0.1;
      }
    }
  }

  private tick(): void {
    const { ctx, rig } = this;
    if (!ctx || !rig) return;
    const now = ctx.currentTime;
    for (const piece of PIECES) {
      const track = rig.tracks[piece];
      if (!track.running) continue;
      // A piece that has faded right out stops costing anything.
      if (piece !== this.target && now >= track.idleAt) track.running = false;
      else advance(track, now, now + LOOKAHEAD);
    }
  }
}

let shared: Player | null = null;

/** The page's one music player. Nothing touches Web Audio until start(). */
export function getMusic(): Music {
  if (!shared) {
    shared = new Player();
    void loadOrgan();
  }
  return shared;
}

/** For tests and level checks: schedule `seconds` of one piece into any context (e.g. an OfflineAudioContext) from time 0, synchronously. */
export function renderInto(
  ctx: BaseAudioContext,
  seconds: number,
  piece: Piece,
  seed = 1,
  organ: Organ | null = null,
): void {
  const track = new Rig(ctx, ctx.destination, seed, piece, organ).tracks[piece];
  enter(track, -0.06);
  advance(track, 0, seconds);
}

// A hot-reloaded module must not leave the old player running under the new one.
import.meta.hot?.dispose(() => {
  shared?.close();
  shared = null;
});
