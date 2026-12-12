import * as assert from "assert";
import * as path from "path";
import { scanRouteGraph, type TrailGraph } from "../../features/trail/index.js";

/** A call is bound to a destination helper by what its receiver can be, not by the method name alone. */
suite("Trail graph: destination helpers", () => {
  const cases = path.resolve(__dirname, "../../../src/test/fixtures/trail_cases");
  let graph: TrailGraph;
  const edges = (): string[] => graph.edges.map((edge) => `${edge.from} -> ${edge.to}`).sort();

  suiteSetup(async () => {
    graph = await scanRouteGraph(path.join(cases, "helper_binding"));
  });

  test("binds a call when the receiver can be the helper", () => {
    const expected = [
      "/home -> /login", // navigator.login(): field typed AuthNavigator
      "/home -> /orders", // context.toOrders(): extension on BuildContext
      "/login -> /home", // AppNav.toHome(context): static call on the class
      "/orders -> /profile", // openProfile(context): top-level function
      "/orders -> /login", // admin.login(): local typed with a subclass
      "/settings -> /login", // locator<AuthNavigator>().login()
    ];
    for (const edge of expected) {
      assert.ok(edges().includes(edge), `missing ${edge} in ${edges().join(", ")}`);
    }
    const typed = graph.edges.find((edge) => edge.from === "/home" && edge.to === "/login");
    assert.strictEqual(typed?.callee, "navigator.login");
    assert.strictEqual(typed?.certainty, "inferred", "the destination is read from the helper, not from the call");
    assert.ok(typed?.reason?.includes("AuthNavigator.login"));
  });

  test("does not invent an edge from a same-named method on another receiver", () => {
    assert.ok(!edges().includes("/profile -> /login"), "authRepository.login() is AuthRepository.login");
    assert.strictEqual(graph.edges.filter((edge) => edge.to === "/orders").length, 1, "cart.toOrders() is Cart.toOrders");
    assert.strictEqual(graph.edges.filter((edge) => edge.to === "/profile").length, 1, "analytics.openProfile() is Analytics.openProfile");
    assert.strictEqual(graph.edges.filter((edge) => edge.to === "/login").length, 3);
  });

  test("an unknown receiver binds only through a method name that is unique in the project, and says so", () => {
    const guessed = graph.edges.find((edge) => edge.from === "/cart" && edge.to === "/settings");
    assert.strictEqual(guessed?.certainty, "ambiguous");
    assert.ok(guessed?.reason?.includes("nav"), guessed?.reason);
    // session.login(): `login` is declared by AuthNavigator and AuthRepository, so the call is listed, not drawn.
    const listed = graph.unresolvedNavigation.find((item) => item.callee === "session.login");
    assert.ok(listed, "the call the scan could not bind is reported");
    assert.ok(listed.reason?.includes("AuthNavigator.login"), listed.reason);
    assert.strictEqual(graph.unresolvedNavigation.length, 1, "calls on a receiver of a known other type are not navigation");
  });
});

/** Where a helper is declared does not decide whether it is one; what its call can reach decides which one it is. */
suite("Trail graph: helpers wherever they are declared", () => {
  const cases = path.resolve(__dirname, "../../../src/test/fixtures/trail_cases");
  const scan = (name: string): Promise<TrailGraph> => scanRouteGraph(path.join(cases, name));
  const show = (graph: TrailGraph): string[] =>
    graph.edges.map((edge) => `${edge.from} -> ${edge.to} ${edge.navigation} ${edge.certainty}${edge.via ? ` via ${edge.via}` : ""}`).sort();

  test("a function declared in a page's own file that navigates to a fixed route leads there from each of its call sites", async () => {
    const graph = await scan("helper_in_page_file");
    const into = graph.edges.filter((edge) => edge.to === "/result").map((edge) => `${edge.from} ${edge.callee} ${edge.certainty}`).sort();
    assert.deepStrictEqual(into, [
      "/cart showResult inferred",
      "/home showResult inferred",
      // reopenResult() is called by nobody: drawn where it is written, and its own page is not its source.
      "null context.push ambiguous",
    ]);
    assert.ok(graph.edges.every((edge) => edge.from !== edge.to), show(graph).join(", "));
    assert.strictEqual(graph.unresolvedNavigation.length, 0);
    assert.ok(graph.navigationHelpers.some((helper) => helper.name === "showResult"));
  });

  test("a static method of a sheet that shows the sheet is an overlay helper: its call sites open the sheet, and it is never a self-loop", async () => {
    const graph = await scan("sheet_static_show");
    assert.deepStrictEqual(show(graph), [
      "/cards -> /done go extracted via overlay:ConfirmDialog",
      "/cards -> overlay:ConfirmDialog overlay extracted via overlay:ReasonSheet",
      "/cards -> overlay:ReasonSheet overlay inferred",
      // DeliverySheet.show() is called by nobody: the sheet does not open itself.
      "null -> overlay:DeliverySheet overlay ambiguous",
    ]);
    const reason = graph.edges.find((edge) => edge.to === "overlay:ReasonSheet")?.reason ?? "";
    assert.ok(reason.includes("ReasonSheet.show"), reason);
    assert.strictEqual(graph.unresolvedNavigation.length, 0, "Toast.show is another class's method");
  });

  test("a call keeps the kind its own receiver gives it; a project helper of the same name decides only the calls that reach it", async () => {
    const graph = await scan("helper_kinds");
    const kinds = graph.edges.map((edge) => `${edge.callee} -> ${edge.to} ${edge.navigation}`).sort();
    assert.deepStrictEqual(kinds, [
      "GoRouter.of(context).replace -> /cart replace",
      "context.go -> AppRoute.account_settings go",
      // Nav.replace on BuildContext calls go().
      "context.replace -> AppRoute.login go",
    ]);
  });

  test("same-named helpers of unrelated classes are each bound through the receiver, and an import prefix names the class", async () => {
    const graph = await scan("import_prefix");
    const result = graph.routes.find((route) => route.id === "/b");
    assert.strictEqual(result?.widget, "ResultPage");
    assert.strictEqual(result?.widgetSource?.path, "lib/b/pages.dart", "`b.ResultPage()` is the class of the import prefixed `b`");
    assert.deepStrictEqual(graph.edges.map((edge) => `${edge.from} -> ${edge.to} ${edge.callee}`).sort(), [
      "/b -> /login context.go",
      "/home -> /cart getIt<ShopNavigator>().open",
      "/home -> /cart shop.open",
      "/home -> /login auth.open",
      "/home -> /login context.read<AuthNavigator>().open",
      "/login -> /home context.go",
      // No call is bound to either toOffers: each is drawn where it is written, from no known screen.
      "null -> /cart GoRouter.of(this).go",
      // The other ResultPage (lib/a/pages.dart) is built by nobody.
      "null -> /cart context.go",
      "null -> /login GoRouter.of(this).go",
    ]);
    // door.open() is Door.open and draws nothing; context.toOffers() reaches two extensions and is listed.
    assert.deepStrictEqual(graph.unresolvedNavigation.map((item) => item.callee), ["context.toOffers"]);
    assert.ok(graph.unresolvedNavigation[0].reason?.includes("ShopLinks.toOffers") && graph.unresolvedNavigation[0].reason?.includes("AuthLinks.toOffers"),
      graph.unresolvedNavigation[0].reason);
  });
});
