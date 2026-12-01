import { describe, expect, it } from 'vitest'
import { assembleSystemPrompt } from '@omne-harness/request-context-contract'
import { definitionPrompt } from '@omne-harness/agent-context'

const adoption = { owner: 'test', name: 'coding', revision: '1', digest: 'sha256:coding' }
const scope = { ref: 'scope-1' } as never

function textOf(set: ReturnType<typeof definitionPrompt>): string {
  if (set === null) return ''
  const assembled = assembleSystemPrompt(set, {
    scope,
    definition: null,
    workspace: null,
    keys: {},
  })
  if (assembled.kind !== 'rendered') throw new Error(assembled.kind)
  return assembled.blocks.map(block => ('text' in block ? String(block.text) : '')).join('')
}

describe('the part of the system prompt a definition brings', () => {
  it('is its sections in order, then the segments the session keeps, as written', () => {
    const set = definitionPrompt(
      adoption,
      scope,
      [
        { id: 'role', text: 'You write code.' },
        { id: 'tools', text: 'Use the tools.' },
      ],
      [{ key: 'skills', text: 'Skills you keep:\n- review' }],
    )
    expect(textOf(set)).toBe('You write code.\nUse the tools.\nSkills you keep:\n- review')
  })

  it('is only the segments when the definition has no sections, and nothing when there is neither', () => {
    expect(textOf(definitionPrompt(adoption, scope, null, [{ key: 'skills', text: 'k' }]))).toBe(
      'k',
    )
    expect(definitionPrompt(adoption, scope, null, [])).toBeNull()
  })
})
