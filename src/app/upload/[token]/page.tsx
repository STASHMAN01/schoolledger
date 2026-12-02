import { db } from "@/lib/db";
import { Card } from "@/components/ui";
import { Logo } from "@/components/Logo";
import { DOCUMENT_TYPES } from "@/lib/documents";
import { readUploadToken } from "@/lib/connector/uploadLink";
import { mayUseConnector } from "@/lib/connector/server";
import { UploadLinkForm } from "./UploadLinkForm";

// One-time upload link from Claude (src/lib/connector/uploadLink.ts):
// "add this birth certificate to Thandi" -> this page, for that child and
// that document, valid 30 minutes. Works without signing in on this device;
// the signed link is what's checked, and the file is saved as the
// owner/admin who asked Claude.

export const dynamic = "force-dynamic";

export default async function UploadLinkPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const read = readUploadToken(token);
  // Direct-upload links (create_direct_upload) only take a raw PUT.
  const link = read?.k === "direct" ? null : read;
  const usable = link ? await mayUseConnector(link.u, link.o) : false;
  const child =
    link && usable
      ? await db.child.findFirst({ where: { id: link.c, organizationId: link.o, deletedAt: null }, select: { firstName: true, lastName: true } })
      : null;
  const guardian =
    link?.g && child ? await db.guardian.findFirst({ where: { id: link.g, childId: link.c }, select: { firstName: true, lastName: true } }) : null;
  const what =
    link?.k === "photo"
      ? "Profile photo"
      : `${DOCUMENT_TYPES.find((d) => d.type === link?.t)?.label ?? "Document"}${guardian ? ` (${guardian.firstName} ${guardian.lastName})` : ""}`;

  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center px-6 py-12">
      <div className="mb-6 flex flex-col items-center text-center">
        <Logo variant="icon" size={44} className="mb-4 rounded-xl" />
        <h1 className="font-display text-2xl font-semibold text-foreground">Upload to Crechely</h1>
      </div>
      <Card className="p-6">
        {!link || !child ? (
          <p className="text-sm text-foreground">This upload link has expired or can no longer be used. Ask Claude for a new one.</p>
        ) : (
          <UploadLinkForm token={token} childName={`${child.firstName} ${child.lastName}`} what={what} kind={link.k === "photo" ? "photo" : "document"} />
        )}
      </Card>
    </main>
  );
}
