import path from 'node:path'
import os from 'node:os'
import { describe, it } from 'node:test'
import assert from 'node:assert'
import { createPluginSteps, createThemeSteps } from '../lib/steps.js'

function createRecordingExec (responses = {}) {
  const calls = []
  const fn = (cmd, args, opts = {}) => {
    calls.push({ cmd, args, opts })
    return Promise.resolve(responses[args[0]] ?? '')
  }
  fn.calls = calls
  return fn
}

function createRecordingFs (tree = {}) {
  const copies = []
  const removed = []
  return {
    copySync (src, dest) {
      copies.push({ src, dest })
    },
    copies,
    readdirSync (dir) {
      if (!Object.prototype.hasOwnProperty.call(tree, dir)) {
        const err = new Error(`ENOENT: no such file or directory, scandir '${dir}'`)
        err.code = 'ENOENT'
        throw err
      }
      return tree[dir]
    },
    rmSync (p, opts) {
      removed.push({ path: p, opts })
    },
    removed
  }
}

describe('createPluginSteps', () => {
  const svnPath = path.join(os.tmpdir(), 'wp-deployer-test-plugin')
  const baseSettings = {
    svnPath,
    url: 'https://plugins.svn.wordpress.org/my-plugin/',
    username: 'jane',
    buildDir: 'dist/',
    newVersion: '1.0.0',
    maxBuffer: 10 * 1024 * 1024,
    assetsDir: '.wordpress-org/',
    deployTrunk: true,
    deployTag: true,
    deployAssets: false
  }

  function helpersWith (exec, fs) {
    return { exec, fs }
  }

  function coArgs (dir) {
    return [
      'co',
      '--force-interactive',
      '--username=jane',
      `${baseSettings.url}${dir}/`,
      path.join(svnPath, dir)
    ]
  }

  function addArgs (s) {
    return [
      { cmd: 'svn', args: ['resolve', '--accept', 'working', '-R', '.'], opts: { cwd: path.join(svnPath, s) } },
      { cmd: 'svn', args: ['add', '--force', '.'], opts: { cwd: path.join(svnPath, s), maxBuffer: baseSettings.maxBuffer } },
      { cmd: 'svn', args: ['status'], opts: { cwd: path.join(svnPath, s), maxBuffer: baseSettings.maxBuffer } }
    ]
  }

  it('returns an array of functions', () => {
    const fs = createRecordingFs()
    const exec = createRecordingExec()
    const steps = createPluginSteps(baseSettings, helpersWith(exec, fs))
    assert(Array.isArray(steps))
    steps.forEach((step, i) => {
      assert.strictEqual(typeof step, 'function', `step ${i} should be a function`)
    })
  })

  it('plugin dry-run omits commit and remote tag; still checks out, clears, adds', async () => {
    const fs = createRecordingFs()
    const exec = createRecordingExec()
    const steps = createPluginSteps(baseSettings, { exec, fs, dryRun: true })
    let s = baseSettings
    for (const step of steps) {
      s = await step(s)
    }

    assert.deepStrictEqual(exec.calls, [
      { cmd: 'svn', args: coArgs('trunk'), opts: { stdio: 'inherit' } },
      ...addArgs('trunk')
    ])
    assert.deepStrictEqual(fs.copies, [
      { src: 'dist/', dest: path.join(svnPath, 'trunk') + path.sep }
    ])
  })

  it('full plugin (deployTrunk + deployTag) runs expected svn commands and cwd', async () => {
    const fs = createRecordingFs()
    const exec = createRecordingExec()
    const steps = createPluginSteps(baseSettings, helpersWith(exec, fs))
    let s = baseSettings
    for (const step of steps) {
      s = await step(s)
    }

    const trunk = path.join(svnPath, 'trunk')
    assert.deepStrictEqual(exec.calls, [
      { cmd: 'svn', args: coArgs('trunk'), opts: { stdio: 'inherit' } },
      ...addArgs('trunk'),
      {
        cmd: 'svn',
        args: ['commit', '--force-interactive', '--username=jane', '-m', 'Committing 1.0.0 to trunk'],
        opts: { cwd: trunk, stdio: 'inherit' }
      },
      {
        cmd: 'svn',
        args: [
          'copy',
          `${baseSettings.url}trunk/`,
          `${baseSettings.url}tags/1.0.0/`,
          '--force-interactive',
          '--username=jane',
          '-m',
          'Tagging 1.0.0'
        ],
        opts: { cwd: svnPath, stdio: 'inherit' }
      }
    ])

    assert.deepStrictEqual(fs.copies, [
      { src: 'dist/', dest: trunk + path.sep }
    ])
  })

  it('plugin with deployTag false omits tag step', async () => {
    const fs = createRecordingFs()
    const exec = createRecordingExec()
    const settings = { ...baseSettings, deployTag: false }
    const steps = createPluginSteps(settings, helpersWith(exec, fs))
    let s = settings
    for (const step of steps) {
      s = await step(s)
    }
    const trunk = path.join(svnPath, 'trunk')

    assert.deepStrictEqual(exec.calls, [
      { cmd: 'svn', args: coArgs('trunk'), opts: { stdio: 'inherit' } },
      ...addArgs('trunk'),
      {
        cmd: 'svn',
        args: ['commit', '--force-interactive', '--username=jane', '-m', 'Committing 1.0.0 to trunk'],
        opts: { cwd: trunk, stdio: 'inherit' }
      }
    ])
  })

  it('plugin with deployAssets and dryRun skips trunk, tag, and assets commits', async () => {
    const fs = createRecordingFs()
    const exec = createRecordingExec()
    const settings = { ...baseSettings, deployAssets: true }
    const steps = createPluginSteps(settings, { exec, fs, dryRun: true })
    let s = settings
    for (const step of steps) {
      s = await step(s)
    }

    assert.deepStrictEqual(exec.calls, [
      { cmd: 'svn', args: coArgs('trunk'), opts: { stdio: 'inherit' } },
      ...addArgs('trunk'),
      { cmd: 'svn', args: coArgs('assets'), opts: { stdio: 'inherit' } },
      ...addArgs('assets')
    ])

    const noCommit = exec.calls.every((c) => c.args[0] !== 'commit')
    assert.strictEqual(noCommit, true)
    const noRemoteTag = exec.calls.every((c) => c.args[0] !== 'copy')
    assert.strictEqual(noRemoteTag, true)
  })

  it('plugin with deployAssets true includes assets checkout, copy, svn add, commit with cwd', async () => {
    const fs = createRecordingFs()
    const exec = createRecordingExec()
    const settings = { ...baseSettings, deployAssets: true }
    const steps = createPluginSteps(settings, helpersWith(exec, fs))
    let s = settings
    for (const step of steps) {
      s = await step(s)
    }

    const assets = path.join(svnPath, 'assets')
    assert.deepStrictEqual(exec.calls, [
      { cmd: 'svn', args: coArgs('trunk'), opts: { stdio: 'inherit' } },
      ...addArgs('trunk'),
      {
        cmd: 'svn',
        args: ['commit', '--force-interactive', '--username=jane', '-m', 'Committing 1.0.0 to trunk'],
        opts: { cwd: path.join(svnPath, 'trunk'), stdio: 'inherit' }
      },
      {
        cmd: 'svn',
        args: [
          'copy',
          `${baseSettings.url}trunk/`,
          `${baseSettings.url}tags/1.0.0/`,
          '--force-interactive',
          '--username=jane',
          '-m',
          'Tagging 1.0.0'
        ],
        opts: { cwd: svnPath, stdio: 'inherit' }
      },
      { cmd: 'svn', args: coArgs('assets'), opts: { stdio: 'inherit' } },
      ...addArgs('assets'),
      {
        cmd: 'svn',
        args: ['commit', '--force-interactive', '--username=jane', '-m', 'Committing assets'],
        opts: { cwd: assets, stdio: 'inherit' }
      }
    ])

    assert.deepStrictEqual(fs.copies, [
      { src: 'dist/', dest: path.join(svnPath, 'trunk') + path.sep },
      { src: '.wordpress-org/', dest: path.join(svnPath, 'assets') + path.sep }
    ])
  })

  it('deletes only missing paths, preserving spaces and @, and skips delete when none', async () => {
    const fs = createRecordingFs()
    const status = '!       my file.png\n!       icon@2x.png\n?       new file.txt\n'
    const exec = createRecordingExec({ status })
    const steps = createPluginSteps({ ...baseSettings, deployTag: false }, helpersWith(exec, fs))
    let s = baseSettings
    for (const step of steps) {
      s = await step(s)
    }
    const trunk = path.join(svnPath, 'trunk')
    const deleteCall = exec.calls.find((c) => c.args[0] === 'delete')
    assert.deepStrictEqual(deleteCall, {
      cmd: 'svn',
      args: ['delete', '--', 'my file.png@', 'icon@2x.png@'],
      opts: { cwd: trunk }
    })

    const noDeleteExec = createRecordingExec()
    const noDeleteSteps = createPluginSteps({ ...baseSettings, deployTag: false }, helpersWith(noDeleteExec, fs))
    for (const step of noDeleteSteps) {
      s = await step(s)
    }
    assert.strictEqual(noDeleteExec.calls.some((c) => c.args[0] === 'delete'), false)
  })

  it('clearTrunk removes dotfiles and keeps .svn', async () => {
    const trunk = path.join(svnPath, 'trunk')
    const fs = createRecordingFs({ [trunk]: ['.svn', '.htaccess', 'old.php'] })
    const exec = createRecordingExec()
    const steps = createPluginSteps(baseSettings, helpersWith(exec, fs))
    await steps[0](baseSettings)
    await steps[1](baseSettings)

    assert.deepStrictEqual(fs.removed.map((r) => r.path), [
      trunk,
      path.join(trunk, '.htaccess'),
      path.join(trunk, 'old.php')
    ])
  })

  it('first step receives settings and returns settings', async () => {
    const fs = createRecordingFs()
    const exec = createRecordingExec()
    const steps = createPluginSteps(baseSettings, helpersWith(exec, fs))
    const result = await steps[0](baseSettings)
    assert.strictEqual(result, baseSettings)
  })

  it('stops pipeline when exec rejects (fail-fast)', async () => {
    let calls = 0
    const failingExec = async () => {
      calls += 1
      throw new Error('simulated svn failure')
    }
    const fs = createRecordingFs()
    const steps = createPluginSteps(baseSettings, helpersWith(failingExec, fs))
    await assert.rejects(
      async () => {
        let s = baseSettings
        for (const step of steps) {
          s = await step(s)
        }
      },
      /simulated svn failure/
    )
    assert.strictEqual(calls, 1)
  })
})

