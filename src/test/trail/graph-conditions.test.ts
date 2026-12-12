import * as assert from "assert";
import * as path from "path";
import { scanRouteGraph, type TrailGraph } from "../../features/trail/index.js";

/** Under which condition an edge is taken: redirects and guards. */
suite("Trail graph: redirects and guards", () => {
  const cases = path.resolve(__dirname, "../../../src/test/fixtures/trail_cases");
  const scan = (name: string): Promise<TrailGraph> => scanRouteGraph(path.join(cases, name));

  test("a redirect goes only where it returns, not to the locations it compares against", async () => {
    const graph = await scan("redirects");
    const redirects = graph.edges.filter((edge) => edge.navigation === "redirect")
      .map((edge) => `${edge.from} -> ${edge.to} [${edge.guards.join(" && ")}]`).sort();
    assert.deepStrictEqual(redirects, [
      "/admin -> /home [!(state.uri.path != '/login' && isAdmin)]",
      "null -> /login [!(state.matchedLocation == '/splash') && !loggedIn]",
      "null -> /new [!(state.matchedLocation == '/splash') && loggedIn && state.uri.path == '/old']",
    ]);
    // "From anywhere" is what the router says, not a gap in the scan.
    assert.ok(graph.edges.every((edge) => edge.certainty === "extracted"), graph.edges.map((edge) => `${edge.to}: ${edge.certainty}`).join(", "));
  });

  test("reads the condition of a collection if, a switch expression, an early return and a ?? ternary", async () => {
    const graph = await scan("guards");
    const guards = (to: string): string[] => graph.edges.filter((edge) => edge.to === to).map((edge) => edge.guards.join(" && "));
    assert.deepStrictEqual(guards("/a"), ["isAdmin"]);
    assert.deepStrictEqual(guards("/b"), ["!isGuest"]);
    assert.deepStrictEqual(guards("/c"), ["mode == Mode.full"]);
    assert.deepStrictEqual(guards("/d"), ["!isNew"]);
    assert.deepStrictEqual(guards("/e"), ["isNew"], "the other branch of !isNew is isNew, not !!isNew");
    assert.deepStrictEqual(guards("/f"), ["canReset ?? false"]);
    assert.deepStrictEqual(guards("/g"), ["!(canReset ?? false)"]);
    assert.deepStrictEqual(guards("/h"), ["ready && !locked"], "what follows `if (!ready) return;` runs only when ready");
  });

  test("a method's navigation is triggered by what the method is wired to, and its name is read word by word", async () => {
    const graph = await scan("guards");
    const trigger = (to: string): unknown => graph.edges.find((edge) => edge.to === to)?.trigger;
    assert.deepStrictEqual(trigger("/h"), { kind: "user", hint: "onPressed" }, "_open is called from onPressed");
    assert.deepStrictEqual(trigger("/i"), { kind: "user", hint: "onTap" }, "_openStatement is handed to onTap");
    assert.deepStrictEqual(trigger("/j"), { kind: "unknown", hint: "refreshStatement" }, "Statement is not state");
  });

  test("every branch of a nested ternary is an edge under its conditions; a branch that cannot be read is listed", async () => {
    const graph = await scan("nested_ternary");
    const found = graph.edges.map((edge) => `${edge.to} [${edge.guards.join(" && ")}]`).sort();
    assert.deepStrictEqual(found, [
      "/a [!x && !y]",
      "/a [isNew]",
      "/c [isNew]",
      "/d [!isNew && vip]",
      "/e [!isNew && !vip]",
      "/f [x]",
      "/g [!x && y]",
    ]);
    assert.deepStrictEqual(graph.unresolvedNavigation.map((item) => `${item.callee}(${item.expression})`), ["context.go(next)"]);
    assert.ok(graph.unresolvedNavigation[0].reason?.includes("!isNew"), graph.unresolvedNavigation[0].reason);
    const router = graph.navigationStyles?.find((usage) => usage.style === "router");
    assert.deepStrictEqual(router, { style: "router", seen: 3, resolved: 3, unresolved: 0, notDrawn: 0, partial: 1 });
  });

  test("a switch case keeps its when clause, a fall-through into default keeps its case, and an early return in a case is a guard", async () => {
    const graph = await scan("switch_guards");
    const guards = (to: string): string[] => graph.edges.filter((edge) => edge.to === to).map((edge) => edge.guards.join(" && "));
    assert.deepStrictEqual(guards("/a"), ["kind == Kind.x"]);
    assert.deepStrictEqual(guards("/b"), ["kind == Kind.y && vip"]);
    assert.deepStrictEqual(guards("/c"), ["kind is none of the other cases"]);
    assert.deepStrictEqual(guards("/d"), ["s == Status.ok && s.code > 2"]);
    assert.deepStrictEqual(guards("/e"), ["s == Status.fail && mounted"]);
    assert.deepStrictEqual(guards("/f"), ["!(a || b)"]);
    assert.deepStrictEqual(guards("/h"), ["(status == Status.success || status is none of the other cases)"]);
  });

  test("a widget that navigates only when a field allows it leads nowhere from a call site that turns the field off", async () => {
    const graph = await scan("site_guards");
    const found = graph.edges.map((edge) => `${edge.from} -> ${edge.to}`).sort();
    assert.deepStrictEqual(found, ["/home -> /a", "/home -> /help", "/other -> /c", "/other -> overlay:SortSheet"]);
    assert.deepStrictEqual(graph.unresolvedNavigation.map((item) => item.expression), ["route"], "Inner is handed a variable");
  });
});
