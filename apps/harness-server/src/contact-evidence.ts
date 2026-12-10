import type { Context } from '@deepseek-ai/cordis'
import type { DurableEvidence } from '@omne-harness/agent-contract'
import type { DomainRef, HeldEpoch } from '@omne-harness/sql-contract'
import { lostContactBy, type StateLock } from './state-lock.ts'

const OWNER = '@omne-harness/harness-server'

type About = Readonly<{ tenant: unknown; execution: string }>

/** The proof that work this process does not run is gone, as each host asks for it. */
export type ContactEvidence = Readonly<{
  agent(instance: string, about: About): DurableEvidence | null | Promise<DurableEvidence | null>
  call(call: string): DurableEvidence | null
  tool(instance: string): DurableEvidence | null
}>

/** The one process of a state directory: it holds the directory's lock, so whatever it does not run is gone. */
export function lockEvidence(lock: () => StateLock | undefined): ContactEvidence {
  return {
    agent: lostContactBy(lock, 'instance'),
    call: lostContactBy(lock, 'call'),
    tool: lostContactBy(lock, 'instance'),
  }
}

/** What a worker holds, as its session storage tells it once it is assembled. */
export type UnitHolds = Readonly<{
  holding: HeldEpoch
  /** The unit of this worker's execution slot: the model and tool facts of the slot are this process's alone. */
  slot: DomainRef
  /** Asks for the slot unit again after the storage service came back; the answer shows in `holding`. */
  reclaimSlot(): void
  sessionOf(about: About): Promise<DomainRef | undefined>
  file?(domain: DomainRef): Readonly<{ dev: number; ino: number }> | undefined
}>

export type ProcessIdentity = Readonly<{ pid: number; startedAt: string }>

const ownProcess = (): ProcessIdentity => ({
  pid: process.pid,
  startedAt: new Date(Math.round(performance.timeOrigin)).toISOString(),
})

const keyOf = (domain: DomainRef): string =>
  `${domain.scope.kind === 'tenant' ? domain.scope.tenant : 'system'}/${domain.transactionDomain}`

/** A worker of a daemon: it proves only for the units it holds, and names the unit and the epoch in the proof. */
export class UnitEvidence implements ContactEvidence {
  #holds: UnitHolds | undefined
  readonly #who: ProcessIdentity

  constructor(who: ProcessIdentity = ownProcess()) {
    this.#who = who
  }

  bind(holds: UnitHolds): () => void {
    this.#holds = holds
    return () => {
      if (this.#holds === holds) this.#holds = undefined
    }
  }

  #under(domain: DomainRef, digest: string): DurableEvidence | null {
    const epoch = this.#holds?.holding(domain)
    if (epoch === undefined) return null
    const file = this.#holds?.file?.(domain)
    const by = `pid=${String(this.#who.pid)} started=${this.#who.startedAt}`
    const on = file === undefined ? '' : ` file=${String(file.dev)}:${String(file.ino)}`
    return {
      owner: OWNER,
      record: 'unit-lock',
      revision: `${keyOf(domain)}@${String(epoch)} ${by}${on}`,
      digest,
    }
  }

  #slot(digest: string): DurableEvidence | null {
    const holds = this.#holds
    if (holds === undefined) return null
    const proof = this.#under(holds.slot, digest)
    if (proof === null) holds.reclaimSlot()
    return proof
  }

  async agent(instance: string, about: About): Promise<DurableEvidence | null> {
    const session = await this.#holds?.sessionOf(about)
    return session === undefined ? null : this.#under(session, `instance:${instance}`)
  }

  call(call: string): DurableEvidence | null {
    return this.#slot(`call:${call}`)
  }

  tool(instance: string): DurableEvidence | null {
    return this.#slot(`instance:${instance}`)
  }
}

const held = new WeakMap<Context, UnitEvidence>()

export function holdUnitEvidence(root: Context, evidence: UnitEvidence): void {
  held.set(root, evidence)
}

export function unitEvidenceOf(ctx: Context): UnitEvidence | undefined {
  return held.get(ctx.root)
}
