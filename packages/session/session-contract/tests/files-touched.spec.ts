import { expect, it } from 'vitest'
import { deriveSessionOperation, type ProducerFact } from '@omne-harness/session-contract'
import { evidence, operationId, succeeded } from '@omne-harness/session-contract/testing'
import { open } from './scene.ts'

const place = { workspace: 'wsp_1', instance: 'wsi_1' }
const touched = (call: string, path: string, atMs: number): ProducerFact => ({
  kind: 'files-touched',
  producer: { kind: 'tool', call },
  source: evidence(`result-${call}`),
  fileTouches: [
    { ...place, files: [{ kind: 'seen', atMs, path, version: `v${atMs}`, stamp: null }] },
  ],
})

it('takes what a call nobody bound to the session did with files, once, with no Run and when archived', async () => {
  const s = await open()
  const receive = async (fact: ProducerFact) => {
    const operation = deriveSessionOperation({ kind: 'fact', fact })
    return s.commit({ kind: 'receive', input: { ...s.base, operation, fact } })
  }
  const known = async () =>
    (await s.read()).touchedFiles?.map(({ path, atMs }) => [path, atMs] as const)

  const first = succeeded(await receive(touched('call-2', 'a', 2)), 'the later call')
  expect(succeeded(await receive(touched('call-1', 'a', 1)), 'the earlier call')).toMatchObject({
    recovered: false,
  })
  expect(await known()).toEqual([['a', 2]])
  expect(succeeded(await receive(touched('call-2', 'a', 2)), 'the later call again')).toEqual({
    ...(first as object),
    recovered: true,
  })

  succeeded(
    await s.commit({
      kind: 'control',
      input: { ...s.base, operation: operationId('archive'), intent: { kind: 'archive' } },
    }),
    'archive',
  )
  expect((await s.read()).lifecycle).toBe('archived')
  succeeded(await receive(touched('call-3', 'b', 3)), 'a call that settled after the archive')
  expect(await known()).toEqual([
    ['a', 2],
    ['b', 3],
  ])
})

it('takes what one call did in several instances as one fact', async () => {
  const s = await open()
  const gone = { kind: 'gone', atMs: 2, path: 'a', isDirectory: false } as const
  const fact = {
    ...touched('call-1', 'a', 1),
    fileTouches: [
      { ...place, files: [{ kind: 'seen', atMs: 1, path: 'a', version: 'v1', stamp: null }] },
      { ...place, instance: 'wsi_2', files: [gone] },
    ],
  } as ProducerFact
  const operation = deriveSessionOperation({ kind: 'fact', fact })
  succeeded(await s.commit({ kind: 'receive', input: { ...s.base, operation, fact } }), 'both')
  expect((await s.read()).touchedFiles).toMatchObject([
    { instance: 'wsi_1', kind: 'seen', path: 'a' },
    { instance: 'wsi_2', kind: 'gone', path: 'a' },
  ])
})
