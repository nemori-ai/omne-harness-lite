import type { Context } from '@deepseek-ai/cordis'
import { goalStandingKey } from '@omne-harness/goal-cordis-contract/cordis'
import { tenantCodec } from '@omne-harness/legal-identity'
import { expect, it } from 'vitest'
import { goalBlock } from '../src/standing.ts'

const read = tenantCodec.parse(
  JSON.stringify({ organization: `org_${'a'.repeat(26)}`, account: `acc_${'1'.repeat(26)}` }),
)
if (!read.ok) throw new Error('fixture tenant')
const access = { principal: 'x', tenant: read.value, session: 'session-1' } as never
const CLOSED = [{ tool: 'Goal', command: 'propose', reason: 'why' }]

type Standing = Readonly<{ examines: boolean; has: boolean }>
function told(
  standing: Standing | 'unavailable' | 'absent',
  work: object = {},
  closed: unknown = CLOSED,
) {
  const lines: string[] = []
  const answer =
    standing === 'unavailable' ? { kind: 'unavailable' } : { kind: 'read', value: standing }
  const service = { of: async (_: string, line: string) => (lines.push(line), answer) }
  const ctx = {
    get: (key: unknown) => (key === goalStandingKey && standing !== 'absent' ? service : undefined),
  } as unknown as Context
  const block = goalBlock(ctx, {
    closedBy: async () => (closed === 'unreadable' ? undefined : closed) as never,
  })
  const snapshot = { residents: [], creation: { purpose: null }, line: 'line-1', ...work } as never
  return Promise.resolve(block.read(access, snapshot)).then(value => ({ value, lines }))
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

it('is of the line of work, whichever session goes on with it', async () => {
  const has = { examines: false, has: true }
  expect((await told(has)).lines).toEqual(['line-1'])
  expect((await told(has, { line: undefined })).lines).toEqual(['session-1'])
})
