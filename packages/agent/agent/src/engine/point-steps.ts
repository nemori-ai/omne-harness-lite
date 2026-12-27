import type { ContentBlock } from '@omne-harness/content-block'
import {
  judgeCardDraft,
  judgeInjectedReminder,
  pointObjectProblem,
  type DecisionCardDraft,
  type EnabledExtension,
  type ExtensionInvocationResult,
  type LoopCall,
  type LoopData,
  type LoopPointConclusion,
  type LoopPointDeclaration,
  type LoopPointInput,
  type LoopPointObject,
  type LoopPointOutput,
  type LoopPointPassage,
  type LoopPointPosition,
  type LoopRecordEntry,
  type LoopRecordRead,
  type PassageId,
} from '@omne-harness/agent-contract'
import { canonical } from '../canonical.ts'
import { callId } from '../extension-chain.ts'
import { plainData } from './card-steps.ts'
import type { LoopDrive, Step } from './drive.ts'
import { conflictOf, distinct, type MemberCards } from './passes.ts'
import { loopAction } from './requests.ts'

// A pass at a point the loop declares is a call of the decider: its chain is read once as it opens, its members conclude in order, and the reduction is its answer.

type Member = EnabledExtension<LoopPointPosition> & Readonly<{ source?: 'tenant' | 'system' }>
type OpenPass = Extract<LoopCall, { kind: 'pass' }>
type Asks = Readonly<{ asks: DecisionCardDraft; passage: PassageId }>
type Concluded = LoopPointConclusion | Asks | 'unresolved'
type Outcome =
  | Readonly<{ output: LoopPointOutput; error?: string }>
  | Readonly<{ asks: DecisionCardDraft }>

const POWER_OUTPUTS = {
  observe: ['observed'],
  rewrite: ['observed', 'inject', 'rewrite'],
  veto: ['observed', 'inject', 'rewrite', 'veto', 'ask'],
} as const

const isObject = (value: unknown): value is LoopPointObject =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

function withoutPath(value: unknown, path: readonly string[]): unknown {
  const [head, ...rest] = path
  if (head === undefined || !isObject(value)) return value
  return Object.fromEntries(
    Object.entries(value).flatMap(([key, child]): [string, unknown][] => {
      if (key !== head) return [[key, child]]
      return rest.length === 0 ? [] : [[key, withoutPath(child, rest)]]
    }),
  )
}

const objectAfter = (object: LoopPointObject, earlier: readonly LoopPointConclusion[]) =>
  earlier.reduce<LoopPointObject>(
    (current, item) => (item.output.kind === 'rewrite' ? item.output.subject : current),
    object,
  )

/** The answer the decider hears: the first veto, or the object as the chain left it. */
function answerOf(object: LoopPointObject, conclusions: readonly LoopPointConclusion[]): LoopData {
  const veto = conclusions.find(item => item.output.kind === 'veto')?.output
  if (veto?.kind === 'veto') return { veto: veto.reason }
  return { object: objectAfter(object, conclusions) as LoopData }
}

/** What a member may do at this point: what the point allows, within the member's power. */
const mayOutput = (point: LoopPointDeclaration, member: Member, kind: string): boolean =>
  (kind === 'observed' || (point.allows as readonly string[]).includes(kind)) &&
  (POWER_OUTPUTS[member.declaration.power] as readonly string[]).includes(kind)

/** The conclusion of a member whose own output does not stand, by the policy it declares. */
function failedOutput(point: LoopPointDeclaration, member: Member, error: string): LoopPointOutput {
  const policy = member.declaration.onError ?? 'treat_as_veto'
  return point.side === 'before' && mayOutput(point, member, 'veto') && policy === 'treat_as_veto'
    ? { kind: 'veto', reason: error }
    : { kind: 'observed' }
}

