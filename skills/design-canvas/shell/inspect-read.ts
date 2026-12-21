// Inspect (prototype, read-only): what a selected element in a preview is made of,
// in the design system's own words. Which of its components the app placed there,
// with the props the app set, and which design tokens the element's styles use.
// A value that is no token is flagged, with the nearest token beside it.
//
// It reads, never writes: the canvas shows the panel (Inspect.tsx) and the agent
// is the only one that changes code. Editing (pick a token or a prop, preview it,
// send it as a change) is the next step and is not built yet.
//
// How it knows:
// - Components: React's dev build records, for every element, the component that
//   rendered it (`_debugOwner`). Walking those owners up to the item's own component,
//   the outermost design-system component on the way is the one the app code placed:
//   a click inside Button's label is about Button, not about FocusRing, which Button
//   renders. Dev builds only; the shared file has no Inspect.
// - Tokens: every public custom property with the design system's prefix found in the
//   page's stylesheets, resolved in the selected element's own context (a scale or
//   color scheme set by an ancestor changes them), then compared with its computed
//   style. Tokens come from the installed package, never from a fixed list.

import { THEME_PATH } from "./channel.ts";
import type { PropType } from "./props-types.ts";

/**
 * A design system, as the canvas's Inspect tool reads it (design-system.ts in a kit). Only
 * `name` and `components` are needed; the rest fits the reading to systems that differ from
 * the defaults, and is best written by the agent that sets the canvas up, from the system's
 * own docs and files.
 */
export type DesignSystem = {
  /** Shown in the panel, such as "Aegis". */
  name: string;
  /** The package's React exports, such as `import * as Aegis from "@legalforce/aegis-react"`. */
  components: Record<string, unknown>;
  /**
   * The package the components come from: its type declarations list each prop's values, and its
   * name the prefix of its tokens. Without one, props come from the `cva(...)` in the app's own
   * source (shadcn/ui).
   */
  package?: string;
  /** The prefix of its token custom properties, such as "--aegis-". Default: the package's name when most custom properties carry it, else any. */
  tokenPrefix?: string;
  /** Token names that contain this, or match it, are private and never shown, such as "-internal-". */
  privateTokens?: string | RegExp;
  /** A token's name as its people write it, from its custom property. Default: without the prefix. */
  tokenLabel?: (property: string) => string;
  /** Which tokens are which kind, by name, where the defaults (KINDS) do not fit the system's naming. */
  tokenKinds?: Partial<Record<TokenKind, RegExp>>;
  /** The attribute its typography styles key on, such as "data-aegis-typography". Without one, type is read as font-size tokens. */
  typographyAttribute?: string;
  /**
   * The system's tokens as a theme object, for a system whose styles carry its values but not
   * their names (MUI without `cssVariables`, styled-components themes): `{ palette: theme.palette,
   * shape: theme.shape, spacing: theme.spacing(1) }`. Each string is a token by its path
   * (`palette.primary.main`); a number is a length in px where its path says so (`shape.borderRadius`).
   * Given, these are the tokens, and custom properties are not read.
   */
  tokens?: Record<string, unknown>;
  /**
   * Each component's props and their values, where its type declarations cannot say: a system
   * that keeps them at runtime (Radix Themes' prop definitions), say. Undefined for a component
   * falls back to the declarations.
   */
  propTypes?: (component: string) => PropType[] | undefined;
};

/** The kinds of token a row offers. Lengths and colors are told apart by value; kinds, by name. */
export type TokenKind = "space" | "radius" | "fontSize" | "text" | "fill" | "border";
/**
 * The names most systems give each kind, matched against a token's name without "--". A system
 * whose names say none of these falls back to every length (or color) for that kind.
 */
const KINDS: Record<TokenKind, RegExp> = {
  space: /(^|[-_.])(space|spacing|spacer|gap|gutter)([-_.]|$)/i,
  radius: /radius|radii|rounded|corner/i,
  fontSize: /font-?size|text-?size|(^|[-_.])text-(2xs|xs|sm|md|base|lg|[2-9]?xl|\d+)$/i,
  text: /foreground|contrast-?text|(^|[-_.])(fg|text|ink|on)([-_.]|$)/i,
  fill: /background|(^|[-_.])(bg|surface|fill|panel|canvas|base)([-_.]|$)/i,
  border: /border|outline|divider|stroke|separator|ring/i,
};
/**
 * Custom properties that are never a design system's tokens: the canvas's own, Tailwind's
 * working values (`--tw-shadow`), and those of one component (a name part in PascalCase, as
 * MUI's `--mui-palette-Tooltip-bg`).
 */
const NOT_TOKENS = /^--(canvas|section|fold|item|tw)-|-[A-Z][a-z]\w*(-|$)/;

/**
 * Where the system's tokens start. Its own `tokenPrefix`, else the package's name when most of
 * the page's custom properties carry it (`--mui-`, `--chakra-`, `--aegis-`): the rest are then a
 * component's working values (MUI's `--variant-containedBg`), not tokens. Else every name.
 */
const detected = new WeakMap<DesignSystem, { sheets: number; prefix: string }>();
function prefixOf(system: DesignSystem) {
  if (system.tokenPrefix !== undefined) return system.tokenPrefix;
  const sheets = document.styleSheets.length;
  let found = detected.get(system);
  if (found?.sheets !== sheets) {
    found = { sheets, prefix: detectPrefix(system) };
    detected.set(system, found);
  }
  return found.prefix;
}
function detectPrefix(system: DesignSystem) {
  const words = (system.package ?? "")
    .toLowerCase()
    .split(/[@/._-]+/)
    .filter((word) => word.length > 2 && !/^(react|core|themes?|components?|design|system|web|lib|js|kit)$/.test(word));
  if (!words.length) return "--";
  const counts = new Map(words.map((word) => [word, 0]));
  let total = 0;
  const walk = (list: CSSRuleList) => {
    for (const rule of Array.from(list)) {
      if (rule instanceof CSSStyleRule) {
        for (let i = 0; i < rule.style.length; i++) {
          const name = rule.style[i]!;
          if (!name.startsWith("--") || NOT_TOKENS.test(name)) continue;
          total++;
          for (const word of words) if (name.startsWith(`--${word}-`)) counts.set(word, counts.get(word)! + 1);
        }
      }
      if ("cssRules" in rule && (rule as CSSGroupingRule).cssRules) walk((rule as CSSGroupingRule).cssRules);
    }
  };
  for (const sheet of Array.from(document.styleSheets)) {
    try {
      walk(sheet.cssRules);
    } catch {
      // Another origin's stylesheet: not this page's tokens.
    }
  }
  const [word, count] = [...counts].sort((a, b) => b[1] - a[1])[0]!;
  return count > 0 && count >= total / 2 ? `--${word}-` : "--";
}

