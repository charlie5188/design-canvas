// What the person sees on the canvas, for the agent.
//
// People often talk about the canvas in the chat, not in a note: "make this one
// simpler", "the left one", "the second version". A note names its item; the chat
// does not, and the agent had to guess. So the canvas tab the person looks at keeps
// the dev server told what is on its screen: what is selected, the item last clicked
// in, the items and board notes in view in reading order under the sections they sit
// in, with where each sits, and the flow view or full screen when one is open. The agent reads it with scripts/view.sh when a
// message points at something without naming it. Nothing is shown to the person.
//
// - Only a tab the person uses reports: it must be visible, and something in it must
//   have been pressed, scrolled, or typed in. A tab the agent opens to check its work
//   and only looks at never takes the place of the person's.
// - The description is plain text written here, where names, screens, and notes are
//   known, so the dev server only keeps the latest and says how old it is.
// - The shared file has no dev server and reports nothing.

import { useCallback, useEffect, useRef } from "react";
import { shared } from "./bridge";
import { VIEW_PATH } from "./channel";

/** A box on the screen, in px from the canvas viewport's top-left. */
export type ViewBox = { x: number; y: number; w: number; h: number };
/** Which of an item's screens it shows, when it has more than one. */
export type ViewScreen = { index: number; count: number; path: string };
export type ViewItem = { id: string; name: string; box: ViewBox; screen?: ViewScreen };
/** A board note as drawn. `id` is the registry's; a new note has none yet. */
export type ViewNote = { id?: string; text: string; box: ViewBox };
/** A section's frame as drawn. `id` is the registry's; a new section has none yet. */
export type ViewSection = { id?: string; title: string; box: ViewBox };
export type ViewSelection = {
  items: { id: string; name: string }[];
  notes: { id?: string; text: string }[];
  sections: { id?: string; title: string }[];
  images: number;
};
export type ViewInput = {
  /** The canvas viewport's size in px. */
  size: { w: number; h: number };
  /** Every item on the canvas, in view or not. */
  items: ViewItem[];
  notes: ViewNote[];
  /** Every section on the canvas, in view or not: an item in view can sit in one that is mostly not. */
  sections: ViewSection[];
  selected: ViewSelection;
  /** The item the person last pressed inside, such as a button in its preview or its name. */
  lastUsed?: { id: string; name: string };
  /** The flow view, which covers the canvas while it is open. */
  flow?: { id: string; name: string; count: number; screen: ViewScreen };
  /** The item shown full screen (FullScreen.tsx), which covers the canvas while it is open. */
  full?: { id: string; name: string };
};

/**
 * More in view than this, and each row is one line of names. Zoomed out that far, every
 * item is whole and its row and place in it already say where it is, so the per-item
 * position words only crowd out the rows further down, which "the bottom right one" needs.
 */
const COMPACT_AFTER = 12;
/** More than this, and the rest in view are counted, not listed: "this one" names nothing at that zoom. */
const MAX_LISTED = 80;
/** A box that shows less of itself than this is at the edge, not in view. */
const MIN_SHOWN = 0.05;
const QUOTE = 80;

const ref = (name: string, id?: string) => (id ? `${name} (id ${id})` : `${name} (new, not in the registry yet)`);
const quote = (text: string) => {
  const flat = text.replace(/\s+/g, " ").trim();
  return `“${flat.length > QUOTE ? `${flat.slice(0, QUOTE - 1)}…` : flat}”`;
};
const screenWords = (s: ViewScreen) => `screen ${s.index + 1} of ${s.count}${s.path ? ` (${s.path})` : ""}`;

/** The part of `box` inside the screen, or undefined when none is. */
function visiblePart(box: ViewBox, size: ViewInput["size"]): ViewBox | undefined {
  const x = Math.max(0, box.x);
  const y = Math.max(0, box.y);
  const w = Math.min(size.w, box.x + box.w) - x;
  const h = Math.min(size.h, box.y + box.h) - y;
  return w > 0 && h > 0 ? { x, y, w, h } : undefined;
}

