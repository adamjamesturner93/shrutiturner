"use client";
import { trackConfirmedEnquiry } from "@/lib/analytics/conversions";

import { EnquiryPhoto } from "@/components/marketing/enquiry-photo";
import Link from "next/link";
import { canMeasure, track } from "@/lib/analytics/client";
import { useState, useRef } from "react";
import { ArrowLeft, CheckCircle2 } from "lucide-react";
import { Layout } from "@/components/layout";
import { TurnstileWidget } from "@/components/turnstile-widget";
import { MarketingSection } from "@/components/marketing/sections";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

const ENQUIRY_CONSENT_TEXT =
  "I consent to Shruti Turner using the information in this form to respond to my enquiry. I understand this may include health or accessibility context I choose to share.";

export function CoachingEnquirePage() {
  const started = useRef(false);
  const [submitted, setSubmitted] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [turnstileToken, setTurnstileToken] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [consent, setConsent] = useState(false);
  const [website, setWebsite] = useState("");
  const [formData, setFormData] = useState({
    name: "",
    email: "",
    support: "",
    movement: "",
    context: "",
    extra: "",
    referral: "",
  });

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submitting || !consent || !turnstileToken) return;
    setSubmitting(true);
    setError("");
    try {
      const response = await fetch("/api/coaching/enquiries", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...formData,
          consent,
          consentText: ENQUIRY_CONSENT_TEXT,
          turnstileToken,
          honeypot: website,
        }),
      });
      if (!response.ok) {
        const payload = (await response.json().catch(() => null)) as { message?: string } | null;
        throw new Error(payload?.message || "Failed to send your enquiry.");
      }
      const confirmation = (await response.json().catch(() => null)) as {
        ok?: boolean;
        id?: string;
      } | null;
      trackConfirmedEnquiry(confirmation, website);
      setSubmitted(true);
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : "Failed to send your enquiry.");
      // A security check can only be used once, so another try needs a new one.
      setTurnstileToken("");
      setAttempt((value) => value + 1);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Layout footerVariant="utility">
      <section className="marketing-grid text-brand-white overflow-hidden px-4 py-8 md:py-10">
        <div className="container mx-auto max-w-5xl text-center">
          <p className="text-brand-accent-light text-xs tracking-[0.3em] uppercase">
            Coaching enquiry
          </p>
          <h1 className="mx-auto mt-5 max-w-4xl text-3xl leading-tight md:text-4xl">
            What would you love to be able to do?
          </h1>
          <div className="text-brand-white/90 mx-auto mt-4 max-w-2xl space-y-3 leading-relaxed">
            <p>
              You might have a very specific goal in mind. You might simply know that you'd like to
              feel stronger, fitter or more comfortable in your body.
            </p>
            <p>
              Either is a perfectly good place to start. Your initial 30-minute consultation is
              complimentary, with no obligation to continue.
            </p>
            <p>Tell me a little about yourself below. A few sentences are absolutely fine.</p>
            {!submitted && (
              <p className="font-medium">
                I'll personally get back to you within two working days.
              </p>
            )}
          </div>
          <Link
            href="/coaching"
            className="mt-5 inline-flex items-center gap-2 py-2 text-sm text-white underline underline-offset-4"
          >
            <ArrowLeft aria-hidden="true" className="h-4 w-4" />
            Back to coaching
          </Link>
        </div>
      </section>

      <MarketingSection id="enquiry-form" className="section-divider" contentClassName="max-w-6xl">
        <div className="grid items-start gap-12 lg:grid-cols-[0.8fr_1.2fr]">
          <EnquiryPhoto caption={false} />
          <div className="marketing-panel rounded-[2rem] p-6 shadow-[0_24px_60px_rgba(46,31,51,0.08)] md:p-9">
            {submitted ? (
              <div className="mt-8 rounded-[1.5rem] border border-emerald-200 bg-emerald-50 p-7 text-center">
                <CheckCircle2 className="mx-auto h-11 w-11 text-emerald-700" />
                <p role="status" className="mt-4 text-xl leading-relaxed">
                  Thank you for getting in touch. I'm looking forward to hearing more about what
                  you'd like to achieve. I'll be in touch within two working days.
                </p>
              </div>
            ) : (
              <form
                className="space-y-6"
                onSubmit={handleSubmit}
                onInput={(event) => {
                  const field = event.target;
                  if (
                    started.current ||
                    !(field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) ||
                    !field.name ||
                    field.name === "website" ||
                    !canMeasure()
                  )
                    return;
                  started.current = true;
                  track("coaching_enquiry_start", {
                    service_type: "coaching",
                    form_location: "coaching_enquire",
                  });
                }}
              >
                <p className="text-muted-foreground text-sm">Fields marked with * are required.</p>

                <fieldset className="grid gap-5 sm:grid-cols-2">
                  <legend className="mb-4 text-xl">Your details</legend>
                  <div className="space-y-2">
                    <Label htmlFor="enquiry-name">Name *</Label>
                    <Input
                      id="enquiry-name"
                      name="name"
                      required
                      autoComplete="name"
                      value={formData.name}
                      onChange={(event) => setFormData({ ...formData, name: event.target.value })}
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="enquiry-email">Email address *</Label>
                    <Input
                      id="enquiry-email"
                      name="email"
                      type="email"
                      required
                      autoComplete="email"
                      value={formData.email}
                      onChange={(event) => setFormData({ ...formData, email: event.target.value })}
                    />
                  </div>
                </fieldset>

                <fieldset className="space-y-5">
                  <legend className="mb-4 text-xl">Your goals and circumstances</legend>

                  <div className="space-y-2">
                    <Label htmlFor="enquiry-support">
                      What would you like to achieve or get some help with? *
                    </Label>
                    <Textarea
                      id="enquiry-support"
                      name="support"
                      rows={3}
                      required
                      value={formData.support}
                      onChange={(event) =>
                        setFormData({ ...formData, support: event.target.value })
                      }
                    />
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="enquiry-movement">
                      What does movement or training look like for you at the moment?
                    </Label>
                    <Textarea
                      id="enquiry-movement"
                      name="movement"
                      rows={3}
                      value={formData.movement}
                      onChange={(event) =>
                        setFormData({ ...formData, movement: event.target.value })
                      }
                    />
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="enquiry-context">
                      Is there anything about your health, body or circumstances you'd like me to
                      know?
                    </Label>
                    <p id="enquiry-context-help" className="text-muted-foreground text-sm">
                      Only share what you're comfortable sharing. We can talk through the details
                      later.
                    </p>
                    <Textarea
                      id="enquiry-context"
                      aria-describedby="enquiry-context-help"
                      name="context"
                      rows={3}
                      value={formData.context}
                      onChange={(event) =>
                        setFormData({ ...formData, context: event.target.value })
                      }
                    />
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="enquiry-extra">Anything else you'd like to tell me?</Label>
                    <Textarea
                      id="enquiry-extra"
                      name="extra"
                      rows={3}
                      value={formData.extra}
                      onChange={(event) => setFormData({ ...formData, extra: event.target.value })}
                    />
                  </div>
                </fieldset>

                <div className="space-y-2">
                  <Label htmlFor="enquiry-referral">How did you hear about me?</Label>
                  <Input
                    id="enquiry-referral"
                    name="referral"
                    value={formData.referral}
                    onChange={(event) => setFormData({ ...formData, referral: event.target.value })}
                  />
                </div>

                <div className="pointer-events-none absolute -left-[10000px]" aria-hidden="true">
                  <Label htmlFor="enquiry-website">Website</Label>
                  <Input
                    id="enquiry-website"
                    name="website"
                    value={website}
                    onChange={(event) => setWebsite(event.target.value)}
                    autoComplete="off"
                    tabIndex={-1}
                  />
                </div>

                <TurnstileWidget key={attempt} onTokenChange={setTurnstileToken} />

                <label className="text-muted-foreground flex items-start gap-3 text-sm leading-relaxed">
                  <input
                    type="checkbox"
                    checked={consent}
                    onChange={(event) => setConsent(event.target.checked)}
                    required
                    className="accent-brand-accent mt-1 h-4 w-4 shrink-0"
                  />
                  <span>{ENQUIRY_CONSENT_TEXT}</span>
                </label>

                <Button
                  type="submit"
                  size="lg"
                  className="w-full"
                  disabled={!consent || !turnstileToken || submitting}
                >
                  {submitting ? "Sending..." : "Send my enquiry"}
                </Button>
                {error ? (
                  <p
                    role="alert"
                    className="rounded-[1.2rem] border border-red-200 bg-red-50 p-4 text-sm text-red-700"
                  >
                    {error}
                  </p>
                ) : null}
              </form>
            )}

            {!submitted && (
              <div className="border-brand-dark/10 bg-brand-warm mt-8 space-y-3 rounded-[1.25rem] border p-5 leading-relaxed">
                <h2 className="text-xl">What happens next?</h2>
                <p>
                  I'll read your enquiry and get in touch to arrange a 30-minute conversation or ask
                  any questions that would help us make the most of our time together.
                </p>
                <p>
                  We'll talk through your goals, how I might be able to help and which coaching
                  option would suit you best.
                </p>
                <p>There's no pressure to make a decision during our conversation.</p>
              </div>
            )}
            <p className="mt-7 text-center text-sm">
              <Link href="/contact" className="text-primary underline">
                Getting in touch about something else?
              </Link>
            </p>
          </div>
        </div>
      </MarketingSection>
    </Layout>
  );
}
