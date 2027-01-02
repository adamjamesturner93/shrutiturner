"use client";
import {
  RetreatOperationsOverview,
  RetreatAttendeeWorkspace,
  RetreatTicketPrices,
  RetreatPaymentReminders,
} from "@/components/admin/retreat-operations";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import {
  ArrowLeft,
  Calendar,
  MapPin,
  Plus,
  Save,
  Trash2,
  CirclePause,
  Globe2,
  Gift,
  Video,
} from "lucide-react";
import {
  DuplicateWorkshop,
  EducationalSettingsPanel,
} from "@/components/admin/educational-settings";
import { EventManagement } from "@/components/admin/event-management";
import { WorkshopTeaching } from "@/components/admin/workshop-teaching";
import { AdminLayout } from "@/components/admin-layout";
import { RetreatCancellationDialog } from "@/components/admin/retreat-cancellation-dialog";
import { DetailSkeleton } from "@/components/dashboard-skeleton";
import { LoadingRegion } from "@/components/loading-region";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import type { AdminRetreatDetailDto, AdminRetreatEvidenceDto } from "@/lib/api/types";
import { eventIsoToWallTime, eventWallTimeToIso } from "@/lib/retreats/event-time";
import { formatRetreatDateTimeRange } from "@/lib/retreats/presentation";

function formatCurrency(pence: number) {
  return new Intl.NumberFormat("en-GB", {
    style: "currency",
    currency: "GBP",
    maximumFractionDigits: pence % 100 ? 2 : 0,
  }).format(pence / 100);
}

function badgeVariant(status: string): "default" | "secondary" | "outline" | "destructive" {
  if (status === "paid_in_full") return "default";
  if (status === "deposit_paid" || status === "balance_due") return "secondary";
  if (status === "cancelled") return "destructive";
  return "outline";
}

