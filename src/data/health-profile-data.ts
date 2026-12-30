/* ──────────── Health Profile Data Model ──────────── */

export interface HealthConditionItem {
  key: string;
  label: string;
  hasDetails?: boolean;
  detailsPlaceholder?: string;
}

export interface HealthCategory {
  id: string;
  title: string;
  description: string;
  icon: string; // lucide icon name
  items: HealthConditionItem[];
}

export const HEALTH_CATEGORIES: HealthCategory[] = [
  {
    id: "pain_injury",
    title: "Pain & Injury Sites",
    description:
      "Current or recurring pain, or sites of previous injury that may affect your movement.",
    icon: "body",
    items: [
      { key: "ankle_pain_injury", label: "Ankle" },
      { key: "knee_pain_injury", label: "Knee" },
      { key: "hip_pain_injury", label: "Hip" },
      { key: "back_pain_injury", label: "Back" },
      { key: "neck_pain_injury", label: "Neck" },
      { key: "shoulder_pain_injury", label: "Shoulder" },
      { key: "elbow_pain_injury", label: "Elbow" },
      { key: "wrist_pain_injury", label: "Wrist" },
    ],
  },
  {
    id: "physical",
    title: "Physical Health",
    description: "Conditions that may affect how you move, breathe, or recover.",
    icon: "heart-pulse",
    items: [
      { key: "asthma", label: "Asthma" },
      { key: "low_blood_pressure", label: "Low blood pressure" },
      { key: "high_blood_pressure", label: "High blood pressure" },
      { key: "osteoarthritis", label: "Osteoarthritis" },
      { key: "diabetes", label: "Diabetes" },
      { key: "heart_condition", label: "Heart condition" },
      { key: "pregnant", label: "Pregnant" },
      { key: "postpartum", label: "Postpartum" },
      { key: "diastasis_recti", label: "Diastasis recti" },
      {
        key: "limb_difference",
        label: "Limb difference",
        hasDetails: true,
        detailsPlaceholder: "e.g. below-knee amputation, congenital...",
      },
      {
        key: "autoimmune",
        label: "Autoimmune condition",
        hasDetails: true,
        detailsPlaceholder: "e.g. rheumatoid arthritis, lupus, psoriatic arthritis, MS...",
      },
      {
        key: "physical_other",
        label: "Other physical condition",
        hasDetails: true,
        detailsPlaceholder: "Describe your condition...",
      },
    ],
  },
  {
    id: "mental",
    title: "Mental Health",
    description:
      "Conditions that may affect your energy, focus, or how you experience group settings.",
    icon: "brain",
    items: [
      { key: "ptsd", label: "PTSD" },
      { key: "anxiety", label: "Anxiety" },
      { key: "depression", label: "Depression" },
      { key: "stress_burnout", label: "Stress / burnout" },
      { key: "seasonal_affective_disorder", label: "Seasonal affective disorder (SAD)" },
      {
        key: "mental_other",
        label: "Other",
        hasDetails: true,
        detailsPlaceholder: "Describe if you'd like to...",
      },
    ],
  },
  {
    id: "neurodivergence",
    title: "Neurodivergence",
    description: "This helps Shruti adapt communication, pacing and sensory environment.",
    icon: "sparkles",
    items: [
      { key: "adhd", label: "ADHD" },
      { key: "asd", label: "Autism (ASD)" },
      { key: "bipolar", label: "Bipolar disorder" },
      { key: "bpd", label: "Borderline personality disorder (BPD)" },
      { key: "ds", label: "Down's syndrome" },
      { key: "dyscalculia", label: "Dyscalculia" },
      { key: "dyslexia", label: "Dyslexia" },
      { key: "dyspraxia", label: "Dyspraxia" },
      { key: "epilepsy", label: "Epilepsy" },
      { key: "ocd", label: "OCD" },
      { key: "tourettes", label: "Tourette's syndrome" },
      {
        key: "neuro_other",
        label: "Other",
        hasDetails: true,
        detailsPlaceholder: "Describe if you'd like to...",
      },
    ],
  },
];

export interface HealthProfile {
  declarationStatus: "incomplete" | "none_declared" | "context_declared";
  conditions: Record<string, boolean>;
  details: Record<string, string>;
  tracksFlareCheckIns: boolean;
  additionalNotes: string;
  lastConfirmedAt: string;
  lastUpdated: string;
  needsReview?: boolean;
  reviewRequestedAt?: string | null;
  reviewReason?: "admin_update" | "periodic" | null;
}

export const EMPTY_HEALTH_PROFILE: HealthProfile = {
  declarationStatus: "incomplete",
  conditions: {},
  details: {},
  tracksFlareCheckIns: false,
  additionalNotes: "",
  lastConfirmedAt: "",
  lastUpdated: "",
  needsReview: false,
};

export function normalizeHealthProfile(profile?: Partial<HealthProfile> | null): HealthProfile {
  return {
    ...EMPTY_HEALTH_PROFILE,
    ...profile,
    declarationStatus: profile?.declarationStatus || EMPTY_HEALTH_PROFILE.declarationStatus,
    conditions:
      profile?.conditions && typeof profile.conditions === "object" ? profile.conditions : {},
    details: profile?.details && typeof profile.details === "object" ? profile.details : {},
    tracksFlareCheckIns: Boolean(profile?.tracksFlareCheckIns),
    additionalNotes: profile?.additionalNotes || "",
    lastConfirmedAt: profile?.lastConfirmedAt || "",
    lastUpdated: profile?.lastUpdated || "",
    needsReview: Boolean(profile?.needsReview),
    reviewRequestedAt: profile?.reviewRequestedAt || null,
    reviewReason: profile?.reviewReason || null,
  };
}

export function normalizeHealthProfileApiResponse(payload: unknown): HealthProfile {
  if (payload && typeof payload === "object" && "data" in payload) {
    const data = (payload as { data?: unknown }).data;
    if (data && typeof data === "object") {
      return normalizeHealthProfile(data as Partial<HealthProfile>);
    }
  }

  return normalizeHealthProfile(
    payload && typeof payload === "object" ? (payload as Partial<HealthProfile>) : null
  );
}
