import { redirect } from "next/navigation";

/** The referral scheme has ended; links already shared still land somewhere useful. */
export default function Page() {
  redirect("/coaching");
}
