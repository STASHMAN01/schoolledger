"use client";

import { useState } from "react";
import { Button } from "@/components/ui";
import { fileToDocumentDataUrl } from "@/components/DocumentUploadButton";
import { compressImageToDataUrl } from "@/components/ImageUploadField";

export function UploadLinkForm({ token, childName, what, kind }: { token: string; childName: string; what: string; kind: "document" | "photo" }) {
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  async function upload() {
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      const dataUrl = kind === "photo" ? await compressImageToDataUrl(file) : await fileToDocumentDataUrl(file);
      const res = await fetch(`/api/upload-link/${token}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ file: dataUrl, fileName: file.name }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) setError(data.error ?? "The upload didn't work. Please try again.");
      else setDone(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't read that file.");
    } finally {
      setBusy(false);
    }
  }

  if (done) {
    return (
      <p className="text-sm text-foreground">
        Saved: {what} for <strong>{childName}</strong>. You can close this page and tell Claude it&apos;s done.
      </p>
    );
  }
  return (
    <div className="flex flex-col gap-4 text-sm text-foreground">
      <p>
        <strong>{what}</strong> for <strong>{childName}</strong>
      </p>
      <input
        type="file"
        accept={kind === "photo" ? "image/*" : "image/*,application/pdf"}
        onChange={(e) => setFile(e.target.files?.[0] ?? null)}
        className="text-sm"
      />
      {error && <p className="text-danger">{error}</p>}
      <Button disabled={!file || busy} onClick={upload}>
        {busy ? "Uploading…" : "Upload"}
      </Button>
      <p className="text-xs text-muted-foreground">This link works for 30 minutes.</p>
    </div>
  );
}
