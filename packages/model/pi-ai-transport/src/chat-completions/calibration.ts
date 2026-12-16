import type { JsonEntry, JsonValue } from '@omne-harness/json-text'
import type {
  AnchorMiss,
  MeterRepresentation,
  TransportFailure,
} from '@omne-harness/model-contract'
import type { MeterCalibration } from '@omne-harness/model-contract/provider'
import type { Outcome } from '@omne-harness/operation-result'
import type { ChatMessageId } from './vocabulary.ts'

export type CalibrationArithmeticInput = Readonly<{
  tokenInput: JsonValue
  units: MeterRepresentation['units'] | undefined
  reasoning: readonly boolean[]
  calibration: MeterCalibration
  count(tokenInput: JsonValue): Promise<Outcome<bigint, TransportFailure>>
  extra(units: readonly number[]): Outcome<bigint, TransportFailure>
  uncountable: string
  dependency: string
  coldRequestTokens?: string
  marginPercent: string
}>

export type CalibratedAmount = Readonly<{
  amount: bigint
  margin: bigint
  anchor:
    | Readonly<{ kind: 'hit' }>
    | Readonly<{ kind: 'miss'; reason: Extract<AnchorMiss, 'continuation-shrank'> }>
    | null
  substituted: boolean
}>

type Estimate = Readonly<{
  text: bigint
  outputs: bigint
  extra: bigint
  substituted: boolean
}>

const DECIMAL = /^(0|[1-9][0-9]*)$/u

function invalid(field: string, reason: string): Outcome<never, TransportFailure> {
  return { failure: { kind: 'invalid', field, reason } }
}

function unavailable(dependency: string, diagnostic: string): Outcome<never, TransportFailure> {
  return { failure: { kind: 'unavailable', dependency, diagnostic } }
}

function entriesOf(tokenInput: JsonValue): readonly JsonEntry[] | null {
  return tokenInput.kind === 'object' ? tokenInput.entries : null
}

function unitsOf(entries: readonly JsonEntry[]): readonly JsonValue[] | null {
  const messages = entries.find(entry => entry.key === 'messages')?.value
  return messages?.kind === 'array' ? messages.items : null
}

function withMessages(
  input: Readonly<{
    entries: readonly JsonEntry[]
    units: readonly JsonValue[]
    anchored: boolean
  }>,
): JsonValue {
  const { entries, units, anchored } = input
  return {
    kind: 'object',
    entries: entries.flatMap(entry => {
      if (entry.key === 'messages')
        return [{ key: entry.key, value: { kind: 'array', items: units } }]
      if (anchored && (entry.key === 'tools' || entry.key === 'tool_choice')) return []
      return [entry]
    }),
  }
}

function ceilPercent(amount: bigint, percent: bigint): bigint {
  return (amount * percent + 99n) / 100n
}

type Context = Readonly<{
  input: CalibrationArithmeticInput
  entries: readonly JsonEntry[]
  items: readonly JsonValue[]
  outputs: ReadonlyMap<ChatMessageId, MeterCalibration['outputs'][number]>
}>

function outputOf(context: Context, index: number): Outcome<bigint, TransportFailure> {
  const { input } = context
  const message = input.units?.[index] ?? null
  const entry = message === null ? undefined : context.outputs.get(message)
  if (entry === undefined) return unavailable(input.dependency, input.uncountable)
  // A source call that does not exist will not come to exist: waiting for it never ends.
  if (entry.kind === 'withheld')
    return entry.reason === 'source-unreadable'
      ? invalid('calibration.outputs', entry.reason)
      : unavailable(input.dependency, entry.reason)
  if (!DECIMAL.test(entry.outputTokens)) return invalid('calibration.outputs', 'output-tokens')
  return { ok: BigInt(entry.outputTokens) }
}

