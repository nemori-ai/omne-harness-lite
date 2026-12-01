import { sorted } from './json.ts'
import { createHash } from 'node:crypto'
import { isSealedJson, writeJsonText, type JsonEntry, type JsonValue } from '@omne-harness/json-text'
import { digestText, type DigestPiece, type DigestState } from '@omne-harness/prefix-digest'
import type {
  Adoption,
  BudgetCheck,
  MediaMeasurementFact,
  ModelCountingBasis,
  ModelInputMeter,
  ModelLimit,
  RequestBudget,
  TransportFailure,
  UpstreamLimit,
} from '@omne-harness/model-contract'
import type {
  CalibratedInputMeter,
  MeterCalibration,
  ModelTextTokenizer,
} from '@omne-harness/model-contract/provider'
import type { Outcome } from '@omne-harness/operation-result'
import {
  calibratedAmount,
  type CalibratedAmount,
  type CalibrationArithmeticInput,
} from './calibration.ts'

export const ANCHORED_METHOD = 'continuation-anchored/1'

export const NO_CALIBRATION: MeterCalibration = Object.freeze({ anchor: null, outputs: [] })

export function calibratedMethod(
  input: Readonly<{ meter: Adoption; outputGroup: string; amount: CalibratedAmount }>,
): Adoption {
  const { meter, outputGroup, amount } = input
  const suffixes = [
    ...(amount.substituted ? [outputGroup] : []),
    ...(amount.anchor?.kind === 'hit' ? [ANCHORED_METHOD] : []),
  ]
  return suffixes.length === 0
    ? meter
    : Object.freeze({ ...meter, name: `${meter.name}+${suffixes.join('+')}` })
}

const TOKEN_INPUT = '\u0000omne-token-input\u0000'
const COMMA: DigestPiece = Object.freeze({ key: Object.freeze({}), text: () => ',' })
const progress = new WeakMap<object, DigestState>()
const escapedUnits = new WeakMap<JsonValue, string>()

const escaped = (text: string): string => JSON.stringify(text).slice(1, -1)

function escapedUnit(unit: JsonValue): string {
  const known = escapedUnits.get(unit)
  if (known !== undefined) return known
  const made = escaped(writeJsonText(unit))
  if (isSealedJson(unit)) escapedUnits.set(unit, made)
  return made
}

function entriesText(entries: readonly JsonEntry[]): string {
  return writeJsonText({ kind: 'object', entries }).slice(1, -1)
}

// The digest is of the facts as one JSON text, the token input written into it as a string. Its
// messages are sealed units a later input repeats, so a later digest goes on from where this one
// ended.
export function calibratedDigest(
  input: Readonly<{
    measure: MeterFacts
    calibration: MeterCalibration
  }>,
): string {
  const { measure, calibration } = input
  const fixedWith = (tokenInput: string) => ({
    profile: measure.profile,
    supplier: measure.supplier,
    context: measure.context,
    limits: measure.limits,
    parameters: measure.parameters,
    representation: {
      adoption: measure.representation.adoption,
      tokenInput,
      media: measure.representation.media,
    },
    calibration:
      calibration.anchor === null && calibration.outputs.length === 0 ? undefined : calibration,
  })
  const tokenInput = sorted(measure.representation.tokenInput)
  const entries = tokenInput.kind === 'object' ? tokenInput.entries : []
  const at = entries.findIndex(entry => entry.key === 'messages')
  const messages = entries[at]?.value
  const outer = JSON.stringify(fixedWith(TOKEN_INPUT))
  const mark = JSON.stringify(TOKEN_INPUT)
  const where = outer.indexOf(mark)
  if (messages?.kind !== 'array' || where === -1 || outer.includes(mark, where + 1))
    return createHash('sha256')
      .update(JSON.stringify(fixedWith(writeJsonText(tokenInput))))
      .digest('hex')
  const before = entries.slice(0, at)
  const after = entries.slice(at + 1)
  const head = `${outer.slice(0, where)}"${escaped(
    `{${before.length === 0 ? '' : `${entriesText(before)},`}"messages":[`,
  )}`
  const pieces = messages.items.flatMap((unit, index): DigestPiece[] => {
    const piece = { key: isSealedJson(unit) ? unit : {}, text: () => escapedUnit(unit) }
    return index === 0 ? [piece] : [COMMA, piece]
  })
  const tail = `${escaped(`]${after.length === 0 ? '' : `,${entriesText(after)}`}}`)}"${outer.slice(
    where + mark.length,
  )}`
  const first = pieces[0]?.key
  const done = digestText({ head, pieces, tail }, 'hex', first === undefined ? null : (progress.get(first) ?? null))
  if (first !== undefined) progress.set(first, done.state)
  return done.digest
}

