export type ScoreKind = "musicxml" | "midi";

export type Hand = "left" | "right";

export type ScoreNote = {
  midi: number;
  start: number;
  duration: number;
  velocity: number;
  whole?: number;
  hand?: Hand;
};

export type MeterPoint = {
  seconds: number;
  beats: number;
  beatUnit: number;
};

export type HighlightedKey = {
  midi: number;
  hands: Hand[];
};

export type TempoPoint = {
  whole: number;
  seconds: number;
  bpm: number;
};

export type ScoreStaff = {
  index: number;
  label: string;
};

export type PedalKind = "soft" | "sostenuto" | "sustain";

export type PedalEvent = {
  kind: PedalKind;
  time: number;
  amount: number;
};

export type PedalAmounts = Record<PedalKind, number>;

export type LoadedScore = {
  kind: ScoreKind;
  title: string;
  fileName: string;
  notes: ScoreNote[];
  duration: number;
  musicXml?: string | Blob;
  tempoMap?: TempoPoint[];
  playbackParts?: string[];
  vocalNotes?: ScoreNote[];
  vocalParts?: string[];
  meters?: MeterPoint[];
  staves?: ScoreStaff[];
  pedals?: PedalEvent[];
};

export const PEDAL_KINDS: PedalKind[] = ["soft", "sostenuto", "sustain"];

export const PEDAL_LABELS: Record<PedalKind, string> = {
  soft: "Soft",
  sostenuto: "Sostenuto",
  sustain: "Sustain",
};

export function emptyPedalAmounts(): PedalAmounts {
  return { soft: 0, sostenuto: 0, sustain: 0 };
}

export function clampPedalAmount(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.min(Math.max(value, 0), 1);
}

export function pedalsAt(
  events: PedalEvent[] | undefined,
  time: number,
): PedalAmounts {
  const amounts = emptyPedalAmounts();
  if (!events || events.length === 0) {
    return amounts;
  }

  for (const event of events) {
    if (event.time <= time + TIME_EPSILON) {
      amounts[event.kind] = clampPedalAmount(event.amount);
    } else {
      break;
    }
  }
  return amounts;
}

export function pedalIsDown(amount: number): boolean {
  return amount >= 0.5;
}

export function activePedalLabels(
  amounts: PedalAmounts,
  kinds: PedalKind[],
): string[] {
  return kinds
    .filter((kind) => pedalIsDown(amounts[kind]))
    .map((kind) => PEDAL_LABELS[kind]);
}

export function midiToFrequency(midi: number): number {
  return 440 * 2 ** ((midi - 69) / 12);
}

const TIME_EPSILON = 0.0001;
const RESTRIKE_GAP = 0.05;
const RESTRIKE_WINDOW = 0.09;

export function notesSoundingAt(notes: ScoreNote[], time: number): number[] {
  const sounding = new Set<number>();
  for (const note of notes) {
    if (
      note.start <= time + TIME_EPSILON &&
      time < note.start + note.duration
    ) {
      sounding.add(note.midi);
    }
  }
  return [...sounding].sort((a, b) => a - b);
}

export function soundingKeysAt(
  notes: ScoreNote[],
  time: number,
): HighlightedKey[] {
  const handsByMidi = new Map<number, Set<Hand>>();
  for (const note of notes) {
    if (
      note.start <= time + TIME_EPSILON &&
      time < note.start + note.duration
    ) {
      const hands = handsByMidi.get(note.midi) ?? new Set<Hand>();
      hands.add(note.hand ?? (note.midi < 60 ? "left" : "right"));
      handsByMidi.set(note.midi, hands);
    }
  }

  return [...handsByMidi.entries()]
    .sort((left, right) => left[0] - right[0])
    .map(([midi, hands]) => ({
      midi,
      hands: [...hands].sort(),
    }));
}

export function meterAt(
  meters: MeterPoint[] | undefined,
  time: number,
  tempoBpm: number,
): { beats: number; beatSeconds: number } {
  let point = meters?.[0] ?? { seconds: 0, beats: 4, beatUnit: 4 };
  if (meters) {
    for (const candidate of meters) {
      if (candidate.seconds <= time + TIME_EPSILON) {
        point = candidate;
      } else {
        break;
      }
    }
  }

  const beatSeconds = (4 / Math.max(point.beatUnit, 1)) * (60 / Math.max(tempoBpm, 1));
  return { beats: Math.max(point.beats, 1), beatSeconds };
}

