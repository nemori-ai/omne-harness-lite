import { expect, it } from 'vitest'
import type { Move } from '../src/model/change-names.ts'
import { FileSeeking } from '../src/model/file-seeking.ts'
import { tenant } from './fixtures/fake-files.ts'

const FILE = { at: { tenant, workspace: 'wsp_1', instance: 'wsi_1' }, path: 'a.ts' }

function seeking(answer: () => string | null) {
  const found: Move[] = []
  let asked = 0
  const seek = async () => {
    asked += 1
    return { kind: 'read', value: { path: answer(), isWhole: true } } as const
  }
  const look = () => Promise.reject(new Error('nothing is looked at here'))
  const files = new FileSeeking({ look, seek }, { found: (_at, move) => void found.push(move) })
  return { files, found, asked: () => asked }
}

it('tells nothing of a file that was heard to be elsewhere while it was looked for', async () => {
  let isMissing = true
  const { files, found } = seeking(() => {
    isMissing = false
    return 'b.ts'
  })
  expect(await files.follow(FILE, 'm', () => isMissing)).toBe('moved')
  expect(found).toEqual([])
})

it('does not look for one that was found before its turn came, and tells of one that is found', async () => {
  const { files, found, asked } = seeking(() => 'b.ts')
  const isMissing = () => found.length === 0
  const all = await Promise.all([
    files.follow(FILE, 'm', isMissing),
    files.follow(FILE, 'm', isMissing),
  ])
  expect(all).toEqual(['moved', 'moved'])
  expect([found, asked()]).toEqual([[{ from: 'a.ts', to: 'b.ts' }], 1])
})
