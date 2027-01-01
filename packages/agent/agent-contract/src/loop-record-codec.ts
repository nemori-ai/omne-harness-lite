import { decodeModelCallId, faultProblem, type ModelFault } from '@omne-harness/model-contract'
import { fail, succeed } from '@omne-harness/operation-result'
import type { Failure } from './evaluation.ts'
import {
  decodeActionId,
  decodeAgentOperationId,
  decodeCardRoundId,
  decodeCompactionTaskId,
  decodeConsumptionId,
  decodeInputBatchId,
  decodePassageId,
  judgeEvidence,
  type ActionId,
  type DurableEvidence,
} from './identity.ts'
import {
  AGENT_POINTS,
  LOOP_CARD_CLOSINGS,
  type AgentPoint,
  type LoopAdoptionPin,
  type LoopAnswer,
  type LoopCompactionTask,
  type LoopData,
  type LoopEffectTarget,
  type LoopFinishTarget,
  type LoopAtOnceTarget,
  type LoopIssueTarget,
  type LoopLiveTarget,
  type LoopReadTarget,
  type LoopRecordEntry,
} from './loop-record.ts'
import type { LoopFailure, LoopFailureCause, LoopOutcome } from './loop-outcome.ts'
import type {
  LoopCutSource,
  LoopDroppedBlock,
  LoopExitCount,
  LoopFinalStanding,
  LoopShareCount,
  LoopStopCount,
} from './loop-record-shape.ts'
import { LOOP_NAMED_COMMANDS } from './loop-record-shape.ts'
import type { LoopAdmissionAnswer, LoopSlot, LoopVerdict } from './loop-act.ts'
import type { LoopDenial } from './loop-act.ts'
import { COMPACTION_FAILURES } from './compaction.ts'
import { judgeNeededCompaction } from './compaction-codec.ts'
import {
  each,
  fields,
  identity,
  isPlain,
  oneOf,
  refusedRequest,
  text,
  whole,
  type Plain,
  type Read,
} from './loop-record-reading.ts'

const CATEGORIES = ['exception', 'invariant', 'rejected'] as const
const CAUSES = [
  'no-reply',
  'cannot-fit',
  'compaction-failed',
  'message-rejected',
  'model-refused',
] as const
const REFUSALS = ['denied', 'invalid', 'unsupported'] as const
const FITS = ['fixed', 'protected-floor', 'after-compaction', 'handoffs-spent'] as const
const UNDONE = [...COMPACTION_FAILURES, 'cancelled'] as const
const LIMITS = ['calls', 'transitions'] as const
const DENIALS = [
  'rule',
  'not-released',
  'prohibited',
  'card-closed',
  'guidance',
  'undecided-now',
  'beside',
  'extension',
  'asked-again',
] as const satisfies readonly LoopDenial[]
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

function exitCount(value: unknown): Read<LoopExitCount> {
  const read = fields(value, ['node', 'exit', 'to', 'times'], 'an exit count')
  if (!('ok' in read)) return read
  const node = text(read.ok['node'], 'the node of an exit count')
  if (!('ok' in node)) return node
  const exit = text(read.ok['exit'], 'the exit of an exit count')
  if (!('ok' in exit)) return exit
  const to = text(read.ok['to'], 'the node an exit count led to')
  if (!('ok' in to)) return to
  const times = whole(read.ok['times'], 0, 'the times of an exit count')
  return 'ok' in times
    ? succeed({ node: node.ok, exit: exit.ok, to: to.ok, times: times.ok })
    : times
}

function shareCount(value: unknown): Read<LoopShareCount> {
  const ends = ['returned', 'raised', 'withdrawn'] as const
  const read = fields(value, ['node', ...ends], 'a share count')
  if (!('ok' in read)) return read
  const node = text(read.ok['node'], 'the node of a share count')
  if (!('ok' in node)) return node
  const counted: Partial<Record<(typeof ends)[number], number>> = {}
  for (const end of ends) {
    const times = whole(read.ok[end], 0, `the ${end} shares of a share count`)
    if (!('ok' in times)) return times
    counted[end] = times.ok
  }
  return succeed({ node: node.ok, ...(counted as Record<(typeof ends)[number], number>) })
}

function stopCount(value: unknown): Read<LoopStopCount> {
  const read = fields(value, ['node', 'times'], 'a stop count')
  if (!('ok' in read)) return read
  const node = text(read.ok['node'], 'the node of a stop count')
  if (!('ok' in node)) return node
  const times = whole(read.ok['times'], 1, 'the stopped calls of a stop count')
  return 'ok' in times ? succeed({ node: node.ok, times: times.ok }) : times
}

