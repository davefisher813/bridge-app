"use client";

// A destructive action that asks first.
//
// Also every authority change (Dave's standing rule, 2026-10-06: no
// one-click change to who advises, holds a role or approves). Those are
// not deletes, so tone="change" keeps the plain button and confirms in
// the accent colour instead of red; the sheet is the same.
//
// Dave's pick, 2026-09-20: a confirm sheet, not an immediate delete and
// not an in-row Yes/No. The button opens a sheet pinned to the bottom of
// the screen with the question, a Keep and the real action. The real
// action is a submit, so the sheet lives inside the form it confirms
// and nothing about the action itself changes.

import { useState, type ReactNode } from "react";
import { useFormStatus } from "react-dom";
import { Button } from "./index";

export function ConfirmButton({
  children,
  title,
  body,
  confirmLabel,
  inline = false,
  tone = "destructive",
  disabled = false,
}: {
  children: ReactNode;
  title: ReactNode;
  body?: ReactNode;
  confirmLabel: ReactNode;
  inline?: boolean;
  tone?: "destructive" | "change";
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button type="button" variant={inline ? "quiet" : tone === "change" ? "secondary" : "destructive"} inline={inline} disabled={disabled} onClick={() => setOpen(true)}>
        {children}
      </Button>
      {open && (
        <div className="fixed inset-0 z-20 flex items-end justify-center bg-ink/40" role="presentation" onClick={() => setOpen(false)}>
          <div
            role="dialog"
            aria-modal="true"
            aria-label={typeof title === "string" ? title : undefined}
            className="pb-safe w-full max-w-md rounded border border-line bg-paper p-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex flex-col gap-4">
              <div className="flex flex-col gap-1">
                <div className="text-heading font-extrabold tracking-tight text-ink">{title}</div>
                {body && <div className="text-body text-muted">{body}</div>}
              </div>
              <div className="flex flex-col gap-3">
                <ConfirmSubmit tone={tone} confirmLabel={confirmLabel} onKeep={() => setOpen(false)} />
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

// The sheet's two buttons. Once confirmed, the action says it is working
// and both buttons wait, so a delete never looks stalled (B7, 2026-11-28,
// audit Finding 39: the sheet sat unchanged until the server answered).
function ConfirmSubmit({ tone, confirmLabel, onKeep }: { tone: "destructive" | "change"; confirmLabel: ReactNode; onKeep: () => void }) {
  const { pending } = useFormStatus();
  return (
    <>
      <Button variant={tone === "change" ? "primary" : "destructive"} disabled={pending}>
        {pending ? "Working…" : confirmLabel}
      </Button>
      <Button type="button" variant="secondary" onClick={onKeep} disabled={pending}>
        Keep
      </Button>
    </>
  );
}
