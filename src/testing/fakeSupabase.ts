import { ensureViewAsSession, fakeEndViewAs, fakeFamilySendDocument, fakeLinkDocument, fakeRpc, fakeStartViewAs, fakeSubmitAssignment } from "./fakeRpc";
import { transitionFor, type Lifecycle } from "@/lib/vault/lifecycle";

// An in-memory stand-in for the Supabase client, good enough to render a
// page and nothing more.
//
// Why this exists. Every page in this app is a `force-dynamic` server
// component, so `npm run build` type-checks them and never executes one.
// Nothing in the repo has ever run a page. The prototype is a second
// implementation of the same screens and proves nothing about the real
// ones: it shares the engine modules and none of the page code.
//
// So a whole class of bug had no check anywhere. Reading a field off a
// row that is null, mapping over something that came back as an object
// rather than an array, an embed that arrives as `{...}` on one query and
// `[{...}]` on another: all of them are runtime throws that tsc cannot
// see through an `as` cast, and every one of them is a blank screen.
//
// What this is NOT. It is not PostgREST. It supports the subset of the
// query builder the app actually uses, and it throws loudly on anything
// it does not implement rather than returning an empty result, because a
// silent empty result would make the render pass for the wrong reason.
// Column NAMES are not its job either: src/laws/schemaLaws.test.ts checks
// those against the migrations, which is the authoritative source.
//
// The one behaviour worth calling out is the embed shape. PostgREST
// returns a single object for a many-to-one embed and an array for a
// one-to-many, and the app has a `unwrap()` helper in three files because
// of it. This fake reproduces that difference rather than always
// returning an array, since always returning an array is precisely the
// assumption those helpers exist to survive.

export type Row = Record<string, unknown>;
export type Dataset = Record<string, Row[]>;

// Every write the fake was asked to perform, in order. Rendering a page
// never writes, so for the read harness this stays empty and proves it.
// For the action harness it is the whole point: an action's job is to
// authorize, validate, and then write the right row to the right table
// with the right org_id, and none of that is observable any other way.
export interface RecordedWrite {
  op: "insert" | "update" | "upsert" | "delete";
  table: string;
  rows: Row[];
  // The filters in force when an update or delete ran. An action that
  // forgets `.eq("org_id", ...)` writes across orgs, and the only place
  // that is visible is here.
  filters: Array<{ column: string; value: unknown }>;
  onConflict?: string;
  // Set when the write was made inside a SECURITY DEFINER function rather
  // than by the caller's own query, so a law can tell the one write a
  // family login is allowed (submit_assignment's) from a query it made.
  via?: string;
}

// Which embedded name resolves to which table, and whether it comes back
// as one row or many. Taken from the foreign keys in migrations/, so a
// join the app writes and the schema does not have is a loud failure
// here rather than an empty object.
interface EmbedSpec {
  table: string;
  // The column on the CHILD side that points at the parent row.
  foreignKey: string;
  // many-to-one arrives as an object; one-to-many as an array.
  many: boolean;
}

const EMBEDS: Record<string, Record<string, EmbedSpec>> = {
  recruiting_targets: {
    athletes: { table: "athletes", foreignKey: "athlete_id", many: false },
    schools: { table: "schools", foreignKey: "school_id", many: false },
  },
  org_members: {
    users: { table: "users", foreignKey: "user_id", many: false },
    orgs: { table: "orgs", foreignKey: "org_id", many: false },
  },
  ncaa_approved_course_lists: {
    ncaa_approved_courses: { table: "ncaa_approved_courses", foreignKey: "list_id", many: true },
  },
  org_approved_course_lists: {
    org_approved_courses: { table: "org_approved_courses", foreignKey: "list_id", many: true },
  },
  documents: {
    athletes: { table: "athletes", foreignKey: "athlete_id", many: false },
  },
  board_meetings: {
    boards: { table: "boards", foreignKey: "board_id", many: false },
  },
  board_members: {
    boards: { table: "boards", foreignKey: "board_id", many: false },
    donors: { table: "donors", foreignKey: "donor_id", many: false },
  },
  gifts: {
    donors: { table: "donors", foreignKey: "donor_id", many: false },
    campaigns: { table: "campaigns", foreignKey: "campaign_id", many: false },
  },
  pledges: {
    donors: { table: "donors", foreignKey: "donor_id", many: false },
    campaigns: { table: "campaigns", foreignKey: "campaign_id", many: false },
  },
  contacts: {
    schools: { table: "schools", foreignKey: "school_id", many: false },
  },
  athlete_courses: {
    athletes: { table: "athletes", foreignKey: "athlete_id", many: false },
  },
  athlete_school_fits: {
    schools: { table: "schools", foreignKey: "school_id", many: false },
    athletes: { table: "athletes", foreignKey: "athlete_id", many: false },
  },
  athlete_metrics: {
    athletes: { table: "athletes", foreignKey: "athlete_id", many: false },
  },
  org_school_notes: {
    schools: { table: "schools", foreignKey: "school_id", many: false },
  },
  athlete_guardians: {
    athletes: { table: "athletes", foreignKey: "athlete_id", many: false },
    users: { table: "users", foreignKey: "user_id", many: false },
  },
  // Migration 0039: the advisor on an athlete and on a check-in, the
  // author of a message. Each table has exactly one key to users, so the
  // bare embed name is unambiguous in PostgREST too.
  athletes: {
    users: { table: "users", foreignKey: "advisor_id", many: false },
  },
  athlete_checkins: {
    users: { table: "users", foreignKey: "advisor_id", many: false },
  },
  athlete_messages: {
    users: { table: "users", foreignKey: "author_id", many: false },
  },
  // Migration 0044: who did the thing a log row records. One key to
  // users (actor_id), so the bare embed name is unambiguous.
  activity_log: {
    users: { table: "users", foreignKey: "actor_id", many: false },
    athletes: { table: "athletes", foreignKey: "athlete_id", many: false },
  },
  // Migration 0046: an assignment belongs to one athlete.
  assignments: {
    athletes: { table: "athletes", foreignKey: "athlete_id", many: false },
  },
};

