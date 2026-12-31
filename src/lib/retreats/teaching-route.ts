import "server-only";
import { ZodError } from "zod";
import {
  badRequest,
  conflict,
  forbidden,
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
