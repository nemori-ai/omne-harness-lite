import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished } from 'vitest'
import type { Enclosing } from '@omne-harness/workspace-contract'
import { placeOfDirectory } from '../../../src/rows/workspace/place-of.ts'

const AT = { workspace: 'w', instance: 'i' }
const NONE = { kind: 'read', value: null }

function world(answer?: Enclosing) {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'place-of-')))
  onTestFinished(() => rmSync(base, { recursive: true, force: true }))
  const root = join(base, 'site')
  mkdirSync(join(root, 'docs/deep'), { recursive: true })
  mkdirSync(join(base, 'other'))
  writeFileSync(join(root, 'a.md'), '')
  symlinkSync(root, join(base, 'alias'))
  symlinkSync(join(base, 'other'), join(root, 'out'))
  const asked: string[] = []
  const instances = {
    async enclosing(_access: unknown, address: string): Promise<Enclosing> {
      asked.push(address)
      if (answer !== undefined) return answer
      return address === root || address.startsWith(`${root}/`)
        ? ({ kind: 'located', ...AT, address: root } as unknown as Enclosing)
        : { kind: 'none' }
    },
  }
  const place = (path: string) => placeOfDirectory(instances, {} as never, path)
  return { base, root, asked, place }
}

it('finds the instance a directory is in and the way there, by where its path really leads', async () => {
  const { base, root, place } = world()
  const at = (directory: string | null) => ({ kind: 'read', value: { ...AT, directory } })
  for (const path of [root, `${root}/`, join(base, 'alias'), `${root}/docs/..`])
    expect(await place(path), path).toEqual(at(null))
  expect(await place(join(root, 'docs/deep'))).toEqual(at('docs/deep'))
  expect(await place(join(base, 'alias/docs/'))).toEqual(at('docs'))
})

it('tells nothing of a path that is no directory of the asker: not there, a file, led outside by a link, or held by nobody', async () => {
  const { base, root, asked, place } = world()
  for (const path of [
    join(root, 'nope'),
    join(root, 'a.md'),
    join(root, 'a.md/b'),
    `${root}\0`,
    '.',
  ])
    expect(await place(path), path).toEqual(NONE)
  expect(asked).toEqual([])
  expect(await place(join(root, 'out'))).toEqual(NONE)
  expect(await place(base)).toEqual(NONE)
  expect(asked).toEqual([join(base, 'other'), base])
})

it('says it cannot be told when the workspaces cannot be read', async () => {
  const unread = { kind: 'unavailable', diagnostic: 'store' } as const
  const { root, place } = world(unread)
  expect(await place(root)).toEqual(unread)
  expect(await placeOfDirectory(undefined, {} as never, root)).toMatchObject({
    kind: 'unavailable',
  })
})
