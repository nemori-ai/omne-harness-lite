import { tenantCodec } from '@omne-harness/legal-identity'
import { describe, expect, it } from 'vitest'
import { imSettings } from '../src/settings.ts'
import { createOpens, replyCreation } from '../src/opens.ts'

const parsed = tenantCodec.parse(
  '{"organization":"org_00000000000000000000000000","account":"acc_00000000000000000000000001"}',
)
if (!parsed.ok) throw new Error('illegal test tenant')
const TENANT = parsed.value
const AGENT = {
  mapped: { candidate: { name: 'im-reply' }, execution: {}, entryContract: {} },
  modes: {
    permission: 'bypass-permissions',
    environment: { name: 'local' },
    collaboration: 'auto-drive',
  },
} as never
const PLACE = { workspace: 'wsp', workspaceAttachment: { instance: 'i', basis: 'b' } } as never
const SHOWS = {
  workspace: 'w',
  instance: 'i',
  place: '{"workspace":null,"workspaceAttachment":null,"emptied":true}',
}

describe('the conversation colleagues are answered from', () => {
  it('asks before it speaks though the deployment skips that, is attended so that it can, and is sealed', () => {
    expect(replyCreation(AGENT, { title: '#华东 小李：在吗', place: PLACE })).toMatchObject({
      definition: { name: 'im-reply' },
      modes: {
        kind: 'explicit',
        value: {
          permission: 'auto_permission',
          collaboration: 'co-work',
          environment: { name: 'local' },
        },
      },
      attendance: 'attended',
      sealed: true,
      workspace: 'wsp',
      initial: null,
      title: '#华东 小李：在吗',
    })
  })

  it('is not made while the modes of the deployment cannot be read', () => {
    const unread = { ...(AGENT as object), modes: undefined } as never
    expect(replyCreation(unread, { title: '', place: PLACE })).toBeUndefined()
  })
})

type Made = Readonly<{ ok: null }> | Readonly<{ failure: { kind: string } }>
function opening(more: Record<string, unknown> = {}) {
  const created: Record<string, unknown>[] = []
  const warned: string[] = []
  const named: string[] = []
  const state = {
    agent: AGENT as unknown,
    made: { ok: null } as Made,
    isUp: true,
    agents: undefined as unknown,
    basis: null as unknown,
    laid: { kind: 'laid', place: { ...(PLACE as object), emptied: true } } as unknown,
    ...more,
  }
  const laid: Record<string, unknown>[] = []
  const create = async (input: Record<string, unknown>) => {
    created.push(input)
    return state.made
  }
  const ctx = {
    logger: () => ({ warn: (...told: unknown[]) => void warned.push(told.join(' ')) }),
    intercept: () => ({ get: () => (state.isUp ? { management: { create } } : undefined) }),
  }
  const opens = createOpens(ctx as never, {
    system: () => 'the IM',
    agentNow: async (_ctx, _tenant, name) => {
      if (name !== 'im-reply') named.push(name)
      const known = state.agents as Record<string, unknown> | undefined
      return (known === undefined ? state.agent : known[name]) as never
    },
    initialization: () => 'registered' as never,
    settingBasis: async () => state.basis,
    copies: () => ({
      lay: async (given: Record<string, unknown>) => {
        laid.push(given)
        return state.laid as never
      },
      letLand: async () => 'let' as const,
    }),
    defaultAgent: () => 'general-purpose',
  })
  const asked = {
    tenant: TENANT,
    session: 's',
    operation: 'o',
    title: 'x',
    shows: SHOWS,
    what: 'reply',
  } as never
  return { created, warned, named, laid, asked, opens }
}

