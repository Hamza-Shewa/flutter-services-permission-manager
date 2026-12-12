// The Trail diagram page: draws one Mermaid flowchart sent by the extension, with zoom, pan and copy.
import { fitZoom, mermaidConfig, nextZoom, renderErrorText, statusText, themeKind, zoomLabel } from "./diagram-logic.js";

const vscode = acquireVsCodeApi();
const $ = (id) => document.getElementById(id);
const titleEl = $("title");
const statusEl = $("status");
const viewport = $("viewport");
const canvas = $("canvas");
const messageEl = $("message");
const errorEl = $("error");
const errorText = $("errorText");
const sourceEl = $("source");
const zoomInButton = $("zoomIn");
const zoomOutButton = $("zoomOut");
const zoomLevel = $("zoomLevel");
const fitButton = $("fit");
const actualButton = $("actual");
const copyButton = $("copy");

window.addEventListener("error", (event) => {
  vscode.postMessage({ type: "webviewError", message: String(event.message), source: "trail-diagram" });
});
window.addEventListener("unhandledrejection", (event) => {
  vscode.postMessage({ type: "webviewError", message: String(event.reason && event.reason.message || event.reason), source: "trail-diagram" });
});

let content;
let natural = { width: 0, height: 0 };
let zoom = 1;
let renderCount = 0;

function themeColors() {
  const style = getComputedStyle(document.documentElement);
  const read = (name) => style.getPropertyValue(name).trim();
  return {
    background: read("--vscode-editor-background"),
    nodeBackground: read("--vscode-editorWidget-background"),
    nodeBorder: read("--vscode-focusBorder"),
    text: read("--vscode-editor-foreground"),
    line: read("--vscode-editor-foreground"),
  };
}

function setBusy(text) {
  messageEl.textContent = text;
  messageEl.hidden = !text;
}

function setToolsEnabled(enabled) {
  [zoomInButton, zoomOutButton, fitButton, actualButton].forEach((button) => { button.disabled = !enabled; });
}

/** Sizes the drawing for `next`, keeping the point at the centre of the view where it was. */
function applyZoom(next) {
  const svg = canvas.querySelector("svg");
  if (!svg || !natural.width) {
    return;
  }
  const centerX = (viewport.scrollLeft + viewport.clientWidth / 2) / (natural.width * zoom);
  const centerY = (viewport.scrollTop + viewport.clientHeight / 2) / (natural.height * zoom);
  zoom = next;
  svg.style.width = `${natural.width * zoom}px`;
  svg.style.height = `${natural.height * zoom}px`;
  viewport.scrollLeft = centerX * natural.width * zoom - viewport.clientWidth / 2;
  viewport.scrollTop = centerY * natural.height * zoom - viewport.clientHeight / 2;
  zoomLevel.textContent = zoomLabel(zoom);
}

function fit() {
  applyZoom(fitZoom(natural, { width: viewport.clientWidth - 32, height: viewport.clientHeight - 32 }));
}

function countDrawn(svg) {
  const nodes = svg.querySelectorAll("g.node").length;
  const edges = new Set([...svg.querySelectorAll(".edgePaths path, path.flowchart-link")]).size;
  return { nodes, edges };
}