/** Where on the screen a visible part sits: "top left", "centre", "right". */
function where(part: ViewBox, size: ViewInput["size"]): string {
  const third = (at: number, of: number) => (at < of / 3 ? 0 : at > (of * 2) / 3 ? 2 : 1);
  const across = ["left", "centre", "right"][third(part.x + part.w / 2, size.w)]!;
  const down = ["top", "", "bottom"][third(part.y + part.h / 2, size.h)]!;
  return down ? (across === "centre" ? `${down} centre` : `${down} ${across}`) : across;
}

/**
 * Rows top to bottom, each left to right, as Canvas.tsx reads a selection: an entry joins a
 * row when it starts above the middle of the row's first one. Rows matter to the agent:
 * "the left one in the second row" names nothing in a flat list.
 */
function rowsOf<T extends { part: ViewBox }>(entries: T[]): T[][] {
  const rows: T[][] = [];
  for (const entry of [...entries].sort((a, b) => a.part.y - b.part.y)) {
    const row = rows[rows.length - 1];
    if (row && entry.part.y < row[0]!.part.y + row[0]!.part.h / 2) row.push(entry);
    else rows.push([entry]);
  }
  return rows.map((row) => row.sort((a, b) => a.part.x - b.part.x));
}

/** The description the agent reads, in plain words. Pure, so it can be tested on its own. */
export function describeView(view: ViewInput): string {
  const lines: string[] = [];
  const { size } = view;
  // Selected items in reading order, as a note on several names them, not in the order clicked.
  const boxes = new Map(view.items.map((item) => [item.id, item.box]));
  const selectedItems = rowsOf(view.selected.items.map((item) => ({ ...item, part: boxes.get(item.id) ?? { x: 0, y: 0, w: 0, h: 0 } }))).flat();
  const chosen = [
    ...selectedItems.map((item) => ref(item.name, item.id)),
    ...view.selected.notes.map((note) => ref(`board note ${quote(note.text)}`, note.id)),
    ...view.selected.sections.map((section) => ref(`section “${section.title}”`, section.id)),
    ...(view.selected.images ? [`${view.selected.images} reference image${view.selected.images === 1 ? "" : "s"}`] : []),
  ];
  lines.push(chosen.length ? `Selected: ${chosen.join(", ")}` : "Selected: nothing");
  if (view.lastUsed) lines.push(`Last pressed inside: ${ref(view.lastUsed.name, view.lastUsed.id)}`);

  if (view.flow) {
    const { flow } = view;
    lines.push(
      "",
      `The flow view is open over the canvas: all ${flow.count} screens of ${ref(flow.name, flow.id)} side by side. The item itself is on ${screenWords(flow.screen)}.`,
    );
    return lines.join("\n");
  }
  // The person sees one item and nothing else: whatever is selected behind it, "this one" is that item.
  if (view.full) {
    lines.push("", `Full screen is open over the canvas: the person sees only ${ref(view.full.name, view.full.id)}, at its real size. “This one” is that item.`);
    return lines.join("\n");
  }

  const screenArea = size.w * size.h;
  /** An item or board note in view. `box` is all of it, `part` what is on the screen. */
  type Seen = { name: string; note: boolean; shown: number; screen?: ViewScreen; box: ViewBox; part: ViewBox; area: number };
  const seen: Seen[] = [];
  for (const item of view.items) {
    const part = visiblePart(item.box, size);
    const whole = area(item.box);
    if (!part || !whole) continue;
    const shown = area(part) / whole;
    if (shown < MIN_SHOWN) continue;
    seen.push({ name: ref(item.name, item.id), note: false, shown, screen: item.screen, box: item.box, part, area: area(part) });
  }
  for (const note of view.notes) {
    const part = visiblePart(note.box, size);
    const whole = area(note.box);
    if (!part || !whole || area(part) / whole < MIN_SHOWN) continue;
    seen.push({ name: ref(`board note ${quote(note.text)}`, note.id), note: true, shown: 1, box: note.box, part, area: 0 });
  }

  lines.push("");
  if (!seen.length) {
    lines.push("In view: nothing. The person has moved the view to empty canvas.");
    return lines.join("\n");
  }

  // Sections are the person's own groups and names ("the left one in Pricing"), so the rows
  // go under them. An entry belongs to the innermost section its centre is in, the rule a
  // section uses for what it carries when it moves; a section inside another is named by both.
  const sections = view.sections.filter((s) => area(s.box) > 0);
  const homeOf = (box: ViewBox) =>
    sections
      .filter((s) => holds(s.box, box.x + box.w / 2, box.y + box.h / 2))
      .reduce<ViewSection | undefined>((a, s) => (!a || area(s.box) < area(a.box) ? s : a), undefined);
  const heading = (section: ViewSection) => {
    const outer = sections
      .filter((o) => o !== section && area(o.box) > area(section.box) && within(section.box, o.box))
      .sort((a, b) => area(b.box) - area(a.box));
    return ref(`Section ${[...outer, section].map((s) => `“${s.title}”`).join(" › ")}`, section.id);
  };
  const groups = new Map<ViewSection | undefined, Seen[]>();
  for (const entry of seen) {
    const home = homeOf(entry.box);
    groups.set(home, [...(groups.get(home) ?? []), entry]);
  }
  // An empty section in full view may be what "put these in this section" means.
  for (const section of sections) {
    const part = visiblePart(section.box, size);
    if (!groups.has(section) && part && area(part) / area(section.box) >= 0.95) groups.set(section, []);
  }
  // Groups in reading order too, so "the top row" and "the bottom one" still hold across
  // groups. Each row outside any section takes its own place among the sections, as it sits.
  const looseRows = rowsOf(groups.get(undefined) ?? []);
  type Group = { section?: ViewSection; row: number; part: ViewBox };
  const order = rowsOf<Group>([
    ...[...groups.keys()].flatMap((s) => (s ? [{ section: s, row: 0, part: visiblePart(s.box, size) ?? s.box }] : [])),
    ...looseRows.map((row, index) => ({ row: index, part: bounds(row.map((entry) => entry.part)) })),
  ]).flat();

  const compact = seen.length > COMPACT_AFTER;
  const grouped = order.some((group) => group.section);
  const percent = (entry: Seen) => `${Math.round(entry.shown * 100)}% in view`;
  const screenFact = (entry: Seen) => (entry.screen ? [`showing ${screenWords(entry.screen)}`] : []);
  const full = (entry: Seen) => {
    const facts = [where(entry.part, size), ...(entry.note ? [] : [entry.shown >= 0.95 ? "whole" : percent(entry)]), ...screenFact(entry)];
    return `- ${entry.name}: ${facts.join(", ")}`;
  };
  // Compact: only what is not the usual, an item cut by the screen's edge or on a later screen.
  const brief = (entry: Seen) => [entry.name, ...(entry.note || entry.shown >= 0.95 ? [] : [percent(entry)]), ...screenFact(entry)].join(", ");

  lines.push(
    [
      "In view, ",
      grouped ? "section by section, and in each, " : "",
      "row by row from the top, each row left to right",
      compact ? "; an item is whole unless it says how much is in view:" : ", with where it sits on the screen:",
    ].join(""),
  );
  let listed = 0;
  const listRow = (row: Seen[], index: number, indent: string) => {
    const take = row.slice(0, MAX_LISTED - listed);
    listed += take.length;
    if (compact) lines.push(`${indent}Row ${index + 1}: ${take.map(brief).join("; ")}`);
    else lines.push(`${indent}Row ${index + 1}:`, ...take.map((entry) => `${indent}${full(entry)}`));
  };
  const indent = grouped ? "  " : "";
  let afterLoose = false;
  for (const group of order) {
    if (listed >= MAX_LISTED) break;
    if (group.section) {
      const entries = groups.get(group.section)!;
      lines.push(`${heading(group.section)}:${entries.length ? "" : " empty"}`);
      for (const [index, row] of rowsOf(entries).entries()) if (listed < MAX_LISTED) listRow(row, index, indent);
    } else {
      // Rows outside sections keep one count, so the heading comes back only after a section.
      if (grouped && !afterLoose) lines.push("Not in a section:");
      listRow(looseRows[group.row]!, group.row, indent);
    }
    afterLoose = !group.section;
  }
  if (seen.length > listed) lines.push(`… and ${seen.length - listed} more`);
  // Zoomed in on one item: "this one" is almost always that one.
  const largest = seen.reduce((a, b) => (b.area > a.area ? b : a));
  if (largest.area >= screenArea / 2) lines.push(`Fills most of the screen: ${largest.name}`);
  return lines.join("\n");
}

