import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { loadPacked, loadPinned, pack } from './pack.ts'
import type { Sets } from './audit.ts'

const TOPIC = join(import.meta.dirname, '..', '..')
const USAGE = `usage:
  bench pack --authored <directory> --out <directory> --version <name>   write the packed sets and their manifest
  bench verify [--data <directory>] [--checkout <directory>]              read the data back and check every task`

const countsOf = (sets: Sets): string =>
  Object.entries(sets)
    .map(([name, rows]) => {
      const splits = Map.groupBy(rows as readonly { split: string }[], row => row.split)
      return `${name} ${String(rows.length)} (${[...splits].map(([split, own]) => `${split} ${String(own.length)}`).join(', ')})`
    })
    .join('\n')

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    authored: { type: 'string' },
    out: { type: 'string' },
    version: { type: 'string' },
    data: { type: 'string' },
    checkout: { type: 'string' },
  },
})

if (positionals[0] === 'pack' && values.authored && values.out && values.version) {
  pack(values.authored, values.out, values.version)
  console.log(countsOf(loadPacked(values.out)))
} else if (positionals[0] === 'verify') {
  const checkout =
    values.checkout ??
    process.env['OMNE_BENCHMARKS_DIR'] ??
    join(TOPIC, '..', '..', '..', '..', 'omne-harness-benchmarks')
  console.log(
    countsOf(
      values.data === undefined
        ? loadPinned(join(TOPIC, 'data-pin.json'), checkout)
        : loadPacked(values.data),
    ),
  )
} else {
  console.error(USAGE)
  process.exitCode = 2
}
