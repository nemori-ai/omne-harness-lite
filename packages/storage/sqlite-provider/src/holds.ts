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
  readonly #versions = new Map<string, number>()
  #generation = 0

  constructor(holder: StorageHolder | undefined, ask: Open) {
    this.#holder = holder
    this.#ask = ask
  }

  #bump(domain: string): number {
    const next = (this.#versions.get(domain) ?? 0) + 1
    this.#versions.set(domain, next)
    return next
  }

  async open(domain: string, owner: string): Promise<OpenAnswer> {
    const generation = this.#generation
    const version = this.#versions.get(domain) ?? 0
    const answer = await this.#ask(domain, owner)
    if (
      answer.kind === 'opened' &&
      this.#generation === generation &&
      (this.#versions.get(domain) ?? 0) === version
    )
      this.#epochs.set(domain, answer.epoch)
    return answer
  }

  released(domain: string): void {
    this.#bump(domain)
    this.#epochs.delete(domain)
    this.#claiming.delete(domain)
  }

  /** What the ledger just said of the domain replaces what this connection remembered. */
  stood(domain: string, answer: StandAnswer): void {
    this.#bump(domain)
    if (answer.kind === 'opened') this.#epochs.set(domain, answer.epoch)
    if (answer.kind === 'held') this.#epochs.delete(domain)
  }

  lost(): void {
    this.#generation += 1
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
