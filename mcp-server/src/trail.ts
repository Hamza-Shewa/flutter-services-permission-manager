import * as fs from "node:fs";
import * as path from "node:path";
import { z } from "zod";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";

import { scanRouteGraph } from "../../out/features/trail/index.js";
import {
  RouteGraphCache,
  edgeCertainty,
  expandRoutePaths,
  findRoutePaths,
  lookupRoute,
} from "../../out/features/trail/route-paths.js";
import {
  TRAILS_FILE,
  annotateTrails,
  describeInvalidEntries,
  inspectTrails,
  saveTrail,
} from "../../out/features/trail/trail-store.js";
import type { TrailEdge, TrailGraph, TrailRoute, TrailScannerOptions, UnresolvedNavigation } from "../../out/features/trail/types.js";

/** Default size of one answer. About 5,000 tokens: enough for the route list of a 200-screen app. */
export const DEFAULT_MAX_BYTES = 20000;
export const HARD_MAX_BYTES = 200000;
/**
 * Smallest budget an agent may ask for. Below it the fixed part of an answer (the header of a list, one compact row and
 * the note on what was cut) no longer fits a large app's answers without cutting ids or the one row of a page.
 */
export const MIN_MAX_BYTES = 2000;
const DEFAULT_MAX_PATHS = 3;
const MAX_HEADER_DIAGNOSTICS = 10;
const MAX_UNATTRIBUTED_IN_ANSWER = 10;

const scannerShape = {
  excludedGlobs: z.array(z.string()).optional().describe("Project-relative globs of Dart files to leave out of the scan."),
  navigationCallees: z.array(z.string()).optional().describe("Extra method names to treat as navigation calls."),
  refresh: z.boolean().optional().describe("Scan again even though no Dart file changed since the last scan. The graph is otherwise kept per project and rebuilt when a file under lib/ or pubspec.yaml changes."),
};

const budgetShape = {
  maxBytes: z.number().int().min(MIN_MAX_BYTES).max(HARD_MAX_BYTES).optional()
    .describe(`Size limit of the answer in bytes (default ${DEFAULT_MAX_BYTES}, at least ${MIN_MAX_BYTES}, at most ${HARD_MAX_BYTES}). Every answer stays within it. An answer that was cut says so in \`truncated\`: what was left out, and the call that returns the rest (a next \`offset\` for a list, otherwise a larger maxBytes). An item too large for the budget on its own is given in a smaller form or with its long texts and lists shortened (marked "…").`),
};

const SCAN_LISTS = ["routes", "edges", "unattributed", "unresolved", "helpers", "diagnostics"] as const;
type ScanList = typeof SCAN_LISTS[number];

export const scanRoutesSchema = z.object({
  detail: z.enum(["summary", "full"]).optional()
    .describe('`summary` (default): compact rows (a route is id, path, widget; an edge is from, to, navigation, trigger, guards, certainty, file:line). `full`: whole objects with source positions; without `list` or `route` it lists the edges.'),
  list: z.enum(SCAN_LISTS).optional()
    .describe("Which list to page through: routes (default), edges, unattributed (edges with an unknown source screen), unresolved (calls whose destination is computed at runtime), helpers, diagnostics."),
  route: z.string().optional().describe("A route id, path, name or widget class: returns that route with its outgoing and incoming edges."),
  folder: z.string().optional().describe("Project-relative folder, for example lib/pages/login: keeps only the routes declared there, or the edges, unattributed and unresolved calls whose call site is there."),
  offset: z.number().int().min(0).optional().describe("Index of the first item of the list to return (see `page.nextOffset` of the previous answer)."),
  limit: z.number().int().min(1).max(500).optional().describe("At most this many items of the list."),
  ...budgetShape,
  ...scannerShape,
});

export const findRoutePathsSchema = z.object({
  to: z.string().min(1).describe("Target route: id, path (a concrete location such as /user/42 matches /user/:id), name or widget class."),
  from: z.string().optional().describe("Start route; defaults to the app's entry route."),
  maxPaths: z.number().int().min(1).max(20).optional().describe(`How many chains to return, shortest and most certain first (default ${DEFAULT_MAX_PATHS}).`),
  maxDepth: z.number().int().min(1).max(40).optional().describe("Longest chain to consider, in hops (default 14)."),
  includeOverlays: z.boolean().optional().describe("Follow edges through sheets and dialogs (default true)."),
  includeWeakAttribution: z.boolean().optional().describe("Follow edges whose source screen is only a folder-level guess (default true)."),
  detail: z.enum(["compact", "full"]).optional()
    .describe("`compact` (default): per hop from, to, navigation, trigger, guards, certainty and file:line of its most certain edge. `full`: the whole edge objects behind each hop (up to 3)."),
  ...budgetShape,
  ...scannerShape,
});

export const listTrailsSchema = z.object({
  id: z.string().optional().describe("Return only this trail, with its steps (paged by `offset` and `limit`)."),
  offset: z.number().int().min(0).optional().describe("With `id`: index of the first step to return; without: index of the first trail. See `page.nextOffset` of the previous answer."),
  limit: z.number().int().min(1).max(100).optional().describe("At most this many steps (with `id`) or trails (without)."),
  ...budgetShape,
  ...scannerShape,
});

