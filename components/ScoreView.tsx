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

type FollowState = {
  userScroll: boolean;
  followedSystem: unknown;
  programmaticScroll: boolean;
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
  const fittingRef = useRef(false);
  const titleDrawnRef = useRef(true);
  const followRef = useRef<FollowState>({
    userScroll: false,
    followedSystem: null,
    programmaticScroll: false,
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
        titleDrawnRef.current = true;
        followRef.current.userScroll = false;
        followRef.current.followedSystem = null;
        await osmd.load(musicXml, fileName);
        if (cancelled) {
          return;
        }
        osmd.render();
        fitScoreZoom(osmd, container, fittingRef, titleDrawnRef);
        const xmlText = await readMusicXmlText(musicXml);
        const score = extractMusicXmlScore(osmd, fileName, musicXml, xmlText);
        scoreRef.current = score;
        applyPlaybackHighlight(
          osmd,
          score,
          0,
          highlightRef.current,
          container,
          followRef.current,
        );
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

    applyPlaybackHighlight(
      osmd,
      score,
      currentTime,
      {
        cursorColor,
        sameStaffHighlight,
        staffHighlightColors,
      },
      containerRef.current,
      followRef.current,
    );
  }, [currentTime, cursorColor, sameStaffHighlight, staffHighlightColors]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) {
      return;
    }

    let frame = 0;
    const stage = container.closest(".stage");
    let lastStageWidth = stage instanceof HTMLElement ? stage.clientWidth : 0;
    let lastStageHeight = stage instanceof HTMLElement ? stage.clientHeight : 0;
    const reapply = () => {
      const osmd = osmdRef.current;
      const score = scoreRef.current;
      if (!osmd || !score || fittingRef.current) {
        return;
      }
      if (
        stage instanceof HTMLElement &&
        (stage.clientWidth !== lastStageWidth ||
          stage.clientHeight !== lastStageHeight)
      ) {
        lastStageWidth = stage.clientWidth;
        lastStageHeight = stage.clientHeight;
        followRef.current.userScroll = false;
      }
      fitScoreZoom(osmd, container, fittingRef, titleDrawnRef);
      applyPlaybackHighlight(
        osmd,
        score,
        timeRef.current,
        highlightRef.current,
        container,
        followRef.current,
      );
    };
    const schedule = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(reapply);
    };

    const resizeObserver = new ResizeObserver(schedule);
    resizeObserver.observe(container);
    if (stage) {
      resizeObserver.observe(stage);
    }
    const onStageScroll = () => {
      if (followRef.current.programmaticScroll) {
        followRef.current.programmaticScroll = false;
        return;
      }
      followRef.current.userScroll = true;
    };
    stage?.addEventListener("scroll", onStageScroll, { passive: true });
    const mutationObserver = new MutationObserver((records) => {
      const relevant = records.some((record) =>
        [...record.addedNodes, ...record.removedNodes].some(
          (node) =>
            !(
              node instanceof HTMLElement &&
              node.classList.contains(STAFF_BAR_CLASS)
            ),
        ),
      );
      if (relevant) {
        schedule();
      }
    });
    mutationObserver.observe(container, { childList: true, subtree: true });

    return () => {
      cancelAnimationFrame(frame);
      resizeObserver.disconnect();
      mutationObserver.disconnect();
      stage?.removeEventListener("scroll", onStageScroll);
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
  container: HTMLElement | null,
  follow: FollowState,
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
  scrollCurrentSystemIntoView(osmd, container, follow);
}

const FIT_PADDING = 8;
const MIN_SCORE_ZOOM = 0.16;
const MAX_SCORE_ZOOM = 1;
const TITLE_MIN_STAGE_HEIGHT = 240;

function fitPadding(stage: HTMLElement) {
  return stage.clientHeight < 140 ? 4 : FIT_PADDING;
}

