import type { Compared } from './judge.ts'
import type { Results } from './results.ts'
import { SIDES, versusOf, type Ran } from './versus.ts'

/** As the problem says: five points, and nothing is said from fewer than ten families. */
const RULE = { epsilon: 0.05, families: 10 }

const ranAs = ({ isDone, isUninterrupted, isUnseen, seconds, dollars, asks }: Ran): string => {
  const quiet = isUnseen ? 'quiet' : isUninterrupted ? 'seen' : 'INTERRUPTED'
  return `${isDone ? 'done' : 'not done'}, ${quiet}, ${String(seconds)}s, ${dollars.toFixed(3)} USD, ${String(asks)} asks`
}

const headAs = (head: string, { quality, difference, at90, at95 }: Compared): string => {
  const [narrow, wide] = [at90, at95].map(
    ({ low, high }) => `${low.toFixed(3)} to ${high.toFixed(3)}`,
  )
  return `${head}: ${quality}; ours minus theirs ${difference.toFixed(3)}; 90% ${narrow!}; 95% ${wide!}`
}

/** Held-out tasks are counted and never named: whoever tunes the product reads this. */
export function tableOf({ pairs, dropped }: Results, model: string): string {
  const { totals, heads, isAhead } = versusOf(pairs, { ...RULE, model })
  const named = pairs.filter(({ split }) => split !== 'holdout')
  return [
    ...named.map(({ task, repeat, ours, theirs }) =>
      [String(repeat), task, ranAs(ours), ranAs(theirs)].join('\t'),
    ),
    '',
    ...dropped.map(({ task, split, repeat, why }) =>
      split === 'holdout' ? 'dropped: one held out' : `dropped: ${String(repeat)} ${task}: ${why}`,
    ),
    ...SIDES.map(side => `${side}\t${JSON.stringify(totals[side])}`),
    ...Object.entries(heads).map(([head, compared]) => headAs(head, compared)),
    `${String(pairs.length)} pairs; ours ahead of theirs: ${isAhead ? 'yes' : 'no'}`,
  ].join('\n')
}
