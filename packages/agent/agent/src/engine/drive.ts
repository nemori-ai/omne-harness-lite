import type { BlockId, ContentBlock } from '@omne-harness/content-block'
import { judgeMessage, type Message } from '@omne-harness/message'
import {
  resolveToolInvocationRef,
  type ToolDelivery,
  type ToolInvokeRequest,
} from '@omne-harness/tool-contract'
import {
  decodeActionId,
  decodeAgentOperationId,
  decodePassageId,
  foldLoopRecord,
  loopObligations,
  type Access,
  type ActionId,
  type ActionToolCall,
  type AgentExecutionId,
  type AgentLoopJournal,
  type Authority,
  type EffectIntent,
  type Failure,
  type LoopData,
  type LoopDefinitions,
  type LoopCall,
  type LoopFailure,
  type LoopJournalCommit,
  type LoopPrograms,
  type LoopRecordEntry,
  type LoopRecordRead,
  type LoopRecordView,
  type PendingCall,
} from '@omne-harness/agent-contract'
import { succeed, type Outcome } from '@omne-harness/operation-result'
import type { AgentDependencies } from '../construction.ts'
import { AGENT_OWNER, agentEvidence, toolConsumption } from '../loop/identities.ts'
import { readToolDeliveryMaterial } from '../tool-receiving-material.ts'
import { wake, type AskedCall } from './replay.ts'
import type { ScriptRequest } from './script.ts'

export type LoopEnginePorts<P> = Readonly<{
  journal: AgentLoopJournal<P>
  definitions: LoopDefinitions<P>
  programs: LoopPrograms<P>
}>

export type LoopEngineDependencies<P, B extends ContentBlock> = Pick<
  AgentDependencies<P, B>,
  'journal' | 'entries' | 'materials' | 'tools' | 'toolRequests' | 'admission' | 'handoff' | 'clock'
> &
  Readonly<{ loops: LoopEnginePorts<P> }>

type Step = 'progress' | 'idle' | 'ended' | Readonly<{ kind: 'lost'; failure: Failure }>
type Committed = Step | 'changed'
type Commit = Partial<Pick<LoopJournalCommit<unknown>, 'append' | 'events' | 'effects' | 'caller'>>

const WAKE_INTERVAL_MS = 5_000

function minted<T>(outcome: Outcome<T, unknown>, text: string): T {
  if ('failure' in outcome) throw new TypeError(`the loop engine minted ${text}, which was refused`)
  return outcome.ok
}

const isAskedEnd = (call: LoopCall): boolean =>
  call.kind === 'issued' &&
  !call.fed &&
  call.target.kind === 'finish' &&
  call.target.outcome.kind === 'complete'

export const loopAction = (call: number): ActionId =>
  minted(decodeActionId(`loop-call-${call}`), `loop-call-${call}`)

type JsonTree = ActionToolCall['arguments']

function treeOf(value: LoopData): JsonTree {
  if (value === null) return { kind: 'null' }
  if (typeof value === 'boolean') return { kind: 'boolean', value }
  if (typeof value === 'string') return { kind: 'string', value }
  if (typeof value === 'number') return { kind: 'number', lexeme: JSON.stringify(value) }
  if (Array.isArray(value)) return { kind: 'array', items: value.map(treeOf) }
  return {
    kind: 'object',
    entries: Object.entries(value).map(([key, item]) => ({ key, value: treeOf(item) })),
  }
}

const textOf = (message: Message): string =>
  message.blocks.flatMap(block => (block.kind === 'text' ? [block.text] : [])).join('\n')

function toolAnswer(delivery: Extract<ToolDelivery<ContentBlock>, { kind: 'result' }>): LoopData {
  const text = delivery.value.content
    .flatMap(block => (block.kind === 'text' ? [block.text] : []))
    .join('\n')
  const { data } = delivery.value
  return {
    ok: delivery.terminal.kind === 'completed',
    text: delivery.terminal.kind === 'failed' ? `${text}\n${delivery.terminal.diagnostic}` : text,
    data: data.kind === 'json' ? (data.value as LoopData) : null,
  }
}

export type DriveFor<P> = Readonly<{
  access: Access<P>
  execution: AgentExecutionId
  authority: Authority
  source: string
}>

