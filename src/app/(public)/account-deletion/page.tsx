import type { Metadata } from "next";
import { buildSeoMetadata } from "@/lib/content/metadata";
import { AccountDeletionPage } from "@/views/account-deletion";

export async function generateMetadata(): Promise<Metadata> {
  return buildSeoMetadata({
    title: "Delete your account | Shruti Turner",
    absoluteTitle: true,
    description:
      "How to delete your Shruti Turner account from the app, the website or by email, and what is deleted or kept.",
    canonicalUrl: "https://shrutiturner.co.uk/account-deletion",
  });
}

export default function Page() {
  return <AccountDeletionPage />;
}