describe('createThemeSteps', () => {
  const svnPath = path.join(os.tmpdir(), 'wp-deployer-test-theme')
  const baseSettings = {
    svnPath,
    url: 'https://themes.svn.wordpress.org/my-theme/',
    username: 'jane',
    buildDir: 'dist/',
    newVersion: '2.0.0',
    earlierVersion: '1.0.0',
    maxBuffer: 10 * 1024 * 1024
  }

  function helpersWith (exec, fs) {
    return { exec, fs }
  }

  function addArgs (dir) {
    return [
      { cmd: 'svn', args: ['resolve', '--accept', 'working', '-R', '.'], opts: { cwd: dir } },
      { cmd: 'svn', args: ['add', '--force', '.'], opts: { cwd: dir, maxBuffer: baseSettings.maxBuffer } },
      { cmd: 'svn', args: ['status'], opts: { cwd: dir, maxBuffer: baseSettings.maxBuffer } }
    ]
  }

  it('returns an array of functions', () => {
    const fs = createRecordingFs()
    const exec = createRecordingExec()
    const steps = createThemeSteps(baseSettings, helpersWith(exec, fs))
    assert(Array.isArray(steps))
    steps.forEach((step, i) => {
      assert.strictEqual(typeof step, 'function', `step ${i} should be a function`)
    })
  })

  it('theme dry-run omits final svn commit', async () => {
    const fs = createRecordingFs()
    const exec = createRecordingExec()
    const steps = createThemeSteps(baseSettings, { exec, fs, dryRun: true })
    let s = baseSettings
    for (const step of steps) {
      s = await step(s)
    }

    const verDir = path.join(svnPath, baseSettings.newVersion)
    assert.deepStrictEqual(exec.calls, [
      {
        cmd: 'svn',
        args: [
          'co',
          '--force-interactive',
          '--username=jane',
          `${baseSettings.url}/`,
          svnPath
        ],
        opts: { stdio: 'inherit' }
      },
      { cmd: 'svn', args: ['copy', '1.0.0', '2.0.0'], opts: { cwd: svnPath } },
      ...addArgs(verDir)
    ])

    assert.deepStrictEqual(fs.copies, [
      { src: 'dist/', dest: verDir + path.sep }
    ])
  })

  it('theme pipeline runs expected svn commands, cwd, and copySync destinations', async () => {
    const fs = createRecordingFs()
    const exec = createRecordingExec()
    const steps = createThemeSteps(baseSettings, helpersWith(exec, fs))
    let s = baseSettings
    for (const step of steps) {
      s = await step(s)
    }

    const verDir = path.join(svnPath, baseSettings.newVersion)
    assert.deepStrictEqual(exec.calls, [
      {
        cmd: 'svn',
        args: [
          'co',
          '--force-interactive',
          '--username=jane',
          `${baseSettings.url}/`,
          svnPath
        ],
        opts: { stdio: 'inherit' }
      },
      { cmd: 'svn', args: ['copy', '1.0.0', '2.0.0'], opts: { cwd: svnPath } },
      ...addArgs(verDir),
      {
        cmd: 'svn',
        args: ['commit', '--force-interactive', '--username=jane', '-m', 'Committing theme 2.0.0'],
        opts: { cwd: verDir, stdio: 'inherit' }
      }
    ])

    assert.deepStrictEqual(fs.copies, [
      { src: 'dist/', dest: verDir + path.sep }
    ])
  })

  it('first step receives settings and returns settings', async () => {
    const fs = createRecordingFs()
    const exec = createRecordingExec()
    const steps = createThemeSteps(baseSettings, helpersWith(exec, fs))
    const result = await steps[0](baseSettings)
    assert.strictEqual(result, baseSettings)
  })
})
