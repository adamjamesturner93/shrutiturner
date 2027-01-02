# Strength and Yoga Coaching

## Codex

codex resume 019e35b4-8489-7fd2-8b39-18fffb998ad1

This is a native Next.js App Router project for Strength and Yoga Coaching.
The original design source is available at https://www.figma.com/design/3UJRjmwzRyNyxaqLWpD8ff/Strength-and-Yoga-Coaching.

## Running the code

Node version:

- Use Node `24.x` for this project (`.nvmrc` and `.node-version` are included).

1. Install dependencies with `pnpm install`.
2. Start local Postgres with `pnpm run db:up`.
3. Generate Prisma client with `pnpm run prisma:generate`.
4. Apply local migrations with `pnpm run prisma:migrate:dev`.
5. Start development with `pnpm dev`.
6. Build with `pnpm build`.
7. Run production server with `pnpm start`.

## Architecture

- Routing uses `src/app/` route files only (Next.js App Router).
- Public routes live under `src/app/(public)`.
- Dashboard/admin/account routes live under `src/app/(app)`.
- Shared modules live under `src/components`, `src/lib`, `src/data`, `src/context`.
- Page view components are organized under `src/views` and imported by route files.
- React Router has been removed from runtime and dependencies.

## Auth + Database

- Auth uses Auth.js (`next-auth` v5) with Prisma adapter.
- Sessions use database-backed session tokens with rolling renewal.
  - Default max session age: 30 days (`AUTH_SESSION_MAX_AGE_DAYS=30`)
  - Active sessions are renewed every 24h (`updateAge`)
- Local development DB is Postgres 16 in Docker (`docker-compose.yml`).
- Local Docker Postgres is exposed on `127.0.0.1:5433` to avoid collisions with any host Postgres on `5432`.
- Production should use Vercel Postgres (`DATABASE_URL` + optional `DIRECT_URL`).
- Route protection starts in `src/proxy.ts` for `/dashboard/**`, `/account/**`, `/admin/**`. Each page and API route also checks access itself.
- Admin access is role-based via `User.role = admin` (or `ADMIN_EMAILS` bootstrap).

Useful commands:

1. `pnpm run db:up`
2. `pnpm run db:logs`
3. `pnpm run prisma:migrate:dev`
4. `pnpm run prisma:migrate:deploy`
5. `pnpm run prisma:seed:admin`
6. `pnpm run prisma:studio`
7. `pnpm run db:down`

### Environment workflow

- Local development:
  - Use `.env` with the Docker Postgres instance from `pnpm run db:up`.
  - Apply schema changes locally with `pnpm run prisma:migrate:dev`.
  - Seed local scenarios with `pnpm run prisma:seed:local`.
- Staging database:
  - Keep credentials in `.env.staging` only.
  - Check pending migrations with `pnpm run db:status:staging`.
  - Apply backward-compatible migrations with `pnpm run db:migrate:staging`.
- Production database:
  - Keep credentials in `.env.prod` only.
  - Check pending migrations with `pnpm run db:status:prod`.
  - Apply backward-compatible migrations with `pnpm run db:migrate:prod`.
- Important:
  - Do not use `prisma db push` against staging or production.
  - Remote migrations are run manually from a developer machine, not from CI or Vercel.
  - Because database deploys can happen shortly before code deploys, every staging/prod migration must be backward-compatible.
  - Migrations that drop tables or columns go the other way round: deploy the code that stops using them first, take a backup, then migrate. The previous version of the site reads every column it knows about, so dropping one first breaks it.
  - The two `20261230…_drop_…` migrations refuse to run while anyone still has something of value in those tables. To retry after dealing with it, run `prisma migrate resolve --rolled-back <migration name>` first.

### Seed datasets

- `pnpm run prisma:seed:local`
  - Bootstraps the local app with admin users, current legal documents, local member scenarios, example members and retreat inventory.
- `pnpm run prisma:seed:preview`
  - Creates preview-safe owner/member/instructor accounts using clearly fake `*.preview.invalid` email addresses.
- `pnpm exec tsx scripts/staging-test-workshop.ts create --email=you@example.com`
  - Creates one online workshop with made-up paid attendees in staging, replacing the previous one. Use `remove` instead of `create` to delete it.