function outputOf(
  point: LoopPointDeclaration,
  member: Member,
  object: LoopPointObject,
  value: unknown,
): LoopPointOutput | string {
  if (!isObject(value) || typeof value['kind'] !== 'string') return 'bad_output: not an output'
  const kind = value['kind']
  if (!mayOutput(point, member, kind))
    return `bad_output: ${kind} is not what this member may answer at ${point.name}`
  switch (kind) {
    case 'observed':
      return { kind: 'observed' }
    case 'inject': {
      const message = judgeInjectedReminder(value['message'])
      return message === null
        ? 'bad_output: an injected message is a system reminder'
        : { kind, message }
    }
    case 'rewrite': {
      const subject = value['subject']
      const kept = (each: unknown) => canonical(point.rewritable.reduce(withoutPath, each))
      return isObject(subject) && kept(subject) === kept(object)
        ? { kind: 'rewrite', subject }
        : 'bad_output: the rewrite changes what the point does not let change'
    }
    case 'veto': {
      const reason = value['reason']
      return typeof reason === 'string' && reason !== ''
        ? { kind, reason }
        : 'bad_output: a veto says why'
    }
    default:
      return `bad_output: ${kind} is not presented at a loop point yet`
  }
}

// A member may ask a person where the point allows it; the card is judged as at Agent's points.
function askOf(
  point: LoopPointDeclaration,
  member: Member,
  value: unknown,
): DecisionCardDraft | string | null {
  if (!isObject(value) || value['kind'] !== 'ask') return null
  if (!mayOutput(point, member, 'ask'))
    return `bad_output: ask is not what this member may answer at ${point.name}`
  return judgeCardDraft(value['card']) ?? 'bad_output: the card is not one a person can answer'
}

function concluded(
  point: LoopPointDeclaration,
  member: Member,
  object: LoopPointObject,
  result: ExtensionInvocationResult,
  replay: boolean,
): Outcome | 'unresolved' {
  const failed = (error: string) => ({ output: failedOutput(point, member, error), error })
  switch (result.kind) {
    case 'output': {
      const asked = askOf(point, member, result.value)
      if (asked !== null) return typeof asked === 'string' ? failed(asked) : { asks: asked }
      const output = outputOf(point, member, object, result.value)
      return typeof output === 'string' ? failed(output) : { output }
    }
    case 'errored':
      return failed(
        result.classification === undefined || result.classification === 'ordinary'
          ? result.error
          : `${result.classification}: ${result.error}`,
      )
    case 'replayInconsistent':
      return failed('replayInconsistent')
    case 'act':
      return failed('bad_output: nothing is done for this extension here')
    case 'notStartedUnavailable': {
      if (replay) return 'unresolved'
      const vetoes =
        member.declaration.unavailability === 'veto' &&
        point.side === 'before' &&
        mayOutput(point, member, 'veto')
      const output = vetoes
        ? { kind: 'veto' as const, reason: 'unavailable' }
        : { kind: 'observed' as const }
      return { output, error: 'unavailable' }
    }
    case 'controlUnavailable':
    case 'invocationUnresolved':
      return 'unresolved'
  }
}

export class PointSteps<P, B extends ContentBlock> {
  private readonly host: LoopDrive<P, B>

  constructor(host: LoopDrive<P, B>) {
    this.host = host
  }

  /** The decider names a point: it must be declared and the object fit it; the chain is read once and the pass opened. */
  async open(read: LoopRecordRead, call: number, name: string, object: LoopData): Promise<Step> {
    const { loop } = this.host
    const point = loop.points.find(each => each.name === name)
    const asked = `call ${call}: extend(${name})`
    if (point === undefined)
      return this.host.halt('invariant', `${asked}: the loop declares no such point`)
    const problem = await pointObjectProblem(point, object)
    if (problem !== null) return this.host.halt('invariant', `${asked}: ${problem}`)
    const at = { ...this.host.at(), point: point.position }
    const { enabledExtensions, systemExtensions } = this.host.deps
    const tenant =
      enabledExtensions?.readPoint === undefined ? null : await enabledExtensions.readPoint(at)
    if (tenant !== null && 'failure' in tenant) return this.host.unless(tenant.failure)
    const system = systemExtensions === undefined ? null : await systemExtensions.readPoint(at)
    if (system !== null && 'failure' in system) return this.host.unless(system.failure)
    const chain = distinct([
      ...(tenant?.ok.members ?? []).map(member => ({ source: 'tenant' as const, ...member })),
      ...(system?.ok ?? []).map(member => ({ source: 'system' as const, ...member })),
    ]).map(member => JSON.stringify(member))
    const opened: LoopRecordEntry = { kind: 'pass-opened', call, point: name, object, chain }
    if (chain.length > 0) this.host.passes.opened(`loop/${call}`)
    const answer = { object } as const
    return this.host.commit(read, call, 'pass-open', {
      append:
        chain.length > 0
          ? [opened]
          : [opened, { kind: 'fed', call, answer: { kind: 'inline', value: answer } }],
    })
  }

