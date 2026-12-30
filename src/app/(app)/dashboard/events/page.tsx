import { Suspense } from "react";
import { ClientHub } from "@/views/dashboard/client-hub";
export default function Page() {
  return (
    <Suspense fallback={<p>Loading events…</p>}>
      <ClientHub section="events" />
    </Suspense>
  );
}
