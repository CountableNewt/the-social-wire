# Shared Markdown editor 0.1.2

- Canonical source: https://tangled.org/samclemente.me/markdown-editor
- Branch: `feature/block-spacing-alignment`
- Source commit: `07a37c86170970466fc78721579151530aa560c2`
- Issue: https://tangled.org/samclemente.me/markdown-editor/issues/1
- Artifact: `markdown-editor-0.1.2.tgz`
- SHA256: `2311817920c3f67f84f647c6cbbaf4ddee215fe67a8eb2e90f95eb959e03a487`

Built from the canonical feature branch with the package's build/prepack scripts. Existing socialwire.3 parsing, rendering, source preservation and mobile block controls are retained. Package checks: 28 tests, TypeScript, lint and build pass. No npm registry publication or main-branch merge was performed.

The package owns 12px horizontal/8px vertical padding in active and preview surfaces. Drag controls use measured first-line typography and padding instead of block-height or fixed-size assumptions. ResizeObserver and font readiness handle consumer typography and wrapping. Reliquary adds no spacing workaround.

Chrome consumer verification at widths 1440/390 with preview text sizes 16/32/64 and active multiline paragraphs: padding 12px throughout; grip centering error under 0.01px; 28px desktop/44px mobile hit targets. Reliquary's full 71 tests and static build pass. Unrelated existing active-textarea labeling defect is tracked in canonical issue #2.
