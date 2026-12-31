"use client";

import { useId, useState } from "react";
import type { QuestionChange } from "@/hooks/use-workshop-questions";
import type { WorkshopQuestionDto } from "@/lib/retreats/workshop-questions";

// Follows the surrounding text colour, so it works in the dark live room and on light pages.
const field =
  "mt-1 w-full rounded-lg border border-current/40 bg-current/5 px-3 py-2 text-sm font-normal placeholder:text-current/60";
const quiet = "text-current/75";
const label = `block text-xs font-medium ${quiet}`;
const card = "rounded-lg border border-current/15 bg-current/5 p-3 text-sm";
const answerBlock = "border-brand-accent-muted border-l-2 pl-3 break-words whitespace-pre-line";
// One filled button per card, so the main step stands out from the alternatives.
const primary =
  "bg-brand-accent min-h-8 rounded-lg px-3 py-1.5 text-sm font-medium text-white hover:brightness-110 disabled:opacity-50";
const button =
  "min-h-8 rounded-lg border border-current/30 px-3 py-1.5 text-sm font-normal hover:bg-current/10 disabled:opacity-50";
const plain = `min-h-8 rounded-lg px-2 py-1.5 text-sm font-normal ${quiet} underline-offset-4 hover:underline disabled:opacity-50`;

const messageOf = (error: unknown) =>
  error instanceof Error ? error.message : "Something went wrong. Please try again.";

export function AskQuestionForm({ onAsk }: { onAsk: (text: string) => Promise<void> }) {
  const id = useId();
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  return (
    <form
      className="space-y-2"
      onSubmit={async (event) => {
        event.preventDefault();
        setSending(true);
        setError("");
        setNotice("");
        try {
          await onAsk(text.trim());
          setText("");
          setNotice("Your question has been sent.");
        } catch (askError) {
          setError(messageOf(askError));
        } finally {
          setSending(false);
        }
      }}
    >
      <label htmlFor={id} className="text-sm font-medium">
        Ask a question
      </label>
      <textarea
        id={id}
        rows={3}
        required
        maxLength={1000}
        value={text}
        onChange={(event) => setText(event.target.value)}
        aria-describedby={`${id}-help`}
        className={field}
      />
      <p id={`${id}-help`} className={`text-xs ${quiet}`}>
        Only Shruti and any workshop helpers can see your question. If it’s shared, your name isn’t.
      </p>
      <button type="submit" className={primary} disabled={sending || !text.trim()}>
        {sending ? "Sending…" : "Send question"}
      </button>
      <p role="status" className="text-sm">
        {notice}
      </p>
      {error ? (
        <p role="alert" className="text-sm font-medium">
          {error}
        </p>
      ) : null}
    </form>
  );
}