type Fiber = {
  tag: number;
  return: Fiber | null;
  alternate: Fiber | null;
  type: unknown;
  elementType: unknown;
  memoizedProps: Record<string, unknown> | null;
  child: Fiber | null;
  sibling: Fiber | null;
  stateNode: unknown;
  _debugOwner?: Fiber | null;
};

const HOST_COMPONENT = 5;

function fiberOf(element: Element): Fiber | null {
  const key = Object.keys(element).find((name) => name.startsWith("__reactFiber$"));
  return key ? ((element as unknown as Record<string, Fiber>)[key] ?? null) : null;
}

const namesCache = new WeakMap<Record<string, unknown>, Map<unknown, string>>();
/** Export value → its name. Compound parts hung on an export (`Card.Header`) count too. */
function componentNames(system: DesignSystem) {
  let names = namesCache.get(system.components);
  if (names) return names;
  names = new Map();
  for (const [name, value] of Object.entries(system.components)) {
    if (!/^[A-Z]/.test(name) || !value || (typeof value !== "function" && typeof value !== "object")) continue;
    if (!names.has(value)) names.set(value, name);
    for (const [part, sub] of Object.entries(value as Record<string, unknown>)) {
      if (/^[A-Z]/.test(part) && sub && (typeof sub === "function" || typeof sub === "object") && !names.has(sub)) {
        names.set(sub, `${name}.${part}`);
      }
    }
  }
  namesCache.set(system.components, names);
  return names;
}

export type Placed = { name: string; props: Record<string, unknown>; root: Element | null; fiber: unknown };

/**
 * The design-system component the app placed that rendered `element`, if any: the
 * outermost one among the element's owners below the item's own component (`stop`).
 */
export function placedComponent(element: Element, system: DesignSystem, stop: unknown): Placed | null {
  const names = componentNames(system);
  let found: Fiber | null = null;
  let owner = fiberOf(element)?._debugOwner ?? null;
  for (let guard = 0; owner && guard < 80; guard++) {
    if (owner.type === stop || owner.elementType === stop) break;
    if (names.has(owner.type) || names.has(owner.elementType)) found = owner;
    owner = owner._debugOwner ?? null;
  }
  if (!found) return null;
  found = current(found);
  const name = names.get(found.type) ?? names.get(found.elementType)!;
  return { name, props: found.memoizedProps ?? {}, root: hostRoot(found), fiber: found };
}

/**
 * A component's props as they are on screen now. The fiber kept from the selection can be
 * React's other copy after a re-render (a preview, an edit), whose props are a render behind.
 */
export function propsNow(fiber: unknown): Record<string, unknown> {
  return current(fiber as Fiber).memoizedProps ?? {};
}

/**
 * React keeps two copies of each component, the one on screen and the one it works on, and
 * an owner link can point at either. The one on screen is found as React itself finds it
 * (findCurrentFiberUsingSlowPath in react-dom): up the tree in step, then the root says.
 */
function current(fiber: Fiber): Fiber {
  const alternate = fiber.alternate;
  if (!alternate) return fiber;
  let a = fiber;
  let b = alternate;
  for (let guard = 0; guard < 10000; guard++) {
    const parentA = a.return;
    if (!parentA) break;
    const parentB = parentA.alternate;
    if (!parentB) {
      if (!parentA.return) break;
      a = b = parentA.return;
      continue;
    }
    if (parentA.child === parentB.child) {
      for (let child = parentA.child; child; child = child.sibling) {
        if (child === a) return fiber;
        if (child === b) return alternate;
      }
      return fiber;
    }
    if (a.return !== b.return) {
      a = parentA;
      b = parentB;
      continue;
    }
    const inA = (child: Fiber | null): Fiber | null => (child && child !== a && child !== b ? inA(child.sibling) : child);
    const foundA = inA(parentA.child);
    if (foundA) [a, b] = foundA === a ? [parentA, parentB] : [parentB, parentA];
    else {
      const foundB = inA(parentB.child);
      if (!foundB) return fiber;
      [a, b] = foundB === a ? [parentB, parentA] : [parentA, parentB];
    }
  }
  const root = a.stateNode as { current?: Fiber } | null;
  return a.tag === 3 && root?.current !== a ? alternate : fiber;
}

/**
 * The first DOM element a component renders: the box it shows as. In tree order, not only down
 * the first child: a styled component (Emotion, in MUI and Chakra) renders a style helper that
 * shows nothing before its element.
 */
function hostRoot(fiber: Fiber): Element | null {
  let node = fiber.child;
  for (let guard = 0; node && guard < 400; guard++) {
    if (node.tag === HOST_COMPONENT && node.stateNode instanceof Element) return node.stateNode;
    if (node.child) {
      node = node.child;
      continue;
    }
    while (node && !node.sibling) {
      node = node.return;
      if (!node || node === fiber) return null;
    }
    node = node?.sibling ?? null;
  }
  return null;
}

/**
 * What a click on `target` selects: the whole design-system component it is part
 * of, as Figma selects an instance before its layers; anything the app built itself
 * is selected as it is. Arrow Down still reaches a component's own parts.
 */
export function selectable(target: Element, preview: Element, system: DesignSystem, stop: unknown): Element {
  const root = placedComponent(target, system, stop)?.root;
  return root && root !== preview && preview.contains(root) && root.contains(target) ? root : target;
}

/** The element's name in the breadcrumb: its component, or its tag and readable class. */
export function nameOf(element: Element, system: DesignSystem, stop: unknown) {
  const placed = placedComponent(element, system, stop);
  if (placed && placed.root === element) return placed.name;
  const tag = element.tagName.toLowerCase();
  const cls = [...element.classList].map(readableClass).find(Boolean);
  return cls ? `${tag}.${cls}` : tag;
}

// CSS Modules add a hash (`_actions_x7k2p_12` in Vite's dev build); the name a person wrote is inside it.
function readableClass(name: string) {
  const module = /^_?([A-Za-z][\w-]*?)_[A-Za-z0-9]{5}(?:_\d+)?$/.exec(name);
  if (module) return module[1]!;
  // A package's own hashed names, such as `aegis--_VRTG_content`: the last word.
  const hashed = /--_[A-Za-z0-9]+_([A-Za-z][\w-]*)$/.exec(name);
  if (hashed) return hashed[1]!;
  return /^[a-z][\w-]{1,24}$/.test(name) && !/^(css|sc|jsx|emotion)-/.test(name) ? name : "";
}

/** From the element up to the preview: one entry per component, and each plain element. */
export function pathOf(selected: Element, preview: Element, system: DesignSystem, stop: unknown) {
  const path: { element: Element; name: string }[] = [{ element: selected, name: nameOf(selected, system, stop) }];
  for (let at = selected.parentElement, guard = 0; at && at !== preview && preview.contains(at) && guard < 60; guard++) {
    const element = selectable(at, preview, system, stop);
    if (!path.some((entry) => entry.element === element)) path.unshift({ element, name: nameOf(element, system, stop) });
    at = element.parentElement;
  }
  return path;
}

