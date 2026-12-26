import fc from 'fast-check'
import { expect, it } from 'vitest'
import type { EntryId, SessionId } from '@omne-harness/session-contract'
import { memoryAccess } from '@omne-harness/session-contract/testing'
import { decodeScopeRef, type ScopeRef } from '@omne-harness/runtime-context-contract'
import { fold, upTo, type ContextRecord } from '../src/cordis/context-commits.ts'
import { foldedSessions } from '../src/cordis/context-folds.ts'
import type { ReadRecords, ScopeRecords } from '../src/cordis/context-record-log.ts'

const { tenant, session } = memoryAccess<unknown>('unused')
const bound = { tenant, session }

function scopeRef(ref: string): ScopeRef {
  const decoded = decodeScopeRef({ ref })
  if ('failure' in decoded) throw new Error('fixture: scope')
  return decoded.ok
}
const SCOPES = [scopeRef('one'), scopeRef('two')]
const KEYS = ['test.a', 'test.b'] as const

type Written = Readonly<{ scope: ScopeRef; record: ContextRecord }>
type Act = Readonly<{ what: 'add' | 'remove' | 'step'; scope: number; key: number }>

const actArb = fc.record({
  what: fc.constantFrom('add' as const, 'remove' as const, 'step' as const, 'step' as const),
  scope: fc.nat({ max: 1 }),
  key: fc.nat({ max: 1 }),
})

function written(act: Act, at: number): Written {
  const [scope, key, commit] = [SCOPES[act.scope]!, KEYS[act.key]!, { commit: `c${at}` }]
  const entry = `entry-${at}` as EntryId
  if (act.what === 'step') {
    const committed = [{ key, value: at, updates: [] }]
    const stepCommit = { scope, step: { step: `s${at}` }, committed, pending: [] }
    return {
      scope,
      record: { entry, input: { kind: 'step', commit, tenant, executionEnded: false, stepCommit } },
    }
  }
  const head = { scope, tenant, key, basedOn: at, creating: false }
  const declaration = { kind: 'stateful', persistence: 'checkpointed' } as never
  const change =
    act.what === 'remove'
      ? { ...head, kind: 'remove' as const }
      : { ...head, kind: 'add' as const, bindings: [], required: false, declaration }
  return {
    scope,
    record: { entry, input: { kind: 'registration', commit, change: change as never } },
  }
}

function world() {
  const log: Written[] = []
  const state = { down: false, asked: [] as (EntryId | null)[] }
  const readRecords: ReadRecords<string> = async (_bound, after) => {
    state.asked.push(after)
    if (state.down) return { kind: 'unavailable', diagnostic: 'down' }
    const fresh = log.slice(log.findIndex(({ record }) => record.entry === after) + 1)
    const scopes = new Map<string, ScopeRecords>()
    for (const { scope, record } of fresh) {
      const records = [...(scopes.get(scope.ref)?.records ?? []), record]
      scopes.set(scope.ref, { scope, records })
    }
    const through = fresh.at(-1)?.record.entry ?? after
    return { kind: 'read', principal: 'reader', scopes, through }
  }
  const folds = foldedSessions(readRecords, (at: { session: SessionId }) => at.session)
  return { log, state, folds }
}

it('answers of every scope what its records folded from the first one say, however the log was read before', async () => {
  await fc.assert(
    fc.asyncProperty(
      fc.array(fc.tuple(actArb, fc.constantFrom('read', 'skip', 'down', 'forget')), {
        maxLength: 24,
      }),
      async acts => {
        const { log, state, folds } = world()
        for (const [index, [act, then]] of acts.entries()) {
          log.push(written(act, index))
          if (then === 'skip') continue
          if (then === 'forget') await folds.forget(bound)
          state.down = then === 'down'
          const said = await folds.current(bound, scopes =>
            [...scopes].map(([ref, folding]) => [
              ref,
              folding.last,
              folding.stepCommitted(),
              folding.folded(),
            ]),
          )
          if (then === 'down') {
            expect(said).toEqual({ failure: 'down' })
            continue
          }
          const whole = SCOPES.flatMap(scope => {
            const records = log.filter(at => at.scope === scope).map(({ record }) => record)
            const folding = fold(upTo(records, records.at(-1)?.input.commit ?? null) ?? [])
            return records.length === 0
              ? []
              : [[scope.ref, folding.last, folding.stepCommitted(), folding.folded()]]
          })
          expect('ok' in said && said.ok.toSorted(byScope)).toEqual(whole.toSorted(byScope))
        }
      },
    ),
  )
})

const byScope = (left: readonly unknown[], right: readonly unknown[]) =>
  String(left[0]).localeCompare(String(right[0]))

it('reads on after the last record it took; a read that failed moves nothing, a session let go starts over', async () => {
  const { log, state, folds } = world()
  const ask = () => folds.current(bound, scopes => scopes.size)
  log.push(written({ what: 'add', scope: 0, key: 0 }, 0))
  await ask()
  log.push(written({ what: 'step', scope: 0, key: 0 }, 1))
  state.down = true
  await ask()
  state.down = false
  await ask()
  await ask()
  await folds.forget(bound)
  await ask()
  expect(state.asked).toEqual([null, 'entry-0', 'entry-0', 'entry-1', null])
})
