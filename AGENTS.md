# Gemini Code - Agent Guide

## Stack
- Desktop shell & Core: Tauri v2, Rust (rustc 1.100+, tokio, rusqlite)
- Frontend: React 19, TypeScript, Vite, Tailwind CSS v4, Bun 1.4+
- Backend CLI: Official Antigravity CLI (`agy`) via hidden `agy acp` (JSON-RPC stdio) + auxiliary `agy` subcommands
- Updates: `tauri-plugin-updater` (minisign) via public GitHub Releases (`Cl0udShifter/gemini-code`)

## Architecture Rules
- Always spawn `agy` with `CREATE_NO_WINDOW` (`0x0800_0000`) on Windows; never open console windows.
- All auth and model traffic goes strictly through the local `agy` binary. Never store OAuth tokens or call model APIs directly.
- Strictly interactive (human-in-the-loop): no autonomous background loops, no automated parallel runs, no permission bypasses.
- Keep `docs/core-contract.md` in sync whenever IPC commands, events, models, or error codes change.

## Commands (Windows / PowerShell)
- Install JS deps: `bun install`
- Dev app: `bun run tauri dev`
- Frontend check: `bun run typecheck && bun run lint && bun run test`
- Frontend build: `bun run build`
- Rust check & lint: `cargo check --manifest-path src-tauri/Cargo.toml && cargo clippy --manifest-path src-tauri/Cargo.toml -- -D warnings`
- Rust tests: `cargo test --manifest-path src-tauri/Cargo.toml`
- Release build: `bun run tauri build`

## Folder Map
- `src/` - React UI (`lib/ipc.ts` typed Tauri bridge, `styles/` Tailwind theme)
- `src-tauri/src/core/` - Domain models, state types, and contracts
- `src-tauri/src/agy/` - Hidden `agy` process runner, ACP JSON-RPC client, stderr parser
- `src-tauri/src/storage/` - Local SQLite store (`%APPDATA%`) for UI metadata and token cache
- `src-tauri/src/commands/` - Tauri IPC command handlers
- `docs/core-contract.md` - Authoritative Core <-> UI data, error, command, and event contract
- `.github/workflows/release.yml` - Tagged `v*.*.*` NSIS + `latest.json` release pipeline
