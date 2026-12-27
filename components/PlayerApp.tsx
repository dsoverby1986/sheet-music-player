"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
} from "react";
import MidiRoll from "@/components/MidiRoll";
import PianoKeyboard from "@/components/PianoKeyboard";
import PianoPedals from "@/components/PianoPedals";
import ScoreView from "@/components/ScoreView";
import { PianoAudioPlayer } from "@/lib/audioPlayer";
import { loadMidiFile } from "@/lib/loadMidi";
import { pdfToMusicXml } from "@/lib/pdfToMusicXml";
import {
  darkenHex,
  getDefaultSettings,
  getSettings,
  HIGHLIGHT_PRESETS,
  hydrateSettings,
  PEDAL_SETUP_OPTIONS,
  pedalsForSetup,
  staffHighlightColor,
  subscribeSettings,
  updateSettings,
} from "@/lib/settings";
import {
  activePedalLabels,
  emptyPedalAmounts,
  formatLoopTime,
  formatTime,
  meterAt,
  nearestSoundingTime,
  notesSoundingAt,
  parseTime,
  pedalsAt,
  restrikesNear,
  soundingKeysAt,
  stepEventTime,
  tempoAt,
  type LoadedScore,
} from "@/lib/types";

const RESTRIKE_FLASH_MS = 100;

const MUSICXML_EXTENSIONS = [".musicxml", ".xml", ".mxl"];
const MIDI_EXTENSIONS = [".mid", ".midi"];
const PDF_EXTENSIONS = [".pdf"];
const FILE_ACCEPT =
  ".musicxml,.xml,.mxl,.mid,.midi,.pdf,application/vnd.recordare.musicxml,audio/midi,application/pdf";
const COMPACT_QUERY = "(max-width: 700px), (max-height: 500px)";
const PORTRAIT_OK_KEY = "sheet-music-player.portraitOk";
const portraitOkListeners = new Set<() => void>();
let portraitOkMemory = false;

function extensionOf(name: string): string {
  const index = name.lastIndexOf(".");
  return index >= 0 ? name.slice(index).toLowerCase() : "";
}

function subscribePortraitOk(onStoreChange: () => void) {
  portraitOkListeners.add(onStoreChange);
  return () => {
    portraitOkListeners.delete(onStoreChange);
  };
}

function getPortraitOk() {
  if (portraitOkMemory) {
    return true;
  }
  try {
    return sessionStorage.getItem(PORTRAIT_OK_KEY) === "1";
  } catch {
    return false;
  }
}

function allowPortraitUse() {
  portraitOkMemory = true;
  try {
    sessionStorage.setItem(PORTRAIT_OK_KEY, "1");
  } catch {
    // The in-memory choice is enough for this visit.
  }
  for (const listener of portraitOkListeners) {
    listener();
  }
}

