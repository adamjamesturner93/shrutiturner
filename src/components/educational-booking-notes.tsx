import {
  getEducationalBookingNotes,
  type EducationalPublicDetails,
} from "@/lib/retreats/educational-settings";

export function EducationalBookingNotes({ details }: { details: EducationalPublicDetails }) {
  return (
    <ul className="text-muted-foreground list-disc space-y-1 pl-5">
      {getEducationalBookingNotes(details).map((note) => (
        <li key={note}>{note}</li>
      ))}
    </ul>
  );
}
