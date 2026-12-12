import * as crypto from "crypto";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { resolveRoutes } from "./route-paths.js";
import {
  TRAIL_STEP_KINDS,
  type Trail,
  type TrailFile,
  type TrailGraph,
  type TrailStep,
  type TrailWithIssues,
} from "./types.js";

/** Trails an AI agent worked out live in the project, so they can be committed and shared with the team. */
export const TRAILS_FILE = ".flutter-config-manager/trails.json";

const MAX_TRAILS = 100;
const MAX_STEPS = 80;
const MAX_BRANCHES = 6;
const MAX_FILE_BYTES = 2 * 1024 * 1024;
const MAX_ID_LENGTH = 64;
const TRAILS_DIRECTORY = TRAILS_FILE.split("/")[0];
/** How long a save waits for another writer, and after how long a lock whose owner cannot be checked is taken over. */
const LOCK_WAIT_MS = 5000;
const LOCK_STALE_MS = 30000;
const MAX_REPORTED_ENTRIES = 5;
const STEP_ID = /^[A-Za-z0-9_-]{1,40}$/;

export type TrailValidation =
  /** `idDerived`: the caller passed no id, so `trail.id` was derived from the title. */
  | { ok: true; trail: Trail; warnings: string[]; idDerived?: boolean }
  | { ok: false; errors: string[] };

export function trailsFilePath(root: string): string {
  return path.join(root, ...TRAILS_FILE.split("/"));
}

/** Lowercase letters and digits of any script, joined by "-": `Pay with LyPay!` gives `pay-with-lypay`. */
export function slugify(value: string): string {
  const slug = value
    .normalize("NFKC")
    .toLowerCase()
    .normalize("NFKC")
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "");
  // Counted in code points, so a character outside the basic plane is never cut in half.
  return [...slug].slice(0, MAX_ID_LENGTH).join("").replace(/-+$/g, "");
}

function isTrailId(value: string): boolean {
  return value.length > 0 && slugify(value) === value;
}

/** The id for a trail saved without one: the slug of its title, or a short hash when the title has no letter or digit. */
export function deriveTrailId(title: string): string {
  return slugify(title) || `trail-${crypto.createHash("sha1").update(title.normalize("NFKC")).digest("hex").slice(0, 8)}`;
}

function text(value: unknown, field: string, limit: number, errors: string[], required = false): string | undefined {
  if (value === undefined || value === null || value === "") {
    if (required) {
      errors.push(`${field} is required.`);
    }
    return undefined;
  }
  if (typeof value !== "string") {
    errors.push(`${field} must be a string.`);
    return undefined;
  }
  const trimmed = value.trim();
  if (trimmed.length > limit) {
    errors.push(`${field} is longer than ${limit} characters.`);
    return undefined;
  }
  if (required && !trimmed) {
    errors.push(`${field} is required.`);
  }
  return trimmed || undefined;
}

