// @module-tag slow
import { DatabaseSync } from 'node:sqlite'
import { afterEach, expect, it, vi } from 'vitest'
import type { SessionCommand } from '@omne-harness/session-contract'
import {
  adoptedInitializationFixture,
  creation,
  evidence,
  initializationFixtureFacts,
  initializationFixtureGuard,
  operationId,
  sessionId,
} from '@omne-harness/session-contract/testing'
import { treeOf } from '../src/entry-codec.ts'
import { blobDigest, encodeValue } from '../src/codec.ts'
import { executionRecordBlobFacts, sessionCommitCommands } from '../src/participants.ts'
import {
  identityOf,
  openRealApp,
  TENANT_A,
  textOf,
  type RealApp,
} from './fixtures/real-provider.ts'

const apps: RealApp[] = []
afterEach(async () => {
  for (const app of apps.splice(0)) await app.dispose()
})

const LIMIT = 1_048_576

// The definitions of the release weigh about this much each, a schema of several commands in one.
const resident = (index: number) => ({
  capability: `tool-${String(index)}`,
  version: '1',
  shape: treeOf({
    name: `Tool${String(index)}`,
    parameters: Object.fromEntries(
      Array.from({ length: 40 }, (_, at) => [
        `field${String(at)}`,
        {
          type: 'string',
          description: `What the field ${String(at)} of tool ${String(index)} says.`,
        },
      ]),
    ),
  }),
  admitted: evidence(`admitted/${String(index)}`),
})

async function opened(): Promise<RealApp> {
  const app = await openRealApp()
  apps.push(app)
  return app
}

function creating(app: RealApp, tools: number, more: object = {}) {
  const residents = Array.from({ length: tools }, (_, index) => resident(index))
  const command: SessionCommand = {
    kind: 'create',
    input: {
      tenant: TENANT_A,
      session: sessionId('session-1'),
      operation: operationId('create-1'),
      creation: creation({
        residentAdoption: {
          residents,
          keys: residents.map(({ capability }) => ({
            capability,
            key: `key/${capability}` as never,
          })),
        },
        ...more,
      }),
    },
  }
  const facts = initializationFixtureFacts(command, null, adoptedInitializationFixture(command))
  const guards = [initializationFixtureGuard(facts)]
  const commit = () =>
    app.port.commit({ access: app.access(TENANT_A, 'session-1'), command, guards })
  return { residents, commit }
}

function waiting(app: RealApp): number {
  const db = new DatabaseSync(app.domainFile(app.domainOf(TENANT_A)), { readOnly: true })
  try {
    return Number(db.prepare('SELECT COUNT(*) n FROM sl_blob WHERE pending = 1').get()?.['n'])
  } finally {
    db.close()
  }
}

it('creates a session whose resident tools are far more than one command carries, and keeps each as it was', async () => {
  const app = await opened()
  const sent = vi.spyOn(app.storage, 'commit')
  const { residents, commit } = creating(app, 90)
  expect(await commit()).toHaveProperty('ok')
  const commands = sent.mock.calls.flatMap(([request]) => request.commands)
  const large = commands.filter(command => JSON.stringify(command).length > LIMIT)
  expect(large.map(({ participant }) => participant)).toEqual(['session'])
  const work = await app.port.readWork(app.access(TENANT_A, 'session-1'))
  if (!('ok' in work)) throw new Error(JSON.stringify(work.failure))
  expect(work.ok.residents).toEqual(residents)
  expect(waiting(app)).toBe(0)
  expect(await commit()).toMatchObject({ ok: { receipt: { recovered: true } } })
  expect(waiting(app)).toBe(0)
}, 60_000)

it('sends one commit for a create that one command carries', async () => {
  const app = await opened()
  const sent = vi.spyOn(app.storage, 'commit')
  expect(await creating(app, 30).commit()).toHaveProperty('ok')
  expect(sent).toHaveBeenCalledTimes(1)
})

it('leaves nothing waiting when the session refuses the create it was handed', async () => {
  const app = await opened()
  const answer = await creating(app, 90, { title: ' not a title' }).commit()
  expect(answer).toMatchObject({ failure: { kind: 'invalid', field: 'creation.title' } })
  expect(waiting(app)).toBe(0)
}, 60_000)

it('takes no command by its name that the ordinary basis would not take as it is', async () => {
  const app = await opened()
  expect(await app.create(TENANT_A)).toHaveProperty('ok')
  const before = await app.port.readWork(app.access(TENANT_A))
  const tenant = textOf(TENANT_A)
  const commit = (name: string, commands: Parameters<typeof sessionCommitCommands>[0]) =>
    app.storage.commit({
      identity: identityOf(TENANT_A, app.domainOf(TENANT_A), name),
      ...app.combination,
      commands: sessionCommitCommands(commands),
    })
  const payload = JSON.stringify({
    intent: 'command',
    guards: [],
    command: {
      kind: 'change',
      input: {
        tenant: encodeValue(TENANT_A),
        session: 'session-1',
        operation: 'sop_handed',
        declaration: { kind: 'permission-assignment' },
      },
    },
  })
  const digest = blobDigest(payload)
  const blobs = [{ digest, media: 'text/plain', payload, shared: true }]
  const ahead = executionRecordBlobFacts({ tenant: TENANT_A, blobs, generation: 'g' })
  expect(await commit('ahead', [ahead])).toMatchObject({ kind: 'committed' })
  const named = { participant: 'session', facts: { intent: 'handed', tenant, digest } }
  expect(await commit('named', [named])).toMatchObject({
    kind: 'rolled_back',
    responses: [{}, { reply: { basis: { reason: 'Session commit basis mismatch' } } }],
  })
  const absent = { ...named, facts: { ...named.facts, digest: blobDigest('another') } }
  expect(await commit('absent', [absent])).toMatchObject({
    kind: 'rolled_back',
    responses: [{}, { reply: { kind: 'failed' } }],
  })
  expect(await app.port.readWork(app.access(TENANT_A))).toEqual(before)
})
