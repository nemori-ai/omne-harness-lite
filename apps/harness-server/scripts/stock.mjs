// Puts the plugins a release carries for tenants to install into stock/, each checked against config/stock.json.
// Usage: node scripts/stock.mjs [--from <directory holding one built plugin per name>]
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmod, copyFile, cp, mkdir, mkdtemp, readFile, rename, rm } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

const run = promisify(execFile)
const APP = fileURLToPath(new URL('..', import.meta.url))
const PLUGIN_FILE = /^(\.\/)?(package\/)?([A-Za-z0-9._-]+\/)*[A-Za-z0-9._-]*$/u

const sha256 = bytes => `sha256:${createHash('sha256').update(bytes).digest('hex')}`

function cacheHere() {
  const { env, platform } = process
  if (env['OMNE_STOCK_CACHE']) return env['OMNE_STOCK_CACHE']
  const base =
    platform === 'darwin'
      ? join(homedir(), 'Library', 'Caches')
      : (env['XDG_CACHE_HOME'] ?? join(homedir(), '.cache'))
  return join(base, 'omne-harness', 'stock')
}

const saidBy = error => String(error?.stderr ?? error?.message ?? error).trim()
const NO_NETWORK =
  /dial tcp|no such host|error connecting|connection re(?:fused|set)|i\/o timeout|network is unreachable|TLS handshake/iu
const NO_LOGIN = /HTTP 40[13]|bad credentials|gh auth login|authentication/iu

/** gh says "release not found" of a repository it may not see as well: whether it sees it tells the two apart. */
async function whyNot(error, { repository, version }, file) {
  if (error?.code === 'ENOENT') return 'gh, which fetches it, is not installed'
  const said = saidBy(error)
  if (NO_NETWORK.test(said)) return 'there is no network, or GitHub does not answer'
  if (NO_LOGIN.test(said)) return 'gh is not logged in, or its login has no permission'
  if (/no assets match/iu.test(said)) return `the release v${version} carries no ${file}`
  if (!/release not found|not found|HTTP 404/iu.test(said)) return 'gh failed'
  const seen = await run('gh', ['repo', 'view', repository, '--json', 'name']).then(
    () => null,
    failure => saidBy(failure),
  )
  if (seen === null) return `there is no release v${version} of it`
  return NO_NETWORK.test(seen)
    ? 'there is no network, or GitHub does not answer'
    : 'this login has no permission to see that repository, or there is none of that name'
}

async function downloaded(plugin, file, into) {
  const { name, repository, version } = plugin
  await run('gh', [
    'release',
    'download',
    `v${version}`,
    `--repo=${repository}`,
    `--pattern=${file}`,
    `--dir=${into}`,
  ]).catch(async error => {
    throw new Error(
      [
        `${file} of ${repository} cannot be fetched: ${await whyNot(error, plugin, file)}.`,
        `gh said: ${saidBy(error).split('\n')[0]}`,
        `A copy on this machine does as well: OMNE_STOCK_FROM=<directory that holds ${name}/ with its built files>`,
      ].join('\n'),
    )
  })
}

/** Kept by the digest that was agreed on, so what is found is that one or is thrown away. */
async function archiveAt(plugin, into, cache) {
  const { name, version, archive } = plugin
  const file = `${name}-${version}.tar.gz`
  const at = join(into, file)
  const kept = join(cache, `${archive.replace(/^sha256:/u, '')}.tar.gz`)
  const held = await readFile(kept).then(sha256, () => null)
  if (held === archive) {
    await copyFile(kept, at)
    return at
  }
  if (held !== null) await rm(kept, { force: true })
  await downloaded(plugin, file, into)
  const got = sha256(await readFile(at))
  if (got !== archive) throw new Error(`${file} is ${got}, not ${archive}`)
  // A cache that cannot be written costs the next fetch, not this one.
  const next = `${kept}.${String(process.pid)}`
  await mkdir(cache, { recursive: true })
    .then(() => copyFile(at, next))
    .then(() => rename(next, kept))
    .catch(() => rm(next, { force: true }))
  return at
}

/** The archive a release of its repository carries, opened only once it is the one that was agreed on. */
async function fetched(plugin, into, cache) {
  const { name, repository, archive } = plugin
  if (archive === null) throw new Error(`no release of ${repository} is agreed on yet`)
  const at = await archiveAt(plugin, into, cache)
  const { stdout } = await run('tar', ['-tzf', at])
  const odd = stdout.split('\n').find(path => path.includes('..') || !PLUGIN_FILE.test(path))
  if (odd !== undefined) throw new Error(`the archive of ${name} holds ${odd}`)
  const files = join(into, name)
  await mkdir(files)
  // An archive made on macOS carries `._` twins, which only its own tar folds back into the files.
  await run('tar', ['-xzf', at, '--exclude=._*', '-C', files])
  return files
}

export async function stock({
  app = APP,
  from,
  cache = cacheHere(),
  stockItemIn,
  stockEntryOf,
} = {}) {
  const { plugins } = JSON.parse(await readFile(join(app, 'config', 'stock.json'), 'utf8'))
  const target = join(app, 'stock')
  await mkdir(dirname(target), { recursive: true })
  const next = await mkdtemp(`${target}-`)
  const scratch = await mkdtemp(join(tmpdir(), 'omne-stock-'))
  try {
    for (const plugin of plugins) {
      const { name, digest } = plugin
      const source = from === undefined ? await fetched(plugin, scratch, cache) : join(from, name)
      const to = join(next, name)
      await cp(source, to, { recursive: true, dereference: true })
      const item = await stockItemIn(to)
      const { key } = stockEntryOf(item)
      if (key !== name) throw new Error(`${name}: its manifest names ${key}`)
      if (item.version !== digest)
        throw new Error(`${name}: it is ${item.version}, and config/stock.json names ${digest}`)
    }
    await rm(target, { recursive: true, force: true })
    await chmod(next, 0o755)
    await rename(next, target)
  } catch (error) {
    await rm(next, { recursive: true, force: true })
    throw error
  } finally {
    await rm(scratch, { recursive: true, force: true })
  }
  return plugins.map(({ name, version }) => `${name} ${version}`)
}

if (import.meta.main) {
  const [flag, given = process.env['OMNE_STOCK_FROM']] = process.argv.slice(2)
  if (flag !== undefined && flag !== '--from') {
    process.stderr.write('usage: stock.mjs [--from <directory>]\n')
    process.exit(2)
  }
  const made = await import(new URL('../dist/rows/plugin-host/stock-files.js', import.meta.url))
  const from = given === undefined ? undefined : resolve(process.env['INIT_CWD'] ?? '.', given)
  await stock({ ...made, ...(from !== undefined && { from }) }).then(
    names => process.stdout.write(`in stock: ${names.join(', ')}\n`),
    error => {
      process.stderr.write(
        `stock: a release cannot be made without all of them: ${error.message}\n`,
      )
      process.exitCode = 1
    },
  )
}
