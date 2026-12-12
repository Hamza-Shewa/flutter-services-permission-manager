#!/usr/bin/env node
/**
 * Smoke test for the Flutter Config Manager MCP server.
 *
 * Connects an in-memory MCP client to the compiled server and exercises every
 * tool against the small fixture Flutter project, verifying the extension's
 * pure modules are reused correctly (permission add/remove, translation
 * discovery, locale creation). All flows exercised here are fully local — no
 * translation network calls.
 *
 * Run from the repo root:   node mcp-server/smoke-test.mjs
 */

import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';
import fs from 'node:fs';
import assert from 'node:assert';
import http from 'node:http';
import os from 'node:os';

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';

const here = dirname(fileURLToPath(import.meta.url)); // .../mcp-server
const repoRoot = resolve(here, '..');
const fixture = join(here, 'test-fixture');

// Import the compiled server factory (relative to this file).
const { createServer } = await import('./out/index.js');

const manifestPath = join(fixture, 'android', 'app', 'src', 'main', 'AndroidManifest.xml');
const plistPath = join(fixture, 'ios', 'Runner', 'Info.plist');
const frPath = join(fixture, 'lib', 'l10n', 'app_fr.arb');
const semanticsPath = join(fixture, 'lib', 'semantics_screen.dart');
const semanticsOriginal = `class LoginScreen {
  Object build() {
    return ElevatedButton(
      onPressed: () {},
      child: Text(strings.submitLabel),
    );
  }
}
`;

// Deterministic reset: remove anything the tools may have added so the test is
// idempotent regardless of prior state (no snapshotting of possibly-dirty files).
function resetFixture() {
  const manifest = fs.readFileSync(manifestPath, 'utf8');
  const cleanManifest = manifest
    .split('\n')
    .filter((l) => !/android\.permission\.(RECORD_AUDIO|READ_EXTERNAL_STORAGE|BLUETOOTH_SCAN)"|com\.google\.android\.gms\.permission\.AD_ID"/.test(l))
    .join('\n')
    .replace(' xmlns:tools="http://schemas.android.com/tools"', '');
  fs.writeFileSync(manifestPath, cleanManifest, 'utf8');

  const plist = fs.readFileSync(plistPath, 'utf8');
  const cleanPlist = plist
    .replace(/[\t ]*<key>NSMicrophoneUsageDescription<\/key>\n[\t ]*<string>[^<]*<\/string>\n?/g, '')
    .replace(/\n{3,}/g, '\n\n');
  fs.writeFileSync(plistPath, cleanPlist, 'utf8');

  if (fs.existsSync(frPath)) {
    fs.rmSync(frPath);
  }
  fs.writeFileSync(semanticsPath, semanticsOriginal, 'utf8');
}

let failures = 0;
function check(name, fn) {
  try {
    fn();
    console.log(`  \u2714 ${name}`);
  } catch (err) {
    failures++;
    console.error(`  \u2718 ${name}\n      ${err.message}`);
  }
}

resetFixture();

const server = createServer(fixture);
const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
const client = new Client({ name: 'smoke-client', version: '1.0.0' });

await server.server.connect(serverTransport);
await client.connect(clientTransport);

const tools = await client.listTools();
console.log(`\nRegistered ${tools.tools.length} tools:`);
for (const t of tools.tools) {
  console.log(`  - ${t.name}`);
}

// ---- get_project_info ------------------------------------------------------
const infoRes = await client.callTool({ name: 'get_project_info', arguments: {} });
const info = JSON.parse(infoRes.content[0].text);
check('get_project_info returns project name', () => {
  assert.strictEqual(info.projectName, 'mcp_test_app');
  assert.strictEqual(info.isFlutter, true);
  const kinds = info.files.map((f) => f.kind);
  assert.ok(kinds.includes('ANDROID_MANIFEST'), 'android manifest discovered');
  assert.ok(kinds.includes('IOS_PLIST'), 'ios plist discovered');
});

// ---- list_permissions ------------------------------------------------------
const listRes = await client.callTool({ name: 'list_permissions', arguments: {} });
const perms = JSON.parse(listRes.content[0].text);
check('list_permissions shows android + ios', () => {
  assert.ok(perms.android, 'android present');
  assert.ok(perms.ios, 'ios present');
  const androidNames = perms.android.permissions.map((p) => p.name);
  assert.ok(androidNames.includes('android.permission.CAMERA'));
  assert.ok(androidNames.includes('android.permission.INTERNET'));
  const iosNames = perms.ios.permissions.map((p) => p.permission);
  assert.ok(iosNames.includes('NSCameraUsageDescription'));
});

// ---- list_services --------------------------------------------------------
const servicesRes = await client.callTool({ name: 'list_services', arguments: {} });
const services = JSON.parse(servicesRes.content[0].text);
check('list_services exposes current runtime and manual setup metadata', () => {
  const oneSignal = services.find((service) => service.id === 'onesignal');
  const twitter = services.find((service) => service.id === 'twitter');
  assert.ok(oneSignal.dartConstants.some((constant) => constant.name === 'oneSignalAppId'));
  assert.ok(oneSignal.setupNotes.length > 0);
  assert.ok(twitter.fields.some((field) => field.id === 'callbackScheme'));
  assert.ok(!twitter.fields.some((field) => field.id === 'consumerSecret'));
});

// ---- add_permission (android) ----------------------------------------------
const addRes = await client.callTool({
  name: 'add_permission',
  arguments: { platform: 'android', name: 'RECORD_AUDIO' },
});
const add = JSON.parse(addRes.content[0].text);
check('add_permission (android) writes manifest', () => {
  assert.strictEqual(add.ok, true);
  const content = fs.readFileSync(manifestPath, 'utf8');
  assert.ok(content.includes('android.permission.RECORD_AUDIO'));
});

// ---- add_permission (ios) ---------------------------------------------------
const addIosRes = await client.callTool({
  name: 'add_permission',
  arguments: { platform: 'ios', name: 'NSMicrophoneUsageDescription', value: 'Needs mic.' },
});
const addIos = JSON.parse(addIosRes.content[0].text);
check('add_permission (ios) writes plist', () => {
  assert.strictEqual(addIos.ok, true);
  const content = fs.readFileSync(plistPath, 'utf8');
  assert.ok(content.includes('NSMicrophoneUsageDescription'));
  assert.ok(content.includes('Needs mic.'));
});

// ---- remove_permission (android) -------------------------------------------
const rmRes = await client.callTool({
  name: 'remove_permission',
  arguments: { platform: 'android', name: 'android.permission.RECORD_AUDIO' },
});
const rm = JSON.parse(rmRes.content[0].text);
check('remove_permission (android) removes from manifest', () => {
  assert.strictEqual(rm.ok, true);
  const content = fs.readFileSync(manifestPath, 'utf8');
  assert.ok(!content.includes('android.permission.RECORD_AUDIO'));
});