function fitScoreZoom(
  osmd: import("opensheetmusicdisplay").OpenSheetMusicDisplay,
  container: HTMLElement,
  fittingRef: { current: boolean },
  titleDrawnRef: { current: boolean },
) {
  const stage = container.closest(".stage");
  if (!(stage instanceof HTMLElement) || fittingRef.current) {
    return;
  }

  const padding = fitPadding(stage);
  const available = stage.clientHeight - padding * 2;
  if (available < 20) {
    return;
  }

  const shouldDrawTitle = stage.clientHeight >= TITLE_MIN_STAGE_HEIGHT;
  const titleChanged = shouldDrawTitle !== titleDrawnRef.current;
  const currentZoom = osmd.Zoom || 1;
  const maxHeight = maxSystemHeight(osmd, container);
  if (maxHeight <= 0 && !titleChanged) {
    return;
  }

  const heightAtUnitZoom = maxHeight > 0 ? maxHeight / currentZoom : 0;
  const targetZoom =
    heightAtUnitZoom > 0
      ? Math.min(
          MAX_SCORE_ZOOM,
          Math.max(MIN_SCORE_ZOOM, available / heightAtUnitZoom),
        )
      : currentZoom;
  const roundedZoom = Math.round(targetZoom * 100) / 100;
  const zoomChanged = Math.abs(roundedZoom - currentZoom) >= 0.02;
  if (!titleChanged && !zoomChanged) {
    return;
  }

  fittingRef.current = true;
  try {
    if (titleChanged) {
      osmd.setOptions({ drawTitle: shouldDrawTitle });
      titleDrawnRef.current = shouldDrawTitle;
    }
    if (zoomChanged) {
      osmd.Zoom = roundedZoom;
    }
    osmd.render();
  } finally {
    fittingRef.current = false;
  }
}

function scrollCurrentSystemIntoView(
  osmd: import("opensheetmusicdisplay").OpenSheetMusicDisplay,
  container: HTMLElement | null,
  follow: FollowState,
) {
  const stage = container?.closest(".stage");
  if (!(stage instanceof HTMLElement)) {
    return;
  }

  const measureIndex = Math.max(osmd.cursor.Iterator.CurrentMeasureIndex, 0);
  const system = osmd.GraphicSheet.MeasureList[measureIndex]?.find(
    (measure) => measure,
  )?.ParentMusicSystem;
  if (follow.followedSystem !== system) {
    follow.followedSystem = system;
    follow.userScroll = false;
  }
  if (follow.userScroll) {
    return;
  }

  const box = systemClientBox(osmd, measureIndex, container);
  if (!box) {
    return;
  }

  const padding = fitPadding(stage);
  const stageBox = stage.getBoundingClientRect();
  const viewOrigin = stageBox.top + stage.clientTop;
  const systemTop = box.top - viewOrigin + stage.scrollTop;
  const systemBottom = box.bottom - viewOrigin + stage.scrollTop;
  const viewTop = viewOrigin + padding;
  const viewBottom = viewOrigin + stage.clientHeight - padding;
  if (box.top >= viewTop && box.bottom <= viewBottom) {
    return;
  }

  if (box.height + padding * 2 <= stage.clientHeight) {
    let nextTop = systemTop - padding;
    if (systemBottom + padding > nextTop + stage.clientHeight) {
      nextTop = systemBottom + padding - stage.clientHeight;
    }
    setStageScrollTop(stage, Math.max(0, nextTop), follow);
    return;
  }

  setStageScrollTop(stage, Math.max(0, systemTop - padding), follow);
}

function setStageScrollTop(
  stage: HTMLElement,
  nextTop: number,
  follow: FollowState,
) {
  if (Math.abs(stage.scrollTop - nextTop) < 1) {
    return;
  }
  follow.programmaticScroll = true;
  stage.scrollTop = nextTop;
  requestAnimationFrame(() => {
    follow.programmaticScroll = false;
  });
}

function maxSystemHeight(
  osmd: import("opensheetmusicdisplay").OpenSheetMusicDisplay,
  container: HTMLElement | null,
): number {
  const seen = new Set<unknown>();
  let maxHeight = 0;
  const measureList = osmd.GraphicSheet.MeasureList;
  for (let measureIndex = 0; measureIndex < measureList.length; measureIndex += 1) {
    const system = measureList[measureIndex]?.find((measure) => measure)
      ?.ParentMusicSystem;
    if (!system || seen.has(system)) {
      continue;
    }
    seen.add(system);
    const box = systemClientBox(osmd, measureIndex, container);
    if (box) {
      maxHeight = Math.max(maxHeight, box.height);
    }
  }
  return maxHeight;
}

