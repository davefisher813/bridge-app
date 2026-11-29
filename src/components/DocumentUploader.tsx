"use client";

import { READER_TYPES } from "@/lib/documents/fileTypes";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { ingestFile } from "@/lib/docai/ingest";
import type { DocCategoryId, SourceRole, StoredRecord } from "@/lib/docai/types";
import { processDocument, type OriginalUpload } from "@/lib/actions/documents";
import { createClient } from "@/lib/supabase/client";
import { checkVaultFile, READER_FORMATS_SENTENCE, readerTextBlocker, safeStorageName, VAULT_ACCEPT, VAULT_FORMATS_SENTENCE } from "@/lib/vault/format";
import { Button, Choice, ChoiceRow, FileField, Label, Notice, SelectField, Stack } from "@/components/kit";

// A client component because the checks and the upload are: the file is
// read here, checked here (the same pure function the server runs again
// on the stored bytes), and sent straight to the documents bucket from
// the browser, bytes untouched. Only a path goes to the server action;
// a server action's body is capped at 1MB and a document is not.
//
// Seven formats are stored: PDF, Word, Excel, CSV, JPG, PNG and TXT. A
// file is stored exactly as picked. Picking one of the six types also
// has the existing reader read a PDF or a photo; a photo then goes up
// twice, once untouched and once shrunk for the reader (src/lib/docai/
// ingest.ts, as before). No type means: stored, and straight to Needs
// Review.

// No Type is the default. Every type is read (Dave, Oct 11: every
// document runs through Doc AI); No Type is read as Other and the
// reading suggests the type it should be.
const CATEGORIES: { id: DocCategoryId | null; label: string }[] = [{ id: null, label: "No Type" }, ...READER_TYPES];

const SOURCE_ROLES: { id: SourceRole; label: string }[] = [
  { id: "coordinator", label: "I Uploaded It" },
  { id: "admin", label: "An Admin Uploaded It" },
  { id: "parent", label: "A Parent Sent It" },
  { id: "athlete", label: "The Athlete Sent It" },
  { id: "email", label: "It Came in by Email" },
];

