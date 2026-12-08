// The college-list import (B11, 2026-11-29): an athlete's Assignment 3
// list (the "A3 Four-Year Schools" and "A3 JUCOs" tabs) onto that
// athlete's board, one target per row.
//
// Dave's pick: build it, the most efficient way, hardened against what
// can go wrong. Its columns are the workbook's own (the tabs say they
// "match the Bridge app field for field") mapped onto the app's target
// and contact fields. A row that cannot be written correctly (a school
// not on file, a status the board does not use, a commitment) fails that
// row with a plain reason; it never stops the rest. A cell that is not
// what its column holds (a web address in Visit Date, words around an
// email) keeps the row and is kept word for word in the notes, with a
// warning. Nothing is cut without being named: every row comes back
// added, skipped or refused, and every column the app does not take is
// listed.
//
// Pure: text and plain lists in, a plan out. The action in
// src/lib/actions/collegeList.ts writes the plan.

import { tokenizeCsv, type CsvRecord } from "@/lib/schools/csv";
import { SCHOOL_DIVISIONS } from "@/lib/validation/school";
import { makeSchoolMatcher } from "@/lib/schools/names";
import { TARGET_STATUSES } from "@/lib/validation/target";

export type ListField = "school" | "division" | "city" | "state" | "conference" | "coachName" | "coachRole" | "coachEmail" | "coachPhone" | "status" | "lastCommunication" | "visitDate" | "notes";

// The workbook's headers, as the A3 tabs spell them, with the spellings
// a hand-made sheet is likely to use. Matched ignoring case and spaces.
const HEADER_FIELDS: Record<string, ListField> = {
  "school name": "school",
  school: "school",
  division: "division",
  city: "city",
  state: "state",
  conference: "conference",
  region: "conference",
  "coach name": "coachName",
  coach: "coachName",
  "coach role": "coachRole",
  "coach email": "coachEmail",
  "coach phone": "coachPhone",
  status: "status",
  "last communication": "lastCommunication",
  "visit date": "visitDate",
  notes: "notes",
};

// Columns the workbook carries that the app works out for itself.
const NOT_TAKEN: Record<string, string> = {
  "#": "a row number",
  priority: "the athlete's own ranking; the board orders by status",
  academic: "the app scores academic fit itself",
  athletic: "the app scores athletic fit itself",
  overall: "the app scores the overall itself",
};

// A list bigger than this is refused past the line, by name, never cut
// in silence. Assignment 3 asks for 50 schools across both tabs.
export const MAX_LIST_ROWS = 300;

export interface IgnoredColumn {
  header: string;
  why: string;
}

export interface ListSchool {
  id: string;
  name: string;
  division: string | null;
}

export interface PlannedTarget {
  schoolId: string;
  schoolName: string;
  status: (typeof TARGET_STATUSES)[number];
  coachName: string | null;
  notes: string | null;
  visitDate: string | null;
}

export interface PlannedContact {
  name: string;
  schoolId: string;
  email: string | null;
  phone: string | null;
  notes: string | null;
}

export interface PlannedRow {
  line: number;
  school: string;
  outcome: "add" | "skip" | "fail";
  reason: string;
  warnings: string[];
  target?: PlannedTarget;
  contact?: PlannedContact;
}

export interface CollegeListPlan {
  // A problem with the file as a whole (no header row): nothing to plan.
  fileError: string | null;
  ignoredColumns: IgnoredColumn[];
  rows: PlannedRow[];
}

const norm = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// A real calendar date, from 2026-11-20, 11/20/2026 or 11/20/26.
export function readDate(raw: string): string | null {
  const t = raw.trim();
  let y: number, m: number, d: number;
  let hit = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(t);
  if (hit) [y, m, d] = [Number(hit[1]), Number(hit[2]), Number(hit[3])];
  else {
    hit = /^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/.exec(t);
    if (!hit) return null;
    [m, d, y] = [Number(hit[1]), Number(hit[2]), Number(hit[3])];
    if (y < 100) y += 2000;
  }
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

function pickDelimiter(text: string): "," | "\t" {
  const lines = text.split(/\r?\n/);
  // The header row, not a title row that happens to say "schools".
  const headerLine = lines.find((l) => /school name/i.test(l)) ?? lines.find((l) => /(^|[\t,])\s*school\s*([\t,]|$)/i.test(l)) ?? lines[0] ?? "";
  return headerLine.includes("\t") ? "\t" : ",";
}

// The text in brackets a student adds after a name ("(Fit)", "(Highly
// Interested)"), and the name without it.
function withoutBrackets(name: string): { bare: string; brackets: string } {
  const parts: string[] = [];
  const bare = name.replace(/\(([^)]*)\)/g, (_, inner: string) => {
    if (inner.trim()) parts.push(inner.trim());
    return " ";
  });
  return { bare: bare.replace(/\s+/g, " ").trim(), brackets: parts.join(", ") };
}