/** A project-relative path inside the project, or undefined when it escapes it or does not exist. */
function projectFile(root: string, value: string): string | undefined {
  const normalized = value.replace(/\\/g, "/").replace(/^\.\//, "");
  if (!normalized || normalized.startsWith("/") || /^[A-Za-z]:/.test(normalized) || normalized.split("/").includes("..")) {
    return undefined;
  }
  const absolute = path.resolve(root, normalized);
  const rootWithSeparator = `${path.resolve(root)}${path.sep}`;
  return absolute.startsWith(rootWithSeparator) && fs.existsSync(absolute) ? normalized : undefined;
}

function validateStep(raw: unknown, index: number, root: string, graph: TrailGraph, errors: string[], warnings: string[]): TrailStep | undefined {
  const label = `steps[${index}]`;
  if (!raw || typeof raw !== "object") {
    errors.push(`${label} must be an object.`);
    return undefined;
  }
  const input = raw as Record<string, unknown>;
  const stepErrors: string[] = [];
  const id = typeof input.id === "string" && input.id.trim() ? input.id.trim() : `s${index + 1}`;
  if (!STEP_ID.test(id)) {
    stepErrors.push(`${label}.id "${id}" may only contain letters, digits, "-" and "_" (max 40).`);
  }
  const title = text(input.title, `${label}.title`, 160, stepErrors, true);
  const kind = input.kind;
  if (typeof kind !== "string" || !TRAIL_STEP_KINDS.includes(kind as TrailStep["kind"])) {
    stepErrors.push(`${label}.kind must be one of ${TRAIL_STEP_KINDS.join(", ")}.`);
  }
  const step: TrailStep = { id, title: title ?? "", kind: kind as TrailStep["kind"] };

  if (input.route !== undefined && input.route !== null && input.route !== "") {
    if (typeof input.route !== "string") {
      stepErrors.push(`${label}.route must be a route id string.`);
    } else if (graph.routes.some((route) => route.id === input.route)) {
      step.route = input.route;
    } else {
      const matches = resolveRoutes(graph, input.route);
      if (matches.length === 1) {
        step.route = matches[0].id;
        warnings.push(`${label}.route "${input.route}" was matched to "${matches[0].id}".`);
      } else {
        const hint = matches.length ? ` Did you mean: ${matches.map((route) => route.id).join(", ")}?` : " Run scan_routes for the list of route ids.";
        stepErrors.push(`${label}.route "${input.route}" is not a route in the graph.${hint}`);
      }
    }
  }
  if (input.source !== undefined && input.source !== null) {
    const source = input.source as Record<string, unknown>;
    if (typeof source !== "object" || typeof source.path !== "string") {
      stepErrors.push(`${label}.source must be { path, line? }.`);
    } else {
      const file = projectFile(root, source.path);
      if (!file) {
        stepErrors.push(`${label}.source.path "${source.path}" is not an existing file inside the project (use a project-relative path).`);
      } else {
        const line = typeof source.line === "number" && Number.isInteger(source.line) && source.line > 0 ? source.line : undefined;
        step.source = line ? { path: file, line } : { path: file };
      }
    }
  }
  const condition = text(input.condition, `${label}.condition`, 300, stepErrors);
  if (condition) {
    step.condition = condition;
  }
  const note = text(input.note, `${label}.note`, 600, stepErrors);
  if (note) {
    step.note = note;
  }
  if (input.optional !== undefined) {
    if (typeof input.optional !== "boolean") {
      stepErrors.push(`${label}.optional must be a boolean.`);
    } else if (input.optional) {
      step.optional = true;
    }
  }
  if (input.branches !== undefined && input.branches !== null) {
    if (!Array.isArray(input.branches) || input.branches.length > MAX_BRANCHES) {
      stepErrors.push(`${label}.branches must be an array of at most ${MAX_BRANCHES} items.`);
    } else {
      const branches: NonNullable<TrailStep["branches"]> = [];
      input.branches.forEach((branch: unknown, branchIndex: number) => {
        const item = branch as Record<string, unknown>;
        const branchLabel = text(item?.label, `${label}.branches[${branchIndex}].label`, 120, stepErrors, true);
        const to = typeof item?.to === "string" ? item.to.trim() : "";
        if (!to) {
          stepErrors.push(`${label}.branches[${branchIndex}].to is required.`);
        } else if (branchLabel) {
          branches.push({ label: branchLabel, to });
        }
      });
      if (branches.length) {
        step.branches = branches;
      }
    }
  }
  // The partly valid step is still returned so cross-step checks (duplicate ids, branch targets) report in the same pass.
  errors.push(...stepErrors);
  return step;
}

export function validateTrail(root: string, input: unknown, graph: TrailGraph): TrailValidation {
  const errors: string[] = [];
  const warnings: string[] = [];
  if (!input || typeof input !== "object") {
    return { ok: false, errors: ["The trail must be an object."] };
  }
  const raw = input as Record<string, unknown>;
  const title = text(raw.title, "title", 120, errors, true);
  const goal = text(raw.goal, "goal", 500, errors);
  const summary = text(raw.summary, "summary", 1000, errors);
  let id = "";
  if (raw.id !== undefined && raw.id !== null && typeof raw.id !== "string") {
    errors.push("id must be a string.");
  } else if (typeof raw.id === "string" && raw.id.trim()) {
    const given = raw.id.trim();
    if (isTrailId(given)) {
      id = given;
    } else {
      errors.push(`id "${given}" must be lowercase letters and digits (of any script) separated by "-", at most ${MAX_ID_LENGTH} characters. Omit it to derive one from the title.`);
    }
  } else if (title) {
    // Without a title there is nothing to derive from; "title is required" already says what to fix.
    id = deriveTrailId(title);
  }
  if (!Array.isArray(raw.steps) || raw.steps.length === 0) {
    errors.push("steps must be a non-empty array.");
    return { ok: false, errors };
  }
  if (raw.steps.length > MAX_STEPS) {
    errors.push(`A trail can have at most ${MAX_STEPS} steps.`);
    return { ok: false, errors };
  }
  const steps: TrailStep[] = [];
  raw.steps.forEach((step: unknown, index: number) => {
    const validated = validateStep(step, index, root, graph, errors, warnings);
    if (validated) {
      steps.push(validated);
    }
  });
  const seen = new Set<string>();
  for (const step of steps) {
    if (seen.has(step.id)) {
      errors.push(`Step id "${step.id}" is used twice.`);
    }
    seen.add(step.id);
  }
  for (const step of steps) {
    for (const branch of step.branches ?? []) {
      if (!seen.has(branch.to)) {
        errors.push(`Step "${step.id}" branches to "${branch.to}", which is not a step of this trail.`);
      }
    }
  }
  if (errors.length) {
    return { ok: false, errors };
  }
  const derived = !(typeof raw.id === "string" && raw.id.trim());
  return {
    ok: true,
    warnings,
    trail: { id, title: title!, goal, summary, steps, updatedAt: new Date().toISOString() },
    ...(derived ? { idDerived: true } : {}),
  };
}

export interface InvalidTrailEntry {
  /** Position in the file's `trails` array. */
  index: number;
  /** The entry's id, when it has a well-formed one. */
  id?: string;
  /** What is wrong with it. Never quotes a value from the file. */
  reason: string;
}

export interface TrailFileReport {
  file: string;
  trails: Trail[];
  /** Entries of the file that are not trails. They are listed, never loaded, and block every write until fixed by hand. */
  invalid: InvalidTrailEntry[];
}

export interface TrailStoreOptions {
  /** How long to wait for another writer's lock before giving up. */
  lockWaitMs?: number;
  /** Age after which a lock whose owner cannot be checked is taken over. */
  lockStaleMs?: number;
}

interface TrailDocument {
  /** The parsed file as it is, so keys this code does not know are written back untouched. */
  raw: Record<string, unknown>;
  entries: unknown[];
  trails: Trail[];
  invalid: InvalidTrailEntry[];
}

function isInside(parent: string, child: string): boolean {
  const relative = path.relative(parent, child);
  return relative !== "" && !relative.startsWith("..") && !path.isAbsolute(relative);
}

function errorCode(error: unknown): string | undefined {
  return typeof error === "object" && error !== null && "code" in error ? String((error as { code: unknown }).code) : undefined;
}

/**
 * The absolute path of the trails file, after checking that neither it nor its directory leads out of the project
 * through a symbolic link: a read would disclose, and a write would change, a file that is not the project's.
 */
function guardedTrailsFile(root: string): string {
  let realRoot = path.resolve(root);
  try {
    realRoot = fs.realpathSync(realRoot);
  } catch (error) {
    if (errorCode(error) !== "ENOENT") {
      throw new Error(`The project folder could not be resolved (${errorCode(error) ?? "unknown error"}).`);
    }
  }
  const directory = path.join(realRoot, TRAILS_DIRECTORY);
  const file = path.join(realRoot, ...TRAILS_FILE.split("/"));
  for (const [label, target] of [[TRAILS_DIRECTORY, directory], [TRAILS_FILE, file]]) {
    let real: string;
    try {
      real = fs.realpathSync(target);
    } catch (error) {
      if (errorCode(error) !== "ENOENT") {
        throw new Error(`${label} could not be resolved (${errorCode(error) ?? "unknown error"}); refusing to read or write it.`);
      }
      if (fs.lstatSync(target, { throwIfNoEntry: false })?.isSymbolicLink()) {
        throw new Error(`${label} is a symbolic link that points nowhere; refusing to read or write it.`);
      }
      break;
    }
    if (!isInside(realRoot, real)) {
      throw new Error(`${label} is a symbolic link to a location outside the project; refusing to read or write it.`);
    }
  }
  return file;
}

function stepProblem(step: unknown): string | undefined {
  if (!step || typeof step !== "object" || Array.isArray(step)) {
    return "is not an object";
  }
  const raw = step as Record<string, unknown>;
  if (typeof raw.id !== "string" || !raw.id) {
    return "has no id";
  }
  if (typeof raw.title !== "string") {
    return "title must be a string";
  }
  if (typeof raw.kind !== "string" || !TRAIL_STEP_KINDS.includes(raw.kind as TrailStep["kind"])) {
    return `kind must be one of ${TRAIL_STEP_KINDS.join(", ")}`;
  }
  for (const key of ["route", "condition", "note"]) {
    if (raw[key] !== undefined && typeof raw[key] !== "string") {
      return `${key} must be a string`;
    }
  }
  if (raw.optional !== undefined && typeof raw.optional !== "boolean") {
    return "optional must be a boolean";
  }
  if (raw.source !== undefined) {
    const source = raw.source as Record<string, unknown> | null;
    if (!source || typeof source !== "object" || typeof source.path !== "string" || (source.line !== undefined && typeof source.line !== "number")) {
      return "source must be { path, line? }";
    }
  }
  if (raw.branches !== undefined) {
    const valid = Array.isArray(raw.branches) && raw.branches.every((branch: unknown) =>
      !!branch && typeof branch === "object" &&
      typeof (branch as Record<string, unknown>).label === "string" &&
      typeof (branch as Record<string, unknown>).to === "string");
    if (!valid) {
      return "branches must be an array of { label, to }";
    }
  }
  return undefined;
}

/** Why a stored entry cannot be used as a trail: everything the readers of a trail dereference is checked here. */
function entryProblem(entry: unknown): string | undefined {
  if (entry === null) {
    return "is null, not a trail object";
  }
  if (typeof entry !== "object" || Array.isArray(entry)) {
    return `is ${Array.isArray(entry) ? "an array" : `a ${typeof entry}`}, not a trail object`;
  }
  const raw = entry as Record<string, unknown>;
  if (typeof raw.id !== "string" || !raw.id.trim()) {
    return "has no id (a non-empty string)";
  }
  if (typeof raw.title !== "string") {
    return "title must be a string";
  }
  for (const key of ["goal", "summary", "updatedAt"]) {
    if (raw[key] !== undefined && typeof raw[key] !== "string") {
      return `${key} must be a string`;
    }
  }
  if (!Array.isArray(raw.steps) || raw.steps.length === 0) {
    return "steps must be a non-empty array";
  }
  for (let index = 0; index < raw.steps.length; index++) {
    const problem = stepProblem(raw.steps[index]);
    if (problem) {
      return `steps[${index}] ${problem}`;
    }
  }
  return undefined;
}

/** Where a JSON syntax error is, worked out from the parser's position; the parser's own message quotes the text. */
function jsonErrorPlace(error: unknown, content: string): string {
  const position = /position (\d+)/.exec(error instanceof Error ? error.message : "");
  if (!position) {
    return "the parser gave no position";
  }
  const before = content.slice(0, Number(position[1]));
  const line = before.split("\n").length;
  return `line ${line}, column ${before.length - before.lastIndexOf("\n")}`;
}

function loadDocument(root: string): TrailDocument {
  const file = guardedTrailsFile(root);
  const stat = fs.statSync(file, { throwIfNoEntry: false });
  if (!stat) {
    return { raw: { version: 1 }, entries: [], trails: [], invalid: [] };
  }
  if (!stat.isFile()) {
    throw new Error(`${TRAILS_FILE} is not a regular file; refusing to read it.`);
  }
  if (stat.size > MAX_FILE_BYTES) {
    throw new Error(`${TRAILS_FILE} is larger than ${MAX_FILE_BYTES / 1024 / 1024} MB; refusing to read it.`);
  }
  const content = fs.readFileSync(file, "utf8");
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch (error) {
    throw new Error(`${TRAILS_FILE} is not valid JSON (${jsonErrorPlace(error, content)}). Fix or delete it; it was left untouched.`);
  }
  const data = parsed as Record<string, unknown> | null;
  if (!data || typeof data !== "object" || Array.isArray(data) || data.version !== 1 || !Array.isArray(data.trails)) {
    throw new Error(`${TRAILS_FILE} has an unsupported format (expected { "version": 1, "trails": [] }). It was left untouched.`);
  }
  const trails: Trail[] = [];
  const invalid: InvalidTrailEntry[] = [];
  const firstIndex = new Map<string, number>();
  data.trails.forEach((entry: unknown, index: number) => {
    let reason = entryProblem(entry);
    const id = reason ? undefined : (entry as Trail).id;
    if (id !== undefined) {
      const earlier = firstIndex.get(id);
      if (earlier !== undefined) {
        reason = `has the same id as trails[${earlier}] (duplicate)`;
      } else {
        firstIndex.set(id, index);
      }
    }
    if (!reason) {
      trails.push(entry as Trail);
      return;
    }
    const problem: InvalidTrailEntry = { index, reason };
    const rawId = entry && typeof entry === "object" ? (entry as Record<string, unknown>).id : undefined;
    if (typeof rawId === "string" && isTrailId(rawId)) {
      problem.id = rawId;
    }
    invalid.push(problem);
  });
  return { raw: data, entries: data.trails, trails, invalid };
}

/** One sentence naming the entries of the file that are not trails, by position and reason. */
export function describeInvalidEntries(invalid: InvalidTrailEntry[]): string {
  const shown = invalid.slice(0, MAX_REPORTED_ENTRIES).map((entry) => `trails[${entry.index}]${entry.id ? ` ("${entry.id}")` : ""} ${entry.reason}`);
  const more = invalid.length > MAX_REPORTED_ENTRIES ? `; and ${invalid.length - MAX_REPORTED_ENTRIES} more` : "";
  return `${TRAILS_FILE} has ${invalid.length === 1 ? "an entry that is not a valid trail" : `${invalid.length} entries that are not valid trails`}: ${shown.join("; ")}${more}.`;
}

/** A write would have to either keep entries nobody can read or drop them; it does neither. */
function refuseInvalid(document: TrailDocument, action: "saved" | "deleted"): void {
  if (document.invalid.length) {
    throw new Error(`The trail was not ${action}: ${describeInvalidEntries(document.invalid)} Fix or remove ${document.invalid.length === 1 ? "it" : "them"} by hand first; the file was left untouched.`);
  }
}

/** The trails of the project and the entries of the file that are not trails. Throws when the file cannot be read at all. */
export function inspectTrails(root: string): TrailFileReport {
  const document = loadDocument(root);
  return { file: TRAILS_FILE, trails: document.trails, invalid: document.invalid };
}

export function readTrailFile(root: string): TrailFile {
  return { version: 1, trails: loadDocument(root).trails };
}

export function readTrails(root: string): Trail[] {
  return loadDocument(root).trails;
}

function sleep(milliseconds: number): void {
  try {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, milliseconds);
  } catch {
    for (const end = Date.now() + milliseconds; Date.now() < end;) {
      // Where blocking waits are not allowed, spin: the waits are a few milliseconds.
    }
  }
}

