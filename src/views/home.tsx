"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { AlertCircle, ArrowRight, CheckCircle2, Youtube } from "lucide-react";
import { Layout } from "@/components/layout";
import { ImageWithFallback } from "@/components/figma/ImageWithFallback";
import {
  EditorialHero,
  MarketingSection,
  PreFooterCtaSection,
  SectionHeading,
} from "@/components/marketing/sections";
import { WellbeingVenn } from "@/components/marketing/wellbeing-venn";
import { Button } from "@/components/ui/button";
import type { TestimonialContent } from "@/lib/content";
import { Suspense, useEffect, useState } from "react";

interface HomePageProps {
  testimonials: TestimonialContent[];
}

function ConfirmationMessage() {
  const verifiedState = useSearchParams().get("verified");
  return (
    <>
      {verifiedState === "success" ? (
        <div className="bg-emerald-50 px-4 py-3 text-sm text-emerald-900">
          <div className="container mx-auto flex max-w-7xl items-center gap-2">
            <CheckCircle2 className="h-4 w-4 flex-shrink-0" />
            Your email is confirmed. Check your inbox for your welcome gift and future updates.
          </div>
        </div>
      ) : null}
      {verifiedState === "invalid" ? (
        <div className="bg-amber-50 px-4 py-3 text-sm text-amber-950">
          <div className="container mx-auto flex max-w-7xl items-center gap-2">
            <AlertCircle className="h-4 w-4 flex-shrink-0" />
            That confirmation link has expired or is no longer valid. Subscribe again and we&apos;ll
            send a fresh email.
          </div>
        </div>
      ) : null}
    </>
  );
}

