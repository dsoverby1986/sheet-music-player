import { midiToFrequency, type ScoreNote } from "./types";

type Voice = {
  gain: GainNode;
  stop: (when: number) => void;
};

type SampleRoot = {
  midi: number;
  file: string;
};

const SAMPLE_ROOTS: SampleRoot[] = [
  { midi: 21, file: "A0" },
  { midi: 24, file: "C1" },
  { midi: 27, file: "Ds1" },
  { midi: 30, file: "Fs1" },
  { midi: 33, file: "A1" },
  { midi: 36, file: "C2" },
  { midi: 39, file: "Ds2" },
  { midi: 42, file: "Fs2" },
  { midi: 45, file: "A2" },
  { midi: 48, file: "C3" },
  { midi: 51, file: "Ds3" },
  { midi: 54, file: "Fs3" },
  { midi: 57, file: "A3" },
  { midi: 60, file: "C4" },
  { midi: 63, file: "Ds4" },
  { midi: 66, file: "Fs4" },
  { midi: 69, file: "A4" },
  { midi: 72, file: "C5" },
  { midi: 75, file: "Ds5" },
  { midi: 78, file: "Fs5" },
  { midi: 81, file: "A5" },
  { midi: 84, file: "C6" },
  { midi: 87, file: "Ds6" },
  { midi: 90, file: "Fs6" },
  { midi: 93, file: "A6" },
  { midi: 96, file: "C7" },
  { midi: 99, file: "Ds7" },
  { midi: 102, file: "Fs7" },
  { midi: 105, file: "A7" },
  { midi: 108, file: "C8" },
];

function nearestRoot(midi: number): SampleRoot {
  let best = SAMPLE_ROOTS[0];
  let bestDistance = Math.abs(midi - best.midi);
  for (const root of SAMPLE_ROOTS) {
    const distance = Math.abs(midi - root.midi);
    if (distance < bestDistance) {
      best = root;
      bestDistance = distance;
    }
  }
  return best;
}

function releaseSeconds(midi: number): number {
  if (midi < 48) {
    return 0.32;
  }
  if (midi < 72) {
    return 0.2;
  }
  return 0.12;
}

function peakForVelocity(velocity: number): number {
  const clamped = Math.min(Math.max(velocity, 0.05), 1);
  return 0.28 + clamped * 0.72;
}

export class PianoAudioPlayer {
  private context: AudioContext | null = null;
  private voices: Voice[] = [];
  private liveVoices = new Map<number, Voice>();
  private master: GainNode | null = null;
  private buffers = new Map<number, AudioBuffer>();
  private loadPromise: Promise<void> | null = null;
  private volume = 0.85;
  private countInTimer: number | null = null;

  async preload(): Promise<void> {
    await this.ensureReady();
  }

  async ensureContext(): Promise<AudioContext> {
    if (!this.context) {
      this.context = new AudioContext();
      this.master = this.context.createGain();
      this.master.gain.value = this.volume;

      const compressor = this.context.createDynamicsCompressor();
      compressor.threshold.value = -18;
      compressor.knee.value = 12;
      compressor.ratio.value = 3;
      compressor.attack.value = 0.003;
      compressor.release.value = 0.25;

      this.master.connect(compressor);
      compressor.connect(this.context.destination);
    }
    if (this.context.state === "suspended") {
      await this.context.resume();
    }
    return this.context;
  }

  setVolume(volume: number): void {
    this.volume = Math.min(Math.max(volume, 0), 1);
    if (this.master) {
      this.master.gain.value = this.volume;
    }
  }

  stopAll(): void {
    this.stopAllLive();
    this.cancelCountIn();
    if (!this.context) {
      return;
    }
    const now = this.context.currentTime;
    for (const voice of this.voices) {
      this.releaseVoice(voice, now, 0.04);
    }
    this.voices = [];
  }

  async playLive(midi: number): Promise<void> {
    await this.ensureReady();
    this.stopLive(midi);
    const voice = this.startSample(midi, 0.85, this.context!.currentTime);
    if (voice) {
      this.liveVoices.set(midi, voice);
    }
  }

