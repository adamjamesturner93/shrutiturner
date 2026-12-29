"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

const EVERY_MS = 3_000;
const TRIES = 40;

/** Asks the server for this page again until it no longer renders this, for up to two minutes. */
export function RefreshWhileWaiting() {
  const router = useRouter();
  useEffect(() => {
    let tries = 0;
    const timer = setInterval(() => {
      router.refresh();
      if (++tries >= TRIES) clearInterval(timer);
    }, EVERY_MS);
    return () => clearInterval(timer);
  }, [router]);
  return null;
}
