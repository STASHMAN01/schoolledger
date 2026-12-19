# Progress log

Running log of what shipped, per phase, and any decisions made along the
way. Add a line here at the end of each session, before merging.

## Phase 1 — Restructure

Branch: `phase-1-restructure` (not merged to main — Dylan merges).

Shipped so far (commit 7106575):
- Classes UI flattened: no more parent-class picker or indented tree on
  the Classes management page. Scoping decision: left the DB/API
  `parentId` field and the financial dashboard's category-tree rollup
  (DrilldownTree.tsx / CategoryNode) untouched — those are a billing
  reporting concern, not the class-management hierarchy the plan meant
  to remove. Flag if that reading's wrong.
- Login rate limiting tightened to match the plan's "5 in 15 minutes",
  and added a second per-IP limit (20/15min) alongside the existing
  per-email one, so one IP can't spray one password across many accounts.
- Activity log shows "Class" instead of "Category" for entity-type
  badges (display-only relabel, DB value untouched).

Not done yet (still on this branch or not started):
- Mode switch (Centre Management / Accounting), top-left, with billing
  screens moved under Accounting.
- Roles: TEACHER, RECEPTIONIST, class assignment — needs a Prisma schema
  change (Role enum + a class-assignment relation), which per CLAUDE.md
  needs Dylan's approval on the migration SQL before it's written.
- Activity feed split by mode — needs a design decision on whether it's
  a schema tag (migration) or computed from entityType (no migration);
  leaning toward the latter, not started.
- Route/nav copy still says "Categories" in the URL segment
  (/dashboard/categories) and NavLinks href — left as-is since it's not
  visible product copy, only a URL slug; flag if Dylan wants that
  renamed too.

Blocker: `npm run lint`, `npm test`, and `npm run build` would not
complete inside this session's device shell — they hang with near-zero
CPU usage, which looks like an I/O stall specific to Node's module
resolution over the mounted folder, not a code problem. These checks
must be run locally, in a real terminal, not through the device bridge.

Verified locally by Dylan (commit 7106575): lint clean, 40/40 tests
passed, production build compiled and type-checked clean after running
`npx prisma generate` (stale/missing generated client on this machine,
unrelated to Phase 1 — a pre-existing issue caught by the build, now
fixed) and after fixing one real bug of mine: a leftover `roots`
reference in the Classes page after the flatten (commit 87b457f).

## Phase 1 continued — mode switch (commit 1f911ad)

