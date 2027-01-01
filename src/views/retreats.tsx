"use client";

import { TestimonialQuotes } from "@/components/testimonial-quotes";
import type { TestimonialContent } from "@/lib/content/types";

import Link from "next/link";
import { useState } from "react";
import { ArrowRight, CalendarDays, Clock3, MapPin, MonitorPlay } from "lucide-react";
import { Layout } from "@/components/layout";
import { ImageWithFallback } from "@/components/figma/ImageWithFallback";
import {
  EditorialHero,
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
import { getRetreatCardImageSrc, getRetreatImageStyle } from "@/lib/retreats/images";
import { getEffectiveRetreatRatePricePence } from "@/lib/retreats/pricing";
import {
  getPlacesLabel,
  getRetreatCardDateLabels,
  getWorkshopWhen,
  getRetreatRoomRatePlans,
  getRetreatStartingPrice,
} from "@/lib/retreats/presentation";
import type { FaqItemContent, RetreatCombinedContent } from "@/lib/content/types";

interface RetreatsPageProps {
  /** When prices were worked out, so the server and the browser show the same ones. */
  now: number;
  testimonials?: TestimonialContent[];
  retreats?: RetreatCombinedContent[];
  faqs?: FaqItemContent[];
}

const DEFAULT_RETREAT_FAQS: FaqItemContent[] = [
  {
    slug: "faq-retreats-experience",
    question: "Do I need previous yoga or fitness experience?",
    answer:
      "No previous experience is needed unless a particular event says otherwise. I'll offer different options throughout our movement practices.",
    sortOrder: 10,
  },
  {
    slug: "faq-retreats-adapt",
    question: "What if I want to sit something out?",
    answer:
      "You're very welcome to. You might decide to try a different option, take a break or enjoy some time to yourself.",
    sortOrder: 20,
  },
  {
    slug: "faq-retreats-solo",
    question: "Can I come on my own?",
    answer: "Absolutely. You're welcome to join independently or bring someone along.",
    sortOrder: 25,
  },
  {
    slug: "faq-retreats-accessibility",
    question: "Are your retreats accessible?",
    answer:
      "Accessibility varies between venues. Please have a look at the individual event information or get in touch so we can talk through what you need.",
    sortOrder: 30,
  },
  {
    slug: "faq-retreats-formats",
    question: "What’s the difference between a retreat and an online workshop?",
    answer:
      "Retreats are small-group, in-person experiences with more time to step away from everyday life. They combine movement and wellbeing with food, rest and time to slow down, with a mixture of guided sessions and space to do as much or as little as you need. Online workshops are focused live sessions you can join from home. We spend a few hours exploring a particular theme through movement, discussion and practical ideas you can take into everyday life.",
    sortOrder: 40,
  },
  {
    slug: "faq-retreats-included",
    question: "What is included in the price?",
    answer:
      "It depends on the experience. Each event page clearly lists what is included, such as live teaching, resources, accommodation or meals, before you book.",
    sortOrder: 50,
  },
  {
    slug: "faq-retreats-cancellation",
    question: "What happens if I need to cancel?",
    answer:
      "Cancellation terms vary by experience and are shown before checkout. You can also review the refund policy before booking or contact me if your circumstances change.",
    sortOrder: 60,
  },
];

const RETREAT_PRINCIPLES = [
  {
    title: "Movement you can make your own.",
    image: "/images/shruti-yoga-warrior.jpeg",
    description:
      "Options to challenge yourself, try something unfamiliar or take things a little easier.",
  },
  {
    title: "Something to think about.",
    image: "/images/shruti-gym-training.jpeg",
    description:
      "Research, philosophy and questions that might have you reconsidering things you've always taken for granted.",
  },
  {
    title: "Interesting company.",
    image: "/images/shruti-coaching.jpeg",
    description:
      "Small groups, different perspectives and opportunities to share as much or as little as you like.",
  },
  {
    title: "Time that's yours.",
    image: "/images/shruti-hiking-selfie.jpeg",
    description: "Sometimes the most useful thing you can do is give yourself an afternoon off.",
  },
] as const;

export function RetreatsPage({ retreats, now, faqs, testimonials = [] }: RetreatsPageProps) {
  const [activePrinciple, setActivePrinciple] = useState(0);
  const retreatData = retreats ?? [];
  const retreatFaqs = faqs && faqs.length > 0 ? faqs : DEFAULT_RETREAT_FAQS;

  const formatMoney = (pence: number, currency: string) =>
    new Intl.NumberFormat("en-GB", {
      style: "currency",
      currency,
      minimumFractionDigits: pence % 100 === 0 ? 0 : 2,
      maximumFractionDigits: 2,
    }).format(pence / 100);

  const getFormatLabel = (
    retreat: RetreatCombinedContent,
    date: RetreatCombinedContent["dates"][number]
  ) => {
    if (date.eventKind === "online_workshop" || date.retreatType === "online") {
      return "Live online";
    }
    if (retreat.deliveryMode === "online_on_demand") return "Online";
    if (retreat.deliveryMode === "hybrid") return "Hybrid";
    if (
      date.eventKind === "residential_retreat" ||
      retreat.experienceType === "residential_retreat"
    )
      return "Residential retreat";
    if (date.eventKind === "day_retreat" || retreat.experienceType === "day_retreat")
      return "Day retreat";
    if (date.eventKind === "in_person_workshop" || retreat.experienceType === "in_person_workshop")
      return "In-person workshop";
    return "In person";
  };

  const getDurationLabel = (retreat: RetreatCombinedContent) => {
    const label = retreat.durationLabel || "";
    const onlineHours = label.match(/^([\d.]+)-hour online workshop$/i);
    if (onlineHours) return `${onlineHours[1]} hours`;
    return label;
  };
  const eventCards = retreatData
    .flatMap((retreat) => retreat.dates.map((date) => ({ retreat, date })))
    .sort(
      (left, right) =>
        new Date(left.date.startDate).getTime() - new Date(right.date.startDate).getTime() ||
        left.date.id.localeCompare(right.date.id)
    );

  const isWorkshop = (card: (typeof eventCards)[number]) => {
    const kind = card.date.eventKind || card.retreat.experienceType;
    return kind
      ? !["residential_retreat", "day_retreat"].includes(kind)
      : card.date.retreatType === "online" ||
          card.retreat.deliveryMode === "online_live" ||
          card.retreat.deliveryMode === "online_on_demand";
  };
  const eventGroups = [
    {
      id: "retreats",
      title: "A little time away.",
      eyebrow: "Retreats",
      description:
        "Leave the usual routine behind for a few days of movement, good food, interesting company and time to spend however you please.",
      cards: eventCards.filter((card) => !isWorkshop(card)),
    },
    {
      id: "workshops",
      title: "Something to get you thinking.",
      eyebrow: "Workshops",
      description:
        "Small-group workshops combining movement, science, philosophy and conversation. We take a theme, explore it from different perspectives and consider what it might mean in our own lives.",
      cards: eventCards.filter(isWorkshop),
    },
  ];

  return (
    <Layout>
      <EditorialHero
        eyebrow="Retreats & workshops"
        size="compact"
        title={
          <>
            Time to move, think, ask questions and occasionally{" "}
            <span className="text-brand-accent-light">do absolutely nothing.</span>
          </>
        }
        description={
          <div className="space-y-4">
            <p>
              I love teaching movement. I also love the conversations that happen before, during and
              after a class.
            </p>
            <p>My retreats and workshops give us a little more time for both.</p>
          </div>
        }
        primaryCta={{ href: "#retreats", label: "Explore retreats" }}
        secondaryCta={{ href: "#workshops", label: "Explore workshops" }}
        aside={
          <div className="border-brand-white/10 bg-brand-white/8 mx-auto max-w-xl overflow-hidden rounded-4xl border p-3 shadow-[0_30px_80px_rgba(0,0,0,0.28)]">
            <div className="aspect-4/3 overflow-hidden rounded-[1.45rem]">
              <ImageWithFallback
                src="/images/shruti-coaching.jpeg"
                alt="Shruti Turner moving outdoors beside the sea"
                className="h-full w-full object-cover"
                preload
                sizes="(max-width: 1024px) 100vw, 42vw"
              />
            </div>
          </div>
        }
      />

      {eventGroups.map((group) => (
        <MarketingSection
          compact
          key={group.id}
          id={group.id}
          className={
            group.id === "retreats" ? "section-wash scroll-mt-24" : "bg-brand-warm/40 scroll-mt-24"
          }
          contentClassName="max-w-7xl"
        >
          <SectionHeading
            eyebrow={group.eyebrow}
            title={group.title}
            description={group.description}
          />

          <div
            className={
              group.cards.length === 1 ? "mt-10 grid gap-7" : "mt-10 grid gap-7 md:grid-cols-2"
            }
          >
            {group.cards.map(({ retreat, date }) => {
              const startingPrice = getRetreatStartingPrice(
                date,
                retreat.normalPrice * 100,
                new Date(now)
              );
              const dateLabels = getRetreatCardDateLabels(
                date.startDate,
                date.endDate,
                date.timezone
              );
              const isLiveWorkshop = date.eventKind === "online_workshop";
              const workshopWhen = isLiveWorkshop
                ? getWorkshopWhen(date.startDate, date.endDate, date.timezone)
                : null;
              const isOnline =
                retreat.deliveryMode === "online_live" ||
                retreat.deliveryMode === "online_on_demand" ||
                date.retreatType === "online";
              const ticket =
                date.eventKind === "online_workshop" && date.roomOptions.length === 1
                  ? date.roomOptions[0]
                  : undefined;
              const rates = ticket ? getRetreatRoomRatePlans(ticket) : [];
              const one = rates.find((rate) => rate.guestCount === 1);
              const two = rates.find((rate) => rate.guestCount === 2);
              const placesLabel = getPlacesLabel(date);
              const LocationIcon = isOnline ? MonitorPlay : MapPin;
              return (
                <article
                  key={`${retreat.id}-${date.id}`}
                  aria-labelledby={`retreat-title-${retreat.slug}-${date.id}`}
                  className={`border-brand-dark/10 bg-background flex h-full flex-col overflow-hidden rounded-3xl border shadow-[0_22px_55px_rgba(46,31,51,0.06)] ${group.cards.length === 1 ? "md:grid md:grid-cols-2" : ""}`}
                >
                  <div
                    className={`relative aspect-video shrink-0 overflow-hidden ${group.cards.length === 1 ? "md:aspect-auto md:h-104" : ""}`}
                  >
                    <ImageWithFallback
                      src={getRetreatCardImageSrc(retreat)}
                      alt={retreat.imageAlt || retreat.title}
                      className="h-full w-full object-cover"
                      style={getRetreatImageStyle(
                        getRetreatCardImageSrc(retreat),
                        retreat.imageFocalPoint,
                        retreat.imageCrops,
                        "listing"
                      )}
                      sizes="(max-width: 767px) 100vw, (max-width: 1280px) 50vw, 640px"
                    />
                    <span className="bg-background text-foreground absolute bottom-4 left-4 rounded-full px-3 py-1.5 text-xs font-medium shadow-sm">
                      {getFormatLabel(retreat, date)}
                    </span>
                    {placesLabel ? (
                      <span className="bg-brand-dark text-brand-white absolute right-4 bottom-4 rounded-full px-3 py-1.5 text-xs font-medium shadow-sm">
                        {placesLabel}
                      </span>
                    ) : null}
                  </div>
                  <div className="flex flex-1 flex-col p-6">
                    <h3
                      id={`retreat-title-${retreat.slug}-${date.id}`}
                      className="text-2xl leading-tight text-balance"
                    >
                      {retreat.title}
                    </h3>
                    <p className="text-muted-foreground mt-3 text-sm leading-relaxed">
                      {retreat.eventPage?.cardSummary || retreat.subtitle}
                    </p>
                    <dl className="mt-5 space-y-3 text-sm">
                      <div className="flex gap-3">
                        <dt>
                          <CalendarDays
                            aria-hidden="true"
                            className="text-primary mt-0.5 h-4 w-4"
                          />
                          <span className="sr-only">Dates and times</span>
                        </dt>
                        <dd>
                          <p className="font-medium">
                            {workshopWhen?.date || dateLabels?.dateLabel || "Dates to be announced"}
                          </p>
                          {dateLabels ? (
                            <p className="text-muted-foreground mt-1 text-xs">
                              {workshopWhen?.time || dateLabels.timeLabel}
                            </p>
                          ) : null}
                        </dd>
                      </div>
                      <div className="flex gap-3">
                        <dt>
                          <LocationIcon
                            aria-hidden="true"
                            className="text-primary mt-0.5 h-4 w-4"
                          />
                          <span className="sr-only">Location</span>
                        </dt>
                        <dd>
                          {isOnline ? (
                            "Online, from home"
                          ) : (
                            <>
                              {date.venueName ||
                                date.location ||
                                retreat.venueName ||
                                retreat.location}
                              {date.venueName &&
                              date.location &&
                              date.venueName !== date.location ? (
                                <span className="text-muted-foreground"> · {date.location}</span>
                              ) : null}
                            </>
                          )}
                        </dd>
                      </div>
                      {getDurationLabel(retreat) ? (
                        <div className="flex gap-3">
                          <dt>
                            <Clock3 aria-hidden="true" className="text-primary mt-0.5 h-4 w-4" />
                            <span className="sr-only">Duration</span>
                          </dt>
                          <dd>{getDurationLabel(retreat)}</dd>
                        </div>
                      ) : null}
                    </dl>

                    <div className="mt-auto pt-6">
                      <div className="border-brand-dark/10 border-t pt-5">
                        {one &&
                        two &&
                        ticket &&
                        Math.min(date.availableSpaces, ticket.availableSpots) >= 2 ? (
                          <p className="text-xl font-semibold">
                            {formatMoney(
                              getEffectiveRetreatRatePricePence(one, new Date(now)),
                              retreat.currency
                            )}{" "}
                            for one |{" "}
                            {formatMoney(
                              getEffectiveRetreatRatePricePence(two, new Date(now)),
                              retreat.currency
                            )}{" "}
                            for two
                          </p>
                        ) : (
                          <p className="flex items-baseline gap-2">
                            {startingPrice.isFromPrice ? (
                              <span className="text-muted-foreground text-sm">From</span>
                            ) : null}
                            <span className="text-2xl font-semibold">
                              {formatMoney(startingPrice.lowestPricePence, retreat.currency)}
                            </span>
                            {startingPrice.perPerson ? (
                              <span className="text-muted-foreground text-sm">per person</span>
                            ) : null}
                          </p>
                        )}
                      </div>
                      <Button asChild className="mt-4 min-h-11 w-full justify-between rounded-lg">
                        <Link
                          href={`/retreats/${retreat.slug}?date=${encodeURIComponent(date.id)}`}
                        >
                          {retreat.eventPage?.cardLinkLabel ||
                            (isWorkshop({ retreat, date })
                              ? "Explore the workshop"
                              : "Explore the retreat")}
                          <ArrowRight aria-hidden="true" className="h-4 w-4" />
                        </Link>
                      </Button>
                    </div>
                  </div>
                </article>
              );
            })}
            {group.cards.length === 0 ? (
              <div className="border-brand-dark/10 bg-background rounded-[1.75rem] border p-8 md:col-span-2">
                <h3 className="text-2xl">New {group.id} are being planned.</h3>
                <p className="text-muted-foreground mt-3 leading-relaxed">
                  Join the mailing list to hear when new retreat and workshop dates are announced.
                </p>
                <Button asChild variant="link" className="mt-5 h-auto p-0">
                  <Link href="/subscribe">
                    Join the mailing list
                    <ArrowRight className="h-4 w-4" />
                  </Link>
                </Button>
              </div>
            ) : null}
          </div>
        </MarketingSection>
      ))}

      <MarketingSection
        compact
        className="section-wash section-divider"
        contentClassName="max-w-7xl"
      >
        <SectionHeading
          eyebrow="Why join me"
          title="What can you expect?"
          description="I take the planning of these experiences quite seriously. I don't expect you to take yourself quite so seriously whilst you're there."
        />
        <div
          className="mt-10 grid gap-4 sm:grid-cols-2 lg:flex"
          aria-label="Why join a retreat or workshop"
        >
          {RETREAT_PRINCIPLES.map((principle, index) => (
            <button
              key={principle.title}
              type="button"
              aria-pressed={activePrinciple === index}
              onMouseEnter={() => setActivePrinciple(index)}
              onFocus={() => setActivePrinciple(index)}
              onClick={() => setActivePrinciple(index)}
              className={`focus-visible:outline-brand-accent relative isolate flex min-h-80 min-w-0 flex-col justify-end overflow-hidden rounded-[1.75rem] p-6 text-left text-white focus-visible:outline-2 focus-visible:outline-offset-4 motion-reduce:transition-none lg:h-112 lg:basis-0 lg:transition-[flex-grow] lg:duration-500 ${activePrinciple === index ? "lg:grow-2" : "lg:grow"}`}
            >
              <ImageWithFallback
                src={principle.image}
                alt=""
                loading="lazy"
                sizes="(max-width: 1024px) 100vw, 50vw"
                className="absolute inset-0 -z-20 h-full w-full object-cover"
              />
              <span
                aria-hidden="true"
                className="absolute inset-0 -z-10 bg-linear-to-t from-black/90 via-black/35 to-black/20"
              />
              <span>
                <span
                  className={`mb-4 block leading-relaxed ${activePrinciple === index ? "" : "lg:hidden"}`}
                >
                  {principle.description}
                </span>
                <span className="block text-2xl leading-tight font-semibold lg:text-xl xl:text-2xl">
                  {principle.title}
                </span>
              </span>
            </button>
          ))}
        </div>
      </MarketingSection>

      {testimonials.length ? (
        <MarketingSection compact contentClassName="max-w-7xl">
          <TestimonialQuotes title="What's it like to join me?" testimonials={testimonials} />
        </MarketingSection>
      ) : null}
      <MarketingSection compact className="bg-brand-warm" contentClassName="max-w-4xl">
        <SectionHeading eyebrow="Questions" title="Useful details before you book" align="center" />
        <Accordion type="single" collapsible className="mt-10 rounded-[1.75rem] border px-6">
          {retreatFaqs.map((faq, index) => (
            <AccordionItem key={faq.slug} value={`faq-${index}`}>
              <AccordionTrigger className="py-6 text-left text-lg">{faq.question}</AccordionTrigger>
              <AccordionContent className="text-muted-foreground max-w-3xl leading-relaxed">
                {faq.answer}
              </AccordionContent>
            </AccordionItem>
          ))}
        </Accordion>
      </MarketingSection>

      <PreFooterCtaSection
        title="Can't make these dates?"
        description="I share upcoming retreats and workshops through my newsletter, alongside personal reflections, practical coaching ideas and the occasional research rabbit hole."
        layout="centered"
        compact
        actions={[
          {
            href: "/subscribe",
            label: "Keep me posted",
            icon: ArrowRight,
          },
        ]}
      />

      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: JSON.stringify({
            "@context": "https://schema.org",
            "@type": "FAQPage",
            mainEntity: retreatFaqs.map((faq) => ({
              "@type": "Question",
              name: faq.question,
              acceptedAnswer: {
                "@type": "Answer",
                text: faq.answer,
              },
            })),
          }),
        }}
      />
    </Layout>
  );
}