interface Filter {
  kind: "eq" | "is" | "in" | "not_in" | "neq" | "not" | "gte" | "ilike" | "or" | "overlaps";
  column: string;
  value: unknown;
}

// PostgREST's ilike: % is any run of characters, _ is one, a backslash
// makes the next character literal (Postgres's default LIKE escape, which
// escapeIlike in src/lib/lookup/nameKey.ts relies on), and the comparison
// ignores case. Anything else in the pattern is literal.
function ilikeMatches(value: unknown, pattern: string): boolean {
  if (value === null || value === undefined) return false;
  let rx = "";
  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i];
    if (ch === "\\" && i + 1 < pattern.length) {
      rx += pattern[++i].replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    } else if (ch === "%") rx += "[\\s\\S]*";
    else if (ch === "_") rx += "[\\s\\S]";
    else rx += ch.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`^${rx}$`, "i").test(String(value));
}

// One branch of an .or() expression, in PostgREST's own spelling:
// "column.op.value". Only the operators the app actually uses are
// understood; anything else is a gap the fake should report rather
// than quietly match.
function parseOrBranch(expr: string, onUnsupported: (what: string) => never): Filter {
  const m = expr.match(/^([\w.]+)\.(\w+)\.([\s\S]*)$/);
  if (!m) onUnsupported(`.or() branch "${expr}" is not "column.op.value"`);
  const [, column, op, raw] = m!;
  const value = raw === "null" ? null : raw === "true" ? true : raw === "false" ? false : raw.replace(/^"([\s\S]*)"$/, "$1");
  if (op === "eq") return { kind: "eq", column, value };
  if (op === "neq") return { kind: "neq", column, value };
  if (op === "is") return { kind: "is", column, value };
  if (op === "gte") return { kind: "gte", column, value };
  if (op === "ilike") return { kind: "ilike", column, value };
  if (op === "in") return { kind: "in", column, value: String(value).replace(/^\(|\)$/g, "").split(",").filter(Boolean) };
  return onUnsupported(`.or() operator "${op}" on column "${column}"`);
}

function splitTop(s: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = "";
  for (const ch of s) {
    if (ch === "(") depth++;
    if (ch === ")") depth--;
    if (ch === "," && depth === 0) {
      out.push(cur);
      cur = "";
    } else cur += ch;
  }
  if (cur.trim()) out.push(cur);
  return out.map((x) => x.trim()).filter(Boolean);
}

const MAX_ROWS = 1000;
// And its refusal: a filter's ids travel in the URL, and production
// answered 400 to one naming all 640 schools (2026-12-22).
const MAX_IDS_IN_URL = 300;

export class FakeQuery implements PromiseLike<{ data: unknown; error: unknown }> {
  private filters: Filter[] = [];
  private selectList = "*";
  private orderBy: { column: string; ascending: boolean }[] = [];
  private limitTo: number | null = null;
  private window: { from: number; to: number } | null = null;
  private wantsSingle: "single" | "maybe" | null = null;
  private writes: { op: "insert" | "update" | "upsert" | "delete"; values?: Row | Row[]; onConflict?: string } | null = null;

