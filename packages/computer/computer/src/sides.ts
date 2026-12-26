import {
  AGENT_HOLD,
  dueAt,
  handoverOf,
  stepHandover,
  type Handover,
  type HandoverEffect,
  type HandoverEvent,
  type Hold,
  type Reply,
  type Word,
  type WordKind,
} from '@omne-harness/handover'
import type { DesktopAccount } from './account.ts'
import type { Timers } from './timers.ts'

const AGAIN_MS = 1000
const TELL_AGAIN_MS = 5000

/** What must outlive the process of a window that is not simply the agent's; `word`: what its agent is still to be told. */
export type KeptSide = Readonly<{
  hold: Hold
  word: Readonly<{ name: string; what: WordKind }> | null
  interrupted: boolean
  returnAfterMs: number | null
}>

export type SideWord = Readonly<{ name: string; what: WordKind; window: string }>
/** `interrupted`: it was at work and stopped for that, so that it is to hear when it may go on. */
export type Heard = 'interrupted' | 'heard' | 'not-told'

/** Whoever keeps the account now does not have it, so nobody is told that it is so. */
export class NotOnDisk extends Error {
  constructor() {
    super('this is not on the disk')
  }
}

export type SideDeps = Readonly<{
  account: Pick<DesktopAccount, 'side'>
  timers: Timers
  /** Of the one who keeps this account now: what it says is never taken for what one before it said. */
  tenure: string
  cut: (window: string) => Promise<unknown>
  ownerOf: (window: string) => string | undefined
  tell: (scope: string, word: SideWord) => Promise<Heard>
  close: (scope: string, token: string) => Promise<boolean>
  changed: () => void
}>

type Side = {
  state: Handover
  word: Readonly<{ number: number; name: string }> | null
  disk: string
  keeping: Promise<void> | undefined
  telling: boolean
  over: Promise<unknown>
  lapse: (() => void) | undefined
}

const PLAIN = JSON.stringify(null)
const rowOf = ({ state, word }: Side): KeptSide | null => {
  const { hold, owed, interrupted, returnAfterMs } = state
  if (hold.holder === 'agent' && !hold.locked && owed === null && !interrupted) return null
  const told = owed && word?.number === owed.number ? { name: word.name, what: owed.what } : null
  return { hold, word: told, interrupted, returnAfterMs }
}

/** Whose each window is while a person may want it: on the disk before anybody hears that it is so. */
export class Sides {
  private readonly deps: SideDeps
  private readonly all = new Map<string, Side>()
  private outer: (window: string) => boolean = () => false
  over = false

  constructor(deps: SideDeps) {
    this.deps = deps
  }

  read(rows: Readonly<Record<string, KeptSide>>): void {
    for (const [window, row] of Object.entries(rows)) {
      const { hold, word, interrupted, returnAfterMs } = row
      const owed = word && { number: 1, what: word.what }
      const state = { ...handoverOf(hold, this.now()), turn: 1, owed, interrupted, returnAfterMs }
      const side = this.made(window, state)
      side.word = word && { number: 1, name: word.name }
      side.disk = JSON.stringify(row)
      this.follow(window, side)
    }
  }

  of(window: string): Handover | undefined {
    return this.all.get(window)?.state
  }
  get windows(): readonly (readonly [string, Handover])[] {
    return [...this.all].map(([window, { state }]) => [window, state])
  }
  get standing(): readonly string[] {
    return [...this.all].flatMap(([window, side]) => (rowOf(side) === null ? [] : [window]))
  }
  why(window: string): 'locked' | 'with-person' | undefined {
    const hold = this.of(window)?.hold
    if (hold === undefined) return undefined
    return hold.locked ? 'locked' : hold.holder === 'person' ? 'with-person' : undefined
  }

  widened(outer: (window: string) => boolean): void {
    this.outer = outer
    for (const [window, { state }] of this.all)
      if (state.outer !== outer(window))
        this.apply(window, { kind: 'outer', locked: outer(window), now: this.now() })
  }

  async take(window: string, returnAfterMs: number | null): Promise<void> {
    this.apply(window, { kind: 'take', returnAfterMs, now: this.now() })
    await this.settled(window)
  }
  async lock(window: string): Promise<void> {
    this.apply(window, { kind: 'lock', now: this.now() })
    await this.settled(window)
  }
  async unlock(window: string): Promise<void> {
    this.apply(window, { kind: 'unlock', now: this.now() })
    await this.settled(window)
  }
  async giveBack(window: string, did: Reply['did']): Promise<Reply | null> {
    this.apply(window, { kind: 'give-back', did, now: this.now() })
    const reply = this.of(window)?.reply ?? null
    await this.settled(window)
    return reply
  }
  replied(window: string, token: string, heard: boolean): void {
    this.apply(window, { kind: 'replied', token, heard })
  }
  async ask(window: string, token: string, returnAfterMs: number | null): Promise<boolean> {
    const event = { kind: 'ask', token, returnAfterMs, now: this.now() } as const
    const well = !refuses(this.apply(window, event))
    await this.settled(window)
    return well
  }
  async wake(window: string, token: string, answered: boolean): Promise<boolean> {
    const well = !refuses(this.apply(window, { kind: 'wake', token, answered, now: this.now() }))
    await this.settled(window)
    return well
  }
  async rested(window: string): Promise<void> {
    await this.all.get(window)?.over
  }
  touched(window: string): void {
    if (this.of(window)?.hold.holder === 'person')
      this.apply(window, { kind: 'touch', now: this.now() })
  }

