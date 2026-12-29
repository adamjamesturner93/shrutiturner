"use client";

import { EnquiryPhoto } from "@/components/marketing/enquiry-photo";
import Link from "next/link";
import { useRef, useState } from "react";
import { ArrowRight, CheckCircle2, Mail } from "lucide-react";
import { Layout } from "@/components/layout";
import { TurnstileWidget } from "@/components/turnstile-widget";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { canMeasure, track } from "@/lib/analytics/client";
import { usePlatformSettings } from "@/context/platform-settings-context";

const TOPIC_OPTIONS = [
  { value: "workshops-retreats-classes", label: "Workshops, retreats or classes" },
  { value: "accessibility", label: "Accessibility or participation" },
  { value: "collaboration-speaking-content", label: "Collaborations, speaking or guest teaching" },
  { value: "existing-client-support", label: "Existing client support" },
  { value: "general", label: "Something else" },
] as const;

const CONTACT_CONSENT_TEXT =
  "I consent to Shruti Turner using the information in this form to respond to my enquiry. I understand this may include health or accessibility context I choose to share.";

function splitName(name: string) {
  const [firstName = "", ...rest] = name.trim().split(/\s+/);
  return {
    firstName,
    // The existing contact contract requires both fields. Preserve single-name submissions.
    lastName: rest.join(" ") || firstName,
  };
}

