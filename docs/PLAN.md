# Crechely — Centre Management build plan

Source: Dylan's 19 Sept dictated notes, organized 21 Sept 2026
(`crechely-centre-management-plan.txt`), tracked in the Claude project as
`project-plan.md`. This file is the copy that lives in the repo so Claude
Code can read it without the project tool.

Goal: move Crechely from a billing-only tool to full centre management,
via two modes switched top-left — **Centre Management** and **Accounting**
(today's app: fees, payments, statements, reminders). Billing is never
visible unless the user clicks into Accounting.

Principles: simple beats complete. Every dashboard tile is a number that's
also a link (number → list → profile). Roles decide visibility (owners see
everything, managers don't see money, teachers see only their own class).
The school's data is the school's — nothing public.

Work ONE phase at a time, only the phase named. If something isn't in this
plan or contradicts it, stop and ask instead of guessing.

## Phase 0 — Revenue first (no new features)

Not a Claude Code phase — Dylan is doing this via Cowork/outreach: Paystack
verified and checkout migrated, site audit fixes (legal pages, contact
route, proof, share previews), outreach to 20-30 preschools.

Gate to Phase 2: Paystack live + at least one paying school, OR several
prospects specifically asking for enrolment features.

## Phase 1 — Restructure (S–M) — DO NOW

- Categories → Classes everywhere: screens, statements, PDF exports,
  emails, API routes, Prisma model/field names where reasonable without
  a risky migration. Flat list — no parent/child hierarchy in the UI
  going forward (existing `parentId` self-reference can stay in the
  schema for now; just stop exposing/using it as a hierarchy in Phase 1).
- Mode switch, top-left: **Centre Management** / **Accounting**. Existing
  billing screens move under Accounting unchanged. Centre Management
  starts as an empty home (a placeholder dashboard) — its real tiles are
  Phase 2+.
- Roles: add `TEACHER` (own class only) and `RECEPTIONIST` (adds
  children) to the Role enum. Class assignment: admin can assign any
  class to any teacher. Managers keep their existing "cannot see money"
  restriction — audit it's actually enforced server-side, not just
  hidden in the UI.
- Activity feed splits by mode: centre actions vs. accounting actions.
- Login rate limiting: 5 failed attempts per account+IP per 15 minutes,
  then slow/lock. Generic error messages (don't reveal whether the
  account exists).

**Done when:** billing works exactly as before under Accounting, all
tests pass, lint and a production build are clean, and the word
"category"/"Category" no longer appears anywhere in the product (UI
copy, emails, PDFs) — the underlying DB table/model name can stay
`Category` if renaming it is a risky migration; that's a naming/schema
decision to flag, not assume.

## Website track — Live Demo page (M), before Phase 2

Not a Claude Code phase yet — needs Dylan's example website first. A demo
school with sample data that resets on a schedule, no signup required.

## Phase 2 — Enrolment (top priority) — split into 4 sessions

1. **Profiles + photos + consent.** Child/parent profiles mirroring the
   paper form (name, surname, ID number, photo; parent names/surnames/ID
   numbers/occupation/photos; enrolment details). No money on this side.
   Mask ID numbers by default with an audit-logged reveal. Photo consent
   tick required before storing. Ethnicity: optional field or omit
   entirely — do not build the ethnicity chart until Dylan confirms a
   legal check (see plan decision #5).
2. **Admissions + Enrolled tiles.** Admissions: new children, sortable
   Today/Week/Month, with Exits inside it (not a separate dashboard
   tile). Enrolled: total learners → charts (gender, age; ethnicity only
   if resolved) → classes with counts → class list → child profile. New
   admissions billed from admission date (see plan decision #2 for
   pro-rata vs full month).
3. **Pre-built form templates.** Five customisable templates
   (enrolment, re-registration, indemnity confirmed; two more TBD — see
   decision #6). School uploads logo/letterhead once, applied
   automatically. PDF export. Build as a form builder (fields + template),
   not arbitrary PDF editing.
4. **Parent online form.** Link sent to parent, fills in on phone,
   photographs documents (stored as attachments, no OCR — deferred).
   Answers land in the child's profile; school can download as PDF.
   Rate-limit the public link, restrict file types/sizes, POPIA notice
   at the top.

**Before any phase 2 work ships with real school data:** privacy/terms/
POPIA pages live, photo consent wording, encrypted-at-rest file storage,
audit log on profile views and exports.

**Done when:** a school sends a link, a parent completes it on a phone,
and a full profile + PDF exist without the school typing anything.

## Phase 3 — Daily running — split into 2 sessions

1. **Attendance.** Teachers mark attendance per class. Attendance tile:
   Present = number only (not clickable), Absent = clickable list with
   notify-parents by email.
2. **To-do engine v1.** 3-4 tasks the app can actually observe (e.g. new
   child admitted → generate and send statement). Clears itself on the
   observed action — no manual ticking.

Teachers see only their own class (enforce server-side).

**Done when:** a teacher can take the register on a phone in under a
minute, and absent parents are emailed in one tap.

Pricing note (not a code task): once Phases 2-3 ship, new schools pay a
higher price, existing schools keep their rate.

## Phase 4 — Backup and export

Owner/admin "download everything" (records, forms, statements, payments)
as a password-protected file, with an export log. Import from backup is
parked, not this phase.

## Phase 5 — Run the centre

Staff tile + assignments, daily schedules per class with teacher
notifications, Upcoming Events tile tied to event billing, Communication
tab (manual WhatsApp-group checklist, no integration), complaints/reports
once the rest of Dylan's notes surface.

## Document scanning (OCR) — signed off by Dylan 30 Nov 2026

Goal: photograph the copies a school already has (birth certificate,
parents' IDs) and have the child's and parents' names, ID numbers, date
of birth and sex fill themselves in; staff type only what's on no
document (phone, email, address, occupation) and glance before Save.
Schools mostly have PHOTOCOPIES, often certified, so accuracy on copies
is the deciding question.

Approach: free on-device reading (PaddleOCR in the browser), no AI model
and no per-scan cost; photos are read on the device. Fields are matched
with rules (printed labels, the smart ID barcode's fixed fields, SA ID
check digit), never guessed: anything unsure is left blank.

0. **Test page** (`/platform/ocr-test`, platform admins only). Read a
   photo, show what would be filled in. Nothing uploaded or saved. Dylan
   tries it on real copies; steps 1-2 only go ahead if results are good.
1. **Smart ID barcode scan** on the child/parent forms (exact when the
   copy is sharp enough). — **shipped 30 Nov 2026**, inside step 2's button.
2. **"Scan document" for birth certificates and green ID books**, filling
   the child and guardian fields as suggestions to confirm. — **shipped
   30 Nov 2026** (child profile + parent online form).

3. **Parents only upload; the school reads afterwards** (Dylan, 30 Nov
   2026). No scanning on the parent form. Stored birth certificates and
   IDs get "Read details" on the child's profile, which reads the stored
   photo and fills Edit details. — **shipped 30 Nov 2026.**
4. **Bulk upload for a class** (Dylan, 30 Nov 2026): one PDF or several
   photos of a class's birth certificates, each page matched to a child by
   name, reviewed in one list, then saved and the blanks filled in. —
   **shipped 30 Nov 2026** (Missing documents > Bulk upload documents).

Model choice: the small model (PP-OCRv5 mobile, about 13 MB) stays. The
larger "server" model is about 170 MB and needs several GB of memory per
page, so it won't run on the phones most admins use (Dylan, 30 Nov 2026).

Still parked: AI reading of handwritten enrolment forms (per-scan API
cost, and children's data sent to a third party -- needs a POPIA check
first). A Claude subscription can't power this; it would be the paid API.

## Claude connector — signed off by Dylan 1 Dec 2026

Goal: a school's staff connect their own Claude to Crechely (claude.ai
Settings > Connectors > custom connector) and use it as a second way into
the whole app: ask anything ("Ducks class activity on 18 Nov 2026",
"accurate statement for X", "who hasn't paid March", "who was absent
Tuesday") and do tedious data entry by chat (record payments from the
bank emails Claude reads in Gmail, add a child from a scanned form).
Crechely stays the record; Claude holds no copy of its own.

Shape: an MCP server inside the app at `/api/mcp` (Streamable HTTP),
signed in with OAuth so each person approves access with their own
Crechely login. **The connector sees exactly what that person sees in
the app** (roles + per-person permissions: managers no money, teachers
own class only). Every tool calls the same code as the app screens,
never a parallel path. Every write is in the activity log as "via
Claude" under the person's name.

Read tools (low risk, build first):
- children: find by name/class/reference; profile without ID numbers
  (masked, as in the UI), medical shown only to roles that see it
- classwork + daily summary for a class and date, with photos (returned
  as images Claude can see, plus a link to open them in Crechely)
- attendance, medicine records, lesson plans/themes, teacher tasks
- accounting: statement (from `lib/billing/statementData.ts`, same as
  the PDF, with a PDF link), outstanding by school/class, recent payments

Write tools (each one signed off separately, in this order):
1. `record_payment` — same allocation + receipt numbering as the
   payments API; refuses likely duplicates unless overridden.
2. `add_child` / `update_child` — from details Claude read off a scanned
   enrolment form; same validation as the app (SA ID check digit,
   emergency-contact rule); Claude must show the details and get a yes
   before saving. NOTE: this is the parked "AI reading of handwritten
   forms" item done through the school's own Claude (no API cost to
   Crechely) — the POPIA question still applies, so it needs explicit
   sign-off.
3. Others as asked (attendance, classwork notes, tasks).

Known limit: Claude can SEE photos/scans a user uploads into the chat
but can't hand the actual file to Crechely through a connector (it only
passes text). So:
- profile photos from a folder named by child → a Crechely page instead:
  "Bulk profile photos" (pick the folder, filenames matched to children
  like the existing bulk documents upload, review, save; only children
  with photo consent, as the app already enforces). Claude can point the
  user to it and check afterwards who's still missing a photo.
- the scanned form itself (as a stored document) is uploaded in
  Crechely; Claude only types in the details read from it.

Status (1 Dec 2026): steps 1-6 all shipped. Step 6 (add/update child
from a scanned form) went ahead on Dylan's instruction to "finish the
entire build", taken as the POPIA sign-off: connector off by default per
school (owners/admins only) plus a privacy-policy paragraph. Joint
check of what works still to do.

Full admin access (Dylan, 1 Dec 2026: "everything an admin can do, I
want Claude to be able to do"). Decisions: parent/staff emails yes,
after the user's OK; deleting: Dylan chose "request only, approvals stay
in the app", but deletion requests have executed at once since 4 Oct
2026, so deleting children/classes/payments isn't offered at all (smaller
deletes like a document or event after the user's OK; restore from
Trash OK); team management yes, after the user's OK; documents/photos
via one-time upload links (30 min). Not offered: approving deletions,
the school's Crechely subscription (billing), deleting the school, the
backup download, full ID numbers, teacher-only actions. — shipped.

Steps (one at a time, each reviewed):
1. OAuth for connectors — **needs a migration** (client/token tables):
   SQL shown to Dylan first.
2. Read tools. Dylan tests from claude.ai on a test school.
3. `record_payment`.
4. "Connected apps" in Settings — see and revoke access.
5. Bulk profile photos page (no Claude needed).
6. `add_child` / `update_child`, after the POPIA sign-off.
Later, separate phase: payment import page for schools without Claude.

Decisions (Dylan, 1 Dec 2026):
- Only owners and admins can connect.
- Per-school switch, OFF by default. Aimed at Dylan and schools that
  want things faster; a setup fee is possible (pricing not decided — no
  marketing copy about it until it is). Privacy policy gets a line.
- Payment references must be flexible: parents don't always use the
  same one. Each child gets a suggested reference shown on statements,
  but matching never depends on it:
  - match on any of: the suggested reference, child name/surname,
    parent/guardian name, or a reference remembered for that child;
  - when a payment is confirmed against a child with a new reference,
    that reference is remembered for the child (many per child), so it
    matches automatically next time;
  - one clear match → record; several or none → Claude asks, never
    guesses. Needs a migration (suggested reference + remembered
    references table), shown to Dylan first.

## Year-end rollover + server region — signed off by Dylan 2 Dec 2026

From the app review (2 Dec 2026), Dylan: "ok proceed" with the two
urgent items.

1. **New year page** (Accounting > Settings > New year): from 1 January,
   for the new year: set each class's monthly fee, move each class up
   (or mark it leaving: exit date 31 Dec), optionally charge an annual
   re-registration fee to returning children, preview, then create the
   year's fees for every enrolled child (same generator as enrolment;
   credit applied; safe to run twice). Runs from 1 January only, because
   all of a year's months count as outstanding as soon as they exist
   (same as enrolling a child in January). Banner on the Accounting
   dashboard while children have no fees for the year.
2. **Balance brought forward** on statements: unpaid charges from
   earlier years shown as one line and included in the totals (PDF,
   reminder attachments, backup, Claude's get_statement).
3. **Server region**: Vercel functions in Frankfurt (fra1), next to the
   Render database (was Washington DC).

No schema change.

## Stationery — signed off by Dylan 2 Dec 2026

Dylan: "a stationery section... not just for admins but also for
teachers". Each year parents either pay the stationery fee (R850 for
2027) or bring the items on the class list; parents don't bring
everything at once and later dispute what they brought.

Decisions (Dylan, 2 Dec 2026): choosing the fee adds a one-time
"Stationery <year>" charge to the child's account (payments, receipts,
reminders as usual); teachers see Paid / Not paid only, never amounts;
items are recorded per drop-off (tick items, quantity, brand, one or
more photos, dated, who recorded it); a "still missing" list per class
plus an email to the parent listing the exact items, sent only after an
admin confirms. Teachers: own class, record choices and drop-offs, edit
the list's items; office sets the fee, emails parents, deletes a
drop-off made by mistake (admin). Needs a migration (shown first).

