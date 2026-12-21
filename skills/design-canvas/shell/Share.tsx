// Share: the panel says what goes in the file (SharePanel); the dev server builds the canvas
// into one HTML file without the rest, and the browser downloads it.
import { type Ref, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { downloadSharedFile } from "./agent";
import { Icon } from "./icons";
import { labels } from "./labels";
import { ITEM_HEAD, type Position } from "./layout";
import { type CanvasItem, type CanvasNote, type CanvasSection, isSetAside } from "./types";

/**
 * What one share holds: the whole canvas (nothing picked), or the items picked, with the
 * sections whose frames and notes go with them, and any notes picked on their own.
 */
export type ShareScope = {
  picked?: { items: string[]; sections: string[]; notes?: string[] };
  /** The item the file opens full screen: shared from full screen, it holds that item alone (FullScreen.tsx). */
  open?: string;
};

/** What a share puts in the file: how many items, and the registry ids the file leaves out. */
type ShareContents = { items: number; leaveOut: { items: string[]; notes: string[]; sections: string[] } };

/** One entry in the share panel's tree: a titled section with its items, or an item in no titled section. */
export type ShareEntry =
  | { kind: "section"; id: string; title: string; items: { id: string; name: string }[] }
  | { kind: "item"; id: string; name: string };

/** What a share reads of the board. `trash` is the ids of the items in the trash, which never go in the file. */
type ShareBoard = {
  items: CanvasItem[];
  notes: CanvasNote[];
  sections: CanvasSection[];
  positions: Record<string, Position>;
  trash: string[];
  notify: (text: string, action?: undefined, long?: boolean) => void;
};

type Box = { x: number; y: number; w: number; h: number };
const holds = (frame: Box, at: { x: number; y: number } | undefined) =>
  !!at && at.x >= frame.x && at.x <= frame.x + frame.w && at.y >= frame.y && at.y <= frame.y + frame.h;
const frameOf = (section: CanvasSection): Box => ({ x: section.x, y: section.y, w: section.width, h: section.height });
/** Rows top to bottom, each left to right, as the canvas reads them. */
function readingOrder<T extends { box: Box }>(entries: T[]) {
  const rows: T[][] = [];
  for (const entry of [...entries].sort((a, b) => a.box.y - b.box.y)) {
    const row = rows[rows.length - 1];
    if (row && entry.box.y < row[0]!.box.y + row[0]!.box.h / 2) row.push(entry);
    else rows.push([entry]);
  }
  return rows.flatMap((row) => row.sort((a, b) => a.box.x - b.box.x));
}

/** The share panel's state, the tree it offers, what a choice would put in the file, and the download. */
export function useShare({ items, notes, sections, positions, trash, notify }: ShareBoard) {
  const [sharing, setSharing] = useState(false);
  const [open, setOpen] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  // What is inside a frame is what the person sees inside it: by the centre, at the positions
  // they have now, as a section's own notes and moves count it.
  const centres = useMemo(() => {
    const centre = (x: number, y: number, w: number, h: number) => ({ x: x + w / 2, y: y + h / 2 });
    return {
      items: new Map(items.map((item) => {
        const at = positions[item.id] ?? item;
        return [item.id, centre(at.x, at.y, item.width, ITEM_HEAD + item.height)];
      })),
      notes: new Map(notes.map((note) => [note.id, centre(note.x, note.y, note.width ?? 220, note.height ?? 80)])),
      sections: new Map(sections.map((section) => [section.id, centre(section.x, section.y, section.width, section.height)])),
    };
  }, [items, notes, sections, positions]);
  /**
   * Titled sections are the tree's branches. Set-aside and untitled frames are not offered: a
   * set-aside frame is the losing side of a decision, and an untitled one has no name to pick
   * by. Their items sit under the titled section around them, or at the top level.
   */
  const branches = useMemo(() => sections.filter((section) => section.title.trim() && !isSetAside(section)), [sections]);

  const contents = useCallback(
    ({ picked }: ShareScope = {}): ShareContents => {
      const trashed = items.filter((item) => trash.includes(item.id)).map((item) => item.id);
      if (!picked) return { items: items.length - trashed.length, leaveOut: { items: trashed, notes: [], sections: [] } };
      const keptItems = items.filter((item) => !trash.includes(item.id) && picked.items.includes(item.id));
      const chosen = sections.filter((section) => picked.sections.includes(section.id));
      const inChosen = (at: { x: number; y: number } | undefined) => chosen.some((section) => holds(frameOf(section), at));
      // A frame the tree does not offer goes with what it holds, or with the section around it.
      const keptSections = sections.filter(
        (section) =>
          chosen.includes(section) ||
          (!branches.includes(section) &&
            (inChosen(centres.sections.get(section.id)) || keptItems.some((item) => holds(frameOf(section), centres.items.get(item.id))))),
      );
      // A section's notes go with it; a note selected on the canvas goes on its own.
      const keptNotes = notes.filter((note) => picked.notes?.includes(note.id) || inChosen(centres.notes.get(note.id)));
      const out = <T extends { id: string }>(all: T[], keep: T[]) => all.filter((entry) => !keep.includes(entry)).map((entry) => entry.id);
      return {
        items: keptItems.length,
        leaveOut: { items: out(items, keptItems), notes: out(notes, keptNotes), sections: out(sections, keptSections) },
      };
    },
    [items, notes, sections, trash, centres, branches],
  );

  // Each item not in the trash under the smallest titled section holding it, all in reading order.
  const tree = useMemo((): ShareEntry[] => {
    const live = items.filter((item) => !trash.includes(item.id));
    const home = new Map<string, CanvasSection>();
    for (const item of live) {
      const around = branches.filter((section) => holds(frameOf(section), centres.items.get(item.id)));
      const smallest = around.sort((a, b) => a.width * a.height - b.width * b.height)[0];
      if (smallest) home.set(item.id, smallest);
    }
    const itemBox = (item: CanvasItem): Box => {
      const at = positions[item.id] ?? item;
      return { x: at.x, y: at.y, w: item.width, h: ITEM_HEAD + item.height };
    };
    const inOrder = (list: CanvasItem[]) =>
      readingOrder(list.map((item) => ({ box: itemBox(item), item }))).map(({ item }) => ({ id: item.id, name: item.name }));
    const entries: { box: Box; entry: ShareEntry }[] = [
      ...branches.map((section) => ({
        box: frameOf(section),
        entry: { kind: "section" as const, id: section.id, title: section.title.trim(), items: inOrder(live.filter((item) => home.get(item.id) === section)) },
      })),
      ...live.filter((item) => !home.has(item.id)).map((item) => ({ box: itemBox(item), entry: { kind: "item" as const, id: item.id, name: item.name } })),
    ];
    return readingOrder(entries).map(({ entry }) => entry);
  }, [items, trash, branches, centres, positions]);

  const share = useCallback(
    async (scope: ShareScope = {}) => {
      setSharing(true);
      try {
        // The file is named for the canvas (and the item or section shared), not its folder, with the day it was made.
        const now = new Date();
        const date = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((n) => String(n).padStart(2, "0")).join("-");
        const title = document.title.replace(/\s*·\s*canvas\s*$/, "").trim() || "canvas";
        const name = `${[title, scope.picked && partName(tree, scope.picked)].filter(Boolean).join(" · ")} ${date}`.replace(/[\\/:*?"<>|]+/g, "-");
        const file = await downloadSharedFile(contents(scope).leaveOut, `${name}.html`, scope.open);
        setOpen(false);
        buttonRef.current?.focus({ preventScroll: true });
        notify(file.missing.length ? `${labels.shared(file.name)}. ${labels.sharedMissing(file.missing)}` : labels.shared(file.name), undefined, file.missing.length > 0);
      } catch (error) {
        const reason = (error instanceof Error ? error.message : String(error)).split("\n")[0].slice(0, 160);
        notify(labels.shareFailed(reason), undefined, true);
      } finally {
        setSharing(false);
      }
    },
    [notify, contents, tree],
  );

  const close = useCallback(() => {
    setOpen(false);
    buttonRef.current?.focus({ preventScroll: true });
  }, []);
  // Like the trash, the share panel closes on a press outside it.
  useEffect(() => {
    if (!open) return;
    const onDown = (event: PointerEvent) => {
      if (event.target instanceof Element && event.target.closest(".canvas-share-popover, .canvas-share-button")) return;
      setOpen(false);
    };
    window.addEventListener("pointerdown", onDown, true);
    return () => window.removeEventListener("pointerdown", onDown, true);
  }, [open]);

  return { sharing, open, setOpen, buttonRef, tree, share, close };
}

/** The file name's part for a pick: one item's name, one whole section's title, or "Selection". */
function partName(tree: ShareEntry[], picked: { items: string[]; sections: string[] }) {
  const all = tree.flatMap((entry) => (entry.kind === "section" ? entry.items : [entry]));
  if (picked.items.length === 1 && picked.sections.length <= 1) return all.find((item) => item.id === picked.items[0])?.name.trim();
  const only = picked.sections.length === 1 ? tree.find((entry) => entry.kind === "section" && entry.id === picked.sections[0]) : undefined;
  if (only?.kind === "section" && only.items.length === picked.items.length) return only.title;
  return labels.shareSelection;
}

/** At the top bar's end, with its word: the one control there that is about other people, so
    it reads first. While the file builds, the icon pulses and the button takes no second click. */
export function ShareButton({
  buttonRef,
  busy,
  open,
  onClick,
}: {
  buttonRef: Ref<HTMLButtonElement>;
  busy: boolean;
  open: boolean;
  onClick: () => void;
}) {
  return (
    <button
      ref={buttonRef}
      type="button"
      className="canvas-button canvas-share-button"
      aria-busy={busy}
      aria-expanded={open}
      aria-label={busy ? labels.sharing : labels.share}
      // No hint while the panel is open: it would sit over the panel's corner.
      data-tip={open ? undefined : busy ? labels.sharing : labels.share}
      onClick={onClick}
    >
      <Icon name="share-2" />
      {labels.shareShort}
    </button>
  );
}

/** A checkbox that can show "some": a section with some of its items checked. */
function Check({ checked, some, label, onChange }: { checked: boolean; some?: boolean; label: string; onChange: (checked: boolean) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = !!some && !checked;
  });
  return <input ref={ref} type="checkbox" aria-label={label} checked={checked} onChange={(event) => onChange(event.currentTarget.checked)} />;
}

/**
 * Before Share downloads the file: what goes in it, as a tree to check. A canvas collects many
 * explorations, and the reader often needs a few of them, from different sections. The tree
 * holds the whole canvas, its titled sections, and their items, in reading order. Sections
 * start folded, so a long canvas still fits; one with only some items checked starts open,
 * to show which.
 *
 * What starts checked is what the person is looking at: the item shown full screen, or what
 * is selected on the canvas (a selected section checks all its items), or else everything.
 * A section goes in with its frame and notes when any of its items is checked. With everything
 * checked, the file is the whole canvas, notes outside sections included.
 */
export function SharePanel({
  tree,
  current,
  selection,
  busy,
  onDownload,
  onClose,
}: {
  tree: ShareEntry[];
  /** From full screen: the item shown, the only one checked at first, since it is what the person is looking at. */
  current?: string;
  /** What was selected on the canvas as the panel opened: keys such as "item:<id>", "section:<id>", "note:<id>". */
  selection: string[];
  busy: boolean;
  onDownload: (scope: ShareScope) => void;
  onClose: () => void;
}) {
  // Item ids, and "section:<id>" for a section with no items, which is checked on its own.
  const everything = useMemo(
    () => tree.flatMap((entry) => (entry.kind === "item" ? [entry.id] : entry.items.length ? entry.items.map((item) => item.id) : [`section:${entry.id}`])),
    [tree],
  );
  const allItems = everything.filter((id) => !id.startsWith("section:"));
  const [checked, setChecked] = useState<Set<string>>(() => {
    if (current) return new Set([current]);
    const picks = selection.filter((key) => key.startsWith("item:") || key.startsWith("section:"));
    if (!picks.length) return new Set(everything);
    const next = new Set<string>();
    for (const key of picks) {
      if (key.startsWith("item:")) next.add(key.slice(5));
      const section = tree.find((entry) => entry.kind === "section" && `section:${entry.id}` === key);
      if (section?.kind !== "section") continue;
      section.items.forEach((item) => next.add(item.id));
      if (!section.items.length) next.add(key);
    }
    return next;
  });
  const [unfolded, setUnfolded] = useState<Set<string>>(
    () =>
      new Set(
        tree.flatMap((entry) =>
          entry.kind === "section" && entry.items.some((item) => checked.has(item.id)) && !entry.items.every((item) => checked.has(item.id)) ? [entry.id] : [],
        ),
      ),
  );
  const toggle = (ids: string[], on: boolean) =>
    setChecked((prev) => {
      const next = new Set(prev);
      for (const id of ids) {
        if (on) next.add(id);
        else next.delete(id);
      }
      return next;
    });
  const fold = (id: string) =>
    setUnfolded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const allChecked = everything.every((id) => checked.has(id));
  const nothing = !everything.some((id) => checked.has(id));
  const count = allItems.filter((id) => checked.has(id)).length;
  const pick = (): ShareScope => {
    // Shared from full screen with only the item shown, the file opens as the person saw it:
    // that item full screen. With more in it, it opens as a canvas, which is what it is then.
    const kept = allItems.filter((id) => checked.has(id));
    const open = current && kept.length === 1 && kept[0] === current ? current : undefined;
    if (allChecked) return open ? { open } : {};
    const sections = tree.flatMap((entry) =>
      entry.kind === "section" && (entry.items.some((item) => checked.has(item.id)) || checked.has(`section:${entry.id}`)) ? [entry.id] : [],
    );
    const notes = selection.filter((key) => key.startsWith("note:")).map((key) => key.slice(5));
    return { picked: { items: kept, sections, notes }, ...(open ? { open } : {}) };
  };
  const downloadRef = useRef<HTMLButtonElement>(null);
  useEffect(() => downloadRef.current?.focus({ preventScroll: true }), []);
  return (
    <div
      className="canvas-share-popover"
      role="dialog"
      aria-label={labels.shareTitle}
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }}
    >
      <div className="canvas-share-head">
        <span className="canvas-share-title">{labels.shareTitle}</span>
        <button type="button" className="canvas-button canvas-icon-button" aria-label={labels.dismiss} onClick={onClose}>
          <Icon name="x" />
        </button>
      </div>
      {/* A tree is worth showing only when there is something to leave out. */}
      {everything.length > 1 && (
        <div className="canvas-share-tree" role="group" aria-label={labels.shareScope}>
          <label className="canvas-share-node">
            <span className="canvas-share-fold" />
            <Check checked={allChecked} some={!nothing} label={labels.shareWhole} onChange={(on) => toggle(on ? everything : [...checked], on)} />
            <span className="canvas-share-name">{labels.shareWhole}</span>
            <span className="canvas-share-count">{labels.shareOf(count, allItems.length)}</span>
          </label>
          {tree.map((entry) => {
            if (entry.kind === "item")
              return (
                <label key={`item:${entry.id}`} className="canvas-share-node" data-level="1">
                  <span className="canvas-share-fold" />
                  <Check checked={checked.has(entry.id)} label={entry.name} onChange={(on) => toggle([entry.id], on)} />
                  <span className="canvas-share-name">{entry.name}</span>
                </label>
              );
            const ids = entry.items.length ? entry.items.map((item) => item.id) : [`section:${entry.id}`];
            const on = ids.every((id) => checked.has(id));
            const some = ids.some((id) => checked.has(id));
            const open = unfolded.has(entry.id);
            const inside = entry.items.filter((item) => checked.has(item.id)).length;
            return (
              <div key={`section:${entry.id}`} role="group" aria-label={entry.title}>
                <div className="canvas-share-node" data-level="1">
                  {entry.items.length > 0 ? (
                    <button
                      type="button"
                      className="canvas-share-fold"
                      aria-expanded={open}
                      aria-label={open ? labels.shareFold(entry.title) : labels.shareUnfold(entry.title)}
                      onClick={() => fold(entry.id)}
                    >
                      <Icon name={open ? "chevron-down" : "chevron-right"} />
                    </button>
                  ) : (
                    <span className="canvas-share-fold" />
                  )}
                  <label className="canvas-share-line">
                    <Check checked={on} some={some} label={entry.title} onChange={(next) => toggle(ids, next)} />
                    <span className="canvas-share-name">{entry.title}</span>
                    <span className="canvas-share-count">
                      {some && !on ? labels.shareOf(inside, entry.items.length) : labels.shareCount(entry.items.length)}
                    </span>
                  </label>
                </div>
                {open &&
                  entry.items.map((item) => (
                    <label key={item.id} className="canvas-share-node" data-level="2">
                      <span className="canvas-share-fold" />
                      <Check checked={checked.has(item.id)} label={item.name} onChange={(next) => toggle([item.id], next)} />
                      <span className="canvas-share-name">{item.name}</span>
                    </label>
                  ))}
              </div>
            );
          })}
        </div>
      )}
      <p className="canvas-share-hint">{labels.shareHint}</p>
      <button
        ref={downloadRef}
        type="button"
        className="canvas-button canvas-button-primary canvas-share-download"
        disabled={busy || nothing}
        aria-busy={busy}
        onClick={() => onDownload(pick())}
      >
        {busy ? labels.sharing : labels.shareDownload}
      </button>
    </div>
  );
}