  constructor(
    private data: Dataset,
    private table: string,
    private onUnsupported: (what: string) => never,
    private recorded: RecordedWrite[],
    private failOn: (table: string, op: string) => string | null,
    // The service role, which RLS does not stop: the one client that may
    // delete a document (deleteDocument, Oct 11).
    private serviceRole = false,
    // Refuses a write the way a row level security policy does, with the
    // error a client sees. Set for a client that is viewing as someone
    // (every write) and for view_as_sessions (always: only the two
    // functions write it). A refused write is not recorded: it never
    // happened.
    private guard: (table: string, op: string) => { code: string; message: string } | null = () => null,
  ) {}

  select(list?: string) {
    if (list) this.selectList = list;
    return this;
  }
  eq(column: string, value: unknown) {
    this.filters.push({ kind: "eq", column, value });
    return this;
  }
  neq(column: string, value: unknown) {
    this.filters.push({ kind: "neq", column, value });
    return this;
  }
  is(column: string, value: unknown) {
    this.filters.push({ kind: "is", column, value });
    return this;
  }
  in(column: string, value: unknown[]) {
    this.filters.push({ kind: "in", column, value });
    return this;
  }
  not(column: string, op: string, value: unknown) {
    if (op === "in") this.filters.push({ kind: "not_in", column, value: String(value).replace(/^\(|\)$/g, "").split(",").filter(Boolean) });
    else this.filters.push({ kind: "not", column, value });
    return this;
  }
  // PostgREST's `ov`: the array column shares at least one element.
  overlaps(column: string, value: unknown[]) {
    this.filters.push({ kind: "overlaps", column, value });
    return this;
  }
  gte(column: string, value: unknown) {
    this.filters.push({ kind: "gte", column, value });
    return this;
  }
  order(column: string, opts?: { ascending?: boolean }) {
    this.orderBy.push({ column, ascending: opts?.ascending !== false });
    return this;
  }
  limit(n: number) {
    this.limitTo = n;
    return this;
  }
  range(from: number, to: number) {
    this.window = { from, to };
    return this;
  }
  single() {
    this.wantsSingle = "single";
    return this;
  }
  maybeSingle() {
    this.wantsSingle = "maybe";
    return this;
  }
  insert(values: Row | Row[]) {
    this.writes = { op: "insert", values };
    return this;
  }
  update(values: Row) {
    this.writes = { op: "update", values };
    return this;
  }
  upsert(values: Row | Row[], opts?: { onConflict?: string }) {
    this.writes = { op: "upsert", values, onConflict: opts?.onConflict };
    return this;
  }
  delete() {
    this.writes = { op: "delete" };
    return this;
  }
  or(expression: string) {
    const branches = splitTop(expression).map((b) => parseOrBranch(b, this.onUnsupported));
    this.filters.push({ kind: "or", column: "", value: branches });
    return this;
  }
  ilike(column: string, pattern: string) {
    this.filters.push({ kind: "ilike", column, value: pattern });
    return this;
  }

  private matches(row: Row): boolean {
    return this.filters.every((f) => this.matchesFilter(row, f));
  }

  private matchesFilter(row: Row, f: Filter): boolean {
    if (f.kind === "or") return (f.value as Filter[]).some((sub) => this.matchesFilter(row, sub));
    const v = row[f.column];
    if (f.kind === "ilike") return ilikeMatches(v, String(f.value));
    if (f.kind === "eq") return v === f.value;
    if (f.kind === "neq") return v !== f.value;
    if (f.kind === "is") return f.value === null ? v === null || v === undefined : v === f.value;
    if (f.kind === "in") return (f.value as unknown[]).includes(v);
    if (f.kind === "not") return v !== f.value;
    if (f.kind === "not_in") return !(f.value as unknown[]).includes(v);
    if (f.kind === "overlaps") return Array.isArray(v) && (f.value as unknown[]).some((x) => v.includes(x));
    if (f.kind === "gte") return v !== null && v !== undefined && (v as string | number) >= (f.value as string | number);
    return true;
  }

  private project(row: Row): Row {
    if (this.selectList.trim() === "*") return { ...row };
    const out: Row = {};
    for (const part of splitTop(this.selectList)) {
      const embed = part.match(/^(\w+)\s*(?:!\w+)?\s*\(([\s\S]*)\)$/);
      if (embed) {
        const spec = EMBEDS[this.table]?.[embed[1]];
        if (!spec) this.onUnsupported(`embed "${embed[1]}" on ${this.table} has no foreign key in the fake's EMBEDS map`);
        const child = this.data[spec.table] ?? [];
        // A many-to-one embed joins on THIS row's column; a one-to-many
        // joins on the child's.
        const related = spec.many
          ? child.filter((c) => c[spec.foreignKey] === row.id)
          : child.filter((c) => c.id === row[spec.foreignKey]);
        const inner = related.map((c) => {
          const q = new FakeQuery(this.data, spec.table, this.onUnsupported, this.recorded, this.failOn, this.serviceRole, this.guard);
          q.selectList = embed[2];
          return q.project(c);
        });
        out[embed[1]] = spec.many ? inner : (inner[0] ?? null);
        continue;
      }
      const name = part.replace(/^\w+\s*:\s*/, "").trim();
      if (!/^\w+$/.test(name)) continue;
      out[name] = row[name] ?? null;
    }
    return out;
  }

