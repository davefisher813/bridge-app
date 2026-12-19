// The kit. Every screen is built from these and nothing else.
//
// Dave, 2026-09-19, after the first day on the live app: "visuals are not
// uniform, borders and spacing clearly have not been established". They
// were not: 14 font sizes, 7 radii, 17 paddings, borders on some cards
// and not others, all chosen screen by screen. So the scale became four
// text sizes, one radius and one spacing step (tailwind.config.ts), and
// this file is the only place those classes are allowed to be composed
// into a component. A page may use layout classes (flex, grid, gap) and
// the kit; src/laws/kitLaws.test.ts fails the build on anything else.
//
// Surfaces are paper on the page, no borders. Inputs are filled paper,
// 16px, 48px tall, so iPhone Safari never zooms. The tab bar is fixed
// above the home indicator. All of it chosen by Dave in the clean slate
// audit; see docs/STYLING_CATALOG.md.

import type { ReactNode, InputHTMLAttributes, SelectHTMLAttributes, TextareaHTMLAttributes, ButtonHTMLAttributes } from "react";
import Link from "next/link";
import { RowGlyph, type RowKind } from "@/components/RowGlyph";
import { DOT, TEXT_ON, scoreRole, type Role } from "@/components/statusHue";
import { TabBar, type TabBarVariant } from "@/components/kit/TabBar";
import { nameKey } from "@/lib/lookup/nameKey";

export type { Role, RowKind };

// ── Text ─────────────────────────────────────────────────────────────
// The four sizes, by role rather than by pixel. Tone is a colour: ink,
// muted, or a status role's text colour (which is the tint foreground,
// already contrast-checked on the page).
type Tone = "ink" | "muted" | "danger" | Role;

function toneClass(tone: Tone): string {
  if (tone === "ink") return "text-ink";
  if (tone === "muted") return "text-muted";
  if (tone === "danger") return "text-tint-danger-on";
  return TEXT_ON[tone];
}

export function Title({ children, tone = "ink" }: { children: ReactNode; tone?: Tone }) {
  return <h1 className={`text-title font-extrabold tracking-tight ${toneClass(tone)}`}>{children}</h1>;
}

export function Heading({ children, tone = "ink" }: { children: ReactNode; tone?: Tone }) {
  return <h2 className={`text-heading font-extrabold tracking-tight ${toneClass(tone)}`}>{children}</h2>;
}

export function Body({ children, tone = "ink", weight = "normal", numeric = false, truncate = false }: { children: ReactNode; tone?: Tone; weight?: "normal" | "semibold" | "bold"; numeric?: boolean; truncate?: boolean }) {
  const w = weight === "bold" ? "font-bold" : weight === "semibold" ? "font-semibold" : "font-normal";
  return <div className={`text-body ${w} ${toneClass(tone)} ${numeric ? "tabular-nums" : ""} ${truncate ? "truncate" : ""}`}>{children}</div>;
}

export function Label({ children, tone = "muted", caps = false, truncate = false, numeric = false }: { children: ReactNode; tone?: Tone; caps?: boolean; truncate?: boolean; numeric?: boolean }) {
  return <div className={`text-label ${caps ? "font-bold" : ""} ${toneClass(tone)} ${truncate ? "truncate" : ""} ${numeric ? "tabular-nums" : ""}`}>{children}</div>;
}

// A paragraph of running text. Body size, muted by default, because
// most prose in the app explains a number or a rule.
export function Prose({ children, tone = "muted" }: { children: ReactNode; tone?: Tone }) {
  return <p className={`text-body ${toneClass(tone)}`}>{children}</p>;
}

// ── Layout ───────────────────────────────────────────────────────────
// Stack is the vertical rhythm. 2 inside a row, 3 between rows, 4
// between blocks, 6 between sections.
export function Stack({ gap = 3, children }: { gap?: 2 | 3 | 4 | 6; children: ReactNode }) {
  const g = gap === 2 ? "gap-2" : gap === 4 ? "gap-4" : gap === 6 ? "gap-6" : "gap-3";
  return <div className={`flex flex-col ${g}`}>{children}</div>;
}

// Inline puts things on one line with the ends pushed apart, which is
// what nearly every row and header wants.
export function Inline({ children, align = "center", gap = 3 }: { children: ReactNode; align?: "center" | "start" | "baseline"; gap?: 2 | 3 | 4 }) {
  const a = align === "start" ? "items-start" : align === "baseline" ? "items-baseline" : "items-center";
  const g = gap === 2 ? "gap-2" : gap === 4 ? "gap-4" : "gap-3";
  return <div className={`flex ${a} justify-between ${g}`}>{children}</div>;
}

export function Grid2({ children }: { children: ReactNode }) {
  return <div className="grid grid-cols-2 gap-3">{children}</div>;
}

