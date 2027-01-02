import { handleApiRoute } from "@/lib/api/route";
import { teachingError } from "@/lib/retreats/teaching-route";
import { exportReplayChat } from "@/lib/retreats/workshop-replay";

export const GET = handleApiRoute(
  async (_request, context) => {
    const { id } = await (context as { params: Promise<{ id: string }> }).params;
    try {
      const { fileName, text } = await exportReplayChat(id);
      return new Response(text, {
        headers: {
          "Content-Type": "text/plain; charset=utf-8",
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