function processIsGone(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return false;
  } catch (error) {
    // EPERM: the process exists and belongs to someone else.
    return errorCode(error) === "ESRCH";
  }
}

interface LockOwner {
  pid?: number;
  ageMs: number;
  gone: boolean;
  /** Identity of the file that was judged: a takeover removes the lock only while it is still this file. */
  ino: number;
  content: string;
}

/** Who holds the lock, or undefined when it vanished in the meantime. */
function lockOwner(lock: string): LockOwner | undefined {
  let content: string;
  let stat: fs.Stats;
  try {
    stat = fs.statSync(lock);
    content = fs.readFileSync(lock, "utf8");
  } catch (error) {
    if (errorCode(error) === "ENOENT") {
      return undefined;
    }
    throw error;
  }
  const owner: LockOwner = { ageMs: Date.now() - stat.mtimeMs, gone: false, ino: stat.ino, content };
  try {
    const data = JSON.parse(content) as { pid?: unknown; host?: unknown; token?: unknown };
    if (typeof data.pid === "number" && Number.isInteger(data.pid) && data.pid > 0) {
      owner.pid = data.pid;
      owner.gone = data.host === os.hostname() && processIsGone(data.pid);
    }
    // A lock of this very code that it no longer holds (it waits for the lock now, so it holds none): a waiter moved it
    // aside by mistake and put it back after it was released. Its owner is alive and would wait for itself.
    if (typeof data.token === "string" && issuedTokens.includes(data.token)) {
      owner.gone = true;
    }
  } catch {
    // Just created and not written yet, or not ours to read: only its age can be judged.
  }
  return owner;
}

