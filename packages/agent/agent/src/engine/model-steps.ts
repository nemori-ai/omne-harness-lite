import type { ContentBlock } from '@omne-harness/content-block'
import {
  NEEDS_COMPACTION,
  type ActionId,
  type DurableEvidence,
  type Failure,
  type LoopCompaction,
  type LoopData,
  type LoopIssueTarget,
  type LoopNamedCall,
  type LoopRecordRead,
  type LoopRecordView,
  type Preparation,
  type ReceivedEntry,
  type LoopRecordEntry,
} from '@omne-harness/agent-contract'
import type { FixedModelRequest, ModelCallId, ModelFault } from '@omne-harness/model-contract'
import { succeed, type Outcome } from '@omne-harness/operation-result'
import { contactMainCall } from '../contact.ts'
import { agentEvidence, invocationParts, stepOf } from '../identities.ts'
import { noReplyReason } from '../model-result.ts'
import { beforeModelCall, preparedBy } from '../model-call-pass.ts'
import type { OutsideCall, Stance, Standing } from './call-life.ts'
import { clockDefect } from './change-wait.ts'
import { isRecord } from './loop-request.ts'
import { lastAnswered } from './compact-steps.ts'
import { NOT_TAKEN } from './end-steps.ts'
import { mainAsking } from './main-selection.ts'
import type { AskedEntry, LoopDrive, Step } from './drive.ts'
import {
  modelPending,
  modelReceived,
  modelResultOf,
  modelSeat,
  type ModelPending,
  type ReadyRequest,
  attemptOf,
} from './model-call.ts'
import { vetoReason } from './passes.ts'
import { brokenReplies } from './reading.ts'
import { loopAction, namedCallAt } from './requests.ts'

// A model call of a loop execution: prepared on the session's history after its before-call pass, admitted once, recognized by the original call when its acceptance is not known.

type Sent = ReadyRequest | Readonly<{ request: FixedModelRequest; source: DurableEvidence }>

const adoptedOf = (reference: ModelPending['reference'], ready: ReadyRequest) => ({
  request: { reference, fixed: ready.source, schema: ready.schema, record: ready.state },
  coverage: ready.coverage,
})

type Asking = {
  assembled?: Outcome<Preparation, Failure>
  request?: Sent['request']
  acceptance?: Readonly<{ action: ActionId; is: 'accepted' | 'unknown' }>
  from?: number
}

export class ModelSteps<P, B extends ContentBlock> {
  private readonly open = new Map<number, Asking>()
  private readonly host: LoopDrive<P, B>

  constructor(host: LoopDrive<P, B>) {
    this.host = host
  }

  private asking(call: number): Asking {
    const held = this.open.get(call) ?? {}
    this.open.set(call, held)
    return held
  }

  letGo(view: LoopRecordView): number {
    for (const call of this.open.keys())
      if (view.calls.findLast(each => each.call === call)?.fed) this.open.delete(call)
    return view.calls.length
  }