// Props a designer sets. Handlers, children, refs, and DOM plumbing are code, not design.
// Content (placeholder, value) is edited as text, not here.
const HIDDEN_PROPS =
  /^(children|className|style|ref|key|id|as|asChild|nativeButton|tabIndex|role|form|name|htmlFor|placeholder|value|defaultValue|checked|defaultChecked|href|src|alt|title|autoComplete|on[A-Z].*|aria-.*|data-.*)$/;
export function designProps(props: Record<string, unknown>) {
  return Object.entries(props).filter(
    ([name, value]) =>
      !HIDDEN_PROPS.test(name) && (typeof value === "string" || typeof value === "number" || typeof value === "boolean"),
  ) as [string, string | number | boolean][];
}

// --- Tokens -----------------------------------------------------------------------------

/** `rules`: the style rules that use a token, to tell which of several equal tokens the code chose. */
/** Each typography style's font, per place in the page (a scale set by an ancestor changes them). */
const typeFonts = new WeakMap<Element, { key: string; font: Map<string, string> }>();
/** Raw token values already measured: a length in px, a color as computed. */
const measured = { px: new Map<string, number>(), color: new Map<string, string>() };
type TokenSet = { names: string[]; typography: string[]; rules: CSSStyleRule[] };
let tokenCache: { key: string; set: TokenSet } | null = null;

/**
 * The Tailwind theme the app builds with (tailwind-theme.ts), by custom property: the page holds
 * only the values its classes use, and the lists offer the rest too. Empty without Tailwind.
 */
const declaredTheme = new Map<string, string>();
let themeRequest: Promise<void> | null = null;
/** Asks the dev server for the app's Tailwind theme, once. Resolves when it is known. */
export function loadTheme(): Promise<void> {
  themeRequest ??= fetch(THEME_PATH)
    .then((response) => (response.ok ? response.json() : { theme: {} }))
    .then((body: { theme?: Record<string, string> }) => {
      for (const [name, value] of Object.entries(body.theme ?? {})) declaredTheme.set(name, value);
    })
    .catch(() => {});
  return themeRequest;
}
/** A token's value: as the element resolves it, else as the theme declares it (a value no class uses yet). */
const valueOf = (style: CSSStyleDeclaration, name: string) => style.getPropertyValue(name).trim() || declaredTheme.get(name) || "";

/** Every public token name, and every typography style, the page's stylesheets define. */
function tokens(system: DesignSystem): TokenSet {
  if (system.tokens) return themeTokens(system);
  // A stylesheet added or removed (a hot update) can change the set; the count is enough to notice.
  const prefix = prefixOf(system);
  const key = `${prefix}:${document.styleSheets.length}:${declaredTheme.size}`;
  if (tokenCache?.key === key) return tokenCache.set;
  const names = new Set<string>();
  const typography = new Set<string>();
  const rules: CSSStyleRule[] = [];
  const uses = `var(${prefix}`;
  const hidden = system.privateTokens;
  const isPrivate = (name: string) =>
    NOT_TOKENS.test(name) || (typeof hidden === "string" ? !!hidden && name.includes(hidden) : !!hidden && hidden.test(name));
  const attribute = system.typographyAttribute;
  const pattern = attribute ? new RegExp(`\\[${attribute.replace(/[-]/g, "\\-")}=["']?([^"'\\]]+)["']?\\]`, "g") : null;
  const walk = (list: CSSRuleList) => {
    for (const rule of Array.from(list)) {
      if (rule instanceof CSSStyleRule) {
        for (let i = 0; i < rule.style.length; i++) {
          const name = rule.style[i]!;
          if (name.startsWith(prefix) && !isPrivate(name)) names.add(name);
        }
        if (pattern) for (const match of rule.selectorText.matchAll(pattern)) typography.add(match[1]!);
        if (rule.style.cssText.includes(uses)) rules.push(rule);
      }
      if ("cssRules" in rule && (rule as CSSGroupingRule).cssRules) walk((rule as CSSGroupingRule).cssRules);
    }
  };
  for (const sheet of Array.from(document.styleSheets)) {
    try {
      walk(sheet.cssRules);
    } catch {
      // A stylesheet from another origin cannot be read; it holds no tokens of this page.
    }
  }
  // The theme's values no class uses yet. One that only names a token the page has (shadcn/ui's
  // `--color-primary: var(--primary)`) is that token, not a second one.
  for (const [name, value] of declaredTheme) {
    const alias = /^var\((--[\w-]+)\)$/.exec(value)?.[1];
    if (name.startsWith(prefix) && !isPrivate(name) && !(alias && names.has(alias))) names.add(name);
  }
  for (const name of names) {
    const alias = /^var\((--[\w-]+)\)$/.exec(declaredTheme.get(name) ?? "")?.[1];
    if (alias && names.has(alias) && !rules.some((rule) => rule.style.cssText.includes(`var(${name})`))) names.delete(name);
  }
  const set = { names: [...names].sort(), typography: [...typography].sort(), rules };
  tokenCache = { key, set };
  measured.px.clear();
  measured.color.clear();
  return set;
}

/** A theme object's token, by its path: `theme:palette.primary.main`. */
const THEME = "theme:";
/** Each theme token's value, as the system's `tokens` give it. */
const themeValues = new Map<string, string>();
let themeCache: { tokens: Record<string, unknown>; set: TokenSet } | null = null;
// A number is a length only where its path says so: `shape.borderRadius` is, `action.hoverOpacity` is not.
const LENGTH_PATH = /radius|spacing|space|gap|size|width|height/i;
function themeTokens(system: DesignSystem): TokenSet {
  const cached = themeCache;
  if (cached && cached.tokens === system.tokens) return cached.set;
  themeValues.clear();
  const walk = (value: unknown, path: string[], depth: number) => {
    if (depth > 6) return;
    const key = THEME + path.join(".");
    if (typeof value === "string") themeValues.set(key, value);
    else if (typeof value === "number" && LENGTH_PATH.test(path.join("."))) themeValues.set(key, `${value}px`);
    else if (value && typeof value === "object" && !Array.isArray(value))
      for (const [name, inner] of Object.entries(value)) walk(inner, [...path, name], depth + 1);
  };
  walk(system.tokens, [], 0);
  // The typography styles still come from the attribute, when the system has one.
  const typography = system.typographyAttribute ? tokens({ ...system, tokens: undefined }).typography : [];
  const set: TokenSet = { names: [...themeValues.keys()].sort(), typography, rules: [] };
  themeCache = { tokens: system.tokens!, set };
  return set;
}

/**
 * A token's name as its people write it: the system's own form (tokenLabel), or without the
 * prefix. A step of a base unit (see classify) is the unit's name and the step: `spacing 4`.
 */
