export type PdfScoreHints = {
  tempoBpm?: number;
  composer?: string;
  lyricist?: string;
};

const GENERIC_PART_NAME = /^(part\s*)?\d+$/i;
const PAGE_NUMBER = /^p\.\s*\d+\s+of\s+\d+$/i;
const CHORD_WORD =
  /^[A-G](?:#|b|‹|♭|♯)?(?:maj|min|m|sus|dim|aug|add)?\d*(?:\/[A-G](?:#|b|‹|♭|♯)?)?$/i;

function parseMusicXml(xml: string): Document {
  const document = new DOMParser().parseFromString(xml, "application/xml");
  if (document.querySelector("parsererror")) {
    throw new Error("The converted score was not valid MusicXML.");
  }
  if (!document.querySelector("score-partwise")) {
    throw new Error("The converted score was not a partwise MusicXML file.");
  }
  return document;
}

function textOf(element: Element | null | undefined): string {
  return element?.textContent?.trim() ?? "";
}

function child(parent: Element, tag: string): Element | null {
  return [...parent.children].find((node) => node.tagName === tag) ?? null;
}

function children(parent: Element, tag: string): Element[] {
  return [...parent.children].filter((node) => node.tagName === tag);
}

function measuresOf(part: Element): Element[] {
  return children(part, "measure");
}

function firstClefSign(part: Element): string {
  return textOf(part.querySelector("clef > sign")).toUpperCase();
}

function partHasLyrics(part: Element): boolean {
  return part.querySelector("lyric") !== null;
}

function scoreParts(document: Document): Element[] {
  return [...document.querySelectorAll("part-list > score-part")];
}

function parts(document: Document): Element[] {
  return [...document.querySelectorAll("score-partwise > part")];
}

function setPartName(scorePart: Element, name: string, abbreviation: string) {
  const partName = child(scorePart, "part-name") ?? scorePart.appendChild(scorePart.ownerDocument.createElement("part-name"));
  const partAbbreviation =
    child(scorePart, "part-abbreviation") ??
    scorePart.appendChild(scorePart.ownerDocument.createElement("part-abbreviation"));
  partName.textContent = name;
  partAbbreviation.textContent = abbreviation;
}

function renameGenericParts(document: Document) {
  const named = scoreParts(document);
  const bodies = parts(document);
  named.forEach((scorePart, index) => {
    const current = textOf(child(scorePart, "part-name"));
    if (current && !GENERIC_PART_NAME.test(current)) {
      return;
    }
    const body = bodies[index];
    if (!body) {
      return;
    }
    if (partHasLyrics(body)) {
      setPartName(scorePart, "Voice", "Vo.");
      return;
    }
    const clef = firstClefSign(body);
    const next = bodies[index + 1];
    const previous = bodies[index - 1];
    if (clef === "G" && next && firstClefSign(next) === "F" && !partHasLyrics(next)) {
      setPartName(scorePart, "Piano", "Pno.");
      return;
    }
    if (clef === "F" && previous && firstClefSign(previous) === "G" && !partHasLyrics(previous)) {
      setPartName(scorePart, "Piano", "Pno.");
    }
  });
}

function noteDurationKey(note: Element): string {
  const pitch = child(note, "pitch");
  const rest = child(note, "rest") ? "rest" : "";
  const step = textOf(child(pitch ?? note, "step"));
  const octave = textOf(child(pitch ?? note, "octave"));
  const alter = textOf(child(pitch ?? note, "alter"));
  return `${rest}${step}${alter}${octave}:${textOf(child(note, "duration"))}`;
}

function voiceEvents(measure: Element, voice: string): string[] {
  return children(measure, "note")
    .filter(
      (note) =>
        textOf(child(note, "voice") || undefined) === voice &&
        child(note, "chord") === null,
    )
    .map((note) => textOf(child(note, "duration")));
}

function voicesIn(measure: Element): string[] {
  return [
    ...new Set(
      children(measure, "note").map((note) => textOf(child(note, "voice")) || "1"),
    ),
  ];
}

function removeVoice(measure: Element, voice: string) {
  for (const node of [...measure.children]) {
    if (node.tagName === "note" && (textOf(child(node, "voice")) || "1") === voice) {
      node.remove();
    }
  }
  for (const node of [...measure.children]) {
    if (node.tagName !== "backup" && node.tagName !== "forward") {
      continue;
    }
    const previous = node.previousElementSibling;
    const next = node.nextElementSibling;
    if (!previous || previous.tagName !== "note" || !next || next.tagName !== "note") {
      node.remove();
    }
  }
}

function dropDuplicatedRightHandOnBass(document: Document) {
  const bodies = parts(document);
  for (let index = 0; index < bodies.length - 1; index += 1) {
    const treble = bodies[index];
    const bass = bodies[index + 1];
    if (firstClefSign(treble) !== "G" || firstClefSign(bass) !== "F") {
      continue;
    }
    if (partHasLyrics(treble) || partHasLyrics(bass)) {
      continue;
    }
    const trebleMeasures = measuresOf(treble);
    const bassMeasures = measuresOf(bass);
    const count = Math.min(trebleMeasures.length, bassMeasures.length);
    for (let measureIndex = 0; measureIndex < count; measureIndex += 1) {
      const trebleMeasure = trebleMeasures[measureIndex];
      const bassMeasure = bassMeasures[measureIndex];
      const trebleVoice = voicesIn(trebleMeasure)[0] ?? "1";
      const trebleDurations = voiceEvents(trebleMeasure, trebleVoice).join(",");
      if (!trebleDurations) {
        continue;
      }
      const bassVoices = voicesIn(bassMeasure);
      if (bassVoices.length < 2) {
        continue;
      }
      const duplicate = bassVoices.find(
        (voice) => voiceEvents(bassMeasure, voice).join(",") === trebleDurations,
      );
      const remaining = bassVoices.filter((voice) => voice !== duplicate);
      if (duplicate && remaining.length > 0) {
        removeVoice(bassMeasure, duplicate);
      }
    }
  }
}

function collapseUnisonChords(document: Document) {
  for (const measure of document.querySelectorAll("measure")) {
    const notes = children(measure, "note");
    for (let index = 1; index < notes.length; index += 1) {
      const note = notes[index];
      const previous = notes[index - 1];
      if (child(note, "chord") === null) {
        continue;
      }
      if (noteDurationKey(note) === noteDurationKey(previous)) {
        note.remove();
      }
    }
  }
}

function ensurePerMinute(document: Document, tempoBpm: number | undefined) {
  if (!tempoBpm) {
    return;
  }
  for (const metronome of document.querySelectorAll("metronome")) {
    if (metronome.querySelector("per-minute")) {
      continue;
    }
    const perMinute = document.createElement("per-minute");
    perMinute.textContent = String(tempoBpm);
    metronome.appendChild(perMinute);
    const direction = metronome.closest("direction");
    if (direction && !direction.querySelector("sound[tempo]")) {
      const sound = document.createElement("sound");
      sound.setAttribute("tempo", String(tempoBpm));
      direction.appendChild(sound);
    }
  }

  if (!document.querySelector("metronome") && tempoBpm) {
    const firstMeasure = document.querySelector("part > measure");
    if (!firstMeasure) {
      return;
    }
    const direction = document.createElement("direction");
    direction.setAttribute("placement", "above");
    const directionType = document.createElement("direction-type");
    const metronome = document.createElement("metronome");
    const beatUnit = document.createElement("beat-unit");
    beatUnit.textContent = "quarter";
    const perMinute = document.createElement("per-minute");
    perMinute.textContent = String(tempoBpm);
    metronome.append(beatUnit, perMinute);
    directionType.appendChild(metronome);
    const sound = document.createElement("sound");
    sound.setAttribute("tempo", String(tempoBpm));
    direction.append(directionType, sound);
    const attributes = firstMeasure.querySelector("attributes");
    if (attributes?.nextSibling) {
      firstMeasure.insertBefore(direction, attributes.nextSibling);
    } else {
      firstMeasure.appendChild(direction);
    }
  }
}

function fixMetadata(document: Document, hints: PdfScoreHints) {
  const identification =
    document.querySelector("identification") ??
    document.querySelector("score-partwise")?.insertBefore(
      document.createElement("identification"),
      document.querySelector("part-list"),
    );
  if (!identification) {
    return;
  }

  const composers = [...identification.querySelectorAll('creator[type="composer"]')];
  for (const composer of composers) {
    if (PAGE_NUMBER.test(textOf(composer)) || textOf(composer) === "") {
      if (hints.composer) {
        composer.textContent = hints.composer;
      } else {
        composer.remove();
      }
    }
  }
  if (hints.composer && composers.length === 0) {
    const creator = document.createElement("creator");
    creator.setAttribute("type", "composer");
    creator.textContent = hints.composer;
    identification.insertBefore(creator, identification.firstChild);
  }
  if (hints.lyricist && !identification.querySelector('creator[type="lyricist"]')) {
    const creator = document.createElement("creator");
    creator.setAttribute("type", "lyricist");
    creator.textContent = hints.lyricist;
    identification.insertBefore(creator, identification.firstChild);
  }

  const title = textOf(document.querySelector("work-title"));
  const movement = document.querySelector("movement-title");
  if (title && textOf(movement) === title) {
    movement?.remove();
  }
  for (const credit of document.querySelectorAll("credit-words")) {
    const text = textOf(credit);
    const musicGlyphs = (text.match(/[Œœ˙™♪♫&?%]/g) ?? []).length;
    if (
      PAGE_NUMBER.test(text) ||
      (title && text === title) ||
      musicGlyphs >= 3
    ) {
      credit.parentElement?.remove();
    }
  }
}

function normalizeChordWords(document: Document) {
  for (const words of document.querySelectorAll("words")) {
    const text = textOf(words);
    if (!CHORD_WORD.test(text) && !/^[A-G].*[‹♭♯]/.test(text)) {
      continue;
    }
    words.textContent = text
      .replaceAll("‹", "b")
      .replaceAll("♭", "b")
      .replaceAll("♯", "#");
  }
}

function measureDuration(measure: Element, divisions: number, beats: number, beatType: number): number {
  const time = measure.querySelector("attributes > time");
  const nextBeats = Number(textOf(time?.querySelector("beats") ?? null)) || beats;
  const nextType = Number(textOf(time?.querySelector("beat-type") ?? null)) || beatType;
  return Math.round((nextBeats * divisions * 4) / nextType);
}

function scaleDuration(noteOrBackup: Element, from: number, to: number) {
  const duration = child(noteOrBackup, "duration");
  if (!duration || from === to) {
    return;
  }
  duration.textContent = String(
    Math.round((Number(duration.textContent) * to) / from),
  );
}

function ensureStaffMarkup(measure: Element, staff: string) {
  for (const note of children(measure, "note")) {
    if (!child(note, "staff")) {
      const staffElement = measure.ownerDocument.createElement("staff");
      staffElement.textContent = staff;
      note.appendChild(staffElement);
    } else {
      child(note, "staff")!.textContent = staff;
    }
  }
}

function remapVoices(measure: Element, offset: number) {
  if (offset === 0) {
    return;
  }
  for (const note of children(measure, "note")) {
    const voice = child(note, "voice") ?? note.appendChild(note.ownerDocument.createElement("voice"));
    voice.textContent = String((Number(voice.textContent) || 1) + offset);
  }
}

function mergePianoParts(document: Document) {
  const named = scoreParts(document);
  const bodies = parts(document);
  for (let index = 0; index < bodies.length - 1; index += 1) {
    const treble = bodies[index];
    const bass = bodies[index + 1];
    if (firstClefSign(treble) !== "G" || firstClefSign(bass) !== "F") {
      continue;
    }
    if (partHasLyrics(treble) || partHasLyrics(bass)) {
      continue;
    }
    if (textOf(named[index]?.querySelector("part-name")) !== "Piano") {
      continue;
    }

    const trebleMeasures = measuresOf(treble);
    const bassMeasures = measuresOf(bass);
    let divisions = 1;
    let beats = 4;
    let beatType = 4;

    trebleMeasures.forEach((trebleMeasure, measureIndex) => {
      const bassMeasure = bassMeasures[measureIndex];
      const trebleDivisions =
        Number(textOf(trebleMeasure.querySelector("attributes > divisions"))) || divisions;
      const bassDivisions =
        Number(textOf(bassMeasure?.querySelector("attributes > divisions") ?? null)) ||
        trebleDivisions;
      divisions = Math.max(trebleDivisions, bassDivisions);
      const attributes =
        trebleMeasure.querySelector("attributes") ??
        trebleMeasure.insertBefore(
          document.createElement("attributes"),
          trebleMeasure.firstChild,
        );
      let divisionsElement = attributes.querySelector("divisions");
      if (!divisionsElement) {
        divisionsElement = document.createElement("divisions");
        attributes.insertBefore(divisionsElement, attributes.firstChild);
      }
      divisionsElement.textContent = String(divisions);

      if (trebleDivisions !== divisions) {
        for (const node of [...trebleMeasure.querySelectorAll("note, backup, forward")]) {
          scaleDuration(node, trebleDivisions, divisions);
        }
      }

      let staves = attributes.querySelector("staves");
      if (!staves) {
        staves = document.createElement("staves");
        attributes.appendChild(staves);
      }
      staves.textContent = "2";

      for (const clef of attributes.querySelectorAll("clef")) {
        clef.setAttribute("number", "1");
      }
      if (bassMeasure) {
        const bassClef = bassMeasure.querySelector("attributes > clef");
        if (bassClef && measureIndex === 0) {
          const cloned = bassClef.cloneNode(true) as Element;
          cloned.setAttribute("number", "2");
          attributes.appendChild(cloned);
        }
      }

      const time = attributes.querySelector("time");
      if (time) {
        beats = Number(textOf(time.querySelector("beats"))) || beats;
        beatType = Number(textOf(time.querySelector("beat-type"))) || beatType;
      }

      ensureStaffMarkup(trebleMeasure, "1");
      if (!bassMeasure) {
        return;
      }
      if (bassDivisions !== divisions) {
        for (const node of [...bassMeasure.querySelectorAll("note, backup, forward")]) {
          scaleDuration(node, bassDivisions, divisions);
        }
      }
      const maxVoice = Math.max(
        1,
        ...children(trebleMeasure, "note").map(
          (note) => Number(textOf(child(note, "voice"))) || 1,
        ),
      );
      const backup = document.createElement("backup");
      const backupDuration = document.createElement("duration");
      backupDuration.textContent = String(
        measureDuration(trebleMeasure, divisions, beats, beatType),
      );
      backup.appendChild(backupDuration);
      trebleMeasure.appendChild(backup);

      const imported = [...bassMeasure.children].filter((node) =>
        ["note", "backup", "forward"].includes(node.tagName),
      );
      for (const node of imported) {
        const clone = node.cloneNode(true) as Element;
        trebleMeasure.appendChild(clone);
      }
      const bassNotes = children(trebleMeasure, "note").filter(
        (note) => textOf(child(note, "staff")) !== "1",
      );
      for (const note of bassNotes) {
        let staff = child(note, "staff");
        if (!staff) {
          staff = document.createElement("staff");
          note.appendChild(staff);
        }
        staff.textContent = "2";
      }
      const bassFragment = document.createElement("measure");
      for (const note of bassNotes) {
        bassFragment.appendChild(note);
      }
      remapVoices(bassFragment, maxVoice);
      for (const note of [...bassFragment.children]) {
        trebleMeasure.appendChild(note);
      }
    });

    named[index + 1]?.remove();
    bass.remove();
    bodies.splice(index + 1, 1);
    named.splice(index + 1, 1);
  }
}

export function normalizeConvertedXml(xml: string, hints: PdfScoreHints = {}): string {
  const document = parseMusicXml(xml);
  dropDuplicatedRightHandOnBass(document);
  collapseUnisonChords(document);
  renameGenericParts(document);
  mergePianoParts(document);
  ensurePerMinute(document, hints.tempoBpm);
  fixMetadata(document, hints);
  normalizeChordWords(document);
  return new XMLSerializer().serializeToString(document);
}

export function hintsFromPdfText(text: string): PdfScoreHints {
  const hints: PdfScoreHints = {};
  const tempo = text.match(
    /(?:^|\s)(?:q|quarter)\s*=\s*(\d{2,3})(?:\s|$)/i,
  );
  if (tempo) {
    hints.tempoBpm = Number(tempo[1]);
  }
  const musicBy = text.match(
    /(?:alt\.\s*)?words and music by\s+([A-Za-z][A-Za-z .'-]{1,60})/i,
  );
  const composer = text.match(
    /(?:^|\n)\s*music by\s+([A-Za-z][A-Za-z .'-]{1,60})/i,
  );
  const lyricist = text.match(
    /(?:^|\n)\s*words by\s+([A-Za-z][A-Za-z .'-]{1,60})/i,
  );
  if (musicBy) {
    hints.composer = musicBy[1].trim();
  } else if (composer) {
    hints.composer = composer[1].trim();
  }
  if (lyricist) {
    hints.lyricist = lyricist[1].trim();
  }
  return hints;
}