// ---- SDK-gated variants and merger removals --------------------------------
const variantRes = await client.callTool({
  name: 'add_permission',
  arguments: { platform: 'android', name: 'READ_EXTERNAL_STORAGE', maxSdkVersion: 32 },
});
const variant = JSON.parse(variantRes.content[0].text);
const flagRes = await client.callTool({
  name: 'add_permission',
  arguments: { platform: 'android', name: 'BLUETOOTH_SCAN', usesPermissionFlags: 'neverForLocation' },
});
const adIdRes = await client.callTool({
  name: 'add_permission',
  arguments: { platform: 'android', name: 'com.google.android.gms.permission.AD_ID', toolsNode: 'remove' },
});
check('add_permission writes maxSdkVersion, usesPermissionFlags and tools:node="remove"', () => {
  assert.strictEqual(variant.ok, true);
  assert.strictEqual(JSON.parse(flagRes.content[0].text).ok, true);
  assert.strictEqual(JSON.parse(adIdRes.content[0].text).ok, true);
  const content = fs.readFileSync(manifestPath, 'utf8');
  assert.ok(content.includes('<uses-permission android:name="android.permission.READ_EXTERNAL_STORAGE" android:maxSdkVersion="32" />'));
  assert.ok(content.includes('<uses-permission android:name="android.permission.BLUETOOTH_SCAN" android:usesPermissionFlags="neverForLocation" />'));
  assert.ok(content.includes('<uses-permission android:name="com.google.android.gms.permission.AD_ID" tools:node="remove" />'));
  assert.ok(content.includes('xmlns:tools="http://schemas.android.com/tools"'));
  assert.ok(content.includes('<uses-permission android:name="android.permission.CAMERA" />'));
});

const removeFlagRes = await client.callTool({
  name: 'remove_permission',
  arguments: { platform: 'android', name: 'BLUETOOTH_SCAN' },
});
check('remove_permission keeps the other attributes and the merger removal', () => {
  assert.strictEqual(JSON.parse(removeFlagRes.content[0].text).ok, true);
  const content = fs.readFileSync(manifestPath, 'utf8');
  assert.ok(!content.includes('BLUETOOTH_SCAN'));
  assert.ok(content.includes('android:maxSdkVersion="32"'));
  assert.ok(content.includes('tools:node="remove"'));
});

const adviceListRes = await client.callTool({ name: 'list_permissions', arguments: {} });
const adviceList = JSON.parse(adviceListRes.content[0].text);
check('list_permissions returns attributes, merger removals, SDK facts and advice', () => {
  const storage = adviceList.android.permissions.find((p) => p.name === 'android.permission.READ_EXTERNAL_STORAGE');
  assert.strictEqual(storage.maxSdkVersion, 32);
  assert.strictEqual(storage.apiLevel, 16);
  assert.ok(Array.isArray(storage.replacedBy) && storage.replacedBy.includes('android.permission.READ_MEDIA_IMAGES'));
  assert.ok(!adviceList.android.permissions.some((p) => p.name === 'com.google.android.gms.permission.AD_ID'), 'merger removals are not counted as used');
  assert.deepStrictEqual(adviceList.android.mergerRemoved.map((p) => p.name), ['com.google.android.gms.permission.AD_ID']);
  assert.ok(adviceList.sdk && Array.isArray(adviceList.sdk.notes));
  assert.ok(adviceList.advice.some((a) => a.code === 'merger-removed' && a.permission === 'com.google.android.gms.permission.AD_ID'));
  assert.ok(!adviceList.advice.some((a) => a.code === 'max-sdk' && a.permission === 'android.permission.READ_EXTERNAL_STORAGE'), 'maxSdkVersion 32 already applied');
});

const auditRes = await client.callTool({ name: 'audit_permissions', arguments: {} });
const audit = JSON.parse(auditRes.content[0].text);
check('audit_permissions is read-only and counts advice by level', () => {
  assert.ok(Array.isArray(audit.advice));
  assert.strictEqual(audit.counts.error + audit.counts.warning + audit.counts.info, audit.advice.length);
  assert.ok(audit.header.notes.some((note) => note.includes('SDK level')));
});

// Put the manifest back so later failures cannot leave these lines in the fixture.
resetFixture();

// ---- list_translations ------------------------------------------------------
const transRes = await client.callTool({ name: 'list_translations', arguments: {} });
const trans = JSON.parse(transRes.content[0].text);
check('list_translations discovers en + ar', () => {
  assert.strictEqual(trans.count, 2);
  const locales = trans.translations.map((t) => t.locale).sort();
  assert.deepStrictEqual(locales, ['ar', 'en']);
  const en = trans.translations.find((t) => t.locale === 'en');
  assert.ok(en.nestedKeys >= 2, 'nested keys counted');
});

// ---- add_translation_locale ------------------------------------------------
const addLocRes = await client.callTool({
  name: 'add_translation_locale',
  arguments: { locale: 'fr', referenceLocale: 'en' },
});
const addLoc = JSON.parse(addLocRes.content[0].text);
check('add_translation_locale creates fr file', () => {
  assert.strictEqual(addLoc.ok, true);
  assert.ok(fs.existsSync(join(fixture, 'lib', 'l10n', 'app_fr.arb')));
  const fr = JSON.parse(fs.readFileSync(join(fixture, 'lib', 'l10n', 'app_fr.arb'), 'utf8'));
  assert.strictEqual(fr['@@locale'], 'fr');
  assert.strictEqual(fr.appTitle, '');
});

// ---- path traversal is refused -------------------------------------------
const evilLocale = await client.callTool({
  name: 'add_translation_locale',
  arguments: { locale: '../../../evil', referenceLocale: 'en' },
});
const evilDir = await client.callTool({
  name: 'add_translation_locale',
  arguments: { locale: 'de', referenceLocale: 'en', dir: '../outside' },
});
check('add_translation_locale rejects traversing locale and dir', () => {
  assert.strictEqual(JSON.parse(evilLocale.content[0].text).ok, false);
  assert.strictEqual(JSON.parse(evilDir.content[0].text).ok, false);
  assert.ok(!fs.existsSync(join(fixture, '..', 'evil.arb')));
  assert.ok(!fs.existsSync(join(fixture, 'lib', 'l10n', 'app_de.arb')));
});

// ---- semantics scan / guarded fix -----------------------------------------
const scanInteractiveRes = await client.callTool({ name: 'scan_interactives', arguments: {} });
const interactiveScan = JSON.parse(scanInteractiveRes.content[0].text);
const elevated = interactiveScan.groups
  .flatMap((group) => group.findings)
  .find((finding) => finding.widgetType === 'ElevatedButton');
check('scan_interactives returns exact source findings', () => {
  assert.ok(elevated);
  assert.strictEqual(elevated.source.path, 'lib/semantics_screen.dart');
  assert.strictEqual(elevated.automation, 'missing');
});

const previewFixRes = await client.callTool({
  name: 'preview_semantics_fixes',
  arguments: { requests: [{ occurrenceId: elevated.occurrenceId, identifier: 'auth.login.submit' }] },
});
const fixPreview = JSON.parse(previewFixRes.content[0].text);
check('preview_semantics_fixes does not mutate source', () => {
  assert.ok(fixPreview.previewId);
  assert.strictEqual(fs.readFileSync(semanticsPath, 'utf8'), semanticsOriginal);
});

const applyFixRes = await client.callTool({
  name: 'apply_semantics_fixes',
  arguments: { previewId: fixPreview.previewId },
});
const fixResult = JSON.parse(applyFixRes.content[0].text);
check('apply_semantics_fixes applies the reviewed preview', () => {
  assert.strictEqual(fixResult.ok, true);
  assert.ok(fs.readFileSync(semanticsPath, 'utf8').includes("Semantics(identifier: 'auth.login.submit'"));
});

