// Annotations: notes pinned to elements in previews, to an area drawn over a
// preview, to a whole item, or to a whole section (its title clicked), sent to
// a listening agent or copied to the
// conversation as one numbered list. Saved beside the layout
// so a hot reload, which the agent's own edits often cause, never loses unsent
// annotations.
//
// Lifecycle: new → (queued while the agent is busy →) sent or copied ("sent",
// with a fingerprint of its item's rendered content) → removed once that item
// renders differently after a code update, which usually means the agent
// applied it. Only sent annotations are ever removed automatically, and only
// per item, so an agent that edits in several steps, or an unrelated update,
// never takes unsent work or other items' notes.
//
// A "new version" annotation asks for a new item beside the original instead
// of a change to it. The original never changes then, so it is sent with the
// number of items that name it as `from`, and leaves once that number grows.
//
// A note on several items (`also`, from the Ask button over a selection) lives
// on the first of them, where its pin is, and outlines the others. It is one
// request about all of them: the same change to each, or one new item made from
// them (Combine). So it waits like a section's note when it asks for new items,
// and otherwise until any of its items renders differently.
//
// A note can also be about the canvas's own sticky notes (noteKey): to rewrite,
// translate, or fill one in, alone or with the items it explains. A board note
// is never the pin's holder while an item is in the set, so a set with items
// keeps its item's pin and version choice; the notes in it are outlined, and
// their text counts as part of what the request waits on.

import { MAX_REPLY } from "./channel.ts";
import { frameLayers, renderedHtml } from "./dom";
import { labels } from "./labels";

/** One earlier turn on a note. */
export type ThreadMessage = { who: "me" | "agent"; text: string };
/** A long exchange belongs in the chat; a note keeps the last turns. */
const MAX_THREAD = 20;

export type Annotation = {
  id: string;
  /** The item's id, sectionKey(id) for a note on a whole section, or noteKey(id) for one on a board note. */
  itemId: string;
  /** Pin point in the item's preview, in unscaled canvas units: an area's top-left corner. */
  x: number;
  y: number;
  /**
   * A marked area's size from (x, y), in the same units; absent for a single
   * element. A whole-item annotation is an area that covers the item.
   */
  w?: number;
  h?: number;
  /**
   * Frozen when the annotation was placed: "Item › role “label”", "Item › area
   * W×H at X,Y: what is inside", or just "Item" for the whole item.
   */
  ref: string;
  text: string;
  /**
   * Apply to a new item beside the original rather than change it. One choice
   * per item: every unsent annotation on an item shares it.
   */
  version?: boolean;
  /**
   * Absent until sent. Then a fingerprint of the item's rendered content, or
   * for a `version` annotation `v|<count of items made from it>`.
   */
  sent?: string;
  /**
   * Sent while the agent was busy: it waits on the page and goes out once the
   * agent listens again. Never together with `sent`.
   */
  queued?: boolean;
  /** When it was sent or copied (ms). An answer older than this was for an earlier wording. */
  sentAt?: number;
  /**
   * What the agent answered on this note (scripts/reply.sh): the answer to a
   * question, or why a change was not made as asked. Plain text. A note with a
   * reply stays until the person deletes it, also when its item changes.
   * Editing the note makes it a new request, and the reply goes.
   */
  reply?: string;
  /** The person has opened the note since the reply came. */
  seen?: boolean;
  /**
   * The turns before the current `text`, oldest first: a note is a short
   * conversation, as a comment and the replies under it. When the person
   * answers the agent's reply, their old words and that reply move here, and
   * `text` becomes what they say now, a note to send like any other.
   */
  thread?: ThreadMessage[];
  /**
   * The other things a note on several is about, in reading order after
   * `itemId` (the one holding the pin): item ids, and noteKey(id) for board
   * notes. Absent for a note on one thing.
   */
  also?: string[];
};

const VERSION = 1;
const MAX_ANNOTATIONS = 100;
// An area's reference lists what it holds, so it runs longer than one element's.
export const MAX_REF = 600;
const MAX_TEXT = 4000;
const COORD_LIMIT = 100_000;

const keyOf = (storageKey: string) => `${storageKey}:annotations`;
const finite = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);

// A note on a section is about the items inside it as a set, for example "make
// one flow from these". Its pin sits in the section's top-left corner, it has no
// "new version" choice (there is no one original to keep), and the items it
// covers are read when it is sent, so moving one in or out later still counts.
const SECTION = "section:";
export const sectionKey = (id: string) => SECTION + id;
/** The section an annotation is on, or null for one on an item. */
export const sectionOf = ({ itemId }: { itemId: string }) =>
  itemId.startsWith(SECTION) ? itemId.slice(SECTION.length) : null;

