import * as assert from "assert";
import { findRoutePaths, lookupRoute } from "../../features/trail/route-paths.js";
import type { TrailEdge, TrailGraph, TrailRoute } from "../../features/trail/types.js";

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

suite("Trail paths through shells and sheets shown under a route name", () => {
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
      source: { path: "lib/shell.dart", line: counter, column: 1 },
      ...extra,
    };
  };
  const chains = (result: { paths: Array<{ routes: string[] }> }): string[] => result.paths.map((path) => path.routes.join(">"));

  setup(() => {
    counter = 0;
  });

  test("what a shell navigates to is reached from each of its tabs", () => {
    // The shell (bottom bar, drawer) is on screen around its tabs: its buttons are theirs to press.
    const routes = [
      route("root"),
      route("home", { shell: "shell:Menu" }),
      route("settings", { shell: "shell:Menu" }),
      route("shell:Menu", { tabs: ["home", "settings"] }),
      route("profile"),
      route("other"),
    ];
    const edges = [edge("root", "home"), edge("home", "settings", { navigation: "tab" }), edge("shell:Menu", "profile"), edge("root", "other")];
    const graph = graphOf(routes, edges, ["root"]);
    assert.deepStrictEqual(chains(findRoutePaths(graph, { to: "profile" })), ["root>home>profile", "root>home>settings>profile"]);
    const hop = findRoutePaths(graph, { to: "profile" }).paths[0].hops[1];
    assert.deepStrictEqual(hop.edgeIds, ["e3"], "the hop is the shell's own call");
    assert.deepStrictEqual(chains(findRoutePaths(graph, { from: "settings", to: "profile" })), ["settings>profile"]);
    // A route outside the shell does not get its buttons.
    assert.deepStrictEqual(chains(findRoutePaths(graph, { from: "other", to: "profile" })), []);
    // A shell's edge to one of its own tabs is no hop from that tab to itself.
    const self = graphOf(routes, [edge("root", "home"), edge("shell:Menu", "home")], ["root"]);
    assert.deepStrictEqual(chains(findRoutePaths(self, { to: "home" })), ["root>home"]);
  });

  test("popping back to a route is not a way to get there", () => {
    // popUntil(list) from the result page returns to a list that is already under it: it opens nothing new.
    const routes = ["root", "list", "form", "result", "elsewhere"].map((id) => route(id));
    const edges = [
      edge("root", "list"),
      edge("list", "form"),
      edge("form", "result"),
      edge("result", "list", { navigation: "pop" }),
      edge("result", "elsewhere", { navigation: "pop" }),
    ];
    const graph = graphOf(routes, edges, ["root"]);
    assert.deepStrictEqual(chains(findRoutePaths(graph, { to: "list" })), ["root>list"]);
    assert.deepStrictEqual(chains(findRoutePaths(graph, { from: "result", to: "list" })), [], "from the result page, the list is behind, not ahead");
    const none = findRoutePaths(graph, { to: "elsewhere" });
    assert.deepStrictEqual(chains(none), []);
    assert.deepStrictEqual(none.noPath?.intoTarget.map((item) => [item.from, item.navigation]), [["result", "pop"]], "the pop is still shown as evidence");
    assert.match(none.noPath?.summary ?? "", /No call with a known source screen navigates forward into elsewhere/);
    assert.match(none.noPath?.summary ?? "", /1 call only returns to it \(pop\) from result/);
  });

  test("a route name that only labels what is shown finds the widget shown under it", () => {
    const sheet = route("overlay:OtpSheet", { kind: "overlay", widget: "OtpSheet", shownAs: ["AppRoute.otp"] });
    const graph = graphOf([route("login"), sheet], [edge("login", "overlay:OtpSheet")], ["login"]);
    const found = lookupRoute(graph, "AppRoute.otp");
    assert.strictEqual(found.status, "found");
    assert.deepStrictEqual(found.status === "found" && [found.route.id, found.matchedBy], ["overlay:OtpSheet", "shown-as"]);
    assert.deepStrictEqual(chains(findRoutePaths(graph, { to: "AppRoute.otp" })), ["login>overlay:OtpSheet"]);

    // Two widgets shown under one name: the caller chooses.
    const second = route("overlay:PinSheet", { kind: "overlay", widget: "PinSheet", shownAs: ["AppRoute.otp"] });
    const two = lookupRoute(graphOf([route("login"), sheet, second], [], ["login"]), "AppRoute.otp");
    assert.strictEqual(two.status, "ambiguous");
    assert.deepStrictEqual(two.status === "ambiguous" && two.candidates.map((candidate) => candidate.id), ["overlay:OtpSheet", "overlay:PinSheet"]);

    // A real route of that id wins over what is shown under its name.
    const real = lookupRoute(graphOf([route("AppRoute.otp"), sheet], [], ["AppRoute.otp"]), "AppRoute.otp");
    assert.deepStrictEqual(real.status === "found" && [real.route.id, real.matchedBy], ["AppRoute.otp", "id"]);
  });

  test("no path: a tab counts the calls of its shell, and a start that only returns says so", () => {
    const routes = [route("shell:S", { tabs: ["Tab1", "Tab2"] }), route("Tab1", { shell: "shell:S" }), route("Tab2", { shell: "shell:S" }), route("X"), route("Y"), route("T")];
    const fromTab = findRoutePaths(graphOf(routes, [edge("shell:S", "X"), edge("X", "Y")], ["Tab1"]), { from: "Tab1", to: "T" });
    assert.deepStrictEqual(fromTab.noPath?.starts, [{ route: "Tab1", outgoingEdges: 1, reachableRoutes: 2 }]);
    assert.ok(!/no outgoing/i.test(fromTab.noPath?.summary ?? ""), fromTab.noPath?.summary);

    const popOnly = findRoutePaths(graphOf([route("A"), route("B"), route("T")], [edge("A", "B", { navigation: "pop" })], ["A"]), { from: "A", to: "T" });
    assert.deepStrictEqual(popOnly.noPath?.starts, [{ route: "A", outgoingEdges: 0, returnEdges: 1, reachableRoutes: 0 }]);
    assert.ok(/A has no outgoing calls with a known source screen other than 1 return \(pop\)/.test(popOnly.noPath?.summary ?? ""), popOnly.noPath?.summary);
  });
});
