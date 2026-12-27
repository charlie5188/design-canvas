import { type CSSProperties, type ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { frameSource } from "./bridge";
import { describeElement, pickElement } from "./dom";
import { Icon, StatesIcon } from "./icons";
import { labels } from "./labels";
import { cameraBetween } from "./layout";
import { ZoomMenu } from "./Zoom";
import { namedSteps, opensNewTab, pathOf, RouteContext, type Screen, screenIndex, screensOf, stateCount } from "./routes";
import type { CanvasItem } from "./types";

// The flow view: every screen of one item, side by side, with arrows for where each one leads.
//
// Why: one item holds one solution's whole flow (routes.ts), so the canvas stays one frame per
// solution. That keeps the canvas easy to read, but hides the steps inside the frame. This view
// opens the frame up on demand, like looking inside it, and closes back to the canvas.
//
// - Each screen is the item's real component, rendered live at the item's size. The view opens
//   with the whole flow in the window, to see its shape; then it pans and zooms as the canvas
//   does, to read a screen. The screens are for looking: their own controls take no clicks.
//   A click on a screen glides the view to it, as large as fits (real size at most), to read
//   it: that is what a click on a small picture of a screen is for. To try the screen, its
//   name row has a button that opens the item at that screen, back on the canvas. A click
//   used to do that, and it threw the person out of the view while they were reading it.
// - Each arrow says what makes the step, in the words on the control: click "Pay". The words
//   read at 12px when the view opens, and keep that size as the view zooms in, like the pins
//   and lines; the screens' names do the same once they reach their size. Before, they grew
//   with the view and stood taller than the screens' own headings. Zoomed out further than the
//   view opens, they shrink with it, so they never run into the screens. When the flow is wider
//   than the window, the gaps between screens grow so the words fit at the zoom it opens at.
// - Arrows come from three places. A link in a screen is read from the screen itself. A step
//   that code makes (a router call in a click handler) cannot be read without running it: the
//   agent names it in the registry (`steps`), so the arrow and the layout are right from the
//   start; else it gets an arrow once the person has made that step in the item (`learned`).
// - One control can lead to two screens: Pay goes to the receipt, or to a declined card. The
//   agent names the condition of each (`steps`), and the arrow says it after the control's words.
//   No node for the decision itself: the arrows already leave from the screen it is made on, and
//   a box that is not a screen would make the flow longer to say what two words say.
// - The pointer on a screen (or on a state under it), or the keyboard's focus, dims every arrow
//   that neither leaves it nor leads to it. With a branch and a loop or two, which line belongs
//   to which screen was hard to follow. Nothing else changes, so the pointer can rest anywhere.
// - Every state of a screen (types.ts `states`) is laid out under it, in a column, named, so the
//   whole design is seen at once, for a handoff or a review: the flow reads left to right, its
//   conditions top to bottom, as a component's variants do in a design tool. The arrows join the
//   screens as they first render, at the top of each column. A row is as tall as its longest
//   column, so a branch below never runs into the states above it. This replaced a menu on each
//   screen that showed one state at a time, and full screen's All states: two places to look.
// - An item's languages (items `of` it, which are not on the board) are a switch in the bar: they
//   change every screen, so they swap the whole flow in place, and its line breaks and text length
//   are compared by switching back and forth at the same spot. Laying out every screen × state ×
//   language at once would be too large to read. While a language shows, notes are not taken or
//   shown: they belong to the original's screens.
// - The main path runs left to right in the order the registry lists the screens, which is
//   the order a person goes through them. A screen that its previous one does not lead to,
//   but an earlier one does, is a branch (checkout fails, a form has an error): it sits in a
//   row below the screen it branches from, and the screens after it on that branch go on to
//   its right. The layout is made when the view opens and holds still while it is open, though
//   a step the person makes later adds an arrow.
// - Every screen starts as it first renders: what the person typed on one step is not carried to
//   the next. Enough to see the flow and its layout; not a record of one run through it.
// - The person asks the agent here as on the canvas, with the same Ask agent tool (or A): a
//   click on an element in a screen asks about that element on that screen, a click on a
//   screen's frame about the screen, and the bar's button about the whole flow. The note opens
//   where it was asked and the view stays: moving to the item to write it felt like a jump.
//   In a `viewport` item's screens, which are frames of their own, only the whole screen.
// - Nothing here is saved, and nothing on the canvas moves.

/** The largest a screen is drawn, so that several fit side by side. */
const MAX_WIDTH = 520;
/** Room above and below the screens: the bar, the screen names, and the lane for arrows that loop back. */
const CHROME = 230;
/** Room beside the screens (the row's padding), and between two of them (an arrow). */
const SIDES = 96;
const GAP = 120;
/**
 * Around a screen and its states: a panel behind them, so the column reads as one screen in
 * several states, not as more screens. Arrows start and end outside it.
 */
const PANEL = 14;
/** Above each state under a screen: its name row and some room to set it apart from the one above. */
const STACK = 64;
/** Between two rows: room for an arrow down and its words. */
const ROW_GAP = 96;
/** The room over a screen for its name row: the row (24) and the gap under it (8), as drawn, and room for the row to grow (below). */
const HEAD = 40;
const HEAD_ROW = 32;
/** How much larger than its laid-out size a screen's name row grows, so a wide flow's names read when the view opens. */
const HEAD_GROW = 1.4;
/** Around the layout. */
const PAD_X = 48;
const PAD_Y = 32;
/** Between the lanes that steps back or past a screen loop along, under the layout. */
const LANE = 18;
/** Around the lanes of steps that cross between two rows (room for a turn and an arrow's head), and between two of those lanes at least. */
const CROSS_PAD = 26;
const CROSS_LANE = 22;
/** How many characters fit on one line of an arrow between two screens; such a label has two lines at most. */
const SHORT_LINE = 17;
/** The smallest screens are laid out at; past that the view opens zoomed out further. */
const MIN_SCALE = 0.3;
/** How far the person can zoom, as the size of a screen on screen against its real size. */
const MIN_ZOOM = 0.1;
const MAX_ZOOM = 2;
/** One press of a zoom button or key. */
const ZOOM_STEP = 1.25;
/** The room the bars take at the top and the bottom of the view. */
const BARS = 48;
/** Around a screen the view glides to: clear of the bars at the top and the bottom. */
const FOCUS_X = 48;
const FOCUS_Y = 76;
/** About how wide one character of an arrow's words is on screen, at 12px. */
const CHAR = 6.6;
/** The most of the window's width the gaps between screens take, when they grow to hold the words. */
const GAPS_SHARE = 0.4;

type Place = { row: number; col: number };
/** A screen's place, `h` its own height and `sh` that of its column with its states under it. */
type Box = { x: number; y: number; w: number; h: number; sh: number; row: number; col: number };

/**
 * Where each screen sits: a row (0 is the main path) and a column. See the comment at the top.
 * A screen nothing leads to yet stays on the main path, so a step not known yet (a router call
 * nobody has made) does not move a screen into a branch.
 */
export function placeScreens(count: number, steps: readonly { from: number; to: number }[]): Place[] {
  const leads = (from: number, to: number) => steps.some((s) => s.from === from && s.to === to);
  const taken = new Set<string>();
  const take = (row: number, col: number): Place => {
    while (taken.has(`${row}:${col}`)) col += 1;
    taken.add(`${row}:${col}`);
    return { row, col };
  };
  const places: Place[] = [];
  let next = 0;
  for (let i = 0; i < count; i += 1) {
    const before = places[i - 1];
    const from = steps.filter((s) => s.to === i && s.from < i).map((s) => s.from);
    let place: Place;
    if (!before || (!leads(i - 1, i) && !from.length)) place = take(0, next);
    else if (leads(i - 1, i)) place = before.row === 0 ? take(0, next) : take(before.row, before.col + 1);
    else {
      const parent = places[Math.min(...from)]!;
      place = take(parent.row + 1, parent.col);
    }
    if (place.row === 0) next = place.col + 1;
    places.push(place);
  }
  return places;
}

/** A screen in the state chosen for it; a frame item's screens choose theirs in their frame. */
function Shown({ screen, state }: { screen: Screen; state?: string }) {
  const Component = (state && screen.states.find(([name]) => name === state)?.[1]) || screen.component;
  return <Component />;
}

/** One screen or one of its states, as drawn. */
const tileKey = (index: number, state?: string) => `${index}\n${state ?? ""}`;

/** A step from one screen to another, and the words on the control that makes it. */
export type FlowStep = { from: number; to: number; label?: string; /** The condition the control leads there on. */ when?: string };
type Edge = FlowStep;

/**
 * The words a person would name a control by: its accessible name, or its text. Undefined for
 * a control with neither, such as an icon alone; its arrow then has no words.
 */
const CONTROLS = "a[href], button, [role='button'], [role='link'], input[type='submit'], input[type='button']";

export function controlWords(element: Element | null): string | undefined {
  const control = element?.closest(CONTROLS);
  if (!control) return undefined;
  const words = (control.getAttribute("aria-label") ?? (control instanceof HTMLInputElement ? control.value : control.textContent) ?? "").replace(/\s+/g, " ").trim();
  return words || undefined;
}

const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text);

