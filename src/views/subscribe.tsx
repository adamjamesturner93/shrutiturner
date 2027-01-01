"use client";

import { useState } from "react";
import { ArrowDown, Check } from "lucide-react";
import { Layout } from "@/components/layout";
import { MarketingSection } from "@/components/marketing/sections";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ImageWithFallback } from "@/components/figma/ImageWithFallback";
import {
  CANONICAL_LEAD_MAGNET,
  NEWSLETTER_HEADLINE,
  NEWSLETTER_PENDING,
  NEWSLETTER_BUTTON,
  welcomeGiftDisplayTitle,
} from "@/lib/newsletter/lead-magnet";
import { useNewsletterSignupCopy } from "@/lib/use-newsletter-signup-copy";
import { submitNewsletterSignup } from "@/lib/newsletter-signup";
import { TurnstileWidget } from "@/components/turnstile-widget";

const NEWSLETTER_BENEFITS = [
  [
    "Science made accessible",
    "Helping you make sense of the sometimes contradictory advice around fitness, movement and wellbeing.",
  ],
  [
    "Practical coaching insights",
    "Ideas to help you adapt your training, build strength and feel more confident in your decisions.",
  ],
  [
    "Honest reflections",
    "The challenges, frustrations and joys of looking after a body that sometimes has other plans.",
  ],
  [
    "Workshops and retreats",
    "Early news about opportunities to move, learn and explore alongside me.",
  ],
] as const;