const stepShape = z.object({
  id: z.string().optional(),
  title: z.string(),
  kind: z.enum(["screen", "sheet", "dialog", "action", "decision", "outcome"]),
  route: z.string().optional(),
  source: z.object({ path: z.string(), line: z.number().int().positive().optional() }).optional(),
  condition: z.string().optional(),
  optional: z.boolean().optional(),
  note: z.string().optional(),
  branches: z.array(z.object({ label: z.string(), to: z.string() })).optional(),
});

export const saveTrailSchema = z.object({
  id: z.string().optional().describe("Lowercase letters and digits of any script separated by \"-\". Omit it to derive one from the title; pass the id of a saved trail to replace it."),
  title: z.string(),
  goal: z.string().optional(),
  summary: z.string().optional(),
  steps: z.array(stepShape).min(1),
  ...scannerShape,
});

// ---- answers --------------------------------------------------------------------------------------

type Json = Record<string, unknown>;

/** Compact JSON: indentation alone was a third of the old answers. The answer is first brought within `maxBytes`. */
function reply(value: Json, maxBytes: number, pageLists: PageLists = []): CallToolResult {
  return { content: [{ type: "text", text: JSON.stringify(withinBudget(value, maxBytes, pageLists)) }] };
}

function failure(tool: string, message: string, maxBytes = DEFAULT_MAX_BYTES): CallToolResult {
  return { isError: true, content: [{ type: "text", text: cutText(`${tool}: ${message}`, maxBytes) }] };
}

const CUT_MARK = "…";

/** `text` cut to at most `maxBytes` bytes of UTF-8, never inside a character, marked when cut. */
function cutText(text: string, maxBytes: number): string {
  if (Buffer.byteLength(text) <= maxBytes) {
    return text;
  }
  let kept = "";
  let size = Buffer.byteLength(CUT_MARK);
  for (const character of text) {
    size += Buffer.byteLength(character);
    if (size > maxBytes) {
      break;
    }
    kept += character;
  }
  return `${kept}${CUT_MARK}`;
}

/** Keys whose values name things an agent passes back (ids, routes, places): cut only when nothing else is left. */
const NAMING_KEYS = new Set(["id", "from", "to", "route", "routes", "edgeId", "at", "list", "argument", "query", "file", "path", "matchedBy", "nextOffset"]);
const SHORTEST_CUT_STRING = 24;

interface CutTarget {
  holder: Json | unknown[];
  key: string | number;
  size: number;
  path: string;
}

/**
 * Serialized size of `value`, noting the largest array or string that may be cut in this pass. Pass 0 cuts
 * descriptive texts and lists that are not protected; pass 1 also names; pass 2 also protected lists and a last item.
 */
function largestCut(value: unknown, path: string, naming: boolean, pass: number, protectedLists: Set<string>, best: { target?: CutTarget }, holder?: Json | unknown[], key?: string | number): number {
  if (typeof value === "string") {
    const size = bytes(value);
    const cuttable = [...value].length > SHORTEST_CUT_STRING && (!naming || pass >= 1);
    if (cuttable && holder && key !== undefined && size > (best.target?.size ?? -1)) {
      best.target = { holder, key, size, path };
    }
    return size;
  }
  if (Array.isArray(value)) {
    let size = 2 + Math.max(0, value.length - 1);
    value.forEach((item, index) => {
      size += largestCut(item, `${path}[]`, naming, pass, protectedLists, best, value, index);
    });
    // A page list or the routes of a path keep their items until pass 2: a page with items missing would skip them.
    const cuttable = pass >= 2 ? value.length > 0 : value.length > 1 && !naming && !protectedLists.has(path);
    if (cuttable && holder && key !== undefined && size > (best.target?.size ?? -1)) {
      best.target = { holder, key, size, path };
    }
    return size;
  }
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Json);
    let size = 2 + Math.max(0, entries.length - 1);
    for (const [name, item] of entries) {
      size += bytes(name) + 1 + largestCut(item, path ? `${path}.${name}` : name, NAMING_KEYS.has(name), pass, protectedLists, best, value as Json, name);
    }
    return size;
  }
  return bytes(value);
}

/**
 * Cuts the largest lists (to half their length) and texts (to half, marked "…") of `value` until it serializes within
 * `room` bytes, in the order of the passes of `largestCut`. Returns what was cut, by path, with list lengths.
 */
function shrinkJson(value: Json, room: number, protectedLists: Set<string>): { value: Json; cuts: string[] } {
  const copy = JSON.parse(JSON.stringify(value)) as Json;
  const lists = new Map<string, { from: number; to: number }>();
  const texts = new Set<string>();
  for (let pass = 0; pass < 3; pass++) {
    for (let guard = 0; guard < 5000 && bytes(copy) > room; guard++) {
      const best: { target?: CutTarget } = {};
      largestCut(copy, "", false, pass, protectedLists, best);
      const target = best.target;
      if (!target) {
        break;
      }
      const container = target.holder as Record<string | number, unknown>;
      const current = container[target.key];
      if (Array.isArray(current)) {
        const known = lists.get(target.path);
        lists.set(target.path, { from: known?.from ?? current.length, to: Math.floor(current.length / 2) });
        container[target.key] = current.slice(0, Math.floor(current.length / 2));
      } else if (typeof current === "string") {
        const characters = [...current.endsWith(CUT_MARK) ? current.slice(0, -CUT_MARK.length) : current];
        container[target.key] = `${characters.slice(0, Math.floor(characters.length / 2)).join("")}${CUT_MARK}`;
        texts.add(target.path);
      }
    }
  }
  const cuts = [
    ...[...lists].map(([path, { from, to }]) => path.includes("[]") ? `${path} (shortened)` : `${path} (${to} of ${from} kept)`),
    ...[...texts].filter((path) => !lists.has(path)).map((path) => `${path} (text shortened)`),
  ];
  return { value: copy, cuts };
}