  async issue(
    read: LoopRecordRead,
    asked: AskedEntry & Readonly<{ target: Extract<LoopIssueTarget, { kind: 'model' }> }>,
    open: ReadonlySet<ActionId>,
  ): Promise<Step> {
    const { call, target } = asked
    const inputs = read.inputBatch
    if (inputs === null)
      return this.host.halt('invariant', `call ${call}: model() before any take()`, 'invalid', call)
    if (inputs.ordered.length === 0 && cameBackForNothing(read))
      return this.notAsked(read, asked, 'taken-back', 'nothing to ask: the input was taken back')
    const waits = await this.backoff(read, call)
    if (waits !== null) return waits
    if (this.host.signal.aborted) return 'idle'
    const named = isRecord(asked.request) ? asked.request['model'] : undefined
    const main = await mainAsking(
      this.host,
      read,
      call,
      typeof named === 'string' ? named : undefined,
    )
    if ('failure' in main) return this.host.unless(main.failure)
    const asking = main.ok
    const { advance } = asking
    const selected = await this.host.deps.selection.select({ ...asking, scope: this.host.scope })
    if ('failure' in selected) return this.host.unless(selected.failure)
    const entered = followsCompaction(this.host.folded(read), call)
    const prepare = (
      selection: typeof selected.ok,
      previous: Preparation | null,
      before: ReturnType<typeof beforeModelCall> | null,
    ) =>
      this.host.deps.requests.prepare({
        ...asking,
        action: target.action,
        inputs,
        definition: this.host.definition,
        selection,
        previous,
        ...(entered ? { afterCompaction: true as const } : {}),
        ...(onlyCompacts(read) ? { asksNothing: true as const } : {}),
        alterations: before?.alterations ?? [],
        beforeModelCall: before?.passages ?? null,
      })
    const resumed = resumeOf(this.host.folded(read), call)
    const assembled =
      this.open.get(call)?.assembled ??
      (resumed === null
        ? await prepare(selected.ok, null, null)
        : await this.host.deps.requests.resume({
            ...this.host.access,
            advance,
            original: resumed.preparation,
            transition: resumed.transition,
            history: read.history,
            selection: selected.ok,
          }))
    if ('failure' in assembled) return this.host.unless(assembled.failure)
    if (resumed === null && assembled.ok.kind === 'ready')
      return this.host.halt(
        'invariant',
        `call ${call}: the request was ready before before_model_call`,
        'invalid',
        call,
      )
    const unprepared = await this.unready(read, asked, assembled.ok, resumed !== null)
    if (unprepared !== null) return unprepared
    if (onlyCompacts(read))
      return this.notAsked(
        read,
        asked,
        'only-compacts',
        'nothing to ask: this execution only compacts',
      )
    this.asking(call).assembled = assembled
    if (assembled.ok.kind === 'ready') return this.send(read, asked, open, assembled.ok)
    if (assembled.ok.kind !== 'assembled')
      return this.host.halt(
        'rejected',
        `call ${call}: the model request is ${assembled.ok.kind}`,
        'invalid',
        call,
      )
    const id = `${target.action}/before_model_call`
    const place = { id, action: null, position: 'before_model_call', dimension: null } as const
    const subject = { purpose: 'main' as const, preparation: assembled.ok }
    const passed = await this.host.pass(read, call, null, { ...place, purpose: 'main' }, subject)
    if (typeof passed !== 'object' || !('effect' in passed)) return passed
    if (passed.effect.route === 'vetoed') {
      const reason = vetoReason(passed.effect)
      return this.host.commit(read, call, 'blocked', {
        append: [
          { kind: 'blocked', call, target, by: 'extension', reason },
          {
            kind: 'fed',
            call,
            answer: {
              kind: 'inline',
              value: { ok: false, blocked: 'extension', text: reason, actions: [] },
            },
          },
        ],
      })
    }
    const before = beforeModelCall(passed.effect)
    const chosen = await this.host.deps.selection.select({
      ...asking,
      scope: this.host.scope,
      alterations: before.selection,
    })
    if ('failure' in chosen) return this.host.unless(chosen.failure)
    const previous = preparedBy(passed.effect, assembled.ok)
    const ready = await prepare(chosen.ok, previous, before)
    if ('failure' in ready) return this.host.unless(ready.failure)
    const unready = await this.unready(read, asked, ready.ok, resumed !== null)
    if (unready !== null) return unready
    if (ready.ok.kind !== 'ready')
      return this.host.halt(
        'rejected',
        `call ${call}: the model request is ${ready.ok.kind}`,
        'invalid',
        call,
      )
    return this.send(read, asked, open, ready.ok)
  }

