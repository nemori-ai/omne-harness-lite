import { describe, expect, it } from 'vitest'
import {
  residentToolFacts,
  standInDefinition,
  type ToolDefinition,
} from '@omne-harness/tool-contract'
import { shapeOf } from '@omne-harness/tool-contract/provider'
import { adoption, commandsDefinition, functionDefinition, json } from './tool-values.ts'

function keptOf(definition: ToolDefinition) {
  const { name } = definition
  const key = { layer: { kind: 'official' as const }, asset: { name, adoption: adoption(name) } }
  const facts = residentToolFacts(key, shapeOf(definition))
  if ('failure' in facts) throw new Error(facts.failure.field)
  return facts.ok.shape
}

describe('a tool whose own definition is not to be had any more', () => {
  it.each([
    ['commands', commandsDefinition()],
    ['a function', functionDefinition()],
  ])('stands in the shape a session took it in: %s', (_kind, taken) => {
    const standing = standInDefinition(adoption(taken.name), keptOf(taken))
    expect(standing).toBeDefined()
    expect(shapeOf(standing!)).toEqual(shapeOf(taken))
    expect(standing).toMatchObject({ adoption: adoption(taken.name), backgroundAllowed: false })
    expect(standing?.description).toContain('runs nothing')
  })

  it('is none when what was kept is no shape', () => {
    expect(standInDefinition(adoption('x'), json('{"kind":"commands"}'))).toBeUndefined()
    const kept = keptOf(functionDefinition())
    const text = JSON.stringify(kept)
    const broken = JSON.parse(
      text.replaceAll(
        /"key":"schema","value":\{"kind":"string","value":"(?:[^"\\]|\\.)*"\}/gu,
        '"key":"schema","value":{"kind":"string","value":"{"}',
      ),
    )
    expect(text).not.toBe(JSON.stringify(broken))
    expect(standInDefinition(adoption('x'), broken)).toBeUndefined()
  })
})