  private documentRefusal(rows: Row[], table: Row[]): string | null {
    const op = this.writes!.op;
    if (op === "delete") return this.serviceRole ? null : "documents: permission denied, nothing signed in can delete a document";
    if (op === "insert") {
      const objects = this.data.storage_objects ?? [];
      for (const r of rows) {
        const lifecycle = (r.lifecycle as string | undefined) ?? "needs_review";
        if (lifecycle !== "uploaded" && lifecycle !== "needs_review") return `documents: a new document starts as Uploaded, not ${lifecycle}`;
        for (const p of [...((r.storage_paths as string[] | undefined) ?? []), ...((r.original_paths as string[] | undefined) ?? [])]) {
          if (!objects.some((o) => o.bucket === "documents" && o.name === p)) return `documents: ${p} is not in storage`;
        }
      }
    }
    if (op === "update") {
      const patch = rows[0] ?? {};
      for (const row of table) {
        if (!this.matches(row)) continue;
        for (const col of FROZEN_DOCUMENT_COLUMNS) {
          if (col in patch && JSON.stringify(patch[col]) !== JSON.stringify(row[col])) return "documents: the original file record is never changed";
        }
        if ("lifecycle" in patch && patch.lifecycle !== row.lifecycle) {
          const from = row.lifecycle as Lifecycle | undefined;
          const to = patch.lifecycle as Lifecycle;
          if (!from || !transitionFor(from, to)) return `documents: ${from} to ${to} is not an allowed move`;
        }
      }
    }
    return null;
  }

  private run(): { data: unknown; error: unknown } {
    const table = this.data[this.table];
    if (!table) this.onUnsupported(`table "${this.table}" is not in the fixture`);
    if (this.filters.some((f) => (f.kind === "in" || f.kind === "not_in") && (f.value as unknown[]).length > MAX_IDS_IN_URL)) {
      return { data: null, error: { message: "400 Bad Request: the URL is too long" } };
    }

    if (this.writes) {
      const refused = this.guard(this.table, this.writes.op);
      if (refused) return { data: null, error: refused };
      const forced = this.failOn(this.table, this.writes.op);
      if (forced) return { data: null, error: { message: forced } };

      const values = this.writes.values;
      const rows = values === undefined ? [] : Array.isArray(values) ? values : [values];
      this.recorded.push({
        op: this.writes.op,
        table: this.table,
        rows,
        filters: this.filters.map((f) => ({ column: f.column, value: f.value })),
        onConflict: this.writes.onConflict,
      });

      // The row is written into the dataset so that a chained
      // `.select().single()` gets something back, which several actions
      // rely on to learn the new row's id. An id is minted here when the
      // caller did not supply one, the way a default would.
      const inserted: Row[] = [];
      if (this.writes.op === "upsert" && this.writes.onConflict) {
        // Postgres replaces the row that shares the conflict columns.
        const keys = this.writes.onConflict.split(",").map((k) => k.trim());
        for (const r of rows) {
          const idx = table.findIndex((t) => keys.every((k) => t[k] === r[k]));
          if (idx >= 0) table.splice(idx, 1);
        }
      }
      // The document vault's rules (migration 0048), mirrored so an
      // action under test meets the same refusals the database gives it.
      // The real triggers are proven against Postgres in rls_test.sql.
      if (this.table === "documents") {
        const refusal = this.documentRefusal(rows, table);
        if (refusal) return { data: null, error: { message: refusal } };
      }
      if (this.writes.op === "delete") {
        // Postgres answers a delete's returning clause with the rows
        // that went, so `.delete().select("id")` can say how many.
        for (let i = table.length - 1; i >= 0; i--) if (this.matches(table[i])) inserted.unshift(...table.splice(i, 1));
      }
      // An update changes the rows the filters match, in place, and
      // answers with those rows: an action that claims a row with
      // `.update().eq("status", "pending").select()` gets nothing back
      // when the row has moved on, the way Postgres answers.
      if (this.writes.op === "update") {
        const values = rows[0] ?? {};
        for (const row of table) {
          if (!this.matches(row)) continue;
          Object.assign(row, values);
          inserted.push(row);
        }
      }
      if (this.writes.op === "insert" || this.writes.op === "upsert") {
        for (const r of rows) {
          const row = { id: r.id ?? `fake-${this.table}-${table.length + inserted.length + 1}`, ...columnDefaults(this.table), ...r };
          table.push(row);
          inserted.push(row);
        }
      }

      if (this.wantsSingle) {
        const one = inserted[0] ?? null;
        return { data: one ? this.project(one) : null, error: null };
      }
      return { data: inserted.map((r) => this.project(r)), error: null };
    }

    let rows = table.filter((r) => this.matches(r));
    if (this.orderBy.length > 0) {
      rows = [...rows].sort((a, b) => {
        for (const { column, ascending } of this.orderBy) {
          const x = a[column];
          const y = b[column];
          if (x === y) continue;
          if (x === null || x === undefined) return 1;
          if (y === null || y === undefined) return -1;
          return (x < y ? -1 : 1) * (ascending ? 1 : -1);
        }
        return 0;
      });
    }
    if (this.window) rows = rows.slice(this.window.from, this.window.to + 1);
    if (this.limitTo !== null) rows = rows.slice(0, this.limitTo);
    // Production's row cap (PostgREST max-rows): whatever was asked for,
    // no answer is longer, and nothing says it was cut.
    rows = rows.slice(0, MAX_ROWS);

    const projected = rows.map((r) => this.project(r));

    if (this.wantsSingle) {
      if (projected.length === 1) return { data: projected[0], error: null };
      if (this.wantsSingle === "maybe" && projected.length === 0) return { data: null, error: null };
      return { data: null, error: { message: `expected one row from ${this.table}, got ${projected.length}` } };
    }
    return { data: projected, error: null };
  }

