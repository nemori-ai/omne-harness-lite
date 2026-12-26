// What a call that gave nothing tells its caller: one cell for each cause Model knows, from the facts Model keeps.
import type { ContentReference } from '@omne-harness/content-block'
import {
  askedDispatches,
  JOB_DEADLINE_DIAGNOSTIC,
  type DispatchRecord,
  type ModelFault,
  type ModelFaultCause,
} from '@omne-harness/model-contract'
import { callFailureText, given, type CallFailure } from '@omne-harness/tool-contract/provider'
import { knownCost } from './went.ts'

export type Asked = Readonly<{ command: string; model: string }>
/** The dispatches of a call as Model keeps them; null where they cannot be read. */
export type Tries = readonly DispatchRecord[] | null
export type ToldFault = Readonly<{ cause: string; diagnostic: string }>
type Charge = 'none' | 'unknown' | Readonly<{ cost: string }>
type Facts = Readonly<{
  asked: Asked
  fault: ModelFault
  code: string
  words: string | null
  by: string
  /** A job of the provider that may still go on. */
  job: boolean
  charge: Charge
}>

export const FREE = 'nothing was sent and nothing is charged'
const PERSON = 'Tell the person'
const OTHER_MODEL = 'use another model'

const charged = (charge: Charge): string =>
  charge === 'none'
    ? 'Nothing is charged for it'
    : charge === 'unknown'
      ? 'It may be charged; its cost is not known yet'
      : `It cost ${charge.cost}`

/** Of a request that did not leave: free, unless an earlier try of the same call was not. */
const unsentCharge = (charge: Charge): string =>
  charge === 'none'
    ? FREE
    : charge === 'unknown'
      ? 'this time nothing was sent, and an earlier try of it may be charged'
      : `this time nothing was sent, and an earlier try of it cost ${charge.cost}`

const IN_STREAM = /^(?:in-band|generation)-error/u
function chargeOfTry(record: Pick<DispatchRecord, 'account' | 'terminal' | 'job'>): Charge {
  const cost = knownCost(record)
  if (cost !== null) return { cost }
  const fault = record.terminal?.kind === 'failed' ? record.terminal.fault : null
  if (fault?.unsent === true) return 'none'
  const refusedAtOnce =
    record.job === undefined &&
    fault?.upstreamStatus?.startsWith('4') === true &&
    !IN_STREAM.test(fault.diagnostic)
  return refusedAtOnce ? 'none' : 'unknown'
}

export function chargeOf(tries: Tries): Charge {
  if (tries === null) return 'unknown'
  const each = askedDispatches(tries).map(chargeOfTry)
  if (each.includes('unknown')) return 'unknown'
  const costs = each.flatMap(charge => (typeof charge === 'object' ? [charge.cost] : []))
  return costs.length === 0 ? 'none' : { cost: costs.join(' + ') }
}

function spoken({ diagnostic }: ModelFault): Pick<Facts, 'code' | 'words'> {
  const at = diagnostic.indexOf(': ')
  return at < 0
    ? { code: diagnostic, words: null }
    : { code: diagnostic.slice(0, at), words: diagnostic.slice(at + 2) }
}

function factsOf(asked: Asked, told: ToldFault, tries: Tries): Facts {
  const last = tries === null ? undefined : askedDispatches(tries).at(-1)
  const kept = last?.terminal?.kind === 'failed' ? last.terminal.fault : null
  const fault = kept?.diagnostic === told.diagnostic ? kept : (told as ModelFault)
  // One try is all a generation or a decision has: its fault alone tells what it cost.
  const known = tries ?? (asked.command === 'chat' ? null : [tryOf(fault)])
  const provider = last?.supplier?.provider
  return {
    asked,
    fault,
    ...spoken(fault),
    by: provider === undefined ? 'the provider' : `the provider ${provider}`,
    job: tries === null || last?.job !== undefined,
    charge: chargeOf(known),
  }
}
const tryOf = (fault: ModelFault): DispatchRecord =>
  ({ account: null, terminal: { kind: 'failed', fault } }) as DispatchRecord

const refused = ({ by, words, code, charge }: Facts, next: string): CallFailure => ({
  kind: 'refused',
  by,
  words: words ?? `none, only ${code}`,
  next: `${next}. ${charged(charge)}`,
})

function lost({ charge }: Facts, how: string): CallFailure {
  const cost = typeof charge === 'object' ? `, which cost ${charge.cost}` : ' and charged it'
  return { kind: 'unknown', what: `the provider finished this call${cost} (${how})`, look: null }
}

function waits(facts: Facts, why: string, again: 'now' | 'later' = 'later'): CallFailure {
  return facts.charge === 'none'
    ? { kind: 'busy', why: `${why}; ${FREE}`, again }
    : {
        kind: 'unknown',
        what: `an earlier try of this call was finished and charged (this time ${why})`,
        look: null,
      }
}