/** Breaks a label into lines of `width` characters at spaces, at most `count` lines, the last one cut. */
function lines(text: string, width: number, count: number): string[] {
  const out: string[] = [];
  let line = "";
  for (const word of text.split(" ")) {
    if (line && (line + " " + word).length > width) {
      out.push(line);
      line = word;
    } else line = line ? `${line} ${word}` : word;
  }
  out.push(line);
  return out.length > count ? [...out.slice(0, count - 1), clip(out.slice(count - 1).join(" "), width)] : out.map((l) => clip(l, width));
}


export function FlowView({
  item,
  current,
  learned,
  onOpen,
  onAsk,
  onAskElement,
  pinsFor,
  noteOpen,
  onCloseNote,
  onClose,
  languages = [],
}: {
  item: CanvasItem;
  /** The item in other languages (`of` it): a switch in the bar swaps the whole flow to one. */
  languages?: CanvasItem[];
  /** The screen the item shows now. */
  current: number;
  /** Steps the person made in the item, as screen indexes. */
  learned: readonly Edge[];
  onOpen: (index: number, state?: string) => void;
  /**
   * Ask agent about one screen (its index), or about the whole flow (null). The note opens on
   * the item, back on the canvas, as Ask agent on an item does. Absent in a shared file.
   */
  onAsk?: (index: number | null, state?: string) => void;
  /** Ask agent about an element of one screen: its description, and the point asked at, in the item's own pixels. */
  onAskElement?: (index: number, described: string, x: number, y: number, state?: string) => void;
  /**
   * The pins of the notes about one screen, or the whole flow (null); `scale` is the screens'
   * size here. A screen shown in another state has its own notes.
   */
  pinsFor: (index: number | null, scale: number, state?: string) => ReactNode;
  /** A note about this item is open: Escape and a press on empty space close it, not the view. */
  noteOpen: boolean;
  onCloseNote: () => void;
  onClose: () => void;
}) {
  // The language shown: the original ("") or one of `languages`, by id.
  const [lang, setLang] = useState("");
  const shownItem = languages.find((language) => language.id === lang) ?? item;
  const langName = (language: CanvasItem) => (language.name.startsWith(`${item.name} · `) ? language.name.slice(item.name.length + 3) : language.name);
  // The layout is the original's, whatever the language: switching keeps every screen and state
  // where it was, so the two are compared at the same spot. A screen or state the language does
  // not have keeps its place, marked as missing, instead of closing up the column.
  const screens = screensOf(item);
  const shownScreens = screensOf(shownItem);
  const inLanguage = (index: number, state?: string): Screen | undefined => {
    const own = lang ? shownScreens.find((screen) => screen.path === screens[index]?.path) : screens[index];
    return own && (!state || own.states.some(([name]) => name === state)) ? own : undefined;
  };
  const [size, setSize] = useState(() => ({ w: window.innerWidth, h: window.innerHeight }));
  // The whole flow fits the window when it can, so it reads at a glance; past MIN_SCALE it scrolls.
  const fitWidth = (size.w - SIDES - GAP * (screens.length - 1)) / (screens.length * item.width);
  const scale = Math.max(MIN_SCALE, Math.min(1, MAX_WIDTH / item.width, fitWidth, Math.max(160, size.h - CHROME) / item.height));
  const rowRef = useRef<HTMLDivElement>(null);
  const boxes = useRef<(HTMLElement | null)[]>([]);
  const [linked, setLinked] = useState<Edge[]>([]);
  const closeRef = useRef<HTMLButtonElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  // The Ask agent tool, as on the canvas. Off, the screens are pictures (inert); on, a click
  // asks, and the screens still do nothing of their own.
  const [asking, setAsking] = useState(false);
  const askingRef = useRef(asking);
  askingRef.current = asking;
  // Every screen and state drawn, by `tileKey`.
  const lives = useRef<Record<string, HTMLElement | null>>({});
  const pickRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // Set as a property: React 18 does not know the `inert` attribute, and React 19 reads `inert=""` as off.
    for (const live of Object.values(lives.current)) if (live) live.inert = !asking;
    if (!asking && pickRef.current) pickRef.current.hidden = true;
  });
  // The camera over the row: `z` multiplies the layout's own scale, so 1 is the size the row
  // is laid out at, and 1 / scale is the screens' real size.
  const [cam, setCam] = useState({ x: 0, y: 0, z: 1 });
  const camRef = useRef(cam);
  camRef.current = cam;
  // The screen a click brought close; a second click on it goes back to the whole flow. Any other
  // move of the view lets go of it.
  const [focused, setFocused] = useState<string | null>(null);
  // The screen under the pointer, or with the keyboard's focus: its arrows stay, the others dim.
  const [traced, setTraced] = useState<number | null>(null);
  const fitted = useRef(false);
  // The words on arrows read at 12px at the zoom the view opens at, which shows the whole flow,
  // and keep that size zoomed in further (see the top). The zoom the view opened at.
  const [labelZoom, setLabelZoom] = useState(1);
  // The layout is made from the steps known as the view opens, while the screens render and
  // their links are read, and then holds still: a screen never moves under the person.
  const settled = useRef(false);
  const touched = useRef(false);
  // The steps the registry names are known before anything renders, so the first layout has them.
  const [places, setPlaces] = useState<Place[]>(() => placeScreens(screens.length, namedSteps(item)));
  useEffect(() => {
    const timer = window.setTimeout(() => (settled.current = true), 1600);
    return () => window.clearTimeout(timer);
  }, []);
  /** The camera that shows the whole row, in the middle of the stage. */
  const fitCam = useCallback(() => {
    const stage = stageRef.current;
    const row = rowRef.current;
    if (!stage || !row) return { x: 0, y: 0, z: 1 };
    // Clear of the bars at the top and the bottom: a column of states makes the layout tall, and
    // its first names went under the top bar.
    const room = stage.clientHeight - 2 * BARS;
    const z = Math.min(1, stage.clientWidth / row.offsetWidth, room / row.offsetHeight);
    return { x: (stage.clientWidth - row.offsetWidth * z) / 2, y: BARS + Math.max(0, (room - row.offsetHeight * z) / 2), z };
  }, []);
  /** Zooms by `factor` about a point on the stage, which stays where it is. */
  const zoomAt = useCallback(
    (factor: number, px?: number, py?: number) => {
      const stage = stageRef.current;
      if (!stage) return;
      touched.current = true;
      setFocused(null);
      const { x, y, z } = camRef.current;
      const next = Math.min(MAX_ZOOM / scale, Math.max(MIN_ZOOM / scale, z * factor));
      const cx = px ?? stage.clientWidth / 2;
      const cy = py ?? stage.clientHeight / 2;
      setCam({ x: cx - ((cx - x) * next) / z, y: cy - ((cy - y) * next) / z, z: next });
    },
    [scale],
  );
  // Glides the camera to `to` in about a quarter of a second, as the canvas's does (camera.ts),
  // so the person sees which screen they went to. A press, a wheel turn, or a key stops it where
  // it is. With reduced motion the camera is set at once.
  const flight = useRef({ frame: 0, stop: () => {} });
  const flyTo = useCallback((to: { x: number; y: number; z: number }) => {
    touched.current = true;
    flight.current.stop();
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return setCam(to);
    const from = camRef.current;
    const start = performance.now();
    const events = ["pointerdown", "wheel", "keydown"] as const;
    const stop = () => {
      cancelAnimationFrame(flight.current.frame);
      for (const type of events) window.removeEventListener(type, stop, true);
    };
    for (const type of events) window.addEventListener(type, stop, true);
    const step = (now: number) => {
      const part = Math.min(1, (now - start) / 260);
      const eased = 1 - (1 - part) ** 3;
      setCam(cameraBetween(from, to, eased));
      if (part < 1) flight.current.frame = requestAnimationFrame(step);
      else stop();
    };
    flight.current = { frame: requestAnimationFrame(step), stop };
  }, []);
  useEffect(() => () => flight.current.stop(), []);

  useEffect(() => {
    const onResize = () => setSize({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  // Escape closes. The view takes keys first, so Escape does not also clear a selection behind it.
  // The canvas's zoom keys work here too: + and −, 1 to see all, 0 for real size.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (noteOpen) return;
      if (event.key === "Escape") {
        event.stopPropagation();
        // As on the canvas, Escape first puts the Ask agent tool down.
        if (askingRef.current) setAsking(false);
        else onClose();
        return;
      }
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const tool = onAsk && !event.repeat ? { a: true, v: false }[event.key.toLowerCase()] : undefined;
      if (tool !== undefined) {
        event.preventDefault();
        event.stopPropagation();
        setAsking(event.key.toLowerCase() === "a" ? (was) => !was : false);
        return;
      }
      const zoom = event.key === "+" || event.key === "=" ? ZOOM_STEP : event.key === "-" || event.key === "−" ? 1 / ZOOM_STEP : event.key === "0" ? 1 / scale / camRef.current.z : 0;
      if (zoom) zoomAt(zoom);
      else if (event.key === "1") {
        setFocused(null);
        setCam(fitCam());
      }
      else return;
      event.preventDefault();
      event.stopPropagation();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [fitCam, noteOpen, onAsk, onClose, scale, zoomAt]);
  useEffect(() => closeRef.current?.focus(), []);

  // A wheel pans, and with Ctrl or ⌘ (a pinch on a trackpad) zooms at the pointer, as on the canvas.
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const onWheel = (event: WheelEvent) => {
      if ((event.target as Element).closest?.(".canvas-annotation-card")) return;
      event.preventDefault();
      const box = stage.getBoundingClientRect();
      touched.current = true;
      setFocused(null);
      if (event.ctrlKey || event.metaKey) zoomAt(Math.exp(-event.deltaY * 0.01), event.clientX - box.left, event.clientY - box.top);
      else setCam((c) => ({ ...c, x: c.x - event.deltaX, y: c.y - event.deltaY }));
    };
    stage.addEventListener("wheel", onWheel, { passive: false });
    return () => stage.removeEventListener("wheel", onWheel);
  }, [zoomAt]);

  // A drag pans, on a screen too: zoomed in, the screens fill the view and leave no empty space
  // to hold. A press that does not move does what it would: on a screen it opens that screen,
  // and on empty space it closes the open note, as on the canvas. Not on a pin, a note, or a button.
  // Why empty space never closes the view: the view is a workspace of its own (pan, zoom, tools),
  // so its empty space is inside it, not outside. Closing there threw away the person's place on
  // a stray click, often one meant to pan or to put a note down. Back and Escape close it.
  const drag = useRef<{ x: number; y: number; moved: boolean; empty: boolean } | null>(null);
  const dragged = useRef(false);

  /** Where each screen's links lead, read from the screens as they render. A frame's are read once it loads. */
  // Read from each screen as it first renders (the top of its column), not from its states: the
  // flow's steps are those of its screens.
  const stepsOf = useRef<Record<number, Edge[]>>({});
  const readLinks = useCallback(() => {
    boxes.current.forEach((box, from) => {
      const frame = box?.querySelector("iframe");
      let root: ParentNode | null | undefined = box;
      if (frame) {
        try {
          root = frame.contentDocument;
        } catch {
          root = null;
        }
      }
      const found: Edge[] = [];
      for (const anchor of root?.querySelectorAll("a[href]") ?? []) {
        if (opensNewTab(anchor)) continue;
        const path = pathOf(anchor.getAttribute("href") ?? "");
        const to = path ? screenIndex(item, path) : -1;
        if (to >= 0 && to !== from && !found.some((e) => e.from === from && e.to === to)) found.push({ from, to, label: controlWords(anchor) });
      }
      stepsOf.current[from] = found;
    });
    const all = Object.values(stepsOf.current).flat();
    setLinked((was) => (JSON.stringify(was) === JSON.stringify(all) ? was : all));
  }, [item]);

  const measure = readLinks;

  useLayoutEffect(() => {
    measure();
    // A screen may render its links late, after data or a frame loads.
    const timers = [100, 600, 1500].map((ms) => window.setTimeout(measure, ms));
    return () => timers.forEach(window.clearTimeout);
  }, [measure]);
  // Another language is read again.
  useLayoutEffect(() => measure(), [measure, lang]);

  /**
   * What a click with the Ask agent tool asks about: an element of a plain item's screen, or a
   * screen as a whole (its frame, its empty part, or a frame item's screen). Null off the screens.
   */
  const askTarget = (target: Element): { index: number; state?: string; element: Element | null; box: Element } | null => {
    const frame = target.closest<HTMLElement>(".canvas-flow-frame");
    if (!frame || target.closest(".canvas-pin, .canvas-annotation-card")) return null;
    const index = Number(frame.dataset.index);
    const state = frame.dataset.state || undefined;
    const live = lives.current[tileKey(index, state)];
    const element = live && !item.viewport && target !== live ? pickElement(target, live.firstElementChild ?? live) : null;
    return { index, state, element, box: element ?? frame };
  };

  // A link's own words win; a step the registry names is next, as the agent wrote it from the code;
  // a step the person made is last, named by the control pressed just before it.
  const named = namedSteps(item);
  const same = (a: Edge) => (b: Edge) => a.from === b.from && a.to === b.to;
  const edges = [
    ...linked.map((l) => {
      const own = named.find(same(l));
      const label = l.label ?? own?.label ?? learned.find(same(l))?.label;
      // The condition belongs to the control the registry names, not to another one with a link there.
      return { ...l, label, when: own?.label === label ? own?.when : undefined };
    }),
    ...named.filter((n) => !linked.some(same(n))),
    ...learned.filter((e) => !linked.some(same(e)) && !named.some(same(e))),
  ].filter(
    (e) => e.from < screens.length && e.to < screens.length,
  );
  const w = item.width * scale;
  const h = item.height * scale;
  // While the view settles, the layout follows the steps found; then it holds.
  const stepsKey = JSON.stringify(edges.map((e) => [e.from, e.to]));
  useEffect(() => {
    if (settled.current) return;
    const next = placeScreens(screens.length, edges);
    setPlaces((was) => (JSON.stringify(was) === JSON.stringify(next) ? was : next));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stepsKey, screens.length]);
  // A language with other screens than the original's is laid out afresh.
  const placed = places.length === screens.length ? places : placeScreens(screens.length, edges);
  const rows = Math.max(...placed.map((p) => p.row)) + 1;
  const cols = Math.max(...placed.map((p) => p.col)) + 1;
  // Each screen's column: the screen, then its states under it. A row is as tall as its tallest column.
  const stackOf = (index: number) => h + (screens[index]?.states.length ?? 0) * (STACK + h);
  const rowHeights = Array.from({ length: rows }, (_, row) => HEAD + Math.max(h, ...placed.flatMap((p, index) => (p.row === row ? [stackOf(index)] : []))));
  const lanes = edges.filter((e) => route(placed, e) === "loop").length;
  const overLanes = edges.filter((e) => route(placed, e) === "over").length;
  const top = PAD_Y + PANEL + (overLanes ? 16 + overLanes * LANE : 0);
  // The gap under a row holds a lane for each step that crosses to another column there, and
  // under the lanes the words of the straight steps, so no line runs through words that are not
  // its own. The words keep 12px on screen at the zoom the view opens at, so a flow that opens
  // zoomed out needs its lanes further apart: that zoom is worked out from the rows without them.
  const crossed = crossings(placed, edges, w);
  const plainHeight = top + rowHeights.reduce((sum, rh) => sum + rh, 0) + (rows - 1) * ROW_GAP + PAD_Y + PANEL;
  const wordsAt = 1 / Math.max(MIN_ZOOM, Math.min(1, (size.h - 2 * BARS) / plainHeight, size.w / (PAD_X * 2 + cols * w + (cols - 1) * GAP)));
  const crossLane = Math.max(CROSS_LANE, 17 * wordsAt);
  const rowGaps: RowGap[] = Array.from({ length: rows - 1 }, (_, row) => {
    const count = [...crossed.values()].filter((c) => c.gap === row).length;
    const straight = edges.filter((e) => e.label && placed[e.from]?.col === placed[e.to]?.col && Math.max(placed[e.from]!.row, placed[e.to]!.row) - 1 === row);
    const words = count && straight.length ? (straight.some((e) => e.when) ? 2 : 1) * 14 * wordsAt : 0;
    const height = count ? Math.max(ROW_GAP, 2 * PANEL + 2 * CROSS_PAD + (count - 1) * crossLane + words) : ROW_GAP;
    return { count, words, height };
  });
  const rowTop = (row: number) => rowHeights.slice(0, row).reduce((sum, rh, r) => sum + rh + rowGaps[r]!.height, 0);
  const under = PAD_Y + PANEL + (lanes ? 16 + lanes * LANE : 0);
  const height = top + rowTop(rows - 1) + rowHeights[rows - 1]! + under;
  // The words between two screens need GAP on screen at the zoom the view opens at. A flow wider
  // than the window opens zoomed out, which narrows the gaps under its words: then each gap grows
  // so it is still `room` wide on screen. That is the zoom fitCam finds, worked out beforehand:
  // the gaps on screen take (cols − 1) × room of the window, and the rest scales. With many
  // screens the gaps keep at most GAPS_SHARE of the window, and the words wrap in fewer letters.
  const room = cols > 1 ? Math.min(GAP, (GAPS_SHARE * size.w) / (cols - 1)) : GAP;
  const openZoom = Math.min(1, size.h / height, (size.w - (cols - 1) * room) / (PAD_X * 2 + cols * w));
  const gap = Math.max(GAP, room / Math.max(openZoom, 0.05));
  const lineChars = Math.max(8, Math.min(SHORT_LINE, Math.floor((room - 12) / CHAR)));
  const boxesAt: Box[] = placed.map((p, index) => ({
    x: PAD_X + p.col * (w + gap),
    y: top + rowTop(p.row) + HEAD,
    w,
    h,
    sh: stackOf(index),
    row: p.row,
    col: p.col,
  }));
  const width = PAD_X * 2 + cols * w + (cols - 1) * gap;
  // Words and names keep one size on screen as the view zooms in (see the top): the words from
  // the zoom the view opened at, 12px. The names stop at their laid-out size, 15px; a flow that
  // opens zoomed out draws them up to HEAD_GROW larger, so they read about as the words do, and
  // still fit the room over the screen. Under the name, the gap to the screen keeps 8px on screen.
  const wordsUnit = Math.min(1 / cam.z, 1 / labelZoom);
  const headUnit = Math.min(1 / cam.z, Math.max(1, Math.min(HEAD_GROW, 0.8 / labelZoom)));
  const headDrop = 8 * (1 - Math.min(1, 1 / cam.z));

  /**
   * Glides to one screen, with its name row, as large as fits between the bars, real size at most;
   * on the screen it is at, back to the whole flow.
   */
  const focusScreen = (key: string, box: { x: number; y: number; w: number; h: number }) => {
    const stage = stageRef.current;
    if (!stage) return;
    if (focused === key) {
      setFocused(null);
      return flyTo(fitCam());
    }
    setFocused(key);
    const boxTop = box.y - HEAD;
    const boxHeight = box.h + HEAD;
    const fit = Math.min((stage.clientWidth - 2 * FOCUS_X) / box.w, (stage.clientHeight - 2 * FOCUS_Y) / boxHeight);
    const z = Math.max(MIN_ZOOM / scale, Math.min(1 / scale, fit));
    flyTo({ x: (stage.clientWidth - box.w * z) / 2 - box.x * z, y: (stage.clientHeight - boxHeight * z) / 2 - boxTop * z, z });
  };
  // The view opens on the whole flow, and fits it again when the layout changes as it settles,
  // until the person moves the view.
  useLayoutEffect(() => {
    if (touched.current && fitted.current) return;
    fitted.current = true;
    const fit = fitCam();
    setCam(fit);
    setLabelZoom(fit.z);
  }, [fitCam, width, height]);

  /**
   * One screen, or one of its states under it: its name row (the screen's path, or the state's
   * name) with Try and Ask, and the screen drawn live, inert, at the layout's scale.
   */
  const tile = (index: number, screen: Screen, state: string | undefined, x: number, y: number) => {
    const key = tileKey(index, state);
    const name = state ?? (screen.path || labels.firstScreen);
    const own = inLanguage(index, state);
    return (
      <div
        key={`${shownItem.id}\n${key}`}
        className="canvas-flow-screen"
        data-current={(!state && index === current) || undefined}
        data-state={state}
        data-row={placed[index]?.row}
        style={{ left: x, top: y - HEAD_ROW, inlineSize: w }}
        onPointerEnter={() => setTraced(index)}
        // Lets go only of its own screen: a press on the next one takes the focus from this one
        // after the pointer has already moved there.
        onPointerLeave={() => setTraced((was) => (was === index ? null : was))}
        // Only the keyboard's focus: a click leaves the focus on the screen, and the pointer moves on.
        onFocus={(event) => event.target.matches(":focus-visible") && setTraced(index)}
        onBlur={() => setTraced((was) => (was === index ? null : was))}
      >
        <div className="canvas-flow-head">
          {state && <StatesIcon />}
          <span className="canvas-flow-path" title={name}>
            {name}
          </span>
          <span className="canvas-item-actions">
            {/* Trying a screen is done on the canvas, where the item is live: this leaves the view. */}
            {!lang && (
              <button type="button" className="canvas-item-action" aria-label={labels.tryScreen(name)} data-tip={labels.tryScreenHint} onClick={() => onOpen(index, state)}>
                <Icon name="click" />
              </button>
            )}
            {onAsk && !lang && (
              <button type="button" className="canvas-item-action" aria-label={labels.askScreen(name)} data-tip={labels.askScreenHint} onClick={() => onAsk(index, state)}>
                <Icon name="message-circle" />
              </button>
            )}
          </span>
        </div>
        {/* The frame holds the screen, and beside it what must not be cut at its edge: the pins
            and their notes. The box inside it clips the screen. */}
        <span
          ref={
            state
              ? undefined
              : (element) => {
                  boxes.current[index] = element;
                }
          }
          className="canvas-flow-frame"
          data-index={index}
          data-state={state}
          style={{ inlineSize: w, blockSize: h }}
        >
          <span className="canvas-flow-box">
            {/* Inert: a screen here is a picture of the step, and a press on it brings it close. */}
            <span
              ref={(element) => {
                lives.current[key] = element;
                if (element) element.inert = !askingRef.current;
              }}
              className="canvas-flow-live"
              style={{ inlineSize: item.width, blockSize: item.height, transform: `scale(${scale})` }}
            >
              {!own ? (
                <span className="canvas-flow-missing">{labels.notInLanguage(langName(shownItem))}</span>
              ) : item.viewport ? (
                <iframe className="canvas-frame" {...frameSource(shownItem.id, "flow", screen.path || undefined, state)} title={name} width={item.width} height={item.height} onLoad={state ? undefined : measure} />
              ) : (
                <RouteContext.Provider value={screen.path || null}>
                  <Shown screen={own} state={state} />
                </RouteContext.Provider>
              )}
            </span>
            {/* Over the screen, not around it: a screen has buttons of its own, and a button may not hold one.
                Not while asking: then a click on the screen asks. */}
            {!asking && (
              <button
                type="button"
                className="canvas-flow-open"
                data-focused={focused === key || undefined}
                aria-label={focused === key ? labels.showWholeFlow : labels.zoomToScreen(name)}
                onClick={() => focusScreen(key, { x, y, w, h })}
              />
            )}
          </span>
          {!lang && pinsFor(index, scale, state)}
        </span>
      </div>
    );
  };

  return (
    <div className="canvas-flow" role="dialog" aria-modal="true" aria-label={labels.flowOf(item.name)}>
      {/* The same controls as the canvas, in the same places: where this is at the top left,
          the view at the bottom right. Only what is new here is new. */}
      <div className="canvas-toolbar" data-place="crumb" role="toolbar" aria-label={labels.flowOf(item.name)}>
        <button ref={closeRef} type="button" className="canvas-button canvas-icon-button" aria-label={labels.backToCanvas} data-tip={labels.backToCanvas} onClick={onClose}>
          <Icon name="arrow-left" />
        </button>
        <span className="canvas-separator" aria-hidden="true" />
        <span className="canvas-flow-title">{item.name}</span>
        <span className="canvas-flow-count">
          {[labels.screens(screens.length), stateCount(item) ? labels.states(stateCount(item)) : ""].filter(Boolean).join(" · ")}
        </span>
        {languages.length > 0 && (
          <span className="canvas-flow-states canvas-flow-lang">
            <select aria-label={labels.flowLanguage} value={lang} onChange={(event) => setLang(event.target.value)}>
              <option value="">{labels.originalLanguage}</option>
              {languages.map((language) => (
                <option key={language.id} value={language.id}>
                  {langName(language)}
                </option>
              ))}
            </select>
          </span>
        )}
        {/* A flow brings up remarks about the steps themselves (drop one, change the order), not
            about one element: so the view asks about a screen, or the whole flow, and no more.
            Notes about the whole flow hang under the button that makes them. */}
        {onAsk && !lang && (
          <span className="canvas-flow-ask-flow">
            <button type="button" className="canvas-item-action" aria-label={labels.askFlow(item.name)} data-tip={labels.askFlowHint} onClick={() => onAsk(null)}>
              <Icon name="message-circle" />
            </button>
            {pinsFor(null, scale)}
          </span>
        )}
      </div>
      {onAsk && !lang && (
        <div className="canvas-toolbar" data-place="tools" role="toolbar" aria-label={labels.toolsBar}>
          <button
            type="button"
            className="canvas-button canvas-icon-button"
            aria-pressed={!asking}
            aria-label={labels.interactTool}
            data-tip={labels.interactToolHint}
            onClick={() => setAsking(false)}
          >
            <Icon name="click" />
          </button>
          <button
            type="button"
            className="canvas-button canvas-icon-button"
            aria-pressed={asking}
            aria-label={labels.annotate}
            data-tip={labels.annotateHint}
            onClick={() => setAsking((was) => !was)}
          >
            <Icon name="message-circle" />
          </button>
        </div>
      )}
      <div ref={pickRef} className="canvas-pick" hidden aria-hidden="true" />
      {/* The view's zoom at the top right, where the canvas has it. */}
      <div className="canvas-toolbar" data-place="top" role="toolbar" aria-label={labels.viewBar}>
        <ZoomMenu
          level={`${Math.round(scale * cam.z * 100)}%`}
          levelClass="canvas-flow-zoom-level"
          onZoomIn={() => zoomAt(ZOOM_STEP)}
          onZoomOut={() => zoomAt(1 / ZOOM_STEP)}
          onFit={() => {
            setFocused(null);
            setCam(fitCam());
          }}
          onActual={() => zoomAt(1 / scale / camRef.current.z)}
        />
      </div>
      <div
        ref={stageRef}
        className="canvas-flow-stage"
        data-asking={asking || undefined}
        // With the Ask agent tool, the element or screen under the pointer is outlined, as on the canvas.
        onPointerMoveCapture={(event) => {
          const pick = pickRef.current;
          if (!pick) return;
          const hit = asking && !drag.current?.moved ? askTarget(event.target as Element) : null;
          pick.hidden = !hit;
          if (!hit) return;
          const box = hit.box.getBoundingClientRect();
          Object.assign(pick.style, { left: `${box.left}px`, top: `${box.top}px`, width: `${box.width}px`, height: `${box.height}px` });
        }}
        onPointerLeave={() => {
          if (pickRef.current) pickRef.current.hidden = true;
        }}
        // A press in a screen asks; the screen's own controls never take it, nor the focus.
        onPointerDownCapture={(event) => {
          if (asking && (event.target as Element).closest(".canvas-flow-live")) event.preventDefault();
        }}
        onPointerDown={(event) => {
          const target = event.target as Element;
          if (event.button !== 0 || target.closest(".canvas-pin, .canvas-annotation-card, select, button:not(.canvas-flow-open)")) return;
          const empty = target === event.currentTarget || target === rowRef.current || !!target.closest(".canvas-flow-arrows");
          drag.current = { x: event.clientX, y: event.clientY, moved: false, empty };
          dragged.current = false;
        }}
        onPointerMove={(event) => {
          const d = drag.current;
          if (!d) return;
          const dx = event.clientX - d.x;
          const dy = event.clientY - d.y;
          if (!d.moved && Math.hypot(dx, dy) < 4) return;
          if (!d.moved) event.currentTarget.setPointerCapture(event.pointerId);
          d.moved = true;
          dragged.current = true;
          touched.current = true;
          setFocused(null);
          d.x = event.clientX;
          d.y = event.clientY;
          setCam((c) => ({ ...c, x: c.x + dx, y: c.y + dy }));
        }}
        onPointerUp={() => {
          const d = drag.current;
          drag.current = null;
          if (!d || d.moved || !d.empty) return;
          if (noteOpen) onCloseNote();
        }}
        // The click that ends a drag opens nothing. With the Ask agent tool, a click on a screen asks.
        onClickCapture={(event) => {
          if (dragged.current) {
            dragged.current = false;
            event.preventDefault();
            event.stopPropagation();
            return;
          }
          if (!asking) return;
          const hit = askTarget(event.target as Element);
          if (!hit) return;
          event.preventDefault();
          event.stopPropagation();
          if (pickRef.current) pickRef.current.hidden = true;
          const state = hit.state;
          const hitLive = lives.current[tileKey(hit.index, state)]!;
          if (!hit.element || !onAskElement) return onAsk?.(hit.index, state);
          const live = hitLive.getBoundingClientRect();
          // The point in the item's own pixels: the screen is drawn at `scale`, through the camera.
          const unit = scale * camRef.current.z;
          onAskElement(hit.index, describeElement(hit.element, hitLive), (event.clientX - live.left) / unit, (event.clientY - live.top) / unit, state);
        }}
        onPointerCancel={() => {
          drag.current = null;
        }}
      >
        <div
          ref={rowRef}
          className="canvas-flow-row"
          style={
            {
              inlineSize: width,
              blockSize: height,
              transform: `translate(${cam.x}px, ${cam.y}px) scale(${cam.z})`,
              // Pins, lines, and borders keep one size on screen at any zoom, as pins do on the canvas.
              "--canvas-unzoom": 1 / cam.z,
              "--flow-label": wordsUnit,
              "--flow-head": headUnit,
              "--flow-head-drop": `${headDrop}px`,
            } as CSSProperties
          }
        >
          {screens.flatMap((screen, index) => {
            const box = boxesAt[index];
            if (!box) return [];
            const tiles = [undefined, ...screen.states.map(([name]) => name)].map((state, n) => tile(index, screen, state, box.x, box.y + n * (STACK + h)));
            if (!screen.states.length) return tiles;
            return [
              <div
                key={`${shownItem.id}\n${index}\npanel`}
                className="canvas-flow-stack"
                aria-hidden="true"
                style={{ left: box.x - PANEL, top: box.y - HEAD_ROW - PANEL, inlineSize: box.w + PANEL * 2, blockSize: box.sh + HEAD_ROW + PANEL * 2 }}
              />,
              ...tiles,
            ];
          })}
          <Arrows edges={edges} layout={boxesAt} places={placed} gap={gap} lineChars={lineChars} unzoom={1 / cam.z} label={wordsUnit} traced={traced} crossed={crossed} rowGaps={rowGaps} crossLane={crossLane} />
        </div>
      </div>
    </div>
  );
}

