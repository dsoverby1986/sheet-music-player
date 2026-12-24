import type { OpenSheetMusicDisplay } from "opensheetmusicdisplay";
import {
  clampPedalAmount,
  emptyPedalAmounts,
  pedalIsDown,
  secondsFromWhole,
  type PedalEvent,
  type PedalKind,
  type TempoPoint,
} from "./types";

const TIME_EPSILON = 0.0001;
const PEDAL_CHANGE_LIFT_SECONDS = 0.16;

type RawPedalEvent = {
  kind: PedalKind;
  measureIndex: number;
  offsetWhole: number;
  amount: number;
  change?: boolean;
};

type MeasureVisit = {
  measureIndex: number;
  startWhole: number;
};

const SOFT_DOWN = /\b(una\s*corda|u\.?\s*c\.?)\b/i;
const SOFT_UP = /\b(tre\s*corde|tre\s*corda|tutte\s*le\s*corde)\b/i;
const SOSTENUTO_DOWN = /\bsost(?:enuto)?\.?(?:\s*ped(?:al|\.)?)?\b/i;
const SOSTENUTO_UP = /\b(senza\s*sost(?:enuto)?|sost(?:enuto)?\.?\s*off)\b/i;

function childElements(parent: Element): Element[] {
  return [...parent.children];
}

function textOf(element: Element | null | undefined): string {
  return element?.textContent?.trim() ?? "";
}

export function pedalAmountFromXml(value: string | null): number | null {
  if (value === null) {
    return null;
  }
  const trimmed = value.trim().toLowerCase();
  if (trimmed === "yes" || trimmed === "true") {
    return 1;
  }
  if (trimmed === "no" || trimmed === "false") {
    return 0;
  }
  const numeric = Number(trimmed);
  if (!Number.isFinite(numeric)) {
    return null;
  }
  return clampPedalAmount(numeric > 1 ? numeric / 100 : numeric);
}

function midiPedalAmount(value: number): number {
  return clampPedalAmount(value > 1 ? value / 127 : value);
}

function sortPedalEvents(events: PedalEvent[]): PedalEvent[] {
  return [...events].sort(
    (left, right) =>
      left.time - right.time ||
      left.kind.localeCompare(right.kind) ||
      left.amount - right.amount,
  );
}

function dedupePedalEvents(events: PedalEvent[]): PedalEvent[] {
  const sorted = sortPedalEvents(events);
  const deduped: PedalEvent[] = [];
  for (const event of sorted) {
    const previous = deduped[deduped.length - 1];
    if (
      previous &&
      previous.kind === event.kind &&
      Math.abs(previous.time - event.time) <= TIME_EPSILON &&
      Math.abs(previous.amount - event.amount) <= TIME_EPSILON
    ) {
      continue;
    }
    deduped.push(event);
  }
  return deduped;
}

function measureVisits(osmd: OpenSheetMusicDisplay): MeasureVisit[] {
  const visits: MeasureVisit[] = [];
  const iterator = osmd.Sheet.MusicPartManager.getIterator();
  let lastKey = "";

  while (!iterator.EndReached) {
    const measureIndex = iterator.CurrentMeasureIndex;
    const enrolled = iterator.CurrentEnrolledTimestamp.RealValue;
    const relative = iterator.CurrentRelativeInMeasureTimestamp.RealValue;
    const startWhole = enrolled - relative;
    const key = `${measureIndex}:${startWhole.toFixed(6)}`;
    if (key !== lastKey) {
      visits.push({ measureIndex, startWhole });
      lastKey = key;
    }
    iterator.moveToNext();
  }

  return visits;
}

