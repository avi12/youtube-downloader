# Scripts

Build / dev / debugging utilities. Two categories:

## Contributor scripts

These are wired into `package.json` and are the ones you'll actually run.

| Script | Invoked by | Purpose |
| --- | --- | --- |
| `ytdl release linux-vm install-prerequisites` | `bun run install:hyperv-multipass` | One-time Windows setup: enables Hyper-V and installs Multipass. Relaunches itself elevated. Required only if you want to reproduce Linux-Chrome bugs. |
| `ytdl release linux-vm setup` | `bun run setup:linux-vm` | One-time: creates the Ubuntu `ytdl-linux` VM, mounts the repo, installs Node/Bun/Chrome deps, wires the CDP port proxy. |
| `ytdl release linux-vm dev` | `bun run dev:linux` | Daily: starts the VM if it's down, syncs the current branch in, runs `bun run dev` under Xvfb + VNC. |
| `ytdl release package` | `bun run release` | Builds, zips, packs the CRX, signs the Firefox build and writes `docs/updates.json`. |

The `ytdl` commands are the Rust crate in `tools/` (`bun run ytdl <group> <command>`, `bun run ytdl --help` lists the groups, `bun run tools:test` runs its tests).

- `tsconfig.json` - TS config scoped to scripts (the project tsconfig excludes this folder).

## Debugging utilities (`bun run ytdl ...`)

The ad hoc debugging scripts are now commands of the Rust crate in `tools/`. None of them affect a normal contributor workflow - **you can ignore this section unless you're chasing a specific bug.** Every command takes the debug port of the instance to inspect and never starts or stops a browser.

- **Chrome DevTools Protocol** (`ytdl cdp ...`: `eval`, `reload`, `inspect`, `check`, `dump`, `bisect`, `screenshot`) - attach to a running dev-server Chrome, dump logs, inspect extension state, force reloads, take screenshots. Default port 9229.
- **Firefox debugging** (`ytdl firefox ...`: `rdp-drive`, `rdp-eval`, `marionette`, `addon-console`) - Firefox doesn't speak CDP. These talk to Marionette and the Firefox Remote Debugging Protocol.
- **Verification** (`ytdl release verify-download`, `ytdl release cherry-pick-loop`) - checks a downloaded file against its YouTube source and automates regression hunting over a commit list.
The dev server (`bun run dev`, `bun run dev:firefox`) is not part of this repository: it is the shared [ext-dev-server](https://github.com/avi12/ext-dev-server), configured by `devserver.toml`.
