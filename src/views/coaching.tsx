"use client";

import Link from "next/link";
import { ArrowRight, Check, MessageCircle, Youtube } from "lucide-react";
import { ImageWithFallback } from "@/components/figma/ImageWithFallback";
import { Layout } from "@/components/layout";
import { MobileStickyLink } from "@/components/mobile-sticky-link";
import {
  MarketingSection,
  PreFooterCtaSection,
  SectionHeading,
} from "@/components/marketing/sections";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { Button } from "@/components/ui/button";
import { useState } from "react";
import { TestimonialQuotes } from "@/components/testimonial-quotes";
import type { TestimonialContent } from "@/lib/content/types";

const coachingFit = [
  {
    title: "Enjoying the adventure",
    description:
      "You've booked a walking or skiing holiday and would quite like to enjoy the last day as much as the first.",
    image: "/images/shruti-outdoor-training.jpeg",
  },
  {
    title: "Getting stronger",
    description:
      "You're already training but feel a little stuck. You'd like to improve your technique, progress your lifts or try something new.",
    image: "/images/shruti-gym-training.jpeg",
  },
  {
    title: "Getting back to it",
    description:
      "An injury, illness or change in circumstances has interrupted your training and you're working out how to build things back up.",
    image: "/images/shruti-yoga-warrior.jpeg",
  },
  {
    title: "Looking after your future self",
    description:
      "You'd like to develop the strength, fitness and mobility to keep doing the things you enjoy as you get older.",
    image: "/images/shruti-coaching.jpeg",
  },
];
const workingTogether = [
  {
    step: "01",
    title: "Let's have a chat.",
    description:
      "We'll spend 30 minutes talking about what you'd like to achieve, what you're currently doing, what you enjoy and anything else that might influence your training.",
  },
  {
    step: "02",
    title: "I'll put your programme together.",
    description:
      "Your training will reflect your goals, experience, available equipment, preferences and the time you realistically have.",
  },
  {
    step: "03",
    title: "We'll see how you get on.",
    description:
      "We'll review your progress, talk through your experiences and decide when to challenge you further, change direction or give something a little more time.",
  },
];
const marketingTiers = [
  {
    name: "Monthly Coaching",
    analyticsPlan: "monthly",
    subtitle: "Monthly review & coaching",
    bestFor:
      "You're happy training independently and would like a clear programme, a monthly review and someone to ask when questions crop up.",
    price: "£95/month",
    features: [
      "Monthly programme review and updates.",
      "Exercise comments for questions or feedback between reviews.",
    ],
  },
  {
    name: "Weekly Coaching",
    analyticsPlan: "weekly",
    subtitle: "Weekly review & coaching",
    bestFor:
      "You'd appreciate a little more regular feedback, particularly as you build your training, work towards a goal or navigate a busy schedule.",
    price: "£130/month",
    features: [
      "Weekly programme review and updates.",
      "Exercise comments for questions or feedback between reviews.",
      "Nutrition guidance.",
    ],
  },
  {
    name: "Responsive Coaching",
    analyticsPlan: "one_to_one",
    subtitle: "Responsive, collaborative coaching",
    bestFor:
      "You'd like to work closely together, with more frequent conversations and the flexibility to make changes as things happen.",
    price: "£180/month",
    features: [
      "Reactive programme adjustments as your needs change.",
      "Ongoing direct messaging through Everfit, typically answered within 24 hours.",
      "Nutrition guidance.",
      "More collaborative planning and adaptation.",
    ],
  },
] as const;

const sharedFoundations = [
  "A personalised training programme.",
  "A 30-minute coaching call each month.",
  "Exercise demonstrations, guidance and alternatives.",
  "Feedback and check-ins through Everfit.",
  "Programme reviews and progressions.",
  "Opportunities to ask questions and understand your training.",
];
const cancellation =
  "Coaching is billed monthly after the consultation, agreement and payment. Cancellation requires one month's notice; depending on your billing date, the next payment after notice may be your final payment.";
