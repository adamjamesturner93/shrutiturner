"use client";

import { useState } from "react";
import { toast } from "sonner";
import { getApiErrorMessage } from "@/lib/api/client";

type Guest = { id: string; name: string; came: boolean };

/** Everyone starts ticked. Shruti unticks anyone who had a place but didn't come. */
export function AttendanceChecklist({ title, guests }: { title: string; guests: Guest[] }) {
  const [came, setCame] = useState(() => new Map(guests.map((guest) => [guest.id, guest.came])));
  const [saving, setSaving] = useState<string | null>(null);
  const save = async (id: string, value: boolean) => {
    const show = (next: boolean) => setCame((current) => new Map(current).set(id, next));
    show(value);
    setSaving(id);
    try {
      const response = await fetch("/api/admin/totals", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ attendeeId: id, came: value }),
      });
      if (!response.ok) {
        const payload: unknown = await response.json().catch(() => null);
        throw new Error(getApiErrorMessage(payload, "That wasn't saved. Please try again."));
      }
    } catch (error) {
      show(!value);
      toast.error(error instanceof Error ? error.message : "That wasn't saved. Please try again.");
    } finally {
      setSaving(null);
    }
  };
  return (
    <fieldset className="space-y-1" disabled={saving !== null}>
      <legend className="sr-only">Who came to {title}?</legend>
      {guests.map((guest) => (
        <label key={guest.id} className="flex min-h-8 items-center gap-2 text-sm">
          <input
            type="checkbox"
            className="size-4"
            checked={came.get(guest.id) ?? true}
            onChange={(event) => void save(guest.id, event.target.checked)}
          />
          {guest.name}
        </label>
      ))}
    </fieldset>
  );
}
