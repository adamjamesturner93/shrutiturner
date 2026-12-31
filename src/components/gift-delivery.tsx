"use client";

import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { RetreatGiftPurchaseSummaryDto } from "@/lib/api/types";

/** Lets a buyer correct where their gift goes, or send it again. */
export function GiftDelivery({
  gift,
  onSent,
}: {
  gift: RetreatGiftPurchaseSummaryDto;
  onSent: () => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState(gift.recipientEmail);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [sentTo, setSentTo] = useState("");
  const name = gift.recipientName || "your recipient";
  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const recipientEmail = email.trim();
      const changed = recipientEmail.toLowerCase() !== gift.recipientEmail.toLowerCase();
      const response = await fetch(`/api/me/retreat-gifts/${gift.id}/delivery`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(changed ? { recipientEmail } : {}),
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok)
        throw new Error(payload?.error?.message || "The gift could not be sent. Try again.");
      setSentTo(gift.sharedByBuyer ? "you" : recipientEmail);
      setOpen(false);
      await onSent();
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : "The gift could not be sent.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (busy) return;
          setEmail(gift.recipientEmail);
          setError("");
          setOpen(next);
        }}
      >
        <DialogTrigger asChild>
          <Button variant="outline">Resend or change email</Button>
        </DialogTrigger>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Send this gift again</DialogTitle>
            <DialogDescription>
              {gift.sharedByBuyer
                ? `We’ll email the gift link to you, not to ${name}, so you can share it yourself.`
                : `We’ll email the gift to ${name}.`}{" "}
              Only the address below can use the gift, so check that it’s right.
            </DialogDescription>
          </DialogHeader>
          <form className="space-y-4" onSubmit={(event) => void submit(event)}>
            <div>
              <Label htmlFor={`gift-email-${gift.id}`}>Recipient’s email address</Label>
              <Input
                id={`gift-email-${gift.id}`}
                className="mt-1"
                type="email"
                required
                autoComplete="off"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
              />
            </div>
            {error ? <p role="alert">{error}</p> : null}
            <DialogFooter>
              <Button type="submit" disabled={busy}>
                {busy ? "Sending…" : gift.sharedByBuyer ? "Send me the link" : "Send gift"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      <p role="status" className="text-sm">
        {sentTo ? `Gift sent to ${sentTo}.` : ""}
      </p>
    </>
  );
}