async function render(keepZoom) {
  if (!content) {
    return;
  }
  const id = `trail-diagram-${++renderCount}`;
  errorEl.hidden = true;
  setToolsEnabled(false);
  setBusy("Drawing the diagram…");
  try {
    if (!window.mermaid) {
      throw new Error("the Mermaid bundle did not load (out/vendor/mermaid/mermaid.min.js). Run npm install, then npm run compile.");
    }
    window.mermaid.initialize(mermaidConfig(themeKind([...document.body.classList]), themeColors()));
    const { svg } = await window.mermaid.render(id, content.text);
    canvas.innerHTML = svg;
    const drawn = canvas.querySelector("svg");
    drawn.removeAttribute("height");
    drawn.style.maxWidth = "none";
    const box = drawn.viewBox && drawn.viewBox.baseVal;
    natural = box && box.width ? { width: box.width, height: box.height } : { width: drawn.getBBox().width, height: drawn.getBBox().height };
    const counts = countDrawn(drawn);
    const screens = counts.nodes - (content.omittedEdges > 0 ? 1 : 0);
    statusEl.textContent = statusText({ nodes: screens, drawnEdges: content.drawnEdges, omittedEdges: content.omittedEdges });
    setBusy("");
    setToolsEnabled(true);
    if (keepZoom) { applyZoom(zoom); } else { zoom = 1; fit(); }
    vscode.postMessage({ type: "trailDiagramRendered", nodes: counts.nodes, edges: counts.edges });
  } catch (error) {
    // Mermaid leaves its own error drawing in the body when it fails.
    document.getElementById(`d${id}`)?.remove();
    canvas.innerHTML = "";
    natural = { width: 0, height: 0 };
    setBusy("");
    statusEl.textContent = "";
    errorText.textContent = renderErrorText(error);
    sourceEl.textContent = content.text;
    errorEl.hidden = false;
    vscode.postMessage({ type: "trailDiagramError", message: errorText.textContent });
  }
}

window.addEventListener("message", (event) => {
  const message = event.data;
  if (!message || typeof message.type !== "string") {
    return;
  }
  if (message.type === "showDiagram") {
    content = { text: String(message.text || ""), drawnEdges: Number(message.drawnEdges) || 0, omittedEdges: Number(message.omittedEdges) || 0 };
    titleEl.textContent = String(message.title || "Trail diagram");
    document.title = titleEl.textContent;
    render(false);
  } else if (message.type === "copied") {
    copyButton.textContent = "Copied";
    setTimeout(() => { copyButton.textContent = "Copy Mermaid"; }, 1600);
  }
});

zoomInButton.addEventListener("click", () => applyZoom(nextZoom(zoom, 1)));
zoomOutButton.addEventListener("click", () => applyZoom(nextZoom(zoom, -1)));
fitButton.addEventListener("click", fit);
actualButton.addEventListener("click", () => applyZoom(1));
copyButton.addEventListener("click", () => vscode.postMessage({ type: "copyMermaid" }));

// Ctrl/Cmd + wheel zooms; a plain wheel scrolls.
viewport.addEventListener("wheel", (event) => {
  if (!(event.ctrlKey || event.metaKey) || !natural.width) {
    return;
  }
  event.preventDefault();
  applyZoom(nextZoom(zoom, event.deltaY < 0 ? 1 : -1));
}, { passive: false });

// Drag the background to pan.
let drag;
viewport.addEventListener("pointerdown", (event) => {
  if (event.button !== 0) {
    return;
  }
  drag = { x: event.clientX, y: event.clientY, left: viewport.scrollLeft, top: viewport.scrollTop };
  viewport.setPointerCapture(event.pointerId);
  viewport.classList.add("dragging");
});
viewport.addEventListener("pointermove", (event) => {
  if (!drag) {
    return;
  }
  viewport.scrollLeft = drag.left - (event.clientX - drag.x);
  viewport.scrollTop = drag.top - (event.clientY - drag.y);
});
const endDrag = () => { drag = undefined; viewport.classList.remove("dragging"); };
viewport.addEventListener("pointerup", endDrag);
viewport.addEventListener("pointercancel", endDrag);

document.addEventListener("keydown", (event) => {
  if (event.target instanceof HTMLElement && ["INPUT", "TEXTAREA"].includes(event.target.tagName)) {
    return;
  }
  if (!natural.width || event.altKey || event.ctrlKey || event.metaKey) {
    return;
  }
  if (event.key === "+" || event.key === "=") { applyZoom(nextZoom(zoom, 1)); event.preventDefault(); }
  else if (event.key === "-") { applyZoom(nextZoom(zoom, -1)); event.preventDefault(); }
  else if (event.key === "0") { fit(); event.preventDefault(); }
  else if (event.key === "1") { applyZoom(1); event.preventDefault(); }
});

// Draw again in the new colours when the VS Code theme changes.
new MutationObserver(() => render(true)).observe(document.body, { attributes: true, attributeFilter: ["class"] });
window.addEventListener("resize", () => { if (natural.width && zoom < 1) { fit(); } });

vscode.postMessage({ type: "ready" });
