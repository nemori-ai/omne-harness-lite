import { existsSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { beyondSlots, retiredPlaces } from '../../src/locality/retired-slots.ts'
import { discardRetiredStagings } from '../../src/rows/tenant-assets/retired.ts'

const fresh = () => realpathSync(mkdtempSync(join(tmpdir(), 'retired-slots-')))
const put = (file: string) => {
  mkdirSync(join(file, '..'), { recursive: true })
  writeFileSync(file, 'left\n')
}

describe('the places of slots beyond the configured workers', () => {
  it('are the numbered ones past the count; the first slot keeps the plain name, one worker is the same as none', () => {
    expect(['2', '3', '4', '10', '0', '04', 'x', ''].filter(name => beyondSlots(name, 3))).toEqual([
      '4',
      '10',
    ])
    expect(['1', '2'].filter(name => beyondSlots(name, 0))).toEqual(['2'])
    expect(['1', '2'].filter(name => beyondSlots(name, 1))).toEqual(['2'])
  })

  it('are found beside the plain name, and nothing else is', async () => {
    const root = fresh()
    for (const name of [
      'calls',
      'calls-2',
      'calls-3',
      'calls-4',
      'calls-12',
      'callsx-9',
      'other-5',
    ])
      mkdirSync(join(root, name))
    expect(await retiredPlaces(join(root, 'calls'), 3)).toEqual([
      join(root, 'calls-12'),
      join(root, 'calls-4'),
    ])
    expect(await retiredPlaces(join(root, 'missing', 'calls'), 3)).toEqual([])
  })

  it('lose their staging areas under every domain, and the live slots keep theirs', async () => {
    const root = fresh()
    const kept = [
      'd1/.staging/op/files/a',
      'd1/.staging-2/op/files/a',
      'd2/.staging-3/op/a',
      'd2/v/a',
    ]
    const gone = ['d1/.staging-4/op/files/a', 'd2/.staging-4/op/a', 'd2/.staging-7/op2/a']
    for (const file of [...kept, ...gone]) put(join(root, file))
    writeFileSync(join(root, 'stray-file'), 'x')
    expect(await discardRetiredStagings(root, 3)).toBe(3)
    expect([...kept, ...gone].filter(file => !existsSync(join(root, file)))).toEqual(gone)
    expect(await discardRetiredStagings(join(root, 'missing'), 3)).toBe(0)
  })
})
