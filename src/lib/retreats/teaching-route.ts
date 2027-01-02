import "server-only";
import { ZodError } from "zod";
import {
  badRequest,
  conflict,
  forbidden,
  gone,
  notFound,
  tooManyRequests,
  upstreamFailure,
} from "@/lib/api/route";

/** Turns a refused teaching, question or helper request into a clear response. */
export function teachingError(error: unknown) {
  if (error instanceof ZodError) return badRequest("Check the details and try again.");
  const code = error instanceof Error ? error.message : "";
  switch (code) {
    case "FORBIDDEN":
      return forbidden();
    case "NOT_FOUND":
    case "NOT_EDUCATIONAL_WORKSHOP":
      return notFound("Not found.");
    case "QUESTIONS_DISABLED":
      return conflict("Questions aren't available in this workshop.");
    case "ROOM_CLOSED":
      return conflict("This workshop has ended.");
    case "ROOM_NOT_READY":
      return conflict("Start the workshop first.");
    case "CAPTIONS_DISABLED":
      return conflict("Captions are switched off for this workshop.");
    case "ANSWER_REQUIRED":
      return conflict("Write an answer before sharing this question.");
    case "NO_ACCOUNT":
      return conflict("Nobody with a confirmed account uses that email address.");
    case "NO_RESERVED_PLACE":
      return conflict("Increase “Places for you and helpers” in Setup before adding anyone else.");
    case "FILE_TYPE":
      return badRequest("Choose a PDF, PowerPoint, Word, Excel, image or audio file.");
    case "VIDEO_TYPE":
      return badRequest("Choose an MP4 video.");
    case "RELEASE_TIME_REQUIRED":
      return badRequest("Choose when people can open this file.");
    case "UPLOAD_INCOMPLETE":
      return conflict("The file didn't arrive. Try uploading it again.");
    case "STORAGE_NOT_CONFIGURED":
      return conflict("File storage isn't connected yet, so files can't be uploaded or opened.");
    case "REPLAY_NOT_PROMISED":
      return conflict("People were told this workshop wouldn't be recorded, so it has no replay.");
    case "WORKSHOP_NOT_FINISHED":
      return conflict("Wait until the workshop has finished.");
    case "REPLAY_NOT_READY":
      return conflict("This video isn't ready yet.");
    case "REPLAY_PUBLISHED":
      return conflict("Publish a different video, or unpublish this one, before deleting it.");
    case "REPLAY_NOT_PUBLISHED":
      return conflict("Publish the replay first.");
    case "EXTENSION_TOO_SHORT":
      return badRequest("Choose a date after this person's access already ends.");
    case "EXTENSION_TOO_LONG":
      return badRequest("Choose an earlier date. The video is deleted before then.");
    case "REPLAY_EXPIRED":
      return gone("Your access to this replay has ended.");
    case "PAYMENT_REQUIRED":
    case "NOT_ONLINE_RETREAT":
      return forbidden();
    case "EXERCISE_CLEARANCE_REQUIRED":
      return forbidden("Finish your health check before watching the replay.");
    case "INVALID_QUESTION":
      return badRequest("Enter a question.");
    case "RATE_LIMITED":
      return tooManyRequests("Please wait a minute before sending another question.");
  }
  if (code.startsWith("DAILY_")) {
    console.error("Daily refused a live teaching change", error);
    return upstreamFailure("The live room didn't respond. Try again.");
  }
  return error;
}
