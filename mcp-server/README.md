# Flutter Config Manager MCP Server

A [Model Context Protocol](https://modelcontextprotocol.io) server that lets AI
agents inspect and edit a Flutter project the same way the **Flutter Config
Manager** VS Code extension does — permissions, service integrations,
ARB/JSON translations, Flutter semantics audits, and optional Android UI
automation.

It reuses the extension's **pure, VS Code-free** compiled modules
(`out/core/platform/*`, `out/features/localization/arb-core.js`, …), so any edit
it makes is byte-for-byte identical to what the VS Code UI produces.

## Tools

| Tool | Description |
|------|-------------|
| `get_project_info` | Resolved Flutter project root, project name, and discovered platform files (AndroidManifest.xml, Info.plist, Podfile, …). |
| `list_permissions` | Permissions currently present in the Android manifest and iOS/macOS Info.plist, with catalog metadata, each element's attributes (`maxSdkVersion`, `usesPermissionFlags`, sdk-23, `tools:node`), the entries removed by the manifest merger, the project SDK levels and variant advice. |
| `audit_permissions` | Read-only: minSdk/targetSdk/compileSdk, AGP/Gradle and iOS deployment target, plus advice (and mergeable fixes) for every declared permission. |
| `add_permission` | Add a permission, or change its `maxSdkVersion` / `minSdkVersion` / `usesPermissionFlags` / `sdk23` / `toolsNode`, on Android; add an iOS key with a string, boolean, array or dictionary value (preserves existing structure/comments and `tools:node="remove"` lines). |
| `remove_permission` | Remove a permission from Android and/or iOS (merger removals are kept). |
| `list_services` | Available third-party service integrations and their native/runtime setup metadata. |
| `list_translations` | ARB/JSON translation files in the project with locale and key counts. |
| `translate_locale` | Machine-translate a locale file from the reference locale (free keyless providers: MyMemory → Google → LibreTranslate). |
| `add_translation_locale` | Create a new locale file inheriting reference keys (empty values). |
| `scan_interactives` | Inventory interactive Flutter widgets with confidence, accessibility/automation status, opaque-surface warnings, and exact source references. |
| `scan_routes` | Extract the app's route graph (go_router, Navigator, bottom-navigation tabs, redirects, sheets/dialogs, routes passed as data, `popUntil` as `pop` edges). By default: totals, routers, `navigationStyles` (per style of navigation: seen, resolved, unresolved, not drawn), entry routes, diagnostics and a compact route list (id, path, widget; `shownAs`, `shell`, `tabs`, `widgetCandidates` where they apply). `route` returns one route with its outgoing and incoming edges (trigger, conditions, certainty, file:line); `list` (`routes`, `edges`, `unattributed`, `unresolved`, `helpers`, `diagnostics`) with `offset` / `limit` pages through a list; `folder` filters by source folder; `detail: "full"` returns whole objects. Answers of every Trail tool stay within `maxBytes` (2000 to 200000, default 20000) and say in `truncated` what was left out and how to get it; an item too large on its own is given in compact form. The graph is kept until a Dart file or `pubspec.yaml` changes; `refresh: true` forces a scan. |
| `find_route_paths` | Chains of screens from the app start (or `from`) to a target route, shortest and most certain first (`maxPaths`, default 3). `to` / `from` take an id, a path (`/user/42` matches `/user/:id`), a name, a widget class or the route name a sheet is shown under; several matches are answered with the candidates (and the total) instead of a guess. Per hop: from, to, navigation, trigger, guards, certainty and file:line, with `through` for a shell's call used from one of its tabs, `reason` when the hop is ambiguous and `via` for a dialog callback; `detail: "full"` adds the edges behind each hop. When there is no path, `noPath` says what is known (calls into the target, calls without a source screen, what the start reaches) instead of inventing one. |
| `list_trails` / `save_trail` | Read and save validated user-journey trails in `.flutter-config-manager/trails.json` (shown in the extension's Trail tab). `list_trails` takes an `id` for one trail, pages with `offset` / `limit` (the steps with `id`, the trails without) and reports entries of the file that are not trails; `save_trail` without `id` replaces the trail with the same title and never one with another title (the new trail gets a suffixed id, reported in `idChanged`); it writes under a lock, keeps unknown keys of the file and of a replaced trail, and refuses a file it cannot read, a file with invalid entries, or a path that leaves the project through a symbolic link. |
| `preview_semantics_fixes` | Build a non-mutating, short-lived preview for reviewed dotted `Semantics.identifier` values. |
| `apply_semantics_fixes` | Apply a single-use preview only while all source hashes still match. |
| `preview_webp_conversion` | Read-only: encode the PNG/JPG/JPEG assets declared in `pubspec.yaml` as WebP in memory and report size/quality per image, or why one is skipped. Returns a single-use `previewId`. |
| `apply_webp_conversion` | Write the `.webp` files, delete the originals and rewrite string-literal references in Dart/JSON/`pubspec.yaml`. Needs a fresh `previewId` and is refused if the images or references changed since. |
| `check_android_automation` | Check Android SDK, adb/emulator, Appium, UiAutomator2, devices, and server reachability without installing anything. |
| `start_android_session` / `end_android_session` | Manage a session on an existing Appium UiAutomator2 server. |
| `inspect_runtime_ui` | Read native accessibility identifiers, duplicates, and matching Dart source references. |
| `tap_interactive`, `enter_interactive_text`, `select_interactive_option` | Operate exact identifiers; ambiguous targets fail and consequential actions require confirmation. |
| `scroll_interactive`, `android_back`, `wait_for_interactive`, `assert_interactive_state` | Typed navigation, waiting, and assertion primitives. |
| `capture_android_screenshot` | Return the current screenshot as PNG without persisting it. |

## Project resolution

The server targets one Flutter project, resolved in this order:

1. CLI flag: `--project /path/to/project`
2. Env var: `FCM_MCP_PROJECT=/path/to/project`
3. The directory the client starts the server in. A subfolder of the project (`lib/`, `android/`, ...) resolves to the folder that holds `pubspec.yaml`.

A user-level registration (what **Connect MCP** writes) passes none of these, so one entry serves every project: start the client in the project you want to work on. A `--project` value that still contains an unexpanded `${...}` variable is ignored.

## Running it

### Via VS Code (automatic)

When installed, the **Flutter Config Manager** extension registers this server
through `contributes.mcpServerDefinitionProviders` (VS Code 1.93+). It spawns
the server with the editor's Node and runs it in the current workspace folder —
no setup needed. AI agents (Copilot, etc.) can then call the tools above.

### Standalone (Claude Desktop, Cursor, CLI, …)

The easiest setup is the **Connect MCP** button in the extension's top
navigation. It detects and configures Codex, Claude Code, Antigravity CLI, and Cursor
at user scope on Windows, macOS, and Linux. A standard `mcpServers` JSON block
is available for any other compatible client. Existing matching registrations
are disabled in the dialog, so repeated clicks do not create duplicates. Each
entry is bound to the current Flutter workspace and uses the editor's bundled
Node-compatible runtime; no separate `node` executable or project-level MCP
file is required.

Compile first (from the repo root):

```bash
npm install            # extension deps
npm run compile        # extension -> out/
npm run install:mcp    # mcp-server deps
npm run compile:mcp    # mcp-server -> mcp-server/out/
```

Then register the launcher:

```bash
# Claude Desktop / Cursor style config
node <repo-root>/scripts/run-mcp-server.mjs --project /path/to/flutter/app
```

Or use the server entry directly (it resolves `FCM_MCP_PROJECT` / cwd):

```bash
FCM_MCP_PROJECT=/path/to/flutter/app node <repo-root>/mcp-server/out/index.js
```

Example `claude_desktop_config.json` entry:

```json
{
  "mcpServers": {
    "flutter-config-manager": {
      "command": "node",
      "args": [
        "/absolute/path/to/flutter-services-permission-manager/scripts/run-mcp-server.mjs",
        "--project",
        "/absolute/path/to/your/flutter/app"
      ]
    }
  }
}
```

## Development

- Build: `npm run compile:mcp` (from the repo root)
- Smoke test (in-memory client against the fixture project): `npm run test:mcp`
- The server imports pure extension modules from `../out/**`; run `npm run compile`
  at the repo root first.

## Notes

- `translate_locale` makes outbound network calls to free keyless translation
  endpoints (Google `translate_a/single` with a browser client, plus MyMemory
  and LibreTranslate fallbacks). Everything else is fully offline.
- Semantics scanning covers `lib/**/*.dart`, excludes generated sources by
  default, and deliberately reports confidence rather than claiming runtime
  completeness. Configure custom widgets/callbacks through tool arguments or
  the environment passed by the VS Code extension.
- Identifier fixes require Flutter 3.19+ and cannot be applied without a fresh
  preview. Literal identifiers must be unique and use a dotted lower-case
  hierarchy such as `auth.login.submit`.
- Android automation is opt-in and connects to an existing Appium server. It
  does not install global tools, start an emulator, or use coordinate fallback.
- Text entered through runtime tools is redacted from tool results. Taps or
  selections whose identifiers imply submit, purchase, payment, transfer,
  deletion, permissions, confirmation, or sending require a one-use token tied
  to the current screen.
- File-editing tools only write inside the resolved project directory.
