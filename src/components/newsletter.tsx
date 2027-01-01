import {
  NEWSLETTER_PENDING,
  POPUP_CONSENT,
  welcomeGiftDisplayTitle,
} from "@/lib/newsletter/lead-magnet";
import { useState } from "react";
import { Check, Gift } from "lucide-react";
import { Dialog, DialogContent, DialogTitle, DialogDescription } from "./ui/dialog";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Label } from "./ui/label";
import { useNewsletterSignupCopy } from "@/lib/use-newsletter-signup-copy";
import { submitNewsletterSignup } from "@/lib/newsletter-signup";
import { TurnstileWidget } from "@/components/turnstile-widget";

interface NewsletterPopupProps {
  isOpen: boolean;
  onClose: () => void;
}

export function NewsletterPopup({ isOpen, onClose }: NewsletterPopupProps) {
  const [email, setEmail] = useState("");
  const [firstName, setFirstName] = useState("");
  const [consent, setConsent] = useState(false);
  const [turnstileToken, setTurnstileToken] = useState("");
  // A spam check only works once, so a failed attempt needs a new one.
  const [attempt, setAttempt] = useState(0);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState(false);
  const [signupState, setSignupState] = useState<"pending" | "subscribed">("pending");
  const [successMessage, setSuccessMessage] = useState("");
  const signupCopy = useNewsletterSignupCopy();

  const closePopup = () => {
    onClose();
    setSubmitted(false);
    setEmail("");
    setFirstName("");
    setConsent(false);
    setTurnstileToken("");
    setSuccessMessage("");
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!consent || !turnstileToken || isSubmitting) return;
    setError(null);
    setIsSubmitting(true);
    const result = await submitNewsletterSignup({
      email,
      firstName,
      marketingOptIn: consent,
      consent,
      source: "popup",
      turnstileToken,
    });
    setIsSubmitting(false);
    if (!result.ok) {
      setAttempt((count) => count + 1);
      setError(result.message || "Unable to subscribe right now. Please try again.");
      return;
    }

    const nextSignupState = result.state || "pending";
    setSignupState(nextSignupState);
    setSuccessMessage(
      nextSignupState === "subscribed"
        ? result.message ||
            "You’re already confirmed. Keep an eye on your inbox for the next update."
        : NEWSLETTER_PENDING
    );
    setSubmitted(true);
  };

  if (!isOpen) return null;

  return (
    <Dialog
      open={isOpen}
      onOpenChange={(open) => {
        if (!open) closePopup();
      }}
    >
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto p-8 sm:max-w-md [&>button]:flex [&>button]:h-11 [&>button]:w-11 [&>button]:cursor-pointer [&>button]:items-center [&>button]:justify-center">
        {!submitted ? (
          <>
            <div className="mb-6">
              <DialogTitle className="mb-2 pr-8 text-2xl">
                Curious about how your body works?
              </DialogTitle>
              <DialogDescription className="text-muted-foreground">
                Join me for honest reflections, accessible science and practical ideas for getting
                stronger, looking after yourself and making sense of the advice we're given.
              </DialogDescription>
            </div>

            <div className="bg-secondary/20 flex items-center gap-3 rounded-xl p-4">
              <Gift aria-hidden="true" className="h-5 w-5 shrink-0" />
              <div>
                <p className="font-medium">
                  Your welcome gift · {welcomeGiftDisplayTitle(signupCopy.leadMagnetTitle)}
                </p>
              </div>
            </div>
            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="newsletter-name">First name (optional)</Label>
                <Input
                  id="newsletter-name"
                  type="text"
                  value={firstName}
                  onChange={(e) => setFirstName(e.target.value)}
                  autoComplete="given-name"
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="newsletter-email">Email Address *</Label>
                <Input
                  id="newsletter-email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  autoComplete="email"
                  placeholder="you@example.com"
                  required
                />
              </div>

              <label className="bg-secondary/20 flex cursor-pointer items-start gap-3 rounded-lg p-4 text-sm">
                <input
                  type="checkbox"
                  checked={consent}
                  onChange={(e) => setConsent(e.target.checked)}
                  className="accent-brand-accent mt-0.5 h-4 w-4"
                  required
                />
                <span className="text-muted-foreground">{POPUP_CONSENT}</span>
              </label>
              <TurnstileWidget key={attempt} onTokenChange={setTurnstileToken} />
              <Button
                type="submit"
                size="lg"
                className="w-full"
                disabled={isSubmitting || !turnstileToken || !consent}
              >
                {isSubmitting ? "Subscribing..." : signupCopy.buttonLabel}
              </Button>
              <p className="text-muted-foreground text-center text-xs">
                No spam. Unsubscribe anytime.
              </p>
              {error ? (
                <p role="alert" className="text-center text-xs text-red-600">
                  {error}
                </p>
              ) : null}
            </form>
          </>
        ) : (
          <div className="py-8 text-center">
            <div className="bg-primary/10 mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-full">
              <Check className="text-primary h-8 w-8" />
            </div>
            <DialogTitle className="mb-2 text-xl">
              {signupState === "subscribed" ? "You’re already subscribed." : "Check your inbox."}
            </DialogTitle>
            <DialogDescription className="text-muted-foreground">
              {successMessage}
            </DialogDescription>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

interface NewsletterInlineProps {
  buttonLabel?: string;
}

export function NewsletterInline({ buttonLabel }: NewsletterInlineProps = {}) {
  const [email, setEmail] = useState("");
  const [firstName, setFirstName] = useState("");
  const [consent, setConsent] = useState(false);
  const [turnstileToken, setTurnstileToken] = useState("");
  // A spam check only works once, so a failed attempt needs a new one.
  const [attempt, setAttempt] = useState(0);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState(false);
  const [signupState, setSignupState] = useState<"pending" | "subscribed">("pending");
  const [successMessage, setSuccessMessage] = useState("");
  const signupCopy = useNewsletterSignupCopy();

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!consent || !turnstileToken || isSubmitting) return;
    setError(null);
    setIsSubmitting(true);
    const result = await submitNewsletterSignup({
      email,
      firstName,
      marketingOptIn: consent,
      consent,
      source: "inline",
      turnstileToken,
    });
    setIsSubmitting(false);
    if (!result.ok) {
      setAttempt((count) => count + 1);
      setError(result.message || "Unable to subscribe right now. Please try again.");
      return;
    }

    const nextSignupState = result.state || "pending";
    setSignupState(nextSignupState);
    setSuccessMessage(
      nextSignupState === "subscribed"
        ? result.message ||
            "You’re already confirmed. Keep an eye on your inbox for the next update."
        : NEWSLETTER_PENDING
    );
    setSubmitted(true);
  };

  if (submitted) {
    return (
      <div className="py-8 text-center">
        <div className="bg-primary/10 mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-full">
          <Check className="text-primary h-8 w-8" />
        </div>
        <h3 className="mb-2 text-xl">
          {signupState === "subscribed" ? "You’re already subscribed." : "Check your inbox."}
        </h3>
        <p className="text-muted-foreground">{successMessage}</p>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="mx-auto max-w-lg space-y-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-2">
          <Label htmlFor="newsletter-inline-first-name" className="sr-only">
            First name (optional)
          </Label>
          <Input
            id="newsletter-inline-first-name"
            type="text"
            value={firstName}
            onChange={(e) => setFirstName(e.target.value)}
            placeholder="First name (optional)"
            autoComplete="given-name"
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="newsletter-inline-email" className="sr-only">
            Email address
          </Label>
          <Input
            id="newsletter-inline-email"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="Your email address"
            autoComplete="email"
            required
          />
        </div>
      </div>

      <label className="bg-secondary/20 flex cursor-pointer items-start gap-3 rounded-lg p-3 text-sm">
        <input
          type="checkbox"
          checked={consent}
          onChange={(e) => setConsent(e.target.checked)}
          className="accent-brand-accent mt-0.5 h-4 w-4"
          required
        />
        <span className="text-muted-foreground">
          I want newsletter and update emails. I can unsubscribe anytime.
        </span>
      </label>
      <TurnstileWidget key={attempt} onTokenChange={setTurnstileToken} />
      <Button
        type="submit"
        size="lg"
        className="w-full"
        disabled={isSubmitting || !turnstileToken || !consent}
      >
        {isSubmitting ? "Subscribing..." : (buttonLabel ?? signupCopy.buttonLabel)}
      </Button>
      <p className="text-muted-foreground text-center text-sm">{signupCopy.consentText}</p>
      {error ? (
        <p role="alert" className="text-center text-xs text-red-600">
          {error}
        </p>
      ) : null}
    </form>
  );
}
