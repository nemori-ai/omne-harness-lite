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
    | Readonly<{ kind: 'unknown' }>
    | Readonly<{ kind: 'failed'; why: string }>
  >
}>

/** `wanted` is null while it is not known, and then nothing goes along; `shown` is as it was last read or put. */
export type LookingChoiceState = Readonly<{
  wanted: boolean | null
  shown: boolean | null
  isSaving: boolean
  failure: string | null
}>

const NAME = 'session.looking-at'
const FORMAT = 'omne/looking-at@1'
const CHANGED_ELSEWHERE = '别处刚改过，这里已经换成那边的'
const READ_AGAIN_MS = 10_000
const NO_WORD = '没有等到答复，不知道设上没有'
const AS_IT_IS = '没有等到答复，账号上现在是这样'
/** What is said once it is read, unless it reads `unlessIt`; and what while it cannot be. */
type Since = Readonly<{ told: string | null; unlessIt: string | null; unread: string | null }>
const NOTHING: Since = { told: null, unlessIt: null, unread: null }
const UNKNOWN: LookingChoiceState = {
  wanted: null,
  shown: null,
  isSaving: false,
  failure: null,
}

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
  #isAsking = false
  #since: Since = NOTHING
  #again: ReturnType<typeof setTimeout> | undefined

  readonly read = (): LookingChoiceState => this.#state

  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener)
    return () => void this.#listeners.delete(listener)
  }

  /** Another keeper, or another person signed in; null while there is nobody. */
  follow(keeper: AccountPreferences | null): void {
    this.#keeper = keeper
    this.#since = NOTHING
    this.#tell(UNKNOWN)
    void this.#load()
  }

  refresh(): void {
    if (!this.#isAsking) void this.#load()
  }

  async set(wanted: boolean): Promise<void> {
    const keeper = this.#keeper
    const before = this.#state.wanted
    if (keeper === null || before === null || this.#state.isSaving) return
    const turn = this.#begin()
    this.#tell({ wanted, shown: wanted, isSaving: true, failure: null })
    const value = JSON.stringify({ format: FORMAT, on: wanted })
    const answer = await keeper.write(NAME, value, this.#revision)
    if (this.#turn !== turn) return
    switch (answer.kind) {
      case 'conflict':
        this.#since = { ...NOTHING, told: CHANGED_ELSEWHERE }
        return this.#load()
      case 'unknown':
        this.#since = { told: AS_IT_IS, unlessIt: value, unread: NO_WORD }
        return this.#load()
      case 'written':
        this.#revision = answer.revision
        return this.#settle({ wanted, shown: wanted, isSaving: false, failure: null })
      case 'failed':
        this.#settle({ wanted: before, shown: before, isSaving: false, failure: answer.why })
    }
  }

  async #load(): Promise<void> {
    const keeper = this.#keeper
    const turn = this.#begin()
    if (keeper === null) return this.#settle(this.#state)
    const answer = await keeper.read(NAME)
    if (this.#turn !== turn) return
    const { told, unlessIt, unread } = this.#since
    if (answer.kind === 'read') {
      this.#since = NOTHING
      this.#revision = answer.revision
      const wanted = wantedOf(answer.value)
      const failure = unlessIt !== null && answer.value === unlessIt ? null : told
      return this.#settle({ wanted, shown: wanted, isSaving: false, failure })
    }
    const { shown } = this.#state
    this.#settle({ wanted: null, shown, isSaving: false, failure: unread ?? answer.why })
    this.#again = setTimeout(() => void this.#load(), READ_AGAIN_MS)
  }

  #settle(state: LookingChoiceState): void {
    this.#isAsking = false
    this.#tell(state)
  }

  #begin(): object {
    clearTimeout(this.#again)
    this.#turn = {}
    this.#isAsking = true
    return this.#turn
  }

  #tell(state: LookingChoiceState): void {
    this.#state = state
    for (const listener of Array.from(this.#listeners)) listener()
  }
}
