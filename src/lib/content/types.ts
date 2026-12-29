export type EventImageCrop = { x: number; y: number; zoom: number };
export type EventImageCrops = { listing?: EventImageCrop; hero?: EventImageCrop };

export interface SeoContent {
  title: string;
  description?: string;
  keywords?: string;
  canonicalUrl?: string;
}

export interface PageContent {
  slug: string;
  seo: SeoContent;
}

export interface SmallGroupProgrammeWeekContent {
  weekNumber: number;
  title: string;
  focus?: string;
  sessionTitles?: string[];
}

export interface SmallGroupTemplateContent {
  id: string;
  slug: string;
  title: string;
  subtitle?: string;
  shortSummary: string;
  fullDescription?: string;
  longDescription?: string;
  outcomes: string[];
  durationLabel: string;
  durationWeeks?: number;
  cohortSize: number;
  sessionsPerWeek?: number;
  defaultPricePence?: number;
  whoItsFor?: string[];
  equipment?: string[];
  inclusions?: string[];
  weekByWeek?: SmallGroupProgrammeWeekContent[];
}

export type SmallGroupProgrammeContent = SmallGroupTemplateContent;

export interface RetreatRoomOptionContent {
  bathroomType?: "private" | "shared" | null;
  bedSetup?: string;
  id: string;
  label: string;
  description: string;
  type: "shared_twin" | "single" | "shared_private" | "private" | "virtual" | "ticket";
  bookingUnit?: "bed_space" | "whole_room" | "ticket" | "addon" | "online_live_place";
  /** Base units removed from a shared inventory pool for one booking. */
  inventoryUnitsPerBooking?: number;
  guestsIncluded: number;
  guestCountPerUnit?: number;
  allowedGuestCounts?: number[];
  capacity: number;
  availableSpots: number;
  /** Free shared beds in rooms that already have a reservation. */
  sharedBedsInOccupiedRooms?: number;
  earlyBirdPricePence?: number;
  normalPricePence: number;
  ratePlans?: Array<{
    id?: string;
    guestCount: number;
    totalPricePence: number;
    earlyBirdPricePence?: number;
    earlyBirdEndsAt?: string;
    currency?: string;
  }>;
  pricePerPersonPence?: number;
  roomCount?: number;
  depositPence?: number;
  depositRule?: import("@/lib/retreats/pricing").RetreatDepositRuleInput;
  isWaitlistOnly?: boolean;
}

export interface RetreatAddonContent {
  id: string;
  name: string;
  description?: string;
  pricePence: number;
  currency: string;
  availableQuantity: number | null;
  requiresTimeSlot: boolean;
}

export interface RetreatPaymentPlanContent {
  instalments: Array<{
    label: string;
    kind?: "deposit" | "scheduled" | "balance" | "full_payment";
    amountPence?: number;
    percent?: number;
    dueDate?: string;
    dueDaysBeforeStart?: number;
  }>;
}

export interface GlobalContent {
  siteName: string;
  siteTagline: string;
  defaultSeoDescription: string;
  headerNavItems?: Array<{
    label: string;
    href: string;
    children?: Array<{ label: string; href: string }>;
  }>;
  footerNavGroups?: Array<{ title: string; links: Array<{ label: string; href: string }> }>;
}

export interface LegalDocumentContent {
  id: string;
  slug:
    | "terms"
    | "privacy"
    | "cookies"
    | "health-declaration"
    | "refund-policy"
    | "acceptable-use"
    | "coaching-agreement"
    | (string & {});
  title: string;
  version: string;
  effectiveDate?: string;
  body: string;
  seoTitle?: string;
  seoDescription?: string;
}

export interface NewsletterSignupContent {
  slug: string;
  hookText: string;
  formPlaceholder: string;
  buttonLabel: string;
  successMessage: string;
  consentText: string;
  popupTitle?: string;
  popupDescription?: string;
  leadMagnetSlug?: string;
  leadMagnetTitle?: string;
  emailSubject?: string;
  emailPreviewText?: string;
  emailBody?: string;
  deliveryType?: "link" | "inline";
  assetUrl?: string;
}

