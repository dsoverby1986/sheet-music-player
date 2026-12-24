"use client";

import type { CSSProperties } from "react";
import {
  PEDAL_LABELS,
  pedalIsDown,
  type PedalAmounts,
  type PedalKind,
} from "@/lib/types";

type PianoPedalsProps = {
  kinds: PedalKind[];
  amounts: PedalAmounts;
  splitMiddle?: boolean;
};

export default function PianoPedals({
  kinds,
  amounts,
  splitMiddle = false,
}: PianoPedalsProps) {
  if (kinds.length === 0) {
    return null;
  }

  return (
    <div className="pedal-rack" aria-label="Piano pedals">
      {kinds.map((kind, index) => {
        const amount = amounts[kind] ?? 0;
        const down = pedalIsDown(amount);
        const showGap = splitMiddle && index === 1;
        return (
          <div key={kind} className="pedal-slot">
            {showGap ? <div className="pedal-gap" aria-hidden="true" /> : null}
            <div
              className={`pedal${down ? " down" : ""}`}
              style={{ "--pedal-amount": amount } as CSSProperties}
            >
              <div className="pedal-stem" />
              <div
                className="pedal-foot"
                role="img"
                aria-label={`${PEDAL_LABELS[kind]} pedal ${down ? "down" : "up"}`}
              />
              <span className="pedal-name">{PEDAL_LABELS[kind]}</span>
            </div>
          </div>
        );
      })}
    </div>
  );
}