export default function PlayerApp() {
  const [score, setScore] = useState<LoadedScore | null>(null);
  const [pendingXml, setPendingXml] = useState<{
    musicXml: string | Blob;
    fileName: string;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [speed, setSpeed] = useState(1);
  const [keyboardOpen, setKeyboardOpen] = useState(true);
  const [menuOpen, setMenuOpen] = useState(true);
  const [status, setStatus] = useState(
    "Load a MusicXML, MIDI, or PDF file to begin.",
  );
  const [converting, setConverting] = useState(false);
  const [convertedFromPdf, setConvertedFromPdf] = useState(false);
  const [includeVocal, setIncludeVocal] = useState(false);
  const [struckMidi, setStruckMidi] = useState<number[]>([]);
  const settings = useSyncExternalStore(
    subscribeSettings,
    getSettings,
    getDefaultSettings,
  );
  const [loopEnabled, setLoopEnabled] = useState(false);
  const [loopStart, setLoopStart] = useState<number | null>(null);
  const [loopEnd, setLoopEnd] = useState<number | null>(null);
  const [countingIn, setCountingIn] = useState(false);
  const [practiceOpen, setPracticeOpen] = useState(false);
  const compact = useSyncExternalStore(
    (onStoreChange) => {
      const media = window.matchMedia(COMPACT_QUERY);
      const onChange = () => {
        if (!media.matches) {
          setPracticeOpen(false);
        }
        onStoreChange();
      };
      media.addEventListener("change", onChange);
      return () => media.removeEventListener("change", onChange);
    },
    () => window.matchMedia(COMPACT_QUERY).matches,
    () => false,
  );
  const portraitOk = useSyncExternalStore(
    subscribePortraitOk,
    getPortraitOk,
    () => false,
  );
  const practiceSheetOpen = compact && practiceOpen;

  const playerRef = useRef(new PianoAudioPlayer());
  const playingRef = useRef(false);
  const timeRef = useRef(0);
  const speedRef = useRef(1);
  const scoreRef = useRef<LoadedScore | null>(null);
  const startedAtRef = useRef(0);
  const startedFromRef = useRef(0);
  const frameRef = useRef<number | null>(null);
  const tickRef = useRef<() => void>(() => {});
  const heldKeysRef = useRef(new Set<number>());
  const lastHighlightTimeRef = useRef(0);
  const restrikeTimersRef = useRef(new Map<number, number>());
  const [restruckMidi, setRestruckMidi] = useState<number[]>([]);
  const includeVocalRef = useRef(false);
  const heldStruckRef = useRef<number[]>([]);
  const loopEnabledRef = useRef(false);
  const loopStartRef = useRef<number | null>(null);
  const loopEndRef = useRef<number | null>(null);
  const countInRef = useRef(false);
  const playGenerationRef = useRef(0);
  const playFromRef = useRef<
    (fromTime: number, options?: { skipCountIn?: boolean }) => Promise<void>
  >(async () => {});
  const convertingRef = useRef(false);

  useEffect(() => {
    playingRef.current = playing;
  }, [playing]);

  useEffect(() => {
    speedRef.current = speed;
  }, [speed]);

  useEffect(() => {
    scoreRef.current = score;
  }, [score]);

  useEffect(() => {
    includeVocalRef.current = includeVocal;
  }, [includeVocal]);

  useEffect(() => {
    loopEnabledRef.current = loopEnabled;
  }, [loopEnabled]);

  useEffect(() => {
    loopStartRef.current = loopStart;
  }, [loopStart]);

  useEffect(() => {
    loopEndRef.current = loopEnd;
  }, [loopEnd]);

  useEffect(() => {
    countInRef.current = settings.countIn;
  }, [settings.countIn]);

  useEffect(() => {
    playerRef.current.setVolume(settings.volume);
  }, [settings.volume]);

  const activeMidi = useMemo(
    () => (score ? notesSoundingAt(score.notes, currentTime) : []),
    [score, currentTime],
  );

  const highlightedKeys = useMemo(() => {
    if (!score) {
      return [];
    }
    return soundingKeysAt(score.notes, currentTime).filter(
      (key) => !restruckMidi.includes(key.midi),
    );
  }, [score, currentTime, restruckMidi]);

  const visiblePedals = useMemo(
    () => pedalsForSetup(settings.pedalSetup),
    [settings.pedalSetup],
  );

  const pedalAmounts = useMemo(
    () => (score ? pedalsAt(score.pedals, currentTime) : emptyPedalAmounts()),
    [score, currentTime],
  );

  const activePedals = useMemo(
    () => activePedalLabels(pedalAmounts, visiblePedals),
    [pedalAmounts, visiblePedals],
  );

  const clearRestrikeTimers = useCallback(() => {
    for (const timer of restrikeTimersRef.current.values()) {
      window.clearTimeout(timer);
    }
    restrikeTimersRef.current.clear();
  }, []);

  const triggerRestrikes = useCallback((fromTime: number, toTime: number) => {
    const scoreNow = scoreRef.current;
    if (!scoreNow) {
      return;
    }

    const restruck = restrikesNear(scoreNow.notes, fromTime, toTime);
    if (restruck.length === 0) {
      return;
    }

    setRestruckMidi((current) => [...new Set([...current, ...restruck])]);
    for (const midi of restruck) {
      const previous = restrikeTimersRef.current.get(midi);
      if (previous !== undefined) {
        window.clearTimeout(previous);
      }
      const timer = window.setTimeout(() => {
        restrikeTimersRef.current.delete(midi);
        setRestruckMidi((current) => current.filter((item) => item !== midi));
      }, RESTRIKE_FLASH_MS);
      restrikeTimersRef.current.set(midi, timer);
    }
  }, []);

  const commitTime = useCallback(
    (nextTime: number) => {
      const fromTime = lastHighlightTimeRef.current;
      lastHighlightTimeRef.current = nextTime;
      timeRef.current = nextTime;
      setCurrentTime(nextTime);
      triggerRestrikes(fromTime, nextTime);
    },
    [triggerRestrikes],
  );

  useEffect(() => {
    return () => {
      clearRestrikeTimers();
    };
  }, [clearRestrikeTimers]);

  const stopClock = useCallback(() => {
    if (frameRef.current !== null) {
      cancelAnimationFrame(frameRef.current);
      frameRef.current = null;
    }
  }, []);

  const pause = useCallback(() => {
    playGenerationRef.current += 1;
    playingRef.current = false;
    setPlaying(false);
    setCountingIn(false);
    playerRef.current.stopAll();
    stopClock();
    setCurrentTime(timeRef.current);
  }, [stopClock]);

  useEffect(() => {
    tickRef.current = () => {
      const scoreNow = scoreRef.current;
      if (!playingRef.current || !scoreNow) {
        return;
      }

      const elapsed =
        ((performance.now() - startedAtRef.current) / 1000) * speedRef.current;
      const loopEndNow = loopEndRef.current;
      const looping =
        loopEnabledRef.current &&
        loopEndNow !== null &&
        (loopStartRef.current ?? 0) < loopEndNow;
      const playbackEnd = looping ? loopEndNow : scoreNow.duration;
      const nextTime = Math.min(startedFromRef.current + elapsed, playbackEnd);
      commitTime(nextTime);

      if (nextTime >= playbackEnd) {
        if (looping) {
          void playFromRef.current(loopStartRef.current ?? 0, {
            skipCountIn: true,
          });
          return;
        }
        pause();
        return;
      }

      frameRef.current = requestAnimationFrame(() => tickRef.current());
    };
  }, [commitTime, pause]);

  const playFrom = useCallback(
    async (fromTime: number, options?: { skipCountIn?: boolean }) => {
      const scoreNow = scoreRef.current;
      if (!scoreNow) {
        return;
      }

      const generation = playGenerationRef.current + 1;
      playGenerationRef.current = generation;
      const loopEndNow = loopEndRef.current;
      const looping =
        loopEnabledRef.current &&
        loopEndNow !== null &&
        (loopStartRef.current ?? 0) < loopEndNow;
      let startAt = fromTime;
      if (looping && startAt >= loopEndNow) {
        startAt = loopStartRef.current ?? 0;
      }

      playingRef.current = true;
      setPlaying(true);
      commitTime(startAt);
      stopClock();

      if (!options?.skipCountIn && countInRef.current) {
        setCountingIn(true);
        const meter = meterAt(
          scoreNow.meters,
          startAt,
          tempoAt(scoreNow.tempoMap, startAt),
        );
        try {
          const finished = await playerRef.current.countIn(
            meter.beats,
            meter.beatSeconds,
            speedRef.current,
          );
          if (!finished || playGenerationRef.current !== generation) {
            setCountingIn(false);
            return;
          }
        } catch {
          setCountingIn(false);
          setError("Could not play the count-in.");
          playingRef.current = false;
          setPlaying(false);
          return;
        }
        setCountingIn(false);
      }

      if (playGenerationRef.current !== generation) {
        return;
      }

      try {
        await playerRef.current.schedule(
          scoreNow.notes,
          startAt,
          speedRef.current,
          includeVocalRef.current ? (scoreNow.vocalNotes ?? []) : [],
          looping ? loopEndNow : undefined,
        );
      } catch {
        setError("Could not load the piano samples.");
        playingRef.current = false;
        setPlaying(false);
        return;
      }

      if (playGenerationRef.current !== generation) {
        return;
      }

      startedAtRef.current = performance.now();
      startedFromRef.current = startAt;
      playingRef.current = true;
      setPlaying(true);
      commitTime(startAt);
      stopClock();
      frameRef.current = requestAnimationFrame(() => tickRef.current());
    },
    [commitTime, stopClock],
  );

  useEffect(() => {
    playFromRef.current = playFrom;
  }, [playFrom]);

  const rescheduleIfPlaying = useCallback(() => {
    if (playingRef.current && scoreRef.current) {
      void playFrom(timeRef.current, { skipCountIn: true });
    }
  }, [playFrom]);

  const onKeyboardKeyDown = useCallback(
    (midi: number) => {
      heldKeysRef.current.add(midi);
      heldStruckRef.current = [...heldKeysRef.current].sort((a, b) => a - b);
      setStruckMidi(heldStruckRef.current);
      if (playingRef.current) {
        pause();
      }
      void playerRef.current
        .playLive(midi)
        .then(() => {
          if (!heldKeysRef.current.has(midi)) {
            playerRef.current.stopLive(midi);
          }
        })
        .catch(() => {
          setError("Could not load the piano samples.");
        });
    },
    [pause],
  );

  const onKeyboardKeyUp = useCallback((midi: number) => {
    heldKeysRef.current.delete(midi);
    heldStruckRef.current = [...heldKeysRef.current].sort((a, b) => a - b);
    if (heldStruckRef.current.length > 0) {
      setStruckMidi(heldStruckRef.current);
    }
    playerRef.current.stopLive(midi);
  }, []);

  const seek = useCallback(
    (time: number, shouldPause = true) => {
      const scoreNow = scoreRef.current;
      if (!scoreNow) {
        return;
      }
      const clamped = Math.min(Math.max(time, 0), scoreNow.duration);
      commitTime(clamped);
      if (shouldPause || !playingRef.current) {
        pause();
        commitTime(clamped);
        return;
      }
      void playFrom(clamped, { skipCountIn: true });
    },
    [commitTime, pause, playFrom],
  );

  const loadFile = useCallback(
    async (file: File) => {
      if (convertingRef.current) {
        return;
      }
      setError(null);
      setConvertedFromPdf(false);
      pause();
      clearRestrikeTimers();
      setRestruckMidi([]);
      lastHighlightTimeRef.current = 0;
      commitTime(0);
      setScore(null);
      setIncludeVocal(false);
      setStruckMidi([]);
      heldStruckRef.current = [];
      loopEnabledRef.current = false;
      loopStartRef.current = null;
      loopEndRef.current = null;
      setLoopEnabled(false);
      setLoopStart(null);
      setLoopEnd(null);

      const extension = extensionOf(file.name);
      try {
        if (MIDI_EXTENSIONS.includes(extension)) {
          const loaded = await loadMidiFile(file);
          setPendingXml(null);
          setScore(loaded);
          setStatus(`${loaded.title} · MIDI · ${loaded.notes.length} notes`);
          setMenuOpen(false);
          return;
        }

        if (MUSICXML_EXTENSIONS.includes(extension)) {
          const musicXml = extension === ".mxl" ? file : await file.text();
          setPendingXml({ musicXml, fileName: file.name });
          setStatus(`Rendering ${file.name}…`);
          setMenuOpen(false);
          return;
        }

        if (PDF_EXTENSIONS.includes(extension) || file.type === "application/pdf") {
          convertingRef.current = true;
          setConverting(true);
          setMenuOpen(true);
          setStatus(`Converting ${file.name}…`);
          const musicXml = await pdfToMusicXml(file, (progress) => {
            setStatus(progress.message);
          });
          const xmlName = file.name.replace(/\.pdf$/i, ".musicxml");
          setConvertedFromPdf(true);
          setPendingXml({ musicXml, fileName: xmlName });
          setStatus(`Rendering ${xmlName}…`);
          setMenuOpen(false);
          return;
        }

        throw new Error("Use a .musicxml, .xml, .mxl, .mid, .midi, or .pdf file.");
      } catch (loadError) {
        const message =
          loadError instanceof Error
            ? loadError.message
            : "Could not load that file.";
        setError(message);
        setStatus("Load a MusicXML, MIDI, or PDF file to begin.");
      } finally {
        convertingRef.current = false;
        setConverting(false);
      }
    },
    [clearRestrikeTimers, commitTime, pause],
  );

  const loadSample = useCallback(
    async (path: string, fileName: string) => {
      const response = await fetch(path);
      const blob = await response.blob();
      await loadFile(new File([blob], fileName));
    },
    [loadFile],
  );

  useEffect(() => {
    const player = playerRef.current;
    void player.preload().catch(() => {
      setError("Could not load the piano samples.");
    });
    return () => {
      stopClock();
      player.stopAll();
    };
  }, [stopClock]);

  useEffect(() => {
    hydrateSettings();
  }, []);

  useEffect(() => {
    if (playingRef.current && scoreRef.current) {
      void playFrom(timeRef.current, { skipCountIn: true });
    }
  }, [speed, playFrom]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") {
        return;
      }
      const target = event.target;
      if (
        target instanceof HTMLElement &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }
      const scoreNow = scoreRef.current;
      if (!scoreNow) {
        return;
      }

      event.preventDefault();
      const nextTime = stepEventTime(
        scoreNow.notes,
        timeRef.current,
        event.key === "ArrowRight" ? 1 : -1,
      );
      seek(nextTime, true);
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [seek]);

  useEffect(() => {
    if (!menuOpen && !practiceSheetOpen) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setMenuOpen(false);
        setPracticeOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [menuOpen, practiceSheetOpen]);

  const onScoreReady = useCallback((loaded: LoadedScore) => {
    setScore(loaded);
    setIncludeVocal(false);
    setStatus(
      convertedFromPdf
        ? `${scoreStatus(loaded, false)} · converted from PDF, check for mistakes`
        : scoreStatus(loaded, false),
    );
    setMenuOpen(false);
  }, [convertedFromPdf]);

  const onScoreError = useCallback((message: string) => {
    setError(message);
    setPendingXml(null);
    setConvertedFromPdf(false);
    setStatus("Load a MusicXML or MIDI file to begin.");
  }, []);

  const showStaffBarColors = Boolean(
    !settings.sameStaffHighlight && score?.staves && score.staves.length > 0,
  );

  const stepBy = (direction: 1 | -1) => {
    const scoreNow = scoreRef.current;
    if (!scoreNow) {
      return;
    }
    seek(stepEventTime(scoreNow.notes, timeRef.current, direction), true);
  };

  const togglePlayback = () => {
    if (playing) {
      pause();
    } else {
      void playFrom(
        timeRef.current >= (score?.duration ?? 0) ? 0 : timeRef.current,
      );
    }
  };

  const markLoopStart = () => {
    const start = timeRef.current;
    loopStartRef.current = start;
    setLoopStart(start);
    if (loopEnd !== null && start >= loopEnd) {
      loopEndRef.current = null;
      setLoopEnd(null);
    }
    rescheduleIfPlaying();
  };

  const markLoopEnd = () => {
    const end = timeRef.current;
    loopEndRef.current = end;
    setLoopEnd(end);
    if (loopStart !== null && end <= loopStart) {
      loopStartRef.current = null;
      setLoopStart(null);
    }
    loopEnabledRef.current = true;
    setLoopEnabled(true);
    rescheduleIfPlaying();
  };

  const clearLoop = () => {
    loopEnabledRef.current = false;
    loopStartRef.current = null;
    loopEndRef.current = null;
    setLoopEnabled(false);
    setLoopStart(null);
    setLoopEnd(null);
    rescheduleIfPlaying();
  };

  const clampLoopTime = (time: number) => {
    const duration = scoreRef.current?.duration ?? 0;
    return Math.min(Math.max(time, 0), duration);
  };

  const setLoopStartTime = (time: number) => {
    const start = clampLoopTime(time);
    const end = loopEndRef.current;
    if (end !== null && start >= end) {
      return false;
    }
    loopStartRef.current = start;
    setLoopStart(start);
    if (end !== null) {
      loopEnabledRef.current = true;
      setLoopEnabled(true);
    }
    rescheduleIfPlaying();
    return true;
  };

  const setLoopEndTime = (time: number) => {
    const end = clampLoopTime(time);
    const start = loopStartRef.current;
    if (start !== null && end <= start) {
      return false;
    }
    loopEndRef.current = end;
    setLoopEnd(end);
    if (start !== null) {
      loopEnabledRef.current = true;
      setLoopEnabled(true);
    }
    rescheduleIfPlaying();
    return true;
  };

  const setVocalEnabled = (checked: boolean) => {
    setIncludeVocal(checked);
    includeVocalRef.current = checked;
    if (score) {
      setStatus(scoreStatus(score, checked));
    }
    if (playingRef.current) {
      void playFrom(timeRef.current, { skipCountIn: true });
    }
  };

  const allowPortrait = () => {
    allowPortraitUse();
  };

  const practiceControlProps = {
    score,
    speed,
    volume: settings.volume,
    countIn: settings.countIn,
    includeVocal,
    loopEnabled,
    loopStart,
    loopEnd,
    keyboardOpen,
    onSpeedChange: setSpeed,
    onVolumeChange: (volume: number) => updateSettings({ volume }),
    onCountInChange: (countIn: boolean) => updateSettings({ countIn }),
    onVocalChange: setVocalEnabled,
    onReset: () => seek(0, true),
    onLoopStart: markLoopStart,
    onLoopEnd: markLoopEnd,
    onLoopStartTimeChange: setLoopStartTime,
    onLoopEndTimeChange: setLoopEndTime,
    onLoopEnabledChange: (enabled: boolean) => {
      loopEnabledRef.current = enabled;
      setLoopEnabled(enabled);
      rescheduleIfPlaying();
    },
    onClearLoop: clearLoop,
    onKeyboardOpenChange: setKeyboardOpen,
  };

  return (
    <div
      className={`app${compact ? " compact" : ""}${portraitOk ? " portrait-ok" : ""}`}
      style={
        {
          "--highlight": settings.rightHandColor,
          "--highlight-deep": darkenHex(settings.rightHandColor),
        } as CSSProperties
      }
    >
      <div className="rotate-prompt" role="dialog" aria-labelledby="rotate-title">
        <div className="rotate-card">
          <p className="eyebrow">Best on a phone</p>
          <h2 id="rotate-title">Turn your phone sideways</h2>
          <p>
            Landscape gives the sheet music and piano keyboard enough width to
            practice from. You can continue in portrait if you prefer.
          </p>
          <button type="button" className="primary" onClick={allowPortrait}>
            Continue in portrait
          </button>
        </div>
      </div>
      <header className="toolbar">
        <button
          type="button"
          className="menu-toggle"
          aria-expanded={menuOpen}
          aria-controls="app-menu"
          onClick={() => setMenuOpen((open) => !open)}
        >
          Menu
        </button>
        <h1>Sheet Music Player</h1>
        <p className="toolbar-status">{status}</p>
        <label className="file-button">
          Open file
          <input
            type="file"
            accept={FILE_ACCEPT}
            disabled={converting}
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) {
                void loadFile(file);
              }
              event.target.value = "";
            }}
          />
        </label>
      </header>

      {menuOpen ? (
        <button
          type="button"
          className="menu-backdrop"
          aria-label="Close menu"
          onClick={() => setMenuOpen(false)}
        />
      ) : null}

      <aside
        id="app-menu"
        className={`side-menu${menuOpen ? " open" : ""}`}
        aria-hidden={!menuOpen}
        inert={!menuOpen}
      >
        <div className="side-menu-header">
          <div>
            <p className="eyebrow">Practice player</p>
            <h2>Load a score</h2>
          </div>
          <button type="button" onClick={() => setMenuOpen(false)}>
            Close
          </button>
        </div>
        <p className="lede">
          MusicXML is the most accurate way to load a score. MIDI plays from a
          piano roll. A PDF is converted in this browser and can miss notes,
          rhythms, or lyrics. Pause or tap the score to inspect the keys that
          are down, then step with the previous and next buttons or the arrow
          keys. On a phone, landscape gives the score and keyboard the most
          room.
        </p>
        <label className="file-button">
          Open file
          <input
            type="file"
            accept={FILE_ACCEPT}
            disabled={converting}
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) {
                void loadFile(file);
              }
              event.target.value = "";
            }}
          />
        </label>
        <div className="sample-row">
          <button
            type="button"
            onClick={() =>
              void loadSample(
                "/samples/ode-to-joy.musicxml",
                "ode-to-joy.musicxml",
              )
            }
          >
            Try MusicXML sample
          </button>
          <button
            type="button"
            onClick={() =>
              void loadSample("/samples/c-major-scale.mid", "c-major-scale.mid")
            }
          >
            Try MIDI sample
          </button>
        </div>
        <p className="status">{status}</p>
        {converting ? (
          <p className="hint">
            PDF conversion runs in this browser and can produce an inaccurate
            score. Engraved notation PDFs load about 35 MB of conversion tools.
            Scanned pages then download about 190 MB of recognition models.
            Later files reuse those downloads.
          </p>
        ) : null}
        {error ? <p className="error">{error}</p> : null}
        <section className="file-help" aria-labelledby="file-help-heading">
          <h2 id="file-help-heading">About PDF files</h2>
          <p>
            A PDF, scan, or photo of sheet music is rebuilt as MusicXML, and
            that conversion can be wrong. Check the result against the original
            page. MusicXML is the reliable choice when you can get it.
          </p>
          <h3>Where to find MusicXML and MIDI</h3>
          <ul className="source-list">
            <li>
              <a
                href="https://musescore.com"
                target="_blank"
                rel="noreferrer"
              >
                MuseScore.com
              </a>
              : MusicXML and MIDI. Public-domain scores can be downloaded with
              a free account.
            </li>
            <li>
              <a
                href="https://fourscoreandmore.org/openscore/"
                target="_blank"
                rel="noreferrer"
              >
                OpenScore
              </a>
              : public-domain MusicXML for songs and string quartets, with no
              account required.
            </li>
            <li>
              <a href="https://hymnary.org" target="_blank" rel="noreferrer">
                Hymnary.org
              </a>
              : hymn tunes with MusicXML and MIDI.
            </li>
            <li>
              <a
                href="https://www.mutopiaproject.org"
                target="_blank"
                rel="noreferrer"
              >
                Mutopia Project
              </a>
              : public-domain MIDI files.
            </li>
            <li>
              <a href="http://piano-midi.de" target="_blank" rel="noreferrer">
                Classical Piano MIDI Page
              </a>
              : classical piano MIDI.
            </li>
            <li>
              <a href="https://imslp.org" target="_blank" rel="noreferrer">
                IMSLP
              </a>
              : public-domain scores. Most files are PDFs; some works also
              include MusicXML or MIDI.
            </li>
          </ul>
          <p>
            MuseScore, Finale, Sibelius, Dorico, and similar editors can export
            MusicXML or MIDI from a score you already have.
          </p>
        </section>
        <section className="settings" aria-labelledby="settings-heading">
          <h2 id="settings-heading">Settings</h2>
          <div className="setting-group">
            <h3>Keyboard</h3>
            <ColorSetting
              id="right-hand-color"
              label={settings.sameHandColor ? "Key highlight" : "Right hand"}
              value={settings.rightHandColor}
              onChange={(color) => updateSettings({ rightHandColor: color })}
            />
            {settings.sameHandColor ? null : (
              <ColorSetting
                id="left-hand-color"
                label="Left hand"
                value={settings.leftHandColor}
                onChange={(color) => updateSettings({ leftHandColor: color })}
              />
            )}
            <label className="setting-check">
              <input
                type="checkbox"
                checked={settings.sameHandColor}
                onChange={(event) =>
                  updateSettings({ sameHandColor: event.target.checked })
                }
              />
              Use the same color for both hands
            </label>
            <label className="setting-check">
              <input
                type="checkbox"
                checked={settings.showNoteNames}
                onChange={(event) =>
                  updateSettings({ showNoteNames: event.target.checked })
                }
              />
              Show note names on played keys
            </label>
          </div>
          <div className="setting-group">
            <h3>Pedals</h3>
            <div className="setting">
              <label className="setting-label" htmlFor="pedal-setup">
                Pedal setup
              </label>
              <select
                id="pedal-setup"
                className="setting-select"
                value={settings.pedalSetup}
                onChange={(event) =>
                  updateSettings({
                    pedalSetup: event.target.value as typeof settings.pedalSetup,
                  })
                }
              >
                {PEDAL_SETUP_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </div>
            <p className="hint">
              Choose the pedals on the piano you practice with. During playback,
              the matching pedals under the keyboard show when they should be
              down.
            </p>
          </div>
          <div className="setting-group">
            <h3>Score</h3>
            {showStaffBarColors ? null : (
              <ColorSetting
                id="cursor-color"
                label="Playback marker"
                value={settings.cursorColor}
                onChange={(color) => updateSettings({ cursorColor: color })}
              />
            )}
            <label className="setting-check">
              <input
                type="checkbox"
                checked={!settings.sameStaffHighlight}
                onChange={(event) =>
                  updateSettings({ sameStaffHighlight: !event.target.checked })
                }
              />
              Use a different playback bar color for each stave
            </label>
            {settings.sameStaffHighlight ? null : showStaffBarColors ? (
              score?.staves?.map((staff) => (
                <ColorSetting
                  key={staff.index}
                  id={`staff-highlight-${staff.index}`}
                  label={staff.label}
                  value={staffHighlightColor(
                    settings.staffHighlightColors,
                    staff.index,
                  )}
                  onChange={(color) => {
                    const next = [...settings.staffHighlightColors];
                    while (next.length <= staff.index) {
                      next.push(staffHighlightColor(next, next.length));
                    }
                    next[staff.index] = color;
                    updateSettings({ staffHighlightColors: next });
                  }}
                />
              ))
            ) : (
              <p className="hint">
                Load a MusicXML score to set a playback bar color for each
                stave.
              </p>
            )}
          </div>
        </section>
        <p className="credits">
          Engraved PDFs are converted with{" "}
          <a href="https://github.com/jhenin/ungrave">ungrave</a> (GPL-3.0).
          Scanned pages use <a href="https://github.com/liebharc/homr">homr</a>{" "}
          through <a href="https://github.com/jymen/homr-web">homr-web</a>,
          licensed under AGPL-3.0. The recognition weights are CC BY-SA 4.0.
          Chord and title reading uses RapidOCR models under Apache 2.0.
        </p>
      </aside>

      <section className="transport">
        <button
          type="button"
          className="primary play-toggle"
          disabled={!score}
          onClick={togglePlayback}
        >
          {playing ? "Pause" : "Play"}
        </button>
        <button
          type="button"
          className="reset-button"
          disabled={!score}
          onClick={() => seek(0, true)}
        >
          Reset
        </button>
        <div className="step-buttons">
          <button
            type="button"
            disabled={!score}
            aria-label="Previous note"
            onClick={() => stepBy(-1)}
          >
            Prev
          </button>
          <button
            type="button"
            disabled={!score}
            aria-label="Next note"
            onClick={() => stepBy(1)}
          >
            Next
          </button>
        </div>
        <div className="time-readout">
          {countingIn ? "Count-in · " : ""}
          {formatTime(currentTime)} / {formatTime(score?.duration ?? 0)}
        </div>
        <label className="speed desktop-speed">
          Speed {speed.toFixed(2)}×
          <input
            type="range"
            min={0.25}
            max={2}
            step={0.05}
            value={speed}
            onChange={(event) => setSpeed(Number(event.target.value))}
          />
        </label>
        {score?.vocalNotes && score.vocalNotes.length > 0 ? (
          <label className="vocal-toggle desktop-vocal">
            <input
              type="checkbox"
              checked={includeVocal}
              onChange={(event) => setVocalEnabled(event.target.checked)}
            />
            Vocal melody
          </label>
        ) : null}
        <button
          type="button"
          className="practice-toggle"
          aria-expanded={practiceSheetOpen}
          aria-controls="practice-sheet"
          onClick={() => setPracticeOpen(true)}
        >
          More
        </button>
        <div className="practice-row desktop-practice">
          <PracticeControls {...practiceControlProps} variant="desktop" />
        </div>
        <input
          className="scrubber"
          type="range"
          min={0}
          max={score?.duration ?? 0}
          step={0.01}
          value={currentTime}
          disabled={!score}
          aria-label="Playback position"
          onChange={(event) => seek(Number(event.target.value), true)}
        />
      </section>

      {convertedFromPdf && (score || pendingXml) ? (
        <p className="convert-warning">
          <span>
            This score was converted from a PDF and may contain mistakes.
            MusicXML is more accurate.
          </span>
          <button type="button" onClick={() => setConvertedFromPdf(false)}>
            Dismiss
          </button>
        </p>
      ) : null}

      <section
        className="stage"
        onDragOver={(event) => event.preventDefault()}
        onDrop={(event) => {
          event.preventDefault();
          const file = event.dataTransfer.files[0];
          if (file) {
            void loadFile(file);
          }
        }}
      >
        {pendingXml ? (
          <ScoreView
            musicXml={pendingXml.musicXml}
            fileName={pendingXml.fileName}
            currentTime={currentTime}
            cursorColor={settings.cursorColor}
            sameStaffHighlight={settings.sameStaffHighlight}
            staffHighlightColors={settings.staffHighlightColors}
            onReady={onScoreReady}
            onError={onScoreError}
            onSeek={(time) =>
              seek(score ? nearestSoundingTime(score.notes, time) : time, true)
            }
          />
        ) : null}

        {score?.kind === "midi" ? (
          <MidiRoll
            notes={score.notes}
            duration={score.duration}
            currentTime={currentTime}
            rightHandColor={settings.rightHandColor}
            leftHandColor={settings.leftHandColor}
            sameHandColor={settings.sameHandColor}
            cursorColor={settings.cursorColor}
            onSeek={(time) =>
              seek(nearestSoundingTime(score.notes, time), true)
            }
          />
        ) : null}

        {!pendingXml && !score ? (
          <div className="empty-score">
            <span className="empty-score-desktop">
              Open the menu to load MusicXML, MIDI, or a PDF of printed sheet
              music, or drop a score here. MusicXML is the most accurate
              source.
            </span>
            <span className="empty-score-compact">
              Open the menu to load a score, or try a sample.
            </span>
          </div>
        ) : null}
      </section>

      {practiceSheetOpen ? (
        <button
          type="button"
          className="practice-backdrop"
          aria-label="Close practice controls"
          onClick={() => setPracticeOpen(false)}
        />
      ) : null}

      <aside
        id="practice-sheet"
        className={`practice-sheet${practiceSheetOpen ? " open" : ""}`}
        aria-hidden={!practiceSheetOpen}
        inert={!practiceSheetOpen}
      >
        <div className="practice-sheet-header">
          <h2>Practice</h2>
          <div className="practice-sheet-actions">
            <FullscreenButton />
            <button type="button" onClick={() => setPracticeOpen(false)}>
              Close
            </button>
          </div>
        </div>
        <div className="practice-sheet-body">
          <PracticeControls {...practiceControlProps} variant="sheet" />
        </div>
      </aside>

      <section className={`keys-dock${keyboardOpen ? "" : " collapsed"}`}>
        <div className="keys-header">
          <h2>Keys down</h2>
          <p>
            {activeMidi.length > 0
              ? activeMidi.map((midi) => midiLabel(midi)).join("  ")
              : "None"}
          </p>
          {visiblePedals.length > 0 ? (
            <p className="pedal-readout">
              {score
                ? activePedals.length > 0
                  ? activePedals.join("  ")
                  : score.pedals && score.pedals.length > 0
                    ? "Pedals up"
                    : "No pedal markings"
                : "Pedals"}
            </p>
          ) : null}
          <p className="struck-note" aria-live="polite">
            {struckMidi.map((midi) => midiLabel(midi)).join("  ")}
          </p>
          <button
            type="button"
            className="collapse-toggle"
            aria-expanded={keyboardOpen}
            onClick={() => setKeyboardOpen((open) => !open)}
          >
            {keyboardOpen ? "Hide keyboard" : "Show keyboard"}
          </button>
        </div>
        {keyboardOpen ? (
          <>
            <PianoKeyboard
              highlights={highlightedKeys}
              rightHandColor={settings.rightHandColor}
              leftHandColor={settings.leftHandColor}
              sameHandColor={settings.sameHandColor}
              showNoteNames={settings.showNoteNames}
              onKeyDown={onKeyboardKeyDown}
              onKeyUp={onKeyboardKeyUp}
            />
            <PianoPedals
              kinds={visiblePedals}
              amounts={pedalAmounts}
              splitMiddle={settings.pedalSetup === "two"}
            />
          </>
        ) : null}
      </section>
    </div>
  );
}

