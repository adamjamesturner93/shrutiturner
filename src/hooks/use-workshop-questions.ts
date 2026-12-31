"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { WorkshopQuestionDto, WorkshopQuestionsDto } from "@/lib/retreats/workshop-questions";

export type QuestionChange = Partial<{
  status: WorkshopQuestionDto["status"];
  answer: string;
  shared: boolean;
  sharedText: string;
}>;

async function request<T>(url: string, method: string, body?: unknown): Promise<T> {
  const response = await fetch(url, {
    method,
    cache: "no-store",
    ...(body
      ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }
      : {}),
  });
  const payload = (await response.json().catch(() => null)) as {
    data?: T;
    error?: { message?: string };
  } | null;
  if (!response.ok || !payload?.data)
    throw new Error(payload?.error?.message || "Something went wrong. Please try again.");
  return payload.data;
}

/** One workshop's questions. `endpoint` is null when the workshop doesn't take questions. */
export function useWorkshopQuestions(endpoint: string | null, pollMs = 0) {
  const [questions, setQuestions] = useState<WorkshopQuestionDto[] | null>(null);
  const [error, setError] = useState("");
  const latest = useRef(0);
  const refresh = useCallback(async () => {
    if (!endpoint) return;
    const id = ++latest.current;
    try {
      const data = await request<WorkshopQuestionsDto>(endpoint, "GET");
      if (id !== latest.current) return;
      setQuestions(data.questions);
      setError("");
    } catch (loadError) {
      if (id === latest.current)
        setError(loadError instanceof Error ? loadError.message : "Unable to load questions.");
    }
  }, [endpoint]);
  useEffect(() => {
    void refresh();
    if (!endpoint || !pollMs) return;
    const timer = setInterval(() => void refresh(), pollMs);
    return () => clearInterval(timer);
  }, [endpoint, pollMs, refresh]);

  const run = async (url: string, method: string, body: unknown) => {
    await request(url, method, body);
    await refresh();
  };
  return {
    questions,
    error,
    refresh,
    ask: (text: string) => run(endpoint!, "POST", { text }),
    addFromChat: (chatMessageId: string) => run(endpoint!, "POST", { chatMessageId }),
    change: (id: string, change: QuestionChange) => run(`${endpoint}/${id}`, "PATCH", change),
  };
}