/** Tokens of the last locks this module created; none of them is held while it waits for a lock. */
const issuedTokens: string[] = [];
const MAX_ISSUED_TOKENS = 32;

/** Thrown when the lock no longer carries this writer's token: another process took it over. */
class LockLostError extends Error {}

function lockToken(lock: string): string | undefined {
  try {
    const data = JSON.parse(fs.readFileSync(lock, "utf8")) as { token?: unknown };
    return typeof data.token === "string" ? data.token : undefined;
  } catch {
    return undefined;
  }
}

/** Gives a lock that was moved aside by mistake back to its owner, unless a new lock took its place. */
function putBack(moved: string, lock: string): void {
  try {
    // A hard link fails when the name exists, so a lock created meanwhile is never overwritten.
    fs.linkSync(moved, lock);
  } catch (error) {
    if (errorCode(error) !== "EEXIST" && !fs.existsSync(lock)) {
      try {
        fs.renameSync(moved, lock);
        return;
      } catch {
        // Fall through: the moved lock is removed and its owner notices before it writes.
      }
    }
  }
  fs.rmSync(moved, { force: true });
}

/**
 * Removes a stale lock. It is first renamed to a name of this process, so only one of several waiting processes gets
 * it; what was renamed is then checked to be the very file judged stale. A lock another waiter created in between
 * (after removing the stale one first) is put back.
 */