// ── Screen ───────────────────────────────────────────────────────────
// Every page is one of these. Side gutter, room for the fixed tab bar,
// an optional back link, a title, a line under it, and one action at the
// top right.
export function Screen({
  title,
  back,
  lede,
  action,
  besideMark = false,
  children,
}: {
  title?: ReactNode;
  back?: { href: string; label: string };
  lede?: ReactNode;
  action?: ReactNode;
  // The title on the mark's line, the corner kept clear for it (Today,
  // Dave's layout, 2026-09-27). Every other screen starts under it.
  besideMark?: boolean;
  children: ReactNode;
}) {
  return (
    <main className="px-4 pt-3 pb-bar">
      {back && (
        <Link href={back.href} className="-my-2 inline-flex min-h-11 items-center pr-3 text-body font-bold text-muted">
          &larr; {back.label}
        </Link>
      )}
      {(title || action) && (
        <div className={`flex items-start justify-between gap-3 ${back ? "mt-3" : besideMark ? "mt-1 pr-16" : "mt-12"}`}>
          {/* With no back link the org's mark sits alone in the corner
              (Chrome) and everything starts under it, on its own line:
              the top was too crowded with the title beside it (Dave,
              2026-09-21). A back link is small enough to share the
              corner's line, so the title follows it as before. */}
          <div className="min-w-0">
            {title && <Title>{title}</Title>}
            {lede && <div className="mt-1 text-body text-muted">{lede}</div>}
          </div>
          {action && <div className="flex-shrink-0 pt-1">{action}</div>}
        </div>
      )}
      <div className={`flex flex-col gap-6 ${title || action ? "mt-4" : ""}`}>{children}</div>
    </main>
  );
}

// A screen with no org chrome around it: sign-in, the org picker, the
// error pages. One paper panel, centred.
//
// `viewing` puts the View As banner above the panel, so Return is
// reachable wherever an Admin who is viewing as someone lands (Not
// Authorized, the start, the org picker).
export function Panel({ children, viewing }: { children: ReactNode; viewing?: ViewAsBannerProps | null }) {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-4 px-4 py-8">
      {viewing && (
        <div className="w-full max-w-md">
          <ViewAsBanner {...viewing} />
        </div>
      )}
      <div className="w-full max-w-md rounded border border-line bg-paper p-6">{children}</div>
    </main>
  );
}

// ── Section ──────────────────────────────────────────────────────────
// A coloured dot or a glyph, a caps label, a dotted rule, a count. The
// children are the rows, stacked.
export function Section({ label, count, role = "accent", kind, action, children }: { label: string; count?: number; role?: Role; kind?: RowKind; action?: ReactNode; children?: ReactNode }) {
  return (
    <section className="flex flex-col gap-3">
      <div className="flex min-h-6 items-center gap-2">
        {kind ? <RowGlyph kind={kind} role={role} className="h-4 w-4" /> : <span className={`h-2 w-2 flex-shrink-0 rounded-full ${DOT[role]}`} />}
        <span className="text-label font-bold text-muted">{label}</span>
        <span className="h-px flex-1 border-b-2 border-dotted border-line" />
        {count !== undefined && <span className="text-label font-bold tabular-nums text-ink">{count}</span>}
        {action}
      </div>
      {children}
    </section>
  );
}

// ── Surfaces ─────────────────────────────────────────────────────────
// `static` marks a card that is a sentence rather than a record: a
// caveat, an explanation, a reason. The clickability audit
// (scripts/live/clickable.mjs) counts records that go nowhere and
// leaves these alone, so the two are told apart here rather than by
// guessing at the text.
export function Card({ children, href, isStatic = false }: { children: ReactNode; href?: string; isStatic?: boolean }) {
  const inner = (
    <div data-kit={isStatic ? undefined : "card"} className="rounded border border-line bg-paper p-4">
      {children}
    </div>
  );
  return href ? (
    <Link href={href} className="block">
      {inner}
    </Link>
  ) : (
    inner
  );
}

// The first fact on a meta line reads in ink, the rest muted, so the
// eye lands on the one that matters: "D2 · Fixture State · Coach".
// Dave's pick, 2026-09-20. Only a plain string with the separator gets
// this; a node is left as it came.
function leadFact(meta: ReactNode): ReactNode {
  if (typeof meta !== "string" || !meta.includes(" · ")) return meta;
  const at = meta.indexOf(" · ");
  return (
    <>
      <span className="font-semibold text-ink">{meta.slice(0, at)}</span>
      {meta.slice(at)}
    </>
  );
}

