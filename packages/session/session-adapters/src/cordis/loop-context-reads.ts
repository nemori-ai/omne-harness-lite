import type {
  Failure,
  LoopContextRead,
  LoopContextReads,
  LoopData,
} from '@omne-harness/agent-contract'
import type { TenantId } from '@omne-harness/legal-identity'
import { succeed, type Outcome } from '@omne-harness/operation-result'
import type {
  ReaderEligibilityHandoff,
  ReaderOperations,
  SnapshotResult,
} from '@omne-harness/runtime-context-contract'
import {
  LOOP_SELECTION_BLOCK,
  loopSelectionBlock,
  type SessionId,
  type WorkSnapshot,
} from '@omne-harness/session-contract'
import { openContextScope } from './model-reminder-commit.ts'

export type LoopContextReadPorts<P> = Readonly<{
  /** The session the principal works for, and its work as Session holds it now. */
  work(
    access: Readonly<{ principal: P; tenant: TenantId }>,
  ): Promise<Outcome<Readonly<{ session: SessionId; snapshot: WorkSnapshot }>, Failure>>
  eligibility(): ReaderEligibilityHandoff<P> | undefined
  context(): ReaderOperations | undefined
}>

const unavailable = (reason: string): LoopContextRead => ({ kind: 'unavailable', reason })

// A value the loop records is JSON; a block value that is not reads as missing, never as empty.
function plain(value: unknown): LoopData | undefined {
  try {
    return JSON.parse(JSON.stringify(value)) as LoopData
  } catch {
    return undefined
  }
}

type Snapshot = Extract<SnapshotResult, { kind: 'success' }>['value']

function blockOf(snapshot: Snapshot, block: string): { value: LoopData } | { cause: string } {
  const entry = snapshot.blocks.find(item => item.key === block)
  const value = entry?.state.kind === 'value' ? plain(entry.state.value) : undefined
  if (value !== undefined) return { value }
  const cause = snapshot.missing.find(item => item.key === block)?.cause
  return { cause: cause ?? (entry === undefined ? 'not-readable' : 'uninterpretable') }
}

/** Each named block of the snapshot, or none of them and why: all or none. */
function picked(result: SnapshotResult, blocks: readonly string[]): LoopContextRead {
  if (result.kind === 'refused') return { kind: 'refused', reason: result.reason }
  if (result.kind === 'unknown') return unavailable(result.cause)
  if (result.kind === 'missing')
    return {
      kind: 'read',
      values: {},
      missing: result.items.map(item => ({ block: item.key, cause: item.cause })),
    }
  const values: Record<string, LoopData> = {}
  const missing: { block: string; cause: string }[] = []
  for (const block of blocks) {
    const one = blockOf(result.value, block)
    if ('value' in one) values[block] = one.value
    else missing.push({ block, cause: one.cause })
  }
  return { kind: 'read', values: missing.length === 0 ? values : {}, missing }
}

/** What Session answers itself, from the work it holds: the blocks it registers in no scope. */
function ownBlocks(snapshot: WorkSnapshot, blocks: readonly string[]): Record<string, LoopData> {
  return blocks.includes(LOOP_SELECTION_BLOCK)
    ? { [LOOP_SELECTION_BLOCK]: loopSelectionBlock(snapshot) }
    : {}
}

/** The blocks Session answers joined with those the runtime context reads: all or none. */
function joined(own: Record<string, LoopData>, read: LoopContextRead): LoopContextRead {
  if (read.kind !== 'read' || read.missing.length > 0) return read
  return { ...read, values: { ...read.values, ...own } }
}

/** A loop reads the runtime context as the model of its session would: in the open scope, as a `model` reader. */
export function createLoopContextReads<P>(ports: LoopContextReadPorts<P>): LoopContextReads<P> {
  async function scoped(
    principal: P,
    tenant: TenantId,
    work: Readonly<{ session: SessionId; snapshot: WorkSnapshot }>,
    blocks: readonly string[],
  ): Promise<LoopContextRead> {
    const scope = openContextScope({ tenant, ...work })
    if (scope === null) return unavailable('the session has no open context scope')
    const handoff = ports.eligibility()
    const context = ports.context()
    if (handoff === undefined || context === undefined)
      return unavailable('no runtime context is assembled')
    const handed = await handoff.current({ principal, tenant, scope, consumer: 'model' })
    if (handed.kind === 'refused') return { kind: 'refused', reason: 'eligibility' }
    if (handed.kind !== 'current') return unavailable(`the reader eligibility is ${handed.kind}`)
    const bound = await context.bind(handed.eligibility)
    if (bound.kind === 'refused') return { kind: 'refused', reason: bound.reason }
    if (bound.kind === 'unknown') return unavailable(bound.cause)
    try {
      return picked(await bound.reader.snapshot(), blocks)
    } finally {
      await bound.reader.end()
    }
  }
  return {
    async read({ principal, tenant, blocks }) {
      const work = await ports.work({ principal, tenant })
      if ('failure' in work)
        return work.failure.kind === 'denied'
          ? succeed({ kind: 'refused', reason: 'denied' })
          : work
      const own = ownBlocks(work.ok.snapshot, blocks)
      const others = blocks.filter(block => !(block in own))
      const read: LoopContextRead =
        others.length === 0 && blocks.length > 0
          ? { kind: 'read', values: {}, missing: [] }
          : await scoped(principal, tenant, work.ok, others)
      return succeed(joined(own, read))
    },
  }
}