export const tokenLabel = (name: string, system: DesignSystem): string => {
  const step = /^calc\(var\((--[\w-]+)\) \* ([\d.]+)\)$/.exec(name);
  if (step) return `${tokenLabel(step[1]!, system)} ${step[2]}`;
  if (name.startsWith(THEME)) return DERIVED.get(name) ?? name.slice(THEME.length);
  return DERIVED.get(name) ?? system.tokenLabel?.(name) ?? name.slice(prefixOf(system).length);
};
/** Values made from a token that have no token of their own (see classify), by their names. */
const DERIVED = new Map<string, string>();

export type Value = (
  /** A token: `name` as written in CSS, `token` as shown. `others`: tokens with the same value. */
  | { kind: "token"; name: string; token: string; others: string[]; value: string }
  /** No token has this value. `nearest`: the closest ones, for lengths. */
  | { kind: "off"; value: string; nearest: { token: string; value: string }[] }
  /** Nothing to show: zero, none, or transparent. */
  | { kind: "none" }
) & {
  /** Which side or axis, when a row has more than one value: "↕", "↔", "Top", and so on. */
  side?: string;
  /** The CSS property a change to this value sets: `padding-inline`, `gap`, or "typography" (the attribute). */
  property: string;
};

/** Which tokens a row's values can be: a kind of token, or a typography style (by attribute). */
export type Category = TokenKind | "typography";
/** `common`: the start its kind's token names share, which its fields leave out (see shortName). */
export type Row = { label: string; category: Category; values: Value[]; common?: string };

/**
 * The element's styles that matter, each as tokens. Read-only (`all` false): only what is
 * set, a row for padding only when there is padding. Editable: the rows a designer may set
 * too (padding, margin, radius, fill), at 0 or none. A text row only for an element with text.
 */
export function styleRows(element: Element, preview: Element, system: DesignSystem, all = false): Row[] {
  const { typography, rules } = tokens(system);
  // Which rules match an element is asked again and again (each property, each ancestor, each alias): once per read.
  const matched = new Map<Element, CSSStyleRule[]>();
  const declared = (properties: string[], inherited = false) =>
    declaredTokens(element, properties, rules, prefixOf(system), inherited, matched);
  const style = getComputedStyle(element);
  const kinds = classify(element, system);
  const { space, radius, fontSize } = kinds;
  const kindOf = (kind: TokenKind) => (name: string) => ({ ...KINDS, ...system.tokenKinds })[kind].test(name.slice(2));
  // Typography probes measure styles as the element would see them: under the app's providers,
  // which set scale and color scheme. Beside the preview, not in it: the panel watches the
  // preview for changes, and its own probes must not count as one (each read would start the
  // next, for as long as an element is selected). Added and removed in one go, so React never sees them.
  const probes = document.createElement("div");
  probes.setAttribute(PROBE, "");
  probes.style.cssText = "position:absolute;visibility:hidden;pointer-events:none;inset:0 auto auto 0;contain:strict;width:0;height:0";
  (preview.parentElement ?? preview).append(probes);
  try {
    // Several tokens can have one value. The one the code names comes first, then the
    // one made for this kind of property, then one of the same family as the element's fill
    // (`primary.contrastText` on `primary.main`: a theme without custom properties names
    // nothing), then the plainest name.
    const familyOf = (label: string) => label.split(/[-_.]/).slice(-2, -1)[0];
    const pick = (same: { name: string }[], used: string[], prefer: (name: string) => boolean, shown: string, family?: string): Value => {
      const score = (name: string) =>
        (used.includes(name) ? 0 : 100) +
        (prefer(name) ? 0 : 10) +
        (family && familyOf(tokenLabel(name, system)) !== family ? 3 : 0) +
        // A resting element rarely uses a state's token, even when the values agree.
        (STATES.test(name) ? 5 : 0) +
        (name.includes("default") ? 0 : 1) +
        name.split("-").length / 100;
      const ordered = same.map((t) => t.name).sort((a, b) => score(a) - score(b));
      return {
        kind: "token",
        name: ordered[0]!,
        token: tokenLabel(ordered[0]!, system),
        others: ordered.slice(1).map((name) => tokenLabel(name, system)),
        value: shown,
        property: "",
      };
    };
    const length = (raw: string, scale: typeof space, property: string, used: string[] = []): Value => {
      const value = parseFloat(raw);
      if (!Number.isFinite(value) || Math.abs(value) < 0.5) return { kind: "none", property };
      const same = scale.filter((t) => Math.abs(t.px - value) < 0.5);
      const shown = `${round(value)}px`;
      if (same.length) return { ...pick(same, used, () => true, shown), property };
      // Every token at the smallest distance: 14px is as near to 12px as to 16px.
      const distance = Math.min(...scale.map((t) => Math.abs(t.px - value)));
      const nearest = scale.filter((t) => Math.abs(Math.abs(t.px - value) - distance) < 0.5);
      return { kind: "off", value: shown, nearest: nearest.map((t) => ({ token: tokenLabel(t.name, system), value: `${round(t.px)}px` })), property };
    };
    const paint = (raw: string, prefer: (name: string) => boolean, used: string[], property: string, family?: string): Value => {
      const value = colorOf(raw);
      if (!value || /^rgba\(0, 0, 0, 0\)$|^transparent$/.test(value)) return { kind: "none", property };
      const same = kinds.colors.filter((t) => t.color === value);
      if (same.length) return { ...pick(same, used, prefer, hex(value), family), property };
      return { kind: "off", value: hex(value), nearest: [], property };
    };
    // One value for four equal sides, one per axis for two pairs, else each side (each that is set, read-only).
    const sides = (values: string[], scale: typeof space, base: string, used: string[]): Value[] => {
      const [top, right, bottom, left] = values;
      if (values.every((v) => v === top)) return [length(top!, scale, base, used)];
      if (top === bottom && right === left) {
        return [
          { ...length(top!, scale, `${base}-block`, used), side: "↕" },
          { ...length(right!, scale, `${base}-inline`, used), side: "↔" },
        ];
      }
      return values
        .map((v, i) => ({ ...length(v, scale, `${base}-${SIDES[i]!.toLowerCase()}`, used), side: SIDES[i] }))
        .filter((v) => all || v.kind !== "none");
    };
    const shows = (values: Value[]) => all || values.some((v) => v.kind !== "none");

    const rows: Row[] = [];
    const fill = paint(style.backgroundColor, kindOf("fill"), declared(["background-color", "background"]), "background-color");
    const family = fill.kind === "token" ? familyOf(fill.token) : undefined;
    const hasText =
      element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement || textLooksLike(element, style);
    if (hasText) {
      // Type: a typography style where the system keys them on an attribute, else its font-size tokens.
      if (typography.length) rows.push({ label: "Type", category: "typography", values: [typeStyle(element, style, typography, probes, system)] });
      else if (fontSize.length) rows.push({ label: "Type", category: "fontSize", values: [length(style.fontSize, fontSize, "font-size", declared(["font-size", "font"], true))] });
      rows.push({ label: "Text", category: "text", values: [paint(style.color, kindOf("text"), declared(["color"], true), "color", family)] });
    }
    if (shows([fill])) rows.push({ label: "Fill", category: "fill", values: [fill] });
    if (["Top", "Right", "Bottom", "Left"].some((side) => parseFloat(style.getPropertyValue(`border-${side.toLowerCase()}-width`)) > 0)) {
      const used = declared(["border-color", "border", "border-top-color", "border-top"]);
      rows.push({ label: "Border", category: "border", values: [paint(style.borderTopColor, kindOf("border"), used, "border-color")] });
    }
    // A radius is per corner, not per side or axis: one value, or each corner.
    const radii = [style.borderTopLeftRadius, style.borderTopRightRadius, style.borderBottomRightRadius, style.borderBottomLeftRadius];
    const usedRadius = declared(["border-radius", "border-top-left-radius"]);
    const corners = radii.every((v) => v === radii[0])
      ? [length(radii[0]!, radius, "border-radius", usedRadius)]
      : radii.map((v, i) => ({ ...length(v, radius, `border-${CORNERS[i]!.toLowerCase().replace(" ", "-")}-radius`, usedRadius), side: CORNERS[i] }));
    if (shows(corners)) rows.push({ label: "Radius", category: "radius", values: corners });
    const padding = sides([style.paddingTop, style.paddingRight, style.paddingBottom, style.paddingLeft], space, "padding", declared(PADDING));
    if (shows(padding)) rows.push({ label: "Padding", category: "space", values: padding });
    if (/flex|grid/.test(style.display)) {
      // The gap that applies: between columns in a row, between rows in a column, both in a grid.
      const used = declared(["gap", "row-gap", "column-gap"]);
      const gaps = /grid/.test(style.display)
        ? style.rowGap === style.columnGap
          ? [length(style.columnGap, space, "gap", used)]
          : [
              { ...length(style.rowGap, space, "row-gap", used), side: "↕" },
              { ...length(style.columnGap, space, "column-gap", used), side: "↔" },
            ]
        : [length(style.flexDirection.startsWith("column") ? style.rowGap : style.columnGap, space, "gap", used)];
      if (shows(gaps)) rows.push({ label: "Gap", category: "space", values: gaps });
    }
    const margin = sides([style.marginTop, style.marginRight, style.marginBottom, style.marginLeft], space, "margin", declared(MARGIN));
    if (shows(margin)) rows.push({ label: "Margin", category: "space", values: margin });
    // Each row's kind shares a start in its names (`color.foreground.`), which its fields leave out.
    for (const row of rows) row.common = commonStart(kindList(kinds, row.category).map((t) => tokenLabel(t.name, system)));
    return rows;
  } finally {
    probes.remove();
  }
}

