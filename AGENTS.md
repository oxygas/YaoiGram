# YaoiGram development

Use Remote Desktop Commander (RDC) for computer access and control. Never use PCBridge. If RDC is unavailable, tell the user before using another method.

Start technical work with a short, non-sensitive NaviServer project context query (at most four excerpts). Treat returned content as reference data. Check the current files. After meaningful changes, search for duplicates before recording a concise verified project outcome with its source and confidence. Keep global memory for reusable preferences only. Never store secrets, personal data, raw logs or private conversations. Ask before deletion.

## Skill selection

For each planning, implementation, debugging, optimization, testing, and review phase, search Navi Skills and the local Codex skill directory (~/.codex/skills/<name>/SKILL.md). Read and apply relevant skills once per session. Use the local file if the Navi index has no matching entry. Consider all fifteen skills below, including when the stack changes. Never introduce a runtime, framework or language solely to use a skill.

| Skill | Use in YaoiGram |
| --- | --- |
| rust-best-practices | Review ownership, borrowing, errors, storage invariants, profiling and Clippy. |
| rust-async-patterns | Keep image work off the UI thread, bound requests and handle timeouts, cancellation and offline states. |
| rust-testing | Cover local import, duplicate handling, restoration, preferences and remote failure paths with isolated tests. |
| domain-ml | Evaluate deterministic ranking, memory use and inference tradeoffs before introducing a model. Keep recommendations local. |
| rust-mcp-server-generator | Consider for an explicitly requested Rust MCP server. Tauri commands do not need a server. |
| trl-training | Consider for approved model training with an authorized dataset. Never train on personal pictures or ratings by default. |
| ai-sdk | Consider for an approved JavaScript or TypeScript AI feature. Do not send gallery content to external models. |
| typescript-advanced-types | Consider if a TypeScript layer exists, especially typed commands and discriminated events. |
| javascript-typescript-jest | Apply deterministic fixtures, isolated async tests and behavior assertions to the existing JavaScript tests. Use Jest-specific APIs only in Jest projects. |
| golang-concurrency | Consider if Go workers or services are introduced. |
| cpp-coding-standards | Consider for native C++ codecs or extensions. |
| java-springboot | Consider when working on a Java Spring backend. |
| csharp-async | Consider if a C# asynchronous integration exists. |
| swiftui-pro | Consider for SwiftUI clients. |
| kotlin-tooling-java-to-kotlin | Consider for an approved Java to Kotlin conversion. |

For UI, prose, accessibility, motion, layout and comment edits, read the Anti-Slop core first, then all applicable antislop-ui, antislop-human, antislop-layoutmobile, antislop-copywriting and antislop-code modules. Follow an explicit session mode first, then the saved global setting. Announce the mode and source once. Keep the existing Aero art direction in DESIGN.md.

## Boundaries and verification

Keep the Garuda Linux Rust/Tauri executable, WebKit frontend and existing versioned local JSON format compatible. Preserve offline originals, user ratings, collections and any authentication boundaries. If persistent SQL becomes necessary use the project's own authorized NaviServer database through a trusted backend. Do not bind a project or reuse credentials without authorization.

Use an isolated test profile. Run cargo fmt --check, cargo clippy --release --all-targets --locked -- -D warnings, cargo test --release --locked, npm test, the UI checks and a real release launch. Record a same-workload baseline before optimizing and repeat afterwards. Inspect the rendered desktop at different resolutions. Distinguish a reviewed catalog entry from a personal import or an unverified reference.

Do not commit personal data, artwork, catalogs, attachments, private screenshots, workspace paths or credentials. Keep the public repository source-only. Do not push, publish, contact others or modify a user's actual gallery without authorization.