const area = (box: ViewBox) => box.w * box.h;
const holds = (box: ViewBox, x: number, y: number) => x >= box.x && x <= box.x + box.w && y >= box.y && y <= box.y + box.h;
const bounds = (boxes: ViewBox[]): ViewBox => {
  const x = Math.min(...boxes.map((b) => b.x));
  const y = Math.min(...boxes.map((b) => b.y));
  return { x, y, w: Math.max(...boxes.map((b) => b.x + b.w)) - x, h: Math.max(...boxes.map((b) => b.y + b.h)) - y };
};
const within = (inner: ViewBox, outer: ViewBox) =>
  inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.w <= outer.x + outer.w && inner.y + inner.h <= outer.y + outer.h;

/** A name for this tab, so a tab that closes only marks its own report as closed. */
const TAB = Math.random().toString(36).slice(2, 10);
/**
 * Whether the person has used this tab. Kept for the tab, so a reload (the person's, or a
 * hot update that reloads the page) goes on reporting at once; a new tab starts unused.
 */
const USED_KEY = "design-canvas:used-tab";
const usedBefore = () => {
  try {
    return sessionStorage.getItem(USED_KEY) === "1";
  } catch {
    return false;
  }
};
const rememberUsed = () => {
  try {
    sessionStorage.setItem(USED_KEY, "1");
  } catch {
    // Without storage, a reload waits for the next press, as a new tab does.
  }
};

