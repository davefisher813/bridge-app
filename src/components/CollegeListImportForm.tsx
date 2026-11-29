"use client";

import { useActionState } from "react";
import type { CollegeListState } from "@/lib/actions/collegeList";
import { Button, FileField, Form, Label, Notice, Row, Section, Stack, TextAreaField } from "@/components/kit";

type ServerAction = (prev: CollegeListState, formData: FormData) => Promise<CollegeListState>;

const EMPTY: CollegeListState = { error: null, done: false, added: 0, skipped: 0, failed: 0, rows: [], ignoredColumns: [] };

const OUTCOME_TITLE = { add: "Added", skip: "Skipped", fail: "Not Imported" } as const;

// The college-list import (B11). Every row comes back with what
// happened to it; nothing is cut from the list shown.
export function CollegeListImportForm({ action }: { action: ServerAction }) {
  const [state, formAction, pending] = useActionState(action, EMPTY);
  const failed = state.rows.filter((r) => r.outcome === "fail");
  const skipped = state.rows.filter((r) => r.outcome === "skip");
  const added = state.rows.filter((r) => r.outcome === "add");

  return (
    <Stack gap={3}>
      <Form action={formAction} error={state.error ?? undefined}>
        <FileField name="file" label="Choose a CSV" accept=".csv,text/csv,.tsv,text/tab-separated-values" />
        <TextAreaField name="text" label="Or Paste the List" hint="Copy the tab from the header row down and paste it here." rows={6} />
        <Button disabled={pending}>{pending ? "Importing..." : "Import List"}</Button>
      </Form>

      {state.done && (
        <Notice tone={state.failed > 0 ? "warning" : "success"} title={`${state.added} Added, ${state.skipped} Skipped, ${state.failed} Not Imported`}>
          {state.failed > 0 ? "Fix the rows below in the sheet and import it again; rows already added are skipped." : "Every school row was handled."}
        </Notice>
      )}

      {[
        { label: "Not Imported", list: failed },
        { label: "Skipped", list: skipped },
        { label: "Added", list: added },
      ].map(
        (g) =>
          g.list.length > 0 && (
            <Section key={g.label} label={g.label} count={g.list.length} role={g.label === "Added" ? "committed" : g.label === "Skipped" ? "time" : "danger"} kind={g.label === "Added" ? "check" : "warning"}>
              {g.list.map((r) => (
                <Row
                  key={`${r.line}-${r.school}`}
                  kind="school"
                  role={g.label === "Added" ? "committed" : g.label === "Skipped" ? "time" : "danger"}
                  title={r.school || `Line ${r.line}`}
                  meta={`Line ${r.line} · ${r.outcome === "add" ? r.reason : `${OUTCOME_TITLE[r.outcome]}: ${r.reason}`}${r.warnings.length ? ` · ${r.warnings.join(" ")}` : ""}`}
                  wrap
                />
              ))}
            </Section>
          ),
      )}

      {state.done && state.ignoredColumns.length > 0 && (
        <Section label="Columns Not Imported" count={state.ignoredColumns.length} role="contact" kind="info">
          {state.ignoredColumns.map((c) => (
            <Label key={c.header}>{`${c.header}: ${c.why}`}</Label>
          ))}
        </Section>
      )}
    </Stack>
  );
}
