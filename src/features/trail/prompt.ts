import { edgeCertainty } from "./route-paths.js";
import type { TrailGraph, TrailSourceRef } from "./types.js";

const MAX_UNATTRIBUTED = 25;
const MAX_DYNAMIC = 15;

function where(source: TrailSourceRef): string {
  return `${source.path}:${source.line}`;
}

/** How many edges the scan read from the code, filled in by a rule, or could read in several ways. */
function certaintyLine(graph: TrailGraph): string {
  const count = { extracted: 0, inferred: 0, ambiguous: 0 };
  graph.edges.forEach((edge) => count[edgeCertainty(edge)]++);
  return `- How sure the scan is about its edges: ${count.extracted} extracted, ${count.inferred} inferred, ${count.ambiguous} ambiguous.`;
}

/** One line per navigation style the scan did not read completely: what was left unresolved or not drawn. */
function styleLines(graph: TrailGraph): string[] {
  const incomplete = (graph.navigationStyles ?? []).filter((item) => item.unresolved > 0 || item.notDrawn > 0 || (item.partial ?? 0) > 0);
  if (!incomplete.length) {
    return [];
  }
  return [
    "- Navigation the scan saw but did not turn into edges (per style of navigation):",
    ...incomplete.map((item) => {
      const parts = [`${item.seen} seen`, `${item.resolved} drawn`];
      if (item.unresolved) {
        parts.push(`${item.unresolved} unresolved`);
      }
      if (item.notDrawn) {
        parts.push(`${item.notDrawn} not drawn`);
      }
      if (item.partial) {
        parts.push(`${item.partial} partly read`);
      }
      return `  - ${item.style}: ${parts.join(", ")}`;
    }),
    "  A dialog or sheet that only shows a message, or one built in place from SDK widgets, is counted as not drawn: it exists in the code even though the graph has no node for it. A call that is partly read has an edge for each branch the scan could read and an entry in the unresolved list for each it could not.",
  ];
}

/** What the ids and fields of this graph mean, limited to the kinds it actually contains. */
function readingLines(graph: TrailGraph): string[] {
  const lines = [
    "- `certainty` on an edge: `extracted` was read from the code as written; `inferred` was filled in by a rule (the source screen is the one that builds the widget, the destination is the one a helper navigates to) and is usually right; `ambiguous` has several readings and its `reason` says which. A path is only as certain as its weakest hop: confirm every `inferred` and `ambiguous` hop in the source before you rely on it.",
    "- An edge without a source screen is a real call the scan could not place: the navigation exists, only its screen is unknown. `fromCandidates` are leads, not answers.",
  ];
  if (graph.routes.some((route) => route.id.startsWith("overlay:"))) {
    lines.push("- `overlay:<Widget>` is a sheet or dialog that is not a declared route. Use it as a step of kind sheet or dialog. Navigation written inside it leaves from the overlay, not from the screen below.");
  }
  if (graph.routes.some((route) => route.shownAs?.length)) {
    lines.push("- `shownAs` on a route lists the route names it is shown under (a sheet opened with a `routeName`). That name is a label, not a screen: the step is the widget that is shown.");
  }
  if (graph.routes.some((route) => route.tabs?.length || route.shell)) {
    lines.push("- `shell:<Widget>` is the page around a set of tabs (bottom bar, drawer); its `tabs` are the first route of each branch, and each tab names it in `shell`. What the shell navigates to can be reached from every one of its tabs, and `find_route_paths` marks such a hop with `through`.");
  }
  if (graph.edges.some((edge) => edge.navigation === "pop")) {
    lines.push("- A `pop` edge returns to a screen that is already open (`popUntil`): it is how a flow ends or goes back, not a way to reach that screen, and `find_route_paths` never follows it. In a trail it is the step after the outcome (\"back to the list\").");
  }
  if (graph.edges.some((edge) => edge.via)) {
    lines.push("- `via` on an edge names the callback it runs in (`onConfirm` of a dialog): the navigation happens after the user answers the dialog, so the dialog is a step before it.");
  }
  if (graph.routes.some((route) => route.widgetCandidates?.length)) {
    lines.push("- `widgetCandidates` on a route: several classes have that name and the imports do not decide which one the route builds. Open the router file to see which.");
  }
  return lines;
}

/**
 * The prompt for an AI agent that has this extension's MCP tools. The static scan supplies the routes and the
 * edges it can prove; the agent supplies what code reading cannot: conditions, outcomes and the journey itself.
 */
