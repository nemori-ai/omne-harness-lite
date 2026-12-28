import { describe, expect, it } from 'vitest'
import type { LoopData } from '@omne-harness/agent-contract'
import { fail, succeed } from '@omne-harness/operation-result'
import { loopToolBlock } from '../src/engine/tool-scope.ts'

const AWAY = { kind: 'unavailable', owner: 'tools', diagnostic: 'away' } as const

/** An agent whose definition references these tools, where `Tools` finds those; `found` null: it cannot be asked now. */
function blockOf(references: readonly string[], found: readonly string[] | null, tool: string) {
  const asked: unknown[] = []
  const definition = {
    references: references.map(name => ({ capability: { category: 'tool', name } })),
  }
  const any = { kind: 'any' } as const
  const deps = {
    adoptions: { resolve: async () => succeed({ definition }) },
    loops: {
      definitions: {
        async facts({ asks }: { asks: unknown }) {
          asked.push(asks)
          if (found === null) return fail(AWAY)
          return succeed({ found, definitions: any, modelKinds: any, workflows: any })
        },
      },
    },
  } as unknown as Parameters<typeof loopToolBlock>[0]
  const at = { principal: 'p', tenant: 't', definition: {}, graph: null as LoopData }
  const answer = loopToolBlock(deps, at as never, tool, null)
  return answer.then(block => ({ block, asked }))
}

describe('whether a loop reaches a tool its data names (AG-57)', () => {
  it('reaches one the definition references, asking nobody', async () => {
    expect(await blockOf(['Files'], null, 'Files')).toEqual({ block: { ok: null }, asked: [] })
  })

  it('reaches one Tools finds now, when the definition references Tools', async () => {
    const { block, asked } = await blockOf(['Tools'], ['Loops'], 'Loops')
    expect(block).toEqual({ ok: null })
    expect(asked).toEqual([{ tools: ['Loops'], definitions: [], modelKinds: [], workflows: [] }])
  })

  it.each([
    ['Tools does not find it', ['Tools'], []],
    ['the definition does not reference Tools', ['Files'], ['Loops']],
  ])('is blocked when %s', async (_why, references, found) => {
    const { block } = await blockOf(references, found, 'Loops')
    expect(block).toEqual({
      ok: { by: 'definition', reason: 'the definition references no tool named Loops' },
    })
  })

  it('is not judged while Tools cannot be asked', async () => {
    expect((await blockOf(['Tools'], null, 'Loops')).block).toEqual({ failure: AWAY })
  })
})