export interface LeadMagnetContent {
  id: string;
  slug: string;
  title: string;
  hookText: string;
  landingHeadline?: string;
  landingDescription?: string;
  ctaLabel?: string;
  emailSubject: string;
  emailPreviewText?: string;
  emailBody: string;
  deliveryType: "link" | "inline";
  assetUrl?: string;
  active?: boolean;
  startAt?: string;
  endAt?: string;
}

export interface FaqItemContent {
  slug: string;
  question: string;
  answer: string;
  category?: string;
  targetPage?: string;
  targetSection?: string;
  sortOrder?: number;
}

export interface NewsletterTemplateContent {
  slug: string;
  title: string;
  subject: string;
  previewText?: string;
  body: string;
}

export interface BlogPostContent {
  id: string;
  title: string;
  excerpt: string;
  content: string;
  author?: string;
  authors: AuthorProfileContent[];
  /** When the post was first published. */
  date: string;
  /** When the post was last published. */
  updatedAt?: string;
  tags: string[];
  contextualCta?: "coaching" | "newsletter" | "workshop";
  category?: "rehabilitation" | "fitness" | "wellbeing";
  readTime: string;
  coverImage: string;
  coverAlt: string;
  seoTitle?: string;
  seoDescription?: string;
}

export interface AuthorProfileContent {
  id: string;
  slug: string;
  name: string;
  role?: string;
  bio: string;
  avatarImageUrl?: string;
  avatarAlt?: string;
  websiteUrl?: string;
  instagramHandle?: string;
  isGuestContributor?: boolean;
  active?: boolean;
}

export interface ClassDefinitionContent {
  id: string;
  slug: string;
  name: string;
  type: "Yoga" | "Strength" | "HIIT";
  classCategory?: "yoga" | "strength" | "small-group";
  day: string;
  time: string;
  duration: string;
  level: string;
  maxSpaces: number;
  shortDescription: string;
  longDescription: string;
  whatToExpect: string[];
  whoItsFor: string[];
  equipment: string[];
  benefits: string[];
  instructor: string;
  defaultInstructorProfileEntryId?: string;
  seoTitle: string;
  seoDescription: string;
  seoKeywords: string;
}

export interface InstructorProfileContent {
  id: string;
  slug: string;
  name: string;
  headline?: string;
  bio: string;
  credentials: string[];
  specialties: string[];
  avatarImageUrl?: string;
  avatarAlt?: string;
  featuredQuote?: string;
  seoTitle?: string;
  seoDescription?: string;
  active: boolean;
}

export interface TestimonialContent {
  contextLabel?: string;
  approvedPlacements?: import("./testimonial-policy").TestimonialPlacement[];
  id: string;
  quote: string;
  authorName: string;
  featured?: boolean;
}

export interface RetreatTemplateContent {
  eventPage?: import("@/lib/retreats/experience-schema").EventPageContent;
  testimonialIds?: string[];
  id: string;
  slug: string;
  title: string;
  subtitle: string;
  shortDescription: string;
  fullDescription: string;
  atmosphereDescription?: string;
  experienceType?:
    "residential_retreat" | "day_retreat" | "online_workshop" | "in_person_workshop" | "course";
  deliveryMode?: "in_person" | "online_live" | "online_on_demand" | "hybrid";
  durationLabel?: string;
  audienceDescription?: string;
  experienceLevel?: string;
  suitableFor: string[];
  included: string[];
  notIncluded: string[];
  whatToBring?: string[];
  foodAndDrinkDescription?: string;
  schedule: RetreatScheduleDayContent[];
  scheduleMarkdown?: string;
  accommodationDescription?: string;
  imageUrl?: string;
  imageAlt?: string;
  imageFocalPoint?: { x: number; y: number };
  imageCrops?: EventImageCrops;
  gallery?: Array<{
    url: string;
    alt: string;
    caption?: string;
    focalPoint?: { x: number; y: number };
  }>;
  seoTitle?: string;
  seoDescription?: string;
  venueId?: string;
  venueSlug?: string;
}