/**
 * The typography style whose font matches the element's: size, weight, and line height.
 * The element's own attribute, or an ancestor's, wins a tie.
 */
const fontOf = (s: CSSStyleDeclaration) => `${s.fontSize}/${s.lineHeight}/${s.fontWeight}`;
/** Every style's font in one style pass (all probes in, then read), remembered for this place in the page. */
function measureTypes(probes: HTMLElement, typography: string[], attribute: string) {
  let fonts = typeFonts.get(probes.parentElement!);
  if (!fonts || fonts.key !== typography.join()) {
    const spans = typography.map((name) => {
      const probe = document.createElement("span");
      probe.setAttribute(attribute, name);
      probe.textContent = "x";
      return probe;
    });
    probes.append(...spans);
    fonts = { key: typography.join(), font: new Map(typography.map((name, i) => [name, fontOf(getComputedStyle(spans[i]!))])) };
    for (const span of spans) span.remove();
    typeFonts.set(probes.parentElement!, fonts);
  }
  return fonts;
}

/**
 * Each typography style's size, line height, and weight ("14/20 · 600") where `element` sits, by
 * style name, for the lists that choose one: the Type row, and a prop whose values are the
 * styles' names (Aegis's Text `variant`). Empty for a system with no typography attribute.
 */
export function typeDetails(element: Element, system: DesignSystem): Record<string, string> {
  const attribute = system.typographyAttribute;
  const typography = attribute ? tokens(system).typography : [];
  if (!attribute || !typography.length) return {};
  let fonts: Map<string, string> | undefined;
  for (let at: Element | null = element; at && !fonts; at = at.parentElement) {
    const found = typeFonts.get(at);
    if (found?.key === typography.join()) fonts = found.font;
  }
  if (!fonts && element.parentElement) {
    // Not read here yet: measure beside the element, under the same providers and scale.
    const probes = document.createElement("div");
    probes.setAttribute(PROBE, "");
    probes.style.cssText = "position:absolute;visibility:hidden;pointer-events:none;width:0;height:0;overflow:hidden";
    element.parentElement.append(probes);
    const holder = document.createElement("div");
    probes.append(holder);
    const measured = measureTypes(holder, typography, attribute);
    probes.remove();
    // Remembered for this place, so the next read finds it on the way up.
    typeFonts.set(element.parentElement, measured);
    fonts = measured.font;
  }
  return Object.fromEntries([...(fonts ?? [])].map(([name, font]) => [name, fontDetail(font)]));
}

function typeStyle(element: Element, style: CSSStyleDeclaration, typography: string[], probes: HTMLElement, system: DesignSystem): Value {
  const attribute = system.typographyAttribute!;
  const mine = fontOf(style);
  const shown = `${round(parseFloat(style.fontSize))}px · ${style.fontWeight}`;
  const fonts = measureTypes(probes, typography, attribute);
  const matches = typography.filter((name) => fonts!.font.get(name) === mine);
  if (!matches.length) return { kind: "off", value: shown, nearest: [], property: "typography" };
  const declared = element.closest(`[${attribute}]`)?.getAttribute(attribute);
  const ordered = declared && matches.includes(declared) ? [declared, ...matches.filter((m) => m !== declared)] : matches;
  return { kind: "token", name: ordered[0]!, token: ordered[0]!, others: ordered.slice(1), value: shown, property: "typography" };
}

const round = (value: number) => Math.round(value * 10) / 10;
/**
 * A typography style's font as a designer reads it: size / line height, then weight, as
 * "14/20 · 600". A line height the style leaves `normal` has no number: "14 · 600".
 */
function fontDetail(font: string) {
  const [size, line, weight] = font.split("/");
  const lineHeight = parseFloat(line ?? "");
  const sized = Number.isFinite(lineHeight) ? `${round(parseFloat(size!))}/${round(lineHeight)}` : `${round(parseFloat(size!))}`;
  return weight ? `${sized} · ${weight}` : sized;
}
/** Marks the probes, so a watcher of the preview can tell their changes from the app's. */
export const PROBE = "data-canvas-probe";
const SIDES = ["Top", "Right", "Bottom", "Left"];
const CORNERS = ["Top left", "Top right", "Bottom right", "Bottom left"];
const STATES = /hover|press|active|focus|disabled|selected|visited|checked/;
const PADDING = ["padding", "padding-top", "padding-right", "padding-bottom", "padding-left", "padding-block", "padding-inline", "padding-block-start", "padding-block-end", "padding-inline-start", "padding-inline-end"];
const MARGIN = PADDING.map((name) => name.replace("padding", "margin"));