function eventsFromVisits(
  rawEvents: RawPedalEvent[],
  visits: MeasureVisit[],
  tempoMap: TempoPoint[] | undefined,
): PedalEvent[] {
  const events: PedalEvent[] = [];
  for (const visit of visits) {
    for (const raw of rawEvents) {
      if (raw.measureIndex !== visit.measureIndex) {
        continue;
      }
      const time = secondsFromWhole(
        visit.startWhole + raw.offsetWhole,
        tempoMap,
      );
      if (raw.change) {
        events.push({
          kind: raw.kind,
          time,
          amount: 0,
        });
        events.push({
          kind: raw.kind,
          time: time + PEDAL_CHANGE_LIFT_SECONDS,
          amount: clampPedalAmount(raw.amount),
        });
        continue;
      }
      events.push({
        kind: raw.kind,
        time,
        amount: clampPedalAmount(raw.amount),
      });
    }
  }
  return events;
}

function wordPedal(
  text: string,
): { kind: PedalKind; amount: number } | null {
  if (SOFT_UP.test(text)) {
    return { kind: "soft", amount: 0 };
  }
  if (SOFT_DOWN.test(text)) {
    return { kind: "soft", amount: 1 };
  }
  if (SOSTENUTO_UP.test(text)) {
    return { kind: "sostenuto", amount: 0 };
  }
  if (SOSTENUTO_DOWN.test(text)) {
    return { kind: "sostenuto", amount: 1 };
  }
  return null;
}

function parseDirectionPedals(
  direction: Element,
  measureIndex: number,
  offsetWhole: number,
  rawEvents: RawPedalEvent[],
) {
  const pedal = direction.querySelector("pedal");
  const sound =
    [...direction.children].find((node) => node.tagName === "sound") ??
    direction.querySelector("sound");
  let sawSustainMark = false;

  if (pedal) {
    const type = (pedal.getAttribute("type") ?? "").toLowerCase();
    if (type === "start" || type === "resume") {
      rawEvents.push({
        kind: "sustain",
        measureIndex,
        offsetWhole,
        amount: 1,
      });
      sawSustainMark = true;
    } else if (type === "stop" || type === "discontinue") {
      rawEvents.push({
        kind: "sustain",
        measureIndex,
        offsetWhole,
        amount: 0,
      });
      sawSustainMark = true;
    } else if (type === "change") {
      rawEvents.push({
        kind: "sustain",
        measureIndex,
        offsetWhole,
        amount: 1,
        change: true,
      });
      sawSustainMark = true;
    }
  }

  if (sound) {
    const damper = pedalAmountFromXml(sound.getAttribute("damper-pedal"));
    if (damper !== null && !sawSustainMark) {
      rawEvents.push({
        kind: "sustain",
        measureIndex,
        offsetWhole,
        amount: damper,
      });
    }
    const soft = pedalAmountFromXml(sound.getAttribute("soft-pedal"));
    if (soft !== null) {
      rawEvents.push({
        kind: "soft",
        measureIndex,
        offsetWhole,
        amount: soft,
      });
    }
    const sostenuto = pedalAmountFromXml(sound.getAttribute("sostenuto-pedal"));
    if (sostenuto !== null) {
      rawEvents.push({
        kind: "sostenuto",
        measureIndex,
        offsetWhole,
        amount: sostenuto,
      });
    }
  }

  for (const words of direction.querySelectorAll("words")) {
    const match = wordPedal(textOf(words));
    if (match) {
      rawEvents.push({
        kind: match.kind,
        measureIndex,
        offsetWhole,
        amount: match.amount,
      });
    }
  }
}

