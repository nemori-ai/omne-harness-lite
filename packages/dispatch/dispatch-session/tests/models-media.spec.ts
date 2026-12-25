import { describe, expect, it } from 'vitest'
import type { InputToSend } from '@omne-harness/dispatch'
import type { ContentRef, ModelSelection } from '@omne-harness/dispatch-contract'
import { forkPointText, type SessionFailure } from '@omne-harness/session-contract'
import { PARENT, PEER, TENANT, dispatchOf, world } from './world.ts'

const BASIS = { owner: 'model-profiles', record: 'gpt-x', revision: '3', digest: 'sha256:gpt-x' }
const CHOSEN: ModelSelection = { name: 'gpt-x', reasoningEffort: 'high', basis: BASIS }

type Created = { creation: { standing: Record<string, unknown> } }
const standingOf = (made: (name: string) => unknown[]) =>
  (made('create') as Created[]).map(call => call.creation.standing)

describe('the model a dispatched session starts on (C104-f)', () => {
  it.each(['spawn', 'delegate', 'handoff'] as const)(
    'a %s whose record carries a model creates the session with that selection as its first',
    async mode => {
      const { sessions, made } = world()
      const point = { epoch: 'key/epoch:0', upper: '3', position: '44' }
      const context = mode === 'spawn' ? forkPointText(point) : null
      const dispatch = dispatchOf({ mode, model: CHOSEN, context })
      expect(
        await sessions.create(TENANT, { session: PEER, dispatch, permission: 'never' }),
      ).toEqual({ kind: 'created' })
      expect(standingOf(made).map(standing => standing['initialModelSelection'])).toEqual([CHOSEN])
    },
  )

  it('a dispatch whose record carries none leaves the selection to the definition', async () => {
    const { sessions, made } = world()
    await sessions.create(TENANT, { session: PEER, dispatch: dispatchOf(), permission: 'never' })
    const [standing] = standingOf(made)
    expect(standing).toBeDefined()
    expect(Object.keys(standing ?? {})).not.toContain('initialModelSelection')
  })
})

describe('the title a dispatched session starts with', () => {
  it.each(['spawn', 'delegate', 'handoff'] as const)(
    'a %s carries the start of its work as the default title',
    async mode => {
      const { sessions, made } = world()
      const point = { epoch: 'key/epoch:0', upper: '3', position: '44' }
      const context = mode === 'spawn' ? forkPointText(point) : null
      const instruction = `  查清\n构建为什么慢 ${'字'.repeat(40)}`
      const dispatch = dispatchOf({ mode, instruction, context })
      await sessions.create(TENANT, { session: PEER, dispatch, permission: 'never' })
      expect(standingOf(made).map(standing => standing['title'])).toEqual([
        `查清 构建为什么慢 ${'字'.repeat(22)}`,
      ])
    },
  )
})

describe('the model a session stands at now', () => {
  it('reads it from the session, as the session itself', async () => {
    const { sessions, script, made } = world()
    script.selection = { kind: 'read', value: CHOSEN }
    expect(await sessions.modelOf(TENANT, PARENT)).toEqual({ kind: 'read', value: CHOSEN })
    expect(made('modelSelection')).toEqual([{ tenant: expect.anything(), session: PARENT }])
  })

  it('answers none when the session has chosen none, and unavailable when it cannot be read', async () => {
    const { sessions, script } = world()
    script.selection = { kind: 'read', value: null }
    expect(await sessions.modelOf(TENANT, PARENT)).toEqual({ kind: 'read', value: null })
    script.selection = new Error('down')
    expect(await sessions.modelOf(TENANT, PARENT)).toEqual({ kind: 'unavailable' })
  })
})

describe('a message that names media (C105-a)', () => {
  const ref = (key: string): ContentRef => ({
    storage: 'local',
    key,
    mediaType: key === 'k1' ? 'image/png' : 'application/pdf',
    bytes: '1024',
    digest: `sha256:${key}`,
  })
  const message: InputToSend = {
    to: PARENT,
    input: 'message/1',
    source: 'dispatch.message',
    text: 'see these',
    from: { session: PEER, agent: 'helper' },
    media: [ref('k1'), ref('k2')],
  }
  type Accepted = { value: { message: { blocks: Record<string, unknown>[] } } }

  it('puts a text block, then a block for each medium, with the very reference the sender gave', async () => {
    const { sessions, made } = world()
    expect(await sessions.send(TENANT, message)).toEqual({ kind: 'sent', to: PARENT })
    const [accepted] = made('accept') as Accepted[]
    const blocks = accepted?.value.message.blocks ?? []
    expect(blocks.map(block => block['kind'])).toEqual(['text', 'image', 'file'])
    expect(blocks.slice(1).map(block => block['ref'])).toEqual([ref('k1'), ref('k2')])
    expect(blocks.slice(1).map(block => block['transcript'])).toEqual([null, null])
    expect(new Set(blocks.map(block => block['id'])).size).toEqual(3)
  })

  it('a message without media is the one text block it was', async () => {
    const { sessions, made } = world()
    const { media: _media, ...plain } = message
    await sessions.send(TENANT, plain)
    const [accepted] = made('accept') as Accepted[]
    expect(accepted?.value.message.blocks.map(block => block['kind'])).toEqual(['text'])
  })

  it('is refused with what is wrong when Session refuses a medium it names', async () => {
    const { sessions, script } = world()
    const reason =
      'media.references: the content reference names no medium of this tenant that is ready'
    const refused: { failure: SessionFailure } = {
      failure: { kind: 'invalid', field: 'value.message.blocks[2]', reason },
    }
    script.accept = refused
    expect(await sessions.send(TENANT, message)).toEqual({
      kind: 'refused',
      reason: 'media-unreadable',
      detail: reason,
    })
  })
})
