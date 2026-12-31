import "server-only";
import EventNoticeEmail from "@/emails/event-notice";
import { db } from "@/lib/db";

/** Sends an email once for each key, however often it is asked for. A failed one can be tried again. */
export async function sendOnce(key: string, retreatDateId: string, send: () => Promise<unknown>) {
  const { count } = await db.eventEmailSend.createMany({
    data: [{ key, retreatDateId }],
    skipDuplicates: true,
  });
  if (!count) return false;
  try {
    await send();
    return true;
  } catch (error) {
    await db.eventEmailSend.deleteMany({ where: { key } });
    throw error;
  }
}

export function eventNotice(input: {
  subject: string;
  heading: string;
  greeting?: string;
  paragraphs: string[];
  button?: { label: string; url: string };
  signOff?: boolean;
  templateKey: string;
  metadata: Record<string, string>;
}) {
  const { subject, templateKey, metadata, ...content } = input;
  return {
    subject,
    react: EventNoticeEmail(content),
    textBody: [
      ...(content.greeting ? [`Hi ${content.greeting},`] : []),
      ...content.paragraphs,
      ...(content.button ? [`${content.button.label}: ${content.button.url}`] : []),
      ...(content.signOff ? ["Shruti"] : []),
    ].join("\n\n"),
    tag: templateKey,
    templateKey,
    metadata,
    dispatchMode: "immediate_best_effort" as const,
  };
}
