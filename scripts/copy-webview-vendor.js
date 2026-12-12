#!/usr/bin/env node
/**
 * Copies the browser libraries the webviews load into `out/vendor/`, after checking each against a pinned SHA-256.
 *
 * Mermaid is a dev dependency on purpose: the package only needs its single-file browser bundle, not the ~130 MB
 * package and its dependency tree that vsce would ship if it were a runtime dependency. `npm run compile` runs this
 * after `tsc`. A checksum that does not match stops the build: a changed bundle (a new version, or a tampered one)
 * must be looked at, then pinned here together with the version in package.json.
 */
'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');

const VENDORED = [
    {
        name: 'mermaid',
        version: '12.4.1',
        files: [
            { from: 'node_modules/mermaid/dist/mermaid.min.js', to: 'out/vendor/mermaid/mermaid.min.js', sha256: '9b5293fd4b93ee841010d1089147c585d2a29a7f9605070d2a0d8d3c32f90820' },
            { from: 'node_modules/mermaid/LICENSE', to: 'out/vendor/mermaid/LICENSE', sha256: 'ec9fb67dcb25eccc416ed56e1aab819222c805a2a4bfe4cb19e7556bf2ffde80' },
        ],
    },
];

function sha256(file) {
    return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function main() {
    const problems = [];
    for (const library of VENDORED) {
        const manifest = path.join(ROOT, 'node_modules', library.name, 'package.json');
        if (!fs.existsSync(manifest)) {
            problems.push(`${library.name} is not installed: run npm install`);
            continue;
        }
        const installed = JSON.parse(fs.readFileSync(manifest, 'utf8')).version;
        if (installed !== library.version) {
            problems.push(`${library.name}: ${installed} is installed, ${library.version} is pinned`);
            continue;
        }
        for (const file of library.files) {
            const source = path.join(ROOT, file.from);
            const actual = sha256(source);
            if (actual !== file.sha256) {
                problems.push(`${file.from}: SHA-256 ${actual} does not match the pinned ${file.sha256}`);
                continue;
            }
            const target = path.join(ROOT, file.to);
            fs.mkdirSync(path.dirname(target), { recursive: true });
            fs.copyFileSync(source, target);
        }
    }
    if (problems.length > 0) {
        console.error('Vendored webview libraries were not copied:');
        for (const problem of problems) {
            console.error(`  - ${problem}`);
        }
        process.exitCode = 1;
    }
}

main();