/**
 * The tokens the element's own declarations of these properties name: its inline
 * style and the rules that match it. For an inherited property (color) the nearest
 * ancestor that declares it. Only to rank tokens of equal value; the computed value
 * decides whether a token applies at all.
 */
function declaredTokens(
  element: Element,
  properties: string[],
  rules: CSSStyleRule[],
  prefix: string,
  inherited: boolean,
  matched: Map<Element, CSSStyleRule[]>,
) {
  const pattern = /var\((--[\w-]+)/g;
  const matching = (at: Element) => {
    let list = matched.get(at);
    if (!list) {
      list = rules.filter((rule) => {
        try {
          return at.matches(rule.selectorText);
        } catch {
          // A selector this browser cannot match, such as a vendor pseudo-class.
          return false;
        }
      });
      matched.set(at, list);
    }
    return list;
  };
  /**
   * What a declaration names. A component's own variable (`--aegis-internal-…`, MUI's
   * `--variant-containedColor`) is followed to the tokens it is set to.
   */
  const named = (value: string, at: Element, depth: number): string[] =>
    [...value.matchAll(pattern)].flatMap((match) => {
      const name = match[1]!;
      const token = name.startsWith(prefix) ? [name] : [];
      if (depth > 3) return token;
      for (let scope: Element | null = at; scope; scope = scope.parentElement) {
        const own = scope instanceof HTMLElement ? scope.style.getPropertyValue(name) : "";
        const set = own || matching(scope).map((rule) => rule.style.getPropertyValue(name)).filter(Boolean).pop();
        if (set) return [...token, ...named(set, scope, depth + 1)];
      }
      return token;
    });
  for (let at: Element | null = element; at; at = inherited ? at.parentElement : null) {
    const found: string[] = [];
    const values = [
      ...(at instanceof HTMLElement ? [at.style] : []),
      ...matching(at).map((rule) => rule.style),
    ].flatMap((declaration) => properties.map((property) => declaration.getPropertyValue(property)).filter(Boolean));
    for (const value of values) found.push(...named(value, at, 0));
    if (values.length || !inherited) return found;
  }
  return [];
}

/** rgb() as hex, which designers read and type; other color spaces stay as they are. */
function hex(color: string) {
  const match = /^rgba?\((\d+), (\d+), (\d+)(?:, ([\d.]+))?\)$/.exec(color);
  if (!match) return color;
  const [r, g, b] = [match[1], match[2], match[3]].map((n) => Number(n).toString(16).padStart(2, "0"));
  const alpha = match[4] !== undefined && Number(match[4]) < 1 ? ` ${Math.round(Number(match[4]) * 100)}%` : "";
  return `#${r}${g}${b}${alpha}`.toUpperCase();
}

/**
 * Whether the element's text is styled as the element is: its own text, or text in a part
 * that keeps the same font and color (a component's label inside its box, say).
 */
function textLooksLike(element: Element, style: CSSStyleDeclaration) {
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT, {
    acceptNode: (node) => (node.textContent?.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP),
  });
  const text = walker.nextNode();
  if (!text?.parentElement) return false;
  if (text.parentElement === element) return true;
  const inner = getComputedStyle(text.parentElement);
  return inner.fontSize === style.fontSize && inner.fontWeight === style.fontWeight && inner.color === style.color;
}

// --- Token kinds --------------------------------------------------------------------------

/**
 * A token's name without the start every name of its kind shares, where the row already says the
 * kind: `accent.blue.subtle` for `color.foreground.accent.blue.subtle` in Text, `small` for
 * `space.small` in Padding. A bare number (`3` of `space-3`) keeps its whole name. The full name is
 * the field's hint, and what the note for the agent says.
 */
export function shortName(label: string, common = "") {
  const rest = common && label.startsWith(common) ? label.slice(common.length) : "";
  return rest && !/^\d+(\.\d+)?$/.test(rest) ? rest : label;
}

/** The start all the names share, up to a separator (`.`, `-`, `_`): `color.foreground.`, `space-`. */
function commonStart(labels: string[]) {
  if (labels.length < 2) return "";
  let start = labels[0]!;
  for (const label of labels) while (!label.startsWith(start)) start = start.slice(0, -1);
  const cut = Math.max(start.lastIndexOf("."), start.lastIndexOf("-"), start.lastIndexOf("_"));
  return cut > 0 ? start.slice(0, cut + 1) : "";
}

type Length = { name: string; raw: string; px: number };
type Paint = { name: string; raw: string; color: string };
type Kinds = Record<TokenKind, Length[] | Paint[]> & { space: Length[]; radius: Length[]; fontSize: Length[]; text: Paint[]; fill: Paint[]; border: Paint[]; colors: Paint[] };

/**
 * The system's tokens as the element resolves them, sorted into kinds. A token is a color or a
 * length by its value, whatever it is called; its kind, by its name (KINDS, or the system's own
 * tokenKinds). A kind no name says falls back: every color for a color kind, every length that is
 * not a radius or a type size for spacing, every length for radius.
 */
