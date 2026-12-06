#!/usr/bin/env node

/**
 * wp-deployer
 *
 * Deploys a WordPress plugin or theme to the WordPress.org SVN repo.
 * Config is read from package.json under the "wpDeployer" key, a standalone
 * wp-deployer.json (mutually exclusive with the package.json key), or an
 * explicit --config path.
 * Run from the project root (where package.json and wpDeployer config live).
 *
 * Exit codes: 0 success, 1 config/validation/preflight, 2 deploy failure, 130 SIGINT.
 */

import path from 'node:path'
import { fileURLToPath } from 'node:url'
import fs from 'fs-extra'
import chalk from 'chalk'
import minimist from 'minimist'
import { resolveSettings } from './lib/config.js'
import { loadConfigSource } from './lib/config-source.js'
import { createPluginSteps, createThemeSteps, createSvnExec } from './lib/steps.js'
import { runPreflightSync } from './lib/preflight.js'
import { DeployError } from './lib/deploy-error.js'
import { EXIT_SUCCESS, EXIT_CONFIG, EXIT_RUNTIME, EXIT_SIGINT } from './lib/exit-codes.js'

const exec = createSvnExec()

const __dirname = path.dirname(fileURLToPath(import.meta.url))

const unknownArgs = []

const argv = minimist(process.argv.slice(2), {
  boolean: ['help', 'version', 'assets', 'dry-run'],
  string: ['config'],
  alias: { h: 'help', v: 'version' },
  unknown: (arg) => {
    unknownArgs.push(arg)
    return false
  }
})

function printHelp () {
  console.log(`Usage: wp-deployer [options]

Deploy a WordPress plugin or theme to WordPress.org SVN using wpDeployer config
from package.json, wp-deployer.json, or --config.

Options:
  --help, -h        Show this message
  --version, -v     Print wp-deployer version
  --assets          Deploy only the assets directory (plugin only; skips trunk and tag)
  --dry-run         Prepare working copy and local SVN changes only; no commit or remote tag copy
  --config <path>   Use this config file instead of package.json / wp-deployer.json
`)
}

function printVersion () {
  const selfPkg = fs.readJsonSync(path.join(__dirname, 'package.json'))
  console.log(selfPkg.version)
}

if (argv.help) {
  printHelp()
  process.exit(EXIT_SUCCESS)
}

if (argv.version) {
  printVersion()
  process.exit(EXIT_SUCCESS)
}

const extraArgs = [...unknownArgs, ...argv._]
if (extraArgs.length > 0) {
  for (const arg of extraArgs) {
    console.error(chalk.red(`Unknown option: ${arg}`))
  }
  console.error('Run wp-deployer --help to see available options.')
  process.exit(EXIT_CONFIG)
}

const pkgPath = path.join(process.cwd(), 'package.json')
const pkg = fs.readJsonSync(pkgPath)

process.on('SIGINT', () => {
  console.error(chalk.yellow('Interrupted.'))
  process.exit(EXIT_SIGINT)
})

const wpDeployer = async () => {
  const dryRun = Boolean(argv['dry-run'])
  if (dryRun) {
    console.log(chalk.yellow('Dry run: SVN checkout and local prep will run; commits and remote operations are skipped.'))
  }
  console.log(chalk.cyan('Processing...'))

  const configPath = argv.config
  const sourceResult = loadConfigSource(pkg, { fs, cwd: process.cwd(), configPath })
  if (sourceResult.error) {
    console.error(chalk.red(sourceResult.errorMessage))
    return EXIT_CONFIG
  }

  let { settings, error, errorMessage } = resolveSettings(pkg, sourceResult.wpDeployerConfig)
  if (error === 'invalid_slug') {
    console.error(chalk.red(`Invalid slug: ${errorMessage}`))
    return EXIT_CONFIG
  }
  if (error === 'username_required') {
    console.error(chalk.red('Username is required.'))
    return EXIT_CONFIG
  }
  if (error === 'invalid_username') {
    console.error(chalk.red(errorMessage || 'Invalid username.'))
    return EXIT_CONFIG
  }
  if (error === 'theme_earlier_version_required') {
    console.error(chalk.red('For repoType theme, earlierVersion is required.'))
    return EXIT_CONFIG
  }
  if (error === 'invalid_new_version') {
    console.error(chalk.red(`Invalid package version for SVN (newVersion): ${errorMessage}`))
    return EXIT_CONFIG
  }
  if (error === 'invalid_earlier_version') {
    console.error(chalk.red(`Invalid earlierVersion for SVN: ${errorMessage}`))
    return EXIT_CONFIG
  }
  if (error === 'invalid_svn_url') {
    console.error(chalk.red(`Invalid SVN URL: ${errorMessage}`))
    return EXIT_CONFIG
  }
  if (error === 'invalid_config') {
    console.error(chalk.red(errorMessage || 'Invalid wpDeployer configuration.'))
    return EXIT_CONFIG
  }

  if (argv.assets) {
    if (settings.repoType !== 'plugin') {
      console.error(chalk.red('--assets is only supported for plugins.'))
      return EXIT_CONFIG
    }
    settings = {
      ...settings,
      deployTrunk: false,
      deployTag: false,
      deployAssets: true
    }
  }

  fs.ensureDirSync(settings.tmpDir)
  settings.svnPath = fs.mkdtempSync(path.join(settings.tmpDir, `wp-deployer-${settings.slug}-`))

  try {
    runPreflightSync(settings, { fs })
  } catch (e) {
    if (e instanceof DeployError) {
      console.error(chalk.cyan(`Working copy: ${settings.svnPath}`))
      console.error(chalk.red(e.message))
      return e.exitCode
    }
    throw e
  }

  const helpers = { exec, fs, dryRun }
  const steps = settings.repoType === 'plugin'
    ? createPluginSteps(settings, helpers)
    : createThemeSteps(settings, helpers)

  try {
    let s = settings
    for (const step of steps) {
      s = await step(s)
    }
    if (dryRun) {
      console.log(chalk.cyan(`Working copy: ${settings.svnPath}`))
      console.log(chalk.green('Dry run finished — working copy prepared; no changes were pushed to WordPress.org.'))
    } else {
      console.log(chalk.green('Finished successfully.'))
    }
    return EXIT_SUCCESS
  } catch (err) {
    console.error(chalk.cyan(`Working copy: ${settings.svnPath}`))
    console.error(chalk.red(err?.message || err))
    return err instanceof DeployError ? err.exitCode : EXIT_RUNTIME
  }
}

wpDeployer()
  .then((code) => {
    process.exit(code ?? EXIT_SUCCESS)
  })
  .catch((err) => {
    if (err instanceof DeployError) {
      console.error(chalk.red(err.message))
      process.exit(err.exitCode)
    }
    console.error(chalk.red(err?.message || err))
    process.exit(EXIT_RUNTIME)
  })
