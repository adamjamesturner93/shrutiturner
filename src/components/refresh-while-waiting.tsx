"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";

const EVERY_MS = 3_000;
const TRIES = 40;

/**
 * Asks the server for this page again until it no longer renders this, for up to two minutes, and
 * says which of the two is happening.
 */
export function RefreshWhileWaiting({ checking, stopped }: { checking: string; stopped: string }) {
  const router = useRouter();
  const [hasStopped, setHasStopped] = useState(false);
  useEffect(() => {
    let tries = 0;
    const timer = setInterval(() => {
      if (tries++ < TRIES) return router.refresh();
      clearInterval(timer);
      setHasStopped(true);
    }, EVERY_MS);
    return () => clearInterval(timer);
  }, [router]);
  return (
    <p role="status" className="text-muted-foreground mx-auto mt-3 max-w-xl leading-relaxed">
      {hasStopped ? stopped : checking}
    </p>
  );
}
