import { describe, expect, it } from 'vitest'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import { judgeMessage } from '@omne-harness/message'
import {
  agentNotices,
  browserInputSource,
  noticeInput,
} from '../../../src/rows/browser/agent-notices.ts'
import type { SystemWordDeps } from '../../../src/rows/session-input-sources/system-words.ts'

const tenantOf = (account: string): TenantId => {
  const parsed = tenantCodec.parse(
    JSON.stringify({ organization: 'org_0123456789abcdefghjkmnpqrs', account }),
  )
  if (!parsed.ok) throw new Error('tenant fixture did not parse')
  return parsed.value
}
const tenant = tenantOf('acc_0123456789abcdefghjkmnpqrs')
const OTHER = tenantOf('acc_1123456789abcdefghjkmnpqrs')

const NOTICE = { name: 't1/1/taken', scope: 'scope-1', tab: 't1', of: 'taken' } as const
const BACK = { ...NOTICE, name: 't1/1/returned', of: 'returned' } as const
const OK = { ok: { receipt: {}, progress: { stage: 'requested' } } }

function world(
  over: Partial<{ run: string | null | undefined; answer: unknown; owner: unknown }> = {},
) {
  const sent: [string, Parameters<NonNullable<SystemWordDeps['accept']>>[0]][] = []
  const answer = 'answer' in over ? over.answer : OK
  const settle = () => {
    if (answer === 'throws') throw new Error('the session broke')
    return answer === undefined ? undefined : Promise.resolve(answer as never)
  }
  const notices = agentNotices({
    owners: () => ({
      lookup: async () =>
        (over.owner ?? { kind: 'bound', tenant, session: 's-1', generation: '1' }) as never,
    }),
    running: async () => ('run' in over ? over.run : 'run-1'),
    accept: input => {
      sent.push(['accept', input])
      return settle()
    },
    interrupt: ({ urgent, ...input }) => {
      sent.push(['interrupt', { ...input, value: urgent }])
      return settle()
    },
  })
  return { notices, sent }
}

describe('telling the agent what the person did to its tab', () => {
  it('goes into the Run at work by the same identity each time it is told, and does not wake one at rest', async () => {
    const { notices, sent } = world()
    expect(await notices.tell(tenant, NOTICE)).toBe('interrupted')
    expect(await notices.tell(tenant, NOTICE)).toBe('interrupted')
    expect(sent).toHaveLength(2)
    expect(sent[0]).toEqual(sent[1])
    expect(sent[0]?.[0]).toBe('interrupt')
    expect(sent[0]?.[1]).toMatchObject({ session: 's-1', run: 'run-1', value: { wake: false } })
    const resting = world({ run: null })
    expect(await resting.notices.tell(tenant, NOTICE)).toBe('idle')
    expect(resting.sent).toEqual([])
  })

  it('wakes the session for a tab that came back', async () => {
    const { notices, sent } = world({ run: null })
    expect(await notices.tell(tenant, BACK)).toBe('woken')
    expect(sent[0]?.[0]).toBe('accept')
    expect(sent[0]?.[1].value.wake).toBe(true)
  })

  it('finds an agent that ended in between at rest', async () => {
    const ended = world({ answer: { failure: { kind: 'terminal' } } })
    expect(await ended.notices.tell(tenant, NOTICE)).toBe('idle')
  })

  it('tells one that is handing off as well: the Run that goes on with its work reads it', async () => {
    const closing = world({ answer: { ok: { receipt: {}, progress: null } } })
    expect(await closing.notices.tell(tenant, NOTICE)).toBe('interrupted')
  })

  it.each([
    ['the scope of another tenant', { owner: { kind: 'bound', tenant: OTHER, session: 's' } }],
    ['a scope nobody knows', { owner: { kind: 'unknown' } }],
    ['a session whose work cannot be read', { run: undefined }],
    ['a session that is not there', { answer: undefined }],
    ['a session that refuses', { answer: { failure: { kind: 'denied' } } }],
    ['a session nobody knows took it', { answer: { failure: { kind: 'commit-unknown' } } }],
    ['a session that breaks', { answer: 'throws' }],
  ])('says it was not told for %s', async (_name, over) => {
    expect(await world(over).notices.tell(tenant, NOTICE)).toBe('not-told')
  })

  it('says only what happened and the number of the tab, as a message of the system', () => {
    for (const of of ['taken', 'locked', 'closed', 'returned'] as const) {
      const input = noticeInput({ ...NOTICE, of }, 'input-1' as never)
      const judged = judgeMessage(input.message)
      if (!('ok' in judged)) throw new Error(JSON.stringify(judged))
      expect(judged.ok.role).toBe('system_reminder')
      expect(JSON.stringify(input.message)).toContain('browser tab t1')
    }
    const source = browserInputSource('browser')
    expect(source).toMatchObject({
      wake: 'as-requested',
      accepts: { subject: 'system', component: 'browser' },
    })
  })
})