export function ContactPage({
  retreat,
  topic,
}: {
  retreat?: string;
  topic?: (typeof TOPIC_OPTIONS)[number]["value"];
}) {
  const contactEmail = usePlatformSettings().contactEmail || "shruti@shrutiturner.co.uk";
  const [submitted, setSubmitted] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [turnstileToken, setTurnstileToken] = useState("");
  const [attempt, setAttempt] = useState(0);
  const started = useRef(false);
  const trackStart = () => {
    if (started.current || !canMeasure()) return;
    started.current = true;
    track("contact_start", { form_location: "contact" });
  };
  const [formData, setFormData] = useState({
    name: "",
    email: "",
    topic: topic ?? (retreat ? "workshops-retreats-classes" : ""),
    message: "",
    contactConsent: false,
  });

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (submitting || !turnstileToken || !formData.contactConsent || !formData.topic) return;

    setSubmitting(true);
    setError("");

    try {
      const { firstName, lastName } = splitName(formData.name);
      const response = await fetch("/api/contact", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          firstName,
          lastName,
          email: formData.email,
          interest: formData.topic,
          message: retreat ? `${retreat}\n\n${formData.message}` : formData.message,
          contactConsent: formData.contactConsent,
          contactConsentText: CONTACT_CONSENT_TEXT,
          turnstileToken,
          honeypot: "",
        }),
      });

      const payload = (await response.json().catch(() => null)) as {
        ok?: boolean;
        id?: string;
        message?: string;
      } | null;
      if (!response.ok) {
        throw new Error(payload?.message || "Failed to send your message.");
      }

      // Count it only when the server confirms it saved the message. The ID itself is never sent.
      if (payload?.ok === true && payload.id)
        track("contact_submit_success", { form_location: "contact" });
      setSubmitted(true);
      setTurnstileToken("");
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : "Failed to send your message.");
      // A security check can only be used once, so another try needs a new one.
      setTurnstileToken("");
      setAttempt((value) => value + 1);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Layout>
      <section className="marketing-grid text-brand-white overflow-hidden px-4 py-12 md:py-16">
        <div className="container mx-auto max-w-4xl text-center">
          <p className="text-brand-accent-light text-xs tracking-[0.3em] uppercase">Contact</p>
          <h1 className="mt-5 text-4xl leading-tight md:text-6xl">Get in touch.</h1>
          <p className="text-brand-white/80 mx-auto mt-6 max-w-2xl text-lg leading-relaxed md:text-xl">
            Have a question about a retreat, workshop or class? Interested in working together on
            something? Or is there something else you'd like to ask me?
          </p>
          <p className="mt-4 text-lg">I'd love to hear from you.</p>
          <p className="mt-4">I usually reply within two working days.</p>
          <p className="text-brand-white/80 mt-6">
            Interested in personal coaching? Tell me a little about what you're working towards.{" "}
            <Link
              href="/coaching/enquire"
              className="text-brand-accent-light underline underline-offset-4"
            >
              Coaching enquiry
            </Link>
          </p>
        </div>
      </section>

      <section className="section-wash px-4 py-12 md:py-16">
        <div className="container mx-auto grid max-w-6xl items-start gap-12 lg:grid-cols-[0.8fr_1.2fr]">
          <EnquiryPhoto caption={false} />
          <div className="min-w-0">
            {submitted ? (
              <div
                className="marketing-panel rounded-[2rem] p-8 text-center shadow-[0_24px_60px_rgba(46,31,51,0.08)] md:p-12"
                aria-live="polite"
              >
                <CheckCircle2 className="text-brand-accent mx-auto h-12 w-12" />
                <h2 className="mt-6 text-3xl md:text-4xl">
                  Thank you for getting in touch. I'll get back to you within two working days.
                </h2>
                <Button asChild variant="outline" className="mt-7">
                  <Link href="/">Return home</Link>
                </Button>
              </div>
            ) : (
              <div className="marketing-panel rounded-[2rem] p-6 shadow-[0_24px_60px_rgba(46,31,51,0.08)] md:p-9">
                <form onSubmit={handleSubmit} onInput={trackStart} className="space-y-6">
                  <div className="space-y-2">
                    <Label htmlFor="contact-name">Your name</Label>
                    <Input
                      id="contact-name"
                      value={formData.name}
                      onChange={(event) => setFormData({ ...formData, name: event.target.value })}
                      required
                      autoComplete="name"
                    />
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="contact-email">Email address</Label>
                    <Input
                      id="contact-email"
                      type="email"
                      value={formData.email}
                      onChange={(event) => setFormData({ ...formData, email: event.target.value })}
                      required
                      autoComplete="email"
                    />
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="contact-topic">What's on your mind?</Label>
                    <Select
                      required
                      value={formData.topic}
                      onValueChange={(topic) => {
                        trackStart();
                        setFormData({ ...formData, topic });
                      }}
                    >
                      <SelectTrigger
                        id="contact-topic"
                        className="min-h-10 w-full text-left whitespace-normal data-[size=default]:h-auto *:data-[slot=select-value]:line-clamp-none"
                      >
                        <SelectValue placeholder="Choose a topic" />
                      </SelectTrigger>
                      <SelectContent>
                        {TOPIC_OPTIONS.map((option) => (
                          <SelectItem key={option.value} value={option.value}>
                            {option.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="space-y-2">
                    {retreat && <p className="text-muted-foreground wrap-anywhere">{retreat}</p>}
                    <Label htmlFor="contact-message">Your message</Label>
                    <Textarea
                      id="contact-message"
                      rows={7}
                      value={formData.message}
                      onChange={(event) =>
                        setFormData({ ...formData, message: event.target.value })
                      }
                      required
                    />
                  </div>

                  <TurnstileWidget key={attempt} onTokenChange={setTurnstileToken} />

                  <label className="text-muted-foreground flex items-start gap-3 text-sm leading-relaxed">
                    <input
                      type="checkbox"
                      checked={formData.contactConsent}
                      onChange={(event) =>
                        setFormData({ ...formData, contactConsent: event.target.checked })
                      }
                      required
                      className="accent-brand-accent mt-1 h-4 w-4 shrink-0"
                    />
                    <span>{CONTACT_CONSENT_TEXT}</span>
                  </label>

                  <Button
                    type="submit"
                    size="lg"
                    className="w-full"
                    disabled={
                      !formData.topic || !formData.contactConsent || !turnstileToken || submitting
                    }
                  >
                    {submitting ? "Sending..." : "Send my message"}
                    <ArrowRight className="h-4 w-4" />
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
              </div>
            )}

            {contactEmail ? (
              <div className="mt-8 flex flex-col items-center justify-center gap-3 text-center sm:flex-row">
                <Mail className="text-brand-accent h-5 w-5" />
                <p className="text-muted-foreground text-sm">
                  Prefer to email me directly?{" "}
                  <a
                    href={`mailto:${contactEmail}`}
                    className="text-primary font-medium wrap-anywhere underline underline-offset-4"
                  >
                    {contactEmail}
                  </a>
                </p>
              </div>
            ) : null}
          </div>
        </div>
      </section>
    </Layout>
  );
}
