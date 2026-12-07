import { createHash } from 'node:crypto'
import {
  loopNamedCallOf,
  openingInstructions,
  type ActionId,
  type Failure,
  type LoopData,
  type LoopIssueTarget,
  type LoopNamedCall,
  type LoopNamedCalls,
  type LoopRecordEntry,
  type LoopRecordRead,
  type Opening,
  type OpeningRecipient,
} from '@omne-harness/agent-contract'
import { estimateLiveTokens } from '@omne-harness/model-contract'
import type { ContentBlock } from '@omne-harness/content-block'
import { releaseLoopCall } from './admission-steps.ts'
import type { LoopDrive, Step } from './drive.ts'
import { modelPosition } from './model-call.ts'
import { gatedToolCall, loopAction } from './requests.ts'

type AskedNamed = Extract<LoopRecordEntry, { kind: 'asked' }> &
  Readonly<{ target: Extract<LoopIssueTarget, { kind: 'model' }> }>
type Ready = Extract<Opening, { kind: 'ready' }>
type Prepared =
  | Readonly<{ ready: Ready }>
  | Readonly<{ text: string }>
  | Readonly<{ failure: Failure }>

/** A call of a model by its name: judged as the tool action whose gate it is under, then formed and sent to Model. No message goes into history. */
export class NamedSteps<P, B extends ContentBlock> {
  private readonly host: LoopDrive<P, B>
  private readonly openings = new Map<number, Ready>()

  constructor(host: LoopDrive<P, B>) {
    this.host = host
  }

  /** Asks a live call that opens on the conversation: its opening is prepared first, and the record keeps its digest. */
  async ask(
    read: LoopRecordRead,
    call: number,
    target: AskedNamed['target'],
    fields: Readonly<Record<string, LoopData>>,
  ): Promise<Step> {
    const asked: AskedNamed = { kind: 'asked', call, target, request: fields }
    const ports = this.host.deps.namedCalls
    const named = loopNamedCallOf(target, fields)
    if (ports === undefined || named === null)
      return this.host.commit(read, call, 'ask', { append: [asked] })
    const prepared = await this.prepared(read, call, target, ports, named)
    if ('failure' in prepared) return this.host.unless(prepared.failure)
    if ('text' in prepared) return this.unformed(read, asked, prepared.text, [asked])
    this.openings.set(call, prepared.ready)
    const request = { ...fields, opening: openingDigest(prepared.ready) }
    return this.host.commit(read, call, 'ask', { append: [{ ...asked, request }] })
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
    const opened = conversing(named) ? await this.opened(read, asked, ports, named) : named
    if (!('command' in opened)) return opened.step
    const formed = await ports.form({ ...this.host.at(), action: target.action, call: opened })
    if ('failure' in formed) return this.host.unless(formed.failure)
    if (formed.ok.kind === 'refused') return this.unformed(read, asked, formed.ok.text)
    const { request, fixed } = formed.ok
    return this.host.models.send(read, asked, open, { request, source: fixed })
  }

  private async liveModel(ports: LoopNamedCalls<P>, named: LoopNamedCall) {
    if (named.command !== 'live') return null
    const model = named.fields['model']
    if (typeof model === 'string' && !conversing(named)) return null
    return ports.live({ ...this.host.access, model: typeof model === 'string' ? model : null })
  }

  private async prepared(
    read: LoopRecordRead,
    call: number,
    target: AskedNamed['target'],
    ports: LoopNamedCalls<P>,
    named: LoopNamedCall,
  ): Promise<Prepared> {
    const live = await this.liveModel(ports, named)
    if (live === null) return { text: 'the call is no live call on the conversation' }
    if ('failure' in live) return live
    if (live.ok.kind === 'refused') return { text: live.ok.text }
    const { route, profile, limits } = live.ok
    const inputs = read.inputBatch
    if (inputs === null) return { text: 'the conversation is read only after a take' }
    const advance = this.host.authority
    const conditions = await this.host.deps.conditions.read({
      ...this.host.access,
      advance,
      previous: null,
    })
    if ('failure' in conditions) return conditions
    const opening = await this.host.deps.requests.prepareOpening({
      ...this.host.access,
      advance,
      action: target.action,
      position: modelPosition(this.host.execution, call),
      history: read.history,
      inputs,
      conditions: conditions.ok,
      recipient: { route, profile, limits },
      instructions: String(named.fields['instructions']),
      definition: this.host.definition,
    })
    if ('failure' in opening) return opening
    return opening.ok.kind === 'ready'
      ? { ready: opening.ok }
      : { text: `the conversation cannot be read for the opening: ${opening.ok.reason}` }
  }

  /** The call with its opening: the prepared instructions before the node's own, the prepared history as its history. */
  private async opened(
    read: LoopRecordRead,
    asked: AskedNamed,
    ports: LoopNamedCalls<P>,
    named: LoopNamedCall,
  ): Promise<LoopNamedCall | Readonly<{ step: Step }>> {
    const kept = this.openings.get(asked.call)
    const prepared =
      kept === undefined
        ? await this.prepared(read, asked.call, asked.target, ports, named)
        : { ready: kept }
    if ('failure' in prepared) return { step: await this.host.unless(prepared.failure) }
    if ('text' in prepared) return { step: await this.unformed(read, asked, prepared.text) }
    this.openings.delete(asked.call)
    const { ready } = prepared
    const fields = Object.fromEntries(
      Object.entries(named.fields).filter(
        ([name]) => name !== 'conversation' && name !== 'opening',
      ),
    )
    const history: LoopData = ready.history.map(turn => ({ ...turn }))
    const own = String(named.fields['instructions'])
    return {
      ...named,
      fields: { ...fields, instructions: openingInstructions(ready.instructions, own), history },
    }
  }

  // The call was not formed: it went to no model, and its node leaves by failed.
  private unformed(
    read: LoopRecordRead,
    asked: AskedNamed,
    text: string,
    before: readonly LoopRecordEntry[] = [],
  ): Promise<Step> {
    const { call, target } = asked
    const value = { ok: false, failed: true, text }
    const unformed: LoopRecordEntry = { kind: 'blocked', call, target, by: 'model', reason: text }
    const fed: LoopRecordEntry = { kind: 'fed', call, answer: { kind: 'inline', value } }
    return this.host.commit(read, call, 'unformed', { append: [...before, unformed, fed] })
  }
}

const conversing = (named: LoopNamedCall): boolean => named.fields['conversation'] === true

const routed = (named: LoopNamedCall, recipient: OpeningRecipient): LoopNamedCall => ({
  ...named,
  fields: { ...named.fields, model: recipient.route },
})

/** What the record keeps of an opening: the digest of its instructions and turns, how many turns, their tokens by the estimate. */
export function openingDigest(ready: Pick<Ready, 'instructions' | 'history'>): LoopData {
  const said = JSON.stringify([
    ready.instructions,
    ready.history.map(turn => [turn.role, turn.text]),
  ])
  return {
    digest: `sha256:${createHash('sha256').update(said).digest('hex')}`,
    messages: ready.history.length,
    tokens: ready.history.reduce((sum, turn) => sum + estimateLiveTokens(turn.text), 0),
  }
}