function newRequestId(): string {
  return `doc_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function base64ToBlob(base64: string, mediaType: string): Blob {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type: mediaType });
}

export interface DocumentUploaderProps {
  slug: string;
  orgId: string;
  // Bound to one athlete: the category is fixed, the athlete is pinned
  // rather than matched by name, and the user goes back where they
  // started instead of to the documents list. Used by the eligibility
  // screen, where the only useful upload is this athlete's transcript.
  boundTo?: { athleteId: string; athleteName: string; category: DocCategoryId; returnTo: string };
  // The roster, for the optional athlete picker (migration 0058). Not
  // shown on a bound upload: that one is already about its athlete.
  athletes?: { id: string; name: string }[];
  // Preselected when the upload starts from an athlete's Documents section.
  initialAthleteId?: string;
}

export function DocumentUploader({ slug, orgId, boundTo, athletes = [], initialAthleteId }: DocumentUploaderProps) {
  const router = useRouter();
  const [category, setCategory] = useState<DocCategoryId | null>(boundTo?.category ?? null);
  const [sourceRole, setSourceRole] = useState<SourceRole>("coordinator");
  const [linkAthleteId, setLinkAthleteId] = useState(initialAthleteId ?? "");
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [stage, setStage] = useState<string | null>(null);
  // Seconds spent on the current stage, shown while it runs, so a read
  // that takes half a minute says so instead of sitting silent (B7,
  // 2026-11-28, audit Finding 12).
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    setElapsed(0);
    if (!stage) return;
    const t = setInterval(() => setElapsed((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [stage]);
  const [error, setError] = useState<string | null>(null);

  function fail(message: string) {
    setError(message);
    setBusy(false);
    setStage(null);
  }

  async function onSubmit() {
    if (!files.length || busy) return;
    setBusy(true);
    setError(null);

    try {
      // 1. Every file is checked before anything is sent. One that is not
      // one of the seven formats, or whose contents do not match its
      // name, refuses the whole selection and names the file.
      setStage("Checking the files");
      const bytes: Uint8Array[] = [];
      const checks: ReturnType<typeof checkVaultFile>[] = [];
      for (const file of files) {
        const b = new Uint8Array(await file.arrayBuffer());
        const verdict = checkVaultFile(file.name, b);
        if (!verdict.ok) return fail(verdict.reason);
        bytes.push(b);
        checks.push(verdict);
      }

      // 2. A file tagged with a type that the reader can read is also
      // prepared for it, the way every upload was: a photo is scaled down
      // and a large PNG becomes a JPEG. That copy is the reader's; the
      // original goes up as it is.
      const requestId = newRequestId();
      const readers: (StoredRecord | null)[] = [];
      const readerBytes: (string | null)[] = [];
      for (let i = 0; i < files.length; i++) {
        const check = checks[i]!;
        // PDFs and photos get a reader copy here; Word, Excel, CSV and
        // text are turned into text on the server from the original.
        if (!check.ok || !(check.format === "pdf" || check.format === "jpg" || check.format === "png")) {
          readers.push(null);
          readerBytes.push(null);
          continue;
        }
        const record = await ingestFile(files[i]!, { sourceRole, requestId });
        // A photo the browser cannot prepare is still stored, just not read.
        if (record.fallbackReason && !record.base64) {
          readers.push(null);
          readerBytes.push(null);
          continue;
        }
        const { base64, ...rest } = record;
        readers.push({ ...rest, storagePath: "" });
        readerBytes.push(base64);
      }

      // 3. The originals go to the bucket untouched, under this org's
      // folder, with the canonical content type for what they are.
      setStage(files.length === 1 ? "Uploading" : `Uploading ${files.length} files`);
      const supabase = createClient();
      const originals: OriginalUpload[] = [];
      for (let i = 0; i < files.length; i++) {
        const file = files[i]!;
        const check = checks[i]!;
        if (!check.ok) return fail(check.reason);
        const storagePath = `${orgId}/${requestId}/${i + 1}-${safeStorageName(file.name)}`;
        const { error: uploadError } = await supabase.storage.from("documents").upload(storagePath, new Blob([bytes[i]! as unknown as BlobPart], { type: check.mediaType }), { contentType: check.mediaType, upsert: false });
        if (uploadError) return fail(`Could not upload ${file.name}: ${uploadError.message}`);

        // A PDF is its own reader file. A photo's reader copy is a second
        // object next to the original.
        let reader = readers[i] ?? null;
        if (reader) {
          if (check.format === "pdf") reader = { ...reader, storagePath };
          else {
            const readerPath = `${orgId}/${requestId}/reader-${i + 1}-${safeStorageName(file.name)}`;
            const { error: copyError } = await supabase.storage.from("documents").upload(readerPath, base64ToBlob(readerBytes[i]!, reader.mediaType), { contentType: reader.mediaType, upsert: false });
            if (copyError) return fail(`Could not upload ${file.name}: ${copyError.message}`);
            reader = { ...reader, storagePath: readerPath };
          }
        }
        originals.push({ storagePath, name: file.name, reader });
      }

      setStage("Reading it");
      const result = await processDocument(slug, {
        originals,
        sourceRole,
        requestedCategory: category,
        fileAs: null,
        athleteId: boundTo?.athleteId,
        linkAthleteId: boundTo ? null : linkAthleteId || null,
      });

      if (!result.ok || !result.documentId) return fail(result.error ?? "Something went wrong storing that.");
      // A bound upload goes back to the page it started from, because
      // the point there is the verdict that changed, not the document
      // row. One file opens its document; several open the list.
      router.push(boundTo ? boundTo.returnTo : (result.documentIds?.length ?? 1) > 1 ? `/org/${slug}/documents` : `/org/${slug}/documents/${result.documentId}`);
      router.refresh();
    } catch (e) {
      fail((e as Error).message || "Something went wrong storing that.");
    }
  }

  return (
    <Stack gap={4}>
      {!boundTo && (
        <Stack gap={2}>
          <Label>What Is It</Label>
          <ChoiceRow>
            {CATEGORIES.map((c) => (
              <Choice key={c.label} on={c.id === category} onClick={() => setCategory(c.id)}>
                {c.label}
              </Choice>
            ))}
          </ChoiceRow>
          {category !== null && <Label>It is read as this type and waits in Needs Review for a person. If it does not look like it, it says so.</Label>}
        </Stack>
      )}

      <SelectField name="sourceRole" label="Where It Came From" value={sourceRole} onChange={(e) => setSourceRole(e.target.value as SourceRole)}>
        {SOURCE_ROLES.map((r) => (
          <option key={r.id} value={r.id}>
            {r.label}
          </option>
        ))}
      </SelectField>

      {!boundTo && athletes.length > 0 && (
        <SelectField name="linkAthleteId" label="Athlete" value={linkAthleteId} onChange={(e) => setLinkAthleteId(e.target.value)}>
          <option value="">No Athlete</option>
          {athletes.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </SelectField>
      )}

      <FileField
        name="files"
        label={files.length ? `${files.length} ${files.length === 1 ? "File" : "Files"} Chosen` : "Take a Photo or Choose a File"}
        hint={files.length ? files.map((f) => f.name).join(", ") : undefined}
        // HEIC is deliberately NOT listed. An iPhone converts a HEIC
        // photo to JPEG on the way into a file input only when HEIC is
        // not among the accepted types; listing it handed the app a
        // format nothing downstream can read and a refusal for every
        // camera photo Dave took.
        accept={VAULT_ACCEPT}
        multiple
        onChange={(e) => {
          setFiles(Array.from(e.target.files ?? []));
          setError(null);
        }}
      />

      {/* Said before upload, not after (Dave, Oct 11): a file that will
          be stored but cannot be read. */}
      {files.map((f) => readerTextBlocker(f.name)).filter(Boolean).length > 0 && (
        <Notice tone="warning" title="Stored, Not Read">
          {files
            .map((f) => (readerTextBlocker(f.name) ? `${f.name}: ${readerTextBlocker(f.name)}` : null))
            .filter(Boolean)
            .join(" ")}
        </Notice>
      )}

      {error && (
        <Notice tone="danger" title="Could Not Store That">
          {error}
        </Notice>
      )}

      <Button type="button" onClick={onSubmit} disabled={!files.length || busy}>
        {busy ? `${stage ?? "Working"}${elapsed > 0 ? ` · ${elapsed}s` : ""}` : files.length > 0 && files.every((f) => readerTextBlocker(f.name)) ? "Upload" : "Upload and Read"}
      </Button>
      {busy && stage === "Reading it" && <Label>Reading the file now. A short file usually takes under a minute; this screen moves on by itself when it is done or says why it could not.</Label>}
    </Stack>
  );
}