const broken = (what: string, { charge }: Facts): CallFailure => ({
  kind: 'fault',
  what: `${what}; ${unsentCharge(charge)}`,
  effect: 'none',
})

const theMedium = ({ mediaType }: ContentReference): string => `the ${mediaType} medium`

const wrongMedium = (medium: ContentReference, takes: string, { charge }: Facts): CallFailure => ({
  kind: 'invalid',
  problems: [
    { at: theMedium(medium), got: given(medium), takes: `${takes} (${unsentCharge(charge)})` },
  ],
})

const MODALITY = { image: 'image', audio: 'voice', video: 'video' } as const
function searchFor({ mediaType }: ContentReference): string {
  const family = mediaType.split('/')[0] as keyof typeof MODALITY
  const input = MODALITY[family]
  return input === undefined
    ? 'Models inspect gives in files what a model takes'
    : `Models search with input ["${input}"] lists the models that take one`
}

const EMPTY = `Its account of this tenant has nothing left to spend: sending this again will not help. ${PERSON}, or use a model of another provider`

function credential(facts: Facts): CallFailure {
  const { fault, code, asked, charge } = facts
  if (fault.unsent !== true || fault.upstreamStatus !== null)
    return refused(
      facts,
      `It does not take the key of this tenant, or does not open ${asked.model} to it: sending this again will not help. ${PERSON}, or ${OTHER_MODEL}`,
    )
  const why =
    code === 'credential-unreadable'
      ? 'the key of its provider cannot be read'
      : code === 'credential-not-a-header-value'
        ? 'the key of its provider has characters no key has'
        : 'no usable key is set for its provider'
  return {
    kind: 'denied',
    why: `${asked.model} cannot be asked: ${why}; ${unsentCharge(charge)}`,
    change:
      'Only a person can set that key, in the model settings: tell them, or use a model that Models search shows with key available',
  }
}

const REFERENCE =
  'nothing is kept under this reference: a field is not as it was given to you, or the medium is gone. Copy it whole from the receipt that made it, or, with Files among your tools, open the file again'

function inputRejected(facts: Facts): CallFailure {
  const { fault, code, asked } = facts
  if (code === 'material-unavailable' && fault.medium !== undefined)
    return wrongMedium(fault.medium, REFERENCE, facts)
  if (fault.upstreamStatus !== null && fault.unsent === true) {
    const which =
      fault.medium === undefined ? 'What goes with the job' : `The medium ${given(fault.medium)}`
    return refused(
      facts,
      `${which} was not taken into its file store, so the job was not submitted. Send that medium in another format or size`,
    )
  }
  if (fault.unsent === true)
    return broken(`omne wrote a request that cannot be sent to ${asked.model} (${code})`, facts)
  const stop = /^finish-reason-(.+)$/u.exec(code)?.[1]
  return stop === undefined
    ? refused(facts, 'It will refuse the same again: change what its words name')
    : refused(
        { ...facts, words: `stopped with ${stop}` },
        'It stopped partway by its own rules, and what it had written is not kept. Word it otherwise, or ask another model',
      )
}

function overLimit(facts: Facts): CallFailure {
  const { fault, code, asked, charge } = facts
  const { limit = null, actual = null } = 'reported' in fault ? fault.reported : {}
  const { medium } = fault
  if (medium !== undefined && code === 'media-type-not-taken')
    return wrongMedium(
      medium,
      `${asked.model} does not take its type; Models inspect ${asked.model} gives the types it takes`,
      facts,
    )
  if (medium !== undefined && code === 'media-unfit')
    return wrongMedium(
      medium,
      'it cannot be read as a picture, or cannot be made small enough: make it anew or send another',
      facts,
    )
  if (medium !== undefined)
    return wrongMedium(
      medium,
      `it takes at most ${String(limit)} bytes, each medium by itself, so sending fewer does not help`,
      facts,
    )
  if (fault.unsent !== true)
    return refused(facts, 'This is more than it takes in one request: send less')
  return {
    kind: 'invalid',
    problems: [
      {
        at: 'the whole request',
        got: `${String(actual)} bytes`,
        takes: `${asked.model} takes at most ${String(limit)} bytes in one request: send fewer media or a shorter text (${unsentCharge(charge)})`,
      },
    ],
  }
}

const WAITED: Readonly<Record<string, string>> = {
  'send-deadline':
    'omne could not send it in time: one of its media, the key or a free connection was not to be had',
  'upload-deadline':
    'its media did not reach the provider in time, so the job was not submitted; smaller media go faster',
}

