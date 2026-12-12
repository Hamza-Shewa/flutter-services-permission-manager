import * as assert from "assert";
import * as path from "path";
import * as vscode from "vscode";
import type { FlutterConfigManagerApi } from "../../webview/diagnostics.js";

type DiagramModule = typeof import("../../webview/trail-diagram.js");

/**
 * Opens the Trail diagram panel in the extension host and lets the real page draw with the packaged Mermaid. The
 * page reports what it drew (`trailDiagramRendered` with the nodes and edges it finds in the SVG) or why it could
 * not (`trailDiagramError`), and any uncaught script error as `webviewError`.
 *
 * The panel module is loaded from the activated extension's own folder, so its reports reach the diagnostics of the
 * extension VS Code runs: the repository, or an unpacked .vsix given as `extensionDevelopmentPath`.
 */

const EXTENSION_ID = "hamza-shewa.flutter-config-manager";

type Received = { type: string } & Record<string, unknown>;

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitFor<T>(find: () => T | undefined, timeoutMs: number, what: string): Promise<T> {
  const start = Date.now();
  for (;;) {
    const found = find();
    if (found !== undefined) {
      return found;
    }
    if (Date.now() - start > timeoutMs) {
      throw new Error(`Timed out after ${timeoutMs}ms waiting for ${what}`);
    }
    await delay(100);
  }
}

const CHECKOUT = {
  title: "Checkout",
  text: [
    "flowchart TD",
    "  n_home[\"Home\"]",
    "  n_cart[\"Cart\"]",
    "  n_pay([\"Pay sheet\"])",
    "  n_home -->|\"tap Cart\"| n_cart",
    "  n_cart -.-> n_pay",
  ].join("\n"),
  drawnEdges: 2,
  omittedEdges: 0,
};

suite("Trail diagram panel", () => {
  let api: FlutterConfigManagerApi;
  let extensionUri: vscode.Uri;
  let showTrailDiagram: DiagramModule["showTrailDiagram"];
  let trailDiagramPanel: DiagramModule["trailDiagramPanel"];
  let onTrailDiagramMessage: DiagramModule["onTrailDiagramMessage"];
  const received: Received[] = [];
  let subscription: vscode.Disposable | undefined;

  suiteSetup(async () => {
    const extension = vscode.extensions.getExtension<FlutterConfigManagerApi>(EXTENSION_ID);
    assert.ok(extension, `extension ${EXTENSION_ID} is not installed in the test host`);
    api = await extension.activate();
    extensionUri = extension.extensionUri;
    // The copy the extension loaded. On Windows the drive letter of `extensionPath` can differ in case from the path
    // the extension was loaded from (`e:\` and `E:\`), and `require` would then load a second copy whose reports go
    // to a second diagnostics emitter that the extension API never hears.
    const modulePath = path.join(extension.extensionPath, "out", "webview", "trail-diagram.js");
    const loaded = Object.keys(require.cache).find((key) => process.platform === "win32" ? key.toLowerCase() === modulePath.toLowerCase() : key === modulePath);
    const diagram = require(loaded ?? modulePath) as DiagramModule;
    ({ showTrailDiagram, trailDiagramPanel, onTrailDiagramMessage } = diagram);
    subscription = api.onDidReceiveWebviewMessage((message) => {
      if (message && typeof (message as Received).type === "string") {
        received.push(message as Received);
      }
    });
  });

  suiteTeardown(() => {
    subscription?.dispose();
    trailDiagramPanel?.()?.dispose();
  });

  const errors = () => received.filter((message) => message.type === "webviewError");
  const after = (index: number, type: string) => () => received.slice(index).find((message) => message.type === type);

  test("draws the diagram in its own panel, with every screen and navigation, without script errors", async function () {
    this.timeout(90000);
    const start = received.length;
    showTrailDiagram(extensionUri, CHECKOUT);
    const rendered = await waitFor(after(start, "trailDiagramRendered"), 60000, "the diagram page to draw");
    assert.deepStrictEqual(errors(), [], `script errors: ${JSON.stringify(errors(), null, 2)}`);
    assert.strictEqual(rendered.nodes, 3, "three screens drawn");
    assert.strictEqual(rendered.edges, 2, "two navigations drawn");
    assert.strictEqual(trailDiagramPanel()?.title, "Trail diagram: Checkout");
  });

  test("a second diagram reuses the open panel", async function () {
    this.timeout(60000);
    const first = trailDiagramPanel();
    assert.ok(first, "the panel of the first test is open");
    const start = received.length;
    showTrailDiagram(extensionUri, { title: "Login", text: "flowchart TD\n  n_a[\"Login\"]\n  n_b[\"Home\"]\n  n_a --> n_b", drawnEdges: 1, omittedEdges: 0 });
    const rendered = await waitFor(after(start, "trailDiagramRendered"), 30000, "the second diagram to draw");
    assert.strictEqual(rendered.nodes, 2);
    assert.strictEqual(rendered.edges, 1);
    assert.strictEqual(trailDiagramPanel(), first, "no second panel was opened");
    assert.strictEqual(first.title, "Trail diagram: Login");
  });

  test("text Mermaid cannot read is reported on the page, not thrown", async function () {
    this.timeout(60000);
    const start = received.length;
    showTrailDiagram(extensionUri, { title: "Broken", text: "flowchart TD\n  n_a[\"open\" -->", drawnEdges: 0, omittedEdges: 0 });
    const failed = await waitFor(after(start, "trailDiagramError"), 30000, "the page to report the error");
    assert.ok(/Mermaid could not draw this diagram/.test(String(failed.message)), String(failed.message));
    assert.deepStrictEqual(errors(), [], `script errors: ${JSON.stringify(errors(), null, 2)}`);
  });

  test("Copy Mermaid on the page puts the diagram's text on the clipboard and says so", async () => {
    showTrailDiagram(extensionUri, CHECKOUT);
    await vscode.env.clipboard.writeText("before");
    const posted: unknown[] = [];
    await onTrailDiagramMessage({ type: "copyMermaid" }, (message) => { posted.push(message); });
    assert.strictEqual(await vscode.env.clipboard.readText(), CHECKOUT.text);
    assert.deepStrictEqual(posted, [{ type: "copied" }]);
  });
});
