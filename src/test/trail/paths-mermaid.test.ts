import * as assert from "assert";
import { mermaidDiagram, toMermaid } from "../../features/trail/route-paths.js";
import type { TrailEdge, TrailGraph, TrailRoute } from "../../features/trail/types.js";

function route(id: string, extra: Partial<TrailRoute> = {}): TrailRoute {
  return { id, kind: "screen", label: id, framework: "go_router", ...extra };
}

function graphOf(routes: TrailRoute[], edges: TrailEdge[]): TrailGraph {
  return {
    projectRoot: "/project",
    generatedAt: "2026-01-01T00:00:00.000Z",
    frameworks: ["go_router"],
    routers: [],
    routes,
    edges,
    entry: [],
    navigationHelpers: [],
    unresolvedNavigation: [],
    totals: { routes: routes.length, screens: routes.length, overlays: 0, edges: edges.length, edgesWithSource: edges.length, edgesWithoutSource: 0, unresolvedNavigation: 0, filesScanned: 0 },
    diagnostics: [],
  };
}

const NODE_LINE = /^ {2}(n_[A-Za-z0-9_]+)(\(\[|\[)"([^"\n]*)"(\]\)|\])$/;
const EDGE_LINE = /^ {2}(n_[A-Za-z0-9_]+) (-->|-\.->)(?:\|"([^"\n]*)"\|)? (n_[A-Za-z0-9_]+)$/;
/** What may not appear raw inside a quoted Mermaid label: it would end the label or start markup or an entity. */
const UNSAFE_IN_LABEL = /["[\]|#;<>`\\{}\n\r]/;

interface ParsedDiagram {
  nodes: Array<{ id: string; label: string; overlay: boolean }>;
  edges: Array<{ from: string; to: string; arrow: string; label?: string }>;
}

function parse(diagram: string): ParsedDiagram {
  const [header, ...lines] = diagram.split("\n");
  assert.strictEqual(header, "flowchart TD");
  const parsed: ParsedDiagram = { nodes: [], edges: [] };
  for (const line of lines) {
    if (line.startsWith("%% ") || /^ {2}omitted_edges\["[^"\n]*"\]$/.test(line)) {
      continue; // the note on edges left out
    }
    const node = NODE_LINE.exec(line);
    const edge = EDGE_LINE.exec(line);
    assert.ok(node || edge, `not a node or an edge line: ${JSON.stringify(line)}`);
    if (node) {
      assert.strictEqual(node[2] === "([", node[4] === "])", `unbalanced node shape: ${line}`);
      parsed.nodes.push({ id: node[1], label: node[3], overlay: node[2] === "([" });
    } else if (edge) {
      parsed.edges.push({ from: edge[1], to: edge[4], arrow: edge[2], label: edge[3] });
    }
  }
  return parsed;
}

/** Turns Mermaid's `#NN;` entities back into characters. */
function decode(label: string): string {
  return label.replace(/#(\d+);/g, (_match, code: string) => String.fromCodePoint(Number(code)));
}

function assertSafeLabel(label: string): void {
  const withoutEntities = label.replace(/#\d+;/g, "");
  assert.ok(!UNSAFE_IN_LABEL.test(withoutEntities), `unescaped character in label ${JSON.stringify(label)}`);
}

suite("Trail Mermaid diagram", () => {
  let counter = 0;
  const edge = (from: string, to: string, extra: Partial<TrailEdge> = {}): TrailEdge => {
    counter++;
    return {
      id: `e${counter}`,
      from,
      fromCandidates: [],
      to,
      navigation: "push",
      callee: "context.push",
      trigger: { kind: "user" },
      guards: [],
      attribution: "class",
      source: { path: "lib/app.dart", line: counter, column: 1 },
      ...extra,
    };
  };

  test("route ids that differ only in punctuation get different node ids", () => {
    const ids = ["/s", "/a-b", "/a_b", "/a/b", "/a.b", "/a b", "a_b", "_a_b", "/a__b", "/دفع", "/a-b_2f_"];
    const graph = graphOf(ids.map((id) => route(id)), ids.slice(1).map((id) => edge("/s", id)));
    const diagram = parse(toMermaid(graph));
    assert.strictEqual(diagram.nodes.length, ids.length);
    assert.strictEqual(new Set(diagram.nodes.map((node) => node.id)).size, ids.length, "every node id is unique");
    assert.strictEqual(diagram.edges.length, ids.length - 1);
    const targets = new Set(diagram.edges.map((item) => item.to));
    assert.strictEqual(targets.size, ids.length - 1, "every edge points at its own node");
    for (const item of diagram.edges) {
      assert.ok(diagram.nodes.some((node) => node.id === item.to) && diagram.nodes.some((node) => node.id === item.from));
    }
  });

  test("a node keeps its id when the diagram is drawn for other routes", () => {
    const graph = graphOf([route("/s"), route("/a-b"), route("/a_b"), route("/a/b")], [edge("/s", "/a-b"), edge("/s", "/a_b"), edge("/a_b", "/a/b")]);
    const whole = parse(toMermaid(graph));
    const part = parse(toMermaid(graph, { routes: ["/a_b", "/a/b"] }));
    assert.deepStrictEqual(part.nodes.map((node) => node.label), ["/a_b", "/a/b"]);
    for (const node of part.nodes) {
      assert.strictEqual(whole.nodes.find((candidate) => candidate.label === node.label)?.id, node.id);
    }
  });

  test("labels survive quotes, brackets, pipes, #, ; and newlines", () => {
    const hostileNames = [
      'say "hi"',
      "list[0]",
      "a|b",
      "#1; drop",
      "line one\nline two\r\nline three",
      "<script>alert(1)</script>",
      "`markdown` \\n {curly} (round)",
      '"]:::danger; click n_x call f()',
      "A & B &amp; C",
      "دفع لمستفيد",
    ];
    const routes = [route("start", { label: "start" }), ...hostileNames.map((label, index) => route(`r${index}`, { label, kind: index % 2 ? "overlay" : "screen" }))];
    const hostileGuard = 'state is "Done" || x[0] | y; #end\n&& z > 1';
    const edges = hostileNames.map((_label, index) => edge("start", `r${index}`, index % 2
      ? { guards: ["outer", hostileGuard] }
      : { trigger: { kind: "state", hint: 'listener "|#;]' } }));
    const diagram = parse(toMermaid(graphOf(routes, edges)));

    assert.strictEqual(diagram.nodes.length, routes.length);
    assert.strictEqual(new Set(diagram.nodes.map((node) => node.id)).size, routes.length);
    for (const node of diagram.nodes) {
      assertSafeLabel(node.label);
    }
    const decoded = diagram.nodes.map((node) => decode(node.label));
    assert.ok(decoded.includes('say "hi"'));
    assert.ok(decoded.includes("list[0]"));
    assert.ok(decoded.includes("a|b"));
    assert.ok(decoded.includes("#1; drop"));
    assert.ok(decoded.includes("line one line two line three"), "newlines become spaces");
    assert.ok(decoded.includes("<script>alert(1)</script>"));
    assert.ok(decoded.includes('"]:::danger; click n_x call f()'));
    assert.ok(decoded.includes("A & B &amp; C"));
    assert.ok(decoded.includes("دفع لمستفيد"));
    assert.deepStrictEqual(diagram.nodes.filter((node) => node.overlay).length, hostileNames.filter((_label, index) => index % 2).length);

    assert.strictEqual(diagram.edges.length, hostileNames.length);
    for (const item of diagram.edges) {
      assert.ok(item.label, "every edge here has a label");
      assertSafeLabel(item.label ?? "");
    }
    assert.ok(diagram.edges.some((item) => decode(item.label ?? "") === 'listener "|#;]' && item.arrow === "-.->"));
    assert.ok(diagram.edges.some((item) => decode(item.label ?? "").startsWith('state is "Done" || x[0] | y; #end && z')));
  });

  test("a long guard is cut before it is escaped, never inside an entity", () => {
    const guard = `${"#".repeat(60)} tail`;
    const diagram = parse(toMermaid(graphOf([route("a"), route("b")], [edge("a", "b", { guards: [guard] })])));
    const label = diagram.edges[0].label ?? "";
    assertSafeLabel(label);
    assert.strictEqual(decode(label), "#".repeat(48));
  });

  test("a diagram cut at maxEdges says how many edges it leaves out, in a comment and a visible note", () => {
    const routes = Array.from({ length: 6 }, (_, index) => route(`r${index}`));
    const edges = routes.slice(1).map((item, index) => edge(`r${index}`, item.id));
    const result = mermaidDiagram(graphOf(routes, edges), { maxEdges: 3 });
    assert.deepStrictEqual([result.drawnEdges, result.omittedEdges], [3, 2]);
    assert.ok(result.text.split("\n").includes("%% 2 of 5 edges are not drawn (maxEdges 3)."), result.text);
    const diagram = parse(result.text);
    assert.strictEqual(diagram.edges.length, 3);
    assert.ok(/2 more edges are not drawn/.test(result.text), result.text);
    assert.strictEqual(parse(toMermaid(graphOf(routes, edges))).edges.length, 5, "nothing is cut below the limit");
    assert.ok(!toMermaid(graphOf(routes, edges)).includes("not drawn"));
  });

  test("a selection of routes draws each selected route, and an empty selection draws nothing", () => {
    const graph = graphOf([route("a", { label: "Alpha" }), route("b")], [edge("a", "b")]);
    const single = parse(toMermaid(graph, { routes: ["a"] }));
    assert.deepStrictEqual(single.nodes.map((node) => node.label), ["Alpha"]);
    assert.deepStrictEqual(single.edges, []);
    assert.deepStrictEqual(parse(toMermaid(graph, { routes: [] })), { nodes: [], edges: [] });
  });
});
