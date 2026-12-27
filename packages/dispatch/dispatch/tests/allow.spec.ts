import { describe, expect, it } from 'vitest'
import { FAKE_GATE } from '@omne-harness/dispatch/testing'
import { PARENT, TENANT, valueOf, world } from './world.ts'

const OPEN = { tool: 'Computer', command: 'open', params: { app: 'Notes' } }
const RUN = { tool: 'Shell', command: 'execute', params: { script: 'ls' } }
const NOTES = { ...FAKE_GATE, target: 'com.apple.Notes' }
const ASK = {
  mode: 'delegate',
  agent: 'helper',
  instruction: 'look into it',
  call: 'call-1',
} as const

describe('what a dispatch lets its session do on the permission of the dispatcher', () => {
  it('registers the gate each call comes to, once, and hands it to the session', async () => {
    const w = world()
    w.permissions.answer('open', { gate: NOTES, stands: 'allowed' })
    const dispatch = valueOf(
      await w.registry.dispatch(w.ctx(), { ...ASK, allow: [OPEN, { ...OPEN }, RUN] }),
    )
    expect(dispatch.allow).toEqual([NOTES, FAKE_GATE])
    expect(w.sessions.created.map(({ creation }) => creation.dispatch.allow)).toEqual([
      [NOTES, FAKE_GATE],
    ])
  })

  it('registers nothing for a call that needs no permission, nor where none is named', async () => {
    const w = world()
    w.permissions.answer('open', { gate: null, stands: 'allowed' })
    expect(valueOf(await w.registry.dispatch(w.ctx(), { ...ASK, allow: [OPEN] })).allow).toEqual([])
    const other = { ...ASK, call: 'call-2' }
    expect(valueOf(await w.registry.dispatch(w.ctx(), other)).allow).toEqual([])
    expect(w.permissions.asked).toEqual([OPEN])
  })

  it('is refused, and says which, where the dispatcher may not do one itself unasked', async () => {
    const w = world()
    w.permissions.answer('open', { gate: NOTES, stands: 'asks' })
    w.permissions.answer('execute', { gate: null, stands: 'denied' })
    const refused = await w.registry.dispatch(w.ctx(), { ...ASK, allow: [OPEN, RUN] })
    expect(refused).toEqual({
      kind: 'refused',
      reason: 'allow-unfit',
      detail:
        'Computer open {"app":"Notes"}: a person is asked each time you do it yourself; Shell execute {"script":"ls"}: you may not do it yourself',
    })
    expect(w.sessions.created).toEqual([])
  })

  it('is not spoken of where the dispatch is refused for something before it', async () => {
    const w = world()
    w.permissions.answer('open', { gate: NOTES, stands: 'asks' })
    const asked = { ...ASK, agent: 'nobody', allow: [OPEN] }
    expect(await w.registry.dispatch(w.ctx(), asked)).toEqual({
      kind: 'refused',
      reason: 'unknown-agent',
    })
  })

  it('says of a long call what tells it from the others, and not all of it', async () => {
    const w = world()
    w.permissions.answer('execute', { gate: null, stands: 'denied' })
    const long = { ...RUN, params: { script: 'x'.repeat(5000) } }
    const refused = await w.registry.dispatch(w.ctx(), { ...ASK, allow: [long] })
    expect((refused as { detail: string }).detail).toMatch(
      /^Shell execute \{"script":"x{189}: you may not do it yourself$/u,
    )
  })

  it('registers nothing while it cannot be told whether the dispatcher may', async () => {
    const w = world()
    w.permissions.answer('open', 'unreadable')
    expect(await w.registry.dispatch(w.ctx(), { ...ASK, allow: [OPEN] })).toEqual({
      kind: 'basis-unavailable',
    })
    expect(await w.store.list(TENANT, { by: { dispatcher: PARENT } })).toMatchObject({ value: [] })
  })

  it('is as it was accepted when asked again, whatever the dispatcher may do by then', async () => {
    const w = world()
    w.permissions.answer('open', { gate: NOTES, stands: 'allowed' })
    const asked = { ...ASK, allow: [OPEN] }
    await w.registry.dispatch(w.ctx(), asked)
    w.permissions.answer('open', { gate: NOTES, stands: 'denied' })
    const again = await w.registry.dispatch(w.ctx(), asked)
    expect(again).toMatchObject({ kind: 'done', recalled: true, value: { allow: [NOTES] } })
    expect(w.permissions.asked).toHaveLength(1)
  })

  it('is nothing a handoff or a workflow takes', async () => {
    const w = world()
    const invalid = { kind: 'refused', reason: 'invalid-request' }
    const handoff = { ...ASK, mode: 'handoff', agent: 'coding', allow: [OPEN] } as const
    expect(await w.registry.dispatch(w.ctx(), handoff)).toEqual(invalid)
    const workflow = { mode: 'workflow', instruction: 'x', call: 'c', graph: {}, allow: [OPEN] }
    expect(await w.registry.dispatch(w.ctx(), workflow as never)).toEqual(invalid)
  })
})
