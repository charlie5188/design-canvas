import { useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  BACK_EVENT,
  type FrameMessage,
  frameParams,
  frameSource,
  fromThisCanvas,
  NAVIGATE_EVENT,
  postToCanvas,
  readCanvasMessage,
  readFrameMessage,
} from "./bridge";
import { LocationContext, linkName, locationIn, locationOf, opensNewTab, pathOf, pathPart, RouteContext, ScreenRouter, screenAt } from "./routes";
import {
  clearPending,
  describeArea,
  describeElement,
  editText,
  isEditable,
  mainAxis,
  nestedCanScroll,
  pendingOf,
  pickElement,
  previewLink,
  showPending,
  type TextEdit,
  textTarget,
  wheelGesture,
  wheelPixels,
} from "./dom";
import { type DesignSystem, FRAME_INSPECT, reader } from "./inspect-read";
import { labels } from "./labels";
import { loadTheme } from "./layout";
import type { ThemeStore } from "./theme";
import type { CanvasItem } from "./types";
import "./canvas.css";

/** Z by key position or by letter: Alt changes the letter on a Mac (Ω), and other layouts move the key. */
const zoomKey = (event: KeyboardEvent) => event.code === "KeyZ" || event.key === "z" || event.key === "Z";

/** As long as the canvas shows a notice (Canvas.tsx `TOAST_MS`). */
const NOTICE_MS = 2500;

/**
 * What an item's own page says about a link the item did not show, or a form it did not
 * send, in the canvas's words (Canvas.tsx `followLink`). Null for a link that says nothing.
 * Full screen (FullScreen.tsx) says the same.
 */
export function noticeOf(item: CanvasItem, message: FrameMessage): string | null {
  if (message.type === "form") return labels.formBlocked;
  if (message.type !== "link") return null;
  const named = linkName(message.href);
  if (named === null) return null;
  // No other item is here to show a new tab.
  if (message.blank) return labels.newTabBlocked(named);
  return pathOf(message.href) && (item.path || item.screens) ? labels.screenMissing(named) : labels.linkBlocked(named);
}

/**
 * One canvas item alone, at its real size. The canvas loads it in an iframe
 * for `viewport` items; opened directly (frame.html?item=<id>) it is a clean
 * page for screenshots, Figma capture, or sharing. Its links work there as on
 * the canvas (routes.ts).
 */