Added the Centre Management / Accounting mode switch. Billing dashboard
moved from /dashboard/* to /dashboard/accounting/* (URLs change, no
behavior change). New /dashboard/centre home (near-empty, per plan).
New /dashboard smart-redirect based on a `crechely-mode` cookie,
defaulting to Accounting. Activity feed now genuinely splits: Accounting
excludes Child/Class entries, Centre Management shows only those.

Scoping calls made without asking (flag if wrong):
- Settings (incl. Billing, Team) stays fully under Accounting — no
  Centre-side settings exist yet, splitting it wasn't asked for.
- Old bookmarked URLs like /dashboard/children now 404 (no redirect
  shim added) — fine with no live customers, per Dylan.
- Mode switch button reads "Centre Management" / "Accounting" (short
  "Centre" on narrow screens) — not verified against a UI mockup since
  none has been uploaded yet.

Not verified yet: I could not run lint/test/build myself for this
commit either (same device-bridge limitation as above). Dylan needs to
run the same 3 commands plus click through: switch modes via the
top-left toggle, confirm Accounting nav/pages all still work at their
new /accounting/* URLs, confirm Centre Management home loads and (after
adding/editing a child or class from Accounting) shows it in "Recent
centre activity", and confirm the Settings dropdown/Billing/Team pages
are unaffected.

Still not done in Phase 1: Teacher/Receptionist roles + class
assignment (needs a schema migration — will show the SQL for approval
before writing it, per CLAUDE.md), and the route slug rename
(/dashboard/accounting/categories still says "categories" in the URL,
not "classes" — left as-is per the original scoping note, flag if
Dylan wants it renamed too).

## Phase 1 continued — roles & permissions (branch phase1-roles-permissions, commit 1b63ae7)

Added TEACHER and RECEPTIONIST roles plus a full per-person permission
system, replacing every hardcoded role-array check in the API with a
closed set of 14 Permissions (src/lib/permissions.ts). Each role has a
hardcoded default permission set; an admin can now grant/revoke any one
permission for any one person from Settings -> Team, independent of
their role, and undo it just as easily -- this was an explicit design
request from Dylan mid-session, replacing the earlier "just add the two
roles" scope.

Schema (NOT YET APPLIED to the database -- see below): new Permission
enum, new membership_permissions table, Membership.assignedCategoryId
(a Teacher's one class), Role gains TEACHER/RECEPTIONIST.

Audited and fixed the thing Phase 1 asked to audit: "Managers keep their
existing 'cannot see money' restriction" was never actually true -- a
MANAGER could view GET /payments, the dashboard's financial totals, and
generate statements. Fixed by gating those (plus the reminders/
outstanding list) behind a new VIEW_MONEY permission, which MANAGER (and
VIEWER, for the same reason) no longer gets by default. Grantable back
per-person via an override.

TEACHER's children access is scoped server-side to their
assignedCategoryId in every children route, not just hidden in a nav
link -- "own class only" per the plan.

Scoping calls made without asking (flag if wrong):
- Individual child records (GET /children/:id) stay visible to any
  member, including their fee/plan-entry data -- only fixed the
  "list of money" surfaces (payments list, dashboard totals, statements,
  reminders list) that the audit specifically found. Fully redacting an
  individual child's own financial history from Manager would be a much
  bigger Children-page redesign and wasn't what was asked.
- A role with SEND_REMINDERS but not VIEW_MONEY (Manager, by default)
  can no longer open the Reminders page at all, since that list is
  inherently shaped like money (shows exactly what each parent owes).
  They keep SEND_REMINDERS for whenever Centre Management grows its own
  reminders view; there's no page for it to power yet.
- Payment-types management (create/edit/deactivate) mapped to the new
  MANAGE_SETTINGS permission (was ADMIN-only already, unchanged).
- Team page tooltips use the native `title` attribute (hover to see a
  description), not a custom tooltip component.

NOT YET DONE -- blocks this from being pushed to main:
`npx prisma db push` (this project has no tracked migrations directory,
so db push is how schema changes reach the database here) has NOT been
run. Vercel's build will regenerate the Prisma Client fine on its own
(prisma's own postinstall hook), but nothing applies the new
enum values/table/column to the actual database -- and dashboard/
layout.tsx (used by every single /dashboard/* page) now queries
Membership.permissionOverrides unconditionally, so deploying this
before the db push would 500 the entire dashboard for every user,
immediately. Dylan needs to run db push himself against production
first; I don't have and shouldn't use production DB credentials.

## Phase 1 — closed out (commit c606179 and this note)

Verified live on crechely.co.za after `prisma db push` + merge to main:
Team page renders all 6 roles, ADMIN members correctly show
"always full access, not customizable", and a throwaway TEACHER invite
was created and revoked cleanly (no real member touched) to confirm the
new role/permission plumbing works end-to-end in production. Lint,
tests (40/40), and build were all clean before merge.

Phase 1's "done when" bar is met: billing works unchanged under
Accounting, roles/permissions/class-assignment/managers-can't-see-money
are live, activity feed splits by mode, login rate limiting matches the
plan (5/15min per account, 20/15min per IP), and no user-visible UI
copy, PDF, or email says "Category"/"Categories" anymore (checked
statementPdf.ts, outstandingReminders.ts, NavLinks.tsx, and every
dashboard page's JSX — all say "Class(es)").

One nit still open, flagged twice now, not resolved: the URL segment
`/dashboard/accounting/categories` (and its API route
`/api/organizations/[organizationId]/categories`) still literally says
"categories", not "classes". Left alone again — renaming it means
touching ~10 frontend fetch call sites and the route folder itself, for
a URL nobody but Dylan will ever read, and no live customers exist yet
to worry about broken bookmarks either way. Needs an explicit "yes,
rename it" before it's worth the diff.

Not done, out of Phase 1's scope, and explicitly gated in PLAN.md before
starting: Phase 2 (Enrolment) requires Phase 0 (Paystack live + >=1
paying school, or several prospects asking for enrolment) to be met
first — that's Dylan's outreach status, not something visible from the
code. Also several of PLAN.md's "open decisions" bear directly on how
Phase 2 gets built (exits placement, pro-rata vs full-month billing,
ethnicity field, the two undecided form templates) and the plan
document itself says to ask rather than assume on these.

## Phase 2, Session 1 — profiles, photos, consent (branch phase2-session1-profiles, commit 874b36e)

Dylan explicitly chose to skip the Phase 0 revenue gate and start Phase 2
now (see docs/PLAN.md). Also resolved this session, before building:
exits stay inside Admissions only; mid-month admissions bill the full
month (no pro-rata/registration fee -- this needed no code change, it's
already how financialPlan.ts works); ethnicity dropped entirely; the two
extra form templates are actually four (medical/allergy, photo/media
consent, emergency contact/pickup authorization, fee agreement/payment
mandate) -- 7 templates total for Session 3, not 5.

Schema shown to Dylan and approved before writing (per CLAUDE.md): new
Guardian model + Child.dateOfBirth/photoImage/photoConsentGiven/
photoConsentAt, all additive. See schema.prisma comments for the full
reasoning, and this branch's commit message for the complete list of
scoping calls made without asking.

Shipped: masked-by-default ID numbers (child's, parent's, each
guardian's) with an audit-logged reveal endpoint; photo upload gated on
explicit consent, enforced server-side; a Centre Management children
list + per-child profile page (photo, DOB, guardians CRUD). This is
also, incidentally, the first time TEACHER/RECEPTIONIST can add a child
at all, since neither gets VIEW_ACCOUNTING by default and the only
add-child form used to live under Accounting.

NOT YET DONE -- blocks merge to main: `npx prisma db push` against
production (Dylan already has DATABASE_URL in his local .env from the
roles/permissions session, so this should just be running the command
again). Also could not get a full `tsc --noEmit` pass in this session's
device shell (hit the 180s tool cap) -- same as every prior
schema-touching session, needs Dylan's local lint/test/build after
`npx prisma generate`.

Not started yet: Phase 2 Sessions 2-4 (Admissions/Enrolled tiles, the 7
form templates, the parent online form).

## Phase 2, Session 1 — verified live (2026-09-21)

Confirmed end-to-end on crechely.co.za with a real child (Boitshoko
Kekana, Dees Duckling Centre): the photo-consent checkbox gates the
Upload control (hidden until checked, appears immediately after), added
a real guardian (Naledi Kekana, Mother) through the new form, and both
actions showed up correctly in the Centre Management activity feed
("added Naledi Kekana as a guardian", "updated a child's details").
`git push origin main` (c606179..6452f1e) and the Vercel deploy both
went out clean.

Noted, not fixed (pre-existing since Phase 1, not part of this
session's scope): the Centre activity feed shows every AuditLog entry
tagged entityType "Child", including ones that are really Accounting
actions logged against a child (payment reminders sent, statements
generated) — because CENTRE_ENTITY_TYPES matches on entityType, not on
which mode the action actually belongs to. Cosmetic/confusing, not
incorrect data. Flagging in case Dylan wants entity-type tagging
tightened later.

Starting Phase 2 Session 2 (Admissions + Enrolled tiles) next.

## Phase 2, Session 2 — built, not yet verified (2026-09-21)

Branch `phase2-session2-admissions-enrolled`. Schema change: optional
`Child.gender` (enum MALE/FEMALE/OTHER), approved by Dylan
(AskUserQuestion, "Yes, add it as optional") specifically to support the
Enrolled tile's gender chart -- deliberately not the same call as
ethnicity (dropped entirely, decision #5): gender wasn't flagged as
needing that same POPIA caution.

Shipped:
- **Admissions** (`/dashboard/centre/admissions`): children sorted
  newest-enrollment-first, with Today/This week/This month/All filter
  tabs (each showing a live count), plus an **Exits** section beneath
  it listing every child with an exit date set, newest exit first --
  inside Admissions, not a separate tile, per decision #1.
- **Enrolled** (`/dashboard/centre/enrolled`): total currently-enrolled
  count (excludes archived and anyone with an exit date -- Admissions'
  Exits section owns those), a gender breakdown chart, an age breakdown
  chart (computed from dateOfBirth in whole years, bucketed 0/1/2/3/4/5/6+
  plus Unknown), then classes with counts that expand in place to the
  children in that class, each linking to their profile.
- Chart colors follow the dataviz skill's method: gender is nominal
  categorical (fixed hue order, slots 1-3 of the skill's validated
  default palette -- documented in `palette.md` as clearing every
  CVD/contrast gate including all-pairs for exactly a 3-series chart
  like this), age is ordinal (one hue, monotone weight via opacity
  since only 3 categorical slots needed a light/dark hex pair and a
  full per-mode sequential step table wasn't available -- noted as a
  deliberate simplification in the component's comment, appropriate for
  an internal admin chart). New `--chart-cat-1/2/3` tokens in
  globals.css, defined for both light and dark like every other color
  in this app (no Tailwind `dark:` variant anywhere in this codebase --
  the whole app swaps via `:root[data-theme="dark"]`, so the chart
  tokens follow that same pattern rather than introducing a new one).
- Gender selector added to the Centre child profile page, wired to the
  same PATCH endpoint as date of birth.
- Two new stat tiles on the Centre Management home page ("New this
  week" -> Admissions, "Enrolled" -> Enrolled), plus nav links, per the
  plan's "every dashboard tile is a number that's also a link"
  principle.

No new API endpoints -- both pages reuse the existing
`/children` list endpoint and compute buckets/breakdowns client-side,
same as the Accounting dashboard's own pattern.

NOT YET DONE -- blocks merge to main: `npx prisma db push` against
production for the new `gender` column, and a full local
lint/test/build pass (this session's device shell couldn't run
`npx prisma generate` -- blocked fetching the engine checksum,
network-restricted -- or finish `npm run lint` before hitting the 180s
tool cap, same recurring limitation as every prior schema-touching
session). Needs Dylan's local verification before this can go live.

## Phase 2, Session 2 — verified live (2026-09-21)

Merged to main (39dd0b1), `prisma db push` applied, deployed and
confirmed on crechely.co.za:

- Set Boitshoko Kekana's date of birth (2022-05-14) and gender (Female)
  from the Centre child profile page -- both saved and persisted
  through a reload.
- Enrolled page recalculated live: total 2, Gender chart showed Female
  1/50% (orange) and Not specified 1/50% (gray), Age chart showed the
  "4" band 1/50% (blue) and Unknown 1/50% (gray) -- correct given the
  DOB set above and Joseph Mwenda having none. Classes section listed
  Daycare (1) and Aftercare (1); expanding Daycare correctly showed
  Boitshoko Kekana linking to her profile.
- Admissions page: filter tabs showed live counts (Today/This
  week/This month all 0, All 2 -- both children were enrolled before
  this session). Switching to "All" listed both children, newest
  first, each linking to their profile. Exits section correctly showed
  empty (neither child has an exit date).

Also hit the CRLF line-ending drift bug again on `git checkout main`
after merging (11 tracked files flipped to CRLF, equal
insertions/deletions per file, `core.autocrlf` still unset at both
local and global scope) -- fixed with `git checkout -- .` before
committing anything further. Same root cause as before, still
unidentified; keep checking `git status`/`git diff --stat` for
disproportionate changes after every checkout in this repo, not just
after edits.

Starting Phase 2 Session 3 (7 pre-built form templates) next.

## Phase 2, Session 3 — built, not yet verified (2026-09-21)

Branch `phase2-session3-form-templates`. Schema change: new `FormType`
enum + `FormDocument` model (one new table, no changes to any existing
model). Approved by Dylan via two rounds of questions first: (1) scope
-- PDF generation only for this session, pre-filled from data already on
file with blank lines for the rest (no in-app digital-capture form; that's
Session 4's parent-facing online form, a separate build); (2) history --
every "Generate" click creates a new dated FormDocument row rather than
overwriting the last one for that child+formType, since indemnity/photo-
consent/medical forms are dated records of what was handed out, not a
"current state" toggle like the existing photo-consent checkbox.

Shipped:
- 7 templates (`src/lib/forms/types.ts`): Enrolment, Re-registration,
  Indemnity, Medical & Allergy, Photo & Media Consent, Emergency
  Contact & Pickup Authorization, Fee Agreement & Payment Mandate.
- Generic pdf-lib renderer (`src/lib/forms/formPdf.ts`) -- letterhead
  header (same pattern as statementPdf.ts), title, intro paragraph,
  sections of label/value fields (printed where the system already has
  the value -- child/guardian/org data -- an underscored blank line
  otherwise), an optional disclaimer box, signature/date line, footer.
  Static only, no AcroForm fields -- matches decision #8 (form builder,
  not Adobe-style PDF editing) and this session's PDF-only scope.
- Per-template field builders (`src/lib/forms/templates.ts`) mapping
  child + guardians + org data into each template's sections.
  Indemnity/Medical & Allergy/Photo & Media Consent/Fee Agreement carry
  a visible "this is a fill-in-the-blank draft, not reviewed legal
  wording -- have a lawyer review it" disclaimer, since none of this
  wording has had that review (same caution the plan's own POPIA
  checklist already flags for site-wide legal wording generally).
- New API: GET/POST `.../children/[childId]/forms` (list metadata only
  / generate a new dated document) and GET
  `.../forms/[formId]/download` (serves the stored PDF, audit-logged
  the same way as the ID-number reveal -- these documents can carry
  real ID numbers, addresses, and for Fee Agreement, a fee amount).
  Fee Agreement additionally requires VIEW_MONEY on top of
  MANAGE_CHILDREN -- the one template with money in it, per "Centre
  Management shows personal info only, never money" -- so a
  Teacher/Receptionist without VIEW_MONEY sees the other 6 buttons but
  not that one.
- Forms card added to the Centre child profile page: a button per
  template plus a dated history list (type, date, who generated it, a
  View link).

NOT YET DONE -- blocks merge to main: `npx prisma db push` against
production for the new `form_documents` table, and a full local
lint/test/build pass (same recurring device-shell limitations as every
prior schema-touching session -- `npx eslint` alone hit the 170s tool
cap this time). Needs Dylan's local verification before this can go
live.

## Phase 2, Session 3 -- verified live (2026-09-21)

Dylan ran the local checks (lint, test, build all clean), `npx prisma db
push` synced the new `form_documents` table, merged
`phase2-session3-form-templates` into `main` (clean fast-forward, 9
files, 958 insertions), and pushed. Vercel deploy went READY and
aliased to crechely.co.za within ~80s of the push.

Live-verified on crechely.co.za (real child: Boitshoko Kekana):
- Generated a Medical & Allergy Information PDF via the child profile's
  Forms card. Decoded the returned PDF's content stream directly
  (Chrome's built-in PDF viewer doesn't screenshot/read via this
  session's browser-automation tools -- a tooling limitation, not a
  product bug) and confirmed: letterhead logo embedded correctly,
  title, intro paragraph, the child's real profile data (name, DOB
  "May 14, 2022", gender "Female", class, enrolment date), blank
  underscore lines for the medical fields that aren't on file, the
  "not reviewed legal wording" disclaimer box, signature line, and
  footer stamp -- all exactly as designed.
- Generated a Fee Agreement & Payment Mandate and confirmed the money
  formatting: "Monthly fee: R1400.00 / month (Daycare standard rate)"
  pulled correctly from the category's rate. The Fee Agreement button
  was visible to Dylan (who has VIEW_MONEY) -- confirming the
  money-gate doesn't over-hide for a user who should see it. (Did not
  test the negative case -- a non-VIEW_MONEY user -- live, since that
  needs a second test account; the gating logic matches the same
  `useHasPermission` pattern already proven elsewhere in the app.)
- Confirmed dated history: both documents persisted as separate rows
  (not an overwrite), each showing the correct generator name and
  timestamp, with working "View" links opening the stored PDF inline.
- Confirmed audit logging: the activity feed shows "Dylan Maponga
  generated a Fee agreement & payment mandate" and "...downloaded a
  Fee agreement & payment mandate" (and the same for Medical &
  Allergy), matching the new `auditLabel.ts` cases.
- One button (Fee Agreement) didn't register a click through the
  browser-automation tool on the first two tries -- confirmed via a
  direct API call that the endpoint and generator both work correctly
  with the identical request, so this reads as an automation-click
  quirk (the Medical & Allergy button worked first try), not an app
  bug. Worth a real click from Dylan next time he's in the app, just
  to be sure.

Session 3 is done, merged, and live.

## Phase 2, Session 4 -- parent online form (2026-09-21, verified live)

Scoped with Dylan via three questions before building: submissions land
in a **pending-review queue** (never write straight to Child/Guardian),
**one link per child that expires** (7 days, not yet configurable),
and ID-document photos **back a specific existing field** (the child's
ID number, or a guardian's) rather than being a loose document dump.
Schema shown and approved before writing anything, per CLAUDE.md.

Shipped:
- New `SubmissionStatus` enum + `ParentFormLink` / `ParentSubmission` /
  `ParentSubmissionAttachment` models. The link stores only a token hash
  (same pattern as password-reset/invite tokens, reused directly from
  `src/lib/inviteToken.ts` rather than duplicated); the submission
  stores the parent's answers as one JSON blob (validated by the same
  `childProfileSchema`/`guardianSchema` rules that will eventually write
  it for real) so nothing is a real column until approved.
- Public, unauthenticated route: `/apply/[token]` (page) +
  `/api/apply/[token]` (GET to check/render, POST to submit). Rate
  limited two ways (per-IP and per-token-hash), same `rateLimit()`
  helper as forgot-password/reset-password. The parent enters DOB,
  gender, child ID number, one or more guardians (relationship, name,
  ID, occupation, phone, email), an explicit photo-consent checkbox,
  and can photograph the child's and each guardian's ID document
  (reuses the existing `ImageUploadField` client compressor unchanged).
- Staff side: a "Parent enrolment form" card on the child profile
  (generate a link, optionally email it to the child's billing contact
  email via the existing `sendMail` helper, dated history of links and
  their status) and a new **Pending reviews** page (list + a per-
  submission review page showing submitted-vs-current side by side,
  the ID-document photos, and Approve/Reject). Approving always creates
  **new** Guardian rows rather than trying to guess-match existing ones
  -- simplest safe first pass; staff can remove a duplicate manually.
  New "Pending reviews" nav link and a third dashboard tile (count,
  links to the list) alongside New this week / Enrolled.
- Audit-logged: link created, submission received, submission viewed
  (opening the review page, same reasoning as the ID-reveal audit --
  this page IS the reveal), approved, rejected.
- Gated by the existing `MANAGE_CHILDREN` permission throughout (no new
  permission needed) -- a TEACHER only sees/reviews submissions for
  their own assigned class, same scoping as every other child-facing
  endpoint.

Dylan ran the local checks, `npx prisma db push` synced the three new
tables, merged `phase2-session4-parent-form` into `main` (clean
fast-forward, 16 files, 1576 insertions), and pushed. Vercel deploy
went READY and aliased to crechely.co.za.

Live-verified on crechely.co.za (real child: Boitshoko Kekana):
- Generated a link from the child profile's new "Parent enrolment
  form" card; it rendered correctly (`https://www.crechely.co.za/apply/
  <token>`), showed a "Sent, not yet used" history entry, and Copy
  worked.
- Opened the link unauthenticated in a separate tab: correct child
  first name and centre name, full expected field set (DOB, gender,
  child ID number, child photo/ID-document uploads, one or more
  guardians with relationship/name/ID/occupation/phone/email/photo/
  ID-document, an explicit photo-consent checkbox).
- Submitted a full parent-style answer (DOB, gender, child ID number,
  one guardian) and got the "Thank you -- your submission has been
  sent to DEES DUCKLING CENTRE" success state; POST returned 201.
- The submission appeared immediately on the staff **Pending reviews**
  list with the correct child name and date, and the review-detail
  page rendered the submitted-vs-current diff table, the guardian
  block, and the Approve/Reject decision panel correctly.
- **Approve path**: clicked "Approve -- save to child & guardians" and
  confirmed via direct API reads afterward that `Child.photoConsentGiven`
  flipped to `true` with a fresh `photoConsentAt`, a brand-new Guardian
  row ("Thabo Kekana", Father) was created alongside the existing
  "Naledi Kekana" (Mother) rather than overwriting her, the submission
  left the pending list, and the child profile's photo-consent banner
  and guardians list both updated to match.
- **Reject path**: rejected a second (duplicate test) submission with a
  review note; it also left the pending list and the child profile's
  "Parent enrolment form" history correctly shows two dated entries,
  "Submitted, approved" and "Submitted, rejected", each with the
  reviewing staff member's name.
- Found and fixed a **test-tooling gap, not an app bug**: setting the
  photo-consent checkbox via the browser-automation tool's generic
  `form_input` action visibly checked the box on screen but didn't
  trigger the page's React state update, so that first submission was
  recorded with `photoConsentGiven: false` even though the checkbox
  looked checked. A native coordinate click on the same checkbox
  updated state correctly (confirmed by the Upload buttons unlocking
  live, and by `photoConsentGiven: true` in the resulting submission).
  Lesson for future live verification in this repo: always drive
  checkboxes with a real click, never `form_input`, and re-verify
  anything `form_input` touched.

Session 4 is done, merged, and live. Phase 2 (all four sessions --
statement PDF, admissions/enrolled workflow, seven form templates,
parent online enrolment form) is now complete and verified live on
crechely.co.za.

## Phase 3, Session 1 -- daily attendance (2026-09-21, built, not yet verified)

First session of Phase 3 (Daily running). New `AttendanceRecord` model
(one row per child per calendar day, `AttendanceStatus` PRESENT/ABSENT
only -- deliberately no Late/Excused in this first pass, matching the
plan's own wording) plus a new `MANAGE_ATTENDANCE` permission, defaulted
to Teacher (scoped server-side to their own assigned class, same rule as
MANAGE_CHILDREN), Receptionist (org-wide), and Manager.

Shipped:
- Teacher-facing register at `/dashboard/centre/attendance`: everyone
  defaults to Present, tap a child to flip them Absent, one "Save
  register" call upserts the whole class/day in one request -- built to
  match the plan's own "under a minute on a phone" bar. A TEACHER never
  sees a class picker (the API forces their assignedCategoryId); any
  other MANAGE_ATTENDANCE role picks a class from a dropdown first.
- Centre Management dashboard gets a fourth tile, Attendance (grid moved
  to 4 columns on desktop): Present is a plain number, Absent is a
  clickable link straight into the notify flow, and an untaken register
  shows "Not taken yet -- take register" instead of a 0.
- `/dashboard/centre/attendance/absent`: today's absent children (a
  TEACHER's own class only; anyone else sees every class) with a single
  "Notify absent parents (N)" button that emails every not-yet-notified
  parent with an email on file in one tap and marks `notifiedAt`, so a
  second tap never double-sends. Deliberately no 2-person approval gate
  here (unlike the money-reminders "send all") -- this is a same-day
  informational notice, not a request for money, and the plan explicitly
  wants it to be an immediate single tap.
- Audit-logged: one `attendance.marked` entry per register save (with
  the class name and present/absent counts, not one entry per child --
  would be noisy for a daily action) and one
  `attendance.absentParentsNotified` entry per notify tap (with the
  count actually sent).

NOT YET DONE -- blocks merge to main: `npx prisma db push` against
production for the new table, and Dylan's local lint/test/build pass
(same device-shell limitations as every prior schema-touching session --
`npx prisma validate` still 403s fetching engine binaries here). Manual
brace/paren-balance check across all 14 changed/new files passed; full
local verification is the real gate before this goes live.

## Phase 3, Session 1 -- daily attendance (2026-09-22, built and deployed)

Branch `phase3-session1-attendance` merged to `main` (commit `19aa372`,
then two follow-up lint/CRLF-hygiene commits) and pushed. Dylan's local
lint/test/build all passed clean (40/40 tests), `npx prisma db push`
synced the new `AttendanceRecord` table + `MANAGE_ATTENDANCE`
permission to production, and the Vercel production deploy is READY.

New: `AttendanceRecord` model (one row per child per day,
`@@unique([childId, date])`), `MANAGE_ATTENDANCE` permission (Teacher
scoped to own class via `resolveAttendanceScope`, also Receptionist/
Manager), a fast teacher register page
(`/dashboard/centre/attendance`), a dashboard Attendance tile, and a
one-tap "notify absent parents" flow
(`/dashboard/centre/attendance/absent`) with no 2-person approval gate
(deliberately different from the money-reminders pattern -- see the
comment in the route -- since this is same-day informational, and the
plan wants a single immediate tap). Audit-logged: one
`attendance.marked` per register save (aggregate counts, not per
child) and one `attendance.absentParentsNotified` per notify tap.

Two real bugs caught and fixed during the local-build gate (both
genuine code errors, not tooling artifacts): a `react-hooks/
set-state-in-effect` violation on the register page's initial-load
effect, and a Prisma Client type gap that resolved itself once
`prisma generate`/`db push` ran against the updated schema.

Also fixed a real, separate CRLF-drift bug surfaced while working
across the device bridge: Windows Git's `core.autocrlf=true` silently
converts the whole working tree to CRLF on any checkout even though
every blob in this repo is stored as LF. Added `.gitattributes`
(`* text=auto eol=lf`) and renormalized once so this can't recur.

NOT YET DONE: a live click-through on crechely.co.za (take a register,
mark someone absent, send the notify email, confirm the dashboard tile
updates). I can't do this myself -- it needs a staff login, and
entering a password to authenticate is outside what I'll do
automatically. Dylan, next time you're in the app: take today's
register for any class, flip one child to absent, save, then open
"Notify absent parents" and send -- if that all works end to end this
can be marked verified live.

## Phase 3, Session 2 -- to-do engine v1 (2026-09-22, built and deployed)

Same branch history as above, no schema change (deliberately designed
that way -- see the route's own comment -- so it didn't need a
migration-approval round trip). New `GET /api/organizations/
[organizationId]/todos` route + a shared `<TodoList />` widget
rendered at the top of both dashboard home pages (Centre Management,
Accounting). Every item is a live COUNT against existing data
(AttendanceRecord, ParentSubmission, the reminders helper) -- no new
table, no manual ticking, an item just stops being returned once its
underlying condition clears. Same TEACHER-vs-everyone-else scoping as
the rest of the app via the same `resolveAttendanceScope` helper.

One real bug caught by the Vercel production build (Dylan's local
build against the already-generated client didn't catch it until a
fresh install re-ran the type check): the pending-review to-do
queried `ParentSubmission.child`, which doesn't exist --
`ParentSubmission` has no direct child relation (nothing about a
submission is real until approved, per the model's own comment); fixed
to scope through `ParentSubmission.link.child` instead. A second,
related type error (`assignedCategoryId` typed as possibly `null`
even though the TEACHER-with-no-class case is already filtered out a
few lines earlier) needed an explicit narrowing rewrite. Both fixed
and redeployed; production build is clean as of commit `f1eb6d1`.

NOT YET DONE: live click-through of the to-do widget itself (same
login limitation as above) -- take an action that should clear a
to-do item (e.g. finish today's register) and confirm the widget
updates/disappears.

## Phase 4 -- Backup & export (2026-09-23)

Built and deployed (commit `ebcc544`, Vercel READY), pending live click-through.

- New `EXPORT_DATA` permission (ADMIN only by default; not in any other role's defaults).
- Settings > Backup & export (`/dashboard/accounting/settings/backup`): "Download full backup" POSTs to
  `/api/organizations/[organizationId]/export`, which returns an AES-256 encrypted ZIP. The password is
  generated per download (16 chars, no ambiguous glyphs), returned once in `X-Export-Password`, shown once
  in the UI, never stored. The page lists recent exports from the activity log (`entityTypes=Export`).
- ZIP contents: README.txt, `data/*.json` (org profile with decrypted bank account, classes, children,
  guardians, payment types, events + class ids, financial plan, payments + allocations + receipt numbers,
  credit balances, attendance, parent submissions, team, full activity log), per-child photos, form PDFs and
  one statement PDF per year with charges, parent-submission attachments, school logo/letterhead. Trashed
  rows are included. Never included: password hashes, token hashes, Paystack tokens.
- Logged as `export.downloaded` (entityType `Export`, counts in metadata), only after a successful build.
- Refactor: statement input building extracted to `src/lib/billing/statementData.ts`, shared by the child
  statement route and the backup.
- `@types/archiver` pinned to ^6.0.3 (v8 types describe archiver 8 and break the build with archiver 7).
- Build caught one lint error (`react-hooks/set-state-in-effect`), fixed with the same disable comment
  the Trash/Activity pages use.
- Import from backup: parked.

KNOWN RISK: the whole ZIP is built in memory with a 60 s function limit. Fine for a small preschool; a school
with hundreds of photos/form PDFs may need streaming or a background job later. Flagged, not built.

NOT YET DONE: live click-through -- download a backup as an admin, open it with 7-Zip using the shown
password, confirm the activity log shows "downloaded a full data backup".

## Phase 5 -- Run the centre (2026-09-23)

Decisions (one batched round with Dylan): staff = app users (Memberships) only; weekly Mon-Fri timetable per
class with teacher notification as a dashboard to-do (no email); Communication = per-class "parent added to
WhatsApp group" tick-list (no integration); complaints/reports parked until Dylan sends the rest of his notes.
Also decided: upgrade the Render Postgres to a paid plan before the ~2026-10-12 free-tier expiry (Dylan's action).

Schema (shown and approved): new `ClassScheduleItem` (class_schedule_items) and `WhatsAppGroupCheck`
(whatsapp_group_checks, unique per child per class) + back-relations on Organization/Category/Child.
No new permissions: MANAGE_CLASSES edits timetables; MANAGE_CHILDREN ticks the checklist (TEACHER: own class via
`resolveAttendanceScope`); Staff page/tile needs MANAGE_CLASSES or MANAGE_TEAM.

- Timetable page (`/dashboard/centre/schedule`): per-class week view, today highlighted; edit mode with add/remove
  rows and "copy Monday to every day"; whole week saved in one PUT (`/schedule`), audit `schedule.updated`.
- Teacher notification: `/todos` shows "Your class timetable changed" when someone else's latest
  `schedule.updated` for their class is newer than their latest `schedule.acknowledged`; opening the Timetable
  page POSTs `/schedule/acknowledge` (only writes a row when there is an unseen change). No extra column.
- Staff page (`/dashboard/centre/staff`) + home tile: members, role, class, flags teachers without a class;
  editing stays in Settings > Team.
- Upcoming Events tile: read-only from the existing Event model (`/events/upcoming`); amounts only returned with
  VIEW_MONEY; names link to the Accounting event page only with VIEW_MONEY + VIEW_ACCOUNTING; TEACHER sees only
  events for their class.
- Communication page (`/dashboard/centre/communication`): tick-list per class with "x of y added".
- Teacher dashboard shows today's timetable.
- Phase 4 backup now also includes timetables.json and whatsapp-group-checks.json.

NOT YET DONE: live click-through (see project-plan.md next steps).

## Final inspection + fix session A -- data exposure (2026-09-23)

Final inspection report: project doc claude/final-inspection-report.md. Fix plan (with Dylan's revision notes
and dashboard mock-up): claude/fix-plan.md. Session A shipped (no schema change):
- BUG (found by Dylan): /apply and /api/apply were missing from middleware PUBLIC_PATHS, so parents got sent
  to /login. Fixed.
- All child API responses go through src/lib/childView.ts: ID numbers always masked; fees, plan entries and
  credit blanked without VIEW_MONEY. Parent-submission review masks IDs and logs every view.
- Events routes need VIEW_MONEY. Fee Agreement download needs VIEW_MONEY. Fee override create/edit needs
  VIEW_MONEY. Activity feeds strip amounts for non-money roles; the Accounting dashboard shows Accounting activity only.
- TEACHER scoped on child restore, CSV import and sibling suggestions.
- Trashed children excluded from outstanding totals and reminders.
- Reset-password token claimed atomically; attendance summary class lookup org-scoped.
- Nav/settings links hidden when the page would only show "no permission".
- Default dates use the local date (lib/date.ts) -- no more "yesterday" before 02:00.
- Removed the Stripe editor's note from the privacy policy and the public "WhatsApp coming soon" lines.

## Fix sessions B + C -- billing safety, new-family applications, Centre rework (2026-09-23)

Decisions (Dylan, 23 Sept): both parent-link types; class age group as min-max months; Reports hidden until
defined; adding a child requires the core details (name, DOB, gender, class, a parent/guardian phone), and the
rest is flagged "incomplete".

Schema (diff shown and approved before db push):
- Restrict instead of Cascade on FinancialPlanEntry->Child, CreditBalance->Child, FinancialPlanEntry->Organization
  and Payment->Organization, so the trash purge / an org delete can never erase charges or credit (R7/R13).
- Indexes: AuditLog(org, entityType, entityId, createdAt); FinancialPlanEntry(org, status) and (org, year);
  Payment(org, date); Child(org, categoryId, archived, deletedAt).
- Category.ageMinMonths/ageMaxMonths. Organization.applyToken (encrypted) + applyTokenHash (unique).
- ParentSubmission.linkId is now optional, plus isNewApplicant and createdChildId.

Built:
- Permanent school application link (/apply/school/[token]) for new families: rate-limited, and nothing is created
  until staff approve it. Approval picks the class and start date, then creates the child (+ first year's fees)
  and guardians. Per-child one-time links unchanged. Emailed links use AUTH_URL, not the Host header.
- Classes API: parentId no longer accepted (flat list), fees hidden without VIEW_MONEY and only settable with it,
  age groups, and teachers + child count per class.
- Centre UI (Dylan's notes + mock-up):
  - Two-row header (mode switch far left; tabs on their own row; Communication/Support/theme/log out top-right;
    phones get a ☰ menu with 44px targets that closes on an outside tap).
  - Centre nav: Home, Forms, Enrolled, Admissions, Attendance, Classes, Timetable, Events, Staff.
  - Dashboard: tiles left (Admissions, Attendance present/absent, Online submissions, Enrolled, Staff, Upcoming
    events, Classes), centre-only activity below, and a portrait to-do panel on the right with a red total.
  - To-dos split by mode. New centre to-dos: add parents to the WhatsApp group; complete children's profiles.
  - New pages: Forms (school link, per-child link, blank printable forms), Classes (teacher, age group, count,
    add/edit), Events (read-only).
  - Pending reviews became "Online submissions" inside Admissions (old URL redirects). The Children tab was
    removed: Enrolled shows classes first, has "Add child" (core details required) and Excel/CSV import (.xlsx
    via read-excel-file), an incomplete-profile badge and filter, and search.
  - Import reads date of birth and gender, accepts SA phone formats (082...) and day-first dates.
  - Attendance register: a sticky full-width Save on phones, and no endless Loading/Saving on network errors.

## Fix session D -- robustness + clean-up (2026-09-23)

- Rate limiting: IP from the platform headers (clientIp), buckets pruned automatically, and the invite and
  platform-join token routes are now limited too (R9).
- No reset/invite links in production logs when SMTP isn't set up (R10). Password-reset emails use AUTH_URL (R11).
- Event charges immediately use a child's existing credit (B4).
- One hardened CSV escaper (quotes CR/LF, defuses =,+,-,@ formulas) used by the payments export too (D3).
- "category" -> "class" in the remaining on-screen text and errors (N1).
- Error messages instead of endless Loading on Admissions and Absent.
- Removed unused @auth/prisma-adapter, @tanstack/react-query, @types/bcryptjs and dead helpers (U1/U2).
- Stale root docs moved to docs/archive/ (U8).

Still open / Dylan's call: VIEWER role (U6), platform + testimonials area (U7), which parent contact wins
(D9), dropping the dead columns/enum values (U4/U5), the /categories URL rename, one money formatter everywhere
(D1), backup password in the body instead of a header (N5), and the POPIA items (encrypted file storage,
profile-view logging, wording audit, lawyer-reviewed operator agreement).

## Session E -- 24 Sept 2026: error messages + full add-child in Accounting
- Older pages no longer fail silently: Payments, Reminders (mark sent, send request, template), both child profiles (load, guardian edits, reveal ID), events, classes, payment types, billing, team, submission review and platform pages now show a message when a load or save fails.
- New dashboard-wide ErrorCatcher: catches any unhandled failure and shows a "Something didn't work -- please try again" banner (or an offline message) instead of nothing happening.
- Every .json() read is now guarded, so a server error page can't crash a screen.
- Accounting > Children > Add child now uses the same full form as Centre > Enrolled (core details required), plus an optional per-child monthly fee for money roles.
- No schema change. tsc, eslint, 61 tests all pass.

## Landing page -- 24 Sept 2026: full centre management positioning
- Homepage rewritten for what Crechely is now: new hero ("Run your whole centre from one place, not five notebooks."), a sample "today" panel (labelled sample data), and features grouped as Admissions & enrolment / The school day / Fees & payments / Your team & your records. Every claim matches a shipped feature.
- Kept: founder story, approved-testimonials-only rule, R499 / R4,990 pricing, trial wording, "records payments, doesn't collect them", email-only reminders, no WhatsApp integration.
- Pricing FAQ: removed the false "payments import from CSV" claim (only children import, from Excel/CSV); roles answer now covers Teacher/Receptionist and per-person permissions; data export points to the Backup ZIP; POPIA question no longer phrased as a compliance claim.
- Site description, OG/Twitter description, footer tagline and login description updated. Site TITLE left unchanged pending Dylan's sign-off (3 options offered).
- Secondary CTA changed from "sample statement" to "email us for a walkthrough".

## Batch 1 -- 24 Sept 2026: open items (Dylan: "apply all the recommendations")
- Tab title is now "Crechely -- Centre management for preschools and creches" (option 3).
- Billing contact (D9): the child profile shows who fees & reminders go to, and each guardian has a "Use for fees & reminders" button. Editing the matching guardian updates the billing contact too (only the fields changed). Approving a parent's update form has an "also send fees & reminders to..." tick box, off by default. Phone numbers are normalised; one reminders can't use is refused, never copied. New lib/billingContact.ts + tests. No schema change.
- Privacy log (POPIA): opening a child's record is logged (at most once per person per child every 10 minutes, entity type ChildProfileView so it stays out of the dashboard feeds). Settings > Activity log has a new admin-only "Privacy log" view: profile opens, ID reveals, application views.
- VIEWER role now shows as "Read-only (Accounting)" everywhere; the invite form has no default role, so you must choose one.
- /dashboard/accounting/categories -> /dashboard/accounting/classes, with permanent redirects from the old address (next.config.ts).
- Wording check: Privacy Policy, POPIA notice and Terms now list what Crechely actually stores (DOB, gender, masked ID numbers, consented photos, ID-document uploads, attendance, generated forms, WhatsApp-group checklist) and the current roles. Still DRAFT pending lawyer review.
- Fixed a wrong landing-page claim: profiles don't store medical details (there's a printable medical & allergy form). Add child form wording fixed to match.
- Decided: keep /platform + testimonials frozen (no new features); leave the unused DB fields (logoUrl, letterheadUrl, InviteStatus.EXPIRED) until the next schema change. PlanEntryStatus.UPCOMING is actually queried, so it stays.
- Next: Dylan upgrades Render before ~12 Oct; then Batch 2 (files to private storage + drop the 2 unused fields, schema diff first); operator agreement draft for lawyer review.

## Mobile pass + Accounting home -- 24 Sept 2026
- Checked every everyday screen at phone width (390px) in a local preview with sample data before changing anything.
- Header on phones: school name now visible; logo, theme and Log out moved into the menu (menu now grouped: main pages / Settings / More, with Light-dark and Log out at the bottom).
- Accounting home now matches Centre: to-do panel (top on phones, right on desktop), number tiles (Outstanding, Paid this month, Accounts due, Reminders, Children), breakdown opens below the tiles, recent accounting activity with badges and a link to the full log. Dropped the "Reminders sent" tile and the month/lifetime toggles (Settings > Activity log covers those). Shared DashboardTile component used by both homes.
- Phones: children list, payment history and a child's charges show as cards instead of tables that ran off the screen; a child's three totals sit side by side; bigger tap targets for Archive/Delete/Approve/Cancel, joint-statement and "show archived" checkboxes, and breakdown rows.
- Dates everywhere in the dashboard now read "24 Sept 2026" (new formatDateZA in lib/date.ts) instead of 9/24/2026.
- Dashboard API activity items now include entityType (for the badge). No schema change.

## Edit child details -- 25 Sept 2026
- Found: after a child was added, nothing in the app could change their name, class, start/leaving date, own fee or ID numbers (the Accounting child page had no edit form; the Centre profile pointed to it). The child PATCH route also ignored ID numbers and never repriced future fees on a class/fee change.
- New "Edit details" (src/components/EditChildDetails.tsx) on BOTH the Accounting child page and the Centre profile (one record, so both always match). Fee field only for VIEW_MONEY; class and dates not for teachers (also enforced server-side).
- Fee-safe rules in lib/billing/planAdjust.ts (+8 tests): only unpaid monthly school-fee charges change; new fee applies from this month on; dates outside the enrolled period cancel unpaid months; moving dates back brings cancelled months back; paid/part-paid months, earlier months, registration and events never change; a name/ID-only edit touches no charges. Updates are guarded so a payment recorded at the same moment is never overwritten.
- Fee changes are previewed first ("3 unpaid monthly charges from this month on will change from R2,200 to R2,500") and only saved after "Yes, save these changes" (PATCH ?preview=1).
- ID numbers: typing a new one replaces it (blank keeps it); logged as "changed a child's ID number" without the number.
- generateAnnualPlanForChild gained includeRegistration (false for edits, so an edit never adds a Registration charge). No schema change.
- FLAG for Dylan: nothing creates the NEXT year's monthly fees for children already enrolled (fees are only generated when a child is added). Needs a year-rollover before January 2027.

## Security pass, item 1 (lowest-risk) -- backup password out of a response header (2026-09-25)

Ran a security review against SECURITY.md and PROGRESS.md's own open items, prioritized lowest-risk first per
Dylan's request. First fix: the full-backup ZIP's one-time password was returned in a custom response header
(`X-Export-Password`) alongside the binary ZIP body -- flagged open as N5 in Fix session D. A response header is
more likely to be captured by intermediate logging/observability tooling than a JSON body field, and this is the
one place in the app a raw, usable secret (the export password) leaves the server, so it's worth closing even
though nothing indicated it was actually being logged anywhere.

Changed `/api/organizations/[organizationId]/export` to return JSON (`{ password, filename, zipBase64 }`)
instead of a binary body + header; the backup page decodes the base64 client-side into the same downloadable
blob as before. No schema change, no new dependency, no behavior change visible to the user (same button, same
one-time password display, same download).

Note for future sessions: this device shell was NOT network-restricted -- `npm install`, `npx prisma generate`,
`npm run lint`, `npm test` (75/75) and `npm run build` all completed successfully here, unlike every prior
schema-touching session logged above. Worth trying the full local-verification loop again before assuming it'll
hang.

Next up (gradually increasing risk, per Dylan): shared/persistent rate limiting (currently in-memory,
per-instance, and the app runs on Vercel serverless in production -- SECURITY.md's own caveat), then the
larger one -- encrypting ID numbers and uploaded photos/documents at rest (currently masked at the API layer
only, plaintext in Postgres). That last one needs Dylan's sign-off on a migration/backfill approach before any
code is written, per CLAUDE.md.

## First-time guided walkthrough (2026-09-25)

Dylan asked for a step-by-step walkthrough for first-time users, explaining every button/section, with a
dimmed background and a popover, for both modes. Not in docs/PLAN.md, so scoped with Dylan first
(AskUserQuestion, all four "Recommended" options): a hand-built overlay component (no new dependency); each
mode's tour auto-shows once per user then stays available via a "Take a tour" header link; one tour per mode
covering the key sections/primary actions on that mode's home page (not literally every control app-wide);
seen/not-seen persisted on the Membership row (needs a migration).

Schema (shown to Dylan, NOT YET APPLIED -- needs `npx prisma db push`):
```sql
ALTER TABLE "memberships" ADD COLUMN "centreTourSeenAt" TIMESTAMP(3);
ALTER TABLE "memberships" ADD COLUMN "accountingTourSeenAt" TIMESTAMP(3);
```
Additive, nullable, no backfill needed (null = "hasn't seen it yet").

Shipped:
- `TourContext`/`TourOverlay` (src/app/dashboard/): a fixed dimmed backdrop with a spotlight cutout (box-shadow
  technique, no canvas) around the current step's `data-tour="..."` element, a positioned popover (flips
  above/below, clamps to viewport width for phones), Back/Next/Skip, and Escape/Arrow-key support. Mounted once
  in dashboard/layout.tsx so it can spotlight header elements (mode switch, nav, Settings, Support) as well as
  page-body elements (tiles, to-do panel, activity feed).
- Steps content in `src/lib/tourSteps.ts`: 13 steps for Centre Management, 13 for Accounting -- the mode
  switch, every home-page tile, the nav links with no tile of their own (Forms; Payments/Classes/Events on the
  Accounting side), the Settings menu, the to-do panel, recent activity, and Communication/Support.
- A step whose target isn't in the DOM right now is skipped automatically (not found -> try the next one) --
  this is what makes the same step list work across roles without duplicating permission logic: a Teacher
  without VIEW_MONEY simply never sees the Accounting money tiles' steps, same as the tiles themselves.
- `POST /api/organizations/[organizationId]/tour` marks the caller's own membership's tour seen -- no
  permission gate, this is a UI preference not data.
- "Take a tour" link added next to Support in the header (desktop) and the phone menu's "More" group; it
  navigates to `?tour=1` on that mode's home page, which the page's mount effect picks up to force-start the
  tour even after it's been seen, then strips the query param.

Known simplification, flagged rather than solved: on a phone, the desktop nav bar and some utility links live
inside the collapsed ☰ menu, so a few nav/header steps (Forms, Payments, Classes, Events, Settings,
Communication, Support) won't find their target and get silently skipped there -- the tile/mode-switch/to-do/
activity steps (the majority of each tour) still show fine on any screen size. Revisit if Dylan wants full
mobile coverage; would need those nav items rendered (even off-screen) rather than only inside the menu.

Lint, tsc, 75/75 tests and a production build all passed in this session's device shell (unlike every prior
schema-touching session -- npm install/prisma generate weren't network-restricted here, worth trying again
before assuming the device bridge will hang).

NOT YET DONE -- blocks this from being live: `npx prisma db push` for the two new columns (dashboard/layout.tsx
now reads `membership.centreTourSeenAt`/`accountingTourSeenAt` unconditionally, so deploying before the push
would 500 the dashboard the same way every prior Membership schema change would have). Also no live
click-through yet (needs a staff login) -- once pushed, take a fresh look as a new user (or someone whose
tour flags are still null) and confirm both tours open automatically, "Take a tour" replays them, and Skip/Done
persist correctly.

## Events: free vs. paid, and Centre can now create them (2026-09-25)

Dylan asked for a calendar date picker (the existing native date input already renders one) and a "is this
paid" tick box on Events, in both modes -- unticked, it never touches Accounting; ticked, an amount is required
and it charges children same as before. Previously every Event was implicitly paid (amountCents/paymentTypeId
were required columns) and Centre's Events page was read-only, redirecting all creation to Accounting.

Schema (shown to Dylan, NOT YET APPLIED -- needs `npx prisma db push`):
```sql
ALTER TABLE "events" ALTER COLUMN "paymentTypeId" DROP NOT NULL;
ALTER TABLE "events" ALTER COLUMN "amountCents" DROP NOT NULL;
```
Both columns already exist; this only relaxes NOT NULL. No data loss -- every existing event keeps its
paymentTypeId/amountCents exactly as-is (they just become "always non-null for this row" instead of
"required by the schema").

Shipped:
- `createEventWithCharges` (src/lib/billing/events.ts) only creates a PaymentType and FinancialPlanEntry rows
  when `amountCents` is non-null. A free event is just an Event row + its EventCategory links -- no billing
  footprint anywhere.
- `eventSchema` gained `isPaid: boolean`; `amountCents` is required only when `isPaid` is true (zod `.refine`).
- `POST .../events` now also requires VIEW_MONEY when `isPaid` is true, on top of the existing MANAGE_EVENTS --
  entering an amount is money, whichever mode the request came from. Enforced server-side, not just hidden in
  the form.
- New shared `EventForm` (src/app/dashboard/EventForm.tsx), used by both Accounting and Centre's Events pages:
  name, date, classes, and (only rendered for someone with VIEW_MONEY) a "this event has a fee" tick box that
  reveals the amount field. One form, one place the create logic lives, instead of duplicating it per mode.
- Centre Management > Events (previously read-only, gated behind VIEW_MONEY + VIEW_ACCOUNTING just to see the
  page) now shows the create form to anyone with MANAGE_EVENTS, independent of VIEW_MONEY -- a Receptionist or
  Teacher who somehow has MANAGE_EVENTS (not a default for either role today) can create free events without
  ever seeing money; only VIEW_MONEY unlocks the fee tick box. The per-child charge breakdown for a paid event
  still lives only in Accounting -- Centre's list links through to it (as before) only when the event is paid
  and the viewer has VIEW_MONEY + VIEW_ACCOUNTING; a free event has nothing to break down.
- Accounting's Events list/detail pages show a "Free event" badge and skip the collected/outstanding columns
  and the per-child charge table for a free event, instead of a broken/empty money view.
- `events/upcoming` (Centre's money-free list) now always includes `isPaid` (not a money figure, just whether
  one exists) alongside the existing VIEW_MONEY-gated `amountCents`.
- Audit label for `event.created` now says "(free)" instead of the misleading "(charged 0 children)" for a
  free event.

Lint, tsc, 75/75 tests and a production build all passed. NOT YET DONE -- blocks this from being live: the
`ALTER COLUMN` migration above, and a live click-through creating one free and one paid event from each mode.

## 27 Sept 2026 -- Platform: default owner landing + manual plan overrides

No schema change, no migration. Picked up from the 25 Sept handoff (merged, migration applied
that day) as a fresh feature request.

Shipped:
- Login sends a signed-in platform admin (`isPlatformAdmin` / `PLATFORM_ADMIN_EMAILS`, see
  `src/lib/platformAdmin.ts`) straight to `/platform` instead of `/dashboard`, via a new
  `GET /api/auth/landing` the login form calls whenever it wasn't given an explicit
  `callbackUrl` (an invite link or "please sign in again" bounce still always wins). Fixes the
  owner previously having to register/enter a school just to see business stats.
- New `subscriptionStatus` value `"lifetime"`: a manual, platform-admin-only grant, entirely
  outside the Paystack lifecycle -- no webhook handler ever writes it, so it only changes via
  the new override endpoint below (or later, for real, if that org is ever actually charged
  through Paystack). `hasActiveAccess`, `planForOrg`, and `isPaying` all recognize it; it counts
  toward "paying subscribers" but is deliberately excluded from MRR/ARR since it's not
  recurring revenue.
- `/platform/organizations` gets a per-school "Manual override" control (Lifetime / Active /
  Trialing / Past due / Canceled), backed by new `PATCH /api/platform/organizations/[organizationId]`
  (Zod-validated against that fixed vocabulary, audit-logged as `platform.subscriptionOverride`).
  Setting Lifetime or Canceled clears `trialEndsAt`/`currentPeriodEnd` so the table doesn't show
  a stale renewal date.
- `/platform` overview dashboard gets a "Lifetime members" stat card.

Lint and `tsc --noEmit` both passed. `npm test` / `npx vitest` crashed with a native "Bus error"
in this session's sandboxed device shell (same for a would-be `npm run build`) -- looks like an
environment issue with this particular bridge, not the change itself; verified the changed pure
functions (`hasActiveAccess`, `planForOrg`, `isPaying`) manually instead. Worth re-running the
full local verification loop from a normal terminal before/after deploy if that's easy to do.

NOT YET DONE: committed to `main` locally on Dylan's machine but not yet pushed (this session's
device shell has no GitHub credentials) -- Dylan still needs to `git push origin main`. After
that, a live click-through: log in as the platform admin and confirm the `/platform` landing,
and grant one test org "Lifetime" from Schools and confirm it shows correctly and isn't counted
in MRR/ARR.

## 28 Sept 2026 — Email fix, Settings in both modes, delete school (30-day trash)

- **Email outage found and fixed (config, not code).** Every outgoing email (verification, password reset, reminders, parent form links) had been failing since the Zoho password changed on 24 Sept; Vercel still had the old one (`535 Authentication Failed`). Dylan updated `SMTP_PASS` and redeployed; confirmed sending again. `sendMail()` now returns `{sent, error}` instead of throwing, and verification sends are recorded in AuditLog (`email.verificationSent` / `email.verificationSendFailed`) so failures are visible without Vercel log access.
- **Settings in both modes.** Centre Management now has the same Settings menu (`/dashboard/centre/settings/*` re-exports the accounting pages). The Activity log shows the current mode's activity.
- **Delete school.** Admin-only, Settings → General → Delete school (type the name + password). Sets `Organization.deletedAt`; everyone is locked out (`requireMembership` + dashboard gate), an admin can restore from the dashboard for 30 days, then the daily Vercel cron `/api/cron/purge-deleted-schools` (needs `CRON_SECRET`) removes it and any logins left with no school (never platform admins). Blocked while a paid Paystack subscription is active. Deleted schools are excluded from platform stats and flagged in the schools list.
- **Data cleanup (Dylan-approved, run by Dylan).** Permanently deleted 8 test schools and 6 test-only logins; only DEES DUCKLING CENTRE (lifetime) remains. Its admin seat moved from the lost dylanmaps@gmail.com login to dylanmaps3@gmail.com.
- **Migration:** `organizations.deletedAt TIMESTAMP(3)`, `organizations.deletedByUserId TEXT` (additive, nullable).

## 28 Sept 2026 (later) — Billing: keep access after cancel, read-only when lapsed, payment history + receipts

- **Cancelling no longer cuts access.** `hasActiveAccess` now honours `currentPeriodEnd` for cancelled subscriptions: full access until the last paid day (it previously locked the school out the moment they cancelled, despite the comment saying otherwise).
- **Renewals move the paid-until date.** `charge.success` now extends `currentPeriodEnd` by the plan interval (it only ever got set once, on `subscription.create`), and clears `past_due`. `subscription.not_renew` is treated like `subscription.disable`.
- **Lapsed = read-only, not locked out** (Dylan's call; applies to ended trials too). `requireMembership` allows GET/HEAD and refuses writes with a 402 when there's no active access. The HTTP method reaches it via the `x-crechely-request-method` header that middleware sets on every request (overwriting any client value; missing header = treated as a write). Read-only POSTs opt out with `allowWhenReadOnly`: backup export, reveal ID number, tour-seen. Banner explains read-only; the Accounting home no longer hides its dashboard.
- **Payment history + receipts.** New `SubscriptionPayment` table (one row per Paystack `charge.success`, idempotent on reference, running `receiptNumber` printed as CRE-000001). Settings → Billing lists them; each has a PDF receipt (`/billing/payments/[id]/receipt`). Seller details live in `src/lib/billing/seller.ts`; setting `vatNumber` switches receipts to a Tax Invoice with the 15% VAT split. Payments made before this deploy aren't in the history.
- **Migration:** new table `subscription_payments` (additive).

## 28 Sept 2026 (afternoon) — Child import, two parents, allergies + emergency contact

- **Import reads schools' own layouts.** Headings are compared in a compact form ("Child's Name" = "childs name"; "ID No."; "Parent 1/2 …"), separators , ; and tab are detected, Excel's lost leading zeros are restored (12-digit IDs, 9-digit phones). Parent 1 and 2 become guardians (with occupation); parent 1 is the billing contact. Template is now an .xlsx (`public/templates/`).
- **Add child:** parent/guardian 1 required, parent/guardian 2 optional, occupation on both.
- **Allergies + emergency contact** (optional) on Child: add form, Edit details, profile card (allergies highlighted), Excel import/template, and prefilled on the Medical & allergy and Emergency contact printable forms. Rule (lib/emergencyContact.ts, same in UI, API and import): name + phone required once any field is filled; must not be a parent/guardian by name or phone.
- **Migration:** children.allergies, emergencyContactName, emergencyContactRelationship, emergencyContactPhone (all nullable, additive).
- Not yet: the parents' online application form doesn't ask for allergies / emergency contact.

## 28 Sept 2026 — Allergies & emergency contact on parent forms
- Both public parent forms (/apply/[token] update link, /apply/school/[token] new family) now ask for allergies and an optional emergency contact (name, relationship, phone).
- Same rule as the app and the import: the emergency contact must be someone other than the parents/guardians (name and phone checked), enforced in the browser, on submit, and again on approval.
- Staff see Allergies and Emergency contact on the pending-review page; approval saves them onto the child (existing child: only filled-in values overwrite).
- No database migration needed (Child columns already added in 0e6c941).

## 28 Sept 2026 — Up to 3 phone numbers per parent
- Guardian gets `extraPhones String[] @default([])` (max 2 extra; `phone` stays the main number used for fees/reminders).
- "+ Add another phone number" on Add child (both parents), the child profile's guardian edit, and both parent online forms. Shown on the profile, pending review, and printed forms.
- Import reads "Parent 1 Phone 2 / Phone 3" (and "Alternative Number" etc.).
- Emergency contact may not match any of a parent's numbers.
- Migration: `npx prisma db push` (additive column with a default).

## 29 Sept 2026 — Send all reminders + automatic reminders
- Removed the two-admin approval for "Send all" (send-request/approve routes and src/lib/reminderSend.ts deleted; ReminderSendRequest tables left unused).
- "Send all reminders" on Accounting → Reminders emails every parent who owes, immediately, after a confirm showing count, From and Reply-To. 15-minute double-send guard.
- Emails go through Resend (RESEND_API_KEY) from "<School> <school-slug@mail.crechely.co.za>", Reply-To = school contact email (else first admin's email). Falls back to SMTP without the key.
- Automatic reminders: school ticks days of the month (1–28); new daily cron /api/cron/auto-reminders at 05:00 UTC (07:00 SAST) sends for schools with active access, skips parents reminded in the last 2 days, never runs twice a day (lastAutoReminderOn).
- Migration: Organization.autoRemindersEnabled, autoReminderDays, lastBulkReminderAt, lastAutoReminderOn (npx prisma db push).
- Statements attached: Organization.attachStatementToReminders (default on). Each reminder email carries that family's PDF statement for the current year; with attachments, Resend sends one at a time (~2/s) instead of batch. Toggle on the Reminders page. Migration: npx prisma db push.
- Select who to remind: tick children on the Reminders list, then 'Email N selected' (send-all route takes optional childIds; the 15-minute guard only applies to everyone-sends). No migration.
- Reminders: per-child 'Send email' (through Crechely); the old mailto button renamed 'Open in my email app' and made secondary.

## 2 Oct 2026 — Files section (Accounting + Centre) and installable app

- **Files** (new tab in both modes, `/dashboard/{accounting,centre}/files`): folders > month > class > child. Accounting shows Statements. Centre shows Statements plus Filled enrolment forms, Filled re-registration forms, Academic / Incident / Disciplinary reports and Attendance registers. One read endpoint `GET /api/organizations/[id]/files` walks the tree a level at a time; pure rules (folders, permissions, month maths in the school's timezone) are in `src/lib/files.ts`.
- **No migration.** Folders are views over existing data. Statements are not stored (they're generated on demand), so the Statements folder is built from `statement.generated` audit entries (a child appears as "generated" for the month it was last generated in, including siblings on a joint statement); every child in the class is listed so "No statement generated" is visible. Opening one makes a fresh statement from today's figures. Reminder-email attachments don't write that audit entry, so they don't count as "generated". Attendance registers are generated as a monthly landscape PDF per class (`/attendance/register/pdf`).
- **Permissions:** each folder needs the permission of the page its documents come from (Statements: VIEW_MONEY; forms: MANAGE_CHILDREN; reports: MANAGE_REPORTS; attendance: MANAGE_ATTENDANCE). A Teacher only sees their own class. Form rows are listed without their PDF column.
- **Installable app (Phase 1):** `src/app/manifest.ts` (start `/dashboard`, standalone, scope `/`), `public/sw.js` (only shows `public/offline.html` when a page can't load; caches nothing else), offline page, `themeColor`, iPhone home-screen tag, maskable icon `public/brand/icon-maskable-512.png`. `/manifest.webmanifest`, `/sw.js`, `/offline.html` and `/.well-known` are in `PUBLIC_PATHS` (tested by name in `pwa.test.ts` / `assetlinks.test.ts`).
- **Android APK (Phase 2):** steps and the signing-key warning are in `docs/ANDROID_APP.md`; `scripts/set-assetlinks.mjs` writes `public/.well-known/assetlinks.json` once the app is signed. The APK itself can't be built in Claude's workspace (the Android SDK host is blocked), so it's built with pwabuilder.com on Dylan's side.

## Medicine register (5 Oct 2026)
- New tables `medicine_records` and `medicine_doses` (additive; apply with `npx prisma db push`).
- Page /dashboard/centre/medicine: "Medicine brought in" is a two-step full-screen form (staff details with the three arrival checks, then the parent reads the consent wording and signs with a finger). A parent who isn't there can sign later ("Parent signs now").
- Doses are recorded per form (given, refused, vomited, not given, with an optional second staff member) and only once the parent has signed, inside the course dates, in date and before the medicine is handed back.
- Home: "Medicine today" tile, "Medicine brought in" button for teachers, to-do "Get a parent's signature for N medicines". PDF per form includes the signature and dose log.
- Consent wording lives in src/lib/medicine.ts (CONSENT_VERSION); change the words, bump the version.
- Not built: emailing the parent a link to sign remotely (needs a public page; see middleware-public-paths-trap).

## Lesson themes, teaching guides and import (5 Oct 2026)
- New table `lesson_themes`; `lesson_plans` gets `guide` and `themeId` (additive; `npx prisma db push`).
- A theme ("Numbers and shapes", 5 to 9 Oct) covers a date range for all classes or chosen ones (`categoryIds` empty = all). Each class still has one LessonPlan row per day: the day's topic for that age group, an optional admin-only teaching guide, and notes.
- Admin: New theme / Edit / Remove (keep or delete its days), Edit this week now has a teaching guide box, "Themes coming up" list, Import (xlsx/csv, preview then import; a class-day that already has a plan is replaced). Template download is a CSV.
- Teacher: theme banner, today's topic with the guide open, home card shows theme + guide. Teachers still propose topics for empty days; they never see or write the guide field in edit mode.
- Import columns: Theme, Start date, End date, Class (name, "a; b", or All), Date (date or weekday), Topic for the day, Teaching guide. Parser in src/lib/lessonImport.ts (tested).

## 8 Oct 2026 -- Photos and file storage (Cloudflare R2)

Why: teachers need to photograph activities and injuries, and the existing
child documents sit in Postgres as base64 text (hence the 2 MB cap and the
database growth). Decision (Dylan, 8 Oct): object storage, Cloudflare R2
($0.015/GB-month, free egress, 10 GB free; Oracle's free 200 GB is block
storage on a VM we would have to run and back up ourselves, so no).

How it works: the tablet shrinks the photo, asks `POST /api/organizations/
:id/uploads` for a signed link (5 minutes), PUTs straight to the bucket, then
confirms with `PUT .../uploads/:fileId`, which checks the object really
arrived. Viewing goes through `GET .../files/:fileId`, which checks the
caller and redirects to a signed link that expires. The bucket is private:
no public URLs, because these are children's photos (POPIA). Deleting a
photo deletes the object too.

Scope: classwork entries and incident reports. Child documents/IDs still use
child_documents and will move later.

Needs in Vercel: R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY,
R2_BUCKET. Without them the upload endpoint returns 503 and the rest of the
site is unaffected. The bucket needs a CORS rule allowing PUT from
https://www.crechely.co.za.

Schema change, NOT yet applied (needs Dylan's OK, then `npx prisma db push`):

```sql
CREATE TABLE "stored_files" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "key" TEXT NOT NULL,
  "kind" TEXT NOT NULL,
  "contentType" TEXT NOT NULL,
  "sizeBytes" INTEGER NOT NULL DEFAULT 0,
  "caption" TEXT,
  "status" TEXT NOT NULL DEFAULT 'PENDING',
  "classworkEntryId" TEXT,
  "childReportId" TEXT,
  "uploadedByUserId" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "stored_files_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "stored_files_key_key" ON "stored_files"("key");
CREATE INDEX "stored_files_organizationId_status_idx" ON "stored_files"("organizationId", "status");
CREATE INDEX "stored_files_classworkEntryId_idx" ON "stored_files"("classworkEntryId");
CREATE INDEX "stored_files_childReportId_idx" ON "stored_files"("childReportId");

ALTER TABLE "stored_files" ADD CONSTRAINT "stored_files_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "stored_files" ADD CONSTRAINT "stored_files_classworkEntryId_fkey"
  FOREIGN KEY ("classworkEntryId") REFERENCES "classwork_entries"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "stored_files" ADD CONSTRAINT "stored_files_childReportId_fkey"
  FOREIGN KEY ("childReportId") REFERENCES "child_reports"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "stored_files" ADD CONSTRAINT "stored_files_uploadedByUserId_fkey"
  FOREIGN KEY ("uploadedByUserId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
```

## 7 Oct 2026 -- Android app = the real website in a native shell

Why: the installed "shortcut" app can't notify when closed or ring loud alarms. A first fully native (Compose) version looked different from the website and Dylan rejected it ("ugly"). Decision (Dylan): the real website inside a native shell. The look always matches the web app; the native layer only adds closed-app push notifications, loud alarms, file sharing, uploads/downloads and an offline page.

Server: no separate app sign-in any more (the website login cookie is used). `PUT/DELETE /api/mobile/device` (cookie session) stores the tablet's Firebase token in `PushDevice` (token belongs to whoever signed in last on that device). FCM sender `src/lib/fcm.ts` (env `FIREBASE_SERVICE_ACCOUNT`). Weekday 08:30 cron `/api/cron/todo-alerts` pushes a loud alarm to teachers whose register isn't taken. Quick add child is on the website.

Website: `src/lib/appBridge.ts` (`window.CrechelyApp`, only exists inside the app), in-app-only page `/dashboard/alarms` (add/delete/test alarms, linked in the menu only inside the app), `sharePdf.ts` uses the app's share sheet inside the app.

App: `android/` (see android/README.md): WebView + AlarmService/AlarmScheduler/PushService/AlarmActivity.

Schema change, NOT yet applied (needs Dylan's OK, then `npx prisma db push`). Adds one table, touches no existing data:

```sql
CREATE TABLE "PushDevice" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "fcmToken" TEXT NOT NULL,
  "deviceName" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PushDevice_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "PushDevice_fcmToken_key" ON "PushDevice"("fcmToken");
CREATE INDEX "PushDevice_userId_idx" ON "PushDevice"("userId");
ALTER TABLE "PushDevice" ADD CONSTRAINT "PushDevice_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
```

Until the table exists, only the push registration and the 08:30 cron error (harmlessly); the website itself is unaffected.

## Landing page: mobile WhatsApp bar + statement preview (7 Oct 2026)

From comparing a Kimi-made landing page against the live one; only the two ideas worth keeping were taken.

- `src/components/MobileCtaBar.tsx`: bar pinned to the bottom on phones only (WhatsApp us + Start my free trial). WhatsApp is the outlined button with a green icon, since white on WhatsApp green misses WCAG AA. The page gets matching bottom padding on phones so the footer isn't covered. Hidden from `sm` up.
- `src/components/StatementPreview.tsx`: the fee statement redrawn as HTML, line for line with `statementPdf.ts` (header, "Statement of account", Charge/Due/Paid/Paid on/Status, totals, PDF money format). Same sample family as the reminder demo (Lerato Mokoena, R1,050 outstanding). Sits under the reminder demo in the money section, captioned as sample data.
- Note for later: globals.css has an unlayered `* { border-color: var(--border) }`, so Tailwind border-colour utilities (e.g. `border-stone-800`) have no effect anywhere. The statement uses inline border colours for that reason.

## Incidents today tile (15 Oct 2026)

- Centre Management home: new "Incidents today" tile (teachers: own class; office: every class) with today's incident count, and "N parents not yet notified" in red when any report still has `parentNotified` false.
- `GET /reports` takes an optional `date=YYYY-MM-DD` (school day, via `schoolDateRange`, same matching as the daily summary).
- Reports page reads `?type=` and `?date=` so the tile opens on today's incidents, with a "Show all" link back to the full list. Switching tab clears the day filter.
- No schema change.

## Attendance: monthly register on the Attendance page (15 Oct 2026)

- Attendance page (office staff only) gets "Today's register | Monthly register" tabs (`?view=month`). Monthly: pick class + month (this month and the 11 before), see every child against every weekday (P / A, blank = not taken) with P/A totals, then Download PDF / Open to print / Share (Android app + Web Share, same as Files).
- The PDF is the existing one (`attendance/register/pdf`, also in Files > Attendance registers). Its child/marks query moved into `src/lib/attendanceMonth.ts` (`loadMonthlyRegister`) and is shared with the new JSON route `GET attendance/register/month`, so the screen and the PDF always match.
- Teachers: unchanged (neither route is on the teacher allowlist; the month route also refuses TEACHER).
- Known limit, same as before: children are listed by their current class.

## Classwork: photos first, then the description (15 Oct 2026)

Teachers could save a description and skip the photos. Now the photos come first and the server refuses an entry without them.

- Photos are uploaded "staged": `POST /uploads` with `kind: CLASSWORK` and no `classworkEntryId` creates a `StoredFile` with `classworkEntryId` null, owned by the teacher. Only a teacher with an assigned class can stage; `childId` must be a current child in their class; group max 5 (`MAX_GROUP_PHOTOS`); a second photo for the same child is rejected; group and individual photos can't be mixed. Confirm (`PUT /uploads/[fileId]`) works the same as for attached photos. Adding photos to an already-saved entry is unchanged.
- A teacher may delete their own staged photo (`DELETE /uploads/[fileId]`); deleting an attached photo stays admin-only. Only the uploader can view a staged photo.
- `GET /classwork` also returns `staged` (this user's active staged photos taken today, school date in the school's time zone), `presentChildren` (marked PRESENT in today's register, current children of the class) and `registerTaken`.
- `POST /classwork` takes `photoIds`. Checked in order: each is this teacher's own active staged classwork photo; group needs at least one (child-less) photo; individual needs the register taken, someone present, and exactly one photo of every child marked present (the error names who is missing by first name); then the description. The entry is created and the photos attached in one transaction. The rules live in `checkClassworkPhotos` (`src/lib/classwork.ts`, unit-tested), which the form uses too.
- Staged photos only count if taken today (`schoolDayStart`): the staging checks, `GET` and `POST /classwork` all use it, and staging first clears the teacher's own older leftovers. A second photo for a child is rejected; a failed upload is taken back out by the form so a retry works. Individual photos can come from the camera or the gallery.
- Cleanup: the existing daily `purge-deleted-schools` cron (01:00) now also deletes staged classwork photos older than 24 hours (active or still pending) from the bucket and database (`purgeStagedClassworkPhotos`; the row is kept if the bucket delete fails, so the next run retries it). Report photos and photos on a saved entry are never touched.
- Classwork page (teacher): a 3-step form (`NewClassworkForm.tsx`). Step 1 group/individual (locked once a photo is staged, with a confirmed "Start over"), step 2 photos (group: camera or gallery with thumbnails; individual: each child present today with "Add photo" and "5 of 8 children", or a link to the register if it isn't taken), step 3 description, disabled with "Add the photos first" until step 2 is complete. The upload code in `ClassworkPhotos.tsx` is now `uploadClassworkPhoto`, used with or without an entry id. Admin view and the saved-entries list are unchanged.
- No schema change.

## Tasks by day (15 Oct 2026)

Centre Management > Tasks is organised by day instead of one long list. **Needs Dylan's approval before merge: the Vercel build runs `prisma db push`, so merging puts the schema change live.**

- Page opens on today. Top bar: previous/next day, label (Today / Tomorrow / Yesterday / "Thu 16 Oct"), a Today button when away from today, a date input to jump, and (office only) a class dropdown. URL keeps the view: `?date=YYYY-MM-DD&class=<categoryId>` (today is left out of the URL).
- Tabs "To do (n)" and "Done (n)". To do shows Overdue (red, with its due date), the day's tasks, then No date. A task's day is its due date; the assign form's Due date now defaults to today (still editable or clearable).
- "All classes" assignments share a `batchId`. With "All classes" selected the office sees one row ("Sent to all classes", "4 of 6 classes done"), tap to list each class (Not opened yet / Opened / Done / Overdue) with a per-class Take back. A batch sits in To do while any copy is open and is in Done for a day only when every copy is done and the last one was ticked off that day. With a class selected, and for teachers, every copy is its own row. Old tasks have no batchId and stay ungrouped.
- `GET /tasks?date=&categoryId=` returns `todo`, `overdue` and `noDate` (the last two only for today), `done` (every task ticked off on that school day, whatever its due date, so finishing an overdue or early task shows under the day it was done) and `batchSiblings` (all copies of any batch shown, for progress counts). The old 7-day "done" window is gone. Lists are capped (1,000 tasks; 5,000 batch copies); the response has `truncated: true` and the page shows a "Showing the first 1,000 tasks" note if one is hit. `?unseen=1` gives the teacher pop-up the open, unopened tasks of any day, so a task due next week still pops up (its "Open tasks" link jumps to that date).
- The teacher to-do "N tasks assigned to your class" now counts only tasks due today or earlier, or with no date, to match what the Tasks page shows on opening.
- Pure logic (day buckets, school-date matching, batch grouping, progress, day labels) is in `src/lib/teacherTasks.ts` with tests.

Schema change, NOT yet applied (needs Dylan's OK, then `npx prisma db push`). Adds one nullable column and an index, touches no existing data:

```sql
ALTER TABLE "teacher_tasks" ADD COLUMN "batchId" TEXT;
CREATE INDEX "teacher_tasks_batchId_idx" ON "teacher_tasks"("batchId");
```

## Platform: school contact details for the owner (19 Oct 2026)

Dylan asked to see the email addresses of schools that sign up so he can contact and help them. No schema change.

- `/platform/organizations` (owner/platform-admin only, same `requirePlatformAdmin` gate) has a new Contact column: the person who signed up (the school's first ADMIN, name + clickable email, marked "not verified" if they never confirmed it), plus the school's own Settings contact name/email/phone if filled in. Phone has a call link and a WhatsApp link (South African 0xx numbers converted to 27xx).
- Search now matches signup name/email and contact name/email as well as school and country.
- "Copy emails (n)" copies every distinct email in the current filtered list, comma-separated, for pasting into Gmail's To/BCC. "Download CSV" exports the filtered list (school, who signed up, emails, phone, status, signup date, children count); cells starting with = + - @ are neutralised so Excel doesn't treat them as formulas.
- `GET /api/platform/organizations` adds `signupName`, `signupEmail`, `signupEmailVerified`, `contactName`, `contactEmail`, `contactPhone`. Account-holder contact data only; still no children/parent rows.

## Attendance: past registers, 2-school-day edit window (3 Nov 2026)

Dylan: admins and teachers can look at past registers as documents, but can only edit the last 2 days. No schema change.

- One rule for everyone (admins, teachers, managers, receptionists): a register can be saved for today and the 2 school days before it. Weekends are skipped, so on a Monday that's Monday, Friday and Thursday; on a weekend it's the last two school days. Older and future days are refused by `POST /attendance/register` (403, "This register is locked..."). This replaces the 4 Oct rule "teachers today only, admins any day". Logic and tests: `src/lib/attendanceEditWindow.ts`.
- Daily register now has a day picker (‹ previous school day, date input capped at today, › next, Today). `?date=YYYY-MM-DD` keeps the day in the URL. `GET /attendance/register` also returns `today`, `editable` and `taken`.
- Locked days are read-only: no Save, rows aren't tappable, children with no mark show "Not marked" instead of defaulting to Present, and a note links to the monthly view/PDF. An editable past day that was never taken starts everyone on Present with a note saying so.
- Teachers now get the Monthly register tab and PDF download for their own class: `GET /attendance/register/month` and `/attendance/register/pdf` added to the teacher allowlist; the month route forces a teacher's assigned class (ignores `categoryId`) and returns `categoryId` so the page can build the PDF link. Jumping from an old day to the month view opens that day's month (`?view=month&month=YYYY-MM`).

## SA ID numbers fill in the rest; parents' details in Edit details (30 Nov 2026)

Dylan: "when I enter the ID number it should already know boy or girl and the birth date, and that a parent is the mother or the father." And: children were added with names only, and when filling in the paper forms afterwards there was nowhere in Edit details for the parents' name, contact details, ID number, occupation and address. Not in PLAN.md; asked for directly. No schema change.

- `src/lib/saId.ts` (with tests, made-up numbers only) reads a South African ID number: 13 digits, Luhn check digit, citizenship digit 0/1/2, real date. Gives date of birth (latest century not in the future) and sex (sequence 0000-4999 female, 5000-9999 male). Anything else (birth certificate, passport) is left alone; ID fields stay free text. A 13-digit number that fails the checks gets a "please check the digits" hint, but saving still works.
- Rule: it only fills in blanks and suggests. It never overwrites a date of birth, gender or a specific relationship ("Grandmother", "Legal guardian"). A generic relationship ("Parent", "Guardian", "Parent/guardian", blank) becomes Mother/Father. When the ID and the profile disagree, it shows a "please check" message.
- Where: Add child form (fills date of birth, gender and Mother/Father as you type); Edit details (live hint under each ID field; on save the server fills blanks and returns `idNotes`, shown on the profile); child create, guardian create/update and child PATCH APIs do the same server-side. Audit log `child.idNumber.changed` records which fields were filled (`filledFromId`), never the numbers.
- Records already on file: `GET /children/[id]` returns `idHints` (date of birth/sex from the stored IDs, never the numbers; not sent to teachers). The profile shows "From the child's ID number: Born … · female" with a "Fill in date of birth and gender" button, and "Mark as the mother/father" on a guardian whose relationship is still generic. The child-level "Parent's ID number" counts for the fees & reminders guardian, or for the only guardian.
- Edit details on the Centre profile now has a section per parent/guardian (name, surname, relationship, phone, email, ID number, occupation/where they work, address) and an "Add another parent/guardian" button (up to 2 in this form). It saves through the existing guardian routes, so editing the fees & reminders parent also updates the billing contact. If a child had no guardian at all, the first one added here becomes the fees & reminders contact. The old single "Parent's ID number" field is hidden there (still used on the Accounting page).

## Document scanning step 0: OCR test page (30 Nov 2026)

Dylan signed off OCR (moved out of Parked into "Document scanning" in PLAN.md) with a test page first, to check accuracy on the photocopies schools actually have. No schema change.

- `/platform/ocr-test` ("Scan test" in the platform nav; platform admins only via the platform layout). Pick a photo, choose the model, tap "Read this document". It shows what would be filled in (smart ID barcode fields, SA ID numbers with date of birth/sex, labelled fields: surname, first names, date of birth, sex, place of birth), every line read with its confidence, and the time taken.
- Runs entirely in the browser: the photo is never uploaded, saved or logged. Downloads: the PaddleOCR model from Hugging Face on first use (`ppu-paddle-ocr` 6.7.1, models PP-OCRv5 English mobile or PP-OCRv6 small) and the onnxruntime-web 1.23.2 runtime from jsDelivr. Barcodes (PDF417 / Code 39) read with `@zxing/library` 0.21.3. All loaded only when the button is pressed, not on other pages.
- Field matching is rules only, in `src/lib/ocr/documentFields.ts` (tests use made-up data): the smart ID barcode's `|`-separated fields; 13-digit SA IDs (spaces allowed, letters like O/l/S fixed only if the check digit then passes); printed English/Afrikaans labels, taking the rest of the line or the next line.
- Not tested end-to-end before shipping: the build sandbox couldn't download the model (Hugging Face blocked) and the page needs a platform login. Dylan's run is the first real one. Next: if it works on copies, self-host the model files instead of loading them from Hugging Face before using it on school pages.

## Scanner served from Crechely, kept on the phone (30 Nov 2026)

Dylan tested the scan page on a birth certificate ("perfect, gives all the information") and asked for it to stay on Crechely, without re-downloading each time and without users knowing about Hugging Face. No schema change.

- `scripts/fetch-ocr-assets.mjs` runs on `npm install` (postinstall, so on every Vercel build): copies the onnxruntime-web runtime from node_modules and downloads the PP-OCRv5 English mobile model (the one Dylan tested) into `public/ocr/v1/` (git-ignored). Pinned to Hugging Face revision `3cbb2688…` with SHA-256 fingerprints (det.ort 4.9 MB, rec.ort 8.0 MB, dict.txt); a mismatch fails the Vercel build. A failed download doesn't block the deploy; the page then says the scanner isn't available.
- Served by Crechely with `Cache-Control: public, max-age=31536000, immutable` (`/ocr/:path*` in next.config.ts); `/ocr` added to PUBLIC_PATHS (program files, nothing personal). Bump `v1` in both the script and `src/lib/ocr/assets.ts` if a file changes.
- `src/lib/ocr/assets.ts`: the model files are also saved in the browser's Cache Storage (`crechely-scanner-v1`), so a phone downloads them once. Runtime is plain WebAssembly only (one 12 MB .wasm; no WebGPU file to host). The page starts loading the scanner when it opens. The model chooser is gone. `public/sw.js` no longer deletes the scanner's cache on update.

## Crop profile photos to the face (30 Nov 2026)

Dylan: photos are saved as taken, with too much background; he wants to zoom/crop so the small round photos show the child's face. No schema change.

- `src/components/PhotoCropper.tsx`: square frame with a circle guide; drag to move, pinch / mouse wheel / slider to zoom (1-5x), "Use photo" saves a 600x600 JPEG (about 10-100 KB). All in the browser.
- `ImageUploadField` gets `crop` (on by default for `round` photos): picking a photo opens the cropper first, and a "Crop" button re-crops the photo already on file (so existing uncropped photos can be fixed). Applies to the child's photo on the Centre profile and the child/guardian photos on the parent online form. Logos/letterheads are unchanged. Photo consent rules unchanged (same save path).
- Checked in a headless browser on a phone-sized screen (pick, zoom, drag, save, re-crop, cancel).

## Document scanning steps 1-2: "Scan document" button (30 Nov 2026)

Dylan, after testing a birth certificate on the scan test page: build the button on the child profile and on the parent link. No schema change.

- `src/components/DocumentScanner.tsx`: button -> photo (camera or gallery) -> read on the device -> review dialog listing each person found (Child / Mother / Father) with editable first names, surname and ID number (live "Born … · female" check) and a tick to use each -> "Fill in the form". Nothing is saved by the scanner and the photo isn't kept; the form is still checked and saved as usual. Clear messages when nothing could be read.
- `parseScannedDocument` in `src/lib/ocr/documentFields.ts` (tests with made-up data): lines after a "Mother/Moeder" or "Father/Vader" heading belong to that parent, the rest to the child (or the ID's owner); "Mother's surname"-style labels work; ID numbers not placed by section are placed by age and sex (under 16 = child, adult woman = mother, adult man = father); a smart ID barcode wins when found. Nothing is guessed.
- Child profile: "Scan document" next to "Edit details" (opens Edit details filled in) and inside the Edit details form. Fills the child's name and ID number (date of birth/gender then fill from the ID on save, only if blank) and each parent's name and ID number, into the guardian with the same relationship, else one still marked generically ("Parent"), else a new row.
- Parent online form (`/apply/...`): a "Save time: take a photo of the birth certificate" box at the top fills the child's name (new families), ID number, date of birth and gender, and the parents' names, ID numbers and Mother/Father. Staff still review submissions.
- Photo reading code moved to `src/lib/ocr/readDocument.ts` (shared with the test page, which now also shows "What Scan document would fill in").
- Not tested end-to-end in the build sandbox (model download blocked there); the button, dialog and error path were checked in a browser, the matching rules by tests. Real layouts may need rule tweaks: the test page shows what each document produces.
- Not done: keeping the scanned photo as the child's document (the existing document upload still does that separately).

## Scanned photos are kept as the child's documents (30 Nov 2026)

Dylan: "The whole point of scanning is to do both": keep every photo as an online backup of the documents (children may come back years later, e.g. for aftercare) AND fill in the form. No schema change; uses the existing ChildDocument storage (each upload is a new row, nothing is replaced).

- `DocumentScanner` now hands back the photo too (JPEG, up to 2400px, under 2.5 MB; `documentPhotoDataUrl` in `src/lib/ocr/readDocument.ts`) with a "Keep this photo as" choice: any document type (guessed: a child on it = birth certificate, one adult = that parent's ID, with "whose ID" mother/father/other) or "Don't keep the photo". If no text could be read, the photo can still be kept ("Keep the photo").
- Child profile (Edit details): scanned photos are listed as "Photos to keep (saved with your changes)", each removable, and uploaded on Save after the guardians are saved, so a parent's ID is linked to the right guardian (the one the scan filled, else the one marked Mother/Father, else the only one). Saved ones leave the list, so a retry doesn't duplicate. The profile's Documents list reloads after saving.
- Parent online form: the photo is uploaded straight away (as the form's other uploads are) and fills the matching document slot, linked to the right parent by position; a photo already in that slot is kept too, not replaced. Submissions now send every upload on the form (`documentIds` from all uploads, max 20), not just the listed slots.

## Fix: scanner failed instantly on the live site (30 Nov 2026)

Dylan's first live scan (phone, child profile) failed in under a second with "No names or ID numbers could be read".

- Cause: the default `onnxruntime-web` build (WebGPU-capable) loads `ort-wasm-simd-threaded.jsep.mjs`, which isn't hosted (only the plain `ort-wasm-simd-threaded.*` files are, see the self-hosting entry above). Reproduced locally in Chromium ("Failed to fetch dynamically imported module …jsep.mjs"). The scan test page had worked because it ran before self-hosting (files from jsDelivr then).
- Fix: `next.config.ts` aliases every `onnxruntime-web` import (ours and ppu-paddle-ocr's) to the WebAssembly-only build `dist/ort.wasm.min.mjs` (webpack and turbopack). Checked: the runtime now starts locally, and the production bundle only references `ort-wasm-simd-threaded.mjs`.
- `DocumentScanner` no longer reports a scanner failure as "nothing could be read": it says the scanner couldn't start, shows the reason, and still offers to keep the photo.

## Parents only upload; "Read details" on stored documents (30 Nov 2026)

Dylan: parents' only job is to photograph and upload; the reading happens afterwards inside the school's side. No schema change.

- Parent online form: the "Scan a document" box is gone; parents use the document uploads as before. (All uploads on the form are still sent with the submission.)
- Child profile Documents: each stored birth certificate or parent ID photo (not PDFs) has "Read details". It fetches the stored photo, reads it on the device (same scanner and review dialog, without the "keep this photo" choice since it's already kept) and fills Edit details, which opens at the top of the page. A stored ID linked to a parent fills that parent. Nothing is saved until Save changes.
- `DocumentScanner` takes `source` (read a stored file instead of taking a photo) and `variant`; `EditChildDetails` is now a `forwardRef` with `fillFromScan(people, hint)`.
- Model: decided to keep the small PP-OCRv5 mobile model (about 13 MB). The server model is about 170 MB (detection 88 MB + recognition 81 MB) and PaddleOCR's own figures show 3-4 GB of memory per page, which phones can't do; admins mostly work on phones.

## Scanner: sideways photos, and showing what was read (30 Nov 2026)

Dylan's "Read details" on a parent-uploaded birth certificate (desktop) ran but matched nobody.

- If nothing is found, the scanner now retries the photo turned 90°, 270° and 180° (`rotateCanvas` in `src/lib/ocr/readDocument.ts`) and keeps the first turn that finds someone (else the turn that read the most text).
- When nothing matches, the dialog says whether no text was read at all or text was read but not matched, and lists "What the scanner read" (collapsed) so the real layout can be checked and the rules adjusted.

## Bulk upload documents for a class (30 Nov 2026)

Dylan: on Missing documents, a "Bulk upload documents" button; select a class, upload one PDF of all its birth certificates, read them, see what was found and what's missing, then save. No schema change.

- `/dashboard/centre/documents/bulk` (MANAGE_CHILDREN; linked from the Missing documents header). Steps: select class -> upload a PDF and/or photos (multiple) -> "Read documents" (each page read on the device, with the sideways retry; progress per page) -> review: summary (pages read, matched, unmatched, children with no certificate), and per page a thumbnail, the matched child (changeable, each child once, or "Don't save this page"), the child/mother/father found with ID numbers and "born … · female", what wasn't found, and "What was read" -> "Save N certificates" -> results per child with links (what was saved, what's still missing, errors).
- Saving, per page: the page is added as the child's BIRTH_CERTIFICATE document (JPEG, nothing replaced); then only blanks are filled via the existing APIs: the child's ID number (DOB/gender then fill server-side if blank), each parent into the guardian marked Mother/Father or one still generic ("Parent"), replacing only placeholder names ("To be updated", also split over first name/surname) and an empty ID number; a parent not on file is added (needs a name).
- Matching and fill rules in `src/lib/ocr/bulkMatch.ts` (tests, made-up data): surname + first name each count, a one-letter misread allowed; the last 4 digits of a child ID already on file count extra; a page needs surname and first name (or ID digits + a name) to match on its own, each child once, strongest first.
- PDF pages are rendered with `pdfjs-dist` 6.4.299 (exact pin); its worker is copied by `scripts/fetch-ocr-assets.mjs` to `/ocr/v1/pdf.worker-<version>.min.mjs` (served by Crechely, cached). Checked in Chromium: a 2-page PDF renders to two 2000px pages. Shared reading code in `readDocument.ts`: `readPeople` (with the turn-around retry, now also used by `DocumentScanner`), `pdfPages`, `canvasToDocumentDataUrl`.
- Not tested end-to-end before shipping (no model or login in the build sandbox). Everything runs on the device, so a long PDF on an old phone will be slow; a laptop is quicker for a whole class.

## Link an unlinked parent ID to a parent (30 Nov 2026)

Dylan: a parent uploaded their ID, then the guardians were added from the birth certificate, so the ID showed under "Parent/guardian ID — not linked to a parent" while each new guardian showed "Missing". He wanted it linked with one tap, matched by name/surname. No schema change.

- On the child's Documents card, each unlinked parent ID has "Link to a parent" (`src/components/LinkIdToParent.tsx`). It reads the ID on the device and suggests whose it is: the last 4 digits of a guardian's ID number, else name, else surname (`matchScore`); no suggestion when two parents tie. "Link to <name>" confirms; "Or choose" picks by hand (parents still missing an ID listed first; used directly for PDFs or when nothing can be read). If that parent has no ID number yet, the one read is filled in.
- New `PATCH /api/organizations/[org]/children/[child]/documents/[document]` `{ guardianId }`: MANAGE_CHILDREN, GUARDIAN_ID documents only, the guardian must belong to the same child; audit `child.document.linked` ("linked X's parent/guardian ID to <name>").
- Checked in a browser: the panel, the by-hand path and the PATCH request.

## Holiday mode (1 Dec 2026) — schema change approved by Dylan and applied 1 Dec 2026

Dylan: an admin-only holiday mode button that disables the alarms so they don't ring every day when there are no children.

- Centre home: admins get "Holiday mode — switch off the alarms while the school is closed" (collapsed), with an optional "School reopens on" date; while on, everyone sees "Holiday mode is on … until the school reopens on <date>" and admins get "Switch off holiday mode". `GET/PUT /api/organizations/[org]/holiday-mode` (PUT: ADMIN only; reopening date must be after today; audit `holidayMode.on` / `holidayMode.off`).
- While on (`src/lib/holidayMode.ts`, tests): the browser routine chimes don't run (no "Start the day" bar; a running tablet stops within 10 minutes); in the Android app (`RoutineSync`) the routine alarms are cleared and the tablet's own extra alarms are paused, remembering which were on, and restored exactly when it's off; the daily alert pushes (`/api/cron/todo-alerts`, `/api/cron/activity-alerts`) skip the school. With a reopening date it's off by itself from that day. `GET /schedule` now also returns `holiday`.
- Limitation: the app tablets pick up the change when the Crechely app is opened or comes back to the front; a tablet left closed keeps its alarms until then.
- Event-triggered pushes (e.g. a task assigned) are not affected; only the daily/routine alarms.

Schema change (approved by Dylan; applied by the Vercel build's `prisma db push`, log: "Your database is now in sync"):

```sql
ALTER TABLE "organizations" ADD COLUMN "holidayMode" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "holidayModeUntil" TIMESTAMP(3);

## Claude connector, step 1: sign-in (1 Dec 2026) — schema change approved by Dylan 1 Dec 2026, merged to main

Plan: docs/PLAN.md "Claude connector" (signed off 1 Dec 2026). Step 1 lets an owner/admin connect their own Claude to Crechely. Branch `claude/happy-heisenberg-2ylwl6`.

- Per-school switch, **off by default**: Settings > Claude (both modes; owners/admins only, checked by role in the page and API). Shows the address to paste into Claude (`https://www.crechely.co.za/api/mcp`) and the number of active connections. Switching off cuts every connection immediately. Audit: `connector.switchedOn` / `connector.switchedOff`.
- OAuth 2.1 for MCP: `/.well-known/oauth-authorization-server`, `/.well-known/oauth-protected-resource` (+ `/api/mcp` path variant), client registration `POST /api/connector/register` (https or loopback redirects only, rate-limited), approval page `/connect/authorize` (sign in, pick school, Allow/Cancel; shows the app name and the site it returns to) posting to `/api/connector/authorize` (re-checks everything; audit `connector.connected`), token endpoint `POST /api/connector/token` (PKCE S256 required, codes single-use and 10 min, access tokens 1 h, refresh tokens rotate and last 30 days unused).
- Every token use re-checks: still ADMIN of that school, not a class profile, email verified, school not deleted, connector switched on, and the user's tokenVersion unchanged ("log out everywhere" / password change also cuts Claude). Secrets are stored only as SHA-256 hashes.
- `/api/mcp`: stateless Streamable HTTP JSON-RPC (initialize, ping, tools/list, tools/call). One tool for now, `connection_info` (school + who it acts as), so the sign-in can be tested from claude.ai. Read tools are step 2.
- `/api/mcp` and `/api/connector` added to the session-free paths (they check tokens themselves); `/connect/authorize` redirects to `/login?callbackUrl=…` itself.
- Tests: `src/lib/connector/core.test.ts` (PKCE, redirect URI rules, secrets), publicPaths. Full suite 351 passing, lint/tsc clean, `next build` OK.
- Checked end to end against a throwaway local Postgres with made-up users ("Test Admin", "Test Accountant"): signed-out → login → back to approval; accountant gets "owners and admins only"; switched-off message; Allow → code with state; wrong PKCE verifier refused; code reuse refused; token exchange; MCP initialize / tools/list / connection_info; refresh rotates and the old access and refresh tokens stop working; switching off → 401 and refresh refused.
- Not yet tested from claude.ai itself (needs the live site).
- Note: the Vercel build command is `prisma generate && prisma db push --accept-data-loss && next build`, so merging to main applies the schema. Preview builds have no DATABASE_URL and fail before touching any database.

Schema change (approved by Dylan 1 Dec 2026, applied by the Vercel build on merge). Additive only: two new nullable/defaulted columns and four new tables, no existing data touched. Also adds `Child.paymentReference` and `child_payment_references` for step 3 (flexible references), so step 3 needs no second migration.

```sql
-- AlterTable
ALTER TABLE "organizations" ADD COLUMN     "claudeConnectorEnabled" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "children" ADD COLUMN     "paymentReference" TEXT;

-- CreateTable
CREATE TABLE "connector_clients" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "redirectUris" TEXT[],
    "clientSecretHash" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "connector_clients_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "connector_auth_codes" (
    "codeHash" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "redirectUri" TEXT NOT NULL,
    "codeChallenge" TEXT NOT NULL,
    "scope" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "usedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "connector_auth_codes_pkey" PRIMARY KEY ("codeHash")
);

-- CreateTable
CREATE TABLE "connector_grants" (
    "id" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "scope" TEXT NOT NULL,
    "accessTokenHash" TEXT NOT NULL,
    "accessExpiresAt" TIMESTAMP(3) NOT NULL,
    "refreshTokenHash" TEXT NOT NULL,
    "refreshExpiresAt" TIMESTAMP(3) NOT NULL,
    "userTokenVersion" INTEGER NOT NULL,
    "lastUsedAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),
    "revokedByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "connector_grants_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "child_payment_references" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "childId" TEXT NOT NULL,
    "reference" TEXT NOT NULL,
    "addedByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "child_payment_references_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "connector_auth_codes_expiresAt_idx" ON "connector_auth_codes"("expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "connector_grants_accessTokenHash_key" ON "connector_grants"("accessTokenHash");

-- CreateIndex
CREATE UNIQUE INDEX "connector_grants_refreshTokenHash_key" ON "connector_grants"("refreshTokenHash");

-- CreateIndex
CREATE INDEX "connector_grants_organizationId_idx" ON "connector_grants"("organizationId");

-- CreateIndex
CREATE INDEX "connector_grants_userId_idx" ON "connector_grants"("userId");

-- CreateIndex
CREATE INDEX "child_payment_references_organizationId_reference_idx" ON "child_payment_references"("organizationId", "reference");

-- CreateIndex
CREATE UNIQUE INDEX "child_payment_references_childId_reference_key" ON "child_payment_references"("childId", "reference");

-- CreateIndex
CREATE UNIQUE INDEX "children_organizationId_paymentReference_key" ON "children"("organizationId", "paymentReference");

-- AddForeignKey
ALTER TABLE "connector_auth_codes" ADD CONSTRAINT "connector_auth_codes_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "connector_clients"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "connector_auth_codes" ADD CONSTRAINT "connector_auth_codes_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "connector_auth_codes" ADD CONSTRAINT "connector_auth_codes_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "connector_grants" ADD CONSTRAINT "connector_grants_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "connector_clients"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "connector_grants" ADD CONSTRAINT "connector_grants_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "connector_grants" ADD CONSTRAINT "connector_grants_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "child_payment_references" ADD CONSTRAINT "child_payment_references_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "child_payment_references" ADD CONSTRAINT "child_payment_references_childId_fkey" FOREIGN KEY ("childId") REFERENCES "children"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "child_payment_references" ADD CONSTRAINT "child_payment_references_addedByUserId_fkey" FOREIGN KEY ("addedByUserId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

```
- 1 Dec follow-up (alarms still ringing after holiday mode went live): the Android app does clear its alarms when told (`setRoutine([])` cancels every routine alarm; disabled extra alarms don't ring), so no app update is needed. Tablets only hear about it when the website code runs: on opening, coming back to the front, and now also every 10 minutes while open (`RoutineSync`). A tablet left open since before the update runs the old website code until the app is closed and reopened once.


## Claude connector, step 2: read tools (1 Dec 2026)

Dylan connected Claude to the live site after step 1 (works). Step 2 adds read-only tools to `/api/mcp` (`src/lib/connector/readTools.ts`). No schema change. Only owners/admins can connect, so the tools return what an admin sees, built from the app's own code.

- `list_classes`, `find_children` (child, billing contact or guardian name, any word order; optional class), `get_child` (profile, guardians, allergies, emergency contact; ID numbers masked like the UI; link to the profile).
- `get_statement` (charges with due/paid/payment dates/status, totals, outstanding, credit, PDF link): same data as the PDF (`statementChildInclude`, same "hide R0 unpaid" rule; `chargeLabel` now exported from statementPdf.ts).
- `get_outstanding` (school or one class): same list as the Reminders page (`getOutstandingReminders`).
- `list_payments` (child/date range; receipt number, reference, who recorded it).
- `get_class_day` (class + date): classwork with photos, lesson plan, end-of-day report, present/absent. Up to 8 photos are fetched from storage, shrunk to max 1024px JPEG and returned as images Claude can see, each with a Crechely link. The image library loads lazily; if it fails, only photos are affected (small originals sent as-is).
- `get_attendance` (date, per class, "no register taken"), `get_medicine` (medicine on a date, doses that day).
- Unclear input (unknown class, several matches, bad date) comes back as a message Claude can act on, never a guess.
- Checked locally against made-up data ("Testchild Alpha/Bravo/Charlie", classes Ducks/Owls): every tool's output, totals match, IDs masked, errors. Photos not testable locally (no storage); to check on the live site.

## Claude connector, steps 3-6 (1 Dec 2026)

Dylan: "finish the entire build, then come back and check what works" (so he only reconnects once). No schema change (step 1's migration already added the reference columns). Tools now: connection_info, list_classes, find_children, get_child, get_statement, get_outstanding, list_payments, get_class_day, get_attendance, get_medicine, match_payment, record_payment, add_child, update_child. **claude.ai caches the tool list: reconnect (or start a new chat) once to see the new tools.**

- **Step 3, payments.** Record payment logic moved unchanged from `POST /payments` into `src/lib/billing/recordPayment.ts`; the route and `record_payment` both call it (oldest-first allocation, credit, receipt number, audit `payment.recorded`, now with `via: "Claude"` → "recorded a payment of R… via Claude").
  - Flexible references (`src/lib/billing/paymentReference.ts`, tested): each child gets a suggested reference (surname letters + 3 digits, e.g. ALPHA601, unique per school), created when first needed and printed on statements instead of the full name (older PDFs fall back to the name). `match_payment` scores children on the suggested reference, references remembered for that child (exact), child's full name, or a parent/guardian's full name (reference or bank payer name); a surname or first name alone is only "weak". `clear` only when exactly one strong (or, with no strong, exactly one good) match; otherwise Claude must ask.
  - `record_payment`: refuses a read-only school, amounts with >2 decimals, future dates, and look-alikes (same reference+amount within 60 days, or same child+amount within 3 days) unless `allowDuplicate`. Remembers the reference for the child, except generic ones ("Nov fees", "EXTRA"…).
- **Step 4, Connected apps.** Settings > Claude lists each connection (app, person, connected, last used) with Disconnect (`DELETE /connector/[grantId]`, audit `connector.disconnected`). Helpers in `src/lib/connector/settings.ts`.
- **Step 5, Bulk profile photos.** `/dashboard/centre/enrolled/photos` (MANAGE_CHILDREN; button on Enrolled). Choose photos or a folder; file names matched to children (`src/lib/photoMatch.ts`, tested: full name any order; a first name/surname alone only if unique; otherwise left to choose). Review list with thumbnails and a dropdown per photo; saves through the same child PATCH (same resize as the profile). Children without photo consent are skipped and flagged; lists who still has no photo.
- **Step 6, add/update child.** POST /children and PATCH /children/[id] bodies moved unchanged into `src/lib/childWrite.ts`; routes and the tools call them (same validation, fee plan, ID-number autofill, emergency-contact rule; audit `via: "Claude"`). `add_child` (class, child, 1-2 guardians, allergies, emergency contact; refuses a name already on file unless `allowSameName`) and `update_child` (names, DOB, gender, child ID, allergies, address, billing phone/email, emergency contact; not class/fees/dates). Both require `confirmedByUser: true`, and the server instructions tell Claude to show the details and get a yes first. Files can't come through the connector: the result links to the child's profile for uploads.
- **Privacy policy** (`legal/PRIVACY_POLICY.md`, still the lawyer-review draft): paragraph on the optional Claude connector, "only on the school's instructions", Anthropic not a Crechely subprocessor.
- Checked locally against made-up data: every new tool (match strong/good/none/ambiguous, record, duplicate refused, remembered reference, credit, bad amount/date, add with ID autofill, duplicate name, emergency contact = parent refused, update), Connected apps disconnect, bulk photos matching/consent/saving, activity log "via Claude". 370 tests, lint/tsc clean, build OK. Not separately clicked through: the app's own Record payment and Add/Edit child screens after the code move (thin wrappers over the same functions the tools exercised).

## Claude connector: everything an admin can do (1 Dec 2026)

Dylan: Claude should be able to do everything an admin can (accounting, statements, events, documents, ...). Decisions in docs/PLAN.md. No schema change.

- **How:** `src/lib/connector/actor.ts` (AsyncLocalStorage) lets a tool run the app's own API route handlers in-process as the connected owner/admin: `requireMembership` (src/lib/tenant.ts) takes the user from the actor instead of the session (own school only, everything else unchanged: membership, role, email verified, read-only mode, permissions). `callRoute.ts` builds the request and tidies the reply (embedded files become "[file]"). Only /api/mcp and the upload-link route set the actor, after checking a token.
- **Catalogue** (`src/lib/connector/actions.ts`, ~95 actions in 6 areas: Accounting, Children & admissions, Classes, Centre, Settings & team, Trash): each maps to a route + its own zod schema. Tools: `list_actions`, `describe_action` (body fields generated from the route's schema with `z.toJSONSchema`, plus notes), `do_action` (changes and emails refused without `confirmedByUser: true`; PDFs/CSV return a Crechely link). E.g. create_event, payment types, reminder settings/template, send reminders (email), guardians and billing contact, documents, forms, online form links (email), applications approve/reject, classes, schedule, lesson plans/themes, tasks, attendance + notify absent parents (email), daily reports, incident/academic/disciplinary reports, medicine, holiday mode, school profile, invites (email), roles/permissions, class tablet logins, activity log, Trash restore.
- **Deleting children/classes/payments is not offered**: Dylan picked "request only, approvals stay in the app", but since 4 Oct a deletion request executes immediately (no second approval), so there's no request-only option. (My question to Dylan wrongly said 2 admins approve, and that "send all reminders" has a 2-admin approval; it doesn't, it sends at once with a 15-minute cooldown.)
- **Upload links** (`create_upload_link`, `src/lib/connector/uploadLink.ts`, tested): HMAC-signed with AUTH_SECRET, 30 minutes, for one child and one document type (or profile photo, consent required). `/upload/<token>` works on a phone that isn't signed in; the file goes through the app's own documents route / child PATCH as the admin who asked (`/api/upload-link/<token>`, rate-limited, re-checks owner/admin + connector on). `/upload` and `/api/upload-link` added to the session-free paths.
- Checked locally (made-up data): list/describe, create_event refused then done, validation errors returned, add_guardian, take_attendance, statement link, list_invites, holiday mode, removed actions unknown, upload links (photo + birth certificate saved in a browser, bad token refused), signed-in app pages unchanged, API without a session still redirected. 373 tests, lint/tsc clean, build OK.

## App review findings + year-end rollover + Frankfurt region (2 Dec 2026)

Dylan asked for a review of the whole app ("what's missing, what could be easier"), then "ok proceed" on the two urgent items (docs/PLAN.md "Year-end rollover + server region"). No schema change.

- **Server region:** `vercel.json` `"regions": ["fra1"]`. Functions ran in Washington DC (iad1) while the Render database is in Frankfurt; the 7-day error log showed "Can't reach database server" twice.
- **New year page** (Settings > New year, both modes, owners/admins; `src/lib/billing/newYear.ts`, API `/new-year`): per class, the year's monthly fee and where its children go (stay / move to another class / leaving = exit date 31 Dec of the year before, which the app already treats as "left": off Enrolled and registers, history and debts kept). Optional annual re-registration fee (payment type "Re-registration", returning children only, not those who started this year). Preview (monthly total, moves, leavers) → confirm → creates the year's fees per child with `generateAnnualPlanForChild` (own fee overrides, dates, credit sweep). One transaction per child; failures listed; safe to run again: a child who already has the year's fees is never moved or marked leaving again (caught by testing: a second run re-applied the moves and marked moved children as leaving; fixed + regression test). Banner on the Accounting home while children have no fees for the year. Claude actions `new_year_overview` / `start_new_year`.
  - **Opens on 1 January 2027 (`FIRST_ROLLOVER_YEAR`)**: a year's months all count as outstanding as soon as they exist (same as enrolling in January), so it can't run ahead of the year; and running it for 2026 could add backdated months for children added Sept-Nov 2026.
- **Balance brought forward:** statements show "Balance brought forward (before YEAR)" (unpaid/part-paid charges from earlier years) as the first line, included in totals: PDF route, reminder attachments, backup export, Claude's get_statement (`broughtForwardFor` in statementData.ts).
- Checked: planner unit tests (5); rollover run twice against the local test DB (made-up data): moves, leavers, 2027 fees at the new class fee, re-registration once, second run changes nothing; 2027 statement PDF rendered with R2 500 brought forward; New year page closed (Dec) and open (local-only build with the year set to 2026, not committed) in a browser; banner. Found and fixed a crash on the closed page. 379 tests, lint/tsc clean.
- **Open questions for Dylan (not changed):**
  1. All of a year's months count as "outstanding" (dashboard, reminders, auto-reminders) from the moment they exist, e.g. in January a parent "owes" Feb-Dec too. Intentional (annual billing) or should only months that have started count?
  2. A child added with a start date in an earlier year gets fees for THAT year, not the current one (`generateAnnualPlanForChild(..., enrollmentDate year)` on create/import/approve). Worth checking live data for children added in 2026 with older start dates: their charges may sit in 2024/2025 and will now show as "brought forward".
- Other review findings, not built (Dylan to choose): receipts for parents (PDF/email), collected-vs-expected and monthly income on the dashboard, bank CSV import, family balance/sibling discount, waiting list, authorised collectors list, class announcements, birthdays, working preview deployments (separate test DB), error alerts (Sentry), shared login rate limiting (Upstash), route-level tests; plus confirm Render Postgres is paid with backups and drop `--accept-data-loss` from the Vercel build command.

## Stationery (2 Dec 2026) — schema change approved by Dylan 2 Dec 2026, merged to main

Plan: docs/PLAN.md "Stationery". Centre > Stationery (`/dashboard/centre/stationery`), for teachers (own class) and the office.

- **The list** per class per year: paste it ("2 x Glue stick (Pritt 43g)", one per line; `parseStationeryText`, tested) or add items one by one (name, how many, brand/size/colour); the fee instead of items (office only, VIEW_MONEY); a photo/PDF of the printed list. Saving replaces the list; removed items are kept as removed so earlier drop-offs still show them; the editor reloads saved ids after every save (caught in testing: a second save re-created items and would have reset each child's progress).
- **Children** tab: per child "Not chosen yet" / fee status / "Items: x/y complete" / drop-offs. Open a child: Paying the fee (adds a "Stationery <year>" one-time charge, payment type "Stationery", credit applied) or Bringing the items (cancels an unpaid fee charge; refused once anything was paid). Items brought/needed per item. "Record items brought in": tick items, quantity (defaults to what's missing), brand, date (not future), note → saved, then add photos of that batch (same upload path as classwork photos; kind STATIONERY). Every drop-off listed with date, who recorded it, items and photos; admins can delete one recorded by mistake.
- **Still missing** tab (office: MANAGE_CHILDREN): children who chose items and are missing some, each with the exact items; tick parents and "Email N parents what's missing" → confirm → email from the school listing the items and that they can reply if they think the record is wrong.
- Teachers: own class forced server-side (`src/lib/stationeryAccess.ts`), fee status without amounts, no fee field, no email, no delete; teacher allowlist + TEACHER_PAGES updated (tests). Photos: `canUseStationeryFile` (teacher: list's or child's class).
- Activity log: list saved, chose fee/items, drop-off, drop-off deleted, reminders sent (Centre feed). Claude: 7 stationery actions in the catalogue (list_actions → "Stationery").
- School purge deletes stationery lists before classes (`src/lib/orgDeletion.ts`).
- Checked locally (made-up data, browser): admin creates the Ducks 2027 list by pasting + R850; Alpha "pays the fee" → R850 charge on the account, "Fee not paid yet"; Bravo brings items → drop-off of 2 glue sticks (Pritt) → 1/3 complete; saving the list twice more keeps progress; still-missing lists Bravo's crayons + flip file; teacher sees own class only, no amounts/fee field/missing tab, server refuses fee change and the email route (403); fee→items cancels an unpaid charge and is refused once part-paid. Not testable locally: photo upload (no storage) and sending email (no mail service). 385 tests, lint/tsc clean.

Schema change (approved by Dylan 2 Dec 2026, applied by the Vercel build on merge). Additive only: 1 enum, 5 new tables, 2 nullable columns on stored_files.

```sql
-- CreateEnum
CREATE TYPE "StationeryOption" AS ENUM ('FEE', 'ITEMS');

-- AlterTable
ALTER TABLE "stored_files" ADD COLUMN     "stationeryDeliveryId" TEXT,
ADD COLUMN     "stationeryListId" TEXT;

-- CreateTable
CREATE TABLE "stationery_lists" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "categoryId" TEXT NOT NULL,
    "year" INTEGER NOT NULL,
    "feeCents" INTEGER,
    "notes" TEXT,
    "createdByUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "stationery_lists_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stationery_items" (
    "id" TEXT NOT NULL,
    "listId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL DEFAULT 1,
    "notes" TEXT,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "removedAt" TIMESTAMP(3),

    CONSTRAINT "stationery_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stationery_choices" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "childId" TEXT NOT NULL,
    "listId" TEXT NOT NULL,
    "year" INTEGER NOT NULL,
    "option" "StationeryOption" NOT NULL,
    "planEntryId" TEXT,
    "decidedByUserId" TEXT NOT NULL,
    "decidedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "stationery_choices_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stationery_deliveries" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "childId" TEXT NOT NULL,
    "listId" TEXT NOT NULL,
    "date" TIMESTAMP(3) NOT NULL,
    "note" TEXT,
    "recordedByUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "stationery_deliveries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stationery_delivery_lines" (
    "id" TEXT NOT NULL,
    "deliveryId" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,
    "note" TEXT,

    CONSTRAINT "stationery_delivery_lines_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "stationery_lists_organizationId_year_idx" ON "stationery_lists"("organizationId", "year");

-- CreateIndex
CREATE UNIQUE INDEX "stationery_lists_categoryId_year_key" ON "stationery_lists"("categoryId", "year");

-- CreateIndex
CREATE INDEX "stationery_items_listId_idx" ON "stationery_items"("listId");

-- CreateIndex
CREATE UNIQUE INDEX "stationery_choices_planEntryId_key" ON "stationery_choices"("planEntryId");

-- CreateIndex
CREATE INDEX "stationery_choices_listId_idx" ON "stationery_choices"("listId");

-- CreateIndex
CREATE UNIQUE INDEX "stationery_choices_childId_year_key" ON "stationery_choices"("childId", "year");

-- CreateIndex
CREATE INDEX "stationery_deliveries_listId_idx" ON "stationery_deliveries"("listId");

-- CreateIndex
CREATE INDEX "stationery_deliveries_childId_idx" ON "stationery_deliveries"("childId");

-- CreateIndex
CREATE INDEX "stationery_delivery_lines_deliveryId_idx" ON "stationery_delivery_lines"("deliveryId");

-- CreateIndex
CREATE INDEX "stationery_delivery_lines_itemId_idx" ON "stationery_delivery_lines"("itemId");

-- CreateIndex
CREATE INDEX "stored_files_stationeryDeliveryId_idx" ON "stored_files"("stationeryDeliveryId");

-- CreateIndex
CREATE INDEX "stored_files_stationeryListId_idx" ON "stored_files"("stationeryListId");

-- AddForeignKey
ALTER TABLE "stored_files" ADD CONSTRAINT "stored_files_stationeryDeliveryId_fkey" FOREIGN KEY ("stationeryDeliveryId") REFERENCES "stationery_deliveries"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stored_files" ADD CONSTRAINT "stored_files_stationeryListId_fkey" FOREIGN KEY ("stationeryListId") REFERENCES "stationery_lists"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stationery_lists" ADD CONSTRAINT "stationery_lists_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stationery_lists" ADD CONSTRAINT "stationery_lists_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "categories"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stationery_lists" ADD CONSTRAINT "stationery_lists_createdByUserId_fkey" FOREIGN KEY ("createdByUserId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stationery_items" ADD CONSTRAINT "stationery_items_listId_fkey" FOREIGN KEY ("listId") REFERENCES "stationery_lists"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stationery_choices" ADD CONSTRAINT "stationery_choices_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stationery_choices" ADD CONSTRAINT "stationery_choices_childId_fkey" FOREIGN KEY ("childId") REFERENCES "children"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stationery_choices" ADD CONSTRAINT "stationery_choices_listId_fkey" FOREIGN KEY ("listId") REFERENCES "stationery_lists"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stationery_choices" ADD CONSTRAINT "stationery_choices_planEntryId_fkey" FOREIGN KEY ("planEntryId") REFERENCES "financial_plan_entries"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stationery_choices" ADD CONSTRAINT "stationery_choices_decidedByUserId_fkey" FOREIGN KEY ("decidedByUserId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stationery_deliveries" ADD CONSTRAINT "stationery_deliveries_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stationery_deliveries" ADD CONSTRAINT "stationery_deliveries_childId_fkey" FOREIGN KEY ("childId") REFERENCES "children"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stationery_deliveries" ADD CONSTRAINT "stationery_deliveries_listId_fkey" FOREIGN KEY ("listId") REFERENCES "stationery_lists"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stationery_deliveries" ADD CONSTRAINT "stationery_deliveries_recordedByUserId_fkey" FOREIGN KEY ("recordedByUserId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stationery_delivery_lines" ADD CONSTRAINT "stationery_delivery_lines_deliveryId_fkey" FOREIGN KEY ("deliveryId") REFERENCES "stationery_deliveries"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stationery_delivery_lines" ADD CONSTRAINT "stationery_delivery_lines_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "stationery_items"("id") ON DELETE CASCADE ON UPDATE CASCADE;
```

## Claude connector: upload_document tool (2 Dec 2026)

Dylan asked for an MCP tool that saves a file sent as base64 to a child's documents. No schema change.

- `upload_document` (`src/lib/connector/documentTool.ts`): childId, documentType (BIRTH_CERTIFICATE | CLINIC_CARD | GUARDIAN_ID | PROOF_OF_ADDRESS | MEDICAL_AID_CARD | HEALTH_CERTIFICATE | CUSTODY_ORDER | SIGNED_ENROLMENT_FORM, i.e. the app's DOCUMENT_TYPES), guardianId (required for GUARDIAN_ID), fileName, mimeType (image/jpeg, image/png, application/pdf), contentBase64 (plain or data: URL), confirmedByUser: true. Returns documentId.
- Runs the Documents tab's own route (POST .../children/[childId]/documents) in-process as the connected admin: same storage (ChildDocument.fileData), same activity entry ("child.document.uploaded"), so the required document shows as received.
- Checks: real file type from its first bytes must match mimeType; max 5 MB decoded. The Documents tab stores at most ~2.2 MB (MAX_DOCUMENT_DATA_URL_CHARS), so bigger photos are shrunk with sharp (like the tab does on the phone); PDFs over ~2.2 MB are refused with a message. Clear errors for every rejection.
- **Practical limits (told Dylan):** Vercel refuses requests over 4.5 MB, so on the live site the most that can arrive is ~3.3 MB of file; and the file has to be written out by Claude as base64 text in the tool call, so in chat it only suits small files. For phone photos `create_upload_link` stays the reliable route.
- Checked locally: no confirmation, wrong type, mimeType mismatch, GUARDIAN_ID without guardianId, bad base64, 5.5 MB, unknown child all refused with clear messages; JPEG, PDF (data: URL), GUARDIAN_ID with guardian saved; a 4.8 MB PNG shrunk to a 1.1 MB JPEG and saved; a 3 MB PDF refused; activity log entries identical to the Documents tab. Helpers unit-tested.

## Claude connector: create_direct_upload tool (2 Dec 2026)

Dylan asked for a one-time URL that takes the raw file bytes (`curl -X PUT --data-binary @file -H "Content-Type: ..." <url>`), no login, saved exactly like upload_document. No schema change.

- `create_direct_upload` (`src/lib/connector/documentTool.ts`): childId, documentType, guardianId (required for GUARDIAN_ID, must be the child's), fileName, mimeType, confirmedByUser: true → `{url, method: PUT, contentType, validForMinutes: 30, oneTime, curl, finalise: "Not needed"}`.
- URL: `/api/upload-link/direct/<token>` (signed upload-link token, kind "direct", carrying type, guardian, file name, declared mime and a one-time code). `PUT` with the raw bytes: Content-Type must equal the declared type; the real bytes must match it; then the shared `saveChildDocument` (also used by upload_document now): max 5 MB, photos shrunk to fit, PDFs under ~2.2 MB, saved through the Documents tab's own route as the admin who asked → `201 {saved, documentId, shrunkToFit}`. No finalise step. `GET` returns what it expects and whether it's been used.
- One use: the code is recorded in the activity log ("connector.directUpload", with the documentId); a second PUT gets 409 with the first documentId. (Two PUTs at the very same instant could both pass; acceptable.)
- Direct tokens are refused by the older /upload page and its route (they have no one-time check).
- On the live site Vercel caps a request at 4.5 MB, so the largest raw file that can arrive is ~4.5 MB.
- Checked locally with curl: GET info; wrong Content-Type 415; PNG bytes declared as JPEG 415; 5.6 MB 413; 3 MB PDF 413; tampered token 410; 3.3 MB photo saved (shrunk) 201 with documentId; same URL again 409; old upload page refuses the token; tool refuses without confirmation / without guardianId.


## Pricing: R299/month, R2,990/year; founding offer retired (19 Dec 2026)

Dylan asked for R299 a month everywhere, yearly included. Chose R2,990/year (keeps "2 months free") and removing the founding-school offer, which was also R299 and so offered nothing extra. No schema change.

- `src/lib/pricingDisplay.ts`: 29,900 / 299,000 cents. Homepage, /pricing (cards, metadata, FAQ figures) and the Billing settings page all read from it; the Billing page no longer types prices out.
- Founding card removed from homepage, /pricing and Billing; checkout and validation no longer accept `plan: "founding"`; billing config no longer reports founding fields. `src/lib/billing/founding.ts` keeps only the price so the platform overview still counts any school already on `PAYSTACK_PLAN_CODE_FOUNDING`. Monthly is now the featured card. The founding perk "free setup: we load your class list" went with it.
- Terms of Service and Refund Policy updated to R299 / R2,990, founding wording removed.
- **Not done in code:** Paystack charges what its plans say. Dylan creates new R299 monthly and R2,990 yearly plans in Paystack and puts their codes in Vercel's `PAYSTACK_PLAN_CODE_MONTHLY` / `PAYSTACK_PLAN_CODE_YEARLY` before this goes live, or checkout would charge R499 / R4,990 under an R299 / R2,990 label.
- Checked: tsc, eslint on changed files, full vitest (387 passing).
