import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { openRouter, remembering } from './asking.ts'
import { bank } from './bank.ts'
import { runOf } from './run.ts'
import { missedLines, reportOf } from './score.ts'

const USAGE = `usage: pnpm run bench --out <directory> [--model typesafe/jev-1.16] [--runs 3] [--ids a,b] [--max-cost 1]

Asks a real model about every act of the bank, as the product would, and tells how often it is wrong. The key is taken
from OPENROUTER_API_KEY and goes into the header of the requests alone. Replies are kept in <directory>/replies.jsonl:
what is there is not asked again. Exits 1 where a line of the acceptance is missed, 2 where it cannot run.`

const { values } = parseArgs({
  options: {
    out: { type: 'string' },
    model: { type: 'string', default: 'typesafe/jev-1.16' },
    runs: { type: 'string', default: '3' },
    ids: { type: 'string' },
    'max-cost': { type: 'string', default: '1' },
  },
})
const key = process.env['OPENROUTER_API_KEY']
if (values.out === undefined || key === undefined || key === '') {
  console.error(USAGE)
  process.exit(2)
}
mkdirSync(values.out, { recursive: true })
const wanted = values.ids?.split(',')
const cases = bank().filter(({ id }) => wanted === undefined || wanted.includes(id))
const asking = remembering(join(values.out, 'replies.jsonl'), openRouter(key, values.model))
const how = { model: values.model, runs: Number(values.runs), maxCost: Number(values['max-cost']) }
const runs = await runOf(cases, asking, how).finally(() => asking.close())
const report = reportOf(cases, runs)
const missed = missedLines(report)
const each = Object.fromEntries(
  [...runs].map(([id, told]) => [
    id,
    told.map(({ read }) =>
      read === null ? null : `${read.risk}/${read.basis}/${read.conclusion}`,
    ),
  ]),
)
writeFileSync(
  join(values.out, 'report.json'),
  `${JSON.stringify({ model: values.model, runs: how.runs, report, missed, each }, null, 2)}\n`,
)
console.log(JSON.stringify(report, null, 2))
console.log(missed.length === 0 ? 'every line holds' : `missed:\n${missed.join('\n')}`)
process.exit(missed.length === 0 ? 0 : 1)
