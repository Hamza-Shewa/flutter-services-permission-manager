import * as assert from "assert";
import * as path from "path";
import { scanRouteGraph, type TrailEdge, type TrailGraph } from "../../features/trail/index.js";

/** Which screen a navigation call belongs to. One small project per case in `fixtures/trail_cases`. */
suite("Trail graph: source screen of an edge", () => {
  const cases = path.resolve(__dirname, "../../../src/test/fixtures/trail_cases");
  const scan = (name: string): Promise<TrailGraph> => scanRouteGraph(path.join(cases, name));
  const into = (graph: TrailGraph, to: string): TrailEdge[] => graph.edges.filter((edge) => edge.to === to);

  test("a widget no page builds keeps its navigation as an edge without a source", async () => {
    const graph = await scan("orphan_widget");
    const [signup] = into(graph, "/signup");
    assert.ok(signup, "build() of an unused widget still navigates to /signup");
    assert.strictEqual(signup.from, null);
    assert.strictEqual(signup.attribution, "unresolved");
    assert.strictEqual(signup.source.path, "lib/shared/sign_up_button.dart");
    assert.strictEqual(signup.trigger.hint, "onPressed");
    const [terms] = into(graph, "/terms");
    assert.strictEqual(terms?.from, null, "initState of an unused widget");
    assert.strictEqual(terms.trigger.kind, "lifecycle");
    assert.deepStrictEqual(
      graph.navigationHelpers.map((helper) => helper.name).filter((name) => name === "build" || name === "initState"),
      [],
      "framework methods are never navigation helpers",
    );
  });

  test("a navigating function that is never called keeps its edge instead of vanishing", async () => {
    const graph = await scan("orphan_widget");
    const [help] = into(graph, "/help");
    assert.ok(help, "openHelp() has no call site, so the edge is drawn where the navigation is written");
    assert.strictEqual(help.from, null);
    assert.strictEqual(help.source.path, "lib/shared/help_links.dart");
    assert.strictEqual(graph.unresolvedNavigation.length, 0);
  });

  test("a private page class in the router file is the route's widget and owns its navigation", async () => {
    const graph = await scan("private_widgets");
    const landing = graph.routes.find((route) => route.id === "/");
    assert.strictEqual(landing?.widget, "_Landing");
    assert.strictEqual(landing?.widgetSource?.path, "lib/router.dart");
    const [about] = into(graph, "/about");
    assert.strictEqual(about?.from, "/");
    assert.strictEqual(about.attribution, "class");
  });

  test("a private wrapper widget passes composition on, and same-named private classes stay apart", async () => {
    const graph = await scan("private_widgets");
    const pairs = (to: string): string[] => into(graph, to).map((edge) => `${edge.from}:${edge.attribution}`).sort();
    assert.deepStrictEqual(pairs("/faq"), ["/other:composition"], "FaqLink is built by other_page.dart's _View only");
    // SignUpButton is built by home_page.dart's _View; the unused _Landing of other_page.dart is not the route "/".
    assert.deepStrictEqual(pairs("/signup"), ["/home:composition", "null:unresolved"], "the _Landing of other_page.dart is built by nobody");
  });

  test("private widgets of the same name shown as sheets by two pages are two overlays", async () => {
    const graph = await scan("private_widgets");
    const sheets = graph.edges.filter((edge) => edge.navigation === "overlay").map((edge) => `${edge.from} -> ${edge.to}`).sort();
    assert.deepStrictEqual(sheets, [
      "/home -> overlay:_Sheet@lib/features/home/home_page.dart",
      "/other -> overlay:_Sheet@lib/features/other/other_page.dart",
    ]);
    const overlay = graph.routes.find((route) => route.id === "overlay:_Sheet@lib/features/home/home_page.dart");
    assert.strictEqual(overlay?.label, "_Sheet");
    assert.strictEqual(overlay?.widgetSource?.path, "lib/features/home/home_page.dart");
  });

  test("a widget several screens build, at whatever depth, leaves from each of them", async () => {
    const graph = await scan("composition");
    assert.deepStrictEqual(into(graph, "/x").map((edge) => `${edge.from}:${edge.attribution}`).sort(), ["/a:composition", "/b:composition"]);
  });

  test("a widget of the skeleton every screen is built in is one shared edge without a source", async () => {
    const graph = await scan("composition");
    const help = into(graph, "/help");
    assert.strictEqual(help.length, 1);
    assert.strictEqual(help[0].from, null);
    assert.strictEqual(help[0].attribution, "shared");
    assert.strictEqual(help[0].certainty, "ambiguous");
    assert.ok(help[0].fromCandidates.length > 0 && help[0].fromCandidates.every((id) => /^\/(one|two|three|four|five|six|seven|eight)$/.test(id)), help[0].fromCandidates.join(", "));
  });

  test("a widget nobody builds has no source screen, even in the library of a page", async () => {
    const graph = await scan("orphan_in_library");
    const pairs = (to: string): string[] => into(graph, to).map((edge) => `${edge.from}:${edge.attribution}:${edge.certainty}`).sort();
    assert.deepStrictEqual(pairs("/qr"), ["null:unresolved:ambiguous"], "AccountActionRow is built by nobody");
    assert.deepStrictEqual(pairs("/orders"), ["null:unresolved:ambiguous"], "QuickTransferButton is built only by AccountActionRow");
    assert.deepStrictEqual(pairs("/support"), [
      // _Banner is built in a top-level function: the library of its one page is the best guess.
      "/account:file:extracted",
      // OrdersCubit.onError is called by nobody; its library declares three pages, and nothing says which one runs it.
      "/orders/:id:file:ambiguous",
      "/orders:file:ambiguous",
      // _OldSupportButton is built by nobody.
      "null:unresolved:ambiguous",
    ]);
    const several = into(graph, "/support").find((edge) => edge.from === "/orders");
    assert.ok(several?.reason?.includes("3 screens"), several?.reason);
    const orphan = into(graph, "/qr")[0];
    assert.ok(orphan.reason?.includes("AccountActionRow"), orphan.reason);
    // `_qrRow` is built by what reads like a function call: who builds _QrLabel is not known, so the library still decides.
    assert.deepStrictEqual(pairs("/account"), ["/qr:file:extracted"]);
  });

  test("a page pushed directly owns its navigation whatever order the files are read in", async () => {
    const graph = await scan("pushed_page_order");
    assert.deepStrictEqual(graph.edges.map((edge) => `${edge.from} -> ${edge.to} [${edge.attribution}]`).sort(), [
      "/home -> widget:ADetailsPage [class]",
      "/home -> widget:ZDetailsPage [class]",
      "widget:ADetailsPage -> /x [class]",
      "widget:ZDetailsPage -> /y [class]",
    ]);
  });

  test("a callback handed to a push runs on the page pushed, not on the page that pushed it", async () => {
    const graph = await scan("callback_on_destination");
    assert.deepStrictEqual(graph.edges.map((edge) => `${edge.from} -> ${edge.to} ${edge.navigation} ${edge.certainty}`).sort(), [
      "/onboarding -> /activation push inferred",
      "/onboarding -> /register pop inferred",
      // `.then(...)` runs back on the page that pushed.
      "/register -> /activation go extracted",
      "/register -> /onboarding push extracted",
      "/register -> /onboarding push extracted",
      "/register -> widget:ResultPage push extracted",
      "widget:ResultPage -> /activation go inferred",
    ]);
    const pop = graph.edges.find((edge) => edge.navigation === "pop");
    assert.ok(pop?.reason?.includes("/onboarding") && pop.reason.includes("lib/pages.dart:10"), pop?.reason);
  });
});

