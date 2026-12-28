import type { ClientOf } from '@omne-harness/sdk/core'
import type { WorkspaceProtocol } from '@omne-harness/workspace-protocol'
import { commit, notDone, recheck, type CommitName, type Pending, type Told } from './commits.ts'
import { Listeners } from './listeners.ts'

type Over = (isDone: boolean) => Promise<void> | void
/** What a person asked of one copy or one landing: on its way, or what they are told of it. */
export type Act =
  | Readonly<{ doing: CommitName; end: Promise<boolean> }>
  | Readonly<{ told: Told; over: Over }>

type Step = Readonly<{
  name: CommitName
  run: () => Promise<Told>
  /** Called whenever it is over, also when only asking again told how it ended; it is still taken until this is. */
  over?: Over
}>

const pendingOf = (act: Act | undefined): Pending | null =>
  act !== undefined && 'told' in act ? act.told.pending : null

/** One thing at a time with each copy and each landing, taken from the press on until all of it is over. What came
 *  of it stays until it is done, asked again or put away, wherever the person goes meanwhile. */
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

  doing(id: string): CommitName | null {
    const act = this.acts.get(id)
    return act !== undefined && 'doing' in act ? act.doing : null
  }

  commit(pending: Pending): Promise<Told> {
    return commit(this.client, pending)
  }

  send(id: string, pending: Pending, over?: Over): Promise<boolean> {
    return this.do(id, {
      name: pending.name,
      run: () => this.commit(pending),
      ...(over !== undefined && { over }),
    })
  }

  /** Answers whether it was done. Asked again meanwhile it is the same; and what is not known of the last is asked
   *  after first, so that nothing is done twice. */
  do(id: string, { name, run, over = () => undefined }: Step): Promise<boolean> {
    const last = pendingOf(this.acts.get(id))
    return this.start(id, { name, over }, async () => {
      if (last === null) return run()
      const known = await recheck(this.client, last)
      return known.pending !== null || (known.changed && last.name === name) ? known : run()
    })
  }

  askAgain(id: string): Promise<boolean> {
    const act = this.acts.get(id)
    const pending = pendingOf(act)
    return act === undefined || !('told' in act) || pending === null
      ? Promise.resolve(false)
      : this.start(id, { name: pending.name, over: act.over }, () => recheck(this.client, pending))
  }

  refuse(id: string, text: string): void {
    this.keep(id, { text, tone: 'danger', changed: false, pending: null })
  }

  putAway(id: string): void {
    if (this.doing(id) !== null || !this.acts.delete(id)) return
    this.told.tell()
  }

  private start(
    id: string,
    { name, over }: Required<Omit<Step, 'run'>>,
    run: () => Promise<Told>,
  ): Promise<boolean> {
    const before = this.acts.get(id)
    if (before !== undefined && 'doing' in before) return before.end
    const end = Promise.resolve()
      .then(run)
      .catch(() => notDone(name, null))
      .then(async told => {
        await over(told.changed)
        this.keep(id, told, over)
        return told.changed
      })
    this.acts.set(id, { doing: name, end })
    this.told.tell()
    return end
  }

  private keep(id: string, told: Told, over: Over = () => undefined): void {
    if (told.text === null) this.acts.delete(id)
    else this.acts.set(id, { told, over })
    this.told.tell()
  }
}