export function HomePage({ testimonials }: HomePageProps) {
  const [isIntroVideoPlaying, setIsIntroVideoPlaying] = useState(false);

  useEffect(() => {
    return () => setIsIntroVideoPlaying(false);
  }, []);

  return (
    <Layout>
      {/* Only this message depends on the address, so the page itself can be prerendered. */}
      <Suspense fallback={null}>
        <ConfirmationMessage />
      </Suspense>
      <EditorialHero
        eyebrow="Understanding | Movement | Strength"
        size="compact"
        title={
          <>
            What would you love <span className="text-brand-accent-light">to be able to do?</span>
          </>
        }
        description={
          <div className="space-y-3">
            <p>
              Perhaps you'd like to lift heavier, take on a new challenge or get back to something
              you haven't done in years.
            </p>
            <p>
              Maybe you'd simply like to feel stronger, have more energy and enjoy doing the things
              you love for longer.
            </p>
            <p>
              I'm Shruti, a strength and conditioning coach and yoga teacher with a PhD in
              Rehabilitation. I help people understand their bodies, improve their fitness and
              discover what they're capable of.
            </p>
          </div>
        }
        primaryCta={{ href: "/coaching", label: "Explore coaching" }}
        secondaryCta={{ href: "/about", label: "Meet Shruti" }}
        aside={
          <div className="relative mx-auto max-w-xl">
            <div className="border-brand-white/10 bg-brand-white/5 relative overflow-hidden rounded-[2rem] border p-3 shadow-[0_30px_80px_rgba(0,0,0,0.28)]">
              <div className="aspect-[4/3] overflow-hidden rounded-[1.45rem] lg:aspect-[4/4.75]">
                <ImageWithFallback
                  src="/images/shruti-deadlift.jpeg"
                  alt="Shruti Turner deadlifting a barbell in a gym"
                  className="h-full w-full object-cover object-[center_48%]"
                  loading="eager"
                  sizes="(max-width: 1024px) 100vw, 42vw"
                />
              </div>
            </div>
          </div>
        }
      />

      <MarketingSection className="bg-brand-warm">
        <SectionHeading
          eyebrow="Is this you?"
          title="There are all sorts of reasons we might want to get moving."
          align="center"
        />
        <div className="mt-12 grid gap-5 md:grid-cols-3">
          {[
            {
              title: "You want to see what you're capable of.",
              body: "Perhaps you've got a particular goal in mind, your training has plateaued or you're curious about how much further you could go.",
              className: "border-brand-accent/20 bg-brand-accent/5",
            },
            {
              title: "You'd quite like to know what you're doing and why.",
              body: "There's no shortage of fitness advice. Working out which bits are relevant to you, how to put them into practice and when to change things can be a little more complicated.",
              className: "border-bronze/20 bg-bronze/5",
            },
            {
              title: "You need a little more flexibility.",
              body: "Pain, injury, health conditions, work, family or simply being human can make following a set programme rather difficult. Your training can accommodate that.",
              className: "border-brand-gold/25 bg-brand-gold/5",
            },
          ].map((item) => (
            <article
              key={item.title}
              className={`rounded-[1.6rem] border p-7 shadow-[0_18px_40px_rgba(46,31,51,0.05)] ${item.className}`}
            >
              <h3 className="text-2xl leading-tight">{item.title}</h3>
              <p className="text-muted-foreground mt-4 leading-relaxed">{item.body}</p>
            </article>
          ))}
        </div>
        <p className="mt-8 text-center text-lg">
          You might recognise yourself in all three. I certainly do.
        </p>
        <div className="mx-auto mt-12 aspect-video max-w-4xl overflow-hidden rounded-2xl">
          {isIntroVideoPlaying ? (
            <iframe
              src="https://www.youtube-nocookie.com/embed/dmNpmeR8XwU?autoplay=1"
              title="About Shruti Turner"
              className="h-full w-full"
              allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
              referrerPolicy="strict-origin-when-cross-origin"
              allowFullScreen
            />
          ) : (
            <button
              type="button"
              className="group relative h-full w-full cursor-pointer"
              aria-label="Play About Shruti Turner video"
              data-youtube-id="dmNpmeR8XwU"
              onClick={() => setIsIntroVideoPlaying(true)}
            >
              <ImageWithFallback
                src="https://i.ytimg.com/vi/dmNpmeR8XwU/maxresdefault.jpg"
                alt=""
                className="h-full w-full object-contain"
              />
              <span
                className="absolute inset-0 bg-black/25 transition-colors group-hover:bg-black/35"
                aria-hidden="true"
              />
              <span className="bg-brand-dark/90 text-brand-white absolute top-1/2 left-1/2 flex h-16 w-16 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full shadow-xl transition-transform group-hover:scale-105">
                <Youtube className="h-8 w-8" aria-hidden="true" />
              </span>
            </button>
          )}
        </div>
      </MarketingSection>

      <MarketingSection compact className="bg-brand-dark text-brand-white">
        <SectionHeading title="How we can work together" />
        <div className="mt-8 grid gap-6 md:grid-cols-2">
          {[
            {
              title: "Personal Coaching",
              description:
                "Perhaps you'd like to get stronger, prepare for a skiing holiday or finally make progress with something you've been working towards for a while. We'll work together online to figure out what will help you get there, taking into account your starting point, your circumstances and what you enjoy.",
              label: "Explore personal coaching",
              href: "/coaching",
              image: "/images/shruti-gym-training.jpeg",
              alt: "Shruti training in the gym",
            },
            {
              title: "Retreats & Workshops",
              description:
                "Join me for movement, thoughtful conversation, a little science and some well-earned time to yourself. There's usually plenty of opportunity to ask questions, too.",
              label: "Explore retreats & workshops",
              href: "/retreats",
              image: "/images/shruti-yoga-warrior.jpeg",
              alt: "Shruti practising yoga outdoors",
            },
          ].map((pathway) => (
            <article
              key={pathway.href}
              className="border-brand-white/15 bg-brand-white/5 flex flex-col overflow-hidden rounded-[1.75rem] border"
            >
              <ImageWithFallback
                src={pathway.image}
                alt={pathway.alt}
                className="aspect-[3/2] w-full object-cover object-[center_20%]"
                sizes="(max-width: 767px) 100vw, 50vw"
              />
              <div className="flex flex-1 flex-col p-6 md:p-8">
                <h3 className="text-2xl">{pathway.title}</h3>
                <p className="text-brand-white/85 mt-3 mb-6 leading-relaxed">
                  {pathway.description}
                </p>
                <Button
                  asChild
                  className="bg-brand-accent-light text-brand-dark hover:bg-brand-accent-light/90 mt-auto h-auto w-full justify-between py-3 text-center whitespace-normal sm:w-auto"
                >
                  <Link href={pathway.href}>
                    {pathway.label}
                    <ArrowRight aria-hidden="true" className="h-4 w-4" />
                  </Link>
                </Button>
              </div>
            </article>
          ))}
        </div>
      </MarketingSection>

      {testimonials.length > 0 ? (
        <MarketingSection className="bg-brand-warm">
          <SectionHeading
            eyebrow="Client Experiences"
            title="What's possible when we work together?"
            align="center"
          />
          <div className="mt-10 grid gap-5 md:grid-cols-3">
            {testimonials.map((testimonial, index) => (
              <blockquote
                key={testimonial.id}
                className={`flex h-full flex-col rounded-[1.65rem] border p-7 shadow-[0_18px_45px_rgba(46,31,51,0.06)] ${
                  index === 1 ? "bg-brand-dark text-brand-white" : "bg-background"
                }`}
              >
                <p className="flex-1 text-xl leading-relaxed">{testimonial.quote}</p>
                <footer
                  className={`mt-5 text-sm font-medium ${
                    index === 1 ? "text-brand-white/72" : "text-muted-foreground"
                  }`}
                >
                  — {testimonial.authorName}
                </footer>
              </blockquote>
            ))}
          </div>
        </MarketingSection>
      ) : null}

      <MarketingSection className="bg-background section-divider">
        <SectionHeading
          eyebrow="My approach"
          title="Why choose between rehabilitation, fitness and wellbeing?"
          align="center"
        />
        <div className="mt-10">
          <WellbeingVenn />
        </div>
      </MarketingSection>

      <MarketingSection className="bg-brand-dark text-brand-white">
        <div className="grid items-center gap-10 lg:grid-cols-[0.72fr_1.28fr] lg:gap-14">
          <div className="border-brand-white/10 bg-brand-white/5 mx-auto w-full max-w-sm overflow-hidden rounded-[1.75rem] border p-3 shadow-[0_24px_60px_rgba(0,0,0,0.2)]">
            <div className="aspect-[4/3] overflow-hidden rounded-[1.25rem] lg:aspect-[4/5]">
              <ImageWithFallback
                src="/images/shruti.jpeg"
                alt="Shruti Turner hiking in Patagonia"
                className="h-full w-full object-cover object-[center_62%]"
              />
            </div>
          </div>

          <div>
            <p className="text-brand-accent-light text-xs tracking-[0.28em] uppercase">
              Meet Shruti
            </p>
            <h2 className="mt-4 text-3xl leading-tight md:text-5xl">
              Researcher. Coach. Yoga teacher.
            </h2>
            <p className="text-brand-white/78 mt-5 text-lg leading-relaxed">
              Also rather fond of mountains.
            </p>

            <div className="text-brand-white/85 mt-6 space-y-4 leading-relaxed">
              <p>
                I've spent years studying how people move, researching rehabilitation and helping
                people develop their strength and fitness.
              </p>
              <p>
                I've also spent a fair amount of time figuring out how to do all of that myself
                whilst living with inflammatory arthritis, asthma and hypermobility.
              </p>
              <p>
                I'm endlessly curious about what our bodies can do and particularly interested in
                helping people enjoy doing more of the things that matter to them.
              </p>
            </div>
            <Button
              asChild
              size="lg"
              className="bg-brand-accent-light text-brand-dark hover:bg-brand-accent-light/90 mt-8"
            >
              <Link href="/about">
                A little more about me
                <ArrowRight className="h-4 w-4" />
              </Link>
            </Button>
          </div>
        </div>
      </MarketingSection>

      <PreFooterCtaSection
        compact
        className="-mb-24 [&_a]:h-auto [&_a]:py-3 [&_a]:text-center [&_a]:whitespace-normal"
        title="What's on your list?"
        layout="centered"
        actions={[
          {
            href: "/coaching/enquire",
            label: "Tell me what you're working towards",
            icon: ArrowRight,
          },
          { href: "/coaching", label: "Explore coaching", variant: "secondary" },
        ]}
        description={
          <>
            It might be something you've been thinking about for years or an idea you've only just
            started entertaining.<span className="mt-4 block">I'd love to hear about it.</span>
          </>
        }
      />
    </Layout>
  );
}
