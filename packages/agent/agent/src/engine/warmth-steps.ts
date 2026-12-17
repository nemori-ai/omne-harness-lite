import type { ContentBlock } from '@omne-harness/content-block'
import type * as M from '@omne-harness/model-contract'
import { invocationParts } from '../identities.ts'
import type { LoopDrive } from './drive.ts'

type Wish = Readonly<{ runningMs: number; idleMs: number }>
type Last = () => M.ModelCallId | null

/** The run keeps one call warm: the one it asked last. The end of the run lets it go, or aims it at the idle span. */
export class WarmthSteps<P, B extends ContentBlock> {
  private readonly host: LoopDrive<P, B>
  /** Unread until this drive first asks: a drive that starts anew takes the call its run asked last as the one kept. */
  private kept: M.ModelCallId | null | 'unread' = 'unread'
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
  /** Before a call is asked, the one kept is let go: holding both, the run could wait on its tenant's share for ever. */
  async asking(call: M.ModelCallId, last: Last): Promise<void> {
    const kept = this.kept === 'unread' ? last() : this.kept
    this.kept = kept === call ? call : null
    if (kept === null || kept === call) return
    await this.aim(kept, null)
  }
  /** The call was admitted: it is the one kept where it carried a wish. */
  admitted(reference: M.ModelInvocationRef, wished: boolean): void {
    this.kept = wished ? invocationParts(reference, this.host.access.tenant).call : null
  }
  async cool(): Promise<void> {
    const call = this.kept === 'unread' ? null : this.kept
    if (call === null) return
    this.kept = null
    const wish = await this.wish()
    await this.aim(call, wish === null ? null : await this.at(wish.idleMs))
  }
}
