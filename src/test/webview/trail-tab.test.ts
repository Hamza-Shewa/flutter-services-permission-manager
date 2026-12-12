import * as assert from "assert";
import * as fs from "fs";
import * as path from "path";
import * as vm from "vm";

/**
 * The decisions of the Trail tab live in `trail-logic.js`, a frontend module without imports or DOM access, so they
 * are tested here on the very file the webview loads. Its `export` keywords are dropped and the functions are read
 * back from a sandbox.
 */
interface TrailLogic {
  candidateField(result: unknown): "from" | "to";
  relaxedText(relaxed: unknown): string;
  agentStatus(previous: unknown, message: unknown): { checked: boolean; clientReady: boolean; outdated: boolean; ready: boolean };
  mermaidCopiedText(message: unknown): { text: string; title: string };
  revealFailureText(pending: unknown, message: unknown, now: number, trailActive: boolean): string | undefined;
  diagramTitle(subject: unknown): string;
}

function loadLogic(): TrailLogic {
  const file = path.resolve(__dirname, "../../../src/webview/frontend/features/trail/trail-logic.js");
  const source = fs.readFileSync(file, "utf8");
  assert.ok(!/^\s*import\s/m.test(source), "trail-logic.js must stay free of imports so it can be tested here");
  const names = [...source.matchAll(/^export function (\w+)/gm)].map((match) => match[1]);
  const sandbox: Record<string, unknown> = {};
  vm.runInNewContext(`${source.replace(/^export /gm, "")}\n;__exports = { ${names.join(", ")} };`, sandbox);
  const exported = sandbox.__exports as Record<string, (...args: unknown[]) => unknown>;
  // Values made in the sandbox have its prototypes; a JSON copy makes them comparable with deepStrictEqual.
  const plain = (value: unknown): unknown => value === undefined ? undefined : JSON.parse(JSON.stringify(value));
  return Object.fromEntries(Object.entries(exported).map(([name, fn]) => [name, (...args: unknown[]) => plain(fn(...args))])) as unknown as TrailLogic;
}

suite("Trail tab logic", () => {
  const logic = loadLogic();

  test("a diagram is titled by what it draws: the whole app, a trail, or the paths between two screens", () => {
    assert.strictEqual(logic.diagramTitle({ kind: "app" }), "All routes");
    assert.strictEqual(logic.diagramTitle({ kind: "trail", title: "Checkout", id: "checkout" }), "Checkout");
    assert.strictEqual(logic.diagramTitle({ kind: "trail", title: "  ", id: "checkout" }), "checkout");
    assert.strictEqual(logic.diagramTitle({ kind: "paths", from: "Home", to: "Cart" }), "Paths from Home to Cart");
    assert.strictEqual(logic.diagramTitle({ kind: "paths", to: "Cart" }), "Paths to Cart");
    const long = logic.diagramTitle({ kind: "trail", title: "x".repeat(200) });
    assert.strictEqual(long.length, 60, "a long title is cut to fit a tab");
    assert.ok(long.endsWith("…"));
  });

  test("a candidate of an ambiguous start fills the start, one of an ambiguous target fills the target", () => {
    assert.strictEqual(logic.candidateField({ errorKind: "ambiguous", errorArgument: "from" }), "from");
    assert.strictEqual(logic.candidateField({ errorKind: "ambiguous", errorArgument: "to" }), "to");
    assert.strictEqual(logic.candidateField({ errorKind: "ambiguous" }), "to");
  });

  test("the sentence on a path beyond the search names what it needs, and only that", () => {
    const depth = logic.relaxedText({ hops: 16, needs: ["maxDepth"] });
    assert.ok(/16 steps/.test(depth) && /longer/.test(depth), depth);
    assert.ok(!/sheet|dialog|less sure|guess/i.test(depth), depth);
    const overlays = logic.relaxedText({ hops: 1, needs: ["includeOverlays"] });
    assert.ok(/1 step\b/.test(overlays) && /sheets or dialogs/.test(overlays) && !/longer/.test(overlays), overlays);
    const weak = logic.relaxedText({ hops: 3, needs: ["maxDepth", "includeWeakAttribution"] });
    assert.ok(/longer/.test(weak) && /folder/.test(weak) && !/dialog/.test(weak), weak);
    assert.strictEqual(logic.relaxedText(undefined), "");
  });

  test("an error answer of the MCP status check does not lock a tab a connected client unlocked", () => {
    const start = { checked: false, clientReady: false, outdated: false, ready: false };
    const connected = logic.agentStatus(start, { clients: [{ id: "claude", state: "installed" }], builtInAgent: { available: false } });
    assert.deepStrictEqual(connected, { checked: true, clientReady: true, outdated: false, ready: true });
    const afterError = logic.agentStatus(connected, { clients: [], manualConfig: "", error: "clipboard failed", builtInAgent: { available: false } });
    assert.strictEqual(afterError.ready, true, "what was known stays");
    const disconnected = logic.agentStatus(afterError, { clients: [{ id: "claude", state: "missing" }], builtInAgent: { available: false } });
    assert.strictEqual(disconnected.ready, false, "a real answer still locks it");
    const builtIn = logic.agentStatus(start, { clients: [], error: "check failed", builtInAgent: { available: true } });
    assert.strictEqual(builtIn.ready, true);
    const outdated = logic.agentStatus(start, { clients: [{ id: "codex", state: "outdated" }] });
    assert.deepStrictEqual([outdated.ready, outdated.outdated], [false, true]);
  });

  test("copying a Mermaid diagram that leaves edges out says how many", () => {
    assert.strictEqual(logic.mermaidCopiedText({ what: "mermaid" }).text, "Copied");
    const cut = logic.mermaidCopiedText({ what: "mermaid", drawnEdges: 300, omittedEdges: 136 });
    assert.ok(/136/.test(cut.text) && /300/.test(cut.title) && /136/.test(cut.title), JSON.stringify(cut));
  });

  test("an editor that could not open a file from the Trail tab is reported in the Trail tab", () => {
    const pending = { path: "lib/gone.dart", at: 1000 };
    const message = { type: "interactivesError", message: "File not found" };
    const text = logic.revealFailureText(pending, message, 1500, true);
    assert.ok(text?.includes("lib/gone.dart") && text.includes("File not found"), text);
    assert.strictEqual(logic.revealFailureText(pending, message, 1500, false), undefined, "not while another tab is shown");
    assert.strictEqual(logic.revealFailureText(pending, message, 60000, true), undefined, "not long after the click");
    assert.strictEqual(logic.revealFailureText(undefined, message, 1500, true), undefined, "not without a click");
  });
});