const faqs = [
  {
    question: "How do I know which level of support is right for me?",
    answer:
      "You do not need to decide before enquiring. The 30-minute consultation gives us space to understand what you need and recommend the most suitable level of support.",
  },
  {
    question: "Do I need to be a beginner?",
    answer:
      "Not at all. You might be exploring exercise for the first time, returning after a break or looking to progress something you've been doing for years.",
  },
  {
    question: "Do I need to have an injury or health condition?",
    answer:
      "No. My background in rehabilitation informs how I coach everyone, whatever their starting point.",
  },
  {
    question: "Do I need a gym membership?",
    answer:
      "We'll discuss where you enjoy training and what equipment you have access to, then consider what's appropriate for your goals.",
  },
  {
    question: "Can I work towards a specific goal?",
    answer:
      "Absolutely. Tell me what you're hoping to achieve and we'll discuss how I can help, including whether I'm the right person to support you.",
  },
  {
    question: "What if my circumstances change?",
    answer:
      "Tell me. We can review what's happening, what you can realistically manage and whether your training needs to change.",
  },
  { question: "Is there a minimum commitment?", answer: cancellation },
  {
    question: "Can I purchase coaching immediately?",
    answer:
      "I'd like us to have a conversation first. It gives us both the opportunity to ask questions, explore what you're looking for and decide whether working together feels like a good fit.\n\nYour initial 30-minute consultation is complimentary, and there's no obligation to continue.",
  },
] as const;