function HostQuestion({
  question,
  onChange,
}: {
  question: WorkshopQuestionDto;
  onChange: (id: string, change: QuestionChange) => Promise<void>;
}) {
  const id = useId();
  const [editing, setEditing] = useState(false);
  const [answer, setAnswer] = useState("");
  const [sharedText, setSharedText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const save = async (change: QuestionChange) => {
    setBusy(true);
    setError("");
    try {
      await onChange(question.id, change);
      setEditing(false);
    } catch (changeError) {
      setError(messageOf(changeError));
    } finally {
      setBusy(false);
    }
  };
  const written = (shared: boolean) =>
    void save({ answer, sharedText: sharedText.trim() || question.text, shared });
  return (
    <li className={`space-y-2.5 ${card}`}>
      <p className={`text-xs ${quiet}`}>
        {question.asker}
        {question.fromChat ? " · from chat" : ""}
        {question.status === "answered" ? " · answered" : ""}
        {question.status === "dismissed" ? " · set aside" : ""}
        {question.shared ? " · shared" : ""}
      </p>
      <p className="text-base leading-snug font-medium break-words">{question.text}</p>
      {question.answer && !editing ? <p className={answerBlock}>{question.answer}</p> : null}
      {editing ? (
        <div className="space-y-3 border-t border-current/15 pt-3">
          <div>
            <label htmlFor={`${id}-answer`} className={label}>
              Answer
            </label>
            <textarea
              id={`${id}-answer`}
              rows={4}
              maxLength={4000}
              className={field}
              value={answer}
              onChange={(event) => setAnswer(event.target.value)}
            />
          </div>
          <div>
            <label htmlFor={`${id}-shared`} className={label}>
              Question as everyone will see it
            </label>
            <textarea
              id={`${id}-shared`}
              rows={2}
              maxLength={1000}
              className={field}
              value={sharedText}
              onChange={(event) => setSharedText(event.target.value)}
              aria-describedby={`${id}-shared-help`}
            />
            <p id={`${id}-shared-help`} className={`mt-1 text-xs ${quiet}`}>
              Take out anything personal before sharing. The asker’s name is never shown.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className={primary}
              disabled={busy || !answer.trim()}
              onClick={() => written(true)}
            >
              Save and share with everyone
            </button>
            <button
              type="button"
              className={button}
              disabled={busy || !answer.trim()}
              onClick={() => written(false)}
            >
              Save for the asker only
            </button>
            <button type="button" className={plain} onClick={() => setEditing(false)}>
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className={question.status === "open" ? primary : button}
            onClick={() => {
              setAnswer(question.answer || "");
              setSharedText(question.sharedText || question.text);
              setEditing(true);
            }}
          >
            {question.answer ? "Edit answer" : "Write an answer"}
          </button>
          {question.shared ? (
            <button
              type="button"
              className={button}
              disabled={busy}
              onClick={() => void save({ shared: false })}
            >
              Stop sharing
            </button>
          ) : null}
          {question.status === "open" ? (
            <>
              <button
                type="button"
                className={button}
                disabled={busy}
                onClick={() => void save({ status: "answered" })}
              >
                Answered aloud
              </button>
              <button
                type="button"
                className={plain}
                disabled={busy}
                onClick={() => void save({ status: "dismissed" })}
              >
                Set aside
              </button>
            </>
          ) : (
            <button
              type="button"
              className={button}
              disabled={busy}
              onClick={() => void save({ status: "open" })}
            >
              Reopen
            </button>
          )}
        </div>
      )}
      {error ? (
        <p role="alert" className="font-medium">
          {error}
        </p>
      ) : null}
    </li>
  );
}

export function HostQuestionList({
  questions,
  error,
  onChange,
}: {
  questions: WorkshopQuestionDto[] | null;
  error: string;
  onChange: (id: string, change: QuestionChange) => Promise<void>;
}) {
  if (!questions) return <p role={error ? "alert" : "status"}>{error || "Loading questions…"}</p>;
  const open = questions.filter((question) => question.status === "open");
  const done = questions.filter((question) => question.status !== "open");
  return (
    <div className="space-y-4">
      {error ? (
        <p role="alert" className="text-sm">
          New questions can’t be loaded at the moment.
        </p>
      ) : null}
      {open.length ? (
        <ul aria-label="Unanswered questions" className="space-y-3">
          {open.map((question) => (
            <HostQuestion key={question.id} question={question} onChange={onChange} />
          ))}
        </ul>
      ) : (
        <p className="text-sm">No unanswered questions.</p>
      )}
      {done.length ? (
        <details>
          <summary className={`cursor-pointer text-sm ${quiet}`}>
            Dealt with ({done.length})
          </summary>
          <ul className="mt-3 space-y-3">
            {done.map((question) => (
              <HostQuestion key={question.id} question={question} onChange={onChange} />
            ))}
          </ul>
        </details>
      ) : null}
    </div>
  );
}

/** An attendee's own questions, and the answers shared with everyone. */
export function AttendeeQuestionList({ questions }: { questions: WorkshopQuestionDto[] | null }) {
  const mine = questions?.filter((question) => question.isMine) || [];
  const shared = questions?.filter((question) => question.shared && !question.isMine) || [];
  const list = (items: WorkshopQuestionDto[], heading: string) =>
    items.length ? (
      <section aria-label={heading} className="space-y-2">
        <h3 className={`text-xs font-medium ${quiet}`}>{heading}</h3>
        <ul className="space-y-2">
          {items.map((question) => (
            <li key={question.id} className={card}>
              <p className="font-medium break-words">{question.text}</p>
              {question.answer ? (
                <p className={`mt-2 ${answerBlock}`}>{question.answer}</p>
              ) : (
                <p className={`mt-1 text-xs ${quiet}`}>
                  {question.status === "answered" ? "Answered in the workshop" : "Sent"}
                </p>
              )}
            </li>
          ))}
        </ul>
      </section>
    ) : null;
  return (
    <div className="space-y-4">
      {list(mine, "Your questions")}
      {list(shared, "Answers for everyone")}
    </div>
  );
}
