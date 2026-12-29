import type { Metadata } from "next";
import { AppLoginPage } from "@/views/app-login";

export const metadata: Metadata = {
  title: { absolute: "Log in to the app | Shruti Turner" },
  description: "Open the Shruti Turner app to finish logging in.",
  robots: { index: false, follow: false },
};

export default function Page() {
  return <AppLoginPage />;
}
