import { describe, expect, it } from 'vitest'
import type { ModelSelection } from '@omne-harness/dispatch-contract'
import { FAKE_MODEL_BASIS } from '@omne-harness/dispatch/testing'
import { PARENT, TENANT, valueOf, world, type World } from './world.ts'

const BASIS = { owner: 'model-profiles', record: 'gpt-x', revision: '3', digest: 'sha256:gpt-x' }
const CHOSEN: ModelSelection = { name: 'gpt-x', reasoningEffort: 'high', basis: BASIS }
const SPAWN = { mode: 'spawn', instruction: 'look into it', call: 'call-1' } as const
const DELEGATE = { ...SPAWN, mode: 'delegate', agent: 'coding' } as const

/** A parent that runs the definition `helper` and stands at the model it chose. */
function parentOn(selection: ModelSelection | null = CHOSEN): World {
  const w = world()
  w.sessions.seat(TENANT, { session: PARENT, agent: 'helper' })
  w.sessions.choose(TENANT, PARENT, selection)
  return w
}
const created = (w: World) => w.sessions.created.map(({ creation }) => creation.dispatch.model)

describe('a spawn starts from the dispatching session: its definition and its model (C104)', () => {
  it('names neither definition, model nor effort: the record carries the definition and the model of the dispatcher now, judged by nobody', async () => {
    const w = parentOn()
    const dispatch = valueOf(await w.registry.dispatch(w.ctx(), SPAWN))
    expect(dispatch.agent).toEqual('helper')
    expect(w.sessions.created.map(({ creation }) => creation.dispatch.agent)).toEqual(['helper'])
    expect(dispatch.model).toEqual(CHOSEN)
    expect(created(w)).toEqual([CHOSEN])
    expect(w.models.asked).toEqual([])
  })

  it('names a model only: the record carries that model without an effort, with the judgment the port gave', async () => {
    const w = parentOn()
    const dispatch = valueOf(await w.registry.dispatch(w.ctx(), { ...SPAWN, model: 'gpt-y' }))
    expect(dispatch.model).toEqual({ name: 'gpt-y', basis: FAKE_MODEL_BASIS })
    expect(w.models.asked).toEqual([
      { ctx: w.ctx(), asked: { route: 'gpt-y', effort: null, agent: 'helper', forked: true } },
    ])
  })

  it('names an effort only: the record carries the model of the dispatcher with that effort, and the effort was judged on it', async () => {
    const w = parentOn()
    const dispatch = valueOf(await w.registry.dispatch(w.ctx(), { ...SPAWN, effort: 'xhigh' }))
    expect(dispatch.model).toEqual({
      name: 'gpt-x',
      reasoningEffort: 'xhigh',
      basis: FAKE_MODEL_BASIS,
    })
    expect(w.models.asked).toEqual([
      { ctx: w.ctx(), asked: { route: 'gpt-x', effort: 'xhigh', agent: 'helper', forked: true } },
    ])
  })

  it('from a dispatcher that has chosen no model: the record carries none, and the session takes the default of its definition', async () => {
    const w = parentOn(null)
    const dispatch = valueOf(await w.registry.dispatch(w.ctx(), SPAWN))
    expect(dispatch.model).toEqual(null)
    expect(created(w)).toEqual([null])
  })

  it('registers nothing while the model of the dispatcher cannot be read', async () => {
    const w = parentOn()
    w.sessions.readable(false, 'models')
    expect(await w.registry.dispatch(w.ctx(), SPAWN)).toEqual({ kind: 'basis-unavailable' })
    expect(await w.store.list(TENANT, { by: { dispatcher: PARENT } })).toEqual({
      kind: 'read',
      value: [],
    })
  })

  it('keeps the model it was accepted with: a change of the dispatcher after it does not reach the session (C104-h)', async () => {
    const w = parentOn()
    w.sessions.createNext('unknown')
    const accepted = valueOf(await w.registry.dispatch(w.ctx(), SPAWN))
    expect(accepted.state).toEqual('accepted')
    w.sessions.choose(TENANT, PARENT, { name: 'gpt-later', basis: BASIS })
    await w.rebuilt().dispatch(w.ctx(), SPAWN)
    expect(created(w)).toEqual([CHOSEN])
  })
})