// A note on a board note (the canvas's sticky notes) asks for new words in it:
// rewrite, translate, or write it out. Its pin sits on the note's top-left
// corner and it has no "new version" choice. The key is the one the selection
// uses for that note, "note:<id>", so a selected note is its own target.
const NOTE = "note:";
export const noteKey = (id: string) => NOTE + id;
/** The board note an annotation target names, or null. */
export const noteOf = (target: string | { itemId: string }) => {
  const key = typeof target === "string" ? target : target.itemId;
  return key.startsWith(NOTE) ? key.slice(NOTE.length) : null;
};
/** On a section or a board note: something on the board, not an item's preview. */
export const onBoard = (a: { itemId: string }) => sectionOf(a) !== null || noteOf(a) !== null;

let counter = 0;
export const newAnnotationId = () => `c${Date.now().toString(36)}${(counter++).toString(36)}`;

const valid = (value: unknown, ids: ReadonlySet<string>): Annotation | undefined => {
  const c = value as Partial<Annotation> | null;
  if (!c || typeof c !== "object") return undefined;
  if (typeof c.id !== "string" || c.id.length > 40 || typeof c.itemId !== "string" || !ids.has(c.itemId)) return undefined;
  if (!finite(c.x) || !finite(c.y) || Math.abs(c.x) > COORD_LIMIT || Math.abs(c.y) > COORD_LIMIT) return undefined;
  if (typeof c.ref !== "string" || c.ref.length > MAX_REF) return undefined;
  if (typeof c.text !== "string" || !c.text.trim() || c.text.length > MAX_TEXT) return undefined;
  const sent = typeof c.sent === "string" && c.sent.length <= 16 ? { sent: c.sent } : {};
  const version = c.version === true ? { version: true } : {};
  const queued = c.queued === true && !("sent" in sent) ? { queued: true } : {};
  const area =
    finite(c.w) && finite(c.h) && c.w > 0 && c.h > 0 && c.w <= COORD_LIMIT && c.h <= COORD_LIMIT ? { w: c.w, h: c.h } : {};
  const sentAt = "sent" in sent && finite(c.sentAt) ? { sentAt: c.sentAt } : {};
  const reply = typeof c.reply === "string" && c.reply.trim() && c.reply.length <= MAX_REPLY ? { reply: c.reply, ...(c.seen === true ? { seen: true } : {}) } : {};
  const turns = (Array.isArray(c.thread) ? c.thread : [])
    .filter((m): m is ThreadMessage => !!m && (m.who === "me" || m.who === "agent") && typeof m.text === "string" && !!m.text.trim() && m.text.length <= MAX_TEXT)
    .slice(-MAX_THREAD)
    .map((m) => ({ who: m.who, text: m.text }));
  const thread = turns.length ? { thread: turns } : {};
  // An item that is gone since leaves the note; with none left it is a note on its first item alone.
  const others = Array.isArray(c.also) ? c.also.filter((id): id is string => typeof id === "string" && id !== c.itemId && ids.has(id)) : [];
  const also = others.length ? { also: [...new Set(others)] } : {};
  return { id: c.id, itemId: c.itemId, x: c.x, y: c.y, ...area, ref: c.ref, text: c.text, ...version, ...sent, ...sentAt, ...queued, ...reply, ...thread, ...also };
};

/** Where an annotation points and what it names, without its note or state: for copies that change the rest. */
export const placeOf = ({ id, itemId, x, y, w, h, ref, also }: Annotation) => ({
  ...(w && h ? { id, itemId, x, y, w, h, ref } : { id, itemId, x, y, ref }),
  ...(also?.length ? { also } : {}),
});

/** The turns already had on a note, kept when its current words change. */
export const threadOf = ({ thread }: Annotation) => (thread?.length ? { thread } : {});

/**
 * The note after the person answers the agent's reply: what was said so far
 * becomes the thread, and `text` is a new note to send, on the same pin.
 */
export const withFollowUp = (a: Annotation, text: string): Annotation => ({
  ...placeOf(a),
  text: limitText(text),
  ...(a.version ? { version: true } : {}),
  thread: [...(a.thread ?? []), { who: "me" as const, text: a.text }, ...(a.reply ? [{ who: "agent" as const, text: a.reply }] : [])].slice(-MAX_THREAD),
});