  async send(
    read: LoopRecordRead,
    {
      call,
      target,
    }: AskedEntry & Readonly<{ target: Extract<LoopIssueTarget, { kind: 'model' }> }>,
    open: ReadonlySet<ActionId>,
    ready: Sent,
  ): Promise<Step> {
    const { request } = ready
    const advance = this.host.authority
    const attempt = attemptOf(this.host.folded(read), call)
    const { tenant } = this.host.access
    const pending = modelPending(
      tenant,
      this.host.execution,
      [call, attempt],
      target.action,
      ready.source,
      target.named === 'live' ? 'live' : 'main',
    )
    const effect = { action: target.action, pending, authority: advance }
    this.asking(call).request = request
    const waits = this.host.waitsOf(read, new Set([...open, target.action]), effect)
    return this.host.commit(read, call, attempt === 0 ? 'issue' : `issue-${attempt}`, {
      append: [{ kind: 'issued', call, target }],
      effects: [effect],
      events: [{ kind: 'waiting', waits }],
      ...('state' in ready ? { adopted: adoptedOf(pending.reference, ready) } : {}),
    })
  }

  private notAsked(
    read: LoopRecordRead,
    {
      call,
      target,
    }: AskedEntry & Readonly<{ target: Extract<LoopIssueTarget, { kind: 'model' }> }>,
    by: string,
    text: string,
  ): Promise<Step> {
    const value = { ok: false, text, actions: [] }
    return this.host.commit(read, call, by, {
      append: [
        { kind: 'blocked', call, target, by, reason: text },
        { kind: 'fed', call, answer: { kind: 'inline', value } },
      ],
    })
  }

  // A request that needs compaction is not sent, its preparation saved; one that cannot fit fails the execution.
  private unready(
    read: LoopRecordRead,
    {
      call,
      target,
    }: AskedEntry & Readonly<{ target: Extract<LoopIssueTarget, { kind: 'model' }> }>,
    preparation: Preparation,
    resumed: boolean,
  ): Promise<Step> | null {
    if (preparation.kind === 'needs-compaction' && !resumed) {
      const text = 'the request needs compaction'
      return this.host.commit(read, call, 'needs-compaction', {
        append: [
          { kind: 'blocked', call, target, by: NEEDS_COMPACTION, reason: text },
          { kind: 'compaction-needed', call, preparation },
          {
            kind: 'fed',
            call,
            answer: { kind: 'inline', value: { ok: false, blocked: NEEDS_COMPACTION, text } },
          },
        ],
      })
    }
    if (preparation.kind !== 'needs-compaction' && preparation.kind !== 'cannot-fit') return null
    const reason = preparation.kind === 'cannot-fit' ? preparation.reason : 'after-compaction'
    const diagnostic =
      preparation.kind === 'cannot-fit'
        ? `cannot fit (${reason}): ${preparation.diagnostic}`
        : 'cannot fit (after-compaction): the request needs compaction again'
    const cause = { kind: 'cannot-fit', reason } as const
    return this.host.commit(read, call, 'cannot-fit', {
      append: [
        { kind: 'blocked', call, target, by: 'cannot-fit', reason: diagnostic },
        { kind: 'fed', call, answer: { kind: 'failed', consumption: null, cause, diagnostic } },
      ],
    })
  }

  async holds(pending: ModelPending): Promise<boolean | null> {
    const held = [...this.open.values()].find(each => each.acceptance?.action === pending.action)
    if (held?.acceptance?.is !== 'accepted') return null
    let asked
    try {
      const at = { ...this.host.access, reference: pending.reference }
      asked = await this.host.deps.models.calls.contact(at)
    } catch {
      return true
    }
    if ('failure' in asked || asked.ok.kind === 'unknown' || asked.ok.kind === 'holding')
      return true
    if (asked.ok.kind !== 'settled') held.acceptance = { action: pending.action, is: 'unknown' }
    return false
  }

  async settle(
    read: LoopRecordRead,
    view: LoopRecordView,
    owed: OutsideCall,
    stance: Stance,
  ): Promise<Step> {
    const standing = await this.host.life.stand(read, view, owed, stance)
    switch (standing.kind) {
      case 'arrived':
        return this.arrived(read, view, owed, stance, standing.entry)
      case 'placeholder':
        throw new TypeError(`call ${owed.call}: a model call does not move to the background`)
      case 'unanswered':
        return this.host.life.unanswered(read, view, owed, standing)
      case 'moved':
        return standing.step
      case 'held':
        return this.held(read, view, owed)
      case 'unknown':
        return 'idle'
    }
  }