export function tempoAt(
  tempoMap: TempoPoint[] | undefined,
  time: number,
  fallbackBpm = 120,
): number {
  if (!tempoMap || tempoMap.length === 0) {
    return fallbackBpm;
  }

  let bpm = tempoMap[0].bpm;
  for (const point of tempoMap) {
    if (point.seconds <= time + TIME_EPSILON) {
      bpm = point.bpm;
    } else {
      break;
    }
  }
  return bpm;
}

export function restrikesNear(
  notes: ScoreNote[],
  fromTime: number,
  toTime: number,
): number[] {
  if (toTime + TIME_EPSILON < fromTime) {
    return [];
  }

  const restruck = new Set<number>();
  for (const note of notes) {
    const startedInRange =
      note.start > fromTime + TIME_EPSILON &&
      note.start <= toTime + TIME_EPSILON;
    const nearCurrentTime = toTime - note.start <= RESTRIKE_WINDOW;
    if (!startedInRange || !nearCurrentTime) {
      continue;
    }

    const repeated = notes.some(
      (other) =>
        other !== note &&
        other.midi === note.midi &&
        other.start < note.start - TIME_EPSILON &&
        other.start + other.duration >= note.start - RESTRIKE_GAP,
    );
    if (repeated) {
      restruck.add(note.midi);
    }
  }

  return [...restruck];
}

export function eventTimes(notes: ScoreNote[]): number[] {
  const sorted = notes.map((note) => note.start).sort((a, b) => a - b);
  const unique: number[] = [];
  for (const time of sorted) {
    if (
      unique.length === 0 ||
      Math.abs(time - unique[unique.length - 1]) > TIME_EPSILON
    ) {
      unique.push(time);
    }
  }
  return unique;
}

export function stepEventTime(
  notes: ScoreNote[],
  currentTime: number,
  direction: -1 | 1,
): number {
  const times = eventTimes(notes);
  if (times.length === 0) {
    return currentTime;
  }

  let index = 0;
  for (let i = 0; i < times.length; i += 1) {
    if (times[i] <= currentTime + TIME_EPSILON) {
      index = i;
    } else {
      break;
    }
  }

  const nextIndex = Math.min(Math.max(index + direction, 0), times.length - 1);
  return times[nextIndex];
}

export function nearestSoundingTime(notes: ScoreNote[], time: number): number {
  if (notesSoundingAt(notes, time).length > 0 || notes.length === 0) {
    return time;
  }

  let best = time;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const note of notes) {
    const distance = Math.abs(note.start - time);
    if (distance < bestDistance) {
      bestDistance = distance;
      best = note.start;
    }
  }
  return bestDistance <= 0.25 ? best : time;
}

export function formatTime(seconds: number): string {
  const clamped = Math.max(0, seconds);
  const mins = Math.floor(clamped / 60);
  const secs = Math.floor(clamped % 60);
  return `${mins}:${secs.toString().padStart(2, "0")}`;
}

export function formatLoopTime(seconds: number): string {
  const totalHundredths = Math.round(Math.max(0, seconds) * 100);
  const mins = Math.floor(totalHundredths / 6000);
  const remainder = totalHundredths % 6000;
  const secs = Math.floor(remainder / 100);
  const hundredths = remainder % 100;
  return `${mins}:${secs.toString().padStart(2, "0")}.${hundredths
    .toString()
    .padStart(2, "0")}`;
}

export function parseTime(value: string): number | null {
  const trimmed = value.trim();
  if (!trimmed) {
    return null;
  }

  const clock = /^(\d+):([0-5]?\d)(?:\.(\d+))?$/.exec(trimmed);
  if (clock) {
    const minutes = Number(clock[1]);
    const seconds = Number(clock[2]);
    const fraction = clock[3] ? Number(`0.${clock[3]}`) : 0;
    return minutes * 60 + seconds + fraction;
  }

  if (/^\d+(?:\.\d+)?$/.test(trimmed) || /^\.\d+$/.test(trimmed)) {
    const seconds = Number(trimmed);
    return Number.isFinite(seconds) ? seconds : null;
  }

  return null;
}

export function secondsFromWhole(
  whole: number,
  tempoMap: TempoPoint[] | undefined,
  fallbackBpm = 120,
): number {
  if (!tempoMap || tempoMap.length === 0) {
    return whole * 4 * (60 / fallbackBpm);
  }

  let point = tempoMap[0];
  for (const candidate of tempoMap) {
    if (candidate.whole <= whole + 1e-9) {
      point = candidate;
    } else {
      break;
    }
  }

  return point.seconds + (whole - point.whole) * 4 * (60 / point.bpm);
}
