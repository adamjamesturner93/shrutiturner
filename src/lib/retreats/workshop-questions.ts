import "server-only";
import { WorkshopQuestionStatus, type Prisma } from "@prisma/client";
import { z } from "zod";
import { canManageRetreatDate } from "@/lib/authz/access";
import { toCsv } from "@/lib/csv";
import { db } from "@/lib/db";
import {
  assertLiveMemberAccess,
  displayName,
  normalizeChatText,
} from "@/lib/retreats/live-service";

const RATE_WINDOW_MS = 60_000;
const RATE_LIMIT = 5;

export type WorkshopQuestionDto = {
  id: string;
  /** What others see once shared, if a host reworded it. */
  text: string;
  answer: string | null;
  status: WorkshopQuestionStatus;
  shared: boolean;
  createdAt: string;
  isMine: boolean;
  /** Hosts only. */
  asker?: string;
  fromChat?: boolean;
  sharedText?: string | null;
};
export type WorkshopQuestionsDto = { isHost: boolean; questions: WorkshopQuestionDto[] };

const askerSelect = {
  select: { firstName: true, lastName: true, name: true, email: true },
} as const;
type QuestionRow = Prisma.WorkshopQuestionGetPayload<{ include: { asker: typeof askerSelect } }>;

function serializeForHost(question: QuestionRow, userId: string): WorkshopQuestionDto {
  return {
    id: question.id,
    text: question.text,
    answer: question.answer,
    status: question.status,
    shared: Boolean(question.sharedAt),
    createdAt: question.createdAt.toISOString(),
    isMine: question.askerUserId === userId,
    asker: displayName(question.asker),
    fromChat: Boolean(question.chatMessageId),
    sharedText: question.sharedText,
  };
}

/** Never includes who asked, or the original wording of a question a host reworded to share. */
function serializeForAttendee(question: QuestionRow, userId: string): WorkshopQuestionDto {
  const isMine = question.askerUserId === userId;
  return {
    id: question.id,
    text: isMine ? question.text : question.sharedText || question.text,
    answer: isMine || question.sharedAt ? question.answer : null,
    status: question.status === "dismissed" ? "open" : question.status,
    shared: Boolean(question.sharedAt),
    createdAt: question.createdAt.toISOString(),
    isMine,
  };
}

async function assertHost(retreatDateId: string, userId: string) {
  if (!(await canManageRetreatDate(userId, retreatDateId))) throw new Error("FORBIDDEN");
}

