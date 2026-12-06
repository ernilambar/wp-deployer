# AGENTS.md

## Overview

wp-deployer is a CLI tool that deploys WordPress plugins and themes to WordPress.org SVN. ESM-only Node.js project using neostandard (ESLint) and the built-in test runner.

## Setup

Requires Node 22+.

```sh
npm ci
```

## Commands

```sh
npm run lint          # Check with ESLint (neostandard)
npm run format        # Auto-fix lint issues
npm test              # Run all tests (node --test)
node --test test/config.test.js   # Run a single test file
npm run changelog -- <command>    # Manage CHANGELOG.md with flatlog (init, bullet, release, next)
npm run changelog:validate        # Validate CHANGELOG.md with flatlog
```

## Conventions

- **neostandard** — ESLint flat config (`eslint.config.mjs`). No semicolons, 2-space indent.
- **ESM only** — `"type": "module"` in package.json. All imports must use `.js` extensions.
- **Pipeline architecture** — config resolution → preflight checks → sequential steps. Each step is an `async (settings) => settings` function. Errors abort the pipeline.
- **Error handling** — `DeployError` carries explicit exit codes: `EXIT_SUCCESS=0`, `EXIT_CONFIG=1`, `EXIT_RUNTIME=2`, `EXIT_SIGINT=130`.
- **No shell** — SVN runs through `execFile` / `spawn` with argument arrays, never a shell. Validators in `lib/validators/` still reject shell-unsafe config values.
- **Changelog** — manage `CHANGELOG.md` with the local `flatlog` binary (`npm run changelog -- <command>`, e.g. `npm run changelog -- bullet "Fixed: typo"`) and validate it with `npm run changelog:validate` (the `@nilambar/flatlog` devDependency pinned by the lockfile). Follow the flatlog rules (flat version blocks; `Added:`, `Changed:`, `Fixed:` bullets in that order).

## Architecture

Pipeline flow: `index.js` → `lib/config-source.js` → `lib/config.js` → `lib/preflight.js` → `lib/steps.js`. Each step is `async (settings) => settings`. Errors abort the pipeline.

- **Plugin deploy**: checks out `trunk/` (and optionally `assets/`), clears, copies build, runs `svn add`/`svn delete`, commits, then `svn copy trunk/ tags/<version>/`.
- **Theme deploy**: checks out with `--depth immediates` into a fresh `mkdtemp` directory, runs `svn update --set-depth infinity <earlierVersion>`, copies `earlierVersion` to `newVersion`, clears new tag dir, copies build, adds/deletes, commits.

## Quality Gate

Every task must end with:
1. `npm run format` then `npm run lint` — must exit clean
2. `npm test`
3. `npm run changelog:validate` — must exit clean