/** How a step is drawn: on to the next screen in its row, down into a branch, back up out of one, or a loop. */
function route(places: readonly Place[], step: { from: number; to: number }): "next" | "down" | "up" | "over" | "loop" {
  const a = places[step.from];
  const b = places[step.to];
  if (!a || !b) return "loop";
  if (a.row === b.row && b.col === a.col + 1) return "next";
  if (b.row > a.row) return "down";
  if (b.row < a.row) return "up";
  // With branches below, a step back along the main path goes over it, and leaves the space
  // between the rows to the branches.
  if (a.row === 0 && places.some((p) => p.row > 0)) return "over";
  return "loop";
}

/** The gap under a row: how many steps cross in it, the room under them for the straight steps' words, and its height. */
type RowGap = { count: number; words: number; height: number };
/** A step that goes to another row and another column: the gap and lane it crosses in, and where on each screen it meets it, from its middle. */
type Crossing = { gap: number; lane: number; upper: number; lower: number };

/**
 * A lane for each step that crosses to another row and another column, and a place of its own on
 * both screens' edges. Two outcomes of one control, and the ways back from them, cross in the same
 * gap: drawn through its middle they lay on each other, words and all.
 *
 * The lanes are given out so that lines cross only where their screens do. Of the steps between a
 * screen and one below it to the right, the one to the nearest column on the left has the lowest
 * lane; those to the left are the mirror of this, under them. In one column of a gap every line
 * up or down has its own place, on the side it goes to, clear of a straight arrow (or two, there
 * and back).
 */
