import * as assert from "assert";
import * as path from "path";
import { scanRouteGraph, type TrailEdge, type TrailGraph } from "../../features/trail/index.js";

/** Routes that reach the navigation call as data: a field of a model, a constructor parameter of a widget; and calls that pop back to a route. */
suite("Trail graph: routes passed as data, and popping back to a route", () => {
  const cases = path.resolve(__dirname, "../../../src/test/fixtures/trail_cases");
  const scan = (name: string): Promise<TrailGraph> => scanRouteGraph(path.join(cases, name));
  const from = (graph: TrailGraph, id: string): TrailEdge[] => graph.edges.filter((edge) => edge.from === id);
  const show = (edges: TrailEdge[]): string[] =>
    edges.map((edge) => `${edge.navigation} ${edge.to} [${edge.guards.join(" && ")}] ${edge.certainty}`).sort();

  test("a route held in a field of a model leads to the routes of the list the call reads", async () => {
    const graph = await scan("data_routes");
    assert.deepStrictEqual(show(from(graph, "AppRoute.drawer")), [
      // `if (top[index].useGo)`: only the entry built with `useGo: true`.
      "go AppRoute.b [top[index].useGo] inferred",
      // The others, each under the condition it is in the list under; the ternary gives both of its routes.
      "push AppRoute.a [!(top[index].useGo) && signedIn] inferred",
      "push AppRoute.c [!(top[index].useGo) && dollar] inferred",
      "push AppRoute.d [!(top[index].useGo) && !dollar] inferred",
      // `bottom[index].path` reads the other list: its one route, none of the first list's.
      "push AppRoute.e [] inferred",
    ]);
    const reason = from(graph, "AppRoute.drawer").find((edge) => edge.to === "AppRoute.a")?.reason ?? "";
    assert.ok(reason.includes("MenuItem") && reason.includes("path") && reason.includes("`top`"), reason);
    assert.ok(from(graph, "AppRoute.drawer").every((edge) => edge.source.path === "lib/pages/drawer_page.dart" && edge.attribution === "class"));
  });

  test("an entry the call's own condition excludes is not a destination", async () => {
    const graph = await scan("data_routes");
    // `if (item.route == AppRoute.h) openWeb() else pushNavigation(item.route)`: f and g, never h.
    assert.deepStrictEqual(show(from(graph, "AppRoute.links")), [
      "push AppRoute.f [!(item.route == AppRoute.h)] inferred",
      "push AppRoute.g [!(item.route == AppRoute.h)] inferred",
    ]);
    assert.ok(!graph.edges.some((edge) => edge.to === "AppRoute.h"));
  });

  test("objects written elsewhere are found through the declared class of what the call reads", async () => {
    const graph = await scan("data_routes");
    assert.deepStrictEqual(show(from(graph, "AppRoute.settings")), ["push AppRoute.i [] inferred", "push AppRoute.j [] inferred"]);
    const reason = from(graph, "AppRoute.settings")[0]?.reason ?? "";
    assert.ok(reason.includes("SettingLink.target") && reason.includes("2 of 3"), reason);
  });

  test("a call that reads no readable route, or whose object has an unknown class, stays listed with the reason", async () => {
    const graph = await scan("data_routes");
    const listed = Object.fromEntries(graph.unresolvedNavigation.map((item) => [item.expression, item.reason ?? ""]));
    assert.deepStrictEqual(Object.keys(listed).sort(), ["destination", "entry.path", "outside[0].path"]);
    assert.ok(listed["outside[0].path"].includes("MenuItem") && listed["outside[0].path"].includes("no readable route"), listed["outside[0].path"]);
    // Two classes have a `path` that holds routes; nothing says which one `entry` is, so no edge is drawn.
    assert.ok(listed["entry.path"].includes("MenuItem.path") && listed["entry.path"].includes("Shortcut.path"), listed["entry.path"]);
    assert.strictEqual(from(graph, "AppRoute.mystery").length, 0);
    assert.ok(!graph.edges.some((edge) => edge.to === "AppRoute.p"));
    assert.ok(listed["destination"].includes("OpaqueButton") && listed["destination"].includes("destination"), listed["destination"]);
  });

  test("a route passed through a widget parameter leaves from the screen that builds that call site", async () => {
    const graph = await scan("data_routes");
    // RouteButton is built by both pages; each one leads only where its own button was told to.
    assert.deepStrictEqual(show(from(graph, "AppRoute.k")), ["go AppRoute.o [] inferred", "push AppRoute.l [] inferred"]);
    assert.deepStrictEqual(show(from(graph, "AppRoute.m")), [
      // `const RouteTile()` passes no path: the parameter's default.
      "go AppRoute.home [] inferred",
      "push AppRoute.n [canSeeN] inferred",
    ]);
    const toL = from(graph, "AppRoute.k").find((edge) => edge.to === "AppRoute.l");
    assert.deepStrictEqual(toL?.source, { path: "lib/pages/button_pages.dart", line: 9, column: 26 }, "the edge is where the route is chosen");
    assert.strictEqual(toL?.trigger.hint, "onPressed", "the trigger is the navigating call's");
    assert.ok(toL?.reason?.includes("RouteButton") && toL.reason.includes("appRoute") && toL.reason.includes("lib/widgets/route_button.dart:11"), toL?.reason);
    assert.ok(!graph.edges.some((edge) => edge.from === null), "no navigation is left without a screen");
  });

  test("a screen that is handed its route by the route table leaves from itself", async () => {
    const graph = await scan("data_routes");
    assert.deepStrictEqual(show(from(graph, "AppRoute.landing")), ["push AppRoute.a [] inferred"]);
    const edge = from(graph, "AppRoute.landing")[0];
    assert.strictEqual(edge.source.path, "lib/pages/button_pages.dart", "the screen's own call, not the route table");
    assert.ok(edge.reason?.includes("LandingPage.next"), edge.reason);
    assert.deepStrictEqual(graph.edges.filter((item) => item.to === "AppRoute.a").map((item) => item.from).sort(), ["AppRoute.drawer", "AppRoute.landing"]);
  });

  test("a sheet that shows a widget it was constructed with leads to that widget, from where it is built", async () => {
    const graph = await scan("overlay_fields");
    const found = graph.edges.map((edge) => `${edge.from} -> ${edge.to} [${edge.navigation}] ${edge.certainty} :${edge.source.line}`).sort();
    assert.deepStrictEqual(found, [
      "/other -> /reports/transfers [overlay] inferred :26",
      "/reports -> /reports/transfers [overlay] inferred :15",
      "/reports -> overlay:PaymentsFilter [overlay] inferred :16",
    ]);
    const edge = graph.edges.find((candidate) => candidate.to === "overlay:PaymentsFilter");
    assert.ok(edge?.reason?.includes("_FilterSheet") && edge.reason.includes("page") && edge.reason.includes("3 of 4"), edge?.reason);
    assert.strictEqual(edge?.trigger.hint, "onTap");
  });

  test("popUntil and project helpers named popUntil… give a pop edge to the route popped to", async () => {
    const graph = await scan("pop_until");
    assert.deepStrictEqual(show(from(graph, "AppRoute.result")), [
      "pop AppRoute.home [] extracted",
      "pop AppRoute.list [] extracted",
    ]);
    assert.deepStrictEqual(show(from(graph, "AppRoute.done")), [
      // The predicate of `pushNamedAndRemoveUntil` is not a destination: one edge, to what is pushed.
      "go AppRoute.other [] extracted",
      "pop AppRoute.details [] extracted",
      "pop AppRoute.home [] extracted",
      // `popUntilThenPush(context, list, other)`: back to the first, then on to the second.
      "pop AppRoute.list [] extracted",
      "push AppRoute.other [] extracted",
    ]);
    assert.deepStrictEqual(graph.unresolvedNavigation.map((item) => `${item.callee}(${item.expression})`), ["Navigator.popUntil(target)"]);
    assert.ok(graph.unresolvedNavigation[0].reason?.includes("popped to"), graph.unresolvedNavigation[0].reason);
  });

  test("list entries built with a named constructor are read; entries that cannot be read are said to exist", async () => {
    const graph = await scan("named_constructors");
    assert.deepStrictEqual(show(from(graph, "/menu")), [
      // `Item.local(...)` is read; `Item(external: true)` and `Item.web(...)` (`: external = true`) are excluded by `!item.external`.
      "go /a [!item.external] inferred",
      "go /b [!item.external] inferred",
      "go /d [] inferred",
      // `const Link.home()` sets `route` in its initializer list.
      "push /d [] inferred",
      "push /e [] inferred",
      "replace /a [] inferred",
      "replace /c [] inferred",
    ]);
    const items = from(graph, "/menu").find((edge) => edge.to === "/b")?.reason ?? "";
    // Every entry of `items` is read, `Item.web(...)` written without `const` too.
    assert.ok(items.includes("2 of 2") && !items.includes("cannot read"), items);
    const mixed = from(graph, "/menu").find((edge) => edge.navigation === "replace" && edge.to === "/a")?.reason ?? "";
    assert.ok(mixed.includes("1 of 1") && mixed.includes("cannot read"), mixed);
    // A variable in the list is an entry too.
    const saved = from(graph, "/menu").find((edge) => edge.navigation === "replace" && edge.to === "/c")?.reason ?? "";
    assert.ok(saved.includes("cannot read"), saved);
  });
});
