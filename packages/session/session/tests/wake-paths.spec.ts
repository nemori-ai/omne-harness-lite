import { afterEach, describe, expect, it } from 'vitest'
import type { WorkSnapshot } from '@omne-harness/session-contract'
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