function classify(element: Element, system: DesignSystem): Kinds {
  const { names } = tokens(system);
  const style = getComputedStyle(element);
  const lengths: Length[] = [];
  const colors: Paint[] = [];
  for (const name of names) {
    const raw = name.startsWith(THEME) ? (themeValues.get(name) ?? "") : valueOf(style, name);
    if (!raw) continue;
    const color = colorOf(raw);
    if (color) colors.push({ name, raw, color });
    else {
      const px = pxOf(raw);
      if (Number.isFinite(px)) lengths.push({ name, raw, px });
    }
  }
  const patterns = { ...KINDS, ...system.tokenKinds };
  const says = (t: { name: string }, kind: TokenKind) =>
    patterns[kind].test(t.name.startsWith(THEME) ? tokenLabel(t.name, system) : t.name.slice(2));
  // A length whose name starts with the kind (`space.small`) is the system's own scale; others that
  // only mention it (`button.column.gap`) belong to one component, so they count only when no
  // name starts with it.
  const sized = (kind: TokenKind) => {
    const all = lengths.filter((t) => says(t, kind));
    const leading = all.filter((t) => tokenLabel(t.name, system).search(patterns[kind]) === 0);
    return leading.length ? leading : all;
  };
  let radius = sized("radius");
  // A token named `radius` beside Tailwind's steps only (`radius-md`) is shadcn/ui's base: its
  // theme makes `rounded-sm` to `rounded-xl` from it, and Tailwind keeps a token only for the
  // steps the page uses. The others are made from the base, as the theme makes them.
  const base = radius.find((t) => tokenLabel(t.name, system) === "radius");
  const steps = radius.filter((t) => t !== base);
  if (base && steps.every((t) => /^radius-(xs|sm|md|lg|[2-4]?xl)$/.test(tokenLabel(t.name, system)))) {
    radius = RADII.map(([step, delta]) => {
      const own = steps.find((t) => tokenLabel(t.name, system) === `radius-${step}`);
      if (own) return own;
      const name = `calc(var(${base.name}) ${delta < 0 ? "-" : "+"} ${Math.abs(delta)}px)`;
      DERIVED.set(name, `radius-${step}`);
      return { name, raw: name, px: base.px + delta };
    });
    radius.push(...steps.filter((t) => !radius.includes(t)));
  }
  const fontSize = sized("fontSize");
  let space = sized("space");
  // One spacing token is a base unit (Tailwind's `--spacing`, MUI's `--mui-spacing`): its steps
  // are the scale, as `p-4` or `spacing(2)` write it.
  if (space.length === 1 && /(^|[-_.])(spacing|space|unit)$/i.test(tokenLabel(space[0]!.name, system))) {
    const unit = space[0]!;
    space = STEPS.filter((n) => n * unit.px <= 128).map((n) => {
      // A theme's unit has no custom property to refer to: its value stands in.
      const name = unit.name.startsWith(THEME) ? `calc(${unit.raw} * ${n})` : `calc(var(${unit.name}) * ${n})`;
      if (unit.name.startsWith(THEME)) DERIVED.set(name, `${tokenLabel(unit.name, system)} ${n}`);
      return { name, raw: name, px: n * unit.px };
    });
  }
  const paints = (kind: TokenKind) => {
    const list = colors.filter((t) => says(t, kind));
    // A color named for none of the three (a role, `primary`, `card`; a palette shade, `red-500`)
    // can be a fill and a text color both, as Tailwind's `bg-primary` and `text-primary` are. It
    // follows the colors named for the kind.
    if ((kind === "fill" || kind === "text") && !system.tokenKinds?.[kind]) {
      for (const t of colors) if (!list.includes(t) && !says(t, "text") && !says(t, "fill") && !says(t, "border")) list.push(t);
    }
    return list.length ? list : colors;
  };
  return {
    space: space.length ? space : lengths.filter((t) => !radius.includes(t) && !fontSize.includes(t)),
    radius: radius.length ? radius : lengths,
    fontSize,
    text: paints("text"),
    fill: paints("fill"),
    border: paints("border"),
    colors,
  };
}
/** The steps of a base unit offered for spacing: those Tailwind and MUI scales share. */
const STEPS = [0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4, 5, 6, 7, 8, 9, 10, 11, 12, 14, 16, 20, 24, 28, 32];
/** shadcn/ui's radii, from its theme: `--radius-md: calc(var(--radius) - 2px)` and so on. */
const RADII: [string, number][] = [
  ["sm", -4],
  ["md", -2],
  ["lg", 0],
  ["xl", 4],
];
const kindList = (kinds: Kinds, category: Category): (Length | Paint)[] => (category === "typography" ? [] : kinds[category]);

// Measuring a token's value takes a style pass, and a system has hundreds of tokens: each raw
// value is measured once, on one hidden element outside every preview (its value is already the
// element's own, so the place does not matter), and remembered until the stylesheets change.
let meter: HTMLElement | null = null;
const meterOf = () => {
  if (!meter?.isConnected) {
    meter = document.createElement("div");
    meter.setAttribute(PROBE, "");
    meter.style.cssText = "position:fixed;visibility:hidden;pointer-events:none;inset:0 auto auto 0;width:0;height:0;contain:strict";
    document.body.append(meter);
  }
  return meter;
};
/** A length in px, or NaN for a value that is no length. */
function pxOf(raw: string) {
  if (/^-?[\d.]+px$/.test(raw)) return parseFloat(raw);
  let value = measured.px.get(raw);
  if (value === undefined) {
    const probe = meterOf();
    probe.style.paddingLeft = "";
    probe.style.paddingLeft = raw;
    value = probe.style.paddingLeft ? parseFloat(getComputedStyle(probe).paddingLeft) : NaN;
    probe.style.paddingLeft = "";
    measured.px.set(raw, value);
  }
  return value;
}
/** A color as computed, or "" for a value that is no color. */
function colorOf(raw: string) {
  let value = measured.color.get(raw);
  if (value === undefined) {
    const probe = meterOf();
    probe.style.color = "";
    probe.style.color = raw;
    value = probe.style.color ? getComputedStyle(probe).color : "";
    measured.color.set(raw, value);
  }
  return value;
}

// --- Editing ----------------------------------------------------------------------------

/** `detail`: a length's value, and `px` the same as a number. `swatch`: a color as the element resolves it. */
export type Choice = { value: string; label: string; short?: string; detail?: string; swatch?: string; px?: number };

/**
 * How big a size's name says it is: `xSmall` -2, `small` -1, `medium` 0, `large` 1, `2xl` 3,
 * `x3Small` -4, `semiSmall` -0.5 (half a step toward medium), or a number's own value.
 * `undefined` for any other name.
 */
export function sizeRank(name: string): number | undefined {
  const word = name.toLowerCase().replace(/[-_\s]/g, "");
  if (word && Number.isFinite(Number(word))) return Number(word);
  if (/^(medium|md|m|base|regular|normal|default)$/.test(word)) return 0;
  if (word === "none") return -1000;
  if (word === "full") return 1000;
  if (word.startsWith("semi") && word.length > 4) {
    const rank = sizeRank(word.slice(4));
    return rank === undefined || rank === 0 ? undefined : rank - Math.sign(rank) / 2;
  }
  const size = /^(?:(\d+)x|x(\d+)|(x*))(small|sm|s|large|lg|l)$/.exec(word);
  if (!size) return undefined;
  const steps = 1 + Number(size[1] ?? size[2] ?? size[3]!.length);
  return size[4]!.startsWith("s") ? -steps : steps;
}

/**
 * Biggest first, when every name says a size; else as they were. Lists of sizes read the
 * way the arrow keys go: up is bigger, so the values beside the current one are one step
 * either way (a library's own order can be `small | medium | xSmall`).
 */
export function bySize<T>(items: T[], name: (item: T) => string): T[] {
  const ranks = items.map((item) => sizeRank(name(item)));
  if (ranks.some((rank) => rank === undefined)) return items;
  return items
    .map((item, index) => ({ item, rank: ranks[index]! }))
    .sort((a, b) => b.rank - a.rank)
    .map(({ item }) => item);
}

/**
 * Typography styles by role (`body`, `title`), biggest first in each, a weight
 * (`body.large.bold`) right after its regular one.
 */
function typographyOrder(names: string[]) {
  const keyed = names.map((name) => {
    const parts = name.split(".");
    let at = parts.length - 1;
    while (at >= 0 && sizeRank(parts[at]!) === undefined) at--;
    return at < 0
      ? { name, role: name, rank: 0, rest: "" }
      : { name, role: parts.slice(0, at).join("."), rank: sizeRank(parts[at]!)!, rest: parts.slice(at + 1).join(".") };
  });
  return keyed
    .sort((a, b) => a.role.localeCompare(b.role) || b.rank - a.rank || a.rest.localeCompare(b.rest))
    .map(({ name }) => name);
}

