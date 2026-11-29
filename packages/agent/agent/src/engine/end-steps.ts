import type { ContentBlock } from '@omne-harness/content-block'
import {
  loopObligations,
  type Failure,
  type LoopRecordEntry,
  type LoopRecordRead,
  type LoopRecordView,
} from '@omne-harness/agent-contract'
import { judgeMessage } from '@omne-harness/message'
import { succeed, type Outcome } from '@omne-harness/operation-result'
import { agentEvidence } from '../loop/identities.ts'
import type { LoopDrive, Step } from './drive.ts'
import { memberKey, openChain, vetoReason } from './passes.ts'
import { loopAction } from './requests.ts'

type Ending = Extract<LoopRecordEntry, { kind: 'finished' }>['outcome']

const endAt = (call: number, position: 'before_terminal' | 'after_terminal') =>
  ({
    id: `${loopAction(call)}/${position}`,
    action: null,
    position,
    dimension: null,
    purpose: null,
  }) as const

const NOT_TAKEN = 'the session holds input not taken'

// How a loop execution ends: the end is asked, passes before_terminal, is written with the observers of the end
// pinned, and those run after it.
export class EndSteps<P, B extends ContentBlock> {
  private readonly host: LoopDrive<P, B>

  constructor(host: LoopDrive<P, B>) {
    this.host = host
  }

  async end(
    read: LoopRecordRead,
    view: LoopRecordView,
    outcome: Ending,
    call?: number,
    reply: string | null = null,
  ): Promise<Step> {
    if (loopObligations(view).length > 0) return 'idle'
    const finished: LoopRecordEntry = { kind: 'finished', outcome }
    if (call === undefined) return this.host.commit(read, 0, 'stopped', { append: [finished] })
    const issued: LoopRecordEntry = {
      kind: 'issued',
      call,
      target: { kind: 'finish', outcome: outcome.kind === 'fail' ? outcome : { kind: 'complete' } },
    }
    // The reply enters history by its own Session participation; the end is asked next.
    if (reply !== null) {
      const said = this.reply(call, reply)
      return this.host.commit(read, call, 'reply', {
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
    if (outcome.kind === 'complete')
      return this.host.commit(read, call, 'ask-end', { append: [issued] })
    const observers = await this.observers(read, call)
    if ('failure' in observers) return this.host.unless(observers.failure)
    const step = await this.host.write(read, call, 'finish', {
      append: [issued, ...observers.ok, finished],
    })
    return step === 'changed' ? 'idle' : step
  }

  // A complete end asked and not answered yet: it passes before_terminal, then is written once Session lets the run end.
  async close(read: LoopRecordRead, call: number): Promise<Step> {
    const { deps } = this.host
    const held = await deps.journal.inputs({ ...this.host.at(), watermark: read.inputWatermark })
    if ('failure' in held) return { kind: 'lost', failure: held.failure }
    if (held.ok.batch.ordered.length > 0) return this.vetoed(read, call, NOT_TAKEN)
    const basis = agentEvidence(`${this.host.execution}/loop/call-${call}/finish`)
    const subject = { proposed: { kind: 'complete' } as const, basis }
    const passed = await this.host.pass(read, call, null, endAt(call, 'before_terminal'), subject)
    if (typeof passed !== 'object' || !('effect' in passed)) return passed
    if (passed.effect.route === 'vetoed') return this.vetoed(read, call, vetoReason(passed.effect))
    const finished: LoopRecordEntry = { kind: 'finished', outcome: { kind: 'complete' } }
    const observers = await this.observers(read, call)
    if ('failure' in observers) return this.host.unless(observers.failure)
    const step = await this.host.write(read, call, 'finish', {
      append: [...observers.ok, finished],
    })
    return step === 'changed' ? this.refused(read, call) : step
  }

  // The observers of the end are pinned in the commit that writes it: the Journal holds the record until they ran.
  private async observers(
    read: LoopRecordRead,
    call: number,
  ): Promise<Outcome<LoopRecordEntry[], Failure>> {
    const { deps } = this.host
    const chain = await openChain(
      deps,
      this.host.at(),
      read.definition,
      endAt(call, 'after_terminal'),
    )
    if ('failure' in chain) return chain
    const { members } = chain.ok
    if (members.length === 0) return succeed([])
    this.host.requested.add(memberKey(call, null, 'after_terminal', 0))
    const pinned = members.map(member => JSON.stringify(member))
    return succeed([
      { kind: 'agent-pass', call, point: 'after_terminal', action: null, chain: pinned },
    ])
  }

  async observe(read: LoopRecordRead, view: LoopRecordView): Promise<Step> {
    const open = view.passes.find(pass => pass.point === 'after_terminal' && pass.outcome === null)
    if (open === undefined || view.state.kind !== 'finished') return 'ended'
    const { outcome } = view.state
    const record = `${this.host.execution}/loop/call-${open.call}/finished`
    const disposition = agentEvidence(record, outcome)
    const terminal =
      outcome.kind === 'complete'
        ? ({ kind: 'complete' } as const)
        : { kind: outcome.kind, cause: disposition }
    const place = endAt(open.call, 'after_terminal')
    const passed = await this.host.pass(read, open.call, null, place, { terminal, disposition })
    return typeof passed === 'object' && 'effect' in passed ? 'progress' : passed
  }

  // Session keeps an end it cannot take now (an input not taken): the decider hears the veto.
  private async refused(read: LoopRecordRead, call: number): Promise<Step> {
    const again = await this.host.deps.loops.journal.loadLoop(this.host.at())
    if ('failure' in again || again.ok.revision !== read.revision) return 'progress'
    return this.vetoed(read, call, NOT_TAKEN)
  }

  private vetoed(read: LoopRecordRead, call: number, veto: string): Promise<Step> {
    return this.host.commit(read, call, 'vetoed', {
      append: [{ kind: 'fed', call, answer: { kind: 'inline', value: { veto } } }],
    })
  }

  private reply(call: number, text: string) {
    const { execution } = this.host
    const body = agentEvidence(`${execution}/loop/${call}`).digest.slice(7, 47)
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
      source: agentEvidence(`${execution}/loop/call-${call}/reply`, judged.ok),
    }
  }
}
