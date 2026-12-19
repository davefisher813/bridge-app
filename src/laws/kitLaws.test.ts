// The kit is the only way to draw. Everything here is a rule Dave set in
// the clean slate audit on 2026-09-19, after a day on the live app:
// "visuals are not uniform, borders and spacing clearly have not been
// established". The scale is four text sizes, one radius, one spacing
// step (tailwind.config.ts); the kit (src/components/kit/) is the only
// place they are composed; a page uses layout and the kit and nothing
// else. Each law was planted, watched to fail, and reverted.

import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { posix } from "node:path";

const { join } = posix;
const ROOT = process.cwd().replace(/\\/g, "/");
const SRC = join(ROOT, "src");

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

const isTest = (f: string) => /\.test\.tsx?$/.test(f) || f.includes("/testing/") || f.includes("/laws/");
const SOURCES = walk(SRC).filter((f) => /\.(tsx?)$/.test(f) && !isTest(f));
const UI = SOURCES.filter((f) => f.includes("/app/") || f.includes("/components/"));
const KIT = (f: string) => f.includes("/components/kit/");
const PAGES = UI.filter((f) => f.includes("/app/") && /\/(page|layout|error|not-found|loading|global-error)\.tsx$/.test(f));
const read = (f: string) => readFileSync(f, "utf8");
const rel = (f: string) => f.slice(ROOT.length + 1);