  async next(read: LoopRecordRead, pass: OpenPass): Promise<Step> {
    const { call } = pass
    const point = this.host.loop.points.find(each => each.name === pass.point)
    const { object } = pass
    if (point === undefined || !isObject(object))
      throw new TypeError(`call ${call} passes ${pass.point}, which the adopted loop does not hold`)
    const members = pass.chain.map(item => JSON.parse(item) as Member)
    const earlier = read.entries.flatMap(entry =>
      entry.kind === 'member' && entry.call === call
        ? [entry.conclusion as unknown as LoopPointConclusion]
        : [],
    )
    return this.host.passes.next(
      read,
      {
        key: `loop/${call}`,
        call,
        phase: 'pass',
        place: ordinal => ({ call, action: null, point: `${pass.point}/${ordinal}` }),
        conclude: (ordinal, fresh, asked) =>
          this.conclude(call, point, members, ordinal, object, earlier, fresh, asked),
        askOf: concluded =>
          concluded !== 'unresolved' && 'asks' in concluded
            ? {
                card: concluded.asks,
                passage: concluded.passage,
                ask: plainData({ asks: concluded.asks, passage: concluded.passage }),
              }
            : null,
        read: async concluded =>
          concluded === 'unresolved' || 'asks' in concluded
            ? { kind: 'pending' }
            : { kind: 'concluded', conclusion: concluded },
        ends: all => all.length === members.length || all.some(item => item.output.kind === 'veto'),
        entries: (index, conclusion, all, last) => {
          const member: LoopRecordEntry = {
            kind: 'member',
            call,
            index,
            conclusion: JSON.parse(JSON.stringify(conclusion)) as LoopData,
          }
          if (!last) return [member]
          const answer = answerOf(object, all)
          return [member, { kind: 'fed', call, answer: { kind: 'inline', value: answer } }]
        },
        waits: (view, ordinal) => {
          const now = view.calls[call - 1]
          return now?.kind === 'pass' && !now.fed && now.members === ordinal
        },
      },
      earlier,
    )
  }

  private async conclude(
    call: number,
    point: LoopPointDeclaration,
    members: readonly Member[],
    ordinal: number,
    object: LoopPointObject,
    earlier: readonly LoopPointConclusion[],
    fresh: boolean,
    asked: MemberCards,
  ): Promise<Concluded> {
    const member = members[ordinal]
    if (member === undefined)
      throw new TypeError(`the chain of call ${call} has no member ${ordinal}`)
    const id: PassageId = callId(`${loopAction(call)}/${point.name}`, null, ordinal)
    const said = (outcome: Readonly<{ output: LoopPointOutput; error?: string }>) => ({
      passage: id,
      extension: member.declaration.name,
      implementation: member.implementation,
      ...outcome,
    })
    const conflict = conflictOf(members, ordinal)
    if (conflict !== null)
      return said({ output: failedOutput(point, member, conflict), error: conflict })
    const { declaration, implementation } = member
    const { position } = declaration
    const passage: LoopPointPassage = { id, position, ordinal, declaration, implementation }
    const replay = !fresh || asked.rounds.length > 0
    if (asked.given !== null) {
      const given = concluded(point, member, objectAfter(object, earlier), asked.given, replay)
      return given === 'unresolved' || 'asks' in given ? 'unresolved' : said(given)
    }
    const owner =
      member.source === 'system' ? this.host.deps.systemExtensions : this.host.deps.extensions
    const resolved = await owner?.resolve({ ...this.host.access, passage })
    const subject = objectAfter(object, earlier)
    const input: LoopPointInput = {
      position,
      subject,
      earlier,
      execution: this.host.execution,
      passage: id,
    }
    const mode = replay
      ? ({
          kind: 'replay',
          binding: { passage: id, rounds: asked.rounds, control: 'valid' },
        } as const)
      : ({ kind: 'fresh' } as const)
    const result: ExtensionInvocationResult =
      resolved === undefined || 'failure' in resolved
        ? { kind: 'notStartedUnavailable' }
        : await resolved.ok.invoke(input, this.host.signal, mode)
    const outcome = concluded(point, member, subject, result, replay)
    if (outcome === 'unresolved') return outcome
    return 'asks' in outcome ? { asks: outcome.asks, passage: id } : said(outcome)
  }
}
