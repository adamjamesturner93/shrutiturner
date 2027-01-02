"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { getApiErrorMessage, isApiSuccess } from "@/lib/api/client";

type Choices = { current: string[]; canWithdrawHealth: boolean; kept: string };

async function send<T>(path: string, method: "GET" | "POST" | "DELETE") {
  const response = await fetch(path, { method, cache: "no-store" });
  const payload: unknown = await response.json().catch(() => null);
  if (!response.ok || !isApiSuccess<T>(payload))
    throw new Error(getApiErrorMessage(payload, "Something went wrong. Please try again."));
  return payload.data;
}

/** Asks first, and explains what goes and what stays. */
function ConfirmDialog({
  trigger,
  title,
  confirm,
  busyLabel,
  cancel,
  explain,
  onConfirm,
}: {
  trigger: string;
  title: string;
  confirm: string;
  busyLabel: string;
  cancel: string;
  explain: (choices: Choices) => { text: string; blocked?: string[] };
  onConfirm: () => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [choices, setChoices] = useState<Choices | null>(null);

  const load = async () => {
    setChoices(null);
    setError("");
    try {
      setChoices(await send<Choices>("/api/me/privacy/delete", "GET"));
    } catch (failure) {
      setError((failure as Error).message);
    }
  };
  const go = async () => {
    setBusy(true);
    setError("");
    try {
      await onConfirm();
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const explained = choices && explain(choices);

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (busy) return;
        setOpen(next);
        if (next) void load();
      }}
    >
      <DialogTrigger asChild>
        <Button type="button" variant="destructive">
          {trigger}
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription>{explained?.text || "Checking your account…"}</DialogDescription>
        {explained?.blocked?.length ? (
          <ul className="list-disc space-y-1 pl-5 text-sm">
            {explained.blocked.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        ) : null}
        {error ? (
          <p role="alert" className="text-destructive text-sm">
            {error}
          </p>
        ) : null}
        <Button variant="outline" disabled={busy} onClick={() => setOpen(false)}>
          {cancel}
        </Button>
        {explained && !explained.blocked?.length ? (
          <Button variant="destructive" disabled={busy} onClick={() => void go()}>
            {busy ? busyLabel : confirm}
          </Button>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

export function DeleteAccountButton({ onDeleted }: { onDeleted: () => Promise<unknown> }) {
  return (
    <ConfirmDialog
      trigger="Delete account"
      title="Delete your account?"
      confirm="Permanently delete account"
      busyLabel="Deleting…"
      cancel="Keep account"
      explain={({ current, kept }) =>
        current.length
          ? {
              text: "You still have the things below. Please finish or cancel them first. If you'd like help, or want to go ahead anyway, email shruti@shrutiturner.co.uk.",
              blocked: current,
            }
          : {
              text: `We'll delete your account straight away. ${kept} We'll also take you off the newsletter. This can't be undone.`,
            }
      }
      onConfirm={async () => {
        await send("/api/me/privacy/delete", "POST");
        await onDeleted();
      }}
    />
  );
}

export function WithdrawHealthButton({ onWithdrawn }: { onWithdrawn: () => Promise<unknown> }) {
  return (
    <ConfirmDialog
      trigger="Withdraw consent"
      title="Stop us using your health information?"
      confirm="Withdraw consent and delete"
      busyLabel="Deleting…"
      cancel="Keep it"
      explain={() => ({
        text: "We'll delete your health information straight away and let Shruti know. We may have to pause coaching, or ask you not to join a session with exercise, because we can't check that it's safe for you. If you've already taken part in exercise with us, we keep a limited record until 3 years after your last activity ended, in case of a claim. This can't be undone, but you can tell us about your health again at any time.",
      })}
      onConfirm={async () => {
        await send("/api/me/privacy/health", "DELETE");
        await onWithdrawn();
      }}
    />
  );
}
