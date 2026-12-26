import { describe, expect, it } from 'vitest'
import { checkRunLength } from '../../src/assembly/run-length.ts'
import { ConfigError } from '../../src/config-schema.ts'
import { contextCompactionRow } from '../../src/rows/context-compaction/default.ts'
import type { PluginRow } from '../../src/types.ts'

const row = (id: string, config: unknown) => ({ id, plugin: `${id}Row`, config }) as PluginRow
const rows = (steps: unknown, maxLoopCalls?: number) => [
  row('context-compaction', steps === undefined ? {} : { handoff: { steps } }),
  row('agent-host', maxLoopCalls === undefined ? {} : { maxLoopCalls }),
]

describe('the guard of a run against the steps of a handoff', () => {
  it.each([[8000], [7999], [1]])('refuses a guard of %i calls under 2000 steps', calls => {
    expect(() => checkRunLength(rows(2000, calls))).toThrow(ConfigError)
    expect(() => checkRunLength(rows(2000, calls))).toThrow('context-compaction.handoff.steps')
  })

  it('takes a guard past the steps, and says nothing where a side leaves its own default', () => {
    for (const given of [rows(2000, 8001), rows(undefined, 1), rows(2000), []])
      expect(() => checkRunLength(given)).not.toThrow()
  })
})

describe('the configuration of the compaction row', () => {
  const schema = (contextCompactionRow as unknown as { Config: { safeParse(v: unknown): unknown } })
    .Config
  const accepts = (value: unknown) => (schema.safeParse(value) as { success: boolean }).success

  it('takes no handoff, or both of its lines', () => {
    expect(accepts({})).toBe(true)
    expect(accepts({ handoff: { distortionThreshold: 0.1, steps: 1 } })).toBe(true)
  })

  it.each([
    [{ handoff: { distortionThreshold: 0.1 } }],
    [{ handoff: { distortionThreshold: 0, steps: 10 } }],
    [{ handoff: { distortionThreshold: 1, steps: 10 } }],
    [{ handoff: { distortionThreshold: 0.1, steps: 0 } }],
    [{ handoff: { distortionThreshold: 0.1, steps: 2.5 } }],
    [{ handoff: { distortionThreshold: 0.1, steps: 10, more: 1 } }],
  ])('refuses %j', value => {
    expect(accepts(value)).toBe(false)
  })
})