  private arrived(
    read: LoopRecordRead,
    view: LoopRecordView,
    owed: OutsideCall,
    stance: Stance,
    entry: ReceivedEntry,
  ): Promise<Step> {
    const effect = read.effects.find(item => item.action === owed.action)
    if (effect?.pending.kind !== 'model')
      throw new TypeError(`call ${owed.call} was issued without its model effect`)
    const named = namedCallAt(view, owed.call)
    if (named?.command === 'live')
      return this.fedLive(read, named, owed.call, effect.pending.reference, entry)
    if (named !== null) return this.fedNamed(read, owed.call, entry)
    return this.feed(read, owed.call, effect.pending, entry, stance)
  }

  private async held(read: LoopRecordRead, view: LoopRecordView, owed: OutsideCall): Promise<Step> {
    const effect = read.effects.find(item => item.action === owed.action)
    const named = namedCallAt(view, owed.call)
    if (named?.command !== 'live' || effect?.pending.kind !== 'model') return 'idle'
    const limits = await this.liveLimits(named)
    if ('failure' in limits) return this.host.unless(limits.failure)
    return this.opened(read, owed.call, { ok: true, call: effect.pending.reference, ...limits.ok })
  }

  private opened(
    read: LoopRecordRead,
    call: number,
    value: LoopData,
    ended = false,
  ): Promise<Step> {
    const fed = { kind: 'fed', call, answer: { kind: 'inline', value } } as const
    return this.host.commit(read, call, 'live-opened', {
      append: ended ? [fed, { kind: 'live-ended', call }] : [fed],
    })
  }

  async liveEnded(read: LoopRecordRead, view: LoopRecordView): Promise<Step | null> {
    const { access, execution } = this.host
    for (const call of view.openLive) {
      const seat = modelSeat(access.tenant, execution, call, attemptOf(view, call))
      const received = await modelReceived(this.host.deps, this.host.at(), seat)
      if ('failure' in received) return this.host.unless(received.failure)
      if (received.ok !== null)
        return this.host.commit(read, call, 'live-ended', {
          append: [{ kind: 'live-ended', call }],
        })
    }
    return null
  }

  private async liveLimits(
    named: LoopNamedCall,
  ): Promise<Outcome<Readonly<Record<string, LoopData>>, Failure>> {
    const ports = this.host.deps.namedCalls
    const model = named.fields['model']
    if (ports === undefined) return succeed({})
    const live = await ports.live({
      ...this.host.access,
      model: typeof model === 'string' ? model : null,
    })
    if ('failure' in live) return live
    return succeed(
      live.ok.kind === 'live' ? { limits: { command: Number(live.ok.limits.commandTokens) } } : {},
    )
  }

  private async fedLive(
    read: LoopRecordRead,
    named: LoopNamedCall,
    call: number,
    reference: string,
    entry: ReceivedEntry,
  ): Promise<Step> {
    const result = await modelResultOf(this.host.deps, this.host.at(), call, entry)
    if ('failure' in result) return this.host.unless(result.failure)
    const { termination } = result.ok.settlement
    const limits = termination.kind === 'failed' ? succeed({}) : await this.liveLimits(named)
    if ('failure' in limits) return this.host.unless(limits.failure)
    return this.opened(
      read,
      call,
      termination.kind === 'failed'
        ? {
            ok: false,
            failed: true,
            text: `the live call failed: ${JSON.stringify(termination.fault)}`,
          }
        : { ok: true, call: reference, ...limits.ok },
      true,
    )
  }

  // The result of a call of a model by its name feeds its node and nothing else: no point, no message.
  private async fedNamed(read: LoopRecordRead, call: number, entry: ReceivedEntry): Promise<Step> {
    const result = await modelResultOf(this.host.deps, this.host.at(), call, entry)
    if ('failure' in result) return this.host.unless(result.failure)
    return this.host.results.present(read, call, entry.consumption, result.ok.produced, null)
  }

