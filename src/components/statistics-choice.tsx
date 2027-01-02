"use client";

import { useState } from "react";
import { STATISTICS_CONSENT } from "@/data/consent-statements";
import { getApiErrorMessage } from "@/lib/api/client";

/** Optional, and saved as soon as it changes. */
export function StatisticsChoice({ initial }: { initial: boolean }) {
  const [agreed, setAgreed] = useState(initial);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ text: string; failed?: boolean } | null>(null);

  const save = async (next: boolean) => {
    setAgreed(next);
    setSaving(true);
    setMessage(null);
    try {
      const response = await fetch("/api/me/statistics-choice", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ agreed: next }),
      });
      if (!response.ok) {
        const payload: unknown = await response.json().catch(() => null);
        throw new Error(getApiErrorMessage(payload, "That wasn't saved. Please try again."));
      }
      setMessage({
        text: next
          ? "Saved. Thank you."
          : "Saved. We won't count your health information from now on. Totals we've already counted can't be changed, because they don't say who is in them.",
      });
    } catch (error) {
      setAgreed(!next);
      setMessage({ text: (error as Error).message, failed: true });
    } finally {
      setSaving(false);
    }
  };

  return (
    <section aria-labelledby="statistics-choice" className="mt-8 space-y-3 rounded-lg border p-4">
      <h2 id="statistics-choice" className="text-lg">
        Anonymous statistics (optional)
      </h2>
      <label className="flex items-start gap-3 text-sm leading-relaxed">
        <input
          type="checkbox"
          className="mt-1 size-4 shrink-0"
          checked={agreed}
          disabled={saving}
          onChange={(event) => void save(event.target.checked)}
        />
        <span>{STATISTICS_CONSENT}</span>
      </label>
      <p
        role={message?.failed ? "alert" : "status"}
        className={`text-sm ${message?.failed ? "text-destructive" : "text-muted-foreground"}`}
      >
        {message?.text}
      </p>
    </section>
  );
}