/** Hosts see every question. Attendees see their own and any a host has shared. */
export async function listWorkshopQuestions(
  retreatDateId: string,
  userId: string
): Promise<WorkshopQuestionsDto> {
  const { host, retreatDate } = await assertLiveMemberAccess(retreatDateId, userId);
  if (!retreatDate.educationalFeatures) throw new Error("NOT_EDUCATIONAL_WORKSHOP");
  const questions = await db.workshopQuestion.findMany({
    where: {
      retreatDateId,
      ...(host ? {} : { OR: [{ askerUserId: userId }, { sharedAt: { not: null } }] }),
    },
    include: { asker: askerSelect },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
  return {
    isHost: host,
    questions: questions.map((question) =>
      host ? serializeForHost(question, userId) : serializeForAttendee(question, userId)
    ),
  };
}

export async function askWorkshopQuestion(input: {
  retreatDateId: string;
  userId: string;
  text: string;
}) {
  const { retreatDate } = await assertLiveMemberAccess(input.retreatDateId, input.userId);
  if (!retreatDate.educationalFeatures || !retreatDate.qaEnabled)
    throw new Error("QUESTIONS_DISABLED");
  if (retreatDate.liveRoomState === "ended" || retreatDate.status === "cancelled")
    throw new Error("ROOM_CLOSED");
  const text = normalizeChatText(input.text);
  if (!text) throw new Error("INVALID_QUESTION");
  const recent = await db.workshopQuestion.count({
    where: {
      retreatDateId: input.retreatDateId,
      askerUserId: input.userId,
      // A host adding someone's chat messages must not use up that person's own questions.
      chatMessageId: null,
      createdAt: { gte: new Date(Date.now() - RATE_WINDOW_MS) },
    },
  });
  if (recent >= RATE_LIMIT) throw new Error("RATE_LIMITED");
  const question = await db.workshopQuestion.create({
    data: { retreatDateId: input.retreatDateId, askerUserId: input.userId, text },
    include: { asker: askerSelect },
  });
  return serializeForAttendee(question, input.userId);
}

/** Copies a chat message into the questions list. Adding the same message twice does nothing. */
export async function addChatMessageToQuestions(input: {
  retreatDateId: string;
  userId: string;
  chatMessageId: string;
}) {
  await assertHost(input.retreatDateId, input.userId);
  const message = await db.retreatLiveChatMessage.findFirst({
    where: {
      id: input.chatMessageId,
      retreatDateId: input.retreatDateId,
      deletedAt: null,
      retreatDate: { educationalFeatures: true, qaEnabled: true },
    },
  });
  if (!message) throw new Error("NOT_FOUND");
  const question = await db.workshopQuestion.upsert({
    where: { chatMessageId: message.id },
    create: {
      retreatDateId: input.retreatDateId,
      askerUserId: message.senderUserId,
      chatMessageId: message.id,
      text: message.text,
      createdAt: message.createdAt,
    },
    update: {},
    include: { asker: askerSelect },
  });
  return serializeForHost(question, input.userId);
}

const changeSchema = z
  .object({
    status: z.nativeEnum(WorkshopQuestionStatus),
    answer: z.string().trim().max(4000),
    shared: z.boolean(),
    sharedText: z.string().trim().min(1).max(1000),
  })
  .partial()
  .strict();

export async function updateWorkshopQuestion(input: {
  retreatDateId: string;
  questionId: string;
  userId: string;
  change: unknown;
}) {
  await assertHost(input.retreatDateId, input.userId);
  const change = changeSchema.parse(input.change);
  return db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "WorkshopQuestion" WHERE "id" = ${input.questionId} FOR UPDATE`;
    const existing = await tx.workshopQuestion.findFirst({
      where: { id: input.questionId, retreatDateId: input.retreatDateId },
    });
    if (!existing) throw new Error("NOT_FOUND");
    const answer = change.answer === undefined ? existing.answer : change.answer || null;
    const status =
      change.status ??
      (change.answer ? WorkshopQuestionStatus.answered : undefined) ??
      existing.status;
    const shared = change.shared ?? Boolean(existing.sharedAt);
    if (change.shared && (!answer || status !== "answered")) throw new Error("ANSWER_REQUIRED");
    const question = await tx.workshopQuestion.update({
      where: { id: existing.id },
      data: {
        answer,
        status,
        sharedText: change.sharedText ?? existing.sharedText,
        // Removing the answer, or setting the question aside, also stops sharing it.
        sharedAt:
          shared && answer && status === "answered" ? (existing.sharedAt ?? new Date()) : null,
      },
      include: { asker: askerSelect },
    });
    return serializeForHost(question, input.userId);
  });
}

const STATUS_LABELS: Record<WorkshopQuestionStatus, string> = {
  open: "Unanswered",
  answered: "Answered",
  dismissed: "Set aside",
};

/** Every question, including unanswered ones, with contact details for following up. */
export async function exportWorkshopQuestions(retreatDateId: string) {
  const event = await db.retreatDate.findUnique({
    where: { id: retreatDateId },
    select: { retreatSlug: true, timezone: true, educationalFeatures: true },
  });
  if (!event?.educationalFeatures) throw new Error("NOT_FOUND");
  const questions = await db.workshopQuestion.findMany({
    where: { retreatDateId },
    include: { asker: askerSelect },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
  const time = new Intl.DateTimeFormat("en-GB", {
    dateStyle: "short",
    timeStyle: "medium",
    timeZone: event.timezone,
  });
  return {
    fileName: `${event.retreatSlug}-questions.csv`,
    csv: toCsv([
      ["Time", "Question", "Answer", "Status", "Shared", "Asked in", "Name", "Email"],
      ...questions.map((question) => [
        time.format(question.createdAt),
        question.text,
        question.answer || "",
        STATUS_LABELS[question.status],
        question.sharedAt ? "Yes" : "No",
        question.chatMessageId ? "Chat" : "Questions",
        displayName(question.asker),
        question.asker.email || "",
      ]),
    ]),
  };
}
