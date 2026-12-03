# Gemini Code

Windows desktop application providing a dedicated graphical interface for the official Antigravity CLI (`agy`).

## Architecture
- **Stack**: Tauri v2 (Rust backend + React 19 / TypeScript / Tailwind CSS v4 / Bun).
- **Hidden Backend**: Spawns `agy` with `CREATE_NO_WINDOW` (`0x0800_0000`) via `agy acp` (JSON-RPC over stdio) and auxiliary CLI subcommands.
- **Official Auth Only**: Uses the local authenticated `agy` binary exclusively; never extracts OAuth tokens or calls model APIs directly.
- **Human-in-the-Loop**: All prompts, tool approvals (Allow/Deny), and cancellations are explicitly controlled by the user.
- **In-App Updates**: Signed NSIS releases published via GitHub Releases (`tauri-plugin-updater`).

## Development
```powershell
bun install
bun run tauri dev
```

See [AGENTS.md](./AGENTS.md) for exact build/lint/test commands and [docs/core-contract.md](./docs/core-contract.md) for the Core <-> UI contract.

## License
MIT
