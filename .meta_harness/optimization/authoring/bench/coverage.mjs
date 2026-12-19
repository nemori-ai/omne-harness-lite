// The coverage cells of the authoring surface, computed from the registry of a release tree and of the desktop's
// client tree, and which tasks of a set stand on each. A cell with no task is reported; nothing here names an entry.
// usage: node coverage.mjs dump <dir>                       writes server.json and client.json (runs two test files)
//        node coverage.mjs [--registry <dir>] [--set <name>]... [--data <folder>] [--check] [--json <file>]
// Without --registry the two dumps are made anew. Exit 1 with --check when a cell has no task, or a task names
// what the registry does not have.
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { dataFolder, tasksOf } from './data.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const TREE = resolve(HERE, '../../../..')
/** The two places that can read a registry whole: the release tree's test row and the desktop's own client tree. */
const DUMPS = [
  ['server', 'apps/harness-server', 'slow', 'tests/rows/plugin-server/registry-dump.spec.ts'],
  ['client', 'apps/desktop', 'fast', 'tests/every-point.spec.tsx'],
]

export function dump(dir) {
  mkdirSync(dir, { recursive: true })
  for (const [side, member, mode, file] of DUMPS) {
    const out = join(dir, `${side}.json`)
    const ran = spawnSync(
      'pnpm',
      ['exec', 'vitest', 'run', '--mode', mode, file, '-t', 'as data'],
      {
        cwd: join(TREE, member),
        encoding: 'utf8',
        env: { ...process.env, OMNE_REGISTRY_DUMP: out },
      },
    )
    if (ran.status !== 0) throw new Error(`the ${side} dump failed:\n${ran.stdout}\n${ran.stderr}`)
  }
  return dir
}

const open = contract => contract.scopes === undefined || contract.scopes === 'all'
const takesCode = contract => Object.values(contract.item?.fields ?? {}).includes('function')

/**
 * The cells of two dumps. A cell is one thing an author can make or use that is written its own way:
 * a category that can be created, a guest form, a lent port, and each kind of open point.
 */
export function cellsOf(server, client) {
  const cells = new Map()
  const entries = new Map()
  const add = (cell, entry, about) => {
    cells.set(cell, [...(cells.get(cell) ?? []), entry])
    entries.set(entry, { cell, ...about })
  }
  const categories = new Map(server.categories.map(({ key, item }) => [item.point, { key, item }]))
  for (const { key, item } of server.categories) {
    const creation =
      item.generalCreation === 'closed'
        ? 'none'
        : item.contract?.layout === undefined
          ? 'data'
          : 'directory'
    if (creation === 'none')
      entries.set(`category:${key}`, { cell: null, closed: 'not created by the general entry' })
    else add(`category:${key}`, `category:${key}`, { creation })
  }
  for (const [tree, side] of [
    ['server', server],
    ['client', client],
  ]) {
    const forms = new Set(side.guestForms.map(({ key }) => key))
    for (const { key } of side.guestForms) add(`form:${tree}/${key}`, `form:${tree}/${key}`, {})
    for (const { key } of side.ports) add(`port:${tree}/${key}`, `port:${tree}/${key}`, {})
    for (const point of side.points) {
      const name = point.name
      const contract = point.contract
      const entry = `point:${tree}/${name}`
      if (!open(contract)) {
        entries.set(entry, { cell: null, closed: contract.scopes.why })
        continue
      }
      const category = tree === 'server' ? categories.get(name) : undefined
      // A point of a category takes what that category is; a guest form or a category has a cell of its own.
      if (category !== undefined || forms.has(name)) {
        entries.set(entry, {
          cell: category === undefined ? `form:${tree}/${name}` : `category:${category.key}`,
        })
        continue
      }
      const kind = [
        tree,
        contract.item.kind,
        takesCode(contract) ? 'module' : 'data',
        contract.arity,
        contract.keyFrom === null ? 'own-key' : 'key-of-another-point',
      ].join('/')
      add(`kind:${kind}`, entry, {})
    }
  }
  return { cells, entries }
}

/** Which tasks stand on each cell: a task names entries, and an entry stands for its cell. */
export function covered({ cells, entries }, tasks) {
  const on = new Map([...cells.keys()].map(cell => [cell, []]))
  const unknown = []
  for (const task of tasks)
    for (const named of task.covers ?? []) {
      const entry = entries.get(named)
      if (entry === undefined) unknown.push({ task: task.id, names: named })
      else if (entry.cell !== null) on.get(entry.cell).push(task.id)
    }
  return { on, unknown, empty: [...on].filter(([, ids]) => ids.length === 0).map(([cell]) => cell) }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const argv = process.argv.slice(2)
  if (argv[0] === 'dump') {
    console.log(dump(resolve(argv[1])))
    process.exit(0)
  }
  const flags = { set: [] }
  for (let at = 0; at < argv.length; at += 1) {
    const name = argv[at].replace(/^--/u, '')
    if (name === 'check') flags.check = true
    else if (name === 'set') flags.set.push(argv[(at += 1)])
    else flags[name] = argv[(at += 1)]
  }
  const registry =
    flags.registry === undefined
      ? dump(mkdtempSync(join(tmpdir(), 'authoring-registry-')))
      : resolve(flags.registry)
  const read = side => JSON.parse(readFileSync(join(registry, `${side}.json`), 'utf8'))
  const found = cellsOf(read('server'), read('client'))
  const sets = flags.set.length === 0 ? ['dev', 'heldout'] : flags.set
  const folder = flags.data === undefined ? dataFolder() : resolve(flags.data)
  const out = { cells: found.cells.size, sets: {} }
  let failed = false
  for (const set of sets) {
    const tasks = tasksOf(set, folder)
    const { on, unknown, empty } = covered(found, tasks)
    out.sets[set] = { tasks: tasks.length, empty, unknown, on: Object.fromEntries(on) }
    console.log(
      `${set}: ${String(tasks.length)} tasks on ${String(found.cells.size - empty.length)}/${String(found.cells.size)} cells`,
    )
    for (const cell of empty)
      console.log(`  no task: ${cell} (${found.cells.get(cell).join(', ')})`)
    for (const { task, names } of unknown)
      console.log(`  ${task} names ${names}: not in the registry`)
    if (empty.length > 0 || unknown.length > 0) failed = true
  }
  if (flags.json !== undefined) {
    const cells = Object.fromEntries(found.cells)
    writeFileSync(resolve(flags.json), `${JSON.stringify({ ...out, entries: cells }, null, 1)}\n`)
  }
  process.exit(flags.check === true && failed ? 1 : 0)
}