// ---- trail: route graph, paths, saved journeys ----------------------------
// Runs against a temp copy so the repo fixture never gains a .flutter-config-manager/ folder.
const trailSource = join(repoRoot, 'src', 'test', 'fixtures', 'trail_project');
const trailTemp = fs.mkdtempSync(join(os.tmpdir(), 'fcm-trail-'));
fs.cpSync(trailSource, trailTemp, { recursive: true });
const trailServer = createServer(trailTemp);
const [trailClientTransport, trailServerTransport] = InMemoryTransport.createLinkedPair();
const trailClient = new Client({ name: 'smoke-trail-client', version: '1.0.0' });
await trailServer.server.connect(trailServerTransport);
await trailClient.connect(trailClientTransport);

/** `check` for a body that awaits tool calls: a failure inside it is counted, not lost as an unhandled rejection. */
async function checkAsync(name, fn) {
  try {
    await fn();
    console.log(`  \u2714 ${name}`);
  } catch (err) {
    failures++;
    console.error(`  \u2718 ${name}\n      ${err.message}`);
  }
}
const trailText = (result) => result.content[0].text;
const trailJson = (result) => JSON.parse(trailText(result));
const DEFAULT_TRAIL_BUDGET = 20000;

const scanRoutesRes = await trailClient.callTool({ name: 'scan_routes', arguments: {} });
const routesSummary = trailJson(scanRoutesRes);
check('scan_routes by default returns totals, routers, the entry screen and a compact route list within its budget', () => {
  const ids = routesSummary.routes.map((route) => route.id);
  assert.ok(ids.includes('AppRoute.login') && ids.includes('AppRoute.receipt'));
  assert.deepStrictEqual(routesSummary.entry[0], 'AppRoute.splash');
  assert.strictEqual(routesSummary.totals.routes, ids.length);
  assert.ok(Array.isArray(routesSummary.routers) && Array.isArray(routesSummary.diagnostics));
  const login = routesSummary.routes.find((route) => route.id === 'AppRoute.login');
  assert.deepStrictEqual(Object.keys(login).sort(), ['id', 'path', 'widget'], 'a route row is id, path and widget, without source objects');
  assert.strictEqual(routesSummary.lists.unresolved, 1, 'the other lists are counted, not inlined');
  assert.strictEqual(routesSummary.edges, undefined, 'the summary does not carry every edge');
  assert.strictEqual(routesSummary.unresolvedNavigation, undefined);
  assert.deepStrictEqual(routesSummary.page, { list: 'routes', offset: 0, returned: ids.length, total: ids.length });
  assert.strictEqual(routesSummary.truncated, undefined, 'nothing was cut, so nothing says so');
  assert.ok(Buffer.byteLength(trailText(scanRoutesRes)) <= DEFAULT_TRAIL_BUDGET);
});

await checkAsync('scan_routes keeps the graph until a Dart file changes, and rescans on refresh', async () => {
  assert.strictEqual(routesSummary.cache, 'scanned');
  const again = trailJson(await trailClient.callTool({ name: 'scan_routes', arguments: {} }));
  assert.strictEqual(again.cache, 'hit');
  assert.strictEqual(again.generatedAt, routesSummary.generatedAt);
  const forced = trailJson(await trailClient.callTool({ name: 'scan_routes', arguments: { refresh: true } }));
  assert.strictEqual(forced.cache, 'scanned');
  const page = join(trailTemp, 'lib', 'pages', 'splash_page.dart');
  fs.appendFileSync(page, '\n// edited after the scan\n');
  const afterEdit = trailJson(await trailClient.callTool({ name: 'scan_routes', arguments: {} }));
  assert.strictEqual(afterEdit.cache, 'scanned', 'an edited file invalidates the cached graph');
  assert.strictEqual(trailJson(await trailClient.callTool({ name: 'find_route_paths', arguments: { to: 'AppRoute.login' } })).cache, 'hit', 'the tools share one graph');
});

await checkAsync('scan_routes pages its lists and says how to get the rest when the answer is cut', async () => {
  const first = trailJson(await trailClient.callTool({ name: 'scan_routes', arguments: { limit: 3 } }));
  assert.strictEqual(first.routes.length, 3);
  assert.deepStrictEqual(first.page, { list: 'routes', offset: 0, returned: 3, total: routesSummary.totals.routes, nextOffset: 3 });
  assert.match(first.truncated, /offset: 3/);
  const second = trailJson(await trailClient.callTool({ name: 'scan_routes', arguments: { limit: 3, offset: 3 } }));
  assert.strictEqual(second.page.offset, 3);
  assert.ok(second.routes.every((route) => !first.routes.some((seen) => seen.id === route.id)));

  const tightRes = await trailClient.callTool({ name: 'scan_routes', arguments: { list: 'edges', detail: 'full', maxBytes: 2000 } });
  const tight = trailJson(tightRes);
  assert.ok(Buffer.byteLength(trailText(tightRes)) <= 2000, `${Buffer.byteLength(trailText(tightRes))} bytes`);
  assert.ok(tight.edges.length >= 1 && tight.edges.length < tight.page.total);
  assert.ok(tight.edges[0].source.path, 'detail: "full" returns whole edge objects');
  assert.match(tight.truncated, new RegExp(`offset: ${tight.page.nextOffset}`));
  assert.match(tight.truncated, /maxBytes/);

  const inFolder = trailJson(await trailClient.callTool({ name: 'scan_routes', arguments: { folder: 'lib/pages/login' } }));
  assert.deepStrictEqual(inFolder.routes.map((route) => route.id), ['AppRoute.login']);
  assert.match(inFolder.routes[0].file, /^lib\/pages\/login\/login_page\.dart:\d+$/);
});

const loginRes = await trailClient.callTool({ name: 'scan_routes', arguments: { route: 'AppRoute.login' } });
const loginEdges = trailJson(loginRes);
await checkAsync('scan_routes route filter returns incoming and outgoing edges with conditions, compact unless asked', async () => {
  const toFinance = loginEdges.outgoing.find((edge) => edge.to === 'AppRoute.financeMenu');
  assert.ok(toFinance.guards.includes('state.isActive'));
  assert.match(toFinance.at, /submit_listener\.dart:\d+$/);
  assert.strictEqual(toFinance.source, undefined);
  assert.deepStrictEqual(Object.keys(toFinance).sort(), ['at', 'attribution', 'certainty', 'from', 'guards', 'id', 'navigation', 'to', 'trigger']);
  assert.ok(loginEdges.incoming.length > 0);
  assert.strictEqual(loginEdges.route.id, 'AppRoute.login');
  const full = trailJson(await trailClient.callTool({ name: 'scan_routes', arguments: { route: '/login', detail: 'full' } }));
  assert.strictEqual(full.matchedBy, 'path');
  assert.ok(full.outgoing.find((edge) => edge.to === 'AppRoute.financeMenu').source.path.endsWith('submit_listener.dart'));
});