function PracticeControls({
  score,
  speed,
  volume,
  countIn,
  includeVocal,
  loopEnabled,
  loopStart,
  loopEnd,
  keyboardOpen,
  variant,
  onSpeedChange,
  onVolumeChange,
  onCountInChange,
  onVocalChange,
  onReset,
  onLoopStart,
  onLoopEnd,
  onLoopStartTimeChange,
  onLoopEndTimeChange,
  onLoopEnabledChange,
  onClearLoop,
  onKeyboardOpenChange,
}: {
  score: LoadedScore | null;
  speed: number;
  volume: number;
  countIn: boolean;
  includeVocal: boolean;
  loopEnabled: boolean;
  loopStart: number | null;
  loopEnd: number | null;
  keyboardOpen: boolean;
  variant: "desktop" | "sheet";
  onSpeedChange: (speed: number) => void;
  onVolumeChange: (volume: number) => void;
  onCountInChange: (countIn: boolean) => void;
  onVocalChange: (includeVocal: boolean) => void;
  onReset: () => void;
  onLoopStart: () => void;
  onLoopEnd: () => void;
  onLoopStartTimeChange: (time: number) => boolean;
  onLoopEndTimeChange: (time: number) => boolean;
  onLoopEnabledChange: (enabled: boolean) => void;
  onClearLoop: () => void;
  onKeyboardOpenChange: (open: boolean) => void;
}) {
  const sheet = variant === "sheet";

  return (
    <>
      {sheet ? (
        <label className="speed sheet-speed">
          Speed {speed.toFixed(2)}×
          <input
            type="range"
            min={0.25}
            max={2}
            step={0.05}
            value={speed}
            onChange={(event) => onSpeedChange(Number(event.target.value))}
          />
        </label>
      ) : null}
      <label className="speed">
        Volume {Math.round(volume * 100)}
        <input
          type="range"
          min={0}
          max={1}
          step={0.01}
          value={volume}
          onChange={(event) => onVolumeChange(Number(event.target.value))}
        />
      </label>
      <label className="vocal-toggle">
        <input
          type="checkbox"
          checked={countIn}
          onChange={(event) => onCountInChange(event.target.checked)}
        />
        Count-in
      </label>
      {sheet && score?.vocalNotes && score.vocalNotes.length > 0 ? (
        <label className="vocal-toggle sheet-vocal">
          <input
            type="checkbox"
            checked={includeVocal}
            onChange={(event) => onVocalChange(event.target.checked)}
          />
          Vocal melody
        </label>
      ) : null}
      {sheet ? (
        <button
          type="button"
          className="sheet-reset"
          disabled={!score}
          onClick={onReset}
        >
          Reset
        </button>
      ) : null}
      {sheet ? (
        <button
          type="button"
          className="sheet-keyboard-toggle"
          onClick={() => onKeyboardOpenChange(!keyboardOpen)}
        >
          {keyboardOpen ? "Hide keyboard" : "Show keyboard"}
        </button>
      ) : null}
      <button type="button" disabled={!score} onClick={onLoopStart}>
        Loop start
      </button>
      <button type="button" disabled={!score} onClick={onLoopEnd}>
        Loop end
      </button>
      <label className="vocal-toggle">
        <input
          type="checkbox"
          checked={loopEnabled}
          disabled={!score || loopStart === null || loopEnd === null}
          onChange={(event) => onLoopEnabledChange(event.target.checked)}
        />
        Loop
      </label>
      <button
        type="button"
        disabled={loopStart === null && loopEnd === null && !loopEnabled}
        onClick={onClearLoop}
      >
        Clear loop
      </button>
      {loopStart !== null || loopEnd !== null ? (
        <div className="loop-times">
          <LoopTimeField
            label="Start"
            ariaLabel="Loop start time"
            value={loopStart}
            placeholder="start"
            duration={score?.duration ?? 0}
            onCommit={onLoopStartTimeChange}
          />
          <span className="loop-times-sep" aria-hidden="true">
            –
          </span>
          <LoopTimeField
            label="End"
            ariaLabel="Loop end time"
            value={loopEnd}
            placeholder="end"
            duration={score?.duration ?? 0}
            onCommit={onLoopEndTimeChange}
          />
        </div>
      ) : null}
    </>
  );
}

