import {
  canonicalDigest,
  type OwedFileChanges,
  type PendingCall,
  type ToolLedgerFileChanges,
} from '@omne-harness/tool'
import type { PinnedInstance, ToolFailure, ToolInstanceTouches } from '@omne-harness/tool-contract'

/** Whoever keeps a record of the files. Answers why it could not be told now, and is then told again; null once it was. */
export type FileChangeKeeper = Readonly<{
  changed(
    owed: OwedFileChanges,
    touched: ToolInstanceTouches,
    triedForMs: number,
  ): Promise<string | null>
  missed(owed: OwedFileChanges, instance: PinnedInstance): Promise<string | null>
}>

/** Past `atMost` calls at once the others wait in the ledger, where the rescan finds them. */
export type FileChangeTelling = Readonly<{ keeper: FileChangeKeeper; atMost: number }>

export type ChangeTellingInput = FileChangeTelling &
  Readonly<{
    debts: ToolLedgerFileChanges
    /** Nothing is owed of the call any more, whoever paid it, and nothing else was to be done for it. */
    over(call: PendingCall): void
    warn(message: string): void
    signal: AbortSignal
  }>

export type ChangeTelling = Readonly<{
  owe(call: PendingCall, isAlone: boolean): void
  /** Whether nothing else is to be done for the call than to tell what it changed; it is then told. */
  takes(call: PendingCall): Promise<boolean>
}>

type Due = Readonly<{ key: string; tell(waitedMs: number): Promise<string | null> }>

function dueOf(owed: OwedFileChanges, keeper: FileChangeKeeper): readonly Due[] {
  const { touches, pinned } = owed
  const records = touches.instances
    .filter(({ files }) => files.some(({ kind }) => kind !== 'read'))
    .map(touched => ({
      key: `changed:${touched.instance}`,
      tell: (waitedMs: number) => keeper.changed(owed, touched, waitedMs),
    }))
  if (touches.isWhole) return records
  const gaps = pinned.map(instance => ({
    key: `missed:${instance.instance}`,
    tell: () => keeper.missed(owed, instance),
  }))
  return [...records, ...gaps]
}

type Paying = {
  readonly told: Set<string>
  isAlone: boolean
  isAsked: boolean
  waitedMs: number
  waitMs: number
  timer: ReturnType<typeof setTimeout> | null
}

const FIRST_WAIT_MS = 1_000
const LONGEST_WAIT_MS = 60_000

const keyOf = ({ tenant, call }: PendingCall) => canonicalDigest([tenant, call])

const reasonOf = (failure: ToolFailure): string =>
  'diagnostic' in failure ? failure.diagnostic : failure.kind

/** Pays what the ends of calls owe, from the ledger and in the name of the host. */
export function createChangeTelling(input: ChangeTellingInput): ChangeTelling {
  const { debts, keeper, atMost, signal } = input
  const paying = new Map<string, Paying>()

  /** Why it is still owed; null when it is not, though another host may have paid it. */
  async function pay(call: PendingCall, { told, waitedMs }: Paying): Promise<string | null> {
    const owed = await debts.owed(call)
    if ('failure' in owed) return reasonOf(owed.failure)
    if (owed.ok === null) return null
    const whys: string[] = []
    for (const { key, tell } of dueOf(owed.ok, keeper)) {
      if (told.has(key)) continue
      const why = await tell(waitedMs).catch(String)
      if (why === null) told.add(key)
      else whys.push(why)
    }
    if (whys[0] !== undefined) return whys[0]
    const paid = await debts.told(owed.ok)
    return 'failure' in paid ? reasonOf(paid.failure) : null
  }

  async function run(call: PendingCall, key: string, held: Paying): Promise<void> {
    held.timer = null
    held.isAsked = false
    const why = await pay(call, held).catch(String)
    if (signal.aborted || paying.get(key) !== held) return
    if (why !== null) {
      const { waitMs } = held
      if (waitMs === FIRST_WAIT_MS || waitMs === LONGEST_WAIT_MS)
        input.warn(
          `what the call ${call.call} changed is not told yet: ${why}; it is told again in ${waitMs} ms`,
        )
      held.waitedMs += waitMs
      held.waitMs = Math.min(waitMs * 2, LONGEST_WAIT_MS)
      held.timer = setTimeout(() => void run(call, key, held), waitMs)
      held.timer.unref()
      return
    }
    if (held.isAsked) return run(call, key, held)
    paying.delete(key)
    if (held.isAlone) input.over(call)
  }

  const close = () => {
    for (const { timer } of paying.values()) if (timer !== null) clearTimeout(timer)
    paying.clear()
  }
  signal.addEventListener('abort', close, { once: true })

  function owe(call: PendingCall, isAlone: boolean): void {
    if (signal.aborted) return
    const key = keyOf(call)
    const known = paying.get(key)
    if (known !== undefined) {
      known.isAsked = true
      known.isAlone ||= isAlone
      return
    }
    if (paying.size >= atMost) return
    const held: Paying = {
      told: new Set(),
      isAlone,
      isAsked: false,
      waitedMs: 0,
      waitMs: FIRST_WAIT_MS,
      timer: null,
    }
    paying.set(key, held)
    void run(call, key, held)
  }

  return {
    owe,
    async takes(call) {
      if (paying.get(keyOf(call))?.isAlone === true) return true
      const owed = await debts.owed(call)
      if ('failure' in owed || owed.ok === null) return false
      owe(call, owed.ok.isAlone)
      return owed.ok.isAlone
    },
  }
}