function systemClientBox(
  osmd: import("opensheetmusicdisplay").OpenSheetMusicDisplay,
  measureIndex: number,
  container: HTMLElement | null,
): { top: number; bottom: number; height: number } | null {
  const measureList = osmd.GraphicSheet.MeasureList;
  const system = measureList[measureIndex]?.find((measure) => measure)
    ?.ParentMusicSystem;
  if (!system) {
    return null;
  }

  const systems = uniqueSystems(measureList);
  const systemIndex = systems.indexOf(system);
  const raw = rawSystemBox(measureList, system);
  if (!raw) {
    return null;
  }

  let top = raw.top;
  let bottom = raw.bottom;
  const previous = systemIndex > 0 ? rawSystemBox(measureList, systems[systemIndex - 1]) : null;
  const next =
    systemIndex >= 0 && systemIndex < systems.length - 1
      ? rawSystemBox(measureList, systems[systemIndex + 1])
      : null;
  const bandTop = previous ? (previous.bottom + raw.top) / 2 : Number.NEGATIVE_INFINITY;
  const bandBottom = next ? (raw.bottom + next.top) / 2 : Number.POSITIVE_INFINITY;

  const page = container?.querySelector("svg") ?? document;
  for (const element of page.querySelectorAll("text, tspan, .vf-lyric, .vf-stavetempo")) {
    const extra = element.getBoundingClientRect();
    if (extra.height <= 0 && extra.width <= 0) {
      continue;
    }
    const center = (extra.top + extra.bottom) / 2;
    if (center >= bandTop && center <= bandBottom) {
      top = Math.min(top, extra.top);
      bottom = Math.max(bottom, extra.bottom);
    }
  }

  const cursor = osmd.cursor.cursorElement;
  if (cursor) {
    const cursorBox = cursor.getBoundingClientRect();
    const cursorCenter = (cursorBox.top + cursorBox.bottom) / 2;
    if (cursorCenter >= raw.top && cursorCenter <= raw.bottom) {
      top = Math.min(top, cursorBox.top);
      bottom = Math.max(bottom, cursorBox.bottom);
    }
  }

  top -= 2;
  bottom += 2;
  return { top, bottom, height: bottom - top };
}

type MeasureList =
  import("opensheetmusicdisplay").OpenSheetMusicDisplay["GraphicSheet"]["MeasureList"];
type MusicSystem = NonNullable<MeasureList[number][number]>["ParentMusicSystem"];

function uniqueSystems(measureList: MeasureList) {
  const systems: MusicSystem[] = [];
  for (const row of measureList) {
    const system = row?.find((measure) => measure)?.ParentMusicSystem;
    if (system && systems[systems.length - 1] !== system) {
      systems.push(system);
    }
  }
  return systems;
}

function rawSystemBox(
  measureList: MeasureList,
  system: MusicSystem,
): { top: number; bottom: number } | null {
  let top = Number.POSITIVE_INFINITY;
  let bottom = Number.NEGATIVE_INFINITY;
  for (let index = 0; index < measureList.length; index += 1) {
    const row = measureList[index];
    if (!row?.some((measure) => measure?.ParentMusicSystem === system)) {
      continue;
    }
    for (let staffIndex = 0; staffIndex < row.length; staffIndex += 1) {
      const measure = row[staffIndex];
      const element =
        measure?.getSVGGElement() ??
        document.getElementById(
          `osmd-m${index}-${measure?.ParentStaff?.idInMusicSheet ?? staffIndex}`,
        );
      if (!element) {
        continue;
      }
      const box = element.getBoundingClientRect();
      if (box.height <= 0 && box.width <= 0) {
        continue;
      }
      top = Math.min(top, box.top);
      bottom = Math.max(bottom, box.bottom);
    }
  }

  if (!Number.isFinite(top) || !Number.isFinite(bottom) || bottom <= top) {
    return null;
  }

  return { top, bottom };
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
