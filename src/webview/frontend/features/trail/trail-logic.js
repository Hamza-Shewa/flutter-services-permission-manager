// Decisions of the Trail tab that do not touch the page. No imports and no DOM access: the extension's tests load
// this very file (src/test/webview/trail-tab.test.ts).

/** The input a candidate chip of an ambiguous answer fills: the argument the answer is about. */
export function candidateField(result) {
  return result && result.errorArgument === "from" ? "from" : "to";
}

const RELAXED_REASONS = {
  maxDepth: "it is longer than the search goes",
  includeOverlays: "it passes through sheets or dialogs, which this search leaves out",
  includeWeakAttribution: "it uses calls whose screen is only guessed from their folder, which this search leaves out",
};

/** The sentence on a path that exists once the search is relaxed, built from what it needs. */
export function relaxedText(relaxed) {
  if (!relaxed || !Array.isArray(relaxed.needs)) { return ""; }
  const steps = `${relaxed.hops} step${relaxed.hops === 1 ? "" : "s"}`;
  const reasons = relaxed.needs.map((need) => RELAXED_REASONS[need] || `it needs ${need}`);
  return reasons.length
    ? `A path of ${steps} exists, but ${reasons.join(", and ")}.`
    : `A path of ${steps} exists.`;
}

/**
 * Whether an AI agent is connected, from an `mcpClientsStatus` answer and what was known before. An error answer
 * carries no client list (it sends `clients: []` with `error`), so it says nothing about the clients: what was known
 * about them stays, and only the built-in agent is read from it.
 */
export function agentStatus(previous, message) {
  const before = previous || { clientReady: false, outdated: false };
  const known = !message.error && Array.isArray(message.clients);
  const clients = known ? message.clients : [];
  const installed = clients.some((client) => client.state === "installed");
  const clientReady = known ? installed : !!before.clientReady;
  const outdated = known ? clients.some((client) => client.state === "outdated") && !installed : !!before.outdated;
  const builtIn = !!(message.builtInAgent && message.builtInAgent.available);
  return { checked: true, clientReady, outdated, ready: clientReady || builtIn };
}

/** What the Copy Mermaid button says after a copy, and its tooltip: a diagram that leaves edges out says how many. */
export function mermaidCopiedText(message) {
  const omitted = message && message.omittedEdges ? message.omittedEdges : 0;
  if (!omitted) { return { text: "Copied", title: "" }; }
  const drawn = message.drawnEdges || 0;
  return {
    text: `Copied, ${omitted} edge${omitted === 1 ? "" : "s"} left out`,
    title: `The diagram draws ${drawn} of ${drawn + omitted} edges and leaves ${omitted} out; it says so in a note. Copy Mermaid for a saved trail or a found path for a smaller diagram.`,
  };
}

/** How long after an "Open in the editor" click an error is taken to be its failure. */
const REVEAL_WINDOW_MS = 10000;

/**
 * The text for an `interactivesError` that answers an "Open in the editor" click in the Trail tab (the extension
 * reports a failed reveal under that message type), or undefined when it is not one.
 */
export function revealFailureText(pending, message, now, trailActive) {
  if (!trailActive || !pending || now - pending.at > REVEAL_WINDOW_MS) { return undefined; }
  return `Could not open ${pending.path} in the editor: ${message && message.message ? message.message : "unknown error"}`;
}

const MAX_DIAGRAM_TITLE = 60;

/** The name of a diagram, shown in its editor tab: the whole app, a saved trail, or the paths a search found. */
export function diagramTitle(subject) {
  const text = (value) => (typeof value === "string" ? value.trim() : "");
  let title;
  if (subject && subject.kind === "trail") {
    title = text(subject.title) || text(subject.id) || "Trail";
  } else if (subject && subject.kind === "paths") {
    title = text(subject.from) ? `Paths from ${text(subject.from)} to ${text(subject.to)}` : `Paths to ${text(subject.to)}`;
  } else {
    title = "All routes";
  }
  return title.length > MAX_DIAGRAM_TITLE ? `${title.slice(0, MAX_DIAGRAM_TITLE - 1)}…` : title;
}