export class LoopDrive<P, B extends ContentBlock> {
  private readonly prepared = new Map<ActionId, ToolInvokeRequest>()
  private readonly answers = new Map<number, LoopData>()
  private readonly deps: LoopEngineDependencies<P, B>
  private readonly access: Access<P>
  private readonly execution: AgentExecutionId
  private readonly authority: Authority
  private readonly source: string
  private stopped: LoopFailure | null = null
  private cursor: string | null = null
  private poked: (() => void) | null = null

  constructor(deps: LoopEngineDependencies<P, B>, of: DriveFor<P>) {
    this.deps = deps
    this.access = of.access
    this.execution = of.execution
    this.authority = of.authority
    this.source = of.source
  }

  poke(): void {
    this.poked?.()
  }

  /** Drives the execution until its record ends or the advance is lost; the failure says why it stopped. */
  async run(signal: AbortSignal): Promise<Failure | null> {
    while (!signal.aborted) {
      const step = await this.step()
      if (step === 'ended') return null
      if (typeof step === 'object') return step.failure
      if (step === 'idle') await this.change(signal)
    }
    return null
  }

  private at = () => ({ ...this.access, execution: this.execution })

  private async step(): Promise<Step> {
    const read = await this.deps.loops.journal.loadLoop(this.at())
    if ('failure' in read) return { kind: 'lost', failure: read.failure }
    const folded = foldLoopRecord(read.ok.entries)
    if (!('ok' in folded))
      throw new TypeError(`the loop record breaks ${folded.failure.rule} at ${folded.failure.at}`)
    const view = folded.ok
    if (view.state.kind !== 'open') return 'ended'
    const owed = view.calls.flatMap(call =>
      call.kind === 'issued' && call.target.kind === 'tool' && !call.fed && !call.held
        ? [{ call: call.call, action: call.target.action }]
        : [],
    )
    const open = new Set(owed.map(item => item.action))
    for (const item of owed) {
      const settled = await this.settle(read.ok, item.call, item.action, open)
      if (settled !== 'idle') return settled
    }
    if (this.stopped !== null)
      return this.end(read.ok, view, { kind: 'fail', failure: this.stopped })
    const asked = view.calls.find(isAskedEnd)
    if (asked !== undefined && loopObligations(view).length === 0)
      return this.close(read.ok, asked.call)
    const answers = await this.answersOf(read.ok.entries)
    if ('failure' in answers) return { kind: 'lost', failure: answers.failure }
    const woke = await wake(this.deps.loops.programs, {
      ...this.at(),
      source: this.source,
      view,
      answers: answers.ok,
    })
    if ('failure' in woke) return { kind: 'lost', failure: woke.failure }
    switch (woke.ok.kind) {
      case 'waiting':
        return 'idle'
      case 'diverged': {
        const stopped = await this.failure('invariant', `call ${woke.ok.call}: ${woke.ok.reason}`)
        if ('failure' in stopped) return { kind: 'lost', failure: stopped.failure }
        this.stopped = stopped.ok
        return 'progress'
      }
      case 'asked':
        return this.perform(read.ok, view, woke.ok.calls[0]!)
    }
  }

  private async perform(
    read: LoopRecordRead,
    view: LoopRecordView,
    asked: AskedCall,
  ): Promise<Step> {
    const { call, request } = asked
    switch (request.kind) {
      case 'take':
        return this.take(read, call)
      case 'tool':
        return this.tool(read, call, request)
      case 'finish':
        return this.end(read, view, { kind: 'complete' }, call, request.reply)
      case 'fail': {
        const failure = await this.failure('exception', request.reason)
        if ('failure' in failure) return { kind: 'lost', failure: failure.failure }
        return this.end(read, view, { kind: 'fail', failure: failure.ok }, call)
      }
    }
  }

  private async take(read: LoopRecordRead, call: number): Promise<Step> {
    const taken = await this.deps.journal.inputs({ ...this.at(), watermark: read.inputWatermark })
    if ('failure' in taken) return { kind: 'lost', failure: taken.failure }
    const { batch, messages } = taken.ok
    if (batch.ordered.length === 0) return 'idle'
    const inputs = messages.map((message, at) => ({
      id: String(batch.ordered[at]),
      text: textOf(message),
    }))
    return this.commit(read, call, 'take', {
      append: [
        { kind: 'taken', call, batch: batch.id },
        { kind: 'fed', call, answer: { kind: 'inline', value: { inputs } } },
      ],
      events: [{ kind: 'input-taken', batch }],
    })
  }

