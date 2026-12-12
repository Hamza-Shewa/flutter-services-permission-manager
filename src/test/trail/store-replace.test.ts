import * as assert from "assert";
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

/** Two titles that differ only after the 64th character of their slug. */
const LONG_V1 = "Transfer money to a beneficiary from the main account using the quick transfer flow v1";
const LONG_V2 = "Transfer money to a beneficiary from the main account using the quick transfer flow v2";

suite("Trail store: ids and replacing", () => {
  let root: string;
  let file: string;
  const steps = (title: string): unknown[] => [{ title, kind: "screen", route: "/home" }];
  const stored = (): Array<Record<string, unknown>> => JSON.parse(fs.readFileSync(file, "utf8")).trails;

  setup(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "fcm-trail-replace-"));
    file = path.join(root, TRAILS_FILE);
  });

  teardown(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  test("two titles whose derived ids are equal are saved as two trails, and the second says its id was changed", () => {
    const first = saveTrail(root, { title: LONG_V1, steps: steps("one") }, graph);
    const second = saveTrail(root, { title: LONG_V2, steps: steps("two") }, graph);
    assert.strictEqual(first.created, true);
    assert.strictEqual(second.created, true, "the second title is a new trail, not a replacement");
    assert.notStrictEqual(second.trail.id, first.trail.id);
    assert.ok([...second.trail.id].length <= 64, second.trail.id);
    assert.ok(second.idChanged, "the result says the id was changed");
    assert.strictEqual(second.idChanged?.wanted, first.trail.id);
    assert.ok(second.warnings.some((warning) => warning.includes(first.trail.id) && warning.includes(second.trail.id)), second.warnings.join("\n"));
    assert.deepStrictEqual(readTrails(root).map((trail) => [trail.id, trail.title]), [[first.trail.id, LONG_V1], [second.trail.id, LONG_V2]]);
    assert.deepStrictEqual(stored().map((trail) => (trail.steps as Array<{ title: string }>)[0].title), ["one", "two"], "nothing was overwritten");
  });

  test("saving a title again without an id replaces its own trail, also when its id carries a suffix", () => {
    saveTrail(root, { title: LONG_V1, steps: steps("one") }, graph);
    const second = saveTrail(root, { title: LONG_V2, steps: steps("two") }, graph);
    const again = saveTrail(root, { title: LONG_V2, steps: steps("two, edited") }, graph);
    assert.strictEqual(again.created, false);
    assert.strictEqual(again.trail.id, second.trail.id);
    assert.strictEqual(again.idChanged, undefined, "the trail keeps the id it has");
    const sameAgain = saveTrail(root, { title: LONG_V1, steps: steps("one, edited") }, graph);
    assert.strictEqual(sameAgain.created, false);
    assert.deepStrictEqual(stored().map((trail) => (trail.steps as Array<{ title: string }>)[0].title), ["one, edited", "two, edited"]);
  });

  test("an id passed explicitly replaces that trail whatever its title", () => {
    const first = saveTrail(root, { title: LONG_V1, steps: steps("one") }, graph);
    const replaced = saveTrail(root, { id: first.trail.id, title: LONG_V2, steps: steps("two") }, graph);
    assert.strictEqual(replaced.created, false);
    assert.strictEqual(replaced.idChanged, undefined);
    assert.deepStrictEqual(readTrails(root).map((trail) => [trail.id, trail.title]), [[first.trail.id, LONG_V2]]);
  });

  test("a different title is compared exactly: a change of case is another trail", () => {
    saveTrail(root, { title: "Login", steps: steps("one") }, graph);
    const other = saveTrail(root, { title: "login", steps: steps("two") }, graph);
    assert.strictEqual(other.created, true);
    assert.strictEqual(other.trail.id, "login-2");
    assert.deepStrictEqual(readTrails(root).map((trail) => trail.id), ["login", "login-2"]);
  });

  test("replacing a trail keeps the keys of the entry and of its steps that the schema does not know", () => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({
      version: 1,
      trails: [{
        id: "login",
        title: "Login",
        goal: "old goal",
        owner: "alice",
        tags: ["a"],
        steps: [
          { id: "s1", title: "old", kind: "screen", extra: "keep", note: "old note" },
          { id: "gone", title: "removed", kind: "action", extra: "dropped with its step" },
        ],
        updatedAt: "2020-01-01",
      }],
    }), "utf8");
    saveTrail(root, { id: "login", title: "Login", steps: [{ id: "s1", title: "new", kind: "dialog" }, { id: "s2", title: "added", kind: "action" }] }, graph);
    const [entry] = stored();
    assert.strictEqual(entry.owner, "alice");
    assert.deepStrictEqual(entry.tags, ["a"]);
    assert.strictEqual(entry.goal, undefined, "a known key comes from the new trail, even when it is absent there");
    assert.notStrictEqual(entry.updatedAt, "2020-01-01");
    const savedSteps = entry.steps as Array<Record<string, unknown>>;
    assert.deepStrictEqual(savedSteps.map((step) => step.id), ["s1", "s2"]);
    assert.strictEqual(savedSteps[0].extra, "keep");
    assert.strictEqual(savedSteps[0].title, "new");
    assert.strictEqual(savedSteps[0].kind, "dialog");
    assert.strictEqual(savedSteps[0].note, undefined, "the old note is a known key and is not carried over");
    assert.strictEqual(savedSteps[1].extra, undefined);
    assert.deepStrictEqual(readTrails(root).map((trail) => trail.id), ["login"], "the entry is still a valid trail");
  });
});
