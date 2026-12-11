import { NextResponse } from "next/server";
import { requireStaffAdminUser } from "@/lib/api/auth-user";
import { listClassTimetableRules } from "@/lib/classes/timetable-service";

export async function GET() {
  try {
    await requireStaffAdminUser();
    const rows = await listClassTimetableRules();
    return NextResponse.json(rows);
  } catch (error) {
    if (error instanceof Error && error.message === "UNAUTHORIZED") {
      return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
    }
    if (error instanceof Error && error.message === "FORBIDDEN") {
      return NextResponse.json({ message: "Forbidden" }, { status: 403 });
    }

    console.error("GET /api/admin/classes/timetables failed", error);
    return NextResponse.json({ message: "Failed to load class timetables" }, { status: 500 });
  }
}

export { retiredStaffAction as POST } from "@/lib/classes/retired-offer";