/** Saved annotations for items that still exist; anything invalid is dropped. */
export function loadAnnotations(storageKey: string, ids: ReadonlySet<string>): Annotation[] {
  try {
    const raw = window.localStorage.getItem(keyOf(storageKey));
    if (!raw) return [];
    const doc = JSON.parse(raw) as { version?: unknown; annotations?: unknown };
    if (doc?.version !== VERSION || !Array.isArray(doc.annotations)) return [];
    return doc.annotations
      .slice(0, MAX_ANNOTATIONS)
      .map((entry) => valid(entry, ids))
      .filter((entry): entry is Annotation => !!entry);
  } catch {
    return [];
  }
}

export function saveAnnotations(storageKey: string, annotations: Annotation[]) {
  try {
    const kept = annotations.filter((c) => c.text.trim()).slice(0, MAX_ANNOTATIONS);
    if (kept.length) window.localStorage.setItem(keyOf(storageKey), JSON.stringify({ version: VERSION, annotations: kept }));
    else window.localStorage.removeItem(keyOf(storageKey));
  } catch {
    // Storage may be unavailable or full; annotations still work for this session.
  }
}

export const limitText = (text: string) => text.slice(0, MAX_TEXT);

/**
 * A short fingerprint of what an item renders: its preview markup, or for
 * `viewport` items the frame's root and what it portaled to the frame's body
 * (same origin, so readable; dom.ts frameLayers), without new words shown in
 * place of a text (dom.ts showPending). Undefined when the content is not
 * there yet, for example a frame still loading.
 */
export function fingerprintItem(preview: Element | null): string | undefined {
  if (!preview) return undefined;
  const frame = preview.querySelector<HTMLIFrameElement>("iframe[data-canvas-frame]");
  let html: string | undefined;
  if (frame) {
    try {
      // An agent's change to a dialog the item portaled is as much a change as one to its root.
      const layers = frame.contentDocument ? frameLayers(frame.contentDocument) : [];
      html = layers.length ? layers.map(renderedHtml).join("\u0000") : undefined;
    } catch {
      return undefined;
    }
  } else {
    html = renderedHtml(preview);
  }
  if (!html) return undefined;
  return shortHash(html);
}

/** FNV-1a, 32-bit, with the length: enough to tell "changed" from "same". */
export function shortHash(text: string) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(36) + text.length.toString(36);
}

/**
 * One message for the conversation: a heading, then each reference with its
 * note indented under it, numbered like the unsent pins, and the note's id on a
 * last line, which is what the agent names to answer on that pin. When some items
 * should get a new version, a last line names them with their numbers; the
 * rest change in place.
 */
export function formatAnnotations(
  annotations: Annotation[],
  nameOf: (itemId: string) => string,
  /** A section's reference as it is now: its title and what is inside it. */
  sectionRef: (id: string) => string | undefined = () => undefined,
) {
  const entries = annotations.map((annotation, index) => {
    const lines = (text: string, indent: string) => text.trim().split(/\r?\n/).join(`\n${indent}`);
    const body = lines(annotation.text, "   ");
    const section = sectionOf(annotation);
    const ref = (section !== null && sectionRef(section)) || annotation.ref;
    // A note that continues a conversation carries it, so it reads whole in another session or after a compaction.
    const earlier = (annotation.thread ?? []).map((m) => `   - ${m.who === "me" ? labels.threadPerson : labels.threadAgentYou}: ${lines(m.text, "     ")}`);
    const said = earlier.length ? `   ${labels.threadEarlier}\n${earlier.join("\n")}\n   ${labels.threadNow}: ${body}` : `   ${body}`;
    return `${index + 1}. ${ref}\n${said}\n   (note ${annotation.id})`;
  });
  // A note on several items names them all, as its entry does: keep each of them.
  const versioned = new Map<string, number[]>();
  annotations.forEach((annotation, index) => {
    if (!annotation.version) return;
    const name = annotation.also?.length ? annotation.ref : nameOf(annotation.itemId);
    versioned.set(name, [...(versioned.get(name) ?? []), index + 1]);
  });
  const lines = [labels.annotationsHeading(annotations.length), ...entries];
  if (versioned.size) {
    const items = [...versioned].map(([name, numbers]) => `${name} (${numbers.join(", ")})`);
    lines.push("", labels.newVersionLine(items.join("; ")));
  }
  return lines.join("\n");
}
