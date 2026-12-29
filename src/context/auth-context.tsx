import {
  createContext,
  useContext,
  useState,
  ReactNode,
  useCallback,
  useEffect,
  useRef,
} from "react";
import { signOut as nextAuthSignOut, useSession } from "next-auth/react";
import { isStaffAdminRole } from "@/lib/authz/roles";
import type { HealthDeclarationStatusDto, OnboardingStateDto } from "@/lib/api/types";
import {
  CURRENT_HEALTH_DATA_CONSENT_VERSION,
  CURRENT_HEALTH_WAIVER_VERSION,
  CURRENT_TERMS_VERSION,
} from "@/data/legal-documents";
import { getApiErrorMessage, isApiSuccess } from "@/lib/api/client";

/* ──────────── Types ──────────── */

export interface UserProfile {
  id: string;
  firstName: string;
  lastName: string;
  email: string;
  avatarInitials: string;
  joinedDate: string;
  isOnboarded: boolean;
  hasHealthProfile: boolean;
  healthDeclarationStatus: HealthDeclarationStatusDto;
  healthDeclarationLastConfirmedAt: string;
  healthDeclarationNeedsReview: boolean;
  tracksFlareCheckIns: boolean;
  dob: string | null;
  gender: string | null;
  ethnicity: string | null;
  timezone: string;
  dateFormat: string;
  hasAgreedToTerms: boolean;
  hasAgreedToHealth: boolean;
  termsAgreedAt: string | null;
  healthAgreedAt: string | null;
  acceptedTermsVersion: string | null;
  acceptedHealthWaiverVersion: string | null;
  currentTermsVersion: string;
  currentHealthWaiverVersion: string;
  needsTermsReacceptance: boolean;
  needsHealthWaiverReacceptance: boolean;
  hasConsentedToHealthData: boolean;
  healthDataConsentedAt: string | null;
  acceptedHealthDataConsentVersion: string | null;
  currentHealthDataConsentVersion: string;
  needsHealthDataConsentRefresh: boolean;
  heardAboutSource: string | null;
  heardAboutDetail: string | null;
  onboarding: OnboardingStateDto;
}

export interface AuthState {
  authStatus: "loading" | "authenticated" | "unauthenticated";
  isProfileLoading: boolean;
  isSigningOut: boolean;
  isAuthenticated: boolean;
  user: UserProfile | null;
  /** Whether the current user has instructor/admin access */
  isAdmin: boolean;
}

interface AuthContextValue extends AuthState {
  logout: () => Promise<void>;
  completeOnboarding: () => Promise<void>;
  acceptTermsAndHealth: (terms: boolean, health: boolean) => Promise<void>;
  acceptHealthDataConsent: () => Promise<void>;
  saveOnboardingSource: (source: string, detail?: string) => Promise<void>;
  refreshAccountProfile: () => Promise<AccountAndReferralResponse | null>;
}

export const AuthContext = createContext<AuthContextValue | null>(null);

type AccountAndReferralResponse = {
  profile?: {
    firstName?: string | null;
    lastName?: string | null;
    hasHealthProfile?: boolean;
    healthDeclarationStatus?: HealthDeclarationStatusDto;
    healthDeclarationLastConfirmedAt?: string;
    healthDeclarationNeedsReview?: boolean;
    tracksFlareCheckIns?: boolean;
    dob?: string | null;
    gender?: string | null;
    ethnicity?: string | null;
    timezone?: string;
    dateFormat?: string;
    isOnboarded?: boolean;
    hasAgreedToTerms?: boolean;
    hasAgreedToHealth?: boolean;
    termsAgreedAt?: string | null;
    healthAgreedAt?: string | null;
    acceptedTermsVersion?: string | null;
    acceptedHealthWaiverVersion?: string | null;
    currentTermsVersion?: string;
    currentHealthWaiverVersion?: string;
    needsTermsReacceptance?: boolean;
    needsHealthWaiverReacceptance?: boolean;
    hasConsentedToHealthData?: boolean;
    healthDataConsentedAt?: string | null;
    acceptedHealthDataConsentVersion?: string | null;
    currentHealthDataConsentVersion?: string;
    needsHealthDataConsentRefresh?: boolean;
    heardAboutSource?: string | null;
    heardAboutDetail?: string | null;
    onboarding?: OnboardingStateDto;
  };
};

