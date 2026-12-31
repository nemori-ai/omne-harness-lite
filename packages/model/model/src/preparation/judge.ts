import { askedDispatches } from '@omne-harness/model-contract'
import type { CallAccount } from '@omne-harness/call-account'
import { messageIdEquals, type Message, type MessageId } from '@omne-harness/message'
import type {
  Adoption,
  AnchorMiss,
  DispatchRecord,
  MeterRepresentation,
  ModelCallId,
} from '@omne-harness/model-contract'
import {
  witnessed,
  type MeterCalibration,
  type OutputNeverTold,
} from '@omne-harness/model-contract/provider'
import { sameAdoption } from '../adoption.ts'
import type { CallFactsLookup, CallFactsView } from './facts.ts'

export type AnchorVerdict =
  | Readonly<{ kind: 'hit'; covered: readonly MessageId[]; inputTotal: string }>
  | Readonly<{ kind: 'miss'; reason: Exclude<AnchorMiss, 'continuation-shrank'> }>

export type OutputVerdict = MeterCalibration['outputs'][number]

type OutputJudgment =
  | Readonly<{ kind: 'known'; outputTokens: string }>
  | Readonly<{ kind: 'withheld'; reason: 'source-unavailable' }>
  | Readonly<{ kind: 'never-told'; reason: OutputNeverTold; sameSupplier: boolean }>

type Accounted = DispatchRecord & Readonly<{ account: CallAccount }>

const DECIMAL = /^(0|[1-9][0-9]*)$/u

function hasAccount(record: DispatchRecord): record is Accounted {
  return record.account !== null
}

/** A call is sent again only while nothing of a reply has come: what answered it is the last one. */
function answeredBy(records: readonly DispatchRecord[]): Accounted | undefined {
  return askedDispatches(records).filter(hasAccount).at(-1)
}

function usageOf(account: CallAccount, name: string): string | null {
  const item = account.usage.find(entry => entry.name === name)
  if (item === undefined || item.state !== 'known' || !DECIMAL.test(item.lexeme)) return null
  return item.lexeme
}

function namesSupplier(record: Accounted, supplier: Adoption): boolean {
  const receipt = record.materialization?.receipt
  return receipt !== undefined && sameAdoption(receipt.supplier, supplier)
}

function receiptMismatch(
  record: Accounted,
  supplier: Adoption,
  representation: Adoption,
): 'supplier' | 'representation' | null {
  const receipt = record.materialization?.receipt
  if (receipt === undefined || !namesSupplier(record, supplier)) return 'supplier'
  if (!sameAdoption(receipt.representation, representation)) return 'representation'
  return null
}

type AnchorMissVerdict = Extract<AnchorVerdict, { kind: 'miss' }>

function miss(reason: AnchorMissVerdict['reason']): AnchorMissVerdict {
  return { kind: 'miss', reason }
}

function accountedOf(
  lookup: CallFactsLookup | undefined,
): Readonly<{ kind: 'record'; record: Accounted }> | AnchorMissVerdict {
  if (lookup === undefined || lookup.kind === 'absent') return miss('call-unreadable')
  if (lookup.kind === 'unavailable') return miss('facts-unavailable')
  const record = answeredBy(lookup.records)
  return record === undefined ? miss('usage-unknown') : { kind: 'record', record }
}

function inputTotalOf(account: CallAccount): string | null {
  const parts = ['input', 'cache-read', 'cache-write'].map(name => usageOf(account, name))
  let total = 0n
  for (const part of parts) {
    if (part === null) return null
    total += BigInt(part)
  }
  return String(total)
}