await checkAsync('scan_routes names the argument and the value when a route is unknown, and lists candidates when it is ambiguous', async () => {
  const unknown = await trailClient.callTool({ name: 'scan_routes', arguments: { route: 'noSuchRouteAnywhere' } });
  assert.strictEqual(unknown.isError, true);
  assert.match(trailText(unknown), /scan_routes/);
  assert.match(trailText(unknown), /`route`/);
  assert.match(trailText(unknown), /noSuchRouteAnywhere/);
  const ambiguous = trailJson(await trailClient.callTool({ name: 'scan_routes', arguments: { route: 'benef' } }));
  assert.strictEqual(ambiguous.ambiguous.argument, 'route');
  assert.deepStrictEqual(ambiguous.ambiguous.candidates.map((candidate) => candidate.id).sort(), ['AppRoute.beneficiaries', 'AppRoute.beneficiary']);
  assert.ok(ambiguous.ambiguous.candidates.every((candidate) => candidate.widget && /\.dart:\d+$/.test(candidate.file)));
  assert.strictEqual(ambiguous.outgoing, undefined, 'no route is picked for the caller');
});

await checkAsync('scan_routes says how each navigation style was read, and what a route is shown as or sits in', async () => {
  const styles = routesSummary.navigationStyles;
  assert.ok(Array.isArray(styles) && styles.some((item) => item.style === 'declared' && item.seen === item.resolved));
  const sheet = routesSummary.routes.find((route) => route.id === 'overlay:OtpSheet');
  assert.deepStrictEqual(sheet.shownAs, ['AppRoute.otp']);
  assert.strictEqual(routesSummary.routes.find((route) => route.id === 'AppRoute.financeMenu').shell, 'shell:NavigationMenuPage');
  assert.deepStrictEqual(routesSummary.routes.find((route) => route.id === 'shell:NavigationMenuPage').tabs, ['AppRoute.financeMenu', 'AppRoute.settings']);
  const byLabel = trailJson(await trailClient.callTool({ name: 'find_route_paths', arguments: { to: 'AppRoute.otp', maxPaths: 1 } }));
  assert.strictEqual(byLabel.to, 'overlay:OtpSheet', 'a route name that only labels a sheet finds the sheet');
});

await checkAsync('compact rows keep why an edge is uncertain, what it passes through, and why a call is unresolved', async () => {
  const { scanRoutesAnswer, findRoutePathsAnswer } = await import('./out/trail.js');
  const source = { path: 'lib/a.dart', line: 3, column: 1 };
  const edge = (id, from, to, extra = {}) => ({ id, from, fromCandidates: [], to, navigation: 'push', callee: 'context.push', trigger: { kind: 'user' }, guards: [], attribution: 'class', source, ...extra });
  const routes = [
    { id: 'root', kind: 'screen', label: 'root', framework: 'go_router' },
    { id: 'home', kind: 'screen', label: 'home', framework: 'go_router', shell: 'shell:Menu' },
    { id: 'shell:Menu', kind: 'screen', label: 'Menu', framework: 'go_router', tabs: ['home'] },
    { id: 'profile', kind: 'screen', label: 'profile', framework: 'go_router', widgetCandidates: ['lib/a/profile.dart', 'lib/b/profile.dart'] },
  ];
  const edges = [
    edge('e1', 'root', 'home', { certainty: 'inferred', reason: 'the source screen is the one that builds the widget' }),
    edge('e2', 'shell:Menu', 'profile', { certainty: 'ambiguous', reason: 'two declarations are named open', via: 'onConfirm' }),
  ];
  const graph = {
    projectRoot: '/p', generatedAt: 'now', frameworks: ['go_router'], routers: [], routes, edges, entry: ['root'], navigationHelpers: [],
    unresolvedNavigation: [{ callee: 'context.go', expression: 'item.path', source, reason: 'the destination is read from a field at runtime' }],
    totals: { routes: 4, screens: 4, overlays: 0, edges: 2, edgesWithSource: 2, edgesWithoutSource: 0, unresolvedNavigation: 1, filesScanned: 1 },
    diagnostics: [],
  };
  const json = (result) => JSON.parse(result.content[0].text);
  const row = json(scanRoutesAnswer(graph, { list: 'edges' })).edges.find((item) => item.id === 'e2');
  assert.strictEqual(row.reason, 'two declarations are named open');
  assert.strictEqual(row.via, 'onConfirm');
  assert.strictEqual(json(scanRoutesAnswer(graph, { list: 'edges' })).edges.find((item) => item.id === 'e1').reason, undefined, 'only an ambiguous edge carries its reason in a compact row');
  assert.deepStrictEqual(json(scanRoutesAnswer(graph, {})).routes.find((item) => item.id === 'profile').widgetCandidates, ['lib/a/profile.dart', 'lib/b/profile.dart']);
  assert.strictEqual(json(scanRoutesAnswer(graph, { list: 'unresolved' })).unresolved[0].reason, 'the destination is read from a field at runtime');
  const hop = json(findRoutePathsAnswer(graph, { to: 'profile' })).paths[0].hops[1];
  assert.deepStrictEqual([hop.from, hop.to, hop.through, hop.reason, hop.via], ['home', 'profile', 'shell:Menu', 'two declarations are named open', 'onConfirm']);
});

// Graphs shaped like the large real app the budgets were measured on: long guards and reasons, a shell with many
// tabs, many calls without a source screen into one target, oversize single paths, and 20 routes behind one query.
function budgetGraph() {
  const long = (word, size) => `${word} `.repeat(Math.ceil(size / (word.length + 1))).slice(0, size);
  const file = (index) => `lib/pages/financeScreens/financeTransactionsDwSelectedPage/deeply/nested/folder_${index}/page_${index}.dart`;
  const routes = [];
  const edges = [];
  let counter = 0;
  const route = (id, extra = {}) => { routes.push({ id, kind: 'screen', label: id, framework: 'go_router', widgetSource: { path: file(routes.length), line: 3, column: 1 }, ...extra }); };
  const edge = (from, to, extra = {}) => {
    counter++;
    edges.push({ id: `e${counter}`, from, fromCandidates: [], to, navigation: 'push', callee: 'context.pushNamed', trigger: { kind: 'user', hint: long('onPressed', 40) }, guards: [long('state.isVerified && account.balance > amount', 160)], attribution: 'class', certainty: 'ambiguous', reason: long('two declarations of the same name', 200), via: 'onConfirm', source: { path: file(counter), line: counter, column: 1 }, ...extra });
  };
  route('root');
  route('shell:Menu', { tabs: Array.from({ length: 12 }, (_, index) => `tab${index}`) });
  for (let index = 0; index < 12; index++) {
    route(`tab${index}`, { shell: 'shell:Menu', shownAs: [`AppRoute.tab${index}`, `AppRoute.alias${index}`], widgetCandidates: [file(100 + index), file(200 + index)] });
  }
  for (let index = 0; index < 20; index++) {
    route(`/page${index}`, { path: `/page${index}` });
  }
  // A chain of 12 hops with three calls behind every hop: one path of full edges is several kilobytes.
  for (let index = 0; index < 12; index++) {
    route(`chain${index}`);
    for (let copy = 0; copy < 3; copy++) {
      edge(index === 0 ? 'root' : `chain${index - 1}`, `chain${index}`);
    }
  }
  edge('root', 'tab0', { navigation: 'go' });
  edge('shell:Menu', 'chain3', { navigation: 'go' });
  // Unreachable target with many calls into it from unreachable screens and from screens nobody knows.
  route('island');
  route('target');
  for (let index = 0; index < 14; index++) {
    route(`feeder${index}`);
    edge(`feeder${index}`, 'target');
    edge(null, `feeder${index}`, { fromCandidates: Array.from({ length: 15 }, (_, candidate) => `tab${candidate % 12}`) });
    edge(null, 'target', { fromCandidates: Array.from({ length: 15 }, (_, candidate) => `/page${candidate}`) });
  }
  return {
    projectRoot: '/p', generatedAt: 'now', frameworks: ['go_router'], routers: [], routes, edges, entry: ['root'], navigationHelpers: [],
    unresolvedNavigation: Array.from({ length: 30 }, (_, index) => ({ callee: 'context.go', expression: long('item.path', 300), source: { path: file(index), line: 1, column: 1 }, reason: long('read from a field', 200) })),
    totals: { routes: routes.length, screens: routes.length, overlays: 0, edges: edges.length, edgesWithSource: edges.filter((item) => item.from !== null).length, edgesWithoutSource: edges.filter((item) => item.from === null).length, unresolvedNavigation: 30, filesScanned: 1 },
    diagnostics: Array.from({ length: 30 }, (_, index) => ({ severity: 'warning', message: long('could not read this route table', 300), path: file(index), line: 1 })),
  };
}

