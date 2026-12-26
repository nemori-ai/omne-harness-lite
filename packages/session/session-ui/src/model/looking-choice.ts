/** Whoever keeps what a person set for themselves, on their account. */
export type AccountPreferences = Readonly<{
  read(
    name: string,
  ): Promise<
    | Readonly<{ kind: 'read'; value: string | null; revision: string }>
    | Readonly<{ kind: 'failed'; why: string }>
  >
  write(
    name: string,
    value: string,
    expected: string,
  ): Promise<
    | Readonly<{ kind: 'written'; revision: string }>
    | Readonly<{ kind: 'conflict'; revision: string }>
    | Readonly<{ kind: 'failed'; why: string }>
  >
}>

/** `wanted` is null while it is not known: then nothing goes along, as the person may have turned it off. */
export type LookingChoiceState = Readonly<{
  wanted: boolean | null
  isSaving: boolean
  failure: string | null
}>

const NAME = 'session.looking-at'
const FORMAT = 'omne/looking-at@1'
const CHANGED_ELSEWHERE = '别处刚改过，这里已经换成那边的'
const READ_AGAIN_MS = 10_000
const UNKNOWN: LookingChoiceState = { wanted: null, isSaving: false, failure: null }

/** Never set is on; what another version of this program wrote is no reason to send anything along. */
function wantedOf(value: string | null): boolean {
  if (value === null) return true
  try {
    const { format, on } = JSON.parse(value) as Readonly<{ format?: unknown; on?: unknown }>
    return format === FORMAT && on === true
  } catch {
    return false
  }
}

/** Whether what is on show goes along with what a person says, as they set it for their account. */
export class LookingChoice {
  readonly #listeners = new Set<() => void>()
  #keeper: AccountPreferences | null = null
  #state = UNKNOWN
  #revision = '0'
  #turn: object | null = null
  #again: ReturnType<typeof setTimeout> | undefined

  readonly read = (): LookingChoiceState => this.#state

  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener)
    return () => void this.#listeners.delete(listener)
  }

  /** Another keeper, or another person signed in; null while there is nobody. */
  follow(keeper: AccountPreferences | null): void {
    this.#keeper = keeper
    this.#tell(UNKNOWN)
    void this.#load()
  }

  close(): void {
    this.follow(null)
  }

  async set(wanted: boolean): Promise<void> {
    const keeper = this.#keeper
    const before = this.#state.wanted
    if (keeper === null || before === null || this.#state.isSaving) return
    const turn = this.#begin()
    this.#tell({ wanted, isSaving: true, failure: null })
    const answer = await keeper.write(
      NAME,
      JSON.stringify({ format: FORMAT, on: wanted }),
      this.#revision,
    )
    if (this.#turn !== turn) return
    if (answer.kind === 'conflict') return this.#load(CHANGED_ELSEWHERE)
    if (answer.kind === 'written') this.#revision = answer.revision
    this.#tell(
      answer.kind === 'written'
        ? { wanted, isSaving: false, failure: null }
        : { wanted: before, isSaving: false, failure: answer.why },
    )
  }

  async #load(failure: string | null = null): Promise<void> {
    const keeper = this.#keeper
    const turn = this.#begin()
    if (keeper === null) return
    const answer = await keeper.read(NAME)
    if (this.#turn !== turn) return
    if (answer.kind === 'read') {
      this.#revision = answer.revision
      return this.#tell({ wanted: wantedOf(answer.value), isSaving: false, failure })
    }
    this.#tell({ wanted: null, isSaving: false, failure: answer.why })
    this.#again = setTimeout(() => void this.#load(), READ_AGAIN_MS)
  }

  #begin(): object {
    clearTimeout(this.#again)
    this.#turn = {}
    return this.#turn
  }

  #tell(state: LookingChoiceState): void {
    this.#state = state
    for (const listener of Array.from(this.#listeners)) listener()
  }
}
