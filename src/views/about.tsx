"use client";

import { useEffect, useState } from "react";
import { ArrowRight, BookOpen, Dumbbell, Heart, MessageCircle, Youtube } from "lucide-react";
import { Layout } from "@/components/layout";
import { ImageWithFallback } from "@/components/figma/ImageWithFallback";
import {
  EditorialHero,
  MarketingSection,
  PreFooterCtaSection,
  PullQuote,
  SectionHeading,
} from "@/components/marketing/sections";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";

const foundations = [
  {
    title: "Research",
    body: "My background in biomedical engineering, biomechanics and rehabilitation has taught me to ask questions, examine evidence and be comfortable with the answer being ‘it depends’.",
    icon: BookOpen,
  },
  {
    title: "Coaching and teaching",
    body: "Strength and conditioning, personal training and yoga give me a wonderfully varied collection of tools to help people move, learn and challenge themselves.",
    icon: Dumbbell,
  },
  {
    title: "Lived experience",
    body: "Managing my health alongside academia, corporate work, shift work and self-employment has given me a healthy appreciation for how complicated following seemingly straightforward advice can be.",
    icon: Heart,
  },
] as const;

const qualificationGroups = [
  {
    value: "research-rehabilitation",
    title: "Research & Rehabilitation",
    items: [
      "PhD Rehabilitation, Imperial College London",
      "MSc Biomedical Engineering, University of Southampton",
    ],
  },
  {
    value: "fitness-coaching",
    title: "Fitness & Coaching",
    items: [
      "Level 4 Strength & Conditioning",
      "Level 3 Personal Trainer",
      "Specialist courses: Level 3s Exercise Referral, Pre/Post Natal; Level 4s Nutrition for Athletic Performance, Low Back Pain, Obesity, Diabetes",
    ],
  },
  {
    value: "yoga-wellbeing",
    title: "Yoga & Wellbeing",
    items: [
      "200 hours Vinyasa Yoga",
      "200 hours Yin Yang Yoga",
      "60 hours Trauma Informed Yoga",
      "300 hours Yoga (specialist modules in neuroscience and anatomy - in progress)",
    ],
  },
] as const;

const meetShrutiParagraphs = [
  "I'm a strength and conditioning coach, personal trainer and yoga teacher with a PhD in Rehabilitation.",
  "I'm also rather fond of hiking, travelling, lifting weights, trying new activities and asking an excessive number of questions.",
  "I'm interested in how we can use movement and exercise to improve our quality of life, whatever that happens to mean to each of us.",
  "For me, that includes being able to disappear into the mountains for several days with a backpack. For someone else, it might mean enjoying a round of golf, getting down onto the floor with their grandchildren or having the energy to go out after work.",
  "I think they're all equally worthwhile reasons to train.",
  "If you'd like to hear a little more about how I got here, I'll let the video do the talking.",
] as const;