const BUDGETS = [2000, 2001, 2200, 2600, 3000, 4000, 5000, 8000, 20000];

/** Every answer fits its budget, and one that is smaller than the unlimited answer says so in `truncated`. */
function assertWithinBudget(what, answer, unlimited, maxBytes) {
  const size = Buffer.byteLength(answer.content[0].text);
  assert.ok(size <= maxBytes, `${what} at maxBytes ${maxBytes}: ${size} bytes`);
  if (answer.isError) {
    return;
  }
  const json = JSON.parse(answer.content[0].text);
  if (Buffer.byteLength(unlimited.content[0].text) > maxBytes) {
    assert.ok(typeof json.truncated === 'string' && json.truncated.length > 0, `${what} at maxBytes ${maxBytes} was cut without saying so`);
  }
  // What an agent passes back is never shortened, and a page never loses the one row it has.
  const net = /Shortened to fit maxBytes \d+: (.*?)\. Raise/.exec(json.truncated ?? '')?.[1] ?? '';
  assert.ok(!/(^|[ .\]])(id|from|to|at|route|routes|edgeId|file) \(text shortened\)|\(0 of 1 kept\)|routes \(/.test(net), `${what} at maxBytes ${maxBytes} cut a name or a page row: ${net}`);
  if (json.page?.nextOffset !== undefined) {
    assert.ok(json.page.nextOffset > json.page.offset, `${what}: the next page starts after this one`);
    assert.ok(typeof json.truncated === 'string', `${what}: a page with more after it says so`);
  }
}

await checkAsync('every scan_routes and find_route_paths answer stays within maxBytes and says what was cut, on large graph shapes', async () => {
  const { scanRoutesAnswer, findRoutePathsAnswer, HARD_MAX_BYTES, MIN_MAX_BYTES } = await import('./out/trail.js');
  assert.strictEqual(MIN_MAX_BYTES, BUDGETS[0], 'the sweep starts at the smallest budget the schema allows');
  const { scanRouteGraph } = await import('../out/features/trail/index.js');
  const graphs = [['budget graph', budgetGraph()], ['fixture', await scanRouteGraph(trailTemp, {})]];
  for (const [name, graph] of graphs) {
    const scanArgs = [{}, { detail: 'full' }];
    for (const list of ['routes', 'edges', 'unattributed', 'unresolved', 'helpers', 'diagnostics']) {
      scanArgs.push({ list }, { list, detail: 'full' }, { list, offset: 3 });
    }
    for (const item of graph.routes) {
      scanArgs.push({ route: item.id }, { route: item.id, detail: 'full' });
    }
    scanArgs.push({ route: 'page' });
    for (const args of scanArgs) {
      const unlimited = scanRoutesAnswer(graph, { ...args, maxBytes: HARD_MAX_BYTES });
      for (const maxBytes of BUDGETS) {
        assertWithinBudget(`${name} scan_routes ${JSON.stringify(args)}`, scanRoutesAnswer(graph, { ...args, maxBytes }), unlimited, maxBytes);
      }
    }
    const findArgs = [{ to: 'page' }, { from: 'page', to: 'root' }];
    for (const item of graph.routes) {
      findArgs.push({ to: item.id, maxPaths: 20 }, { to: item.id, maxPaths: 20, detail: 'full' });
    }
    for (const args of findArgs) {
      const unlimited = findRoutePathsAnswer(graph, { ...args, maxBytes: HARD_MAX_BYTES });
      for (const maxBytes of BUDGETS) {
        assertWithinBudget(`${name} find_route_paths ${JSON.stringify(args)}`, findRoutePathsAnswer(graph, { ...args, maxBytes }), unlimited, maxBytes);
      }
    }
  }
  const ambiguous = JSON.parse(findRoutePathsAnswer(budgetGraph(), { to: 'page' }).content[0].text).ambiguous;
  assert.strictEqual(ambiguous.total, 20, 'total counts every matching route');
  assert.strictEqual(ambiguous.candidates.length, 8);
});

await checkAsync('list_trails pages the steps of one trail and the trail headers within maxBytes', async () => {
  const { listTrailsTool, HARD_MAX_BYTES } = await import('./out/trail.js');
  const { saveTrail } = await import('../out/features/trail/trail-store.js');
  const project = fs.mkdtempSync(join(os.tmpdir(), 'fcm-trail-budget-'));
  try {
    fs.cpSync(trailSource, project, { recursive: true });
    const graph = { routes: [], edges: [], entry: [] };
    const steps = Array.from({ length: 80 }, (_, index) => ({ id: `s${index}`, title: 'T'.repeat(150), kind: 'screen', note: 'n'.repeat(590), condition: 'c'.repeat(290), branches: [{ label: 'L'.repeat(110), to: 's0' }] }));
    saveTrail(project, { title: 'Big trail', goal: 'g'.repeat(490), summary: 's'.repeat(990), steps }, graph);
    for (let index = 0; index < 60; index++) {
      saveTrail(project, { title: `Trail number ${index} with a fairly long title to fill the header`, steps: [{ title: 'x', kind: 'screen' }] }, graph);
    }
    for (const args of [{}, { id: 'big-trail' }, { offset: 30 }, { id: 'big-trail', offset: 40 }, { id: 'no-such-trail' }]) {
      const unlimited = await listTrailsTool(project, { ...args, maxBytes: HARD_MAX_BYTES });
      for (const maxBytes of BUDGETS) {
        assertWithinBudget(`list_trails ${JSON.stringify(args)}`, await listTrailsTool(project, { ...args, maxBytes }), unlimited, maxBytes);
      }
    }
    const headers = JSON.parse((await listTrailsTool(project, { maxBytes: 2000 })).content[0].text);
    assert.deepStrictEqual([headers.trails[0].id, headers.trails[0].steps], ['big-trail', 80], 'a trail that does not fit is listed by its header');
    assert.match(headers.truncated, /id: "big-trail"/);
    // Paging reaches everything: every step of the big trail and every trail id.
    for (const [args, key] of [[{ id: 'big-trail' }, 'steps'], [{}, 'trails']]) {
      const seen = [];
      for (let offset = 0, guard = 0; offset !== undefined && guard < 200; guard++) {
        const answer = JSON.parse((await listTrailsTool(project, { ...args, offset, maxBytes: 2000 })).content[0].text);
        seen.push(...(key === 'steps' ? answer.trails[0].steps.map((step) => step.id) : answer.trails.map((trail) => trail.id)));
        offset = answer.page.nextOffset;
      }
      assert.strictEqual(new Set(seen).size, key === 'steps' ? 80 : 61, `every ${key === 'steps' ? 'step' : 'trail'} is reached by paging`);
    }
  } finally {
    fs.rmSync(project, { recursive: true, force: true });
  }
});

