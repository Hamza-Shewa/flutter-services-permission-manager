import * as assert from "assert";
import { buildTrailPrompt } from "../../features/trail/prompt.js";
import type { TrailEdge, TrailGraph, TrailRoute } from "../../features/trail/types.js";

function route(id: string, extra: Partial<TrailRoute> = {}): TrailRoute {
  return { id, kind: "screen", label: id, framework: "go_router", ...extra };
}

function edge(id: string, from: string | null, to: string, extra: Partial<TrailEdge> = {}): TrailEdge {
  return {
    id,
    from,
    fromCandidates: [],
    to,
    navigation: "push",
    callee: "context.push",
    trigger: { kind: "user" },
    guards: [],
    attribution: "class",
    source: { path: "lib/pages/home.dart", line: 10, column: 1 },
    ...extra,
  };
}

function graphOf(overrides: Partial<TrailGraph> = {}): TrailGraph {
  const routes = [
    route("AppRoute.root"),
    route("AppRoute.home", { shell: "shell:Menu" }),
    route("shell:Menu", { tabs: ["AppRoute.home"] }),
    route("overlay:OtpSheet", { kind: "overlay", shownAs: ["AppRoute.otp"] }),
  ];
  const edges = [
    edge("e1", "AppRoute.root", "AppRoute.home", { certainty: "extracted" }),
    edge("e2", "AppRoute.home", "overlay:OtpSheet", { certainty: "inferred", reason: "the overlay is the one showOtp shows" }),
    edge("e3", "shell:Menu", "AppRoute.root", { certainty: "ambiguous", reason: "two declarations are named open" }),
  ];
  return {
    projectRoot: "/project",
    generatedAt: "2026-01-01T00:00:00.000Z",
    frameworks: ["go_router"],
    routers: [],
    routes,
    edges,
    entry: ["AppRoute.root"],
    navigationHelpers: [],
    unresolvedNavigation: [{
      callee: "context.go",
      expression: "item.path",
      source: { path: "lib/widgets/drawer.dart", line: 40, column: 1 },
      reason: "the destination is read from a field at runtime",
    }],
    navigationStyles: [
      { style: "declared", seen: 3, resolved: 3, unresolved: 0, notDrawn: 0 },
      { style: "overlay", seen: 12, resolved: 4, unresolved: 0, notDrawn: 8 },
      { style: "router", seen: 5, resolved: 4, unresolved: 1, notDrawn: 0 },
    ],
    totals: { routes: 4, screens: 3, overlays: 1, edges: 3, edgesWithSource: 3, edgesWithoutSource: 0, unresolvedNavigation: 1, filesScanned: 2 },
    diagnostics: [],
    ...overrides,
  };
}

suite("Trail prompt", () => {
  test("says how sure the scan is, edge by edge, and what that asks of the agent", () => {
    const prompt = buildTrailPrompt(graphOf());
    assert.ok(prompt.includes("1 extracted, 1 inferred, 1 ambiguous"), "counts by certainty");
    for (const word of ["`extracted`", "`inferred`", "`ambiguous`"]) {
      assert.ok(prompt.includes(word), `explains ${word}`);
    }
    assert.ok(prompt.includes("A path is only as certain as its weakest hop"));
  });

  test("says what was seen and not drawn, so a missing dialog is not read as absent", () => {
    const prompt = buildTrailPrompt(graphOf());
    assert.ok(prompt.includes("overlay: 12 seen, 4 drawn, 8 not drawn"));
    assert.ok(prompt.includes("router: 5 seen, 4 drawn, 1 unresolved"));
    assert.ok(!prompt.includes("declared: 3 seen"), "a style that was read completely needs no line");
    assert.ok(prompt.includes("not drawn"), "explains that message-only dialogs are counted, not drawn");
  });

  test("a call that was only partly read is said to be so", () => {
    const graph = graphOf({ navigationStyles: [
      { style: "router", seen: 6, resolved: 6, unresolved: 0, notDrawn: 0, partial: 2 },
      { style: "redirect", seen: 2, resolved: 1, unresolved: 1, notDrawn: 0 },
    ] });
    const prompt = buildTrailPrompt(graph);
    assert.ok(prompt.includes("router: 6 seen, 6 drawn, 2 partly read"));
    assert.ok(prompt.includes("redirect: 2 seen, 1 drawn, 1 unresolved"));
    assert.ok(prompt.includes("partly read"), "explains that some branches of such a call are in the unresolved list");
  });

  test("explains shell routes, overlay nodes and route names that only label a sheet", () => {
    const prompt = buildTrailPrompt(graphOf());
    assert.ok(prompt.includes("`shell:<Widget>`"));
    assert.ok(prompt.includes("`overlay:<Widget>`"));
    assert.ok(prompt.includes("`shownAs`"));
    const plain = buildTrailPrompt(graphOf({ routes: [route("AppRoute.root")], edges: [] }));
    assert.ok(!plain.includes("`shell:<Widget>`") && !plain.includes("`shownAs`"), "only what this graph has is explained");
  });

  test("a return to an open screen is explained as a return, only when the graph has one", () => {
    const graph = graphOf();
    assert.ok(!buildTrailPrompt(graph).includes("`pop`"));
    graph.edges.push(edge("e4", "overlay:OtpSheet", "AppRoute.home", { navigation: "pop" }));
    const prompt = buildTrailPrompt(graph);
    assert.ok(prompt.includes("A `pop` edge returns to a screen that is already open"));
    assert.ok(prompt.includes("`find_route_paths` never follows it"));
  });

  test("lists unresolved calls with the reason and tells the agent to use the no-path answer", () => {
    const prompt = buildTrailPrompt(graphOf());
    assert.ok(prompt.includes("lib/widgets/drawer.dart:40  context.go(item.path) - the destination is read from a field at runtime"));
    assert.ok(prompt.includes("`noPath`"));
    assert.ok(prompt.includes("`ambiguous`, call again with the id"), "an ambiguous lookup is answered by choosing");
  });

  test("a graph from before certainty was recorded still gives a prompt", () => {
    const old = graphOf({ navigationStyles: undefined });
    old.edges.forEach((item) => { delete item.certainty; delete item.reason; });
    const prompt = buildTrailPrompt(old, "sign in");
    assert.ok(prompt.includes("Journey to map: sign in"));
    assert.ok(prompt.includes("save_trail"));
  });
});