export interface RetreatVenueContent {
  id?: string;
  slug: string;
  name: string;
  displayLocation: string;
  description?: string;
  address?: string;
  travelInformation?: string;
  facilities?: string[];
  accessibilityNotes?: string;
  addressLine1?: string;
  addressLine2?: string;
  townOrCity?: string;
  region?: string;
  postcode?: string;
  country?: string;
  arrivalInformation?: string;
  travelByTrain?: string;
  travelByCar?: string;
  travelByAir?: string;
  localTransferInformation?: string;
  kitchenAccessDescription?: string;
}

export interface RetreatScheduleDayContent {
  day: string;
  title: string;
  subtitle?: string;
  activities: string[];
}

export interface RetreatInstanceContent {
  id: string;
  templateSlug: string;
  retreatType?: "in_person" | "online";
  timezone?: string;
  startDate: string;
  endDate: string;
  availableSpaces: number;
  totalSpaces: number;
  earlyBirdPrice: number;
  normalPrice: number;
  earlyBirdDeadline: string;
  currency: string;
  roomOptions?: RetreatRoomOptionContent[];
  paymentPlan?: RetreatPaymentPlanContent;
  payInFullDiscountEnabled?: boolean;
  refundNotes?: string;
  onlineJoiningNotes?: string;
  instructorProfileSlugs?: string[];
}

export interface RetreatCombinedContent {
  eventPage?: import("@/lib/retreats/experience-schema").EventPageContent;
  testimonialIds?: string[];
  id: string;
  slug: string;
  title: string;
  subtitle: string;
  location: string;
  imageUrl: string;
  shortDescription: string;
  fullDescription: string;
  atmosphereDescription?: string;
  dates: Array<{
    /** Public projection of the operational booking status; windows are filtered server-side. */
    bookingOpen?: boolean;
    id: string;
    isRecorded?: boolean;
    eventKind?: "residential_retreat" | "day_retreat" | "in_person_workshop" | "online_workshop";
    retreatType?: "in_person" | "online";
    timezone?: string;
    location?: string;
    venueId?: string;
    venueSlug?: string;
    venueName?: string;
    venue?: RetreatVenueContent;
    startDate: string;
    endDate: string;
    availableSpaces: number;
    totalSpaces: number;
    roomOptions: RetreatRoomOptionContent[];
    addons: RetreatAddonContent[];
    paymentPlan?: RetreatPaymentPlanContent;
    paymentPolicy?: "deposit" | "full_payment";
    paymentCopy?: ReturnType<typeof import("@/lib/retreats/stirling").stirlingPaymentCopy>;
    balanceDueAt?: string | null;
    payInFullDiscountEnabled?: boolean;
    refundNotes?: string;
    onlineJoiningNotes?: string;
    instructorProfileSlugs?: string[];
  }>;
  earlyBirdPrice: number;
  earlyBirdDeadline: string;
  normalPrice: number;
  currency: string;
  included: string[];
  notIncluded: string[];
  schedule: RetreatScheduleDayContent[];
  scheduleMarkdown?: string;
  accommodation: string;
  suitableFor: string[];
  experienceType?: RetreatTemplateContent["experienceType"];
  deliveryMode?: RetreatTemplateContent["deliveryMode"];
  durationLabel?: string;
  audienceDescription?: string;
  experienceLevel?: string;
  foodAndDrinkDescription?: string;
  whatToBring?: string[];
  seoTitle?: string;
  seoDescription?: string;
  imageAlt?: string;
  imageFocalPoint?: { x: number; y: number };
  imageCrops?: EventImageCrops;
  gallery?: Array<{
    url: string;
    alt: string;
    caption?: string;
    focalPoint?: { x: number; y: number };
  }>;
  venueId?: string;
  venueSlug?: string;
  venueName?: string;
  venue?: RetreatVenueContent;
}
