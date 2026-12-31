"use client";

const option = (active: boolean) =>
  `rounded-md px-3 py-2 text-sm transition-colors disabled:cursor-wait disabled:opacity-60 ${
    active ? "bg-white font-medium text-black" : "font-normal text-white/75 hover:bg-white/10"
  }`;

function Choice({
  title,
  help,
  value,
  labels,
  busy,
  onChange,
}: {
  title: string;
  help: string;
  value: boolean;
  labels: [on: string, off: string];
  busy: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <div>
      <p className="text-sm font-medium text-white">{title}</p>
      <p className="mt-0.5 text-white/75">{help}</p>
      <div
        role="group"
        aria-label={title}
        className="mt-2 inline-flex rounded-lg border border-white/20 bg-black/20 p-1"
      >
        {[true, false].map((choice) => (
          <button
            key={String(choice)}
            type="button"
            aria-pressed={value === choice}
            disabled={busy}
            onClick={() => value !== choice && onChange(choice)}
            className={option(value === choice)}
          >
            {labels[choice ? 0 : 1]}
          </button>
        ))}
      </div>
    </div>
  );
}

/** Microphone and chat controls that hosts of educational workshops have. */
export function TeachingControls({
  attendeesMayUnmute,
  chatOpen,
  chatAvailable,
  busy,
  notice,
  onMicrophones,
  onMuteAll,
  onChat,
}: {
  attendeesMayUnmute: boolean;
  chatOpen: boolean;
  chatAvailable: boolean;
  busy: boolean;
  notice: string;
  onMicrophones: (attendeesMayUnmute: boolean) => void;
  onMuteAll: () => void;
  onChat: (open: boolean) => void;
}) {
  return (
    <section
      aria-label="Workshop controls"
      className="shrink-0 space-y-5 border-b border-white/10 px-3 py-3 text-xs"
    >
      <Choice
        title="Attendee microphones"
        help={
          attendeesMayUnmute
            ? "Attendees can unmute themselves."
            : "Attendees can’t unmute. Anyone speaking was muted."
        }
        value={attendeesMayUnmute}
        labels={["May unmute", "Keep muted"]}
        busy={busy}
        onChange={onMicrophones}
      />
      <button
        type="button"
        onClick={onMuteAll}
        className="rounded-lg border border-white/30 px-3 py-2 text-sm font-normal text-white hover:bg-white/10"
      >
        Mute all attendees
      </button>
      {chatAvailable ? (
        <Choice
          title="Public chat"
          help={chatOpen ? "Everyone can send messages." : "Nobody can send messages."}
          value={chatOpen}
          labels={["Open", "Closed"]}
          busy={busy}
          onChange={onChat}
        />
      ) : null}
      <p role="status" className="text-white empty:hidden">
        {notice}
      </p>
    </section>
  );
}
