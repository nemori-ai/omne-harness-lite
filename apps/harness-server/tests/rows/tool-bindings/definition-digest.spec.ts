import { canonicalDigest } from '@omne-harness/tool'
import type { ToolDefinition } from '@omne-harness/tool-contract'
import { expect, it, vi } from 'vitest'
import { definitionDigest } from '../../../src/rows/tool-bindings/definition-digest.ts'

type Loose = { name: string; usage: { text: string; notes: string[] } }
const loose = (): Loose => ({ name: 'probe', usage: { text: 'reads', notes: ['a', 'b'] } })
const asDefinition = (value: object) => value as unknown as ToolDefinition

function frozen<T>(value: T): T {
  if (typeof value === 'object' && value !== null) {
    for (const member of Object.values(value)) frozen(member)
    Object.freeze(value)
  }
  return value
}

it('answers the canonical digest, whether the definition is frozen or not', () => {
  const expected = canonicalDigest(loose())
  expect(definitionDigest(asDefinition(loose()))).toBe(expected)
  const kept = asDefinition(frozen(loose()))
  expect(definitionDigest(kept)).toBe(expected)
  expect(definitionDigest(kept)).toBe(expected)
})

it('writes the text of a definition frozen through and through once', () => {
  const kept = asDefinition(frozen(loose()))
  const first = definitionDigest(kept)
  const written = vi.spyOn(JSON, 'stringify')
  try {
    expect(definitionDigest(kept)).toBe(first)
    expect(written).not.toHaveBeenCalled()
    definitionDigest(asDefinition(loose()))
    expect(written).toHaveBeenCalled()
  } finally {
    written.mockRestore()
  }
})

it('digests anew a definition that can still change, each time it is asked', () => {
  const open = loose()
  const before = definitionDigest(asDefinition(open))
  open.usage.text = 'writes'
  expect(definitionDigest(asDefinition(open))).not.toBe(before)
  expect(definitionDigest(asDefinition(open))).toBe(canonicalDigest(open))
})

it('does not keep the digest of a frozen definition that holds a part that can still change', () => {
  const part = { text: 'reads', notes: ['a'] }
  const shell = Object.freeze({ name: 'probe', usage: part })
  const before = definitionDigest(asDefinition(shell))
  part.notes.push('b')
  expect(definitionDigest(asDefinition(shell))).not.toBe(before)
  expect(definitionDigest(asDefinition(shell))).toBe(canonicalDigest(shell))
})

it('does not keep the digest of a frozen definition one of whose members is computed when read', () => {
  let text = 'reads'
  const computed = Object.freeze(
    Object.defineProperty({ name: 'probe' }, 'usage', { enumerable: true, get: () => text }),
  )
  const before = definitionDigest(asDefinition(computed))
  text = 'writes'
  expect(definitionDigest(asDefinition(computed))).not.toBe(before)
})