/**
 * Keeps the dev server told what this tab shows. `read` measures the page now, or returns
 * null when it cannot. The returned function asks for a report soon; call it when the view
 * moves (the camera settling) or after anything `read` depends on changes.
 */
export function useOnScreen(read: () => ViewInput | null): () => void {
  const readRef = useRef(read);
  readRef.current = read;
  const timer = useRef(0);
  const last = useRef("");
  // Set by the person's first press, wheel turn, or key in this tab.
  const used = useRef(usedBefore());

  const post = useCallback((force: boolean) => {
    window.clearTimeout(timer.current);
    timer.current = 0;
    if (shared || !used.current || document.visibilityState !== "visible") return;
    const view = readRef.current();
    if (!view) return;
    const text = describeView(view);
    // The same words again only when another tab may have reported since.
    if (text === last.current && !force) return;
    last.current = text;
    void fetch(VIEW_PATH, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ tab: TAB, text }),
      keepalive: true,
    }).catch(() => {
      // An older dev server without the view, or one that stopped: the agent asks instead.
      last.current = "";
    });
  }, []);

  const report = useCallback(() => {
    if (shared || timer.current) return;
    timer.current = window.setTimeout(() => post(false), 250);
  }, [post]);

  useEffect(() => {
    if (shared) return;
    const onUse = (event: Event) => {
      if (!event.isTrusted) return;
      if (used.current) return;
      used.current = true;
      rememberUsed();
      report();
    };
    // Back to this tab: it may not be the last one that reported.
    const onVisible = () => {
      if (document.visibilityState === "visible") post(true);
    };
    const onHide = () => {
      if (used.current) navigator.sendBeacon(`${VIEW_PATH}?closed=${TAB}`);
    };
    const uses = ["pointerdown", "wheel", "keydown"] as const;
    for (const type of uses) window.addEventListener(type, onUse, { capture: true, passive: true });
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("pagehide", onHide);
    // A reload of a tab the person uses takes the place of its "closed" at once.
    if (used.current) report();
    return () => {
      for (const type of uses) window.removeEventListener(type, onUse, { capture: true });
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("pagehide", onHide);
      window.clearTimeout(timer.current);
    };
  }, [post, report]);

  return report;
}
