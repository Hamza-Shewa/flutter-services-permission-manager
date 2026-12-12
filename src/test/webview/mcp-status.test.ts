import * as assert from "assert";
import * as path from "path";
import { handleCheckMcpClients, handleInstallMcpClient } from "../../webview/handlers/mcp.js";
import type { WebviewRef } from "../../webview/handlers/index.js";
import type { McpClientId } from "../../features/semantics/codex-mcp-installer.js";

interface StatusMessage {
  type: string;
  loading?: boolean;
  error?: string;
  builtInAgent?: { available: boolean; label: string };
}

suite("MCP client status sent to the webview", () => {
  const extensionRoot = path.resolve(__dirname, "../../..");
  const collect = (): { ref: WebviewRef; messages: StatusMessage[] } => {
    const messages: StatusMessage[] = [];
    const ref = { webview: { postMessage: (message: StatusMessage) => { messages.push(message); return Promise.resolve(true); } } };
    return { ref: ref as unknown as WebviewRef, messages };
  };

  test("the status check does not fail on a VS Code without the language-model API", async () => {
    const { ref, messages } = collect();
    await handleCheckMcpClients(ref, extensionRoot);
    const last = messages[messages.length - 1];
    assert.strictEqual(last.type, "mcpClientsStatus");
    assert.strictEqual(last.error, undefined, last.error);
    assert.ok(last.builtInAgent, "the answer says whether the built-in agent is there");
    // The tests run on VS Code 1.80 (.vscode-test.mjs), which has no language-model API: the agent cannot be there.
    assert.strictEqual(last.builtInAgent.available, false);
    assert.strictEqual(last.builtInAgent.label, "GitHub Copilot (agent mode)");
    assert.ok(Array.isArray((last as { clients?: unknown }).clients), "a real answer lists the clients");
  });

  test("an error answer still says whether the built-in agent is available", async () => {
    // The Trail tab unlocks on a connected client or the built-in agent; an answer without the field locks it.
    const { ref, messages } = collect();
    await handleInstallMcpClient(ref, extensionRoot, "gemini" as McpClientId);
    assert.strictEqual(messages.length, 1);
    assert.strictEqual(messages[0].error, "Unsupported MCP client.");
    assert.ok(messages[0].builtInAgent, "the error answer carries builtInAgent");
    assert.strictEqual(messages[0].builtInAgent.available, false);
  });
});