function finalStanding(value: unknown): Read<LoopFinalStanding> {
  const read = fields(value, ['exits', 'shares', 'stopped'], 'the standing')
  if (!('ok' in read)) return read
  const exits = each(read.ok['exits'], exitCount, 'the exit counts')
  if (!('ok' in exits)) return exits
  const shares = each(read.ok['shares'], shareCount, 'the share counts')
  if (!('ok' in shares)) return shares
  const stopped = each(read.ok['stopped'], stopCount, 'the stop counts')
  return 'ok' in stopped
    ? succeed({ exits: exits.ok, shares: shares.ok, stopped: stopped.ok })
    : stopped
}

export function isLoopData(value: unknown): value is LoopData {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') return true
  if (typeof value === 'number') return Number.isFinite(value)
  if (Array.isArray(value)) return value.every(isLoopData)
  return isPlain(value) && Object.values(value).every(isLoopData)
}

function data(value: unknown, what: string): Read<LoopData> {
  return isLoopData(value) ? succeed(value) : fail(`${what} is not plain data`)
}

function adoption(value: unknown): Read<LoopAdoptionPin> {
  const delivered = isPlain(value) && 'digest' in value
  const loop = delivered ? ['digest'] : ['name', 'version']
  const read = fields(value, [...loop, 'attendance', 'closing'], 'the adoption')
  if (!('ok' in read)) return read
  const attended = oneOf(read.ok['attendance'], ['attended', 'unattended'], 'the attendance')
  if (!('ok' in attended)) return attended
  const closing = oneOf(read.ok['closing'], ['custody', 'withdraw'], 'the closing disposition')
  if (!('ok' in closing)) return closing
  const standing = { attendance: attended.ok, closing: closing.ok }
  if (delivered) {
    const digest = text(read.ok['digest'], 'the graph digest')
    return 'ok' in digest ? succeed({ digest: digest.ok, ...standing }) : digest
  }
  const named = text(read.ok['name'], 'the loop name')
  if (!('ok' in named)) return named
  const versioned = text(read.ok['version'], 'the loop version')
  if (!('ok' in versioned)) return versioned
  return succeed({ name: named.ok, version: versioned.ok, ...standing })
}

function cause(value: Plain, extra: readonly string[]): Read<LoopFailureCause> {
  const kind = oneOf(value['kind'], CAUSES, 'the cause')
  if (!('ok' in kind)) return kind
  if (kind.ok === 'no-reply') {
    const read = fields(value, ['kind', 'call', 'fault', ...extra], 'the cause')
    if (!('ok' in read)) return read
    const call = identity(decodeModelCallId, value['call'], 'the model call')
    if (!('ok' in call)) return call
    const { fault } = value
    const problem = fault === null ? null : faultProblem(fault)
    if (problem !== null) return fail(`the fault has no valid ${problem}`)
    return succeed({ kind: kind.ok, call: call.ok, fault: fault as ModelFault | null })
  }
  if (kind.ok === 'cannot-fit') {
    const read = fields(value, ['kind', 'reason', ...extra], 'the cause')
    if (!('ok' in read)) return read
    const reason = oneOf(value['reason'], FITS, 'the reason it cannot fit')
    return 'ok' in reason ? succeed({ kind: kind.ok, reason: reason.ok }) : reason
  }
  if (kind.ok === 'model-refused') {
    const read = fields(value, ['kind', 'failure', ...extra], 'the cause')
    if (!('ok' in read)) return read
    const refused = oneOf(value['failure'], REFUSALS, 'the refusal')
    return 'ok' in refused ? succeed({ kind: kind.ok, failure: refused.ok }) : refused
  }
  if (kind.ok === 'compaction-failed') {
    const read = fields(value, ['kind', 'reason', ...extra], 'the cause')
    if (!('ok' in read)) return read
    const reason = oneOf(value['reason'], UNDONE, 'the reason the compaction failed')
    return 'ok' in reason ? succeed({ kind: kind.ok, reason: reason.ok }) : reason
  }
  const read = fields(value, ['kind', ...extra], 'the cause')
  return 'ok' in read ? succeed({ kind: kind.ok }) : read
}

function failure(value: unknown): Read<LoopFailure> {
  if (!isPlain(value)) return fail('the failure is not an object')
  const { diagnostic } = value
  if (typeof diagnostic !== 'string') return fail('the diagnostic is not text')
  const at = text(value['at'], 'the instant of the failure')
  if (!('ok' in at)) return at
  const named = judgeEvidence(value['cause'])
  if (!('ok' in named)) return fail('the cause of the failure is not evidence')
  const common = { diagnostic, at: at.ok, cause: named.ok }
  if (value['kind'] === 'extension-stop') {
    const read = fields(value, ['kind', 'diagnostic', 'at', 'cause'], 'the failure')
    return 'ok' in read ? succeed({ kind: 'extension-stop', ...common }) : read
  }
  if (value['kind'] === 'request-rejected') return refusedRequest(value, common)
  if (value['kind'] === 'guard') {
    const read = fields(value, ['kind', 'limit', 'diagnostic', 'at', 'cause'], 'the failure')
    if (!('ok' in read)) return read
    const limit = oneOf(read.ok['limit'], LIMITS, 'the limit reached')
    return 'ok' in limit ? succeed({ kind: 'guard', limit: limit.ok, ...common }) : limit
  }
  if (value['kind'] !== 'node-failed') {
    const caused = cause(value, ['diagnostic', 'at', 'cause'])
    return 'ok' in caused ? succeed({ ...caused.ok, ...common }) : caused
  }
  return nodeFailed(value, common)
}