export function unitExtras(
  perUnit: () => Outcome<readonly bigint[], TransportFailure>,
): CalibrationArithmeticInput['extra'] {
  return indices => {
    const extras = perUnit()
    if (!('ok' in extras)) return extras
    return { ok: indices.reduce((sum, index) => sum + (extras.ok[index] ?? 0n), 0n) }
  }
}

export type MeterMargin = Readonly<{
  percent: string
  source: Adoption
}>

export type MeteredUnit = Readonly<{ reasoning: boolean }>

export type CalibratedMeterRules<U extends MeteredUnit> = Readonly<{
  owner: string
  supplier: Adoption
  adoptions: Readonly<{ meter: Adoption; representation: Adoption; media: Adoption }>
  basis: ModelCountingBasis
  margin: MeterMargin
  outputGroup: string
  coldRequestTokens?: string
  uncountable: string
  tokens: Readonly<{ tokenizer: ModelTextTokenizer; form: 'as-written' | 'nfkc' }>
  contentOf(tokenInput: JsonValue): readonly U[] | null
  imageTokens(
    input: Readonly<{ units: readonly U[]; media: readonly MediaMeasurementFact[] }>,
  ): Outcome<readonly bigint[], TransportFailure>
}>

type MeasureInput = Parameters<ModelInputMeter['measure']>[0]
type MeterFacts = Omit<MeasureInput, 'assembled'>

function sameAdoption(left: Adoption, right: Adoption): boolean {
  return (
    left.owner === right.owner &&
    left.name === right.name &&
    left.revision === right.revision &&
    left.digest === right.digest
  )
}

function upstreamOf(entries: ModelLimit['upstream'], supplier: Adoption): UpstreamLimit {
  return entries.find(entry => sameAdoption(entry.supplier, supplier))?.limit ?? { kind: 'unknown' }
}

function inputCheck<U extends MeteredUnit>(
  input: Readonly<{
    measure: MeterFacts
    rules: CalibratedMeterRules<U>
    amount: CalibratedAmount
  }>,
): BudgetCheck {
  const { measure, rules, amount } = input
  const supplier = measure.supplier.adoption
  const { context } = measure
  const separate = context.input
  const limit =
    separate === null
      ? BigInt(context.window.provided) - BigInt(context.output.provided)
      : BigInt(separate.provided)
  const upstream = upstreamOf((separate ?? context.window).upstream, supplier)
  return {
    supplier,
    metric: 'input-tokens',
    subject: 'request',
    measurement: {
      kind: 'estimate',
      amount: String(amount.amount),
      margin: String(amount.margin),
      method: calibratedMethod({
        meter: rules.adoptions.meter,
        outputGroup: rules.outputGroup,
        amount,
      }),
      marginSource: rules.margin.source,
    },
    limit: String(limit),
    constraint: { profile: measure.profile, upstream },
  }
}

type Measured = readonly (readonly [subject: string, amount: string])[]

/** What each limit is checked against; bytes only once read: a pending medium is read at the send, within its limit. */
function measuredOf(
  representation: MeterFacts['representation'],
): Record<MeterFacts['limits'][number]['metric'], Measured> {
  const images = representation.media.filter(fact => fact.kind === 'image')
  const voices = representation.media.filter(fact => fact.kind === 'voice')
  const files = representation.media.filter(fact => fact.kind === 'file')
  const read = representation.kind === 'materialized' ? representation : null
  return {
    'image-bytes': read === null ? [] : images.map(fact => [fact.reference.key, fact.bytes]),
    'image-count': [['request', String(images.length)]],
    'request-bytes': read === null ? [] : [['request', read.requestBytes]],
    'voice-bytes': read === null ? [] : voices.map(fact => [fact.reference.key, fact.bytes]),
    'voice-duration-ms': voices.map(fact => [fact.reference.key, fact.durationMs]),
    'file-bytes': read === null ? [] : files.map(fact => [fact.reference.key, fact.bytes]),
  }
}