- Use `pnpm run db:reset:local` when you want a clean local rebuild from migrations plus the local seed.
- Use `PREVIEW_FIXTURE_NAMESPACE=<label> pnpm run prisma:seed:preview` to reseed preview/test environments without colliding with other fixture sets.

Prisma note:

- This workspace targets Prisma 7 (`prisma` and `@prisma/client` in `package.json`).
- Prisma CLI config lives in `prisma.config.ts` and the datasource URL is configured there.

## Contentful Integration

- Public marketing/SEO routes are wired through `src/lib/content`.
- Contentful is the only source for CMS-managed data. Missing Contentful config, failed CDA requests and missing required CMS entries fail the request/build; there is no local fallback.
- CMS/public content API routes are available under `src/app/api/content/*`.
- Contentful webhook revalidation endpoint:
  - `POST /api/webhooks/contentful`
- Published Contentful delivery reads are ISR-cached with a 60 second default TTL. Set `CONTENTFUL_REVALIDATE_SECONDS` to change that fallback window; Contentful webhooks still revalidate paths/tags immediately.

Vercel production/preview environment variables:

- `NEXT_PUBLIC_APP_URL`
- `NEXT_PUBLIC_SITE_URL`
- `CONTENTFUL_SPACE_ID`
- `CONTENTFUL_ENVIRONMENT` (default: `master`)
- `CONTENTFUL_DELIVERY_TOKEN`
- `CONTENTFUL_PREVIEW_TOKEN` (optional, required for admin previews)
- `CONTENTFUL_MANAGEMENT_TOKEN` (required for publish-triggered newsletter campaign automation)
- `CONTENTFUL_WEBHOOK_SECRET`
- `CONTENTFUL_REVALIDATE_SECONDS` (optional, default `60`)

Configure the Contentful webhook to call `https://shrutiturner.co.uk/api/webhooks/contentful`
with an `x-contentful-webhook-secret` header matching `CONTENTFUL_WEBHOOK_SECRET`. Enable entry
publish, unpublish, archive and delete events for public content types such as `blogPost`,
`authorProfile`, `newsletterSignupContent`, `leadMagnet`, `faqItem`, `newsletterTemplate` and
`testimonial`.

## Stripe Webhooks

Production Stripe webhook endpoint:

- `POST https://shrutiturner.co.uk/api/webhooks/stripe`

Configure the Stripe endpoint with API version `2026-05-27.dahlia` and set its signing secret in
`STRIPE_WEBHOOK_SECRET`. This app currently uses the main Stripe account webhook scope, not a Stripe
Connect connected-accounts endpoint.

Required Stripe events:

- `checkout.session.completed`
- `invoice.paid`
- `invoice.payment_failed`
- `customer.subscription.created`
- `customer.subscription.updated`
- `customer.subscription.deleted`
- `customer.created`
- `customer.updated`
- `customer.deleted`
- `promotion_code.updated`
- `charge.dispute.created`
- `charge.dispute.updated`
- `charge.dispute.closed`

### Code-first CMS tooling

- Content model definitions:
  - `contentful/migrations/001-public-content-models.ts`
- Draft seed (initial content from current codebase):
  - `contentful/seed/public-seed.ts`

Run scripts:

1. `pnpm run contentful:migrate`
2. `pnpm run contentful:seed:drafts`

Required environment variables:

- `CONTENTFUL_SPACE_ID`
- `CONTENTFUL_ENVIRONMENT` (default: `master`)
- `CONTENTFUL_DELIVERY_TOKEN`
- `CONTENTFUL_MANAGEMENT_TOKEN`
- `CONTENTFUL_PREVIEW_TOKEN` (optional)
- `CONTENTFUL_WEBHOOK_SECRET` (for webhook endpoint)
- `CONTENTFUL_REVALIDATE_SECONDS` (optional, default `60`)

## Marketing Lead + Email Management

Use this split to keep content editable without risking transactional accuracy:

- `leadMagnet` (Contentful): the main marketing lead offer
  - Manage: `title`, `hookText`, `landingHeadline`, `landingDescription`, `ctaLabel`
  - Manage welcome delivery content: `emailSubject`, `emailPreviewText`, `emailBody`, `assetUrl`
- `newsletterSignupContent` (Contentful): signup form wrapper behavior
  - Manage: `activeLeadMagnet` (switch campaigns), `formPlaceholder`, `consentText`, `successMessage`

Operational flow:

