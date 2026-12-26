import { createMemoryFileSystem } from '@omne-harness/execution-environment-contract/testing'
import { expect, it } from 'vitest'
import { onVersionsOnly, withoutContentChecks } from '../../src/windows-files/refusals.ts'
import { common, digestOf, text } from '../content-swap/changing.ts'

it('refuses every change on a content where the steps were not tried, says so when asked, and lets the rest through', async () => {
  const memory = createMemoryFileSystem({ files: { 'note.md': 'before' } })
  const files = withoutContentChecks(memory.facility)
  const target = { ...common, path: 'note.md', named: memory.objectToken('note.md') ?? null }
  const expected = { digest: digestOf('before') }
  const write = { ...target, mode: 'replace' as const, bytes: text('after') }
  const unsupported = { kind: 'rejected', requestId: 'r', reason: 'unsupported' }
  for (const answer of [
    files.write({ ...write, expected }),
    files.write({ ...write, executable: true }),
    files.remove({ ...target, recursive: false, expected }),
    files.readKept({ ...common, kept: { id: 'any' } }),
    files.listKept({ ...common, path: '/', sinceMs: 0 }),
  ])
    expect(await answer).toEqual(unsupported)
  expect(memory.peek('note.md')).toEqual(text('before'))
  expect(await files.stat({ ...target, contentChecked: true })).toMatchObject({
    value: { type: 'file', contentChecked: { kind: 'absent', why: 'platform' } },
  })
  expect(await files.stat(target)).not.toHaveProperty('value.contentChecked')
  expect(await files.write(write)).toMatchObject({ kind: 'done' })
})

it('commits a batch on versions there, and refuses one with a content in it whole', async () => {
  const committed: unknown[] = []
  const commit = onVersionsOnly(async ({ requestId, entries }) => {
    committed.push(entries)
    return { kind: 'unknown', requestId }
  })
  const target = { path: '/note.md', named: { token: 't' }, bytes: text('after') }
  const onVersion = { ...target, expectedVersion: '1' }
  await commit({ ...common, entries: [onVersion] })
  expect(committed).toEqual([[onVersion]])
  const onContent = { ...target, expected: { digest: digestOf('before') } }
  expect(await commit({ ...common, entries: [onVersion, onContent] })).toEqual({
    kind: 'rejected',
    requestId: 'r',
    reason: 'unsupported',
  })
  expect(committed).toHaveLength(1)
})
