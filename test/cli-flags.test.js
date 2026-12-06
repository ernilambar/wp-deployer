import path from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { describe, it } from 'node:test'
import assert from 'node:assert'
import { spawnSync } from 'node:child_process'
import fs from 'fs-extra'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const indexJs = path.join(__dirname, '..', 'index.js')

function setupProject (options = {}) {
  const root = fs.mkdtempSync(path.join(tmpdir(), 'wpdep-cli-flags-'))
  fs.mkdirSync(path.join(root, 'dist'))
  fs.writeFileSync(path.join(root, 'dist', 'plugin.php'), '<?php\n')
  fs.writeJsonSync(path.join(root, 'package.json'), {
    name: 'cli-flags',
    version: '1.0.0',
    wpDeployer: {
      username: 'jane',
      buildDir: 'dist',
      tmpDir: path.join(root, 'wc')
    }
  })

  const bin = path.join(root, 'bin')
  fs.mkdirSync(bin)
  const marker = path.join(root, 'svn-called')
  const svnBody = options.svnBody ?? `touch "${marker}"\nexit 0`
  fs.writeFileSync(path.join(bin, 'svn'), `#!/bin/sh\n${svnBody}\n`)
  fs.chmodSync(path.join(bin, 'svn'), 0o755)

  return { root, bin, marker }
}

function runCli (args, cwd, bin) {
  return spawnSync(process.execPath, [indexJs, ...args], {
    cwd,
    encoding: 'utf8',
    env: {
      ...process.env,
      PATH: [bin, process.env.PATH].filter(Boolean).join(path.delimiter)
    }
  })
}

describe('CLI flags', () => {
  it('--version prints package version from wp-deployer package.json', () => {
    const pkg = fs.readJsonSync(path.join(__dirname, '..', 'package.json'))
    const r = spawnSync(process.execPath, [indexJs, '--version'], { encoding: 'utf8' })
    assert.strictEqual(r.status, 0, r.stderr)
    assert.strictEqual(r.stdout.trim(), pkg.version)
  })

  it('-v is alias for --version', () => {
    const pkg = fs.readJsonSync(path.join(__dirname, '..', 'package.json'))
    const r = spawnSync(process.execPath, [indexJs, '-v'], { encoding: 'utf8' })
    assert.strictEqual(r.status, 0, r.stderr)
    assert.strictEqual(r.stdout.trim(), pkg.version)
  })

  it('--help exits 0 and mentions usage', () => {
    const r = spawnSync(process.execPath, [indexJs, '--help'], { encoding: 'utf8' })
    assert.strictEqual(r.status, 0, r.stderr)
    assert.match(r.stdout, /Usage:\s*wp-deployer/i)
    assert.match(r.stdout, /--version/)
  })

  it('-h is alias for --help', () => {
    const r = spawnSync(process.execPath, [indexJs, '-h'], { encoding: 'utf8' })
    assert.strictEqual(r.status, 0, r.stderr)
    assert.match(r.stdout, /Usage:\s*wp-deployer/i)
  })

  it('--help documents --assets', () => {
    const r = spawnSync(process.execPath, [indexJs, '--help'], { encoding: 'utf8' })
    assert.strictEqual(r.status, 0, r.stderr)
    assert.match(r.stdout, /--assets\b/)
  })

  it('--help documents --dry-run', () => {
    const r = spawnSync(process.execPath, [indexJs, '--help'], { encoding: 'utf8' })
    assert.strictEqual(r.status, 0, r.stderr)
    assert.match(r.stdout, /--dry-run\b/)
  })

  it('--help documents --config', () => {
    const r = spawnSync(process.execPath, [indexJs, '--help'], { encoding: 'utf8' })
    assert.strictEqual(r.status, 0, r.stderr)
    assert.match(r.stdout, /--config\b/)
  })
})

describe('CLI unknown arguments', () => {
  for (const arg of ['--dryrun', '--asset', 'stray']) {
    it(`rejects ${arg} before running svn`, (t) => {
      const { root, bin, marker } = setupProject()
      t.after(() => fs.rmSync(root, { recursive: true, force: true }))

      const r = runCli([arg], root, bin)

      assert.strictEqual(r.status, 1)
      assert.match(r.stderr, /Unknown option: /)
      assert.match(r.stderr, /--help/)
      assert.strictEqual(fs.existsSync(marker), false, 'svn must not run for unknown arguments')
    })
  }
})

describe('CLI deploy pre-checks', () => {
  it('exits 1 before checkout when the tag already exists', (t) => {
    const { root, bin } = setupProject({ svnBody: 'echo "$@" >> svn.log\nexit 0' })
    t.after(() => fs.rmSync(root, { recursive: true, force: true }))

    const r = runCli(['--dry-run'], root, bin)

    assert.strictEqual(r.status, 1, r.stderr)
    assert.match(r.stderr, /Tag 1\.0\.0 already exists\. Bump the version\./)
    assert.match(r.stderr, /Working copy: /)

    const commands = fs.readFileSync(path.join(root, 'svn.log'), 'utf8').trim().split('\n')
    assert.deepStrictEqual(
      commands.map((line) => line.split(' ')[0]),
      ['--version', 'info']
    )
  })
})
