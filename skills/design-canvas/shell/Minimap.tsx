// The map under the top-right bar: the whole board, small, with a box for what the view shows. It is for a board larger than the window: to find a version and go there without
// zooming out to look and back in to work, over and over, which a trackpad makes tiring.
//
// When it shows: only while the board, at the zoom the view has now, does not fit in the window.
// Zoomed out far enough to see everything, the map would repeat the view, so it fades away; a
// small board never shows it. It depends on the zoom only, never on the pan, so panning around
// never makes it come and go.
//
// A person can also turn it off, in the zoom menu or with M (Settings.tsx); then it never shows.
//
// Where: hung under the top-right bar, on its right edge and no wider than it, so the canvas keeps
// its controls in two places (tools at the bottom centre, the rest at the
// top right) rather than a third corner. The Inspect panel takes the same column, under the map:
// while it is open the map always shows (fits or not) and keeps its room, `--canvas-minimap-room` on
// the canvas, so the panel holds still while the person zooms instead of jumping up and down as the
// map comes and goes. A person inspecting one element often goes to the same element in another
// version, which is what the map is for.
//
// What it draws: sections as outlines with their names (the words a person looks for), versions
// as blocks, a picked version in the pick's color, notes as small marks. The scale comes from the
// board's bounds, not the view, so the drawing holds still while the view moves; the view's box
// is cut off at the map's edge when the view is beyond the board.
//
// Using it: a click glides the view there (centred), a drag moves the view with the pointer, at
// the map's scale. A drag that starts on the view's box keeps the box where it was grabbed. A
// wheel or a pinch over the map pans or zooms the canvas, as anywhere else. The map is a pointer
// convenience: the keys (1 to fit, Shift + 2 to a selection) do the same, so it is hidden from
// screen readers and takes no focus.
import { type MutableRefObject, useEffect, useLayoutEffect, useRef } from "react";
import type { Bounds, Camera } from "./layout";

export type MapShape = { x: number; y: number; w: number; h: number; name?: string; picked?: boolean };
export type MapPicture = { bounds: Bounds | null; items: MapShape[]; sections: MapShape[]; notes: MapShape[] };

/** The map's widest (never wider than the bar) and tallest, in screen pixels. Small on purpose: it
 *  sits over the board, often over a version a person is using. A section's name still reads at this size. */
const MAX_W = 176;
const MAX_H = 112;
/** Its narrowest, for a tall thin board, so it stays easy to hit. */
const MIN_W = 72;
/** Room around the board inside the map, as a part of its size, so edge items do not touch the frame. */
const PAD = 0.06;
/** A press that moves less than this, in screen pixels, is a click. */
const CLICK_SLOP = 3;

/** Board units to map pixels: `s` per unit, the board point at the map's left (after `dx` px of room) and top. */
type Scale = { s: number; ox: number; oy: number; dx: number; w: number; h: number };

const escape = (text: string) => text.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

