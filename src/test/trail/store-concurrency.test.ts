import * as assert from "assert";
import { spawn } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { TRAILS_FILE, readTrails, saveTrail } from "../../features/trail/trail-store.js";
import type { TrailGraph } from "../../features/trail/types.js";

const graph: TrailGraph = {
  projectRoot: "/project",
  generatedAt: "2026-01-01T00:00:00.000Z",
  frameworks: ["go_router"],
  routers: [],
  routes: [{ id: "/home", kind: "screen", label: "home", framework: "go_router", path: "/home" }],
  edges: [],
  entry: ["/home"],
  navigationHelpers: [],
  unresolvedNavigation: [],
  totals: { routes: 1, screens: 1, overlays: 0, edges: 0, edgesWithSource: 0, edgesWithoutSource: 0, unresolvedNavigation: 0, filesScanned: 0 },
  diagnostics: [],
};

/** Saves `count` trails from a separate process, starting at a shared moment so the writers overlap. */
const WORKER = `
const [storePath, root, prefix, count, startAt, graphJson, optionsJson] = process.argv.slice(1);
const store = require(storePath);
const graph = JSON.parse(graphJson);
while (Date.now() < Number(startAt)) { /* wait for the shared start */ }
let errors = 0;
for (let index = 0; index < Number(count); index++) {
  try {
    store.saveTrail(root, { id: prefix + "-" + index, title: "t", steps: [{ title: "Home", kind: "screen", route: "/home" }] }, graph, JSON.parse(optionsJson || "{}"));
  } catch (error) {
    errors++;
    console.error(String(error && error.message));
  }
}
console.log(JSON.stringify({ prefix, errors }));
`;

interface WorkerResult {
  code: number | null;
  stdout: string;
  stderr: string;
}

function runWorker(root: string, prefix: string, count: number, startAt: number, options: Record<string, unknown> = {}): Promise<WorkerResult> {
  const storePath = path.resolve(__dirname, "../../features/trail/trail-store.js");
  return new Promise((resolve, reject) => {
    // Inside the VS Code test host `process.execPath` is Electron; this makes it behave as Node.
    const child = spawn(process.execPath, ["-e", WORKER, storePath, root, prefix, String(count), String(startAt), JSON.stringify(graph), JSON.stringify(options)], {
      env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk: Buffer) => { stdout += chunk.toString(); });
    child.stderr.on("data", (chunk: Buffer) => { stderr += chunk.toString(); });
    child.on("error", reject);
    child.on("close", (code) => resolve({ code, stdout, stderr }));
  });
}

suite("Trail store concurrency", () => {
  let root: string;
  let file: string;
  const steps = [{ title: "Home", kind: "screen", route: "/home" }];

  setup(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "fcm-trail-lock-"));
    file = path.join(root, TRAILS_FILE);
  });

  teardown(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  test("two processes saving at the same time lose nothing", async function () {
    this.timeout(60000);
    const perWriter = 40;
    const startAt = Date.now() + 1500;
    const results = await Promise.all([runWorker(root, "a", perWriter, startAt), runWorker(root, "b", perWriter, startAt)]);
    for (const result of results) {
      assert.strictEqual(result.code, 0, result.stderr);
      assert.strictEqual(JSON.parse(result.stdout).errors, 0, result.stderr);
    }
    const ids = readTrails(root).map((trail) => trail.id);
    assert.strictEqual(ids.length, perWriter * 2, `${ids.length} of ${perWriter * 2} trails survived`);
    for (const prefix of ["a", "b"]) {
      for (let index = 0; index < perWriter; index++) {
        assert.ok(ids.includes(`${prefix}-${index}`), `${prefix}-${index} was lost`);
      }
    }
    assert.deepStrictEqual(fs.readdirSync(path.dirname(file)), ["trails.json"], "no lock or temporary file is left behind");
  });

  test("many processes taking over one lock left by a dead process lose nothing", async function () {
    this.timeout(120000);
    const writers = 16;
    const lock = `${file}.lock`;
    for (let round = 0; round < 4; round++) {
      fs.rmSync(path.dirname(file), { recursive: true, force: true });
      fs.mkdirSync(path.dirname(file), { recursive: true });
      // No process has this pid: every waiter sees a dead owner and tries to take the lock over at once.
      fs.writeFileSync(lock, JSON.stringify({ pid: 2 ** 30, host: os.hostname(), at: 1 }), "utf8");
      const startAt = Date.now() + 1500;
      // A longer wait than the default: sixteen writers in a row on a busy machine can take more than 5 s. Losing a
      // trail is what this test is about; a writer that gave up would still fail it.
      const results = await Promise.all(Array.from({ length: writers }, (_, index) => runWorker(root, `r${round}w${index}`, 1, startAt, { lockWaitMs: 20000 })));
      for (const result of results) {
        assert.strictEqual(result.code, 0, result.stderr);
        assert.strictEqual(JSON.parse(result.stdout).errors, 0, result.stderr);
      }
      const ids = readTrails(root).map((trail) => trail.id);
      assert.strictEqual(ids.length, writers, `round ${round}: ${ids.length} of ${writers} trails survived; every writer reported success`);
      assert.deepStrictEqual(fs.readdirSync(path.dirname(file)), ["trails.json"], `round ${round}: no lock or temporary file is left behind`);
    }
  });

  test("a lock left by a process that died is taken over", () => {
    saveTrail(root, { title: "First", steps }, graph);
    const lock = `${file}.lock`;
    // No process has this pid: the owner is gone.
    fs.writeFileSync(lock, JSON.stringify({ pid: 2 ** 30, host: os.hostname(), at: Date.now() }), "utf8");
    const started = Date.now();
    assert.strictEqual(saveTrail(root, { title: "Second", steps }, graph).created, true);
    assert.ok(Date.now() - started < 2000, "no waiting for a dead owner");
    assert.deepStrictEqual(readTrails(root).map((trail) => trail.id), ["first", "second"]);
    assert.ok(!fs.existsSync(lock));
  });

  test("an old lock is taken over even when its owner cannot be checked", () => {
    const lock = `${file}.lock`;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(lock, "not json", "utf8");
    const old = Date.now() / 1000 - 3600;
    fs.utimesSync(lock, old, old);
    assert.strictEqual(saveTrail(root, { title: "First", steps }, graph).created, true);
    assert.ok(!fs.existsSync(lock));
  });

  test("a lock held by a live process makes the save fail after a bounded wait, without writing", () => {
    saveTrail(root, { title: "First", steps }, graph);
    const before = fs.readFileSync(file, "utf8");
    const lock = `${file}.lock`;
    fs.writeFileSync(lock, JSON.stringify({ pid: process.pid, host: os.hostname(), at: Date.now() }), "utf8");
    const started = Date.now();
    assert.throws(
      () => saveTrail(root, { title: "Second", steps }, graph, { lockWaitMs: 300 }),
      (error: Error) => /locked/.test(error.message) && error.message.includes(`${TRAILS_FILE}.lock`) && error.message.includes(String(process.pid)),
    );
    const waited = Date.now() - started;
    assert.ok(waited >= 250 && waited < 3000, `waited ${waited} ms`);
    assert.strictEqual(fs.readFileSync(file, "utf8"), before);
    assert.ok(fs.existsSync(lock), "the other owner's lock is not removed");
    fs.rmSync(lock);
    assert.strictEqual(saveTrail(root, { title: "Second", steps }, graph).created, true);
  });
});
