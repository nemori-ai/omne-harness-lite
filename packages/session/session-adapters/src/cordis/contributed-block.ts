import { createHash } from 'node:crypto'
import type { TenantId } from '@omne-harness/legal-identity'
import {
  decodeContextBlockKey,
  type ContextBlockKey,
  type NeedBinding,
  type RegistrationChange,
  type ScopeRef,
  type SuppliedBlockDescriptor,
} from '@omne-harness/runtime-context-contract'
import type { Adoption, DeclarationChange } from '@omne-harness/session-contract'
import {
  SESSION_BLOCK_BYTES,
  type BornSessionBlock,
} from '@omne-harness/session-cordis-contract/cordis'
import { z } from 'zod'
import { materialValue, open, type SessionContextDefinitions } from './context-input.ts'

export const OWNER = '@omne-harness/session-adapters'
const NEED = 'session.contributed-block-for-model'

export const contributedBlockSchema = z.union([
  z.strictObject({ value: z.json() }).readonly(),
  z.strictObject({ unavailable: z.string().min(1) }).readonly(),
])
export type ContributedBlockValue = z.infer<typeof contributedBlockSchema>

export const CONTRIBUTED_UNAVAILABLE = Object.freeze({
  unreadable: 'it cannot be read now; that does not mean there is none',
  conflict: 'two different contents are put under this key; neither counts until one is withdrawn',
  oversize: `its value is over ${SESSION_BLOCK_BYTES} bytes`,
})

export const digestOf = (value: unknown) =>
  `sha256:${createHash('sha256').update(JSON.stringify(value)).digest('hex')}`

/** The one definition every contributed block is registered under: the log holds its key alone, so the digest is of the name and revision. */
export const SESSION_CONTRIBUTED_BLOCK: Adoption = Object.freeze({
  owner: OWNER,
  name: 'session.contributed-block',
  revision: '1',
  digest: digestOf([OWNER, 'session.contributed-block', '1']),
})

export const contributedBlockDescriptor = (
  key: ContextBlockKey,
): SuppliedBlockDescriptor<ContextBlockKey, ContributedBlockValue> => ({
  key,
  kind: 'supplied',
  schema: contributedBlockSchema,
  consumers: ['model'],
  required: false,
  disclosure: 'plain',
  carriesPrevious: false,
  volatility: 'stable',
  recovery: 'reread',
})

export const contributedBlockProducer = (key: ContextBlockKey) => ({
  producer: `${OWNER}/${SESSION_CONTRIBUTED_BLOCK.name}/${key}`,
})

export const contributedBlock = (key: ContextBlockKey): BornSessionBlock => ({
  key,
  producer: contributedBlockProducer(key),
  declaration: contributedBlockDescriptor(key),
})

const bindingOf = (key: ContextBlockKey): NeedBinding => ({
  key,
  need: {
    name: NEED,
    shape: contributedBlockSchema,
    consumer: 'model',
    purpose: 'The model is kept told what another domain or a plugin holds for this session',
    necessity: 'optional',
  },
})

const isContributed = (definition: Adoption) =>
  definition.owner === SESSION_CONTRIBUTED_BLOCK.owner &&
  definition.name === SESSION_CONTRIBUTED_BLOCK.name &&
  definition.revision === SESSION_CONTRIBUTED_BLOCK.revision &&
  definition.digest === SESSION_CONTRIBUTED_BLOCK.digest

/** Reads the definition of contributed blocks from the key alone, so a scope is restored without its contributors. */
export const contributedBlockDefinitions: SessionContextDefinitions = {
  binding: ({ definition, need, key }) =>
    isContributed(definition) && need === NEED ? bindingOf(key) : undefined,
  declaration: () => undefined,
}

/** What an answer of a contributor tells the model; null when there is nothing to tell. */
export function contributedValue(answer: unknown): ContributedBlockValue | null {
  if (answer === null) return null
  if (answer === undefined) return { unavailable: CONTRIBUTED_UNAVAILABLE.unreadable }
  const checked = contributedBlockSchema.safeParse({ value: answer })
  if (!checked.success) return { unavailable: CONTRIBUTED_UNAVAILABLE.unreadable }
  return Buffer.byteLength(JSON.stringify(answer), 'utf8') > SESSION_BLOCK_BYTES
    ? { unavailable: CONTRIBUTED_UNAVAILABLE.oversize }
    : checked.data
}

export type ContributedSeats = Readonly<{ held: ReadonlySet<ContextBlockKey>; revision: number }>

export function contributedSeats(
  records: readonly Readonly<{ scope: string; declaration: DeclarationChange }>[],
  scope: ScopeRef,
): ContributedSeats {
  const held = new Set<ContextBlockKey>()
  let revision = 0
  for (const { scope: recorded, declaration } of records) {
    if (recorded !== scope.ref || declaration.kind !== 'context-registration') continue
    revision += 1
    const need = open(materialValue(declaration.need, 'need'), 'need')
    const key = decodeContextBlockKey(need['key'])
    if ('failure' in key || !isContributed(need['definition'] as Adoption)) continue
    if (need['kind'] === 'add') held.add(key.ok)
    else if (need['kind'] === 'remove') held.delete(key.ok)
  }
  return { held, revision }
}

type SeatInput = Readonly<{
  tenant: TenantId
  scope: ScopeRef
  seats: ContributedSeats
  gone: readonly ContextBlockKey[]
  added: readonly ContextBlockKey[]
}>

/** The registration changes of a scope in the order they are committed, each on the revision the one before it makes. */
export function contributedChanges(input: SeatInput): readonly RegistrationChange[] {
  const { tenant, scope, seats } = input
  const changes = [
    ...input.gone.map(key => ({ kind: 'remove' as const, key })),
    ...input.added.map(key => ({
      kind: 'add' as const,
      key,
      bindings: [bindingOf(key)],
      parameters: undefined,
      required: false,
    })),
  ]
  return changes.map((change, index) => ({
    ...change,
    tenant,
    scope,
    basedOn: seats.revision + index,
    creating: false,
  }))
}
