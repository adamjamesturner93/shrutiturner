"use client";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { UnsavedChangesGuard } from "@/components/unsaved-changes-guard";

export function AdminFormActions({
  dirty,
  busy,
  onSave,
  onDiscard,
  label = "Save changes",
  savedStatus = "All changes saved",
  publish,
  feedback,
}: {
  dirty: boolean;
  busy: boolean;
  onSave: () => void;
  onDiscard: () => void;
  label?: string;
  /** Shown once nothing is left to save. */
  savedStatus?: string;
  /** For pages with a live version: publishing becomes the main action and saving the second. */
  publish?: {
    label: string;
    busyLabel: string;
    busy: boolean;
    disabled: boolean;
    onClick: () => void;
  };
  /** Results of the last action, kept beside the buttons so they are always on screen. */
  feedback?: ReactNode;
}) {
  return (
    <>
      <div className="sticky bottom-2 z-20 space-y-3 rounded-lg border bg-white p-3 shadow-sm">
        {feedback}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p role="status" className="text-sm">
            {publish?.busy
              ? publish.busyLabel
              : busy
                ? "Saving…"
                : dirty
                  ? "Unsaved changes"
                  : savedStatus}
          </p>
          <div className="flex flex-wrap gap-2">
            {dirty || !publish ? (
              <Button
                type="button"
                variant={publish ? "ghost" : "outline"}
                disabled={busy || !dirty}
                onClick={onDiscard}
              >
                Discard changes
              </Button>
            ) : null}
            <Button
              type="button"
              variant={publish ? "outline" : "default"}
              disabled={busy || !dirty}
              onClick={onSave}
            >
              {busy && !publish?.busy ? "Saving…" : label}
            </Button>
            {publish ? (
              <Button type="button" disabled={busy || publish.disabled} onClick={publish.onClick}>
                {publish.busy ? publish.busyLabel : publish.label}
              </Button>
            ) : null}
          </div>
        </div>
      </div>
      <UnsavedChangesGuard dirty={dirty} onDiscard={onDiscard} />
    </>
  );
}
