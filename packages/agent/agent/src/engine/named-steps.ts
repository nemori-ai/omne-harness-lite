import {
  loopNamedCallOf,
  type ActionId,
  type LoopIssueTarget,
  type LoopRecordEntry,
  type LoopRecordRead,
} from '@omne-harness/agent-contract'
import type { ContentBlock } from '@omne-harness/content-block'
import { releaseLoopCall } from './admission-steps.ts'
import type { LoopDrive, Step } from './drive.ts'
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
    const named = loopNamedCallOf(target, asked.request)
    if (named === null) throw new TypeError(`call ${call} records a request the engine cannot ask`)
    const blocked = (by: string, reason: string) => this.host.block(read, asked, by, reason)
    const ports = this.host.deps.namedCalls
    if (ports === undefined) return blocked('assembly', 'no named model calls are assembled')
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
    const formed = await ports.form({ ...this.host.at(), action: target.action, call: named })
    if ('failure' in formed) return this.host.unless(formed.failure)
    if (formed.ok.kind === 'refused') {
      const { text } = formed.ok
      const value = { ok: false, failed: true, text }
      const unformed: LoopRecordEntry = { kind: 'blocked', call, target, by: 'model', reason: text }
      const fed: LoopRecordEntry = { kind: 'fed', call, answer: { kind: 'inline', value } }
      return this.host.commit(read, call, 'unformed', { append: [unformed, fed] })
    }
    const { request, fixed } = formed.ok
    return this.host.models.send(read, asked, open, { request, source: fixed })
  }
}
