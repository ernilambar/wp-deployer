# wp-deployer Changelog

## 3.0.0 - 2026-12-06
- Added: POSIX-only support statement (Linux, macOS; Windows untested)
- Changed: **breaking** `slug` must match `^[a-z0-9-]+$` (lowercase letters, numbers, and hyphens)
- Changed: **breaking** `tmpDir` must be an absolute path
- Changed: **breaking** unknown CLI flags and stray arguments now exit with code 1
- Changed: **breaking** working copy moved from `<tmpDir>/<slug>` to a per-run `<tmpDir>/wp-deployer-<slug>-*` directory
- Changed: the working-copy path is printed on dry-run and on failure
- Changed: usernames may contain dots and `@`
- Changed: default `maxBuffer` raised to 10 MB for large working copies
- Changed: dependencies updated (chalk 6, fs-extra 11.4.1)
- Changed: dev dependencies updated (eslint 10, neostandard 0.14)
- Changed: minimum Node.js version to 22.13.0
- Fixed: no shell for deploy commands, so filenames with spaces, `@`, and stale dotfiles deploy correctly
- Fixed: checkout, commit, and tag operations stream SVN output and prompts live instead of buffering
- Fixed: a missing `package.json#name` now fails slug validation instead of deploying to `undefined`
- Fixed: plugin deploys abort before committing trunk when `tags/<version>` already exists
- Fixed: theme deploys abort before touching an existing `newVersion`
- Fixed: theme deploys verify `earlierVersion` exists and check out only that version
- Fixed: CI installs Subversion and fails when `svn` / `svnadmin` are missing, so e2e tests no longer skip silently

## 2.1.0 - 2026-08-05
- Added: standalone `wp-deployer.json` config file support
- Added: `--config <path>` flag to use a custom config file

## 2.0.1 - 2026-07-09
- Fixed: clean SVN checkout directory before each run

## 2.0.0 - 2026-03-19
- Added: `--dry-run` flag
- Added: `--assets` flag for plugin assets-only deploy
- Added: theme deploy support

## 1.0.0 - 2022-08-28
- Initial release