  stopLive(midi: number): void {
    const voice = this.liveVoices.get(midi);
    if (!voice || !this.context) {
      return;
    }
    this.liveVoices.delete(midi);
    this.releaseVoice(voice, this.context.currentTime, releaseSeconds(midi));
  }

  stopAllLive(): void {
    for (const midi of [...this.liveVoices.keys()]) {
      this.stopLive(midi);
    }
  }

  async countIn(
    beats: number,
    beatSeconds: number,
    speed: number,
  ): Promise<boolean> {
    const context = await this.ensureContext();
    this.stopAll();
    const rate = Math.max(speed, 0.05);
    const start = context.currentTime + 0.05;
    const count = Math.max(beats, 1);
    for (let beat = 0; beat < count; beat += 1) {
      this.playClick(start + (beat * beatSeconds) / rate, beat === 0);
    }

    const waitMs = ((count * beatSeconds) / rate) * 1000;
    try {
      await new Promise<void>((resolve, reject) => {
        this.countInTimer = window.setTimeout(() => {
          this.countInTimer = null;
          this.countInReject = null;
          resolve();
        }, waitMs);
        this.countInReject = reject;
      });
      return true;
    } catch {
      return false;
    }
  }

  async schedule(
    notes: ScoreNote[],
    fromTime: number,
    speed: number,
    vocalNotes: ScoreNote[] = [],
    untilTime?: number,
  ): Promise<void> {
    const context = await this.ensureReady();
    this.stopAll();
    if (!this.master) {
      return;
    }

    const audioNow = context.currentTime + 0.03;
    const rate = Math.max(speed, 0.05);

    for (const note of notes) {
      const scheduled = this.noteWindow(note, fromTime, audioNow, rate, untilTime);
      if (!scheduled) {
        continue;
      }
      this.startVoice(
        note.midi,
        note.velocity,
        scheduled.when,
        scheduled.duration,
      );
    }

    for (const note of vocalNotes) {
      const scheduled = this.noteWindow(
        note,
        fromTime,
        audioNow,
        rate,
        untilTime,
      );
      if (!scheduled) {
        continue;
      }
      this.startVocalVoice(
        note.midi,
        note.velocity,
        scheduled.when,
        scheduled.duration,
      );
    }
  }

  private countInReject: ((reason?: unknown) => void) | null = null;

  private cancelCountIn(): void {
    if (this.countInTimer !== null) {
      window.clearTimeout(this.countInTimer);
      this.countInTimer = null;
    }
    if (this.countInReject) {
      const reject = this.countInReject;
      this.countInReject = null;
      reject(new Error("count-in cancelled"));
    }
  }

  private playClick(when: number, accent: boolean): void {
    if (!this.context || !this.master) {
      return;
    }
    const oscillator = this.context.createOscillator();
    const gain = this.context.createGain();
    oscillator.type = "square";
    oscillator.frequency.value = accent ? 1320 : 880;
    gain.gain.setValueAtTime(0, when);
    gain.gain.linearRampToValueAtTime(accent ? 0.18 : 0.12, when + 0.004);
    gain.gain.exponentialRampToValueAtTime(0.0001, when + 0.07);
    oscillator.connect(gain);
    gain.connect(this.master);
    oscillator.start(when);
    oscillator.stop(when + 0.08);
  }

  private noteWindow(
    note: ScoreNote,
    fromTime: number,
    audioNow: number,
    rate: number,
    untilTime?: number,
  ): { when: number; duration: number } | null {
    const noteEnd = note.start + note.duration;
    if (noteEnd <= fromTime) {
      return null;
    }
    if (untilTime !== undefined && note.start >= untilTime) {
      return null;
    }

    const startOffset = Math.max(note.start, fromTime);
    const endOffset =
      untilTime === undefined ? noteEnd : Math.min(noteEnd, untilTime);
    if (endOffset <= startOffset) {
      return null;
    }
    return {
      when: audioNow + (startOffset - fromTime) / rate,
      duration: (endOffset - startOffset) / rate,
    };
  }

