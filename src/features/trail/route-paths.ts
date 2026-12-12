import * as crypto from "crypto";
import * as fs from "fs";
import * as path from "path";
import type {
  Attribution,
  EdgeCertainty,
  ExpandedRoutePath,
  ExpandedRoutePathHop,
  ExpandedRoutePathsResult,
  NavigationKind,
  RoutePath,
  RoutePathHop,
  RoutePathsResult,
  TrailEdge,
  TrailGraph,
  TrailGraphSummary,
  TrailRoute,
  TrailScannerOptions,
  TrailSourceRef,
} from "./types.js";

export interface FindPathsOptions {
  /** Where to start; defaults to the app's entry route(s). */
  from?: string;
  to: string;
  maxPaths?: number;
  maxDepth?: number;
  /** Follow edges into sheets and dialogs. Defaults to true. */
  includeOverlays?: boolean;
  /** Follow edges whose source screen is only a folder-level guess. Defaults to true. */
  includeWeakAttribution?: boolean;
}

const DEFAULT_MAX_PATHS = 5;
const DEFAULT_MAX_DEPTH = 14;
const MAX_CANDIDATES = 8;
/** Partial paths the search may take up before it gives up; reached only on dense graphs with a large `maxPaths`. */
const MAX_EXPANSIONS = 50000;
const MAX_EXPLAINED = 10;

// ---- certainty ------------------------------------------------------------------------------------

const ATTRIBUTION_ORDER: readonly string[] = ["class", "file", "composition", "folder", "shared", "unresolved"];
const UNKNOWN_ATTRIBUTION_RANK = ATTRIBUTION_ORDER.length;

/**
 * 0 for the most certain attribution. A value this code does not know (the graph may gain new ones) ranks below
 * every known one, so it is never preferred by accident.
 */
export function attributionRank(value: unknown): number {
  const index = typeof value === "string" ? ATTRIBUTION_ORDER.indexOf(value) : -1;
  return index < 0 ? UNKNOWN_ATTRIBUTION_RANK : index;
}

const CERTAINTY_ORDER: readonly string[] = ["extracted", "inferred", "ambiguous"];
const UNKNOWN_CERTAINTY_RANK = CERTAINTY_ORDER.length;
/** Width of the attribution part of an edge rank; larger than any attribution rank. */
const RANK_STEP = 10;
const RANK_SPAN = (UNKNOWN_CERTAINTY_RANK + 1) * RANK_STEP;

/**
 * The certainty of an edge as a whole. Graphs built before edges carried `certainty` (and hand-built ones) get it from
 * the attribution: the call sits in the screen's own class or library, was placed through the widget tree or the
 * folder, or could not be placed.
 */
export function edgeCertainty(edge: Pick<TrailEdge, "attribution" | "certainty">): EdgeCertainty {
  if (edge.certainty !== undefined) {
    return edge.certainty;
  }
  const rank = attributionRank(edge.attribution);
  return rank <= 1 ? "extracted" : rank <= 3 ? "inferred" : "ambiguous";
}

function certaintyRank(value: unknown): number {
  const index = typeof value === "string" ? CERTAINTY_ORDER.indexOf(value) : -1;
  return index < 0 ? UNKNOWN_CERTAINTY_RANK : index;
}

/** 0 for an edge read straight from the screen's own code; the edge's certainty weighs more than its attribution. */
function edgeRank(edge: TrailEdge): number {
  return certaintyRank(edgeCertainty(edge)) * RANK_STEP + attributionRank(edge.attribution);
}

function triggerRank(edge: TrailEdge): number {
  return edge.trigger?.kind === "user" ? 0 : edge.trigger?.kind === "state" ? 1 : 2;
}

/** Most certain first; among equally certain edges a user-driven one, then the one with fewer conditions. */
function compareEdges(a: TrailEdge, b: TrailEdge): number {
  return edgeRank(a) - edgeRank(b) ||
    triggerRank(a) - triggerRank(b) ||
    (a.guards?.length ?? 0) - (b.guards?.length ?? 0);
}

function at(source: TrailSourceRef | undefined): string | undefined {
  return source ? `${source.path}:${source.line}` : undefined;
}

// ---- route lookup ---------------------------------------------------------------------------------

export type RouteMatch = "id" | "path" | "pattern" | "name" | "shown-as" | "substring";

/** What an agent needs to pick one of several routes. */
export interface RouteCandidate {
  id: string;
  path?: string;
  widget?: string;
  /** `file:line` of the widget, or of the route declaration when the widget is unknown. */
  file?: string;
}

export type RouteLookup =
  | { status: "found"; route: TrailRoute; matchedBy: RouteMatch }
  | { status: "ambiguous"; matchedBy: RouteMatch; routes: TrailRoute[]; candidates: RouteCandidate[]; total: number }
  | { status: "none" };

export function routeCandidate(route: TrailRoute): RouteCandidate {
  const candidate: RouteCandidate = { id: route.id };
  if (route.path) {
    candidate.path = route.path;
  }
  if (route.widget) {
    candidate.widget = route.widget;
  }
  const file = at(route.widgetSource ?? route.source);
  if (file) {
    candidate.file = file;
  }
  return candidate;
}

function normalize(value: string): string {
  return value.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
}

/** The route's location pattern: its `path`, or its id when the id is itself a path. */
function pathOf(route: TrailRoute): string | undefined {
  return route.path ?? (route.id.startsWith("/") ? route.id : undefined);
}