// A list row: an optional glyph or avatar on the left, a title and a
// line under it, something on the right. 56px minimum so it is a
// comfortable tap. `href` makes the whole row the link.
//
// `trailingAction` is a tap target of its own (a button in a form, a
// link) that sits at the right end of the same paper. It is rendered as
// a sibling of the row's link, never inside it, because a link inside a
// link is invalid markup and the live driver fails "a tap target inside
// another" (scripts/live/drive.mjs). With it set, the paper is the outer
// box and the link covers the body only; without it, nothing changes.
export function Row({
  href,
  kind,
  role = "neutral",
  leading,
  title,
  meta,
  trailing,
  trailingAction,
  select,
  emphasis = "semibold",
  wrap = false,
}: {
  href?: string;
  kind?: RowKind;
  role?: Role;
  leading?: ReactNode;
  title: ReactNode;
  meta?: ReactNode;
  trailing?: ReactNode;
  trailingAction?: ReactNode;
  // A bulk-select checkbox (BulkCheck), a sibling of the row's link at
  // its left end, for the same reason trailingAction is one.
  select?: ReactNode;
  emphasis?: "semibold" | "bold";
  // A row is one line each by default. `wrap` lets the meta run on,
  // for the one case where the second line is the point of the row: a
  // reason, an instruction.
  wrap?: boolean;
}) {
  const inner = (
    <>
      {leading ?? (kind ? <RowGlyph kind={kind} role={role} /> : null)}
      {/* The body asks for 96px before the trailing may squeeze it. At a
          phone's width nothing changes; below about 300px of layout
          (Safari at 150% page zoom) the trailing wraps under the body
          instead of shaving the title until ordinary words break in
          half. */}
      <div className="min-w-0 shrink-0 grow basis-24">
        {/* Two lines before an ellipsis. One line cut half the school
            names on the board; two keeps a row a row. */}
        <div className={`line-clamp-2 text-body ${emphasis === "bold" ? "font-bold" : "font-semibold"} text-ink`}>{title}</div>
        {/* Two lines for the meta too: "Transfer (4-to-4)" was the third
            fact on a roster row and lost its second half to an ellipsis. */}
        {meta && <div className={`${wrap ? "" : "line-clamp-2"} text-label text-muted`}>{leadFact(meta)}</div>}
      </div>
      {/* Never wider than half the row. A nowrap trailing ("Awaiting
          decision" on a grant) took the whole row on a narrow layout and
          squeezed the title to a one-pixel column: text that was there
          and could not be seen. */}
      {/* While selecting, the checkbox has taken 56px of the row, so the
          half-width cap would break a chip ("Submitte d"); the trailing
          takes its natural width and wraps under the body instead. */}
      {trailing && <div className={`ml-auto flex ${select ? "max-w-full" : "max-w-half"} flex-shrink-0 flex-col items-end gap-1 text-right`}>{trailing}</div>}
    </>
  );
  if (trailingAction || select) {
    // The body keeps the row's own tap rule (56px, the link) and asks
    // for 96px of its own; below that the action wraps under it, the way
    // the trailing does, rather than squeezing the title.
    const bodyClass = "flex min-h-14 min-w-0 grow basis-24 flex-wrap items-center gap-3 px-4 py-3";
    return (
      <div data-kit="row" className="flex flex-wrap items-center gap-3 rounded border border-line bg-paper pr-3">
        {select}
        {href ? (
          <Link href={href} className={bodyClass}>
            {inner}
          </Link>
        ) : (
          <div className={bodyClass}>{inner}</div>
        )}
        {trailingAction && <div className="ml-auto flex flex-shrink-0 items-center py-2">{trailingAction}</div>}
      </div>
    );
  }
  const body = (
    <div data-kit="row" className="flex min-h-14 flex-wrap items-center gap-3 rounded border border-line bg-paper px-4 py-3">
      {inner}
    </div>
  );
  return href ? (
    <Link href={href} className="block">
      {body}
    </Link>
  ) : (
    body
  );
}

// A stat: the number in the role's colour, the label under it. With an
// href it is the way into whatever it counts, which is what a person
// tries first (Dave, 2026-09-25: "virtually anything should be
// clickable"). The whole tile is the tap target, so it keeps the same
// size either way.
export function Stat({ value, label, role = "neutral", kind, href }: { value: ReactNode; label: string; role?: Role; kind?: RowKind; href?: string }) {
  const tile = (
    <div data-kit="stat" className="h-full grow basis-24 rounded border border-line bg-paper px-3 py-3">
      <div className="flex items-center gap-2">
        {kind && <RowGlyph kind={kind} role={role} className="h-4 w-4" />}
        {/* A figure never splits: "$40,000" broke after the comma on a
            320 screen. The tile keeps its content width and the row
            wraps instead (StatRow). */}
        <div className={`whitespace-nowrap text-heading font-extrabold tabular-nums ${role === "neutral" ? "text-ink" : TEXT_ON[role]}`}>{value}</div>
      </div>
      {/* 12px sides, not 16: three tiles at 375 wide with COMMITTED in
          caps on one of them is 15px over the screen at 16. */}
      <div className="text-label font-bold text-muted">{label}</div>
    </div>
  );
  return href ? (
    <Link href={href} className="grow basis-24">
      {tile}
    </Link>
  ) : (
    tile
  );
}

// Tiles wrap rather than shrink: three of them at 320 wide (or 390 with
// Safari's page zoom on) left 64px for the label, and COMMITTED broke in
// the middle of the word. A tile is never narrower than 96px, so the
// third one drops to its own line first.
export function StatRow({ children }: { children: ReactNode }) {
  return <div className="flex flex-wrap gap-3">{children}</div>;
}

// A glyph in the role's hue and a word in ink. The one pill.
export function Chip({ label, kind, role = "neutral" }: { label: string; kind?: RowKind; role?: Role }) {
  return (
    <span className="inline-flex items-center gap-2 text-label font-bold text-ink">
      {kind && <RowGlyph kind={kind} role={role} className="h-4 w-4" />}
      {label}
    </span>
  );
}

// A big number: a GPA, a total, a count that is the point of a tile.
export function Figure({ children, tone = "ink" }: { children: ReactNode; tone?: Tone }) {
  return <div className={`text-title font-extrabold tabular-nums ${toneClass(tone)}`}>{children}</div>;
}

// The mark on a row that opens something.
export function Chevron() {
  return <span className="text-body font-bold text-muted">&rsaquo;</span>;
}