  async stand(
    read: LoopRecordRead,
    call: number,
    pending: ModelPending,
    stance: Stance,
  ): Promise<Standing> {
    const { action } = pending
    const received = await modelReceived(this.host.deps, this.host.at(), pending)
    if ('failure' in received)
      return { kind: 'moved', step: await this.host.unless(received.failure) }
    if (received.ok !== null) return { kind: 'arrived', entry: received.ok }
    const { request, acceptance } = this.open.get(call) ?? {}
    const known = acceptance?.action === action ? acceptance.is : undefined
    if (stance === 'advancing' && request !== undefined && known === undefined)
      return { kind: 'moved', step: await this.admit(read, call, pending, request) }
    if (known === 'accepted') return { kind: 'held' }
    const contact = await contactMainCall(this.host.deps, this.host.access, pending, () =>
      modelReceived(this.host.deps, this.host.at(), pending),
    )
    switch (contact.kind) {
      case 'journal-failed':
        return { kind: 'moved', step: { kind: 'lost', failure: contact.failure } }
      case 'received':
        return { kind: 'moved', step: 'progress' }
      case 'holding':
      case 'settled':
        this.asking(call).acceptance = { action, is: 'accepted' }
        return { kind: 'held' }
      case 'lost':
        return { kind: 'unanswered', why: 'lost', reason: 'the model call was lost' }
      case 'not-accepted':
        return stance === 'advancing'
          ? { kind: 'moved', step: await this.again(read, call, pending) }
          : { kind: 'unanswered', why: 'not-taken', reason: 'the model took no call' }
      case 'unknown':
      case 'model-failed':
        return { kind: 'unknown' }
    }
  }

  // Not now waits and asks again as it was; a definite refusal ends the execution; else unknown (Agent SPEC 229, 230).
  private async admit(
    read: LoopRecordRead,
    call: number,
    pending: ModelPending,
    request: Sent['request'],
  ): Promise<Step> {
    const { call: model, admission } = invocationParts(pending.reference, this.host.access.tenant)
    const held = this.asking(call)
    held.acceptance = { action: pending.action, is: 'unknown' }
    const warmth = await this.host.warmth.wished()
    const admitted = await this.host.deps.models.calls
      .admit({
        ...this.host.access,
        call: model,
        operation: admission,
        request,
        consumer: pending.position,
        ...(warmth === undefined ? {} : { warmth }),
      })
      .catch(() => null)
    if (admitted === null) return 'progress'
    if ('ok' in admitted) {
      if (admitted.ok.reference === pending.reference) {
        held.acceptance = { action: pending.action, is: 'accepted' }
        await this.host.warmth.admitted(pending.reference, warmth !== undefined)
      }
      return 'progress'
    }
    const { failure } = admitted
    if (failure.kind === 'unavailable' || failure.kind === 'stale-instance') {
      delete held.acceptance
      const diagnostic =
        failure.kind === 'unavailable'
          ? `${failure.dependency}: ${failure.diagnostic}`
          : 'stale instance'
      return this.host.unless({ kind: 'unavailable', owner: '@omne-harness/model', diagnostic })
    }
    if (failure.kind !== 'denied' && failure.kind !== 'invalid' && failure.kind !== 'unsupported')
      return 'progress'
    const cause = { kind: 'model-refused', failure: failure.kind } as const
    const diagnostic = `the model refused the call (${failure.kind})`
    const answer = { kind: 'failed', consumption: null, cause, diagnostic } as const
    return this.host.commit(read, call, 'model-refused', {
      append: [{ kind: 'fed', call, answer }],
    })
  }

  private again(read: LoopRecordRead, call: number, pending: ModelPending): Promise<Step> {
    const { action, reference } = pending
    const from = this.open.get(call)?.from
    this.open.set(call, from === undefined ? {} : { from })
    const attempt = attemptOf(this.host.folded(read), call)
    const basis = agentEvidence(`${this.host.execution}/${action}/voided`, {
      reference,
      answer: 'not-accepted',
    })
    const again = loopAction(call, attempt + 1)
    return this.host.commit(read, call, `voided-${attempt}`, {
      append: [{ kind: 'voided', call, action, cause: 'not-accepted', again, basis }],
    })
  }