export function CoachingPage({ testimonials = [] }: { testimonials?: TestimonialContent[] }) {
  const [activeBenefit, setActiveBenefit] = useState(0);
  const [isIntroVideoPlaying, setIsIntroVideoPlaying] = useState(false);

  return (
    <Layout>
      <section className="bg-brand-dark relative isolate overflow-hidden px-4 py-16 text-white md:py-24">
        <ImageWithFallback
          src="/images/shruti-paddleboarding.jpeg"
          alt=""
          preload
          fetchPriority="high"
          sizes="100vw"
          className="absolute inset-0 -z-20 h-full w-full object-cover object-[center_25%]"
        />
        <div aria-hidden="true" className="absolute inset-0 -z-10 bg-black/65" />
        <div className="mx-auto max-w-4xl py-8 text-center">
          <p className="text-brand-accent-light text-sm tracking-widest uppercase">
            Online personal coaching
          </p>
          <h1 className="mt-5 text-4xl leading-tight sm:text-5xl lg:text-6xl">
            Let's find out what you're capable of.
          </h1>
          <div className="mx-auto mt-6 max-w-2xl space-y-4 text-lg leading-relaxed text-white/90">
            <p>
              Getting stronger, improving your fitness or working towards a particular goal can be
              incredibly rewarding.
            </p>
            <p>
              Figuring out what to do, how often to do it and whether you're making progress can be
              a little less enjoyable.
            </p>
            <p>That's where I come in.</p>
          </div>
          <div className="mt-8 flex flex-col justify-center gap-4 sm:flex-row">
            <Button
              asChild
              size="lg"
              className="bg-brand-accent-light text-brand-dark hover:bg-brand-accent-light/90"
            >
              <Link href="/coaching/enquire" data-hero-cta>
                Enquire about coaching <ArrowRight aria-hidden="true" className="h-4 w-4" />
              </Link>
            </Button>
            <Button
              asChild
              size="lg"
              variant="outline"
              className="border-white/40 bg-black/25 text-white hover:bg-black/50 hover:text-white"
            >
              <a href="#support-levels">Explore coaching options</a>
            </Button>
          </div>
        </div>
      </section>

      <MarketingSection compact id="is-coaching-right" className="section-wash">
        <SectionHeading
          title="What would you like to work towards?"
          description="Some people come to me with a very specific goal. Others know they'd like to feel fitter or stronger but haven't quite worked out what that looks like yet."
          align="center"
        />
        <div className="mt-10 grid gap-4 sm:grid-cols-2 xl:flex">
          {coachingFit.map((item, index) => (
            <article
              key={item.title}
              className={`bg-brand-dark relative isolate min-w-0 overflow-hidden rounded-[1.75rem] text-white motion-reduce:transition-none xl:h-[28rem] xl:basis-0 xl:transition-[flex-grow] xl:duration-700 xl:ease-in-out ${activeBenefit === index ? "xl:grow-[2]" : "xl:grow"}`}
            >
              <ImageWithFallback
                src={item.image}
                alt=""
                loading="lazy"
                className="absolute inset-0 -z-20 h-full w-full object-cover"
                sizes="(max-width: 768px) 100vw, 50vw"
              />
              <div
                aria-hidden="true"
                className="absolute inset-0 -z-10 bg-gradient-to-t from-black/95 via-black/65 to-black/20"
              />
              <h3>
                <button
                  type="button"
                  aria-pressed={activeBenefit === index}
                  onMouseEnter={() => setActiveBenefit(index)}
                  onFocus={() => setActiveBenefit(index)}
                  onClick={() => setActiveBenefit(index)}
                  className="flex min-h-64 w-full flex-col justify-end p-6 text-left text-2xl focus-visible:outline-2 focus-visible:outline-offset-[-6px] focus-visible:outline-white xl:h-full xl:justify-start"
                >
                  <span className="mt-8 xl:absolute xl:inset-x-6 xl:bottom-44">{item.title}</span>
                </button>
              </h3>
              <p
                className={`px-6 pb-6 text-base leading-relaxed motion-reduce:transition-none xl:absolute xl:bottom-0 xl:w-[min(26rem,100%)] xl:transition-opacity xl:duration-200 ${activeBenefit === index ? "xl:opacity-100 xl:delay-500" : "xl:opacity-0"}`}
              >
                {item.description}
              </p>
            </article>
          ))}
        </div>
        <p className="mt-8 text-center text-lg">
          Whatever brings you here, we'll start with what's important to you.
        </p>
      </MarketingSection>
      <MarketingSection compact className="section-divider" contentClassName="max-w-3xl">
        <SectionHeading title="What you're actually getting when you work with me." />
        <div className="mt-6 space-y-4 text-lg leading-relaxed">
          <p>A training programme is part of it, of course.</p>
          <p>
            But I think some of the most valuable coaching happens in the conversations around that
            programme.
          </p>
          <p className="text-brand-accent border-brand-accent border-l-2 pl-5 font-medium">
            Why are we doing this exercise? Could I lift a little heavier? What should I do if I've
            missed a week? How do I know whether something is working?
          </p>
          <p>
            I want you to feel comfortable asking questions, challenging my suggestions and telling
            me when something doesn't feel quite right.
          </p>
          <p>
            The more we understand about how you respond to training, the better we can make it work
            for you.
          </p>
        </div>
      </MarketingSection>

      {testimonials.length > 0 && (
        <MarketingSection compact contentClassName="max-w-7xl">
          <TestimonialQuotes testimonials={testimonials} title="What coaching clients say" />
        </MarketingSection>
      )}

      <MarketingSection compact className="section-wash">
        <div className="bg-background grid items-center gap-6 rounded-[2rem] border p-5 sm:grid-cols-[minmax(0,0.6fr)_minmax(0,1.4fr)] md:gap-10 md:p-8">
          <ImageWithFallback
            src="/images/shruti-coaching.jpeg"
            alt="Shruti outdoors beside the water"
            className="aspect-[4/3] w-full rounded-[1.5rem] object-cover"
            sizes="(max-width: 639px) 100vw, 350px"
          />
          <div>
            <h2 className="text-3xl md:text-4xl">
              A little about the person writing your programme.
            </h2>
            <div className="text-muted-foreground mt-4 space-y-4 leading-relaxed">
              <p>
                My PhD in Rehabilitation and background in biomechanics inform how I think about
                movement. My training in strength and conditioning, personal training and yoga gives
                us plenty of ways to put that knowledge into practice.
              </p>
              <p>
                Living with inflammatory arthritis, asthma and hypermobility has also given me
                plenty of opportunities to put my own advice to the test.
              </p>
              <p>
                I enjoy a challenge. I also quite like having enough energy left afterwards to enjoy
                the rest of my day.
              </p>
              <p>I suspect I'm not alone in that.</p>
            </div>
            <Button asChild variant="outline" className="mt-6">
              <Link href="/about">
                Meet Shruti
                <ArrowRight aria-hidden="true" className="h-4 w-4" />
              </Link>
            </Button>
          </div>
        </div>
      </MarketingSection>

      <MarketingSection compact className="section-divider">
        <div className="mx-auto max-w-6xl">
          <div>
            <SectionHeading title="Working together" />
            <ol className="mt-9 grid gap-5 md:grid-cols-3">
              {workingTogether.map((item) => (
                <li
                  key={item.step}
                  className="border-brand-dark/10 bg-background grid gap-4 rounded-[1.55rem] border p-5"
                >
                  <span className="bg-brand-accent text-brand-white flex h-11 w-11 items-center justify-center rounded-full text-sm">
                    {item.step}
                  </span>
                  <div>
                    <h3 className="text-xl">{item.title}</h3>
                    <p className="text-muted-foreground mt-2 text-sm leading-relaxed">
                      {item.description}
                    </p>
                  </div>
                </li>
              ))}
            </ol>
          </div>
        </div>
      </MarketingSection>

      <MarketingSection
        compact
        className="section-divider"
        contentClassName="max-w-7xl rounded-[2rem] bg-brand-dark p-7 text-white md:p-12"
      >
        <SectionHeading
          eyebrow="Included in every plan"
          eyebrowClassName="text-white/80"
          title="Whichever option you choose, you'll work directly with me."
          align="center"
        />
        <ul className="mx-auto mt-10 grid max-w-4xl gap-4 md:grid-cols-2">
          {sharedFoundations.map((item) => (
            <li
              key={item}
              className="flex items-start gap-3 rounded-[1.25rem] border border-white/15 bg-white/5 p-5"
            >
              <Check
                className="text-brand-accent-light mt-0.5 h-5 w-5 shrink-0"
                aria-hidden="true"
              />
              <span className="leading-relaxed text-white/90">{item}</span>
            </li>
          ))}
        </ul>
      </MarketingSection>

      <MarketingSection
        compact
        id="support-levels"
        className="section-wash"
        contentClassName="max-w-7xl"
      >
        <SectionHeading
          eyebrow="Levels of support"
          title="How often would you like us to check in?"
          align="center"
        />
        <div className="text-muted-foreground mx-auto mt-5 max-w-3xl space-y-4 text-center text-lg leading-relaxed">
          <p>
            All coaching takes place online and starts with a complimentary 30-minute consultation.
            There's no obligation to continue, and you don't need to have chosen an option before we
            chat.
          </p>
          <p>
            Every option includes a personalised training programme, a monthly 30-minute coaching
            call and direct feedback from me through Everfit.
          </p>
        </div>
        <div className="mt-12 grid gap-6 lg:grid-cols-3">
          {marketingTiers.map((tier) => (
            <article
              key={tier.name}
              className="border-brand-dark/10 bg-background relative flex flex-col rounded-[1.9rem] border-2 p-7 shadow-[0_20px_50px_rgba(46,31,51,0.06)]"
            >
              <h3 className="text-3xl">{tier.name}</h3>
              <p className="text-brand-accent mt-2 font-medium">{tier.subtitle}</p>
              <p className="text-muted-foreground mt-4 min-h-16 text-sm leading-relaxed">
                {tier.bestFor}
              </p>
              <p className="mt-6 text-3xl">{tier.price}</p>
              <p className="text-muted-foreground mt-2 text-xs">Consultation before payment</p>
              <p className="text-muted-foreground mt-5 text-sm">Everything above, with:</p>
              <ul className="mt-4 flex-1 space-y-3">
                {tier.features.map((feature) => (
                  <li key={feature} className="flex items-start gap-3 text-sm">
                    <Check className="text-brand-accent mt-0.5 h-4 w-4 shrink-0" />
                    <span className="text-muted-foreground">{feature}</span>
                  </li>
                ))}
              </ul>
              <Button asChild size="lg" className="mt-7 h-auto py-3 text-center whitespace-normal">
                <Link href="/coaching/enquire" data-analytics-plan={tier.analyticsPlan}>
                  <MessageCircle className="h-4 w-4" />
                  Enquire about coaching
                </Link>
              </Button>
            </article>
          ))}
        </div>
        <p className="text-muted-foreground mx-auto mt-8 max-w-3xl text-center text-sm leading-relaxed">
          {cancellation}
        </p>
      </MarketingSection>
      <MarketingSection compact className="section-wash" contentClassName="max-w-4xl">
        <div className="marketing-panel overflow-hidden rounded-[2rem] p-3">
          <div className="aspect-video overflow-hidden rounded-[1.45rem]">
            {isIntroVideoPlaying ? (
              <iframe
                src="https://www.youtube-nocookie.com/embed/aJdsV7oZMdQ?autoplay=1"
                title="How coaching works with Shruti Turner"
                className="h-full w-full"
                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                referrerPolicy="strict-origin-when-cross-origin"
                allowFullScreen
              />
            ) : (
              <button
                type="button"
                className="group relative h-full w-full cursor-pointer"
                aria-label="Play video explaining how coaching works"
                data-youtube-id="aJdsV7oZMdQ"
                onClick={() => setIsIntroVideoPlaying(true)}
              >
                <ImageWithFallback
                  src="https://i.ytimg.com/vi/aJdsV7oZMdQ/maxresdefault.jpg"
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
          <div className="p-5 md:p-6">
            <h2 className="mt-3 text-2xl">Your training, all in one place.</h2>
            <div className="text-muted-foreground mt-3 space-y-3 leading-relaxed">
              <p>
                I use Everfit to share your programme, demonstrate exercises, keep track of your
                progress and receive your feedback.
              </p>
              <p>You'll be working with me. The app just helps us keep everything organised.</p>
            </div>
          </div>
        </div>
      </MarketingSection>

      <MarketingSection compact className="section-divider" contentClassName="max-w-4xl">
        <SectionHeading
          eyebrow="Common questions"
          title="The useful details, when you need them."
          description="If your question is not covered here, bring it to the consultation."
          align="center"
        />
        <Accordion type="single" collapsible className="mt-10 rounded-[1.75rem] border px-6">
          {faqs.map((faq, index) => (
            <AccordionItem key={faq.question} value={`faq-${index}`}>
              <AccordionTrigger className="py-6 text-left text-lg">{faq.question}</AccordionTrigger>
              <AccordionContent className="text-muted-foreground max-w-3xl leading-relaxed whitespace-pre-line">
                {faq.answer}
              </AccordionContent>
            </AccordionItem>
          ))}
        </Accordion>
      </MarketingSection>

      <PreFooterCtaSection
        eyebrow="Start a conversation"
        title="Shall we have a chat?"
        description="Tell me what you'd like to achieve, what you're curious about or what you've been finding difficult. We'll take it from there."
        layout="centered"
        actions={[
          {
            href: "/coaching/enquire",
            label: "Enquire about coaching",
            icon: ArrowRight,
          },
        ]}
      />
      <MobileStickyLink href="/coaching/enquire" label="Enquire about coaching" />
    </Layout>
  );
}