const pathsRes = await trailClient.callTool({ name: 'find_route_paths', arguments: { to: 'ReceiptPage', maxPaths: 2 } });
const paths = trailJson(pathsRes);
check('find_route_paths returns the journey with one compact line of evidence per hop', () => {
  assert.strictEqual(paths.paths[0].routes[0], 'AppRoute.splash');
  assert.strictEqual(paths.paths[0].routes.at(-1), 'AppRoute.receipt');
  assert.strictEqual(paths.to, 'AppRoute.receipt');
  assert.ok(paths.paths.length <= 2);
  for (const hop of paths.paths[0].hops) {
    assert.strictEqual(hop.edges, undefined, 'whole edges only on request');
    assert.ok(hop.from && hop.to && hop.navigation && hop.trigger.kind && Array.isArray(hop.guards));
    assert.ok(['extracted', 'inferred', 'ambiguous'].includes(hop.certainty), hop.certainty);
    assert.match(hop.at, /\.dart:\d+$/);
  }
  assert.ok(paths.paths[0].certainty && paths.paths[0].weakestAttribution);
  assert.ok(Buffer.byteLength(trailText(pathsRes)) <= DEFAULT_TRAIL_BUDGET);
});

await checkAsync('find_route_paths defaults to few paths, returns whole edges on request and cuts to its budget', async () => {
  const byDefault = trailJson(await trailClient.callTool({ name: 'find_route_paths', arguments: { to: 'ReceiptPage' } }));
  assert.ok(byDefault.paths.length >= 1 && byDefault.paths.length <= 3);
  const full = trailJson(await trailClient.callTool({ name: 'find_route_paths', arguments: { to: 'ReceiptPage', maxPaths: 1, detail: 'full' } }));
  assert.ok(full.paths[0].hops.every((hop) => hop.edges.length > 0 && hop.edges[0].source.path));
  const tightRes = await trailClient.callTool({ name: 'find_route_paths', arguments: { to: 'ReceiptPage', maxPaths: 20, detail: 'full', maxBytes: 4000 } });
  const tight = trailJson(tightRes);
  assert.ok(tight.paths.length >= 1);
  if (tight.truncated) {
    assert.match(tight.truncated, /maxBytes/);
    assert.ok(tight.pathsFound > tight.paths.length);
  }
});

await checkAsync('find_route_paths names the argument for an unknown route and lists candidates for an ambiguous one', async () => {
  const unknown = await trailClient.callTool({ name: 'find_route_paths', arguments: { to: 'noSuchRouteAnywhere' } });
  assert.strictEqual(unknown.isError, true);
  assert.match(trailText(unknown), /`to`/);
  assert.match(trailText(unknown), /noSuchRouteAnywhere/);
  const unknownStart = await trailClient.callTool({ name: 'find_route_paths', arguments: { from: 'noSuchStart', to: 'AppRoute.login' } });
  assert.strictEqual(unknownStart.isError, true);
  assert.match(trailText(unknownStart), /`from`/);
  const ambiguous = trailJson(await trailClient.callTool({ name: 'find_route_paths', arguments: { to: 'benef' } }));
  assert.strictEqual(ambiguous.ambiguous.argument, 'to');
  assert.strictEqual(ambiguous.ambiguous.candidates.length, 2);
  assert.strictEqual(ambiguous.paths, undefined);
});

await checkAsync('find_route_paths explains a missing path instead of returning an empty list', async () => {
  const none = trailJson(await trailClient.callTool({ name: 'find_route_paths', arguments: { from: 'AppRoute.receipt', to: 'AppRoute.splash' } }));
  assert.deepStrictEqual(none.paths, []);
  assert.ok(none.noPath.summary.length > 0);
  assert.strictEqual(none.noPath.starts[0].route, 'AppRoute.receipt');
  assert.ok(Array.isArray(none.noPath.intoTarget) && Array.isArray(none.noPath.gaps));
});

const goodTrail = {
  title: 'Pay with LyPay',
  goal: 'Pay a beneficiary with LyPay and get a receipt',
  steps: [
    { id: 'launch', title: 'App launch', kind: 'screen', route: 'AppRoute.splash', source: { path: 'lib/pages/splash_page.dart' } },
    { id: 'welcome', title: 'Onboarding', kind: 'screen', route: 'AppRoute.welcome', optional: true, condition: 'only the first time the app is launched' },
    { id: 'login', title: 'Log in', kind: 'screen', route: '/login' },
    { id: 'pay', title: 'Submit payment', kind: 'action', source: { path: 'lib/pages/pay/beneficiary/listeners/submit_listener.dart', line: 5 }, branches: [{ label: 'payment failed', to: 'failed' }] },
    { id: 'receipt', title: 'Receipt', kind: 'screen', route: 'AppRoute.receipt' },
    { id: 'failed', title: 'Payment failed', kind: 'outcome', route: 'AppRoute.result' },
  ],
};
const saveRes = await trailClient.callTool({ name: 'save_trail', arguments: goodTrail });
const saved = JSON.parse(saveRes.content[0].text);
check('save_trail validates, normalises a route path to its id and writes the project file', () => {
  assert.strictEqual(saved.created, true);
  assert.strictEqual(saved.trail.id, 'pay-with-lypay');
  assert.strictEqual(saved.trail.steps[2].route, 'AppRoute.login');
  assert.ok(saved.warnings.some((warning) => warning.includes('AppRoute.login')));
  assert.ok(fs.existsSync(join(trailTemp, '.flutter-config-manager', 'trails.json')));
});

const badTrailRes = await trailClient.callTool({
  name: 'save_trail',
  arguments: {
    title: 'Broken',
    steps: [
      { id: 'a', title: 'A', kind: 'screen', route: 'AppRoute.doesNotExist' },
      { id: 'b', title: 'B', kind: 'screen', source: { path: '../outside.txt' }, branches: [{ label: 'x', to: 'missing' }] },
    ],
  },
});
check('save_trail rejects unknown routes, escaping paths and dangling branches without writing', () => {
  assert.strictEqual(badTrailRes.isError, true);
  const message = badTrailRes.content[0].text;
  assert.match(message, /not a route in the graph/);
  assert.match(message, /not an existing file inside the project/);
  assert.match(message, /not a step of this trail/);
  const stored = JSON.parse(fs.readFileSync(join(trailTemp, '.flutter-config-manager', 'trails.json'), 'utf8'));
  assert.strictEqual(stored.trails.length, 1);
});

const listTrailsRes = await trailClient.callTool({ name: 'list_trails', arguments: {} });
const listedTrails = JSON.parse(listTrailsRes.content[0].text);
check('list_trails returns the saved journey with no issues', () => {
  assert.strictEqual(listedTrails.trails.length, 1);
  assert.deepStrictEqual(listedTrails.trails[0].issues, []);
  assert.strictEqual(listedTrails.trails[0].steps.length, 6);
  assert.strictEqual(listedTrails.invalidEntries, undefined);
});

