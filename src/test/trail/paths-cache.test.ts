import * as assert from "assert";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { RouteGraphCache, dartProjectSignature, isGraphStale } from "../../features/trail/route-paths.js";
import type { TrailGraph, TrailScannerOptions } from "../../features/trail/types.js";

function fakeGraph(root: string, label: string): TrailGraph {
  return {
    projectRoot: root,
    generatedAt: label,
    frameworks: [],
    routers: [],
    routes: [],
    edges: [],
    entry: [],
    navigationHelpers: [],
    unresolvedNavigation: [],
    totals: { routes: 0, screens: 0, overlays: 0, edges: 0, edgesWithSource: 0, edgesWithoutSource: 0, unresolvedNavigation: 0, filesScanned: 0 },
    diagnostics: [],
  };
}

suite("Trail graph freshness", () => {
  let root: string;
  const write = (relative: string, content: string, mtimeSeconds?: number): void => {
    const file = path.join(root, relative);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content, "utf8");
    if (mtimeSeconds !== undefined) {
      fs.utimesSync(file, mtimeSeconds, mtimeSeconds);
    }
  };

  setup(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "fcm-trail-cache-"));
    write("pubspec.yaml", "name: app\n", 1_700_000_000);
    write("lib/main.dart", "void main() {}\n", 1_700_000_000);
    write("lib/pages/home_page.dart", "class HomePage {}\n", 1_700_000_100);
    write("lib/notes.txt", "not code\n", 1_700_000_000);
  });

  teardown(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  test("the signature counts the Dart files and follows the newest change", () => {
    const first = dartProjectSignature(root);
    assert.strictEqual(first.files, 2);
    assert.strictEqual(first.newestMtimeMs, 1_700_000_100_000);
    assert.deepStrictEqual(dartProjectSignature(root), first, "nothing changed");
    assert.strictEqual(isGraphStale(first, dartProjectSignature(root)), false);
    assert.strictEqual(isGraphStale(undefined, first), true, "nothing scanned yet");
  });

  test("an edit, a new file, a removed file and a pubspec change each make the graph stale", () => {
    const before = dartProjectSignature(root);

    write("lib/main.dart", "void main() {}\n", 1_700_000_500);
    const edited = dartProjectSignature(root);
    assert.strictEqual(isGraphStale(before, edited), true, "newer mtime");
    assert.strictEqual(edited.newestMtimeMs, 1_700_000_500_000);

    // Older than the newest file and the same count as after a removal: only a hash of all files notices.
    write("lib/pages/detail_page.dart", "class DetailPage {}\n", 1_600_000_000);
    const added = dartProjectSignature(root);
    assert.strictEqual(added.files, 3);
    assert.strictEqual(isGraphStale(edited, added), true, "new file");

    fs.rmSync(path.join(root, "lib/pages/home_page.dart"));
    write("lib/pages/other_page.dart", "class OtherPage {}\n", 1_600_000_000);
    const swapped = dartProjectSignature(root);
    assert.strictEqual(swapped.files, 3);
    assert.strictEqual(isGraphStale(added, swapped), true, "one file replaced by another with an old date");

    write("pubspec.yaml", "name: app\ndependencies:\n  go_router: ^14.0.0\n", 1_700_000_000);
    assert.strictEqual(isGraphStale(swapped, dartProjectSignature(root)), true, "the routers come from pubspec.yaml");
  });

  test("files the scanner never reads do not make the graph stale", () => {
    const before = dartProjectSignature(root);
    write("lib/notes.txt", "changed\n", 1_800_000_000);
    write("README.md", "docs\n", 1_800_000_000);
    write("build/app/generated.dart", "class Built {}\n", 1_800_000_000);
    write("lib/build/copy.dart", "class Copy {}\n", 1_800_000_000);
    assert.strictEqual(isGraphStale(before, dartProjectSignature(root)), false);
  });

  test("a project without lib has an empty signature instead of an error", () => {
    const empty = fs.mkdtempSync(path.join(os.tmpdir(), "fcm-trail-cache-empty-"));
    try {
      assert.strictEqual(dartProjectSignature(empty).files, 0);
    } finally {
      fs.rmSync(empty, { recursive: true, force: true });
    }
  });

  test("the cache scans once, rescans when a file changed and on refresh", async () => {
    let scans = 0;
    const cache = new RouteGraphCache(async (scanRoot: string) => fakeGraph(scanRoot, `scan ${++scans}`));

    const first = await cache.get(root);
    assert.strictEqual(first.cached, false);
    const second = await cache.get(root);
    assert.strictEqual(second.cached, true);
    assert.strictEqual(second.graph, first.graph);
    assert.strictEqual(scans, 1);

    write("lib/main.dart", "void main() { run(); }\n", 1_700_000_900);
    const third = await cache.get(root);
    assert.strictEqual(third.cached, false, "the stale graph is not served");
    assert.strictEqual(third.graph.generatedAt, "scan 2");
    assert.strictEqual((await cache.get(root)).cached, true);
    assert.strictEqual(scans, 2);

    const forced = await cache.get(root, {}, { refresh: true });
    assert.strictEqual(forced.cached, false);
    assert.strictEqual(scans, 3);
  });

  test("the cache is per project root and per scanner options", async () => {
    const calls: Array<{ root: string; options: TrailScannerOptions }> = [];
    const cache = new RouteGraphCache(async (scanRoot: string, options: TrailScannerOptions) => {
      calls.push({ root: scanRoot, options });
      return fakeGraph(scanRoot, `scan ${calls.length}`);
    });
    const other = fs.mkdtempSync(path.join(os.tmpdir(), "fcm-trail-cache-other-"));
    try {
      await cache.get(root);
      await cache.get(root, { excludedGlobs: ["lib/legacy/**"] });
      await cache.get(root, { excludedGlobs: ["lib/legacy/**"] });
      await cache.get(root, { excludedGlobs: [] });
      await cache.get(other);
      await cache.get(path.join(root, "."));
      assert.strictEqual(calls.length, 3, "plain, with an exclusion, and the other project");
      assert.deepStrictEqual(calls[1].options, { excludedGlobs: ["lib/legacy/**"] });
      assert.strictEqual(cache.peek(root)?.generatedAt, "scan 1");
      assert.strictEqual(cache.peek(path.join(other, "missing")), undefined);
    } finally {
      fs.rmSync(other, { recursive: true, force: true });
    }
  });

  test("calls that overlap share one scan and a failed scan is not kept", async () => {
    let scans = 0;
    let fail = true;
    const cache = new RouteGraphCache(async (scanRoot: string) => {
      scans++;
      await new Promise((resolve) => setTimeout(resolve, 20));
      if (fail) {
        throw new Error("parser not ready");
      }
      return fakeGraph(scanRoot, `scan ${scans}`);
    });
    await assert.rejects(cache.get(root), /parser not ready/);
    fail = false;
    const [a, b] = await Promise.all([cache.get(root), cache.get(root)]);
    assert.strictEqual(a.graph, b.graph);
    assert.strictEqual(scans, 2, "one failed scan, then one shared scan");
  });

  test("a file changed while the scan ran makes the next call scan again", async () => {
    let scans = 0;
    const cache = new RouteGraphCache(async (scanRoot: string) => {
      scans++;
      if (scans === 1) {
        write("lib/main.dart", "void main() { late(); }\n", 1_700_002_000);
      }
      return fakeGraph(scanRoot, `scan ${scans}`);
    });
    await cache.get(root);
    assert.strictEqual((await cache.get(root)).cached, false);
    assert.strictEqual(scans, 2);
  });
});
