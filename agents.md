# AGENTS.md

## Project purpose

This is the Strength and Yoga Coaching web application. It includes the public marketing site, Auth.js login/signup flows, member dashboard, admin tools, workshop and retreat booking, coaching applications, blog/newsletter features, and supporting integrations for billing, email, CMS, and live sessions.

## Stack

- Next.js App Router (`next@16`)
- React 19
- TypeScript (`strict: false` in the current repo; do not assume strict mode)
- Tailwind CSS 4 + shadcn/ui + Radix UI
- Prisma 7 + PostgreSQL
- Auth.js v5 (`next-auth`)
- Vitest for unit/integration tests
- Playwright for e2e tests
- Contentful, Stripe, Postmark, Daily, and Cloudflare Turnstile integrations

## Rules

- Prefer server components by default.
- Use client components only when state/effects/browser APIs are required.
- Route files live in `src/app`; page-level view components live in `src/views`.
- Public routes are grouped under `src/app/(public)` and signed-in/admin flows under `src/app/(app)`.
- Reuse existing shared UI from `src/components` and `src/components/ui` before adding new primitives.
- Keep server-side business logic and integrations in `src/lib`.
- Use the `@/` import alias for project imports.
- Never call the database directly from client components.
- Do not introduce `any`.
- Do not edit Prisma schema unless the task explicitly requires it.
- Remote database migrations are applied manually from a developer machine using the repo's env-specific deploy scripts, not automatically from CI or Vercel.
- Staging and production migrations must be backward-compatible because the database can be updated shortly before the corresponding code deploy. Migrations that drop tables or columns are the exception: they run after the code that stops using them is live.
- Never use `prisma db push` against staging or production.
- Preserve the existing service boundaries around billing, content, newsletter, retreats, coaching, and admin modules.

## API / data access

- Follow the existing pattern of route handlers in `src/app/api/**` for HTTP endpoints and webhooks.
- Keep database and third-party service access in server-only modules under `src/lib/**`.
- Prefer extending existing modules such as `src/lib/content`, `src/lib/billing`, `src/lib/newsletter`, `src/lib/retreats`, and `src/lib/coaching` instead of creating duplicate access layers.
- Use `revalidatePath` after successful writes where needed.

## UI

- Reuse existing design system components first.
- Keep page assembly in `src/views` when a route is primarily presentational.
- Target WCAG 2.2 AA compliance as closely as practical for all user-facing work, and treat regressions against that bar as bugs unless there is a documented exception.
- Maintain semantic structure, WCAG-friendly labels, keyboard access, visible focus states, sufficient color contrast, and clear error messaging.
- Preserve the existing visual language and avoid replacing established components without a clear reason.

## Testing

- Add or update tests for non-trivial logic changes.
- For bug fixes, include a regression test when practical.
- Unit tests live in `tests/unit`, integration tests in `tests/integration`, and e2e coverage in `tests/e2e`.
- `pnpm run test:e2e:production` builds the site as production does and checks search details, server-rendered content and analytics events. Client components that read the clock or `useSearchParams` while rendering leave the whole page as a loading placeholder for search engines; pass the time in, or isolate them in `Suspense`.
- Prefer the smallest relevant test slice first (`vitest` for logic/routes, Playwright for user journeys).
- Add or update automated accessibility checks when changing public UI, and use axe/Playwright audits to catch WCAG 2.2 AA issues where practical.

## Before finishing

- Run `pnpm run typecheck`, `pnpm run lint`, and relevant tests for the area changed.
- Use `pnpm run test:unit`, `pnpm run test:integration`, and `pnpm run test:e2e` selectively; `pnpm test` runs the full suite.
- Summarize changed files and any follow-up risks.

## Local environment

- Use Node `24.x` as declared in `.nvmrc` / `.node-version`.
- Local Postgres runs through Docker via `pnpm run db:up`.
- Automated tests use a separate throwaway Docker database (`docker-compose.test.yml`, port 5436, `shrutiturner_test`), never the one in `.env`. The integration and browser suites rebuild and seed it themselves; `pnpm run db:test:reset` and `pnpm run db:test:down` do so by hand, and `pnpm run dev:test` serves the site on it for browser suites that expect port 3000.
- Set `TEST_DATABASE_URL` to use another local database. Its name must end in `_test`, because its contents are deleted.
- Prisma CLI configuration lives in `prisma.config.ts`.
- Use `.env.staging` and `.env.prod` for explicit remote migration commands only; keep production credentials out of the default local `.env`.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
