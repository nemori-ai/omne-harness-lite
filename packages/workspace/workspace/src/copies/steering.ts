import { type CopyClosed, type WorkspaceCopies } from '@omne-harness/workspace-contract'
import type { CopyRecord } from '../copy-txn.ts'
import { NOT_PERMITTED, tenantText, unavailable } from '../gate.ts'
import { answering } from './landed-asking.ts'
import type { CopyClosing } from './closing.ts'
import type { createComingBack } from './coming-back.ts'
import type { GoingBack } from './going-back.ts'
import { lineOf, type CopiesDependencies } from './dependencies.ts'
import { tenantOf } from './places.ts'
import { seen } from './seen.ts'
import { committed, kept, readIn } from './trouble.ts'
import { viewOf } from './view.ts'

const LATEST = 50

/** What a landing that ended half done left in the source. */
async function leftInSource(
  { store }: Pick<CopiesDependencies<unknown>, 'store'>,
  { copy, state, origin }: CopyRecord,
) {
  if (state.kind !== 'unfinished') return null
  const landings = readIn(await store.landings(origin.source, null, LATEST))
  return landings.find(each => each.isPartly && each.copy === copy)?.files ?? null
}

/** Only what is done in one round is gone back on, so only of that one is it kept how each step found the copy. */
async function beginIn(
  { store, copies, now }: Pick<CopiesDependencies<unknown>, 'store' | 'copies' | 'now'>,
  { copy, workspace, state, more }: CopyRecord,
  run: string,
): Promise<void> {
  if (state.kind === 'closed' || more.run === run) return
  kept(await copies.checkpointsOf(workspace).release(lineOf.steps(copy)))
  committed(await store.onCopies('round-begins', { copy, run, atMs: now() }))
}

/** A copy is discarded, brought back, gone back on or handed to another line, by whoever may. */
export function createSteering<P>(
  deps: CopiesDependencies<P>,
  closing: CopyClosing,
  coming: ReturnType<typeof createComingBack> & Readonly<{ goBack: GoingBack }>,
): Pick<
  WorkspaceCopies<P>,
  'discard' | 'bringBack' | 'beginRound' | 'goBack' | 'continueWith' | 'wasAsked'
> {
  const { store } = deps
  return {
    discard: (access, copy, operation) =>
      answering(async (): Promise<CopyClosed> => {
        const mine = await seen(deps, access, copy)
        if ('kind' in mine) return mine
        const { record, tenant } = mine
        // How long it can be brought back is up to whoever it was built for.
        const terms = await deps.terms(tenantOf(record.origin.tenant))
        if (terms === null) return unavailable('copy-settings')
        const inSource = await leftInSource(deps, record)
        const closed = await closing.close({
          copy,
          tenant,
          why: { kind: 'discarded' },
          keepMs: terms.keepDiscardedMs,
          asOf: null,
          ...(operation !== undefined && { operation }),
        })
        if (closed.kind === 'changed-since') return unavailable('the copy changed meanwhile')
        if (closed.kind !== 'closed') return closed
        if (!closed.copy.isCleared)
          await closing.clear(closed.copy).catch(error => deps.diagnose(String(error)))
        return { kind: 'closed', copy: viewOf(closed.copy), inSource }
      }),

    bringBack: (access, copy, operation) =>
      answering(async () => {
        const mine = await seen(deps, access, copy)
        if ('kind' in mine) return mine
        const { record, tenant } = mine
        const terms = await deps.terms(tenantOf(record.origin.tenant))
        if (terms === null) return unavailable('copy-settings')
        return coming.bringBack(record, tenant, terms, operation ?? null)
      }),

    async beginRound(access, line, run) {
      const tenant = tenantText(access)
      if (tenant === null) return 'none'
      const done = await answering(async () => {
        const all = readIn(await store.copiesFor(tenant, line))
        await Promise.all(all.map(record => beginIn(deps, record, run)))
        // One may have closed by itself until then, and none that is this round's does from here on.
        const closed = readIn(await store.copiesFor(tenant, line)).filter(
          ({ state, why }) => state.kind === 'closed' && why?.kind === 'all-landed',
        )
        if (closed.length === 0) return 'none' as const
        const terms = await deps.terms(access.tenant)
        if (terms === null) return unavailable('copy-settings')
        let isAny = false
        for (const record of closed)
          if ((await coming.bringBack(record, tenant, terms, null)).kind === 'open') isAny = true
        return isAny ? ('reopened' as const) : ('none' as const)
      })
      return typeof done === 'string' ? done : 'unavailable'
    },

    goBack: (access, copy, to) =>
      answering(async () => {
        const mine = await seen(deps, access, copy)
        if ('kind' in mine) return mine
        return mine.record.origin.tenant === mine.tenant
          ? coming.goBack(mine.record, to)
          : NOT_PERMITTED
      }),

    continueWith: (access, copy, line, operation) =>
      answering(async () => {
        const mine = await seen(deps, access, copy)
        if ('kind' in mine) return mine
        const { tenant } = mine
        const { line: from } = mine.record.origin
        const isTaken = from !== line && mine.record.state.kind !== 'closed'
        const inUse = isTaken && (await deps.uses.isInUse({ copy, tenant, line: from }))
        if (inUse === 'unavailable') return unavailable('whoever knows the sessions')
        if (inUse) return { kind: 'refused', reason: 'round-running' } as const
        // A round of that line which begins from here on only shares the copy. What one before it lands is refused below, in the commit itself.
        const asked = { copy, tenant, from, line, operation: operation ?? null, atMs: deps.now() }
        const answer = await store.onCopies('continue-copy', asked)
        if (answer.kind !== 'committed') return { kind: 'unknown' } as const
        const { kind } = answer.value
        if (kind === 'stale') return unavailable('another took it over meanwhile')
        return kind === 'closed' || kind === 'not-built' || kind === 'landing'
          ? ({ kind: 'refused', reason: kind } as const)
          : { kind }
      }),

    async wasAsked(access, { operation, what, copy, line }) {
      const tenant = tenantText(access)
      if (tenant === null) return 'not-done'
      const known = await store.operation(tenant, operation)
      if (known.kind !== 'read') return 'unavailable'
      if (known.value === null) return 'not-done'
      const digest = what === 'continue' ? `${copy} ${line}` : copy
      return known.value.kind === what && known.value.digest === digest ? 'done' : 'conflict'
    },
  }
}
