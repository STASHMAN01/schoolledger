// Claude connector: everything an owner/admin can do in Crechely, as a
// catalogue of actions (Dylan, 1 Dec 2026: "everything an admin can do, I
// want Claude to be able to do"). Each action runs the app's own API route
// in-process (callRoute.ts), so rules, permissions and the activity log
// are exactly the app's.
//
// Decisions (Dylan, 1 Dec 2026):
// - Every change needs the user's OK first (confirmedByUser), emails to
//   parents/staff included.
// - Deleting children, classes and payments stays in the app: Dylan chose
//   "request only, approvals stay in the app", but since 4 Oct 2026 a
//   deletion request executes at once (no second approval), so it isn't
//   offered here at all. Smaller deletes (a document, an event, a
//   guardian...) after the user's OK. Restoring from Trash is OK.
// - Team management is in (with the user's OK).
// - Not here: approving deletions, the school's own Crechely subscription
//   (billing), deleting the school, the backup download, revealing full ID
//   numbers, and teacher-only actions (recording classwork, submitting
//   lesson plans, acknowledging tasks).

import { z } from "zod";
import { categorySchema, childCareSchema, childProfileSchema, childSchema, createInviteSchema, deletionRequestSchema, eventSchema, guardianSchema, guardianUpdateSchema, organizationProfileSchema, paymentTypeSchema, reminderTemplateSchema, approveNewApplicantSchema, attendanceRegisterSchema, attendanceNotifySchema } from "@/lib/validation";
import { requiredDocumentsSchema } from "@/lib/documents";
import { dailySummarySchema } from "@/lib/dailySummary";
import { reportCreateSchema, reportUpdateSchema } from "@/lib/reports";
import { doseSchema, medicineCreateSchema, medicineReturnSchema } from "@/lib/medicine";
import { lessonPlanPutSchema, lessonPlanReviewSchema, lessonThemeSchema } from "@/lib/lessonPlan";
import { taskCreateSchema } from "@/lib/teacherTasks";
import { createProfileSchema } from "@/lib/profiles";
import { FORM_TYPES } from "@/lib/forms/types";
import type { RouteHandler } from "./callRoute";