  left(window: string): void {
    if (this.all.has(window)) this.apply(window, { kind: 'left', now: this.now() })
  }
  closed(window: string): void {
    const side = this.all.get(window)
    if (side === undefined) return
    side.lapse?.()
    this.all.delete(window)
    side.state = handoverOf()
    void this.keep(window, side)
    this.deps.changed()
  }
  end(): void {
    this.over = true
    for (const side of this.all.values()) side.lapse?.()
  }

  private now(): number {
    return this.deps.timers.now()
  }
  private made(window: string, state: Handover): Side {
    const outer = this.outer(window)
    const side: Side = {
      state: { ...state, outer },
      word: null,
      disk: PLAIN,
      keeping: undefined,
      telling: false,
      over: Promise.resolve(),
      lapse: undefined,
    }
    this.all.set(window, side)
    return side
  }

  private apply(window: string, event: HandoverEvent): readonly HandoverEffect[] {
    const side = this.all.get(window) ?? this.made(window, handoverOf(AGENT_HOLD, this.now()))
    const { state, effects } = stepHandover(side.state, event)
    side.state = state
    for (const effect of effects) {
      if (effect.do === 'cut') side.over = this.deps.cut(window).catch(() => undefined)
      if (effect.do === 'close') void this.close(window, effect.token)
    }
    this.follow(window, side)
    return effects
  }
  private follow(window: string, side: Side): void {
    const { owed } = side.state
    if (owed !== null && side.word?.number !== owed.number) {
      const name = `${window}/${this.deps.tenure}/${String(owed.number)}/${owed.what}`
      side.word = { number: owed.number, name }
    }
    void this.keep(window, side)
    void this.tell(window, side)
    this.count(window, side)
    this.deps.changed()
  }

  private async settled(window: string): Promise<void> {
    const side = this.all.get(window)
    await Promise.all([side?.over, side?.keeping])
    if (this.over && side && JSON.stringify(rowOf(side)) !== side.disk) throw new NotOnDisk()
  }
  private keep(window: string, side: Side): Promise<void> {
    side.keeping ??= this.written(window, side)
    return side.keeping
  }
  private async written(window: string, side: Side): Promise<void> {
    await Promise.resolve()
    for (;;) {
      const row = rowOf(side)
      const text = JSON.stringify(row)
      if (this.over || text === side.disk) {
        side.keeping = undefined
        return
      }
      if (await this.deps.account.side(window, row).catch(() => false)) side.disk = text
      else await this.waits(AGAIN_MS)
    }
  }
  private waits(ms: number): Promise<void> {
    return new Promise(done => void this.deps.timers.after(ms, done))
  }

  /** Not before the last key has gone by and the disk has it: what is told is so, and is told under the same name again. */
  private async tell(window: string, side: Side): Promise<void> {
    if (side.telling || side.state.owed === null) return
    side.telling = true
    try {
      while (!this.over && this.all.get(window) === side && side.state.owed !== null) {
        const { number, what }: Word = side.state.owed
        await side.over
        await side.keeping
        if (side.state.owed?.number !== number) continue
        const scope = this.deps.ownerOf(window)
        const word = { name: side.word!.name, what, window }
        const heard =
          scope === undefined
            ? 'heard'
            : await this.deps.tell(scope, word).catch(() => 'not-told' as const)
        if (heard === 'not-told') await this.waits(TELL_AGAIN_MS)
        else if (this.all.get(window) === side)
          this.apply(window, { kind: 'heard', number, interrupted: heard === 'interrupted' })
      }
    } finally {
      side.telling = false
    }
  }

  private count(window: string, side: Side): void {
    side.lapse?.()
    side.lapse = undefined
    const at = dueAt(side.state)
    if (at === null || this.over) return
    side.lapse = this.deps.timers.after(Math.max(0, at - this.now()), () => {
      if (this.all.get(window) === side) this.apply(window, { kind: 'due', now: this.now() })
    })
  }
  private async close(window: string, token: string): Promise<void> {
    const scope = this.deps.ownerOf(window)
    const well = scope !== undefined && (await this.deps.close(scope, token).catch(() => false))
    if (!this.all.has(window)) return
    this.apply(window, { kind: 'closed', token, well, now: this.now(), againMs: AGAIN_MS * 60 })
  }
}

const refuses = (effects: readonly HandoverEffect[]) =>
  effects.some(({ do: what }) => what === 'refuse')