/* ──────────── Defaults ──────────── */

/** Instructor / admin mock user */
const MOCK_ADMIN_USER: UserProfile = {
  id: "admin_001",
  firstName: "Shruti",
  lastName: "Turner",
  email: "shruti@shrutiturner.co.uk",
  avatarInitials: "ST",
  joinedDate: "2024-01-01",
  isOnboarded: true,
  hasHealthProfile: true,
  healthDeclarationStatus: "context_declared",
  healthDeclarationLastConfirmedAt: "",
  healthDeclarationNeedsReview: false,
  tracksFlareCheckIns: false,
  dob: "1978-03-22",
  gender: "Female",
  ethnicity: "White",
  timezone: "Europe/London",
  dateFormat: "DD/MM/YYYY",
  hasAgreedToTerms: true,
  hasAgreedToHealth: true,
  termsAgreedAt: null,
  healthAgreedAt: null,
  acceptedTermsVersion: CURRENT_TERMS_VERSION,
  acceptedHealthWaiverVersion: CURRENT_HEALTH_WAIVER_VERSION,
  currentTermsVersion: CURRENT_TERMS_VERSION,
  currentHealthWaiverVersion: CURRENT_HEALTH_WAIVER_VERSION,
  needsTermsReacceptance: false,
  needsHealthWaiverReacceptance: false,
  hasConsentedToHealthData: true,
  healthDataConsentedAt: null,
  acceptedHealthDataConsentVersion: CURRENT_HEALTH_DATA_CONSENT_VERSION,
  currentHealthDataConsentVersion: CURRENT_HEALTH_DATA_CONSENT_VERSION,
  needsHealthDataConsentRefresh: false,
  heardAboutSource: null,
  heardAboutDetail: null,
  onboarding: {
    isComplete: true,
    checklistComplete: true,
    nextStep: "complete",
    missingSteps: [],
  },
};

function buildAvatarInitials(firstName: string, lastName: string, fallback?: string) {
  const fromNames = `${firstName[0] || ""}${lastName[0] || ""}`.toUpperCase();
  if (fromNames) return fromNames;
  return (fallback || "?").slice(0, 2).toUpperCase();
}

function splitName(name: string | null | undefined) {
  const trimmed = (name || "").trim();
  if (!trimmed) return { firstName: "", lastName: "" };
  const [firstName, ...rest] = trimmed.split(/\s+/);
  return { firstName, lastName: rest.join(" ") };
}

/* ──────────── Provider ──────────── */

