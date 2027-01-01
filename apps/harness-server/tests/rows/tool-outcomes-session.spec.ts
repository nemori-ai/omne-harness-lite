import { describe, expect, it } from 'vitest'
import type { WorkPort, WorkSent } from '@omne-harness/session-contract'
import { outcomesIntoSessions } from '../../src/rows/tool-outcomes-session/index.ts'
import { TOOL_OUTCOMES_SOURCE } from '../../src/rows/tool-outcomes-session/source.ts'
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

async function told(
  sent: WorkSent | readonly WorkSent[],
  principal: unknown = agentOf('ses-1'),
  content = [ASIDE, PICTURE],
) {
  const asked: Sending[] = []
  const warned: string[] = []
  const answers = [sent].flat()
  const tell = outcomesIntoSessions(
    {
      send: async input => {
        asked.push(input)
        return answers[Math.min(asked.length, answers.length) - 1]!
      },
    },
    message => warned.push(message),
  )
  const answer = await tell({
    principal,
    tenant: TENANT,
    parent: 'call-1' as never,
    request: 'r-1',
    said: 'it ended',
    content,
    readBack: 'read it so.',
    wake: false,
  })
  const blocks = asked.map(({ input }) => input('in' as never, null).message.blocks)
  return { answer, asked, warned, blocks }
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
    [{ kind: 'refused', reason: 'invalid', detail: '' }, true],
    [{ kind: 'refused', reason: 'denied', detail: '' }, true],
    [{ kind: 'refused', reason: 'archived', detail: '' }, true],
    [{ kind: 'refused', reason: 'frozen', detail: '' }, true],
  ] as const)('%j leaves it told: %j', async (sent, answer) => {
    expect((await told(sent)).answer).toBe(answer)
  })

  const REFUSED = {
    kind: 'refused',
    reason: 'invalid',
    detail: 'blocks[2]: no such medium',
  } as const
  const REST = { text: 'Not all of what it gave could be put into this conversation: read it so.' }
  const HEAD = { text: 'it ended' }

  it('refused as it is, it comes once with its words and how the rest is read, as the same request', async () => {
    const ARRIVED = { kind: 'arrived', input: 'in' as never } as const
    const { answer, asked, warned, blocks } = await told([REFUSED, ARRIVED])
    expect(answer).toBe(true)
    expect(asked.map(({ request }) => request)).toEqual(['r-1', 'r-1'])
    expect(blocks).toMatchObject([
      [HEAD, ASIDE, PICTURE],
      [HEAD, ASIDE, REST],
    ])
    expect(new Set(blocks[1]!.map(({ id }) => id)).size).toBe(3)
    expect(warned).toEqual([expect.stringContaining('blocks[2]: no such medium')])
  })

  it('its words refused too, it says that the call ended and how what came of it is read; that refused, nobody is asked again', async () => {
    const { answer, blocks, warned } = await told(REFUSED)
    expect(answer).toBe(true)
    expect(blocks).toMatchObject([
      [HEAD, ASIDE, PICTURE],
      [HEAD, ASIDE, REST],
      [HEAD, REST],
    ])
    expect(warned).toHaveLength(3)
    expect((await told(REFUSED, undefined, [])).blocks).toMatchObject([[HEAD]])
  })

  it('not taken now after a refusal, it is told again later from the start', async () => {
    const { answer, asked } = await told([REFUSED, { kind: 'unknown' }])
    expect([answer, asked.length]).toEqual([false, 2])
  })

  it('refused to the sender, no other form of it is tried', async () => {
    const { asked } = await told({ kind: 'refused', reason: 'denied', detail: '' })
    expect(asked).toHaveLength(1)
  })

  it('a call of no session has nobody to tell', async () => {
    const { answer, asked } = await told({ kind: 'arrived', input: 'in' as never }, {})
    expect(answer).toBe(true)
    expect(asked).toEqual([])
  })
})
