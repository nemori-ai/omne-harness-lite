import { describe, expect, it } from 'vitest'
import { createOpens, replyCreation } from '../src/opens.ts'

const AGENT = {
  mapped: { candidate: { name: 'im-reply' }, execution: {}, entryContract: {} },
  modes: {
    permission: 'bypass-permissions',
    environment: { name: 'local' },
    collaboration: 'auto-drive',
  },
} as never
const PLACE = { workspace: 'wsp', workspaceAttachment: { instance: 'i', basis: 'b' } } as never
const SHOWS = { workspace: 'wsp_1', instance: 'i' }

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
  const state = {
    agent: AGENT as unknown,
    place: { kind: 'read', value: PLACE } as unknown,
    made: { ok: null } as Made,
    isUp: true,
    acting: 'for the tenant' as unknown,
    ...more,
  }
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
    agentNow: async () => state.agent as never,
    initialization: () => 'registered' as never,
    actingFor: () => state.acting,
    placeShown: async (_ctx, { principal }) =>
      principal === 'for the tenant' ? (state.place as never) : { kind: 'refused' },
  })
  const asked = { tenant: 't', session: 's', operation: 'o', title: 'x', shows: SHOWS } as never
  return { created, warned, asked, opens }
}

describe('opening it', () => {
  it('is done by the IM itself, with the scope it is born with; one that is there already is the same', async () => {
    const { created, asked, opens } = opening()
    expect(await opens(asked)).toBe('open')
    expect(created).toMatchObject([
      {
        principal: 'the IM',
        session: 's',
        operation: 'o',
        creation: { sealed: true, initialization: 'registered' },
      },
    ])
    const again = opening({ made: { failure: { kind: 'conflict' } } })
    expect(await again.opens(again.asked)).toBe('open')
  })

  it('shows nothing where nothing is shown, and asks nobody about it', async () => {
    const { created, asked, opens } = opening({ place: { kind: 'unavailable' } })
    expect(await opens({ ...(asked as object), shows: null } as never)).toBe('open')
    expect(created).toMatchObject([{ creation: { workspace: null, sealed: true } }])
  })

  it.each([
    ['refused', { place: { kind: 'refused' } }],
    ['unknown', { place: { kind: 'unavailable' } }],
    ['unknown', { agent: undefined }],
    ['unknown', { isUp: false }],
    ['unknown', { acting: undefined }],
    ['unknown', { made: { failure: { kind: 'commit-unknown' } } }],
    ['refused', { made: { failure: { kind: 'invalid' } } }],
    ['refused', { made: { failure: { kind: 'denied' } } }],
  ])('is %s where %o', async (answer, more) => {
    const { asked, opens, warned } = opening(more)
    expect(await opens(asked)).toBe(answer)
    if (answer === 'refused') expect(warned).toHaveLength(1)
  })
})
