"use client";

import { useEffect, useRef, useState, type CSSProperties } from "react";
import {
  contrastText,
  darkenHex,
  mixHex,
} from "@/lib/settings";
import type { Hand, HighlightedKey } from "@/lib/types";

const FIRST_MIDI = 21;
const LAST_MIDI = 108;
const BLACK_PITCH_CLASSES = new Set([1, 3, 6, 8, 10]);
const NOTE_NAMES = [
  "C",
  "C#",
  "D",
  "D#",
  "E",
  "F",
  "F#",
  "G",
  "G#",
  "A",
  "A#",
  "B",
];

function isBlack(midi: number): boolean {
  return BLACK_PITCH_CLASSES.has(midi % 12);
}

function midiLabel(midi: number): string {
  const octave = Math.floor(midi / 12) - 1;
  return `${NOTE_NAMES[midi % 12]}${octave}`;
}

type PianoKeyboardProps = {
  highlights: HighlightedKey[];
  rightHandColor: string;
  leftHandColor: string;
  sameHandColor: boolean;
  showNoteNames: boolean;
  onKeyDown?: (midi: number) => void;
  onKeyUp?: (midi: number) => void;
};

function highlightStyle(
  midi: number,
  hands: Hand[] | undefined,
  rightHandColor: string,
  leftHandColor: string,
  sameHandColor: boolean,
): CSSProperties | undefined {
  if (!hands || hands.length === 0) {
    return undefined;
  }

  const black = isBlack(midi);
  const right = black ? darkenHex(rightHandColor) : rightHandColor;
  const left = black
    ? darkenHex(sameHandColor ? rightHandColor : leftHandColor)
    : sameHandColor
      ? rightHandColor
      : leftHandColor;
  const usesLeft = hands.includes("left");
  const usesRight = hands.includes("right");

  if (usesLeft && usesRight && !sameHandColor) {
    return {
      background: `linear-gradient(90deg, ${left} 50%, ${right} 50%)`,
      color: contrastText(mixHex(left, right)),
    };
  }

  const fill = usesLeft && !usesRight ? left : right;
  return {
    background: fill,
    color: contrastText(fill),
  };
}

export default function PianoKeyboard({
  highlights,
  rightHandColor,
  leftHandColor,
  sameHandColor,
  showNoteNames,
  onKeyDown,
  onKeyUp,
}: PianoKeyboardProps) {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const [pressedMidi, setPressedMidi] = useState<number[]>([]);
  const highlightMap = new Map(
    highlights.map((highlight) => [highlight.midi, highlight.hands]),
  );
  const pressed = new Set(pressedMidi);

  useEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap) {
      return;
    }

    const centerMiddleC = () => {
      const middleC = wrap.querySelector('[data-midi="60"]');
      if (middleC instanceof HTMLElement) {
        wrap.scrollLeft = Math.max(middleC.offsetLeft - wrap.clientWidth / 2, 0);
      }
    };

    centerMiddleC();
    const observer = new ResizeObserver(centerMiddleC);
    observer.observe(wrap);
    return () => observer.disconnect();
  }, []);

  const keys = [];
  for (let midi = FIRST_MIDI; midi <= LAST_MIDI; midi += 1) {
    keys.push(midi);
  }

  const whiteKeys = keys.filter((midi) => !isBlack(midi));

  const pressKey = (
    midi: number,
    target: HTMLButtonElement,
    pointerId: number,
  ) => {
    target.setPointerCapture(pointerId);
    setPressedMidi((current) =>
      current.includes(midi) ? current : [...current, midi],
    );
    onKeyDown?.(midi);
  };

  const releaseKey = (midi: number) => {
    setPressedMidi((current) => current.filter((item) => item !== midi));
    onKeyUp?.(midi);
  };

  const renderKey = (
    midi: number,
    kind: "white" | "black",
    style?: { left: string },
  ) => {
    const hands = highlightMap.get(midi);
    const active = Boolean(hands);
    return (
      <button
        key={midi}
        type="button"
        className={`key ${kind}${active ? " active" : ""}${pressed.has(midi) ? " pressed" : ""}`}
        style={{
          ...style,
          ...highlightStyle(
            midi,
            hands,
            rightHandColor,
            leftHandColor,
            sameHandColor,
          ),
        }}
        data-midi={midi}
        title={midiLabel(midi)}
        aria-label={midiLabel(midi)}
        aria-pressed={active || pressed.has(midi)}
        onPointerDown={(event) => {
          event.preventDefault();
          pressKey(midi, event.currentTarget, event.pointerId);
        }}
        onPointerUp={() => releaseKey(midi)}
        onPointerCancel={() => releaseKey(midi)}
      >
        {active && showNoteNames ? (
          <span className="key-name">{midiLabel(midi)}</span>
        ) : null}
      </button>
    );
  };

  return (
    <div className="keyboard-wrap" aria-label="Piano keyboard" ref={wrapRef}>
      <div className="keyboard">
        {whiteKeys.map((midi) => renderKey(midi, "white"))}
        {keys.filter(isBlack).map((midi) => {
          const whiteIndex = whiteKeys.filter((white) => white < midi).length;
          return renderKey(midi, "black", {
            left: `calc(${whiteIndex} * (100cqw / 52) - (100cqw * 14 / 22 / 52) / 2)`,
          });
        })}
      </div>
    </div>
  );
}