  private async tool(
    read: LoopRecordRead,
    call: number,
    request: Extract<ScriptRequest, { kind: 'tool' }>,
  ): Promise<Step> {
    const action = loopAction(call)
    const target = { kind: 'tool' as const, tool: request.tool, action }
    const blocked = (by: string, reason: string) =>
      this.commit(read, call, 'blocked', {
        append: [
          { kind: 'blocked', call, target, by, reason },
          {
            kind: 'fed',
            call,
            answer: { kind: 'inline', value: { ok: false, blocked: by, text: reason } },
          },
        ],
      })
    const requests = this.deps.toolRequests
    if (requests === undefined)
      return blocked('assembly', 'no trusted Tool request source is assembled')
    const consumer = {
      owner: AGENT_OWNER,
      work: this.execution,
      position: action,
      purpose: 'action' as const,
    }
    const input = {
      ...this.at(),
      action,
      original: {
        kind: 'tool_call' as const,
        id: `loop-call-${call}` as BlockId,
        visibility: { toHuman: false, toModel: false },
        callId: `loop-call-${call}`,
        name: request.tool,
        arguments: treeOf(request.arguments),
      },
      effectiveArguments: JSON.stringify(request.arguments),
      consumer,
    }
    const described = await requests.describe(input)
    if ('failure' in described) return { kind: 'lost', failure: described.failure }
    if (described.ok.kind === 'answered') return blocked('tool-requests', described.ok.text)
    const definition = described.ok.definition.adoption
    const admitted = await this.deps.admission.admit({
      ...input,
      advance: this.authority,
      passage: minted(decodePassageId(`${action}/before_action`), action),
      definition,
      permissions: [],
      decision: null,
    })
    if ('failure' in admitted) return { kind: 'lost', failure: admitted.failure }
    const decision = admitted.ok
    if (decision.kind === 'deny') return blocked('admission', decision.reason)
    if (decision.kind === 'need-decision')
      return blocked('admission', 'the action needs a decision a person makes')
    if (decision.kind !== 'allow') return 'idle'
    const prepared = await requests.prepare({ ...input, definition })
    if ('failure' in prepared) return { kind: 'lost', failure: prepared.failure }
    this.prepared.set(action, prepared.ok)
    const pending: PendingCall = {
      kind: 'tool',
      purpose: 'action',
      association: 'intent',
      action,
      consumption: toolConsumption(this.execution, action),
      position: consumer,
      fixed: agentEvidence(`${this.execution}/${action}/request`, prepared.ok),
    }
    return this.commit(read, call, 'issue', {
      append: [{ kind: 'issued', call, target }],
      effects: [{ action, pending, authority: this.authority }],
    })
  }

  private async settle(
    read: LoopRecordRead,
    call: number,
    action: ActionId,
    open: ReadonlySet<ActionId>,
  ): Promise<Step> {
    const effect = read.effects.find(item => item.action === action)
    if (effect?.pending.kind !== 'tool')
      throw new TypeError(`call ${call} was issued without its tool effect`)
    const pending = effect.pending
    const received = await this.deps.entries.receivedOf({
      ...this.at(),
      consumption: pending.consumption,
    })
    if ('failure' in received) return { kind: 'lost', failure: received.failure }
    const entry = received.ok.find(
      item => item.delivery.producer === 'tool' && item.delivery.key.kind === 'result',
    )
    if (entry !== undefined && pending.association === 'associated') {
      const { material: source, ...expected } = entry
      const material = await this.deps.materials.read({ ...this.access, source })
      if ('failure' in material) return { kind: 'lost', failure: material.failure }
      const delivery = readToolDeliveryMaterial(this.access, material.ok, expected)
      if (delivery?.kind !== 'result')
        throw new TypeError(`the result of call ${call} is not readable`)
      const completion = agentEvidence(`${this.execution}/${action}/fed`, entry.consumption)
      const result = {
        producer: {
          kind: 'tool' as const,
          call: minted(resolveToolInvocationRef(pending.reference, this.access.tenant), 'call')
            .call,
        },
        version: delivery.key.result,
        delivery: delivery.delivery,
        source: delivery.source,
      }
      // Session hears the result as the current loop tells it: a producer event, then its processing.
      return this.commit(read, call, 'fed', {
        append: [
          { kind: 'fed', call, answer: { kind: 'received', consumption: entry.consumption } },
        ],
        events: [{ kind: 'producer', result, consumption: entry.consumption }],
        caller: { kind: 'processed', result, consumption: entry.consumption, completion },
      })
    }
    if (pending.association === 'intent') return this.handOver(read, call, effect, open)
    return 'idle'
  }