  private async ensureReady(): Promise<AudioContext> {
    const context = await this.ensureContext();
    if (!this.loadPromise) {
      this.loadPromise = this.loadSamples(context).catch((error) => {
        this.loadPromise = null;
        throw error;
      });
    }
    await this.loadPromise;
    return context;
  }

  private async loadSamples(context: AudioContext): Promise<void> {
    await Promise.all(
      SAMPLE_ROOTS.map(async (root) => {
        const response = await fetch(`/piano/${root.file}.mp3`);
        if (!response.ok) {
          throw new Error(`Could not load piano sample ${root.file}.`);
        }
        const data = await response.arrayBuffer();
        const buffer = await context.decodeAudioData(data.slice(0));
        this.buffers.set(root.midi, buffer);
      }),
    );
  }

  private startVoice(
    midi: number,
    velocity: number,
    when: number,
    duration: number,
  ): void {
    const voice = this.startSample(midi, velocity, when);
    if (!voice) {
      return;
    }

    const releaseAt = when + Math.max(duration, 0.04);
    const fade = releaseSeconds(midi);
    voice.gain.gain.setTargetAtTime(0, releaseAt, fade / 3);
    try {
      voice.stop(releaseAt + fade);
    } catch {
      /* already stopped */
    }

    this.voices.push(voice);
  }

  private startVocalVoice(
    midi: number,
    velocity: number,
    when: number,
    duration: number,
  ): void {
    if (!this.context || !this.master) {
      return;
    }

    const oscillator = this.context.createOscillator();
    const vibrato = this.context.createOscillator();
    const vibratoGain = this.context.createGain();
    const gain = this.context.createGain();

    oscillator.type = "sine";
    oscillator.frequency.value = midiToFrequency(midi);
    vibrato.type = "sine";
    vibrato.frequency.value = 5.1;
    vibratoGain.gain.value = 3.4;
    vibrato.connect(vibratoGain);
    vibratoGain.connect(oscillator.frequency);

    const peak = 0.1 + Math.min(Math.max(velocity, 0.05), 1) * 0.22;
    const attack = 0.06;
    const releaseAt = when + Math.max(duration, 0.08);
    gain.gain.setValueAtTime(0, when);
    gain.gain.linearRampToValueAtTime(peak, when + attack);
    gain.gain.setValueAtTime(peak, releaseAt);
    gain.gain.linearRampToValueAtTime(0, releaseAt + 0.12);

    oscillator.connect(gain);
    gain.connect(this.master);
    oscillator.start(when);
    vibrato.start(when);
    oscillator.stop(releaseAt + 0.14);
    vibrato.stop(releaseAt + 0.14);

    const voice: Voice = {
      gain,
      stop: (stopAt) => {
        oscillator.stop(stopAt);
        vibrato.stop(stopAt);
      },
    };
    this.voices.push(voice);
  }

  private startSample(
    midi: number,
    velocity: number,
    when: number,
  ): Voice | null {
    if (!this.context || !this.master) {
      return null;
    }

    const root = nearestRoot(midi);
    const buffer = this.buffers.get(root.midi);
    if (!buffer) {
      return null;
    }

    const source = this.context.createBufferSource();
    const gain = this.context.createGain();
    source.buffer = buffer;
    source.playbackRate.value = 2 ** ((midi - root.midi) / 12);

    const peak = peakForVelocity(velocity);
    gain.gain.setValueAtTime(0, when);
    gain.gain.linearRampToValueAtTime(peak, when + 0.006);

    source.connect(gain);
    gain.connect(this.master);
    source.start(when);

    const voice: Voice = {
      gain,
      stop: (stopAt) => {
        source.stop(stopAt);
      },
    };
    source.onended = () => {
      this.voices = this.voices.filter((item) => item !== voice);
      this.liveVoices.forEach((live, midi) => {
        if (live === voice) {
          this.liveVoices.delete(midi);
        }
      });
    };

    return voice;
  }

  private releaseVoice(voice: Voice, now: number, fade: number): void {
    try {
      voice.gain.gain.cancelScheduledValues(now);
      voice.gain.gain.setTargetAtTime(0, now, Math.max(fade / 3, 0.015));
      voice.stop(now + fade);
    } catch {
      /* already stopped */
    }
  }
}
