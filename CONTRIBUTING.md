# Contributing

Thanks for taking the time to contribute to wp-deployer.

## Requirements

* **Node 22.13 or later** (see `engines` in `package.json`).
* **POSIX system** (Linux or macOS). Windows is untested.
* **Subversion client**, including `svnadmin`, for the end-to-end tests.

## Setup

```sh
npm ci
```

## Development workflow

1. Create a branch from `main`.
2. Make your change and add or update tests where behavior changes.
3. Run the checks:

   ```sh
   npm run format
   npm run lint
   npm test
   npm run changelog:validate
   ```

4. Add a changelog bullet for user-visible changes:

   ```sh
   npm run changelog -- bullet "Fixed: short description"
   ```

   Use `Added:`, `Changed:`, or `Fixed:` prefixes, in that order. `flatlog` enforces the layout.
5. Open a pull request describing the change and how you verified it.

## Code style

* ESM only; all relative imports include the `.js` extension.
* Formatting and linting use ESLint with `neostandard`. Run `npm run format` before committing.
* SVN always runs through `execFile` / `spawn` with argument arrays, never a shell. Values that reach SVN are validated in `lib/validators/`.
* Pipeline steps are `async (settings) => settings`. Errors abort the run; use `DeployError` with the appropriate exit code.
* Keep changes surgical and preserve existing comments and conventions.

## Tests

```sh
npm test                        # full suite
node --test test/config.test.js # single file
```

The end-to-end tests run against temporary local repositories via `svn`/`svnadmin`. They are skipped automatically when those binaries are unavailable locally; CI installs Subversion and fails instead of skipping.

## Release

Releases are maintained by the project maintainer. Publishing to the npm registry is a separate manual step; the GitHub Actions workflow only creates the GitHub release.

1. Start the next changelog block if one is not already open:

   ```sh
   npm run changelog -- next
   ```

2. Add the release bullets (`Added:`, `Changed:`, `Fixed:`).

3. Bump the version in `package.json` and `package-lock.json` without creating a tag:

   ```sh
   npm version <version> --no-git-tag-version
   ```

4. Promote the placeholder to the release header and validate:

   ```sh
   npm run changelog -- release <version>
   npm run changelog:validate
   ```

5. Run the full quality gate:

   ```sh
   npm run lint
   npm test
   ```

6. Commit the release prep, then tag and push. Tags must use the `v` prefix — the workflow ignores bare version tags:

   ```sh
   git commit -am "Prepare <version> release"
   git tag "v<version>"
   git push origin main
   git push origin "v<version>"
   ```

7. Pushing the tag triggers `.github/workflows/release.yml`, which:
   * looks up the changelog notes for `<version>` with `flatlog get-release-notes`;
   * appends a `**Full Changelog**` compare link to the previous stable release;
   * creates a GitHub release titled `<version>` with `gh release create`.

   If the version is missing from `CHANGELOG.md` or has no notes, the workflow fails and no release is created.

8. Publish to npm manually after the GitHub release succeeds:

   ```sh
   npm publish
   ```
