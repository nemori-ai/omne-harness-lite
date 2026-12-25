import {
  canonicalDigest,
  type OwedFileChanges,
  type PendingCall,
  type ToolLedgerFileChanges,
} from '@omne-harness/tool'
import type { ToolCallRoot, ToolFailure, ToolInstanceTouches } from '@omne-harness/tool-contract'

export type InstanceRoot = NonNullable<ToolCallRoot['workspace']>

/** Whoever keeps a record of the files. Answers why it could not be told now, and is then told again; null once it was. A host without one tells nobody, and nothing stays owed. */
export type FileChangeKeeper = Readonly<{
  changed(owed: OwedFileChanges, touched: ToolInstanceTouches): Promise<string | null>
  missed(owed: OwedFileChanges, instance: InstanceRoot): Promise<string | null>
}>

export type ChangeTellingInput = Readonly<{
  debts: ToolLedgerFileChanges
  keeper: FileChangeKeeper
  paid(call: PendingCall): void
  warn(message: string): void
  signal: AbortSignal
}>

export type ChangeTelling = Readonly<{ owe(call: PendingCall): void }>

type Due = Readonly<{ key: string; tell(): Promise<string | null> }>

function dueOf(owed: OwedFileChanges, keeper: FileChangeKeeper): readonly Due[] {
  const { touches, request } = owed
  const records = touches.instances
    .filter(({ files }) => files.some(({ kind }) => kind !== 'read'))
    .map(touched => ({
      key: `changed:${touched.instance}`,
      tell: () => keeper.changed(owed, touched),
    }))
  if (touches.isWhole) return records
  const pinned = new Map(
    (request.directory?.roots ?? []).flatMap(({ workspace }) =>
      workspace === null ? [] : [[workspace.instance, workspace] as const],
    ),
  )
  const gaps = [...pinned].map(([instance, workspace]) => ({
    key: `missed:${instance}`,
    tell: () => keeper.missed(owed, workspace),
  }))
  return [...records, ...gaps]
}

type Paying = {
  readonly told: Set<string>
  isAsked: boolean
  waitMs: number
  timer: ReturnType<typeof setTimeout> | null
}

const FIRST_WAIT_MS = 1_000
const LONGEST_WAIT_MS = 60_000

const reasonOf = (failure: ToolFailure): string =>
  'diagnostic' in failure ? failure.diagnostic : failure.kind

/** Pays what the ends of calls owe, from the ledger and in the name of the host. */
export function createChangeTelling(input: ChangeTellingInput): ChangeTelling {
  const { debts, keeper, signal } = input
  const paying = new Map<string, Paying>()

  /** Why it is still owed; else whether anything was. */
  async function pay(call: PendingCall, { told }: Paying): Promise<string | boolean> {
    const owed = await debts.owed(call)
    if ('failure' in owed) return reasonOf(owed.failure)
    if (owed.ok === null) return false
    const whys: string[] = []
    for (const { key, tell } of dueOf(owed.ok, keeper)) {
      if (told.has(key)) continue
      const why = await tell().catch(String)
      if (why === null) told.add(key)
      else whys.push(why)
    }
    if (whys[0] !== undefined) return whys[0]
    const paid = await debts.told(owed.ok)
    return 'failure' in paid ? reasonOf(paid.failure) : true
  }

  async function run(call: PendingCall, key: string, held: Paying): Promise<void> {
    held.timer = null
    held.isAsked = false
    const outcome = await pay(call, held).catch(String)
    if (signal.aborted || paying.get(key) !== held) return
    if (typeof outcome === 'string') {
      const { waitMs } = held
      if (waitMs === FIRST_WAIT_MS || waitMs === LONGEST_WAIT_MS)
        input.warn(
          `what the call ${call.call} changed is not told yet: ${outcome}; it is told again in ${waitMs} ms`,
        )
      held.waitMs = Math.min(waitMs * 2, LONGEST_WAIT_MS)
      held.timer = setTimeout(() => void run(call, key, held), waitMs)
      held.timer.unref()
      return
    }
    if (!outcome && held.isAsked) return run(call, key, held)
    paying.delete(key)
    if (outcome) input.paid(call)
  }

  const close = () => {
    for (const { timer } of paying.values()) if (timer !== null) clearTimeout(timer)
    paying.clear()
  }
  signal.addEventListener('abort', close, { once: true })

  return {
    owe(call) {
      if (signal.aborted) return
      const key = canonicalDigest([call.tenant, call.call])
      const known = paying.get(key)
      if (known !== undefined) {
        known.isAsked = true
        return
      }
      const held: Paying = {
        told: new Set(),
        isAsked: false,
        waitMs: FIRST_WAIT_MS,
        timer: null,
      }
      paying.set(key, held)
      void run(call, key, held)
    },
  }
}