/** Room first kept for the notes that say what was cut; `fitted` corrects it. */
const NOTE_ROOM = 420;

/**
 * Builds an answer whose page is sized by `maxBytes - reserve`, and builds it again with a larger reserve while the
 * whole, notes included, is over `maxBytes` (the page shrinks, at least one item stays). Whatever is still over is
 * then shortened by `withinBudget`.
 */
function fitted(maxBytes: number, build: (reserve: number) => Json): Json {
  let reserve = NOTE_ROOM;
  let answer = build(reserve);
  for (let attempt = 0; attempt < 6 && bytes(answer) > maxBytes; attempt++) {
    reserve += bytes(answer) - maxBytes + 16;
    answer = build(reserve);
  }
  return answer;
}
const MAX_NAMED_CUTS = 4;
/** Longest note `withinBudget` adds; the list of what was cut is shortened to keep it so. */
const NET_NOTE_BYTES = 300;

/** The page lists of an answer, in page order, as paths of keys (`["trails", 0, "steps"]`). */
type PageLists = Array<Array<string | number>>;

function listAt(value: Json, keys: Array<string | number>): unknown[] | undefined {
  let current: unknown = value;
  for (const key of keys) {
    current = current && typeof current === "object" ? (current as Record<string | number, unknown>)[key] : undefined;
  }
  return Array.isArray(current) ? current : undefined;
}

/** After the last pass cut a page list, the page ends where the shown items end, so the next page starts there. */
function repage(before: Json, after: Json, pageLists: PageLists): void {
  const page = after.page as Json | undefined;
  if (!page || typeof page.offset !== "number") {
    return;
  }
  let returned = 0;
  let cut = false;
  for (const keys of pageLists) {
    const original = listAt(before, keys);
    const kept = listAt(after, keys);
    if (!original || !kept) {
      continue;
    }
    if (cut) {
      kept.length = 0;
      continue;
    }
    returned += kept.length;
    cut = kept.length < original.length;
  }
  if (cut) {
    page.returned = returned;
    page.nextOffset = page.offset + returned;
  }
}

/**
 * Brings an answer within `maxBytes`. Lists and pages are cut by the answer builders, which say how to get the rest;
 * what still does not fit is shortened here, and `truncated` names it. The guarantee does not depend on the graph: at
 * worst the answer is the note alone.
 */