  then<R1 = { data: unknown; error: unknown }, R2 = never>(
    onfulfilled?: ((value: { data: unknown; error: unknown }) => R1 | PromiseLike<R1>) | null,
    onrejected?: ((reason: unknown) => R2 | PromiseLike<R2>) | null,
  ): PromiseLike<R1 | R2> {
    return Promise.resolve(this.run()).then(onfulfilled, onrejected);
  }
}

// Columns the real tables fill in themselves, which the fake has to fill in
// too or a row written through it reads back differently from one in
// Postgres. Kept to the tables where something reads the column: the Doc AI
// ledger is counted by month (created_at), so a call logged through the
// fake has to carry the time it was made.
// The columns migration 0048 freezes once a document row exists.
const FROZEN_DOCUMENT_COLUMNS = ["org_id", "file_name", "file_size", "media_type", "format", "content_hash", "storage_paths", "original_paths", "uploaded_by", "created_at"];

function columnDefaults(table: string): Row {
  if (table === "docai_usage") return { created_at: new Date().toISOString() };
  // The database stamps the time of a log row; nothing else does.
  if (table === "activity_log") return { created_at: new Date().toISOString() };
  if (table === "documents") return { lifecycle: "needs_review", lifecycle_changed_at: new Date().toISOString(), original_paths: [], created_at: new Date().toISOString() };
  return {};
}

export interface FakeClientOptions {
  // The signed-in user. Null renders the signed-out path.
  userId: string | null;
  // Collects every write. Pass one in to assert on what an action did.
  recorded?: RecordedWrite[];
  // Force a database error on one table and operation, so the error
  // branch of an action is reachable. Every action has one and none of
  // them had ever run.
  failOn?: (table: string, op: string) => string | null;
  // The service-role client: bypasses the document delete refusal, as the
  // real service role bypasses RLS.
  serviceRole?: boolean;
  // Make every email-sending auth call (sign-in link, invitation) answer
  // with this error, the way Supabase does when its mailer refuses.
  authFail?: string;
  // The id of the person this user is viewing as (migration 0074), or
  // null. This models the CALLER'S client, the one row level security
  // applies to, and does three things the database does:
  //   1. every insert, update, upsert and delete, and every storage
  //      upload and remove, is refused with 42501 and not recorded, and
  //      create_org, log_family_message and submit_assignment refuse with
  //      42501 ("read only while viewing as someone else"), the gate on
  //      every write policy and function;
  //   2. the identity the read functions answer for (member_program and
  //      the rest) is the target's, as private._effective_uid() makes it;
  //   3. a live session for (userId, viewing) is in the dataset's
  //      view_as_sessions, so the app's own read of it finds one.
  // auth.getUser() still answers with the real user, as the database's
  // auth.uid() does. Pass no `viewing` for a service-role client: it
  // bypasses row level security in the database, so the only refusal
  // there is the actor guard in the action, and a law that needs to see
  // a missing guard needs the write to go through.
  viewing?: string | null;
}