function exactChecks(measure: MeterFacts, method: Adoption): readonly BudgetCheck[] {
  const supplier = measure.supplier.adoption
  const measured = measuredOf(measure.representation)
  return measure.limits.flatMap(limit => {
    const constraint = { profile: measure.profile, upstream: upstreamOf(limit.upstream, supplier) }
    return measured[limit.metric].map(([subject, amount]) => ({
      supplier,
      metric: limit.metric,
      subject,
      measurement: { kind: 'exact', amount, method },
      limit: limit.provided,
      constraint,
    }))
  })
}

async function countWith(
  tokens: CalibratedMeterRules<MeteredUnit>['tokens'],
  tokenInput: JsonValue,
): Promise<Outcome<bigint, TransportFailure>> {
  const written = writeJsonText(sorted(tokenInput))
  const text = tokens.form === 'nfkc' ? written.normalize('NFKC') : written
  const counted = await tokens.tokenizer.count([{ kind: 'text', text }])
  if (!('ok' in counted))
    return {
      failure: { kind: 'unavailable', dependency: 'tokenizer', diagnostic: counted.failure.kind },
    }
  return { ok: BigInt(counted.ok.tokens) }
}

// The meter keeps its own copy of what it was given; a sealed token input cannot change, so it is
// kept as it is.
function ownedFacts(facts: MeterFacts): MeterFacts {
  const { tokenInput } = facts.representation
  if (!isSealedJson(tokenInput)) return structuredClone(facts)
  const copied = structuredClone({
    ...facts,
    representation: { ...facts.representation, tokenInput: null },
  })
  return { ...copied, representation: { ...copied.representation, tokenInput } }
}

async function measureCalibrated<U extends MeteredUnit>(
  input: Readonly<{
    rules: CalibratedMeterRules<U>
    measure: MeasureInput
    calibration: MeterCalibration
  }>,
): Promise<Outcome<RequestBudget, TransportFailure>> {
  const { rules, measure: submitted } = input
  const adapter = rules.adoptions.meter
  if (!sameAdoption(submitted.supplier.adoption, rules.supplier))
    return { failure: { kind: 'invalid', field: 'supplier', reason: 'not-this-meter' } }
  const representation = submitted.representation
  if (!sameAdoption(representation.adoption, rules.adoptions.representation))
    return { failure: { kind: 'unsupported', field: 'representation', adapter } }
  const { assembled: _assembled, ...facts } = submitted
  const measure = ownedFacts(facts)
  const calibration = structuredClone(input.calibration)
  const owned = measure.representation
  const units = rules.contentOf(owned.tokenInput)
  if (units === null) return { failure: { kind: 'invalid', field: 'tokenInput', reason: 'schema' } }
  const amount = await calibratedAmount({
    tokenInput: owned.tokenInput,
    units: owned.units,
    reasoning: units.map(unit => unit.reasoning),
    calibration,
    count: body => countWith(rules.tokens, body),
    extra: unitExtras(() => rules.imageTokens({ units, media: owned.media })),
    uncountable: rules.uncountable,
    dependency: rules.owner,
    marginPercent: rules.margin.percent,
    ...(rules.coldRequestTokens === undefined
      ? {}
      : { coldRequestTokens: rules.coldRequestTokens }),
  })
  if (!('ok' in amount)) return amount
  const pending:
    | Pick<Extract<RequestBudget, { kind: 'deferred-media' }>, 'kind' | 'references'>
    | { kind: 'complete' } =
    owned.kind === 'pending-media'
      ? { kind: 'deferred-media', references: owned.references }
      : { kind: 'complete' }
  return {
    ok: {
      ...pending,
      inputDigest: calibratedDigest({ measure, calibration }),
      checks: [
        inputCheck({ measure, rules, amount: amount.ok }),
        ...exactChecks(measure, rules.adoptions.media),
      ],
      counting: [rules.basis],
      ...(amount.ok.anchor === null ? {} : { calibration: { anchor: amount.ok.anchor } }),
    },
  }
}

export function createCalibratedMeter<U extends MeteredUnit>(
  rules: CalibratedMeterRules<U>,
): CalibratedInputMeter {
  return Object.freeze({
    basis: rules.basis,
    measure: (measure: MeasureInput) =>
      measureCalibrated({ rules, measure, calibration: NO_CALIBRATION }),
    measureCalibrated: (measure: MeasureInput, calibration: MeterCalibration) =>
      measureCalibrated({ rules, measure, calibration }),
  })
}
