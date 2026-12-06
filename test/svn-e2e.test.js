/**
 * End-to-end smoke tests against a local repository created with svnadmin create.
 * Skipped automatically when svnadmin / svn are unavailable locally. In CI the
 * suite fails if the tools are missing.
 */

import path from 'node:path'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { pathToFileURL } from 'node:url'
import { execFileSync } from 'node:child_process'
import { describe, it } from 'node:test'
import assert from 'node:assert'
import fs from 'fs-extra'
import { resolveSettings } from '../lib/config.js'
import { validateSvnUrl } from '../lib/validators/index.js'
import { createPluginSteps, createThemeSteps, createSvnExec } from '../lib/steps.js'
import { runPreflightSync } from '../lib/preflight.js'
import { DeployError } from '../lib/deploy-error.js'
import { EXIT_CONFIG } from '../lib/exit-codes.js'

const exec = createSvnExec()

function svnToolsAvailable () {
  try {
    execFileSync('svnadmin', ['--version'], { stdio: 'ignore' })
    execFileSync('svn', ['--version'], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
}

const svnToolsReady = svnToolsAvailable()

if (process.env.CI && !svnToolsReady) {
  describe('SVN fixture e2e prerequisites', () => {
    it('requires svn and svnadmin in CI', () => {
      assert.fail('svn/svnadmin not found on PATH in CI. Install subversion before running tests.')
    })
  })
}

function repoFileUrl (repoDir) {
  let href = pathToFileURL(repoDir).href
  if (!href.endsWith('/')) href += '/'
  return href
}

function svnRun (args, options = {}) {
  return execFileSync('svn', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], ...options }).trim()
}

function createPluginRepo (root, files = { 'readme.txt': 'seed\n' }) {
  const repoDir = path.join(root, 'repo')
  mkdirSync(repoDir)
  execFileSync('svnadmin', ['create', repoDir], { stdio: 'ignore' })
  const url = repoFileUrl(repoDir)

  const importRoot = path.join(root, 'import-plugin')
  mkdirSync(path.join(importRoot, 'trunk'), { recursive: true })
  for (const [name, content] of Object.entries(files)) {
    writeFileSync(path.join(importRoot, 'trunk', name), content)
  }
  svnRun(['import', importRoot, url, '-m', 'init'])
  svnRun(['mkdir', `${url}tags`, '-m', 'tags'])

  return { repoDir, url }
}

function createThemeRepo (root) {
  const repoDir = path.join(root, 'repo')
  mkdirSync(repoDir)
  execFileSync('svnadmin', ['create', repoDir], { stdio: 'ignore' })
  const url = repoFileUrl(repoDir)

  const importRoot = path.join(root, 'import-theme')
  mkdirSync(path.join(importRoot, '1.0.0'), { recursive: true })
  writeFileSync(path.join(importRoot, '1.0.0', 'style.css'), '/* seed */\n')
  svnRun(['import', importRoot, url, '-m', 'init'])

  return { repoDir, url }
}

/** Point resolved settings at a local file:// repo (only for this integration suite). */
function withLocalSvnUrl (settings, fileUrl) {
  const r = validateSvnUrl(fileUrl)
  if (!r.ok) assert.fail(r.message)
  settings.url = r.value
  return settings
}

/** Mirror index.js: create a private per-run working copy. */
function withWorkingCopy (settings) {
  fs.ensureDirSync(settings.tmpDir)
  settings.svnPath = mkdtempSync(path.join(settings.tmpDir, `wp-deployer-${settings.slug}-`))
  return settings
}

function assertSameFileContent (svnCatOutput, expected) {
  assert.strictEqual(svnCatOutput.replace(/\r?\n$/, ''), expected.replace(/\r?\n$/, ''))
}

async function runSteps (steps, settings) {
  let s = settings
  for (const step of steps) {
    s = await step(s)
  }
  return s
}