export function Minimap({
  read,
  width,
  always = false,
  camera,
  viewportRef,
  paintRef,
  onMove,
}: {
  /** What is on the board now. Read after each render of the canvas, as it measures the items. */
  read: () => MapPicture;
  /** The most width to take, the top-right bar's. */
  width: () => number;
  /** Show whether or not the board fits, and keep the room under the bar (the Inspect panel is open). */
  always?: boolean;
  camera: MutableRefObject<Camera>;
  viewportRef: { readonly current: HTMLElement | null };
  /** Set to the map's per-frame update, which the canvas runs after every camera paint. */
  paintRef: MutableRefObject<() => void>;
  /** Moves the view; `glide` for a click, so the person sees where they went. */
  onMove: (to: Camera, glide: boolean) => void;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const shapesRef = useRef<SVGGElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const scale = useRef<Scale | null>(null);
  const board = useRef<Bounds | null>(null);
  const drawn = useRef("");

  const paint = () => {
    const root = rootRef.current;
    const box = boxRef.current;
    const viewport = viewportRef.current;
    const map = scale.current;
    const bounds = board.current;
    if (!root || !box || !viewport || !map || !bounds) {
      if (root?.hasAttribute("data-shown")) root.removeAttribute("data-shown");
      return;
    }
    const { x, y, z } = camera.current;
    const W = viewport.clientWidth;
    const H = viewport.clientHeight;
    // A little slack, so a fit (which leaves a margin) never shows it.
    const fits = !always && (bounds.maxX - bounds.minX) * z <= W * 1.02 && (bounds.maxY - bounds.minY) * z <= H * 1.02;
    if (fits === root.hasAttribute("data-shown")) {
      if (fits) root.removeAttribute("data-shown");
      else root.setAttribute("data-shown", "");
    }
    const left = (-x / z - map.ox) * map.s + map.dx;
    const top = (-y / z - map.oy) * map.s;
    box.style.transform = `translate(${left}px, ${top}px)`;
    box.style.width = `${(W / z) * map.s}px`;
    box.style.height = `${(H / z) * map.s}px`;
  };
  paintRef.current = paint;

  // Redrawn after each render of the canvas, only when the picture changed: a drag that moves an
  // item renders the canvas, and the map follows it.
  useLayoutEffect(() => {
    const picture = read();
    const shapes = shapesRef.current;
    const root = rootRef.current;
    board.current = picture.bounds;
    if (!picture.bounds || !shapes || !root) {
      scale.current = null;
      paint();
      return;
    }
    const b = picture.bounds;
    const bw = (b.maxX - b.minX) * (1 + PAD * 2);
    const bh = (b.maxY - b.minY) * (1 + PAD * 2);
    // As wide as its drawing and no wider, so it covers no more of the board than it uses: a tall
    // board gets a narrow map, on the bar's right edge. Never wider than the bar above it.
    const most = Math.min(MAX_W, Math.round(width()) || MAX_W);
    const s = Math.min(most / Math.max(1, bw), MAX_H / Math.max(1, bh));
    const w = Math.max(Math.min(MIN_W, most), Math.round(bw * s));
    const map: Scale = { s, ox: b.minX - (b.maxX - b.minX) * PAD, oy: b.minY - (b.maxY - b.minY) * PAD, dx: (w - bw * s) / 2, w, h: Math.round(bh * s) };
    const key = JSON.stringify([map, picture.items, picture.sections, picture.notes]);
    if (key !== drawn.current) {
      drawn.current = key;
      scale.current = map;
      root.style.width = `${map.w}px`;
      root.style.height = `${map.h}px`;
      const at = (shape: MapShape) => {
        const px = (shape.x - map.ox) * s + map.dx;
        const py = (shape.y - map.oy) * s;
        return { px, py, pw: Math.max(1.5, shape.w * s), ph: Math.max(1.5, shape.h * s) };
      };
      // Drawn as one string: a board of a hundred things is a few hundred nodes, set once per change.
      let svg = "";
      let labels = "";
      for (const section of picture.sections) {
        const { px, py, pw, ph } = at(section);
        svg += `<rect class="canvas-minimap-section" x="${px}" y="${py}" width="${pw}" height="${ph}" rx="2" />`;
        // The name inside the outline's top left, cut to its width: it is what a person reads to find
        // a place. Inside, since the gap between two sections is a few pixels on the map; drawn over
        // the versions with a halo in the map's color, so it reads over them.
        if (section.name && pw > 24)
          labels += `<svg x="${px}" y="${py}" width="${pw}" height="12" overflow="hidden"><text class="canvas-minimap-label" x="3" y="9">${escape(section.name)}</text></svg>`;
      }
      for (const note of picture.notes) {
        const { px, py, pw, ph } = at(note);
        svg += `<rect class="canvas-minimap-note" x="${px}" y="${py}" width="${pw}" height="${ph}" rx="1" />`;
      }
      for (const item of picture.items) {
        const { px, py, pw, ph } = at(item);
        svg += `<rect class="canvas-minimap-item"${item.picked ? " data-picked" : ""} x="${px}" y="${py}" width="${pw}" height="${ph}" rx="1">${
          item.name ? `<title>${escape(item.name)}</title>` : ""
        }</rect>`;
      }
      shapes.innerHTML = svg + labels;
    }
    paint();
  });
  // The room the map takes under the bar, for the Inspect panel below it.
  const room = always && scale.current ? scale.current.h + 8 : 0;
  useLayoutEffect(() => {
    const host = rootRef.current?.parentElement;
    if (!host) return;
    host.style.setProperty("--canvas-minimap-room", `${room}px`);
    return () => {
      host.style.removeProperty("--canvas-minimap-room");
    };
  }, [room]);

  // A wheel or a pinch over the map goes to the canvas under it: the map sits outside the canvas's
  // own element, and a pinch there would otherwise zoom the whole page.
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      viewportRef.current?.dispatchEvent(new WheelEvent("wheel", event));
    };
    root.addEventListener("wheel", onWheel, { passive: false });
    return () => root.removeEventListener("wheel", onWheel);
  }, [viewportRef]);

  const press = useRef<{ id: number; sx: number; sy: number; moved: boolean; grab: { x: number; y: number } } | null>(null);
  /** The board point under the pointer. */
  const boardPoint = (clientX: number, clientY: number) => {
    const map = scale.current!;
    const rect = rootRef.current!.getBoundingClientRect();
    return { x: (clientX - rect.left - map.dx) / map.s + map.ox, y: (clientY - rect.top) / map.s + map.oy };
  };
  /** The camera, at the zoom it has, with `centre` in the middle of the view. */
  const centredOn = (centre: { x: number; y: number }): Camera => {
    const viewport = viewportRef.current!;
    const { z } = camera.current;
    return { x: viewport.clientWidth / 2 - centre.x * z, y: viewport.clientHeight / 2 - centre.y * z, z };
  };
  const viewCentre = () => {
    const viewport = viewportRef.current!;
    const { x, y, z } = camera.current;
    return { x: (viewport.clientWidth / 2 - x) / z, y: (viewport.clientHeight / 2 - y) / z };
  };

  return (
    <div
      ref={rootRef}
      className="canvas-minimap"
      aria-hidden="true"
      onPointerDown={(event) => {
        if (event.button !== 0 || !scale.current || !viewportRef.current) return;
        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
        const point = boardPoint(event.clientX, event.clientY);
        const box = boxRef.current!.getBoundingClientRect();
        const onBox = event.clientX >= box.left && event.clientX <= box.right && event.clientY >= box.top && event.clientY <= box.bottom;
        // Grabbing the box keeps the point grabbed under the pointer; anywhere else, the view's centre goes there.
        const centre = viewCentre();
        press.current = { id: event.pointerId, sx: event.clientX, sy: event.clientY, moved: false, grab: onBox ? { x: point.x - centre.x, y: point.y - centre.y } : { x: 0, y: 0 } };
        event.currentTarget.setAttribute("data-dragging", "");
      }}
      onPointerMove={(event) => {
        const current = press.current;
        if (!current || current.id !== event.pointerId) return;
        if (!current.moved && Math.hypot(event.clientX - current.sx, event.clientY - current.sy) < CLICK_SLOP) return;
        current.moved = true;
        const point = boardPoint(event.clientX, event.clientY);
        onMove(centredOn({ x: point.x - current.grab.x, y: point.y - current.grab.y }), false);
      }}
      onPointerUp={(event) => {
        const current = press.current;
        press.current = null;
        event.currentTarget.removeAttribute("data-dragging");
        if (!current || current.moved || current.grab.x || current.grab.y) return;
        onMove(centredOn(boardPoint(event.clientX, event.clientY)), true);
      }}
      onPointerCancel={(event) => {
        press.current = null;
        event.currentTarget.removeAttribute("data-dragging");
      }}
    >
      <svg className="canvas-minimap-shapes" width="100%" height="100%">
        <g ref={shapesRef} />
      </svg>
      <div ref={boxRef} className="canvas-minimap-view" />
    </div>
  );
}