function takeOver(lock: string, owner: LockOwner): void {
  const moved = `${lock}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.stale`;
  try {
    fs.renameSync(lock, moved);
  } catch {
    return; // Another process took it over first.
  }
  let same = false;
  try {
    same = fs.statSync(moved).ino === owner.ino && fs.readFileSync(moved, "utf8") === owner.content;
  } catch {
    same = false;
  }
  if (same) {
    fs.rmSync(moved, { force: true });
  } else {
    putBack(moved, lock);
  }
}

/** Removes the lock only while it carries `token`; a lock someone else holds by now is left alone. */
function releaseLock(lock: string, token: string): void {
  for (let attempt = 0; attempt < 3; attempt++) {
    if (!fs.existsSync(lock)) {
      // A waiter may have moved it aside by mistake and be about to put it back.
      sleep(4);
      continue;
    }
    if (lockToken(lock) !== token) {
      return;
    }
    const moved = `${lock}.${token}.release`;
    try {
      fs.renameSync(lock, moved);
    } catch {
      continue;
    }
    if (lockToken(moved) === token) {
      fs.rmSync(moved, { force: true });
      return;
    }
    putBack(moved, lock);
    return;
  }
}

function acquireLock(lock: string, lockName: string, deadline: number, staleMs: number): string {
  let takeovers = 0;
  for (;;) {
    let descriptor: number;
    try {
      descriptor = fs.openSync(lock, "wx");
    } catch (error) {
      if (errorCode(error) !== "EEXIST") {
        throw new Error(`Could not create the lock file ${lockName} (${errorCode(error) ?? "unknown error"}); nothing was written.`);
      }
      const owner = lockOwner(lock);
      if (owner && (owner.gone || owner.ageMs > staleMs) && takeovers < 3) {
        // Tried a few times only: a lock that cannot be removed must end in the error below, not in an endless loop.
        takeovers++;
        takeOver(lock, owner);
      } else if (Date.now() >= deadline) {
        throw new Error(`${TRAILS_FILE} is locked by another process${owner?.pid ? ` (pid ${owner.pid})` : ""}: the lock file ${lockName} exists. Nothing was written; try again, or delete the lock file if no such process is running.`);
      } else if (owner) {
        sleep(8 + Math.floor(Math.random() * 24));
      }
      continue;
    }
    const token = crypto.randomBytes(12).toString("hex");
    issuedTokens.push(token);
    if (issuedTokens.length > MAX_ISSUED_TOKENS) {
      issuedTokens.shift();
    }
    try {
      fs.writeSync(descriptor, JSON.stringify({ pid: process.pid, host: os.hostname(), at: Date.now(), token }));
    } finally {
      fs.closeSync(descriptor);
    }
    return token;
  }
}