function unavailable(facts: Facts): CallFailure {
  const { fault, code, job, asked } = facts
  if (fault.unsent === true) {
    const away =
      fault.upstreamStatus === null
        ? `the provider of ${asked.model} could not be reached`
        : `the file store of its provider answered ${fault.upstreamStatus}, so the job was not submitted`
    return waits(facts, WAITED[code] ?? away)
  }
  if (code === JOB_DEADLINE_DIAGNOSTIC)
    return job
      ? comesLater(
          asked.command,
          'the provider has not finished the job in the time a generation may take, and may still do so.',
        )
      : lost(facts, 'it gave no answer in the time a generation may take')
  if (fault.throttled === true)
    return refused(facts, 'It asks for fewer calls: wait a minute before you send this again')
  if (fault.upstreamStatus !== null || IN_STREAM.test(code))
    return refused(
      facts,
      'The fault is on its side, not in your request. Sending it again is a new call: wait a minute first, or use another model',
    )
  return lost(facts, 'it never answered')
}

const NOT_KEPT: Readonly<Record<string, string>> = {
  'storage-budget': `the storage of this tenant is full (tell the person)`,
  'too-large': 'it is larger than omne keeps; a smaller or shorter one would fit',
  'product-too-large': 'it is larger than omne keeps; a smaller or shorter one would fit',
  'product-gone': 'it was gone from where the provider had put it',
  'product-host': 'the provider had put it where omne does not fetch from',
  'media-type': 'it is of a type omne does not keep',
  'not-the-output-of-the-model': 'it is not of the kind this model makes',
}

function outputUnavailable(facts: Facts): CallFailure {
  const { fault, code, charge } = facts
  if (fault.made === true) {
    const cost = typeof charge === 'object' ? charged(charge) : 'It is charged'
    const why = NOT_KEPT[code] ?? 'omne had no place to keep it'
    return { kind: 'ungiven', why: `the provider made it, and ${why}. ${cost}`, read: null }
  }
  if (code === 'job-not-found' || code === 'job-cancelled-upstream')
    return lost(facts, 'it dropped the job before it gave a result')
  return refused(
    facts,
    'It had taken the job and could not finish it. Read its words before you send this again, which is a new job',
  )
}

const TOLD: Readonly<Record<ModelFaultCause, (facts: Facts) => CallFailure>> = {
  'profile-withdrawn': facts =>
    waits(
      facts,
      `the record of ${facts.asked.model} was replaced, most often by an upgrade, before the request left`,
      'now',
    ),
  excluded: ({ asked, charge }) => ({
    kind: 'denied',
    why: `a rule of this tenant keeps what this call carries from ${asked.model}; ${unsentCharge(charge)}`,
    change: null,
  }),
  modality: ({ fault: { medium }, asked, charge }) => ({
    kind: 'closed',
    why: `${asked.model} takes no ${medium === undefined ? 'request of this form' : `medium like ${given(medium)}`}; ${unsentCharge(charge)}`,
    instead: medium === undefined ? 'Models search lists other models' : searchFor(medium),
  }),
  credential,
  'input-rejected': inputRejected,
  'input-over-limit': overLimit,
  'replay-rejected': facts =>
    refused(facts, 'It will refuse the same again: ask in a new call without what its words name'),
  'upstream-unavailable': unavailable,
  'stream-lost': facts => lost(facts, 'its answer broke off on the way here'),
  'runtime-lost': facts => lost(facts, 'omne lost this call while it was sending it'),
  persistence: facts => lost(facts, 'omne could not keep the record of it'),
  'policy-unavailable': facts =>
    lost(facts, 'a try of it failed, and omne could not settle whether to try again'),
  'upstream-protocol': facts => {
    const said = `answered in a way omne cannot read, ${facts.code}; another model may do`
    return facts.fault.unsent === true
      ? broken(`the file store of the provider ${said}`, facts)
      : lost(facts, `it ${said}`)
  },
  'output-unavailable': outputUnavailable,
  unclassified: facts =>
    refused(facts, 'omne does not know this error: read its words before you send this again'),
}

export const comesLater = (command: string, what: string): CallFailure => ({
  kind: 'reported',
  text: `Models ${command} has no result yet: ${what} Anything it gives comes into this session by itself as a reminder: wait for that. Sending the same again is a second call, charged separately.`,
})

export function failureOf(asked: Asked, told: ToldFault | null, tries: Tries): CallFailure {
  if (told === null)
    return { kind: 'fault', what: 'the call failed and Model kept no reason', effect: 'unknown' }
  const facts = factsOf(asked, told, tries)
  if (facts.fault.exhausted === true) return refused(facts, EMPTY)
  return (TOLD[facts.fault.cause] ?? TOLD.unclassified)(facts)
}

export const stoppedText = ({ command }: Asked, tries: Tries): string =>
  `Models ${command} was stopped before it finished. ${charged(chargeOf(tries))}.`

export const failureText = (asked: Asked, told: ToldFault, tries: Tries): string =>
  callFailureText(`Models ${asked.command}`, failureOf(asked, told, tries))
