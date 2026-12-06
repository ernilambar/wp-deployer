/**
 * Step factories for the deploy pipeline.
 * Each step is an async function (settings) => settings used in sequence.
 * Config and helpers are passed in; this module does not read package.json.
 * Errors propagate — the runner should abort the pipeline on first failure.
 */

import os from 'node:os'
import path from 'node:path'
import { execFile, spawn } from 'node:child_process'
import { DeployError } from './deploy-error.js'
import { EXIT_CONFIG } from './exit-codes.js'

function copyDirectory (fs, srcDir, destDir) {
  if (srcDir.slice(-1) !== '/') {
    srcDir = `${srcDir}/`
  }
  fs.copySync(srcDir, destDir)
}

function removeDir (fs, dir) {
  fs.rmSync(dir, { recursive: true, force: true })
}

function clearDir (fs, dir) {
  let entries
  try {
    entries = fs.readdirSync(dir)
  } catch (err) {
    if (err.code === 'ENOENT') return
    throw err
  }
  for (const entry of entries) {
    if (entry === '.svn') continue
    fs.rmSync(path.join(dir, entry), { recursive: true, force: true })
  }
}

function commandError (cmd, args, detail) {
  const suffix = detail ? `: ${detail}` : ''
  const error = new Error(`${cmd} ${args[0]} failed${suffix}`)
  error.stderr = detail ?? ''
  return error
}

/**
 * Run svn without a shell. Network commands pass { stdio: 'inherit' } so the
 * user sees progress and SVN prompts live; { stdio: 'ignore' } discards stdout
 * and keeps stderr for errors; otherwise stdout is returned as a string.
 */
export function createSvnExec () {
  return function exec (cmd, args, opts = {}) {
    const { stdio, ...rest } = opts
    if (stdio === 'inherit' || stdio === 'ignore') {
      return new Promise((resolve, reject) => {
        const child = spawn(cmd, args, {
          ...rest,
          stdio: stdio === 'ignore' ? ['ignore', 'ignore', 'pipe'] : 'inherit'
        })
        let stderr = ''
        child.stderr?.setEncoding('utf8')
        child.stderr?.on('data', (chunk) => { stderr += chunk })
        child.on('error', (err) => reject(commandError(cmd, args, err.message)))
        child.on('close', (code, signal) => {
          if (code === 0) {
            resolve('')
            return
          }
          const detail = stderr.trim() || (signal ? `terminated by ${signal}` : `exit code ${code}`)
          reject(commandError(cmd, args, detail))
        })
      })
    }
    return new Promise((resolve, reject) => {
      execFile(cmd, args, { encoding: 'utf8', ...rest }, (err, stdout, stderr) => {
        if (err) {
          const timedOut = rest.timeout && err.killed && err.code == null
          const detail = timedOut ? `timed out after ${rest.timeout / 1000}s` : (stderr || err.message || '').trim()
          reject(commandError(cmd, args, detail))
          return
        }
        resolve(stdout)
      })
    })
  }
}

const SVN_NOT_FOUND = /(?:E200009|W170000|W160013)/
const SVN_INFO_TIMEOUT_MS = 60 * 1000

async function svnPathExists (exec, url) {
  try {
    await exec('svn', ['info', '--non-interactive', url], { timeout: SVN_INFO_TIMEOUT_MS })
    return true
  } catch (err) {
    const detail = err?.stderr || err?.message || ''
    if (SVN_NOT_FOUND.test(detail)) return false
    throw err
  }
}

