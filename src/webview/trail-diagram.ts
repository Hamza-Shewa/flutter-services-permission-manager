/**
 * The Trail diagram panel: one editor tab that draws a Mermaid flowchart of the route graph (the whole app, a saved
 * trail or found paths) with the Mermaid bundle copied into `out/vendor/mermaid/` at compile time. Nothing is loaded
 * from the network: the page's content security policy allows only the extension's own files.
 */

import * as fs from "fs";
import * as vscode from "vscode";
import { webviewDiagnostics } from "./diagnostics.js";

const MERMAID_BUNDLE = ["out", "vendor", "mermaid", "mermaid.min.js"] as const;

/**
 * Why the diagram cannot be drawn from this extension folder, or undefined when it can. The bundle is copied by
 * `npm run compile`, not by `tsc` alone, so a checkout built only with `npm run watch` or without `npm install`
 * has none; the page would then open empty.
 */
export function missingDiagramBundle(extensionUri: vscode.Uri): string | undefined {
  if (fs.existsSync(vscode.Uri.joinPath(extensionUri, ...MERMAID_BUNDLE).fsPath)) {
    return undefined;
  }
  return `The diagram cannot be drawn: ${MERMAID_BUNDLE.join("/")} is missing from the extension. Run npm install, then npm run compile, and reload the window.`;
}

export interface TrailDiagramContent {
  /** What the diagram draws: "All routes", a trail's title, "Paths to Cart". */
  title: string;
  /** Mermaid flowchart text. */
  text: string;
  drawnEdges: number;
  omittedEdges: number;
}

let panel: vscode.WebviewPanel | undefined;
let content: TrailDiagramContent | undefined;
let pageReady = false;

/** The open diagram panel, if any. */
export function trailDiagramPanel(): vscode.WebviewPanel | undefined {
  return panel;
}

function post(message: unknown): void {
  void panel?.webview.postMessage(message);
}

function showMessage(): unknown {
  return { type: "showDiagram", ...content };
}

/**
 * Answers a message of the diagram page. Every message is also handed to the webview diagnostics, so the
 * extension-host tests see what the page drew or why it could not.
 */
export async function onTrailDiagramMessage(message: unknown, reply: (message: unknown) => void = post): Promise<void> {
  webviewDiagnostics.fire(message);
  const type = message && typeof message === "object" ? (message as { type?: unknown }).type : undefined;
  if (type === "ready") {
    pageReady = true;
    if (content) {
      reply(showMessage());
    }
  } else if (type === "copyMermaid" && content) {
    await vscode.env.clipboard.writeText(content.text);
    reply({ type: "copied" });
  }
}

