import { Badge } from "../ui/badge";
import type { AdminHealthProfileDto } from "@/lib/api/types";

/** Full health profile card for member detail — shows per-category breakdowns with detail text */
export function HealthProfileCard({
  profile,
}: {
  memberId: string;
  profile?: AdminHealthProfileDto | null;
}) {
  const categories = profile?.categories ?? [];
  const additionalNotes = profile?.additionalNotes ?? "";
  const lastUpdated = profile?.lastUpdated ?? "";

  if (!profile) {
    return (
      <div className="bg-secondary/30 text-muted-foreground rounded-lg p-4 text-sm">
        No health profile on file.
      </div>
    );
  }

  if (categories.length === 0 && !additionalNotes) {
    return (
      <div className="bg-secondary/30 text-muted-foreground rounded-lg p-4 text-sm">
        {profile.declarationStatus === "none_declared"
          ? "The member has declared that there is nothing relevant to share."
          : "No health conditions on file."}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {categories.map((cat) => (
        <div key={cat.categoryId}>
          <p className="text-muted-foreground mb-1.5 text-xs">{cat.categoryTitle}</p>
          <div className="space-y-1.5">
            {cat.conditions.map((c, index) => (
              <div key={`${cat.categoryId}-${c.key}-${index}`}>
                <Badge
                  variant="outline"
                  className="border-amber-200 bg-amber-50 text-xs text-amber-800"
                >
                  {c.label}
                </Badge>
                {c.detail && (
                  <p className="text-muted-foreground mt-1 ml-1 text-xs leading-relaxed">
                    {c.detail}
                  </p>
                )}
              </div>
            ))}
          </div>
        </div>
      ))}

      {additionalNotes && (
        <div className="rounded-lg border border-amber-100 bg-amber-50/50 p-3">
          <p className="text-muted-foreground mb-1 text-xs">Additional notes</p>
          <p className="text-sm leading-relaxed">{additionalNotes}</p>
        </div>
      )}

      {lastUpdated && (
        <p className="text-muted-foreground text-xs">
          Last updated:{" "}
          {new Date(lastUpdated).toLocaleDateString("en-GB", {
            day: "numeric",
            month: "short",
            year: "numeric",
          })}
        </p>
      )}
    </div>
  );
}
