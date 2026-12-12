import * as assert from "assert";
import * as fs from "fs";
import * as path from "path";
import * as vm from "vm";

/**
 * The decisions of the Trail diagram page live in `diagram-logic.js`, a frontend module without imports or DOM
 * access, so they are tested here on the very file the page loads (as `trail-tab.test.ts` does for the tab).
 */
interface DiagramLogic {
  nextZoom(current: number, direction: number): number;
  fitZoom(natural: unknown, viewport: unknown): number;
  zoomLabel(zoom: number): string;
  themeKind(classes: unknown): string;
  mermaidConfig(kind: string, colors: unknown): Record<string, unknown>;
  statusText(counts: unknown): string;
  renderErrorText(error: unknown): string;
}

function loadLogic(file: string): DiagramLogic {
  const source = fs.readFileSync(path.resolve(__dirname, "../../../src/webview/frontend", file), "utf8");
  assert.ok(!/^\s*import\s/m.test(source), `${file} must stay free of imports so it can be tested here`);
  const names = [...source.matchAll(/^export function (\w+)/gm)].map((match) => match[1]);
  const sandbox: Record<string, unknown> = {};
  vm.runInNewContext(`${source.replace(/^export /gm, "")}\n;__exports = { ${names.join(", ")} };`, sandbox);
  const exported = sandbox.__exports as Record<string, (...args: unknown[]) => unknown>;
  const plain = (value: unknown): unknown => value === undefined ? undefined : JSON.parse(JSON.stringify(value));
  return Object.fromEntries(Object.entries(exported).map(([name, fn]) => [name, (...args: unknown[]) => plain(fn(...args))])) as unknown as DiagramLogic;
}

suite("Trail diagram logic", () => {
  const logic = loadLogic("trail-diagram/diagram-logic.js");

  test("zooming steps through fixed levels, from a fitted level to its neighbours, and stops at the ends", () => {
    assert.strictEqual(logic.nextZoom(1, 1), 1.25);
    assert.strictEqual(logic.nextZoom(1, -1), 0.8);
    assert.strictEqual(logic.nextZoom(0.43, 1), 0.5, "a fitted 43% goes up to the next level");
    assert.strictEqual(logic.nextZoom(0.43, -1), 0.33, "and down to the one below");
    assert.strictEqual(logic.nextZoom(4, 1), 4);
    assert.strictEqual(logic.nextZoom(0.1, -1), 0.1);
  });

  test("fitting shrinks a large diagram into the view, never enlarges a small one, and survives zero sizes", () => {
    assert.strictEqual(logic.fitZoom({ width: 2000, height: 500 }, { width: 1000, height: 800 }), 0.5);
    assert.strictEqual(logic.fitZoom({ width: 400, height: 2400 }, { width: 1000, height: 600 }), 0.25);
    assert.strictEqual(logic.fitZoom({ width: 200, height: 100 }, { width: 1000, height: 800 }), 1);
    assert.strictEqual(logic.fitZoom({ width: 100000, height: 100000 }, { width: 100, height: 100 }), 0.1);
    assert.strictEqual(logic.fitZoom({ width: 0, height: 0 }, { width: 1000, height: 800 }), 1);
    assert.strictEqual(logic.fitZoom({ width: 500, height: 500 }, { width: 0, height: 0 }), 1);
  });

  test("the zoom level reads as a whole percentage", () => {
    assert.strictEqual(logic.zoomLabel(1), "100%");
    assert.strictEqual(logic.zoomLabel(0.425), "43%");
  });

  test("the VS Code theme kind comes from the body classes, high contrast first", () => {
    assert.strictEqual(logic.themeKind(["vscode-light"]), "light");
    assert.strictEqual(logic.themeKind(["vscode-dark"]), "dark");
    assert.strictEqual(logic.themeKind(["vscode-high-contrast"]), "high-contrast");
    assert.strictEqual(logic.themeKind(["vscode-high-contrast", "vscode-high-contrast-light"]), "high-contrast-light");
    assert.strictEqual(logic.themeKind([]), "light");
  });

  test("Mermaid runs strict, never starts on load, and takes the editor's colours when they are plain hex", () => {
    const colors = { background: "#1e1e1e", nodeBackground: "#252526", nodeBorder: "#007fd4", text: "#cccccc", line: "#858585" };
    const config = logic.mermaidConfig("dark", colors);
    assert.strictEqual(config.securityLevel, "strict", "labels come from the scanned project: no HTML, no click handlers");
    assert.strictEqual(config.startOnLoad, false);
    assert.strictEqual(config.theme, "base");
    const variables = config.themeVariables as Record<string, string>;
    assert.strictEqual(variables.primaryColor, "#252526");
    assert.strictEqual(variables.primaryBorderColor, "#007fd4");
    assert.strictEqual(variables.primaryTextColor, "#cccccc");
    assert.strictEqual(variables.lineColor, "#858585");
    assert.strictEqual((config.flowchart as Record<string, unknown>).useMaxWidth, false, "the page sizes the drawing itself");
    assert.ok((config.maxEdges as number) >= 1000, "a whole-app diagram (up to 300 edges and its nodes) is not refused");
  });

  test("a colour Mermaid may not parse falls back to the built-in theme of the same brightness", () => {
    const withAlpha = { background: "#1e1e1e80", nodeBackground: "#252526", nodeBorder: "#007fd4", text: "#cccccc", line: "#858585" };
    assert.strictEqual(logic.mermaidConfig("dark", withAlpha).theme, "dark");
    assert.strictEqual(logic.mermaidConfig("dark", withAlpha).themeVariables, undefined);
    assert.strictEqual(logic.mermaidConfig("light", {}).theme, "default");
    assert.strictEqual(logic.mermaidConfig("high-contrast-light", { background: "" }).theme, "default");
    assert.strictEqual(logic.mermaidConfig("high-contrast", undefined).theme, "dark");
  });

  test("the status counts screens and navigations, and says how many navigations are not drawn", () => {
    assert.strictEqual(logic.statusText({ nodes: 5, drawnEdges: 4, omittedEdges: 0 }), "5 screens · 4 navigations");
    assert.strictEqual(logic.statusText({ nodes: 1, drawnEdges: 1, omittedEdges: 0 }), "1 screen · 1 navigation");
    assert.strictEqual(
      logic.statusText({ nodes: 180, drawnEdges: 300, omittedEdges: 120 }),
      "180 screens · 300 navigations · 120 more not drawn",
    );
  });

  test("a Mermaid error is shown by its first line, whatever was thrown", () => {
    assert.strictEqual(
      logic.renderErrorText(new Error("Parse error on line 3:\n...a -->\n------^")),
      "Mermaid could not draw this diagram: Parse error on line 3:",
    );
    assert.strictEqual(logic.renderErrorText("boom"), "Mermaid could not draw this diagram: boom");
    assert.strictEqual(logic.renderErrorText(undefined), "Mermaid could not draw this diagram.");
  });
});