export function AuthProvider({ children }: { children: ReactNode }) {
  const { data: session, status: authStatus } = useSession();
  const isAuthenticated = authStatus === "authenticated" && Boolean(session?.user);
  const isAdmin = isStaffAdminRole(session?.user?.role);
  const sessionUserId = session?.user?.id || "";
  const sessionUserEmail = session?.user?.email || "";
  const sessionUserName = session?.user?.name || "";
  const hydratedUserIdRef = useRef<string>("");
  const [isProfileLoading, setIsProfileLoading] = useState(false);
  const [isSigningOut, setIsSigningOut] = useState(false);
  const [user, setUser] = useState<UserProfile | null>(null);

  /**
   * Asks the server to refresh this member's subscription from Stripe. Nothing in the UI reads the
   * response; it runs in the background as a safety net for remaining memberships.
   */
  const syncMembership = useCallback(async () => {
    await fetch("/api/me/membership", { cache: "no-store" }).catch(() => null);
  }, []);

  const resetLocalState = useCallback(() => {
    setIsProfileLoading(false);
    setUser(null);
  }, []);

  const refreshAccountProfile = useCallback(async () => {
    try {
      const res = await fetch("/api/me", { cache: "no-store" });
      if (!res.ok) return null;
      const payload = (await res.json().catch(() => null)) as unknown;
      if (!isApiSuccess<AccountAndReferralResponse>(payload)) return null;
      const data = payload.data;

      setUser((prev) =>
        prev
          ? {
              ...prev,
              firstName: data.profile?.firstName || prev.firstName,
              lastName: data.profile?.lastName || prev.lastName,
              dob: data.profile?.dob || null,
              gender: data.profile?.gender || null,
              ethnicity: data.profile?.ethnicity || null,
              timezone: data.profile?.timezone || prev.timezone,
              dateFormat: data.profile?.dateFormat || prev.dateFormat,
              isOnboarded: data.profile?.isOnboarded ?? prev.isOnboarded,
              hasHealthProfile: data.profile?.hasHealthProfile ?? prev.hasHealthProfile,
              healthDeclarationStatus:
                data.profile?.healthDeclarationStatus ?? prev.healthDeclarationStatus,
              healthDeclarationLastConfirmedAt:
                data.profile?.healthDeclarationLastConfirmedAt ??
                prev.healthDeclarationLastConfirmedAt,
              healthDeclarationNeedsReview:
                data.profile?.healthDeclarationNeedsReview ?? prev.healthDeclarationNeedsReview,
              tracksFlareCheckIns: data.profile?.tracksFlareCheckIns ?? prev.tracksFlareCheckIns,
              hasAgreedToTerms: data.profile?.hasAgreedToTerms ?? prev.hasAgreedToTerms,
              hasAgreedToHealth: data.profile?.hasAgreedToHealth ?? prev.hasAgreedToHealth,
              termsAgreedAt: data.profile?.termsAgreedAt ?? prev.termsAgreedAt,
              healthAgreedAt: data.profile?.healthAgreedAt ?? prev.healthAgreedAt,
              acceptedTermsVersion: data.profile?.acceptedTermsVersion ?? prev.acceptedTermsVersion,
              acceptedHealthWaiverVersion:
                data.profile?.acceptedHealthWaiverVersion ?? prev.acceptedHealthWaiverVersion,
              currentTermsVersion: data.profile?.currentTermsVersion ?? prev.currentTermsVersion,
              currentHealthWaiverVersion:
                data.profile?.currentHealthWaiverVersion ?? prev.currentHealthWaiverVersion,
              needsTermsReacceptance:
                data.profile?.needsTermsReacceptance ?? prev.needsTermsReacceptance,
              needsHealthWaiverReacceptance:
                data.profile?.needsHealthWaiverReacceptance ?? prev.needsHealthWaiverReacceptance,
              hasConsentedToHealthData:
                data.profile?.hasConsentedToHealthData ?? prev.hasConsentedToHealthData,
              healthDataConsentedAt:
                data.profile?.healthDataConsentedAt ?? prev.healthDataConsentedAt,
              acceptedHealthDataConsentVersion:
                data.profile?.acceptedHealthDataConsentVersion ??
                prev.acceptedHealthDataConsentVersion,
              currentHealthDataConsentVersion:
                data.profile?.currentHealthDataConsentVersion ??
                prev.currentHealthDataConsentVersion,
              needsHealthDataConsentRefresh:
                data.profile?.needsHealthDataConsentRefresh ?? prev.needsHealthDataConsentRefresh,
              heardAboutSource: data.profile?.heardAboutSource ?? prev.heardAboutSource,
              heardAboutDetail: data.profile?.heardAboutDetail ?? prev.heardAboutDetail,
              onboarding: data.profile?.onboarding ?? prev.onboarding,
            }
          : prev
      );
      return data;
    } catch {
      // Keep existing state when refresh fails.
      return null;
    }
  }, []);

  useEffect(() => {
    if (authStatus === "loading") return;
    if (!isAuthenticated || !sessionUserId) {
      hydratedUserIdRef.current = "";
      resetLocalState();
      return;
    }

    const email = sessionUserEmail.toLowerCase();
    const fullName = sessionUserName;
    const { firstName, lastName } = splitName(fullName);
    const initials = buildAvatarInitials(firstName, lastName, sessionUserEmail || undefined);
    const userSwitched = hydratedUserIdRef.current !== sessionUserId;

    if (isAdmin) {
      setIsProfileLoading(false);
      hydratedUserIdRef.current = sessionUserId;
      setUser({
        ...MOCK_ADMIN_USER,
        id: sessionUserId,
        email,
        firstName: firstName || MOCK_ADMIN_USER.firstName,
        lastName: lastName || MOCK_ADMIN_USER.lastName,
        avatarInitials: initials,
      });
      return;
    }

    if (userSwitched) {
      setIsProfileLoading(true);
      setUser({
        id: sessionUserId,
        firstName: firstName || "Member",
        lastName: lastName || "",
        email,
        avatarInitials: initials,
        joinedDate: "",
        isOnboarded: false,
        hasHealthProfile: false,
        healthDeclarationStatus: "incomplete",
        healthDeclarationLastConfirmedAt: "",
        healthDeclarationNeedsReview: false,
        tracksFlareCheckIns: false,
        dob: null,
        gender: null,
        ethnicity: null,
        timezone: "Europe/London",
        dateFormat: "DD/MM/YYYY",
        hasAgreedToTerms: false,
        hasAgreedToHealth: false,
        termsAgreedAt: null,
        healthAgreedAt: null,
        acceptedTermsVersion: null,
        acceptedHealthWaiverVersion: null,
        currentTermsVersion: CURRENT_TERMS_VERSION,
        currentHealthWaiverVersion: CURRENT_HEALTH_WAIVER_VERSION,
        needsTermsReacceptance: true,
        needsHealthWaiverReacceptance: true,
        hasConsentedToHealthData: false,
        healthDataConsentedAt: null,
        acceptedHealthDataConsentVersion: null,
        currentHealthDataConsentVersion: CURRENT_HEALTH_DATA_CONSENT_VERSION,
        needsHealthDataConsentRefresh: true,
        heardAboutSource: null,
        heardAboutDetail: null,
        onboarding: {
          isComplete: false,
          checklistComplete: false,
          nextStep: "profile",
          missingSteps: ["profile", "legal", "source", "health"],
        },
      });
    } else {
      // Keep existing UI stable on non-user-switch refreshes.
      setIsProfileLoading(false);
    }

    if (userSwitched) {
      void refreshAccountProfile().finally(() => {
        hydratedUserIdRef.current = sessionUserId;
        setIsProfileLoading(false);
      });
    } else {
      void refreshAccountProfile();
    }
    void syncMembership();
  }, [
    authStatus,
    isAdmin,
    isAuthenticated,
    refreshAccountProfile,
    resetLocalState,
    sessionUserEmail,
    sessionUserId,
    sessionUserName,
    syncMembership,
  ]);

  const logout = useCallback(async () => {
    setIsSigningOut(true);
    try {
      await nextAuthSignOut({ redirect: false });
      resetLocalState();
      if (typeof window !== "undefined") {
        window.location.replace("/");
      }
    } finally {
      setIsSigningOut(false);
    }
  }, [resetLocalState]);

  const completeOnboarding = useCallback(async () => {
    setUser((prev) =>
      prev
        ? {
            ...prev,
            isOnboarded: true,
            onboarding: {
              isComplete: true,
              checklistComplete: true,
              nextStep: "complete",
              missingSteps: [],
            },
          }
        : prev
    );
    await fetch("/api/me", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ isOnboarded: true }),
    }).catch(() => null);
  }, []);

  const acceptTermsAndHealth = useCallback(async (terms: boolean, health: boolean) => {
    const response = await fetch("/api/me", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        hasAgreedToTerms: terms || undefined,
        hasAgreedToHealth: health || undefined,
      }),
    });
    if (!response.ok) {
      const payload = (await response.json().catch(() => null)) as unknown;
      throw new Error(getApiErrorMessage(payload, "Failed to update legal agreements."));
    }

    const payload = (await response.json().catch(() => null)) as unknown;
    const data = isApiSuccess<{
      profile?: {
        hasAgreedToTerms?: boolean;
        hasAgreedToHealth?: boolean;
        termsAgreedAt?: string | null;
        healthAgreedAt?: string | null;
        acceptedTermsVersion?: string | null;
        acceptedHealthWaiverVersion?: string | null;
        currentTermsVersion?: string;
        currentHealthWaiverVersion?: string;
        needsTermsReacceptance?: boolean;
        needsHealthWaiverReacceptance?: boolean;
        onboarding?: OnboardingStateDto;
      };
    }>(payload)
      ? payload.data
      : null;
    setUser((prev) =>
      prev
        ? {
            ...prev,
            hasAgreedToTerms: data?.profile?.hasAgreedToTerms ?? prev.hasAgreedToTerms,
            hasAgreedToHealth: data?.profile?.hasAgreedToHealth ?? prev.hasAgreedToHealth,
            termsAgreedAt: data?.profile?.termsAgreedAt ?? prev.termsAgreedAt,
            healthAgreedAt: data?.profile?.healthAgreedAt ?? prev.healthAgreedAt,
            acceptedTermsVersion: data?.profile?.acceptedTermsVersion ?? prev.acceptedTermsVersion,
            acceptedHealthWaiverVersion:
              data?.profile?.acceptedHealthWaiverVersion ?? prev.acceptedHealthWaiverVersion,
            currentTermsVersion: data?.profile?.currentTermsVersion ?? prev.currentTermsVersion,
            currentHealthWaiverVersion:
              data?.profile?.currentHealthWaiverVersion ?? prev.currentHealthWaiverVersion,
            needsTermsReacceptance:
              data?.profile?.needsTermsReacceptance ?? prev.needsTermsReacceptance,
            needsHealthWaiverReacceptance:
              data?.profile?.needsHealthWaiverReacceptance ?? prev.needsHealthWaiverReacceptance,
            onboarding: data?.profile?.onboarding ?? prev.onboarding,
          }
        : prev
    );
  }, []);

  const acceptHealthDataConsent = useCallback(async () => {
    const response = await fetch("/api/me", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        hasConsentedToHealthData: true,
      }),
    });
    if (!response.ok) {
      const payload = (await response.json().catch(() => null)) as unknown;
      throw new Error(getApiErrorMessage(payload, "Failed to update health data consent."));
    }

    const payload = (await response.json().catch(() => null)) as unknown;
    const data = isApiSuccess<{
      profile?: {
        hasConsentedToHealthData?: boolean;
        healthDataConsentedAt?: string | null;
        acceptedHealthDataConsentVersion?: string | null;
        currentHealthDataConsentVersion?: string;
        needsHealthDataConsentRefresh?: boolean;
        onboarding?: OnboardingStateDto;
      };
    }>(payload)
      ? payload.data
      : null;

    setUser((prev) =>
      prev
        ? {
            ...prev,
            hasConsentedToHealthData:
              data?.profile?.hasConsentedToHealthData ?? prev.hasConsentedToHealthData,
            healthDataConsentedAt:
              data?.profile?.healthDataConsentedAt ?? prev.healthDataConsentedAt,
            acceptedHealthDataConsentVersion:
              data?.profile?.acceptedHealthDataConsentVersion ??
              prev.acceptedHealthDataConsentVersion,
            currentHealthDataConsentVersion:
              data?.profile?.currentHealthDataConsentVersion ??
              prev.currentHealthDataConsentVersion,
            needsHealthDataConsentRefresh:
              data?.profile?.needsHealthDataConsentRefresh ?? prev.needsHealthDataConsentRefresh,
            onboarding: data?.profile?.onboarding ?? prev.onboarding,
          }
        : prev
    );
  }, []);

  const saveOnboardingSource = useCallback(async (source: string, detail = "") => {
    const response = await fetch("/api/me", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        heardAboutSource: source,
        heardAboutDetail: detail || null,
      }),
    });
    if (!response.ok) {
      const payload = (await response.json().catch(() => null)) as unknown;
      throw new Error(getApiErrorMessage(payload, "Failed to save onboarding source."));
    }

    const payload = (await response.json().catch(() => null)) as unknown;
    const data = isApiSuccess<{
      profile?: {
        heardAboutSource?: string | null;
        heardAboutDetail?: string | null;
        onboarding?: OnboardingStateDto;
      };
    }>(payload)
      ? payload.data
      : null;

    setUser((prev) =>
      prev
        ? {
            ...prev,
            heardAboutSource: data?.profile?.heardAboutSource ?? source,
            heardAboutDetail: data?.profile?.heardAboutDetail ?? detail ?? null,
            onboarding: data?.profile?.onboarding ?? prev.onboarding,
          }
        : prev
    );
  }, []);

  return (
    <AuthContext.Provider
      value={{
        authStatus,
        isProfileLoading,
        isSigningOut,
        isAuthenticated,
        user,
        logout,
        completeOnboarding,
        acceptTermsAndHealth,
        acceptHealthDataConsent,
        saveOnboardingSource,
        refreshAccountProfile,
        isAdmin,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside AuthProvider");
  return ctx;
}