1. Create/edit a `leadMagnet` entry.
2. Set `newsletterSignupContent.activeLeadMagnet` to that entry.
3. Signup UI and welcome email automatically use active lead magnet content.

Recommended Contentful ownership:

- Contentful-managed:
  - `newsletterTemplate`
  - `leadMagnet`
  - `newsletterSignupContent`
  - Optional marketing copy blocks in transactional emails
- Code/backend-managed:
  - Auth/security emails (`auth-code`)
  - Booking/payment state emails (`retreat-*`, `coaching-*`)

Postmark environment variables:

- `POSTMARK_API_TOKEN`
- `POSTMARK_FROM_EMAIL`
- `POSTMARK_MESSAGE_STREAM` (defaults to `outbound`)
- `POSTMARK_WEBHOOK_SECRET`
- `CONTACT_NOTIFICATION_EMAIL`
- `BLOG_COMMENT_NOTIFICATION_EMAIL`
- `COACHING_APPLICATION_NOTIFICATION_EMAIL`
- Optional: `RETREAT_NOTIFICATION_EMAIL`

Contentful publish automation:

- Publishing `blogPost` or `newsletterTemplate` triggers campaign creation/sending via:
  - `POST /api/webhooks/contentful`
- Campaign analytics are then populated from Postmark webhook events:
  - `POST /api/webhooks/postmark`

Email analytics + reconciliation:

- Postmark webhook ingestion:
  - `POST /api/webhooks/postmark`
  - Postmark does not sign webhooks. Set HTTP authentication on each one, with username `postmark` and the value of `POSTMARK_WEBHOOK_SECRET` as the password.
- Manual backfill:
  - `pnpm run sync:postmark`

Stripe metrics reconciliation:

- Daily cash collected and failed payments are stored in `BillingMetricDaily`.
- Manual backfill:
  - `pnpm run sync:stripe:metrics`

Turnstile environment variables:

- `NEXT_PUBLIC_TURNSTILE_SITE_KEY`
- `TURNSTILE_SECRET_KEY`

Daily webhooks (attendance and recording status):

- Daily posts to `POST /api/webhooks/daily` and signs each request.
- Create a secret with `openssl rand -base64 32`, save it as `DAILY_WEBHOOK_SECRET` and deploy it first. Daily checks the endpoint while registering it and refuses if the signature is not accepted.
- Register with `POST https://api.daily.co/v1/webhooks`, passing the same value as `hmac`, the endpoint as `url`, and `eventTypes`: `participant.joined`, `participant.left`, `recording.ready-to-download`, `recording.error`.
- Use a separate webhook and secret for staging and production.

## Preview-safe jobs and focused E2E

- Scheduled jobs are registered centrally in `src/lib/jobs/registry.ts`.
- The infra-only cron endpoint is `POST /api/internal/jobs/[jobName]`.
- `vercel.json` runs `GET /api/internal/jobs/daily` once a day, between 08:00 and 09:00 UTC, in production only. Vercel's Hobby plan does not allow more frequent runs. It runs the jobs in `DAILY_JOBS` and needs `CRON_SECRET`, which Vercel sends itself.
- That run sends "tomorrow" reminders, prepares rooms, clears old workshop chat, retries refunds for cancelled events, and retries emails less than two days old.
- `deletion_rules` applies the periods in `src/lib/privacy/periods.ts`. It only counts what is due until `DELETION_RULES=on`. `/admin/data-clean-up` shows the results.
- `GET /api/internal/jobs/check` runs each evening and emails Shruti, and anyone in `JOB_ALERT_EMAILS`, if that clean-up failed or hasn't finished for 2 days.
- Replay clean-up deletes data permanently and is not scheduled.
- Protect other job requests with `INTERNAL_JOB_SECRET` and send it as `Authorization: Bearer <secret>`.
- Jobs marked `previewSafe: false` are skipped automatically when `VERCEL_ENV=preview`.
- Add new framework jobs by:
  - implementing a pure infrastructure handler under `src/lib/jobs/**`
  - registering it in `src/lib/jobs/registry.ts`
  - triggering it from Vercel Cron against `/api/internal/jobs/<jobName>`
- Keep business-domain schedulers out of the core registry. Domain routes can still reuse `runScheduledJob(...)` directly.
- For incremental live checks around holding pages and newsletter flows, run:
  - `pnpm run test:e2e:newsletter`
- Full regression coverage remains available through:
  - `pnpm run test:e2e`
