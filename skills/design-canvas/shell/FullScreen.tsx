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
// guess. ← and → still step down the same list, now that the list shows its order.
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
// While focus is inside the item, keys are the item's own; Escape, ←, and → work again after a
// press outside it, as in the trash.
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { frameSource, fromThisCanvas, readFrameMessage } from "./bridge";
import { noticeOf } from "./FrameHost";
import { Icon } from "./icons";
import { labels } from "./labels";
import type { CanvasItem } from "./types";

/** Room around an item smaller than the screen. */
const SIDE = 24;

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
            // The list's own keys: not the view's Escape (close full screen) or ← and → (step).
            if (event.key === "Escape") {
              event.preventDefault();
              event.stopPropagation();
              close();
            } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
              event.preventDefault();
              const entries = [...(listRef.current?.querySelectorAll<HTMLElement>("button") ?? [])];
              const at = entries.indexOf(document.activeElement as HTMLElement);
              entries[(at + (event.key === "ArrowDown" ? 1 : -1) + entries.length) % entries.length]?.focus();
            } else if (event.key === "ArrowLeft" || event.key === "ArrowRight") event.stopPropagation();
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
  onStep,
  onClose,
  onNotice,
  share,
}: {
  item: CanvasItem;
  /** Every item on the canvas, grouped by section, in the order the list shows and ← and → follow. */
  groups: ItemGroup[];
  /** The screen the item starts at: the one it shows on the canvas. */
  screen?: string;
  onStep: (item: CanvasItem) => void;
  onClose: () => void;
  /** What the item could not show (a link to a path it does not have), in the canvas's notice. */
  onNotice: (text: string) => void;
  /** The Share button, where the canvas has it; absent in a shared file. */
  share?: ReactNode;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const backRef = useRef<HTMLButtonElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const frameRef = useRef<HTMLIFrameElement>(null);
  const order = groups.flatMap((group) => group.items);
  const index = order.findIndex((entry) => entry.id === item.id);
  const step = (by: number) => {
    const next = order[index + by];
    if (next) onStep(next);
  };

  // Keys work from the start, without a press into the view first.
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
  const fills = screenWidth > 0 && item.width + SIDE * 2 > screenWidth;
  const scale = fills ? Math.min(1, screenWidth / item.width) : 1;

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
      // A press on the empty space around the item takes focus back from it, so the keys work again.
      tabIndex={-1}
      onKeyDown={(event) => {
        if (event.target instanceof Element && event.target.closest("input, select, textarea, [contenteditable]")) return;
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          onClose();
          return;
        }
        if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
          event.preventDefault();
          step(event.key === "ArrowLeft" ? -1 : 1);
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
        {share && <div className="canvas-full-end">{share}</div>}
      </div>
      <div ref={stageRef} className="canvas-full-stage" data-fills={fills || undefined} style={{ padding: fills ? 0 : SIDE }}>
        <div className="canvas-full-box" style={{ inlineSize: item.width * scale, blockSize: item.height * scale }}>
          {/* A new frame for each item and screen: the last one never shows under the next one's name. */}
          <iframe
            key={`${item.id}\n${screen ?? ""}`}
            ref={frameRef}
            className="canvas-frame"
            {...frameSource(item.id, "page", screen)}
            title={item.name}
            width={item.width}
            height={item.height}
            style={scale < 1 ? { transform: `scale(${scale})` } : undefined}
          />
        </div>
      </div>
    </div>
  );
}
