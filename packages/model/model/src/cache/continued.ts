import type { Access } from '@omne-harness/legal-identity'
import type { MessageId } from '@omne-harness/message'
import type {
  ChainBasis,
  ContinuedCall,
  DispatchRecord,
  FixedModelRequest,
  ModelCallId,
  Supplier,
} from '@omne-harness/model-contract'
import type {
  ContinuedPrefix,
  ModelCommands,
  ModelTransport,
  TransportDispatch,
} from '@omne-harness/model-contract/provider'
import { sameAdoption } from '../adoption.ts'
import { continuedOf } from './record.ts'

export type Chained = Readonly<{ prefix: ContinuedPrefix; call?: ContinuedCall }>

const UNREADABLE: ChainBasis = { kind: 'unreadable' }

/** The dispatch of a call that reported its usage: the one a later request can be compared with. */
/** The last real dispatch that was materialized and reported: a keep-alive only read what it left. */
function settled(records: readonly DispatchRecord[]): DispatchRecord | undefined {
  return records.findLast(
    record =>
      record.keepAlive !== true && record.materialization !== null && record.account !== null,
  )
}

/** What a request continues, read with its caller's access when the request is fixed. A failed read is not a failure. */
export async function chainBasisOf<P>(
  commands: Pick<ModelCommands<P>, 'dispatches'>,
  access: Access<P>,
  call: ModelCallId,
): Promise<ChainBasis> {
  try {
    const { principal, tenant } = access
    const records = await commands.dispatches({ principal, tenant, call })
    if (!('ok' in records)) return UNREADABLE
    const record = settled(records.ok)
    const receipt = record?.materialization?.receipt
    if (record === undefined || receipt?.wire === undefined) return UNREADABLE
    const continued = continuedOf(call, record)
    if (continued === null) return UNREADABLE
    const touched = records.ok.findLast(each => each.keepAlive === true && each.account !== null)
      ?.instants?.sent
    const unaccepted = [...new Set([...(record.unaccepted ?? []), ...(record.notAccepted ?? [])])]
    return {
      kind: 'known',
      supplier: receipt.supplier,
      prefix: receipt.wire.prefix,
      continued: typeof touched === 'string' ? { ...continued, at: touched } : continued,
      ...(unaccepted.length === 0 ? {} : { unaccepted }),
    }
  } catch {
    return UNREADABLE
  }
}

export function basisFor(
  basis: ChainBasis,
  messages: readonly Readonly<{ id: MessageId }>[],
): ChainBasis {
  if (basis.kind !== 'known' || basis.unaccepted === undefined) return basis
  const present = new Set(messages.map(message => message.id))
  const { unaccepted, ...rest } = basis
  const kept = unaccepted.filter(message => present.has(message))
  return kept.length === 0 ? rest : { ...rest, unaccepted: kept }
}

/** What a dispatch to this supplier continues; a call that went to another receiver is another chain. */
export function chainedOf(request: FixedModelRequest, supplier: Supplier): Chained {
  const chain = request.kind === 'llm' ? request.chain : undefined
  if (chain?.continues === undefined) return { prefix: { kind: 'none' } }
  const basis = chain.basis ?? UNREADABLE
  if (basis.kind === 'unreadable') return { prefix: { kind: 'unreadable' } }
  if (!sameAdoption(basis.supplier, supplier.adoption)) return { prefix: { kind: 'none' } }
  const { unaccepted } = basis.continued
  return {
    prefix: {
      kind: 'known',
      prefix: basis.prefix,
      sentAt: basis.continued.at,
      ...(unaccepted === undefined ? {} : { unaccepted }),
    },
    call: basis.continued,
  }
}

type Carrier = { continued?: ContinuedCall }

export const continuedField = (carrier: Readonly<Carrier>): Carrier =>
  carrier.continued === undefined ? {} : { continued: carrier.continued }

/** What a keep-alive reads: the entry the last dispatch of its own call left, by the marks that one placed. */
export function ownPrefixOf(
  dispatches: readonly DispatchRecord[],
  self: Pick<DispatchRecord, 'dispatch'>,
): ContinuedPrefix {
  const last = dispatches.findLast(
    record =>
      record.dispatch !== self.dispatch && record.materialization?.receipt.wire !== undefined,
  )
  const wire = last?.materialization?.receipt.wire
  if (last === undefined || wire === undefined) return { kind: 'unreadable' }
  return {
    kind: 'known',
    prefix: wire.prefix,
    sentAt: last.instants?.sent ?? null,
    ...(last.unaccepted === undefined ? {} : { unaccepted: last.unaccepted }),
  }
}

/** Prepares the request with what it continues, and keeps the call it continues for the record. A keep-alive continues its own call. */
export function prepareContinuing(
  resource: Readonly<{ transport: Pick<ModelTransport, 'prepare'> }>,
  carrier: Carrier,
  demand: Readonly<{ request: FixedModelRequest; supplier: Supplier }>,
  sent: Readonly<Omit<TransportDispatch, 'continued'>>,
  own?: ContinuedPrefix,
): ReturnType<ModelTransport['prepare']> {
  if (own !== undefined)
    return resource.transport.prepare(demand.request, demand.supplier, { ...sent, continued: own })
  const chained = chainedOf(demand.request, demand.supplier)
  if (chained.call !== undefined) carrier.continued = chained.call
  return resource.transport.prepare(demand.request, demand.supplier, {
    ...sent,
    continued: chained.prefix,
  })
}
