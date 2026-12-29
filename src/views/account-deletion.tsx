import Link from "next/link";
import { Layout } from "@/components/layout";
import { MarketingSection } from "@/components/marketing/sections";
import { PublicBreadcrumbs } from "@/components/public-breadcrumbs";

const EMAIL = "shruti@shrutiturner.co.uk";
const MAILTO = `mailto:${EMAIL}?subject=${encodeURIComponent("Delete my account")}`;

/** Google Play links here. Keep it in step with previewPrivacyDeletion in src/lib/privacy. */
export function AccountDeletionPage() {
  return (
    <Layout footerVariant="utility">
      <section className="marketing-grid text-brand-white overflow-hidden px-4 py-10 md:py-12">
        <div className="container mx-auto max-w-5xl">
          <PublicBreadcrumbs
            inverted
            className="mb-7"
            items={[
              { name: "Home", href: "/" },
              { name: "Delete your account", href: "/account-deletion" },
            ]}
          />
          <h1 className="text-4xl leading-[1.08] tracking-[-0.03em] md:text-5xl">
            Delete your account
          </h1>
          <p className="text-brand-white/80 mt-5 max-w-2xl text-lg">
            The Shruti Turner app and website share one account. Deleting it in one place deletes it
            in both.
          </p>
        </div>
      </section>

      <MarketingSection className="section-wash" contentClassName="max-w-4xl" compact>
        <article className="marketing-panel rounded-[2rem] p-6 md:p-8">
          <div className="prose prose-lg text-muted-foreground max-w-none leading-relaxed">
            <h2>Before you start</h2>
            <p>
              If you have a membership or coaching subscription, cancel it first and settle anything
              you owe. This makes sure you are not charged again. You can{" "}
              <Link href="/dashboard/membership">cancel a membership</Link> or{" "}
              <Link href="/dashboard/coaching">manage coaching</Link> on the website. Deleting your
              account cannot be undone.
            </p>

            <h2>In the Shruti Turner app</h2>
            <ol>
              <li>Open the app and log in.</li>
              <li>Go to your account settings.</li>
              <li>Choose “Delete account” and confirm.</li>
            </ol>

            <h2>On the website</h2>
            <ol>
              <li>
                Log in and open <Link href="/dashboard/account">your account page</Link>.
              </li>
              <li>Choose “Delete account”.</li>
              <li>Choose “Permanently delete account” to confirm.</li>
            </ol>

            <h2>By email</h2>
            <p>
              If you cannot log in, email <a href={MAILTO}>{EMAIL}</a> from the address on your
              account and ask for it to be deleted. We may need to check that the account is yours.
            </p>

            <h2>What is deleted</h2>
            <p>These are removed, or have your personal details taken out, straight away:</p>
            <ul>
              <li>your name, email address, date of birth and other profile details</li>
              <li>your app and website logins, login codes and app appearance settings</li>
              <li>personal, contact and health details on retreat and event bookings</li>
              <li>your name and email address on small-group places</li>
              <li>coaching application answers and notes</li>
              <li>messages sent through the contact form while logged in</li>
              <li>your newsletter subscription</li>
            </ul>

            <h2>What is kept, and for how long</h2>
            <ul>
              <li>
                Health declarations, and records of the terms you accepted: up to 6 months after
                deletion.
              </li>
              <li>Blog comments: these stay on the website without your name.</li>
              <li>
                Payment, refund and dispute records: for as long as tax, accounting and legal rules
                require.
              </li>
              <li>
                Membership and booking references, and a record of your deletion request: for as
                long as we need them to support those records.
              </li>
            </ul>
            <p>
              If there is an open payment dispute or a legal reason to keep your account, we cannot
              delete it until that ends. The <Link href="/privacy">privacy policy</Link> explains
              more about how we use personal information.
            </p>
          </div>
        </article>
      </MarketingSection>
    </Layout>
  );
}
