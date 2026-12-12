import * as assert from "assert";
import * as vscode from "vscode";
import * as path from "path";
import { handleCopyTrailMermaid, handleViewTrailMermaid } from "../../webview/handlers/trail.js";
import { trailDiagramPanel } from "../../webview/trail-diagram.js";
import type { WebviewRef } from "../../webview/handlers/index.js";

interface Posted {
  type: string;
  message?: string;
}

suite("Trail handlers", () => {
  const collect = (): { ref: WebviewRef; messages: Posted[] } => {
    const messages: Posted[] = [];
    const ref = { webview: { postMessage: (message: Posted) => { messages.push(message); return Promise.resolve(true); } } };
    return { ref: ref as unknown as WebviewRef, messages };
  };

  test("Copy Mermaid for a trail without routes says so and copies nothing, instead of the whole app", async () => {
    const sentinel = `sentinel ${Date.now()}`;
    await vscode.env.clipboard.writeText(sentinel);
    const { ref, messages } = collect();
    await handleCopyTrailMermaid(ref, []);
    assert.deepStrictEqual(messages.map((message) => message.type), ["trailError"]);
    assert.ok(/no step with a route/i.test(messages[0].message ?? ""), messages[0].message);
    assert.strictEqual(await vscode.env.clipboard.readText(), sentinel, "the clipboard is untouched");
  });

  test("View diagram for a trail without routes says so and opens nothing, instead of drawing the whole app", async () => {
    trailDiagramPanel()?.dispose();
    const { ref, messages } = collect();
    const extensionUri = vscode.Uri.file(path.resolve(__dirname, "../../.."));
    await handleViewTrailMermaid(ref, extensionUri, [], "Empty trail");
    assert.deepStrictEqual(messages.map((message) => message.type), ["trailError"]);
    assert.ok(/no step with a route/i.test(messages[0].message ?? ""), messages[0].message);
    assert.ok(/Nothing was drawn/.test(messages[0].message ?? ""), messages[0].message);
    assert.strictEqual(trailDiagramPanel(), undefined, "no diagram panel was opened");
  });
});
