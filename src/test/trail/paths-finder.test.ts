import * as assert from "assert";
import { expandRoutePaths, findRoutePaths } from "../../features/trail/route-paths.js";
import type { Attribution, TrailEdge, TrailGraph, TrailRoute } from "../../features/trail/types.js";

function route(id: string, extra: Partial<TrailRoute> = {}): TrailRoute {
  return { id, kind: "screen", label: id, framework: "go_router", ...extra };
}

function graphOf(routes: TrailRoute[], edges: TrailEdge[], entry: string[]): TrailGraph {
  return {
    projectRoot: "/project",
    generatedAt: "2026-01-01T00:00:00.000Z",
    frameworks: ["go_router"],
    routers: [],
    routes,
    edges,
    entry,
    navigationHelpers: [],
    unresolvedNavigation: [],
    totals: {
      routes: routes.length,
      screens: routes.length,
      overlays: 0,
      edges: edges.length,
      edgesWithSource: edges.filter((edge) => edge.from !== null).length,
      edgesWithoutSource: edges.filter((edge) => edge.from === null).length,
      unresolvedNavigation: 0,
      filesScanned: 0,
    },
    diagnostics: [],
  };
}

suite("Trail path finder", () => {
  let counter = 0;
  const edge = (from: string | null, to: string, extra: Partial<TrailEdge> = {}): TrailEdge => {
    counter++;
    return {
      id: `e${counter}`,
      from,
      fromCandidates: [],
      to,
      navigation: "push",
      callee: "context.push",
      trigger: { kind: "user" },
      guards: [],
      attribution: "class",
      source: { path: `lib/${(from ?? "unknown").toLowerCase()}.dart`, line: counter, column: 1 },
      ...extra,
    };
  };
  const chains = (result: { paths: Array<{ routes: string[] }> }): string[] => result.paths.map((path) => path.routes.join(">"));

  setup(() => {
    counter = 0;
  });

  test("returns every path up to maxPaths when the short ones are found again on deeper passes", () => {
    const routes = ["A", "X1", "X2", "X3", "X4", "B", "C", "D", "E", "T"].map((id) => route(id));
    const edges = [
      edge("A", "B"), edge("B", "C"), edge("C", "D"), edge("D", "E"), edge("E", "T"),
      edge("A", "X1"), edge("X1", "T"),
      edge("A", "X2"), edge("X2", "T"),
      edge("A", "X3"), edge("X3", "T"),
      edge("A", "X4"), edge("X4", "T"),
    ];
    const graph = graphOf(routes, edges, ["A"]);
    const five = findRoutePaths(graph, { from: "A", to: "T", maxPaths: 5 });
    assert.deepStrictEqual(chains(five), ["A>X1>T", "A>X2>T", "A>X3>T", "A>X4>T", "A>B>C>D>E>T"]);
    assert.strictEqual(new Set(chains(five)).size, 5, "no path is listed twice");

    const three = findRoutePaths(graph, { from: "A", to: "T", maxPaths: 3 });
    assert.deepStrictEqual(chains(three), ["A>X1>T", "A>X2>T", "A>X3>T"]);
    const all = findRoutePaths(graph, { from: "A", to: "T", maxPaths: 20 });
    assert.strictEqual(all.paths.length, 5, "asking for more than exist returns what exists");
  });

  test("orders by length first and by certainty among paths of the same length", () => {
    const routes = ["A", "G", "F", "C", "L1", "L2", "T"].map((id) => route(id));
    const edges = [
      // Declared first, least certain: must not come first.
      edge("A", "G", { attribution: "folder" }), edge("G", "T"),
      edge("A", "F", { attribution: "file" }), edge("F", "T"),
      edge("A", "C"), edge("C", "T"),
      edge("A", "L1"), edge("L1", "L2"), edge("L2", "T"),
    ];
    const graph = graphOf(routes, edges, ["A"]);
    const result = findRoutePaths(graph, { to: "T", maxPaths: 4 });
    assert.deepStrictEqual(chains(result), ["A>C>T", "A>F>T", "A>G>T", "A>L1>L2>T"]);
    assert.deepStrictEqual(result.paths.map((path) => path.weakestAttribution), ["class", "file", "folder", "class"]);

    const two = findRoutePaths(graph, { to: "T", maxPaths: 2 });
    assert.deepStrictEqual(chains(two), ["A>C>T", "A>F>T"], "the cut keeps the most certain of the shortest");
  });

  test("a hop is as certain as its most certain edge and a path as its weakest hop", () => {
    const routes = ["A", "B", "T"].map((id) => route(id));
    const guess = edge("A", "B", { attribution: "folder", trigger: { kind: "user" } });
    const known = edge("A", "B", { attribution: "class", trigger: { kind: "state" } });
    const second = edge("B", "T", { attribution: "composition" });
    const graph = graphOf(routes, [guess, known, second], ["A"]);
    const result = findRoutePaths(graph, { to: "T" });
    assert.strictEqual(result.paths.length, 1);
    const [path] = result.paths;
    assert.strictEqual(path.hops[0].edgeIds[0], known.id, "the most certain edge leads the hop");
    assert.deepStrictEqual(path.hops.map((hop) => hop.attribution), ["class", "composition"]);
    assert.deepStrictEqual(path.hops.map((hop) => hop.certainty), ["extracted", "inferred"]);
    assert.strictEqual(path.weakestAttribution, "composition");
    assert.strictEqual(path.certainty, "inferred");

    const expanded = expandRoutePaths(graph, result);
    assert.strictEqual(expanded.paths[0].weakestAttribution, "composition");
    assert.strictEqual(expanded.paths[0].certainty, "inferred");
    assert.strictEqual(expanded.paths[0].hops[0].certainty, "extracted");
    assert.deepStrictEqual(expanded.paths[0].hops[0].edges.map((item) => item.id), [known.id, guess.id]);
  });

  test("an attribution value it does not know ranks as least certain and extra edge fields pass through", () => {
    const routes = ["A", "N", "K", "T"].map((id) => route(id));
    const future = { ...edge("A", "N", { attribution: "inferred" as Attribution }), targetCertainty: "low" };
    const edges = [future, edge("N", "T"), edge("A", "K", { attribution: "shared" }), edge("K", "T")];
    const graph = graphOf(routes, edges, ["A"]);
    const result = findRoutePaths(graph, { to: "T" });
    assert.deepStrictEqual(chains(result), ["A>K>T", "A>N>T"]);
    assert.strictEqual(result.paths[1].weakestAttribution, "inferred");
    const expanded = expandRoutePaths(graph, result);
    assert.strictEqual((expanded.paths[1].hops[0].edges[0] as TrailEdge & { targetCertainty?: string }).targetCertainty, "low");
  });

  test("uses the certainty the scan gives an edge, ahead of its attribution", () => {
    const routes = ["A", "H", "D", "Q", "T"].map((id) => route(id));
    const edges = [
      // Same attribution everywhere: only the edge certainty tells the chains apart.
      edge("A", "Q", { certainty: "guessed" as TrailEdge["certainty"] }), edge("Q", "T"),
      edge("A", "H", { certainty: "ambiguous", reason: "bound to a helper by name" }), edge("H", "T", { certainty: "extracted" }),
      edge("A", "D", { certainty: "extracted" }), edge("D", "T", { certainty: "inferred", attribution: "class" }),
    ];
    const graph = graphOf(routes, edges, ["A"]);
    const result = findRoutePaths(graph, { to: "T" });
    assert.deepStrictEqual(chains(result), ["A>D>T", "A>H>T", "A>Q>T"]);
    assert.deepStrictEqual(result.paths.map((path) => path.certainty), ["inferred", "ambiguous", "guessed"]);
    assert.deepStrictEqual(result.paths.map((path) => path.weakestAttribution), ["class", "class", "class"]);
    assert.deepStrictEqual(result.paths[1].hops.map((hop) => hop.certainty), ["ambiguous", "extracted"]);

    // A sure edge with a weaker attribution still beats an unsure one in the same hop.
    const sure = edge("A", "T", { certainty: "extracted", attribution: "file" });
    const unsure = edge("A", "T", { certainty: "ambiguous", attribution: "class" });
    const direct = findRoutePaths(graphOf(routes, [unsure, sure], ["A"]), { to: "T" });
    assert.deepStrictEqual(direct.paths[0].hops[0].edgeIds, [sure.id, unsure.id]);
    assert.strictEqual(direct.paths[0].certainty, "extracted");
  });

  test("terminates on cycles and on a dense graph, with simple paths only", () => {
    const ids = Array.from({ length: 14 }, (_, index) => `N${index}`);
    const routes = [...ids, "T", "Island"].map((id) => route(id));
    const edges: TrailEdge[] = [];
    for (const from of ids) {
      for (const to of ids) {
        if (from !== to) {
          edges.push(edge(from, to));
        }
      }
    }
    edges.push(edge("N13", "T"), edge("T", "N0"), edge("N0", "N0"));
    const graph = graphOf(routes, edges, ["N0"]);
    const started = Date.now();
    const result = findRoutePaths(graph, { to: "T", maxPaths: 20 });
    assert.ok(Date.now() - started < 3000, "bounded search");
    assert.strictEqual(result.paths.length, 20);
    assert.deepStrictEqual(result.paths[0].routes, ["N0", "N13", "T"]);
    for (const path of result.paths) {
      assert.strictEqual(new Set(path.routes).size, path.routes.length, `${path.routes.join(">")} repeats a route`);
    }
    assert.strictEqual(new Set(chains(result)).size, 20);
    const lengths = result.paths.map((path) => path.routes.length);
    assert.deepStrictEqual(lengths, [...lengths].sort((a, b) => a - b));

    const unreachable = findRoutePaths(graph, { to: "Island", maxPaths: 20 });
    assert.deepStrictEqual(unreachable.paths, []);
  });

  test("respects maxDepth and says a longer path exists", () => {
    const routes = ["A", "B", "C", "D", "T"].map((id) => route(id));
    const graph = graphOf(routes, [edge("A", "B"), edge("B", "C"), edge("C", "D"), edge("D", "T")], ["A"]);
    assert.deepStrictEqual(chains(findRoutePaths(graph, { to: "T", maxDepth: 4 })), ["A>B>C>D>T"]);
    const cut = findRoutePaths(graph, { to: "T", maxDepth: 3 });
    assert.deepStrictEqual(cut.paths, []);
    assert.deepStrictEqual(cut.noPath?.relaxed, { hops: 4, needs: ["maxDepth"] });
  });

  test("when no path exists it says what is known instead of inventing one", () => {
    const routes = ["S", "A", "B", "T", "Other"].map((id) => route(id));
    const first = edge("S", "A");
    const gap = edge(null, "B", { fromCandidates: ["A", "Other"], attribution: "shared", owner: "SharedButton", source: { path: "lib/widgets/shared_button.dart", line: 12, column: 5 } });
    const last = edge("B", "T", { source: { path: "lib/b.dart", line: 7, column: 3 } });
    const graph = graphOf(routes, [first, gap, last], ["S"]);
    const result = findRoutePaths(graph, { to: "T" });
    assert.deepStrictEqual(result.paths, [], "a chain through an edge without a source is not a path");
    assert.deepStrictEqual(result.unattributedIntoTarget, []);
    const noPath = result.noPath;
    assert.ok(noPath, "an explanation is returned");
    assert.deepStrictEqual(noPath.starts, [{ route: "S", outgoingEdges: 1, reachableRoutes: 1 }]);
    assert.deepStrictEqual(noPath.intoTarget, [{ from: "B", edgeId: last.id, navigation: "push", attribution: "class", certainty: "extracted", at: "lib/b.dart:7" }]);
    assert.deepStrictEqual(noPath.reachesTarget, { total: 1, nearest: [{ route: "B", hops: 1 }] });
    assert.deepStrictEqual(noPath.gaps, [{
      edgeId: gap.id,
      to: "B",
      hopsToTarget: 1,
      callee: "context.push",
      owner: "SharedButton",
      fromCandidates: ["A", "Other"],
      candidatesReachableFromStart: ["A"],
      at: "lib/widgets/shared_button.dart:12",
    }]);
    assert.deepStrictEqual(noPath.nearestReachable, { route: "A", hopsToTarget: 2, unverified: true, through: [gap.id] });
    assert.ok(noPath.summary.includes("lib/widgets/shared_button.dart:12"), noPath.summary);
  });

  test("reports edges into the target without a source and a start that leads nowhere", () => {
    const routes = ["S", "T"].map((id) => route(id));
    const orphan = edge(null, "T", { attribution: "unresolved" });
    const graph = graphOf(routes, [orphan], ["S"]);
    const result = findRoutePaths(graph, { to: "T" });
    assert.deepStrictEqual(result.paths, []);
    assert.deepStrictEqual(result.unattributedIntoTarget.map((item) => item.id), [orphan.id]);
    assert.deepStrictEqual(result.noPath?.starts, [{ route: "S", outgoingEdges: 0, reachableRoutes: 0 }]);
    assert.deepStrictEqual(result.noPath?.intoTarget, []);
    assert.strictEqual(result.noPath?.nearestReachable, null);
    assert.strictEqual(result.noPath?.gaps[0].hopsToTarget, 0);
    assert.ok(/no outgoing/i.test(result.noPath?.summary ?? ""), result.noPath?.summary);
  });

  test("says which filter hides the only path", () => {
    const routes = [route("A"), route("Sheet", { kind: "overlay" }), route("T")];
    const graph = graphOf(routes, [edge("A", "Sheet", { navigation: "overlay" }), edge("Sheet", "T")], ["A"]);
    assert.deepStrictEqual(chains(findRoutePaths(graph, { to: "T" })), ["A>Sheet>T"]);
    const hidden = findRoutePaths(graph, { to: "T", includeOverlays: false });
    assert.deepStrictEqual(hidden.paths, []);
    assert.deepStrictEqual(hidden.noPath?.relaxed, { hops: 2, needs: ["includeOverlays"] });
    assert.strictEqual(hidden.noPath?.intoTarget[0].excludedBy, "includeOverlays");
  });

  test("asks for a start when the scan found no entry route", () => {
    const graph = graphOf([route("A"), route("T")], [edge("A", "T")], []);
    const result = findRoutePaths(graph, { to: "T" });
    assert.deepStrictEqual(result.paths, []);
    assert.ok(result.error && result.error.includes("from"), result.error);
    assert.strictEqual(result.errorArgument, "from");
    assert.deepStrictEqual(chains(findRoutePaths(graph, { from: "A", to: "T" })), ["A>T"]);
  });

  test("an ambiguous end counts every route that matches, not only the candidates shown", () => {
    const routes = Array.from({ length: 20 }, (_, index) => route(`/page${index}`, { path: `/page${index}` }));
    const result = findRoutePaths(graphOf(routes, [], ["/page0"]), { to: "page" });
    assert.strictEqual(result.errorKind, "ambiguous");
    assert.strictEqual(result.ambiguous?.length, 8);
    assert.strictEqual(result.ambiguousTotal, 20);
    assert.ok(result.error?.includes("(20,"), result.error);
  });
});