/** A location without query string, fragment and trailing slash. */
function cleanLocation(value: string): string {
  const cut = value.search(/[?#]/);
  const bare = cut >= 0 ? value.slice(0, cut) : value;
  return bare.length > 1 ? bare.replace(/\/+$/, "") || "/" : bare;
}

function segmentsOf(value: string): string[] {
  return cleanLocation(value).split("/").filter(Boolean);
}

function isParameter(segment: string): boolean {
  return segment.startsWith(":") || /^\{.+\}$/.test(segment) || /^<.+>$/.test(segment);
}

function isWildcard(segment: string): boolean {
  return segment.startsWith("*");
}

function hasParameters(pattern: string): boolean {
  return segmentsOf(pattern).some((segment) => isParameter(segment) || isWildcard(segment));
}

/**
 * How many literal segments of `pattern` the location matches, or -1 when it does not match. A parameter in the
 * location (`/user/:userId`) matches only a parameter of the pattern.
 */
function patternSpecificity(pattern: string, location: string): number {
  const wanted = segmentsOf(pattern);
  const given = segmentsOf(location);
  let literal = 0;
  for (let index = 0; index < wanted.length; index++) {
    const segment = wanted[index];
    if (isWildcard(segment)) {
      return index === wanted.length - 1 ? literal : -1;
    }
    const actual = given[index];
    if (actual === undefined) {
      return -1;
    }
    if (isParameter(segment)) {
      continue;
    }
    if (isParameter(actual) || segment !== actual) {
      return -1;
    }
    literal++;
  }
  return given.length === wanted.length ? literal : -1;
}

function settle(matches: TrailRoute[], matchedBy: RouteMatch): RouteLookup | undefined {
  if (!matches.length) {
    return undefined;
  }
  if (matches.length === 1) {
    return { status: "found", route: matches[0], matchedBy };
  }
  const routes = matches.slice(0, MAX_CANDIDATES);
  return { status: "ambiguous", matchedBy, routes, candidates: routes.map(routeCandidate), total: matches.length };
}

/**
 * Finds the one route a query names, strictest reading first: exact id, the id whatever the case, exact path, a path pattern with parameters
 * (`/user/42` for `/user/:id`), exact name / label / widget class whatever the case, the route name a sheet or dialog
 * is shown under (`shownAs`), and only then a substring, which
 * counts when it names exactly one route. Several matches at the first level that has any are `ambiguous`: the caller
 * must choose, nothing is picked for it.
 */
export function lookupRoute(graph: TrailGraph, query: string): RouteLookup {
  const text = query.trim();
  if (!text) {
    return { status: "none" };
  }
  const byId = graph.routes.find((route) => route.id === text);
  if (byId) {
    return { status: "found", route: byId, matchedBy: "id" };
  }
  const lowerId = text.toLowerCase();
  const byIdIgnoringCase = settle(graph.routes.filter((route) => route.id.toLowerCase() === lowerId), "id");
  if (byIdIgnoringCase) {
    return byIdIgnoringCase;
  }

  const location = cleanLocation(text);
  const withPath = graph.routes.filter((route) => pathOf(route) !== undefined);
  const exactPath = withPath.filter((route) => cleanLocation(pathOf(route)!) === location);
  const samePath = exactPath.length
    ? exactPath
    : withPath.filter((route) => cleanLocation(pathOf(route)!).toLowerCase() === location.toLowerCase());
  const byPath = settle(samePath, "path");
  if (byPath) {
    return byPath;
  }

  if (text.startsWith("/")) {
    let best = -1;
    let matching: TrailRoute[] = [];
    for (const route of withPath) {
      const pattern = pathOf(route)!;
      if (!hasParameters(pattern)) {
        continue;
      }
      const specificity = patternSpecificity(pattern, location);
      if (specificity > best) {
        best = specificity;
        matching = [route];
      } else if (specificity === best && specificity >= 0) {
        matching.push(route);
      }
    }
    const byPattern = settle(matching, "pattern");
    if (byPattern) {
      return byPattern;
    }
  }

  const lower = text.toLowerCase();
  const byName = settle(graph.routes.filter((route) =>
    route.name?.toLowerCase() === lower ||
    route.label?.toLowerCase() === lower ||
    route.widget?.toLowerCase() === lower), "name");
  if (byName) {
    return byName;
  }

  // A route name that is only the label a sheet or dialog is shown under: the widgets shown under it.
  const byLabel = settle(graph.routes.filter((route) => route.shownAs?.some((shown) => shown === text || shown.toLowerCase() === lower)), "shown-as");
  if (byLabel) {
    return byLabel;
  }

  const needle = normalize(text);
  if (!needle) {
    return { status: "none" };
  }
  const loose = graph.routes.filter((route) => [route.id, route.label, route.path, route.name, route.widget]
    .some((candidate) => candidate && normalize(candidate).includes(needle)));
  return settle(loose, "substring") ?? { status: "none" };
}

/** The route a query names, or the candidates when it is ambiguous (at most 8), or nothing. See `lookupRoute`. */
export function resolveRoutes(graph: TrailGraph, query: string): TrailRoute[] {
  const result = lookupRoute(graph, query);
  return result.status === "found" ? [result.route] : result.status === "ambiguous" ? result.routes : [];
}

// ---- path finding -----------------------------------------------------------------------------------

export interface RankedRoutePathHop extends RoutePathHop {
  /** Attribution and certainty of the most certain edge between the two routes (the first of `edgeIds`). */
  attribution: Attribution;
  certainty: EdgeCertainty;
}

export interface RankedRoutePath extends RoutePath {
  hops: RankedRoutePathHop[];
  /** Certainty of the weakest hop: a chain is no surer than its least sure step. */
  certainty: EdgeCertainty;
}

export type PathFilter = "maxDepth" | "includeOverlays" | "includeWeakAttribution";

/** What is known when no path was found. Nothing here is a path: `nearestReachable` and `gaps` are leads to check in the code. */
export interface NoPathExplanation {
  summary: string;
  /**
   * Per start: `outgoingEdges` counts the calls the search can follow from it (its own and, for a tab, its shell's);
   * `returnEdges` the calls that only return (pop), which are never followed.
   */
  starts: Array<{ route: string; outgoingEdges: number; returnEdges?: number; reachableRoutes: number }>;
  /** Routes with an edge into the target; `excludedBy` when the options of this search left the edge out. A `pop` is listed but never followed. */
  intoTarget: Array<{ from: string; edgeId: string; navigation: NavigationKind; attribution: Attribution; certainty: EdgeCertainty; at: string; excludedBy?: PathFilter }>;
  /** Routes the target can be reached from, nearest first (distance on the reversed graph). */
  reachesTarget: { total: number; nearest: Array<{ route: string; hops: number }> };
  /** Calls without a known source screen that lead to the target or to a route that reaches it: where a chain most likely breaks. */
  gaps: Array<{
    edgeId: string;
    to: string;
    hopsToTarget: number;
    callee: string;
    owner?: string;
    fromCandidates: string[];
    candidatesReachableFromStart: string[];
    at: string;
  }>;
  /**
   * The route the start can reach that is closest to the target when a call without a source is assumed to belong to
   * one of its candidate screens. `through` lists those calls; the link is unverified.
   */
  nearestReachable: { route: string; hopsToTarget: number; unverified: boolean; through: string[] } | null;
  /** Set when a path exists once the named options are relaxed. */
  relaxed?: { hops: number; needs: PathFilter[] };
  /** How many entries the lists above leave out. */
  omitted?: { intoTarget?: number; gaps?: number };
}

export interface RoutePathsAnswer extends RoutePathsResult {
  paths: RankedRoutePath[];
  errorKind?: "ambiguous" | "not-found" | "no-entry";
  /** The option the error is about. */
  errorArgument?: "from" | "to";
  /** The candidates of an ambiguous `from` / `to`, reduced to what tells them apart (at most 8). */
  ambiguous?: RouteCandidate[];
  /** How many routes an ambiguous `from` / `to` matches; `ambiguous` lists the first of them. */
  ambiguousTotal?: number;
  /** Present when `paths` is empty and both ends were resolved. */
  noPath?: NoPathExplanation;
  /** True when the search stopped at its work limit: more paths may exist. */
  truncated?: boolean;
}

interface Hop {
  edges: TrailEdge[];
  rank: number;
}

type Adjacency = Map<string, Map<string, Hop>>;

function excludedBy(edge: TrailEdge, overlayIds: Set<string>, options: Pick<FindPathsOptions, "includeOverlays" | "includeWeakAttribution">): PathFilter | undefined {
  if (options.includeOverlays === false && (overlayIds.has(edge.to) || (edge.from !== null && overlayIds.has(edge.from)))) {
    return "includeOverlays";
  }
  if (options.includeWeakAttribution === false && edge.attribution === "folder") {
    return "includeWeakAttribution";
  }
  return undefined;
}

/** The routes that can be reached from each route, ignoring edges without a known source screen. */
function adjacencyOf(graph: TrailGraph, overlayIds: Set<string>, options: Pick<FindPathsOptions, "includeOverlays" | "includeWeakAttribution">): Adjacency {
  const adjacency: Adjacency = new Map();
  // A shell (bottom bar, drawer) is on screen around its tabs, so what it navigates to is reached from each of them.
  const tabsOf = new Map<string, string[]>();
  for (const route of graph.routes) {
    if (route.shell) {
      tabsOf.set(route.shell, [...(tabsOf.get(route.shell) ?? []), route.id]);
    }
  }
  for (const edge of graph.edges) {
    // A pop returns to a route that is already under the current one: it is evidence, never a way forward.
    if (edge.from === null || edge.from === edge.to || edge.navigation === "pop" || excludedBy(edge, overlayIds, options)) {
      continue;
    }
    for (const from of [edge.from, ...(tabsOf.get(edge.from) ?? [])]) {
      if (from === edge.to) {
        continue;
      }
      const targets = adjacency.get(from) ?? new Map<string, Hop>();
      const hop = targets.get(edge.to) ?? { edges: [], rank: 0 };
      hop.edges.push(edge);
      targets.set(edge.to, hop);
      adjacency.set(from, targets);
    }
  }
  for (const targets of adjacency.values()) {
    for (const hop of targets.values()) {
      hop.edges.sort(compareEdges);
      hop.rank = edgeRank(hop.edges[0]);
    }
  }
  return adjacency;
}

/** Shortest distance from every route to `target`, following edges backwards. */
function distancesTo(target: string, adjacency: Adjacency): Map<string, number> {
  const reverse = new Map<string, string[]>();
  for (const [from, targets] of adjacency) {
    for (const to of targets.keys()) {
      const list = reverse.get(to) ?? [];
      list.push(from);
      reverse.set(to, list);
    }
  }
  const distance = new Map<string, number>([[target, 0]]);
  const queue = [target];
  for (let head = 0; head < queue.length; head++) {
    const node = queue[head];
    for (const previous of reverse.get(node) ?? []) {
      if (!distance.has(previous)) {
        distance.set(previous, distance.get(node)! + 1);
        queue.push(previous);
      }
    }
  }
  return distance;
}

/** Every route reachable from `start` (the start itself included), in breadth-first order. */
function reachableFrom(start: string, adjacency: Adjacency): string[] {
  const seen = new Set([start]);
  const queue = [start];
  for (let head = 0; head < queue.length; head++) {
    for (const next of adjacency.get(queue[head])?.keys() ?? []) {
      if (!seen.has(next)) {
        seen.add(next);
        queue.push(next);
      }
    }
  }
  return queue;
}

interface PartialChain {
  route: string;
  parent: PartialChain | undefined;
  hops: number;
  /** Rank of the weakest hop so far. */
  rank: number;
}

function visited(partial: PartialChain, route: string): boolean {
  for (let node: PartialChain | undefined = partial; node; node = node.parent) {
    if (node.route === route) {
      return true;
    }
  }
  return false;
}

function failure(
  argument: "from" | "to",
  query: string,
  lookup: Exclude<RouteLookup, { status: "found" }>,
  target: TrailRoute | null,
): RoutePathsAnswer {
  if (lookup.status === "ambiguous") {
    return {
      from: [],
      to: target,
      paths: [],
      unattributedIntoTarget: [],
      error: `"${query}" (argument \`${argument}\`) matches several routes (${lookup.total}, by ${lookup.matchedBy}); pass the id of one of the candidates.`,
      errorKind: "ambiguous",
      errorArgument: argument,
      candidates: lookup.routes,
      ambiguous: lookup.candidates,
      ambiguousTotal: lookup.total,
    };
  }
  return {
    from: [],
    to: target,
    paths: [],
    unattributedIntoTarget: [],
    error: `No route matches "${query}" (argument \`${argument}\`).`,
    errorKind: "not-found",
    errorArgument: argument,
    candidates: [],
  };
}

/**
 * The shortest chains of routes from the start to the target, shortest first and, among chains of one length, the
 * most certain first. A chain is as certain as its weakest hop and a hop as its most certain edge. Only edges with a
 * known source screen are followed; when nothing is found, `noPath` says what is known instead.
 */
export function findRoutePaths(graph: TrailGraph, options: FindPathsOptions): RoutePathsAnswer {
  const maxPaths = Math.max(1, options.maxPaths ?? DEFAULT_MAX_PATHS);
  const maxDepth = Math.max(1, options.maxDepth ?? DEFAULT_MAX_DEPTH);
  const targetLookup = lookupRoute(graph, options.to);
  if (targetLookup.status !== "found") {
    return failure("to", options.to, targetLookup, null);
  }
  const target = targetLookup.route;
  let starts: TrailRoute[];
  if (options.from) {
    const startLookup = lookupRoute(graph, options.from);
    if (startLookup.status !== "found") {
      return failure("from", options.from, startLookup, target);
    }
    starts = [startLookup.route];
  } else {
    const byId = new Map(graph.routes.map((route) => [route.id, route]));
    starts = [...new Set(graph.entry)].map((id) => byId.get(id)).filter((route): route is TrailRoute => !!route);
    if (!starts.length) {
      return {
        from: [],
        to: target,
        paths: [],
        unattributedIntoTarget: graph.edges.filter((edge) => edge.to === target.id && edge.from === null),
        error: "The scan found no entry route to start from; pass `from`.",
        errorKind: "no-entry",
        errorArgument: "from",
      };
    }
  }

  const overlayIds = new Set(graph.routes.filter((route) => route.kind === "overlay").map((route) => route.id));
  const adjacency = adjacencyOf(graph, overlayIds, options);
  const distance = distancesTo(target.id, adjacency);

  // Best first on (length the chain can still reach, weakest hop so far). Both only grow as a chain is extended, so
  // chains complete in exactly the order they are returned in, and the search can stop at `maxPaths`.
  const buckets: PartialChain[][] = Array.from({ length: (maxDepth + 1) * RANK_SPAN }, () => []);
  const push = (partial: PartialChain, remaining: number): void => {
    buckets[(partial.hops + remaining) * RANK_SPAN + partial.rank].push(partial);
  };
  // Pushed in reverse so that, among equals, the stack hands back routes in the order the graph lists them.
  for (const start of [...starts].reverse()) {
    const remaining = distance.get(start.id);
    if (start.id !== target.id && remaining !== undefined && remaining <= maxDepth) {
      push({ route: start.id, parent: undefined, hops: 0, rank: 0 }, remaining);
    }
  }
  const paths: RankedRoutePath[] = [];
  let expansions = 0;
  let truncated = false;
  for (let cursor = 0; cursor < buckets.length && paths.length < maxPaths;) {
    const partial = buckets[cursor].pop();
    if (!partial) {
      cursor++;
      continue;
    }
    if (partial.route === target.id) {
      const routes: string[] = [];
      for (let node: PartialChain | undefined = partial; node; node = node.parent) {
        routes.unshift(node.route);
      }
      const hops: RankedRoutePathHop[] = [];
      for (let index = 1; index < routes.length; index++) {
        const hop = adjacency.get(routes[index - 1])!.get(routes[index])!;
        hops.push({
          from: routes[index - 1],
          to: routes[index],
          edgeIds: hop.edges.map((edge) => edge.id),
          attribution: hop.edges[0].attribution,
          certainty: edgeCertainty(hop.edges[0]),
        });
      }
      paths.push({
        routes,
        hops,
        weakestAttribution: hops.reduce((worst, hop) => attributionRank(hop.attribution) > attributionRank(worst.attribution) ? hop : worst).attribution,
        certainty: hops.reduce((worst, hop) => certaintyRank(hop.certainty) > certaintyRank(worst.certainty) ? hop : worst).certainty,
      });
      continue;
    }
    if (++expansions > MAX_EXPANSIONS) {
      truncated = true;
      break;
    }
    const next = [...(adjacency.get(partial.route) ?? [])].reverse();
    for (const [route, hop] of next) {
      const remaining = distance.get(route);
      if (remaining === undefined || partial.hops + 1 + remaining > maxDepth || visited(partial, route)) {
        continue;
      }
      push({ route, parent: partial, hops: partial.hops + 1, rank: Math.max(partial.rank, hop.rank) }, remaining);
    }
  }

  const answer: RoutePathsAnswer = {
    from: starts,
    to: target,
    paths,
    unattributedIntoTarget: graph.edges.filter((edge) => edge.to === target.id && edge.from === null),
  };
  if (truncated) {
    answer.truncated = true;
  }
  if (!paths.length) {
    answer.noPath = explainNoPath(graph, options, maxDepth, starts, target, overlayIds);
  }
  return answer;
}

function shortestHops(adjacency: Adjacency, starts: TrailRoute[], target: string): number | undefined {
  const distance = distancesTo(target, adjacency);
  let best: number | undefined;
  for (const start of starts) {
    const hops = start.id === target ? undefined : distance.get(start.id);
    if (hops !== undefined && (best === undefined || hops < best)) {
      best = hops;
    }
  }
  return best;
}

/** Whether a path appears once the options of the search are relaxed, and which ones it takes. */
function relaxedPath(
  graph: TrailGraph,
  options: FindPathsOptions,
  maxDepth: number,
  starts: TrailRoute[],
  target: string,
  overlayIds: Set<string>,
): NoPathExplanation["relaxed"] {
  const attempts: Array<{ needs: PathFilter[]; options: Pick<FindPathsOptions, "includeOverlays" | "includeWeakAttribution"> }> = [
    { needs: [], options },
  ];
  if (options.includeOverlays === false) {
    attempts.push({ needs: ["includeOverlays"], options: { includeWeakAttribution: options.includeWeakAttribution } });
  }
  if (options.includeWeakAttribution === false) {
    attempts.push({ needs: ["includeWeakAttribution"], options: { includeOverlays: options.includeOverlays } });
  }
  if (options.includeOverlays === false && options.includeWeakAttribution === false) {
    attempts.push({ needs: ["includeOverlays", "includeWeakAttribution"], options: {} });
  }
  for (const attempt of attempts) {
    const hops = shortestHops(adjacencyOf(graph, overlayIds, attempt.options), starts, target);
    if (hops === undefined) {
      continue;
    }
    const needs: PathFilter[] = hops > maxDepth ? ["maxDepth", ...attempt.needs] : attempt.needs;
    return needs.length ? { hops, needs } : undefined;
  }
  return undefined;
}

function explainNoPath(
  graph: TrailGraph,
  options: FindPathsOptions,
  maxDepth: number,
  starts: TrailRoute[],
  target: TrailRoute,
  overlayIds: Set<string>,
): NoPathExplanation {
  // Everything below reads the whole attributed graph, without the filters of the search.
  const open = adjacencyOf(graph, overlayIds, {});
  const toTarget = distancesTo(target.id, open);
  const reachable = new Set<string>();
  const reachableInOrder: string[] = [];
  const startFacts = starts.map((start) => {
    const routes = reachableFrom(start.id, open);
    for (const route of routes) {
      if (!reachable.has(route)) {
        reachable.add(route);
        reachableInOrder.push(route);
      }
    }
    // What the search follows from a start: its own calls and, on a tab, the calls of the shell around it.
    const leaving = graph.edges.filter((edge) => edge.from !== null && edge.to !== start.id && edge.from !== edge.to &&
      (edge.from === start.id || (start.shell !== undefined && edge.from === start.shell)));
    const returns = leaving.filter((edge) => edge.navigation === "pop").length;
    const outgoingEdges = leaving.length - returns;
    return returns
      ? { route: start.id, outgoingEdges, returnEdges: returns, reachableRoutes: routes.length - 1 }
      : { route: start.id, outgoingEdges, reachableRoutes: routes.length - 1 };
  });

  const into = graph.edges
    .filter((edge) => edge.to === target.id && edge.from !== null && edge.from !== target.id)
    .sort(compareEdges)
    .map((edge) => {
      const item: NoPathExplanation["intoTarget"][number] = {
        from: edge.from!,
        edgeId: edge.id,
        navigation: edge.navigation,
        attribution: edge.attribution,
        certainty: edgeCertainty(edge),
        at: at(edge.source) ?? "",
      };
      const filter = excludedBy(edge, overlayIds, options);
      if (filter) {
        item.excludedBy = filter;
      }
      return item;
    });

  const ancestors = [...toTarget].filter(([route]) => route !== target.id).map(([route, hops]) => ({ route, hops }));

  const gapEdges = graph.edges
    .filter((edge) => edge.from === null && toTarget.has(edge.to))
    .sort((a, b) => toTarget.get(a.to)! - toTarget.get(b.to)!);
  const gaps = gapEdges.map((edge) => {
    const gap: NoPathExplanation["gaps"][number] = {
      edgeId: edge.id,
      to: edge.to,
      hopsToTarget: toTarget.get(edge.to)!,
      callee: edge.callee,
      fromCandidates: edge.fromCandidates ?? [],
      candidatesReachableFromStart: (edge.fromCandidates ?? []).filter((candidate) => reachable.has(candidate)),
      at: at(edge.source) ?? "",
    };
    if (edge.owner) {
      gap.owner = edge.owner;
    }
    return gap;
  });

  const relaxed = relaxedPath(graph, options, maxDepth, starts, target.id, overlayIds);

  // Distance to the target when a call without a source is taken to come from any of its candidate screens.
  let nearestReachable: NoPathExplanation["nearestReachable"] = null;
  if (!relaxed && !reachable.has(target.id)) {
    const backwards = new Map<string, Array<{ from: string; gap?: string }>>();
    const link = (to: string, from: string, gap?: string): void => {
      const list = backwards.get(to) ?? [];
      list.push({ from, gap });
      backwards.set(to, list);
    };
    for (const [from, targets] of open) {
      for (const to of targets.keys()) {
        link(to, from);
      }
    }
    for (const edge of graph.edges) {
      if (edge.from === null) {
        for (const candidate of edge.fromCandidates ?? []) {
          if (candidate !== edge.to) {
            link(edge.to, candidate, edge.id);
          }
        }
      }
    }
    const toward = new Map<string, { hops: number; next?: string; gap?: string }>([[target.id, { hops: 0 }]]);
    const queue = [target.id];
    for (let head = 0; head < queue.length; head++) {
      const node = queue[head];
      for (const previous of backwards.get(node) ?? []) {
        if (!toward.has(previous.from)) {
          toward.set(previous.from, { hops: toward.get(node)!.hops + 1, next: node, gap: previous.gap });
          queue.push(previous.from);
        }
      }
    }
    let nearest: string | undefined;
    for (const route of reachableInOrder) {
      const hops = toward.get(route)?.hops;
      if (hops !== undefined && (nearest === undefined || hops < toward.get(nearest)!.hops)) {
        nearest = route;
      }
    }
    if (nearest !== undefined) {
      const through: string[] = [];
      for (let step = toward.get(nearest); step?.next !== undefined; step = toward.get(step.next)) {
        if (step.gap && !through.includes(step.gap)) {
          through.push(step.gap);
        }
      }
      nearestReachable = { route: nearest, hopsToTarget: toward.get(nearest)!.hops, unverified: through.length > 0, through };
    }
  }

  const plural = (count: number, word: string): string => `${count} ${word}${count === 1 ? "" : "s"}`;
  const sentences = [`No chain of calls with a known source screen leads from ${starts.map((start) => start.id).join(", ")} to ${target.id}.`];
  if (starts.some((start) => start.id === target.id)) {
    sentences.push("The start is the target itself.");
  }
  for (const start of startFacts) {
    if (start.outgoingEdges === 0) {
      sentences.push(start.returnEdges
        ? `${start.route} has no outgoing calls with a known source screen other than ${plural(start.returnEdges, "return")} (pop), which go back to a screen below it and are not followed.`
        : `${start.route} has no outgoing edges with a known source screen.`);
    }
  }
  if (relaxed) {
    sentences.push(`A chain of ${plural(relaxed.hops, "hop")} exists when ${relaxed.needs.join(" and ")} ${relaxed.needs.length === 1 ? "is" : "are"} relaxed.`);
  }
  const forward = into.filter((item) => item.navigation !== "pop");
  const back = into.filter((item) => item.navigation === "pop");
  sentences.push(forward.length
    ? `${plural(forward.length, "call")} with a known screen ${forward.length === 1 ? "leads" : "lead"} into it, from ${[...new Set(forward.map((item) => item.from))].slice(0, 3).join(", ")} (first at ${forward[0].at}).`
    : back.length
      ? `No call with a known source screen navigates forward into ${target.id}.`
      : `No call with a known source screen leads into ${target.id}.`);
  if (back.length) {
    sentences.push(`${plural(back.length, "call")} only ${back.length === 1 ? "returns" : "return"} to it (pop) from ${[...new Set(back.map((item) => item.from))].slice(0, 3).join(", ")}, which needs it open already.`);
  }
  if (gaps.length) {
    const first = gaps[0];
    const candidates = first.fromCandidates.length ? `; candidate screens: ${first.fromCandidates.slice(0, 4).join(", ")}` : "";
    sentences.push(`${plural(gaps.length, "call")} without a known source screen ${gaps.length === 1 ? "leads" : "lead"} to it or to a route that reaches it; the nearest is at ${first.at} (to ${first.to}, ${plural(first.hopsToTarget, "hop")} from the target${candidates}).`);
  }
  if (nearestReachable) {
    sentences.push(`The closest route the start reaches is ${nearestReachable.route}: ${plural(nearestReachable.hopsToTarget, "hop")} from the target if those calls belong to it. Unverified: read the cited code.`);
  }

  const explanation: NoPathExplanation = {
    summary: sentences.join(" "),
    starts: startFacts,
    intoTarget: into.slice(0, MAX_EXPLAINED),
    reachesTarget: { total: ancestors.length, nearest: ancestors.slice(0, MAX_CANDIDATES) },
    gaps: gaps.slice(0, MAX_EXPLAINED),
    nearestReachable,
  };
  if (relaxed) {
    explanation.relaxed = relaxed;
  }
  if (into.length > MAX_EXPLAINED || gaps.length > MAX_EXPLAINED) {
    explanation.omitted = {};
    if (into.length > MAX_EXPLAINED) {
      explanation.omitted.intoTarget = into.length - MAX_EXPLAINED;
    }
    if (gaps.length > MAX_EXPLAINED) {
      explanation.omitted.gaps = gaps.length - MAX_EXPLAINED;
    }
  }
  return explanation;
}

// ---- Mermaid ------------------------------------------------------------------------------------------

function shortHash(text: string): string {
  // FNV-1a, 32 bit: enough to tell apart the few ids that share one sanitized form.
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index++) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

/**
 * One Mermaid node id per route id. An id keeps its readable form (`n_AppRoute_login`) unless another id of the graph
 * would get the same one (`/a-b`, `/a_b`, `/a/b`): those carry a hash of the original id. The ids are worked out over
 * the whole graph, so a node keeps its id whatever part of the graph is drawn.
 */
function mermaidIds(graph: TrailGraph): Map<string, string> {
  const all = new Set<string>(graph.routes.map((route) => route.id));
  for (const edge of graph.edges) {
    if (edge.from !== null) {
      all.add(edge.from);
    }
    all.add(edge.to);
  }
  const plain = (id: string): string => `n_${id.replace(/[^A-Za-z0-9]/g, "_")}`;
  const shared = new Map<string, number>();
  for (const id of all) {
    shared.set(plain(id), (shared.get(plain(id)) ?? 0) + 1);
  }
  const ids = new Map<string, string>();
  const taken = new Set<string>();
  const hashed: string[] = [];
  for (const id of all) {
    if (shared.get(plain(id)) === 1) {
      ids.set(id, plain(id));
      taken.add(plain(id));
    } else {
      hashed.push(id);
    }
  }
  for (const id of hashed.sort()) {
    const base = `${plain(id)}_${shortHash(id)}`;
    let candidate = base;
    for (let attempt = 2; taken.has(candidate); attempt++) {
      candidate = `${base}_${attempt}`;
    }
    ids.set(id, candidate);
    taken.add(candidate);
  }
  return ids;
}

/**
 * Text for a quoted Mermaid label. Mermaid reads `#NN;` as the character with that code, so every character that
 * could end the label, start markup or start such an entity is written that way; line breaks become spaces.
 */
function mermaidText(text: string): string {
  return text
    .replace(/\s+/g, " ")
    .trim()
    .replace(/["#;|[\]<>{}()`\\&]/g, (character) => `#${character.codePointAt(0)};`);
}

export interface MermaidOptions {
  /** Draw only these routes (each as a node) and the edges between them. An empty list draws nothing. */
  routes?: string[];
  includeOverlays?: boolean;
  /** Most edges to draw (default 300); the diagram says how many it leaves out. */
  maxEdges?: number;
}

export interface MermaidDiagram {
  text: string;
  /** Distinct arrows drawn. */
  drawnEdges: number;
  /** Distinct arrows left out because of `maxEdges`. */
  omittedEdges: number;
}

const DEFAULT_MAX_MERMAID_EDGES = 300;

/**
 * A top-down flowchart: solid arrows for user taps, dashed for state-driven or redirect hops. Edges past `maxEdges`
 * are counted, and the diagram says how many were left out, in a `%%` comment and in a note node.
 */
export function mermaidDiagram(graph: TrailGraph, options: MermaidOptions = {}): MermaidDiagram {
  const include = options.routes ? new Set(options.routes) : undefined;
  const maxEdges = options.maxEdges ?? DEFAULT_MAX_MERMAID_EDGES;
  const ids = mermaidIds(graph);
  const overlayIds = new Set(graph.routes.filter((route) => route.kind === "overlay").map((route) => route.id));
  const lines = ["flowchart TD"];
  // A selected route is drawn even when no drawn edge touches it.
  const used = new Set<string>(include ? graph.routes.filter((route) => include.has(route.id)).map((route) => route.id) : []);
  const edgeLines: string[] = [];
  const drawn = new Set<string>();
  let omitted = 0;
  for (const edge of graph.edges) {
    if (edge.from === null || edge.from === edge.to) {
      continue;
    }
    if (include && (!include.has(edge.from) || !include.has(edge.to))) {
      continue;
    }
    if (options.includeOverlays === false && (overlayIds.has(edge.to) || overlayIds.has(edge.from))) {
      continue;
    }
    const key = JSON.stringify([edge.from, edge.to, edge.navigation]);
    if (drawn.has(key)) {
      continue;
    }
    drawn.add(key);
    if (edgeLines.length >= maxEdges) {
      omitted++;
      continue;
    }
    used.add(edge.from);
    used.add(edge.to);
    // Cut first: cutting escaped text could split an entity.
    const label = mermaidText(edge.guards?.length ? edge.guards[edge.guards.length - 1].slice(0, 48) : edge.trigger?.hint ?? "");
    const arrow = edge.trigger?.kind === "user" ? "-->" : "-.->";
    edgeLines.push(`  ${ids.get(edge.from)} ${arrow}${label ? `|"${label}"|` : ""} ${ids.get(edge.to)}`);
  }
  if (omitted) {
    lines.push(`%% ${omitted} of ${drawn.size} edges are not drawn (maxEdges ${maxEdges}).`);
  }
  const known = new Set<string>();
  for (const route of graph.routes) {
    if (!used.has(route.id) || known.has(route.id)) {
      continue;
    }
    known.add(route.id);
    const label = mermaidText(route.label ?? route.id) || mermaidText(route.id);
    lines.push(route.kind === "overlay" ? `  ${ids.get(route.id)}(["${label}"])` : `  ${ids.get(route.id)}["${label}"]`);
  }
  // An edge may name a route the route list does not have; it still needs a labelled node.
  for (const id of used) {
    if (!known.has(id)) {
      lines.push(`  ${ids.get(id)}["${mermaidText(id)}"]`);
    }
  }
  if (omitted) {
    // Route nodes all start with "n_", so this id never collides with one.
    lines.push(`  omitted_edges["${mermaidText(`${omitted} more edge${omitted === 1 ? " is" : "s are"} not drawn`)}"]`);
  }
  lines.push(...edgeLines);
  return { text: lines.join("\n"), drawnEdges: edgeLines.length, omittedEdges: omitted };
}

/** The text of `mermaidDiagram`. */
export function toMermaid(graph: TrailGraph, options: MermaidOptions = {}): string {
  return mermaidDiagram(graph, options).text;
}

// ---- expanded results and summary ---------------------------------------------------------------------

const MAX_EDGES_PER_HOP = 3;

export interface ExpandedRankedHop extends ExpandedRoutePathHop {
  attribution?: Attribution;
  certainty?: EdgeCertainty;
  /** Edges behind this hop beyond the ones listed in `edges`. */
  moreEdges?: number;
}

export interface ExpandedRankedPath extends ExpandedRoutePath {
  hops: ExpandedRankedHop[];
  certainty?: EdgeCertainty;
}

export interface ExpandedRoutePathsAnswer extends ExpandedRoutePathsResult,
  Pick<RoutePathsAnswer, "errorKind" | "errorArgument" | "ambiguous" | "noPath" | "truncated"> {
  paths: ExpandedRankedPath[];
}

/** Replaces edge ids with the edges themselves (the few best per hop). */
export function expandRoutePaths(graph: TrailGraph, result: RoutePathsResult | RoutePathsAnswer): ExpandedRoutePathsAnswer {
  const byId = new Map(graph.edges.map((edge) => [edge.id, edge]));
  const answer = result as Partial<RoutePathsAnswer>;
  const expanded: ExpandedRoutePathsAnswer = {
    from: result.from,
    to: result.to,
    error: result.error,
    candidates: result.candidates,
    unattributedIntoTarget: result.unattributedIntoTarget,
    paths: result.paths.map((routePath: RoutePath & { certainty?: EdgeCertainty }) => {
      const hops = routePath.hops.map((hop) => {
        const edges = hop.edgeIds.slice(0, MAX_EDGES_PER_HOP).map((id) => byId.get(id)).filter((edge): edge is TrailEdge => !!edge);
        const item: ExpandedRankedHop = { from: hop.from, to: hop.to, edges };
        if (edges.length) {
          item.attribution = edges[0].attribution;
          item.certainty = edgeCertainty(edges[0]);
        }
        if (hop.edgeIds.length > edges.length) {
          item.moreEdges = hop.edgeIds.length - edges.length;
        }
        return item;
      });
      const expandedPath: ExpandedRankedPath = { routes: routePath.routes, weakestAttribution: routePath.weakestAttribution, hops };
      if (routePath.certainty !== undefined) {
        expandedPath.certainty = routePath.certainty;
      }
      return expandedPath;
    }),
  };
  for (const key of ["errorKind", "errorArgument", "ambiguous", "noPath", "truncated"] as const) {
    if (answer[key] !== undefined) {
      (expanded as unknown as Record<string, unknown>)[key] = answer[key];
    }
  }
  return expanded;
}

export function summarizeGraph(graph: TrailGraph): TrailGraphSummary {
  return {
    projectRoot: graph.projectRoot,
    generatedAt: graph.generatedAt,
    frameworks: graph.frameworks,
    routers: graph.routers,
    entry: graph.entry,
    totals: graph.totals,
    routes: graph.routes,
    unattributed: graph.edges
      .filter((edge) => edge.from === null)
      .map((edge) => ({ id: edge.id, to: edge.to, source: edge.source, fromCandidates: edge.fromCandidates })),
    unresolvedNavigation: graph.unresolvedNavigation,
    navigationHelpers: graph.navigationHelpers,
    diagnostics: graph.diagnostics,
  };
}

// ---- graph freshness ----------------------------------------------------------------------------------

/** A cheap fingerprint of what a scan reads: the Dart files under `lib/` and `pubspec.yaml`. */
export interface ProjectSignature {
  /** Dart files under `lib/`. */
  files: number;
  /** Modification time of the newest of them. */
  newestMtimeMs: number;
  /** Hash of every file's path, modification time and size: also notices a file swapped for an older one. */
  hash: string;
}

const UNSCANNED_DIRECTORIES = new Set(["build", ".dart_tool", "node_modules"]);

/**
 * Stats (never reads) the files a route scan depends on. It walks `lib/` the way the scanner does, minus the exclusion
 * globs: a change in an excluded file costs one needless rescan, never a stale graph.
 */
export function dartProjectSignature(rootPath: string): ProjectSignature {
  const root = path.resolve(rootPath);
  const entries: string[] = [];
  let files = 0;
  let newestMtimeMs = 0;
  const note = (absolute: string, dart: boolean): void => {
    let stat: fs.Stats;
    try {
      stat = fs.statSync(absolute);
    } catch {
      return;
    }
    if (!stat.isFile()) {
      return;
    }
    entries.push(`${path.relative(root, absolute)}\u0000${stat.mtimeMs}\u0000${stat.size}`);
    if (dart) {
      files++;
      newestMtimeMs = Math.max(newestMtimeMs, stat.mtimeMs);
    }
  };
  note(path.join(root, "pubspec.yaml"), false);
  const stack = [path.join(root, "lib")];
  while (stack.length) {
    const directory = stack.pop()!;
    let children: fs.Dirent[];
    try {
      children = fs.readdirSync(directory, { withFileTypes: true });
    } catch {
      entries.push(`${path.relative(root, directory)}\u0000unreadable`);
      continue;
    }
    for (const child of children) {
      if (child.isSymbolicLink()) {
        continue;
      }
      const absolute = path.join(directory, child.name);
      if (child.isDirectory()) {
        if (!UNSCANNED_DIRECTORIES.has(child.name)) {
          stack.push(absolute);
        }
      } else if (child.isFile() && child.name.endsWith(".dart")) {
        note(absolute, true);
      }
    }
  }
  const hash = crypto.createHash("sha1").update(entries.sort().join("\n")).digest("hex");
  return { files, newestMtimeMs, hash };
}

/** Whether a graph scanned at `cached` can no longer be trusted for a project that now looks like `current`. */
export function isGraphStale(cached: ProjectSignature | undefined, current: ProjectSignature): boolean {
  return !cached || cached.hash !== current.hash;
}

export interface CachedGraph {
  graph: TrailGraph;
  /** False when this call ran the scan. */
  cached: boolean;
  signature: ProjectSignature;
}

interface CacheEntry {
  signature: ProjectSignature;
  graph?: TrailGraph;
  pending?: Promise<TrailGraph>;
}

const MAX_CACHED_GRAPHS = 6;

function cacheKey(root: string, options: TrailScannerOptions): string {
  const list = (values: string[] | undefined): string[] | undefined => values?.length ? [...values].sort() : undefined;
  return JSON.stringify([root, list(options.excludedGlobs), list(options.navigationCallees)]);
}

/**
 * Keeps the last graph per project root and scanner options, and serves it only while the project's signature is
 * unchanged. The signature is taken before the scan, so a file saved while the scan runs makes the next call scan again.
 */
export class RouteGraphCache {
  private readonly entries = new Map<string, CacheEntry>();

  constructor(
    private readonly scan: (root: string, options: TrailScannerOptions) => Promise<TrailGraph>,
    private readonly signatureOf: (root: string) => ProjectSignature = dartProjectSignature,
  ) {}

  async get(rootPath: string, options: TrailScannerOptions = {}, request: { refresh?: boolean } = {}): Promise<CachedGraph> {
    const root = path.resolve(rootPath);
    const key = cacheKey(root, options);
    const signature = this.signatureOf(root);
    const existing = this.entries.get(key);
    if (existing && !request.refresh && !isGraphStale(existing.signature, signature)) {
      if (existing.graph) {
        return { graph: existing.graph, cached: true, signature };
      }
      if (existing.pending) {
        return { graph: await existing.pending, cached: true, signature };
      }
    }
    const entry: CacheEntry = { signature, pending: this.scan(root, options) };
    this.entries.delete(key);
    this.entries.set(key, entry);
    for (const oldest of this.entries.keys()) {
      if (this.entries.size <= MAX_CACHED_GRAPHS) {
        break;
      }
      this.entries.delete(oldest);
    }
    try {
      const graph = await entry.pending!;
      entry.graph = graph;
      entry.pending = undefined;
      return { graph, cached: false, signature };
    } catch (error) {
      // A failed scan is not an answer: the next call tries again.
      if (this.entries.get(key) === entry) {
        this.entries.delete(key);
      }
      throw error;
    }
  }

  /** The graph of the last finished scan, however old, without scanning. */
  peek(rootPath: string, options: TrailScannerOptions = {}): TrailGraph | undefined {
    return this.entries.get(cacheKey(path.resolve(rootPath), options))?.graph;
  }
}
