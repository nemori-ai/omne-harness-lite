import { createHash } from 'node:crypto'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import type { Adoption, DurableEvidence } from '@omne-harness/request-context-contract'

const frozenTexts = new WeakMap<object, string>()

const heldAsData = (value: object): boolean =>
  Object.values(Object.getOwnPropertyDescriptors(value)).every(member => 'value' in member)

const kept = (member: unknown): boolean =>
  typeof member !== 'object' || member === null || frozenTexts.has(member)

function written(value: object, textOf: (member: unknown) => string): string {
  if (Array.isArray(value)) return `[${value.map(textOf).join(',')}]`
  return `{${Object.entries(value)
    .filter(([, member]) => member !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([name, member]) => `${JSON.stringify(name)}:${textOf(member)}`)
    .join(',')}}`
}

// The text of a value frozen through and through is kept with it: such a value cannot change.
export function canonical(value: unknown): string {
  if (value === undefined) return 'null'
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  const known = frozenTexts.get(value)
  if (known !== undefined) return known
  let frozen = Object.isFrozen(value) && heldAsData(value)
  const text = written(value, member => {
    const part = canonical(member)
    frozen &&= kept(member)
    return part
  })
  if (frozen) frozenTexts.set(value, text)
  return text
}

export function digest(value: unknown): string {
  return createHash('sha256').update(canonical(value)).digest('base64url')
}

export function tenantText(tenant: TenantId): string | null {
  const encoded = tenantCodec.encode(tenant)
  return encoded.ok ? encoded.value : null
}

export type RecordKind =
  | 'read-source'
  | 'read-coverage'
  | 'preparation'
  | 'coverage'
  | 'budget'
  | 'original'
  | 'plan'
  | 'step'
  | 'transition'

export type RecordKey = Readonly<{
  kind: RecordKind
  tenant: string
  scope: string
  execution: string
  attachment: string
  instance: string
  sequence: number
}>

const KINDS: readonly RecordKind[] = [
  'read-source',
  'read-coverage',
  'preparation',
  'coverage',
  'budget',
  'original',
  'plan',
  'step',
  'transition',
]
const TEXT_FIELDS = ['tenant', 'scope', 'execution', 'attachment', 'instance'] as const

export function ownerText(owner: Adoption): string {
  return `agent-context:${canonical(owner)}`
}

export function mintRecord(owner: Adoption, key: RecordKey, content: unknown): DurableEvidence {
  return {
    owner: ownerText(owner),
    record: canonical(key),
    revision: '1',
    digest: digest(content),
  }
}

function isKind(value: unknown): value is RecordKind {
  return KINDS.some(kind => kind === value)
}

export function readRecord(owner: Adoption, evidence: DurableEvidence): RecordKey | null {
  if (evidence.owner !== ownerText(owner)) return null
  let parsed: unknown
  try {
    parsed = JSON.parse(evidence.record)
  } catch {
    return null
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null
  const fields = new Map<string, unknown>(Object.entries(parsed))
  if (fields.size !== TEXT_FIELDS.length + 2) return null
  const kind = fields.get('kind')
  const sequence = fields.get('sequence')
  if (!isKind(kind) || typeof sequence !== 'number' || !Number.isSafeInteger(sequence)) return null
  const text = (name: (typeof TEXT_FIELDS)[number]) => {
    const value = fields.get(name)
    return typeof value === 'string' ? value : null
  }
  const [tenant, scope, execution, attachment, instance] = TEXT_FIELDS.map(text)
  if (!tenant || !scope || !execution || !attachment || !instance) return null
  return { kind, tenant, scope, execution, attachment, instance, sequence }
}
