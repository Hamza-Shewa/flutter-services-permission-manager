#!/usr/bin/env node
/**
 * Checks what `vsce package` would put in the .vsix, without building one.
 *
 * Fails when a file the extension needs at runtime is missing, or when
 * something that must not ship (tests, type declarations, tool configs)
 * is included. Run after `npm run vscode:prepublish`, so `out/` and
 * `mcp-server/out/` exist: `npm run package:check` does both.
 */
'use strict';

const path = require('path');
const { listFiles } = require('@vscode/vsce');

const ROOT = path.resolve(__dirname, '..');

/** Files the packaged extension cannot work without. */
const REQUIRED = [
    'package.json',
    'README.md',
    'CHANGELOG.md',
    'out/extension.js',
    'out/features/trail/route-graph.js',
    'out/features/semantics/scanner.js',
    'mcp-server/package.json',
    'mcp-server/out/index.js',
    'mcp-server/out/trail.js',
    'scripts/run-mcp-server.mjs',
    'scripts/check-unused-assets.js',
    'scripts/scan-interactives.js',
    'scripts/convert-images-to-webp.js',
    'src/flutter-config.html',
    'src/webview-utils.js',
    'src/webview/frontend/core/api.js',
    'src/webview/frontend/features/trail/trail.js',
    'src/webview/frontend/features/trail/trail-logic.js',
    'src/webview/frontend/trail-diagram/diagram.js',
    'src/webview/frontend/trail-diagram/diagram-logic.js',
    'out/vendor/mermaid/mermaid.min.js',
    'out/vendor/mermaid/LICENSE',
    'src/categorized-android-permissions.json',
    'src/categorized-ios-permissions.json',
    'src/permission-mapping.json',
    'src/services-config.json',
];

/** File names that must be present somewhere in the package (dependency assets). */
const REQUIRED_NAMES = ['tree-sitter-dart.wasm', 'web-tree-sitter.wasm', 'index_bg.wasm', 'webp_enc.wasm', 'webp_dec.wasm'];

/** What must never ship, with the reason shown when it does. */
const FORBIDDEN = [
    { pattern: /^out\/test\//, why: 'compiled tests and test helpers' },
    { pattern: /^src\/test\//, why: 'test sources and fixtures' },
    { pattern: /^(src|mcp-server\/src)\/.*\.ts$/, why: 'TypeScript sources' },
    { pattern: /\.d\.[cm]?ts$/, why: 'type declarations, never loaded at runtime' },
    { pattern: /\.map$/, why: 'source maps' },
    { pattern: /^coverage\//, why: 'coverage reports' },
    { pattern: /^\.c8rc$/, why: 'coverage tool configuration' },
    { pattern: /^mcp-server\/(test-fixture\/|smoke-test\.mjs$)/, why: 'MCP server tests' },
    { pattern: /^src\/permission-sources\//, why: 'catalog generator inputs' },
    { pattern: /^scripts\/(build-permission-catalog\.js|check-package-contents\.js|restructure-features\.ps1)$/, why: 'development-only scripts' },
    { pattern: /\.vsix$/, why: 'an earlier package' },
    { pattern: /(^|\/)\.env(\..*)?$/, why: 'environment files' },
    { pattern: /^(CLAUDE|GEMINI|AGENTS)\.md$/, why: 'agent guides' },
];

async function main() {
    const files = (await listFiles({ cwd: ROOT })).map((file) => file.split(path.sep).join('/'));
    const present = new Set(files);
    const names = new Set(files.map((file) => file.slice(file.lastIndexOf('/') + 1)));
    const problems = [];

    for (const file of REQUIRED) {
        if (!present.has(file)) {
            problems.push(`missing: ${file}`);
        }
    }
    for (const name of REQUIRED_NAMES) {
        if (!names.has(name)) {
            problems.push(`missing: a file named ${name}`);
        }
    }
    for (const { pattern, why } of FORBIDDEN) {
        const hits = files.filter((file) => pattern.test(file));
        if (hits.length > 0) {
            const sample = hits.slice(0, 3).join(', ');
            problems.push(`must not ship (${why}): ${hits.length} file(s), e.g. ${sample}`);
        }
    }

    if (problems.length > 0) {
        console.error(`Package contents check failed (${files.length} files listed):`);
        for (const problem of problems) {
            console.error(`  - ${problem}`);
        }
        process.exitCode = 1;
        return;
    }
    console.log(`Package contents OK: ${files.length} files, nothing missing, nothing that must not ship.`);
}

main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