async function syncWorkingCopy (exec, fs, s, dir, label) {
  console.log(label)
  await exec('svn', ['resolve', '--accept', 'working', '-R', '.'], { cwd: dir, stdio: 'ignore' })
  await exec('svn', ['add', '--force', '.'], { cwd: dir, stdio: 'ignore' })
  const status = await exec('svn', ['status'], { cwd: dir, maxBuffer: s.maxBuffer })
  const deleted = status
    .split('\n')
    .filter((line) => line.startsWith('!'))
    .map((line) => line.slice(8))
    .filter((p) => p.length > 0)
  if (deleted.length > 0) {
    // A targets file avoids the OS argument-size limit on large deletes.
    // Trailing @ stops svn parsing an @ in the filename as a peg revision.
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-deployer-'))
    const targetsFile = path.join(tmpDir, 'targets')
    try {
      fs.writeFileSync(targetsFile, deleted.map((p) => `${p}@`).join('\n') + '\n')
      await exec('svn', ['delete', '--targets', targetsFile], { cwd: dir, stdio: 'ignore' })
    } finally {
      removeDir(fs, tmpDir)
    }
  }
}

export function createPluginSteps (settings, { exec, fs, dryRun = false }) {
  const checkRemoteTag = () => {
    return async function (s) {
      const tagUrl = `${s.url}tags/${s.newVersion}/`
      if (await svnPathExists(exec, tagUrl)) {
        throw new DeployError(`Tag ${s.newVersion} already exists. Bump the version.`, EXIT_CONFIG)
      }
      return s
    }
  }

  const clearTrunk = () => {
    return async function (s) {
      console.log('Clearing trunk.')
      clearDir(fs, path.join(s.svnPath, 'trunk'))
      return s
    }
  }

  const clearAssets = () => {
    return async function (s) {
      console.log('Clearing assets.')
      clearDir(fs, path.join(s.svnPath, 'assets'))
      return s
    }
  }

  const checkoutDir = (dir) => {
    return async function (s) {
      console.log(`Checking out ${s.url}${dir}/...`)
      const checkoutUrl = `${s.url}${dir}/`
      const targetPath = path.join(s.svnPath, dir)
      removeDir(fs, targetPath)
      await exec(
        'svn',
        ['co', '--force-interactive', `--username=${s.username}`, checkoutUrl, targetPath],
        { stdio: 'inherit' }
      )
      console.log('Check out complete.')
      return s
    }
  }

  const copyBuild = () => {
    return async function (s) {
      console.log(`Copying build directory: ${s.buildDir}`)
      copyDirectory(fs, s.buildDir, path.join(s.svnPath, 'trunk') + path.sep)
      return s
    }
  }

  const addFiles = () => {
    return async function (s) {
      await syncWorkingCopy(exec, fs, s, path.join(s.svnPath, 'trunk'), 'Adding files in trunk')
      return s
    }
  }

  const commitToTrunk = () => {
    return async function (s) {
      const commitMsg = `Committing ${s.newVersion} to trunk`
      await exec(
        'svn',
        ['commit', '--force-interactive', `--username=${s.username}`, '-m', commitMsg],
        { cwd: path.join(s.svnPath, 'trunk'), stdio: 'inherit' }
      )
      return s
    }
  }

  const commitTag = () => {
    return async function (s) {
      const tagCommitMsg = `Tagging ${s.newVersion}`
      console.log(tagCommitMsg)
      await exec(
        'svn',
        [
          'copy',
          `${s.url}trunk/`,
          `${s.url}tags/${s.newVersion}/`,
          '--force-interactive',
          `--username=${s.username}`,
          '-m',
          tagCommitMsg
        ],
        { cwd: s.svnPath, stdio: 'inherit' }
      )
      return s
    }
  }

  const copyAssets = () => {
    return async function (s) {
      console.log('Copying assets')
      copyDirectory(fs, s.assetsDir, path.join(s.svnPath, 'assets') + path.sep)
      return s
    }
  }

  const addAssets = () => {
    return async function (s) {
      await syncWorkingCopy(exec, fs, s, path.join(s.svnPath, 'assets'), 'Adding assets')
      return s
    }
  }

  const commitToAssets = () => {
    return async function (s) {
      const commitMsg = 'Committing assets'
      await exec(
        'svn',
        ['commit', '--force-interactive', `--username=${s.username}`, '-m', commitMsg],
        { cwd: path.join(s.svnPath, 'assets'), stdio: 'inherit' }
      )
      return s
    }
  }

  const steps = [
    settings.deployTag ? checkRemoteTag() : null,
    settings.deployTrunk ? checkoutDir('trunk') : null,
    settings.deployTrunk ? clearTrunk() : null,
    settings.deployTrunk ? copyBuild() : null,
    settings.deployTrunk ? addFiles() : null,
    settings.deployTrunk && !dryRun ? commitToTrunk() : null,
    settings.deployTag && !dryRun ? commitTag() : null,
    settings.deployAssets ? checkoutDir('assets') : null,
    settings.deployAssets ? clearAssets() : null,
    settings.deployAssets ? copyAssets() : null,
    settings.deployAssets ? addAssets() : null,
    settings.deployAssets && !dryRun ? commitToAssets() : null
  ].filter(function (val) { return val !== null })

  return steps
}