export function crossings(places: readonly Place[], steps: readonly Edge[], w: number): Map<Edge, Crossing> {
  const between = steps.flatMap((step) => {
    const a = places[step.from];
    const b = places[step.to];
    if (!a || !b || a.row === b.row) return [];
    const [upper, lower] = a.row < b.row ? [a, b] : [b, a];
    return [{ step, upper, lower, gap: lower.row - 1, side: Math.sign(lower.col - upper.col) }];
  });
  const out = new Map<Edge, Crossing>();
  // From the lowest lane up.
  const crossing = between
    .filter((s) => s.side)
    .sort((x, y) => x.side - y.side || x.side * (x.lower.col - y.lower.col) || x.side * (x.upper.col - y.upper.col));
  const lanes: Record<number, number> = {};
  for (const { step, gap } of crossing) out.set(step, { gap, lane: (lanes[gap] = (lanes[gap] ?? 0) + 1), upper: 0, lower: 0 });
  for (const gap of Object.keys(lanes).map(Number)) {
    const here = crossing.filter((s) => s.gap === gap);
    for (const col of new Set(here.flatMap((s) => [s.upper.col, s.lower.col]))) {
      const straight = between.some((s) => !s.side && s.gap === gap && s.upper.col === col);
      for (const side of [1, -1]) {
        // From the middle of the column out: down from the upper screen, the lowest lane first,
        // then up from the lower one, the highest lane first.
        const ends = [
          ...here.filter((s) => s.upper.col === col && s.side === side).map((s) => ({ step: s.step, end: "upper" as const })),
          ...here.filter((s) => s.lower.col === col && s.side === -side).map((s) => ({ step: s.step, end: "lower" as const })).reverse(),
        ];
        const first = Math.min(straight ? 22 : 10, w / 2 - 6);
        const apart = ends.length > 1 ? Math.min(20, (w / 2 - 6 - first) / (ends.length - 1)) : 0;
        ends.forEach(({ step, end }, n) => (out.get(step)![end] = side * (first + n * apart)));
      }
    }
  }
  return out;
}

