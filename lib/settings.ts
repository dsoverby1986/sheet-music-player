const STORAGE_KEY = "sheet-music-player.settings";
const LEGACY_HIGHLIGHT_KEY = "sheet-music-player.highlightColor";

export const DEFAULT_RIGHT_HAND_COLOR = "#e2b657";
export const DEFAULT_LEFT_HAND_COLOR = "#6aa7d8";
export const DEFAULT_CURSOR_COLOR = "#33cc33";
export const DEFAULT_VOLUME = 0.85;
export const DEFAULT_STAFF_HIGHLIGHT_COLORS = [
  DEFAULT_RIGHT_HAND_COLOR,
  DEFAULT_LEFT_HAND_COLOR,
  "#d9899a",
  "#8fb7a3",
  "#b39ddb",
];

export type PedalSetup = "none" | "sustain" | "two" | "three";

export type PlayerSettings = {
  rightHandColor: string;
  leftHandColor: string;
  sameHandColor: boolean;
  cursorColor: string;
  sameStaffHighlight: boolean;
  staffHighlightColors: string[];
  volume: number;
  countIn: boolean;
  showNoteNames: boolean;
  pedalSetup: PedalSetup;
};

export const DEFAULT_SETTINGS: PlayerSettings = {
  rightHandColor: DEFAULT_RIGHT_HAND_COLOR,
  leftHandColor: DEFAULT_LEFT_HAND_COLOR,
  sameHandColor: false,
  cursorColor: DEFAULT_CURSOR_COLOR,
  sameStaffHighlight: true,
  staffHighlightColors: [...DEFAULT_STAFF_HIGHLIGHT_COLORS],
  volume: DEFAULT_VOLUME,
  countIn: false,
  showNoteNames: true,
  pedalSetup: "three",
};

export const PEDAL_SETUP_OPTIONS: { value: PedalSetup; label: string }[] = [
  { value: "none", label: "No pedals" },
  { value: "sustain", label: "Sustain pedal only" },
  { value: "two", label: "Soft and sustain" },
  { value: "three", label: "Soft, sostenuto, and sustain" },
];

export function pedalsForSetup(setup: PedalSetup): Array<"soft" | "sostenuto" | "sustain"> {
  if (setup === "none") {
    return [];
  }
  if (setup === "sustain") {
    return ["sustain"];
  }
  if (setup === "two") {
    return ["soft", "sustain"];
  }
  return ["soft", "sostenuto", "sustain"];
}

const PEDAL_SETUPS = new Set<PedalSetup>(
  PEDAL_SETUP_OPTIONS.map((option) => option.value),
);

export const HIGHLIGHT_PRESETS = [
  { name: "Gold", value: "#e2b657" },
  { name: "Sage", value: "#8fb7a3" },
  { name: "Sky", value: "#6aa7d8" },
  { name: "Rose", value: "#d9899a" },
  { name: "Violet", value: "#b39ddb" },
] as const;

const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;
const listeners = new Set<() => void>();
let currentSettings: PlayerSettings = { ...DEFAULT_SETTINGS };

function isHexColor(value: unknown): value is string {
  return typeof value === "string" && HEX_COLOR.test(value);
}

function clampVolume(value: unknown): number {
  if (typeof value !== "number" || Number.isNaN(value)) {
    return DEFAULT_VOLUME;
  }
  return Math.min(Math.max(value, 0), 1);
}

function parsePedalSetup(value: unknown): PedalSetup {
  return typeof value === "string" && PEDAL_SETUPS.has(value as PedalSetup)
    ? (value as PedalSetup)
    : DEFAULT_SETTINGS.pedalSetup;
}

function parseStaffColors(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [...DEFAULT_STAFF_HIGHLIGHT_COLORS];
  }
  const colors = value
    .filter(isHexColor)
    .map((color) => color.toLowerCase());
  return colors.length > 0 ? colors : [...DEFAULT_STAFF_HIGHLIGHT_COLORS];
}

export function staffHighlightColor(colors: string[], index: number): string {
  return (
    colors[index] ??
    DEFAULT_STAFF_HIGHLIGHT_COLORS[index % DEFAULT_STAFF_HIGHLIGHT_COLORS.length]
  );
}

function emit() {
  for (const listener of listeners) {
    listener();
  }
}

function persist() {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(currentSettings));
  } catch {
    // Keep the in-memory choice even if storage is unavailable.
  }
}