export function FrameHost({
  items,
  storageKey,
  theme,
  designSystem,
}: {
  items: CanvasItem[];
  /** The project's design system (design-system.ts), so the canvas's Inspect tool finds its components in this frame. */
  designSystem?: DesignSystem;
  /** The canvas storage key, so a frame opens in the canvas's saved theme. */
  storageKey?: string;
  theme?: ThemeStore;
}) {
  const params = frameParams();
  const id = params.get("item") ?? "";
  const context = params.get("in");
  const item = items.find((entry) => entry.id === id);
  // Only a frame inside the canvas hands its gestures to the parent page.
  const inCanvas = context === "canvas" && window.parent !== window;
  // Opened alone in a tab, this is the item's own page. It shows a `viewport` item in a frame
  // of the item's size (in=page), and any other item right here.
  const alone = !context;
  const framed = alone && !!item?.viewport;
  // Wherever a person uses the item, its links stay in it, as a click in the product stays in
  // its tab: on the canvas, and on the item's own page. Before, only the canvas frame did this,
  // and a link on the item's own page loaded that path, which the dev server answers with the
  // whole canvas. The flow view's screens take no clicks.
  const follows = inCanvas || (context === "page" && window.parent !== window) || (alone && !!item && !item.viewport);
  const rootRef = useRef<HTMLDivElement>(null);
  // The screens this frame went through, newest last; empty at the item's first screen (routes.ts).
  // The flow view opens a frame at one of its screens.
  const [stack, setStack] = useState<string[]>(() => {
    const start = params.get("screen");
    return start && item && screenAt(item, start) && screenAt(item, start) !== item.component ? [start] : [];
  });
  const itemRef = useRef(item);
  itemRef.current = item;
  // Where the item starts: `start` when the agent set one (types.ts), except in the flow view,
  // which shows each screen at its own place in the flow.
  const startOf = (of: CanvasItem | undefined) => (context === "flow" ? undefined : of?.start);
  const stackRef = useRef(stack);
  stackRef.current = stack;
  const pickRef = useRef<HTMLDivElement>(null);
  const drawRef = useRef<HTMLDivElement>(null);
  // Annotate mode, which the canvas turns on and off: a click then places an annotation.
  const annotatingRef = useRef(false);
  // The Inspect tool, which the canvas turns on and off: the canvas page then handles presses here.
  const inspectingRef = useRef(false);
  // The component on show, where the search for a placed component stops (inspect-read.ts).
  const shownRef = useRef<unknown>(null);
  // The canvas reads this frame's elements with this frame's own reader, React, and components
  // (inspect-read.ts frameScope): the canvas page's copies match nothing here.
  useEffect(() => {
    if (!inCanvas) return;
    const own = window as unknown as Record<string, unknown>;
    own[FRAME_INSPECT] = {
      read: reader,
      system: designSystem,
      get stop() {
        return shownRef.current;
      },
    };
    return () => {
      delete own[FRAME_INSPECT];
    };
  }, [inCanvas, designSystem]);

  // The item's own page says what the item could not show, as the canvas does. No canvas is
  // there to say it, and before, nothing did.
  const [notice, setNotice] = useState("");
  const noticeTimer = useRef(0);
  const liveRef = useRef<HTMLDivElement>(null);
  const pageFrameRef = useRef<HTMLIFrameElement>(null);
  const say = useCallback((message: FrameMessage) => {
    const text = itemRef.current && noticeOf(itemRef.current, message);
    if (!text) return;
    window.clearTimeout(noticeTimer.current);
    setNotice(text);
    noticeTimer.current = window.setTimeout(() => setNotice(""), NOTICE_MS);
    // Emptied first, so the same notice twice is read out twice.
    const live = liveRef.current;
    if (!live) return;
    live.textContent = "";
    requestAnimationFrame(() => {
      live.textContent = text;
    });
  }, []);
  useEffect(() => () => window.clearTimeout(noticeTimer.current), []);
  // A `viewport` item's frame on its own page hands this page what it did not show.
  useEffect(() => {
    if (!framed) return;
    const onMessage = (event: MessageEvent) => {
      if (!fromThisCanvas(event) || !event.source || event.source !== pageFrameRef.current?.contentWindow) return;
      const message = readFrameMessage(event.data);
      if (message) say(message);
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [framed, say]);

  // Open in the canvas's saved theme, before the first paint.
  useLayoutEffect(() => {
    if (!theme || !storageKey) return;
    const saved = loadTheme(storageKey, new Set(theme.options.map((option) => option.id)));
    if (saved) theme.set(saved);
  }, [storageKey, theme]);

  // Theme changes on the canvas follow into its frames.
  useEffect(() => {
    if (!inCanvas || !theme) return;
    const onMessage = (event: MessageEvent) => {
      if (!fromThisCanvas(event) || event.source !== window.parent) return;
      const message = readCanvasMessage(event.data);
      if (message?.type === "theme") theme.set(message.id);
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [inCanvas, theme]);

  // Navigation never leaves the item, as a click in the product stays in its tab. A path that is
  // one of this item's own screens is shown here, in place. Anything else is handed on to be
  // reported: to the canvas, to the item's own page around this frame, or, for an item shown
  // right in its own page, to that page's notice. A link that opens a new tab in the product is
  // never shown here: the canvas takes the view to another item that shows it (routes.ts).
  // Registered before the gesture handlers below: a link's click is seen first.
  useEffect(() => {
    if (!follows) return;
    const report = alone ? say : postToCanvas;
    // A screen is kept with its query (`/contracts?status=signed`), for useSearchParams; a query
    // alone (`?status=signed`) stays on the screen shown.
    const inside = (href: string) => {
      const current = itemRef.current;
      const location = locationOf(href, stackRef.current[stackRef.current.length - 1] ?? startOf(current) ?? current?.path ?? "/");
      const path = location && pathPart(location);
      if (!location || !path || !current || !screenAt(current, path)) return false;
      setStack((was) => (was[was.length - 1] === location ? was : [...was, location]));
      return true;
    };
    const onLinkClick = (event: MouseEvent) => {
      // A click in annotate mode places an annotation, and one with Inspect selects; their handlers cancel it.
      if (annotatingRef.current || inspectingRef.current) return;
      const anchor = previewLink(event);
      if (!anchor) return;
      event.preventDefault();
      const href = anchor.getAttribute("href") ?? "";
      if (opensNewTab(anchor)) report({ type: "link", href, blank: true });
      else if (!inside(href)) report({ type: "link", href });
    };
    const onBack = () => setStack((was) => was.slice(0, -1));
    const onSubmit = (event: SubmitEvent) => {
      if (event.defaultPrevented) return;
      event.preventDefault();
      report({ type: "form" });
    };
    const onNavigate = (event: Event) => {
      const href = (event as CustomEvent<unknown>).detail;
      if (typeof href === "string" && !inside(href)) report({ type: "link", href });
    };
    // A link in another item on the canvas names one of this frame's screens.
    const onCanvasMessage = (event: MessageEvent) => {
      if (!inCanvas || !fromThisCanvas(event) || event.source !== window.parent) return;
      const message = readCanvasMessage(event.data);
      if (message?.type === "screen") inside(message.path);
    };

    window.addEventListener(NAVIGATE_EVENT, onNavigate);
    window.addEventListener(BACK_EVENT, onBack);
    window.addEventListener("click", onLinkClick, { capture: true });
    window.addEventListener("submit", onSubmit);
    window.addEventListener("message", onCanvasMessage);
    return () => {
      window.removeEventListener(NAVIGATE_EVENT, onNavigate);
      window.removeEventListener(BACK_EVENT, onBack);
      window.removeEventListener("click", onLinkClick, { capture: true });
      window.removeEventListener("submit", onSubmit);
      window.removeEventListener("message", onCanvasMessage);
    };
  }, [alone, follows, inCanvas, say]);

  useEffect(() => {
    const root = rootRef.current;
    if (!inCanvas || !root) return;

    // Gestures the canvas owns are handed to the parent page. A wheel gesture stays with the
    // scroll area or the canvas it started on, as on the canvas page (see wheelGesture).
    const wheel = wheelGesture();
    const onWheel = (event: WheelEvent) => {
      const { dx, dy } = wheelPixels(event, window.innerHeight);
      const zoom = event.ctrlKey || event.metaKey;
      if (!zoom) {
        const main = mainAxis(dx, dy);
        if (wheel.take(() => nestedCanScroll(event.target, root, main.dx, main.dy)) === "scroll") {
          if (!nestedCanScroll(event.target, root, dx, dy)) event.preventDefault();
          return;
        }
      }
      event.preventDefault();
      postToCanvas({ type: "wheel", dx, dy, x: event.clientX, y: event.clientY, zoom });
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Alt") document.documentElement.setAttribute("data-canvas-alt", "");
      if (event.key === "Alt" && pointer.x >= 0) showPick(document.elementFromPoint(pointer.x, pointer.y));
      // Keys inside a frame never reach the canvas page, so Escape is handed over.
      if (event.key === "Escape" && annotatingRef.current) postToCanvas({ type: "escape" });
      const active = document.activeElement;
      const typing = !!active && active !== document.body && isEditable(active);
      // Z held is the canvas's zoom, as in Figma, unless a field here takes the letter.
      if (zoomKey(event) && !event.metaKey && !event.ctrlKey && !typing && !event.repeat) {
        postToCanvas({ type: "zoom-key", down: true, out: event.altKey });
      }
      if (event.code !== "Space" || event.repeat || typing) return;
      event.preventDefault();
      postToCanvas({ type: "space", down: true });
    };
    const onKeyUp = (event: KeyboardEvent) => {
      if (event.code === "Space") postToCanvas({ type: "space", down: false });
      if (zoomKey(event)) postToCanvas({ type: "zoom-key", down: false, out: false });
      if (event.key === "Alt") document.documentElement.removeAttribute("data-canvas-alt");
      if (event.key === "Alt" && !annotatingRef.current) hidePick();
    };
    const onBlur = () => {
      postToCanvas({ type: "space", down: false });
      postToCanvas({ type: "zoom-key", down: false, out: false });
      hidePick();
      cancelDraw();
      document.documentElement.removeAttribute("data-canvas-alt");
    };

    // Element references and annotations, same as on the canvas page. The canvas
    // tells each frame when annotate mode turns on or off (annotatingRef).
    // The item is the frame's whole body: the root, and what its components portal there, such
    // as a dialog or a menu (dom.ts frameLayers). Limited to the root, a search dialog, which is
    // all an item may show, could not be asked about at all. The body, the mount, and the root
    // themselves are no element of the item: a press on the root's empty space names nothing.
    const scope = document.body;
    const pickIn = (target: Element) => {
      const element = pickElement(target, scope);
      return element && !element.contains(root) ? element : null;
    };
    const pointer = { x: -1, y: -1 };
    const hidePick = () => {
      if (pickRef.current) pickRef.current.hidden = true;
    };
    const showPick = (target: EventTarget | null) => {
      const box = pickRef.current;
      const element = target instanceof Element ? pickIn(target) : null;
      if (!box || !element) return hidePick();
      const rect = element.getBoundingClientRect();
      Object.assign(box.style, {
        left: `${rect.left}px`,
        top: `${rect.top}px`,
        width: `${rect.width}px`,
        height: `${rect.height}px`,
      });
      box.hidden = false;
    };
    // A drag in annotate mode marks an area, as on the canvas page. Frame pixels are item pixels.
    let drawing: { pointerId: number; x: number; y: number; moved: boolean } | null = null;
    // Set for the click that ends a drag, so it does not also annotate one element.
    let clickAfterDraw = false;
    // A double-click on a text edits its words in place, as on the canvas page;
    // the canvas makes the annotation.
    let textEdit: TextEdit | null = null;
    const inTextEdit = (target: EventTarget | null) => !!textEdit && target instanceof Node && textEdit.element.contains(target);
    const areaOf = (current: NonNullable<typeof drawing>, clientX: number, clientY: number) => {
      const rect = root.getBoundingClientRect();
      const clampX = (x: number) => Math.min(rect.right, Math.max(rect.left, x));
      const clampY = (y: number) => Math.min(rect.bottom, Math.max(rect.top, y));
      const [x1, x2] = [clampX(current.x), clampX(clientX)].sort((a, b) => a - b);
      const [y1, y2] = [clampY(current.y), clampY(clientY)].sort((a, b) => a - b);
      return { left: x1!, top: y1!, right: x2!, bottom: y2! };
    };
    const cancelDraw = () => {
      drawing = null;
      if (drawRef.current) drawRef.current.hidden = true;
    };
    const onDrawEnd = (event: PointerEvent) => {
      if (!drawing || event.pointerId !== drawing.pointerId) return;
      const current = drawing;
      cancelDraw();
      if (!current.moved || event.type === "pointercancel") return;
      clickAfterDraw = true;
      window.setTimeout(() => {
        clickAfterDraw = false;
      }, 0);
      const area = areaOf(current, event.clientX, event.clientY);
      const rect = root.getBoundingClientRect();
      const x = Math.round(area.left - rect.left);
      const y = Math.round(area.top - rect.top);
      const w = Math.round(area.right - area.left);
      const h = Math.round(area.bottom - area.top);
      if (w < 4 || h < 4) return;
      const { names, more } = describeArea(scope, area);
      postToCanvas({ type: "annotate-area", label: labels.areaRef(w, h, x, y, names, more), x, y, w, h });
    };
    const onPickMove = (event: PointerEvent) => {
      pointer.x = event.clientX;
      pointer.y = event.clientY;
      document.documentElement.toggleAttribute("data-canvas-alt", event.altKey);
      if (inTextEdit(event.target)) return hidePick();
      if (drawing && event.pointerId === drawing.pointerId) {
        if (!drawing.moved && Math.hypot(event.clientX - drawing.x, event.clientY - drawing.y) <= 3) return;
        if (!drawing.moved) {
          drawing.moved = true;
          hidePick();
          // Keeps the drag when it leaves the frame. Only now: a captured plain
          // click would land on the root, not the element.
          try {
            root.setPointerCapture(event.pointerId);
          } catch {
            // The pointer may already be gone.
          }
        }
        const area = areaOf(drawing, event.clientX, event.clientY);
        const box = drawRef.current;
        if (box) {
          Object.assign(box.style, {
            left: `${area.left}px`,
            top: `${area.top}px`,
            width: `${area.right - area.left}px`,
            height: `${area.bottom - area.top}px`,
          });
          box.hidden = false;
        }
        return;
      }
      if (event.altKey || annotatingRef.current) showPick(event.target);
      else hidePick();
    };
    const blockPick = (event: MouseEvent) => {
      // Presses in the text being edited place the caret or select; any other press ends the edit.
      if (inTextEdit(event.target)) {
        event.stopPropagation();
        return;
      }
      textEdit?.finish(true);
      if ((!event.altKey && !annotatingRef.current) || !(event.target instanceof Element) || !scope.contains(event.target)) return;
      event.preventDefault();
      event.stopPropagation();
      if (annotatingRef.current && !event.altKey && event.button === 0 && event.type === "pointerdown") {
        const pointerEvent = event as PointerEvent;
        if (pointerEvent.pointerType !== "touch")
          drawing = { pointerId: pointerEvent.pointerId, x: event.clientX, y: event.clientY, moved: false };
      }
    };
    const onPickClick = (event: MouseEvent) => {
      // Inside the text being edited a click follows no link and presses no button;
      // a double-click's second click leaves the double-click to edit the text.
      if (inTextEdit(event.target) || (annotatingRef.current && !event.altKey && event.detail > 1)) {
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      if (clickAfterDraw) {
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      if ((!event.altKey && !annotatingRef.current) || !(event.target instanceof Element)) return;
      const element = pickIn(event.target);
      if (!element) return;
      event.preventDefault();
      event.stopPropagation();
      const label = describeElement(element, scope);
      if (event.altKey) postToCanvas({ type: "pick", label });
      else postToCanvas({ type: "annotate", label, x: event.clientX, y: event.clientY });
    };
    const onPickDoubleClick = (event: MouseEvent) => {
      // Inside the text being edited, a double-click selects a word and stays there.
      if (inTextEdit(event.target)) {
        event.stopPropagation();
        return;
      }
      if (!annotatingRef.current || event.altKey || !(event.target instanceof Element) || !scope.contains(event.target)) return;
      event.preventDefault();
      event.stopPropagation();
      const element = textTarget(event.target, scope);
      const named = pickIn(event.target);
      if (!element || !named) return;
      hidePick();
      // Named before the edit, by the words as they were. Frame pixels are item pixels.
      const label = describeElement(named, scope);
      const { clientX: x, clientY: y } = event;
      postToCanvas({ type: "text-edit", on: true });
      // The canvas page has the keyboard (the first click's note took it), and a
      // press here never moves it: the edit needs it in this frame.
      window.focus();
      // New words already on show: the edit starts from them, and changes their annotation.
      const pending = pendingOf(element);
      if (pending) clearPending(pending.id);
      // Made here, since these words show before the canvas has the annotation.
      const id = pending?.id ?? `f${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
      textEdit = editText(
        element,
        (before, after) => {
          textEdit = null;
          if (after === null || (after === before && !pending)) {
            // Cancelled, or nothing changed: the text shows what it showed before.
            if (pending) showPending(pending.id, element, pending.words);
            postToCanvas({ type: "text-edit", on: false });
            return;
          }
          if (after !== before) showPending(id, element, after);
          postToCanvas({ type: "annotate-text", id, label, x, y, before, after, ...(pending ? { was: pending.words } : {}) });
        },
        pending?.words,
      );
    };
    const onCanvasMessage = (event: MessageEvent) => {
      if (!fromThisCanvas(event) || event.source !== window.parent) return;
      const message = readCanvasMessage(event.data);
      if (message?.type === "text-edit-end") textEdit?.finish(true);
      if (message?.type === "text-revert") clearPending(message.id);
      if (message?.type === "inspect-mode") inspectingRef.current = message.on;
      if (message?.type !== "annotate-mode") return;
      if (!message.on) textEdit?.finish(false);
      annotatingRef.current = message.on;
      document.documentElement.toggleAttribute("data-canvas-annotating", annotatingRef.current);
      if (annotatingRef.current && pointer.x >= 0) showPick(document.elementFromPoint(pointer.x, pointer.y));
      else hidePick();
    };

    window.addEventListener("wheel", onWheel, { passive: false });
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onBlur);
    window.addEventListener("pointermove", onPickMove, { capture: true });
    window.addEventListener("pointerdown", blockPick, { capture: true });
    window.addEventListener("mousedown", blockPick, { capture: true });
    window.addEventListener("click", onPickClick, { capture: true });
    window.addEventListener("dblclick", onPickDoubleClick, { capture: true });
    window.addEventListener("pointerup", onDrawEnd, { capture: true });
    window.addEventListener("pointercancel", onDrawEnd, { capture: true });
    // Leaving the frame ends its hover: no outline stays behind on the element last under the pointer.
    document.documentElement.addEventListener("pointerleave", hidePick);
    window.addEventListener("message", onCanvasMessage);
    return () => {
      window.removeEventListener("message", onCanvasMessage);
      window.removeEventListener("wheel", onWheel);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
      window.removeEventListener("pointermove", onPickMove, { capture: true });
      window.removeEventListener("pointerdown", blockPick, { capture: true });
      window.removeEventListener("mousedown", blockPick, { capture: true });
      window.removeEventListener("click", onPickClick, { capture: true });
      window.removeEventListener("dblclick", onPickDoubleClick, { capture: true });
      window.removeEventListener("pointerup", onDrawEnd, { capture: true });
      window.removeEventListener("pointercancel", onDrawEnd, { capture: true });
      document.documentElement.removeEventListener("pointerleave", hidePick);
    };
  }, [inCanvas]);

  // The screen shown, on the document, for the canvas to read: Start here names it (Item.tsx).
  const screen = stack[stack.length - 1] ?? startOf(item) ?? item?.path ?? "";
  useEffect(() => {
    document.documentElement.dataset.canvasScreen = screen;
  }, [screen]);

  // The app's router around the screen, when its components need one (routes.ts ScreenRouter).
  const Router = useContext(ScreenRouter);
  if (!item) return <p className="canvas-frame-missing">{labels.missingItem(id)}</p>;

  // The item's own page: the notice, where the canvas shows its own, and a reader's live region.
  const notices = alone && (
    <>
      {notice && (
        <div className="canvas-toast">
          <span>{notice}</span>
        </div>
      )}
      <div ref={liveRef} className="canvas-live" aria-live="polite" />
    </>
  );

  // Opened in a tab, a viewport item nests in a frame of its own size, so its
  // breakpoints see the item's width instead of the tab's.
  if (framed) {
    return (
      <div className="canvas-frame-page">
        <iframe
          ref={pageFrameRef}
          className="canvas-frame"
          {...frameSource(item.id, "page")}
          title={item.name}
          width={item.width}
          height={item.height}
        />
        {notices}
      </div>
    );
  }

  const route = stack[stack.length - 1] ?? startOf(item);
  // The flow view shows one state of a screen in a frame of its own (types.ts `states`).
  const state = params.get("state");
  const Component = (state && item.states?.[route ? pathPart(route) : (item.path ?? "")]?.[state]) || (route && screenAt(item, route)) || item.component;
  shownRef.current = Component;
  // In a frame the item fills the frame, which the page around it sizes as the item is resized:
  // its layout follows the drag. The registry's size, which this page reads, only changes once
  // the resize is saved, so a frame sized from it laid out at the old width until then.
  // Viewport units, not percent: this page's viewport is the frame, whatever is around the root.
  // The project's providers may wrap it in an element with no height (a design system's provider
  // div), and a percent height then fell back to the content's: the page sat short at the top.
  // No scrollbar comes of it, since html and body never scroll (canvas.css).
  const inFrame = !!context && window.parent !== window;
  const body = (
    <div ref={rootRef} className="canvas-frame-root" style={inFrame ? { inlineSize: "100vw", blockSize: "100vh" } : { inlineSize: item.width, blockSize: item.height }}>
      <RouteContext.Provider value={route ? pathPart(route) : (item.path ?? null)}>
        <LocationContext.Provider value={route || item.path ? locationIn(item, route ?? item.path ?? "") : null}>
          {Router ? (
            <Router>
              <Component />
            </Router>
          ) : (
            <Component />
          )}
        </LocationContext.Provider>
      </RouteContext.Provider>
    </div>
  );
  if (!context) {
    return (
      <div className="canvas-frame-page">
        {body}
        {notices}
      </div>
    );
  }
  return (
    <>
      {body}
      <div ref={pickRef} className="canvas-pick" hidden aria-hidden="true" />
      <div ref={drawRef} className="canvas-draw" hidden aria-hidden="true" />
    </>
  );
}