export function AdminRetreatDetail({
  initialData,
}: {
  initialData?: AdminRetreatDetailDto | null;
}) {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const searchParams = useSearchParams();
  const requestedSection = searchParams.get("section") || searchParams.get("view");
  const navigate = (view: string, filter?: string) =>
    router.replace(`/admin/retreats/${id}?view=${view}${filter ? `&filter=${filter}` : ""}`, {
      scroll: false,
    });
  const reloadOperations = async () => {
    const response = await fetch(`/api/admin/retreats/${id}`, { cache: "no-store" });
    if (!response.ok) throw new Error("Unable to refresh retreat.");
    setRetreat(await response.json());
  };
  const [retreat, setRetreat] = useState<AdminRetreatDetailDto | null>(initialData || null);
  const supportsDelivery =
    retreat?.eventKind === "residential_retreat" || retreat?.eventKind === "online_workshop";
  const section =
    ["overview", "attendees", "delivery", "payments", "manage", "setup"].includes(
      requestedSection || ""
    ) &&
    (requestedSection !== "delivery" || supportsDelivery)
      ? requestedSection!
      : retreat?.status === "draft"
        ? "setup"
        : "overview";
  const requestedStep = searchParams.get("step");
  const setupStep = ["rooms", "payment", "review"].includes(requestedStep || "")
    ? requestedStep!
    : retreat?.status === "draft"
      ? "rooms"
      : "review";
  const [evidence, setEvidence] = useState<AdminRetreatEvidenceDto | null>(null);
  const [loading, setLoading] = useState(!initialData);
  const [error, setError] = useState("");
  const [actionMessage, setActionMessage] = useState("");
  const [actionLoading, setActionLoading] = useState<
    | ""
    | "online-room"
    | "balance-due"
    | "chaser"
    | "early-bird"
    | "status"
    | "cancellation"
    | "addon"
    | "room"
    | "gift-refund"
    | "gift-recipient"
    | "gift-cancellation"
    | "replay"
    | "configuration"
    | "accommodation"
    | "event-cancellation"
    | "access-email"
    | "community-mode"
  >("");
  const [earlyBirdDrafts, setEarlyBirdDrafts] = useState<
    Record<string, { pricePounds: string; endsAt: string }>
  >({});
  const [addonDraft, setAddonDraft] = useState({
    name: "",
    description: "",
    pricePounds: "",
    totalQuantity: "",
  });
  const [inventoryDrafts, setInventoryDrafts] = useState<Record<string, { totalQuantity: string }>>(
    {}
  );
  const [roomOptionDrafts, setRoomOptionDrafts] = useState<
    Record<string, { inventoryPoolId: string; inventoryUnitsPerBooking: string; capacity: string }>
  >({});
  const [accommodationCapacity, setAccommodationCapacity] = useState("");
  const [accommodationOptionDrafts, setAccommodationOptionDrafts] = useState<
    Record<string, boolean>
  >({});
  const [standardRateDrafts, setStandardRateDrafts] = useState<
    Record<string, { active: boolean; pricePounds: string }>
  >({});
  const [paymentDraft, setPaymentDraft] = useState({
    depositType: "percentage" as "percentage" | "fixed_amount" | "full_payment",
    depositValue: "20",
    balanceDueDaysBeforeStart: "56",
  });

  useEffect(() => {
    if (!retreat) return;
    setEarlyBirdDrafts(
      Object.fromEntries(
        retreat.ratePlans.map((ratePlan) => [
          ratePlan.id,
          {
            pricePounds:
              ratePlan.earlyBirdPricePence === null
                ? ""
                : (ratePlan.earlyBirdPricePence / 100).toFixed(2),
            endsAt: ratePlan.earlyBirdEndsAt
              ? eventIsoToWallTime(ratePlan.earlyBirdEndsAt, retreat.timezone)
              : "",
          },
        ])
      )
    );
    setInventoryDrafts(
      Object.fromEntries(
        retreat.inventoryPools.map((pool) => [
          pool.id,
          { totalQuantity: String(pool.totalQuantity) },
        ])
      )
    );
    setRoomOptionDrafts(
      Object.fromEntries(
        retreat.roomOptions.map((option) => [
          option.id,
          {
            inventoryPoolId: option.inventoryPoolId || "",
            inventoryUnitsPerBooking: String(option.inventoryUnitsPerBooking),
            capacity: String(option.capacity),
          },
        ])
      )
    );
    setAccommodationCapacity(String(retreat.capacity));
    setAccommodationOptionDrafts(
      Object.fromEntries(retreat.roomOptions.map((option) => [option.id, option.active]))
    );
    setStandardRateDrafts(
      Object.fromEntries(
        retreat.ratePlans.map((ratePlan) => [
          ratePlan.id,
          {
            active: ratePlan.active,
            pricePounds: (ratePlan.totalPricePence / 100).toFixed(2),
          },
        ])
      )
    );
    const rule = retreat.depositRule;
    setPaymentDraft({
      depositType: rule?.depositType || "full_payment",
      depositValue:
        rule?.depositType === "percentage"
          ? String((rule.depositPercentageBasisPoints || 0) / 100)
          : rule?.depositType === "fixed_amount"
            ? String((rule.fixedDepositAmountPence || 0) / 100)
            : "",
      balanceDueDaysBeforeStart: String(rule?.balanceDueDaysBeforeStart ?? 56),
    });
  }, [retreat]);

  useEffect(() => {
    if (initialData || !id) return;
    let active = true;
    void (async () => {
      setLoading(true);
      setError("");
      try {
        const response = await fetch(`/api/admin/retreats/${id}`, { cache: "no-store" });
        if (!response.ok) throw new Error("Failed to load retreat detail.");
        const payload = (await response.json()) as AdminRetreatDetailDto;
        if (active) setRetreat(payload);
      } catch (loadError) {
        if (active) {
          setError(
            loadError instanceof Error ? loadError.message : "Failed to load retreat detail."
          );
        }
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [id, initialData]);

  useEffect(() => {
    if (!id) return;
    let active = true;
    void (async () => {
      try {
        const response = await fetch(`/api/admin/retreats/${id}/evidence`, { cache: "no-store" });
        if (response.status === 401 || response.status === 403) {
          return;
        }
        if (!response.ok) {
          throw new Error("Failed to load retreat evidence.");
        }
        const payload = (await response.json()) as AdminRetreatEvidenceDto;
        if (active) {
          setEvidence(payload);
        }
      } catch {
        if (active) {
          setEvidence(null);
        }
      }
    })();
    return () => {
      active = false;
    };
  }, [id]);

  const runRetreatAction = async (
    action:
      | "online-room"
      | "balance-due"
      | "chaser"
      | "status"
      | "addon"
      | "room"
      | "gift-refund"
      | "gift-recipient"
      | "gift-cancellation"
      | "replay"
      | "configuration"
      | "accommodation"
      | "event-cancellation"
      | "access-email",
    request: () => Promise<Response>
  ) => {
    setActionLoading(action);
    setActionMessage("");
    setError("");
    try {
      const response = await request();
      const payload = (await response.json().catch(() => null)) as
        | AdminRetreatDetailDto
        | { sent?: number; skipped?: number; message?: string; errors?: string[] }
        | null;
      if (!response.ok) {
        const message =
          payload && "message" in payload && payload.message
            ? payload.message
            : "The retreat action failed.";
        const details =
          payload && "errors" in payload && payload.errors?.length
            ? ` ${payload.errors.join(" ")}`
            : "";
        throw new Error(`${message}${details}`);
      }
      if (
        (action === "online-room" ||
          action === "status" ||
          action === "addon" ||
          action === "room" ||
          action === "gift-refund" ||
          action === "gift-recipient" ||
          action === "replay" ||
          action === "configuration" ||
          action === "accommodation" ||
          action === "event-cancellation" ||
          action === "access-email") &&
        payload &&
        "id" in payload
      ) {
        setRetreat(payload);
        setActionMessage(
          action === "online-room"
            ? "Live video room prepared."
            : action === "addon"
              ? "Optional extras updated."
              : action === "room"
                ? "Room assignment updated."
                : action === "gift-refund"
                  ? "Gift purchase cancelled and refund submitted."
                  : action === "gift-recipient"
                    ? "Gift invitation updated and resent."
                    : action === "event-cancellation"
                      ? "Workshop cancelled. Refund processing has started."
                      : action === "access-email"
                        ? "Workshop setup/access email sent."
                        : action === "replay"
                          ? "Replay access updated."
                          : action === "configuration"
                            ? "Inventory and payment rules updated."
                            : action === "accommodation"
                              ? "Accommodation choices and prices updated."
                              : "Status updated."
        );
      } else if (payload && "sent" in payload) {
        setActionMessage(`Emails sent: ${payload.sent}. Skipped: ${payload.skipped ?? 0}.`);
      } else {
        setActionMessage("Action complete.");
      }
      return true;
    } catch (actionError) {
      setError(actionError instanceof Error ? actionError.message : "The retreat action failed.");
      return false;
    } finally {
      setActionLoading("");
    }
  };

  const createAddon = async () => {
    if (!retreat) return;
    const pricePence = Math.round(Number(addonDraft.pricePounds) * 100);
    const totalQuantity = addonDraft.totalQuantity.trim() ? Number(addonDraft.totalQuantity) : null;
    if (!addonDraft.name.trim()) {
      setError("Enter a name for the optional extra.");
      return;
    }
    if (!Number.isInteger(pricePence) || pricePence < 0) {
      setError("Enter a valid price for the optional extra.");
      return;
    }
    if (totalQuantity !== null && (!Number.isInteger(totalQuantity) || totalQuantity < 1)) {
      setError("Quantity must be a whole number greater than zero, or left blank.");
      return;
    }

    const succeeded = await runRetreatAction("addon", () =>
      fetch(`/api/admin/retreats/${retreat.id}/addons`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: addonDraft.name,
          description: addonDraft.description || null,
          pricePence,
          totalQuantity,
        }),
      })
    );
    if (succeeded) {
      setAddonDraft({ name: "", description: "", pricePounds: "", totalQuantity: "" });
    }
  };

  const removeAddon = async (addonId: string, addonName: string) => {
    if (!retreat) return;
    if (!window.confirm(`Remove ${addonName} from this retreat date?`)) return;
    await runRetreatAction("addon", () =>
      fetch(`/api/admin/retreats/${retreat.id}/addons?addonId=${encodeURIComponent(addonId)}`, {
        method: "DELETE",
      })
    );
  };

  const saveConfiguration = async () => {
    if (!retreat) return;
    const inventoryPools = retreat.inventoryPools.map((pool) => ({
      id: pool.id,
      totalQuantity: Number(inventoryDrafts[pool.id]?.totalQuantity),
    }));
    const roomOptions = retreat.roomOptions.map((option) => {
      const draft = roomOptionDrafts[option.id];
      return {
        id: option.id,
        inventoryPoolId: draft?.inventoryPoolId || "",
        inventoryUnitsPerBooking: Number(draft?.inventoryUnitsPerBooking),
        capacity: Number(draft?.capacity),
      };
    });
    // Only residential retreats can take a deposit.
    const depositType =
      retreat.eventKind === "residential_retreat" ? paymentDraft.depositType : "full_payment";
    const depositNumber = Number(paymentDraft.depositValue);
    const balanceDays = Number(paymentDraft.balanceDueDaysBeforeStart);
    if (
      inventoryPools.some(
        (pool) => !Number.isInteger(pool.totalQuantity) || pool.totalQuantity < 1
      ) ||
      roomOptions.some(
        (option) =>
          !option.inventoryPoolId ||
          !Number.isInteger(option.inventoryUnitsPerBooking) ||
          option.inventoryUnitsPerBooking < 1 ||
          !Number.isInteger(option.capacity) ||
          option.capacity < 1
      )
    ) {
      setError("Inventory quantities must be whole numbers greater than zero.");
      return;
    }
    if (
      (depositType === "percentage" &&
        (!Number.isFinite(depositNumber) || depositNumber <= 0 || depositNumber > 100)) ||
      (depositType === "fixed_amount" && (!Number.isFinite(depositNumber) || depositNumber < 0)) ||
      (depositType !== "full_payment" && (!Number.isInteger(balanceDays) || balanceDays < 0))
    ) {
      setError("Enter a valid deposit and balance deadline.");
      return;
    }

    await runRetreatAction("configuration", () =>
      fetch(`/api/admin/retreats/${retreat.id}/configuration`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          inventoryPools,
          roomOptions,
          payment: {
            depositType,
            depositPercentageBasisPoints:
              depositType === "percentage" ? Math.round(depositNumber * 100) : null,
            fixedDepositAmountPence:
              depositType === "fixed_amount" ? Math.round(depositNumber * 100) : null,
            balanceDueDaysBeforeStart: depositType === "full_payment" ? null : balanceDays,
          },
        }),
      })
    );
  };

  const saveAccommodation = async () => {
    if (!retreat) return;
    const capacity = Number(accommodationCapacity);
    const roomOptions = retreat.roomOptions.map((option) => ({
      id: option.id,
      active: accommodationOptionDrafts[option.id] === true,
    }));
    const ratePlans = retreat.ratePlans.map((ratePlan) => {
      const draft = standardRateDrafts[ratePlan.id];
      return {
        id: ratePlan.id,
        active: draft?.active === true,
        totalPricePence: Math.round(Number(draft?.pricePounds) * 100),
      };
    });
    if (
      !Number.isInteger(capacity) ||
      capacity < 1 ||
      ratePlans.some(
        (ratePlan) => !Number.isInteger(ratePlan.totalPricePence) || ratePlan.totalPricePence < 0
      )
    ) {
      setError("Enter a valid guest limit and total price for every accommodation choice.");
      return;
    }

    await runRetreatAction("accommodation", () =>
      fetch(`/api/admin/retreats/${retreat.id}/accommodation`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ capacity, roomOptions, ratePlans }),
      })
    );
  };

  const saveEarlyBirdRates = async () => {
    setActionLoading("early-bird");
    setActionMessage("");
    setError("");
    try {
      const ratePlans = retreat.ratePlans.map((ratePlan) => {
        const draft = earlyBirdDrafts[ratePlan.id] || { pricePounds: "", endsAt: "" };
        const hasPrice = draft.pricePounds.trim().length > 0;
        const hasEndDate = draft.endsAt.length > 0;
        if (hasPrice !== hasEndDate) {
          throw new Error(
            `${ratePlan.roomLabel} for ${ratePlan.guestCount} ${ratePlan.guestCount === 1 ? "guest" : "guests"} needs both a price and deadline.`
          );
        }
        if (!hasPrice) {
          return {
            ratePlanId: ratePlan.id,
            earlyBirdPricePence: null,
            earlyBirdEndsAt: null,
          };
        }
        const earlyBirdPricePence = Math.round(Number(draft.pricePounds) * 100);
        if (
          !Number.isFinite(earlyBirdPricePence) ||
          earlyBirdPricePence < 0 ||
          earlyBirdPricePence >= ratePlan.totalPricePence
        ) {
          throw new Error(
            `${ratePlan.roomLabel} early-bird price must be lower than the standard price.`
          );
        }
        return {
          ratePlanId: ratePlan.id,
          earlyBirdPricePence,
          earlyBirdEndsAt: eventWallTimeToIso(draft.endsAt, retreat.timezone),
        };
      });

      const response = await fetch(`/api/admin/retreats/${retreat.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ratePlans }),
      });
      const payload = (await response.json().catch(() => null)) as
        AdminRetreatDetailDto | { message?: string } | null;
      if (!response.ok || !payload || !("id" in payload)) {
        throw new Error(
          payload && "message" in payload && payload.message
            ? payload.message
            : "Failed to update early-bird pricing."
        );
      }
      setRetreat(payload);
      setActionMessage("Early-bird deadlines updated.");
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Failed to update pricing.");
    } finally {
      setActionLoading("");
    }
  };

  const updateCommunityMode = async (enabled: boolean) => {
    if (!retreat || retreat.eventKind !== "online_workshop") return;
    setActionLoading("community-mode");
    setActionMessage("");
    setError("");
    try {
      const response = await fetch(`/api/retreats/host/${retreat.id}/display-mode`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: enabled ? "gallery" : "presenter" }),
      });
      const payload = (await response.json().catch(() => null)) as {
        displayMode?: "gallery" | "presenter";
        displayVersion?: number;
        focusedPresenterUserId?: string | null;
        message?: string;
      } | null;
      if (!response.ok || !payload?.displayMode) {
        throw new Error(payload?.message || "Unable to update community mode.");
      }
      setRetreat((current) =>
        current
          ? {
              ...current,
              liveDisplayMode: payload.displayMode!,
              liveDisplayVersion: payload.displayVersion ?? current.liveDisplayVersion,
              focusedPresenterUserId:
                payload.focusedPresenterUserId ??
                (payload.displayMode === "gallery" ? null : current.focusedPresenterUserId),
            }
          : current
      );
      setActionMessage(
        enabled
          ? "Attendees will see everyone in the workshop."
          : "Attendees will see only the host."
      );
    } catch (updateError) {
      setError(
        updateError instanceof Error ? updateError.message : "Unable to update community mode."
      );
    } finally {
      setActionLoading("");
    }
  };

  const promptRefund = (minimum?: number) => {
    if (minimum !== undefined) {
      const value = window.prompt(
        `Enter the total refund in GBP, including the eligible deposit (minimum ${formatCurrency(minimum)}).`
      );
      if (value === null) return null;
      if (!/^\d+(?:\.\d{1,2})?$/.test(value.trim()) || Math.round(Number(value) * 100) < minimum) {
        setError(`Enter a refund of at least ${formatCurrency(minimum)} in pounds and pence.`);
        return null;
      }
      return Math.round(Number(value) * 100);
    }
    return undefined;
  };
  const decideCancellation = async (
    requestId: string,
    action: "approve" | "reject",
    minimum?: number
  ) => {
    if (!retreat) return;
    const reviewedAmountPence = promptRefund(minimum);
    if (reviewedAmountPence === null) return;
    const reason = window.prompt(
      action === "approve"
        ? "Optional note to include with the approval:"
        : "Explain why this request is being rejected:"
    );
    if (reason === null || (action === "reject" && !reason.trim())) return;
    if (
      action === "approve" &&
      !window.confirm(
        `Approve this cancellation and submit ${reviewedAmountPence === undefined ? "the calculated refund" : formatCurrency(reviewedAmountPence)} to Stripe? This cannot be undone from this screen.`
      )
    ) {
      return;
    }
    setActionLoading("cancellation");
    setActionMessage("");
    setError("");
    try {
      const response = await fetch(`/api/admin/retreats/cancellations/${requestId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, reason, reviewedAmountPence }),
      });
      const payload = (await response.json().catch(() => null)) as
        | { success: true; data: { status: string } }
        | { success: false; error: { message: string } }
        | null;
      if (!response.ok || !payload || !payload.success) {
        throw new Error(
          payload && payload.success === false
            ? payload.error.message
            : "Failed to decide cancellation."
        );
      }
      const detailResponse = await fetch(`/api/admin/retreats/${retreat.id}`, {
        cache: "no-store",
      });
      if (!detailResponse.ok) throw new Error("Cancellation updated, but refresh failed.");
      setRetreat((await detailResponse.json()) as AdminRetreatDetailDto);
      setActionMessage(
        action === "approve" ? "Cancellation approved." : "Cancellation request rejected."
      );
    } catch (decisionError) {
      setError(
        decisionError instanceof Error ? decisionError.message : "Failed to decide cancellation."
      );
    } finally {
      setActionLoading("");
    }
  };

  if (loading) {
    return (
      <AdminLayout title="Retreat - Admin">
        <LoadingRegion label="Loading retreat administration">
          <DetailSkeleton />
        </LoadingRegion>
      </AdminLayout>
    );
  }

  if (!retreat) {
    return (
      <AdminLayout title="Retreat - Admin">
        <div className="py-16 text-center">
          <p className="text-muted-foreground">{error || "Retreat not found."}</p>
          <Button asChild variant="outline" className="mt-6">
            <Link href="/admin/retreats">Back to retreats</Link>
          </Button>
        </div>
      </AdminLayout>
    );
  }

  const usesLiveRoom = retreat.eventKind === "online_workshop";
  const requiresAccommodation = retreat.eventKind === "residential_retreat";
  const usesTickets = !requiresAccommodation;

  return (
    <AdminLayout title={`${retreat.title} - Admin`}>
      {retreat.educational && !retreat.educational.settings.includesExercise ? null : (
        <a className="block p-4 underline" href={`/admin/retreats/${retreat.id}/clearance`}>
          Review participant health clearance
        </a>
      )}
      <div className="space-y-6">
        <Link
          href="/admin/retreats"
          className="text-muted-foreground hover:text-foreground inline-flex min-h-6 items-center gap-2 text-sm transition-colors"
        >
          <ArrowLeft className="h-4 w-4" />
          Back to retreats
        </Link>

        <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
          <div>
            <h1 className="text-brand-dark text-2xl">{retreat.title}</h1>
            <div className="text-muted-foreground mt-2 flex flex-wrap gap-4 text-sm">
              <span className="flex items-center gap-1">
                <MapPin className="h-4 w-4" />
                {retreat.location}
              </span>
              <span className="flex items-center gap-1">
                <Calendar className="h-4 w-4" />
                {formatRetreatDateTimeRange(retreat.startDate, retreat.endDate, retreat.timezone)}
              </span>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            {retreat.contentLinks.experience && (
              <Button asChild variant="outline">
                <Link href={retreat.contentLinks.experience}>Edit event page &amp; photos</Link>
              </Button>
            )}
            <Badge variant="outline">{retreat.status.replaceAll("_", " ")}</Badge>
            {retreat.status === "draft" || retreat.status === "closed" ? (
              <Button
                type="button"
                disabled={
                  actionLoading !== "" ||
                  (retreat.status === "draft" && retreat.publishReadiness?.valid === false)
                }
                onClick={() =>
                  void runRetreatAction("status", () =>
                    fetch(`/api/admin/retreats/${retreat.id}/status`, {
                      method: "POST",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({ status: "open" }),
                    })
                  )
                }
              >
                <Globe2 className="mr-2 h-4 w-4" />
                {retreat.status === "draft" ? "Open bookings" : "Reopen bookings"}
              </Button>
            ) : null}
            {retreat.status === "open" || retreat.status === "sold_out" ? (
              <Button
                type="button"
                variant="outline"
                disabled={actionLoading !== ""}
                onClick={() =>
                  void runRetreatAction("status", () =>
                    fetch(`/api/admin/retreats/${retreat.id}/status`, {
                      method: "POST",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({ status: "closed" }),
                    })
                  )
                }
              >
                <CirclePause className="mr-2 h-4 w-4" />
                Close bookings
              </Button>
            ) : null}
            {!["cancelled", "completed"].includes(retreat.status) ? (
              <RetreatCancellationDialog
                id={retreat.id}
                title={retreat.title}
                onCancelled={reloadOperations}
              />
            ) : null}
          </div>
        </div>

        {error ? (
          <div
            role="alert"
            className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700"
          >
            {error}
          </div>
        ) : null}
        {actionMessage ? (
          <div
            role="status"
            className="rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-900"
          >
            {actionMessage}
          </div>
        ) : null}

        {retreat.educational ? <DuplicateWorkshop retreat={retreat} /> : null}
        <div className="flex flex-wrap gap-4 text-sm">
          {retreat.contentLinks?.publicPage ? (
            <Link
              className="underline"
              href={retreat.contentLinks.publicPage}
              target="_blank"
              rel="noreferrer"
            >
              View public page
            </Link>
          ) : null}
          {retreat.contentLinks?.venue ? (
            <a
              className="underline"
              href={retreat.contentLinks.venue}
              target="_blank"
              rel="noreferrer"
            >
              Edit venue in Contentful
            </a>
          ) : null}
        </div>
        <nav aria-label="Retreat management" className="flex flex-wrap gap-2 border-b pb-4">
          {[
            ["overview", "Overview"],
            ["attendees", "Attendees & bookings"],
            ...(usesLiveRoom
              ? [["delivery", "Live session"]]
              : requiresAccommodation
                ? [["delivery", "Rooms"]]
                : []),
            ["payments", "Payments"],
            ["manage", "Changes & messages"],
            ["setup", "Setup"],
          ].map(([key, label]) => (
            <Button
              key={key}
              variant={section === key ? "default" : "outline"}
              aria-current={section === key ? "page" : undefined}
              onClick={() => navigate(key)}
            >
              {label}
            </Button>
          ))}
        </nav>
        {section === "overview" ? (
          <RetreatOperationsOverview retreat={retreat} navigate={navigate} />
        ) : null}
        {section === "attendees" ||
        section === "payments" ||
        (section === "delivery" && requiresAccommodation) ? (
          <RetreatAttendeeWorkspace
            key={`${section}-${searchParams.get("filter")}`}
            retreat={retreat}
            initialFilter={searchParams.get("filter") || "confirmed"}
            roomsOnly={section === "delivery"}
            paymentsOnly={section === "payments"}
            reload={reloadOperations}
          />
        ) : null}
        {section === "delivery" && retreat.educational ? (
          <WorkshopTeaching retreatId={retreat.id} />
        ) : null}
        {section === "manage" ? (
          <EventManagement retreat={retreat} reload={reloadOperations} />
        ) : null}
        {section === "setup" ? (
          <section className="rounded-xl border p-5" aria-labelledby="setup-heading">
            <h2 id="setup-heading" className="text-2xl">
              {retreat.status === "draft" ? "Get ready to open bookings" : "Published event setup"}
            </h2>
            <p className="text-muted-foreground mt-2">
              The event page controls the public story. This dated event controls bookings, capacity
              and payments. Publishing the page does not open bookings.
            </p>
            {retreat.publishReadiness ? (
              <>
                <p className="mt-4 font-medium">
                  {retreat.publishReadiness.valid
                    ? "All checks passed — ready to open bookings."
                    : retreat.publishReadiness.checks.length === 1
                      ? "1 thing to finish before bookings can open"
                      : `${retreat.publishReadiness.checks.length} things to finish before bookings can open`}
                </p>
                <ul className="mt-3 list-disc space-y-2 pl-5">
                  {retreat.publishReadiness.checks.map((check) => (
                    <li key={check.message}>
                      <Link
                        className="underline"
                        href={
                          {
                            page: retreat.contentLinks?.experience || "/admin/retreats/experiences",
                            details: `/admin/retreats/${retreat.id}?view=manage`,
                            prices: `/admin/retreats/${retreat.id}?view=setup&step=rooms`,
                            payment: `/admin/retreats/${retreat.id}?view=setup&step=payment`,
                            venue: "/admin/retreats/venues",
                          }[check.fix]
                        }
                      >
                        {check.message}
                      </Link>
                    </li>
                  ))}
                </ul>
              </>
            ) : (
              <p className="mt-3">
                To change the date, places, prices or closing time, use{" "}
                <Link className="underline" href={`/admin/retreats/${retreat.id}?view=manage`}>
                  Changes &amp; messages
                </Link>
                . Existing bookings keep their agreed price and payment terms.
              </p>
            )}
            {requiresAccommodation ? (
              <Link className="mt-4 inline-block underline" href="/admin/retreats/venues">
                Manage reusable venue rooms
              </Link>
            ) : null}
          </section>
        ) : null}
        {section === "setup" && retreat.educational ? (
          <EducationalSettingsPanel
            retreatId={retreat.id}
            educational={retreat.educational}
            onSaved={setRetreat}
          />
        ) : null}
        {section === "setup" ? (
          <>
            <nav aria-label="Setup steps" className="flex flex-wrap gap-2">
              {[
                ["rooms", requiresAccommodation ? "Rooms & prices" : "Tickets & prices"],
                ["payment", "Payment & extras"],
                ["review", "Review"],
              ].map(([key, label]) => (
                <Button
                  key={key}
                  variant={setupStep === key ? "default" : "outline"}
                  aria-current={setupStep === key ? "step" : undefined}
                  onClick={() =>
                    router.replace("/admin/retreats/" + id + "?view=setup&step=" + key, {
                      scroll: false,
                    })
                  }
                >
                  {label}
                </Button>
              ))}
            </nav>
            {setupStep === "rooms" && usesTickets ? (
              <RetreatTicketPrices retreat={retreat} reload={reloadOperations} />
            ) : null}
            {setupStep === "review" ? (
              <section className="rounded-xl border p-5">
                <h3 className="text-xl">Review the guest offer</h3>
                <p className="mt-3">
                  {retreat.capacity} guest places ·{" "}
                  {retreat.paymentPolicy === "full_payment"
                    ? "Full payment"
                    : "Deposit and balance"}
                </p>
                <ul className="my-4 space-y-2">
                  {retreat.ratePlans
                    .filter((rate) => rate.active)
                    .map((rate) => (
                      <li key={rate.id}>
                        {rate.roomLabel} · {rate.guestCount} guest(s) ·{" "}
                        {formatCurrency(rate.totalPricePence)} total
                      </li>
                    ))}
                </ul>
                <p className="text-muted-foreground">
                  Confirm the public content, times and prices. Opening bookings is a separate
                  action at the top of this page; all validation checks must pass first.
                </p>
              </section>
            ) : null}
          </>
        ) : null}
        <div id="setup-controls" className="grid gap-6 lg:grid-cols-[1.1fr_0.9fr]">
          {section === "setup" && setupStep === "rooms" && retreat.ratePlans.length > 0 ? (
            <details className="rounded-xl border bg-white p-5 lg:col-span-2">
              <summary className="cursor-pointer font-semibold">
                Early-bird prices · optional
              </summary>
              <div className="mt-5 space-y-5">
                <p className="text-muted-foreground text-sm">
                  Add an early-bird offer for future bookings. Existing bookings keep their agreed
                  price. Once published, an existing offer's price stays fixed, but its deadline can
                  be extended.
                </p>
                <div className="space-y-4">
                  {retreat.ratePlans.map((ratePlan) => {
                    const draft = earlyBirdDrafts[ratePlan.id] || {
                      pricePounds: "",
                      endsAt: "",
                    };
                    const label = `${ratePlan.roomLabel} · ${ratePlan.guestCount} ${ratePlan.guestCount === 1 ? "guest" : "guests"}`;
                    return (
                      <div
                        key={ratePlan.id}
                        className="grid gap-4 rounded-lg border p-4 md:grid-cols-[1.2fr_0.8fr_1fr] md:items-end"
                      >
                        <div>
                          <p className="font-medium">{label}</p>
                          <p className="text-muted-foreground mt-1 text-sm">
                            Standard price {formatCurrency(ratePlan.totalPricePence)}
                          </p>
                        </div>
                        <div className="space-y-2">
                          <Label htmlFor={`early-price-${ratePlan.id}`}>Early-bird price (£)</Label>
                          <Input
                            id={`early-price-${ratePlan.id}`}
                            type="number"
                            min="0"
                            max={(ratePlan.totalPricePence - 1) / 100}
                            step="0.01"
                            value={draft.pricePounds}
                            disabled={
                              retreat.pricingLocked && ratePlan.earlyBirdPricePence !== null
                            }
                            onChange={(event) =>
                              setEarlyBirdDrafts((current) => ({
                                ...current,
                                [ratePlan.id]: { ...draft, pricePounds: event.target.value },
                              }))
                            }
                          />
                        </div>
                        <div className="space-y-2">
                          <Label htmlFor={`early-end-${ratePlan.id}`}>
                            Available until ({retreat.timezone} time)
                          </Label>
                          <Input
                            id={`early-end-${ratePlan.id}`}
                            type="datetime-local"
                            min={
                              ratePlan.earlyBirdEndsAt
                                ? eventIsoToWallTime(ratePlan.earlyBirdEndsAt, retreat.timezone)
                                : ""
                            }
                            max={eventIsoToWallTime(retreat.startDate, retreat.timezone)}
                            value={draft.endsAt}
                            disabled={!draft.pricePounds.trim()}
                            onChange={(event) =>
                              setEarlyBirdDrafts((current) => ({
                                ...current,
                                [ratePlan.id]: { ...draft, endsAt: event.target.value },
                              }))
                            }
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
                <Button
                  type="button"
                  disabled={actionLoading !== ""}
                  onClick={() => void saveEarlyBirdRates()}
                >
                  <Save className="mr-2 h-4 w-4" />
                  {actionLoading === "early-bird" ? "Saving..." : "Save early-bird prices"}
                </Button>
              </div>
            </details>
          ) : null}

          {section === "setup" && setupStep === "rooms" ? (
            <Card>
              <CardHeader>
                <CardTitle className="text-lg">
                  {usesTickets ? "Places to sell" : "Room choices and prices"}
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-6">
                {usesTickets ? (
                  <>
                    {retreat.inventoryPools.map((pool) => (
                      <div
                        key={pool.id}
                        className="grid gap-3 rounded-lg border p-4 sm:grid-cols-[1fr_10rem] sm:items-end"
                      >
                        <div>
                          <p className="font-medium">{pool.name}</p>
                          <p className="text-muted-foreground text-sm">Places available to sell.</p>
                        </div>
                        <div className="space-y-2">
                          <Label htmlFor={`pool-quantity-${pool.id}`}>Places</Label>
                          <Input
                            id={`pool-quantity-${pool.id}`}
                            type="number"
                            min="1"
                            step="1"
                            disabled={retreat.pricingLocked}
                            value={inventoryDrafts[pool.id]?.totalQuantity || ""}
                            onChange={(event) =>
                              setInventoryDrafts((current) => ({
                                ...current,
                                [pool.id]: { totalQuantity: event.target.value },
                              }))
                            }
                          />
                        </div>
                      </div>
                    ))}
                    {retreat.status === "draft" ? (
                      <Button
                        type="button"
                        disabled={actionLoading !== ""}
                        onClick={() => void saveConfiguration()}
                      >
                        <Save className="mr-2 h-4 w-4" />
                        {actionLoading === "configuration" ? "Saving..." : "Save places"}
                      </Button>
                    ) : null}
                  </>
                ) : (
                  <>
                    <p className="text-muted-foreground text-sm">
                      The physical rooms come from the venue setup. Shared places and private-room
                      bookings draw from the same room stock, so a room cannot be sold twice.
                    </p>
                    <div className="max-w-xs space-y-2">
                      <Label htmlFor="retreat-guest-limit">Overall guest limit</Label>
                      <Input
                        id="retreat-guest-limit"
                        type="number"
                        min="1"
                        max="200"
                        step="1"
                        disabled={retreat.pricingLocked}
                        value={accommodationCapacity}
                        onChange={(event) => setAccommodationCapacity(event.target.value)}
                      />
                    </div>
                    <div className="space-y-4">
                      {retreat.inventoryPools.map((pool) => {
                        const options = retreat.roomOptions.filter(
                          (option) => option.inventoryPoolId === pool.id
                        );
                        const roomNames = retreat.roomUnits
                          .filter((unit) => unit.inventoryPoolId === pool.id)
                          .map((unit) => unit.label);
                        return (
                          <section key={pool.id} className="rounded-xl border p-4">
                            <h3 className="font-medium">{pool.name}</h3>
                            <p className="text-muted-foreground mt-1 text-sm">
                              {roomNames.length} {roomNames.length === 1 ? "room" : "rooms"}
                              {roomNames.length > 0 ? `: ${roomNames.join(", ")}` : ""}
                            </p>
                            <div className="mt-4 space-y-4">
                              {options.map((option) => {
                                const optionEnabled = accommodationOptionDrafts[option.id] === true;
                                const rates = retreat.ratePlans.filter(
                                  (rate) => rate.roomOptionId === option.id
                                );
                                return (
                                  <div key={option.id} className="bg-muted/40 rounded-lg p-4">
                                    <div className="flex items-start justify-between gap-4">
                                      <div>
                                        <Label htmlFor={`option-enabled-${option.id}`}>
                                          {option.bookingUnit === "whole_room"
                                            ? "Private room"
                                            : "Shared place"}
                                        </Label>
                                        <p className="text-muted-foreground mt-1 text-sm">
                                          {option.bookingUnit === "whole_room"
                                            ? "Reserves the entire room."
                                            : "Reserves one place in the room."}
                                        </p>
                                      </div>
                                      <Switch
                                        id={`option-enabled-${option.id}`}
                                        checked={optionEnabled}
                                        disabled={retreat.pricingLocked}
                                        onCheckedChange={(checked) =>
                                          setAccommodationOptionDrafts((current) => ({
                                            ...current,
                                            [option.id]: checked,
                                          }))
                                        }
                                      />
                                    </div>
                                    <div className="mt-4 grid gap-3 sm:grid-cols-2">
                                      {rates.map((rate) => {
                                        const draft = standardRateDrafts[rate.id] || {
                                          active: rate.active,
                                          pricePounds: (rate.totalPricePence / 100).toFixed(2),
                                        };
                                        return (
                                          <div key={rate.id} className="space-y-2">
                                            <div className="flex items-center justify-between gap-2">
                                              <Label htmlFor={`standard-rate-${rate.id}`}>
                                                Total for {rate.guestCount}{" "}
                                                {rate.guestCount === 1 ? "guest" : "guests"} (£)
                                              </Label>
                                              {rates.length > 1 ? (
                                                <Switch
                                                  aria-label={`${rate.guestCount}-guest rate enabled`}
                                                  checked={draft.active}
                                                  disabled={retreat.pricingLocked || !optionEnabled}
                                                  onCheckedChange={(checked) =>
                                                    setStandardRateDrafts((current) => ({
                                                      ...current,
                                                      [rate.id]: { ...draft, active: checked },
                                                    }))
                                                  }
                                                />
                                              ) : null}
                                            </div>
                                            <Input
                                              id={`standard-rate-${rate.id}`}
                                              type="number"
                                              min="0"
                                              step="0.01"
                                              value={draft.pricePounds}
                                              disabled={retreat.pricingLocked || !optionEnabled}
                                              onChange={(event) =>
                                                setStandardRateDrafts((current) => ({
                                                  ...current,
                                                  [rate.id]: {
                                                    ...draft,
                                                    pricePounds: event.target.value,
                                                  },
                                                }))
                                              }
                                            />
                                          </div>
                                        );
                                      })}
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          </section>
                        );
                      })}
                    </div>
                    {retreat.status === "draft" ? (
                      <Button
                        type="button"
                        disabled={actionLoading !== ""}
                        onClick={() => void saveAccommodation()}
                      >
                        <Save className="mr-2 h-4 w-4" />
                        {actionLoading === "accommodation"
                          ? "Saving..."
                          : "Save room choices and prices"}
                      </Button>
                    ) : null}
                  </>
                )}
              </CardContent>
            </Card>
          ) : null}

          {section === "setup" && setupStep === "payment" ? (
            <Card>
              <CardHeader>
                <CardTitle className="text-lg">Payment structure</CardTitle>
              </CardHeader>
              <CardContent className="space-y-5">
                {retreat.status === "draft" && requiresAccommodation ? (
                  <div className="grid gap-4 sm:grid-cols-3">
                    <div className="space-y-2">
                      <Label htmlFor="deposit-type">Payment rule</Label>
                      <select
                        id="deposit-type"
                        className="border-input bg-background h-10 w-full rounded-md border px-3 text-sm"
                        value={paymentDraft.depositType}
                        onChange={(event) =>
                          setPaymentDraft((current) => ({
                            ...current,
                            depositType: event.target.value as typeof current.depositType,
                          }))
                        }
                      >
                        <option value="percentage">Percentage deposit</option>
                        <option value="fixed_amount">Fixed deposit</option>
                        <option value="full_payment">Full payment</option>
                      </select>
                    </div>
                    {paymentDraft.depositType !== "full_payment" ? (
                      <>
                        <div className="space-y-2">
                          <Label htmlFor="deposit-value">
                            {paymentDraft.depositType === "percentage"
                              ? "Deposit (%)"
                              : "Deposit (£)"}
                          </Label>
                          <Input
                            id="deposit-value"
                            type="number"
                            min={paymentDraft.depositType === "percentage" ? "0.01" : "0"}
                            max={paymentDraft.depositType === "percentage" ? "100" : undefined}
                            step="0.01"
                            value={paymentDraft.depositValue}
                            onChange={(event) =>
                              setPaymentDraft((current) => ({
                                ...current,
                                depositValue: event.target.value,
                              }))
                            }
                          />
                        </div>
                        <div className="space-y-2">
                          <Label htmlFor="balance-days">Balance due (days before start)</Label>
                          <Input
                            id="balance-days"
                            type="number"
                            min="0"
                            step="1"
                            value={paymentDraft.balanceDueDaysBeforeStart}
                            onChange={(event) =>
                              setPaymentDraft((current) => ({
                                ...current,
                                balanceDueDaysBeforeStart: event.target.value,
                              }))
                            }
                          />
                        </div>
                      </>
                    ) : null}
                  </div>
                ) : null}
                <div className="grid gap-4 sm:grid-cols-3">
                  <div>
                    <p className="text-muted-foreground text-xs tracking-wide uppercase">
                      {usesTickets ? "Ticket price" : "Retreat price"}
                    </p>
                    <p className="mt-1">{formatCurrency(retreat.pricePence)}</p>
                  </div>
                  <div>
                    <p className="text-muted-foreground text-xs tracking-wide uppercase">
                      Payment policy
                    </p>
                    <p className="mt-1">
                      {retreat.paymentPolicy === "full_payment"
                        ? "Full payment required"
                        : `Deposit ${formatCurrency(retreat.depositAmountPence)}`}
                    </p>
                  </div>
                  {requiresAccommodation ? (
                    <>
                      <div>
                        <p className="text-muted-foreground text-xs tracking-wide uppercase">
                          Single room supplement
                        </p>
                        <p className="mt-1">{formatCurrency(retreat.singleRoomSupplementPence)}</p>
                      </div>
                      <div className="sm:col-span-3">
                        <p className="text-muted-foreground text-xs tracking-wide uppercase">
                          Balance due date
                        </p>
                        <p className="mt-1">
                          {retreat.paymentPolicy === "full_payment"
                            ? "No balance; full payment is taken at checkout"
                            : retreat.balanceDueAt
                              ? new Intl.DateTimeFormat("en-GB", {
                                  day: "numeric",
                                  month: "long",
                                  year: "numeric",
                                  timeZone: "Europe/London",
                                }).format(new Date(retreat.balanceDueAt))
                              : "Before arrival"}
                        </p>
                      </div>
                    </>
                  ) : null}
                </div>
                {retreat.status === "draft" ? (
                  <Button
                    type="button"
                    disabled={actionLoading !== ""}
                    onClick={() => void saveConfiguration()}
                  >
                    <Save className="mr-2 h-4 w-4" />
                    {actionLoading === "configuration" ? "Saving..." : "Save payment rules"}
                  </Button>
                ) : null}
              </CardContent>
            </Card>
          ) : null}

          {section === "setup" && setupStep === "payment" ? (
            <Card>
              <CardHeader>
                <CardTitle className="text-lg">Optional extras</CardTitle>
              </CardHeader>
              <CardContent className="space-y-5">
                <p className="text-muted-foreground text-sm">
                  Extras are priced and stocked for this date. They can only be changed while the
                  date is a draft, before bookings open.
                </p>

                {retreat.addons.length > 0 ? (
                  <div className="space-y-3">
                    {retreat.addons.map((addon) => (
                      <div
                        key={addon.id}
                        className="flex flex-col gap-3 rounded-lg border p-4 sm:flex-row sm:items-start sm:justify-between"
                      >
                        <div>
                          <p className="font-medium">{addon.name}</p>
                          {addon.description ? (
                            <p className="text-muted-foreground mt-1 text-sm">
                              {addon.description}
                            </p>
                          ) : null}
                          <p className="text-muted-foreground mt-2 text-xs">
                            {formatCurrency(addon.pricePence)} ·{" "}
                            {addon.totalQuantity === null
                              ? "No quantity limit"
                              : `${addon.availableQuantity ?? 0} of ${addon.totalQuantity} available`}
                          </p>
                        </div>
                        {retreat.status === "draft" ? (
                          <Button
                            type="button"
                            variant="outline"
                            size="icon"
                            title={`Remove ${addon.name}`}
                            aria-label={`Remove ${addon.name}`}
                            disabled={actionLoading !== ""}
                            onClick={() => void removeAddon(addon.id, addon.name)}
                          >
                            <Trash2 className="h-4 w-4" />
                          </Button>
                        ) : null}
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-muted-foreground text-sm">No optional extras configured.</p>
                )}

                {retreat.status === "draft" ? (
                  <div className="space-y-4 rounded-lg border p-4">
                    <div className="grid gap-4 sm:grid-cols-2">
                      <div className="space-y-2">
                        <Label htmlFor="addon-name">Name</Label>
                        <Input
                          id="addon-name"
                          value={addonDraft.name}
                          onChange={(event) =>
                            setAddonDraft((current) => ({ ...current, name: event.target.value }))
                          }
                          placeholder="For example, massage appointment"
                        />
                      </div>
                      <div className="space-y-2">
                        <Label htmlFor="addon-description">Description</Label>
                        <Input
                          id="addon-description"
                          value={addonDraft.description}
                          onChange={(event) =>
                            setAddonDraft((current) => ({
                              ...current,
                              description: event.target.value,
                            }))
                          }
                          placeholder="Shown during checkout"
                        />
                      </div>
                      <div className="space-y-2">
                        <Label htmlFor="addon-price">Price (£)</Label>
                        <Input
                          id="addon-price"
                          type="number"
                          min="0"
                          step="0.01"
                          value={addonDraft.pricePounds}
                          onChange={(event) =>
                            setAddonDraft((current) => ({
                              ...current,
                              pricePounds: event.target.value,
                            }))
                          }
                        />
                      </div>
                      <div className="space-y-2">
                        <Label htmlFor="addon-quantity">Available quantity (optional)</Label>
                        <Input
                          id="addon-quantity"
                          type="number"
                          min="1"
                          step="1"
                          value={addonDraft.totalQuantity}
                          onChange={(event) =>
                            setAddonDraft((current) => ({
                              ...current,
                              totalQuantity: event.target.value,
                            }))
                          }
                          placeholder="Unlimited"
                        />
                      </div>
                    </div>
                    <Button
                      type="button"
                      variant="outline"
                      disabled={actionLoading !== ""}
                      onClick={() => void createAddon()}
                    >
                      <Plus className="mr-2 h-4 w-4" />
                      {actionLoading === "addon" ? "Saving..." : "Add optional extra"}
                    </Button>
                  </div>
                ) : null}
              </CardContent>
            </Card>
          ) : null}

          {section === "payments" || (section === "delivery" && usesLiveRoom) ? (
            <Card>
              <CardHeader>
                <CardTitle className="text-lg">Operational actions</CardTitle>
              </CardHeader>
              <CardContent className="space-y-4 text-sm">
                {section === "delivery" ? (
                  <div>
                    {retreat.replayAssets[0] && !retreat.educational ? (
                      <div className="mt-4 rounded-lg border p-4">
                        <p className="font-medium">Replay</p>
                        <p className="text-muted-foreground mt-1">
                          Recording status: {retreat.replayAssets[0].status.replaceAll("_", " ")}
                        </p>
                        <p className="text-muted-foreground mt-1">
                          {retreat.replayPublished
                            ? "Published to eligible attendees."
                            : "Not published. Recording readiness never grants access automatically."}
                        </p>
                        <Button
                          type="button"
                          variant={retreat.replayPublished ? "outline" : "default"}
                          className="mt-3 w-full"
                          disabled={
                            actionLoading !== "" || retreat.replayAssets[0].status !== "ready"
                          }
                          onClick={() =>
                            void runRetreatAction("replay", () =>
                              fetch(`/api/admin/retreats/${retreat.id}/replay`, {
                                method: "POST",
                                headers: { "Content-Type": "application/json" },
                                body: JSON.stringify({
                                  action: retreat.replayPublished ? "revoke" : "publish",
                                  replayAssetId: retreat.replayAssets[0].id,
                                }),
                              })
                            )
                          }
                        >
                          {retreat.replayPublished ? "Revoke replay access" : "Publish replay"}
                        </Button>
                      </div>
                    ) : null}
                  </div>
                ) : null}
                {section === "delivery" && usesLiveRoom ? (
                  <div className="rounded-lg border p-4">
                    <div className="flex items-start gap-3">
                      <Video className="text-brand-accent mt-1 h-5 w-5" />
                      <div className="min-w-0 flex-1">
                        <p className="font-medium">Live video room</p>
                        <p className="text-muted-foreground mt-1">
                          {retreat.liveRoomPrepared
                            ? "Ready"
                            : retreat.roomSetupError
                              ? "Couldn't be prepared"
                              : "Not prepared yet"}
                        </p>
                        {retreat.roomSetupError ? (
                          <p className="mt-2 text-red-700">{retreat.roomSetupError}</p>
                        ) : null}
                      </div>
                    </div>
                    <div className="bg-secondary/20 mt-4 flex items-start justify-between gap-4 rounded-lg border p-3">
                      <div>
                        <Label htmlFor="retreat-community-mode">Show everyone on screen</Label>
                        <p
                          id="retreat-community-mode-description"
                          className="text-muted-foreground mt-1 text-xs"
                        >
                          When off, attendees see only the host. The host can still change this
                          during the session.
                        </p>
                      </div>
                      <Switch
                        id="retreat-community-mode"
                        checked={retreat.liveDisplayMode === "gallery"}
                        disabled={actionLoading !== ""}
                        aria-describedby="retreat-community-mode-description"
                        onCheckedChange={(checked) => void updateCommunityMode(checked)}
                      />
                    </div>
                    {retreat.liveRoomPrepared ? (
                      <Button asChild className="mt-4 w-full">
                        <Link href={`/dashboard/retreats/host/${retreat.id}`}>
                          <Video className="mr-2 h-4 w-4" />
                          {retreat.liveRoomState === "ended"
                            ? "View ended session"
                            : retreat.liveRoomState === "started"
                              ? "Rejoin host room"
                              : "Open host room"}
                        </Link>
                      </Button>
                    ) : (
                      <Button
                        type="button"
                        className="mt-4 w-full"
                        disabled={actionLoading !== ""}
                        onClick={() =>
                          void runRetreatAction("online-room", () =>
                            fetch(`/api/admin/retreats/${retreat.id}/online-room`, {
                              method: "POST",
                            })
                          )
                        }
                      >
                        <Video className="mr-2 h-4 w-4" />
                        {actionLoading === "online-room" ? "Preparing..." : "Prepare live room"}
                      </Button>
                    )}
                  </div>
                ) : null}

                <div hidden={section !== "payments"} className="rounded-lg border p-4">
                  <RetreatPaymentReminders
                    retreatId={retreat.id}
                    disabled={
                      actionLoading !== "" || ["completed", "cancelled"].includes(retreat.status)
                    }
                    onSend={(mode) =>
                      runRetreatAction(mode === "due" ? "balance-due" : "chaser", () =>
                        fetch(`/api/admin/retreats/${retreat.id}/balance-emails`, {
                          method: "POST",
                          headers: { "Content-Type": "application/json" },
                          body: JSON.stringify({ mode }),
                        })
                      )
                    }
                  />
                </div>
              </CardContent>
            </Card>
          ) : null}

          {evidence && section === "payments" ? (
            <Card>
              <CardHeader>
                <CardTitle className="text-lg">Owner-admin legal evidence</CardTitle>
              </CardHeader>
              <CardContent className="space-y-5 text-sm">
                <div className="space-y-3">
                  <p className="text-muted-foreground text-xs tracking-wide uppercase">
                    Guest bookings
                  </p>
                  {evidence.bookings.length === 0 ? (
                    <p className="text-muted-foreground">No guest acceptance evidence recorded.</p>
                  ) : (
                    evidence.bookings.map((booking) => (
                      <div key={booking.id} className="rounded-lg border p-3">
                        <p className="font-medium">{booking.purchaserEmail}</p>
                        <p className="text-muted-foreground mt-1 text-xs">
                          Booking {booking.id} · {booking.bookingStatus} · {booking.paymentStatus}
                        </p>
                        <div className="mt-3 space-y-2">
                          {booking.guestAcceptances.map((event) => (
                            <div key={event.id} className="bg-muted/40 rounded-md px-3 py-2">
                              <p>
                                {event.type.replaceAll("_", " ")} · {event.version}
                              </p>
                              <p className="text-muted-foreground text-xs">
                                {new Date(event.acceptedAt).toLocaleString("en-GB")} ·{" "}
                                {event.surface}
                              </p>
                            </div>
                          ))}
                        </div>
                      </div>
                    ))
                  )}
                </div>

                <div className="space-y-3">
                  <p className="text-muted-foreground text-xs tracking-wide uppercase">
                    Guest gifts
                  </p>
                  {evidence.gifts.length === 0 ? (
                    <p className="text-muted-foreground">No guest gift evidence recorded.</p>
                  ) : (
                    evidence.gifts.map((gift) => (
                      <div key={gift.id} className="rounded-lg border p-3">
                        <p className="font-medium">{gift.purchaserEmail}</p>
                        <p className="text-muted-foreground mt-1 text-xs">
                          Gift {gift.id} · {gift.status} · Recipient {gift.recipientEmail}
                        </p>
                        <div className="mt-3 space-y-2">
                          {gift.guestAcceptances.map((event) => (
                            <div key={event.id} className="bg-muted/40 rounded-md px-3 py-2">
                              <p>
                                {event.type.replaceAll("_", " ")} · {event.version}
                              </p>
                              <p className="text-muted-foreground text-xs">
                                {new Date(event.acceptedAt).toLocaleString("en-GB")} ·{" "}
                                {event.surface}
                              </p>
                            </div>
                          ))}
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </CardContent>
            </Card>
          ) : null}
        </div>

        {retreat.gifts.length > 0 && section === "payments" ? (
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-lg">
                <Gift className="text-brand-accent h-5 w-5" />
                Gift purchases
              </CardTitle>
            </CardHeader>
            <CardContent className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="text-muted-foreground border-b">
                  <tr>
                    <th className="py-3 pr-4">Purchaser</th>
                    <th className="py-3 pr-4">Recipient</th>
                    <th className="py-3 pr-4">Place</th>
                    <th className="py-3 pr-4">Payment</th>
                    <th className="py-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {retreat.gifts.map((gift) => (
                    <tr key={gift.id} className="border-border/50 border-b">
                      <td className="py-3 pr-4">
                        <p>{gift.purchaserName}</p>
                        <p className="text-muted-foreground mt-1 text-xs">{gift.purchaserEmail}</p>
                      </td>
                      <td className="py-3 pr-4">
                        <p>{gift.recipientName}</p>
                        <p className="text-muted-foreground mt-1 text-xs">{gift.recipientEmail}</p>
                        <p className="text-muted-foreground mt-1 text-xs">
                          {gift.deliveryEmailSentAt
                            ? `Invite sent to ${gift.deliveryTarget === "buyer" ? "buyer" : "recipient"}`
                            : "Invite pending"}
                        </p>
                        {usesLiveRoom && gift.status === "purchased" ? (
                          <p className="text-muted-foreground mt-1 text-xs">
                            {gift.liveReminder24hSentAt
                              ? "Reminder sent"
                              : "Reminder goes out the day before"}
                          </p>
                        ) : null}
                      </td>
                      <td className="py-3 pr-4">
                        <p>{gift.roomLabel || "Retreat place"}</p>
                        <p className="text-muted-foreground mt-1 text-xs">
                          {gift.guestCount} {gift.guestCount === 1 ? "guest" : "guests"}
                        </p>
                      </td>
                      <td className="py-3 pr-4">
                        <Badge variant={badgeVariant(gift.status)}>
                          {gift.status.replaceAll("_", " ")}
                        </Badge>
                        <p className="text-muted-foreground mt-1 text-xs">
                          {formatCurrency(gift.totalPaidPence - gift.refundedAmountPence)}
                        </p>
                      </td>
                      <td className="py-3 text-right">
                        {gift.cancellationRequest &&
                        ["requested", "failed"].includes(gift.cancellationRequest.status) ? (
                          <div className="flex flex-wrap justify-end gap-2">
                            {gift.cancellationRequest.manualReview && (
                              <p className="text-sm">
                                Manual review required. Minimum refund{" "}
                                {formatCurrency(gift.cancellationRequest.refundableAmountPence)}
                              </p>
                            )}
                            <Button
                              type="button"
                              size="sm"
                              disabled={actionLoading !== ""}
                              onClick={() => {
                                const request = gift.cancellationRequest!;
                                const reviewedAmountPence = promptRefund(
                                  request.manualReview ? request.refundableAmountPence : undefined
                                );
                                if (reviewedAmountPence === null) return;
                                if (
                                  reviewedAmountPence !== undefined &&
                                  !window.confirm(
                                    `Approve the gift cancellation and submit ${formatCurrency(reviewedAmountPence)} to Stripe?`
                                  )
                                )
                                  return;
                                void runRetreatAction("gift-cancellation", () =>
                                  fetch(
                                    `/api/admin/retreats/gift-cancellations/${gift.cancellationRequest!.id}`,
                                    {
                                      method: "POST",
                                      headers: { "Content-Type": "application/json" },
                                      body: JSON.stringify({
                                        action: "approve",
                                        reviewedAmountPence,
                                      }),
                                    }
                                  )
                                );
                              }}
                            >
                              {gift.cancellationRequest.status === "failed"
                                ? "Retry refund"
                                : "Approve cancellation"}
                            </Button>
                            {gift.cancellationRequest.status === "requested" ? (
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                disabled={actionLoading !== ""}
                                onClick={() => {
                                  const reason = window.prompt("Reason for rejecting this request");
                                  if (!reason?.trim()) return;
                                  void runRetreatAction("gift-cancellation", () =>
                                    fetch(
                                      `/api/admin/retreats/gift-cancellations/${gift.cancellationRequest!.id}`,
                                      {
                                        method: "POST",
                                        headers: { "Content-Type": "application/json" },
                                        body: JSON.stringify({ action: "reject", reason }),
                                      }
                                    )
                                  );
                                }}
                              >
                                Reject
                              </Button>
                            ) : null}
                          </div>
                        ) : gift.status === "purchased" ? (
                          <div className="flex flex-wrap justify-end gap-2">
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              disabled={actionLoading !== ""}
                              onClick={() => {
                                const recipientEmail = window.prompt(
                                  "Correct recipient email",
                                  gift.recipientEmail
                                );
                                if (!recipientEmail || recipientEmail === gift.recipientEmail)
                                  return;
                                void runRetreatAction("gift-recipient", () =>
                                  fetch(
                                    `/api/admin/retreats/${retreat.id}/gifts/${gift.id}/recipient`,
                                    {
                                      method: "PATCH",
                                      headers: { "Content-Type": "application/json" },
                                      body: JSON.stringify({ recipientEmail }),
                                    }
                                  )
                                );
                              }}
                            >
                              Correct email
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              disabled={actionLoading !== ""}
                              onClick={() =>
                                void runRetreatAction("gift-recipient", () =>
                                  fetch(
                                    `/api/admin/retreats/${retreat.id}/gifts/${gift.id}/recipient`,
                                    {
                                      method: "PATCH",
                                      headers: { "Content-Type": "application/json" },
                                      body: JSON.stringify({ action: "resend" }),
                                    }
                                  )
                                )
                              }
                            >
                              Resend invite
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              disabled={actionLoading !== ""}
                              onClick={() => {
                                const reviewedAmountPence = promptRefund(gift.minimumRefundPence);
                                if (reviewedAmountPence === null) return;
                                if (
                                  !window.confirm(
                                    reviewedAmountPence === undefined
                                      ? "Cancel this unredeemed gift and submit the policy-based refund? This cannot be undone."
                                      : `Cancel this unredeemed gift and submit ${formatCurrency(reviewedAmountPence)} to Stripe? This cannot be undone.`
                                  )
                                ) {
                                  return;
                                }
                                void runRetreatAction("gift-refund", () =>
                                  fetch(
                                    `/api/admin/retreats/${retreat.id}/gifts/${gift.id}/refund`,
                                    {
                                      method: "POST",
                                      headers: { "Content-Type": "application/json" },
                                      body: JSON.stringify({ reviewedAmountPence }),
                                    }
                                  )
                                );
                              }}
                            >
                              Refund gift
                            </Button>
                          </div>
                        ) : (
                          <span className="text-muted-foreground text-xs">No action needed</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </CardContent>
          </Card>
        ) : null}

        {section === "payments" ? (
          <Card>
            <CardHeader>
              <CardTitle className="text-lg">Cancellation requests</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              {retreat.bookings.some((booking) => booking.cancellationRequests.length > 0) ? (
                retreat.bookings.flatMap((booking) =>
                  booking.cancellationRequests.map((request) => (
                    <div key={request.id} className="rounded-lg border p-4 text-sm">
                      <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <p className="font-medium">{booking.purchaserName}</p>
                            <Badge variant={badgeVariant(request.status)}>
                              {request.status.replaceAll("_", " ")}
                            </Badge>
                          </div>
                          <p className="text-muted-foreground mt-1">{booking.purchaserEmail}</p>
                          <p className="mt-3">
                            {request.manualReview
                              ? "Manual review required. Minimum refund"
                              : "Refund"}{" "}
                            {formatCurrency(request.refundableAmountPence)}
                          </p>
                          {request.reason ? (
                            <p className="text-muted-foreground mt-2">
                              Customer note: {request.reason}
                            </p>
                          ) : null}
                          {request.adminDecisionReason ? (
                            <p className="text-muted-foreground mt-2">
                              Decision note: {request.adminDecisionReason}
                            </p>
                          ) : null}
                        </div>
                        {["requested", "failed"].includes(request.status) ? (
                          <div className="flex shrink-0 flex-col gap-2 sm:flex-row">
                            <Button
                              type="button"
                              disabled={actionLoading !== ""}
                              onClick={() =>
                                void decideCancellation(
                                  request.id,
                                  "approve",
                                  request.manualReview ? request.refundableAmountPence : undefined
                                )
                              }
                            >
                              {request.status === "failed" ? "Retry refund" : "Approve and refund"}
                            </Button>
                            {request.status === "requested" ? (
                              <Button
                                type="button"
                                variant="outline"
                                disabled={actionLoading !== ""}
                                onClick={() => void decideCancellation(request.id, "reject")}
                              >
                                Reject
                              </Button>
                            ) : null}
                          </div>
                        ) : null}
                      </div>
                    </div>
                  ))
                )
              ) : (
                <p className="text-muted-foreground text-sm">No cancellation requests.</p>
              )}
            </CardContent>
          </Card>
        ) : null}
      </div>
    </AdminLayout>
  );
}
