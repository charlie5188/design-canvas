// DOM helpers shared by the canvas page and item frames.

/** Fields and editable text, which take the keys a canvas shortcut would. */
export const TYPING = "input, textarea, select, [contenteditable]:not([contenteditable='false'])";

export const isEditable = (element: Element | null) =>
  !!element &&
  (element.closest(TYPING) !== null ||
    element.closest("button, a[href], [role='button'], [role='tab'], [role='radio'], [tabindex]") !== null);

/**
 * Whether `target` is an element, from this page or from an item's frame. `instanceof Element`
 * is false for a frame's elements, which belong to the frame's window.
 */
export const isElement = (target: unknown): target is Element => !!target && (target as Node).nodeType === 1;

/**
 * Where an element is drawn on the canvas page, in its viewport's pixels. An element in an
 * item's frame reports its place in the frame, unscaled; the frame sits zoomed on the canvas.
 */
export function screenRect(element: Element) {
  let { left, top, right, bottom } = element.getBoundingClientRect();
  for (let doc = element.ownerDocument, guard = 0; doc !== document && guard < 4; guard++) {
    const frame = doc.defaultView?.frameElement as HTMLElement | null | undefined;
    if (!frame) break;
    const outer = frame.getBoundingClientRect();
    const scale = outer.width / Math.max(1, frame.offsetWidth);
    const x = outer.left + frame.clientLeft * scale;
    const y = outer.top + frame.clientTop * scale;
    [left, top, right, bottom] = [x + left * scale, y + top * scale, x + right * scale, y + bottom * scale];
    doc = frame.ownerDocument;
  }
  return { left, top, right, bottom, width: right - left, height: bottom - top };
}

/** True when a scroll area between the target and `stop` can still scroll this way. */
export function nestedCanScroll(target: EventTarget | null, stop: Element, dx: number, dy: number) {
  let node = target instanceof Element ? target : null;
  while (node && node !== stop) {
    if (node instanceof HTMLElement) {
      const style = getComputedStyle(node);
      const scrollY = /(auto|scroll|overlay)/.test(style.overflowY) && node.scrollHeight > node.clientHeight + 1;
      const scrollX = /(auto|scroll|overlay)/.test(style.overflowX) && node.scrollWidth > node.clientWidth + 1;
      if (scrollY && dy < 0 && node.scrollTop > 0) return true;
      if (scrollY && dy > 0 && node.scrollTop + node.clientHeight < node.scrollHeight - 1) return true;
      if (scrollX && dx < 0 && node.scrollLeft > 0) return true;
      if (scrollX && dx > 0 && node.scrollLeft + node.clientWidth < node.scrollWidth - 1) return true;
    }
    node = node.parentElement;
  }
  return false;
}

/**
 * Wheel events closer together than this are one gesture: a trackpad's glide after the fingers
 * lift, or a mouse wheel turned on. A new gesture starts after a pause of this long.
 */
const WHEEL_GESTURE_GAP = 300;

/**
 * Who takes a wheel gesture: a scroll area in a preview, or the canvas. The first event decides,
 * and the rest of the gesture stays with it, as browsers keep a scroll with the area it started
 * in. So a list scrolled to its end stops there, glide and all, instead of moving the canvas, and
 * a pan that brings a list under the pointer goes on panning. The next gesture, after a pause,
 * pans the canvas from a list's end, as a page scrolls on from a box at its end.
 */
export function wheelGesture() {
  let owner: "scroll" | "canvas" | null = null;
  let last = Number.NEGATIVE_INFINITY;
  return {
    /** The owner of this event. `scrolls` says whether a scroll area under the pointer can take it. */
    take(scrolls: () => boolean, now = performance.now()): "scroll" | "canvas" {
      if (now - last > WHEEL_GESTURE_GAP) owner = null;
      last = now;
      owner ??= scrolls() ? "scroll" : "canvas";
      return owner;
    },
    /** The canvas panned for a frame: the gesture is the canvas's, wherever the pointer is next. */
    hold(now = performance.now()) {
      owner = "canvas";
      last = now;
    },
    /** How long the canvas holds a gesture after its last event. */
    gap: WHEEL_GESTURE_GAP,
  };
}

