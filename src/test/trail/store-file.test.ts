import * as assert from "assert";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import {
  TRAILS_FILE,
  annotateTrails,
  deleteTrail,
  inspectTrails,
  readTrails,
  saveTrail,
  slugify,
  validateTrail,
} from "../../features/trail/trail-store.js";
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

const SECRET = "AWS_SECRET=abcd1234efgh";

suite("Trail store file", () => {
  let base: string;
  let root: string;
  let file: string;
  const steps = [{ title: "Home", kind: "screen", route: "/home" }];
  const stored = (id: string, title = id): Record<string, unknown> => ({
    id,
    title,
    steps: [{ id: "s1", title: "Home", kind: "screen", route: "/home" }],
    updatedAt: "2026-01-01T00:00:00.000Z",
  });
  const writeRaw = (content: unknown): string => {
    const text = typeof content === "string" ? content : `${JSON.stringify(content, null, 2)}\n`;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text, "utf8");
    return text;
  };
  const thrown = (action: () => unknown): Error => {
    try {
      action();
    } catch (error) {
      assert.ok(error instanceof Error);
      return error;
    }
    return assert.fail("expected an error");
  };

  setup(() => {
    base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "fcm-trail-file-")));
    root = path.join(base, "project");
    fs.mkdirSync(path.join(root, "lib"), { recursive: true });
    file = path.join(root, TRAILS_FILE);
  });

  teardown(() => {
    fs.rmSync(base, { recursive: true, force: true });
  });

  // ---- 6a: entries are validated on read ----

  test("an entry that is not a trail is reported, the valid ones still list, and nothing is rewritten", () => {
    const original = writeRaw({ version: 1, trails: [null, stored("good", "Good one"), { id: "no-steps", title: "No steps" }, "text", stored("good")] });

    const report = inspectTrails(root);
    assert.deepStrictEqual(report.trails.map((trail) => trail.id), ["good"]);
    assert.deepStrictEqual(report.invalid.map((entry) => entry.index), [0, 2, 3, 4]);
    assert.ok(/null/.test(report.invalid[0].reason), report.invalid[0].reason);
    assert.strictEqual(report.invalid[1].id, "no-steps");
    assert.ok(/steps/.test(report.invalid[1].reason), report.invalid[1].reason);
    assert.ok(/duplicate|same id/i.test(report.invalid[3].reason), report.invalid[3].reason);

    assert.deepStrictEqual(readTrails(root).map((trail) => trail.title), ["Good one"]);
    assert.deepStrictEqual(annotateTrails(root, readTrails(root), graph).map((trail) => trail.issues), [[]]);

    const saveError = thrown(() => saveTrail(root, { title: "New", steps }, graph));
    assert.ok(!(saveError instanceof TypeError), "a clear refusal, not a crash");
    assert.ok(saveError.message.includes("trails[0]") && saveError.message.includes("trails[2]"), saveError.message);
    assert.ok(saveError.message.includes(TRAILS_FILE), saveError.message);
    assert.ok(/not saved/i.test(saveError.message), saveError.message);
    const deleteError = thrown(() => deleteTrail(root, "good"));
    assert.ok(deleteError.message.includes("trails[0]"), deleteError.message);
    assert.strictEqual(fs.readFileSync(file, "utf8"), original, "the file is byte for byte what it was");
  });

  test("a file with only a null entry neither crashes the save nor the listing", () => {
    const original = writeRaw('{"version":1,"trails":[null]}');
    assert.deepStrictEqual(readTrails(root), []);
    assert.deepStrictEqual(annotateTrails(root, readTrails(root), graph), []);
    const error = thrown(() => saveTrail(root, { title: "ok", steps }, graph));
    assert.ok(!(error instanceof TypeError) && error.message.includes("trails[0]"), error.message);
    assert.strictEqual(fs.readFileSync(file, "utf8"), original);
  });

  test("steps of the wrong shape make the entry invalid, with the step named", () => {
    writeRaw({ version: 1, trails: [
      { ...stored("a"), steps: [{ id: "s1", title: "Home", kind: "screen" }, null] },
      { ...stored("b"), steps: [{ id: "s1", kind: "screen" }] },
      { ...stored("c"), steps: [{ id: "s1", title: "Home", kind: "screen", source: "lib/main.dart" }] },
      { ...stored("d"), steps: [{ id: "s1", title: "Home", kind: "screen", branches: [{ label: "x" }] }] },
      { ...stored("e"), steps: [] },
      { ...stored("f"), title: 7 },
    ] });
    const report = inspectTrails(root);
    assert.deepStrictEqual(report.trails, []);
    const reasons = report.invalid.map((entry) => entry.reason);
    assert.ok(reasons[0].includes("steps[1]"), reasons[0]);
    assert.ok(reasons[1].includes("steps[0]") && reasons[1].includes("title"), reasons[1]);
    assert.ok(reasons[2].includes("source"), reasons[2]);
    assert.ok(reasons[3].includes("branches"), reasons[3]);
    assert.ok(reasons[4].includes("steps"), reasons[4]);
    assert.ok(reasons[5].includes("title"), reasons[5]);
    // None of these reach annotateTrails, which reads step.title and step.source.path.
    assert.deepStrictEqual(annotateTrails(root, readTrails(root), graph), []);
  });

  // ---- 6b: unknown keys are kept ----

  test("keeps unknown top-level keys and unknown keys of other trails across save and delete", () => {
    writeRaw({ $schema: "./trails.schema.json", version: 1, owner: { team: "payments" }, trails: [{ ...stored("kept"), reviewedBy: "qa" }] });
    saveTrail(root, { title: "Added", steps }, graph);
    let data = JSON.parse(fs.readFileSync(file, "utf8"));
    assert.deepStrictEqual(Object.keys(data), ["$schema", "version", "owner", "trails"], "same keys in the same order");
    assert.strictEqual(data.$schema, "./trails.schema.json");
    assert.deepStrictEqual(data.owner, { team: "payments" });
    assert.deepStrictEqual(data.trails.map((trail: { id: string }) => trail.id), ["kept", "added"]);
    assert.strictEqual(data.trails[0].reviewedBy, "qa");

    assert.strictEqual(deleteTrail(root, "added"), true);
    data = JSON.parse(fs.readFileSync(file, "utf8"));
    assert.deepStrictEqual(Object.keys(data), ["$schema", "version", "owner", "trails"]);
    assert.strictEqual(data.trails.length, 1);
    assert.strictEqual(data.trails[0].reviewedBy, "qa");
  });

  // ---- 6d: symlinks ----

  test("refuses a .flutter-config-manager directory that is a link out of the project", () => {
    const outside = path.join(base, "outside");
    fs.mkdirSync(outside);
    fs.symlinkSync(outside, path.join(root, ".flutter-config-manager"));
    const error = thrown(() => saveTrail(root, { title: "ok", steps }, graph));
    assert.ok(/outside the project/.test(error.message), error.message);
    assert.deepStrictEqual(fs.readdirSync(outside), [], "nothing was written through the link");
    assert.ok(/outside the project/.test(thrown(() => readTrails(root)).message));
    assert.ok(/outside the project/.test(thrown(() => deleteTrail(root, "x")).message));
    assert.deepStrictEqual(fs.readdirSync(outside), []);
  });

  test("refuses a trails.json that is a link out of the project and never echoes what it points at", () => {
    const outside = path.join(base, "outside");
    fs.mkdirSync(outside);
    const secret = path.join(outside, "secret.txt");
    fs.writeFileSync(secret, `${SECRET}\n`, "utf8");
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.symlinkSync(secret, file);

    for (const action of [() => readTrails(root), () => saveTrail(root, { title: "ok", steps }, graph), () => deleteTrail(root, "x")]) {
      const error = thrown(action);
      assert.ok(/outside the project/.test(error.message), error.message);
      assert.ok(!error.message.includes("AWS_SECRET") && !error.message.includes("abcd1234"), error.message);
    }
    assert.strictEqual(fs.readFileSync(secret, "utf8"), `${SECRET}\n`);
    assert.ok(fs.lstatSync(file).isSymbolicLink(), "the link itself is left alone");
  });

  test("an unreadable file is reported by position, without its contents", () => {
    writeRaw(`${SECRET}\n{ "version": 1 }`);
    const error = thrown(() => readTrails(root));
    assert.ok(/not valid JSON/.test(error.message), error.message);
    assert.ok(error.message.includes(TRAILS_FILE));
    assert.ok(!error.message.includes("AWS_SECRET") && !error.message.includes("abcd1234"), error.message);

    writeRaw({ version: 1, trails: [{ id: SECRET, title: SECRET, steps: "nope" }] });
    const refusal = thrown(() => saveTrail(root, { title: "ok", steps }, graph));
    assert.ok(!refusal.message.includes("abcd1234"), "a value from the file is not repeated either");
  });

  test("a project opened through a linked path still works, and a link that stays inside is allowed", () => {
    const alias = path.join(base, "alias");
    fs.symlinkSync(root, alias);
    assert.strictEqual(saveTrail(alias, { title: "Through alias", steps }, graph).created, true);
    assert.deepStrictEqual(readTrails(root).map((trail) => trail.id), ["through-alias"]);

    fs.rmSync(path.join(root, ".flutter-config-manager"), { recursive: true });
    fs.mkdirSync(path.join(root, "config", "trail-data"), { recursive: true });
    fs.symlinkSync(path.join(root, "config", "trail-data"), path.join(root, ".flutter-config-manager"));
    saveTrail(root, { title: "Inside", steps }, graph);
    assert.deepStrictEqual(fs.readdirSync(path.join(root, "config", "trail-data")), ["trails.json"]);
  });

  // ---- 6e: ids for any script ----

  test("derives an id from a title in any script", () => {
    assert.strictEqual(slugify("Pay with LyPay!"), "pay-with-lypay");
    assert.strictEqual(slugify("الدفع لمستفيد"), "الدفع-لمستفيد");
    assert.strictEqual(slugify("Überweisung an Müller"), "überweisung-an-müller");
    assert.strictEqual(slugify("支付 流程 2"), "支付-流程-2");

    const arabic = saveTrail(root, { title: "الدفع لمستفيد", steps }, graph);
    assert.strictEqual(arabic.trail.id, "الدفع-لمستفيد");
    assert.strictEqual(saveTrail(root, { title: "الدفع لمستفيد", steps }, graph).created, false, "the same title replaces it");
    assert.strictEqual(saveTrail(root, { id: "الدفع-لمستفيد", title: "Renamed", steps }, graph).created, false, "and it can be addressed by that id");
    assert.deepStrictEqual(readTrails(root).map((trail) => trail.id), ["الدفع-لمستفيد"]);
    assert.strictEqual(deleteTrail(root, "الدفع-لمستفيد"), true);
  });

  test("a title without letters or digits gets a stable hashed id, and the id error fits what was sent", () => {
    const first = validateTrail(root, { title: "🚀 → ✅", steps }, graph);
    const again = validateTrail(root, { title: "🚀 → ✅", steps }, graph);
    const other = validateTrail(root, { title: "✅ → 🚀", steps }, graph);
    assert.ok(first.ok && again.ok && other.ok);
    if (first.ok && again.ok && other.ok) {
      assert.ok(/^trail-[0-9a-f]{8}$/.test(first.trail.id), first.trail.id);
      assert.strictEqual(again.trail.id, first.trail.id);
      assert.notStrictEqual(other.trail.id, first.trail.id);
    }

    const explicit = validateTrail(root, { id: "Not A Slug", title: "Fine", steps }, graph);
    assert.ok(!explicit.ok);
    if (!explicit.ok) {
      assert.strictEqual(explicit.errors.length, 1);
      assert.ok(explicit.errors[0].includes('id "Not A Slug"') && /omit/i.test(explicit.errors[0]), explicit.errors[0]);
    }
    const untitled = validateTrail(root, { steps }, graph);
    assert.ok(!untitled.ok);
    if (!untitled.ok) {
      assert.deepStrictEqual(untitled.errors, ["title is required."], "no advice to omit an id that was not sent");
    }
    const long = validateTrail(root, { title: "ب".repeat(200).slice(0, 120), steps }, graph);
    assert.ok(long.ok && [...long.trail.id].length === 64);
  });

  // ---- 6f: atomic write ----

  test("replaces the file in one step: a reader of the old file never sees a partial write", () => {
    saveTrail(root, { title: "First", steps }, graph);
    const before = fs.readFileSync(file, "utf8");
    // A second name for the same inode stands in for a reader that opened the file before the save.
    const held = path.join(base, "held-open.json");
    fs.linkSync(file, held);
    const inode = fs.statSync(file).ino;

    saveTrail(root, { title: "Second", steps }, graph);

    assert.strictEqual(fs.readFileSync(held, "utf8"), before, "the old file was not written in place");
    assert.notStrictEqual(fs.statSync(file).ino, inode, "the new content arrived by rename");
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(file, "utf8")).trails.map((trail: { id: string }) => trail.id), ["first", "second"]);
    assert.deepStrictEqual(fs.readdirSync(path.dirname(file)), ["trails.json"], "no temporary or lock file is left behind");
  });

  test("a failed write leaves the old file and no temporary file", () => {
    saveTrail(root, { title: "First", steps }, graph);
    const before = fs.readFileSync(file, "utf8");
    const directory = path.dirname(file);
    fs.chmodSync(directory, 0o555);
    try {
      if (process.getuid?.() === 0) {
        return; // root ignores directory permissions
      }
      assert.throws(() => saveTrail(root, { title: "Second", steps }, graph));
    } finally {
      fs.chmodSync(directory, 0o755);
    }
    assert.strictEqual(fs.readFileSync(file, "utf8"), before);
    assert.deepStrictEqual(fs.readdirSync(directory), ["trails.json"]);
  });
});