export function buildTrailPrompt(graph: TrailGraph, goal?: string): string {
  const objective = goal?.trim()
    ? `Journey to map: ${goal.trim()}`
    : "Journey to map: pick the app's most important user journeys (sign-in, the main money or content flow, settings) and map each as its own trail.";
  const unattributed = graph.edges.filter((edge) => edge.from === null);
  const lines: string[] = [
    "You are mapping a user journey (a \"trail\") through the Flutter app in this workspace, from the first launch to the end of the flow.",
    "",
    objective,
    "",
    `Project: ${graph.projectRoot}`,
    "",
    "## What the static scan already proved",
    `- ${graph.totals.screens} screens and ${graph.totals.overlays} sheets/dialogs; ${graph.totals.edges} navigation edges (${graph.totals.edgesWithSource} with a known source screen, ${graph.totals.edgesWithoutSource} without).`,
    `- Router: ${graph.frameworks.length ? graph.frameworks.join(", ") : "none detected"}. Entry: ${graph.entry.length ? graph.entry.join(", ") : "not detected - find where the app decides its first screen"}.`,
    graph.routers.length
      ? `- Routing packages in pubspec.yaml: ${graph.routers.map((router) => `${router.package} (${router.support === "full" ? "fully read" : router.support === "partial" ? "partly read" : "NOT read"})`).join(", ")}. ${graph.routers.some((router) => router.support !== "full") ? "Where a package is only partly read, verify its routes and guards in the router setup yourself." : ""}`.trim()
      : "- No known routing package was found in pubspec.yaml (the built-in Navigator may be in use).",
    graph.navigationHelpers.length
      ? `- Navigation helpers the code defines: ${graph.navigationHelpers.map((helper) => helper.name).join(", ")}.`
      : "- No project navigation helpers were detected.",
    "- Every edge carries its call site (file:line), what triggers it (a tap, a state listener, a redirect), the conditions around the call (if/switch/ternary) and how sure the scan is about the screen it starts from.",
    certaintyLine(graph),
    ...styleLines(graph),
    "",
    "## How to read the graph",
    ...readingLines(graph),
    "",
    "## What the scan cannot see - this is your job",
    "- First-launch / onboarding / already-signed-in branches: read the splash or launch logic and the router redirects, and say when each branch applies.",
    "- Outcomes decided by a Bloc/Cubit state (success vs failure, OTP accepted vs rejected): open the listener, read the states it switches on, and record each outcome as a branch.",
    "- Sheets and dialogs (OTP, confirmation) that appear between two screens, including when they appear.",
    "- Edges whose source screen is unknown or whose target is computed. If a step of the journey does not exist in the code (for example a receipt screen), say so in that step's note. Never invent a route.",
    "",
    "## How to work",
    "1. Call `find_route_paths` with `to` set to the final screen to get the candidate chains from the entry screen. Call `scan_routes` if you need the full list of route ids. If the answer is `ambiguous`, call again with the id of the candidate you mean; never take the first. If it has no paths, read `noPath`: it names the calls into the target, the calls without a known screen that lead towards it and the closest screen the start reaches. Open those call sites and build the missing hop from the code.",
    "2. Open the source of every edge on the chain you choose (the `source` field) and read the surrounding code to confirm the order, the trigger and the conditions. Fix wrong or missing hops using what you read, not what the scan guessed.",
    "3. Write the trail as ordered steps. Use only route ids that exist in the graph for `route`. Use `kind`: screen, sheet (bottom sheet), dialog, action (something the user does that is not a screen), decision (a branch point), outcome (success/failure result).",
    "4. Put anything that only sometimes happens in the step's `condition` and set `optional: true` (for example \"only the first time the app is launched\"). Express alternative continuations as `branches` (`label` plus the `to` step id); a step without branches continues to the next step in the list.",
    "5. Give each step the file (and line) where it happens in `source`.",
    "6. Call `save_trail`. If it reports errors, fix them and call it again. When it succeeds, tell the user the trail id; the Trail tab in the extension shows it.",
  ];
  if (unattributed.length) {
    lines.push("", "## Edges whose source screen the scan could not determine (check these first if your path needs them)");
    for (const edge of unattributed.slice(0, MAX_UNATTRIBUTED)) {
      const guess = edge.fromCandidates.length ? ` (could be shared by: ${edge.fromCandidates.slice(0, 4).join(", ")})` : "";
      lines.push(`- ${where(edge.source)}  ->  ${edge.to}${guess}`);
    }
    if (unattributed.length > MAX_UNATTRIBUTED) {
      lines.push(`- ... and ${unattributed.length - MAX_UNATTRIBUTED} more (scan_routes lists them all).`);
    }
  }
  const warnings = graph.diagnostics.filter((item) => item.severity === "warning" && !item.message.includes("syntax errors"));
  if (warnings.length) {
    lines.push("", "## Warnings from the scan");
    warnings.slice(0, 6).forEach((item) => lines.push(`- ${item.message}`));
  }
  if (graph.unresolvedNavigation.length) {
    lines.push("", "## Navigation calls whose destination is computed at runtime");
    for (const item of graph.unresolvedNavigation.slice(0, MAX_DYNAMIC)) {
      lines.push(`- ${where(item.source)}  ${item.callee}(${item.expression})${item.reason ? ` - ${item.reason}` : ""}`);
    }
    if (graph.unresolvedNavigation.length > MAX_DYNAMIC) {
      lines.push(`- ... and ${graph.unresolvedNavigation.length - MAX_DYNAMIC} more.`);
    }
  }
  lines.push(
    "",
    "## Rules",
    "- Report what the code does. Where you are unsure, say so in `note` instead of guessing.",
    "- Do not edit any project file; this task only reads code and saves the trail.",
  );
  return lines.join("\n");
}