// The fit score: a number in the band's colour, one weight heavier than
// the row it sits on.
export function Score({ score }: { score: number }) {
  return <span className={`text-body font-extrabold tabular-nums ${TEXT_ON[scoreRole(score)]}`}>{score}</span>;
}

// Initials on one fixed hue. Fixed rather than per person, so a roster
// does not read as a colour wheel; indigo rather than the old blue-to-
// indigo gradient because white on systemBlue is 3.65:1 and the audit
// reads the corner the text actually sits on. Blue, not indigo: Dave,
// 2026-09-27, "I don't like the color purple", and the contact pair is
// the contrast-checked blue.
//
// With a photo (migration 0049) it is the photo, cropped round, the same
// size. Decorative: the person's name is always beside it.
export function Avatar({ name, size = "md", photo }: { name: string; size?: "md" | "lg" | "xl"; photo?: string }) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const initials = ((parts[0]?.[0] ?? "") + (parts.length > 1 ? (parts[parts.length - 1]?.[0] ?? "") : "")).toUpperCase() || "?";
  const box = size === "xl" ? "h-24 w-24 text-title" : size === "lg" ? "h-12 w-12 text-body" : "h-8 w-8 text-label";
  if (photo) return <img src={photo} alt="" className={`flex-shrink-0 rounded-full object-cover ${box}`} />;
  return <div className={`flex flex-shrink-0 items-center justify-center rounded-full bg-solid-contact font-extrabold text-solid-contact-on ${box}`}>{initials}</div>;
}

// A picture someone took (a check-in photo, migration 0056): full width,
// its own shape, one radius, a hairline. The alt says what it is.
export function Photo({ src, alt }: { src: string; alt: string }) {
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={src} alt={alt} className="block h-auto max-h-photo w-full rounded border border-line bg-paper object-contain" />;
}

// An org's mark: a white shape on a transparent PNG (orgs.branding.logo),
// drawn in ink for the theme by .org-mark in globals.css. Decorative:
// the org's name is always beside it or is the page.
export function OrgMark({ src, size = "md" }: { src: string; size?: "sm" | "md" | "lg" | "xl" }) {
  const h = size === "xl" ? "h-16" : size === "lg" ? "h-12" : size === "sm" ? "h-6" : "h-8";
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={src} alt="" className={`org-mark ${h} w-auto flex-shrink-0`} />;
}

// A glyph, a title, one line naming the next action. Never an empty
// container and never a bare muted sentence.
export function EmptyState({ kind = "info", role = "neutral", title, action, children }: { kind?: RowKind; role?: Role; title: string; action?: ReactNode; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-2 rounded border border-line bg-paper px-4 py-8 text-center">
      <RowGlyph kind={kind} role={role} className="h-8 w-8" />
      <div className="text-body font-extrabold text-ink">{title}</div>
      {children && <div className="text-label text-muted">{children}</div>}
      {/* The next action sits inside the empty state, so there is
          nothing to hunt for. Dave's pick, 2026-09-20. */}
      {action && <div className="w-full pt-2">{action}</div>}
    </div>
  );
}

// An empty section collapsed to one quiet line, for places where a
// full empty state would only take room (Notes, Contacts).
export function EmptyLine({ children }: { children: ReactNode }) {
  return <p className="text-label text-muted">{children}</p>;
}

// A rule between groups of sections, so a long page reads in blocks.
export function Divider() {
  return <hr className="border-t-2 border-line" />;
}

// Something the screen has to tell the person: a saved confirmation, a
// refusal, a warning about a stand-in. Tone picks the glyph and its hue.
export function Notice({ tone, title, children }: { tone: "success" | "danger" | "warning" | "info"; title: ReactNode; children?: ReactNode }) {
  const kind: RowKind = tone === "success" ? "check" : tone === "danger" ? "blocked" : tone === "warning" ? "warning" : "info";
  const role: Role = tone === "success" ? "committed" : tone === "danger" ? "danger" : tone === "warning" ? "time" : "contact";
  return (
    <div className="flex items-start gap-3 rounded border border-line bg-paper px-4 py-3" role={tone === "danger" ? "alert" : "status"}>
      <span className="pt-px">
        <RowGlyph kind={kind} role={role} />
      </span>
      <div className="min-w-0 flex-1">
        <div className="text-body font-bold text-ink">{title}</div>
        {children && <div className="text-label text-muted">{children}</div>}
      </div>
    </div>
  );
}

// ── Controls ─────────────────────────────────────────────────────────
// One button. Full width by default, because on a phone that is what a
// primary action is. `inline` for a small one inside a row or header.
type ButtonVariant = "primary" | "secondary" | "destructive" | "quiet" | "positive";

const BUTTON: Record<ButtonVariant, string> = {
  primary: "bg-solid-accent text-solid-accent-on",
  secondary: "border border-line text-ink",
  destructive: "border border-line text-tint-danger-on",
  // A finishing action (Complete): green, never the brand red that also means danger.
  positive: "bg-solid-committed text-solid-committed-on",
  quiet: "text-tint-accent-on",
};

export function Button({ variant = "primary", inline = false, className = "", children, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant; inline?: boolean }) {
  const shape = inline ? "inline-flex min-h-11 px-3" : "flex min-h-12 w-full px-4";
  return (
    <button {...rest} className={`${shape} items-center justify-center rounded text-body font-bold disabled:opacity-60 ${BUTTON[variant]} ${className}`}>
      {children}
    </button>
  );
}

