import { Chip } from "@/components/kit";
import type { RowKind } from "@/components/RowGlyph";
import type { Role } from "@/components/statusHue";
import { DOC_STATE_LABEL, type DocState } from "@/lib/vault/lifecycle";

// The vault's five states as a chip: the same word and glyph on every
// list row and on the document screen, so a state reads the same
// wherever it appears. Kit only; the colour is the glyph's.
const LOOK: Record<DocState, { kind: RowKind; role: Role }> = {
  uploaded: { kind: "document", role: "neutral" },
  processing: { kind: "clock", role: "contact" },
  needs_review: { kind: "warning", role: "offer" },
  ready: { kind: "check", role: "committed" },
  archived: { kind: "note", role: "neutral" },
  // Read fine, nothing in it to use (Dec 4 finish order, item 3).
  nothing_to_use: { kind: "info", role: "neutral" },
};

export function LifecycleChip({ lifecycle }: { lifecycle: DocState }) {
  const look = LOOK[lifecycle];
  return <Chip label={DOC_STATE_LABEL[lifecycle]} kind={look.kind} role={look.role} />;
}