describe('a delegate or a handoff names its model, or takes the default of its definition (C104)', () => {
  it('names a model and an effort: the record carries both', async () => {
    const w = parentOn()
    const asked = { ...DELEGATE, model: 'gpt-y', effort: 'low' } as const
    const dispatch = valueOf(await w.registry.dispatch(w.ctx(), asked))
    expect(dispatch.model).toEqual({
      name: 'gpt-y',
      reasoningEffort: 'low',
      basis: FAKE_MODEL_BASIS,
    })
    expect(created(w)).toEqual([dispatch.model])
    expect(w.models.asked).toEqual([
      { ctx: w.ctx(), asked: { route: 'gpt-y', effort: 'low', agent: 'coding', forked: false } },
    ])
  })

  it('names neither: the record carries no model, and nothing is asked', async () => {
    const w = parentOn()
    const dispatch = valueOf(await w.registry.dispatch(w.ctx(), DELEGATE))
    expect(dispatch.model).toEqual(null)
    expect(w.models.asked).toEqual([])
  })

  it('names an effort only: it goes on the default model of the target definition', async () => {
    const w = parentOn()
    const dispatch = valueOf(await w.registry.dispatch(w.ctx(), { ...DELEGATE, effort: 'medium' }))
    expect(dispatch.model).toEqual({
      name: 'default-model',
      reasoningEffort: 'medium',
      basis: FAKE_MODEL_BASIS,
    })
    expect(w.models.asked).toEqual([
      { ctx: w.ctx(), asked: { route: null, effort: 'medium', agent: 'coding', forked: false } },
    ])
  })

  it('must name its definition: only a spawn may leave it out', async () => {
    const w = parentOn()
    const { agent: _agent, ...nameless } = DELEGATE
    expect(await w.registry.dispatch(w.ctx(), nameless)).toEqual({
      kind: 'refused',
      reason: 'invalid-request',
    })
  })
})

describe('a model that does not fit is refused when it is asked for (C104-e)', () => {
  const nothingRegistered = async (w: World) => {
    expect(await w.store.list(TENANT, { by: { dispatcher: PARENT } })).toEqual({
      kind: 'read',
      value: [],
    })
    expect(w.sessions.created).toEqual([])
  }

  it.each([
    [
      'a model that is not selectable',
      { model: 'gpt-gone' },
      'model gpt-gone is not selectable: withdrawn',
    ],
    [
      'an effort the model does not support',
      { effort: 'xhigh' },
      'model gpt-x does not support the reasoning effort xhigh',
    ],
  ] as const)(
    '%s: refused with what is wrong, and nothing is registered',
    async (_name, change, detail) => {
      const w = parentOn()
      w.models.answer({ kind: 'unfit', detail })
      expect(await w.registry.dispatch(w.ctx(), { ...SPAWN, ...change })).toEqual({
        kind: 'refused',
        reason: 'model-unfit',
        detail,
      })
      await nothingRegistered(w)
    },
  )

  it('cannot be judged now: the basis is unavailable, and nothing is registered', async () => {
    const w = parentOn()
    w.models.answer('unreadable')
    expect(await w.registry.dispatch(w.ctx(), { ...DELEGATE, model: 'gpt-y' })).toEqual({
      kind: 'basis-unavailable',
    })
    await nothingRegistered(w)
  })

  it('asked again under the same call it is recalled without another judgment; another model under that call is a conflict', async () => {
    const w = parentOn()
    const asked = { ...DELEGATE, model: 'gpt-y' } as const
    const first = valueOf(await w.registry.dispatch(w.ctx(), asked))
    w.models.answer({ kind: 'unfit', detail: 'no longer' })
    expect(await w.registry.dispatch(w.ctx(), asked)).toEqual({
      kind: 'done',
      value: first,
      recalled: true,
    })
    expect(await w.registry.dispatch(w.ctx(), { ...asked, model: 'gpt-z' })).toEqual({
      kind: 'refused',
      reason: 'conflict',
    })
    expect(w.models.asked).toHaveLength(1)
  })
})