export function LinkButton({ href, variant = "primary", inline = false, children }: { href: string; variant?: ButtonVariant; inline?: boolean; children: ReactNode }) {
  const shape = inline ? "inline-flex min-h-11 px-3" : "flex min-h-12 w-full px-4";
  return (
    <Link href={href} className={`${shape} items-center justify-center rounded text-body font-bold ${BUTTON[variant]}`}>
      {children}
    </Link>
  );
}

// A saved copy of a stored file. A real anchor with `download`, not a
// Link: the target is a route that answers with the file, and the router
// must neither prefetch it nor try to render it.
export function DownloadLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} download className="flex min-h-12 w-full items-center justify-center rounded border border-line px-4 text-body font-bold text-ink">
      {children}
    </a>
  );
}

// A stored file opened in the browser's own viewer (a PDF), in a new tab
// so the screen stays where it was. A real anchor for the same reason as
// DownloadLink: the target answers with the file, not a page.
export function OpenFileLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className="flex min-h-12 w-full items-center justify-center rounded bg-solid-accent px-4 text-body font-bold text-solid-accent-on">
      {children}
    </a>
  );
}

// Text read out of a file, folded away under its title until asked for,
// and capped in height so a long sheet scrolls inside itself rather than
// pushing the page. Kept as written: line breaks stay, nothing is styled.
export function TextPreview({ title, children }: { title: string; children: ReactNode }) {
  return (
    <details className="rounded border border-line bg-paper">
      <summary className="flex min-h-12 cursor-pointer items-center px-4 text-body font-bold text-ink">{title}</summary>
      <div className="max-h-photo overflow-y-auto whitespace-pre-wrap break-words border-t border-line px-4 py-3 text-label text-ink">{children}</div>
    </details>
  );
}

// The add action in a screen header: a 44px accent disc with a plus.
// Dave's pick, 2026-09-20, over the text link it replaced. The label is
// for the screen reader; the disc says it on its own.
export function AddButton({ href, label }: { href: string; label: string }) {
  return (
    <Link href={href} aria-label={label} className="flex h-11 w-11 items-center justify-center rounded-full bg-solid-accent text-heading font-bold text-solid-accent-on">
      +
    </Link>
  );
}

// A small text link in the accent colour, for "View All" under a list and
// "View all" under a list. 44px tall so it is a real target.
export function TextLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link href={href} className="-my-2 inline-flex min-h-11 items-center text-label font-bold text-tint-accent-on">
      {children}
    </Link>
  );
}

// ── Fields ───────────────────────────────────────────────────────────
// 16px, 48px tall, filled paper on the page (or the page colour when the
// form itself sits on paper), a red ring for an error. Focus is not set
// here: every focusable element in the app, these fields included, gets
// its teal glow from the one global rule in globals.css, which traces
// the element's own shape instead of a per-component ring class.
// The label sits above, the error under. Every input in the app is one
// of these; a raw <input> anywhere else fails the build.
const FIELD_BASE = "w-full rounded border-0 px-4 text-body text-ink placeholder:text-muted";

function fieldSurface(onPaper: boolean, error?: string): string {
  return `${onPaper ? "bg-bg" : "bg-paper"} ${error ? "ring-2 ring-danger" : ""}`;
}

function FieldFrame({ id, label, hint, error, labelHidden = false, children }: { id: string; label: ReactNode; hint?: ReactNode; error?: string; labelHidden?: boolean; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className={labelHidden ? "sr-only" : "text-label font-bold text-muted"}>
        {label}
      </label>
      {children}
      {error ? <p className="text-label font-semibold text-tint-danger-on">{error}</p> : hint ? <p className="text-label text-muted">{hint}</p> : null}
    </div>
  );
}

export function Field({ id, name, label, hint, error, onPaper = false, labelHidden = false, className = "", ...rest }: InputHTMLAttributes<HTMLInputElement> & { name: string; label: ReactNode; hint?: ReactNode; error?: string; onPaper?: boolean; labelHidden?: boolean }) {
  const fieldId = id ?? name;
  return (
    <FieldFrame id={fieldId} label={label} hint={hint} error={error} labelHidden={labelHidden}>
      <input id={fieldId} name={name} aria-invalid={error ? true : undefined} {...rest} className={`${FIELD_BASE} min-h-12 ${fieldSurface(onPaper, error)} ${className}`} />
    </FieldFrame>
  );
}

export function SelectField({ id, name, label, hint, error, onPaper = false, children, ...rest }: SelectHTMLAttributes<HTMLSelectElement> & { name: string; label: ReactNode; hint?: ReactNode; error?: string; onPaper?: boolean }) {
  const fieldId = id ?? name;
  return (
    <FieldFrame id={fieldId} label={label} hint={hint} error={error}>
      <select id={fieldId} name={name} aria-invalid={error ? true : undefined} {...rest} className={`${FIELD_BASE} min-h-12 ${fieldSurface(onPaper, error)}`}>
        {children}
      </select>
    </FieldFrame>
  );
}