await checkAsync('list_trails cuts to its budget, returns one trail by id and names an unknown id', async () => {
  const tightRes = await trailClient.callTool({ name: 'list_trails', arguments: { maxBytes: 2000 } });
  const tight = trailJson(tightRes);
  assert.ok(Buffer.byteLength(trailText(tightRes)) <= 2000);
  assert.strictEqual(tight.total, 1);
  assert.deepStrictEqual(tight.trails.map((trail) => trail.id), ['pay-with-lypay']);
  const tooSmall = await trailClient.callTool({ name: 'list_trails', arguments: { maxBytes: 1000 } });
  assert.strictEqual(tooSmall.isError, true, 'a budget below the minimum is refused by the schema');
  const one = trailJson(await trailClient.callTool({ name: 'list_trails', arguments: { id: 'pay-with-lypay' } }));
  assert.strictEqual(one.trails[0].steps.length, 6);
  const unknown = await trailClient.callTool({ name: 'list_trails', arguments: { id: 'no-such-trail' } });
  assert.strictEqual(unknown.isError, true);
  assert.match(trailText(unknown), /`id`/);
  assert.match(trailText(unknown), /no-such-trail/);
});

await checkAsync('a trails file with an entry that is not a trail still lists, says which entry, and is not rewritten by save_trail', async () => {
  const trailsPath = join(trailTemp, '.flutter-config-manager', 'trails.json');
  const original = fs.readFileSync(trailsPath, 'utf8');
  const broken = JSON.parse(original);
  broken.trails.push(null, { id: 'half', title: 'Half a trail' });
  const brokenText = JSON.stringify(broken, null, 2);
  fs.writeFileSync(trailsPath, brokenText);
  try {
    const listed = await trailClient.callTool({ name: 'list_trails', arguments: {} });
    assert.notStrictEqual(listed.isError, true);
    const report = trailJson(listed);
    assert.deepStrictEqual(report.trails.map((trail) => trail.id), ['pay-with-lypay']);
    assert.deepStrictEqual(report.invalidEntries.map((entry) => entry.index), [1, 2]);
    assert.match(report.warning, /trails\[1\]/);
    const refused = await trailClient.callTool({ name: 'save_trail', arguments: { ...goodTrail, title: 'Another one' } });
    assert.strictEqual(refused.isError, true);
    assert.match(trailText(refused), /trails\[1\]/);
    assert.match(trailText(refused), /\.flutter-config-manager\/trails\.json/);
    assert.strictEqual(fs.readFileSync(trailsPath, 'utf8'), brokenText);
  } finally {
    fs.writeFileSync(trailsPath, original);
  }
});

await checkAsync('save_trail refuses to write through a link that leaves the project', async () => {
  const linkedProject = fs.mkdtempSync(join(os.tmpdir(), 'fcm-trail-link-'));
  const outside = fs.mkdtempSync(join(os.tmpdir(), 'fcm-trail-outside-'));
  try {
    fs.cpSync(trailSource, linkedProject, { recursive: true });
    fs.symlinkSync(outside, join(linkedProject, '.flutter-config-manager'));
    const linkedServer = createServer(linkedProject);
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    const linkedClient = new Client({ name: 'smoke-trail-link-client', version: '1.0.0' });
    await linkedServer.server.connect(serverSide);
    await linkedClient.connect(clientSide);
    const refused = await linkedClient.callTool({ name: 'save_trail', arguments: goodTrail });
    assert.strictEqual(refused.isError, true);
    assert.match(trailText(refused), /outside the project/);
    assert.deepStrictEqual(fs.readdirSync(outside), []);
    await linkedClient.close();
  } finally {
    fs.rmSync(linkedProject, { recursive: true, force: true });
    fs.rmSync(outside, { recursive: true, force: true });
  }
});

await checkAsync('the Trail tools name the folder when the project has no lib/ to scan', async () => {
  const emptyProject = fs.mkdtempSync(join(os.tmpdir(), 'fcm-trail-empty-'));
  try {
    fs.writeFileSync(join(emptyProject, 'pubspec.yaml'), 'name: empty\n');
    const emptyServer = createServer(emptyProject);
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    const emptyClient = new Client({ name: 'smoke-trail-empty-client', version: '1.0.0' });
    await emptyServer.server.connect(serverSide);
    await emptyClient.connect(clientSide);
    const result = await emptyClient.callTool({ name: 'scan_routes', arguments: {} });
    assert.strictEqual(result.isError, true);
    assert.ok(trailText(result).includes(join(fs.realpathSync(emptyProject), 'lib')) || trailText(result).includes(join(emptyProject, 'lib')), trailText(result));
    await emptyClient.close();
  } finally {
    fs.rmSync(emptyProject, { recursive: true, force: true });
  }
});
await trailClient.close();
fs.rmSync(trailTemp, { recursive: true, force: true });

// ---- Android runtime adapter (mock Appium server) -------------------------
const appiumRequests = [];
const mockAppium = http.createServer((request, response) => {
  const chunks = [];
  request.on('data', (chunk) => chunks.push(chunk));
  request.on('end', () => {
    const body = Buffer.concat(chunks).toString('utf8');
    appiumRequests.push({ method: request.method, url: request.url, body });
    response.setHeader('content-type', 'application/json');
    if (request.method === 'POST' && request.url === '/session') {
      response.end(JSON.stringify({ value: { sessionId: 'mock-appium-session', capabilities: {} } }));
    } else if (request.method === 'GET' && request.url === '/session/mock-appium-session/source') {
      response.end(JSON.stringify({ value: '<hierarchy><node resource-id="auth.login.submit" enabled="true" clickable="true"/><node resource-id="auth.login.email" enabled="true" clickable="true"/></hierarchy>' }));
    } else if (request.method === 'POST' && request.url === '/session/mock-appium-session/elements') {
      const parsed = JSON.parse(body);
      const id = parsed.value.includes('auth.login.email') ? 'email-element' : 'submit-element';
      response.end(JSON.stringify({ value: [{ 'element-6066-11e4-a52e-4f735466cecf': id }] }));
    } else {
      response.end(JSON.stringify({ value: null }));
    }
  });
});
// Node's default 5 s keep-alive timeout races the client's pooled socket when the
// session steps below take longer than that (seen as ECONNRESET); keep it open.
mockAppium.keepAliveTimeout = 120_000;
await new Promise((resolve) => mockAppium.listen(0, '127.0.0.1', resolve));
const address = mockAppium.address();
const mockAppiumUrl = `http://127.0.0.1:${address.port}`;

const startSessionRes = await client.callTool({
  name: 'start_android_session',
  arguments: { appiumUrl: mockAppiumUrl, appPackage: 'com.example.app' },
});
const automationSession = JSON.parse(startSessionRes.content[0].text);
check('start_android_session connects to an existing Appium server', () => {
  assert.strictEqual(automationSession.ok, true);
  assert.ok(automationSession.sessionId);
});

for (const badUrl of ['http://169.254.169.254', 'http://intranet.example.com:4723', 'ftp://127.0.0.1', 'http://user:pw@127.0.0.1:4723']) {
  const refused = await client.callTool({
    name: 'start_android_session',
    arguments: { appiumUrl: badUrl, appPackage: 'com.example.app' },
  });
  check(`start_android_session refuses ${badUrl}`, () => {
    assert.strictEqual(refused.isError, true);
    assert.match(refused.content[0].text, /localhost|http or https|credentials/);
  });
}