// Every class string in a file. Both plain literals and template
// literals, since a className is often assembled from either.
function classStrings(src: string): string[] {
  const out: string[] = [];
  for (const m of src.matchAll(/className=\{?\s*(["'`])([\s\S]*?)\1/g)) out.push(m[2]);
  for (const m of src.matchAll(/const\s+\w+\s*=\s*(["'`])([^"'`]*\b(?:rounded|text-|px-|py-|p-)\b[^"'`]*)\1/g)) out.push(m[2]);
  return out;
}

describe("LAW: the scale is the whole vocabulary", () => {
  // Verified this law bites: put `text-[15px]` on the Field input in the
  // kit, watched it fail naming kit/index.tsx, reverted.
  it("no arbitrary value anywhere in the UI", () => {
    const offenders: string[] = [];
    for (const f of UI) {
      for (const cls of classStrings(read(f))) {
        for (const m of cls.matchAll(/\b[a-z-]+-\[[^\]]+\]/g)) {
          // The one allowed escape, and it lives in the kit: the accent
          // colour on a native checkbox has no utility class.
          if (KIT(f) && m[0] === "accent-[var(--accent)]") continue;
          offenders.push(`${rel(f)}: ${m[0]}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  it("tailwind's own defaults are replaced, not extended", () => {
    const tw = read(join(ROOT, "tailwind.config.ts"));
    const keys = (block: string) => [...(tw.match(new RegExp(`const ${block}[^=]*= \\{([\\s\\S]*?)\\n\\};`))?.[1] ?? "").matchAll(/^\s+(\w+):/gm)].map((m) => m[1]);
    expect(keys("fontSize")).toEqual(["label", "body", "heading", "title"]);
    expect(keys("borderRadius")).toEqual(["none", "DEFAULT", "full"]);
    expect(tw).toMatch(/theme:\s*\{\s*fontSize,\s*spacing,\s*borderRadius,/);
  });

  // Verified this law bites: added `text-sm` to a Section label, watched
  // it fail, reverted.
  it("no size class outside the four", () => {
    const offenders: string[] = [];
    for (const f of UI) {
      for (const cls of classStrings(read(f))) {
        for (const m of cls.matchAll(/\btext-(xs|sm|base|lg|xl|\dxl|\d+)\b/g)) offenders.push(`${rel(f)}: ${m[0]}`);
        for (const m of cls.matchAll(/\brounded-(sm|md|lg|xl|\dxl|t|b|l|r|tl|tr|bl|br)\b/g)) offenders.push(`${rel(f)}: ${m[0]}`);
      }
    }
    expect(offenders).toEqual([]);
  });
});

describe("LAW: a page composes the kit, it does not style", () => {
  // The layout classes a page may use. Everything else, spacing, radius,
  // type, colour, belongs to a kit component. Verified this law bites:
  // put `px-4 py-3 rounded bg-paper` on a div in the members page,
  // watched it fail naming the page and the classes, reverted.
  const ALLOWED = /^(flex|inline-flex|grid|block|hidden|contents|flex-1|flex-col|flex-row|flex-wrap|flex-shrink-0|grid-cols-[1-4]|col-span-[1-4]|items-(start|center|end|baseline|stretch)|justify-(start|center|end|between)|self-(start|end|center)|gap-(1|2|3|4|6)|min-w-0|w-full|text-(left|center|right)|truncate|tabular-nums|sr-only|order-(1|2|first|last)|max-w-md|mx-auto)$/;

  it("page files use only layout classes", () => {
    const offenders: string[] = [];
    for (const f of PAGES) {
      if (f.endsWith("global-error.tsx")) continue; // carries its own html and body by necessity
      for (const cls of classStrings(read(f))) {
        for (const token of cls.split(/\s+/).filter(Boolean)) {
          if (token.startsWith("${")) continue;
          if (!ALLOWED.test(token)) offenders.push(`${rel(f)}: ${token}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  // Verified this law bites: wrote a bare `<input` into the members
  // invite page, watched it fail, reverted.
  it("every input, select and textarea is a kit field", () => {
    const offenders: string[] = [];
    for (const f of UI) {
      if (KIT(f)) continue;
      for (const m of read(f).matchAll(/<(input|select|textarea)\b/g)) offenders.push(`${rel(f)}: <${m[1]}`);
    }
    expect(offenders).toEqual([]);
  });

  it("no raw button or anchor with its own styling outside the kit", () => {
    const offenders: string[] = [];
    for (const f of UI) {
      if (KIT(f)) continue;
      for (const m of read(f).matchAll(/<(button|a)\b[^>]*className=/g)) offenders.push(`${rel(f)}: styled <${m[1]}>`);
    }
    expect(offenders).toEqual([]);
  });
});

describe("LAW: the screen holds still", () => {
  // The old tab bar was `sticky` and rode Safari's own bar as it
  // collapsed. The kit's bar is fixed with the safe area accounted for.
  it("nothing is sticky, and only the kit is fixed", () => {
    const offenders: string[] = [];
    for (const f of UI) {
      const src = read(f);
      if (/\bsticky\b/.test(src)) offenders.push(`${rel(f)}: sticky`);
      if (!KIT(f) && /\bfixed\b/.test(src) && /className/.test(src) && /\bfixed\b/.test(classStrings(src).join(" "))) offenders.push(`${rel(f)}: fixed`);
    }
    expect(offenders).toEqual([]);
  });

  // Every input the kit renders is body size, which is 16px, which is
  // the size below which iPhone Safari zooms the page on focus.
  it("every kit field is body size and at least 48px tall", () => {
    const kit = read(join(SRC, "components/kit/index.tsx"));
    expect(kit).toMatch(/FIELD_BASE = "[^"]*\btext-body\b/);
    expect(kit).toMatch(/<input[^>]*min-h-12/);
    expect(kit).toMatch(/<select[^>]*min-h-12/);
    expect(kit).toMatch(/<textarea[^>]*min-h-24/);
  });

  // A row and an option both carry a body and a trailing on one line.
  // Below about 300px of layout width (Safari at 150% page zoom) the
  // trailing used to shave the body until ordinary words broke in half.
  // The body now asks for a width of its own and the line wraps instead,
  // which the live driver measures at 260 and 300.
  it("a row and an option let their trailing wrap rather than squeeze the title", () => {
    const kit = read(join(SRC, "components/kit/index.tsx"));
    const row = kit.slice(kit.indexOf("export function Row("), kit.indexOf("export function Stat("));
    expect(row).toMatch(/flex-wrap/);
    expect(row).toMatch(/min-w-0 shrink-0 grow basis-24/);
    expect(row).toMatch(/ml-auto/);
    const option = kit.slice(kit.indexOf("export function Option("), kit.indexOf("export function CheckField("));
    expect(option).toMatch(/flex-wrap/);
    expect(option).toMatch(/min-w-0 shrink-0 grow basis-24/);
  });

  it("the theme follows the phone, nobody forces one", () => {
    const offenders: string[] = [];
    for (const f of UI) {
      if (/data-theme=/.test(read(f))) offenders.push(rel(f));
    }
    expect(offenders).toEqual([]);
    expect(read(join(SRC, "app/layout.tsx"))).toMatch(/prefers-color-scheme: dark/);
  });
});

describe("LAW: grey is for a status, not for decoration", () => {
  // Dave, 2026-09-20: "keep all grey subject to need only and minimal."
  // The grey roles (target, neutral, low) mean something: the Target
  // stage, a status with no colour of its own, a low score. A section
  // or row that is merely about matching, reference data or settings
  // does not get grey because nothing warmer came to mind. Every literal
  // grey role on a page is on this list with its reason; a role derived
  // from a status (statusRole, scoreRole) is not literal and is fine.
  // Verified this law bites: set the Matches section on the athlete
  // page back to role="target", watched it fail naming the file and the
  // label, reverted.
  const NEEDED: Array<{ file: string; near: string; why: string }> = [
    { file: "board-governance/[id]/page.tsx", near: "STATUS_LABEL[m.status]", why: "a seat status chip" },
    { file: "board-governance/members/page.tsx", near: "STATUS_LABEL[m.status]", why: "a seat status chip" },
    { file: "board-governance/members/page.tsx", near: "Not Carrying a Commitment", why: "seats with no give/get, the absence is the point" },
    { file: "roster/[id]/eligibility/page.tsx", near: "Not Counted", why: "courses the NCAA does not count, de-emphasised on purpose" },
    { file: "documents/page.tsx", near: 'label="Archived"', why: "Archived is the quiet state, out of the working lists" },
    { file: "documents/[id]/page.tsx", near: 'label="Original File"', why: "the stored file's facts carry no status to signal" },
    { file: "documents/page.tsx", near: "LOCKED_TITLE", why: "a locked document has no colour of its own; the state chip beside it carries the state (migration 0078, design A)" },
    { file: "components/LockedDocument.tsx", near: 'label="What You Can See"', why: "a locked document's page: nothing about it has a status colour but the chip" },
    { file: "[slug]/page.tsx", near: 'label="Needs You"', why: "Today's redesign (2026-12-15): a plain section header, not a status; its one Overdue tile still turns red on its own when it is actually overdue" },
    { file: "[slug]/page.tsx", near: 'label="The Program"', why: "Today's redesign (2026-12-15): a plain section header with no status of its own" },
    { file: "advisors/page.tsx", near: 'label="Needs You"', why: "Dec 16, 2026 calm redesign: a plain stat-strip header, not a status" },
    { file: "board-governance/page.tsx", near: 'label="Boards"', why: "Dec 16, 2026 calm redesign: the board list's own header is a plain count, each board's own percent is plain text now that the Meter is gone" },
    { file: "fundraising/page.tsx", near: "label={`${fiscalYear}`}", why: "Dec 16, 2026 calm redesign: the current year's own header, no status of its own" },
    { file: "fundraising/page.tsx", near: 'label="All Years"', why: "Dec 16, 2026 calm redesign: a plain header over the year-by-year rows, which carry no Meter or colour any more" },
    { file: "fundraising/page.tsx", near: 'label="Records"', why: "Dec 16, 2026 calm redesign: plain nav rows into Campaigns, Donors, Grants and Budget" },
    { file: "member/page.tsx", near: 'label="Where to Look"', why: "Dec 16, 2026 calm redesign: plain nav rows into the Program, Schools and Giving" },
    { file: "member/page.tsx", near: 'label="Your Seat"', why: "Dec 16, 2026 calm redesign: the SeatCard beside it carries the real status colour, not the section header" },
    { file: "doc-ai-spending/page.tsx", near: 'label="AI Health"', why: "Dec 16, 2026 calm redesign: a plain header; the Failing Chip on a row carries the real status now that the Card is gone" },
    { file: "doc-ai-spending/page.tsx", near: 'label="Rate Limit"', why: "Dec 16, 2026 calm redesign: a plain header; the Limit Chip on a row carries the real status now that the Card is gone" },
  ];

  it("a literal grey role appears only where the grey means something", () => {
    const offenders: string[] = [];
    for (const f of UI) {
      if (KIT(f)) continue;
      const src = read(f);
      for (const m of src.matchAll(/role="(target|neutral|low)"/g)) {
        const around = src.slice(Math.max(0, m.index! - 400), m.index! + 200);
        const allowed = NEEDED.some((n) => f.endsWith(n.file) && around.includes(n.near));
        if (!allowed) offenders.push(`${rel(f)}: role="${m[1]}" with no listed need`);
      }
    }
    expect(offenders).toEqual([]);
  });

  // A figure with no status is a figure, not a status: it reads in ink.
  it("a neutral stat renders its number in ink", () => {
    const kit = read(join(SRC, "components/kit/index.tsx"));
    expect(kit).toMatch(/role === "neutral" \? "text-ink" : TEXT_ON\[role\]/);
  });
});

describe("LAW: one focus style, shaped to the field it's on (Dave, 2026-12-19)", () => {
  // Verified this law bites: reverted globals.css's focus-visible rule to
  // use `outline: 2px solid var(--focus)` instead of box-shadow, watched
  // this fail (outline does not conform to border-radius the way
  // box-shadow does, which is the whole point), reverted back.
  it("the global focus-visible rule uses box-shadow, not outline, so it conforms to every shape", () => {
    const css = read(join(SRC, "app/globals.css"));
    const rule = css.match(/a:focus-visible,[\s\S]*?\{([\s\S]*?)\}/);
    expect(rule, "no global :focus-visible rule found").toBeTruthy();
    const body = rule![1];
    expect(body).toMatch(/outline:\s*none/);
    expect(body).toMatch(/box-shadow:\s*0 0 0 \d+px var\(--focus\), 0 0 \d+px \d+px var\(--focus\)/);
  });

  // Verified this law bites: dropped `a` from the global rule's selector
  // list, watched this fail, restored it. The Fab (components/kit/index.tsx)
  // is a rounded-full <Link>; without `a` in the list it would fall back to
  // the browser's own outline, a rectangle on a circle.
  it("the rule covers every element the kit actually renders as focusable", () => {
    const css = read(join(SRC, "app/globals.css"));
    const selectors = css.match(/^(a:focus-visible,[\s\S]*?)\{/m)?.[1] ?? "";
    for (const tag of ["a", "button", "input", "select", "textarea", "[tabindex]"]) {
      expect(selectors, `missing ${tag}:focus-visible`).toContain(`${tag}:focus-visible`);
    }
  });

  // Verified this law bites: put `focus:ring-2 focus:ring-accent` back on
  // FIELD_BASE, watched this fail, took it back out. A per-component ring
  // class is exactly the old mechanism this redesign retired; its colour
  // was accent (red), not the new --focus, and it covered the four typed
  // fields only, leaving every button, link and the Fab on the browser's
  // own outline.
  it("FIELD_BASE carries no focus ring of its own; the global rule is the only one", () => {
    const kit = read(join(SRC, "components/kit/index.tsx"));
    const fieldBase = kit.match(/const FIELD_BASE = "([^"]*)"/)?.[1] ?? "";
    expect(fieldBase).not.toMatch(/focus:/);
  });

  it("--focus is ios-teal, theme-invariant like accent and danger", () => {
    const css = read(join(SRC, "app/globals.css"));
    const root = css.match(/:root\s*\{([\s\S]*?)\n\}/)?.[1] ?? "";
    expect(root).toMatch(/--focus:\s*var\(--ios-teal\)/);
    // Not redefined in dark mode: a redefinition here would mean the two
    // themes disagree on the one focus colour, which nothing asked for.
    const dark = css.match(/\[data-theme="dark"\]\s*\{([\s\S]*?)\n\}/)?.[1] ?? "";
    expect(dark).not.toMatch(/--focus:/);
  });
});
