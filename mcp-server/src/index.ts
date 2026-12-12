#!/usr/bin/env node
/**
 * Flutter Config Manager — Model Context Protocol server.
 *
 * Lets AI agents inspect and edit a Flutter project's Android/iOS/macOS
 * permissions, service integrations, and ARB/JSON translations, reusing the
 * exact pure logic the VS Code extension uses.
 *
 * Project resolution (first match wins):
 *   1. CLI flag:    node out/index.js --project /path/to/project
 *   2. Env var:     FCM_MCP_PROJECT=/path/to/project
 *   3. cwd:         the directory the client starts the server in; a subfolder of the
 *                   project (lib/, android/...) resolves to the folder with pubspec.yaml
 *
 * A user-level registration passes none of these, so one server entry serves every project.
 */

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';

import {
  discoverProjectFiles,
  getProjectInfo,
  readProjectName,
  resolveProjectRoot,
  type PlatformFile,
} from './host.js';
import {
  addPermissionSchema,
  addPermissionTool,
  auditPermissionsSchema,
  auditPermissionsTool,
  listPermissionsSchema,
  listPermissionsTool,
  removePermissionSchema,
  removePermissionTool,
} from './permissions.js';
import {
  addTranslationLocaleSchema,
  addTranslationLocaleTool,
  listTranslationsSchema,
  listTranslationsTool,
  translateLocaleSchema,
  translateLocaleTool,
} from './translations.js';
import { loadServicesConfig } from './host.js';
import {
  applySemanticsFixesSchema,
  applySemanticsFixesTool,
  previewSemanticsFixesSchema,
  previewSemanticsFixesTool,
  scanInteractivesSchema,
  scanInteractivesTool,
} from './semantics.js';
import {
  assertRuntimeSchema,
  assertRuntimeTool,
  automationHealthSchema,
  automationHealthTool,
  backRuntimeSchema,
  backRuntimeTool,
  endAndroidSessionSchema,
  endAndroidSessionTool,
  enterRuntimeTextSchema,
  enterRuntimeTextTool,
  inspectRuntimeSchema,
  inspectRuntimeTool,
  screenshotRuntimeSchema,
  screenshotRuntimeTool,
  scrollRuntimeSchema,
  scrollRuntimeTool,
  selectRuntimeOptionSchema,
  selectRuntimeOptionTool,
  startAndroidSessionSchema,
  startAndroidSessionTool,
  tapRuntimeSchema,
  tapRuntimeTool,
  waitRuntimeSchema,
  waitRuntimeTool,
} from './android-automation.js';
import {
  findRoutePathsSchema,
  findRoutePathsTool,
  listTrailsSchema,
  listTrailsTool,
  saveTrailSchema,
  saveTrailTool,
  scanRoutesSchema,
  scanRoutesTool,
} from './trail.js';
import {
  applyWebpConversionTool,
  applyWebpSchema,
  previewWebpConversionTool,
  previewWebpSchema,
} from './webp.js';

const SERVER_NAME = 'flutter-config-manager';
const SERVER_VERSION = '1.2.0';

