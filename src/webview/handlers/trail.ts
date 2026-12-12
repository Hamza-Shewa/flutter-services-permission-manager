import * as vscode from "vscode";
import { deleteWorkspaceTrail, getTrailScannerOptions } from "../../features/trail/trail.service.js";
import { annotateTrails, buildTrailPrompt, expandRoutePaths, findRoutePaths, mermaidDiagram, scanRouteGraph, summarizeGraph } from "../../features/trail/index.js";
import { RouteGraphCache } from "../../features/trail/route-paths.js";
import { describeInvalidEntries, inspectTrails } from "../../features/trail/trail-store.js";
import type { TrailGraph } from "../../features/trail/index.js";
import { toErrorMessage } from "../../core/shared/index.js";
import type { WebviewRef } from "./index.js";
import { missingDiagramBundle, showTrailDiagram } from "../trail-diagram.js";

/**
 * The last scan per workspace, so path searches and trail checks answer without re-reading every Dart file.
 * Whether it can still be used is decided by `RouteGraphCache` (pure, tested without VS Code): it is served only
 * while no Dart file under lib/ and no pubspec.yaml changed since it was scanned.
 */
const graphs = new RouteGraphCache((root, options) => scanRouteGraph(root, options));

function workspaceRoot(): string {
  const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
  if (!root) {
    throw new Error("No workspace folder is open.");
  }
  return root;
}

/**
 * The graph of the workspace as it is now. A graph that had to be scanned again is also sent to the tab, so the
 * route list it shows matches the answer; `announce` sends it in any case.
 */
async function currentGraph(ref: WebviewRef, refresh = false, announce = false): Promise<TrailGraph> {
  const { graph, cached } = await graphs.get(workspaceRoot(), getTrailScannerOptions(), { refresh });
  if (!cached || announce) {
    ref.webview.postMessage({ type: "trailGraph", graph: summarizeGraph(graph) });
  }
  return graph;
}

/** The graph of the last scan, without scanning: enough to flag trails whose routes are gone. */
function lastGraph(): TrailGraph | undefined {
  return graphs.peek(workspaceRoot(), getTrailScannerOptions());
}

/** Sends the saved trails; entries of the file that are not trails are named instead of failing the whole list. */
function postTrails(ref: WebviewRef, graph: TrailGraph | undefined): void {
  const root = workspaceRoot();
  const report = inspectTrails(root);
  ref.webview.postMessage({ type: "trailsLoaded", trails: annotateTrails(root, report.trails, graph) });
  if (report.invalid.length) {
    ref.webview.postMessage({ type: "trailError", message: `${describeInvalidEntries(report.invalid)} They are not shown, and no trail can be saved or deleted until they are fixed by hand.` });
  }
}

export async function handleScanTrail(ref: WebviewRef): Promise<void> {
  try {
    ref.webview.postMessage({ type: "trailLoading", loading: true });
    postTrails(ref, await currentGraph(ref, true));
  } catch (error) {
    ref.webview.postMessage({ type: "trailError", message: toErrorMessage(error) });
  } finally {
    ref.webview.postMessage({ type: "trailLoading", loading: false });
  }
}

/** Re-reads only the saved trails (an agent may have written one since the last scan). */
export async function handleLoadTrails(ref: WebviewRef): Promise<void> {
  try {
    postTrails(ref, lastGraph());
  } catch (error) {
    ref.webview.postMessage({ type: "trailError", message: toErrorMessage(error) });
  }
}

export async function handleFindTrailPaths(ref: WebviewRef, from: string | undefined, to: string): Promise<void> {
  try {
    const graph = await currentGraph(ref);
    const result = findRoutePaths(graph, { from: from?.trim() || undefined, to });
    ref.webview.postMessage({ type: "trailPaths", result: expandRoutePaths(graph, result) });
  } catch (error) {
    ref.webview.postMessage({ type: "trailError", message: toErrorMessage(error) });
  }
}

export async function handleCopyTrailPrompt(ref: WebviewRef, goal: string | undefined): Promise<void> {
  try {
    const graph = await currentGraph(ref, false, true);
    await vscode.env.clipboard.writeText(buildTrailPrompt(graph, goal));
    ref.webview.postMessage({ type: "trailCopied", what: "prompt" });
  } catch (error) {
    ref.webview.postMessage({ type: "trailError", message: toErrorMessage(error) });
  }
}

const NOTHING_TO_DRAW = "This trail has no step with a route, so there is nothing to draw.";

/** The Mermaid diagram of the whole app when `routes` is absent, of the given routes otherwise. */
async function diagramOf(ref: WebviewRef, routes: string[] | undefined) {
  const graph = await currentGraph(ref);
  return mermaidDiagram(graph, { routes: Array.isArray(routes) ? routes : undefined });
}

/**
 * Copies a Mermaid diagram: of the whole app when `routes` is absent, of the given routes otherwise. An empty list
 * (a trail none of whose steps names a route) is said to be empty, never taken for the whole app. The answer carries
 * how many edges the diagram leaves out, so the tab can say so.
 */
export async function handleCopyTrailMermaid(ref: WebviewRef, routes: string[] | undefined): Promise<void> {
  try {
    if (Array.isArray(routes) && routes.length === 0) {
      ref.webview.postMessage({ type: "trailError", message: `${NOTHING_TO_DRAW} Nothing was copied.` });
      return;
    }
    const diagram = await diagramOf(ref, routes);
    await vscode.env.clipboard.writeText(diagram.text);
    ref.webview.postMessage({ type: "trailCopied", what: "mermaid", drawnEdges: diagram.drawnEdges, omittedEdges: diagram.omittedEdges });
  } catch (error) {
    ref.webview.postMessage({ type: "trailError", message: toErrorMessage(error) });
  }
}

/**
 * Draws the same diagram Copy Mermaid would copy in the Trail diagram panel. `title` names what is drawn (the tab
 * decides it). A trail without routes is said to be empty here too, never drawn as the whole app.
 */
export async function handleViewTrailMermaid(ref: WebviewRef, extensionUri: vscode.Uri, routes: string[] | undefined, title: string | undefined): Promise<void> {
  try {
    if (Array.isArray(routes) && routes.length === 0) {
      ref.webview.postMessage({ type: "trailError", message: `${NOTHING_TO_DRAW} Nothing was drawn.` });
      return;
    }
    const missing = missingDiagramBundle(extensionUri);
    if (missing) {
      ref.webview.postMessage({ type: "trailError", message: missing });
      return;
    }
    const diagram = await diagramOf(ref, routes);
    showTrailDiagram(extensionUri, { title: title?.trim() || "All routes", ...diagram });
  } catch (error) {
    ref.webview.postMessage({ type: "trailError", message: toErrorMessage(error) });
  }
}

export async function handleDeleteTrail(ref: WebviewRef, id: string): Promise<void> {
  try {
    const choice = await vscode.window.showWarningMessage(
      `Delete the trail "${id}" from .flutter-config-manager/trails.json?`,
      { modal: true },
      "Delete",
    );
    if (choice !== "Delete") {
      return;
    }
    deleteWorkspaceTrail(id);
    postTrails(ref, lastGraph());
  } catch (error) {
    ref.webview.postMessage({ type: "trailError", message: toErrorMessage(error) });
  }
}