/** Only the main direction of a wheel event, so a slightly diagonal scroll is not sideways too. */
export const mainAxis = (dx: number, dy: number) => (Math.abs(dx) > Math.abs(dy) ? { dx, dy: 0 } : { dx: 0, dy });

/** Canvas chrome: the item titles, toolbar, notices, and trash. Never previews. */
export const CHROME = ".canvas-item-head, .canvas-toolbar, .canvas-toast, .canvas-trash";

/** The link a plain click would follow, unless it belongs to the canvas chrome. */
export function previewLink(event: MouseEvent): HTMLAnchorElement | null {
  if (event.button !== 0 || event.altKey || !(event.target instanceof Element)) return null;
  const anchor = event.target.closest<HTMLAnchorElement>("a[href]");
  return anchor && !anchor.closest(CHROME) ? anchor : null;
}

/** Wheel deltas in pixels, whatever unit the browser reported. */
export function wheelPixels(event: WheelEvent, pageHeight: number) {
  const scale = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? pageHeight : 1;
  return { dx: event.deltaX * scale, dy: event.deltaY * scale };
}

// A `viewport` item's frame. The item renders into `.canvas-frame-root`, and what its components
// portal to the frame's body (a dialog, a menu, a popover) is the item too: in the product it is
// part of the same screen, and often all of it, as with a search dialog. So the item's elements
// are picked, named, and found again in the frame's whole body. Beside the root, in the same
// mount, are the canvas's own marks (the hover outline, an area being drawn), which are not.

/**
 * The parts of a frame that are the item: its root, then each layer portaled to the body, in
 * page order. For reading what the item renders; the canvas's marks change on every hover.
 */
export function frameLayers(doc: Document): Element[] {
  const root = doc.querySelector(".canvas-frame-root");
  if (!root) return [];
  const portaled = [...doc.body.children].filter((layer) => !layer.contains(root) && !NOT_SHOWN.has(layer.tagName));
  return [root, ...portaled];
}

const NOT_SHOWN = new Set(["SCRIPT", "STYLE", "LINK", "TEMPLATE", "NOSCRIPT"]);

// Element references: Alt/Option-click copies "Item name › button “Send”" so a
// person can point at one control when talking to the model.

const PICKABLE =
  "button, a[href], input, select, textarea, label, summary, h1, h2, h3, h4, h5, h6, img[alt], [aria-label], [role]:not([role='presentation']):not([role='none'])";
const MAX_NAME = 40;

const hasOwnText = (element: Element) =>
  [...element.childNodes].some((node) => node.nodeType === Node.TEXT_NODE && node.textContent?.trim());

/** The element a reference should name: the nearest control, heading, or text. */
export function pickElement(target: Element, root: Element): Element | null {
  if (target === root || !root.contains(target)) return null;
  const meaningful = target.closest(PICKABLE);
  if (meaningful && meaningful !== root && root.contains(meaningful)) return meaningful;
  for (let node: Element | null = target; node && node !== root; node = node.parentElement) {
    if (hasOwnText(node)) return node;
  }
  return target;
}

function roleOf(element: Element) {
  const explicit = element.getAttribute("role");
  if (explicit) return explicit;
  const tag = element.tagName.toLowerCase();
  if (/^h[1-6]$/.test(tag)) return "heading";
  if (tag === "input") {
    const type = (element as HTMLInputElement).type;
    if (type === "checkbox" || type === "radio") return type;
    if (type === "range") return "slider";
    if (type === "button" || type === "submit" || type === "reset") return "button";
    return "textbox";
  }
  const roles: Record<string, string> = {
    a: "link",
    button: "button",
    select: "select",
    textarea: "textbox",
    summary: "button",
    label: "label",
    img: "image",
  };
  return roles[tag] ?? "text";
}

const clean = (text: string | null | undefined) => {
  const value = (text ?? "").replace(/\s+/g, " ").trim();
  return value.length > MAX_NAME ? `${value.slice(0, MAX_NAME - 1)}…` : value;
};

