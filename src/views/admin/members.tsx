"use client";

import { AdminLayout } from "../../components/admin-layout";
import { Card, CardContent } from "../../components/ui/card";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import Link from "next/link";
import { useState, useMemo, useEffect } from "react";
import { Search, ChevronRight, Users, UserCheck, Shield } from "lucide-react";
import type { AdminMemberListItemDto } from "@/lib/api/types";
import { AppMetricCard, AppMetricGrid, AppPageHeader } from "@/components/app-surface";
import { InlineLoadingStatus } from "@/components/loading-region";

export function AdminMembers() {
  const [adminMembers, setAdminMembers] = useState<AdminMemberListItemDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [roleFilter, setRoleFilter] = useState<string>("all");

  useEffect(() => {
    let active = true;
    const load = async () => {
      setLoading(true);
      setError("");
      try {
        const res = await fetch("/api/admin/members", { cache: "no-store" });
        if (!res.ok) throw new Error("Failed to load members.");
        const data = (await res.json()) as AdminMemberListItemDto[];
        if (active) setAdminMembers(data);
      } catch (e) {
        if (active) setError(e instanceof Error ? e.message : "Failed to load members.");
      } finally {
        if (active) setLoading(false);
      }
    };
    void load();
    return () => {
      active = false;
    };
  }, []);

  const filtered = useMemo(() => {
    return adminMembers.filter((m) => {
      const matchesSearch =
        search === "" ||
        `${m.firstName} ${m.lastName}`.toLowerCase().includes(search.toLowerCase()) ||
        m.email.toLowerCase().includes(search.toLowerCase());
      const matchesRole =
        roleFilter === "all" ||
        (roleFilter === "instructor" && m.isInstructor) ||
        (roleFilter === "coaching" && m.isCoachingClient);
      return matchesSearch && matchesRole;
    });
  }, [adminMembers, search, roleFilter]);

  const coachingCount = adminMembers.filter((m) => m.isCoachingClient).length;
  const instructorCount = adminMembers.filter((m) => m.isInstructor).length;

  return (
    <AdminLayout title="Members - Admin">
      <div className="space-y-6">
        <AppPageHeader
          eyebrow="Member operations"
          title="Members"
          description="Everyone with an account, including coaching clients and instructors."
          meta={loading ? "Loading members..." : undefined}
        />
        {error ? (
          <p className="mt-2 text-sm text-red-600" role="alert">
            {error}
          </p>
        ) : null}

        <AppMetricGrid className="lg:grid-cols-3">
          <AppMetricCard label="Members" value={adminMembers.length} />
          <AppMetricCard label="Coaching clients" value={coachingCount} />
          <AppMetricCard label="Instructors" value={instructorCount} />
        </AppMetricGrid>

        {/* Filters */}
        <Card>
          <CardContent className="pt-6">
            <div className="flex flex-col gap-4 md:flex-row">
              <div className="relative flex-1">
                <Search className="text-muted-foreground absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2" />
                <Input
                  placeholder="Search name or email..."
                  aria-label="Search members by name or email"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  className="pl-10"
                />
              </div>
              <div className="flex flex-wrap gap-2">
                <select
                  aria-label="Filter members by role"
                  value={roleFilter}
                  onChange={(e) => setRoleFilter(e.target.value)}
                  className="border-border bg-background rounded-md border px-3 py-2 text-sm"
                >
                  <option value="all">All roles</option>
                  <option value="instructor">Instructors</option>
                  <option value="coaching">Coaching clients</option>
                </select>
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => {
                    setSearch("");
                    setRoleFilter("all");
                  }}
                  disabled={!search && roleFilter === "all"}
                >
                  Clear
                </Button>
              </div>
            </div>
            <p className="text-muted-foreground mt-3 text-sm" role="status">
              Showing {filtered.length} of {adminMembers.length} members
            </p>
          </CardContent>
        </Card>

        {/* Member list */}
        {loading ? <InlineLoadingStatus label="Loading members…" /> : null}
        <div className="space-y-2">
          {filtered.map((member) => (
            <MemberRow key={member.id} member={member} />
          ))}
          {!loading && filtered.length === 0 && (
            <Card>
              <CardContent className="py-12 text-center">
                <Users className="text-muted-foreground mx-auto mb-3 h-8 w-8" />
                <p className="text-muted-foreground">
                  {error ? "Unable to load members." : "No members match your filters."}
                </p>
              </CardContent>
            </Card>
          )}
        </div>
      </div>
    </AdminLayout>
  );
}

function MemberRow({ member }: { member: AdminMemberListItemDto }) {
  return (
    <Link href={`/admin/members/${member.id}`}>
      <Card className="hover:border-brand-accent/30 cursor-pointer transition-colors">
        <CardContent className="py-4">
          <div className="flex items-center gap-4">
            {/* Avatar */}
            <div className="bg-brand-accent text-brand-white flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-sm">
              {member.avatarInitials}
            </div>

            {/* Info */}
            <div className="min-w-0 flex-1">
              <p className="text-sm">
                {member.firstName} {member.lastName}
              </p>
              <p className="text-muted-foreground truncate text-xs">{member.email}</p>
            </div>

            {/* Role badges */}
            <div className="hidden shrink-0 items-center gap-1 sm:flex">
              {member.isInstructor && (
                <Badge className="border-brand-dark/30 bg-brand-dark/10 text-brand-dark text-xs">
                  <Shield className="mr-0.5 h-3 w-3" />
                  Instructor
                </Badge>
              )}
              {member.isCoachingClient && (
                <Badge className="border-amber-200 bg-amber-50 text-xs text-amber-700">
                  <UserCheck className="mr-0.5 h-3 w-3" />
                  Coaching
                </Badge>
              )}
            </div>

            <ChevronRight className="text-muted-foreground h-4 w-4 shrink-0" />
          </div>
        </CardContent>
      </Card>
    </Link>
  );
}
