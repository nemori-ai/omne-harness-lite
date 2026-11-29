import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import type { Failure } from './evaluation.ts'
import {
  decodeActionId,
  decodeAgentOperationId,
  decodeConsumptionId,
  decodeInputBatchId,
} from './identity.ts'
import {
  AGENT_POINTS,
  type AgentPoint,
  type LoopAdoptionPin,
  type LoopAnswer,
  type LoopData,
  type LoopEffectTarget,
  type LoopFailure,
  type LoopFinishTarget,
  type LoopOutcome,
  type LoopRecordEntry,
} from './loop-record.ts'

type Plain = Readonly<Record<string, unknown>>
type Read<T> = Outcome<T, string>

const CATEGORIES = ['exception', 'invariant', 'rejected'] as const
const FAILURE_KINDS = [
  'busy',
  'changed',
  'commit-unknown',
  'conflict',
  'denied',
  'invalid',
  'not-ready',
  'reclaimed',
  'stale-advance',
  'terminal',
  'unavailable',
  'unsupported',
] as const satisfies readonly Failure['kind'][]

function isPlain(value: unknown): value is Plain {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function fields(value: unknown, keys: readonly string[], what: string): Read<Plain> {
  if (!isPlain(value)) return fail(`${what} is not an object`)
  const extra = Object.keys(value).find(key => !keys.includes(key))
  return extra === undefined ? succeed(value) : fail(`${what} has the field "${extra}"`)
}

function text(value: unknown, what: string): Read<string> {
  return typeof value === 'string' && value !== '' ? succeed(value) : fail(`${what} is not text`)
}

function whole(value: unknown, least: number, what: string): Read<number> {
  return Number.isSafeInteger(value) && (value as number) >= least
    ? succeed(value as number)
    : fail(`${what} is not a whole number from ${least}`)
}

function oneOf<T extends string>(value: unknown, allowed: readonly T[], what: string): Read<T> {
  return allowed.includes(value as T) ? succeed(value as T) : fail(`${what} is unknown`)
}

function identity<T>(read: (value: unknown) => Outcome<T, unknown>, value: unknown, what: string) {
  const decoded = read(value)
  return 'ok' in decoded ? succeed(decoded.ok) : fail(`${what} is not an identity`)
}

function isLoopData(value: unknown): value is LoopData {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') return true
  if (typeof value === 'number') return Number.isFinite(value)
  if (Array.isArray(value)) return value.every(isLoopData)
  return isPlain(value) && Object.values(value).every(isLoopData)
}

function data(value: unknown, what: string): Read<LoopData> {
  return isLoopData(value) ? succeed(value) : fail(`${what} is not plain data`)
}

function adoption(value: unknown): Read<LoopAdoptionPin> {
  const read = fields(value, ['name', 'version', 'startedAt', 'seed'], 'the adoption')
  if (!('ok' in read)) return read
  const { name, version, startedAt, seed } = read.ok
  const named = text(name, 'the loop name')
  if (!('ok' in named)) return named
  const versioned = text(version, 'the loop version')
  if (!('ok' in versioned)) return versioned
  const at = whole(startedAt, 0, 'the start')
  if (!('ok' in at)) return at
  const seeded = whole(seed, 0, 'the seed')
  if (!('ok' in seeded)) return seeded
  return succeed({ name: named.ok, version: versioned.ok, startedAt: at.ok, seed: seeded.ok })
}

function failure(value: unknown): Read<LoopFailure> {
  const read = fields(value, ['category', 'failureKind', 'diagnostic', 'at'], 'the failure')
  if (!('ok' in read)) return read
  const category = oneOf(read.ok['category'], CATEGORIES, 'the failure category')
  if (!('ok' in category)) return category
  const kind = oneOf(read.ok['failureKind'], FAILURE_KINDS, 'the failure kind')
  if (!('ok' in kind)) return kind
  const diagnostic = read.ok['diagnostic']
  if (typeof diagnostic !== 'string') return fail('the diagnostic is not text')
  const at = text(read.ok['at'], 'the instant of the failure')
  if (!('ok' in at)) return at
  return succeed({ category: category.ok, failureKind: kind.ok, diagnostic, at: at.ok })
}

function outcome(value: unknown, kinds: readonly LoopOutcome['kind'][]): Read<LoopOutcome> {
  if (!isPlain(value)) return fail('the outcome is not an object')
  const kind = oneOf(value['kind'], kinds, 'the outcome')
  if (!('ok' in kind)) return kind
  if (kind.ok !== 'fail') {
    const bare = fields(value, ['kind'], 'the outcome')
    return 'ok' in bare ? succeed({ kind: kind.ok }) : bare
  }
  const read = fields(value, ['kind', 'failure'], 'the outcome')
  if (!('ok' in read)) return read
  const failed = failure(read.ok['failure'])
  return 'ok' in failed ? succeed({ kind: 'fail', failure: failed.ok }) : failed
}

function effectTarget(value: Plain): Read<LoopEffectTarget> {
  const kind = value['kind']
  const keys = kind === 'tool' ? ['kind', 'tool', 'action'] : ['kind', 'action']
  const read = fields(value, keys, 'the target')
  if (!('ok' in read)) return read
  const action = identity(decodeActionId, value['action'], 'the action')
  if (!('ok' in action)) return action
  if (kind === 'model' || kind === 'act') return succeed({ kind, action: action.ok })
  const tool = text(value['tool'], 'the tool')
  return 'ok' in tool ? succeed({ kind: 'tool', tool: tool.ok, action: action.ok }) : tool
}

function target(value: unknown, finish: boolean): Read<LoopEffectTarget | LoopFinishTarget> {
  if (!isPlain(value)) return fail('the target is not an object')
  const kinds = finish ? ['model', 'act', 'tool', 'finish'] : ['model', 'act', 'tool']
  const kind = oneOf(value['kind'], kinds, 'the target')
  if (!('ok' in kind)) return kind
  if (kind.ok !== 'finish') return effectTarget(value)
  const read = fields(value, ['kind', 'outcome'], 'the target')
  if (!('ok' in read)) return read
  const ends = outcome(read.ok['outcome'], ['complete', 'fail'])
  if (!('ok' in ends)) return ends
  return succeed({ kind: 'finish', outcome: ends.ok as LoopFinishTarget['outcome'] })
}

function answer(value: unknown): Read<LoopAnswer> {
  if (!isPlain(value)) return fail('the answer is not an object')
  if (value['kind'] === 'received') {
    const read = fields(value, ['kind', 'consumption'], 'the answer')
    if (!('ok' in read)) return read
    const consumption = identity(decodeConsumptionId, value['consumption'], 'the consumption')
    return 'ok' in consumption
      ? succeed({ kind: 'received', consumption: consumption.ok })
      : consumption
  }
  const read = fields(value, ['kind', 'value'], 'the answer')
  if (!('ok' in read)) return read
  if (value['kind'] !== 'inline') return fail('the answer is unknown')
  const inline = data(value['value'], 'the answer')
  return 'ok' in inline ? succeed({ kind: 'inline', value: inline.ok }) : inline
}

type Decode = (entry: Plain, call: number) => Read<LoopRecordEntry>

const CALLS: Readonly<Record<string, readonly [readonly string[], Decode]>> = {
  taken: [
    ['batch'],
    (entry, call) => {
      const batch = identity(decodeInputBatchId, entry['batch'], 'the batch')
      return 'ok' in batch ? succeed({ kind: 'taken', call, batch: batch.ok }) : batch
    },
  ],
  asked: [
    ['target', 'request'],
    (entry, call) => {
      const aimed = target(entry['target'], false)
      if (!('ok' in aimed)) return aimed
      const request = data(entry['request'], 'the request')
      if (!('ok' in request)) return request
      return succeed({
        kind: 'asked',
        call,
        target: aimed.ok as LoopEffectTarget,
        request: request.ok,
      })
    },
  ],
  issued: [
    ['target'],
    (entry, call) => {
      const aimed = target(entry['target'], true)
      return 'ok' in aimed ? succeed({ kind: 'issued', call, target: aimed.ok }) : aimed
    },
  ],
  blocked: [
    ['target', 'by', 'reason'],
    (entry, call) => {
      const aimed = target(entry['target'], false)
      if (!('ok' in aimed)) return aimed
      const by = text(entry['by'], 'the blocker')
      if (!('ok' in by)) return by
      const reason = entry['reason']
      if (typeof reason !== 'string') return fail('the reason is not text')
      const effect = aimed.ok as LoopEffectTarget
      return succeed({ kind: 'blocked', call, target: effect, by: by.ok, reason })
    },
  ],
  'pass-opened': [
    ['point', 'object', 'chain'],
    (entry, call) => {
      const point = text(entry['point'], 'the point')
      if (!('ok' in point)) return point
      const object = data(entry['object'], 'the object')
      if (!('ok' in object)) return object
      const chain = entry['chain']
      if (!Array.isArray(chain) || !chain.every(item => 'ok' in text(item, 'a member')))
        return fail('the chain is not a list of members')
      const opened = { point: point.ok, object: object.ok, chain: chain as string[] }
      return succeed({ kind: 'pass-opened', call, ...opened })
    },
  ],
  member: [
    ['index', 'conclusion'],
    (entry, call) => {
      const index = whole(entry['index'], 0, 'the member index')
      if (!('ok' in index)) return index
      const conclusion = data(entry['conclusion'], 'the conclusion')
      if (!('ok' in conclusion)) return conclusion
      return succeed({ kind: 'member', call, index: index.ok, conclusion: conclusion.ok })
    },
  ],
  fed: [
    ['answer'],
    (entry, call) => {
      const given = answer(entry['answer'])
      return 'ok' in given ? succeed({ kind: 'fed', call, answer: given.ok }) : given
    },
  ],
  custody: [
    ['why'],
    (entry, call) => {
      const why = oneOf(entry['why'], ['background', 'cancel'] as const, 'the custody reason')
      return 'ok' in why ? succeed({ kind: 'custody', call, why: why.ok }) : why
    },
  ],
}

function agentPoint(value: unknown): Read<AgentPoint> {
  return oneOf(value, AGENT_POINTS, 'the point')
}

const AGENT: Readonly<Record<string, readonly [readonly string[], Decode]>> = {
  'agent-pass': [
    ['point', 'chain'],
    (entry, call) => {
      const point = agentPoint(entry['point'])
      if (!('ok' in point)) return point
      const chain = entry['chain']
      if (!Array.isArray(chain) || !chain.every(item => 'ok' in text(item, 'a member')))
        return fail('the chain is not a list of members')
      return succeed({ kind: 'agent-pass', call, point: point.ok, chain: chain as string[] })
    },
  ],
  'agent-member': [
    ['point', 'index', 'conclusion'],
    (entry, call) => {
      const point = agentPoint(entry['point'])
      if (!('ok' in point)) return point
      const index = whole(entry['index'], 0, 'the member index')
      if (!('ok' in index)) return index
      const conclusion = data(entry['conclusion'], 'the conclusion')
      if (!('ok' in conclusion)) return conclusion
      return succeed({
        kind: 'agent-member',
        call,
        point: point.ok,
        index: index.ok,
        conclusion: conclusion.ok,
      })
    },
  ],
  'agent-passed': [
    ['point', 'outcome', 'effect'],
    (entry, call) => {
      const point = agentPoint(entry['point'])
      if (!('ok' in point)) return point
      const ended = oneOf(entry['outcome'], ['go', 'veto'] as const, 'the pass outcome')
      if (!('ok' in ended)) return ended
      const effect = data(entry['effect'], 'the pass effect')
      if (!('ok' in effect)) return effect
      return succeed({
        kind: 'agent-passed',
        call,
        point: point.ok,
        outcome: ended.ok,
        effect: effect.ok,
      })
    },
  ],
  reminded: [
    ['point', 'index'],
    (entry, call) => {
      const point = agentPoint(entry['point'])
      if (!('ok' in point)) return point
      const index = whole(entry['index'], 0, 'the member index')
      if (!('ok' in index)) return index
      return succeed({ kind: 'reminded', call, point: point.ok, index: index.ok })
    },
  ],
}

/** One stored entry of a loop execution record, read back by the rules it was written by. */
export function decodeLoopRecordEntry(value: unknown): Read<LoopRecordEntry> {
  if (!isPlain(value)) return fail('the entry is not an object')
  const kind = value['kind']
  if (kind === 'adopted') {
    const read = fields(value, ['kind', 'adoption'], 'the entry')
    if (!('ok' in read)) return read
    const pinned = adoption(value['adoption'])
    return 'ok' in pinned ? succeed({ kind: 'adopted', adoption: pinned.ok }) : pinned
  }
  if (kind === 'cancelled') {
    const read = fields(value, ['kind', 'control'], 'the entry')
    if (!('ok' in read)) return read
    const control = identity(decodeAgentOperationId, value['control'], 'the control')
    return 'ok' in control ? succeed({ kind: 'cancelled', control: control.ok }) : control
  }
  if (kind === 'finished') {
    const read = fields(value, ['kind', 'outcome'], 'the entry')
    if (!('ok' in read)) return read
    const ends = outcome(value['outcome'], ['complete', 'cancelled', 'fail'])
    return 'ok' in ends ? succeed({ kind: 'finished', outcome: ends.ok }) : ends
  }
  const agent = typeof kind === 'string' ? AGENT[kind] : undefined
  const known = agent ?? (typeof kind === 'string' ? CALLS[kind] : undefined)
  if (known === undefined) return fail('the entry is of an unknown kind')
  const [keys, decode] = known
  const read = fields(value, ['kind', 'call', ...keys], 'the entry')
  if (!('ok' in read)) return read
  const call = whole(value['call'], agent === undefined ? 1 : 0, 'the call')
  return 'ok' in call ? decode(read.ok, call.ok) : call
}