/** An element's accessible name, roughly: its label, a field's label or placeholder, or its text. */
export function nameOf(element: Element) {
  const label = element.getAttribute("aria-label");
  if (label) return clean(label);
  const labelledBy = element.getAttribute("aria-labelledby");
  if (labelledBy) {
    const text = labelledBy
      .split(/\s+/)
      .map((id) => element.ownerDocument.getElementById(id)?.textContent ?? "")
      .join(" ");
    if (clean(text)) return clean(text);
  }
  // By tag, not `instanceof`: Start here (start.ts) names fields inside a frame, whose
  // elements belong to the frame's window.
  const tag = element.tagName.toLowerCase();
  if (tag === "input" || tag === "textarea" || tag === "select") {
    const field = element as HTMLInputElement;
    const fieldLabel = field.labels?.[0]?.textContent;
    if (clean(fieldLabel)) return clean(fieldLabel);
    if (tag !== "select" && field.placeholder) return clean(field.placeholder);
    return clean(field.name);
  }
  if (tag === "img") return clean((element as HTMLImageElement).alt);
  return clean(element.textContent) || clean(element.getAttribute("title"));
}

function describeOne(element: Element) {
  const name = nameOf(element);
  return name ? `${roleOf(element)} “${name}”` : roleOf(element);
}

/** A short, human reference to `element`, numbered when the item has look-alikes. */
export function describeElement(element: Element, root: Element) {
  const text = describeOne(element);
  const twins = [...root.querySelectorAll(element.tagName)].filter((other) => describeOne(other) === text);
  return twins.length > 1 ? `${text} (${twins.indexOf(element) + 1}/${twins.length})` : text;
}

/**
 * The element a reference from describeElement names now: the other way round.
 * A pin is placed at a point, and a point does not follow its element when the
 * item is resized and the layout moves; the reference does. Null when nothing
 * matches, for example after the words changed.
 */
export function findDescribed(root: Element, described: string): Element | null {
  const numbered = /^(.*) \((\d+)\/(\d+)\)$/.exec(described);
  const text = numbered ? numbered[1]! : described;
  // describeElement numbers look-alikes among elements of one tag, so matches are grouped the same way.
  const byTag = new Map<string, Element[]>();
  for (const element of root.querySelectorAll("*")) {
    if (describeOne(element) !== text) continue;
    byTag.set(element.tagName, [...(byTag.get(element.tagName) ?? []), element]);
  }
  const groups = [...byTag.values()];
  if (numbered) return groups.find((group) => group.length === Number(numbered[3]))?.[Number(numbered[2]) - 1] ?? null;
  // A wrapper can read the same as the text inside it; the one a click would have picked is the one meant.
  const singles = groups.filter((group) => group.length === 1).map((group) => group[0]!);
  return singles.find((element) => pickElement(element, root) === element) ?? singles[0] ?? null;
}

/**
 * What an area drawn over a preview holds, for its reference: the controls,
 * headings, and texts entirely inside `area` (client coordinates), outermost
 * first, at most `limit` of them, and how many more there are.
 */
export function describeArea(root: Element, area: { left: number; top: number; right: number; bottom: number }, limit = 4) {
  const inside = (rect: DOMRect) =>
    rect.width > 0 &&
    rect.height > 0 &&
    rect.left >= area.left - 1 &&
    rect.right <= area.right + 1 &&
    rect.top >= area.top - 1 &&
    rect.bottom <= area.bottom + 1;
  const found: Element[] = [];
  for (const element of root.querySelectorAll("*")) {
    if (found.some((outer) => outer.contains(element))) continue;
    if (!element.matches(PICKABLE) && !hasOwnText(element)) continue;
    if (inside(element.getBoundingClientRect())) found.push(element);
  }
  return { names: found.slice(0, limit).map((element) => describeElement(element, root)), more: Math.max(0, found.length - limit) };
}

// Text edits. In annotate mode a double-click on a text edits its words where
// they sit, so a person sees new copy in place: its line breaks, whether it
// fits. When the edit ends, the element gets back the exact nodes React
// rendered (new or removed nodes would break React's next update of them), and
// the change goes to the agent as an annotation. The new words then stay on
// show in those same nodes, marked as not applied yet (showPending), so several
// rewritten texts can be judged together, until the annotation goes or React
// renders those words itself.