/** Throws `LockLostError` unless the lock still carries `token`. */
type LockCheck = () => void;

const MAX_LOCK_ATTEMPTS = 5;

/**
 * Runs `action` while holding `trails.json.lock`, created with O_EXCL so only one process can hold it. The lock names
 * its owner and carries a token of its own. A lock whose owner died, or that is older than the stale limit, is taken
 * over; a live owner is waited for, for a bounded time. `action` gets a check to call around its write: when the lock
 * was taken from it, it throws, the lock is acquired again and `action` runs again from the start (it reads the file
 * anew, so a save or delete is simply repeated). Only a lock that still carries this call's token is released.
 */
function withTrailsLock<T>(file: string, options: TrailStoreOptions, action: (check: LockCheck) => T): T {
  const lock = `${file}.lock`;
  const lockName = `${TRAILS_FILE}.lock`;
  const staleMs = options.lockStaleMs ?? LOCK_STALE_MS;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  for (let attempt = 1; ; attempt++) {
    const token = acquireLock(lock, lockName, Date.now() + (options.lockWaitMs ?? LOCK_WAIT_MS), staleMs);
    try {
      return action(() => {
        if (lockToken(lock) !== token) {
          throw new LockLostError();
        }
      });
    } catch (error) {
      if (!(error instanceof LockLostError)) {
        throw error;
      }
      if (attempt >= MAX_LOCK_ATTEMPTS) {
        throw new Error(`Another process took over the lock file ${lockName} while this change was being written, ${attempt} times in a row. The change may not be in ${TRAILS_FILE}; check it and try again.`);
      }
    } finally {
      releaseLock(lock, token);
    }
  }
}

