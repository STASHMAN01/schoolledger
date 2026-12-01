// Creating and updating a child: the bodies of POST /children and
// PATCH /children/[childId], moved here unchanged (1 Dec 2026) so the
// Claude connector's add_child / update_child run exactly the same code as
// the app. The caller has already checked membership and MANAGE_CHILDREN;
// role rules (teachers, money) still apply inside, from `who`.

import { NextResponse } from "next/server";
import type { Permission, Role } from "@prisma/client";
import { db } from "@/lib/db";
import { childCreateSchema, childSchema, childProfileSchema, childCareSchema } from "@/lib/validation";
import { emergencyContactProblem, storedEmergencyPhone } from "@/lib/emergencyContact";
import { logAudit } from "@/lib/audit";
import {
  generateAnnualPlanForChild,
  getPrimaryRecurringPaymentType,
  monthlyFeeForChild,
} from "@/lib/billing/financialPlan";
import { planAdjustments, summariseAdjustments, ymFromDate } from "@/lib/billing/planAdjust";
import { serializeChild } from "@/lib/childView";
import {
  describeSaId,
  isGenericRelationship,
  parseSaId,
  relationshipConflictsWithId,
  relationshipForGender,
  relationshipFromId,
} from "@/lib/saId";
import { formatDateZA } from "@/lib/date";
import { parentIdGuardianId } from "@/lib/saIdHints";

export type ChildWriter = {
  userId: string;
  role: Role;
  assignedCategoryId: string | null;
  permissions: Permission[];
};

