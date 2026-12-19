import type { ContentBlock } from '@omne-harness/content-block'
import type * as M from '@omne-harness/model-contract'
import { invocationParts } from '../identities.ts'
import type { LoopDrive } from './drive.ts'

type Wish = Readonly<{ runningMs: number; idleMs: number }>

/** The run keeps one call warm: the one it asked last. The end of the run lets it go, or aims it at the idle span. */
export class WarmthSteps<P, B extends ContentBlock> {
  private readonly host: LoopDrive<P, B>
  private kept: M.ModelCallId | null = null
  private read: Wish | null = null
  constructor(host: LoopDrive<P, B>) {
    this.host = host
  }
  /** The run adopts what its tenant wants where it first reads it; a read that fails is tried again. */
  private async wish(): Promise<Wish | null> {
    if (this.read !== null) return this.read
    const port = this.host.deps.warmth
    if (port === undefined || this.host.deps.models.warmth === undefined) return null
    const read = await port.wish(this.host.access).catch(() => null)
    this.read = read !== null && 'ok' in read ? read.ok : null
    return this.read
  }
  private async aim(call: M.ModelCallId, until: string | null): Promise<void> {
    const warmth = this.host.deps.models.warmth
    if (warmth === undefined) return
    const access = { ...this.host.access, call }
    const aimed = until === null ? warmth.release(access) : warmth.keep({ ...access, until })
    await Promise.resolve(aimed).catch(() => undefined)
  }
  private async at(span: number): Promise<string | null> {
    if (span <= 0) return null
    const now = await this.host.deps.clock.now()
    return 'ok' in now ? new Date(Date.parse(now.ok) + span).toISOString() : null
  }
  /** What an admission of this run carries: until when its chain is wanted warm, or nothing. */
  async wished(): Promise<Readonly<{ until: string }> | undefined> {
    const wish = await this.wish()
    const until = wish === null ? null : await this.at(wish.runningMs)
    return until === null ? undefined : { until }
  }
  /** The call was admitted: the one before it is let go, and this one is the one kept where it carried a wish. */
  async admitted(reference: M.ModelInvocationRef, wished: boolean): Promise<void> {
    const { call } = invocationParts(reference, this.host.access.tenant)
    if (this.kept !== null && this.kept !== call) await this.aim(this.kept, null)
    this.kept = wished ? call : null
  }
  async cool(): Promise<void> {
    const call = this.kept
    if (call === null) return
    this.kept = null
    const wish = await this.wish()
    await this.aim(call, wish === null ? null : await this.at(wish.idleMs))
  }
}
