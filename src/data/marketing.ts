export type CoachingOfferKey =
  | "guided_accountability"
  | "independent_training_plan"
  | "guided_training_plan"
  | "one_to_one_coaching";

export type CoachingTierId = CoachingOfferKey;

export type CoachingPurchaseModel = "application_required";

export type CoachingSupportLevel = "accountability" | "programme" | "guided" | "high";

export type CoachingApplicationPayloadTier = "personal_programme" | "coached_plan" | "coaching";

export interface CoachingTierMarketing {
  id: CoachingTierId;
  applicationTier: CoachingApplicationPayloadTier;
  name: string;
  tagline: string;
  description: string;
  bestFor: string;
  whatItIs: string;
  priceLabel: string;
  priceNote: string;
  supportLevel: CoachingSupportLevel;
  purchaseModel: CoachingPurchaseModel;
  ctaHref: string;
  ctaLabel: string;
  features: string[];
  boundaries: string[];
  expectedNextStep: string;
  active: boolean;
}

export const coachingTiers: CoachingTierMarketing[] = [
  {
    id: "guided_accountability",
    applicationTier: "personal_programme",
    name: "Guided Accountability",
    tagline: "Regular guidance for training around real life",
    description:
      "For people already exercising who want guidance, accountability and support navigating training around real life.",
    bestFor:
      "People already exercising who want guidance, accountability and support navigating training around real life.",
    whatItIs:
      "Regular check-ins and guidance to help you reflect, adapt and structure your training week.",
    priceLabel: "£70 / month",
    priceNote: "Enquire before payment",
    supportLevel: "accountability",
    purchaseModel: "application_required",
    ctaHref: "/coaching/enquire",
    ctaLabel: "Enquire First",
    features: [
      "Weekly check-in via app",
      "Guidance around training structure and recovery",
      "Space to reflect and ask questions",
    ],
    boundaries: [
      "Does not include a tailored training programme",
      "Does not include nutrition guidance",
    ],
    expectedNextStep: "Start with an enquiry so Shruti can understand fit and boundaries.",
    active: false,
  },
  {
    id: "independent_training_plan",
    applicationTier: "personal_programme",
    name: "Monthly Support",
    tagline: "Monthly review & coaching",
    description: "For people who are happy working independently between planned reviews.",
    bestFor: "People who are happy working independently between planned reviews.",
    whatItIs: "A personalised training programme with a monthly review and coaching call.",
    priceLabel: "£95 / month",
    priceNote: "Enquire before payment",
    supportLevel: "programme",
    purchaseModel: "application_required",
    ctaHref: "/coaching/enquire",
    ctaLabel: "Enquire First",
    features: [
      "Personalised training programme across your week",
      "Monthly programme review and updates",
      "30-minute coaching call with Shruti each month",
      "Check-in and feedback through Everfit",
      "Exercise comments for questions or feedback between reviews",
    ],
    boundaries: ["Does not include weekly review", "Does not include nutrition guidance"],
    expectedNextStep:
      "Enquire with your training context, equipment, preferences and health considerations.",
    active: true,
  },
  {
    id: "guided_training_plan",
    applicationTier: "coached_plan",
    name: "Weekly Support",
    tagline: "Weekly review & coaching",
    description: "For people who want more regular review, feedback and support as they train.",
    bestFor: "People who want more regular review, feedback and support as they train.",
    whatItIs:
      "A personalised home or gym training programme with weekly review and ongoing progression support.",
    priceLabel: "£130 / month",
    priceNote: "Enquire before payment",
    supportLevel: "guided",
    purchaseModel: "application_required",
    ctaHref: "/coaching/enquire",
    ctaLabel: "Enquire First",
    features: [
      "Personalised training programme across your week",
      "Weekly programme review and updates",
      "30-minute coaching call with Shruti each month",
      "Check-in and feedback through Everfit",
      "Exercise comments for questions or feedback between reviews",
      "Nutrition guidance",
    ],
    boundaries: ["Does not include ongoing 1:1 messaging access"],
    expectedNextStep:
      "Enquire with your goals, health context, support needs, availability and expectations.",
    active: true,
  },
  {
    id: "one_to_one_coaching",
    applicationTier: "coaching",
    name: "1:1 Coaching",
    tagline: "Responsive, collaborative coaching",
    description:
      "For people wanting high-support coaching for navigating training, nutrition, health and real life together.",
    bestFor:
      "People wanting high-support coaching for navigating training, nutrition, health and real life together.",
    whatItIs:
      "Ongoing collaborative coaching support designed around your body, goals, lifestyle and capacity.",
    priceLabel: "£180 / month",
    priceNote: "Enquire before payment",
    supportLevel: "high",
    purchaseModel: "application_required",
    ctaHref: "/coaching/enquire",
    ctaLabel: "Enquire First",
    features: [
      "Personalised training programme across your week",
      "I’ll adjust your programme as things change, so you don’t have to wait for your next review.",
      "30-minute coaching call with Shruti each month",
      "Check-in and feedback through Everfit",
      "Ongoing direct messaging through Everfit, typically answered within 24 hours",
      "Nutrition guidance",
      "More collaborative planning and adaptation",
    ],
    boundaries: ["Coaching is not emergency, crisis, medical or rehabilitation care"],
    expectedNextStep:
      "Enquire with your health context, call availability and messaging expectations.",
    active: true,
  },
];

export const allCoachingTiers = coachingTiers;
export const activeCoachingTiers = coachingTiers.filter((tier) => tier.active);
