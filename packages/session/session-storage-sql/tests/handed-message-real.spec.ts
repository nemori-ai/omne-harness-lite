// @module-tag slow
import { afterEach, expect, it, vi } from 'vitest'
import type { SessionCommand } from '@omne-harness/session-contract'
import {
  adoptedInitializationFixture,
  creation,
  initializationFixtureFacts,
  initializationFixtureGuard,
  inputId,
  operationId,
  ordinaryInput,
  sessionId,
} from '@omne-harness/session-contract/testing'
import {
  SESSION_PERMISSION_MODE_HANDLER,
  decodeSessionPermissionMode,
} from '../src/participants.ts'
import { openRealApp, TENANT_A, textOf, type RealApp } from './fixtures/real-provider.ts'

const apps: RealApp[] = []
afterEach(async () => {
  for (const app of apps.splice(0)) await app.dispose()
})

function creating(a: RealApp, text: string, operation = 'create-1') {
  const session = sessionId('session-1')
  const command: SessionCommand = {
    kind: 'create',
    input: {
      tenant: TENANT_A,
      session,
      operation: operationId(operation),
      creation: creation({ initial: ordinaryInput('in-1', text) }),
    },
  }
  const facts = initializationFixtureFacts(command, null, adoptedInitializationFixture(command))
  const guards = [initializationFixtureGuard(facts)]
  return a.port.commit({ access: a.access(TENANT_A, 'session-1'), command, guards })
}

// What a session of a 1M window hands over: the text alone takes more than half of what one command may carry.
const LONG = 'A line of the work so far, as it was said.\n'.repeat(16_000)

it('creates a session with a first message as long as an input may be, and keeps that message', async () => {
  const a = await openRealApp({ config: { maxResponseBytes: 1_048_576 } })
  apps.push(a)
  const commit = vi.spyOn(a.storage, 'commit')
  expect(await creating(a, LONG)).toHaveProperty('ok')
  const sent = commit.mock.calls.flatMap(([request]) => request.commands)
  const line = JSON.stringify(LONG.slice(0, 40)).slice(1, -1)
  const carrying = sent.filter(command => JSON.stringify(command).includes(line))
  expect(carrying.map(({ participant }) => participant)).toEqual(['execution-record'])
  const work = await a.port.readWork(a.access(TENANT_A, 'session-1'))
  expect(work).toMatchObject({ ok: { pending: ['in-1'] } })
  const read = await a.port.readInput({
    ...a.access(TENANT_A, 'session-1'),
    input: inputId('in-1'),
  })
  expect(read).toMatchObject({ ok: { message: ordinaryInput('in-1', LONG).message } })
})

it('answers the same create again as the one it was, and another message under it as a conflict', async () => {
  const a = await openRealApp({ config: { maxResponseBytes: 1_048_576 } })
  apps.push(a)
  const first = await creating(a, LONG)
  if (!('ok' in first)) throw new Error(JSON.stringify(first))
  const { receipt } = first.ok as Readonly<{ receipt: { revision: string } }>
  expect(await creating(a, LONG)).toMatchObject({
    ok: { receipt: { recovered: true, revision: receipt.revision } },
  })
  expect(await creating(a, `${LONG}!`)).toMatchObject({ failure: { kind: 'conflict' } })
})

it('answers the permission mode and the creation evidence of a session made with a first message', async () => {
  const a = await openRealApp({ config: { maxResponseBytes: 1_048_576 } })
  apps.push(a)
  expect(await creating(a, LONG)).toHaveProperty('ok')
  const read = await a.storage.read({
    domain: {
      scope: { kind: 'tenant', tenant: textOf(TENANT_A) },
      transactionDomain: a.domainOf(TENANT_A),
    },
    requestKey: 'mode',
    handler: SESSION_PERMISSION_MODE_HANDLER,
    protocol: '1',
    input: { tenant: textOf(TENANT_A), session: 'session-1' },
  })
  if (read.kind !== 'read') throw new Error(JSON.stringify(read))
  expect(decodeSessionPermissionMode(read.output)).toMatchObject({ kind: 'current', revision: '0' })
})