async function estimateOf(
  request: Readonly<{ context: Context; indices: readonly number[]; anchored: boolean }>,
): Promise<Outcome<Estimate, TransportFailure>> {
  const { context, indices, anchored } = request
  const { input, entries, items } = context
  let outputs = 0n
  let substituted = false
  const visible: number[] = []
  for (const index of indices) {
    if (input.reasoning[index] !== true) {
      visible.push(index)
      continue
    }
    const output = outputOf(context, index)
    if (!('ok' in output)) return output
    outputs += output.ok
    substituted = true
  }
  const extra = input.extra(visible)
  if (!('ok' in extra)) return extra
  const kept = visible.map(index => items[index]).filter(item => item !== undefined)
  const body =
    !anchored && kept.length === items.length
      ? input.tokenInput
      : withMessages({ entries, units: kept, anchored })
  const counted = await input.count(body)
  if (!('ok' in counted)) return counted
  if (!anchored) return { ok: { text: counted.ok, outputs, extra: extra.ok, substituted } }
  const empty = await input.count(withMessages({ entries, units: [], anchored: true }))
  if (!('ok' in empty)) return empty
  return { ok: { text: counted.ok - empty.ok, outputs, extra: extra.ok, substituted } }
}

function freshOf(
  units: NonNullable<CalibrationArithmeticInput['units']>,
  covered: ReadonlySet<ChatMessageId>,
): number[] {
  return units.flatMap((message, index) =>
    message !== null && !covered.has(message) ? [index] : [],
  )
}

async function anchoredAmount(
  input: Readonly<{
    context: Context
    anchor: NonNullable<MeterCalibration['anchor']>
    units: NonNullable<CalibrationArithmeticInput['units']>
    percent: bigint
  }>,
): Promise<Outcome<CalibratedAmount | null, TransportFailure>> {
  const { context, anchor, units, percent } = input
  if (!DECIMAL.test(anchor.inputTotal)) return invalid('calibration.anchor', 'input-total')
  const estimate = await estimateOf({
    context,
    indices: freshOf(units, new Set(anchor.covered)),
    anchored: true,
  })
  if (!('ok' in estimate)) return estimate
  if (estimate.ok.text < 0n) return { ok: null }
  const estimated = estimate.ok.text + estimate.ok.outputs + estimate.ok.extra
  return {
    ok: {
      amount: BigInt(anchor.inputTotal) + estimated,
      margin: ceilPercent(estimated, percent),
      anchor: { kind: 'hit' },
      substituted: estimate.ok.substituted,
    },
  }
}

async function fullAmount(
  input: Readonly<{ context: Context; percent: bigint; shrank: boolean }>,
): Promise<Outcome<CalibratedAmount, TransportFailure>> {
  const { context, percent, shrank } = input
  const estimate = await estimateOf({
    context,
    indices: context.items.map((_, index) => index),
    anchored: false,
  })
  if (!('ok' in estimate)) return estimate
  const estimated =
    estimate.ok.text +
    estimate.ok.outputs +
    estimate.ok.extra +
    BigInt(context.input.coldRequestTokens ?? '0')
  return {
    ok: {
      amount: estimated,
      margin: ceilPercent(estimated, percent),
      anchor: shrank ? { kind: 'miss', reason: 'continuation-shrank' } : null,
      substituted: estimate.ok.substituted,
    },
  }
}

function contextOf(input: CalibrationArithmeticInput): Outcome<Context, TransportFailure> {
  const entries = entriesOf(input.tokenInput)
  const items = entries === null ? null : unitsOf(entries)
  if (entries === null || items === null) return invalid('tokenInput', 'schema')
  if (input.reasoning.length !== items.length)
    throw new TypeError('the reasoning flags must align with the message units')
  if (!DECIMAL.test(input.coldRequestTokens ?? '0'))
    throw new RangeError('coldRequestTokens must be a non-negative decimal integer')
  if (!DECIMAL.test(input.marginPercent))
    throw new RangeError('marginPercent must be a non-negative decimal integer')
  if (input.units !== undefined && input.units.length !== items.length)
    return invalid('representation.units', 'length')
  return {
    ok: {
      input,
      entries,
      items,
      outputs: new Map(input.calibration.outputs.map(entry => [entry.message, entry])),
    },
  }
}

export async function calibratedAmount(
  input: CalibrationArithmeticInput,
): Promise<Outcome<CalibratedAmount, TransportFailure>> {
  const checked = contextOf(input)
  if (!('ok' in checked)) return checked
  const context = checked.ok
  const percent = BigInt(input.marginPercent)
  const { anchor } = input.calibration
  if (anchor === null) return fullAmount({ context, percent, shrank: false })
  const { units } = input
  if (units === undefined) return invalid('representation.units', 'missing')
  const anchored = await anchoredAmount({ context, anchor, units, percent })
  if (!('ok' in anchored)) return anchored
  return anchored.ok === null ? fullAmount({ context, percent, shrank: true }) : { ok: anchored.ok }
}
