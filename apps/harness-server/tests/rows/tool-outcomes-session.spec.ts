import { describe, expect, it } from 'vitest'
import type { WorkPort, WorkSent } from '@omne-harness/session-contract'
import {
  outcomesIntoSessions,
  TOOL_OUTCOMES_SOURCE,
} from '../../src/rows/tool-outcomes-session/index.ts'
import { fixtureTenant } from '../entry/support.ts'
import { inProcessPrincipalAuthority } from '@omne-harness/identity'
import { SESSION_WORK_OWNER } from '../../src/rows/authorization/principals.ts'
import { SESSION_WORK_COMPONENT } from '../../src/rows/tool-runtime/session-work.ts'

type Sending = Parameters<WorkPort['send']>[0]
const TENANT = fixtureTenant('a')

function agentOf(session: string): unknown {
  const { issuer } = inProcessPrincipalAuthority()
  const actor = issuer.issueSystem({ component: SESSION_WORK_COMPONENT })
  if ('failure' in actor) throw new Error('no actor')
  const issued = issuer.issueActingForTenant({
    actor: actor.ok,
    tenant: TENANT,
    work: { owner: SESSION_WORK_OWNER, work: session },
  } as never)
  if ('failure' in issued) throw new Error(JSON.stringify(issued))
  return issued.ok
}

const ASIDE = {
  kind: 'text',
  id: 'aside',
  visibility: { toHuman: true, toModel: false },
  text: 'for the person alone',
} as never
const PICTURE = { kind: 'image', id: 'picture', ref: { key: 'k' } } as never

async function told(sent: WorkSent, principal: unknown = agentOf('ses-1')) {
  const asked: Sending[] = []
  const tell = outcomesIntoSessions({ send: async input => (asked.push(input), sent) })
  const answer = await tell({
    principal,
    tenant: TENANT,
    parent: 'call-1' as never,
    request: 'r-1',
    said: 'it ended',
    content: [ASIDE, PICTURE],
    wake: false,
  })
  return { answer, asked }
}

describe('an outcome that came after the call that asked for it had answered', () => {
  it('goes to the session whose work the call was, as a reminder that says which call when the session knows', async () => {
    const { answer, asked } = await told({ kind: 'arrived', input: 'in' as never })
    expect(answer).toBe(true)
    expect(asked).toMatchObject([
      { session: 'ses-1', source: TOOL_OUTCOMES_SOURCE, request: 'r-1', about: 'call-1' },
    ])
    const input = asked[0]!.input('in' as never, null)
    expect(input).toMatchObject({
      input: 'in',
      source: TOOL_OUTCOMES_SOURCE,
      wake: false,
      message: { role: 'system_reminder', blocks: [{ text: 'it ended' }, ASIDE, PICTURE] },
    })
    expect(asked[0]!.input('in' as never, 'This is background call b1.')).toMatchObject({
      message: {
        blocks: [{ text: 'This is background call b1.\n\nit ended' }, ASIDE, PICTURE],
      },
    })
  })

  it.each([
    [{ kind: 'later', diagnostic: 'not created yet' }, false],
    [{ kind: 'unknown' }, false],
    [{ kind: 'refused', reason: 'invalid', detail: '' }, false],
    [{ kind: 'refused', reason: 'denied', detail: '' }, false],
    [{ kind: 'refused', reason: 'archived', detail: '' }, true],
    [{ kind: 'refused', reason: 'frozen', detail: '' }, true],
  ] as const)('%j leaves it told: %j', async (sent, answer) => {
    expect((await told(sent)).answer).toBe(answer)
  })

  it('a call of no session has nobody to tell', async () => {
    const { answer, asked } = await told({ kind: 'arrived', input: 'in' as never }, {})
    expect(answer).toBe(true)
    expect(asked).toEqual([])
  })
})
