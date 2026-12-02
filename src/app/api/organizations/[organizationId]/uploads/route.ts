import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requireMembership } from "@/lib/tenant";
import { handleApiError } from "@/lib/apiError";
import { buildKey, signUpload, storageConfigured } from "@/lib/storage";
import { clearOldStaged, stagedSince } from "@/lib/classworkStaging";
import { MAX_FILES_PER_ITEM, canAttachTo, canStageClasswork, canUseStationeryFile, uploadRequestSchema } from "@/lib/storedFiles";

type Params = { params: Promise<{ organizationId: string }> };

// Step 1 of an upload: the tablet asks where to put the file. It gets back a
// link straight to the bucket that works for five minutes, so the photo never
// passes through the website. The row is PENDING until the tablet confirms.
export async function POST(req: NextRequest, { params }: Params) {
  try {
    const { organizationId } = await params;
    const { userId, role, permissions, assignedCategoryId } = await requireMembership(organizationId, "VIEW_CENTRE");

    if (!storageConfigured()) {
      return NextResponse.json({ error: "Photo storage isn't set up yet." }, { status: 503 });
    }

    const body = uploadRequestSchema.parse(await req.json());
    // A CLASSWORK upload with no entry is a staged photo (photos first, then
    // the description -- Dylan, 15 Oct 2026). It belongs to the teacher who
    // took it until they submit the entry.
    const staged = body.kind === "CLASSWORK" && !body.classworkEntryId;
    const targetId = body.kind === "CLASSWORK" ? body.classworkEntryId : body.childReportId;
    if (body.kind === "STATIONERY") {
      const target = { stationeryDeliveryId: body.stationeryDeliveryId ?? null, stationeryListId: body.stationeryListId ?? null };
      if (!(await canUseStationeryFile(organizationId, target, { role, assignedCategoryId, permissions }))) {
        return NextResponse.json({ error: "Not allowed." }, { status: 403 });
      }
      const already = await db.storedFile.count({ where: { ...target, kind: "STATIONERY", status: { in: ["ACTIVE", "PENDING"] } } });
      if (already >= MAX_FILES_PER_ITEM) {
        return NextResponse.json({ error: `That already has ${MAX_FILES_PER_ITEM} photos.` }, { status: 400 });
      }
    } else if (staged) {
      // Leftovers from an earlier school day go first, so they can't get in the way.
      const since = await stagedSince(organizationId);
      if (role === "TEACHER") await clearOldStaged(organizationId, userId, since);
      const allowedToStage = await canStageClasswork(
        organizationId,
        userId,
        { role, assignedCategoryId, permissions, userId },
        since,
        body.childId
      );
      if (!allowedToStage.ok) return NextResponse.json({ error: allowedToStage.error }, { status: allowedToStage.status });
    } else {
      // Classwork's own caps (5 shared group photos, or one per child for an
      // individual activity) are enforced inside canAttachTo, where the
      // entry's activityType is already being looked up.
      const allowed = await canAttachTo(
        organizationId,
        body.kind,
        targetId!,
        { role, assignedCategoryId, permissions },
        body.kind === "CLASSWORK" ? body.childId : undefined
      );
      if (!allowed.ok) return NextResponse.json({ error: allowed.error }, { status: allowed.status });
    }

    if (body.kind === "REPORT") {
      const already = await db.storedFile.count({ where: { childReportId: targetId!, status: "ACTIVE" } });
      if (already >= MAX_FILES_PER_ITEM) {
        return NextResponse.json({ error: `That already has ${MAX_FILES_PER_ITEM} photos.` }, { status: 400 });
      }
    }

    const file = await db.storedFile.create({
      data: {
        organizationId,
        key: "", // set below, once we know the id
        kind: body.kind,
        contentType: body.contentType,
        sizeBytes: body.sizeBytes,
        caption: body.caption || null,
        uploadedByUserId: userId,
        classworkEntryId: body.kind === "CLASSWORK" ? (targetId ?? null) : null,
        childReportId: body.kind === "REPORT" ? (targetId ?? null) : null,
        childId: body.kind === "CLASSWORK" ? (body.childId ?? null) : null,
        stationeryDeliveryId: body.kind === "STATIONERY" ? (body.stationeryDeliveryId ?? null) : null,
        stationeryListId: body.kind === "STATIONERY" ? (body.stationeryListId ?? null) : null,
      },
      select: { id: true },
    });
    const key = buildKey(organizationId, body.kind, file.id, body.contentType);
    await db.storedFile.update({ where: { id: file.id }, data: { key } });

    return NextResponse.json({
      fileId: file.id,
      uploadUrl: await signUpload(key, body.contentType),
      contentType: body.contentType,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