export function createThemeSteps (settings, { exec, fs, dryRun = false }) {
  const checkThemeVersions = () => {
    return async function (s) {
      const earlierUrl = `${s.url}${s.earlierVersion}/`
      if (!(await svnPathExists(exec, earlierUrl))) {
        throw new DeployError(`Earlier version ${s.earlierVersion} does not exist in the repository.`, EXIT_CONFIG)
      }
      const newUrl = `${s.url}${s.newVersion}/`
      if (await svnPathExists(exec, newUrl)) {
        throw new DeployError(`Tag ${s.newVersion} already exists. Bump the version.`, EXIT_CONFIG)
      }
      return s
    }
  }

  const checkoutTheme = () => {
    return async function (s) {
      console.log(`Checking out ${s.url}...`)
      const checkoutUrl = `${s.url}/`
      const targetPath = s.svnPath
      await exec(
        'svn',
        [
          'co',
          '--depth',
          'immediates',
          '--force-interactive',
          `--username=${s.username}`,
          checkoutUrl,
          targetPath
        ],
        { stdio: 'inherit' }
      )
      await exec('svn', ['update', '--set-depth', 'infinity', s.earlierVersion], {
        cwd: targetPath,
        stdio: 'inherit'
      })
      console.log('Check out complete.')
      return s
    }
  }

  const createThemeTag = () => {
    return async function (s) {
      console.log(`Creating tag ${s.newVersion}`)
      await exec('svn', ['copy', s.earlierVersion, s.newVersion], { cwd: s.svnPath })
      return s
    }
  }

  const clearTheme = () => {
    return async function (s) {
      console.log('Clearing theme.')
      clearDir(fs, path.join(s.svnPath, s.newVersion))
      return s
    }
  }

  const copyTheme = () => {
    return async function (s) {
      console.log(`Copying build directory: ${s.buildDir}`)
      copyDirectory(fs, s.buildDir, path.join(s.svnPath, s.newVersion) + path.sep)
      return s
    }
  }

  const addThemeFiles = () => {
    return async function (s) {
      await syncWorkingCopy(exec, fs, s, path.join(s.svnPath, s.newVersion), 'Adding theme files')
      return s
    }
  }

  const commitTheme = () => {
    return async function (s) {
      const commitMsg = `Committing theme ${s.newVersion}`
      console.log(commitMsg)
      await exec(
        'svn',
        ['commit', '--force-interactive', `--username=${s.username}`, '-m', commitMsg],
        { cwd: path.join(s.svnPath, s.newVersion), stdio: 'inherit' }
      )
      return s
    }
  }

  const steps = [
    checkThemeVersions(),
    checkoutTheme(),
    createThemeTag(),
    clearTheme(),
    copyTheme(),
    addThemeFiles(),
    dryRun ? null : commitTheme()
  ].filter(function (val) { return val !== null })

  return steps
}
