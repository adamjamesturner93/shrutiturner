# Rebuilding Your Strength — corrected v1 implementation plan

Status: removed in December 2026, before any cohort ran; kept as a record. Originally implemented on `feat/rebuilding-strength-cohorts`; final verification recorded below. This document retains corrected v1 and the final independent-workout and batch-clearance amendments.

## Scope and architecture

- Reuse existing small-group runs, enrolments, Stripe, Daily, replay, health, legal, email and job services. Add a reusable Programme definition and cohort-specific snapshots/content.
- Preserve coaching, classes and retreat/workshop checkout. No broad retirement, billing rewrite or Contentful migration.
- Independent account relationships drive Dashboard | conditional Coaching | conditional Programmes | conditional Events | Account. Events combines workshops and retreats; admin access is separate.
- Priority: required actions, next seven days, coaching tasks, new content, active services, future events, history, at most one public-sales discovery card.
- Cohort states: Draft, On Sale, Confirmed, Active, Follow-up Access, Archived, Cancelled. Sales availability is separate. Never activate an unconfirmed cohort.
- Separate live-coaching end, structured-programme end and follow-up-access end. Access is checked on requests, not dependent on jobs running.

## Purchase and health

- Guest/existing account purchases, purchaser != participant and existing gifts remain supported. Payment does not verify email. Capacity reservations and payment fulfilment are idempotent; expired/late payments and refunds have tracked recovery.
- Checkout collects identity, billing, purchase terms/refund acceptance and acknowledgement of later screening. Authenticated onboarding collects health and exercise agreements.
- Reuse one current health profile, confirmed separately for each offering and tied to its revision. No automatic new clearance.
- States: pending participant confirmation, ready for clearance, pending coach review, cleared, cleared with considerations, not currently cleared. Superseded revisions cannot authorise exercise.
- Safe batch review applies only to Ready for clearance; recheck every revision/trigger and audit each decision. Pending coach review requires individual review.
- Membership, access period and exercise clearance are independent. Education, calendar and open community remain available without clearance. Workouts, exercise live/replays/demonstrations/downloads require clearance server-side, including community references. Health details never enter community/general dashboard/email payloads.

## Programme content and operations

- Home | Weeks | Live | Community | Resources; onboarding directly reachable. Monday education has its canonical home on the Week page and a community announcement links to it.
- Independent workouts have separate availability. Every exercise must have planned teaching in this or an earlier session, or an authorised demonstration; reject unsupported novel exercises at publication.
- New exercises unlock only after actual cohort-level teaching and an available replay/demonstration. Never use individual attendance. Previously taught/demonstrated exercises can unlock before this week's live session. Before release show an explanatory waiting state. Future week bodies/media never enter participant responses.
- Private text community: participant post/reply/edit/delete own; staff pin/announce/lock/moderate and reference authorised resources. No participant uploads or individual form-analysis promise.
- Pinned welcome, introductions, guidelines, exercise questions; opening prompt Monday and Friday reflections. Jobs publish without staff presence, including 26 February after live coaching ends.
- Reuse Daily private rooms and recording services; temporary authorised playback only. Show processing/unavailable states.
- Use ordinary all-session .ics downloads and existing email delivery: welcome, conditional onboarding, pre-start Friday, optional 24h/1h, closing, access-ending, cancellation/refund. Suppress duplicates, obsolete messages and unrelated recipients.
- Admin can confirm early/below minimum or cancel. Cancellation blocks sales/access/messages and tracks refund success/failure/retry. No automatic count-based decision.
- Follow-up retains old content/community with an explicit no-new-workouts/live/coaching banner. Expiry retains purchase history but denies protected resources. No access extensions or read-only archive.
- Optional alumni credit: configurable amount/eligibility/deadline/services, manual audited one-use redemption; no automatic pricing change.

## January draft

Programme: Rebuilding Your Strength. Cohort: Rebuilding Your Strength — Jan '27. Europe/London throughout.

