import * as assert from "assert";
import * as path from "path";
import { scanRouteGraph, type TrailEdge, type TrailGraph } from "../../features/trail/index.js";

/** Bottom navigation: the shell page, its tabs, and `goBranch`. */
suite("Trail graph: shell routes and tabs", () => {
  const root = path.resolve(__dirname, "../../../src/test/fixtures/trail_cases/shell_tabs");
  let graph: TrailGraph;
  suiteSetup(async () => {
    graph = await scanRouteGraph(root);
  });
  const between = (from: string | null, to: string): TrailEdge[] => graph.edges.filter((edge) => edge.from === from && edge.to === to);
  const listing = (): string => graph.edges.map((edge) => `${edge.from} -> ${edge.to} (${edge.navigation}, ${edge.certainty})`).join(", ");

  test("the page a shell route builds is a route, and what is written in it leaves from it", () => {
    const shell = graph.routes.find((route) => route.id === "shell:MenuPage");
    assert.ok(shell, graph.routes.map((route) => route.id).join(", "));
    assert.strictEqual(shell.widget, "MenuPage");
    assert.strictEqual(shell.widgetSource?.path, "lib/menu_page.dart");
    assert.deepStrictEqual(shell.tabs, ["/accounts", "/payments", "/finance"]);
    assert.strictEqual(graph.routes.find((route) => route.id === "/payments")?.shell, "shell:MenuPage");
    assert.strictEqual(graph.routes.find((route) => route.id === "/help")?.shell, undefined);
    const [help] = between("shell:MenuPage", "/help");
    assert.ok(help, listing());
    assert.strictEqual(help.attribution, "class");
  });

  test("a tab whose handler does something else first is not an unconditional tab edge", () => {
    const sure = (from: string, to: string): string | undefined => between(from, to).find((edge) => edge.navigation === "tab")?.certainty;
    assert.strictEqual(sure("/accounts", "/payments"), "extracted", listing());
    assert.strictEqual(sure("/payments", "/accounts"), "extracted");
    assert.strictEqual(sure("/finance", "/accounts"), "extracted");
    const [toFinance] = between("/accounts", "/finance").filter((edge) => edge.navigation === "tab");
    assert.ok(toFinance, listing());
    assert.strictEqual(toFinance.certainty, "ambiguous");
    assert.ok(toFinance.reason?.includes("lib/menu_page.dart:27") && toFinance.reason.includes("index == 2"), toFinance.reason);
    assert.strictEqual(sure("/payments", "/finance"), "ambiguous");
  });

  test("goBranch with a literal index is a tab edge to that branch, from where it is written", () => {
    const [unlock] = between("/unlock", "/finance");
    assert.ok(unlock, listing());
    assert.strictEqual(unlock.navigation, "tab");
    assert.strictEqual(unlock.callee, "shell.goBranch");
    assert.deepStrictEqual(unlock.guards, ["unlocked"]);
    assert.strictEqual(unlock.certainty, "extracted");
    assert.strictEqual(graph.unresolvedNavigation.length, 0);
  });

  test("what a StatefulShellRoute builder builds is the shell page, also when its class is called …Shell", async () => {
    const named = await scanRouteGraph(path.resolve(__dirname, "../../../src/test/fixtures/trail_cases/shell_named_shell"));
    const main = named.routes.find((route) => route.id === "shell:MainShell");
    assert.deepStrictEqual(main?.tabs, ["Tab.feed", "Tab.search", "Tab.profile"]);
    assert.deepStrictEqual(named.routes.find((route) => route.id === "shell:AdminShell")?.tabs, ["Tab.inbox", "Tab.prefs"]);
    assert.ok(named.edges.some((edge) => edge.from === "shell:MainShell" && edge.to === "/start"));
    assert.ok(named.edges.some((edge) => edge.from === "/feed/post" && edge.to === "Tab.search" && edge.certainty === "extracted"));
    assert.strictEqual(named.edges.filter((edge) => edge.from === null).length, 0);
    assert.strictEqual(named.unresolvedNavigation.length, 0);
  });
});
