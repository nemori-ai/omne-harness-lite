import type { StoredDefinition } from './worker/facts.ts'

const HELD_KEPT = 4_096
const ADOPTIONS_KEPT = 512
const NUL = '\u0000'

/**
 * What this process knows the store holds of a tenant's definitions, and what it read by adoption.
 * Both are bounded and hold only what a commit answer or a read answer said.
 */
export class DefinitionMemory {
  readonly #held = new Map<string, true>()
  readonly #adoptions = new Map<string, readonly StoredDefinition[]>()

  knownHeld(tenant: string, digests: readonly string[]): ReadonlySet<string> {
    const held = new Set<string>()
    for (const digest of digests) if (this.#held.has(tenant + NUL + digest)) held.add(digest)
    return held
  }

  noteHeld(tenant: string, digests: readonly string[]): void {
    for (const digest of digests) bounded(this.#held, tenant + NUL + digest, true, HELD_KEPT)
  }

  forget(tenant: string, digests: readonly string[]): void {
    for (const digest of digests) this.#held.delete(tenant + NUL + digest)
  }

  byAdoption(tenant: string, adoption: string): readonly StoredDefinition[] | undefined {
    return this.#adoptions.get(tenant + NUL + adoption)
  }

  noteByAdoption(tenant: string, adoption: string, definitions: readonly StoredDefinition[]): void {
    if (definitions.length === 0) return
    bounded(this.#adoptions, tenant + NUL + adoption, definitions, ADOPTIONS_KEPT)
  }

  forgetAdoption(tenant: string, adoption: string): void {
    this.#adoptions.delete(tenant + NUL + adoption)
  }
}

function bounded<K, V>(kept: Map<K, V>, key: K, value: V, cap: number): void {
  kept.delete(key)
  kept.set(key, value)
  if (kept.size <= cap) return
  const oldest = kept.keys().next().value
  if (oldest !== undefined) kept.delete(oldest)
}