- Starts 25 January 2027; releases 25 January, 1/8/15/22 February.
- Last live-coaching day 25 February; final reflection 26 February; structured end exclusive 27 February 00:00.
- Follow-up expires 1 April 00:00 Europe/London (31 March 23:00 UTC).
- Minimum 4; provisional confirmation 18 January 09:00, community 22 January 09:00, enrolment closes 24 January 18:00.
- Remain Draft until price, maximum capacity, valid five-session schedule, sales copy, equipment and refund wording are supplied. No real price/capacity or credit amount assumed.

## Fixtures and tests

Use all supplied A–O example.test identities (Alex, Casey, Priya, Jamie, Morgan, Taylor, Robin, Sam, Drew, Jordan, Avery, Riley, Pat, Gift Participant and Test Coach), all nine independent cohort states, abstract health A–D, five named weeks and the invalid Novel Exercise Without Demonstration fixture. Synthetic test commercial values never populate the launch draft.

Inject a server-side application clock. Isolate time-sensitive fixtures and use real application authorisation/database paths with external-provider test adapters; no production time/auth bypass.

- [x] E2E-01 account only
- [x] E2E-02 new-account purchase
- [x] E2E-03 existing-account purchase
- [x] E2E-04 all entitlements
- [x] E2E-05 incomplete health
- [x] E2E-06 pending review
- [x] E2E-07 coach clearance
- [x] E2E-08 future-week API/UI protection
- [x] E2E-09 exercise evidence publication validation
- [x] E2E-10 live authorisation
- [x] E2E-11 replay/direct resource protection
- [x] E2E-12 community before opening
- [x] E2E-13 participant text controls
- [x] E2E-14 coach moderation
- [x] E2E-15 community cannot bypass clearance
- [x] E2E-16 scheduled Friday prompts
- [x] E2E-17 follow-up access
- [x] E2E-18 expiry/history
- [x] E2E-19 below-minimum admin decision
- [x] E2E-20 cancellation/refunds
- [x] E2E-21 one-use alumni credit
- [x] E2E-22 purchaser != participant privacy
- [x] E2E-23 mobile entitlement navigation
- [x] E2E-24 education before live, workout withheld, teaching/replay ready, unlock without attendance, references work, uncleared still denied
- [x] Unit/integration entitlement permutations, clearance/revisions/batches, lifecycle/DST, payment races/retries, emails/privacy, refunds and concurrent redemption
- [x] Axe dashboard/home/week/onboarding/community/live + keyboard/mobile
- [x] Typecheck, lint, relevant unit/integration and Playwright; report failures/skips honestly

## Delivery

Models/access → fixtures/clock/dashboard → purchase/onboarding → clearance → content/teaching → live/replays → community → communications/calendar → confirmation/refunds → follow-up/expiry → credit → complete verification.

Additive backward-compatible migrations only; staging/production deployment remains manual via existing scripts. Preserve historical records and route compatibility. Summarise delivered files, actual test results and residual risks before completion.

## Implementation and rollout notes

