import { useState, useRef, useEffect } from "react";
import { X, Send } from "lucide-react";
export interface ChatMessage {
  id: string;
  userId?: string;
  sender: string;
  text: string;
  time: string;
  isLocal: boolean;
  type?: "message" | "announcement";
}

interface ChatPanelProps {
  messages: ChatMessage[];
  onClose: () => void;
  onSendMessage: (text: string) => Promise<void> | void;
  onSendAnnouncement?: (text: string) => Promise<void> | void;
  /** Hosts of workshops that take questions can add a message to them. */
  onAddToQuestions?: (messageId: string) => Promise<void>;
  /** Messages can be read but not sent. */
  closed?: boolean;
  /** The panel's own title and close button are left out when it sits inside tabs. */
  embedded?: boolean;
}

export function ChatPanel({
  messages,
  onClose,
  onSendMessage,
  onSendAnnouncement,
  onAddToQuestions,
  closed = false,
  embedded = false,
}: ChatPanelProps) {
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [added, setAdded] = useState<ReadonlySet<string>>(new Set());
  const messagesEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  const handleSend = async () => {
    if (!input.trim()) return;
    setSending(true);
    setError("");
    try {
      await onSendMessage(input.trim());
      setInput("");
    } catch (sendError) {
      setError(sendError instanceof Error ? sendError.message : "Unable to send message.");
    } finally {
      setSending(false);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      void handleSend();
    }
  };

  return (
    <aside
      aria-label="Live chat"
      className="bg-video-panel flex min-h-0 w-full flex-1 flex-col border-l border-white/5"
    >
      {/* Header */}
      {embedded ? null : (
        <div className="flex items-center justify-between border-b border-white/5 px-4 py-3">
          <span className="text-sm text-white/80">Live Chat</span>
          <button
            type="button"
            aria-label="Close live chat"
            onClick={onClose}
            className="text-white/40 transition-colors hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Messages */}
      <div
        role="log"
        aria-live="polite"
        aria-relevant="additions"
        className="flex-1 space-y-3 overflow-y-auto px-3 py-3"
      >
        {messages.map((msg) => (
          <div
            key={msg.id}
            className={
              msg.type === "announcement"
                ? "rounded-lg border border-amber-300/25 bg-amber-300/10 p-2"
                : undefined
            }
          >
            <div className="flex items-baseline gap-2">
              <span
                className={`text-xs ${msg.isLocal ? "text-brand-accent-light" : "text-white/70"}`}
              >
                {msg.sender}
              </span>
              <span className={`text-micro ${embedded ? "text-white/80" : "text-white/30"}`}>
                {msg.time}
              </span>
            </div>
            <p className="mt-0.5 text-sm leading-relaxed text-white/90">{msg.text}</p>
            {onAddToQuestions ? (
              <button
                type="button"
                disabled={added.has(msg.id)}
                aria-label={`Add ${msg.sender}’s message to questions: ${msg.text}`}
                className="mt-1 min-h-6 text-xs text-white/80 underline underline-offset-2 disabled:no-underline"
                onClick={async () => {
                  setError("");
                  try {
                    await onAddToQuestions(msg.id);
                    setAdded((current) => new Set(current).add(msg.id));
                  } catch (addError) {
                    setError(
                      addError instanceof Error ? addError.message : "Unable to add this question."
                    );
                  }
                }}
              >
                {added.has(msg.id) ? "Added to questions" : "Add to questions"}
              </button>
            ) : null}
          </div>
        ))}
        <div ref={messagesEndRef} />
      </div>

      {/* Input */}
      <div className="border-t border-white/5 p-3">
        {closed ? <p className="text-sm text-white/80">Chat is closed at the moment.</p> : null}
        <div className={closed ? "hidden" : "flex gap-2"}>
          <input
            aria-label="Chat message"
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="Type a message..."
            className="focus:border-brand-accent flex-1 rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-sm text-white transition-colors outline-none placeholder:text-white/30"
          />
          <button
            type="button"
            aria-label="Send chat message"
            onClick={() => void handleSend()}
            disabled={!input.trim() || sending}
            className="bg-brand-accent hover:bg-brand-accent/80 rounded-lg p-2 text-white transition-colors disabled:opacity-30"
          >
            <Send className="h-4 w-4" />
          </button>
        </div>
        {error ? (
          <p role="alert" className="mt-2 text-xs text-red-200">
            {error}
          </p>
        ) : null}
        {onSendAnnouncement && !closed ? (
          <button
            type="button"
            onClick={async () => {
              if (!input.trim()) return;
              setSending(true);
              setError("");
              try {
                await onSendAnnouncement(input.trim());
                setInput("");
              } catch (sendError) {
                setError(
                  sendError instanceof Error ? sendError.message : "Unable to send announcement."
                );
              } finally {
                setSending(false);
              }
            }}
            disabled={!input.trim() || sending}
            className="mt-2 w-full rounded-lg border border-amber-300/30 px-3 py-2 text-xs text-amber-100 transition-colors hover:bg-amber-300/10 disabled:opacity-30"
          >
            Send as announcement
          </button>
        ) : null}
      </div>
    </aside>
  );
}