export function subscribeSettings(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getSettings(): PlayerSettings {
  return currentSettings;
}

export function getDefaultSettings(): PlayerSettings {
  return DEFAULT_SETTINGS;
}

export function hydrateSettings() {
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    if (stored) {
      const parsed = JSON.parse(stored) as Partial<PlayerSettings>;
      currentSettings = {
        rightHandColor: isHexColor(parsed.rightHandColor)
          ? parsed.rightHandColor.toLowerCase()
          : DEFAULT_RIGHT_HAND_COLOR,
        leftHandColor: isHexColor(parsed.leftHandColor)
          ? parsed.leftHandColor.toLowerCase()
          : DEFAULT_LEFT_HAND_COLOR,
        sameHandColor: Boolean(parsed.sameHandColor),
        cursorColor: isHexColor(parsed.cursorColor)
          ? parsed.cursorColor.toLowerCase()
          : DEFAULT_CURSOR_COLOR,
        sameStaffHighlight:
          parsed.sameStaffHighlight === undefined
            ? true
            : Boolean(parsed.sameStaffHighlight),
        staffHighlightColors: parseStaffColors(parsed.staffHighlightColors),
        volume: clampVolume(parsed.volume),
        countIn: Boolean(parsed.countIn),
        showNoteNames:
          parsed.showNoteNames === undefined
            ? true
            : Boolean(parsed.showNoteNames),
        pedalSetup: parsePedalSetup(parsed.pedalSetup),
      };
      emit();
      return;
    }

    const legacy = window.localStorage.getItem(LEGACY_HIGHLIGHT_KEY);
    if (legacy && isHexColor(legacy)) {
      currentSettings = {
        ...DEFAULT_SETTINGS,
        rightHandColor: legacy.toLowerCase(),
        sameHandColor: true,
      };
      persist();
      emit();
    }
  } catch {
    // Ignore private-mode, blocked storage, or invalid JSON.
  }
}

export function updateSettings(patch: Partial<PlayerSettings>) {
  const next: PlayerSettings = {
    ...currentSettings,
    ...patch,
  };
  if (patch.rightHandColor) {
    if (!isHexColor(patch.rightHandColor)) {
      return;
    }
    next.rightHandColor = patch.rightHandColor.toLowerCase();
  }
  if (patch.leftHandColor) {
    if (!isHexColor(patch.leftHandColor)) {
      return;
    }
    next.leftHandColor = patch.leftHandColor.toLowerCase();
  }
  if (patch.cursorColor) {
    if (!isHexColor(patch.cursorColor)) {
      return;
    }
    next.cursorColor = patch.cursorColor.toLowerCase();
  }
  if (patch.staffHighlightColors) {
    next.staffHighlightColors = parseStaffColors(patch.staffHighlightColors);
  }
  if (patch.volume !== undefined) {
    next.volume = clampVolume(patch.volume);
  }
  if (patch.pedalSetup !== undefined) {
    next.pedalSetup = parsePedalSetup(patch.pedalSetup);
  }
  currentSettings = next;
  persist();
  emit();
}

export function darkenHex(hex: string, amount = 0.22): string {
  const value = hex.replace("#", "");
  const channels = [0, 2, 4].map((offset) => {
    const channel = Number.parseInt(value.slice(offset, offset + 2), 16);
    return Math.round(channel * (1 - amount))
      .toString(16)
      .padStart(2, "0");
  });
  return `#${channels.join("")}`;
}

function channelLuminance(channel: number): number {
  const value = channel / 255;
  return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
}

export function contrastText(hex: string): string {
  const value = hex.replace("#", "");
  const red = Number.parseInt(value.slice(0, 2), 16);
  const green = Number.parseInt(value.slice(2, 4), 16);
  const blue = Number.parseInt(value.slice(4, 6), 16);
  const luminance =
    0.2126 * channelLuminance(red) +
    0.7152 * channelLuminance(green) +
    0.0722 * channelLuminance(blue);
  return luminance > 0.45 ? "#1b1408" : "#f8f4ea";
}

export function mixHex(first: string, second: string): string {
  const parse = (hex: string) => {
    const value = hex.replace("#", "");
    return [0, 2, 4].map((offset) =>
      Number.parseInt(value.slice(offset, offset + 2), 16),
    );
  };
  const left = parse(first);
  const right = parse(second);
  return `#${left
    .map((channel, index) =>
      Math.round((channel + right[index]) / 2)
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;
}
