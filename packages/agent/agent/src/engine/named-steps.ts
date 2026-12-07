import {
  loopNamedCallOf,
  openingInstructions,
  type ActionId,
  type LoopData,
  type LoopIssueTarget,
  type LoopNamedCall,
  type LoopNamedCalls,
  type LoopRecordEntry,
  type LoopRecordRead,
  type OpeningRecipient,
} from '@omne-harness/agent-contract'
import type { ContentBlock } from '@omne-harness/content-block'
import { releaseLoopCall } from './admission-steps.ts'
import type { LoopDrive, Step } from './drive.ts'
import { modelPosition } from './model-call.ts'
import { gatedToolCall, loopAction } from './requests.ts'

type AskedNamed = Extract<LoopRecordEntry, { kind: 'asked' }> &
  Readonly<{ target: Extract<LoopIssueTarget, { kind: 'model' }> }>

/** A call of a model by its name: judged as the tool action whose gate it is under, then formed and sent to Model. No message goes into history. */
export class NamedSteps<P, B extends ContentBlock> {
  private readonly host: LoopDrive<P, B>

  constructor(host: LoopDrive<P, B>) {
    this.host = host
  }

  async issue(read: LoopRecordRead, asked: AskedNamed, open: ReadonlySet<ActionId>): Promise<Step> {
    const { call, target } = asked
    const written = loopNamedCallOf(target, asked.request)
    if (written === null)
      throw new TypeError(`call ${call} records a request the engine cannot ask`)
    const blocked = (by: string, reason: string) => this.host.block(read, asked, by, reason)
    const ports = this.host.deps.namedCalls
    if (ports === undefined) return blocked('assembly', 'no named model calls are assembled')
    const live = await this.liveModel(ports, written)
    if (live !== null && 'failure' in live) return this.host.unless(live.failure)
    const found = live?.ok ?? null
    if (found?.kind === 'refused') return this.unformed(read, asked, found.text)
    const recipient: OpeningRecipient | null =
      found === null ? null : { route: found.route, profile: found.profile, limits: found.limits }
    const named = recipient === null ? written : routed(written, recipient)
    const tool = gatedToolCall(call, ports.gate(named))
    if (tool === null)
      throw new TypeError(`call ${call}: the gate of a named call is no tool action`)
    const released = await releaseLoopCall(
      this.host,
      read,
      { call, action: loopAction(call) },
      tool,
      blocked,
    )
    if ('step' in released) return released.step
    // What was judged is what is sent: a call the graph fixed is not rewritten on its way out.
    if (released.allowed.effectiveArguments !== tool.effectiveArguments)
      return blocked(
        'extension',
        'the call was rewritten on its way out; a loop sends what it wrote',
      )
    const opened =
      recipient !== null && conversing(named)
        ? await this.opened(read, asked, named, recipient)
        : named
    if (!('command' in opened)) return opened.step
    const formed = await ports.form({ ...this.host.at(), action: target.action, call: opened })
    if ('failure' in formed) return this.host.unless(formed.failure)
    if (formed.ok.kind === 'refused') return this.unformed(read, asked, formed.ok.text)
    const { request, fixed } = formed.ok
    return this.host.models.send(read, asked, open, { request, source: fixed })
  }

  /** The live model of a live call that needs one resolved: it names none, or opens on the conversation. */
  private async liveModel(ports: LoopNamedCalls<P>, named: LoopNamedCall) {
    if (named.command !== 'live') return null
    const model = named.fields['model']
    if (typeof model === 'string' && !conversing(named)) return null
    return ports.live({ ...this.host.access, model: typeof model === 'string' ? model : null })
  }

  /** The call with its opening: the prepared instructions before the node's own, the prepared history as its history. */
  private async opened(
    read: LoopRecordRead,
    asked: AskedNamed,
    named: LoopNamedCall,
    recipient: OpeningRecipient,
  ): Promise<LoopNamedCall | Readonly<{ step: Step }>> {
    const { call, target } = asked
    const own = String(named.fields['instructions'])
    const inputs = read.inputBatch
    if (inputs === null)
      return {
        step: await this.unformed(read, asked, 'the conversation is read only after a take'),
      }
    const advance = this.host.authority
    const conditions = await this.host.deps.conditions.read({
      ...this.host.access,
      advance,
      previous: null,
    })
    if ('failure' in conditions) return { step: await this.host.unless(conditions.failure) }
    const opening = await this.host.deps.requests.prepareOpening({
      ...this.host.access,
      advance,
      action: target.action,
      position: modelPosition(this.host.execution, call),
      history: read.history,
      inputs,
      conditions: conditions.ok,
      recipient,
      instructions: own,
      definition: this.host.definition,
    })
    if ('failure' in opening) return { step: await this.host.unless(opening.failure) }
    if (opening.ok.kind === 'unavailable')
      return {
        step: await this.unformed(
          read,
          asked,
          `the conversation cannot be read for the opening: ${opening.ok.reason}`,
        ),
      }
    const fields = Object.fromEntries(
      Object.entries(named.fields).filter(([name]) => name !== 'conversation'),
    )
    const history: LoopData = opening.ok.history.map(turn => ({ ...turn }))
    return {
      ...named,
      fields: {
        ...fields,
        instructions: openingInstructions(opening.ok.instructions, own),
        history,
      },
    }
  }

  // The call was not formed: it went to no model, and its node leaves by failed.
  private unformed(read: LoopRecordRead, asked: AskedNamed, text: string): Promise<Step> {
    const { call, target } = asked
    const value = { ok: false, failed: true, text }
    const unformed: LoopRecordEntry = { kind: 'blocked', call, target, by: 'model', reason: text }
    const fed: LoopRecordEntry = { kind: 'fed', call, answer: { kind: 'inline', value } }
    return this.host.commit(read, call, 'unformed', { append: [unformed, fed] })
  }
}

const conversing = (named: LoopNamedCall): boolean => named.fields['conversation'] === true

const routed = (named: LoopNamedCall, recipient: OpeningRecipient): LoopNamedCall => ({
  ...named,
  fields: { ...named.fields, model: recipient.route },
})
