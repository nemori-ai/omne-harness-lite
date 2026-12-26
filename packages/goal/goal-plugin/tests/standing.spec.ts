import type { Context } from '@deepseek-ai/cordis'
import { goalStandingKey } from '@omne-harness/goal-cordis-contract/cordis'
import { tenantCodec } from '@omne-harness/legal-identity'
import { DRIVEN_WORK_NEED } from '@omne-harness/session-cordis-contract/cordis'
import { expect, it } from 'vitest'
import {
  drivenWork,
  examiningWork,
  EXAMINING_NEED,
  goalBlock,
  goalConditions,
} from '../src/standing.ts'

const read = tenantCodec.parse(
  JSON.stringify({ organization: `org_${'a'.repeat(26)}`, account: `acc_${'1'.repeat(26)}` }),
)
if (!read.ok) throw new Error('fixture tenant')
const TENANT = read.value
const access = { principal: 'x', tenant: read.value, session: 'session-1' } as never
const CLOSED = [{ tool: 'Goal', command: 'propose', reason: 'why' }]

type Standing = Readonly<{ examines: boolean; has: boolean }>
function told(
  standing: Standing | 'unavailable' | 'absent',
  work: object = {},
  closed: unknown = CLOSED,
) {
  const asked = { of: [] as string[], tools: [] as unknown[] }
  const answer =
    standing === 'unavailable' ? { kind: 'unavailable' } : { kind: 'read', value: standing }
  const service = { of: async (_: string, session: string) => (asked.of.push(session), answer) }
  const ctx = {
    get: (key: unknown) => (key === goalStandingKey && standing !== 'absent' ? service : undefined),
  } as unknown as Context
  const block = goalBlock(ctx, {
    async closedBy(_ctx, _access, residents) {
      asked.tools.push(residents)
      return (closed === 'unreadable' ? undefined : closed) as never
    },
  })
  const snapshot = { residents: [], creation: { purpose: null }, ...work } as never
  return Promise.resolve(block.read(access, snapshot)).then(value => ({ value, ...asked }))
}

it('is told to a session with a goal, one that examines, and one made to examine; no other has the block', async () => {
  const none = { examines: false, has: false }
  expect((await told(none)).value).toBeNull()
  expect((await told({ ...none, has: true })).value).toEqual({ examining: false, closed: CLOSED })
  expect((await told({ ...none, examines: true })).value).toMatchObject({ examining: true })
  const made = { creation: { purpose: 'goal-examination' } }
  expect((await told(none, made)).value).toMatchObject({ examining: false })
})

it('is not known, rather than left out, while goals, the tools of the session or its closed commands cannot be read', async () => {
  const has = { examines: false, has: true }
  expect((await told('absent')).value).toBeUndefined()
  expect((await told('unavailable')).value).toBeUndefined()
  expect((await told(has, { residents: undefined })).value).toBeUndefined()
  expect((await told(has, {}, 'unreadable')).value).toBeUndefined()
})

it('is judged by the tools the session keeps', async () => {
  const has = { examines: false, has: true }
  expect(await told(has, { residents: ['Goal'] })).toMatchObject({
    of: ['session-1'],
    tools: [['Goal']],
  })
})

type Supplied = Readonly<{ supply(asked: object): unknown }>
const lists = (standings: unknown) => {
  const service = { standings: async () => standings }
  const ctx = {
    get: (key: unknown) =>
      key === goalStandingKey && standings !== 'absent' ? service : undefined,
  } as unknown as Context
  return [drivenWork(ctx), examiningWork(ctx)]
}

const valueOf = async ({ blocks = [] }: ReturnType<typeof drivenWork>) => {
  const [block] = blocks as unknown as readonly Supplied[]
  return block?.supply({ tenant: TENANT })
}

it('two lists tell of goals: the works one drives, each with why, and the sessions that examine; each answers its own need', async () => {
  const all = lists({ kind: 'read', value: { drives: ['line-1'], examiners: ['line-2'] } })
  const told = await Promise.all(all.map(each => valueOf(each)))
  expect(told).toEqual([
    {
      kind: 'value',
      value: [{ line: 'line-1', says: 'an active goal drives without asking the person' }],
    },
    { kind: 'value', value: [{ line: 'line-2', says: null }] },
  ])
  expect(all.map(each => each.needs?.map(({ need }) => need.name))).toEqual([
    [DRIVEN_WORK_NEED],
    [EXAMINING_NEED],
  ])
})

it('neither list is empty while goals cannot be read: it is not known', async () => {
  for (const standings of ['absent', { kind: 'unavailable' }])
    for (const each of lists(standings))
      expect(await valueOf(each)).toEqual({ kind: 'unavailable' })
})

it('the commands of an examining session and of a working one shut each other, and an agent sets its own goal only where it may', () => {
  const conditions = goalConditions(false)
  expect(conditions.examining.when).toEqual([{ listed: EXAMINING_NEED }])
  expect(conditions.working.when).toEqual([{ notListed: EXAMINING_NEED }])
  expect(conditions['goal-settable'].when).toEqual([{ fact: 'attendance', is: 'attended' }])
  expect(goalConditions(true)['goal-settable'].when).toEqual([])
})
