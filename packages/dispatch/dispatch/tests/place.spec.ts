import { describe, expect, it } from 'vitest'
import type { DispatchRequest } from '@omne-harness/dispatch-contract'
import { PARENT, TENANT, valueOf, world, type World } from './world.ts'

const WORK = { instruction: 'look into it', call: 'call-1', agent: 'coding' } as const
const DELEGATE = { mode: 'delegate', ...WORK } as const
const WORKFLOW = {
  mode: 'workflow',
  instruction: 'look into it',
  call: 'call-1',
  graph: { start: 'end' },
} as const
const REQUESTS: readonly DispatchRequest[] = [
  DELEGATE,
  { ...DELEGATE, mode: 'spawn' },
  { ...DELEGATE, mode: 'handoff' },
  WORKFLOW,
]
const placesCreated = (w: World) =>
  w.sessions.created.map(({ creation }) => creation.dispatch.place)

describe('where the session of a dispatch works', () => {
  it.each(REQUESTS)(
    'is where the dispatching session worked when the $mode was accepted: its later selection changes nothing',
    async request => {
      const w = world()
      w.sessions.work(TENANT, PARENT, { kind: 'usable', place: 'the shop' })
      w.sessions.createNext('unknown')
      const accepted = valueOf(await w.registry.dispatch(w.ctx(), request))
      expect([accepted.state, accepted.place]).toEqual(['accepted', 'the shop'])
      w.sessions.work(TENANT, PARENT, { kind: 'usable', place: 'the docs' })
      await w.registry.reconcile(TENANT)
      expect(placesCreated(w)).toEqual(['the shop'])
      const again = valueOf(await w.registry.dispatch(w.ctx(), request))
      expect(again.place).toBe('the shop')
    },
  )

  it.each(REQUESTS)(
    'a $mode is refused with the reason, and leaves no dispatch, once no session can be made there; asked while that is not known it answers unavailable',
    async request => {
      const w = world()
      const detail = 'the DRB drb_1: it was released'
      w.sessions.work(TENANT, PARENT, { kind: 'unusable', detail })
      expect(await w.registry.dispatch(w.ctx(), request)).toEqual({
        kind: 'refused',
        reason: 'place-unusable',
        detail,
      })
      w.sessions.readable(false, 'places')
      expect(await w.registry.dispatch(w.ctx(), request)).toEqual({ kind: 'basis-unavailable' })
      expect(w.sessions.created).toEqual([])
      const made = await w.store.list(TENANT, { by: { dispatcher: PARENT } })
      expect(made).toEqual({ kind: 'read', value: [] })
    },
  )
})
