import {
  SubInstrument,
  type Instrument,
  type Note,
  type OpenSheetMusicDisplay,
} from "opensheetmusicdisplay";

const PIANO_NAME =
  /piano|fortepiano|pianoforte|klavier|фортепиано|фортепіано|пианино|鋼琴|ピアノ/i;

const VOCAL_NAME =
  /voice|vocal|soprano|alto|tenor|mezzo|choir|melody|вокал|альт|сопрано|тенор|баритон|хор|聲樂|声乐/i;

const VOCAL_MIDI_PROGRAMS = new Set([52, 53, 54]);

export function isPianoInstrument(instrument: Instrument): boolean {
  if (
    PIANO_NAME.test(instrument.Name ?? "") ||
    PIANO_NAME.test(instrument.PartAbbreviation ?? "")
  ) {
    return true;
  }

  if (SubInstrument.isPianoInstrument(instrument.MidiInstrumentId)) {
    return true;
  }

  return instrument.SubInstruments.some(
    (sub) =>
      SubInstrument.isPianoInstrument(sub.midiInstrumentID) ||
      PIANO_NAME.test(sub.name ?? ""),
  );
}

export function isVocalInstrument(instrument: Instrument): boolean {
  if (isPianoInstrument(instrument)) {
    return false;
  }

  if (
    VOCAL_NAME.test(instrument.Name ?? "") ||
    VOCAL_NAME.test(instrument.PartAbbreviation ?? "")
  ) {
    return true;
  }

  if (VOCAL_MIDI_PROGRAMS.has(instrument.MidiInstrumentId)) {
    return true;
  }

  if (
    instrument.SubInstruments.some(
      (sub) =>
        VOCAL_MIDI_PROGRAMS.has(sub.midiInstrumentID) ||
        VOCAL_NAME.test(sub.name ?? ""),
    )
  ) {
    return true;
  }

  return instrument.HasLyrics;
}

export function pianoInstruments(osmd: OpenSheetMusicDisplay): Instrument[] {
  return osmd.Sheet.Instruments.filter(isPianoInstrument);
}

export function vocalInstruments(osmd: OpenSheetMusicDisplay): Instrument[] {
  return osmd.Sheet.Instruments.filter(isVocalInstrument);
}

export function shouldPlayPianoOnly(osmd: OpenSheetMusicDisplay): boolean {
  const pianos = pianoInstruments(osmd);
  return pianos.length > 0 && pianos.length < osmd.Sheet.Instruments.length;
}

export function noteBelongsToInstruments(
  note: Note,
  instruments: Instrument[],
): boolean {
  const parent =
    note.ParentStaff?.ParentInstrument ??
    note.ParentVoiceEntry?.ParentVoice?.Parent;
  return parent ? instruments.includes(parent) : false;
}