export async function createChildFromRequest(
  organizationId: string,
  who: ChildWriter,
  rawBody: unknown,
  options: { via?: "Claude" } = {}
): Promise<NextResponse> {
  const { userId, role, assignedCategoryId, permissions } = who;
    const canViewMoney = permissions.includes("VIEW_MONEY");

    const body = childCreateSchema.parse(rawBody);

    if (!body.quickAdd && !body.parentName) {
      return NextResponse.json({ error: "The parent or guardian's name is required." }, { status: 400 });
    }
    const parentName = body.parentName ?? "";

    // A fee override is money -- only VIEW_MONEY may set one.
    if (body.feeOverrideCents != null && !canViewMoney) {
      return NextResponse.json(
        { error: "You don't have permission to set a fee." },
        { status: 403 }
      );
    }

    // TEACHER can only add children to their own assigned class.
    if (role === "TEACHER" && body.categoryId !== assignedCategoryId) {
      return NextResponse.json(
        { error: "You can only add children to your own class." },
        { status: 403 }
      );
    }

    // The category MUST belong to this organization — same reasoning as
    // categories.parentId: never trust a foreign-key id from the client
    // without re-checking it's inside the caller's own tenant.
    const category = await db.category.findFirst({
      where: { id: body.categoryId, organizationId, deletedAt: null },
    });
    if (!category) {
      return NextResponse.json(
        { error: "Class not found." },
        { status: 400 }
      );
    }

    // Parent 1 is required by the form; parent 2 is optional. `guardian`
    // is the older single-parent shape.
    const guardians = body.guardians ?? (body.guardian ? [body.guardian] : []);

    const ecProblem = emergencyContactProblem(
      {
        name: body.emergencyContactName,
        relationship: body.emergencyContactRelationship,
        phone: body.emergencyContactPhone,
      },
      [{ name: parentName, phone: body.parentPhone }, ...guardians]
    );
    if (ecProblem) {
      return NextResponse.json({ error: ecProblem }, { status: 400 });
    }

    if (body.exitDate && body.exitDate < body.enrollmentDate) {
      return NextResponse.json(
        { error: "Exit date cannot be before the enrollment date." },
        { status: 400 }
      );
    }

    // Detect a likely shared family (same last name, active, different
    // child) so the UI can offer to link them for a joint statement later
    // — this endpoint only surfaces the candidate, it never merges anything
    // automatically.
    const possibleSiblings = await db.child.findMany({
      where: {
        organizationId,
        lastName: { equals: body.lastName, mode: "insensitive" },
        archived: false,
        deletedAt: null,
        // A TEACHER only ever sees their own class.
        ...(role === "TEACHER" ? { categoryId: assignedCategoryId ?? undefined } : {}),
      },
      select: { id: true, firstName: true, lastName: true, categoryId: true },
    });

    // Creating the child and generating their first year's financial plan
    // (monthly fee rows + the mandatory Registration charge) happen in one
    // transaction: a child should never exist without a plan half-created,
    // and a failed plan generation (e.g. no recurring PaymentType exists)
    // should roll back the child creation too rather than leave an orphan.
    // In the order sent, so the form can attach each parent's ID document.
    const guardianIds: string[] = [];
    const fromChildId = parseSaId(body.childIdNumber);
    const child = await db.$transaction(async (tx) => {
      const created = await tx.child.create({
        data: {
          organizationId,
          categoryId: body.categoryId,
          firstName: body.firstName,
          lastName: body.lastName,
          parentName,
          parentPhone: body.parentPhone ?? null,
          parentEmail: body.parentEmail ?? null,
          enrollmentDate: body.enrollmentDate,
          exitDate: body.exitDate ?? null,
          feeOverrideCents: body.feeOverrideCents ?? null,
          // Blank date of birth/gender + a valid SA ID: read them off the ID.
          dateOfBirth: body.dateOfBirth ?? (fromChildId ? new Date(fromChildId.dateOfBirth) : null),
          gender: body.gender ?? fromChildId?.gender ?? null,
          childIdNumber: body.childIdNumber ?? null,
          parentIdNumber: body.parentIdNumber ?? null,
          allergies: body.allergies ?? null,
          homeAddress: body.homeAddress ?? null,
          emergencyContactName: body.emergencyContactName ?? null,
          emergencyContactRelationship: body.emergencyContactRelationship ?? null,
          emergencyContactPhone: storedEmergencyPhone(body.emergencyContactPhone),
        },
      });

      // Centre "Add child" sends parent 1 (and optionally parent 2).
      for (const g of guardians) {
        const createdGuardian = await tx.guardian.create({
          data: {
            organizationId,
            childId: created.id,
            relationship: relationshipFromId(g.relationship, g.idNumber) ?? g.relationship,
            firstName: g.firstName,
            lastName: g.lastName,
            idNumber: g.idNumber ?? null,
            occupation: g.occupation ?? null,
            phone: g.phone ?? null,
            extraPhones: g.extraPhones ?? [],
            email: g.email ?? null,
            address: g.address ?? null,
          },
        });
        guardianIds.push(createdGuardian.id);
      }

      await generateAnnualPlanForChild(
        tx,
        organizationId,
        created,
        category,
        created.enrollmentDate.getUTCFullYear(),
        userId
      );

      return created;
    });

    await logAudit({
      organizationId,
      userId,
      action: "child.created",
      entityType: "Child",
      entityId: child.id,
      metadata: { name: `${child.firstName} ${child.lastName}`, ...(options.via ? { via: options.via } : {}) },
    });

    return NextResponse.json(
      { child: serializeChild(child, canViewMoney), possibleSiblings, guardianIds },
      { status: 201 }
    );
}

