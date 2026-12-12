import * as assert from "assert";
import * as vscode from "vscode";
import { handleCopyTrailMermaid } from "../../webview/handlers/trail.js";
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
});
