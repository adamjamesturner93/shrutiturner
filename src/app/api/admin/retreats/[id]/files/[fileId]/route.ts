import { NextResponse } from "next/server";
import { apiOk, handleApiRoute, parseJsonBody } from "@/lib/api/route";
import { teachingError } from "@/lib/retreats/teaching-route";
import {
  getAdminFileLink,
  removeWorkshopFile,
  updateWorkshopFile,
} from "@/lib/retreats/workshop-files";

type Context = { params: Promise<{ id: string; fileId: string }> };

export const GET = handleApiRoute(
  async (_request, context) => {
    const { id, fileId } = await (context as Context).params;
    try {
      const response = NextResponse.redirect(await getAdminFileLink(id, fileId), 303);
      response.headers.set("Cache-Control", "no-store");
      return response;
    } catch (error) {
      throw teachingError(error);
    }
  },
  { auth: "staff_admin" }
);

export const PATCH = handleApiRoute(
  async ({ request }, context) => {
    const { id, fileId } = await (context as Context).params;
    const change = await parseJsonBody<unknown>(request);
    try {
      return apiOk(await updateWorkshopFile(id, fileId, change));
    } catch (error) {
      throw teachingError(error);
    }
  },
  { auth: "staff_admin" }
);

export const DELETE = handleApiRoute(
  async (_request, context) => {
    const { id, fileId } = await (context as Context).params;
    try {
      return apiOk(await removeWorkshopFile(id, fileId));
    } catch (error) {
      throw teachingError(error);
    }
  },
  { auth: "staff_admin" }
);