const runtimeInspectRes = await client.callTool({
  name: 'inspect_runtime_ui',
  arguments: { sessionId: automationSession.sessionId },
});
const runtimeInspect = JSON.parse(runtimeInspectRes.content[0].text);
check('inspect_runtime_ui correlates runtime identifiers to Dart source', () => {
  assert.strictEqual(runtimeInspect.count, 2);
  const submit = runtimeInspect.nodes.find((node) => node.identifier === 'auth.login.submit');
  assert.ok(submit);
  assert.strictEqual(submit.sourceReferences[0].path, 'lib/semantics_screen.dart');
});

const guardedTapRes = await client.callTool({
  name: 'tap_interactive',
  arguments: { sessionId: automationSession.sessionId, identifier: 'auth.login.submit' },
});
const guardedTap = JSON.parse(guardedTapRes.content[0].text);
check('consequential taps require a bound confirmation token', () => {
  assert.strictEqual(guardedTap.status, 'confirmation_required');
  assert.ok(guardedTap.confirmationToken);
});

const confirmedTapRes = await client.callTool({
  name: 'tap_interactive',
  arguments: {
    sessionId: automationSession.sessionId,
    identifier: 'auth.login.submit',
    confirmationToken: guardedTap.confirmationToken,
  },
});
const confirmedTap = JSON.parse(confirmedTapRes.content[0].text);
check('confirmed tap resolves one exact identifier and clicks it', () => {
  assert.strictEqual(confirmedTap.ok, true);
  assert.ok(appiumRequests.some((entry) => entry.url.endsWith('/element/submit-element/click')));
});

const enterTextRes = await client.callTool({
  name: 'enter_interactive_text',
  arguments: { sessionId: automationSession.sessionId, identifier: 'auth.login.email', text: 'private@example.com' },
});
const enterText = JSON.parse(enterTextRes.content[0].text);
check('text-entry results are redacted', () => {
  assert.strictEqual(enterText.value, '[REDACTED]');
  assert.strictEqual(enterText.enteredCharacters, 19);
  assert.ok(!JSON.stringify(enterText).includes('private@example.com'));
});

await client.callTool({ name: 'end_android_session', arguments: { sessionId: automationSession.sessionId } });
await new Promise((resolve) => mockAppium.close(resolve));

// ---- WebP conversion (preview -> apply) -------------------------------------
{
  const { createRequire } = await import('node:module');
  const os = await import('node:os');
  const { Jimp } = createRequire(import.meta.url)(join(repoRoot, 'node_modules', 'jimp'));
  const webpRoot = fs.mkdtempSync(join(os.tmpdir(), 'fcm-mcp-webp-'));
  const writeGradientPng = async (file) => {
    const size = 128;
    const image = new Jimp({ width: size, height: size, color: 0xffffffff });
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const r = Math.round((x / size) * 255);
        const g = Math.round((y / size) * 255);
        image.bitmap.data.writeUInt32BE(((r << 24) | (g << 16) | 0x80ff) >>> 0, (y * size + x) * 4);
      }
    }
    fs.mkdirSync(dirname(file), { recursive: true });
    fs.writeFileSync(file, await image.getBuffer('image/png'));
  };
  fs.writeFileSync(join(webpRoot, 'pubspec.yaml'), 'name: sample\nflutter:\n  assets:\n    - assets/images/\n');
  await writeGradientPng(join(webpRoot, 'assets', 'images', 'hero.png'));
  await writeGradientPng(join(webpRoot, 'assets', 'images', 'other.png'));
  fs.mkdirSync(join(webpRoot, 'lib'), { recursive: true });
  fs.writeFileSync(join(webpRoot, 'lib', 'main.dart'), "const hero = 'assets/images/hero.png';\nconst other = 'assets/images/other.png';\n");

  const webpServer = createServer(webpRoot);
  const [webpClientTransport, webpServerTransport] = InMemoryTransport.createLinkedPair();
  const webpClient = new Client({ name: 'smoke-webp', version: '0.0.0' });
  await Promise.all([webpServer.connect(webpServerTransport), webpClient.connect(webpClientTransport)]);
  const call = async (name, args) => {
    const res = await webpClient.callTool({ name, arguments: args });
    return { isError: res.isError === true, data: JSON.parse(res.content[0].text) };
  };

  const preview = await call('preview_webp_conversion', {});
  check('preview_webp_conversion reports savings and writes nothing', () => {
    assert.strictEqual(preview.data.ok, true);
    assert.ok(preview.data.previewId);
    assert.strictEqual(preview.data.summary.convertible, 2);
    assert.ok(preview.data.summary.bytesSaved > 0);
    assert.ok(fs.existsSync(join(webpRoot, 'assets', 'images', 'hero.png')));
    assert.ok(!fs.existsSync(join(webpRoot, 'assets', 'images', 'hero.webp')));
  });

  const unknown = await call('apply_webp_conversion', { previewId: '00000000-0000-4000-8000-000000000000' });
  check('apply_webp_conversion refuses an unknown preview', () => {
    assert.strictEqual(unknown.isError, true);
  });

  const unsafe = await call('preview_webp_conversion', { assetsPath: '../outside' });
  check('preview_webp_conversion rejects folders outside the project', () => {
    assert.strictEqual(unsafe.isError, true);
  });

  const applied = await call('apply_webp_conversion', { previewId: preview.data.previewId });
  check('apply_webp_conversion converts, deletes originals and rewrites references', () => {
    assert.strictEqual(applied.data.ok, true);
    assert.strictEqual(applied.data.converted, 2);
    assert.ok(fs.existsSync(join(webpRoot, 'assets', 'images', 'hero.webp')));
    assert.ok(!fs.existsSync(join(webpRoot, 'assets', 'images', 'hero.png')));
    const dart = fs.readFileSync(join(webpRoot, 'lib', 'main.dart'), 'utf8');
    assert.ok(dart.includes("'assets/images/hero.webp'") && dart.includes("'assets/images/other.webp'"));
  });

  const reused = await call('apply_webp_conversion', { previewId: preview.data.previewId });
  check('a preview can only be applied once', () => {
    assert.strictEqual(reused.isError, true);
  });

  // A preview goes stale when the project changes underneath it.
  await writeGradientPng(join(webpRoot, 'assets', 'images', 'late.png'));
  fs.appendFileSync(join(webpRoot, 'lib', 'main.dart'), "const late = 'assets/images/late.png';\n");
  const stale = await call('preview_webp_conversion', {});
  fs.writeFileSync(join(webpRoot, 'lib', 'dynamic.dart'), "String path(String n) => 'assets/images/$n.png';\n");
  const staleApply = await call('apply_webp_conversion', { previewId: stale.data.previewId });
  check('apply_webp_conversion refuses a preview made stale by a later change', () => {
    assert.strictEqual(staleApply.isError, true);
    assert.ok(fs.existsSync(join(webpRoot, 'assets', 'images', 'late.png')));
  });

  await webpClient.close();
  await webpServer.close();
  fs.rmSync(webpRoot, { recursive: true, force: true });
}

await client.close();
await server.close();

resetFixture();

console.log(`\n${failures === 0 ? 'ALL SMOKE TESTS PASSED' : `${failures} FAILURE(S)`}`);
process.exit(failures === 0 ? 0 : 1);