export function SubscribePage() {
  const { leadMagnetTitle = CANONICAL_LEAD_MAGNET.title } = useNewsletterSignupCopy();
  const [email, setEmail] = useState("");
  const [firstName, setFirstName] = useState("");
  const [consent, setConsent] = useState(false);
  const [turnstileToken, setTurnstileToken] = useState("");
  // A spam check only works once, so a failed attempt needs a new one.
  const [attempt, setAttempt] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [signupState, setSignupState] = useState<"pending" | "subscribed">("pending");

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!consent || !turnstileToken) return;
    setError(null);
    setSubmitting(true);

    const result = await submitNewsletterSignup({
      email,
      firstName,
      consent,
      marketingOptIn: consent,
      source: "subscribe",
      turnstileToken,
    });

    setSubmitting(false);
    if (!result.ok) {
      setAttempt((count) => count + 1);
      setError(result.message || "Unable to subscribe right now. Please try again.");
      return;
    }

    setSignupState(result.state || "pending");
    setSubmitted(true);
  };

  return (
    <Layout showFooterNewsletter={false}>
      <MarketingSection className="bg-background">
        <div className="grid items-center gap-10 lg:grid-cols-[1.2fr_0.8fr] lg:gap-14">
          <div className="max-w-3xl">
            <p className="text-brand-accent mb-5 text-xs font-medium tracking-[0.3em] uppercase">
              Newsletter
            </p>
            <h1 className="text-4xl leading-[1.08] tracking-[-0.03em] md:text-5xl lg:text-6xl">
              {NEWSLETTER_HEADLINE}
            </h1>
            <div className="text-muted-foreground mt-6 max-w-2xl space-y-4 text-lg leading-relaxed md:text-xl">
              <p>
                Some days I’m training for a half marathon. Other days, chopping vegetables to make
                dinner is a physical achievement.
              </p>
              <p>
                I know how complicated looking after yourself can feel when your body, energy and
                circumstances change.
              </p>
              <p>
                Through my newsletter, I share personal reflections, accessible science and
                practical ideas to help you understand your body, build confidence and find ways to
                move that work for you.
              </p>
            </div>
            <Button asChild className="mt-6">
              <a href="#newsletter-signup">
                Join my newsletter <ArrowDown aria-hidden="true" />
              </a>
            </Button>
          </div>

          <div className="relative mx-auto w-full max-w-lg">
            <div className="border-brand-dark/10 bg-brand-dark/5 overflow-hidden rounded-4xl border p-3 shadow-[0_24px_60px_rgba(46,31,51,0.1)]">
              <div className="aspect-video overflow-hidden rounded-[1.45rem] lg:aspect-4/4.25">
                <ImageWithFallback
                  src="/images/shruti.jpeg"
                  alt="Shruti Turner smiling while hiking in Patagonia"
                  className="h-full w-full object-cover object-[center_60%]"
                  loading="eager"
                  sizes="(max-width: 1024px) 100vw, 38vw"
                />
              </div>
            </div>
          </div>
        </div>
      </MarketingSection>

      <MarketingSection className="section-wash section-divider">
        <div className="marketing-panel rounded-4xl p-5 md:p-8 lg:p-10">
          <div className="relative z-10 grid gap-10 lg:grid-cols-[0.9fr_1.1fr] lg:items-start lg:gap-12">
            <div className="py-2 lg:py-4">
              <p className="text-brand-accent text-xs font-medium tracking-[0.28em] uppercase">
                What you&apos;ll receive
              </p>
              <h2 className="mt-4 text-3xl leading-tight md:text-4xl">
                A little something for your inbox.
              </h2>
              <p className="text-muted-foreground mt-5 text-base leading-relaxed md:text-lg">
                I write about the things we often struggle to navigate when it comes to looking
                after ourselves, drawing on my background in rehabilitation, strength training and
                yoga, alongside my own experiences.
              </p>

              <ul className="mt-8 space-y-4">
                {NEWSLETTER_BENEFITS.map(([title, description]) => (
                  <li key={title} className="flex items-start gap-3">
                    <span className="bg-brand-accent/10 mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full">
                      <Check className="text-brand-accent h-4 w-4" aria-hidden="true" />
                    </span>
                    <div>
                      <strong className="font-medium">{title}</strong>
                      <p className="text-muted-foreground leading-relaxed">{description}</p>
                    </div>
                  </li>
                ))}
              </ul>
            </div>

            <section
              id="newsletter-signup"
              tabIndex={-1}
              aria-labelledby="newsletter-form-title"
              className="bg-brand-dark text-brand-white relative scroll-mt-28 overflow-hidden rounded-[1.75rem] p-6 shadow-[0_24px_60px_rgba(46,31,51,0.16)] md:p-8 lg:p-9"
            >
              <div className="bg-brand-accent-light/10 absolute -top-16 -right-12 h-44 w-44 rounded-full blur-3xl" />
              <div className="relative z-10">
                <h2
                  id="newsletter-form-title"
                  className="text-brand-accent-light text-sm font-medium tracking-[0.2em] uppercase"
                >
                  Join my newsletter
                </h2>
                <p className="text-brand-white/78 mt-4 leading-relaxed">
                  Expect a personal newsletter each month, new science-backed articles and
                  occasional updates about coaching, workshops and retreats.
                </p>
                <div className="border-brand-accent-light/40 mt-5 border-l-2 pl-4">
                  <h3 className="text-brand-white text-lg">
                    Your welcome gift · {welcomeGiftDisplayTitle(leadMagnetTitle)}
                  </h3>
                  <p className="text-brand-white/78 mt-1 text-sm leading-relaxed">
                    Confirm your email and I’ll send you my practical guide to building strength and
                    confidence with chronic illness, pain or injury.
                  </p>
                </div>
                {!submitted ? (
                  <form onSubmit={handleSubmit} className="mt-7 space-y-5">
                    <div>
                      <label htmlFor="subscribe-first-name" className="text-sm font-medium">
                        First name (optional)
                      </label>
                      <Input
                        id="subscribe-first-name"
                        type="text"
                        value={firstName}
                        onChange={(e) => setFirstName(e.target.value)}
                        autoComplete="given-name"
                        className="bg-brand-white text-brand-dark placeholder:text-brand-dark/40 mt-2 h-12 border-none text-base"
                      />
                    </div>

                    <div>
                      <label htmlFor="subscribe-email" className="text-sm font-medium">
                        Email address
                      </label>
                      <Input
                        id="subscribe-email"
                        type="email"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder="Your email address"
                        autoComplete="email"
                        required
                        className="bg-brand-white text-brand-dark placeholder:text-brand-dark/40 mt-2 h-12 border-none text-base"
                      />
                    </div>

                    <label className="group flex cursor-pointer items-start gap-3">
                      <input
                        type="checkbox"
                        required
                        checked={consent}
                        onChange={(e) => setConsent(e.target.checked)}
                        className="accent-brand-accent-light mt-0.5 h-5 w-5 shrink-0"
                      />
                      <span className="text-brand-white/80 group-hover:text-brand-white text-sm leading-relaxed transition-colors">
                        I&apos;d like to receive the newsletter and occasional updates about new
                        articles, coaching and offers. I can unsubscribe at any time.
                      </span>
                    </label>

                    <TurnstileWidget
                      key={attempt}
                      onTokenChange={setTurnstileToken}
                      className="border-brand-white/25 bg-brand-white/5 text-brand-white/72"
                    />

                    <Button
                      type="submit"
                      size="lg"
                      className="bg-brand-accent-light text-brand-dark hover:bg-brand-accent-light/90 h-12 w-full text-base font-medium"
                      disabled={submitting || !consent || !turnstileToken}
                    >
                      {submitting ? "Joining..." : NEWSLETTER_BUTTON}
                    </Button>

                    <p className="text-brand-white/55 text-center text-xs leading-relaxed">
                      No spam. Unsubscribe anytime.
                    </p>
                    {error ? (
                      <p role="alert" className="text-center text-sm text-red-300">
                        {error}
                      </p>
                    ) : null}
                  </form>
                ) : (
                  <div className="animate-in fade-in zoom-in border-brand-white/10 bg-brand-white/8 mt-8 space-y-4 rounded-[1.4rem] border p-6 text-center duration-300">
                    <div className="bg-brand-accent-light/20 mx-auto flex h-12 w-12 items-center justify-center rounded-full">
                      <Check className="text-brand-accent-light h-6 w-6" />
                    </div>
                    <div>
                      <h3 className="text-xl">
                        {signupState === "subscribed"
                          ? "You’re already subscribed."
                          : "Check your inbox."}
                      </h3>
                      <p className="text-brand-white/70 mt-2 text-sm leading-relaxed">
                        {signupState === "subscribed"
                          ? "Your email is already confirmed, so there’s nothing else you need to do."
                          : NEWSLETTER_PENDING}
                      </p>
                    </div>
                    <Button
                      variant="link"
                      className="text-brand-accent-light hover:text-brand-accent-light/80 h-auto p-0"
                      onClick={() => {
                        setSubmitted(false);
                        setEmail("");
                        setFirstName("");
                        setConsent(false);
                        setTurnstileToken("");
                        setSignupState("pending");
                      }}
                    >
                      Use a different email
                    </Button>
                  </div>
                )}
              </div>
            </section>
          </div>
        </div>
      </MarketingSection>
    </Layout>
  );
}
