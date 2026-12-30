"use client";
import { useCallback, useEffect, useRef, useState, type SetStateAction } from "react";

const DEFAULT_INTERVAL_MS = 5000;

export function useLiveStatus<T>(
  url: string,
  initial: T,
  intervalMs: (data: T) => number = () => DEFAULT_INTERVAL_MS
) {
  const [data, setData] = useState(initial);
  const [error, setError] = useState(false);
  const sequence = useRef(0);
  const delay = intervalMs(data);
  const refresh = useCallback(async () => {
    const request = ++sequence.current;
    try {
      const response = await fetch(url, { cache: "no-store" });
      if (!response.ok) throw new Error("Status unavailable");
      const next = (await response.json()) as T;
      if (request === sequence.current) {
        setData(next);
        setError(false);
      }
    } catch {
      if (request === sequence.current) setError(true);
    }
  }, [url]);
  useEffect(() => {
    const requests = sequence;
    void refresh();
    const update = () => void refresh();
    window.addEventListener("focus", update);
    window.addEventListener("online", update);
    return () => {
      requests.current++;
      window.removeEventListener("focus", update);
      window.removeEventListener("online", update);
    };
  }, [refresh]);
  useEffect(() => {
    const interval = window.setInterval(() => void refresh(), delay);
    return () => window.clearInterval(interval);
  }, [delay, refresh]);
  const update = useCallback((value: SetStateAction<T>) => {
    sequence.current++;
    setData(value);
  }, []);
  return { data, error, refresh, setData: update };
}
