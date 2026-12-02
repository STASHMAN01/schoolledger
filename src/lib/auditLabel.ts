// Turns a raw AuditLog row into the short, human phrase the activity feed
// shows — "Frank recorded a payment", not the raw action string. Kept in
// one place so every surface that renders AuditLog (today: the dashboard
// feed) reads the same way.

type AuditRow = {
  action: string;
  metadata: unknown;
};

function meta(row: AuditRow): Record<string, unknown> {
  return (row.metadata as Record<string, unknown>) ?? {};
}

// Money-free view of an audit row for anyone without VIEW_MONEY (final
// inspection R2): drops every amount/fee/total field from the metadata, and
// the label of payment-related entries (it contains the amount). The
// describeAuditAction() wording already falls back to "a payment" etc.
const MONEY_KEY = /cents|amount|total|fee/i;
export function redactMoneyMetadata<T extends { action: string; metadata: unknown }>(row: T): T {
  if (!row.metadata || typeof row.metadata !== "object") return row;
  const cleaned = Object.fromEntries(
    Object.entries(row.metadata as Record<string, unknown>).filter(
      ([k]) => !MONEY_KEY.test(k) && !(k === "targetLabel" && /payment/i.test(row.action))
    )
  );
  return { ...row, metadata: cleaned };
}

