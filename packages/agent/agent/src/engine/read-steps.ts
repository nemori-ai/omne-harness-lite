import type { ContentBlock } from '@omne-harness/content-block'
import type { LoopData, LoopRecordEntry, LoopRecordRead } from '@omne-harness/agent-contract'
import type { LoopDrive, Step } from './drive.ts'
import { readRequest, type LoopRead } from './loop-request.ts'
import { loopRead } from './requests.ts'

// runtime_context and media: a port answers at once, so the read is asked and fed in one commit; it never goes out.

type Answered = Readonly<{ value: LoopData; blocked: string | null }> | Readonly<{ step: Step }>

const NO_READER = 'no reader of the runtime context is assembled'
const NO_MEDIA = 'no reader of media is assembled'

export class ReadSteps<P, B extends ContentBlock> {
  private readonly host: LoopDrive<P, B>

  constructor(host: LoopDrive<P, B>) {
    this.host = host
  }

  async read(read: LoopRecordRead, call: number, asked: LoopRead): Promise<Step> {
    const answered = asked.from === 'media' ? await this.media(asked) : await this.context(asked)
    if ('step' in answered) return answered.step
    const target = { kind: 'read' as const, from: asked.from, action: loopRead(call) }
    const blocked: LoopRecordEntry[] =
      answered.blocked === null
        ? []
        : [{ kind: 'blocked', call, target, by: 'assembly', reason: answered.blocked }]
    return this.host.commit(read, call, 'read', {
      append: [
        { kind: 'asked', call, target, request: readRequest(asked) },
        ...blocked,
        { kind: 'fed', call, answer: { kind: 'inline', value: answered.value } },
      ],
    })
  }

  private async context({
    blocks,
  }: Extract<LoopRead, { from: 'runtime_context' }>): Promise<Answered> {
    const ports = this.host.deps.contextReads
    if (ports === undefined) return { value: { unavailable: NO_READER }, blocked: null }
    const told = await ports.read({ ...this.host.at(), blocks })
    if ('failure' in told) return { step: await this.host.unless(told.failure) }
    const { ok } = told
    const value: LoopData =
      ok.kind === 'read'
        ? { values: { ...ok.values }, missing: ok.missing.map(item => ({ ...item })) }
        : { [ok.kind]: ok.reason }
    return { value, blocked: null }
  }

  private async media({ ref, as }: Extract<LoopRead, { from: 'media' }>): Promise<Answered> {
    const ports = this.host.deps.media
    if (ports === undefined)
      return { value: { ok: false, blocked: 'assembly', text: NO_MEDIA }, blocked: NO_MEDIA }
    const told = await ports.represent({ ...this.host.access, ref, as })
    if ('failure' in told) return { step: await this.host.unless(told.failure) }
    const { ok } = told
    const value: LoopData =
      ok.kind === 'result' ? { ok: true, data: { ...ok.data } } : { ok: false, text: ok.reason }
    return { value, blocked: null }
  }
}
