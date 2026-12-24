"use client";

import { useEffect, useRef } from "react";
import { extractMusicXmlScore } from "@/lib/extractMusicXml";
import { readMusicXmlText } from "@/lib/readMusicXml";
import { staffHighlightColor } from "@/lib/settings";
import { secondsFromWhole, type LoadedScore } from "@/lib/types";

type ScoreViewProps = {
  musicXml: string | Blob;
  fileName: string;
  currentTime: number;
  cursorColor: string;
  sameStaffHighlight: boolean;
  staffHighlightColors: string[];
  onReady: (score: LoadedScore) => void;
  onError: (message: string) => void;
  onSeek: (time: number) => void;
};

type HighlightState = {
  cursorColor: string;
  sameStaffHighlight: boolean;
  staffHighlightColors: string[];
};

const STAFF_BAR_CLASS = "staff-playback-bar";

export default function ScoreView({
  musicXml,
  fileName,
  currentTime,
  cursorColor,
  sameStaffHighlight,
  staffHighlightColors,
  onReady,
  onError,
  onSeek,
}: ScoreViewProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const scoreRef = useRef<LoadedScore | null>(null);
  const osmdRef = useRef<import("opensheetmusicdisplay").OpenSheetMusicDisplay | null>(
    null,
  );
  const timeRef = useRef(currentTime);
  const highlightRef = useRef<HighlightState>({
    cursorColor,
    sameStaffHighlight,
    staffHighlightColors,
  });

  useEffect(() => {
    timeRef.current = currentTime;
  }, [currentTime]);

  useEffect(() => {
    highlightRef.current = {
      cursorColor,
      sameStaffHighlight,
      staffHighlightColors,
    };
  }, [cursorColor, sameStaffHighlight, staffHighlightColors]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) {
      return;
    }

    let cancelled = false;
    container.innerHTML = "";

    (async () => {
      try {
        const { OpenSheetMusicDisplay } = await import("opensheetmusicdisplay");
        if (cancelled) {
          return;
        }

        const osmd = new OpenSheetMusicDisplay(container, {
          autoResize: true,
          backend: "svg",
          drawTitle: true,
          followCursor: false,
        });
        osmdRef.current = osmd;
        await osmd.load(musicXml, fileName);
        if (cancelled) {
          return;
        }
        osmd.render();
        const xmlText = await readMusicXmlText(musicXml);
        const score = extractMusicXmlScore(osmd, fileName, musicXml, xmlText);
        scoreRef.current = score;
        applyPlaybackHighlight(osmd, score, 0, highlightRef.current);
        onReady(score);
      } catch (error) {
        const message =
          error instanceof Error ? error.message : "Could not load this MusicXML file.";
        onError(message);
      }
    })();

    return () => {
      cancelled = true;
      osmdRef.current = null;
      container.innerHTML = "";
    };
  }, [musicXml, fileName, onReady, onError]);

  useEffect(() => {
    const osmd = osmdRef.current;
    const score = scoreRef.current;
    if (!osmd || !score) {
      return;
    }

    applyPlaybackHighlight(osmd, score, currentTime, {
      cursorColor,
      sameStaffHighlight,
      staffHighlightColors,
    });
  }, [currentTime, cursorColor, sameStaffHighlight, staffHighlightColors]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) {
      return;
    }

    let frame = 0;
    const reapply = () => {
      const osmd = osmdRef.current;
      const score = scoreRef.current;
      if (!osmd || !score) {
        return;
      }
      applyPlaybackHighlight(
        osmd,
        score,
        timeRef.current,
        highlightRef.current,
      );
    };
    const schedule = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(reapply);
    };

    const resizeObserver = new ResizeObserver(schedule);
    resizeObserver.observe(container);
    const mutationObserver = new MutationObserver(schedule);
    mutationObserver.observe(container, { childList: true });

    return () => {
      cancelAnimationFrame(frame);
      resizeObserver.disconnect();
      mutationObserver.disconnect();
    };
  }, [musicXml, fileName]);

  return (
    <div
      className="score-view"
      ref={containerRef}
      onClick={async (event) => {
        const osmd = osmdRef.current;
        const score = scoreRef.current;
        if (!osmd || !score) {
          return;
        }
        const { PointF2D } = await import("opensheetmusicdisplay");
        const sheet = osmd.GraphicSheet;
        const svgPoint = sheet.domToSvg(new PointF2D(event.clientX, event.clientY));
        const osmdPoint = sheet.svgToOsmd(svgPoint);
        const timestamp =
          sheet.tryGetTimestampFromPosition(osmdPoint) ??
          sheet.tryGetTimeStampFromPosition(osmdPoint);
        if (timestamp) {
          onSeek(secondsFromWhole(timestamp.RealValue, score.tempoMap));
          return;
        }
        const nearest = sheet.GetNearestNote(osmdPoint, new PointF2D(3, 3));
        if (!nearest) {
          return;
        }
        onSeek(
          secondsFromWhole(
            nearest.sourceNote.ParentStaffEntry.AbsoluteTimestamp.RealValue,
            score.tempoMap,
          ),
        );
      }}
    />
  );
}

