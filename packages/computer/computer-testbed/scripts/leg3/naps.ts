// How well the witness stays awake on this machine as busy as it is now. It opens no window and sends no key.
import type { Run } from './run.ts'
import { LONGEST_NAP_MS } from '../../src/tries.ts'
import { longestNaps } from '../../src/verdict.ts'

const SECONDS = 30
const TRY_MS = 600
const NS = 1e6

export async function naps(run: Run): Promise<object> {
  const lines = await run.until(run.stage.hand('witness', { seconds: SECONDS }).done())
  const awake = lines.filter(line => line.kind === 'awake')
  const [from, to] = [awake[0]?.t ?? 0, awake.at(-1)?.t ?? 0]
  const threads = Object.keys(longestNaps(lines, from, to)).map(thread => {
    const moments = awake.filter(line => line['of'] === thread).map(line => line.t)
    const gaps = moments.slice(1).map((t, at) => (t - moments[at]!) / NS)
    gaps.sort((one, other) => one - other)
    const share = (part: number) =>
      Math.round((gaps[Math.floor(gaps.length * part)] ?? 0) * 10) / 10
    return {
      thread,
      looks: gaps.length,
      middle: share(0.5),
      of99: share(0.99),
      longest: share(0.99999),
    }
  })
  const tries = Array.from({ length: Math.floor((to - from) / NS / TRY_MS) }, (_, at) => {
    const start = from + at * TRY_MS * NS
    return Math.max(...Object.values(longestNaps(lines, start, start + TRY_MS * NS)))
  })
  const good = tries.filter(longest => longest <= LONGEST_NAP_MS).length
  return { threads, tries: tries.length, wouldCount: good }
}
