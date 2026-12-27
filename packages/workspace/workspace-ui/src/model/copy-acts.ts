import type { ClientOf } from '@omne-harness/sdk/core'
import type { WorkspaceProtocol } from '@omne-harness/workspace-protocol'
import { commit, recheck, type CommitName, type Pending, type Told } from './commits.ts'
import { Listeners } from './listeners.ts'

/** What a person asked of one copy or one landing: on its way, or what they are told of it. */
export type Act = Readonly<{ doing: CommitName }> | Readonly<{ told: Told }>

/** One commit at a time on each copy and each landing. What came of it stays until it is done, asked again or put
 *  away, wherever the person goes meanwhile. */
export class CopyActs {
  readonly told = new Listeners()
  private readonly acts = new Map<string, Act>()
  private readonly client: ClientOf<WorkspaceProtocol>

  constructor(client: ClientOf<WorkspaceProtocol>) {
    this.client = client
  }

  of(id: string): Act | null {
    return this.acts.get(id) ?? null
  }

  send(id: string, pending: Pending): Promise<boolean> {
    return this.run(id, pending.name, () => commit(this.client, pending))
  }

  askAgain(id: string): Promise<boolean> {
    const act = this.acts.get(id)
    const pending = act !== undefined && 'told' in act ? act.told.pending : null
    return pending === null
      ? Promise.resolve(false)
      : this.run(id, pending.name, () => recheck(this.client, pending))
  }

  /** What a person asked could not be sent at all. */
  refuse(id: string, text: string): void {
    this.acts.set(id, { told: { text, tone: 'danger', changed: false, pending: null } })
    this.told.tell()
  }

  putAway(id: string): void {
    const act = this.acts.get(id)
    if (act === undefined || 'doing' in act) return
    this.acts.delete(id)
    this.told.tell()
  }

  /** Answers whether it was done. */
  private async run(id: string, doing: CommitName, next: () => Promise<Told>): Promise<boolean> {
    const before = this.acts.get(id)
    if (before !== undefined && 'doing' in before) return false
    this.acts.set(id, { doing })
    this.told.tell()
    const told = await next()
    if (told.text === null) this.acts.delete(id)
    else this.acts.set(id, { told })
    this.told.tell()
    return told.changed
  }
}
