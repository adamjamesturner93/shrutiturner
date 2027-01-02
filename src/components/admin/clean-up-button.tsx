"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { getApiErrorMessage } from "@/lib/api/client";

/** Does one thing on the data clean-up page, then shows the page as it is now. */
export function CleanUpButton({
  action,
  id,
  label,
  description,
  done,
}: {
  action: "finish-task" | "restart-warnings" | "email-policy";
  id?: string;
  label: string;
  /** Says which person or task this is for, as every row has the same button. */
  description: string;
  done: string;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    try {
      const response = await fetch("/api/admin/data-clean-up", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, id }),
      });
      if (!response.ok) {
        const payload: unknown = await response.json().catch(() => null);
        throw new Error(getApiErrorMessage(payload, "That didn't work. Please try again."));
      }
      toast.success(done);
      router.refresh();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "That didn't work. Please try again.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Button
      type="button"
      variant="outline"
      disabled={busy}
      aria-label={`${label}: ${description}`}
      onClick={() => void run()}
    >
      {busy ? "Saving…" : label}
    </Button>
  );
}