- Additive migrations: `20260915090000_programme_cohorts` and `20260915100000_event_offering_clearance`. Applied to local PostgreSQL only. Apply staging/production migrations manually using the existing env-specific deploy scripts before deploying dependent code.
- Existing event runs retain their established health setup workflow. New event runs default to offering-specific clearance. Event participants confirm their existing profile from Events; authorised event staff review under the event's Health clearance link. Live tokens and replays enforce the decision server-side. No event checkout replacement is required.
- `pnpm run seed:programmes` creates the January Draft idempotently. `pnpm run seed:programmes -- --fixtures` also resets synthetic local fixtures; fixture reset refuses remote databases. For a manually selected remote environment, run `node --env-file=.env.staging --experimental-strip-types scripts/seed-programme-cohorts.ts --draft-only` (or the explicit production env file). Never load remote credentials into default `.env`.
- Before opening sales, supply the real price, capacity, complete sales/refund/equipment copy and valid weekly live schedule. The seeded launch cohort intentionally has no price/capacity and cannot be purchased.
- Configure the existing infrastructure scheduler to POST `/api/internal/jobs/programme_maintenance` every five minutes with `Authorization: Bearer <INTERNAL_JOB_SECRET>`. Continue the existing transactional email retry job. Publication/notifications happen on the first successful run at or after their configured time; no staff login is needed. Access boundaries themselves are enforced on every request, independently of scheduler health.
- Confirm Stripe success/delayed-success and refund-update webhooks plus Daily recording webhooks in the target environment. Automated verification uses isolated local provider adapters and real application fulfilment/access paths; no live card charge, email delivery or paid video call was made.
- Replay access uses [Daily's temporary access links](https://docs.daily.co/reference/rest-api/recordings/get-recording-link), minted after server checks. Recording registration verifies the provider recording and room; standalone demonstrations require an admin's explicit authorisation. The webhook accepts Daily's documented nested payload and retries failed synchronisation.
- The existing account onboarding wizard remains available at `/dashboard?onboarding=true`; normal dashboard visits use the entitlement hub.
- The existing browser authentication fixture now issues the same encrypted JWT format as the application's Auth.js session strategy. It no longer inserts obsolete database-session cookies. Passwordless login itself is exercised in programme E2E-01/02 and existing auth journeys.

### Verification commands and results

- `pnpm run test:unit`: 676 passed.
- `pnpm run test:integration`: all 98 passed across 23 files, including all 40 programme integration tests. Repeat-run fixture cleanup is covered.
- `pnpm run test:e2e:programmes`: all 25 passed (24 numbered critical journeys plus six-page axe audit), including mobile account-only/all-entitlements navigation.
- `pnpm run typecheck`: passed after regenerating route types.
- `pnpm run lint`: no errors; three existing warnings in unrelated booking/auth components.
- Final programme UI rerun: all five selected checks passed (account-only dashboard, incomplete health, follow-up, teaching-based workout release and six-page axe audit).
- Existing retreat browser regressions: four passed. Existing account regressions: all four passed across the final reruns after updating stale selectors, current-consent fixtures and waiting for the preference-save response. No production account UI changes were required.
- Loading-boundary unit rerun after preserving account onboarding: 28 passed.
- The entire pre-existing site-wide Playwright suite was not rerun; the programme suite and relevant account/retreat journeys were exercised.

The public programme catalogue, participant hub, cohort administration, private community, health confirmation, payment/refund handling, emails/calendar and tests live in the existing app/service structure. No remote deployment or branch push is part of this change.

## Public discovery and client hub refinement — approved implementation plan

Preserve the model and access controls. Public website = discover/decide/buy; My Studio = orient/manage; individual services = participate/do.

- Add explicit Hidden / Coming soon / Listed public visibility, default Hidden. Approved teasers may precede final price/schedule; checkout still requires a Listed launch-ready cohort. Fixtures stay hidden unless a test explicitly publishes a customer-facing offer.
- Catalogue is Programme-led: one card using the earliest future bookable cohort, otherwise earliest announced future cohort. Offer additional dates within the programme sales experience. Started cohorts disappear from discovery; directly linked published active cohorts show underway/future interest. Hidden, cancelled, archived and follow-up runs are excluded publicly.
- Use Programme slugs for sales, retaining existing cohort links. Send public marketing projections only. Catalogue introduction/empty-state copy is editable in platform settings.
- Sales hierarchy: visual hero, suitability, Learn/Train together/Practise/Ask and reflect cards, public five-week journey, schedule/equipment/health, booking/policy, follow-up and FAQs. Reuse checkout and make its title configurable.
- Consolidate Next up by programme/event run. Group multiple event bookings, preserve permission boundaries, distinguish outstanding from due balances, and show one primary action with useful secondary context. Group management lists only accessible bookings. Pending review is information, not a participant task.
- Dashboard: Welcome, Next up, Your coaching, Your programmes, Upcoming events, compact collapsed history, one secondary Explore card. Use service-specific hierarchy and images/branded visuals, badges, metadata and clear actions rather than identical bordered boxes.
- Every client logo and a lower Visit website home-icon link go to /. Explore instead links to current public Programmes and Retreats & Workshops, without exposing portals. Preserve entitlement navigation.
- Contextual dates use offering timezone: readable event date ranges/local time, UK time for online sessions, date-only deadlines, DST safe.
- Verify publication/selection, multi-cohort dates, grouped bookings/actions/privacy, workout/clearance statuses, mobile bridges, accessible hierarchy and dates. Run unit/integration, programme Playwright, axe, typecheck and lint; review desktop/mobile screenshots. Commit separately; no remote migration/deployment.

### Refinement implementation notes

- Programme marketing reuses `EditorialHero`, marketing section spacing, existing buttons, `ImageWithFallback`, theme tokens and the established rounded image/card treatment used by Coaching, Retreats & Workshops and Blog. No separate visual theme is introduced.
- Migration `20260916090000_programme_public_presentation` adds visibility/image fields and editable catalogue copy. Applied locally only. Existing cohorts default Hidden; publish approved marketing explicitly through cohort administration. Seeded January copy stays Draft/Hidden.
- Existing cohort URLs remain compatible, while catalogue links use the Programme slug and date choices select the cohort. Public queries exclude protected week/media fields.
- Settings for a Listed cohort continue to require launch-ready configuration. Hiding a cohort closes new checkout without removing an existing participant's entitlement.

### Refinement verification

- Unit suite: 683 passed across 166 files. Integration suite: 102 passed across 23 files, including 44 programme tests.
- Programme Playwright: the 25 existing journey/accessibility checks passed; all three new UX checks passed on their final run. New coverage includes programme-led discovery, multiple date choices, hidden/teaser/underway states, grouped event actions, purchaser privacy, desktop/mobile public-site navigation and catalogue/sales/events accessibility.
- Reviewed desktop catalogue, sales, dashboard and event screenshots plus mobile sales layout. Public programme visuals reuse the established marketing design system.
- Typecheck passed. Lint completed with no errors and three pre-existing warnings in booking/auth components.
- The full unrelated site-wide Playwright suite was not rerun for this refinement. No remote migrations, deployment or branch push were performed.

### Participant and admin journey refinement

- Resolve event images, focal points and legacy event categories from the existing published event/CMS identity; retain the established event-image fallback only when no image exists.
- Give the single Explore panel clearer hierarchy and distinct category actions.
- Refine programme header, local navigation, week availability, live/replay, onboarding and community states with the existing brand components. Preserve server-side release and clearance checks.
- Give cohort administration a clear overview, section links, readable states and participant review hierarchy; keep pending coach reviews individual.
- Generate Prisma before starting local development to prevent missing-client runtime failures.
- Verify the participant/admin journeys, event presentation regression, mobile layouts and accessibility; commit the refinement separately.

#### Journey refinement verification

- 53 focused tests passed: nine presentation/unit checks and 44 programme integration checks. Event identity regressions cover CMS images, local published assets, focal points and workshop categories.
- All 30 programme browser checks passed across the full run and final targeted rerun. Assertions were updated for the separated week titles and participant-count cards without removing access/confirmation checks.
- Core participant axe audits passed, plus the new mobile cohort administration audit. Desktop week and mobile home/admin screenshots were reviewed.
- Community drafts survive failed saves; browser coverage verifies this. Browser and integration fixture cleanup hide synthetic offers after tests.
- Typecheck passed. Lint has no errors and the same three existing booking/auth warnings. Local admin HTTP requests returned successfully after Prisma generation. Development and programme test startup now generate the Prisma client.
- No database migration, remote deployment or push is needed for this refinement.

### Programme navigation and purchase confirmation refinement

- Keep the programme shell in its cohort route layout so changing tabs or weeks preserves the title and navigation. Retain shareable URLs and browser Back/Forward.
- Show skeletons within the changing content area, using the existing loading components. Never show stale content from a different week while its data is loading.
- Add a persistent week selector plus previous/next released-week links. Unreleased weeks remain unavailable and server-side release/clearance checks remain authoritative.
- Redesign purchase confirmation with readable dates, a clear next action and account-aware onboarding. Signed-in participants go directly to onboarding; gift purchasers do not receive participant access or health status.
- Verify slow-network navigation, loading, browser history, direct week links and confirmation states without resetting the two local demo programmes or purchases.

#### Persistent participant workspace — final UX acceptance criteria

Keep the existing programme/cohort, entitlement, clearance, weekly release, teaching, media and expiry architecture. Implement this as a separate UX/performance refinement.

- Resolve identity and programme navigation in a persistent cohort layout. Never replace a resolved title/sidebar/header during sibling navigation. Preserve shareable child URLs and browser history.
- Separate shell metadata from week, live, resources and community content reads. Revalidate access server-side on every protected read. Do not eagerly load full programme content or media.
- Provide immediate, accessible pending-link feedback. Delay partial skeletons by 200 ms, with destination-specific geometry and one restrained status announcement. Fast responses should render without a skeleton flash.
- Use framework link prefetch for visible routes and safe hover/focus metadata prefetch where needed. Prefetch adjacent released week metadata only; never fetch media or unreleased bodies. Do not persist protected data across account sessions.
- Add a desktop week selector with short titles and release information, a compact mobile selector, and bottom previous/next controls. Keep locked weeks visible without links; keep the Weeks overview optional.
- Position/focus explicit navigation at the content heading while respecting browser Back/Forward and reduced motion. Do not reset the global shell scroll unnecessarily.
- Verify persistent DOM/header, 800–1000 ms delayed reads, fast cached navigation, direct week switching, locked week/API denial, previous/next, browser history, mobile overflow, keyboard and axe. Measure and inspect development and production builds.
- Retain the requested account-aware, visually consistent purchase confirmation improvement, including purchaser/participant separation.
- Report routing, loading, prefetch, week-navigation, test additions and actual production observations. Preserve local purchases and the two bookable demos while verifying.

### Participant workspace refinement — verification (18 September 2026)

- Cohort layout now owns the mounted participant workspace. Child URLs update the section beneath the shared identity/navigation; shell metadata is not re-requested on each tab change.
- Section API projections and released-week previews retain the existing access checks. Native route prefetch warms tabs, and adjacent released-week previews contain labels only. Videos use `preload="none"`. Community loads a bounded first page with an explicit load-more action.
- Partial skeletons wait 200 ms. Programme navigation exposes the current destination and pending feedback. Desktop week cards, mobile selection and previous/next links retain release gating. Explicit navigation focuses the content heading with space for the mobile header; history navigation keeps browser behaviour.
- Purchase confirmation recognises the signed-in participant, gives guests account entry, and withholds participant links from gift purchasers and pending payments.
- Focused Playwright: 3 journeys passed in development (28.7 s) and production (21.5 s), covering persistent DOM identity, 950 ms delayed responses, fast-response skeleton suppression, direct weeks, history, locked controls, mobile overflow, keyboard navigation and axe. These are deterministic browser-mocked section responses, plus a real server denial check; they are UX checks, not a replacement for the existing domain/security suite.
- Production build succeeded. Both modes preserved the header/sidebar during delayed navigation; fast fixture responses showed no partial skeleton. No heavy media was downloaded by these fixtures. The final mobile review prompted a larger heading scroll offset for the fixed studio header.
- Focused unit coverage: 78 tests passed, including confirmation identity/privacy and paginated community scope/clearance. Tests create/delete only a reserved account and do not reseed or clean programme/booking records.

### Public programme overview and deployment check — 18 September 2026

The catalogue now explains the small-group experience even when no cohort is on sale: a real brand photograph, learning/live/practice/community introduction, availability and mailing-list section, and accessible FAQs. Catalogue introductory/empty copy remains configurable in PlatformSetting. The route uses the shared public skeleton while its database read resolves.

Read-only checks of **both staging and production** report these pending migrations:

- `20260915090000_programme_cohorts`
- `20260915100000_event_offering_clearance`
- `20260916090000_programme_public_presentation`

These must be applied with the existing env-specific migration scripts before deploying this branch. No remote migrations were applied during this review. Programme definitions, cohorts and catalogue settings use PostgreSQL; this release does not require new Contentful models or entries. This is not a certification of unrelated Contentful content or credentials.

Before opening a live cohort, verify the external `programme_maintenance` schedule, existing email retry job, production payment webhook and live/media configuration. Scheduler infrastructure was not remotely verified here. The local database cleanup and two workshop fixtures are local-only; they are not deployment seeds and must not be copied wholesale into production. An empty production programme catalogue does not require demo seeding.