export function describeAuditAction(row: AuditRow): string {
  const m = meta(row);
  switch (row.action) {
    case "connector.connected":
      return `connected ${m.app ?? "an app"} (Claude connector)`;
    case "stationery.listSaved":
      return `saved a ${m.year ?? ""} stationery list`.replace("  ", " ");
    case "stationery.choseFee":
      return `recorded that ${m.name ?? "a child"} pays the stationery fee`;
    case "stationery.choseItems":
      return `recorded that ${m.name ?? "a child"} brings stationery items`;
    case "stationery.dropOff":
      return `recorded stationery brought in for ${m.name ?? "a child"}`;
    case "stationery.dropOffDeleted":
      return `deleted a stationery drop-off for ${m.name ?? "a child"}`;
    case "stationery.remindersSent":
      return `emailed parents about missing stationery (${m.class ?? "a class"})`;
    case "newYear.run":
      return `started ${m.year ?? "the new year"}`;
    case "connector.directUpload":
      return "uploaded a document through a direct upload link from Claude";
    case "connector.disconnected":
      return "disconnected a Claude connection";
    case "connector.switchedOn":
      return "switched the Claude connector on";
    case "connector.switchedOff":
      return "switched the Claude connector off";
    case "organization.created":
      return "created the school account";
    case "category.created":
      return `added class "${m.name ?? ""}"`;
    case "category.updated":
      return "updated a class";
    case "category.archived":
      return "archived a class";
    case "category.restored":
      return "restored a class";
    case "child.created":
      return `added ${m.name ?? "a child"}`;
    case "child.updated":
      return "updated a child's details";
    case "child.archived":
      return "archived a child";
    case "child.restored":
      return "restored a child";
    case "guardian.created":
      return `added ${m.firstName ?? "a"} ${m.lastName ?? "guardian"} as a guardian`.trim();
    case "guardian.updated":
      return "updated a guardian's details";
    case "guardian.deleted":
      return "removed a guardian";
    case "child.idNumber.revealed":
      return `viewed a masked ID number`;
    case "child.idNumber.changed":
      return "changed a child's ID number";
    case "child.billingContact.changed":
      return "changed who gets a child's fees and reminders";
    case "child.profile.viewed":
      return typeof m.childName === "string" && m.childName
        ? `opened ${m.childName}'s profile`
        : "opened a child's profile";
    case "form.generated":
      return `generated a ${m.formLabel ?? "form"}`;
    case "form.downloaded":
      return `downloaded a ${m.formLabel ?? "form"}`;
    case "child.document.uploaded":
      return `added ${m.childFirstName ?? "a child"}'s ${String(m.document ?? "document").toLowerCase()}`;
    case "child.document.removed":
      return `removed ${m.childFirstName ?? "a child"}'s ${String(m.document ?? "document").toLowerCase()}`;
    case "holidayMode.on":
      return m.until ? `switched holiday mode on until ${m.until}` : "switched holiday mode on";
    case "holidayMode.off":
      return "switched holiday mode off";
    case "child.document.linked":
      return `linked ${m.childFirstName ?? "a child"}'s ${String(m.document ?? "document").toLowerCase()} to ${m.guardian ?? "a parent"}`;
    case "child.document.parentUploaded":
      return `a parent uploaded ${m.childFirstName ?? "a child"}'s ${String(m.document ?? "document").toLowerCase()}`;
    case "documents.requirementsUpdated":
      return "changed which documents are required";
    case "parentFormLink.created":
      return `sent a parent enrolment-form link`;
    case "parentSubmission.submitted":
      return `a parent submitted an enrolment form for review`;
    case "parentSubmission.viewed":
      return `reviewed a parent's submitted enrolment form`;
    case "parentSubmission.approved":
      return `approved a parent's submitted enrolment form`;
    case "parentSubmission.newApplicant":
      return `a new family applied online`;
    case "parentSubmission.newApplicantApproved":
      return `approved a new family's application and enrolled ${m.name ?? "their child"}${m.className ? ` in ${m.className}` : ""}`;
    case "applyLink.created":
      return "created the school's online application link";
    case "applyLink.regenerated":
      return "replaced the school's online application link (the old one no longer works)";
    case "parentSubmission.rejected":
      return `rejected a parent's submitted enrolment form`;
    case "attendance.marked": {
      const className = typeof m.className === "string" ? m.className : "a class";
      const present = typeof m.presentCount === "number" ? m.presentCount : 0;
      const absent = typeof m.absentCount === "number" ? m.absentCount : 0;
      return `marked attendance for ${className} — ${present} present, ${absent} absent`;
    }
    case "attendance.absentParentsNotified": {
      const count = typeof m.notifiedCount === "number" ? m.notifiedCount : 0;
      return `emailed ${count} absent ${count === 1 ? "parent" : "parents"} for today`;
    }
    case "schedule.updated": {
      const className = typeof m.className === "string" ? m.className : "a class";
      return `updated the ${className} routine`;
    }
    case "schedule.acknowledged": {
      const className = typeof m.className === "string" ? m.className : "their class";
      return `saw the updated ${className} routine`;
    }
    case "export.downloaded":
      return `downloaded a full data backup`;
    case "children.imported": {
      const count = typeof m.created === "number" ? m.created : 0;
      const failed = typeof m.failed === "number" && m.failed > 0 ? ` (${m.failed} row${m.failed === 1 ? "" : "s"} skipped)` : "";
      return `imported ${count} ${count === 1 ? "child" : "children"} from a CSV${failed}`;
    }
    case "paymentType.created":
      return `added payment type "${m.name ?? ""}"`;
    case "paymentType.updated":
      return "updated a payment type";
    case "paymentType.deactivated":
      return "deactivated a payment type";
    case "payment.recorded": {
      const amount =
        typeof m.amountCents === "number" ? `R${(m.amountCents / 100).toFixed(2)}` : "a payment";
      const receipt = m.receiptNumber ? ` (${m.receiptNumber})` : "";
      const via = m.via ? ` via ${m.via}` : "";
      return `recorded a payment of ${amount}${receipt}${via}`;
    }
    case "statement.generated":
      return `generated a ${m.year ?? ""} statement`.trim();
    case "invite.created":
      return `invited ${m.email ?? "someone"} as ${m.role ?? "a team member"}`;
    case "dailySummary.submitted":
      return m.anyoneHurt
        ? `sent the ${m.date ?? ""} daily report (a child was hurt${m.incidentReported ? ", incident reported" : ", reason given"})`
        : m.anyoneIll
          ? `sent the ${m.date ?? ""} daily report (a child was unwell)`
          : `sent the ${m.date ?? ""} daily report (nobody hurt)`;
    case "lessonPlan.updated":
      return `updated the lesson plan for ${m.className ?? "a class"} (week of ${m.weekStart ?? ""})`;
    case "task.assigned":
      return `assigned "${m.title ?? "a task"}" to ${m.className ?? "a class"}`;
    case "task.deleted":
      return `took back the task "${m.title ?? ""}" from ${m.className ?? "a class"}`;
    case "task.acknowledged":
      return `opened the task "${m.title ?? ""}"`;
    case "task.completed":
      return `marked the task "${m.title ?? ""}" done`;
    case "lessonPlan.submitted":
      return `submitted ${m.days ?? ""} lesson plan day(s) for review (week of ${m.weekStart ?? ""})`;
    case "lessonPlan.approved":
      return `approved the lesson plan for ${m.className ?? "a class"}`;
    case "lessonPlan.returned":
      return `sent the lesson plan for ${m.className ?? "a class"} back for changes`;
    case "medicine.created":
      return `took in ${m.medicineName ?? "medicine"} for ${m.childFirstName ?? "a child"}${m.signed ? "" : " (not signed yet)"}`;
    case "medicine.signed":
      return `got a parent's signature for ${m.medicineName ?? "medicine"} (${m.childFirstName ?? "a child"})`;
    case "medicine.dose":
      return `recorded ${m.medicineName ?? "medicine"} for ${m.childFirstName ?? "a child"}: ${String(m.outcome ?? "given").toLowerCase().replace("_", " ")}`;
    case "medicine.returned":
      return `handed back ${m.medicineName ?? "medicine"} for ${m.childFirstName ?? "a child"}`;
    case "medicine.pdf_generated":
      return `printed the medicine record for ${m.medicineName ?? "a medicine"}`;
    case "lessonTheme.created":
      return `added the lesson theme "${m.title ?? ""}"`;
    case "lessonTheme.updated":
      return `changed the lesson theme "${m.title ?? ""}"`;
    case "lessonTheme.deleted":
      return `removed the lesson theme "${m.title ?? ""}"`;
    case "lessonPlan.imported":
      return `imported lesson plans (${m.themes ?? 0} theme${m.themes === 1 ? "" : "s"}, ${m.days ?? 0} days)`;
    case "classwork.added":
      return `recorded classwork for ${m.date ?? "today"}`;
    case "classwork.deleted":
      return `removed a classwork entry for ${m.className ?? "a class"} (${m.date ?? ""})`;
    case "profile.created":
      return `created the class profile "${m.profileName ?? ""}" (${m.username ?? ""})`;
    case "profile.passwordReset":
      return `reset the password of the class profile "${m.profileName ?? ""}"`;
    case "profile.signedOut":
      return `signed out the class profile "${m.profileName ?? ""}" on every device`;
    case "profile.removed":
      return `removed the class profile "${m.profileName ?? ""}"`;
    case "invite.revoked":
      return "revoked a pending invite";
    case "invite.accepted":
      return "accepted an invite and joined the team";
    case "membership.updated": {
      const prev = m.previousRole ?? "";
      const next = m.newRole ?? "";
      const name = m.memberName ?? "a team member";
      return prev && next && prev !== next
        ? `changed ${name}'s role from ${prev} to ${next}`
        : `updated ${name}'s access`;
    }
    case "billing.subscriptionUpdated":
      return `updated the subscription (${m.status ?? ""})`.trim();
    case "credit.applied":
      return "applied a credit balance";
    case "financialPlan.cancelledAfterExit":
      return "cancelled future charges after a child's exit";
    case "event.created": {
      if (!m.isPaid) return `created event "${m.name ?? ""}" (free)`;
      const count = typeof m.chargedChildCount === "number" ? m.chargedChildCount : 0;
      return `created event "${m.name ?? ""}" (charged ${count} ${count === 1 ? "child" : "children"})`;
    }
    case "event.childRemoved":
      return `removed a child from event "${m.eventName ?? ""}"`;
    case "reminder.sent":
      return `sent a payment reminder to ${m.childName ?? "a parent"}${m.channel && m.channel !== "manual" ? ` (${m.channel})` : ""}`;
    case "category.deletionRequested":
      return `requested deletion of class "${m.targetLabel ?? ""}"`;
    case "child.deletionRequested":
      return `requested deletion of ${m.targetLabel ?? "a child's records"}`;
    case "payment.deletionRequested":
      return `requested deletion of a payment${m.targetLabel ? ` (${m.targetLabel})` : ""}`;
    case "category.deletionApproved":
      return `approved deleting class "${m.targetLabel ?? ""}"`;
    case "child.deletionApproved":
      return `approved deleting ${m.targetLabel ?? "a child's records"}`;
    case "payment.deletionApproved":
      return `approved deleting a payment${m.targetLabel ? ` (${m.targetLabel})` : ""}`;
    case "category.deleted":
      return `deleted class "${m.targetLabel ?? ""}" (approved by ${typeof m.approvalCount === "number" ? m.approvalCount : "2"} admins)`;
    case "child.deleted":
      return `deleted ${m.targetLabel ?? "a child's records"} (approved by ${typeof m.approvalCount === "number" ? m.approvalCount : "2"} admins)`;
    case "payment.deleted":
      return `deleted a payment${m.targetLabel ? `: ${m.targetLabel}` : ""} (approved by ${typeof m.approvalCount === "number" ? m.approvalCount : "2"} admins)`;
    case "category.deletionCancelled":
      return `cancelled a deletion request for class "${m.targetLabel ?? ""}"`;
    case "child.deletionCancelled":
      return `cancelled a deletion request for ${m.targetLabel ?? "a child's records"}`;
    case "payment.deletionCancelled":
      return `cancelled a deletion request for a payment${m.targetLabel ? ` (${m.targetLabel})` : ""}`;
    case "reminders.sendAllRequested":
      return `requested sending reminders to everyone owing (${typeof m.reminderCountAtRequest === "number" ? m.reminderCountAtRequest : ""} accounts)`;
    case "reminders.sendAllApproved":
      return `approved sending reminders to everyone owing`;
    case "reminders.sendAllExecuted": {
      const sent = typeof m.sentCount === "number" ? m.sentCount : 0;
      const auto = m.trigger === "automatic" ? "automatically " : "";
      return `${auto}sent ${sent} reminder email${sent === 1 ? "" : "s"} to everyone owing`;
    }
    case "reminders.sendAllCancelled":
      return "cancelled a request to send reminders to everyone owing";
    case "reminders.autoSettingsUpdated":
      return m.enabled ? `turned on automatic reminders (days ${Array.isArray(m.days) ? m.days.join(", ") : ""})` : "turned off automatic reminders";
    case "reminders.templateUpdated":
      return "updated the reminder message template";
    default:
      return row.action;
  }
}