/** The element whose words a double-click edits: the nearest one with text of its own. Never a field. */
export function textTarget(target: Element, root: Element): HTMLElement | null {
  if (target === root || !root.contains(target) || target.closest(TYPING)) return null;
  for (let node: Element | null = target; node && node !== root; node = node.parentElement) {
    if (node instanceof HTMLElement && hasOwnText(node)) return node;
  }
  return null;
}

/** The words as written, not as styled (text-transform), with line breaks kept. */
function wordsOf(element: HTMLElement) {
  const copy = element.cloneNode(true) as HTMLElement;
  for (const br of copy.querySelectorAll("br")) br.replaceWith("\n");
  return (copy.textContent ?? "").replace(/[^\S\n]+/g, " ").replace(/ ?\n ?/g, "\n").trim();
}

/** The element's text nodes, in order. */
const textsOf = (element: Element) => {
  const texts: Text[] = [];
  const walker = element.ownerDocument.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) texts.push(node as Text);
  return texts;
};

/**
 * Writes `words` into the text nodes that hold words: all of them in the first,
 * the others emptied, the spaces around them kept. The nodes stay React's, so
 * putting their old data back restores the element exactly.
 */
function writeWords(texts: Text[], words: string) {
  const shown = texts.filter((text) => text.data.trim());
  shown.forEach((text, i) => {
    const lead = text.data.match(/^\s*/)?.[0] ?? "";
    const trail = text.data.match(/\s*$/)?.[0] ?? "";
    const last = i === shown.length - 1;
    text.data = i === 0 ? lead + words + (last ? trail : "") : last ? trail : "";
  });
}

// Marks on an element whose new words are on show: the annotation they belong
// to, the markup React rendered (so a fingerprint of the item ignores the
// preview), and whether the words break lines (shown with white-space, since
// the element's own <br> no longer matches them). All attributes, so they work
// the same in item frames.
const PENDING = "data-canvas-pending";
const ORIGINAL = "data-canvas-original";
const LINES = "data-canvas-lines";
const pendings = new Map<string, { element: HTMLElement; words: string; end: () => void }>();

/**
 * Shows `words` in place of the element's own, marked as waiting for the agent,
 * for annotation `id`. It gives way on its own once React writes those nodes
 * (usually the agent's change arriving), and clearPending ends it.
 */
export function showPending(id: string, element: HTMLElement, words: string) {
  clearPending(id);
  const texts = textsOf(element);
  const before = new Map(texts.map((text) => [text, text.data] as const));
  element.setAttribute(ORIGINAL, element.innerHTML);
  writeWords(texts, words);
  element.setAttribute(PENDING, id);
  element.toggleAttribute(LINES, words.includes("\n"));
  const end = (touched: ReadonlySet<Node>) => {
    observer.disconnect();
    // What React rewrote stays; the rest gets its words back.
    for (const [text, data] of before) if (!touched.has(text) && text.isConnected && text.data !== data) text.data = data;
    for (const name of [PENDING, ORIGINAL, LINES]) element.removeAttribute(name);
    pendings.delete(id);
  };
  const observer = new MutationObserver((records) => end(new Set(records.map((record) => record.target))));
  observer.observe(element, { characterData: true, childList: true, subtree: true });
  pendings.set(id, { element, words, end: () => end(new Set()) });
}

export function clearPending(id: string) {
  pendings.get(id)?.end();
}

/** The annotation and the words on show, when the element holds new words. */
export function pendingOf(element: Element) {
  const id = element.getAttribute(PENDING);
  const pending = id ? pendings.get(id) : undefined;
  return id && pending ? { id, words: pending.words } : null;
}

/** The markup React rendered under `root`: any words on show put back. For telling whether an item changed. */
export function renderedHtml(root: Element) {
  if (!root.querySelector(`[${PENDING}]`)) return root.innerHTML;
  const copy = root.cloneNode(true) as Element;
  // One at a time: putting an element's markup back can bring back an inner one's marks.
  for (let element = copy.querySelector(`[${PENDING}]`); element; element = copy.querySelector(`[${PENDING}]`)) {
    element.innerHTML = element.getAttribute(ORIGINAL) ?? element.innerHTML;
    for (const name of [PENDING, ORIGINAL, LINES]) element.removeAttribute(name);
  }
  return copy.innerHTML;
}

export type TextEdit = {
  element: HTMLElement;
  /** Ends the edit: `keep` reports the new words, otherwise it is cancelled. */
  finish: (keep: boolean) => void;
};

