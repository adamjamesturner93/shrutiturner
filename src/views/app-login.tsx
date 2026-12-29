"use client";

import { useSyncExternalStore } from "react";
import { Smartphone } from "lucide-react";
import { Layout } from "@/components/layout";
import { Button } from "@/components/ui/button";
import { readAppLoginCode } from "@/lib/app-login/code";

function subscribeToHash(onChange: () => void) {
  window.addEventListener("hashchange", onChange);
  return () => window.removeEventListener("hashchange", onChange);
}

/**
 * Shown when the login link in an app email opens in a browser instead of the app.
 * The code is a credential: it stays in this page and must never be sent, logged or measured.
 */
export function AppLoginPage() {
  const code = useSyncExternalStore(
    subscribeToHash,
    () => readAppLoginCode(window.location.hash),
    () => null
  );

  return (
    <Layout footerVariant="utility" showFooterNewsletter={false}>
      <div className="section-wash px-4 py-10 md:py-16">
        <div className="marketing-panel mx-auto max-w-xl rounded-4xl px-6 py-10 md:px-10">
          <Smartphone className="text-brand-accent h-10 w-10" aria-hidden="true" />
          <h1 className="mt-5 text-3xl md:text-4xl">Log in to the app</h1>
          {code ? <OpenApp code={code} /> : <AskForCode />}
        </div>
      </div>
    </Layout>
  );
}

function OpenApp({ code }: { code: string }) {
  return (
    <>
      <p className="text-muted-foreground mt-4 text-lg">
        If you&apos;re on the phone you asked from, open the app to finish logging in.
      </p>
      <Button asChild size="lg" className="mt-6 h-12 w-full text-base sm:w-auto">
        <a href={`shrutiturner://app/login#code=${code}`}>Open the app</a>
      </Button>
      <p className="text-muted-foreground mt-4 text-sm">
        This link only works on the phone that asked for it.
      </p>

      <h2 className="mt-8 text-xl">Or type the code</h2>
      <p className="text-muted-foreground mt-2">
        On a computer or another phone, or if the button doesn&apos;t work? Go to the app where you
        asked to log in and type this code:
      </p>
      <p className="mt-4 text-3xl font-semibold tracking-[0.2em]">{code}</p>
    </>
  );
}

function AskForCode() {
  return (
    <>
      <p className="text-muted-foreground mt-4 text-lg">
        There isn&apos;t a login code in this link. To log in, ask for a new one in the app:
      </p>
      <ol className="text-muted-foreground mt-4 list-decimal space-y-2 pl-6">
        <li>Open the Shruti Turner app on your phone.</li>
        <li>Enter your email address and ask for a login code.</li>
        <li>Tap the button in the new email, or type the code into the app.</li>
      </ol>
    </>
  );
}