  private async failed(
    read: LoopRecordRead,
    call: number,
    model: ModelCallId,
    fault: ModelFault,
  ): Promise<Step | Readonly<{ unformed: string }> | Readonly<{ stopped: boolean }>> {
    const request = this.open.get(call)?.request
    if (request?.kind !== 'llm')
      return { unformed: 'the request of the failed model call is not kept' }
    const dispatches = await this.host.deps.models.calls.dispatches({
      ...this.host.access,
      call: model,
    })
    if ('failure' in dispatches)
      return dispatches.failure.kind === 'unavailable'
        ? 'idle'
        : { unformed: `the dispatches of the failed model call: ${dispatches.failure.kind}` }
    const place = {
      id: `${loopAction(call)}/after_model_call`,
      action: null,
      position: 'after_model_call',
      dimension: { ending: 'failure' },
      purpose: 'main',
    } as const
    const subject = {
      purpose: 'main' as const,
      call: model,
      request,
      fault,
      dispatches: dispatches.ok,
      retry: null,
    }
    const passed = await this.host.pass(read, call, null, place, subject)
    return typeof passed === 'object' && 'effect' in passed
      ? { stopped: passed.effect.stops.length > 0 }
      : passed
  }

  // After a rejected or broken-off reply the drive is idle for a delay: a cancel is still taken at once.
  private async backoff(read: LoopRecordRead, call: number): Promise<Step | null> {
    const delay = this.delayBefore(read)
    if (delay === null) return null
    const now = await this.host.deps.clock.now().catch(error => ({ failure: clockDefect(error) }))
    if ('failure' in now) return { kind: 'lost', failure: now.failure }
    const at = Date.parse(now.ok)
    const held = this.asking(call)
    const from = (held.from ??= at + delay)
    if (at >= from) return null
    this.host.news.wakeAt = new Date(from).toISOString()
    return 'idle'
  }

  private delayBefore(read: LoopRecordRead): number | null {
    if (lastReplyRejected(read.entries)) return this.host.backoffMs
    const broken = brokenReplies(this.host.folded(read), read.entries)
    return broken === 0 ? null : (this.host.brokenReplyDelaysMs[broken - 1] ?? null)
  }

  private breaksTooOften(read: LoopRecordRead): boolean {
    const before = brokenReplies(this.host.folded(read), read.entries)
    return before >= this.host.brokenReplyDelaysMs.length
  }

  private async feed(
    read: LoopRecordRead,
    call: number,
    pending: ModelPending,
    entry: ReceivedEntry,
    stance: Stance,
  ): Promise<Step> {
    const result = await modelResultOf(this.host.deps, this.host.at(), call, entry)
    if ('failure' in result) return this.host.unless(result.failure)
    const { producer } = result.ok.produced
    let stopped = false
    if (result.ok.kind === 'reply' && producer.kind === 'model') {
      const model = producer.call
      const place = {
        id: `${loopAction(call)}/after_model_call`,
        action: null,
        position: 'after_model_call',
        dimension: { ending: 'complete_reply' },
        purpose: 'main',
      } as const
      const subject = {
        purpose: 'main' as const,
        call: model,
        result: result.ok.produced,
        reply: result.ok.reply,
        termination: result.ok.settlement.termination,
        account: null,
      }
      const passed = await this.host.pass(read, call, null, place, subject)
      if (typeof passed !== 'object' || !('effect' in passed)) return passed
      stopped = stance !== 'advancing' && passed.effect.stops.length > 0
    }
    const { termination } = result.ok.settlement
    const callFailed = termination.kind === 'failed'
    if (producer.kind === 'model' && (callFailed || result.ok.kind === 'unusable')) {
      const failed = callFailed
        ? await this.failed(read, call, producer.call, termination.fault)
        : { stopped: false }
      if (typeof failed !== 'object' || 'kind' in failed) return failed
      const waiting = stance === 'advancing' ? await this.host.ends.inputWaits(read) : false
      if (typeof waiting !== 'boolean') return waiting
      const { produced } = result.ok
      const broken = result.ok.kind === 'truncated'
      if (waiting && !broken)
        return this.host.results.present(read, call, entry.consumption, produced, null)
      if (!waiting && (!broken || this.breaksTooOften(read))) {
        const unformed = 'unformed' in failed ? `; ${failed.unformed}` : ''
        const reason = noReplyReason(result.ok)
        return this.host.results.fail(
          read,
          call,
          entry.consumption,
          produced,
          { kind: 'no-reply', call: producer.call, fault: callFailed ? termination.fault : null },
          callFailed
            ? `the model call failed (${termination.fault.cause}): ${termination.fault.diagnostic}${unformed}`
            : `the model call gave no usable reply (${reason})`,
        )
      }
      stopped = stance !== 'advancing' && 'stopped' in failed && failed.stopped
    }
    const said =
      result.ok.kind === 'reply' || result.ok.kind === 'truncated' ? result.ok.reply : null
    const message =
      !stopped && said !== null && producer.kind === 'model'
        ? {
            message: said,
            at: {
              call,
              slot: 'reply',
              source: {
                kind: 'model-reply' as const,
                step: stepOf(call),
                action: pending.action,
                call: producer.call,
                result: result.ok.produced,
              },
            },
          }
        : null
    const { consumption } = entry
    const { produced } = result.ok
    return this.host.results.present(
      read,
      call,
      consumption,
      produced,
      message,
      result.ok.kind === 'truncated'
        ? { cut: { source: result.ok.source, dropped: result.ok.dropped } }
        : {},
    )
  }
}

