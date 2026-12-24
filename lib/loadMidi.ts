import { Midi } from "@tonejs/midi";
import { extractMidiPedals } from "./extractPedals";
import type { LoadedScore, MeterPoint, ScoreNote, TempoPoint } from "./types";

export async function loadMidiFile(file: File): Promise<LoadedScore> {
  const midi = new Midi(await file.arrayBuffer());
  const notes: ScoreNote[] = [];

  for (const track of midi.tracks) {
    if (track.instrument.percussion) {
      continue;
    }
    for (const note of track.notes) {
      notes.push({
        midi: note.midi,
        start: note.time,
        duration: Math.max(note.duration, 0.05),
        velocity: note.velocity,
        hand: note.midi < 60 ? "left" : "right",
      });
    }
  }

  notes.sort((a, b) => a.start - b.start || a.midi - b.midi);

  const tempoMap: TempoPoint[] = midi.header.tempos.map((tempo) => ({
    whole: 0,
    seconds: tempo.time ?? 0,
    bpm: tempo.bpm,
  }));
  const meters: MeterPoint[] = midi.header.timeSignatures.map((signature) => ({
    seconds: midi.header.ticksToSeconds(signature.ticks),
    beats: signature.timeSignature[0] || 4,
    beatUnit: signature.timeSignature[1] || 4,
  }));

  return {
    kind: "midi",
    title: midi.name || file.name,
    fileName: file.name,
    notes,
    duration: midi.duration,
    tempoMap: tempoMap.length > 0 ? tempoMap : undefined,
    meters: meters.length > 0 ? meters : undefined,
    pedals: extractMidiPedals(midi.tracks),
  };
}
