import { describe, expect, it } from 'vitest'
import type { UsageSource } from '@omne-harness/usage-contract'
import { createUsageSources } from '@omne-harness/usage'

const named = (name: string): UsageSource<unknown> => ({
  name,
  limits: { page: 1, works: 1 },
  list: () => Promise.resolve({ ok: { entries: [], undated: 0, next: null } }),
})

describe('the registry of usage sources held in memory', () => {
  it('keeps both sources of one name and the sources cannot be read, whatever came first; withdrawing one, the other counts', () => {
    const registry = createUsageSources<unknown>()
    const tool = named('tool')
    registry.register(tool)
    const first = named('model')
    const withdrawFirst = registry.register(first)
    const second = named('model')
    registry.register(second)
    expect(registry.current()).toEqual({
      kind: 'unreadable',
      what: 'model',
      why: 'two sources share this name',
    })
    withdrawFirst()
    expect(registry.current()).toEqual({ kind: 'read', sources: [tool, second] })
  })

  it('one source put twice is one source', () => {
    const registry = createUsageSources<unknown>()
    const model = named('model')
    registry.register(model)
    const again = registry.register(model)
    expect(registry.current()).toEqual({ kind: 'read', sources: [model] })
    again()
    expect(registry.current()).toEqual({ kind: 'read', sources: [model] })
  })

  it('withdraws only its own registration, once, and frees the name', () => {
    const registry = createUsageSources<unknown>()
    const model = registry.register(named('model'))
    const tool = named('tool')
    registry.register(tool)
    model()
    model()
    expect(registry.current()).toEqual({ kind: 'read', sources: [tool] })
    const again = named('model')
    registry.register(again)
    expect(registry.current()).toEqual({ kind: 'read', sources: [tool, again] })
  })
})
