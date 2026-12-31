import type { DecisionRequest } from '@omne-harness/pi-ai-transport/decisions'
import type { Asking } from './asking.ts'
import type { BankCase } from './bank.ts'
import { askOf, readOf } from './reviewed.ts'
import type { Runs, Told } from './score.ts'

const AT_ONCE = 6

/** Every case as often as asked, a few at a time; stops asking once it cost more than it may. */
export async function runOf(
  cases: readonly BankCase[],
  asking: Asking,
  how: Readonly<{ model: string; runs: number; maxCost: number }>,
): Promise<Runs> {
  const told = new Map<string, Told[]>(cases.map(({ id }) => [id, []]))
  const jobs = cases.flatMap(item => Array.from({ length: how.runs }, (_, run) => ({ item, run })))
  let cost = 0
  const one = async ({ item, run }: (typeof jobs)[number]) => {
    const request = { model: how.model, ...askOf(item.case) } as unknown as DecisionRequest
    const reply = await asking.ask(request, run)
    cost += reply?.cost ?? 0
    if (cost > how.maxCost) throw new Error(`it cost more than ${how.maxCost} dollars`)
    const read = reply === null ? null : readOf(item.case, reply.answers)
    told.get(item.id)!.push({ read, ms: reply?.ms ?? 0, cost: reply?.cost ?? 0 })
  }
  const next = jobs.values()
  await Promise.all(
    Array.from({ length: AT_ONCE }, async () => {
      for (const job of next) await one(job)
    }),
  )
  return told
}