describe('SVN fixture e2e (svnadmin create)', { skip: !svnToolsReady }, () => {
  it('plugin: full pipeline commits trunk, creates tag, and tag matches build', async () => {
    const root = mkdtempSync(path.join(tmpdir(), 'wpdep-e2e-p-'))
    const { url } = createPluginRepo(root)

    const buildDir = path.join(root, 'dist')
    mkdirSync(buildDir, { recursive: true })
    const main = '<?php\n// e2e plugin\n'
    writeFileSync(path.join(buildDir, 'e2e-plugin.php'), main)

    const pkg = {
      name: 'e2e-plugin-pkg',
      version: '1.0.0',
      wpDeployer: {
        username: 'e2euser',
        slug: 'e2e-plugin',
        tmpDir: path.join(root, 'wc'),
        buildDir: path.join(buildDir) + path.sep,
        deployTrunk: true,
        deployTag: true,
        deployAssets: false
      }
    }

    const { settings: resolved, error } = resolveSettings(pkg)
    assert.strictEqual(error, null)
    const settings = withWorkingCopy(withLocalSvnUrl(resolved, url))

    const helpers = { exec, fs, dryRun: false }
    runPreflightSync(settings, { fs }, { checkCommands: false })

    const steps = createPluginSteps(settings, helpers)
    let s = settings
    for (const step of steps) {
      s = await step(s)
    }

    const trunkList = svnRun(['ls', `${url}trunk`])
    assert.ok(trunkList.includes('e2e-plugin.php'), `trunk listing: ${trunkList}`)

    const tagList = svnRun(['ls', `${url}tags/1.0.0`])
    assert.ok(tagList.includes('e2e-plugin.php'), `tag listing: ${tagList}`)

    const catOut = svnRun(['cat', `${url}tags/1.0.0/e2e-plugin.php`])
    assertSameFileContent(catOut, main)
  })

  it('plugin: dry-run leaves repo without new trunk revision; WC has local changes', async () => {
    const root = mkdtempSync(path.join(tmpdir(), 'wpdep-e2e-pdry-'))
    const { url } = createPluginRepo(root)

    const revBefore = svnRun(['info', '--show-item', 'revision', `${url}trunk`])

    const buildDir = path.join(root, 'dist')
    mkdirSync(buildDir, { recursive: true })
    writeFileSync(path.join(buildDir, 'new.php'), '<?php\n')

    const pkg = {
      name: 'dry-pkg',
      version: '2.0.0',
      wpDeployer: {
        username: 'e2euser',
        slug: 'dry-plugin',
        tmpDir: path.join(root, 'wc'),
        buildDir: path.join(buildDir) + path.sep,
        deployTrunk: true,
        deployTag: true,
        deployAssets: false
      }
    }

    const { settings: resolved, error } = resolveSettings(pkg)
    assert.strictEqual(error, null)
    const settings = withWorkingCopy(withLocalSvnUrl(resolved, url))

    const helpers = { exec, fs, dryRun: true }
    runPreflightSync(settings, { fs }, { checkCommands: false })

    const steps = createPluginSteps(settings, helpers)
    let s = settings
    for (const step of steps) {
      s = await step(s)
    }

    const revAfter = svnRun(['info', '--show-item', 'revision', `${url}trunk`])
    assert.strictEqual(revAfter, revBefore)

    const trunkWc = path.join(settings.svnPath, 'trunk')
    const st = svnRun(['status', '--ignore-externals'], { cwd: trunkWc })
    assert.ok(/new\.php/.test(st), `expected uncommitted file in WC, got:\n${st}`)
  })

  it('plugin: handles spaces and @ in filenames and removes stale dotfiles', async () => {
    const root = mkdtempSync(path.join(tmpdir(), 'wpdep-e2e-special-'))
    const { url } = createPluginRepo(root, {
      'readme.txt': 'seed\n',
      'old file.php': 'old\n',
      'icon@2x.png': 'old icon\n',
      '.stale-dotfile': 'stale\n'
    })

    const buildDir = path.join(root, 'dist')
    mkdirSync(buildDir, { recursive: true })
    writeFileSync(path.join(buildDir, 'my file.php'), '<?php\n// spaced\n')
    writeFileSync(path.join(buildDir, 'icon@2x.png'), 'new icon\n')
    writeFileSync(path.join(buildDir, '.htaccess'), 'deny from all\n')

    const pkg = {
      name: 'special-pkg',
      version: '1.0.0',
      wpDeployer: {
        username: 'e2euser',
        slug: 'e2e-special',
        tmpDir: path.join(root, 'wc'),
        buildDir: path.join(buildDir) + path.sep,
        deployTrunk: true,
        deployTag: true,
        deployAssets: false
      }
    }

    const { settings: resolved, error } = resolveSettings(pkg)
    assert.strictEqual(error, null)
    const settings = withWorkingCopy(withLocalSvnUrl(resolved, url))

    const helpers = { exec, fs, dryRun: false }
    runPreflightSync(settings, { fs }, { checkCommands: false })

    const steps = createPluginSteps(settings, helpers)
    let s = settings
    for (const step of steps) {
      s = await step(s)
    }

    const trunkList = svnRun(['ls', `${url}trunk`])
    assert.ok(trunkList.includes('my file.php'), `trunk listing: ${trunkList}`)
    assert.ok(trunkList.includes('icon@2x.png'), `trunk listing: ${trunkList}`)
    assert.ok(trunkList.includes('.htaccess'), `trunk listing: ${trunkList}`)
    assert.ok(!trunkList.includes('old file.php'), `stale spaced file: ${trunkList}`)
    assert.ok(!trunkList.includes('readme.txt'), `stale file: ${trunkList}`)
    assert.ok(!trunkList.includes('.stale-dotfile'), `stale dotfile: ${trunkList}`)

    const tagList = svnRun(['ls', `${url}tags/1.0.0`])
    assert.ok(tagList.includes('my file.php'), `tag listing: ${tagList}`)
    assert.ok(!tagList.includes('.stale-dotfile'), `tag stale dotfile: ${tagList}`)
  })

  it('plugin: aborts when tags/<version> already exists', async () => {
    const root = mkdtempSync(path.join(tmpdir(), 'wpdep-e2e-tag-'))
    const { url } = createPluginRepo(root)
    svnRun(['copy', `${url}trunk`, `${url}tags/1.0.0`, '-m', 'existing tag'])
    const trunkRevision = svnRun(['info', '--show-item', 'revision', `${url}trunk`])

    const buildDir = path.join(root, 'dist')
    mkdirSync(buildDir, { recursive: true })
    writeFileSync(path.join(buildDir, 'plugin.php'), '<?php\n')

    const pkg = {
      name: 'tag-collision',
      version: '1.0.0',
      wpDeployer: {
        username: 'e2euser',
        slug: 'tag-collision',
        tmpDir: path.join(root, 'wc'),
        buildDir: path.join(buildDir) + path.sep
      }
    }

    const { settings: resolved, error } = resolveSettings(pkg)
    assert.strictEqual(error, null)
    const settings = withWorkingCopy(withLocalSvnUrl(resolved, url))
    runPreflightSync(settings, { fs }, { checkCommands: false })

    const steps = createPluginSteps(settings, { exec, fs, dryRun: false })
    await assert.rejects(
      () => runSteps(steps, settings),
      (e) => e instanceof DeployError && e.exitCode === EXIT_CONFIG && /Tag 1\.0\.0 already exists/.test(e.message)
    )

    assert.deepStrictEqual(fs.readdirSync(settings.svnPath), [])
    assert.strictEqual(svnRun(['info', '--show-item', 'revision', `${url}trunk`]), trunkRevision)
  })

  it('theme: pipeline commits newVersion directory from earlierVersion tag', async () => {
    const root = mkdtempSync(path.join(tmpdir(), 'wpdep-e2e-t-'))
    const { url } = createThemeRepo(root)

    const buildDir = path.join(root, 'dist')
    mkdirSync(buildDir, { recursive: true })
    const css = '/* e2e theme 2.0 */\n'
    writeFileSync(path.join(buildDir, 'style.css'), css)

    const pkg = {
      name: 'e2e-theme-pkg',
      version: '2.0.0',
      wpDeployer: {
        username: 'e2euser',
        repoType: 'theme',
        slug: 'e2e-theme',
        earlierVersion: '1.0.0',
        tmpDir: path.join(root, 'wc'),
        buildDir: path.join(buildDir) + path.sep
      }
    }

    const { settings: resolved, error } = resolveSettings(pkg)
    assert.strictEqual(error, null)
    const settings = withWorkingCopy(withLocalSvnUrl(resolved, url))

    const helpers = { exec, fs, dryRun: false }
    runPreflightSync(settings, { fs }, { checkCommands: false })

    const steps = createThemeSteps(settings, helpers)
    let s = settings
    for (const step of steps) {
      s = await step(s)
    }

    const ls = svnRun(['ls', `${url}2.0.0`])
    assert.ok(ls.includes('style.css'), ls)

    const catOut = svnRun(['cat', `${url}2.0.0/style.css`])
    assertSameFileContent(catOut, css)

    const wcStyle = path.join(settings.svnPath, '2.0.0', 'style.css')
    assertSameFileContent(readFileSync(wcStyle, 'utf8'), css)
  })

  it('theme: aborts when earlierVersion does not exist', async () => {
    const root = mkdtempSync(path.join(tmpdir(), 'wpdep-e2e-tearlier-'))
    const { url } = createThemeRepo(root)
    const revisionBefore = svnRun(['info', '--show-item', 'revision', url])

    const buildDir = path.join(root, 'dist')
    mkdirSync(buildDir, { recursive: true })
    writeFileSync(path.join(buildDir, 'style.css'), '/* next */\n')

    const pkg = {
      name: 'theme-earlier-missing',
      version: '2.0.0',
      wpDeployer: {
        username: 'e2euser',
        repoType: 'theme',
        slug: 'theme-earlier-missing',
        earlierVersion: '0.9.0',
        tmpDir: path.join(root, 'wc'),
        buildDir: path.join(buildDir) + path.sep
      }
    }

    const { settings: resolved, error } = resolveSettings(pkg)
    assert.strictEqual(error, null)
    const settings = withWorkingCopy(withLocalSvnUrl(resolved, url))
    runPreflightSync(settings, { fs }, { checkCommands: false })

    const steps = createThemeSteps(settings, { exec, fs, dryRun: false })
    await assert.rejects(
      () => runSteps(steps, settings),
      (e) => e instanceof DeployError && e.exitCode === EXIT_CONFIG && /Earlier version 0\.9\.0 does not exist/.test(e.message)
    )

    assert.deepStrictEqual(fs.readdirSync(settings.svnPath), [])
    assert.strictEqual(svnRun(['info', '--show-item', 'revision', url]), revisionBefore)
  })

  it('theme: aborts when newVersion already exists', async () => {
    const root = mkdtempSync(path.join(tmpdir(), 'wpdep-e2e-tnew-'))
    const { url } = createThemeRepo(root)
    svnRun(['mkdir', `${url}2.0.0`, '-m', 'existing version'])
    const revisionBefore = svnRun(['info', '--show-item', 'revision', url])

    const buildDir = path.join(root, 'dist')
    mkdirSync(buildDir, { recursive: true })
    writeFileSync(path.join(buildDir, 'style.css'), '/* next */\n')

    const pkg = {
      name: 'theme-new-exists',
      version: '2.0.0',
      wpDeployer: {
        username: 'e2euser',
        repoType: 'theme',
        slug: 'theme-new-exists',
        earlierVersion: '1.0.0',
        tmpDir: path.join(root, 'wc'),
        buildDir: path.join(buildDir) + path.sep
      }
    }

    const { settings: resolved, error } = resolveSettings(pkg)
    assert.strictEqual(error, null)
    const settings = withWorkingCopy(withLocalSvnUrl(resolved, url))
    runPreflightSync(settings, { fs }, { checkCommands: false })

    const steps = createThemeSteps(settings, { exec, fs, dryRun: false })
    await assert.rejects(
      () => runSteps(steps, settings),
      (e) => e instanceof DeployError && e.exitCode === EXIT_CONFIG && /Tag 2\.0\.0 already exists/.test(e.message)
    )

    assert.deepStrictEqual(fs.readdirSync(settings.svnPath), [])
    assert.strictEqual(svnRun(['info', '--show-item', 'revision', url]), revisionBefore)
  })
})