function withinBudget(answer: Json, maxBytes: number, pageLists: PageLists = []): Json {
  if (bytes(answer) <= maxBytes) {
    return answer;
  }
  const { truncated, ...rest } = answer;
  // The notes of the builders say how to get the rest of a list: they are kept whole unless they are a third of the budget.
  const earlier = typeof truncated === "string" ? cutText(truncated, Math.floor(maxBytes / 3)) : undefined;
  const protectedLists = new Set(pageLists.map((keys) => keys.map((key) => typeof key === "number" ? "[]" : key).join(".").replace(/\.\[\]/g, "[]")));
  const { value, cuts } = shrinkJson(rest, maxBytes - (earlier ? bytes(earlier) : 0) - NET_NOTE_BYTES - 40, protectedLists);
  repage(rest, value, pageLists);
  const named = cuts.slice(0, MAX_NAMED_CUTS).join(", ") + (cuts.length > MAX_NAMED_CUTS ? ` and ${cuts.length - MAX_NAMED_CUTS} more` : "");
  const note = `Shortened to fit maxBytes ${maxBytes}: ${cutText(named || "the answer", NET_NOTE_BYTES - 130)}. Raise maxBytes (at most ${HARD_MAX_BYTES}) for all of it.`;
  const result: Json = { ...value, truncated: earlier ? `${earlier} ${note}` : note };
  if (bytes(result) <= maxBytes) {
    return result;
  }
  return { truncated: cutText(`The answer does not fit in maxBytes ${maxBytes} even when shortened. ${note}`, maxBytes - 20) };
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function bytes(value: unknown): number {
  return Buffer.byteLength(JSON.stringify(value) ?? "");
}

function budgetOf(args: Json): number {
  const requested = typeof args.maxBytes === "number" ? args.maxBytes : DEFAULT_MAX_BYTES;
  return Math.min(HARD_MAX_BYTES, Math.max(MIN_MAX_BYTES, requested));
}

interface Page<T> {
  shown: T[];
  cutBy?: "maxBytes" | "limit";
  /** The first item is given in its smaller form. */
  smaller?: boolean;
}

/**
 * Items from `offset` on, as many as fit in `room` bytes and `limit` items; always at least one when there is one, so
 * paging moves on. A first item that does not fit is given in its `smaller` form when there is one (the budget then
 * shortens what is still too large, and says so).
 */
function takePage<T>(items: T[], offset: number, limit: number | undefined, room: number, smaller?: (item: T) => T): Page<T> {
  const shown: T[] = [];
  let used = 0;
  for (let index = offset; index < items.length; index++) {
    if (limit !== undefined && shown.length >= limit) {
      return { shown, cutBy: "limit" };
    }
    const size = bytes(items[index]) + 1;
    if (shown.length > 0 && used + size > room) {
      return { shown, cutBy: "maxBytes" };
    }
    const useSmaller = shown.length === 0 && size > room && smaller !== undefined;
    const item = useSmaller ? smaller(items[index]) : items[index];
    shown.push(item);
    used += bytes(item) + 1;
    if (useSmaller) {
      // Nothing more goes on a page whose first item did not fit.
      return index + 1 < items.length ? { shown, cutBy: "maxBytes", smaller: true } : { shown, smaller: true };
    }
  }
  return { shown };
}

function at(source: { path: string; line: number } | undefined): string | undefined {
  return source ? `${source.path}:${source.line}` : undefined;
}

function compactRoute(route: TrailRoute, withFile = false): Json {
  const row: Json = { id: route.id };
  if (route.path) {
    row.path = route.path;
  }
  if (route.widget) {
    row.widget = route.widget;
  }
  if (route.kind === "overlay") {
    row.kind = "overlay";
  }
  // What tells a route apart from a plain screen: the route name it is shown under, the shell around it, the tabs
  // of a shell, and the files that could hold its widget when the imports do not decide.
  if (route.shownAs?.length) {
    row.shownAs = route.shownAs;
  }
  if (route.shell) {
    row.shell = route.shell;
  }
  if (route.tabs?.length) {
    row.tabs = route.tabs;
  }
  if (route.widgetCandidates?.length) {
    row.widgetCandidates = route.widgetCandidates;
  }
  const file = withFile ? at(route.widgetSource ?? route.source) : undefined;
  if (file) {
    row.file = file;
  }
  return row;
}

/** One line of evidence for an edge: where it goes, what triggers it, under which conditions, how sure, and where it is. */
function compactEdge(edge: TrailEdge): Json {
  const row: Json = {
    id: edge.id,
    from: edge.from,
    to: edge.to,
    navigation: edge.navigation,
    trigger: edge.trigger,
    guards: edge.guards,
    certainty: edgeCertainty(edge),
    attribution: edge.attribution,
    at: at(edge.source),
  };
  if (edge.from === null && edge.fromCandidates?.length) {
    row.fromCandidates = edge.fromCandidates;
  }
  Object.assign(row, doubtOf(edge));
  return row;
}

/** Why an edge is not to be taken at face value: the reason of an ambiguous one, and the callback it runs in. */
function doubtOf(edge: TrailEdge | undefined): Json {
  const doubt: Json = {};
  if (edge?.reason && edgeCertainty(edge) === "ambiguous") {
    doubt.reason = edge.reason;
  }
  if (edge?.via) {
    doubt.via = edge.via;
  }
  return doubt;
}

function compactUnresolved(call: UnresolvedNavigation): Json {
  const row: Json = { callee: call.callee, expression: call.expression, at: at(call.source) };
  if (call.owner) {
    row.owner = call.owner;
  }
  if (call.reason) {
    row.reason = call.reason;
  }
  return row;
}

function inFolder(file: string | undefined, folder: string): boolean {
  return !!file && (file === folder || file.startsWith(`${folder}/`));
}

function normalizeFolder(value: unknown): string | undefined {
  if (typeof value !== "string" || !value.trim()) {
    return undefined;
  }
  return value.trim().replace(/\\/g, "/").replace(/^\.\//, "").replace(/\/+$/, "");
}

function cutNote(list: string, offset: number, returned: number, total: number, cutBy: "maxBytes" | "limit", maxBytes: number): string {
  const range = returned ? `${offset}-${offset + returned - 1}` : "none";
  const more = cutBy === "maxBytes"
    ? ` (cut at maxBytes ${maxBytes}); call again with offset: ${offset + returned} for the rest, or raise maxBytes (at most ${HARD_MAX_BYTES})`
    : `; call again with offset: ${offset + returned} for the rest`;
  return `Showing ${list} ${range} of ${total}${more}.`;
}

function smallerNote(offset: number, maxBytes: number): string {
  return `Item ${offset} is given as its compact row: in full it does not fit maxBytes ${maxBytes}; raise maxBytes for it.`;
}

export interface ScanMeta {
  cache?: "hit" | "scanned";
  warnings?: string[];
}

/** Parts of the `scan_routes` header that give way, in this order, when the budget is small. */
const DROPPABLE_HEADER = ["hint", "diagnostics", "navigationStyles", "routers", "frameworks", "projectRoot", "generatedAt", "totals", "lists"] as const;

/** The `scan_routes` answer for a graph. Separate from the scan so its size can be measured on a saved graph. */
export function scanRoutesAnswer(graph: TrailGraph, args: Json, meta: ScanMeta = {}): CallToolResult {
  const maxBytes = budgetOf(args);
  const full = args.detail === "full";
  const offset = typeof args.offset === "number" ? args.offset : 0;
  const limit = typeof args.limit === "number" ? args.limit : undefined;
  const folder = normalizeFolder(args.folder);
  const unattributed = graph.edges.filter((edge) => edge.from === null);
  const answer: Json = {};
  if (meta.cache) {
    answer.cache = meta.cache;
  }
  if (meta.warnings?.length) {
    answer.warnings = meta.warnings;
  }

  const focus = typeof args.route === "string" && args.route.trim() ? args.route.trim() : undefined;
  if (focus !== undefined) {
    const lookup = lookupRoute(graph, focus);
    if (lookup.status === "none") {
      return failure("scan_routes", `argument \`route\`: no route matches "${focus}". Call scan_routes without \`route\` for the route ids.`, maxBytes);
    }
    if (lookup.status === "ambiguous") {
      return reply({
        ...answer,
        ambiguous: { argument: "route", query: focus, matchedBy: lookup.matchedBy, total: lookup.total, candidates: lookup.candidates },
        hint: "Several routes match; call again with the id of one of the candidates.",
      }, maxBytes);
    }
    const id = lookup.route.id;
    const outgoing = graph.edges.filter((edge) => edge.from === id);
    const incoming = graph.edges.filter((edge) => edge.to === id && edge.from !== id);
    const all = [...outgoing, ...incoming];
    // The whole route object while it leaves most of the budget to the edges; its compact row otherwise.
    const wholeRoute = bytes(lookup.route) <= maxBytes / 4;
    answer.route = wholeRoute ? lookup.route : compactRoute(lookup.route, true);
    answer.matchedBy = lookup.matchedBy;
    answer.counts = { outgoing: outgoing.length, incoming: incoming.length, incomingWithoutSource: incoming.filter((edge) => edge.from === null).length };
    const rows = all.map((edge, index) => ({ index, row: full ? edge as unknown as Json : compactEdge(edge) }));
    const base = answer;
    return reply(fitted(maxBytes, (reserve) => {
      const answer: Json = { ...base };
      const page = takePage(rows, offset, limit, maxBytes - bytes(answer) - reserve, (item) => ({ index: item.index, row: compactEdge(all[item.index]) }));
      const shown = new Set(page.shown.map((item) => item.index));
      answer.outgoing = page.shown.filter((item) => item.index < outgoing.length).map((item) => item.row);
      answer.incoming = page.shown.filter((item) => item.index >= outgoing.length).map((item) => item.row);
      answer.page = { list: "edges", offset, returned: shown.size, total: all.length, ...(page.cutBy ? { nextOffset: offset + shown.size } : {}) };
      const notes: string[] = [];
      if (!wholeRoute) {
        notes.push(`\`route\` is its compact row: the whole route object takes more than a quarter of maxBytes ${maxBytes}; raise maxBytes for it.`);
      }
      if (page.smaller) {
        notes.push(smallerNote(offset, maxBytes));
      }
      if (page.cutBy) {
        notes.push(cutNote("edges of this route (outgoing first)", offset, shown.size, all.length, page.cutBy, maxBytes));
      }
      if (notes.length) {
        answer.truncated = notes.join(" ");
      }
      return answer;
    }), maxBytes, [["outgoing"], ["incoming"]]);
  }

  const list: ScanList = (SCAN_LISTS as readonly string[]).includes(String(args.list)) ? args.list as ScanList : full ? "edges" : "routes";
  let items: unknown[];
  let compactOf: ((item: unknown) => unknown) | undefined;
  switch (list) {
    case "routes":
      items = graph.routes
        .filter((route) => !folder || inFolder(route.widgetSource?.path, folder) || inFolder(route.source?.path, folder))
        .map((route) => full ? route : compactRoute(route, !!folder));
      compactOf = full ? (route) => compactRoute(route as TrailRoute, true) : undefined;
      break;
    case "edges":
      items = graph.edges.filter((edge) => !folder || inFolder(edge.source?.path, folder)).map((edge) => full ? edge : compactEdge(edge));
      compactOf = full ? (edge) => compactEdge(edge as TrailEdge) : undefined;
      break;
    case "unattributed":
      items = unattributed.filter((edge) => !folder || inFolder(edge.source?.path, folder)).map((edge) => full ? edge : compactEdge(edge));
      compactOf = full ? (edge) => compactEdge(edge as TrailEdge) : undefined;
      break;
    case "unresolved":
      items = graph.unresolvedNavigation.filter((call) => !folder || inFolder(call.source?.path, folder)).map((call) => full ? call : compactUnresolved(call));
      compactOf = full ? (call) => compactUnresolved(call as UnresolvedNavigation) : undefined;
      break;
    case "helpers":
      items = graph.navigationHelpers;
      break;
    default:
      items = graph.diagnostics.filter((diagnostic) => !folder || inFolder(diagnostic.path, folder));
  }

  const dropped: string[] = [];
  if (offset === 0) {
    answer.projectRoot = graph.projectRoot;
    answer.generatedAt = graph.generatedAt;
    answer.totals = graph.totals;
    answer.frameworks = graph.frameworks;
    answer.routers = graph.routers;
    answer.entry = graph.entry;
    if (graph.navigationStyles?.length) {
      answer.navigationStyles = graph.navigationStyles;
    }
    if (list !== "diagnostics") {
      answer.diagnostics = graph.diagnostics.slice(0, MAX_HEADER_DIAGNOSTICS);
    }
    answer.lists = {
      routes: graph.routes.length,
      edges: graph.edges.length,
      unattributed: unattributed.length,
      unresolved: graph.unresolvedNavigation.length,
      helpers: graph.navigationHelpers.length,
      diagnostics: graph.diagnostics.length,
    };
    answer.hint = "Rows are compact. `route` returns one route with its edges; `list` pages through another list; `folder` filters by source folder; `detail: \"full\"` returns whole objects with source positions.";
    // A small budget goes to the list first: the descriptive parts of the header give way, and the answer says so.
    for (const key of DROPPABLE_HEADER) {
      if (bytes(answer) <= maxBytes / 4) {
        break;
      }
      if (key in answer) {
        delete answer[key];
        if (key !== "hint") {
          dropped.push(key);
        }
      }
    }
  }
  const base = answer;
  return reply(fitted(maxBytes, (reserve) => {
    const answer: Json = { ...base };
    const page = takePage(items, offset, limit, maxBytes - bytes(answer) - reserve, compactOf);
    answer[list] = page.shown;
    answer.page = { list, offset, returned: page.shown.length, total: items.length, ...(page.cutBy ? { nextOffset: offset + page.shown.length } : {}) };
    const notes: string[] = [];
    if (page.smaller) {
      notes.push(smallerNote(offset, maxBytes));
    }
    if (page.cutBy) {
      notes.push(cutNote(list, offset, page.shown.length, items.length, page.cutBy, maxBytes));
    }
    if (dropped.length) {
      notes.push(`Left out of the header to fit maxBytes ${maxBytes}: ${dropped.join(", ")}${dropped.includes("diagnostics") ? ' (list: "diagnostics" pages through them)' : ""}.`);
    }
    if (notes.length) {
      answer.truncated = notes.join(" ");
    }
    return answer;
  }), maxBytes, [[list]]);
}

/** A path in its smallest useful form: the routes and, per hop (from `routes[i]` to `routes[i + 1]`), its certainty and where its most certain call is. */
function minimalPath(routePath: Json): Json {
  const hops = (routePath.hops as Json[]).map((hop) => ({ certainty: hop.certainty, at: hop.at }));
  return { routes: routePath.routes, certainty: routePath.certainty, weakestAttribution: routePath.weakestAttribution, hops, cut: true };
}

/** The `find_route_paths` answer for a graph. */
export function findRoutePathsAnswer(graph: TrailGraph, args: Json, meta: ScanMeta = {}): CallToolResult {
  const maxBytes = budgetOf(args);
  const full = args.detail === "full";
  const result = findRoutePaths(graph, {
    to: String(args.to ?? ""),
    from: typeof args.from === "string" && args.from.trim() ? args.from : undefined,
    maxPaths: typeof args.maxPaths === "number" ? args.maxPaths : DEFAULT_MAX_PATHS,
    maxDepth: typeof args.maxDepth === "number" ? args.maxDepth : undefined,
    includeOverlays: typeof args.includeOverlays === "boolean" ? args.includeOverlays : undefined,
    includeWeakAttribution: typeof args.includeWeakAttribution === "boolean" ? args.includeWeakAttribution : undefined,
  });
  const answer: Json = {};
  if (meta.cache) {
    answer.cache = meta.cache;
  }
  if (meta.warnings?.length) {
    answer.warnings = meta.warnings;
  }
  const argument = result.errorArgument ?? "to";
  if (result.errorKind === "ambiguous") {
    const candidates = result.ambiguous ?? [];
    return reply({
      ...answer,
      ambiguous: { argument, query: String(args[argument] ?? ""), total: result.ambiguousTotal ?? candidates.length, candidates },
      hint: `Several routes match \`${argument}\`; call again with the id of one of the candidates.`,
    }, maxBytes);
  }
  if (result.error) {
    return failure("find_route_paths", `argument \`${argument}\`: ${result.error}${result.errorKind === "not-found" ? " Call scan_routes for the route ids." : ""}`, maxBytes);
  }

  answer.from = result.from.map((route) => route.id);
  answer.to = result.to?.id;
  const expanded = expandRoutePaths(graph, result);
  const compactHop = (hop: typeof expanded.paths[number]["hops"][number]): Json => {
    const best = hop.edges[0];
    const row: Json = {
      from: hop.from,
      to: hop.to,
      navigation: best?.navigation,
      trigger: best?.trigger,
      guards: best?.guards ?? [],
      certainty: hop.certainty,
      at: at(best?.source),
    };
    // A shell's own call, usable from the tab it is on screen around.
    if (best?.from && best.from !== hop.from) {
      row.through = best.from;
    }
    Object.assign(row, doubtOf(best));
    const others = hop.edges.length - 1 + (hop.moreEdges ?? 0);
    if (others > 0) {
      row.otherEdges = others;
    }
    return row;
  };
  const shaped = (routePath: typeof expanded.paths[number], whole: boolean): Json => ({
    routes: routePath.routes,
    certainty: routePath.certainty,
    weakestAttribution: routePath.weakestAttribution,
    hops: routePath.hops.map((hop) => whole ? hop as unknown as Json : compactHop(hop)),
  });
  const paths = expanded.paths.map((routePath, index) => ({ index, value: shaped(routePath, full) }));
  if (!full && paths.some((routePath) => (routePath.value.hops as Json[]).some((hop) => "otherEdges" in hop))) {
    answer.hint = "`otherEdges` counts further calls behind a hop; detail: \"full\" or scan_routes with `route` lists them.";
  }
  const base = answer;
  return reply(fitted(maxBytes, (reserve) => {
    const answer: Json = { ...base };
    const notes: string[] = [];
    // The paths are the answer: they get the budget first, then the calls without a source, then the explanation.
    const room = maxBytes - bytes(answer) - reserve;
    const page = takePage(paths, 0, undefined, room, (item) => {
      const compact = shaped(expanded.paths[item.index], false);
      return { index: item.index, value: bytes(compact) <= room ? compact : minimalPath(compact) };
    });
    answer.paths = page.shown.map((item) => item.value);
    if (page.shown.some((item) => item.value.cut === true)) {
      notes.push(`Path 1 is given as its routes and, per hop, its certainty and place only (\`cut: true\`; hop i goes from routes[i] to routes[i + 1]): it does not fit maxBytes ${maxBytes} otherwise; raise maxBytes for its hops in full.`);
    } else if (page.smaller) {
      notes.push(`Path 1 is given in compact form: in full it does not fit maxBytes ${maxBytes}.`);
    }
    if (page.cutBy) {
      answer.pathsFound = paths.length;
      notes.push(`${page.shown.length} of ${paths.length} paths shown (cut at maxBytes ${maxBytes}); raise maxBytes (at most ${HARD_MAX_BYTES})${full ? ' or drop detail: "full"' : ""} for the rest.`);
    }
    if (result.unattributedIntoTarget.length) {
      const rows = result.unattributedIntoTarget.slice(0, MAX_UNATTRIBUTED_IN_ANSWER).map(compactEdge);
      const left = maxBytes - bytes(answer) - reserve - (result.noPath ? Math.min(bytes(result.noPath), maxBytes / 3) : 0);
      const shown = takePage(rows, 0, undefined, left).shown;
      // At least one row only when it fits: the paths come first.
      answer.unattributedIntoTarget = bytes(shown) <= left ? shown : [];
      const listed = (answer.unattributedIntoTarget as Json[]).length;
      if (listed < result.unattributedIntoTarget.length) {
        answer.unattributedIntoTargetTotal = result.unattributedIntoTarget.length;
        notes.push(`${listed} of ${result.unattributedIntoTarget.length} calls without a source screen into the target are listed; scan_routes with route: "${result.to?.id}" pages through all of them.`);
      }
    }
    if (result.noPath) {
      answer.noPath = result.noPath;
    }
    if (result.truncated) {
      notes.push("The search stopped at its work limit; more paths may exist. Narrow it with `from` or a smaller maxDepth.");
    }
    if (notes.length) {
      answer.truncated = notes.join(" ");
    }
    return answer;
  }), maxBytes, [["paths"]]);
}

// ---- scanning ---------------------------------------------------------------------------------------

/** One graph per project root and scanner options, rebuilt when a Dart file or pubspec.yaml changes. */
const graphCache = new RouteGraphCache(scanRouteGraph);

function stringList(value: unknown): string[] | undefined {
  return Array.isArray(value) && value.every((item) => typeof item === "string") ? value as string[] : undefined;
}

function optionsFrom(args: Json, warnings: string[]): TrailScannerOptions {
  let defaults: TrailScannerOptions = {};
  const fromEnvironment = process.env.FCM_TRAIL_OPTIONS;
  if (fromEnvironment) {
    try {
      const parsed = JSON.parse(fromEnvironment) as Json | null;
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        throw new Error("not an object");
      }
      defaults = { excludedGlobs: stringList(parsed.excludedGlobs), navigationCallees: stringList(parsed.navigationCallees) };
    } catch {
      warnings.push('The FCM_TRAIL_OPTIONS environment variable is not a JSON object like {"excludedGlobs":[],"navigationCallees":[]}; it was ignored.');
    }
  }
  return {
    excludedGlobs: stringList(args.excludedGlobs) ?? defaults.excludedGlobs,
    navigationCallees: stringList(args.navigationCallees) ?? defaults.navigationCallees,
  };
}

class ToolError extends Error {}

async function graphFor(root: string, args: Json): Promise<{ graph: TrailGraph; meta: ScanMeta }> {
  const lib = path.join(root, "lib");
  if (!fs.existsSync(lib)) {
    throw new ToolError(`there is no ${lib}, so there are no Dart files to scan. The project root is ${root} (from --project, FCM_MCP_PROJECT or the folder the server was started in).`);
  }
  const warnings: string[] = [];
  const options = optionsFrom(args, warnings);
  try {
    const { graph, cached } = await graphCache.get(root, options, { refresh: args.refresh === true });
    return { graph, meta: { cache: cached ? "hit" : "scanned", warnings } };
  } catch (error) {
    throw new ToolError(`the route scan of ${root} failed: ${errorText(error)}`);
  }
}

async function run(tool: string, maxBytes: number, action: () => Promise<CallToolResult>): Promise<CallToolResult> {
  try {
    return await action();
  } catch (error) {
    return failure(tool, errorText(error), maxBytes);
  }
}

export async function scanRoutesTool(root: string, args: Json): Promise<CallToolResult> {
  return run("scan_routes", budgetOf(args), async () => {
    const { graph, meta } = await graphFor(root, args);
    return scanRoutesAnswer(graph, args, meta);
  });
}

export async function findRoutePathsTool(root: string, args: Json): Promise<CallToolResult> {
  return run("find_route_paths", budgetOf(args), async () => {
    const { graph, meta } = await graphFor(root, args);
    return findRoutePathsAnswer(graph, args, meta);
  });
}

export async function listTrailsTool(root: string, args: Json): Promise<CallToolResult> {
  const maxBytes = budgetOf(args);
  return run("list_trails", maxBytes, async () => {
    const { graph, meta } = await graphFor(root, args);
    // Throws, naming the file, when it cannot be read at all; entries that are not trails are reported below.
    const report = inspectTrails(root);
    const trails = annotateTrails(root, report.trails, graph);
    const offset = typeof args.offset === "number" ? args.offset : 0;
    const limit = typeof args.limit === "number" ? args.limit : undefined;
    const answer: Json = { file: TRAILS_FILE, total: trails.length };
    if (meta.warnings?.length) {
      answer.warnings = meta.warnings;
    }
    if (report.invalid.length) {
      answer.invalidEntries = report.invalid;
      answer.warning = `${describeInvalidEntries(report.invalid)} They are not listed, and save_trail will not write until they are fixed or removed by hand.`;
    }
    const wanted = typeof args.id === "string" && args.id.trim() ? args.id.trim() : undefined;
    if (wanted !== undefined) {
      const trail = trails.find((candidate) => candidate.id === wanted);
      if (!trail) {
        return failure("list_trails", `argument \`id\`: ${TRAILS_FILE} has no trail "${wanted}". Saved ids: ${trails.map((candidate) => candidate.id).slice(0, 30).join(", ") || "none"}.`, maxBytes);
      }
      // One trail, its steps paged: a trail of 80 long steps is far larger than a small budget.
      const { steps, ...head } = trail;
      const base = answer;
      return reply(fitted(maxBytes, (reserve) => {
        const answer: Json = { ...base };
        const entry: Json = { ...head, steps: [] };
        answer.trails = [entry];
        const page = takePage(steps as unknown[], offset, limit, maxBytes - bytes(answer) - reserve);
        entry.steps = page.shown;
        answer.page = { list: "steps", offset, returned: page.shown.length, total: steps.length, ...(page.cutBy ? { nextOffset: offset + page.shown.length } : {}) };
        if (page.cutBy) {
          answer.truncated = `${cutNote("steps", offset, page.shown.length, steps.length, page.cutBy, maxBytes).replace("call again with", `call again with id: "${trail.id}" and`)}`;
        }
        return answer;
      }), maxBytes, [["trails", 0, "steps"]]);
    }
    // Whole trails while they fit, the others of the page by header; the headers themselves are paged.
    const header = (trail: typeof trails[number]): Json => ({ id: trail.id, title: trail.title, steps: trail.steps.length, issues: trail.issues.length, updatedAt: trail.updatedAt });
    const base = answer;
    return reply(fitted(maxBytes, (reserve) => {
      const answer: Json = { ...base };
      const room = maxBytes - bytes(answer) - reserve;
      const page = takePage(trails.map(header), offset, limit, room);
      let spare = room - bytes(page.shown);
      const headed: string[] = [];
      answer.trails = page.shown.map((row, index) => {
        const trail = trails[offset + index];
        const extra = bytes(trail) - bytes(row);
        if (extra <= spare) {
          spare -= extra;
          return trail;
        }
        headed.push(trail.id);
        return row;
      });
      answer.page = { list: "trails", offset, returned: page.shown.length, total: trails.length, ...(page.cutBy ? { nextOffset: offset + page.shown.length } : {}) };
      const notes: string[] = [];
      if (page.cutBy) {
        notes.push(cutNote("trails", offset, page.shown.length, trails.length, page.cutBy, maxBytes));
      }
      if (headed.length) {
        notes.push(`${headed.length} of ${page.shown.length} trails here are listed by header only (cut at maxBytes ${maxBytes}): \`steps\` and \`issues\` are counts there. Call list_trails with id: "${headed[0]}" for one trail in full, or raise maxBytes (at most ${HARD_MAX_BYTES}).`);
      }
      if (notes.length) {
        answer.truncated = notes.join(" ");
      }
      return answer;
    }), maxBytes, [["trails"]]);
  });
}

export async function saveTrailTool(root: string, args: Json): Promise<CallToolResult> {
  return run("save_trail", DEFAULT_MAX_BYTES, async () => {
    const { excludedGlobs, navigationCallees, refresh, ...trail } = args;
    const { graph, meta } = await graphFor(root, { excludedGlobs, navigationCallees, refresh });
    // The only write of the Trail tools: `saveTrail` puts it in `<root>/.flutter-config-manager/trails.json`, where
    // `root` is the server's project and nothing in `args` can change it, and refuses a link that leaves the project.
    const saved = saveTrail(root, trail, graph);
    const answer: Json = { file: saved.file, created: saved.created, id: saved.trail.id, steps: saved.trail.steps.length, warnings: [...saved.warnings, ...(meta.warnings ?? [])] };
    if (saved.idChanged) {
      answer.idChanged = saved.idChanged;
    }
    if (bytes(saved.trail) + bytes(answer) + NOTE_ROOM <= DEFAULT_MAX_BYTES) {
      answer.trail = saved.trail;
    } else {
      answer.truncated = `The saved trail is not repeated here (over ${DEFAULT_MAX_BYTES} bytes); call list_trails with id: "${saved.trail.id}" to read it back.`;
    }
    return reply(answer, DEFAULT_MAX_BYTES);
  });
}
