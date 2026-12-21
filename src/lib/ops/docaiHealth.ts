// The Doc AI spending screen's arithmetic and its health state (B9,
// 2026-11-29). Dave's rulings: a screen that reports on the AI reports
// all of it, worked and failed; a total equals the sum of the items
// listed under it, to the cent; and whether the AI is alive is a fact the
// screen states, so a dead key never again looks like a quiet month.
//
// Pure: plain rows in, plain words out. The loaders live in
// src/lib/data/docaiUsage.ts.

// The day failed calls began to be recorded (migration 0082, applied to
// production 2026-11-29). Calls before it left no failure record, and
// the screen says so rather than rewriting history.
export const FAILURES_RECORDED_FROM = "2026-11-29";
export const FAILURES_RECORDED_FROM_LABEL = "Nov 29, 2026";

export interface LedgerCall {
  id: string;
  createdAt: string;
  costCents: number;
  outcome: "worked" | "failed";
  error: string | null;
  documentName: string | null;
}

// A call's cost as the screen lists it: whole cents. The month total is
// the sum of these, so a person adding the list by hand gets the header.
export function listedCents(costCents: number): number {
  return Math.round(Number(costCents) || 0);
}

export interface MonthSummary {
  totalCents: number;
  calls: number;
  worked: number;
  failed: number;
}

export function summarizeMonth(calls: Pick<LedgerCall, "costCents" | "outcome">[]): MonthSummary {
  const failed = calls.filter((c) => c.outcome === "failed").length;
  return {
    totalCents: calls.reduce((s, c) => s + listedCents(c.costCents), 0),
    calls: calls.length,
    worked: calls.length - failed,
    failed,
  };
}

// The sentence over the list: what it cost and how many calls, worked and
// failed, in plain words.
export function monthLine(sum: MonthSummary, capCents: number): string {
  const money = (c: number) => `$${(c / 100).toFixed(2)}`;
  const calls = `${sum.calls} ${sum.calls === 1 ? "call" : "calls"}`;
  return `${money(sum.totalCents)} of ${money(capCents)} this month: ${calls}, ${sum.worked} worked, ${sum.failed} failed.`;
}

// A stored failure reason as a person should see it. New failures are
// stored already explained in plain words (explainApiError, at the one
// call site). Older rows were stored as the API's raw body (a status
// code followed by JSON, request id and all), and the 2026-12-13 sweep
// found that raw body printed on this screen. A raw body is never shown:
// it reads as the same unexplained-error sentence explainApiError ends
// on. The detail is not lost; it stays in the stored row and the server
// log.
export function displayError(error: string | null | undefined): string {
  if (!error) return "No reason was given.";
  if (error.includes("{") && (error.includes('"error"') || error.includes('"type"') || error.includes("request_id"))) {
    return "The model returned an error it did not explain. Try again, or upload a clearer copy of the file.";
  }
  return error;
}

// A failure that means the key itself (or the account behind it) is the
// problem, by the sentences explainApiError writes.
export function isKeyFailure(error: string | null | undefined): boolean {
  return /AI key is missing or not valid|out of credit/i.test(error ?? "");
}

export type HealthState = "working" | "working_with_failures" | "failing" | "no_calls";

export interface Health {
  state: HealthState;
  title: string;
  tone: "success" | "warning" | "danger" | "info";
  lastWorked: string;
  lastFailure: string;
  key: string;
  lastCall: string;
}

type Last = Pick<LedgerCall, "createdAt" | "documentName" | "error"> | null;

// lastWorked and lastFailed are the newest call of each kind on record
// (any month). failedThisMonth is the month's failure count. A screen
// showing failures never presents the AI as simply healthy.
export function healthFrom(lastWorked: Last, lastFailed: Last, failedThisMonth: number, when: (iso: string) => string): Health {
  const reading = (c: NonNullable<Last>) => c.documentName ?? "A Document Since Deleted";
  const workedLine = lastWorked ? `${when(lastWorked.createdAt)}, ${reading(lastWorked)}` : "None on record";
  const failureLine = lastFailed ? `${when(lastFailed.createdAt)}: ${displayError(lastFailed.error)}` : `None since ${FAILURES_RECORDED_FROM_LABEL}`;
  const latestFailed = !!lastFailed && (!lastWorked || lastFailed.createdAt > lastWorked.createdAt);
  const latest = latestFailed ? lastFailed : lastWorked;
  const lastCall = latest ? when(latest.createdAt) : "No call on record";

  if (!latest) {
    return { state: "no_calls", title: "No Calls Yet", tone: "info", lastWorked: workedLine, lastFailure: failureLine, key: "Not checked yet: no call has been made", lastCall };
  }
  if (latestFailed) {
    const key = isKeyFailure(lastFailed!.error) ? `Not working as of ${when(lastFailed!.createdAt)}` : "Not confirmed: the latest call failed";
    return { state: "failing", title: "Failing", tone: "danger", lastWorked: workedLine, lastFailure: failureLine, key, lastCall };
  }
  const key = `Working as of ${when(lastWorked!.createdAt)}`;
  if (failedThisMonth > 0) {
    return { state: "working_with_failures", title: `Working, ${failedThisMonth} Failed This Month`, tone: "warning", lastWorked: workedLine, lastFailure: failureLine, key, lastCall };
  }
  return { state: "working", title: "Working", tone: "success", lastWorked: workedLine, lastFailure: failureLine, key, lastCall };
}