// public.create_org(name, slug), migration 0040, with the same refusals
// and the same Postgres error codes, so an action's error branches are
// reachable here: sign in first, or a caller holding any membership
// that is not owner (both 42501), a blank or long name or a malformed
// address (23514), a taken address (23505). On success the org row and
// the caller's owner row are written and recorded, and the new org's id
// comes back, as the real function returns it. The new org edits the
// shared directory only when no org existed before the call.
const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;

function fakeCreateOrg(
  data: Dataset,
  userId: string | null,
  args: Record<string, unknown>,
  recorded: RecordedWrite[],
  failOn: (table: string, op: string) => string | null,
): { data: string | null; error: { message: string; code: string } | null } {
  const refuse = (code: string, message: string) => ({ data: null, error: { code, message: `create_org: ${message}` } });
  if (!userId || !(data.users ?? []).some((u) => u.id === userId)) return refuse("42501", "sign in first");
  if ((data.org_members ?? []).some((m) => m.user_id === userId && m.role !== "owner")) return refuse("42501", "only an owner, or someone in no organization yet, can start one");
  const name = String(args.name ?? "").trim();
  const slug = String(args.slug ?? "").trim().toLowerCase();
  if (!name) return refuse("23514", "a name is required");
  if (name.length > 120) return refuse("23514", "a name is 120 characters or fewer");
  if (!SLUG.test(slug) || slug.length < 2 || slug.length > 48) return refuse("23514", "a web address is 2 to 48 lowercase letters, numbers and single hyphens");
  const orgs = data.orgs ?? (data.orgs = []);
  if (orgs.some((o) => o.slug === slug)) return refuse("23505", "that web address is taken");
  const forced = failOn("orgs", "insert");
  if (forced) return { data: null, error: { code: "XX000", message: forced } };

  const id = `fake-org-${orgs.length + 1}`;
  const org: Row = { id, name, slug, role_labels: {}, modules: { recruiting: true, doc_ai: true, board_governance: false, donor_fundraising: false }, branding: {}, edits_shared_directory: orgs.length === 0, created_at: new Date().toISOString() };
  const member: Row = { user_id: userId, org_id: id, role: "owner" };
  orgs.push(org);
  (data.org_members ?? (data.org_members = [])).push(member);
  recorded.push({ op: "insert", table: "orgs", rows: [org], filters: [] });
  recorded.push({ op: "insert", table: "org_members", rows: [member], filters: [] });
  return { data: id, error: null };
}

// public.log_family_message(p_athlete), migration 0044, with the same
// refusals and codes: sign in first, or not linked to that athlete right
// now (a guardian row AND a live family membership in the athlete's org,
// as private._family_athlete_ids() reads it), both 42501. On success one
// activity_log row is written and recorded, signed as the caller, with
// the literal summary the SQL carries. No argument but the athlete's id
// is read, so nothing a caller sends can reach the summary.
function fakeLogFamilyMessage(
  data: Dataset,
  userId: string | null,
  args: Record<string, unknown>,
  recorded: RecordedWrite[],
  failOn: (table: string, op: string) => string | null,
): { data: null; error: { message: string; code: string } | null } {
  const refuse = (message: string) => ({ data: null, error: { code: "42501", message: `log_family_message: ${message}` } });
  if (!userId) return refuse("sign in first");
  const athleteId = typeof args.p_athlete === "string" ? args.p_athlete : null;
  const athlete = athleteId ? (data.athletes ?? []).find((a) => a.id === athleteId) : undefined;
  const linked =
    !!athlete &&
    (data.athlete_guardians ?? []).some((g) => g.athlete_id === athleteId && g.user_id === userId) &&
    (data.org_members ?? []).some((m) => m.user_id === userId && m.org_id === athlete.org_id && m.role === "family");
  if (!athlete || !linked) return refuse("not linked to that athlete");
  // Only for a message that exists and is not logged yet (the SQL compares
  // times; counting is the same rule here).
  const sent = (data.athlete_messages ?? []).filter((m) => m.athlete_id === athleteId && m.author_id === userId).length;
  const logged = (data.activity_log ?? []).filter((l) => l.actor_id === userId && l.athlete_id === athleteId && l.action === "message_sent").length;
  if (sent <= logged) return refuse("no unlogged message from you on that athlete");
  const forced = failOn("activity_log", "insert");
  if (forced) return { data: null, error: { code: "XX000", message: forced } };
  const log = data.activity_log ?? (data.activity_log = []);
  const row: Row = {
    id: `fake-activity_log-${log.length + 1}`,
    org_id: athlete.org_id,
    athlete_id: athleteId,
    actor_id: userId,
    action: "message_sent",
    subject_type: "message",
    subject_id: null,
    summary: "Sent a message",
    created_at: new Date().toISOString(),
  };
  log.push(row);
  recorded.push({ op: "insert", table: "activity_log", rows: [row], filters: [] });
  return { data: null, error: null };
}

