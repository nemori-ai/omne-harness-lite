import { createMemoryFileSystem } from '@omne-harness/execution-environment-contract/testing'
import { expect, it } from 'vitest'
import { refuseContentChecks } from '../../src/content-swap/refusals.ts'
import { common, digestOf, text } from './changing.ts'

it('refuses every change on a content where the steps were not tried, says so when asked, and lets the rest through', async () => {
  const memory = createMemoryFileSystem({ files: { 'note.md': 'before' } })
  const files = { ...memory.facility }
  refuseContentChecks(files)
  const target = { ...common, path: 'note.md', named: memory.objectToken('note.md') ?? null }
  const expected = { digest: digestOf('before') }
  const write = { ...target, mode: 'replace' as const, bytes: text('after') }
  const unsupported = { kind: 'rejected', requestId: 'r', reason: 'unsupported' }
  for (const answer of [
    files.write({ ...write, expected }),
    files.write({ ...write, executable: true }),
    files.remove({ ...target, recursive: false, expected }),
    files.readKept({ ...common, kept: { id: 'any' } }),
  ])
    expect(await answer).toEqual(unsupported)
  expect(memory.peek('note.md')).toEqual(text('before'))
  expect(await files.stat({ ...target, contentChecked: true })).toMatchObject({
    value: { type: 'file', contentChecked: { kind: 'absent', why: 'platform' } },
  })
  expect(await files.stat(target)).not.toHaveProperty('value.contentChecked')
  expect(await files.write(write)).toMatchObject({ kind: 'done' })
})
