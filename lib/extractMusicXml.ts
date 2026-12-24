import type { Note, OpenSheetMusicDisplay } from "opensheetmusicdisplay";
import { extractMusicXmlPedals } from "./extractPedals";
import {
  isPianoInstrument,
  noteBelongsToInstruments,
  pianoInstruments,
  shouldPlayPianoOnly,
  vocalInstruments,
} from "./pianoParts";
import {
  secondsFromWhole,
  type Hand,
  type LoadedScore,
  type MeterPoint,
  type ScoreNote,
  type ScoreStaff,
  type TempoPoint,
} from "./types";

function staffLabel(
  partName: string,
  staffIndex: number,
  staffCount: number,
  piano: boolean,
): string {
  if (staffCount <= 1) {
    return partName;
  }
  if (piano && staffIndex === 0) {
    return `${partName} right hand`;
  }
  if (piano && staffIndex === 1) {
    return `${partName} left hand`;
  }
  return `${partName} staff ${staffIndex + 1}`;
}

function collectStaves(osmd: OpenSheetMusicDisplay): ScoreStaff[] {
  const staves: ScoreStaff[] = [];
  for (const instrument of osmd.Sheet.Instruments) {
    const partStaves = instrument.Staves ?? [];
    const partName = instrument.Name || "Part";
    const piano = isPianoInstrument(instrument);
    partStaves.forEach((staff, staffIndex) => {
      staves.push({
        index: staff.idInMusicSheet,
        label: staffLabel(partName, staffIndex, partStaves.length, piano),
      });
    });
  }
  return staves;
}

const OSMD_HALFTONE_TO_MIDI = 12;

function handForNote(note: Note, midi: number): Hand {
  const staff = note.ParentStaff;
  const staves = staff?.ParentInstrument?.Staves ?? [];
  if (staves.length >= 2) {
    return staves.indexOf(staff) <= 0 ? "right" : "left";
  }
  return midi < 60 ? "left" : "right";
}

function quartersToSeconds(quarters: number, bpm: number): number {
  return quarters * (60 / Math.max(bpm, 1));
}

export function extractMusicXmlScore(
  osmd: OpenSheetMusicDisplay,
  fileName: string,
  musicXml: string | Blob,
  xmlText?: string,
): LoadedScore {
  const iterator = osmd.Sheet.MusicPartManager.getIterator();
  const notes: ScoreNote[] = [];
  const vocalNotes: ScoreNote[] = [];
  const tempoMap: TempoPoint[] = [];
  const pianos = pianoInstruments(osmd);
  const vocals = vocalInstruments(osmd);
  const pianoOnly = shouldPlayPianoOnly(osmd);

  let lastWhole = iterator.CurrentEnrolledTimestamp.RealValue;
  let lastBpm = iterator.CurrentBpm || osmd.Sheet.DefaultStartTempoInBpm || 120;
  let seconds = 0;

  tempoMap.push({ whole: lastWhole, seconds: 0, bpm: lastBpm });

  while (!iterator.EndReached) {
    const whole = iterator.CurrentEnrolledTimestamp.RealValue;
    const bpm = iterator.CurrentBpm || lastBpm;

    seconds += quartersToSeconds((whole - lastWhole) * 4, lastBpm);
    if (bpm !== lastBpm) {
      tempoMap.push({ whole, seconds, bpm });
    }

    lastWhole = whole;
    lastBpm = bpm;

    for (const voiceEntry of iterator.CurrentVoiceEntries) {
      for (const note of voiceEntry.Notes) {
        if (note.isRest() || note.IsGraceNote) {
          continue;
        }
        const isPianoNote = noteBelongsToInstruments(note, pianos);
        const isVocalNote = noteBelongsToInstruments(note, vocals);
        if (pianoOnly && !isPianoNote && !isVocalNote) {
          continue;
        }

        const tie = note.NoteTie;
        if (tie && tie.StartNote !== note) {
          continue;
        }

        const durationWhole = tie
          ? tie.Duration.RealValue
          : note.Length.RealValue;
        const midi = note.halfTone + OSMD_HALFTONE_TO_MIDI;
        if (midi < 0 || midi > 127) {
          continue;
        }

        const scoreNote: ScoreNote = {
          midi,
          start: seconds,
          duration: Math.max(quartersToSeconds(durationWhole * 4, bpm), 0.05),
          velocity: 0.8,
          whole,
          hand: handForNote(note, midi),
        };

        if (pianoOnly && isVocalNote && !isPianoNote) {
          vocalNotes.push(scoreNote);
          continue;
        }

        notes.push(scoreNote);
      }
    }

    iterator.moveToNext();
  }

  const meters: MeterPoint[] = [];
  for (const measure of osmd.Sheet.SourceMeasures) {
    const signature = measure.ActiveTimeSignature;
    const secondsAtMeasure = secondsFromWhole(
      measure.AbsoluteTimestamp.RealValue,
      tempoMap,
    );
    const beats = signature?.Numerator || 4;
    const beatUnit = signature?.Denominator || 4;
    const previous = meters[meters.length - 1];
    if (
      !previous ||
      previous.beats !== beats ||
      previous.beatUnit !== beatUnit
    ) {
      meters.push({ seconds: secondsAtMeasure, beats, beatUnit });
    }
  }

  const lastNoteEnd = notes.reduce(
    (max, note) => Math.max(max, note.start + note.duration),
    0,
  );

  return {
    kind: "musicxml",
    title: osmd.Sheet.TitleString || fileName,
    fileName,
    notes,
    duration: Math.max(seconds, lastNoteEnd),
    musicXml,
    tempoMap,
    playbackParts: pianoOnly
      ? pianos.map((instrument) => instrument.Name || "Piano")
      : osmd.Sheet.Instruments.map((instrument) => instrument.Name || "Part"),
    vocalNotes: vocalNotes.length > 0 ? vocalNotes : undefined,
    vocalParts:
      vocalNotes.length > 0
        ? vocals.map((instrument) => instrument.Name || "Vocal")
        : undefined,
    meters: meters.length > 0 ? meters : undefined,
    staves: collectStaves(osmd),
    pedals: extractMusicXmlPedals(osmd, tempoMap, xmlText),
  };
}