export function createFakeClient(data: Dataset, opts: FakeClientOptions) {
  const unsupported = (what: string): never => {
    // Loud rather than empty. An unimplemented builder method returning
    // no rows would make a page render blank and the test pass, which is
    // the failure mode this whole harness exists to avoid.
    throw new Error(`fakeSupabase does not implement: ${what}`);
  };

  const recorded = opts.recorded ?? [];
  const failOn = opts.failOn ?? (() => null);
  const viewing = opts.viewing ?? null;
  if (viewing) {
    if (!opts.userId) throw new Error("fakeSupabase: viewing needs a signed-in user to be the viewer");
    ensureViewAsSession(data, opts.userId, viewing);
  }
  // Whose eyes the read functions use: the target's while viewing.
  const effectiveId = viewing ?? opts.userId;
  const guard = (table: string, op: string): { code: string; message: string } | null => {
    if (table === "view_as_sessions") return { code: "42501", message: `permission denied for table view_as_sessions (${op}): only start_view_as and end_view_as write it` };
    if (viewing) return { code: "42501", message: `new row violates row-level security policy for table "${table}" (read only while viewing as someone else)` };
    return null;
  };
  const viewingRefusal = (fn: string) => ({ data: null, error: { code: "42501", message: `${fn}: read only while viewing as someone else` } });

  return {
    from(table: string) {
      return new FakeQuery(data, table, unsupported, recorded, failOn, opts.serviceRole ?? false, guard);
    },
    // The summary functions of migration 0031, mirrored in fakeRpc.ts.
    // Awaitable like a query, so a page writes `await supabase.rpc(...)`.
    // create_org (migration 0040) and log_family_message (0044) write,
    // so they live here, next to the write log, rather than in the
    // read-only mirror; submit_assignment (0046) writes too and lives in
    // fakeRpc.ts beside the rest of the mirrors, handed the write log, as
    // does family_send_document (0066).
    async rpc(name: string, args: Record<string, unknown> = {}) {
      // start_view_as and end_view_as read the REAL caller, and end_view_as
      // is the one write allowed while viewing.
      if (name === "start_view_as") return fakeStartViewAs(data, opts.userId, args, recorded, failOn);
      if (name === "end_view_as") return fakeEndViewAs(data, opts.userId, recorded, failOn);
      // The three write functions refuse while viewing, before anything else.
      if (viewing && (name === "create_org" || name === "log_family_message" || name === "submit_assignment")) return viewingRefusal(name);
      if (name === "create_org") return fakeCreateOrg(data, opts.userId, args, recorded, failOn);
      if (name === "log_family_message") return fakeLogFamilyMessage(data, opts.userId, args, recorded, failOn);
      if (name === "submit_assignment") return fakeSubmitAssignment(data, opts.userId, args, recorded, failOn);
      // family_send_document (0066) writes as the caller, so it refuses while viewing too.
      if (viewing && name === "family_send_document") return viewingRefusal(name);
      if (name === "family_send_document") return fakeFamilySendDocument(data, opts.userId, args, recorded, failOn);
      // document_link_athlete (0078) writes as the caller, so it refuses while viewing too.
      if (viewing && name === "document_link_athlete") return viewingRefusal(name);
      if (name === "document_link_athlete") return fakeLinkDocument(data, opts.userId, args, recorded, failOn);
      return fakeRpc(data, effectiveId, name, args);
    },
    auth: {
      async getUser() {
        return { data: { user: opts.userId ? { id: opts.userId } : null }, error: null };
      },
      // The sign-in and invitation calls, recorded rather than performed.
      // Nothing here sends an email; a test asserts that the right call
      // was made with the right address and the right link.
      async signInWithOtp(args: { email: string; options?: Record<string, unknown> }) {
        recorded.push({ op: "insert", table: "auth:otp", rows: [{ email: args.email, ...(args.options ?? {}) }], filters: [] });
        if (opts.authFail) return { data: { user: null, session: null }, error: { message: opts.authFail } };
        // What Supabase answers for an address with no account when
        // shouldCreateUser is off. The wording is its own.
        const known = (data.users ?? []).some((u) => u.email === args.email);
        if (!known && args.options?.shouldCreateUser === false) {
          return { data: { user: null, session: null }, error: { message: "Signups not allowed for otp" } };
        }
        return { data: { user: null, session: null }, error: null };
      },
      async signInWithPassword(args: { email: string; password: string }) {
        recorded.push({ op: "insert", table: "auth:password", rows: [{ email: args.email }], filters: [] });
        const known = (data.users ?? []).some((u) => u.email === args.email);
        return known && args.password === "correct-password" ? { data: { user: { id: "u" }, session: {} }, error: null } : { data: { user: null, session: null }, error: { message: "Invalid login credentials" } };
      },
      async signOut() {
        recorded.push({ op: "delete", table: "auth:session", rows: [{ user: opts.userId }], filters: [] });
        return { error: null };
      },
      async verifyOtp(args: { token_hash: string; type: string }) {
        recorded.push({ op: "insert", table: "auth:verify", rows: [{ ...args }], filters: [] });
        return args.token_hash === "expired" ? { data: {}, error: { message: "Token has expired or is invalid" } } : { data: {}, error: null };
      },
      async exchangeCodeForSession(code: string) {
        recorded.push({ op: "insert", table: "auth:exchange", rows: [{ code }], filters: [] });
        return code === "expired" ? { data: {}, error: { message: "invalid code" } } : { data: {}, error: null };
      },
      admin: {
        async updateUserById(id: string, attrs: { email?: string; email_confirm?: boolean }) {
          if (opts.authFail) return { data: { user: null }, error: { message: opts.authFail } };
          const user = (data.users ?? []).find((u) => u.id === id);
          if (!user) return { data: { user: null }, error: { message: "User not found" } };
          if (attrs.email) user.email = attrs.email;
          recorded.push({ op: "update", table: "auth:update", rows: [{ id, email: attrs.email ?? null }], filters: [] });
          return { data: { user: { id, email: user.email } }, error: null };
        },
        async createUser(args: { email: string; email_confirm?: boolean; user_metadata?: Record<string, unknown> }) {
          if (opts.authFail) return { data: { user: null }, error: { message: opts.authFail } };
          const users = data.users ?? (data.users = []);
          const id = `fake-user-${users.length + 1}`;
          users.push({ id, email: args.email, full_name: String(args.user_metadata?.full_name ?? "") });
          // Recorded under its own name: a test can see that no invite went out.
          recorded.push({ op: "insert", table: "auth:create", rows: [{ email: args.email, email_confirm: args.email_confirm ?? false }], filters: [] });
          return { data: { user: { id, email: args.email } }, error: null };
        },
        async inviteUserByEmail(email: string, options?: { data?: Record<string, unknown>; redirectTo?: string }) {
          if (opts.authFail) return { data: { user: null }, error: { message: opts.authFail } };
          const users = data.users ?? (data.users = []);
          const id = `fake-user-${users.length + 1}`;
          // What the trigger in migration 0017 does on the real database.
          users.push({ id, email, full_name: String(options?.data?.full_name ?? "") });
          recorded.push({ op: "insert", table: "auth:invite", rows: [{ email, ...(options ?? {}) }], filters: [] });
          return { data: { user: { id, email } }, error: null };
        },
      },
    },
    // Storage, just far enough for the documents flow. Objects live in a
    // `storage_objects` table of the fixture as { bucket, name, base64 };
    // a download hands back a Blob the way the real client does, and an
    // upload is recorded like any other write so a test can see the path
    // an action put a file at.
    storage: {
      from(bucket: string) {
        return {
          async download(path: string) {
            const objects = data.storage_objects ?? [];
            const found = objects.find((o) => o.bucket === bucket && o.name === path);
            if (!found) return { data: null, error: { message: `Object not found: ${bucket}/${path}` } };
            const bytes = Buffer.from(String(found.base64), "base64");
            return { data: new Blob([bytes]), error: null };
          },
          async upload(path: string, _body: unknown, options?: { contentType?: string }) {
            if (viewing) return { data: null, error: { statusCode: "403", code: "42501", message: "new row violates row-level security policy (read only while viewing as someone else)" } };
            recorded.push({ op: "insert", table: `storage:${bucket}`, rows: [{ name: path, contentType: options?.contentType ?? null }], filters: [] });
            return { data: { path }, error: null };
          },
          async remove(paths: string[]) {
            // A delete a policy hides finds no object; nothing is removed.
            if (viewing) return { data: [], error: null };

            const objects = data.storage_objects ?? [];
            for (const name of paths) {
              const at = objects.findIndex((o) => o.bucket === bucket && o.name === name);
              if (at >= 0) objects.splice(at, 1);
            }
            recorded.push({ op: "delete", table: `storage:${bucket}`, rows: paths.map((name) => ({ name })), filters: [] });
            return { data: paths.map((name) => ({ name })), error: null };
          },
        };
      },
    },
  };
}
