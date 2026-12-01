# Jot Documentation

**English** · [简体中文](zh-CN/README.md)

## Integrate `@jot-md/editor`

Start here if you want to embed the editor component in your web or desktop app:

- [Package Guide (`@jot-md/editor`)](../packages/editor/README.md) — Installation, Vite & React quick start, plugins, i18n, API summary, and troubleshooting
- [Editor Interaction & Configuration](guides/editor.md) — Modes, read-only control, shortcuts, search, tables, outline, focus management, and saving
- [Markdown Dialect & Extensions](guides/markdown.md) — Supported syntax, code fences (`commonmark-fence-language`), inline HTML (`html-inline`), quotes, and lists
- [Theming & Layout Customization](guides/theming.md) — CSS variables, dark/light themes, layout metrics, and selector guardrails

## Architecture & Internals

For understanding how main-thread input, Worker parsing, and virtual scrolling work together:

- [Editing Pipeline](architecture/editing-pipeline.md) — From keystroke to Rust/Wasm confirmation and DOM updates
- [Wire Protocol](architecture/protocol.md) — Main thread, Worker, and Wasm message contracts and revision safety
- [Virtual Layout & Scrolling](architecture/virtual-layout.md) — Projection windows, height estimation, and scroll compensation
- [Engineering Invariants & Pitfalls](architecture/regressions.md) — Key constraints across parsing, IME, tables, and virtual scrolling

## Contribute to Jot

For working inside the monorepo from source:

- [Contributing Guide](../CONTRIBUTING.md) — Reporting issues and submitting pull requests
- [Development & Testing](contributing/development.md) — Repository layout, Rust/TS/browser test suites, and `md-inspect`
- [Code Style & Checks](contributing/code-style.md) — Coding conventions and CI verification commands
- [Releasing & Deployment](contributing/releasing.md) — Maintainer guide for npm publishing and Demo deployment
