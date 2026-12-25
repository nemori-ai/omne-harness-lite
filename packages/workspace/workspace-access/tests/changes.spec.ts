import { reason, type InstanceId, type RelativePath } from '@omne-harness/workspace-contract'
import { tenantCodec, workspaceCodec } from '@omne-harness/legal-identity'
import { expect, it } from 'vitest'
import { OTHER, TENANT, world } from './fixtures/world.ts'

const AT = {
  workspace: 'wsp_00000000000000000000000001',
  instance: 'wsi_00000000000000000000000001',
}

const VERSION = `sha256:${'0'.repeat(64)}` as const

async function shop() {
  const w = world()
  w.things.put('/shop', {})
  await w.call('register', { operation: 'op-1', address: '/shop' })
  const tenant = tenantCodec.parse(TENANT)
  const workspace = workspaceCodec.parse(AT.workspace)
  if (!tenant.ok || !workspace.ok) throw new Error('fixture')
  let made = 0
  const change = async (...paths: readonly string[]) => {
    const recorded = await w.recording.record(
      { principal: 'issued', tenant: tenant.value },
      { workspace: workspace.value, instance: AT.instance as InstanceId },
      {
        id: `c-${String(++made)}`,
        by: { reference: 'session:secret', name: 'agent' },
        files: [
          ...paths.map(path => ({
            kind: 'written' as const,
            path: path as RelativePath,
            before: null,
            after: VERSION,
            lines: { places: [], more: 0 },
          })),
          { kind: 'moved', from: 'a' as RelativePath, path: 'b' as RelativePath },
          { kind: 'removed', path: 'c' as RelativePath, before: null },
        ],
      },
    )
    if (recorded.kind !== 'recorded') throw new Error(recorded.kind)
  }
  const read = (after: number, tenant = TENANT) => w.call('read-changes', { ...AT, after }, tenant)
  const missed = () =>
    w.recording.missed(
      { principal: 'issued', tenant: tenant.value },
      { workspace: workspace.value, instance: AT.instance as InstanceId },
    )
  return { ...w, change, missed, read }
}

it('tells which files were changed after a position and by whom, and neither the lines nor in which session', async () => {
  const w = await shop()
  await w.change('src/a.ts')
  await w.change('src/b.ts')
  const by = { kind: 'named', name: 'agent' }
  const files = (path: string) => [
    { kind: 'written', path, version: VERSION },
    { kind: 'moved', from: 'a', path: 'b' },
    { kind: 'removed', path: 'c' },
  ]
  expect(await w.read(0)).toEqual({
    outcome: 'succeeded',
    body: {
      changes: [
        { position: 1, by, files: files('src/a.ts') },
        { position: 2, by, files: files('src/b.ts') },
      ],
      position: 2,
      isAll: true,
      isWhole: true,
    },
  })
  expect(await w.read(1)).toMatchObject({ body: { changes: [{ position: 2 }], isAll: true } })
  expect(await w.read(2)).toEqual({
    outcome: 'succeeded',
    body: { changes: [], position: 2, isAll: true, isWhole: true },
  })
})

it('says to whoever reads on over one that has no record that it is not whole, and not after it', async () => {
  const w = await shop()
  await w.change('src/a.ts')
  await w.missed()
  await w.change('src/b.ts')
  expect(await w.read(1)).toMatchObject({
    body: { changes: [{ position: 3 }], position: 3, isAll: true, isWhole: false },
  })
  expect(await w.read(2)).toMatchObject({ body: { position: 3, isWhole: true } })
})

it('changes of very many files come in several answers, each with one at least', async () => {
  const w = await shop()
  const paths = Array.from({ length: 690 }, (_, at) => `${'d'.repeat(150)}/${String(at)}`)
  for (let round = 0; round < 5; round += 1) await w.change(...paths)
  const positions: number[][] = []
  for (let after = 0, isAll = false; !isAll;) {
    const { body } = (await w.read(after)) as {
      body: { changes: { position: number }[]; position: number; isAll: boolean }
    }
    positions.push(body.changes.map(({ position }) => position))
    ;({ position: after, isAll } = body)
  }
  expect(positions).toEqual([[1, 2], [3, 4], [5]])
})

it('is denied to a tenant without a relation, and says when the record cannot be read', async () => {
  const w = await shop()
  expect(await w.read(0, OTHER)).toEqual({ outcome: 'denied' })
  w.state.faces = { ...w.real, record: { since: async () => Promise.reject(new Error('down')) } }
  expect(await w.read(0)).toEqual({ outcome: 'basis-unavailable' })
  w.state.faces = {
    ...w.real,
    record: { since: async () => ({ kind: 'instance-unavailable', reason: reason('replaced') }) },
  }
  expect(await w.read(0)).toEqual({
    outcome: 'not-found',
    body: { what: 'instance', reason: 'replaced' },
  })
})