  private async handOver(
    read: LoopRecordRead,
    call: number,
    effect: EffectIntent,
    open: ReadonlySet<ActionId>,
  ): Promise<Step> {
    const request = this.prepared.get(effect.action)
    if (request === undefined) return 'idle'
    const invoked = await this.deps.tools.invoke({ ...this.access, request })
    if (invoked.kind === 'association-unknown') return 'idle'
    if (invoked.kind === 'rejected')
      return this.commit(read, call, 'rejected', {
        append: [
          {
            kind: 'fed',
            call,
            answer: { kind: 'inline', value: { ok: false, text: JSON.stringify(invoked.failure) } },
          },
        ],
      })
    const pending = effect.pending
    if (pending.kind !== 'tool') throw new TypeError(`call ${call} hands a non-tool effect to Tool`)
    const accepted: EffectIntent = {
      ...effect,
      pending: {
        ...pending,
        association: 'associated',
        reference: invoked.reference,
        acceptance: invoked.kind === 'accepted' ? 'accepted' : 'unknown',
      },
    }
    // The waits Session registers the calls by: every call with Tool whose answer is still owed.
    const waits = read.effects.flatMap(item => {
      const held = item.action === accepted.action ? accepted : item
      return open.has(held.action) &&
        held.pending.kind === 'tool' &&
        held.pending.association === 'associated'
        ? [{ kind: 'producer' as const, pending: held.pending }]
        : []
    })
    return this.commit(read, call, 'accepted', {
      effects: [accepted],
      events: [{ kind: 'waiting', waits }],
    })
  }

  private async end(
    read: LoopRecordRead,
    view: LoopRecordView,
    outcome: Extract<LoopRecordEntry, { kind: 'finished' }>['outcome'],
    call?: number,
    reply: string | null = null,
  ): Promise<Step> {
    if (loopObligations(view).length > 0) return 'idle'
    const finished: LoopRecordEntry = { kind: 'finished', outcome }
    if (call === undefined) return this.commit(read, 0, 'stopped', { append: [finished] })
    const issued: LoopRecordEntry = {
      kind: 'issued',
      call,
      target: { kind: 'finish', outcome: outcome.kind === 'fail' ? outcome : { kind: 'complete' } },
    }
    // The reply enters history by its own Session participation; the end is asked next.
    if (reply !== null) {
      const said = this.reply(call, reply)
      return this.commit(read, call, 'reply', {
        append: [issued],
        events: [{ kind: 'message', message: said.message, source: said.source }],
        caller: {
          kind: 'message',
          message: said.message,
          source: said.source,
          admission: said.source,
        },
      })
    }
    const step = await this.write(read, call, 'finish', { append: [issued, finished] })
    if (step !== 'changed') return step
    return outcome.kind === 'complete' ? this.refused(read, call, [issued]) : 'idle'
  }

  // A complete end asked and not answered yet: written once Session lets the run end.
  private async close(read: LoopRecordRead, call: number): Promise<Step> {
    const finished: LoopRecordEntry = { kind: 'finished', outcome: { kind: 'complete' } }
    const step = await this.write(read, call, 'finish', { append: [finished] })
    return step === 'changed' ? this.refused(read, call, []) : step
  }

  // Session keeps an end it cannot take now (an input not taken): the decider hears the veto.
  private async refused(
    read: LoopRecordRead,
    call: number,
    before: readonly LoopRecordEntry[],
  ): Promise<Step> {
    const again = await this.deps.loops.journal.loadLoop(this.at())
    if ('failure' in again || again.ok.revision !== read.revision) return 'progress'
    return this.commit(read, call, 'vetoed', {
      append: [
        ...before,
        {
          kind: 'fed',
          call,
          answer: { kind: 'inline', value: { veto: 'the session holds input not taken' } },
        },
      ],
    })
  }

