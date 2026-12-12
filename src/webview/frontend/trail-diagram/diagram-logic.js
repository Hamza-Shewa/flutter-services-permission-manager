// Decisions of the Trail diagram page that need no DOM. No imports: `src/test/webview/trail-diagram-logic.test.ts`
// loads this very file.

const ZOOM_STEPS = [0.1, 0.25, 0.33, 0.5, 0.67, 0.8, 1, 1.25, 1.5, 2, 3, 4];
const MIN_FIT = 0.1;
const HEX_COLOR = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;

/** The next zoom level up (`direction` > 0) or down from `current`, which may lie between two levels after a fit. */
export function nextZoom(current, direction) {
  if (direction > 0) {
    return ZOOM_STEPS.find((step) => step > current + 1e-9) ?? ZOOM_STEPS[ZOOM_STEPS.length - 1];
  }
  return [...ZOOM_STEPS].reverse().find((step) => step < current - 1e-9) ?? ZOOM_STEPS[0];
}

/** The zoom that shows the whole drawing in the view: shrinks a large one, never enlarges a small one. */
export function fitZoom(natural, viewport) {
  const width = Number(natural?.width), height = Number(natural?.height);
  const viewWidth = Number(viewport?.width), viewHeight = Number(viewport?.height);
  if (!(width > 0 && height > 0 && viewWidth > 0 && viewHeight > 0)) {
    return 1;
  }
  return Math.max(MIN_FIT, Math.min(1, viewWidth / width, viewHeight / height));
}

export function zoomLabel(zoom) {
  return `${Math.round(zoom * 100)}%`;
}

/** The kind of VS Code theme, from the classes VS Code puts on the page's body. */
export function themeKind(classes) {
  const list = Array.isArray(classes) ? classes : [];
  if (list.includes("vscode-high-contrast-light")) { return "high-contrast-light"; }
  if (list.includes("vscode-high-contrast")) { return "high-contrast"; }
  if (list.includes("vscode-dark")) { return "dark"; }
  return "light";
}

/**
 * The Mermaid configuration. Labels come from the scanned project, so Mermaid runs `strict` (labels are text, no
 * click handlers). The editor's own colours are used when every one is a plain hex value; Mermaid computes shades
 * from them and may not parse other forms (an alpha channel, a variable), so then its built-in theme of the same
 * brightness is used instead.
 */
export function mermaidConfig(kind, colors) {
  const config = {
    startOnLoad: false,
    securityLevel: "strict",
    maxTextSize: 1000000,
    maxEdges: 5000,
    flowchart: { useMaxWidth: false },
  };
  const keys = ["background", "nodeBackground", "nodeBorder", "text", "line"];
  const usable = colors && keys.every((key) => typeof colors[key] === "string" && HEX_COLOR.test(colors[key].trim()));
  if (!usable) {
    return { ...config, theme: kind === "light" || kind === "high-contrast-light" ? "default" : "dark" };
  }
  const color = (key) => colors[key].trim();
  return {
    ...config,
    theme: "base",
    themeVariables: {
      darkMode: kind === "dark" || kind === "high-contrast",
      background: color("background"),
      mainBkg: color("nodeBackground"),
      primaryColor: color("nodeBackground"),
      primaryBorderColor: color("nodeBorder"),
      primaryTextColor: color("text"),
      nodeTextColor: color("text"),
      textColor: color("text"),
      lineColor: color("line"),
      edgeLabelBackground: color("background"),
      fontSize: "13px",
    },
  };
}

function count(value, one, many) {
  return `${value} ${value === 1 ? one : many}`;
}

export function statusText(counts) {
  const parts = [count(counts?.nodes ?? 0, "screen", "screens"), count(counts?.drawnEdges ?? 0, "navigation", "navigations")];
  if (counts?.omittedEdges > 0) {
    parts.push(`${counts.omittedEdges} more not drawn`);
  }
  return parts.join(" · ");
}

export function renderErrorText(error) {
  const text = error instanceof Error ? error.message : typeof error === "string" ? error : error && typeof error.message === "string" ? error.message : "";
  const first = text.split("\n")[0].trim();
  return first ? `Mermaid could not draw this diagram: ${first}` : "Mermaid could not draw this diagram.";
}
