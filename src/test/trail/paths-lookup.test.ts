import * as assert from "assert";
import { findRoutePaths, lookupRoute, resolveRoutes } from "../../features/trail/route-paths.js";
import type { TrailEdge, TrailGraph, TrailRoute } from "../../features/trail/types.js";

function route(id: string, extra: Partial<TrailRoute> = {}): TrailRoute {
  return { id, kind: "screen", label: id, framework: "go_router", ...extra };
}

function edge(id: string, from: string | null, to: string): TrailEdge {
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
    source: { path: "lib/app.dart", line: 1, column: 1 },
  };
}

function graphOf(routes: TrailRoute[], edges: TrailEdge[] = [], entry: string[] = []): TrailGraph {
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
    totals: { routes: routes.length, screens: routes.length, overlays: 0, edges: edges.length, edgesWithSource: edges.length, edgesWithoutSource: 0, unresolvedNavigation: 0, filesScanned: 0 },
    diagnostics: [],
  };
}

suite("Trail route lookup", () => {
  const withPaths = graphOf([
    route("AppRoute.home", { label: "home", path: "/home", widget: "HomePage" }),
    route("AppRoute.user", { label: "user", path: "/user/:id", widget: "UserPage" }),
    route("AppRoute.userNew", { label: "userNew", path: "/user/new", widget: "NewUserPage" }),
    route("AppRoute.order", { label: "order", path: "/orders/{orderId}/items/:itemId", widget: "OrderItemPage" }),
    route("AppRoute.files", { label: "files", path: "/files/*", widget: "FilesPage" }),
    route("AppRoute.login", { label: "login", path: "/auth/sign-in", name: "signIn", widget: "LoginPage" }),
    route("/home", { label: "legacy home", widget: "LegacyHomePage" }),
  ]);

  // The shape of the real app's graph today: no route carries a path and labels overlap.
  const withoutPaths = graphOf([
    route("AppRoute.masroufiLoginPage", { label: "masroufiLoginPage", widget: "MasroufiLoginPage", widgetSource: { path: "lib/pages/masroufi/login_page.dart", line: 9, column: 1 } }),
    route("AppRoute.login", { label: "login", widget: "LoginPage", widgetSource: { path: "lib/pages/login/login_page.dart", line: 14, column: 1 } }),
    route("AppRoute.loginActivation", { label: "loginActivation", widget: "LoginActivationPage", source: { path: "lib/app/routes.dart", line: 80, column: 5 } }),
    route("AppRoute.root", { label: "root", widget: "RootPage" }),
  ], [edge("e1", "AppRoute.root", "AppRoute.login"), edge("e2", "AppRoute.root", "AppRoute.masroufiLoginPage"), edge("e3", "AppRoute.masroufiLoginPage", "AppRoute.loginActivation")], ["AppRoute.root"]);

  const found = (graph: TrailGraph, query: string): string => {
    const result = lookupRoute(graph, query);
    assert.strictEqual(result.status, "found", `${query}: ${JSON.stringify(result)}`);
    return result.status === "found" ? `${result.route.id} by ${result.matchedBy}` : "";
  };

  test("an exact id wins over a route whose path is the same text", () => {
    assert.strictEqual(found(withPaths, "/home"), "/home by id");
    assert.strictEqual(found(withPaths, "AppRoute.home"), "AppRoute.home by id");
  });

  test("matches an exact path, ignoring a trailing slash and a query string", () => {
    assert.strictEqual(found(withPaths, "/auth/sign-in"), "AppRoute.login by path");
    assert.strictEqual(found(withPaths, "/auth/sign-in/"), "AppRoute.login by path");
    assert.strictEqual(found(withPaths, "/auth/sign-in?next=%2Fhome#top"), "AppRoute.login by path");
    assert.strictEqual(found(withPaths, "/user/:id"), "AppRoute.user by path");
  });

  test("matches a concrete location against a path pattern with parameters", () => {
    assert.strictEqual(found(withPaths, "/user/42"), "AppRoute.user by pattern");
    assert.strictEqual(found(withPaths, "/user/42?tab=orders"), "AppRoute.user by pattern");
    assert.strictEqual(found(withPaths, "/orders/7/items/3"), "AppRoute.order by pattern");
    assert.strictEqual(found(withPaths, "/files/a/b/c.txt"), "AppRoute.files by pattern");
    assert.strictEqual(found(withPaths, "/user/:userId"), "AppRoute.user by pattern", "a pattern with another parameter name");
    assert.strictEqual(found(withPaths, "/user/new"), "AppRoute.userNew by path", "a literal route beats the pattern");
    const shorter = lookupRoute(withPaths, "/user");
    assert.ok(shorter.status === "ambiguous" && shorter.matchedBy === "substring", "a shorter location is no pattern match; it only resembles two routes");
    assert.strictEqual(lookupRoute(withPaths, "/user/42/extra").status, "none");
    assert.strictEqual(lookupRoute(withPaths, "/orders/7/items").status, "none");
  });

  test("finds a path through a pattern route", () => {
    const graph = graphOf(
      [route("/home", { path: "/home", label: "home" }), route("/user/:id", { path: "/user/:id", label: ":id" })],
      [edge("e1", "/home", "/user/:id")],
      ["/home"],
    );
    const result = findRoutePaths(graph, { to: "/user/42" });
    assert.strictEqual(result.error, undefined);
    assert.deepStrictEqual(result.paths.map((path) => path.routes), [["/home", "/user/:id"]]);
  });

  test("matches a name, label or widget class exactly, whatever the case", () => {
    assert.strictEqual(found(withPaths, "SIGNIN"), "AppRoute.login by name");
    assert.strictEqual(found(withPaths, "Login"), "AppRoute.login by name");
    assert.strictEqual(found(withPaths, "loginpage"), "AppRoute.login by name");
    assert.strictEqual(found(withoutPaths, "login"), "AppRoute.login by name", "an exact label is not ambiguous with labels that contain it");
  });

  test("uses a substring only when it names exactly one route", () => {
    assert.strictEqual(found(withoutPaths, "masroufi"), "AppRoute.masroufiLoginPage by substring");
    assert.strictEqual(found(withoutPaths, "activation"), "AppRoute.loginActivation by substring");
    assert.strictEqual(lookupRoute(withoutPaths, "nothing-like-this").status, "none");
    assert.strictEqual(lookupRoute(withoutPaths, "   ").status, "none");
  });

  test("several matches are ambiguous and list id, path, widget and file", () => {
    const result = lookupRoute(withoutPaths, "/login");
    assert.strictEqual(result.status, "ambiguous");
    if (result.status === "ambiguous") {
      assert.strictEqual(result.matchedBy, "substring");
      assert.strictEqual(result.total, 3);
      assert.deepStrictEqual(result.candidates, [
        { id: "AppRoute.masroufiLoginPage", widget: "MasroufiLoginPage", file: "lib/pages/masroufi/login_page.dart:9" },
        { id: "AppRoute.login", widget: "LoginPage", file: "lib/pages/login/login_page.dart:14" },
        { id: "AppRoute.loginActivation", widget: "LoginActivationPage", file: "lib/app/routes.dart:80" },
      ]);
    }
    assert.deepStrictEqual(resolveRoutes(withoutPaths, "/login").map((item) => item.id), ["AppRoute.masroufiLoginPage", "AppRoute.login", "AppRoute.loginActivation"]);
    assert.deepStrictEqual(resolveRoutes(withoutPaths, "login").map((item) => item.id), ["AppRoute.login"]);
  });

  test("two routes with the same path are ambiguous, not the first one", () => {
    const graph = graphOf([
      route("AppRoute.a", { path: "/same", widget: "APage" }),
      route("AppRoute.b", { path: "/same", widget: "BPage" }),
    ]);
    const result = lookupRoute(graph, "/same");
    assert.strictEqual(result.status, "ambiguous");
    if (result.status === "ambiguous") {
      assert.strictEqual(result.matchedBy, "path");
      assert.deepStrictEqual(result.candidates, [{ id: "AppRoute.a", path: "/same", widget: "APage" }, { id: "AppRoute.b", path: "/same", widget: "BPage" }]);
    }
  });

  test("an ambiguous target or start stops the search and names the argument", () => {
    const target = findRoutePaths(withoutPaths, { to: "/login" });
    assert.deepStrictEqual(target.paths, []);
    assert.strictEqual(target.to, null);
    assert.strictEqual(target.errorKind, "ambiguous");
    assert.strictEqual(target.errorArgument, "to");
    assert.ok(target.error?.includes('"/login"') && target.error.includes("to"), target.error);
    assert.deepStrictEqual(target.candidates?.map((item) => item.id), ["AppRoute.masroufiLoginPage", "AppRoute.login", "AppRoute.loginActivation"]);
    assert.strictEqual(target.ambiguous?.length, 3);
    assert.strictEqual(target.ambiguous?.[1].file, "lib/pages/login/login_page.dart:14");

    const start = findRoutePaths(withoutPaths, { from: "Login", to: "AppRoute.loginActivation" });
    assert.deepStrictEqual(start.paths, [], "AppRoute.login has no way there; the other login routes must not be used as starts");
    assert.strictEqual(start.error, undefined);
    assert.deepStrictEqual(start.from.map((item) => item.id), ["AppRoute.login"]);

    const ambiguousStart = findRoutePaths(withoutPaths, { from: "/login", to: "AppRoute.loginActivation" });
    assert.deepStrictEqual(ambiguousStart.paths, []);
    assert.strictEqual(ambiguousStart.errorKind, "ambiguous");
    assert.strictEqual(ambiguousStart.errorArgument, "from");

    const missing = findRoutePaths(withoutPaths, { to: "AppRoute.ghost" });
    assert.strictEqual(missing.errorKind, "not-found");
    assert.strictEqual(missing.errorArgument, "to");
  });

  test("an id written in another case finds its route before any looser reading", () => {
    const sheet = route("overlay:OtpSheet", { kind: "overlay", shownAs: ["AppRoute.otp"] });
    const graph = graphOf([route("AppRoute.login"), route("AppRoute.loginOtp"), route("AppRoute.otp"), sheet], [], ["AppRoute.login"]);
    const login = lookupRoute(graph, "approute.login");
    assert.deepStrictEqual(login.status === "found" && [login.route.id, login.matchedBy], ["AppRoute.login", "id"]);
    const otp = lookupRoute(graph, "approute.otp");
    assert.deepStrictEqual(otp.status === "found" && [otp.route.id, otp.matchedBy], ["AppRoute.otp", "id"], "not the sheet shown under that name");
    const twice = lookupRoute(graphOf([route("AppRoute.Home"), route("AppRoute.home")]), "approute.HOME");
    assert.strictEqual(twice.status, "ambiguous");
    assert.deepStrictEqual(twice.status === "ambiguous" && [twice.matchedBy, twice.total], ["id", 2]);
  });
});