  private reply(call: number, text: string) {
    const body = agentEvidence(`${this.execution}/loop/${call}`).digest.slice(7, 47)
    const judged = judgeMessage({
      id: `msg_${body}_loop${call}`,
      role: 'assistant',
      blocks: [
        {
          kind: 'text',
          id: `blk_${body}_loop${call}`,
          text,
          visibility: { toHuman: true, toModel: true },
        },
      ],
    })
    if (!('ok' in judged))
      throw new TypeError(`the reply of call ${call} is not a message: ${judged.rejected}`)
    return {
      message: judged.ok,
      source: agentEvidence(`${this.execution}/loop/call-${call}/reply`, judged.ok),
    }
  }

  private async commit(
    read: LoopRecordRead,
    call: number,
    phase: string,
    change: Commit,
  ): Promise<Step> {
    const committed = await this.write(read, call, phase, change)
    return committed === 'changed' ? 'idle' : committed
  }

  private async write(
    read: LoopRecordRead,
    call: number,
    phase: string,
    change: Commit,
  ): Promise<Committed> {
    const operation = minted(decodeAgentOperationId(`loop-${call}-${phase}`), phase)
    const committed = await this.deps.loops.journal.appendLoop({
      ...this.at(),
      operation,
      authority: this.authority,
      expected: read.revision,
      append: [],
      events: [],
      effects: [],
      caller: { kind: 'none' },
      ...change,
    })
    if (!('failure' in committed)) return 'progress'
    const { kind } = committed.failure
    if (kind === 'changed') return 'changed'
    return kind === 'unavailable' ? 'idle' : { kind: 'lost', failure: committed.failure }
  }

  private async answersOf(
    entries: readonly LoopRecordEntry[],
  ): Promise<Outcome<ReadonlyMap<number, LoopData>, Failure>> {
    for (const entry of entries) {
      if (entry.kind !== 'fed' || this.answers.has(entry.call)) continue
      if (entry.answer.kind === 'inline') {
        this.answers.set(entry.call, entry.answer.value)
        continue
      }
      const value = await this.received(entry.answer.consumption)
      if ('failure' in value) return value
      this.answers.set(entry.call, value.ok)
    }
    return succeed(this.answers)
  }

  private async received(
    consumption: PendingCall['consumption'],
  ): Promise<Outcome<LoopData, Failure>> {
    const received = await this.deps.entries.receivedOf({ ...this.at(), consumption })
    if ('failure' in received) return received
    const entry = received.ok.find(item => item.delivery.key.kind === 'result')
    if (entry === undefined)
      throw new TypeError(`the record feeds ${consumption}, which was not received`)
    const { material: source, ...expected } = entry
    const material = await this.deps.materials.read({ ...this.access, source })
    if ('failure' in material) return material
    const delivery = readToolDeliveryMaterial(this.access, material.ok, expected)
    if (delivery?.kind !== 'result')
      throw new TypeError(`the result fed as ${consumption} is not readable`)
    return succeed(toolAnswer(delivery))
  }

  private async failure(
    category: LoopFailure['category'],
    diagnostic: string,
  ): Promise<Outcome<LoopFailure, Failure>> {
    const now = await this.deps.clock.now()
    return 'ok' in now ? succeed({ category, failureKind: 'invalid', diagnostic, at: now.ok }) : now
  }

  private async change(signal: AbortSignal): Promise<void> {
    const wait = new AbortController()
    const stop = () => wait.abort()
    this.poked = stop
    signal.addEventListener('abort', stop, { once: true })
    const timer = setTimeout(stop, WAKE_INTERVAL_MS)
    try {
      const pages = this.deps.journal.output.events({
        ...this.at(),
        after: this.cursor,
        signal: wait.signal,
      })
      for await (const page of pages) {
        if (!('ok' in page) || page.ok.kind !== 'page') break
        this.cursor = page.ok.next
        if (page.ok.events.length > 0) break
      }
    } catch (error) {
      if (!wait.signal.aborted) throw error
    } finally {
      clearTimeout(timer)
      signal.removeEventListener('abort', stop)
      this.poked = null
    }
  }
}