/** Writes the whole file to a temporary name of its own and renames it over the old one, so readers see old or new, never half. */
function writeDocument(file: string, document: TrailDocument, entries: unknown[], check: LockCheck): void {
  const temporary = `${file}.${process.pid}.${crypto.randomBytes(6).toString("hex")}.tmp`;
  const content = `${JSON.stringify({ ...document.raw, version: 1, trails: entries }, null, 2)}\n`;
  try {
    const descriptor = fs.openSync(temporary, "wx");
    try {
      fs.writeFileSync(descriptor, content, "utf8");
      fs.fsyncSync(descriptor);
    } finally {
      fs.closeSync(descriptor);
    }
    // A writer whose lock was taken over must not replace the file: another writer may have read it already.
    check();
    fs.renameSync(temporary, file);
  } catch (error) {
    fs.rmSync(temporary, { force: true });
    throw error;
  }
  // Taken over during the rename: the other writer may have read the file before it and will write without this
  // change, so the caller does it again.
  check();
}

export interface SaveTrailResult {
  trail: Trail;
  created: boolean;
  warnings: string[];
  file: string;
  /**
   * Set when the trail was saved under another id than the one derived from its title, because a saved trail with a
   * different title already has that id. `wanted` is the derived id.
   */
  idChanged?: { wanted: string; reason: string };
}

/** Keys of a trail and of a step that the schema defines; every other key of a stored entry is the user's own. */
const TRAIL_KEYS = new Set(["id", "title", "goal", "summary", "steps", "updatedAt"]);
const STEP_KEYS = new Set(["id", "title", "kind", "route", "source", "condition", "optional", "note", "branches"]);

function unknownKeys(value: unknown, known: Set<string>): Record<string, unknown> {
  const kept: Record<string, unknown> = {};
  if (value && typeof value === "object" && !Array.isArray(value)) {
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      if (!known.has(key)) {
        kept[key] = item;
      }
    }
  }
  return kept;
}

/**
 * The entry that replaces `previous`: everything the schema knows comes from the new trail, and the keys it does not
 * know are kept, for the trail and for each step the new trail has under the same id.
 */
function replacementEntry(previous: unknown, trail: Trail): Record<string, unknown> {
  const oldSteps = new Map<string, unknown>();
  const previousSteps = (previous as { steps?: unknown }).steps;
  for (const step of Array.isArray(previousSteps) ? previousSteps : []) {
    const id = (step as { id?: unknown } | null)?.id;
    if (typeof id === "string") {
      oldSteps.set(id, step);
    }
  }
  return {
    ...trail,
    steps: trail.steps.map((step) => ({ ...step, ...unknownKeys(oldSteps.get(step.id), STEP_KEYS) })),
    ...unknownKeys(previous, TRAIL_KEYS),
  };
}

/** `base` with `-n` appended, cut so that the whole stays a valid id. */
function suffixedId(base: string, n: number): string {
  const suffix = `-${n}`;
  return `${[...base].slice(0, MAX_ID_LENGTH - suffix.length).join("").replace(/-+$/g, "")}${suffix}`;
}