## Parked (do not build without explicit sign-off)

Upload-and-edit any PDF (Adobe-style), AI reading of handwritten forms,
import from backup, sending from a school's own Gmail, any WhatsApp
integration. (Printed-document OCR moved to "Document scanning" above.)

## Open decisions (see project doc for full list — ask before assuming)

1. Exits: inside Admissions only (not also broken out in Accounting) —
   **resolved 2026-09-21.**
2. Mid-month admission: full month regardless of admission date, no
   pro-rata, no separate registration fee — **resolved 2026-09-21**
   (matches existing financialPlan.ts behavior; no code change needed).
3. Default mode on login: last-used mode, per user.
4. Receptionist: new role (as scoped in Phase 1) — confirmed, not a
   Manager preset.
5. Ethnicity: dropped entirely, no field or chart — **resolved
   2026-09-21.**
6. Form templates: enrolment, re-registration, indemnity, plus
   medical/allergy information, photo/media consent, emergency
   contact/pickup authorization, and fee agreement/payment mandate —
   **resolved 2026-09-21** (7 total, not 5 — Dylan picked all four
   options offered instead of two).
8. Bring-your-own PDF: form builder + hand-recreating first schools'
   forms, not Adobe-style editing — confirmed approach.
9. Privacy wording: "processed only on the school's instructions"
   replaces "Crechely can't access it" — confirmed, use this wording
   anywhere the old phrasing appears.
10. Absence notifications: email only to start — confirmed.
11. Categories are a flat list, no hierarchy — confirmed (see Phase 1).

## Phase 2 gate — explicitly skipped 2026-09-21

Phase 0's gate (Paystack live + a paying school, or several prospects
asking for enrolment) was NOT confirmed met. Dylan chose to start Phase 2
anyway rather than wait — his call, recorded here so it's not mistaken
for the gate having actually been cleared.
