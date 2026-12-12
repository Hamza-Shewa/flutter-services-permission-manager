import * as assert from "assert";
import * as path from "path";
import { scanRouteGraph, type TrailEdge, type TrailGraph } from "../../features/trail/index.js";

/** Dialogs and sheets: what is shown is the destination, and what its callbacks do happens after it opened. */
suite("Trail graph: dialogs and sheets", () => {
  const root = path.resolve(__dirname, "../../../src/test/fixtures/trail_cases/overlays");
  let graph: TrailGraph;
  suiteSetup(async () => {
    graph = await scanRouteGraph(root);
  });
  const between = (from: string | null, to: string): TrailEdge[] => graph.edges.filter((edge) => edge.from === from && edge.to === to);
  const listing = (): string => graph.edges.map((edge) => `${edge.from} -> ${edge.to} (${edge.callee})`).join(", ");

  test("a sheet goes to the widget it shows; the route name it is shown under is a label", () => {
    const [verify] = between("AppRoute.home", "AppRoute.verifyEmail");
    assert.ok(verify, listing());
    assert.strictEqual(verify.navigation, "overlay");
    const [pin] = between("AppRoute.home", "overlay:PinSheet");
    assert.ok(pin, listing());
    const pinRoute = graph.routes.find((route) => route.id === "overlay:PinSheet");
    assert.strictEqual(pinRoute?.kind, "overlay");
    assert.deepStrictEqual(pinRoute?.shownAs, ["AppRoute.otp"]);
    assert.deepStrictEqual(graph.routes.find((route) => route.id === "AppRoute.verifyEmail")?.shownAs, ["AppRoute.otp"]);
    assert.ok(!graph.routes.some((route) => route.id === "AppRoute.otp"), "a name three different widgets are shown under is not one screen");
    assert.ok(!graph.edges.some((edge) => edge.to === "AppRoute.otp"), listing());
  });

  test("navigation in a dialog's callback leaves from the screen through the dialog, not from opening the dialog", () => {
    const confirm = between("AppRoute.home", "overlay:ConfirmDialog");
    assert.strictEqual(confirm.length, 2, listing());
    assert.ok(confirm.every((edge) => edge.callee === "context.showConfirmDialog" && edge.navigation === "overlay"));
    const toOtp = between("AppRoute.home", "overlay:OtpPage");
    assert.deepStrictEqual(toOtp.map((edge) => `${edge.callee} via ${edge.via}`).sort(), ["context.showSheet via overlay:ConfirmDialog", "showOtpSheet via undefined"]);
    // A dialog built in place from SDK widgets shows no widget of the project: the sheet its button opens is not its content.
    assert.ok(!graph.edges.some((edge) => edge.callee === "showDialog"), listing());
    assert.deepStrictEqual(between("AppRoute.home", "overlay:PinSheet").map((edge) => edge.callee), ["context.showSheet", "context.showSheet"]);
    const [leave] = between("AppRoute.home", "AppRoute.transfer").filter((edge) => edge.via === "overlay:ConfirmDialog");
    assert.ok(leave, listing());
    assert.deepStrictEqual(leave.trigger, { kind: "user", hint: "onConfirm" });
  });

  test("a helper that shows a fixed sheet, or no widget of the project, is an overlay per call", () => {
    const [otp] = between("AppRoute.home", "overlay:OtpPage").filter((edge) => edge.callee === "showOtpSheet");
    assert.ok(otp, listing());
    assert.strictEqual(otp.certainty, "inferred");
    assert.ok(otp.reason?.includes("showOtpSheet"), otp.reason);
    assert.strictEqual(between("AppRoute.home", "AppRoute.done").filter((edge) => edge.via === "overlay:OtpPage").length, 1, listing());
    const [picker] = between("AppRoute.home", "overlay:showPicker");
    assert.ok(picker, listing());
    assert.strictEqual(graph.routes.find((route) => route.id === "overlay:showPicker")?.kind, "overlay");
    assert.strictEqual(between("AppRoute.home", "AppRoute.transfer").filter((edge) => edge.via === "overlay:showPicker").length, 1, listing());
    // The helpers' own bodies are definitions, not navigation of an unknown screen.
    assert.strictEqual(graph.edges.filter((edge) => edge.from === null).length, 0, listing());
  });

  test("code written in the shown widget leaves from the overlay; a message-only dialog is not drawn", () => {
    const [skip] = between("overlay:OtpPage", "AppRoute.done");
    assert.ok(skip, listing());
    assert.strictEqual(skip.attribution, "class");
    assert.ok(!graph.edges.some((edge) => edge.callee.endsWith("showErrorDialog") || edge.to === "overlay:ErrorDialog"), listing());
  });

  test("a sheet that shows a local variable leads to what the variable is initialised with, under its conditions", async () => {
    const local = await scanRouteGraph(path.resolve(__dirname, "../../../src/test/fixtures/trail_cases/overlay_content"));
    assert.deepStrictEqual(local.edges.map((edge) => `${edge.from} -> ${edge.to} [${edge.guards.join(" && ")}]`).sort(), [
      "/home -> overlay:FilterSheet [isWide]",
      "/home -> overlay:InfoSheet []",
      "/home -> overlay:SortSheet [!isWide]",
    ]);
    assert.deepStrictEqual(local.navigationStyles?.find((usage) => usage.style === "overlay"),
      { style: "overlay", seen: 2, resolved: 2, unresolved: 0, notDrawn: 0 });
  });
});