import * as applyLink from "@/app/api/organizations/[organizationId]/apply-link/route";
import * as attAbsent from "@/app/api/organizations/[organizationId]/attendance/absent/route";
import * as attNotify from "@/app/api/organizations/[organizationId]/attendance/notify/route";
import * as attMonth from "@/app/api/organizations/[organizationId]/attendance/register/month/route";
import * as attRegister from "@/app/api/organizations/[organizationId]/attendance/register/route";
import * as attSummary from "@/app/api/organizations/[organizationId]/attendance/summary/route";
import * as audit from "@/app/api/organizations/[organizationId]/audit/route";
import * as catRestore from "@/app/api/organizations/[organizationId]/categories/[categoryId]/restore/route";
import * as catOne from "@/app/api/organizations/[organizationId]/categories/[categoryId]/route";
import * as cats from "@/app/api/organizations/[organizationId]/categories/route";
import * as docOne from "@/app/api/organizations/[organizationId]/children/[childId]/documents/[documentId]/route";
import * as childDocs from "@/app/api/organizations/[organizationId]/children/[childId]/documents/route";
import * as childForms from "@/app/api/organizations/[organizationId]/children/[childId]/forms/route";
import * as billingContact from "@/app/api/organizations/[organizationId]/children/[childId]/guardians/[guardianId]/billing-contact/route";
import * as guardianOne from "@/app/api/organizations/[organizationId]/children/[childId]/guardians/[guardianId]/route";
import * as guardians from "@/app/api/organizations/[organizationId]/children/[childId]/guardians/route";
import * as formLinks from "@/app/api/organizations/[organizationId]/children/[childId]/parent-form-links/route";
import * as childRestore from "@/app/api/organizations/[organizationId]/children/[childId]/restore/route";
import * as childOne from "@/app/api/organizations/[organizationId]/children/[childId]/route";
import * as classworkOne from "@/app/api/organizations/[organizationId]/classwork/[entryId]/route";
import * as dailySummary from "@/app/api/organizations/[organizationId]/daily-summary/route";
import * as dashboard from "@/app/api/organizations/[organizationId]/dashboard/route";
import * as delReqOne from "@/app/api/organizations/[organizationId]/deletion-requests/[requestId]/route";
import * as delReqs from "@/app/api/organizations/[organizationId]/deletion-requests/route";
import * as docsMissing from "@/app/api/organizations/[organizationId]/documents/missing/route";
import * as docsSettings from "@/app/api/organizations/[organizationId]/documents/settings/route";
import * as eventChild from "@/app/api/organizations/[organizationId]/events/[eventId]/children/[childId]/route";
import * as eventOne from "@/app/api/organizations/[organizationId]/events/[eventId]/route";
import * as events from "@/app/api/organizations/[organizationId]/events/route";
import * as eventsUpcoming from "@/app/api/organizations/[organizationId]/events/upcoming/route";
import * as files from "@/app/api/organizations/[organizationId]/files/route";
import * as holiday from "@/app/api/organizations/[organizationId]/holiday-mode/route";
import * as inviteRevoke from "@/app/api/organizations/[organizationId]/invites/[inviteId]/revoke/route";
import * as invites from "@/app/api/organizations/[organizationId]/invites/route";
import * as lpPending from "@/app/api/organizations/[organizationId]/lesson-plans/pending/route";
import * as lpReview from "@/app/api/organizations/[organizationId]/lesson-plans/review/route";
import * as lessonPlans from "@/app/api/organizations/[organizationId]/lesson-plans/route";
import * as themeOne from "@/app/api/organizations/[organizationId]/lesson-themes/[themeId]/route";
import * as themes from "@/app/api/organizations/[organizationId]/lesson-themes/route";
import * as medDose from "@/app/api/organizations/[organizationId]/medicine/[recordId]/dose/route";
import * as medReturn from "@/app/api/organizations/[organizationId]/medicine/[recordId]/return/route";
import * as medicine from "@/app/api/organizations/[organizationId]/medicine/route";
import * as memberOne from "@/app/api/organizations/[organizationId]/members/[membershipId]/route";
import * as subApprove from "@/app/api/organizations/[organizationId]/parent-submissions/[submissionId]/approve/route";
import * as subReject from "@/app/api/organizations/[organizationId]/parent-submissions/[submissionId]/reject/route";
import * as subOne from "@/app/api/organizations/[organizationId]/parent-submissions/[submissionId]/route";
import * as subs from "@/app/api/organizations/[organizationId]/parent-submissions/route";
import * as ptOne from "@/app/api/organizations/[organizationId]/payment-types/[paymentTypeId]/route";
import * as paymentTypes from "@/app/api/organizations/[organizationId]/payment-types/route";
import * as profile from "@/app/api/organizations/[organizationId]/profile/route";
import * as tabletOne from "@/app/api/organizations/[organizationId]/profiles/[membershipId]/route";
import * as tablets from "@/app/api/organizations/[organizationId]/profiles/route";
import * as newYear from "@/app/api/organizations/[organizationId]/new-year/route";
import * as markSent from "@/app/api/organizations/[organizationId]/reminders/[childId]/mark-sent/route";
import * as remindersAuto from "@/app/api/organizations/[organizationId]/reminders/auto/route";
import * as reminders from "@/app/api/organizations/[organizationId]/reminders/route";
import * as sendAll from "@/app/api/organizations/[organizationId]/reminders/send-all/route";
import * as remTemplate from "@/app/api/organizations/[organizationId]/reminders/template/route";
import * as reportOne from "@/app/api/organizations/[organizationId]/reports/[reportId]/route";
import * as reports from "@/app/api/organizations/[organizationId]/reports/route";
import * as schedule from "@/app/api/organizations/[organizationId]/schedule/route";
import * as staff from "@/app/api/organizations/[organizationId]/staff/route";
import * as taskOne from "@/app/api/organizations/[organizationId]/tasks/[taskId]/route";
import * as tasks from "@/app/api/organizations/[organizationId]/tasks/route";
import * as todos from "@/app/api/organizations/[organizationId]/todos/route";
import * as trashRestore from "@/app/api/organizations/[organizationId]/trash/restore/route";
import * as trash from "@/app/api/organizations/[organizationId]/trash/route";
import * as stationery from "@/app/api/organizations/[organizationId]/stationery/route";
import * as stationeryChild from "@/app/api/organizations/[organizationId]/stationery/children/[childId]/route";
import * as stationeryChoice from "@/app/api/organizations/[organizationId]/stationery/children/[childId]/choice/route";
import * as stationeryDrop from "@/app/api/organizations/[organizationId]/stationery/children/[childId]/deliveries/route";
import * as stationeryRemind from "@/app/api/organizations/[organizationId]/stationery/remind/route";
import * as whatsapp from "@/app/api/organizations/[organizationId]/whatsapp-checks/route";

export type ActionKind =
  | "read" // looks only
  | "write" // changes something in Crechely: needs the user's OK
  | "email" // sends email to parents/staff: needs the user's OK
  | "link"; // a file (PDF/CSV): returns a Crechely link, opened while signed in

export type Action = {
  id: string;
  area: "Accounting" | "Children & admissions" | "Classes" | "Centre" | "Stationery" | "Settings & team" | "Trash & deleting";
  title: string;
  kind: ActionKind;
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  route: string; // under /api/organizations/<school>, with {params}
  handler?: RouteHandler;
  query?: Record<string, string>;
  body?: z.ZodType;
  notes?: string;
};