export async function updateChildFromRequest(
  organizationId: string,
  childId: string,
  who: ChildWriter,
  rawBody: unknown,
  options: { preview?: boolean; via?: "Claude" } = {}
): Promise<NextResponse> {
  const { userId, role, assignedCategoryId, permissions } = who;
  const preview = options.preview ?? false;
  const canViewMoney = permissions.includes("VIEW_MONEY");
    const existing = await db.child.findFirst({
      where: { id: childId, organizationId },
    });
    if (!existing || (role === "TEACHER" && existing.categoryId !== assignedCategoryId)) {
      return NextResponse.json({ error: "Not found." }, { status: 404 });
    }

    const body = childSchema.partial().parse(rawBody);
    const profileBody = childProfileSchema.parse(rawBody);
    const careBody = childCareSchema.parse(rawBody);

    // Emergency contact changed: check the RESULTING contact (new values
    // over what's on file) against the parents/guardians on file.
    const ecTouched =
      careBody.emergencyContactName !== undefined ||
      careBody.emergencyContactRelationship !== undefined ||
      careBody.emergencyContactPhone !== undefined;
    if (ecTouched) {
      const guardiansOnFile = await db.guardian.findMany({
        where: { childId, organizationId },
        select: { firstName: true, lastName: true, phone: true },
      });
      const pick = <T,>(next: T | undefined, current: T) => (next === undefined ? current : next);
      const ecProblem = emergencyContactProblem(
        {
          name: pick(careBody.emergencyContactName, existing.emergencyContactName),
          relationship: pick(careBody.emergencyContactRelationship, existing.emergencyContactRelationship),
          phone: pick(careBody.emergencyContactPhone, existing.emergencyContactPhone),
        },
        [
          { name: body.parentName ?? existing.parentName, phone: body.parentPhone ?? existing.parentPhone },
          ...guardiansOnFile,
        ]
      );
      if (ecProblem) {
        return NextResponse.json({ error: ecProblem }, { status: 400 });
      }
    }

    // A fee override is money -- only VIEW_MONEY may change it.
    if (body.feeOverrideCents !== undefined && !canViewMoney) {
      return NextResponse.json(
        { error: "You don't have permission to change a fee." },
        { status: 403 }
      );
    }

    // A photo can only be set/changed alongside explicit consent -- either
    // this request is granting it (photoConsentGiven: true) or the child
    // already has it on file from an earlier request.
    if (
      profileBody.photoImage !== undefined &&
      profileBody.photoImage !== null &&
      !profileBody.photoConsentGiven &&
      !existing.photoConsentGiven
    ) {
      return NextResponse.json(
        { error: "Photo consent is required before a photo can be saved." },
        { status: 400 }
      );
    }

    if (role === "TEACHER" && body.categoryId && body.categoryId !== assignedCategoryId) {
      return NextResponse.json(
        { error: "You can only move children within your own class." },
        { status: 403 }
      );
    }

    // Start and leaving dates decide which months are billed, so a teacher
    // (scoped to one class, no billing role) can't change them.
    const startChanged =
      body.enrollmentDate !== undefined && body.enrollmentDate.getTime() !== existing.enrollmentDate.getTime();
    const exitChanged =
      body.exitDate !== undefined && (body.exitDate?.getTime() ?? null) !== (existing.exitDate?.getTime() ?? null);
    if (role === "TEACHER" && (startChanged || exitChanged)) {
      return NextResponse.json(
        { error: "Only the office can change a child's start or leaving date." },
        { status: 403 }
      );
    }

    const oldCategory = await db.category.findFirst({ where: { id: existing.categoryId, organizationId } });
    const newCategory = body.categoryId
      ? await db.category.findFirst({ where: { id: body.categoryId, organizationId, deletedAt: null } })
      : oldCategory;
    if (!newCategory || !oldCategory) {
      return NextResponse.json({ error: "Class not found." }, { status: 400 });
    }

    const newStart = body.enrollmentDate ?? existing.enrollmentDate;
    const newExit = body.exitDate === undefined ? existing.exitDate : body.exitDate;
    if (newExit && newExit.getTime() < newStart.getTime()) {
      return NextResponse.json(
        { error: "The leaving date can't be before the start date." },
        { status: 400 }
      );
    }

    // What this edit does to the monthly fee charges (lib/billing/planAdjust.ts).
    const oldFee = monthlyFeeForChild(existing, oldCategory);
    const newFee = monthlyFeeForChild(
      { feeOverrideCents: body.feeOverrideCents === undefined ? existing.feeOverrideCents : body.feeOverrideCents },
      newCategory
    );
    const feeChanged = newFee !== oldFee;
    const datesChanged = startChanged || exitChanged;
    const recurringType =
      feeChanged || datesChanged ? await getPrimaryRecurringPaymentType(db, organizationId) : null;
    const adjustments = recurringType
      ? planAdjustments({
          entries: await db.financialPlanEntry.findMany({
            where: { organizationId, childId, paymentTypeId: recurringType.id },
          }),
          recurringTypeId: recurringType.id,
          today: ymFromDate(new Date()),
          newFeeCents: newFee,
          start: ymFromDate(newStart),
          exit: newExit ? ymFromDate(newExit) : null,
          feeChanged,
          datesChanged,
        })
      : [];

    // "?preview=1": say what would change, without changing anything.
    if (preview) {
      return NextResponse.json({
        preview: {
          ...summariseAdjustments(adjustments),
          feeChanged,
          ...(canViewMoney ? { oldFeeCents: oldFee, newFeeCents: newFee } : {}),
        },
      });
    }

    // A valid SA ID number fills in what's still blank (lib/saId.ts): the
    // child's date of birth and gender, and Mother/Father for a parent whose
    // relationship is still a generic "Parent". Never overwrites anything;
    // a disagreement with what's on file is only pointed out.
    const idNotes: string[] = [];
    const fromChildId = parseSaId(body.childIdNumber);
    let autoDob: Date | undefined;
    let autoGender: "MALE" | "FEMALE" | undefined;
    if (fromChildId) {
      const dobOnFile = profileBody.dateOfBirth ?? existing.dateOfBirth;
      const genderOnFile = profileBody.gender === undefined ? existing.gender : profileBody.gender;
      const filled: string[] = [];
      if (!dobOnFile) {
        autoDob = new Date(fromChildId.dateOfBirth);
        filled.push("date of birth");
      } else if (dobOnFile.toISOString().slice(0, 10) !== fromChildId.dateOfBirth) {
        idNotes.push(
          `The child's ID number gives a date of birth of ${formatDateZA(fromChildId.dateOfBirth)}, but the profile says ${formatDateZA(dobOnFile)}. Please check which is right.`
        );
      }
      if (!genderOnFile) {
        autoGender = fromChildId.gender;
        filled.push("gender");
      } else if (genderOnFile !== fromChildId.gender) {
        idNotes.push("The child's ID number and the gender on the profile don't match. Please check which is right.");
      }
      if (filled.length > 0) {
        idNotes.push(`Filled in from the child's ID number: ${filled.join(" and ")} (${describeSaId(fromChildId)}).`);
      }
    }
    let autoRelationship: { guardianId: string; relationship: "Mother" | "Father"; name: string } | null = null;
    const fromParentId = parseSaId(body.parentIdNumber);
    if (fromParentId) {
      const guardians = await db.guardian.findMany({ where: { childId, organizationId }, orderBy: { createdAt: "asc" } });
      const target = guardians.find((g) => g.id === parentIdGuardianId(guardians, existing));
      if (target && isGenericRelationship(target.relationship)) {
        const relationship = relationshipForGender(fromParentId.gender);
        autoRelationship = { guardianId: target.id, relationship, name: `${target.firstName} ${target.lastName}`.trim() };
        idNotes.push(`${autoRelationship.name} is now marked as the ${relationship.toLowerCase()}, from the parent's ID number.`);
      } else if (target && relationshipConflictsWithId(target.relationship, body.parentIdNumber)) {
        idNotes.push(`The parent's ID number is a ${fromParentId.gender === "FEMALE" ? "woman's" : "man's"}, but ${target.firstName} is marked as the ${target.relationship.trim().toLowerCase()}. Please check.`);
      }
    }

    const child = await db.$transaction(async (tx) => {
      if (autoRelationship) {
        await tx.guardian.update({
          where: { id: autoRelationship.guardianId },
          data: { relationship: autoRelationship.relationship },
        });
      }
      const updated = await tx.child.update({
        where: { id: childId },
        data: {
          categoryId: body.categoryId ?? undefined,
          firstName: body.firstName ?? undefined,
          lastName: body.lastName ?? undefined,
          parentName: body.parentName ?? undefined,
          parentPhone: body.parentPhone === undefined ? undefined : body.parentPhone,
          parentEmail: body.parentEmail === undefined ? undefined : body.parentEmail,
          enrollmentDate: body.enrollmentDate ?? undefined,
          exitDate: body.exitDate === undefined ? undefined : body.exitDate,
          // ID numbers: a new value replaces the old one; blank leaves it.
          childIdNumber: body.childIdNumber ?? undefined,
          parentIdNumber: body.parentIdNumber ?? undefined,
          allergies: careBody.allergies === undefined ? undefined : careBody.allergies,
          homeAddress: careBody.homeAddress === undefined ? undefined : careBody.homeAddress,
          emergencyContactName:
            careBody.emergencyContactName === undefined ? undefined : careBody.emergencyContactName,
          emergencyContactRelationship:
            careBody.emergencyContactRelationship === undefined
              ? undefined
              : careBody.emergencyContactRelationship,
          emergencyContactPhone:
            careBody.emergencyContactPhone === undefined
              ? undefined
              : storedEmergencyPhone(careBody.emergencyContactPhone),
          feeOverrideCents:
            body.feeOverrideCents === undefined ? undefined : body.feeOverrideCents,
          dateOfBirth:
            profileBody.dateOfBirth === undefined ? autoDob : profileBody.dateOfBirth,
          photoImage:
            profileBody.photoImage === undefined ? undefined : profileBody.photoImage,
          photoConsentGiven:
            profileBody.photoConsentGiven === undefined
              ? undefined
              : profileBody.photoConsentGiven,
          photoConsentAt:
            profileBody.photoConsentGiven === true ? new Date() : undefined,
          gender: profileBody.gender === undefined ? autoGender : profileBody.gender,
        },
      });

      for (const u of adjustments) {
        // Guarded: only applies if the charge is still exactly as it was
        // read (unpaid / still cancelled), so a payment recorded at the
        // same moment is never overwritten.
        await tx.financialPlanEntry.updateMany({
          where: {
            id: u.id,
            organizationId,
            ...(u.kind === "restored" ? { status: "CANCELLED" } : { amountPaidCents: 0 }),
          },
          data: { status: u.status, ...(u.amountDueCents !== undefined ? { amountDueCents: u.amountDueCents } : {}) },
        });
      }
      // Fill in this year's months that are now inside the enrolled
      // period but were never created (e.g. an earlier start date), and
      // let any credit settle the new amounts. Never adds Registration.
      if (feeChanged || datesChanged) {
        await generateAnnualPlanForChild(
          tx,
          organizationId,
          updated,
          newCategory,
          new Date().getUTCFullYear(),
          userId,
          false
        );
      }

      return updated;
    });

    const changedFields = Object.keys((rawBody ?? {}) as Record<string, unknown>).filter((k) => k !== "childIdNumber" && k !== "parentIdNumber");
    await logAudit({
      organizationId,
      userId,
      action: "child.updated",
      entityType: "Child",
      entityId: child.id,
      metadata: {
        fields: changedFields,
        ...(options.via ? { via: options.via } : {}),
        ...(adjustments.length > 0 ? { feeCharges: summariseAdjustments(adjustments) } : {}),
      },
    });
    if (body.childIdNumber || body.parentIdNumber) {
      // Never the numbers themselves -- just that they changed.
      await logAudit({
        organizationId,
        userId,
        action: "child.idNumber.changed",
        entityType: "Child",
        entityId: child.id,
        metadata: {
          child: Boolean(body.childIdNumber),
          parent: Boolean(body.parentIdNumber),
          // Which blanks the ID numbers filled in (field names only).
          filledFromId: [
            ...(autoDob ? ["dateOfBirth"] : []),
            ...(autoGender ? ["gender"] : []),
            ...(autoRelationship ? ["guardianRelationship"] : []),
          ],
        },
      });
    }

    return NextResponse.json({ child: serializeChild(child, canViewMoney), idNotes });
}
