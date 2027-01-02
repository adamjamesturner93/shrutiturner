# Maintenance mode

Shows visitors a "back soon" page while the site can't safely take changes, for example during a
database restore. Off by default, and nothing changes while it's off.

While it's on, every page, booking, daily job and webhook gets a 503 answer with `Retry-After`.
Payment and email providers treat that as "try again later".

## Turn it on

1. In Vercel, set these for Production only:
   - `MAINTENANCE_MODE` to `on`
   - `MAINTENANCE_KEY` to a new random value of at least 24 letters and numbers
2. Redeploy production. The setting takes effect with the new release, not before.
3. In the project's deployments, set the Skew Protection threshold to the new deployment. Otherwise
   pages that people already have open keep using the previous release for up to 12 hours.
4. Check that the home page shows "Back soon" in a private window.

## Check the site while it's on

Open `/api/maintenance?key=YOUR_KEY`. That browser sees the normal site for 12 hours. Everyone else,
including webhooks, is still refused, so a test payment won't be confirmed until it's turned off.

## After restoring the database

Accounts deleted since the backup come back with it, so delete them again before reopening. With the
production `DATABASE_URL` and `DELETION_LIST_TOKEN` set in that terminal:

1. Run `pnpm run privacy:repeat-deletions`. It shows the database and how many accounts it found.
2. Run it again with `--confirm`.
3. Run it a third time. It should find none.

Also compare recent payments with Stripe.

## Turn it off

1. Set `MAINTENANCE_MODE` to `off`, remove `MAINTENANCE_KEY`, and redeploy.
2. Check the home page, login and a booking page.
3. Run the daily jobs by hand if 8am passed while it was on.
4. In Stripe, check that refused events were delivered again. Resend any that weren't.
5. In Daily, check that the webhook is still active. Daily can switch a webhook off after repeated
   failures.
