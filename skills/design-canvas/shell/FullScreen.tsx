// Full screen: one item at its real size over the canvas, with a bar to go back to the canvas,
// to go to any other item, and to share it.
//
// Before, the only way to see an item alone was Open in new tab: a page with nothing on it but
// the item. From there the person had no way back but the browser's tabs, and no way to the
// next version but going back to the canvas and opening that one too. This view stays in the
// canvas's tab, over the canvas, as the flow view does. Back (or Escape) shows the canvas as it
// was, moved only when the person went to an item that is out of view.
//
// The item's name opens a list of every item, grouped by the sections the person made, so they
// go straight to the one they want (ItemPicker). It replaced Previous and Next with "5 / 7": a
// number did not say which item came next, and the canvas's order was not one a person could
// guess. ← and → step through nothing: they belong to the prototype. Before the person presses
// into it, focus is on the bar, and a → meant for a carousel in the item swapped the whole item.
//
// One bar across the top, fixed, like a browser's or a prototype viewer's: where this is at its
// start, the view's actions at its end, where Share is on the canvas. Everything under it is the
// screen. Floating bars over the item read as tools on a board; the fixed bar keeps the chrome
// apart from the item, which never goes under it.
//
// The item is its own page in a frame (in=page), as in the trash and at frame.html: its links and
// router calls stay in it, and nothing done in it changes the canvas. It starts at the screen it
// shows on the canvas (Canvas.tsx `screenShown`). An item smaller than the screen sits in its
// middle at its real size, with a frame. One as wide as the screen or wider (a desktop page) fills
// its width edge to edge, scaled down to fit if needed and never up, with no frame, as the page
// would fill a browser window; it scrolls when it is taller.
//
// The item resizes from its sides and bottom corners, as on the canvas: it is the same item, so
// the new size shows there too and is saved to the registry the same way. Before, full screen was
// where a person looked at a page at its real size, yet the one place they could not try another
// width. The item sits in the middle of the screen, so a side grows both ways and the edge stays
// under the pointer. No top grips: the top edge is next to the bar. While a drag goes on, the
// scale and layout hold still, so a desktop page that fills the screen can be dragged narrower
// edge by edge; they are worked out again on release (a page now narrower than the screen gets
// its frame, and is centred).
// While focus is inside the item, keys are the item's own; Escape works again after a press
// outside it, as in the trash.
//
// Restart, at the bar's end, loads the item again at its first screen, as Restart on the canvas
// does. It is always there: an item nobody touched still has an opening to see again (motion as
// the page appears), which a Restart shown only after use never offered.
//
// The address names the item shown (#full=<id>), so a person can copy it and send a link that
// opens this item full screen, from the canvas page and from a shared file on a web address.
// Replaced, not added to the history: Back in the browser still leaves the page as before.
import { type PointerEvent as ReactPointerEvent, type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { frameSource, fromThisCanvas, readFrameMessage } from "./bridge";
import { OPEN_FULL } from "./channel.ts";
import { noticeOf } from "./FrameHost";
import { Icon, RestartIcon } from "./icons";
import { labels } from "./labels";
import type { ResizeEdge } from "./Item";
import type { CanvasItem } from "./types";

/** The address's part that names the item shown full screen. */
const ADDRESS_KEY = "full";

/** The item the address names to show full screen, if any. */
export function fullScreenInAddress(): string | undefined {
  const hash = window.location.hash.slice(1);
  if (!hash) return undefined;
  return new URLSearchParams(hash).get(ADDRESS_KEY) || undefined;
}

/**
 * The item to show full screen as the canvas opens: the one the address names, else, in a file
 * shared from full screen, the item it was shared with (Share.tsx), so the reader sees it as the
 * person who sent it did. The address wins, so a link to another item still opens that one.
 */
export function fullScreenAtStart(): string | undefined {
  const named = (window as unknown as Record<string, unknown>)[OPEN_FULL];
  return fullScreenInAddress() ?? (typeof named === "string" ? named : undefined);
}

/** Writes the item shown full screen into the address, or takes it out. Never adds a history entry. */
export function showFullScreenInAddress(id: string | undefined) {
  if (fullScreenInAddress() === id) return;
  const params = new URLSearchParams(window.location.hash.slice(1));
  if (id) params.set(ADDRESS_KEY, id);
  else params.delete(ADDRESS_KEY);
  const hash = params.toString();
  try {
    // An empty hash leaves no "#" behind.
    window.history.replaceState(window.history.state, "", `${window.location.pathname}${window.location.search}${hash ? `#${hash}` : ""}`);
  } catch {
    // A page with no address of its own (a file embedded in another page) cannot change it.
  }
}

/** Room around an item smaller than the screen. */
const SIDE = 24;
/** The grips full screen has: no top ones, which would be next to the bar. */
const GRIPS: ResizeEdge[] = ["e", "w", "s", "sw", "se"];

/** The items in one titled section, or (no title) those in none, in the order the list shows them. */
export type ItemGroup = { title?: string; items: CanvasItem[] };

/**
 * The item's name, which opens the list of every item on the canvas. The item shown is marked
 * and has focus as the list opens; ↑ and ↓ move through it, Escape or a press outside closes it.
 * A canvas of one item has nothing to go to, so the name is a plain title there.
 */
function ItemPicker({ item, groups, onPick }: { item: CanvasItem; groups: ItemGroup[]; onPick: (item: CanvasItem) => void }) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLSpanElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const current = listRef.current?.querySelector<HTMLElement>('[aria-current="true"]');
    current?.focus({ preventScroll: true });
    current?.scrollIntoView({ block: "nearest" });
    const away = (event: PointerEvent) => {
      if (event.target instanceof Node && !wrapRef.current?.contains(event.target)) setOpen(false);
    };
    window.addEventListener("pointerdown", away, true);
    return () => window.removeEventListener("pointerdown", away, true);
  }, [open]);
  const close = () => {
    setOpen(false);
    buttonRef.current?.focus({ preventScroll: true });
  };
  if (groups.reduce((n, group) => n + group.items.length, 0) < 2) return <span className="canvas-flow-title">{item.name}</span>;
  return (
    <span className="canvas-full-picker" ref={wrapRef}>
      <button
        ref={buttonRef}
        type="button"
        className="canvas-button canvas-full-name"
        aria-haspopup="true"
        aria-expanded={open}
        aria-label={labels.chooseItem(item.name)}
        data-tip={open ? undefined : labels.chooseItemHint}
        onClick={() => setOpen((was) => !was)}
      >
        <span className="canvas-flow-title">{item.name}</span>
        <Icon name="chevron-down" />
      </button>
      {open && (
        <div
          ref={listRef}
          className="canvas-full-list"
          role="group"
          aria-label={labels.allItems}
          onKeyDown={(event) => {
            // The list's own keys: not the view's Escape, which closes full screen.
            if (event.key === "Escape") {
              event.preventDefault();
              event.stopPropagation();
              close();
            } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
              event.preventDefault();
              const entries = [...(listRef.current?.querySelectorAll<HTMLElement>("button") ?? [])];
              const at = entries.indexOf(document.activeElement as HTMLElement);
              entries[(at + (event.key === "ArrowDown" ? 1 : -1) + entries.length) % entries.length]?.focus();
            }
          }}
        >
          {groups.map((group, index) => (
            <div key={group.title ?? `none-${index}`} className="canvas-full-group" role="group" aria-label={group.title}>
              {group.title && (
                <div className="canvas-full-group-title" aria-hidden="true">
                  {group.title}
                </div>
              )}
              {group.items.map((entry) => (
                <button
                  key={entry.id}
                  type="button"
                  className="canvas-item-menu-entry"
                  aria-current={entry.id === item.id || undefined}
                  onClick={() => {
                    close();
                    if (entry.id !== item.id) onPick(entry);
                  }}
                >
                  <span className="canvas-full-check">{entry.id === item.id && <Icon name="check" />}</span>
                  <span className="canvas-full-entry">{entry.name}</span>
                </button>
              ))}
            </div>
          ))}
        </div>
      )}
    </span>
  );
}

