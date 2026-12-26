// Puts the plugins a release carries for tenants to install into stock/, each checked against config/stock.json.
// Usage: node scripts/stock.mjs [--from <directory holding one built plugin per name>]
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmod, cp, mkdir, mkdtemp, readFile, rename, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

const run = promisify(execFile)
const APP = fileURLToPath(new URL('..', import.meta.url))
const PLUGIN_FILE = /^(\.\/)?(package\/)?([A-Za-z0-9._-]+\/)*[A-Za-z0-9._-]*$/u

const sha256 = bytes => `sha256:${createHash('sha256').update(bytes).digest('hex')}`

/** The archive a release of its repository carries, opened only once it is the one that was agreed on. */
async function fetched({ name, repository, version, archive }, into) {
  if (archive === null) throw new Error(`no release of ${repository} is agreed on yet`)
  const file = `${name}-${version}.tar.gz`
  await run('gh', [
    'release',
    'download',
    `v${version}`,
    `--repo=${repository}`,
    `--pattern=${file}`,
    `--dir=${into}`,
  ])
  const at = join(into, file)
  const got = sha256(await readFile(at))
  if (got !== archive) throw new Error(`${file} is ${got}, not ${archive}`)
  const { stdout } = await run('tar', ['-tzf', at])
  const odd = stdout.split('\n').find(path => path.includes('..') || !PLUGIN_FILE.test(path))
  if (odd !== undefined) throw new Error(`${file} holds ${odd}`)
  const files = join(into, name)
  await mkdir(files)
  await run('tar', ['-xzf', at, '-C', files])
  return files
}

export async function stock({ app = APP, from, stockItemIn, stockEntryOf } = {}) {
  const { plugins } = JSON.parse(await readFile(join(app, 'config', 'stock.json'), 'utf8'))
  const target = join(app, 'stock')
  await mkdir(dirname(target), { recursive: true })
  const next = await mkdtemp(`${target}-`)
  const scratch = await mkdtemp(join(tmpdir(), 'omne-stock-'))
  try {
    for (const plugin of plugins) {
      const { name, digest } = plugin
      const source = from === undefined ? await fetched(plugin, scratch) : join(from, name)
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
