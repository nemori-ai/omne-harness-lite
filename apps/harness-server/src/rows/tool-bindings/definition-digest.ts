import { canonicalDigest } from '@omne-harness/tool'
import type { ToolDefinition } from '@omne-harness/tool-contract'

const frozenDigests = new WeakMap<ToolDefinition, string>()

function frozenThrough(value: unknown): boolean {
  if (typeof value !== 'object' || value === null) return true
  if (!Object.isFrozen(value)) return false
  return Object.values(Object.getOwnPropertyDescriptors(value)).every(
    member => 'value' in member && frozenThrough(member.value),
  )
}

/** The digest of a definition. One frozen through and through keeps it: every judgment of a call asks for it. */
export function definitionDigest(definition: ToolDefinition): string {
  const kept = frozenDigests.get(definition)
  if (kept !== undefined) return kept
  const digest = canonicalDigest(definition)
  if (frozenThrough(definition)) frozenDigests.set(definition, digest)
  return digest
}