describe('opening it', () => {
  it('is refused where what is shown does not say where it is', async () => {
    const { asked, opens, created } = opening()
    const shows = { ...SHOWS, place: 'nowhere' }
    expect(await opens({ ...(asked as object), shows } as never)).toBe('refused')
    expect(created).toEqual([])
  })

  it('is done by the IM itself, with the scope it is born with; one that is there already is the same', async () => {
    const { created, asked, opens } = opening()
    expect(await opens(asked)).toBe('open')
    expect(created).toMatchObject([
      {
        principal: 'the IM',
        session: 's',
        operation: 'o',
        creation: { sealed: true, emptied: true, initialization: 'registered' },
      },
    ])
    const again = opening({ made: { failure: { kind: 'conflict' } } })
    expect(await again.opens(again.asked)).toBe('open')
  })

  it('shows nothing where nothing is shown', async () => {
    const { created, asked, opens } = opening()
    expect(await opens({ ...(asked as object), shows: null } as never)).toBe('open')
    expect(created).toMatchObject([{ creation: { workspace: null, sealed: true } }])
  })

  it.each([
    ['unknown', { agent: undefined }],
    ['unknown', { isUp: false }],
    ['unknown', { made: { failure: { kind: 'commit-unknown' } } }],
    ['refused', { made: { failure: { kind: 'invalid' } } }],
    ['refused', { made: { failure: { kind: 'denied' } } }],
  ])('is %s where %o', async (answer, more) => {
    const { asked, opens, warned } = opening(more)
    expect(await opens(asked)).toBe(answer)
    if (answer === 'refused') expect(warned).toHaveLength(1)
  })
})

/** A reading of the settings of the IM, as the settings give one. */
const basisOf = (value: unknown) => ({
  views: [
    {
      definition: imSettings,
      state: {
        sources: [
          {
            id: 'tenant',
            values: [{ itemId: 'work-agent', value: { kind: 'value', value }, locked: false }],
          },
        ],
      },
    },
  ],
})

describe('opening one that makes something for a colleague', () => {
  const job = (asked: object) => ({ ...asked, what: 'job' }) as never

  it('may write in the workspace of the note, and still asks before it does what a person has to let', async () => {
    const { created, asked, opens } = opening()
    expect(await opens(job(asked))).toBe('open')
    const [{ creation }] = created as [{ creation: Record<string, unknown> }]
    expect(creation).toMatchObject({
      definition: { name: 'work' },
      attendance: 'attended',
      modes: { value: { permission: 'auto_permission' } },
      emptied: true,
    })
    expect(creation).not.toHaveProperty('sealed')
  })

  const apart = (asked: object) => ({ ...asked, what: 'job', isApart: true }) as never
  it('works in a copy of that workspace which is its own, laid once for it, of which nothing lands by itself', async () => {
    const { created, laid, asked, opens } = opening()
    expect(await opens(apart(asked))).toBe('open')
    expect(laid).toEqual([
      expect.objectContaining({ session: 's', operation: 'o', workspace: 'w', instance: 'i' }),
    ])
    expect(laid[0]?.['held']).toContain('放行')
    expect(created).toMatchObject([{ creation: PLACE }])
  })

  it.each([
    ['no-room', { kind: 'barred', why: 'no-room', said: 'full' }],
    ['no-copies', { kind: 'barred', why: 'no-copies', said: 'others lie in it' }],
    ['unknown', { kind: 'unknown' }],
  ])('is not opened without one: %s', async (answer, kept) => {
    const { created, asked, opens, warned } = opening({ laid: kept })
    expect(await opens(apart(asked))).toBe(answer)
    expect(created).toEqual([])
    expect(warned).toHaveLength(answer === 'unknown' ? 0 : 1)
  })

  it.each([
    ['my-own', { 'my-own': AGENT, work: AGENT, 'general-purpose': AGENT }, 'my-own'],
    ['gone', { work: AGENT, 'general-purpose': AGENT }, 'work'],
    ['gone', { 'general-purpose': AGENT }, 'general-purpose'],
  ])('is done by %s, or whoever is there', async (name, agents, by) => {
    const { created, asked, opens } = opening({ agents, basis: basisOf(name) })
    expect(await opens(job(asked))).toBe('open')
    expect(created).toMatchObject([{ creation: { definition: { name: by } } }])
  })

  it('is tried again while nobody is there to do it', async () => {
    const { asked, opens, named } = opening({ agents: {} })
    expect(await opens(job(asked))).toBe('unknown')
    expect(named).toEqual(['work', 'general-purpose'])
  })
})
