import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { loadPacked, pack, pinnedAt } from './pack.ts'
import type { Sets } from './audit.ts'
import { resultsIn } from './results.ts'
import { RulingsSchema, type Rulings } from './ruling.ts'
import { madeIn, standingsOf, type Standing } from './standing.ts'
import { tableOf } from './table.ts'

const TOPIC = join(import.meta.dirname, '..', '..')
const USAGE = `usage:
  bench pack --authored <directory> --out <directory> --version <name>   write the packed sets and their manifest
  bench verify [--data <directory>] [--checkout <directory>]              read the data back and check every task
  bench tasks [--data <directory>] [--checkout <directory>]               what became of every public task we take
  bench versus --results <directory> --model <route> [--data ...]         two sorts of hands on the same tasks
               [--rulings <file>]...   and again where a check was wrong, from what was kept of each run`

const countsOf = (sets: Sets): string =>
  Object.entries(sets)
    .map(([name, rows]) => {
      const splits = Map.groupBy(rows as readonly { split: string }[], row => row.split)
      return `${name} ${String(rows.length)} (${[...splits].map(([split, own]) => `${split} ${String(own.length)}`).join(', ')})`
    })
    .join('\n')

/** Held-out tasks are counted and never named: whoever tunes the product reads this. */
function listed(standings: readonly Standing[]): string {
  const shown = standings
    .filter(({ split }) => split !== 'holdout')
    .map(({ id, stands, why }) => `${id}\t${stands}${why && `: ${why}`}`)
  const counts = [
    ...Map.groupBy(standings, one => `${one.set} ${one.split} ${one.source}: ${one.stands}`),
  ].map(([what, own]) => `${what} ${String(own.length)}`)
  return [...shown, '', ...counts].join('\n')
}

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    authored: { type: 'string' },
    out: { type: 'string' },
    version: { type: 'string' },
    data: { type: 'string' },
    checkout: { type: 'string' },
    results: { type: 'string' },
    model: { type: 'string' },
    rulings: { type: 'string', multiple: true, default: [] },
  },
})

const pinned = (): string =>
  pinnedAt(
    join(TOPIC, 'data-pin.json'),
    values.checkout ??
      process.env['OMNE_BENCHMARKS_DIR'] ??
      join(TOPIC, '..', '..', '..', '..', 'omne-harness-benchmarks'),
  )
const verbs: Readonly<Record<string, () => void>> = {
  pack() {
    const { authored, out, version } = values
    if (authored === undefined || out === undefined || version === undefined) return usage()
    pack(authored, out, version)
    console.log(countsOf(loadPacked(out)))
  },
  verify: () => console.log(countsOf(loadPacked(values.data ?? pinned()))),
  tasks() {
    const data = values.data ?? pinned()
    const standings = standingsOf(loadPacked(data), madeIn(data))
    console.log(listed(standings))
    if (standings.some(({ stands }) => stands.startsWith('not'))) process.exitCode = 1
  },
  versus() {
    const { results, model } = values
    if (results === undefined || model === undefined) return usage()
    const data = values.data ?? pinned()
    const sets = loadPacked(data)
    console.log(tableOf(resultsIn(results, sets), model))
    if (values.rulings.length === 0) return
    const rulings: Rulings = Object.assign(
      {},
      ...values.rulings.map(file => RulingsSchema.parse(JSON.parse(readFileSync(file, 'utf8')))),
    )
    const again = resultsIn(results, sets, { rulings, tasks: madeIn(data).tasks })
    console.log(
      `\njudged again: ${String(Object.keys(rulings).length)} tasks\n${tableOf(again, model)}`,
    )
  },
}
function usage(): void {
  console.error(USAGE)
  process.exitCode = 2
}
;(verbs[positionals[0] ?? ''] ?? usage)()