function nodeFailed(
  value: Plain,
  common: Pick<LoopFailure, 'diagnostic' | 'at' | 'cause'>,
): Read<LoopFailure> {
  const keys = ['kind', 'category', 'failureKind', 'node', 'diagnostic', 'at', 'cause']
  const read = fields(value, keys, 'the failure')
  if (!('ok' in read)) return read
  const category = oneOf(read.ok['category'], CATEGORIES, 'the failure category')
  if (!('ok' in category)) return category
  const kind = oneOf(read.ok['failureKind'], FAILURE_KINDS, 'the failure kind')
  if (!('ok' in kind)) return kind
  const node = read.ok['node']
  if (node !== undefined && (typeof node !== 'string' || node === ''))
    return fail('the failed node is not text')
  const stoppedAt = node === undefined ? {} : { node }
  return succeed({
    kind: 'node-failed',
    category: category.ok,
    failureKind: kind.ok,
    ...stoppedAt,
    ...common,
  })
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

function actionOrNull(value: unknown): Read<ActionId | null> {
  return value === null ? succeed(null) : identity(decodeActionId, value, 'the action')
}

function namedTarget(value: Plain): Read<LoopIssueTarget> {
  const read = fields(value, ['kind', 'action', 'named'], 'the target')
  if (!('ok' in read)) return read
  const action = identity(decodeActionId, value['action'], 'the action')
  if (!('ok' in action)) return action
  const named = oneOf(value['named'], LOOP_NAMED_COMMANDS, 'the command of the named call')
  return 'ok' in named ? succeed({ kind: 'model', action: action.ok, named: named.ok }) : named
}

const TARGET_KEYS = new Map<unknown, readonly string[]>([
  ['tool', ['kind', 'tool', 'action']],
  ['read', ['kind', 'from', 'action']],
  ['live', ['kind', 'act', 'action']],
])

function readTarget(value: Plain, action: ActionId): Read<LoopReadTarget> {
  const from = oneOf(value['from'], READ_FROM, 'what the read reads')
  return 'ok' in from ? succeed({ kind: 'read', from: from.ok, action }) : from
}

function liveTarget(value: Plain, action: ActionId): Read<LoopLiveTarget> {
  const act = oneOf(value['act'], LIVE_ACTS, 'what is done to the live call')
  return 'ok' in act ? succeed({ kind: 'live', act: act.ok, action }) : act
}

const AT_ONCE = new Map<unknown, (value: Plain, action: ActionId) => Read<LoopAtOnceTarget>>([
  ['read', readTarget],
  ['live', liveTarget],
])

function issueTarget(value: Plain): Read<LoopIssueTarget | LoopAtOnceTarget> {
  const kind = value['kind']
  if (kind === 'model' && value['named'] !== undefined) return namedTarget(value)
  const read = fields(value, TARGET_KEYS.get(kind) ?? ['kind', 'action'], 'the target')
  if (!('ok' in read)) return read
  const action = identity(decodeActionId, value['action'], 'the action')
  if (!('ok' in action)) return action
  if (kind === 'model' || kind === 'compact') return succeed({ kind, action: action.ok })
  const atOnce = AT_ONCE.get(kind)
  if (atOnce !== undefined) return atOnce(value, action.ok)
  const tool = text(value['tool'], 'the tool')
  return 'ok' in tool ? succeed({ kind: 'tool', tool: tool.ok, action: action.ok }) : tool
}

function actTarget(value: Plain): Read<LoopEffectTarget> {
  const read = fields(value, ['kind', 'actions'], 'the target')
  if (!('ok' in read)) return read
  const listed = value['actions']
  if (!Array.isArray(listed)) return fail('the actions are not a list')
  const actions: ActionId[] = []
  for (const item of listed) {
    const action = identity(decodeActionId, item, 'an action')
    if (!('ok' in action)) return action
    actions.push(action.ok)
  }
  return succeed({ kind: 'act', actions })
}

const READ_FROM = ['runtime_context', 'media'] as const
const LIVE_ACTS = ['say', 'end', 'relay'] as const

type TargetOf = 'asked' | 'issued' | 'blocked'

const TARGET_KINDS: Readonly<Record<TargetOf, readonly string[]>> = {
  asked: ['model', 'act', 'tool', 'compact', 'read', 'live'],
  issued: ['model', 'tool', 'compact', 'finish'],
  blocked: ['model', 'tool', 'compact', 'read'],
}

function target(value: unknown, of: TargetOf): Read<LoopEffectTarget | LoopFinishTarget> {
  if (!isPlain(value)) return fail('the target is not an object')
  const kind = oneOf(value['kind'], TARGET_KINDS[of], 'the target')
  if (!('ok' in kind)) return kind
  if (kind.ok === 'act') return actTarget(value)
  if (kind.ok !== 'finish') return issueTarget(value)
  const read = fields(value, ['kind', 'outcome', 'vetoable'], 'the target')
  if (!('ok' in read)) return read
  const ends = outcome(read.ok['outcome'], ['complete', 'fail'])
  if (!('ok' in ends)) return ends
  const asked = { kind: 'finish', outcome: ends.ok as LoopFinishTarget['outcome'] } as const
  if (!('vetoable' in read.ok)) return succeed(asked)
  return read.ok['vetoable'] === true
    ? succeed({ ...asked, vetoable: true })
    : fail('vetoable is written and is not true')
}

const CUT_SOURCES = [
  'output-budget',
  'buffer-budget',
  'stream-broken',
] as const satisfies readonly LoopCutSource[]
const DROPPED_CONTENT = ['text', 'thinking', 'voice'] as const

function droppedBlock(value: unknown): Read<LoopDroppedBlock> {
  if (!isPlain(value)) return fail('a dropped block is not an object')
  if (value['kind'] === 'tool-call') {
    const read = fields(value, ['kind', 'name'], 'a dropped block')
    if (!('ok' in read)) return read
    const { name } = value
    return typeof name === 'string' && name !== ''
      ? succeed({ kind: 'tool-call', name })
      : fail('a dropped tool call has no name')
  }
  const read = fields(value, ['kind'], 'a dropped block')
  if (!('ok' in read)) return read
  const kind = oneOf(value['kind'], DROPPED_CONTENT, 'a dropped block')
  return 'ok' in kind ? succeed({ kind: kind.ok }) : kind
}

function handedOffAnswer(value: Plain): Read<LoopAnswer> {
  const read = fields(value, ['kind', 'consumption', 'diagnostic'], 'the answer')
  if (!('ok' in read)) return read
  const consumption = identity(decodeConsumptionId, value['consumption'], 'the consumption')
  if (!('ok' in consumption)) return consumption
  const { diagnostic } = value
  return typeof diagnostic === 'string'
    ? succeed({ kind: 'handed-off', consumption: consumption.ok, diagnostic })
    : fail('the diagnostic is not text')
}

function truncatedAnswer(value: Plain): Read<LoopAnswer> {
  const keys = ['kind', 'consumption', 'source', 'dropped', 'nothingKept']
  const read = fields(value, keys, 'the answer')
  if (!('ok' in read)) return read
  const consumption = identity(decodeConsumptionId, value['consumption'], 'the consumption')
  if (!('ok' in consumption)) return consumption
  const source = oneOf(value['source'], CUT_SOURCES, 'the truncation')
  if (!('ok' in source)) return source
  const dropped = each(value['dropped'], droppedBlock, 'the list of dropped blocks')
  if (!('ok' in dropped)) return dropped
  const nothingKept = value['nothingKept']
  if (nothingKept !== undefined && nothingKept !== true)
    return fail('that nothing was kept is said by true alone')
  return succeed({
    kind: 'truncated',
    consumption: consumption.ok,
    source: source.ok,
    dropped: dropped.ok,
    ...(nothingKept === undefined ? {} : { nothingKept }),
  })
}

function answer(value: unknown): Read<LoopAnswer> {
  if (!isPlain(value)) return fail('the answer is not an object')
  if (value['kind'] === 'slots') {
    const read = fields(value, ['kind'], 'the answer')
    return 'ok' in read ? succeed({ kind: 'slots' }) : read
  }
  if (value['kind'] === 'received') {
    const read = fields(value, ['kind', 'consumption'], 'the answer')
    if (!('ok' in read)) return read
    const consumption = identity(decodeConsumptionId, value['consumption'], 'the consumption')
    return 'ok' in consumption
      ? succeed({ kind: 'received', consumption: consumption.ok })
      : consumption
  }
  if (value['kind'] === 'failed') {
    const read = fields(value, ['kind', 'consumption', 'cause', 'diagnostic'], 'the answer')
    if (!('ok' in read)) return read
    const given = value['consumption']
    const consumption =
      given === null ? succeed(null) : identity(decodeConsumptionId, given, 'the consumption')
    if (!('ok' in consumption)) return consumption
    const { diagnostic } = value
    if (typeof diagnostic !== 'string') return fail('the diagnostic is not text')
    const caused = isPlain(value['cause'])
      ? cause(value['cause'], [])
      : fail('the cause is not an object')
    if (!('ok' in caused)) return caused
    return succeed({ kind: 'failed', consumption: consumption.ok, cause: caused.ok, diagnostic })
  }
  if (value['kind'] === 'truncated') return truncatedAnswer(value)
  if (value['kind'] === 'handed-off') return handedOffAnswer(value)
  if (value['kind'] === 'rejected') {
    const read = fields(value, ['kind', 'consumption', 'reason'], 'the answer')
    if (!('ok' in read)) return read
    const consumption = identity(decodeConsumptionId, value['consumption'], 'the consumption')
    if (!('ok' in consumption)) return consumption
    const reason = value['reason']
    return typeof reason === 'string'
      ? succeed({ kind: 'rejected', consumption: consumption.ok, reason })
      : fail('the reason is not text')
  }
  const read = fields(value, ['kind', 'value'], 'the answer')
  if (!('ok' in read)) return read
  if (value['kind'] !== 'inline') return fail('the answer is unknown')
  const inline = data(value['value'], 'the answer')
  return 'ok' in inline ? succeed({ kind: 'inline', value: inline.ok }) : inline
}

function compactionTask(value: unknown): Read<LoopCompactionTask> {
  const read = fields(value, ['task', 'consumption', 'consumer'], 'the compaction task')
  if (!('ok' in read)) return read
  const named = fields(read.ok['task'], ['authority', 'task', 'requestDigest'], 'the task')
  if (!('ok' in named)) return named
  const authority = text(named.ok['authority'], 'the authority')
  const task = identity(decodeCompactionTaskId, named.ok['task'], 'the task')
  const requestDigest = text(named.ok['requestDigest'], 'the request digest')
  const consumption = identity(decodeConsumptionId, read.ok['consumption'], 'the consumption')
  const consumer = fields(
    read.ok['consumer'],
    ['owner', 'work', 'position', 'purpose'],
    'the consumer',
  )
  if (!('ok' in authority)) return authority
  if (!('ok' in task)) return task
  if (!('ok' in requestDigest)) return requestDigest
  if (!('ok' in consumption)) return consumption
  if (!('ok' in consumer)) return consumer
  const [owner, work, position, purpose] = ['owner', 'work', 'position', 'purpose'].map(
    key => consumer.ok[key],
  )
  if (
    typeof owner !== 'string' ||
    typeof work !== 'string' ||
    typeof position !== 'string' ||
    typeof purpose !== 'string'
  )
    return fail('the consumer is not text')
  return succeed({
    task: { authority: authority.ok, task: task.ok, requestDigest: requestDigest.ok },
    consumption: consumption.ok,
    consumer: { owner, work, position, purpose },
  })
}

type Decode = (entry: Plain, call: number) => Read<LoopRecordEntry>

const CALLS: Readonly<Record<string, readonly [readonly string[], Decode]>> = {
  'truncation-reminded': [[], (_entry, call) => succeed({ kind: 'truncation-reminded', call })],
  'again-reminded': [[], (_entry, call) => succeed({ kind: 'again-reminded', call })],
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
      const aimed = target(entry['target'], 'asked')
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
      const aimed = target(entry['target'], 'issued')
      if (!('ok' in aimed)) return aimed
      const issued = aimed.ok as LoopIssueTarget | LoopFinishTarget
      return succeed({ kind: 'issued', call, target: issued })
    },
  ],
  blocked: [
    ['target', 'by', 'reason'],
    (entry, call) => {
      const aimed = target(entry['target'], 'blocked')
      if (!('ok' in aimed)) return aimed
      const by = text(entry['by'], 'the blocker')
      if (!('ok' in by)) return by
      const reason = entry['reason']
      if (typeof reason !== 'string') return fail('the reason is not text')
      const effect = aimed.ok as LoopIssueTarget | LoopReadTarget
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
  withdrawing: [
    ['of'],
    (entry, call) => {
      const of = whole(entry['of'], 1, 'the withdrawn call')
      return 'ok' in of ? succeed({ kind: 'withdrawing', call, of: of.ok }) : of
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
  'compaction-needed': [
    ['preparation'],
    (entry, call) => {
      const preparation = judgeNeededCompaction(entry['preparation'])
      return 'ok' in preparation
        ? succeed({ kind: 'compaction-needed', call, preparation: preparation.ok })
        : fail('the preparation is not one that needs compaction')
    },
  ],
  compacting: [
    ['task'],
    (entry, call) => {
      const task = compactionTask(entry['task'])
      return 'ok' in task ? succeed({ kind: 'compacting', call, task: task.ok }) : task
    },
  ],
  compacted: [
    ['transition'],
    (entry, call) => {
      const transition = judgeEvidence(entry['transition'])
      return 'ok' in transition
        ? succeed({ kind: 'compacted', call, transition: transition.ok })
        : fail('the transition is not evidence')
    },
  ],
  voided: [
    ['action', 'cause', 'again', 'basis'],
    (entry, call) => {
      const action = actionOrNull(entry['action'])
      if (!('ok' in action)) return action
      if (action.ok === null) return fail('the voided intent names no action')
      const cause = oneOf(entry['cause'], ['not-accepted', 'lost'] as const, 'the void cause')
      if (!('ok' in cause)) return cause
      const again = actionOrNull(entry['again'])
      if (!('ok' in again)) return again
      const basis = judgeEvidence(entry['basis'])
      if (!('ok' in basis)) return fail('the basis of the void is not evidence')
      const voided = { call, action: action.ok, cause: cause.ok, again: again.ok, basis: basis.ok }
      return succeed({ kind: 'voided', ...voided })
    },
  ],
  'live-ended': [[], (_, call) => succeed({ kind: 'live-ended', call })],
  stopping: [
    ['action'],
    (entry, call) => {
      const action = identity(decodeActionId, entry['action'], 'the action')
      return 'ok' in action ? succeed({ kind: 'stopping', call, action: action.ok }) : action
    },
  ],
  custody: [
    ['action', 'why'],
    (entry, call) => {
      const action = actionOrNull(entry['action'])
      if (!('ok' in action)) return action
      const why = oneOf(entry['why'], ['background', 'cancel'] as const, 'the custody reason')
      if (!('ok' in why)) return why
      return succeed({ kind: 'custody', call, action: action.ok, why: why.ok })
    },
  ],
  judged: [
    ['action', 'verdict'],
    (entry, call) => {
      const action = identity(decodeActionId, entry['action'], 'the action')
      if (!('ok' in action)) return action
      const given = verdict(entry['verdict'])
      if (!('ok' in given)) return given
      return succeed({ kind: 'judged', call, action: action.ok, verdict: given.ok })
    },
  ],
  'nested-asked': [
    ['parent', 'ordinal', 'request'],
    (entry, call) => {
      const at = position(entry)
      if (!('ok' in at)) return at
      const request = data(entry['request'], 'the nested request')
      return 'ok' in request
        ? succeed({ kind: 'nested-asked', call, ...at.ok, request: request.ok })
        : request
    },
  ],
  'nested-judged': [
    ['parent', 'ordinal', 'verdict'],
    (entry, call) => {
      const at = position(entry)
      if (!('ok' in at)) return at
      const given = verdict(entry['verdict'])
      return 'ok' in given
        ? succeed({ kind: 'nested-judged', call, ...at.ok, verdict: given.ok })
        : given
    },
  ],
  'member-asked': [
    ['action', 'use', 'request'],
    (entry, call) => {
      const action = identity(decodeActionId, entry['action'], 'the action')
      if (!('ok' in action)) return action
      const use = oneOf(entry['use'], ['run', 'judge'] as const, 'what the member asks for')
      if (!('ok' in use)) return use
      const request = data(entry['request'], 'what the member has done')
      if (!('ok' in request)) return request
      const asked = { call, action: action.ok, use: use.ok, request: request.ok }
      return succeed({ kind: 'member-asked', ...asked })
    },
  ],
  sent: [
    ['action', 'untilMs'],
    (entry, call) => {
      const action = identity(decodeActionId, entry['action'], 'the action')
      if (!('ok' in action)) return action
      const sent = { kind: 'sent', call, action: action.ok } as const
      if (entry['untilMs'] === undefined) return succeed(sent)
      const untilMs = whole(entry['untilMs'], 0, 'when it is taken back')
      return 'ok' in untilMs ? succeed({ ...sent, untilMs: untilMs.ok }) : untilMs
    },
  ],
  slot: [
    ['action', 'slot'],
    (entry, call) => {
      const action = identity(decodeActionId, entry['action'], 'the action')
      if (!('ok' in action)) return action
      const filled = slot(entry['slot'])
      if (!('ok' in filled)) return filled
      return succeed({ kind: 'slot', call, action: action.ok, slot: filled.ok })
    },
  ],
  said: [
    ['action'],
    (entry, call) => {
      const action = identity(decodeActionId, entry['action'], 'the action')
      return 'ok' in action ? succeed({ kind: 'said', call, action: action.ok }) : action
    },
  ],
}

function position(entry: Plain): Read<Readonly<{ parent: ActionId; ordinal: number }>> {
  const parent = identity(decodeActionId, entry['parent'], 'the parent')
  if (!('ok' in parent)) return parent
  const ordinal = whole(entry['ordinal'], 0, 'the ordinal')
  return 'ok' in ordinal ? succeed({ parent: parent.ok, ordinal: ordinal.ok }) : ordinal
}

function verdict(value: unknown): Read<LoopVerdict> {
  if (!isPlain(value)) return fail('the verdict is not an object')
  if (value['kind'] === 'allowed') {
    const read = fields(value, ['kind', 'concurrent', 'request', 'admission'], 'the verdict')
    if (!('ok' in read)) return read
    const { concurrent } = read.ok
    if (typeof concurrent !== 'boolean') return fail('the concurrency is not a boolean')
    const admission = admissionAnswer(read.ok['admission'])
    if (!('ok' in admission)) return admission
    const kept = read.ok['request'] === null ? succeed(null) : judgeEvidence(read.ok['request'])
    if (!('ok' in kept)) return fail('the allowed request is not evidence')
    return succeed({ kind: 'allowed', concurrent, request: kept.ok, admission: admission.ok })
  }
  if (value['kind'] !== 'denied') return fail('the verdict is unknown')
  const read = fields(value, ['kind', 'by', 'reason', 'category', 'admission'], 'the verdict')
  if (!('ok' in read)) return read
  const admission =
    read.ok['admission'] === null ? succeed(null) : admissionAnswer(read.ok['admission'])
  if (!('ok' in admission)) return admission
  const by = text(read.ok['by'], 'the denier')
  if (!('ok' in by)) return by
  const reason = read.ok['reason']
  if (typeof reason !== 'string') return fail('the reason is not text')
  const raw = read.ok['category']
  const category = raw === null ? succeed(null) : oneOf(raw, DENIALS, 'the denial category')
  if (!('ok' in category)) return category
  return succeed({
    kind: 'denied',
    by: by.ok,
    reason,
    category: category.ok,
    admission: admission.ok,
  })
}

function admissionAnswer(value: unknown): Read<LoopAdmissionAnswer> {
  const read = fields(value, ['evidence', 'notice', 'releaseTarget'], 'the admission answer')
  if (!('ok' in read)) return read
  const evidence = judgeEvidence(read.ok['evidence'])
  if (!('ok' in evidence)) return fail('the admission evidence is not evidence')
  const notice = read.ok['notice']
  if (notice !== null && typeof notice !== 'string') return fail('the notice is not text')
  const releaseTarget = read.ok['releaseTarget']
  if (releaseTarget !== undefined && (typeof releaseTarget !== 'string' || !releaseTarget))
    return fail('the released target is not a fingerprint')
  return succeed({
    evidence: evidence.ok,
    notice,
    ...(releaseTarget === undefined ? {} : { releaseTarget }),
  })
}

function slot(value: unknown): Read<LoopSlot> {
  if (!isPlain(value)) return fail('the slot is not an object')
  const kind = oneOf(
    value['kind'],
    ['received', 'background', 'denied', 'refused'] as const,
    'the slot',
  )
  if (!('ok' in kind)) return kind
  if (kind.ok === 'received') {
    const read = fields(value, ['kind', 'consumption'], 'the slot')
    if (!('ok' in read)) return read
    const consumption = identity(decodeConsumptionId, value['consumption'], 'the consumption')
    return 'ok' in consumption
      ? succeed({ kind: 'received', consumption: consumption.ok })
      : consumption
  }
  if (kind.ok === 'refused') {
    const read = fields(value, ['kind', 'reason'], 'the slot')
    if (!('ok' in read)) return read
    const reason = read.ok['reason']
    return typeof reason === 'string'
      ? succeed({ kind: 'refused', reason })
      : fail('the reason is not text')
  }
  const read = fields(value, ['kind'], 'the slot')
  return 'ok' in read ? succeed({ kind: kind.ok }) : read
}

const CARD_OPENED: readonly [readonly string[], Decode] = [
  ['action', 'point', 'passage', 'round', 'request'],
  (entry, call) => {
    const action = actionOrNull(entry['action'])
    if (!('ok' in action)) return action
    const point = text(entry['point'], 'the point')
    if (!('ok' in point)) return point
    const passage = identity(decodePassageId, entry['passage'], 'the passage')
    if (!('ok' in passage)) return passage
    const round = identity(decodeCardRoundId, entry['round'], 'the round')
    if (!('ok' in round)) return round
    const request = data(entry['request'], 'the card request')
    if (!('ok' in request)) return request
    return succeed({
      kind: 'card-opened',
      call,
      action: action.ok,
      point: point.ok,
      passage: passage.ok,
      round: round.ok,
      request: request.ok,
    })
  },
]

const CARD_FIELDS: Readonly<Record<string, readonly string[]>> = {
  'card-presented': ['kind', 'round', 'cards'],
  'card-answered': ['kind', 'round', 'answer'],
  'card-closed': ['kind', 'round', 'why', 'control'],
}

function cardRound(value: Plain): Read<LoopRecordEntry> {
  const kind = value['kind'] as string
  const read = fields(value, CARD_FIELDS[kind] ?? [], 'the entry')
  if (!('ok' in read)) return read
  const round = identity(decodeCardRoundId, value['round'], 'the round')
  if (!('ok' in round)) return round
  if (kind === 'card-presented') {
    const listed = value['cards']
    if (!Array.isArray(listed)) return fail('the cards are not a list')
    const cards: DurableEvidence[] = []
    for (const item of listed) {
      const card = judgeEvidence(item)
      if (!('ok' in card)) return fail('a card is not evidence')
      cards.push(card.ok)
    }
    return succeed({ kind, round: round.ok, cards })
  }
  if (kind === 'card-answered') {
    const given = data(value['answer'], 'the card answer')
    return 'ok' in given ? succeed({ kind, round: round.ok, answer: given.ok }) : given
  }
  const why = oneOf(value['why'], LOOP_CARD_CLOSINGS, 'the closing')
  if (!('ok' in why)) return why
  if (why.ok !== 'released')
    return 'control' in value
      ? fail('only a released card names a control')
      : succeed({ kind: 'card-closed', round: round.ok, why: why.ok })
  const control = identity(decodeAgentOperationId, value['control'], 'the control')
  return 'ok' in control
    ? succeed({ kind: 'card-closed', round: round.ok, why: why.ok, control: control.ok })
    : control
}

function agentPoint(value: unknown): Read<AgentPoint> {
  return oneOf(value, AGENT_POINTS, 'the point')
}

const AGENT: Readonly<Record<string, readonly [readonly string[], Decode]>> = {
  'agent-pass': [
    ['point', 'chain', 'action'],
    (entry, call) => {
      const point = agentPoint(entry['point'])
      if (!('ok' in point)) return point
      const chain = entry['chain']
      if (!Array.isArray(chain) || !chain.every(item => 'ok' in text(item, 'a member')))
        return fail('the chain is not a list of members')
      const action = actionOrNull(entry['action'])
      if (!('ok' in action)) return action
      const opened = { point: point.ok, action: action.ok, chain: chain as string[] }
      return succeed({ kind: 'agent-pass', call, ...opened })
    },
  ],
  'agent-member': [
    ['point', 'index', 'conclusion', 'action'],
    (entry, call) => {
      const point = agentPoint(entry['point'])
      if (!('ok' in point)) return point
      const index = whole(entry['index'], 0, 'the member index')
      if (!('ok' in index)) return index
      const conclusion = data(entry['conclusion'], 'the conclusion')
      if (!('ok' in conclusion)) return conclusion
      const action = actionOrNull(entry['action'])
      if (!('ok' in action)) return action
      return succeed({
        kind: 'agent-member',
        call,
        point: point.ok,
        action: action.ok,
        index: index.ok,
        conclusion: conclusion.ok,
      })
    },
  ],
  'agent-passed': [
    ['point', 'outcome', 'effect', 'action'],
    (entry, call) => {
      const point = agentPoint(entry['point'])
      if (!('ok' in point)) return point
      const ended = oneOf(entry['outcome'], ['go', 'veto'] as const, 'the pass outcome')
      if (!('ok' in ended)) return ended
      const effect = data(entry['effect'], 'the pass effect')
      if (!('ok' in effect)) return effect
      const action = actionOrNull(entry['action'])
      if (!('ok' in action)) return action
      return succeed({
        kind: 'agent-passed',
        call,
        point: point.ok,
        action: action.ok,
        outcome: ended.ok,
        effect: effect.ok,
      })
    },
  ],
  reminded: [
    ['point', 'index', 'action'],
    (entry, call) => {
      const point = text(entry['point'], 'the point')
      if (!('ok' in point)) return point
      const index = whole(entry['index'], 0, 'the member index')
      if (!('ok' in index)) return index
      const action = actionOrNull(entry['action'])
      if (!('ok' in action)) return action
      return succeed({
        kind: 'reminded',
        call,
        point: point.ok,
        action: action.ok,
        index: index.ok,
      })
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
  if (kind === 'card-presented' || kind === 'card-answered' || kind === 'card-closed')
    return cardRound(value)
  if (kind === 'finished') {
    const read = fields(value, ['kind', 'outcome', 'standing'], 'the entry')
    if (!('ok' in read)) return read
    const ends = outcome(value['outcome'], ['complete', 'cancelled', 'fail'])
    if (!('ok' in ends)) return ends
    const standing = finalStanding(value['standing'])
    return 'ok' in standing
      ? succeed({ kind: 'finished', outcome: ends.ok, standing: standing.ok })
      : standing
  }
  const agent =
    kind === 'card-opened' ? CARD_OPENED : typeof kind === 'string' ? AGENT[kind] : undefined
  const known = agent ?? (typeof kind === 'string' ? CALLS[kind] : undefined)
  if (known === undefined) return fail('the entry is of an unknown kind')
  const [keys, decode] = known
  const read = fields(value, ['kind', 'call', ...keys], 'the entry')
  if (!('ok' in read)) return read
  const call = whole(value['call'], agent === undefined ? 1 : 0, 'the call')
  return 'ok' in call ? decode(read.ok, call.ok) : call
}