/**
 * Where a trail saved without an id goes. Its derived id when that is free or holds a trail with the same title (exact
 * comparison); otherwise the derived id with the lowest free `-n` suffix, unless a trail of the same title already
 * lives under one of those, which it then replaces.
 */
function placeDerivedId(trails: Trail[], wanted: string, title: string): { id: string; changed: boolean } {
  const byId = new Map(trails.map((trail) => [trail.id, trail]));
  const candidates = [wanted];
  for (let n = 2; n <= MAX_TRAILS + 1; n++) {
    candidates.push(suffixedId(wanted, n));
  }
  const own = candidates.find((id) => byId.get(id)?.title === title);
  if (own !== undefined) {
    // Its own trail, saved earlier: it keeps the id it has, which is no news.
    return { id: own, changed: false };
  }
  const free = candidates.find((id) => !byId.has(id)) ?? candidates[candidates.length - 1];
  return { id: free, changed: free !== wanted };
}

export function saveTrail(root: string, input: unknown, graph: TrailGraph, options: TrailStoreOptions = {}): SaveTrailResult {
  const validation = validateTrail(root, input, graph);
  if (!validation.ok) {
    throw new Error(`The trail was not saved:\n- ${validation.errors.join("\n- ")}`);
  }
  const file = guardedTrailsFile(root);
  // When a write was taken over and is repeated, what the first write found decides `created`.
  let firstCreated: boolean | undefined;
  return withTrailsLock(file, options, (check) => {
    // Read inside the lock: another process may have saved since this call started.
    const document = loadDocument(root);
    refuseInvalid(document, "saved");
    const trail: Trail = { ...validation.trail };
    const warnings = [...validation.warnings];
    let idChanged: SaveTrailResult["idChanged"];
    if (validation.idDerived) {
      const placed = placeDerivedId(document.trails, trail.id, trail.title);
      if (placed.changed) {
        const holder = document.trails.find((candidate) => candidate.id === trail.id);
        const reason = `the trail "${trail.id}" already exists with another title${holder ? ` ("${holder.title}")` : ""}; the ids of both are derived from their titles.`;
        idChanged = { wanted: trail.id, reason };
        warnings.push(`Saved as "${placed.id}", not "${trail.id}": ${reason} Pass id: "${placed.id}" to replace this trail later.`);
      }
      trail.id = placed.id;
    }
    const entries = [...document.entries];
    const index = document.entries.findIndex((entry) => (entry as Trail).id === trail.id);
    if (index < 0 && entries.length >= MAX_TRAILS) {
      throw new Error(`A project can hold at most ${MAX_TRAILS} trails; delete one first.`);
    }
    if (index >= 0) {
      entries[index] = replacementEntry(entries[index], trail);
    } else {
      entries.push(trail);
    }
    firstCreated ??= index < 0;
    writeDocument(file, document, entries, check);
    const result: SaveTrailResult = { trail, created: firstCreated, warnings, file: TRAILS_FILE };
    if (idChanged) {
      result.idChanged = idChanged;
    }
    return result;
  });
}

export function deleteTrail(root: string, id: string, options: TrailStoreOptions = {}): boolean {
  const file = guardedTrailsFile(root);
  if (!fs.existsSync(file)) {
    return false;
  }
  let deletedBefore = false;
  return withTrailsLock(file, options, (check) => {
    const document = loadDocument(root);
    refuseInvalid(document, "deleted");
    const remaining = document.entries.filter((entry) => (entry as Trail).id !== id);
    if (remaining.length === document.entries.length) {
      return deletedBefore;
    }
    deletedBefore = true;
    writeDocument(file, document, remaining, check);
    return true;
  });
}

/** Marks what no longer matches the code: a route that was removed or renamed, a file that moved. */
export function annotateTrails(root: string, trails: Trail[], graph?: TrailGraph): TrailWithIssues[] {
  const routeIds = graph ? new Set(graph.routes.map((route) => route.id)) : undefined;
  return trails.map((trail) => {
    const issues: string[] = [];
    for (const step of trail.steps ?? []) {
      if (routeIds && step.route && !routeIds.has(step.route)) {
        issues.push(`Step "${step.title}" points at route ${step.route}, which no longer exists.`);
      }
      if (step.source && !projectFile(root, step.source.path)) {
        issues.push(`Step "${step.title}" points at ${step.source.path}, which no longer exists.`);
      }
    }
    return { ...trail, issues };
  });
}
