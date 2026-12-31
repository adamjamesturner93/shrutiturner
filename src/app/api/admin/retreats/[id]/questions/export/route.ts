import { handleApiRoute } from "@/lib/api/route";
import { teachingError } from "@/lib/retreats/teaching-route";
import { exportWorkshopQuestions } from "@/lib/retreats/workshop-questions";

export const GET = handleApiRoute(
  async (_request, context) => {
    const { id } = await (context as { params: Promise<{ id: string }> }).params;
    try {
      const { fileName, csv } = await exportWorkshopQuestions(id);
      return new Response(csv, {
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="${fileName}"`,
          "Cache-Control": "no-store",
        },
      });
    } catch (error) {
      throw teachingError(error);
    }
  },
  { auth: "staff_admin" }
);
