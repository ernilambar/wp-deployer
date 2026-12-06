# wp-deployer Changelog

## Unreleased
- Fixed: deploy commands no longer run through a shell, so filenames with spaces or `@` and stale dotfiles deploy correctly
- Fixed: checkout, commit, and tag operations stream SVN output and prompts live instead of buffering
- Fixed: a missing `package.json#name` now fails slug validation instead of deploying to `undefined`
- Fixed: plugin deploys abort before committing trunk when `tags/<version>` already exists
- Fixed: theme deploys abort before touching an existing `newVersion`
- Fixed: theme deploys verify `earlierVersion` exists and check out only that version
- Fixed: CI installs Subversion and fails when `svn` / `svnadmin` are missing, so e2e tests no longer skip silently
- Fixed: each run uses a private `wp-deployer-<slug>-*` working directory under `tmpDir` instead of a predictable shared path
- Changed: unknown CLI options and stray arguments are rejected with exit code 1 instead of being ignored
- Changed: the working-copy path is printed on dry-run and on failure
- Changed: `slug` must contain only lowercase letters, numbers, and hyphens (WordPress.org format)
- Changed: `tmpDir` must be an absolute path
- Changed: usernames may contain dots and `@`
- Changed: default `maxBuffer` raised to 10 MB for large working copies
- Added: POSIX-only support statement (Linux, macOS; Windows untested)
- Updated: dependencies (chalk 6, fs-extra 11.4.1)
- Updated: dev dependencies (eslint 10, neostandard 0.14)
- Updated: minimum Node.js version to 22.13.0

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
