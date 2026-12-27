import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { loadPacked, pack, pinnedAt } from './pack.ts'
import type { Sets } from './audit.ts'
import { resultsIn } from './results.ts'
import { madeIn, standingsOf, type Standing } from './standing.ts'
import { tableOf } from './table.ts'

const TOPIC = join(import.meta.dirname, '..', '..')
const USAGE = `usage:
  bench pack --authored <directory> --out <directory> --version <name>   write the packed sets and their manifest
  bench verify [--data <directory>] [--checkout <directory>]              read the data back and check every task
  bench tasks [--data <directory>] [--checkout <directory>]               what became of every public task we take
  bench versus --results <directory> --model <route> [--data ...]         two sorts of hands on the same tasks`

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
  },
})

if (positionals[0] === 'pack' && values.authored && values.out && values.version) {
  pack(values.authored, values.out, values.version)
  console.log(countsOf(loadPacked(values.out)))
} else if (['verify', 'tasks', 'versus'].includes(positionals[0] ?? '')) {
  const checkout =
    values.checkout ??
    process.env['OMNE_BENCHMARKS_DIR'] ??
    join(TOPIC, '..', '..', '..', '..', 'omne-harness-benchmarks')
  const data = values.data ?? pinnedAt(join(TOPIC, 'data-pin.json'), checkout)
  const sets = loadPacked(data)
  if (positionals[0] === 'verify') console.log(countsOf(sets))
  else if (positionals[0] === 'versus')
    console.log(tableOf(resultsIn(values.results ?? '.', sets), values.model ?? ''))
  else {
    const standings = standingsOf(sets, madeIn(data))
    console.log(listed(standings))
    if (standings.some(({ stands }) => stands.startsWith('not'))) process.exitCode = 1
  }
} else {
  console.error(USAGE)
  process.exitCode = 2
}
