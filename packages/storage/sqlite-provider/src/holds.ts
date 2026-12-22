import type {
  CommitOptions,
  CommitRequestV2,
  DomainRef,
  HoldAnswer,
  StandAnswer,
} from '@omne-harness/sql-contract'
import { leaseKeyOf, type OpenAnswer } from './leases.ts'

export type { HoldAnswer }

/** Who a connection holds domains as, and which domains it claims at their first commit. */
export type StorageHolder = Readonly<{ owner: string; claims(domain: DomainRef): boolean }>

type Open = (domain: string, owner: string) => Promise<OpenAnswer>

/** The holds of one connection to the storage service: they end with it, and a commit goes out under them. */
export class Holds {
  readonly #holder: StorageHolder | undefined
  readonly #ask: Open
  readonly #epochs = new Map<string, number>()
  readonly #claiming = new Map<string, Promise<HoldAnswer>>()
  readonly #asking = new Set<{ readonly domain: string; outdated: boolean }>()

  constructor(holder: StorageHolder | undefined, ask: Open) {
    this.#holder = holder
    this.#ask = ask
  }

  open(domain: string, owner: string): Promise<OpenAnswer> {
    return this.#following(domain, () => this.#ask(domain, owner))
  }

  /** Asks the ledger where it stands with the domain; its answer replaces what this connection remembered. */
  stand(domain: string, ask: () => Promise<StandAnswer>): Promise<StandAnswer> {
    return this.#following(domain, ask)
  }

  /** Remembers what the ledger answers, unless the domain was let go meanwhile or a later epoch is known. */
  async #following<A extends OpenAnswer | StandAnswer>(
    domain: string,
    ask: () => Promise<A>,
  ): Promise<A> {
    const asking = { domain, outdated: false }
    this.#asking.add(asking)
    try {
      const answer = await ask()
      if (!asking.outdated) this.#remember(domain, answer)
      return answer
    } finally {
      this.#asking.delete(asking)
    }
  }

  #remember(domain: string, answer: OpenAnswer | StandAnswer): void {
    if (answer.kind === 'unavailable') return
    const known = this.#epochs.get(domain) ?? 0
    if (answer.kind === 'opened' && answer.epoch >= known) this.#epochs.set(domain, answer.epoch)
    if (answer.kind === 'held' && answer.epoch > known) this.#epochs.delete(domain)
  }

  released(domain: string): void {
    for (const asking of this.#asking) if (asking.domain === domain) asking.outdated = true
    this.#epochs.delete(domain)
    this.#claiming.delete(domain)
  }

  lost(): void {
    for (const asking of this.#asking) asking.outdated = true
    this.#epochs.clear()
    this.#claiming.clear()
  }

  /** The epoch this connection holds the domain at now; asking claims nothing. */
  epochOf(domain: string): number | undefined {
    return this.#epochs.get(domain)
  }

  /** The domain is held by this connection once it is opened or already its own; opened again is its own. */
  hold(domain: string): Promise<HoldAnswer> {
    const epoch = this.#epochs.get(domain)
    if (epoch !== undefined) return Promise.resolve({ kind: 'opened', epoch })
    if (this.#holder === undefined)
      return Promise.resolve({ kind: 'unavailable', diagnostic: 'this connection holds as nobody' })
    const claiming = this.#claiming.get(domain)
    if (claiming !== undefined) return claiming
    const asked = this.open(domain, this.#holder.owner).finally(() => this.#claiming.delete(domain))
    this.#claiming.set(domain, asked)
    return asked
  }

  /** The options a commit goes out with: the epoch of the hold on its domain, claimed now when the holder claims it. */
  async under(
    input: CommitRequestV2,
    options: CommitOptions | undefined,
  ): Promise<Readonly<{ options: CommitOptions | undefined }> | Readonly<{ refused: string }>> {
    const { scope, transactionDomain } = input.identity
    const domain = leaseKeyOf(scope, transactionDomain)
    let epoch = this.#epochs.get(domain)
    if (epoch === undefined && this.#holder?.claims({ scope, transactionDomain }) === true) {
      const answer = await this.hold(domain)
      if (answer.kind === 'held') return { refused: 'epoch_not_current' }
      if (answer.kind === 'unavailable') return { refused: answer.diagnostic }
      epoch = answer.epoch
    }
    if (epoch === undefined || options?.epoch !== undefined) return { options }
    return { options: { ...options, epoch } }
  }
}
