import { afterEach, describe, expect, it } from 'vitest'
import { tenantCodec } from '@omne-harness/legal-identity'
import { ingressOperations } from '@omne-harness/session-contract'
import { operationId, succeeded } from '@omne-harness/session-contract/testing'
import { memoryBackend } from './fixtures/backends.ts'
import { harness, type Harness } from './fixtures/harness.ts'

const open: Harness[] = []
afterEach(async () => {
  for (const h of open.splice(0)) await h.close()
})
// A recorded command names the accept id of the input it was parsed from; its operation derives from it.
function commandOf(h: Harness, acceptId: string) {
  const access = h.access()
  const text = tenantCodec.encode(access.tenant)
  if (!text.ok) throw new Error('fixture tenant did not encode')
  return {
    ...access,
    operation: ingressOperations(text.value, access.session, acceptId).command,
    acceptId,
  }
}
async function service(): Promise<Harness> {
  const h = await harness({ backend: memoryBackend })
  open.push(h)
  await h.create()
  return h
}

describe('a system command a member gave, recorded by Session', () => {
  it('writes its full name and arguments, once per operation, and nothing else', async () => {
    const h = await service()
    const record = (acceptId: string, name: string, args: string) =>
      h.faces('intake').management.recordCommand({ ...commandOf(h, acceptId), name, args })
    const first = succeeded(await record('c-1', 'omne-official:model', 'm2'), 'record')
    expect(succeeded(await record('c-1', 'omne-official:model', 'm2'), 'again')).toMatchObject({
      recovered: true,
      first: first.first,
    })
    const read = succeeded(await h.backend.transactions.readWork(h.access()), 'read')
    expect(read.pending).toEqual([])
    expect(await record('c-2', 'model', 'm2')).toMatchObject({
      failure: { kind: 'invalid', field: 'name' },
    })
    expect(await record('c-3', 'omne-official:model', 'x'.repeat(4097))).toMatchObject({
      failure: { kind: 'invalid', field: 'args' },
    })
  })

  it('an archived session takes no command', async () => {
    const h = await service()
    succeeded(
      await h.faces('intake').work.control({
        ...h.access(),
        operation: operationId('archive-1'),
        intent: { kind: 'archive' },
      }),
      'archive',
    )
    expect(
      await h.faces('intake').management.recordCommand({
        ...commandOf(h, 'c-9'),
        name: 'omne-official:model',
        args: 'm2',
      }),
    ).toMatchObject({ failure: { kind: 'archived' } })
  })
})