export function FullScreen({
  item,
  groups,
  screen,
  state,
  onStep,
  onClose,
  onNotice,
  share,
  resize,
}: {
  item: CanvasItem;
  /** Every item on the canvas, grouped by section, in the order the list shows them. */
  groups: ItemGroup[];
  /** The screen the item starts at: the one it shows on the canvas. */
  screen?: string;
  /** The state of that screen it starts in, when the flow view's Try chose one (types.ts `states`). */
  state?: string;
  onStep: (item: CanvasItem) => void;
  onClose: () => void;
  /** What the item could not show (a link to a path it does not have), in the canvas's notice. */
  onNotice: (text: string) => void;
  /** The Share button, where the canvas has it; absent in a shared file. */
  share?: ReactNode;
  /** Sets the item's size as it is dragged, and saves it on release (Canvas.tsx); absent in a shared file. */
  resize?: { size: (item: CanvasItem, w: number, h: number, e: PointerEvent, edge: ResizeEdge) => void; done: () => void };
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const backRef = useRef<HTMLButtonElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const frameRef = useRef<HTMLIFrameElement>(null);
  // Escape works from the start, without a press into the view first.
  useEffect(() => backRef.current?.focus({ preventScroll: true }), []);
  // The canvas under it takes no focus: Tab never lands on a control out of sight, where Escape
  // would go to the canvas. Its notices and the share panel open over this view, so they stay.
  useEffect(() => {
    const covered = [...(rootRef.current?.parentElement?.children ?? [])].filter(
      (element) => element !== rootRef.current && !element.matches(".canvas-messages, .canvas-share-popover, .canvas-live") && !element.hasAttribute("inert"),
    );
    for (const element of covered) element.setAttribute("inert", "");
    return () => {
      for (const element of covered) element.removeAttribute("inert");
    };
  }, []);

  // The screen's width, for whether the item fills it and at what scale.
  const [screenWidth, setScreenWidth] = useState(0);
  useLayoutEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const measure = () => setScreenWidth(stage.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(stage);
    return () => observer.disconnect();
  }, []);
  // Restart: a new frame at the item's first screen.
  const [restarted, setRestarted] = useState(0);
  const atStart = restarted > 0 || (!screen && !state);
  const restart = () => setRestarted((n) => n + 1);
  // While a resize goes on, the layout it started with: see the top of this file.
  const [held, setHeld] = useState<{ fills: boolean; scale: number } | null>(null);
  const fills = held ? held.fills : screenWidth > 0 && item.width + SIDE * 2 > screenWidth;
  const scale = held ? held.scale : fills ? Math.min(1, screenWidth / item.width) : 1;
  const startResize = (event: ReactPointerEvent<HTMLElement>, edge: ResizeEdge) => {
    if (!resize || event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    const grip = event.currentTarget;
    const pointerId = event.pointerId;
    grip.setPointerCapture(pointerId);
    const start = { x: event.clientX, y: event.clientY };
    const w0 = item.width;
    const h0 = item.height;
    const least = item.viewport ? { w: 200, h: 120 } : { w: 80, h: 40 };
    // Centred across, so a side moves half as far as the width changes. Down, it is centred only
    // while it is shorter than the screen; taller, its top stays put.
    const stage = stageRef.current;
    const across = 2;
    const down = !fills && stage && h0 * scale + SIDE * 2 <= stage.clientHeight ? 2 : 1;
    setHeld({ fills, scale });
    const east = edge.includes("e");
    const west = edge.includes("w");
    const south = edge.includes("s");
    const move = (e: PointerEvent) => {
      if (e.pointerId !== pointerId) return;
      const dx = ((e.clientX - start.x) / scale) * across;
      const dy = ((e.clientY - start.y) / scale) * down;
      const w = Math.round(Math.max(least.w, east ? w0 + dx : west ? w0 - dx : w0));
      const h = Math.round(Math.max(least.h, south ? h0 + dy : h0));
      resize.size(item, w, h, e, edge);
    };
    const end = (e: PointerEvent) => {
      if (e.pointerId !== pointerId) return;
      grip.removeEventListener("pointermove", move);
      grip.removeEventListener("pointerup", end);
      grip.removeEventListener("pointercancel", end);
      setHeld(null);
      resize.done();
    };
    grip.addEventListener("pointermove", move);
    grip.addEventListener("pointerup", end);
    grip.addEventListener("pointercancel", end);
  };

  // The frame hands this view what it did not show; the canvas says it, as for an item on the board.
  const itemRef = useRef(item);
  itemRef.current = item;
  const noticeRef = useRef(onNotice);
  noticeRef.current = onNotice;
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (!fromThisCanvas(event) || !event.source || event.source !== frameRef.current?.contentWindow) return;
      const message = readFrameMessage(event.data);
      const text = message && noticeOf(itemRef.current, message);
      if (text) noticeRef.current(text);
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, []);

  const name = labels.fullScreenOf(item.name);
  return (
    <div
      ref={rootRef}
      className="canvas-full"
      role="dialog"
      aria-modal="true"
      aria-label={name}
      // A press on the empty space around the item takes focus back from it, so Escape works again.
      tabIndex={-1}
      onKeyDown={(event) => {
        if (event.target instanceof Element && event.target.closest("input, select, textarea, [contenteditable]")) return;
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          onClose();
        }
      }}
    >
      <div className="canvas-toolbar canvas-full-bar" data-place="full" role="toolbar" aria-label={name}>
        <div className="canvas-full-start">
          <button ref={backRef} type="button" className="canvas-button canvas-icon-button" aria-label={labels.backToCanvas} data-tip={labels.backToCanvas} onClick={onClose}>
            <Icon name="arrow-left" />
          </button>
          <span className="canvas-separator" aria-hidden="true" />
          <ItemPicker item={item} groups={groups} onPick={onStep} />
        </div>
        {/* No Open in new tab: a tab of its own was what left the person with no way back. The
            item's own page (frame.html?item=<id>) stays, for the agent's screenshots and captures. */}
        <div className="canvas-full-end">
          <button type="button" className="canvas-button canvas-icon-button" aria-label={labels.restart(item.name)} data-tip={labels.restartHint} onClick={restart}>
            <RestartIcon />
          </button>
          {share}
        </div>
      </div>
      <div ref={stageRef} className="canvas-full-stage" data-fills={fills || undefined} data-resizing={held ? "" : undefined} style={{ padding: fills ? 0 : SIDE }}>
        <div className="canvas-full-frame">
          <div className="canvas-full-box" style={{ inlineSize: item.width * scale, blockSize: item.height * scale }}>
            {/* A new frame for each item and screen: the last one never shows under the next one's name. */}
            <iframe
              key={`${item.id}\n${screen ?? ""}\n${state ?? ""}\n${restarted}`}
              ref={frameRef}
              className="canvas-frame"
              {...(atStart ? frameSource(item.id, "page") : frameSource(item.id, "page", screen, state))}
              title={item.name}
              width={item.width}
              height={item.height}
              style={scale < 1 ? { transform: `scale(${scale})` } : undefined}
            />
          </div>
          {resize &&
            GRIPS.map((edge) => (
              // The canvas's own grab zones (canvas.css .canvas-item-edge), only the cursor changing.
              <span key={edge} className="canvas-item-edge" data-edge={edge} aria-hidden="true" onPointerDown={(event) => startResize(event, edge)} />
            ))}
        </div>
      </div>
    </div>
  );
}