function attribute(text: string): string {
  return text.replace(/[&<>"']/g, (character) => `&#${character.charCodeAt(0)};`);
}

function pageHtml(webview: vscode.Webview, extensionUri: vscode.Uri): string {
  const asset = (...segments: string[]) => webview.asWebviewUri(vscode.Uri.joinPath(extensionUri, ...segments)).toString();
  const csp = webview.cspSource;
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta http-equiv="Content-Security-Policy"
    content="default-src 'none'; img-src ${csp} data:; style-src ${csp} 'unsafe-inline'; font-src ${csp}; script-src ${csp};" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Trail diagram</title>
  <style>
    :root { color-scheme: light dark; }
    * { box-sizing: border-box; }
    html, body { height: 100%; margin: 0; }
    body { display: flex; flex-direction: column; font-family: var(--vscode-font-family); font-size: var(--vscode-font-size); color: var(--vscode-foreground); background: var(--vscode-editor-background); }
    header { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px 16px; padding: 10px 16px; border-bottom: 1px solid var(--vscode-panel-border, var(--vscode-widget-border, transparent)); }
    .heading { min-width: 0; }
    h1 { margin: 0; font-size: 14px; font-weight: 600; line-height: 1.4; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    #status, .legend { font-size: 12px; line-height: 1.5; color: var(--vscode-descriptionForeground); }
    .tools { display: flex; align-items: center; gap: 6px; }
    button { min-height: 28px; min-width: 28px; padding: 4px 10px; border-radius: 2px; border: 1px solid var(--vscode-button-border, transparent); font: inherit; cursor: pointer; color: var(--vscode-button-secondaryForeground); background: var(--vscode-button-secondaryBackground); }
    button:hover:not(:disabled) { background: var(--vscode-button-secondaryHoverBackground); }
    button.primary { color: var(--vscode-button-foreground); background: var(--vscode-button-background); }
    button.primary:hover:not(:disabled) { background: var(--vscode-button-hoverBackground); }
    button:disabled { opacity: 0.5; cursor: default; }
    button:focus-visible, #viewport:focus-visible { outline: 1px solid var(--vscode-focusBorder); outline-offset: 2px; }
    #zoomLevel { min-width: 44px; text-align: center; font-variant-numeric: tabular-nums; font-size: 12px; }
    .divider { width: 1px; height: 18px; margin: 0 4px; background: var(--vscode-panel-border, var(--vscode-widget-border, currentColor)); opacity: 0.6; }
    #viewport { position: relative; flex: 1; overflow: auto; cursor: grab; }
    #viewport.dragging { cursor: grabbing; user-select: none; }
    #canvas { display: inline-block; padding: 16px; min-width: 100%; }
    #canvas svg { display: block; margin: 0 auto; }
    #message { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; color: var(--vscode-descriptionForeground); }
    #message[hidden], #error[hidden] { display: none; }
    #error { margin: 16px; padding: 12px 14px; border-left: 3px solid var(--vscode-inputValidation-errorBorder, var(--vscode-errorForeground)); background: var(--vscode-inputValidation-errorBackground, transparent); }
    #error p { margin: 0 0 8px; color: var(--vscode-errorForeground); }
    pre { margin: 8px 0 0; padding: 8px; max-height: 40vh; overflow: auto; font-family: var(--vscode-editor-font-family); font-size: 12px; background: var(--vscode-textCodeBlock-background); }
    @media (prefers-reduced-motion: no-preference) { button { transition: background-color 120ms ease-out; } }
  </style>
</head>
<body>
  <header>
    <div class="heading">
      <h1 id="title">Trail diagram</h1>
      <div id="status" role="status" aria-live="polite"></div>
      <div class="legend">Solid arrow: user action · Dashed arrow: state change or redirect · Rounded box: dialog or sheet</div>
    </div>
    <div class="tools" role="toolbar" aria-label="Diagram tools">
      <button id="zoomOut" type="button" aria-label="Zoom out" title="Zoom out (-)" disabled>&#8722;</button>
      <span id="zoomLevel" aria-live="polite">100%</span>
      <button id="zoomIn" type="button" aria-label="Zoom in" title="Zoom in (+)" disabled>+</button>
      <button id="fit" type="button" title="Fit the diagram to the window (0)" disabled>Fit</button>
      <button id="actual" type="button" title="Actual size (1)" disabled>100%</button>
      <span class="divider" aria-hidden="true"></span>
      <button id="copy" type="button" class="primary" title="Copy the Mermaid text of this diagram">Copy Mermaid</button>
    </div>
  </header>
  <section id="error" role="alert" hidden>
    <p id="errorText"></p>
    <details><summary>Mermaid text</summary><pre id="source"></pre></details>
  </section>
  <main id="viewport" tabindex="0" aria-label="Diagram. Drag to pan; Ctrl or Cmd with the mouse wheel zooms.">
    <div id="message">Drawing the diagram…</div>
    <div id="canvas"></div>
  </main>
  <script src="${attribute(asset(...MERMAID_BUNDLE))}"></script>
  <script type="module" src="${attribute(asset("src", "webview", "frontend", "trail-diagram", "diagram.js"))}"></script>
</body>
</html>`;
}

/** Shows `next` in the diagram panel, opening it beside the active editor or reusing the open one. */
export function showTrailDiagram(extensionUri: vscode.Uri, next: TrailDiagramContent): vscode.WebviewPanel {
  content = next;
  const title = `Trail diagram: ${next.title}`;
  if (panel) {
    panel.title = title;
    panel.reveal(undefined, true);
    if (pageReady) {
      post(showMessage());
    }
    return panel;
  }
  pageReady = false;
  const created = vscode.window.createWebviewPanel(
    "flutterConfigManager.trailDiagram",
    title,
    { viewColumn: vscode.ViewColumn.Beside, preserveFocus: false },
    {
      enableScripts: true,
      retainContextWhenHidden: true,
      localResourceRoots: [
        vscode.Uri.joinPath(extensionUri, "src", "webview", "frontend", "trail-diagram"),
        vscode.Uri.joinPath(extensionUri, "out", "vendor", "mermaid"),
      ],
    },
  );
  panel = created;
  created.iconPath = vscode.Uri.joinPath(extensionUri, "images", "flutter-config.png");
  created.webview.onDidReceiveMessage((message) => onTrailDiagramMessage(message));
  created.onDidDispose(() => {
    if (panel === created) {
      panel = undefined;
      pageReady = false;
    }
  });
  created.webview.html = pageHtml(created.webview, extensionUri);
  return created;
}