// Typing and IME events stay with the edit: the preview's own handlers and the
// canvas shortcuts never see them.
const KEPT = ["keyup", "keypress", "beforeinput", "input", "compositionstart", "compositionupdate", "compositionend", "paste", "cut"];

/**
 * Makes `element`'s words editable in place, selected. Enter or leaving the
 * text keeps the edit, Escape cancels it; Shift + Enter breaks the line. `done`
 * gets the words React rendered and the words kept, or `null` when cancelled.
 * `initial`: words to start from instead of the rendered ones, such as new
 * words still on show (the caller clears that preview first).
 */
export function editText(
  element: HTMLElement,
  done: (before: string, after: string | null) => void,
  initial?: string,
): TextEdit {
  const doc = element.ownerDocument;
  const children = new Map<Node, Node[]>();
  const texts = new Map<Text, string>();
  const keep = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) texts.set(node as Text, (node as Text).data);
    else if (node.nodeType === Node.ELEMENT_NODE) {
      children.set(node, [...node.childNodes]);
      node.childNodes.forEach(keep);
    }
  };
  keep(element);
  const before = wordsOf(element);
  const attributes = ["contenteditable", "spellcheck"].map((name) => [name, element.getAttribute(name)] as const);

  element.setAttribute("contenteditable", "plaintext-only");
  const plain = element.contentEditable === "plaintext-only";
  if (!plain) element.setAttribute("contenteditable", "true");
  element.setAttribute("spellcheck", "false");
  element.setAttribute("data-canvas-editing", "");
  if (initial !== undefined) {
    writeWords([...texts.keys()], initial);
    element.toggleAttribute(LINES, initial.includes("\n"));
  }
  element.focus({ preventScroll: true });
  // Selects the words only, not a field or an image among them, so typing replaces just the words.
  const words = [...texts.keys()].filter((text) => text.data.trim());
  const first = words[0];
  const last = words[words.length - 1];
  const selection = doc.getSelection();
  if (selection && first && last) {
    const range = doc.createRange();
    range.setStart(first, first.data.search(/\S/));
    range.setEnd(last, last.data.trimEnd().length);
    selection.removeAllRanges();
    selection.addRange(range);
  }

  let ended = false;
  const stop = (event: Event) => event.stopPropagation();
  const onKeyDown = (event: KeyboardEvent) => {
    event.stopPropagation();
    // Enter that confirms an IME composition only confirms it.
    if (event.isComposing || event.keyCode === 229) return;
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      finish(true);
    } else if (event.key === "Escape") {
      event.preventDefault();
      finish(false);
    }
  };
  // Without plaintext-only (older browsers), a paste would bring its styles along.
  const onPaste = (event: ClipboardEvent) => {
    if (plain) return;
    event.preventDefault();
    doc.execCommand("insertText", false, event.clipboardData?.getData("text/plain") ?? "");
  };
  const onBlur = () => finish(true);
  element.addEventListener("keydown", onKeyDown);
  element.addEventListener("paste", onPaste);
  element.addEventListener("blur", onBlur);
  for (const type of KEPT) element.addEventListener(type, stop);

  const finish = (kept: boolean) => {
    if (ended) return;
    ended = true;
    const after = wordsOf(element);
    element.removeEventListener("keydown", onKeyDown);
    element.removeEventListener("paste", onPaste);
    element.removeEventListener("blur", onBlur);
    for (const type of KEPT) element.removeEventListener(type, stop);
    for (const [node, kids] of children) {
      const now = node.childNodes;
      if (now.length !== kids.length || kids.some((kid, i) => now[i] !== kid)) (node as Element).replaceChildren(...kids);
    }
    for (const [text, data] of texts) if (text.data !== data) text.data = data;
    for (const [name, value] of attributes) {
      if (value === null) element.removeAttribute(name);
      else element.setAttribute(name, value);
    }
    element.removeAttribute("data-canvas-editing");
    element.removeAttribute(LINES);
    if (selection && element.contains(selection.anchorNode)) selection.removeAllRanges();
    if (doc.activeElement === element) element.blur();
    done(before, kept ? after : null);
  };
  return { element, finish };
}