export function parseMusicXmlPedals(xml: string): RawPedalEvent[] {
  const document = new DOMParser().parseFromString(xml, "application/xml");
  if (document.querySelector("parsererror")) {
    return [];
  }

  const rawEvents: RawPedalEvent[] = [];
  const parts = [...document.querySelectorAll("score-partwise > part")];

  for (const part of parts) {
    let divisions = 1;
    const measures = childElements(part).filter(
      (node) => node.tagName === "measure",
    );

    measures.forEach((measure, measureIndex) => {
      let position = 0;
      for (const node of childElements(measure)) {
        if (node.tagName === "attributes") {
          const divisionsNode = [...node.children].find(
            (child) => child.tagName === "divisions",
          );
          const nextDivisions = Number(textOf(divisionsNode));
          if (Number.isFinite(nextDivisions) && nextDivisions > 0) {
            divisions = nextDivisions;
          }
          continue;
        }

        if (node.tagName === "direction") {
          const offsetNode = [...node.children].find(
            (child) => child.tagName === "offset",
          );
          const offsetDivisions = Number(textOf(offsetNode) || 0);
          const offsetWhole =
            (position + (Number.isFinite(offsetDivisions) ? offsetDivisions : 0)) /
            (divisions * 4);
          parseDirectionPedals(node, measureIndex, offsetWhole, rawEvents);
          continue;
        }

        if (node.tagName === "sound") {
          const offsetWhole = position / (divisions * 4);
          const damper = pedalAmountFromXml(node.getAttribute("damper-pedal"));
          if (damper !== null) {
            rawEvents.push({
              kind: "sustain",
              measureIndex,
              offsetWhole,
              amount: damper,
            });
          }
          const soft = pedalAmountFromXml(node.getAttribute("soft-pedal"));
          if (soft !== null) {
            rawEvents.push({
              kind: "soft",
              measureIndex,
              offsetWhole,
              amount: soft,
            });
          }
          const sostenuto = pedalAmountFromXml(
            node.getAttribute("sostenuto-pedal"),
          );
          if (sostenuto !== null) {
            rawEvents.push({
              kind: "sostenuto",
              measureIndex,
              offsetWhole,
              amount: sostenuto,
            });
          }
          continue;
        }

        if (node.tagName === "note") {
          if (node.querySelector("chord") || node.querySelector("grace")) {
            continue;
          }
          const duration = Number(
            textOf(
              [...node.children].find((child) => child.tagName === "duration"),
            ),
          );
          if (Number.isFinite(duration)) {
            position += duration;
          }
          continue;
        }

        if (node.tagName === "backup" || node.tagName === "forward") {
          const duration = Number(
            textOf(
              [...node.children].find((child) => child.tagName === "duration"),
            ),
          );
          if (Number.isFinite(duration)) {
            position += node.tagName === "backup" ? -duration : duration;
          }
        }
      }
    });
  }

  return rawEvents;
}

function osmdPedalEvents(osmd: OpenSheetMusicDisplay): RawPedalEvent[] {
  const rawEvents: RawPedalEvent[] = [];

  osmd.Sheet.SourceMeasures.forEach((measure, measureIndex) => {
    for (const staffExpressions of measure.StaffLinkedExpressions) {
      for (const expression of staffExpressions ?? []) {
        const offsetWhole = expression.Timestamp.RealValue;
        if (expression.PedalEnd) {
          rawEvents.push({
            kind: "sustain",
            measureIndex,
            offsetWhole,
            amount: expression.PedalStart ? 1 : 0,
            change: Boolean(expression.PedalStart),
          });
        } else if (expression.PedalStart) {
          rawEvents.push({
            kind: "sustain",
            measureIndex,
            offsetWhole,
            amount: 1,
          });
        }

        for (const unknown of expression.UnknownList) {
          const match = wordPedal(unknown.Label);
          if (match) {
            rawEvents.push({
              kind: match.kind,
              measureIndex,
              offsetWhole,
              amount: match.amount,
            });
          }
        }
      }
    }
  });

  return rawEvents;
}

function mergeRawPedals(
  xmlEvents: RawPedalEvent[],
  osmdEvents: RawPedalEvent[],
): RawPedalEvent[] {
  const kindsFromXml = new Set(xmlEvents.map((event) => event.kind));
  return [
    ...xmlEvents,
    ...osmdEvents.filter((event) => !kindsFromXml.has(event.kind)),
  ];
}

export function extractMusicXmlPedals(
  osmd: OpenSheetMusicDisplay,
  tempoMap: TempoPoint[] | undefined,
  xmlText?: string,
): PedalEvent[] {
  const xmlEvents = xmlText ? parseMusicXmlPedals(xmlText) : [];
  const rawEvents = mergeRawPedals(xmlEvents, osmdPedalEvents(osmd));
  if (rawEvents.length === 0) {
    return [];
  }
  return withVisiblePedalChanges(
    dedupePedalEvents(
      eventsFromVisits(rawEvents, measureVisits(osmd), tempoMap),
    ),
  );
}