function applyPlaybackHighlight(
  osmd: import("opensheetmusicdisplay").OpenSheetMusicDisplay,
  score: LoadedScore,
  currentTime: number,
  highlight: HighlightState,
) {
  const cursor = osmd.cursor;
  osmd.cursor.CursorOptions = {
    ...osmd.cursor.CursorOptions,
    type: 0,
    color: highlight.cursorColor,
  };
  cursor.reset();
  cursor.show();

  while (!cursor.Iterator.EndReached) {
    const whole = cursor.Iterator.CurrentEnrolledTimestamp.RealValue;
    const seconds = secondsFromWhole(whole, score.tempoMap);
    if (seconds > currentTime + 0.02) {
      break;
    }
    const nextWhole = peekNextWhole(cursor);
    if (nextWhole !== null) {
      const nextSeconds = secondsFromWhole(nextWhole, score.tempoMap);
      if (nextSeconds <= currentTime + 0.02) {
        cursor.next();
        continue;
      }
    }
    break;
  }

  paintStaffBars(osmd, highlight);
  cursor.cursorElement?.scrollIntoView({
    block: "nearest",
    inline: "nearest",
  });
}

function paintStaffBars(
  osmd: import("opensheetmusicdisplay").OpenSheetMusicDisplay,
  highlight: HighlightState,
) {
  const cursorElement = osmd.cursor.cursorElement;
  const page = cursorElement?.parentElement;
  if (!cursorElement || !page) {
    return;
  }

  for (const bar of page.querySelectorAll(`.${STAFF_BAR_CLASS}`)) {
    bar.remove();
  }

  if (highlight.sameStaffHighlight) {
    cursorElement.style.opacity = "1";
    return;
  }

  cursorElement.style.opacity = "0";
  const pageBox = page.getBoundingClientRect();
  const cursorBox = cursorElement.getBoundingClientRect();
  const cursorTop = cursorBox.top - pageBox.top;
  const cursorBottom = cursorTop + cursorBox.height;
  const bands = staffBands(
    osmd,
    page,
    pageBox,
    cursorTop,
    cursorBottom,
  );

  for (const band of bands) {
    const bar = document.createElement("div");
    bar.className = STAFF_BAR_CLASS;
    bar.style.left = `${cursorBox.left - pageBox.left}px`;
    bar.style.top = `${band.top}px`;
    bar.style.width = `${cursorBox.width}px`;
    bar.style.height = `${Math.max(band.bottom - band.top, 0)}px`;
    bar.style.background = staffBarGradient(
      staffHighlightColor(highlight.staffHighlightColors, band.staffIndex),
    );
    page.appendChild(bar);
  }
}

function staffBands(
  osmd: import("opensheetmusicdisplay").OpenSheetMusicDisplay,
  page: HTMLElement,
  pageBox: DOMRect,
  cursorTop: number,
  cursorBottom: number,
): { staffIndex: number; top: number; bottom: number }[] {
  const measureIndex = Math.max(osmd.cursor.Iterator.CurrentMeasureIndex, 0);
  const staffCount = osmd.Sheet.Staves.length;
  const staves: { staffIndex: number; top: number; bottom: number }[] = [];

  for (let staffIndex = 0; staffIndex < staffCount; staffIndex += 1) {
    const measure =
      page.querySelector(`#osmd-m${measureIndex}-${staffIndex}`) ??
      osmd.GraphicSheet.MeasureList[measureIndex]?.[staffIndex]?.getSVGGElement();
    const stave = measure?.querySelector(".vf-stave") ?? measure;
    if (!stave) {
      continue;
    }
    const box = stave.getBoundingClientRect();
    staves.push({
      staffIndex,
      top: box.top - pageBox.top,
      bottom: box.bottom - pageBox.top,
    });
  }

  return staves.map((staff, index) => {
    const previous = staves[index - 1];
    const next = staves[index + 1];
    return {
      staffIndex: staff.staffIndex,
      top: previous ? (previous.bottom + staff.top) / 2 : cursorTop,
      bottom: next ? (staff.bottom + next.top) / 2 : cursorBottom,
    };
  });
}

function staffBarGradient(color: string): string {
  return `linear-gradient(to right, transparent 0%, ${color} 32%, ${color} 68%, transparent 100%)`;
}

function peekNextWhole(
  cursor: import("opensheetmusicdisplay").Cursor,
): number | null {
  const clone = cursor.Iterator.clone();
  clone.moveToNext();
  if (clone.EndReached) {
    return null;
  }
  return clone.CurrentEnrolledTimestamp.RealValue;
}