export function planCollegeList(
  text: string,
  ctx: { schools: ListSchool[]; onBoard: Set<string>; contactKeys: Set<string> },
): CollegeListPlan {
  const records: CsvRecord[] = tokenizeCsv(text, pickDelimiter(text));
  const headerAt = records.findIndex((r) => r.fields.some((f) => HEADER_FIELDS[norm(f)] === "school"));
  if (headerAt < 0) {
    return { fileError: "No header row with a School Name column was found. Export the A3 tab as it is, header row included.", ignoredColumns: [], rows: [] };
  }

  const header = records[headerAt]!.fields;
  const col = new Map<ListField, number>();
  const ignoredColumns: IgnoredColumn[] = [];
  header.forEach((h, i) => {
    const key = norm(h);
    if (!key) return;
    const field = HEADER_FIELDS[key];
    if (field && !col.has(field)) col.set(field, i);
    else if (field) ignoredColumns.push({ header: h.trim(), why: "a second column with this name; the first one is used" });
    else ignoredColumns.push({ header: h.trim(), why: NOT_TAKEN[key] ?? "not a field the app keeps" });
  });

  // One matcher for every name a list may use (src/lib/schools/names.ts).
  const match = makeSchoolMatcher(ctx.schools);

  const seen = new Map<string, number>();
  const rows: PlannedRow[] = [];
  let counted = 0;

  for (const rec of records.slice(headerAt + 1)) {
    const get = (f: ListField) => {
      const i = col.get(f);
      return i === undefined ? "" : (rec.fields[i] ?? "").trim();
    };
    const raw = get("school");
    if (!raw) {
      rows.push({ line: rec.line, school: "", outcome: "skip", reason: "No school name on this row.", warnings: [] });
      continue;
    }
    counted += 1;
    const refuse = (reason: string): PlannedRow => ({ line: rec.line, school: raw, outcome: "fail", reason, warnings: [] });
    if (counted > MAX_LIST_ROWS) {
      rows.push(refuse(`The list is over ${MAX_LIST_ROWS} schools. Import the rest in a second file.`));
      continue;
    }

    const warnings: string[] = [];

    // The school: its name as written, then the same name with any
    // bracketed words read past. A full name ("Columbia University") finds
    // the short one on file ("Columbia"), and the row says so.
    let named = match(raw);
    let bracketNote = "";
    if (!named.school) {
      const { bare, brackets } = withoutBrackets(raw);
      if (bare && bare !== raw) {
        const again = match(bare);
        if (again.school) {
          named = again;
          bracketNote = brackets;
          warnings.push(`Read as ${again.school.name}; the words in brackets were kept in the notes.`);
        }
      }
    } else if (named.how !== "exact") {
      warnings.push(`Read as ${named.school.name}, the name on file.`);
    }
    if (!named.school) {
      rows.push(
        refuse(
          named.reason === "ambiguous"
            ? `"${raw}" could be ${named.candidates.map((c) => c.name).join(" or ")}. Add this one from the board, where you can pick which.`
            : `No school named "${raw}" is on file. Use the school's full official name, or add the school under Schools first.`,
        ),
      );
      continue;
    }
    const school = named.school;

    // Status, in the app's words; blank is Target.
    const statusRaw = get("status");
    const status = statusRaw ? TARGET_STATUSES.find((s) => norm(s) === norm(statusRaw)) : "Target";
    if (!status) {
      rows.push(refuse(`Status "${statusRaw}" is not one the board uses: ${TARGET_STATUSES.join(", ")}.`));
      continue;
    }
    if (status === "Committed") {
      rows.push(refuse("A commitment is marked on the target itself, where it closes the athlete's other targets. Import it as In Contact or Offer, then mark it Committed."));
      continue;
    }

    // A value that is not what its column holds is kept, word for word,
    // in the notes with a warning, never dropped and never a reason to
    // lose the school (the Nov 29 dry run: one real list had a web
    // address in Visit Date on every row).
    const keptNotes: string[] = [];
    const visitRaw = get("visitDate");
    const visitDate = visitRaw ? readDate(visitRaw) : null;
    if (visitRaw && !visitDate) {
      keptNotes.push(`Visit Date in the list: ${visitRaw}`);
      warnings.push(`Visit Date "${visitRaw}" is not a date, so it was kept in the notes instead.`);
    }
    const lastRaw = get("lastCommunication");
    const lastOn = lastRaw ? readDate(lastRaw) : null;
    if (lastRaw && !lastOn) {
      keptNotes.push(`Last Communication in the list: ${lastRaw}`);
      warnings.push(`Last Communication "${lastRaw}" is not a date, so it was kept in the notes instead.`);
    }

    const coachName = get("coachName");
    const coachRole = get("coachRole");
    const emailCell = get("coachEmail");
    // The address inside the cell ("mailto:a@b.edu (assistant)" holds
    // one); whatever else the cell says goes to the coach's notes.
    const found = emailCell.replace(/mailto:/gi, " ").match(/[^\s@()<>,;:"']+@[^\s@()<>,;:"']+\.[^\s@()<>,;:"']+/);
    const email = found && EMAIL.test(found[0]) ? found[0] : null;
    const emailLeft = emailCell.replace(/mailto:/gi, "").replace(email ?? "\u0000", "").replace(/[()]/g, " ").replace(/\s+/g, " ").trim();
    const contactNotes: string[] = [];
    if (emailCell && !email) {
      contactNotes.push(`Email cell in the list: ${emailCell}`);
      warnings.push(`Coach Email "${emailCell}" holds no email address, so it was kept in the coach's notes.`);
    } else if (emailLeft) {
      contactNotes.push(emailLeft);
      warnings.push(`Coach Email also said "${emailLeft}"; that was kept in the coach's notes.`);
    }
    const phoneCell = get("coachPhone");
    const phone = phoneCell && /\d{3}/.test(phoneCell) ? phoneCell : null;
    if (phoneCell && !phone) {
      contactNotes.push(`Phone cell in the list: ${phoneCell}`);
      warnings.push(`Coach Phone "${phoneCell}" is not a phone number, so it was kept in the coach's notes.`);
    }
    if (!coachName && (emailCell || phoneCell)) {
      keptNotes.push(`Coach details in the list with no name: ${[emailCell, phoneCell].filter(Boolean).join(", ")}`);
      warnings.push("A coach email or phone is filled in with no Coach Name, so no contact was made; the details were kept in the notes.");
    }

    const division = get("division");
    if (division && !SCHOOL_DIVISIONS.some((d) => norm(d) === norm(division))) warnings.push(`Division "${division}" is not one of the app's words; the school on file is ${school.division ?? "without a division"}.`);
    else if (division && school.division && norm(division) !== norm(school.division)) warnings.push(`The list says ${division}; the school on file is ${school.division}.`);

    if (seen.has(school.id)) {
      rows.push({ line: rec.line, school: raw, outcome: "skip", reason: `Listed twice in this file; line ${seen.get(school.id)} is the one used.`, warnings: [] });
      continue;
    }
    seen.set(school.id, rec.line);
    if (ctx.onBoard.has(school.id)) {
      rows.push({ line: rec.line, school: raw, outcome: "skip", reason: "Already on this athlete's board. Nothing was changed.", warnings: [] });
      continue;
    }

    const noteParts = [get("notes"), bracketNote ? `From the list: ${bracketNote}` : "", lastOn ? `Last communication: ${lastOn} (from the college list)` : "", ...keptNotes].filter(Boolean);
    const target: PlannedTarget = {
      schoolId: school.id,
      schoolName: school.name,
      status,
      coachName: coachName || null,
      notes: noteParts.length ? noteParts.join("\n") : null,
      visitDate,
    };
    let contact: PlannedContact | undefined;
    if (coachName) {
      const key = `${norm(coachName)}|${school.id}`;
      if (ctx.contactKeys.has(key)) warnings.push(`${coachName} is already a contact for this athlete at ${school.name}; no second contact was made.`);
      else {
        contact = { name: coachName, schoolId: school.id, email, phone, notes: [coachRole ? `${coachRole}, ${school.name}` : school.name, ...contactNotes].join("\n") };
        ctx.contactKeys.add(key);
      }
    }
    rows.push({ line: rec.line, school: raw, outcome: "add", reason: `Added as ${status}.`, warnings, target, contact });
  }

  return { fileError: null, ignoredColumns, rows };
}

export function planSummary(rows: readonly { outcome: "add" | "skip" | "fail" }[]): { added: number; skipped: number; failed: number } {
  return {
    added: rows.filter((r) => r.outcome === "add").length,
    skipped: rows.filter((r) => r.outcome === "skip").length,
    failed: rows.filter((r) => r.outcome === "fail").length,
  };
}