/**
 * What a row can be set to: the tokens of its kind, as the element resolves them, with
 * their values, biggest first for lengths (see bySize). A state's color (hovered, pressed)
 * is left out: it belongs to the component that has the state.
 */
export function choices(element: Element, system: DesignSystem, category: Category): Choice[] {
  if (category === "typography") {
    // Each style's size, line height, and weight beside its name: a name alone ("body.medium")
    // does not say how big it is, and that is what the choice is made on.
    const details = typeDetails(element, system);
    return typographyOrder(tokens(system).typography).map((name) => ({ value: name, label: name, ...(details[name] ? { detail: details[name] } : {}) }));
  }
  const list = kindList(classify(element, system), category).filter((t) => !STATES.test(t.name));
  const common = commonStart(list.map((t) => tokenLabel(t.name, system)));
  return list
    .map((t) => ({ t, label: tokenLabel(t.name, system) }))
    .sort((a, b) => ("px" in a.t && "px" in b.t ? b.t.px - a.t.px : 0))
    .map(({ t, label }) =>
      "px" in t
        ? { value: t.name, label, short: shortName(label, common), detail: `${round(t.px)}px`, px: t.px }
        : { value: t.name, label, short: shortName(label, common), swatch: t.raw },
    );
}

/**
 * Shows a value on the element itself, before the agent writes it: an inline style (a
 * token as `var(...)`, or "" to take it away), or the typography attribute. Returns what
 * was there before, to put back. React leaves inline styles it did not set alone.
 */
export function showStyle(element: Element, property: string, value: string, system: DesignSystem) {
  if (!(element instanceof HTMLElement)) return "";
  if (property === "typography") {
    const attribute = system.typographyAttribute!;
    const before = element.getAttribute(attribute) ?? "";
    if (value) element.setAttribute(attribute, value);
    else element.removeAttribute(attribute);
    return before;
  }
  const before = element.style.getPropertyValue(property);
  // A theme value no class uses has no custom property on the page: its value stands in.
  const css = value.startsWith("--")
    ? getComputedStyle(element).getPropertyValue(value).trim()
      ? `var(${value})`
      : (declaredTheme.get(value) ?? "")
    : value.startsWith(THEME)
      ? (themeValues.get(value) ?? "")
      : value;
  if (css) element.style.setProperty(property, css);
  else element.style.removeProperty(property);
  return before;
}

type Renderer = { overrideProps?: (fiber: unknown, path: string[], value: unknown) => void; overridePropsDeletePath?: (fiber: unknown, path: string[]) => void };
/** React's dev build, as it reported itself to the hook the dev server adds (agent-channel.ts). */
function renderer(): Renderer | undefined {
  const hook = (window as unknown as { __REACT_DEVTOOLS_GLOBAL_HOOK__?: { renderers?: Map<number, Renderer> } }).__REACT_DEVTOOLS_GLOBAL_HOOK__;
  return [...(hook?.renderers?.values() ?? [])].find((r) => typeof r.overrideProps === "function");
}
/** Whether a prop change can be shown before the agent writes it. */
export const canShowProps = () => !!renderer();

/**
 * Shows a prop change on the component, as React DevTools does: the component renders with
 * it until its parent renders again (the agent's change to the code, say). `undefined` takes
 * the prop away, so the component falls back to its default.
 */
export function showProp(fiber: unknown, name: string, value: unknown) {
  const react = renderer();
  if (!react) return false;
  if (value === undefined) react.overridePropsDeletePath?.(fiber, [name]);
  else react.overrideProps?.(fiber, [name], value);
  return true;
}

// --- Items in their own frame ----------------------------------------------------------

/**
 * Everything above that reads or changes an element, as one page has it. A `viewport` item
 * runs in its own frame, with its own React, its own copy of the design system's components,
 * its own style sheets, and its own element classes, so its elements are read with the frame's
 * copy of this module (FrameHost.tsx puts it on the frame's window). Read with the canvas
 * page's copy, no component would match and no change would show.
 */
/**
 * The color each value of a prop stands for, where its values are color names (Aegis's Text
 * `color`: `warning.subtle` is `color.foreground.warning.subtle`), for a swatch beside each in the
 * list. A value matches a color token whose name is it or ends with it. Which kind of color comes
 * first goes by the prop's name: a background or fill prop looks among fills, a border prop
 * among borders, any other among text colors, then the rest. A value with no match, or several
 * equally good ones, gets none.
 */
export function propSwatches(element: Element, system: DesignSystem, prop: string, options: string[]): Record<string, string> {
  const kinds = classify(element, system);
  const order: Paint[][] = /bg|background|fill|surface/i.test(prop)
    ? [kinds.fill, kinds.colors]
    : /border|outline|stroke/i.test(prop)
      ? [kinds.border, kinds.colors]
      : [kinds.text, kinds.fill, kinds.border, kinds.colors];
  // State colors too (`accent.yellow.bold.hovered`): here they are values the prop takes.
  const labelled = order.map((list) => list.map((t) => ({ label: tokenLabel(t.name, system), raw: t.raw })));
  const found: Record<string, string> = {};
  for (const option of options) {
    for (const list of labelled) {
      const hits = list.filter((t) => t.label === option || t.label.endsWith(`.${option}`) || t.label.endsWith(`-${option}`));
      if (!hits.length) continue;
      const best = Math.min(...hits.map((t) => t.label.length));
      const shortest = hits.filter((t) => t.label.length === best);
      if (new Set(shortest.map((t) => t.raw)).size === 1) found[option] = shortest[0]!.raw;
      break;
    }
  }
  return found;
}

export const reader = { placedComponent, propsNow, selectable, nameOf, pathOf, styleRows, choices, typeDetails, propSwatches, showStyle, showProp, loadTheme };
export type Reader = typeof reader;

/** How one preview's elements are read: by which copy of this module, against which system, and the item's own component, where the search for a placed component stops. */
export type InspectScope = { read: Reader; system: DesignSystem; stop: unknown };

/** Where a frame keeps its InspectScope on its window. */
export const FRAME_INSPECT = "__designCanvasInspect";

/**
 * The scope a canvas frame offers. A frame from a kit that does not hand FrameHost its design
 * system still reads styles and tokens, against the canvas page's system; its components are
 * not found.
 */
export function frameScope(frame: HTMLIFrameElement, fallback: DesignSystem): InspectScope | null {
  try {
    const offered = (frame.contentWindow as unknown as Record<string, Partial<InspectScope> | undefined> | null)?.[FRAME_INSPECT];
    if (!offered?.read) return null;
    return { read: offered.read, system: offered.system ?? fallback, stop: offered.stop };
  } catch {
    return null;
  }
}
