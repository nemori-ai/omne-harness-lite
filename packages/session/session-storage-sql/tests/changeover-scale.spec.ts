import { operationId } from '@omne-harness/session-contract/testing'
import { expect, it } from 'vitest'
import { app, type App } from './fixtures/app.ts'
import { agentPublisher } from './fixtures/real-provider.ts'
import { base, driver, sqlEnd, workOf, type Driver } from './fixtures/changeover.ts'

/** Lists are kept in small parts that are joined now and then: a session is compared with its like, ten with ten. */
const TEN = 10
const ROUNDS = 20
/** The word on the limit comes once in a session. */
const TOLD_AFTER = [7, 18]
/** A longer thread writes longer numbers, and joins longer parts less often. */
const DIGITS = 1.03
const JOINS = 1.15

type Cost = Readonly<{ commits: number; reads: number; rows: number; writes: number; text: number }>

function meter({ provider }: App) {
  const { calls, participantReads, participantWrites } = provider
  const marks = () => [calls.length, participantReads.length, participantWrites.length] as const
  return async (step: () => Promise<unknown>): Promise<Cost> => {
    const [at, readAt, wroteAt] = marks()
    await step()
    const reads = participantReads.slice(readAt)
    const writes = participantWrites.slice(wroteAt)
    return {
      commits: calls.slice(at).filter(({ kind }) => kind === 'commit').length,
      reads: reads.length,
      rows: reads.reduce((sum, { rows }) => sum + rows, 0),
      writes: writes.length,
      text: writes.reduce((sum, { text }) => sum + text, 0),
    }
  }
}

/** One session of a work thread, step by step, up to the handoff that opens the next one. */
async function sessionSteps(a: App, drive: Driver, tells = false) {
  const cost = meter(a)
  const costs: Record<string, Cost> = { start: await cost(() => drive.start()) }
  if (tells) {
    const input = { ...base, operation: operationId(drive.next('limit')), limit: 1 }
    const command = { kind: 'noteHandoffLimit', input } as const
    costs['tell the limit'] = await cost(() => drive.commit(command, 'agent'))
  }
  const { run } = await workOf(a.port)
  if (run.kind !== 'active') throw new Error('no Run was opened')
  const [input] = run.initial
  costs['take'] = await cost(() => drive.take(input!))
  costs['deliver'] = await cost(() => drive.deliver(input!))
  costs['hand off'] = await cost(() => drive.handOff())
  costs['open the next'] = await cost(() => drive.end())
  return costs
}

it('a step of a session costs the same however often the work was handed on before', async () => {
  const a = await app()
  const agent = agentPublisher({
    storage: a.provider.storage,
    combination: { combinationVersion: 'c1', manifestDigest: 'a'.repeat(64) },
    domainOf: () => 'dom_0',
  })
  const drive = driver([sqlEnd(a.port, agent)])
  await drive.create()
  await drive.accept('input-1')
  const costs: Record<string, Cost>[] = []
  for (let handoffs = 0; handoffs <= ROUNDS; handoffs += 1)
    costs.push(await sessionSteps(a, drive, TOLD_AFTER.includes(handoffs)))
  const [early, late] = [costs.slice(1, 1 + TEN), costs.slice(1 + TEN)]
  expect(late).toHaveLength(TEN)
  for (const step of ['start', 'take', 'deliver', 'hand off', 'open the next']) {
    const usual = (sessions: typeof costs, of: keyof Cost) =>
      sessions.map(each => each[step]![of]).toSorted((left, right) => left - right)[TEN / 2 - 1]!
    const all = (sessions: typeof costs) =>
      sessions.reduce((sum, each) => sum + each[step]!.text, 0)
    for (const of of ['commits', 'reads', 'writes'] as const)
      expect([step, of, usual(late, of)]).toEqual([step, of, usual(early, of)])
    expect([step, usual(late, 'text') <= usual(early, 'text') * DIGITS]).toEqual([step, true])
    expect([step, all(late) <= all(early) * JOINS]).toEqual([step, true])
    // What is read by the page is a page at most, and from there on the same.
    const rows = new Set(late.map(each => each[step]!.rows))
    expect([step, rows.size]).toEqual([step, 1])
  }
  const [one, other] = TOLD_AFTER.map(handoffs => costs[handoffs]!['tell the limit']!)
  expect({ ...one!, text: 0 }).toEqual({ ...other!, text: 0, commits: 1 })
  expect(other!.text).toBeLessThanOrEqual(one!.text * DIGITS)
})
