# Third-party notices

## Dart Tree-sitter WASM grammar

- Package: `@lumis-sh/wasm-dart@0.26.3`
- License: MIT
- SHA-256: `f743e6ecda0447cf330d012e9c8dc4f784d2a8874dbdec4b929b0dde87faec79`
- Source: <https://github.com/leandrocp/lumis>

The package's `LICENSE` file is included in the packaged production dependency.
The extension verifies the WASM artifact checksum before loading it.

## Mermaid

- Package: `mermaid@12.4.1` (MIT), a development dependency: only its browser bundle ships
- SHA-256 of `dist/mermaid.min.js`: `9b5293fd4b93ee841010d1089147c585d2a29a7f9605070d2a0d8d3c32f90820`
- Source: <https://github.com/mermaid-js/mermaid>

Draws the Trail diagrams. `scripts/copy-webview-vendor.js` checks the bundle against the checksum above and copies it with
its `LICENSE` file to `out/vendor/mermaid/`, which is packaged. The bundle includes Mermaid's own dependencies (among
them d3, dagre-d3-es, DOMPurify, KaTeX, cytoscape and chevrotain, all under permissive licenses).

## WebP encoder/decoder (WASM)

- Packages: `@jsquash/webp@1.5.0` (Apache-2.0, repackaged from the Squoosh codecs, which embed Google's libwebp under the BSD-3-Clause license) and its dependency `wasm-feature-detect@1.9.0` (Apache-2.0)
- Source: <https://github.com/jamsinclair/jSquash>

Used by `scripts/convert-images-to-webp.js` to convert PNG/JPEG assets to WebP. Each package's `LICENSE` file is included in the packaged production dependency.