export function AboutPage() {
  const [isIntroVideoPlaying, setIsIntroVideoPlaying] = useState(false);
  useEffect(() => {
    return () => setIsIntroVideoPlaying(false);
  }, []);

  return (
    <Layout>
      <EditorialHero
        eyebrow="Hello, I'm Shruti."
        size="compact"
        title={
          <>
            I'm fascinated by{" "}
            <span className="text-brand-accent-light">what our bodies can do.</span>
          </>
        }
        description={
          <div className="space-y-4">
            <p>
              How we move, how we adapt, why some things feel incredibly difficult one day and
              surprisingly manageable the next.
            </p>
            <p>
              I've spent much of my academic and professional life exploring those questions. I've
              also had plenty of opportunities to explore them personally.
            </p>
          </div>
        }
        primaryCta={{ href: "/coaching", label: "Explore coaching" }}
        secondaryCta={{ href: "/retreats", label: "Retreats & workshops" }}
        stats={[
          { value: "PhD", label: "Rehabilitation" },
          { value: "Personal Trainer", label: "Strength & Conditioning Coach" },
          { value: "Trauma Informed", label: "Yoga Teacher" },
        ]}
        aside={
          <div className="relative mx-auto max-w-xl">
            <div className="border-brand-white/10 bg-brand-white/8 overflow-hidden rounded-4xl border p-3 shadow-[0_30px_80px_rgba(0,0,0,0.28)]">
              <div className="aspect-4/3 overflow-hidden rounded-[1.45rem] lg:aspect-4/5">
                <ImageWithFallback
                  src="/images/shruti.jpeg"
                  alt="Shruti Turner smiling while hiking in Patagonia"
                  className="h-full w-full object-cover object-[center_62%]"
                />
              </div>
            </div>
          </div>
        }
      />

      <MarketingSection className="section-wash">
        <div className="grid gap-10 lg:grid-cols-[1.08fr_0.92fr] lg:items-center lg:gap-12">
          <div className="max-w-3xl">
            <h2 className="text-3xl leading-tight md:text-4xl lg:text-[2.75rem]">
              A little about me.
            </h2>
            <div className="text-muted-foreground mt-6 space-y-4 text-base leading-relaxed md:text-lg">
              {meetShrutiParagraphs.map((paragraph) => (
                <p key={paragraph}>{paragraph}</p>
              ))}
            </div>
          </div>
          <div className="border-brand-dark/10 bg-brand-dark aspect-video overflow-hidden rounded-[1.75rem] border shadow-[0_24px_60px_rgba(46,31,51,0.12)]">
            {isIntroVideoPlaying ? (
              <iframe
                src="https://www.youtube-nocookie.com/embed/XYOTSf6EIek?autoplay=1"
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
                data-youtube-id="XYOTSf6EIek"
                onClick={() => setIsIntroVideoPlaying(true)}
              >
                <ImageWithFallback
                  src="https://i.ytimg.com/vi/XYOTSf6EIek/maxresdefault.jpg"
                  alt=""
                  className="h-full w-full object-cover"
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
        </div>
      </MarketingSection>

      <MarketingSection className="bg-brand-warm">
        <div className="mx-auto max-w-3xl">
          <SectionHeading title="Things got a little complicated during my PhD." />
          <div className="text-muted-foreground mt-7 space-y-5 leading-relaxed">
            <p>
              Whilst completing my PhD in Rehabilitation, I was diagnosed with psoriatic arthritis.
            </p>
            <p>Given what I was researching at the time, the irony wasn't entirely lost on me.</p>
            <p>
              In my twenties, I found myself needing help with some of the most ordinary parts of my
              day. Getting dressed, getting up from the toilet and even eating could be difficult.
            </p>
            <p>
              The active, adventurous life I'd imagined for myself suddenly felt a very long way
              away.
            </p>
            <p>
              I've since spent a considerable amount of time working out how to live and train with
              inflammatory arthritis, hypermobility and asthma.
            </p>
            <p>
              I've tried pushing through. I've tried being overly cautious. I've had successes,
              setbacks and plenty of occasions when I've had to rethink what I was doing.
            </p>
          </div>
        </div>
        <div className="mx-auto mt-10 grid max-w-5xl items-center gap-8 md:grid-cols-2">
          <ImageWithFallback
            src="/images/shruti-patagonia-hiking.jpeg"
            alt="Shruti hiking up a snowy slope on the O Trek in Torres del Paine, Patagonia"
            className="aspect-square w-full rounded-[1.75rem] object-cover"
          />
          <div className="text-muted-foreground space-y-5 leading-relaxed">
            <p>
              In November 2025, I completed the multiday O Trek in Torres del Paine, Patagonia, with
              my husband.
            </p>
            <p>
              I'm incredibly proud of that. I'm also very aware that there are still days when
              preparing dinner feels like a considerable physical achievement.
            </p>
            <p>Both are part of my experience.</p>
            <p>
              It's one of the reasons I'm so interested in helping people build their physical
              capabilities whilst appreciating everything else that's happening in their lives.
            </p>
          </div>
        </div>
      </MarketingSection>
      <MarketingSection className="section-divider">
        <SectionHeading
          title="How that translates into coaching."
          description="My approach is influenced by three things."
          align="center"
        />
        <div className="mt-10 grid gap-5 md:grid-cols-3">
          {foundations.map((item) => {
            const Icon = item.icon;
            return (
              <article
                key={item.title}
                className="border-brand-dark/10 bg-background rounded-[1.55rem] border p-6 shadow-[0_18px_40px_rgba(46,31,51,0.05)]"
              >
                <div className="bg-brand-accent/10 text-brand-accent flex h-11 w-11 items-center justify-center rounded-2xl">
                  <Icon className="h-5 w-5" aria-hidden="true" />
                </div>
                <h3 className="mt-5 text-2xl">{item.title}</h3>
                <p className="text-muted-foreground mt-3 leading-relaxed">{item.body}</p>
              </article>
            );
          })}
        </div>
        <div className="mx-auto mt-8 max-w-3xl">
          <PullQuote
            quote="Evidence does not replace lived experience. It changes the questions you know to ask."
            attribution="Shruti Turner"
          />
        </div>
      </MarketingSection>
      <MarketingSection className="bg-brand-warm" contentClassName="max-w-3xl">
        <SectionHeading title="One of my favourite parts of this job?" />
        <div className="text-muted-foreground mt-7 space-y-5 leading-relaxed">
          <p>Watching someone do something they didn't think they could.</p>
          <p>
            Sometimes it's lifting a weight they'd previously walked straight past. Sometimes it's
            returning to an activity they've missed or realising they know how to adjust their own
            training.
          </p>
          <p>
            I particularly enjoy the moment someone starts asking whether they could try something a
            little more challenging.
          </p>
          <p>That's usually a rather lovely conversation to have.</p>
        </div>
      </MarketingSection>
      <MarketingSection className="section-divider">
        <SectionHeading
          title="If you'd like to see the qualifications."
          description="I've always enjoyed learning. As you might gather from the list below."
          align="center"
        />
        <Accordion type="single" collapsible className="mx-auto mt-10 max-w-3xl">
          {qualificationGroups.map((group) => (
            <AccordionItem
              key={group.value}
              value={group.value}
              className="border-brand-dark/10 bg-background mb-3 rounded-[1.2rem] border px-5 shadow-[0_12px_30px_rgba(46,31,51,0.04)]"
            >
              <AccordionTrigger className="text-xl hover:no-underline">
                {group.title}
              </AccordionTrigger>
              <AccordionContent>
                <ul className="text-muted-foreground list-disc space-y-3 pb-1 pl-5 leading-relaxed">
                  {group.items.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              </AccordionContent>
            </AccordionItem>
          ))}
        </Accordion>
      </MarketingSection>

      <PreFooterCtaSection
        compact
        className="-mb-24"
        title="Enough about me. What about you?"
        description="I'd love to hear what you're working towards, what you enjoy and what you'd like to be able to do more of."
        actions={[
          {
            href: "/coaching/enquire",
            label: "Tell me about your goals",
            icon: MessageCircle,
            iconPosition: "start",
          },
          {
            href: "/coaching",
            label: "Explore ways to work together",
            icon: ArrowRight,
            variant: "secondary",
          },
        ]}
      />

      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: JSON.stringify({
            "@context": "https://schema.org",
            "@type": "Person",
            name: "Shruti Turner",
            url: "https://shrutiturner.co.uk",
            sameAs: [
              "https://instagram.com/shrutiturner",
              "https://facebook.com/profile.php?id=61556124191934",
            ],
            jobTitle: "Personal Trainer and Yoga Teacher",
            description:
              "Personal movement and fitness coach bringing together biomechanics research, rehabilitation, fitness, wellbeing and lived experience.",
            knowsAbout: [
              "Biomechanics",
              "Rehabilitation",
              "Personal Training",
              "Adaptive Yoga",
              "Strength Training",
              "Pain Science",
              "Hypermobility",
            ],
            hasCredential: [
              {
                "@type": "EducationalOccupationalCredential",
                credentialCategory: "degree",
                name: "PhD Rehabilitation, Imperial College London",
              },
              {
                "@type": "EducationalOccupationalCredential",
                credentialCategory: "degree",
                name: "MSc Biomedical Engineering, University of Southampton",
              },
              {
                "@type": "EducationalOccupationalCredential",
                credentialCategory: "certificate",
                name: "Level 4 Strength & Conditioning",
              },
              {
                "@type": "EducationalOccupationalCredential",
                credentialCategory: "certificate",
                name: "Level 3 Personal Trainer",
              },
              {
                "@type": "EducationalOccupationalCredential",
                credentialCategory: "certificate",
                name: "Specialist courses: Level 3s Exercise Referral, Pre/Post Natal; Level 4s Nutrition for Athletic Performance, Low Back Pain, Obesity, Diabetes",
              },
              {
                "@type": "EducationalOccupationalCredential",
                credentialCategory: "certificate",
                name: "200 hours Vinyasa Yoga",
              },
              {
                "@type": "EducationalOccupationalCredential",
                credentialCategory: "certificate",
                name: "200 hours Yin Yang Yoga",
              },
              {
                "@type": "EducationalOccupationalCredential",
                credentialCategory: "certificate",
                name: "60 hours Trauma Informed Yoga",
              },
              {
                "@type": "EducationalOccupationalCredential",
                credentialCategory: "certificate",
                name: "300 hours Yoga (specialist modules in neuroscience and anatomy - in progress)",
              },
            ],
          }),
        }}
      />
    </Layout>
  );
}