const h = (fn: unknown) => fn as RouteHandler;
const DATE_NOTE = "Dates are YYYY-MM-DD.";
const CENTS_NOTE = "Money fields ending in Cents are in cents (R1 500 = 150000).";

export const ACTIONS: Action[] = [
  // ---------------------------------------------------------------- Accounting
  { id: "dashboard", area: "Accounting", title: "Dashboard totals (both modes)", kind: "read", method: "GET", route: "/dashboard", handler: h(dashboard.GET) },
  { id: "statement_pdf", area: "Accounting", title: "Statement PDF for a child (optionally a joint statement with siblings)", kind: "link", method: "GET", route: "/children/{childId}/statement", query: { year: "e.g. 2026 (default this year)", siblingIds: "comma-separated child ids for a joint statement" } },
  { id: "payments_export", area: "Accounting", title: "Payments spreadsheet (CSV) download", kind: "link", method: "GET", route: "/payments/export", query: { childId: "optional", categoryId: "class id, optional", method: "CASH|EFT|CARD|OTHER, optional" } },
  { id: "list_payment_types", area: "Accounting", title: "List payment types (School Fees, Registration, Uniform...)", kind: "read", method: "GET", route: "/payment-types", handler: h(paymentTypes.GET) },
  { id: "create_payment_type", area: "Accounting", title: "Create a payment type", kind: "write", method: "POST", route: "/payment-types", handler: h(paymentTypes.POST), body: paymentTypeSchema, notes: CENTS_NOTE },
  { id: "update_payment_type", area: "Accounting", title: "Change a payment type", kind: "write", method: "PATCH", route: "/payment-types/{paymentTypeId}", handler: h(ptOne.PATCH), body: paymentTypeSchema.partial(), notes: CENTS_NOTE },
  { id: "remove_payment_type", area: "Accounting", title: "Remove a payment type", kind: "write", method: "DELETE", route: "/payment-types/{paymentTypeId}", handler: h(ptOne.DELETE) },
  { id: "list_events", area: "Accounting", title: "List events (trips, concerts, one-time charges)", kind: "read", method: "GET", route: "/events", handler: h(events.GET) },
  { id: "get_event", area: "Accounting", title: "One event, with the children charged and who has paid", kind: "read", method: "GET", route: "/events/{eventId}", handler: h(eventOne.GET) },
  { id: "upcoming_events", area: "Accounting", title: "Upcoming events", kind: "read", method: "GET", route: "/events/upcoming", handler: h(eventsUpcoming.GET), query: { from: "YYYY-MM-DD, optional" } },
  { id: "create_event", area: "Accounting", title: "Create an event (free, or paid: charges every child in the chosen classes)", kind: "write", method: "POST", route: "/events", handler: h(events.POST), body: eventSchema, notes: `${DATE_NOTE} ${CENTS_NOTE} categoryIds are class ids (list_classes).` },
  { id: "delete_event", area: "Accounting", title: "Delete an event (and its unpaid charges)", kind: "write", method: "DELETE", route: "/events/{eventId}", handler: h(eventOne.DELETE) },
  { id: "remove_child_from_event", area: "Accounting", title: "Take one child off an event (drops their charge)", kind: "write", method: "DELETE", route: "/events/{eventId}/children/{childId}", handler: h(eventChild.DELETE) },
  { id: "new_year_overview", area: "Accounting", title: "New year: classes, fees, how many children have no fees for this year yet (from 1 Jan 2027)", kind: "read", method: "GET", route: "/new-year", handler: h(newYear.GET) },
  { id: "start_new_year", area: "Accounting", title: "Start the year: set class fees, move classes up / mark leaving, optional re-registration fee, create the year's fees for every child", kind: "write", method: "POST", route: "/new-year", handler: h(newYear.POST), notes: 'Body {year, classFees: {classId: cents or null}, moves: {fromClassId: toClassId or "LEAVING"} (only classes that change), reRegistrationCents: cents or null}. Only for the current year, from 1 Jan 2027. Show the user the fees, moves and re-registration first.' },
  { id: "list_reminders", area: "Accounting", title: "Reminders list: who owes, contact details, last reminded", kind: "read", method: "GET", route: "/reminders", handler: h(reminders.GET) },
  { id: "send_reminders_preview", area: "Accounting", title: "Before sending reminders: who would get one", kind: "read", method: "GET", route: "/reminders/send-all", handler: h(sendAll.GET) },
  { id: "send_reminders", area: "Accounting", title: "EMAIL payment reminders (with the statement attached if that's on) to everyone who owes, or to chosen children's parents", kind: "email", method: "POST", route: "/reminders/send-all", handler: h(sendAll.POST), notes: "Body {childIds?: string[]}: leave out to send to everyone who owes. Show the user the list from send_reminders_preview first." },
  { id: "mark_reminder_sent", area: "Accounting", title: "Mark a reminder as sent (e.g. after a WhatsApp or call)", kind: "write", method: "POST", route: "/reminders/{childId}/mark-sent", handler: h(markSent.POST), notes: 'Body {channel?: "whatsapp" | "email" | "manual"}' },
  { id: "get_reminder_settings", area: "Accounting", title: "Automatic reminder settings", kind: "read", method: "GET", route: "/reminders/auto", handler: h(remindersAuto.GET) },
  { id: "update_reminder_settings", area: "Accounting", title: "Change automatic reminders (on/off, days of the month, attach statement)", kind: "write", method: "PUT", route: "/reminders/auto", handler: h(remindersAuto.PUT), notes: "Body {enabled: boolean, days: number[] (1-28, max 8), attachStatement?: boolean}" },
  { id: "get_reminder_template", area: "Accounting", title: "Reminder message wording", kind: "read", method: "GET", route: "/reminders/template", handler: h(remTemplate.GET) },
  { id: "update_reminder_template", area: "Accounting", title: "Change the reminder message wording", kind: "write", method: "PATCH", route: "/reminders/template", handler: h(remTemplate.PATCH), body: reminderTemplateSchema },

  // ------------------------------------------------------ Children & admissions
  { id: "update_child_full", area: "Children & admissions", title: "Change any of a child's details, incl. class, monthly fee override, start/leaving date (fees adjust as in the app)", kind: "write", method: "PATCH", route: "/children/{childId}", handler: h(childOne.PATCH), body: childSchema.partial().merge(childProfileSchema).merge(childCareSchema), query: { preview: '"1" = only show what would change in fees, save nothing' }, notes: `${DATE_NOTE} ${CENTS_NOTE} categoryId = class id. Changing class/fee/dates: run with preview "1" first and show the user.` },
  { id: "archive_child", area: "Children & admissions", title: "Mark a child as left (archive; keeps their records)", kind: "write", method: "DELETE", route: "/children/{childId}", handler: h(childOne.DELETE) },
  { id: "restore_child", area: "Children & admissions", title: "Bring back an archived child", kind: "write", method: "POST", route: "/children/{childId}/restore", handler: h(childRestore.POST) },
  { id: "list_guardians", area: "Children & admissions", title: "A child's parents/guardians", kind: "read", method: "GET", route: "/children/{childId}/guardians", handler: h(guardians.GET) },
  { id: "add_guardian", area: "Children & admissions", title: "Add a parent/guardian to a child", kind: "write", method: "POST", route: "/children/{childId}/guardians", handler: h(guardians.POST), body: guardianSchema },
  { id: "update_guardian", area: "Children & admissions", title: "Change a parent/guardian's details", kind: "write", method: "PATCH", route: "/children/{childId}/guardians/{guardianId}", handler: h(guardianOne.PATCH), body: guardianUpdateSchema },
  { id: "remove_guardian", area: "Children & admissions", title: "Remove a parent/guardian from a child", kind: "write", method: "DELETE", route: "/children/{childId}/guardians/{guardianId}", handler: h(guardianOne.DELETE) },
  { id: "set_billing_contact", area: "Children & admissions", title: "Make a guardian the billing contact (gets statements and reminders)", kind: "write", method: "POST", route: "/children/{childId}/guardians/{guardianId}/billing-contact", handler: h(billingContact.POST) },
  { id: "list_child_documents", area: "Children & admissions", title: "A child's documents and which required ones are missing", kind: "read", method: "GET", route: "/children/{childId}/documents", handler: h(childDocs.GET) },
  { id: "link_document_to_guardian", area: "Children & admissions", title: "Say whose ID a stored parent ID document is", kind: "write", method: "PATCH", route: "/children/{childId}/documents/{documentId}", handler: h(docOne.PATCH), notes: "Body {guardianId}" },
  { id: "delete_document", area: "Children & admissions", title: "Delete one of a child's documents", kind: "write", method: "DELETE", route: "/children/{childId}/documents/{documentId}", handler: h(docOne.DELETE) },
  { id: "missing_documents", area: "Children & admissions", title: "Every child still missing a required document", kind: "read", method: "GET", route: "/documents/missing", handler: h(docsMissing.GET) },
  { id: "get_required_documents", area: "Children & admissions", title: "Which documents the school requires", kind: "read", method: "GET", route: "/documents/settings", handler: h(docsSettings.GET) },
  { id: "set_required_documents", area: "Children & admissions", title: "Change which documents the school requires", kind: "write", method: "PUT", route: "/documents/settings", handler: h(docsSettings.PUT), body: requiredDocumentsSchema },
  { id: "list_child_forms", area: "Children & admissions", title: "Forms generated for a child (enrolment, indemnity, medical...)", kind: "read", method: "GET", route: "/children/{childId}/forms", handler: h(childForms.GET) },
  { id: "generate_child_form", area: "Children & admissions", title: "Generate a filled-in form PDF for a child", kind: "write", method: "POST", route: "/children/{childId}/forms", handler: h(childForms.POST), notes: `Body {formType}: ${FORM_TYPES.join(", ")}` },
  { id: "blank_form", area: "Children & admissions", title: "Blank form PDF to print", kind: "link", method: "GET", route: "/forms/blank", query: { formType: FORM_TYPES.join(", ") } },
  { id: "list_parent_form_links", area: "Children & admissions", title: "Online form links sent to a child's parents", kind: "read", method: "GET", route: "/children/{childId}/parent-form-links", handler: h(formLinks.GET) },
  { id: "send_parent_form_link", area: "Children & admissions", title: "Create an online form link for a child's parent to fill in missing details (optionally EMAILED to the billing contact)", kind: "email", method: "POST", route: "/children/{childId}/parent-form-links", handler: h(formLinks.POST), notes: "Body {sendEmail?: boolean} — without sendEmail the link is returned for the user to share." },
  { id: "get_apply_link", area: "Children & admissions", title: "The school's public apply link for new families", kind: "read", method: "GET", route: "/apply-link", handler: h(applyLink.GET) },
  { id: "new_apply_link", area: "Children & admissions", title: "Make a new apply link (the old one stops working)", kind: "write", method: "POST", route: "/apply-link", handler: h(applyLink.POST) },
  { id: "list_applications", area: "Children & admissions", title: "Online applications and parent updates waiting for review", kind: "read", method: "GET", route: "/parent-submissions", handler: h(subs.GET), query: { status: "PENDING (default), APPROVED or REJECTED" } },
  { id: "get_application", area: "Children & admissions", title: "One application/parent update in full", kind: "read", method: "GET", route: "/parent-submissions/{submissionId}", handler: h(subOne.GET) },
  { id: "approve_application", area: "Children & admissions", title: "Approve an application (enrols the child) or a parent update (applies it)", kind: "write", method: "POST", route: "/parent-submissions/{submissionId}/approve", handler: h(subApprove.POST), body: approveNewApplicantSchema },
  { id: "reject_application", area: "Children & admissions", title: "Reject an application/parent update", kind: "write", method: "POST", route: "/parent-submissions/{submissionId}/reject", handler: h(subReject.POST), notes: "Body {reviewNotes?: string}" },
  { id: "whatsapp_group_checks", area: "Children & admissions", title: "Which parents are in the class WhatsApp group (checklist)", kind: "read", method: "GET", route: "/whatsapp-checks", handler: h(whatsapp.GET), query: { categoryId: "class id" } },
  { id: "set_whatsapp_group_check", area: "Children & admissions", title: "Tick/untick a parent as added to the class WhatsApp group", kind: "write", method: "POST", route: "/whatsapp-checks", handler: h(whatsapp.POST), notes: "Body {childId, categoryId, added: boolean}" },

  // -------------------------------------------------------------------- Classes
  { id: "list_classes_full", area: "Classes", title: "Classes with fees and age ranges", kind: "read", method: "GET", route: "/categories", handler: h(cats.GET) },
  { id: "create_class", area: "Classes", title: "Create a class", kind: "write", method: "POST", route: "/categories", handler: h(cats.POST), body: categorySchema, notes: CENTS_NOTE },
  { id: "update_class", area: "Classes", title: "Change a class (name, monthly fee, ages)", kind: "write", method: "PATCH", route: "/categories/{categoryId}", handler: h(catOne.PATCH), body: categorySchema.partial(), notes: CENTS_NOTE },
  { id: "archive_class", area: "Classes", title: "Archive a class", kind: "write", method: "DELETE", route: "/categories/{categoryId}", handler: h(catOne.DELETE) },
  { id: "restore_class", area: "Classes", title: "Bring back an archived class", kind: "write", method: "POST", route: "/categories/{categoryId}/restore", handler: h(catRestore.POST) },
  { id: "get_schedule", area: "Classes", title: "A class's daily routine/schedule", kind: "read", method: "GET", route: "/schedule", handler: h(schedule.GET), query: { categoryId: "class id" } },
  { id: "set_schedule", area: "Classes", title: "Replace a class's routine/schedule", kind: "write", method: "PUT", route: "/schedule", handler: h(schedule.PUT), notes: 'Body {categoryId, items: [{dayOfWeek (0=Sun..6=Sat), startTime "08:00", endTime?, activity, notes?}]} — replaces the whole schedule: send every item, get_schedule first.' },
  { id: "get_lesson_plans", area: "Classes", title: "A class's lesson plans for a week", kind: "read", method: "GET", route: "/lesson-plans", handler: h(lessonPlans.GET), query: { categoryId: "class id", weekStart: "Monday, YYYY-MM-DD" } },
  { id: "set_lesson_plans", area: "Classes", title: "Write/replace lesson plans", kind: "write", method: "PUT", route: "/lesson-plans", handler: h(lessonPlans.PUT), body: lessonPlanPutSchema, notes: DATE_NOTE },
  { id: "lesson_plans_to_review", area: "Classes", title: "Lesson plans teachers submitted, waiting for review", kind: "read", method: "GET", route: "/lesson-plans/pending", handler: h(lpPending.GET) },
  { id: "review_lesson_plan", area: "Classes", title: "Approve or send back a submitted lesson plan", kind: "write", method: "POST", route: "/lesson-plans/review", handler: h(lpReview.POST), body: lessonPlanReviewSchema },
  { id: "list_lesson_themes", area: "Classes", title: "Lesson themes", kind: "read", method: "GET", route: "/lesson-themes", handler: h(themes.GET) },
  { id: "create_lesson_theme", area: "Classes", title: "Create a lesson theme", kind: "write", method: "POST", route: "/lesson-themes", handler: h(themes.POST), body: lessonThemeSchema, notes: DATE_NOTE },
  { id: "update_lesson_theme", area: "Classes", title: "Change a lesson theme", kind: "write", method: "PATCH", route: "/lesson-themes/{themeId}", handler: h(themeOne.PATCH), body: lessonThemeSchema, notes: DATE_NOTE },
  { id: "delete_lesson_theme", area: "Classes", title: "Delete a lesson theme", kind: "write", method: "DELETE", route: "/lesson-themes/{themeId}", handler: h(themeOne.DELETE), query: { days: '"keep" or "delete" its lesson plan days' } },
  { id: "list_tasks", area: "Classes", title: "Tasks given to classes/teachers", kind: "read", method: "GET", route: "/tasks", handler: h(tasks.GET) },
  { id: "create_task", area: "Classes", title: "Give a class/teacher a task (they get a notification)", kind: "write", method: "POST", route: "/tasks", handler: h(tasks.POST), body: taskCreateSchema, notes: DATE_NOTE },
  { id: "delete_task", area: "Classes", title: "Delete a task", kind: "write", method: "DELETE", route: "/tasks/{taskId}", handler: h(taskOne.DELETE) },
  { id: "delete_classwork", area: "Classes", title: "Delete a classwork entry (and its photos)", kind: "write", method: "DELETE", route: "/classwork/{entryId}", handler: h(classworkOne.DELETE) },

  // --------------------------------------------------------------------- Centre
  { id: "attendance_register", area: "Centre", title: "A class's register for a day", kind: "read", method: "GET", route: "/attendance/register", handler: h(attRegister.GET), query: { categoryId: "class id", date: "YYYY-MM-DD" } },
  { id: "take_attendance", area: "Centre", title: "Mark children present/absent", kind: "write", method: "POST", route: "/attendance/register", handler: h(attRegister.POST), body: attendanceRegisterSchema, notes: DATE_NOTE },
  { id: "attendance_month", area: "Centre", title: "A class's register for a month", kind: "read", method: "GET", route: "/attendance/register/month", handler: h(attMonth.GET), query: { categoryId: "class id", month: "YYYY-MM" } },
  { id: "attendance_register_pdf", area: "Centre", title: "Monthly register PDF", kind: "link", method: "GET", route: "/attendance/register/pdf", query: { categoryId: "class id", month: "YYYY-MM" } },
  { id: "attendance_summary", area: "Centre", title: "Attendance totals for a day", kind: "read", method: "GET", route: "/attendance/summary", handler: h(attSummary.GET), query: { date: "YYYY-MM-DD", categoryId: "optional" } },
  { id: "absent_children", area: "Centre", title: "Absent children and whether their parents were told", kind: "read", method: "GET", route: "/attendance/absent", handler: h(attAbsent.GET), query: { date: "YYYY-MM-DD", categoryId: "optional" } },
  { id: "notify_absent_parents", area: "Centre", title: "EMAIL absent children's parents", kind: "email", method: "POST", route: "/attendance/notify", handler: h(attNotify.POST), body: attendanceNotifySchema },
  { id: "get_daily_report", area: "Centre", title: "End-of-day reports for a date", kind: "read", method: "GET", route: "/daily-summary", handler: h(dailySummary.GET), query: { date: "YYYY-MM-DD" } },
  { id: "submit_daily_report", area: "Centre", title: "Submit a class's end-of-day report", kind: "write", method: "POST", route: "/daily-summary", handler: h(dailySummary.POST), body: dailySummarySchema },
  { id: "list_reports", area: "Centre", title: "Incident, academic and disciplinary reports", kind: "read", method: "GET", route: "/reports", handler: h(reports.GET), query: { type: "INCIDENT|ACADEMIC|DISCIPLINARY", childId: "", categoryId: "", date: "YYYY-MM-DD" } },
  { id: "get_report", area: "Centre", title: "One report", kind: "read", method: "GET", route: "/reports/{reportId}", handler: h(reportOne.GET) },
  { id: "create_report", area: "Centre", title: "Write an incident/academic/disciplinary report", kind: "write", method: "POST", route: "/reports", handler: h(reports.POST), body: reportCreateSchema },
  { id: "update_report", area: "Centre", title: "Change a report", kind: "write", method: "PATCH", route: "/reports/{reportId}", handler: h(reportOne.PATCH), body: reportUpdateSchema },
  { id: "delete_report", area: "Centre", title: "Delete a report", kind: "write", method: "DELETE", route: "/reports/{reportId}", handler: h(reportOne.DELETE) },
  { id: "report_pdf", area: "Centre", title: "Report PDF", kind: "link", method: "GET", route: "/reports/{reportId}/pdf" },
  { id: "list_medicine", area: "Centre", title: "Medicine records", kind: "read", method: "GET", route: "/medicine", handler: h(medicine.GET), query: { categoryId: "", date: "YYYY-MM-DD" } },
  { id: "create_medicine_record", area: "Centre", title: "Add a medicine record (parent's instructions)", kind: "write", method: "POST", route: "/medicine", handler: h(medicine.POST), body: medicineCreateSchema, notes: `${DATE_NOTE} The parent signs on the device in the app.` },
  { id: "record_medicine_dose", area: "Centre", title: "Record a dose given (or refused/missed)", kind: "write", method: "POST", route: "/medicine/{recordId}/dose", handler: h(medDose.POST), body: doseSchema },
  { id: "return_medicine", area: "Centre", title: "Mark medicine returned to the parent", kind: "write", method: "POST", route: "/medicine/{recordId}/return", handler: h(medReturn.POST), body: medicineReturnSchema },
  { id: "medicine_pdf", area: "Centre", title: "Medicine record PDF", kind: "link", method: "GET", route: "/medicine/{recordId}/pdf" },
  { id: "todos", area: "Centre", title: "Today's to-do list", kind: "read", method: "GET", route: "/todos", handler: h(todos.GET), query: { date: "YYYY-MM-DD", mode: "centre|accounting" } },
  { id: "list_files", area: "Centre", title: "Files (statements, forms, documents, photos) by folder", kind: "read", method: "GET", route: "/files", handler: h(files.GET) },
  { id: "get_holiday_mode", area: "Centre", title: "Holiday mode (tablet alarms and daily alerts off)", kind: "read", method: "GET", route: "/holiday-mode", handler: h(holiday.GET) },
  { id: "set_holiday_mode", area: "Centre", title: "Switch holiday mode on/off", kind: "write", method: "PUT", route: "/holiday-mode", handler: h(holiday.PUT), notes: "Body {on: boolean, until?: YYYY-MM-DD reopening date or null}" },

  // ----------------------------------------------------------------- Stationery
  { id: "stationery_class", area: "Stationery", title: "A class's stationery list for a year, and each child: fee or items, fee paid?, items complete, drop-offs", kind: "read", method: "GET", route: "/stationery", handler: h(stationery.GET), query: { categoryId: "class id", year: "e.g. 2027" } },
  { id: "save_stationery_list", area: "Stationery", title: "Create or replace a class's stationery list (items, quantities, brands) and the fee", kind: "write", method: "PUT", route: "/stationery", handler: h(stationery.PUT), notes: "Body {categoryId, year, feeCents? (R850 = 85000), notes?, items: [{id? (keep to update an existing item), name, quantity, notes? (brand/size)}]}. Replaces the list: send every item (stationery_class first); items left out are taken off (earlier drop-offs keep them)." },
  { id: "stationery_child", area: "Stationery", title: "One child's stationery: choice, fee status, each item brought/needed, every drop-off with photos", kind: "read", method: "GET", route: "/stationery/children/{childId}", handler: h(stationeryChild.GET), query: { year: "e.g. 2027" } },
  { id: "set_stationery_choice", area: "Stationery", title: "Record whether a child's parents pay the stationery fee (adds the charge to their account) or bring the items", kind: "write", method: "PUT", route: "/stationery/children/{childId}/choice", handler: h(stationeryChoice.PUT), notes: 'Body {year, option: "FEE" | "ITEMS"}. Switching from FEE to ITEMS cancels the charge if nothing was paid towards it.' },
  { id: "record_stationery_dropoff", area: "Stationery", title: "Record items a parent brought in (photos are added on the page or via an upload link)", kind: "write", method: "POST", route: "/stationery/children/{childId}/deliveries", handler: h(stationeryDrop.POST), notes: "Body {year, date? YYYY-MM-DD (default today), note?, lines: [{itemId (from stationery_child), quantity, note? (brand)}]}" },
  { id: "stationery_missing", area: "Stationery", title: "Children still missing stationery items in a class", kind: "read", method: "GET", route: "/stationery/remind", handler: h(stationeryRemind.GET), query: { categoryId: "class id", year: "e.g. 2027" } },
  { id: "email_stationery_missing", area: "Stationery", title: "EMAIL parents the exact stationery items still missing", kind: "email", method: "POST", route: "/stationery/remind", handler: h(stationeryRemind.POST), notes: "Body {categoryId, year, childIds?} — show the user stationery_missing first." },

  // ------------------------------------------------------------ Settings & team
  { id: "get_school_profile", area: "Settings & team", title: "School details (name, address, contact, bank details)", kind: "read", method: "GET", route: "/profile", handler: h(profile.GET) },
  { id: "update_school_profile", area: "Settings & team", title: "Change school details", kind: "write", method: "PATCH", route: "/profile", handler: h(profile.PATCH), body: organizationProfileSchema, notes: "Replaces the whole profile: call get_school_profile first and send EVERY field back with your change (a field left out is cleared). Exception: leave bankAccountNumber out to keep it (the one shown is masked); logo and letterhead are kept." },
  { id: "list_staff", area: "Settings & team", title: "Staff and class teachers", kind: "read", method: "GET", route: "/staff", handler: h(staff.GET) },
  { id: "list_invites", area: "Settings & team", title: "Team members and pending invites", kind: "read", method: "GET", route: "/invites", handler: h(invites.GET) },
  { id: "invite_staff", area: "Settings & team", title: "EMAIL an invite to a new team member", kind: "email", method: "POST", route: "/invites", handler: h(invites.POST), body: createInviteSchema },
  { id: "revoke_invite", area: "Settings & team", title: "Cancel a pending invite", kind: "write", method: "POST", route: "/invites/{inviteId}/revoke", handler: h(inviteRevoke.POST) },
  { id: "update_member", area: "Settings & team", title: "Change a team member's role, permissions or class", kind: "write", method: "PATCH", route: "/members/{membershipId}", handler: h(memberOne.PATCH), notes: "Body {role?: ADMIN|ACCOUNTANT|MANAGER|VIEWER|TEACHER|RECEPTIONIST, effectivePermissions?: Permission[], assignedCategoryId?: class id or null}" },
  { id: "create_class_tablet", area: "Settings & team", title: "Create a class tablet login", kind: "write", method: "POST", route: "/profiles", handler: h(tablets.POST), body: createProfileSchema },
  { id: "class_tablet_action", area: "Settings & team", title: "Reset a class tablet's password, or sign it out", kind: "write", method: "PATCH", route: "/profiles/{membershipId}", handler: h(tabletOne.PATCH), notes: 'Body {action: "reset-password", password} or {action: "sign-out"}' },
  { id: "remove_class_tablet", area: "Settings & team", title: "Remove a class tablet login", kind: "write", method: "DELETE", route: "/profiles/{membershipId}", handler: h(tabletOne.DELETE) },
  { id: "activity_log", area: "Settings & team", title: "Activity log (who did what)", kind: "read", method: "GET", route: "/audit", handler: h(audit.GET), query: { since: "ISO date", userId: "", entityTypes: "comma-separated", cursor: "for the next page" } },

  // ----------------------------------------------------------- Trash & deleting
  { id: "list_deletion_requests", area: "Trash & deleting", title: "Deletions (deleting children, classes and payments is done in the app, not here)", kind: "read", method: "GET", route: "/deletion-requests", handler: h(delReqs.GET) },
  { id: "cancel_deletion_request", area: "Trash & deleting", title: "Cancel a deletion request", kind: "write", method: "DELETE", route: "/deletion-requests/{requestId}", handler: h(delReqOne.DELETE) },
  { id: "list_trash", area: "Trash & deleting", title: "Trash (deleted children, classes, payments for 30 days)", kind: "read", method: "GET", route: "/trash", handler: h(trash.GET) },
  { id: "restore_from_trash", area: "Trash & deleting", title: "Restore something from Trash", kind: "write", method: "POST", route: "/trash/restore", handler: h(trashRestore.POST), body: deletionRequestSchema },
];

export function findAction(id: string): Action | undefined {
  return ACTIONS.find((a) => a.id === id);
}

/** JSON schema of an action's body, for describe_action (null if documented in notes only). */
export function bodyJsonSchema(action: Action): Record<string, unknown> | null {
  if (!action.body) return null;
  try {
    const schema = z.toJSONSchema(action.body, { io: "input", unrepresentable: "any" }) as Record<string, unknown>;
    delete schema.$schema;
    // Images are never sent through the connector (upload links instead).
    const props = schema.properties as Record<string, unknown> | undefined;
    if (props) for (const k of ["photoImage", "logoImage", "letterheadImage", "signatureImage", "file"]) delete props[k];
    return JSON.parse(JSON.stringify(schema, (k, v) => (k === "pattern" ? undefined : v)));
  } catch {
    return null;
  }
}