export function TextAreaField({ id, name, label, hint, error, onPaper = false, ...rest }: TextareaHTMLAttributes<HTMLTextAreaElement> & { name: string; label: ReactNode; hint?: ReactNode; error?: string; onPaper?: boolean }) {
  const fieldId = id ?? name;
  return (
    <FieldFrame id={fieldId} label={label} hint={hint} error={error}>
      <textarea id={fieldId} name={name} aria-invalid={error ? true : undefined} rows={4} {...rest} className={`${FIELD_BASE} min-h-24 resize-y py-3 ${fieldSurface(onPaper, error)}`} />
    </FieldFrame>
  );
}

// A text field that suggests while you type: pick from the list or keep
// typing, and whatever is typed is kept (Stage 4, "more buttons, less
// typing"). It is the same 48px field with a native suggestion list, so
// iPhone Safari shows its own picker and nothing new has to be styled.
// Duplicate names (by the same key the database uses) are listed once,
// and the list stops at 2000, past which it helps nobody on a phone.
// The list's id comes from the field's, so pass an explicit `id` when
// the same name could appear twice on one page.
export type Suggestion = string | { value: string; label?: string };

export const SUGGESTION_CAP = 2000;

function suggestionList(suggestions: readonly Suggestion[]): { value: string; label?: string }[] {
  const seen = new Set<string>();
  const out: { value: string; label?: string }[] = [];
  for (const s of suggestions) {
    const o = typeof s === "string" ? { value: s } : { value: s.value, label: s.label };
    const key = nameKey(o.value);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(o);
    if (out.length >= SUGGESTION_CAP) break;
  }
  return out;
}

export function SuggestField({ id, name, label, hint, error, onPaper = false, labelHidden = false, suggestions, className = "", ...rest }: Omit<InputHTMLAttributes<HTMLInputElement>, "list"> & { name: string; label: ReactNode; hint?: ReactNode; error?: string; onPaper?: boolean; labelHidden?: boolean; suggestions: readonly Suggestion[] }) {
  const fieldId = id ?? name;
  const listId = `${fieldId}-options`;
  const options = suggestionList(suggestions);
  return (
    <FieldFrame id={fieldId} label={label} hint={hint} error={error} labelHidden={labelHidden}>
      <input id={fieldId} name={name} list={listId} autoComplete="off" aria-invalid={error ? true : undefined} {...rest} className={`${FIELD_BASE} min-h-12 ${fieldSurface(onPaper, error)} ${className}`} />
      <datalist id={listId}>
        {options.map((o) => (
          <option key={nameKey(o.value)} value={o.value} label={o.label} />
        ))}
      </datalist>
    </FieldFrame>
  );
}

// A value the form carries without showing.
export function Hidden({ name, value }: { name: string; value: string }) {
  return <input type="hidden" name={name} value={value} />;
}

// One of several choices in a form, submitted by tapping it. The
// selected one carries a ring. `name`/`value` make the tap the submit.
// With onPick it is a plain button that hands the choice to a confirm
// step instead of submitting (an authority change asks first).
export function Option({ name, value, selected, title, meta, onPick }: { name?: string; value?: string; selected: boolean; title: ReactNode; meta?: ReactNode; onPick?: () => void }) {
  return (
    <button type={onPick ? "button" : "submit"} name={onPick ? undefined : name} value={onPick ? undefined : value} onClick={onPick} disabled={selected} aria-pressed={selected} className={`flex min-h-14 w-full flex-wrap items-center justify-between gap-3 rounded border border-line bg-paper px-4 py-3 text-left ${selected ? "ring-2 ring-accent" : ""}`}>
      {/* Same rule as a row: the title keeps 96px before the meta may
          squeeze it, and the meta drops under it rather than breaking a
          word in half on a very narrow layout. */}
      <span className="min-w-0 shrink-0 grow basis-24 text-body font-semibold text-ink">{title}</span>
      {meta && <span className="ml-auto text-label text-muted">{meta}</span>}
    </button>
  );
}

// A yes/no as a switch-sized checkbox with its label as the tap target.
export function CheckField({ id, name, label, hint, ...rest }: InputHTMLAttributes<HTMLInputElement> & { name: string; label: ReactNode; hint?: ReactNode }) {
  const fieldId = id ?? name;
  return (
    <label htmlFor={fieldId} className="flex min-h-12 items-center gap-3 rounded border border-line bg-paper px-4">
      <input id={fieldId} name={name} type="checkbox" {...rest} className="h-6 w-6 accent-[var(--accent)]" />
      <span className="min-w-0 flex-1">
        <span className="block text-body font-semibold text-ink">{label}</span>
        {hint && <span className="block text-label text-muted">{hint}</span>}
      </span>
    </label>
  );
}

// A native file input styled as a paper tile. The tile is the label, so
// the whole thing is the tap target.
export function FileField({ id, name, label, hint, ...rest }: InputHTMLAttributes<HTMLInputElement> & { name: string; label: ReactNode; hint?: ReactNode }) {
  const fieldId = id ?? name;
  return (
    <label htmlFor={fieldId} className="flex min-h-12 cursor-pointer flex-col items-center justify-center gap-2 rounded bg-paper px-4 py-8 text-center">
      <RowGlyph kind="document" role="neutral" className="h-8 w-8" />
      <span className="text-body font-extrabold text-ink">{label}</span>
      {hint && <span className="text-label text-muted">{hint}</span>}
      <input id={fieldId} name={name} type="file" {...rest} className="sr-only" />
    </label>
  );
}

