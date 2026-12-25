import { afterEach, describe, expect, it } from 'vitest'
import type { HandoffBaton, WorkSnapshot } from '@omne-harness/session-contract'
import {
  creation,
  evidence,
  operationId,
  sessionId,
  succeeded,
} from '@omne-harness/session-contract/testing'
import { turn } from './fixtures/control-fixture.ts'
import { memoryBackend } from './fixtures/backends.ts'
import { harness, TENANT_A, type Harness } from './fixtures/harness.ts'
import { endRun } from './fixtures/ended-run.ts'
import type { ContinuityHandoffPort } from '../src/index.ts'

// Each drive is woken by the commit hook of this instance and by the notice of a commit made elsewhere;
// either one alone wakes it, before any scan comes round.
const open: Harness[] = []
afterEach(async () => {
  for (const h of open.splice(0)) await h.close()
})

const basis = evidence('created-by-test')
const settle = async () => {
  for (let round = 0; round < 20; round += 1) await turn()
}
const read = async (h: Harness, session: string): Promise<WorkSnapshot> =>
  succeeded(await h.backend.transactions.readWork(h.access(session)), `read ${session}`)

describe('the wake of the handoff drive', () => {
  const baton: HandoffBaton = {
    text: '[OMNE_CONTINUITY_BATON_V1]\nledger',
    archive: 'session-1',
    originChain: [],
    diagnostic: 'hot-state-saturation(D=0.244,k=14)',
  }

  const LATER = { kind: 'later', diagnostic: 'not now' } as const

  async function activeRun() {
    const asked: string[] = []
    const port: ContinuityHandoffPort = {
      create: async input => {
        asked.push(String(input.successor))
        return LATER
      },
      forward: async () => LATER,
    }
    const h = await harness({ backend: memoryBackend, advance: true, continuityHandoff: port })
    open.push(h)
    await h.create()
    await h.accept('first')
    await settle()
    const snapshot = await read(h, 'session-1')
    if (snapshot.run.kind !== 'active') throw new Error('expected an active Run')
    const input = {
      ...h.access(),
      operation: operationId('handoff-op'),
      participation: {
        execution: snapshot.run.execution.execution,
        operation: 'agent-processed',
        joint: 'processed',
        written: '2',
        handover: evidence('processed'),
      },
      ended: { ending: 'handoff-advised', calledFor: 'budget', reason: 'sensor', baton },
      completion: evidence('handoff/completion'),
    } as const
    return { h, asked, input }
  }

  it('is woken by the commit hook when the handoff is committed here, with no notice', async () => {
    const { h, asked, input } = await activeRun()
    succeeded(await h.faces('coordinator').work.endCompaction(input), 'endCompaction')
    await settle()
    await endRun(h)
    await settle()
    expect(asked).toHaveLength(1)
  })

  it('is not woken by a handoff committed elsewhere until its notice comes', async () => {
    const { h, asked, input } = await activeRun()
    const ended = succeeded(
      await h.backend.transactions.commit({
        access: h.access(),
        command: { kind: 'endCompaction', input },
        guards: [],
      }),
      'endCompaction',
    )
    await endRun(h)
    await settle()
    expect(asked).toEqual([])
    h.instance.committed({
      tenant: TENANT_A,
      session: h.access().session,
      revision: ended.revision,
      source: ended.source,
      kinds: ['session.handed-off'],
    })
    await settle()
    expect(asked).toHaveLength(1)
  })
})

describe('the wake of the cascade', () => {
  async function tree() {
    const h = await harness({ backend: memoryBackend })
    open.push(h)
    await h.create('parent')
    succeeded(
      await h.faces('intake').management.create({
        ...h.access('child'),
        operation: operationId('create-child'),
        creation: creation({
          relation: { kind: 'child', parent: sessionId('parent'), basis },
          attendance: 'unattended',
        } as never),
      }),
      'create child',
    )
    for (const session of ['parent', 'child'])
      h.bindings.controls.bind(TENANT_A, sessionId(session))
    return h
  }
  const archive = { operation: operationId('archive-parent'), intent: { kind: 'archive' } } as const

  it('is woken by the commit hook when the archive is committed here, with no notice', async () => {
    const h = await tree()
    succeeded(
      await h.faces('intake').work.control({ ...h.access('parent'), ...archive }),
      'archive',
    )
    await settle()
    expect((await read(h, 'child')).lifecycle).toBe('archived')
  })

  it('is not woken by an archive committed elsewhere until its notice comes', async () => {
    const h = await tree()
    const archived = succeeded(
      await h.backend.transactions.commit({
        access: h.access('parent'),
        command: { kind: 'control', input: { ...h.access('parent'), ...archive } },
        guards: [],
      }),
      'archive',
    )
    await settle()
    expect((await read(h, 'child')).lifecycle).not.toBe('archived')
    h.instance.committed({
      tenant: TENANT_A,
      session: sessionId('parent'),
      revision: archived.receipt.revision,
      source: archived.receipt.source,
      kinds: ['session.archived'],
    })
    await settle()
    expect((await read(h, 'child')).lifecycle).toBe('archived')
  })
})