/** Create an McpServer with every tool registered against the given project. */
export function createServer(root: string): McpServer {
  const files: PlatformFile[] = discoverProjectFiles(root);
  const server = new McpServer({ name: SERVER_NAME, version: SERVER_VERSION });

  server.registerTool(
    'get_project_info',
    {
      title: 'Get Flutter project info',
      description:
        'Returns the resolved Flutter project root, project name, whether it is a Flutter project, and which platform files (AndroidManifest.xml, Info.plist, Podfile, AppDelegate.swift, entitlements, …) were discovered.',
      inputSchema: z.object({}),
    },
    async () => {
      const info = getProjectInfo(root);
      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify(
              {
                rootPath: info.rootPath,
                projectName: info.projectName,
                isFlutter: info.isFlutter,
                files: info.files.map((f) => ({ kind: f.kind, path: f.relativePath })),
              },
              null,
              2,
            ),
          },
        ],
      };
    },
  );

  server.registerTool(
    'list_permissions',
    {
      title: 'List project permissions',
      description:
        'Lists the permissions currently present in the Android manifest and iOS/macOS Info.plist files with catalog metadata (description, category, API level, deprecation, equivalents), the attributes of each element (maxSdkVersion, usesPermissionFlags, sdk-23, tools:node), the entries removed by the manifest merger (tools:node="remove"), the project SDK levels, and variant advice.',
      inputSchema: listPermissionsSchema,
    },
    async (args) => listPermissionsTool(files, args as Record<string, unknown>, root),
  );

  server.registerTool(
    'audit_permissions',
    {
      title: 'Audit permission variants',
      description:
        'Read-only. Reads minSdk / targetSdk / compileSdk (Groovy or Kotlin DSL, flutter.* defaults), AGP / Gradle and the iOS deployment target, then reports for every declared permission whether it applies: missing maxSdkVersion / usesPermissionFlags variants (READ_EXTERNAL_STORAGE, WRITE_EXTERNAL_STORAGE, legacy Bluetooth, BODY_SENSORS -> Health Connect...), deprecated / removed / newer-than-compileSdk permissions, Play policy notes, tools:node="remove" entries, and iOS pairs (NSLocalNetworkUsageDescription + NSBonjourServices...). Items with "fix" can be applied with add_permission.',
      inputSchema: auditPermissionsSchema,
    },
    async (args) => auditPermissionsTool(files, args as Record<string, unknown>, root),
  );

  server.registerTool(
    'add_permission',
    {
      title: 'Add a permission',
      description:
        'Adds a permission (or updates its attributes) in the Android manifest and/or iOS/macOS Info.plist. Android: "CAMERA", "android.permission.CAMERA", "health.READ_STEPS" or a vendor name, with optional maxSdkVersion / minSdkVersion / usesPermissionFlags / sdk23 / toolsNode. iOS: an Info.plist key with a string, boolean, array or dictionary value. Non-destructive: other elements, their attributes, tools:node="remove" lines, comments and <queries> are preserved. Returns the advice for the permission.',
      inputSchema: addPermissionSchema,
    },
    async (args) => addPermissionTool(files, args as Record<string, unknown>, root),
  );

  server.registerTool(
    'remove_permission',
    {
      title: 'Remove a permission',
      description:
        'Removes a permission from the Android manifest and/or iOS/macOS Info.plist. Use the full constant for Android (e.g. "android.permission.CAMERA") or the NS key for iOS (e.g. "NSCameraUsageDescription").',
      inputSchema: removePermissionSchema,
    },
    async (args) => removePermissionTool(files, args as Record<string, unknown>, root),
  );

  server.registerTool(
    'list_services',
    {
      title: 'List available service integrations',
      description:
        'Lists the extension’s third-party service integrations, required fields, native changes, runtime constants, and setup notes.',
      inputSchema: z.object({}),
    },
    async () => {
      const config = loadServicesConfig();
      const services = Array.isArray(config) ? config : config.services;
      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify(services ?? config, null, 2),
          },
        ],
      };
    },
  );

  server.registerTool(
    'list_translations',
    {
      title: 'List translation files',
      description:
        'Lists the ARB / JSON translation files in the project (auto-discovered under l10n/translations/locales dirs, or the provided dir), with locale, file path, and key count.',
      inputSchema: listTranslationsSchema,
    },
    async (args) => listTranslationsTool(root, args as Record<string, unknown>),
  );

  server.registerTool(
    'translate_locale',
    {
      title: 'Translate a locale file',
      description:
        'Machine-translates a locale file (ARB/JSON) from the reference locale using a free keyless provider chain (MyMemory → Google → LibreTranslate). Optionally only fill missing keys (missingOnly). Persists changes to disk.',
      inputSchema: translateLocaleSchema,
    },
    async (args) => translateLocaleTool(root, args as Record<string, unknown>),
  );

  server.registerTool(
    'add_translation_locale',
    {
      title: 'Add a translation locale',
      description:
        'Creates a new translation file for a locale, inheriting all reference keys as empty values. Nested structure is preserved. Persists the new file to disk next to the reference file (or the provided dir).',
      inputSchema: addTranslationLocaleSchema,
    },
    async (args) => addTranslationLocaleTool(root, args as Record<string, unknown>),
  );

  server.registerTool(
    'scan_interactives',
    {
      title: 'Scan interactive Flutter widgets',
      description:
        'Statically inventories interactive widgets under lib/, grouped by source file, with exact references, confidence, accessibility readiness, automation identifier readiness, and opaque-surface warnings. Also resolves project-owned widgets through imports: `widgets` lists shared controls in fix order (base widgets before the widgets that wrap them) with their semantics contract, call-site counts and the parameters to add, `composites` lists reused widgets with several controls (they need a required identifier prefix), and each finding carries its role, owning component, resolved definition and a `remediation` (shared-widget, pass-contract, composite-prefix, reuse-wrapper, builtin-label, wrap, manual). This is a confidence-based audit, not a runtime completeness guarantee.',
      inputSchema: scanInteractivesSchema,
      annotations: { readOnlyHint: true, destructiveHint: false },
    },
    async (args) => scanInteractivesTool(root, args as Record<string, unknown>),
  );

  server.registerTool(
    'scan_routes',
    {
      title: 'Scan the app route graph',
      description:
        'Statically extracts the Flutter app\'s screens and navigation. Routers read: go_router (including typed routes), auto_route, Fluro, GetX, flutter_modular, Beamer, Routemaster, VRouter, Qlevar, Sailor and the built-in Navigator (named route maps, onGenerateRoute switch/if tables, MaterialPageRoute); also bottom-navigation shells and tabs, redirects, helper methods that wrap navigation, and sheets/dialogs. The default answer is small: totals, `routers` (which routing packages the project uses and how well each is read), `navigationStyles` (per style of navigation, how many call sites were seen, resolved, left unresolved or deliberately not drawn), the entry routes, diagnostics, `lists` (the size of every list) and a compact route list (id, path, widget; `shownAs` when a sheet or dialog is shown under a route name, `shell` on a tab and `tabs` on a shell route `shell:<Widget>`, `widgetCandidates` when the imports do not decide which class a route builds). Use `route` for one route with its incoming and outgoing edges; `list` to page through edges, unattributed (edges whose source screen is unknown), unresolved (calls whose destination could not be read, each with a `reason`), helpers or diagnostics; `folder` to keep what is declared or called in one folder; `offset`/`limit` to page; `detail: "full"` for whole objects with source positions (paged like the rest). Every answer stays within `maxBytes` and says in `truncated` how to get what was cut. An edge row has from, to, navigation (push, go, replace, overlay, redirect, tab, or pop for a return to a route that is already open), trigger (user tap, state listener, redirect), guards (the if/switch/ternary conditions around the call), `at` (file:line), `attribution` (how the source screen was found: class > file > composition > folder > shared > unresolved) and `certainty`: `extracted` (read from the code), `inferred` (a rule filled a gap) or `ambiguous` (several readings; `reason` says which), plus `via` when the call runs inside a callback handed to a dialog or sheet. The graph is kept per project until a Dart file under lib/ or pubspec.yaml changes; `refresh: true` forces a rescan. It cannot see conditions that live in Bloc state, first-launch logic or destinations computed at runtime: read the cited source for those, and treat `inferred` and `ambiguous` edges as leads to confirm.',
      inputSchema: scanRoutesSchema,
      annotations: { readOnlyHint: true, destructiveHint: false },
    },
    async (args) => scanRoutesTool(root, args as Record<string, unknown>),
  );

  server.registerTool(
    'find_route_paths',
    {
      title: 'Find navigation paths to a screen',
      description:
        'Finds chains of screens from the app entry (or `from`) to the target `to`, shortest and most certain first. `from` and `to` can be a route id, a path (a concrete location such as /user/42 matches /user/:id), a name, a widget class or the route name a sheet or dialog is shown under; when several routes match, the answer is `ambiguous` with the candidates and nothing is picked for you. A `pop` edge is never followed: it returns to a route that is already open. Each path has `certainty` (that of its weakest hop) and one compact line per hop: from, to, navigation, trigger, guards, certainty, `at` (file:line of its most certain edge), `through` when the call belongs to the shell around a tab, `reason` when the hop is ambiguous, `via` for a callback of a dialog or sheet, and `otherEdges` for further calls behind the hop (`detail: "full"` returns the edge objects). When no path exists, `noPath` says what is known instead: a summary, the routes with a call into the target (and the option that excluded them, if any), the calls without a known source screen that lead towards it (`gaps`, with candidate screens), the closest route the start can reach, and whether relaxing `includeOverlays` / `includeWeakAttribution` / `maxDepth` would give a path; `unattributedIntoTarget` lists edges into the target whose source screen is unknown; `ambiguous.total` counts every matching route, `candidates` lists the first of them. Answers stay within `maxBytes` (`truncated` says what was cut); a single path too large for the budget is given in compact form, or as its `routes` with only the certainty and `at` of each hop (`cut: true`). Candidate chains only: confirm each hop in the cited source before treating it as the user journey.',
      inputSchema: findRoutePathsSchema,
      annotations: { readOnlyHint: true, destructiveHint: false },
    },
    async (args) => findRoutePathsTool(root, args as Record<string, unknown>),
  );

  server.registerTool(
    'list_trails',
    {
      title: 'List saved trails',
      description:
        'Lists the user journeys ("trails") saved in .flutter-config-manager/trails.json, each with `issues` for routes or files that no longer exist in the code. `id` returns one trail with its steps, paged by `offset` and `limit` (`page.nextOffset` gives the next page); without `id`, `offset` and `limit` page through the trails, each listed whole while it fits and otherwise by its header (`steps` and `issues` are then counts). Entries of the file that are not valid trails are skipped and reported in `invalidEntries`, not fatal. Answers stay within `maxBytes` (`truncated` says what was cut and how to get the rest).',
      inputSchema: listTrailsSchema,
      annotations: { readOnlyHint: true, destructiveHint: false },
    },
    async (args) => listTrailsTool(root, args as Record<string, unknown>),
  );

  server.registerTool(
    'save_trail',
    {
      title: 'Save a user journey trail',
      description:
        'Saves (or replaces, by id) one user journey in .flutter-config-manager/trails.json so the Trail tab can show it. Without `id`, the id is derived from the title and a saved trail with the same title is replaced; when a trail with a different title already has that id (long titles share their first 64 characters), the new trail is saved under the id with a short suffix (`-2`, `-3`, …) and the answer says so in `idChanged` and `warnings`. Keys of a replaced trail and of its steps (same step id) that this schema does not define are kept. A trail is an ordered list of steps; each step has a title, a kind (screen, sheet, dialog, action, decision, outcome), an optional `route` that must be a route id from scan_routes, an optional `source` file (project-relative, must exist), an optional `condition` for steps that only sometimes happen (set `optional` too), and `branches` ({label, to: step id}) for alternative continuations such as failure. Nothing is written unless every route, file and branch target validates; the error lists what to fix. Only call this after reading the code for the journey.',
      inputSchema: saveTrailSchema,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    },
    async (args) => saveTrailTool(root, args as Record<string, unknown>),
  );

  server.registerTool(
    'preview_semantics_fixes',
    {
      title: 'Preview reviewed Flutter semantics fixes',
      description:
        'Builds a non-mutating, content-hashed preview for selected scan occurrence IDs and reviewed dotted Semantics.identifier values. Returns a short-lived preview ID required by apply_semantics_fixes.',
      inputSchema: previewSemanticsFixesSchema,
      annotations: { readOnlyHint: true, destructiveHint: false },
    },
    async (args) => previewSemanticsFixesTool(root, args as Record<string, unknown>),
  );

  server.registerTool(
    'apply_semantics_fixes',
    {
      title: 'Apply a reviewed Flutter semantics preview',
      description:
        'Applies a previously generated, unexpired semantics preview only when every source hash still matches. The preview is single-use and cannot bypass scanner exclusions or validation.',
      inputSchema: applySemanticsFixesSchema,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
    },
    async (args) => applySemanticsFixesTool(root, args as Record<string, unknown>),
  );

  server.registerTool(
    'preview_webp_conversion',
    {
      title: 'Preview converting PNG/JPEG assets to WebP',
      description:
        'Read-only. Encodes the PNG/JPG/JPEG files declared as assets in pubspec.yaml to WebP in memory and reports, per image, the size before/after and the quality (PSNR), or why it is skipped (path built at runtime, partial file name, tool config such as flutter_launcher_icons, size/quality not better, name clash). Returns a previewId for apply_webp_conversion. Usually 40-70% smaller with almost no visible change; Flutter reads WebP natively on every platform.',
      inputSchema: previewWebpSchema,
      annotations: { readOnlyHint: true, destructiveHint: false },
    },
    async (args) => previewWebpConversionTool(root, args as Record<string, unknown>),
  );

  server.registerTool(
    'apply_webp_conversion',
    {
      title: 'Apply a previewed WebP conversion',
      description:
        'Writes the .webp files from a preview, deletes the original PNG/JPEG files and rewrites the string-literal references to them in Dart, JSON and pubspec.yaml (unless the preview was made with keepOriginals). Refused when the preview is unknown, expired (15 minutes), already used, or the images/references changed since. Afterwards run flutter analyze, the tests and the app: paths built from variables cannot be detected.',
      inputSchema: applyWebpSchema,
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false },
    },
    async (args) => applyWebpConversionTool(root, args as Record<string, unknown>),
  );

  server.registerTool(
    'check_android_automation',
    {
      title: 'Check Android automation prerequisites',
      description: 'Read-only health check for Android SDK, adb, emulator, Appium, UiAutomator2, connected devices, and the configured Appium server. It never installs or starts anything.',
      inputSchema: automationHealthSchema,
      annotations: { readOnlyHint: true, destructiveHint: false },
    },
    async (args) => automationHealthTool(args as Record<string, unknown>),
  );

  server.registerTool(
    'start_android_session',
    {
      title: 'Start an Android Appium session',
      description: 'Connects to an existing Appium UiAutomator2 server and starts a session for an APK or installed package. Appium and emulator setup remain explicit prerequisites.',
      inputSchema: startAndroidSessionSchema,
      annotations: { readOnlyHint: false, destructiveHint: false },
    },
    async (args) => startAndroidSessionTool(root, args as Record<string, unknown>),
  );

  server.registerTool(
    'inspect_runtime_ui',
    {
      title: 'Inspect Android runtime semantics identifiers',
      description: 'Reads the current native accessibility hierarchy, reports exact semantics identifiers and duplicates, and correlates identifiers to static Dart source references. Each identifier is resolved to the control it names: role is control, wrapper (the identifier is on a parent of one control, whose state and label are reported), container (several controls inside) or passive (nothing to tap or type into).',
      inputSchema: inspectRuntimeSchema,
      annotations: { readOnlyHint: true, destructiveHint: false },
    },
    async (args) => inspectRuntimeTool(root, args as Record<string, unknown>),
  );

  server.registerTool(
    'tap_interactive',
    {
      title: 'Tap an exact semantics identifier',
      description: 'Taps exactly one Android element by Semantics.identifier. Missing and duplicate identifiers fail; consequential identifiers require a one-use confirmation token.',
      inputSchema: tapRuntimeSchema,
      annotations: { readOnlyHint: false, destructiveHint: true },
    },
    async (args) => tapRuntimeTool(args as Record<string, unknown>),
  );

  server.registerTool(
    'enter_interactive_text',
    {
      title: 'Enter text by semantics identifier',
      description: 'Clears and enters text into exactly one identified element. Entered values are redacted from results and are never logged by the tool.',
      inputSchema: enterRuntimeTextSchema,
      annotations: { readOnlyHint: false, destructiveHint: false },
    },
    async (args) => enterRuntimeTextTool(args as Record<string, unknown>),
  );

  server.registerTool(
    'select_interactive_option',
    {
      title: 'Select an identified option',
      description: 'Opens an exactly identified field and taps an exactly identified option. Consequential option identifiers require confirmation.',
      inputSchema: selectRuntimeOptionSchema,
      annotations: { readOnlyHint: false, destructiveHint: true },
    },
    async (args) => selectRuntimeOptionTool(args as Record<string, unknown>),
  );

  server.registerTool(
    'scroll_interactive',
    {
      title: 'Scroll an identified container',
      description: 'Performs an Appium scroll gesture scoped to exactly one identified container; it never falls back to guessed screen coordinates.',
      inputSchema: scrollRuntimeSchema,
      annotations: { readOnlyHint: false, destructiveHint: false },
    },
    async (args) => scrollRuntimeTool(args as Record<string, unknown>),
  );

  server.registerTool(
    'android_back',
    {
      title: 'Navigate back in Android',
      description: 'Invokes the Android back action for the active automation session.',
      inputSchema: backRuntimeSchema,
      annotations: { readOnlyHint: false, destructiveHint: false },
    },
    async (args) => backRuntimeTool(args as Record<string, unknown>),
  );

  server.registerTool(
    'wait_for_interactive',
    {
      title: 'Wait for an identified element state',
      description: 'Waits up to 30 seconds for an exact semantics identifier to become present or absent.',
      inputSchema: waitRuntimeSchema,
      annotations: { readOnlyHint: true, destructiveHint: false },
    },
    async (args) => waitRuntimeTool(args as Record<string, unknown>),
  );

  server.registerTool(
    'assert_interactive_state',
    {
      title: 'Assert an identified element state',
      description: 'Asserts that an exact semantics identifier is present, absent, enabled, or disabled. Enabled and disabled are read from the control the identifier names, also when Flutter exports the identifier on a parent node of the button.',
      inputSchema: assertRuntimeSchema,
      annotations: { readOnlyHint: true, destructiveHint: false },
    },
    async (args) => assertRuntimeTool(args as Record<string, unknown>),
  );

  server.registerTool(
    'capture_android_screenshot',
    {
      title: 'Capture the Android session screenshot',
      description: 'Returns the current Appium session screenshot as PNG without persisting it to disk.',
      inputSchema: screenshotRuntimeSchema,
      annotations: { readOnlyHint: true, destructiveHint: false },
    },
    async (args) => screenshotRuntimeTool(args as Record<string, unknown>),
  );

  server.registerTool(
    'end_android_session',
    {
      title: 'End an Android automation session',
      description: 'Closes the Appium session and discards its confirmation tokens.',
      inputSchema: endAndroidSessionSchema,
      annotations: { readOnlyHint: false, destructiveHint: false },
    },
    async (args) => endAndroidSessionTool(args as Record<string, unknown>),
  );

  return server;
}

/** Main entry: connect the server to stdio. */
export async function main(): Promise<void> {
  let root: string;
  try {
    root = resolveProjectRoot();
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    process.stderr.write(`flutter-config-manager-mcp: ${message}\n`);
    process.exit(1);
  }

  const name = readProjectName(root);
  process.stderr.write(
    `flutter-config-manager-mcp: serving project "${name ?? pathBasename(root)}" at ${root}\n`,
  );

  const server = createServer(root);
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

function pathBasename(p: string): string {
  return p.split(/[\\/]/).pop() ?? p;
}

// Allow running directly (node out/index.js) or as a bin.
const isMain =
  process.argv[1] &&
  process.argv[1].replace(/\\/g, '/').endsWith('mcp-server/out/index.js');

if (isMain) {
  main().catch((err) => {
    process.stderr.write(`flutter-config-manager-mcp: fatal ${err}\n`);
    process.exit(1);
  });
}
