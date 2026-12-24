import { describe, expect, it } from 'vitest'
import { SESSION_BLOCK_BYTES } from '@omne-harness/session-cordis-contract/cordis'
import type { ScopeRef } from '@omne-harness/runtime-context-contract'
import { createSessionLogJournal } from '../src/cordis/agent-journal.ts'
import {
  CONTRIBUTED_UNAVAILABLE,
  contributedBlockDefinitions,
  contributedBlockDescriptor,
  contributedChanges,
  contributedSeats,
  contributedValue,
} from '../src/cordis/contributed-block.ts'
import { createSessionContextTranslation } from '../src/cordis/context-input.ts'
import type { StepDirectoryInput } from '../src/cordis/working-directory-step.ts'
import { evidence, ok } from './fixtures/common-journal.ts'
import { sqlScene, takeInputs, type SqlScene } from './fixtures/sql-scene.ts'

describe('what an answer of a contributor tells the model (SE-58)', () => {
  it('tells a value, tells nothing when there is none, and never tells a failure as none', () => {
    expect(contributedValue({ writer: 'model-one' })).toEqual({ value: { writer: 'model-one' } })
    expect(contributedValue(false)).toEqual({ value: false })
    expect(contributedValue(null)).toBeNull()
    for (const answer of [undefined, () => 1, { at: undefined, n: Number.NaN }])
      expect(contributedValue(answer)).toEqual({ unavailable: CONTRIBUTED_UNAVAILABLE.unreadable })
  })

  it('takes a value of the most bytes, and tells one over them as unavailable, not cut', () => {
    const most = '\u754c'.repeat((SESSION_BLOCK_BYTES - 2) / 3)
    expect(Buffer.byteLength(JSON.stringify(most))).toBe(SESSION_BLOCK_BYTES)
    expect(contributedValue(most)).toEqual({ value: most })
    expect(contributedValue(`${most}a`)).toEqual({ unavailable: CONTRIBUTED_UNAVAILABLE.oversize })
    expect(CONTRIBUTED_UNAVAILABLE.oversize).toContain('8192')
  })

  it('is a block of the snapshot and its changes that only the model reads, and no step waits on', () => {
    expect(contributedBlockDescriptor('notes.focus')).toMatchObject({
      key: 'notes.focus',
      kind: 'supplied',
      volatility: 'stable',
      consumers: ['model'],
      required: false,
    })
  })
})

const work = async (s: SqlScene) => ok(await s.port.readWork(s.sessionAccess))

/** A step action that keeps the contributed blocks of the scope at the given keys. */
function keeping(s: SqlScene, keys: () => readonly ('notes.a' | 'notes.b' | 'other.c')[]) {
  const asked: StepDirectoryInput<string>[] = []
  const journal = createSessionLogJournal<string>({
    storage: s.storage,
    tenantDomainLookup: { lookup: () => Promise.resolve({ kind: 'ready', domain: s.domain }) },
    sessionAccessCheck: {
      check: request =>
        Promise.resolve({ kind: 'allowed', evidence: evidence(`access/${request.operation}`) }),
    },
    combination: s.combination,
    directory: {
      refresh: async input => {
        asked.push(input)
        const seats = contributedSeats(input.snapshot.contextRecords ?? [], input.scope)
        const now = keys()
        const changes = contributedChanges({
          tenant: input.tenant,
          scope: input.scope,
          seats,
          gone: [...seats.held].filter(key => !now.includes(key as never)),
          added: now.filter(key => !seats.held.has(key)),
        })
        return changes.length === 0 ? { kind: 'refreshed' } : { kind: 'registration', changes }
      },
    },
  }).forSession(s.access)
  return { asked, journal }
}

const registrations = async (s: SqlScene) => {
  const page = ok(
    await s.port.history.begin({
      ...s.sessionAccess,
      kinds: ['session.context-registration-changed'],
      from: null,
      direction: 'forward',
      pageBytes: 1_000_000,
    }),
  )
  const translation = createSessionContextTranslation(contributedBlockDefinitions)
  return page.entries.map(entry => ok(translation.commitOf(entry, { tenant: s.access.tenant })))
}

describe('contributed blocks entering and leaving a scope in the session log (SE-58)', () => {
  it('registers every new block before one step, each on the revision the one before made, and reads them back from their keys alone', async () => {
    const s = await sqlScene('contributed-enter')
    try {
      ok(await s.view.loopJournal.openLoop(s.openInput))
      const { asked, journal } = keeping(s, () => ['notes.a', 'notes.b'])
      await takeInputs(s, journal)
      const { contextRecords = [], contextScopes = [] } = await work(s)
      const scope = { ref: contextScopes.at(-1)?.scope } as ScopeRef
      expect(contributedSeats(contextRecords, scope)).toEqual({
        held: new Set(['notes.a', 'notes.b']),
        revision: 2,
      })
      expect(await registrations(s)).toMatchObject([
        {
          kind: 'registration',
          change: { kind: 'add', key: 'notes.a', basedOn: 0, required: false },
        },
        {
          kind: 'registration',
          change: { kind: 'add', key: 'notes.b', basedOn: 1, required: false },
        },
      ])
      // Written together, then the step was written once more: not one more try for each block.
      expect(asked).toHaveLength(2)
      expect(contributedSeats(contextRecords, { ref: 'another' } as ScopeRef)).toEqual({
        held: new Set(),
        revision: 0,
      })
    } finally {
      await s.close()
    }
  })

  it('takes a block whose contributor is gone out of the scope, and lets another in at the same step', async () => {
    const s = await sqlScene('contributed-leave')
    try {
      ok(await s.view.loopJournal.openLoop(s.openInput))
      const { contextRecords: before = [], contextScopes = [] } = await work(s)
      const scope = { ref: contextScopes.at(-1)?.scope } as ScopeRef
      expect(contributedSeats(before, scope).held.size).toBe(0)
      let keys: readonly ('notes.a' | 'other.c')[] = ['notes.a']
      const { journal } = keeping(s, () => {
        const now = keys
        // The contributor leaves once its block is in the scope.
        if (now[0] === 'notes.a') keys = ['other.c']
        return now
      })
      await takeInputs(s, journal)
      const { contextRecords = [] } = await work(s)
      expect(contributedSeats(contextRecords, scope)).toEqual({
        held: new Set(['other.c']),
        revision: 3,
      })
      expect(await registrations(s)).toMatchObject([
        { change: { kind: 'add', key: 'notes.a', basedOn: 0 } },
        { change: { kind: 'remove', key: 'notes.a', basedOn: 1 } },
        { change: { kind: 'add', key: 'other.c', basedOn: 2 } },
      ])
    } finally {
      await s.close()
    }
  })
})
