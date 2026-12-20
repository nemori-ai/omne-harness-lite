import { createHash } from 'node:crypto'
import { canonicalRecordText } from '@omne-harness/canonical-json/record'
import type { Outcome } from '@omne-harness/operation-result'
import {
  decodeToolOperationId,
  type DurableEvidence,
  type FixedToolRequest,
  type ToolCallId,
  type ToolDeliveryId,
  type ToolResultVersion,
  type ToolRevision,
} from '@omne-harness/tool-contract'
import {
  decodeToolDeliveryId,
  decodeToolResultVersion,
  decodeToolRevision,
  fixedRequestReference,
} from '@omne-harness/tool-contract/provider'
import type { TenantId } from './ledger-store.ts'

export const LEDGER_OWNER = '@omne-harness/tool'

const STRICT_SCALARS = { strictScalars: true } as const

export function canonicalJson(value: unknown): string {
  return canonicalRecordText(value, STRICT_SCALARS)
}

export function sameFactValue(left: unknown, right: unknown): boolean {
  return canonicalJson(left) === canonicalJson(right)
}

export function digestOf(value: unknown): string {
  return `sha256:${createHash('sha256').update(canonicalJson(value)).digest('hex')}`
}

export function fixedDigest(request: FixedToolRequest): string {
  return digestOf(fixedRequestReference(request))
}

export type EvidenceKind =
  | 'body-write'
  | 'page-lease'
  | 'body-expiration'
  | 'result-custody'
  | 'result-preparation'
  | 'state'
  | 'result'
  | 'delivery'
  | 'operation'
  | 'account'
  | 'fact-event'
  | 'fact-custody'
  | 'fact-reader'

export type EvidenceLocator = Readonly<{ tenant: TenantId; call: ToolCallId }> &
  Readonly<Record<string, string | TenantId>>

export function mintEvidence(
  kind: EvidenceKind,
  locator: EvidenceLocator,
  revision: ToolRevision,
  content: unknown,
): DurableEvidence {
  const place = {
    ...locator,
    tenant: {
      organization: locator.tenant.organization.text,
      account: locator.tenant.account.text,
    },
  }
  return Object.freeze({
    owner: LEDGER_OWNER,
    record: `${kind}:${canonicalJson(place)}`,
    revision,
    digest: digestOf({ kind, place, content }),
  })
}

function minted<T>(decoded: Outcome<T, Readonly<{ reason: string }>>, text: string): T {
  if ('failure' in decoded) throw new Error(`ledger minted an illegal identity: ${text}`)
  return decoded.ok
}

export const INITIAL_REVISION: ToolRevision = minted(decodeToolRevision('0'), '0')

export function nextRevision(current: ToolRevision): ToolRevision {
  const text = (BigInt(current) + 1n).toString()
  return minted(decodeToolRevision(text), text)
}

export function isLaterRevision(revision: ToolRevision, than: ToolRevision): boolean {
  return BigInt(revision) > BigInt(than)
}

export function resultVersion(ordinal: number): ToolResultVersion {
  return minted(decodeToolResultVersion(`v${ordinal}`), `v${ordinal}`)
}

export const FIRST_RESULT_VERSION = resultVersion(1)

export function deliveryId(ordinal: number): ToolDeliveryId {
  return minted(decodeToolDeliveryId(`d${ordinal}`), `d${ordinal}`)
}

export function factTaskOperation(
  purpose: 'settle' | 'fact-ack' | 'facts-blocked' | 'final-material',
  locator: unknown,
) {
  const text = `${purpose}:${digestOf(locator)}`
  return minted(decodeToolOperationId(text), text)
}
