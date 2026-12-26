"use client";

import { useEffect, useRef, useState } from "react";
import type { ScoreNote } from "@/lib/types";

type MidiRollProps = {
  notes: ScoreNote[];
  duration: number;
  currentTime: number;
  rightHandColor: string;
  leftHandColor: string;
  sameHandColor: boolean;
  cursorColor: string;
  onSeek: (time: number) => void;
};

export default function MidiRoll({
  notes,
  duration,
  currentTime,
  rightHandColor,
  leftHandColor,
  sameHandColor,
  cursorColor,
  onSeek,
}: MidiRollProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const [size, setSize] = useState({ width: 800, height: 280 });

  useEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap) {
      return;
    }

    const updateSize = () => {
      const canvas = canvasRef.current;
      const width = Math.max(wrap.clientWidth, 1);
      const hint = wrap.querySelector(".hint");
      const hintHeight =
        hint instanceof HTMLElement ? hint.getBoundingClientRect().height : 0;
      const available = wrap.clientHeight - hintHeight;
      const height = Math.max(
        available > 40 ? available : canvas?.clientHeight || 280,
        120,
      );
      setSize((current) =>
        current.width === width && current.height === height
          ? current
          : { width, height },
      );
    };

    updateSize();
    const observer = new ResizeObserver(updateSize);
    observer.observe(wrap);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) {
      return;
    }

    const width = size.width;
    const height = size.height;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = width * dpr;
    canvas.height = height * dpr;
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;

    const ctx = canvas.getContext("2d");
    if (!ctx) {
      return;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = "#1b1714";
    ctx.fillRect(0, 0, width, height);

    const minMidi = 36;
    const maxMidi = 84;
    const range = maxMidi - minMidi;
    const length = Math.max(duration, 0.001);

    for (const note of notes) {
      const x = (note.start / length) * width;
      const w = Math.max((note.duration / length) * width, 2);
      const y = ((maxMidi - note.midi) / range) * (height - 16) + 8;
      const sounding =
        note.start <= currentTime && currentTime < note.start + note.duration;
      const handColor =
        sameHandColor || note.hand !== "left" ? rightHandColor : leftHandColor;
      ctx.fillStyle = sounding ? handColor : "#8fb7a3";
      ctx.fillRect(x, y, w, 6);
    }

    const playX = (currentTime / length) * width;
    ctx.strokeStyle = cursorColor;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(playX, 0);
    ctx.lineTo(playX, height);
    ctx.stroke();
  }, [
    notes,
    duration,
    currentTime,
    rightHandColor,
    leftHandColor,
    sameHandColor,
    cursorColor,
    size.height,
    size.width,
  ]);

  return (
    <div className="midi-roll" ref={wrapRef}>
      <p className="hint">
        MIDI files store performance events, so this piano roll stands in for
        engraved sheet music. Tap the roll to inspect the keys at that moment,
        then step through with the arrow keys or the previous and next buttons.
      </p>
      <canvas
        ref={canvasRef}
        onClick={(event) => {
          const canvas = canvasRef.current;
          if (!canvas) {
            return;
          }
          const rect = canvas.getBoundingClientRect();
          const ratio = (event.clientX - rect.left) / rect.width;
          onSeek(Math.min(Math.max(ratio, 0), 1) * duration);
        }}
      />
    </div>
  );
}
