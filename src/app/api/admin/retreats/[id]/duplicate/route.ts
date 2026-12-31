import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import {
  apiCreated,
  badRequest,
  conflict,
  handleApiRoute,
  notFound,
  parseJsonBody,
} from "@/lib/api/route";
import { duplicateEducationalWorkshop } from "@/lib/retreats/creation-service";

export const POST = handleApiRoute(
  async ({ request, sessionUser }, handlerContext) => {
    const { id } = await (handlerContext as { params: Promise<{ id: string }> }).params;
    const body = await parseJsonBody<unknown>(request);
    try {
      const result = await duplicateEducationalWorkshop(sessionUser!.id, id, body);
      revalidatePath("/admin/retreats");
      return apiCreated(result);
    } catch (error) {
      if (error instanceof ZodError) throw badRequest("Choose a start date and time.");
      const message = error instanceof Error ? error.message : "";
      if (message === "NOT_FOUND") throw notFound("Workshop not found.");
      if (message === "START_MUST_BE_FUTURE") throw badRequest("Choose a future start date.");
      if (message === "NOT_EDUCATIONAL_WORKSHOP")
        throw conflict("Only educational workshops can be duplicated.");
      if (message === "CREATION_REQUEST_CONFLICT")
        throw conflict("This request was already used. Close this window and try again.");
      if (message === "INVALID_CAPACITY")
        throw conflict("The live room size leaves no places to sell. Check it in Site settings.");
      throw error;
    }
  },
  { auth: "staff_admin" }
);
