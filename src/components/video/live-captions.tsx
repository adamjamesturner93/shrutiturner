"use client";

import { useEffect, useState } from "react";

export type CaptionLine = { id: number; name: string; text: string };

/** The last two things said. Not a live region: a screen reader would talk over the speaker. */
export function LiveCaptions({ lines, available }: { lines: CaptionLine[]; available: boolean }) {
  const [quietSince, setQuietSince] = useState(0);
  const newest = lines.at(-1)?.id ?? 0;
  useEffect(() => {
    const timer = setTimeout(() => setQuietSince(newest), 10_000);
    return () => clearTimeout(timer);
  }, [newest]);
  const visible = lines.filter((line) => line.id > quietSince).slice(-2);
  return (
    <section
      aria-label="Live captions"
      className="min-h-16 shrink-0 rounded-lg bg-black px-4 py-2 text-center text-base leading-snug text-white sm:text-lg"
    >
      {!available ? (
        <p className="text-sm">Captions aren’t available at the moment.</p>
      ) : visible.length ? (
        visible.map((line) => (
          <p key={line.id} className="break-words">
            <span className="text-white/80">{line.name}: </span>
            {line.text}
          </p>
        ))
      ) : (
        <p className="text-sm text-white/80">Captions appear here when someone speaks.</p>
      )}
    </section>
  );
}