export function judgeAnchor(
  input: Readonly<{
    continues: ModelCallId | null
    facts: CallFactsView
    supplier: Adoption
    representation: MeterRepresentation
    messages: readonly MessageId[]
  }>,
): AnchorVerdict {
  if (input.continues === null) return miss('not-declared')
  const accounted = accountedOf(input.facts.get(input.continues))
  if (accounted.kind === 'miss') return accounted
  const { record } = accounted
  if (record.messages === undefined) return miss('messages-unrecorded')
  const mismatch = receiptMismatch(record, input.supplier, input.representation.adoption)
  if (mismatch === 'supplier') return miss('supplier-changed')
  if (mismatch === 'representation') return miss('representation-changed')
  const covered = witnessed(record.messages, input.messages)
  if (covered === null) return miss('not-a-prefix')
  const inputTotal = inputTotalOf(record.account)
  if (inputTotal === null) return miss('usage-unknown')
  if (input.representation.units === undefined) return miss('units-missing')
  return { kind: 'hit', covered, inputTotal }
}

function neverTold(reason: OutputNeverTold, sameSupplier = false): OutputJudgment {
  return { kind: 'never-told', reason, sameSupplier }
}

function judgeOutput(lookup: CallFactsLookup | undefined, supplier: Adoption): OutputJudgment {
  if (lookup === undefined || lookup.kind === 'absent') return neverTold('source-unreadable')
  if (lookup.kind === 'unavailable') return { kind: 'withheld', reason: 'source-unavailable' }
  const record = answeredBy(lookup.records)
  if (record === undefined) return neverTold('output-unknown')
  if (!namesSupplier(record, supplier)) return neverTold('supplier-changed')
  const output = usageOf(record.account, 'output')
  if (output === null) return neverTold('output-unknown', true)
  const reasoning = usageOf(record.account, 'reasoning')
  if (reasoning !== null && BigInt(reasoning) > BigInt(output))
    return neverTold('reasoning-exceeds-output', true)
  return { kind: 'known', outputTokens: output }
}

/** The most a reply can have counted: a token is at least one byte of its blocks, and the limit binds a reply of this supplier. */
function ceilingOf(message: Message, outputLimit: string | null): string {
  const bytes = BigInt(Buffer.byteLength(JSON.stringify(message.blocks)))
  return String(outputLimit !== null && BigInt(outputLimit) < bytes ? BigInt(outputLimit) : bytes)
}

function entry(message: Message, judgment: OutputJudgment, outputLimit: string): OutputVerdict {
  switch (judgment.kind) {
    case 'known':
      return { message: message.id, kind: 'known', outputTokens: judgment.outputTokens }
    case 'withheld':
      return { message: message.id, kind: 'withheld', reason: judgment.reason }
    case 'never-told':
      return {
        message: message.id,
        kind: 'at-most',
        outputTokens: ceilingOf(message, judgment.sameSupplier ? outputLimit : null),
        reason: judgment.reason,
      }
    default: {
      const _exhaustive: never = judgment
      return _exhaustive
    }
  }
}

function carriesState(message: Message): boolean {
  return (
    message.role === 'assistant' && message.replay !== undefined && message.replay.at.length > 0
  )
}

/** The messages whose output count the meter may substitute: they carry state the anchor does not cover. */
export function stateMessages(
  messages: readonly Message[],
  covered: readonly MessageId[],
): readonly Message[] {
  return messages.filter(
    message => carriesState(message) && !covered.some(id => messageIdEquals(id, message.id)),
  )
}

export function judgeOutputs(
  input: Readonly<{
    sources: ReadonlyMap<MessageId, ModelCallId>
    facts: CallFactsView
    supplier: Adoption
    messages: readonly Message[]
    outputLimit: string
  }>,
): readonly OutputVerdict[] {
  const outputs: OutputVerdict[] = []
  for (const message of input.messages) {
    const source = input.sources.get(message.id)
    if (source === undefined) {
      if (carriesState(message))
        outputs.push(entry(message, neverTold('source-missing'), input.outputLimit))
      continue
    }
    const judged = judgeOutput(input.facts.get(source), input.supplier)
    outputs.push(entry(message, judged, input.outputLimit))
  }
  return outputs
}
