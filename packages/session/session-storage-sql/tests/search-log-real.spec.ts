// @module-tag slow
import { afterEach, expect, it } from 'vitest'
import type { SessionId, SessionRevision } from '@omne-harness/session-contract'
import { compileQuery } from '@omne-harness/session-search'
import { randomUUID } from 'node:crypto'
import { registerSessionProjector } from '../src/committed.ts'
import { createSessionSearchLog } from '../src/search-log.ts'
import { SESSION_DIRECTORY } from '../src/session-projection.ts'
import { openRealApp, TENANT_A, TENANT_B, textOf, type RealApp } from './fixtures/real-provider.ts'

const apps: RealApp[] = []
afterEach(async () => {
  for (const app of apps.splice(0)) await app.dispose()
})

/** Writes what each session commit leaves for the tenant's list, as the assembly's projector does. */
async function projecting(app: RealApp): Promise<() => Promise<void>> {
  const combination = await app.register('directory/1', [SESSION_DIRECTORY])
  const landed: Promise<unknown>[] = []
  registerSessionProjector(app.storage, facts => {
    landed.push(
      app.storage.commit({
        identity: {
          scope: { kind: 'tenant', tenant: textOf(TENANT_A) },
          transactionDomain: app.domainOf(TENANT_A),
          operation: 'session.directory',
          protocolVersion: '2',
          operationKey: randomUUID(),
          recall: 'never',
        },
        combinationVersion: combination.combinationVersion,
        manifestDigest: combination.manifestDigest,
        commands: [{ participant: SESSION_DIRECTORY, facts }],
      }),
    )
  })
  return async () => {
    for (const result of await Promise.all(landed.splice(0)))
      expect(result).toHaveProperty('kind', 'committed')
  }
}

it('reads sessions, commits and single entries through the read handlers of the real provider', async () => {
  const app = await openRealApp()
  apps.push(app)
  const settled = await projecting(app)
  expect(await app.create(TENANT_A)).toHaveProperty('ok')
  expect(await app.accept(TENANT_A, 'session-1', 'one', 'the first words')).toHaveProperty('ok')
  expect(await app.accept(TENANT_A, 'session-1', 'two', 'the second words')).toHaveProperty('ok')
  await settled()
  const log = createSessionSearchLog({ storage: app.storage, domains: app.domains })

  const before = await log.stamp(TENANT_A)
  expect(before).toEqual({ ok: { sessions: 1, total: '3', archived: 0 } })
  expect(await log.sessions(TENANT_A)).toEqual({
    ok: [
      {
        session: 'session-1',
        title: 'input the first words',
        tail: '3',
        archived: false,
        workspaces: [],
      },
    ],
  })
  expect(await log.sessions(TENANT_B)).toEqual({ ok: [] })

  const range = {
    tenant: TENANT_A,
    session: 'session-1' as SessionId,
    after: '0' as SessionRevision,
    maxBytes: 1_000_000,
  }
  const page = await log.extract(range)
  if ('failure' in page) throw new Error(page.failure)
  expect(page.ok.entries.map(item => item.document?.blocks.map(block => block.text))).toEqual([
    ['input the first words'],
    ['input the second words'],
  ])
  expect(page.ok).toMatchObject({ through: '3', exhausted: true })

  // Judged in the read thread of the real provider: the handler loads the matcher there.
  const compiled = compileQuery(
    {
      scope: { kind: 'tenant' },
      archived: 'all',
      workspace: null,
      from: null,
      to: null,
      kinds: [],
      parts: [],
      modelReadable: 'any',
      content: { kind: 'regex', pattern: 'sec\\w+', caseSensitive: true },
    },
    {
      maxGramsPerLiteral: 16,
      maxAlternatives: 32,
      maxLiterals: 8,
      maxLiteralLength: 256,
      maxPatternLength: 512,
      maxProgramSize: 8192,
      maxScopeSessions: 64,
      closest: {
        ranking: { k1: 1.2, b: 0.75, usualLength: 1500 },
        judged: 100,
        rowsOfTheRarest: 60_000,
        measuredRows: 4000,
        longTextBytes: 10_000,
        pieces: { own: 48, elsewhere: 96 },
        joining: 10,
      },
    },
  )
  if (typeof compiled === 'string') throw new Error(compiled)
  const { spec } = compiled
  const judged = await log.judge({ ...range, spec })
  if ('failure' in judged) throw new Error(judged.failure)
  expect(judged.ok.entries.map(item => item.match?.snippet.match ?? null)).toEqual([null, 'second'])

  // SE-34: every read a search makes leaves the sessions it read where they stood.
  expect(await log.stamp(TENANT_A)).toEqual(before)
  expect(await log.sessions(TENANT_A)).toEqual({
    ok: [
      {
        session: 'session-1',
        title: 'input the first words',
        tail: '3',
        archived: false,
        workspaces: [],
      },
    ],
  })
}, 60_000)