function LoopTimeField({
  label,
  ariaLabel,
  value,
  placeholder,
  duration,
  onCommit,
}: {
  label: string;
  ariaLabel: string;
  value: number | null;
  placeholder: string;
  duration: number;
  onCommit: (time: number) => boolean;
}) {
  const formatted = value === null ? "" : formatLoopTime(value);
  const [draft, setDraft] = useState(formatted);
  const [focused, setFocused] = useState(false);
  const [invalid, setInvalid] = useState(false);
  const skipCommitRef = useRef(false);

  const commit = () => {
    if (skipCommitRef.current) {
      skipCommitRef.current = false;
      setDraft(formatted);
      setInvalid(false);
      return;
    }

    const trimmed = draft.trim();
    if (trimmed === formatted || (trimmed === "" && value === null)) {
      setDraft(formatted);
      setInvalid(false);
      return;
    }

    const parsed = parseTime(trimmed);
    if (parsed === null) {
      setDraft(formatted);
      setInvalid(true);
      return;
    }

    const accepted = onCommit(Math.min(Math.max(parsed, 0), duration));
    if (!accepted) {
      setInvalid(true);
      setDraft(formatted);
      return;
    }
    setInvalid(false);
  };

  return (
    <label className={`loop-time${invalid ? " invalid" : ""}`}>
      <span>{label}</span>
      <input
        type="text"
        inputMode="decimal"
        autoComplete="off"
        spellCheck={false}
        value={focused ? draft : formatted}
        placeholder={placeholder}
        aria-label={ariaLabel}
        aria-invalid={invalid}
        title="Minutes:seconds, or seconds. Fractions such as 8.25 are allowed."
        onFocus={() => {
          setFocused(true);
          setDraft(formatted);
          setInvalid(false);
        }}
        onChange={(event) => {
          setDraft(event.target.value);
          setInvalid(false);
        }}
        onBlur={() => {
          commit();
          setFocused(false);
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.currentTarget.blur();
          }
          if (event.key === "Escape") {
            skipCommitRef.current = true;
            setDraft(formatted);
            setInvalid(false);
            event.currentTarget.blur();
          }
        }}
      />
    </label>
  );
}