function lastReplyRejected(entries: readonly LoopRecordEntry[]): boolean {
  const last = entries.findLast(
    entry =>
      entry.kind === 'fed' &&
      (entry.answer.kind === 'rejected' ||
        entry.answer.kind === 'received' ||
        entry.answer.kind === 'truncated'),
  )
  return last?.kind === 'fed' && last.answer.kind === 'rejected'
}

/** Input put the end off and was taken back: a request would end with a reply, which not every model accepts. */
function cameBackForNothing({ entries }: LoopRecordRead): boolean {
  const inlineOf = (entry: LoopRecordEntry | undefined) =>
    entry?.kind === 'fed' && entry.answer.kind === 'inline' && isRecord(entry.answer.value)
      ? entry.answer.value
      : {}
  const taken = entries.findLast(entry => entry.kind === 'taken')
  const answered = entries.findLast(entry => entry.kind === 'fed' && entry.call === taken?.call)
  if (inlineOf(answered)['progression'] === 'continue') return false
  const last = entries.findLast(
    entry =>
      (entry.kind === 'issued' && entry.target.kind === 'model') || 'veto' in inlineOf(entry),
  )
  return inlineOf(last)['veto'] === NOT_TAKEN
}

function onlyCompacts(read: LoopRecordRead): boolean {
  const fed = new Map<number, LoopData>()
  for (const entry of read.entries)
    if (entry.kind === 'fed' && entry.answer.kind === 'inline')
      fed.set(entry.call, entry.answer.value)
  let taken = 0
  for (const entry of read.entries) {
    if (entry.kind !== 'taken') continue
    const answer = fed.get(entry.call)
    const inputs = answer !== undefined && isRecord(answer) ? answer['inputs'] : undefined
    if (!Array.isArray(inputs)) continue
    if (inputs.some(input => !isRecord(input) || input['asks'] !== 'compaction')) return false
    taken += inputs.length
  }
  return taken > 0
}

/** The compaction the history adopted for the compact call answered last before this model call, if it was one. */
function followsCompaction(view: LoopRecordView, call: number): boolean {
  const last = lastAnswered(view, call)
  return view.compactions.some(item => item.compact !== null && item.compact === last)
}

function resumeOf(
  view: LoopRecordView,
  call: number,
): (LoopCompaction & Readonly<{ transition: NonNullable<LoopCompaction['transition']> }>) | null {
  const last = lastAnswered(view, call)
  const found = view.compactions.find(item => item.compact !== null && item.compact === last)
  return found?.transition == null ? null : { ...found, transition: found.transition }
}