function nextPedalEventTime(
  events: PedalEvent[],
  index: number,
  kind: PedalKind,
): number | null {
  for (let next = index + 1; next < events.length; next += 1) {
    if (events[next].kind === kind) {
      return events[next].time;
    }
  }
  return null;
}

function visibleRepressTime(liftTime: number, nextTime: number | null): number {
  const desired = liftTime + PEDAL_CHANGE_LIFT_SECONDS;
  if (nextTime === null) {
    return desired;
  }
  const latest = nextTime - TIME_EPSILON * 2;
  if (latest <= liftTime + TIME_EPSILON) {
    return liftTime;
  }
  return Math.min(desired, latest);
}

function withVisiblePedalChanges(events: PedalEvent[]): PedalEvent[] {
  const sorted = sortPedalEvents(events);
  const result: PedalEvent[] = [];
  const lastAmount = emptyPedalAmounts();
  const lastLiftTime: Record<PedalKind, number> = {
    soft: Number.NEGATIVE_INFINITY,
    sostenuto: Number.NEGATIVE_INFINITY,
    sustain: Number.NEGATIVE_INFINITY,
  };

  for (let index = 0; index < sorted.length; index += 1) {
    const event = sorted[index];
    const down = pedalIsDown(event.amount);
    const wasDown = pedalIsDown(lastAmount[event.kind]);
    const nextTime = nextPedalEventTime(sorted, index, event.kind);

    if (down && wasDown) {
      const repressTime = visibleRepressTime(event.time, nextTime);
      result.push({
        kind: event.kind,
        time: event.time,
        amount: 0,
      });
      if (repressTime > event.time + TIME_EPSILON) {
        result.push({
          kind: event.kind,
          time: repressTime,
          amount: event.amount,
        });
        lastAmount[event.kind] = event.amount;
      } else {
        lastAmount[event.kind] = 0;
      }
      lastLiftTime[event.kind] = event.time;
      continue;
    }

    if (down && !wasDown) {
      const upFor = event.time - lastLiftTime[event.kind];
      if (upFor + TIME_EPSILON < PEDAL_CHANGE_LIFT_SECONDS) {
        const repressTime = Math.max(
          event.time,
          visibleRepressTime(lastLiftTime[event.kind], nextTime),
        );
        result.push({
          ...event,
          time: repressTime,
        });
        lastAmount[event.kind] = event.amount;
        continue;
      }
    }

    result.push(event);
    lastAmount[event.kind] = event.amount;
    if (!down) {
      lastLiftTime[event.kind] = event.time;
    }
  }

  return dedupePedalEvents(result);
}

export function extractMidiPedals(
  tracks: {
    instrument: { percussion: boolean };
    controlChanges: {
      [key: string]: { time: number; value: number }[] | undefined;
      [key: number]: { time: number; value: number }[] | undefined;
    };
  }[],
): PedalEvent[] {
  const events: PedalEvent[] = [];
  const controllers: { key: string | number; kind: PedalKind }[] = [
    { key: "sustain", kind: "sustain" },
    { key: 64, kind: "sustain" },
    { key: "sostenuto", kind: "sostenuto" },
    { key: 66, kind: "sostenuto" },
    { key: "softPedal", kind: "soft" },
    { key: 67, kind: "soft" },
  ];

  for (const track of tracks) {
    if (track.instrument.percussion) {
      continue;
    }
    const seen = new Set<string>();
    for (const controller of controllers) {
      const changes = track.controlChanges[controller.key];
      if (!changes) {
        continue;
      }
      for (const change of changes) {
        const id = `${controller.kind}:${change.time}:${change.value}`;
        if (seen.has(id)) {
          continue;
        }
        seen.add(id);
        events.push({
          kind: controller.kind,
          time: change.time,
          amount: midiPedalAmount(change.value),
        });
      }
    }
  }

  return withVisiblePedalChanges(dedupePedalEvents(events));
}
