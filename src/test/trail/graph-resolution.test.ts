import * as assert from "assert";
import * as path from "path";
import { scanRouteGraph, type TrailGraph, type TrailRoute } from "../../features/trail/index.js";

/** Which class a name means, and which path or name a route expression stands for. */
suite("Trail graph: resolving classes and route expressions", () => {
  const cases = path.resolve(__dirname, "../../../src/test/fixtures/trail_cases");
  const scan = (name: string): Promise<TrailGraph> => scanRouteGraph(path.join(cases, name));
  const route = (graph: TrailGraph, id: string): TrailRoute | undefined => graph.routes.find((candidate) => candidate.id === id);
  const edges = (graph: TrailGraph): string[] => graph.edges.map((edge) => `${edge.from} -> ${edge.to} [${edge.attribution}]`).sort();

  test("a class name used by the router means the class its file imports, also through a barrel", async () => {
    const graph = await scan("same_name_classes");
    assert.strictEqual(route(graph, "/purchase")?.widgetSource?.path, "lib/pages/zeta/purchase_page.dart", "package: import of the project itself");
    assert.strictEqual(route(graph, "/settings")?.widgetSource?.path, "lib/pages/settings/settings_page.dart", "import of a file that exports it");
    assert.strictEqual(route(graph, "/done")?.widgetSource?.path, "lib/home/home_page.dart");
    const all = edges(graph);
    assert.ok(all.includes("/purchase -> /done [class]"), all.join(", "));
    assert.ok(all.includes("/settings -> /home [class]"), all.join(", "));
    // The other PurchasePage and SettingsPage are different classes: their navigation does not leave from the routes.
    assert.ok(!all.some((edge) => edge.startsWith("/purchase -> /old") || edge.startsWith("/settings -> /old")), all.join(", "));
    assert.strictEqual(graph.edges.filter((edge) => edge.to === "/old").length, 2, "their navigation is kept, without a claim on the routes");
  });

  test("a class name the imports cannot decide leaves the route's widget open instead of taking the first match", async () => {
    const graph = await scan("same_name_classes");
    const report = route(graph, "/report");
    assert.strictEqual(report?.widget, "ReportPage");
    assert.strictEqual(report?.widgetSource, undefined);
    assert.deepStrictEqual(report?.widgetCandidates, ["lib/pages/one/report_page.dart", "lib/pages/two/report_page.dart"]);
    assert.ok(graph.diagnostics.some((item) => item.message.includes("ReportPage") && item.message.includes("lib/pages/two/report_page.dart")));
    assert.ok(!graph.edges.some((edge) => edge.from === "/report"), "neither class's navigation is claimed for /report");
    assert.strictEqual(graph.edges.filter((edge) => edge.to === "/home" && edge.from === null).length, 2);
  });

  test("reads the path and name an enum getter or field gives each value, however the getter is spelled", async () => {
    const graph = await scan("enum_paths");
    const paths = Object.fromEntries(graph.routes.map((item) => [item.id, item.path]));
    assert.deepStrictEqual(paths, {
      "AppRoute.root": "/root",
      "AppRoute.login": "/login",
      "AppRoute.details": "/login/details",
      "Screen.home": "/",
      "Screen.profile": "/user/profile",
      "Tab.feed": "/tabs/feed",
      "Tab.search": "/tabs/search",
    });
    assert.strictEqual(route(graph, "Screen.profile")?.name, "screen-profile");
    assert.strictEqual(route(graph, "AppRoute.details")?.parent, "AppRoute.login");
    assert.deepStrictEqual(graph.entry, ["AppRoute.root"]);
    assert.deepStrictEqual(edges(graph), [
      "AppRoute.root -> AppRoute.details [class]",
      "AppRoute.root -> AppRoute.details [class]",
      "AppRoute.root -> Screen.profile [class]",
      "AppRoute.root -> Screen.profile [class]",
      "AppRoute.root -> Tab.feed [class]",
      "AppRoute.root -> Tab.search [class]",
    ]);
    assert.ok(!graph.routes.some((item) => item.id.startsWith("Mood.")), "an enum no router declaration uses is not a route enum");
    assert.strictEqual(graph.unresolvedNavigation.length, 0);
  });

  test("resolves relative path constants, name constants and constants interpolated into a location", async () => {
    const graph = await scan("nested_constants");
    const details = route(graph, "/home/details");
    assert.ok(details, `routes: ${graph.routes.map((item) => item.id).join(", ")}`);
    assert.strictEqual(details.name, "details-name");
    assert.strictEqual(details.parent, "/home");
    assert.deepStrictEqual(edges(graph), [
      "/home -> /home/details [class]",
      "/home -> /home/details [class]",
      "/home -> /home/edit/:id [class]",
      "/home -> /home/edit/:id [class]",
    ]);
    assert.deepStrictEqual(graph.unresolvedNavigation.map((item) => item.expression), ["Routes.greeting"]);
  });

  test("a route declared twice stays one route and is reported with both declarations", async () => {
    const graph = await scan("duplicate_routes");
    assert.deepStrictEqual(graph.routes.map((item) => item.id), ["AppRoute.home", "AppRoute.menu", "/about"]);
    const messages = graph.diagnostics.map((item) => item.message);
    const menu = messages.find((message) => message.includes("AppRoute.menu"));
    assert.ok(menu && menu.includes("lib/router.dart:16") && menu.includes("lib/router.dart:21"), messages.join(" | "));
    const about = messages.find((message) => message.includes("/about"));
    assert.ok(about && about.includes("lib/router.dart:22") && about.includes("lib/router.dart:23"), messages.join(" | "));
    assert.strictEqual(messages.filter((message) => message.includes("declared")).length, 2, "AppRoute.home is declared once");
  });

  test("a destination returned by a function of the project is read from what the function returns", async () => {
    const graph = await scan("route_functions");
    const found = graph.edges.map((edge) => `${edge.to} [${edge.guards.join(" && ")}] ${edge.certainty}`).sort();
    assert.deepStrictEqual(found, [
      "AppRoute.a [hasCustomer] inferred",
      "AppRoute.b [!hasCustomer] inferred",
      "AppRoute.c [kind == Kind.x] inferred",
      "AppRoute.d [kind == Kind.y] inferred",
    ]);
    assert.ok(graph.edges.every((edge) => edge.from === "AppRoute.home"));
    assert.ok(graph.edges.find((edge) => edge.to === "AppRoute.a")?.reason?.includes("destinationFor"));
    assert.deepStrictEqual(graph.unresolvedNavigation.map((item) => item.expression), ["resolve(kind)"]);
  });

  test("a redirect that calls a function, names one, or returns a local goes where that returns", async () => {
    const graph = await scan("redirect_functions");
    const redirects = graph.edges.filter((edge) => edge.navigation === "redirect")
      .map((edge) => `${edge.from} -> ${edge.to} [${edge.guards.join(" && ")}] ${edge.certainty}`).sort();
    assert.deepStrictEqual(redirects, [
      "/admin -> /home [!Auth.isAdmin] inferred",
      "/profile -> /login [!(s.matchedLocation == '/admin') && Auth.role == Role.guest] extracted",
      "/settings -> /admin [Auth.isAdmin] extracted",
      "/settings -> /home [!Auth.isAdmin] extracted",
      "null -> /login [!Auth.loggedIn] inferred",
    ]);
    assert.ok(graph.edges.find((edge) => edge.to === "/login" && edge.from === null)?.reason?.includes("authGuard"));
    assert.deepStrictEqual(graph.navigationStyles?.find((usage) => usage.style === "redirect"),
      { style: "redirect", seen: 4, resolved: 4, unresolved: 0, notDrawn: 0 });
  });

  test("a push through a navigator key is navigation: read when it names a route, listed when it does not", async () => {
    const graph = await scan("navigator_key");
    assert.deepStrictEqual(graph.edges.map((edge) => `${edge.from} -> ${edge.to} ${edge.navigation}`), ["null -> /inbox push"]);
    assert.deepStrictEqual(graph.unresolvedNavigation.map((item) => `${item.callee}(${item.expression})`).sort(), [
      "navKey.currentState!.pushNamed(data['route'] as String)",
      "navKey.currentState?.push(MaterialPageRoute(builder: (_) => buildPage(pending)))",
      "navKey.currentState?.pushNamed(target)",
      "state.pushNamed(pending)",
    ]);
    assert.deepStrictEqual(graph.navigationStyles?.find((usage) => usage.style === "router"),
      { style: "router", seen: 5, resolved: 1, unresolved: 4, notDrawn: 0 });
  });

  test("a popUntil predicate is a pop edge to each route it names, marked when it also stops elsewhere, and listed when it names none it can read", async () => {
    const graph = await scan("pop_predicates");
    const found = graph.edges.map((edge) => `${edge.to} ${edge.navigation} ${edge.certainty} :${edge.source.line}`).sort();
    assert.deepStrictEqual(found, [
      "/cart pop extracted :10",
      "/cart pop inferred :9",
      "/login go extracted :7",
      "/login go extracted :8",
    ]);
    assert.ok(graph.edges.find((edge) => edge.source.line === 9)?.reason?.includes("isFirst"));
    assert.deepStrictEqual(graph.unresolvedNavigation.map((item) => `${item.callee} :${item.source.line}`), ["Navigator.of(context).popUntil :11"]);
    // `(r) => r.isFirst` pops to the first route: read, and deliberately not drawn.
    assert.deepStrictEqual(graph.navigationStyles?.find((usage) => usage.style === "router"),
      { style: "router", seen: 6, resolved: 4, unresolved: 1, notDrawn: 1 });
  });
});