/**
 * A step to the next screen in a row is a short arrow between the two. A step into a branch
 * goes down from the screen it leaves, and one out of a branch goes back up, by way of a lane
 * of its own between the rows when it changes column too (`crossings`). Any other step
 * (back, or past a screen) loops under the layout, each in a lane of its own so the loops do
 * not cross; with more than one row, its lines run in the gaps between screens.
 */
function Arrows({
  edges,
  layout,
  places,
  gap,
  lineChars,
  unzoom,
  label: unit,
  traced,
  crossed,
  rowGaps,
  crossLane,
}: {
  edges: Edge[];
  layout: Box[];
  places: readonly Place[];
  /** Between two screens in a row. */
  gap: number;
  /** How many letters a line of words between two screens holds. */
  lineChars: number;
  /** Keeps a line and its head one size on screen. */
  unzoom: number;
  /** The size of a pixel of the words, which scale with the view. */
  label: number;
  /** The screen whose arrows stay while the others dim, if any. */
  traced: number | null;
  /** The steps that cross between two rows (`crossings`), the gaps they cross in, and how far apart their lanes are. */
  crossed: ReadonlyMap<Edge, Crossing>;
  rowGaps: readonly RowGap[];
  crossLane: number;
}) {
  if (layout.length < 2) return null;
  // Arrows that run below a screen leave from under its column, past its states.
  const bottom = Math.max(...layout.map((b) => b.y + b.sh)) + PANEL;
  const oneRow = layout.every((b) => b.row === 0);
  // Lanes go to the shorter loops first, so a loop sits inside the longer ones and none cross.
  const laneOf = new Map<Edge, number>();
  for (const kind of ["loop", "over"] as const) {
    edges
      .filter((e) => route(places, e) === kind)
      .sort((x, y) => Math.abs(layout[x.to]!.x - layout[x.from]!.x) - Math.abs(layout[y.to]!.x - layout[y.from]!.x))
      .forEach((e, n) => laneOf.set(e, n + 1));
  }
  const words = (text: string, x: number, y: number, anchor: "middle" | "start" | "end" = "middle", onLine = false) => (
    <text x={x} y={y} style={{ textAnchor: anchor }} className={onLine ? "canvas-flow-on-line" : undefined}>
      {text}
    </text>
  );
  const drawn = edges.flatMap((edge) => {
    const { from, to, label, when } = edge;
    const a = layout[from];
    const b = layout[to];
    if (!a || !b) return [];
    const key = `${from}-${to}`;
    const kind = route(places, edge);
    const step = label && labels.flowStep(label);
    // On one line. Each part is cut on its own, so a long control's words never push out the condition.
    const text = step && (when ? labels.flowStepWhen(clip(step, 28), clip(when, 28)) : clip(step, 40));
    const dim = (traced !== null && from !== traced && to !== traced) || undefined;
    const head = `url(#canvas-flow-head${dim ? "-dim" : ""})`;
    const draw = (line: ReactNode, said: ReactNode) => [{ key, dim, line, said }];
    if (kind === "next") {
      const y = a.y + a.h / 2;
      // Between two screens there is little room: a long label takes two lines, above the arrow, and its condition goes under it.
      const wrap = (line: string) => lines(line, lineChars, lineChars < 14 ? 3 : 2);
      const x = (a.x + a.w + b.x) / 2;
      return draw(
        <path d={`M${a.x + a.w + PANEL + 4} ${y}H${b.x - PANEL - 4}`} markerEnd={head} />,
        step && (
          <>
            {wrap(step).reverse().map((line, n) => <g key={n}>{words(line, x, y - (8 + n * 14) * unit)}</g>)}
            {when && wrap(when).map((line, n) => <g key={n}>{words(line, x, y + (18 + n * 14) * unit)}</g>)}
          </>
        ),
      );
    }
    if (kind === "down" || kind === "up") {
      // Down from the bottom of one screen to the top of the next one's name; up the other way.
      const down = kind === "down";
      const upper = down ? a : b;
      const lower = down ? b : a;
      const gapEnd = lower.y - HEAD - PANEL;
      const y1 = down ? a.y + a.sh + PANEL + 4 : gapEnd - 4;
      const y2 = down ? gapEnd - 6 : b.y + b.sh + PANEL + 6;
      const cross = crossed.get(edge);
      const rowGap = rowGaps[lower.row - 1];
      if (cross && rowGap) {
        const room = rowGap.height - 2 * PANEL - rowGap.words;
        const y = gapEnd - rowGap.words - (room - (rowGap.count - 1) * crossLane) / 2 - (cross.lane - 1) * crossLane;
        const xu = upper.x + upper.w / 2 + cross.upper;
        const xl = lower.x + lower.w / 2 + cross.lower;
        const [x1, x2] = down ? [xu, xl] : [xl, xu];
        const t = Math.sign(x2 - x1) * 8;
        const v = down ? 8 : -8;
        return draw(
          <path d={`M${x1} ${y1}V${y - v}Q${x1} ${y} ${x1 + t} ${y}H${x2 - t}Q${x2} ${y} ${x2} ${y + v}V${y2}`} markerEnd={head} />,
          text && words(text, (x1 + x2) / 2, y + 4 * unit, "middle", true),
        );
      }
      // Side by side when both go between the same two screens, so they do not lie on each other.
      const x = a.x + a.w / 2 + (down ? -10 : 10);
      const mid = rowGap?.words ? gapEnd - CROSS_PAD / 2 - rowGap.words / 2 : (y1 + y2) / 2;
      // The condition takes a line of its own: on one line the two ran past the screens.
      const both = [step, when].filter((line): line is string => !!line);
      return draw(
        <path d={`M${x} ${y1}V${y2}`} markerEnd={head} />,
        both.map((line, n) => <g key={n}>{words(clip(line, 40), x + (down ? -8 : 8) * unit, mid + (4 + (n - (both.length - 1) / 2) * 14) * unit, down ? "end" : "start")}</g>),
      );
    }
    if (kind === "over") {
      // Up from the top of the screen's name, along a lane over the row, and down onto the other.
      const rise = a.y - HEAD - PANEL - 10 - (laneOf.get(edge) ?? 1) * LANE;
      const right = b.x > a.x;
      const x1 = a.x + a.w / 2 + (right ? 12 : -12);
      const x2 = b.x + b.w / 2 + (right ? -12 : 12);
      const t = Math.sign(x2 - x1) * 8;
      return draw(
        <path
          d={`M${x1} ${a.y - HEAD - PANEL - 4}V${rise + 8}Q${x1} ${rise} ${x1 + t} ${rise}H${x2 - t}Q${x2} ${rise} ${x2} ${rise + 8}V${b.y - HEAD - PANEL - 6}`}
          markerEnd={head}
        />,
        text && words(text, (x1 + x2) / 2, rise + 4 * unit, "middle", true),
      );
    }
    const dip = bottom + 10 + (laneOf.get(edge) ?? 1) * LANE;
    const right = b.x > a.x;
    const x1 = a.x + a.w / 2 + (right ? 12 : -12);
    const x2 = b.x + b.w / 2 + (right ? -12 : 12);
    const turn = (from: number, to: number) => Math.sign(to - from) * 8;
    let d: string;
    if (oneRow) {
      d = `M${x1} ${a.y + a.sh + PANEL + 4}V${dip - 8}Q${x1} ${dip} ${x1 + turn(x1, x2)} ${dip}H${x2 - turn(x1, x2)}Q${x2} ${dip} ${x2} ${dip - 8}V${b.y + b.sh + PANEL + 6}`;
    } else {
      // Out from under the screen, along the gap beside it, so the line passes no screen below.
      const g1 = right ? a.x + a.w + gap / 2 : a.x - gap / 2;
      const g2 = right ? b.x - gap / 2 : b.x + b.w + gap / 2;
      const yA = a.y + a.sh + PANEL + 16;
      const yB = b.y + b.sh + PANEL + 16;
      d = `M${x1} ${a.y + a.sh + PANEL + 4}V${yA}H${g1}V${dip}H${g2}V${yB}H${x2}V${b.y + b.sh + PANEL + 6}`;
    }
    return draw(
      <path d={d} markerEnd={head} />,
      // On the line, with the canvas color behind the words, so the line does not cross them.
      text && words(text, (x1 + x2) / 2, dip + 4 * unit, "middle", true),
    );
  });
  return (
    <svg className="canvas-flow-arrows" aria-hidden="true">
      <defs>
        {/* Two heads: a head has the color of its own place in the page, not of the line it is on. */}
        {[undefined, true].map((dim) => (
          <marker key={String(dim)} id={dim ? "canvas-flow-head-dim" : "canvas-flow-head"} data-dim={dim} viewBox="0 0 10 10" refX="9" refY="5" markerUnits="userSpaceOnUse" markerWidth={7 * unzoom} markerHeight={7 * unzoom} orient="auto-start-reverse">
            <path d="M1 1l8 4l-8 4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          </marker>
        ))}
      </defs>
      {/* The lines first, then all the words: where a line must pass another's words, it goes behind them. */}
      {drawn.map(({ key, dim, line }) => (
        <g key={key} data-dim={dim}>
          {line}
        </g>
      ))}
      {drawn.map(({ key, dim, said }) => said && (
        <g key={key} data-dim={dim}>
          {said}
        </g>
      ))}
    </svg>
  );
}