function ColorSetting({
  id,
  label,
  value,
  onChange,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (color: string) => void;
}) {
  return (
    <div className="setting">
      <label className="setting-label" htmlFor={id}>
        {label}
      </label>
      <div className="highlight-picker">
        <input
          id={id}
          type="color"
          value={value}
          onChange={(event) => onChange(event.target.value)}
        />
        <div className="highlight-swatches" role="group" aria-label={`${label} presets`}>
          {HIGHLIGHT_PRESETS.map((preset) => (
            <button
              key={preset.value}
              type="button"
              className="highlight-swatch"
              style={{ background: preset.value }}
              aria-label={preset.name}
              aria-pressed={value === preset.value}
              title={preset.name}
              onClick={() => onChange(preset.value)}
            />
          ))}
        </div>
      </div>
    </div>
  );
}

function scoreStatus(score: LoadedScore, includeVocal: boolean): string {
  const parts = [...(score.playbackParts ?? [])];
  if (includeVocal && score.vocalParts && score.vocalParts.length > 0) {
    parts.push(...score.vocalParts);
  }
  const partLabel = parts.length > 0 ? ` · playing ${parts.join(", ")}` : "";
  const noteCount =
    score.notes.length +
    (includeVocal && score.vocalNotes ? score.vocalNotes.length : 0);
  return `${score.title} · MusicXML · ${noteCount} notes${partLabel}`;
}

function subscribeFullscreen(onStoreChange: () => void) {
  document.addEventListener("fullscreenchange", onStoreChange);
  return () => document.removeEventListener("fullscreenchange", onStoreChange);
}

function getFullscreen() {
  return Boolean(document.fullscreenElement);
}

function getFullscreenEnabled() {
  return document.fullscreenEnabled;
}

function FullscreenButton() {
  const fullscreen = useSyncExternalStore(
    subscribeFullscreen,
    getFullscreen,
    () => false,
  );
  const enabled = useSyncExternalStore(
    subscribeFullscreen,
    getFullscreenEnabled,
    () => false,
  );

  if (!enabled) {
    return null;
  }

  return (
    <button
      type="button"
      onClick={() => {
        if (document.fullscreenElement) {
          void document.exitFullscreen().catch(() => {});
          return;
        }
        void document.documentElement.requestFullscreen().catch(() => {});
      }}
    >
      {fullscreen ? "Exit full screen" : "Full screen"}
    </button>
  );
}

function midiLabel(midi: number): string {
  const names = [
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
  const octave = Math.floor(midi / 12) - 1;
  return `${names[midi % 12]}${octave}`;
}