// Choices as a row of chips, one selected. The selected one carries a
// ring, never a fill.
export function ChoiceRow({ children }: { children: ReactNode }) {
  return <div className="flex flex-wrap gap-2">{children}</div>;
}

export function Choice({ on, children, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { on: boolean }) {
  return (
    <button type="button" aria-pressed={on} {...rest} className={`min-h-11 rounded border border-line bg-paper px-4 text-label font-bold ${on ? "text-ink ring-2 ring-accent" : "text-muted"}`}>
      {children}
    </button>
  );
}

// The form itself: a stack of fields with the one submit at the end.
// `error` is the whole-form failure, shown above the fields.
export function Form({ action, error, children, onPaper = false }: { action: (formData: FormData) => void | Promise<void>; error?: string; children: ReactNode; onPaper?: boolean }) {
  return (
    <form action={action} className={`flex flex-col gap-4 ${onPaper ? "" : ""}`}>
      {error && <Notice tone="danger" title={error} />}
      {children}
    </form>
  );
}

// ── Chrome ───────────────────────────────────────────────────────────
// What every org screen sits inside: the org's wordmark in the top
// right corner, the fixed tab bar below. The screen itself pads for the
// bar, and reserves the corner so a title never runs under the mark.
//
// While an Admin is viewing as someone (Stage 5 Phase 5) the banner is the
// first thing in the column, in the flow, so it pushes the screen down
// and never overlaps the mark or the fixed tab bar. The mark's corner
// is measured from under the banner, not from the top of the screen.
export function Chrome({
  orgName,
  slug,
  logo,
  tabs = "org",
  viewing,
  children,
}: {
  orgName: string;
  slug: string;
  logo?: string | null;
  tabs?: TabBarVariant;
  viewing?: ViewAsBannerProps | null;
  children: ReactNode;
}) {
  return (
    <div className="min-h-dvh bg-bg">
      {/* 672 wide on a laptop, the whole screen on a phone. Dave's
          pick, 2026-09-20, over the 448 phone column. */}
      <div className="mx-auto max-w-2xl">
        {viewing && (
          <div className="px-4 pt-3">
            <ViewAsBanner {...viewing} />
          </div>
        )}
        <div className="relative">
          {/* The mark alone, small, in the corner: no wordmark, and the
              screen's content starts under it (Dave, 2026-09-21, after the
              lockup beside the title read as clutter). Out of the flow;
              Screen leaves the first line to it. */}
          <div className="absolute right-4 top-3 z-10">
            {logo ? <OrgMark src={logo} size="sm" /> : null}
            <span className="sr-only">{orgName}</span>
          </div>
          {children}
        </div>
      </div>
      <TabBar slug={slug} variant={tabs} />
    </div>
  );
}

// ── View As banner ───────────────────────────────────────────────────
// "Viewing as <name>" with a Return control, in the flow at the top of
// every screen while an Admin is looking through someone else's eyes
// (docs/PLAN_STAGE5.md Phase 5, Dave's approval 2026-09-27). Notice
// styled: a paper card with a glyph. `action` is the Return: a server
// action that ends the session, posted by the button, so it works
// without any script. On a phone the button sits under the name, full
// width, so it is a real tap target and the name never shares a line with
// it (a shared line at 320 broke "Viewing" in half); from a tablet up it
// sits beside the name. A long name breaks inside the card.
export interface ViewAsBannerProps {
  name: string;
  // Admin, Viewer or Athlete.
  roleLabel: string;
  // Whole minutes left in the session.
  minutes: number;
  action: (formData: FormData) => void | Promise<void>;
}

export function ViewAsBanner({ name, roleLabel, minutes, action }: ViewAsBannerProps) {
  return (
    <div className="flex flex-col gap-3 rounded border border-line bg-paper px-4 py-3 sm:flex-row sm:items-center" role="status" data-kit="view-as-banner">
      <div className="flex min-w-0 flex-1 items-start gap-3">
        <span className="pt-px">
          <RowGlyph kind="info" role="time" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="break-words text-body font-bold text-ink">Viewing as {name}</div>
          <div className="text-label text-muted">
            {roleLabel} · Read only · {minutes} {minutes === 1 ? "minute" : "minutes"} left
          </div>
        </div>
      </div>
      <Form action={action}>
        <Button variant="secondary" inline>
          Return to Admin
        </Button>
      </Form>
    </div>
  );
}

// ── Status counts ────────────────────────────────────────────────────
// Today's Athletes card (Dave's layout, 2026-09-27): the title and the
// total open the roster; each status is a bordered tile, the number in
// ink, the status in its colour, a chevron, opening the roster filtered
// to it. The emphasised tile carries its colour on the border.
//
// Two across on a phone, three from a tablet up: three tiles across a
// 390 screen leave about 100px each, and "Committed" or "Transferring"
// with its number and chevron needs 110 to 130 even at the label size.
// The sizes are Dave's locked scale, so the grid gives way, not the type.
// On a 320 screen the longest status truncates rather than overflow.
const TILE_BORDER: Record<Role, string> = {
  target: "border-tint-target-on",
  contact: "border-tint-contact-on",
  visit: "border-tint-visit-on",
  offer: "border-tint-offer-on",
  committed: "border-tint-committed-on",
  high: "border-tint-high-on",
  mid: "border-tint-mid-on",
  low: "border-tint-low-on",
  time: "border-tint-time-on",
  people: "border-tint-people-on",
  place: "border-tint-place-on",
  accent: "border-tint-accent-on",
  danger: "border-tint-danger-on",
  neutral: "border-tint-neutral-on",
};

export interface StatusCount {
  label: string;
  count: number;
  href: string;
  role: Role;
  emphasis?: boolean;
}

export function StatusCounts({ title, total, href, items }: { title: string; total: number; href: string; items: StatusCount[] }) {
  return (
    <div className="rounded border border-line bg-paper p-4">
      <Link href={href} className="flex min-h-11 items-center justify-between gap-3">
        <span className="text-heading font-extrabold text-ink">{title}</span>
        <span className="flex items-center gap-2">
          <span className="text-heading font-extrabold tabular-nums text-ink">{total}</span>
          <Chevron />
        </span>
      </Link>
      {items.length > 0 && (
        <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3">
          {items.map((it) => (
            <Link
              key={it.label}
              href={it.href}
              data-kit="tile"
              className={`flex min-h-12 min-w-0 items-center gap-2 rounded border bg-bg px-3 ${it.emphasis ? TILE_BORDER[it.role] : "border-line"}`}
            >
              <span className="text-heading font-extrabold tabular-nums text-ink">{it.count}</span>
              <span className={`min-w-0 flex-1 truncate text-body font-bold ${TEXT_ON[it.role]}`}>{it.label}</span>
              <Chevron />
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}

// A metric's log as bars, oldest to newest, the scoring entry in accent.
// Heights are data (the values), drawn as SVG attributes, not styles.
export function Sparkline({ values, lowerIsBetter = false, mark }: { values: number[]; lowerIsBetter?: boolean; mark?: number }) {
  if (values.length === 0) return null;
  const w = 6;
  const gap = 3;
  const h = 24;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const width = values.length * (w + gap) - gap;
  const name = `${values.length} ${values.length === 1 ? "entry" : "entries"}`;
  return (
    <svg viewBox={`0 0 ${width} ${h}`} width={width} height={h} className="text-tint-contact-on" role="img" aria-label={name}>
      {values.map((v, i) => {
        const t = (v - min) / span;
        const bar = Math.round(6 + (lowerIsBetter ? 1 - t : t) * (h - 6));
        return <rect key={i} x={i * (w + gap)} y={h - bar} width={w} height={bar} rx={2} fill="currentColor" className={mark === i ? "text-tint-accent-on" : ""} />;
      })}
    </svg>
  );
}

// A thin stacked bar: each part is a share of the whole in its role's
// hue. The widths are data, so they are the one inline style in the app.
export function Meter({ parts }: { parts: { role: Role; fraction: number }[] }) {
  return (
    <div className="flex h-1 overflow-hidden rounded-full bg-line" role="img" aria-label="Share of the Total">
      {parts.map((p, i) => (
        <div key={i} className={DOT[p.role]} style={{ width: `${Math.max(0, Math.min(1, p.fraction)) * 100}%` }} />
      ))}
    </div>
  );
}

// A loading placeholder in the shape of a screen.
export function Skeleton({ rows = 4 }: { rows?: number }) {
  return (
    <div className="flex flex-col gap-3" aria-busy="true" aria-label="Loading">
      {/* A plain word over the shape, so a slow load never reads as a
          blank, broken screen (B7, 2026-11-28, audit Finding 38). */}
      <div className="text-label font-bold text-muted">Loading…</div>
      <div className="flex animate-pulse flex-col gap-3">
      <div className="h-8 w-full rounded bg-paper" />
      <div className="flex gap-3">
        <div className="h-16 flex-1 rounded bg-paper" />
        <div className="h-16 flex-1 rounded bg-paper" />
        <div className="h-16 flex-1 rounded bg-paper" />
      </div>
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="h-14 rounded bg-paper" />
      ))}
      </div>
    </div>
  );
}

// ── Sheet ────────────────────────────────────────────────────────────
// The bottom panel ConfirmButton draws, as a piece of its own so a
// client component can put a list in it (the Advisor sheet, Stage 5
// Phase 2). Presentational: the caller holds `open` and closes it. A
// tap on the scrim closes; the panel scrolls when its list is long and
// keeps 64px of the page showing above it. Only the kit may be `fixed`
// (src/laws/kitLaws.test.ts), which is why this lives here.
export function Sheet({ open, onClose, title, children }: { open: boolean; onClose: () => void; title: string; children: ReactNode }) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-20 flex items-end justify-center bg-ink/40 pt-16" role="presentation" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label={title} className="pb-safe flex max-h-full w-full max-w-md flex-col gap-4 overflow-y-auto rounded border border-line bg-paper p-4" onClick={(e) => e.stopPropagation()}>
        <div className="text-heading font-extrabold tracking-tight text-ink">{title}</div>
        {children}
      </div>
    </div>
  );
}

export { ConfirmButton } from "./ConfirmButton";
export { BulkSelect, BulkCheck, BulkAction } from "./BulkSelect";
export { SchoolPicker, type SchoolOption } from "./SchoolPicker";
